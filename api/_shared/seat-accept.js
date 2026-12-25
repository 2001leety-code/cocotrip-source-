/**
 * 자리가 없어 멈춰 둔 예약(seatUnconfirmed), 또는 사이트가 확인을 끝내지 못한 예약(checksPending)을 운영자가 받기로 했을 때 (2026-12-25).
 *   1) 그 인원을 자리 수에 더한다(정원을 넘어도). 안 더하면 다른 손님이 취소했을 때 그 자리를 또 판다. 같은 주문의 같은 줄은 한 번만 센다.
 *      이미 멈춘 예약이면 자리에 손대지 않는다.
 *   2) 예약의 표시를 풀고 멈춘 후속 처리를 연다 — 한 번에. 부른 함수가 바로 뒤에 죽어도 5분 스윕이 확인 메일을 보낸다.
 * 아무 때나 다시 불러도 된다. 자리를 못 더하면 던진다(예약은 멈춘 채로 남는다).
 */
import { getPaypalAccessToken } from './paypal.js';
import { confirmSlotLock, readSlotFields } from './slot-capacity.js';
import { settleWillFollow } from './payment-settle.js';
import { HELD_RETRY_STATUS, RUNNABLE_RETRY_STATUS, SEAT_FULL } from './payment-fulfillment-recovery.js';

/**
 * 이 예약의 돈이 지금도 PayPal 에 있는가. 멈춰 있는 사이 환불됐거나 거절됐는데 소식(웹훅)이 아직 안 왔을 수 있다 — 받기 직전에 본다. 읽기만 한다.
 * @returns {Promise<'paid'|'gone'|'unknown'>}
 */
export async function moneyStandsNow(booking) {
  if (!booking.captureID) return 'unknown';
  try {
    const { accessToken, baseUrl } = await getPaypalAccessToken(booking.paypalEnvironment === 'sandbox');
    const response = await fetch(`${baseUrl}/v2/payments/captures/${encodeURIComponent(booking.captureID)}`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return 'unknown';
    const status = String((await response.json()).status || '').toUpperCase();
    if (['COMPLETED', 'PENDING'].includes(status)) return 'paid';
    if (status === 'PARTIALLY_REFUNDED') return booking.parentOrderID ? 'paid' : 'gone'; // 장바구니는 줄마다 예약 상태가 정한다
    return ['REFUNDED', 'DECLINED', 'FAILED'].includes(status) ? 'gone' : 'unknown';
  } catch (error) {
    console.warn('[seat-accept] capture not readable:', error && error.name);
    return 'unknown';
  }
}

/** 주문 때 서버가 저장한 자리. 장바구니 줄 = `주문번호__줄`. */
async function readSeat(db, bookingId) {
  const [orderId, lineId] = bookingId.split('__');
  if (!lineId) {
    const snap = await db.collection('paypal_order_snapshots').doc(orderId).get();
    return { orderId, lineKey: 'single', slot: readSlotFields((snap.exists ? snap.data() || {} : {}).slotBooking) };
  }
  const snap = await db.collection('cart_orders').doc(orderId).get();
  const line = ((snap.exists ? snap.data() || {} : {}).lines || []).find((item, i) => (item.lineId || `L${i}`) === lineId);
  return { orderId, lineKey: `slot_${(line && line.lineId) || 'L0'}`, slot: readSlotFields(line && line.booking) };
}

/**
 * 자리가 없다고 이미 알린 예약(seatUnconfirmed)은 자리가 다 찼어도 정원을 넘겨 받는다 — 운영자가 알고 누른다. 남은 자리를 다른 손님이 결제하는 중이면 기다린다.
 * 아직 확인이 안 끝난 예약(checksPending)은 남는 자리가 있을 때만 받는다.
 * @returns {Promise<'accepted'|'stopped'|'held'|'full'>} stopped = 그 사이 취소·환불됨 · held = 남은 자리를 다른 손님이 결제하는 중 ·
 *   full = 자리가 다 찼다(자리 없음으로 적었다 — 한 번 더 누르면 넘겨서 받는다)
 */
export async function acceptFullSeat({ db, bookingId, timestamp }) {
  const bookingRef = db.collection('bookings').doc(bookingId);
  const before = (await bookingRef.get()).data() || {};
  if (before.status !== 'CONFIRMED') return 'stopped';
  const { orderId, lineKey, slot } = await readSeat(db, bookingId);
  const take = (capacity) => confirmSlotLock({
    adminDb: db, tourId: slot.tourId, date: slot.date, slotId: slot.slotId, pax: slot.pax, capacity,
    orderId, lineKey, bookingId, lockKey: slot.lockKey, late: true,
  }).then(() => '', (error) => { if (['SLOT_HELD_BY_OTHER', 'SLOT_FULL_AT_CAPTURE'].includes(error.code)) return error.code; throw error; });
  let refused = slot ? await take(slot.capacity) : '';
  if (refused === 'SLOT_FULL_AT_CAPTURE' && before.seatUnconfirmed === true) refused = await take(Infinity);
  if (refused === 'SLOT_HELD_BY_OTHER') return 'held';
  const retryRef = db.collection('pending_processor_retries').doc(bookingId);
  return db.runTransaction(async (tx) => {
    const [booking, retry] = [await tx.get(bookingRef), await tx.get(retryRef)];
    if (!booking.exists || (booking.data() || {}).status !== 'CONFIRMED') return 'stopped';
    if (refused) {
      tx.set(bookingRef, { seatUnconfirmed: true, checksPending: false, updatedAt: timestamp }, { merge: true });
      if (retry.exists && (retry.data() || {}).status === HELD_RETRY_STATUS) tx.set(retryRef, { heldReason: SEAT_FULL, updatedAt: timestamp }, { merge: true });
      return 'full';
    }
    tx.set(bookingRef, { seatUnconfirmed: false, checksPending: false, seatAcceptedAt: timestamp, updatedAt: timestamp }, { merge: true });
    if (retry.exists && (retry.data() || {}).status === HELD_RETRY_STATUS) {
      tx.set(retryRef, { status: RUNNABLE_RETRY_STATUS, heldReason: null, releasedAt: timestamp, updatedAt: timestamp }, { merge: true });
    }
    return 'accepted';
  });
}

/**
 * 확인이 안 끝난 예약(checksPending)을 운영자가 직접 끝내도 되는가. 사이트가 아직 스스로 끝내는 중이면(스윕이 돌고 있고 못 끝냈다고 알린 적이 없으면) 기다린다 —
 *   자리나 할인 코드 확인이 끝나기 전에 확인 메일이 나가지 않게.
 */
export async function stillSettling(db, bookingId) {
  const orderID = bookingId.split('__')[0];
  if (!await settleWillFollow(db, orderID)) return false;
  return !((await db.collection('used_paypal_orders').doc(orderID).get()).data() || {}).settleAlerted;
}
