// 숙소 소개 코드(?stay=) — 제휴 숙소 QR 카드의 코드를 결제 요청까지 들고 간다.
// 🔴 메모리에만 둔다: 쿠키·localStorage·sessionStorage 에 쓰지 않는다(운영자 12/9 결정 6, EU 기기 저장 규칙).
//    새로고침하면 사라진다(알려진 한계). 쿠키 동의와 무관한 계약 정보라 consent·analytics 를 import 하지 않는다.
// 🔴 값 규칙은 서버 api/_shared/stay-code.js 와 같다. 한쪽만 고치지 말 것.

let memoryStayCode: string | null = null;

export function sanitizeStayCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(v)) return null;
  if (v.replace(/[^0-9]/g, '').length > 6) return null;
  return v;
}

/** 주소의 ?stay= 를 읽어 올바른 값이면 기억한다. 틀린 값·빈 값은 이미 기억한 값을 지우지 않는다. */
export function captureStayCodeFromUrl(search: string = typeof window !== 'undefined' ? window.location.search : ''): void {
  try {
    const code = sanitizeStayCode(new URLSearchParams(search).get('stay'));
    if (code) memoryStayCode = code;
  } catch { /* 이상한 주소는 무시 — 결제 길을 막지 않는다 */ }
}

export function getStayCode(): string | null {
  return memoryStayCode;
}
