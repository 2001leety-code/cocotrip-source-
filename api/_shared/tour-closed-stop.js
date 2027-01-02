/**
 * 투어가 가는 곳 하나가 쉬는 날 — 막지 않고 예약창에서 알리고 묻는다 (2027-01-02).
 *
 * 왜: 경복궁이 쉬는 화요일에 서울 투어가 아무 말 없이 골라졌다. 글로는 적혀 있어도 달력에서는 알 수 없었다.
 * - 쉬는 날 규칙은 place-facts.js 의 것을 읽는다(사본 금지). 여기는 "어느 투어가 그곳에 가는가"만 적는다.
 * - 상품 코드가 아니라 투어 id 로 정한다: charter_seoul_city 같은 코드는 손님이 갈 곳을 정하는 차량 예약도 같이 쓴다.
 * - closed-days.js(PRODUCT_CLOSED_RULE)에는 넣지 않는다. 거기 넣으면 그날 판매가 막힌다 — 운영자는 막지 않고 알리기로 했다.
 * - 대신 갈 곳은 정해지지 않았다. 정해지기 전에는 다른 곳을 약속하지 않는다.
 */
import { PLACE_FACTS } from './place-facts.js';
import { isClosedOn } from './place-rule.js';

/** 투어 id → 쉬는 날이 있는 곳. fact = place-facts.js 의 열쇠. name = 손님 화면 이름(src/data/tours.ts 일정과 같게). */
export const TOUR_CLOSED_STOPS = Object.freeze({
  'tour-seoul-city': { fact: '경복궁', name: { ko: '경복궁', en: 'Gyeongbokgung Palace', ja: '景福宮', zh: '景福宫' } },
  'tour-busan-day': { fact: '자갈치시장 + 점심', name: { ko: '자갈치시장', en: 'Jagalchi Market', ja: 'チャガルチ市場', zh: '札嘎其市场' } },
  'tour-danyang': { fact: '만천하스카이워크', name: { ko: '만천하스카이워크', en: 'Mancheonha Skywalk', ja: '満天下スカイウォーク', zh: '满天下天空步道' } },
});

/**
 * 이 투어가 그날 못 들르는 곳. 없거나 날짜가 비었거나 틀리면 null.
 * @param {string|null|undefined} tourId
 * @param {string|null|undefined} dateISO YYYY-MM-DD (한국 날짜)
 * @returns {{ name: Record<'ko'|'en'|'ja'|'zh', string>, memo: string }|null} memo = 예약 메모에 'Course on 날짜: ' 뒤로 남는 기록
 */
export function closedTourStop(tourId, dateISO) {
  const stop = typeof tourId === 'string' && Object.prototype.hasOwnProperty.call(TOUR_CLOSED_STOPS, tourId) ? TOUR_CLOSED_STOPS[tourId] : null;
  if (!stop || typeof dateISO !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO) || Number.isNaN(new Date(`${dateISO}T00:00:00Z`).getTime())) return null;
  return isClosedOn(PLACE_FACTS[stop.fact].rule, dateISO) ? { name: stop.name, memo: `${stop.name.en} is closed, guest chose this day anyway` } : null;
}
