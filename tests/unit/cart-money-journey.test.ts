import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ db: null, calls: [], processor: [], processorStatus: 200, charged: '', captureOverride: null, nextId: '', amounts: {} }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('firebase-admin/firestore', async () => {
  const { FieldValue } = await import('../../tests/helpers/fake-firestore.js');
  return { FieldValue };
});
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (uid) => ({ uid }) }) }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic', baseUrl: 'https://paypal.invalid' }),
  resolveIsSandbox: () => true,
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => {} }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async () => {} }));
import { createFakeFirestore } from '../../tests/helpers/fake-firestore.js';
import createCartOrder from '../../api/createCartOrder.js';
import captureCartOrder from '../../api/captureCartOrder.js';
import createPaypalOrder from '../../api/createPaypalOrder.js';

const ORDER = 'SYNTHETICCART001';
function response() {
  const out = { status: 0, json: null, cookie: null };
  return { out, writeHead(status, headers) { out.status = status; out.cookie = (headers && headers['Set-Cookie']) || null; }, end(body) { out.json = body ? JSON.parse(body) : null; } };
}
// 2026-10-10 recovery contract: the browser that created the order proves same-order authority with the
// HttpOnly checkout cookie, so this journey carries the create response cookie into every later call.
let cookieJar = '';
async function call(handler, body, uid = '') {
  const res = response();
  await handler({ method: 'POST', headers: { ...(cookieJar ? { cookie: cookieJar } : {}), ...(uid ? { authorization: `Bearer ${uid}` } : {}) }, body }, res);
  if (res.out.cookie) cookieJar = res.out.cookie.split(';')[0];
  return res.out;
}
const item = (id, usd = 259) => ({ id, productType: 'charter_seoul_city', priceKRW: usd * 1350, displayName: 'Synthetic private tour', booking: { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-01-05', dateEnd: '2030-01-05', pickupTime: '09:00' } });

beforeEach(() => {
  vi.stubEnv('FEATURE_CART', 'true');
  vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
  state.db = createFakeFirestore();
  state.db.batch = () => {
    const writes = [];
    return { set(ref, data, options) { writes.push(() => ref.set(data, options)); }, async commit() { for (const write of writes) await write(); } };
  };
  state.calls = []; state.processor = []; state.processorStatus = 200; state.charged = ''; state.captureOverride = null; state.nextId = ''; state.amounts = {}; cookieJar = '';
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const url = String(input); state.calls.push(url);
    if (url === 'https://paypal.invalid/v2/checkout/orders') {
      state.charged = JSON.parse(init.body).purchase_units[0].amount.value;
      state.amounts[state.nextId || ORDER] = state.charged;
      return new Response(JSON.stringify({ id: state.nextId || ORDER, status: 'CREATED' }), { status: 201 });
    }
    const paying = /^https:\/\/paypal\.invalid\/v2\/checkout\/orders\/(\w+)(\/capture)?$/.exec(url);
    if (paying && !paying[2]) return new Response(JSON.stringify({ id: paying[1], status: 'APPROVED', purchase_units: [{}] }), { status: 200 });
    if (paying) {
      return new Response(JSON.stringify({ id: paying[1], status: 'COMPLETED', payer: { email_address: 'guest@example.invalid', name: { given_name: 'Synthetic' } }, purchase_units: [{ payments: { captures: [{ id: 'CAP-SYNTHETIC', status: 'COMPLETED', amount: { value: state.captureOverride || (paying[1] === ORDER ? state.charged : state.amounts[paying[1]]), currency_code: 'USD' } }] } }] }), { status: 200 });
    }
    if (url === 'https://cocotripkr.com/api/booking-processor') {
      state.processor.push(JSON.parse(init.body));
      return new Response(JSON.stringify(state.processorStatus === 200 ? { ok: true, data: { outcome: 'completed' } } : { ok: false }), { status: state.processorStatus });
    }
    throw new Error(`Blocked unexpected boundary: ${url}`);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('charter cart: two pickup times on the same day survive create → capture → replay', async () => {
  const items = ['21:00', '21:30'].map((pickupTime, i) => ({
    id: `demo-${i}`,
    displayName: 'Test vehicle',
    priceKRW: 177200,
    booking: {
      productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9',
      dateStart: '2099-06-15', dateEnd: '2099-06-15', pickupTime,
      options: { childSeat: true, night: false },
    },
  }));

  const created = await call(createCartOrder, { items });
  expect(created.status).toBe(200);
  const snapshot = state.db.__get('cart_orders/' + ORDER);
  expect(snapshot.lines[0].booking.pickupTime).toBe('21:00');
  expect(snapshot.lines[1].booking.pickupTime).toBe('21:30');
  expect(snapshot.lines[0].amountKRW).toBe(177200);
  expect(snapshot.lines[1].amountKRW).toBe(177200);
  expect(snapshot.usdAmount).toBe('262.00');

  const captured = await call(captureCartOrder, { orderID: ORDER });
  expect(captured.status).toBe(200);
  const check = () => ['21:00', '21:30'].forEach((t, i) => {
    const doc = state.db.__get('bookings/' + ORDER + '__L' + i);
    expect(doc.pickupTime).toBe(t);
    expect('tourTime' in doc).toBe(false);
    expect('userEmail' in doc).toBe(false);
  });
  check();

  const replay = await call(captureCartOrder, { orderID: ORDER });
  expect(replay.json.replayed).toBe(true);
  check();
  expect(state.calls.filter(url => url.endsWith('/capture'))).toHaveLength(1);
});

it.each([1, 2])('keeps the captured USD equal to the %i private-tour booking amounts', async (count) => {
  const created = await call(createCartOrder, { items: Array.from({ length: count }, (_, i) => item(`item-${i}`)), userEmail: 'guest@example.invalid' });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  const captured = await call(captureCartOrder, { orderID: ORDER, userEmail: 'guest@example.invalid' });
  expect(captured.status, JSON.stringify(captured.json)).toBe(200);
  const children = Array.from({ length: count }, (_, i) => state.db.__get(`bookings/${ORDER}__L${i}`));
  const childCents = children.reduce((total, row) => total + Math.round(Number(row.amountUSD) * 100), 0);
  const capturedCents = Math.round(Number(state.charged) * 100);
  expect(capturedCents).toBe(count * 25900);
  expect(childCents).toBe(capturedCents);
  expect(children.every(row => row.amountUSD === '259.00')).toBe(true);
  expect(children.every(row => row.capturedExchangeRate === 1350)).toBe(true);
  // 2026-10-10 recovery rewrite: a proven same-order replay answers the stored final response (idempotent,
  // `replayed:true`) instead of 409 — the money guarantee is unchanged: the provider capture ran exactly once.
  const repeated = await call(captureCartOrder, { orderID: ORDER });
  expect(repeated.status, JSON.stringify(repeated.json)).toBe(200);
  expect(repeated.json).toMatchObject({ ok: true, finalized: true, replayed: true });
  expect(state.calls.filter(url => url.endsWith('/capture'))).toHaveLength(1);
});

it('rejects a one-cent capture mismatch before confirmed child bookings or fulfillment', async () => {
  expect((await call(createCartOrder, { items: [item('a')] })).status).toBe(200);
  state.captureOverride = '249.99';
  const result = await call(captureCartOrder, { orderID: ORDER });
  expect(result.status, JSON.stringify(result.json)).toBe(202);
  expect(result.json).toMatchObject({ ok: true, finalized: false, retryable: false, paymentCaptured: true, bookingStatus: 'PAYMENT_REVIEW' });
  expect(state.db.__get(`bookings/${ORDER}__L0`)).toBeUndefined();
  expect(state.calls.some(url => url.endsWith('/api/booking-processor'))).toBe(false);
});

it('refuses cart checkout when the feature is disabled', async () => {
  vi.stubEnv('FEATURE_CART', 'false');
  const result = await call(createCartOrder, { items: [item('a')] });
  expect(result.status).toBe(404);
  expect(state.calls).toEqual([]);
});

it('derives private-charter night surcharge from pickup time even when the client omits it', async () => {
  const nightPickup = item('private-night', 311);
  nightPickup.booking.pickupTime = '23:00';
  const created = await call(createCartOrder, { items: [nightPickup] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('311.00');
});

it('charges a mixed private and two-person night cart using each product price', async () => {
  const night = { ...item('night', 118), productType: 'tour_seoul_night', booking: { ...item('night').booking, productType: 'tour_seoul_night' } };
  const created = await call(createCartOrder, { items: [item('private'), night] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('377.00');
  expect((await call(captureCartOrder, { orderID: ORDER })).status).toBe(200);
  expect(state.db.__get(`bookings/${ORDER}__L0`).amountUSD).toBe('259.00');
  expect(state.db.__get(`bookings/${ORDER}__L1`).amountUSD).toBe('118.00');
});

it('a night tour put in the cart at US$49 a person is not charged at the new price before the guest has seen it', async () => {
  const night = { ...item('night', 98), productType: 'tour_seoul_night', booking: { ...item('night').booking, productType: 'tour_seoul_night' } };
  const created = await call(createCartOrder, { items: [night] });
  expect([created.status, created.json.code, created.json.lineUSD]).toEqual([409, 'PRICE_CHANGED', ['118.00']]);
  expect(state.db.__get(`cart_orders/${ORDER}`)).toBeFalsy();
});

it('서울 출발 경주를 $469에 담은 손님이 $549를 확인하기 전에는 주문하지 않는다', async () => {
  const saved = item('gyeongju');
  const productType = 'charter_gyeongju_seoul';
  const items = [{ ...saved, productType, priceKRW: 633_000, booking: { ...saved.booking, productType, tourCards: 2 } }];
  const oldCart = await call(createCartOrder, { items });
  expect(oldCart).toMatchObject({ status: 409, json: { code: 'PRICE_CHANGED', lineUSD: ['549.00'] } });
  expect(oldCart.json.error).toContain('refresh');
  expect((await call(createCartOrder, { items, shownLineUSD: [469] })).status).toBe(409);
  expect(state.calls).toEqual([]);
  expect((await call(createCartOrder, { items, shownLineUSD: [549] })).json.data.usdAmount).toBe('549.00');
});

it('a Suwon tour put in the cart at US$280 is not charged at the new price before the guest has seen it', async () => {
  const suwon = { ...item('suwon', 280), productType: 'charter_suwon', booking: { ...item('suwon').booking, productType: 'charter_suwon' } };
  expect((await call(createCartOrder, { items: [suwon] })).json).toMatchObject({ ok: false, code: 'PRICE_CHANGED', lineUSD: ['299.00'] });
  expect((await call(createCartOrder, { items: [suwon], shownLineUSD: [280] })).json).toMatchObject({ code: 'PRICE_CHANGED', lineUSD: ['299.00'] });
  expect(state.calls).toEqual([]);
  expect((await call(createCartOrder, { items: [suwon], shownLineUSD: [299] })).json.data.usdAmount).toBe('299.00');
});

it('a Suwon tour page still showing US$280 gets no order and a refresh message in the guest language; US$299 sells', async () => {
  const order = (expectedUSD, language) => call(createPaypalOrder, { productType: 'charter_suwon', passengers: 2, dateStart: '2030-01-05', dateEnd: '2030-01-05', pickupTime: '09:00', durationDays: 1, tourPage: 'tour-suwon-folk-village', expectedUSD, language });
  for (const [language, text] of [['en', /refresh this page/], ['ja', /再読み込み/], ['zh', /刷新页面/], ['ko', /새로 고친/]]) {
    const stopped = await order(280, language);
    expect([stopped.status, stopped.json.code], language).toEqual([409, 'AMOUNT_MISMATCH']);
    expect(stopped.json.error).toMatch(text);
  }
  expect(state.calls).toEqual([]);
  expect((await order(299, 'en')).status).toBe(200);
  expect(state.charged).toBe('299.00');
});

it('includes the verified session modifier and preserves that amount after capture', async () => {
  await state.db.doc('tours/tour-seoul-night').set({
    maxPax: 8, slots: [{ id: 'evening', is_active: true, capacity: 8, price_modifier_krw: 13500 }],
  });
  const night = {
    ...item('night', 128), productType: 'tour_seoul_night',
    booking: { ...item('night').booking, productType: 'tour_seoul_night', tourId: 'tour-seoul-night',
      tourSlotId: 'evening', bookingDate: '2030-01-05', slotCapacity: 999 },
  };
  const created = await call(createCartOrder, { items: [night] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('128.00');
  expect(state.db.__get(`cart_orders/${ORDER}`).lines[0].booking.slotCapacity).toBe(8);
  expect((await call(captureCartOrder, { orderID: ORDER })).status).toBe(200);
  expect(state.db.__get(`bookings/${ORDER}__L0`).amountUSD).toBe('128.00');
});

it('applies a private session modifier before the pickup-time surcharge, like single checkout', async () => {
  await state.db.doc('tours/tour-seoul-city').set({
    maxPax: 8, slots: [{ id: 'late', is_active: true, capacity: 8, price_modifier_krw: 13500 }],
  });
  const late = { ...item('late', 323), booking: { ...item('late').booking, pickupTime: '23:00',
    tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 8 } };
  const created = await call(createCartOrder, { items: [late] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('323.00');
});

it('stops when a price changed after the item was added, gives the seats back, and sells at the price shown next', async () => {
  await state.db.doc('tours/tour-seoul-city').set({
    maxPax: 2, slots: [{ id: 'late', is_active: true, capacity: 2, price_modifier_krw: 13500 }],
  });
  const items = [item('same'), { ...item('late'), booking: { ...item('late').booking, pickupTime: '23:00',
    tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 2 } }];
  const stopped = await call(createCartOrder, { items, shownLineUSD: [259, 299] });
  expect(stopped.status).toBe(409);
  expect(stopped.json).toMatchObject({ ok: false, code: 'PRICE_CHANGED', lineUSD: ['259.00', '323.00'] });
  expect(state.calls).toEqual([]);

  const created = await call(createCartOrder, { items, shownLineUSD: [259, 323] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('582.00');
});

// ── 2027-01-02 담은 상품 한 줄에 청구는 한 번(api/_shared/cart-lines.js) ──
const SEATS = 'tour_availability/tour-seoul-city/dates/2030-01-05';
const KEY = (c: string) => `1767340000000-${c.repeat(10)}`;
const BROWSER = 'b'.repeat(32);
const seat = (key = KEY('a'), passengers = 2) => ({ ...item('late'), key, booking: { ...item('late').booking, passengers, tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 2 } });
const openSlot = (capacity = 2) => state.db.doc('tours/tour-seoul-city').set({ maxPax: capacity, slots: [{ id: 'late', is_active: true, capacity, price_modifier_krw: 0 }] });
const held = () => Object.values(state.db.__get(SEATS)?.slot_pending?.late || {}).reduce((n: number, e: { count: number; expiresAt: string }) => n + (Date.parse(e.expiresAt) > Date.now() ? e.count : 0), 0);
const sold = () => Number(state.db.__get(SEATS)?.slot_bookings?.late || 0);
const charges = () => state.calls.filter((url) => url.endsWith('/capture')).map((url) => url.split('/').at(-2));
const order = (id: string, body: object, uid = '') => { state.nextId = id; return call(createCartOrder, { browserKey: BROWSER, ...body }, uid); };
/** Somebody else on another device (no cookie, another browser key). */
const stranger = async (id: string, body: object, uid = '') => { const mine = cookieJar; cookieJar = ''; const out = await order(id, { browserKey: 'c'.repeat(32), ...body }, uid); cookieJar = mine; return out; };

it('a duplicated tab makes two orders of the same trip: both are approved, one is charged, with its seats', async () => {
  await openSlot();
  const items = [seat()];
  expect((await order('TAB1', { items })).status).toBe(200);
  expect((await order('TAB2', { items })).status).toBe(200);
  expect(held()).toBe(2); // one trip, one hold
  expect((await call(captureCartOrder, { orderID: 'TAB1' })).json.finalized).toBe(true);
  const second = await call(captureCartOrder, { orderID: 'TAB2' });
  expect(second.status, JSON.stringify(second.json)).toBe(409);
  expect(second.json).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'LINE_ALREADY_PAID', paidLines: [KEY('a')] });
  expect(charges()).toEqual(['TAB1']);
  expect([sold(), held()]).toEqual([2, 0]);
  // and the refused order can never be charged later either
  expect((await call(captureCartOrder, { orderID: 'TAB2' })).status).toBe(409);
  expect(charges()).toEqual(['TAB1']);
});

it('both tabs approve at the same moment: still one charge', async () => {
  await openSlot();
  await order('TAB1', { items: [seat()] }); await order('TAB2', { items: [seat()] });
  const out = await Promise.all(['TAB1', 'TAB2'].map((orderID) => call(captureCartOrder, { orderID })));
  expect(charges()).toHaveLength(1);
  expect(out.map((o) => o.status).sort()).toEqual([200, 409]);
  expect(out.find((o) => o.status === 409)!.json.preCaptureCode).toMatch(/^LINE_/);
  expect([sold(), held()]).toEqual([2, 0]);
});

it('an order that shares only one line with a paid one is not charged; the other line can be paid again', async () => {
  const [a, b] = ['a', 'b'].map((c) => ({ ...item(c), key: KEY(c) }));
  await order('ONE', { items: [a] }); await order('TWO', { items: [a, b] });
  await call(captureCartOrder, { orderID: 'ONE' });
  expect((await call(captureCartOrder, { orderID: 'TWO' })).json).toMatchObject({ preCaptureCode: 'LINE_ALREADY_PAID', paidLines: [KEY('a')] });
  const again = await order('THREE', { items: [a, b] });
  expect(again.json).toMatchObject({ code: 'LINE_ALREADY_PAID', paidLines: [KEY('a')] });
  expect((await order('THREE', { items: [b] })).status).toBe(200);
  expect((await call(captureCartOrder, { orderID: 'THREE' })).json).toMatchObject({ finalized: true, data: { lines: [KEY('b')] } });
  expect(charges()).toEqual(['ONE', 'THREE']);
});

it('a line whose order was not charged is free again; while the outcome is unknown it is not', async () => {
  const items = [{ ...item('a'), key: KEY('a') }];
  await order('FIRST', { items });
  await call(captureCartOrder, { orderID: 'FIRST' });
  const lock = `used_paypal_orders/FIRST`;
  const base = { flow: 'cart', environment: 'sandbox', intent: {} };
  const tries: [object | null, string | undefined][] = [
    [{ ...base, captureState: 'unknown' }, 'LINE_IN_PAYMENT'],
    [{ ...base, captureState: 'posted', claimUntil: 1 }, 'LINE_IN_PAYMENT'],
    [{ ...base, captureState: 'none', claimUntil: Date.now() + 60_000 }, 'LINE_IN_PAYMENT'],
    [{ ...base, captureState: 'captured', reviewQuarantined: true }, 'LINE_ALREADY_PAID'], // the money is here, only its amount is being checked
    [{ ...base, captureState: 'captured', captureVerified: { captureID: 'x' } }, 'LINE_ALREADY_PAID'],
    [{ ...base, captureState: 'none', claimUntil: 1 }, undefined], // stopped before anything was sent
    [{ status: 'void_not_captured' }, undefined],
    [{ ...base, captureState: 'captured', moneyMovedAs: 'DECLINED' }, undefined], // PayPal refused it after its review
    [null, undefined],
  ];
  for (const [record, code] of tries) {
    await (record ? state.db.doc(lock).set(record) : state.db.doc(lock).delete());
    const out = await stranger('NEXT', { items });
    expect([out.status, out.json.code], JSON.stringify(record)).toEqual(code ? [409, code] : [200, undefined]);
  }
});

it('the browser sends the same order request again by itself (Chrome, connection dropped): the guest keeps the last seats', async () => {
  await openSlot();
  const items = [seat()];
  const [one, two] = await Promise.all([order('SENT1', { items }), order('SENT2', { items })]);
  expect([one.status, two.status]).toEqual([200, 200]);
  expect(held()).toBe(2);
  cookieJar = ''; // no answer arrived, so no cookie either; the guest reloads and presses again
  expect((await order('SENT3', { items })).status).toBe(200);
  expect(held()).toBe(2);
  // for everybody else those seats are taken, also for who copies what the public seat list shows
  const shown = Object.keys(state.db.__get(SEATS).slot_pending.late);
  expect(shown).toHaveLength(1);
  expect(shown[0]).not.toContain(KEY('a')); expect(shown[0]).not.toContain(BROWSER);
  expect((await stranger('X', { items })).json.code).toBe('SLOT_FULL');
  expect((await stranger('X', { items, browserKey: shown[0].split('-')[2] })).json.code).toBe('SLOT_FULL');
  expect((await stranger('X', { items, browserKey: undefined })).json.code).toBe('SLOT_FULL');
  expect((await stranger('X', { items }, 'member')).json.code).toBe('SLOT_FULL');
});

it('the first request is still at PayPal when the guest presses again, and then fails: the second order keeps the seats', async () => {
  await openSlot();
  const answer = vi.mocked(fetch).getMockImplementation()!;
  let fail: (error: Error) => void = () => {};
  const atPaypal = new Promise<void>((reached) => {
    vi.mocked(fetch).mockImplementationOnce(() => { reached(); return new Promise((_, no) => { fail = no; }); });
  });
  const first = order('FIRST', { items: [seat()] });
  await atPaypal;
  vi.mocked(fetch).mockImplementation(answer);
  expect((await order('SECOND', { items: [seat()] })).status).toBe(200);
  fail(new Error('synthetic')); expect((await first).status).toBe(500);
  // the failed request gives the hold back; the charge takes it again before any money moves
  expect((await call(captureCartOrder, { orderID: 'SECOND' })).json.finalized).toBe(true);
  expect([sold(), held()]).toEqual([2, 0]);
});

it('a guest who changes the trip or signs in is not blocked by the seats of their own earlier order', async () => {
  await openSlot(4);
  await order('O1', { items: [seat(KEY('a'), 3)] });
  expect((await order('O2', { items: [seat(KEY('b'), 4)] })).status).toBe(200); // four people now: a new line
  expect(held()).toBe(4);
  expect((await order('O3', { items: [seat(KEY('b'), 4)] }, 'member')).status).toBe(200); // signed in
  expect(held()).toBe(4);
  cookieJar = '';
  expect((await order('O4', { browserKey: 'd'.repeat(32), items: [seat(KEY('b'), 4)] }, 'member')).status).toBe(200); // the same member on another device
  expect(held()).toBe(4);
  // two lines of one cart in the same slot are two holds
  expect((await order('O5', { items: [seat(KEY('c'), 2), seat(KEY('e'), 2)] }, 'member')).status).toBe(200);
  expect(held()).toBe(4);
});

it('the seats went to somebody else while the PayPal window was open: nothing is charged', async () => {
  await openSlot();
  await order('SLOW', { items: [seat()] });
  const day = state.db.__get(SEATS);
  for (const entry of Object.values(day.slot_pending.late) as { expiresAt: string }[]) entry.expiresAt = new Date(Date.now() - 1000).toISOString();
  await state.db.doc(SEATS).set(day);
  expect((await stranger('FAST', { items: [seat(KEY('z'))] })).status).toBe(200);
  const late = await call(captureCartOrder, { orderID: 'SLOW' });
  expect(late.json).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'SLOT_FULL' });
  expect(charges()).toEqual([]);
  expect(held()).toBe(2); // the other guest keeps theirs
});

it('paid lines leave the member’s cart on the server; the same trip added again meanwhile stays', async () => {
  const put = (uid: string, id: string, key: string) => state.db.doc(`users/${uid}/cart/${id}`).set({ id, key, addedAt: 1 });
  await put('m1', 'a', KEY('a')); await put('m1', 'b', KEY('n')); await put('m1', 'c', KEY('c'));
  await order('PAID', { items: [{ ...item('a'), key: KEY('a') }, { ...item('b'), key: KEY('b') }] }, 'm1');
  await call(captureCartOrder, { orderID: 'PAID' }, 'm1');
  const left = (await state.db.collection('users/m1/cart').get()).docs.map((d: { id: string }) => d.id);
  expect(left).toEqual(['b', 'c']); // 'b' was added again after the order was made
  // a guest signed in while the payment ran: the line had moved into that member's cart
  cookieJar = '';
  await order('GUEST', { items: [{ ...item('g'), key: KEY('g') }] });
  await put('m2', 'g', KEY('g'));
  await call(captureCartOrder, { orderID: 'GUEST' }, 'm2');
  expect((await state.db.collection('users/m2/cart').get()).docs).toHaveLength(0);
});

it('a booking that was cancelled afterwards can be paid again from the cart it was still in', async () => {
  const items = [{ ...item('a'), key: KEY('a') }, { ...item('b'), key: KEY('b') }];
  await order('FIRST', { items });
  await call(captureCartOrder, { orderID: 'FIRST' });
  expect((await stranger('NEXT', { items })).json.paidLines).toEqual([KEY('a'), KEY('b')]);
  await state.db.doc('bookings/FIRST__L0').set({ status: 'REFUNDED' }, { merge: true });
  expect((await stranger('NEXT', { items })).json.paidLines).toEqual([KEY('b')]);
  expect((await stranger('NEXT', { items: [items[0]] })).status).toBe(200);
});

it('a refused charge gives its seats back before the order is closed, never the seats another order is charging', async () => {
  await openSlot();
  await order('FAILS', { items: [seat()] });
  const answer = vi.mocked(fetch).getMockImplementation()!;
  let seatsWhenClosed = -1;
  const runTransaction = state.db.runTransaction.bind(state.db);
  state.db.runTransaction = async (fn: (tx: unknown) => unknown) => {
    const out = await runTransaction(fn);
    if (seatsWhenClosed < 0 && state.db.__get('used_paypal_orders/FAILS')?.status === 'void_not_captured') seatsWhenClosed = held();
    return out;
  };
  vi.mocked(fetch).mockImplementation(async (input, init) => (String(input).endsWith('/FAILS/capture')
    ? new Response(JSON.stringify({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] }), { status: 422 }) : answer(input, init)));
  expect((await call(captureCartOrder, { orderID: 'FAILS' })).json.code).toBe('PAYMENT_NOT_CAPTURED');
  expect(seatsWhenClosed).toBe(0);

  // an order that is being charged right now holds the seats; a request for the same line that fails leaves them alone
  await order('PAYS', { items: [seat()] });
  const hold = Object.keys(state.db.__get(SEATS).slot_pending.late)[0];
  await state.db.doc(SEATS).set({ slot_pending: { late: { [hold]: { count: 2, chargingUntilMs: Date.now() + 60_000, expiresAt: new Date(Date.now() + 60_000).toISOString() } } } }, { merge: true });
  const { releaseOrderSeat } = await import('../../api/_shared/cart-lines.js');
  const mine = { adminDb: state.db, tourId: 'tour-seoul-city', date: '2030-01-05', slotId: 'late', orderId: hold };
  await releaseOrderSeat(mine);
  expect(held()).toBe(2);
  expect((await order('OTHER', { items: [seat(KEY('q'), 1)] })).json.code).toBe('SLOT_FULL'); // also not for another line of the same guest
  await state.db.doc(SEATS).set({ slot_pending: { late: { [hold]: { chargingUntilMs: Date.now() - 1 } } } }, { merge: true });
  expect((await order('OTHER', { items: [seat(KEY('q'), 1)] })).status).toBe(200); // the charge is long over
  expect(held()).toBe(1);
});

it('an amount under review takes its lines out of the member’s other devices too', async () => {
  await state.db.doc('users/m1/cart/a').set({ id: 'a', key: KEY('a'), addedAt: 1 });
  await call(createCartOrder, { browserKey: BROWSER, items: [{ ...item('a'), key: KEY('a') }] }, 'm1');
  state.captureOverride = '1.00';
  expect((await call(captureCartOrder, { orderID: ORDER }, 'm1')).json.bookingStatus).toBe('PAYMENT_REVIEW');
  expect((await state.db.collection('users/m1/cart').get()).docs).toHaveLength(0);
});

it('a page from before this change sends no keys: it works as before', async () => {
  await openSlot();
  const old = { ...seat(), key: undefined };
  // two lines without a key in one slot keep both their seats, also for a member
  await openSlot(4);
  expect((await call(createCartOrder, { items: [old, old] }, 'member')).status).toBe(200);
  expect(held()).toBe(4);
  await state.db.doc(SEATS).delete(); await openSlot(); cookieJar = '';
  expect((await call(createCartOrder, { items: [old] })).status).toBe(200);
  expect((await call(createCartOrder, { items: [old] })).json.code).toBe('SLOT_FULL');
  expect(state.db.__get(`cart_orders/${ORDER}`).lines[0]).not.toHaveProperty('lineKey');
  expect((await call(captureCartOrder, { orderID: ORDER })).json.finalized).toBe(true);
  expect(sold()).toBe(2);
});

it('the unfinished order that blocks a new one names its lines', async () => {
  const items = [{ ...item('a'), key: KEY('a') }];
  await order('OPEN', { items });
  await state.db.doc('used_paypal_orders/OPEN').set({ flow: 'cart', captureState: 'unknown' });
  expect((await order('NEW', { items: [{ ...item('b'), key: KEY('b') }] })).json).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: 'OPEN', lines: [KEY('a')] });
});

it('compares only the prices the screen could show', async () => {
  expect((await call(createCartOrder, { items: [item('a')], shownLineUSD: [null] })).status).toBe(200);
  for (const shown of ['x', 0, 258.99]) {
    expect((await call(createCartOrder, { items: [item('a')], shownLineUSD: [shown] })).json.code, String(shown)).toBe('PRICE_CHANGED');
  }
});

it('a cart opened before the price change sends no list, so it is held to the prices stored in it and asked to refresh', async () => {
  const older = [item('a'), item('b', 200)];
  for (const [language, text] of [['ja', /再読み込み/], ['zh', /刷新页面/], ['ko', /새로고침/], ['en', /refresh this page/], [undefined, /refresh this page/]]) {
    const stopped = await call(createCartOrder, { items: older, language });
    expect(stopped.status).toBe(409);
    expect(stopped.json).toMatchObject({ ok: false, code: 'PRICE_CHANGED', lineUSD: ['259.00', '259.00'] });
    expect(stopped.json.error).toMatch(text);
  }
  expect((await call(createCartOrder, { items: [{ ...item('a'), priceUSD: 200 }] })).json.code).toBe('PRICE_CHANGED');
  expect(state.calls).toEqual([]);

  // 새로고침한 화면: 저장된 옛 값을 먼저 견주고, 새 값을 확인받은 뒤에만 주문을 만든다.
  expect((await call(createCartOrder, { items: older, shownLineUSD: [259, 200] })).json.code).toBe('PRICE_CHANGED');
  expect((await call(createCartOrder, { items: older, shownLineUSD: [259, 259] })).json.data.usdAmount).toBe('518.00');
});

it('blocks an unavailable slot store before creating a PayPal order', async () => {
  state.db = null;
  const selected = { ...item('selected'), booking: { ...item('selected').booking,
    tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 8 } };
  const created = await call(createCartOrder, { items: [selected] });
  expect(created.status).toBe(503);
  expect(state.calls).toEqual([]);
});

it('blocks a corrupt stored cart total before any PayPal capture', async () => {
  expect((await call(createCartOrder, { items: [item('a')] })).status).toBe(200);
  await state.db.collection('cart_orders').doc(ORDER).set({ usdAmount: '1.00' }, { merge: true });
  const result = await call(captureCartOrder, { orderID: ORDER });
  expect(result.status).toBe(409);
  expect(result.json.code).toBe('INVALID_CART_AMOUNTS');
  expect(state.calls.some(url => url.endsWith('/capture'))).toBe(false);
});

it('keeps an older cart total and allocates its rounding difference exactly', async () => {
  await state.db.collection('cart_orders').doc(ORDER).set({
    usdAmount: '471.00', usdRate: 1400, totalKRW: 660000,
    lines: [0, 1].map(index => ({ lineId: `L${index}`, productType: 'charter_seoul_city', amountKRW: 330000, booking: item(String(index)).booking })),
  });
  state.charged = '471.00';
  expect((await call(captureCartOrder, { orderID: ORDER })).status).toBe(200);
  expect(state.db.__get(`bookings/${ORDER}__L0`).amountUSD).toBe('235.50');
  expect(state.db.__get(`bookings/${ORDER}__L1`).amountUSD).toBe('235.50');
  expect(state.db.__get(`bookings/${ORDER}__L0`).capturedExchangeRate).toBe(1400);
});

// 2026-12-20: 장바구니 확인 메일도 손님이 보던 화면 언어로 — 주문 기록이 언어를 담고 자식 예약·처리기가 그대로 쓴다.
const bought = async (body, capture = {}) => {
  const created = await call(createCartOrder, { items: [item('a'), item('b')], ...body });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  const captured = await call(captureCartOrder, { orderID: ORDER, ...capture });
  expect(captured.status, JSON.stringify(captured.json)).toBe(200);
  return [0, 1].map((i) => state.db.__get(`bookings/${ORDER}__L${i}`));
};

it.each(['ko', 'en', 'ja', 'zh'])('carries the guest language %s from create to both bookings and both processor calls, once', async (language) => {
  // 주문을 만든 뒤 화면 언어를 바꿔 결제해도 주문 때 언어가 남는다(복구·재시도와 같은 값).
  const children = await bought({ language }, { language: language === 'zh' ? 'ko' : 'zh' });
  expect(state.db.__get(`cart_orders/${ORDER}`).language).toBe(language);
  expect(children.map((c) => c.language)).toEqual([language, language]);
  expect(children.some((c) => 'userEmail' in c)).toBe(false);
  expect(state.processor.map((p) => p.language)).toEqual([language, language]);
  const replay = await call(captureCartOrder, { orderID: ORDER, language: 'zh' });
  expect(replay.json.replayed).toBe(true);
  expect(state.calls.filter(url => url.endsWith('/capture'))).toHaveLength(1);
  expect(state.processor).toHaveLength(2);
});

it.each([['missing', undefined], ['fr', 'fr'], ['prototype', '__proto__'], ['object', {}], ['array', ['ko']], ['empty', ''], ['number', 123], ['null', null], ['capitals', 'KO']])(
  'an unusable language (%s) never blocks or changes the payment and leaves no language behind', async (_name, language) => {
    const children = await bought(language === undefined ? {} : { language }, { language: 'ja' });
    expect(state.db.__get(`cart_orders/${ORDER}`).language).toBeNull();
    for (const row of [...children, ...state.processor]) expect('language' in row).toBe(false);
    expect(state.processor).toHaveLength(2);
    expect(state.charged).toBe('518.00');
    expect(children.map((c) => c.amountUSD)).toEqual(['259.00', '259.00']);
  });

it('the language changes no amount', async () => {
  const children = await bought({ language: 'ja' });
  expect(state.charged).toBe('518.00');
  expect(state.db.__get(`cart_orders/${ORDER}`).usdAmount).toBe('518.00');
  expect(children.map((c) => c.amountUSD)).toEqual(['259.00', '259.00']);
});

it('a failed processor call keeps the language for the retry', async () => {
  state.processorStatus = 500;
  await bought({ language: 'ja' });
  for (const i of [0, 1]) {
    const retry = state.db.__get(`pending_processor_retries/${ORDER}__L${i}`);
    expect(retry).toMatchObject({ status: 'pending', lastFailureReason: 'http-500', payload: { language: 'ja' } });
  }
});

// 2026-12-23 겨울 눈썰매 코스: 눈썰매장이 닫은 뒤 날짜는 장바구니에서도 결제 주문을 만들지 않는다.
it('refuses a cart holding a seasonal course after its last date, before any PayPal order', async () => {
  const late = { id: 'late', productType: 'charter_winter_snow', priceKRW: 417000, displayName: 'Winter course', booking: { productType: 'charter_winter_snow', passengers: 2, dateStart: '2030-01-05', dateEnd: '2030-01-05', pickupTime: '10:00' } };
  const result = await call(createCartOrder, { items: [item('a'), late] });
  expect(result.status).toBe(410);
  expect(result.json).toMatchObject({ ok: false, code: 'SEASON_ENDED', itemIndex: 1 });
  expect(state.calls).toEqual([]);
});

// 2026-12-23 Astra: 장바구니에는 예약 마감 검사가 없어 이미 떠난 투어도 결제할 수 있었다. 기존 투어와 새 코스 둘 다 본다.
it.each(['charter_seoul_city', 'charter_seoraksan'])('refuses a cart holding %s that has already left, before any PayPal order', async (productType) => {
  const left = { id: 'left', productType, priceKRW: 1, displayName: 'Left tour', booking: { productType, passengers: 2, dateStart: '2026-01-05', dateEnd: '2026-01-05', pickupTime: '09:00' } };
  const result = await call(createCartOrder, { items: [item('a'), left] });
  expect(result.status).toBe(400);
  expect(result.json).toMatchObject({ ok: false, code: 'BOOKING_CLOSED', itemIndex: 1 });
  expect(state.calls).toEqual([]);
});

it('refuses a cart holding a new course on a day the operator closed, and takes the next open day', async () => {
  const on = (date) => ({ id: date, productType: 'charter_suwon', priceKRW: 404000, displayName: 'Suwon', booking: { productType: 'charter_suwon', passengers: 2, dateStart: date, dateEnd: date, pickupTime: '09:00' } });
  await state.db.collection('tour_availability').doc('tour-suwon-folk-village').collection('dates').doc('2030-01-05').set({ status: 'blackout' });
  const refused = await call(createCartOrder, { items: [on('2030-01-05')] });
  expect(refused.status).toBe(410);
  expect(refused.json).toMatchObject({ code: 'DATE_CLOSED', itemIndex: 0 });
  expect(state.calls).toEqual([]);
  expect((await call(createCartOrder, { items: [on('2030-01-06')] })).status).toBe(200);
});
