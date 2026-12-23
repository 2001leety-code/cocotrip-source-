/**
 * 당일 투어: 손님이 적은 곳 → 가격표의 카드. 화면과 서버가 함께 읽는 단 한 곳 (2026-12-24).
 *
 * 왜: 같은 속초라도 카드를 누르면 카드 값, 주소로 적으면 거리 공식 값이 나왔다(운영자 2026-12-23: 같은 값이어야 한다).
 *  - 카드가 있는 곳은 어떻게 골라도 카드 값(pricing_spec.json daily_tour_prices)이다. 카드가 없는 곳만 거리 공식(tour-price.js)으로 간다.
 *  - 화면은 이 파일을 그대로 읽는다(src/components/charter/dayTourCard.ts). 사본을 만들지 않는다.
 *  - 금액은 적지 않는다. 단양·용평·속초·하이원·강릉·경주 값은 운영자가 정한 최종 값이다(2026-12-23).
 *  - 묶음 카드 gyeongju-jeonju 는 부산 출발만이다. 서울 출발은 gyeongju-day 와 jeonju-day. 가격표의 keywords 가 비어 있어 AI 플래너 일정에서는 추천하지 않는다.
 */

/** 당일 투어 카드가 보이는 출발지 권역 — 운영자 답 2026-12-09. */
export const SEOUL_ORIGINS = ['ICN', 'GMP', 'SEL_METRO'];
export const BUSAN_ORIGINS = ['PUS', 'BUS_METRO'];

/** 거리표 도착 키 → 카드. SUWON 은 용인·에버랜드도 품고 있어 글을 봐야 안다 → 화면(dayTourCardFor)만 정한다. */
const CARD_BY_CITY = {
  seoul: {
    SEL_METRO: 'seoul-city',
    SEL_GANGNAM: 'seoul-city',
    GAPYEONG: 'seoul-suburb',
    CHUNCHEON: 'chuncheon-day',
    SOKCHO: 'sokcho-day',
    GANGNEUNG: 'gangneung-day',
    PYEONGCHANG: 'yongpyong-day',
    GYEONGJU: 'gyeongju-day',
    JEONJU: 'jeonju-day',
  },
  busan: {
    BUSAN: 'busan-day',
    BUS_METRO: 'busan-day',
    GYEONGJU: 'gyeongju-jeonju',
    JEONJU: 'gyeongju-jeonju',
  },
};

const cardOf = (region, city) => (region && Object.prototype.hasOwnProperty.call(CARD_BY_CITY[region], city) ? CARD_BY_CITY[region][city] : null);
const squash = (text) => String(text || '').toLowerCase().replace(/[\s·\-_]/g, '');

/**
 * 출발 권역. 주소로 적은 출발지(CUSTOM)는 주소의 시·도로 안다 — 모르면 null(= 전처럼 따로 견적).
 * @param {string|undefined} origin
 * @param {string|undefined} [address]
 * @returns {'seoul'|'busan'|null}
 */
export function tourOriginRegion(origin, address) {
  if (SEOUL_ORIGINS.includes(origin || '')) return 'seoul';
  if (BUSAN_ORIGINS.includes(origin || '')) return 'busan';
  if (origin !== 'CUSTOM') return null;
  const a = squash(address);
  if (/^(서울|인천|경기)/.test(a)) return 'seoul';
  return /^부산/.test(a) ? 'busan' : null;
}

/**
 * 손님이 주소 검색으로 고른 곳의 카드 키. 카드가 없는 곳은 null.
 * @param {{ origin?: string, originAddress?: string, city?: string|null, name?: string, address?: string }} place
 *   city = 거리표 도착 키(normalizeDestinationToMatrixKey 결과)
 * @returns {string|null}
 */
export function dayTourCardFor({ origin, originAddress, city, name, address }) {
  const region = tourOriginRegion(origin, originAddress);
  if (!region) return null;
  const a = squash(address);
  // 서울·부산 주소는 가게 이름("북촌 한옥마을", "평창동")에 다른 도시 이름이 있어도 그 도시다.
  if (/^서울/.test(a)) return cardOf(region, 'SEL_METRO');
  if (/^부산/.test(a)) return cardOf(region, 'BUSAN');
  const text = squash(name) + ' ' + a;
  if (region === 'seoul') {
    if (/단양군|danyang/.test(text) || (!a && text.includes('단양'))) return 'danyang-day';
    if (/비발디|vivaldi/.test(text)) return 'vivaldi-day';
    if (/하이원|high1/.test(text)) return 'high1-day';
    if (city === 'SUWON') return /수원|suwon/.test(text) ? 'seoul-suburb' : null;
  }
  return cardOf(region, city || '');
}

/**
 * 서버용: 옛 화면이 거리 공식(tour_hourly)으로 보낸 주문도 카드가 있는 곳이면 카드 값으로 센다.
 * @returns {string|null}
 */
export function dayTourCardForRoute(originKey, destKey) {
  return cardOf(tourOriginRegion(originKey), destKey);
}
