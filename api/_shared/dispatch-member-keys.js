/** 배차 바로가기의 이름들. driver-offer.js 와 dispatch-members.js 가 서로를 부르지 않게 따로 둔다. */
import { createHash } from 'node:crypto';

export const DISPATCH_APP_FLAG = 'dispatch_app_enabled';
/** 초대한 사장님이 배차를 올리는 화면. 위 스위치와 둘 다 켜져야 열린다. */
export const PARTNER_FLAG = 'partner_dispatch_enabled';
export const DISPATCH_MEMBERS = 'dispatch_members';
/**
 * 처음 들어온 분께 보이는 개인정보 글의 판. 글을 바꾸면 여기와 화면(src/pages/driver/Consent.tsx)의 값을 함께 올린다 — 모두 다시 확인받는다.
 * partner 글에는 driver 글의 내용이 다 들어 있다.
 */
export const CONSENT_TEXT = { driver: 'driver-20261225', partner: 'partner-20261225' };
/** member = dispatch_members 문서의 내용. 지금 보일 글에 동의했는지. 판이 바뀌었으면 화면을 여는 때에 다시 받고, 그때까지는 앞서 받은 알림의 주소로도 열리지 않는다. */
export const agreedTo = (member, kind) => !!member.uid && [CONSENT_TEXT[kind], CONSENT_TEXT.partner].includes(member.agreedText);

/**
 * 이 브라우저가 그 기사님으로 로그인했다는 표시 (2026-12-25). 알림의 주소만 받은 다른 사람이 열지 못하게, 임시 열쇠는 이 쿠키와 함께일 때만 통한다.
 * 쿠키는 화면의 코드가 읽지 못한다(HttpOnly). 서버에는 해시만 명단 문서의 sessions 에 있어, 초대를 지우면 함께 사라진다.
 */
const SESSION_COOKIE = 'cc_dispatch';
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** 쓸 때마다 늘리는 기한을 10분에 한 번만 적는다. 적지 않은 방문보다 먼저 끝나지 않게 그만큼 더 둔다 */
export const VISIT_GAP_MS = 10 * 60_000;
export const sessionCookie = (value) => `${SESSION_COOKIE}=${value}; Path=/api; Max-Age=${value ? (SESSION_MS + VISIT_GAP_MS) / 1000 : 0}; HttpOnly; Secure; SameSite=Strict`;
export function sessionOf(req) {
  const match = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([\\w-]{43})(?:;|$)`).exec(String((req.headers && req.headers.cookie) || ''));
  return match ? match[1] : '';
}
export const sessionHash = (session) => createHash('sha256').update(session).digest('hex');
/** member = dispatch_members 문서의 내용. 이 브라우저의 로그인이 얼마나 더 통하는지(ms). 0 이면 이 분의 로그인이 아니다. */
export function sessionLeftMs(member, session, nowMs) {
  if (!session) return 0;
  const hash = sessionHash(session);
  const mine = (member.sessions || []).find((one) => one.hash === hash);
  return mine ? Math.max(0, mine.untilMs - nowMs) : 0;
}
