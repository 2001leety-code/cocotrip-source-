/**
 * 2026-12-22 payment record (KNOWN-RISKS §14 ways 1–3): this browser already PAID for the same product → createPaypalOrder asks
 *   once (409 ALREADY_PAID_SAME) instead of opening a second PayPal order. It never blocks: the ack it hands out creates the order.
 *   An unresolved earlier order still blocks first (PAYMENT_RECOVERY_PENDING). Handlers run for real, fully offline
 *   (memory Firestore, scripted PayPal); the paid state is made by the real capture handler wherever it matters.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, type MemoryDb, type Row } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie, paidSameAck } from '../../api/_shared/payment-fulfillment-recovery.js';

const effects = vi.hoisted(() => ({
  store: { db: null as MemoryDb | null },
  slotAcquire: vi.fn(async () => ({ ok: true })), slotRelease: vi.fn(async () => ({ ok: true })),
  capacity: vi.fn(async () => ({ ok: true, capacity: 7, priceModifierKrw: 0 })),
  processor: vi.fn(), promo: vi.fn(), refund: vi.fn(), alert: vi.fn(async () => {}), notifyOperator: vi.fn(async () => {}),
}));
// 이 시험은 DMZ 를 파는 상태를 본다(2026-12-23 새 예약 멈춤과 따로).
vi.mock('../../api/_shared/sales-pause.js', async (original) => ({ ...(await original() as object), isSalesPaused: () => false }));
vi.mock('firebase-admin/firestore', async () => {
  const { TS } = await import('./helpers/payment-recovery-fixture');
  return { FieldValue: { serverTimestamp: () => TS } };
});
// The bearer token IS the uid here; no Authorization header = not signed in.
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token, email: `${token}@example.invalid` }) }) }));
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
  acquireSlotLock: effects.slotAcquire, releaseSlotLock: effects.slotRelease, fetchServerSlotCapacity: effects.capacity,
}));

import createHandler from '../../api/createPaypalOrder.js';
import captureHandler from '../../api/capturePaypalOrder.js';

const PAID = 'OFFLINE-PAID-1';
const PAID2 = 'OFFLINE-PAID-2';
const NEW = 'OFFLINE-NEW-1';
const PRODUCT = 'charter_seoul_city';
const A = 'member-a';
const B = 'member-b';
const capA = newCheckoutCapability();
const capB = newCheckoutCapability();
const orderBody = { productType: PRODUCT, passengers: 2, dateStart: '2027-03-05', dateEnd: '2027-03-05', pickupTime: '09:00', durationDays: 1, language: 'en' };
const bearer = (uid: string) => ({ authorization: `Bearer ${uid}` });
/** Cookie header holding the given entries, newest first (as checkoutCookie writes it). */
function cookieOf(...entries: [string, { secret: string }][]) {
  let header = '';
  for (const [orderID, capability] of [...entries].reverse()) {
    header = checkoutCookie('single', orderID, capability.secret, header ? { headers: { cookie: header } } : null).split(';')[0];
  }
  return header;
}

type Handler = (req: unknown, res: unknown) => Promise<unknown>;
async function call(handler: unknown, body: Row, headers: Record<string, string> = {}) {
  const res = fakeRes();
  await (handler as Handler)({ method: 'POST', url: '/api/x', body, headers }, res);
  return res.state;
}
let db: ReturnType<typeof memoryDb>;
let provider: ReturnType<typeof providerFetch>;
const posts = () => provider.calls.filter((c) => c.method === 'POST').length;
const seedOrder = (id: string, capability: { digest: string }, extra: Row = {}) => db.rows.set(`paypal_order_snapshots/${id}`, {
  productType: PRODUCT, expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350, vehicle: null, passengers: 2,
  dateStart: '2027-03-01', dateEnd: '2027-03-01', slotBooking: null, appliedDiscount: null, recoveryDigest: capability.digest, ownerUid: null, ...extra,
});
/** Real capture of a seeded order with its cookie → booking saved by the capture handler. */
async function payFor(id: string, cookie: string, headers: Record<string, string> = {}) {
  provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(id, '100.00', `CAP-${id}`) } });
  const out = await call(captureHandler, { orderID: id, product: PRODUCT, paxCount: 2, userEmail: 'a@example.invalid', language: 'en' }, { cookie, ...headers });
  expect(out.status).toBe(200);
  expect((db.rows.get(`bookings/${id}`) as Row).captureID).toBeTruthy();
}
/** createPaypalOrder; its PayPal reply is offered only for this call (an answer without a PayPal order leaves nothing queued). */
async function create(body: Row, headers: Record<string, string>) {
  const own = providerFetch([{ method: 'POST', reply: { status: 201, body: { id: NEW, status: 'CREATED' } } }]);
  vi.stubGlobal('fetch', own.impl);
  try { return await call(createHandler, { ...orderBody, ...body }, headers); }
  finally { provider.calls.push(...own.calls); vi.stubGlobal('fetch', provider.impl); }
}
const ask = { askPaidSame: true };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T03:00:00Z'));
  vi.clearAllMocks();
  db = memoryDb();
  effects.store.db = db.db;
  provider = providerFetch([]);
  vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('createPaypalOrder — same product already paid in this browser is asked once', () => {
  it('ways 1–3: after a finished payment the same cookie and product is asked — no PayPal order, nothing in the answer names the order', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    await payFor(PAID, cookie);
    const before = posts();
    const out = await create(ask, { cookie });
    expect(out.status).toBe(409);
    // Astra #1: a guest order has no member to prove — the bare question, no service date.
    expect(out.body).toMatchObject({ ok: false, code: 'ALREADY_PAID_SAME', dates: [], refundPending: false });
    expect(out.body!.ack).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(out.body)).not.toContain(PAID);
    expect(posts()).toBe(before); // no PayPal order was created
    expect(db.rows.has(`paypal_order_snapshots/${NEW}`)).toBe(false);
  });

  it('"book one more" with the ack creates the order once; a payment finished in between changes the ack → asked again', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    await payFor(PAID, cookie);
    const first = await create(ask, { cookie });
    const ack = first.body!.ack as string;
    // another payment of the same product finished meanwhile (second cookie entry)
    const cookie2 = cookieOf([PAID2, capB], [PAID, capA]);
    seedOrder(PAID2, capB);
    await payFor(PAID2, cookie2);
    const again = await create({ ...ask, paidSameAck: ack }, { cookie: cookie2 });
    expect(again.status).toBe(409);
    expect(again.body!.ack).not.toBe(ack);
    const ok = await create({ ...ask, paidSameAck: again.body!.ack }, { cookie: cookie2 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, data: { orderID: NEW } });
    // a wrong or foreign ack is just another question
    expect((await create({ ...ask, paidSameAck: 'f'.repeat(64) }, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME' });
    expect((await create({ ...ask, paidSameAck: paidSameAck('airport_seoul_central', [{ orderID: PAID, secret: capA.secret }]) }, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME' });
  });

  it('just before the booking is saved the order is still blocked (existing rule); right after it, asked', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    // charge posted, booking not yet saved: the attempt record is unresolved
    db.rows.set(`used_paypal_orders/${PAID}`, { status: 'pending', flow: 'single', intent: { body: {} }, captureState: 'posted' });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: PAID });
    // booking and "saved" mark land together (persistBookingsAtomically) → asked
    db.rows.set(`used_paypal_orders/${PAID}`, { status: 'captured', flow: 'single', intent: { body: {} }, captureState: 'captured', bookingDurable: true });
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01', uid: null });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME' });
  });

  it('an unresolved order in the 5th cookie entry blocks before any paid question', async () => {
    const others = [1, 2, 3].map((n) => [`OFFLINE-X-${n}`, newCheckoutCapability()] as [string, { secret: string; digest: string }]);
    const pendingCap = newCheckoutCapability();
    const cookie = cookieOf([PAID, capA], ...others, ['OFFLINE-PENDING', pendingCap]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01' });
    seedOrder('OFFLINE-PENDING', pendingCap, { productType: 'airport_seoul_central' });
    db.rows.set('used_paypal_orders/OFFLINE-PENDING', { status: 'pending', flow: 'single', intent: { body: {} }, captureState: 'unknown' });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'PAYMENT_RECOVERY_PENDING', orderID: 'OFFLINE-PENDING' });
  });

  it('a paid booking without an attempt record is still asked', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01' });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME' });
  });

  it.each([['REFUND_PENDING'], ['CANCELING'], ['REFUND_UNKNOWN'], ['REFUND_FAILED']])('%s is asked, with the refund line for the member', async (status) => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA, { ownerUid: A });
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status, productType: PRODUCT, tourDate: '2027-03-01', uid: A });
    expect((await create(ask, { cookie, ...bearer(A) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', refundPending: true });
  });

  it('Astra #1: a guest order in a shared browser never shows its date or refund state, signed in or not', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'REFUND_PENDING', productType: PRODUCT, tourDate: '2027-03-01' });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [], refundPending: false });
    expect((await create(ask, { cookie, ...bearer(B) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [], refundPending: false });
  });

  it('Astra #1: a guest order paid by a member who signed in to pay shows facts only to that member', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01', uid: A });
    expect((await create(ask, { cookie, ...bearer(A) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: ['2027-03-01'] });
    expect((await create(ask, { cookie, ...bearer(B) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [] });
    expect((await create(ask, { cookie })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [] });
  });

  it('another member does not learn that a refund is being checked', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA, { ownerUid: A });
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'REFUND_PENDING', productType: PRODUCT, tourDate: '2027-03-01', uid: A });
    expect((await create(ask, { cookie, ...bearer(B) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', refundPending: false, dates: [] });
    expect((await create(ask, { cookie, ...bearer(A) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', refundPending: true, dates: ['2027-03-01'] });
  });

  it.each([['REFUNDED'], ['CANCELLED'], ['CANCELED']])('a finished %s order is not asked', async (status) => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status, productType: PRODUCT, tourDate: '2027-03-01' });
    expect((await create(ask, { cookie })).status).toBe(200);
  });

  it('not asked: another product, an old screen (no flag), no cookie, a cookie of another browser, a booking without a capture number', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01' });
    expect((await create({ ...ask, productType: 'charter_dmz' }, { cookie })).status).toBe(200);
    expect((await create({}, { cookie })).status).toBe(200);
    expect((await create(ask, {})).status).toBe(200);
    expect((await create(ask, { cookie: cookieOf([PAID, capB]) })).status).toBe(200);
    db.rows.set(`bookings/${PAID}`, { status: 'CONFIRMED', productType: PRODUCT, tourDate: '2027-03-01' });
    expect((await create(ask, { cookie })).status).toBe(200);
  });

  it('the AI planner is never asked (it keeps its own record and hold rules)', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA, { productType: 'ai_planner_full' });
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: 'ai_planner_full' });
    const { findPaidSameProduct } = await import('../../api/_shared/payment-fulfillment-recovery.js');
    expect(await findPaidSameProduct({ db: db.db, req: { headers: { cookie } }, productType: 'ai_planner_full', verifiedUid: null, canAsk: true, ack: '' })).toBeNull();
    expect(await findPaidSameProduct({ db: db.db, req: { headers: { cookie } }, productType: 'ai-planner-full', verifiedUid: null, canAsk: true, ack: '' })).toBeNull();
  });

  it('a member\'s order: the service date only for that member — another member or no sign-in gets the question without it', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA, { ownerUid: A });
    await payFor(PAID, cookie, bearer(A));
    expect((await create(ask, { cookie, ...bearer(A) })).body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: ['2027-03-01'] });
    for (const headers of [{ cookie, ...bearer(B) }, { cookie }]) {
      const out = await create(ask, headers);
      expect(out.body).toMatchObject({ code: 'ALREADY_PAID_SAME', dates: [], refundPending: false });
      expect(JSON.stringify(out.body)).not.toContain(PAID);
      expect(JSON.stringify(out.body)).not.toContain('2027-03-01');
    }
  });

  it('storage that cannot be read → no order (fail closed, retry is safe)', async () => {
    const cookie = cookieOf([PAID, capA]);
    seedOrder(PAID, capA);
    db.rows.set(`bookings/${PAID}`, { captureID: 'CAP-1', status: 'CONFIRMED', productType: PRODUCT });
    const realCollection = db.db.collection;
    db.db.collection = (name: string) => (name === 'bookings' ? { doc: () => ({ get: async () => { throw new Error('offline read failure'); } }) } as never : realCollection(name));
    const out = await create(ask, { cookie });
    db.db.collection = realCollection;
    expect(out.status).toBe(503);
    expect(out.body).toMatchObject({ code: 'RECOVERY_CHECK_UNAVAILABLE' });
    expect(posts()).toBe(0);
  });
});
