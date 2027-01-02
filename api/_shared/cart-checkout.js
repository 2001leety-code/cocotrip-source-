/**
 * cart-checkout — 한 사람에게 살아 있는 장바구니 주문은 하나 (2027-01-02, 네 번째 검수 뒤 새 구조).
 *
 * 사람마다 문서 하나 `cart_checkouts/{해시}` = { orderID: 지금 주문, paid: 이미 낸 줄의 표들 }.
 *   사람 = 회원이면 회원 번호와 이 브라우저 둘 다, 비회원이면 이 브라우저. 두 문서를 같은 트랜잭션에서 읽고 쓴다.
 * 새 주문을 저장하는 바로 그 트랜잭션에서 앞 주문을 본다:
 *   - 청구를 시작하지 않았다 → 영영 못 내는 주문으로 닫는다(void_not_captured — 청구하는 쪽은 이 표시가 있으면 보내지 않는다).
 *   - 청구하는 중이거나 결과를 모른다 → 새 주문을 만들지 않는다. 화면은 "같은 주문 확인"을 보인다.
 *   - 낸 주문이다 → 그 줄의 표를 paid 에 적는다. 새 주문에 그 표가 있으면 만들지 않는다(예약이 나중에 취소돼도 같다: 새로 담으면 새 표다).
 * 그래서 청구 직전에 다른 주문이나 상품을 따로 묻지 않는다. 결제할 수 있는 주문은 여기서 마지막으로 적힌 하나뿐이다.
 * 줄의 표(key)는 화면이 담을 때마다 새로 붙인다(src/lib/cart-types.ts). 문서에 손님 정보는 없다. 단건 결제는 이 파일을 쓰지 않는다.
 * 투어 시간대 자리는 장바구니가 다루지 않는다 — 그런 투어는 바로 예약만 된다(createCartOrder BOOK_DIRECTLY).
 */
import { createHash } from 'node:crypto';
import { USED_ORDERS_COLLECTION, SNAPSHOT_COLLECTION, closeUnpaid, isVoidTombstone, pendingPaymentResponse, paymentState, wasRefused } from './payment-fulfillment-recovery.js';

export const CART_CHECKOUTS_COLLECTION = 'cart_checkouts';
export const LINE_PAID = 'LINE_ALREADY_PAID';
/** 닫힌 까닭. 화면이 "다른 창에서 새로 주문했어요"라고 말한다. */
export const ORDER_REPLACED = 'ORDER_REPLACED';
const MAX_PAID = 300;

const sha = (value) => createHash('sha256').update(value).digest('hex').slice(0, 40);
const cleanKey = (value) => (typeof value === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(value) ? value : '');

/** 화면이 로그인한 상태라고 말하는가. 표(토큰)를 못 받아 오면 헤더 없이 온다(src/lib/authFetch.ts) — 그래서 몸통의 signedIn 도 본다. */
export const saysSignedIn = (req, body) => (body && body.signedIn === true) || /^Bearer\s/.test((req.headers && req.headers.authorization) || '');
/** 보낸 상품마다 줄의 표('' = 없음). */
export const cartLineKeys = (items) => items.map((item) => cleanKey(item && item.key));
/** 이 주문의 줄 표 — 이 주문을 낸 손님의 화면이 그 줄만 장바구니에서 뺀다. */
export const orderLineKeys = (snapshot) => ((snapshot && snapshot.lines) || []).map((line) => cleanKey(line && line.lineKey)).filter(Boolean);

/**
 * 앞 주문의 결제 기록 → 'open'(보낸 적 없다: 닫아도 된다) · 'busy'(청구하는 중이거나 결과를 모른다) · 'paid'(돈을 받았다) · 'over'(안 받고 끝났다).
 * PayPal 이 거절한 돈은 들어온 적이 없고, 금액을 확인하는 중인 주문(reviewQuarantined)은 돈이 들어온 주문이다.
 */
export function earlierOrderState(lock, nowMs = Date.now()) {
  if (!lock) return 'open';
  if (isVoidTombstone(lock) || lock.captureState === 'not_captured') return 'over';
  if (wasRefused(lock) || lock.finalOutcome === 'refunded_before_booking') return 'over';
  if (lock.finalized === true || lock.reviewQuarantined === true || lock.bookingDurable === true || (lock.captureVerified && !lock.captureVerified.pending)) return 'paid';
  // 청구를 보내기 전에 멈춘 주문. 멈췄던 요청이 되살아나도 "보낸다"를 적을 때 표시가 바뀐 것을 보고 그만둔다(updateAttempt CLAIM_LOST).
  if (lock.captureState === 'none' && !(Number(lock.claimUntil) > nowMs) && !lock.captureVerified && !lock.paidEvidenceAtMs) return 'open';
  return 'busy';
}

async function lookBack({ read, db, uid, browserKey, lineKeys, orderID: own }) {
  const browser = cleanKey(browserKey);
  const refs = [uid && `u:${uid}`, browser && `b:${browser}`].filter(Boolean).map((who) => db.collection(CART_CHECKOUTS_COLLECTION).doc(sha(who)));
  const docs = [];
  for (const ref of refs) { const snap = await read(ref); docs.push((snap.exists && snap.data()) || {}); }
  const paid = new Set(docs.flatMap((doc) => doc.paid || []));
  const open = [];
  let busy = null;
  // 저장은 됐는데 답만 사라지면 Firestore 가 같은 트랜잭션을 한 번 더 돌린다. 그때 문서에는 이미 새 주문이 적혀 있다 — 앞 주문으로 보고 스스로 닫지 않는다.
  for (const orderID of new Set(docs.map((doc) => doc.orderID).filter((id) => id && id !== own))) {
    const lockRef = db.collection(USED_ORDERS_COLLECTION).doc(orderID);
    const lockSnap = await read(lockRef);
    const orderSnap = await read(db.collection(SNAPSHOT_COLLECTION.cart).doc(orderID));
    const lock = lockSnap.exists ? lockSnap.data() || {} : null;
    const order = (orderSnap.exists && orderSnap.data()) || {};
    let state = earlierOrderState(lock);
    // 결제 기록이 사라졌어도 예약이나 검토 문서가 있으면 낸 주문이다(payment-fulfillment-recovery paidWithoutRecord 와 같은 규칙).
    if (!lock && (order.captureID || (await read(db.collection('payment_reviews').doc(orderID))).exists)) state = 'paid';
    if (state === 'paid') orderLineKeys(order).forEach((key) => paid.add(key));
    if (state === 'open') open.push({ ref: lockRef, environment: lock && lock.environment });
    if (state === 'busy') busy ||= { ...pendingPaymentResponse({ orderID, flow: 'cart', ...paymentState(lock) }), lines: orderLineKeys(order) };
  }
  const paidLines = lineKeys.filter((key) => key && paid.has(key));
  const refusal = busy || (paidLines.length ? { ok: false, code: LINE_PAID, error: 'Some of these bookings are already paid.', paidLines } : null);
  return { refs, docs, paid, open, refusal };
}

/** PayPal 주문을 만들기 전에 미리 본다(아무것도 쓰지 않는다). 거절할 답(409) 또는 null. 마지막 판단은 openCartOrder 가 한다. */
export async function refuseCartOrder({ db, uid, browserKey, lineKeys }) {
  return (await lookBack({ read: (ref) => ref.get(), db, uid, browserKey, lineKeys })).refusal;
}

/** 새 주문을 저장하고 이 사람의 주문으로 적는다. 앞 주문은 같은 트랜잭션에서 닫는다. 거절할 답(아무것도 안 씀) 또는 null. */
export async function openCartOrder({ db, uid, browserKey, lineKeys, orderID, snapshot, environment }) {
  return db.runTransaction(async (tx) => {
    const { refs, docs, paid, open, refusal } = await lookBack({ read: (ref) => tx.get(ref), db, uid, browserKey, lineKeys, orderID });
    if (refusal) return refusal;
    for (const earlier of open) closeUnpaid(tx, { ref: earlier.ref, flow: 'cart', environment: earlier.environment || environment, reason: ORDER_REPLACED });
    tx.set(db.collection(SNAPSHOT_COLLECTION.cart).doc(orderID), snapshot);
    refs.forEach((ref, i) => {
      const known = docs[i].paid || [];
      tx.set(ref, { orderID, paid: [...known, ...[...paid].filter((key) => !known.includes(key))].slice(-MAX_PAID), updatedAtMs: Date.now() });
    });
    return null;
  });
}

/** 결제된 줄을 회원 장바구니에서 지운다. 같은 상품을 그 사이 새로 담았으면 표가 달라 남는다. 못 지워도 화면이 가리고 다시 지운다. */
export async function dropPaidMemberLines({ db, uid, snapshot }) {
  const keys = new Set(orderLineKeys(snapshot));
  if (!uid || !keys.size) return;
  const paid = (doc) => doc.exists && keys.has((doc.data() || {}).key);
  const cart = await db.collection('users').doc(uid).collection('cart').limit(100).get();
  await Promise.all(cart.docs.filter(paid).map((doc) => db.runTransaction(async (tx) => {
    if (paid(await tx.get(doc.ref))) tx.delete(doc.ref);
  })));
}
