/**
 * captureCartOrder — 장바구니(멀티상품) PayPal 캡처 + 예약 fan-out (sum-one-order, money-critical).
 *
 * createCartOrder 가 만든 cart_orders/{orderID} 스냅샷(서버 재계산 SSOT)을 신뢰원으로:
 *   1. used_paypal_orders 트랜잭션 락 (capturePaypalOrder 동일 — 이중청구 차단)
 *   2. PayPal 캡처 (멱등 헤더)
 *   3. ⚠️ capture 무결성 검증 (_shared/paypal-capture-verify.js — 단건과 공통 SSOT):
 *      amount(정수 minor) + currency + 개별 capture status + purchase-unit/capture cardinality.
 *      불일치 = 예약 미확정 + payment_reviews durable 격리 + 202(retryable:false).
 *   4. (검증 통과 시에만) 라인별 child booking doc batch + 부모 carts/{orderID}
 *   5. (검증 통과 시에만) 라인별 booking-processor fan-out (retryDocId=childOrderID)
 *
 * ⚠️ flag OFF(FEATURE_CART) = 404. v1 = 쿠폰 미지원(promoCode 거부 → PR#434 promo cap 이슈 자체 없음).
 *    부분 실패 = 결제 롤백 없음(운영자 정책) + 라인별 retry. 자동환불 안 함 = 운영자 판단.
 *    실 캡처는 운영자 실 PayPal e2e 로 검증 (자동 테스트는 주문생성/모킹까지).
 */
import { getPaypalAccessToken, resolveIsSandbox } from './_shared/paypal.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { featureEnabled } from './_shared/feature-flag.js';
import { triggerBookingProcessor } from './_shared/booking-processor-trigger.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { blockedTripStart } from './_shared/day-blocks.js';
import { notify } from './_shared/notify.js';
import { settleAlert } from './_shared/after-response.js';
import { alertPaymentError } from './_shared/payment-error-alert.js';
import { paymentAlertText, usdText } from './_shared/payment-alert-text.js';
import { followSeatAlert, hasNoSeat, isSettleRun, seatAlertName, seatCheckBroke, seatWaitPatch, settleWillFollow, watchForSecondPayment } from './_shared/payment-settle.js';
import { buildCartChildBookings, cartLineUsdAmounts } from './_shared/cart-capture.js';
import { confirmSlotLock, readSlotFields } from './_shared/slot-capacity.js';
import { dropPaidMemberLines, orderLineKeys, saysSignedIn } from './_shared/cart-checkout.js';
import { toMinorUnits, verifyCaptureIntegrity } from './_shared/paypal-capture-verify.js';
import { recordPaymentReview, buildPaymentReviewResponse } from './_shared/payment-review.js';
import { internalApiBase } from './_shared/internal-base-url.js';
import { FieldValue } from 'firebase-admin/firestore';
import {
  closeOver, closedAsOf, answerFromBooking, SEAT_FULL, refundedInFull, mayShowOrderDetails, withoutOrderDetails,
  isSameOrderProven, isOtherMember, mustHideContact, isGuestOrder, findLaterPaidOrder, waitsForOperator, seatStageHeld, paymentState, isLegacyOpenSnapshot, verifyBearerUid, validateIntent, acquirePaymentAttempt, reconcileCapture, endsWithoutPaypal, summarizeVerifiedCapture,
  persistBookingsAtomically, shouldDispatchRetry, releaseHeldIntents, holdUnpaidBookings, notTaken, wasRefused, makeRetryPersister, recordProcessorResult, updateAttempt,
  releaseAttemptClaim, discardAttempt, finalizeAttempt, pendingPaymentResponse, notCapturedResponse, withBackoff,
  resolveAbsentAttempt, orderVoidedResponse, fetchPaypalOrder, replaceAttemptIntent, isVoidTombstone, USED_ORDERS_COLLECTION,
} from './_shared/payment-fulfillment-recovery.js';

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, JSON_CORS); return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED'))); }

  // 🔴 켜기 전에 docs/KNOWN-RISKS.md §12 "장바구니를 켜기(FEATURE_CART) 전에 꼭 고칠 일"을 먼저 고친다.
  //   The settle sweep (2026-12-25) still finishes a cart that was charged before the switch went off.
  const settling = isSettleRun(req);
  if (!settling && !featureEnabled(process.env.FEATURE_CART)) {
    res.writeHead(404, JSON_CORS);
    return res.end(JSON.stringify(_err('Cart checkout not enabled', 'CART_DISABLED')));
  }

  // r22: claimed attempt not yet handed to the capture POST — an unexpected exception deletes an UNPROVEN request's record.
  const preCapture = { db: null, attempt: null, proven: false, orderID: null, mayCharge: false, trip: null };
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};
    const orderID = body.orderID;
    const userEmail = (body.userEmail || '').toLowerCase();
    if (!orderID) { res.writeHead(400, JSON_CORS); return res.end(JSON.stringify(_err('orderID is required', 'MISSING_FIELDS'))); }
    preCapture.orderID = orderID;

    // v1: 장바구니 쿠폰 미지원 — promoCode/couponDocId 거부. 쿠폰 없음 = global-promo cap(PR#434)
    // 이슈 자체가 없음(안전 단순화). 총액 쿠폰(운영자 결정#2)은 v2.
    if (body.promoCode || body.couponDocId) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('장바구니는 현재 쿠폰 미지원입니다 — 단독 결제를 이용해주세요.', 'CART_PROMO_UNSUPPORTED')));
    }

    const db = initAdminDb('captureCartOrder');
    preCapture.db = db;
    if (!db) throw new Error('Firestore unavailable — check FIREBASE_* env vars');

    // 0. cart_orders 스냅샷 로드 (서버 재계산 SSOT — 라인 amount + 합계 신뢰원).
    const snapSnap = await db.collection('cart_orders').doc(orderID).get();
    if (!snapSnap.exists) {
      // 안 낸 주문은 한 달 뒤 지워진다(privacy-retention-sweep). 닫힌 표시는 남아 있으니 "안 낸 주문"이라고 답해 그 브라우저를 풀어 준다.
      const closed = (await db.collection(USED_ORDERS_COLLECTION).doc(orderID).get()).data();
      if (isVoidTombstone(closed)) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(orderVoidedResponse({ orderID, flow: 'cart', reason: closed.reason })));
      }
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart order snapshot not found', 'NO_SNAPSHOT')));
    }
    const snapshot = snapSnap.data() || {};
    preCapture.trip = snapshot; // 뜻밖의 오류 알림에 날짜·금액을 적기 위한 것
    if (!Array.isArray(snapshot.lines) || snapshot.lines.length === 0) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart snapshot has no lines', 'EMPTY_SNAPSHOT')));
    }
    try {
      cartLineUsdAmounts(snapshot);
    } catch {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart amounts could not be verified. Please create a new order.', 'INVALID_CART_AMOUNTS')));
    }

    // Same-order authority: original checkout capability cookie or the authenticated owner. Proof gates reading or
    // replaying an EXISTING attempt (reconcile => 403 here; an existing record without proof => generic
    // DUPLICATE_ORDER via allowRecovery=false). A normal first capture needs no proof — cookie-blocking browsers
    // must still be able to pay (2026-10-20 payments review). Legacy snapshots (no digest/owner) stay open.
    const verifiedUid = await verifyBearerUid(req.headers && req.headers.authorization);
    /** 2027-01-02: 돈을 받았다는 답에는 이 주문의 줄 표를 함께 준다 — 화면은 그 줄만 장바구니에서 뺀다. 표에 손님 정보는 없다. */
    const withLines = (answer) => (answer && (answer.paymentCaptured === true || (answer.ok === true && answer.finalized !== false)) ? { ...answer, lines: orderLineKeys(snapshot) } : answer);
    /** 확정 답: 다른 회원이 물었으면 금액과 결제 번호를 빼고, 화면이 "내 예약이 확정됐다"고 하지 않게 알린다. */
    const confirmed = (answer) => withLines(otherMember ? { ...withoutOrderDetails(answer), otherMember: true } : answer);
    const sameOrderProven = isSameOrderProven({ req, flow: 'cart', orderID, snapshot, verifiedUid });
    // 2026-12-20: signed in as another member than the order's owner = same-order check only (same rule as the single flow).
    const otherMember = isOtherMember(snapshot, verifiedUid);
    // 2027-01-02: an order made signed out is not charged by a request that is signed in now — its lines may have moved into that member's
    //   cart and be in an order of another device (cart-checkout.js knows this order by the browser only). Nothing sent yet = it is closed.
    const signedInSince = !settling && !isLegacyOpenSnapshot(snapshot) && !snapshot.ownerUid && saysSignedIn(req, body);
    const reconcileOnly = body.reconcile === true || otherMember || signedInSince;
    if (body.reconcile === true && !sameOrderProven && !isLegacyOpenSnapshot(snapshot)) {
      res.writeHead(403, JSON_CORS);
      return res.end(JSON.stringify(_err('The original checkout session is required for this order', 'RECOVERY_AUTH_REQUIRED')));
    }
    if (otherMember && !sameOrderProven) {
      // One answer whether or not a record exists yet — see capturePaypalOrder (a "not captured" could start a second payment).
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }

    const isSandbox = resolveIsSandbox();
    if (isSandbox) console.warn('[captureCartOrder] SANDBOX MODE — 실제 결제 아님 (preview e2e)');
    // r19: the OAuth token is fetched only after the attempt record decided (a voided order => zero provider calls).

    // 1. Attempt record (used_paypal_orders lock + frozen intent + exclusive claim). Storage failure => capture 0.
    let intent;
    try {
      intent = validateIntent({ version: 1, body: { userEmail, lineCount: snapshot.lines.length }, uid: verifiedUid || null });
    } catch (intentErr) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(intentErr.message, intentErr.code || 'RECOVERY_INTENT_INVALID')));
    }
    /** 끝난 주문의 환불 사실은 그 주문의 손님에게만 말한다(같은 브라우저를 다른 사람이 쓸 수 있다). */
    const hideClosed = (answer, whose, later) => ((answer.code !== 'ORDER_CLOSED' && answer.reviewReason !== 'cancel_running') || mayShowOrderDetails({ snapshot, intent: whose, askerUid: verifiedUid, later }) ? answer : withoutOrderDetails(answer));
    const acquired = await acquirePaymentAttempt({
      db, orderID, flow: 'cart', environment: isSandbox ? 'sandbox' : 'live', requestKey: `${orderID}-cart-cap`, intent, userEmail, product: 'cart',
      createIfMissing: !reconcileOnly, allowRecovery: sameOrderProven, intentProven: sameOrderProven, // r22 S1
      adoptLegacy: !otherMember,
    });
    if (acquired.kind === 'voided') {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(orderVoidedResponse({ orderID, flow: 'cart', reason: (acquired.lock || {}).reason })));
    }
    // r19: read PayPal, then void in a transaction only if the record is still absent (resolveAbsentAttempt).
    //   r22: also the end of a same-order check that refused to replay an unproven input.
    const answerAbsent = async () => {
      const out = await resolveAbsentAttempt({
        db, orderID, flow: 'cart', environment: isSandbox ? 'sandbox' : 'live', proven: sameOrderProven,
        lookupOrder: async () => {
          const token = await getPaypalAccessToken(isSandbox);
          return fetchPaypalOrder({ baseUrl: token.baseUrl, accessToken: token.accessToken, orderID });
        },
      });
      if (out.alert) {
        await settleAlert(throttledTelegramAlert({
          key: `cart-absent-captured-${orderID}`, channel: 'admin', severity: 'critical',
          message: paymentAlertText(out.alert === 'booked-but-paypal-says-not-paid' ? 'bookedNotPaid' : 'paidNoRecord', { ref: orderID, trip: snapshot, tech: [out.alert] }),
          context: { orderID, reason: out.alert },
        }));
      }
      res.writeHead(out.status, JSON_CORS);
      return res.end(JSON.stringify(withLines(out.body)));
    };
    if (acquired.kind === 'absent') return answerAbsent();
    if (acquired.kind === 'unauthorized') {
      console.warn('[captureCartOrder] recovery refused without same-order proof:', orderID);
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }
    if (acquired.kind === 'finalized') {
      let stored = acquired.lock.finalResponse || { status: 200, body: _ok({ orderID, message: 'Cart booking already confirmed.' }) };
      try { stored = (await answerFromBooking({ db, orderID, flow: 'cart', lock: acquired.lock, childIDs: snapshot.lines.map((line, i) => `${orderID}__${line.lineId || `L${i}`}`) })) || stored; } catch (readErr) {
        console.warn('[captureCartOrder] bookings not readable on replay — answered as checking:', orderID, readErr.message);
        stored = { status: 202, body: pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState(acquired.lock) }) };
      }
      res.writeHead(stored.status || 200, JSON_CORS);
      return res.end(JSON.stringify(confirmed({ ...hideClosed(stored.body, acquired.lock.intent, true), replayed: true })));
    }
    if (acquired.kind === 'duplicate') {
      if (acquired.lock.reviewQuarantined === true) {
        const conflict = acquired.lock.voidConflict;
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(withLines(buildPaymentReviewResponse({ orderID,
          capture: conflict ? { purchase_units: [{ payments: { captures: [{ status: 'COMPLETED' }] } }] } : undefined,
        }))));
      }
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }
    if (acquired.kind === 'in_progress') {
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState(acquired.lock), inProgress: true })));
    }
    if (acquired.kind === 'cross_flow') {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('This order must be paid through single checkout', 'CROSS_FLOW_ORDER')));
    }
    if (acquired.kind === 'environment') {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order belongs to a different PayPal environment', 'ORDER_ENVIRONMENT_MISMATCH')));
    }
    const attempt = acquired.attempt;
    preCapture.attempt = attempt; preCapture.proven = sameOrderProven;
    const stages = (attempt.lock && attempt.lock.stages) || {};
    const unknownResponse = () => {
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN' })));
    };
    // r21: POST 전 기록(captureState 'none')을 이어받은 전체 capture 요청 = 새 시도 — 저장된 입력 대신 이 요청의 입력(단건과 같은 규칙).
    //   r22 S2: `intent` 필드 통째 교체 + intentProven. S1: 같은 주문 확인은 증명 없이 쓰인 입력을 재생하지 않는다 —
    //   POST 전 기록을 지우고 absent 경로(PayPal GET → 묘비/결제됨/UNKNOWN)로 끝낸다. 삭제 실패 = UNKNOWN.
    const noPostYet = !!attempt.recovering && (attempt.lock || {}).captureState === 'none';
    const beforePost = noPostYet && !reconcileOnly;
    // 🔴 2026-12-20: a record written before this change can hold ANOTHER member's input — never replayed (same rule as the single flow).
    const savedByOther = !!attempt.recovering && isOtherMember(snapshot, attempt.lock.intent && attempt.lock.intent.uid);
    if (savedByOther && !noPostYet) {
      if (attempt.lock.settleOpen === true) await updateAttempt(attempt, { settleOpen: false }).catch(() => {}); // the operator decides — not the settle sweep
      await releaseAttemptClaim(attempt);
      await settleAlert(throttledTelegramAlert({
        key: `cart-other-member-${orderID}`, channel: 'admin', severity: 'critical',
        message: paymentAlertText('otherMember', { ref: orderID, trip: snapshot, tech: ['OTHER_MEMBER'] }),
        context: { orderID },
      }));
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(withLines(pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState(attempt.lock), review: true }))));
    }
    //   r23: only an EXPLICIT false is unproven (pre-r22 records without the field replay like main). Cart inputs carry no coupon.
    if (noPostYet && reconcileOnly && (attempt.lock.intentProven === false || savedByOther)) {
      try { await discardAttempt(attempt, 'unproven-intent', { voidOrder: false }); } catch (delErr) {
        console.warn('[captureCartOrder] unproven input not deleted — answering UNKNOWN:', orderID, delErr.message);
        return unknownResponse();
      }
      preCapture.attempt = null;
      return answerAbsent();
    }
    if (beforePost) {
      try { await replaceAttemptIntent(attempt, { intent, userEmail, intentProven: true }); } catch (intentErr) {
        console.warn('[captureCartOrder] intent replace before POST failed — answering UNKNOWN:', orderID, intentErr.message);
        return unknownResponse();
      }
    }
    const savedEmail = attempt.recovering && !beforePost ? ((attempt.lock.intent.body && attempt.lock.intent.body.userEmail) || '') : userEmail;
    const bookingIDs = snapshot.lines.map((line, i) => `${orderID}__${line.lineId || `L${i}`}`);
    let accessToken; let PAYPAL_BASE_URL;
    try {
      if (!(await endsWithoutPaypal(attempt, bookingIDs).catch(() => false))) ({ accessToken, baseUrl: PAYPAL_BASE_URL } = await getPaypalAccessToken(isSandbox));
    } catch (tokenErr) {
      // no POST happened — r21: proven = release the claim (same-order retry); unproven = delete (no stranger's record left)
      if (sameOrderProven) await releaseAttemptClaim(attempt);
      else await discardAttempt(attempt, 'transient', { voidOrder: false }).catch(() => releaseAttemptClaim(attempt));
      throw tokenErr;
    }

    // 2. 캡처/대조 — unknown 은 락 유지 + 202, provider 가 증명한 미결제만 락 해제.
    const postCapture = async () => {
      const captureRes = await fetch(`${PAYPAL_BASE_URL}/v2/checkout/orders/${orderID}/capture`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'PayPal-Request-Id': `${orderID}-cart-cap`,
        },
        signal: AbortSignal.timeout(25_000),
      });
      const text = await captureRes.text();
      let body = null; let parseError = null;
      try { body = JSON.parse(text); } catch (e) { parseError = e.message; }
      return { status: captureRes.status, body, parseError };
    };
    preCapture.attempt = null; preCapture.mayCharge = true; // from here a capture POST may be sent
    // 2026-12-22 Astra 3rd/final review #1: a check of an order back from a browser record (lookupOnly), or after this browser paid
    //   another cart order later, only looks this one up (see capturePaypalOrder).
    const lookupOnly = body.reconcile === true && body.lookupOnly === true;
    const laterPaid = body.reconcile === true && !lookupOnly && !(attempt.lock && attempt.lock.captureVerified)
      ? await findLaterPaidOrder({ db, req, flow: 'cart', orderID, snapshot })
      : null;
    if (laterPaid) console.warn('[captureCartOrder] same-order check after a later cart payment — lookup only:', orderID, laterPaid);
    // 주문을 만든 뒤 운영자가 막은 날이 하나라도 있으면 청구하지 않는다(단건 capturePaypalOrder 와 같은 규칙).
    const blockedTrip = async () => {
      for (const line of snapshot.lines) {
        const day = await blockedTripStart(db, line.booking || {});
        if (day) return day;
      }
      return null;
    };
    const refuseCharge = async () => (await blockedTrip() ? 'DATE_UNAVAILABLE' : null);
    // 결제된 줄을 회원 장바구니에서 지운다 — 다른 기기에도 남지 않게. 못 지워도 그 줄은 다시 낼 수 없다(cart-checkout.js).
    const dropPaid = () => dropPaidMemberLines({ db, uid: snapshot.ownerUid, snapshot })
      .catch((e) => console.warn('[captureCartOrder] paid cart lines not removed — the screen hides them:', orderID, e.message));
    const reconciled = await reconcileCapture({ attempt, orderID, baseUrl: PAYPAL_BASE_URL, accessToken, postCapture, forbidPost: lookupOnly || signedInSince || !!laterPaid, refuseCharge, settling, bookingIDs });
    if (reconciled.state === 'not_captured') {
      // r19: tombstone (claim-checked). A failed void is never answered NOT_CAPTURED — UNKNOWN keeps the lock.
      //   r20: tombstone only with same-order proof; without it the attempt is just deleted (orderID alone voids nothing).
      try { await discardAttempt(attempt, reconciled.reason, { voidOrder: sameOrderProven }); } catch (voidErr) {
        console.warn('[captureCartOrder] void tombstone not written — answering UNKNOWN:', orderID, voidErr.message);
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN' })));
      }
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(notCapturedResponse({ orderID, flow: 'cart', reason: reconciled.reason })));
    }
    if (reconciled.state !== 'captured' && reconciled.noPost && !sameOrderProven && (attempt.lock || {}).captureState === 'none') {
      // r23: nothing was sent to PayPal ('posted' write failed) — an unproven request's record is deleted, not kept as 'unknown'.
      //   Only a record that never POSTed ('none' at claim); an older 'posted'/'unknown' record may have a POST in flight.
      try {
        await discardAttempt(attempt, 'post-not-sent', { voidOrder: false });
        // r24: main 과 같은 202 CAPTURE_UNKNOWN 모양(화면엔 기존 '확인 중' 패널만). 기록 삭제는 위 그대로.
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN' })));
      } catch (delErr) {
        console.warn('[captureCartOrder] unproven POST-less record not deleted — answering UNKNOWN:', orderID, delErr.message);
      }
    }
    if (reconciled.state !== 'captured') {
      const paidBefore = !!(attempt.lock || {}).captureVerified; // 돈은 받은 것을 봤고, 지금도 그대로인지만 못 봤다
      const moneyMovedAs = reconciled.moneyMovedAs || (attempt.lock || {}).moneyMovedAs; // 이번에 PayPal 이 답하지 않았으면 지난번에 본 것
      console.error('[captureCartOrder] capture result UNKNOWN — lock retained:', orderID, reconciled.reason);
      await updateAttempt(attempt, { ...(reconciled.sent && !paidBefore ? { captureState: 'unknown' } : {}), lastUnknownReason: reconciled.reason || 'unknown', lastUnknownAtMs: Date.now(), ...(reconciled.moneyMovedAs ? { moneyMovedAs: reconciled.moneyMovedAs } : {}) }).catch(() => {});
      if (reconciled.moneyMovedAs) await holdUnpaidBookings({ db, attempt, bookingIDs, timestamp: FieldValue.serverTimestamp() }).catch((e) => console.error('[captureCartOrder] unpaid bookings not held:', orderID, e.message));
      await releaseAttemptClaim(attempt);
      if (laterPaid || !(settling || await settleWillFollow(db, orderID))) await settleAlert(throttledTelegramAlert({
        key: `cart-capture-unknown-${orderID}`, channel: 'admin', severity: 'warning',
        message: paymentAlertText(moneyMovedAs ? 'paidMoneyGone' : !paidBefore ? 'paymentUnknown' : attempt.lock.bookingDurable ? 'afterPaymentStuck' : 'bookingNotSaved', { ref: orderID, trip: snapshot, tech: ['CAPTURE_UNKNOWN', reconciled.reason] }),
        context: { orderID, reason: reconciled.reason },
      }));
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', ...(paidBefore && !moneyMovedAs ? paymentState(attempt.lock) : { paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: !!moneyMovedAs }) })));
    }
    const capture = reconciled.capture || null;
    const stored = reconciled.verified || null;

    const captureNode = capture && capture.purchase_units && capture.purchase_units[0]
      && capture.purchase_units[0].payments && capture.purchase_units[0].payments.captures
      && capture.purchase_units[0].payments.captures[0];
    const payerEmail = stored ? stored.payerEmail : ((capture.payer && capture.payer.email_address) || '');
    const payerName = stored ? stored.payerName : `${(capture.payer && capture.payer.name && capture.payer.name.given_name) || ''} ${(capture.payer && capture.payer.name && capture.payer.name.surname) || ''}`.trim();
    const capturedUsd = stored ? stored.amountValue : ((captureNode && captureNode.amount && captureNode.amount.value) || '');
    const captureID = stored ? stored.captureID : ((captureNode && captureNode.id) || '');

    // 3. ⚠️ capture 무결성 검증 (money-critical) — amount(정수 minor) + currency +
    //    개별 capture status + purchase-unit/capture cardinality 를 스냅샷과 대조.
    //
    //    이전 동작: 금액만 parseFloat 비교하고, 불일치해도 Telegram alert 만 쏘고 CONFIRMED 로
    //      **그대로 진행**했다 → 결제와 다른 예약이 확정 + 알림 유실 시 사고 은폐(Telegram=SSOT 아님).
    //    현재: 불일치 = 예약 확정·fan-out 중단 + durable payment_reviews 격리 + 202(재시도 금지).
    //      돈은 이미 캡처됐으므로 일반 실패로 버리지 않는다(사용자 재결제 = 이중청구).
    //      자동환불도 하지 않는다 — 운영자 판단(cocotrip-money-safety).
    const expectedMinor = toMinorUnits(snapshot.usdAmount, 'USD');
    if (!stored && attempt.recovering && refundedInFull(reconciled, expectedMinor)) {
      // 예약을 저장하기 전에 이미 전액 돌려드린 결제 — 예약도 알림도 없다(단건과 같음).
      console.warn('[captureCartOrder] refunded before a booking was made — closed:', orderID);
      const closedBody = await closeOver(attempt, { orderID, flow: 'cart', finalOutcome: 'refunded_before_booking', closedAs: 'refunded' });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(hideClosed(closedBody, intent, true)));
    }
    const verdict = stored
      ? { ok: !stored.pending, pending: stored.pending, code: stored.pending ? 'CAPTURE_PENDING' : undefined, detail: 'replayed verified capture', captureID, amountMinor: stored.amountMinor, currency: stored.currency }
      : verifyCaptureIntegrity({ capture, expectedAmountMinor: expectedMinor, expectedCurrency: 'USD' });
    if (verdict.pending) {
      // 🔴 PENDING = PayPal 리스크 홀드 / eCheck = 정상 결제 흐름 (금액·통화는 이미 정합).
      //   격리하면 booking doc 이 없어 홀드 해제 webhook 이 예약을 못 찾음 → 돈만 정산되고 예약 없음.
      //   → 기존대로 예약 확정 진행하고 정산 대기만 기록/알림.
      console.warn('[captureCartOrder] capture PENDING (정산 대기) — 예약 진행:', orderID, verdict.detail);
      if (!attempt.lock.heldToldAtMs) await settleAlert(throttledTelegramAlert({
        key: `cart-capture-pending-${orderID}`,
        channel: 'admin',
        severity: 'warning',
        message: paymentAlertText('paymentHeld', { ref: orderID, trip: snapshot, tech: [captureID, verdict.code, verdict.detail] }),
        context: { orderID, captureID, code: verdict.code },
      }));
      await updateAttempt(attempt, { heldToldAtMs: Date.now() }).catch(() => {});
    } else if (!verdict.ok) {
      // durable 기록이 최우선 — 캡처된 돈의 유일한 SSOT.
      let reviewRecorded = false;
      try {
        await recordPaymentReview({
          db, serverTimestamp: FieldValue.serverTimestamp(),
          flow: 'cart', orderID, verdict, capture,
          expectedAmountMinor: expectedMinor, expectedCurrency: 'USD',
          userEmail: savedEmail, payerEmail,
          // 운영자 해결에 필요 — cart 는 라인 구성이 스냅샷에 있으므로 참조만 남긴다.
          bookingPayload: { snapshotRef: `cart_orders/${orderID}`, lineCount: Array.isArray(snapshot.lines) ? snapshot.lines.length : 0, totalKRW: snapshot.totalKRW ?? null },
        });
        await db.collection('cart_orders').doc(orderID).set(
          { status: 'payment_review', captureID, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
        reviewRecorded = true;
      } catch (reviewErr) {
        console.error('[captureCartOrder] payment_review 기록 실패 (캡처된 돈의 durable 기록 없음):', reviewErr);
      }
      // ⚠️ await 필수 — 서버리스는 res.end() 후 정지 가능. fire-and-forget 이면 review 기록까지
      //   실패한 최악의 경우 돈만 나가고 기록도 알림도 0. key 는 주문별(상수 key = 다른 주문 억제).
      await throttledTelegramAlert({
        key: `cart-capture-mismatch-${orderID}`,
        channel: 'admin',
        severity: 'critical',
        message: paymentAlertText(!reviewRecorded ? 'paymentMismatchNoRecord' : captureNode?.status === 'COMPLETED' ? 'paymentMismatch' : 'paymentMismatchUnpaid', {
          ref: orderID, trip: snapshot,
          facts: [['받은 금액', captureNode?.status === 'COMPLETED' && captureNode.amount?.currency_code === 'USD' ? usdText(captureNode.amount.value) : '']],
          tech: [captureID, verdict.code, verdict.detail, captureNode?.status || 'NO_STATUS'],
        }),
        context: { orderID, captureID, code: verdict.code, reviewRecorded },
      }).catch((e) => { console.error('[captureCartOrder] mismatch 알림 실패:', e?.message); });
      await updateAttempt(attempt, { status: 'captured', captureState: 'captured', reviewQuarantined: true, captureID, claimUntil: 0, settleOpen: false, moneyMovedAs: notTaken(capture) }).catch(() => {});

      if (captureNode?.status === 'COMPLETED') await dropPaid();
      // 202 Accepted — 예약 미확정. retryable:false (재결제 = 이중청구).
      // paymentCaptured 는 실제 capture status 파생 (돈 안 움직인 verdict 에 "결제됨" 이라 하지 않음).
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(withLines(buildPaymentReviewResponse({ orderID, capture }))));
    }

    // 4. 라인별 child booking doc batch + 부모 carts/{orderID} + cart_orders status.
    const children = buildCartChildBookings(orderID, snapshot, { payerEmail, payerName, userEmail: savedEmail, captureID });
    // 🔴 Mandatory durable boundary (ghost-booking fix 버그헌트 #4 + 2026-10-10 recovery): parent carts doc,
    //   cart_orders status, EVERY stable child `${orderID}__${lineId}` and each child's processor retry intent
    //   commit in ONE transaction. Failure => 202 finalized:false, no fan-out; same-order replay repairs it.
    const captureVerified = stored || summarizeVerifiedCapture({ verdict, capture, payerEmail, payerName, amountValue: capturedUsd, captureID });
    const rawCapturePayload = { captureID, amount: (captureNode && captureNode.amount) || (stored ? { value: stored.amountValue, currency_code: stored.currency } : null), status: capture ? (capture.status || '') : stored.orderStatus };
    const persisted = await withBackoff(() => persistBookingsAtomically({
      db, attempt, timestamp: FieldValue.serverTimestamp(), lockPatch: { captureVerified, captureID },
      bookings: children.map((child) => ({
        orderID: child.childOrderID, payload: child.processorPayload, source: 'captureCartOrder',
        doc: {
          ...child.bookingDoc, rawCapturePayload,
          // Match single capture proof; replay must never grant it to an already quarantined order.
          paymentVerified: !!(verdict.ok || verdict.pending) && attempt.lock.reviewQuarantined !== true
            && String(snapshot.status || '').toUpperCase() !== 'PAYMENT_REVIEW',
          // 🔴 2026-07-29: 이 예약이 어느 PayPal 환경에서 만들어졌는지 (환경 교차 웹훅 차단 근거).
          paypalEnvironment: isSandbox ? 'sandbox' : 'live',
          createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        },
      })),
      parents: [
        { ref: db.collection('carts').doc(orderID), onlyIfMissing: true, data: {
          orderID, captureID, status: 'CONFIRMED',
          totalKRW: snapshot.totalKRW, usdAmount: snapshot.usdAmount, usdRate: snapshot.usdRate,
          lineCount: children.length, payerEmail, userEmail: savedEmail,
          payerMatchEmail: typeof payerEmail === 'string' ? payerEmail.trim().toLowerCase() : '', // 2026-12-23: 찾기 전용 소문자 사본(capturePaypalOrder 와 같은 칸)
          createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        } },
        { ref: db.collection('cart_orders').doc(orderID), data: { status: 'captured', captureID, capturedAt: FieldValue.serverTimestamp() } },
      ],
    }));
    const batchOk = persisted.ok;
    if (!batchOk) {
      const batchErr = persisted.error || new Error('unknown');
      await updateAttempt(attempt, { status: 'captured', captureState: 'captured', captureVerified, captureID }).catch(() => {});
      await releaseAttemptClaim(attempt);
      if (!(settling || await settleWillFollow(db, orderID))) await settleAlert(throttledTelegramAlert({
        key: `cart-bookings-write-fail-${orderID}`,
        channel: 'admin',
        severity: 'critical',
        message: paymentAlertText('bookingNotSaved', { ref: orderID, trip: snapshot, tech: [captureID, (batchErr.message || 'unknown').slice(0, 250)] }),
        context: { orderID, captureID, source: 'captureCartOrder' },
      }));
      console.error('[captureCartOrder] mandatory persistence failed → fan-out 스킵(유령예약 방지):', orderID);
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState({ captureVerified, stages, seatToldAtMs: attempt.lock.seatToldAtMs }) })));
    }
    await dropPaid();
    // 돈을 받은 예약이 막힌 날에 걸렸으면 예약은 그대로 두고 운영자에게 알린다.
    const paidOnBlocked = await blockedTrip();
    if (paidOnBlocked) {
      await settleAlert(throttledTelegramAlert({
        key: `day-blocked-after-capture-${orderID}`, channel: 'admin', severity: 'high',
        message: paymentAlertText('paidOnBlockedDay', { ref: orderID, trip: snapshot, facts: [['날짜', paidOnBlocked]], tech: ['DAY_BLOCKED'] }),
        context: { orderID, source: 'captureCartOrder' },
      }).catch((alertErr) => console.error('[captureCartOrder] blocked-day alert failed:', alertErr.message)));
    }
    const markStage = (stage, patch) => updateAttempt(attempt, { stages: { [stage]: { ...patch, atMs: Date.now() } } });

    // 5-1. 🔴 2026-08-08 투어 슬롯 정원 확정 (단건 capturePaypalOrder 형제 경로) — runs BEFORE the held
    //    intents are released so the cron can never dispatch a line while mandatory checks are still settling.
    //   createCartOrder 가 올려둔 pending 을 confirmed 로 넘긴다. 예약 doc 저장 성공(batchOk)
    //   뒤에만 — 예약이 없는데 좌석만 차지하면 정원이 영구 오염된다(단건 bookingWriteOk 게이트 동형).
    //   slot 필드가 없는 라인(차터 등)은 readSlotFields 가 null → 스킵 = 기존 동작.
    //   실패해도 응답은 성공이다 — 돈은 이미 캡처됐고 예약도 확정됐다. 운영자 알림으로 남긴다.
    const fullLines = []; // 자리가 없던 줄 — 그 줄만 확인 메일을 멈춘다
    const seatTold = []; // 그 줄의 알림이 갔는가
    let seatBroke = false;
    let seatWaits = false; // 남은 자리를 다른 손님이 결제하는 중인 줄이 있다 — 다른 줄은 마저 확정하고 기다린다
    // 알림이 다 갔으면 적는다(스윕이 다시 알리지 않는다). 지난 실행에서 알린 줄은 이미 적혀 있다. 하나라도 못 갔으면 비워 둬 스윕이 알린다.
    const noteSeatTold = async () => {
      if (!seatTold.length) return;
      const allSent = (await Promise.all(seatTold)).every((sent) => sent && sent.ok && sent.alerted);
      const earlierTold = seatTold.length === fullLines.length || !!(attempt.lock || {}).seatToldAtMs;
      await updateAttempt(attempt, { seatToldAtMs: allSent && earlierTold ? Date.now() : null });
    };
    if (batchOk) {
      for (const [index, line] of snapshot.lines.entries()) {
        const slot = readSlotFields(line && line.booking);
        if (!slot) continue;
        const stageKey = `slot_${line.lineId || 'L0'}`;
        if (stages[stageKey] && stages[stageKey].state === 'failed' && seatStageHeld(stages[stageKey])) fullLines.push(`${orderID}__${line.lineId || `L${index}`}`);
        // 2026-12-25: an unfinished line is run again — confirmSlotLock(lineKey) counts one order's line once.
        if (stages[stageKey] && stages[stageKey].state !== 'started') continue;
        const marked = await withBackoff(() => markStage(stageKey, { state: 'started' }));
        if (!marked.ok && marked.error?.code === 'CLAIM_LOST') continue; // another worker owns this order and confirms its seats
        try {
          // 단건과 같다: 잠깐의 저장 오류만 다시 하고, 정해진 답(SLOT_*)은 다시 묻지 않는다.
          const confirmedSeat = await withBackoff(async () => {
            try {
              return await confirmSlotLock({
                adminDb: db,
                tourId: slot.tourId,
                date: slot.date,
                slotId: slot.slotId,
                pax: slot.pax,
                capacity: slot.capacity,
                orderId: orderID,
                lineKey: stageKey,
                bookingId: `${orderID}__${line.lineId || `L${index}`}`,
                lockKey: slot.lockKey,
                late: settling || attempt.recovering,
              });
            } catch (error) {
              if (String(error?.code || '').startsWith('SLOT_')) return { refused: error };
              throw error;
            }
          });
          if (!confirmedSeat.ok) throw confirmedSeat.error;
          if (confirmedSeat.value?.refused) throw confirmedSeat.value.refused;
          console.log('[captureCartOrder] slot confirmed:', { orderID, tourId: slot.tourId, date: slot.date, slot: slot.slotId, pax: slot.pax });
          await markStage(stageKey, { state: 'completed', code: '' }).catch(() => {});
        } catch (slotErr) {
          let code = slotErr.code || 'SLOT_CONFIRM_FAILED';
          console.error('[captureCartOrder] slot confirm failed:', code, slotErr.message);
          if (code === 'SLOT_HELD_BY_OTHER') { // 단건과 같다: 남은 자리를 다른 손님이 결제하는 중 — 길어야 10분 뒤 스윕이 이어서 정한다
            if (!(settling || await settleWillFollow(db, orderID))) await settleAlert(throttledTelegramAlert({
              key: `cart-slot-confirm-${code}-${orderID}-${stageKey}`, channel: 'admin', severity: 'high',
              message: paymentAlertText('seatNotConfirmed', { ref: orderID, trip: { productType: line.productType }, facts: [['날짜', slot.date]], tech: [code, line.lineId] }), context: { orderID, code },
            }));
            seatWaits = true;
            continue;
          }
          if (seatCheckBroke(code) && (settling || await settleWillFollow(db, orderID))) { seatBroke = true; continue; } // 단건과 같다: 저장 오류는 스윕이 다시 한다
          if (seatCheckBroke(code) && seatStageHeld(stages[stageKey])) code = stages[stageKey].code; // as in the single flow: "no seat" never turns into "confirmed"
          // Before the alert, as in the single flow. This line's alert is not out yet, also when another line's was (seatToldAtMs).
          const noSeat = hasNoSeat(code);
          const noted = noSeat ? await withBackoff(() => updateAttempt(attempt, { stages: { [stageKey]: { state: 'started', code, atMs: Date.now() } }, seatToldAtMs: null })) : { ok: true };
          if (noSeat) fullLines.push(`${orderID}__${line.lineId || `L${index}`}`);
          if (!noted.ok && (settling || await settleWillFollow(db, orderID))) { seatBroke = true; continue; } // 표시를 못 적었으면 아직 알리지 않는다: 스윕이 다시 하고 그때 알린다
          const telling = throttledTelegramAlert({
            key: `cart-slot-confirm-${code}-${orderID}-${stageKey}`,
            channel: 'admin',
            severity: 'critical',
            message: paymentAlertText(seatAlertName(code), {
              ref: orderID, trip: { productType: line.productType }, facts: [['날짜', slot.date], ['인원', `${slot.pax}명 (정원 ${slot.capacity}명)`]],
              tech: [code, line.lineId, `${slot.tourId} / ${slot.slotId}`, (slotErr.message || '').slice(0, 200)],
            }),
            context: { orderID, lineId: line.lineId || null, tourId: slot.tourId, date: slot.date, slotId: slot.slotId, pax: slot.pax, capacity: slot.capacity, code },
          });
          if (noSeat) seatTold.push(telling);
          await settleAlert(telling);
          await markStage(stageKey, { state: 'failed', code }).catch(() => {}); // after the alert, as in the single flow
        }
      }
    }

    await settleAlert(noteSeatTold());
    if (seatWaits || seatBroke) {
      if (seatWaits) await updateAttempt(attempt, seatWaitPatch(attempt.lock)).catch(() => {});
      await releaseAttemptClaim(attempt);
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(withLines({ ...pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState({ captureVerified }), review: fullLines.length > 0 || waitsForOperator(attempt.lock) }), reviewReason: seatWaits ? 'seat_wait' : 'seat_check' })));
    }

    // 5. 라인별 booking-processor fan-out (payload.orderID=childOrderID, retryDocId=childOrderID). Held intents
    //    are opened in one transaction only now; a failed release keeps every line non-runnable (202, replay
    //    releases). Only runnable lines dispatch; persisters never reset attempts or terminal states.
    const siteUrl = internalApiBase();
    const timestamp = FieldValue.serverTimestamp();
    let retryStatus;
    try {
      retryStatus = await releaseHeldIntents({ db, attempt, timestamp, holdForSeat: fullLines, intents: children.map((child) => ({ retryDocId: child.retryDocId, bookingId: child.childOrderID })) });
    } catch (releaseErr) {
      console.error('[captureCartOrder] held intent release failed — fan-out skipped (202):', releaseErr.message);
      if (releaseErr.code !== 'CLAIM_LOST') await releaseAttemptClaim(attempt);
      // 모든 줄이 취소됐거나 취소하는 중이면 "예약을 저장하는 중"이라고 하지 않는다.
      const now = releaseErr.code === 'BOOKING_CHANGING' ? await answerFromBooking({ db, orderID, flow: 'cart', lock: { ...attempt.lock, captureVerified }, childIDs: bookingIDs }).catch(() => null) : null;
      res.writeHead(202, JSON_CORS);
      if (now && now.body.reviewReason === 'cancel_running') return res.end(JSON.stringify(hideClosed(now.body, intent, attempt.recovering)));
      return res.end(JSON.stringify(withLines({ ...pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState({ captureVerified }), review: fullLines.length > 0 || waitsForOperator(attempt.lock) }), reviewReason: releaseErr.code === 'CLAIM_LOST' ? 'claim_lost' : 'intent_release_failed' })));
    }
    const stoppedLines = children.filter((child) => retryStatus[child.retryDocId] === 'stopped');
    if (stoppedLines.length > 0) {
      console.warn('[captureCartOrder] stopped child bookings not dispatched:', orderID, stoppedLines.map((c) => c.childOrderID));
      // 멈춘 예약의 몫만 적는다 — 장바구니 전체 금액을 적으면 정상 예약까지 환불할 수 있다.
      const sum = (pick) => stoppedLines.reduce((total, c) => total + (Number(pick(c)) || 0), 0);
      if (!wasRefused(attempt.lock)) await settleAlert(throttledTelegramAlert({ // PayPal 이 거절해 돈이 없으면 돌려줄 것도 없다
        key: `cart-booking-stopped-at-release-${orderID}`, channel: 'admin', severity: 'high',
        message: paymentAlertText(stoppedLines.length < children.length ? 'paidOnStoppedCartItem' : 'paidOnStoppedBooking', {
          ref: orderID,
          trip: { lines: stoppedLines.map((c) => ({ booking: { dateStart: c.bookingDoc.tourDate } })), amountUSD: sum((c) => c.bookingDoc.amountUSD), amountKRW: sum((c) => c.amountKRW) },
          facts: [['장바구니', stoppedLines.length < children.length ? `${children.length}건 가운데 ${stoppedLines.length}건이 멈췄어요. 위 금액은 멈춘 것만이에요` : '']],
          tech: ['BOOKING_STOPPED', stoppedLines.map((c) => c.lineId).join(', ')],
        }),
        context: { orderID },
      }));
    }
    if (stoppedLines.length === children.length) {
      const over = await answerFromBooking({ db, orderID, flow: 'cart', lock: attempt.lock, childIDs: children.map((child) => child.childOrderID) }).catch(() => null);
      const stoppedBody = await closeOver(attempt, { orderID, flow: 'cart', finalOutcome: 'booking_stopped', closedAs: (over && over.body.closedAs) || 'cancelled' });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(hideClosed(stoppedBody, intent, attempt.recovering)));
    }
    //   A settle run only opens the intents: processor-retry-sweep sends them (it does not fit in the cron's time).
    if (!settling) await Promise.allSettled(children.filter((child) => shouldDispatchRetry(retryStatus[child.childOrderID])).map(async (child) => {
      const result = await triggerBookingProcessor({
        db, siteUrl, payload: child.processorPayload, source: 'captureCartOrder', notify, retryDocId: child.retryDocId,
        persistRetry: makeRetryPersister({ db, timestamp }),
      });
      await recordProcessorResult({ db, orderID: child.childOrderID, retryDocId: child.retryDocId, result, timestamp }).catch((e) => {
        console.error('[captureCartOrder] processor state persist failed:', child.childOrderID, e.message);
      });
    }));

    if (children.some((child) => retryStatus[child.retryDocId] === SEAT_FULL)) {
      // 자리가 없는 줄이 있다 — 장바구니 전체를 "확정"이라고 하지 않는다(단건과 같다). 자리가 있는 줄의 확인 메일은 위에서 나갔다.
      const seatBody = { ...pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState({ captureVerified }), review: true }), reviewReason: SEAT_FULL };
      await finalizeAttempt(attempt, { ...(attempt.recovering ? watchForSecondPayment() : {}), ...followSeatAlert(), finalOutcome: SEAT_FULL, finalResponse: { status: 202, body: seatBody } }).catch(() => {});
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(withLines(seatBody)));
    }

    // 6. 응답 (+ minimal replay record for later authorized same-order calls — no contact data).
    const successBody = _ok({
      // 2026-12-22 (Astra re-review #5): a guest order's payer goes to the first answer only, never to a later recovery.
      orderID, captureID, ...(mustHideContact(snapshot, verifiedUid, attempt.recovering && !beforePost ? attempt.lock.intent : intent)
        || (attempt.recovering && isGuestOrder(snapshot, attempt.recovering && !beforePost ? attempt.lock.intent : intent)) ? {} : { payerEmail, payerName }),
      lineCount: children.length,
      amount: capturedUsd, currency: 'USD',
      message: '장바구니 예약이 확정되었습니다. 상품별 확인 이메일을 발송 중입니다.',
    });
    successBody.finalized = true;
    await finalizeAttempt(attempt, {
      ...(attempt.recovering ? watchForSecondPayment() : {}),
      finalOutcome: 'confirmed',
      finalResponse: { status: 200, body: { ok: true, finalized: true, data: { orderID, lineCount: children.length, amount: capturedUsd, currency: 'USD', message: 'Cart booking confirmed.' } } },
    }).catch((e) => { console.error('[captureCartOrder] finalize marker failed (bookings durable; replay-safe):', e.message); });
    res.writeHead(200, JSON_CORS);
    res.end(JSON.stringify(confirmed(successBody)));
  } catch (err) {
    console.error('[captureCartOrder] Error:', err);
    if (preCapture.attempt && !preCapture.proven) {
      await discardAttempt(preCapture.attempt, 'unproven-exception', { voidOrder: false })
        .catch((e) => console.warn('[captureCartOrder] unproven attempt cleanup failed:', e.message));
    }
    const beforeMoney = !preCapture.mayCharge && !preCapture.proven;
    await alertPaymentError(err, {
      quiet: settling || await settleWillFollow(preCapture.db, preCapture.orderID),
      source: 'captureCartOrder', alert: beforeMoney ? 'errorBeforeCharge' : 'errorWhileCharging', ref: preCapture.orderID, trip: preCapture.trip, beforeMoney,
    });
    // r22 S3: fixed text — the original message stays in the log only.
    res.writeHead(500, JSON_CORS);
    res.end(JSON.stringify(_err('Payment could not be processed right now — please try again or contact us.', 'INTERNAL_ERROR')));
  }
}
