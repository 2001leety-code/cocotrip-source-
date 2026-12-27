/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 대역 스캐폴딩. */
/**
 * 수동 입금 예약의 관리자 환불(mark-refunded · dispatch-cancel, 2026-12-25).
 * 잠그는 것: 다른 금액으로 두 번 나가지 않음 · 웹훅이 적은 "환불 실패"를 덮지 않음 · 끝나지 않은 환불을 "완료" 메일로 알리지 않음.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const h = vi.hoisted(() => ({ db: null as any, refund: vi.fn(), mail: vi.fn(async () => undefined), notify: vi.fn(async () => ({ ok: true })), seat: vi.fn(async () => ({ ok: true, released: true })) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
const member = vi.hoisted(() => ({ email: 'member@x.invalid', emailVerified: true }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: async () => member }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'a@x.invalid', uid: 'admin1' }) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: h.refund }));
vi.mock('../../api/_shared/slot-capacity.js', () => ({ releaseSlotForCanceledOrder: h.seat }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: h.notify }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: h.mail, maskEmailForLog: () => '' }));
vi.mock('../../api/_shared/booking-confirm.js', () => ({ confirmBookingAsPaid: vi.fn() }));
const { default: handler } = await import('../../api/admin-booking-action.js') as any;

const PENDING = 'pending_bookings/CT-1';
const BOOKING = 'bookings/TX-1';
async function call(body: any) {
  const out = { status: 0, body: null as any };
  await handler({ method: 'POST', url: '/api/admin-booking-action', headers: { host: 'unit.test' }, body: { bookingRef: 'CT-1', ...body } }, { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
  await new Promise((resolve) => setImmediate(resolve));
  return out;
}
const partial = (refundedKRW: number) => call({ action: 'mark-refunded', refundedKRW });
const dispatchCancel = () => call({ action: 'dispatch-cancel', cancelCategory: 'no_vehicle', reason: '차량 고장' });
const done = { ok: true, final: true, refund: { id: 'RF-1', status: 'COMPLETED' } };
const waiting = { ok: true, final: false, pending: true, refund: { id: 'RF-1', status: 'PENDING' } };
const subject = () => (h.mail.mock.calls as any[]).at(-1)?.[0].subject;
const mailText = () => (h.mail.mock.calls as any[]).at(-1)?.[0].text;

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  h.refund.mockReset(); h.refund.mockResolvedValue(done);
  h.db = createFakeFirestore({
    [PENDING]: { status: 'CONFIRMED', priceKRW: 143000, customerEmail: 'g@x.invalid', paypalTransactionId: 'TX-1', language: 'ko' },
    [BOOKING]: { status: 'CONFIRMED', amountKRW: 143000, amountUSD: '100.00', captureID: 'CAP-1', currency: 'USD', paymentStatus: 'manual_confirmed' },
  });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

describe('다른 금액으로 두 번 나가지 않는다', () => {
  it('두 사람이 서로 다른 금액을 동시에 누르면 하나만 나간다', async () => {
    const both = await Promise.all([partial(50000), partial(60000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(h.refund).toHaveBeenCalledTimes(1);
  });

  it('답이 끊긴 뒤에는 같은 금액도, 다른 금액도, 배차 취소도 다시 보내지 않는다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    expect((await partial(50000)).status).toBe(504);
    for (const again of [() => partial(50000), () => partial(60000), dispatchCancel]) {
      const out = await again();
      expect(out).toMatchObject({ status: 409, body: { code: 'REFUND_ALREADY_SENT' } });
      expect(out.body.error).toContain('환불 50,000원');
    }
    expect(h.refund).toHaveBeenCalledTimes(1);
  });

  it('10분 뒤 같은 금액으로 다시 누르면 처음과 똑같은 요청만 다시 간다(PayPal 이 한 번으로 친다). 끝나면 메일도 한 번', async () => {
    const lost = { ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true };
    h.refund.mockResolvedValueOnce(lost);
    await call({ action: 'mark-refunded', refundedKRW: 50000, reason: '처음 이유' });
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] });
    expect((await partial(60000)).body.code).toBe('REFUND_ALREADY_SENT'); // 다른 금액은 안 된다
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'no', status: 502, outcomeUnknown: false });
    expect((await partial(50000)).body).toMatchObject({ code: 'REFUND_RESULT_UNKNOWN', error: expect.stringContaining('(PayPal 답: no)') }); // 다시 보낸 것이 거절돼도 첫 요청의 결과는 모른다 → 풀지 않는다
    expect((await partial(60000)).body.code).toBe('REFUND_ALREADY_SENT');
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const both = await Promise.all([partial(50000), partial(50000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(h.refund).toHaveBeenCalledTimes(3);
    const [first, ...again] = (h.refund.mock.calls as any[]).map(([args]) => args);
    for (const args of again) expect(args).toEqual(first);
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('PayPal 에서 환불 소식이 왔거나 하루가 지났으면 다시 보내지 않는다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    await partial(50000);
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] });
    h.db.__patch(BOOKING, { lastRefundId: 'RF-9' });
    expect((await partial(50000)).body.error).toContain('PayPal에서 환불 소식이 온 예약');
    h.db.__patch(BOOKING, { lastRefundId: null });
    vi.setSystemTime(Date.now() + 23 * 3600_000);
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    expect((await partial(50000)).status).toBe(504);
    vi.setSystemTime(Date.now() + 2 * 3600_000); // 처음부터는 하루가 넘었지만 마지막으로 보낸 지는 2시간 — 직접 환불하라고 하지 않는다
    for (const krw of [50000, 60000]) expect((await partial(krw)).body.error).toContain('바로 직접 환불하면 두 번 나갈 수 있어요'); // 같은 금액도 더 보내지 않는다
    vi.setSystemTime(Date.now() + 23 * 3600_000);
    expect((await partial(50000)).body.error).toContain('하루가 지나');
    expect(h.refund).toHaveBeenCalledTimes(2);
    h.db.__patch(PENDING, { manualRefundCall: null, manualRefundLastMs: null }); // 요청 내용이 안 남은 기록도 오류로 끝나지 않는다
    const lost = await partial(50000);
    expect(lost).toMatchObject({ status: 409, body: { code: 'REFUND_ALREADY_SENT' } });
    expect(lost.body.error).toContain('바로 직접 환불하면 두 번 나갈 수 있어요'); // 언제 보냈는지 모르면 "하루가 지났다"고 하지 않는다
  });

  it('다시 보낸 것이 거절되면 하루를 다시 세지 않는다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    await partial(50000);
    vi.useFakeTimers({ now: Date.now() + 23 * 3600_000, toFake: ['Date'] });
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'no', status: 502, outcomeUnknown: false });
    expect((await partial(50000)).body.code).toBe('REFUND_RESULT_UNKNOWN');
    vi.setSystemTime(Date.now() + 2 * 3600_000);
    expect((await partial(50000)).body.error).toContain('하루가 지나');
    for (const [args] of h.refund.mock.calls as any[]) expect(args).not.toHaveProperty('atMs');
  });

  it('PayPal 이 분명히 거절했으면(돈이 안 나감) 다른 금액으로 다시 할 수 있다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'no', status: 502, outcomeUnknown: false });
    expect((await partial(50000)).status).toBe(502);
    expect((await partial(60000)).status).toBe(200);
  });

  it('두 사람이 같은 금액을 함께 눌러도 하나만 보낸다', async () => {
    const both = await Promise.all([partial(50000), partial(50000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(h.refund).toHaveBeenCalledTimes(1);
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('그 사이 손님 취소가 시작됐으면 보내지 않는다', async () => {
    const run = h.db.runTransaction.bind(h.db);
    h.db.runTransaction = async (...args: any[]) => { h.db.__patch(BOOKING, { status: 'CANCELING' }); return run(...args); };
    expect(await partial(50000)).toMatchObject({ status: 409, body: { code: 'CANCEL_IN_PROGRESS' } });
    expect(h.refund).not.toHaveBeenCalled();
  });
});

describe('끝나지 않은 환불을 끝났다고 하지 않는다', () => {
  it.each([['mark-refunded', () => partial(50000)], ['dispatch-cancel', dispatchCancel]])('%s: 저장하기 전에 웹훅이 "환불 실패"를 적었으면 덮지 않고 메일도 없다', async (_name, act) => {
    h.refund.mockImplementation(async () => { h.db.__patch(BOOKING, { status: 'REFUND_FAILED' }); h.db.__patch(PENDING, { status: 'REFUND_FAILED' }); return waiting; });
    expect(await act()).toMatchObject({ status: 502, body: { code: 'REFUND_FAILED' } });
    expect(h.db.__get(BOOKING).status).toBe('REFUND_FAILED');
    expect(h.db.__get(PENDING).status).toBe('REFUND_FAILED');
    expect(h.mail).not.toHaveBeenCalled();
  });

  it('예전 손님 취소가 실패로 남은 예약이어도, 이번 환불의 실패를 덮지 않는다', async () => {
    h.db.__patch(BOOKING, { status: 'REFUND_FAILED' }); // 스윕이 적은 예전 실패. 수동 입금 기록은 그대로 확정이다
    h.refund.mockImplementation(async () => { h.db.__patch(PENDING, { status: 'REFUND_FAILED' }); return waiting; });
    expect(await partial(50000)).toMatchObject({ status: 502, body: { code: 'REFUND_FAILED' } });
    expect(h.db.__get(BOOKING).status).toBe('REFUND_FAILED');
    expect(h.mail).not.toHaveBeenCalled();
  });

  it('예전 실패가 남은 예약도 이번 환불이 되면 환불됨으로 적는다', async () => {
    h.db.__patch(BOOKING, { status: 'REFUND_FAILED' });
    expect((await partial(50000)).status).toBe(200);
    expect(h.db.__get(BOOKING).status).toBe('REFUNDED');
  });

  it('"처리 중" 답이 늦게 와도 그 사이 끝난 환불을 처리 중으로 되돌리지 않는다', async () => {
    h.refund.mockImplementation(async () => { h.db.__patch(BOOKING, { status: 'PARTIALLY_REFUNDED', refundStatus: 'COMPLETED', lastRefundId: 'RF-1', lastRefundStatus: 'COMPLETED' }); return waiting; });
    expect((await partial(50000)).status).toBe(200);
    expect(h.db.__get(BOOKING).refundStatus).toBe('COMPLETED');
    expect(subject()).toContain('환불 완료');
  });

  it('PayPal 이 처리 중이면 "환불 진행 중", 끝났으면 "환불 완료" 메일', async () => {
    h.refund.mockResolvedValueOnce(waiting);
    await partial(50000);
    expect(subject()).toContain('환불 진행 중');
    h.db.__patch(PENDING, { status: 'CONFIRMED', manualRefundSent: null }); h.db.__patch(BOOKING, { status: 'CONFIRMED' });
    await partial(50000);
    expect(subject()).toContain('환불 완료');
    expect(mailText()).toContain('$34.97 (약 ₩50,000)'); // PayPal 에 청한 달러(100 × 50,000 ÷ 143,000)
  });

  it('결제 번호가 없는 예약의 배차 취소는 아직 송금 전이라 "환불 진행 중"', async () => {
    h.db.__patch(BOOKING, { captureID: null });
    expect((await dispatchCancel()).status).toBe(200);
    expect(h.refund).not.toHaveBeenCalled();
    expect(subject()).toContain('환불 진행 중');
  });

  it.each(['ko', 'en', 'ja', 'zh'])('진행 중 메일은 %s 에서도 끝났다고 하지 않는다', async (language) => {
    h.db.__patch(PENDING, { language });
    h.refund.mockResolvedValueOnce(waiting);
    await partial(50000);
    expect((h.mail.mock.calls as any[]).at(-1)[0].html).not.toMatch(/완료|has been processed|完了|已处理|已通过/);
  });
});

describe('막혔을 때 운영자가 다음 할 일을 안다', () => {
  it('답이 끊기면 손님께 메일이 안 갔다는 것까지 말한다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    const out = await dispatchCancel();
    expect(out).toMatchObject({ status: 504, body: { code: 'REFUND_RESULT_UNKNOWN' } });
    expect(out.body.error).toContain('배차 취소 환불');
    expect(out.body.error).toContain('직접 알려 주세요');
  });

  it('환불은 됐는데 적지 못하면 "실패"라고 하지 않고, 다시 눌러도 또 보내지 않는다', async () => {
    const run = h.db.runTransaction.bind(h.db);
    let count = 0;
    h.db.runTransaction = async (...args: any[]) => { if ((count += 1) === 2) throw new Error('down'); return run(...args); };
    expect(await partial(50000)).toMatchObject({ status: 502, body: { code: 'REFUND_RESULT_UNKNOWN' } });
    expect((await partial(50000)).body.code).toBe('REFUND_ALREADY_SENT');
    expect(h.refund).toHaveBeenCalledTimes(1);
  });

  it('이미 취소·환불된 예약이면 신청서 기록이 확정으로 남아 있어도 보내지 않는다', async () => {
    h.db.__patch(BOOKING, { status: 'CANCELED' });
    expect(await partial(50000)).toMatchObject({ status: 409, body: { code: 'INVALID_STATUS' } });
    expect(h.refund).not.toHaveBeenCalled();
  });

  it('PayPal 번호를 비우고 확인한 예약은 PayPal 에 보내지 않고 기록만 한다', async () => {
    h.db.__patch(PENDING, { paypalTransactionId: null });
    h.db.__set('bookings/CT-1', { status: 'CONFIRMED', amountKRW: 143000, amountUSD: '100.00', captureID: 'CT-1', currency: 'USD' });
    expect((await dispatchCancel()).body.data).toMatchObject({ refundSource: 'manual-pending' });
    expect(h.refund).not.toHaveBeenCalled();
    expect(subject()).toContain('환불 진행 중');
  });

  it('PayPal 번호 없는 예약을 두 사람이 함께 처리하면 하나만 적고, 손님 메일도 하나다', async () => {
    h.db.__patch(PENDING, { paypalTransactionId: null });
    h.db.__set('bookings/CT-1', { status: 'CONFIRMED', amountKRW: 143000, amountUSD: '100.00', captureID: 'CT-1', currency: 'USD' });
    const both = await Promise.all([partial(50000), dispatchCancel()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('배차 취소 뒤 직접 송금했으면 끝났다고 적는다: 돈은 안 보내고, 완료 메일 한 번, 두 번째는 막는다', async () => {
    h.db.__patch(PENDING, { paypalTransactionId: null });
    h.db.__set('bookings/CT-1', { status: 'CONFIRMED', amountKRW: 143000, amountUSD: '100.00', captureID: 'CT-1', currency: 'USD' });
    await dispatchCancel();
    expect((await partial(50000)).status).toBe(400); // 열어 둔 "환불하기"로는 끝난 것이 되지 않는다
    expect(h.db.__get('bookings/CT-1').refundSource).toBe('manual-pending');
    expect(await call({ action: 'mark-refunded', handRefundDone: true })).toMatchObject({ status: 200, body: { data: { status: 'CANCELED', refundedKRW: 143000, refundSource: 'manual' } } });
    expect(h.db.__get('bookings/CT-1')).toMatchObject({ status: 'CANCELED', refundSource: 'manual', refundedKRW: 143000 });
    expect(subject()).toContain('환불 완료');
    expect((await call({ action: 'mark-refunded', handRefundDone: true })).status).toBe(409);
    expect(h.refund).not.toHaveBeenCalled();
    expect(h.mail).toHaveBeenCalledTimes(2);
  });

  it('운영자 환불이 거절돼도, 그 사이 손님이 취소를 누른 기록은 남고 운영자가 안다', async () => {
    h.refund.mockImplementationOnce(async () => { h.db.__patch(BOOKING, { cancelAskedMs: 1 }); return { ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'no', status: 502, outcomeUnknown: false }; });
    expect((await partial(50000)).body.error).toContain('손님이 취소를 눌러 둔 예약');
    expect(h.db.__get(BOOKING).cancelAskedMs).toBe(1);
  });

  it('보낸 환불의 결과를 모르는 동안 예약에도 표시가 남고, 안 나간 것이 분명하면 지운다', async () => {
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'no', status: 502, outcomeUnknown: false });
    await partial(50000);
    expect(h.db.__get(BOOKING).manualRefundSent).toBeUndefined();
    h.refund.mockResolvedValueOnce({ ok: false, code: 'PAYPAL_TIMEOUT', error: 'timeout', status: 504, outcomeUnknown: true });
    const out = await partial(50000);
    expect(h.db.__get(BOOKING).manualRefundSent).toBe('환불 50,000원');
    expect(out.body.error).toContain('PayPal에서 따로 환불하지 마세요');
  });

  it('화면을 연 사이 입금이 확인된 예약은 "결제 안 된 예약"으로 취소하지 않는다', async () => {
    expect(await call({ action: 'mark-canceled' })).toMatchObject({ status: 409, body: { code: 'INVALID_STATUS' } });
    expect(h.db.__get(PENDING).status).toBe('CONFIRMED');
    expect(h.mail).not.toHaveBeenCalled();
    h.db.__patch(PENDING, { status: 'AWAITING_VERIFICATION' });
    expect((await call({ action: 'mark-canceled' })).status).toBe(200);
  });
});

describe('손님 메일은 확인된 주소로만', () => {
  it.each([['일부 환불', () => partial(50000)], ['배차 취소', dispatchCancel]])('%s: 회원 예약은 신청서에 적힌 주소가 아니라 회원의 확인된 주소로 보낸다', async (_name, act) => {
    h.db.__patch(PENDING, { userId: 'u1' }); // 회원 번호는 신청서 쪽에만 있다
    member.emailVerified = true;
    await act();
    expect((h.mail.mock.calls as any[]).map(([m]) => m.to)).toEqual(['member@x.invalid']);
    expect(JSON.stringify(h.notify.mock.calls)).not.toContain('member@x.invalid'); // 신청서에 없던 주소는 알림에 적지 않는다
  });

  it.each([['일부 환불', () => partial(50000)], ['배차 취소', dispatchCancel]])('%s: 확인된 주소가 없으면 안 보내고 운영자 알림에 적는다', async (_name, act) => {
    h.db.__patch(PENDING, { userId: 'u1' });
    member.emailVerified = false;
    await act();
    expect(h.mail).not.toHaveBeenCalled();
    expect((h.notify.mock.calls as any[]).map(([, text]) => text).join('\n')).toContain('확인된 주소가 없어 안 보냈어요');
  });
});
