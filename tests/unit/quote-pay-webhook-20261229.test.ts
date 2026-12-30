/* eslint-disable @typescript-eslint/no-explicit-any -- 웹훅을 통째로 부르는 가짜 요청과 응답. */
// PayPal 웹훅과 견적 보증금: 돌려준 돈은 견적과 예약에 적히고, 다른 결제는 견적을 읽지 않아 늦어지지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { quoteBookings, readQuote } from '../../api/_shared/deposit-quote.js';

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

// 원장과 견적은 같은 PayPal 주소를 쓴다. 원장은 조회가 실패해도 누계로 판정하므로
// 주소 호출 수와 별도로 견적 장부에 접근했는지, 예약을 먼저 찾았는지 확인한다.
describe.each(['timeout', 429, 500, 'quotes'] as const)('상품 번호 없는 환불 · %s 장애', (failure) => {
  const cap = 'CAPOTHER';
  const tour = { productType: 'tour_seoul_night', status: 'CONFIRMED', amountUSD: 59, paypalEnvironment: 'live' };
  const legacy = { path: `bookings/${cap}`, fields: {} };
  const byCapture = { path: 'bookings/ORDER1', fields: { captureID: cap } };
  const manual = { path: 'pending_bookings/CT-1', fields: { paypalTransactionId: cap } };
  const paths = [legacy, byCapture, manual];
  // 같은 값을 다시 쓰거나 다른 번호로 예약을 만들어도 잡는다.
  const bookingVersions = () => Object.keys(db.__dump())
    .filter(path => /^(bookings|pending_bookings)\//.test(path))
    .map(path => [path, db.__version(path)]);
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

  async function deliver(type: string, txn = 'txn-1', refundId = 'R9') {
    const event = refund(refundId, '59.00', cap);
    event.event_type = `PAYMENT.${type}`;
    if (type.startsWith('REFUND.')) event.resource.status = type.slice('REFUND.'.length);
    if (type === 'SALE.REFUNDED') event.resource.links[0].href = `https://api.paypal.com/v1/payments/sale/${cap}`;
    const result = send({ ...event, id: `WH-${type}-${refundId}` }, txn);
    if (failure === 'timeout') await vi.advanceTimersByTimeAsync(10_000);
    return result;
  }

  it.each([
    ...[tour.productType, 'ai_planner_full', 'concert_van_roundtrip'].flatMap(product =>
      paths.map(row => ({ ...row, type: 'CAPTURE.REFUNDED', product }))),
    { ...legacy, type: 'SALE.REFUNDED', product: tour.productType },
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
    it.each([byCapture, { path: 'bookings/CART__L1', fields: { captureID: cap, refundID: 'R9' } }])('$path 첫 전송에 기록', async ({ path, fields }) => {
      if ('refundID' in fields) db.__set('bookings/CART__L0', { ...tour, captureID: cap });
      db.__set(path, { ...tour, ...fields });
      const failed = state === 'FAILED';
      expect(await deliver(`REFUND.${state}`)).toMatchObject({ status: 200, json: { status: failed ? 'refund_failed' : 'refund_pending_recorded' } });
      expect(db.__get(path)).toMatchObject({ status: failed ? 'REFUND_FAILED' : 'CONFIRMED', refundStatus: state });
      expect(db.__get('bookings/CART__L0')?.refundStatus).toBeUndefined();
      expect(db.__get('paypal_webhook_log/txn-1').status).toBe('processed');
      expect(notifySpy).toHaveBeenCalledTimes(failed ? 1 : 0);
      if (failed) expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('손님이 돈을 못 받았어요'));
      expect(await deliver(`REFUND.${state}`)).toMatchObject({ status: 200, json: { idempotent: true } });
      expect(notifySpy).toHaveBeenCalledTimes(failed ? 1 : 0);
      expect(reads).not.toContain('deposit_quotes');
      expect(capture).not.toHaveBeenCalled();
    });

    it.each([
      { label: '옛 예약', rows: [legacy] },
      { label: '수기 입금', rows: [manual] },
      { label: '같은 수기 입금 두 건', rows: [manual, { ...manual, path: 'pending_bookings/CT-2' }] },
    ])('$label · 견적 조회와 예약 변경 없이 첫 전송에 미매칭으로 끝낸다', async ({ rows }) => {
      for (const { path, fields } of rows) db.__set(path, { ...tour, ...fields });
      const before = bookingVersions();
      expect(await deliver(`REFUND.${state}`)).toMatchObject({ status: 200, json: { status: 'unmatched' } });
      expect(db.__get('paypal_webhook_log/txn-1')).toMatchObject({
        status: 'unmatched', detail: { reason: 'refund_not_in_bookings', refundId: 'R9', captureId: cap },
      });
      expect(bookingVersions()).toEqual(before);
      expect(notifySpy).toHaveBeenCalledTimes(state === 'FAILED' ? 1 : 0);
      if (state === 'FAILED') expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('어느 예약인지 못 찾았어요'));
      expect(reads).not.toContain('deposit_quotes');
      expect(capture).not.toHaveBeenCalled();
    });
  });

  it.each(['CANCELED', 'REFUNDED'])('%s 선기록과 환불 번호만 있어도 실패를 적고 알린다', async status => {
    db.__set(byCapture.path, { ...tour, status, refundID: 'R9', refundStatus: 'PENDING', refundedUSD: 59 });
    const failed = refund('R9', '59.00', cap);
    failed.event_type = 'PAYMENT.REFUND.FAILED';
    failed.resource.status = 'FAILED';
    failed.resource.links = [];
    expect(await send(failed)).toMatchObject({ status: 200, json: { status: 'refund_failed' } });
    expect(db.__get(byCapture.path)).toMatchObject({ status: 'REFUND_FAILED', refundStatus: 'FAILED' });
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toContain('deposit_quotes');
    expect(capture).not.toHaveBeenCalled();
  });

  it.each([legacy, manual])('$path R2 완료 뒤 늦게 온 R1 실패는 예약을 바꾸지 않는다', async ({ path, fields }) => {
    db.__set(path, { ...tour, ...fields });
    expect(await deliver('CAPTURE.REFUNDED', 'done', 'R2')).toMatchObject({ status: 200, json: { status: 'refunded' } });
    expect(db.__get(path)).toMatchObject({ status: 'REFUNDED', lastRefundId: 'R2', lastRefundStatus: 'COMPLETED', refundedUSDTotal: 59 });
    const before = bookingVersions();
    notifySpy.mockClear();
    expect(await deliver('REFUND.FAILED', 'late', 'R1')).toMatchObject({ status: 200, json: { status: 'unmatched' } });
    expect(bookingVersions()).toEqual(before);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('어느 예약인지 못 찾았어요'));
    expect(reads).not.toContain('deposit_quotes');
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it.each(['CAPTURE.REFUNDED', 'REFUND.FAILED', 'REFUND.PENDING'])('%s 장바구니의 어느 줄인지 모르면 알림만 보낸다', async type => {
    const rows = ['bookings/CART__L0', 'bookings/CART__L1'];
    for (const path of rows) db.__set(path, { ...tour, captureID: cap, parentOrderID: 'CART' });
    expect(await deliver(type)).toMatchObject({ status: 200, json: { status: 'ambiguous' } });
    for (const path of rows) expect(db.__get(path)).toEqual({ ...tour, captureID: cap, parentOrderID: 'CART' });
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(reads).not.toContain('deposit_quotes');
  });

  it.each(['CAPTURE.REFUNDED', 'SALE.REFUNDED', 'REFUND.FAILED'])('%s 예약이 없으면 첫 전송에 알리고 재전송으로 확인한다', async type => {
    for (let n = 1; n <= 2; n += 1) {
      reads.length = 0;
      expect(await deliver(type)).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
      expect(reads).toContain('deposit_quotes');
      expect(reads.slice(0, reads.indexOf('deposit_quotes'))).toContain('pending_bookings');
      expect(capture).toHaveBeenCalledTimes(failure === 'quotes' ? 0 : n);
      expect(db.__get('paypal_webhook_log/txn-1').status).toBe('quote_check_failed');
      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect(notifySpy).toHaveBeenCalledWith('admin', expect.stringContaining('어느 예약인지 못 찾았어요'));
    }
    down = false;
    expect(await deliver(type)).toMatchObject({ status: 200, json: { status: 'unmatched' } });
    expect(db.__get('paypal_webhook_log/txn-1').status).toBe('unmatched');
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
    for (const reply of [
      new Response('{}', { status: 401 }), new Response('{}', { status: 403 }),
      new Response('{'), new Response(''), new Response('null'), new Response('[]'), new Response('"error"'),
    ]) {
      capture.mockResolvedValueOnce(reply);
      expect(await deliver('CAPTURE.REFUNDED')).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
      expect(db.__get(path).pay.money).toBeUndefined();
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
  it.each(['FAILED', 'PENDING'])('견적 번호가 적힌 %s 소식은 옛 예약과 수기 입금 번호가 겹쳐도 견적에 적는다', async state => {
    const event = refund('R1', '59.00');
    db.__set('bookings/CAPQUOTE1', { status: 'CONFIRMED' });
    db.__set('pending_bookings/CT-1', { paypalTransactionId: 'CAPQUOTE1' });
    const notice = { event_type: `PAYMENT.REFUND.${state}`, resource: { ...event.resource, status: state, custom_id: ID } };
    expect(await send(notice)).toMatchObject({ status: 200, json: { status: 'quote_deposit_refunded' } });
    expect(db.__get(`deposit_quotes/${ID}`).pay.money.CAPQUOTE1.refunds.R1.state).toBe(state);
    expect(db.__get('bookings/CAPQUOTE1')).toEqual({ status: 'CONFIRMED' });
    expect(db.__get('pending_bookings/CT-1')).toEqual({ paypalTransactionId: 'CAPQUOTE1' });
  });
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
  it.each([400, 404, 422])('환불 실패 알림은 바로 한 번 가고, 재전송에서 조회가 %i이면 미매칭으로 끝낸다', async status => {
    const real = global.fetch;
    global.fetch = vi.fn(async (url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? { ok: false, status: 500, text: async () => '{}' } : (real as any)(url, init))) as never;
    const failed = { ...refund('R9', '50.00', 'CAPOTHER'), event_type: 'PAYMENT.REFUND.FAILED' };
    for (let n = 0; n < 2; n += 1) expect(await send(failed)).toMatchObject({ status: 503, json: { reason: 'quote_refund_not_written' } });
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy.mock.calls[0][1]).toContain('어느 예약인지 못 찾았어요');
    global.fetch = vi.fn(async (url: any, init: any) => (String(url).includes('/v2/payments/captures/') ? { ok: false, status, text: async () => '{}' } : (real as any)(url, init))) as never;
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
