/**
 * 예약 접근 검사 (2026-10-23, 후속 ②a) — 회원(Firebase ID 토큰 + 소유자 이메일) 또는 게스트(예약 관리 토큰).
 *
 * 규칙:
 *   - Authorization 헤더가 있으면(잘못돼도) 회원 경로만 탄다 — 게스트로 전환하지 않는다.
 *   - 헤더가 없고 body.manageToken 이 있으면 게스트 경로: 서명·형식·만료(+oid) 를 **문서 조회 전에** 확인하고,
 *     조회 뒤 게스트 관리 대상 여부·버전·환경(토큰=예약=배포 런타임)·배포를 대조한다.
 *   - 인증되지 않은 모든 실패는 같은 응답(401 AUTH_REQUIRED, 같은 메시지) — 예약 존재·종류를 드러내지 않는다.
 *   - 인증 성공 뒤 비즈니스 거부(상태·cart·정책)는 호출자가 409/403 으로 답한다.
 */
import { verifyUserToken } from './user-auth.js';
import { verifyBookingManageToken } from './booking-manage-token.js';
import { resolveIsSandbox } from './paypal.js';

export const AUTH_REQUIRED_MESSAGE = 'Authentication required';
const AUTH_REQUIRED = Object.freeze({ ok: false, status: 401, code: 'AUTH_REQUIRED', error: AUTH_REQUIRED_MESSAGE });

/**
 * 게스트 관리 대상 = 회원 아님(uid·userEmail 없음) + 결제자 이메일 있음 + 장바구니 자식 아님.
 * 수동 예약은 userEmail=customerEmail 로, 회원 장바구니 자식은 parentOrderID 로 제외된다.
 * 발급(확인 메일)·접근·취소 선점 재확인·조회 네 곳이 이 함수 하나를 쓴다.
 */
export function isGuestManagedBooking(b) {
  const d = b || {};
  return !d.uid && !d.userEmail && Boolean(d.payerEmail) && !d.parentOrderID;
}

const normEmail = (v) => String(v || '').trim().toLowerCase();

/**
 * 이 로그인 계정의 예약인가 — 목록·취소·변경·바우처가 이 함수 하나를 쓴다 (2026-12-23).
 *   1) 예약에 회원 번호(uid)가 있으면 그 번호의 회원만. 장바구니 자식은 취소·변경이 따로 막는다(409).
 *      메일이 같아도 번호가 다르면 아니다 — 결제 칸에 적은 메일(AI 플랜)은 로그인이 증명한 메일이 아니다.
 *   2) 번호가 없는 예약(로그인 없이 결제, 번호를 저장하기 전, 운영자가 넣은 예약)은 로그인 토큰이 **확인한** 메일이
 *      예약의 주인 메일(bookingOwnerEmail)과 같을 때만.
 * 다시 가입해 번호가 바뀐 손님은 자동으로 열지 않는다 — 사람이 확인한다(운영 결정 2026-12-23).
 * @param {object} b 예약 문서
 * @param {{email?: string, uid?: string, emailVerified?: boolean}} account verifyUserToken 결과(또는 member actor)
 */
export function isMemberBooking(b, { email, uid, emailVerified } = {}) {
  const d = b || {};
  if (d.uid) return d.uid === uid;
  if (emailVerified !== true || !normEmail(email)) return false;
  return normEmail(bookingOwnerEmail(d)) === normEmail(email); // 대소문자·앞뒤 빈칸은 같은 메일이다
}

/**
 * 회원 번호가 없는 예약의 주인 메일(저장된 글자 그대로). 로그인하고 결제했으면 계정 메일(userEmail).
 * 로그인 없이 결제했으면 결제자 메일(payerEmail) — 단, 예약에 다른 메일이 하나라도 적혀 있으면 누가 예약자인지 기록으로 가를 수 없으므로
 * 어느 계정에도 자동으로 열지 않는다('').
 *  - 결제자에게 열면 예약자의 픽업 주소·항공편이 보인다.
 *  - 예약자에게 열면 손으로 적은(잘못 적었을 수 있는) 메일로 취소가 된다 — 운영자 결정 a(2026-12-11): 관리 링크는 PayPal 메일로만.
 *  이런 예약은 전처럼 메일로 간 관리 링크나 문의로 다룬다.
 * 예약 문서에 메일을 쓰는 곳: capturePaypalOrder(userEmail·payerEmail·bookerEmail), booking-confirm(userEmail), cart-capture(자식, 회원 번호 있음).
 * customerEmail 은 예약 문서에 쓰인 적이 없다 — 혹시 있으면 "다른 메일"로만 본다.
 */
function bookingOwnerEmail(d) {
  if (normEmail(d.userEmail)) return d.userEmail;
  if (!isGuestManagedBooking(d)) return '';
  const others = [d.bookerEmail, d.customerEmail].map(normEmail).filter(Boolean);
  return others.every((e) => e === normEmail(d.payerEmail)) ? d.payerEmail : '';
}

/**
 * 로그인 계정이 게스트 예약을 바꿀 때 예약에 함께 쓰는 값 — 그 전에 메일로 나간 관리 링크를 모두 끊는다(버전 +1).
 * 회원 예약에는 링크가 없으므로 빈 값.
 */
export function retireGuestLinks(booking, deleteValue) {
  if (!isGuestManagedBooking(booking)) return {};
  return { manageTokenVersion: (Number(booking.manageTokenVersion) || 0) + 1, manageLinkPending: deleteValue };
}

/**
 * 메일로 예약을 찾을 때 쓸 글자들. 예약에는 PayPal·예전 입력이 준 대소문자·빈칸이 그대로 남아 있고 Firestore 는 글자가 똑같아야 찾는다.
 * ponytail: 흔한 꼴(소문자·대문자·첫 글자 대문자)과 앞뒤 빈칸의 조합만, 전체를 훑지 않는다(Firestore 'in' 은 30개까지).
 * 그 밖의 섞인 꼴(JohnSmith@…)은 결제자 메일에만 있다(계정 메일은 늘 소문자로 저장) → emailPrefixes 로 찾는다.
 */
export function emailLookupForms(email) {
  const e = normEmail(email);
  const [local, domain] = [e.slice(0, e.lastIndexOf('@')), e.slice(e.lastIndexOf('@'))];
  const title = local.replace(/(^|[._-])([a-z])/g, (m, sep, c) => sep + c.toUpperCase());
  const first = local.charAt(0).toUpperCase() + local.slice(1);
  const domainCap = `@${domain.charAt(1).toUpperCase()}${domain.slice(2)}`;
  const forms = [e, first + domain, first + domainCap, title + domain, title + domainCap, local.toUpperCase() + domain, e.toUpperCase()];
  return [...new Set(forms.flatMap((f) => [f, `${f} `, ` ${f}`, ` ${f} `]))];
}

/**
 * 대문자가 어디에 있든 찾도록, 메일 앞 세 글자의 대소문자 조합(8개까지). 부르는 쪽이 이 글자로 시작하는 메일만 읽고 isMemberBooking 으로 거른다.
 * ponytail: 한 조합에 100건까지만 읽는다. 같은 세 글자로 시작하는 결제자가 그보다 많아지면 소문자 칸을 따로 저장해 찾는다.
 */
export function emailPrefixes(email) {
  return [...normEmail(email).slice(0, 3)].reduce(
    (all, c) => all.flatMap((p) => [...new Set([c, c.toUpperCase()])].map((x) => p + x)), [''],
  ).filter(Boolean);
}

export function currentDeployment() {
  return process.env.VERCEL_ENV || 'development';
}

function runtimeEnv() {
  return resolveIsSandbox() ? 'sandbox' : 'live';
}

function bookingEnv(b) {
  return (b || {}).paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
}

/**
 * 게스트 토큰의 서명·형식·만료 검사(문서 조회 전 단계). orderID 를 넘기면 oid 일치도 본다.
 * @returns {{ok: true, payload: object} | typeof AUTH_REQUIRED}
 */
export function verifyGuestManageToken(manageToken, { orderID } = {}) {
  if (typeof manageToken !== 'string' || !manageToken) return AUTH_REQUIRED;
  const verified = verifyBookingManageToken(manageToken, orderID === undefined ? {} : { orderID });
  return verified.ok ? verified : AUTH_REQUIRED;
}

/**
 * 문서 조회 뒤 게스트 토큰 ↔ 예약 대조. 실패는 전부 동일 401.
 * @returns {{ok: true} | typeof AUTH_REQUIRED}
 */
export function matchGuestBooking(booking, payload) {
  if (!booking || !isGuestManagedBooking(booking)) return AUTH_REQUIRED;
  if (payload.ver !== (Number(booking.manageTokenVersion) || 0)) return AUTH_REQUIRED;
  if (!matchGuestEnvironment(booking, payload)) return AUTH_REQUIRED;
  return { ok: true };
}

/**
 * 환경 삼자 일치(토큰 = 예약 결제 환경 = 이 배포의 PayPal 환경) + 발급 배포 일치.
 * matchGuestBooking 과 날짜 변경 토큰 복구(modifyBooking)가 같은 기준을 쓴다.
 */
export function matchGuestEnvironment(booking, payload) {
  if (!booking || !payload) return false;
  if (payload.env !== bookingEnv(booking) || payload.env !== runtimeEnv()) return false;
  return payload.dep === currentDeployment();
}

/**
 * @param {{ req: object, body: object, bookingID: string, loadBooking: () => Promise<object|null> }} args
 * @returns {Promise<
 *   {ok: true, actor: {type: 'member', email: string, uid: string, emailVerified: boolean} | {type: 'guest', email: string, tokenVersion: number}, booking: object}
 *   | {ok: false, status: number, code: string, error: string}>}
 */
export async function resolveBookingAccess({ req, body, bookingID, loadBooking }) {
  const header = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  if (String(header).trim()) {
    const auth = await verifyUserToken(req);
    if (!auth.ok) return AUTH_REQUIRED;
    const booking = await loadBooking();
    if (!booking) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Booking not found' };
    if (!isMemberBooking(booking, auth)) {
      return { ok: false, status: 403, code: 'FORBIDDEN', error: 'Not your booking' };
    }
    return { ok: true, actor: { type: 'member', email: auth.email, uid: auth.uid, emailVerified: auth.emailVerified === true }, booking };
  }

  const manageToken = body && body.manageToken;
  if (typeof manageToken === 'string' && manageToken) {
    const token = verifyGuestManageToken(manageToken, { orderID: bookingID });
    if (!token.ok) return token;
    const booking = await loadBooking();
    const match = matchGuestBooking(booking, token.payload);
    if (!match.ok) return match;
    return {
      ok: true,
      actor: { type: 'guest', email: booking.payerEmail || '', tokenVersion: token.payload.ver },
      booking,
    };
  }

  return AUTH_REQUIRED;
}
