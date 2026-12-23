// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ db: null, calls: [], charged: '' }));
const TOKENS = vi.hoisted(() => ({
  'owner-token': { uid: 'local-owner', email: 'owner@example.invalid', email_verified: true },
  'other-token': { uid: 'local-other', email: 'other@example.invalid', email_verified: true },
  'nouid-token': { email: 'nouid@example.invalid', email_verified: true },
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('firebase-admin/firestore', async () => {
  const { FieldValue } = await import('../../tests/helpers/fake-firestore.js');
  return { FieldValue };
});
// verifyBearerUid (payment-fulfillment-recovery.js): getApps + getAuth(app).verifyIdToken
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: () => ({}), cert: () => ({}) }));
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken: async (token) => { if (!TOKENS[token]) throw new Error('bad token'); return TOKENS[token]; } }),
}));
vi.mock('../../api/_shared/user-auth.js', () => ({
  verifyUserToken: async (req) => {
    const t = TOKENS[String(req.headers.authorization || '').replace(/^Bearer\s+/, '')];
    return t ? { ok: true, uid: t.uid, email: t.email, emailVerified: t.email_verified === true } : { ok: false, status: 401, error: 'no token' };
  },
}));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: async () => {} }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic', baseUrl: 'https://paypal.invalid' }),
  resolveIsSandbox: () => true,
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => {} }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async () => {} }));
import { createFakeFirestore } from '../../tests/helpers/fake-firestore.js';
import createCartOrder from '../../api/createCartOrder.js';
import captureCartOrder from '../../api/captureCartOrder.js';
import myBookings from '../../api/my-bookings.js';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { stripUndefined } from '../../src/lib/cart-types';
import { cartPickupsForOrder, snapshotCartPickups } from '../../src/lib/confirmedPickup';

const ORDER = 'SYNTHETICCART001';
const BAGS_T2 = { terminal: 'T2', luggage: { small: 2, medium: 0, large: 5 } };
function response() {
  const out = { status: 0, json: null, cookie: null };
  return { out, writeHead(status, headers) { out.status = status; out.cookie = (headers && headers['Set-Cookie']) || null; }, end(body) { out.json = body ? JSON.parse(body) : null; } };
}
let cookieJar = '';
async function call(handler, body, token = 'owner-token') {
  const res = response();
  const headers = { authorization: `Bearer ${token}`, ...(cookieJar ? { cookie: cookieJar } : {}) };
  await handler({ method: 'POST', headers, body }, res);
  if (res.out.cookie) cookieJar = res.out.cookie.split(';')[0];
  return res.out;
}
async function listAs(token) {
  const res = response();
  await myBookings({ method: 'GET', url: '/api/my-bookings', headers: { host: 'localhost', authorization: `Bearer ${token}` } }, res);
  return res.out;
}
const wizard = (pickupTime) => ({
  ...INITIAL_WIZARD_STATE, service: 'airport_transfer', origin: 'ICN', destinationKey: 'seoul-central', vehicle: 'staria_9',
  paxCount: 2, adultCount: 2, childCount: 0, startDate: '2099-06-15', pickupTime,
  airport: { terminal: 'T2', luggage: { small: 2, medium: 0, large: 5 } }, options: { childSeat: true, night: false },
});
const build = (w) => stripUndefined({ ...buildCharterCartItem(w, resolveProductType(w)), addedAt: 11111 });

beforeEach(() => {
  vi.stubEnv('FEATURE_CART', 'true');
  vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
  state.db = createFakeFirestore();
  state.db.batch = () => {
    const writes = [];
    return { set(ref, data, options) { writes.push(() => ref.set(data, options)); }, async commit() { for (const write of writes) await write(); } };
  };
  state.db.getAll = (...refs) => Promise.all(refs.map(ref => ref.get()));
  state.calls = []; state.charged = ''; cookieJar = '';
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const url = String(input); state.calls.push(url);
    if (url === 'https://paypal.invalid/v2/checkout/orders') {
      state.charged = JSON.parse(init.body).purchase_units[0].amount.value;
      return new Response(JSON.stringify({ id: ORDER, status: 'CREATED' }), { status: 201 });
    }
    if (url === `https://paypal.invalid/v2/checkout/orders/${ORDER}/capture`) {
      return new Response(JSON.stringify({ id: ORDER, status: 'COMPLETED', payer: { email_address: 'guest@example.invalid', name: { given_name: 'Synthetic' } }, purchase_units: [{ payments: { captures: [{ id: 'CAP-SYNTHETIC', status: 'COMPLETED', amount: { value: state.charged, currency_code: 'USD' } }] } }] }), { status: 200 });
    }
    if (url === 'https://cocotripkr.com/api/booking-processor') return new Response(JSON.stringify({ ok: true, data: { outcome: 'completed' } }), { status: 200 });
    throw new Error(`Blocked unexpected boundary: ${url}`);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('member cart: owner-bound create → capture → replay shows read-only confirmed pickups to the owner only', async () => {
  const times = ['18:00', '18:30'];
  const items = times.map(t => build(wizard(t)));

  const created = await call(createCartOrder, { items });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  expect(state.db.__get('cart_orders/' + ORDER).ownerUid).toBe('local-owner');

  const captured = await call(captureCartOrder, { orderID: ORDER });
  expect(captured.status, JSON.stringify(captured.json)).toBe(200);
  const replay = await call(captureCartOrder, { orderID: ORDER });
  expect(replay.json.replayed).toBe(true);
  expect(state.calls.filter(url => url.endsWith('/capture'))).toHaveLength(1);

  expect(state.db.__get('cart_orders/' + ORDER).ownerUid).toBe('local-owner');
  const docs = times.map((_, i) => state.db.__get(`bookings/${ORDER}__L${i}`));
  docs.forEach((doc, i) => {
    expect(doc.pickupTime).toBe(times[i]);
    expect(doc.paymentVerified).toBe(true);
    expect('userEmail' in doc).toBe(false);
    expect(doc.airport).toEqual(BAGS_T2);
  });
  const lock = state.db.__get('used_paypal_orders/' + ORDER);
  expect(lock.finalized).toBe(true);
  expect(lock.finalOutcome).toBe('confirmed');

  const owner = await listAs('owner-token');
  expect(owner.status, JSON.stringify(owner.json)).toBe(200);
  const rows = owner.json.data.bookings;
  expect(rows).toHaveLength(2);
  const rides = cartPickupsForOrder(snapshotCartPickups(ORDER, items, 'ko'), ORDER);
  times.forEach((t, i) => {
    const mine = rows.filter(r => r.displayPickupTime === t);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: `${ORDER}__L${i}`, status: 'CONFIRMED', amountKRW: 177200, cartReadOnly: true, canRefund: false, canModify: false });
    expect(`${mine[0].displayPickupTime} KST`).toBe(rides[i].ride.time);
    expect(mine[0].airport).toEqual(BAGS_T2);
    // 완료 화면 터미널 = 저장된 터미널(한 번만).
    expect(rides[i].ride.place.match(new RegExp(docs[i].airport.terminal, 'g'))).toHaveLength(1);
  });
  const text = JSON.stringify(owner.json);
  expect(text).not.toMatch(/guest@example|owner@example|Synthetic"|userEmail|payerEmail|phone/);
  docs.forEach(doc => { if (doc.memo) expect(text).not.toContain(doc.memo); });
  rows.forEach(r => { expect('memo' in r).toBe(false); });

  for (const token of ['other-token', 'nouid-token']) {
    const other = await listAs(token);
    expect(other.status).toBe(200);
    expect(other.json.data.bookings).toEqual([]);
  }
});
