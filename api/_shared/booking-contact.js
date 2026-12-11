// 2026-12-11 예약자(폼) 이름·이메일 정리 — 믿을 수 없는 입력 경계 한 곳(capture 본문 → 예약 문서·메일·시트·텔레그램).
//   이름: 문자열만 · NFC · 줄바꿈·제어문자(Cc·Zl·Zp) → 공백 · 보이지 않는 서식 글자(Cf: zero-width·bidi·BOM) 제거
//         · `<` `>` `&` 제거(텔레그램 HTML 알림은 이 값을 그대로 넣는다) · 공백 한 칸 · 앞뒤 공백 제거 · 맨 앞 `= + - @` 제거(구글 시트 USER_ENTERED
//         수식 주입) · 칸마다 60글자.
//   이메일: 문자열만 · 앞뒤 공백 제거·소문자 · 254자 이하 · user@host.tld 꼴(공백·<>&·따옴표·쉼표 없음) · 맨 앞 = + - 아님
//         (시트 수식). 아니면 ''
//         → 받는 곳에서 PayPal 주소로 되돌린다.

const NAME_MAX = 60;
const EMAIL_MAX = 254;
const EMAIL_RE = /^[^\s@<>&"',;=+-][^\s@<>&"',;]*@[^\s@<>&"',;]+\.[^\s@<>&"',;]+$/;

export function cleanContactName(value) {
  if (typeof value !== 'string') return '';
  const s = value.normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\p{Cf}<>&]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[=+\-@\s]+/, '');
  // Code points, not UTF-16 units: a cut never leaves half an emoji.
  return Array.from(s).slice(0, NAME_MAX).join('').trim();
}

export function cleanContactEmail(value) {
  if (typeof value !== 'string') return '';
  const s = value.trim().toLowerCase();
  return s.length <= EMAIL_MAX && EMAIL_RE.test(s) ? s : '';
}

/** "성 이름" — same order as the charter form (Step5DateOptions), empty unless both parts exist. */
export function joinContactName(lastName, firstName) {
  return lastName && firstName ? `${lastName} ${firstName}` : '';
}
