/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹. */
// 2026-12-24: 정산 대기로 확정된 AI 플래너 결제는 PayPal 의 결제 완료 알림이 왔을 때 구매 혜택이 시작된다. 완전 오프라인.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

let db: any;
const coupons = vi.fn(async () => ({ issued: 2 }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true, delivery: 'sent' })) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/onboarding-coupons.js', () => ({ issuePurchaseCouponsForOrder: (...a: any[]) => (coupons as any)(...a) }));
vi.mock('../../api/_shared/paypal.js', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api-m.paypal.com' }) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
const { default: webhook } = await import('../../api/paypal-webhook.js');

const ORDER = '7HELDPLANNER0001';
const PURCHASE = `users/U1/aiPlannerPurchases/${ORDER}`;
const saved = { ...process.env };
const booking = (over: Record<string, unknown> = {}) => ({
  orderID: ORDER, bookingRef: ORDER, uid: 'U1', captureID: 'CAP-HELD', amountUSD: '9.90', currency: 'USD', paymentVerified: true, paymentPending: true,
  purchaseCouponsEnabled: true, productType: 'ai-planner-full', paypalEnvironment: 'live', status: 'CONFIRMED', ...over,
});
async function fire(eventId: string, captureID = 'CAP-HELD') {
  const out = { status: 0, body: '' };
  await webhook({
    method: 'POST',
    headers: { 'paypal-transmission-id': eventId, 'paypal-auth-algo': 'a', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-sig': 's', 'paypal-transmission-time': '2026-12-24T00:00:00Z' },
    body: JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: captureID, amount: { value: '9.90', currency_code: 'USD' }, supplementary_data: { related_ids: { order_id: ORDER } } } }),
  } as any, { writeHead(c: number) { out.status = c; }, end(b?: string) { out.body = b || ''; } } as any);
  return out.status;
}
beforeEach(() => {
  coupons.mockClear();
  process.env.PAYPAL_WEBHOOK_ID = 'LIVE-WH-ID'; process.env.VERCEL_ENV = 'production'; delete process.env.PAYPAL_ENV;
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ verification_status: 'SUCCESS' }), text: async () => '' })) as never;
});
afterEach(() => { for (const k of ['VERCEL_ENV', 'PAYPAL_ENV', 'PAYPAL_WEBHOOK_ID']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('정산 대기 플래너 결제 → 결제 완료 알림', () => {
  it('구매와 쿠폰이 시작되고, 같은 알림이 또 와도 한 번만 센다', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: booking(), 'users/U1': {} });
    expect(await fire('t1')).toBe(200);
    expect(db.__get(PURCHASE)).toMatchObject({ status: 'active' });
    expect(db.__get(`bookings/${ORDER}`)).toMatchObject({ paymentPending: false });
    expect(coupons).toHaveBeenCalledTimes(1);
    expect(await fire('t2')).toBe(200);
    expect(db.__get('users/U1').activeAiPlannerPurchaseCount).toBe(1);
  });
  it('쿠폰 저장이 실패하면 다시 보내 달라고 답하고, 다시 온 알림에서 마저 준다', async () => {
    db = createFakeFirestore({ [`bookings/${ORDER}`]: booking(), 'users/U1': {} });
    coupons.mockRejectedValueOnce(new Error('store down'));
    expect(await fire('t3')).toBe(503);
    expect(await fire('t3')).toBe(200);
    expect(coupons).toHaveBeenCalledTimes(2);
  });
  it('결제 번호가 다르거나, 이미 환불됐거나, 투어 예약이면 아무것도 주지 않는다', async () => {
    for (const [over, cap] of [[{}, 'CAP-OTHER'], [{ status: 'REFUNDED' }, 'CAP-HELD'], [{ productType: 'tour_gyeongbok' }, 'CAP-HELD']] as const) {
      db = createFakeFirestore({ [`bookings/${ORDER}`]: booking(over), 'users/U1': {} });
      expect(await fire(`t-${cap}-${JSON.stringify(over)}`, cap)).toBe(200);
      expect(db.__get(PURCHASE)).toBeFalsy();
    }
    expect(coupons).not.toHaveBeenCalled();
  });
});
