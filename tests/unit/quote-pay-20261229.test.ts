// 견적 손님의 보증금 결제(api/_shared/quote-pay.js): 한 번만 청구, 모르는 동안 새 주문 없음, 금액은 서버 것만.
import { describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createQuotePay, newPayKey, ORDER_GONE, quotePayUrl, readPayLink } from '../../api/_shared/quote-pay.js';
import { paypalFor } from '../../api/_shared/quote-pay-live.js';
import * as paypalApi from '../../api/_shared/paypal.js';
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
    captured: vi.fn(async (cap: string) => (cap.startsWith('CAPORDER') ? { quoteID: ID, orderID: cap.slice(3), value: '103.70' } : null)),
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
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', captureIDs: [`CAP${orderID}`], money: { [`CAP${orderID}`]: { orderID, cents: 10_370 } } } });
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

describe('PayPal에서 사라진 주문', () => {
  const old = { n: 3, orderID: 'ORDEROLD00003', state: 'open', createdAtMs: NOW - 14 * 3_600_000 };

  it('실제 조회에서 404와 RESOURCE_NOT_FOUND가 함께 온 때만 새 주문을 만든다', async () => {
    const s = shop({ pay: old });
    s.paypal.lookup.mockImplementation(paypalFor('sandbox').lookup);
    const token = vi.spyOn(paypalApi, 'getPaypalAccessToken').mockResolvedValue({ accessToken: 'test', baseUrl: 'https://paypal.test' });
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));
    try {
      const missing = JSON.stringify({ name: 'RESOURCE_NOT_FOUND' });
      expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
      for (const status of [401, 403, 429, 500, 200]) {
        request.mockResolvedValueOnce(new Response(missing, { status }));
        expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
      }
      for (const body of ['<html>', '{}', '{"name":"OTHER"}']) {
        request.mockResolvedValueOnce(new Response(body, { status: 404 }));
        expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
      }
      expect(s.paypal.create).not.toHaveBeenCalled();
      request.mockResolvedValueOnce(new Response(missing, { status: 404 }));
      const fresh = await s.pay.order(LINK, true);
      expect(fresh).toEqual({ state: 'open', orderID: expect.any(String) });
      expect(fresh.orderID).not.toBe(old.orderID);
      expect(s.quote().pay).toMatchObject({ n: 4, orderID: fresh.orderID });
    } finally { request.mockRestore(); token.mockRestore(); }
  });
  it('150분이 지나지 않았거나 방금 청구했으면 기다린다', async () => {
    for (const patch of [{ createdAtMs: null }, { createdAtMs: NOW }, { createdAtMs: NOW - 150 * 60_000 }, { chargingAtMs: NOW - 89_999 }]) {
      const s = shop({ pay: { ...old, ...patch } });
      s.paypal.lookup.mockResolvedValue(ORDER_GONE);
      expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
      expect(s.paypal.create).not.toHaveBeenCalled();
    }
  });
  it('두 창이 같은 새 번호를 받고, 옛 번호로는 청구하지 못해도 늦은 입금은 적힌다', async () => {
    const s = shop({ pay: { ...old, chargingAtMs: NOW - 90_000 } });
    s.paypal.lookup.mockResolvedValue(ORDER_GONE);
    const [a, b] = await Promise.all([s.pay.order(LINK, true), s.pay.order(LINK, true)]);
    expect(a).toEqual({ state: 'open', orderID: expect.any(String) });
    expect(b).toEqual(a);
    expect(s.quote().pay).toMatchObject({ n: 4, orderID: a.orderID });
    expect(s.orders.size).toBe(1);
    expect(await s.pay.capture(LINK, old.orderID)).toEqual({ state: 'busy' });
    await expect(s.pay.settleOrder(old.orderID, ID)).rejects.toThrow('QUOTE_ORDER_NOT_READABLE');
    s.paypal.lookup.mockResolvedValue(captured(old.orderID));
    expect(await s.pay.settleOrder(old.orderID, ID)).toBe(true);
    expect(s.quote().pay.money[`CAP${old.orderID}`]).toMatchObject({ orderID: old.orderID, cents: 10_370 });
    expect(await s.pay.capture(LINK, a.orderID)).toEqual({ state: 'paid' });
    expect(s.paypal.capture).not.toHaveBeenCalled();
  });
  it('이미 보낸 청구의 결과를 모를 때는 주문이 사라져도 다시 받지 않는다', async () => {
    const s = shop({ pay: { ...old, state: 'unknown', chargingAtMs: NOW - 120_000 } });
    s.paypal.lookup.mockResolvedValue(ORDER_GONE);
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'checking' });
    expect(s.quote().pay.state).toBe('unknown');
    expect(s.paypal.create).not.toHaveBeenCalled();
  });
  it('조회 중 옛 주문으로 청구가 나갔다 돌아오면 새 번호를 저장하지 않는다', async () => {
    const s = shop({ pay: old });
    s.paypal.capture.mockResolvedValueOnce({ status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] } } as Any);
    s.paypal.lookup.mockImplementationOnce(async () => {
      await s.pay.capture(LINK, old.orderID);
      return ORDER_GONE;
    });
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
    expect(s.quote().pay).toMatchObject({ ...old, tries: 1 });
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
    const s = shop({ status: 'canceled', pay: { n: 1, orderID: 'ORDERLOST0001', state: 'lost', createdAtMs: NOW, chargingAtMs: NOW, askAtMs: NOW } });
    s.paypal.lookup.mockResolvedValue(null);
    s.wait(6 * 86_400_000);
    await s.pay.sweep();
    expect(s.quote().pay.state).toBe('lost');
    s.wait(2 * 86_400_000);
    await s.pay.sweep();
    expect(s.quote().pay.state).toBe('dead');
  });
  it('모르던 동안 손으로 확인한 견적에 돈이 뒤늦게 보이면 예약을 또 넣지 않고 알린다', async () => {
    const s = shop({ status: 'paid', pay: { n: 1, orderID: 'ORDERLATE0001', state: 'captured', linked: true, createdAtMs: NOW, chargingAtMs: NOW } });
    s.orders.set('ORDERLATE0001', captured('ORDERLATE0001'));
    expect(await s.pay.settleOrder('ORDERLATE0001')).toBe(true);
    expect(await s.pay.settleOrder('ORDERLATE0001')).toBe(true);
    expect(s.quote().pay).toMatchObject({ state: 'captured', captureIDs: ['CAPORDERLATE0001'] });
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

/** 컨트롤에서 '보증금 받음'을 누른다. rev 를 안 주면 방금 읽은 화면이다. */
async function press(s: Any, body: Any = {}) {
  await s.db.collection('admin_config').doc('runtime_flags').set({ deposit_quote_enabled: true });
  let out: Any;
  await (createAdminQuotesHandler({ authenticate: async () => ({ ok: true, email: 'a' }), loadDb: async () => s.db, loadStamp: async () => () => 'STAMP', now: () => NOW + 7 * 3_600_000 } as Any) as Any)({ method: 'POST', headers: {}, query: {}, body: { action: 'deposit', id: ID, rev: s.quote().rev, ...body } }, { writeHead: () => undefined, end: (text: string) => { out = JSON.parse(text); } });
  return out;
}

describe('PC 두 번째 검사에서 찾은 순서', () => {
  const lost = async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    s.paypal.lookup.mockResolvedValue(null);
    await s.pay.capture(LINK, orderID);
    s.wait(7 * 3_600_000);
    await s.pay.sweep();
    s.paypal.lookup.mockImplementation(async (id: string) => s.orders.get(id) || null);
    return { ...s, orderID, cap: `CAP${orderID}` };
  };
  it('"다른 길로 받았어요"를 연 사이 링크 돈이 먼저 확정돼도 두 번 받음으로 남아, 링크 돈만 돌려줘도 예약이 산다', async () => {
    const s = await lost();
    const { rev } = s.quote(); // 화면이 읽은 때
    s.orders.set(s.orderID, captured(s.orderID));
    await s.pay.settleOrder(s.orderID);
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured' } });
    const booked = [s.booking(1), s.booking(2)];
    expect(await press(s, { rev, from: 'other' })).toMatchObject({ ok: true, quote: { status: 'paid', pay: 'twice' } });
    const after = s.quote();
    expect(after.pay).toMatchObject({ extra: true, state: 'review', captureIDs: [s.cap] });
    await press(s, { rev, from: 'other' }); // 또 눌러도 한 번만 적힌다
    expect(s.quote()).toEqual(after);
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'refunded', extra: true } });
    expect([s.booking(1), s.booking(2)]).toEqual(booked);
  });
  it('환불이 실패한 뒤 "링크로 들어왔어요"를 누르면 취소됐던 예약이 정말 다시 들어가고, 사람이 고친 것은 남는다', async () => {
    for (const change of ['고침', '지움', '되살림']) {
      const s = await lost();
      s.orders.set(s.orderID, captured(s.orderID));
      await s.pay.settleOrder(s.orderID);
      const book = s.db.collection('bookings').doc(`MANUAL-${ID}-1`);
      await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
      if (change === '지움') await book.delete();
      else await book.update({ memo: '기사님께 말함', tourDate: '2027-05-04', updatedAt: 5, ...(change === '되살림' ? { status: 'confirmed', adminStatus: 'confirmed' } : {}) });
      await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
      expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'review' } });
      expect(await press(s, { from: 'link' })).toMatchObject({ ok: true, quote: { status: 'paid', pay: 'link' } });
      for (const n of [1, 2]) expect(s.booking(n)).toMatchObject({ status: 'confirmed', adminStatus: 'confirmed', balanceDueKRW: 280_000 });
      expect(s.booking(1)).toMatchObject(change === '지움' ? { tourDate: '2027-05-03' } : { tourDate: '2027-05-04', memo: '기사님께 말함' });
      // 다시 돌려주면 다시 닫힌다
      await s.pay.refunded(s.cap, { id: 'R2', cents: 10_370 });
      expect([s.quote().status, s.booking(1).status, s.booking(2).status]).toEqual(['canceled', 'cancelled', 'cancelled']);
    }
  });
  it('돌려주기 전부터 예약 하나가 없었으면, 환불이 실패해도 저절로 확정으로 바꾸지 않고 운영자가 정한다', async () => {
    const s = await lost();
    s.orders.set(s.orderID, captured(s.orderID));
    await s.pay.settleOrder(s.orderID);
    await s.db.collection('bookings').doc(`MANUAL-${ID}-2`).delete();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'review' } });
    expect(s.tell.mock.calls.at(-1)![0]).toBe('refundFailedLook');
  });
  it('링크 돈을 돌려준 뒤 다른 길로 받은 보증금을 적으면 예약이 다시 살아난다', async () => {
    const s = await lost();
    s.orders.set(s.orderID, captured(s.orderID));
    await s.pay.settleOrder(s.orderID);
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    expect((await press(s)).ok).toBe(false);
    expect(await press(s, { from: 'other' })).toMatchObject({ ok: true, quote: { status: 'paid', pay: 'extra' } });
    expect([s.booking(1).status, s.booking(2).status]).toEqual(['confirmed', 'confirmed']);
    expect((await s.pay.view(LINK)).state).toBe('paid');
  });
  it('못 간 급한 알림은 갈 때까지 다시 보내고, 운영자가 정한 뒤에는 보내지 않는다', async () => {
    const s = await lost();
    s.orders.set(s.orderID, captured(s.orderID));
    await s.pay.settleOrder(s.orderID);
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
    s.tell.mockClear();
    s.tell.mockResolvedValueOnce(false as Any).mockResolvedValueOnce(false as Any);
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
    for (let i = 0; i < 4; i += 1) { s.wait(300_000); await s.pay.sweep(); }
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['refundFailed', 'refundFailed', 'refundFailed']);
    // 돌려준 뒤 사람이 고쳐서 확인할 일이 됐는데 알림이 못 갔다. 운영자가 화면에서 먼저 정했다
    await s.pay.refunded(s.cap, { id: 'R2', cents: 10_370 });
    await s.db.collection('bookings').doc(`MANUAL-${ID}-1`).update({ memo: 'x', updatedAt: 9 });
    s.tell.mockClear();
    s.tell.mockResolvedValueOnce(false as Any);
    await s.pay.refunded(s.cap, { id: 'R2', cents: 10_370, state: 'FAILED' });
    await press(s, { from: 'link' });
    await s.pay.sweep();
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['refundFailedLook']);
  });
  it('새 주문으로 바뀐 뒤 옛 주문의 돈이 늦게 들어와도 적히고, 새 주문의 돈까지 들어오면 두 번 받음으로 남는다', async () => {
    const s = shop();
    const { orderID: old } = await s.pay.order(LINK, true);
    s.wait(4 * 3_600_000);
    const { orderID: fresh } = await s.pay.order(LINK, true);
    expect(fresh).not.toBe(old);
    // 옛 주문의 돈이 아직 검토 중이면 적을 수 없다고 답해 웹훅이 운영자를 부른다
    s.orders.set(old, captured(old, '103.70', 'PENDING'));
    expect(await s.pay.settleOrder(old, ID)).toBe(false);
    s.orders.set(old, captured(old));
    expect(await s.pay.settleOrder(old, ID)).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', captureIDs: [`CAP${old}`] } });
    s.orders.set(fresh, captured(fresh));
    expect(await s.pay.settleOrder(fresh, ID)).toBe(true);
    expect(s.quote().pay).toMatchObject({ state: 'review', captureIDs: [`CAP${old}`, `CAP${fresh}`] });
    expect(s.quote().pay.extra).toBeUndefined();
    expect(s.tell.mock.calls.at(-1)![0]).toBe('twice');
    const booked = [s.booking(1), s.booking(2)];
    for (const [cap, id] of [[old, 'R1'], [fresh, 'R1']]) { // 어느 것을 돌려줘도 예약은 남는다
      const copy = s.quote();
      expect(await s.pay.refunded(`CAP${cap}`, { id, cents: 10_370 })).toBe(true);
      expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured' } });
      expect([s.booking(1), s.booking(2)]).toEqual(booked);
      await s.db.collection('deposit_quotes').doc(ID).set(copy);
    }
  });
  it('답을 모르는 결제가 많아도 돌아가며 모두 물어본다', async () => {
    const s = await lost();
    for (let i = 0; i < 5; i += 1) await s.db.collection('deposit_quotes').doc(`q${String(i).repeat(24)}`).set({ ...s.quote(), pay: { ...s.quote().pay, orderID: `ORDERMANY${i}` } });
    s.paypal.lookup.mockClear();
    for (let i = 0; i < 3; i += 1) { s.wait(300_000); await s.pay.sweep(2); }
    expect(new Set(s.paypal.lookup.mock.calls.map(([id]: Any) => id)).size).toBe(6);
  });
  it('받은 돈이 견적과 달랐으면 손님께 진짜로 돌려준 금액을 말한다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.orders.set(orderID, captured(orderID, '50.00'));
    await s.pay.settleOrder(orderID);
    await press(s, { from: 'link' });
    await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 5_000 });
    expect(await s.pay.view(LINK)).toEqual({ state: 'refunded', language: 'en', depositKRW: 0, depositUSD: '$50' });
  });
});

describe('두 번 들어온 돈의 장부', () => {
  /** 링크로 두 번 낸 견적. 옛 주문의 돈이 새 주문을 연 뒤에 들어왔다. */
  const twice = async (settled = true) => {
    const s = shop();
    const { orderID: old } = await s.pay.order(LINK, true);
    s.wait(4 * 3_600_000);
    const { orderID: fresh } = await s.pay.order(LINK, true);
    for (const id of [old, fresh]) s.orders.set(id, captured(id));
    if (settled) for (const id of [old, fresh]) await s.pay.settleOrder(id, ID);
    return { ...s, ids: [old, fresh] };
  };
  const alive = (s: Any) => [1, 2].map((n) => Boolean(s.booking(n) && s.booking(n).status === 'confirmed'));
  /** 새 주문을 청구했는데 답이 끊겼고, 앞 주문은 돌려준 돈이라고만 나온다. */
  const unanswered = async () => {
    const s = await twice(false);
    const [old, fresh] = s.ids;
    s.orders.set(old, captured(old, '103.70', 'REFUNDED'));
    s.orders.delete(fresh);
    s.paypal.capture.mockRejectedValueOnce(new Error('timeout'));
    expect(await s.pay.capture(LINK, fresh)).toEqual({ state: 'checking' });
    expect(s.quote().pay.state).toBe('unknown');
    return { ...s, old, fresh };
  };
  /** 줄마다의 차례는 지키면서 두 줄을 섞는 모든 방법. */
  const mixes = (a: Any[], b: Any[]): Any[][] => (!a.length ? [b] : !b.length ? [a] : [...mixes(a.slice(1), b).map((rest) => [a[0], ...rest]), ...mixes(a, b.slice(1)).map((rest) => [b[0], ...rest])]);
  const orders = (list: Any[]): Any[][] => (list.length < 2 ? [list] : list.flatMap((one, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [one, ...rest])));

  const confirmedByHand = async () => {
    const s = await unanswered();
    s.wait(7 * 3_600_000);
    await s.pay.sweep();
    expect((await press(s, { from: 'link' })).quote.pay).toBe('link');
    s.tell.mockClear();
    s.orders.set(s.old, captured(s.old));
    s.orders.set(s.fresh, captured(s.fresh, '103.70', 'REFUNDED'));
    return s;
  };
  it('이미 전액 환불된 둘째 입금은 손으로 확인한 첫 입금을 대신하지 않는다', async () => {
    const s = await confirmedByHand();
    s.tell.mockResolvedValueOnce(false as Any);
    await s.pay.settleOrder(s.fresh, ID);
    expect(s.quote().pay).toMatchObject({ linked: true, state: 'review', refundedCents: 10_370 });
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review']);
    await s.pay.refunded(`CAP${s.fresh}`, { id: 'R', cents: 10_370 });
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { linked: true, state: 'review', refundedCents: 10_370 } });
    expect(s.tell).toHaveBeenCalledTimes(1);
    expect(alive(s)).toEqual([true, true]);
    await s.pay.settleOrder(s.old, ID);
    s.tell.mockClear();
    await s.pay.sweep();
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['review']);
  });
  it('둘째 입금의 환불 실패와 전액 환불이 어떤 차례로 와도 손으로 확인한 첫 입금은 남는다', async () => {
    for (const order of orders(['B', 'R1', 'R2'])) {
      const s = await confirmedByHand();
      const where = order.join();
      for (const id of order) {
        if (id === 'B') expect(await s.pay.settleOrder(s.fresh, ID), where).toBe(true);
        else expect(await s.pay.refunded(`CAP${s.fresh}`, { id, cents: 10_370, state: id === 'R1' ? 'FAILED' : 'COMPLETED' }), where).toBe(true);
      }
      const check = () => {
        expect(alive(s), where).toEqual([true, true]);
        expect(s.quote(), where).toMatchObject({ status: 'paid', pay: { state: 'review', refundedCents: 10_370 } });
      };
      expect(s.quote().pay.linked, where).toBe(true);
      check();
      expect(await s.pay.settleOrder(s.old, ID), where).toBe(true);
      check();
    }
  });
  it('새 주문이 열린 동안 앞 주문의 일부 환불이 먼저 와도 입금 확인과 알림은 한 번이다', async () => {
    const s = await twice(false);
    const [old, fresh] = s.ids;
    s.orders.set(fresh, { id: fresh, status: 'CREATED' });
    await s.pay.refunded(`CAP${old}`, { id: 'R', cents: 5_000 });
    expect(await s.pay.capture(LINK, fresh)).toEqual({ state: 'checking' });
    expect(s.paypal.capture).not.toHaveBeenCalled();
    await s.pay.settleOrder(old, ID);
    const after = s.quote();
    expect(after).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 5_000 } });
    await s.pay.settleOrder(old, ID);
    expect(s.quote()).toEqual(after);
    expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returnedPart', 'paid']);
    for (const n of [1, 2]) expect(s.booking(n)).toMatchObject({ status: 'confirmed', quoteOrderID: old });
  });
  it('입금 처리 표시가 없는 옛 장부는 환불만 적힌 건을 확인하고 이미 받은 건은 다시 알리지 않는다', async () => {
    const s = await twice(false);
    const [old, fresh] = s.ids;
    const cap = `CAP${old}`;
    s.orders.set(fresh, { id: fresh, status: 'CREATED' });
    await s.pay.refunded(cap, { id: 'R', cents: 5_000 });
    const legacy = () => {
      const quote = s.quote();
      delete quote.pay.money[cap].capture;
      s.db.__set(`deposit_quotes/${ID}`, quote);
      return quote;
    };
    legacy();
    await s.pay.settleOrder(old, ID);
    expect(alive(s)).toEqual([true, true]);
    const paid = legacy();
    await s.db.collection('bookings').doc(`MANUAL-${ID}-1`).delete();
    s.tell.mockClear();
    await s.pay.settleOrder(old, ID);
    expect(s.quote()).toEqual(paid);
    expect(s.booking(1)).toBeUndefined();
    expect(s.tell).not.toHaveBeenCalled();
  });
  it('손으로 확인한 뒤의 세 소식과 새 주문을 열어 둔 뒤의 두 소식은 어떤 차례로 두 번 와도 결과가 같다', async () => {
    for (const hand of [true, false]) for (const order of orders(hand ? ['A', 'B', 'R'] : ['A', 'R'])) {
      const s = hand ? await confirmedByHand() : await twice(false);
      const [old, fresh] = s.ids;
      if (!hand) s.orders.set(fresh, { id: fresh, status: 'CREATED' });
      const booked = [s.booking(1), s.booking(2)];
      const cents = hand ? 10_370 : 5_000;
      const where = order.join();
      for (const what of order) {
        const send = () => what === 'R' ? s.pay.refunded(`CAP${hand ? fresh : old}`, { id: 'R', cents }) : s.pay.settleOrder(what === 'A' ? old : fresh, ID);
        expect(await send(), where).toBe(true);
        const after = s.quote();
        const calls = s.tell.mock.calls.length;
        expect(await send(), where).toBe(true);
        expect(s.quote(), where).toEqual(after);
        expect(s.tell, where).toHaveBeenCalledTimes(calls);
        if (hand) expect([s.booking(1), s.booking(2)], where).toEqual(booked);
      }
      expect(s.quote(), where).toMatchObject({ status: 'paid', pay: { state: hand ? 'review' : 'captured', refundedCents: cents } });
      expect(alive(s), where).toEqual([true, true]);
      expect((await press(s, { action: 'seen' })).quote.pay, where).toBe(hand ? 'review' : 'link');
      expect(s.tell.mock.calls.filter(([kind]: Any) => kind === 'paid'), where).toHaveLength(1);
    }
  });

  it('앞 주문의 환불이 처리 중일 때만 막고, 끝나면 열어 둔 새 주문으로 낼 수 있다', async () => {
    for (const first of ['환불', '입금']) {
      const s = await twice(false);
      const [old, fresh] = s.ids;
      s.orders.set(old, captured(old, '103.70', 'REFUNDED'));
      s.orders.set(fresh, { id: fresh, status: 'APPROVED' });
      if (first === '입금') await s.pay.settleOrder(old, ID);
      const back = (state: string) => s.pay.refunded(`CAP${old}`, { id: 'R', cents: 10_370, state });
      await back('PENDING');
      expect(await s.pay.capture(LINK, fresh)).toEqual({ state: 'checking' });
      expect(s.paypal.capture).not.toHaveBeenCalled();
      await back('COMPLETED');
      await back('PENDING');
      await back('COMPLETED');
      await s.pay.settleOrder(old, ID);
      expect(await s.pay.order(LINK, true)).toEqual({ state: 'open', orderID: fresh });
      expect(await s.pay.capture(LINK, fresh)).toEqual({ state: 'paid' });
      expect(s.paypal.capture).toHaveBeenCalledTimes(1);
    }
  });
  it('앞 주문의 환불로 닫은 뒤 새 주문의 답을 몰라도 손님 정보는 숨기고, 입금은 계속 확인한다', async () => {
    for (const edited of [false, true]) {
      const s = await unanswered();
      s.orders.set(s.old, captured(s.old));
      await s.pay.settleOrder(s.old, ID);
      await s.pay.refunded(`CAP${s.old}`, { id: 'R', cents: 10_370 });
      expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'unknown' } });
      expect(await s.pay.view(LINK)).toEqual({ state: 'closed' });
      expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 0 });
      if (edited) await s.db.collection('bookings').doc(`MANUAL-${ID}-1`).update({ memo: '날짜 변경' });
      const booked = [s.booking(1), s.booking(2)];
      s.tell.mockClear();
      s.orders.set(s.fresh, captured(s.fresh));
      expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 1 });
      if (edited) expect([s.booking(1), s.booking(2)]).toEqual(booked);
      else expect(alive(s)).toEqual([true, true]);
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual([edited ? 'review' : 'paid']);
      expect((await s.pay.view(LINK)).state).toBe(edited ? 'closed' : 'paid');
    }
  });
  it('손으로 본 돈이 앞 주문 하나라면 입금 소식이 와도 한 번이고 돌려주면 닫힌다', async () => {
    for (const first of ['손', '장부']) {
      const s = await unanswered();
      s.wait(7 * 3_600_000);
      await s.pay.sweep();
      s.orders.set(s.old, captured(s.old));
      if (first === '장부') await s.pay.refunded(`CAP${s.old}`, { id: 'R', cents: 10_370, state: 'PENDING' });
      expect((await press(s, { from: 'link' })).quote.pay).toBe('link');
      await s.pay.settleOrder(s.old, ID);
      await s.pay.settleOrder(s.old, ID);
      expect(s.quote().pay.state).toBe('captured');
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).not.toContain('twice');
      await s.pay.refunded(`CAP${s.old}`, { id: 'R', cents: 10_370 });
      expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded' } });
      expect(alive(s)).toEqual([false, false]);
    }
  });
  it('손으로 앞 주문을 보고 두 주문 모두 받았다. 새 주문의 환불 소식이 먼저 와도 예약은 남는다', async () => {
    for (const first of ['환불', '입금']) {
      const s = await unanswered();
      s.wait(7 * 3_600_000);
      await s.pay.sweep();
      await press(s, { from: 'link' });
      const booked = [s.booking(1), s.booking(2)];
      s.orders.set(s.old, captured(s.old));
      s.orders.set(s.fresh, captured(s.fresh));
      if (first === '입금') {
        await s.pay.settleOrder(s.old, ID);
        await s.pay.settleOrder(s.fresh, ID);
        expect((await press(s)).quote.pay).toBe('twice');
      }
      const back = () => s.pay.refunded(`CAP${s.fresh}`, { id: 'R', cents: 10_370 });
      await back(); await back();
      if (first === '환불') {
        expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'review', linked: true } });
        expect(s.tell.mock.calls.at(-1)![0]).toBe('review');
        expect((await press(s)).quote.pay).toBe('review');
      }
      expect([s.booking(1), s.booking(2)]).toEqual(booked);
      await s.pay.settleOrder(s.old, ID);
      await s.pay.settleOrder(s.fresh, ID);
      expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured' } });
      expect([s.booking(1), s.booking(2)]).toEqual(booked);
    }
  });

  it('앞 주문의 환불이 실패했거나 아직 처리 중이면 새 주문으로 또 받을 수 없다', async () => {
    for (const first of ['환불', '입금']) for (const state of ['FAILED', 'PENDING']) {
      const s = await twice(false);
      const [old, fresh] = s.ids;
      s.orders.set(old, captured(old, '103.70', 'REFUNDED'));
      s.orders.set(fresh, { id: fresh, status: 'APPROVED' });
      const refund = { id: 'R', cents: 10_370 };
      if (first === '입금') await s.pay.settleOrder(old, ID);
      if (state === 'FAILED') await s.pay.refunded(`CAP${old}`, refund);
      await s.pay.refunded(`CAP${old}`, { ...refund, state });
      expect((await s.pay.view(LINK)).state).toBe('checking');
      if (first === '환불') await s.pay.settleOrder(old, ID);
      expect(await s.pay.order(LINK, true)).toEqual({ state: 'checking' });
      expect(await s.pay.capture(LINK, fresh)).toEqual({ state: 'checking' });
      expect(s.paypal.capture).not.toHaveBeenCalled();
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toContain(state === 'FAILED' ? 'refundFailed' : 'returning');
    }
  });
  it('앞 주문의 입금과 환불 중 어느 소식이 먼저 와도 답을 모르는 새 주문을 끝까지 확인한다', async () => {
    for (const first of ['입금', '환불']) {
      const s = await unanswered();
      for (const what of [first, first === '입금' ? '환불' : '입금']) {
        if (what === '입금') await s.pay.settleOrder(s.old, ID);
        else await s.pay.refunded(`CAP${s.old}`, { id: 'R', cents: 10_370 });
        expect((await s.pay.view(LINK)).state).toBe('checking');
        expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 0 });
        expect(s.paypal.lookup).toHaveBeenLastCalledWith(s.fresh);
      }
      s.orders.set(s.fresh, captured(s.fresh));
      expect(await s.pay.sweep()).toEqual({ looked: 1, closed: 1 });
      const after = s.quote();
      expect(after).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 10_370 } });
      expect((await s.pay.view(LINK)).state).toBe('paid');
      for (const n of [1, 2]) expect(s.booking(n)).toMatchObject({ status: 'confirmed', quoteOrderID: s.fresh });
      await s.pay.settleOrder(s.fresh, ID);
      expect(s.quote()).toEqual(after);
      expect(s.tell.mock.calls.filter(([kind]: Any) => kind === 'paid')).toHaveLength(1);
    }
  });
  it('손으로 본 돈과 앞 주문의 환불만으로는 어느 돈인지 몰라 확인하고, 입금 줄이 오면 한 번만 센다', async () => {
    for (const before of [false, true]) {
      const s = await unanswered();
      s.wait(7 * 3_600_000);
      await s.pay.sweep();
      expect(s.quote().pay.state).toBe('lost');
      const back = () => s.pay.refunded(`CAP${s.old}`, { id: 'R', cents: 10_370 });
      if (before) await back();
      expect((await press(s, { from: 'link' })).quote.pay).toBe(before ? 'review' : 'link');
      const booked = [s.booking(1), s.booking(2)];
      if (!before) await back();
      expect(s.quote()).toMatchObject({ status: 'paid', pay: { linked: true, state: 'review' } });
      expect([s.booking(1), s.booking(2)]).toEqual(booked);
      s.orders.set(s.fresh, captured(s.fresh));
      await s.pay.settleOrder(s.fresh, ID);
      expect(s.quote().pay.state).toBe('captured');
      expect([s.booking(1), s.booking(2)]).toEqual(booked);
      await s.pay.refunded(`CAP${s.fresh}`, { id: 'S', cents: 10_370 });
      expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded' } });
      expect(alive(s)).toEqual([false, false]);
    }
  });

  it('환불이 어떤 차례로 오가도, 남은 보증금이 있는 동안만 예약이 살아 있다', async () => {
    const paths = [[['R', 'COMPLETED']], [['R', 'PENDING'], ['R', 'COMPLETED']], [['R', 'PENDING'], ['R', 'FAILED'], ['S', 'COMPLETED']], [['R', 'COMPLETED'], ['R', 'FAILED'], ['S', 'COMPLETED']]];
    let runs = 0;
    for (const hand of [false, true]) for (const a of paths) for (const b of paths) {
      for (const order of mixes(a.map(([id, state]) => [0, id, state]), b.map(([id, state]) => [1, id, state]))) {
        const s = await twice();
        if (hand) expect((await press(s, { from: 'other' })).quote.pay).toBe('twice');
        const back = [{}, {}] as Any[];
        for (const [i, id, state] of order) {
          for (let again = 0; again < 2; again += 1) expect(await s.pay.refunded(`CAP${s.ids[i]}`, { id: `${id}${i}`, cents: 10_370, state })).toBe(true); // 같은 소식은 두 번 온다
          back[i][id] = state;
          const held = back.filter((one) => !Object.values(one).includes('COMPLETED')).length;
          const live = held > 0 || hand;
          const where = JSON.stringify({ hand, order, i, id, state });
          expect(alive(s), where).toEqual([live, live]);
          expect(s.quote().status, where).toBe(live ? 'paid' : 'canceled');
          expect(s.quote().pay.state, where).toBe(held === 0 ? 'refunded' : held + (hand ? 1 : 0) > 1 ? 'review' : 'captured');
          expect((await s.pay.view(LINK)).state, where).toBe(live ? 'paid' : 'refunded');
        }
        expect(s.quote().pay.refundedCents).toBe(20_740);
        runs += 1;
      }
    }
    expect(runs).toBeGreaterThan(200);
  });
  it('입금 소식과 환불 소식이 어떤 차례로 와도, 둘 다 돌려줬으면 닫히고 하나만 돌려줬으면 남은 돈을 안다', async () => {
    for (const order of orders(['P0', 'P1', 'R0', 'R1'])) {
      const s = await twice(false);
      const paid = new Set<number>();
      const returned = new Set<number>();
      for (const [what, at] of order.map((one: string) => [one[0], Number(one[1])] as const)) {
        const id = s.ids[at];
        if (what === 'P') expect(await s.pay.settleOrder(id, ID)).toBe(true);
        else { s.orders.set(id, captured(id, '103.70', 'REFUNDED')); expect(await s.pay.refunded(`CAP${id}`, { id: `R${at}`, cents: 10_370 })).toBe(true); }
        if (what === 'P') paid.add(at); else returned.add(at);
        const live = [...paid].some((i) => !returned.has(i));
        const where = `${order.join()} (${what}${at})`;
        expect(alive(s), where).toEqual([live, live]);
        expect(s.quote().status === 'paid', where).toBe(live);
      }
      expect(s.quote(), order.join()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', refundedCents: 20_740 } });
      expect(alive(s), order.join()).toEqual([false, false]);
      expect((await s.pay.view(LINK)).state).toBe('refunded');
    }
    // 자동 취소 뒤 사람이 고쳤으면 다른 입금이 와도 예약을 덮지 않는다.
    const s = await twice(false);
    await s.pay.settleOrder(s.ids[0], ID);
    await s.pay.refunded(`CAP${s.ids[0]}`, { id: 'R0', cents: 10_370 });
    await s.db.collection('bookings').doc(`MANUAL-${ID}-1`).update({ memo: '날짜 변경' });
    const edited = [s.booking(1), s.booking(2)];
    await s.pay.settleOrder(s.ids[1], ID);
    expect([s.booking(1), s.booking(2)]).toEqual(edited);
    expect(s.quote().pay.state).toBe('review');
  });
  it('둘째 입금을 적는 바로 그 사이에 온 환불도 놓치지 않는다', async () => {
    const s = await twice(false);
    await s.pay.settleOrder(s.ids[0], ID);
    s.paypal.captured.mockImplementationOnce(async () => { await s.pay.settleOrder(s.ids[1], ID); return { quoteID: ID, orderID: s.ids[1], value: '103.70' }; });
    expect(await s.pay.refunded(`CAP${s.ids[1]}`, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 10_370 } });
    expect(alive(s)).toEqual([true, true]);
    expect(await s.pay.refunded(`CAP${s.ids[0]}`, { id: 'R0', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded' } });
    expect(alive(s)).toEqual([false, false]);
  });
  it('환불 실패 알림은 잔금을 적어도 계속 다시 보내고, 화면에는 다시 돌려주거나 그대로 두기로 할 때까지 남는다', async () => {
    for (const end of ['다시 돌려줌', '그대로 둠']) {
      const s = await twice();
      const cap = `CAP${s.ids[1]}`;
      s.tell.mockClear();
      s.tell.mockResolvedValueOnce(undefined as Any).mockResolvedValue(false as Any);
      await s.pay.refunded(cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
      await s.pay.refunded(cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
      expect((await press(s, { action: 'collect', date: '2027-05-03', method: 'cash' })).quote).toMatchObject({ refundFailed: true, pay: 'twice' });
      s.wait(300_000); await s.pay.sweep();
      s.tell.mockResolvedValue(undefined as Any);
      s.wait(300_000); await s.pay.sweep();
      s.wait(300_000); await s.pay.sweep();
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returning', 'refundFailed', 'refundFailed', 'refundFailed']);
      expect((await press(s, { action: 'collect', date: '2027-05-06', method: 'card' })).quote.refundFailed).toBe(true);
      s.wait(1);
      if (end === '그대로 둠') expect((await press(s, { action: 'seen' })).quote).toMatchObject({ refundFailed: false, pay: 'twice' });
      else { await s.pay.refunded(cap, { id: 'R2', cents: 10_370 }); expect((await press(s, { action: 'seen' })).quote).toMatchObject({ refundFailed: false, pay: 'link' }); }
    }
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
  it('더 큰 옛 환불의 완료가 늦게 와도 실패 표시와 못 간 알림은 남는다', async () => {
    for (const late of [true, false]) {
      const s = await paid();
      const earlier = () => s.pay.refunded(s.cap, { id: 'P', cents: 7_000 });
      if (!late) await earlier();
      s.tell.mockResolvedValueOnce(false as Any);
      await s.pay.refunded(s.cap, { id: 'Q', cents: 3_370, state: 'FAILED' });
      s.wait(1);
      await earlier(); await earlier();
      expect((await press(s)).quote.refundFailed).toBe(true);
      await s.pay.sweep();
      expect(s.tell.mock.calls.filter(([kind]: Any) => kind === 'refundFailed')).toHaveLength(2);
      await s.pay.refunded(s.cap, { id: 'S', cents: 3_370 });
      expect(s.quote().pay.state).toBe('refunded');
    }
  });
  it('두 번 실패하고 한 번만 다시 돌려주면 그대로 두기를 누를 때까지 실패로 남는다', async () => {
    const s = await paid();
    for (const id of ['R', 'S']) await s.pay.refunded(s.cap, { id, cents: 5_000, state: 'FAILED' });
    await s.pay.refunded(s.cap, { id: 'T', cents: 5_000 });
    expect((await press(s)).quote.refundFailed).toBe(true);
    expect((await press(s, { action: 'seen' })).quote.refundFailed).toBe(false);
    expect(s.quote().pay.refundedCents).toBe(5_000);
  });
  it('먼저 신청한 환불이 끝나도 다른 환불의 실패 표시와 못 간 알림은 남는다', async () => {
    for (const part of [5_000, 5_370]) {
      const s = await paid();
      const refund = (id: string, cents: number, state: string) => s.pay.refunded(s.cap, { id, cents, state });
      const failed = () => press(s).then((answer) => answer.quote.refundFailed);
      await refund('P', part, 'PENDING');
      s.wait(1);
      s.tell.mockResolvedValueOnce(false as Any);
      await refund('Q', 10_370 - part, 'FAILED');
      s.wait(1);
      await refund('P', part, 'COMPLETED');
      expect(await failed()).toBe(true);
      await s.pay.sweep();
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(['returning', 'refundFailed', 'returnedPart', 'refundFailed']);
      await refund('S', 100, 'COMPLETED');
      expect(await failed()).toBe(true);
      await refund('T', 10_370 - part - 100, 'PENDING');
      expect(await failed()).toBe(true);
      expect([s.booking(1).status, s.booking(2).status]).toEqual(['confirmed', 'confirmed']);
      await refund('T', 10_370 - part - 100, 'COMPLETED');
      expect(await press(s, { action: 'seen' })).toMatchObject({ already: true, quote: { refundFailed: false } });
    }
  });
  it('그대로 두기를 연 뒤 새 실패가 생기면 예전 화면으로는 하나도 지우지 않고, 두 번 누르면 한 번만 적는다', async () => {
    const s = await paid();
    await s.pay.refunded(s.cap, { id: 'R', cents: 5_000, state: 'FAILED' });
    const { rev } = s.quote();
    await s.pay.refunded(s.cap, { id: 'S', cents: 5_370, state: 'FAILED' });
    const before = s.quote();
    expect(await press(s, { action: 'seen', rev })).toMatchObject({ ok: false, code: 'CHANGED' });
    expect(s.quote()).toEqual(before);
    const seen = { action: 'seen', rev: before.rev };
    expect(await press(s, seen)).toMatchObject({ ok: true, quote: { refundFailed: false } });
    const after = s.quote();
    expect(await press(s, seen)).toMatchObject({ ok: true, already: true });
    expect(s.quote()).toEqual(after);
  });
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
    expect(s.quote()).toMatchObject({ status: 'paid', pay: { state: 'captured', refundedCents: 0, refundAskAtMs: expect.any(Number) } });
    expect(s.booking(1).status).not.toBe('cancelled');
    await s.pay.sweep();
    expect(s.quote().status).toBe('paid');
    s.paypal.refund.mockResolvedValue('COMPLETED');
    await s.pay.sweep();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', refundedCents: 10_370, refundAskAtMs: null } });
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
    await s.db.collection('deposit_quotes').doc(ID).set({ ...s.quote(), pay: { n, orderID, state, linked: true } });
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, customID: 'CT-1' })).toBe(false);
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', captureIDs: [s.cap] } });
    expect(s.booking(2).status).toBe('cancelled');
  });
  it('돌려준 뒤 사람이 예약을 고쳤거나 지웠으면, 환불이 실패해도 예약을 건드리지 않고 운영자가 정한다', async () => {
    const book = (s: Any, n: number) => s.db.collection('bookings').doc(`MANUAL-${ID}-${n}`);
    for (const change of ['지움', '고침', '되살림']) {
      const s = await paid();
      await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 });
      if (change === '지움') await book(s, 1).delete();
      else await book(s, 1).update(change === '고침' ? { adminStatus: 'cancelled', updatedAt: 5 } : { status: 'confirmed', adminStatus: 'confirmed', updatedAt: 5 });
      const before = [s.booking(1), s.booking(2)];
      await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'FAILED' });
      expect([s.booking(1), s.booking(2)]).toEqual(before);
      expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'review', refundedCents: 0 } });
      expect(s.quote().pay.undo).toBeUndefined();
      expect(await s.pay.view(LINK)).toStrictEqual({ state: 'closed' });
      expect(s.tell.mock.calls.at(-1)![0]).toBe('refundFailedLook');
      await s.pay.refunded(s.cap, { id: 'R2', cents: 10_370 });
      expect(s.quote().pay.state).toBe('refunded');
      expect(s.tell.mock.calls.at(-1)![0]).toBe('returnedOld');
    }
  });
  it('환불을 찾는 사이 늦은 입금 확인이 끝나도 환불을 놓치지 않고, 새 주문을 열어 둔 사이 옛 돈의 환불이 와도 새 주문은 그대로다', async () => {
    const s = await paid();
    const { n, orderID, state } = s.quote().pay;
    const bare = { ...s.quote(), pay: { n, orderID, state, linked: true } };
    await s.db.collection('deposit_quotes').doc(ID).set(bare);
    s.paypal.captured.mockImplementationOnce(async () => { await s.pay.settleOrder(orderID); return { quoteID: ID, orderID, value: '103.70' }; });
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded', captureIDs: [s.cap] } });
    const fresh = { ...bare, status: 'sent', pay: { n: 2, orderID: 'ORDER000000002', state: 'open', createdAtMs: NOW } };
    await s.db.collection('deposit_quotes').doc(ID).set(fresh);
    expect(await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370 })).toBe(true);
    expect(s.quote()).toMatchObject({ status: 'sent', pay: { orderID: 'ORDER000000002', state: 'open', refundedCents: 10_370 } });
    expect(s.tell.mock.calls.at(-1)![0]).toBe('returnedOpen');
    s.orders.set(orderID, captured(orderID, '103.70', 'REFUNDED')); // 그 입금 소식이 환불보다 늦게 와도 새 주문을 멈추지 않는다
    expect(await s.pay.settleOrder(orderID, ID)).toBe(true);
    expect(s.quote().pay).toMatchObject({ orderID: 'ORDER000000002', state: 'open' });
    expect((await s.pay.view(LINK)).state).toBe('open');
  });
  it('처리 중인 환불이 많아도 돌아가며 모두 물어본다', async () => {
    const s = await paid();
    await s.pay.refunded(s.cap, { id: 'R1', cents: 10_370, state: 'PENDING' });
    for (let i = 0; i < 5; i += 1) await s.db.collection('deposit_quotes').doc(`q${String(i).repeat(24)}`).set({ ...s.quote(), pay: { ...s.quote().pay, captureIDs: [`CAP-${i}`], money: { [`CAP-${i}`]: { orderID: 'O', cents: 10_370, refunds: { [`R-${i}`]: { cents: 10_370, state: 'PENDING', atMs: NOW } } } } } });
    for (let i = 0; i < 3; i += 1) { s.wait(300_000); await s.pay.sweep(2); }
    expect(new Set(s.paypal.refund.mock.calls.map(([id]: Any) => id)).size).toBe(6);
  });
  it('결제가 있었던 견적이 없으면 PayPal 에 묻지 않는다', async () => {
    const s = shop();
    expect(await s.pay.refunded('CAPORDER000000001', { id: 'R1', cents: 10_370 })).toBe(false);
    expect(s.paypal.captured).not.toHaveBeenCalled();
  });
  it('여섯 시간 답이 없어 운영자가 손으로 확인할 때, 어느 돈을 봤는지에 따라 링크 돈의 환불이 다르게 끝난다', async () => {
    for (const from of ['other', 'link']) {
      const s = shop();
      const { orderID } = await s.pay.order(LINK, true);
      s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
      s.paypal.lookup.mockResolvedValue(null);
      await s.pay.capture(LINK, orderID);
      s.wait(7 * 3_600_000);
      await s.pay.sweep();
      expect(s.quote().pay.state).toBe('lost');
      await s.db.collection('admin_config').doc('runtime_flags').set({ deposit_quote_enabled: true });
      const act = async (body: Any) => {
        let out: Any;
        await (createAdminQuotesHandler({ authenticate: async () => ({ ok: true, email: 'a' }), loadDb: async () => s.db, loadStamp: async () => () => 'STAMP', now: () => NOW + 7 * 3_600_000 } as Any) as Any)({ method: 'POST', headers: {}, query: {}, body: { action: 'deposit', id: ID, rev: s.quote().rev, ...body } }, { writeHead: () => undefined, end: (text: string) => { out = JSON.parse(text); } });
        return out;
      };
      expect((await act({})).code).toBe('FROM');
      expect((await act({ from })).quote).toMatchObject({ status: 'paid', pay: from === 'link' ? 'link' : null });
      const booked = [s.booking(1), s.booking(2)];
      expect(booked[1]).toMatchObject({ tourDate: '2027-05-06', balanceDueKRW: 280_000 });
      s.tell.mockClear();
      s.orders.set(orderID, captured(orderID));
      s.paypal.lookup.mockImplementation(async (id: string) => s.orders.get(id) || null);
      if (from === 'other') await s.pay.sweep(); else await s.pay.settleOrder(orderID);
      expect((await s.pay.view(LINK)).state).toBe('paid');
      await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 10_370 });
      expect(s.tell.mock.calls.map(([kind]: Any) => kind)).toEqual(from === 'other' ? ['twice', 'returnedExtra'] : ['paid', 'returned']);
      if (from === 'other') expect([s.booking(1), s.booking(2)]).toEqual(booked);
      else expect([s.booking(1).status, s.booking(2).status]).toEqual(['cancelled', 'cancelled']);
      expect(s.quote().status).toBe(from === 'other' ? 'paid' : 'canceled');
    }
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
    expect(s.quote().pay).toMatchObject({ state: 'review', captureIDs: [`CAP${orderID}`] });
    await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 10_370 });
    expect(s.quote().status).toBe('canceled');
  });
  it('견적의 돈이 아니면 웹훅은 하던 대로 간다', async () => {
    expect(await shop().pay.refunded('CAPOTHER', { id: 'R1', cents: 100 })).toBe(false);
  });
});

describe('늦게 온 옛 답', () => {
  it('다시 낸 청구의 잠금을 풀지 못하고, 새 주문도 만들지 못한다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    s.paypal.lookup.mockResolvedValueOnce(null);
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'checking' });
    // 두 창이 함께 묻는다. 둘째 창의 답은 손님이 다시 낸 뒤에야 온다
    let late: Any;
    s.orders.set(orderID, { id: orderID, status: 'APPROVED' });
    s.paypal.lookup.mockImplementationOnce(() => new Promise((done) => { late = () => done({ id: orderID, status: 'APPROVED' }); }));
    const second = s.pay.view(LINK);
    await vi.waitFor(() => expect(late).toBeTypeOf('function'));
    expect((await s.pay.view(LINK)).state).toBe('open');
    s.wait(151 * 60_000);
    let charged: Any;
    s.paypal.capture.mockImplementationOnce(() => new Promise((done) => { charged = () => done({ status: 201, body: captured(orderID), parseError: false }); }));
    const again = s.pay.capture(LINK, orderID);
    await vi.waitFor(() => expect(charged).toBeTypeOf('function'));
    late();
    expect((await second).state).toBe('checking');
    expect(s.quote().pay).toMatchObject({ state: 'charging', tries: 2 });
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'checking' });
    charged();
    expect(await again).toEqual({ state: 'paid' });
    expect(s.paypal.create).toHaveBeenCalledTimes(1);
  });
  it('첫 청구의 늦은 거절이 둘째 청구를 풀지 못한다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    let refuse: Any;
    s.paypal.capture.mockImplementationOnce(() => new Promise((done) => { refuse = () => done({ status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] }, parseError: false } as Any); }));
    const first = s.pay.capture(LINK, orderID);
    await vi.waitFor(() => expect(refuse).toBeTypeOf('function'));
    s.wait(91_000);
    expect((await s.pay.view(LINK)).state).toBe('open');
    let charged: Any;
    s.paypal.capture.mockImplementationOnce(() => new Promise((done) => { charged = () => done({ status: 201, body: captured(orderID), parseError: false }); }));
    const second = s.pay.capture(LINK, orderID);
    await vi.waitFor(() => expect(charged).toBeTypeOf('function'));
    refuse();
    await first;
    expect(s.quote().pay).toMatchObject({ state: 'charging', tries: 2 });
    charged();
    expect(await second).toEqual({ state: 'paid' });
  });
  it('오래된 주문이라도 방금 보낸 청구가 돌고 있을 수 있으면 새 주문을 만들지 않는다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.wait(150 * 60_000);
    s.orders.set(orderID, { id: orderID, status: 'APPROVED' });
    s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    expect(await s.pay.capture(LINK, orderID)).toEqual({ state: 'declined' });
    expect(await s.pay.order(LINK, true)).toEqual({ state: 'busy' });
    s.wait(91_000);
    expect((await s.pay.order(LINK, true)).state).toBe('open');
    expect(s.paypal.create).toHaveBeenCalledTimes(2);
  });
  it('주문을 조회하는 사이 환불이 끝났으면 돌려준 표시를 지우지 않는다', async () => {
    const s = shop();
    const { orderID } = await s.pay.order(LINK, true);
    s.paypal.capture.mockResolvedValueOnce({ status: 0 } as Any);
    s.paypal.lookup.mockResolvedValueOnce(null);
    await s.pay.capture(LINK, orderID);
    s.paypal.lookup.mockImplementationOnce(async () => { await s.pay.refunded(`CAP${orderID}`, { id: 'R1', cents: 10_370 }); return captured(orderID, '103.70', 'REFUNDED'); });
    await s.pay.sweep();
    expect(s.quote()).toMatchObject({ status: 'canceled', pay: { state: 'refunded' } });
    const seen = await s.pay.view(LINK);
    expect(seen).toEqual({ state: 'refunded', language: 'en', depositKRW: 140_000, depositUSD: '$103.70' });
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
    await by({ method: 'POST', headers: {}, query: {}, body: { action: 'deposit', id: ID, rev: s.quote().rev, from: 'link' } } as Any, { writeHead: () => undefined, end: (text: string) => { out = text; } } as Any);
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
