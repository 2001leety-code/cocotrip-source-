/**
 * captureCartOrder — recovery contract, handler level, fully offline (all boundaries mocked).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, TS, type MemoryDb } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie } from '../../api/_shared/payment-fulfillment-recovery.js';

const effects = vi.hoisted(() => ({ store: { db: null as MemoryDb | null }, processor: vi.fn(), slotConfirm: vi.fn(), alert: vi.fn(async () => {}) }));
vi.mock('firebase-admin/firestore', async () => {
  const { TS } = await import('./helpers/payment-recovery-fixture');
  return { FieldValue: { serverTimestamp: () => TS } };
});
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'offline-token', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => effects.store.db }));
vi.mock('../../api/_shared/feature-flag.js', () => ({ featureEnabled: () => true }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: effects.processor }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: effects.alert }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/slot-capacity.js', () => ({ confirmSlotLock: effects.slotConfirm, readSlotFields: () => null }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));

import handler from '../../api/captureCartOrder.js';

const ORDER = 'OFFLINE-CART-1';
const LOCK = `used_paypal_orders/${ORDER}`;
const cap = newCheckoutCapability();
const cookie = checkoutCookie('cart', ORDER, cap.secret).split(';')[0];
const snapshot = {
  orderID: ORDER, status: 'created', totalKRW: 202500, usdAmount: '150.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: null,
  lines: [
    { lineId: 'L0', productType: 'airport_seoul_central', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2026-12-01', passengers: 2, memo: 'LINE0' } },
    { lineId: 'L1', productType: 'charter_dmz', amountKRW: 67500, amountUSD: '50.00', booking: { dateStart: '2026-12-02', passengers: 3, memo: 'LINE1' } },
  ],
};
async function call(body: Record<string, unknown>, headers: Record<string, string> = { cookie }) {
  const res = fakeRes();
  await handler({ method: 'POST', body, headers }, res);
  return res.state;
}

let db: ReturnType<typeof memoryDb>;
let provider: ReturnType<typeof providerFetch>;
beforeEach(() => {
  vi.clearAllMocks();
  db = memoryDb(); effects.store.db = db.db;
  db.rows.set(`cart_orders/${ORDER}`, { ...snapshot });
  provider = providerFetch([]); vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
});

describe('captureCartOrder — parent + every stable child + each intent commit together', () => {
  // 2026-12-23: a guest finds the free charter plan by the payer's e-mail; PayPal may answer with capitals.
  it('keeps the payer e-mail as PayPal gave it, plus a lower-case copy for look-ups', async () => {
    const body = completedOrder(ORDER, '150.00');
    body.payer.email_address = 'Payer@Example.Invalid';
    provider.push({ method: 'POST', reply: { status: 201, body } });
    expect((await call({ orderID: ORDER })).status).toBe(200);
    expect(db.rows.get(`carts/${ORDER}`)).toMatchObject({ payerEmail: 'Payer@Example.Invalid', payerMatchEmail: 'payer@example.invalid' });
  });
  it('mandatory batch failure => 202 finalized:false and zero fan-out; replay persists all children atomically and dispatches each line once', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00') } });
    db.failNext('carts/'); db.failNext('carts/'); db.failNext('carts/');
    const first = await call({ orderID: ORDER, userEmail: 'buyer@example.invalid' });
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED', bookingStatus: 'BOOKING_RECOVERY_PENDING', finalized: false, flow: 'cart' });
    expect(effects.processor).not.toHaveBeenCalled();
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
    expect(db.rows.has(`bookings/${ORDER}__L1`)).toBe(false);
    expect(db.rows.get(`cart_orders/${ORDER}`).status).toBe('created');
    expect(db.rows.get(LOCK)).toMatchObject({ captureVerified: { captureID: 'CAP-1', amountMinor: 15000 } });

    const retry = await call({ orderID: ORDER, userEmail: 'someone-else@example.invalid', reconcile: true });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER, lineCount: 2, amount: '150.00' } });
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(db.rows.get(`bookings/${ORDER}__L0`)).toMatchObject({ parentOrderID: ORDER, lineId: 'L0', amountUSD: '100.00', memo: 'LINE0', captureID: 'CAP-1', createdAt: TS, paymentVerified: true });
    expect(db.rows.get(`bookings/${ORDER}__L1`)).toMatchObject({ parentOrderID: ORDER, lineId: 'L1', amountUSD: '50.00', memo: 'LINE1', paymentVerified: true });
    expect(db.rows.get(`bookings/${ORDER}__L0`).userEmail).toBeUndefined(); // cart-child refund guard preserved
    expect(db.rows.get(`pending_processor_retries/${ORDER}__L0`)).toMatchObject({ status: 'done', retryDocId: `${ORDER}__L0`, payload: { orderID: `${ORDER}__L0`, userEmail: 'buyer@example.invalid' } });
    expect(db.rows.get(`pending_processor_retries/${ORDER}__L1`)).toMatchObject({ status: 'done' });
    expect(db.rows.get(`carts/${ORDER}`)).toMatchObject({ status: 'CONFIRMED', lineCount: 2, userEmail: 'buyer@example.invalid' });
    expect(db.rows.get(`cart_orders/${ORDER}`)).toMatchObject({ status: 'captured', captureID: 'CAP-1' });
    expect(effects.processor).toHaveBeenCalledTimes(2);
    expect(effects.processor.mock.calls.map((c) => (c[0] as { retryDocId: string }).retryDocId).sort()).toEqual([`${ORDER}__L0`, `${ORDER}__L1`]);

    expect((await call({ orderID: ORDER })).body).toMatchObject({ replayed: true, finalized: true });
    expect(effects.processor).toHaveBeenCalledTimes(2);
  });

  it('capture timeout => 202 unknown, lock kept; reconcile GETs first and finalizes without a second POST', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER })).body).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN', finalized: false, retryable: false });
    expect(db.rows.get(LOCK)).toMatchObject({ captureState: 'unknown', requestKey: `${ORDER}-cart-cap` });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '150.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(provider.calls[0].headers['PayPal-Request-Id']).toBe(`${ORDER}-cart-cap`);
  });

  it('replay dispatches only lines whose intent is still open and preserves terminal child records', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00') } });
    db.failNext('carts/'); db.failNext('carts/'); db.failNext('carts/');
    expect((await call({ orderID: ORDER })).status).toBe(202);
    const terminal = { status: 'manual-intervention', attempts: 2, payload: { orderID: `${ORDER}__L0` }, stepStatus: { email: 'outcome_unknown' } };
    db.rows.set(`pending_processor_retries/${ORDER}__L0`, terminal);
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(effects.processor).toHaveBeenCalledTimes(1);
    expect(effects.processor.mock.calls[0][0].retryDocId).toBe(`${ORDER}__L1`);
    expect(db.rows.get(`pending_processor_retries/${ORDER}__L0`)).toEqual(terminal);
  });

  it('allows the first capture without the capability cookie (cookie-blocked browsers can pay), but refuses recovery by bare orderID', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER }, {})).status).toBe(202);
    expect(provider.calls).toHaveLength(1);
    const before = JSON.stringify(db.rows.get(LOCK));
    const again = await call({ orderID: ORDER }, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('DUPLICATE_ORDER');
    expect((await call({ orderID: ORDER, reconcile: true }, {})).status).toBe(403);
    expect(JSON.stringify(db.rows.get(LOCK))).toBe(before);
    expect(provider.calls).toHaveLength(1);
  });

  // r19: the decline voids the order (tombstone); every later call — check or new capture — answers order_voided, no provider call.
  it('a definitive decline voids the order; a later reconcile or capture answers order_voided with zero provider calls', async () => {
    provider.push({ method: 'POST', reply: { status: 422, body: { details: [{ issue: 'ORDER_NOT_APPROVED' }] } } });
    expect((await call({ orderID: ORDER })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', retryable: true });
    expect(db.rows.get(LOCK)).toMatchObject({ status: 'void_not_captured', reason: 'ORDER_NOT_APPROVED' });
    expect((await call({ orderID: ORDER, reconcile: true })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', evidence: 'order_voided' });
    expect((await call({ orderID: ORDER })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', evidence: 'order_voided' });
    expect(provider.calls).toHaveLength(1);
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
    expect(effects.processor).not.toHaveBeenCalled();
  });

  it.each(['COMPLETED', 'PENDING'])('verified %s capture marks every child, preserving single-booking settlement policy', async (captureStatus) => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00', 'CAP-1', captureStatus) } });
    expect((await call({ orderID: ORDER, paymentVerified: false })).status).toBe(200);
    for (const lineId of ['L0', 'L1']) {
      expect(db.rows.get(`bookings/${ORDER}__${lineId}`)).toMatchObject({ paymentVerified: true, captureID: 'CAP-1' });
      expect(db.rows.get(`bookings/${ORDER}__${lineId}`).uid).toBeUndefined();
      expect(db.rows.get(`bookings/${ORDER}__${lineId}`).userEmail).toBeUndefined();
    }
    expect(effects.processor).toHaveBeenCalledTimes(2);
    expect((await call({ orderID: ORDER, reconcile: true })).body).toMatchObject({ replayed: true });
    expect(effects.processor).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(1);
  });

  it.each(['amount', 'currency', 'status'])('invalid %s remains PAYMENT_REVIEW with no child or verified marker, even if requested', async (field) => {
    const capture = completedOrder(ORDER, field === 'amount' ? '149.00' : '150.00', 'CAP-1', field === 'status' ? 'DECLINED' : 'COMPLETED');
    if (field === 'currency') capture.purchase_units[0].payments.captures[0].amount.currency_code = 'EUR';
    provider.push({ method: 'POST', reply: { status: 201, body: capture } });
    const result = await call({ orderID: ORDER, paymentVerified: true });
    expect(result.status).toBe(202);
    expect(result.body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW' });
    expect(JSON.stringify(result.body)).not.toContain('CAP-1'); // 2026-12-22: the capture number stays with the operator
    expect(db.rows.get(`payment_reviews/${ORDER}`)).toMatchObject({ captureID: 'CAP-1' });
    expect(db.rows.get(LOCK)).toMatchObject({ reviewQuarantined: true });
    for (const lineId of ['L0', 'L1']) expect(db.rows.has(`bookings/${ORDER}__${lineId}`)).toBe(false);
    expect(effects.processor).not.toHaveBeenCalled();
  });

  it('unverified capture remains unknown without children despite a client paymentVerified flag', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER, paymentVerified: true })).body).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
    expect(effects.processor).not.toHaveBeenCalled();
  });

  it.each(['quarantined-lock', 'payment_review', 'PAYMENT_REVIEW'])('repair never grants a verified marker for %s despite stored capture proof', async (guard) => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00') } });
    db.failNext('carts/'); db.failNext('carts/'); db.failNext('carts/');
    expect((await call({ orderID: ORDER })).status).toBe(202);
    if (guard === 'quarantined-lock') db.rows.set(LOCK, { ...db.rows.get(LOCK), reviewQuarantined: true });
    else db.rows.set(`cart_orders/${ORDER}`, { ...snapshot, status: guard });
    await call({ orderID: ORDER, reconcile: true });
    for (const lineId of ['L0', 'L1']) expect(db.rows.get(`bookings/${ORDER}__${lineId}`)?.paymentVerified).not.toBe(true);
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('repair preserves an existing unverified child and closed intent instead of backfilling historical bookings', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00') } });
    db.failNext('carts/'); db.failNext('carts/'); db.failNext('carts/');
    expect((await call({ orderID: ORDER })).status).toBe(202);
    const child = { orderID: `${ORDER}__L0`, parentOrderID: ORDER, captureID: 'CAP-1', amountUSD: '100.00', status: 'CONFIRMED' };
    const intent = { status: 'permanent-failure', attempts: 3, outcome: 'failed_permanent', payload: { orderID: `${ORDER}__L0` } };
    db.rows.set(`bookings/${ORDER}__L0`, child);
    db.rows.set(`pending_processor_retries/${ORDER}__L0`, intent);
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}__L0`)).toEqual(child);
    expect(db.rows.get(`pending_processor_retries/${ORDER}__L0`)).toEqual(intent);
    expect(db.rows.get(`bookings/${ORDER}__L1`)).toMatchObject({ paymentVerified: true });
    expect(effects.processor).toHaveBeenCalledTimes(1);
    expect(effects.processor.mock.calls[0][0].retryDocId).toBe(`${ORDER}__L1`);
  });
});

describe('captureCartOrder — an old cart order that comes back after a later cart payment (2026-12-22, Astra 3rd review #1)', () => {
  const LATER = 'OFFLINE-CART-2';
  const capLater = newCheckoutCapability();
  const both = checkoutCookie('cart', LATER, capLater.secret, { headers: { cookie } }).split(';')[0];
  it('the check only looks the old order up: no second charge', async () => {
    db.rows.set(`cart_orders/${ORDER}`, { ...snapshot, createdAt: '2026-12-22T01:00:00.000Z' });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER })).status).toBe(202);
    db.rows.set(`cart_orders/${LATER}`, { ...snapshot, orderID: LATER, recoveryDigest: capLater.digest });
    db.rows.set(`used_paypal_orders/${LATER}`, { finalized: true, captureVerified: { captureID: 'CAP-LATER', verifiedAtMs: Date.parse('2026-12-22T01:05:00.000Z') } });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '150.00') } });
    const check = await call({ orderID: ORDER, reconcile: true }, { cookie: both });
    expect(check.status).toBe(202);
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
  });
});

describe('captureCartOrder — the operator closed a day after the cart was made (day-blocks.js, 2026-12-23)', () => {
  it('one closed day among the lines → nothing is charged and no line is booked', async () => {
    db.rows.set('calendar_blocks/b1', { date: '2026-12-02' });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    const out = await call({ orderID: ORDER });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'DATE_UNAVAILABLE' });
    expect(provider.calls.map((x) => x.method)).toEqual(['GET']);
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
    expect(db.rows.has(`bookings/${ORDER}__L1`)).toBe(false);
  });
  it('a first try without an answer is never charged again and never called unpaid, however long ago it was; a late charge is booked', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER })).status).toBe(202);
    db.rows.set('calendar_blocks/b1', { date: '2026-12-02' });
    const approved = () => provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    approved();
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(202);
    db.rows.set(LOCK, { ...db.rows.get(LOCK), capturePostedAtMs: Date.now() - 11 * 60_000 });
    approved();
    const later = await call({ orderID: ORDER, reconcile: true });
    expect(later.status).toBe(202);
    expect(later.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(db.rows.has(`bookings/${ORDER}__L0`)).toBe(false);
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '150.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(provider.calls.map((x) => x.method)).toEqual(['POST', 'GET', 'GET', 'GET']);
    expect(db.rows.get(`bookings/${ORDER}__L0`)).toMatchObject({ status: 'CONFIRMED' });
  });
  it('already charged: every line stays booked and the operator is told', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call({ orderID: ORDER })).status).toBe(202);
    db.rows.set('calendar_blocks/b1', { date: '2026-12-02' });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '150.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}__L1`)).toMatchObject({ status: 'CONFIRMED' });
    expect(effects.alert).toHaveBeenCalledWith(expect.objectContaining({ key: `day-blocked-after-capture-${ORDER}` }));
  });
});
