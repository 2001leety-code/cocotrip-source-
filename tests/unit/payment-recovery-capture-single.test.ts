/**
 * capturePaypalOrder — recovery contract, handler level, fully offline.
 * Every external boundary (Firestore, PayPal, processor, promo ledger, refund, alerts) is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, TS, type MemoryDb } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie, reconcileCapture } from '../../api/_shared/payment-fulfillment-recovery.js';

const effects = vi.hoisted(() => ({
  store: { db: null as MemoryDb | null },
  processor: vi.fn(),
  promo: vi.fn(),
  refund: vi.fn(),
  slotConfirm: vi.fn(),
  alert: vi.fn(async () => {}),
  notifyOperator: vi.fn(async () => {}),
}));
vi.mock('firebase-admin/firestore', async () => {
  const { TS } = await import('./helpers/payment-recovery-fixture');
  return { FieldValue: { serverTimestamp: () => TS } };
});
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token, email: `${token}@example.invalid` }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'offline-token', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => effects.store.db }));
vi.mock('../../api/_shared/ai-planner-policy.js', () => ({ checkAiPlannerCouponPolicy: () => ({ ok: true }) }));
vi.mock('../../api/_shared/slot-capacity.js', () => ({ confirmSlotLock: effects.slotConfirm, fetchServerSlotCapacity: vi.fn(async () => ({ ok: true, capacity: 10 })), readSlotFields: () => null }));
vi.mock('../../api/_shared/global-promo.js', () => ({ incrementGlobalPromoUsage: effects.promo, KNOWN_GLOBAL_PROMO_CODES: ['EARLY50', 'COCO5', 'COCO10'] }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: effects.refund }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: effects.processor }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: effects.alert }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: effects.notifyOperator }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/feature-flag.js', () => ({ featureEnabled: () => false }));
vi.mock('../../api/_shared/attribution.js', () => ({ sanitizeAttribution: () => null }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));
vi.mock('../../api/_shared/pricing.js', () => ({ loadPricingSpec: () => ({ charter_usd_fix_rate: 1350 }) }));

import handler from '../../api/capturePaypalOrder.js';

const ORDER = 'OFFLINE-SINGLE-1';
const LOCK = `used_paypal_orders/${ORDER}`;
const cap = newCheckoutCapability();
const cookie = checkoutCookie('single', ORDER, cap.secret).split(';')[0];
const baseBody = { orderID: ORDER, product: 'client-lie', paxCount: 9, memo: 'ORIGINAL MEMO', userEmail: 'buyer@example.invalid', language: 'en' };

function seed(db: ReturnType<typeof memoryDb>, extra: Record<string, unknown> = {}) {
  db.rows.set(`paypal_order_snapshots/${ORDER}`, {
    productType: 'airport_seoul_central', expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350,
    passengers: 2, dateStart: '2026-12-01', recoveryDigest: cap.digest, ownerUid: 'owner-uid', ...extra,
  });
}
async function call(body: Record<string, unknown>, headers: Record<string, string> = { cookie }) {
  const res = fakeRes();
  await handler({ method: 'POST', body, headers }, res);
  return res.state;
}

let db: ReturnType<typeof memoryDb>;
let provider: ReturnType<typeof providerFetch>;
beforeEach(() => {
  vi.clearAllMocks();
  db = memoryDb();
  effects.store.db = db.db;
  seed(db);
  provider = providerFetch([]);
  vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
  effects.promo.mockResolvedValue({ ok: true, usedCount: 1, maxUses: 50 });
  effects.refund.mockResolvedValue({ ok: true, final: true });
});

describe('capturePaypalOrder — capture once, persist atomically, replay from saved input', () => {
  // 2026-12-29 deposit orders (site-deposit.js): the booking keeps what was really paid; the balance comes from the order snapshot only.
  it('records the balance of a deposit order from the snapshot, never from the request', async () => {
    seed(db, { siteDeposit: { totalKRW: 675000, depositKRW: 135000, balanceKRW: 540000 } });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ ...baseBody, siteDeposit: { totalKRW: 135001, depositKRW: 135000, balanceKRW: 1 }, balanceDueKRW: 1 })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ amountUSD: '100.00', amountKRW: 135000, totalKRW: 675000, balanceDueKRW: 540000, balancePaidKRW: 0 });
  });
  it('writes no balance for a fully paid order, whatever the request says', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ ...baseBody, balanceDueKRW: 540000, siteDeposit: { totalKRW: 675000, depositKRW: 135000, balanceKRW: 540000 } })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).not.toHaveProperty('balanceDueKRW');
  });

  // 2026-12-23: a guest finds the free charter plan by the payer's e-mail; PayPal may answer with capitals.
  it('keeps the payer e-mail as PayPal gave it, plus a lower-case copy for look-ups', async () => {
    const body = completedOrder(ORDER, '100.00');
    body.payer.email_address = 'Payer@Example.Invalid';
    provider.push({ method: 'POST', reply: { status: 201, body } });
    expect((await call(baseBody)).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ payerEmail: 'Payer@Example.Invalid', payerMatchEmail: 'payer@example.invalid' });
  });
  it('capture succeeds, mandatory persistence fails => 202 not finalized, no processor; retry with a changed body replays the ORIGINAL input exactly once', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    const first = await call(baseBody);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ ok: false, code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED', bookingStatus: 'BOOKING_RECOVERY_PENDING', finalized: false, retryable: false, orderID: ORDER, flow: 'single' });
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(effects.processor).not.toHaveBeenCalled();
    expect(effects.slotConfirm).not.toHaveBeenCalled();
    expect(db.rows.get(LOCK)).toMatchObject({ captureVerified: { captureID: 'CAP-1', amountMinor: 10000, currency: 'USD' }, intent: { body: { memo: 'ORIGINAL MEMO', userEmail: 'buyer@example.invalid' } } });

    const retry = await call({ ...baseBody, memo: 'TAMPERED', userEmail: 'attacker@example.invalid', paxCount: 1 }, { cookie, authorization: 'Bearer owner-uid' }); // the order's own member (Astra extra review #2)
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER, amount: '100.00', currency: 'USD' } });
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET']); // charged once; PayPal is asked whether the money is still here
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ memo: 'ORIGINAL MEMO', userEmail: 'buyer@example.invalid', productType: 'airport_seoul_central', paxCount: 2, amountUSD: '100.00', amountKRW: 135000, createdAt: TS, processorStatus: 'completed' });
    // web-10-12: the retry intent names the booking-doc fields (memo …) instead of copying them; the original memo is on the booking doc.
    expect(db.rows.get(`pending_processor_retries/${ORDER}`)).toMatchObject({ status: 'done', payload: { orderID: ORDER, bookingDocKeys: expect.arrayContaining(['memo']) } });
    expect(db.rows.get(`pending_processor_retries/${ORDER}`).payload).not.toHaveProperty('memo');
    expect(effects.processor).toHaveBeenCalledTimes(1);
    expect(effects.processor.mock.calls[0][0].payload).toMatchObject({ memo: 'ORIGINAL MEMO', payerEmail: 'payer@example.invalid' });
    expect(db.rows.get(LOCK)).toMatchObject({ finalized: true, bookingDurable: true });

    const again = await call(baseBody);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ok: true, finalized: true, replayed: true, data: { orderID: ORDER } });
    expect(effects.processor).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(2);
  });

  it('capture timeout => 202 CAPTURE_UNKNOWN with the record kept; the same order is reconciled by GET first and never re-POSTed once COMPLETED', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    const first = await call(baseBody);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN', bookingStatus: 'BOOKING_STATE_UNKNOWN', finalized: false, retryable: false });
    expect(db.rows.get(LOCK)).toMatchObject({ captureState: 'unknown', requestKey: `${ORDER}-cap` });
    expect(provider.calls[0].headers['PayPal-Request-Id']).toBe(`${ORDER}-cap`);

    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const second = await call({ orderID: ORDER, reconcile: true });
    expect(second.status).toBe(200);
    expect(second.body.finalized).toBe(true);
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(provider.calls[1].url).toBe(`https://paypal.invalid/v2/checkout/orders/${ORDER}`);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ memo: 'ORIGINAL MEMO' });
    expect(effects.processor).toHaveBeenCalledTimes(1);
  });

  it('GET APPROVED after an unknown result re-POSTs under the same request key; a 429 / generic 4xx never releases the order', async () => {
    provider.push({ method: 'POST', reply: { status: 429, body: { name: 'RATE_LIMIT_REACHED' } } });
    expect((await call(baseBody)).status).toBe(202);
    expect(db.rows.has(LOCK)).toBe(true);
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    provider.push({ method: 'POST', reply: { status: 404, body: { name: 'RESOURCE_NOT_FOUND' } } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(202);
    expect(db.rows.has(LOCK)).toBe(true);
    expect(provider.calls.map((c) => `${c.method}:${c.headers['PayPal-Request-Id'] || ''}`)).toEqual([`POST:${ORDER}-cap`, 'GET:', `POST:${ORDER}-cap`]);
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(effects.processor).toHaveBeenCalledTimes(1);
  });

  it('a definitive PayPal decline (422 INSTRUMENT_DECLINED) releases the record and answers PAYMENT_NOT_CAPTURED', async () => {
    provider.push({ method: 'POST', reply: { status: 422, body: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] } } });
    const state = await call(baseBody);
    expect(state.status).toBe(409);
    expect(state.body).toMatchObject({ ok: false, code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', finalized: false, retryable: true, orderID: ORDER });
    expect(db.rows.get(LOCK)).toMatchObject({ status: 'void_not_captured', reason: 'INSTRUMENT_DECLINED' }); // r19: tombstone, not deleted
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  // r19: an absent record is no longer proof by itself — PayPal is read (GET only) and the order is voided in a
  //   transaction only while still absent; the answer is the final order_voided evidence.
  it('same-order reconcile without any attempt record → PayPal GET (no POST) → tombstone → order_voided, no booking', async () => {
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    const state = await call({ orderID: ORDER, reconcile: true });
    expect(state.status).toBe(409);
    expect(state.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', evidence: 'order_voided', paymentStatus: 'NOT_CAPTURED', retryable: false });
    expect(provider.calls.map((c) => c.method)).toEqual(['GET']);
    expect(db.rows.get(LOCK)).toMatchObject({ status: 'void_not_captured', reason: 'no_attempt_record' });
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it('ORDER_ALREADY_CAPTURED is not nonpayment: the order is looked up and the verified capture is used', async () => {
    provider.push({ method: 'POST', reply: { status: 422, body: { details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] } } });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody)).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ captureID: 'CAP-1' });
  });
});

describe('capturePaypalOrder — same-order authority', () => {
  it('a cookie-less browser may still make the FIRST capture; the record it creates is then closed to callers without proof', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    const first = await call(baseBody, {});
    expect(first.status).toBe(202);
    expect(provider.calls).toHaveLength(1);
    expect(db.rows.has(LOCK)).toBe(true);
    const before = JSON.stringify(db.rows.get(LOCK));
    const again = await call({ ...baseBody, memo: 'STRANGER' }, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('DUPLICATE_ORDER');
    expect(JSON.stringify(db.rows.get(LOCK))).toBe(before);
    const reconcile = await call({ orderID: ORDER, reconcile: true }, {});
    expect(reconcile.status).toBe(403);
    expect(reconcile.body.code).toBe('RECOVERY_AUTH_REQUIRED');
    expect(provider.calls).toHaveLength(1);
  });

  it('the authenticated owner may capture without the cookie; another user may not', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody, { authorization: 'Bearer owner-uid' })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`).uid).toBe('owner-uid');
    const other = await call(baseBody, { authorization: 'Bearer other-uid' });
    expect(other.status).toBe(409);
    expect(other.body.code).toBe('DUPLICATE_ORDER');
  });

  it('an unresolved attempt is never adopted, re-claimed or revealed to a caller without proof; a legacy snapshot allows only the first normal capture', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
    const before = JSON.stringify(db.rows.get(LOCK));
    const stranger = await call({ ...baseBody, memo: 'STRANGER' }, { authorization: 'Bearer other-uid' });
    expect(stranger.status).toBe(409);
    expect(stranger.body.code).toBe('DUPLICATE_ORDER');
    expect(JSON.stringify(db.rows.get(LOCK))).toBe(before);
    expect(provider.calls).toHaveLength(1);

    // Legacy snapshot (no digest, no owner): first capture stays open, but recovery by bare orderID is refused.
    db = memoryDb(); effects.store.db = db.db; seed(db, { recoveryDigest: undefined, ownerUid: undefined });
    provider = providerFetch([{ method: 'POST', throwName: 'TimeoutError' }]); vi.stubGlobal('fetch', provider.impl);
    expect((await call(baseBody, {})).status).toBe(202);
    const legacyBefore = JSON.stringify(db.rows.get(LOCK));
    const replay = await call({ orderID: ORDER, reconcile: true }, {});
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ ok: false, error: 'Order already processed', code: 'DUPLICATE_ORDER' });
    expect(JSON.stringify(db.rows.get(LOCK))).toBe(legacyBefore);
    expect(provider.calls).toHaveLength(1);
  });
});

describe('capturePaypalOrder — late / duplicate attempts and terminal records', () => {
  it('a live claim answers 202 in-progress without touching the provider', async () => {
    db.rows.set(LOCK, { status: 'pending', flow: 'single', environment: 'live', intent: { body: baseBody }, claimToken: 'other', claimUntil: Date.now() + 60_000 });
    const state = await call(baseBody);
    expect(state.status).toBe(202);
    expect(state.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', inProgress: true, retryable: false });
    expect(provider.calls).toHaveLength(0);
  });

  it('legacy locks keep the historical duplicate answer (captured => 409, no re-capture)', async () => {
    db.rows.set(LOCK, { status: 'captured', createdAtMs: 1 });
    const state = await call(baseBody);
    expect(state.status).toBe(409);
    expect(state.body.code).toBe('DUPLICATE_ORDER');
    expect(provider.calls).toHaveLength(0);
  });

  it('replay never re-dispatches a manual-intervention intent and never resets its attempts or history', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call(baseBody)).status).toBe(202);
    const terminal = { status: 'manual-intervention', attempts: 4, outcome: 'manual_intervention', payload: { orderID: ORDER, memo: 'HISTORY' }, stepStatus: { email: 'outcome_unknown' } };
    db.rows.set(`pending_processor_retries/${ORDER}`, terminal);
    const retry = await call(baseBody);
    expect(retry.status).toBe(200);
    expect(effects.processor).not.toHaveBeenCalled();
    expect(db.rows.get(`pending_processor_retries/${ORDER}`)).toEqual(terminal);
    expect(db.rows.get(`bookings/${ORDER}`).processorStatus).toBe('pending');
  });

  it('a late failed processor result cannot downgrade a done intent; a failed dispatch keeps attempts and never merge:false-overwrites', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    effects.processor.mockImplementation(async ({ persistRetry, payload }: {
      persistRetry: (orderID: string, payload: Record<string, unknown>, reason: string, meta: Record<string, unknown>) => Promise<void>;
      payload: { orderID: string };
    }) => {
      await persistRetry(payload.orderID, { orderID: payload.orderID, memo: 'HELPER-COPY' }, 'http-500', { outcome: 'retryable', status: 'pending', stepStatus: null, source: 'capturePaypalOrder', retryDocId: payload.orderID });
      return { ok: false, reason: 'http-500', outcome: 'retryable', docStatus: 'pending' };
    });
    expect((await call(baseBody)).status).toBe(200);
    expect(db.rows.get(`pending_processor_retries/${ORDER}`)).toMatchObject({ status: 'pending', attempts: 0, payload: { payerEmail: 'payer@example.invalid', bookingDocKeys: expect.arrayContaining(['memo']) }, lastFailureReason: 'http-500' });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ processorStatus: 'pending', processorLastError: 'http-500' });
  });
});

describe('capturePaypalOrder — verification review and promo stage safety', () => {
  it('amount mismatch quarantines the attempt as PAYMENT_REVIEW: no booking, no processor, replay stays in review', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '90.00') } });
    const state = await call(baseBody);
    expect(state.status).toBe(202);
    expect(state.body).toMatchObject({ finalized: false, retryable: false, bookingStatus: 'PAYMENT_REVIEW', paymentStatus: 'CAPTURED', orderID: ORDER });
    expect(db.rows.get(`payment_reviews/${ORDER}`)).toMatchObject({ mismatchCode: 'AMOUNT_MISMATCH', resolvedAt: null });
    expect(db.rows.get(LOCK)).toMatchObject({ reviewQuarantined: true, status: 'captured' });
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(effects.processor).not.toHaveBeenCalled();
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '90.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).body.bookingStatus).toBe('PAYMENT_REVIEW');
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it('promo limit exceeded: terminal 409 is recorded BEFORE the refund; replay returns the same 409 with no second increment, refund or processor', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    effects.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    effects.refund.mockImplementation(async () => {
      expect(db.rows.get(LOCK)).toMatchObject({ finalized: true, finalOutcome: 'promo_refund_required', finalResponse: { status: 409 } });
      throw new Error('refund transport lost');
    });
    const state = await call({ ...baseBody, promoCode: 'EARLY50' });
    expect(state.status).toBe(409);
    expect(state.body.code).toBe('PROMO_LIMIT_EXCEEDED');
    expect(effects.refund).toHaveBeenCalledTimes(1);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUND_PENDING', refundReason: 'PROMO_LIMIT_EXCEEDED', memo: 'ORIGINAL MEMO' });
    expect(db.rows.get(`pending_processor_retries/${ORDER}`)).toMatchObject({ status: 'permanent-failure', outcome: 'failed_permanent', attempts: 0 });
    expect(effects.processor).not.toHaveBeenCalled();
    const replay = await call({ ...baseBody, promoCode: 'EARLY50' });
    expect(replay.status).toBe(409);
    expect(replay.body).toMatchObject({ code: 'PROMO_LIMIT_EXCEEDED', replayed: true });
    expect(effects.promo).toHaveBeenCalledTimes(1);
    expect(effects.refund).toHaveBeenCalledTimes(1);
    expect(effects.processor).not.toHaveBeenCalled();
  });

  it('a promo stage that started but was never recorded (crash) fails closed on replay: no increment, no processor, 202 review', async () => {
    db.rows.set(LOCK, {
      status: 'captured', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, captureState: 'captured', bookingDurable: true,
      intent: { body: { ...baseBody, promoCode: 'EARLY50' }, uid: null, coupon: null, discountV2: false },
      captureVerified: { captureID: 'CAP-1', amountValue: '100.00', amountMinor: 10000, currency: 'USD', pending: false, payerEmail: 'p@example.invalid', payerName: 'P', orderStatus: 'COMPLETED' },
      stages: { promo: { state: 'started', code: 'EARLY50' } }, claimUntil: 0,
    });
    db.rows.set(`bookings/${ORDER}`, { status: 'CONFIRMED', memo: 'ORIGINAL MEMO' });
    db.rows.set(`pending_processor_retries/${ORDER}`, { status: 'pending', attempts: 0, payload: { orderID: ORDER } });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const state = await call({ orderID: ORDER, reconcile: true });
    expect(state.status).toBe(202);
    expect(state.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURED', finalized: false, reviewReason: 'promo_stage_unknown' });
    expect(effects.promo).not.toHaveBeenCalled();
    expect(effects.refund).not.toHaveBeenCalled();
    expect(effects.processor).not.toHaveBeenCalled();
    expect(db.rows.get(LOCK).promoStageUnknown).toBe(true);
    expect(db.rows.get(LOCK).finalized).not.toBe(true);
    expect(db.rows.get(`bookings/${ORDER}`).status).toBe('CONFIRMED');
  });

  it('an already REFUNDED booking is never downgraded by the promo path', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', refundReason: 'operator' });
    effects.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    effects.refund.mockResolvedValue({ ok: false });
    expect((await call({ ...baseBody, promoCode: 'EARLY50' })).status).toBe(409);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUNDED', refundReason: 'operator' });
  });

  it('pending settlement (capture status PENDING) still books, records paymentPending and finalizes', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00', 'CAP-P', 'PENDING') } });
    const state = await call(baseBody);
    expect(state.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ paymentPending: true, paymentVerified: true });
    expect(db.rows.get(LOCK).captureVerified.pending).toBe(true);
  });
});

describe('capturePaypalOrder — promo refund terminal proof (releases the client pointer)', () => {
  const receipt = (over: Record<string, unknown> = {}, refund: Record<string, unknown> = {}) => ({
    ok: true, final: true, httpStatus: 201, ...over,
    refund: { id: 'REF-1', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' }, ...refund },
  });
  async function promoRefund(result: unknown, prep: () => void = () => {}) {
    db = memoryDb(); effects.store.db = db.db; seed(db);
    provider = providerFetch([{ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } }]); vi.stubGlobal('fetch', provider.impl);
    effects.promo.mockClear(); effects.refund.mockClear();
    effects.promo.mockResolvedValue({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', usedCount: 50, maxUses: 50 });
    effects.refund.mockResolvedValue(result);
    prep();
    return call({ ...baseBody, promoCode: 'EARLY50' }, { cookie, authorization: 'Bearer owner-uid' }); // the order's own member
  }

  it('a proven full COMPLETED refund + confirmed booking transition answers the proof; the same-order replay returns the same proof', async () => {
    const state = await promoRefund(receipt());
    expect(state.status).toBe(409);
    expect(state.body).toEqual({ ok: false, code: 'PROMO_LIMIT_EXCEEDED', error: expect.stringContaining('has been refunded'), orderID: ORDER, finalized: true, paymentStatus: 'REFUNDED', refundID: 'REF-1' });
    expect(effects.refund).toHaveBeenCalledTimes(1);
    expect(effects.refund.mock.calls[0][0]).toMatchObject({ captureID: 'CAP-1', idempotencyKey: `${ORDER}:promo-limit`, refundUSD: '100.00', currency: 'USD', receipt: true });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUNDED', refundID: 'REF-1', refundReason: 'PROMO_LIMIT_EXCEEDED' });
    // 2026-10-21 (review item C): the transition also stores the strict proof for later replays.
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({
      fullRefundProof: { captureID: 'CAP-1', currency: 'USD', amountMinor: 10000, refundIDs: ['REF-1'], source: 'capture-auto', environment: 'live' },
    });
    expect(db.rows.get(LOCK)).toMatchObject({ finalOutcome: 'promo_refunded', finalResponse: { status: 409, body: { refundID: 'REF-1', finalized: true } } });
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ ...state.body, replayed: true });
    expect(effects.refund).toHaveBeenCalledTimes(1);
    expect(effects.promo).toHaveBeenCalledTimes(1);
    expect(effects.processor).not.toHaveBeenCalled();
  });

  it('pending, failed, missing id, wrong currency, partial, amount-less, HTTP-error or legacy refund results never carry the proof', async () => {
    const cases: [string, unknown][] = [
      ['pending', receipt({ final: false, pending: true }, { status: 'PENDING' })],
      ['failed', { ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'offline', status: 502 }],
      ['missing id', receipt({}, { id: '' })],
      ['wrong currency', receipt({}, { amount: { value: '100.00', currency_code: 'EUR' } })],
      ['partial amount', receipt({}, { amount: { value: '99.99', currency_code: 'USD' } })],
      ['minimal receipt without amount', receipt({}, { amount: undefined })],
      ['HTTP error body claiming COMPLETED', receipt({ httpStatus: 500 })],
      ['legacy helper result', { ok: true, final: true }],
    ];
    for (const [label, result] of cases) {
      const state = await promoRefund(result);
      expect(state.status, label).toBe(409);
      expect(state.body, label).toMatchObject({ ok: false, code: 'PROMO_LIMIT_EXCEEDED' });
      expect(state.body, label).not.toHaveProperty('refundID');
      expect(state.body, label).not.toHaveProperty('finalized');
      expect((db.rows.get(LOCK) as { finalResponse: { body: Record<string, unknown> } }).finalResponse.body, label).not.toHaveProperty('refundID');
      expect(db.rows.get(`bookings/${ORDER}`), label).not.toHaveProperty('refundID');
      expect(db.rows.get(`bookings/${ORDER}`), label).not.toHaveProperty('fullRefundProof');
      expect(effects.refund, label).toHaveBeenCalledTimes(1);
    }
  });

  it('a valid full receipt ends the order also when the booking could not be marked just now; a booking that was refunded already gets no second refund (2026-12-25)', async () => {
    const failed = await promoRefund(receipt(), () => db.failNextMatching((path, value) => path === `bookings/${ORDER}` && !!value && value.status === 'REFUNDED'));
    expect(failed).toMatchObject({ status: 409, body: { finalized: true, paymentStatus: 'REFUNDED', refundID: expect.any(String) } });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUND_PENDING' });
    const already = await promoRefund(receipt(), () => db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', refundReason: 'operator' }));
    expect(effects.refund).not.toHaveBeenCalled();
    expect(already).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED', finalized: true, closed: true, closedAs: 'refunding' } });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUNDED', refundReason: 'operator' });
    expect(db.rows.get(`bookings/${ORDER}`)).not.toHaveProperty('refundID');
    expect(db.rows.get(`bookings/${ORDER}`)).not.toHaveProperty('fullRefundProof');
  });

  it('ordering (review item C round 2): the webhook proved the full refund BEFORE the auto-refund path ran ⇒ no second refund, and the replay answers the same', async () => {
    const webhookProof = { captureID: 'CAP-1', currency: 'USD', amountMinor: 10000, refundIDs: ['WH-REF-1'], source: 'webhook-authoritative', environment: 'live', provenAtMs: 1 };
    const first = await promoRefund(receipt(), () => db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', refundReason: 'webhook', fullRefundProof: webhookProof }));
    expect(first).toMatchObject({ status: 409, body: { code: 'ORDER_CLOSED', closedAs: 'refunded', finalized: true, paymentStatus: 'REFUNDED' } });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'REFUNDED', fullRefundProof: webhookProof });
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunded', replayed: true, orderID: ORDER, finalized: true, paymentStatus: 'REFUNDED' });
    expect(effects.refund).not.toHaveBeenCalled();
  });
});

describe('capturePaypalOrder — finalized replay surfaces a strict full-refund proof (review item C)', () => {
  const PROMO_BODY = { ok: false, code: 'PROMO_LIMIT_EXCEEDED', error: 'Promo code "EARLY50" reached its usage limit. A manual refund will be issued — operator notified.' };
  const proof = (over: Record<string, unknown> = {}) => ({
    captureID: 'CAP-1', currency: 'USD', amountMinor: 10000, refundIDs: ['WH-REF-1'], source: 'webhook-authoritative', environment: 'live', provenAtMs: 1, ...over,
  });
  function finalizedLock(finalResponse: { status: number; body: Record<string, unknown> }) {
    db.rows.set(LOCK, {
      status: 'captured', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, captureState: 'captured', bookingDurable: true,
      intent: { body: { ...baseBody, promoCode: 'EARLY50' }, uid: null, coupon: null, discountV2: false },
      captureVerified: { captureID: 'CAP-1', amountValue: '100.00', amountMinor: 10000, currency: 'USD', pending: false, payerEmail: 'p@example.invalid', payerName: 'P', orderStatus: 'COMPLETED' },
      finalized: true, finalResponse, claimUntil: 0,
    });
  }

  it('(a) promo-limit record without refundID + matching proof on the booking ⇒ replay carries the terminal refund proof', async () => {
    finalizedLock({ status: 409, body: PROMO_BODY });
    db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', fullRefundProof: proof() });
    const before = JSON.stringify(db.rows.get(LOCK));
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ ...PROMO_BODY, replayed: true, orderID: ORDER, finalized: true, paymentStatus: 'REFUNDED', refundID: 'WH-REF-1' });
    expect(JSON.stringify(db.rows.get(LOCK))).toBe(before); // read-only
    expect(effects.refund).not.toHaveBeenCalled();
    expect(provider.calls).toHaveLength(0);
  });

  it('(b) a proof that does not describe this capture (amountMinor differs) ⇒ closed as "being refunded", never as refunded', async () => {
    finalizedLock({ status: 409, body: PROMO_BODY });
    db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', fullRefundProof: proof({ amountMinor: 9000 }) });
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toMatchObject({ code: 'ORDER_CLOSED', closed: true, closedAs: 'refunding', paymentStatus: 'CAPTURED', replayed: true });
  });

  it('(c) a confirmed record of a booking refunded since is not answered as confirmed; another visitor is not told about the refund', async () => {
    const confirmed = { ok: true, data: { orderID: ORDER, message: 'Booking confirmed.' } };
    finalizedLock({ status: 200, body: confirmed });
    db.rows.set(`bookings/${ORDER}`, { status: 'REFUNDED', fullRefundProof: proof() });
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toMatchObject({ code: 'ORDER_CLOSED', closedAs: 'refunded', paymentStatus: 'REFUNDED', replayed: true });
    const visitor = await call({ orderID: ORDER, reconcile: true }, { cookie });
    expect(visitor.body).toMatchObject({ code: 'ORDER_CLOSED', closed: true, closedAs: 'closed' });
    expect(JSON.stringify(visitor.body)).not.toMatch(/refund/i);
    db.rows.set(`bookings/${ORDER}`, { status: 'CONFIRMED' });
    const active = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    // The answer only names the order's product (2026-12-22, Astra re-review #6).
    expect(active.body).toEqual({ ...confirmed, data: { ...confirmed.data, productType: 'airport_seoul_central' }, replayed: true });
  });

  it('(d) no proof (no booking doc) ⇒ stored promo body replayed unchanged', async () => {
    finalizedLock({ status: 409, body: PROMO_BODY });
    const replay = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ ...PROMO_BODY, replayed: true });
  });
});

describe('capturePaypalOrder — pre-capture refusals never create a record', () => {
  it('cart orders on the single endpoint and missing snapshots are refused before any provider call', async () => {
    db.rows.set(`cart_orders/${ORDER}`, { lines: [] });
    expect((await call(baseBody)).body.code).toBe('CROSS_FLOW_ORDER');
    db.rows.delete(`cart_orders/${ORDER}`); db.rows.delete(`paypal_order_snapshots/${ORDER}`);
    expect((await call(baseBody)).body.code).toBe('NO_ORDER_SNAPSHOT');
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(LOCK)).toBe(false);
  });
});

describe('capturePaypalOrder — a guest order\'s contact on a later recovery (2026-12-22, Astra re-review #5)', () => {
  const booker = { bookerLastName: 'HONG', bookerFirstName: 'GILDONG', bookerEmail: 'booker@example.invalid' };
  it.each([
    ['the browser that ordered, signed out', { cookie }],
    ['another member signed in at that browser', { cookie, authorization: 'Bearer member-b' }],
  ])('paid signed out, saved later by %s → the answer carries no name or e-mail', async (_who, headers) => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call({ ...baseBody, ...booker }, { cookie })).status).toBe(202);
    const later = await call({ orderID: ORDER, reconcile: true }, headers);
    expect(later.status).toBe(200);
    expect(later.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
    expect(JSON.stringify(later.body)).not.toMatch(/payerName|payerEmail|bookerName|bookerEmail|HONG|@/);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'CONFIRMED', bookerName: 'HONG GILDONG' });
  });
  it('the first answer of the request that charged a guest order still shows the payer', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const first = await call({ ...baseBody, ...booker }, { cookie });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ payerEmail: 'payer@example.invalid', bookerName: 'HONG GILDONG', productType: 'airport_seoul_central' });
  });
});

describe('capturePaypalOrder — booker (form) name/email, 2026-12-11 decisions ①·c', () => {
  const booker = { bookerLastName: 'HONG', bookerFirstName: 'GILDONG', bookerEmail: ' Booker@Example.Invalid ' };
  // 2026-12-20: a member's contact data is answered to that member's sign-in only (the cookie alone is not enough).
  const owner = { cookie, authorization: 'Bearer owner-uid' };

  it('cleaned booker fields land next to the unchanged PayPal payer and userEmail; the live answer carries them, the replay record does not', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const first = await call({ ...baseBody, ...booker }, owner);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ payerEmail: 'payer@example.invalid', payerName: 'Pay Er', bookerName: 'HONG GILDONG', bookerEmail: 'booker@example.invalid' });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({
      payerEmail: 'payer@example.invalid', payerName: 'Pay Er', userEmail: 'buyer@example.invalid',
      bookerLastName: 'HONG', bookerFirstName: 'GILDONG', bookerName: 'HONG GILDONG', bookerEmail: 'booker@example.invalid',
    });
    expect(db.rows.get(LOCK).intent.body).toMatchObject({ bookerLastName: 'HONG', bookerFirstName: 'GILDONG', bookerEmail: 'booker@example.invalid' });

    const again = await call(baseBody);
    expect(again.body).toMatchObject({ ok: true, replayed: true });
    expect(JSON.stringify(again.body)).not.toMatch(/booker|HONG|GILDONG/i);
  });

  it('replay uses the saved intent: a retry cannot swap in another booker', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call({ ...baseBody, ...booker })).status).toBe(202);
    const retry = await call({ ...baseBody, bookerLastName: 'EVIL', bookerFirstName: 'SWAP', bookerEmail: 'attacker@example.invalid' }, owner);
    expect(retry.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ bookerName: 'HONG GILDONG', bookerEmail: 'booker@example.invalid' });
    expect(retry.body.data).toMatchObject({ bookerName: 'HONG GILDONG', bookerEmail: 'booker@example.invalid' });
  });

  it('an attempt saved by the previous deploy (no booker keys in its intent) replays with empty booker fields', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call({ ...baseBody, ...booker })).status).toBe(202);
    const lock = db.rows.get(LOCK);
    const { bookerLastName: _l, bookerFirstName: _f, bookerEmail: _e, ...oldBody } = lock.intent.body;
    db.rows.set(LOCK, { ...lock, intent: { ...lock.intent, body: oldBody } });
    const retry = await call({ ...baseBody, ...booker }, owner);
    expect(retry.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ bookerLastName: '', bookerFirstName: '', bookerName: '', bookerEmail: '' });
    expect(retry.body.data).toMatchObject({ bookerName: '', bookerEmail: '' });
  });

  it('dirty input is cleaned at the trust boundary (formula lead, markup, bad email); half a name gives no joined name', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    await call({ ...baseBody, bookerLastName: '=HYPERLINK("x")<b>', bookerFirstName: '', bookerEmail: '=cmd@x.com' });
    // 2026-12-12 (#1570 Fable 꼭 1): 이름 = 이름 글자만 → 괄호·따옴표도 빠진다.
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ bookerLastName: 'HYPERLINK x b', bookerFirstName: '', bookerName: '', bookerEmail: '' });
  });
});

// 2026-12-12 (운영자 결정 C·2·4, 총괄 결정 1): 픽업·도착지 자유 글 — intent 를 얼리기 전에 다듬는다.
describe('capturePaypalOrder — pickup/dropoff text (operator decisions C·2·4)', () => {
  it('links are cleaned before the intent is frozen: intent, booking doc and processor payload hold the same cleaned text, no alert', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const first = await call({ ...baseBody, pickupLocation: 'Lotte Hotel https://evil.example/pay', dropoffLocation: 'www.evil.example Seoul Station' });
    expect(first.status).toBe(200);
    const want = { pickupLocation: 'Lotte Hotel', dropoffLocation: 'Seoul Station' };
    expect(db.rows.get(LOCK).intent.body).toMatchObject(want);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject(want);
    expect((effects.processor.mock.calls.at(-1) as any)[0].payload).toMatchObject(want);
    expect(effects.notifyOperator.mock.calls.filter((c: any[]) => c[0] === 'pickup-check')).toHaveLength(0);
  });

  it('an intent saved by the previous deploy (raw text) is cleaned again on replay', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call({ ...baseBody, pickupLocation: 'Lobby' })).status).toBe(202);
    const lock = db.rows.get(LOCK);
    db.rows.set(LOCK, { ...lock, intent: { ...lock.intent, body: { ...lock.intent.body, pickupLocation: 'Lobby https://evil.example', dropoffLocation: '<b>Gate 3</b>' } } });
    const retry = await call(baseBody);
    expect(retry.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ pickupLocation: 'Lobby', dropoffLocation: 'b Gate 3 /b' });
  });

  it('a link-only pickup is emptied and the operator gets one line with the field name only, never the customer text', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ ...baseBody, pickupLocation: 'https://evil.example/pay' })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ pickupLocation: '' });
    const lines = effects.notifyOperator.mock.calls.filter((c: any[]) => c[0] === 'pickup-check');
    expect(lines).toHaveLength(1);
    expect(String(lines[0][1])).toContain('\ud53d\uc5c5 \uce78 \ub9c1\ud06c \uc9c0\uc6cc\uc9d0');
    expect(String(lines[0][1])).not.toMatch(/evil|https?:/);
  });
});

describe('capturePaypalOrder — an old order that comes back after another order of the same booking was paid (2026-12-22, Astra 3rd review #1)', () => {
  const LATER = 'OFFLINE-SINGLE-2';
  const capLater = newCheckoutCapability();
  const both = checkoutCookie('single', LATER, capLater.secret, { headers: { cookie } }).split(';')[0];
  const approved = { status: 200, body: { id: ORDER, status: 'APPROVED' } };
  function seedLater(paidAtMs: number, productType = 'airport_seoul_central') {
    db.rows.set(`paypal_order_snapshots/${LATER}`, { productType, expectedUSD: '100.00', expectedCurrency: 'USD', recoveryDigest: capLater.digest, ownerUid: 'owner-uid' });
    db.rows.set(`used_paypal_orders/${LATER}`, { finalized: true, captureVerified: { captureID: 'CAP-LATER', verifiedAtMs: paidAtMs } });
  }
  async function lostCharge() {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), createdAt: '2026-12-22T01:00:00.000Z' });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
  }

  it('the second order was paid after this one was made → the check only looks it up: no charge is sent, it stays "checking"', async () => {
    await lostCharge();
    seedLater(Date.parse('2026-12-22T01:05:00.000Z'));
    provider.push({ method: 'GET', reply: approved }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const check = await call({ orderID: ORDER, reconcile: true }, { cookie: both });
    expect(check.status).toBe(202);
    expect(check.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN', orderID: ORDER });
    expect(provider.calls.map((c) => c.method), 'only the lost first charge was ever sent').toEqual(['POST', 'GET']);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(JSON.stringify(effects.alert.mock.calls)).toContain(LATER);
  });

  it('a paid order whose time is unknown counts as later (no second charge on a guess)', async () => {
    await lostCharge();
    seedLater(0);
    provider.push({ method: 'GET', reply: approved }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ orderID: ORDER, reconcile: true }, { cookie: both })).status).toBe(202);
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('an order already captured at PayPal is still recorded (looking up is not refusing)', async () => {
    await lostCharge();
    seedLater(Date.parse('2026-12-22T01:05:00.000Z'));
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const check = await call({ orderID: ORDER, reconcile: true }, { cookie: both });
    expect(check.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'CONFIRMED' });
  });

  it.each([
    ['paid before this order was made', Date.parse('2026-12-22T00:30:00.000Z'), 'airport_seoul_central'],
    ['paid for another product', Date.parse('2026-12-22T01:05:00.000Z'), 'charter_dmz'],
  ])('another order %s does not stop the check from finishing this charge', async (_case, paidAt, product) => {
    await lostCharge();
    seedLater(paidAt, product);
    provider.push({ method: 'GET', reply: approved }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ orderID: ORDER, reconcile: true }, { cookie: both })).status).toBe(200);
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'POST']);
  });
});

describe('capturePaypalOrder — a guest order asked again carries no amount (2026-12-22, Astra 3rd review #2)', () => {
  it('a guest order: the first answer shows the amount, a later check of the same order does not', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const first = await call(baseBody);
    expect(first.body.data).toMatchObject({ amount: '100.00' });
    const again = await call({ orderID: ORDER, reconcile: true });
    expect(again.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
    expect(again.body.data).not.toHaveProperty('amount');
  });

  it('a guest order saved by a later check (its first answer was lost) carries no amount', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call(baseBody)).status).toBe(202);
    const later = await call({ orderID: ORDER, reconcile: true });
    expect(later.status).toBe(200);
    expect(later.body.data).not.toHaveProperty('amount');
  });

  it('a member order keeps its amount for the member', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody, { cookie, authorization: 'Bearer owner-uid' })).status).toBe(200);
    const again = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(again.body.data).toMatchObject({ amount: '100.00' });
  });
});

describe('capturePaypalOrder — Astra final review (c25073c): a check that may not charge, and guest answers', () => {
  const LATER = 'OFFLINE-SINGLE-2';
  const capLater = newCheckoutCapability();
  const both = checkoutCookie('single', LATER, capLater.secret, { headers: { cookie } }).split(';')[0];
  const approved = { status: 200, body: { id: ORDER, status: 'APPROVED' } };
  async function lostCharge() {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), createdAt: '2026-12-22T01:00:00.000Z' });
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
  }

  it('#1 a check the screen marks "look up only" (the order came back from a record) never sends the charge', async () => {
    await lostCharge();
    provider.push({ method: 'GET', reply: approved }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const check = await call({ orderID: ORDER, reconcile: true, lookupOnly: true });
    expect(check.status).toBe(202);
    expect(provider.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it('#1 the later order is paid but its payment record is missing: its booking\'s capture number counts, the charge is not sent', async () => {
    await lostCharge();
    db.rows.set(`paypal_order_snapshots/${LATER}`, { productType: 'airport_seoul_central', expectedUSD: '100.00', expectedCurrency: 'USD', recoveryDigest: capLater.digest, ownerUid: 'owner-uid' });
    db.rows.set(`bookings/${LATER}`, { status: 'CONFIRMED', captureID: 'CAP-LATER' });
    provider.push({ method: 'GET', reply: approved }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ orderID: ORDER, reconcile: true }, { cookie: both })).status).toBe(202);
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('#1 looking up only an order whose charge was never sent and that PayPal shows approved closes it (nothing was charged)', async () => {
    provider.push({ method: 'GET', reply: approved });
    const attempt = { recovering: true, lock: { captureState: 'none' }, ref: null, claimToken: 'x' };
    const result = await reconcileCapture({ attempt, orderID: ORDER, baseUrl: 'https://paypal.invalid', accessToken: 't', postCapture: vi.fn(), forbidPost: true });
    expect(result).toMatchObject({ state: 'not_captured', reason: 'approved-never-charged' });
  });

  it('#5 a guest order\'s refund told to a later check carries no refund number or refund words, and still ends the order', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    db.rows.set(LOCK, {
      status: 'captured', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, captureState: 'captured', bookingDurable: true,
      intent: { body: { ...baseBody, promoCode: 'EARLY50' }, uid: null, coupon: null, discountV2: false },
      captureVerified: { captureID: 'CAP-1', amountValue: '100.00', amountMinor: 10000, currency: 'USD', pending: false, payerEmail: 'p@example.invalid', payerName: 'P', orderStatus: 'COMPLETED' },
      finalized: true, claimUntil: 0,
      finalResponse: { status: 409, body: { ok: false, code: 'PROMO_LIMIT_EXCEEDED', error: 'Promo code "EARLY50" reached its usage limit. Your payment has been refunded.', orderID: ORDER, finalized: true, paymentStatus: 'REFUNDED', refundID: 'R-1' } },
    });
    const check = await call({ orderID: ORDER, reconcile: true });
    expect(check.status).toBe(409);
    expect(check.body).toMatchObject({ code: 'PROMO_LIMIT_EXCEEDED', finalized: true, closed: true, orderID: ORDER });
    expect(JSON.stringify(check.body)).not.toMatch(/R-1|refund|EARLY50|REFUNDED/i);
  });

  it('#6 a guest order read back from the record (its first answer finished during the check) has no amount', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, { ...db.rows.get(`paypal_order_snapshots/${ORDER}`), ownerUid: null });
    const finalizedNow = {
      status: 'captured', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, captureState: 'captured', bookingDurable: true, claimUntil: 0,
      finalized: true, finalResponse: { status: 200, body: { ok: true, finalized: true, data: { orderID: ORDER, amount: '100.00', currency: 'USD', payerEmail: 'p@example.invalid' } } },
    };
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { db.rows.set(LOCK, finalizedNow); return provider.impl(url, init); });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const check = await call({ orderID: ORDER, reconcile: true });
    expect(check.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
    expect(check.body.data).not.toHaveProperty('amount');
    expect(JSON.stringify(check.body)).not.toContain('p@example.invalid');
  });
});

describe('capturePaypalOrder — Astra extra review (36fd979): who sees an order\'s details', () => {
  it('#2 member A\'s order checked by member B on the same browser: no amount, name or e-mail', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody, { cookie, authorization: 'Bearer owner-uid' })).status).toBe(200);
    const other = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer member-b' });
    expect(other.body).toMatchObject({ ok: true, finalized: true, data: { orderID: ORDER } });
    expect(JSON.stringify(other.body)).not.toMatch(/100\.00|payer@example|Pay Er/);
    const own = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer owner-uid' });
    expect(own.body.data).toMatchObject({ amount: '100.00' });
  });
  it('#2 member A\'s refunded order checked by member B: no refund number or refund words, the order still ends', async () => {
    db.rows.set(LOCK, {
      status: 'captured', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`, captureState: 'captured', bookingDurable: true, claimUntil: 0,
      intent: { body: { ...baseBody, promoCode: 'EARLY50' }, uid: 'owner-uid', coupon: null, discountV2: false },
      captureVerified: { captureID: 'CAP-1', amountValue: '100.00', amountMinor: 10000, currency: 'USD', pending: false, payerEmail: 'p@example.invalid', payerName: 'P', orderStatus: 'COMPLETED' },
      finalized: true,
      finalResponse: { status: 409, body: { ok: false, code: 'PROMO_LIMIT_EXCEEDED', error: 'Your payment has been refunded.', orderID: ORDER, finalized: true, paymentStatus: 'REFUNDED', refundID: 'R-1' } },
    });
    const other = await call({ orderID: ORDER, reconcile: true }, { cookie, authorization: 'Bearer member-b' });
    expect(other.body).toMatchObject({ closed: true, finalized: true });
    expect(JSON.stringify(other.body)).not.toMatch(/R-1|refund|REFUNDED/i);
  });
  // #1 on the server: a member signed in when the charge request is sent counts as the payer (2026-12-20 rule, kept); the screen
  //   hides a guest's result from them (payment-record-client-20261222.test.tsx, Astra extra review #1).
});

describe('2026-12-22: an order under staff review never tells the browser its PayPal capture number', () => {
  // The checkout cookie proves the browser, not the person: whoever uses the browser next gets the same answer.
  const askers: [string, Record<string, string>][] = [
    ['the next visitor on this browser (nobody signed in)', { cookie }],
    ['another member on this browser', { cookie, authorization: 'Bearer member-b' }],
    ["the order's own member", { cookie, authorization: 'Bearer owner-uid' }],
  ];
  it.each(askers)('first answer and later checks: %s', async (_who, headers) => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '90.00') } });
    const first = await call(baseBody, { cookie, authorization: 'Bearer owner-uid' });
    expect(first.body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW', orderID: ORDER });
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '90.00') } });
    const later = await call({ orderID: ORDER, reconcile: true }, headers);
    expect(later.body).toMatchObject({ bookingStatus: 'PAYMENT_REVIEW', paymentStatus: 'CAPTURED', retryable: false, orderID: ORDER });
    expect(JSON.stringify([first.body, later.body])).not.toContain('CAP-1');
    // The operator still has it.
    expect(db.rows.get(`payment_reviews/${ORDER}`)).toMatchObject({ captureID: 'CAP-1' });
  });
});

describe('2026-12-22 Astra check of 6ac3833: what another visitor still gets', () => {
  it('drops the PayPal capture number; keeps the order number (the browser sent it) and the closed mark (a new payment may start)', async () => {
    const { withoutOrderDetails } = await import('../../api/_shared/payment-fulfillment-recovery.js');
    const review = withoutOrderDetails({ ok: true, finalized: false, bookingStatus: 'PAYMENT_REVIEW', orderID: 'O-1', captureID: 'CAP-1', paymentCaptured: true });
    expect(review).not.toHaveProperty('captureID');
    expect(review.orderID).toBe('O-1');
    const final = withoutOrderDetails({ ok: true, data: { orderID: 'O-1', captureID: 'CAP-1', amount: '1.00' } });
    expect(final.data).not.toHaveProperty('captureID');
    const closed = withoutOrderDetails({ ok: false, finalized: true, code: 'PROMO_LIMIT_EXCEEDED', paymentStatus: 'REFUNDED', refundID: 'R-1', orderID: 'O-1' });
    expect(closed).toMatchObject({ closed: true, orderID: 'O-1' });
    expect(closed).not.toHaveProperty('refundID');
  });
});

describe('capturePaypalOrder — the operator closed the day after the order was made (day-blocks.js, 2026-12-23)', () => {
  const block = (date: string, vehicle = '') => db.rows.set('calendar_blocks/b1', { date, vehicle });
  const lookup = (status: string) => provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status } } });
  it('nothing is charged: no capture request, no booking, the order is closed and the reason is told', async () => {
    seed(db, { productType: 'charter_multi_day', durationDays: 3, dateEnd: '2026-12-03' });
    block('2026-12-02'); // a day in the middle of the trip
    lookup('APPROVED');
    const out = await call(baseBody);
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', paymentStatus: 'NOT_CAPTURED', preCaptureCode: 'DATE_UNAVAILABLE' });
    expect(provider.calls.map((x) => x.method)).toEqual(['GET']);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    expect(db.rows.get(LOCK)).toMatchObject({ status: 'void_not_captured', reason: 'DATE_UNAVAILABLE' });
    expect(effects.processor).not.toHaveBeenCalled();
  });
  it('an order that names only the booking date (time slots) is checked too, also when only the seat record has it', async () => {
    block('2026-12-05');
    for (const extra of [{ dateStart: null, bookingDate: '2026-12-05' }, { dateStart: null, slotBooking: { tourId: 't', tourSlotId: 's', bookingDate: '2026-12-05', slotCapacity: 7, passengers: 2 } }]) {
      db.rows.delete(LOCK);
      seed(db, extra);
      lookup('APPROVED');
      expect((await call(baseBody)).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'DATE_UNAVAILABLE' });
    }
    expect(provider.calls.map((x) => x.method)).toEqual(['GET', 'GET']);
  });
  it('a first try without an answer is never charged again and never called unpaid, however long ago it was', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
    block('2026-12-01');
    lookup('APPROVED');
    const early = await call({ ...baseBody, reconcile: true });
    expect(early.status).toBe(202);
    expect(early.body).toMatchObject({ paymentStatus: 'CAPTURE_UNKNOWN' });
    db.rows.set(LOCK, { ...db.rows.get(LOCK), capturePostedAtMs: Date.now() - 11 * 60_000 });
    lookup('APPROVED');
    const later = await call({ ...baseBody, reconcile: true });
    expect(later.status).toBe(202);
    expect(later.body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', paymentStatus: 'CAPTURE_UNKNOWN' });
    expect(db.rows.get(LOCK).status).not.toBe('void_not_captured');
    // The first charge lands late: the money is matched to its booking, and the operator hears that the day is closed.
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ ...baseBody, reconcile: true })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'CONFIRMED' });
    expect(provider.calls.map((x) => x.method)).toEqual(['POST', 'GET', 'GET', 'GET']);
  });
  it('PayPal itself closed the order (VOIDED) → it ends as not charged', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
    block('2026-12-01');
    lookup('VOIDED');
    expect((await call({ ...baseBody, reconcile: true })).body).toMatchObject({ code: 'PAYMENT_NOT_CAPTURED' });
  });
  it('the same repeat check on an open day still finishes the charge', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
    lookup('APPROVED');
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call({ ...baseBody, reconcile: true })).status).toBe(200);
  });
  it('a block for one car only, or on another day, changes nothing', async () => {
    db.rows.set('calendar_blocks/b1', { date: '2026-12-01', vehicle: 'staria' });
    db.rows.set('calendar_blocks/b2', { date: '2026-12-02' });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody)).status).toBe(200);
    expect(effects.alert).not.toHaveBeenCalled();
  });
  it('already charged: the booking stays confirmed and the operator is told once', async () => {
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call(baseBody)).status).toBe(202);
    block('2026-12-01');
    provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '100.00') } });
    const out = await call({ ...baseBody, reconcile: true });
    expect(out.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ status: 'CONFIRMED', captureID: 'CAP-1' });
    const alerts = (effects.alert.mock.calls as unknown as Array<[{ key: string }]>).map(([a]) => a.key);
    expect(alerts.filter((key) => key === `day-blocked-after-capture-${ORDER}`)).toHaveLength(1);
  });
  it('the calendar cannot be read: the sale goes on as before', async () => {
    const collection = db.db.collection;
    db.db.collection = (name: string) => { if (name === 'calendar_blocks') throw new Error('calendar down'); return collection(name); };
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await call(baseBody)).status).toBe(200);
  });
});
