/**
 * 입금 목록(pending_bookings)의 예약과 이어진 실제 예약(bookings)을 번호로 직접 찾는다.
 * 취소와 환불 확인은 실제 예약에만 적힐 수 있다. 최근 목록에 함께 올라온 것만 보면 오래된 예약의 취소를 놓친다.
 */
import { linkedBookingIds } from './booking-state.js';

/** 입금 확인 전에는 실제 예약이 없다. */
const isSettled = (data) => String(data.status || '').trim().toUpperCase() !== 'AWAITING_VERIFICATION';

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ id: string, data: Record<string, any> }[]} pendings
 * @returns {Promise<Map<string, { id: string, data: Record<string, any> }>>} 입금 목록 번호 → 실제 예약. 없으면 빠져 있다
 */
export async function findLinkedBookings(db, pendings) {
  const settled = pendings.filter(({ data }) => isSettled(data));
  const ids = [...new Set(settled.flatMap(({ id, data }) => linkedBookingIds(id, data)))];
  const found = new Map();
  if (!ids.length) return found;
  const snaps = await db.getAll(...ids.map((id) => db.collection('bookings').doc(id)));
  const byId = new Map(ids.map((id, i) => [id, snaps[i]]).filter(([, snap]) => snap && snap.exists));
  for (const { id, data } of settled) {
    const bookingId = linkedBookingIds(id, data).find((key) => byId.has(key));
    if (bookingId) found.set(id, { id: bookingId, data: byId.get(bookingId).data() || {} });
  }
  return found;
}
