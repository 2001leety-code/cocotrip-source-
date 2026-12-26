/**
 * Cron: 끝나지 않은 환불을 사이트가 스스로 끝낸다 (2026-12-25, 5분마다).
 *
 * 운영자: "저런 알림 안 오게 해야 되는 게 먼저 아닌가" — 환불 답이 끊기면 예약이 잠긴 채 운영자가 PayPal 을 봐야 했다.
 * 이제 PayPal 에 물어보고 우리 기록을 맞춘다. 사람을 부르는 것은 정한 시간 안에 못 끝냈을 때뿐이다.
 *
 * 돈에 대한 규칙
 *   - 새 환불을 만들지 않는다. 손님이나 운영자가 이미 요청한 환불만 다루고, 다시 보낼 때는 저장해 둔 같은 멱등키·같은 본문이다.
 *   - 다시 보내기 전에 반드시 PayPal 에서 환불이 없는 것을 본다. 못 보면 보내지 않는다.
 *   - 요청 뒤 하루가 지났거나 운영자에게 알린 뒤에는 보내지 않고 보기만 한다(운영자가 손으로 환불했을 수 있다).
 *   - 상태는 CANCELING·REFUND_UNKNOWN 일 때만 바꾼다(CAS). 웹훅이 먼저 적었으면 그 기록을 둔다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { getPaypalAccessToken, resolveIsSandbox } from '../_shared/paypal.js';
import { refundPaypalCapture } from '../_shared/paypal-refund.js';
import { noticeRef, paidMinor, refundCallArgs } from '../_shared/refund-request.js';
import { refundMailTo } from '../_shared/refund-mail-to.js';
import { toMinorUnits } from '../_shared/paypal-capture-verify.js';
import { buildFullRefundProof, mergeFullRefundProof, provenFullRefundID } from '../_shared/payment-fulfillment-recovery.js';
import { releaseSlotForCanceledOrder } from '../_shared/slot-capacity.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { paymentAlertText } from '../_shared/payment-alert-text.js';
import { productDisplayLabel } from '../_shared/pricing.js';
import { notify } from '../_shared/notify.js';
import { tellDriverOfChange } from '../_shared/driver-change-notice.js';
import { captureError } from '../_shared/sentry.js';
import { buildManualPaymentEmail } from '../_shared/manual-payment-emails.js';
import { sendEmail } from '../_send-email.js';
import { sendRefundTelegram } from '../cancelBooking.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 처음 요청(함수 한도 30초)이 확실히 끝난 뒤에만 손댄다. */
export const LOOK_AFTER_MS = 2 * MINUTE;
/** 이때까지 못 끝내면 운영자에게 알린다. */
export const ALERT_AFTER_MS = 20 * MINUTE;
/** PayPal 은 환불의 같은 PayPal-Request-Id 를 45일까지 같은 요청으로 본다(developer.paypal.com/api/rest/reference/idempotency). 하루는 그 안이다. */
export const RESEND_WINDOW_MS = DAY;
/** PayPal 이 "처리 중" 이라고 한 환불은 은행이 며칠 걸린다 — 한 시간마다 보고, 7일이 지나면 알린다. */
export const SLOW_LOOK_MS = 60 * MINUTE;
export const PENDING_ALERT_AFTER_MS = 7 * DAY;
const LEASE_MS = 90_000; // cron-runner 한도 60초보다 길다
const MAX_BATCH = 20;
const START_BUDGET_MS = 25_000; // 한 건이 PayPal 을 두 번 부를 수 있어 이 뒤엔 새로 시작하지 않는다
const LOOKUP_TIMEOUT_MS = 10_000;

const SWEEP_FAILED = 'settle-sweep'; // 이 스윕이 적은 환불 실패(웹훅이 적은 것은 웹훅이 알린다)
const OPEN = ['CANCELING', 'REFUND_UNKNOWN'];
const REFUND_WRITTEN = ['CANCELED', 'REFUNDED'];
/** 환불이 예약에 적혔는가. 일부 환불을 요청했으면 웹훅이 PARTIALLY_REFUNDED 로 먼저 적는다. */
const isWritten = (booking) => REFUND_WRITTEN.includes(booking.status);
const partlyWritten = (booking, request) => booking.status === 'PARTIALLY_REFUNDED' && request.refundUSD != null;
const upper = (value) => String(value || '').toUpperCase();
const wantedMinor = (booking, request) => (request.refundUSD == null ? paidMinor(booking) : toMinorUnits(request.refundUSD, 'USD'));

async function paypalGet(path, isSandbox) {
  const { accessToken, baseUrl } = await getPaypalAccessToken(isSandbox);
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (!response.ok) throw Object.assign(new Error(`lookup-http-${response.status}`), { httpStatus: response.status });
  const body = await response.json();
  if (!body || typeof body !== 'object') throw new Error('lookup-unreadable');
  return body;
}

/**
 * PayPal 이 아는 이 결제의 환불. 읽기만 한다.
 *   { state:'refunded', refund } 요청한 금액 그대로의 환불이 하나 있다(COMPLETED 또는 PENDING). 번호를 못 본 전액 환불은 refund.id = ''
 *   { state:'none' }             결제는 그대로고 살아 있는 환불이 없다
 *   { state:'odd' }              환불이 있는데 요청과 다르다 → 사람이 봐야 한다
 *   { state:'unknown', reason }  못 봤다
 */
export async function lookUpRefund({ orderID, booking, request }) {
  try {
    const order = await paypalGet(`/v2/checkout/orders/${encodeURIComponent(orderID)}`, request.environment === 'sandbox');
    const payments = (Array.isArray(order.purchase_units) ? order.purchase_units : []).map((unit) => (unit && unit.payments) || {});
    const captures = payments.flatMap((p) => p.captures || []);
    let capture = captures.find((c) => c && c.id === request.captureID);
    if (!capture) return { state: 'unknown', reason: 'capture-not-in-order' };
    // 전액이 돌아갔는지는 실제 결제 금액을 봐야 안다. 주문 답에 금액이 없으면 결제 번호로 다시 묻는다.
    if (request.refundUSD == null && !capture.amount) capture = await paypalGet(`/v2/payments/captures/${encodeURIComponent(request.captureID)}`, request.environment === 'sandbox');
    const live = payments.flatMap((p) => p.refunds || []).filter((r) => r && !['FAILED', 'CANCELLED'].includes(upper(r.status)));
    // 결제가 여러 번 있는 주문이면 이 결제의 환불만 센다. 어느 결제의 것인지 안 적혀 있으면 모른다고 한다.
    if (captures.length > 1 && live.some((r) => !captureOf(r))) return { state: 'unknown', reason: 'refund-of-which-capture' };
    const mine = live.filter((r) => !captureOf(r) || captureOf(r) === request.captureID);
    if (!mine.length) return fromCaptureStatus({ capture, booking, request });
    const [refund] = mine;
    if (request.refundUSD == null && !capture.amount) return { state: 'unknown', reason: 'capture-without-amount' };
    if (mine.length === 1 && !wholeCapture({ capture, refund, request })) return { state: 'odd', reason: 'refund-less-than-paid' };
    return mine.length === 1 && refund.id && sameAmount({ refund, booking, request }) && ['COMPLETED', 'PENDING'].includes(upper(refund.status))
      ? { state: 'refunded', refund } : { state: 'odd', reason: `refunds-${mine.length}` };
  } catch (error) {
    if (error && error.httpStatus === 404) return lookUpByCapture({ booking, request });
    return { state: 'unknown', reason: String((error && error.message) || 'lookup-failed').slice(0, 80) };
  }
}

/** 전액 환불을 요청했으면 결제한 돈이 정말 다 돌아가는가. 예약에 적힌 금액이 실제 결제와 다를 수 있어 PayPal 의 결제 금액과 견준다. */
function wholeCapture({ capture, refund, request }) {
  if (request.refundUSD != null) return true;
  if (refund.amount && toMinorUnits(capture.amount.value, 'USD') !== toMinorUnits(refund.amount.value, 'USD')) return false;
  return !(upper(refund.status) === 'COMPLETED' && upper(capture.status) === 'PARTIALLY_REFUNDED');
}

/** 환불이 어느 결제의 것인지(PayPal 이 붙여 주는 rel=up 주소의 끝). 안 적혀 있으면 ''. */
function captureOf(refund) {
  const up = (Array.isArray(refund.links) ? refund.links : []).find((link) => link && link.rel === 'up' && /\/captures\//.test(String(link.href)));
  return up ? String(up.href).split('/captures/')[1].split(/[/?]/)[0] : '';
}

/** 손님이 직접 보낸 돈(QR 송금)이라 예약에 적힌 달러와 실제로 들어온 달러가 다를 수 있는 예약. */
const paidByHand = (booking) => ['manual_confirmed', 'webhook_confirmed'].includes(booking.paymentStatus);

function sameAmount({ refund, booking, request }) {
  const amount = refund.amount || {};
  // 그런 예약의 전액 환불은 실제 결제 금액과만 견준다(wholeCapture).
  if (request.refundUSD == null && paidByHand(booking)) return amount.currency_code === 'USD';
  return amount.currency_code === 'USD' && toMinorUnits(amount.value, 'USD') === wantedMinor(booking, request);
}

/**
 * 환불 목록 없이 결제만 보일 때. 전액 환불을 요청했고 결제가 REFUNDED 면 그 결제의 돈은 모두 돌아갔다 — 다시 보내지 않는다.
 *   돌아간 금액 = PayPal 이 적은 결제 금액. 예약 금액과 다르거나 안 적혀 있으면 끝났다고 하지 않는다.
 */
function fromCaptureStatus({ capture, booking, request }) {
  const status = upper(capture.status);
  if (status === 'COMPLETED') return { state: 'none', reason: 'capture-COMPLETED' };
  if (status === 'REFUNDED' && request.refundUSD == null) {
    const refund = { id: '', status: 'COMPLETED', amount: capture.amount };
    if (!capture.amount) return { state: 'unknown', reason: 'capture-without-amount' };
    return sameAmount({ refund, booking, request }) ? { state: 'refunded', refund } : { state: 'odd', reason: 'capture-amount' };
  }
  // 일부 환불은 이 답만으로 얼마가 돌아갔는지 모른다.
  return { state: status.includes('REFUNDED') && request.refundUSD == null ? 'odd' : 'unknown', reason: `capture-${status}` };
}

/** 오래된 주문이라 PayPal 이 주문을 못 찾을 때(404) 결제 번호로 본다. 이 답에는 환불 번호가 없다. */
async function lookUpByCapture({ booking, request }) {
  try {
    const capture = await paypalGet(`/v2/payments/captures/${encodeURIComponent(request.captureID)}`, request.environment === 'sandbox');
    return fromCaptureStatus({ capture, booking, request });
  } catch (error) {
    return { state: 'unknown', reason: String((error && error.message) || 'lookup-failed').slice(0, 80) };
  }
}

/** 금액이 이상해 멈춘 취소는 배차 쪽에도 소식이 안 갔다 — 알림에 적는다. */
const notToldYet = (request) => (request.noticed === true ? [] : [['아직 안 한 일', '취소한 예약인데 배차 취소 알림이 안 갔어요']]);

/** @returns {Promise<boolean>} 텔레그램에 실제로 갔으면 true. 못 갔으면 부르는 쪽이 일을 열어 두고 다음 실행에서 다시 알린다. */
async function alert({ key, name, id, booking, request, facts = [], tech = [], severity = 'critical' }) {
  const result = await throttledTelegramAlert({
    key: `${key}-${id}`, channel: 'admin', severity,
    message: paymentAlertText(name, {
      ref: booking.bookingRef || id, trip: booking,
      facts: [['환불할 금액', `$${request.refundUSD == null ? booking.amountUSD : request.refundUSD}`], ...facts], tech: [request.captureID, ...tech],
    }),
    context: { bookingID: id, source: 'refund-settle-sweep' },
  });
  return Boolean(result && result.ok && result.alerted);
}

/** 다른 실행과 겹치지 않게 잠깐 맡는다. 맡은 시점의 최신 예약을 돌려준다(못 맡으면 null). */
async function lease(db, ref, nowMs) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const booking = snap.exists ? snap.data() || {} : null;
    const request = booking && booking.refundRequest;
    if (!booking || booking.refundOpen !== true || !request) return null;
    if (Number(request.leaseUntilMs) > nowMs || Number(request.nextLookMs) > nowMs) return null;
    tx.update(ref, { 'refundRequest.leaseUntilMs': nowMs + LEASE_MS, 'refundRequest.lookedAtMs': nowMs });
    return booking;
  });
}

/** 확인된 환불을 예약에 적는다. 웹훅이 먼저 적었으면 false(그 기록을 둔다). */
async function recordRefund({ db, ref, id, booking, request, refund }) {
  const final = upper(refund.status) === 'COMPLETED';
  const amountMinor = paidMinor(booking);
  const proof = fullProof({ booking, request, refund, amountMinor });
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const latest = snap.exists ? snap.data() || {} : {};
    if (!OPEN.includes(latest.status) && !partlyWritten(latest, request)) {
      // 웹훅이 번호 없이 상태만 먼저 적었으면 방금 본 번호를 남긴다 — 실패한 환불은 번호로만 다시 찾을 수 있다.
      if (refund.id && !latest.lastRefundId && !latest.refundID && !(latest.refundRequest || {}).refundID) tx.update(ref, { 'refundRequest.refundID': refund.id });
      return false;
    }
    tx.update(ref, {
      status: 'CANCELED', canceledAt: FieldValue.serverTimestamp(), manageTokenVersion: FieldValue.increment(1), ...request.finish,
      ...(refund.id ? { refundID: refund.id } : {}),
      refundStatus: final ? 'COMPLETED' : 'PENDING',
      ...(final ? { 'refundRequest.finalSeen': true } : {}),
      refundSettledBy: 'refund-settle-sweep',
      updatedAt: FieldValue.serverTimestamp(),
      ...(proof ? { fullRefundProof: mergeFullRefundProof(latest.fullRefundProof, proof) } : {}),
    });
    console.log('[cron:refund-settle-sweep] refund recorded:', id, refund.status);
    return true;
  });
}

function fullProof({ booking, request, refund, amountMinor }) {
  const provenID = provenFullRefundID({ ok: true, final: upper(refund.status) === 'COMPLETED', httpStatus: 200, refund }, { amountMinor, currency: 'USD' });
  return provenID ? buildFullRefundProof({
    captureID: booking.captureID, currency: 'USD', amountMinor, refundIDs: [provenID], source: 'settle-sweep', environment: request.environment,
  }) : null;
}

/** CANCELING · REFUND_UNKNOWN — 환불이 나갔는지 모르는 예약. */
async function settleUnknown({ db, ref, id, booking, request: opened, nowMs }) {
  let request = opened;
  const age = nowMs - Number(request.requestedAtMs || 0);
  // 번호를 아는 환불은 번호로 본다. 결제 답만으로는 처리 중인 환불이 안 보인다.
  let look = OPEN.includes(booking.status) && !request.refundID ? await lookUpRefund({ orderID: booking.orderID || id, booking, request }) : await lookUpRecorded({ booking, request, id });
  let refund = look.state === 'refunded' ? look.refund : null;
  let reason = look.reason || look.state;
  let refused = false;
  if (look.state === 'none' && age < RESEND_WINDOW_MS && !request.alertedAtMs && request.noResend !== true && OPEN.includes(booking.status)) {
    const result = await refundPaypalCapture(refundCallArgs(request));
    if (result.ok) {
      // 다시 보낸 답의 금액을 그대로 믿지 않는다 — 그 번호의 환불과 실제 결제 금액을 PayPal 에서 다시 본다(적힌 환불을 볼 때와 같은 한 길).
      const refundID = (result.refund || {}).id || '';
      look = refundID
        ? await lookUpRecorded({ booking: { ...booking, lastRefundId: '', refundID: '' }, request: { ...request, refundID }, id })
        : { state: 'unknown', reason: 'receipt-without-id' };
      refund = look.state === 'refunded' ? look.refund : null;
      reason = look.reason || look.state;
      if (refundID && look.state === 'unknown') { // 다음엔 이 번호만 본다. 또 보내지 않는다.
        await ref.update({ 'refundRequest.refundID': refundID });
        request = { ...request, refundID };
      }
    }
    else {
      reason = result.code;
      // 거절 = PayPal 이 환불 자체를 안 된다고 한 답(422, 또는 상태 FAILED). 401·429 처럼 잠깐 막힌 것은 거절이 아니다.
      refused = result.code === 'PAYPAL_REFUND_FAILED' && result.outcomeUnknown === false && (result.httpStatus === 422 || result.httpStatus < 300);
    }
  }
  const writeRefund = async (found) => {
    await recordRefund({ db, ref, id, booking, request, refund: found });
    const latest = (await ref.get()).data() || {};
    // 그 사이 웹훅이 환불 실패를 적었을 수 있다 — 끝난 환불일 때만 자리·메일로 넘어간다.
    if (!isWritten(latest)) return 'changed-meanwhile';
    return afterRefund({ db, ref, id, booking: latest, nowMs });
  };
  if (refund) return writeRefund(refund);
  if (look.state === 'failed') { // 번호를 알던 환불이 실패했다 = 돈이 안 갔다
    if (!await park({ db, ref, request, refundID: look.refund.id, patch: { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedSource: SWEEP_FAILED } })) return 'changed-meanwhile';
    return tellFailed({ db, ref, id, booking, request, tech: [look.refund.id, look.refund.status] });
  }
  if (look.state === 'odd') {
    // 먼저 "다시 보내지 않음"을 적는다 — 알림이 못 가 다음에 다시 볼 때 PayPal 답이 달라져도 환불을 더 보내지 않게.
    const parked = await park({ db, ref, request, patch: { status: 'REFUND_UNKNOWN', refundUnknownCode: 'REFUND_AMOUNT_MISMATCH', 'refundRequest.noResend': true } });
    if (!parked && OPEN.includes(booking.status)) return 'changed-meanwhile';
    if (!await alert({ key: 'refund-outcome-unknown-odd', name: 'refundAmountOdd', id, booking, request, facts: notToldYet(request), tech: [reason] })) return 'alert-not-sent';
    await ref.update({ refundOpen: false });
    return 'odd';
  }
  if (age >= ALERT_AFTER_MS && !request.alertedAtMs) {
    const again = refused ? await lookUpRefund({ orderID: booking.orderID || id, booking, request }) : null;
    if (again && again.state === 'refunded') return writeRefund(again.refund); // 거절한 까닭이 "이미 환불됨"이었다
    if (again && again.state === 'none') {
      // PayPal 이 여러 번 거절했고 환불이 없는 것도 봤다 → 돈이 안 갔다. 웹훅의 환불 실패와 같은 상태로 둔다.
      if (!await park({ db, ref, request, patch: { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedSource: SWEEP_FAILED } })) return 'changed-meanwhile';
      return tellFailed({ db, ref, id, booking, request, tech: [reason] });
    }
    // 알리기 전에 "다시 보내지 않음"을 적는다 — 알림을 본 운영자가 손으로 환불하는 사이 우리가 또 보내지 않게.
    if (OPEN.includes(booking.status)
      && !await park({ db, ref, request, patch: { status: 'REFUND_UNKNOWN', refundUnknownCode: String(reason).slice(0, 80), 'refundRequest.noResend': true } })) return 'changed-meanwhile';
    const told = await alert({
      key: 'refund-outcome-unknown', name: request.source !== 'guest' ? 'refundUnknownByAdmin' : 'refundUnknown', id, booking, request,
      facts: [['사이트가 한 일', '20분 동안 PayPal에 다시 물어봤어요']], tech: [reason],
    });
    if (!told) return 'alert-not-sent';
    await ref.update({ 'refundRequest.alertedAtMs': nowMs });
    return 'alerted';
  }
  if (request.alertedAtMs) await ref.update({ 'refundRequest.nextLookMs': nowMs + SLOW_LOOK_MS });
  return 'waiting';
}

/** 환불 실패는 예약에 먼저 적고(손님 화면이 "처리 중"으로 남지 않게) 알린다. 알림이 못 갔으면 열어 두고 다음 실행에서 알림만 다시 보낸다. */
async function tellFailed({ db, ref, id, booking, request, tech }) {
  if (!await alert({ key: 'refund-outcome-unknown-failed', name: 'refundFailed', id, booking, request, facts: request.source === 'guest' ? notToldYet(request) : [], tech })) return 'alert-not-sent';
  // 알리는 사이 운영자가 다시 환불해 웹훅이 새로 적었으면 열어 둔다 — 새 환불의 확인·메일·배차 알림이 남아 있다.
  await db.runTransaction(async (tx) => {
    const latest = (await tx.get(ref)).data() || {};
    if (latest.status === 'REFUND_FAILED') tx.update(ref, { refundOpen: false });
  });
  return 'refund-failed';
}

/**
 * 아직 CANCELING·REFUND_UNKNOWN 일 때만 적는다. false = 그사이 웹훅 등이 먼저 적었다.
 *   그사이 PayPal 이 우리가 못 본 환불 번호를 알려 왔을 때도 false — 그 번호의 결과를 먼저 봐야 한다.
 *   refundID = 웹훅이 PARTIALLY_REFUNDED 로 먼저 적어 둔 바로 그 환불이 실패했을 때는 그것도 고친다.
 */
async function park({ db, ref, request, patch, refundID = '' }) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const latest = snap.exists ? snap.data() || {} : {};
    if (!OPEN.includes(latest.status) && !(refundID && latest.status === 'PARTIALLY_REFUNDED' && latest.lastRefundId === refundID)) return false;
    if (((latest.refundRequest || {}).refundID || '') !== (request.refundID || '')) return false;
    tx.update(ref, { ...patch, updatedAt: FieldValue.serverTimestamp() });
    return true;
  });
}

/** 환불은 나갔다 — 끝난 것을 PayPal 에서 본 뒤에만 자리·메일을 마친다. 다시 해도 겹치지 않게 한 일마다 적는다. */
async function afterRefund({ db, ref, id, booking, nowMs }) {
  const request = booking.refundRequest || {};
  const age = nowMs - Number(request.requestedAtMs || 0);
  let pending = request.finalSeen !== true; // 끝난 것(COMPLETED, 요청한 금액)을 누가 이미 봤는가
  let seenPending = false;
  let current = booking;
  if (pending) {
    // 웹훅·관리자 화면이 적은 환불은 번호가 없거나 금액이 다를 수 있다 — 적힌 상태를 믿지 않고 PayPal 에서 본다.
    const look = await lookUpRecorded({ booking, request, id });
    if (look.state === 'odd') {
      if (!await alert({ key: 'refund-outcome-unknown-odd', name: 'refundAmountOdd', id, booking, request, facts: notToldYet(request), tech: [look.reason] })) return 'alert-not-sent';
      await ref.update({ refundOpen: false, 'refundRequest.odd': true });
      return 'odd';
    }
    if (look.state === 'failed') {
      const written = await db.runTransaction(async (tx) => {
        const latest = (await tx.get(ref)).data() || {};
        if (!REFUND_WRITTEN.includes(latest.status) || latest.lastRefundId !== booking.lastRefundId) return false; // 그사이 웹훅이 다른 환불을 적었다
        tx.update(ref, { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedSource: SWEEP_FAILED, updatedAt: FieldValue.serverTimestamp() });
        return true;
      });
      if (!written) return 'changed-meanwhile';
      return tellFailed({ db, ref, id, booking, request, tech: [look.refund.id, look.refund.status] });
    }
    seenPending = look.state === 'refunded' && upper(look.refund.status) === 'PENDING';
    // 번호를 적어 둔다 — 실패한 환불은 주문의 "살아 있는 환불"에서 빠져서, 번호로 봐야 실패를 안다.
    if (seenPending && look.refund.id && !booking.refundID && !request.refundID) await ref.update({ 'refundRequest.refundID': look.refund.id });
    if (look.state === 'refunded' && !seenPending) {
      pending = false;
      const proof = fullProof({ booking, request, refund: look.refund, amountMinor: paidMinor(booking) });
      await ref.update({
        refundStatus: 'COMPLETED', 'refundRequest.finalSeen': true, updatedAt: FieldValue.serverTimestamp(),
        ...(look.refund.id && !booking.refundID ? { refundID: look.refund.id } : {}),
        ...(proof ? { fullRefundProof: mergeFullRefundProof(booking.fullRefundProof, proof) } : {}),
      });
      current = { ...current, refundStatus: 'COMPLETED', refundID: booking.refundID || look.refund.id };
    } else if (look.refundSeen && !request.captureUnseenAtMs) {
      await ref.update({ 'refundRequest.captureUnseenAtMs': nowMs }); // 환불은 보였고 결제 조회만 한 번 막혔다 — 다음에 또 막히면 알린다
    } else if (!seenPending && age >= ALERT_AFTER_MS && !request.unseenAlertedAtMs) {
      // 예약에는 환불로 적혔는데 PayPal 에서 그 환불이 안 보인다.
      const told = await alert({ key: 'refund-outcome-unknown', name: request.source !== 'guest' ? 'refundUnknownByAdmin' : 'refundUnknown', id, booking, request, tech: [look.reason || look.state] });
      if (!told) return 'alert-not-sent';
      await ref.update({ 'refundRequest.unseenAlertedAtMs': nowMs, 'refundRequest.nextLookMs': nowMs + SLOW_LOOK_MS });
    } else if (request.unseenAlertedAtMs) await ref.update({ 'refundRequest.nextLookMs': nowMs + SLOW_LOOK_MS });
  }

  const done = { seatDone: request.seatDone === true, noticed: request.noticed === true, mailed: request.mailed === true };
  const mark = async (name) => { done[name] = true; await ref.update({ [`refundRequest.${name}`]: true }); };
  if (!pending && !done.seatDone) {
    try {
      const release = await releaseSlotForCanceledOrder({ adminDb: db, orderId: booking.orderID || id });
      if (release.reason === 'NO_CONFIRMED_RECORD' && booking.seatUnconfirmed !== true && !await alert({ key: 'slot-release-unproven', name: 'seatKept', id, booking, request, tech: [release.reason], severity: 'high' })) return 'alert-not-sent';
      await mark('seatDone');
    } catch (error) {
      console.error('[cron:refund-settle-sweep] seat release failed:', id, error.message);
      if (age >= ALERT_AFTER_MS && !request.seatAlertedAtMs) {
        const told = await alert({ key: 'slot-release-failed', name: 'seatStuck', id, booking, request, tech: [String(error.message || '').slice(0, 200)] });
        if (told) await ref.update({ 'refundRequest.seatAlertedAtMs': nowMs });
      }
    }
  }
  if (!done.noticed && await sendCanceledNotice({ id, booking: current, request, pending })) await mark('noticed');
  // 가기로 한 기사님께(driver_change_notice_enabled). 평소 취소는 취소 화면이 알리지만, 답이 끊긴 취소는 여기서 처음 끝난다. 이미 알렸으면 또 가지 않는다.
  if (request.driverTold !== true) { await tellDriverOfChange({ db, bookingID: id }); await mark('driverTold'); }
  if (!pending && !done.mailed && await sendRefundMail({ ref, id, booking: current, request })) await mark('mailed');

  if (!pending && done.seatDone && done.noticed && done.mailed) { await ref.update({ refundOpen: false }); return 'finished'; }
  if (pending) {
    if (seenPending && age >= PENDING_ALERT_AFTER_MS && !request.pendingAlertedAtMs) {
      const told = await alert({ key: 'refund-pending-observed', name: request.mailed ? 'refundPending' : 'refundPendingNoMail', id, booking, request, facts: [['기다린 날', '7일']], tech: [booking.refundID || request.refundID || booking.lastRefundId, 'PENDING'] });
      if (told) await ref.update({ 'refundRequest.pendingAlertedAtMs': nowMs });
    }
    if (seenPending && done.noticed) await ref.update({ 'refundRequest.nextLookMs': nowMs + SLOW_LOOK_MS }); // 못 본 것이면 다음 실행에서 바로 다시
    return 'pending';
  }
  if ((!done.noticed || !done.mailed) && age >= ALERT_AFTER_MS && !request.missedAlertedAtMs) {
    const missing = [!done.noticed && '취소 알림', !done.mailed && '손님 환불 메일'].filter(Boolean).join(', ');
    if (await alert({ key: 'refund-outcome-unknown-missed', name: 'refundAlertMissed', id, booking, request, facts: [['안 간 것', missing]], severity: 'high' })) await ref.update({ 'refundRequest.missedAlertedAtMs': nowMs });
  }
  return 'waiting';
}

/** 예약에 이미 적힌 환불을 PayPal 에서 본다. 번호가 있으면 그 환불을, 없으면 주문에서 찾는다. { state:'failed' } = 그 환불이 실패했다. */
async function lookUpRecorded({ booking, request, id }) {
  // 웹훅이 마지막으로 적은 환불이 먼저 — 실패한 첫 환불 뒤에 운영자가 다시 환불했으면 그것을 본다.
  const refundID = booking.lastRefundId || booking.refundID || request.refundID;
  if (!refundID) return lookUpRefund({ orderID: booking.orderID || id, booking, request });
  const refund = await lookUpPending({ refundID, request });
  if (!refund) return { state: 'unknown', reason: 'refund-lookup-failed' };
  if (['FAILED', 'CANCELLED'].includes(upper(refund.status))) return { state: 'failed', refund };
  if (!['COMPLETED', 'PENDING'].includes(upper(refund.status)) || !refund.amount) return { state: 'unknown', reason: `refund-${refund.status || 'without-status'}` };
  if (!sameAmount({ refund, booking, request })) return { state: 'odd', reason: 'recorded-refund-amount' };
  if (request.refundUSD != null || upper(refund.status) !== 'COMPLETED') return { state: 'refunded', refund };
  try {
    const capture = await paypalGet(`/v2/payments/captures/${encodeURIComponent(request.captureID)}`, request.environment === 'sandbox');
    if (!capture.amount) return { state: 'unknown', reason: 'capture-without-amount', refundSeen: true };
    return wholeCapture({ capture, refund, request }) ? { state: 'refunded', refund } : { state: 'odd', reason: 'refund-less-than-paid' };
  } catch (error) {
    return { state: 'unknown', reason: 'capture-lookup-failed', refundSeen: true, detail: String((error && error.message) || '').slice(0, 80) };
  }
}

async function lookUpPending({ refundID, request }) {
  try { return await paypalGet(`/v2/payments/refunds/${encodeURIComponent(refundID)}`, request.environment === 'sandbox'); } catch (error) {
    console.warn('[cron:refund-settle-sweep] pending refund lookup failed:', error.message);
    return null;
  }
}

/** 평소 취소 때 나가는 소식(예약·배차·운영자). 못 간 채널은 sendRefundTelegram 이 예약마다 따로 알린다. false = 다음에 다시. */
async function sendCanceledNotice({ id, booking, request, pending }) {
  const finish = request.finish || {};
  if (request.source !== 'guest') {
    const result = await notify('booking', paymentAlertText(pending ? 'adminRefundSent' : 'adminRefundDone', {
      ref: noticeRef(booking, id), trip: booking, facts: [['이유', booking.canceledReason], ['환불액', `$${finish.refundedUSD}`]], tech: [booking.refundID, pending ? 'PENDING' : ''],
    }));
    return !(result && result.ok === false);
  }
  // 예약번호·상품·날짜·환불액만. 손님 메일·취소 사유·장소·항공편은 넣지 않는다 — 배차에서 뺄 예약을 찾는 데는 번호와 날짜면 된다.
  return sendRefundTelegram({
    bookingRef: noticeRef(booking, id), productType: productDisplayLabel(booking.productType), paxCount: booking.paxCount,
    tourDate: booking.tourDate, refundUSD: finish.refundedUSD, refundPercent: finish.refundPercent,
  });
}

/** 다시 보내도 되는 때(보내기 전에 실패)만 false. 갔는지 모르면 true — 손님께 두 번 보내지 않는다. */
async function sendRefundMail({ ref, id, booking, request }) {
  let to;
  try { to = await refundMailTo(booking); } catch (error) { console.error('[cron:refund-settle-sweep] member lookup failed:', id, error.code || error.name); return false; }
  if (!to) { // 회원의 확인된 메일이 없다 — 남에게 보내지 않고 운영자가 다른 길로 알리게 한다
    return alert({ key: 'refund-outcome-unknown-mail', name: 'refundAlertMissed', id, booking, request, facts: [['안 간 것', '손님 환불 메일 (확인된 메일 주소가 없어요)']], severity: 'high' });
  }
  // 지난번에 보내다 끊겼다 = 갔는지 모른다. 두 번 보내지 않고 운영자에게 알린다(알림이 갈 때까지 열어 둔다).
  if (request.mailStarted === true) return alert({ key: 'refund-outcome-unknown-mail', name: 'refundAlertMissed', id, booking, request, facts: [['갔는지 모르는 것', '손님 환불 메일']], severity: 'high' });
  await ref.update({ 'refundRequest.mailStarted': true });
  try {
    const { subject, html, text } = buildManualPaymentEmail('refunded', {
      bookingRef: booking.bookingRef || id, refundedKRW: (request.finish || {}).refundedAmount,
      // 끝난 환불이 이 금액과 같은 것을 본 뒤에만 여기 온다. 직접 보낸 돈(QR)은 받은 금액이 다를 수 있어 원화만 적는다.
      refundedUSD: paidByHand(booking) ? null : (wantedMinor(booking, request) || 0) / 100,
      bookerName: booking.bookerName,
      refundReason: booking.canceledReason || null, language: booking.language || 'en',
    });
    await sendEmail({ to, subject, html, text });
    return true;
  } catch (error) {
    console.error('[cron:refund-settle-sweep] refund mail failed:', id, error.code || error.name);
    if (error.preSend !== true) return false; // 갔는지 모른다 → 표시를 두고, 다음 실행에서 한 번 알린다
    await ref.update({ 'refundRequest.mailStarted': false });
    return false;
  }
}

/** 예약 한 건. 시험이 직접 부른다. */
export async function settleRefund({ db, doc, nowMs = Date.now() }) {
  const id = doc.id;
  const ref = doc.ref;
  const seen = (doc.data() || {}).refundRequest;
  if (!seen || nowMs - Number(seen.requestedAtMs || 0) < LOOK_AFTER_MS) return 'too-early';
  if ((seen.environment === 'sandbox') !== resolveIsSandbox()) return 'other-environment';
  const booking = await lease(db, ref, nowMs);
  if (!booking) return 'busy';
  try {
    const request = booking.refundRequest;
    if (OPEN.includes(booking.status) || partlyWritten(booking, request)) return await settleUnknown({ db, ref, id, booking, request, nowMs });
    if (isWritten(booking)) return await afterRefund({ db, ref, id, booking, nowMs });
    if (booking.status === 'REFUND_FAILED' && booking.refundFailedSource === SWEEP_FAILED) return await tellFailed({ db, ref, id, booking, request, tech: ['다시 알림'] });
    if (booking.status === 'PARTIALLY_REFUNDED') { // 전액을 요청했는데 일부만 돌아갔다(운영자가 손으로 했을 수 있다). 말없이 닫지 않는다.
      if (!await alert({ key: 'refund-outcome-unknown-odd', name: 'refundAmountOdd', id, booking, request, facts: notToldYet(request), tech: ['PARTIALLY_REFUNDED'] })) return 'alert-not-sent';
      await ref.update({ refundOpen: false, 'refundRequest.odd': true });
      return 'odd';
    }
    // CONFIRMED(확정 실패로 되돌림)·REFUND_FAILED(웹훅이 이미 알림)는 여기서 할 일이 없다.
    await ref.update({ refundOpen: false });
    return 'closed';
  } finally {
    await ref.update({ 'refundRequest.leaseUntilMs': 0 }).catch(() => {}); // 못 풀어도 90초 뒤 풀린다
  }
}

/** 오류 때문에 20분 넘게 못 끝내는 환불도 조용히 묻히지 않는다(한 번만 알린다). */
async function alertStuck(doc) {
  const booking = (await doc.ref.get()).data() || {};
  const request = booking.refundRequest || {};
  if (booking.refundOpen !== true || request.alertedAtMs || Date.now() - Number(request.requestedAtMs || 0) < ALERT_AFTER_MS) return;
  if (OPEN.includes(booking.status)) await doc.ref.update({ 'refundRequest.noResend': true }); // 알린 뒤에는 다시 보내지 않는다
  const name = booking.status === 'REFUND_FAILED' ? 'refundFailed' : !OPEN.includes(booking.status) ? 'refundAlertMissed' : request.source !== 'guest' ? 'refundUnknownByAdmin' : 'refundUnknown';
  if (await alert({ key: 'refund-outcome-unknown', name, id: doc.id, booking, request, tech: ['SETTLE_ERROR'] })) await doc.ref.update({ 'refundRequest.alertedAtMs': Date.now() });
}

/**
 * 이 스윕이 생기기 전 방식으로 잠긴 예약(refundRequest 없음) — 무엇을 요청했는지 적힌 것이 없어 스스로 끝낼 수 없다.
 *   손님도 관리자도 취소를 못 하는 채로 묻히지 않게 한 번 알린다. 돈도 상태도 건드리지 않는다.
 */
async function tellOldLocks(db, nowMs) {
  const snap = await db.collection('bookings').where('status', 'in', OPEN).get();
  for (const doc of snap.docs) {
    const booking = doc.data() || {};
    if (booking.refundRequest || booking.refundLockToldAtMs || (booking.paypalEnvironment === 'sandbox') !== resolveIsSandbox()) continue;
    const since = booking.cancelClaimedAt || booking.refundUnknownAt;
    if (since && typeof since.toMillis === 'function' && nowMs - since.toMillis() < ALERT_AFTER_MS) continue;
    const request = { captureID: booking.captureID, refundUSD: null };
    try { // 한 건의 오류가 다른 예약의 알림을 막지 않는다
      if (await alert({ key: 'refund-outcome-unknown-lock', name: 'refundUnknown', id: doc.id, booking, request, tech: [booking.status] })) await doc.ref.update({ refundLockToldAtMs: nowMs });
    } catch (error) { console.error('[cron:refund-settle-sweep] old lock alert failed:', doc.id, error && error.message); }
  }
}

export default async function handler(req, res) {
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  try {
    const db = initAdminDb('refund-settle-sweep');
    if (!db) throw new Error('Firestore unavailable');
    const startedAt = Date.now();
    const snap = await db.collection('bookings').where('refundOpen', '==', true).get();
    // 오래 못 본 것부터 — 늘 앞의 몇 건만 보다가 뒤가 밀리지 않게.
    const requestOf = (doc) => (doc.data() || {}).refundRequest || {};
    const due = snap.docs
      .filter((doc) => (requestOf(doc).environment === 'sandbox') === resolveIsSandbox()) // 다른 환경의 것이 앞자리를 차지하지 않게 먼저 뺀다
      .filter((doc) => !(Number(requestOf(doc).nextLookMs) > startedAt))
      .sort((a, b) => Number(requestOf(a).lookedAtMs || 0) - Number(requestOf(b).lookedAtMs || 0))
      .slice(0, MAX_BATCH);
    const outcomes = {};
    for (const doc of due) {
      if (Date.now() - startedAt > START_BUDGET_MS) { outcomes['left-for-next-run'] = (outcomes['left-for-next-run'] || 0) + 1; continue; }
      let outcome;
      try { outcome = await settleRefund({ db, doc }); } catch (error) {
        // 한 건의 오류가 다른 손님의 환불을 막지 않는다. 다음 실행에서 다시 본다.
        outcome = 'error';
        console.error('[cron:refund-settle-sweep] failed:', doc.id, error && error.message);
        await captureError(error, { tag: 'refund-settle-sweep' });
        await alertStuck(doc).catch(() => {});
      }
      outcomes[outcome] = (outcomes[outcome] || 0) + 1;
    }
    await tellOldLocks(db, startedAt).catch((error) => console.error('[cron:refund-settle-sweep] old lock check failed:', error && error.message));
    if (due.length) console.log('[cron:refund-settle-sweep]', JSON.stringify({ open: snap.size, ...outcomes }));
    return res.status(200).json({ ok: true, open: snap.size, outcomes });
  } catch (error) {
    console.error('[cron:refund-settle-sweep] error:', error && error.message);
    await captureError(error, { tag: 'refund-settle-sweep' });
    return res.status(500).json({ ok: false, error: 'refund settle sweep failed' });
  }
}
