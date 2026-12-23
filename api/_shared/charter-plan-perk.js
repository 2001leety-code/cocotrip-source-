/**
 * 차터 예약 손님 AI 플래너 무료 이용권 — 발급·회수 (2026-12-23).
 *
 * 이용권 = 이미 있는 AI 무료 쿠폰 문서(users/{uid}/coupons, productScope 'ai-plan'·type 'free')라 플래너의 0원 경로를 그대로 쓴다.
 * 결제·예약·환불 코드에서 부르지 않는다: 회원이 마이페이지나 플래너 구매 화면을 열 때 본인 예약을 찾아 넣는다
 *   → 여기서 무엇이 실패해도 결제·예약은 그대로고, 비회원 결제·늦은 확정(재처리·입금 확인)도 다음에 열 때 들어온다.
 * 한 예약에 한 번: 예약 문서의 charterPlanCoupon 표시와 쿠폰 문서를 한 트랜잭션에서 함께 적는다(동시 호출·다른 계정 포함).
 * 취소·환불: 여기서는 화면 목록만 맞춘다. 진짜 차단 = 쓸 때 paymentGate 가 예약을 다시 읽는 검사.
 */
import { randomInt } from 'node:crypto';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isCartChildBooking, loadOwnedCartBookings, MAX_CART_LINES_PER_ORDER } from './owned-cart-bookings.js';
import {
  CHARTER_PLAN_PERK_CODE_PREFIX, CHARTER_PLAN_PERK_FROM_MS, CHARTER_PLAN_PERK_MAX_DAYS, CHARTER_PLAN_PERK_SOURCE, CHARTER_PLAN_PERK_VALID_MS,
  CHARTER_PLAN_PERK_LIVE, charterPlanPerkBookingState, isCharterPlanPerkPeriod, isCharterPlanPerkProduct,
} from './charter-plan-perk-policy.js';

const REVOKED_REASON = 'charter-booking-not-active';
const PAGE = 500;
// payerMatchEmail = 결제 저장부가 적는 소문자 사본. PayPal 이 준 원문(payerEmail)에는 대문자가 섞일 수 있다.
//   이 칸이 배포되기 전 기록에는 사본이 없다 → 이용권 시작부터 이 시각까지 만든 것만 원문을 소문자로 바꿔 직접 견준다(기간이 닫혀 있어 읽는 양이 늘지 않는다).
//   🔴 배포가 이 시각보다 늦어지면 같이 늦춘다.
const COPY_SURE_FROM_MS = Date.parse('2027-01-08T00:00:00+09:00');
const SETTLED_LOG = new Set(['processed', 'duplicate', 'unmatched']); // 서명 검증을 지난 웹훅 기록(장바구니 정산 알림은 unmatched 로 남는다)
const MANUAL_PAID = new Set(['manual_confirmed', 'webhook_confirmed']);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 글자(I, O, 0, 1) 제외

const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
const sameEmail = (v, mail) => nonEmpty(v) && v.trim().toLowerCase() === mail;

/** 이 예약이 이용권을 받을 수 있나(누구 것인지는 따로 본다). */
export function isPerkEligibleBooking(id, booking) {
  const b = booking || {};
  if (!isCharterPlanPerkProduct(b.productType) || b.charterPlanCoupon) return false;
  if (charterPlanPerkBookingState(b) !== 'live') return false;
  const paid = (b.paymentVerified === true && nonEmpty(b.captureID)) || MANUAL_PAID.has(b.paymentStatus);
  if (!paid || isAdminBypassBooking({ ...b, id })) return false;
  // 시험 결제 예약으로 실서비스 이용권을 만들지 않는다.
  if (b.paypalEnvironment === 'sandbox' && process.env.VERCEL_ENV === 'production') return false;
  return isCharterPlanPerkPeriod(b.bookingRef || id, b.createdAt);
}

/** 조회 결과를 끝까지 읽는다 — 앞에 무엇이 얼마나 쌓였든 뒤의 예약이 빠지지 않게. */
async function readAll(query) {
  const docs = [];
  for (let q = query.limit(PAGE); ;) {
    const page = (await q.get()).docs;
    docs.push(...page);
    if (page.length < PAGE) return docs;
    q = query.startAfter(page[page.length - 1]).limit(PAGE);
  }
}

/** 소문자 사본이 없는 문서 중 결제자가 mail 인 것. */
async function docsWithoutCopy(col, mail) {
  const early = await readAll(col.where('createdAt', '>=', new Date(CHARTER_PLAN_PERK_FROM_MS)).where('createdAt', '<', new Date(COPY_SURE_FROM_MS)).orderBy('createdAt'));
  return early.filter((d) => {
    const b = d.data() || {};
    return !nonEmpty(b.payerMatchEmail) && sameEmail(b.payerEmail, mail);
  });
}

/** 결제자 이메일이 mail 인 문서(bookings·carts). */
async function docsByPayer(db, collection, mail) {
  const col = db.collection(collection);
  const [byCopy, early] = await Promise.all([
    readAll(col.where('payerMatchEmail', '==', mail)),
    docsWithoutCopy(col, mail),
  ]);
  return [...byCopy, ...early];
}

/**
 * PayPal 이 결제를 받아만 두고 정산을 보류(PENDING)했나. 예약은 확정으로 저장되지만 나중에 실패할 수 있어, 정산됐다는
 * 웹훅(PAYMENT.CAPTURE.COMPLETED)이 온 뒤에 이용권을 준다. 결제 시도 기록을 같이 보는 까닭 = 장바구니 줄 예약에는 보류 표시가 없다.
 */
async function awaitingSettlement(db, id, b) {
  if (b.paymentVerified !== true) return false; // QR = 운영자가 입금을 확인한 예약
  if (b.paymentPending !== true) {
    const attempt = await db.collection('used_paypal_orders').doc(b.parentOrderID || id).get();
    if (!attempt.exists || ((attempt.data() || {}).captureVerified || {}).pending !== true) return false;
  }
  return !(await webhookLogs(db, 'paypalTxId', b)).some((e) => e.eventType === 'PAYMENT.CAPTURE.COMPLETED' && SETTLED_LOG.has(e.status));
}

/** 이 예약의 결제(capture)를 가리키는 같은 환경의 웹훅 기록. */
async function webhookLogs(db, field, b) {
  return (await readAll(db.collection('paypal_webhook_log').where(`detail.${field}`, '==', b.captureID))).map((d) => d.data() || {})
    .filter((e) => e.paypalEnvironment === (b.paypalEnvironment || 'live'));
}

/**
 * 줄이 여러 개인 장바구니는 환불 웹훅이 어느 줄 환불인지 몰라 예약 상태를 바꾸지 않고 'ambiguous' 로만 남긴다.
 * 돌려준 돈이 낸 돈만큼이면 모든 줄이 환불된 것이다. 일부만 돌려준 것은 운영자가 그 줄을 취소로 바꿀 때 막힌다(단품의 일부 환불과 같다).
 */
async function cartRefunded(db, b) {
  if (!b || !nonEmpty(b.parentOrderID) || !nonEmpty(b.captureID)) return false;
  const back = (await webhookLogs(db, 'captureId', b)).filter((e) => e.eventType === 'PAYMENT.CAPTURE.REFUNDED' && e.status === 'ambiguous')
    .reduce((sum, e) => sum + Math.round(Number((e.detail || {}).refundedUSD || 0) * 100), 0);
  if (back <= 0) return false;
  const attempt = await db.collection('used_paypal_orders').doc(b.parentOrderID).get();
  const paid = Number((((attempt.exists && attempt.data()) || {}).captureVerified || {}).amountMinor || 0);
  return back >= paid;
}

/** 비회원 장바구니: 결제 이메일이 같은 cart 의 자식 예약. 회원 cart(ownerUid)는 loadOwnedCartBookings 만 믿는다. */
async function loadGuestCartBookings(db, email) {
  const ids = [...new Set((await docsByPayer(db, 'carts', email)).map((d) => d.id))];
  if (!ids.length) return [];
  const orders = await db.getAll(...ids.map((id) => db.collection('cart_orders').doc(id)));
  const refs = [];
  for (const snap of orders) {
    const o = snap.exists ? snap.data() || {} : {};
    if (o.ownerUid || o.status !== 'captured' || !Array.isArray(o.lines)) continue;
    o.lines.slice(0, MAX_CART_LINES_PER_ORDER).forEach((line, i) => {
      const lineId = (line && line.lineId) || `L${i}`;
      if (/^L\d{1,3}$/.test(lineId)) refs.push(db.collection('bookings').doc(`${snap.id}__${lineId}`));
    });
  }
  if (!refs.length) return [];
  return (await db.getAll(...refs)).filter((s) => s.exists).map((s) => ({ id: s.id, data: s.data() || {} }));
}

/**
 * 이 예약이 로그인한 사람 것인가. 로그인해서 낸 예약 = 그 회원만.
 * 비회원 PayPal 결제 = 실제로 돈을 낸 PayPal 계정의 이메일만 본다. 예약자·화면 이메일은 결제한 사람이 아무 주소나 적을 수 있어 근거가 아니다.
 * QR 입금 예약에는 PayPal 이메일이 없다 → 확인 메일을 받는, 예약할 때 적은 이메일.
 */
function ownsBooking(b, uid, mail) {
  if (b.uid) return b.uid === uid;
  if (!mail) return false;
  return sameEmail(b.paymentVerified === true ? b.payerEmail : b.userEmail, mail);
}

/** 로그인한 사람의 예약. 이메일은 확인된 것만 쓴다(남의 주소로 가입해 가져가지 못하게). */
async function loadMemberBookings(db, { uid, email, emailVerified }) {
  const bookings = db.collection('bookings');
  const byField = (field, value) => readAll(bookings.where(field, '==', value));
  const mail = emailVerified && email ? email : '';
  // 장바구니 조회가 실패해도 일반 예약의 이용권은 넣는다. 부르는 쪽이 '이용권 없음'으로 답하지 않게 실패를 알려 준다.
  let cartError = null;
  const cartOrNone = (promise) => promise.catch((e) => { cartError = e; return []; });
  const [byUid, byEntered, byPayer, ownCarts, guestCarts] = await Promise.all([
    byField('uid', uid),
    mail ? byField('userEmail', mail) : [],
    mail ? docsByPayer(db, 'bookings', mail) : [],
    cartOrNone(loadOwnedCartBookings(db, uid, CHARTER_PLAN_PERK_LIVE)),
    mail ? cartOrNone(loadGuestCartBookings(db, mail)) : [],
  ]);
  const found = new Map();
  // 이메일은 찾는 데만 쓴다. 주인 판정은 ownsBooking.
  for (const d of [...byUid, ...byEntered, ...byPayer]) {
    const data = d.data() || {};
    if (!isCartChildBooking(data) && ownsBooking(data, uid, mail)) found.set(d.id, data);
  }
  for (const { id, data } of [...ownCarts, ...guestCarts]) found.set(id, data);
  return { found, cartError };
}

const JUST_USED_MS = 30 * 60 * 1000;
const newCode = () => `${CHARTER_PLAN_PERK_CODE_PREFIX}${Array.from({ length: 8 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')}`;

function issueForBooking(db, uid, bookingId, nowMs) {
  const bookingRef = db.collection('bookings').doc(bookingId);
  const couponId = `charter-plan-${bookingId}`;
  const couponRef = db.collection('users').doc(uid).collection('coupons').doc(couponId);
  return db.runTransaction(async (tx) => {
    const booking = await tx.get(bookingRef);
    const coupon = await tx.get(couponRef);
    if (!booking.exists || coupon.exists || !isPerkEligibleBooking(bookingId, booking.data())) return false;
    tx.set(couponRef, {
      code: newCode(), type: 'free', value: 100, label: 'Free AI plan (charter booking)',
      productScope: 'ai-plan', maxDays: CHARTER_PLAN_PERK_MAX_DAYS, isUsed: false,
      expiresAt: nowMs + CHARTER_PLAN_PERK_VALID_MS, createdAt: nowMs,
      source: CHARTER_PLAN_PERK_SOURCE, sourceOrderID: bookingId,
    });
    tx.update(bookingRef, { charterPlanCoupon: { uid, couponId, issuedAtMs: nowMs } });
    return true;
  });
}

// source 로 찾지 않는다: firestore.indexes.json 이 coupons.source 를 묶음 조회 전용으로 바꿔 둬 회원 한 명 조회가 막힐 수 있다.
const issuedPerks = async (db, uid) => (await db.collection('users').doc(uid).collection('coupons').where('productScope', '==', 'ai-plan').get())
  .docs.filter((d) => (d.data() || {}).source === CHARTER_PLAN_PERK_SOURCE);

/** 지금 쓸 수 없는(취소·환불됨, 처리 중) 예약의 안 쓴 이용권을 목록에서 감춘다. 예약이 다시 살아나면 이 함수가 감춘 것만 되돌린다. */
async function syncIssuedPerks(db, uid, nowMs) {
  let revoked = 0;
  for (const issued of (await issuedPerks(db, uid)).filter((d) => (d.data() || {}).isUsed === false)) {
    const { ref } = issued;
    const { sourceOrderID } = issued.data();
    const refunded = nonEmpty(sourceOrderID) && await cartRefunded(db, (await db.collection('bookings').doc(sourceOrderID).get()).data());
    const changed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const c = snap.exists ? snap.data() || {} : {};
      if (c.isUsed !== false || !nonEmpty(c.sourceOrderID)) return false;
      const booking = await tx.get(db.collection('bookings').doc(c.sourceOrderID));
      const state = refunded ? 'ended' : charterPlanPerkBookingState(booking.exists ? booking.data() : null);
      if (state !== 'live' && c.isRevoked !== true) {
        tx.update(ref, { isRevoked: true, revokedAt: nowMs, revokedReason: REVOKED_REASON });
        return true;
      }
      if (state === 'live' && c.isRevoked === true && c.revokedReason === REVOKED_REASON) {
        tx.update(ref, { isRevoked: false, revokedAt: null, revokedReason: null });
      }
      return false;
    });
    if (changed) revoked += 1;
  }
  return revoked;
}

/**
 * @param {object} db
 * @param {{uid: string, email: string|null, emailVerified: boolean}} member 토큰에서 확인한 값만.
 * @returns {Promise<{issued: number, revoked: number, passes: Array<{code: string, maxDays: number, expiresAt: number}>, justUsed: string[]}>} passes = 지금 쓸 수 있는 이용권, justUsed = 방금 쓴 이용권 코드(플랜이 아직 만들어지는 중일 수 있다)
 */
export async function syncCharterPlanPerks(db, member, nowMs = Date.now()) {
  // 목록 맞추기가 실패해도 새 이용권은 넣되, 확인 못 한 이용권을 쓸 수 있다고 답하지 않는다(아래에서 다시 던진다).
  let statusError = null;
  const revoked = await syncIssuedPerks(db, member.uid, nowMs).catch((e) => { statusError = e; return 0; });
  let issued = 0;
  const { found, cartError } = await loadMemberBookings(db, member);
  for (const [id, data] of found) {
    if (isPerkEligibleBooking(id, data) && !await awaitingSettlement(db, id, data) && !await cartRefunded(db, data) && await issueForBooking(db, member.uid, id, nowMs)) issued += 1;
  }
  if (statusError) throw statusError;
  const coupons = (await issuedPerks(db, member.uid)).map((d) => d.data() || {});
  const justUsed = coupons.filter((c) => c.isUsed === true && Date.parse(c.usedAt) > nowMs - JUST_USED_MS).map((c) => c.code);
  const passes = coupons
    .filter((c) => c.isUsed === false && c.isRevoked !== true && c.expiresAt > nowMs)
    .map(({ code, maxDays, expiresAt }) => ({ code, maxDays, expiresAt }));
  if (cartError && !passes.length) throw cartError; // 못 본 장바구니에 이용권이 있을 수 있다 → '없음' 이 아니라 '확인 실패'
  return { issued, revoked, passes, justUsed };
}
