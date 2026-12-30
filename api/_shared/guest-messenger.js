/**
 * 예약한 손님의 메신저 (운영자 2026-12-29 "앱에다가 그냥 메신저 만들까"). 예약 하나 = 대화 하나.
 *
 * 새 창고를 만들지 않는다. 사이트 채팅과 같은 chat_sessions 에 적어서 컨트롤의 웹 채팅, 텔레그램 답장, 폰 알림, 답 늦음 알림, 보관 기한 지우기가 그대로 붙는다.
 * 대화 번호(chatIdFor)는 예약 번호에서 만든 값이라 한 예약에 둘이 생기지 않는다. 이 번호를 알아도 열 수 없다: 여는 증명은 openChat 하나가 본다.
 *
 * 여는 증명 (하나라도 맞으면 연다. 모두 틀리면 같은 401)
 *   - 로그인한 회원의 예약 (isMemberBooking, 내 예약 목록과 같은 규칙)
 *   - 결제한 메일로 간 예약 관리 링크 (matchGuestBooking). 이때 대화 전용 쿠키를 준다
 *   - 대화 전용 토큰(pur 'chat'): 그 쿠키, 또는 답장 알림 메일의 링크. 이 토큰으로는 취소도 날짜 변경도 못 한다
 *   일행에게 넘기는 보기 링크(/booking/view, pur 'view')로는 열리지 않는다.
 *   대화 토큰은 manageTokenVersion 을 보지 않는다: 날짜를 바꾸거나 취소한 뒤에도 그 일로 이야기를 이어야 한다.
 *   대화 쿠키는 그것을 받은 로그인에만 맞는다(whoIs): 같은 브라우저에서 다른 회원으로 로그인하면 앞 손님의 대화가 열리지 않는다.
 * 닫히는 때: 여행 마지막 날 + 7일 (보기 링크와 같다). 담당자를 기다리거나 담당자가 답한 대화는 그때부터 7일 더 열려 있다: 늦은 답장도 손님이 읽고 이어 쓴다.
 *   대화는 여행이 끝나고 한 달 뒤에 지운다(keepFromMs, privacy-retention-sweep.js).
 *
 * 스위치 둘
 *   guest_messenger_enabled  메신저 전체. 운영에서는 MESSENGER_OPEN_DATE 도 지나야 열린다(처리방침이 이 대화를 말하는 날)
 *   chat_ai_rest_enabled     사람이 답한 뒤 AI 쉬기를 첫 화면 채팅에도. 메신저 대화는 늘 쉰다
 */
import { createHash } from 'node:crypto';
import { createSignedToken, verifySignedToken } from './hmac-sign.js';
import { currentDeployment, isGuestManagedBooking, isMemberBooking, matchGuestBooking, matchGuestEnvironment, verifyGuestManageToken } from './booking-access.js';
import { viewClosesAtMs, VIEW_DAYS_AFTER_TOUR } from './booking-view-link.js';
import { isNoRideBooking } from './booking-details.js';
import { bookingGuestName } from './booking-contact.js';
import { customerServiceLabel } from './customer-labels.js';
import { readCookie } from './chat-session-auth.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { verifyUserToken } from './user-auth.js';

export const MESSENGER_FLAG = 'guest_messenger_enabled';
export const AI_REST_FLAG = 'chat_ai_rest_enabled';
/** 처리방침이 이 대화를 말하기 시작하는 날(한국). '' = 아직 없음: 운영에서는 스위치를 켜도 열리지 않는다. */
export const MESSENGER_OPEN_DATE = '';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STAY_MS = VIEW_DAYS_AFTER_TOUR * DAY;
/** 사람이 답한 뒤 AI 가 쉬는 동안. 인스타그램 자동 답장과 같다. */
export const AI_REST_MS = DAY;
const SIGN_OPTS = { secretEnv: 'BOOKING_MANAGE_SIGNING_SECRET', label: 'booking chat signing' };
const TOKEN_RE = /^[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{20,200}$/;
const CHAT_ID_RE = /^sess_b[A-Za-z0-9_-]{43}$/;
const DENIED = Object.freeze({ ok: false, status: 401, code: 'AUTH_REQUIRED' });

const sha = value => createHash('sha256').update(value);
export const chatIdFor = bookingID => `sess_b${sha(`booking-chat:${bookingID}`).digest('base64url')}`;
/** 첫 화면 채팅의 번호는 글자 수가 달라(sess_ + 32) 겹치지 않는다. */
export const isBookingChat = sessionId => CHAT_ID_RE.test(String(sessionId || ''));

export async function messengerOpen(db, nowMs = Date.now()) {
  const dated = process.env.VERCEL_ENV !== 'production'
    || (MESSENGER_OPEN_DATE !== '' && nowMs >= Date.parse(`${MESSENGER_OPEN_DATE}T00:00:00+09:00`));
  return dated && getFailClosedRuntimeFlag(db, MESSENGER_FLAG);
}

/** 이 예약으로 이야기할 수 있는가. 차가 없는 상품, 날짜를 모르는 예약, 끝난 지 7일이 지난 예약은 아니다. */
export function chatClosesAtMs(booking) {
  return !booking || isNoRideBooking(booking) ? null : viewClosesAtMs(booking);
}
/** 지금 이 대화가 닫히는 때. talk = 대화 문서: 담당자를 부른 때와 담당자가 답한 때부터 7일은 열려 있다. */
const closesAtMs = (booking, talk) => { const closes = chatClosesAtMs(booking);
  return closes === null ? null : Math.max(closes, Math.max(talk?.staffReplyAtMs || 0, talk?.staffNeededAtMs || 0) + STAY_MS); };
/** 여행 마지막 날의 끝. 대화를 지울 날은 여기서부터 센다. */
export const tripEndMs = (booking) => { const closes = chatClosesAtMs(booking); return closes === null ? null : closes - VIEW_DAYS_AFTER_TOUR * DAY; };
export const canChat = (booking, nowMs = Date.now(), talk = null) => { const closes = closesAtMs(booking, talk); return closes !== null && closes > nowMs; };
/** 토큰과 쿠키가 끝나는 때. 대화가 열려 있는지는 openChat 이 그때의 대화로 정하므로 여기는 바깥 울타리다. */
const proofEndsAtMs = (booking, nowMs) => Math.max(chatClosesAtMs(booking), nowMs) + STAY_MS;

// ── 대화 전용 토큰과 쿠키 ──
/** 이 로그인의 표시. 로그인하지 않았으면 ''. 회원 번호 자체는 쿠키에 적지 않는다. */
const whoIs = account => (account?.ok ? sha(`chat-who:${account.uid}`).digest('base64url').slice(0, 22) : '');
export function createChatToken({ bookingID, booking, nowMs = Date.now(), who = '' }) {
  return createSignedToken({ v: 1, pur: 'chat', oid: bookingID, env: booking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live',
    dep: currentDeployment(), who, iat: nowMs, exp: proofEndsAtMs(booking, nowMs) }, SIGN_OPTS);
}
function readChatToken(token, nowMs) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const verified = verifySignedToken(token, SIGN_OPTS);
  const p = verified.ok ? verified.payload : null;
  if (!p || p.v !== 1 || p.pur !== 'chat' || typeof p.oid !== 'string' || !p.oid || p.oid.includes('/')) return null;
  return Number.isFinite(p.iat) && p.iat <= nowMs + 60_000 && Number.isFinite(p.exp) && p.exp > nowMs ? p : null;
}
/** 대화마다 쿠키 하나: 예약이 둘인 손님의 링크 둘이 서로 덮지 않는다. */
const cookieName = chatId => `ct_bchat_${chatId.slice(6, 22)}`;
function chatCookie(name, token, maxAge) {
  const secure = process.env.VERCEL || process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${name}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function forgetGuestChats(req, res) {
  const raw = String(req.headers?.cookie || req.headers?.Cookie || '');
  if (raw.length > 65536) return false;
  const expired = [];
  const now = Date.now();
  let checked = 0;
  for (const item of raw.split(';')) {
    const eq = item.indexOf('=');
    const name = item.slice(0, eq).trim();
    if (eq < 0 || !/^ct_bchat_[\w.-]{1,64}$/.test(name)) continue;
    if (++checked > 256) return false;
    let token = '';
    try { token = decodeURIComponent(item.slice(eq + 1).trim()); } catch { /* unreadable */ }
    if (!readChatToken(token, now)?.who) expired.push(chatCookie(name, '', 0));
  }
  if (expired.length) res.setHeader('Set-Cookie', expired);
  return true;
}

/**
 * 이 요청이 어느 예약의 대화를 열 수 있는가. body 는 manageToken, chatToken, bookingID(회원), chatId 가운데 하나를 갖는다.
 * chatId 는 이미 연 대화를 다시 부르는 값일 뿐이라 쿠키나 로그인이 함께 맞아야 한다.
 * @returns {Promise<{ ok: true, chatId: string, bookingID: string, booking: object, member: boolean } | { ok: false, status: number, code: string }>}
 */
export async function openChat({ db, req, res, body, nowMs = Date.now() }) {
  const load = async (id) => { const snap = await db.collection('bookings').doc(id).get(); return snap.exists ? snap.data() || {} : null; };
  const signedIn = Boolean(String(req.headers?.authorization || req.headers?.Authorization || '').trim());
  let account = null;
  const login = async () => { account ||= signedIn ? await verifyUserToken(req) : { ok: false }; return account; };
  const opened = async (bookingID, booking, member) => {
    const chatId = chatIdFor(bookingID);
    const open = canChat(booking, nowMs)
      || (chatClosesAtMs(booking) !== null && canChat(booking, nowMs, (await db.collection('chat_sessions').doc(chatId).get()).data()));
    return open ? { ok: true, chatId, bookingID, booking, member } : { ok: false, status: 410, code: 'CHAT_CLOSED' };
  };
  const byLink = async (payload, matches) => {
    const booking = await load(payload.oid);
    if (!matches(booking)) return DENIED;
    const result = await opened(payload.oid, booking, false);
    if (result.ok) {
      const token = createChatToken({ bookingID: payload.oid, booking, nowMs, who: whoIs(await login()) });
      res.setHeader('Set-Cookie', chatCookie(cookieName(result.chatId), token, Math.floor((proofEndsAtMs(booking, nowMs) - nowMs) / 1000)));
    }
    return result;
  };
  const chatTokenFits = (booking, payload) => Boolean(booking) && isGuestManagedBooking(booking) && matchGuestEnvironment(booking, payload);

  if (body.manageToken !== undefined) {
    const token = verifyGuestManageToken(body.manageToken);
    return token.ok ? byLink(token.payload, booking => matchGuestBooking(booking, token.payload).ok) : DENIED;
  }
  if (body.chatToken !== undefined) {
    const payload = readChatToken(body.chatToken, nowMs);
    return payload ? byLink(payload, booking => chatTokenFits(booking, payload)) : DENIED;
  }

  let bookingID = typeof body.bookingID === 'string' && body.bookingID && !body.bookingID.includes('/') ? body.bookingID : '';
  const chatId = String(body.chatId || '');
  if (!bookingID && !isBookingChat(chatId)) return DENIED;
  if (!bookingID) {
    const payload = readChatToken(readCookie(req, cookieName(chatId)), nowMs);
    if (payload && chatIdFor(payload.oid) === chatId) {
      const booking = await load(payload.oid);
      // 로그인했으면 그 로그인으로 받은 쿠키거나 결제한 메일의 주인이어야 한다. 로그인하고 받은 쿠키는 로그아웃한 뒤에 쓰지 못한다.
      const mine = !signedIn ? payload.who === '' : (await login()).ok && (payload.who === whoIs(account) || isMemberBooking(booking, account));
      if (mine && chatTokenFits(booking, payload)) return opened(payload.oid, booking, false);
      // 다른 회원이 로그아웃해도 앞 손님의 쿠키가 다시 통하지 않게 한다.
      if (!mine && account?.ok && payload.who === '') res.setHeader('Set-Cookie', chatCookie(cookieName(chatId), '', 0));
    }
  }
  if (!(await login()).ok) return DENIED;
  if (!bookingID) {
    const talk = await db.collection('chat_sessions').doc(chatId).get();
    bookingID = String((talk.exists && talk.data().bookingID) || '');
    if (!bookingID || bookingID.includes('/') || chatIdFor(bookingID) !== chatId) return DENIED;
  }
  const booking = await load(bookingID);
  return booking && isMemberBooking(booking, account) ? opened(bookingID, booking, true) : DENIED;
}

/** 대화 문서에 함께 적는 값. 컨트롤이 누구의 어느 예약인지 보여 주고, 지우는 날의 기준이 된다. */
export function chatFields({ bookingID, booking, language }) {
  const line = (value, max) => String(value || '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, max);
  const guests = Number(booking.paxCount);
  return {
    ownerType: 'guest', ownerFingerprint: sha(`booking:${bookingID}`).digest('hex').slice(0, 32), kind: 'booking', bookingID, language,
    trip: {
      name: line(bookingGuestName(booking), 80), date: line(booking.tourDate, 10), pax: Number.isInteger(guests) && guests > 0 ? guests : 0,
      service: line(customerServiceLabel({ productType: booking.productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed }, 'ko'), 80),
    },
    keepFromMs: tripEndMs(booking),
  };
}

// ── AI 와 사람의 차례 ──
/** 사람이 맡은 대화인가. staffTurnAtMs = 사람이 답했거나 "내가 답하기"를 누른 때, aiTurnAtMs = "AI에게 맡기기"를 누른 때. */
export const staffIsAnswering = (talk, nowMs = Date.now()) => Number.isSafeInteger(talk?.staffTurnAtMs) && talk.staffTurnAtMs > (talk.aiTurnAtMs || 0)
  && nowMs - talk.staffTurnAtMs < AI_REST_MS;
/** 첫 화면 채팅에서도 AI 가 쉬는가. 꺼져 있거나 못 읽으면 전처럼 AI 가 답한다. */
export async function aiRestsInSiteChat(db, sessionId, nowMs = Date.now()) {
  if (!db || !await getFailClosedRuntimeFlag(db, AI_REST_FLAG)) return false;
  try { return staffIsAnswering((await db.collection('chat_sessions').doc(sessionId).get()).data(), nowMs); } catch { return false; }
}
/** 담당자의 답장을 저장하는 세 곳(컨트롤, 텔레그램 둘)이 답장과 같은 쓰기에 넣는다: 답장은 남았는데 AI 가 또 끼어들거나 손님께 알리지 못하는 틈이 없다. */
export const staffReplyFields = (sessionId, messageId, nowMs = Date.now()) => ({ staffTurnAtMs: nowMs, staffReplyAtMs: nowMs,
  ...(isBookingChat(sessionId) ? { staffReplyId: messageId, guestMailDueAtMs: nowMs + MAIL_AFTER_MS } : {}) });

// ── 손님께 "답장이 왔어요" ──
/**
 * 담당자의 답장을 손님이 읽을 수 있는가. 메신저를 껐거나 예약이 없어진 대화에 답하면 "보냄"으로 보이지만 아무도 못 읽는다.
 * 컨트롤과 텔레그램은 저장하기 전에 묻는다. 첫 화면 채팅은 언제나 그렇다.
 */
export async function guestCanRead(db, sessionId, nowMs = Date.now()) {
  if (!isBookingChat(sessionId)) return true;
  if (!await messengerOpen(db, nowMs)) return false;
  const bookingID = String((await db.collection('chat_sessions').doc(sessionId).get()).data()?.bookingID || '');
  if (!bookingID || bookingID.includes('/')) return false;
  const booking = await db.collection('bookings').doc(bookingID).get();
  return booking.exists && chatClosesAtMs(booking.data()) !== null;
}

/** 손님이 답장을 안 본 채로 이만큼 지나면 메일. 폰 알림이 갔으면 그 메일을 더 늦춘다. */
export const MAIL_AFTER_MS = 3 * 60_000;
export const MAIL_AFTER_PUSH_MS = 30 * 60_000;
/** 메일 사이의 틈. 그 사이 온 답장은 다음 한 통에 묶인다. */
export const MAIL_GAP_MS = 30 * 60_000;
export const hasUnseenReply = talk => (talk?.staffReplyAtMs || 0) > (talk?.guestSeenAtMs || 0)
  || Boolean(talk?.staffReplyId && talk.staffReplyId !== talk.guestSeenId);

/** 처리방침 초안에 적은 두 곳(구글, 애플)이 전하는 주소만. dispatch-members.js 와 같은 규칙. */
export function guestPhone(phone) {
  const { endpoint, keys } = phone || {};
  let url;
  try { url = new URL(String(endpoint)); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || String(endpoint).length > 1000 || !/(^|\.)(googleapis\.com|google\.com|push\.apple\.com)$/.test(url.hostname)) return null;
  const [p256dh, auth] = [keys?.p256dh, keys?.auth];
  if (![p256dh, auth].every(key => typeof key === 'string' && /^[\w=-]{10,200}$/.test(key))) return null;
  return { id: Buffer.from(String(endpoint), 'latin1').toString('base64').slice(-32), endpoint: String(endpoint), keys: { p256dh, auth } };
}
export const MAX_GUEST_PHONES = 5;

/**
 * 어느 예약에 "메시지 보내기" 단추를 보일지 (내 예약, 예약 관리). 스위치가 꺼져 있으면 대화를 읽지 않는다. 못 읽어도 예약 화면은 뜬다: 단추만 없다.
 * @param {{ id: string, booking: object }[]} rows
 * @returns {Promise<Map<string, { unread: boolean }>>}
 */
export async function chatDoors(db, rows, nowMs = Date.now()) {
  const doors = new Map();
  try {
    if (!await messengerOpen(db, nowMs)) return doors;
    // 막 닫힌 예약도 대화를 읽는다: 늦은 답장이 온 대화는 아직 열려 있다.
    const rowsToRead = rows.filter(row => (chatClosesAtMs(row.booking) || 0) + 31 * DAY > nowMs);
    const talks = await Promise.all(rowsToRead.map(row => db.collection('chat_sessions').doc(chatIdFor(row.id)).get()));
    rowsToRead.forEach((row, index) => {
      const talk = talks[index].exists ? talks[index].data() : null;
      if (canChat(row.booking, nowMs, talk)) doors.set(row.id, { unread: hasUnseenReply(talk) });
    });
  } catch (error) { console.warn('[guest-messenger] doors skipped:', error?.message); }
  return doors;
}
