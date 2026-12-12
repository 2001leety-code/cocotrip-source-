// 숙소 소개 코드(?stay=) — 제휴 숙소 QR 카드에 적힌 짧은 코드. 예약 문서에 계약 정보로만 남긴다(운영자 12/9 결정 A).
// 규칙: 앞뒤 공백 제거 + 소문자 → ^[a-z][a-z0-9-]{2,31}$ + 숫자 합계 6개까지(전화번호·이메일·주소가 끼어들 틈을 막는다).
// 어기면 null. 어떤 값에도 오류를 던지지 않는다(결제 길을 막으면 안 됨).
// 🔴 화면 쪽 src/lib/stayCode.ts 와 같은 규칙. 한쪽만 고치지 말 것(tests/unit/stay-code-sanitize.test.ts 가 둘을 대조).
export function sanitizeStayCode(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(v)) return null;
  if (v.replace(/[^0-9]/g, '').length > 6) return null;
  return v;
}
