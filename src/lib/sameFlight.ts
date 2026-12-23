// 손님이 적은 두 편명이 같은 비행기인가. 띄어쓰기·하이픈·대소문자는 보지 않는다(KE 085 = KE-085 = ke085).
const compact = (flight?: string) => (flight || '').toUpperCase().replace(/[\s-]+/g, '');

export function sameFlight(a?: string, b?: string): boolean {
  return compact(a) === compact(b);
}
