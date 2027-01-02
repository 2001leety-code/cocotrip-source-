import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ db: null, calls: [], processor: [], processorStatus: 200, charged: '', captureOverride: null, nextId: '' }));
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
  state.calls = []; state.processor = []; state.processorStatus = 200; state.charged = ''; state.captureOverride = null; state.nextId = ''; cookieJar = '';
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const url = String(input); state.calls.push(url);
    if (url === 'https://paypal.invalid/v2/checkout/orders') {
      state.charged = JSON.parse(init.body).purchase_units[0].amount.value;
      return new Response(JSON.stringify({ id: state.nextId || ORDER, status: 'CREATED' }), { status: 201 });
    }
    if (url === `https://paypal.invalid/v2/checkout/orders/${ORDER}/capture`) {
      return new Response(JSON.stringify({ id: ORDER, status: 'COMPLETED', payer: { email_address: 'guest@example.invalid', name: { given_name: 'Synthetic' } }, purchase_units: [{ payments: { captures: [{ id: 'CAP-SYNTHETIC', status: 'COMPLETED', amount: { value: state.captureOverride || state.charged, currency_code: 'USD' } }] } }] }), { status: 200 });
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

it('gives back the seats of an order the screen dropped before payment, and only for that browser and an uncharged order', async () => {
  await state.db.doc('tours/tour-seoul-city').set({ maxPax: 2, slots: [{ id: 'late', is_active: true, capacity: 2, price_modifier_krw: 0 }] });
  const items = [{ ...item('late'), booking: { ...item('late').booking, tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 2 } }];
  expect((await call(createCartOrder, { items })).status).toBe(200);
  const mine = cookieJar;
  // the same order number without this browser's proof, and no order number at all: the seats stay held
  cookieJar = '';
  expect((await call(createCartOrder, { items, replacesOrderID: ORDER })).json.code).toBe('SLOT_FULL');
  cookieJar = mine;
  expect((await call(createCartOrder, { items })).json.code).toBe('SLOT_FULL');
  expect((await call(createCartOrder, { items, replacesOrderID: '../x' })).json.code).toBe('SLOT_FULL');
  // a charge was started for it (and ended without money): not ours to release here
  await state.db.doc(`used_paypal_orders/${ORDER}`).set({ captureState: 'not_captured' });
  expect((await call(createCartOrder, { items, replacesOrderID: ORDER })).json.code).toBe('SLOT_FULL');
  await state.db.doc(`used_paypal_orders/${ORDER}`).delete();

  // a member's order, asked by another member or by nobody signed in on the same browser: not theirs to release
  await state.db.doc(`cart_orders/${ORDER}`).set({ ownerUid: 'someone' }, { merge: true });
  expect((await call(createCartOrder, { items, replacesOrderID: ORDER }, 'other')).json.code).toBe('SLOT_FULL');
  expect((await call(createCartOrder, { items, replacesOrderID: ORDER })).json.code).toBe('SLOT_FULL');

  state.nextId = 'SYNTHETICCART002';
  const again = await call(createCartOrder, { items, replacesOrderID: ORDER }, 'someone');
  expect(again.status, JSON.stringify(again.json)).toBe(200);
  // the new order holds both seats now — also when the dropped order is charged late after all
  await call(captureCartOrder, { orderID: ORDER }, 'someone');
  expect(state.calls.filter(url => url.endsWith('/capture'))).toHaveLength(1);
  const day = state.db.__get('tour_availability/tour-seoul-city/dates/2030-01-05');
  expect(Number((day.slot_bookings || {}).late || 0)).toBe(0);
  cookieJar = '';
  expect((await call(createCartOrder, { items })).json.code).toBe('SLOT_FULL');
});

it('a request whose answer never reached the guest does not leave them blocked by their own seats', async () => {
  await state.db.doc('tours/tour-seoul-city').set({ maxPax: 2, slots: [{ id: 'late', is_active: true, capacity: 2, price_modifier_krw: 0 }] });
  const items = [{ ...item('late'), booking: { ...item('late').booking, tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 2 } }];
  const key = (c) => c.repeat(32);
  const ask = (body) => call(createCartOrder, { items, ...body });
  expect((await ask({ tryKey: key('a') })).status).toBe(200);
  cookieJar = ''; // the cookie travelled with the lost answer
  // the seat list is public: it must not show the key itself
  const day = () => state.db.__get('tour_availability/tour-seoul-city/dates/2030-01-05').slot_pending.late;
  expect(JSON.stringify(day())).not.toContain(key('a'));
  // without the key, with somebody else's key, or with the public seat name: still held
  const shown = Object.keys(day())[0].split('-')[2];
  expect(shown).toMatch(/^[a-f0-9]{32}$/);
  for (const unansweredTries of [undefined, 'x', [], [key('b')], [shown], [''], [{ a: 1 }]]) {
    expect((await ask({ tryKey: key('c'), unansweredTries })).json.code, JSON.stringify(unansweredTries)).toBe('SLOT_FULL');
  }
  state.nextId = 'SYNTHETICCART002';
  const again = await ask({ tryKey: key('d'), unansweredTries: [key('b'), key('a')] });
  expect(again.status, JSON.stringify(again.json)).toBe(200);
  expect(Object.values(day()).filter((e) => e.count > 0)).toHaveLength(1);
  // the seats belong to the new order now: the old key frees nothing any more
  cookieJar = '';
  expect((await ask({ tryKey: key('e'), unansweredTries: [key('a')] })).json.code).toBe('SLOT_FULL');
});

it('also frees the seats when the first request stopped before its order was saved', async () => {
  await state.db.doc('tours/tour-seoul-city').set({ maxPax: 2, slots: [{ id: 'late', is_active: true, capacity: 2, price_modifier_krw: 0 }] });
  const items = [{ ...item('late'), booking: { ...item('late').booking, tourId: 'tour-seoul-city', tourSlotId: 'late', bookingDate: '2030-01-05', slotCapacity: 2 } }];
  const answer = vi.mocked(fetch).getMockImplementation();
  let go = () => {};
  const atPaypal = new Promise((reached) => {
    vi.mocked(fetch).mockImplementationOnce(async (...args) => { reached(); await new Promise((r) => { go = r; }); return answer(...args); });
  });
  const first = call(createCartOrder, { items, tryKey: 'a'.repeat(32) });
  await atPaypal; // seats held, no order yet; the guest lost the connection and presses again
  state.nextId = 'SYNTHETICCART002';
  expect((await call(createCartOrder, { items, tryKey: 'b'.repeat(32), unansweredTries: ['a'.repeat(32)] })).status).toBe(200);
  state.nextId = '';
  go(); await first;
  expect(Object.values(state.db.__get('tour_availability/tour-seoul-city/dates/2030-01-05').slot_pending.late).reduce((n, e) => n + e.count, 0)).toBe(2);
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
