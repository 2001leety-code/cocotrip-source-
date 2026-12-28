/**
 * "내 예약 보기" 링크 (2026-12-29) — PDF 바우처 대신 메일에 싣는 보기 전용 주소(`/booking/view#t=<token>`).
 *
 * 🔴 관리(취소) 토큰과 서로 통하지 않는다: 여기는 pur 'view', booking-manage-token.js 는 pur 'manage' 만 받는다.
 *    보기 토큰을 받는 곳은 api/booking-view.js 하나이고, 그 답에는 메일 본문에 없는 것(연락처·결제 번호 등)이 없다
 *    → 일행이나 호텔에 넘겨도 취소하거나 바꿀 수 없다.
 * payload { v:1, pur:'view', oid, env, dep, iat, exp } — 저장하지 않는다(서명만). 토큰은 프래그먼트와 POST 본문으로만 다닌다.
 *
 * 닫히는 때는 토큰이 아니라 **지금 예약**이 정한다(여행 마지막 날 + 7일). 날짜를 바꾸면 전에 보낸 링크도 새 날짜를 보여 주고 새 날짜에 맞춰 닫힌다.
 * exp 는 그래도 남는 링크가 없게 하는 바깥 끝(400일).
 * 한 번만 열리는 링크로 만들지 않는다: 메일 보안 프로그램이 먼저 열면 손님이 못 연다.
 */
import { createSignedToken, verifySignedToken } from './hmac-sign.js';
import { tourDateEndKstMs, isCalendarDate, shiftedTourEnd } from './calendar-date.js';
import { tripEndYmd } from './privacy-retention.js';
import { currentDeployment, matchGuestEnvironment } from './booking-access.js';
import { isNoRideBooking } from './booking-details.js';
import { publicSiteOrigin } from './internal-base-url.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';

export const BOOKING_LINK_FLAG = 'booking_link_enabled';

const SIGN_OPTS = { secretEnv: 'BOOKING_MANAGE_SIGNING_SECRET', label: 'booking view signing' };
const TOKEN_RE = /^[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{20,200}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
export const VIEW_DAYS_AFTER_TOUR = 7;
const MAX_LIFETIME_MS = 400 * DAY_MS;
const CLOCK_SKEW_MS = 60_000;

/** 여러 날일 수 있는데 마지막 날이 예약에 없는 상품(booking-notification-state.js 와 같은 규칙) → 여행 중에 닫히지 않게 첫날 + 14일로 본다. */
const maybeLong = (b) => ['charter_multiday', 'charter_custom_estimate'].includes(String(b.productType || '').replace(/-/g, '_'))
  || /(?:^| \| )Last day: /.test(String(b.memo || ''));

/**
 * 여행의 마지막 날. 칸(tourEndDate)이 없으면 차터 화면이 메모에 적은 "Last day: …"(charterGuestMemo.ts)를 쓴다.
 * 메모는 날짜를 바꿔도 그대로라, 처음 날짜(modifications 의 첫 from)부터 옮긴 만큼 같이 옮긴다. 하루짜리이거나 모르면 ''.
 */
export function tripLastDay(b) {
  const ok = (d) => isCalendarDate(d) && d > b.tourDate && Date.parse(d) - Date.parse(b.tourDate) <= 30 * DAY_MS;
  if (ok(b.tourEndDate)) return b.tourEndDate;
  const memoDay = /(?:^| \| )Last day: (\d{4}-\d{2}-\d{2})(?= \| |$)/.exec(String(b.memo || ''))?.[1] || '';
  const moved = (Array.isArray(b.modifications) ? b.modifications : []).find((m) => m?.changes?.tourDate?.from);
  const last = moved ? shiftedTourEnd({ tourDate: moved.changes.tourDate.from, tourEndDate: memoDay }, b.tourDate) : memoDay;
  return ok(last) ? last : '';
}

/** 이 예약의 보기 링크가 닫히는 때(ms). 여행 날짜를 모르면 null. */
export function viewClosesAtMs(booking) {
  const b = booking || {};
  if (!isCalendarDate(b.tourDate)) return null;
  const end = tourDateEndKstMs(tripEndYmd(b.tourDate, [tripLastDay(b) || null, maybeLong(b) ? null : b.tourDate]));
  return end === null ? null : end + VIEW_DAYS_AFTER_TOUR * DAY_MS;
}

/** @returns {string} 토큰. 비밀이 없으면 throw. */
export function createBookingViewToken({ orderID, paypalEnvironment, deployment, nowMs = Date.now() } = {}) {
  if (!orderID || typeof orderID !== 'string') throw new Error('booking view token: orderID required');
  return createSignedToken({
    v: 1,
    pur: 'view',
    oid: orderID,
    env: paypalEnvironment === 'sandbox' ? 'sandbox' : 'live',
    dep: String(deployment || 'development'),
    iat: nowMs,
    exp: nowMs + MAX_LIFETIME_MS,
  }, SIGN_OPTS);
}

/** 형식 → 서명 → 목적·만료. 예약과의 대조(환경·배포·닫히는 때)는 문서를 읽은 뒤 api/booking-view.js 가 한다. */
export function verifyBookingViewToken(token, { nowMs = Date.now() } = {}) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { ok: false, code: 'FORMAT' };
  const verified = verifySignedToken(token, SIGN_OPTS);
  if (!verified.ok) return { ok: false, code: verified.code };
  const p = verified.payload;
  if (p.v !== 1 || p.pur !== 'view') return { ok: false, code: 'PURPOSE' };
  if (typeof p.oid !== 'string' || !p.oid || p.oid.includes('/')) return { ok: false, code: 'FORMAT' };
  if (p.env !== 'live' && p.env !== 'sandbox') return { ok: false, code: 'FORMAT' };
  if (typeof p.dep !== 'string' || !p.dep) return { ok: false, code: 'FORMAT' };
  if (!Number.isFinite(p.iat) || p.iat > nowMs + CLOCK_SKEW_MS) return { ok: false, code: 'IAT' };
  if (!Number.isFinite(p.exp) || p.exp <= nowMs) return { ok: false, code: 'EXPIRED' };
  return { ok: true, payload: p };
}

/**
 * 이 예약을 보여 줄 토큰. 만들 수 없거나 만들어도 열리지 않을 예약이면 '' (차가 없는 상품, 날짜를 모름, 이미 닫힘, 다른 결제 환경, 비밀 없음).
 * @param {object} booking bookings 문서 값(Firestore 원본)
 */
export function viewTokenFor(booking, orderID, nowMs = Date.now()) {
  try {
    if (!booking || !orderID || isNoRideBooking(booking)) return '';
    const closes = viewClosesAtMs(booking);
    if (closes === null || closes <= nowMs) return '';
    const deployment = currentDeployment();
    const env = booking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
    if (!matchGuestEnvironment(booking, { env, dep: deployment })) return '';
    return createBookingViewToken({ orderID, paypalEnvironment: env, deployment, nowMs });
  } catch (err) {
    console.warn('[booking-view-link] token skipped:', err && err.message);
    return '';
  }
}

/**
 * 메일에 넣을 주소. 스위치가 꺼졌거나(못 읽어도 꺼짐) 토큰을 못 만들면 null → 부르는 쪽은 전처럼 PDF 를 붙인다. 던지지 않는다.
 */
export async function bookingViewUrl(db, booking, orderID) {
  try {
    if (!booking || !(await getFailClosedRuntimeFlag(db, BOOKING_LINK_FLAG))) return null;
    const token = viewTokenFor(booking, orderID);
    return token ? `${publicSiteOrigin()}/booking/view#t=${token}` : null;
  } catch (err) {
    console.warn('[booking-view-link] link skipped:', err && err.message);
    return null;
  }
}
