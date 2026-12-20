// 공연 전용 밴(Concert Private Van)을 파는 공연 목록.
//
// 🔴 이미 올린 공연의 날짜·시작 시각·공연장(venueKey)을 고치거나 지우기 전에, 그 공연 예약이 있는지 먼저 찾는다
//    (bookings 의 concertVan.concertId). 예약 문서·손님 메일·기사 글은 주문 때 값으로 남으므로, 고치면 그 손님에게 따로 알려야 한다.
// 🔴 값은 여기 쓰지 않는다 — pricing_spec.json concert_van (공연장 → 구역 → 값). venueKey 는 그 표의 venues 열쇠다.
// 🔴 startTimes = 날짜마다 한국 시각 "HH:MM". 시작 시각이 공식으로 나오지 않은 공연은 넣지 않는다(서버가 마감·픽업·환불 기준으로 쓴다).
//    sourceUrl = 날짜·시각·공연장을 확인한 곳. shuttleAvailable: false = 그 공연만 판매 중지. soldOut = 공연 표 매진 표시(밴 판매와 무관).
//
// ⚠️ 데이터 SSOT = `kpopConcerts.json` (이 파일은 타입 + 조회 헬퍼만).
//    JSON 을 별도 파일로 둔 이유: 서버리스 크론(api/_crons/kpop-calendar-check.js)이
//    같은 파일을 fs 로 읽어 "남은 공연 소진" 을 감시한다. .ts 안에 배열을 박으면
//    백엔드가 못 읽어 데이터가 2벌로 갈라진다 (pricing_spec 2벌 전례).
//    주문 함수(api/createPaypalOrder.js)도 같은 파일에서 공연장·시작 시각을 찾는다.
//    → vercel.json 의 cron-runner·createPaypalOrder includeFiles 로 이 JSON 이 함수 번들에 포함된다.
//
// 갱신 방법: kpopConcerts.json 만 고치면 프론트·크론 양쪽에 동시 반영.
//    매월 1일 크론이 잔여 공연 수를 세어 부족하면 운영자 텔레그램으로 알린다.
import rawConcerts from './kpopConcerts.json';

export interface KpopConcert {
  id: string;
  artist: string;
  tourName: string;
  /** pricing_spec.json concert_van.venues 의 열쇠. */
  venueKey: string;
  venue: string;
  venueKo: string;
  location: string;
  locationKo: string;
  dates: string[];
  /** 날짜 → 공연 시작 "HH:MM" (한국 시각). dates 와 날짜가 똑같다. */
  startTimes: Record<string, string>;
  dateDisplay: string;
  dateDisplayKo: string;
  shuttleAvailable: boolean;
  naverMapUrl: string;
  highlight: boolean;
  soldOut: boolean;
  sourceUrl: string;
}

// JSON 의 startTimes 는 공연마다 열쇠가 달라 TS 가 넓은 합집합으로 읽는다 → unknown 을 거친다. 꼴은 concert-van-concerts-data.test.ts 가 잠근다.
export const KPOP_CONCERTS: KpopConcert[] = rawConcerts as unknown as KpopConcert[];

/**
 * KST 기준 오늘 00:00 의 **실제** epoch(ms) — "지난 공연" 판정의 기준선.
 *
 * ⚠️ `Date.UTC(kstY, kstM, kstD)` 로 쓰면 안 된다 — KST 달력일을 UTC 자정에 찍은 **가짜** epoch 라
 *   실제 KST 자정보다 9시간 뒤다. 비교 상대인 `...T23:59:59+09:00` 은 실제 epoch 이므로,
 *   한 비교식 안에 시계 두 개가 섞인다. 지금 답이 맞는 건 "그 날 23:59:59" 가 만드는 여유가
 *   그 9시간을 우연히 상쇄해서일 뿐 — 종료 시각 표현을 "그 날 00:00" 으로 바꾸는 흔한 리팩터
 *   한 번에 **당일 공연이 목록에서 사라진다**. 양쪽 다 실제 epoch 로 두면 그 우연에 기대지 않는다.
 *
 * 감시 크론 `api/_crons/kpop-calendar-check.js` 의 동명 함수와 **같은 식**이다
 * (그쪽은 node:fs 를 물고 있어 프론트 번들로 가져올 수 없다 — api↔src 는 서로 import 하지 않는다).
 * 두 벌이 갈라지면 `tests/unit/kpop-kst-epoch.test.ts` 가 잡는다.
 */
export function todayKstMs(): number {
  const kstWall = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return Date.parse(`${kstWall.toISOString().slice(0, 10)}T00:00:00+09:00`);
}

/**
 * Filter out concerts whose last date has passed — **KST 기준** (2026-08-09).
 * 마지막 날 23:59:59 KST 까지는 남는다.
 *
 * ⚠️ 손님 브라우저 시간대로 판정하면 안 된다. 공연은 전부 한국에서 열린다.
 *   예전 구현(`new Date()` + `setHours()`)은 손님 로컬 시간대를 따랐다:
 *   · 뉴욕(UTC-4) — `new Date('2026-08-08')` 이 UTC 자정이라 현지로는 08-07 이 되고
 *     `setHours(23,59,...)` 가 하루 앞에 찍혀, 한국에서 아직 열리는 공연이 하루 일찍 사라졌다.
 *   · UTC/런던 — KST 로는 어제 끝난 공연이 하루 더 남아 보였다.
 *
 * 판정식은 감시 크론의 `splitByDate` 와 같다.
 * 두 벌이 갈라지면 `tests/unit/kpop-calendar-watchdog.test.ts` 가 잡는다.
 */
export function getUpcomingConcerts(): KpopConcert[] {
  const todayMs = todayKstMs();
  return KPOP_CONCERTS.filter(c => {
    const lastMs = Date.parse(`${c.dates[c.dates.length - 1]}T23:59:59+09:00`);
    return Number.isFinite(lastMs) && lastMs >= todayMs;
  });
}
