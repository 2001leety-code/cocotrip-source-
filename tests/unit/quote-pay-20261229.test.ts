// 견적 손님의 보증금 결제(api/_shared/quote-pay.js): 한 번만 청구, 모르는 동안 새 주문 없음, 금액은 서버 것만.
import { describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createQuotePay, newPayKey, quotePayUrl, readPayLink } from '../../api/_shared/quote-pay.js';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { createQuotePayHandler } from '../../api/quote-pay.js';
import { depositView, openOwnerView, OWNER_VIEW_FIELDS, sealOwnerView } from '../../api/_shared/owner-alert-view.js';
import { eventFromSource } from '../../api/_shared/owner-notification-policy.js';
import { readQuote, stepQuote } from '../../api/_shared/deposit-quote.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const ID = `q${'a1'.repeat(12)}`;
const KEY = newPayKey();
const LINK = `${ID}.${KEY}`;
const NOW = Date.parse('2027-01-04T03:00:00Z');
const input = { guestName: 'Mina Test', guestEmail: 'mina@example.com', language: 'en', pax: 4, totalKRW: 700_000, depositKRW: 140_000, stopWait: true, days: [{ date: '2027-05-03', place: '무주', balanceKRW: 280_000 }, { date: '2027-05-06', place: '무주', balanceKRW: 280_000 }] };
const quoteDoc = (patch = {}) => ({ ...(readQuote(input, { today: '2027-01-04' }) as Any).quote, payKey: KEY, env: 'sandbox', status: 'sent', rev: 2, createdAtMs: NOW, updatedAtMs: NOW, ...patch });
const captured = (id: string, value = '103.70', status = 'COMPLETED', currency = 'USD') => ({ id, status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: `CAP${id}`, status, amount: { value, currency_code: currency } }] } }] });

function shop(patch = {}) {
  const db = createFakeFirestore({ [`deposit_quotes/${ID}`]: quoteDoc(patch) }) as Any;
  let clock = NOW;
  let made = 0;
  const orders = new Map<string, Any>();
  const paypal = {
    create: vi.fn(async ({ n }: { n: number }) => { made += 1; const id = `ORDER${'0'.repeat(8)}${n}`; if (!orders.has(id)) orders.set(id, { id, status: 'CREATED' }); return id; }),
    lookup: vi.fn(async (id: string) => orders.get(id) || null),
    captured: vi.fn(async (cap: string) => (cap.startsWith('CAPORDER') ? { quoteID: ID, orderID: cap.slice(3) } : null)),
    refund: vi.fn(async () => 'PENDING'),
    capture: vi.fn(async (id: string) => { const body = captured(id); orders.set(id, body); return { status: 201, body, parseError: false }; }),
  };
  const tell = vi.fn(async () => undefined);
  const pay = createQuotePay({ db, env: 'sandbox', paypal, tell, stamp: () => 'STAMP', now: () => clock }) as Any;
  return { db, pay, paypal, orders, tell, made: () => made, wait: (ms: number) => { clock += ms; }, quote: () => db.__get(`deposit_quotes/${ID}`), booking: (n: number) => db.__get(`bookings/MANUAL-${ID}-${n}`) };
}

describe('링크', () => {
  it('열쇠가 다르거나 다른 결제 환경의 견적이면 없는 것으로 답한다', async () => {
    expect(readPayLink(quotePayUrl('https://x', ID, KEY).split('#t=')[1])).toEqual({ id: ID, key: KEY });
    for (const bad of ['', ID, `${ID}.`, `${ID}.${'x'.repeat(22)}`, `${LINK}.x`, null]) expect(await shop().pay.view(bad)).toBeNull();
    expect(await shop({ env: 'live' }).pay.view(LINK)).toBeNull();
    expect(await shop({ payKey: undefined }).pay.view(LINK)).toBeNull();
  });
  it('손님에게는 금액과 날짜만 보이고, 우리만 보는 장소와 메일과 열쇠는 안 보인다', async () => {
    const seen = await shop().pay.view(LINK);
    expect(seen).toMatchObject({ state: 'open', depositUSD: '$103.70', depositKRW: 140_000, totalKRW: 700_000, days: [{ date: '2027-05-03', balanceKRW: 280_000 }, { date: '2027-05-06', balanceKRW: 280_000 }] });
    expect(JSON.stringify(seen)).not.toMatch(/무주|guestEmail|payKey/);
  });
  it('그만둔 견적과 첫날이 지난 견적은 닫힌다', async () => {
    expect(await shop({ status: 'canceled' }).pay.view(LINK)).toEqual({ state: 'closed' });
    const late = shop(); late.wait(200 * 86_400_000);
    expect(await late.pay.view(LINK)).toEqual({ state: 'closed' });
    expect(await late.pay.order(LINK, true)).toEqual({ state: 'closed' });
    expect(late.paypal.create).not.toHaveBeenCalled();
  });
});

describe('내기', () => {
  it('동의해야 주문이 생기고, 내면 확인과 날마다의 예약과 알림이 한 번에 된다', async () => {
    const s = shop();
    expect(await s.pay.order(LINK, false)).toEqual({ state: 'agree' });
    const { orderID } = await s.pay.order(LINK, true);
    expect(s.paypal.create).toHaveBeenCalledWith({ id: ID, n: 1, cents: 10_370 });
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'paid' });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', captureID: `CAP${orderID}` } });
    expect(s.booking(1)).toMatchObject({ tourDate: '2027-05-03', balanceDueKRW: 280_000, quoteOrderID: orderID, paypalEnvironment: 'sandbox', createdAt: 'STAMP' });
    expect(s.booking(2)).toMatchObject({ tourDate: '2027-05-06', balanceDueKRW: 280_000 });
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['paid']);
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'paid' });
  });
  it('글을 보냈다고 누르기 전에 손님이 내도 받는다', async () => {
    const s = shop({ status: 'draft', rev: 1 });
    const { orderID } = await s.pay.order(LINK, true);
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'paid' });
  });
  it('두 창에서 열어도 주문은 하나이고, 둘이 함께 눌러도 한 번만 청구한다', async () => {
    const s = shop();
    const [a, b] = await Promise.all([s.pay.order(LINK, true), s.pay.order(LINK, true)]);
    expect(a.orderID).toBe(b.orderID);
    expect((await s.pay.order(LINK, true)).orderID).toBe(a.orderID);
    const said = await Promise.all([s.pay.capture(LINK, a.orderID), s.pay.capture(LINK, a.orderID)]);
    expect(said.map((x: Any) => x.state).sort()).toEqual(['checking', 'paid']);
    expect(s.paypal.capture).toHaveBeenCalledTimes(1);
    expect(s.tell).toHaveBeenCalledTimes(1);
  });
  it('카드가 거절되면 돈이 안 나갔다고 하고 같은 주문으로 다시 낸다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 422, body: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] } as Any, parseError: false });
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'declined' });
    expect((await s.pay.order(LINK, true)).orderID).toBe(orderID);
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'paid' });
    // 같은 요청 번호면 PayPal 이 앞의 거절을 다시 줄 수 있어 차례를 올린다
    expect(s.paypal.capture.mock.calls).toEqual([[orderID, 1], [orderID, 2]]);
  });
  it('열어 둔 지 오래된 주문은 냈는지 물어본 뒤에만 새로 만든다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.wait(3 * 3_600_000);
    s.paypal.lookup.mockResolvedValueOnce(null);
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
    expect((await s.pay.order(LINK, true)).orderID).not.toBe(orderID);
    expect(s.paypal.create).toHaveBeenLastCalledWith({ id: ID, n: 2, cents: 10_370 });
  });
});

describe('답이 끊겼을 때', () => {
  it('PayPal 이 받았으면 마저 확인한다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockImplementationOnce(async (id: string) => { s.orders.set(id, captured(id)); throw new Error('timeout'); });
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'paid' });
    expect(s.tell).toHaveBeenCalledTimes(1);
  });
  it('PayPal 도 모르면 새 주문도 새 청구도 만들지 않고, 나중에 알게 되면 저절로 끝난다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockRejectedValueOnce(new Error('timeout'));
    s.paypal.lookup.mockResolvedValue(null);
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
    s.wait(120_000);
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'checking' });
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
    expect([s.paypal.create.mock.calls.length, s.paypal.capture.mock.calls.length]).toEqual([1, 1]);
    s.paypal.lookup.mockResolvedValue(captured(orderID));
    expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 1 });
    expect(s.quote().status).toBe('paid');
  });
  it('여섯 시간이 지나도 모르면 운영자를 한 번 부르고, 그 뒤에 돈이 보이면 저절로 끝낸다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockRejectedValueOnce(new Error('timeout'));
    s.paypal.lookup.mockResolvedValue(null);
    await s.pay.capture(LINK, orderID);
    s.wait(7 * 3_600_000);
    await s.pay.sweep(); await s.pay.sweep();
    expect(s.quote().pay.state).toBe('lost');
    expect((await s.pay.view(LINK)).state).toBe('checking');
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'checking' });
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review']);
    s.paypal.lookup.mockResolvedValue(captured(orderID));
    expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 1 });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured' } });
    expect(s.booking(2)).toBeTruthy();
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review', 'paid']);
  });
  it('이레가 지나도 모르면 안 낸 것으로 보아 손님 정보가 제때 지워진다', async () => {
    const s = shop({ status: 'canceled', pay: { n: 1, orderID: 'ORDERLOST0001', state: 'lost', createdAtMs: NOW, chargingAtMs: NOW } });
    s.paypal.lookup.mockResolvedValue(null);
    s.wait(6 * 86_400_000);
    await s.pay.sweep();
    expect(s.quote().pay.state).toBe('lost');
    s.wait(2 * 86_400_000);
    await s.pay.sweep();
    expect(s.quote().pay.state).toBe('dead');
  });
  it('모르던 동안 손으로 확인한 견적에 돈이 뒤늦게 보이면 예약을 또 넣지 않고 알린다', async () => {
    const s = shop({ status: 'paid', pay: { n: 1, orderID: 'ORDERLATE0001', state: 'captured', createdAtMs: NOW, chargingAtMs: NOW } });
    s.orders.set('ORDERLATE0001', captured('ORDERLATE0001'));
    expect(await s.pay.settleOrder('ORDERLATE0001')).toBe(true);
    expect(await s.pay.settleOrder('ORDERLATE0001')).toBe(true);
    expect(s.quote().pay.captureID).toBe('CAPORDERLATE0001');
    expect(s.booking(1)).toBeFalsy();
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['paid']);
  });
  it('함수가 청구하다 죽었으면 90초 뒤부터 물어본다', async () => {
    const s = shop({ pay: { n: 1, orderID: 'ORDERDEAD001', state: 'charging', createdAtMs: NOW, chargingAtMs: NOW } });
    s.orders.set('ORDERDEAD001', captured('ORDERDEAD001'));
    expect((await s.pay.view(LINK)).state).toBe('checking');
    expect(s.paypal.lookup).not.toHaveBeenCalled();
    s.wait(91_000);
    expect((await s.pay.view(LINK)).state).toBe('paid');
  });
});

describe('돌려준 보증금', () => {
  const paid = async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    await s.pay.capture(LINK, orderID);
    s.tell.mockClear();
    return { ...s, cap: `CAP${orderID}` };
  };
  it('모두 돌려주면 견적과 예약이 닫히고, 손님 링크는 돌려줬다고 말한다', async () => {
    const s = await paid();
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', refundedCents: 10_370 } });
    expect(s.booking(1)).toMatchObject({ status: 'cancelled', adminStatus: 'cancelled', balanceDueKRW: 0, tourDate: '2027-05-03' });
    expect(s.booking(2).status).toBe('cancelled');
    expect((await s.pay.view(LINK)).state).toBe('refunded');
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'refunded' });
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returned']);
    expect((stepQuote(s.quote(), 'deposit', { nowMs: NOW, by: 'x' }) as Any).code).toBe('REFUNDED');
  });
  it('일부만 돌려주면 예약은 그대로이고, 나머지까지 돌려주면 닫힌다', async () => {
    const s = await paid();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 5_000 });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 5_000 } });
    expect(s.booking(1).status).not.toBe('cancelled');
    await s.pay.refunded(s.cap, { id: 'R2', cents: 5_370 });
    expect(s.quote().status).toBe('canceled');
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returnedPart', 'returned']);
  });
  it('현장에서 이미 받은 돈이 있으면 예약을 닫지 않는다', async () => {
    const s = await paid();
    const quote = s.quote();
    await s.db.collection('deposit_quotes').doc(ID).set({ ...quote, days: [{ ...quote.days[0], state: 'got' }, quote.days[1]] });
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'refunded' } });
    expect(s.booking(2).status).not.toBe('cancelled');
    expect((await s.pay.view(LINK)).state).toBe('paid');
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returnedKept']);
  });
  it('금액이 달라 확인하던 돈은 들어온 만큼 돌려주면 끝난다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 201, body: captured(orderID, '10.37'), parseError: false });
    await s.pay.capture(LINK, orderID);
    expect(s.quote().pay.state).toBe('review');
    await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 1_037 });
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded' } });
  });
  it('처리 중인 환불은 돌려준 것으로 세지 않고, 끝나면 한 번만 닫는다. 끝난 소식이 안 와도 PayPal 에 물어 안다', async () => {
    const s = await paid();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 0, refundWait: true } });
    expect(s.booking(1).status).not.toBe('cancelled');
    await s.pay.sweep();
    expect(s.quote().status).toBe('paid');
    s.paypal.refund.mockResolvedValue('COMPLETED');
    await s.pay.sweep();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', refundedCents: 10_370, refundWait: false } });
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returning', 'returned']);
  });
  it('끝났다던 환불이 실패하면 견적과 예약이 되돌아오고, 다시 돌려주면 닫힌다', async () => {
    const s = await paid();
    const before = [s.quote(), s.booking(1), s.booking(2)];
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
    expect(s.quote()).toMatchObject({ status: 'paid', days: before[0].days, pay: { state: 'captured', refundedCents: 0 } });
    expect(s.quote().pay.undo).toBeUndefined();
    for (const n of [1, 2]) expect(s.booking(n)).toMatchObject({ status: before[n].status, adminStatus: before[n].adminStatus, balanceDueKRW: before[n].balanceDueKRW });
    expect((await s.pay.view(LINK)).state).toBe('paid');
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 }); // 늦게 온 옛 소식
    expect(s.quote().status).toBe('paid');
    await s.pay.refunded(s.cap, { id: 'R2', cents: 10_370 });
    expect(s.quote().status).toBe('canceled');
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returned', 'refundFailed', 'returned']);
  });
  it('손으로 확인한 직후 바로 돌려줘도 견적과 예약이 닫힌다', async () => {
    const s = await paid();
    const { n, orderID, state } = s.quote().pay;
    await s.db.collection('deposit_quotes').doc(ID).set({ ...s.quote(), pay: { n, orderID, state } });
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, customID: 'CT-1' })).toBe(false);
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', captureID: s.cap } });
    expect(s.booking(2).status).toBe('cancelled');
  });
  it('다른 길로 보증금을 받은 뒤 겹쳐 들어온 돈만 돌려주면 예약은 그대로다', async () => {
    for (const known of [true, false]) {
      const s = shop();
      const { orderID } = await s.pay.order(LINK, true);
      await s.db.collection('deposit_quotes').doc(ID).set({ ...s.quote(), status: 'paid' });
      s.orders.set(orderID, captured(orderID));
      if (known) { await s.pay.settleOrder(orderID); expect(s.quote().pay).toMatchObject({ state: 'review', extra: true }); }
      s.tell.mockClear();
      await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 10_370 });
      expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'refunded', extra: true } });
      expect((await s.pay.view(LINK)).state).toBe('paid');
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returnedExtra']);
    }
  });
  it('답을 모르던 주문이 이미 돌려준 돈이면, 안 낸 것으로 보고 새 주문을 만들지 않는다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    s.orders.set(orderID, captured(orderID, '103.70', 'REFUNDED'));
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
    expect(s.quote().pay).toMatchObject({ state: 'review', captureID: `CAP${orderID}` });
    await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 10_370 });
    expect(s.quote().status).toBe('canceled');
  });
  it('견적의 돈이 아니면 웹훅은 하던 대로 간다', async () => {
    expect(await shop().pay.refunded('CAPOTHER', { id: 'R1', cents: 100 })).toBe(false);
  });
});

describe('이상한 돈', () => {
  it('금액이나 통화가 다르면 예약을 넣지 않고 운영자가 본다', async () => {
    for (const body of [captured('ORDER000000001', '10.37'), captured('ORDER000000001', '103.70', 'COMPLETED', 'EUR')]) {
      const s = shop();
      const { orderID } = await s.pay.order(LINK, true);
      s.paypal.capture.mockResolvedValueOnce({ status: 201, body: { ...body, id: orderID } as Any, parseError: false });
      expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
      expect([s.quote().status, s.quote().pay.state, s.booking(1)]).toEqual(['sent', 'review', undefined]);
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review']);
    }
  });
  it('PayPal 이 검토 중이면 기다리고, 끝나면 웹훅이 확인한다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 201, body: captured(orderID, '103.70', 'PENDING'), parseError: false });
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
    expect(s.quote()).toMatchObject({ status: 'sent', pay: { state: 'pending' } });
    s.orders.set(orderID, captured(orderID));
    expect(await s.pay.settleOrder(orderID)).toBe(true);
    expect(await s.pay.settleOrder(orderID)).toBe(true);
    expect(s.quote().status).toBe('paid');
    expect(s.tell).toHaveBeenCalledTimes(1);
  });
  it('그만둔 견적에 돈이 들어오면 되살리지 않고 운영자를 부른다', async () => {
    const s = shop({ status: 'canceled', pay: { n: 1, orderID: 'ORDERLATE001', state: 'open', createdAtMs: NOW } });
    s.orders.set('ORDERLATE001', captured('ORDERLATE001'));
    await s.pay.settleOrder('ORDERLATE001');
    expect([s.quote().status, s.quote().pay.state, s.booking(1)]).toEqual(['canceled', 'review', undefined]);
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review']);
    // 운영자가 PayPal 을 보고 손으로 되살린다. 확인할 일 표시도 함께 끝난다.
    const by = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a' }), loadDb: async () => s.db, loadStamp: async () => () => 'STAMP' } as Any);
    let out = '';
    s.db.__set('admin_config/runtime_flags', { deposit_quote_enabled: true });
    await by({ method: 'POST', headers: {}, query: {}, body: { action: 'deposit', id: ID, rev: s.quote().rev } } as Any, { writeHead: () => undefined, end: (text: string) => { out = text; } } as Any);
    expect(JSON.parse(out).quote).toMatchObject({ status: 'paid', pay: 'link' });
    expect(s.booking(1)).toMatchObject({ tourDate: '2027-05-03' });
    expect((await s.pay.view(LINK)).state).toBe('paid');
  });
  it('견적의 주문이 아니면 웹훅은 하던 대로 간다', async () => {
    expect(await shop().pay.settleOrder('ORDEROTHER01')).toBe(false);
  });
});

describe('문 (api/quote-pay.js)', () => {
  const call = async (body: Any, on = true, method = 'POST') => {
    const s = shop();
    let status = 0; let out = '';
    await createQuotePayHandler({ load: async () => ({ pay: s.pay, on: async () => on }) } as Any)({ method, body } as Any, { writeHead: (code: number) => { status = code; }, end: (text: string) => { out = text; } } as Any);
    return { status, json: JSON.parse(out), s };
  };
  it('스위치가 꺼져 있으면 새로 내지 못한다', async () => {
    for (const body of [{ payToken: LINK, action: 'view' }, { payToken: LINK, action: 'order', agreed: true }, { payToken: LINK, action: 'capture', orderID: 'ORDER000000001' }]) {
      const off = await call(body, false);
      expect(off.json.data).toEqual({ state: 'closed' });
      expect(off.s.paypal.create).not.toHaveBeenCalled();
      expect(off.s.paypal.capture).not.toHaveBeenCalled();
    }
  });
  it('모르는 링크는 404, 이상한 부탁은 400, GET 은 405', async () => {
    expect((await call({ payToken: 'x', action: 'view' })).status).toBe(404);
    expect((await call({ payToken: LINK, action: 'refund' })).status).toBe(400);
    expect((await call({ payToken: LINK, action: 'capture', orderID: '../x' })).status).toBe(400);
    expect((await call({}, true, 'GET')).status).toBe(405);
    expect((await call({ payToken: LINK, action: 'order', agreed: true })).json).toMatchObject({ ok: true, data: { state: 'open' } });
  });
});

describe('컨트롤 앱 알림', () => {
  it('구글을 지나는 글에는 금액과 날짜와 인원만 있고, 이름과 메일과 장소는 없다. 누르면 그 견적이 열린다', async () => {
    const view = depositView(ID, quoteDoc(), NOW) as Any;
    expect(view.title).toBe('보증금 140,000원이 들어왔어요');
    expect(view.body).toContain('4명');
    expect(view.path).toBe(`/admin/quotes?focus=${ID}`);
    expect(JSON.stringify(view)).not.toMatch(/Mina|mina@|무주/);
    expect(OWNER_VIEW_FIELDS.deposit_quotes).not.toContain('guestName');
    // 장부에는 견적 번호도 잠가서 남는다
    const secret = 's'.repeat(43);
    const sealed = sealOwnerView(view, secret) as Any;
    expect(JSON.stringify(sealed)).not.toContain(ID);
    expect((openOwnerView(sealed, secret) as Any).path).toBe(view.path);
  });
  it('견적에서 온 예약은 날마다 또 울리지 않는다', () => {
    const row = { status: 'CONFIRMED', bookingRef: 'MANUAL-x-1' };
    expect(eventFromSource('bookings', 'x', row)).toMatchObject({ kind: 'booking' });
    expect(eventFromSource('bookings', 'x', { ...row, quoteId: ID })).toBeNull();
  });
});
