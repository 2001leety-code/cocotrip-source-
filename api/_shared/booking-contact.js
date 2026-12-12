// 2026-12-11 예약자(폼) 이름·이메일 정리 — 믿을 수 없는 입력 경계 한 곳(capture 본문 → 예약 문서·메일·시트·텔레그램).
//   이름: 문자열만 · NFC · 줄바꿈·제어문자(Cc·Zl·Zp) → 공백 · 보이지 않는 서식 글자(Cf: zero-width·bidi·BOM) 제거
//         · 이름 글자만 남김(모든 문자 체계의 글자·결합 부호·공백·하이픈·아포스트로피·가운뎃점). 숫자·점·`:` `/`·괄호·큰따옴표·이모지·
//         `< > &`(텔레그램 HTML 알림은 이 값을 그대로 넣는다)·`= + @`(구글 시트 USER_ENTERED 수식 주입)는 빠진다
//         · 공백 한 칸 · 앞뒤 공백 제거 · 맨 앞 `-` `'` 제거 · 칸마다 60글자.
//         (2026-12-12 Fable 검토 꼭 1: 이름 칸에 링크·전화번호 같은 글을 넣어 회사 메일·알림에 싣는 길을 좁힌다.)
//   이메일: 문자열만 · 앞뒤 공백 제거·소문자 · 254자 이하(@ 앞 64자 이하) · 메일 서버가 받는 꼴만 · 맨 앞 = + - 아님(시트 수식).
//         @ 앞 = 점으로 이은 글자 묶음(점으로 시작·끝·두 번 연속 없음), @ 뒤 = 점으로 이은 영문·숫자·`-` 라벨(라벨 앞뒤 `-` 없음)
//         + 2글자 이상 영문(또는 xn--) TLD. 공백·<>&·따옴표·쉼표·세미콜론 없음. 아니면 ''
//         → 받는 곳에서 PayPal 주소로 되돌린다.
//         (2026-12-12 Fable 검토 꼭 2: 옛 꼴 검사는 john..doe@gmail.com · john.@gmail.com · john@gmail..com 을 통과시켰다.
//          Gmail 은 이런 주소를 553 5.1.3 으로 거절 → 같은 폼 주소로만 다시 보내 손님이 확인 메일을 한 통도 못 받았다.)

const NAME_MAX = 60;
const EMAIL_MAX = 254;
const EMAIL_LOCAL_MAX = 64;
// local: dot-atom without & ' " (first char not = + -) · domain: LDH labels + alphabetic or xn-- TLD. Input is lowercased first.
const EMAIL_RE = /^(?![=+-])[a-z0-9!#$%*/?^_`{|}~=+-]+(?:\.[a-z0-9!#$%*/?^_`{|}~=+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function cleanContactName(value) {
  if (typeof value !== 'string') return '';
  const s = value.normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    // 2026-12-12 (Fable 다시 보기 E): 줄표 종류(– — 등)는 '-', 그 밖에 빼는 글자 자리는 빈칸 — KIM/MINHO → KIM MINHO, J.R.Smith → J R Smith.
    .replace(/\p{Pd}/gu, '-')
    .replace(/[^\p{L}\p{M}\s'\u2019\u00b7\u30fb-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-'\u2019\s]+/, '');
  // Code points, not UTF-16 units: a cut never leaves half an emoji.
  return Array.from(s).slice(0, NAME_MAX).join('').trim();
}

export function cleanContactEmail(value) {
  if (typeof value !== 'string') return '';
  const s = value.trim().toLowerCase();
  return s.length <= EMAIL_MAX && s.indexOf('@') <= EMAIL_LOCAL_MAX && EMAIL_RE.test(s) ? s : '';
}

// 2026-12-12 (운영자 결정 C "링크·길이 막기"): 픽업 칸 자유 글 — 회사 메일·바우처 PDF·알림·시트에 그대로 찍히는 칸.
//   먼저 2000자로 자름(아래 링크 정규식은 영문·숫자가 길게 이어진 글에서 길이의 제곱으로 느려진다 — Fable 검토 꼭 1) ·
//   줄바꿈·제어 글자 → 빈칸 · 보이지 않는 글자·홀로 든 이모지 반쪽(서로게이트) 지움(링크 지우기보다 먼저 — 숨은 글자로
//   http 를 가르는 것을 막는다) ·
//   그다음 NFKC(전각 ｈｔｔｐ：／／ 를 보통 글자로. 숨은 글자를 지운 뒤라야 두 번 돌려도 같다 — NFKC 는 제어·숨은 글자를
//   새로 만들지 않는다, 전체 글자표로 확인) · 링크(무엇://… · http:/https: · www. 로 시작하는 덩어리) → 빈칸(빈 글로
//   바꾸면 양옆이 붙어 새 링크가 된다) · < > → 빈칸 · 빈칸 한 칸 · 맨 앞 = + - @ 지움(시트 수식) · 200글자(코드 포인트).
//   `&` 는 남긴다(호텔 이름). 같은 입력엔 늘 같은 결과, 두 번 돌려도 같다(재시도·다시 처리가 달라지지 않는다).
const PICKUP_MAX = 200;
// 결과는 어차피 200자 — 긴 링크 뒤에 호텔 이름을 적은 글까지 넉넉히 보고, 그 너머는 안 본다.
const PICKUP_SCAN_MAX = 2000;
// http(s): 를 먼저 지운다 — 한 번에 지우면 "무엇://" 꼴이 앞에 붙은 낱말까지 먹는다("Hotelhttps://…" → Hotel 도 사라짐).
const PICKUP_HTTP_RE = /https?:\S*/giu;
const PICKUP_LINK_RE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/giu;

// 앞에서 n 코드 단위만 — 자른 자리에 홀로 남은 이모지 앞 반쪽(서로게이트)은 뺀다.
const cutScan = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');

export function cleanPickupText(value) {
  if (typeof value !== 'string') return '';
  const flat = cutScan(value, PICKUP_SCAN_MAX)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\p{Cf}\p{Cs}]/gu, '') // u 깃발: 짝이 맞는 이모지는 한 글자라 안 걸리고 홀로 든 반쪽만 걸린다
    .normalize('NFKC');
  const s = cutScan(flat, PICKUP_SCAN_MAX * 2) // NFKC 가 글을 늘린다(링크 글자로는 4배까지 — Ⅷ → VIII, 다른 글자는 더) → 한 번 더 자름
    .replace(PICKUP_HTTP_RE, ' ')
    .replace(PICKUP_LINK_RE, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[=+\-@\s]+/, '');
  return Array.from(s).slice(0, PICKUP_MAX).join('').trim();
}

/** 2026-12-12 (운영자 결정 4): 다듬고 나니 빈 칸의 이름(운영자 알림용) — 손님 글은 돌려주지 않는다. */
export function emptiedPlaceNames(pickupLocation, dropoffLocation) {
  return [['픽업', pickupLocation], ['도착지', dropoffLocation]]
    .filter(([, raw]) => typeof raw === 'string' && raw.trim() !== '' && cleanPickupText(raw) === '')
    .map(([name]) => name);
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
