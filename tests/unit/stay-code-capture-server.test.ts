/**
 * capturePaypalOrder — 숙소 소개 코드(stayCode) 저장. 운영자 12/9 A안: 계약 정보로 예약 문서 맨 위 칸에 저장,
 * 쿠키 동의(UTM attribution)와 무관. 결제 전 의도 기록(intent)에 얼려 두고, 다시 시도 때는 그 값만 쓴다.
 * 처리기(메일·장부·텔레그램)로 가는 payload 에는 넣지 않는다. 외부 경계는 전부 가짜(오프라인).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb, fakeRes, providerFetch, completedOrder, type MemoryDb } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie } from '../../api/_shared/payment-fulfillment-recovery.js';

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
// 쿠키 동의가 없는 손님 = 화면이 attribution 을 안 보낸다. 서버 쪽도 null 로 고정해 "동의 없이도 저장"을 증명한다.
vi.mock('../../api/_shared/attribution.js', () => ({ sanitizeAttribution: () => null }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));
vi.mock('../../api/_shared/pricing.js', () => ({ loadPricingSpec: () => ({ charter_usd_fix_rate: 1350 }) }));

import handler from '../../api/capturePaypalOrder.js';

const ORDER = 'OFFLINE-STAY-1';
const LOCK = `used_paypal_orders/${ORDER}`;
const BOOKING = `bookings/${ORDER}`;
const cap = newCheckoutCapability();
const cookie = checkoutCookie('single', ORDER, cap.secret).split(';')[0];
const baseBody = { orderID: ORDER, product: 'charter_seoul_city', paxCount: 2, memo: 'M', userEmail: 'buyer@example.invalid', language: 'en' };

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
  db.rows.set(`paypal_order_snapshots/${ORDER}`, {
    productType: 'charter_seoul_city', expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350,
    passengers: 2, dateStart: '2026-12-20', recoveryDigest: cap.digest, ownerUid: 'owner-uid',
  });
  provider = providerFetch([]);
  vi.stubGlobal('fetch', provider.impl);
  effects.processor.mockResolvedValue({ ok: true, status: 200, outcome: 'completed' });
  // The real featureEnabled reads these — pin them so a shell with VERCEL_ENV=production or a FEATURE_* value cannot flip results.
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('FEATURE_STAY_REFERRAL', '');
  vi.stubEnv('FEATURE_DISCOUNT_V2', '');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('capturePaypalOrder — stayCode (hotel referral code)', () => {
  it('a valid code is stored on the booking without any cookie consent, frozen in the intent, and never sent to the processor', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const out = await call({ ...baseBody, stayCode: 'GH-Test-01' });
    expect(out.status).toBe(200);
    const booking = db.rows.get(BOOKING) as Record<string, unknown>;
    expect(booking).toMatchObject({ stayCode: 'gh-test-01', status: 'CONFIRMED', paypalEnvironment: 'live' });
    expect(booking).not.toHaveProperty('attribution');
    expect(db.rows.get(LOCK)).toMatchObject({ intent: { body: { stayCode: 'gh-test-01' } } });
    expect(effects.processor).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(effects.processor.mock.calls[0][0])).not.toContain('gh-test-01');
    expect(JSON.stringify(db.rows.get(`pending_processor_retries/${ORDER}`))).not.toContain('gh-test-01');
  });

  it('production saves nothing until FEATURE_STAY_REFERRAL=true (turned on after the #1555 privacy revision takes effect); the payment still completes', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    for (const [i, flag] of [undefined, '', 'false', ' TRUE\t'].entries()) {
      if (flag === undefined) delete process.env.FEATURE_STAY_REFERRAL; else vi.stubEnv('FEATURE_STAY_REFERRAL', flag);
      const order = `OFFLINE-STAY-SWITCH-${i}`;
      const c = newCheckoutCapability();
      db.rows.set(`paypal_order_snapshots/${order}`, {
        productType: 'charter_seoul_city', expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350,
        passengers: 2, dateStart: '2026-12-20', recoveryDigest: c.digest, ownerUid: 'owner-uid',
      });
      provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(order, '100.00') } });
      const out = await call({ ...baseBody, orderID: order, stayCode: 'gh-test-01' }, { cookie: checkoutCookie('single', order, c.secret).split(';')[0] });
      expect(out.status).toBe(200);
      expect(db.rows.get(`bookings/${order}`)).toMatchObject({ status: 'CONFIRMED' });
      const on = flag === ' TRUE\t';
      if (on) expect(db.rows.get(`bookings/${order}`)).toMatchObject({ stayCode: 'gh-test-01' });
      else expect(db.rows.get(`bookings/${order}`)).not.toHaveProperty('stayCode');
      expect(JSON.stringify(db.rows.get(`used_paypal_orders/${order}`)).includes('gh-test-01')).toBe(on);
    }
  });

  it('no code, or a code that breaks the rule, leaves no stayCode field and the payment still completes', async () => {
    for (const [i, stayCode] of [undefined, '', '+821012345678', 'a@b.com', { x: 1 }, ['gh-test-01']].entries()) {
      const order = `OFFLINE-STAY-BAD-${i}`;
      const c = newCheckoutCapability();
      db.rows.set(`paypal_order_snapshots/${order}`, {
        productType: 'charter_seoul_city', expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350,
        passengers: 2, dateStart: '2026-12-20', recoveryDigest: c.digest, ownerUid: 'owner-uid',
      });
      provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(order, '100.00') } });
      const out = await call({ ...baseBody, orderID: order, stayCode }, { cookie: checkoutCookie('single', order, c.secret).split(';')[0] });
      expect(out.status).toBe(200);
      expect(db.rows.get(`bookings/${order}`)).toMatchObject({ status: 'CONFIRMED' });
      expect(db.rows.get(`bookings/${order}`)).not.toHaveProperty('stayCode');
    }
  });

  it('replay after a failed booking write uses the frozen intent code, never the retry body', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    const first = await call({ ...baseBody, stayCode: 'gh-test-01' });
    expect(first.status).toBe(202);
    expect(db.rows.has(BOOKING)).toBe(false);

    const retry = await call({ ...baseBody, stayCode: 'other-hotel' });
    expect(retry.status).toBe(200);
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(db.rows.get(BOOKING)).toMatchObject({ stayCode: 'gh-test-01' });
  });

  it('a proven full request that takes over a record that never reached PayPal (captureState none) uses ITS code — r21 design, not the saved one', async () => {
    // r21: before any PayPal POST nothing was charged, so the takeover is a new attempt and its intent replaces the record whole.
    //   The frozen-code rule above is for replays after a POST. A takeover without a code would drop it; payment is never blocked.
    db.rows.set(LOCK, {
      status: 'pending', flow: 'single', environment: 'live', requestKey: `${ORDER}-cap`,
      intent: { version: 1, body: { ...baseBody, stayCode: 'gh-test-01' }, uid: null },
      captureState: 'none', claimToken: 'dead-worker', claimUntil: 0, stages: {}, createdAtMs: Date.now() - 300_000,
    });
    provider.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    const out = await call({ ...baseBody, stayCode: 'other-hotel' });
    expect(out.status).toBe(200);
    expect(provider.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(db.rows.get(BOOKING)).toMatchObject({ stayCode: 'other-hotel' });
    expect(db.rows.get(LOCK)).toMatchObject({ intent: { body: { stayCode: 'other-hotel' } } });
  });

  it('a same-order reconcile (reload: only {orderID, reconcile}) keeps the frozen code', async () => {
    provider.push({ method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    db.failNext('bookings/'); db.failNext('bookings/'); db.failNext('bookings/');
    expect((await call({ ...baseBody, stayCode: 'gh-test-01' })).status).toBe(202);
    const reconcile = await call({ orderID: ORDER, reconcile: true });
    expect(reconcile.status).toBe(200);
    expect(db.rows.get(BOOKING)).toMatchObject({ stayCode: 'gh-test-01' });
  });
});
