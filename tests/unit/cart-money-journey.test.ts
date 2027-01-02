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

it('a tour with a timed session is not sold from the cart: no PayPal order, no seat held, and it names the line', async () => {
  await state.db.doc('tours/tour-seoul-night').set({ maxPax: 8, slots: [{ id: 'evening', is_active: true, capacity: 8, price_modifier_krw: 13500 }] });
  const night = { ...item('night', 128), productType: 'tour_seoul_night',
    booking: { ...item('night').booking, productType: 'tour_seoul_night', tourId: 'tour-seoul-night', tourSlotId: 'evening', bookingDate: '2030-01-05', slotCapacity: 8 } };
  const out = await call(createCartOrder, { items: [item('a'), night] });
  expect([out.status, out.json.code, out.json.itemIndex]).toEqual([409, 'BOOK_DIRECTLY', 1]);
  expect(state.calls).toEqual([]);
  expect(state.db.__get('tour_availability/tour-seoul-night/dates/2030-01-05')).toBeFalsy();
});

it('stops when a price changed after the item was added, and sells at the price shown next', async () => {
  const items = [item('same'), { ...item('late'), booking: { ...item('late').booking, pickupTime: '23:00' } }];
  const stopped = await call(createCartOrder, { items, shownLineUSD: [259, 299] });
  expect(stopped.status).toBe(409);
  expect(stopped.json).toMatchObject({ ok: false, code: 'PRICE_CHANGED', lineUSD: ['259.00', '311.00'] });
  expect(state.calls).toEqual([]);

  const created = await call(createCartOrder, { items, shownLineUSD: [259, 311] });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(created.json.data.usdAmount).toBe('570.00');
});

// ── 2027-01-02 한 사람에게 살아 있는 장바구니 주문은 하나(api/_shared/cart-checkout.js) ──
const KEY = (c: string) => `1767340000000-${c.repeat(10)}`;
const BROWSER = 'b'.repeat(32);
const trip = (c: string) => ({ ...item(c), key: KEY(c) });
const charges = () => state.calls.filter((url) => url.endsWith('/capture')).map((url) => url.split('/').at(-2));
const order = (id: string, body: object, uid = '') => { state.nextId = id; return call(createCartOrder, { browserKey: BROWSER, ...body }, uid); };
const pay = (orderID: string, uid = '') => call(captureCartOrder, { orderID }, uid);
/** The same person on another device, or somebody else: no cookie of this browser, another browser key. */
const elsewhere = async (id: string, body: object, uid = '') => { const mine = cookieJar; cookieJar = ''; const out = await order(id, { browserKey: 'c'.repeat(32), ...body }, uid); cookieJar = mine; return out; };
const lockOf = (orderID: string) => state.db.__get(`used_paypal_orders/${orderID}`);
const REPLACED = { code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'ORDER_REPLACED' };

it('a duplicated tab makes two orders of the same trip: only the newest can be charged, also when the old window is approved first or later', async () => {
  const items = [trip('a')];
  expect((await order('TAB1', { items })).status).toBe(200);
  expect((await order('TAB2', { items })).status).toBe(200);
  const old = await pay('TAB1');
  expect([old.status, old.json]).toEqual([409, expect.objectContaining(REPLACED)]);
  expect((await pay('TAB2')).json).toMatchObject({ finalized: true, lines: [KEY('a')] });
  expect((await pay('TAB1')).json).toMatchObject(REPLACED);
  expect(charges()).toEqual(['TAB2']);
});

it('both windows are approved at the same moment, in either order: one charge', async () => {
  await order('TAB1', { items: [trip('a')] }); await order('TAB2', { items: [trip('a')] });
  const out = await Promise.all(['TAB2', 'TAB1'].map((id) => pay(id)));
  expect(charges()).toEqual(['TAB2']);
  expect(out.map((o) => o.status)).toEqual([200, 409]);
});

it('a new order while the first is being charged: it is not made, and the answer names the order and its lines', async () => {
  await order('FIRST', { items: [trip('a'), trip('b')] }, 'm1');
  const answer = vi.mocked(fetch).getMockImplementation()!;
  let meanwhile: { status: number; json: Record<string, unknown> } | null = null;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input).endsWith('/FIRST/capture')) meanwhile = await elsewhere('SECOND', { items: [trip('a')] }, 'm1');
    return answer(input, init);
  });
  expect((await pay('FIRST', 'm1')).json.finalized).toBe(true);
  expect(meanwhile).toMatchObject({ status: 409, json: { code: 'PAYMENT_RECOVERY_PENDING', orderID: 'FIRST', flow: 'cart', lines: [KEY('a'), KEY('b')] } });
  expect(state.db.__get('cart_orders/SECOND')).toBeFalsy();
  expect(charges()).toEqual(['FIRST']);
});

it('the order is replaced between "this request charges it" and "sent to PayPal": nothing is sent', async () => {
  await order('SLOW', { items: [trip('a')] }, 'm1');
  let replaced = false;
  const runTransaction = state.db.runTransaction.bind(state.db);
  // the request stops for longer than its claim right after it took the order, and the phone makes a new order meanwhile
  state.db.runTransaction = async (fn: (tx: unknown) => unknown) => {
    const out = await runTransaction(fn);
    if (!replaced && lockOf('SLOW')?.captureState === 'none') {
      replaced = true;
      await state.db.doc('used_paypal_orders/SLOW').set({ claimUntil: Date.now() - 1 }, { merge: true });
      expect((await elsewhere('NEWER', { items: [trip('a')] }, 'm1')).status).toBe(200);
    }
    return out;
  };
  expect((await pay('SLOW', 'm1')).json.finalized).not.toBe(true);
  expect(replaced).toBe(true);
  expect(charges()).toEqual([]);
  state.db.runTransaction = runTransaction;
  cookieJar = '';
  expect((await pay('NEWER', 'm1')).json.finalized).toBe(true);
  expect(charges()).toEqual(['NEWER']);
});

// review 4, #2
it('a member changes the trip and orders it on the phone: the old window on the PC can no longer be charged', async () => {
  await order('PC', { items: [trip('a')] }, 'm1');
  expect((await elsewhere('PHONE', { items: [{ ...trip('n'), id: 'a' }] }, 'm1')).status).toBe(200);
  expect((await pay('PC', 'm1')).json).toMatchObject(REPLACED);
  cookieJar = '';
  expect((await pay('PHONE', 'm1')).json.finalized).toBe(true);
  expect(charges()).toEqual(['PHONE']);
});

// review 4, #1
it.each(['REFUNDED', 'CANCELLED', 'cancelled_refund_failed'])('a paid line stays paid, also when its booking is %s later: an old window or the old cart cannot charge it again; added again it can be bought', async (status) => {
  await order('FIRST', { items: [trip('a')] });
  await pay('FIRST');
  await state.db.doc('bookings/FIRST__L0').set({ status }, { merge: true });
  const again = await order('NEXT', { items: [trip('a'), trip('b')] });
  expect([again.status, again.json.code, again.json.paidLines]).toEqual([409, 'LINE_ALREADY_PAID', [KEY('a')]]);
  expect((await order('NEXT', { items: [trip('b')], paidSameAcks: undefined })).status).toBe(200);
  expect((await pay('NEXT')).json.lines).toEqual([KEY('b')]);
  // the next order looks back two orders: the first line is still remembered
  expect((await order('THIRD', { items: [trip('a')] })).json.code).toBe('LINE_ALREADY_PAID');
  expect((await order('THIRD', { items: [{ ...trip('z'), id: 'a' }] })).status).toBe(200);
  expect(charges()).toEqual(['FIRST', 'NEXT']);
});

it('an order that shares only one line with a paid one is not made; the other line can be paid', async () => {
  await order('ONE', { items: [trip('a')] });
  await pay('ONE');
  expect((await order('TWO', { items: [trip('a'), trip('b')] })).json).toMatchObject({ code: 'LINE_ALREADY_PAID', paidLines: [KEY('a')] });
  expect((await order('TWO', { items: [trip('b')] })).status).toBe(200);
  expect((await pay('TWO')).json).toMatchObject({ finalized: true, lines: [KEY('b')] });
  expect(charges()).toEqual(['ONE', 'TWO']);
});

it('what the earlier order is decides: closed when nothing was sent, refused while it may be charging, its lines paid when the money is here', async () => {
  const items = [trip('a')];
  const base = { flow: 'cart', environment: 'sandbox', intent: {} };
  const tries: [object | null, string | undefined, string?][] = [
    [{ ...base, captureState: 'unknown' }, 'PAYMENT_RECOVERY_PENDING'],
    [{ ...base, captureState: 'posted', claimUntil: 1 }, 'PAYMENT_RECOVERY_PENDING'],
    [{ ...base, captureState: 'none', claimUntil: Date.now() + 60_000 }, 'PAYMENT_RECOVERY_PENDING'],
    [{ ...base, captureState: 'captured', reviewQuarantined: true }, 'LINE_ALREADY_PAID'], // the money is here, only its amount is being checked
    [{ ...base, captureState: 'captured', captureVerified: { captureID: 'x' } }, 'LINE_ALREADY_PAID'],
    [{ ...base, captureState: 'none', claimUntil: 1 }, undefined, 'void_not_captured'], // stopped before anything was sent: closed now
    [null, undefined, 'void_not_captured'],
    [{ status: 'void_not_captured' }, undefined],
    [{ ...base, captureState: 'captured', moneyMovedAs: 'DECLINED' }, undefined], // PayPal refused it after its review
  ];
  for (const [record, code, closedAs] of tries) {
    for (const path of ['FIRST', 'NEXT']) { await state.db.doc(`used_paypal_orders/${path}`).delete(); await state.db.doc(`cart_orders/${path}`).delete(); }
    for (const doc of (await state.db.collection('cart_checkouts').get()).docs) await state.db.doc(`cart_checkouts/${doc.id}`).delete();
    cookieJar = '';
    await order('FIRST', { items }, 'm1');
    if (record) await state.db.doc('used_paypal_orders/FIRST').set(record);
    const out = await elsewhere('NEXT', { items }, 'm1');
    expect([out.status, out.json.code], JSON.stringify(record)).toEqual(code ? [409, code] : [200, undefined]);
    if (closedAs) expect(lockOf('FIRST')).toMatchObject({ status: closedAs });
  }
});

it('the two documents (member and browser) can name two different orders: both are closed, or either one refuses', async () => {
  await order('GUEST', { items: [trip('a')] });
  await elsewhere('MEMBER', { items: [trip('b')] }, 'm1');
  cookieJar = '';
  expect((await order('NOW', { items: [trip('a'), trip('b')] }, 'm1')).status).toBe(200); // the member signs in on the guest's browser
  for (const id of ['GUEST', 'MEMBER']) expect(lockOf(id).status).toBe('void_not_captured');
  await state.db.doc('used_paypal_orders/NOW').set({ flow: 'cart', environment: 'sandbox', intent: {}, captureState: 'unknown' });
  expect((await elsewhere('LATER', { items: [trip('z')] }, 'm1')).json).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: 'NOW' });
  cookieJar = '';
  expect((await order('LATER', { items: [trip('z')] })).json).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: 'NOW' });
});

it('a stranger is never stopped, and never stops, by another person’s order', async () => {
  await order('MINE', { items: [trip('a')] }, 'm1');
  expect((await elsewhere('THEIRS', { items: [trip('z')] }, 'm2')).status).toBe(200);
  expect((await elsewhere('ALSO', { browserKey: 'd'.repeat(32), items: [trip('y')] })).status).toBe(200);
  expect(lockOf('MINE')).toBeFalsy();
  expect((await pay('MINE', 'm1')).json.finalized).toBe(true);
});

it('two requests to make an order at the same moment: one living order is left', async () => {
  const out = await Promise.all([order('SENT1', { items: [trip('a')] }), order('SENT2', { items: [trip('a')] })]);
  expect(out.map((o) => o.status)).toEqual([200, 200]);
  const open = ['SENT1', 'SENT2'].filter((id) => state.db.__get(`cart_orders/${id}`) && !lockOf(id));
  expect(open.length).toBeLessThanOrEqual(1);
});

it('an order made signed out is not charged by a request that is signed in: its lines may be in that member’s cart on another device', async () => {
  await order('GUEST', { items: [trip('a')] });
  const out = await pay('GUEST', 'm1');
  expect(out.json.code).toBe('PAYMENT_NOT_CAPTURED');
  expect(charges()).toEqual([]);
  expect((await pay('GUEST')).json.finalized).not.toBe(true); // it is closed for good
  expect(charges()).toEqual([]);
});

it.each([['not verifiable', { authorization: 'Bearer ' }, {}], ['missing (the browser could not get one)', {}, { signedIn: true }]])('the sign-in is %s: no order is made as if they were a guest', async (_n, headers, body) => {
  const res = response();
  await createCartOrder({ method: 'POST', headers, body: { browserKey: BROWSER, items: [trip('a')], ...body } } as never, res as never);
  expect([res.out.status, res.out.json.code]).toEqual([503, 'SIGN_IN_CHECK_FAILED']);
  expect(state.calls).toEqual([]);
});

it('a guest order is not charged either when the browser says it is signed in but sends no proof', async () => {
  await order('GUEST', { items: [trip('a')] });
  expect((await call(captureCartOrder, { orderID: 'GUEST', signedIn: true })).json.code).toBe('PAYMENT_NOT_CAPTURED');
  expect(charges()).toEqual([]);
});

it('the save went through but its answer was lost, so Firestore runs it again: the new order does not close itself', async () => {
  const runTransaction = state.db.runTransaction.bind(state.db);
  state.db.runTransaction = async (fn: (tx: unknown) => unknown) => { await runTransaction(fn); return runTransaction(fn); };
  expect((await order('ONCE', { items: [trip('a')] })).status).toBe(200);
  state.db.runTransaction = runTransaction;
  expect(lockOf('ONCE')).toBeFalsy();
  expect((await pay('ONCE')).json.finalized).toBe(true);
});

it('the unpaid order was deleted a month later: the check still says that it was not paid, so the browser is free again', async () => {
  await order('OLD', { items: [trip('a')] });
  await order('NEW', { items: [trip('a')] });
  await state.db.doc('cart_orders/OLD').delete();
  expect((await call(captureCartOrder, { orderID: 'OLD', reconcile: true })).json).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: 'OLD' });
  await state.db.doc('used_paypal_orders/OLD').delete();
  expect((await call(captureCartOrder, { orderID: 'OLD', reconcile: true })).json.code).toBe('NO_SNAPSHOT');
});

it('another member checks it on a shared browser: no amount or capture number, and it is marked as somebody else’s', async () => {
  await order('MINE', { items: [trip('a')] }, 'm1');
  await pay('MINE', 'm1');
  const out = (await call(captureCartOrder, { orderID: 'MINE', reconcile: true }, 'm2')).json;
  expect(out).toMatchObject({ ok: true, otherMember: true, data: { orderID: 'MINE' } });
  expect(JSON.stringify(out)).not.toMatch(/CAP-SYNTHETIC|259|guest@/);
  expect((await call(captureCartOrder, { orderID: 'MINE', reconcile: true }, 'm1')).json).not.toHaveProperty('otherMember');
});

it('the same kind was booked directly in this browser: the cart asks once, and sells after the answer', async () => {
  await call(createPaypalOrder, { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-01-05', dateEnd: '2030-01-05', pickupTime: '09:00', durationDays: 1, language: 'en' });
  await state.db.doc(`used_paypal_orders/${ORDER}`).set({ finalized: true, flow: 'single', environment: 'sandbox', captureState: 'captured', captureVerified: { captureID: 'x' }, intent: { productType: 'charter_seoul_city' } }, { merge: true });
  await state.db.doc(`bookings/${ORDER}`).set({ captureID: 'CAP-1', productType: 'charter_seoul_city', status: 'CONFIRMED' }, { merge: true });
  state.calls = [];
  const asked = await order('CART', { items: [trip('a')], askPaidSame: true });
  expect([asked.status, asked.json.code, asked.json.productType]).toEqual([409, 'ALREADY_PAID_SAME', 'charter_seoul_city']);
  expect(state.calls).toEqual([]);
  expect((await order('CART', { items: [trip('a')], askPaidSame: true, paidSameAcks: { charter_seoul_city: asked.json.ack } })).status).toBe(200);
});

const direct = (body = {}, uid = '') => { state.nextId = 'DIRECT'; return call(createPaypalOrder, { productType: 'charter_seoul_city', passengers: 2, dateStart: '2030-02-02', dateEnd: '2030-02-02', pickupTime: '09:00', durationDays: 1, language: 'en', askPaidSame: true, ...body }, uid); };

it('the other way round: paid in the cart, then booked directly — asked once before PayPal, sold after the answer', async () => {
  await order('PAID', { items: [trip('a')] });
  const cartCookie = cookieJar;
  expect((await direct()).status).toBe(200); // the cart order is not paid yet: nothing to ask
  cookieJar = cartCookie;
  await pay('PAID');
  state.calls = [];
  const asked = await direct();
  expect([asked.status, asked.json.code, asked.json.dates, asked.json.refundPending]).toEqual([409, 'ALREADY_PAID_SAME', [], false]);
  expect(JSON.stringify(asked.json)).not.toMatch(/PAID__|CAP-SYNTHETIC|2030-/); // a guest order never shows its facts
  expect(state.calls).toEqual([]);
  expect((await direct({ askPaidSame: undefined })).status).toBe(200); // an old screen that cannot show the question
  cookieJar = cartCookie;
  expect((await direct({ paidSameAck: 'f'.repeat(64) })).status).toBe(409);
  expect((await direct({ paidSameAck: asked.json.ack })).status).toBe(200);
});

it('paid in the cart: another kind, a stranger’s cookie and a cancelled booking are not asked about', async () => {
  await order('PAID', { items: [trip('a'), trip('b')] });
  await pay('PAID');
  const paidCookie = cookieJar;
  expect((await direct({ productType: 'airport_seoul_central', vehicle: 'staria_9' })).json?.code).not.toBe('ALREADY_PAID_SAME');
  cookieJar = paidCookie.replace(/[a-f0-9]{64}/, '0'.repeat(64));
  expect((await direct()).status).toBe(200);
  cookieJar = paidCookie;
  await state.db.doc('bookings/PAID__L0').set({ status: 'CANCELLED' }, { merge: true });
  expect((await direct()).json.code).toBe('ALREADY_PAID_SAME'); // the second one still stands
  await state.db.doc('bookings/PAID__L1').set({ status: 'REFUNDED' }, { merge: true });
  expect((await direct()).status).toBe(200);
});

it('paid in the cart: only the member who paid sees the date; a failed look-up makes no order', async () => {
  await order('PAID', { items: [trip('a')] }, 'm1');
  await pay('PAID', 'm1');
  expect((await direct({}, 'm1')).json).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: ['2030-01-05'] });
  expect((await direct({}, 'm2')).json).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [] });
  const collection = state.db.collection;
  state.calls = [];
  let reads = 0;
  state.db.collection = (name: string) => {
    if (name === 'bookings') { reads += 1; throw new Error('offline'); }
    return collection.call(state.db, name);
  };
  const failed = await direct({}, 'm1');
  state.db.collection = collection;
  expect([failed.status, failed.json.code, reads]).toEqual([503, 'RECOVERY_CHECK_UNAVAILABLE', 1]);
  expect(state.calls).toEqual([]);
});

it('paid lines leave the member’s cart on the server; the same trip added again meanwhile stays', async () => {
  const put = (id: string, key: string) => state.db.doc(`users/m1/cart/${id}`).set({ id, key, addedAt: 1 });
  await put('a', KEY('a')); await put('b', KEY('n')); await put('c', KEY('c'));
  await order('PAID', { items: [trip('a'), trip('b')] }, 'm1');
  await pay('PAID', 'm1');
  const left = (await state.db.collection('users/m1/cart').get()).docs.map((d: { id: string }) => d.id);
  expect(left).toEqual(['b', 'c']); // 'b' was added again after the order was made
});

it('only an answer that says the money was received names the lines', async () => {
  await order('LOST', { items: [trip('a')] });
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => { if (String(input).includes('/LOST')) throw new TypeError('connection lost'); return answer(input, init); });
  const lost = await pay('LOST');
  expect(lost.json.finalized).toBe(false);
  expect(lost.json).not.toHaveProperty('lines');
  vi.mocked(fetch).mockImplementation(answer);
});

it('a page that sends no keys still sells, without the one-order rule', async () => {
  const old = item('a');
  expect((await call(createCartOrder, { items: [old] })).status).toBe(200);
  expect(state.db.__get(`cart_orders/${ORDER}`).lines[0]).not.toHaveProperty('lineKey');
  expect((await pay(ORDER)).json).toMatchObject({ finalized: true, lines: [] });
});

it('an amount under review takes its lines out of the member’s other devices too', async () => {
  await state.db.doc('users/m1/cart/a').set({ id: 'a', key: KEY('a'), addedAt: 1 });
  await call(createCartOrder, { browserKey: BROWSER, items: [{ ...item('a'), key: KEY('a') }] }, 'm1');
  state.captureOverride = '1.00';
  expect((await call(captureCartOrder, { orderID: ORDER }, 'm1')).json.bookingStatus).toBe('PAYMENT_REVIEW');
  expect((await state.db.collection('users/m1/cart').get()).docs).toHaveLength(0);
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

it('the store cannot be reached: earlier orders are unknown, so no PayPal order is made', async () => {
  state.db = null;
  const created = await call(createCartOrder, { items: [item('selected')] });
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
