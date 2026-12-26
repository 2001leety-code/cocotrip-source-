/**
 * 닫힌 예약(취소·환불)인지. 관리 화면(src/)과 서버가 같이 쓴다 (2026-12-25).
 *
 * 캘린더는 adminStatus 만 바꾸고 status 는 CONFIRMED 로 둔다(src/pages/AdminCalendar.tsx). 그래서 status 만 보는 곳에서는
 * 취소한 예약이 살아 있는 예약으로 보인다. 닫힌 상태의 글자는 driver-offer.js·adminAiOpsAggregate.js 와 같은 다섯 가지다.
 */
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);
const lower = (value) => String(value || '').trim().toLowerCase();

/** @param {Record<string, any>|null|undefined} booking */
export function isCancelledByAdmin(booking) {
  return CLOSED.has(lower(booking && booking.adminStatus));
}

/** 전액 환불로 보는 하한. refund-ledger.js 의 FULL_REFUND_RATIO 와 같다(시험이 잠근다). 그 파일은 서버 전용이라 화면에서 못 읽는다. */
const FULL_REFUND_RATIO = 0.99;
const positive = (value) => (Number(value) > 0 ? Number(value) : 0);

/**
 * 관리자 화면의 환불(mark-refunded)은 일부만 돌려줘도 상태를 REFUNDED 로 적는다(admin-booking-action.js — 좌석도 그대로 둔다).
 * 관리자가 금액을 적은 환불이고 돌려준 돈이 낸 돈보다 분명히 적을 때만 운행하는 예약으로 본다. 모르면 전액 환불로 본다.
 * @param {Record<string, any>} booking
 */
export function partlyRefundedByAdmin(booking) {
  if (lower(booking.status) !== 'refunded' || !booking.refundedByAdminUid) return false;
  const paidUSD = positive(booking.amountUSD);
  const backUSD = positive(booking.refundedUSDTotal); // PayPal 알림이 뒤따라 적는 누계 — 있으면 이쪽이 정확하다
  const [paid, back] = paidUSD && backUSD ? [paidUSD, backUSD] : [positive(booking.amountKRW), positive(booking.refundedKRW)];
  return paid > 0 && back > 0 && back < paid * FULL_REFUND_RATIO;
}

/**
 * 실제로 취소되거나 전액 환불된 예약인지(status). 환불과 취소는 status 만 고치고 adminStatus 는 그대로 두므로,
 * 캘린더에서 '운행종료'(completed)로 바꾼 뒤 환불한 예약은 adminStatus 를 먼저 읽으면 매출로 남는다. 일부 환불은 닫힌 것이 아니다.
 * @param {Record<string, any>|null|undefined} booking
 */
export function isClosedByStatus(booking) {
  return !!booking && CLOSED.has(lower(booking.status)) && !partlyRefundedByAdmin(booking);
}

/** 매출과 운행에서 빼는 예약: 실제로 취소·전액 환불됐거나, 운영자가 캘린더에서 취소했다. @param {Record<string, any>|null|undefined} booking */
export function isClosedBooking(booking) {
  return isClosedByStatus(booking) || isCancelledByAdmin(booking);
}

/**
 * 관리 화면과 봇에 보일 상태 글자. 운영자가 캘린더에서 바꾼 상태가 먼저지만, 취소와 환불 기록은 그것에 가려지지 않는다.
 * @param {Record<string, any>|null|undefined} booking
 * @returns {string}
 */
export function shownStatus(booking) {
  const { status, adminStatus } = booking || {};
  const moneyBack = CLOSED.has(lower(status)) || (lower(status).includes('refund') && !isCancelledByAdmin(booking));
  return (moneyBack ? status : adminStatus || status) || '';
}
