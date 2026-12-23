/**
 * 장바구니에서 손님이 본 값과 서버가 다시 계산한 값을 상품마다 견준다.
 *
 * 값은 언제나 서버가 정한다. 다만 담아 둔 사이에 요금이 바뀌면(요금표, 시간대 요금 등 무엇이든) 손님이 본 값과 다른
 * 금액으로 주문이 만들어지므로, 그때는 주문을 만들지 않고 새 값을 알려 다시 확인받는다. 단건 결제의 AMOUNT_MISMATCH 와 같은 뜻이다.
 *
 * @param {string[]} lineUSD  서버가 정한 상품별 USD (createCartOrder)
 * @param {unknown} shownUSD  화면이 보여 준 상품별 USD. 값을 못 보여 준 상품은 null — 그 상품은 견주지 않는다.
 * @returns {boolean} 하나라도 다르면 true
 */
export function cartPriceChanged(lineUSD, shownUSD) {
  return lineUSD.some((usd, i) => shownUSD[i] != null && !(Math.abs(Number(shownUSD[i]) - Number(usd)) < 0.005));
}

/**
 * 본 값 목록을 보내지 않는 화면(이 기능이 올라가기 전에 열어 둔 장바구니)이 손님에게 보여 준 값.
 * 그 화면은 상품에 저장된 값을 그대로 보여 주므로 같은 규칙(cart-display.ts cartDisplayUsd)으로 되짚는다. 저장된 값이 없으면 null.
 */
export function storedLineUSD(items, usdToKrw) {
  return items.map((item) => {
    const usd = item && item.priceUSD != null ? Number(item.priceUSD) : Math.round(Number(item && item.priceKRW) / usdToKrw);
    return Number.isFinite(usd) && usd > 0 ? usd : null;
  });
}

/** 그 화면은 새 값을 보여 주지 못하고 이 글만 그대로 띄운다 — 새로고침하면 새 화면이 새 값을 보여 주고 다시 확인받는다. */
export const REFRESH_FOR_NEW_PRICE = {
  en: 'A price has changed since you added it to your cart. You have not been charged. Please refresh this page to see the new total.',
  ko: '담은 뒤에 값이 바뀐 상품이 있어요. 결제되지 않았습니다. 화면을 새로고침해 새 합계를 확인해 주세요.',
  ja: 'カートに入れた後に料金が変わった商品があります。お支払いは発生していません。ページを再読み込みして、新しい合計をご確認ください。',
  zh: '加入购物车后，有商品的价格发生了变化。您尚未被扣款。请刷新页面查看新的总额。',
};
