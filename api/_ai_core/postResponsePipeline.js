/**
 * Post-Gemini → Firestore 저장까지의 enrichment + price + persist 파이프라인.
 *
 * Extracted from api/ai-planner-full.js L612-710 (P129, 2026-05-21).
 * 흐름: guide cleanup → RouteAgent → end_time/lodging backfill →
 *       unreasonable stops check → T-money → recommended_restaurants →
 *       calcPrice → persistPlan. 모든 부수효과 (mutating itinerary,
 *       Firestore write) 유지.
 *
 * 본 모듈은 handlerCore.withStep 호출 의무 — RouteAgent / persistPlan
 * await 가 step instrumentation 의 핵심. 그래서 본 모듈은 함수 합성만
 * 노출하고, withStep wrapping 은 handlerCore 에서 한다.
 */
import { USD_TO_KRW } from '../_shared/exchange-rate.js';
import {
  calculateTmoney, persistPlan, backfillStopEndTimes, backfillDayLodging,
  runUnreasonableStopTimesCheck,
  pushIntercityGapWarnings,
  correctCrossCityLodgingStops,
  selfHealArrivalGuide,
  selfHealDepartureGuide,
  selfHealDailyBudget,
  // P270 (2026-05-28): dead code 복구 — selfHealLodgingBookend 가 planPersister 에
  // define 됐지만 applyBackfillsAndTmoney 호출 chain 누락 → block_mode plan 의 Day
  // 마지막 stop 이 lodging 아닐 때 (zone_courses JSON 자체에 lodging 없음) self_heal
  // 발동 안 됨 → 운영자 의도 ("호텔=동선 anchor, Day 마지막 호텔 복귀") 위반.
  selfHealLodgingBookend,
  applyDepartureBreakfastNote,
  applyArrivalRestNote,
  applyDepartureMealNote,
} from './planPersister.js';
import { pickRecommendedRestaurantsByStyle } from './recommendedRestaurants.js';
import { loadFoodIndex } from './geminiPipeline.js';
import { enrichItineraryWithRoute } from './routeEnrichment.js';
import { calcPrice } from './vehicleAndPrice.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { applyBlockModeDietaryWarnings, normalizeRegionKey, arrivalRestDayCityKey, departureCityKey, mealWindowsFromCtx } from './responseValidator.js';
import { applyDepartureDayFlightCap, guestTextOf, restaurantsForGuest, settleUnroutedRescuedMeals } from './blockMode.js';
import { assertFinalItineraryValid, assertNoDuplicateStops, tripTimesFrom } from './finalItineraryGate.js';
import { resolveTourEndTime, arrivalRestDayInfo, isAirportHomeMetro } from './constants.js';
import { fitStaysToClosing, fixClosedStops, warnClosedStops } from './closedStops.js';

/**
 * 2026-10-26 운영자 승인: 도착 휴식일 여부 — **요청 입력**으로만 계산(모델이 쓴 Day1 city 무관).
 *   sync 경로는 handlerCore 가 계산한 ctx.arrivalRestDay(boolean)를 그대로, worker 경로는 ctx.body + shaped
 *   공항·도시로 같은 식(arrivalRestDayInfo + arrivalRestDayCityKey + resolveTourEndTime)을 다시 계산한다.
 */
export function arrivalRestDayFromCtx(ctx = {}) {
  if (typeof ctx.arrivalRestDay === 'boolean') return ctx.arrivalRestDay;
  const b = ctx.body || {};
  // 1일 여행은 휴식일 없음 — handlerCore 플래그(`&& Number(durationDays) > 1`)와 같은 조건.
  if (!(Number(ctx.durationDays || b.durationDays) > 1)) return false;
  return arrivalRestDayInfo({
    arrivalTime: String(ctx.arrivalTime || b.arrivalTime || b.arrival_time || '').slice(0, 5),
    arrivalAirport: ctx.arrival_airport || b.arrival_airport || b.arrivalAirport,
    cityKey: arrivalRestDayCityKey({
      arrivalCity: ctx.arrivalCity || b.arrival_city || b.arrivalCity,
      regions: Array.isArray(ctx.regions) ? ctx.regions : b.regions,
      area: ctx.area || b.area,
    }),
    tourEndTime: ctx.tourEndTime || resolveTourEndTime(b),
  }).rest;
}
import { assertNoAvoidedStopsRemain, filterAvoidedRestaurantBuckets } from './avoidStops.js';
import { normalizeRevisits, applyRevisitNotes, keepCheckedFoodText } from './revisitPolicy.js';

// P203 (2026-05-26): routeEnrich 180s wall-clock cap.
// 배경: 5/25 prod alert step elapsed 27분 (1.67M ms) — Vercel 600s cap 도달 전
//   외부 API hang (Naver/ODsay) 또는 axios connect/TLS handshake 무한 대기.
// 결정: 180s = 99th percentile (Sample 4 outlier 151s) + 안전마진. partial 결과는
//   mutation-in-place 디자인으로 보존 (transit_from_prev 일부 누락).
// 출처: deep-search 2026-05-26 Agent A — agents/RouteAgent.js DAY_CONCURRENCY=3 +
//   Phase 2.4/2.5/2.6 sequential + Naver 5s + ODsay 12s × retry 누적 = 27분 가능.
const ROUTE_ENRICH_TIMEOUT_MS = 180_000;

/**
 * #tour-end (2026-06-05): RouteAgent time-stitch 후 최종 종료 시각 cap (권위 enforcer).
 *
 * 왜 여기인가 (prod 9f9f37a1 / f80d7219 / 61e8405d 마커 ground truth):
 *   - expandBlocksToItinerary 의 cutoff 는 block offset 시각(pre-stitch)에 돌아, RouteAgent 가
 *     실제 transit 으로 밀어낸 최종 시각을 못 잡음 (예: offset 20:00 → 재-stitch 20:15 인사동).
 *   - 또 야간 도착 시 expand 가 Day1 을 비우면(arrivalRestDay) RouteAgent 직후엔 1-stop day 라
 *     skip → 그 후 selfHealLodgingBookend 이 [호텔, 잔여 관광, 호텔] 로 bookend 재구성 → cap 빠져나감.
 *   - 따라서 cap 은 RouteAgent stitch + selfHealLodgingBookend "후"(applyBackfillsAndTmoney 끝)에 적용해야 정확.
 *
 * 규칙: 각 day 의 관광(non-lodging/airport/travel) stop 중 start_time >= tour_end_time 이면 trim.
 *   - 관광은 종료 시각 "전"에 시작해야 함 (>= cap = 종료시각에 시작/이후 = 제거).
 *   - lodging(호텔 체크인·복귀) / airport / travel 은 보존 → 호텔 bookend + 귀가 유지.
 *   - 야간 도착으로 Day1 첫 관광이 종료시각 이후로 stitch 되면 전부 trim = 호텔 휴식 (운영자 의도).
 *   - legacy(Gemini) + block_mode 공통. 정상 09:00 시작 plan 은 관광이 종료시각 전이라 무영향.
 * @param itinerary - in-place mutation. @param tourEndTime - 'HH:MM' (default '21:00').
 */
export function applyTourEndCap(itinerary, tourEndTime) {
  const toMin = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return m ? (+m[1]) * 60 + (+m[2]) : -1; };
  const cap = /^\d{1,2}:\d{2}$/.test(String(tourEndTime || '')) ? tourEndTime : '21:00';
  const capMin = toMin(cap);
  if (capMin < 0) return;
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  const isProtected = (s) => s?.category === 'lodging' || s?.category === 'airport' || s?.category === 'travel';
  for (const day of days) {
    const stops = Array.isArray(day?.stops) ? day.stops : [];
    if (stops.length <= 1) continue;
    const kept = stops.filter((s) => {
      if (isProtected(s)) return true;        // 호텔/공항/이동 = 보존 (bookend·귀가)
      const m = toMin(s?.start_time);
      if (m < 0) return true;                 // 시각 없음 = 보존 (안전)
      return m < capMin;                      // 관광은 종료 시각 전에 시작 (>= cap = trim)
    });
    // 최소 1개 보장 + 실제 trim 발생 시에만 교체 (불필요 mutation 회피).
    if (kept.length && kept.length < stops.length) day.stops = kept;
  }
}

/**
 * arrival_guide / departure_guide 정리 + RouteAgent enrichment.
 * @param itinerary - Gemini 응답 (in-place mutation).
 * @param ctx - { apiKey, body, hotel_address, arrival_airport, departure_airport, pax, recommendedZone, recommendedZoneAddress, hotelAddressFromBody }
 */
export async function runRouteEnrichment(itinerary, ctx) {
  const {
    apiKey, body, language, hotel_address /* effective for RouteAgent */,
    arrival_airport, departure_airport, pax,
    recommendedZone, recommendedZoneAddress, hotelAddressFromBody,
    // P253 (2026-05-27): block_mode 에서 첫 번째 blocksUsed 항목 = Firestore zone_courses doc ID.
    // enrichItineraryWithRoute 의 wrapped 객체를 통해 RouteAgent data.zone_id 로 전달.
    zone_id,
    // 2026-10-24 재방문 정책: 식이 손님 반복 식당 정규화 입력(없으면 no-op).
    dietPrefs, avoidStopNames,
  } = ctx;

  // ── 2026-12-26: 그날 쉬는 곳·없어진 곳을 길찾기 전에 고친다 — 이동 안내·시각·교통비가 고친 순서로 계산된다. HTTP·Inngest 둘 다 지난다.
  const guestText = guestTextOf({ special_request: body?.special_request || body?.message, revision: { note: body?.revisionNote || body?.planner_intent_v1?.revision?.note } });
  fixClosedStops(itinerary, {
    startDate: body?.date || body?.startDate, area: body?.area || body?.regions?.[0], language, dietPrefs: dietPrefs || [], foodIndex: await loadFoodIndex().catch(() => []),
    guestText, avoidNames: avoidStopNames,
  });

  // ── 2026-12-07 (운영자 "기본 길과 같게"): legacy 여러 날 여행은 출국 컷을 길찾기 **전**에 — blockMode(expand 안 컷)와 같은 순서.
  //   길찾기 뒤에만 자르면 ① 마지막 날 밤 식당 + 고정 공항 구간이 자정을 넘겨 422(ROUTE_DAY_INFEASIBLE)
  //   ② 길찾기가 만든 숙소 복귀 카드(last_to_lodging) 뒤에 공항 stop 이 붙는다.
  //   1일 여행은 뺀다: RouteAgent 가 1일 식당을 끼니 창 안으로 당기고 면제 근거를 적는다 — 모델 시각으로 먼저 자르면 식이 손님 끼니 누락 422.
  //   blockMode 는 expand 에서 이미 잘랐다(플래그를 안 넘기는 호출도 지금 동작 그대로). 길찾기 뒤 컷은 안전망으로 남긴다(같은 입력 = 멱등).
  //   마지막 날이 출국 공항 권역 밖(예: 부산에서 인천 출국)이면 예전 순서 그대로 — 길찾기 전에 붙인 공항 stop 은 RouteAgent 가 늘 고정해서
  //   도시 간 구간(길찾기 API 실패 때 직선 ÷ 25km/h ≈ 14시간)이 자정을 넘겨 422 가 된다(검토 12/7 재현).
  if (ctx.blockMode === false && Array.isArray(itinerary?.days) && itinerary.days.length > 1) {
    cutLastDayForDeparture(itinerary, ctx, { homeMetroOnly: true });
  }

  // ── 2026-10-24 (재방문 정책 R2): 동선 계산 **전에** 반복 식당 정규화 ─────────────
  //   교체된 식당의 이동·시간·교통비가 옛 식당 기준으로 남지 않게 RouteAgent 보다 먼저. HTTP·Inngest 둘 다 이 함수를 지난다.
  //   미사용 적격(검증·요청 식이 전부) 행이 있으면 가장 가까운 행으로 교체, 소진이면 다른 날 revisit 표시(같은 날 금지).
  if (Array.isArray(dietPrefs) && dietPrefs.length > 0) {
    try {
      const foodIndex = await loadFoodIndex();
      const { changes } = normalizeRevisits(itinerary, { foodIndex, dietary: dietPrefs, avoidStopNames, language, pickFrom: restaurantsForGuest(foodIndex, guestText, avoidStopNames) }, { mode: 'replace' });
      if (changes.length > 0) console.log('[planner] revisit normalize (pre-route):', changes.map((c) => `D${c.day} ${c.action} ${c.from}→${c.to}`).join(' | '));
    } catch (e) {
      // 정규화 실패는 판정 완화가 아니다 — 종단 게이트가 같은 판정기로 다시 막는다.
      console.warn('[planner] revisit normalize (pre-route) skipped:', e.message);
    }
  }

  // ALREADY 또는 미정 → arrival_guide / departure_guide 제거
  if (!arrival_airport || arrival_airport === 'ALREADY') delete itinerary.arrival_guide;
  if (!departure_airport || departure_airport === 'ALREADY') delete itinerary.departure_guide;

  // P161 (2026-05-23): arrival_guide self-heal — Gemini 비결정성으로 통째 누락 시
  // 5-step skeleton 합성. plan 8e767d9c (2026-05-23) 사용자 신고: "도착하면 어떻게
  // 한국 입국하는 안내가 없어" — Intro 다음 빈 영역. P160 selfHealLodgingBookend
  // 패턴 동일 — arrival_airport 가 있고 ALREADY 아니면 항상 호출 (이미 채워졌으면 no-op).
  // P288 (2026-05-29): selfHeal personalize — ctx 전달 (hotel_address / recommendedZone / arrival_time).
  // Gemini prompt 변경 0 = cache miss risk 0. P276+P277 buildPrompt 강화 대안.
  selfHealArrivalGuide(itinerary, arrival_airport, {
    hotel_address: hotel_address || hotelAddressFromBody,
    recommendedZone,
    arrival_time: body?.arrival_time || body?.arrivalTime,
  });

  // ── P274 (2026-05-29): SAFETY-CRITICAL — arrival_guide.airport 가 input mismatch 시 강제 override ──
  // 운영자 신고 (prod plan 696b273d 등 4건): input='ICN' (terminal 미지정) → Gemini 가
  //   departure_guide.airport='ICN T1' hallucinate + arrival_guide.route_to_hotel
  //   .fromStationName='인천공항2터미널' (ODsay 가 T1/T2 좌표 ~260m 인접 — 임의 선택) → 자가 모순.
  // selfHealArrivalGuide 는 airport 누락만 채움 (planPersister.js:503 `!existing.airport`
  //   분기) — Gemini hallucinate 한 airport 는 override 안 함. 본 fix 가 input truth source.
  // 비교: trim + uppercase + whitespace→underscore 정규화 → 'ICN T1' = 'ICN_T1'.
  if (arrival_airport && arrival_airport !== 'ALREADY' && itinerary.arrival_guide?.airport) {
    const normIn = String(arrival_airport).trim().toUpperCase().replace(/\s+/g, '_');
    const normOut = String(itinerary.arrival_guide.airport).trim().toUpperCase().replace(/\s+/g, '_');
    if (normOut !== normIn) {
      console.warn(`[planner P274] arrival_guide.airport mismatch (input='${arrival_airport}' vs output='${itinerary.arrival_guide.airport}') → override with input`);
      itinerary.arrival_guide.airport = arrival_airport;
      itinerary.quality_warnings = itinerary.quality_warnings || [];
      itinerary.quality_warnings.push({
        kind: 'arrival_airport_overridden',
        type: 'arrival_airport_overridden',
        severity: 'high',
        message: `P274: arrival_guide.airport input='${arrival_airport}' vs Gemini output='${normOut}' → input 으로 override (terminal mismatch 자가 모순 차단)`,
      });
    }
  }

  // 2026-05-05 (운영자 요청): 숙소→공항 경로 무조건 표시 정책 강화.
  // Gemini 가 departure_guide 자체를 생성 안 한 케이스에 대비해 빈 객체라도
  // 만들어 둔다. 그래야 RouteAgent 가 route_to_airport 를 attach 할 수 있고,
  // 프론트엔드는 호텔/zone fallback 좌표로 출국 경로 카드를 항상 노출함.
  //
  // P205 (2026-05-26): nested airport 누락 분기 추가. 5/26 measure 5/5 sample 모두
  // departure_guide 객체는 있지만 airport field 누락. Gemini 가 객체 emit 후 nested
  // field 누락 — backend 가 입력 departure_airport 로 보충 (B-16 SAFETY 보장).
  if (departure_airport && departure_airport !== 'ALREADY') {
    if (!itinerary.departure_guide) {
      itinerary.departure_guide = { airport: departure_airport };
      console.log('[planner] departure_guide synthesized (airport=', departure_airport, ')');
    } else if (!itinerary.departure_guide.airport) {
      itinerary.departure_guide.airport = departure_airport;
      console.log('[planner P205] departure_guide.airport self-healed (=', departure_airport, ')');
    } else {
      // P274: departure_guide.airport 가 input mismatch 시 override (arrival 패턴 동일).
      // plan 696b273d 4건: input='ICN' → Gemini='ICN T1' (added terminal) hallucinate.
      const normIn = String(departure_airport).trim().toUpperCase().replace(/\s+/g, '_');
      const normOut = String(itinerary.departure_guide.airport).trim().toUpperCase().replace(/\s+/g, '_');
      if (normOut !== normIn) {
        console.warn(`[planner P274] departure_guide.airport mismatch (input='${departure_airport}' vs output='${itinerary.departure_guide.airport}') → override with input`);
        itinerary.departure_guide.airport = departure_airport;
        itinerary.quality_warnings = itinerary.quality_warnings || [];
        itinerary.quality_warnings.push({
          kind: 'departure_airport_overridden',
          type: 'departure_airport_overridden',
          severity: 'high',
          message: `P274: departure_guide.airport input='${departure_airport}' vs Gemini output='${normOut}' → input 으로 override (terminal mismatch 자가 모순 차단)`,
        });
      }
    }
  }

  // P323 (2026-05-31): departure_guide 6필드 self-heal — block_mode 는 Gemini 가 departure_guide
  //   6필드(짐보관/세금환급/권장출발/막판쇼핑 등) 안 만들어 1/7 emit → 프론트 카드 누락.
  //   selfHealArrivalGuide 대칭. departure_airport/airport 보장 직후 + RouteAgent route_to_airport
  //   attach 전 호출 (route_to_airport 는 selfHeal 이 spread 보존). Gemini prompt 변경 0 = cache miss 0.
  if (departure_airport && departure_airport !== 'ALREADY') {
    // P-launch (2026-05-31): 멀티시티 departure = 마지막 도시 호텔 라벨 (route 와 일치, "명동 출발" 모순 제거).
    const _depRegions = Array.isArray(body?.regions) ? body.regions : [];
    // P-launch (2026-05-31): normalizeRegionKey — 한글 '부산' → 'busan'. hotelByCity 키는 영문(seoul/busan)
    //   이므로 정규화 없이 '부산' 조회하면 undefined → 첫 도시(명동) 폴백 = 비행기 놓침 risk (P321 trap).
    // 2026-10-26: departureCityKey — 실제 마지막 날 도시 → 명시 출국 도시 → regions 마지막(ja/zh 표시명 포함). 예전엔 regions
    //   마지막만 봐서 ['서울','부산','제주']+출국 부산이 제주 호텔 라벨이 됐고, ja/zh '釜山' 은 조회 실패 → 첫 도시 호텔.
    const _depCity = _depRegions.length >= 2
      ? (departureCityKey({ departureCity: body?.departure_city || body?.departureCity, days: itinerary?.days, regions: _depRegions }) || null)
      : null;
    const _departureHotelLabel = _depCity ? (body?.hotelByCity?.[_depCity] || null) : null;
    selfHealDepartureGuide(itinerary, departure_airport, {
      hotel_address: hotel_address || hotelAddressFromBody,
      recommendedZone,
      departureHotelLabel: _departureHotelLabel,
    });
  }

  // ── RouteAgent enrichment (mutates itinerary in place) ────────────────
  // 2026-05-03: routeHotelAddress = hotel_address || zone anchor. zone만 골랐어도
  // 공항↔zone 환승 경로(arrival_guide.route_to_hotel)가 정상 계산됨. 사용자가
  // Firestore에서 보는 hotel_address 필드는 그대로 빈 값 유지.
  // P203 (2026-05-26): 180s wall-clock cap — 27분 hang 차단. timeout 시 partial
  //   결과 mutation-in-place 보존 + telegram alert. plan 응답은 routeEnrich 일부
  //   누락 상태로 정상 진행 (P83 'route-blind-fallback' alert 가 user-facing degradation 추적).
  const enrichStart = Date.now();
  let timeoutId;
  try {
    await Promise.race([
      enrichItineraryWithRoute(itinerary, {
        apiKey, body, language, hotel_address, arrival_airport, departure_airport, pax,
        // P253: zone_id 전달 — RouteAgent 의 transitCache lookup 에 필요.
        zone_id,
      }),
      new Promise((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('ROUTE_ENRICH_TIMEOUT')),
          ROUTE_ENRICH_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (err) {
    if (err && err.message === 'ROUTE_ENRICH_TIMEOUT') {
      const elapsed = Date.now() - enrichStart;
      // P218: ms 원시값 + human 단위 병기 — 운영자 오해 ("63분 = 불가능") 제거.
      const es=Math.round(elapsed/1000); const eh=es>=60?`${Math.floor(es/60)}분 ${es%60}초`:`${es}초`;
      console.warn(`[routeEnrich P203] 180s timeout — partial mutation 보존 (elapsed=${elapsed}ms / ${eh})`);
      throttledTelegramAlert({
        key: 'route-enrich-timeout',
        channel: 'admin',
        severity: 'high',
        message: `🔴 <b>routeEnrich 180s wall-clock timeout (P203 cap)</b>\n\nelapsed=${elapsed}ms (${eh})\npartial mutation-in-place 결과 보존, plan 응답 진행.\n\nVercel 600s cap 도달 전 fail-fast — 27분 hang 차단.`,
      }).catch(() => {});
      // throw 안 함 — fall through to remaining steps (lodging-bookend / backfills / persist)
    } else {
      throw err;
    }
  } finally {
    clearTimeout(timeoutId);
  }
  // PR2 r3-8/r4: RouteAgent 일반 실패·타임아웃이면 병합이 건너뛰어져 blockMode 구제 표식이 남는다 — 표식을 지우고(저장 안 함)
  //   잠정 배치(창 끝)와 겹치는 앞 관광을 뺀다(못 빼면 그 식당을 뺀다). 성공 경로는 병합이 표식을 지워 여기선 no-op.
  settleUnroutedRescuedMeals(itinerary);

  // arrival_guide / departure_guide의 route_to_hotel에 zone fallback이 적용됐음을
  // 표시 — UI가 "Lotte Hotel 기준" 대신 "홍대 지역 기준"으로 라벨링할 수 있게.
  if (!hotelAddressFromBody && recommendedZoneAddress) {
    if (itinerary.arrival_guide?.route_to_hotel) {
      itinerary.arrival_guide.route_to_hotel.anchor_label = recommendedZone;
      itinerary.arrival_guide.route_to_hotel.anchor_address = recommendedZoneAddress;
    }
    if (itinerary.departure_guide?.route_to_airport) {
      itinerary.departure_guide.route_to_airport.anchor_label = recommendedZone;
      itinerary.departure_guide.route_to_airport.anchor_address = recommendedZoneAddress;
    }
  }
}

/**
 * 출국일 항공 컷 — 마지막 날 stops 를 in-place 로 고친다(blockMode.applyDepartureDayFlightCap).
 * 길찾기 전(legacy 여러 날)과 길찾기 뒤(공용 안전망) 두 자리가 같은 입력식을 쓰게 한 곳에 둔다.
 * departureTime = shaped 값 우선, 없으면 body camel → snake 를 HH:MM 으로(requestShaper 와 같은 식).
 * homeMetroOnly: 마지막 날 도시가 출국 공항 권역(constants.isAirportHomeMetro)일 때만 자른다 — 길찾기 전 자리용.
 *   권역 판정은 그날 도시(day.city)만 본다. 비어 있으면 plan area 로 짐작하지 않고 길찾기 뒤 컷에 맡긴다
 *   (서울·부산 여행에서 부산 하루를 서울 권역으로 잘못 보면 T8 의 422 가 다시 난다).
 */
function cutLastDayForDeparture(itinerary, ctx, { homeMetroOnly = false } = {}) {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  const lastDay = days[days.length - 1];
  if (!lastDay) return;
  const departureAirport = ctx.departure_airport || ctx.body?.departure_airport || '';
  // 🔴 plan area 가 아니라 **그날의 도시** — 다도시에서 area 를 쓰면 거리 보정이 무효.
  const cityKey = normalizeRegionKey(lastDay.city || '') || normalizeRegionKey(ctx.body?.area || '');
  if (homeMetroOnly && !isAirportHomeMetro(normalizeRegionKey(lastDay.city || ''), departureAirport)) return;
  applyDepartureDayFlightCap(
    lastDay.stops,
    String(ctx.departureTime || ctx.body?.departureTime || ctx.body?.departure_time || '').slice(0, 5),
    departureAirport,
    ctx.language,
    cityKey,
  );
}

/**
 * 길을 잰 뒤에 장소가 빠지면(출국 컷·종료 시각 컷) 그다음 칸의 이동 안내는 빠진 곳에서 출발하는 옛 길이다.
 * 지금 순서를 기억해 두고, 돌려준 함수를 컷 뒤에 부르면 그런 길에 _from_removed 표시를 단다(식이 손님 화면만 읽는다 — diet-dishes).
 * 편집기의 _stale 을 쓰지 않는 까닭: 그 표시는 다음 편집 때 뒤 시각까지 다시 계산하게 만든다.
 * @param {any} itinerary @returns {() => void}
 */
export function trackRemovedStops(itinerary) {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  const cameFrom = new Map();
  for (const day of days) (day?.stops || []).forEach((stop, i, all) => { if (i > 0) cameFrom.set(stop, all[i - 1]); });
  return () => {
    for (const day of days) {
      const now = new Set(day?.stops || []);
      if (day) day._routes_checked = true; // 이 표시가 없는 날은 고치기 전에 저장된 일정이다
      for (const stop of now) {
        if (stop?.transit_from_prev && cameFrom.has(stop) && !now.has(cameFrom.get(stop))) stop.transit_from_prev = { ...stop.transit_from_prev, _from_removed: true };
      }
    }
  };
}

/**
 * end_time backfill + day.lodging backfill + 새벽 stops 검출 + T-money.
 * @param itinerary - in-place mutation
 * @param ctx - { hotelByCity, body }
 */
export function applyBackfillsAndTmoney(itinerary, ctx) {
  const markRoutesFromRemovedStops = trackRemovedStops(itinerary);
  // 2026-12-26: 문 닫은 뒤까지 머물지 않게 — end_time 을 채우기 전에.
  fitStaysToClosing(itinerary, ctx.body?.date || ctx.body?.startDate);
  // ── P112 (2026-05-20): end_time backfill ──────────────────────────────
  // Gemini/RouteAgent 가 일부 stop 에 end_time 안 채우면 UI 가 "15:45-undefined"
  // 류 표시 + PDF/email/voucher downstream 깨짐. start_time + stay_min 으로
  // 자동 계산. 이미 채워진 stop 은 override X (timeline stitching 결과 존중).
  backfillStopEndTimes(itinerary);

  // ── P152 (2026-05-22): cross-city lodging stops 강제 교정 ──────────────
  // 9-시나리오 시뮬레이션 7/9 실패 (B-13). buildPrompt + userMessageBuilder
  // 만으로는 Gemini 비결정성을 못 잡음 → 마지막 안전망. day.city 와 다른 도시
  // 명시한 lodging stop 을 city-appropriate placeholder 로 강제 override.
  correctCrossCityLodgingStops(itinerary, ctx.hotelByCity, ctx.body?.recommendedZones);

  // ── P119/P120/P123 (2026-05-20): day.lodging + 새벽 stops + 도시별 호텔 ──
  // plan 4792076e + 209de47b 회귀 동시 차단. 자세한 로직은 planPersister wrapper.
  // P123: hotelByCity (사용자 wizard 도시별 호텔) 우선 — Gemini wrong-city 호텔 override.
  backfillDayLodging(itinerary, ctx.hotelByCity);
  runUnreasonableStopTimesCheck(itinerary, ctx.body);

  // ── P143 (2026-05-22): intercity KTX → 첫 stop 90min+ 공백 detect ──
  // RouteAgent Phase 2.4 stitch 실패 또는 Gemini 임의값 silent pass 케이스.
  // quality_warnings 에 박제 → 운영자 UI panel (P121 QualityWarningsPanel) 즉시 노출.
  pushIntercityGapWarnings(itinerary);

  // ── P162 (2026-05-23): daily_budget_summary self-heal ────────────────
  // Gemini 가 daily_budget_summary 통째 비우는 회귀 (plan 36c12df2). UI 빈 칸 →
  // 결제 가치 체감 저하. stop count 기반 추정값 생성.
  // P289 (2026-05-29): pax 기반 personalize — ctx 전달 (Gemini prompt 변경 X).
  selfHealDailyBudget(itinerary, { pax: ctx.body?.pax });

  // ── #1227 후속 (2026-08-04): 출국일 항공 컷 — legacy 경로 배선 ────────
  // applyDepartureDayFlightCap 은 blockMode expand 안에서만 호출돼서 legacy(Gemini)
  // plan 은 프롬프트 한 겹(P124 "NEVER: stop start_time > departure_time - 180min")
  // 뿐이었다. validator 의 departure_time 규칙은 식사 누락(B-MEAL)만 본다.
  // 운영 실측 — departure_time 이 들어간 legacy plan **2/2 가 이륙 30분 전 공항 도착**:
  //   358e84c9 [lodging 06:30] [airport 09:31] / 6ee989d2 [lodging 06:30] [travel 09:35]
  //   (둘 다 10:00 ICN 출발. 품질점수 79점 — 지표도 못 본다.)
  // selfHealLodgingBookend "앞" 에 둔다 — 공항 stop 의 _airport_transit_est_min 이
  //   먼저 붙어야 합성 숙소 체크아웃이 공항 도착보다 늦게 잡히지 않는다(#1231 과 같은 구멍).
  //   trim 은 lodging 을 보호하므로 bookend 앞/뒤 어느 쪽이어도 결과가 같다.
  // block_mode 는 expand 에서 이미 적용됐다 → 여기서는 no-op(멱등).
  // 2026-12-07: legacy 여러 날은 runRouteEnrichment 맨 앞에서도 같은 함수로 자른다 — 여기는 길찾기가 시각을 다시 이은 뒤의 안전망.
  cutLastDayForDeparture(itinerary, ctx);
  // 2026-10-24: 출국 11:00 전 조식 면제 안내 — 항공 컷 뒤(컷으로 food 가 빠진 경우 포함), 블록·legacy 공용 지점.
  applyDepartureBreakfastNote(itinerary, {
    departureTime: ctx.departureTime || ctx.body?.departureTime || ctx.body?.departure_time,
    language: ctx.language,
  });

  // ── P270 (2026-05-28): lodging bookend self-heal (dead code 복구) ───
  // 운영자 의도 "호텔=동선 anchor, Day 시작/마지막 호텔" SSOT 박제. block_mode plan
  // (zone_courses JSON 의 stops 자체에 lodging 없음) 의 Day 마지막 stop 이 food 등
  // non-lodging 일 때 synthesized lodging stop append. backfillDayLodging 이 day.lodging
  // 채운 후 호출 (synthesized name 기본값 사용 가능).
  // P290 (2026-05-29): personalize — ctx 전달 (P288/P289 패턴 동일).
  //   단일 도시 plan + 사용자 hotel/zone 입력 시 placeholder 대신 user input 사용.
  //   day.lodging?.name 우선 (multi-city 보존). Gemini prompt 변경 0 = cache miss risk 0.
  selfHealLodgingBookend(itinerary, {
    hotel_address: ctx.hotel_address || ctx.hotelAddressFromBody,
    recommendedZone: ctx.recommendedZone,
    // P-launch (2026-05-31): 합성 호텔 stop 4lang tip + block_mode 정상 bookend 표시 suppress.
    language: ctx.language,
    blockMode: ctx.blockMode,
    // 2026-10-26: 블록모드 휴식일 빈 Day1 → 체크인 숙소 1개(이후 cap → applyArrivalRestNote 가 이 숙소에 안내).
    arrivalRestDay: arrivalRestDayFromCtx(ctx),
  });

  // ── #tour-end (2026-06-05): 종료 시각 cap — selfHealLodgingBookend "후" 적용 (권위 enforcer) ──
  // ground truth (plan 61e8405d 마커): 야간 도착 시 expand 가 Day1 을 비우면(arrivalRestDay)
  //   applyTourEndCap 을 RouteAgent 직후에 두면 1-stop day 라 skip → 이후 selfHealLodgingBookend 이
  //   [호텔, 잔여 관광(20:00), 호텔] 로 bookend 재구성 → cap 빠져나감. bookend 추가 "후" 여기서 최종 trim.
  //   관광 start_time >= tour_end_time 제거, lodging/airport/travel 보존. RouteAgent stitch + selfHeal 후
  //   최종 시각 기준이라 9f9f37a1(20:15 인사동) + f80d7219(20:00 경복궁) 모두 enforce. T-money 전 호출 = 정합.
  //   2026-10-26: 종료 시각 = constants.resolveTourEndTime(camel 우선 + snake) — 게이트·안내와 같은 값.
  applyTourEndCap(itinerary, resolveTourEndTime(ctx.body || {}));
  markRoutesFromRemovedStops();

  // ── 2026-10-26 (운영자 승인): 도착 휴식일 안내 — cap "바로 뒤"(cap 으로 저녁이 빠진 경우 포함). Day1 food 0 일 때만.
  //   휴식일 판정 = arrivalRestDayFromCtx(요청 입력 — 게이트 tripTimes 와 같은 값).
  applyArrivalRestNote(itinerary, {
    restDay: arrivalRestDayFromCtx(ctx),
    tourEndTime: resolveTourEndTime(ctx.body || {}),
    language: ctx.language,
  });
  // 2026-11-02 (운영자 결정 ③ — PR3): 1일 출국일에 출국 활동 마감 때문에 못 넣은 끼니(day.exempt_meals, RouteAgent 기록) → 공항 식사 안내.
  applyDepartureMealNote(itinerary, { language: ctx.language });

  // ── 2026-12-25: 그날 쉬거나 없어진 곳이 남았으면 운영자 경고(고치는 일은 길찾기 전 fixClosedStops).
  warnClosedStops(itinerary, ctx.body?.date || ctx.body?.startDate);

  // ── T-money 서버 계산 ─────────────────────────────────────────────────
  calculateTmoney(itinerary);
}

/**
 * Must-visit 맛집 추천 (DB 기반 — Gemini 미경유). dietPrefs 기준 per-style bucket.
 * @returns foodIndex (handlerCore 가 persistPlan 에 forward).
 */
export async function applyRecommendedRestaurants(itinerary, ctx) {
  const { area, dietPrefs, regions, blockModeUsed, language, styles, avoidStopNames } = ctx;
  // 2026-10-24 (식이 준수 P3): 종단 게이트의 필수 끼니 판정에 출국·도착 시각 — sync 경로는 shaped 값,
  //   worker 경로는 body(camel/snake) 에서 같은 방식으로 읽는다.
  //   2026-10-26: 도착 휴식일 판정 입력(공항·도시·투어 종료) — 모든 실행 경로가 같은 값을 넘긴다.
  const tripTimes = tripTimesFrom({
    departureTime: ctx.departureTime || ctx.body?.departureTime || ctx.body?.departure_time,
    arrivalTime: ctx.arrivalTime || ctx.body?.arrivalTime || ctx.body?.arrival_time,
    arrivalAirport: ctx.arrival_airport || ctx.body?.arrival_airport || ctx.body?.arrivalAirport,
    departureAirport: ctx.departure_airport || ctx.body?.departure_airport || ctx.body?.departureAirport,
    area: ctx.area || ctx.body?.area,
    regions: ctx.regions,
    tourEndTime: ctx.tourEndTime || resolveTourEndTime(ctx.body || {}),
    meal_windows: mealWindowsFromCtx(ctx), // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창(다일 = null → 전달 안 됨)
    arrival_rest_day: arrivalRestDayFromCtx(ctx), // 2026-10-26: 게이트 휴식일 판정 = 요청 입력 기준 플래그
  });
  // 동선 5km 이내 + plan 미포함 식당 중 rating × log(reviews) 상위 10개씩.
  // dietPrefs 기준 per-style bucket: { general, vegan?, halal? } — 섞지 않음.
  // 2026-05-05 regression fix: 이전엔 general만 노출 → vegan/halal 사용자도
  // 일반 식당만 봤음. SAFETY-CRITICAL (CLAUDE.md J).
  let foodIndexForQuality = [];
  try {
    const foodIndex = await loadFoodIndex();
    foodIndexForQuality = foodIndex;
    // 2026-05-11 (B-3 fix): regions array forward — 다도시 plan 시 도시별
    // 추천 식당 분배 (5+5 또는 4+3+3). 단도시는 regions=[area] → 기존 10개 동일.
    itinerary.recommended_restaurants = pickRecommendedRestaurantsByStyle(
      foodIndex, itinerary, area, dietPrefs, regions,
    );
    const _bucketSizes = Object.entries(itinerary.recommended_restaurants)
      .map(([k, v]) => `${k}=${Array.isArray(v) ? v.length : 0}`).join(' ');
    console.log('[planner] recommended_restaurants buckets:', _bucketSizes);
  } catch (recErr) {
    // Non-critical — plan still ships if recommendation fails.
    console.warn('[planner] recommended_restaurants failed:', recErr.message);
    itinerary.recommended_restaurants = { general: [] };
  }
  // planner-intent-v1 (2026-08-24): recommended_restaurants comes straight from the
  // food DB, not from the itinerary's stops — the avoid-list removal above never
  // sees it, so an avoided restaurant could resurface here even on a clean plan.
  itinerary.recommended_restaurants = filterAvoidedRestaurantBuckets(itinerary.recommended_restaurants, avoidStopNames);
  // P324 (2026-05-31): block_mode dietary SAFETY — block_mode 는 validateResponse(legacy 의 dietary
  //   검증처)를 handlerCore:319 `if(!itinerary)` 가드로 우회 → food stop 최종 후 halal/vegan/vegetarian
  //   coverage warning 재검증 (warning-only, P280 retry loop 회피). legacy 는 validateResponse 가 처리.
  if (blockModeUsed) applyBlockModeDietaryWarnings(itinerary, dietPrefs, { language });

  // ── 종단 식이/식사 게이트 (2026-08-24 planner-trust) ────────────────────────
  //   여기가 **저장 전 마지막 mutation 지점**이다 (routeEnrich → backfill/tour-end cap →
  //   추천 주입까지 끝난 뒤). HTTP handlerCore 와 Inngest worker 가 둘 다 이 helper 를
  //   부르므로 게이트를 여기 하나만 두면 두 경로가 같이 막힌다.
  //   block_mode 는 runGeminiPipeline(=validateResponse)을 통째로 우회하므로 이 지점이
  //   유일한 식이 검증처다. 실패 = throw → 저장·응답 안 함. warning 박제로 통과시키지 않는다
  //   (applyBlockModeDietaryWarnings 의 coverage warning 은 그대로 두되, critical 은 별개).
  //   식이 요구 없는 손님은 no-op (기존 동작 무변).
  // ── 재생성 avoid 리스트 — 최종 안전망 (planner-intent-v1, 2026-08-24) ────────
  //   실제 제거는 이제 route enrichment "전" (handlerCore/worker — removeAvoidedStopsOrThrow)
  //   에서 끝난다. 여기서 다시 지우면 이미 transit_from_prev/adjacency 가 붙은 stop 배열을
  //   변형해 인접 구간 데이터가 stale 해진다 — 그래서 여기는 **assert-only**: 제거가
  //   실제로 됐는지 재확인만 하고, 남아있으면(배선 버그) 조용히 통과시키지 않고 throw.
  //   식이 게이트 "앞" 에 둔다 — 필터로 바뀐 최종 일정이 식이 검증을 받아야 한다.
  assertNoAvoidedStopsRemain(itinerary, avoidStopNames, blockModeUsed ? 'block_mode' : 'post_response');
  // 식이 손님: 모델이 쓴 추천 메뉴·팁 대신 식당 행의 등급 문구만 남긴다(재방문 안내는 아래에서 다시 붙는다).
  keepCheckedFoodText(itinerary, { foodIndex: foodIndexForQuality, dietary: dietPrefs, language });

  assertFinalItineraryValid(
    itinerary,
    { language, dietary: dietPrefs, styles, foodIndex: foodIndexForQuality, tripTimes },
    blockModeUsed ? 'block_mode' : 'post_response',
  );
  // ── 종단 중복 게이트 — 식이 요구 유무와 무관하게 항상 (2026-08-24) ─────────
  //   같은 지점(저장 전 마지막 mutation 뒤)에서 관광지·식당 중복도 fail-closed.
  //   2026-10-24 재방문 정책: 동선 계산 뒤라 교체 없이 표시만 정리(markOnly — 항공 컷 등으로 첫 방문이 지워진
  //   stop 의 revisit 표시 제거, 소진된 다른 날 반복 표시) → 같은 ctx 로 판정. 교체가 필요한 반복은 그대로 거부(422).
  const revisitCtx = { foodIndex: foodIndexForQuality, dietary: dietPrefs, avoidStopNames, language };
  normalizeRevisits(itinerary, revisitCtx, { mode: 'markOnly' });
  applyRevisitNotes(itinerary, { language }); // 정규화 결과 재방문에만 안내 1문장(기존 안내 제거 후 — R6)
  assertNoDuplicateStops(itinerary, blockModeUsed ? 'block_mode' : 'post_response', revisitCtx);
  return foodIndexForQuality;
}

/**
 * 가격 계산 (KRW + USD).
 */
export function computePricing(vehicle, durationDays) {
  const priceKRW = calcPrice(vehicle, durationDays);
  const exchangeRate = Number(process.env.KRW_USD_RATE) || USD_TO_KRW;
  const priceUSD = Math.round(priceKRW / exchangeRate * 100) / 100;
  return { priceKRW, priceUSD };
}

/**
 * Firestore 저장. handlerCore 가 await withStep('persistPlan', () => savePlan(...)) 로 호출.
 */
export async function savePlan(adminDb, ctx) {
  return persistPlan(adminDb, ctx);
}
