// 사이트 투어의 보증금(api/_shared/site-deposit.js): 어떤 상품이 되고, 주문은 얼마를 청구하고, 잔금을 어디서 보고 적는가.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const FUTURE = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown>, writes: [] as { path: string; data: Record<string, unknown> }[] }));

vi.mock('../../api/_shared/firebase-admin.js', () => {
  const query: Any = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ docs: [], empty: true, size: 0, forEach: () => undefined }) };
  return { initAdminDb: () => ({ collection: (name: string) => ({ ...query, doc: (id: string) => ({
    set: async (data: Record<string, unknown>) => { state.writes.push({ path: `${name}/${id}`, data }); },
    get: async () => (name === 'admin_config' && id === 'runtime_flags' ? { exists: true, data: () => state.flags } : { exists: false, data: () => ({}) }),
  }) }) }) };
});
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api.sandbox.paypal.com' }), resolveIsSandbox: () => true }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1400 }));

import createPaypalOrder from '../../api/createPaypalOrder.js';
import promoConfig from '../../api/promo-config.js';
import { bookingView } from '../../api/_shared/owner-alert-view.js';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { aggregateAdminSales } from '../../api/_shared/adminSalesAggregate.js';
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import { buildVoucherHtml } from '../../api/_generate-voucher.js';
import { balanceLeftKRW, balancePaidOnDayKRW, depositNoteKo, balanceRow, depositBookingFields, siteDepositOf } from '../../api/_shared/site-deposit.js';
import { EXTRA_CHARGES } from '../../src/data/charterPricing';
import { TOUR_CARD_SET } from '../../api/_shared/day-tour-cards.js';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';

const BOTH = { site_deposit_enabled: true, deposit_quote_enabled: true };
let paypal: Any[];
beforeEach(() => {
  state.flags = {}; state.writes = []; paypal = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => { paypal.push(JSON.parse(init.body)); return { ok: true, status: 201, json: async () => ({ id: '5O190127TN364715T', status: 'CREATED' }) }; }));
});
async function run(handler: (req: unknown, res: unknown) => unknown, req: Any) {
  let status = 0; let text = '';
  await handler({ headers: {}, query: {}, ...req }, { setHeader: () => undefined, writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
  return { status, body: JSON.parse(text) as Any };
}
const order = (extra: Any = {}) => run(createPaypalOrder, { method: 'POST', body: { productType: 'charter_seoul_city', passengers: 4, vehicle: 'staria_9', dateStart: FUTURE, dateEnd: FUTURE, pickupTime: '09:00', language: 'en', nightFrom: EXTRA_CHARGES.nightFrom, tourCards: TOUR_CARD_SET, expectedUSD: 259, ...extra } });
const snapshot = () => state.writes.find((write) => write.path.startsWith('paypal_order_snapshots/'))!.data as Any;

describe('어떤 상품을 보증금으로 받는가', () => {
  it('차 한 대를 빌리는 20만원 이상만 된다', () => {
    expect(siteDepositOf('charter_seoul_city', 350_000)).toEqual({ totalKRW: 350_000, depositKRW: 70_000, balanceKRW: 280_000, depositUSD: 52 });
    for (const id of ['charter_transfer', 'charter_multiday', 'tour_hourly', 'airport_busan', 'charter-dmz']) expect(siteDepositOf(id, 200_000)).not.toBeNull();
    for (const id of ['charter_custom_estimate', 'charter-custom-estimate', 'tour_seoul_night', 'ai_planner_full', 'concert_van_return', 'cart', '', undefined as unknown as string]) expect(siteDepositOf(id, 500_000)).toBeNull();
    expect(siteDepositOf('airport_seoul_central', 199_999)).toBeNull();
    expect(siteDepositOf('charter_seoul_city', NaN)).toBeNull();
  });
  it('보증금과 잔금을 더하면 언제나 전체 금액이다', () => {
    for (const total of [200_000, 343_200, 367_500, 684_475, 1_234_567]) {
      const deposit = siteDepositOf('charter_seoul_city', total)!;
      expect(deposit.depositKRW + deposit.balanceKRW).toBe(total);
      expect(deposit.depositUSD).toBe(Math.round(deposit.depositKRW / 1350));
    }
  });
});

describe('주문', () => {
  it('꺼져 있으면 지금처럼 전액이고, 보증금 칸이 없다', async () => {
    expect((await order()).status).toBe(200);
    expect(paypal[0].purchase_units[0].amount.value).toBe('259.00');
    expect(snapshot()).toMatchObject({ expectedUSD: '259.00', expectedKRW: 350_000 });
    expect(snapshot()).not.toHaveProperty('siteDeposit');
  });
  it('켜져 있고 화면이 보증금을 보여 줬으면 보증금만 청구한다', async () => {
    state.flags = BOTH;
    const answer = await order({ expectedDepositUSD: 52 });
    expect(answer).toMatchObject({ status: 200, body: { data: { usdAmount: '52.00', krwAmount: 70_000 } } });
    expect(paypal[0].purchase_units[0].amount.value).toBe('52.00');
    expect(snapshot()).toMatchObject({ expectedUSD: '52.00', expectedKRW: 70_000, expectedCurrency: 'USD', siteDeposit: { totalKRW: 350_000, depositKRW: 70_000, balanceKRW: 280_000 } });
  });
  it('켜기 전에 열어 둔 화면은 전액을 봤으므로 전액이다', async () => {
    state.flags = BOTH;
    expect((await order()).status).toBe(200);
    expect(paypal[0].purchase_units[0].amount.value).toBe('259.00');
    expect(snapshot()).not.toHaveProperty('siteDeposit');
  });
  it.each([
    ['그사이 꺼졌다', {}, { expectedDepositUSD: 52 }],
    ['잔금을 적을 자리가 꺼져 있다', { site_deposit_enabled: true }, { expectedDepositUSD: 52 }],
    ['적게 적어 보냈다', BOTH, { expectedDepositUSD: 1 }],
    ['전체 금액을 안 보냈다', BOTH, { expectedDepositUSD: 52, expectedUSD: undefined }],
    ['보증금으로 안 파는 상품이다', BOTH, { expectedDepositUSD: 19, productType: 'airport_seoul_central', expectedUSD: undefined }],
  ])('%s: 주문을 만들지 않는다', async (_name, flags, extra) => {
    state.flags = flags;
    expect(await order(extra)).toMatchObject({ status: 409, body: { code: 'AMOUNT_MISMATCH' } });
    expect(paypal).toEqual([]);
    expect(state.writes).toEqual([]);
  });
  it('화면에는 두 스위치가 다 켜졌을 때만 알린다', async () => {
    expect((await run(promoConfig, { method: 'GET' })).body).not.toHaveProperty('siteDeposit');
    state.flags = { site_deposit_enabled: true };
    expect((await run(promoConfig, { method: 'GET' })).body).not.toHaveProperty('siteDeposit');
    state.flags = BOTH;
    expect((await run(promoConfig, { method: 'GET' })).body.siteDeposit).toBe(true);
  });
});

describe('예약에 적히는 잔금', () => {
  const saved = { totalKRW: 350_000, depositKRW: 70_000, balanceKRW: 280_000 };
  it('셈이 맞는 주문 기록만 옮긴다', () => {
    expect(depositBookingFields(saved, 70_000)).toEqual({ totalKRW: 350_000, balanceDueKRW: 280_000, balancePaidKRW: 0 });
    for (const bad of [null, {}, { ...saved, balanceKRW: 1 }, { ...saved, totalKRW: '350000' }]) expect(depositBookingFields(bad as Any, 70_000)).toEqual({});
    expect(depositBookingFields(saved, 350_000)).toEqual({});
  });
  it('받았거나 취소된 예약에는 남은 잔금이 없다', () => {
    expect(balanceLeftKRW({ status: 'CONFIRMED', balanceDueKRW: 280_000 })).toBe(280_000);
    expect(balanceLeftKRW({ status: 'CONFIRMED', balanceDueKRW: 280_000, balancePaidKRW: 280_000 })).toBe(0);
    for (const status of ['CANCELED', 'REFUNDED', 'REFUND_PENDING']) expect(balanceLeftKRW({ status, balanceDueKRW: 280_000 })).toBe(0);
    expect(balanceLeftKRW({ status: 'CONFIRMED', amountUSD: 259 })).toBe(0);
  });
  it('새 예약 알림과 예약 표에 보증금이라고 적히고, 다 낸 예약의 글은 그대로다', () => {
    const row = { status: 'CONFIRMED', productType: 'charter_seoul_city', tourDate: FUTURE, paxCount: 4, amountUSD: '52.00', bookingRef: 'CT-1' };
    const seen = bookingView('CT-1', { ...row, balanceDueKRW: 280_000 }, Date.now()) as Any;
    expect(seen.body).toContain('보증금만 받음, 만나는 날 받을 잔금 280,000원');
    expect((bookingView('CT-1', row, Date.now()) as Any).body).not.toContain('보증금');
    expect(depositNoteKo({ status: 'CONFIRMED', balanceDueKRW: 280_000, balancePaidKRW: 280_000 })).toBe('');
  });
  it('현장에서 다 낸 잔금만 손님 화면에 낸 돈으로 보인다', () => {
    expect(balancePaidOnDayKRW({ balanceDueKRW: 280_000, balancePaidKRW: 280_000 })).toBe(280_000);
    for (const no of [null, {}, { balanceDueKRW: 280_000 }, { balanceDueKRW: 280_000, balancePaidKRW: 0 }, { balancePaidKRW: 5 }]) expect(balancePaidOnDayKRW(no as Any)).toBe(0);
  });
  it('확인 메일과 바우처가 네 언어로 잔금을 말하고, 다 낸 예약의 글은 그대로다', () => {
    const booking = { bookingRef: 'CT-1', customerName: 'Mina Test', product: 'charter_seoul_city', tourDate: FUTURE, pickupTime: '09:00', paxCount: 4, amountUSD: '52.00', amountKRW: 70_000, exchangeRate: 1350, memo: '' };
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const [name, value] = balanceRow({ balanceDueKRW: 280_000 }, lang)!;
      const mail = buildDefaultConfirmationEmail({ ...booking, balanceDueKRW: 280_000 }, null, null, lang);
      for (const part of [mail.html, mail.text]) { expect(part).toContain(name); expect(part).toContain(value); }
      const paid = buildDefaultConfirmationEmail({ ...booking, balanceDueKRW: 0 }, null, null, lang);
      expect(paid.html).toBe(buildDefaultConfirmationEmail(booking, null, null, lang).html);
      expect(paid.text).not.toContain(name);
    }
    expect(buildVoucherHtml({ ...booking, balanceDueKRW: 280_000 }, '')).toContain('₩280,000 (on the day, by card or cash)');
    expect(buildVoucherHtml(booking, '')).not.toContain('Balance on the day');
  });
});

describe('컨트롤에서 잔금 적기', () => {
  const NOW = Date.parse('2027-05-03T03:00:00Z');
  const ride = { status: 'CONFIRMED', payerName: 'Mina Test', tourDate: '2027-05-03', productType: 'charter_seoul_city', paxCount: 4, amountUSD: '52.00', amountKRW: 70_000, totalKRW: 350_000, balanceDueKRW: 280_000, balancePaidKRW: 0 };
  function server(extra: Any = {}) {
    const db = createFakeFirestore({ 'admin_config/runtime_flags': { deposit_quote_enabled: true }, 'bookings/ORDER1': ride, 'bookings/OLD': { ...ride, balanceDueKRW: undefined }, 'bookings/GONE': { ...ride, status: 'CANCELED' }, 'bookings/MANUAL-q-1': { ...ride, quoteId: 'q' }, ...extra }) as Any;
    const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'u', email: 'op@example.test' }), loadDb: async () => db, loadStamp: async () => () => FieldValue.serverTimestamp(), now: () => NOW } as unknown as Parameters<typeof createAdminQuotesHandler>[0]);
    return { db, call: (body?: Any) => run(handler as never, { method: body ? 'POST' : 'GET', body }) };
  }
  it('보증금 예약만 보이고, 취소된 것과 견적에서 온 것은 빠진다', async () => {
    const { body } = await server().call();
    expect(body.rides.map((item: Any) => item.id)).toEqual(['ORDER1']);
    expect(body.rides[0]).toMatchObject({ guestName: 'Mina Test', totalKRW: 350_000, balanceKRW: 280_000, state: 'due' });
  });
  it('한 번 적히고, 다시 눌러도 그대로고, 되돌릴 수 있다', async () => {
    const { db, call } = server();
    const got = { action: 'ride-got', id: 'ORDER1', balanceKRW: 280_000, method: 'card' };
    expect((await call(got)).body.ride).toMatchObject({ state: 'got', method: 'card', atMs: NOW });
    expect((await call({ ...got, method: 'cash' })).body).toMatchObject({ already: true, ride: { method: 'card' } });
    const saved = (await db.collection('bookings').doc('ORDER1').get()).data();
    expect(saved).toMatchObject({ balancePaidKRW: 280_000, amountUSD: '52.00', status: 'CONFIRMED' });
    expect(aggregateAdminSales([{ id: 'ORDER1', ...saved, _createdAtMs: NOW }], { now: new Date(NOW + 9 * 3_600_000), days: 30 })).toMatchObject({ kpi: { month: { usd: 52, count: 1 } }, onSiteKRW: { today: 280_000, month: 280_000 } });
    expect((await call({ action: 'ride-undo', id: 'ORDER1', balanceKRW: 280_000 })).body.ride.state).toBe('due');
  });
  it('스위치를 꺼도 이미 보증금을 낸 예약의 잔금은 적을 수 있고, 새 견적은 못 만든다', async () => {
    const off = { 'admin_config/runtime_flags': { deposit_quote_enabled: false } };
    const { call } = server(off);
    const seen = (await call()).body;
    expect(seen).toMatchObject({ ok: true, enabled: false, collect: true, quotes: [] });
    expect(seen.rides.map((item: Any) => item.id)).toEqual(['ORDER1']);
    expect((await call({ action: 'create', id: `q${'a1'.repeat(12)}`, quote: {} })).body.code).toBe('QUOTE_DISABLED');
    expect((await call({ action: 'ride-got', id: 'ORDER1', balanceKRW: 280_000, method: 'cash' })).body.ride.state).toBe('got');
    // 다 받으면 화면이 닫힌다
    expect((await call()).body).toEqual({ ok: true, enabled: false, collect: false });
  });
  it('잔금이 없는 예약, 다른 금액, 방법이 없는 것은 적지 않는다', async () => {
    const { call } = server();
    expect((await call({ action: 'ride-got', id: 'OLD', balanceKRW: 280_000, method: 'card' })).status).toBe(404);
    expect((await call({ action: 'ride-got', id: 'GONE', balanceKRW: 280_000, method: 'card' })).status).toBe(404);
    expect((await call({ action: 'ride-got', id: 'MANUAL-q-1', balanceKRW: 280_000, method: 'card' })).status).toBe(404);
    expect((await call({ action: 'ride-got', id: 'ORDER1', balanceKRW: 1, method: 'card' })).body.code).toBe('CHANGED');
    expect((await call({ action: 'ride-got', id: 'ORDER1', balanceKRW: 280_000 })).body.code).toBe('METHOD');
    expect((await call({ action: 'ride-got', id: 'a/b', balanceKRW: 280_000, method: 'card' })).status).toBe(400);
  });
  it('현장에서 받은 돈이 없으면 매출 답이 전과 같다', () => {
    expect(aggregateAdminSales([{ id: 'A', status: 'CONFIRMED', amountUSD: '259.00', _createdAtMs: NOW }], { now: new Date(NOW), days: 30 })).not.toHaveProperty('onSiteKRW');
  });
});
