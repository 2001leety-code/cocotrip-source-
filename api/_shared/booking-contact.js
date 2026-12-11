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

/**
 * 예약 → 바우처·알림에 찍을 손님 이름 하나 (2026-12-11 운영자 결정 d — 한 곳에서만 고른다).
 *   폼(여권) 이름 bookerName → 예전 customerName → PayPal payerName. 글자가 아니거나 비면 다음으로, 다 없으면 ''.
 *   쓰는 곳: booking-processor(새 예약 PDF·메일·시트·알림·지갑) · booking-change-emails(날짜 변경 PDF) ·
 *   voucher.js(바우처 다시 받기) · _crons/dispatch-reminder(배차 미입력 알림) ·
 *   telegram-webhook-admin(어드민 봇 오늘 예약·검색·상세·다가오는 운행·미배정 운행·이슈 자동 채움).
 */
export function bookingGuestName(b) {
  const d = b || {};
  for (const v of [d.bookerName, d.customerName, d.payerName]) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}
