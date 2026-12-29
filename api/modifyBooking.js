/**
 * Vercel API Route: Modify Booking
 * POST /api/modifyBooking
 * 회원: Authorization: Bearer <Firebase ID token>  ·  게스트: body.manageToken (확인 메일 관리 링크)
 * body: { bookingID, changes: { memo?, airport?, tourDate? }, requestId? (날짜 변경 시 필수), manageToken? }
 *
 * 허용 변경 (2026-10-23, 후속 ②b):
 *   - memo / airport(편명·터미널) — 비가격 메타데이터.
 *   - tourDate — **같은 상품·슬롯·인원·가격**으로 날짜만. 투어는 확정 좌석을 새 날짜로 이전
 *     (slot-capacity.js transferConfirmedSlot, 한 트랜잭션), 차터·나이트투어(슬롯 바인딩 없음)는 예약만 변경.
 *   그 밖의 키(paxCount·pickupLocation 등 가격 영향)는 적용하지 않고 응답 `ignored` 로 돌려준다.
 *   (이전엔 조용히 무시해 회원 UI 가 보낸 날짜·인원 변경이 적용된 줄 알았다.)
 * 변경 가능 시점 = 현재 날짜·새 날짜 **양쪽** 24h 전까지(_refund-policy.js canModify — 무료 취소 기한과 같은 선).
 * 모든 쓰기는 트랜잭션 안에서 예약을 다시 읽어 재검증한 뒤에만 한다(상태·소유자/관리 토큰 버전·24h).
 * cart 주문(cart_orders/{bookingID} 존재)은 어떤 변경도 하지 않는다 → 409 CART_ORDER_UNSUPPORTED (2026-10-23).
 * 환불·결제 코드는 호출하지 않는다. 변경 뒤 무료 취소 기한은 새 날짜 기준.
 *
 * 로그인 계정이 게스트 예약을 바꾸면(날짜·메모·공항) 버전을 올려 전에 나간 링크를 끊는다(retireGuestLinks, 2026-12-23).
 * 게스트 날짜 변경은 관리 토큰 버전을 올린다(옛 링크 무효) — 새 토큰은 커밋 **전에** 만들어 같은 버전으로
 * 서명하고, 응답에도 돌려준다(페이지가 현재 토큰을 교체). 메일은 추가 전달 수단이다.
 * 응답이 유실되면 같은 requestId 로 재시도 → tryRecoverChangeRequest 가 쓰기 없이 새 토큰만 다시 준다.
 *
 * Security (PR #418, Audit W-C4 — 2026-05-13): body.userEmail 신뢰 종료. 회원은 verified email 만,
 * 게스트는 서명된 관리 토큰만(booking-access.js — 헤더가 있으면 잘못돼도 게스트로 전환하지 않음).
 */
import { evaluateRefundPolicy } from './_refund-policy.js';
import { refundStartTime } from './_shared/refund-start-time.js';
import { isMeetingPointBooking } from './_shared/booking-details.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { captureError } from './_shared/sentry.js';
import { isPreviewSuppressed, operatorSuppressedReceipt, isNotificationSuppressed } from './_shared/preview-notification-policy.js';
import { sendPlainOperatorAlert, within } from './_shared/notify.js';
import { settleAlert } from './_shared/after-response.js';
import { tellDriverOfChange } from './_shared/driver-change-notice.js';
import {
  resolveBookingAccess, isGuestManagedBooking, isMemberBooking, verifyGuestManageToken, matchGuestEnvironment,
  currentDeployment, retireGuestLinks,
} from './_shared/booking-access.js';
import { createBookingManageToken } from './_shared/booking-manage-token.js';
import { bookingViewUrl } from './_shared/booking-view-link.js';
import { agreedSwap, courseSwap, isClosedDay } from './_shared/closed-days.js';
import { addDays, hasBlockedDay, listBlockedDays, tripExtraDays } from './_shared/day-blocks.js';
import { isCalendarDate, kstDatePlusDays, shiftedTourEnd } from './_shared/calendar-date.js';
import { canMoveSeat, transferConfirmedSlot } from './_shared/slot-capacity.js';
import { bookingSeatState, isTourDateClosed } from './_shared/tour-closure.js';
import { sendBookingChangeEmail } from './_shared/booking-change-emails.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { checkCourseDate } from './_shared/course-season.js';
import { loadPricingSpec } from './_shared/pricing.js';
import { appendMemoChange } from './_shared/booking-memo-append.js';
import { checkSharedTourDate } from './_shared/shared-tour.js';
import { SHEET_MANUAL_LINE } from './_shared/sheet-date-lines.js';
import { SHEET_DATE_BUDGET_MS, sheetDateNotice, sheetDateSyncOn } from './_shared/sheet-date-sync.js';
import { WHATSAPP_DISPLAY } from '../src/lib/contactInfo.js';

export const config = { runtime: 'nodejs' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };
// 게스트 새 관리 토큰이 실릴 수 있는 응답 — 캐시 금지.
const JSON_NO_STORE = { ...JSON_CORS, 'Cache-Control': 'no-store' };

const _ok  = (data) => ({ ok: true, data });
const _err = (error, code = 'UNKNOWN_ERROR') => ({ ok: false, error, code });

// SAFETY: 가격에 영향 주는 필드(paxCount/pickup/dropoff)는 차액 결제가 없어
// 무료 업그레이드(1인 결제→7인 변경 등)가 가능했음 → 차등 청구 도입 전까지 제외.
// tourDate 는 가격이 날짜 무관(pricing.js)이라 같은 상품·슬롯·인원 조건으로 허용(②b).
const ALLOWED_FIELDS = ['memo', 'airport', 'tourDate'];
const META_FIELDS = ['memo', 'airport']; // 메모·공항 분기가 쓸 수 있는 유일한 키
// 변경 확인 메일 언어 — 요청 본문(손님이 보고 있는 화면 언어)을 우선한다.
const MAIL_LANGS = ['ko', 'en', 'ja', 'zh'];

// 날짜 변경 요청 ID — 클라이언트가 모달을 열 때 만든 UUID v4. 응답 유실 뒤 재시도·복구의 열쇠.
const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// transferConfirmedSlot / 트랜잭션이 던지는 업무 거부 코드 → 409 (쓰기 0).
const CONFLICT_CODES = new Set([
  'START_TIME_CHANGED',
  'BOOKING_CHANGED', 'NEW_DATE_TOO_SOON', 'SLOT_BINDING_MISMATCH', 'DATE_UNAVAILABLE', 'DATE_CLOSED', 'COURSE_SWAP', 'SEASON_ENDED', 'BOOKING_CLOSED', 'SLOT_FULL',
  'SLOT_TOUR_NOT_FOUND', 'SLOT_NOT_IN_TOUR', 'SLOT_INACTIVE', 'SLOT_CAPACITY_UNSET', 'SLOT_PRICE_MODIFIER_INVALID',
]);

function airportPlainLine(airport) {
  if (!airport || typeof airport !== 'object') return '';
  const { terminal, flightNumber, luggage } = airport;
  const lug = luggage || {};
  const n = (v) => Number(v) || 0;
  const lugTotal = n(lug.small) + n(lug.medium) + n(lug.large);
  const parts = [];
  if (terminal) parts.push(`터미널 ${terminal}`);
  if (flightNumber) parts.push(`편명 ${flightNumber}`);
  if (lugTotal > 0) parts.push(`수하물 ${lugTotal}개(S${n(lug.small)}·M${n(lug.medium)}·L${n(lug.large)})`);
  return parts.length ? `\n공항: ${parts.join(' · ')}` : '';
}

function getDb() {
  const db = initAdminDb('modifyBooking');
  if (!db) throw new Error('Firestore unavailable — check FIREBASE_* env vars');
  return db;
}

async function notifyTelegram(msg) {
  if (isPreviewSuppressed('telegram')) return operatorSuppressedReceipt('telegram', 'telegram');
  try {
    // 예약은 이미 바뀌었다 — 알림이 느려도 8초까지만 기다리고 손님에게 성공으로 답한다.
    await within(8000, sendPlainOperatorAlert(msg, { ownerAlert: 'booking_change' }));
  } catch (err) {
    console.error('[modifyBooking] telegram skipped:', err.message);
  }
}

function hasAuthorizationHeader(req) {
  const header = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  return Boolean(String(header).trim());
}

function bookingEnvironment(booking) {
  return (booking || {}).paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
}

function send(res, status, payload, headers = JSON_CORS) {
  res.writeHead(status, headers);
  return res.end(JSON.stringify(payload));
}

function changedError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// cart 주문(cart_orders/{orderID} 스냅샷이 라인별 금액·좌석 SSOT)은 여기서 바꾸지 않는다 — 운영자 처리.
const cartUnsupported = () => _err('Cart orders cannot be changed here — please contact support.', 'CART_ORDER_UNSUPPORTED');

/**
 * 게스트 날짜 변경 토큰 복구 — 커밋은 됐는데 응답이 유실되고 메일까지 실패해 손님이 어느 링크도 못 쓰는 경우.
 * 두 진입점이 이 함수 하나를 쓴다: (i) 정상 접근이 401(옛 토큰), (ii) 트랜잭션 재검증 BOOKING_CHANGED(동시 재시도).
 *
 * 🔴 Authorization 헤더가 있으면(잘못돼도) 복구를 시도하지 않는다 — 예약 읽기 0·쓰기 0(booking-access.js 와 같은 기준).
 * 성공해도 **예약을 쓰지 않는다** — 저장된 lastChangeRequest 가 바로 이 요청임을 증명할 때 새 버전 토큰만 다시 만든다.
 * 좌석·텔레그램·메일도 반복하지 않는다.
 *
 * @returns {Promise<null | { status: number, payload: object }>} null = 복구 대상 아님(호출자가 원래 거부 유지)
 */
async function tryRecoverChangeRequest({ req, body, bookingID, ref, cartRef, newDate, ignored }) {
  if (hasAuthorizationHeader(req)) return null;
  const requestId = body && typeof body.requestId === 'string' ? body.requestId : '';
  if (!REQUEST_ID_RE.test(requestId) || !newDate) return null;
  const token = verifyGuestManageToken(body.manageToken, { orderID: bookingID });
  if (!token.ok) return null;

  const snap = await ref.get();
  const booking = snap.exists ? (snap.data() || {}) : null;
  if (!booking || !isGuestManagedBooking(booking)) return null;
  const lcr = booking.lastChangeRequest;
  if (!lcr || typeof lcr !== 'object') return null;
  const currentVersion = Number(booking.manageTokenVersion || 0);
  if (lcr.id !== requestId) return null;
  if (lcr.fromVersion !== token.payload.ver) return null;
  if (lcr.toVersion !== currentVersion) return null; // 그 뒤 취소·추가 변경이 있었다
  if (!matchGuestEnvironment(booking, token.payload)) return null;
  if (lcr.tourDate !== booking.tourDate || newDate !== booking.tourDate) return null; // 같은 요청(같은 날짜)
  // cart 주문 — 복구로도 새 토큰을 주지 않는다(정상 경로와 같은 거부). 조회 예외는 호출부 바깥 catch → 500.
  if ((await cartRef.get()).exists) return { status: 409, payload: cartUnsupported() };

  let manageToken;
  try {
    manageToken = createBookingManageToken({
      orderID: bookingID,
      version: lcr.toVersion,
      paypalEnvironment: bookingEnvironment(booking),
      deployment: currentDeployment(),
      tourDate: booking.tourDate,
    }).token;
  } catch (tokenErr) {
    console.warn('[modifyBooking] recovery token unavailable:', tokenErr.message);
    return { status: 503, payload: _err('Manage link unavailable — please contact support', 'MANAGE_LINK_UNAVAILABLE') };
  }
  const policy = evaluateRefundPolicy({ tourDate: booking.tourDate, tourTime: refundStartTime(booking) });
  return {
    status: 200,
    payload: _ok({
      bookingID,
      status: booking.status,
      applied: { tourDate: booking.tourDate },
      ignored,
      tourDate: booking.tourDate,
      hoursUntilTour: policy.hoursUntilTour,
      manageToken,
      recovered: true,
      emailSent: false,
    }),
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') return send(res, 405, _err('Method not allowed', 'METHOD_NOT_ALLOWED'));

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const { bookingID } = body;
    const changes = body.changes && typeof body.changes === 'object' ? body.changes : {};
    if (!bookingID) return send(res, 400, _err('bookingID required', 'MISSING_FIELDS'));

    // 변경 필드 화이트리스트 필터 — 밖의 키는 적용하지 않고 돌려준다.
    const cleanChanges = {};
    const ignored = [];
    for (const k of Object.keys(changes)) {
      if (changes[k] === undefined || changes[k] === null) continue;
      if (ALLOWED_FIELDS.includes(k)) cleanChanges[k] = changes[k];
      else ignored.push(k);
    }
    // 날짜 변경 여부는 **원본 changes 의 키 존재**로 판정한다 — 값이 '' · [] · 숫자 · null 이어도 메모 분기로 새지 않고
    //   아래(인증 직후) INVALID_DATE 로 거부(쓰기 0). 위 필터는 null 을 버리므로 cleanChanges 기준이면 tourDate:null 이 샌다.
    //   (값으로 판정하면 tourDate:'' 가 메모 분기의 패치에 실려 좌석은 옛 날짜에 둔 채 예약 날짜만 지워진다.)
    const hasDate = Object.prototype.hasOwnProperty.call(changes, 'tourDate');
    const newDate = typeof changes.tourDate === 'string' ? changes.tourDate : '';

    const db = getDb();
    const ref = db.collection('bookings').doc(bookingID);
    const cartRef = db.collection('cart_orders').doc(bookingID);

    // 1. 접근 — 회원(Bearer + 소유자) 또는 게스트(관리 토큰). 실패는 동일 401(헤더 있으면 예약 조회 0).
    const access = await resolveBookingAccess({
      req, body, bookingID,
      loadBooking: async () => { const snap = await ref.get(); return snap.exists ? snap.data() : null; },
    });
    if (!access.ok) {
      if (access.status === 401 && hasDate && newDate) {
        const recovered = await tryRecoverChangeRequest({ req, body, bookingID, ref, cartRef, newDate, ignored });
        if (recovered) return send(res, recovered.status, recovered.payload, JSON_NO_STORE);
      }
      return send(res, access.status, _err(access.error, access.code));
    }
    const actor = access.actor;
    const booking = access.booking;
    const requestedBy = actor.email || 'guest';

    // cart 주문 차단 — 접근 검사 직후, 모든 수정 분기 전(쓰기 0). 수동 생성 cart 예약은 parentOrderID 가 없어
    //   아래 CART_CHILD 가드를 지나쳤다. 조회 예외는 잡지 않는다 → 바깥 catch 500(조용히 통과 금지).
    //   쓰기 트랜잭션 안에서도 verifyBooking 이 같은 tx 로 다시 읽는다(사전 확인과 커밋 사이 경쟁).
    if ((await cartRef.get()).exists) return send(res, 409, cartUnsupported());

    // 날짜 값 검증 — 인증 뒤, NO_CHANGES·사전 가드·메모 분기보다 먼저(문자열·실제 달력 날짜가 아니면 쓰기 0).
    if (hasDate && !isCalendarDate(newDate)) {
      return send(res, 400, _err('tourDate must be a real YYYY-MM-DD date', 'INVALID_DATE'));
    }

    if (Object.keys(cleanChanges).length === 0) {
      return send(res, 400, { ...(_err('No valid changes provided', 'NO_CHANGES')), ignored });
    }

    // 2. 사전 가드(읽기 단계 — 쓰기 0).
    if (booking.status !== 'CONFIRMED') {
      return send(res, 409, _err(`Cannot modify: status=${booking.status}`, 'INVALID_STATE'));
    }
    if (booking.parentOrderID) {
      return send(res, 409, _err('Cart line items cannot be changed here — please contact support.', 'CART_CHILD_UNSUPPORTED'));
    }
    const productType = String(booking.productType || '');
    if (productType.startsWith('ai-planner')) {
      return send(res, 403, _err('AI Plans are digital products and cannot be modified.', 'NO_MODIFY_DIGITAL'));
    }
    // 공연 전용 밴의 날짜는 공연이 정한다(공연장·시작 시각·값이 날짜에 묶임) → 온라인 변경 없음, WhatsApp 으로 안내.
    if (hasDate && isConcertVanProduct(productType)) {
      return send(res, 409, _err(`The date of a Concert Private Van is fixed to the show. Please message us on WhatsApp (${WHATSAPP_DISPLAY}).`, 'CONCERT_VAN_DATE_FIXED'));
    }
    // 변경 가능 시점 (현재 투어일 24시간 전까지)
    // 시작 시각 = 예약 하나에 대한 공용 규칙(refund-start-time.js) — 새 날짜도 같은 시각으로 센다.
    const policy = evaluateRefundPolicy({
      tourDate: booking.tourDate,
      tourTime: refundStartTime(booking),
    }); // tier 미전달 — modify 창은 시간 기반(canModify)이라 tier 무관. body.tier IDOR 제거.
    if (!policy.canModify) {
      return send(res, 409, _err('Modification deadline passed (24h before tour)', 'MODIFY_WINDOW_CLOSED'));
    }

    // 트랜잭션 안 재검증 — 재시도마다 현재 시각·최신 문서로 다시 판정한다. false = BOOKING_CHANGED(쓰기 0).
    //   targetDate 가 있으면(날짜 변경) 새 날짜도 24h 밖이어야 한다.
    //   movedTo = 옮길 날(달력 마감 확인). 시간대가 있는 투어는 24h 를 startPatch 가 새 시각으로 세므로 targetDate 없이 이것만 온다.
    //   마지막에 **같은 tx** 로 cart_orders 를 다시 읽는다(호출부 3곳 모두 쓰기 전에 부른다) — 존재 = CART_ORDER_UNSUPPORTED throw.
    let extraDays = 0; // 하루 뒤로 이어지는 날 수 — 날짜 변경 때 주문 기록에서 채운다
    const verifyBooking = async (fresh, nowMs, targetDate, tx, movedTo = targetDate) => {
      if (!fresh || fresh.status !== 'CONFIRMED') return false;
      if (fresh.tourDate !== booking.tourDate) return false;
      if (fresh.parentOrderID) return false;
      // 읽은 뒤 링크 버전이 바뀌었으면(다른 기기의 변경) 옛 값으로 덮지 않는다 — 회원·게스트 같은 기준.
      if (Number(fresh.manageTokenVersion || 0) !== Number(booking.manageTokenVersion || 0)) return false;
      if (actor.type === 'guest') {
        if (!isGuestManagedBooking(fresh) || Number(fresh.manageTokenVersion || 0) !== actor.tokenVersion) return false;
      } else if (!isMemberBooking(fresh, actor)) {
        return false;
      }
      const now = new Date(nowMs);
      if (!evaluateRefundPolicy({ tourDate: fresh.tourDate, tourTime: refundStartTime(fresh), now }).canModify) return false;
      if (targetDate && !evaluateRefundPolicy({ tourDate: targetDate, tourTime: refundStartTime(fresh), now }).canModify) return false;
      if ((await tx.get(cartRef)).exists) throw changedError('CART_ORDER_UNSUPPORTED');
      // 처리하는 사이 운영자가 새 날짜를 막았으면 저장하지 않는다. 여기서 못 읽으면 저장도 하지 않는다(트랜잭션이 스스로 다시 시도한다).
      if (movedTo && (await listBlockedDays(db, { from: movedTo, to: addDays(movedTo, extraDays) }, tx)).length > 0) throw changedError('DATE_UNAVAILABLE');
      return true;
    };

    const nowIso = new Date().toISOString();
    // 2026-12-23: 변경 사유는 예약 메모를 덮지 않고 뒤에 붙인다(전화번호·픽업이 그 칸에 있다). 응답 applied 는 손님이 보낸 값 그대로.
    const storedValue = (k, base) => (k === 'memo' ? appendMemoChange(base.memo, cleanChanges.memo) : cleanChanges[k]);
    const fieldChanges = (keys) => Object.fromEntries(keys.map((k) => [k, {
      from: booking[k] === undefined ? null : booking[k],
      to: storedValue(k, booking),
    }]));

    // ── 메모·공항만 ──
    if (!hasDate) {
      // 패치는 메타 필드만 — tourDate 키 자체가 이 분기 패치에 들어갈 수 없게 명시 필터.
      const metaChanges = Object.fromEntries(Object.entries(cleanChanges).filter(([k]) => META_FIELDS.includes(k)));
      const modEntry = { at: nowIso, changes: fieldChanges(Object.keys(metaChanges)), requestedBy };
      try {
        await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(ref);
          const fresh = freshSnap.exists ? (freshSnap.data() || {}) : null;
          if (!(await verifyBooking(fresh, Date.now(), null, tx))) throw changedError('BOOKING_CHANGED');
          // status 를 'MODIFIED' 로 덮지 않음 — CONFIRMED 유지(cancel/재수정 게이트 보존). 이력은 modifications.
          tx.update(ref, {
            ...metaChanges,
            ...(metaChanges.memo === undefined ? {} : { memo: storedValue('memo', fresh) }),
            ...(actor.type === 'guest' ? {} : retireGuestLinks(fresh, FieldValue.delete())),
            modifications: FieldValue.arrayUnion(modEntry),
            lastModifiedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        });
      } catch (txErr) {
        if (txErr && txErr.code === 'BOOKING_CHANGED') {
          return send(res, 409, _err('Booking changed meanwhile — please reload', 'BOOKING_CHANGED'));
        }
        if (txErr && txErr.code === 'CART_ORDER_UNSUPPORTED') return send(res, 409, cartUnsupported());
        throw txErr;
      }

      // Telegram 알림 — 공항 객체는 요약에서 제외하고 별도 섹션에 표시
      const summary = Object.entries(metaChanges)
        .filter(([k]) => k !== 'airport')
        .map(([k, v]) => `${k}: ${booking[k]}→${v}`)
        .join(', ');
      const mergedAirport = metaChanges.airport === undefined ? booking.airport : metaChanges.airport;
      // 응답을 먼저 보내면 서버가 멈춰 알림이 중간에 끊길 수 있다 → 끝나기를 기다린다(실패해도 오류를 던지지 않음).
      await notifyTelegram(
        `🟡 [예약 변경]\n${booking.bookingRef || bookingID}\n고객: ${requestedBy}\n변경: ${summary || '(공항 정보만)'}` +
        airportPlainLine(mergedAirport)
      );
      await settleAlert(tellDriverOfChange({ db, bookingID, before: booking, changeId: nowIso })); // 가기로 한 기사님께(driver_change_notice_enabled)

      return send(res, 200, _ok({
        bookingID,
        status: booking.status, // CONFIRMED 유지 (cancel/재수정 가능하게)
        applied: metaChanges,
        ignored,
        hoursUntilTour: policy.hoursUntilTour,
      }));
    }

    // ── 날짜 변경 ──
    const requestId = typeof body.requestId === 'string' ? body.requestId : '';
    if (!REQUEST_ID_RE.test(requestId)) {
      return send(res, 400, _err('requestId (UUID v4) required for a date change', 'MISSING_REQUEST_ID'));
    }
    if (newDate === booking.tourDate) return send(res, 400, _err('New date is the same as the current date', 'SAME_DATE'));
    // 화면이 보고 있던 날짜와 지금 날짜가 다르면(다른 기기에서 먼저 옮김) 덮지 않고 다시 불러오게 한다. 옛 화면은 이 칸을 안 보낸다.
    if (typeof body.fromDate === 'string' && body.fromDate && body.fromDate !== booking.tourDate) {
      return send(res, 409, _err('Booking changed meanwhile — please reload', 'BOOKING_CHANGED'));
    }
    if (newDate > kstDatePlusDays(Date.now(), 365)) {
      return send(res, 400, _err('The new date is too far ahead (max 365 days)', 'NEW_DATE_TOO_FAR'));
    }
    // 핵심 코스가 쉬는 날로는 옮기지 않는다 — 새 예약과 같은 표(closed-days.js).
    //   운영 달력에서 전체 마감한 날도 같다.
    //   여러 날 여행은 옮긴 뒤의 모든 날을 본다(마지막 날 inclusive, 며칠짜리인지는 주문 기록에 있다).
    extraDays = tripExtraDays((await db.collection('paypal_order_snapshots').doc(booking.orderID || bookingID).get()).data() || {});
    //   오두산만 쉬는 날은 손님이 다른 길에 동의해야 옮긴다. 동의가 없으면 화면이 그 길을 묻는다(COURSE_SWAP).
    const swap = courseSwap(productType, newDate);
    if (swap && body.courseSwap !== swap.id) {
      return send(res, 409, { ..._err('Odusan Observatory is closed that day. Please confirm the alternative route.', 'COURSE_SWAP'), courseSwap: swap.id });
    }
    const swapAgreed = agreedSwap(productType, newDate, body.courseSwap);
    if (isClosedDay(productType, newDate, { swapAgreed: true })) {
      return send(res, 409, _err('This tour does not run on that date. Please pick another day.', 'DATE_CLOSED'));
    }
    if (await hasBlockedDay(db, newDate, addDays(newDate, extraDays))) {
      return send(res, 409, _err('This tour does not run on that date. Please pick another day.', 'DATE_UNAVAILABLE'));
    }
    // 같이 타는 투어: 새로 예약할 수 없는 날(이틀 안 · 확정 3명 미만 · 이 예약도 3명 미만)로는 옮길 수도 없다. 이 예약은 지금 다른 날이라 새 날짜 인원에 안 들어간다.
    const sharedTour = await checkSharedTourDate({ getDb: () => db, productType, date: newDate, passengers: booking.paxCount });
    if (!sharedTour.ok) return send(res, sharedTour.status, _err(sharedTour.error, sharedTour.code));

    // 정해진 코스: 새로 예약할 수 없는 날(마지막 날 뒤·운영자가 닫거나 마감한 날)로는 옮길 수도 없다.
    const courseDate = await checkCourseDate({ getDb: () => db, spec: loadPricingSpec(), productType, date: newDate });
    if (!courseDate.ok) {
      return send(res, courseDate.status === 503 ? 503 : 409, _err(courseDate.error, courseDate.code));
    }

    // 좌석 근거 분류 — SSOT = paypal_order_snapshots/{orderID}.slotBooking (차터·나이트투어는 null 저장).
    const orderId = booking.orderID || bookingID;
    const bindingState = await bookingSeatState(db, booking, orderId);
    if (!canMoveSeat(bindingState, productType)) {
      return send(res, 409, _err('This booking has no seat record we can move — please contact support.', 'SLOT_BINDING_MISSING'));
    }
    // 새 날짜의 24시간 — 시간대가 있는 투어는 옮긴 날 실제로 떠나는 시각을 거래 안에서 읽어 startPatch 가 센다(운영자가 시각을 바꿨을 수 있다).
    const newPolicy = evaluateRefundPolicy({ tourDate: newDate, tourTime: refundStartTime(booking) });
    if (bindingState.kind !== 'ok' && !newPolicy.canModify) {
      return send(res, 409, _err('The new date must be at least 24 hours away', 'NEW_DATE_TOO_SOON'));
    }
    // 좌석 원장이 없는 투어도 운영자가 닫은 날로는 옮기지 않는다(원장이 있으면 transferConfirmedSlot 이 거래 안에서 본다).
    if (bindingState.kind !== 'ok') {
      let closed;
      try {
        closed = await isTourDateClosed(db, booking, newDate);
      } catch (closureErr) {
        console.error('[modifyBooking] operator closures unavailable → refused:', closureErr.message);
        return send(res, 503, _err('Could not check that date. Please try again.', 'TOUR_DATE_CHECK_UNAVAILABLE'));
      }
      if (closed) return send(res, 409, _err('This tour does not run on that date. Please pick another day.', 'DATE_UNAVAILABLE'));
    }

    const isGuest = actor.type === 'guest';
    const currentVersion = Number(booking.manageTokenVersion) || 0;
    // 절대값(increment 아님) — verifyBooking 이 현재 버전 일치를 보장하고, 새 토큰이 바로 이 값으로 서명된다.
    const nextVersion = currentVersion + 1;

    // 게스트: 새 토큰을 커밋 **전에** 만든다. 못 만들면 변경 자체를 거부(버전만 오르면 접근 공백).
    let newToken = null;
    if (isGuest) {
      try {
        newToken = createBookingManageToken({
          orderID: bookingID,
          version: nextVersion,
          paypalEnvironment: bookingEnvironment(booking),
          deployment: currentDeployment(),
          tourDate: newDate,
        }).token;
      } catch (tokenErr) {
        console.warn('[modifyBooking] manage token unavailable — date change refused:', tokenErr.message);
        return send(res, 503, _err('Manage link unavailable — please try again later or contact support', 'MANAGE_LINK_UNAVAILABLE'));
      }
    }

    const otherKeys = Object.keys(cleanChanges).filter((k) => META_FIELDS.includes(k));
    const otherChanges = Object.fromEntries(otherKeys.map((k) => [k, storedValue(k, booking)]));
    // 2026-12-24: 날짜 변경은 여행을 통째로 옮기는 것이다(일수·값은 그대로) → 마지막 날도 같은 만큼 옮긴다.
    //   첫날과 어긋난 옛 마지막 날은 비운다 — 첫날을 앞당겼을 때 맞는 날처럼 되살아나지 않게.
    //   안 옮기면 기사님 화면의 손님 정보와 보관 기한이 옛 마지막 날을 따라간다(driver-offer.js, privacy-retention-sweep.js).
    const bookingPatch = {
      ...otherChanges,
      tourDate: newDate,
      // 다른 길 동의는 그 날짜에만. 다른 날로 옮기면 지운다 → 되돌아와도 다시 묻는다.
      ...(swapAgreed ? { courseSwapAgreed: swapAgreed } : booking.courseSwapAgreed ? { courseSwapAgreed: FieldValue.delete() } : {}),
      ...(booking.bookingDate !== undefined ? { bookingDate: newDate } : {}),
      ...(booking.tourEndDate ? { tourEndDate: shiftedTourEnd(booking, newDate) } : {}),
      modifications: FieldValue.arrayUnion({
        at: nowIso,
        changes: { tourDate: { from: booking.tourDate, to: newDate }, ...fieldChanges(otherKeys) },
        requestedBy,
        requestId,
      }),
      lastModifiedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      ...(isGuest ? {
        manageTokenVersion: nextVersion,
        manageLinkPending: { version: nextVersion, createdAt: nowIso },
      } : retireGuestLinks(booking, FieldValue.delete())),
      lastChangeRequest: { id: requestId, fromVersion: currentVersion, toVersion: nextVersion, tourDate: newDate, at: nowIso },
    };
    // 2026-12-23: 메모는 "읽은 메모 + 새 글"을 통째로 쓴다. 읽은 뒤 다른 요청이 메모를 바꿨으면 그 글이 지워지므로 멈추고 다시 읽게 한다.
    //   마지막 날도 읽은 값에서 옮긴 것이라 그 사이 바뀌었으면(기사님 링크를 만들며 적음) 멈춘다.
    const verifyForDate = async (fresh, nowMs, tx) => {
      if (fresh && (fresh.tourEndDate || '') !== (booking.tourEndDate || '')) return false;
      if (cleanChanges.memo !== undefined && !(fresh && (fresh.memo || '') === (booking.memo || ''))) return false;
      if (!(await verifyBooking(fresh, nowMs, bindingState.kind === 'ok' ? null : newDate, tx, newDate))) return false;
      // 위에서 본 뒤 저장하는 사이에 운영자가 그 날을 닫을 수 있다 — 저장하는 트랜잭션 안에서 한 번 더 읽는다.
      const stillOpen = await checkCourseDate({ getDb: () => db, spec: loadPricingSpec(), productType, date: newDate, now: new Date(nowMs), tx });
      if (!stillOpen.ok) throw Object.assign(new Error(stillOpen.error), { code: stillOpen.code });
      return true;
    };

    // 운영자가 이 시간대의 시작 시각을 바꿨으면 옮긴 날은 새 시각에 출발한다 → 24시간도, 손님에게 보이는 시각도 그 시각으로.
    //   손님이 그 새 시각을 보고 확인한 요청(acceptStartTime)일 때만 옮긴다 — 아니면 새 시각을 알려 주고 멈춘다(쓰기 0).
    const startPatch = (fresh, startTime, nowMs) => {
      const moved = startTime && startTime !== refundStartTime(fresh) ? { refundStartTime: startTime, pickupTime: startTime } : {};
      const after = { ...fresh, ...moved };
      if (!evaluateRefundPolicy({ tourDate: newDate, tourTime: refundStartTime(after), now: new Date(nowMs) }).canModify) {
        const e = changedError('NEW_DATE_TOO_SOON');
        e.message = 'The new date must be at least 24 hours away';
        if (moved.pickupTime) e.startTime = startTime; // 출발이 바뀐 날이다 — 손님이 아는 옛 시각으로는 왜 안 되는지 알 수 없다
        throw e;
      }
      // 확인한 시각이 있으면 옮긴 뒤의 시각이 꼭 그 시각이어야 한다(확인하는 사이 또 바뀌었거나 원래대로 돌아간 경우 포함).
      const finalStart = refundStartTime(after);
      if (body.acceptStartTime ? body.acceptStartTime !== finalStart : moved.pickupTime) {
        const e = changedError('START_TIME_CHANGED');
        e.message = `On the new date this tour starts at ${finalStart}. Please confirm the new time.`;
        e.startTime = finalStart;
        throw e;
      }
      return moved;
    };

    let started = {};
    let slotTransferred = false;
    try {
      if (bindingState.kind === 'ok') {
        const b = bindingState.binding;
        ({ started } = await transferConfirmedSlot({
          adminDb: db,
          orderId,
          tourId: b.tourId,
          slotId: b.slotId,
          pax: b.pax,
          fromDate: booking.tourDate,
          toDate: newDate,
          bookingRef: ref,
          snapshotRef: db.collection('paypal_order_snapshots').doc(orderId),
          bookingPatch,
          verifyBooking: verifyForDate,
          startPatch,
        }));
        slotTransferred = true;
      } else {
        // 차터·나이트투어(슬롯 바인딩 없음) — 예약만. 스냅샷·원장 쓰기 없음.
        await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(ref);
          const fresh = freshSnap.exists ? (freshSnap.data() || {}) : null;
          if (!(await verifyForDate(fresh, Date.now(), tx))) throw changedError('BOOKING_CHANGED');
          tx.update(ref, bookingPatch);
        });
      }
    } catch (txErr) {
      const code = txErr && txErr.code;
      if (code === 'BOOKING_CHANGED' && isGuest) {
        // (ii) 동시 재시도 — 같은 요청이 먼저 커밋됐으면 쓰기 없이 새 토큰만 돌려준다.
        const recovered = await tryRecoverChangeRequest({ req, body, bookingID, ref, cartRef, newDate, ignored });
        if (recovered) return send(res, recovered.status, recovered.payload, JSON_NO_STORE);
      }
      if (code === 'CART_ORDER_UNSUPPORTED') return send(res, 409, cartUnsupported());
      if (CONFLICT_CODES.has(code)) {
        return send(res, 409, {
          ..._err(code === 'BOOKING_CHANGED' ? 'Booking changed meanwhile — please reload' : txErr.message, code),
          ...(txErr.startTime ? { startTime: txErr.startTime } : {}), // START_TIME_CHANGED · 바뀐 시각 때문에 NEW_DATE_TOO_SOON
        });
      }
      throw txErr;
    }

    // ── 커밋 후 (best-effort) ──
    const refLabel = booking.bookingRef || bookingID;
    const seatLine = bindingState.kind === 'ok'
      ? `좌석 이전: ${bindingState.binding.tourId} / ${bindingState.binding.slotId} / ${bindingState.binding.pax}명`
      : isMeetingPointBooking({ productType }) ? `좌석: 기록 없음 — 두 날짜의 나이트투어 인원을 확인해 주세요 (이 예약 ${Number(booking.paxCount) || '?'}명)` : '좌석: 슬롯 없음(차터)';
    const alertDateChange = (sheetLine) => notifyTelegram(
      `🟡 [예약 날짜 변경]\n${refLabel}\n고객: ${requestedBy}\n날짜: ${booking.tourDate} → ${newDate}\n${swap ? `길: ${swap.label.ko} (손님이 동의함)\n` : ''}${seatLine}\n${sheetLine}`
    );
    const sheetSync = await sheetDateSyncOn(db); // 꺼짐·읽기 실패 = 지금처럼 직접 고쳐 달라는 줄
    const operatorAlerts = [sheetSync // 메일과 나란히 보내고 응답 전에 기다린다
      ? sheetDateNotice({ ref, bookingID, booking, orderID: orderId, newDate }).then(alertDateChange)
      : alertDateChange(SHEET_MANUAL_LINE)];

    const manageUrl = isGuest ? `${publicSiteOrigin()}/booking/manage#t=${newToken}` : null;
    // 메일 언어 = 요청 본문(지금 화면 언어) → 예약 저장 언어 → en. 예약 문서엔 language 가 없던 기간이 있다.
    const mailLanguage = typeof body.language === 'string' && MAIL_LANGS.includes(body.language)
      ? body.language
      : (booking.language || 'en');
    // 스위치가 켜졌으면 새 바우처 대신 보기 전용 링크(전에 보낸 링크도 새 날짜를 보여 준다). null = 전과 같이 PDF.
    const viewUrl = await bookingViewUrl(db, { ...booking, tourDate: newDate, ...(booking.tourEndDate ? { tourEndDate: shiftedTourEnd(booking, newDate) } : {}) }, bookingID);
    const mail = await sendBookingChangeEmail({
      // 새 바우처도 이 값으로 그린다 → 길 동의도 옮긴 날짜의 것으로 바꿔 넘긴다(옛 동의는 안 남긴다).
      // 회원 예약인데 계정 메일이 비어 있으면(전화 가입) 결제자(남의 PayPal 일 수 있다)가 아니라 이 계정의 메일로 보낸다.
      booking: { ...booking, ...started, tourDate: newDate, courseSwapAgreed: swapAgreed, userEmail: booking.userEmail || (isGuest ? '' : actor.email) },
      bookingID,
      label: customerServiceLabel({ productType, memo: booking.memo, tourDate: newDate, courseSwapAgreed: swapAgreed }, mailLanguage),
      oldDate: booking.tourDate,
      newDate,
      manageUrl,
      myPageUrl: isGuest ? null : `${publicSiteOrigin()}/mypage`,
      viewUrl,
      language: mailLanguage,
    });
    if (isGuest) {
      if (mail.sent) {
        // 버전 조건부 — 이 변경의 pending 만 지운다(그 사이 다음 변경이 있었으면 건드리지 않는다).
        try {
          await db.runTransaction(async (tx) => {
            const latestSnap = await tx.get(ref);
            const latest = latestSnap.exists ? (latestSnap.data() || {}) : {};
            const pending = latest.manageLinkPending;
            if (Number(latest.manageTokenVersion || 0) !== nextVersion) return;
            if (!pending || Number(pending.version) !== nextVersion) return;
            tx.update(ref, { manageLinkPending: FieldValue.delete(), manageLinkSentAt: FieldValue.serverTimestamp() });
          });
        } catch (markErr) {
          console.warn('[modifyBooking] manageLinkPending clear failed (non-fatal):', markErr.message);
        }
      } else if (!isNotificationSuppressed(mail)) {
        operatorAlerts.push(throttledTelegramAlert({
          key: `manage-link-mail-failed-${bookingID}-${nextVersion}`,
          channel: 'admin',
          severity: 'high',
          message: `⚠️ <b>날짜 변경 — 새 관리 링크 메일 실패</b>\n<code>${refLabel}</code>\n날짜: ${booking.tourDate} → ${newDate}\n→ 손님 화면에는 새 링크가 반영됨. 메일 재전달 필요(manageLinkPending v${nextVersion}).`,
          context: { bookingID, version: nextVersion, error: mail.error || null },
        }).catch(() => {}));
      }
    } else if (!mail.sent && !isNotificationSuppressed(mail)) {
      console.warn('[modifyBooking] change email failed (member):', mail.error);
    }
    await within(8000 + (sheetSync ? SHEET_DATE_BUDGET_MS : 0), Promise.all(operatorAlerts)); // 응답 뒤에는 함수가 얼어 못 나갈 수 있다 · 알림이 늦어도 손님 답은 8초 안에(시트까지 읽으면 14초)
    await settleAlert(tellDriverOfChange({ db, bookingID, before: booking, changeId: requestId })); // 가기로 한 기사님께(driver_change_notice_enabled)

    const after = { ...booking, ...started };
    return send(res, 200, _ok({
      bookingID,
      status: 'CONFIRMED',
      applied: cleanChanges,
      ignored,
      tourDate: newDate,
      hoursUntilTour: evaluateRefundPolicy({ tourDate: newDate, tourTime: refundStartTime(after) }).hoursUntilTour,
      slotTransferred,
      ...(isGuest ? { manageToken: newToken } : {}),
      emailSent: mail.sent,
    }), JSON_NO_STORE);
  } catch (err) {
    console.error('[modifyBooking] Error:', err && err.message);
    await captureError(err, { route: '/api/modifyBooking', method: req.method });
    return send(res, 500, _err(err.message, 'INTERNAL_ERROR'));
  }
}
