/**
 * owned-cart-bookings — 로그인 회원이 낸 cart 주문의 자식 예약을 읽기 전용으로 찾는다 (2026-12-16).
 *
 * 증거는 서버 createCartOrder 가 cart_orders/{orderID}.ownerUid 에 적은 검증된 uid 하나뿐이다.
 * userEmail·payerEmail 은 cart 소유 증거로 쓰지 않는다(자식 doc 에는 일부러 userEmail 이 없다 — cart-capture.js).
 * 쿼리 = ownerUid 같음 + status == 'captured' + capturedAt 내림차순 + limit (복합 색인 firestore.indexes.json 에 선언).
 * 버려진(created) 주문이 limit 을 먼저 채워 최근 결제 주문을 가리지 않게 쿼리에서 거른다(2026-12-17).
 * capturedAt 은 captureCartOrder 가 부모를 captured 로 바꿀 때 적는다 — 없는 부모는 쿼리에서 빠진다.
 * 결제 증거·자식은 기대 id 만 getAll 한 번씩(N+1 없음).
 * 조건이 하나라도 어긋나면 그 줄/주문은 뺀다. 조회 오류는 던진다 — 부르는 쪽이 빈 목록으로 닫는다.
 */

export const MAX_OWNED_CART_ORDERS = 20;
export const MAX_CART_LINES_PER_ORDER = 20;
export const MAX_CART_CHILDREN = 100;

const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
// cart-capture 가 만드는 라인 id 꼴(L0, L1 …). '/' 나 '__' 가 섞인 값으로 다른 doc 을 가리키지 못하게 좁힌다.
const LINE_ID_RE = /^L\d{1,3}$/;

function expectedChildren(uid, parentSnap) {
  const p = parentSnap.data() || {};
  if (!nonEmpty(p.orderID) || parentSnap.id !== p.orderID || p.orderID.includes('/')) return null;
  if (p.ownerUid !== uid || p.status !== 'captured' || !nonEmpty(p.captureID)) return null;
  if (!Array.isArray(p.lines) || p.lines.length === 0 || p.lines.length > MAX_CART_LINES_PER_ORDER) return null;
  const seen = new Set();
  const out = [];
  for (const line of p.lines) {
    // nonEmpty 먼저 — RegExp.test 는 ['L0'] 같은 비문자열도 문자열로 바꿔 통과시킨다.
    if (!line || !nonEmpty(line.lineId) || !LINE_ID_RE.test(line.lineId) || !nonEmpty(line.productType) || seen.has(line.lineId)) return null;
    seen.add(line.lineId);
    out.push({ id: `${p.orderID}__${line.lineId}`, parentOrderID: p.orderID, lineId: line.lineId, productType: line.productType, captureID: p.captureID });
  }
  return out;
}

function childMatches(snap, exp, statuses) {
  if (!snap || !snap.exists || snap.id !== exp.id) return false;
  const d = snap.data() || {};
  return d.orderID === exp.id && d.parentOrderID === exp.parentOrderID && d.lineId === exp.lineId
    && d.productType === exp.productType && d.captureID === exp.captureID && statuses.has(d.status)
    && d.paymentVerified === true;
}

// captureCartOrder 는 최종 결과 전에 부모 captured·자식 CONFIRMED 를 먼저 적는다.
// 그래서 used_paypal_orders/{orderID} 의 최종 확정 증거(같은 captureID, cart, finalized, confirmed, 격리 표시 없음)를 따로 본다.
function proofMatches(snap, order) {
  if (!snap || !snap.exists || snap.id !== order.orderID) return false;
  const d = snap.data() || {};
  return d.captureID === order.captureID && d.flow === 'cart' && d.finalized === true
    && d.finalOutcome === 'confirmed' && !('reviewQuarantined' in d);
}

/** @param {Set<string>} [statuses] 받을 예약 상태. @returns {Promise<Array<{id: string, data: object}>>} 검증된 자식 예약만. */
export async function loadOwnedCartBookings(db, uid, statuses = new Set(['CONFIRMED'])) {
  if (!nonEmpty(uid)) return [];
  // 쿼리 조건은 범위를 좁힐 뿐 — ownerUid·status·captureID 는 expectedChildren 이 다시 본다.
  const parents = await db.collection('cart_orders')
    .where('ownerUid', '==', uid)
    .where('status', '==', 'captured')
    .orderBy('capturedAt', 'desc')
    .limit(MAX_OWNED_CART_ORDERS)
    .get();
  const orders = [];
  const seenOrders = new Set();
  let total = 0;
  for (const parentSnap of parents.docs.slice(0, MAX_OWNED_CART_ORDERS)) {
    const children = expectedChildren(uid, parentSnap);
    if (!children) continue;
    const { parentOrderID: orderID, captureID } = children[0];
    // 줄 상한에 걸리면 부모를 반쯤 자르지 않고 통째로 건너뛴다.
    if (seenOrders.has(orderID) || total + children.length > MAX_CART_CHILDREN) continue;
    seenOrders.add(orderID);
    orders.push({ orderID, captureID, children });
    total += children.length;
  }
  if (orders.length === 0) return [];
  const proofs = await db.getAll(...orders.map(o => db.collection('used_paypal_orders').doc(o.orderID)));
  const exps = orders.filter((o, i) => proofMatches(proofs[i], o)).flatMap(o => o.children);
  if (exps.length === 0) return [];
  const snaps = await db.getAll(...exps.map(e => db.collection('bookings').doc(e.id)));
  const out = [];
  snaps.forEach((snap, i) => { if (childMatches(snap, exps[i], statuses)) out.push({ id: snap.id, data: snap.data() }); });
  return out;
}

/** 이메일 경로로 잡힌 cart 자식은 따로 보여 주지 않는다 — cart 자식은 ownerUid 경로로만 들어온다. */
export function isCartChildBooking(data) {
  const d = data || {};
  return (d.parentOrderID != null && d.parentOrderID !== '') || (d.lineId != null && d.lineId !== '');
}
