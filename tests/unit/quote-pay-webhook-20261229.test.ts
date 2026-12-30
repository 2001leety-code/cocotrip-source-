/* eslint-disable @typescript-eslint/no-explicit-any -- 웹훅을 통째로 부르는 가짜 요청과 응답. */
// PayPal 웹훅과 견적 보증금: 돌려준 돈은 견적과 예약에 적히고, 다른 결제는 견적을 읽지 않아 늦어지지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { quoteBookings, readQuote } from '../../api/_shared/deposit-quote.js';
import { refundWaiting } from '../../api/_shared/refund-view.js';

const notifySpy = vi.fn<(...args: any[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
let db: any;
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api.paypal.com' }), resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original<any>()), notify: (...args: any[]) => notifySpy(...args) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
const { default: handler } = await import('../../api/paypal-webhook.js');

const ID = `q${'a1'.repeat(12)}`;
const quote = {
  ...(readQuote({ guestName: 'Mina Test', guestEmail: 'mina@example.com', language: 'en', pax: 4, totalKRW: 700_000, depositKRW: 140_000, stopWait: true, days: [{ date: '2027-05-03', place: '무주', balanceKRW: 280_000 }, { date: '2027-05-06', place: '무주', balanceKRW: 280_000 }] }, { today: '2027-01-04' }) as any).quote,
  env: 'live', status: 'paid', rev: 3, createdAtMs: 1, updatedAtMs: 1, pay: { n: 1, orderID: 'ORDER00000001', state: 'captured', captureIDs: ['CAPQUOTE1'], money: { CAPQUOTE1: { orderID: 'ORDER00000001', cents: 10_370, refunds: {} } } },
};

async function send(event: any, txn = 'txn-1') {
  const out = { status: 0, body: '' };
  const headers = { 'paypal-transmission-id': txn, 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-sig': 'sig', 'paypal-transmission-time': '2027-01-04T00:00:00Z' };
  await handler({ method: 'POST', headers, body: JSON.stringify(event) } as any, { writeHead: (code: number) => { out.status = code; }, end: (body?: string) => { out.body = body || ''; } } as any);
  return { status: out.status, json: JSON.parse(out.body) };
}
const refund = (id: string, value: string, cap = 'CAPQUOTE1') => ({ event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id, status: 'COMPLETED', amount: { value, currency_code: 'USD' }, links: [{ rel: 'up', href: `https://api.paypal.com/v2/payments/captures/${cap}` }] } });

beforeEach(() => {
  notifySpy.mockClear();
  process.env.PAYPAL_WEBHOOK_ID = 'wh-test';
  delete process.env.PAYPAL_SANDBOX_CLIENT_ID;
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ verification_status: 'SUCCESS' }), text: async () => '{}' })) as never;
  db = createFakeFirestore({ [`deposit_quotes/${ID}`]: quote, ...Object.fromEntries(quoteBookings(ID, quote).map((row: any) => [`bookings/${row.id}`, row.data])) });
});

describe('뒤늦은 환불 소식', () => {
  const cap = 'CAPOTHER';
  const paid = { status: 'CONFIRMED', amountUSD: 59, paypalEnvironment: 'live' };
  const notice = (id: string, state: 'FAILED' | 'PENDING', capture = cap) => {
    const event = refund(id, '59.00', capture);
    event.event_type = `PAYMENT.REFUND.${state}`;
    event.resource.status = state;
    return event;
  };

  it.each([
    { path: 'pending_bookings/CT-1', fields: { paypalTransactionId: cap } },
    { path: `bookings/${cap}`, fields: {} },
    { path: 'bookings/ORDER1', fields: { captureID: cap, bookingRef: 'CT-1' } },
  ])('$path 전액 완료 뒤 R1 실패와 재전송은 넘기고, 완료한 R2 자체의 실패는 알린다', async ({ path, fields }) => {
    db.__set(path, { ...paid, ...fields });
    if (fields.bookingRef) db.__set('pending_bookings/CT-1', paid);
    const done = refund('R2', '59.00', cap);
    expect((await send(done, 'done')).status).toBe(200);
    const before = db.__get(path);
    const pending = db.__get('pending_bookings/CT-1');
    expect(before).toMatchObject({ status: 'REFUNDED', lastRefundId: 'R2', lastRefundStatus: 'COMPLETED', refundedUSDTotal: 59 });
    notifySpy.mockClear();
    for (const txn of ['late', 'resent']) {
      expect((await send(notice('R1', 'FAILED'), txn)).status).toBe(200);
      expect(db.__get(`paypal_webhook_log/${txn}`)).toMatchObject({ status: 'processed', detail: { refundId: 'R1' } });
      expect(db.__get(path)).toEqual(before);
      expect(db.__get('pending_bookings/CT-1')).toEqual(pending);
    }
    expect((await send(done, 'done-again')).json.status).toBe('duplicate_refund');
    expect(db.__get(path)).toEqual(before);
    expect(notifySpy).not.toHaveBeenCalled();

    expect(await send(notice('R2', 'FAILED'), 'reversed')).toMatchObject({ status: 200, json: { status: 'refund_failed' } });
    expect(db.__get(path)).toMatchObject({ status: 'REFUND_FAILED', refundStatus: 'FAILED' });
    expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('손님이 돈을 못 받았어요'));
  });

  it.each(['CANCELED', 'REFUNDED'])('%s 선기록과 환불 번호만 있을 때는 실패를 알리고, 다른 전액 환불 뒤에는 알리지 않는다', async status => {
    const path = 'bookings/ORDER1';
    db.__set(path, { ...paid, captureID: cap, status, refundID: 'R1', refundStatus: 'PENDING', refundedUSD: 59 });
    const failed = notice('R1', 'FAILED');
    if (status === 'CANCELED') failed.resource.links = []; // 환불 번호로만 찾은 예약
    expect((await send(failed, 'first')).json.status).toBe('refund_failed');
    expect(db.__get(path).status).toBe('REFUND_FAILED');
    expect(notifySpy).toHaveBeenCalledTimes(1);
    await send(refund('R2', '59.00', cap), 'retry');
    notifySpy.mockClear();
    expect((await send(failed, 'late')).status).toBe(200);
    expect(db.__get(path).status).toBe('REFUNDED');
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('일부 환불, 1센트 부족, 미완료가 섞인 누계, 통화 불일치면 R1 실패를 알리고 전액 완료만 넘긴다', async () => {
    for (const { capture, receivedUSD, amount, currency = 'USD', alarm } of [
      { capture: 'PART', receivedUSD: 59, amount: '20.00', alarm: true },
      { capture: 'CENT', receivedUSD: 59.01, amount: '59.00', alarm: true },
      { capture: 'MIXED', receivedUSD: 59, amount: '39.00', alarm: true },
      { capture: 'EUR', receivedUSD: 59, amount: '59.00', currency: 'EUR', alarm: true },
      { capture: 'UNKNOWN', receivedUSD: 59, amount: '59.00', currency: '', alarm: true },
      { capture: 'FULL', receivedUSD: 59, amount: '59.00', alarm: false },
    ]) {
      const path = `bookings/ORDER-${capture}`;
      db.__set(path, { ...paid, receivedUSD, captureID: capture });
      if (capture === 'MIXED') {
        const waiting = refund('WAIT', '20.00', capture);
        waiting.resource.status = 'PENDING';
        await send(waiting, 'waiting');
      }
      const completed = refund(`R2-${capture}`, amount, capture);
      completed.resource.amount.currency_code = currency;
      await send(completed, `done-${capture}`);
      const before = db.__get(path);
      expect(before.status).toBe(capture === 'PART' ? 'PARTIALLY_REFUNDED' : 'REFUNDED');
      notifySpy.mockClear();
      expect((await send(notice(`R1-${capture}`, 'FAILED', capture), `failed-${capture}`)).status).toBe(200);
      expect(db.__get(path), capture).toMatchObject({ status: alarm ? 'REFUND_FAILED' : 'REFUNDED', refundedUSDTotal: before.refundedUSDTotal });
      expect(notifySpy).toHaveBeenCalledTimes(alarm ? 1 : 0);
    }
  });

  it.each(['조회 불가', 'PARTIALLY_REFUNDED'])('수기 입금에서 대기 후 완료된 R2는 한 번만 세고 뒤늦은 R1 실패를 넘긴다 (%s)', async initial => {
    const path = 'pending_bookings/CT-1';
    db.__set(path, { ...paid, paypalTransactionId: cap });
    const event = refund('R2', '59.00', cap);
    if (initial === 'PARTIALLY_REFUNDED') {
      const verify = global.fetch;
      global.fetch = async (url, init) => String(url).endsWith(`/payments/captures/${cap}`)
        ? Response.json({ status: event.resource.status === 'PENDING' ? initial : 'REFUNDED' })
        : verify(url, init);
    }
    event.resource.status = 'PENDING';
    await send(event, 'waiting');
    expect(db.__get(path).lastRefundStatus).toBe('PENDING');
    event.resource.status = 'COMPLETED';
    expect((await send(event, 'done')).json.status).toBe('duplicate_refund');
    const completed = db.__get(path);
    expect(completed).toMatchObject({ lastRefundStatus: 'COMPLETED', refundedUSDTotal: 59 });
    notifySpy.mockClear();
    expect((await send(notice('R1', 'FAILED'), 'late')).status).toBe(200);
    expect(db.__get(path)).toEqual(completed);
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('수기 입금에 R1 대기를 적는 도중 R2가 완료되면 다시 읽고 완료 상태를 지킨다', async () => {
    const path = 'pending_bookings/CT-1';
    db.__set(path, { status: 'CONFIRMED', priceUSD: '59.00', priceKRW: 79_650, paypalTransactionId: cap });
    const pending = notice('R1', 'PENDING');
    await send(pending, 'first');
    expect(db.__get(path).refundStatus).toBe('PENDING');
    let version = 0;
    db.__beforeCommit = async () => {
      db.__beforeCommit = null;
      await send(refund('R2', '59.00', cap), 'done');
      version = db.__version(path);
    };
    expect((await send(pending, 'late')).status).toBe(200);
    expect(db.__get('paypal_webhook_log/late').status).toBe('processed');
    expect(db.__get(path)).toMatchObject({ status: 'REFUNDED', lastRefundStatus: 'COMPLETED' });
    expect(refundWaiting(db.__get(path))).toBe(false);
    expect(db.__version(path)).toBe(version);
    expect((await send(pending, 'later')).status).toBe(200);
    expect(db.__version(path)).toBe(version);
  });

  it.each(['COMPLETED', 'FAILED', 'PENDING'] as const)('같은 수기 입금 두 건이면 %s 소식은 견적을 찾지 않고 알리기만 한다', async state => {
    const paths = ['pending_bookings/CT-1', 'pending_bookings/CT-2'];
    const manual = { ...paid, paypalTransactionId: cap };
    for (const path of paths) db.__set(path, manual);
    const reads = vi.spyOn(db, 'collection');
    const event = state === 'COMPLETED' ? refund('R1', '59.00', cap) : notice('R1', state);
    expect(await send(event)).toMatchObject({ status: 200, json: { status: 'ambiguous' } });
    expect(db.__get('paypal_webhook_log/txn-1').status).toBe('ambiguous');
    for (const path of paths) expect(db.__get(path)).toEqual(manual);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toHaveBeenCalledWith('deposit_quotes');
  });
});

// 원장과 견적은 같은 PayPal 주소를 쓴다. 원장은 조회가 실패해도 누계로 판정하므로
// 주소 호출 수와 별도로 견적 장부에 접근했는지, 예약을 먼저 찾았는지 확인한다.
describe.each(['timeout', 429, 500, 'quotes'] as const)('상품 번호 없는 환불 · %s 장애', (failure) => {
  const cap = 'CAPOTHER';
  const tour = { productType: 'tour_seoul_night', status: 'CONFIRMED', amountUSD: 59, paypalEnvironment: 'live' };
  const paths = [
    { path: `bookings/${cap}`, fields: {} },
    { path: 'bookings/ORDER1', fields: { captureID: cap } },
    { path: 'pending_bookings/CT-1', fields: { paypalTransactionId: cap } },
  ];
  const reads: string[] = [];
  const capture = vi.fn();
  let down: boolean;

  beforeEach(() => {
    down = true;
    reads.length = 0;
    const collection = db.collection.bind(db);
    db.collection = (name: string) => {
      reads.push(name);
      if (name === 'deposit_quotes' && down && failure === 'quotes') {
        return { where: () => ({ limit: () => ({ get: async () => { throw new Error('UNAVAILABLE'); } }) }) };
      }
      return collection(name);
    };
    if (failure === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    capture.mockReset().mockImplementation(async () => {
      if (!down || failure === 'quotes') return new Response(JSON.stringify({ custom_id: 'CT-1' }));
      if (failure === 'timeout') return new Promise((_, reject) => setTimeout(() => reject(new Error('TimeoutError')), 10_000));
      return new Response('{}', { status: failure });
    });
    const verify = global.fetch;
    global.fetch = (url, init) => String(url).endsWith(`/payments/captures/${cap}`) ? capture() : verify(url, init);
    expect(db.__get(`deposit_quotes/${ID}`).pay.n).toBeGreaterThanOrEqual(1);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function deliver(type: string, txn = 'txn-1') {
    const event = refund('R9', '59.00', cap);
    event.event_type = `PAYMENT.${type}`;
    if (type.startsWith('REFUND.')) event.resource.status = type.slice('REFUND.'.length);
    if (type === 'SALE.REFUNDED') event.resource.links[0].href = `https://api.paypal.com/v1/payments/sale/${cap}`;
    const result = send({ ...event, id: `WH-${type}-9` }, txn);
    if (failure === 'timeout') await vi.advanceTimersByTimeAsync(10_000);
    return result;
  }

  it.each([
    ...paths.map(row => ({ ...row, type: 'CAPTURE.REFUNDED', product: tour.productType })),
    { ...paths[0], type: 'SALE.REFUNDED', product: tour.productType },
    { ...paths[1], type: 'CAPTURE.REFUNDED', product: 'ai_planner_full' },
    { ...paths[1], type: 'CAPTURE.REFUNDED', product: 'concert_van_roundtrip' },
  ])('$type $product $path 첫 전송에 한 번만 기록', async ({ path, fields, type, product }) => {
    db.__set(path, { ...tour, ...fields, productType: product });
    expect(await deliver(type)).toMatchObject({ status: 200, json: { status: 'refunded' } });
    expect(db.__get(path)).toMatchObject({ status: 'REFUNDED', lastRefundId: 'R9', refundedUSDTotal: 59 });
    expect(db.__get('paypal_webhook_log/txn-1').status).toBe('processed');
    expect(capture).toHaveBeenCalledTimes(1); // 원장의 상태 확인만
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(await deliver(type, 'txn-2')).toMatchObject({ status: 200, json: { status: 'duplicate_refund' } });
    expect(db.__get(path).refundedUSDTotal).toBe(59);
    // 처리된 통지는 예약이 사라진 뒤에도 견적에 넘기지 않는다.
    await db.doc(path).delete();
    expect(await deliver(type)).toMatchObject({ status: 200, json: { idempotent: true } });
    expect(db.__get('paypal_webhook_log/txn-1').status).toBe('processed');
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toContain('deposit_quotes');
  });

  describe.each(['FAILED', 'PENDING'])('REFUND.%s', (state) => {
    it.each([...paths, { path: 'bookings/CART__L1', fields: { captureID: cap, refundID: 'R9' } }])('$path 첫 전송에 기록', async ({ path, fields }) => {
      if ('refundID' in fields) db.__set('bookings/CART__L0', { ...tour, captureID: cap });
      db.__set(path, { ...tour, ...fields });
      const failed = state === 'FAILED';
      expect(await deliver(`REFUND.${state}`)).toMatchObject({ status: 200, json: { status: failed ? 'refund_failed' : 'refund_pending_recorded' } });
      expect(db.__get(path)).toMatchObject({ status: failed ? 'REFUND_FAILED' : 'CONFIRMED', refundStatus: state });
      expect(db.__get('bookings/CART__L0')?.refundStatus).toBeUndefined();
      if (path.startsWith('pending_bookings/')) {
        expect(db.__get('bookings/CT-1')).toBeUndefined();
        expect(db.__get(`bookings/${cap}`)).toBeUndefined();
      }
      expect(db.__get('paypal_webhook_log/txn-1').status).toBe('processed');
      expect(notifySpy).toHaveBeenCalledTimes(failed ? 1 : 0);
      if (failed) expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('손님이 돈을 못 받았어요'));
      expect(await deliver(`REFUND.${state}`)).toMatchObject({ status: 200, json: { idempotent: true } });
      expect(notifySpy).toHaveBeenCalledTimes(failed ? 1 : 0);
      expect(reads).not.toContain('deposit_quotes');
      expect(capture).not.toHaveBeenCalled();
    });
  });

  it.each(['CAPTURE.REFUNDED', 'REFUND.FAILED', 'REFUND.PENDING'])('%s 장바구니의 어느 줄인지 모르면 알림만 보낸다', async type => {
    const rows = ['bookings/CART__L0', 'bookings/CART__L1'];
    for (const path of rows) db.__set(path, { ...tour, captureID: cap, parentOrderID: 'CART' });
    expect(await deliver(type)).toMatchObject({ status: 200, json: { status: 'ambiguous' } });
    for (const path of rows) expect(db.__get(path)).toEqual({ ...tour, captureID: cap, parentOrderID: 'CART' });
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toContain('deposit_quotes');
  });

  it('수기 입금만 있어도 환경이 다르면 격리하고 예약은 그대로 둔다', async () => {
    const path = 'pending_bookings/CT-1';
    const manual = { ...tour, paypalTransactionId: cap, paypalEnvironment: 'sandbox' };
    db.__set(path, manual);
    expect(await deliver('REFUND.FAILED')).toMatchObject({ status: 200, json: { status: 'environment_mismatch' } });
    expect(db.__get(path)).toEqual(manual);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toContain('deposit_quotes');
  });

  it('저장 직전 수기 입금 번호가 바뀌면 잘못 기록하지 않고 다시 찾는다', async () => {
    const path = 'pending_bookings/CT-1';
    db.__set(path, { ...tour, paypalTransactionId: cap });
    const run = db.runTransaction.bind(db);
    db.runTransaction = (fn: any) => {
      db.__set(path, { ...tour, paypalTransactionId: 'OTHER' });
      return run(fn);
    };
    expect(await deliver('REFUND.FAILED')).toMatchObject({ status: 503, json: { reason: 'refund_status_tx_failed' } });
    expect(db.__get(path).refundStatus).toBeUndefined();
    expect(db.__get('paypal_webhook_log/txn-1')?.status).not.toBe('processed');
    expect(reads).not.toContain('deposit_quotes');
  });

  it.each(['CAPTURE.REFUNDED', 'SALE.REFUNDED', 'REFUND.FAILED'])('%s 예약이 없으면 첫 전송에 알리고 재전송으로 확인한다', async type => {
    for (let n = 1; n <= 3; n += 1) {
      reads.length = 0;
      const txn = n === 3 ? 'txn-2' : 'txn-1';
      expect(await deliver(type, txn)).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
      expect(reads).toContain('deposit_quotes');
      expect(reads.slice(0, reads.indexOf('deposit_quotes'))).toContain('pending_bookings');
      expect(capture).toHaveBeenCalledTimes(failure === 'quotes' ? 0 : n);
      expect(db.__get(`paypal_webhook_log/${txn}`).status).toBe('quote_check_failed');
      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('어느 예약인지 못 찾았어요'));
    }
    down = false;
    expect(await deliver(type, 'txn-3')).toMatchObject({ status: 200, json: { status: 'unmatched' } });
    expect(db.__get('paypal_webhook_log/txn-3').status).toBe('unmatched');
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });

  it('입금 기록보다 먼저 온 실제 견적 환불도 재전송으로 기록한다', async () => {
    const path = `deposit_quotes/${ID}`;
    db.__set(path, { ...quote, status: 'sent', pay: { n: 1, state: 'open', orderID: quote.pay.orderID } });
    expect(await deliver('CAPTURE.REFUNDED')).toMatchObject({ status: 503 });
    expect(reads.slice(0, reads.indexOf('deposit_quotes'))).toContain('pending_bookings');
    expect(db.__get(path).pay.money).toBeUndefined();
    down = false;
    // 인증 오류나 깨진 답도 "견적이 아니다"라는 증거가 아니다.
    for (const reply of [new Response('{}', { status: 401 }), new Response('{}', { status: 403 }), new Response('{')]) {
      capture.mockResolvedValueOnce(reply);
      expect(await deliver('CAPTURE.REFUNDED')).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
    }
    expect(notifySpy).toHaveBeenCalledTimes(1);
    capture.mockResolvedValueOnce(new Response(JSON.stringify({
      custom_id: ID, amount: { value: '103.70' }, supplementary_data: { related_ids: { order_id: quote.pay.orderID } },
    })));
    expect(await deliver('CAPTURE.REFUNDED')).toMatchObject({ status: 200, json: { status: 'quote_deposit_refunded' } });
    expect(db.__get(path).pay.money[cap].refunds.R9).toMatchObject({ state: 'COMPLETED', cents: 5900 });
    expect(db.__get('paypal_webhook_log/txn-1').status).toBe('processed');
  });
});

describe('웹훅: 견적 보증금', () => {
  it('PayPal 에서 모두 돌려주면 견적과 예약이 닫히고, "맞는 예약이 없다"고 하지 않는다', async () => {
    expect(await send(refund('R1', '103.70'))).toMatchObject({ status: 200, json: { status: 'quote_deposit_refunded' } });
    expect(db.__get(`deposit_quotes/${ID}`)).toMatchObject({ status: 'canceled', pay: { state: 'refunded', refundedCents: 10_370 } });
    expect(db.__get(`bookings/MANUAL-${ID}-1`).status).toBe('cancelled');
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy.mock.calls[0][1]).toContain('모두 돌려줬어요');
    // 같은 소식이 다른 번호로 또 와도 한 번만 센다
    await send(refund('R1', '103.70'), 'txn-2');
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });
  it('처리 중이라는 소식은 적기만 하고, 실패했다는 소식은 운영자를 부른다', async () => {
    const news = (type: string, status: string) => ({ ...refund('R1', '103.70'), event_type: type, resource: { ...refund('R1', '103.70').resource, status } });
    expect((await send(news('PAYMENT.REFUND.PENDING', 'PENDING'))).json.status).toBe('quote_deposit_refunded');
    expect(db.__get(`deposit_quotes/${ID}`)).toMatchObject({ status: 'paid', pay: { state: 'captured', refundAskAtMs: expect.any(Number) } });
    // 처리 중인 환불이 CAPTURE.REFUNDED 로 먼저 와도 닫지 않는다
    await send(news('PAYMENT.CAPTURE.REFUNDED', 'PENDING'), 'txn-2');
    expect(db.__get(`deposit_quotes/${ID}`).status).toBe('paid');
    expect((await send(news('PAYMENT.REFUND.FAILED', 'FAILED'), 'txn-3')).json.status).toBe('quote_deposit_refunded');
    expect(db.__get(`deposit_quotes/${ID}`)).toMatchObject({ status: 'paid', pay: { state: 'captured', refundAskAtMs: null } });
    expect(notifySpy.mock.calls.at(-1)![1]).toContain('환불이 실패했어요');
  });
  it('끝났다는 말이 없거나 환불 번호가 없는 소식으로는 닫지 않는다', async () => {
    const silent = refund('R1', '103.70') as any;
    delete silent.resource.status;
    expect((await send(silent)).json.status).toBe('quote_deposit_refunded');
    expect(db.__get(`deposit_quotes/${ID}`)).toMatchObject({ status: 'paid', pay: { money: { CAPQUOTE1: { refunds: { R1: { state: 'PENDING' } } } } } });
    const nameless = refund('', '60.00');
    for (const txn of ['txn-2', 'txn-3']) expect((await send(nameless, txn)).json.status).toBe('unmatched');
    expect(db.__get(`deposit_quotes/${ID}`)).toMatchObject({ status: 'paid', pay: { refundedCents: 0 } });
  });
  it('견적인지 확인하지 못해도 환불 실패 알림은 바로 한 번 가고, 다시 온 소식이 마저 끝낸다', async () => {
    const real = global.fetch;
    global.fetch = vi.fn(async (url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? { ok: false, status: 500, text: async () => '{}' } : (real as any)(url, init))) as never;
    const failed = { ...refund('R9', '50.00', 'CAPOTHER'), event_type: 'PAYMENT.REFUND.FAILED' };
    for (let n = 0; n < 2; n += 1) expect(await send(failed)).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy.mock.calls[0][1]).toContain('어느 예약인지 못 찾았어요');
    global.fetch = vi.fn(async (url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? { ok: false, status: 404, text: async () => '{}' } : (real as any)(url, init))) as never;
    expect(await send(failed)).toMatchObject({ status: 200, json: { status: 'unmatched' } });
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });
  it('환불 실패 알림이 안 갔으면 알렸다고 적지 않고, 다시 온 소식이 다시 알린다', async () => {
    const real = global.fetch;
    global.fetch = vi.fn(async (url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? { ok: false, status: 500, text: async () => '{}' } : (real as any)(url, init))) as never;
    notifySpy.mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(new Error('NETWORK'));
    const failed = { ...refund('R9', '50.00', 'CAPOTHER'), event_type: 'PAYMENT.REFUND.FAILED' };
    for (let n = 0; n < 4; n += 1) expect((await send(failed)).status).toBe(503);
    expect(notifySpy).toHaveBeenCalledTimes(3); // 두 번 못 갔고, 셋째에 갔고, 그 뒤로는 조용하다
  });
  it('PayPal 이 견적인지 답하지 않고 매달려도 환불 실패 알림은 간다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const real = global.fetch;
      global.fetch = vi.fn((url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? new Promise(() => {}) : (real as any)(url, init))) as never;
      const answer = send({ ...refund('R9', '50.00', 'CAPOTHER'), event_type: 'PAYMENT.REFUND.FAILED' });
      await vi.advanceTimersByTimeAsync(5_500);
      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect((await answer).status).toBe(503);
    } finally { vi.useRealTimers(); }
  });
  it('견적의 돈이 아닌 환불은 하던 대로 운영자를 부른다', async () => {
    expect((await send(refund('R1', '50.00', 'CAPOTHER'))).json.status).toBe('unmatched');
    expect(db.__get(`deposit_quotes/${ID}`).status).toBe('paid');
  });
  it('다른 상품 번호가 있는 환불은 견적 장부가 고장 나도 읽지 않고 200으로 답한다', async () => {
    const real = db.collection.bind(db);
    const where = vi.fn(() => { throw new Error('UNAVAILABLE'); });
    db.collection = (name: string) => name === 'deposit_quotes' ? { where } : real(name);
    const event = refund('R1', '50.00', 'CAPOTHER');
    expect(await send({ ...event, resource: { ...event.resource, custom_id: 'CT-1' } })).toMatchObject({ status: 200, json: { status: 'unmatched' } });
    expect(where).not.toHaveBeenCalled();
  });
  it('견적 번호가 없는 결제는 견적을 읽지 않는다: 견적을 못 읽어도 다른 결제가 막히지 않는다', async () => {
    const real = db.collection.bind(db);
    const asked: string[] = [];
    db.collection = (name: string) => { asked.push(name); if (name === 'deposit_quotes') throw new Error('UNAVAILABLE'); return real(name); };
    const paid = (custom?: string) => ({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAPX', status: 'COMPLETED', amount: { value: '10.00', currency_code: 'USD' }, ...(custom ? { custom_id: custom } : {}), supplementary_data: { related_ids: { order_id: 'ORDER00000009' } } } });
    expect((await send(paid())).status).toBe(200);
    expect(asked).not.toContain('deposit_quotes');
    // 견적의 돈인데 못 읽었으면 PayPal 이 다시 보내게 한다
    expect((await send(paid(ID), 'txn-3')).json.ok).toBe(false);
    expect(asked).toContain('deposit_quotes');
  });
});
