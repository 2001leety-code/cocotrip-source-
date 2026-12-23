import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignedDriver, bookingCancelState, bookingState, dispatchProgress } from '../../api/_shared/booking-state.js';
import { normalizeReservation } from '../../api/_shared/adminAiOpsAggregate.js';
import { isUnassigned } from '../../api/_crons/dispatch-reminder.js';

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

  it('직접 넣은 예약은 달력 표시를 따른다', () => {
    const manual = { createdBy: 'admin', status: 'confirmed' };
    expect(pick({ ...manual, adminStatus: 'cancelled' })).toEqual(['cancelled', 'confirmed', '', false]);
    expect(pick({ ...manual, adminStatus: 'pending' })).toEqual(['pending', 'confirmed', '', false]);
    expect(bookingState({ ...manual, adminStatus: 'pending' }).canConfirm).toBe(true);
  });

  it('상태가 비어 있으면 결제된 기록이 있을 때만 확정으로 보고, 없으면 확정도 배차도 할 수 없다', () => {
    for (const raw of [{}, { adminStatus: 'confirmed' }, { status: '', adminStatus: 'completed', paymentStatus: 'awaiting_verification' }]) {
      expect(bookingState(raw)).toMatchObject({ status: 'pending', canConfirm: false, canDispatch: false, unpaid: true });
    }
    expect(bookingState({ captureID: 'CAP' })).toMatchObject({ status: 'confirmed', canDispatch: true, unpaid: false });
  });

  it('돈을 받은 적이 없는 예약만 unpaid 다', () => {
    const unpaid = (raw: Record<string, unknown>) => bookingState(raw).unpaid;
    expect([{ status: 'PENDING' }, { status: 'PENDING', adminStatus: 'cancelled' }, { status: 'AWAITING_VERIFICATION' }].map(unpaid)).toEqual([true, true, true]);
    expect([{ status: 'CONFIRMED' }, { status: 'CONFIRMED', adminStatus: 'cancelled' }, { status: 'REFUND_UNKNOWN' }, { createdBy: 'admin', status: 'confirmed' }].map(unpaid)).toEqual([false, false, false, false]);
  });

  it('기사가 바뀌면 새로 수락한 기사를 본다', () => {
    expect(assignedDriver({ driver: '나기사', driverName: '가기사', driverVehicle: '스타리아', vehicleType: '카니발', driverChatId: 2 })).toEqual({ name: '나기사', chatId: '2', vehicle: '카니발' });
    expect(assignedDriver({ driverName: '가기사', driverVehicle: '스타리아' })).toEqual({ name: '가기사', chatId: '', vehicle: '스타리아' });
  });
});

describe('배차가 어디까지 갔는지', () => {
  const NOW = Date.parse('2026-12-23T14:00:00+09:00');
  const ago = (minutes: number) => ({ toMillis: () => NOW - minutes * 60_000 });
  const driver = { driver: '가기사', driverChatId: 1 };
  const work = (raw: Record<string, unknown>) => normalizeReservation('bookings', 'B', { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2026-12-24', ...raw }, NOW);

  it('기사 이름이 있어도 못 보냈거나, 거절했거나, 10분 넘게 답이 없으면 할 일로 남는다', () => {
    expect(work({ ...driver, dispatchStatus: 'send_failed' })).toMatchObject({ dispatchStatus: 'failed', actionRequired: true, nextAction: '기사에게 다시 보내기' });
    expect(work({ ...driver, dispatchStatus: 'rejected' })).toMatchObject({ dispatchStatus: 'rejected', actionRequired: true, nextAction: '다른 기사 배차' });
    expect(work({ ...driver, dispatchStatus: 'sent', dispatchedAt: ago(11) })).toMatchObject({ dispatchStatus: 'no_answer', actionRequired: true });
    expect(work({ ...driver, dispatchedBy: 'admin', dispatchedAt: ago(60) })).toMatchObject({ dispatchStatus: 'no_answer', actionRequired: true }); // 결과를 적지 않던 예전 기록
    expect(work({})).toMatchObject({ actionRequired: true, nextAction: '배차 상태 확인' });
  });

  it('막 보냈거나 수락했거나 손으로 적은 배차는 할 일이 아니다', () => {
    expect(work({ ...driver, dispatchStatus: 'sent', dispatchedAt: ago(3) })).toMatchObject({ dispatchStatus: 'waiting', actionRequired: false });
    expect(work({ ...driver, dispatchStatus: 'accepted' })).toMatchObject({ dispatchStatus: 'accepted', actionRequired: false });
    expect(work({ driver: '가기사' })).toMatchObject({ dispatchStatus: 'accepted', actionRequired: false });
    expect(work({ ...driver, dispatchStatus: 'rejected', adminStatus: 'completed' }).actionRequired).toBe(false); // 운행이 끝났다
    expect(dispatchProgress({ ...driver, dispatchedBy: 'admin', acceptedAt: ago(1) }, NOW)).toBe('accepted');
  });

  it('아침 미배차 알림도 못 보냈거나 거절한 예약을 배차된 것으로 세지 않는다', () => {
    expect(['send_failed', 'rejected', 'sent', 'accepted'].map((dispatchStatus) => isUnassigned({ ...driver, dispatchStatus }))).toEqual([true, true, false, false]);
  });

  it('밤을 넘기는 여행의 취소 경고는 다음 날에도 남고, 그다음 날에는 빠진다', () => {
    const at = (now: string) => normalizeReservation('bookings', 'B', { status: 'CONFIRMED', adminStatus: 'cancelled', tourDate: '2026-12-23', pickupTime: '23:30' }, Date.parse(now)).actionRequired;
    expect(['2026-12-23T23:50:00+09:00', '2026-12-24T00:10:00+09:00', '2026-12-24T02:00:00+09:00', '2026-12-25T00:10:00+09:00'].map(at)).toEqual([true, true, true, false]);
  });
});

const db = vi.hoisted(() => ({ reads: [] as Record<string, unknown>[], update: vi.fn(), send: vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true, messageId: 1 })), notify: vi.fn(async (...sent: string[]) => void sent) }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'u', email: 'owner@example.test' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: db.notify }));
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
  const save = async (extra: Record<string, unknown> = {}) => {
    const res = { statusCode: 0, body: '', writeHead(code: number) { this.statusCode = code; }, end(text: string) { this.body = text; } };
    await handler({ method: 'POST', headers: {}, body: { orderID: 'B', action: 'dispatch', driverChatId: '1', ...extra } } as never, res as never);
    return { code: res.statusCode, body: JSON.parse(res.body) };
  };
  beforeEach(() => { db.reads = []; db.update.mockClear(); db.send.mockClear(); db.notify.mockClear(); });

  it('확정된 예약은 저장하고 기사에게 보낸다', async () => {
    db.reads = [{ status: 'CONFIRMED' }];
    expect((await save()).code).toBe(200);
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.send).toHaveBeenCalledOnce();
    expect(db.update.mock.lastCall?.[0]).toMatchObject({ driver: '가기사', dispatchStatus: 'sent' }); // 기사가 누르기 전에는 수락이 아니다
  });

  it('기사에게 보내지 못하면 못 보냈다고 남긴다. 그사이 상태가 바뀌었으면 건드리지 않는다', async () => {
    db.send.mockResolvedValue({ ok: false, error: 'sendMessage failed: blocked' });
    db.reads = [{ status: 'CONFIRMED' }, { status: 'CONFIRMED' }, { status: 'CONFIRMED', dispatchStatus: 'sent', driverChatId: 1 }];
    expect((await save()).code).toBe(207);
    expect(db.update.mock.lastCall?.[0]).toMatchObject({ dispatchStatus: 'send_failed' });

    db.update.mockClear();
    db.reads = [{ status: 'CONFIRMED' }, { status: 'CONFIRMED' }, { status: 'CONFIRMED', dispatchStatus: 'accepted', driverChatId: 1 }];
    await save();
    expect(db.update).toHaveBeenCalledOnce();
    db.send.mockResolvedValue({ ok: true, messageId: 1 });
  });

  it('배차 메모에 적은 손님 전화와 객실은 기사에게만 가고 관리자 알림에는 들어가지 않는다', async () => {
    db.reads = [{ status: 'CONFIRMED' }];
    await save({ dispatchMemo: '손님 전화 010-0000-0000, 객실 1203호' });
    expect(JSON.stringify(db.send.mock.lastCall)).toContain('1203호');
    const notices = JSON.stringify(db.notify.mock.calls);
    expect(notices).toContain('배차 완료');
    expect(notices).not.toMatch(/010-0000-0000|1203호/);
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
