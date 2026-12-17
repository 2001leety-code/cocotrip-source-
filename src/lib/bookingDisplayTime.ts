// 서버가 검증한 표시용 픽업 시각을 그대로 쓴다. 빈 문자열 = 시각 없는 상품(기본 시각 부활 금지).
// 표시 시각이 아예 없을 때(과거 응답)만 예전 tourTime 을 KST 없이 쓴다.
export function bookingDisplayTime(displayPickupTime?: string, legacyTourTime?: string): string {
  if (typeof displayPickupTime === 'string') return displayPickupTime ? `${displayPickupTime} KST` : '';
  return legacyTourTime || '';
}
