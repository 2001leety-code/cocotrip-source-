/**
 * 2026-12-20 — between order creation and payment confirmation, the ORDER decides, not the capture request.
 *   1. Coupon: createPaypalOrder stores what it really took off (`appliedDiscount`); capture and retries use up exactly that.
 *   2. Account: a capture sent by another signed-in member is only a same-order check — never their booking, never their
 *      view of the payer's name or e-mail.
 * Handlers run for real, fully offline (memory Firestore, scripted PayPal).
 */
import { randomUUID } from 'node:crypto';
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
  it('not signed in while the screen shows the discounted price → refused before any PayPal order', async () => {
    const full = await fullPrice();
    provider.calls.length = 0;
    const out = await create({ ...ids, expectedUSD: Math.round(Math.round(full.krw * 0.95) / 1350) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'AMOUNT_MISMATCH' });
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(SNAP)).toBe(false);
  });
  it('amount refused after the seats were held → exactly those seats are released', async () => {
    const out = await create({ tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7, expectedUSD: 1 });
    expect(out.status).toBe(409);
    expect(effects.slotAcquire).toHaveBeenCalledTimes(1);
    const held = (effects.slotAcquire.mock.calls as unknown as Row[][])[0][0];
    expect(effects.slotRelease).toHaveBeenCalledWith(expect.objectContaining({ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: held.orderId }));
  });
  it('two orders for the same session in the same instant hold their seats under different ids', async () => {
    const slot = { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7 };
    expect((await create(slot)).status).toBe(200);
    expect(row(SNAP).slotLocks).toEqual([{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: (effects.slotAcquire.mock.calls as unknown as Row[][])[0][0].orderId }]);
    expect((await create(slot)).status).toBe(200);
    const [first, second] = (effects.slotAcquire.mock.calls as unknown as Row[][]).map((c) => c[0].orderId);
    expect(first).not.toBe(second);
    expect(effects.slotRelease).not.toHaveBeenCalled();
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
  it('with the cookie, nothing captured yet → never charged, order closed, its seats free, a new order is possible', async () => {
    const held = { tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-x-S1' };
    seedOrder({ appliedDiscount: APPLIED, slotLocks: [held], slotBooking: { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7, passengers: 2 } });
    provider.push(approved());
    const out = await capture(asB, { cookie, ...bearer(B) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', orderID: ORDER });
    expect(posts()).toBe(0);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(row(COUPON)).toEqual({ type: 'percent', value: 5, isUsed: false });
    expect(JSON.stringify([...db.rows.values()])).not.toContain('b@example.invalid');
    expect(effects.slotRelease).toHaveBeenCalledTimes(1);
    expect(effects.slotRelease).toHaveBeenCalledWith(expect.objectContaining({ ...held, tx: expect.anything() }));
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
  it('another member with the cookie, nothing captured → never charged, order closed, its seats free', async () => {
    const held = { tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'CART-PRELOCK-x-0-S1' };
    const booked = { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7, passengers: 2 };
    const cartRow = row(`cart_orders/${ORDER}`);
    db.rows.set(`cart_orders/${ORDER}`, { ...cartRow, slotLocks: [{ ...held, lineId: 'L0' }], lines: (cartRow.lines as Row[]).map((l) => ({ ...l, lineId: 'L0', booking: { ...(l.booking as Row), ...booked } })) });
    provider.push(approved());
    const out = await cart({ userEmail: 'b@example.invalid' }, { cookie: cartCookie, ...bearer(B) });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', flow: 'cart' });
    expect(posts()).toBe(0);
    expect(effects.slotRelease).toHaveBeenCalledWith(expect.objectContaining(held));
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

describe('a paid order turns its OWN held seats into confirmed seats, never another guest\'s', () => {
  const DAY = 'tour_availability/T1/dates/2027-03-01';
  const soon = () => new Date(Date.now() + 5 * 60_000).toISOString();
  const past = () => new Date(Date.now() - 1000).toISOString();
  const held = (pending: Row) => db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: { S1: pending } });
  const active = () => Object.entries((row(DAY).slot_pending as Record<string, Row>).S1 as Record<string, Row>).filter(([, e]) => Number(e.count) > 0).map(([id, e]) => [id, e.count]);
  const confirmed = () => (row(DAY).slot_bookings as Row).S1;
  const slotBooking = { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 7, passengers: 2 };

  it('single: older seats of another guest stay held, the refund ledger keeps the PayPal order id', async () => {
    held({ 'PRELOCK-b': { count: 1, expiresAt: past() }, 'PRELOCK-c': { count: 2, expiresAt: new Date(Date.now() + 60_000).toISOString() }, 'PRELOCK-00000000-a': { count: 2, expiresAt: soon() } });
    seedOrder({ appliedDiscount: null, slotBooking, slotLocks: [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a' }] });
    provider.push(paid());
    expect((await capture(captureBody, { cookie })).status).toBe(200);
    expect(confirmed()).toBe(2);
    expect(active()).toEqual([['PRELOCK-c', 2]]);
    expect((row(DAY).slot_confirmed as Record<string, Row>).S1).toHaveProperty(ORDER);
  });
  it('cart: each line uses its own seats, the refund ledger holds both lines', async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    held({ 'PRELOCK-c': { count: 2, expiresAt: new Date(Date.now() + 60_000).toISOString() }, 'CART-PRELOCK-00000000-a': { count: 2, expiresAt: soon() }, 'CART-PRELOCK-00000000-b': { count: 2, expiresAt: soon() } });
    db.rows.set(`cart_orders/${ORDER}`, {
      orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A,
      slotLocks: ['a', 'b'].map((x, i) => ({ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: `CART-PRELOCK-00000000-${x}`, lineId: `L${i}` })),
      lines: ['L0', 'L1'].map((lineId) => ({ lineId, productType: 'tour_seoul_night', amountKRW: 67500, amountUSD: '50.00', booking: { ...slotBooking, dateStart: '2027-03-01' } })),
    });
    provider.push(paid());
    expect((await call(cartHandler, { orderID: ORDER, userEmail: 'a@example.invalid' }, bearer(A))).status).toBe(200);
    expect(confirmed()).toBe(4);
    expect(active()).toEqual([['PRELOCK-c', 2]]);
    expect(((row(DAY).slot_confirmed as Record<string, Record<string, Row>>).S1)[ORDER]).toMatchObject({ count: 4 });
  });
  it.each(['single', 'cart'].flatMap((flow) => ['CREATED', 'VOIDED', 'APPROVED'].map((status) => [flow, status])))('%s: payment under review, PayPal now answers %s → seats, coupon and record stay, no new charge', async (flow, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    const slotLocks = [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', lineId: 'L0' }];
    held({ 'PRELOCK-00000000-a': { count: 2, expiresAt: soon() } });
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking, slotLocks });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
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
    expect(effects.slotRelease).not.toHaveBeenCalled();
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER });
  });
  /** The review document was saved, but the request stopped before the order's own record got its mark. */
  it.each(['single', 'cart'].flatMap((flow) => ['VOIDED', 'APPROVED'].map((status) => [flow, status])))('%s: review saved but not marked on the record, PayPal now answers %s → still under review', async (flow, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    const slotLocks = [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', lineId: 'L0' }];
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking, slotLocks });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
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
    expect(effects.slotRelease).not.toHaveBeenCalled();
    expect(row(COUPON)).toMatchObject({ isUsed: true, usedOrderID: ORDER });
  });
  it.each(['single', 'cart'].flatMap((flow) => ['check', 'payment'].flatMap((kind) => ['VOIDED', 'APPROVED', 'COMPLETED'].map((status) => [flow, kind, status]))))('%s %s: review saved, attempt record lost, PayPal answers %s → no charge, nothing closed, seats and coupon untouched', async (flow, kind, status) => {
    vi.stubEnv('FEATURE_CART', 'true');
    const slotLocks = [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', lineId: 'L0' }];
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking, slotLocks });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'payment_review', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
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
    expect(effects.slotRelease).not.toHaveBeenCalled();
    expect(row(COUPON)).toEqual(free);
  });
  /** Closing an order, giving its coupon back and freeing its seats are one write: all of it or nothing, nothing in between. */
  it.each(['single', 'cart'].flatMap((flow) => ['record lost', 'record there'].flatMap((record) => ['works', 'fails'].map((write) => [flow, record, write]))))('%s, %s: closing as unpaid %s → order, coupon and seats change together', async (flow, record, write) => {
    vi.stubEnv('FEATURE_CART', 'true');
    const slotLocks = [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', lineId: 'L0' }];
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking, slotLocks });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...slotBooking, dateStart: '2027-03-01' } }] });
    const coupon = { type: 'percent', value: 5, isUsed: true, usedOrderID: ORDER, pendingCapture: true };
    db.rows.set(COUPON, { ...coupon });
    if (record === 'record there') db.rows.set(LOCK, { status: 'pending', captureState: 'unknown', flow, environment: 'live', intentProven: true, claimUntil: 0, stages: {},
      intent: { version: 1, body: { ...captureBody }, uid: A, coupon: flow === 'single' ? { couponDocId: 'CA', couponUserId: A } : null } });
    let closedBeforeSeats = null as boolean | null;
    effects.slotRelease.mockImplementationOnce(async () => {
      closedBeforeSeats = db.rows.has(LOCK) && row(LOCK).captureState === 'not_captured';
      if (write === 'fails') throw new Error('UNAVAILABLE');
      return { ok: true };
    });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, { orderID: ORDER, reconcile: true }, bearer(A));
    expect(closedBeforeSeats).toBe(false);
    expect(out.status).toBe(write === 'works' ? 409 : 202);
    expect(out.body).toMatchObject({ code: write === 'works' ? 'PAYMENT_NOT_CAPTURED' : 'PAYMENT_RECOVERY_PENDING' });
    expect(db.rows.has(LOCK) && row(LOCK).captureState === 'not_captured').toBe(write === 'works');
    expect(row(COUPON)).toMatchObject(write === 'works' && flow === 'single' ? { isUsed: false, usedOrderID: null } : coupon);
    expect(posts()).toBe(0);
  });
  /** The booking (cart: the order) was stored together with its capture number, then the attempt record was lost. */
  const bookedThenLost = (flow: string, booking: Row = {}) => {
    vi.stubEnv('FEATURE_CART', 'true');
    const slotLocks = [{ tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', lineId: 'L0' }];
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_bookings: { S1: 2 }, slot_confirmed: { S1: { [ORDER]: { count: 2 } } } });
    if (flow === 'single') {
      seedOrder({ appliedDiscount: APPLIED, slotBooking, slotLocks });
      db.rows.set(`bookings/${ORDER}`, { orderID: ORDER, captureID: 'CAP-1', status: 'CONFIRMED', uid: A, ...booking });
    } else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'captured', captureID: 'CAP-1', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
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
    expect(effects.slotRelease).not.toHaveBeenCalled();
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
  it('a hold given back inside the caller\'s transaction is written with that transaction', async () => {
    const { releaseSlotLock } = await vi.importActual<Record<'releaseSlotLock', (args: Row) => Promise<unknown>>>('../../api/_shared/slot-capacity.js');
    held({ 'PRELOCK-00000000-a': { count: 2, expiresAt: soon() }, 'PRELOCK-b': { count: 1, expiresAt: soon() } });
    await db.db.runTransaction(async (tx) => {
      await releaseSlotLock({ adminDb: db.db, tourId: 'T1', date: '2027-03-01', slotId: 'S1', orderId: 'PRELOCK-00000000-a', tx });
      expect(active()).toHaveLength(2);
    });
    expect(active()).toEqual([['PRELOCK-b', 1]]);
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
  it('an order from before this change uses up old-style holds only, never the seats of a new order', async () => {
    const { confirmSlotLock, acquireSlotLock, releaseSlotLock } = await vi.importActual<Record<'confirmSlotLock' | 'acquireSlotLock' | 'releaseSlotLock', (args: Row) => Promise<unknown>>>('../../api/_shared/slot-capacity.js');
    const base = { adminDb: db.db, tourId: 'T1', date: '2027-03-01', slotId: 'S1', capacity: 2 };
    const OLD = 'PRELOCK-1766286000000-S1';
    const [b, c, d] = [`PRELOCK-${randomUUID()}-S1`, `CART-PRELOCK-${randomUUID()}-0-S1`, `PRELOCK-${randomUUID()}-S1`];
    held({ [OLD]: { count: 1, expiresAt: past() } });
    await acquireSlotLock({ ...base, pax: 1, orderId: b });
    await acquireSlotLock({ ...base, pax: 1, orderId: c });
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-X' });
    await releaseSlotLock({ ...base, orderId: c });
    expect(active()).toEqual([[b, 1]]);
    await expect(acquireSlotLock({ ...base, pax: 1, orderId: d })).rejects.toMatchObject({ code: 'SLOT_FULL' });
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-B', lockId: b });
    expect(confirmed()).toBe(2);
    // Unchanged: its own old-style hold, still running, does turn into the confirmed seat.
    held({ [OLD]: { count: 1, expiresAt: soon() }, [b]: { count: 1, expiresAt: past() }, [c]: { count: 1, expiresAt: soon() } });
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-Y' });
    expect(active()).toEqual([[c, 1]]);
    expect(confirmed()).toBe(1);
  });
  it('own hold expired before a late booking repair → nobody else loses seats, and the session is not shown emptier than it is', async () => {
    const { confirmSlotLock, acquireSlotLock, releaseSlotLock } = await vi.importActual<Record<'confirmSlotLock' | 'acquireSlotLock' | 'releaseSlotLock', (args: Row) => Promise<unknown>>>('../../api/_shared/slot-capacity.js');
    const base = { adminDb: db.db, tourId: 'T1', date: '2027-03-01', slotId: 'S1', capacity: 3 };
    held({ 'PRELOCK-00000000-a': { count: 1, expiresAt: past() } });
    await acquireSlotLock({ ...base, pax: 1, orderId: 'PRELOCK-b' });
    await acquireSlotLock({ ...base, pax: 1, orderId: 'PRELOCK-c' });
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-A', lockId: 'PRELOCK-00000000-a' });
    await releaseSlotLock({ ...base, orderId: 'PRELOCK-c' });
    await expect(acquireSlotLock({ ...base, pax: 2, orderId: 'PRELOCK-d' })).rejects.toMatchObject({ code: 'SLOT_FULL' });
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-B', lockId: 'PRELOCK-b' });
    expect(confirmed()).toBe(2);
    // The seats really are gone → a paid late order still ends in the operator's alert, as before.
    await confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-E', lockId: 'PRELOCK-e' });
    await expect(confirmSlotLock({ ...base, pax: 1, orderId: 'ORDER-F', lockId: 'PRELOCK-f' })).rejects.toMatchObject({ code: 'SLOT_FULL_AT_CAPTURE' });
  });
});

/** The seats are the real functions here: what a guest who pays gets is read back from the stored session. */
describe('a seat for every charge, and a charge only with a seat', () => {
  type SeatFn = (args: Row) => Promise<unknown>;
  const DAY = 'tour_availability/T1/dates/2027-03-01';
  const seat = { tourId: 'T1', date: '2027-03-01', slotId: 'S1' };
  const MINE = 'PRELOCK-00000000-mine';
  const THEIRS = 'PRELOCK-00000000-theirs';
  const oneSeat = { tourId: 'T1', tourSlotId: 'S1', bookingDate: '2027-03-01', slotCapacity: 1, passengers: 1 };
  const session = () => row(DAY) as { slot_bookings?: Record<string, number>; slot_pending: Record<string, Record<string, { count: number; expiresAt: string; chargeUntil?: string | null }>>; slot_confirmed?: Record<string, Record<string, Row>> };
  const taken = () => session().slot_bookings?.S1 || 0;
  const holds = (mine: Row, rest: Row = {}) => db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: { S1: { [MINE]: mine, ...rest } } });
  const until = (ms: number) => new Date(Date.now() + ms).toISOString();
  const order = (flow: string, extra: Row = {}) => {
    const slotLocks = [{ ...seat, orderId: MINE, lineId: 'L0' }];
    if (flow === 'single') seedOrder({ appliedDiscount: APPLIED, slotBooking: oneSeat, slotLocks, ...extra });
    else db.rows.set(`cart_orders/${ORDER}`, { orderID: ORDER, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: A, slotLocks,
      lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...oneSeat, dateStart: '2027-03-01' } }], ...extra });
  };
  const pay = (flow: string, body: Row = captureBody) => call(flow === 'single' ? captureHandler : cartHandler, body, bearer(A));
  let real: Record<'acquireSlotLock' | 'releaseSlotLock' | 'confirmSlotLock' | 'sweepExpiredPending' | 'keepPaidSeat', SeatFn>;
  beforeEach(async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    real = await vi.importActual('../../api/_shared/slot-capacity.js');
    effects.slotAcquire.mockImplementation(real.acquireSlotLock as never);
    effects.slotRelease.mockImplementation(real.releaseSlotLock as never);
    effects.capacity.mockResolvedValue({ ok: true, capacity: 1, priceModifierKrw: 0 });
  });
  afterEach(() => {
    effects.slotAcquire.mockImplementation(async () => ({ ok: true }));
    effects.slotRelease.mockImplementation(async () => ({ ok: true }));
    effects.capacity.mockResolvedValue({ ok: true, capacity: 7, priceModifierKrw: 0 });
  });

  it.each(['single', 'cart'])('%s: own hold ran out and another guest holds the last seat → not charged, told so, and the other guest keeps the seat', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(-1000) }, { [THEIRS]: { count: 1, expiresAt: until(9 * 60_000) } });
    provider.push(approved());
    const out = await pay(flow);
    expect(posts()).toBe(0);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'SLOT_FULL' });
    expect(row(LOCK).captureState).toBe('not_captured');
    if (flow === 'single') expect(row(COUPON)).toMatchObject({ isUsed: false, usedOrderID: null });
    await real.confirmSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 1, orderId: 'THEIR-ORDER', lockId: THEIRS });
    expect(taken()).toBe(1);
  });
  it.each(['single', 'cart'])('%s: own hold ran out but the seat is still free → taken again before the charge, then confirmed', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(-1000) });
    let protectedFor = 0;
    const reply = paid();
    provider.push({ ...reply, get reply() { protectedFor = Date.parse(String(session().slot_pending.S1[MINE].chargeUntil)) - Date.now(); return reply.reply; } });
    expect((await pay(flow)).status).toBe(200);
    expect(protectedFor).toBe(72 * 3600_000);
    expect(taken()).toBe(1);
    expect(session().slot_pending.S1[MINE].count).toBe(0);
  });
  it.each(['single', 'cart'])('%s: more live holds than seats (a late paid order came in between) → one of them is not charged', async (flow) => {
    order(flow, flow === 'single' ? { slotBooking: { ...oneSeat, slotCapacity: 2 } } : { lines: [{ lineId: 'L0', productType: 'tour_seoul_night', amountKRW: 135000, amountUSD: '100.00', booking: { ...oneSeat, slotCapacity: 2, dateStart: '2027-03-01' } }] });
    holds({ count: 1, expiresAt: until(60_000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    db.rows.set(DAY, { ...session(), slot_bookings: { S1: 1 } });
    provider.push(approved());
    expect((await pay(flow)).body).toMatchObject({ preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
    // That order is closed, so the other guest's charge finds room again.
    await real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 2, orderId: THEIRS, forCharge: true });
  });
  it('a cart with two lines in one session that has room for one → nothing is charged', async () => {
    const line = (lineId: string) => ({ lineId, productType: 'tour_seoul_night', amountKRW: 67500, amountUSD: '50.00', booking: { ...oneSeat, slotCapacity: 2, dateStart: '2027-03-01' } });
    order('cart', { slotLocks: [{ ...seat, orderId: MINE, lineId: 'L0' }, { ...seat, orderId: THEIRS, lineId: 'L1' }], lines: [line('L0'), line('L1')] });
    holds({ count: 1, expiresAt: until(60_000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    db.rows.set(DAY, { ...session(), slot_bookings: { S1: 1 } });
    provider.push(approved());
    expect((await pay('cart')).body).toMatchObject({ preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
  });
  const resale = () => real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 1, orderId: THEIRS });
  it.each(['single', 'cart'])('%s: paid, but the booking could not be stored → the seat is not sold again, and the later check books it', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(60_000) });
    provider.push(paid());
    for (let i = 0; i < 3; i += 1) db.failNextMatching((path) => path.startsWith('bookings/'));
    expect((await pay(flow)).body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED' });
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await real.sweepExpiredPending({ adminDb: db.db, tourId: seat.tourId, date: seat.date }); // the 5-minute clean-up
    await expect(resale()).rejects.toMatchObject({ code: 'SLOT_FULL' });
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(taken()).toBe(1);
    expect(posts()).toBe(1);
  });
  it.each(['single', 'cart'])('%s: no answer to the charge → the seat stays until it is known, then follows the answer', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(60_000) });
    provider.push({ method: 'POST', reply: { status: 503, body: { name: 'SERVICE_UNAVAILABLE' } } });
    expect((await pay(flow)).status).toBe(202);
    expect(row(LOCK).captureState).toBe('unknown');
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await expect(resale()).rejects.toMatchObject({ code: 'SLOT_FULL' });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'VOIDED' } } });
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).status).toBe(409);
    await resale();
  });
  it.each([['single', -1000], ['cart', -1000], ['single', 60_000], ['cart', 60_000]])('%s: guest without cookie or sign-in, card declined, own hold %i ms → the hold is what it was before the charge', async (flow, left) => {
    order(flow, { ownerUid: null });
    holds({ count: 1, expiresAt: until(left) });
    const before = session().slot_pending.S1[MINE].expiresAt;
    provider.push({ method: 'POST', reply: { status: 422, body: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] } } });
    const out = await call(flow === 'single' ? captureHandler : cartHandler, captureBody);
    expect(out.status).toBe(409);
    expect(db.rows.has(LOCK)).toBe(false);
    expect(session().slot_pending.S1[MINE]).toMatchObject({ expiresAt: before });
    if (left < 0) await resale(); // the new order with another card
    else await expect(resale()).rejects.toMatchObject({ code: 'SLOT_FULL' }); // unchanged: an order number alone frees nobody's seat
  });
  it('own hold almost over → extended for the charge, not counted twice', async () => {
    order('single');
    holds({ count: 1, expiresAt: until(1000) });
    provider.push(paid());
    expect((await pay('single')).status).toBe(200);
    expect(taken()).toBe(1);
  });
  it('own hold still running, but the session was filled by a guest who had paid before → not charged', async () => {
    order('single');
    holds({ count: 1, expiresAt: until(60_000) });
    db.rows.set(DAY, { ...session(), slot_bookings: { S1: 1 } });
    provider.push(approved());
    expect((await pay('single')).body).toMatchObject({ preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
    expect(taken()).toBe(1);
  });
  it('no seat left, but PayPal says this order was paid already → booked, never "not paid"', async () => {
    order('single');
    holds({ count: 1, expiresAt: until(-1000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    expect((await pay('single')).status).toBe(200);
    expect(posts()).toBe(0);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(true);
  });
  it.each([['sent before, PayPal says approved', 'unknown'], ['the seats cannot be read', 'none']])('no seat proven, %s → no charge, the order stays open', async (_name, captureState) => {
    order('single');
    holds({ count: 1, expiresAt: until(-1000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    if (captureState === 'unknown') {
      db.rows.set(LOCK, { status: 'pending', flow: 'single', environment: 'live', captureState, intentProven: true, claimUntil: 0, stages: {}, intent: { version: 1, body: { ...captureBody }, uid: A, coupon: ids } });
    } else effects.slotAcquire.mockRejectedValueOnce(new Error('UNAVAILABLE'));
    provider.push(approved());
    const out = await pay('single', captureState === 'unknown' ? { orderID: ORDER, reconcile: true } : captureBody);
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(posts()).toBe(0);
    expect(row(LOCK).status).not.toBe('void_not_captured');
  });
  it.each([['single', 'seats'], ['cart', 'seats'], ['single', 'PayPal'], ['cart', 'PayPal']])('%s: %s did not answer before the charge, then the seat is gone → the next check closes the order instead of "still checking" for ever', async (flow, silent) => {
    order(flow);
    holds({ count: 1, expiresAt: until(-1000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    if (silent === 'seats') effects.slotAcquire.mockRejectedValueOnce(new Error('UNAVAILABLE'));
    const down = { method: 'GET' as const, reply: { status: 503, body: { name: 'SERVICE_UNAVAILABLE' } } };
    if (silent === 'PayPal') provider.push(down);
    expect((await pay(flow)).status).toBe(202);
    // However often PayPal stays silent: nothing was ever sent, so nothing is "maybe paid".
    for (let i = 0; i < 2; i += 1) { provider.push(down); expect((await pay(flow, { orderID: ORDER, reconcile: true })).status).toBe(202); }
    provider.push(approved());
    const out = await pay(flow, { orderID: ORDER, reconcile: true });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
    // That answer got lost on the way: the next check gives the same reason, not a general "not completed".
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).body).toMatchObject({ evidence: 'order_voided', preCaptureCode: 'SLOT_FULL' });
  });
  // Orders stored before this change: their hold carries a number nobody wrote down.
  const OLD_HOLD = 'PRELOCK-1771234567890-S1';
  const oldOrder = (flow: string, extra: Row = {}) => order(flow, { slotLocks: undefined, ...extra });
  it.each([['single', -1000], ['cart', -1000], ['single', 60_000], ['cart', 60_000]])('%s: an order stored without a hold number, its hold has %i ms left → charged, one seat', async (flow, left) => {
    oldOrder(flow);
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: { S1: { [OLD_HOLD]: { count: 1, expiresAt: until(left) } } } });
    provider.push(paid());
    expect((await pay(flow)).status).toBe(200);
    expect(taken()).toBe(1);
    // Its nameless hold is gone as well: a second seat could be sold at once, not only when that hold runs out.
    await real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 2, orderId: THEIRS });
  });
  it('an old order and another old order in the middle of its charge → each keeps its own seat', async () => {
    oldOrder('single', { slotBooking: { ...oneSeat, slotCapacity: 2 } });
    effects.capacity.mockResolvedValue({ ok: true, capacity: 2, priceModifierKrw: 0 });
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: {} });
    await real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 2, orderId: 'OTHER-OLD-ORDER', forCharge: true });
    provider.push(paid());
    expect((await pay('single')).status).toBe(200);
    expect(session().slot_pending.S1['OTHER-OLD-ORDER'].count).toBe(1);
    await expect(real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 2, orderId: THEIRS })).rejects.toMatchObject({ code: 'SLOT_FULL' });
  });
  it.each([['single', 60_000], ['cart', 60_000], ['single', -1000], ['cart', -1000]])('%s: such an order never takes the seat of a guest being charged (that hold has %i ms left)', async (flow, left) => {
    oldOrder(flow);
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: { S1: { [THEIRS]: { count: 1, expiresAt: until(left), chargeUntil: until(60 * 60_000) } } } });
    provider.push(approved());
    expect((await pay(flow)).body).toMatchObject({ preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
    await real.confirmSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 1, orderId: 'THEIR-ORDER', lockId: THEIRS });
    expect(taken()).toBe(1);
  });
  it.each(['single', 'cart'])('%s: two such orders, one seat → the second one is not charged', async (flow) => {
    oldOrder(flow);
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: {} });
    await real.acquireSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 1, orderId: 'OTHER-OLD-ORDER', forCharge: true });
    provider.push(approved());
    expect((await pay(flow)).body).toMatchObject({ preCaptureCode: 'SLOT_FULL' });
    expect(posts()).toBe(0);
  });

  it.each([['single', 'blackout'], ['cart', 'blackout'], ['single', 'fully_booked'], ['cart', 'fully_booked']])('%s: the operator closed the day (%s) while the guest was paying → not charged', async (flow, status) => {
    order(flow);
    holds({ count: 1, expiresAt: until(5 * 60_000) });
    db.rows.set(DAY, { ...session(), status });
    provider.push(approved());
    expect((await pay(flow)).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'DATE_UNAVAILABLE' });
    expect(posts()).toBe(0);
  });

  it.each(['single', 'cart'])('%s: the payment is found only after 71 hours 59 minutes and the booking cannot be stored → the paid seat is kept for another 72 hours', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(60_000) });
    provider.push({ method: 'POST', reply: { status: 503, body: { name: 'SERVICE_UNAVAILABLE' } } });
    expect((await pay(flow)).status).toBe(202);
    vi.setSystemTime(Date.now() + 72 * 3600_000 - 60_000);
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    for (let i = 0; i < 3; i += 1) db.failNextMatching((path) => path.startsWith('bookings/'));
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).body).toMatchObject({ paymentStatus: 'CAPTURED' });
    vi.setSystemTime(Date.now() + 71 * 3600_000);
    await real.sweepExpiredPending({ adminDb: db.db, tourId: seat.tourId, date: seat.date });
    await expect(resale()).rejects.toMatchObject({ code: 'SLOT_FULL' });
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(taken()).toBe(1);
    // Asked once more after the seat was confirmed: still one seat, nothing held on top of it.
    await real.keepPaidSeat({ adminDb: db.db, ...seat, pax: 1, orderId: ORDER, lockId: MINE });
    expect(session().slot_pending.S1[MINE].count).toBe(0);
  });

  const unmarks = (path: string, value: Row | undefined) => path === DAY && JSON.stringify(value || {}).includes('"chargeUntil":null');
  it.each(['single', 'cart'])('%s: card declined without cookie or sign-in, and the seat cannot be given back → the record is not deleted either (both or nothing)', async (flow) => {
    order(flow, { ownerUid: null });
    holds({ count: 1, expiresAt: until(-1000) });
    provider.push({ method: 'POST', reply: { status: 422, body: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] } } });
    db.failNextMatching(unmarks);
    expect((await call(flow === 'single' ? captureHandler : cartHandler, captureBody)).status).toBe(202);
    expect(db.rows.has(LOCK)).toBe(true);
    await expect(resale()).rejects.toMatchObject({ code: 'SLOT_FULL' });
  });
  it.each(['single', 'cart'])('%s: the note "about to charge" was stored but its answer got lost, nothing sent → never "maybe paid", the next check closes it when the seat is gone', async (flow) => {
    order(flow);
    holds({ count: 1, expiresAt: until(1000) });
    const run = db.db.runTransaction;
    let lost = false;
    db.db.runTransaction = (async (cb: never) => {
      const out = await run(cb);
      if (!lost && db.rows.get(LOCK)?.captureState === 'posted') { lost = true; throw new Error('answer lost'); }
      return out;
    }) as typeof run;
    expect((await pay(flow)).status).toBe(202);
    expect(lost).toBe(true);
    expect(posts()).toBe(0);
    expect(row(LOCK)).toMatchObject({ captureState: 'none' });
    vi.setSystemTime(Date.now() + 2000);
    await resale();
    provider.push(approved());
    expect((await pay(flow, { orderID: ORDER, reconcile: true })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'SLOT_FULL' });
  });
  it('another request closed the order over the seat while this check was asking PayPal → the same reason', async () => {
    const out = await resolveAbsentAttempt({ db: db.db, orderID: ORDER, flow: 'single', environment: 'live', proven: true, lookupOrder: async () => {
      db.rows.set(LOCK, { status: 'void_not_captured', captureState: 'not_captured', reason: 'SLOT_FULL' });
      return { state: 'approved' };
    } } as never);
    expect(out.body).toMatchObject({ evidence: 'order_voided', preCaptureCode: 'SLOT_FULL' });
  });

  const startedMark = (key: string) => (path: string, value: Row | undefined) => {
    const stage = ((value?.stages || {}) as Record<string, { state?: string }>)[key];
    return path === LOCK && stage?.state === 'started';
  };
  it.each([['single', 'slot', MINE], ['cart', 'slot_L0', MINE], ['single', 'slot', ORDER], ['cart', 'slot_L0', `${ORDER}-L0`]])('%s: the "seat confirmation started" mark (%s) cannot be written → the seat is confirmed all the same, exactly once (hold %s)', async (flow, key, lockId) => {
    if (lockId === MINE) order(flow); else oldOrder(flow);
    db.rows.set(DAY, { tourId: 'T1', date: '2027-03-01', status: 'available', slot_pending: { S1: { [lockId === MINE ? MINE : OLD_HOLD]: { count: 1, expiresAt: until(60_000) } } } });
    provider.push(paid());
    db.failNextMatching(startedMark(key));
    expect((await pay(flow)).status).toBe(200);
    expect(taken()).toBe(1);
    // Once more for the same order and hold (a check after the finished mark was lost, too): nothing is added.
    await real.confirmSlotLock({ adminDb: db.db, ...seat, pax: 1, capacity: 1, orderId: ORDER, lockId });
    expect(taken()).toBe(1);
    expect(session().slot_confirmed?.S1[ORDER]).toMatchObject({ count: 1 });
  });
  it('two lines of one order in the same session are two confirmations; a refunded seat is never confirmed again', async () => {
    const { releaseConfirmedSlot } = await vi.importActual<Record<string, SeatFn>>('../../api/_shared/slot-capacity.js');
    holds({ count: 1, expiresAt: until(60_000) }, { [THEIRS]: { count: 1, expiresAt: until(60_000) } });
    const args = { adminDb: db.db, ...seat, pax: 1, capacity: 4, orderId: ORDER };
    for (const lockId of [MINE, THEIRS, MINE, THEIRS]) await real.confirmSlotLock({ ...args, lockId });
    expect(taken()).toBe(2);
    await releaseConfirmedSlot(args);
    await real.confirmSlotLock({ ...args, lockId: MINE });
    expect(taken()).toBe(0);
  });
});
