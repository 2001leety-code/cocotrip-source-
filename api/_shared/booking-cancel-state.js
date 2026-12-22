/**
 * 예약이 정말 취소됐는지 한 곳에서 정한다 (운영센터·예약 캘린더·배차 시간표 공용).
 *
 * bookings 에는 상태가 둘이다. status 는 결제·취소 서버가 쓰는 실제 상태,
 * adminStatus 는 운영자가 캘린더에서 바꾸는 표시다. 표시만 취소인 예약을 취소로 세면
 * 돈을 받은 예약이 배차에서 사라지고, 반대로 실제 취소된 예약이 옛 표시 때문에 되살아난다.
 *
 * @returns {'active' | 'cancelled' | 'check'} check = 캘린더에서는 취소, 실제 예약은 아직 살아 있음
 */
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);
const lower = (value) => String(value || '').trim().toLowerCase();

/** 운영자가 직접 넣은 예약. 결제 서버가 상태를 바꾸지 않으므로 캘린더 표시가 곧 실제 상태다. */
export function isOperatorEntered(raw = {}) {
  return lower(raw.createdBy) === 'admin' || lower(raw.paymentMethod) === 'admin-quick-book';
}

export function bookingCancelState(raw = {}) {
  if (CLOSED.has(lower(raw.status))) return 'cancelled';
  const shown = lower(raw.adminStatus);
  if (shown !== 'canceled' && shown !== 'cancelled') return 'active';
  return isOperatorEntered(raw) ? 'cancelled' : 'check';
}
