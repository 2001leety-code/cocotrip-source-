/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore/PayPal 대역 스캐폴딩. */
/**
 * 끝나지 않은 환불을 사이트가 스스로 끝낸다 (refund-settle-sweep, 2026-12-25).
 * 진짜 cancelBooking · paypal-refund · 스윕을 이어 돌리고, 가짜 PayPal 은 실제처럼 기억한다:
 *   같은 PayPal-Request-Id 는 처음 환불을 그대로 돌려주고, 답이 끊겨도 환불은 나갔을 수 있다.
 * 잠그는 것: 돈은 많아야 한 번 · 확인 못 하면 보내지 않음 · 끝난 일은 알리지 않음 · 못 끝낸 일은 꼭 한 번 알림.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const h = vi.hoisted(() => ({
  db: null as any,
  alert: vi.fn<(alert: any) => Promise<any>>(async () => ({ ok: true, alerted: true })),
  notify: vi.fn<(channel: string, text: string) => Promise<any>>(async () => ({ ok: true })),
  mail: vi.fn<(mail: any) => Promise<any>>(async () => undefined),
  seat: vi.fn<(args: any) => Promise<any>>(async () => ({ ok: true, released: true })),
  sentry: vi.fn(async () => undefined),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async (req: any) => (req.bad ? { ok: false, status: 401, error: 'no' } : { ok: true, source: 'test' }) }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'guest@example.invalid', uid: 'u1', emailVerified: true }) }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'admin@example.invalid', uid: 'admin1' }) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: h.alert }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: h.notify }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: h.mail }));
vi.mock('../../api/_shared/slot-capacity.js', () => ({ releaseSlotForCanceledOrder: h.seat }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: h.sentry }));

const { default: cancel } = await import('../../api/cancelBooking.js') as any;
const { default: admin } = await import('../../api/admin-booking-action.js') as any;
const { default: sweep, lookUpRefund } = await import('../../api/_crons/refund-settle-sweep.js') as any;

const ID = 'ORD-1';
const PATH = `bookings/${ID}`;
const START = Date.parse('2026-12-25T03:00:00Z');
const MINUTE = 60_000;
type Reply = 'ok' | 'busy' | 'timeout-after' | 'timeout-before' | '503-after' | '503-before' | 'refused' | 'pending';
/** 가짜 PayPal: 환불은 키로 한 번만 만들어진다. */
const paypal = {
  refunds: [] as any[], byKey: new Map<string, any>(), posts: [] as { key: string; body: string }[],
  replies: [] as Reply[], lookupDown: false, captureKnown: true, orderGone: false, captureDown: false, captureUSD: '100.00', seq: 0,
  reset() { this.refunds = []; this.byKey = new Map(); this.posts = []; this.replies = []; this.lookupDown = false; this.captureKnown = true; this.orderGone = false; this.captureUSD = '100.00'; this.captureDown = false; this.seq = 0; },
  make(value: string, status = 'COMPLETED') {
    const refund = { id: `RF-${(this.seq += 1)}`, status, amount: { value, currency_code: 'USD' } };
    this.refunds.push(refund);
    return refund;
  },
  /** 실제로 손님에게 나간 돈 */
  paidOut() { return this.refunds.filter((r) => ['COMPLETED', 'PENDING'].includes(r.status)).reduce((sum, r) => sum + Number(r.amount.value), 0); },
};
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });

async function fakeFetch(url: any, init: any = {}) {
  const path = String(url).replace('https://api-m.paypal.com', '');
  if (path === '/v1/oauth2/token') return json(200, { access_token: 't' });
  if (path === `/v2/payments/captures/CAP-1/refund`) {
    const key = init.headers['PayPal-Request-Id'];
    paypal.posts.push({ key, body: init.body });
    const reply = paypal.replies.shift() || 'ok';
    if (reply === 'timeout-before') throw timeout();
    if (reply === '503-before') return json(503, {});
    if (reply === 'busy') return json(429, { name: 'RATE_LIMIT_REACHED' });
    if (reply === 'refused') return json(422, { name: 'UNPROCESSABLE_ENTITY', message: 'INSUFFICIENT_FUNDS' });
    if (!paypal.byKey.has(key)) {
      const amount = JSON.parse(init.body).amount;
      paypal.byKey.set(key, paypal.make(amount ? amount.value : '100.00', reply === 'pending' ? 'PENDING' : 'COMPLETED'));
    }
    if (reply === 'timeout-after') throw timeout();
    if (reply === '503-after') return json(503, {});
    return json(201, paypal.byKey.get(key));
  }
  if (paypal.lookupDown || (paypal.captureDown && path.includes('/captures/'))) throw timeout();
  if (path === `/v2/checkout/orders/${ID}` && paypal.orderGone) return json(404, { name: 'RESOURCE_NOT_FOUND' });
  if (path === `/v2/checkout/orders/${ID}` || path === '/v2/payments/captures/CAP-1') {
    const live = paypal.refunds.filter((r) => r.status === 'COMPLETED');
    const sum = live.reduce((n, r) => n + Number(r.amount.value), 0);
    const amount = { value: paypal.captureUSD, currency_code: 'USD' };
    const status = sum >= Number(paypal.captureUSD) ? 'REFUNDED' : sum > 0 ? 'PARTIALLY_REFUNDED' : 'COMPLETED';
    if (path.includes('/captures/')) return json(200, { id: 'CAP-1', status, amount });
    return json(200, { id: ID, purchase_units: [{ payments: { captures: paypal.captureKnown ? [{ id: 'CAP-1', status, amount }] : [], ...(paypal.refunds.length ? { refunds: paypal.refunds } : {}) } }] });
  }
  const one = path.match(/^\/v2\/payments\/refunds\/(.+)$/);
  if (one) return json(200, paypal.refunds.find((r) => r.id === one[1]));
  throw new Error(`OFFLINE: unexpected ${path}`);
}

const booking = () => h.db.__get(PATH);
const alertNames = () => h.alert.mock.calls.map(([a]: any) => a.key);
const dispatchNotices = () => h.notify.mock.calls.filter(([channel]: any) => channel === 'dispatch').length;
const at = (minutes: number) => vi.setSystemTime(START + minutes * MINUTE);

async function askCancel() {
  const out = { status: 0, body: null as any };
  await cancel({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { bookingID: ID, reason: 'plans changed' } },
    { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
  await new Promise((resolve) => setImmediate(resolve)); // 응답 뒤에 맡긴 메일·마감
  await new Promise((resolve) => setImmediate(resolve));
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
  h.alert.mockResolvedValue({ ok: true, alerted: true }); h.seat.mockResolvedValue({ ok: true, released: true }); h.mail.mockResolvedValue(undefined); h.notify.mockResolvedValue({ ok: true });
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('PAYPAL_CLIENT_ID', 'x'); vi.stubEnv('PAYPAL_CLIENT_SECRET', 'y');
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  paypal.reset();
  h.db = createFakeFirestore({ [PATH]: {
    orderID: ID, bookingRef: ID, userEmail: 'guest@example.invalid', status: 'CONFIRMED', captureID: 'CAP-1', productType: 'airport-pickup',
    tourDate: '2099-12-31', tourTime: '10:00', amountUSD: '100.00', amountKRW: 143000, currency: 'USD', paypalEnvironment: 'live',
  } });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('평소 취소', () => {
  it('한 번에 끝나면 스윕이 볼 것이 없다', async () => {
    expect((await askCancel()).status).toBe(200);
    expect(booking()).toMatchObject({ status: 'CANCELED', refundOpen: false });
    expect(await runSweep(5)).toEqual({});
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(paypal.posts).toHaveLength(1);
  });
});

describe('환불 답이 끊겼을 때', () => {
  it('QR 송금처럼 받은 돈이 청구액과 조금 달라도($99.60) 받은 돈 전부면 전액 환불이다', async () => {
    h.db.__patch(PATH, { receivedUSD: 99.6 });
    paypal.captureUSD = '99.60';
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.make('99.60');
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ status: 'CANCELED', refundOpen: false });
    expect(alertNames()).toEqual([]);
  });

  it.each<[string, Reply, number]>([
    ['환불은 나갔는데 답만 끊김(시간 초과)', 'timeout-after', 1],
    ['환불은 나갔는데 답이 503', '503-after', 1],
    ['환불이 안 나가고 끊김(시간 초과)', 'timeout-before', 2],
    ['환불이 안 나가고 503', '503-before', 2],
  ])('%s → 스윕이 끝내고 알림은 없다. 돈은 한 번만 나간다', async (_name, reply, posts) => {
    paypal.replies = [reply];
    expect((await askCancel()).status).toBe(202);
    expect(booking().status).toBe('REFUND_UNKNOWN');
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({
      status: 'CANCELED', refundID: 'RF-1', refundStatus: 'COMPLETED', refundedUSD: '100.00', refundedAmount: 143000, refundPercent: 100,
      canceledReason: 'plans changed', refundOpen: false, fullRefundProof: { captureID: 'CAP-1', amountMinor: 10000, refundIDs: ['RF-1'], environment: 'live' },
    });
    expect(paypal.paidOut()).toBe(100);
    expect(paypal.posts).toHaveLength(posts);
    expect(new Set(paypal.posts.map((p) => `${p.key}|${p.body}`)).size).toBe(1); // 다시 보낼 때 키도 본문도 같다
    expect(h.seat).toHaveBeenCalledTimes(1);
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(dispatchNotices()).toBe(1); // 기사님께 배차 취소가 간다
    expect(alertNames()).toEqual([]);
    expect(await runSweep(10)).toEqual({}); // 다시 돌아도 할 일이 없다
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('취소하던 함수가 환불 뒤에 죽어 CANCELING 으로 남아도 끝낸다', async () => {
    await askCancel();
    h.db.__patch(PATH, { status: 'CANCELING', refundID: undefined, refundStatus: undefined, refundOpen: true, refundRequest: { ...booking().refundRequest, noticed: undefined, mailed: undefined, seatDone: undefined } });
    h.mail.mockClear();
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ status: 'CANCELED', refundID: 'RF-1', refundOpen: false });
    expect(paypal.paidOut()).toBe(100);
    expect(paypal.posts).toHaveLength(1);
  });

  it('요청한 지 2분이 안 됐으면 손대지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    expect(await runSweep(1)).toEqual({ 'too-early': 1 });
    expect(paypal.posts).toHaveLength(1);
  });

  it('PayPal 을 볼 수 없으면 보내지 않고 기다리다, 20분 뒤 한 번만 알린다. 살아나면 보기만 해서 끝낸다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    paypal.lookupDown = true;
    for (const minute of [5, 10, 15]) expect(await runSweep(minute)).toEqual({ waiting: 1 });
    expect(alertNames()).toEqual([]);
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    expect(await runSweep(25)).toEqual({ waiting: 1 });
    expect(await runSweep(30)).toEqual({}); // 알린 뒤에는 한 시간에 한 번만 본다
    expect(alertNames()).toEqual([`refund-outcome-unknown-${ID}`]);
    expect(paypal.posts).toHaveLength(1);
    paypal.lookupDown = false;
    expect(await runSweep(90)).toEqual({ finished: 1 });
    expect(booking().status).toBe('CANCELED');
    expect(paypal.paidOut()).toBe(100);
  });

  it('운영자에게 알린 뒤에는 환불을 다시 보내지 않는다 — 손으로 한 환불을 찾아 맞춘다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.lookupDown = true;
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    paypal.lookupDown = false;
    expect(await runSweep(25)).toEqual({ waiting: 1 });
    expect(paypal.posts).toHaveLength(1);
    paypal.make('100.00'); // 운영자가 PayPal 화면에서 환불
    expect(await runSweep(100)).toEqual({ finished: 1 });
    expect(paypal.posts).toHaveLength(1);
    expect(paypal.paidOut()).toBe(100);
  });

  it('요청한 지 하루가 지났으면(스윕이 멈춰 있었으면) 다시 보내지 않고 알린다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    expect(await runSweep(24 * 60)).toEqual({ alerted: 1 });
    expect(paypal.posts).toHaveLength(1);
  });

  it('PayPal 이 거절하면 20분까지 다시 해 보고, 안 되면 환불 실패로 두고 알린다', async () => {
    paypal.replies = ['timeout-before', 'refused', 'refused'];
    await askCancel();
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(await runSweep(20)).toEqual({ 'refund-failed': 1 });
    expect(booking()).toMatchObject({ status: 'REFUND_FAILED', refundStatus: 'FAILED', refundOpen: false });
    expect(alertNames()).toEqual([`refund-outcome-unknown-failed-${ID}`]);
    expect(paypal.paidOut()).toBe(0);
    expect(h.mail).not.toHaveBeenCalled();
    expect(await runSweep(25)).toEqual({});
  });

  it.each([['다른 금액의 환불', ['40.00']], ['환불이 두 건', ['100.00', '5.00']]])('PayPal 에 %s 있으면 적지도 보내지도 않고 사람에게 넘긴다', async (_n, amounts) => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    for (const amount of amounts) paypal.make(amount);
    expect(await runSweep(5)).toEqual({ odd: 1 });
    expect(paypal.posts).toHaveLength(1);
    expect(booking()).toMatchObject({ status: 'REFUND_UNKNOWN', refundOpen: false });
    expect(h.alert.mock.calls[0][0].message).toContain('환불된 금액이 결제한 금액과 달라요');
  });

  it('알림이 안 갔으면 닫지 않고, 갈 때까지 다시 알린다(거절·다른 금액·결과 모름)', async () => {
    const failed = { ok: false, alerted: false };
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.lookupDown = true;
    h.alert.mockResolvedValueOnce(failed);
    expect(await runSweep(20)).toEqual({ 'alert-not-sent': 1 });
    h.alert.mockResolvedValueOnce({ ok: true, alerted: false, throttled: true }); // 5분 묶음에 걸린 것도 간 것이 아니다
    expect(await runSweep(25)).toEqual({ 'alert-not-sent': 1 });
    expect(await runSweep(30)).toEqual({ alerted: 1 });
    paypal.lookupDown = false;
    paypal.make('40.00');
    h.alert.mockResolvedValueOnce(failed);
    expect(await runSweep(95)).toEqual({ 'alert-not-sent': 1 });
    expect(await runSweep(160)).toEqual({ odd: 1 });
    expect(booking().refundOpen).toBe(false);
    expect(alertNames().at(-1)).toBe(`refund-outcome-unknown-odd-${ID}`); // "아직 몰라요" 알림과 묶이지 않는 이름
  });

  it('환불이 거절됐는데 알림이 안 가도 예약에는 먼저 적는다(손님 화면이 "처리 중"으로 남지 않게). 알림은 갈 때까지 다시', async () => {
    paypal.replies = ['timeout-before', 'refused', 'refused'];
    await askCancel();
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(20)).toEqual({ 'alert-not-sent': 1 });
    expect(booking()).toMatchObject({ status: 'REFUND_FAILED', refundOpen: true });
    expect(await runSweep(25)).toEqual({ 'refund-failed': 1 });
    expect(booking().refundOpen).toBe(false);
    expect(paypal.posts.length).toBeLessThanOrEqual(3); // 알림만 다시 간다
    expect(await runSweep(30)).toEqual({});
  });

  it('예약엔 $100, 실제 결제는 $100.50 인데 $100 만 돌아갔으면(일부 환불) 전액 환불로 끝내지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.captureUSD = '100.50';
    paypal.make('100.00');
    expect(await runSweep(5)).toEqual({ odd: 1 });
    expect(booking().status).toBe('REFUND_UNKNOWN');
    expect(h.seat).not.toHaveBeenCalled();
    expect(h.mail).not.toHaveBeenCalled();
  });

  it('다시 보낸 환불을 거절한 까닭이 "이미 처리 중"이면 그 환불을 바로 적고, 나중에 실패하면 알아챈다', async () => {
    paypal.replies = ['timeout-before', 'refused'];
    await askCancel();
    const real = fetch; // 거절과 동시에 다른 환불(처리 중)이 보이기 시작한다
    vi.stubGlobal('fetch', async (url: any, init: any) => { const r = await real(url, init); if (String(url).endsWith('/refund') && !paypal.refunds.length) paypal.make('100.00', 'PENDING'); return r; });
    expect(await runSweep(20)).toEqual({ pending: 1 });
    expect(booking()).toMatchObject({ status: 'CANCELED', refundID: 'RF-1', refundStatus: 'PENDING' });
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(90)).toEqual({ 'refund-failed': 1 });
    expect(booking().status).toBe('REFUND_FAILED');
  });

  it('실패를 알리는 사이 새 환불이 성공하면 뒤처리를 닫지 않고 이어서 끝낸다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    paypal.refunds[0].status = 'FAILED';
    h.alert.mockImplementationOnce(async () => {
      const again = paypal.make('100.00');
      h.db.__patch(PATH, { status: 'REFUNDED', lastRefundId: again.id });
      return { ok: true, alerted: true };
    });
    await runSweep(5);
    expect(booking()).toMatchObject({ status: 'REFUNDED', refundOpen: true });
    expect(await runSweep(10)).toEqual({ finished: 1 });
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(h.seat).toHaveBeenCalledTimes(1);
  });

  it('실제 결제가 예약 금액과 다르면($40 결제가 "환불됨") 전액 환불로 적지 않고, 알림이 못 가도 다시 보내지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.captureUSD = '40.00';
    paypal.orderGone = true;
    paypal.make('40.00');
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(5)).toEqual({ 'alert-not-sent': 1 });
    expect(booking().status).toBe('REFUND_UNKNOWN');
    paypal.refunds = []; // 다음에 볼 때 답이 달라져도
    await runSweep(10);
    expect(paypal.posts).toHaveLength(1);
    expect(h.mail).not.toHaveBeenCalled();
  });

  it('PayPal 이 잠깐 막힌 답(429)만 주면 환불 실패로 적지 않는다', async () => {
    paypal.replies = ['timeout-before', 'busy', 'ok'];
    await askCancel();
    expect(await runSweep(20)).toEqual({ alerted: 1 });
    expect(booking().status).toBe('REFUND_UNKNOWN');
  });

  it.each<Reply>(['timeout-after', 'timeout-before'])('오래된 주문이라 PayPal 이 주문을 못 찾아도(404) 결제 번호로 보고 끝낸다 — %s', async (reply) => {
    paypal.replies = [reply];
    await askCancel();
    paypal.orderGone = true;
    expect(await runSweep(5)).toEqual({ finished: 1 });
    // 결제가 "환불됨"이면 돈은 모두 돌아갔다 — 다시 보내지 않고, 번호를 모른 채 끝낸다. "환불 실패"로 적지도 않는다.
    expect(booking()).toMatchObject({ status: 'CANCELED', refundStatus: 'COMPLETED', ...(reply === 'timeout-before' ? { refundID: 'RF-1' } : {}) });
    expect(paypal.posts).toHaveLength(reply === 'timeout-after' ? 1 : 2);
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(h.alert).not.toHaveBeenCalled();
    expect(paypal.paidOut()).toBe(100);
  });

  it('주문에서 우리 결제를 못 찾으면 환불하지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.captureKnown = false;
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(paypal.posts).toHaveLength(1);
  });
});

describe('PayPal 소식(웹훅)과 겹칠 때', () => {
  it('답이 끊긴 사이 웹훅이 REFUNDED 를 적었으면 그 기록을 두고, 빠진 배차 취소·메일만 보낸다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED', refundedBySource: 'webhook', lastRefundId: 'RF-1' });
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ status: 'REFUNDED', refundedBySource: 'webhook', refundOpen: false });
    expect(dispatchNotices()).toBe(1);
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(alertNames()).toEqual([]);
  });

  it('스윕이 PayPal 을 보는 동안 웹훅이 먼저 적어도 덮지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    const real = globalThis.fetch as any;
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/checkout/orders/')) h.db.__patch(PATH, { status: 'REFUNDED' });
      return real(url, init);
    }));
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking().status).toBe('REFUNDED');
  });

  it('웹훅이 REFUNDED 를 적었어도 PayPal 이 아직 처리 중이면 자리를 풀지 않는다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED', lastRefundId: 'RF-1' });
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(h.seat).not.toHaveBeenCalled();
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(70)).toEqual({ 'refund-failed': 1 });
    expect(booking().status).toBe('REFUND_FAILED');
    expect(alertNames()).toEqual([`refund-outcome-unknown-failed-${ID}`]);
  });

  it('스윕이 보는 사이 웹훅이 환불 실패를 적었으면 자리도 메일도 건드리지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    const real = globalThis.fetch as any;
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/checkout/orders/')) h.db.__patch(PATH, { status: 'REFUND_FAILED', refundStatus: 'FAILED' });
      return real(url, init);
    }));
    expect(await runSweep(5)).toEqual({ 'changed-meanwhile': 1 });
    expect(h.seat).not.toHaveBeenCalled();
    expect(h.mail).not.toHaveBeenCalled();
    expect(await runSweep(10)).toEqual({ closed: 1 });
  });

  it('그 사이 관리자가 일부만 환불했으면, 전액으로 보고 자리·메일을 처리하지 않고 한 번 알린다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    paypal.make('40.00');
    h.db.__patch(PATH, { status: 'REFUNDED', refundID: 'RF-1', refundStatus: 'COMPLETED', refundedByAdminUid: 'admin' });
    expect(await runSweep(5)).toEqual({ odd: 1 });
    expect(h.seat).not.toHaveBeenCalled();
    expect(h.mail).not.toHaveBeenCalled();
    expect(alertNames()).toEqual([`refund-outcome-unknown-odd-${ID}`]);
    expect(await runSweep(10)).toEqual({});
    expect(paypal.paidOut()).toBe(40);
  });

  it('예약에는 환불로 적혔는데 PayPal 에 그 환불이 없으면 20분 뒤 한 번 알리고, 메일은 보내지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED' });
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(await runSweep(20)).toEqual({ pending: 1 });
    expect(await runSweep(81)).toEqual({ pending: 1 });
    expect(alertNames()).toEqual([`refund-outcome-unknown-${ID}`]);
    expect(h.mail).not.toHaveBeenCalled();
    expect(paypal.posts).toHaveLength(1); // 이미 환불이라고 적힌 예약에 다시 보내지 않는다
  });

  it('결제가 여러 번 있는 주문에서는 이 결제의 환불만 센다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    const up = (id: string) => [{ rel: 'up', href: `https://api-m.paypal.com/v2/payments/captures/${id}` }];
    const order = (links: any) => ({ id: ID, purchase_units: [{ payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' } }, { id: 'CAP-2', status: 'REFUNDED' }], refunds: [{ id: 'RF-X', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' }, links }] } }] });
    const request = booking().refundRequest;
    vi.stubGlobal('fetch', vi.fn(async (url: any) => (String(url).includes('oauth2') ? json(200, { access_token: 't' }) : json(200, order(up('CAP-2'))))));
    expect(await lookUpRefund({ orderID: ID, booking: booking(), request })).toMatchObject({ state: 'none' });
    vi.stubGlobal('fetch', vi.fn(async (url: any) => (String(url).includes('oauth2') ? json(200, { access_token: 't' }) : json(200, order(up('CAP-1'))))));
    expect(await lookUpRefund({ orderID: ID, booking: booking(), request })).toMatchObject({ state: 'refunded' });
    vi.stubGlobal('fetch', vi.fn(async (url: any) => (String(url).includes('oauth2') ? json(200, { access_token: 't' }) : json(200, order(undefined)))));
    expect(await lookUpRefund({ orderID: ID, booking: booking(), request })).toMatchObject({ state: 'unknown' });
  });

  it('두 스윕이 겹쳐도 환불·메일은 한 번이다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    at(5);
    const res = () => { const r = { status: () => r, json: () => r } as any; return r; };
    await Promise.all([sweep({}, res()), sweep({}, res())]);
    expect(paypal.paidOut()).toBe(100);
    expect(paypal.posts).toHaveLength(2);
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
});

describe('PayPal 이 처리 중(PENDING)이라고 한 환불', () => {
  it('끝나기 전에는 손님께 환불 메일을 보내지 않고, 끝나면 한 번 보낸다', async () => {
    paypal.replies = ['pending'];
    const out = await askCancel();
    expect(out.body.data.refundPending).toBe(true);
    expect(h.mail).not.toHaveBeenCalled();
    await runSweep(5);
    expect(h.mail).not.toHaveBeenCalled();
    paypal.refunds[0].status = 'COMPLETED';
    expect(await runSweep(70)).toEqual({ finished: 1 });
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('웹훅이 REFUNDED 만 적고 환불 번호가 없으면, PayPal 에서 끝난 것을 볼 때까지 자리도 메일도 두고 본다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED', refundID: undefined, refundStatus: undefined });
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(h.seat).not.toHaveBeenCalled();
    expect(h.mail).not.toHaveBeenCalled();
    paypal.refunds[0].status = 'COMPLETED';
    expect(await runSweep(70)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ refundID: 'RF-1', refundStatus: 'COMPLETED' });
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('끝날 때까지 한 시간마다 보고, 끝나면 자리를 푼다. 알림은 없다', async () => {
    paypal.replies = ['pending'];
    expect((await askCancel()).status).toBe(200);
    expect(booking()).toMatchObject({ status: 'CANCELED', refundStatus: 'PENDING', refundOpen: true });
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(await runSweep(10)).toEqual({});
    expect(h.seat).not.toHaveBeenCalled();
    paypal.refunds[0].status = 'COMPLETED';
    expect(await runSweep(70)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ refundStatus: 'COMPLETED', refundOpen: false, fullRefundProof: { refundIDs: ['RF-1'] } });
    expect(h.seat).toHaveBeenCalledTimes(1);
    expect(h.mail).toHaveBeenCalledTimes(1); // 끝난 것을 본 뒤에
    expect(alertNames()).toEqual([]);
  });

  it('실패로 바뀌면 환불 실패로 두고 알린다 — 자리는 그대로', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(5)).toEqual({ 'refund-failed': 1 });
    expect(booking()).toMatchObject({ status: 'REFUND_FAILED', refundOpen: false });
    expect(alertNames()).toEqual([`refund-outcome-unknown-failed-${ID}`]);
    expect(h.seat).not.toHaveBeenCalled();
  });

  it('웹훅이 먼저 REFUNDED 만 적었어도 처리 중인 환불 번호를 적어 두고, 나중에 실패하면 알아챈다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED', refundID: undefined, refundStatus: undefined });
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(booking().refundRequest.refundID).toBe('RF-1');
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(70)).toEqual({ 'refund-failed': 1 });
    expect(booking()).toMatchObject({ status: 'REFUND_FAILED', refundOpen: false });
    expect(alertNames()).toEqual([`refund-outcome-unknown-failed-${ID}`]);
  });

  it('첫 환불이 실패해 운영자가 다시 환불했으면(웹훅이 새 번호를 적음) 새 환불을 보고 끝낸다 — "실패"로 되돌리지 않는다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    expect(await runSweep(5)).toEqual({ pending: 1 });
    paypal.refunds[0].status = 'FAILED';
    const again = paypal.make('100.00');
    h.db.__patch(PATH, { status: 'REFUNDED', lastRefundId: again.id });
    expect(await runSweep(70)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ status: 'REFUNDED', refundStatus: 'COMPLETED', refundOpen: false });
    expect(alertNames()).toEqual([]);
  });

  it('환불이 끝난 것은 봤는데 결제 조회만 한 번 막히면 알리지 않고 다음에 끝낸다. 또 막히면 알린다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    paypal.refunds[0].status = 'COMPLETED';
    paypal.captureDown = true;
    expect(await runSweep(70)).toEqual({ pending: 1 });
    expect(h.alert).not.toHaveBeenCalled();
    await runSweep(75);
    expect(alertNames()).toEqual([`refund-outcome-unknown-${ID}`]);
    paypal.captureDown = false;
    expect(await runSweep(140)).toEqual({ finished: 1 });
  });

  it('7일이 지나도 처리 중이면 한 번 알린다', async () => {
    paypal.replies = ['pending'];
    await askCancel();
    expect(await runSweep(7 * 24 * 60)).toEqual({ pending: 1 });
    expect(await runSweep(8 * 24 * 60)).toEqual({ pending: 1 });
    expect(alertNames()).toEqual([`refund-pending-observed-${ID}`]);
    expect(await runSweep(40 * 24 * 60)).toEqual({ pending: 1 }); // 조용히 포기하지 않는다
    expect(booking().refundOpen).toBe(true);
  });
});

describe('환불 뒤에 남은 일', () => {
  it('자리를 못 풀었으면 다시 풀고, 풀리면 알리지 않는다', async () => {
    h.seat.mockRejectedValueOnce(new Error('firestore blip'));
    expect((await askCancel()).status).toBe(200);
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(h.seat).toHaveBeenCalledTimes(2);
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(dispatchNotices()).toBe(1);
    expect(alertNames()).toEqual([]);
  });

  it('자리를 20분 넘게 못 풀면 한 번 알린다', async () => {
    h.seat.mockRejectedValue(new Error('firestore down'));
    await askCancel();
    for (const minute of [5, 20, 25]) expect(await runSweep(minute)).toEqual({ waiting: 1 });
    expect(alertNames()).toEqual([`slot-release-failed-${ID}`]);
  });

  it('메일을 보내기 전에 실패했으면 다시 보내고, 갔는지 모르면 다시 보내지 않는다', async () => {
    h.mail.mockRejectedValueOnce(Object.assign(new Error('quota'), { preSend: true }));
    await askCancel();
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(h.mail).toHaveBeenCalledTimes(2);

    h.db.__patch(PATH, { status: 'CONFIRMED', refundOpen: undefined, refundRequest: undefined });
    paypal.reset(); h.mail.mockClear();
    h.mail.mockRejectedValueOnce(new Error('smtp socket closed'));
    await askCancel();
    expect(await runSweep(20)).toEqual({});
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
});

describe('손님에게 거짓말하지 않는다', () => {
  it('환불은 됐는데 예약 저장이 실패하면 "실패"가 아니라 "확인 중"이라고 하고, 스윕이 끝낸다', async () => {
    const real = h.db.collection;
    let broken = true;
    h.db.collection = (name: string) => { const c = real.call(h.db, name); const doc = c.doc.bind(c);
      return Object.assign(Object.create(c), c, { doc: (id: string) => { const r = doc(id); const update = r.update.bind(r); r.update = async (v: any) => { if (broken && v.status === 'CANCELED') { broken = false; throw new Error('blip'); } return update(v); }; return r; } }); };
    const out = await askCancel();
    h.db.collection = real;
    expect(out.status).toBe(202);
    expect(out.body.code).toBe('REFUND_PENDING_VERIFICATION');
    expect(booking().status).toBe('CANCELING');
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(paypal.paidOut()).toBe(100);
  });

  it('PayPal 이 거절했는데 예약을 확정으로 되돌리지 못했으면 "실패"라고 하지 않는다', async () => {
    paypal.replies = ['refused'];
    const run = h.db.runTransaction.bind(h.db);
    let calls = 0;
    h.db.runTransaction = async (...args: any[]) => { calls += 1; if (calls === 2) throw new Error('blip'); return run(...args); };
    expect((await askCancel()).status).toBe(202);
    expect(booking()).toMatchObject({ status: 'CANCELING', refundOpen: true });
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(paypal.paidOut()).toBe(100);
  });
});

describe('스윕이 보내는 소식', () => {
  it('손님 메일·취소 사유·장소·항공편은 텔레그램에 넣지 않는다', async () => {
    h.db.__patch(PATH, { pickupLocation: 'Secret Hotel 101', airport: { flightNumber: 'KE999' } });
    paypal.replies = ['timeout-after'];
    await askCancel();
    await runSweep(5);
    const sent = JSON.stringify([h.notify.mock.calls, h.alert.mock.calls]);
    expect(sent).toContain(ID);
    expect(sent).toContain('배차 취소');
    for (const secret of ['guest@example.invalid', 'plans changed', 'Secret Hotel', 'KE999']) expect(sent).not.toContain(secret);
  });

  it('알림이 하나도 안 가면 "보냈다"고 적지 않고 다음에 다시 보낸다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    h.notify.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: false });
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(booking().refundRequest.noticed).not.toBe(true);
    expect(await runSweep(10)).toEqual({ finished: 1 });
    expect(h.mail).toHaveBeenCalledTimes(1);
  });

  it('메일을 보내고 기록하기 전에 죽어도 두 번 보내지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    h.db.__patch(PATH, { status: 'REFUNDED', refundRequest: { ...booking().refundRequest, finalSeen: true, mailStarted: true } });
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(h.mail).not.toHaveBeenCalled();
  });

  it('메일을 20분 넘게 못 보내면 한 번 알린다', async () => {
    h.mail.mockRejectedValue(Object.assign(new Error('quota'), { preSend: true }));
    await askCancel();
    for (const minute of [5, 20, 25]) expect(await runSweep(minute)).toEqual({ waiting: 1 });
    expect(alertNames()).toEqual([`refund-outcome-unknown-missed-${ID}`]);
  });
});

describe('스윕 자체', () => {
  it('권한이 없으면 아무것도 읽지 않는다', async () => {
    const reads = h.db.__stats.reads;
    await runSweep(5, { bad: true });
    expect(h.db.__stats.reads).toBe(reads);
  });

  it('한 건의 오류가 다른 손님을 막지 않고, 20분 넘게 못 끝낸 건은 알린다', async () => {
    paypal.replies = ['timeout-after'];
    await askCancel();
    h.db.__set('bookings/BAD-0', { ...booking(), orderID: 'BAD-0', bookingRef: 'BAD-0', status: 'CANCELED', refundID: 'RF-9', refundStatus: 'COMPLETED', refundRequest: { ...booking().refundRequest, source: 'admin', finalSeen: true } });
    h.notify.mockImplementation(async (_c: string, text: string) => { if (text.includes('BAD-0')) throw new Error('boom'); return { ok: true }; });
    expect(await runSweep(20)).toEqual({ error: 1, finished: 1 });
    expect(booking().status).toBe('CANCELED');
    expect(await runSweep(25)).toEqual({ error: 1 });
    expect(alertNames()).toEqual(['refund-outcome-unknown-BAD-0']);
    expect(h.alert.mock.calls[0][0].message).toContain('취소·환불은 했는데 알림 몇 개가 안 갔어요');
  });

  it('다른 결제 환경의 예약은 건드리지 않는다', async () => {
    paypal.replies = ['timeout-before'];
    await askCancel();
    h.db.__patch(PATH, { refundRequest: { ...booking().refundRequest, environment: 'sandbox' } });
    expect(await runSweep(5)).toEqual({});
    expect(paypal.posts).toHaveLength(1);
  });
});

describe('수동 입금 예약을 관리자 화면에서 환불할 때(mark-refunded · dispatch-cancel)', () => {
  const REF = 'CT-20261225-001';
  const pending = () => h.db.__get(`pending_bookings/${REF}`);
  async function press(body: any) {
    const out = { status: 0, body: null as any };
    await admin({ method: 'POST', url: '/api/admin-booking-action', headers: { host: 'x' }, body: { bookingRef: REF, action: 'mark-refunded', ...body } },
      { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
    return out;
  }
  const failSoon = { action: 'dispatch-cancel', cancelCategory: 'no_vehicle', reason: '폭설' };
  beforeEach(() => {
    h.db.__set(`pending_bookings/${REF}`, { status: 'CONFIRMED', priceKRW: 143000, customerEmail: 'guest@example.invalid', paypalTransactionId: ID, language: 'ko' });
    h.db.__patch(PATH, { bookingRef: REF, orderID: null, language: 'ko' });
  });

  it.each<[string, any, string, string]>([
    ['전액 환불', {}, 'REFUNDED', '100.00'], ['일부 환불', { refundedKRW: 71500 }, 'REFUNDED', '50.00'], ['배차 실패 취소', failSoon, 'CANCELED', '100.00'],
  ])('%s: 답이 끊기면 스윕이 두 예약 기록·자리·메일을 끝낸다. 돈은 한 번, 알림은 없다', async (_name, body, status, value) => {
    paypal.replies = ['timeout-after'];
    expect((await press(body)).status).toBe(202);
    expect(pending().status).toBe('CONFIRMED');
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(booking()).toMatchObject({ status, refundOpen: false, refundID: 'RF-1', refundStatus: 'COMPLETED' });
    expect(pending()).toMatchObject({ status, refundID: 'RF-1', refundSource: 'paypal-api' });
    expect(paypal.refunds.map((r) => r.amount.value)).toEqual([value]);
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(h.seat).toHaveBeenCalledTimes(value === '50.00' ? 0 : 1);
    expect(alertNames()).toEqual([]);
  });

  it('PayPal 이 처리 중이면 "진행 중" 메일만 가고, 끝난 것을 본 뒤 "완료" 메일과 자리 비우기를 한다', async () => {
    paypal.replies = ['pending'];
    expect((await press({})).status).toBe(200);
    expect(h.mail.mock.calls.map(([m]: any) => m.subject)).toEqual([expect.stringContaining('환불 진행 중')]);
    expect(await runSweep(5)).toEqual({ pending: 1 });
    expect(h.seat).not.toHaveBeenCalled();
    paypal.refunds[0].status = 'COMPLETED';
    expect(await runSweep(70)).toEqual({ finished: 1 });
    expect(h.mail.mock.calls.map(([m]: any) => m.subject)[1]).toContain('환불 완료');
    expect(alertNames()).toEqual([]);
  });

  it('손님 예약에만 환불이 적히고 끊겼으면(웹훅) 관리자 쪽 기록도 맞춘다', async () => {
    paypal.replies = ['timeout-after'];
    await press({});
    h.db.__patch(PATH, { status: 'REFUNDED', lastRefundId: 'RF-1' });
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(pending()).toMatchObject({ status: 'REFUNDED', refundID: 'RF-1' });
  });

  it('일부 환불의 웹훅이 먼저 와도(PARTIALLY_REFUNDED) 다시 보내지 않고 끝낸다', async () => {
    paypal.replies = ['timeout-after'];
    await press({ refundedKRW: 71500 });
    h.db.__patch(PATH, { status: 'PARTIALLY_REFUNDED', lastRefundId: 'RF-1' });
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(paypal.posts).toHaveLength(1);
    expect(pending().status).toBe('REFUNDED');
  });

  it('결제 번호만 아는 QR 송금(주문 404)도 결제 상태로 끝낸다. 받은 돈이 적힌 금액과 조금 달라도 전부면 전액이다', async () => {
    paypal.orderGone = true; paypal.captureUSD = '99.60';
    paypal.replies = ['timeout-before'];
    await press({});
    paypal.make('99.60');
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(paypal.posts).toHaveLength(1);
    expect(alertNames()).toEqual([]);
  });

  it('일부 환불인데 주문을 못 찾으면 얼마가 돌아갔는지 모른다 — 다시 보내지 않고 20분 뒤 알린다', async () => {
    paypal.orderGone = true;
    paypal.replies = ['timeout-after'];
    await press({ refundedKRW: 71500 });
    expect(await runSweep(5)).toEqual({ waiting: 1 });
    expect(await runSweep(25)).toEqual({ alerted: 1 });
    expect(paypal.posts).toHaveLength(1);
    expect(alertNames()).toEqual([`refund-outcome-unknown-${ID}`]);
  });

  it('PayPal 이 거절하면 원래대로 돌아가 다시 할 수 있고, 지난 환불의 표시가 새 환불에 남지 않는다', async () => {
    paypal.replies = ['refused', 'pending'];
    expect((await press({})).status).toBe(502);
    expect(booking()).toMatchObject({ status: 'CONFIRMED', refundOpen: false });
    h.db.__patch(PATH, { refundRequest: { ...booking().refundRequest, finalSeen: true, seatDone: true } });
    expect((await press({ refundedKRW: 71500 })).status).toBe(200);
    expect(booking().refundRequest).toMatchObject({ finalSeen: false, refundUSD: '50.00' });
  });

  it('일부만 환불하는 사이에 손님이 취소를 요청했으면, 환불을 끝낸 뒤에도 그 요청을 전한다(알림이 갈 때까지)', async () => {
    paypal.replies = ['timeout-after'];
    await press({ refundedKRW: 71500 });
    expect((await askCancel()).status).toBe(202);
    h.alert.mockResolvedValueOnce({ ok: false, alerted: false });
    expect(await runSweep(5)).toEqual({ 'alert-not-sent': 1 });
    expect(await runSweep(10)).toEqual({ finished: 1 });
    expect(alertNames()).toEqual([`guest-cancel-waiting-${ID}`, `guest-cancel-waiting-${ID}`]);
    expect(String(h.alert.mock.calls[1][0].message)).toContain('100%');
    await runSweep(15);
    expect(h.alert).toHaveBeenCalledTimes(2);
  });

  it('일부 환불이 한 번에 끝나도, 그사이 손님이 취소를 요청했으면 묻히지 않는다', async () => {
    const real = globalThis.fetch as any;
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      if (String(url).endsWith('/refund')) expect((await askCancel()).status).toBe(202); // PayPal 이 답하기 전에 손님이 누름
      return real(url, init);
    }));
    expect((await press({ refundedKRW: 71500 })).status).toBe(200);
    expect(booking().refundOpen).toBe(true);
    await runSweep(5);
    expect(alertNames()).toEqual([`guest-cancel-waiting-${ID}`]);
    expect(booking().refundOpen).toBe(false);
  });

  it('전액 환불이 끝내 거절되면 손님이 취소를 요청했다는 것도 함께 알린다. 다시 환불하면 옛 요청은 지워진다', async () => {
    paypal.replies = ['timeout-before', 'refused', 'refused', 'ok'];
    await press({});
    await askCancel();
    await runSweep(5);
    expect(await runSweep(25)).toEqual({ 'refund-failed': 1 });
    expect(h.alert.mock.calls.map(([a]: any) => a.message.includes('손님이 취소를 요청한 때'))).toEqual([true]);
    expect((await press({ refundedKRW: 71500 })).status).toBe(200);
    expect(booking()).toMatchObject({ status: 'REFUNDED', refundOpen: false });
    expect(booking().guestCancelAskedAtMs).toBeUndefined();
  });

  it('처리 중이던 환불이 실패로 끝나면 두 예약 기록이 모두 "환불 실패"가 된다', async () => {
    paypal.replies = ['pending'];
    await press({});
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(5)).toEqual({ 'refund-failed': 1 });
    expect([booking().status, pending().status]).toEqual(['REFUND_FAILED', 'REFUND_FAILED']);
  });

  it('배차 실패 취소의 웹훅이 먼저 와서 "환불"로만 적혔어도 취소한 까닭을 두 기록과 손님 메일에 남긴다', async () => {
    paypal.replies = ['timeout-after'];
    await press(failSoon);
    const byWebhook = { status: 'REFUNDED', lastRefundId: 'RF-1', refundReason: 'PayPal webhook auto-refund', refundedKRW: 142999 };
    h.db.__patch(PATH, byWebhook); h.db.__patch(`pending_bookings/${REF}`, byWebhook);
    expect(await runSweep(5)).toEqual({ finished: 1 });
    for (const doc of [booking(), pending()]) expect(doc).toMatchObject({ status: 'CANCELED', cancelFault: 'operator', dispatchFailed: true, refundedKRW: 143000, refundStatus: 'COMPLETED' });
    expect(h.mail.mock.calls[0][0].html).toContain('폭설');
    expect(h.notify.mock.calls.at(-1)![1]).toContain(REF);
  });

  it('주문을 못 찾는 예약에서 다시 보낸 환불이 처리 중이면 번호를 남겨, 나중에 실패한 것도 안다', async () => {
    paypal.orderGone = true;
    paypal.replies = ['timeout-before', 'pending'];
    await press({});
    expect(await runSweep(5)).toEqual({ pending: 1 });
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(70)).toEqual({ 'refund-failed': 1 });
    expect(pending().status).toBe('REFUND_FAILED');
  });

  it('전액 환불이면 손님의 취소 요청은 그것으로 이뤄졌다 — 따로 알리지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    await press({});
    await askCancel();
    expect(await runSweep(5)).toEqual({ finished: 1 });
    expect(alertNames()).toEqual([]);
  });
});

describe('실제 결제 금액을 못 봤을 때 · 웹훅과 두 번째 조회가 겹칠 때', () => {
  it('주문 답에 결제 금액이 없으면 결제 번호로 다시 묻는다. 50센트가 덜 돌아갔으면 끝났다고 하지 않는다', async () => {
    paypal.replies = ['timeout-after'];
    paypal.captureUSD = '100.50';
    await askCancel();
    const real = globalThis.fetch as any;
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      const reply = await real(url, init);
      if (!String(url).includes('/checkout/orders/')) return reply;
      const body = await reply.json();
      for (const c of body.purchase_units[0].payments.captures) { delete c.amount; c.status = 'COMPLETED'; }
      return json(200, body);
    }));
    expect(await runSweep(5)).toEqual({ odd: 1 });
    expect(booking().status).toBe('REFUND_UNKNOWN');
    expect(h.seat).not.toHaveBeenCalled();
  });

  it('두 번째 조회에서 찾은 환불을 적기 직전에 웹훅이 번호 없이 환불만 적어도 그 번호를 잃지 않는다', async () => {
    paypal.replies = ['timeout-before', 'refused'];
    await askCancel();
    const real = globalThis.fetch as any;
    let refused = false;
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      if (refused && String(url).includes('/checkout/orders/')) {
        if (!paypal.refunds.length) paypal.make('100.00', 'PENDING');
        const reply = await real(url, init);
        if (booking().status !== 'REFUNDED') h.db.__patch(PATH, { status: 'REFUNDED' });
        return reply;
      }
      if (String(url).endsWith('/refund')) refused = true;
      return real(url, init);
    }));
    expect(await runSweep(25)).toEqual({ pending: 1 });
    expect(booking().refundRequest.refundID).toBe('RF-1');
    vi.stubGlobal('fetch', real);
    paypal.refunds[0].status = 'FAILED';
    expect(await runSweep(90)).toEqual({ 'refund-failed': 1 });
    expect(booking().status).toBe('REFUND_FAILED');
  });
});
