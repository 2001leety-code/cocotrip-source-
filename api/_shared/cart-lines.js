/**
 * cart-lines — 담은 상품 한 줄에 청구는 한 번 (2027-01-02).
 *
 * 화면(src/lib/cart-types.ts)은 상품을 담을 때마다 그 줄에 뜻 없는 표(key)를 붙이고, 표는 로그인해도 · 탭을 복제해도 · 주문을 다시 만들어도
 * 그대로다. 여기서는 그 표로 세 가지를 지킨다:
 *   1. 청구 — PayPal 에 청구를 보내기 직전, 한 트랜잭션에서 줄마다 `cart_line_claims/{표의 해시}` = 이 주문. 다른 주문이 이미 청구했거나
 *      청구하는 중이면 이 주문은 청구하지 않는다(같은 장바구니로 주문이 몇 개 만들어져도 돈은 한 번만 나간다).
 *   2. 투어 자리 — 자리 이름이 요청이 아니라 "누구의 어느 줄"이라, 답이 끊기거나 브라우저가 같은 요청을 다시 보내도 자기 자리에 막히지 않는다.
 *   3. 비우기 — 결제된 줄은 회원 장바구니에서 서버가 지운다.
 * 표가 없는 요청(옛 화면)은 예전과 같다: 주문마다 따로 자리를 잡고, 줄 확인은 하지 않는다.
 * 문서에는 해시와 주문 번호만 있다(손님 정보 없음). 단건 결제는 이 파일을 쓰지 않는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { USED_ORDERS_COLLECTION, SNAPSHOT_COLLECTION, isStoppedBookingStatus, isVoidTombstone, wasRefused } from './payment-fulfillment-recovery.js';
import { acquireSlotLock, readSlotFields, releaseSlotLock } from './slot-capacity.js';

export const LINE_CLAIMS_COLLECTION = 'cart_line_claims';
export const LINE_PAID = 'LINE_ALREADY_PAID';
export const LINE_BUSY = 'LINE_IN_PAYMENT';

const sha = (value) => createHash('sha256').update(value).digest('hex').slice(0, 40);
const cleanKey = (value) => (typeof value === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(value) ? value : '');

/** 보낸 상품마다 줄의 표('' = 없음). 한 요청에 같은 표가 두 번 있으면 뒤의 것은 표가 없는 줄로 본다(자리와 청구를 합치지 않게). */
export function cartLineKeys(items) {
  const seen = new Set();
  return items.map((item) => {
    const key = cleanKey(item && item.key);
    if (!key || seen.has(key)) return '';
    seen.add(key);
    return key;
  });
}

/**
 * 이 줄이 이 시간대에 쓸 자리 이름과, 같은 손님의 자리인지 알아보는 앞부분들.
 *   손님 = 회원이면 uid, 아니면 이 브라우저의 표. 로그인하기 전에 잡은 자리도 자기 것으로 안다.
 *   표가 하나도 없는 요청(옛 화면)은 예전처럼 주문마다 따로 잡는다.
 *   좌석 문서는 누구나 읽을 수 있어 해시만 적고, 날짜와 시간대를 섞어 다른 날의 자리와 이어 볼 수 없게 한다.
 */
export function cartSeatNames({ uid, browserKey, lineKeys, slot }) {
  const at = `${slot.tourId}|${slot.date}|${slot.slotId}`;
  const browser = cleanKey(browserKey);
  const prefixes = (lineKeys.some(Boolean) ? [uid && `u:${uid}`, browser && `b:${browser}`] : []).filter(Boolean).map((who) => `CART-PRELOCK-${sha(`${who}|${at}`)}-`);
  const name = (key) => `${prefixes[0]}${sha(`${key}|${at}`)}-${slot.slotId}`;
  return {
    prefixes,
    /** 이 요청의 모든 줄이 쓰는 이름 — 같은 손님의 자리라도 지우지 않는다. */
    keep: prefixes.length ? lineKeys.filter(Boolean).map(name) : [],
    nameOf: (key) => (prefixes.length && key ? name(key) : `${prefixes[0] || 'CART-PRELOCK-'}${randomUUID()}-${slot.slotId}`),
  };
}

/**
 * 줄을 잡고 있는 다른 주문의 결제 기록 → 'paid'(돈을 받았다) · 'busy'(청구하는 중이거나 결과를 아직 모른다) · null(청구되지 않았다).
 * 기록이 없으면 청구한 적이 없는 주문이다: 기록은 청구하기 전에 생기고, 청구되지 않은 것이 확인될 때만 지워진다.
 * PayPal 이 거절한 돈은 들어온 적이 없고, 금액을 확인하는 중인 주문(reviewQuarantined)은 돈이 들어온 주문이다.
 */
export function otherOrderState(lock, nowMs = Date.now()) {
  if (!lock || isVoidTombstone(lock) || lock.captureState === 'not_captured') return null;
  if (wasRefused(lock) || lock.finalOutcome === 'refunded_before_booking') return null;
  if (lock.finalized === true || lock.reviewQuarantined === true || lock.bookingDurable === true || (lock.captureVerified && !lock.captureVerified.pending)) return 'paid';
  // 청구를 보내기 전에 멈춘 주문. 다시 이어서 하더라도 청구 전에 여기를 다시 지나므로 이 줄을 내줘도 된다.
  if (lock.captureState === 'none' && !(Number(lock.claimUntil) > nowMs) && !lock.paidEvidenceAtMs) return null;
  return 'busy';
}

async function takenLines({ read, db, orderID, keys }) {
  const refs = keys.map((key) => db.collection(LINE_CLAIMS_COLLECTION).doc(sha(key)));
  const holders = [];
  for (const ref of refs) {
    const snap = await read(ref);
    holders.push(snap.exists ? (snap.data() || {}).orderID : null);
  }
  const states = new Map();
  for (const other of new Set(holders)) {
    if (!other || other === orderID) continue;
    const snap = await read(db.collection(USED_ORDERS_COLLECTION).doc(other));
    states.set(other, otherOrderState(snap.exists ? snap.data() || {} : null));
  }
  const of = (state) => keys.filter((_, i) => states.get(holders[i]) === state);
  const paid = [];
  for (const key of of('paid')) {
    // 냈던 예약이 그 뒤 취소됐으면 다시 낼 수 있다(확정 답을 못 받아 장바구니에 남아 있던 줄).
    if (!(await wasStopped({ read, db, orderID: holders[keys.indexOf(key)], key }))) paid.push(key);
  }
  return { refs, paid, busy: of('busy') };
}

async function wasStopped({ read, db, orderID, key }) {
  const order = await read(db.collection(SNAPSHOT_COLLECTION.cart).doc(orderID));
  const lines = (order.exists && (order.data() || {}).lines) || [];
  const index = lines.findIndex((line) => line && line.lineKey === key);
  if (index < 0) return false;
  const booking = await read(db.collection('bookings').doc(`${orderID}__${lines[index].lineId || `L${index}`}`));
  return booking.exists && isStoppedBookingStatus((booking.data() || {}).status);
}

/** 새 주문을 만들기 전에: 이미 낸 줄과 지금 내고 있는 줄. */
export const findTakenCartLines = ({ db, lineKeys }) => takenLines({ read: (ref) => ref.get(), db, orderID: null, keys: lineKeys.filter(Boolean) });

const snapshotKeys = (snapshot) => (snapshot.lines || []).map((line) => cleanKey(line && line.lineKey)).filter(Boolean);

/** 청구 직전: 이 주문의 줄을 모두 잡거나, 하나도 잡지 않고 까닭을 돌려준다. 같은 주문이 다시 부르면 그대로 지나간다. */
export async function claimCartLines({ db, orderID, snapshot }) {
  const keys = snapshotKeys(snapshot);
  if (!keys.length) return { code: null, paid: [] };
  return db.runTransaction(async (tx) => {
    const { refs, paid, busy } = await takenLines({ read: (ref) => tx.get(ref), db, orderID, keys });
    if (paid.length || busy.length) return { code: paid.length ? LINE_PAID : LINE_BUSY, paid };
    for (const ref of refs) tx.set(ref, { orderID, atMs: Date.now() });
    return { code: null, paid: [] };
  });
}

/**
 * 청구 직전: 이 주문의 투어 자리를 다시 잡는다. 주문을 만든 뒤 10분이 지났거나 다른 탭의 주문이 같은 자리를 썼어도, 자리 없이 돈만 받지 않는다.
 * @returns 거절 코드(SLOT_FULL · DATE_UNAVAILABLE) 또는 null
 */
export async function holdCartSeatsForCharge({ db, snapshot }) {
  for (const line of snapshot.lines || []) {
    const slot = readSlotFields(line && line.booking);
    if (!slot || !slot.lockKey || !line.lineKey) continue; // 표가 없는 옛 주문은 예전처럼 결제한 뒤에 자리를 정한다
    try {
      await acquireSlotLock({ adminDb: db, ...slot, orderId: slot.lockKey, own: { charging: true } });
    } catch (error) {
      if (error.code === 'SLOT_FULL' || error.code === 'DATE_UNAVAILABLE') return error.code;
      throw error;
    }
  }
  return null;
}

/** 주문을 만들지 못한 요청이 잡은 자리를 돌려놓는다. 같은 줄의 다른 주문이 그 자리로 청구하는 중이면 그대로 둔다. */
export async function releaseOrderSeat(seat) {
  const day = await seat.adminDb.doc(`tour_availability/${seat.tourId}/dates/${seat.date}`).get();
  const entry = ((day.exists && day.data()) || {}).slot_pending?.[seat.slotId]?.[seat.orderId];
  if (Number(entry?.chargingUntilMs) > Date.now()) return;
  await releaseSlotLock(seat);
}

/** 결제된 줄을 회원 장바구니에서 지운다. 같은 상품을 그 사이 새로 담았으면 표가 달라 남는다. 못 지워도 화면이 가리고 다시 지운다. */
export async function dropPaidMemberLines({ db, uids, snapshot }) {
  const keys = new Set(snapshotKeys(snapshot));
  if (!keys.size) return;
  for (const uid of new Set(uids.filter(Boolean))) {
    const cart = await db.collection('users').doc(uid).collection('cart').limit(100).get();
    const paid = (doc) => doc.exists && keys.has(lineKeyOf(doc.data() || {}));
    await Promise.all(cart.docs.filter(paid).map((doc) => db.runTransaction(async (tx) => {
      if (paid(await tx.get(doc.ref))) tx.delete(doc.ref); // 그 사이 같은 상품을 새로 담았으면 남긴다
    })));
  }
}
/** src/lib/cart-types.ts cartLineKey 와 같은 규칙. */
const lineKeyOf = (item) => item.key || String(item.addedAt);

/** 이 주문의 줄 표 — 이 주문을 낸 손님에게만 돌려준다(그 줄만 장바구니에서 빠지게). */
export const orderLineKeys = snapshotKeys;
