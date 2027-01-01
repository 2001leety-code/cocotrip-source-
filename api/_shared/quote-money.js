/**
 * 견적에 링크로 들어온 돈의 장부. 입금 하나가 한 줄이고, 환불은 그 입금의 줄에 적는다. 견적과 예약을 어떻게 둘지는 여기 남은 돈으로만 정한다.
 *
 *   pay.money = { [입금 번호]: { orderID, cents(들어온 돈), capture: waiting|settled|refunded, refunds: { [환불 번호]: { cents, state: COMPLETED|PENDING|FAILED, atMs, seen? } } } }
 *   pay.captureIDs = 입금 번호들(찾기 위한 것)   pay.refundedCents = 끝난 환불의 합   pay.refundAskAtMs = 처리 중인 환불이 있다. 마지막으로 물어본 때
 *   pay.extra  = 보증금을 다른 길로도 받았다(운영자가 눌렀다)
 *   pay.linked = 운영자가 링크로 들어온 돈을 한 번 봤다. 어느 주문인지는 모른다
 *
 * 순수 함수만 둔다. 읽고 쓰는 것은 quote-pay.js 와 api/admin-quotes.js.
 */
const rowsOf = (pay) => Object.values((pay && pay.money) || {});
const refundsOf = (row) => Object.values(row.refunds || {});
function returnedOf(row) {
  const refunds = refundsOf(row);
  // 첫 조회 때 이미 전액 환불됐다. 환불별 소식과 더하지 않고, 실패가 오면 실제 완료분만 센다.
  if (row.capture === 'refunded' && !refunds.some((one) => one.state === 'FAILED')) return row.cents;
  return Math.min(row.cents, refunds.reduce((sum, one) => sum + (one.state === 'COMPLETED' ? one.cents : 0), 0));
}
/** 이 입금에서 아직 돌려주지 않은 돈. */
export const leftOf = (row) => row.cents - returnedOf(row);
export const hasMoney = (pay) => rowsOf(pay).length > 0;
const heldRows = (pay) => rowsOf(pay).filter((row) => leftOf(row) > 0).length;
/** 옛 장부에 linked 가 남아 있어도 이미 적힌 돈과 두 번 세지 않는다. */
const heldOf = (pay) => heldRows(pay) || (pay && pay.linked && (!hasMoney(pay) || pay.n > 1) ? 1 : 0);
/** 들어온 돈을 모두 돌려줬는가. */
export const allReturned = (pay) => hasMoney(pay) && heldOf(pay) === 0;
/** 보증금을 지금 몇 번 받은 채로 있는가. */
export const timesPaid = (pay) => heldOf(pay) + (pay && pay.extra ? 1 : 0);
/** 옛 주문의 돈이 남았거나 환불 중이면 새 주문도 청구하지 않는다. */
export const blocksPayment = (pay) => timesPaid(pay) > 0 || rowsOf(pay).some((row) => refundsOf(row).some((one) => one.state === 'PENDING'));
export const isPaid = (quote) => quote.status === 'paid' || quote.status === 'done';

/** 견적의 상태와 남은 돈으로 정해지는 pay.state. */
export function moneyState(quote, pay) {
  // 조회로 환불을 먼저 알았어도, 환불 소식으로 견적이 닫히기 전에는 다시 청구하지 않는다.
  if (allReturned(pay)) return isPaid(quote) || quote.status === 'canceled' ? 'refunded' : 'review';
  if (pay.linked && hasMoney(pay) && !heldRows(pay)) return 'review'; // 돌려준 돈이 손으로 본 그 돈인지 모른다
  // 손으로 확인한 여러 주문 중 첫 조회부터 환불된 건은 다른 입금이 확인돼도 검토 대상으로 남긴다.
  if (isPaid(quote) && quote.depositBy !== 'paypal' && !pay.extra && pay.n > 1 && rowsOf(pay).some((row) => row.capture === 'refunded')) return 'review';
  return isPaid(quote) && timesPaid(pay) <= 1 ? 'captured' : 'review';
}

/** 입금 한 줄을 적거나 고친 pay. 이미 있는 줄의 환불은 지우지 않는다. */
export function putMoney(pay, captureID, entry, nowMs) {
  const before = (pay.money || {})[captureID] || { capture: 'waiting' };
  const row = { ...before, ...entry, refunds: { ...before.refunds, ...entry.refunds } };
  const money = { ...pay.money, [captureID]: row };
  const rows = Object.values(money);
  const next = {
    ...pay, money, captureIDs: Object.keys(money), refundedCents: rows.reduce((sum, one) => sum + returnedOf(one), 0),
    refundAskAtMs: rows.some((one) => refundsOf(one).some((refund) => refund.state === 'PENDING')) ? pay.refundAskAtMs || nowMs : null,
  };
  // 주문이 여럿이면 환불 소식만으로는 손으로 본 돈을 특정할 수 없다. 입금이 확인된 줄만 대신한다.
  if (pay.linked && (pay.n === 1 || [before, ...rows].some((one) => one.capture === 'settled' && leftOf(one) > 0))) delete next.linked;
  return next;
}

/** 그 입금을 모두 돌려주거나 운영자가 그대로 두기로 할 때까지 실패로 남는다. */
export const refundFailed = (pay) => rowsOf(pay).some((row) => leftOf(row) > 0 && refundsOf(row).some((one) => one.state === 'FAILED' && !one.seen));

/** 운영자가 실패한 환불을 보고 정했다: 돈은 그대로 둔다. */
export function seeFailedRefunds(pay) {
  if (!refundFailed(pay)) return pay;
  const money = Object.fromEntries(Object.entries(pay.money).map(([id, row]) => [id, { ...row, refunds: Object.fromEntries(Object.entries(row.refunds || {}).map(([refundID, one]) => [refundID, one.state === 'FAILED' ? { ...one, seen: true } : one])) }]));
  return { ...pay, money };
}
