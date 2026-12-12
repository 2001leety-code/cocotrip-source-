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

/**
 * 주소의 ?stay= 를 읽어 올바른 값이면 기억한다. 틀린 값·빈 값은 이미 기억한 값을 지우지 않는다.
 * 🔴 주소창에서 읽었으면 그 즉시 stay 만 지운다(틀린 값도). 쿠키 "수락" 뒤 PostHog 는 첫 주소(href 통째)를 기기에 적고,
 *    Sentry 도 화면 주소를 싣는다 — 주소에 남아 있으면 "기기에 저장 안 함"(처리방침 #1555)이 거짓이 된다(2026-12-12 검토 꼭 고칠 것).
 *    다른 쿼리(utm 등)·해시·history.state 는 그대로 둔다. search 를 손으로 넘기면 주소는 건드리지 않는다.
 */
export function captureStayCodeFromUrl(search?: string): void {
  const fromAddressBar = search === undefined && typeof window !== 'undefined';
  const raw = fromAddressBar ? window.location.search : (search || '');
  try {
    const params = new URLSearchParams(raw);
    if (!params.has('stay')) return;
    const code = sanitizeStayCode(params.get('stay'));
    if (code) memoryStayCode = code;
    if (fromAddressBar) {
      const kept = raw.replace(/^\?/, '').split('&').filter((pair) => {
        if (!pair) return false;
        try { return decodeURIComponent(pair.split('=')[0].replace(/\+/g, ' ')) !== 'stay'; } catch { return true; }
      });
      const { pathname, hash } = window.location;
      window.history.replaceState(window.history.state, '', pathname + (kept.length ? `?${kept.join('&')}` : '') + hash);
    }
  } catch { /* 이상한 주소는 무시 — 결제 길을 막지 않는다 */ }
}

export function getStayCode(): string | null {
  return memoryStayCode;
}
