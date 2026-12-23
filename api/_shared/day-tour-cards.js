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
  // 한글 원문이 없는 외국어 화면·되살린 저장본도 시·도 이름으로 안다. 둘 다 걸리면 모르는 곳으로 둔다.
  const seoul = /^(서울|인천|경기)|seoul|incheon|gyeonggi|ソウル|首尔|首爾|仁川|京畿/.test(a);
  const busan = /^부산|busan|釜山/.test(a);
  return seoul === busan ? null : seoul ? 'seoul' : 'busan';
}

/** 도착 키 → 그 도시 주소. 가게·건물 이름("시흥 한라비발디", "○○ 한옥마을")만 보고 먼 도시 값을 붙이지 않게 주소로 확인한다. */
const CITY_ADDRESS = {
  SEL_METRO: /^서울|seoul/,
  BUSAN: /^부산|busan/,
  SUWON: /수원시|용인시|suwon|yongin/,
  GAPYEONG: /가평군|gapyeong/,
  CHUNCHEON: /춘천시|chuncheon/,
  SOKCHO: /속초시|sokcho/,
  GANGNEUNG: /강릉시|gangneung/,
  PYEONGCHANG: /평창군|pyeongchang/,
  GYEONGJU: /경주시|gyeongju/,
  JEONJU: /전주시|jeonju/,
  ANDONG: /안동시|andong/,
  DAEJEON: /^대전|daejeon/,
  DAEGU: /^대구|daegu/,
  DAMYANG: /담양군|damyang/,
  YEOSU: /여수시|yeosu/,
  JEJU_METRO: /^제주|jeju/,
};
/** 그 도시 관광지인데 주소는 옆 시·군인 곳(남이섬 = 춘천, 낙산사 = 양양). */
const NEIGHBOUR_ADDRESS = {
  GAPYEONG: /춘천시|양평군|chuncheon|yangpyeong/,
  SOKCHO: /양양군|인제군|^강원.*고성군|yangyang|inje/,
};
const SAME_CITY = { SEL_GANGNAM: 'SEL_METRO', BUS_METRO: 'BUSAN', SEOGWIPO: 'JEJU_METRO', SEONGSAN: 'JEJU_METRO', HALLASAN: 'JEJU_METRO' };

/**
 * 이름으로 찾은 도착 키가 주소와 맞으면 그대로, 어긋나면 주소의 도시(표에 없으면 null = 따로 견적).
 * 한글·영문이 아닌 주소와 빈 주소는 확인할 수 없어 그대로 둔다.
 * @param {string|null|undefined} city
 * @param {string|undefined} address
 * @returns {string|null}
 */
export function cityAtAddress(city, address) {
  const a = squash(address);
  const home = city ? SAME_CITY[city] || city : '';
  if (!home || !CITY_ADDRESS[home] || !/[가-힣a-z]/.test(a)) return city || null;
  if (CITY_ADDRESS[home].test(a) || (NEIGHBOUR_ADDRESS[home] && NEIGHBOUR_ADDRESS[home].test(a))) return city || null;
  return Object.keys(CITY_ADDRESS).find((key) => CITY_ADDRESS[key].test(a)) || null;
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
  const n = squash(name);
  if (region === 'seoul') {
    // 주소가 있으면 주소가 정한다 — "한라비발디"(아파트)·"하이원빌딩"이 스키장 값이 되지 않게. 주소가 없을 때만 이름을 본다.
    if (a ? /단양군|danyang/.test(a) : /단양|danyang/.test(n)) return 'danyang-day';
    if (/비발디|vivaldi/.test(n) && (a ? /홍천군|hongcheon/.test(a) : /비발디파크|vivaldipark/.test(n))) return 'vivaldi-day';
    if (/하이원|high1/.test(n) && (!a || /정선군|jeongseon/.test(a))) return 'high1-day';
  }
  const at = cityAtAddress(city, address);
  if (region === 'seoul' && at === 'SUWON') return /수원|suwon/.test(a || n) ? 'seoul-suburb' : null;
  return cardOf(region, at || '');
}

/**
 * 서버용: 옛 화면이 거리 공식(tour_hourly)으로 보낸 주문도 카드가 있는 곳이면 카드 값으로 센다.
 * @returns {string|null}
 */
export function dayTourCardForRoute(originKey, destKey) {
  return cardOf(tourOriginRegion(originKey), destKey);
}

/**
 * 2026-12-24 카드를 나누면서 뜻이 달라진 결제 코드. 값이 바뀌기 전에 열어 둔 화면은 같은 코드로 다른 투어를 보낸다:
 *  - charter_seoul_suburb = 전에는 단양 투어도, charter_gyeongju = 전에는 서울 출발 경주 투어·카드도 이 코드였다.
 *  - 서울 출발 tour_hourly SUWON = 전에는 수원화성도 거리 공식이었다(지금은 서울 근교 카드, 용인·에버랜드만 거리 공식).
 * 코드도 화면 금액도 옛 것끼리 맞아서 금액 대조로는 못 거른다 → 지금 화면은 카드 판 번호를 같이 보내고,
 * 번호가 없는 주문은 만들지 않는다(돈은 안 움직이고, 새로고침하면 지금 값이 나온다). 이미 만든 주문과 받은 예약은 안 건드린다.
 */
export const TOUR_CARD_SET = 2;

/** @param {{ productType?: string, originKey?: string, destKey?: string, tourCards?: unknown }} order */
export function isOldTourCardOrder({ productType, originKey, destKey, tourCards }) {
  if (tourCards === TOUR_CARD_SET) return false;
  const code = String(productType || '').replace(/-/g, '_');
  return code === 'charter_seoul_suburb' || code === 'charter_gyeongju'
    || (code === 'tour_hourly' && destKey === 'SUWON' && tourOriginRegion(originKey) === 'seoul');
}

/** 옛 장바구니에 담긴 줄은 어느 투어인지 확실하지 않다 → 다시 담게 한다. */
export const READD_OLD_TOUR = {
  en: 'The price of a tour in your cart has changed. You have not been charged. Please remove that tour and add it again to see its new price.',
  ko: '장바구니에 담긴 투어의 값이 바뀌었어요. 결제되지 않았습니다. 그 투어를 빼고 다시 담으면 새 값이 나옵니다.',
  ja: 'カート内のツアーの料金が変わりました。お支払いは発生していません。そのツアーを削除して、もう一度追加すると新しい料金が表示されます。',
  zh: '购物车中的旅游产品价格已变化。您尚未被扣款。请移除该产品后重新加入，即可看到新价格。',
};
