/**
 * POST /api/recalc-transit
 *
 * Recalculates transit_from_prev for _stale segments only.
 * Called after user edits (add/delete/reorder stops) to refresh
 * transit data without regenerating the entire plan.
 *
 * Body: { planId: string, dayIndex: number, token?: string }
 * Auth: ownerUid match OR accessToken match
 *
 * Flow:
 *   1. Read plan from Firestore
 *   2. Find _stale transit segments in the specified day
 *   3. For each stale pair: re-geocode if needed, call ODsay + Naver
 *   4. Re-stitch times from the first stale index onward
 *   5. Clear _stale flags
 *   6. Write updated day back to Firestore
 *   7. Return { ok: true, recalculated: N }
 */

import { initAdminDb } from './_shared/firebase-admin.js';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { checkIpRateLimit, getClientIp } from './_shared/ip-rate-limit.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { isPlanClosed, PLAN_CLOSED } from './_shared/plan-access.js';
import axios from 'axios';
import { formatTransitSummary } from './_odsay_helper.js';
// P330 (2026-05-31): provider 스위치 — 기본 ODsay, TRANSIT_PROVIDER=tmap 시 TMAP.
import { searchTransit } from './_transit_provider.js';
import { transitLegOpts } from './_shared/nightBusLeg.js';
// NCP Maps 키 해석 + geocode 호출 SSOT — 키 목록 복제 금지 (mood-route.js:45~ 주석).
import { geocode, resolveNcpKeys } from './_shared/mood-route.js';
import { isMergedLodgingStop, isSameLodgingMarker, isLodgingBookendPair, effectiveBookedAddress, stayMinOf, SAME_LODGING_FIELD } from './_ai_core/mergedLodging.js'; // PR2 r10/r12/r13: 같은 숙소 병합 표식(이동 0)·체류 규칙

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

// ── Firebase Admin (reuse singleton) ──
if (process.env.VERCEL_ENV !== 'preview' && !getApps().length) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (raw) {
    try { initializeApp({ credential: cert(JSON.parse(raw)) }); }
    catch (e) { initializeApp(); }
  } else {
    initializeApp();
  }
}
const db = process.env.VERCEL_ENV === 'preview' ? initAdminDb('recalc-transit') : getFirestore();

export default async function handler(req, res) {
  if (!db) return res.status(503).json({ error: 'Firestore unavailable' });
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // 비용 DoS: ODsay 대중교통 재계산(quota/비용, 운영자 80% quota 이력). per-IP 시간당 15건. fail-open.
  const _rate = await checkIpRateLimit({ db, ip: getClientIp(req), collection: 'recalc_transit_rate_limits', maxRequests: 15, errorLabel: 'transit recalcs' });
  if (!_rate.ok) {
    res.setHeader('Retry-After', String(_rate.retryAfterSec));
    return res.status(_rate.status).json({ error: _rate.error, code: 'RATE_LIMITED' });
  }

  const { planId, dayIndex, token } = req.body || {};
  if (!planId || dayIndex === undefined || dayIndex === null) {
    return res.status(400).json({ error: 'planId and dayIndex are required' });
  }

  try {
    // 1. Read plan
    const snap = await db.collection('plans').doc(planId).get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    const plan = snap.data();

    // Auth check: owner(verified token) or accessToken or unprotected legacy guest.
    // 🔴 보안: 이전엔 Authorization: Bearer 원문을 verifyIdToken 없이 raw uid 로 비교 →
    //   피해자 Firebase uid 만 알면 owned plan 의 transit 을 무단 재계산(변조) 가능했다.
    //   이제 verifyUserToken 으로 검증된 auth.uid 만 owner 로 인정한다.
    //   (프론트 usePlanEditor 가 user.getIdToken() 을 authFetch 로 전송하도록 동반 변경.)
    let uid = null;
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const auth = await verifyUserToken(req);
      if (auth.ok) uid = auth.uid;
    }
    const isOwner = uid && plan.uid === uid;
    const hasToken = plan.accessToken && plan.accessToken === token;
    // 🔴 보안: 이전엔 isGuest=!plan.uid 로 "소유자 없는 plan" 을 자격 없이 누구나 변조 가능했다
    //   (accessToken 보유 게스트 plan 도 토큰 없이 통과 = 무인증 plan 변조). 이제 accessToken 이
    //   있는 plan 은 owner 또는 token 일치만 허용. accessToken 자체가 없는 legacy 게스트 plan
    //   (보호수단 부재)만 하위호환으로 통과 — 정상 게스트 편집은 token 전달이므로 무영향.
    //   (raw uid 를 verifyIdToken 없이 비교하는 owner 경로 강화는 프론트 getIdToken 동반 필요 = 후속.)
    const unprotectedGuestPlan = !plan.uid && !plan.accessToken;
    if (!isOwner && !hasToken && !unprotectedGuestPlan) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    // 보는 기한이 지난 플랜은 다시 계산하지 않는다. 고치는 기한만 지난 때는 허용한다
    //   (마지막 날 자정 직전에 저장한 수정의 이동 시간을 마저 맞출 수 있게).
    if (isPlanClosed(plan, Date.now())) {
      return res.status(410).json({ error: 'Plan viewing period has ended', code: PLAN_CLOSED });
    }

    // 2. Get the specific day
    const days = (plan.itinerary && plan.itinerary.days) || [];
    if (dayIndex < 0 || dayIndex >= days.length) {
      return res.status(400).json({ error: 'Invalid dayIndex' });
    }

    const day = JSON.parse(JSON.stringify(days[dayIndex])); // deep clone
    const stops = day.stops || [];
    // PR2 r11/r12: 같은 숙소 재확인의 예약 숙소 주소 = 생성 때와 같은 함수(손님 호텔 주소, 없으면 저장된 권역 주소).
    const bookedAddress = effectiveBookedAddress(plan.input);

    // Find stale indices
    const staleIndices = [];
    for (let i = 0; i < stops.length; i++) {
      // PR2 r11: 이동이 null 인 stop(병합 숙소 등)도 편집으로 인접 관계가 바뀌면 편집기가 stop 단위 _stale_transit 를 단다.
      if ((stops[i].transit_from_prev && stops[i].transit_from_prev._stale) || stops[i]._stale_transit === true) {
        staleIndices.push(i);
      }
      delete stops[i]._stale_transit;
    }

    if (staleIndices.length === 0) {
      return res.status(200).json({ ok: true, recalculated: 0, message: 'No stale transits' });
    }

    if (!snap.updateTime) return res.status(409).json({ error: 'Recalculation version unavailable', code: 'RECALC_VERSION_REQUIRED' });

    console.log(`[recalc-transit] Plan ${planId} Day ${dayIndex}: ${staleIndices.length} stale segment(s)`);

    // 키 해석 = mood-route.resolveNcpKeys (SSOT). 여기서 process.env 를 직접 읽지 않는다.
    //   🔴 2026-07-27 실측 장애: 이 자리에 `NAVER_CLIENT_*` 만 있었다. prod 의 NAVER_CLIENT_*
    //   는 Developers(openapi 검색) 키로 갱신돼 maps.apigw.ntruss.com 에 401 → 아래 geocode
    //   와 map-direction/v1/driving 이 전부 실패하고, 편집 후 재계산이 조용히 flat 25분
    //   fallback 으로 떨어져 있었다 (같은 병으로 죽은 5곳 중 하나 — #1183 참조).
    const { clientId, clientSecret } = resolveNcpKeys();

    // 3. Geocode stops that lack coordinates
    for (const stop of stops) {
      if (stop.lat && stop.lng) continue;
      if (!clientId || !clientSecret) continue;

      const name = stop.name || stop.display_name || '';
      const address = stop.address || '';
      const queries = [address, name].filter(Boolean);

      for (const query of queries) {
        try {
          const coord = await geocode(query, clientId, clientSecret);
          if (coord) {
            stop.lng = coord.lng;
            stop.lat = coord.lat;
            stop._geocoded = true;
            break;
          }
        } catch (e) {
          console.warn(`[recalc-transit] Geocode failed for "${query}":`, e.message);
        }
      }
    }

    // PR2 r13: 편집으로 새로 이웃한 같은 숙소(표식 없음)도 생성과 같은 규칙이면 병합 표식을 단다 — 편집된 구간(stale)에서만.
    //   규칙 = RouteAgent.stitchStartMins: 50m 좌표 규칙, 또는 도시 이동일이 아닌 날의 좌표 없는 북엔드(mergeBookend: !isCityChangeDay).
    //   r14: 도시 이동일 = 생성과 같은 판정(RouteAgent: isMultiCity(regions ≥ 2) && intercity_transit.mode) — 단일 도시 플랜의 mode 만으로는 아님.
    //   regions = 저장 입력(planPersister 가 요청과 같은 규칙으로 저장), 없으면 itinerary.regions(RouteAgent 와 같은 대체 순서).
    const inputRegions = plan.input && Array.isArray(plan.input.regions) ? plan.input.regions : null;
    const savedRegions = inputRegions || (plan.itinerary && Array.isArray(plan.itinerary.regions) ? plan.itinerary.regions : []);
    const cityChangeDay = savedRegions.length >= 2 && !!(day.intercity_transit && day.intercity_transit.mode);
    for (const idx of staleIndices) {
      if (idx > 0 && (isSameLodgingMarker(stops[idx - 1], stops[idx]) || (!cityChangeDay && isLodgingBookendPair(stops, idx, bookedAddress)))) {
        stops[idx][SAME_LODGING_FIELD] = true;
      }
    }

    // 4. Recalculate transit for each stale segment
    let recalculated = 0;
    const BUFFER_MIN = 5;

    for (const idx of staleIndices) {
      // PR2 r14: 편집된 구간의 옛 대중교통 상세(travelFromPrev — 지운·옮긴 앞 장소 기준 노선·요금)는 틀린 안내다. 재계산은 상세를
      //   만들지 않으므로 병합·재조회·좌표 없어 재조회 못 한 stop 모두 지운다(생성 병합·첫 stop 과 같은 null).
      stops[idx].travelFromPrev = null;
      // PR2 r10: 같은 숙소로 합친 표식은 이동이 없다 — 재조회하지 않는다(편집으로 앞 stop 이 바뀌면 isMergedLodgingStop 이 거짓 = 일반 재조회).
      if (isMergedLodgingStop(stops, idx, bookedAddress)) {
        stops[idx].transit_from_prev = null;
        continue;
      }
      if (idx === 0) {
        // First stop has no prev -- just clear stale
        if (stops[0].transit_from_prev) {
          delete stops[0].transit_from_prev._stale;
        }
        continue;
      }

      const prev = stops[idx - 1];
      const curr = stops[idx];

      if (prev.lat && prev.lng && curr.lat && curr.lng) {
        // Parallel: Naver Driving + ODsay Transit
        const [naverResult, odsayResult] = await Promise.allSettled([
          (clientId && clientSecret) ? axios.get('https://maps.apigw.ntruss.com/map-direction/v1/driving', {
            params: {
              start: `${prev.lng},${prev.lat}`,
              goal: `${curr.lng},${curr.lat}`,
              option: 'traoptimal',
            },
            headers: {
              'X-NCP-APIGW-API-KEY-ID': clientId,
              'X-NCP-APIGW-API-KEY': clientSecret,
            },
            timeout: 5000,
          }) : Promise.reject(new Error('no credentials')),
          searchTransit(prev.lng, prev.lat, curr.lng, curr.lat, transitLegOpts(prev, curr, day.date)),
        ]);

        let durationMin = 25;
        let drivingMin = null;

        if (naverResult.status === 'fulfilled' && naverResult.value && naverResult.value.data && naverResult.value.data.code === 0) {
          const summary = naverResult.value.data.route.traoptimal[0].summary;
          durationMin = Math.floor(summary.duration / 60000);
          drivingMin = durationMin;
        }

        if (odsayResult.status === 'fulfilled' && odsayResult.value) {
          const pt = formatTransitSummary(odsayResult.value);
          if (pt && pt.method !== 'walk') {
            curr.transit_from_prev = {
              method: pt.method || 'subway',
              instruction_en: pt.summary || '',
              step_by_step: (pt.steps || []).map(s => s.description),
              est_min: pt.duration || durationMin,
              est_fare_krw: pt.fare || 0,
              source: 'odsay',
            };
          } else if (pt && pt.method === 'walk') {
            curr.transit_from_prev = {
              method: 'walk',
              instruction_en: pt.summary || `Walk ${durationMin} min`,
              step_by_step: [],
              est_min: pt.duration || durationMin,
              est_fare_krw: 0,
              source: 'odsay',
            };
          } else {
            curr.transit_from_prev = {
              method: 'car',
              instruction_en: '',
              step_by_step: [],
              est_min: drivingMin || durationMin,
              est_fare_krw: 0,
              source: 'naver_fallback',
            };
          }
        } else {
          curr.transit_from_prev = {
            method: 'car',
            instruction_en: '',
            step_by_step: [],
            est_min: drivingMin || durationMin,
            est_fare_krw: 0,
            source: 'naver_fallback',
          };
        }
      } else {
        // 좌표가 없어 새로 계산하지 못했다 — 옛 길은 지우거나 옮긴 앞 장소에서 출발하므로 남기지 않는다(예전엔 표시만 지워 맞는 길처럼 보였다).
        curr.transit_from_prev = null;
      }

      // Clear stale flag
      if (curr.transit_from_prev) {
        delete curr.transit_from_prev._stale;
      }
      recalculated++;
    }

    // 5. Re-stitch times from earliest stale index onward
    const stitchFrom = Math.max(1, Math.min(...staleIndices));
    if (stops[stitchFrom - 1] && stops[stitchFrom - 1].start_time) {
      let currentMin = parseTime(stops[stitchFrom - 1].start_time);
      for (let i = stitchFrom; i < stops.length; i++) {
        // PR2 r10: 같은 숙소 병합 = 이동·버퍼 0, 앞 숙소 시각 + 체류(명시 0 유지)·자정 넘김 금지 — RouteAgent.stitchStartMins 와 같은 규칙.
        if (isMergedLodgingStop(stops, i, bookedAddress)) {
          currentMin = Math.max(currentMin, Math.min(currentMin + stayMinOf(stops[i - 1]), 24 * 60 - 1));
          stops[i].start_time = formatTime(currentMin);
          continue;
        }
        const prevStay = stayMinOf(stops[i - 1]); // r13: 명시 0 은 0(생성 규칙과 같음) — 예전 `|| 60` 은 편집 한 번에 +60분
        const transitMin = (stops[i].transit_from_prev && stops[i].transit_from_prev.est_min) || 25;
        currentMin += prevStay + transitMin + BUFFER_MIN;
        stops[i].start_time = formatTime(currentMin);
      }
    }

    // 6. Write back to Firestore
    day.stops = stops;
    const updatedDays = [...days];
    updatedDays[dayIndex] = day;

    try {
      await db.collection('plans').doc(planId).update({
        'itinerary.days': updatedDays,
        lastTransitRecalcAt: Date.now(),
      }, { lastUpdateTime: snap.updateTime });
    } catch (error) {
      if (error.code === 9 || error.code === 'failed-precondition' || error.code === 'FAILED_PRECONDITION') {
        return res.status(409).json({ error: 'Plan changed during recalculation', code: 'RECALC_CONFLICT', savedEditUnaffected: true });
      }
      throw error;
    }

    console.log(`[recalc-transit] Done. Recalculated ${recalculated} segment(s)`);

    // ── Stats tracking (non-blocking) ──
    recordRecalcStat('success').catch(() => {});

    return res.status(200).json({ ok: true, recalculated });

  } catch (err) {
    console.error('[recalc-transit] Error:', err);
    recordRecalcStat('error').catch(() => {});
    return res.status(500).json({ error: 'Internal server error' });
  }
}

function parseTime(timeStr) {
  const [h, m] = (timeStr || '09:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatTime(totalMin) {
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ── Firestore stats counter (non-blocking) ──────────────────────────────
async function recordRecalcStat(outcome) {
  try {
    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const monthKey = `${kst.getFullYear()}-${String(kst.getMonth() + 1).padStart(2, '0')}`;
    const dayKey = `${monthKey}-${String(kst.getDate()).padStart(2, '0')}`;
    const field = outcome === 'success' ? 'recalcSuccess' : 'recalcError';
    const inc = FieldValue.increment(1);

    await db.collection('api_stats').doc(monthKey)
      .collection('daily').doc(dayKey)
      .set({ [field]: inc, lastUpdated: new Date().toISOString() }, { merge: true });
  } catch (e) {
    console.warn('[recalc-transit] Stats write error:', e.message);
  }
}
