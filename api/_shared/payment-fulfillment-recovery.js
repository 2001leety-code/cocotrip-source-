/**
 * payment-fulfillment-recovery — capture-once / fulfil-once contract shared by
 * capturePaypalOrder (single) and captureCartOrder (cart).
 *
 * Durable record: used_paypal_orders/{orderID} (the existing lock doc, extended).
 *   status            'pending' | 'captured'            (legacy field, kept)
 *   flow, environment, requestKey                        bound at first capture attempt
 *   intent            validated original input + verified identity + server snapshot
 *   claimToken/claimUntil                                exclusive worker lease (not payment evidence)
 *   captureState      'none' | 'posted' | 'unknown' | 'captured' | 'not_captured'
 *   captureVerified   amount/currency/status verified capture summary (money evidence)
 *   bookingDurable    booking + retry intent committed atomically
 *   stages            { slot, promo, ... } completion markers (never re-run when present)
 *   finalized         all mandatory stages recorded; finalResponse replayed to same-order calls
 *
 * Rules: a lost lease never proves nonpayment; a timeout/5xx/bad JSON never proves
 * payment or nonpayment; replays only ever use the saved intent, never a new body.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { toMinorUnits } from './paypal-capture-verify.js';
import { retryQueuePayload } from './retry-payload.js';
import { chargeNeverLanded, hasNoSeat, isSettleRun } from './payment-settle.js';
import { refundStage } from './refund-view.js';

export const USED_ORDERS_COLLECTION = 'used_paypal_orders';
export const RETRIES_COLLECTION = 'pending_processor_retries';
export const SNAPSHOT_COLLECTION = { single: 'paypal_order_snapshots', cart: 'cart_orders' };
export const CLAIM_LEASE_MS = 120_000;
export const LEGACY_STALE_MS = 30_000;
export const MAX_INTENT_BYTES = 700_000;
export const CLOSED_RETRY_STATES = ['done', 'manual-intervention', 'permanent-failure'];
/**
 * New retry intents are created in this durable but NON-runnable state. The processor-retry-sweep cron only
 * selects status === 'pending', so a held intent can never be dispatched before the capture handler has
 * settled the mandatory slot / promo decisions. releaseHeldIntents opens it; terminal outcomes close it.
 */
export const HELD_RETRY_STATUS = 'held';
export const RUNNABLE_RETRY_STATUS = 'pending';
/** A held intent older than the capture claim lease can no longer be opened by a live worker: it is an orphan. */
export const HELD_ORPHAN_AGE_MS = CLAIM_LEASE_MS;
const STOPPED_BOOKING_STATUSES = ['REFUNDED', 'REFUND_PENDING', 'REFUND_FAILED', 'CANCELLED', 'CANCELED'];
/** A cancel is running right now: it ends as cancelled, or as CONFIRMED again when PayPal refuses the refund. Nothing is confirmed or closed on it. */
const CANCEL_RUNNING_STATUSES = ['CANCELING', 'REFUND_UNKNOWN'];
export const isCancelRunning = (booking) => CANCEL_RUNNING_STATUSES.includes(String((booking || {}).status || '').toUpperCase());
const FLOWS = ['single', 'cart'];
const cookieName = (flow) => `cocotrip_checkout_${flow}`;
const sha256 = (value) => createHash('sha256').update(String(value)).digest('hex');

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Drops undefined members of plain objects/arrays. Firestore sentinels, Dates, Timestamps pass through untouched. */
export function omitUndefined(value) {
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : omitUndefined(item)));
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = omitUndefined(item);
  }
  return out;
}

export function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// ── Checkout capability (HttpOnly, per flow) ─────────────────────────────────
export function newCheckoutCapability() {
  const secret = randomBytes(32).toString('hex');
  return { secret, digest: sha256(secret) };
}

function parseCheckoutEntries(raw) {
  return String(raw || '').split('|').map((item) => /^([A-Za-z0-9_-]{1,100})\.([a-f0-9]{64})$/.exec(item.trim())).filter(Boolean)
    .map((m) => ({ orderID: m[1], secret: m[2] }));
}

/** Every proof the browser holds for this flow, newest first. */
export function readCheckoutEntries(req, flow) {
  const header = (req && req.headers && req.headers.cookie) || '';
  const prefix = `${cookieName(flow)}=`;
  const part = header.split(';').map((item) => item.trim()).find((item) => item.startsWith(prefix));
  return part ? parseCheckoutEntries(part.slice(prefix.length)) : [];
}

/** Set-Cookie value for a new order; `req` carries the browser's prior entries so they are kept. */
export function checkoutCookie(flow, orderID, secret, req = null) {
  const prior = readCheckoutEntries(req, flow).filter((entry) => entry.orderID !== orderID);
  // Newest first; 5 entries ≈ 850 bytes (ponytail: raise only if guests really juggle more concurrent orders).
  const value = [{ orderID, secret }, ...prior].slice(0, 5).map((e) => `${e.orderID}.${e.secret}`).join('|');
  return `${cookieName(flow)}=${value}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}

/** Proof for one order, or the newest entry when no orderID is given. */
export function readCheckoutCookie(req, flow, orderID = null) {
  const entries = readCheckoutEntries(req, flow);
  return (orderID ? entries.find((entry) => entry.orderID === orderID) : entries[0]) || null;
}

export function capabilityMatches(secret, digest) {
  if (!/^[a-f0-9]{64}$/.test(secret || '') || !/^[a-f0-9]{64}$/.test(digest || '')) return false;
  return timingSafeEqual(Buffer.from(sha256(secret), 'hex'), Buffer.from(digest, 'hex'));
}

export function hasCheckoutCapability(req, flow, orderID, digest) {
  const proof = readCheckoutCookie(req, flow, orderID);
  return !!proof && capabilityMatches(proof.secret, digest);
}

/** Positive proof of same-order authority: the original browser capability or the authenticated owner. */
export function isSameOrderProven({ req, flow, orderID, snapshot, verifiedUid }) {
  if (isSettleRun(req)) return true; // the server's own settle sweep (a Symbol mark — no HTTP request can carry it)
  const digest = snapshot && snapshot.recoveryDigest;
  const ownerUid = snapshot && snapshot.ownerUid;
  if (digest && hasCheckoutCapability(req, flow, orderID, digest)) return true;
  return !!verifiedUid && !!ownerUid && verifiedUid === ownerUid;
}

/**
 * The order belongs to one member and the request is signed in as ANOTHER one (no sign-in is not another member).
 * Such a request is only ever a same-order check: it opens no attempt, its input is never saved, and the answer
 * carries no payer / booker name or e-mail.
 */
export function isOtherMember(snapshot, verifiedUid) {
  return !!(snapshot && snapshot.ownerUid && verifiedUid && snapshot.ownerUid !== verifiedUid);
}

/**
 * May the answer carry the payer / booker name and e-mail? A member's order: only for that member, proven by the sign-in.
 * "No sign-in" is not enough — the browser also sends none when it cannot fetch the token of ANOTHER signed-in member
 * (src/lib/authFetch.ts). Payment and booking go on as before; only the answer leaves the contact data out.
 * An order made without sign-in belongs to the member who signed in to pay it (`intent` = the saved input), if there is one.
 */
export function mustHideContact(snapshot, verifiedUid, intent) {
  const owner = (snapshot && snapshot.ownerUid) || (intent && intent.uid);
  return !!owner && owner !== verifiedUid;
}

/**
 * 2026-12-22 Astra re-review #5: an order with no member behind it (made and paid signed out). Its payer / booker name and
 *   e-mail go only to the first answer of the request that charged it — never to a later recovery or check of the same order,
 *   because the browser may by then be used by someone else (the same rule the concert van already had).
 */
export function isGuestOrder(snapshot, intent) {
  return !((snapshot && snapshot.ownerUid) || (intent && intent.uid));
}

/*
 * 2026-12-22 Astra final review #5·#6 and extra review #1·#2: who may see an order's private details (payer / booker name and
 *   e-mail, amount, refund number and wording) in an answer. A shared browser can pass from one visitor to the next at any moment,
 *   and the checkout cookie proves only the browser, not the person.
 *   - An order made by a member, or made signed out and paid by a signed-in member (2026-12-20 rule, `intent.uid`): only that
 *     member, proven by the sign-in, in every answer.
 *   - An order with no member at all: only the first answer of the request that charged it, and only while nobody is signed in.
 *   Every other answer goes through `withoutOrderDetails`. (A member who signs in on a guest's open window BEFORE the charge request
 *   counts as the payer here; the screen hides the guest's result from them — PayPalBookingButton `madeHere`.)
 */
export function mayShowOrderDetails({ snapshot, intent = null, askerUid, later }) {
  const owner = (snapshot && snapshot.ownerUid) || (intent && intent.uid);
  if (owner) return !!askerUid && askerUid === owner;
  return !later && !askerUid;
}

/*
 * Keeps what the screen needs to settle the order and drops what only the payer should see: no name or e-mail, no amount, no refund
 *   number or refund wording. A proven refund still ends the order on the screen (`closed: true`), with a plain "closed" line.
 */
const HIDDEN_ORDER_DATA = ['amount', 'payerEmail', 'payerName', 'bookerName', 'bookerEmail'];
export function withoutOrderDetails(body) {
  if (!body || typeof body !== 'object') return body;
  const out = { ...body };
  if (out.data && typeof out.data === 'object') {
    const data = { ...out.data };
    for (const key of HIDDEN_ORDER_DATA) delete data[key];
    out.data = data;
  }
  // 2026-12-22 Astra check of 6ac3833: the PayPal capture number is never on a customer screen; only the order's own visitor gets it.
  //   The order number stays (the browser sent it and matches the answer by it), and so does `closed` (it says a new payment may start).
  delete out.captureID;
  if (out.data && typeof out.data === 'object') delete out.data.captureID;
  if (out.reviewReason === 'cancel_running') return { ...pendingPaymentResponse({ orderID: out.orderID, flow: out.flow, paymentStatus: 'CAPTURE_UNKNOWN' }), ...(out.replayed ? { replayed: true } : {}) }; // that the payer is cancelling is the payer's own matter
  if (out.code === 'ORDER_CLOSED') { // whether and how money went back is the payer's own matter
    delete out.paymentStatus;
    out.closedAs = 'closed';
    out.error = 'This order is closed. Please check your confirmation e-mail or contact us.';
  }
  if (out.code === 'PROMO_LIMIT_EXCEEDED') {
    const proven = out.paymentStatus === 'REFUNDED' && typeof out.refundID === 'string' && out.refundID.trim() !== '';
    delete out.refundID;
    delete out.paymentStatus;
    out.error = 'This order is closed. Please check your confirmation e-mail or contact us.';
    if (proven) out.closed = true;
  }
  return out;
}

/** Snapshots created before capabilities existed carry neither field (deliberate legacy boundary). */
export function isLegacyOpenSnapshot(snapshot) {
  return !(snapshot && (snapshot.recoveryDigest || snapshot.ownerUid));
}

/**
 * Normal first capture: proof, or the documented legacy boundary. Recovery / replay of a saved intent
 * additionally requires proof (callers check isSameOrderProven when the attempt record already exists).
 */
export function isSameOrderAuthorized(args) {
  return isLegacyOpenSnapshot(args.snapshot) || isSameOrderProven(args);
}

export async function verifyBearerUid(authHeader) {
  const member = await verifyBearerMember(authHeader);
  return member && member.uid;
}

/** The signed-in member { uid, email } from ONE check of the sign-in, or null. email = the address "My bookings" looks for ('' when the sign-in has none). */
export async function verifyBearerMember(authHeader) {
  const match = /^Bearer\s+(.+)$/.exec(authHeader || '');
  if (!match) return null;
  try {
    const { getAuth } = await import('firebase-admin/auth');
    const { getApps } = await import('firebase-admin/app');
    const app = process.env.VERCEL_ENV === 'preview'
      ? (await import('./firebase-admin.js')).initAdminApp()
      : undefined;
    if (process.env.VERCEL_ENV === 'preview' ? !app : !getApps().length) return null;
    const decoded = await getAuth(app).verifyIdToken(match[1], true);
    return decoded.uid ? { uid: decoded.uid, email: String(decoded.email || '').toLowerCase().trim() } : null;
  } catch {
    return null;
  }
}

// ── Response shapes ──────────────────────────────────────────────────────────
/** `review`: the order was handed to the operator (promo code over its limit, no seat left): "our team is checking", never "your booking is being recorded". The browser reads bookingStatus PAYMENT_REVIEW that way.
 *  `moneyMoved`: PayPal answered that the money seen before is not there now — the screen may then lower "paid" to "checking". */
export function pendingPaymentResponse({ orderID, flow, paymentStatus, inProgress = false, productType = '', moneyMoved = false, review = false }) {
  const captured = paymentStatus === 'CAPTURED';
  return {
    ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID, flow,
    // 2026-10-26 B6-1 r4: 원래 주문의 상품 — 클라이언트가 다른 상품 화면에서 이 주문을 자기 상품으로 저장·확정하지 않게.
    ...(productType && productType !== 'unknown' ? { productType: String(productType) } : {}),
    paymentStatus: captured ? 'CAPTURED' : 'CAPTURE_UNKNOWN',
    bookingStatus: !captured ? 'BOOKING_STATE_UNKNOWN' : review ? 'PAYMENT_REVIEW' : 'BOOKING_RECOVERY_PENDING',
    ...(captured && review ? { paymentCaptured: true } : {}),
    finalized: false, retryable: false, inProgress, ...(moneyMoved ? { moneyMoved: true } : {}),
    error: captured && review
      ? 'Payment was received. Our team is checking your booking and will contact you — do not pay again.'
      : captured
      ? 'Payment was received. Your booking is still being recorded — do not pay again.'
      : 'Your payment result is still being confirmed — do not pay again.',
  };
}

/** Product rules that refuse a first charge (refuseCharge below), stored with the closed order as they are. */
const CHARGE_REFUSALS = ['BOOKING_CLOSED', 'CONCERT_NOT_FOUND', 'CONCERT_CHANGED', 'CONCERT_DATA_UNAVAILABLE', 'DATE_UNAVAILABLE',
  'ORDER_REPLACED']; // 마지막 것은 장바구니만(cart-checkout.js)
/** Why the charge was refused before anything was sent to PayPal, out of the reason stored with the closed order ('coupon-COUPON_REVOKED'). */
const refusalCode = (reason) => (CHARGE_REFUSALS.includes(reason) ? reason : (/^coupon-(COUPON_[A-Z_]+)$/.exec(reason || '') || [])[1]);

export function notCapturedResponse({ orderID, flow, reason }) {
  return {
    ok: false, code: 'PAYMENT_NOT_CAPTURED', orderID, flow,
    paymentStatus: 'NOT_CAPTURED', finalized: false, retryable: true,
    error: `Payment was not completed (${reason || 'declined'}). You can start a new payment.`,
    ...(refusalCode(reason) ? { preCaptureCode: refusalCode(reason) } : {}), // the screen says it in the guest's language
  };
}

/**
 * r19 void tombstone: the order was proven not captured and can NEVER be captured afterwards (no TTL — deleting it
 * would reopen payment). No intent, no contact data. Written only for proven nonpayment: an absent record after a
 * PayPal read (resolveAbsentAttempt) or a discarded attempt (discardAttempt).
 */
export const VOID_STATUS = 'void_not_captured';
export const isVoidTombstone = (lock) => !!lock && lock.status === VOID_STATUS;
function voidTombstone({ flow, environment, reason, nowMs }) {
  return omitUndefined({
    status: VOID_STATUS, captureState: 'not_captured', reason: String(reason || 'not_captured'), flow, environment,
    voidedAtMs: nowMs, voidedAt: new Date(nowMs).toISOString(), claimUntil: 0,
  });
}

/**
 * 2026-12-20: the ONE place that says what a coupon is to an order. Taking, spending and giving back all follow this answer:
 *   'free'  nobody has it               → may be taken
 *   'held'  reserved by this order      → may be spent (after a verified capture) or given back (order not paid)
 *   'spent' this order was paid with it → never touched again (`pendingCapture` goes false only after a capture)
 *   'other' reserved or spent by another order
 */
export function couponStateFor(coupon, orderID) {
  if (!coupon || coupon.isUsed !== true) return 'free';
  if (coupon.usedOrderID !== orderID) return 'other';
  return coupon.pendingCapture === false ? 'spent' : 'held';
}

/** `snap` was read in the same transaction. */
function freeCoupon(tx, ref, snap, orderID) {
  if (snap && snap.exists && couponStateFor(snap.data(), orderID) === 'held') {
    tx.update(ref, { isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false });
  }
}

/**
 * 2026-12-20: what still says "this order was paid" when its attempt record is gone: 'under-review' (review document) or 'booked'
 * (the booking / cart order, stored together with its capture number). Without this a lost record looked like a brand-new
 * payment: a given-back coupon taken again, a paid order closed as unpaid or confirmed twice.
 */
async function paidWithoutRecord(tx, db, orderID, flow) {
  if ((await tx.get(db.collection('payment_reviews').doc(orderID))).exists) return 'under-review';
  const own = await tx.get(db.collection(flow === 'cart' ? SNAPSHOT_COLLECTION.cart : 'bookings').doc(orderID));
  return own.exists && (own.data() || {}).captureID ? 'booked' : null;
}

/**
 * 2026-12-20: the ONE place that closes an order for good as unpaid. Tombstone and the order's reserved coupon are written by the
 * SAME transaction that checked the record: both or nothing, nothing can arrive in between. A failed write = the order is not
 * closed (callers answer UNKNOWN). Held seats are not touched: they run out after their 10 minutes, as for every closed order.
 */
export function closeUnpaid(tx, { ref, flow, environment, reason, nowMs = Date.now(), couponRef = null, couponSnap = null }) {
  tx.set(ref, voidTombstone({ flow, environment, reason, nowMs }));
  freeCoupon(tx, couponRef, couponSnap, ref.id);
}

/** Same answer for a new capture and a same-order check of a voided order: final nonpayment, never a booking. */
export function orderVoidedResponse({ orderID, flow, reason }) {
  return {
    ...notCapturedResponse({ orderID, flow, reason }), retryable: false, evidence: 'order_voided',
    error: 'Payment was not completed. You can start a new payment.',
  };
}

/** The capture under review took no money (declined / failed): its status, kept on the record so no later answer says "payment received". */
export function notTaken(capture) {
  const status = (captureNodes(capture)[0] || {}).status;
  return status && !['COMPLETED', 'PENDING', 'PARTIALLY_REFUNDED'].includes(status) ? status : null;
}

/** PayPal said this order's payment was refused after all (it was under review when the booking was stored). */
export const wasRefused = (lock) => ['DECLINED', 'FAILED'].includes((lock || {}).moneyMovedAs);

/** A payment PayPal still holds for review (pending) is not "received": it may be refused later. */
export function lockPaymentStatus(lock) {
  if (!lock || lock.moneyMovedAs || (lock.captureVerified || {}).pending) return 'CAPTURE_UNKNOWN';
  return lock.captureVerified || lock.status === 'captured' ? 'CAPTURED' : 'CAPTURE_UNKNOWN';
}

/** There was no seat for this payment (full, or the slot was closed meanwhile): the booking is not confirmed, the operator decides. */
export const seatStageHeld = (stage) => !!stage && stage.state !== 'completed' && hasNoSeat(stage.code);
/**
 * The order waits for the operator: the amount is under review, a seat was refused, or its promo stage did not end (code over its limit, or the count is not known). The promo part is read from every trace, because the note
 *   itself may not have been stored: the note, the alert that went out, or a stage that was started more than half a minute ago and never ended.
 *   `promoStageUnknown: false` = the operator took the booking.
 */
export function waitsForOperator(lock, nowMs = Date.now()) {
  if (!lock) return false;
  const stages = lock.stages || {};
  const refused = !!lock.seatToldAtMs || Object.values(stages).some(seatStageHeld);
  if (lock.reviewQuarantined === true || refused) return true;
  if (lock.promoStageUnknown === false) return false;
  const promo = stages.promo;
  return lock.promoStageUnknown === true || !!lock.promoToldAtMs || (!!promo && promo.state === 'started' && nowMs - (Number(promo.atMs) || 0) > 30_000);
}

/** For pendingPaymentResponse: the status, and whether a browser that still remembers "received" must lower it (PayPal refused the payment or still holds it). */
export const paymentState = (lock) => ({ paymentStatus: lockPaymentStatus(lock), moneyMoved: !!lock && !!(lock.moneyMovedAs || (lock.captureVerified || {}).pending), review: waitsForOperator(lock) });

/** True when this attempt still needs the customer to stay on the same order before paying anything else. */
export function isCheckoutUnresolved(lock, review) {
  if (!lock || lock.finalized === true || lock.bookingDurable === true) return false;
  if (lock.captureState === 'not_captured') return false;
  if (lock.reviewQuarantined === true) return !(review && review.resolvedAt != null);
  return true;
}

/** Scans both flow cookies; returns the pending response that must block new order creation, or null. */
export async function findUnfinishedCheckout({ db, req }) {
  for (const flow of FLOWS) for (const proof of readCheckoutEntries(req, flow)) {
    if (!db) throw codedError('Payment recovery storage unavailable', 'RECOVERY_CHECK_UNAVAILABLE');
    let lock; let snapshot; let review = null;
    try {
      const lockSnap = await db.collection(USED_ORDERS_COLLECTION).doc(proof.orderID).get();
      if (!lockSnap.exists) continue;
      lock = lockSnap.data() || {};
      const snap = await db.collection(SNAPSHOT_COLLECTION[flow]).doc(proof.orderID).get();
      snapshot = snap.exists ? snap.data() || {} : null;
      if (lock.reviewQuarantined === true) {
        const reviewSnap = await db.collection('payment_reviews').doc(proof.orderID).get();
        review = reviewSnap.exists ? reviewSnap.data() : null;
      }
    } catch (error) {
      throw codedError(`Payment recovery check failed: ${error.message}`, 'RECOVERY_CHECK_UNAVAILABLE');
    }
    if (!snapshot || !capabilityMatches(proof.secret, snapshot.recoveryDigest)) continue;
    if (!isCheckoutUnresolved(lock, review)) continue;
    return pendingPaymentResponse({ orderID: proof.orderID, flow, ...paymentState(lock), productType: snapshot.productType || lock.product });
  }
  return null;
}

/*
 * 2026-12-22 payment record (KNOWN-RISKS §14): this browser already PAID for the same product → ask once, never block.
 *   Runs only after findUnfinishedCheckout found nothing unresolved in ANY cookie entry (an unresolved order still blocks first),
 *   and only for screens that say they can show the question (old screens keep the old behaviour).
 *   Proof = the cookie entry matches the order's digest. Paid = bookings/{order} (cart: bookings/{order}__{line}) carries a capture number and is not
 *   finished as refunded / cancelled. The answer carries an `ack` (hash of every matching cookie entry, secrets included: it cannot
 *   be turned back into an order number) and, per order, the service date only when the order's member is the one asking (never for a guest order).
 *   "Book again" resends that ack; a different set of paid orders (another payment finished meanwhile) gives another ack → asked again.
 */
const PAID_SAME_DONE = ['REFUNDED', 'CANCELLED', 'CANCELED'];
const normalProduct = (value) => String(value || '').trim().toLowerCase().replace(/-/g, '_');
const isPlannerProduct = (value) => normalProduct(value).startsWith('ai_planner');

/** Both the order's member and the signed-in member exist and are the same (a booking member, if saved, must match too). */
export function isOrderOwnMember(snapshot, booking, verifiedUid) {
  const owner = (snapshot && snapshot.ownerUid) || (booking && booking.uid) || '';
  if (!owner || !verifiedUid || owner !== verifiedUid) return false;
  return !(booking && booking.uid && booking.uid !== verifiedUid);
}

export function paidSameAck(productType, entries) {
  const parts = entries.map((entry) => `${entry.orderID}.${entry.secret}`).sort();
  return sha256(`paid-same|${normalProduct(productType)}|${parts.join('|')}`);
}

export function paidSameResponse({ ack, dates, refundPending }) {
  return {
    ok: false, code: 'ALREADY_PAID_SAME', ack, dates, refundPending,
    error: 'This browser already paid for the same kind of booking. Check your booking confirmation e-mail before booking again.',
  };
}

/**
 * The 409 answer, or null (not asked / nothing paid / acknowledged with the current ack). Read failure throws RECOVERY_CHECK_UNAVAILABLE.
 * 2027-01-02: `flows` = where the earlier payment may have been made. The single checkout also looks at this browser's cart orders
 *   (one booking per line); without a cart cookie nothing more is read. The cart itself does not ask about earlier cart orders: a paid
 *   line cannot be paid again there, and adding the trip again is the guest's own new choice (cart-checkout.js).
 */
export async function findPaidSameProduct({ db, req, productType, verifiedUid, canAsk, ack, flows = ['single'] }) {
  if (canAsk !== true || !productType || isPlannerProduct(productType)) return null;
  const entries = flows.flatMap((flow) => readCheckoutEntries(req, flow).map((entry) => ({ ...entry, flow })));
  if (!entries.length) return null;
  if (!db) throw codedError('Payment recovery storage unavailable', 'RECOVERY_CHECK_UNAVAILABLE');
  const wanted = normalProduct(productType);
  const matched = [];
  const dates = [];
  let refundPending = false;
  for (const proof of entries) {
    let snapshot; let trips; // the bookings of this order that are of the asked kind
    try {
      const snap = await db.collection(SNAPSHOT_COLLECTION[proof.flow]).doc(proof.orderID).get();
      snapshot = snap.exists ? snap.data() || {} : null;
      if (!snapshot || !capabilityMatches(proof.secret, snapshot.recoveryDigest)) continue;
      trips = (proof.flow === 'cart'
        ? (snapshot.lines || []).map((line, i) => ({ id: `${proof.orderID}__${line.lineId || `L${i}`}`, productType: line.productType, dateStart: (line.booking || {}).dateStart }))
        : [{ id: proof.orderID, productType: snapshot.productType, dateStart: snapshot.dateStart }]
      ).filter((trip) => normalProduct(trip.productType) === wanted);
      for (const trip of trips) {
        const bookingSnap = await db.collection('bookings').doc(trip.id).get();
        trip.booking = bookingSnap.exists ? bookingSnap.data() || {} : null;
      }
    } catch (error) {
      throw codedError(`Paid-order check failed: ${error.message}`, 'RECOVERY_CHECK_UNAVAILABLE');
    }
    for (const { booking, dateStart } of trips) {
      if (!booking || !booking.captureID) continue;
      const status = String(booking.status || '').toUpperCase();
      if (PAID_SAME_DONE.includes(status)) continue;
      if (!matched.includes(proof)) matched.push(proof);
      // Facts of the order (date, refund state) only for the order's own member, proven by the sign-in; anyone else gets the bare
      //   question. 2026-12-22 Astra #1: a guest order has no owner to prove, so it never shows its facts (a shared browser would
      //   show the earlier guest's date to the next visitor).
      if (!isOrderOwnMember(snapshot, booking, verifiedUid)) continue;
      if (/REFUND|CANCEL/.test(status)) refundPending = true;
      const date = String(dateStart || booking.tourDate || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && !dates.includes(date)) dates.push(date);
    }
  }
  if (!matched.length) return null;
  const current = paidSameAck(productType, matched);
  if (typeof ack === 'string' && /^[a-f0-9]{64}$/.test(ack) && timingSafeEqual(Buffer.from(ack, 'hex'), Buffer.from(current, 'hex'))) return null;
  return paidSameResponse({ ack: current, dates: dates.sort(), refundPending });
}

/*
 * 2026-12-22 Astra 3rd review #1 and final review #1 (KNOWN-RISKS §14). Two PayPal windows for one booking can both be approved; if
 *   the first one's charge never reached PayPal and the guest then paid the second one, finishing the first charge now would take
 *   the money twice. So a same-order check sends no charge (looks the order up only) when
 *   - the screen says the order came back from a browser record (`lookupOnly`: not made on that page by the one who asks), or
 *   - this browser holds ANOTHER order of the same booking (the same flow; single: the same product) that was paid after this order
 *     was made. Paid = its payment record is verified, or (record missing) its booking / cart carries a capture number. A time that
 *     is missing counts as after, and a failed read counts as found.
 *   Looking up only: paid at PayPal = recorded as usual; approved but never charged = closed (nothing was charged); a charge sent
 *   before = "checking", with an operator alert.
 */
function timeMs(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : 0; }
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === 'function') { try { return Number(value.toMillis()) || 0; } catch { return 0; } }
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value._seconds === 'number') return value._seconds * 1000;
  return 0;
}

/** When another order of this browser was paid (ms; 0 = paid, time unknown), or null when it is not known to be paid. */
async function paidAtMs(db, flow, orderID, other) {
  const lockSnap = await db.collection(USED_ORDERS_COLLECTION).doc(orderID).get();
  const lock = lockSnap.exists ? lockSnap.data() || {} : null;
  if (lock && lock.captureVerified) return Number(lock.captureVerified.verifiedAtMs) || 0;
  if (flow === 'cart') return other.captureID || other.status === 'captured' ? timeMs(other.capturedAt || other.updatedAt) : null;
  const bookingSnap = await db.collection('bookings').doc(orderID).get();
  const booking = bookingSnap.exists ? bookingSnap.data() || {} : null;
  return booking && booking.captureID ? timeMs(booking.createdAt) : null;
}

/** The orderID of a later-paid order of the same booking in this browser, or null. */
export async function findLaterPaidOrder({ db, req, flow, orderID, snapshot }) {
  const madeMs = timeMs(snapshot && snapshot.createdAt);
  const product = normalProduct(snapshot && snapshot.productType);
  for (const proof of readCheckoutEntries(req, flow)) {
    if (proof.orderID === orderID) continue;
    try {
      const otherSnap = await db.collection(SNAPSHOT_COLLECTION[flow]).doc(proof.orderID).get();
      const other = otherSnap.exists ? otherSnap.data() || {} : null;
      if (!other || !capabilityMatches(proof.secret, other.recoveryDigest)) continue;
      if (flow === 'single' && normalProduct(other.productType) !== product) continue;
      const paidMs = await paidAtMs(db, flow, proof.orderID, other);
      if (paidMs === null) continue;
      if (!madeMs || !paidMs || paidMs > madeMs) return proof.orderID;
    } catch (error) {
      console.warn('[payment-recovery] later-paid check failed — looking up only:', orderID, error.message);
      return proof.orderID;
    }
  }
  return null;
}

// ── Attempt record ───────────────────────────────────────────────────────────
export function validateIntent(intent) {
  const cleaned = omitUndefined(JSON.parse(JSON.stringify(omitUndefined(intent))));
  if (!cleaned || typeof cleaned !== 'object' || !cleaned.body) throw codedError('Booking input is invalid', 'RECOVERY_INTENT_INVALID');
  if (Buffer.byteLength(JSON.stringify(cleaned), 'utf8') > MAX_INTENT_BYTES) {
    throw codedError('Booking input is too large to record safely', 'RECOVERY_INTENT_INVALID');
  }
  return cleaned;
}

/**
 * Transactionally binds (or re-claims) the attempt record for this order.
 * kinds: claimed | finalized | duplicate | in_progress | cross_flow | environment | absent | voided
 * `createIfMissing:false` (same-order reconcile) never starts a new attempt and writes nothing: an absent record
 * is only "no attempt at this moment" — the caller decides with resolveAbsentAttempt (r19).
 * A void tombstone answers 'voided' before every other check (r19): the order can never be captured.
 */
/*
 * r22 intentProven: stored in the SAME write as the intent — did the request that wrote this input carry same-order proof?
 *   (missing = false). A same-order check (no input of its own) never replays an unproven input (see capture handlers).
 * 2026-12-20 adoptLegacy=false (another member's request): a stale record without an input is not filled with this request's
 *   input — it keeps the old duplicate answer, nothing is written.
 * 2026-12-20: the review document and the record's `reviewQuarantined` mark are two separate writes (an operator alert is sent
 *   in between). A request that stopped there left a paid order looking merely 'posted'. Taking the record over therefore reads
 *   the review document too and writes the missing mark together with the claim, so every later step sees it. When the record
 *   is gone altogether but the order is under review or already booked (paidWithoutRecord): no new attempt ('absent' —
 *   resolveAbsentAttempt asks PayPal and never voids it).
 */
export async function acquirePaymentAttempt({ db, orderID, flow, environment, requestKey, intent, userEmail = '', product = '', nowMs = Date.now(), createIfMissing = true, allowRecovery = true, intentProven = false, adoptLegacy = true }) {
  if (!db) throw new Error('Firestore unavailable');
  const ref = db.collection(USED_ORDERS_COLLECTION).doc(orderID);
  const claimToken = randomUUID();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const lock = snap.exists ? snap.data() || {} : null;
    if (isVoidTombstone(lock)) return { kind: 'voided', lock };
    const underReview = async () => (await tx.get(db.collection('payment_reviews').doc(orderID))).exists;
    const reviewMark = async () => (lock.reviewQuarantined === true || await underReview() ? { reviewQuarantined: true } : {});
    // Any existing record is a recovery/replay: without positive same-order proof nothing is adopted,
    // re-claimed or revealed (allowRecovery=false => generic 'unauthorized', zero writes).
    if (lock && !allowRecovery) return { kind: 'unauthorized' };
    if (!lock) {
      const paid = await paidWithoutRecord(tx, db, orderID, flow);
      if (paid && !allowRecovery) return { kind: 'unauthorized' };
      if (paid || !createIfMissing) return { kind: 'absent' };
      const fresh = {
        status: 'pending', createdAt: new Date(nowMs).toISOString(), createdAtMs: nowMs, userEmail, product: product || 'unknown',
        flow, environment, requestKey, intent, intentProven: intentProven === true, captureState: 'none', claimToken, claimUntil: nowMs + CLAIM_LEASE_MS, stages: {},
      };
      tx.set(ref, fresh);
      return { kind: 'claimed', attempt: { ref, db, claimToken, lock: fresh, recovering: false } };
    }
    if (lock.finalized === true) return { kind: 'finalized', lock };
    if (lock.flow && lock.flow !== flow) return { kind: 'cross_flow', lock };
    if (lock.environment && lock.environment !== environment) return { kind: 'environment', lock };
    if (!lock.intent) {
      // Legacy lock (pre-recovery deploy): captured or fresh pending keeps the old duplicate answer.
      const stale = lock.status === 'pending' && lock.createdAtMs && (nowMs - Number(lock.createdAtMs)) > LEGACY_STALE_MS;
      if (lock.status === 'captured' || !stale || !adoptLegacy) return { kind: 'duplicate', lock };
      const adopted = { ...lock, flow, environment, requestKey, intent, intentProven: intentProven === true, captureState: 'posted', settleOpen: true, settleSinceMs: nowMs, claimToken, claimUntil: nowMs + CLAIM_LEASE_MS, stages: lock.stages || {}, ...(await reviewMark()) };
      tx.set(ref, adopted, { merge: true });
      return { kind: 'claimed', attempt: { ref, db, claimToken, lock: adopted, recovering: true } };
    }
    if (Number(lock.claimUntil) > nowMs) return { kind: 'in_progress', lock };
    const mark = await reviewMark();
    tx.set(ref, { claimToken, claimUntil: nowMs + CLAIM_LEASE_MS, ...mark }, { merge: true });
    return { kind: 'claimed', attempt: { ref, db, claimToken, lock: { ...lock, claimToken, ...mark }, recovering: true } };
  });
}

/**
 * r19: a verified PayPal CAPTURED webhook for a voided order (the void was wrong — e.g. a lost record). The tombstone is
 * turned into a review-quarantined captured lock in ONE transaction: no more "not captured" answers, new orders blocked
 * until the review resolves (isCheckoutUnresolved), the capture evidence kept. Never refunds. Idempotent (a conflict
 * already recorded answers again so the review write can be retried). Other records / other environment => null.
 *   r20: the environment is checked FIRST (also for an existing conflict — never overwritten by another environment);
 *   `alerted` = the operator alert was already sent (voidConflict.alertedAtMs) — markVoidConflictAlerted after sending.
 * @returns {Promise<null | {flow: string, already: boolean, alerted: boolean}>}
 */
export async function quarantineVoidedCapture({ db, orderID, captureID, amountValue, currency, eventId, environment, nowMs = Date.now() }) {
  const ref = db.collection(USED_ORDERS_COLLECTION).doc(orderID);
  const otherEnv = (lock) => {
    const env = lock.environment || (lock.voidConflict && lock.voidConflict.environment);
    return !!env && !!environment && env !== environment;
  };
  const seen = await ref.get(); // common case (no tombstone): one read, no transaction
  const seenLock = seen.exists ? seen.data() || {} : null;
  if (!seenLock || otherEnv(seenLock) || !(seenLock.voidConflict || isVoidTombstone(seenLock))) return null;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const lock = snap.exists ? snap.data() || {} : null;
    if (!lock || otherEnv(lock)) return null;
    if (lock.voidConflict) return { flow: lock.flow || 'single', already: true, alerted: !!lock.voidConflict.alertedAtMs };
    if (!isVoidTombstone(lock)) return null;
    tx.set(ref, omitUndefined({
      status: 'captured', captureState: 'captured', reviewQuarantined: true, voidedReason: lock.reason,
      voidConflict: { captureID: captureID || '', amountValue: amountValue == null ? '' : String(amountValue), currency: currency || '', eventId: eventId || '', environment, detectedAtMs: nowMs },
    }), { merge: true });
    return { flow: lock.flow || 'single', already: false, alerted: false };
  });
}

/** r20: the void-conflict operator alert went out — later redeliveries of the event do not alert again. */
export async function markVoidConflictAlerted({ db, orderID, nowMs = Date.now() }) {
  await db.collection(USED_ORDERS_COLLECTION).doc(orderID).set({ voidConflict: { alertedAtMs: nowMs } }, { merge: true });
}

/**
 * 2026-12-25: PayPal told us (verified webhook) that this order was paid, before our own record knew it. Kept on the record in the
 *   same place that closes an order as unpaid, so a paid order can never be closed: either this is written first (discardAttempt
 *   refuses), or the order is already closed (false — quarantineVoidedCapture takes it from there). The settle sweep looks at once.
 * @returns {Promise<boolean>} true = noted (or nothing left to protect: the order is finished)
 */
export async function notePaidEvidence({ db, orderID, captureID, environment, nowMs = Date.now() }) {
  const ref = db.collection(USED_ORDERS_COLLECTION).doc(orderID);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const lock = snap.exists ? snap.data() || {} : null;
    if (!lock || isVoidTombstone(lock) || lock.voidConflict || (lock.environment && environment && lock.environment !== environment)) return false;
    if (lock.finalized === true || lock.paidEvidenceAtMs) return true;
    tx.set(ref, { paidEvidenceAtMs: nowMs, paidEvidenceCaptureID: captureID || '', unpaidSeenAtMs: 0, ...(lock.settleOpen === true ? { settleNextLookMs: 0 } : {}) }, { merge: true });
    return true;
  });
}

export async function updateAttempt(attempt, patch) {
  await attempt.db.runTransaction(async (tx) => {
    const snap = await tx.get(attempt.ref);
    if (!snap.exists || (snap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    tx.set(attempt.ref, omitUndefined(patch), { merge: true });
  });
}

/**
 * r22 S2: a proven request taking over a POST-less record replaces the input WHOLE (tx.update replaces the `intent` field —
 * set(merge) would merge its sub-fields and keep the previous writer's phone/time/memo). Other fields (stages …) untouched.
 */
export async function replaceAttemptIntent(attempt, { intent, userEmail, product, intentProven }) {
  const COUPON_ID = /^[A-Za-z0-9_-]{1,128}$/;
  await attempt.db.runTransaction(async (tx) => {
    const snap = await tx.get(attempt.ref);
    const lock = snap.exists ? snap.data() || {} : null;
    if (!lock || lock.claimToken !== attempt.claimToken || lock.captureState !== 'none') throw codedError('Payment claim changed', 'CLAIM_LOST');
    // r25: the previous input's coupon (single flow only — cart inputs carry none) is released in this same transaction when
    //   the new input does not keep it and it is still reserved by THIS order — otherwise a success would spend both, a refusal
    //   would leave the old one locked. Same coupon = untouched (its re-lock is idempotent); malformed ids = no release.
    const prev = lock.intent && lock.intent.coupon;
    const next = intent && intent.coupon;
    const kept = !!next && !!prev && next.couponDocId === prev.couponDocId && next.couponUserId === prev.couponUserId;
    const prevRef = prev && !kept && COUPON_ID.test(String(prev.couponDocId)) && COUPON_ID.test(String(prev.couponUserId))
      ? attempt.db.collection('users').doc(prev.couponUserId).collection('coupons').doc(prev.couponDocId) : null;
    const prevSnap = prevRef ? await tx.get(prevRef) : null;
    tx.update(attempt.ref, omitUndefined({ intent, userEmail, product, intentProven: intentProven === true }));
    freeCoupon(tx, prevRef, prevSnap, attempt.ref.id);
  });
}

export async function releaseAttemptClaim(attempt) {
  try { await updateAttempt(attempt, { claimUntil: 0 }); } catch (error) { console.warn('[payment-recovery] claim release skipped:', error.message); }
}

/**
 * Proven nonpayment only: replaces the attempt with the void tombstone in the claim-checked transaction (r19 — a
 * deleted record let a stalled capture or a new claim pay later). Full set: intent and contact data are dropped,
 * the reason is kept. Throws CLAIM_LOST when the claim changed or money/booking evidence exists — callers must then
 * answer UNKNOWN, never NOT_CAPTURED.
 *   r20 opts.voidOrder=false: a request WITHOUT same-order proof only deletes its attempt (r18 behaviour) — whoever
 *     merely knows the orderID must not void someone else's order. The tombstone is for proven requests only.
 *   r20 opts.releaseCoupon: coupon doc reserved for THIS order — released in the same transaction (only while it is
 *     still reserved by this orderID), so a voided order can never keep a coupon isUsed/pendingCapture.
 *   2026-12-20: a payment under review (reviewQuarantined) was captured — it is never discarded.
 */
export async function discardAttempt(attempt, reason = 'not_captured', { voidOrder = true, releaseCoupon = null } = {}) {
  await attempt.db.runTransaction(async (tx) => {
    const snap = await tx.get(attempt.ref);
    const coupon = releaseCoupon ? await tx.get(releaseCoupon) : null;
    const lock = snap.exists ? snap.data() || {} : null;
    if (!lock || lock.claimToken !== attempt.claimToken || lock.captureVerified || lock.paidEvidenceAtMs || lock.bookingDurable || lock.finalized === true || lock.reviewQuarantined === true) {
      throw codedError('Attempt cannot be discarded', 'CLAIM_LOST');
    }
    if (voidOrder) {
      closeUnpaid(tx, { ref: attempt.ref, flow: lock.flow, environment: lock.environment, reason, couponRef: releaseCoupon, couponSnap: coupon });
    } else {
      tx.delete(attempt.ref);
      freeCoupon(tx, releaseCoupon, coupon, attempt.ref.id);
    }
  });
}

/**
 * r19: a same-order check found no attempt record. Absence alone is not proof (lost/legacy records, a capture
 * about to start), so PayPal is read first (GET — never a capture):
 *   captured                 → no tombstone; "payment received, do not pay again" (202) + operator check
 *   approved / not_captured  → tombstone only if the record is STILL absent in the transaction → order_voided (409)
 *   lookup failed / unknown, a record appeared meanwhile, or the payment is under review → UNKNOWN (202), no tombstone
 *   the order is already booked with a capture number (2026-12-20) → "payment received" (202) + operator check, no tombstone
 * `proven` = same-order proof (cookie/owner). Unproven legacy-open snapshots never write a tombstone.
 * `lookupOrder()` (handler-supplied: OAuth + fetchPaypalOrder) may throw → unknown.
 * `releaseCoupon` (2026-12-20): the coupon this order was charged with (the lost record may have reserved it) — given back
 *   together with the tombstone (closeUnpaid).
 * @returns {Promise<{status:number, body:object, alert?:string}>}
 */
export async function resolveAbsentAttempt({ db, orderID, flow, environment, proven, lookupOrder, releaseCoupon = null, nowMs = Date.now() }) {
  const unknown = (reason) => ({ status: 202, body: pendingPaymentResponse({ orderID, flow, paymentStatus: 'CAPTURE_UNKNOWN' }), reason });
  const received = (alert, paymentStatus = 'CAPTURED') => ({ status: 202, body: pendingPaymentResponse({ orderID, flow, paymentStatus, moneyMoved: paymentStatus !== 'CAPTURED', review: true }), alert }); // the operator is told and decides
  if (!proven) return { status: 409, body: { ...notCapturedResponse({ orderID, flow, reason: 'no_attempt_record' }), evidence: 'no_attempt_record' } };
  let lookup;
  try { lookup = await lookupOrder(); } catch (error) { lookup = { state: 'unknown', reason: `lookup-${(error && error.code) || 'failed'}` }; }
  const ref = db.collection(USED_ORDERS_COLLECTION).doc(orderID);
  if (lookup.state === 'captured') {
    const seen = notTaken(lookup.capture) || (captureNodes(lookup.capture)[0] || {}).status === 'PENDING' ? 'CAPTURE_UNKNOWN' : 'CAPTURED'; // held or refused = not received
    // r20: another tab's capture may have created (and even finalized) the record during the read — answer from that
    //   record, no "record lost" alert. Only a record still absent is the critical case.
    let now;
    try { now = await ref.get(); } catch {
      // r21: the re-read failed — never a 500 with the Firestore text: payment received (do not pay again) + a conservative alert.
      return received('reread-failed', seen);
    }
    const lock = now.exists ? now.data() || {} : null;
    if (lock && lock.finalized === true && lock.finalResponse && lock.finalResponse.body) {
      return { status: lock.finalResponse.status || 200, body: { ...lock.finalResponse.body, replayed: true } };
    }
    if (lock) return { status: 202, body: pendingPaymentResponse({ orderID, flow, ...paymentState(lock), inProgress: Number(lock.claimUntil) > nowMs }) };
    return received('captured-without-attempt-record', seen);
  }
  if (lookup.state !== 'approved' && lookup.state !== 'not_captured') return unknown(lookup.reason || 'lookup-unknown');
  let outcome;
  let closedFor; // why another request closed it meanwhile
  try {
    outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      closedFor = snap.exists ? (snap.data() || {}).reason : undefined;
      if (snap.exists) return isVoidTombstone(snap.data() || {}) ? 'voided' : 'attempt-appeared';
      const paid = await paidWithoutRecord(tx, db, orderID, flow);
      if (paid) return paid;
      const coupon = releaseCoupon ? await tx.get(releaseCoupon) : null;
      closeUnpaid(tx, { ref, flow, environment, reason: 'no_attempt_record', nowMs, couponRef: releaseCoupon, couponSnap: coupon });
      return 'voided';
    });
  } catch {
    return unknown('void-write-failed'); // r22 S3: never a 500 with Firestore text; nothing written → the next check retries
  }
  if (outcome === 'booked') return received('booked-but-paypal-says-not-paid');
  return outcome === 'voided' ? { status: 409, body: orderVoidedResponse({ orderID, flow, reason: closedFor }) } : unknown(outcome);
}

export async function finalizeAttempt(attempt, patch = {}) {
  await updateAttempt(attempt, { settleOpen: false, ...patch, finalized: true, finalizedAtMs: Date.now(), claimUntil: 0 });
}

// ── Provider reconciliation ──────────────────────────────────────────────────
function captureNodes(order) {
  const unit = order && Array.isArray(order.purchase_units) ? order.purchase_units[0] : null;
  return unit && unit.payments && Array.isArray(unit.payments.captures) ? unit.payments.captures : [];
}

export function classifyOrderLookup(order, orderID) {
  if (!order || typeof order !== 'object' || (order.id && order.id !== orderID)) return { state: 'unknown', reason: 'lookup-mismatch' };
  if (order.status === 'COMPLETED' || captureNodes(order).length > 0) return { state: 'captured', capture: order };
  if (order.status === 'APPROVED') return { state: 'approved' };
  if (['CREATED', 'SAVED', 'VOIDED', 'PAYER_ACTION_REQUIRED'].includes(order.status)) return { state: 'not_captured', reason: `order-${order.status}` };
  return { state: 'unknown', reason: `order-${order.status || 'unknown'}` };
}

/**
 * Only these PayPal 422 issues prove that the capture request was processed and refused. Any other
 * 4xx (401/403/404/409/429, generic validation) is NOT proof the order never captured — stay unknown.
 */
export const DEFINITIVE_DECLINE_ISSUES = Object.freeze([
  'INSTRUMENT_DECLINED', 'ORDER_NOT_APPROVED', 'ORDER_EXPIRED', 'TRANSACTION_REFUSED', 'PAYER_CANNOT_PAY',
  'PAYEE_BLOCKED_TRANSACTION', 'MAX_NUMBER_OF_PAYMENT_ATTEMPTS_EXCEEDED', 'PAYER_ACCOUNT_RESTRICTED', 'PAYER_ACCOUNT_LOCKED_OR_CLOSED',
]);

export function classifyCaptureResponse({ status, body, parseError }, orderID) {
  if (parseError || !body || typeof body !== 'object') return { state: 'unknown', reason: `capture-unparsable-${status || 0}` };
  if (status >= 200 && status < 300) {
    if (body.id && body.id !== orderID) return { state: 'unknown', reason: 'capture-id-mismatch' };
    return body.status === 'COMPLETED' ? { state: 'captured', capture: body } : { state: 'unknown', reason: `capture-status-${body.status || 'unknown'}` };
  }
  const issues = Array.isArray(body.details) ? body.details.map((d) => d && d.issue).filter(Boolean) : [];
  if (issues.includes('ORDER_ALREADY_CAPTURED')) return { state: 'already_captured' };
  const decline = issues.find((issue) => DEFINITIVE_DECLINE_ISSUES.includes(issue));
  if (status === 422 && decline) return { state: 'not_captured', reason: decline };
  return { state: 'unknown', reason: `http-${status}${issues[0] ? `-${issues[0]}` : body.name ? `-${body.name}` : ''}` };
}

export async function fetchPaypalOrder({ baseUrl, accessToken, orderID, timeoutMs = 20_000 }) {
  try {
    const response = await fetch(`${baseUrl}/v2/checkout/orders/${orderID}`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { return { state: 'unknown', reason: `lookup-unparsable-${response.status}` }; }
    // r26: every lookup failure, 404 included, stays 'unknown' (r25's "404 = nonpayment" reverted — a valid order can answer
    //   404 under an environment/account mismatch, and a tombstone is written before the environment check).
    if (!response.ok) return { state: 'unknown', reason: `lookup-http-${response.status}` };
    return classifyOrderLookup(body, orderID);
  } catch (error) {
    return { state: 'unknown', reason: `lookup-${error.name === 'TimeoutError' ? 'timeout' : 'network'}` };
  }
}

/**
 * Resolves the payment state for a claimed attempt.
 *   captured     { capture } provider object (POST or GET shape) or { verified } stored summary
 *   unknown      keep every reservation; respond 202
 *   not_captured provider proved the order never captured
 * `postCapture()` is supplied by the handler (keeps the PayPal-Request-Id literal there) and returns {status, body, parseError}.
 * `forbidPost` (a pre-capture refusal was decided, or a same-order check): recovery of an already-paid result only — the order
 * is looked up (or `lookup` is reused) and postCapture is never called. An APPROVED order answers unknown when a charge may have
 * been sent before, and not_captured when none ever was (2026-12-22).
 *
 * 2026-12-20 `sent` in the answer = a capture request of this order may have reached PayPal, now or before. Only then may a handler
 * record 'unknown': an order that was never sent stays closable however often PayPal does not answer. The note "about to charge"
 * may have been stored although its answer got lost — nothing was sent, so 'none' is written back here.
 * `refuseCharge()` (optional) names a reason not to charge any more (concert van: booking closed, show changed; any trip: the operator closed that day). May be async. Asked right before
 *   every charge request. `retry: true` = a request was sent before and PayPal took nothing yet: the concert van finishes such a charge
 *   like any other (PayPal keeps the guest's approval for 3 hours); a day the operator closed is not charged by a repeat either.
 */
export async function reconcileCapture({ attempt, ...request }) {
  const lock = attempt.lock || {};
  if (lock.captureVerified) return stillPaid({ attempt, ...request });
  const result = { sent: lock.captureState !== 'none', ...(await lookUpOrCharge({ attempt, ...request })) };
  if (result.state === 'unknown' && !result.sent) {
    await updateAttempt(attempt, { captureState: 'none', settleOpen: false })
      .catch((error) => console.warn('[payment-recovery] "never sent" not written back:', request.orderID, error.message));
  }
  return result;
}

/**
 * 2026-12-25: the money was verified in an earlier run that did not finish. Before the order is confirmed now, PayPal is asked whether the
 *   money is still here — it may have been refunded or declined a minute later. Changed = the fresh answer, which the handler checks like a
 *   first one. No answer = nothing is confirmed; the settle sweep asks again. A booking already stored and stopped (refund, cancel) needs
 *   no answer: the handler ends it by the booking itself.
 */
async function stillPaid({ attempt, orderID, baseUrl, accessToken, bookingIDs = [orderID] }) {
  const lock = attempt.lock;
  const stored = { state: 'captured', verified: lock.captureVerified, source: 'store' };
  if (!attempt.recovering) return stored;
  if (lock.bookingDurable === true) {
    const { over, needsLook } = await storedBookingsOver(attempt, bookingIDs);
    if (over) {
      // The booking is over. A payment that was under review may have been refused since: then the guest is not told that they paid.
      if (needsLook) {
        const { capture, state, reason } = await fetchPaypalOrder({ baseUrl, accessToken, orderID });
        if (!capture) return { state: 'unknown', reason: `paid-before-now-${reason || state}`, sent: true, source: 'get' }; // asked again later, never closed as paid
        lock.moneyMovedAs = notTaken(capture); // closeOver stores it
        lock.captureVerified = reviewEnded(lock.captureVerified, captureNodes(capture)[0]);
        stored.verified = lock.captureVerified;
      }
      return stored;
    }
  }
  const lookup = await fetchPaypalOrder({ baseUrl, accessToken, orderID });
  if (lookup.state !== 'captured') return { state: 'unknown', reason: `paid-before-now-${lookup.reason || lookup.state}`, sent: true, source: 'get' };
  const node = captureNodes(lookup.capture)[0];
  if (node && node.status === (lock.captureVerified.pending ? 'PENDING' : 'COMPLETED')) return stored;
  // A hold that was released since, or part of the money given back (one line of a cart, or by the operator): each booking's own status decides.
  if (node && ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(node.status) && lock.bookingDurable === true) return { ...stored, verified: reviewEnded(lock.captureVerified, node) };
  // The booking is stored but the money moved: nothing more goes out. A refund's own news stops the booking; for a refused payment the operator is told and decides.
  if (lock.bookingDurable === true) {
    const moneyMovedAs = (node && node.status) || 'no-capture';
    return { state: 'unknown', reason: `paid-before-now-${moneyMovedAs}`, moneyMovedAs, sent: true, source: 'get' };
  }
  return { ...lookup, source: 'get' };
}

/** Every stored booking of a paid order is stopped (refund, cancel). PayPal is still asked when the payment was under review, unless a full refund is proven. */
async function storedBookingsOver({ db, lock }, bookingIDs) {
  const bookings = await Promise.all(bookingIDs.map((id) => readDoc(db, 'bookings', id)));
  const over = bookings.length > 0 && bookings.every((booking) => isStoppedBookingStatus((booking || {}).status));
  return { over, needsLook: !!lock.captureVerified.pending && !bookings.every((booking) => fullRefundProofMatchesCapture((booking || {}).fullRefundProof, lock)) };
}
/** 2026-12-25: this order can be ended by its bookings alone (see stillPaid): no PayPal sign-in is needed, so its outage does not keep the order open. */
export async function endsWithoutPaypal(attempt, bookingIDs) {
  const lock = attempt.lock || {};
  if (!attempt.recovering || !lock.captureVerified || lock.bookingDurable !== true) return false;
  const { over, needsLook } = await storedBookingsOver(attempt, bookingIDs);
  return over && !needsLook;
}

/** The stored summary, without "under review" once PayPal has the money. */
const reviewEnded = (verified, node) => (verified.pending && node && ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(node.status) ? { ...verified, pending: false } : verified);

async function readDoc(db, name, id) {
  const snap = await db.collection(name).doc(id).get();
  return snap.exists ? snap.data() || {} : null;
}

/** The money of this order went back in full before a booking was made: nothing to book, nothing to alert. */
export function refundedInFull(reconciled, expectedMinor) {
  const nodes = captureNodes(reconciled.capture);
  return nodes.length === 1 && nodes[0].status === 'REFUNDED' && !!nodes[0].amount && nodes[0].amount.currency_code === 'USD'
    && toMinorUnits(nodes[0].amount.value, 'USD') === expectedMinor;
}
/*
 * 2026-12-25: an order that WAS paid and is over (refunded, or its booking was cancelled). Never "payment was not completed": the guest
 *   would pay again while the first refund is still on its way. `closed: true` lets the guest's screen go of the order.
 *   closedAs: 'unpaid' = PayPal refused the payment after the booking was stored · 'refunded' = PayPal proved it · 'refunding' = asked for, not proven yet · 'cancelled' = nothing is known about a refund.
 */
const CLOSED_TEXT = {
  refunded: 'This payment was refunded and there is no booking. You can make a new booking.',
  unpaid: 'This booking was cancelled and the payment was not completed. You can make a new booking.',
  refunding: 'This booking was cancelled and the refund is being processed. Please check your refund before you pay again.',
  cancelled: 'This booking was cancelled. Please contact us about your payment before you pay again.',
};
export function closedOrderResponse({ orderID, flow, closedAs, lock = null }) {
  const underReview = !!((lock || {}).captureVerified || {}).pending; // nobody has seen how the review ended
  return {
    ok: false, code: 'ORDER_CLOSED', orderID, flow, finalized: true, closed: true, retryable: false, closedAs,
    paymentStatus: { refunded: 'REFUNDED', unpaid: 'NOT_CAPTURED' }[closedAs] || (underReview ? 'CAPTURE_UNKNOWN' : 'CAPTURED'), error: CLOSED_TEXT[closedAs],
  };
}
/** What a stopped booking says about the money. null = the booking is not over. */
export function closedAsOf(booking, lock) {
  if (!booking || !isStoppedBookingStatus(booking.status)) return null;
  if (wasRefused(lock)) return 'unpaid';
  if (String(booking.status).toUpperCase() === 'REFUND_FAILED') return 'cancelled'; // no money is on its way: "contact us", never "being processed"
  if (fullRefundProofMatchesCapture(booking.fullRefundProof, lock)) return 'refunded';
  if (refundStage(booking) === 'partly') return 'cancelled'; // only part went back and that is done: nothing more is on its way
  const asked = booking.refundOpen === true || !!booking.refundID || !!booking.lastRefundId || ['REFUNDED', 'REFUND_PENDING'].includes(String(booking.status).toUpperCase());
  return asked ? 'refunding' : 'cancelled';
}
/** Ends an order that is over. The coupon it was paid with becomes free again, in the same write. */
export async function closeOver(attempt, { orderID, flow, finalOutcome, closedAs, couponRef = null }) {
  const body = closedOrderResponse({ orderID, flow, closedAs, lock: attempt.lock });
  await attempt.db.runTransaction(async (tx) => {
    const snap = await tx.get(attempt.ref);
    const coupon = couponRef ? await tx.get(couponRef) : null;
    if (!snap.exists || (snap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    tx.set(attempt.ref, { settleOpen: false, finalized: true, finalizedAtMs: Date.now(), claimUntil: 0, finalOutcome, finalResponse: { status: 409, body }, moneyMovedAs: (attempt.lock || {}).moneyMovedAs || null, ...((attempt.lock || {}).captureVerified ? { captureVerified: attempt.lock.captureVerified } : {}) }, { merge: true });
    if (coupon && coupon.exists && (coupon.data() || {}).usedOrderID === orderID) tx.update(couponRef, { isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false });
  });
  return body;
}

/**
 * A finished order asked again: the stored answer may be older than the booking. Reads the booking as it is now.
 *   { status, body } = answer this instead · null = the stored answer still holds. A read that fails throws (never "confirmed" on a guess).
 */
export async function answerFromBooking({ db, orderID, flow, lock, childIDs = [] }) {
  const outcome = lock.finalOutcome;
  if (flow === 'cart') {
    const lines = (await Promise.all(childIDs.map((id) => readDoc(db, 'bookings', id))));
    const closed = lines.map((booking) => closedAsOf(booking, lock));
    if (lines.some(isCancelRunning) && lines.every((booking, i) => closed[i] || isCancelRunning(booking))) return stillCancelling({ orderID, flow });
    // Lines of a cart share one capture: "refunded" of one line proves nothing about the others.
    if (lines.length && closed.every(Boolean)) {
      const closedAs = wasRefused(lock) ? 'unpaid' : closed.every((as) => as !== 'cancelled') ? 'refunding' : 'cancelled';
      return { status: 409, body: closedOrderResponse({ orderID, flow, closedAs, lock }) };
    }
    // Lines without a seat: confirmed once the operator took every one that is still on.
    if (outcome === SEAT_FULL && lines.every((booking, i) => closed[i] || (booking && booking.seatUnconfirmed !== true))) return seatAccepted(orderID, 'Cart booking confirmed.');
    return null;
  }
  const booking = await readDoc(db, 'bookings', orderID);
  const closedAs = closedAsOf(booking, lock);
  // The promo refund of this very order keeps its own answer: it says why, and that the code can no longer be used.
  const told = (lock.finalResponse || {}).body || {};
  if (closedAs && told.code === 'PROMO_LIMIT_EXCEEDED' && (closedAs === 'refunded' || (told.paymentStatus === 'REFUNDED' && !!told.refundID) || // PayPal's own receipt is in the stored answer
     String(booking.status).toUpperCase() === 'REFUND_PENDING')) return null;
  if (closedAs) return { status: 409, body: closedOrderResponse({ orderID, flow, closedAs, lock }) };
  if (isCancelRunning(booking)) return stillCancelling({ orderID, flow });
  if (outcome === SEAT_FULL && booking && booking.seatUnconfirmed !== true) return seatAccepted(orderID, 'Booking confirmed.');
  return null;
}
/** The cancel has not ended: PayPal may still refuse the refund and the booking stays. Neither "confirmed" nor "cancelled"; the screen keeps the order. */
export const stillCancelling = ({ orderID, flow }) => ({ status: 202, body: { ...pendingPaymentResponse({ orderID, flow, paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: true }), reviewReason: 'cancel_running' } });
const seatAccepted = (orderID, message) => ({ status: 200, body: { ok: true, finalized: true, data: { orderID, currency: 'USD', message } } });

async function lookUpOrCharge({ attempt, orderID, baseUrl, accessToken, postCapture, forbidPost = false, lookup: priorLookup = null, refuseCharge = null, settling = false }) {
  const lock = attempt.lock || {};
  const lookupFirst = forbidPost || attempt.recovering || lock.captureState === 'posted' || lock.captureState === 'unknown';
  const mayHavePosted = lock.captureState === 'posted' || lock.captureState === 'unknown';
  if (lookupFirst) {
    const lookup = priorLookup || await fetchPaypalOrder({ baseUrl, accessToken, orderID });
    // 2026-12-25 settle sweep only: the guest's approval has lapsed (PayPal keeps it 3 hours), so a charge sent before can no longer
    //   land. PayPal says nothing was charged = the order is closed. Any earlier "not charged" answer is only noted (`unpaidSeenAtMs`).
    if (settling && mayHavePosted && lock.reviewQuarantined !== true && !lock.paidEvidenceAtMs) {
      if (chargeNeverLanded(lock, lookup)) return { state: 'not_captured', reason: 'approval-lapsed-never-charged', source: 'get' };
      if (lookup.state === 'approved' || lookup.state === 'not_captured') {
        await updateAttempt(attempt, { unpaidSeenAtMs: Date.now() })
          .catch((error) => console.warn('[payment-recovery] "not charged yet" not noted:', orderID, error.message));
      }
    }
    // r19: after a POST that was (or may have been) sent, CREATED/SAVED/PAYER_ACTION_REQUIRED is not final — a stalled
    //   old worker may still POST. Only VOIDED is final nonpayment there; everything else stays unknown (no tombstone).
    if (mayHavePosted && lookup.state === 'not_captured' && lookup.reason !== 'order-VOIDED') {
      return { state: 'unknown', reason: `${lookup.reason || 'not-captured'}-after-post`, source: 'get' };
    }
    // 2026-12-20: PayPal showed money for this order once (payment under review) — an answer that says otherwise proves nothing.
    if (lock.reviewQuarantined === true && lookup.state !== 'captured') {
      return { state: 'unknown', reason: `${lookup.reason || lookup.state}-under-review`, source: 'get' };
    }
    if (lookup.state !== 'approved') return { ...lookup, source: 'get' };
    // 2026-12-22 Astra final review #1: a check that may not charge finds the order approved but not charged. Never sent from here
    //   (captureState 'none' — the claim keeps every older worker from sending it now) = nothing was charged: the order is closed
    //   (the caller voids it), like an order whose record was lost. Sent before = a charge may still land: it stays "checking".
    if (forbidPost) {
      return mayHavePosted ? { state: 'unknown', reason: 'capture-forbidden-approved', noPost: true, source: 'get' }
        : { state: 'not_captured', reason: 'approved-never-charged', source: 'get' };
    }
  }
  const refusal = refuseCharge ? await refuseCharge({ retry: mayHavePosted }) : null;
  if (refusal && mayHavePosted) {
    // PayPal still shows the order approved, but the earlier request may land at any time: no amount of waiting proves nonpayment.
    //   It is never sent again and never closed here. It stays "checking" until PayPal says captured (booked) or VOIDED (closed above).
    return { state: 'unknown', reason: `${refusal}-after-post`, noPost: true, source: 'get' };
  }
  if (refusal) {
    // Never sent to PayPal, so the order can be closed — but PayPal is asked first (an older record may be lost).
    const lookup = lookupFirst ? null : await fetchPaypalOrder({ baseUrl, accessToken, orderID });
    if (lookup && (lookup.state === 'captured' || lookup.state === 'unknown')) return { ...lookup, noPost: true };
    return { state: 'not_captured', reason: refusal };
  }
  try {
    // settleOpen (2026-12-25): from here until the order is finished the settle sweep follows it (api/_crons/payment-settle-sweep.js).
    //   A charge sent again after PayPal said "not charged" starts a new unknown: looked at soon, and told again if it stays unknown.
    await updateAttempt(attempt, {
      captureState: 'posted', capturePostedAtMs: Date.now(), settleOpen: true, settleSinceMs: Number(lock.settleSinceMs) || Date.now(), settleNextLookMs: 0,
      ...(lock.unpaidSeenAtMs ? { unpaidSeenAtMs: 0, settleUnknownSinceMs: Date.now(), settleAlerted: '' } : {}),
    });
  } catch (error) {
    return { state: 'unknown', reason: `intent-write-${error.code || 'failed'}`, noPost: true };
  }
  let classified;
  try {
    classified = classifyCaptureResponse(await postCapture(), orderID);
  } catch (error) {
    classified = { state: 'unknown', reason: `capture-${error.name === 'TimeoutError' ? 'timeout' : 'network'}` };
  }
  if (classified.state === 'already_captured') {
    const lookup = await fetchPaypalOrder({ baseUrl, accessToken, orderID });
    return lookup.state === 'captured' ? { ...lookup, source: 'get' } : { state: 'unknown', reason: 'already-captured-unverified', sent: true };
  }
  return { ...classified, source: 'post', sent: true };
}

export function summarizeVerifiedCapture({ verdict, capture, payerEmail, payerName, amountValue, captureID }) {
  return {
    captureID, amountValue: amountValue || '', amountMinor: verdict.amountMinor, currency: verdict.currency,
    pending: verdict.pending === true, payerEmail: payerEmail || '', payerName: payerName || '',
    orderStatus: (capture && capture.status) || '', verifiedAtMs: Date.now(),
  };
}

// ── Durable booking + intent ─────────────────────────────────────────────────
/**
 * One transaction: every missing booking doc, every missing retry intent, parent docs, and
 * the attempt record (captured + bookingDurable). Existing bookings/intents are never replaced.
 * @returns {{retryStatus: Record<string,string>, created: string[]}}
 */
export async function persistBookingsAtomically({ db, attempt, bookings, parents = [], lockPatch = {}, timestamp }) {
  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(attempt.ref);
    if (!lockSnap.exists || (lockSnap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    const rows = await Promise.all(bookings.map(async (booking) => {
      const bookingRef = db.collection('bookings').doc(booking.orderID);
      const retryRef = db.collection(RETRIES_COLLECTION).doc(booking.orderID);
      const [bookingSnap, retrySnap] = await Promise.all([tx.get(bookingRef), tx.get(retryRef)]);
      return { booking, bookingRef, retryRef, bookingSnap, retrySnap };
    }));
    const parentSnaps = await Promise.all(parents.map((parent) => tx.get(parent.ref)));
    const retryStatus = {};
    const created = [];
    for (const row of rows) {
      if (!row.bookingSnap.exists) { tx.set(row.bookingRef, { ...row.booking.doc, checksPending: true }); created.push(row.booking.orderID); }
      if (row.retrySnap.exists) {
        retryStatus[row.booking.orderID] = (row.retrySnap.data() || {}).status || 'pending';
      } else {
        retryStatus[row.booking.orderID] = HELD_RETRY_STATUS;
        tx.set(row.retryRef, {
          orderID: row.booking.orderID, retryDocId: row.booking.orderID, payload: retryQueuePayload(row.booking.payload, row.bookingSnap.exists ? row.bookingSnap.data() || {} : row.booking.doc),
          source: row.booking.source, status: HELD_RETRY_STATUS, heldReason: 'awaiting_mandatory_checks',
          outcome: 'retryable', attempts: 0, intentCreatedAt: timestamp, updatedAt: timestamp,
        });
      }
    }
    parents.forEach((parent, index) => {
      if (parent.onlyIfMissing && parentSnaps[index].exists) return;
      tx.set(parent.ref, parent.data, { merge: parent.merge !== false });
    });
    tx.set(attempt.ref, omitUndefined({ ...lockPatch, status: 'captured', captureState: 'captured', bookingDurable: true, bookingDurableAtMs: Date.now(), moneyMovedAs: null }), { merge: true });
    return { retryStatus, created };
  });
}

/** Only a runnable ('pending') intent may be dispatched: held, done, manual and permanent never are. */
export function shouldDispatchRetry(status) {
  return status === RUNNABLE_RETRY_STATUS;
}

/** heldReason of an intent whose seats were refused: a person decides, no sweep reports it again. */
export const SEAT_FULL = 'seat_full';

export function isStoppedBookingStatus(status) {
  return STOPPED_BOOKING_STATUSES.includes(String(status || '').toUpperCase());
}

/**
 * Release gate: opens held intents for normal dispatch once the mandatory checks settled without a
 * terminal outcome. Fails closed inside ONE transaction:
 *   - the caller must still hold the attempt claim (a worker that lost it opens nothing: CLAIM_LOST);
 *   - an intent whose booking is REFUNDED / REFUND_PENDING / cancelled is never opened. A held or pending
 *     one is closed (permanent-failure, attempts kept) so neither the cron nor a replay can dispatch it;
 *   - closed records and already-pending records of active bookings are left untouched.
 *   - 2026-12-25 `holdForSeat` (retryDocIds): the time slot is full. The booking is kept but nothing says "confirmed" to the guest: the
 *     intent stays held (heldReason 'seat_full', the operator was told) and the booking carries `seatUnconfirmed`. The operator sends it
 *     with admin-replay-booking-notifications, or refunds.
 *   - 2026-12-25 `checksPending` on the booking (set when it is first stored): seats and promo code are not settled yet, so the guest's
 *     screens say "processing", not "confirmed". Cleared here, in the same write that opens the intent.
 * @param {{db:object, attempt:object, intents:Array<{retryDocId:string, bookingId:string}>, timestamp:*, holdForSeat?:string[]}} args
 * @returns {Record<string,string>} status per retryDocId: 'pending' | 'stopped' | closed status | 'missing'
 */
export async function releaseHeldIntents({ db, attempt, intents, timestamp, holdForSeat = [] }) {
  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(attempt.ref);
    if (!lockSnap.exists || (lockSnap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    const retryRefs = intents.map((item) => db.collection(RETRIES_COLLECTION).doc(item.retryDocId));
    const bookingRefs = intents.map((item) => db.collection('bookings').doc(item.bookingId || item.retryDocId));
    const [retrySnaps, bookingSnaps] = await Promise.all([
      Promise.all(retryRefs.map((ref) => tx.get(ref))),
      Promise.all(bookingRefs.map((ref) => tx.get(ref))),
    ]);
    const status = {};
    intents.forEach((item, index) => {
      const retry = retrySnaps[index].exists ? retrySnaps[index].data() || {} : null;
      const booking = bookingSnaps[index].exists ? bookingSnaps[index].data() || {} : {};
      const current = retry ? retry.status || RUNNABLE_RETRY_STATUS : 'missing';
      if (isCancelRunning(booking)) throw codedError('The booking is being cancelled right now', 'BOOKING_CHANGING'); // nothing is written; asked again later
      // 2026-12-25: a cancelled / refunded booking is never answered as confirmed, also when its mail had already gone out.
      const closed = !!retry && CLOSED_RETRY_STATES.includes(current);
      const checked = () => { if (booking.checksPending === true || booking.seatUnconfirmed === true) tx.set(bookingRefs[index], { checksPending: false, seatUnconfirmed: false }, { merge: true }); };
      if (closed && !isStoppedBookingStatus(booking.status)) { checked(); status[item.retryDocId] = current; return; }
      if (isStoppedBookingStatus(booking.status)) {
        if (retry && !closed) {
          tx.set(retryRefs[index], {
            status: 'permanent-failure', outcome: 'failed_permanent', heldReason: null,
            lastFailureReason: `booking_stopped:${String(booking.status).toUpperCase()}`, closedAt: timestamp, updatedAt: timestamp,
          }, { merge: true });
        }
        status[item.retryDocId] = 'stopped';
        return;
      }
      // An open mail that did not go out yet is held again too, unless the operator took the booking ("이 예약 받기").
      const accepted = !!booking.seatAcceptedAt && booking.seatUnconfirmed !== true;
      if ((current === HELD_RETRY_STATUS || (current === RUNNABLE_RETRY_STATUS && !accepted)) && holdForSeat.includes(item.retryDocId)) {
        tx.set(retryRefs[index], { status: HELD_RETRY_STATUS, heldReason: SEAT_FULL, updatedAt: timestamp }, { merge: true });
        tx.set(bookingRefs[index], { seatUnconfirmed: true, checksPending: false, updatedAt: timestamp }, { merge: true });
        status[item.retryDocId] = SEAT_FULL;
        return;
      }
      if (current === HELD_RETRY_STATUS) {
        tx.set(retryRefs[index], { status: RUNNABLE_RETRY_STATUS, heldReason: null, releasedAt: timestamp, updatedAt: timestamp }, { merge: true });
        checked();
        status[item.retryDocId] = RUNNABLE_RETRY_STATUS;
        return;
      }
      if (retry) checked();
      status[item.retryDocId] = current;
    });
    return status;
  });
}

/**
 * 2026-12-25: the booking is stored (its mail may even be open to be sent), but PayPal now says the money is gone. Until a refund's news or the
 *   operator stops the booking (PayPal sends us nothing we read for a refused payment), the guest's screens say "processing", no voucher is given and no mail goes out. releaseHeldIntents opens it again if the money is back.
 */
export async function holdUnpaidBookings({ db, attempt, bookingIDs, timestamp }) {
  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(attempt.ref);
    if (!lockSnap.exists || (lockSnap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    const refs = bookingIDs.map((id) => [db.collection('bookings').doc(id), db.collection(RETRIES_COLLECTION).doc(id)]);
    const snaps = await Promise.all(refs.map((pair) => Promise.all(pair.map((ref) => tx.get(ref)))));
    snaps.forEach(([booking, retry], i) => {
      if (!booking.exists || (booking.data() || {}).status !== 'CONFIRMED') return;
      if ((booking.data() || {}).checksPending !== true) tx.set(refs[i][0], { checksPending: true, updatedAt: timestamp }, { merge: true });
      if (retry.exists && (retry.data() || {}).status === RUNNABLE_RETRY_STATUS) tx.set(refs[i][1], { status: HELD_RETRY_STATUS, heldReason: 'awaiting_mandatory_checks', updatedAt: timestamp }, { merge: true });
    });
  });
}

/**
 * Terminal refund-required outcome, written BEFORE any external refund in ONE transaction:
 * attempt record finalized (replays answer the stored terminal response), booking stopped as
 * REFUND_PENDING (never downgrading REFUNDED / cancelled), retry intents closed (never reopened,
 * never dispatched by cron or replay). Pre-existing closed intents keep their status and attempts.
 * 2026-12-25: a booking that was cancelled or refunded meanwhile gets no second refund: nothing is written and the caller must not refund.
 *   BOOKING_OVER = it is stopped already · BOOKING_CHANGING = a cancel or refund is running right now.
 */
export async function recordTerminalBeforeRefund({ db, attempt, orderID, retryDocIds = [], lockPatch, refundReason, timestamp }) {
  const reason = refundReason;
  const bookingRef = db.collection('bookings').doc(orderID);
  const retryRefs = retryDocIds.map((id) => db.collection(RETRIES_COLLECTION).doc(id));
  await db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(attempt.ref);
    if (!lockSnap.exists || (lockSnap.data() || {}).claimToken !== attempt.claimToken) throw codedError('Payment claim changed', 'CLAIM_LOST');
    const [bookingSnap, ...retrySnaps] = await Promise.all([tx.get(bookingRef), ...retryRefs.map((ref) => tx.get(ref))]);
    const booking = bookingSnap.exists ? bookingSnap.data() || {} : {};
    // The library ran this again after its own commit whose answer got lost: the stop is ours. Refunded or cancelled by someone else since = BOOKING_OVER.
    if ((lockSnap.data() || {}).finalized === true && booking.status === 'REFUND_PENDING' && booking.refundReason === reason
      && booking.refundOpen !== true && !booking.fullRefundProof && !booking.refundID && !booking.lastRefundId) return;
    if (isStoppedBookingStatus(booking.status)) throw codedError('The booking is already cancelled or refunded', 'BOOKING_OVER');
    if (isCancelRunning(booking) || booking.refundOpen === true) throw codedError('The booking is being cancelled or refunded right now', 'BOOKING_CHANGING');
    tx.set(bookingRef, { status: 'REFUND_PENDING', refundReason: reason, refundRequestedAt: timestamp, processorStatus: 'stopped', updatedAt: timestamp }, { merge: true });
    retrySnaps.forEach((snap, index) => {
      const data = snap.exists ? snap.data() || {} : {};
      if (CLOSED_RETRY_STATES.includes(data.status)) return;
      tx.set(retryRefs[index], {
        status: 'permanent-failure', outcome: 'failed_permanent', lastFailureReason: reason, heldReason: null,
        closedAt: timestamp, updatedAt: timestamp, ...(snap.exists ? {} : { orderID, retryDocId: retryDocIds[index], attempts: 0 }),
      }, { merge: true });
    });
    tx.set(attempt.ref, omitUndefined({ ...lockPatch, finalized: true, finalizedAtMs: Date.now(), claimUntil: 0, settleOpen: false }), { merge: true });
  });
}

/**
 * After a successful external refund: REFUND_PENDING => REFUNDED only (never from any other state).
 * `refundID` is stored only together with that transition. Returns true only when THIS call made the
 * transition; already REFUNDED / any other status / missing booking => false (no old refund identity is inferred).
 */
export async function markRefundCompleted({ db, orderID, timestamp, refundID, proof }) {
  const bookingRef = db.collection('bookings').doc(orderID);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(bookingRef);
    const current = snap.exists ? snap.data() || {} : {};
    if (!snap.exists || current.status !== 'REFUND_PENDING') return false;
    tx.set(bookingRef, omitUndefined({
      status: 'REFUNDED', refundedAt: timestamp, updatedAt: timestamp, refundID: refundID || undefined,
      // Strict full-refund proof travels only with this transition (2026-10-21 review item C).
      fullRefundProof: proof ? mergeFullRefundProof(current.fullRefundProof, proof) : undefined,
    }), { merge: true });
    return true;
  });
}

/**
 * Strict receipt proof for a client-visible terminal refund (gates ONLY that response; bookkeeping keeps the
 * helper's ok/final contract). Requires HTTP 2xx, provider status COMPLETED, a non-empty refund id, and a
 * refunded amount + currency equal to the FULL original capture. Pending, failed, partial, other-currency,
 * an error body claiming COMPLETED, or a receipt without amount are never proof.
 * @returns {string|null} the refund id when proven
 */
export function provenFullRefundID(result, { amountMinor, currency }) {
  if (!result || result.ok !== true || result.final !== true) return null;
  const httpStatus = Number(result.httpStatus);
  if (!(httpStatus >= 200 && httpStatus < 300)) return null;
  const refund = result.refund;
  if (!refund || typeof refund !== 'object' || refund.status !== 'COMPLETED') return null;
  if (typeof refund.id !== 'string' || !refund.id.trim()) return null;
  const expectedCurrency = typeof currency === 'string' ? currency.toUpperCase() : '';
  if (!expectedCurrency || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return null;
  const amount = refund.amount;
  if (!amount || typeof amount !== 'object' || amount.currency_code !== expectedCurrency) return null;
  return toMinorUnits(amount.value, expectedCurrency) === amountMinor ? refund.id : null;
}

/**
 * Strict full-refund proof stored on bookings/{orderID}.fullRefundProof by paths that verified a FULL refund of
 * THIS capture: the promo auto-refund (provenFullRefundID), cancelBooking (provenFullRefundID on a receipt), or
 * the PayPal webhook when PayPal's own capture status is REFUNDED. Never written for partial/pending refunds,
 * never for cart children (parentOrderID), never for pending_bookings. An existing proof is kept; only refundIDs
 * are unioned. Replay accepts it only when captureID/currency/amountMinor/environment equal lock.captureVerified.
 */
export function buildFullRefundProof({ captureID, currency, amountMinor, refundIDs, source, environment, nowMs = Date.now() }) {
  const ids = Array.from(new Set((Array.isArray(refundIDs) ? refundIDs : [refundIDs]).filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())));
  const env = String(environment || '').toLowerCase();
  if (!captureID || !currency || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || ids.length === 0 || !['live', 'sandbox'].includes(env)) return null;
  return { captureID: String(captureID), currency: String(currency).toUpperCase(), amountMinor, refundIDs: ids, source: String(source || 'unknown'), environment: env, provenAtMs: nowMs };
}

/** Merge rule: keep the existing proof, union refundIDs. Returns the value to store (or the existing one unchanged). */
export function mergeFullRefundProof(existing, incoming) {
  if (!incoming) return existing || null;
  if (!existing || typeof existing !== 'object') return incoming;
  const ids = Array.from(new Set([...(Array.isArray(existing.refundIDs) ? existing.refundIDs : []), ...incoming.refundIDs]));
  return { ...existing, refundIDs: ids };
}

/**
 * Replay gate: the proof must describe exactly the verified capture of this attempt — captureID, currency,
 * amountMinor and environment. A lock without an environment never matches.
 */
export function fullRefundProofMatchesCapture(proof, lock) {
  const cv = lock && lock.captureVerified;
  if (!proof || !cv || typeof proof !== 'object') return false;
  if (!Array.isArray(proof.refundIDs) || !proof.refundIDs.length || !proof.refundIDs.every((id) => typeof id === 'string' && id.trim())) return false;
  if (!proof.captureID || proof.captureID !== cv.captureID) return false;
  if (String(proof.currency || '').toUpperCase() !== String(cv.currency || '').toUpperCase()) return false;
  if (!Number.isSafeInteger(proof.amountMinor) || proof.amountMinor !== cv.amountMinor) return false;
  const env = String(proof.environment || '').toLowerCase();
  if (!['live', 'sandbox'].includes(env)) return false;
  if (!lock.environment || env !== String(lock.environment).toLowerCase()) return false;
  return true;
}

/** Read-only: current strict proof for this order, or null (missing doc / read failure ⇒ null). */
export async function readFullRefundProof({ db, orderID }) {
  try {
    const snap = await db.collection('bookings').doc(orderID).get();
    if (!snap.exists) return null;
    const proof = (snap.data() || {}).fullRefundProof;
    return proof && typeof proof === 'object' ? proof : null;
  } catch { return null; }
}

/** persistRetry callback for triggerBookingProcessor: never resets attempts or closed states. */
export function makeRetryPersister({ db, timestamp }) {
  return async (orderID, payload, reason, meta = {}) => {
    const ref = db.collection(RETRIES_COLLECTION).doc(meta.retryDocId || orderID);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists ? snap.data() || {} : null;
      // 새로 만들 때만 예약 문서와 견줘 같은 칸만 참조로 줄인다(retry-payload.js). 문서가 없으면 아무 칸도 참조로 안 바꾼다.
      const bookingSnap = existing && existing.payload ? null : await tx.get(db.collection('bookings').doc(orderID));
      if (existing && CLOSED_RETRY_STATES.includes(existing.status)) {
        tx.set(ref, { lastFailureAt: timestamp, lastFailureReason: reason, staleResultIgnored: true }, { merge: true });
        return;
      }
      tx.set(ref, omitUndefined({
        orderID, retryDocId: meta.retryDocId || orderID, payload: existing && existing.payload ? existing.payload : retryQueuePayload(payload, bookingSnap && bookingSnap.exists ? bookingSnap.data() || {} : {}),
        source: existing && existing.source ? existing.source : meta.source, status: meta.status || 'pending',
        outcome: meta.outcome || 'retryable', stepStatus: meta.stepStatus || null, lastFailureAt: timestamp,
        lastFailureReason: reason, attempts: existing ? Number(existing.attempts || 0) : 0,
        firstFailureAt: existing && existing.firstFailureAt ? existing.firstFailureAt : timestamp,
      }), { merge: true });
    });
  };
}

/** Records a processor outcome without downgrading done/manual/permanent intents or completed bookings. */
export async function recordProcessorResult({ db, orderID, retryDocId, result, timestamp }) {
  const retryRef = db.collection(RETRIES_COLLECTION).doc(retryDocId || orderID);
  const bookingRef = db.collection('bookings').doc(orderID);
  await db.runTransaction(async (tx) => {
    const [retrySnap, bookingSnap] = await Promise.all([tx.get(retryRef), tx.get(bookingRef)]);
    const retry = retrySnap.exists ? retrySnap.data() || {} : {};
    const booking = bookingSnap.exists ? bookingSnap.data() || {} : {};
    if (result && result.ok) {
      if (retry.status !== 'done') tx.set(retryRef, { status: 'done', outcome: result.outcome || 'completed', completedAt: timestamp, updatedAt: timestamp }, { merge: true });
      if (booking.processorStatus !== 'completed') {
        tx.set(bookingRef, { processorStatus: 'completed', processorOutcome: result.outcome || 'completed', processorCompletedAt: timestamp, updatedAt: timestamp }, { merge: true });
      }
      return;
    }
    if (!CLOSED_RETRY_STATES.includes(retry.status)) {
      tx.set(retryRef, omitUndefined({
        status: (result && result.docStatus) || 'pending', outcome: (result && result.outcome) || 'retryable',
        stepStatus: (result && result.stepStatus) || null, lastFailureReason: (result && result.reason) || 'unknown', updatedAt: timestamp,
      }), { merge: true });
    }
    if (booking.processorStatus !== 'completed') {
      tx.set(bookingRef, {
        processorStatus: (result && result.docStatus) || 'pending', processorOutcome: (result && result.outcome) || 'retryable',
        processorLastError: (result && result.reason) || 'unknown', updatedAt: timestamp,
      }, { merge: true });
    }
  });
}

export async function withBackoff(task, delaysMs = [200, 500, 1000]) {
  let lastError = null;
  for (let attempt = 0; attempt < delaysMs.length; attempt++) {
    try {
      return { ok: true, value: await task(attempt) };
    } catch (error) {
      lastError = error;
      if (error && error.code === 'CLAIM_LOST') break;
      if (attempt < delaysMs.length - 1) await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
  return { ok: false, error: lastError };
}
