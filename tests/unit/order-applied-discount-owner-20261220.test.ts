/**
 * 2026-12-20 — between order creation and payment confirmation, the ORDER decides, not the capture request.
 *   1. Coupon: createPaypalOrder stores what it really took off (`appliedDiscount`); capture and retries use up exactly that.
 *   2. Account: a capture sent by another signed-in member is only a same-order check — never their booking, never their
 *      view of the payer's name or e-mail.
 * Handlers run for real, fully offline (memory Firestore, scripted PayPal).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, type MemoryDb, type Row } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie, resolveAbsentAttempt } from '../../api/_shared/payment-fulfillment-recovery.js';

const effects = vi.hoisted(() => ({
  store: { db: null as MemoryDb | null },
  slotAcquire: vi.fn(async () => ({ ok: true })), slotRelease: vi.fn(async () => ({ ok: true })),
  capacity: vi.fn(async () => ({ ok: true, capacity: 7, priceModifierKrw: 0 })),
  processor: vi.fn(), promo: vi.fn(), refund: vi.fn(), alert: vi.fn(async () => {}), notifyOperator: vi.fn(async () => {}),
}));
vi.mock('firebase-admin/firestore', async () => {
  const { TS } = await import('./helpers/payment-recovery-fixture');
  return { FieldValue: { serverTimestamp: () => TS } };
});
// The bearer token IS the uid here; no Authorization header = not signed in; 'unverifiable' = the sign-in check itself fails.
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => {
  if (token === 'unverifiable') throw new Error('auth backend down');
  return { uid: token, email: `${token}@example.invalid` };
} }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'offline-token', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => effects.store.db }));
vi.mock('../../api/_shared/global-promo.js', () => ({ incrementGlobalPromoUsage: effects.promo, KNOWN_GLOBAL_PROMO_CODES: ['EARLY50', 'COCO10'] }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: effects.refund }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: effects.processor }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: effects.alert }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: effects.notifyOperator }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true, delivery: 'sent' })) }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));

vi.mock('../../api/_shared/slot-capacity.js', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  acquireSlotLock: effects.slotAcquire, releaseSlotLock: effects.slotRelease,
  fetchServerSlotCapacity: effects.capacity,
}));

import createHandler from '../../api/createPaypalOrder.js';
import createCartHandler from '../../api/createCartOrder.js';
import captureHandler from '../../api/capturePaypalOrder.js';
import cartHandler from '../../api/captureCartOrder.js';

const ORDER = 'OFFLINE-APPLIED-1';
const OTHER = 'OFFLINE-APPLIED-2';
const LOCK = `used_paypal_orders/${ORDER}`;
const SNAP = `paypal_order_snapshots/${ORDER}`;
const A = 'member-a';
const B = 'member-b';
const COUPON = `users/${A}/coupons/CA`;
const cap = newCheckoutCapability();
const cookie = checkoutCookie('single', ORDER, cap.secret).split(';')[0];
const bearer = (uid: string) => ({ authorization: `Bearer ${uid}` });
const APPLIED = { kind: 'percent', couponDocId: 'CA' };
const PRODUCT = 'charter_seoul_city';
const orderBody = { productType: PRODUCT, passengers: 2, dateStart: '2027-03-01', dateEnd: '2027-03-01', pickupTime: '09:00', durationDays: 1, language: 'en' };
const captureBody = { orderID: ORDER, product: PRODUCT, paxCount: 2, memo: 'A MEMO', userEmail: 'a@example.invalid', language: 'en' };
const ids = { couponDocId: 'CA', couponUserId: A };
const paid = (id = ORDER, value = '100.00') => ({ method: 'POST' as const, reply: { status: 201, body: completedOrder(id, value) } });
const approved = (id = ORDER) => ({ method: 'GET' as const, reply: { status: 200, body: { id, status: 'APPROVED' } } });

type Handler = (req: unknown, res: unknown) => Promise<unknown>;
async function call(handler: unknown, body: Row, headers: Record<string, string> = {}) {
  const res = fakeRes();
  await (handler as Handler)({ method: 'POST', url: '/api/x', body, headers }, res);
  return res.state;
}
const capture = (body: Row, headers: Record<string, string> = {}) => call(captureHandler, body, headers);

let db: ReturnType<typeof memoryDb>;
let provider: ReturnType<typeof providerFetch>;
const row = (path: string) => db.rows.get(path) as Row;
const posts = () => provider.calls.filter((c) => c.method === 'POST').length;
/** Order row as createPaypalOrder writes it; pass appliedDiscount to make it a new order, leave it out for an old one. */
const seedOrder = (extra: Row = {}, id = ORDER) => db.rows.set(`paypal_order_snapshots/${id}`, {
  productType: PRODUCT, expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350, vehicle: null,
  passengers: 2, dateStart: '2027-03-01', dateEnd: '2027-03-01', slotBooking: null, recoveryDigest: cap.digest, ownerUid: A, ...extra,
});
const contactFree = (body: Row | null) => {
  const text = JSON.stringify(body);
  for (const secret of ['payer@example.invalid', 'Pay Er', 'a@example.invalid', 'Alice', 'booker-a@example.invalid']) expect(text).not.toContain(secret);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T03:00:00Z'));
  vi.stubEnv('FEATURE_DISCOUNT_V2', 'true');
  vi.clearAllMocks();
  db = memoryDb();
  effects.store.db = db.db;
  db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: false });
  provider = providerFetch([]);
  vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
  effects.promo.mockResolvedValue({ ok: true, usedCount: 1, maxUses: 50 });
  effects.refund.mockResolvedValue({ ok: true, final: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('createPaypalOrder stores what it really took off the price', () => {
  const create = async (body: Row, headers: Record<string, string> = {}) => {
    provider.push({ method: 'POST', reply: { status: 201, body: { id: ORDER, status: 'CREATED' } } });
    return call(createHandler, { ...orderBody, ...body }, headers);
  };
  const fullPrice = async () => {
    expect((await create({})).status).toBe(200);
    const { expectedKRW, expectedUSD } = row(SNAP);
    db.rows.delete(SNAP);
    return { krw: expectedKRW as number, usd: Number(expectedUSD) };
  };

  it('no coupon → the field is there and says nothing was applied', async () => {
    expect((await create({}, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toHaveProperty('appliedDiscount', null);
  });
  it('own coupon, signed in → lower price, and the coupon is named in the order', async () => {
    const full = await fullPrice();
    expect((await create(ids, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedKRW: Math.round(full.krw * 0.95), appliedDiscount: APPLIED, ownerUid: A });
  });
  it('fixed-amount coupon → named as fixed', async () => {
    db.rows.set(COUPON, { type: 'fixed', currency: 'KRW', value: 50000, isUsed: false });
    const full = await fullPrice();
    expect((await create(ids, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedKRW: full.krw - 50000, appliedDiscount: { kind: 'fixed', couponDocId: 'CA' } });
  });
  it('order below the coupon minimum, screen shows the full price → full price, nothing applied', async () => {
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: false, minOrderUSD: 99999 });
    const full = await fullPrice();
    expect((await create({ ...ids, expectedUSD: full.usd }, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedKRW: full.krw, appliedDiscount: null });
  });
  const noOwner: [string, Record<string, string>][] = [['not signed in', {}], ['another member', bearer(B)], ['sign-in check down', bearer('unverifiable')]];
  it.each(noOwner)('%s with A\'s coupon, screen shows the full price → full price, nothing applied', async (_name, headers) => {
    const full = await fullPrice();
    expect((await create({ ...ids, expectedUSD: full.usd }, headers)).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedKRW: full.krw, appliedDiscount: null });
  });
  /** The screen shows a discount (it sends a coupon or code only then), the server can take nothing off, and no displayed price came along. */
  const notApplied = async (body: Row, headers: Record<string, string>) => {
    const out = await create({ ...body, tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7 }, headers);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'COUPON_NOT_APPLIED' });
    expect(provider.calls).toHaveLength(0);
    expect(effects.slotAcquire).not.toHaveBeenCalled();
    expect(db.rows.has(SNAP)).toBe(false);
  };
  it.each(noOwner)('%s with A\'s coupon and no displayed price in the request → no order at the full price', async (_name, headers) => {
    await notApplied(ids, headers);
  });
  it.each<[string, Row | null]>([
    ['used on another device', { type: 'percent', value: 5, isUsed: true, usedOrderID: OTHER }],
    ['expired', { type: 'percent', value: 5, isUsed: false, expiresAt: 1 }],
    ['withdrawn', { type: 'percent', value: 5, isUsed: false, isRevoked: true }],
    ['below its minimum', { type: 'percent', value: 5, isUsed: false, minOrderUSD: 99999 }],
    ['gone', null],
  ])('own coupon %s and no displayed price in the request → no order at the full price', async (_name, coupon) => {
    if (coupon) db.rows.set(COUPON, coupon); else db.rows.delete(COUPON);
    await notApplied(ids, bearer(A));
  });
  it('coupon without its member id, or a general code the server does not take off → no order at the full price', async () => {
    await notApplied({ couponDocId: 'CA' }, bearer(A));
    await notApplied({ promoCode: 'COCO10' }, bearer(A));
  });
  it('not signed in while the screen shows the discounted price → refused before any PayPal order, and no seat is held', async () => {
    const full = await fullPrice();
    provider.calls.length = 0;
    await notApplied({ ...ids, expectedUSD: Math.round(Math.round(full.krw * 0.95) / 1350) }, {});
  });
  it('a coupon too small to change the charged dollars → not applied, so it can never be used up', async () => {
    db.rows.set(COUPON, { type: 'fixed', currency: 'KRW', value: 500, isUsed: false });
    const night = { productType: 'tour_seoul_night', passengers: 1, pickupTime: undefined };
    expect((await create(night)).status).toBe(200);
    const fullKrw = row(SNAP).expectedKRW;
    expect((await create({ ...night, ...ids }, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedUSD: '49.00', expectedKRW: fullKrw, appliedDiscount: null });
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: false });
    expect((await create({ ...night, ...ids }, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedUSD: '47.00', appliedDiscount: APPLIED });
  });
  it('switch off: EARLY50 is the discount that was applied', async () => {
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
    const full = await fullPrice();
    expect((await create({ promoCode: 'EARLY50', ...ids }, bearer(A))).status).toBe(200);
    expect(row(SNAP)).toMatchObject({ expectedKRW: Math.round(full.krw * 0.8), appliedDiscount: { kind: 'promo', promoCode: 'EARLY50' } });
  });
});

describe('capturePaypalOrder uses up exactly the discount the order was charged with', () => {
  it('sign-in expired before the capture, no coupon ids sent → the coupon is still used up by this order', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    provider.push(paid());
    expect((await capture(captureBody, { cookie })).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: false });
    expect(row(LOCK).intent).toMatchObject({ coupon: ids });
    expect(row(`bookings/${ORDER}`)).toMatchObject({ couponApplied: true });
  });
  it('coupon not applied at creation → kept, whatever the capture request says', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push(paid());
    expect((await capture({ ...captureBody, ...ids, couponApplied: true }, { cookie, ...bearer(A) })).status).toBe(200);
    expect(row(COUPON)).toEqual({ type: 'percent', value: 5, isUsed: false });
    expect(row(`bookings/${ORDER}`)).toMatchObject({ couponApplied: false });
  });
  it('the request names another coupon → only the order\'s coupon is used up', async () => {
    db.rows.set(`users/${A}/coupons/CB`, { isUsed: false });
    seedOrder({ appliedDiscount: APPLIED });
    provider.push(paid());
    expect((await capture({ ...captureBody, couponDocId: 'CB', couponUserId: A }, { cookie, ...bearer(A) })).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER });
    expect(row(`users/${A}/coupons/CB`)).toEqual({ isUsed: false });
  });
  it('switch turned off after the order was made → the charged coupon is still used up', async () => {
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
    seedOrder({ appliedDiscount: APPLIED });
    provider.push(paid());
    expect((await capture({ ...captureBody, ...ids }, { cookie, ...bearer(A) })).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: false });
    // ... but it does not turn the purchase reward back on.
    expect([...db.rows.values()].find((r) => 'purchaseCouponsEnabled' in r)).toMatchObject({ purchaseCouponsEnabled: false });
  });
  it('a malformed coupon id in the capture request does not block an order that knows its own discount', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push(paid());
    expect((await capture({ ...captureBody, couponDocId: 'x/y', couponUserId: A }, { cookie })).status).toBe(200);
    seedOrder({}, OTHER); // older order: as before
    expect((await capture({ ...captureBody, orderID: OTHER, couponDocId: 'x/y', couponUserId: A }, { cookie })).body).toMatchObject({ code: 'COUPON_INVALID' });
  });
  it('unknown result, then a check without sign-in → one charge, coupon used once', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await capture(captureBody, { cookie })).status).toBe(202);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    expect((await capture({ orderID: ORDER, reconcile: true }, { cookie })).status).toBe(200);
    expect(posts()).toBe(1);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: false });
  });
  it('two orders opened with the same coupon → the second is refused before any charge, signed in or not', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    seedOrder({ appliedDiscount: APPLIED }, OTHER);
    provider.push(paid());
    expect((await capture(captureBody, { cookie })).status).toBe(200);
    provider.push(approved(OTHER));
    const second = await capture({ ...captureBody, orderID: OTHER });
    expect(second.status).toBe(409);
    // No cookie and no sign-in: the screen cannot ask again, so this answer itself has to say "not charged" about this order.
    expect(second.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: OTHER, preCaptureCode: 'COUPON_ALREADY_USED', error: 'Coupon unavailable: COUPON_ALREADY_USED' });
    expect(db.rows.has(`used_paypal_orders/${OTHER}`)).toBe(false);
    expect(posts()).toBe(1);
    expect(row(COUPON)).toMatchObject({ usedOrderID: ORDER });
    expect(db.rows.has(`bookings/${OTHER}`)).toBe(false);
  });
  it('PayPal declines → the coupon is released again', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    provider.push({ method: 'POST', reply: { status: 422, body: { details: [{ issue: 'INSTRUMENT_DECLINED' }] } } });
    const out = await capture(captureBody, { cookie });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(row(COUPON)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false });
  });
  /** A saved attempt of A for this order, coupon reserved. `posted` = the capture request may have reached PayPal. */
  const seedAttempt = (captureState: string) => db.rows.set(LOCK, {
    status: 'pending', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, userEmail: 'a@example.invalid', product: PRODUCT,
    intent: { version: 1, body: { ...captureBody }, uid: A, coupon: ids }, intentProven: true, captureState, claimToken: 'old', claimUntil: 0, stages: {},
  });
  it('crash after the coupon was reserved, coupon revoked since → order closed and the reservation is gone', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    seedAttempt('none');
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true, isRevoked: true });
    provider.push(approved());
    const out = await capture(captureBody, { cookie });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'COUPON_REVOKED' });
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ captureState: 'not_captured' });
    expect(row(COUPON)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false, isRevoked: true });
  });
  it.each<[string, Record<string, string>]>([['signed in', bearer(A)], ['signed out, same browser', { cookie }]])('paid and booked, attempt record lost, coupon withdrawn since, %s → PayPal is asked first: never "not paid", no second charge', async (_who, who) => {
    seedOrder({ appliedDiscount: APPLIED });
    const used = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: false, isRevoked: true };
    db.rows.set(COUPON, { ...used });
    const booked = { orderID: ORDER, status: 'PAID', uid: A, memo: 'AS BOOKED' };
    db.rows.set(`bookings/${ORDER}`, { ...booked });
    // PayPal does not answer: nothing is closed and nothing says "not paid".
    provider.push({ method: 'GET', reply: { status: 500, body: {} } });
    const first = await capture({ ...captureBody, ...ids }, who);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const second = await capture({ ...captureBody, ...ids }, who);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ finalized: true });
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ status: 'captured', finalized: true });
    expect(row(`bookings/${ORDER}`)).toMatchObject(booked);
    expect(row(COUPON)).toEqual(used);
  });
  it('attempt record lost after the coupon was reserved, PayPal says not paid → the coupon goes back together with the closing', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    const out = await capture({ orderID: ORDER, reconcile: true }, { cookie });
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', evidence: 'order_voided' });
    expect(row(COUPON)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false });
  });
  it.each<[string, Row, string]>([['another order holds the coupon', { appliedDiscount: APPLIED }, 'ELSE'], ['an order from before this change', {}, ORDER]])('same, but %s → the coupon is not touched', async (_name, extra, holder) => {
    seedOrder(extra);
    const reserved = { type: 'percent', value: 5, isUsed: true, usedOrderID: holder, pendingCapture: true };
    db.rows.set(COUPON, { ...reserved });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    expect((await capture({ ...ids, orderID: ORDER, reconcile: true }, bearer(A))).body).toMatchObject({ evidence: 'order_voided' });
    expect(row(COUPON)).toEqual(reserved);
  });
  it.each(['true', 'false'])('booked but never marked finished, then refunded and the coupon given back (switch %s) → a check never takes the coupon again', async (flag) => {
    vi.stubEnv('FEATURE_DISCOUNT_V2', flag);
    seedOrder({ appliedDiscount: APPLIED });
    provider.push(paid());
    db.failNextMatching((path, value) => path === LOCK && !!value && value.finalized === true);
    expect((await capture(captureBody, { cookie })).status).toBe(200);
    expect(row(LOCK).finalized).not.toBe(true);
    db.rows.set(LOCK, { ...row(LOCK), claimUntil: 0 });
    db.rows.set(`bookings/${ORDER}`, { ...row(`bookings/${ORDER}`), status: 'REFUNDED' });
    const free = { type: 'percent', value: 5, isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false };
    db.rows.set(COUPON, { ...free });
    await capture({ orderID: ORDER, reconcile: true }, { cookie });
    expect(posts()).toBe(1);
    expect(row(COUPON)).toEqual(free);
  });
  it.each<[string, Row]>([['new order', { appliedDiscount: APPLIED }], ['order from before this change', {}]])('%s booked but never marked finished, refunded, and the returned coupon is now held by the next order → that hold is not touched', async (_name, extra) => {
    seedOrder(extra);
    provider.push(paid());
    db.failNextMatching((path, value) => path === LOCK && !!value && value.finalized === true);
    expect((await capture({ ...captureBody, ...ids }, { cookie, ...bearer(A) })).status).toBe(200);
    db.rows.set(LOCK, { ...row(LOCK), claimUntil: 0 });
    const next = { type: 'percent', value: 5, isUsed: true, usedOrderID: OTHER, pendingCapture: true };
    db.rows.set(COUPON, { ...next });
    await capture({ orderID: ORDER, reconcile: true }, { cookie });
    expect(row(COUPON)).toEqual(next);
  });
  it('unknown result, coupon lost since, PayPal says only approved → no new charge at the discounted price', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    seedAttempt('unknown');
    const others = { type: 'percent', value: 5, isUsed: true, usedOrderID: 'ELSE', pendingCapture: true };
    db.rows.set(COUPON, { ...others });
    provider.push(approved());
    const out = await capture({ orderID: ORDER, reconcile: true }, { cookie });
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(posts()).toBe(0);
    expect(row(COUPON)).toEqual(others);
  });
  it('same, but PayPal already took the money → booked, the other order\'s coupon reservation untouched', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    seedAttempt('unknown');
    const others = { type: 'percent', value: 5, isUsed: true, usedOrderID: 'ELSE', pendingCapture: true };
    db.rows.set(COUPON, { ...others });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    expect((await capture({ orderID: ORDER, reconcile: true }, { cookie })).status).toBe(200);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A });
    expect(row(COUPON)).toEqual(others);
  });
  it('a capture that PayPal declined goes to review → the coupon is not marked as finally used', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00', 'CAP-D', 'DECLINED') } });
    const out = await capture({ ...captureBody, ...ids }, { cookie, ...bearer(A) });
    expect(out.body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(row(COUPON)).toMatchObject({ usedOrderID: ORDER, pendingCapture: true });
  });
  it('a code that did not change the price is not counted and can never refund a full-price payment', async () => {
    seedOrder({ appliedDiscount: null });
    effects.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    provider.push(paid());
    expect((await capture({ ...captureBody, promoCode: 'EARLY50' }, { cookie })).status).toBe(200);
    expect(effects.promo).not.toHaveBeenCalled();
    expect(effects.refund).not.toHaveBeenCalled();
  });
  it('EARLY50 that was applied is counted even when the capture request leaves it out', async () => {
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
    seedOrder({ appliedDiscount: { kind: 'promo', promoCode: 'EARLY50' } });
    provider.push(paid());
    expect((await capture(captureBody, { cookie })).status).toBe(200);
    expect(effects.promo).toHaveBeenCalledWith(expect.objectContaining({ code: 'EARLY50', orderID: ORDER }));
  });
  it('a member id with unusual characters: the reservation of a capture that never reached PayPal is released too', async () => {
    const path = 'users/member:1/coupons/CA';
    seedOrder({ appliedDiscount: APPLIED, ownerUid: 'member:1' });
    db.rows.set(path, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    seedAttempt('none');
    db.rows.set(LOCK, { ...row(LOCK), intentProven: false, intent: { version: 1, body: { ...captureBody }, uid: null, coupon: { couponDocId: 'CA', couponUserId: 'member:1' } } });
    provider.push(approved());
    const out = await capture({ orderID: ORDER, reconcile: true }, bearer('member:1'));
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(row(path)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false });
  });
  it('coupon reservation stored but its answer lost, no sign-in and no cookie → record deleted AND coupon released', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    const commit = db.db.runTransaction;
    let lost = false;
    db.db.runTransaction = (async (cb: never) => {
      const result = await commit(cb);
      if (!lost && row(COUPON).isUsed === true) { lost = true; throw new Error('DEADLINE_EXCEEDED'); }
      return result;
    }) as typeof db.db.runTransaction;
    const out = await capture(captureBody);
    expect(out.status).toBe(503);
    expect(out.body).toMatchObject({ code: 'COUPON_CHECK_UNAVAILABLE' });
    expect(lost).toBe(true);
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(row(COUPON)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false });
  });
  it('from the real order to the real payment: discounted price charged, then exactly that coupon used, sign-in gone in between', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: { id: ORDER, status: 'CREATED' } } });
    expect((await call(createHandler, { ...orderBody, ...ids }, bearer(A))).status).toBe(200);
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
    provider.push(paid(ORDER, row(SNAP).expectedUSD as string));
    expect((await capture(captureBody)).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: false });
    expect(row(`bookings/${ORDER}`)).toMatchObject({ couponApplied: true });
  });
  it('order made before this field: a review still marks the coupon used, a revoked coupon still stays reserved', async () => {
    seedOrder();
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00', 'CAP-D', 'DECLINED') } });
    expect((await capture({ ...captureBody, ...ids }, { cookie, ...bearer(A) })).body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER, pendingCapture: false });
    db.rows.delete(`payment_reviews/${ORDER}`);
    seedAttempt('none');
    const revoked = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true, isRevoked: true };
    db.rows.set(COUPON, { ...revoked });
    expect((await capture({ ...captureBody, ...ids }, { cookie, ...bearer(A) })).body).toMatchObject({ code: 'COUPON_REVOKED' });
    expect(row(COUPON)).toEqual(revoked);
  });
  it('order made before this field → as before: the verified request decides, and no sign-in means no coupon', async () => {
    seedOrder();
    provider.push(paid());
    expect((await capture({ ...captureBody, ...ids }, { cookie })).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: false });
    seedOrder({}, OTHER);
    provider.push(paid(OTHER));
    expect((await capture({ ...captureBody, ...ids, orderID: OTHER, promoCode: 'COCO10' }, bearer(A))).status).toBe(200);
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: OTHER });
    expect(effects.promo).toHaveBeenCalledWith(expect.objectContaining({ code: 'COCO10', orderID: OTHER }));
  });
});

describe('capturePaypalOrder — another signed-in member only checks the order', () => {
  const asB = { ...captureBody, memo: 'B MEMO', userEmail: 'b@example.invalid', bookerEmail: 'b@example.invalid' };
  const asA = { ...captureBody, bookerLastName: 'Kim', bookerFirstName: 'Alice', bookerEmail: 'booker-a@example.invalid' };

  it('without the checkout cookie → the same generic 409 as for a paid order: nothing called or written, and A can still pay', async () => {
    seedOrder({ appliedDiscount: null });
    const out = await capture(asB, bearer(B));
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DUPLICATE_ORDER' }); // never "not captured": A's own request may still be on its way
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    provider.push(paid());
    expect((await capture(asA, bearer(A))).status).toBe(200);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid' });
  });
  it('without the cookie on an order already being paid → generic 409 (never an answer that lets the screen drop it)', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await capture(asA, { cookie, ...bearer(A) })).status).toBe(202);
    const before = JSON.stringify(row(LOCK));
    const out = await capture(asB, bearer(B));
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DUPLICATE_ORDER' });
    expect(JSON.stringify(row(LOCK))).toBe(before);
  });
  it('an old record without saved input is not filled with B\'s input', async () => {
    seedOrder({ appliedDiscount: null });
    const old = { status: 'pending', createdAtMs: Date.now() - 24 * 3600_000, userEmail: 'a@example.invalid' };
    db.rows.set(LOCK, { ...old });
    const out = await capture(asB, { cookie, ...bearer(B) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DUPLICATE_ORDER' });
    expect(row(LOCK)).toEqual(old);
    expect(provider.calls).toHaveLength(0);
  });
  it('with the cookie, nothing captured yet → never charged, order closed, a new order is possible', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    provider.push(approved());
    const out = await capture(asB, { cookie, ...bearer(B) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: ORDER });
    expect(posts()).toBe(0);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(row(COUPON)).toEqual({ type: 'percent', value: 5, isUsed: false });
    expect(JSON.stringify([...db.rows.values()])).not.toContain('b@example.invalid');
  });
  /** What the code before this change could leave behind: A's order, B's input in the attempt record. */
  const seedBsRecord = (captureState: string) => db.rows.set(LOCK, {
    status: 'pending', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, userEmail: 'b@example.invalid', product: PRODUCT,
    intent: { version: 1, body: { ...asB }, uid: B, coupon: null }, intentProven: true, captureState, claimToken: 'old', claimUntil: 0, stages: {},
  });
  it.each([['B', bearer(B)], ['A', bearer(A)], ['nobody', {}]])('an older record holds B\'s input, capture maybe done, %s checks → no booking, no charge, operator alerted, evidence kept', async (_who, who) => {
    seedOrder();
    seedBsRecord('unknown');
    const before = { ...row(LOCK) };
    const out = await capture({ orderID: ORDER, reconcile: true }, { cookie, ...who });
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(row(LOCK)).toEqual({ ...before, claimToken: row(LOCK).claimToken, claimUntil: 0 });
    expect(effects.alert).toHaveBeenCalledWith(expect.objectContaining({ key: `single-other-member-${ORDER}`, severity: 'critical' }));
    expect(JSON.stringify(effects.alert.mock.calls)).not.toContain('example.invalid');
  });
  it('the same record, but nothing was sent to PayPal → a check closes the order, A\'s full request pays as A', async () => {
    seedOrder();
    seedBsRecord('none');
    provider.push(approved());
    expect((await capture({ orderID: ORDER, reconcile: true }, { cookie, ...bearer(B) })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(posts()).toBe(0);
    seedBsRecord('none');
    provider.push(approved(), paid());
    expect((await capture(asA, { cookie, ...bearer(A) })).status).toBe(200);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid', memo: 'A MEMO' });
  });
  it('the same record with B\'s coupon, B\'s member id has unusual characters → the coupon goes back with the record', async () => {
    const path = 'users/member:1/coupons/CB';
    db.rows.set(path, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    seedOrder();
    seedBsRecord('none');
    db.rows.set(LOCK, { ...row(LOCK), intent: { version: 1, body: { ...asB }, uid: 'member:1', coupon: { couponDocId: 'CB', couponUserId: 'member:1' } } });
    provider.push(approved());
    expect((await capture({ orderID: ORDER, reconcile: true }, { cookie, ...bearer('member:1') })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(row(path)).toMatchObject({ isUsed: false, usedOrderID: null, pendingCapture: false });
  });
  it.each<[string, Record<string, string>]>([
    ['sign-in could not be verified', bearer('unverifiable')],
    ['browser could not fetch the sign-in of whoever is logged in now (no header at all)', {}],
  ])('%s → the booking is finished, but no contact data goes back', async (_name, signIn) => {
    seedOrder({ appliedDiscount: null });
    provider.push(paid());
    for (let i = 0; i < 3; i += 1) db.failNext('bookings/');
    expect((await capture(asA, { cookie, ...bearer(A) })).status).toBe(202);
    const out = await capture({ orderID: ORDER, reconcile: true }, { cookie, ...signIn });
    expect(out.status).toBe(200);
    contactFree(out.body);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid' });
  });
  it('A paid but the booking write failed, then B in the same browser → A\'s booking, no contact data for B', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push(paid());
    for (let i = 0; i < 3; i += 1) db.failNext('bookings/');
    expect((await capture(asA, { cookie, ...bearer(A) })).status).toBe(202);
    const out = await capture(asB, { cookie, ...bearer(B) });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER, amount: '100.00' } });
    contactFree(out.body);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid', memo: 'A MEMO' });
    expect(posts()).toBe(1);
    contactFree((await capture(asB, { cookie, ...bearer(B) })).body); // finalized replay
  });
  it('a same-order check by B gets no contact data either', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await capture(asA, { cookie, ...bearer(A) })).status).toBe(202);
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const out = await capture({ orderID: ORDER, reconcile: true }, { cookie, ...bearer(B) });
    expect(out.status).toBe(200);
    contactFree(out.body);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid' });
  });
  it('A\'s record that never reached PayPal → B\'s input never replaces A\'s', async () => {
    seedOrder({ appliedDiscount: null });
    db.rows.set(LOCK, {
      status: 'pending', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, userEmail: 'a@example.invalid', product: PRODUCT,
      intent: { version: 1, body: { ...asA }, uid: A, coupon: null }, intentProven: true, captureState: 'none', claimToken: 'old', claimUntil: 0, stages: {},
    });
    provider.push(approved(), paid());
    const out = await capture(asB, { cookie, ...bearer(B) });
    expect(out.status).toBe(200);
    contactFree(out.body);
    expect(row(`bookings/${ORDER}`)).toMatchObject({ uid: A, userEmail: 'a@example.invalid', memo: 'A MEMO' });
  });
  it('order made without sign-in, paid by member A, booking write failed, then B in the same browser → no contact data for B, A still sees it', async () => {
    for (const [who, id] of [[B, ORDER], [A, OTHER]]) {
      seedOrder({ appliedDiscount: null, ownerUid: null }, id);
      const proof = { cookie: checkoutCookie('single', id, cap.secret).split(';')[0] };
      provider.push(paid(id));
      for (let i = 0; i < 3; i += 1) db.failNext('bookings/');
      expect((await capture({ ...asA, orderID: id }, { ...proof, ...bearer(A) })).status).toBe(202);
      const out = await capture({ orderID: id, reconcile: true }, { ...proof, ...bearer(who) });
      expect(out.status).toBe(200);
      if (who === B) contactFree(out.body);
      else expect(out.body).toMatchObject({ data: { payerEmail: 'payer@example.invalid' } });
    }
  });
  it('unchanged: first capture without any sign-in, the owner\'s own capture, and an order made without sign-in', async () => {
    seedOrder({ appliedDiscount: null });
    provider.push(paid());
    const unsigned = await capture(asA);
    expect(unsigned.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
    contactFree(unsigned.body); // a member's order: the booking is made, the contact data waits for that member's sign-in
    expect(row(`bookings/${ORDER}`)).toMatchObject({ payerEmail: 'payer@example.invalid' });
    seedOrder({ appliedDiscount: null }, OTHER);
    provider.push(paid(OTHER));
    const own = await capture({ ...asA, orderID: OTHER }, bearer(A));
    expect(own.body).toMatchObject({ ok: true, data: { payerEmail: 'payer@example.invalid', payerName: 'Pay Er', bookerEmail: 'booker-a@example.invalid' } });
    expect(row(`bookings/${OTHER}`)).toMatchObject({ uid: A });
    seedOrder({ appliedDiscount: null, ownerUid: null }, 'OFFLINE-APPLIED-3');
    provider.push(paid('OFFLINE-APPLIED-3'));
    expect((await capture({ ...asB, orderID: 'OFFLINE-APPLIED-3' }, bearer(B))).status).toBe(200);
    expect(row('bookings/OFFLINE-APPLIED-3')).toMatchObject({ uid: B });
  });
});

describe('captureCartOrder — the same account rule', () => {
  const cartCookie = checkoutCookie('cart', ORDER, cap.secret).split(';')[0];
  const cart = (body: Row, headers: Record<string, string>) => call(cartHandler, { orderID: ORDER, ...body }, headers);
  beforeEach(() => {
    vi.stubEnv('FEATURE_CART', 'true');
    db.rows.set(`cart_orders/${ORDER}`, {
      orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'airport_seoul_central', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2027-03-01', passengers: 2 } }],
    });
  });

  it('another member without the cookie → generic 409, nothing called or written', async () => {
    const out = await cart({ userEmail: 'b@example.invalid' }, bearer(B));
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DUPLICATE_ORDER' });
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(LOCK)).toBe(false);
  });
  it('another member with the cookie, nothing captured → never charged, order closed', async () => {
    provider.push(approved());
    const out = await cart({ userEmail: 'b@example.invalid' }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', flow: 'cart' });
    expect(posts()).toBe(0);
  });
  it('an older record holds B\'s input, capture maybe done → no booking, no charge, operator alerted', async () => {
    db.rows.set(LOCK, {
      status: 'pending', flow: 'cart', environment: 'live', requestKey: `${ORDER}-cart-cap`, userEmail: 'b@example.invalid', product: 'cart',
      intent: { version: 1, body: { userEmail: 'b@example.invalid', lineCount: 1 }, uid: B }, intentProven: true, captureState: 'unknown', claimToken: 'old', claimUntil: 0, stages: {},
    });
    const out = await cart({ reconcile: true }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(202);
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(`carts/${ORDER}`)).toBe(false);
    expect(effects.alert).toHaveBeenCalledWith(expect.objectContaining({ key: `cart-other-member-${ORDER}` }));
  });
  it.each<[string, Record<string, string>]>([['not verifiable', bearer('unverifiable')], ['not sent', {}]])('sign-in %s → no contact data in the answer', async (_name, signIn) => {
    provider.push(paid());
    const out = await cart({ userEmail: 'a@example.invalid' }, { cookie: cartCookie, ...signIn });
    expect(out.body).toMatchObject({ ok: true });
    contactFree(out.body);
  });
  it('A paid but the write failed, then B → booked with A\'s e-mail, no contact data for B', async () => {
    provider.push(paid());
    for (let i = 0; i < 3; i += 1) db.failNext('carts/');
    expect((await cart({ userEmail: 'a@example.invalid' }, { cookie: cartCookie, ...bearer(A) })).status).toBe(202);
    const out = await cart({ userEmail: 'b@example.invalid' }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(200);
    contactFree(out.body);
    expect(row(`carts/${ORDER}`)).toMatchObject({ userEmail: 'a@example.invalid' });
    expect(posts()).toBe(1);
  });
  it('order made without sign-in, paid by member A, write failed, then B → no contact data for B', async () => {
    db.rows.set(`cart_orders/${ORDER}`, { ...row(`cart_orders/${ORDER}`), ownerUid: null });
    provider.push(paid());
    for (let i = 0; i < 3; i += 1) db.failNext('carts/');
    expect((await cart({ userEmail: 'a@example.invalid' }, { cookie: cartCookie, ...bearer(A) })).status).toBe(202);
    const out = await cart({ reconcile: true }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(200);
    contactFree(out.body);
  });
  it('A paid a different amount, B checks → the operator\'s review record names A, not B', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await cart({ userEmail: 'a@example.invalid' }, { cookie: cartCookie, ...bearer(A) })).status).toBe(202);
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '90.00') } });
    const out = await cart({ userEmail: 'b@example.invalid' }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    contactFree(out.body);
    expect(JSON.stringify(row(`payment_reviews/${ORDER}`))).toContain('a@example.invalid');
    expect(JSON.stringify([...db.rows.values()])).not.toContain('b@example.invalid');
  });
  it('unchanged: the owner and a guest without sign-in pay as before', async () => {
    const order = row(`cart_orders/${ORDER}`);
    for (const headers of [{}, bearer(A)]) {
      db.rows.delete(LOCK);
      db.rows.set(`cart_orders/${ORDER}`, { ...order });
      provider.push(paid());
      const out = await cart({ userEmail: 'a@example.invalid' }, headers as Record<string, string>);
      expect(out.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
      if ('authorization' in headers) expect(out.body).toMatchObject({ data: { payerEmail: 'payer@example.invalid' } });
    }
  });
});

describe('an order that was paid stays paid, an order that was not is closed in one write', () => {
  const DAY = 'tour_availability/T1/dates/2027-03-01';
  const slotBooking = { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7, passengers: 2 };

  it.each(['single', 'cart'].flatMap((flow) => ['CREATED', 'VOIDED', 'APPROVED'].map((status) => [flow, status])))('%s: payment under review, PayPal now answers %s → coupon and record stay, no new charge', async (flow, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...slotBooking, dateStart: '2027-03-01' } }] });
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    const record = { status: 'captured', captureState: 'captured', reviewQuarantined: true, captureID: 'CAP-1', flow, environment: 'live', intentProven: true, claimUntil: 0, stages: {},
      intent: { version: 1, body: { ...captureBody }, uid: A, coupon: { couponDocId: 'CA', couponUserId: A } } };
    db.rows.set(LOCK, record);
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status } } });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, { orderID: ORDER, reconcile: true }, bearer(A));
    expect(out.status).toBe(202);
    expect(out.body).not.toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ status: 'captured', reviewQuarantined: true, captureID: 'CAP-1' });
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER });
  });
  /** The review document was saved, but the request stopped before the order's own record got its mark. */
  it.each(['single', 'cart'].flatMap((flow) => ['VOIDED', 'APPROVED'].map((status) => [flow, status])))('%s: review saved but not marked on the record, PayPal now answers %s → still under review', async (flow, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...slotBooking, dateStart: '2027-03-01' } }] });
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true });
    db.rows.set(`payment_reviews/${ORDER}`, { orderID: ORDER, flow, resolvedAt: null });
    db.rows.set(LOCK, { status: 'pending', captureState: 'posted', flow, environment: 'live', intentProven: true, claimUntil: 0, stages: {},
      intent: { version: 1, body: { ...captureBody }, uid: A, coupon: { couponDocId: 'CA', couponUserId: A } } });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status } } });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, { orderID: ORDER, reconcile: true }, bearer(A));
    expect(out.status).toBe(202);
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ status: 'pending', reviewQuarantined: true });
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER });
  });
  it.each(['single', 'cart'].flatMap((flow) => ['check', 'payment'].flatMap((kind) => ['VOIDED', 'APPROVED', 'COMPLETED'].map((status) => [flow, kind, status]))))('%s %s: review saved, attempt record lost, PayPal answers %s → no charge, nothing closed, coupon untouched', async (flow, kind, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...slotBooking, dateStart: '2027-03-01' } }] });
    const free = { type: 'percent', value: 5, isUsed: false, usedOrderID: null, pendingCapture: false };
    db.rows.set(COUPON, { ...free });
    db.rows.set(`payment_reviews/${ORDER}`, { orderID: ORDER, flow, resolvedAt: null });
    provider.push({ method: 'GET', reply: { status: 200, body: status === 'COMPLETED' ? completedOrder(ORDER, '100.00') : { id: ORDER, status } } });
    const body = kind === 'check' ? { orderID: ORDER, reconcile: true } : { ...captureBody, ...(flow === 'single' ? ids : {}) }; // the cart takes no coupon
    const handler = flow === 'single' ? captureHandler : cartHandler;
    const out = await call(handler, body, bearer(A));
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING' });
    // Without proof of the same order the answer says nothing and PayPal is not asked.
    const stranger = await call(handler, { ...captureBody }, {});
    expect(stranger.body).toMatchObject({ code: 'DUPLICATE_ORDER' });
    expect(posts()).toBe(0);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(row(COUPON)).toEqual(free);
  });
  /** Closing an order and giving its coupon back are one write: both or nothing. */
  it.each(['single', 'cart'].flatMap((flow) => ['record lost', 'record there'].flatMap((record) => ['works', 'fails'].map((write) => [flow, record, write]))))('%s, %s: closing as unpaid %s → order and coupon change together', async (flow, record, write) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2027-03-01', passengers: 2 } }] });
    const coupon = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true };
    db.rows.set(COUPON, { ...coupon });
    if (record === 'record there') db.rows.set(LOCK, { status: 'pending', captureState: 'unknown', flow, environment: 'live', intentProven: true, claimUntil: 0, stages: {},
      intent: { version: 1, body: { ...captureBody }, uid: A, coupon: flow === 'single' ? { couponDocId: 'CA', couponUserId: A } : null } });
    // single: the coupon write fails; cart (takes no coupon): the closing write itself
    if (write === 'fails') db.failNextMatching((path, value) => (flow === 'single' ? path === COUPON && value?.isUsed === false : path === LOCK && value?.captureState === 'not_captured'));
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, { orderID: ORDER, reconcile: true }, bearer(A));
    expect(out.status).toBe(write === 'works' ? 409 : 202);
    expect(out.body).toMatchObject({ code: write === 'works' ? 'PAYMENT_NOT_CAPTURED' : 'PAYMENT_RECOVERY_PENDING' });
    expect(db.rows.has(LOCK) && row(LOCK).captureState === 'not_captured').toBe(write === 'works');
    expect(row(COUPON)).toMatchObject(write === 'works' && flow === 'single' ? { isUsed: false, usedOrderID: null } : coupon);
    expect(posts()).toBe(0);
  });
  /** The booking (cart: the order) was stored together with its capture number, then the attempt record was lost. */
  const bookedThenLost = (flow: string, booking: Row = {}) => {
    vi.stubEnv('FEATURE_CART', 'true');
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_bookings: { S1: 2 }, slot_confirmed: { S1: { [ORDER]: { count: 2 } } } });
    if (flow === 'single') {
      seedOrder({ appliedDiscount: APPLIED, slotBooking });
      db.rows.set(`bookings/${ORDER}`, { orderID: ORDER, captureID: 'CAP-1', status: 'CONFIRMED', uid: A, ...booking });
    } else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'captured', captureID: 'CAP-1', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...slotBooking, dateStart: '2027-03-01' } }] });
  };
  it.each(['single', 'cart'].flatMap((flow) => ['check', 'payment'].flatMap((kind) => ['VOIDED', 'APPROVED', 'COMPLETED'].map((status) => [flow, kind, status]))))('%s %s: booked, attempt record lost, PayPal answers %s → seats, coupon and booking untouched, operator told, no charge', async (flow, kind, status) => {
    bookedThenLost(flow);
    const used = { type: 'percent', value: 5, isUsed: true, isRevoked: true, usedOrderID: ORDER, pendingCapture: false };
    db.rows.set(COUPON, { ...used });
    const before = structuredClone(row(DAY));
    provider.push({ method: 'GET', reply: { status: 200, body: status === 'COMPLETED' ? completedOrder(ORDER, '100.00') : { id: ORDER, status } } });
    const body = kind === 'check' ? { orderID: ORDER, reconcile: true } : { ...captureBody, ...(flow === 'single' ? ids : {}) };
    const out = await call(flow === 'single' ? captureHandler : cartHandler, body, bearer(A));
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED' });
    expect(posts()).toBe(0);
    expect(row(DAY)).toEqual(before);
    expect(row(COUPON)).toEqual(used);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(effects.alert).toHaveBeenCalledWith(expect.objectContaining({ key: `${flow}-absent-captured-${ORDER}`, severity: 'critical' }));
  });
  it('booked, refunded and the coupon given back, attempt record lost → a full payment request never takes the coupon again', async () => {
    bookedThenLost('single', { status: 'REFUNDED' });
    const free = { type: 'percent', value: 5, isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false };
    db.rows.set(COUPON, { ...free });
    provider.push({ method: 'GET', throwName: 'TimeoutError' });
    expect((await capture({ ...captureBody, ...ids }, bearer(A))).status).toBe(202);
    expect(row(COUPON)).toEqual(free);
    expect(posts()).toBe(0);
  });
  it.each(['single', 'cart'])('%s: booked, attempt record lost, a request without any proof → nothing asked, nothing written', async (flow) => {
    bookedThenLost(flow);
    const used = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: false };
    db.rows.set(COUPON, { ...used });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, { ...captureBody }, {});
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'DUPLICATE_ORDER' });
    expect(provider.calls).toHaveLength(0);
    expect(row(COUPON)).toEqual(used);
    expect(db.rows.has(LOCK)).toBe(false);
  });
  it('coupon already spent by this paid order, booking and record missing → never free again, never "in flight" again', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    const used = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: false };
    db.rows.set(COUPON, { ...used });
    // The coupon cannot be read once; the request carries no proof, so its record is deleted.
    const run = db.db.runTransaction;
    let down = true;
    db.db.runTransaction = (cb) => run((tx) => cb({ ...tx, get: async (ref) => {
      if (down && ref.path === COUPON) { down = false; throw new Error('UNAVAILABLE'); }
      return tx.get(ref);
    } }));
    expect((await capture({ ...captureBody })).status).toBe(503);
    expect(down).toBe(false);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(row(COUPON)).toEqual(used);
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await capture({ ...captureBody, ...ids }, bearer(A))).status).toBe(202);
    expect(row(COUPON)).toEqual(used);
  });
  it.each<[string, Row]>([['a new order', { appliedDiscount: APPLIED }], ['an order from before this change', {}]])('%s under review whose coupon the operator gave back → a check never takes it again', async (_name, extra) => {
    seedOrder(extra);
    const free = { type: 'percent', value: 5, isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false };
    db.rows.set(COUPON, { ...free });
    db.rows.set(LOCK, { status: 'captured', captureState: 'captured', reviewQuarantined: true, captureID: 'CAP-1', flow: 'single', environment: 'live', intentProven: true, claimUntil: 0, stages: {},
      intent: { version: 1, body: { ...captureBody }, uid: A, coupon: { couponDocId: 'CA', couponUserId: A } } });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    expect((await capture({ orderID: ORDER, reconcile: true }, bearer(A))).status).toBe(202);
    expect(row(COUPON)).toEqual(free);
    expect(posts()).toBe(0);
  });
  const pay = (flow: string, body: Row) => call(flow === 'single' ? captureHandler : cartHandler, body, bearer(A));
  const seedFlow = (flow: string) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: null });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      lines: [{ lineId: 'L0', productType: 'airport_seoul_central', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2027-03-01', passengers: 2 } }] });
  };
  const notPaid = { method: 'GET' as const, reply: { status: 200, body: { id: ORDER, status: 'CREATED' } } };
  it.each(['single', 'cart'])('%s: stopped before anything was sent, then PayPal does not answer the checks → never "maybe paid", the first answer closes the order', async (flow) => {
    seedFlow(flow);
    db.rows.set(LOCK, { status: 'pending', captureState: 'none', flow, environment: 'live', intentProven: true, claimUntil: 0, stages: {}, intent: { version: 1, body: { ...captureBody }, uid: A, coupon: null } });
    for (let i = 0; i < 2; i += 1) {
      provider.push({ method: 'GET', reply: { status: 503, body: { name: 'SERVICE_UNAVAILABLE' } } });
      expect((await pay(flow, { orderID: ORDER, reconcile: true })).status).toBe(202);
      expect(row(LOCK)).toMatchObject({ captureState: 'none' });
    }
    provider.push(notPaid);
    const out = await pay(flow, { orderID: ORDER, reconcile: true });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
    expect(posts()).toBe(0);
  });
  it.each(['single', 'cart'])('%s: the note "about to charge" was stored but its answer got lost, nothing sent → never "maybe paid", the next check closes the order', async (flow) => {
    seedFlow(flow);
    const run = db.db.runTransaction;
    let lost = false;
    db.db.runTransaction = (async (cb: never) => {
      const out = await run(cb);
      if (!lost && db.rows.get(LOCK)?.captureState === 'posted') { lost = true; throw new Error('answer lost'); }
      return out;
    }) as typeof run;
    expect((await pay(flow, captureBody)).status).toBe(202);
    expect(lost).toBe(true);
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ captureState: 'none' });
    provider.push(notPaid);
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
  });
  it('a closed order names its coupon reason again on every later check, also when another request closed it meanwhile', async () => {
    seedOrder({ appliedDiscount: APPLIED });
    db.rows.set(COUPON, { type: 'percent', value: 5, isUsed: false, isRevoked: true });
    provider.push(approved());
    expect((await capture(captureBody, { cookie })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'COUPON_REVOKED' });
    expect((await capture({ orderID: ORDER, reconcile: true }, { cookie })).body).toMatchObject({ evidence: 'order_voided', preCaptureCode: 'COUPON_REVOKED' });
    const closed = row(LOCK);
    db.rows.delete(LOCK);
    const out = await resolveAbsentAttempt({ db: db.db, orderID: ORDER, flow: 'single', environment: 'live', proven: true, lookupOrder: async () => {
      db.rows.set(LOCK, closed);
      return { state: 'approved' };
    } } as never);
    expect(out.body).toMatchObject({ evidence: 'order_voided', preCaptureCode: 'COUPON_REVOKED' });
  });
});

/**
 * The booking is stored, but the request stopped before the order was finished: the guest reads "payment received, still checking"
 * or nothing at all. A refresh on the other screen (single / cart) does not know that order — only the server can say "look at
 * that one first".
 */
describe('paid and booked but not finished → no second payment on either screen', () => {
  const cookieOf = (flow: 'single' | 'cart') => ({ cookie: checkoutCookie(flow, ORDER, cap.secret).split(';')[0] });
  const newOrder = (screen: string, headers: Record<string, string>) => (screen === 'single'
    ? call(createHandler, { ...orderBody }, headers)
    : call(createCartHandler, { items: [{ productType: PRODUCT, booking: { ...orderBody } }], userEmail: 'a@example.invalid' }, headers));
  it.each([['single', 'cart'], ['single', 'single'], ['cart', 'single'], ['cart', 'cart']] as const)('paid on the %s screen, pays again on the %s screen → sent back to the first order; its check finishes it, then a new order is possible', async (flow, screen) => {
    vi.stubEnv('FEATURE_CART', 'true');
    if (flow === 'single') seedOrder({ appliedDiscount: null, ownerUid: null });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: null,
      lines: [{ lineId: 'L0', productType: 'airport_seoul_central', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2027-03-01', passengers: 2 } }] });
    const handler = flow === 'single' ? captureHandler : cartHandler;
    provider.push(paid());
    db.failNextMatching((path, value) => path.startsWith('pending_processor_retries/') && value?.heldReason === null); // the follow-up cannot be started
    const first = await call(handler, captureBody, cookieOf(flow));
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED' });
    expect(row(LOCK)).toMatchObject({ bookingDurable: true });

    const again = await newOrder(screen, cookieOf(flow));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: ORDER, flow, paymentStatus: 'CAPTURED' });
    expect(provider.calls).toHaveLength(1); // the one charge, no second PayPal order

    expect((await call(handler, { orderID: ORDER, reconcile: true }, cookieOf(flow))).status).toBe(200);
    provider.push({ method: 'POST', reply: { status: 201, body: { id: OTHER, status: 'CREATED' } } });
    expect((await newOrder(screen, cookieOf(flow))).status).toBe(200);
  });
});
