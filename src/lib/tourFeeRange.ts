/** 입장료 글자. 주말·공휴일이 더 비싸면 두 값을 다 적는다: ₩43,000~48,000 */
export function formatFeeRange(krw: number, maxKrw?: number): string {
  const base = `₩${krw.toLocaleString('en-US')}`;
  return maxKrw && maxKrw > krw ? `${base}~${maxKrw.toLocaleString('en-US')}` : base;
}
