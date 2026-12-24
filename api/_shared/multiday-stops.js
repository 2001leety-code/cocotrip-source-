/**
 * 여러 날 차터의 들르는 곳 — 들르는 곳을 모르는 채 곧장 가는 값으로 팔지 않는다 (2026-12-24).
 *
 * 카드로 고른 길은 좌표가 없어 들르는 곳까지의 거리를 못 잰다. 2026-12-24 전 화면은 그 사실을 알리지 않고 곧장 가는 값을 보냈다
 * (서울→경주에 여수를 넣어도 같은 값). 지금 화면은 들르는 곳 수(stopCount)를 늘 함께 보낸다: 없으면 0.
 * 수가 없으면 옛 화면·옛 장바구니 줄이다 → 주문을 만들기 전에 거절하고 새로 고침(다시 담기)을 부탁한다. 돈은 아직 움직이지 않았다.
 * 이미 만든 주문의 확정과 받은 예약은 여기를 지나지 않는다. 들르는 곳 기능이 꺼져 있으면 화면에도 없으니 부르지 않는다.
 */
const isMultiDay = (order) => String(order?.productType || '').toLowerCase().replace(/-/g, '_') === 'charter_multiday';

/** @param {boolean} hasRoute 서버가 그 길의 좌표를 받았나(들르는 곳이 있으면 있어야 한다) */
export function stopsNotPriced(order, hasRoute) {
  if (!isMultiDay(order)) return false;
  return !Number.isInteger(order.stopCount) || order.stopCount < 0 || (order.stopCount > 0 && !hasRoute);
}

const REFRESH = {
  ko: '화면이 바뀌기 전에 열어 두신 페이지입니다. 결제되지 않았습니다. 화면을 새로 고친 뒤 여정과 값을 다시 확인해 주세요.',
  en: 'This page was opened before an update. You have not been charged. Please refresh the page and check your trip and its price again.',
  ja: '更新前に開いたページです。お支払いは行われていません。ページを再読み込みして、旅程と料金をもう一度ご確認ください。',
  zh: '此页面是在更新之前打开的，您尚未被扣款。请刷新页面，并重新确认行程和价格。',
};
const READD = {
  ko: '장바구니의 여러 날 차터는 들르는 곳이 값에 들어갔는지 확인할 수 없습니다. 결제되지 않았습니다. 장바구니에서 빼고 차량 예약 화면에서 다시 담아 주세요.',
  en: 'We cannot tell whether the price of the multi-day charter in your cart includes your stops. You have not been charged. Please remove it from the cart and add it again from the charter page.',
  ja: 'カートの複数日チャーターに立ち寄り先の料金が含まれているか確認できません。お支払いは行われていません。カートから外して、チャーターページからもう一度追加してください。',
  zh: '无法确认购物车中的多日包车价格是否包含途经地点。您尚未被扣款。请从购物车中移除，并在包车页面重新添加。',
};
const pick = (texts, language) => texts[String(language || '').slice(0, 2).toLowerCase()] || texts.en;
export const stopsRefreshText = (language) => pick(REFRESH, language);
export const stopsReaddText = (language) => pick(READD, language);
