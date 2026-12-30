/**
 * POST /api/mood-parse-schedule — MOOD 자유 텍스트 일정 → 구조화 장소 리스트 (운영자/광고사 전용)
 *
 * 용도: 운영자가 MOOD 카톡 일정(픽업/드롭/장소/시간/사람 뒤섞인 자유텍스트)을 붙여넣으면
 *   주소록을 읽고 글의 모양 또는 Gemini로 장소 추출 → 주소록 매칭 → 네이버 좌표화 →
 *   서비스(vehicle/manager/airport) 추천 까지 한 번에 돌려준다.
 *
 * 인증: Authorization: Bearer <Firebase ID token>.
 *   - verifyUserToken + emailVerified + isAllowedEmail (allowlist.emails) 게이트.
 *   - 쓰기가 아니라 조회성이지만 MOOD 내부 데이터(주소록/이사님 등)라 allowlist 로 게이트한다.
 *
 * Body: { text: string }  — MOOD 가 준 자유 텍스트 일정.
 *
 * 처리 파이프라인:
 *   ① 모든 줄을 읽을 수 있을 때만 바로 읽고, 아니면 Gemini로 글 전체를 읽는다.
 *      각 stop: { order, rawText, personOrPlace, addressHint, action, timeHint }.
 *      □■ 같은 마커·이모지는 무시 (실제 이동 지점만).
 *   ② 각 stop 을 주소록(mood_places: {name, address, lat, lng, isDirector}) 이름 매칭.
 *      personOrPlace 가 주소록 name 과 일치/포함 → 저장된 주소·좌표 재사용(matchedFromPlacebook).
 *      매칭된 place 가 isDirector=true 면 이사님(vehicle 서비스) 신호.
 *   ③ 주소록 미매칭 stop 은 네이버 geocode (addressHint or personOrPlace 로).
 *      실패하면 geocodeOk=false 로 표시 → 프론트가 그 stop 을 수동 확인/차단.
 *   ④ 서비스 추천:
 *      - 주소록에서 isDirector=true 인 항목이 stops 에 포함 → serviceGuess='vehicle'
 *      - 공항 키워드(공항/airport/ICN/GMP 등) 또는 공항 주소 → serviceGuess='airport'
 *      - 둘 다 아니면 → 'manager'
 *      (airport 는 vehicle 보다 우선 — 공항 이동이 명확한 서비스 구분이므로.)
 *
 * 반환:
 *   { ok: true,
 *     stops: [{ order, label, address, lat, lng, action, matchedFromPlacebook, geocodeOk }],
 *     serviceGuess, hasDirector, hasAirport, airportCodeGuess, airportDirectionGuess, needsConfirm: true }
 *     각 stop 은 timeHint("HH:mm"|'')·isAirport 도 포함 — 프론트 자동 채움용.
 *   - needsConfirm 은 항상 true (프론트가 서비스 추천을 더블체크).
 *   - geocode 실패 stop 이 있어도 ok:true (그 stop 만 geocodeOk:false) → 프론트가 개별 차단.
 *
 * 실패는 fail-soft — 500 이 아니라 구조화된 { ok:false, error, code } 로 반환.
 */
import { createLlmModel, resolveLlmApiKey, runWithLlmContext, wantsLlmMock } from './_shared/llm/index.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { getMoodAllowlist, isAllowedEmail } from './_shared/mood-allowlist.js';
import { claimHealthCheckQuota, quotaRejection } from './_shared/health-check-quota.js';
import { geocodeAddress } from './_shared/mood-route.js';
import { naverCoordToWgs84, resolveCredentialCandidates } from './place-search.js';
import {
  ADDRESS_DETAIL, addIsoDays, expandPlaceShorthand, isAirportText, isExactAddress, isInText, joinSamePlace, lacksWhere,
  minutesOfDay, timeTokens, pickupRouteRange, routePieces, writtenTimeRange, readScheduleDate, readScheduleTime, settleDayTimes, splitTimeRange, reviewTimeRanges,
  dateAbove, dateMarks, rangeDates, squash, dayPartAbove, findLeftovers, dropNextDayWords, isDateInText, isTimeInText, sourceLineOf, saysCancelled, cancelledInLine,
} from './_shared/mood-schedule-read.js';

import { findSignals } from './_shared/mood-schedule-signals.js';
import {
  bracketPassengers, mentionsDropoff, missingEndpoints, needsReturnStop, PICKUP_ADDRESS, pickupAddressLine, pickupLinks,
  readByShape, RETURN_WORD, returnLineDays,
} from './_shared/mood-schedule-shapes.js';
import { withoutPhones } from './_shared/mood-schedule-phone.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const CORS_METHODS = 'POST, OPTIONS';
const MAX_TEXT_LEN = 8000; // 붙여넣기 일정 상한 (프롬프트 폭주 방지)
const MAX_STOPS = 40; // Gemini 가 과다 추출해도 상한 (지도/요금 계산 폭주 방지)

const ALLOWED_ACTIONS = new Set(['pickup', 'dropoff', 'via', 'arrive']);

// 오류 문장이 여러 줄일 수 있어 원문 전체를 걷어낸 뒤 호출 위치만 남긴다.
function safeScheduleError(err) {
  const safe = new Error('INTERNAL_ERROR');
  if (typeof err?.name === 'string' && /^[A-Za-z][\w.-]{0,59}$/.test(err.name)) safe.name = err.name;
  if (['string', 'number'].includes(typeof err?.code) && /^(?:\d{1,5}|[A-Za-z][\w./-]{0,59})$/.test(err.code)) {
    safe.code = err.code;
  }
  const stack = typeof err?.stack === 'string' ? err.stack : '';
  const message = typeof err?.message === 'string' ? err.message : '';
  const start = message ? stack.indexOf(message) : -1;
  const frames = stack.slice(start < 0 ? 0 : start + message.length).split(/\r?\n/)
    .filter((line) => /^\s+at [^@?]+(?::\d+:\d+\)?|<anonymous>\)?|\(index \d+\))$/.test(line));
  safe.stack = [`${safe.name}: INTERNAL_ERROR`, ...frames].join('\n');
  return safe;
}

/**
 * Gemini system prompt — 자유 텍스트 → stops JSON.
 * 마커(□■●▶ 등)·이모지는 무시하고 실제 이동 지점(사람/장소)만 추출.
 */
const SYSTEM_PROMPT = `You extract an ordered list of travel stops from a messy Korean chauffeur/manager schedule.
The text is pasted from KakaoTalk and mixes pickup/dropoff, place names, person names, times, and decorative markers.

RULES:
- Read top to bottom = chronological order. First mentioned = order 1.
- IGNORE decorative markers/emojis (□ ■ ● ○ ▶ ▷ ★ ☆ - • etc.) — they are NOT places.
- A "stop" is a physical point the vehicle/manager goes to: a place (장소) OR a person to pick up/drop off.
- personOrPlace: the person name OR place name at this stop. Keep it as written (Korean if Korean).
- kind: "person" if personOrPlace is a person and the text does not say where, otherwise "place".
- addressHint: a fuller address if present in the text (e.g. "인천 강화군 ...", "서울 강남구 테헤란로 ..."). Empty string if none.
- action: one of "pickup" (손님/사람 태움), "dropoff" (내려줌), "arrive" (목적지 도착), "via" (경유/들름). If unclear, use "via".
- timeHint: the time copied exactly as written, with any word such as 오전/오후/저녁/밤/새벽 (e.g. "9:30", "저녁 7시", "1시"). Never turn "1시" into "13:00". Empty string if none.
- Keep a time range with the place where it is written. Only split it across a pickup and drop-off when they are the only two stops and there are no other times that day.
- Arrival and departure lines for the same place are two stops. Greetings, phone numbers, costs, parking or gate notes are not stops.
- "귀가" / "복귀" without a place is a stop with personOrPlace "귀가".
- cancelled: true if the text says this stop was cancelled (취소, 캔슬), otherwise false. Still list it.
- rawText: only the part of the text about this stop.
- dateHint: the date string for this stop's day, copied as written (e.g. "7/15", "7월 15일", "6일(수)", "내일"). A date header line (e.g. "7/15 일정") applies to ALL stops below it until the next date header. Empty string if no date anywhere.
- flights: flight numbers mentioned anywhere (e.g. KE765, OZ102, 7C1301) with their time/date if shown. A flight-number line is flight info, NOT a stop by itself — the actual pickup/dropoff line is the stop.
- Do NOT invent coordinates or addresses. Only extract what is written.
- If a line clearly refers to an airport (공항/ICN/GMP/인천공항/김포공항), keep that word in personOrPlace or addressHint.

OUTPUT — STRICT JSON ONLY, no markdown, no explanation:
{
  "stops": [
    { "order": 1, "rawText": "original line/snippet", "personOrPlace": "홍길동 or 강남역", "addressHint": "", "kind": "place", "action": "pickup", "timeHint": "9:30", "dateHint": "7/15", "cancelled": false }
  ],
  "flights": [
    { "flightNo": "KE765", "timeHint": "15:10", "dateHint": "7/15" }
  ]
}

EXAMPLE INPUT:
"■ 9:30 이사님 픽업 (인천 강화군 불은면)
 ■ 11:00 강남 코엑스 도착
 ■ 오후 3시 인천공항 T2 드랍"

EXAMPLE OUTPUT:
{"stops":[
 {"order":1,"rawText":"9:30 이사님 픽업 (인천 강화군 불은면)","personOrPlace":"이사님","addressHint":"인천 강화군 불은면","action":"pickup","timeHint":"9:30","dateHint":""},
 {"order":2,"rawText":"11:00 강남 코엑스 도착","personOrPlace":"강남 코엑스","addressHint":"","action":"arrive","timeHint":"11:00","dateHint":""},
 {"order":3,"rawText":"오후 3시 인천공항 T2 드랍","personOrPlace":"인천공항 T2","addressHint":"","action":"dropoff","timeHint":"오후 3시","dateHint":""}
],"flights":[]}

EXAMPLE 2 INPUT (multi-date with flight):
"7/15 일정
KE765 15:10 인천 도착
■ 15:30 인천공항 T2 픽업
■ 17:00 신라호텔 도착
7/18 일정
■ 10:00 신라호텔 픽업"

EXAMPLE 2 OUTPUT:
{"stops":[
 {"order":1,"rawText":"15:30 인천공항 T2 픽업","personOrPlace":"인천공항 T2","addressHint":"","action":"pickup","timeHint":"15:30","dateHint":"7/15"},
 {"order":2,"rawText":"17:00 신라호텔 도착","personOrPlace":"신라호텔","addressHint":"","action":"arrive","timeHint":"17:00","dateHint":"7/15"},
 {"order":3,"rawText":"10:00 신라호텔 픽업","personOrPlace":"신라호텔","addressHint":"","action":"pickup","timeHint":"10:00","dateHint":"7/18"}
],"flights":[
 {"flightNo":"KE765","timeHint":"15:10","dateHint":"7/15"}
]}`;

/** 문자열 소문자 trim 정규화. */
export function norm(s) {
  return String(s || '').toLowerCase().trim();
}

/** action 정규화 — 허용 목록 밖이면 'via'. */
function normAction(a) {
  const v = norm(a);
  return ALLOWED_ACTIONS.has(v) ? v : 'via';
}

/**
 * 날짜 힌트("7/15"·"7월 15일"·"07.15"·"2026-07-15") → ISO(YYYY-MM-DD) (2026-07-05 PR3).
 *
 * 연도 없는 표기(카톡 일정 대부분)는 오늘 기준 연도로 해석하되, 그러면 90일 넘게
 * 과거가 되는 날짜는 내년으로 넘긴다(일정은 미래 지향 — 12월에 "1/5" 받으면 내년 1월).
 * 해석 불가/무효 날짜(2/30 등)는 null — 프론트는 날짜 없음으로 취급(기존 흐름 유지).
 *
 * @param {string} hint - Gemini 가 원문 그대로 복사한 날짜 문자열.
 * @param {string} todayIso - 기준 오늘(KST) YYYY-MM-DD.
 * @returns {string|null}
 */
export function resolveDateHint(hint, todayIso) {
  return readScheduleDate(hint, todayIso).date;
}

/**
 * Gemini flights 응답 정제 (2026-07-05 PR3) — 편명 형식 검증 + 상한.
 * 편명: 항공사 코드(영숫자 2~3, 숫자 시작 가능 — 7C 등) + 편수 1~4자리.
 * @returns {Array<{flightNo:string, timeHint:string, dateHint:string}>}
 */
export function sanitizeFlights(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const f of raw.slice(0, 8)) {
    const no = String(f && f.flightNo ? f.flightNo : '').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(no) || !/\d/.test(no) || /^\d+$/.test(no)) continue;
    if (seen.has(no)) continue;
    seen.add(no);
    out.push({
      flightNo: no,
      timeHint: String(f && f.timeHint ? f.timeHint : '').slice(0, 20).trim(),
      dateHint: String(f && f.dateHint ? f.dateHint : '').slice(0, 20).trim(),
    });
  }
  return out;
}

/** 텍스트에 공항 키워드가 있는지. */
export function looksLikeAirport(...parts) {
  return isAirportText(...parts);
}

/**
 * 시각 힌트("9:30"·"09:30"·"오전 10시"·"오후 3시 30분"·"15시") → "HH:mm" (2026-07-27).
 *
 * Gemini 가 stop 마다 뽑아주는 timeHint 를 프론트 입력칸(시작 시각·이용 시간)에
 * 바로 꽂을 수 있는 형태로 정규화한다. 이전엔 뽑아놓고 응답에서 버려서 운영자가
 * 시각을 손으로 다시 쳐야 했다("AI 예약인데 수기랑 다를 게 없다").
 *
 * 💰 이용 시간은 시급×시간이라 돈에 직결 — 애매하면 **빈 문자열**을 돌려주고
 *    프론트가 기본값(최소 3시간)을 쓰게 한다. 억지 추측으로 시간을 만들지 않는다.
 *
 * @param {string} hint - Gemini 가 원문에서 복사/정규화한 시각 문자열.
 * @returns {string} "HH:mm" 또는 '' (해석 불가).
 */
export function normalizeTimeHint(hint) {
  return readScheduleTime(hint);
}

/**
 * 공항 픽업/샌딩 판정 (2026-07-27) — AI 예약이 이 값을 안 보내서 서버가 전부
 * 'pickup' 으로 저장하던 것 보완. 출국(샌딩) 건이 픽업으로 기록되던 실버그.
 *
 * 판정: 공항 지점이 동선의 **뒤쪽 절반**이면 샌딩(집→공항), 앞쪽이면 픽업(공항→집).
 *      action('pickup'/'dropoff')이 명시돼 있으면 그쪽을 우선(더 강한 신호).
 *
 * @param {Array<{isAirport:boolean, action:string}>} marks - 순서대로의 stop 요약.
 * @returns {'pickup'|'sending'|null} 공항 지점이 없으면 null.
 */
export function guessAirportDirection(marks) {
  const list = Array.isArray(marks) ? marks : [];
  const idx = list.findIndex((s) => s && s.isAirport);
  if (idx < 0) return null;
  const at = list[idx];
  if (at.action === 'dropoff') return 'sending';
  if (at.action === 'pickup') return 'pickup';
  // action 이 모호(via/arrive) → 위치로 판정. 마지막 지점 쪽이면 공항으로 가는 것 = 샌딩.
  return idx >= list.length / 2 ? 'sending' : 'pickup';
}

/**
 * 어느 공항인지 판정 (정액이 공항마다 달라 금액에 영향 — ICN 110,000 / GMP 80,000).
 * 김포 신호가 있을 때만 'GMP', 그 외 공항은 전부 기본 'ICN'.
 * 🔴 애매하면 비싼 쪽(ICN) — 운영자가 화면에서 김포로 바꾸는 건 쉽지만,
 *    싸게 잡힌 걸 못 보고 지나가면 과소청구가 된다.
 * @returns {'ICN'|'GMP'|null} 공항 신호가 아예 없으면 null.
 */
export function guessAirportCode(...parts) {
  const hay = norm(parts.filter(Boolean).join(' '));
  if (!hay) return null;
  if (hay.includes('김포') || hay.includes('gmp')) return 'GMP';
  return isAirportText(hay) ? 'ICN' : null;
}

/**
 * 잘린 JSON 응답에서 완성된 stop 객체만 회수 (최후 방어).
 *
 * maxOutputTokens 초과 등으로 응답이 중간에서 끊기면 JSON.parse 가 통째로 실패해
 * 멀쩡히 완성된 앞쪽 stop 들까지 다 버려졌다. "stops" 배열 안에서 중괄호 균형이
 * 맞는(문자열/이스케이프 인지) 최상위 객체들만 스캔해 개별 파싱으로 회수한다.
 * 뒤쪽 미완성 stop 은 버려지므로 호출측은 truncated 플래그로 운영자에게 경고할 것.
 *
 * @param {string} jsonStr - 잘렸을 수 있는 JSON 문자열.
 * @returns {object[]} 회수된 stop 객체 배열 (없으면 []).
 */
export function salvageStopsFromTruncatedJson(jsonStr) {
  const s = String(jsonStr || '');
  const arrKey = s.indexOf('"stops"');
  if (arrKey === -1) return [];
  const arrStart = s.indexOf('[', arrKey);
  if (arrStart === -1) return [];

  const out = [];
  let depth = 0;
  let objStart = -1;
  let inStr = false;
  let escaped = false;
  for (let i = arrStart + 1; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try {
          out.push(JSON.parse(s.slice(objStart, i + 1)));
        } catch { /* 개별 객체 불량 — skip */ }
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break; // 배열 정상 종료
    }
  }
  return out;
}

/**
 * Gemini 로 자유 텍스트 → stops[] 추출. 실패 시 throw (상위에서 구조화 에러로 변환).
 * @returns {{ stops: object[], truncated: boolean }} truncated=true 면 잘린 응답에서
 *   부분 회수한 것 — 프론트가 운영자에게 "뒤쪽 일정 누락 가능" 경고를 띄워야 한다.
 */
async function extractStops(text, apiKey) {
  const model = createLlmModel({ model: 'gemini-2.5-flash' }, { role: 'mood', stage: 'mood-parse', apiKey, timeoutMs: 12000 }); // maxDuration 15

  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text }] }],
    systemInstruction: { role: 'system', parts: [{ text: SYSTEM_PROMPT }] },
    generationConfig: {
      temperature: 0.2, // 추출 태스크 — 낮은 온도로 안정화
      // 🔴 2026-07-03 prod 버그 fix: gemini-2.5-flash 는 thinking 토큰이 maxOutputTokens
      //   안에서 차감됨(geminiPipeline.js 문서화). thinkingConfig 없이 2000 이면 thinking 이
      //   예산을 먹어 JSON 이 문자열 중간에서 잘림 → "Unterminated string in JSON at
      //   position 156"(Sentry) → AI_PARSE_FAILED("일정 해석 실패"). 추출 태스크라 thinking
      //   불필요 → 0 (chat.js·telegram-webhook-admin·BaseAgent 동일 규약).
      thinkingConfig: { thinkingBudget: 0 },
      maxOutputTokens: 5000, // 40 stops 상한 여유 (dateHint·flights 필드 추가로 4000→5000, ~2K 실사용)
      responseMimeType: 'application/json',
    },
  });
  // 사용량 실측 기록(비용 가시화 2026-07-09) — fire-and-forget, 실패해도 본 흐름 영향 0.
  import('./_shared/apiUsageRecorder.js').then((m) => m.recordUsageFromResponse('mood-parse', model.modelId, result.response)).catch(() => {});

  const raw = result.response.text() || '';

  // JSON 강제했지만 방어적으로 코드블록/바깥 { } 도 처리 (ai-planner-quick 패턴).
  let jsonStr = raw;
  const block = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (block) jsonStr = block[1];
  if (!jsonStr.trim().startsWith('{')) {
    const first = jsonStr.indexOf('{');
    const last = jsonStr.lastIndexOf('}');
    if (first !== -1 && last > first) jsonStr = jsonStr.slice(first, last + 1);
  }

  let parsed;
  let truncated = false;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    // 최후 방어: 응답이 그래도 잘렸으면 완성된 stop 객체만 회수(뒤쪽 미완성 stop 은 버림).
    // ⚠️ 부분 회수 = 뒤 stop 누락 가능 → truncated 플래그를 반환에 실어 프론트가
    //   운영자에게 경고(누락 확인) — 조용히 짧은 경로로 예약되는 과소청구 방지.
    //   flights 는 부분 회수 미지원(빈 배열) — 항공편 메모는 보조 정보라 fail-soft.
    const salvaged = salvageStopsFromTruncatedJson(jsonStr);
    if (!salvaged.length) throw new Error('AI 응답 JSON 파싱 실패 (수리 불가)');
    parsed = { stops: salvaged };
    truncated = true;
  }
  const stops = Array.isArray(parsed?.stops) ? parsed.stops : [];
  const flights = sanitizeFlights(parsed?.flights);
  return { stops, flights, truncated };
}

/**
 * 주소록(mood_places) 전체를 읽어 매칭용 인덱스로 반환.
 * 각 항목: { name, nameNorm, address, lat, lng, isDirector }.
 * lat/lng 는 숫자일 때만 유효 (문자열/누락은 null).
 */
/**
 * 주소록 문서의 좌표 정규화 — 손상/누락 좌표를 null 로 (2026-07-03 돈버그 fix).
 *
 * 🔴 기존 `Number(d.lat)` 는 lat 이 null/undefined 일 때 0 을 반환하고 `Number.isFinite(0)=true`
 * 라 (0,0) = null island(아프리카 앞바다)를 "유효 좌표"로 오인 → handler 가 geocode 를
 * 건너뛰고 (0,0) 재사용 → 거리요금이 지구 반바퀴로 폭발(과다청구). admin SDK 로 좌표 없이
 * 저장된 항목(예: 지오코딩 실패한 '유진집')에서 실제 발생.
 *
 * 규칙: 실제 number 이고 유한하며 한국 범위(lat 33~39, lng 124~132) 안일 때만 좌표 유효.
 * 무효면 {null,null} → handler 가 geocode 경로로 보냄(정상 처리 or 🔴 차단).
 *
 * @param {object} d - Firestore mood_places 문서 데이터.
 * @returns {{lat:number|null, lng:number|null}}
 */
export function coordFromPlaceDoc(d) {
  const lat = typeof d?.lat === 'number' && Number.isFinite(d.lat) ? d.lat : null;
  const lng = typeof d?.lng === 'number' && Number.isFinite(d.lng) ? d.lng : null;
  if (lat === null || lng === null) return { lat: null, lng: null };
  const inKorea = lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;
  return inKorea ? { lat, lng } : { lat: null, lng: null };
}

/**
 * 주소록 문서 1개 → 매칭 엔트리 배열 (2026-07-04 별칭 지원).
 *
 * aliases[] 로 표기 변형("인천공항 터미널2"↔"인천공항 T2", "트리지움아파트 311동"↔최수현)
 * 을 같은 장소로 매칭. 각 엔트리는 key(문서 id)를 가짐 — matchPlacebook 의 모호성 판정이
 * "서로 다른 장소 2곳"일 때만 포기하도록(같은 장소의 별칭 여러 개는 모호 아님).
 */
export function expandPlaceEntries(docId, d) {
  const name = typeof d?.name === 'string' ? d.name.trim() : '';
  if (!name) return [];
  const { lat, lng } = coordFromPlaceDoc(d);
  const base = {
    key: docId,
    name, // 표시는 항상 대표명
    address: typeof d.address === 'string' ? d.address.trim() : '',
    lat,
    lng,
    isDirector: d.isDirector === true,
  };
  const aliasList = Array.isArray(d.aliases) ? d.aliases : [];
  const seen = new Set();
  const out = [];
  for (const raw of [name, ...aliasList]) {
    const nm = norm(raw);
    if (!nm || seen.has(nm)) continue;
    seen.add(nm);
    out.push({ ...base, nameNorm: nm });
  }
  return out;
}

async function loadPlacebook(db) {
  const snap = await db.collection('mood_places').get();
  const places = [];
  snap.forEach((doc) => {
    places.push(...expandPlaceEntries(doc.id, doc.data() || {}));
  });
  return places;
}

/**
 * stop 의 personOrPlace 를 주소록과 매칭.
 * - 정확 일치(정규화) 우선, 없으면 포함 관계(양방향) 매칭.
 * - 짧은 이름(1글자)은 오매칭 위험이 커 포함 매칭에서 제외.
 * @returns {object|null} 매칭된 place 또는 null.
 */
export function matchPlacebook(personOrPlace, places) {
  const q = norm(personOrPlace);
  if (!q) return null;

  // 1) 정확 일치
  const exact = places.find((p) => p.nameNorm === q);
  if (exact || isExactAddress(q)) return exact || null;

  // 2) 포함 관계 — 오매칭 방지 규칙:
  //    - 방향은 "주소록명이 파싱명을 포함"(p⊇q)만 허용. 반대(q⊇p)는 짧은 주소록명이
  //      긴 이름에 잘못 걸림('유진'이 '정유진'에 매칭)이라 제거.
  //    - 서로 다른 장소 2곳 이상이면 모호 → 매칭 포기(null) → 운영자 확인 강제.
  //      (2026-07-04: 같은 장소의 별칭 여러 개가 걸린 건 모호 아님 — key 로 판정)
  if (q.length >= 2) {
    const contains = places.filter((p) => p.nameNorm.length >= 2 && p.nameNorm.includes(q));
    if (contains.length) {
      const uniquePlaces = new Set(contains.map((p) => p.key || p.nameNorm));
      if (uniquePlaces.size === 1) return contains[0];
    }
  }
  return null;
}

/**
 * 네이버 장소검색 폴백 (2026-07-04) — 주소록 미스 + 주소 지오코딩 실패 시 3차 시도.
 *
 * 지오코더는 도로명주소 전용이라 "트리지움아파트 311동"·"인천공항 터미널2" 같은
 * 건물/시설명을 못 받음 → 장소검색(POI)으로 도로명주소+좌표를 얻는다.
 * place-search.js(#1059)의 키 폴백 체인·좌표 포맷 자동감지를 재사용.
 * 성공 stop 은 searchGuessed=true — 프론트가 "검색추정, 지점 확인" 표시(오지점=요금 오차 방지).
 */
async function searchPlaceFallback(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return null;
  for (const { id, secret } of resolveCredentialCandidates()) {
    try {
      const r = await fetch(
        `https://openapi.naver.com/v1/search/local.json?query=${encodeURIComponent(q)}&display=1`,
        { headers: { 'X-Naver-Client-Id': id, 'X-Naver-Client-Secret': secret } },
      );
      if (r.status === 401 || r.status === 403) continue; // 죽은 키 → 다음 키쌍
      if (!r.ok) return null;
      const j = await r.json().catch(() => null);
      const it = j?.items?.[0];
      if (!it) return null;
      const coord = naverCoordToWgs84(it.mapx, it.mapy);
      const address = String(it.roadAddress || it.address || '').trim();
      if (!coord || !address) return null;
      return { address, lat: coord.lat, lng: coord.lng };
    } catch {
      return null; // 네트워크 오류 — 폴백 실패로 처리(운영자 검색 UI 경로)
    }
  }
  return null;
}

const ADDRESS_NUMBER = /[가-힣0-9·.]+(?:로|길|동|리|가|면|읍)\s*(?:산\s*)?\d+(?:-\d+)?(?!\d|번?길|시|분|:)/;
const ADDRESS_TAIL = new RegExp('^(?:[ ,]*(?:' + ADDRESS_DETAIL.source + '|\\d+\\s*(?:층|호|F)|본관|별관|신관)){0,4}', 'i');

// AI가 같은 줄의 주소를 생략하거나 구·번지를 줄인 경우에도 원문을 먼저 대조한다.
function writtenAddress(line) {
  const source = line.replace(/로\s+(\d+번?길)/g, '로$1');
  const core = source.match(ADDRESS_NUMBER);
  if (!core) return '';
  const tail = source.slice(core.index + core[0].length);
  const detail = tail.match(ADDRESS_TAIL)[0];
  if (ADDRESS_NUMBER.test(tail.slice(detail.length))) return '';
  const area = source.slice(0, core.index).match(/(?:^|[\s(])((?:(?:[가-힣]{2}|[가-힣]{1,6}[시군구도읍면동])\s+){1,4})$/);
  return (area?.[1] || '') + core[0] + detail;
}

// 같은 도로명·번지라도 양쪽에 적힌 행정구역이 다르면 다른 곳이다.
function addressParts(text) {
  const address = String(text || '').replace(/로\s+(\d+번?길)/g, '로$1');
  const core = address.match(ADDRESS_NUMBER);
  if (!core) return null;
  const parts = { number: core[0].replace(/\s+/g, '') };
  for (const [detail] of address.slice(core.index + core[0].length).matchAll(new RegExp(ADDRESS_DETAIL, 'gi'))) {
    parts[detail.endsWith('동') ? 'building' : 'gate'] = detail.replace(/\s/g, '').toLowerCase();
  }
  for (const token of address.slice(0, core.index).split(/[\s,(]+/)) {
    const area = token.match(/^([가-힣]+?)(?:특별자치|특별|광역)?([시군구도읍면동])$/);
    if (area) {
      if (area[2] === '구' && parts.구) parts.region = parts.구 + '구';
      parts[area[2]] = area[1];
    } else if (/^[가-힣]{2}$/.test(token)) parts.region = token;
  }
  return parts;
}

// 같은 번지로 좌표를 재사용해도 원문에 없는 동·층·건물명 등은 확인한다.
function addressWriting(address) {
  return address.replace(/^(?:(?:서울|인천|부산|대구|대전|광주|울산|세종|경기|강원|충[남북]|전[남북]|경[남북]|제주|[가-힣]{1,8}[시군구도])\s+)+/, '').replace(/\s/g, '');
}

function sameAddress(written, saved) {
  const a = addressParts(written), b = addressParts(saved);
  if (!a || !b) return false;
  const region = p => p.region || p.도 || p.시;
  if (region(a) && region(b) && region(a) !== region(b) && !(a.시 && a.시 === b.시)) return false;
  return Object.keys(a).every(key => !b[key] || a[key] === b[key]);
}

// 겹치는 줄은 사람의 이름과 주소(동·문 포함)가 모두 맞아야 쓴다.
function attachPickupAddresses(route, source, indices, places) {
  const labels = indices.filter(i => pickupAddressLine(source[i]) && !route.some(row => row.sourceLine === i));
  if (!labels.length) return false;
  const addresses = new Map(labels.map(i => [i, writtenAddress(source[i])]));
  const used = new Set();
  let unclear = false;
  for (const { stop: row, options, unique } of pickupLinks(route, labels)) {
    const saved = places.filter(p => squash(p.nameNorm) === squash(row.personOrPlace));
    const person = saved.every(p => p.key === saved[0].key) && saved[0];
    const match = unique ? options[0] : options.find(i => person && sameAddress(addresses.get(i), person.address)
      && addressWriting(addresses.get(i)) === addressWriting(person.address));
    row.sourceLines = row.sourceLines.filter(i => !labels.includes(i));
    if (!addresses.get(match)) {
      if (labels.length > 1) {
        row.ambiguousAddress = true;
        unclear = true;
      }
      if (options.some(i => isInText(row.addressHint, source[i]))) row.addressHint = '';
      continue;
    }
    used.add(match);
    if (!unique) row.confirmedKey = person.key;
    row.addressHint = addresses.get(match);
    row.sourceLines.push(match);
    row.sourceLines.sort((a, b) => a - b);
    if (row === route.at(-1)) row.action = 'pickup';
  }
  return unclear || used.size !== labels.length;
}

/**
 * stop 1건의 주소록 매칭 — 명시 장소(addressHint)가 사람 이름보다 우선 (2026-07-03).
 *
 * 왜: "르픽(정유진 픽업)" 은 정유진을 '르픽에서' 태우는 것. personOrPlace(정유진)만
 * 매칭하면 주소록의 정유진 집 주소가 이겨서 픽업 위치가 집으로 잡힘 → 동선·km·요금
 * 전부 오계산(돈 버그). 명시된 위치(addressHint)가 주소록에 있으면 그게 이긴다.
 *
 * 이사님(vehicle 판별) 신호는 위치 승자와 무관 — 어느 쪽이든 isDirector 면 켠다
 * ("르픽(이사님 픽업)" 도 차량 서비스 신호 유지).
 *
 * @returns {{ matched: object|null, directorSignal: boolean }}
 */
export function matchStopPlaces(personOrPlace, addressHint, places) {
  const byHint = matchPlacebook(addressHint, places);
  const byPerson = matchPlacebook(personOrPlace, places);
  const written = isExactAddress(addressHint) ? addressHint : isExactAddress(personOrPlace) ? personOrPlace : '';
  const matched = written
    ? [byHint, byPerson].find(p => p && sameAddress(written, p.address)) || null
    : byHint || byPerson;
  return {
    matched,
    directorSignal: !!(byHint?.isDirector || byPerson?.isDirector),
  };
}

/**
 * 서비스 추천 (더블체크 대상 — 항상 needsConfirm=true 로 프론트가 재확인).
 * 우선순위: airport(공항 이동=명확한 구분) > vehicle(이사님 동승) > manager(그 외).
 * @param {boolean} hasAirport - stops 에 공항 지점 포함 여부.
 * @param {boolean} hasDirector - stops 에 이사님(isDirector) 포함 여부.
 * @returns {'airport'|'vehicle'|'manager'}
 */
export function guessService(hasAirport, hasDirector) {
  if (hasAirport) return 'airport';
  if (hasDirector) return 'vehicle';
  return 'manager';
}

/** "10시->11시"를 통째로 주면 바뀐 쪽만 본다. */
const afterArrow = (hint) => (/\d.*(?:→|->|=>).*\d/.test(hint) ? hint.split(/→|->|=>/).pop().trim() : hint);

// 한 줄을 여러 정차가 공유해도 괄호, 주소, 대기 시각은 원문의 한 조각에서만 읽는다.
function locatePieces(route, lines) {
  for (const [i, group] of Map.groupBy(route, row => row.sourceLine)) {
    const parts = routePieces(lines[i]);
    const matches = (row, part) => isInText(row.personOrPlace || row.addressHint, part);
    const ordered = parts.length === group.length && group.every((row, n) => matches(row, parts[n]));
    for (const [n, row] of group.entries()) {
      const possible = parts.filter(part => matches(row, part));
      const timed = possible.filter(part => isTimeInText(readScheduleTime(row.hint), part));
      const same = group.filter(other => other.personOrPlace === row.personOrPlace);
      const name = squash(row.personOrPlace);
      let own;
      if (timed.length === 1 && same.every(other => other === row || !isTimeInText(readScheduleTime(other.hint), timed[0]))) own = timed[0];
      else if (ordered || (group.length === 1 && parts.length === 1)) own = parts[n];
      else if (possible.length === 1 && same.length === 1) own = possible[0];
      // 시각 하나만으로 같은 조각 안에 반복된 상호까지 구분할 수는 없다.
      if (name && own?.includes('(') && squash(own).split(name).length > 2) own = undefined;
      if (!own && possible.some(part => part.includes('('))) row.ambiguousAddress = true;
      row.sourcePiece = own;
      if (PICKUP_ADDRESS.test(row.sourcePiece)) row.action = 'pickup';
      if (row.addressHint && !isExactAddress(row.addressHint) && !isInText(row.addressHint, row.sourcePiece)
        && !row.sourceLines.some(k => k !== i && isInText(row.addressHint, lines[k]))) row.addressHint = '';
    }
  }
}

function placeTimeRanges(route, lines, dayLines) {
  const first = route[0];
  const range = first.sourceLine === route.at(-1).sourceLine
    && pickupRouteRange(lines[first.sourceLine], dayLines, route.length);
  if (range) {
    Object.assign(first, { hint: range[0], until: '' });
    Object.assign(route[1], { hint: range[1], until: '' });
    return;
  }
  // AI가 대기 시각을 다른 정차에 복사했다면 그곳에도 실제로 적힌 시각만 남긴다.
  const localTimes = new Set();
  for (const row of route.slice(0, -1)) {
    const wait = writtenTimeRange(row.sourcePiece);
    if (!wait) continue;
    // 별도 시각 없이 동선 전체 앞에 쓴 이용 범위는 장소의 대기로 옮기지 않는다.
    if (row === first && !/픽업/.test(row.sourcePiece) && route.every(r => r.sourceLine === first.sourceLine)
      && dayLines.flatMap(timeTokens).length === 2 && !isInText(row.personOrPlace || row.addressHint, row.sourcePiece.split(wait[0])[0])) continue;
    [row.hint, row.until] = wait;
    for (const t of wait) localTimes.add(readScheduleTime(t));
  }
  if (!localTimes.size) return;
  for (const row of route) {
    for (const key of ['hint', 'until']) {
      const time = readScheduleTime(row[key]);
      if (localTimes.has(time) && !isTimeInText(time, row.sourcePiece)) row[key] = '';
    }
  }
}

/**
 * AI 가 준 stops 를 원문과 맞춰 정리한다: 순서, 날짜, 시각, 취소, 글에 없는 말 (2026-12-29).
 * AI 답은 초안이다. 원문에 없는 주소는 쓰지 않고, 분명하지 않은 것은 표시해서 화면이 사람에게 묻게 한다.
 */
export function readRawStops(rawStops, pasted, todayIso, rawFlights = [], byShape = false) {
  // 빈칸과 빈 줄만 길게 이어진 글에서 느려지지 않게 줄인다.
  const text = String(pasted || '').replace(/[^\S\n]{2,}/g, ' ').replace(/\n{3,}/g, (gap) => byShape ? gap : '\n\n')
    .replace(/^((?:[^\S\n]|>)*\[[^\]\n]{1,30}\][^\S\n]*)\[(?:오전|오후)\s*\d{1,2}:\d{2}\]/gm, '$1 '); // 카톡을 복사할 때 "[이름] [오후 2:15]"로 붙는 보낸 시각
  // 날마다 1번부터 다시 매긴 번호로 정렬하면 여러 날이 섞인다. 번호가 겹치지 않을 때만 번호를 믿는다.
  const orders = rawStops.map((s) => s?.order);
  const trusted = orders.every(Number.isInteger) && new Set(orders).size === orders.length;
  const list = trusted ? [...rawStops].sort((a, b) => a.order - b.order) : rawStops;
  const str = (v) => (typeof v === 'string' ? v.trim() : '');

  const cancelled = [];
  const rows = [];
  let lastIso = null;
  let lastDateText = '';
  const allLines = text.split('\n');
  const pieces = allLines.map(squash);
  let allMarks = dateMarks(text, todayIso);
  // 같은 글자의 줄이 날마다 있으면 그날 아래의 것을, 날짜를 모르면 몇 번째인지 보고 제 줄을 찾는다.
  const sourceIndex = (s, date, dateText) => {
    if (byShape) return s.lines[0];
    const raw = str(s?.rawText);
    const piece = squash(raw);
    const hits = piece ? pieces.flatMap((line, i) => line.includes(piece) ? [i] : []) : [];
    if (!hits.length) {
      // 괄호를 생략한 AI 답이어도 장소가 한 줄에만 나오면 그 줄의 표기를 확인한다.
      const name = squash(str(s?.personOrPlace));
      if (name.length < 2) return undefined;
      const candidates = pieces.flatMap((line, i) => line.includes(name)
        && (!date || !allMarks.length || allMarks.findLast(mark => mark.line <= i)?.iso === date) ? [i] : []);
      const timed = candidates.filter(i => isTimeInText(readScheduleTime(s?.timeHint), allLines[i]));
      return candidates.length === 1 ? candidates[0] : timed.length === 1 ? timed[0] : undefined;
    }
    if (hits.length === 1) return hits[0];
    const mine = date ? hits.filter((i) => allMarks.findLast((mark) => mark.line <= i)?.iso === date) : [];
    const nth = list.slice(0, list.indexOf(s)).filter((other) => str(other?.rawText) === raw && (!mine.length || str(other?.dateHint) === dateText)).length;
    const candidates = mine.length ? mine : hits;
    // '>은행나무'의 화살표를 지우면 앞의 '은행나무 픽업'까지 일치한다.
    const exact = candidates.filter(i => allLines[i].trim() === raw);
    const choices = exact.length ? exact : candidates;
    return choices[Math.min(nth, choices.length - 1)];
  };
  // 네 자리 시각은 그 장소가 나온 줄에서만 가린다. 시각을 따로 썼으면 바로 옆의 시각 한 줄도 본다.
  const dateLines = [...allLines];
  const asTime = new Set();
  for (const s of list) {
    const time = readScheduleTime(str(s?.timeHint));
    const digits = time.replace(':', '');
    if (!digits || !text.includes(digits)) continue;
    const hint = str(s?.dateHint);
    const i = sourceIndex(s, readScheduleDate(hint, todayIso).date, hint);
    if (i === undefined || timeTokens(allLines[i]).some((t) => readScheduleTime(t) === time)) continue;
    const at = allLines[i].includes(digits) ? i : [i - 1, i + 1].find((k) => allLines[k]?.trim() === digits);
    if (at === undefined) continue;
    dateLines[at] = dateLines[at].replace(/(?<![\d-])\d{4}(?![\d-]|\s*[년./-]\s*\d)/g, (n) => {
      if (n !== digits) return n;
      asTime.add(n);
      return '    ';
    });
  }
  const dateSource = dateLines.join('\n');
  if (asTime.size) allMarks = dateMarks(dateSource, todayIso);
  const cancelledDates = [];
  /** 이 조각이 든 줄과 바로 앞뒤 줄. 장소를 다음 줄에 적는 사람도 있다. */
  const around = (piece) => {
    const line = sourceLineOf(piece, text);
    return allLines.flatMap((one, i) => (one === line ? [allLines[i - 1] || '', one, allLines[i + 1] || ''] : [])).join('\n');
  };
  /** 이 줄에 다른 곳의 이름이 적혀 있는가. 그러면 이 이름은 옆줄에서 옮겨 온 것이다. */
  const othersIn = (line, written) => list.some((other) => str(other?.personOrPlace) !== written && str(other?.personOrPlace).length > 1 && isInText(str(other.personOrPlace), line));
  const lineOf = (s) => sourceLineOf(str(s?.rawText), text);
  for (const s of list) {
    const written = str(s?.personOrPlace);
    let addressHint = str(s?.addressHint);
    const rawText = str(s?.rawText);
    // 원문에 없는 주소는 AI 가 지어낸 것이다. 그 주소로 예약하지 않는다.
    if (addressHint && !isInText(addressHint, text)) addressHint = '';
    if (!written && !addressHint && !rawText) continue;
    const dateHint = str(s?.dateHint);
    const dateText = asTime.has(dateHint) && !isDateInText(dateHint, null, dateSource) ? '' : dateHint;
    // 같은 날짜 글자가 이어지면 같은 날이다. "다음 날"이 두 줄에 있다고 이틀이 밀리지 않는다.
    const sameAsLast = Boolean(dateText) && dateText === lastDateText && lastIso;
    const { date, unclear } = sameAsLast ? { date: lastIso, unclear: rows[rows.length - 1]?.dateUnclear || '' } : readScheduleDate(dateText, todayIso, lastIso);
    if (date) { lastIso = date; lastDateText = dateText; }
    // 날짜가 "다음 날"에서 나왔으면 시각에서는 그 말을 뺀다. 두 번 세면 하루가 더 밀린다.
    const saysNext = /익일|다음\s*날|담날|이튿날/.test(dateText);
    // "1/9 …" 뒤에 "1/10 (익일) 9시"라고 적으면 익일은 1/10 을 가리킨다.
    const before = rows.length ? rows[rows.length - 1].date : null;
    const nextDate = Boolean(date) && (saysNext || (Boolean(before) && date !== before) || (sameAsLast && Boolean(rows[rows.length - 1]?.nextDate)));
    const at = sourceIndex(s, date, dateText);
    const line = allLines[at] || '';
    const prevLine = pickupAddressLine(allLines[at - 1]) ? '' : allLines[at - 1] || '';
    const nextLine = allLines[at + 1] || '';
    const nextAddress = dateLines[at + 1] === nextLine && !timeTokens(nextLine).length && !/픽업/.test(nextLine) ? nextLine : '';
    const aloneInLine = Boolean(line) && list.filter((other) => lineOf(other) === line).length === 1;
    // AI 가 준 시각이 원문 어디에도 없으면 지어낸 것이다. 비워 두면 화면이 묻는다.
    const [hint, until] = splitTimeRange(afterArrow(str(s?.timeHint)));
    const inText = (t) => (isTimeInText(readScheduleTime(t), text) ? (nextDate ? dropNextDayWords(t) : t) : '');
    const row = {
      personOrPlace: expandPlaceShorthand(written),
      addressHint,
      rawText,
      sourceLine: at,
      kind: s?.kind === 'person' ? 'person' : 'place',
      action: normAction(s?.action),
      hint: inText(hint),
      until: until ? inText(until) : '', // "9~18시" 의 끝
      dateText,
      date,
      dateUnclear: unclear || (dateText && !isDateInText(dateText, date, dateSource) ? 'not-in-text' : ''),
      dayKey: date || (dateText && unclear ? `?${dateText}` : null),
      nextDate,
      saysNext: saysNext && !nextDate,
      timeText: nextDate ? dropNextDayWords(rawText) : rawText,
      strayPlace: rawText.length > 3 && Boolean(line) && Boolean(written) && isInText(written, text) && !isInText(written, line) && (!isInText(written, around(rawText)) || othersIn(line, written)),
      ownLine: Boolean(rawText) && list.filter((other) => str(other?.rawText) === rawText).length === 1 && !/→|->|=>/.test(rawText),
      // 이 줄에 다른 주소가 적혀 있으면 AI 가 다른 날의 주소를 옮겨 온 것일 수 있다.
      otherAddress: Boolean(addressHint) && !isInText(addressHint, line) && (
        (isExactAddress(line) && isExactAddress(addressHint))
        // 픽업 바로 위나 아래에 시각 없이 주소만 적기도 한다.
        || (s?.action === 'pickup' && isExactAddress(addressHint) && isExactAddress(prevLine) && !timeTokens(prevLine).length
          && !allMarks.some((mark) => mark.line === at - 1) && !isInText(addressHint, prevLine) && !isInText(addressHint, nextAddress))
        || (isExactAddress(addressHint) && isExactAddress(nextAddress) && !isInText(addressHint, nextAddress))
        || (/\([^)\d]{4,}\)/.test(line) && !isInText(addressHint, nextAddress))),
      notInText: Boolean(written) && !isInText(written, text),
      // AI 는 취소라는데 글에서 그 말을 못 찾으면 빼지 않고 묻는다.
      cancelWord: s?.cancelled === true || saysCancelled(rawText) || (aloneInLine ? saysCancelled(line) : cancelledInLine(rawText, line)),
    };
    // 마지막 확인 화면에서 글과 나란히 보여 줄 줄 번호. 시각과 장소를 두 줄에 나눠 적었으면 둘 다.
    const beside = (k) => {
      const other = allLines[k] || '';
      if (!other.trim() || list.some((o) => o !== s && squash(str(o?.rawText)) && squash(other).includes(squash(str(o?.rawText))))) return false;
      if (pickupAddressLine(other)) return false;
      const names = [written, k === at + 1 && !nextAddress ? '' : addressHint].filter((one) => one && !isInText(one, line) && isInText(one, other));
      const when = readScheduleTime(hint);
      return names.length > 0 || (Boolean(when) && !timeTokens(line).length && timeTokens(other).some((t) => (minutesOfDay(readScheduleTime(t)) - minutesOfDay(when)) % 720 === 0));
    };
    // AI가 같은 이름의 칸을 보내도 주소록 선택이나 줄 번호에 쓰지 않는다.
    if (byShape) {
      row.sourceLines = s.lines;
      row.placeKey = s.placeKey;
      row.branchKey = s.branchKey;
      row.searchGuessed = s.searchGuessed;
      row.people = s.people;
      row.unconfirmedPeople = s.unconfirmedPeople;
      row.picksUp = s.picksUp;
      row.timeUnclear = Boolean(s.timeUnclear);
    } else {
      row.sourceLines = at === undefined ? [] : [at - 1, at, at + 1].filter((k) => k === at || beside(k));
    }
    if (s?.cancelled === true && (saysCancelled(rawText) || saysCancelled(line))) cancelled.push({ label: row.personOrPlace || addressHint || rawText, time: readScheduleTime(row.hint), piece: rawText || row.personOrPlace || addressHint });
    else rows.push(row);
    if (row.date && !rows.includes(row)) cancelledDates.push(row.date);
  }

  // 날짜가 없는 줄은 바로 앞 줄의 날이다. 비워 두면 여러 날 일정에서 모든 날에 들어간다.
  // 원문에서 그 줄 위의 날짜를 먼저 찾고, 못 찾으면 앞 줄의 날로 두고 물어본다.
  const known = new Set(rows.map((r) => r.date).filter(Boolean));
  const marks = allMarks.filter((mark, i) => {
    if (mark.head) return true;
    if (!known.has(mark.iso)) return false;
    if (!/^\d+\s*일$/.test(mark.token)) return true;
    const end = allMarks.slice(i + 1).find((m) => m.head || /^\d+\s*일$/.test(m.token))?.line || allLines.length;
    return rows.some((r) => r.date === mark.iso && r.sourceLines.some((n) => n >= mark.line && n < end));
  });
  // 이 줄의 주소가 따로 있는데 AI 가 다른 주소를 주었으면 그 주소를 쓰지 않는다. 주소록이나 사람이 정한다.
  for (const row of rows) if (row.otherAddress) Object.assign(row, { addressHint: '', notInText: true });
  // 다른 줄의 장소가 이 줄의 시각에 붙었다.
  for (const row of rows) if (row.strayPlace) row.notInText = true;
  const twins = new Map();
  for (const row of rows) twins.set(row.rawText, [...(twins.get(row.rawText) || []), row]);
  rows.forEach((row, i) => {
    const same = twins.get(row.rawText);
    const above = dateAbove(row.rawText, text, marks, same.indexOf(row), same.length);
    if (row.dayKey) {
      // AI 는 1/8 이라는데 원문에는 1/9 아래에 적혀 있다.
      if (row.date && above && !above.blocked && above.iso !== row.date && !above.several && marks.length > 1) row.dayGuess = true;
      return;
    }
    if (above && !above.blocked) {
      // 제목이 여럿인데 AI 는 그 날짜를 한 번도 말하지 않았으면, 우리가 원문에서 찾은 것이라고 알린다.
      row.dayGuess = above.several || (!known.has(above.iso) && new Set(marks.map((mark) => mark.iso)).size > 1);
      Object.assign(row, { date: above.iso, dayKey: above.iso, dateText: above.token, dateUnclear: readScheduleDate(above.token, todayIso, above.iso).unclear });
      return;
    }
    const [prev, next] = [rows[i - 1], rows.slice(i + 1).find((r) => r.dayKey)];
    if (!prev?.dayKey) return;
    Object.assign(row, { date: prev.date, dayKey: prev.dayKey, dateText: prev.dateText, dateUnclear: prev.dateUnclear });
    row.dayGuess = (Boolean(next) && next.dayKey !== prev.dayKey) || Boolean(above?.blocked && prev.dayKey === above.iso);
  });
  // 맨 앞 장소에 날짜가 없으면 첫 날의 것으로 둔다. 비워 두면 모든 날에 들어가 날마다 예약된다.
  const dated = rows.findIndex((row) => row.dayKey);
  const manyDays = new Set(rows.map((row) => row.dayKey).filter(Boolean)).size > 1;
  rows.slice(0, Math.max(0, dated)).forEach((row) => {
    const { date, dayKey, dateText, dateUnclear } = rows[dated];
    Object.assign(row, { date, dayKey, dateText, dateUnclear, dayGuess: manyDays });
  });

  rows.forEach((row) => {
    const same = twins.get(row.rawText).filter((other) => other.date === row.date);
    row.context = dayPartAbove(row.rawText, text, marks, row.date, same.indexOf(row));
  });

  // "1/3~1/5 매일" 아래의 줄은 사흘 모두에 속한다. 주소, 누락 검사, 확인 화면에서 같이 쓴다.
  const headings = new Map();
  for (const mark of marks) headings.set(mark.line, [...(headings.get(mark.line) || []), mark]);
  const ordinals = new Map(rows.filter(r => !r.date && r.dateText).map(r => [squash(r.dateText), r.dayKey]));
  let current = [];
  const lineDays = allLines.map((line, i) => {
    const titles = headings.get(i);
    if (!titles) {
      const heading = line.match(/^\s*(\d+\s*일\s*차)/)?.[1];
      const key = heading && ordinals.get(squash(heading));
      if (key) current = [key];
      return current;
    }
    // 한 줄에 서로 다른 운행을 나란히 쓴 경우 그 줄은 장소별로, 다음 줄부터는 마지막 날짜로 본다.
    const last = titles[titles.length - 1];
    if (titles.length > 1 && timeTokens(text.slice(titles[0].index, last.index)).length) {
      current = [last.iso];
      return [];
    }
    current = [...new Set([...titles.map((m) => m.iso), ...rangeDates(text, titles)])];
    return current;
  });
  const tokens = timeTokens(text);
  const intro = marks.length ? allLines.slice(0, marks[0].line) : [];
  const sharedTimes = intro.flatMap((line, i) => timeTokens(line).length >= 2 ? [i] : []);
  for (const [key, route] of Map.groupBy(rows, row => row.dayKey)) {
    const own = allLines.filter((_, i) => !manyDays || sharedTimes.includes(i)
      || lineDays[i].includes(key) || route.some(r => r.sourceLines.includes(i)));
    if (!byShape) {
      locatePieces(route, allLines);
      placeTimeRanges(route, allLines, own);
    }
    Object.assign(route[0], reviewTimeRanges(route[0].hint, own));
  }

  // 시각은 하루치씩 앞뒤를 맞춰 읽는다. 날짜가 없는 줄은 바로 앞 줄의 날로 본다. "9~18시"는 온 시각과 떠난 시각이다.
  // AI 가 "2시"를 "02:00"으로 고쳐 주고 줄도 안 주면, 원문의 "2시"를 보고 오후일 수 있다는 것을 안다.
  const spoken = (hint, date) => {
    // 다른 날에 적힌 시각을 끌어오지 않는다. 그날 것 가운데 똑같은 시각이 먼저다.
    const own = date && marks.length > 1 ? timeTokens([
      ...marks.map((mark, i) => (mark.iso === date ? text.slice(mark.index, marks[i + 1]?.index) : '')),
      ...sharedTimes.map(i => intro[i]),
    ].join('\n')) : tokens;
    const apart = (t) => minutesOfDay(readScheduleTime(t)) - minutesOfDay(readScheduleTime(hint));
    return own.find((t) => apart(t) === 0) || own.find((t) => apart(t) % 720 === 0) || '';
  };
  let from = 0;
  for (let i = 1; i <= rows.length; i++) {
    if (i < rows.length && (!rows[i].dayKey || rows[i].dayKey === rows[from].dayKey || !rows[from].dayKey)) continue;
    const slots = rows.slice(from, i).flatMap((row) => [{ row, hint: row.hint }, ...(row.until ? [{ row, hint: row.until, leaving: true }] : [])]);
    settleDayTimes(slots.map(({ row, hint }) => ({ hint, rawText: timeTokens(row.timeText).length ? row.timeText : `${row.timeText} ${spoken(hint, row.date)}`, context: row.context, nextDay: row.saysNext }))).forEach((t, k) => {
      const { row, leaving } = slots[k];
      if (leaving) Object.assign(row, { leave: t.time, leaveNextDay: t.nextDay, timeUnclear: row.timeUnclear || t.unclear });
      else Object.assign(row, { time: t.time, timeUnclear: row.timeUnclear || t.unclear, nextDay: t.nextDay, overnight: t.wrapped && (t.far || row.action === 'pickup') ? 'wrapped' : '' });
    });
    from = i;
  }
  rows.forEach((row) => { row.writtenDate = row.date; });

  // "1/9 밤 10시 픽업, 1/10 새벽 1시 드랍"은 이틀이 아니라 자정을 넘긴 한 번의 운행이다.
  // 다음 날이 픽업 없이 시작하면 앞날에서 이어진 것일 수 있다. 한 예약 길이(15시간) 안이고 앞날이 안 끝났으면 잇고 알린다.
  // 이어진 것 같지만 뒤에 낮 일정이 붙어 있어 분명하지 않으면 나눠 두고 묻는다.
  for (let i = 1; i < rows.length; i++) {
    const [prev, row] = [rows[i - 1], rows[i]];
    if (!prev.date || !row.date || row.date !== addIsoDays(prev.date, 1)) continue;
    const at = (r) => minutesOfDay(r.time);
    const leads = (r) => Boolean(r) && r.dayKey === row.dayKey && r.action !== 'pickup' && Boolean(r.time) && !/별도|따로|대기/.test(r.rawText);
    const first = rows.find((r) => r.dayKey === prev.dayKey && r.time);
    // 밤 일정 뒤 새벽 1시 반에 다시 태우는 것은 이어진 운행일 때가 많다. 잇지는 않고 묻는다.
    const onward = first && prev.action !== 'dropoff' && at(prev) !== null && row.time
      && ((row.action === 'pickup' && at(row) < 360 && at(prev) >= 1080) || (at(row) < (/스튜디오|촬영|세트|현장|로케/.test(row.personOrPlace) ? 600 : 360) && at(prev) >= 720 && row.personOrPlace && row.personOrPlace === prev.personOrPlace));
    if (onward) { row.overnight = 'maybe'; prev.overnight = prev.overnight || 'goes-on'; }
    if (!leads(row) || !first || at(prev) === null) continue;
    let end = i;
    while (leads(rows[end]) && (end === i || at(rows[end]) < 360)) end += 1;
    const last = rows[end - 1];
    const alone = !rows[end] || rows[end].dayKey !== row.dayKey || rows[end].action === 'pickup';
    const span = at(last) + 1440 - (at(first) + (first.nextDay ? 1440 : 0));
    const ended = prev.action === 'dropoff' || (prev.action !== 'pickup' && /종료|퇴근|귀가|드랍|드롭|끝/.test(prev.rawText));
    const early = at(last) < 360;
    const lone = alone && end === i + 1; // 다음 픽업부터는 별도 운행이다.
    // 앞날이 내려 주고 끝났으면, 새벽에 혼자 남은 '내려 주는 곳'만 잇는다(둘째 사람을 내려 준 것).
    const goesOn = ended ? early && end - i === 1 && row.action === 'dropoff' : early || (end - i === 1 && at(row) < 720 && (row.action === 'dropoff' || prev.action === 'pickup' || (lone && prev.action === 'via')));
    // 그날에 혼자 있는 이른 아침 도착은 따로 떠날 수 없는 줄이다. 앞 줄이 "도착"이라 끝난 것인지 모르면 묻는다.
    if (!goesOn && lone && !ended && at(row) < 480 && span <= 900) { row.overnight = 'maybe'; prev.overnight = prev.overnight || 'goes-on'; }
    if (!goesOn || span > 900) continue;
    const day = { date: prev.date, dayKey: prev.dayKey, dateText: prev.dateText, dateUnclear: prev.dateUnclear, nextDay: true, leaveNextDay: true, overnight: 'joined' };
    if (!alone && ended) continue;
    for (const r of rows.slice(i, end)) Object.assign(r, alone ? day : { overnight: 'maybe' });
    if (!alone) prev.overnight = prev.overnight || 'goes-on';
    i = end - 1;
  }

  const returns = returnLineDays(allLines, allMarks, Map.groupBy(rows, row => row.dayKey));
  const linesOf = (iso) => lineDays.flatMap((dates, i) => {
    if (returns.has(i)) return returns.get(i).includes(iso) ? [i] : [];
    if (sharedTimes.includes(i)) return [i];
    return dates.includes(iso) ? [i] : [];
  });

  // 원문에 있는데 동선에 없는 시각과 날짜. 자정을 넘긴 날의 다음 날은 이미 들어간 것이다.
  const extra = [...cancelled.map((c) => c.time), ...rawFlights.map((f) => readScheduleTime(f?.timeHint))];
  const compact = rows.some((r) => /^\D*\d{4}\D*$/.test(r.hint));
  const leftovers = findLeftovers(text, marks, rows.map((r) => ({ day: r.writtenDate, times: [r.time, r.leave || ''] })), {
    lineDays, extra, compact,
    coveredDates: [...cancelledDates, ...rawFlights.map((f) => readScheduleDate(f?.dateHint, todayIso).date), ...rows.filter((r) => r.nextDay || r.leaveNextDay).map((r) => addIsoDays(r.date, 1))],
  });

  // 장소에 배정하지 않은 "22일 일정" 같은 제목도 확인할 날짜로 남긴다.
  const readDays = new Set([...rows.map((r) => r.writtenDate), ...cancelledDates].filter(Boolean));
  const unusedTitles = allMarks.filter((m) => !m.head && /^\d+\s*일$/.test(m.token) && !readDays.has(m.iso));
  leftovers.dates.push(...unusedTitles.map((m) => m.token));
  // "1/3~1/5 매일"에서 가운데 날만 빠질 수도 있다. 하루만 읽힌 때는 아래 그물이 묻는다.
  if (readDays.size > 1) {
    const gone = rangeDates(text, allMarks).filter((iso) => !readDays.has(iso)).map((iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`);
    leftovers.dates.push(...gone);
  }
  leftovers.dates = [...new Set(leftovers.dates)].slice(0, 8);

  rows.forEach((row, idx) => { row.order = idx + 1; });
  // 장소로 분류된 픽업도 다른 날의 주소를 쓰지 않는다.
  for (const row of rows) {
    if (marks.length < 2 || !row.addressHint || (row.kind !== 'person' && row.action !== 'pickup')) continue;
    if (row.sourceLines.some((i) => !lineDays[i].length && isInText(row.addressHint, allLines[i]))) continue;
    const mine = linesOf(row.writtenDate).map((i) => allLines[i]).join('\n');
    if (mine && !isInText(row.addressHint, mine)) Object.assign(row, { addressHint: '', notInText: true });
  }
  const signals = findSignals(text, { rows, cancelled, marks, lineDays, extra, compact, days: new Set(rows.map((r) => r.dayKey).filter(Boolean)).size });
  return { rows, cancelled, leftovers, signals: byShape ? signals.filter((s) => s.kind !== 'lost-line') : signals, source: allLines, linesOf };
}

export default async function handler(req, res) {
  const JSON_HEADERS = {
    'Cache-Control': 'no-store',
    ...buildAdminJsonCors(req, { methods: CORS_METHODS, headers: 'Authorization, Content-Type' }),
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'POST only', code: 'METHOD_NOT_ALLOWED' }));
  }

  // ── 인증: Firebase ID 토큰 + 이메일 검증 ──
  const auth = await verifyUserToken(req);
  if (!auth.ok) {
    res.writeHead(auth.status, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: auth.error, code: 'AUTH_REQUIRED' }));
  }
  const email = auth.email;
  if (!auth.emailVerified) {
    res.writeHead(403, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '이메일 미검증', code: 'EMAIL_UNVERIFIED' }));
  }

  // ── Body 파싱 ──
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const rawText = typeof body.text === 'string' ? body.text.trim() : '';
  if (!rawText) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'text 필수', code: 'MISSING_TEXT' }));
  }
  if (rawText.length > MAX_TEXT_LEN) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: `text 는 ${MAX_TEXT_LEN}자 이하`, code: 'TEXT_TOO_LONG' }));
  }

  try {
    const db = initAdminDb('mood-parse-schedule');
    if (!db) {
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Firestore unavailable', code: 'DB_UNAVAILABLE' }));
    }

    // ── allowlist 게이트 (조회성이지만 MOOD 내부 데이터라 게이트) ──
    const allowlist = await getMoodAllowlist(db, req);
    // 자동 검사 계정 (verifyUserToken().healthCheck = HEALTH_CHECK_ROLE, 허용 목록 밖). 예약·충전·쓰기는 이 표시를 안 본다.
    //   파싱은 돌리되 주소록 매칭은 건너뛴다(이사님 집 주소 등이 응답에 실리지 않게).
    const healthCheckOnly = auth.healthCheck === true && !isAllowedEmail(allowlist, email);
    if (!isAllowedEmail(allowlist, email) && !healthCheckOnly) {
      res.writeHead(403, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: '접근 권한 없음 (MOOD 허용 목록 전용)', code: 'NOT_ALLOWED' }));
    }
    if (healthCheckOnly) {
      // 2026-11-22 운영자 결정 3: 자동 검사 역할의 AI 호출은 하루 상한 안에서만 (플래너와 같은 상한·같은 기록).
      const quota = await claimHealthCheckQuota(db, { route: 'mood-parse-schedule', email });
      if (!quota.ok) {
        const q = quotaRejection(quota.reason);
        res.writeHead(q.status, JSON_HEADERS);
        return res.end(JSON.stringify({ ok: false, error: q.message, code: q.code }));
      }
    }

    // 자동 검사는 주소록을 보지 않는다. 일반 요청은 두 경로에서 같은 목록을 쓴다.
    const placebook = healthCheckOnly ? [] : await loadPlacebook(db).catch(() => []);
    const todayKst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const text = withoutPhones(rawText);
    const useMock = wantsLlmMock(req);
    const shape = useMock ? { ok: false, why: 'mock' } : readByShape(text, { todayIso: todayKst, places: placebook });
    const readBy = shape.ok ? 'shape' : 'ai';
    console.log({ readBy, why: shape.why || 'ok' });

    let extracted = shape;
    if (!shape.ok) {
      const inLlmScope = (fn) => (useMock ? runWithLlmContext({ provider: 'mock' }, fn) : fn());
      let apiKey = '';
      try { apiKey = inLlmScope(() => resolveLlmApiKey('mood')); } catch { /* 미설정 */ }
      if (!apiKey) {
        res.writeHead(200, JSON_HEADERS);
        return res.end(JSON.stringify({ ok: false, error: 'AI 설정 누락 (GEMINI_API_KEY)', code: 'AI_NOT_CONFIGURED' }));
      }
      try {
        extracted = await inLlmScope(() => extractStops(text, apiKey));
      } catch (err) {
        // 공급자 오류 원문에는 요청 내용이 섞일 수 있다. 알려진 설정 오류만 구분한다.
        const why = err?.code === 'LLM_DISABLED' ? 'LLM_DISABLED'
          : /GEMINI_API_KEY/.test(err?.message) ? 'GEMINI_API_KEY' : 'AI_PARSE_FAILED';
        const safe = Object.assign(new Error(why), { code: why });
        const status = [err?.status, err?.statusCode, err?.response?.status]
          .find((value) => Number.isInteger(value) && value >= 100 && value <= 599);
        if (status) safe.status = status;
        // Sentry가 받는 태그 이름은 제한되어 있다.
        await captureError(safe, { readBy, why, ...(status && { tag: `HTTP_${status}` }) });
        res.writeHead(200, JSON_HEADERS);
        return res.end(JSON.stringify({ ok: false, error: '일정 해석 실패 — 다시 시도하거나 수동 입력하세요', code: 'AI_PARSE_FAILED' }));
      }
    }

    const { stops: rawStops, flights: rawFlights } = extracted;
    const truncated = Boolean(extracted.truncated || rawStops.length > MAX_STOPS);
    const { rows, cancelled, leftovers, signals, source, linesOf } = readRawStops(rawStops.slice(0, MAX_STOPS), text, todayKst, rawFlights, shape.ok);
    const noSchedule = !shape.ok && rows.length < 2 && !rows.some(r => r.time || r.leave || r.date || r.action !== 'via')
      && !timeTokens(text).length && !dateMarks(text, todayKst).length
      && !/픽업|출발|도착|드[랍롭]|샌딩|경유|\b(?:pickup|drop|out)\b/i.test(text);
    if (!rows.length || noSchedule) {
      res.writeHead(200, JSON_HEADERS);
      const error = noSchedule ? '일정 글이 아닌 것 같아요.' : '일정에서 장소를 찾지 못했습니다';
      return res.end(JSON.stringify({ ok: false, error, code: 'NO_STOPS_FOUND' }));
    }

    // 🔴 키 해석은 여기서 하지 않는다 — geocodeAddress() 안의 resolveNcpKeys 가 SSOT.
    //   2026-07-27 사고: 이 자리에 키 목록을 복붙해 두고 주석엔 "computeRoute 와 동일 폴백"
    //   이라 적혀 있었지만 실제로는 **VITE_NAVER_CLIENT_* 가 빠져** 있었다. prod 는 살아있는
    //   NCP Maps 키를 VITE_NAVER_CLIENT_* 에만 두고 있어(mood-route.js:49~54 참조),
    //   파서는 geocodeConfigured=false 로 판정해 **주소 지오코딩을 아예 호출조차 안 했다**.
    //   → 완전한 도로명주소("서울특별시 종로구 자하문로8길 27")까지 전부 '주소 못 찾음'.
    //   POI 폴백(searchPlaceFallback)은 상호명 검색이라 도로명주소를 대신 못 찾아 무력.
    //   교훈: 키 목록은 복제 금지, 반드시 공유 함수에서 파생.

    // ── ②③ 각 stop: 주소록 매칭 → 좌표(재사용 or geocode) ──
    let hasDirector = false;
    let hasAirport = false;
    // 어느 공항인지 (금액 영향 — GMP 8만 / ICN 11만). 김포 신호가 하나라도 있으면 GMP.
    let airportCodeGuess = null;

    const uncertainPickup = new Set();
    const routes = Map.groupBy(rows, row => row.dayKey);
    for (const [key, route] of routes) {
      const indices = routes.size === 1 ? source.map((_, i) => i) : linesOf(key);
      if (attachPickupAddresses(route, source, indices, placebook)) uncertainPickup.add(key);
    }

    const placed = await Promise.all(
      rows.map(async (row) => {
        const { personOrPlace, order } = row;
        const line = shape.ok ? source[row.sourceLine] : row.sourcePiece;
        if (!shape.ok) {
          const names = bracketPassengers(line, row, placebook);
          if (names.length) Object.assign(row, { people: names, unconfirmedPeople: names });
        }
        let addressHint = !isExactAddress(row.addressHint) && isExactAddress(personOrPlace) ? personOrPlace : row.addressHint;
        if (!shape.ok && !row.otherAddress && line) {
          let original = writtenAddress(line);
          if (!original) {
            const nearby = row.sourceLines.filter(i => i !== row.sourceLine && !pickupAddressLine(source[i])
              && writtenAddress(source[i]) && isInText(addressHint, source[i]));
            // 위아래 중 다른 정차의 유일한 주소는 빼고, 그래도 갈리면 묻는다.
            const mine = nearby.filter(i => !rows.some(r => r !== row && r.sourceLines.length === 2 && r.sourceLines.includes(i)));
            const addresses = [...new Set(mine.map(i => writtenAddress(source[i])))];
            if (nearby.length && addresses.length !== 1) row.ambiguousAddress = true;
            else if (mine.length < nearby.length) row.sourceLines = row.sourceLines.filter(i => !nearby.includes(i) || mine.includes(i));
            original = addresses[0];
          }
          if (original && (!isExactAddress(addressHint) || !sameAddress(original, addressHint)
            || squash(original).includes(squash(addressHint)))) addressHint = original;
        }

        const key = row.confirmedKey || row.branchKey || (!isExactAddress(addressHint) && row.placeKey);
        const direct = key && placebook.find(p => p.key === key);
        if (direct && isExactAddress(addressHint) && !sameAddress(addressHint, direct.address)) row.ambiguousAddress = true;
        const match = direct ? { matched: direct, directorSignal: direct.isDirector }
          : matchStopPlaces(personOrPlace, addressHint, placebook);
        const matched = row.otherAddress || row.ambiguousAddress ? null : match.matched;
        const directorSignal = match.directorSignal || Boolean(row.people?.some((name) => matchPlacebook(name, placebook)?.isDirector));
        if (directorSignal) hasDirector = true;

        // 공항 판정. 원문 줄은 이 장소만의 줄일 때만 본다 — "인천공항 → 신라호텔" 한 줄에서 나온 신라호텔은 공항이 아니다.
        const isAirport = isAirportText(personOrPlace, addressHint, matched?.address)
          || (row.ownLine && isAirportText(row.rawText));
        let airportCode = null;
        if (isAirport) {
          hasAirport = true;
          airportCode = guessAirportCode(personOrPlace, addressHint, row.ownLine ? row.rawText : '', matched?.address) || 'ICN';
          // 김포가 한 번이라도 잡히면 GMP 유지 (ICN 이 덮어쓰지 않게).
          if (airportCode === 'GMP' || !airportCodeGuess) airportCodeGuess = airportCode;
        }

        // 직접 고른 곳은 원문에 적힌 출입문까지 남긴다.
        const label = (!row.branchKey && direct && personOrPlace) || matched?.name || personOrPlace || addressHint || row.rawText || `장소 ${order}`;

        // ③ 좌표 결정
        let lat = null;
        let lng = null;
        let matchedFromPlacebook = false;
        let geocodeOk = false;
        let searchGuessed = false;
        let vague = false;
        let address = '';
        // 사람 이름이나 "집", "스튜디오"만 있으면 찾지 않는다. 검색하면 이름이 같은 엉뚱한 가게가 예약된다.
        const needsWhere = row.ambiguousAddress || (!matched && !addressHint && lacksWhere(personOrPlace, row.kind));

        if (matched && matched.lat !== null && matched.lng !== null) {
          // 주소록에 저장된 좌표 재사용
          lat = matched.lat;
          lng = matched.lng;
          address = matched.address || addressHint || '';
          matchedFromPlacebook = true;
          geocodeOk = true;
        } else if (!needsWhere) {
          // geocode 대상: 매칭 주소 > addressHint > personOrPlace
          const geoQuery = (matched?.address || addressHint || personOrPlace || '').trim();
          address = geoQuery;
          if (geoQuery) {
            // geocodeAddress = 키 해석 포함(mood-route SSOT). 실패해도 이 stop 만 false.
            const geo = await geocodeAddress(geoQuery);
            if (geo.ok) {
              lat = geo.lat;
              lng = geo.lng;
              geocodeOk = true;
              // "강남", "인천 강화군 불은면"은 넓은 곳의 가운데 점이 나온다. 거리 요금이 어긋나므로 확인을 받는다.
              vague = !isExactAddress(geoQuery);
            } else {
              // 2026-07-27 전체 조회 실패가 보이지 않았던 사고. 검색어와 상세 사유는 남기지 않는다.
              const code = ['NCP_NOT_CONFIGURED', 'GEOCODING_FAILED', 'MISSING_PARAMS'].includes(geo.error)
                ? geo.error : 'GEOCODING_FAILED';
              console.warn(`[mood-parse-schedule] geocode 실패 (stop ${order}): ${code}`);
            }
          }
          // 3차 폴백(2026-07-04): 지오코더는 주소 전용이라 "트리지움아파트 311동"·
          // "인천공항 터미널2" 같은 건물/시설명 실패 → 네이버 장소검색(POI)으로 재시도.
          // 성공 시 도로명주소를 채워(예약 시 서버 재지오코딩과 일관) searchGuessed 표시 —
          // 프론트가 "검색추정, 지점 확인" 배지로 운영자 확인 유도(오지점=요금 오차 방지).
          // 정확한 번지와 동·출입구를 주소 검색 실패 뒤 상호 검색 결과로 바꾸지 않는다.
          if (!geocodeOk && !isExactAddress(geoQuery)) {
            const found = await searchPlaceFallback(geoQuery || personOrPlace);
            if (found) {
              address = found.address;
              lat = found.lat;
              lng = found.lng;
              geocodeOk = true;
              searchGuessed = true;
            }
          }
        }

        const guessedPlaceName = row.searchGuessed && direct && !searchGuessed && direct.name;
        return {
          order,
          label,
          address,
          ...(matched?.address && isExactAddress(addressHint) && addressWriting(addressHint) !== addressWriting(matched.address)
            && { writtenAddress: addressHint }),
          lat,
          lng,
          action: row.action,
          ...(row.picksUp && { picksUp: true }),
          people: row.people || [],
          ...(row.unconfirmedPeople && { unconfirmedPeople: row.unconfirmedPeople }),
          matchedFromPlacebook,
          geocodeOk,
          searchGuessed: searchGuessed || Boolean(guessedPlaceName),
          ...(guessedPlaceName && { guessedPlaceName }),
          vague,
          needsWhere,
          ...(row.ambiguousAddress && { ambiguousAddress: true }),
          notInText: row.notInText,
          cancelWord: row.cancelWord,
          dayGuess: Boolean(row.dayGuess), // 날이 바뀌는 자리에서 날짜가 빠져 앞 줄의 날로 두었다
          overnight: row.overnight || '', // 'joined' 앞날 밤 운행에 이었다 | 'maybe' 이어진 것 같지만 나눠 두었다 | 'wrapped' 다음 날이라는 말 없이 자정을 넘겼다 | 'goes-on' 이 뒤가 다음 날로 이어지는 것 같다
          date: row.date, // YYYY-MM-DD | null — 프론트 날짜별 예약 분리용
          dayKey: row.dayKey, // 날짜를 못 읽어도("1일차") 서로 다른 날이 한 예약으로 뭉치지 않게 하는 열쇠
          // 시각(2026-07-27) — 프론트가 시작 시각·이용 시간 자동 채움에 사용.
          timeHint: row.time, // "HH:mm" | ''
          ...(row.startChoices && { startChoices: row.startChoices }),
          ...(row.timeConflict && { timeConflict: true }),
          timeUnclear: row.timeUnclear, // 글에 오전/오후가 없어 앞뒤로 미루어 읽은 시각
          nextDay: row.nextDay, // 글에 새벽, 다음 날이라고 적힌 시각
          leaveTime: row.leave || '',
          leaveNextDay: Boolean(row.leave && row.leaveNextDay),
          isAirport,                                // 공항 픽업/샌딩 판정용
          airportCode,
          isDirector: directorSignal,
          sourceLines: row.sourceLines || [], // 원문의 몇 번째 줄에서 나왔는가 (source 의 자리)
        };
      })
    );
    const stops = joinSamePlace(placed).map((stop, idx) => ({ ...stop, order: idx + 1 }));

    // 항공편(2026-07-05 PR3) — 편명·시각·날짜(ISO 해석). 예약 메모 자동 첨부용 보조 정보.
    const flights = rawFlights.map((f) => ({
      flightNo: f.flightNo,
      timeHint: f.timeHint,
      date: resolveDateHint(f.dateHint, todayKst),
    }));

    // 서로 다른 날짜 목록 (정렬) — 2개 이상이면 프론트가 날짜별 예약 분리 UI 를 띄운다.
    const dates = [...new Set(stops.map((s) => s.date).filter(Boolean))].sort();
    // 날짜 묶음 — 글에 나온 순서. 읽은 날짜와 얼마나 분명한지를 함께 준다.
    const days = [];
    for (const row of rows) {
      if (row.dayKey && !days.some((d) => d.key === row.dayKey)) {
        days.push({ key: row.dayKey, date: row.date, text: row.dateText, unclear: row.dateUnclear, lines: linesOf(row.dayKey) });
      }
    }

    const missing = new Set(shape.missing);
    // 여러 날이면 그날의 질문만 보여 준다. 날짜를 읽지 못한 한 묶음도 검사한다.
    for (const day of days.length > 1 ? days : [null]) {
      const route = day ? stops.filter(s => s.dayKey === day.key) : stops;
      const fields = missingEndpoints(route, !shape.ok);
      const indices = day ? [...new Set([...day.lines, ...route.flatMap(stop => stop.sourceLines)])] : source.map((_, i) => i);
      const roundTrip = indices.some(i => RETURN_WORD.test(source[i]));
      for (const stop of route) {
        if (roundTrip) stop.roundTrip = true;
        if (!stop.sourceLines.some(i => mentionsDropoff(source[i]))) stop.noDropWord = true;
      }
      if (!fields.includes('destination')) {
        const read = day ? routes.get(day.key) : rows;
        if (uncertainPickup.has(read[0].dayKey) || (!shape.ok && needsReturnStop(source, indices, read))) fields.push('destination');
      }
      if (day) day.missing = fields;
      for (const field of fields) missing.add(field);
    }

    // 공항 픽업/샌딩 (2026-07-27) — 정렬 뒤 순서 기준. 공항 없으면 null.
    const airportDirectionGuess = guessAirportDirection(stops);

    // ── ④ 서비스 추천 (guessService 파생 — 테스트와 로직 공유) ──
    const serviceGuess = guessService(hasAirport, hasDirector);

    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({
      ok: true,
      readBy,
      missing: [...missing],
      memos: shape.memos || [],
      stops,
      serviceGuess,
      hasDirector,
      hasAirport,
      airportCodeGuess, // 'ICN' | 'GMP' | null — 공항 정액이 달라 프론트가 기본 선택으로 사용(운영자 확정)
      airportDirectionGuess, // 'pickup' | 'sending' | null — 공항 방향 기본 선택(운영자 확정)
      needsConfirm: true, // 항상 true — 프론트가 서비스 추천 더블체크
      truncated, // true 면 응답 잘림→부분 회수 — 프론트가 "뒤쪽 일정 누락 가능" 경고
      flights, // [{flightNo, timeHint, date}] — 예약 메모 자동 첨부용 (없으면 [])
      dates, // 서로 다른 stop 날짜 (ISO, 정렬) — 2개 이상이면 날짜별 예약 분리
      days, // [{key, date, text, unclear}] — 날짜 묶음과 읽은 근거
      leftoverTimes: leftovers.times, // 원문에는 있는데 동선에 안 들어간 시각 (빠진 줄 의심)
      signals, // 원문에 있는데 결과에 안 드러난 말 (취소, 변경, 전날, 매일, 8시간, 빠진 줄)
      leftoverDates: leftovers.dates, // 원문에는 있는데 장소가 하나도 없는 날짜 (빠진 날 의심)
      source, // 붙여넣은 글을 줄마다 — 예약 전 마지막 확인에서 동선과 나란히 보여 준다
      cancelled: cancelled.map((c) => c.label),
    }, (_, value) => typeof value === 'string' ? withoutPhones(value) : value));
  } catch (err) {
    const safe = safeScheduleError(err);
    await captureError(safe, { why: 'INTERNAL_ERROR', tag: safe.code });
    // fail-soft: 예기치 못한 오류도 구조화된 에러로.
    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '서버 오류 — 다시 시도하세요', code: 'INTERNAL_ERROR' }));
  }
}
