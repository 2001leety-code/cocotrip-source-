import { describe, expect, it, vi } from 'vitest';

type Listener = { ok: (snap: unknown) => void; fail: (error: Error) => void };
const state = vi.hoisted(() => ({ listeners: {} as Record<string, Listener>, stopped: [] as string[] }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => name, query: (name: string) => name, where: () => null,
  onSnapshot: (name: string, _options: unknown, ok: Listener['ok'], fail: Listener['fail']) => { state.listeners[name] = { ok, fail }; return () => { state.stopped.push(name); }; },
}));
const { watchBookings } = await import('@/lib/watchBookings');

const snap = (rows: Record<string, Record<string, unknown>>) => { const docs = Object.entries(rows).map(([id, data]) => ({ id, data: () => data })); return { empty: !docs.length, metadata: { fromCache: false }, forEach: (visit: (doc: unknown) => void) => docs.forEach(visit) }; };

describe('예약을 읽는 한 가지 방법', () => {
  it('두 기록이 모두 와야 보여 주고, 하나라도 못 읽으면 못 읽었다고 한다', () => {
    const [rows, live, failed] = [vi.fn(), vi.fn(), vi.fn()];
    const stop = watchBookings('bookings' as never, rows, live, failed);
    state.listeners.bookings.ok(snap({ B: { status: 'CONFIRMED', captureID: 'C' }, C: { status: 'CONFIRMED' } }));
    expect(rows).not.toHaveBeenCalled();
    expect(live).toHaveBeenLastCalledWith('checking');
    state.listeners.pending_bookings.ok(snap({ P: { status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', paypalTransactionId: 'B' } }));
    expect(live).toHaveBeenLastCalledWith('live');
    expect(rows).toHaveBeenLastCalledWith([{ id: 'B', data: expect.objectContaining({ status: 'REFUNDED', refundID: 'R' }), copyId: 'P' }, { id: 'C', data: { status: 'CONFIRMED' } }]);
    state.listeners.pending_bookings.fail(new Error('denied'));
    expect(live).toHaveBeenLastCalledWith('failed');
    expect(failed).toHaveBeenCalled();
    stop();
    expect(state.stopped.sort()).toEqual(['bookings', 'pending_bookings']);
  });
});
