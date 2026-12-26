/**
 * 운영자가 관리자 캘린더에서 취소로 바꾼 예약인지 (2026-12-25).
 *
 * 캘린더는 adminStatus 만 바꾸고 status 는 CONFIRMED 로 둔다(src/pages/AdminCalendar.tsx). 그래서 status 만 보는 곳에서는
 * 취소한 예약이 살아 있는 예약으로 보인다. 닫힌 상태의 글자는 driver-offer.js·adminAiOpsAggregate.js 와 같은 다섯 가지다.
 */
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);

export function isCancelledByAdmin(booking) {
  return CLOSED.has(String((booking && booking.adminStatus) || '').trim().toLowerCase());
}
