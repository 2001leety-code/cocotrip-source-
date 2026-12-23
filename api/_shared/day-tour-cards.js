/**
 * 당일 투어 카드 — 화면과 결제 서버가 함께 읽는 것만 둔다 (2026-12-24). 금액은 pricing_spec.json daily_tour_prices 에 있다.
 * 단양·용평·속초·하이원·강릉·경주 값은 운영자가 정한 최종 값이다(2026-12-23).
 * 묶음 카드 gyeongju-jeonju 는 부산 출발만이다. 서울 출발은 gyeongju-day 와 jeonju-day.
 */

/** 당일 투어 카드가 보이는 출발지 권역 — 운영자 답 2026-12-09. */
export const SEOUL_ORIGINS = ['ICN', 'GMP', 'SEL_METRO'];
export const BUSAN_ORIGINS = ['PUS', 'BUS_METRO'];

/**
 * 2026-12-24 카드를 나누면서 뜻이 달라졌거나 없어진 결제 코드. 값이 바뀌기 전에 열어 둔 화면은 같은 코드로 다른 투어를 보낸다:
 *  - charter_seoul_suburb = 전에는 단양 투어도, charter_gyeongju = 전에는 서울 출발 경주 투어·카드도 이 코드였다.
 *  - charter_gangwon·charter_ski = 묶음 카드라 어느 곳인지 알 수 없다.
 * 코드도 화면 금액도 옛 것끼리 맞아서 금액 대조로는 못 거른다 → 지금 화면은 카드 판 번호를 같이 보내고,
 * 번호가 없는 주문은 만들지 않는다(돈은 안 움직이고, 새로고침하면 지금 값이 나온다). 이미 만든 주문과 받은 예약은 안 건드린다.
 */
export const TOUR_CARD_SET = 2;
const CHANGED_CODES = ['charter_seoul_suburb', 'charter_gyeongju'];
const GONE_CODES = ['charter_gangwon', 'charter_ski'];

/** @param {{ productType?: string, tourCards?: unknown }} order */
export function isOldTourCardOrder({ productType, tourCards }) {
  const code = String(productType || '').replace(/-/g, '_');
  return GONE_CODES.includes(code) || (tourCards !== TOUR_CARD_SET && CHANGED_CODES.includes(code));
}

/** 옛 장바구니에 담긴 줄은 어느 투어인지 확실하지 않다 → 다시 담게 한다. */
export const READD_OLD_TOUR = {
  en: 'The price of a tour in your cart has changed. You have not been charged. Please remove that tour and add it again to see its new price.',
  ko: '장바구니에 담긴 투어의 값이 바뀌었어요. 결제되지 않았습니다. 그 투어를 빼고 다시 담으면 새 값이 나옵니다.',
  ja: 'カート内のツアーの料金が変わりました。お支払いは発生していません。そのツアーを削除して、もう一度追加すると新しい料金が表示されます。',
  zh: '购物车中的旅游产品价格已变化。您尚未被扣款。请移除该产品后重新加入，即可看到新价格。',
};
