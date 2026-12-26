/**
 * Shared constants for ai-planner-full pipeline.
 * Extracted verbatim from api/ai-planner-full.js L22-109, L172-199.
 */
// 2026-10-26: 도착 휴식일·출국 조식 면제 순수 값 SSOT(브라우저 안전 leaf) — 아래에서 re-export.
import {
  REST_DAY_LATE_ARRIVAL_MIN, REST_DAY_TOUR_END_MARGIN_MIN, DEFAULT_TOUR_END_MIN, EARLY_DEPARTURE_NO_BREAKFAST_MIN, strictHHMMToMin, IMMIGRATION_BUFFER_MIN,
} from '../../src/lib/arrivalRestRules.js';

// ── 환경변수 trim — Naver API 헤더 오류 방지 (개행/공백 제거) ──────────
['NAVER_CLIENT_ID','NAVER_CLIENT_SECRET','NCP_CLIENT_ID','NCP_CLIENT_SECRET'].forEach(k => {
  if (process.env[k]) process.env[k] = process.env[k].trim();
});

// ── CORS 헤더 ─────────────────────────────────────────────────────────────
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// ── 공항 주소 매핑 ─────────────────────────────────────────────────────────
export const AIRPORT_ADDRESSES = {
  ICN_T1: '인천광역시 중구 공항로272번길 43 (제1여객터미널)',
  ICN_T2: '인천광역시 중구 제2터미널대로 (제2여객터미널)',
  ICN: '인천광역시 중구 공항로272번길 43 (인천국제공항)',
  GMP: '서울특별시 강서구 하늘길 77',
  PUS: '부산광역시 강서구 공항진입로 108',
  CJU: '제주특별자치도 제주시 공항로 2',
  TAE: '대구광역시 동구 공항로 221',
  KWJ: '광주광역시 광산구 상무대로 420',
  MWX: '전라남도 무안군 망운면 공항로 970-260',
  YNY: '강원특별자치도 양양군 손양면 공항로 201',
  ALREADY: null,
};

export const AIRPORT_NAMES = {
  ICN_T1: 'Incheon Airport Terminal 1',
  ICN_T2: 'Incheon Airport Terminal 2',
  GMP: 'Gimpo Airport',
  PUS: 'Gimhae Airport (Busan)',
  CJU: 'Jeju Airport',
  TAE: 'Daegu Airport',
  KWJ: 'Gwangju Airport',
  MWX: 'Muan Airport',
  YNY: 'Yangyang Airport',
  ALREADY: null,
};

// stop.name 은 항상 한글이어야 한다 — 한국 지도 API 조회 키로 쓰인다(buildPrompt "name → ALWAYS Korean").
// 터미널 표기 규칙도 buildPrompt.js 의 공항 명명 규칙과 같다:
//   'ICN_T1' → '인천국제공항 T1' · 'ICN_T2' → '인천국제공항 T2' · 'ICN' → '인천국제공항'(터미널 표기 X)
export const AIRPORT_NAMES_KO = {
  ICN_T1: '인천국제공항 T1',
  ICN_T2: '인천국제공항 T2',
  ICN: '인천국제공항',
  GMP: '김포국제공항',
  PUS: '김해국제공항',
  CJU: '제주국제공항',
  TAE: '대구국제공항',
  KWJ: '광주공항',
  MWX: '무안국제공항',
  YNY: '양양국제공항',
  ALREADY: null,
};

// 출국일에 공항에 도착해 있어야 하는 시각 = 항공기 출발 − 이 값.
// blockMode 의 출국일 컷과 responseValidator 의 출국일 검사가 같은 값을 써야 한다
// (한쪽만 바뀌면 "검사는 통과하는데 일정은 비행기를 놓치는" 상태가 된다).
export const AIRPORT_ARRIVE_BEFORE_MIN = 180;

// ── 도착일 "투어 시작 가능" 시각 ────────────────────────────────────────────
// #arrival-realtime (2026-06-05, 운영자): 옛 '도착 + 60분' 은 비현실이다 —
//   국제선 입국심사 + 짐 + 세관(~90분) + 공항→권역 이동(공항별)이 빠져 있다.
//
// 🔴 2026-08-03: 이 계산은 blockMode 안에만 있었고 **buildPrompt 는 여전히
//   Gemini 에게 '+60분' 을 가르치고 있었다.** 같은 여행에 두 개의 현실이 있었다.
//   실측(ICN 14:00 도착): 실제 권역 도착 17:00 인데 legacy 플랜의 첫 활동이
//   16:15~16:26 — 손님이 아직 공항에 있는 시각이다.
//   → 두 경로가 같은 값을 쓰도록 여기(의존성 없는 leaf)로 옮겼다.
export { IMMIGRATION_BUFFER_MIN }; // value lives in src/lib/arrivalRestRules.js (browser-safe leaf)

/** 공항 → 권역(시내/호텔) 이동 현실 추정(분). 공항 코드/한글명 부분일치. */
export function estimateAirportTransitMin(airport) {
  const a = String(airport || '').toUpperCase();
  if (a.includes('ICN') || a.includes('인천')) return 90;   // 인천 → 서울권
  if (a.includes('GMP') || a.includes('김포')) return 45;   // 김포 → 서울권
  if (a.includes('PUS') || a.includes('김해') || a.includes('GIMHAE')) return 55; // 김해 → 부산
  if (a.includes('CJU') || a.includes('제주')) return 25;   // 제주공항 → 제주시
  if (a.includes('TAE') || a.includes('대구')) return 40;   // 대구
  if (a.includes('CJJ') || a.includes('청주')) return 70;   // 청주 → 서울/대전
  if (a.includes('RSU') || a.includes('여수')) return 30;
  if (a.includes('USN') || a.includes('울산')) return 35;
  return 70; // 기본 (모르는 공항 — 보수적)
}

/** "HH:mm" → 분(0~1439). 실패 시 -1. */
export function hhmmToMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? (+m[1]) * 60 + (+m[2]) : -1;
}

/** 두 좌표 사이 직선거리(km). 좌표가 없으면 null. */
export function haversineKm(a, b) {
  if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

// 🔴 위 `estimateAirportTransitMin` 표는 **공항이 속한 권역 안에서의** 이동 시간이다.
//   손님이 다른 권역에 있으면 완전히 틀린다 — 부산 ↔ 인천공항은 직선 346km, 실제 4시간 이상인데
//   표는 90분이라고 한다. → 도시-공항 직선거리로 권역 밖 여부를 판정해 보정한다.
const SAME_METRO_KM = 60;           // 이 안이면 공항 자체 권역 — 표를 그대로 쓴다
const INTERCITY_OVERHEAD_MIN = 60;  // 역까지 이동 + 대기 + 환승 + 공항 진입
const INTERCITY_EFFECTIVE_KMH = 96; // KTX·고속버스 문전간 실효 속도(보수적)

/**
 * 손님이 있는 도시 → 공항 이동 추정(분).
 *
 * 같은 권역이면 `estimateAirportTransitMin` 을 그대로 쓴다(값 변화 0).
 * 권역 밖이면 직선거리 기반 도시간 이동으로 올린다. **보수적으로만** 움직인다 —
 * 둘 중 큰 값을 쓴다. 좌표를 모르면(신규 도시 키 등) 기존 값 그대로 — 조용히
 * 낙관적으로 바뀌지 않는다.
 *
 * 🔴 2026-08-04: 원래 blockMode 안의 비공개 함수였고 **출국일 컷 한 곳에만** 배선돼 있었다
 *   (#1228). 도착일 5개 표면은 전부 도시를 모르는 표를 써서, 인천 도착 + 첫날 부산을
 *   90분으로 봤다. 도착·출국 양쪽이 같은 값을 쓰도록 leaf 로 옮긴다.
 *
 * @param {string} cityKey 그날의 도시 키(day.city 와 같은 값 — plan area 아님)
 * @param {string} airport 공항 코드
 */
export function estimateAirportTransitMinFrom(cityKey, airport) {
  const baseline = estimateAirportTransitMin(airport);
  const cityCoord = CITY_CENTER_COORDS[String(cityKey || '').toLowerCase().trim()];
  const airportCoord = AIRPORT_COORDS[String(airport || '').toUpperCase().trim()];
  const km = haversineKm(cityCoord, airportCoord);
  if (km == null || km <= SAME_METRO_KM) return baseline;
  const intercity = Math.round(INTERCITY_OVERHEAD_MIN + (km * 60) / INTERCITY_EFFECTIVE_KMH);
  return Math.max(baseline, intercity);
}

/** 도시에서 도시까지 걸리는 시간(분) 어림 — 위와 같은 식. 좌표를 모르면 null. 순수. */
export function estimateIntercityMin(fromKey, toKey) {
  const km = haversineKm(CITY_CENTER_COORDS[String(fromKey || '').toLowerCase().trim()], CITY_CENTER_COORDS[String(toKey || '').toLowerCase().trim()]);
  return km == null ? null : Math.round(INTERCITY_OVERHEAD_MIN + (km * 60) / INTERCITY_EFFECTIVE_KMH);
}

/** 그날 도시가 공항 자체 권역(도시 중심 ↔ 공항 SAME_METRO_KM 안)인가 — 위와 같은 판정. 좌표를 모르면 false(보수적). 순수. */
export function isAirportHomeMetro(cityKey, airport) {
  const km = haversineKm(
    CITY_CENTER_COORDS[String(cityKey || '').toLowerCase().trim()],
    AIRPORT_COORDS[String(airport || '').toUpperCase().trim()],
  );
  return km != null && km <= SAME_METRO_KM;
}

/**
 * 도착 후 "투어 시작 가능" 절대 분. 자정 넘김 시 1440 초과 — wrap 하지 않는다.
 * 도착 + 입국수속 + 공항→권역 이동.
 *
 * @param {string} arrivalHHMM 도착 시각
 * @param {string} airport     도착 공항 코드
 * @param {string} [cityKey]   Day 1 의 도시 키. 주면 공항과 다른 권역일 때 이동 시간을
 *                             거리로 보정한다(출국일 #1228 과 같은 공식). 안 주면 종전 동작.
 */
export function arrivalReadyMinutes(arrivalHHMM, airport, cityKey) {
  const base = hhmmToMin(arrivalHHMM);
  if (base < 0) return null;
  return base + IMMIGRATION_BUFFER_MIN + estimateAirportTransitMinFrom(cityKey, airport);
}

// 2026-10-26 운영자 승인: 도착 휴식일 — 그날 끼니 의무 면제(출국 11:00 전 조식 면제와 같은 결).
//   순수 값 SSOT = src/lib/arrivalRestRules.js(브라우저 안전 — 위자드 힌트도 같은 값). 여기서는 re-export 만(import 는 파일 맨 위).
export { REST_DAY_LATE_ARRIVAL_MIN, REST_DAY_TOUR_END_MARGIN_MIN, DEFAULT_TOUR_END_MIN, EARLY_DEPARTURE_NO_BREAKFAST_MIN };

/**
 * 투어 종료 시각 SSOT(2026-10-26) — camel tourEndTime 우선, 다음 snake tour_end_time. 앞 5자, 엄격 HH:MM(00:00~23:59,
 * 1자리 시는 2자리로 패딩)이 아니면 '21:00'. 요청 정규화·tour-end cap·필수 끼니 게이트·휴식일 안내가 같은 값을 쓴다. 순수.
 * @param {object} source
 * @returns {string}
 */
export function resolveTourEndTime(source) {
  const s = source && typeof source === 'object' ? source : {};
  const raw = typeof s.tourEndTime === 'string' && s.tourEndTime ? s.tourEndTime : s.tour_end_time;
  const min = strictHHMMToMin(raw);
  if (min === null) return '21:00';
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** resolveTourEndTime 과 같은 규칙(camel 우선 → snake, 앞 5자 엄격 HH:MM, 1자리 시는 패딩), 아니면 fallback. 숫자·객체·'25:00'·'9:3' 도 fallback. 순수. */
function resolveHHMMField(source, camel, snake, fallback) {
  const s = source && typeof source === 'object' ? source : {};
  const raw = typeof s[camel] === 'string' && s[camel] ? s[camel] : s[snake];
  const min = strictHHMMToMin(raw);
  if (min === null) return fallback;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** 2026-10-26 (첫날 도착 PR2): 투어 시작 SSOT — resolveTourEndTime 과 같은 규칙, 실패 '09:00'. RouteAgent·routeEnrichment 공통. */
export function resolveTourStartTime(source) {
  return resolveHHMMField(source, 'tourStartTime', 'tour_start_time', '09:00');
}

/** 2026-10-26 (첫날 도착 PR2): 도착 시각 SSOT — camel arrivalTime 우선, 다음 snake. 실패 ''(도착 시각 미상). */
export function resolveArrivalTime(source) {
  return resolveHHMMField(source, 'arrivalTime', 'arrival_time', '');
}

/** 2026-10-26 (첫날 도착 PR2): 출국 시각 — 같은 규칙, 실패 ''. 1일 여행 출국 마감(departureActivityDeadlineMin)용. */
export function resolveDepartureTime(source) {
  return resolveHHMMField(source, 'departureTime', 'departure_time', '');
}

// 2026-10-26 (첫날 도착 PR1): 1일 여행 끼니 창. 식당 체류 = buildPrompt "restaurant 60" 과 같은 값.
export const MEAL_STAY_MIN = 60;
const DEFAULT_TOUR_START_MIN = 9 * 60;
const LUNCH_WINDOW = [11 * 60, 17 * 60];  // B-MEAL 점심(오후 식사) [11,17)
const DINNER_WINDOW = [17 * 60, 22 * 60]; // B-MEAL 저녁 [17,22)
/** 끼니 역할 시작 창(분, [from, to)) — blockMode 첫날 식사 유지 판정이 같은 값을 쓴다(복제 금지). */
export const MEAL_ROLE_WINDOWS = Object.freeze({ lunch: LUNCH_WINDOW, dinner: DINNER_WINDOW });

/** 출국일 활동 마감(분) = 출국 − 공항 도착 여유 − 공항 이동. blockMode.applyDepartureDayFlightCap 과 같은 식(공유). */
export function departureActivityDeadlineMin(depMin, departureAirport, cityKey) {
  return depMin - AIRPORT_ARRIVE_BEFORE_MIN - estimateAirportTransitMinFrom(cityKey, departureAirport);
}

/**
 * 1일 여행(durationDays === 1)의 끼니별 **가능한 시작 범위** — 그 밖은 null(다일 여행은 항상 null).
 *   R = max(도착 준비 시각, 투어 시작) — 투어 시작이 엄격 HH:MM 이 아니면(숫자·객체 포함) 09:00.
 *   상한 = min(끼니 창 끝 − 1분, 투어 종료 − 1분, 출국 활동 마감 − 식당 체류) — 출국 시각이 엄격 HH:MM 일 때만 마감 적용.
 *   from ≤ to 일 때만 { from, to }(HH:MM), 아니면 null = 그 끼니는 이 일정에서 불가능 → 필수 아님. 순수.
 * @returns {null | { lunch: {from: string, to: string} | null, dinner: {from: string, to: string} | null }}
 */
export function singleDayMealWindows({ durationDays, arrivalTime, arrivalAirport, cityKey, tourStartTime, tourEndTime, departureTime, departureAirport } = {}) {
  if (Number(durationDays) !== 1) return null;
  const startParsed = typeof tourStartTime === 'string' ? strictHHMMToMin(tourStartTime) : null;
  const tourStartMin = startParsed === null ? DEFAULT_TOUR_START_MIN : startParsed;
  const ready = strictHHMMToMin(arrivalTime) === null ? null : arrivalReadyMinutes(String(arrivalTime).trim().slice(0, 5), arrivalAirport, cityKey);
  const R = Math.max(tourStartMin, ready === null ? 0 : ready);
  const endMin = strictHHMMToMin(resolveTourEndTime({ tourEndTime }));
  const depMin = strictHHMMToMin(departureTime);
  const cutoff = depMin === null ? Infinity : departureActivityDeadlineMin(depMin, departureAirport || arrivalAirport, cityKey);
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const win = ([lo, hi]) => {
    const from = Math.max(R, lo);
    const to = Math.min(hi - 1, endMin - 1, cutoff - MEAL_STAY_MIN);
    return from <= to ? { from: fmt(from), to: fmt(to) } : null;
  };
  return { lunch: win(LUNCH_WINDOW), dinner: win(DINNER_WINDOW) };
}

/**
 * 도착 휴식일 판정(순수 — 로그·부작용 없음). 검증기·게이트·mock·안내가 이 함수 하나만 쓴다(경계값 복제 금지).
 *   (i)  도착 시각 ≥ 18:00 → late_arrival
 *   (ii) 도착 준비 시각(arrivalReadyMinutes — 절대 분, 자정 넘어도 1440 이상 그대로) ≥ 투어 종료 − 60분 → ready_near_tour_end
 *        공항이 비었거나 ALREADY/already_in_korea 면 (ii) 는 추론하지 않는다.
 * @returns {{rest: boolean, reason: 'late_arrival'|'ready_near_tour_end'|null, readyMin: number|null, tourEndMin: number}}
 */
export function arrivalRestDayInfo({ arrivalTime, arrivalAirport, cityKey, tourEndTime } = {}) {
  const parsedEnd = strictHHMMToMin(tourEndTime);
  const tourEndMin = parsedEnd === null ? DEFAULT_TOUR_END_MIN : parsedEnd;
  const arrMin = strictHHMMToMin(arrivalTime);
  if (arrMin === null) return { rest: false, reason: null, readyMin: null, tourEndMin };
  const arrivalHHMM = String(arrivalTime).trim().slice(0, 5);
  const airport = String(arrivalAirport || '').trim();
  const noAirport = !airport || /^(already|already_in_korea)$/i.test(airport);
  const readyMin = noAirport ? null : arrivalReadyMinutes(arrivalHHMM, airport, cityKey);
  if (arrMin >= REST_DAY_LATE_ARRIVAL_MIN) return { rest: true, reason: 'late_arrival', readyMin, tourEndMin };
  if (readyMin !== null && readyMin >= tourEndMin - REST_DAY_TOUR_END_MARGIN_MIN) {
    return { rest: true, reason: 'ready_near_tour_end', readyMin, tourEndMin };
  }
  return { rest: false, reason: null, readyMin, tourEndMin };
}

/** 위 값을 "HH:mm" 으로. 자정을 넘기면 24h wrap(다음 날 시각). 실패 시 null. */
export function arrivalReadyHHMM(arrivalHHMM, airport, cityKey) {
  const min = arrivalReadyMinutes(arrivalHHMM, airport, cityKey);
  if (min == null) return null;
  const w = ((min % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}`;
}

// ── 공항 좌표 (lat/lng) — 공항 기준점 ─────────────────────────────────────────
// 출처: 각 공항 운영사 공식 좌표. Terminal별 좌표가 다르면 도보 5분+ 차이.
// 2026-11-16: 길찾기 점은 airportPoint()(지하철역 → 여객터미널). 이 표는 공항 키 목록과 시간 계산
//   (estimateAirportTransitMinFrom → 1일 끼니 창·출국 마감) 입력으로 남는다.
//   🔴 값 바꾸지 말 것: 시간 계산이 1분만 움직여도 저장된 1일 플랜의 끼니 면제 근거(day.exempt_meal_basis)가
//   수정 요청 때 다시 검사에서 떨어져(responseValidator departureExemptMeals 의 from <= expectedFrom) 수정이 422 로 막힌다.
//   시험 = tests/unit/airport-point-departure-pin-20261116.test.ts.
export const AIRPORT_COORDS = {
  ICN_T1: { lat: 37.4602, lng: 126.4407 },
  ICN_T2: { lat: 37.4583, lng: 126.4424 },
  ICN:    { lat: 37.4602, lng: 126.4407 },
  GMP:    { lat: 37.5587, lng: 126.7905 },
  PUS:    { lat: 35.1795, lng: 128.9381 },
  CJU:    { lat: 33.5113, lng: 126.4928 },
  TAE:    { lat: 35.8941, lng: 128.6588 },
  KWJ:    { lat: 35.1264, lng: 126.8089 },
  MWX:    { lat: 34.9914, lng: 126.3829 },
  YNY:    { lat: 38.0613, lng: 128.6694 },
  ALREADY: null,
};

// ── P275 Phase B (2026-05-29): 공항 인접 지하철역 좌표 — ODsay strict match 전용 ───
// SAFETY-CRITICAL: AIRPORT_COORDS 가 공항 lobby 좌표 (T1 ↔ T2 ~260m 인접) → ODsay 가 임의
// station 추천 → 사용자 비행기 놓침 risk (prod plan 696b273d 등 4건 자가 모순).
//
// 분리 export 이유: AIRPORT_COORDS 는 airport↔hotel 직거리 / fallback 좌표 등에 사용.
// STATION_COORDS 는 ODsay 호출 (subway) 전용 — strict station match 보장.
//
// 좌표 source (ko.wikipedia 공식 infobox):
//   - ICN_T1 station: 인천공항1터미널역 (공항철도)
//   - ICN_T2 station: 인천공항2터미널역 (공항철도) — T1 ↔ T2 station ~2.6km 떨어짐 (공항 동서)
//   - GMP station: 김포공항역 (5호선/9호선/공항철도/김포골드라인)
//   - PUS station: 공항역 (부산김해경전철)
//
// CJU/TAE/MWX/YNY = 지하철 없음 → undefined (airportPoint 가 아래 여객터미널 좌표로 대신)
// KWJ = 광주1호선 단일 노선 → 효과 제한적, 현재 미적용
export const AIRPORT_STATION_COORDS = {
  ICN_T1: { lat: 37.4475, lng: 126.4528, station_name: '인천공항1터미널역' },
  ICN_T2: { lat: 37.4677, lng: 126.4341, station_name: '인천공항2터미널역' },
  ICN:    { lat: 37.4475, lng: 126.4528, station_name: '인천공항1터미널역' }, // generic = T1 alias
  GMP:    { lat: 37.5625, lng: 126.8008, station_name: '김포공항역' },
  // 2026-11-16: 예전 35.1667/128.9514 는 한 정거장 옆 서부산유통지구역 쪽(1.5km)이었다 — OSM 공항역 35.1719/128.9486 대조.
  PUS:    { lat: 35.1720, lng: 128.9490, station_name: '공항역(부산김해경전철)' },
};

// 2026-11-16: 지하철역 없는 공항의 길찾기 점 = 여객터미널 앞. AIRPORT_COORDS(공항 기준점, 활주로 한가운데)로
//   길을 찾으면 안내가 활주로 안에서 시작했다(운영 시험 11/16: 제주 도착 안내 "걸어서 49분").
//   출처 = OpenStreetMap 여객터미널(aeroway=terminal) — CJU 33.5063/126.4926 · TAE 35.8997/128.6385 대조.
const AIRPORT_TERMINAL_COORDS = {
  CJU: { lat: 33.5064, lng: 126.4923 },
  TAE: { lat: 35.8997, lng: 128.6381 },
  KWJ: { lat: 35.1400, lng: 126.8108 },
  MWX: { lat: 34.9936, lng: 126.3876 },
  YNY: { lat: 38.0589, lng: 128.6628 },
};

/**
 * 2026-11-16: 공항의 길찾기 점 — 지하철역이 있으면 역, 없으면 여객터미널.
 *   RouteAgent 도착·출국 안내, 출국일 공항 stop 고정(pinDepartureAirportStop), 첫날 바로 도시 이동할 때의 출발점,
 *   항공 구간 앞뒤(RouteAgent STATION_COORDS 공항 항목), blockMode 가 넣는 출국 stop 이 모두 이 점을 쓴다 —
 *   점이 다르면 하루 마지막 구간과 출국 안내가 서로 다른 곳에서 끝난다(운영 시험 11/16, 인천 매번).
 *   시간 계산은 AIRPORT_COORDS 그대로(위 🔴). 시험 = tests/unit/airport-point-departure-pin-20261116.test.ts.
 */
export function airportPoint(key) {
  return AIRPORT_STATION_COORDS[key] || AIRPORT_TERMINAL_COORDS[key] || AIRPORT_COORDS[key] || null;
}

// ── 도시 중심 좌표 (Hotel/Zone 좌표 모두 없을 때 fallback) ─────────────────
// 호텔→공항 경로를 무조건 표시하기 위한 last-resort fallback. 정확하진 않지만
// "공항 가는 길" 카드를 끝까지 비우지 않도록 ODsay 호출은 가능하게 한다.
// 사용자에게는 "도시 중심 기준 추정"이라고 안내한다 (CITY_CENTER source 표시).
export const CITY_CENTER_COORDS = {
  seoul: { lat: 37.5665, lng: 126.9780, label: 'Seoul City Center' },
  seoul_city: { lat: 37.5665, lng: 126.9780, label: 'Seoul City Center' },
  seoul_suburb: { lat: 37.5665, lng: 126.9780, label: 'Seoul City Center' },
  incheon: { lat: 37.4563, lng: 126.7052, label: 'Incheon City Center' },
  busan: { lat: 35.1796, lng: 129.0756, label: 'Busan City Center' },
  yeosu: { lat: 34.7604, lng: 127.6622, label: 'Yeosu City Center' },
  daegu: { lat: 35.8714, lng: 128.6014, label: 'Daegu City Center' },
  jeju: { lat: 33.4996, lng: 126.5312, label: 'Jeju City Center' },
  gyeongju: { lat: 35.8562, lng: 129.2247, label: 'Gyeongju City Center' },
  jeonju: { lat: 35.8242, lng: 127.1480, label: 'Jeonju City Center' },
  gangneung: { lat: 37.7519, lng: 128.8761, label: 'Gangneung City Center' },
  chuncheon: { lat: 37.8813, lng: 127.7298, label: 'Chuncheon City Center' },
  gangwon: { lat: 37.8228, lng: 128.1555, label: 'Gangwon Region' },
  pyeongchang: { lat: 37.3705, lng: 128.3902, label: 'Pyeongchang' },
  suwon: { lat: 37.2636, lng: 127.0286, label: 'Suwon City Center' },
  dmz: { lat: 37.9558, lng: 126.6748, label: 'DMZ Imjingak' },
};

// ── 동(neighborhood) 단위 zone → 좌표 직매핑 (B9-15/16/25, 2026-05-09) ──────
// **목적**: 운영자가 호텔 주소("명동 롯데호텔") 또는 zone key("myeongdong") /
// 한국어 명("명동")만 입력해도 RouteAgent 가 정확한 좌표를 즉시 잡도록 한다.
// Naver Geocoding 은 도로명/지번에 강하지만 "명동" 같은 단일 동 명에 약하고,
// NCP 키 401/timeout 으로 silent fail 시 city center 로 떨어짐 → 시청→노량진→
// 김포 우회 routing (사용자 신고). 이 테이블은 Naver 호출 전 첫 번째 fallback.
//
// 키는 **소문자 영문 zone key** (zoneData.ts 와 동일) **+ 한국어 표기**.
// 한국어 표기는 정확한 매칭만 — RouteAgent 는 String(zone).trim() 후 정확 비교.
// 추가 시 zoneData.ts anchorAddress 와 좌표 일관성 확인.
//
// 좌표 기준: 각 zone 의 대표 지하철역 (네이버 검색 좌표). ±100m 이내.
export const ZONE_COORDS = {
  // ── Seoul ─────────────────────────────────────────
  myeongdong: { lat: 37.5635, lng: 126.9821, label: '명동' },
  '명동': { lat: 37.5635, lng: 126.9821, label: '명동' },
  hongdae: { lat: 37.5571, lng: 126.9240, label: '홍대' },
  '홍대': { lat: 37.5571, lng: 126.9240, label: '홍대' },
  '홍익대학교': { lat: 37.5571, lng: 126.9240, label: '홍대' },
  gangnam: { lat: 37.4979, lng: 127.0276, label: '강남' },
  '강남': { lat: 37.4979, lng: 127.0276, label: '강남' },
  itaewon: { lat: 37.5345, lng: 126.9947, label: '이태원' },
  '이태원': { lat: 37.5345, lng: 126.9947, label: '이태원' },
  jongno: { lat: 37.5704, lng: 126.9826, label: '종로' },
  '종로': { lat: 37.5704, lng: 126.9826, label: '종로' },
  '종각': { lat: 37.5704, lng: 126.9826, label: '종로' },
  jamsil: { lat: 37.5133, lng: 127.1000, label: '잠실' },
  '잠실': { lat: 37.5133, lng: 127.1000, label: '잠실' },
  gwanghwamun: { lat: 37.5759, lng: 126.9769, label: '광화문' },
  '광화문': { lat: 37.5759, lng: 126.9769, label: '광화문' },
  dongdaemun: { lat: 37.5713, lng: 127.0098, label: '동대문' },
  '동대문': { lat: 37.5713, lng: 127.0098, label: '동대문' },
  sinchon: { lat: 37.5559, lng: 126.9366, label: '신촌' },
  '신촌': { lat: 37.5559, lng: 126.9366, label: '신촌' },
  ichon: { lat: 37.5223, lng: 126.9748, label: '이촌' },
  '이촌': { lat: 37.5223, lng: 126.9748, label: '이촌' },
  hannam: { lat: 37.5374, lng: 127.0085, label: '한남' },
  '한남': { lat: 37.5374, lng: 127.0085, label: '한남' },
  // ── Busan ─────────────────────────────────────────
  haeundae: { lat: 35.1631, lng: 129.1635, label: '해운대' },
  '해운대': { lat: 35.1631, lng: 129.1635, label: '해운대' },
  gwangalli: { lat: 35.1532, lng: 129.1186, label: '광안리' },
  '광안리': { lat: 35.1532, lng: 129.1186, label: '광안리' },
  seomyeon: { lat: 35.1577, lng: 129.0594, label: '서면' },
  '서면': { lat: 35.1577, lng: 129.0594, label: '서면' },
  nampo: { lat: 35.0974, lng: 129.0289, label: '남포동' },
  '남포동': { lat: 35.0974, lng: 129.0289, label: '남포동' },
  '남포': { lat: 35.0974, lng: 129.0289, label: '남포동' },
  // ── Jeju ──────────────────────────────────────────
  jeju_city: { lat: 33.5070, lng: 126.4922, label: '제주시' },
  '제주시': { lat: 33.5070, lng: 126.4922, label: '제주시' },
  seogwipo: { lat: 33.2541, lng: 126.4129, label: '서귀포' },
  '서귀포': { lat: 33.2541, lng: 126.4129, label: '서귀포' },
  aewol: { lat: 33.4641, lng: 126.3313, label: '애월' },
  '애월': { lat: 33.4641, lng: 126.3313, label: '애월' },
};

/**
 * Zone key/한국어 명 → 좌표 lookup (RouteAgent fallback chain 1단계).
 * Returns { lat, lng, label } or null. Case-insensitive on Latin keys; exact on Korean.
 */
export function lookupZoneCoord(zone) {
  if (!zone || typeof zone !== 'string') return null;
  const trimmed = zone.trim();
  if (!trimmed) return null;
  // 정확 매칭 (한국어)
  if (ZONE_COORDS[trimmed]) return ZONE_COORDS[trimmed];
  // lowercase 매칭 (영문 zone key)
  const lower = trimmed.toLowerCase();
  if (ZONE_COORDS[lower]) return ZONE_COORDS[lower];
  // 한국어 substring fallback — "명동 롯데호텔", "명동역", "홍대입구역" 등
  // 등록된 한국어 zone 명이 입력 문자열에 포함돼 있으면 매핑.
  for (const k of Object.keys(ZONE_COORDS)) {
    // 한국어 키 (Hangul 만 포함) 만 substring 검사 — 영문 키는 false-positive 위험
    if (/^[가-힯]+$/.test(k) && trimmed.includes(k)) {
      return ZONE_COORDS[k];
    }
  }
  return null;
}

// ── 일정 여유 버퍼 ─────────────────────────────────────────────────────────
// RouteAgent 가 stop 시각을 cascade 계산할 때 이동시간 위에 얹는 여유(초행길 감안).
// 즉 정상 plan 의 "다음 시작 − 이전 종료 − 이동시간" 은 이 값 이상이어야 한다.
// qualityMetrics.tight_schedule 이 같은 값을 기준으로 촉박 여부를 판정하므로
// 두 곳에 따로 적지 않는다 (한쪽만 바뀌면 지표가 조용히 어긋난다).
export const SCHEDULE_BUFFER_MIN = 5;
export const FIRST_TRAIN_MIN = 5 * 60 + 30; // 이보다 이른 열차·비행기는 권하지 않는다(우리 계획 기준, 시간표 아님)
/** 구간 이동 기본값(분) — 실제 경로·모델 추정이 없을 때. RouteAgent.legTransitMin 과 경로 실패 정리(blockMode)가 같은 값을 쓴다. */
export const DEFAULT_LEG_MIN = 25;

// ── Rich System Prompt Language Instructions ──────────────────────────────
export const LANG_INSTRUCTION = {
  en: `Write ALL narrative text fields in English.
Field-by-field rules:
- "name" → ALWAYS Korean (e.g. 경복궁) — used for Korean map API, never translate
- "display_name" → English (e.g. Gyeongbokgung Palace) — shown to user
- "tip", tour_title, theme → English
- address → Korean road address (for geocoding)
- recommended_items.name → user language (English)
NEVER mix languages within a single string value.`,
  ko: `모든 사용자 대면 텍스트를 자연스러운 한국어로 작성하세요.
필드별 규칙:
- "name" → 반드시 한국어 장소명 (예: 경복궁) — 네이버맵 검색용
- "display_name" → 한국어 (예: 경복궁)
- "tip", tour_title, theme → 한국어
- address → 한국어 도로명 주소
- recommended_items.name → 한국어 (예: 삼계탕)
- 번역투 금지. 자연스럽고 친근한 톤 사용.`,
  ja: `すべてのテキストフィールドを自然な日本語で記述してください。
- "name" → 常に韓国語 (ネイバーマップ検索用)
- "display_name" → 日本語
- "tip" → 日本語
- address → 韓国語の道路名住所`,
  zh: `请用自然流畅的中文填写所有文本字段。
- "name" → 始终韩文 (用于韩国地图搜索)
- "display_name" → 中文
- "tip" → 中文
- address → 韩文道路名地址`,
};
