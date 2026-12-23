import { collection, query, where, type DocumentData, type Query } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { joinLive, readConfirmed, watchFresh, type LiveState } from '@/lib/watchFresh';
import { REFUND_COPY_WORDS, refundCopies, withPendingRefund } from '../../api/_shared/booking-state.js';

/** data = 두 기록을 합쳐 읽은 예약, copyId = 합칠 때 함께 본 입금 목록 문서. */
export type BookingRow = { id: string; data: DocumentData; copyId?: string };

type Docs = { forEach: (visit: (doc: { id: string; data: () => DocumentData }) => void) => void };
const rowsOf = (snap: Docs) => { const rows: { id: string; data: DocumentData }[] = []; snap.forEach((d) => rows.push({ id: d.id, data: d.data() })); return rows; };
const copiesQuery = () => query(collection(db, 'pending_bookings'), where('status', 'in', REFUND_COPY_WORDS));

function merge(bookings: { id: string; data: DocumentData }[], copies: ReturnType<typeof refundCopies>): BookingRow[] {
  return bookings.map(({ id, data }) => { const copy = copies.get(id); return copy ? { id, data: withPendingRefund(data, copy.data), copyId: copy.id } : { id, data }; });
}

/**
 * 예약을 읽는 한 가지 방법. 취소와 환불은 입금 목록과 실제 예약에 함께 적히지만 한쪽만 적힌 채 끊길 수 있다.
 * 화면마다 따로 읽으면 같은 예약을 다르게 말하므로, 예약 목록을 보여 주는 화면은 모두 이것으로 읽는다. 둘 가운데 하나라도 못 읽으면 못 읽은 것이다.
 */
export function watchBookings(source: Query<DocumentData>, onRows: (rows: BookingRow[]) => void, onState: (state: LiveState) => void, onFail?: (error: Error) => void): () => void {
  let bookings: { id: string; data: DocumentData }[] | null = null;
  let copies: ReturnType<typeof refundCopies> | null = null;
  const live: [LiveState, LiveState] = ['checking', 'checking'];
  const show = () => { if (bookings && copies) onRows(merge(bookings, copies)); };
  const state = (at: 0 | 1) => (next: LiveState) => { live[at] = next; onState(joinLive(...live)); };
  const stopBookings = watchFresh(source, (snap) => { bookings = rowsOf(snap); show(); }, state(0), onFail);
  const stopCopies = watchFresh(copiesQuery(), (snap) => { copies = refundCopies(rowsOf(snap)); show(); }, state(1), onFail);
  return () => { stopBookings(); stopCopies(); };
}

/** 한 번만 읽을 때. */
export async function readBookings(source: Query<DocumentData>): Promise<BookingRow[]> {
  const [bookings, copies] = await Promise.all([readConfirmed(source), readConfirmed(copiesQuery())]);
  return merge(rowsOf(bookings), refundCopies(rowsOf(copies)));
}
