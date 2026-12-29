/**
 * 견적에 링크로 들어온 돈의 장부. 입금 하나가 한 줄이고, 환불은 그 입금의 줄에 적는다. 견적과 예약을 어떻게 둘지는 여기 남은 돈으로만 정한다.
 *
 *   pay.money = { [입금 번호]: { orderID, cents(들어온 돈), refunds: { [환불 번호]: { cents, state: COMPLETED|PENDING|FAILED, atMs, firstAtMs?, seen? } } } }
 *   pay.captureIDs = 입금 번호들(찾기 위한 것)   pay.refundedCents = 끝난 환불의 합   pay.refundAskAtMs = 처리 중인 환불이 있다. 마지막으로 물어본 때
 *   pay.extra  = 보증금을 다른 길로도 받았다(운영자가 눌렀다)
 *   pay.linked = 운영자가 링크로 들어온 돈을 눈으로 봤다. linkedOrderID 는 그때 답을 모르던 주문
 *
 * 순수 함수만 둔다. 읽고 쓰는 것은 quote-pay.js 와 api/admin-quotes.js.
 */
const rowsOf = (pay) => Object.values((pay && pay.money) || {});
const refundsOf = (row) => Object.values(row.refunds || {});
const returnedOf = (row) => Math.min(row.cents, refundsOf(row).reduce((sum, one) => sum + (one.state === 'COMPLETED' ? one.cents : 0), 0));
/** 이 입금에서 아직 돌려주지 않은 돈. */
export const leftOf = (row) => row.cents - returnedOf(row);
/** 손으로 확인한 주문의 입금 줄이 오기 전까지 한 번으로 센다. 옛 장부에는 주문 번호가 pay 에만 있다. */
export const linkedOrder = (pay) => pay && pay.linked && (pay.linkedOrderID === undefined ? pay.orderID : pay.linkedOrderID);
const heldOf = (pay) => {
  const rows = rowsOf(pay);
  const linked = linkedOrder(pay);
  return rows.filter((row) => leftOf(row) > 0).length + (linked && !rows.some((row) => row.orderID === linked) ? 1 : 0);
};
export const hasMoney = (pay) => rowsOf(pay).length > 0;
/** 들어온 돈을 모두 돌려줬는가. */
export const allReturned = (pay) => hasMoney(pay) && heldOf(pay) === 0;
/** 보증금을 지금 몇 번 받은 채로 있는가. */
export const timesPaid = (pay) => heldOf(pay) + (pay && pay.extra ? 1 : 0);
/** 옛 주문의 돈이 남았거나 환불 중이면 새 주문도 청구하지 않는다. */
export const blocksPayment = (pay) => timesPaid(pay) > 0 || rowsOf(pay).some((row) => refundsOf(row).some((one) => one.state === 'PENDING'));
export const isPaid = (quote) => quote.status === 'paid' || quote.status === 'done';

/** 견적의 상태와 남은 돈으로 정해지는 pay.state. */
export function moneyState(quote, pay) {
  if (allReturned(pay)) return 'refunded';
  return isPaid(quote) && timesPaid(pay) <= 1 ? 'captured' : 'review';
}

/** 입금 한 줄을 적거나 고친 pay. 이미 있는 줄의 환불은 지우지 않는다. */
export function putMoney(pay, captureID, { orderID, cents, refunds = {} }, nowMs) {
  const before = (pay.money || {})[captureID];
  const row = { orderID: orderID || (before ? before.orderID : ''), cents: cents || (before ? before.cents : 0), refunds: { ...(before ? before.refunds : {}), ...refunds } };
  const money = { ...pay.money, [captureID]: row };
  const rows = Object.values(money);
  return {
    ...pay, money, captureIDs: Object.keys(money), refundedCents: rows.reduce((sum, one) => sum + returnedOf(one), 0),
    refundAskAtMs: rows.some((one) => refundsOf(one).some((refund) => refund.state === 'PENDING')) ? pay.refundAskAtMs || nowMs : null,
  };
}

/** 같은 시각에 소식이 와도 적은 차례를 지킨다. 처리 중이던 환불의 첫 시각은 바꾸지 않는다. */
export function refundEntry(row, id, cents, state, nowMs) {
  const before = row && (row.refunds || {})[id];
  const atMs = refundsOf(row || {}).reduce((at, one) => Math.max(at, (one.atMs || 0) + 1), nowMs);
  return { cents: cents || (before ? before.cents : 0), state, atMs, firstAtMs: before ? before.firstAtMs || before.atMs : atMs };
}

/** 실패한 뒤 새로 돌려주기로 한 돈이 실패한 금액을 채워야 한다. */
export const refundFailed = (pay) => rowsOf(pay).some((row) => leftOf(row) > 0 && refundsOf(row).some((one) => {
  if (one.state !== 'FAILED' || one.seen) return false;
  const retry = refundsOf(row).reduce((sum, later) => sum + (later.state !== 'FAILED' && (later.firstAtMs || later.atMs) > one.atMs ? later.cents : 0), 0);
  return !one.cents || retry < one.cents;
}));

/** 운영자가 실패한 환불을 보고 정했다: 돈은 그대로 둔다. */
export function seeFailedRefunds(pay) {
  if (!refundFailed(pay)) return pay;
  const money = Object.fromEntries(Object.entries(pay.money).map(([id, row]) => [id, { ...row, refunds: Object.fromEntries(Object.entries(row.refunds || {}).map(([refundID, one]) => [refundID, one.state === 'FAILED' ? { ...one, seen: true } : one])) }]));
  return { ...pay, money };
}
