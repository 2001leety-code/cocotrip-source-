/**
 * 예약 손님 문의가 끝났는지. 해결된 것만 빼고 모두 끝나지 않은 문의로 본다.
 * 상태를 하나씩 고르면 빈 값, 대문자, 새로 생긴 상태의 문의가 조용히 사라진다.
 */
const normalized = (status) => String(status || '').trim().toLowerCase().replace(/[\s-]+/g, '_');

export const isCsTicketOpen = (status) => normalized(status) !== 'resolved';

/** @returns {'open' | 'in_progress' | 'resolved'} 문의 화면의 세 칸 */
export function csTicketColumn(status) {
  if (!isCsTicketOpen(status)) return 'resolved';
  return normalized(status) === 'in_progress' ? 'in_progress' : 'open';
}
