/**
 * Vercel API Route: Cancel Booking + PayPal Refund
 * POST /api/cancelBooking
 * Headers: Authorization: Bearer <Firebase ID token>
 * body: { bookingID, tourDate?, reason?, tier? } — tourDate = 손님이 본 날짜(다르면 409)
 *
 * 플로우:
 *   1. bookings/{bookingID} 조회 + 소유자 검증 (verified auth.email)
 *   2. evaluateRefundPolicy() 로 환불율 결정
 *   3. PayPal /v2/payments/captures/{captureID}/refund 호출
 *   4. bookings doc 업데이트 (status=CANCELED, refundID, refundedAmount, canceledReason)
 *   5. Google Sheets 상태 업데이트 (best-effort)
 *   6. Telegram 알림 (태연님)
 *
 * Security (PR #418, Audit W-C4 — 2026-05-13): body.userEmail 신뢰 종료.
 * 이전엔 공격자가 victim 의 bookingID + email 만 알면 (이메일은 PII 유출/추측 가능)
 * 남의 예약 환불 가능 → PayPal 자금 victim 으로 다시 들어가지만 booking 데이터 손상.
 * 이제 Authorization Bearer 의 verified email 만 사용.
 */
import { alertPaymentError } from './_shared/payment-error-alert.js';
import { paymentAlertText } from './_shared/payment-alert-text.js';
import { settleAlert, keepAlive } from './_shared/after-response.js';
import { evaluateRefundPolicy } from './_refund-policy.js';
import { refundStartTime } from './_shared/refund-start-time.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { notify } from './_shared/notify.js';
import { notifyOperator } from './_shared/operator-alerts.js';
import { startOwnerAlert } from './_shared/owner-alerts.js';
import { productDisplayLabel } from './_shared/pricing.js';
import { buildManualPaymentEmail } from './_shared/manual-payment-emails.js';
import { sendEmail } from './_send-email.js';
import { resolveBookingAccess, isGuestManagedBooking } from './_shared/booking-access.js';
import { refundPaypalCapture } from './_shared/paypal-refund.js';
import { claimWritten, noticeRef, openRefundRequest, paidMinor, refundCallArgs } from './_shared/refund-request.js';
import { captureError } from './_shared/sentry.js';
import { resolveIsSandbox } from './_shared/paypal.js';
import { releaseSlotForCanceledOrder } from './_shared/slot-capacity.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { toMinorUnits } from './_shared/paypal-capture-verify.js';
import { tellDriverOfChange } from './_shared/driver-change-notice.js';
import { buildFullRefundProof, mergeFullRefundProof, provenFullRefundID } from './_shared/payment-fulfillment-recovery.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

const _ok  = (data) => ({ ok: true, data });

// 🔴 F2 (2026-07-16): 결과 **미상**(요청은 나갔으나 응답을 못 봄) 코드 집합. "환불 안 됨" 이 아니다 —
//   PayPal 이 처리했을 수 있다. 이 코드들은 CONFIRMED 로 되돌리면 안 된다(재시도 → 이중환불 위험).
//   확정 실패(돈 확실히 안 움직임)는 helper 가 별도 코드로 준다: PAYPAL_AUTH_FAILED / NO_CAPTURE_ID /
//   NO_IDEMPOTENCY_KEY / REFUND_REQUEST_INVALID(F5) / REFUND_AMOUNT_INVALID(F1c) / PAYPAL_REFUND_FAILED.
const REFUND_OUTCOME_UNKNOWN = new Set(['PAYPAL_REFUND_TIMEOUT', 'PAYPAL_NETWORK_ERROR']);
const _err = (error, code = 'UNKNOWN_ERROR') => ({ ok: false, error, code });

// Launch (2026-04-30) 부터 live 결제만 사용. sandbox 분기 필요 시 이메일 추가.
const TEST_ACCOUNTS = [];

function getDb() {
  const db = initAdminDb('cancelBooking');
  if (!db) throw new Error('Firestore unavailable — check FIREBASE_* env vars');
  return db;
}

// PayPal token + baseUrl resolution moved to api/_shared/paypal.js
// (shared with capturePaypalOrder.js + createPaypalOrder.js).

// HTML parse_mode 용 이스케이프: user/동적 필드(<>&)가 HTML 파싱을 깨지 않게 변환.
function escHtml(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function airportPlainLine(airport) {
  if (!airport || typeof airport !== 'object') return '';
  const { terminal, flightNumber, luggage } = airport;
  const lug = luggage || {};
  const lugTotal = (lug.small ?? 0) + (lug.medium ?? 0) + (lug.large ?? 0);
  const parts = [];
  if (terminal) parts.push(`터미널 ${escHtml(terminal)}`);
  if (flightNumber) parts.push(`편명 ${escHtml(flightNumber)}`);
  if (lugTotal > 0) parts.push(`수하물 ${lugTotal}개(S${lug.small ?? 0}·M${lug.medium ?? 0}·L${lug.large ?? 0})`);
  return parts.length ? `\n공항: ${parts.join(' · ')}` : '';
}

// 2026-05-04: 2-채널 분리. 환불 영수증은 booking 채널 (cocotrip bot), 배차 취소는
// dispatch 채널 (driver bot) — 사용자 정책 ("정보는 driver, 결제내역은 cocotrip").
/** 손님 메일·사유·경로는 주어진 것만 적는다. @returns {Promise<boolean>} 모두 갔거나, 빠진 것을 관리자 채널에 알렸으면 true. */
export async function sendRefundTelegram({ bookingRef, productType, paxCount, tourDate, userEmail, refundUSD, refundPercent, reason, airport, pickupLocation, dropoffLocation }) {
  // (1) booking 채널 — 환불 재무 영수증
  const refundMsg =
    `🔴 <b>예약 취소·환불 처리</b>\n` +
    `<code>${escHtml(bookingRef)}</code>\n` +
    `상품: ${escHtml(productType)} · ${paxCount}명 · ${escHtml(tourDate)}\n` +
    (userEmail ? `고객: ${escHtml(userEmail)}\n` : '') +
    `환불액: <b>$${refundUSD} (${refundPercent}%)</b>` +
    (reason === undefined ? '' : `\n고객 사유: ${escHtml(reason) || '-'}`);
  // (2) dispatch 채널 — 배차에서 빼라는 알림 (운행 정보 포함)
  const route = [pickupLocation, dropoffLocation].filter(Boolean).join(' → ') || '-';
  const dispatchMsg =
    `❌ <b>배차 취소</b>\n` +
    `<code>${escHtml(bookingRef)}</code>\n` +
    `상품: ${escHtml(productType)} · ${paxCount}명\n` +
    `날짜: ${escHtml(tourDate)}` +
    (reason === undefined ? '' : `\n경로: ${escHtml(route)}\n고객 사유: ${escHtml(reason) || '-'}`) +
    airportPlainLine(airport);

  // (3) operator A 채널 — admin 본인 즉시 가시성 (PR-G). booking 봇 분리 운영 중에도 메인 봇으로
  // 환불은 무조건 들어와야 함 (사용자 정책).
  const operatorMsg =
    `💸 환불 처리 — <code>${escHtml(bookingRef)}</code>\n` +
    (userEmail ? `${escHtml(userEmail)}\n` : '') +
    `$${refundUSD} (${refundPercent}%)\n` +
    (reason === undefined ? '' : `고객 사유: ${escHtml(reason) || '-'}\n`) +
    `→ 관리자 <a href="https://cocotripkr.com/admin/all-bookings">모든 예약</a>에서 확인`;

  // PR #457 (Audit Y-H13 — 2026-05-16): inspect Promise.allSettled results.
  // Pre-fix: `await Promise.allSettled([...])` discarded the array → individual
  // notify() returning {ok:false, error} or a rejection were silent. If
  // Telegram booking channel was down during a refund storm, operator never
  // saw the refund alerts even though refund itself succeeded.
  // Now: per-channel inspection, fallback alert via admin channel (separate
  // token) so at least one path delivers.
  // 2026-12-26: 환불 글 두 통은 한 가지 일이다 → 운영 앱에는 한 줄만 남기고, 앱이 알리면 둘 다 텔레그램으로 가지 않는다. 배차 취소는 그대로 간다.
  const app = startOwnerAlert('refund', { once: ['text', refundMsg], text: refundMsg });
  const [bookingResult, dispatchResult, operatorResult] = await Promise.allSettled([
    notify('booking',  refundMsg, { app }),
    notify('dispatch', dispatchMsg),
    notifyOperator('refund', operatorMsg, { app }).catch((err) => {
      console.error('[cancelBooking] notifyOperator failed (silent fail 방지):', err.message);
      return { ok: false, error: err.message };
    }),
  ]);

  function inspect(name, result) {
    if (result.status === 'rejected') return { channel: name, reason: result.reason?.message || 'rejected' };
    const value = result.value;
    if (value && typeof value === 'object' && value.ok === false) {
      return { channel: name, reason: value.error || 'unknown' };
    }
    return null;
  }
  const failures = [
    inspect('booking', bookingResult),
    inspect('dispatch', dispatchResult),
    inspect('operator', operatorResult),
  ].filter(Boolean);

  if (failures.length > 0) {
    console.error('[cancelBooking] refund Telegram partial-fail:', { bookingRef, failures });
    // Fallback alert via admin channel (separate token → resilient to the
    // booking/dispatch channels being misconfigured). throttledTelegramAlert
    // also dedups via key so a Firestore brownout doesn't flood.
    const told = await throttledTelegramAlert({
      key: `refund-telegram-partial-fail-${bookingRef}`, // 예약마다 따로 — 여러 건이 함께 끝날 때 뒤 손님 것이 묶여 사라지지 않게
      channel: 'admin',
      severity: 'critical',
      message: paymentAlertText('refundAlertMissed', {
        ref: bookingRef,
        facts: [['상품', productType], ['날짜', tourDate], ['환불액', `$${refundUSD} (${refundPercent}%)`], ['안 간 알림', failures.map((f) => ({ booking: '예약·환불', dispatch: '배차 취소', operator: '운영자' })[f.channel] || f.channel).join(', ')]],
        tech: failures.map((f) => `${f.channel}: ${String(f.reason).slice(0, 200)}`),
      }),
      context: { bookingRef, refundUSD, refundPercent, failures: failures.map((f) => f.channel) },
    }).catch(() => null);
    return Boolean(told && told.ok && told.alerted);
  }
  return true;
}

/** PayPal 이 환불 실패를 알려 왔다(운영자 알림은 웹훅이 보냈다). 손님께 "확인 중"이라고 하면 저절로 끝날 줄 안다. */
function refundDelayed(res) {
  res.writeHead(409, JSON_CORS);
  return res.end(JSON.stringify(_err('Your refund did not go through. We are arranging it again and will contact you.', 'REFUND_DELAYED')));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_CORS);
    return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED')));
  }

  const seen = { bookingID: null, refundAsked: false, booking: null }; // 맨 아래 catch 의 알림용
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const { bookingID, reason = '' } = body;
    seen.bookingID = bookingID;
    if (!bookingID) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('bookingID required', 'MISSING_FIELDS')));
    }

    // 2026-05-03: TEST 계정도 실제 결제는 LIVE PayPal로 진행된다(createPaypalOrder 변경).
    // 2026-10-23: 환불 환경 = 이 배포의 PayPal 환경(resolveIsSandbox — production 은 항상 live).
    //   아래에서 예약의 결제 환경(paypalEnvironment)과 대조해 다르면 환불하지 않는다.
    const isSandbox = resolveIsSandbox();
    void TEST_ACCOUNTS;
    const db = getDb();

    // 1. 예약 조회 + 접근 검사 (2026-10-23, 후속 ②a).
    //   PR #418 (Audit W-C4): 회원 = Authorization: Bearer <ID-token> + verified auth.email 소유자 일치.
    //   body.userEmail 무시. 게스트 = 확인 메일의 예약 관리 토큰(body.manageToken) — booking-access.js.
    //   인증 실패는 형식·서명·만료·대상 불일치·예약 없음 모두 같은 401 AUTH_REQUIRED.
    const ref = db.collection('bookings').doc(bookingID);
    const access = await resolveBookingAccess({
      req, body, bookingID,
      loadBooking: async () => { const snap = await ref.get(); return snap.exists ? snap.data() : null; },
    });
    if (!access.ok) {
      res.writeHead(access.status, JSON_CORS);
      return res.end(JSON.stringify(_err(access.error, access.code)));
    }
    const auth = access.actor;               // { type:'member', email, uid } | { type:'guest', email, tokenVersion }
    const userEmail = auth.email;            // 게스트 = 결제자 이메일(환불 안내 수신자)
    const booking = access.booking;
    seen.booking = booking;
    // 환경 대조 (2026-10-23) — 예약 결제 환경(필드 없음 = legacy live)과 이 배포의 PayPal 환경이 다르면
    //   다른 환경의 capture 를 환불하게 된다 → 선점·환불 없이 거부.
    const bookingEnv = booking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
    if ((bookingEnv === 'sandbox') !== isSandbox) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Refund environment does not match this deployment', 'REFUND_ENV_MISMATCH')));
    }
    if (booking.status !== 'CONFIRMED') {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(`Cannot cancel: status=${booking.status}`, 'INVALID_STATE')));
    }
    // 손님이 본 날짜와 지금 날짜가 다르면(다른 기기에서 옮김) 취소하지 않고 최신 예약을 다시 보게 한다. 옛 화면은 이 칸을 안 보낸다.
    if (typeof body.tourDate === 'string' && body.tourDate && body.tourDate !== (booking.tourDate || '')) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Booking changed meanwhile — please reload', 'BOOKING_CHANGED')));
    }
    if (!booking.captureID) {
      // 손님은 취소를 못 하고 다시 눌러도 같다 — 이전엔 운영자가 몰랐다.
      await alertPaymentError(Object.assign(new Error('NO_CAPTURE_ID'), { code: 'NO_CAPTURE_ID' }), { source: 'cancelBooking', alert: 'errorBeforeRefund', ref: bookingID, trip: booking });
      res.writeHead(500, JSON_CORS);
      return res.end(JSON.stringify(_err('captureID missing — PayPal refund impossible', 'NO_CAPTURE_ID')));
    }

    // 🔴 F7/F8 보호조치 (2026-07-16): cart 자식 예약(parentOrderID 보유)은 형제와 하나의 captureID 를
    //   공유한다(cart-capture.js). 여기서 개별 취소하면 24h 바이너리 정책상 refundRatio=1.0 →
    //   refundUSD=null → refundPaypalCapture 가 amount 를 생략 → **capture 전액환불**(카트 전체)이 되어
    //   라인 1건 취소가 카트 전부를 환불시킨다(직접 손실). 현재는 child doc 에 userEmail 이 없어 위
    //   소유자 가드(403)가 우연히 막지만, 그건 설계가 아니라 필드 누락 사고다 — userEmail 한 줄만
    //   추가되면 이 경로가 무장된다. parentOrderID 를 명시 거부해 그 사고를 원천 차단한다.
    //   ⚠️ cart 라인별 환불의 올바른 해법은 capture 단위 환불 원장(capture_refunds/{captureID})이며 P1 밖이다.
    if (booking.parentOrderID) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(
        'Cart line items cannot be individually cancelled here — please contact support for cart refunds.',
        'CART_CHILD_REFUND_UNSUPPORTED')));
    }

    // 2026-05-03: AI 플래너 ($9.90)는 디지털 상품 — 결제 즉시 itinerary + PDF
    // 다운로드 가능 (캡쳐 가능). 환불해주면 사업자만 손해. 명시적 거부.
    // 차터/투어/공항픽업은 시간 기반 환불 정책 적용 (evaluateRefundPolicy).
    if ((booking.productType || '').toString().startsWith('ai-planner')) {
      res.writeHead(403, JSON_CORS);
      return res.end(JSON.stringify(_err(
        'AI Plans are digital products delivered immediately and are non-refundable.',
        'NO_REFUND_DIGITAL',
      )));
    }

    // SAFETY (PR #418 패턴 확장): tier 도 body 신뢰 종료. 클라가 tier:'Platinum' 위조 시
    // 0% 환불 창에서 100% 환불받는 IDOR(직접 자금 손실). 인증 uid 의 서버 저장 tier
    // (users/{uid}.tier — loyalty.js 가 totalSpent/bookings 로 계산) 만 사용. 조회 실패=Bronze(최소권한).
    // 게스트(회원 계정 없음)는 Bronze 고정 — users 조회 생략.
    let tier = 'Bronze';
    if (auth.type === 'member') {
      try {
        const uSnap = await db.collection('users').doc(auth.uid).get();
        const serverTier = uSnap.exists ? (uSnap.data() || {}).tier : null;
        if (typeof serverTier === 'string' && serverTier) tier = serverTier;
      } catch (tierErr) {
        console.warn('[cancelBooking] tier lookup failed → Bronze:', tierErr.message);
      }
    }

    // 2. 환불 정책 평가
    // 시작 시각 = 예약 하나에 대한 공용 규칙(refund-start-time.js) — 00:00 으로 세지 않는다.
    const policy = evaluateRefundPolicy({
      tourDate: booking.tourDate,
      tourTime: refundStartTime(booking),
      tier,
    });
    if (!policy.canRefund) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Cancellation window closed — no refund available', 'NO_REFUND')));
    }

    const originalUSD = parseFloat(booking.amountUSD || '0');
    const refundUSD = (originalUSD * policy.refundRatio).toFixed(2);
    const refundKRW = Math.round((booking.amountKRW || 0) * policy.refundRatio);

    // 3. PayPal Refund (2026-05-07: Braintree 통합 제거 — PayPal 단일).
    // 잔여 booking 중 provider='braintree' 인 레거시 도큐먼트는 captureID 가
    // Braintree transaction id 형식이라 PayPal /captures/{id}/refund 가 404 가 남.
    // 운영자가 admin-payments UI 에서 manual refund 처리해야 함.
    if (booking.provider === 'braintree') {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(
        'Legacy Braintree booking — manual refund required via admin-payments console.',
        'LEGACY_BRAINTREE_BOOKING',
      )));
    }
    // SECURITY (버그헌트 2026-06-14): 환불 호출 전 status CONFIRMED→CANCELING 을 트랜잭션으로
    // 원자 선점. 이전엔 read-check(L205)와 refund 사이에 락이 없어 더블클릭/동시요청 시 두 요청이
    // 모두 CONFIRMED 가드를 통과 → 부분환불(ratio<1)이 2회 발사돼 원금 초과 환불(직접 자금 손실).
    // 선점에 성공한 단 한 요청만 refund. (capturePaypalOrder 의 used_paypal_orders 락과 동형.)
    // 2026-12-25: 선점과 함께 요청을 남긴다. 아래 어디서 끊겨도 refund-settle-sweep 이 이 기록으로 끝낸다.
    const refundRecord = openRefundRequest({
      source: 'guest',
      // 🔴 이중환불 방어 키 (2026-07-15). **captureID 가 아니라 bookingID 다.**
      //   cart 자식 예약 N개가 하나의 captureID 를 공유하고(_shared/cart-capture.js) 각자
      //   `${orderID}__${lineId}` 로 자기 문서를 갖는다 → 라인별 개별 취소 = 같은 capture 에
      //   서로 다른 금액의 정당한 환불 2회. captureID 를 키로 쓰면 두 번째가 첫 번째 응답으로
      //   캐시 반환돼 **돈은 안 나갔는데 refundID 가 기록되고 CANCELED 로 확정된다**(미환불 은폐).
      //   bookingID 는 문서 id 라 재시도해도 동일하고 예약당 환불은 1회뿐이라 키로 정확하다.
      key: bookingID,
      captureID: booking.captureID,
      refundUSD: policy.refundRatio < 1.0 ? refundUSD : null,
      currency: booking.currency, // capture 통화 우선(레거시 문서엔 필드가 없을 수 있어 helper 가 USD 폴백)
      note: policy.refundRatio < 1.0
        ? `CocoTrip cancellation: ${policy.refundPercent}% refund`
        : 'CocoTrip cancellation: full refund',
      isSandbox,
      finish: { refundedAmount: refundKRW, refundedUSD: refundUSD, refundPercent: policy.refundPercent },
    });
    try {
      const held = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(ref);
        const f = fresh.exists ? fresh.data() : null;
        if (!f || f.status !== 'CONFIRMED' || f.tourDate !== booking.tourDate) { // 기한을 센 날짜 그대로일 때만
          throw new Error('ALREADY_CLAIMED'); // 동시/중복 취소 — 다른 요청이 이미 선점
        }
        // 게스트(②a): 검증 시점 이후 회원 귀속·토큰 버전이 바뀌었으면 같은 409 — 환불·쓰기 0.
        if (auth.type === 'guest'
          && (!isGuestManagedBooking(f) || Number(f.manageTokenVersion || 0) !== auth.tokenVersion)) {
          throw new Error('ALREADY_CLAIMED');
        }
        if (f.manualRefundSent) { // 운영자가 이 결제에 환불을 보냈고 결과를 아직 모른다 — 또 보내면 겹친다. 취소하려던 것은 남긴다.
          tx.update(ref, { cancelAskedMs: Date.now(), cancelAskedReason: reason || null });
          return true;
        }
        tx.update(ref, { status: 'CANCELING', cancelClaimedAt: FieldValue.serverTimestamp(), canceledReason: reason, ...refundRecord });
        return false;
      });
      if (held) {
        await settleAlert(throttledTelegramAlert({
          key: `guest-cancel-held-${bookingID}`, channel: 'admin', severity: 'high',
          message: paymentAlertText('guestCancelHeld', { ref: booking.bookingRef || '', trip: booking, tech: ['OPERATOR_REFUND_SENT'] }),
          context: { bookingID },
        }));
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(_err('환불 처리를 확인 중입니다. 운영자가 확인 후 연락드립니다.', 'REFUND_PENDING_VERIFICATION')));
      }
    } catch (claimErr) {
      if (claimErr && claimErr.message === 'ALREADY_CLAIMED') {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(_err('Cancellation already in progress or completed', 'CANCEL_IN_PROGRESS')));
      }
      const written = await claimWritten(ref, refundRecord);
      if (written === false) throw claimErr;
      if (written === null) { // 취소가 적혔는지 모른다 → "실패"라고 하지 않고 운영자에게 알린다. 적혔으면 스윕이 끝낸다.
        await alertPaymentError(claimErr, { source: 'cancelBooking', alert: 'errorBeforeRefund', ref: bookingID, trip: booking });
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(_err('환불 처리를 확인 중입니다. 운영자가 확인 후 연락드립니다.', 'REFUND_PENDING_VERIFICATION')));
      }
    }

    // PR #425 (Audit CY5 prep): shared paypal-refund helper. Same flow as
    // admin-booking-action.js mark-refunded path, so both surfaces stay in
    // sync if PayPal's API ever shifts.
    seen.refundAsked = true;
    // 영수증(receipt)에 적힌 환불 금액·통화는 아래 전액 환불 증명에만 쓴다. 환불은 예약당 한 번, 키는 bookingID.
    const refundResult = await refundPaypalCapture({
      ...refundCallArgs(refundRecord.refundRequest),
      idempotencyKey: bookingID,
      currency: booking.currency,
    });
    const usedEnvironment = isSandbox ? 'sandbox' : 'live'; // the environment this refund call actually used
    if (!refundResult.ok) {
      // outcomeUnknown === true: PayPal 5xx·읽을 수 없는 답도 돈이 나갔을 수 있다. 이전엔 CONFIRMED 로 되돌려 손님이 다시 취소할 수 있었다(2026-12-25).
      const outcomeUnknown = refundResult.outcomeUnknown === true || REFUND_OUTCOME_UNKNOWN.has(refundResult.code);
      // 🔴 F2 (2026-07-16): CAS 로만 상태를 되돌린다. 이전엔 무조건 `ref.update({status:'CONFIRMED'})`
      //   였는데, 환불 처리 후 PayPal 이 쏘는 webhook(PAYMENT.CAPTURE.REFUNDED, t≈3s)이 먼저 REFUNDED
      //   를 써놓으면 우리 복구(t≈21s)가 그걸 **덮어썼다**. webhook 은 eventId 멱등 + 이미 200 이라
      //   재전송이 없어 복구 불능(영구 clobber). 그래서 선점 상태(CANCELING)일 때만 쓴다.
      //   (tx 안에는 외부호출 없음 — get/update 만.)
      let restored = true;
      let failedMeanwhile = false;
      try {
        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(ref);
          const f = fresh.exists ? fresh.data() : null;
          failedMeanwhile = f?.status === 'REFUND_FAILED';
          if (!f || f.status !== 'CANCELING') { restored = false; return; } // webhook 등이 이미 확정 — 건드리지 않는다. 되돌린 것도 아니다
          if (outcomeUnknown) {
            // 돈이 움직였는지 모른다 → CONFIRMED 로 되돌리는 것은 "환불 안 됨" 단정이므로 금지.
            //   손님의 재시도도 막는다(PayPal 은 같은 키를 45일까지만 같은 요청으로 본다 → 그 뒤의 재시도 = 진짜 이중환불).
            tx.update(ref, {
              status: 'REFUND_UNKNOWN',
              refundUnknownAt: FieldValue.serverTimestamp(),
              refundUnknownCode: refundResult.code,
              refundIdempotencyKey: bookingID, // 운영자 수동 재시도가 같은 키를 쓸 수 있게 박제
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else {
            // 확정 실패만 CONFIRMED 복구 = 사용자 재시도 허용. CAS 가 CONFIRMED 를 요구하므로 필수.
            tx.update(ref, {
              status: 'CONFIRMED', cancelClaimedAt: FieldValue.delete(), canceledReason: FieldValue.delete(),
              refundOpen: false, updatedAt: FieldValue.serverTimestamp(),
            });
          }
        });
      } catch (e) { restored = false; console.error('[cancelBooking] post-refund state write failed:', e.message); }

      if (!restored && !outcomeUnknown) { // 되돌리기는 됐는데 그 답만 못 받았을 수 있다
        const snap = await ref.get().catch(() => null);
        // 확정으로 되돌렸는지도 못 봤다 → 되돌렸다면 스윕은 안 본다. 손님은 "확인 중"이라고 듣게 되니 운영자에게 알린다.
        if (!snap) await alertPaymentError(Object.assign(new Error('RESTORE_UNSEEN'), { code: refundResult.code }), { source: 'cancelBooking', alert: 'errorWhileRefunding', ref: bookingID, trip: booking });
        const now = snap?.data() || {};
        restored = now.status === 'CONFIRMED' && now.refundOpen === false;
      }
      if (failedMeanwhile) return refundDelayed(res);
      // 확정으로 되돌리지 못했으면 요청이 열린 채라 스윕이 환불을 다시 보낸다 → "실패"라고 하지 않고 확인 중이라고 한다.
      if (outcomeUnknown || !restored) {
        // 2026-12-25: 바로 알리지 않는다. 선점할 때 남긴 요청(refundOpen)을 refund-settle-sweep 이 PayPal 에 물어 끝내고,
        //   20분 안에 못 끝낸 것만 알린다. 위 상태 저장이 실패해 CANCELING 으로 남아도 똑같이 끝낸다.
        console.warn('[cancelBooking] refund outcome unknown — left to refund-settle-sweep:', bookingID, refundResult.code);
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(_err('환불 처리를 확인 중입니다. 운영자가 확인 후 연락드립니다.', 'REFUND_PENDING_VERIFICATION')));
      }
      res.writeHead(refundResult.status || 502, JSON_CORS);
      return res.end(JSON.stringify(_err(refundResult.error, refundResult.code || 'REFUND_FAILED')));
    }
    const refundData = refundResult.refund;
    // Strict full-refund proof (review item C): null unless the receipt proves a FULL refund of this capture
    //   (partial / pending / other currency ⇒ provenFullRefundID null ⇒ no proof). Refund logic unchanged.
    const fullAmountMinor = paidMinor(booking);
    const fullProof = buildFullRefundProof({
      captureID: booking.captureID, currency: 'USD', amountMinor: fullAmountMinor,
      refundIDs: [provenFullRefundID(refundResult, { amountMinor: fullAmountMinor, currency: 'USD' })],
      source: 'cancel-api', environment: usedEnvironment,
    });

    // 2026-12-25: 돌아간 금액이 요청한 금액과 다르면 "취소·환불 완료"라고 적지 않는다. 다시 보내지 않게 표시하고 스윕이 PayPal 을 보고 알린다.
    //   금액이 안 적힌 답이면 끝난 것으로 치지 않는다 — 자리·메일은 스윕이 PayPal 에서 본 뒤에 한다.
    const receivedMinor = refundData.amount ? toMinorUnits(refundData.amount.value, 'USD') : null;
    const wantedMinor = policy.refundRatio < 1.0 ? toMinorUnits(refundUSD, 'USD') : fullAmountMinor;
    if (receivedMinor !== null && receivedMinor !== wantedMinor) {
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(ref);
        if (!fresh.exists || (fresh.data() || {}).status !== 'CANCELING') return;
        tx.update(ref, { status: 'REFUND_UNKNOWN', refundUnknownAt: FieldValue.serverTimestamp(), refundUnknownCode: 'REFUND_AMOUNT_MISMATCH', 'refundRequest.noResend': true, updatedAt: FieldValue.serverTimestamp() });
      });
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(_err('환불 처리를 확인 중입니다. 운영자가 확인 후 연락드립니다.', 'REFUND_PENDING_VERIFICATION')));
    }
    let refundFinal = refundResult.final === true && receivedMinor !== null;

    // 🟠 F3c-lite (옵션 B, 2026-07-16): PENDING(eCheck 등)은 비종단이지만 CANCELED 종단은 유지한다 —
    //   strict(비종단 REFUND_PENDING 상태 도입)는 eCheck 가 API 에서 영구 PENDING 으로 남으면 정상
    //   경로 전체가 퇴행하는 리스크가 있어 샌드박스 실측 전 금지. 대신 관측 알럿으로 빈도를 측정하고
    //   (throttle 의 error_log 가 raw 전건 저장 → 측정기), FAILED 뒤집힘은 F4 webhook 이 REFUND_FAILED
    //   로 치유한다. refundStatus 는 아래 update 가 이미 PENDING 그대로 기록한다.
    //   2026-12-25: 관측 알림 대신 refund-settle-sweep 이 끝났는지 본다. 7일이 지나도 안 끝나면 그때 알린다.

    // 4. Firestore 업데이트
    const failedMeanwhile = await db.runTransaction(async (tx) => {
      const f = (await tx.get(ref)).data() || {};
      if (f.status === 'REFUND_FAILED') return true; // 처리 중이던 환불이 실패했다는 소식이 먼저 왔다 — 취소 완료로 덮지 않는다
      const doneMeanwhile = f.lastRefundId === refundData.id && f.lastRefundStatus === 'COMPLETED'
        && (receivedMinor !== null || toMinorUnits(f.refundedUSD, 'USD') === wantedMinor); // 끝났다는 소식이 먼저 왔다 — 처리 중으로 되돌리지 않는다
      refundFinal = refundFinal || doneMeanwhile;
      tx.update(ref, {
        status: 'CANCELED',
        canceledAt: FieldValue.serverTimestamp(),
        canceledReason: reason,
        refundID: refundData.id,
        refundedAmount: refundKRW,
        refundedUSD: refundUSD,
        refundPercent: policy.refundPercent,
        refundStatus: doneMeanwhile ? 'COMPLETED' : refundData.status,
        'refundRequest.finalSeen': refundFinal,
        updatedAt: FieldValue.serverTimestamp(),
        manageTokenVersion: FieldValue.increment(1), // 게스트 관리 링크 전부 무효(②a)
        ...(fullProof ? { fullRefundProof: mergeFullRefundProof(booking.fullRefundProof, fullProof) } : {}),
      });
      return false;
    });
    if (failedMeanwhile) return refundDelayed(res);

    // 4-1. 🔴 좌석 해제 (2026-08-09) — 환불이 **확정 성공**하고 예약이 CANCELED 로 확정된 뒤에만.
    //   이전엔 여기서 아무것도 하지 않아 취소된 좌석이 slot_bookings 에 영구히 남았다 → 그 좌석은
    //   다시 팔리지 않는다(매출손실). 실패·결과미상 경로는 위에서 이미 return 했으므로 도달하지 않는다.
    //   근거 슬롯 = create 스냅샷 바인딩(F2 와 같은 SSOT). 되돌리는 양 = 확정 원장이 증명하는 만큼.
    //   ⚠️ best-effort — 돈은 이미 고객에게 갔다. 여기서 throw 해도 취소를 되돌릴 수 없으므로
    //      응답은 200 을 유지하고 운영자에게 알린다(좌석은 임의로 조작하지 않는다).
    //   ⚠️ cart 자식(parentOrderID)은 위 409 가드에서 이미 걸러진다 — 형제와 capture 를 공유해
    //      라인별 귀속이 불가능하다.
    //   ⚠️ 🔴 **종단 성공(COMPLETED = helper 의 `final`)일 때만 푼다.** `ok:true` 로는 부족하다 —
    //      PENDING(eCheck·리스크홀드)은 나중에 FAILED 로 뒤집히고(F4 webhook → REFUND_FAILED) 그러면
    //      환불받지 못한 손님의 자리를 남에게 판 상태가 된다. 예약은 CANCELED 로 두되(F3c-lite) 좌석만
    //      보류하고, 끝난 것이 확인되면 refund-settle-sweep 이 푼다.
    //      (capturePaypalOrder.js 의 `refundOk = !!(refundRes?.ok && refundRes?.final)` 와 같은 판정.)
    let seatDone = refundFinal; // false = refund-settle-sweep 이 나중에 푼다
    try {
      const release = refundFinal
        ? await releaseSlotForCanceledOrder({ adminDb: db, orderId: booking.orderID || bookingID })
        : { ok: true, released: false, reason: 'REFUND_NOT_FINAL' };
      if (release.released) {
        console.log('[cancelBooking] slot released:', { bookingID, slot: release.slot, pax: release.pax });
      } else if (release.reason !== 'NO_SNAPSHOT_BINDING') {
        // 바인딩은 있는데 확정 원장이 없다/이미 해제됐다 = 슬롯 상품인데 좌석 회계가 어긋난 상태.
        // (NO_SNAPSHOT_BINDING 은 비슬롯 상품의 정상 상태라 알리지 않는다 — 알림 홍수 방지.)
        console.warn('[cancelBooking] slot release skipped:', release.reason, { bookingID });
        if (release.reason === 'NO_CONFIRMED_RECORD' && booking.seatUnconfirmed !== true) { // 자리를 못 받아 멈춰 둔 예약은 비울 자리가 없다: 알릴 것도 없다
          await settleAlert(throttledTelegramAlert({
            key: `slot-release-unproven-${bookingID}`,
            channel: 'admin',
            severity: 'high',
            message: paymentAlertText('seatKept', { ref: bookingID, trip: booking, tech: [release.reason, [release.slot?.tourId, release.slot?.date, release.slot?.slotId].filter(Boolean).join(' / ')] }),
            context: { bookingID, reason: release.reason, slot: release.slot || null },
          }));
        }
      }
    } catch (slotErr) {
      console.error('[cancelBooking] slot release failed (non-fatal):', slotErr.message);
      seatDone = false; // 바로 알리지 않는다 — 스윕이 다시 풀어 보고, 20분 안에 못 풀면 알린다
    }

    // 5. Telegram 알림 (best-effort)
    // 2026-05-04: 어드민 텔레그램에는 친화적 라벨로 표시 (charter_custom_estimate →
    // "Custom Charter (Estimate — pending reconciliation)"). 어드민 검색은 booking 의
    // raw productType 필드로 가능.
    //   번호는 손님 메일·신규 배차 글과 같은 예약번호(noticeRef) — 그래야 기사가 어느 예약인지 안다. 결제(capture)·환불 번호는 넣지 않는다.
    const notice = sendRefundTelegram({
      bookingRef: noticeRef(booking, bookingID),
      productType: productDisplayLabel(booking.productType),
      paxCount: booking.paxCount,
      tourDate: booking.tourDate,
      userEmail,
      refundUSD,
      refundPercent: policy.refundPercent,
      reason,
      airport: booking.airport,
      pickupLocation: booking.pickupLocation,
      dropoffLocation: booking.dropoffLocation,
    });
    await settleAlert(notice);

    // 6. 사용자 환불 안내 이메일 (4-lang, best-effort).
    // Launch P1-4 (2026-05-10): 사용자 자가 취소 시에도 환불 영수증 이메일 발송.
    // 기존 누락: admin-booking-action 의 mark-refunded 만 메일 보내고 사용자 자가
    // 취소 (cancelBooking endpoint) 는 사용자 알림 누락 → 운영자 매뉴얼 발송 부담.
    //   2026-12-25: 응답 뒤에도 끝까지 가게 맡긴다(keepAlive). 이어서 남은 일을 적는다 — 스윕은 여기 안 적힌 것만 마저 한다.
    //   PayPal 이 아직 처리 중(PENDING)이면 환불 메일은 끝난 것을 본 뒤 스윕이 보낸다 — 실패로 뒤집힐 수 있다.
    keepAlive((async () => {
      const noticed = await notice.catch(() => false);
      let mailed = refundFinal;
      let mailStarted = false;
      if (mailed) try {
        await ref.update({ 'refundRequest.mailStarted': true });
        mailStarted = true; // 보낸 뒤 기록하기 전에 죽어도 스윕이 또 보내지 않는다
        const { subject, html, text } = buildManualPaymentEmail('refunded', {
          bookingRef: booking.bookingRef || bookingID,
          refundedKRW: refundKRW,
          refundedUSD: receivedMinor / 100, // PayPal 이 돌려줬다고 답한 금액(요청한 금액과 같은 것을 위에서 봤다)
          bookerName: booking.bookerName,
          refundReason: reason || null,
          language: booking.language || 'en',
        });
        await sendEmail({ to: userEmail, subject, html, text });
        console.log('[cancelBooking] refund email sent');
      } catch (e) {
        console.error('[cancelBooking] refund email failed (non-fatal):', e.message);
        mailed = false;
        mailStarted = mailStarted && e.preSend !== true; // 보내기 전에 실패한 것만 스윕이 다시 보낸다. 갔는지 모르면 두 번 보내지 않고 알린다.
      }
      await ref.update({
        refundOpen: !(refundFinal && seatDone && mailed && noticed),
        'refundRequest.noticed': noticed, 'refundRequest.seatDone': seatDone, 'refundRequest.mailed': mailed, 'refundRequest.finalSeen': refundFinal,
        ...(refundFinal && !mailed ? { 'refundRequest.mailStarted': mailStarted } : {}),
      });
    })()).catch((e) => console.error('[cancelBooking] refund close mark failed (sweep will finish):', e.message));

    await settleAlert(tellDriverOfChange({ db, bookingID })); // 가기로 한 기사님께 취소를 알린다(driver_change_notice_enabled)
    res.writeHead(200, JSON_CORS);
    return res.end(JSON.stringify(_ok({
      bookingID,
      status: 'CANCELED',
      refundID: refundData.id,
      refundPercent: policy.refundPercent,
      refundedKRW: refundKRW,
      refundedUSD: refundUSD,
      hoursUntilTour: policy.hoursUntilTour,
      refundPending: !refundFinal,
    })));
  } catch (err) {
    console.error('[cancelBooking] Error:', err);
    if (seen.refundAsked) {
      // 환불을 요청한 뒤의 오류는 refund-settle-sweep 이 이어받는다(refundOpen). 여기선 기록만 — 못 끝내면 스윕이 알린다.
      await captureError(Object.assign(new Error('refund interrupted'), { code: err && err.code }), { route: '/api/cancelBooking' });
      // 취소는 곧 끝난다. "실패"라고 하면 손님이 여행을 준비하다가 취소된 것을 나중에 안다.
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(_err('환불 처리를 확인 중입니다. 운영자가 확인 후 연락드립니다.', 'REFUND_PENDING_VERIFICATION')));
    }
    await alertPaymentError(err, { source: 'cancelBooking', alert: 'errorBeforeRefund', ref: seen.bookingID, trip: seen.booking, beforeMoney: true });
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify(_err(err.message, 'INTERNAL_ERROR')));
  }
}
