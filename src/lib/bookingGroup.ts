export type BookingGroup = 'next' | 'wait' | 'past' | 'off';

/** 모든 예약을 네 갈래로: 떠날 예약, 입금 대기, 지난 예약, 취소·환불. 모르는 상태는 날짜로 가르고 상태 글자를 그대로 보인다. */
export function bookingGroup(b: { status: string; date: string }, today: string): BookingGroup {
  const status = b.status.toLowerCase();
  if (['refunded', 'cancelled', 'canceled'].includes(status)) return 'off';
  if (status === 'awaiting_verification') return 'wait';
  return status !== 'completed' && b.date.slice(0, 10) >= today ? 'next' : 'past';
}
