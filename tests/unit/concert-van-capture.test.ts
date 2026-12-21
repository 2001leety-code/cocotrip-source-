/**
 * capturePaypalOrder + concert private van: the booking document and the processor payload come from the order snapshot,
 * whatever the capture request says. Everything external is faked (same set-up as payment-recovery-capture-single).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, type MemoryDb } from './helpers/payment-recovery-fixture';
import { HOTEL, PHONE, RETURN, ROUND, vanBooking, type VanCode } from './helpers/concert-van-fixture';
import { newCheckoutCapability, checkoutCookie } from '../../api/_shared/payment-fulfillment-recovery.js';

const effects = vi.hoisted(() => ({ store: { db: null as MemoryDb | null }, processor: vi.fn(), duringLogin: vi.fn(), coupons: vi.fn(() => false), notifyOperator: vi.fn(async () => {}), concerts: null as unknown }));
vi.mock('../../api/_shared/concert-list.js', () => ({ loadConcerts: () => effects.concerts }));
vi.mock('firebase-admin/firestore', async () => {
  const { TS } = await import('./helpers/payment-recovery-fixture');
  return { FieldValue: { serverTimestamp: () => TS } };
});
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token, email: `${token}@signed-in.invalid` }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => { effects.duringLogin(); return { accessToken: 'tok', baseUrl: 'https://paypal.invalid' }; }, resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => effects.store.db }));
vi.mock('../../api/_shared/global-promo.js', () => ({ incrementGlobalPromoUsage: vi.fn(async () => ({ ok: true })), KNOWN_GLOBAL_PROMO_CODES: [] }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: vi.fn(async () => ({ ok: true, final: true })) }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: effects.processor }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: effects.notifyOperator }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/feature-flag.js', () => ({ featureEnabled: () => effects.coupons() }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));

import handler from '../../api/capturePaypalOrder.js';

const ORDER = 'OFFLINE-VAN-1';
const cap = newCheckoutCapability();
const cookie = checkoutCookie('single', ORDER, cap.secret).split(';')[0];
/** What a tampered or simply old screen might send: every trip field is wrong. */
const LIES = {
  orderID: ORDER, product: 'charter_busan', tourDate: '2030-05-05', tourTime: '03:00', pickupTime: '03:00', pickupLocation: 'Wrong place', dropoffLocation: 'https://example.invalid/wrong',
  paxCount: 1, vehicleType: 'bus', customerPhone: '+99 999 999 9999', memo: 'Tour: Wrong | Notes: wrong venue', itineraryData: { wizard: { pickupTime: '03:00' } },
  airport: { terminal: 'T1', flightNumber: 'XX999' }, concertVan: { venue: 'Wrong venue' }, userEmail: 'buyer@example.invalid', language: 'ja',
  marketingConsent: true, marketingConsentAt: '2026-12-25T03:00:00.000Z', // this screen never asks for it
};

/** The show of vanBooking() as it stands in the concert list. */
const SHOW = { id: 'fx', venueKey: 'gocheok-sky-dome', dates: ['2027-01-02'], startTimes: { '2027-01-02': '18:00' }, shuttleAvailable: true };
let db: ReturnType<typeof memoryDb>;
let provider: ReturnType<typeof providerFetch>;
function seed(code: VanCode, extra: Record<string, unknown> = {}) {
  const { tourTime, pickupTime, pickupLocation, dropoffLocation, customerPhone, concertVan } = vanBooking(code);
  db.rows.set(`paypal_order_snapshots/${ORDER}`, {
    productType: code, expectedUSD: '74.00', expectedKRW: 100_000, expectedCurrency: 'USD', usdRate: 1350, vehicle: 'staria', passengers: 4, durationDays: null,
    dateStart: '2027-01-02', dateEnd: '2027-01-02', slotBooking: null, recoveryDigest: cap.digest, ownerUid: null, ownerEmail: '',
    tourTime, pickupTime, pickupLocation, dropoffLocation, customerPhone, concertVan, ...extra,
  });
}
async function call(body: Record<string, unknown> = LIES, headers: Record<string, string> = {}) {
  const res = fakeRes();
  await handler({ method: 'POST', body, headers: { cookie, ...headers } }, res);
  return res.state;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-25T12:00:00+09:00')); // the show is on 2 January 2027: booking is open
  effects.coupons.mockReturnValue(false);
  effects.concerts = [SHOW];
  db = memoryDb();
  effects.store.db = db.db;
  provider = providerFetch([]);
  vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
});

afterEach(() => { vi.useRealTimers(); });

const expectedDoc = (code: VanCode) => ({ ...vanBooking(code), paxCount: 4, amountUSD: '74.00', amountKRW: 100_000 });

describe.each([RETURN, ROUND] as const)('%s', (code) => {
  it('booking document = snapshot, not the capture request', async () => {
    seed(code);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    for (const when of ['first answer', 'asked again, e.g. after a reload']) {
      const { status, body } = await call();
      expect(status, when).toBe(200);
      expect(JSON.stringify(body), `${when}: no concert, hotel or phone in any answer, whoever asks (the browser that ordered knows them)`).not.toMatch(/concertVan|Fixture|Gocheok|2027|\+\d/);
    }
    const doc = db.rows.get(`bookings/${ORDER}`)!;
    expect(doc).toMatchObject(expectedDoc(code));
    expect(JSON.stringify(doc)).not.toMatch(/Wrong|wrong|999 999|XX999|03:00|2030/);
    expect(doc.pickupTime).toBe(code === RETURN ? '' : '14:30');
    const { payload } = effects.processor.mock.calls[0][0];
    expect(payload).toMatchObject({ product: code, tourDate: '2027-01-02', paxCount: 4, memo: '', airport: null, itineraryData: null, customerPhone: PHONE });
    expect([payload.pickupLocation, payload.dropoffLocation]).toContain(HOTEL);
    expect(effects.notifyOperator, 'no "link removed" alert about text we never used').not.toHaveBeenCalled();
  });

  it('a retry after a failed write gives the same booking', async () => {
    seed(code);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    for (let i = 0; i < 3; i++) db.failNext('bookings/');
    expect((await call()).status).toBe(202);
    expect((await call({ ...LIES, memo: 'other', tourDate: '2031-01-01' })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject(expectedDoc(code));
    expect(provider.calls).toHaveLength(1);
  });

  // 24 h before: return = the 18:00 show, round trip = the 14:30 pickup, both 2 January KST.
  const line = Date.parse(code === RETURN ? '2027-01-01T18:00:00+09:00' : '2027-01-01T14:30:00+09:00');
  const at = (ms: number) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(ms); };
  // Before an order is closed for good PayPal is asked once whether it was paid after all.
  const notPaidYet = () => provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
  const asked = () => provider.calls.map((c) => c.method);

  it('approved in time but confirmed after booking closed → not charged, no booking; at the line it still goes through', async () => {
    seed(code);
    at(line + 1);
    notPaidYet();
    expect(await call()).toMatchObject({ status: 409, body: { code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'BOOKING_CLOSED' } });
    expect(asked(), 'PayPal was never asked to take money').toEqual(['GET']);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
    // The guest whose first answer got lost asks again: the same reason, not "start a new payment".
    expect(await call({ orderID: ORDER, reconcile: true })).toMatchObject({ status: 409, body: { code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'BOOKING_CLOSED' } });

    db = memoryDb();
    effects.store.db = db.db;
    seed(code);
    at(line);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    expect((await call()).status).toBe(200);
  });

  it('booking closes while we wait for PayPal → not charged', async () => {
    seed(code);
    at(line - 1000);
    effects.duringLogin.mockImplementationOnce(() => { vi.setSystemTime(line + 1000); });
    notPaidYet();
    expect(await call()).toMatchObject({ status: 409, body: { preCaptureCode: 'BOOKING_CLOSED' } });
    expect(asked()).toEqual(['GET']);
  });

  it('booking closes while the coupon is being reserved → not charged, and the coupon is free again', async () => {
    const coupon = 'users/guest/coupons/cp1';
    const withCoupon = () => call({ ...LIES, couponDocId: 'cp1', couponUserId: 'guest' }, { authorization: 'Bearer guest' });
    effects.coupons.mockReturnValue(true);
    for (const closes of [true, false]) {
      db = memoryDb();
      effects.store.db = db.db;
      seed(code, { ownerUid: 'guest' });
      db.rows.set(coupon, { isUsed: false });
      at(line - 1000);
      let reserved = false;
      db.failNextMatching((path, value) => { if (path === coupon && value?.isUsed === true) { reserved = true; if (closes) vi.setSystemTime(line + 1000); } return false; });
      provider.calls.length = 0;
      if (closes) notPaidYet(); else provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
      const answer = await withCoupon();
      expect(reserved, 'the coupon step ran').toBe(true);
      expect(answer).toMatchObject(closes ? { status: 409, body: { code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: 'BOOKING_CLOSED' } } : { status: 200 });
      expect(asked()).toEqual([closes ? 'GET' : 'POST']);
      expect(db.rows.get(coupon)).toMatchObject({ isUsed: !closes });
      expect(db.rows.has(`bookings/${ORDER}`)).toBe(!closes);
    }
  });

  it('closing the order fails, then PayPal does not answer → a later check still closes it and frees the coupon', async () => {
    const coupon = 'users/guest/coupons/cp1';
    const guest = { authorization: 'Bearer guest' };
    effects.coupons.mockReturnValue(true);
    seed(code, { ownerUid: 'guest', appliedDiscount: { kind: 'percent', couponDocId: 'cp1' } });
    db.rows.set(coupon, { isUsed: false });
    at(line - 1000);
    db.failNextMatching((path, value) => { if (path === coupon && value?.isUsed === true) vi.setSystemTime(line + 1000); return false; });
    db.failNextMatching((path, value) => path === coupon && value?.isUsed === false);
    notPaidYet();
    expect(await call(LIES, guest)).toMatchObject({ status: 202 });
    expect(db.rows.get(coupon)).toMatchObject({ isUsed: true });
    at(line + 600_000); // the first request's claim has run out
    provider.push({ method: 'GET', throwName: 'TimeoutError' });
    expect(await call({ orderID: ORDER, reconcile: true }, guest)).toMatchObject({ status: 202 });
    at(line + 1_200_000);
    notPaidYet();
    expect(await call({ orderID: ORDER, reconcile: true }, guest)).toMatchObject({ status: 409, body: { preCaptureCode: 'BOOKING_CLOSED' } });
    expect(db.rows.get(coupon)).toMatchObject({ isUsed: false });
    expect(asked(), 'never charged').toEqual(['GET', 'GET', 'GET']);
  });

  it('a charge that was started in time is finished after closing, once: order and coupon never stay open for good', async () => {
    seed(code);
    at(line - 1000);
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call()).status).toBe(202);
    at(line + 600_000);
    notPaidYet();
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(asked()).toEqual(['POST', 'GET', 'POST']);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject(expectedDoc(code));
    // A month later hotel and phone are gone from the order copy: the guest can still read the result, nothing new is charged.
    const copy = db.rows.get(`paypal_order_snapshots/${ORDER}`) as Record<string, unknown>;
    for (const key of ['pickupLocation', 'dropoffLocation', 'customerPhone']) delete copy[key];
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(200);
    expect(asked()).toHaveLength(3);
  });

  it('closed by another request while a check was asking PayPal → the check tells the same reason', async () => {
    seed(code);
    at(line + 1000);
    effects.duringLogin.mockImplementationOnce(() => { db.rows.set(`used_paypal_orders/${ORDER}`, { status: 'void_not_captured', captureState: 'not_captured', reason: 'BOOKING_CLOSED', flow: 'single' }); });
    notPaidYet();
    expect(await call({ orderID: ORDER, reconcile: true })).toMatchObject({ status: 409, body: { preCaptureCode: 'BOOKING_CLOSED' } });
  });

  it.each([
    ['an earlier start', [{ ...SHOW, startTimes: { '2027-01-02': '17:00' } }], 'CONCERT_CHANGED'],
    ['another venue', [{ ...SHOW, venueKey: 'kspo-dome' }], 'CONCERT_CHANGED'],
    ['the day taken off', [{ ...SHOW, dates: [], startTimes: {} }], 'CONCERT_NOT_FOUND'],
    ['switched off', [{ ...SHOW, shuttleAvailable: false }], 'CONCERT_NOT_FOUND'],
    ['the show gone', [], 'CONCERT_NOT_FOUND'],
    ['an unreadable list', null, 'CONCERT_DATA_UNAVAILABLE'],
  ])('%s after the order was made → not charged; a charge already started is finished', async (_name, concerts, reason) => {
    seed(code);
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call()).status).toBe(202);
    effects.concerts = concerts;
    notPaidYet();
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    expect((await call({ orderID: ORDER, reconcile: true })).status, 'started before the change').toBe(200);

    db = memoryDb();
    effects.store.db = db.db;
    seed(code);
    provider = providerFetch([]);
    vi.stubGlobal('fetch', provider.impl);
    notPaidYet();
    expect(await call()).toMatchObject({ status: 409, body: { code: 'PAYMENT_NOT_CAPTURED', preCaptureCode: reason } });
    expect(asked()).not.toContain('POST');
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it.each(['COMPLETED', 'APPROVED'])('the order copy breaks while a charge has no answer yet, PayPal says %s → the booking is whole all the same', async (status) => {
    seed(code);
    provider.push({ method: 'POST', throwName: 'TimeoutError' });
    expect((await call()).status).toBe(202);
    delete (db.rows.get(`paypal_order_snapshots/${ORDER}`) as Record<string, unknown>).pickupLocation;
    if (status === 'COMPLETED') provider.push({ method: 'GET', reply: { status: 200, body: completedOrder(ORDER, '74.00') } });
    else { notPaidYet(); provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } }); }
    expect(await call({ orderID: ORDER, reconcile: true })).toMatchObject({ status: 200, body: { finalized: true } });
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject(expectedDoc(code));
  });

  it('paid from a browser that did not make the order, the booking could not be saved: the maker does not see the payer', async () => {
    seed(code);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    for (let i = 0; i < 3; i++) db.failNext('bookings/');
    expect((await call(LIES, { cookie: '', authorization: 'Bearer someone-else' })).status).toBe(202);
    const seen = await call({ orderID: ORDER, reconcile: true });
    expect(seen).toMatchObject({ status: 200, body: { finalized: true } });
    expect(Object.keys((seen.body as { data: object }).data)).not.toEqual(expect.arrayContaining(['payerEmail']));
    expect(JSON.stringify(seen.body)).not.toMatch(/payerName|bookerName|bookerEmail|@/);
  });

  it.each([
    ['the owner', { authorization: 'Bearer owner-1' }],
    ['nobody signed in, the browser that ordered', {}],
    ['nobody signed in, another browser', { cookie: '' }],
  ])('a member ordered, paid by %s → the booking is the member\'s, the address written in the request is nobody\'s', async (_who, headers) => {
    seed(code, { ownerUid: 'owner-1', ownerEmail: 'owner-1@example.invalid' });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    const paid = await call({ ...LIES, bookerEmail: 'other@example.invalid', bookerFirstName: 'OTHER', bookerLastName: 'GUEST' }, headers);
    expect(paid.status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ userEmail: 'owner-1@example.invalid', uid: 'owner-1', bookerEmail: '', bookerFirstName: '', bookerLastName: '', marketingConsent: false, marketingConsentAt: '' });
    expect(/payerEmail/.test(JSON.stringify(paid.body)), 'the payer is shown to the owner only').toBe('authorization' in headers);
  });

  it('made signed out: only the first answer to the browser that ordered shows the payer', async () => {
    const shown = async (headers = {}) => JSON.stringify((await call({ orderID: ORDER, reconcile: true }, headers)).body);
    for (const [headers, fails, first] of [[{}, 0, true], [{ cookie: '' }, 0, false], [{ authorization: 'Bearer first-1' }, 3, false]] as const) {
      db = memoryDb();
      effects.store.db = db.db;
      seed(code);
      provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
      for (let n = 0; n < fails; n++) db.failNext('bookings/');
      const paid = await call(LIES, headers);
      expect(paid.status).toBe(fails ? 202 : 200);
      expect(/payerEmail/.test(JSON.stringify(paid.body))).toBe(first);
      for (const asks of [{}, { authorization: 'Bearer second-2' }]) expect(await shown(asks), 'asked again, also by the next person at this browser').not.toMatch(/payerName|payerEmail|bookerName|bookerEmail|@/);
      expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ userEmail: '', uid: null });
    }
  });

  it('an order made signed out stays a guest booking, whoever is signed in at this browser when it is paid', async () => {
    seed(code);
    // The first member starts the payment and PayPal cannot be reached: a record without a charge is left behind.
    effects.duringLogin.mockImplementationOnce(() => { throw new Error('PayPal sign-in unreachable'); });
    expect((await call(LIES, { authorization: 'Bearer first-1' })).status).not.toBe(200);
    expect(provider.calls, 'nothing was charged').toHaveLength(0);
    expect(db.rows.get(`used_paypal_orders/${ORDER}`)).toMatchObject({ captureState: 'none', intent: { uid: null } });
    vi.setSystemTime(Date.now() + 10 * 60_000); // the first request no longer holds the order
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    expect((await call(LIES, { authorization: 'Bearer second-2' })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ userEmail: '', uid: null });
    expect(JSON.stringify([...db.rows.entries()])).not.toMatch(/first-1|second-2/);
  });

  it('PayPal took another amount: the operator gets the whole ride to book by hand', async () => {
    seed(code);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '70.00') } });
    expect((await call()).status).toBe(202);
    const { concertVan, pickupTime, customerPhone } = vanBooking(code);
    expect(db.rows.get(`payment_reviews/${ORDER}`)).toMatchObject({ bookingPayload: { concertVan, pickupTime, customerPhone } });
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it('an order copy without hotel and phone is never charged, by a same-order check neither', async () => {
    seed(code);
    at(line - 1000);
    for (const key of ['pickupLocation', 'dropoffLocation', 'customerPhone']) delete (db.rows.get(`paypal_order_snapshots/${ORDER}`) as Record<string, unknown>)[key];
    expect(await call()).toMatchObject({ status: 409, body: { code: 'INVALID_ORDER_SNAPSHOT' } });
    notPaidYet();
    expect((await call({ orderID: ORDER, reconcile: true })).status).toBe(409);
    expect(asked()).not.toContain('POST');
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });

  it('money already taken before closing: the booking is still written afterwards', async () => {
    seed(code);
    at(line - 1000);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    for (let i = 0; i < 3; i++) db.failNext('bookings/');
    expect((await call()).status).toBe(202);
    at(line + 3_600_000);
    expect((await call()).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject(expectedDoc(code));
    expect(provider.calls).toHaveLength(1);
  });

  it('an e-mail that is not text cannot break the booking after the payment', async () => {
    seed(code);
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '74.00') } });
    expect((await call({ ...LIES, userEmail: 123 })).status).toBe(200);
    expect(db.rows.get(`bookings/${ORDER}`)).toMatchObject({ userEmail: '' });
  });

  it('the order copy is deleted by the privacy sweep after it was read: no attempt record with the hotel and phone, no charge', async () => {
    seed(RETURN);
    const real = db.db.runTransaction.bind(db.db);
    let first = true;
    db.db.runTransaction = ((cb: (tx: unknown) => Promise<unknown>) => real(async (tx: unknown) => {
      if (first) { first = false; db.rows.delete(`paypal_order_snapshots/${ORDER}`); }
      return cb(tx);
    })) as typeof db.db.runTransaction;
    const out = await call();
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: 'NO_ORDER_SNAPSHOT' });
    expect(db.rows.has(`used_paypal_orders/${ORDER}`)).toBe(false);
    expect(provider.calls).toHaveLength(0);
    expect(effects.duringLogin).not.toHaveBeenCalled();
  });

  it('a snapshot without usable concert data is refused before the money moves', async () => {
    const good = vanBooking(code);
    const broken: Record<string, unknown>[] = [{ concertVan: undefined }, { concertVan: 'x' }, { concertVan: { ...good.concertVan, venue: '' } }, { concertVan: { ...good.concertVan, showTime: '' } },
      { concertVan: { ...good.concertVan, showDate: '' } }, { tourTime: '' }, { pickupLocation: '' }, { dropoffLocation: '' }, { pickupTime: code === RETURN ? '14:30' : '' }, { tourTime: '19:00' }];
    for (const extra of broken) {
      seed(code, extra);
      expect(await call(), JSON.stringify(extra)).toMatchObject({ status: 409, body: { ok: false, code: 'INVALID_ORDER_SNAPSHOT' } });
    }
    expect(provider.calls).toHaveLength(0);
    expect(db.rows.has(`bookings/${ORDER}`)).toBe(false);
  });
});

describe('orders made before the deploy', () => {
  it('an old shuttle snapshot still captures at its own amount with the fields the screen sends', async () => {
    db.rows.set(`paypal_order_snapshots/${ORDER}`, {
      productType: 'kpop_shuttle_roundtrip', expectedUSD: '96.00', expectedKRW: 130_000, expectedCurrency: 'USD', usdRate: 1350, vehicle: null, passengers: 2,
      dateStart: '2027-01-02', dateEnd: '2027-01-02', recoveryDigest: cap.digest, ownerUid: null,
    });
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '96.00') } });
    expect((await call({ ...LIES, vehicleType: 'staria', dropoffLocation: 'Hotel', airport: null, itineraryData: null })).status).toBe(200);
    const doc = db.rows.get(`bookings/${ORDER}`)!;
    expect(doc).toMatchObject({ productType: 'kpop_shuttle_roundtrip', amountUSD: '96.00', amountKRW: 130_000, tourDate: '2027-01-02', paxCount: 2, pickupLocation: 'Wrong place', tourTime: '03:00' });
    expect(doc).not.toHaveProperty('concertVan');
    expect(doc).not.toHaveProperty('pickupTime');
  });
});
