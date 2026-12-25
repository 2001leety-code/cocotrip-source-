/**
 * 자리가 없어 멈춰 둔 예약(seatUnconfirmed)을 운영자가 받기로 했을 때 (2026-12-25).
 *   1) 그 인원을 자리 수에 더한다(정원을 넘어도). 안 더하면 다른 손님이 취소했을 때 그 자리를 또 판다. 같은 주문의 같은 줄은 한 번만 센다.
 *   2) 예약의 표시를 풀고 멈춘 후속 처리를 연다 — 한 번에. 부른 함수가 바로 뒤에 죽어도 5분 스윕이 확인 메일을 보낸다.
 * 아무 때나 다시 불러도 된다. 자리를 못 더하면 던진다(예약은 멈춘 채로 남는다).
 */
import { confirmSlotLock, readSlotFields } from './slot-capacity.js';
import { HELD_RETRY_STATUS, RUNNABLE_RETRY_STATUS } from './payment-fulfillment-recovery.js';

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

/** @returns {Promise<boolean>} false = 그 사이 취소·환불된 예약이라 받지 않았다. */
export async function acceptFullSeat({ db, bookingId, timestamp }) {
  const { orderId, lineKey, slot } = await readSeat(db, bookingId);
  if (slot) {
    await confirmSlotLock({
      adminDb: db, tourId: slot.tourId, date: slot.date, slotId: slot.slotId, pax: slot.pax, capacity: Infinity,
      orderId, lineKey, bookingId, lockKey: slot.lockKey, late: true,
    });
  }
  const bookingRef = db.collection('bookings').doc(bookingId);
  const retryRef = db.collection('pending_processor_retries').doc(bookingId);
  return db.runTransaction(async (tx) => {
    const [booking, retry] = [await tx.get(bookingRef), await tx.get(retryRef)];
    if (!booking.exists || (booking.data() || {}).status !== 'CONFIRMED') return false;
    tx.set(bookingRef, { seatUnconfirmed: false, seatAcceptedAt: timestamp, updatedAt: timestamp }, { merge: true });
    if (retry.exists && (retry.data() || {}).status === HELD_RETRY_STATUS) {
      tx.set(retryRef, { status: RUNNABLE_RETRY_STATUS, heldReason: null, releasedAt: timestamp, updatedAt: timestamp }, { merge: true });
    }
    return true;
  });
}
