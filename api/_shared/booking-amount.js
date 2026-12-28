/**
 * 예약에 적힌 달러 금액. 모르는 것을 0 으로 바꾸지 않는다 (2026-12-28). 관리 화면(src/)과 서버가 같이 쓴다.
 *
 * 전에는 화면마다 `amountUSD || 0` 으로 읽어, 원화만 적힌 계좌이체 예약과 달력에서 손으로 넣은 예약이 "$0.00" 으로 보이고
 * 매출과 평균에 0원짜리 예약으로 섞였다. 이제 모르는 예약은 합계에서 빼고 몇 건을 뺐는지 센다.
 */

/**
 * @param {Record<string, any>|null|undefined} booking
 * @returns {number|null} null = 모른다. 적힌 0(무료 쿠폰)은 0.
 */
export function recordedUSD(booking) {
  const raw = booking ? booking.amountUSD : null;
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const usd = parseFloat(String(raw));
  if (!Number.isFinite(usd)) return null;
  // 달력에서 손으로 넣는 예약에는 금액 칸이 없어 늘 0 이 저장된다(src/pages/AdminCalendar.tsx). 받은 돈이 0원이라는 뜻이 아니다.
  if (usd === 0 && booking.createdBy === 'admin') return null;
  return usd;
}

/**
 * 매출 칸 하나에 예약을 더한다. 모르는 금액은 더하지 않고 unknown 에 센다(없으면 칸도 만들지 않는다).
 * @param {{ usd: number, count: number, unknown?: number }} bucket
 * @param {Record<string, any>} booking
 */
export function addBooking(bucket, booking) {
  const usd = recordedUSD(booking);
  bucket.count += 1;
  if (usd === null) bucket.unknown = (bucket.unknown || 0) + 1;
  else bucket.usd += usd;
}

/**
 * 예약은 있는데 금액을 아는 것이 하나도 없는 칸. 합계가 0 이어도 0원이라고 하지 않는다.
 * @param {{ count: number, unknown?: number }} bucket
 * @returns {boolean}
 */
export function allUnknown(bucket) {
  return Boolean(bucket.unknown && bucket.unknown >= bucket.count);
}
