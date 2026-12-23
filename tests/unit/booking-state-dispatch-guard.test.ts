import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignedDriver, bookingLabel, bookingState, dispatchProgress, dispatchStamp, driverKnownDate, driverKnownDates, driversToTell, earlierDriverOf, keptAmount, refundAnswerFields, resolveDriver, tripDays, tripSpans, uncountedText, withPendingRefund } from '../../api/_shared/booking-state.js';
import { normalizeReservation } from '../../api/_shared/adminAiOpsAggregate.js';
import { isUnassigned } from '../../api/_crons/dispatch-reminder.js';

/** 운영자가 그 환불 기록을 보고 답을 고른 예약. */
const told = <T,>(raw: Record<string, unknown>, choice: Record<string, string>, read: (raw: Record<string, unknown>) => T) => read({ ...raw, ...refundAnswerFields(raw, choice) });

describe('예약 상태를 읽는 하나의 기준', () => {
  const pick = (raw: Record<string, unknown>) => { const s = bookingState(raw); return [s.status, s.original, s.check, s.canDispatch]; };

  it('달력 표시는 실제 상태를 덮지 못한다', () => {
    expect(pick({ status: 'PENDING', adminStatus: 'confirmed' })).toEqual(['pending', 'pending', '', false]);
    expect(pick({ status: 'CONFIRMED', adminStatus: 'pending' })).toEqual(['confirmed', 'confirmed', '', true]);
    expect(pick({ status: 'CONFIRMED', adminStatus: 'completed' })).toEqual(['completed', 'confirmed', '', false]); // 끝난 운행은 다시 배차하지 않는다
    for (const status of ['CANCELED', 'refunded', ' Cancelled ']) expect(pick({ status, adminStatus: 'confirmed' })).toEqual(['cancelled', 'cancelled', '', false]);
  });

  it('달력에서만 취소한 예약은 확인할 일이 되고, 되돌리면 원래 상태로 간다', () => {
    expect(pick({ status: 'CONFIRMED', adminStatus: 'cancelled' })).toEqual(['cancelled', 'confirmed', 'calendar', false]);
    expect(pick({ status: 'PENDING', adminStatus: 'CANCELED' })).toEqual(['cancelled', 'pending', 'calendar', false]);
  });

  it.each(['CANCELING', 'REFUND_PENDING', 'REFUND_FAILED', 'REFUND_UNKNOWN'])('%s 는 달력이 확정이어도 배차하지 않고 확인하게 한다', (status) => {
    expect(pick({ status, adminStatus: 'confirmed' })).toEqual(['pending', 'pending', 'refund', false]);
  });

  it('직접 넣은 예약은 달력 표시를 따른다', () => {
    const manual = { createdBy: 'admin', status: 'confirmed' };
    expect(pick({ ...manual, adminStatus: 'cancelled' })).toEqual(['cancelled', 'confirmed', '', false]);
    expect(pick({ ...manual, adminStatus: 'pending' })).toEqual(['pending', 'confirmed', '', false]);
    expect(bookingState({ ...manual, adminStatus: 'pending' }).canConfirm).toBe(true);
  });

  it('상태가 비어 있으면 결제된 기록이 있을 때만 확정으로 보고, 없으면 확정도 배차도 할 수 없다', () => {
    for (const raw of [{}, { adminStatus: 'confirmed' }, { status: '', adminStatus: 'completed', paymentStatus: 'awaiting_verification' }]) {
      expect(bookingState(raw)).toMatchObject({ status: 'pending', canConfirm: false, canDispatch: false, sale: 'unpaid' });
    }
    expect(bookingState({ captureID: 'CAP' })).toMatchObject({ status: 'confirmed', canDispatch: true, sale: 'count' });
  });

  it.each([
    ['입금 대기인데 확정 시각이 남음', { paymentStatus: 'awaiting_verification', confirmedAt: '2026-12-01T00:00:00Z' }, 'payment'],
    ['환불 요청 기록과 확정 시각이 함께 남음', { refundRequestedAt: '2026-12-02T00:00:00Z', confirmedAt: '2026-12-01T00:00:00Z' }, 'refund'],
    ['환불이 진행 중이라고 적힘', { refundStatus: 'PENDING', captureID: 'CAP' }, 'refund'],
    ['확정인데 환불이 끝나지 않음', { status: 'CONFIRMED', refundStatus: 'PENDING' }, 'refund'],
    ['확정인데 결제는 입금 대기', { status: 'CONFIRMED', paymentStatus: 'awaiting_verification' }, 'payment'],
  ])('%s: 확정하지 않고 배차와 매출을 보류한다', (_name, raw, check) => {
    for (const adminStatus of [undefined, 'confirmed']) expect(bookingState({ ...raw, adminStatus })).toMatchObject({ check, canConfirm: false, canDispatch: false, dispatchWork: '', sale: 'hold' });
  });

  it('돈을 받은 적이 없는 예약만 매출에서 뺀다', () => {
    const unpaid = (raw: Record<string, unknown>) => bookingState(raw).sale === 'unpaid';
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
    expect(work({ ...driver, dispatchStatus: 'rejected', adminStatus: 'completed' })).toMatchObject({ actionRequired: false, dispatchStatus: 'ended' }); // 운행이 끝났다
    expect(dispatchProgress({ ...driver, dispatchedBy: 'admin', acceptedAt: ago(1) }, NOW)).toBe('accepted');
  });

  it('아침 미배차 알림도 못 보냈거나 거절한 예약을 배차된 것으로 세지 않는다', () => {
    expect(['send_failed', 'rejected', 'sent', 'accepted'].map((dispatchStatus) => isUnassigned({ status: 'CONFIRMED', ...driver, dispatchStatus }))).toEqual([true, true, false, false]);
  });

  it('기사를 바꿔 다시 보낸 뒤에는 앞 기사의 수락 기록을 수락으로 보지 않는다', () => {
    const resent = { driver: '나기사', driverChatId: 2, dispatchedBy: 'admin', dispatchStatus: 'accepted', acceptedAt: ago(300), dispatchedAt: ago(60) };
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 1 }, NOW)).toBe('no_answer'); // 수락한 사람과 지금 기사가 다르다
    expect(dispatchProgress(resent, NOW)).toBe('no_answer'); // 수락보다 나중에 보냈다
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2 }, NOW)).toBe('no_answer'); // 같은 기사여도 다시 보냈으면 새로 답해야 한다
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2, dispatchedAt: ago(299.96) }, NOW)).toBe('accepted'); // 보낸 시각이 수락보다 몇 초 늦게 적힌 같은 요청
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2, dispatchedAt: ago(299.9) }, NOW)).toBe('no_answer'); // 수락 6초 뒤에 안내를 고쳐 다시 보냈다
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2, dispatchedAt: ago(299.8), dispatchBroadcast: { attemptedAt: ago(299.8) } }, NOW)).toBe('accepted'); // 여러 기사에게 보내는 동안 첫 기사가 수락했다
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2, dispatchedAt: ago(299.5), dispatchBroadcast: { attemptedAt: ago(299.5) } }, NOW)).toBe('no_answer'); // 수락 30초 뒤에 여러 기사에게 다시 보냈다
    expect(dispatchProgress({ ...resent, dispatchedDriverId: 2, dispatchedAt: ago(400) }, NOW)).toBe('accepted');
    expect(dispatchProgress({ driver: '링크기사', dispatchStatus: 'accepted', dispatchOfferId: 'x', acceptedAt: ago(1), dispatchedAt: ago(90) }, NOW)).toBe('accepted'); // 링크로 수락한 기사는 번호가 없다
  });

  it('손님이 날짜나 항공편을 바꾸면 앞서 받은 수락을 믿지 않고, 다시 보내면 풀린다', () => {
    const accepted = { ...driver, dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290) };
    const change = (minutes: number, what: string) => ({ modifications: [{ at: new Date(NOW - minutes * 60_000).toISOString(), changes: { [what]: { from: 'a', to: 'b' } } }] });
    expect(work({ ...accepted, ...change(60, 'tourDate') })).toMatchObject({ dispatchStatus: 'changed', actionRequired: true, nextAction: '바뀐 내용으로 다시 배차' });
    expect(work({ ...accepted, ...change(60, 'airport') })).toMatchObject({ dispatchStatus: 'changed' });
    expect(work({ ...accepted, acceptedAt: ago(30), ...change(60, 'tourDate') })).toMatchObject({ dispatchStatus: 'changed' }); // 옛 날짜가 적힌 글을 보고 수락했다
    expect(work({ ...accepted, ...change(60, 'memo') })).toMatchObject({ dispatchStatus: 'accepted' });
    expect(work({ ...accepted, ...change(400, 'tourDate') })).toMatchObject({ dispatchStatus: 'accepted', actionRequired: false });
    expect(work({ ...accepted, ...change(60, 'tourDate'), dispatchStatus: 'sent', dispatchedAt: ago(2) })).toMatchObject({ dispatchStatus: 'waiting' });
    expect(work(change(60, 'tourDate'))).toMatchObject({ nextAction: '배차 상태 확인' }); // 아직 아무에게도 안 보냈다
  });

  it('손님이 여행을 멀리 미뤄도 옛 날짜로 아는 기사가 있으면 급한 일로 남는다', () => {
    const moved = (from: string) => work({ ...driver, dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290), tourDate: '2027-02-10', modifications: [{ at: new Date(NOW - 3600_000).toISOString(), changes: { tourDate: { from, to: '2027-02-10' } } }] });
    expect(moved('2026-12-24')).toMatchObject({ actionRequired: true, priority: 'P0', nextAction: '바뀐 내용으로 다시 배차' });
    expect(moved('2027-01-20')).toMatchObject({ actionRequired: true, priority: 'P1' });
    expect(work({ tourDate: '2027-02-10' })).toMatchObject({ actionRequired: false }); // 먼 여행에 기사가 없는 것은 아직 할 일이 아니다
  });

  it('기사가 맡은 예약이 취소되면 알렸다고 적기 전까지 할 일이다', () => {
    const canceled = { ...driver, status: 'CANCELED', canceledAt: ago(30), dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290) };
    expect(work(canceled)).toMatchObject({ actionRequired: true, nextAction: '취소를 기사에게 알리기' });
    for (const done of [{ driverCancelToldAt: ago(1) }, { dispatchStatus: 'rejected' }, { tourDate: '2026-12-20' }, { driver: '', driverChatId: null, dispatchStatus: '', dispatchedAt: null, acceptedAt: null }]) {
      expect(work({ ...canceled, ...done })).toMatchObject({ actionRequired: false });
    }
  });

  it('여행을 다음 달로 미룬 뒤 취소해도 내일 나올 기사에게 알릴 일은 급하게 남는다', () => {
    const canceled = (tourDate: string, from: string) => work({ ...driver, status: 'CANCELED', canceledAt: ago(30), dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290), tourDate, modifications: [{ at: new Date(NOW - 3600_000).toISOString(), changes: { tourDate: { from, to: tourDate } } }] });
    expect(canceled('2027-01-24', '2026-12-24')).toMatchObject({ actionRequired: true, priority: 'P0', nextAction: '취소를 기사에게 알리기' });
    expect(canceled('2026-12-21', '2026-12-25')).toMatchObject({ actionRequired: true }); // 당긴 날이 지났어도 기사는 옛 날짜에 나온다
  });

  it('바뀐 날짜로 다시 보냈는데 못 갔거나 답이 없으면, 앞서 맡은 기사가 아는 옛 날짜로 급한 정도를 잰다', () => {
    const moved = { ...driver, dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290), tourDate: '2027-01-20', modifications: [{ at: new Date(NOW - 3600_000).toISOString(), changes: { tourDate: { from: '2026-12-24', to: '2027-01-20' } } }] };
    const earlierDriver = earlierDriverOf(moved);
    expect(earlierDriver).toMatchObject({ date: '2026-12-24' });
    const resent = (extra: Record<string, unknown>) => work({ ...moved, dispatchedAt: ago(20), acceptedAt: null, earlierDriver, ...extra });
    expect(resent({ dispatchStatus: 'sent' })).toMatchObject({ actionRequired: true, priority: 'P0', nextAction: '기사 응답 확인' });
    expect(resent({ dispatchStatus: 'send_failed' })).toMatchObject({ actionRequired: true, priority: 'P0' });
    expect(resent({ dispatchStatus: 'accepted', acceptedAt: ago(10) })).toMatchObject({ actionRequired: false }); // 새 날짜를 수락했다
    expect(resent({ dispatchStatus: 'send_failed', status: 'CANCELED', canceledAt: ago(1) })).toMatchObject({ actionRequired: true, nextAction: '취소를 기사에게 알리기' });
    expect(earlierDriverOf({ ...moved, dispatchStatus: 'send_failed', dispatchedAt: ago(20), acceptedAt: null, earlierDriver })).toEqual(earlierDriver); // 또 보내도 처음 기록을 잇는다
    expect(earlierDriverOf({ status: 'CONFIRMED' })).toBeNull();
  });

  it('직접 넣은 예약을 캘린더에서 취소해도 맡은 기사에게 알릴 일이 남는다', () => {
    const manual = { ...driver, createdBy: 'admin', status: 'confirmed', dispatchStatus: 'accepted', dispatchedAt: ago(300), acceptedAt: ago(290) };
    expect(work({ ...manual, adminStatus: 'cancelled' })).toMatchObject({ actionRequired: true, nextAction: '취소를 기사에게 알리기' });
    expect(work({ ...manual, adminStatus: 'cancelled', driverCancelToldAt: ago(1) })).toMatchObject({ actionRequired: false });
    expect(work({ ...manual, driver: '', driverChatId: null, dispatchStatus: '', dispatchedAt: null, acceptedAt: null, adminStatus: 'cancelled' })).toMatchObject({ actionRequired: false });
  });

  it('번호가 있으면 번호로만 찾고, 이름만 있으면 쉬는 기사까지 보고 한 사람일 때만 정한다', () => {
    const list = [{ chatId: '1', name: '가기사', active: false }, { chatId: '2', name: '가기사' }, { chatId: '3', name: '나기사' }];
    expect(resolveDriver({ driver: '가기사', driverChatId: 1 }, list)).toMatchObject({ id: '', reason: 'resting' });
    expect(resolveDriver({ driver: '가기사', driverChatId: 2 }, list)).toMatchObject({ id: '2', reason: '' });
    expect(resolveDriver({ driver: '나기사', driverChatId: 9 }, list)).toMatchObject({ id: '', reason: 'unknown' });
    expect(resolveDriver({ driver: '가기사' }, list)).toMatchObject({ id: '', reason: 'same_name' });
    expect(resolveDriver({ driver: '나기사' }, list)).toMatchObject({ id: '3', reason: '' });
  });

  it('밤을 넘기는 여행의 취소 경고는 다음 날에도 남고, 그다음 날에는 빠진다', () => {
    const at = (now: string) => normalizeReservation('bookings', 'B', { status: 'CONFIRMED', adminStatus: 'cancelled', tourDate: '2026-12-23', pickupTime: '23:30' }, Date.parse(now)).actionRequired;
    expect(['2026-12-23T23:50:00+09:00', '2026-12-24T00:10:00+09:00', '2026-12-24T02:00:00+09:00', '2026-12-25T00:10:00+09:00'].map(at)).toEqual([true, true, true, false]);
  });
});

const db = vi.hoisted(() => ({ reads: [] as Record<string, unknown>[], pending: null as Record<string, unknown> | null, update: vi.fn(), send: vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true, messageId: 1 })), notify: vi.fn(async (...sent: string[]) => void sent) }));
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
    collection: (name: string) => name === 'pending_bookings'
      ? { where: () => ({ limit: () => ({ get: async () => ({ docs: db.pending ? [{ data: () => db.pending }] : [] }) }) }), doc: () => ({ get: async () => ({ exists: false }) }) }
      : { doc: () => doc(name) },
    runTransaction: (work: (tx: unknown) => unknown) => work({ get: (ref: { get: () => unknown }) => ref.get(), update: (_ref: unknown, data: unknown) => db.update(data) }),
  }) };
});
const { default: handler } = await import('../../api/admin-update-booking.js');

describe('배차 저장', () => {
  const sentMemo = () => { const { memo, dispatchMemo } = (db.send.mock.lastCall as unknown as [{ booking: { memo: string; dispatchMemo: string } }])[0].booking; return [memo, dispatchMemo]; };
  const save = async (extra: Record<string, unknown> = {}) => {
    const res = { statusCode: 0, body: '', writeHead(code: number) { this.statusCode = code; }, end(text: string) { this.body = text; } };
    await handler({ method: 'POST', headers: {}, body: { orderID: 'B', action: 'dispatch', driverChatId: '1', seen: dispatchStamp(db.reads[0]), ...extra } } as never, res as never);
    return { code: res.statusCode, body: JSON.parse(res.body) };
  };
  beforeEach(() => { db.reads = []; db.pending = null; db.update.mockClear(); db.send.mockClear(); db.notify.mockClear(); });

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

  it('메모를 비우면 저장된 메모도 지우고 기사에게 보내지 않으며, 안 건드리면 저장된 메모를 보낸다', async () => {
    db.reads = [{ status: 'CONFIRMED', dispatchMemo: '옛 메모', memo: '손님 메모' }];
    await save({ dispatchMemo: '' });
    expect(db.update.mock.lastCall?.[0]).toMatchObject({ dispatchMemo: '' });
    expect(sentMemo()).toEqual(['손님 메모', '']);
    await save();
    expect(db.update.mock.lastCall?.[0]).not.toHaveProperty('dispatchMemo');
    expect(sentMemo()).toEqual(['손님 메모', '옛 메모']);
  });

  it.each([['날짜', { tourDate: '2026-12-25' }], ['픽업 장소', { pickupLocation: '명동' }], ['예약 메모', { memo: '객실 1203' }], ['배차 메모', { dispatchMemo: '객실 1203' }], ['항공편 정보', { airport: { terminal: 'T1', flightNumber: 'KE2' } }], ['다른 기기에서 기사', { driver: '나기사', driverChatId: 2 }]])('창을 연 뒤 %s가 바뀌었으면 저장하지도 보내지도 않는다', async (_name, changed) => {
    const opened = { status: 'CONFIRMED', tourDate: '2026-12-24', pickupLocation: '인천공항' };
    db.reads = [{ ...opened, ...changed }];
    for (const dispatchMemo of [undefined, '새로 적은 메모']) {
      expect(await save({ seen: dispatchStamp(opened), dispatchMemo })).toMatchObject({ code: 409, body: { code: 'BOOKING_CHANGED' } });
    }
    expect(db.update).not.toHaveBeenCalled();
    expect(db.send).not.toHaveBeenCalled();
    expect((await save({ seen: dispatchStamp(db.reads[0]) })).code).toBe(200);
  });

  it('보내지 못했으면 방금 저장한 메모까지 본 것으로 돌려줘 그대로 다시 보낼 수 있다', async () => {
    const opened = { status: 'CONFIRMED', tourDate: '2026-12-24' };
    db.reads = [opened];
    db.send.mockResolvedValueOnce({ ok: false, error: 'x' });
    const answer = await save({ seen: dispatchStamp(opened), dispatchMemo: '새 메모 ' }) as unknown as { code: number; body: { data: { seen: string } } };
    expect(answer.code).toBe(207);
    expect(answer.body.data.seen).toBe(dispatchStamp({ ...opened, dispatchMemo: '새 메모', driverChatId: '1' }));
  });

  it('환불이 입금 목록에만 적힌 예약은 보내지 않는다', async () => {
    db.reads = [{ status: 'CONFIRMED', captureID: 'C' }];
    db.pending = { status: 'REFUNDED', refundedKRW: 100000, priceKRW: 100000 };
    expect(await save()).toMatchObject({ code: 409, body: { code: 'NOT_DISPATCHABLE' } });
    expect(db.send).not.toHaveBeenCalled();
  });

  it('무엇을 보고 보냈는지 알려 주지 않는 옛 화면은 새로고침하라고 하고 보내지 않는다', async () => {
    db.reads = [{ status: 'CONFIRMED' }];
    const answer = await save({ seen: undefined, seenMemo: '' });
    expect(answer).toMatchObject({ code: 409 });
    expect((answer.body as { error: string }).error).toContain('새로고침');
    expect(db.send).not.toHaveBeenCalled();
  });

  it('운행 기록만 저장하면 배차 칸을 건드리지 않고 기사에게 보내지 않는다. 시각은 한국 시각으로 읽는다', async () => {
    db.reads = [{ status: 'CONFIRMED', dispatchStatus: 'accepted', driverChatId: 1 }];
    expect((await save({ action: 'record', actualEndAt: '2026-12-23T18:30', extraCost: '20000' })).code).toBe(200);
    const saved = db.update.mock.lastCall?.[0] as Record<string, unknown>;
    expect(Object.keys(saved).sort()).toEqual(['actualEndAt', 'extraCost', 'updatedAt']);
    expect((saved.actualEndAt as Date).toISOString()).toBe('2026-12-23T09:30:00.000Z');
    expect(db.send).not.toHaveBeenCalled();
    expect(db.notify).not.toHaveBeenCalled();
    expect((await save({ action: 'record', actualEndAt: '모름' })).code).toBe(400);
  });

  it('끝나는 때는 어림이라, 늦은 비행기나 길어진 여행에는 하루 동안 기사를 바꿀 수 있다', () => {
    const late = { status: 'CONFIRMED', productType: 'airport_incheon', tourDate: '2026-12-23', pickupTime: '20:00' };
    const when = (text: string, extra = {}) => { const s = bookingState({ ...late, ...extra }, Date.parse(text)); return [s.ended, s.canDispatch]; };
    expect(when('2026-12-23T21:00:00+09:00')).toEqual([false, true]);
    expect(when('2026-12-23T22:05:00+09:00')).toEqual([true, true]);
    expect(when('2026-12-24T22:05:00+09:00')).toEqual([true, false]);
    expect(when('2026-12-23T22:05:00+09:00', { actualEndAt: '2026-12-23T21:50' })).toEqual([true, false]); // 끝난 시각을 적었다
  });

  it('마지막 날을 모르는 여행은 일주일 동안 배차를 막지 않고, 끝났다고 적으면 하루로 본다', () => {
    const paid = { status: 'CONFIRMED', captureID: 'C', productType: 'charter_custom_estimate', tourDate: '2026-12-24', pickupTime: '09:00' };
    const days = (extra = {}) => { const { first, last, maybeLast } = tripDays({ ...paid, ...extra }); return [(last - first) / 864e5, (maybeLast - first) / 864e5]; };
    expect(days()).toEqual([0, 6]);
    expect(days({ adminStatus: 'completed' })).toEqual([0, 0]);
    expect(days({ actualEndAt: '2026-12-24T18:00' })).toEqual([0, 0]);
    expect(days({ tourEndDate: '' })).toEqual([0, 0]); // 수동 입금 예약의 빈 칸 = 하루
    expect(days({ tourEndDate: '2026-12-26' })).toEqual([2, 2]);
    expect(days({ productType: 'charter_day' })).toEqual([0, 0]);
    // 손님이 30일 여행을 24일로 당기면 마지막 날은 옛 날짜로 남는다
    expect(days({ productType: 'charter_day', tourEndDate: '2026-12-30', lastChangeRequest: { tourDate: '2026-12-24' } })).toEqual([0, 0]);
    expect(bookingState(paid, Date.parse('2026-12-26T12:00:00+09:00'))).toMatchObject({ canDispatch: true, work: 'end_check' });
    expect(bookingState(paid, Date.parse('2027-01-01T12:00:00+09:00')).canDispatch).toBe(false);
  });

  it('끝난 시각을 적으면 그 뒤는 비우고, 길어지면 늘린다', () => {
    const trip = { status: 'CONFIRMED', productType: 'charter_multiday', tourDate: '2026-12-23', tourEndDate: '2026-12-25', pickupTime: '09:00' };
    const spans = (extra = {}) => tripSpans({ ...trip, ...extra }).map(({ date, start, end, guess }) => [date.slice(8), start, end, guess]);
    expect(spans()).toEqual([['23', 9, 18, false], ['24', 9, 18, false], ['25', 9, 18, false]]);
    expect(spans({ actualEndAt: '2026-12-24T11:30' })).toEqual([['23', 9, 18, false], ['24', 9, 11.5, false]]);
    expect(spans({ actualEndAt: '2026-12-26T10:00' })).toHaveLength(4);
    expect(spans({ actualEndAt: '2027-12-26T10:00' })).toHaveLength(3); // 해를 잘못 적음
    // 자정을 넘겨 끝난 운행은 떠난 날의 것이다
    expect(spans({ productType: 'airport_incheon', tourEndDate: undefined, pickupTime: '23:30', actualEndAt: '2026-12-24T00:30' })).toEqual([['23', 23.5, 24.5, false]]);
  });

  it('끝날 때가 지난 뒤 새로 보낸 배차는 여행을 그만큼 늘리고, 며칠 뒤의 기록은 늘리지 않는다', () => {
    const ride = { status: 'CONFIRMED', productType: 'airport_incheon', tourDate: '2026-12-23', pickupTime: '15:00', driverChatId: 1, dispatchStatus: 'sent' };
    const end = (dispatchedAt: string) => tripSpans({ ...ride, dispatchedAt })[0].end;
    expect(end('2026-12-23T12:00')).toBe(17);
    expect(end('2026-12-23T16:45')).toBe(18.75); // 비행기가 늦어 픽업 시각 뒤에 새로 부름
    expect(end('2026-12-23T17:30')).toBe(19.5);
    expect(end('2026-12-26T09:00')).toBe(17);
    // 며칠짜리인지 모르는 여행의 둘째 날에 새로 보내면 둘째 날은 확실히 여행 중이다
    const long = { ...ride, productType: 'charter_custom_estimate', pickupTime: '09:00', dispatchedAt: '2026-12-24T10:00', dispatchStatus: 'rejected' };
    expect(tripSpans(long).map((span) => span.guess)).toEqual([false, false, true, true, true, true, true]);
    expect(bookingState(long, Date.parse('2026-12-24T12:00:00+09:00'))).toMatchObject({ work: 'rejected', ended: false });
  });

  it('여행 취소와 환불 완료를 따로 본다', () => {
    const canceled = { status: 'CANCELED', canceledAt: '2026-12-20T00:00:00Z', tourDate: '2026-12-23', amountUSD: 100, amountKRW: 150000 };
    const read = (extra: Record<string, unknown>) => { const { closed, work, canDispatch, sale } = bookingState({ ...canceled, ...extra }); return [closed, work, canDispatch, sale]; };
    expect(read({ refundStatus: 'FAILED' })).toEqual([true, 'refund_check', false, 'none']);
    expect(read({ refundSource: 'manual-pending' })).toEqual([true, 'refund_check', false, 'none']);
    expect(read({ refundStatus: 'COMPLETED' })).toEqual([true, '', false, 'none']);
    expect(told({ ...canceled, refundStatus: 'PENDING' }, { money: 'done' }, read)).toEqual([true, '', false, 'none']); // 운영자가 확인함
    expect(read({ refundStatus: 'PENDING', refundedKRW: 150000 })).toEqual([true, 'refund_check', false, 'none']); // 배차 실패 취소가 요청 금액을 적어 둔 것이다
    expect(read({ status: 'REFUNDED', canceledAt: undefined, refundStatus: 'PENDING', refundedKRW: 150000 })).toEqual([true, 'refund_check', false, 'none']); // 결제 화면에서 전액 환불을 요청만 함
    expect(read({ status: 'REFUNDED', refundStatus: 'PENDING', refundedUSDTotal: 100 })).toEqual([true, '', false, 'none']); // 페이팔이 끝났다고 알림
    // 취소 뒤 환불이 실패하면 웹훅은 상태를 REFUND_FAILED 로 바꾸고 취소 시각은 남긴다
    const failed = { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedAt: '2026-12-21T00:00:00Z' };
    expect(read(failed)).toEqual([true, 'refund_check', false, 'none']);
    expect(read({ ...failed, ...refundAnswerFields({ ...canceled, refundStatus: 'PENDING' }, { money: 'done' }) })[1]).toBe('refund_check'); // 확인한 뒤에 실패함
    expect(told({ ...canceled, ...failed }, { money: 'done' }, read)).toEqual([true, '', false, 'none']);
    expect(told({ ...canceled, adminStatus: 'confirmed' }, { trip: 'on' }, read)).toEqual([true, '', false, 'none']); // 실제 취소는 되살리지 못한다
  });

  it('취소 기록 없이 환불만 실패한 예약은 취소하지 않고 운영자가 고른다', () => {
    const failed = { status: 'REFUND_FAILED', refundStatus: 'FAILED', tourDate: '2026-12-23', amountKRW: 150000, refundFailedAt: '2026-12-21T00:00:00Z' };
    const read = (extra: Record<string, unknown> = {}) => { const { closed, partial, work, canDispatch } = bookingState({ ...failed, ...extra }, Date.parse('2026-12-23T01:00:00+09:00')); return [closed, partial, work, canDispatch]; };
    expect(read({ refundedKRW: 150000 })).toEqual([false, false, 'refund_check', false]); // 돈이 나가지 않았다. 요청한 금액만 보고 취소하지 않는다
    expect(read({ refundedKRW: 30000 })).toEqual([false, false, 'refund_check', true]); // 일부만 돌려주려던 것이라 여행은 그대로다
    expect(read({ refundedUSDTotal: 30, amountUSD: 100 })).toEqual([false, true, 'refund_check', false]); // 앞서 일부를 돌려준 뒤 이번 환불이 실패했다. 이번 것이 전액 취소인지 알 수 없다
    expect(read({ refundedUSDTotal: 30, amountUSD: 100, refundedKRW: 45000 })).toEqual([false, true, 'refund_check', false]); // 적힌 금액은 앞 환불의 것이다
    expect(read()).toEqual([false, false, 'refund_check', false]);
    expect(told(failed, { trip: 'off', money: 'done' }, read)).toEqual([true, false, '', false]);
    expect(told(failed, { trip: 'on' }, read)).toEqual([false, false, 'refund_check', true]); // 배차는 할 수 있고, 돌려줄 돈은 할 일로 남는다
    expect(told(failed, { trip: 'on', money: 'none' }, read)).toEqual([false, false, 'no_driver', true]);
    const again = { ...failed, refundFailedAt: '2026-12-22T09:00:00Z' };
    expect(read({ ...again, ...refundAnswerFields(failed, { trip: 'off', money: 'done' }) })).toEqual([false, false, 'refund_check', false]); // 고른 뒤에 다시 실패
  });

  it('환불 번호별 기록이 없는 옛 예약은 앞 환불의 합계만 보고 다음 환불도 끝났다고 하지 않는다', () => {
    const old = { status: 'PARTIALLY_REFUNDED', tourDate: '2026-12-24', amountUSD: 100, refundedUSDTotal: 20, refundID: 'B', refundStatus: 'PENDING' };
    expect(bookingState(old).refund).toBe('due');
    expect(bookingState({ ...old, lastRefundId: 'A' }).refund).toBe('due');
    expect(bookingState({ ...old, lastRefundId: 'B' }).refund).toBe('');
  });

  it('환불이 입금 목록에만 적혀 있으면 실제 예약이 확정이어도 그 환불을 읽는다', () => {
    const real = { status: 'CONFIRMED', captureID: 'C', tourDate: '2026-12-24', amountUSD: 150 };
    const read = (pending: Record<string, unknown>, booking: Record<string, unknown> = {}) => { const { status, check, refund, partial } = bookingState(withPendingRefund({ ...real, ...booking }, { priceUSD: 150, ...pending })); return [status, check || refund, partial]; };
    expect(read({ status: 'CONFIRMED' })).toEqual(['confirmed', '', false]);
    expect(read({ status: 'REFUNDED', refundedUSDTotal: 149.99 })).toEqual(['pending', 'refund', false]);
    expect(read({ status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', refundedKRW: 1 })[1]).toBe('refund');
    expect(read({ status: 'REFUNDED', refundedUSDTotal: 150 })[0]).toBe('cancelled');
    expect(read({ status: 'AWAITING_VERIFICATION', refundedUSDTotal: 150 })).toEqual(['confirmed', '', false]);
    // 실제 예약에 환불이나 취소 기록이 있으면 그쪽이 맞다
    expect(read({ status: 'REFUNDED', refundStatus: 'PENDING' }, { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 40 })).toEqual(['confirmed', '', true]);
  });

  it('앞 환불을 확인한 답은 다음 환불에 쓰지 않는다', () => {
    const first = { status: 'PARTIALLY_REFUNDED', tourDate: '2026-12-24', amountUSD: 100, amountKRW: 150000, refundID: 'A', refundStatus: 'PENDING', refundedUSDTotal: 20, refundEvents: { X: {} }, refundedAt: '2026-12-20T00:00:00Z' };
    const answered = { ...first, ...refundAnswerFields(first, { trip: 'on', money: 'done' }), refundCheckedAt: '2026-12-20T01:00:00Z' };
    expect(bookingState(answered).refund).toBe('');
    expect(bookingState({ ...answered, refundID: 'B' }).refund).toBe('due');
    // 새 환불에 답할 때 옛 환불에 고른 답이 따라오지 않는다
    expect(refundAnswerFields({ ...answered, refundID: 'B' }, { trip: 'on' })).toMatchObject({ tripCheck: 'on', refundCheck: '' });
    expect(refundAnswerFields(answered, { trip: 'on' })).toMatchObject({ tripCheck: 'on', refundCheck: 'done' });
  });

  it('일부 환불이 실패하면 여행을 그대로 해도 돌려줄 돈은 남고, 돌려줬다고 확인해야 매출에서 빠진다', () => {
    const part = { status: 'REFUND_FAILED', refundStatus: 'FAILED', tourDate: '2026-12-24', amountUSD: 100, amountKRW: 150000, refundedKRW: 30000, refundFailedAt: '2026-12-21T00:00:00Z' };
    const read = (raw: Record<string, unknown>) => { const { status, check, refund } = bookingState(raw); return [status, check, refund, keptAmount(raw).krw]; };
    expect(read(part)).toEqual(['confirmed', '', 'failed', 150000]);
    expect(told(part, { trip: 'on' }, read)).toEqual(['confirmed', '', 'failed', 150000]);
    expect(told(part, { money: 'done' }, read)).toEqual(['confirmed', '', '', 120000]);
    expect(told(part, { money: 'none' }, read)).toEqual(['confirmed', '', '', 150000]);
  });

  it('처리 중인 일부 환불은 끝난 뒤에야 매출에서 뺀다', () => {
    const part = { status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', amountUSD: 100, amountKRW: 150000, refundedKRW: 30000 };
    expect(keptAmount(part)).toEqual({ usd: 100, krw: 150000 });
    expect(keptAmount({ ...part, refundedUSDTotal: 20, refundedKRWTotal: 29000, refundEvents: { R: {} } })).toEqual({ usd: 80, krw: 121000 });
    expect(told(part, { money: 'done' }, keptAmount)).toEqual({ usd: 80, krw: 120000 });
  });

  it('매출로 세지 않은 새 예약을 까닭별로 적는다', () => {
    expect(uncountedText({ check: 1, unpaid: 0, canceled: 2 })).toBe('결제·환불 확인 필요 1건 · 취소·환불 2건');
    expect([uncountedText(undefined), uncountedText({ check: 0, unpaid: 0, canceled: 0 })]).toEqual(['', '']);
  });

  it('실패한 환불의 요청 금액은 매출에서 빼지 않고, 애매한 금액이 남아 있어도 입금 전으로 바뀌지 않는다', () => {
    const paid = { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundFailedAt: '2026-12-21T00:00:00Z', amountUSD: 100, amountKRW: 150000 };
    for (const refundedKRW of [150000, 30000]) {
      expect(bookingState({ ...paid, refundedKRW })).toMatchObject({ closed: false, sale: 'count', refund: 'failed' });
      expect(keptAmount({ ...paid, refundedKRW })).toEqual({ usd: 100, krw: 150000 });
    }
    expect(bookingState({ ...paid, refundedUSDTotal: 99.5 })).toMatchObject({ check: 'refund', refund: 'failed', sale: 'count' });
  });

  it('앞서 끝난 일부 환불이 있어도 다음 환불의 실패와 진행 중은 남는다', () => {
    const part = { status: 'PARTIALLY_REFUNDED', amountUSD: 100, amountKRW: 150000, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'B' };
    const refund = (extra: Record<string, unknown>) => bookingState({ ...part, ...extra }).refund;
    // 실패가 먼저 적힌 뒤 앞선 환불의 완료 알림이 늦게 와 상태가 돌아간 경우
    expect(refund({ refundStatus: 'FAILED', refundFailedAt: '2026-12-20T00:00:00Z', refundedAt: '2026-12-21T00:00:00Z' })).toBe('failed');
    expect(refund({ refundStatus: 'PENDING' })).toBe('due');
    expect(bookingLabel(bookingState({ ...part, status: 'REFUND_FAILED', refundStatus: 'FAILED' }))).toBe('환불·취소 확인 필요');
    expect(refund({ refundStatus: 'PENDING', refundEvents: { A: {}, B: {} } })).toBe('');
    expect(refund({ refundStatus: 'FAILED', refundSource: 'manual', refundFailedAt: '2026-12-20T00:00:00Z', refundedAt: '2026-12-21T00:00:00Z' })).toBe('');
    expect(refund({ status: 'REFUNDED', refundStatus: 'FAILED', refundedUSDTotal: 100 })).toBe(''); // 다시 모두 돌려줬다
    expect(refund({ status: 'CANCELED', canceledAt: '2026-12-19T00:00:00Z', refundStatus: 'FAILED' })).toBe('due');
  });

  it('번호가 없는 새 환불은 앞 환불의 합계만 보고 끝났다고 하지 않는다', () => {
    const state = bookingState({ status: 'PARTIALLY_REFUNDED', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} }, refundStatus: 'PENDING' });
    expect([state.refund, bookingLabel(state)]).toEqual(['due', '환불·취소 확인 필요']);
  });

  it('앞 환불의 완료 소식이 늦게 와도 마지막 환불이 실패했으면 배차하지 않는다', () => {
    const late = { status: 'PARTIALLY_REFUNDED', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'B', refundStatus: 'FAILED', refundFailedAt: '2026-12-20T00:00:00Z' };
    expect(bookingState(late)).toMatchObject({ check: 'refund', refund: 'failed', canDispatch: false });
    expect(told(late, { trip: 'on' }, bookingState)).toMatchObject({ check: '', refund: 'failed', canDispatch: true });
  });

  it('상태가 확정으로 남아 있어도 돌려준 돈이 있으면 일부 환불로 읽는다', () => {
    expect(bookingState({ status: 'CONFIRMED', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'A' })).toMatchObject({ partial: true, closed: false, refund: '' });
    expect(bookingState({ status: 'CONFIRMED', amountUSD: 100, refundedUSDTotal: 100 }).closed).toBe(true);
  });

  it('실제 예약에 환불 기록이 있어도 모르는 번호의 새 환불이 입금 목록에서 안 끝났으면 그 환불을 얹는다', () => {
    const real = { status: 'CANCELED', canceledAt: '2026-12-01T00:00:00Z', refundID: 'A', refundStatus: 'COMPLETED', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} } };
    const read = (pending: Record<string, unknown>) => bookingState(withPendingRefund(real, pending)).refund;
    expect(read({ status: 'REFUND_UNKNOWN', refundID: 'B', refundStatus: 'PENDING' })).toBe('due');
    expect(read({ status: 'REFUND_UNKNOWN', refundID: 'A', refundStatus: 'PENDING' })).toBe(''); // 이미 끝난 것을 아는 환불
  });

  it('결과를 모르는 환불은 상태 칸이 무엇이든, 앞서 돌려준 돈이 있든 똑같이 묻고 답하기 전에는 배차하지 않는다', () => {
    const trip = { tourDate: '2027-02-03', productType: 'charter_day', captureID: 'C', amountUSD: 100, amountKRW: 150000, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'B', refundedKRW: 120000 };
    for (const status of ['CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'REFUND_FAILED', 'REFUND_UNKNOWN', 'CANCEL_REQUESTED', 'CANCELING']) {
      for (const refundStatus of ['PENDING', 'FAILED', 'UNKNOWN']) {
        const raw = { ...trip, status, refundStatus };
        expect([status, refundStatus, bookingState(raw).check, bookingState(raw).canDispatch]).toEqual([status, refundStatus, 'refund', false]);
        expect([status, refundStatus, told(raw, { trip: 'on' }, bookingState).canDispatch]).toEqual([status, refundStatus, true]);
        expect(told(raw, { trip: 'off', money: 'done' }, bookingState)).toMatchObject({ closed: true, refund: '' });
      }
    }
  });

  it('처리 중인 일부 환불은 돌려준 돈으로 세지 않는다', () => {
    const part = { status: 'REFUNDED', amountUSD: 100, amountKRW: 150000, refundedKRW: 30000, refundStatus: 'PENDING', refundID: 'A' };
    expect(bookingState(part)).toMatchObject({ partial: false, refund: 'due', check: '' });
    expect(told(part, { money: 'done' }, bookingState)).toMatchObject({ partial: true, refund: '' });
  });

  it('입금 목록에만 환불 없이 취소로 적힌 예약은 취소나 확정으로 정하지 않고 묻는다. 여행을 한다고 답하면 끝난다', () => {
    const real = { status: 'CONFIRMED', captureID: 'C', tourDate: '2027-02-03', productType: 'charter_day', amountUSD: 100 };
    for (const booking of [real, { ...real, status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'A' }]) {
      const merged = withPendingRefund(booking, { status: 'CANCELED', canceledAt: '2026-12-23T00:00:00Z' });
      expect(bookingState(merged)).toMatchObject({ closed: false, check: 'refund', canDispatch: false });
      expect(told(merged, { trip: 'on' }, bookingState)).toMatchObject({ check: '', refund: '', canDispatch: true });
    }
  });

  it('여행을 앞당긴 뒤 새 배차를 못 보낸 채 끝나도, 앞서 맡은 기사가 나올 옛 날짜까지 알릴 일로 남는다', () => {
    const moved = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2026-12-24', pickupTime: '09:00', driver: '나기사', driverChatId: 2, dispatchStatus: 'send_failed', dispatchedAt: '2026-12-23T00:00:00Z', earlierDriver: { name: '가기사', chatId: '1', date: '2026-12-30' } };
    const works = (day: string, extra = {}) => bookingState({ ...moved, ...extra }, Date.parse(`${day}T12:00:00+09:00`)).works;
    expect(works('2026-12-28')).toEqual(['driver_cancel']);
    expect(works('2026-12-28', { driverCancelToldAt: '2026-12-27T00:00:00Z' })).toEqual([]);
    expect(works('2026-12-31')).toEqual([]);
    expect(works('2026-12-28', { status: 'CANCELED' })).toEqual(['driver_cancel']);
    const night = { tourDate: '2026-12-29', pickupTime: '22:00' }; // 밤을 넘겨 30일 새벽에 끝난다. 앞 기사는 30일 밤에 나온다
    expect(works('2026-12-30', { ...night })).toEqual(['driver_cancel']);
  });

  it('여행을 앞당겼으면 앞서 맡은 기사가 나올 늦은 옛 날짜도 센다', () => {
    const raw = { tourDate: '2026-12-24', dispatchStatus: 'send_failed', earlierDriver: { name: '가기사', date: '2026-12-30' } };
    expect(driverKnownDates(raw)).toEqual(['2026-12-24', '2026-12-30']);
    expect([driverKnownDate(raw), driverKnownDate(raw, '2026-12-26')]).toEqual(['2026-12-24', '2026-12-30']);
  });

  it.each([['취소', { status: 'CANCELED' }], ['환불', { status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R' }]])('돈을 받은 적 없는 예약은 입금 목록의 %s 를 물어도, 여행은 그대로라는 답으로 확정되지 않는다', (_name, copy) => {
    for (const unpaid of [{ status: 'PENDING', tourDate: '2027-02-03' }, { status: 'PENDING', adminStatus: 'cancelled', tourDate: '2027-02-03' }]) {
      const merged = withPendingRefund(unpaid, { ...copy, canceledAt: '2026-12-23T00:00:00Z' });
      const answered = withPendingRefund({ ...unpaid, ...refundAnswerFields(merged, { trip: 'on' }) }, { ...copy, canceledAt: '2026-12-23T00:00:00Z' });
      expect(bookingState(answered)).toMatchObject({ original: 'pending', sale: 'unpaid', canDispatch: false });
    }
  });

  it('일부 환불한 예약에 새 취소 요청이 오면 배차하지 않고 묻고, 앞선 취소에 한 답은 다음 취소에 쓰지 않는다', () => {
    const part = { status: 'PARTIALLY_REFUNDED', captureID: 'C', tourDate: '2027-02-03', productType: 'charter_day', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'A' };
    const first = withPendingRefund(part, { status: 'CANCEL_REQUESTED', cancelRequestedAt: '2026-12-22T00:00:00Z' });
    expect(bookingState(first)).toMatchObject({ check: 'refund', canDispatch: false });
    const answered = { ...part, ...refundAnswerFields(first, { trip: 'on' }) };
    const again = (at: string) => bookingState(withPendingRefund(answered, { status: 'CANCEL_REQUESTED', cancelRequestedAt: at }));
    expect(again('2026-12-22T00:00:00Z')).toMatchObject({ check: '', canDispatch: true });
    expect(again('2026-12-23T00:00:00Z')).toMatchObject({ check: 'refund', canDispatch: false });
    const reopened = withPendingRefund(answered, { status: 'CANCEL_REQUESTED', canceledAt: '2026-12-22T00:00:00Z', cancelRequestedAt: '2026-12-23T00:00:00Z' }); // 옛 취소 시각이 남아 있어도 마지막 것을 본다
    expect(bookingState(reopened)).toMatchObject({ check: 'refund', canDispatch: false });
  });

  it('일부 환불한 뒤 그 번호의 환불이 실패했다고 입금 목록에만 적혀도 확인할 일로 남는다', () => {
    const part = { status: 'PARTIALLY_REFUNDED', captureID: 'C', tourDate: '2027-02-03', productType: 'charter_day', amountUSD: 100, refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'A', refundedAt: '2026-12-20T00:00:00Z' };
    const copy = { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundID: 'A', refundFailedAt: '2026-12-22T00:00:00Z' };
    expect(bookingState(withPendingRefund(part, copy)).works).toContain('refund_check');
    expect(bookingState(withPendingRefund({ ...part, refundedAt: '2026-12-23T00:00:00Z' }, copy)).works).not.toContain('refund_check');
  });

  it('결제 상태 칸에만 환불이 적힌 옛 예약도 답하면 끝난다', () => {
    const old = { status: 'CONFIRMED', paymentStatus: 'refund_pending', captureID: 'C', tourDate: '2027-02-03', productType: 'charter_day' };
    expect(bookingState(old)).toMatchObject({ check: 'refund', canDispatch: false });
    expect(told(old, { trip: 'on' }, bookingState)).toMatchObject({ status: 'confirmed', check: '', refund: 'due', canDispatch: true });
    expect(told(old, { trip: 'on', money: 'done' }, bookingState)).toMatchObject({ status: 'confirmed', refund: '' });
    expect(told(old, { trip: 'off', money: 'done' }, bookingState)).toMatchObject({ closed: true, check: '' });
  });

  it('이름이 같은 두 기사는 번호를 붙여 따로 댄다', () => {
    const raw = { driver: '가기사', driverChatId: 2, dispatchStatus: 'sent', earlierDriver: { name: '', chatId: '1', date: '2026-12-30' } };
    expect(driversToTell(raw, [{ chatId: '1', name: '가기사' }])).toBe('가기사(번호 1), 가기사(번호 2)');
    expect(driversToTell({ ...raw, earlierDriver: { name: '가기사', chatId: '2' } })).toBe('가기사');
  });

  it('번호만 적혀 있던 기사도 다시 배차하면 앞서 맡은 기사로 남는다', () => {
    const earlier = earlierDriverOf({ driverChatId: 7, dispatchStatus: 'accepted', tourDate: '2026-12-30' });
    expect(earlier).toEqual({ name: '', chatId: '7', date: '2026-12-30' });
    const raw = { driver: '나기사', driverChatId: 2, dispatchStatus: 'send_failed', earlierDriver: earlier };
    expect(driversToTell(raw)).toBe('번호 7');
    expect(driversToTell(raw, [{ chatId: '7', name: '가기사' }])).toBe('가기사');
  });

  it('취소를 알릴 기사는 글을 받은 적이 있는 기사다', () => {
    const sent = { driver: '나기사', driverChatId: 2, dispatchedAt: '2026-12-20T00:00:00Z', earlierDriver: { name: '가기사', date: '2026-12-30' } };
    expect(driversToTell({ ...sent, dispatchStatus: 'send_failed' })).toBe('가기사');
    expect(driversToTell({ ...sent, dispatchStatus: 'sent' })).toBe('가기사, 나기사');
    expect(driversToTell({ ...sent, dispatchStatus: 'accepted', acceptedAt: '2026-12-20T00:05:00Z' })).toBe('나기사');
  });

  it('일부 환불을 전액 환불로 만들지 않는다', () => {
    const read = (raw: Record<string, unknown>) => { const { closed, refund } = bookingState({ status: 'REFUNDED', ...raw }); return [closed, refund]; };
    expect(read({ amountUSD: 150, refundedUSDTotal: 149.99 })).toEqual([false, 'unsure']);
    expect(read({ amountUSD: 150, refundedUSDTotal: 150 })).toEqual([true, '']);
    expect(read({ amountKRW: 150000, refundedKRWTotal: 151000 })).toEqual([false, 'unsure']); // 원화 합계는 그날 환율로 바꾼 값이라 전액이라는 증거가 아니다
    expect(read({ refundedKRW: 30000 })).toEqual([false, 'unsure']); // 받은 금액을 모른다
    expect(read({})).toEqual([true, '']);
  });

  it('운행이 끝나기 직전에 새로 보낸 배차는 답을 볼 때까지 남는다', () => {
    const ride = { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2026-12-23', pickupTime: '09:00', driverChatId: 1, dispatchStatus: 'sent', dispatchedAt: '2026-12-23T17:55' };
    const at = (time: string, extra = {}) => { const { ended, dispatch, work } = bookingState({ ...ride, ...extra }, Date.parse(`2026-12-23T${time}:00+09:00`)); return [ended, dispatch, work]; };
    expect(at('18:03')).toEqual([false, 'waiting', '']);
    expect(at('18:10')).toEqual([false, 'no_answer', 'no_answer']);
    expect(at('18:10', { dispatchStatus: 'rejected' })).toEqual([false, 'rejected', 'rejected']);
    expect(at('20:00')).toEqual([true, 'no_answer', '']);
    expect(at('18:03', { dispatchedAt: '2026-12-23T12:00' })[0]).toBe(true); // 한낮에 보낸 것은 예정대로 끝난다
  });

  it('운행종료로 바꾼 때가 예정보다 이르면 남은 날과 시간을 비운다', () => {
    const trip = { status: 'CONFIRMED', adminStatus: 'completed', productType: 'charter_multiday', tourDate: '2026-12-23', tourEndDate: '2026-12-26', pickupTime: '09:00' };
    const spans = (completedMarkedAt: string) => tripSpans({ ...trip, completedMarkedAt }).map(({ date, end }) => [date.slice(8), end]);
    expect(spans('2026-12-24T12:00')).toEqual([['23', 18], ['24', 12]]);
    expect(spans('2026-12-29T12:00')).toHaveLength(4); // 며칠 뒤에 눌렀으면 예정대로 끝난 것이다
  });

  it('일부 환불이 끝나지 않았어도 여행과 배차 문제는 그대로 보인다', () => {
    const part = { status: 'REFUNDED', tourDate: '2026-12-23', productType: 'charter_day', pickupTime: '14:00', amountKRW: 150000, refundedKRW: 30000, refundStatus: 'PENDING' };
    expect(bookingState(part, Date.parse('2026-12-23T12:00:00+09:00'))).toMatchObject({ status: 'confirmed', partial: false, canDispatch: true, works: ['refund_check', 'no_driver'], dispatchWork: 'no_driver' });
  });

  it('전액인지 일부인지 알 수 없으면 사람이 고른 대로 읽는다', () => {
    const unsure = { status: 'REFUNDED', tourDate: '2026-12-23', amountUSD: 100, amountKRW: 150000, refundedUSDTotal: 99.5 };
    const read = (raw: Record<string, unknown>) => { const { refund, closed, partial, canDispatch, sale } = bookingState(raw, Date.parse('2026-12-23T01:00:00+09:00')); return [refund, closed, partial, canDispatch, sale]; };
    expect(read(unsure)).toEqual(['unsure', false, false, false, 'hold']);
    expect(told(unsure, { trip: 'off', money: 'done' }, read)).toEqual(['', true, false, false, 'none']);
    expect(told(unsure, { trip: 'on' }, read)).toEqual(['', false, true, true, 'count']);
  });

  it('달러로 모두 돌려준 옛 예약은 환율 차이로 원화가 남아 보여도 전액 환불이다', () => {
    const old = { status: 'REFUNDED', tourDate: '2026-12-24', amountKRW: 350000, amountUSD: 236.49, refundedKRW: 338181, refundedKRWTotal: 338181, refundedUSDTotal: 236.49 };
    expect(bookingState(old)).toMatchObject({ status: 'cancelled', closed: true, partial: false, sale: 'none' });
  });

  it('돌려준 돈은 매출에서 빼고, 원화 합계가 없으면 달러 비율로 뺀다', () => {
    expect(keptAmount({ amountUSD: 100, amountKRW: 150000, refundedUSDTotal: 20, refundedKRWTotal: 30000 })).toEqual({ usd: 80, krw: 120000 });
    expect(keptAmount({ amountUSD: '100', amountKRW: 150000, refundedUSDTotal: 20 })).toEqual({ usd: 80, krw: 120000 });
    expect(keptAmount({ amountKRW: 150000 })).toEqual({ usd: 0, krw: 150000 });
    expect(keptAmount({ amountUSD: 100, amountKRW: 150000, refundedKRW: 30000 })).toEqual({ usd: 80, krw: 120000 });
    // 결제 화면의 환불과 페이팔 알림이 같은 환불을 두 번 적어도 한 번만 뺀다
    expect(keptAmount({ amountUSD: 100, amountKRW: 150000, refundedKRW: 30000, refundedUSDTotal: 20, refundedKRWTotal: 29800 })).toEqual({ usd: 80, krw: 120200 });
  });

  it('끝난 운행은 배차하지 않는다', async () => {
    db.reads = [{ status: 'CONFIRMED', adminStatus: 'completed' }];
    expect(await save()).toMatchObject({ code: 409, body: { error: expect.stringContaining('이미 끝난 운행') } });
    expect(db.send).not.toHaveBeenCalled();
  });

  it('배차 메모에 적은 손님 전화와 객실은 기사에게만 가고 관리자 알림에는 들어가지 않는다', async () => {
    db.reads = [{ status: 'CONFIRMED' }];
    await save({ dispatchMemo: '손님 전화 010-0000-0000, 객실 1203호' });
    expect(JSON.stringify(db.send.mock.lastCall)).toContain('1203호');
    const notices = JSON.stringify(db.notify.mock.calls);
    expect(notices).toContain('배차 요청 발송 · 수락 대기');
    expect(notices).not.toContain('배차 완료');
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
