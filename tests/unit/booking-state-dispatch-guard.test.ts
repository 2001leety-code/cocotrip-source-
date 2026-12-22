import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignedDriver, bookingCancelState, bookingState } from '../../api/_shared/booking-state.js';

describe('예약 상태를 읽는 하나의 기준', () => {
  const pick = (raw: Record<string, unknown>) => { const s = bookingState(raw); return [s.status, s.original, s.check, s.canDispatch]; };

  it('달력 표시는 실제 상태를 덮지 못한다', () => {
    expect(pick({ status: 'PENDING', adminStatus: 'confirmed' })).toEqual(['pending', 'pending', '', false]);
    expect(pick({ status: 'CONFIRMED', adminStatus: 'pending' })).toEqual(['confirmed', 'confirmed', '', true]);
    expect(pick({ status: 'CONFIRMED', adminStatus: 'completed' })).toEqual(['completed', 'confirmed', '', true]);
    for (const status of ['CANCELED', 'refunded', ' Cancelled ']) expect(pick({ status, adminStatus: 'confirmed' })).toEqual(['cancelled', 'cancelled', '', false]);
  });

  it('달력에서만 취소한 예약은 확인할 일이 되고, 되돌리면 원래 상태로 간다', () => {
    expect(pick({ status: 'CONFIRMED', adminStatus: 'cancelled' })).toEqual(['cancelled', 'confirmed', 'calendar', false]);
    expect(pick({ status: 'PENDING', adminStatus: 'CANCELED' })).toEqual(['cancelled', 'pending', 'calendar', false]);
    expect(bookingCancelState({ status: 'CONFIRMED', adminStatus: 'cancelled' })).toBe('check');
  });

  it.each(['CANCELING', 'REFUND_PENDING', 'REFUND_FAILED', 'REFUND_UNKNOWN'])('%s 는 달력이 확정이어도 배차하지 않고 확인하게 한다', (status) => {
    expect(pick({ status, adminStatus: 'confirmed' })).toEqual(['pending', 'pending', 'refund', false]);
    expect(bookingCancelState({ status })).toBe('active');
  });

  it('직접 넣은 예약과 상태가 없는 옛 예약은 달력 표시를 따른다', () => {
    const manual = { createdBy: 'admin', status: 'confirmed' };
    expect(pick({ ...manual, adminStatus: 'cancelled' })).toEqual(['cancelled', 'confirmed', '', false]);
    expect(pick({ ...manual, adminStatus: 'pending' })).toEqual(['pending', 'confirmed', '', false]);
    expect(pick({ adminStatus: 'confirmed' })).toEqual(['confirmed', 'pending', '', true]);
    expect(bookingState({}).canConfirm).toBe(true);
  });

  it('기사가 바뀌면 새로 수락한 기사를 본다', () => {
    expect(assignedDriver({ driver: '나기사', driverName: '가기사', driverVehicle: '스타리아', vehicleType: '카니발', driverChatId: 2 })).toEqual({ name: '나기사', chatId: '2', vehicle: '카니발' });
    expect(assignedDriver({ driverName: '가기사', driverVehicle: '스타리아' })).toEqual({ name: '가기사', chatId: '', vehicle: '스타리아' });
  });
});

const db = vi.hoisted(() => ({ reads: [] as Record<string, unknown>[], update: vi.fn(), send: vi.fn(async () => ({ ok: true, messageId: 1 })) }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'u', email: 'owner@example.test' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async () => undefined }));
vi.mock('../../api/_shared/dispatch-helpers.js', () => ({ sendDispatchToDriver: db.send }));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  const read = (name: string) => async () => {
    const data = name === 'drivers' ? { name: '가기사', vehicle: '스타리아' } : db.reads.length > 1 ? db.reads.shift() : db.reads[0];
    return { exists: Boolean(data), data: () => data };
  };
  const doc = (name: string) => ({ get: read(name), update: db.update });
  return { initAdminDb: () => ({
    collection: (name: string) => ({ doc: () => doc(name) }),
    runTransaction: (work: (tx: unknown) => unknown) => work({ get: (ref: { get: () => unknown }) => ref.get(), update: (_ref: unknown, data: unknown) => db.update(data) }),
  }) };
});
const { default: handler } = await import('../../api/admin-update-booking.js');

describe('배차 저장', () => {
  const save = async () => {
    const res = { statusCode: 0, body: '', writeHead(code: number) { this.statusCode = code; }, end(text: string) { this.body = text; } };
    await handler({ method: 'POST', headers: {}, body: { orderID: 'B', action: 'dispatch', driverChatId: '1' } } as never, res as never);
    return { code: res.statusCode, body: JSON.parse(res.body) };
  };
  beforeEach(() => { db.reads = []; db.update.mockClear(); db.send.mockClear(); });

  it('확정된 예약은 저장하고 기사에게 보낸다', async () => {
    db.reads = [{ status: 'CONFIRMED' }];
    expect((await save()).code).toBe(200);
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.send).toHaveBeenCalledOnce();
  });

  it.each([['그사이 취소됨', { status: 'CANCELED' }], ['그사이 환불 확인 중', { status: 'REFUND_UNKNOWN' }], ['달력에서 취소로 표시함', { status: 'CONFIRMED', adminStatus: 'cancelled' }], ['입금 전', { status: 'PENDING' }]])(
    '%s 이면 저장하는 순간의 상태를 보고 막고, 기사에게 보내지 않는다', async (_name, latest) => {
      db.reads = [{ status: 'CONFIRMED' }, latest];
      const { code, body } = await save();
      expect([code, body.code]).toEqual([409, 'NOT_DISPATCHABLE']);
      expect(body.error).toMatch(/배차하지 않았습니다/);
      expect(db.update).not.toHaveBeenCalled();
      expect(db.send).not.toHaveBeenCalled();
    });
});
