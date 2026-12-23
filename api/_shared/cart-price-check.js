/**
 * 장바구니에서 손님이 본 값과 서버가 다시 계산한 값을 상품마다 견준다.
 *
 * 값은 언제나 서버가 정한다. 다만 담아 둔 사이에 요금이 바뀌면(요금표, 시간대 요금 등 무엇이든) 손님이 본 값과 다른
 * 금액으로 주문이 만들어지므로, 그때는 주문을 만들지 않고 새 값을 알려 다시 확인받는다. 단건 결제의 AMOUNT_MISMATCH 와 같은 뜻이다.
 *
 * @param {string[]} lineUSD  서버가 정한 상품별 USD (createCartOrder)
 * @param {unknown} shownUSD  화면이 보여 준 상품별 USD. 값을 못 보여 준 상품은 null — 그 상품은 견주지 않는다.
 * @returns {boolean} 하나라도 다르면 true. 목록이 안 오면(이 기능 이전 화면) false.
 */
export function cartPriceChanged(lineUSD, shownUSD) {
  if (!Array.isArray(shownUSD)) return false;
  return lineUSD.some((usd, i) => shownUSD[i] != null && !(Math.abs(Number(shownUSD[i]) - Number(usd)) < 0.005));
}
