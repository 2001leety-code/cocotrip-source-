/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore/PayPal 대역 스캐폴딩. */
/**
 * 끊긴 결제를 사이트가 스스로 끝낸다 (payment-settle-sweep, 2026-12-25).
 * 진짜 capturePaypalOrder · 좌석 · 스윕 · 후속처리 스윕을 이어 돌리고, 가짜 PayPal 은 실제처럼 기억한다(같은 키의 청구는 한 번, 답이 끊겨도 돈은 나갔을 수 있다).
 * 잠그는 것: 스윕은 청구·환불을 보내지 않음 · 돈을 받았으면 예약은 한 번 저장 · 좌석은 한 번만 셈 · 안 낸 주문은 승인이 끝난 뒤에만 닫음 ·
 *   끝난 일은 알리지 않음 · 못 끝낸 일은 꼭 한 번 알림.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const h = vi.hoisted(() => ({
  db: null as any,
  alert: vi.fn<(alert: any) => Promise<any>>(async () => ({ ok: true, alerted: true })),
  processor: vi.fn<(args: any) => Promise<any>>(async () => ({ ok: true, outcome: 'completed' })),
  refund: vi.fn(async () => ({ ok: true, final: true })),
  promo: vi.fn<(args: any) => Promise<any>>(async () => ({ ok: true })),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue, FieldPath: { documentId: () => '__name__' } }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => { throw new Error('no'); } }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async (req: any) => (req.bad ? { ok: false, status: 401, error: 'no' } : { ok: true, source: 'test' }) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: h.alert }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: h.alert }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: h.refund }));
vi.mock('../../api/_shared/global-promo.js', () => ({ incrementGlobalPromoUsage: h.promo, KNOWN_GLOBAL_PROMO_CODES: ['EARLY50'] }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: h.processor, PENDING_PROCESSOR_RETRIES_COLLECTION: 'pending_processor_retries', recordReplayOutcome: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'admin@example.invalid' }) }));

const { default: capture } = await import('../../api/capturePaypalOrder.js') as any;
const { default: captureCart } = await import('../../api/captureCartOrder.js') as any;
const { default: sweep, settlePayment } = await import('../../api/_crons/payment-settle-sweep.js') as any;
const { default: replay } = await import('../../api/admin-replay-booking-notifications.js') as any;
const { reportHeldOrphans } = await import('../../api/_crons/processor-retry-sweep.js') as any;
const { acquireSlotLock, confirmSlotLock, releaseConfirmedSlot } = await import('../../api/_shared/slot-capacity.js') as any;
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn() })); // 화면 글만 본다 — Firebase 를 켜지 않는다
const { recoveryHeadline, classifyCaptureResponse, nextPointer } = await import('../../src/lib/paymentRecovery') as any;
const { lockPaymentStatus, paymentState, closedAsOf, resolveAbsentAttempt, answerFromBooking, newCheckoutCapability, checkoutCookie, notePaidEvidence } = await import('../../api/_shared/payment-fulfillment-recovery.js') as any;
const { settleWillFollow, isStuckPayment } = await import('../../api/_shared/payment-settle.js') as any;

const ID = 'ORDER-SETTLE-1';
const CART = 'ORDER-SETTLE-CART';
const LOCK = `used_paypal_orders/${ID}`;
const SEATS = 'tour_availability/night-tour/dates/2099-12-31';
const START = Date.parse('2026-12-25T03:00:00Z');
const MINUTE = 60_000;
const cap = newCheckoutCapability();
const cartCap = newCheckoutCapability();
const cookie = checkoutCookie('single', ID, cap.secret).split(';')[0];

type Reply = 'ok' | 'timeout-after' | 'timeout-before' | '503-after' | '503-before' | 'declined';
const paypal = {
  status: 'APPROVED', captureStatus: 'COMPLETED', amount: '100.00', posts: [] as string[], replies: [] as Reply[], down: false, gone: false, tokenDown: false, processorDown: false,
  reset() { this.status = 'APPROVED'; this.captureStatus = 'COMPLETED'; this.amount = '100.00'; this.posts = []; this.replies = []; this.down = false; this.gone = false; this.tokenDown = false; this.processorDown = false; },
};
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });
const order = (id: string) => ({
  id, status: paypal.status, payer: { email_address: 'Payer@example.invalid', name: { given_name: 'Pay', surname: 'Er' } },
  purchase_units: [paypal.status === 'COMPLETED' ? { payments: { captures: [{ id: `CAP-${id}`, status: paypal.captureStatus, amount: { currency_code: 'USD', value: paypal.amount } }] } } : {}],
});
async function fakeFetch(url: any, init: any = {}) {
  const path = String(url).replace('https://api-m.paypal.com', '');
  if (path === '/v1/oauth2/token') { if (paypal.tokenDown) throw timeout(); return json(200, { access_token: 't' }); }
  const post = path.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
  if (post) {
    paypal.posts.push(init.headers['PayPal-Request-Id']);
    const reply = paypal.replies.shift() || 'ok';
    if (reply === 'timeout-before') throw timeout();
    if (reply === '503-before') return json(503, {});
    if (reply === 'declined') return json(422, { details: [{ issue: 'INSTRUMENT_DECLINED' }] });
    paypal.status = 'COMPLETED';
    if (reply === 'timeout-after') throw timeout();
    if (reply === '503-after') return json(503, {});
    return json(201, order(post[1]));
  }
  const get = path.match(/^\/v2\/checkout\/orders\/([^/]+)$/);
  if (path.endsWith('/api/booking-processor')) { if (paypal.processorDown) throw timeout(); return json(200, { ok: true, data: { outcome: 'completed' } }); }
  if (path.startsWith('/v2/payments/captures/')) { if (paypal.down) throw timeout(); return json(200, { id: path.split('/').pop(), status: paypal.captureStatus }); }
  if (!get) throw new Error(`OFFLINE: unexpected ${path}`);
  if (paypal.down) throw timeout();
  return paypal.gone ? json(404, { name: 'RESOURCE_NOT_FOUND' }) : json(200, order(get[1]));
}

const get = (path: string) => h.db.__get(path);
const at = (minutes: number) => vi.setSystemTime(START + minutes * MINUTE);
const alertKeys = () => h.alert.mock.calls.map(([a]: any) => (typeof a === 'string' ? a : a.key));
const seats = () => (get(SEATS)?.slot_bookings || {}).s1 || 0;

/** 함수가 죽는 것 흉내: 조건에 맞는 저장이 끝난 직후부터 그 요청은 영영 멈춘다. */
let dieAfter: null | (() => boolean) = null;
/** 저장은 됐는데 답이 끊겨 저장소가 같은 일을 다시 돌리는 것 흉내: 조건에 맞는 저장이 끝나면 한 번 더 돌린다. */
let rerunAfter: null | (() => boolean) = null;
function mortal(db: any) {
  const run = db.runTransaction.bind(db);
  db.runTransaction = async (...args: any[]) => {
    const out = await run(...args);
    if (dieAfter && dieAfter()) { dieAfter = null; return new Promise(() => {}); }
    if (rerunAfter && rerunAfter()) { rerunAfter = null; return run(...args); }
    return out;
  };
  return db;
}
async function pay({ body = {}, dies = null as null | (() => boolean), handler = capture, id = ID, headers = { cookie } as any } = {}) {
  dieAfter = dies;
  const out = { status: 0, body: null as any };
  const done = handler({ method: 'POST', headers, body: { orderID: id, termsAgreed: true, language: 'en', customerPhone: '+1 555', memo: 'window seat', ...body } },
    { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
  await Promise.race([done, new Promise((resolve) => setTimeout(resolve, dies ? 150 : 4000))]);
  if (dies) expect(dieAfter, '죽는 자리를 지나지 않았다').toBeNull();
  dieAfter = null;
  return out;
}
/** 정산과 복구 화면의 "이 예약 받기". */
async function accept(id = ID) {
  const out = { status: 0, body: null as any };
  await replay({ method: 'POST', headers: {}, body: { bookingId: id } }, { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
  return out;
}
async function runSweep(minutes: number, req: any = {}) {
  at(minutes);
  const out = { status: 0, body: null as any };
  const res = { status: (s: number) => { out.status = s; return res; }, json: (b: any) => { out.body = b; return res; } } as any;
  await sweep(req, res);
  return out.body.outcomes;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.alert.mockResolvedValue({ ok: true, alerted: true }); h.processor.mockResolvedValue({ ok: true, outcome: 'completed' }); h.promo.mockResolvedValue({ ok: true });
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('PAYPAL_CLIENT_ID', 'x'); vi.stubEnv('PAYPAL_CLIENT_SECRET', 'y'); vi.stubEnv('FEATURE_CART', 'true');
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  paypal.reset();
  dieAfter = null; rerunAfter = null;
  const slotBooking = { tourId: 'night-tour', tourSlotId: 's1', bookingDate: '2099-12-31', slotCapacity: 10, passengers: 2 };
  const line = (lineId: string) => ({ lineId, productType: 'shared_night_tour', amountKRW: 71500, booking: { ...slotBooking, dateStart: '2099-12-31' } });
  h.db = mortal(createFakeFirestore({
    [`paypal_order_snapshots/${ID}`]: {
      productType: 'shared_night_tour', expectedUSD: '100.00', expectedKRW: 143000, expectedCurrency: 'USD', usdRate: 1430, passengers: 2,
      dateStart: '2099-12-31', recoveryDigest: cap.digest, appliedDiscount: null, slotBooking,
    },
    [`cart_orders/${CART}`]: { lines: [line('L1'), line('L2')], totalKRW: 143000, usdAmount: '100.00', usdRate: 1430 },
    'ops_heartbeats/payment-settle-sweep': { atMs: START }, // 스윕이 돌고 있다
    'tours/night-tour': { slots: [{ id: 's1', capacity: 10, is_active: true }] },
  }));
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('평소 결제', () => {
  it('한 번에 끝나면 스윕이 볼 것이 없다', async () => {
    expect((await pay()).status).toBe(200);
    expect(get(LOCK)).toMatchObject({ finalized: true, settleOpen: false });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
    expect(seats()).toBe(2);
    expect(await runSweep(10)).toEqual({});
    expect(h.alert).not.toHaveBeenCalled();
  });
  it('카드가 거절되면 바로 닫히고 스윕도 알림도 없다', async () => {
    paypal.replies = ['declined'];
    expect((await pay()).status).toBe(409);
    expect(get(LOCK).settleOpen).toBeUndefined();
    expect(await runSweep(10)).toEqual({});
    expect(h.alert).not.toHaveBeenCalled();
  });
});

describe('결제 답이 끊겼을 때', () => {
  it.each<Reply>(['timeout-after', '503-after'])('돈은 나갔는데 답이 끊김(%s) → 손님이 안 돌아와도 예약·자리·후속 메일이 끝나고 알림은 없다', async (reply) => {
    paypal.replies = [reply];
    expect((await pay()).status).toBe(202);
    expect(get(LOCK)).toMatchObject({ captureState: 'unknown', settleOpen: true });
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(2)).toEqual({ 'too-early': 1 });
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(get(LOCK)).toMatchObject({ finalized: true });
    // 결제 때 적은 입력 그대로 저장된다.
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED', captureID: `CAP-${ID}`, customerPhone: '+1 555', memo: 'window seat', paxCount: 2, paymentVerified: true });
    expect(seats()).toBe(2);
    // 메일·바우처는 열린 재시도 기록을 5분마다 도는 스윕이 보낸다.
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'pending' });
    expect(h.processor).not.toHaveBeenCalled();
    expect(paypal.posts).toEqual([`${ID}-cap`]);
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(10)).toEqual({});
  });

  it.each<Reply>(['timeout-before', '503-before'])('돈이 안 나가고 끊김(%s) → 승인이 끝날 때까지 지켜보다 알림 없이 닫는다', async (reply) => {
    paypal.replies = [reply];
    expect((await pay()).status).toBe(202);
    expect(await runSweep(5)).toEqual({ 'not-charged-yet': 1 });
    expect(await runSweep(10)).toEqual({}); // 30분 뒤에 다시
    for (const m of [40, 75, 110, 145, 180]) expect(await runSweep(m)).toEqual({ 'not-charged-yet': 1 });
    expect(get(LOCK)).toMatchObject({ captureState: 'unknown' });
    expect(await runSweep(215)).toEqual({ 'not-charged': 1 });
    expect(get(LOCK)).toMatchObject({ captureState: 'not_captured', reason: 'approval-lapsed-never-charged' });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    expect(paypal.posts).toHaveLength(1);
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(300)).toEqual({});
  });

  it('승인이 끝난 주문을 PayPal 이 지워도(404) 전에 "안 냈다"를 봤으면 닫는다', async () => {
    paypal.replies = ['timeout-before'];
    await pay();
    await runSweep(5); await runSweep(40); await runSweep(180);
    paypal.gone = true;
    expect(await runSweep(215)).toEqual({ 'not-charged': 1 });
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('404 만 봤으면(안 냈다는 답을 본 적 없음) 닫지 않고 알린다', async () => {
    paypal.replies = ['timeout-before'];
    await pay();
    paypal.gone = true;
    await runSweep(5);
    expect(await runSweep(21)).toEqual({ alerted: 1 });
    expect(await runSweep(240)).toEqual({ waiting: 1 });
    expect(get(LOCK)).toMatchObject({ captureState: 'unknown', settleOpen: true });
    expect(alertKeys()).toEqual([`payment-settle-stuck-paymentUnknown-${ID}`]);
  });

  it('지켜보던 중에 돈이 들어오면 예약을 저장한다', async () => {
    paypal.replies = ['timeout-before'];
    await pay();
    await runSweep(5);
    paypal.status = 'COMPLETED';
    expect(await runSweep(40)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('PayPal 이 20분 넘게 답이 없으면 꼭 한 번 알리고, 그 뒤에도 다시 해 봐서 끝낸다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    paypal.down = true;
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(await runSweep(15)).toEqual({ waiting: 1 });
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    expect(await runSweep(25)).toEqual({});
    expect(await runSweep(81)).toEqual({ waiting: 1 });
    expect(alertKeys()).toEqual([`payment-settle-stuck-paymentUnknown-${ID}`]);
    expect(h.alert.mock.calls[0][0].message).toContain('결제가 됐는지 아직 몰라요');
    paypal.down = false;
    expect(await runSweep(142)).toEqual({ confirmed: 1 });
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it('PayPal 로그인(토큰)이 안 돼도 알림은 20분 뒤 한 번뿐이다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    paypal.tokenDown = true;
    await runSweep(5); await runSweep(10); await runSweep(20);
    expect(alertKeys()).toEqual([`payment-settle-stuck-paymentUnknown-${ID}`]);
  });

  it('안 냈다고 본 뒤 PayPal 이 한 번 안 보여도 바로 알리지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await pay();
    await runSweep(5);
    paypal.down = true;
    expect(await runSweep(40)).toEqual({ waiting: 1 });
    paypal.down = false;
    expect(await runSweep(45)).toEqual({ 'not-charged-yet': 1 });
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('알림이 못 가면 다음 실행에서 다시 알린다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    paypal.down = true;
    await runSweep(5);
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(20)).toEqual({ 'alert-not-sent': 1 });
    expect(await runSweep(25)).toEqual({ alerted: 1 });
  });
});

describe('함수가 중간에 죽었을 때', () => {
  const lock = () => get(LOCK) || {};
  it.each<[string, () => boolean]>([
    ['청구를 보내기 직전', () => lock().captureState === 'posted'],
    ['예약을 저장한 직후', () => lock().bookingDurable === true],
    ['자리를 확정하기 직전', () => lock().stages?.slot?.state === 'started'],
    ['자리를 확정한 직후(기록 전)', () => seats() === 2],
    ['확인 메일을 연 직후', () => get(`pending_processor_retries/${ID}`)?.status === 'pending'],
  ])('%s → 스윕이 이어서 끝낸다. 예약 하나, 자리 2개, 청구 한 번', async (name, dies) => {
    await pay({ dies });
    if (name === '청구를 보내기 직전') paypal.status = 'COMPLETED'; // 청구는 갔다
    await reportHeldOrphans(h.db, Date.now() + 10 * MINUTE);
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
    expect(seats()).toBe(2);
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'pending' });
    expect(paypal.posts.length).toBeLessThanOrEqual(1);
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('자리를 확정하기 전에 죽고 손님이 그 예약을 취소했으면, 스윕은 자리를 잡지 않는다', async () => {
    await pay({ dies: () => get(LOCK)?.stages?.slot?.state === 'started' });
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED' });
    expect(await runSweep(5)).toEqual({ booking_stopped: 1 });
    expect(seats()).toBe(0);
  });

  it('자리가 다 찼다는 답을 알리기 전에 죽어도 다음 실행에서 알린다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 } });
    h.alert.mockImplementationOnce(() => new Promise(() => {})); // 알림을 보내다 함수가 죽는다
    dieAfter = null;
    void capture({ method: 'POST', headers: { cookie }, body: { orderID: ID, termsAgreed: true } }, { writeHead() {}, end() {} });
    await new Promise((resolve) => setTimeout(resolve, 150));
    h.alert.mockClear();
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
    expect(seats()).toBe(9);
  });

  it('예약 저장이 계속 안 되면 20분 뒤 "예약이 저장되지 않았어요"를 한 번 알리고, 되면 저장한다', async () => {
    const run = h.db.runTransaction;
    let broken = true;
    h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
      set: (ref: any, value: any, opts: any) => { if (broken && ref.path.startsWith('bookings/')) throw new Error('down'); return tx.set(ref, value, opts); } }), ...rest);
    expect((await pay()).status).toBe(202);
    expect(h.alert).not.toHaveBeenCalled();
    await runSweep(5);
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    expect(h.alert.mock.calls[0][0].message).toContain('돈은 받았는데 예약이 저장되지 않았어요');
    broken = false;
    expect(await runSweep(81)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
  }, 20_000);

  it('그 사이 손님이 화면에서 끝냈으면 스윕은 하루 동안 두 번 결제했는지만 본다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    at(4);
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(2);
    expect(await runSweep(24 * 60 + 10)).toEqual({ confirmed: 1 });
    expect(await runSweep(24 * 60 + 80)).toEqual({});
    expect(h.alert).not.toHaveBeenCalled();
  });
});

/** 돈은 확인했는데 예약 저장이 안 되는 상태를 만든다. 되돌리는 함수를 준다. */
function breakBookingWrites() {
  const run = h.db.runTransaction;
  h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
    set: (ref: any, value: any, opts: any) => { if (ref.path.startsWith('bookings/')) throw new Error('down'); return tx.set(ref, value, opts); } }), ...rest);
  return () => { h.db.runTransaction = run; };
}

describe('Astra 첫 검사에서 나온 것', () => {
  it('"안 냈다"를 본 뒤 결제 완료 소식이 왔으면, 3시간 15분이 지나도 닫지 않고 돈이 보이면 예약을 저장한다', async () => {
    paypal.replies = ['timeout-before'];
    await pay();
    for (const m of [5, 40, 75, 110, 145]) await runSweep(m);
    at(166);
    expect(await notePaidEvidence({ db: h.db, orderID: ID, captureID: 'CAP-W', environment: 'live' })).toBe(true);
    paypal.gone = true;
    await runSweep(196);
    expect(get(LOCK)).toMatchObject({ captureState: 'unknown', settleOpen: true });
    await runSweep(217);
    expect(alertKeys()).toEqual([`payment-settle-stuck-bookingNotSaved-${ID}`]); // 돈은 받았는데 예약이 없다
    paypal.gone = false; paypal.status = 'COMPLETED';
    expect(await runSweep(280)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED' });
  });

  it('예약을 저장하기 전에 운영자가 PayPal 에서 전액 환불했으면, 예약도 자리도 메일도 알림도 없이 닫는다', async () => {
    const mend = breakBookingWrites();
    expect((await pay()).status).toBe(202);
    mend();
    paypal.captureStatus = 'REFUNDED';
    expect(await runSweep(10)).toEqual({ refunded_before_booking: 1 });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    expect(seats()).toBe(0);
    expect(h.alert).not.toHaveBeenCalled();
    const again = await pay({ body: { reconcile: true } });
    expect(again).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED', closed: true } }); // 손님 화면이 풀려 다시 결제할 수 있다
    expect(JSON.stringify(again.body)).not.toMatch(/refund/i); // 같은 브라우저의 다음 사람일 수 있어 환불 얘기는 하지 않는다
    expect(get(LOCK).finalResponse.body).toMatchObject({ closedAs: 'refunded', paymentStatus: 'REFUNDED' });
  }, 10_000);

  it('일부만 환불됐거나 거절로 바뀐 결제는 예약하지 않고 결제 검토로 넘긴다', async () => {
    const mend = breakBookingWrites();
    await pay();
    mend();
    paypal.captureStatus = 'PARTIALLY_REFUNDED';
    expect(await runSweep(10)).toEqual({ 'handed-over': 1 });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    expect(alertKeys()).toEqual([`single-capture-mismatch-${ID}`]);
  }, 10_000);

  it('확인한 지 오래된 결제는 PayPal 이 안 보이는 동안 예약하지 않는다', async () => {
    const mend = breakBookingWrites();
    await pay();
    mend();
    paypal.down = true;
    expect(await runSweep(25)).toEqual({ alerted: 1 });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    paypal.down = false;
    expect(await runSweep(90)).toEqual({ confirmed: 1 });
  }, 10_000);

  it('늦게 끝난 결제가 지금 결제 중인 다른 손님의 자리를 가져가지 않는다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    const until = (m: number) => new Date(START + m * MINUTE).toISOString();
    const other = { count: 2, expiresAt: until(12) };
    h.db.__set(SEATS, { slot_bookings: { s1: 7 }, slot_pending: { s1: { 'PRELOCK-A': { count: 2, expiresAt: until(3) }, 'PRELOCK-B': other } } });
    paypal.replies = ['timeout-after'];
    await pay();
    // 남은 3자리 가운데 2자리를 B 가 지금 결제하는 중 — 빼앗지 않고 기다린다. 그동안 손님 화면은 "확정"이 아니다.
    expect(await runSweep(5)).toEqual({ 'seat-wait': 1 });
    expect(seats()).toBe(7);
    expect(get(SEATS).slot_pending.s1['PRELOCK-B']).toEqual(other);
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED', checksPending: true });
    expect(h.alert).not.toHaveBeenCalled();
    // B 가 안 내고 12분에 풀렸다 → A 가 자리를 받는다.
    expect(await runSweep(15)).toEqual({ confirmed: 1 });
    expect(h.alert).not.toHaveBeenCalled();
    expect(seats()).toBe(9);
    expect(get(`bookings/${ID}`)).toMatchObject({ checksPending: false });
    // B 가 그 뒤에 정말 결제하면 11명째 — 조용히 넘기지 않고 운영자에게 알릴 수 있게 거절한다.
    await expect(confirmSlotLock({ adminDb: h.db, tourId: 'night-tour', date: '2099-12-31', slotId: 's1', pax: 2, capacity: 10, orderId: 'B', lineKey: 'single', lockKey: 'PRELOCK-B' }))
      .rejects.toMatchObject({ code: 'SLOT_FULL_AT_CAPTURE' });
    expect(seats()).toBe(9);
  });

  it('제때 끝난 결제는 자기가 잡아 둔 자리만 확정하고 남의 것은 그대로 둔다', async () => {
    const until = new Date(START + 10 * MINUTE).toISOString();
    h.db.__set(SEATS, { slot_bookings: { s1: 6 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: until }, 'PRELOCK-A': { count: 2, expiresAt: until } } } });
    await confirmSlotLock({ adminDb: h.db, tourId: 'night-tour', date: '2099-12-31', slotId: 's1', pax: 2, capacity: 10, orderId: ID, lineKey: 'single', lockKey: 'PRELOCK-A' });
    expect(seats()).toBe(8);
    expect(get(SEATS).slot_pending.s1['PRELOCK-B'].count).toBe(2);
    expect(get(SEATS).slot_pending.s1['PRELOCK-A'].count).toBe(0);
  });

  it('메일까지 끝난 뒤 취소된 예약은 "예약 확정"이라고 답하지 않는다. 환불을 이미 아는 예약이면 알리지도 않는다', async () => {
    await pay({ dies: () => get(`pending_processor_retries/${ID}`)?.status === 'pending' });
    h.db.__patch(`pending_processor_retries/${ID}`, { status: 'done' });
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundID: 'RF-1' });
    at(4);
    const out = await pay({ body: { reconcile: true } });
    expect(out).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED', closed: true } });
    expect(get(LOCK).finalResponse.body).toMatchObject({ closedAs: 'refunding', paymentStatus: 'CAPTURED' }); // 낸 돈을 "안 냈다"고 하지 않는다
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('할인 코드가 다 쓰인 주문을 운영자가 환불하면, 손님에게 "저장하는 중"이라고 하지 않고 끝났다고 한다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    paypal.replies = ['timeout-after'];
    await pay();
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(5)).toEqual({ waiting: 1 }); // 알림이 못 갔다 → 다시
    expect(await runSweep(10)).toEqual({ 'handed-over': 1 });
    expect(h.alert.mock.calls.map(([a]: any) => a.message.includes('환불'))).toEqual([true, true]); // 같은 할 일을 다시 알린다
    expect((await pay({ body: { reconcile: true } })).status).toBe(202);
    expect(h.alert).toHaveBeenCalledTimes(2);
    h.db.__patch(`bookings/${ID}`, { status: 'REFUNDED', fullRefundProof: { captureID: `CAP-${ID}`, currency: 'USD', amountMinor: 10000, refundIDs: ['RF-1'], environment: 'live' } });
    at(20);
    for (let i = 0; i < 2; i += 1) {
      expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 409, body: { code: 'PROMO_LIMIT_EXCEEDED', finalized: true, closed: true } });
    }
    expect(h.refund).not.toHaveBeenCalled();
  });

  it('할인 코드로 멈춘 주문이 취소됐는데 환불이 끝난 증거가 없으면 "환불됐다"고 하지 않는다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    paypal.replies = ['timeout-after'];
    await pay();
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    await runSweep(5);
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN' } }); // 취소하는 중에는 "예약을 저장하는 중"이라고 하지 않는다
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundSource: 'manual-pending' });
    const out = await pay({ body: { reconcile: true } });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'ORDER_CLOSED', closed: true });
    expect(get(LOCK).finalResponse.body).toMatchObject({ closedAs: 'cancelled', paymentStatus: 'CAPTURED' });
  });

  it('결제를 확인한 지 1분 만에 환불됐거나 PayPal 이 안 보이면, 손님이 바로 다시 확인해도 확정하지 않는다', async () => {
    const mend = breakBookingWrites();
    await pay();
    mend();
    at(1);
    paypal.down = true;
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURED' } });
    expect(get(LOCK).captureState).toBe('captured');
    paypal.down = false; paypal.captureStatus = 'REFUNDED';
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED' } });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    expect(h.processor).not.toHaveBeenCalled();
  }, 10_000);

  it('예약은 저장됐고 확정 전에 끊긴 사이 돈이 환불됐으면, 웹훅이 예약을 멈출 때까지 확정하지 않고 기다렸다가 닫는다', async () => {
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    paypal.captureStatus = 'REFUNDED';
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(get(`pending_processor_retries/${ID}`).status).toBe('held');
    h.db.__patch(`bookings/${ID}`, { status: 'REFUNDED', lastRefundId: 'RF-1' }); // 웹훅
    expect(await runSweep(10)).toEqual({ booking_stopped: 1 });
    expect(get(`pending_processor_retries/${ID}`).status).toBe('permanent-failure');
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('끝난 결제를 다시 확인하면 지금 예약을 보고 답한다: 취소됐으면 "확정"이 아니고, 못 읽으면 확인 중이다', async () => {
    expect((await pay()).status).toBe(200);
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundID: 'RF-1' });
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED', closed: true } });
    const collection = h.db.collection.bind(h.db);
    h.db.collection = (name: string) => (name === 'bookings' ? { doc: () => ({ get: async () => { throw new Error('down'); } }) } : collection(name));
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 202, body: { code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED' } });
    h.db.collection = collection;
  });

  it('늦게 끝난 결제 때문에 자리가 모자라면, 나중에 낸 손님에게 "확정"이라고 하지 않고 메일도 멈춘다. 운영자가 받으면 확정이 된다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    const out = await pay();
    expect(out).toMatchObject({ status: 202, body: { code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED', reviewReason: 'seat_full', bookingStatus: 'PAYMENT_REVIEW' } });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED', seatUnconfirmed: true });
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'held', heldReason: 'seat_full' });
    expect(h.processor).not.toHaveBeenCalled();
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
    expect(seats()).toBe(9);
    at(120);
    expect(await reportHeldOrphans(h.db, Date.now())).toEqual([]); // 이미 알린 일을 또 알리지 않는다
    expect((await pay({ body: { reconcile: true } })).status).toBe(202);
    // 받기를 눌렀는데 그 함수가 메일을 보내기 전에 끊겨도: 손님은 "확정", 메일은 5분 스윕이, 자리 수는 실제 인원대로.
    paypal.processorDown = true;
    expect((await accept()).status).toBe(500);
    expect(get(`bookings/${ID}`).seatUnconfirmed).toBe(false);
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'pending', heldReason: null });
    expect(seats()).toBe(11);
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 200, body: { ok: true, finalized: true, data: { orderID: ID } } });
    paypal.processorDown = false;
    expect((await accept()).status).toBe(200);
    expect(seats()).toBe(11); // 두 번 눌러도 한 번만 센다
    expect(await runSweep(130)).toEqual({ closed: 1 });
    expect(alertKeys()).toHaveLength(1);
  });

  it.each([['텔레그램 실패', { ok: false, alerted: true }], ['5분 묶음', { ok: true, alerted: false }]])('자리가 없다는 알림이 안 갔으면(%s) 스윕이 갈 때까지 알린다', async (_name, sent) => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    h.alert.mockResolvedValue(sent);
    expect((await pay()).status).toBe(202);
    expect(await runSweep(6)).toEqual({ 'alert-not-sent': 1 });
    expect(isStuckPayment(get(LOCK), START + 30 * MINUTE)).toBe(true); // 스윕이 멈춰도 아침 요약에 남는다
    h.alert.mockResolvedValue({ ok: true, alerted: true });
    expect(await runSweep(11)).toEqual({ alerted: 1 });
    expect(await runSweep(16)).toEqual({});
    expect(isStuckPayment(get(LOCK), START + 60 * MINUTE)).toBe(false);
  });

  it('자리가 없어 멈춘 예약을 손님이 취소했으면 받을 수 없고, 멈춘 목록에서도 빠진다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay();
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundID: 'RF-1' });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'BOOKING_STOPPED' } });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CANCELED', seatUnconfirmed: true });
    expect(seats()).toBe(9);
    await reportHeldOrphans(h.db, Date.now());
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'done', outcome: 'booking_stopped' });
  });

  it('손님 취소가 진행 중이면 확정하지도 메일을 열지도 않고 기다린다. 취소가 거절돼 예약이 돌아오면 그때 끝낸다', async () => {
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    h.db.__patch(`bookings/${ID}`, { status: 'REFUND_UNKNOWN', refundOpen: true });
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(get(`pending_processor_retries/${ID}`).status).toBe('held');
    h.db.__patch(`bookings/${ID}`, { status: 'CONFIRMED', refundOpen: false });
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(2);
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
    // 취소가 아직 끝나지 않았다(거절되면 예약이 살아난다) → "취소됐다"고도 "확정"이라고도 하지 않는다.
    const cancelling = await pay({ body: { reconcile: true } });
    expect(cancelling).toMatchObject({ status: 202, body: { code: 'PAYMENT_RECOVERY_PENDING', finalized: false, paymentStatus: 'CAPTURE_UNKNOWN' } });
    expect(cancelling.body.error).not.toContain('Payment was received'); // 취소하는 중인 손님에게 "받았고 예약을 저장하는 중"이라고 하지 않는다
    expect(cancelling.body.reviewReason).toBeUndefined(); // 같은 브라우저를 쓰는 다른 사람일 수 있다 — 취소 중이라는 것도 결제한 사람의 일이다
    h.db.__patch(`bookings/${ID}`, { status: 'CONFIRMED' });
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
  });

  it('장바구니: 한 줄만 자리가 없으면 전체를 "확정"이라고 하지 않는다. 운영자가 받으면 확정, 모두 환불되면 닫힌다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 7 }, slot_pending: {} });
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    const cart = (body = {}) => pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] }, body });
    expect(await cart()).toMatchObject({ status: 202, body: { reviewReason: 'seat_full' } });
    expect(get(`bookings/${CART}__L1`).seatUnconfirmed).not.toBe(true);
    expect(get(`bookings/${CART}__L2`)).toMatchObject({ status: 'CONFIRMED', seatUnconfirmed: true });
    expect(h.processor).toHaveBeenCalledTimes(1); // 자리가 있는 줄의 메일만
    expect((await cart({ reconcile: true })).status).toBe(202);
    expect((await accept(`${CART}__L2`)).status).toBe(200);
    expect(seats()).toBe(11);
    expect(await cart({ reconcile: true })).toMatchObject({ status: 200, body: { ok: true, finalized: true } });
    for (const line of ['L1', 'L2']) h.db.__patch(`bookings/${CART}__${line}`, { status: 'CANCELED', refundID: `RF-${line}` });
    expect(await cart({ reconcile: true })).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED' } });
  });

  it.each([['모두', ['L1', 'L2'], 'REFUNDED', { booking_stopped: 1 }], ['한 줄만', ['L1'], 'PARTIALLY_REFUNDED', { confirmed: 1 }]])('장바구니: 끝내기 전에 %s 환불됐으면 스윕이 언제까지나 기다리지 않는다', async (_name, lines, status, outcome) => {
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    await pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] }, dies: () => !!get(`bookings/${CART}__L1`) });
    for (const line of lines) h.db.__patch(`bookings/${CART}__${line}`, { status: 'CANCELED', refundID: `RF-${line}` });
    paypal.captureStatus = status;
    expect(await runSweep(5)).toEqual(outcome);
  });

  it('자리 표시가 없는 옛 주문을 손님이 이어서 끝내도 남이 잡아 둔 자리는 건드리지 않는다', async () => {
    const other = { count: 2, expiresAt: new Date(START + 30 * MINUTE).toISOString() };
    h.db.__set(SEATS, { slot_bookings: { s1: 4 }, slot_pending: { s1: { 'PRELOCK-B': other } } });
    paypal.replies = ['timeout-after'];
    await pay();
    at(4);
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    expect(seats()).toBe(6);
    expect(get(SEATS).slot_pending.s1['PRELOCK-B']).toEqual(other);
  });

  it('스윕이 멈춰 있으면 미루지 않고 바로 알린다', async () => {
    h.db.__set('ops_heartbeats/payment-settle-sweep', { atMs: START - 60 * MINUTE });
    paypal.replies = ['timeout-after'];
    await pay();
    expect(alertKeys()).toEqual([`single-capture-unknown-${ID}`]);
  });
});

describe('돈의 규칙', () => {
  it('할인 코드가 다 쓰였어도 스윕은 환불을 시작하지 않고 운영자에게 넘긴다(한 번)', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    paypal.replies = ['timeout-after'];
    await pay();
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    expect(await runSweep(5)).toEqual({ 'handed-over': 1 });
    expect(h.refund).not.toHaveBeenCalled();
    expect(alertKeys()).toEqual([`promo-stage-AMBIGUOUS-${ID}`]);
    expect(get(LOCK)).toMatchObject({ settleOpen: false, promoStageUnknown: true });
    await reportHeldOrphans(h.db, Date.now() + 10 * MINUTE); // "메일이 멈췄다"를 또 보내지 않는다
    expect(h.alert).toHaveBeenCalledTimes(1);
    expect(await runSweep(10)).toEqual({});
  });

  it('금액이 다르면 예약하지 않고 결제 검토로 넘긴다(한 번)', async () => {
    paypal.replies = ['timeout-after'];
    paypal.amount = '1.00';
    await pay();
    expect(await runSweep(5)).toEqual({ 'handed-over': 1 });
    expect(get(`bookings/${ID}`)).toBeUndefined();
    expect(alertKeys()).toEqual([`single-capture-mismatch-${ID}`]);
    expect(await runSweep(10)).toEqual({});
  });

  it('같은 손님이 다른 주문으로 같은 예약을 이미 결제했으면 알린다. 알림이 못 가면 다시 알린다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    h.db.__set('bookings/OTHER', { status: 'CONFIRMED', payerMatchEmail: 'payer@example.invalid', productType: 'shared_night_tour', tourDate: '2099-12-31', paxCount: 2, captureID: 'CAP-OTHER' });
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(5)).toEqual({ 'alert-not-sent': 1 });
    expect(await runSweep(10)).toEqual({ 'confirmed-twice': 1 });
    expect(await runSweep(15)).toEqual({});
    expect(alertKeys()).toEqual([`payment-settle-twice-${ID}`, `payment-settle-twice-${ID}`]);
  });

  it('스윕이 끝낸 뒤에 다른 휴대폰으로 또 결제해도 하루 안이면 알린다. 하루가 지나면 그만 본다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(await runSweep(30)).toEqual({});
    expect(await runSweep(66)).toEqual({ confirmed: 1 });
    const twin = { status: 'CONFIRMED', payerMatchEmail: 'payer@example.invalid', productType: 'shared_night_tour', tourDate: '2099-12-31', paxCount: 2, captureID: 'CAP-OTHER' };
    h.db.__set('bookings/OTHER', { ...twin, status: 'CANCELED' });
    expect(await runSweep(130)).toEqual({ confirmed: 1 });
    h.db.__set('bookings/OTHER', twin);
    expect(await runSweep(200)).toEqual({ 'confirmed-twice': 1 });
    expect(await runSweep(300)).toEqual({});
    expect(alertKeys()).toEqual([`payment-settle-twice-${ID}`]);

    h.db.__patch(LOCK, { settleOpen: true, settleNextLookMs: 0 });
    h.db.__delete('bookings/OTHER');
    expect(await runSweep(24 * 60 + 10)).toEqual({ confirmed: 1 });
    expect(get(LOCK).settleOpen).toBe(false);
  });

  it('두 번 결제했는지 보다가 터져도 다음 실행에서 다시 본다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    h.db.__set('bookings/OTHER', { status: 'CONFIRMED', payerMatchEmail: 'payer@example.invalid', productType: 'shared_night_tour', tourDate: '2099-12-31', paxCount: 2, captureID: 'CAP-OTHER' });
    const real = h.db.collection;
    h.db.collection = (name: string) => { const c = real.call(h.db, name); return name === 'bookings' ? new Proxy(c, { get: (t: any, k) => (k === 'where' ? () => { throw new Error('down'); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }) : c; };
    expect(await runSweep(5)).toEqual({ error: 1 });
    h.db.collection = real;
    expect(await runSweep(10)).toEqual({ 'confirmed-twice': 1 });
  });

  it('"결제를 모름"을 알린 뒤 손님이 다시 눌러 돈이 나갔는데 예약이 안 되면 그것도 알린다', async () => {
    paypal.replies = ['timeout-before', 'timeout-after'];
    await pay();
    paypal.down = true;
    await runSweep(5);
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    paypal.down = false;
    expect(await runSweep(81)).toEqual({ 'not-charged-yet': 1 });
    at(85);
    expect((await pay({ body: { reconcile: true } })).status).toBe(202); // 같은 키로 다시 청구 — 돈이 나가고 답이 끊긴다
    const run = h.db.runTransaction;
    h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
      set: (ref: any, value: any, opts: any) => { if (ref.path.startsWith('bookings/')) throw new Error('down'); return tx.set(ref, value, opts); } }), ...rest);
    expect(await runSweep(89)).toEqual({ waiting: 1 }); // 30분을 기다리지 않고 바로 본다
    expect(await runSweep(106)).toEqual({ alerted: 1 });
    expect(alertKeys()).toEqual([`payment-settle-stuck-paymentUnknown-${ID}`, `payment-settle-stuck-bookingNotSaved-${ID}`]);
  }, 20_000);

  it('PayPal 이 확인 중(PENDING)인 결제는 몇 번을 다시 해도 한 번만 알린다', async () => {
    paypal.replies = ['timeout-after'];
    paypal.captureStatus = 'PENDING';
    await pay();
    const run = h.db.runTransaction;
    h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
      set: (ref: any, value: any, opts: any) => { if (ref.path.startsWith('bookings/')) throw new Error('down'); return tx.set(ref, value, opts); } }), ...rest);
    for (const m of [5, 10, 15]) await runSweep(m);
    expect(alertKeys()).toEqual([`single-capture-pending-${ID}`]);
  }, 20_000);

  it('결제 검토 기록만 남고 알림 전에 죽었으면, PayPal 이 한 번 안 보여도 결국 알린다', async () => {
    paypal.amount = '1.00';
    paypal.replies = ['timeout-after'];
    await pay();
    h.db.__set(`payment_reviews/${ID}`, { orderID: ID });
    paypal.down = true;
    await runSweep(5);
    expect(get(LOCK)).toMatchObject({ reviewQuarantined: true, settleOpen: true });
    paypal.down = false;
    expect(await runSweep(10)).toEqual({ 'handed-over': 1 });
    expect(alertKeys()).toEqual([`single-capture-mismatch-${ID}`]);
  });

  it('PayPal 이 느려도 여러 주문이 한 실행에서 함께 알려진다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    for (const id of ['ORDER-B', 'ORDER-C']) {
      h.db.__set(`paypal_order_snapshots/${id}`, get(`paypal_order_snapshots/${ID}`));
      h.db.__set(`used_paypal_orders/${id}`, get(LOCK));
    }
    paypal.down = true;
    expect(await runSweep(20)).toEqual({ alerted: 3 });
  });

  it('시험용(샌드박스) 주문은 운영에서 건드리지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    h.db.__patch(LOCK, { environment: 'sandbox' });
    expect(await runSweep(5)).toEqual({ 'other-environment': 1 });
  });

  it('인터넷에서 온 요청은 스윕인 척할 수 없다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    at(5);
    const forged = await pay({ headers: { 'payment-settle-run': 'true' }, body: { reconcile: true, lookupOnly: true, settling: true, 'Symbol(payment-settle-run)': true } });
    expect(forged.status).toBe(403);
    expect(get(LOCK)).toMatchObject({ settleOpen: true });
  });

  it('크론 인증이 없으면 아무것도 하지 않는다', async () => {
    const out = { status: 0 };
    const res = { status: (s: number) => { out.status = s; return res; }, json: () => res } as any;
    await sweep({ bad: true }, res);
    expect(out.status).toBe(401);
  });

  it('한 건이 터져도 나머지는 본다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    h.db.__set('used_paypal_orders/BROKEN', { settleOpen: true, environment: 'live', captureState: 'posted', settleSinceMs: START, flow: 'single' });
    const outcomes = await runSweep(5);
    expect(outcomes.confirmed).toBe(1);
  });
});

describe('장바구니', () => {
  const cartHeaders = { };
  it('답이 끊긴 장바구니도 끝낸다(스위치가 꺼진 뒤에도). 같은 시간의 두 줄은 각각 한 번씩 센다', async () => {
    paypal.replies = ['timeout-after'];
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    const headers = { ...cartHeaders, cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] };
    expect((await pay({ handler: captureCart, id: CART, headers })).status).toBe(202);
    vi.stubEnv('FEATURE_CART', 'false');
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${CART}__L1`)).toMatchObject({ status: 'CONFIRMED' });
    expect(get(`bookings/${CART}__L2`)).toMatchObject({ status: 'CONFIRMED' });
    expect(seats()).toBe(4);
    expect(h.processor).not.toHaveBeenCalled();
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('장바구니를 다른 주문으로 또 결제했으면 알린다', async () => {
    paypal.replies = ['timeout-after'];
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    await pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] } });
    h.db.__set('carts/OTHER', { status: 'CONFIRMED', payerMatchEmail: 'payer@example.invalid', totalKRW: 143000, lineCount: 2, captureID: 'CAP-OTHER' });
    expect(await runSweep(5)).toEqual({ 'confirmed-twice': 1 });
  });

  it('첫 줄 자리까지 확정하고 죽어도 두 줄 모두 한 번씩만 센다', async () => {
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    await pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] }, dies: () => seats() === 2 });
    await reportHeldOrphans(h.db, Date.now() + 10 * MINUTE);
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(4);
  });
});

describe('좌석은 줄마다 한 번만 센다', () => {
  const args = { tourId: 'night-tour', date: '2099-12-31', slotId: 's1', pax: 2, capacity: 10, orderId: ID, lineKey: 'single' };
  it('두 번 불러도 2자리, 취소로 푼 뒤에 불러도 다시 잡지 않는다', async () => {
    await confirmSlotLock({ adminDb: h.db, ...args });
    expect(await confirmSlotLock({ adminDb: h.db, ...args })).toMatchObject({ ok: true, already: true });
    expect(seats()).toBe(2);
    await releaseConfirmedSlot({ adminDb: h.db, ...args });
    expect(seats()).toBe(0);
    expect(await confirmSlotLock({ adminDb: h.db, ...args })).toMatchObject({ already: true });
    expect(seats()).toBe(0);
  });
  it('줄 표시가 없는 옛 기록에 자리가 있으면 더하지 않고 멈춘다', async () => {
    await confirmSlotLock({ adminDb: h.db, ...args, lineKey: undefined });
    await expect(confirmSlotLock({ adminDb: h.db, ...args })).rejects.toMatchObject({ code: 'SLOT_AMBIGUOUS' });
    expect(seats()).toBe(2);
  });
});

describe('도움 함수', () => {
  it('아침 요약은 정말 멈춘 결제만 센다', () => {
    const now = START + 120 * MINUTE;
    expect(isStuckPayment({ settleSinceMs: START }, now)).toBe(true);
    expect(isStuckPayment({ settleSinceMs: START, finalized: true }, now)).toBe(false);
    expect(isStuckPayment({ settleSinceMs: now - 5 * MINUTE }, now)).toBe(false);
    expect(isStuckPayment({ settleSinceMs: START, unpaidSeenAtMs: now - 30 * MINUTE }, now)).toBe(false);
    expect(isStuckPayment({ settleSinceMs: START, unpaidSeenAtMs: now - 30 * MINUTE, captureVerified: {} }, now)).toBe(true);
    expect(isStuckPayment({ settleSinceMs: START, unpaidSeenAtMs: now - 90 * MINUTE }, now)).toBe(true); // 스윕이 멈췄다
  });
  it('기록을 못 읽으면 "스윕이 본다"고 하지 않는다 — 바로 알린다', async () => {
    expect(await settleWillFollow({ collection: () => ({ doc: () => ({ get: async () => { throw new Error('down'); } }) }) }, ID)).toBe(false);
    expect(await settleWillFollow(null, ID)).toBe(false);
    expect(await settleWillFollow(h.db, 'NOPE')).toBe(false);
  });
  it('끝난 기록에 열린 표시만 남았으면 처리기를 부르지 않고 닫는다', async () => {
    h.db.__set(LOCK, { settleOpen: true, finalized: true, environment: 'live' });
    const single = vi.fn();
    expect(await settlePayment({ db: h.db, doc: { id: ID, ref: h.db.collection('used_paypal_orders').doc(ID) }, handlers: { single } })).toBe('closed');
    expect(single).not.toHaveBeenCalled();
    expect(get(LOCK).settleOpen).toBe(false);
  });
});

describe('Astra 네 번째 검사에서 나온 것', () => {
  const recheck = () => pay({ body: { reconcile: true } });

  it('심사 중이던 결제를 PayPal 이 거절했으면 "돈을 받았다"고 하지 않고, 손님 화면에도 확정으로 안 나온다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED', checksPending: true });
    at(5);
    paypal.captureStatus = 'DECLINED';
    expect(await recheck()).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: true, finalized: false } });
    expect(get(`bookings/${ID}`).checksPending).toBe(true);
    expect(seats()).toBe(0);
    expect(h.processor).not.toHaveBeenCalled();
    expect(await runSweep(30)).toEqual({ alerted: 1 });
    expect(h.alert.mock.calls.at(-1)![0].message).toContain('PayPal에서 그 결제의 돈이 안 보여요');
    // PayPal 이 다시 인정하면(드묾) 이어서 끝낸다.
    paypal.captureStatus = 'COMPLETED';
    expect((await recheck()).status).toBe(200);
    expect(get(`bookings/${ID}`).checksPending).toBe(false);
  });

  it.each([['REFUNDED', 409, 'PAYMENT_GONE'], ['DECLINED', 409, 'PAYMENT_GONE'], ['PARTIALLY_REFUNDED', 409, 'PAYMENT_GONE'], ['down', 503, 'PAYMENT_UNCHECKED']])('자리가 없던 예약을 받을 때 돈이 지금 있는지 본다(%s)', async (now, status, code) => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay();
    if (now === 'down') paypal.down = true; else paypal.captureStatus = now;
    expect(await accept()).toMatchObject({ status, body: { code } });
    expect(seats()).toBe(9);
    expect(get(`bookings/${ID}`).seatUnconfirmed).toBe(true);
    expect(get(`pending_processor_retries/${ID}`).status).toBe('held');
  });

  it('남은 자리를 다른 손님이 결제하는 중이면 기다리고, 그 손님이 내면 "자리 없음"으로 멈춰 알린다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: new Date(START + 9 * MINUTE).toISOString() } } } });
    expect(await pay()).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURED', reviewReason: 'seat_wait' } });
    expect(h.alert).not.toHaveBeenCalled();
    await confirmSlotLock({ adminDb: h.db, tourId: 'night-tour', date: '2099-12-31', slotId: 's1', pax: 2, capacity: 10, orderId: 'B', lineKey: 'single', lockKey: 'PRELOCK-B' });
    expect(seats()).toBe(10);
    await runSweep(5);
    expect(seats()).toBe(10);
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true, checksPending: false });
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
  });

  it('스윕이 멈춰 있으면 기다리는 자리도 바로 알린다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: new Date(START + 9 * MINUTE).toISOString() } } } });
    h.db.__patch('ops_heartbeats/payment-settle-sweep', { atMs: START - 60 * MINUTE });
    expect((await pay()).status).toBe(202);
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_HELD_BY_OTHER-${ID}`]);
  });

  it('환불이 실패했거나 일부만 돌아가고 끝난 주문은 "환불 처리 중"이라고 하지 않는다', async () => {
    await pay();
    const asked = async (patch: any) => { h.db.__patch(`bookings/${ID}`, { refundID: 'RF-1', refundOpen: false, lastRefundId: 'RF-1', lastRefundStatus: null, refundedUSDTotal: 0, refundRequest: null, ...patch }); expect((await recheck()).body).toMatchObject({ code: 'ORDER_CLOSED' }); return (await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: get(LOCK) })).body; };
    expect(await asked({ status: 'REFUND_FAILED' })).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'cancelled' });
    expect(await asked({ status: 'REFUNDED', refundedUSDTotal: 40, refundStatus: 'COMPLETED' })).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'cancelled' });
    expect(await asked({ status: 'REFUNDED', refundedUSDTotal: 40, lastRefundStatus: 'PENDING' })).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunding' });
    expect(await asked({ status: 'CANCELED', refundStatus: 'PENDING' })).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunding' });
  });

  it('자리가 없다는 알림이 못 갔어도 그 사이 받은 예약이면 다시 알리지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    h.alert.mockResolvedValueOnce({ ok: false, alerted: true });
    await pay();
    expect((await accept()).status).toBe(200);
    h.alert.mockClear();
    await runSweep(10);
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(20)).toEqual({});
  });

  it('다른 주문이 일부만 환불된 예약이어도 두 번 결제한 것으로 본다', async () => {
    paypal.replies = ['timeout-after'];
    await pay();
    await runSweep(5);
    const mine = get(`bookings/${ID}`);
    h.db.__set('bookings/OTHER', { ...mine, captureID: 'CAP-OTHER', status: 'PARTIALLY_REFUNDED' });
    expect(await runSweep(70)).toEqual({ 'confirmed-twice': 1 });
    expect(alertKeys()).toEqual([`payment-settle-twice-${ID}`]);
  });
});

describe('기다리는 자리와 받기 (따로 한 검사에서 나온 것)', () => {
  const until = (m: number) => new Date(START + m * MINUTE).toISOString();
  const slot = { tourId: 'night-tour', date: '2099-12-31', slotId: 's1', pax: 2, capacity: 10 };
  /** 8자리가 찼고 남은 2자리를 B 가 결제하는 중. A 는 돈을 냈지만 잡아 둔 자리가 풀렸다. */
  const waitForB = async (minutes = 9) => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: until(minutes) } } } });
    expect((await pay()).body.reviewReason).toBe('seat_wait');
  };

  it('기다리는 동안 새 손님이 그 자리를 잡지 못하고, B 가 안 내면 낸 손님이 받는다', async () => {
    await waitForB();
    at(9.5); // B 의 자리가 풀렸다
    await expect(acquireSlotLock({ adminDb: h.db, ...slot, orderId: 'PRELOCK-C' })).rejects.toMatchObject({ code: 'SLOT_FULL' });
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(10);
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('기다리는 표시가 B 의 결제를 막지 않는다', async () => {
    await waitForB();
    await expect(confirmSlotLock({ adminDb: h.db, ...slot, orderId: 'B', lineKey: 'single', lockKey: 'PRELOCK-B' })).resolves.toMatchObject({ ok: true });
  });

  it('둘이 같은 자리를 기다리면 먼저 기다린 쪽이 받고, 서로 막혀 멈추지 않는다', async () => {
    await waitForB();
    const late = { adminDb: h.db, ...slot, orderId: 'D', lineKey: 'single', lockKey: 'PRELOCK-D', late: true };
    at(1);
    await expect(confirmSlotLock(late)).rejects.toMatchObject({ code: 'SLOT_HELD_BY_OTHER' });
    at(9.5);
    await expect(confirmSlotLock(late)).rejects.toMatchObject({ code: 'SLOT_HELD_BY_OTHER' }); // A 가 먼저다
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    await expect(confirmSlotLock(late)).rejects.toMatchObject({ code: 'SLOT_FULL_AT_CAPTURE' });
    expect(seats()).toBe(10);
  });

  it('기다리는 것은 막힌 것이 아니다: 알린 적이 있어도 5분마다 보고, 20분이 넘어야 알린다. 알린 뒤에도 5분마다 본다', async () => {
    await waitForB(200);
    h.db.__patch(LOCK, { settleAlerted: 'bookingNotSaved', settleNextLookMs: 0 });
    expect(await runSweep(5)).toEqual({ 'seat-wait': 1 });
    expect(await runSweep(15)).toEqual({ 'seat-wait': 1 });
    expect(h.alert).not.toHaveBeenCalled();
    expect(await runSweep(21)).toEqual({ alerted: 1 });
    expect(await runSweep(26)).toEqual({ waiting: 1 });
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it('취소가 진행 중인 예약은 받기를 눌러도 자리에 손대지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay();
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'BOOKING_STOPPED' } });
    expect(seats()).toBe(9);
  });

  it('돈을 확인하는 사이 취소됐으면 받지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay();
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/v2/payments/captures/')) h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
      return fakeFetch(url, init);
    }));
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'BOOKING_STOPPED' } });
    expect(seats()).toBe(9);
  });

  it('사이트가 아직 끝내는 중인 결제는 운영자가 먼저 메일을 보내지 못한다. 못 끝냈다고 알린 뒤에는 된다', async () => {
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'STILL_SETTLING' } });
    expect(get(`bookings/${ID}`).checksPending).toBe(true);
    h.db.__patch(LOCK, { settleAlerted: 'afterPaymentStuck' });
    expect((await accept()).status).toBe(200);
    expect(get(`bookings/${ID}`).checksPending).toBe(false);
  });

  it('앞서 "결제를 모름"을 알렸어도 자리를 기다리는 동안은 받기로 메일이 나가지 않는다', async () => {
    paypal.replies = ['timeout-after']; paypal.down = true;
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: until(95) } } } });
    await pay();
    expect(await runSweep(25)).toEqual({ alerted: 1 });
    paypal.down = false;
    expect(await runSweep(86)).toEqual({ 'seat-wait': 1 });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'STILL_SETTLING' } });
    expect(h.processor).not.toHaveBeenCalled();
    // 그 사이 PayPal 이 한 번 답하지 않아도 표시가 남아 새 손님이 자리를 잡지 못한다.
    paypal.down = true;
    expect(await runSweep(91)).toEqual({ waiting: 1 });
    at(96);
    await expect(acquireSlotLock({ adminDb: h.db, ...slot, orderId: 'PRELOCK-C' })).rejects.toMatchObject({ code: 'SLOT_FULL' });
    paypal.down = false;
    expect(await runSweep(97)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(10);
  });

  it('사이트가 못 끝낸 예약을 운영자가 받으면 자리도 센다(나중에 스윕이 이어서 해도 한 번만)', async () => {
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    h.db.__patch(LOCK, { settleAlerted: 'afterPaymentStuck' });
    expect((await accept()).status).toBe(200);
    expect(seats()).toBe(2);
    await runSweep(10);
    expect(seats()).toBe(2);
  });

  it('기다리다 자리가 없게 되면 표시를 지워 남은 자리를 막지 않는다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { slotBooking: { ...get(`paypal_order_snapshots/${ID}`).slotBooking, slotLockKey: 'PRELOCK-A' } });
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 1, expiresAt: until(9) } } } });
    expect((await pay()).body.reviewReason).toBe('seat_wait');
    await confirmSlotLock({ adminDb: h.db, ...slot, pax: 1, orderId: 'B', lineKey: 'single', lockKey: 'PRELOCK-B' });
    await runSweep(5);
    expect(get(`bookings/${ID}`).seatUnconfirmed).toBe(true);
    await expect(acquireSlotLock({ adminDb: h.db, ...slot, pax: 1, orderId: 'PRELOCK-C' })).resolves.toMatchObject({ ok: true });
  });

  it('돈이 돌아간 것을 본 뒤 PayPal 이 답하지 않아도 "돈을 받았다"로 되돌아가지 않는다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    at(5);
    paypal.captureStatus = 'DECLINED';
    await pay({ body: { reconcile: true } });
    at(10);
    paypal.down = true;
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: true } });
    expect(get(LOCK).moneyMovedAs).toBe('DECLINED');
  });

  it('심사 중이던 결제가 거절된 것을 본 뒤, 스윕이 보는 사이 손님이 물어도 "결제 받음"이라고 하지 않는다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    at(5); paypal.captureStatus = 'DECLINED';
    await pay({ body: { reconcile: true } });
    h.db.__patch(LOCK, { claimToken: 'sweep', claimUntil: Date.now() + MINUTE });
    expect(await pay({ body: { reconcile: true } })).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: true, inProgress: true } });
  });

  it('메일을 연 직후 끊기고 결제가 거절되면, 예약을 다시 "처리 중"으로 돌리고 메일도 멈춘다. 돈이 돌아오면 다시 연다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => get(`pending_processor_retries/${ID}`)?.status === 'pending' });
    expect(get(`bookings/${ID}`).checksPending).toBe(false);
    paypal.captureStatus = 'DECLINED';
    await runSweep(5);
    expect(get(`bookings/${ID}`)).toMatchObject({ status: 'CONFIRMED', checksPending: true });
    expect(get(`pending_processor_retries/${ID}`).status).toBe('held');
    paypal.captureStatus = 'COMPLETED';
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`).checksPending).toBe(false);
    expect(get(`pending_processor_retries/${ID}`).status).toBe('pending');
  });

  it('스윕이 멈춰 있을 때 받기를 눌러도, 다른 손님이 결제 중인 자리는 가져가지 않는다. 다 찼으면 한 번 더 눌러야 넘겨 받는다', async () => {
    await waitForB();
    h.db.__patch('ops_heartbeats/payment-settle-sweep', { atMs: START - 60 * MINUTE });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'SEAT_HELD' } });
    expect(seats()).toBe(8);
    await confirmSlotLock({ adminDb: h.db, ...slot, orderId: 'B', lineKey: 'single', lockKey: 'PRELOCK-B' });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'SEAT_FULL' } });
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true, checksPending: false });
    expect(seats()).toBe(10);
    expect((await accept()).status).toBe(200);
    expect(seats()).toBe(12);
  });

  it('기다리는 사이 운영자가 그 시간대를 닫으면 확정하지 않고 알린다', async () => {
    await waitForB();
    h.db.__set('tours/night-tour', { slots: [{ id: 's1', capacity: 10, is_active: false }] });
    await runSweep(10);
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true });
    expect(h.alert.mock.calls.at(-1)![0].message).toContain('닫았거나 지운 시간대');
    expect(h.processor).not.toHaveBeenCalled();
    expect((await accept()).status).toBe(200); // 운영자가 받으면 자리도 센다
    expect(seats()).toBe(10);
  });

  it('자리 저장이 잠깐 안 되면 확정이라고 하지 않고 스윕이 다시 확정한다', async () => {
    const doc = h.db.doc.bind(h.db);
    h.db.doc = (path: string) => { if (path.startsWith('tour_availability/')) throw new Error('unavailable'); return doc(path); };
    expect(await pay()).toMatchObject({ status: 202, body: { reviewReason: 'seat_check' } });
    expect(get(`bookings/${ID}`).checksPending).toBe(true);
    h.db.doc = doc;
    expect(await runSweep(5)).toEqual({ confirmed: 1 });
    expect(seats()).toBe(2);
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('자리가 없다는 알림이 못 갔는데 취소가 진행 중이면, 거절돼 돌아온 뒤 알린다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    h.alert.mockResolvedValueOnce({ ok: false, alerted: true });
    await pay();
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
    expect(await runSweep(10)).toEqual({ 'cancel-running': 1 });
    h.db.__patch(`bookings/${ID}`, { status: 'CONFIRMED' });
    expect(await runSweep(15)).toEqual({ alerted: 1 });
  });

  it('장바구니: 한 줄은 알렸고 다른 줄을 알리기 직전에 끊겨도, 스윕이 그 줄까지 알린다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    const c = newCheckoutCapability();
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest });
    const CART_LOCK = `used_paypal_orders/${CART}`;
    const held = () => Object.values(get(CART_LOCK)?.stages || {}).filter((stage: any) => !!stage.code).length;
    await pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] }, dies: () => held() === 2 });
    expect(get(CART_LOCK).seatToldAtMs || null).toBeNull();
    await runSweep(5);
    expect(get(CART_LOCK)).toMatchObject({ finalOutcome: 'seat_full' });
    expect(new Set(alertKeys()).size).toBe(2);
  });

  it('일부만 돌아가고 끝난 취소는 "환불 처리 중"이라고 하지 않는다', async () => {
    await pay();
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundID: 'RF-1', refundOpen: false, refundStatus: 'COMPLETED', refundedUSDTotal: 40, amountUSD: '100.00' });
    expect((await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: get(LOCK) })).body.closedAs).toBe('cancelled');
  });

  it('달러 누계 없이 원화로만 적힌 일부 환불도 끝났으면 "환불 처리 중"이라고 하지 않는다', async () => {
    await pay();
    const asked = async (patch: any) => { h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundID: 'RF-1', refundOpen: false, refundStatus: 'COMPLETED', amountKRW: 100000, ...patch }); return (await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: get(LOCK) })).body.closedAs; };
    expect(await asked({ refundedAmount: 40000 })).toBe('cancelled');
    expect(await asked({ refundedAmount: 40000, refundStatus: 'PENDING' })).toBe('refunding');
    expect(await asked({ refundedAmount: 100000 })).toBe('refunding'); // 전액 — 증명이 없으면 끝났다고 하지 않는다
  });

  it('심사 끝에 거절된 결제의 예약이 취소되면 "결제한 주문"이라고 하지 않는다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED' });
    paypal.captureStatus = 'DECLINED';
    at(5);
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'closed' }); // 결제한 사람인지 모르면 끝났다고만 한다
    expect(get(LOCK).finalResponse.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'unpaid', paymentStatus: 'NOT_CAPTURED' });
    expect(alertKeys().filter((key) => String(key).startsWith('booking-stopped'))).toEqual([]); // 돌려줄 돈이 없다 — "환불해 주세요"라고 하지 않는다
    expect(await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: get(LOCK) })).toMatchObject({ body: { closedAs: 'unpaid' } });
    // 끝난 주문이라 PayPal 을 다시 안 본 경우: 받았다고도 안 받았다고도 하지 않는다
    expect((await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: { ...get(LOCK), moneyMovedAs: null } })).body).toMatchObject({ closedAs: 'cancelled', paymentStatus: 'CAPTURE_UNKNOWN' });
  });

  it('심사 중인 결제는 "결제 받음"이라고 하지 않는다: 하던 중에 묻는 답, 예약이 멈춘 뒤 PayPal 을 못 본 답', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN', finalized: false }); // 아직 앞 요청의 차례
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED' });
    paypal.captureStatus = 'DECLINED';
    paypal.down = true;
    at(5);
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN', finalized: false }); // 못 봤으면 닫지 않는다
    expect(get(LOCK)).toMatchObject({ settleOpen: true });
    paypal.down = false;
    at(10);
    await pay({ body: { reconcile: true } });
    expect(get(LOCK).finalResponse.body).toMatchObject({ closedAs: 'unpaid' });
  });

  it('주문 기록이 없는 결제: PayPal 에 돈이 들어온 것이 보일 때만 "결제 받음"이라고 한다', async () => {
    const held = { orderID: 'ORDER-LOST-1', flow: 'single' as const, paymentStatus: 'CAPTURED' as const, review: false, startedAt: 1 };
    for (const [status, said] of [['COMPLETED', 'CAPTURED'], ['PENDING', 'CAPTURE_UNKNOWN'], ['DECLINED', 'CAPTURE_UNKNOWN']]) {
      const lookupOrder = async () => ({ state: 'captured', capture: { purchase_units: [{ payments: { captures: [{ status }] } }] } });
      expect((await resolveAbsentAttempt({ db: h.db, orderID: 'ORDER-LOST-1', flow: 'single', environment: 'live', proven: true, lookupOrder })).body.paymentStatus).toBe(said);
      const outcome: any = classifyCaptureResponse((await resolveAbsentAttempt({ db: h.db, orderID: 'ORDER-LOST-1', flow: 'single', environment: 'live', proven: true, lookupOrder })).body, 'ORDER-LOST-1');
      expect(outcome.kind).toBe(said === 'CAPTURED' ? 'review' : 'pending'); // 받은 돈인데 기록이 없으면 담당자가 정한다
      expect(nextPointer(held as any, { ...held, paymentStatus: outcome.kind === 'review' ? 'CAPTURED' : outcome.status, moneyMoved: outcome.moneyMoved } as any, false, 2)?.paymentStatus).toBe(said); // 브라우저에 남은 "받음"도 낮춘다
    }
  });

  it.each([['down', null], ['tokenDown', null], ['tokenDown', 'EARLY50']] as const)('전액 환불이 증명된 주문은 PayPal 을 못 봐도 끝낸다(%s, 할인 코드 %s). 할인 횟수도 세지 않고 다시 환불하지 않는다', async (broken, promoCode) => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: promoCode && { promoCode } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    paypal.captureStatus = 'PENDING';
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    const { captureID, amountMinor, currency } = get(LOCK).captureVerified;
    h.db.__patch(`bookings/${ID}`, { status: 'REFUNDED', fullRefundProof: { refundIDs: ['RF-1'], captureID, amountMinor, currency, environment: get(LOCK).environment } });
    paypal[broken] = true;
    at(5);
    expect((await pay({ body: { reconcile: true } })).status).toBe(409);
    expect(get(LOCK).finalResponse.body).toMatchObject({ closedAs: 'refunded' });
    expect(get(`pending_processor_retries/${ID}`).status).toBe('permanent-failure');
    expect(h.promo).not.toHaveBeenCalled();
    expect(h.refund).not.toHaveBeenCalled();
  });

  it('할인 코드를 세기 전에 끊긴 예약: 그 사이 취소됐으면 한도를 넘겼어도 또 환불하지 않고, 취소가 진행 중이면 기다렸다가 돌아오면 그때 센다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    at(5);
    for (const status of ['REFUND_UNKNOWN', 'CANCELING', 'CONFIRMED']) { // CONFIRMED + refundOpen = 운영자의 환불이 진행 중
      h.db.__patch(`bookings/${ID}`, { status, refundOpen: status !== 'CANCELING' });
      expect((await pay({ body: { reconcile: true } })).status).toBe(202);
      expect(get(LOCK)).toMatchObject({ settleOpen: true, claimUntil: 0 });
    }
    expect(h.promo).not.toHaveBeenCalled();
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELED', refundOpen: false, refundID: 'RF-1' });
    expect((await pay({ body: { reconcile: true } })).status).toBe(409);
    expect(get(LOCK).finalResponse.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunding' });
    expect(h.promo).not.toHaveBeenCalled();
    expect(h.refund).not.toHaveBeenCalled();
  });

  it.each([['손님', false], ['스윕', true]] as const)('할인 한도를 보는 바로 그 사이 취소·환불된 예약(%s): 또 환불하지 않고 닫는다. 취소가 진행 중이면 기다렸다가, 거절돼 돌아오면 다시 본다', async (_who, bySweep) => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    const limit = { ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 };
    const meanwhile = (booking: Record<string, unknown>) => h.promo.mockImplementationOnce(async () => { h.db.__patch(`bookings/${ID}`, booking); return limit; });
    const again = async (minutes: number) => { if (bySweep) { await runSweep(minutes); return null; } at(minutes); return pay({ body: { reconcile: true } }); };

    meanwhile({ status: 'REFUND_UNKNOWN', refundOpen: true });
    const waiting = await again(5);
    if (waiting) {
      expect(waiting).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN' } });
      expect(waiting.body.error).not.toContain('Payment was received'); // 취소하는 손님에게 "예약을 저장하는 중"이라고 하지 않는다
    }
    expect(get(LOCK)).toMatchObject({ settleOpen: true, claimUntil: 0, stages: { promo: null } });
    expect(h.refund).not.toHaveBeenCalled();

    h.db.__patch(`bookings/${ID}`, { status: 'CONFIRMED', refundOpen: false });
    meanwhile({ status: 'REFUNDED', fullRefundProof: { captureID: `CAP-${ID}`, currency: 'USD', amountMinor: 10000, refundIDs: ['RF-1'], environment: 'live' } });
    await again(10);
    expect(h.promo).toHaveBeenCalledTimes(2);
    expect(h.refund).not.toHaveBeenCalled();
    expect(h.alert).not.toHaveBeenCalled();
    expect(get(LOCK)).toMatchObject({ finalized: true, finalOutcome: 'booking_stopped', finalResponse: { body: { closedAs: 'refunded' } } });
    expect(get(`bookings/${ID}`).status).toBe('REFUNDED');
    expect(get(`pending_processor_retries/${ID}`).status).toBe('permanent-failure');
  });

  it('취소를 결제한 사람이 진행하는 중이면 "예약을 저장하는 중"이라고 하지 않는다(할인 코드 없음, 장바구니)', async () => {
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    h.db.__patch(`bookings/${ID}`, { status: 'CANCELING' });
    const cartCookie = { cookie: checkoutCookie('cart', CART, cartCap.secret).split(';')[0] };
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: cartCap.digest });
    await pay({ handler: captureCart, id: CART, headers: cartCookie, dies: () => !!get(`bookings/${CART}__L2`) });
    for (const one of ['L1', 'L2']) h.db.__patch(`bookings/${CART}__${one}`, { status: 'CANCELING' });
    at(5);
    for (const out of [await pay({ body: { reconcile: true } }), await pay({ handler: captureCart, id: CART, headers: cartCookie, body: { reconcile: true } })]) {
      expect(out).toMatchObject({ status: 202, body: { paymentStatus: 'CAPTURE_UNKNOWN', finalized: false } });
      expect(out.body.error).not.toContain('Payment was received');
    }
    expect(get(LOCK)).toMatchObject({ settleOpen: true, claimUntil: 0 });
  });

  it.each([['그대로', false], ['그 사이 다른 쪽이 환불을 끝냄', true]])('막 결제한 손님이 할인 한도를 넘겼는데 기록의 답이 끊겨 저장이 다시 돈다(%s): 환불은 많아야 한 번이다', async (_what, refundedMeanwhile) => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    h.refund.mockResolvedValue({ ok: false });
    rerunAfter = () => {
      if (get(`bookings/${ID}`)?.status !== 'REFUND_PENDING') return false;
      if (refundedMeanwhile) h.db.__patch(`bookings/${ID}`, { status: 'REFUNDED', fullRefundProof: { captureID: `CAP-${ID}`, currency: 'USD', amountMinor: 10000, refundIDs: ['RF-1'], environment: 'live' } });
      return true;
    };
    const out = await pay();
    expect(rerunAfter, '다시 도는 자리를 지나지 않았다').toBeNull();
    expect(out.status).toBe(409);
    expect(h.refund).toHaveBeenCalledTimes(refundedMeanwhile ? 0 : 1);
    if (refundedMeanwhile) expect(get(LOCK).finalResponse.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunded' }); // "손으로 환불해 드린다"고 하지 않는다
  });

  it('PayPal 접속이 안 돼 결제를 보내지도 못한 주문을 손님이 다시 결제했다: 이번에 돈을 받았으니 할인 한도를 넘겼으면 바로 돌려준다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    h.refund.mockResolvedValue({ ok: false });
    paypal.tokenDown = true;
    await pay();
    expect(get(LOCK)).toMatchObject({ captureState: 'none' });
    paypal.tokenDown = false;
    expect((await pay()).status).toBe(409);
    expect(paypal.posts).toHaveLength(1);
    expect(h.refund).toHaveBeenCalledTimes(1);
  });

  it('끊겼던 결제를 손님이 다시 확인만 했는데 할인 한도가 넘었으면, 스스로 환불하지 않고 운영자에게 알린다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    at(5);
    for (let i = 0; i < 2; i += 1) {
      const told = await pay({ body: { reconcile: true } });
      expect(told.status).toBe(202);
      // 손님 화면: "예약을 저장하는 중"이 아니라 "담당자가 확인 중"
      const outcome: any = classifyCaptureResponse(told.body, ID);
      expect(outcome).toEqual({ kind: 'review', captured: true });
      const pointer: any = nextPointer(null, { orderID: ID, flow: 'single', paymentStatus: 'CAPTURED', review: true } as any, true, 1);
      expect(recoveryHeadline(pointer, 'ko')).toBe('결제가 접수되어 담당자가 확인 중입니다');
      // 그 뒤 취소하는 중이거나 돈이 돌아갔으면 "결제가 접수됐다"도 내린다.
      expect(recoveryHeadline(nextPointer(pointer, { orderID: ID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, moneyMoved: true } as any, false, 2) as any, 'ko')).toBe('결제 결과를 확인 중입니다');
      expect(told.body.error).not.toContain('being recorded');
    }
    // 다른 확인이 동시에 도는 중에 물어도 같은 답이고, 화면에 남은 "담당자가 확인 중"은 다른 답이 덮지 못한다.
    h.db.__patch(LOCK, { claimUntil: Date.now() + MINUTE });
    const during = await pay({ body: { reconcile: true } });
    expect(during.body).toMatchObject({ inProgress: true, bookingStatus: 'PAYMENT_REVIEW' });
    h.db.__patch(LOCK, { claimUntil: 0 });
    const held: any = { orderID: ID, flow: 'single', paymentStatus: 'CAPTURED', review: true, startedAt: 1, updatedAt: 1 };
    for (const paymentStatus of ['CAPTURED', 'CAPTURE_UNKNOWN']) {
      expect(recoveryHeadline(nextPointer(held, { orderID: ID, flow: 'single', paymentStatus, review: false } as any, false, 2) as any, 'ko')).toBe('결제가 접수되어 담당자가 확인 중입니다');
    }
    expect(h.refund).not.toHaveBeenCalled();
    expect(alertKeys()).toEqual([`promo-stage-AMBIGUOUS-${ID}`]);
    expect(get(`bookings/${ID}`).status).toBe('CONFIRMED');
    // 운영자의 환불을 PayPal 이 처리하는 중이면 "예약을 저장하는 중"이라고 하지 않는다.
    h.db.__patch(`bookings/${ID}`, { status: 'REFUND_PENDING', refundID: 'RF-1' });
    expect((await pay({ body: { reconcile: true } })).status).toBe(409);
    expect(get(LOCK).finalResponse.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunding' });
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it('자리가 없어 담당자에게 알린 뒤 그 요청의 저장이 실패해도 "담당자가 확인 중"이라고 한다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    const run = h.db.runTransaction.bind(h.db);
    h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
      set: (ref: any, data: any, ...opts: any[]) => { if (data.heldReason === 'seat_full') throw new Error('down'); return tx.set(ref, data, ...opts); } }), ...rest);
    expect(await pay()).toMatchObject({ status: 202, body: { bookingStatus: 'PAYMENT_REVIEW', reviewReason: 'intent_release_failed' } });
    h.db.runTransaction = run;
    paypal.down = true;
    at(3);
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    paypal.down = false;
    await runSweep(10);
    expect(get(LOCK).finalOutcome).toBe('seat_full');
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true });
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'held', heldReason: 'seat_full' });
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
  });

  it('자리가 없다고 알린 것만 저장되고 끊긴 뒤, 남은 자리를 다른 손님이 결제하는 중이어도 "저장하는 중"으로 돌아가지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay({ dies: () => !!get(LOCK)?.seatToldAtMs });
    expect(get(LOCK).stages.slot.state).toBe('started');
    h.db.__set(SEATS, { slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: new Date(START + 9 * MINUTE).toISOString() } } } });
    at(3);
    const out = await pay({ body: { reconcile: true } });
    expect(out.body).toMatchObject({ reviewReason: 'seat_wait', bookingStatus: 'PAYMENT_REVIEW' });
  });

  it('첫 결제에서도 막 닫힌 시간대는 저절로 확정하지 않는다. 다시 열려 만석이 돼도 그대로이고, 운영자가 정한다', async () => {
    h.db.__set('tours/night-tour', { slots: [{ id: 's1', capacity: 10, is_active: false }] });
    expect(await pay()).toMatchObject({ status: 202, body: { reviewReason: 'seat_full', bookingStatus: 'PAYMENT_REVIEW' } });
    expect(h.alert.mock.calls.at(-1)![0].message).toContain('닫았거나 지운 시간대');
    h.db.__set('tours/night-tour', { slots: [{ id: 's1', capacity: 10, is_active: true }] });
    h.db.__set(SEATS, { slot_bookings: { s1: 10 }, slot_pending: {} });
    await runSweep(5);
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    expect(get(LOCK)).toMatchObject({ finalized: true, finalOutcome: 'seat_full' });
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true });
    expect(h.processor).not.toHaveBeenCalled();
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_INACTIVE-${ID}`]);
    expect((await accept()).status).toBe(200);
  });

  it('예전에 확인 메일까지 열어 둔 채 끊긴 만석 결제도 확정하지 않고 메일을 다시 멈춘다. 운영자가 받은 예약은 그대로 간다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 10 }, slot_pending: {} });
    await pay();
    const cut = () => {
      h.db.__patch(LOCK, { finalized: false, settleOpen: true, finalOutcome: null, finalResponse: null, claimToken: null, claimUntilMs: 0 });
      h.db.__patch(`pending_processor_retries/${ID}`, { status: 'pending', heldReason: null });
    };
    cut();
    h.db.__patch(`bookings/${ID}`, { seatUnconfirmed: false, checksPending: false });
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true });
    expect(get(`pending_processor_retries/${ID}`)).toMatchObject({ status: 'held', heldReason: 'seat_full' });
    expect((await accept()).status).toBe(200);
    cut();
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: false });
  });

  it.each([true, false])('"자리 없음"을 적지 못하면 아직 알리지 않고, 그 요청은 "담당자가 확인 중"이다. 스윕이 다시 해서 알린다. 스윕이 멈췄으면 바로 알린다 (스윕 %s)', async (sweeping) => {
    if (!sweeping) h.db.__patch('ops_heartbeats/payment-settle-sweep', { atMs: START - 60 * MINUTE });
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    const run = h.db.runTransaction.bind(h.db);
    h.db.runTransaction = (fn: any, ...rest: any[]) => run((tx: any) => fn({ ...tx, get: tx.get.bind(tx), update: tx.update.bind(tx), delete: tx.delete.bind(tx),
      set: (ref: any, data: any, ...opts: any[]) => { if (data.stages?.slot?.code) throw new Error('down'); return tx.set(ref, data, ...opts); } }), ...rest);
    expect(await pay()).toMatchObject({ status: 202, body: { bookingStatus: 'PAYMENT_REVIEW', reviewReason: sweeping ? 'seat_check' : 'seat_full' } });
    expect(h.alert).toHaveBeenCalledTimes(sweeping ? 0 : 1);
    h.db.runTransaction = run;
    if (!sweeping) return;
    await runSweep(5);
    expect(get(LOCK).finalOutcome).toBe('seat_full');
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
  });

  it('자리가 없다고 알리는 바로 그 순간에 물어도 "담당자가 확인 중"이고, 거기서 끊겨도 알림은 간다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay({ dies: () => !!get(LOCK)?.stages?.slot?.code });
    expect(h.alert).not.toHaveBeenCalled();
    at(1);
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ inProgress: true, bookingStatus: 'PAYMENT_REVIEW' });
    await runSweep(5);
    expect(get(LOCK).finalOutcome).toBe('seat_full');
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
  });

  it('자리가 없다고 정해진 뒤 끊기고, 스윕도 멈추고 자리 저장도 안 되면: 확정으로 바뀌지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay({ dies: () => !!get(LOCK)?.stages?.slot?.code });
    const doc = h.db.doc.bind(h.db);
    h.db.doc = (path: string) => { if (path.startsWith('tour_availability/')) throw new Error('unavailable'); return doc(path); };
    at(60); // 스윕의 마지막 소식이 한 시간 전이다
    expect((await pay({ body: { reconcile: true } })).body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW', reviewReason: 'seat_full' });
    h.db.doc = doc;
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: true });
    expect(alertKeys()).toEqual([`slot-confirm-SLOT_FULL_AT_CAPTURE-${ID}`]);
  });

  it('끊긴 뒤 자리가 났으면 다시 확정한다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay({ dies: () => !!get(LOCK)?.stages?.slot?.code });
    h.db.__set(SEATS, { slot_bookings: { s1: 2 }, slot_pending: {} });
    await runSweep(5);
    expect(get(LOCK)).toMatchObject({ finalOutcome: 'confirmed', stages: { slot: { state: 'completed', code: '' } } });
    expect(seats()).toBe(4);
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('"담당자에게 넘김" 표시를 저장하지 못했어도, 다른 답이 "예약을 저장하는 중"이라고 하지 않는다', () => {
    const lock = { captureVerified: { captureID: 'C' }, bookingDurable: true };
    const started = (atMs: number) => ({ ...lock, stages: { promo: { state: 'started', atMs } } });
    const review = (one: Record<string, unknown>) => (paymentState as any)(one).review;
    expect(review({ ...lock, promoStageUnknown: true })).toBe(true);
    expect(review({ ...lock, promoToldAtMs: START })).toBe(true); // 알림이 갔다는 것만 남음
    expect(review(started(START - MINUTE))).toBe(true); // 할인 단계를 시작한 흔적만 남음
    expect(review(started(START))).toBe(false); // 지금 세는 중
    expect(review({ ...lock, stages: { promo: { state: 'completed', atMs: 1 } } })).toBe(false);
    expect(review({ ...started(1), promoToldAtMs: START, promoStageUnknown: false })).toBe(false); // 운영자가 받았다
    expect(review(lock)).toBe(false);
    expect(review({ ...lock, reviewQuarantined: true })).toBe(true); // 금액이 맞지 않아 멈춤
    expect(review({ ...lock, stages: { slot: { state: 'failed', code: 'SLOT_INACTIVE' } } })).toBe(true); // 결제하는 사이 닫힌 시간대
    expect(review({ ...lock, stages: { slot_A: { state: 'started', code: 'SLOT_FULL_AT_CAPTURE' } } })).toBe(true); // 알리기 바로 전에 적은 것
    expect(review({ ...lock, stages: { slot: { state: 'failed', code: 'SLOT_AMBIGUOUS' } } })).toBe(false); // 확정하고 자리만 봐 달라고 알리는 것
    expect(review({ ...lock, seatToldAtMs: START })).toBe(true); // 자리가 없다고 알렸다는 것만 남음
    expect(review({ ...lock, stages: { slot: { state: 'completed', code: 'SLOT_FULL_AT_CAPTURE' } } })).toBe(false);
  });

  it('할인 한도 때문에 멈춘 예약을 운영자가 받으면, 손님이 다시 확인할 때 확정이라고 한다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    h.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    paypal.replies = ['timeout-after'];
    await pay();
    await runSweep(5);
    expect((await pay({ body: { reconcile: true } })).body.bookingStatus).toBe('PAYMENT_REVIEW');
    expect((await accept()).status).toBe(200);
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    expect(get(LOCK)).toMatchObject({ finalized: true, promoStageUnknown: false });
    expect(seats()).toBe(2);
    expect(h.refund).not.toHaveBeenCalled();
    expect(h.alert).toHaveBeenCalledTimes(1);
  });

  it('할인 코드를 세기 전에 끊긴 예약을 손님이 이어서 끝내면 전처럼 한 번 센다', async () => {
    h.db.__patch(`paypal_order_snapshots/${ID}`, { appliedDiscount: { promoCode: 'EARLY50' } });
    await pay({ dies: () => !!get(`bookings/${ID}`) });
    at(5);
    expect((await pay({ body: { reconcile: true } })).status).toBe(200);
    expect(h.promo).toHaveBeenCalledTimes(1);
  });

  it('장바구니: 심사 중이던 결제의 예약이 모두 취소됐어도, PayPal 을 보기 전에는 닫지 않는다', async () => {
    paypal.captureStatus = 'PENDING';
    await pay({ handler: captureCart, id: CART, headers: { cookie: checkoutCookie('cart', CART, newCheckoutCapability().secret).split(';')[0] }, dies: () => !!get(`bookings/${CART}__L2`) });
    for (const id of ['L1', 'L2']) h.db.__patch(`bookings/${CART}__${id}`, { status: 'CANCELED' });
    paypal.down = true;
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(get(`used_paypal_orders/${CART}`).finalized).not.toBe(true);
    paypal.down = false; paypal.captureStatus = 'REFUNDED';
    await runSweep(10);
    expect(get(`used_paypal_orders/${CART}`)).toMatchObject({ finalized: true, finalOutcome: 'booking_stopped' });
  });

  it.each(['single', 'cart'])('받은 결제의 예약이 취소된 뒤에는 PayPal 접속이 안 돼도 주문을 끝낸다(%s)', async (flow) => {
    const isCart = flow === 'cart';
    const id = isCart ? CART : ID;
    const ids = isCart ? [`${CART}__L1`, `${CART}__L2`] : [ID];
    await pay({ handler: isCart ? captureCart : capture, id, headers: { cookie: isCart ? checkoutCookie('cart', CART, newCheckoutCapability().secret).split(';')[0] : cookie }, dies: () => !!get(`bookings/${ids[ids.length - 1]}`) });
    for (const one of ids) h.db.__patch(`bookings/${one}`, { status: 'CANCELED', refundID: 'RF-1' });
    paypal.tokenDown = true;
    expect(await runSweep(5)).toEqual({ booking_stopped: 1 });
    expect(get(`used_paypal_orders/${id}`)).toMatchObject({ finalized: true, finalOutcome: 'booking_stopped' });
  });

  it('원화만 적힌 일부 환불: 1%만 모자라도 끝났으면 더 올 것처럼 말하지 않고, 아직 돌려주는 중이면 끝났다고 하지 않는다', () => {
    const lock = { captureVerified: { amountMinor: 7692, currency: 'USD' } };
    const as = (booking: Record<string, unknown>) => closedAsOf({ amountKRW: 100000, ...booking }, lock);
    expect(as({ status: 'CANCELED', refundedAmount: 99000, refundID: 'R1' })).toBe('cancelled');
    expect(as({ status: 'CANCELED', refundedAmount: 99000, refundedKRWTotal: 99000, lastRefundStatus: 'COMPLETED', lastRefundId: 'R1' })).toBe('cancelled');
    expect(as({ status: 'CANCELLED', refundedAmount: 99000, refundOpen: false, lastRefundStatus: 'PENDING', lastRefundId: 'R1' })).toBe('refunding');
    expect(as({ status: 'CANCELED', refundedAmount: 100000, refundID: 'R1' })).toBe('refunding');
    expect(as({ status: 'REFUND_PENDING', refundStatus: 'PENDING', refundedAmount: 40000, refundID: 'R1' })).toBe('refunding');
  });

  it('할인 한도 자동환불의 영수증을 받은 답은 다시 물어도 그대로다', async () => {
    await pay();
    h.db.__patch(`bookings/${ID}`, { status: 'REFUNDED', refundID: 'RF-1' });
    const told = { ...get(LOCK), finalResponse: { status: 409, body: { code: 'PROMO_LIMIT_EXCEEDED', paymentStatus: 'REFUNDED', refundID: 'RF-1' } } };
    expect(await answerFromBooking({ db: h.db, orderID: ID, flow: 'single', lock: told })).toBeNull();
  });

  it('자리가 없어 멈춘 예약을 받을 때도, 그 사이 난 자리를 다른 손님이 결제하는 중이면 가져가지 않는다', async () => {
    h.db.__set(SEATS, { slot_bookings: { s1: 9 }, slot_pending: {} });
    await pay();
    h.db.__set(SEATS, { ...get(SEATS), slot_bookings: { s1: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: until(9) } } } });
    expect(await accept()).toMatchObject({ status: 409, body: { code: 'SEAT_HELD' } });
    expect(seats()).toBe(8);
    at(10);
    expect((await accept()).status).toBe(200);
    expect(seats()).toBe(10);
  });

  it('"자리 없음"으로 적은 뒤 자리가 나서 스윕이 끝내면 그 표시도 지운다(손님 화면이 처리 중에 남지 않는다)', async () => {
    await waitForB();
    h.db.__patch(`bookings/${ID}`, { seatUnconfirmed: true, checksPending: false });
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    expect(get(`bookings/${ID}`)).toMatchObject({ seatUnconfirmed: false, checksPending: false });
  });

  it('PayPal 이 거절한 결제는 다시 물어도 "결제 받음"이라고 하지 않는다', async () => {
    paypal.captureStatus = 'DECLINED';
    expect(await pay()).toMatchObject({ status: 202, body: { paymentStatus: 'NOT_CAPTURED' } });
    expect(lockPaymentStatus(get(LOCK))).toBe('CAPTURE_UNKNOWN');
    expect(recoveryHeadline({ orderID: ID, flow: 'single', paymentStatus: 'NOT_CAPTURED', review: true } as any, 'ko')).toBe(recoveryHeadline({ orderID: ID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN' } as any, 'ko'));
  });

  it('장바구니: 앞줄이 자리를 기다려도 뒷줄은 바로 확정한다', async () => {
    const c = newCheckoutCapability();
    const lines = get(`cart_orders/${CART}`).lines;
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest, lines: [
      { ...lines[0], booking: { ...lines[0].booking, slotLockKey: 'PRELOCK-A1' } },
      { ...lines[1], booking: { ...lines[1].booking, tourSlotId: 's2', slotLockKey: 'PRELOCK-A2' } }] });
    h.db.__set(SEATS, { slot_bookings: { s1: 8, s2: 8 }, slot_pending: { s1: { 'PRELOCK-B': { count: 2, expiresAt: until(9) } } } });
    const headers = { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] };
    expect((await pay({ handler: captureCart, id: CART, headers })).body.reviewReason).toBe('seat_wait');
    expect(get(SEATS).slot_bookings).toEqual({ s1: 8, s2: 10 });
    expect(await runSweep(10)).toEqual({ confirmed: 1 });
    expect(get(SEATS).slot_bookings).toEqual({ s1: 10, s2: 10 });
    expect(h.alert).not.toHaveBeenCalled();
  });

  it('장바구니: 한 줄은 자리가 없고 다음 줄은 기다리는 중이어도, 이미 간 알림을 또 보내지 않는다', async () => {
    const c = newCheckoutCapability();
    const lines = get(`cart_orders/${CART}`).lines;
    h.db.__patch(`cart_orders/${CART}`, { recoveryDigest: c.digest, lines: [
      { ...lines[0], booking: { ...lines[0].booking, slotLockKey: 'PRELOCK-A1' } },
      { ...lines[1], booking: { ...lines[1].booking, tourSlotId: 's2', slotLockKey: 'PRELOCK-A2' } }] });
    h.db.__set(SEATS, { slot_bookings: { s1: 9, s2: 8 }, slot_pending: { s2: { 'PRELOCK-B': { count: 2, expiresAt: until(9) } } } });
    const headers = { cookie: checkoutCookie('cart', CART, c.secret).split(';')[0] };
    expect(await pay({ handler: captureCart, id: CART, headers })).toMatchObject({ status: 202, body: { reviewReason: 'seat_wait' } });
    expect(h.alert).toHaveBeenCalledTimes(1);
    await runSweep(10);
    await runSweep(20);
    expect(h.alert).toHaveBeenCalledTimes(1);
    expect(get(SEATS).slot_bookings).toEqual({ s1: 9, s2: 10 });
  });
});

it('겹치는 알림을 앱에만 보내도, 다른 예약·주문 번호가 있어야 비교할 수 있는 결제 알림은 텔레그램에 남는다', async () => {
  const { startOwnerAlert } = await import('../../api/_shared/owner-alerts.js') as any;
  const { paymentAlertText } = await import('../../api/_shared/payment-alert-text.js') as any;
  const says = async (name: string, facts: string[][]) => (await startOwnerAlert('payment_issue', {
    env: { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production' },
    loadDb: async () => ({ collection: () => ({ add: async () => ({ id: 'row' }) }) }), text: paymentAlertText(name, { ref: 'CT-1', facts }),
  })).says;
  expect(await says('paidTwice', [['다른 예약', 'CT-2']])).toBe(false);
  expect(await says('paymentUnknownPaidAgain', [['다른 주문', 'ORDER-2']])).toBe(false);
  // 예약 하나로 할 일이 정해지는 알림은 앱만으로 충분하다.
  for (const name of ['seatFull', 'seatClosed', 'paidMoneyGone', 'afterPaymentStuck']) expect(await says(name, []), name).toBe(true);
});
