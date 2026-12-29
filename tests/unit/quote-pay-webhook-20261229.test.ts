/* eslint-disable @typescript-eslint/no-explicit-any -- 웹훅을 통째로 부르는 가짜 요청과 응답. */
// PayPal 웹훅과 견적 보증금: 돌려준 돈은 견적과 예약에 적히고, 다른 결제는 견적을 읽지 않아 늦어지지 않는다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
