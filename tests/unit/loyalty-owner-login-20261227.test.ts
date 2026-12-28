/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 Firestore 받침. */
// 쿠폰 사용 처리에서 운영자인지는 확인된 로그인으로 본다 (2026-12-27). 자료는 모두 지어낸 것이다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyCouponForCharge } from '../../api/_shared/coupon-charge.js';
import { couponStateFor } from '../../api/_shared/payment-fulfillment-recovery.js';

const OWNER = 'fake-owner@example.com';
const docs = new Map<string, any>();
const ref = (path: string): any => ({
  path, id: path.split('/').pop(), collection: (name: string) => col(`${path}/${name}`),
  get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
  update: async (patch: object) => { docs.set(path, { ...docs.get(path), ...patch }); },
});
const col = (path: string): any => ({ doc: (id = `auto${docs.size}`) => ref(`${path}/${id}`), add: async (row: object) => { docs.set(`${path}/auto${docs.size}`, row); } });
const tx = { get: (r: any) => r.get(), update: (r: any, patch: object) => { docs.set(r.path, { ...docs.get(r.path), ...patch }); }, set: (r: any, row: object) => { docs.set(r.path, row); } };
const db: any = { collection: col, runTransaction: async (run: (t: typeof tx) => unknown) => run(tx) };
let login: any;
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
let closed = false;
vi.mock('../../api/_shared/control-lock.js', () => ({ controlClosedFor: async () => closed }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => login }));

async function call(body: object) {
  const res: any = { writeHead(status: number) { res.status = status; return res; }, end(text: string) { res.body = JSON.parse(text); return res; } };
  await (await import('../../api/loyalty.js')).default({ method: 'POST', headers: {}, body } as any, res);
  return res;
}
const coupon = () => docs.get('users/u1/coupons/c1');
const audits = () => [...docs.keys()].filter((path) => path.startsWith('admin_coupon_audit/'));

describe('쿠폰 사용 처리: 운영자 확인', () => {
  beforeEach(() => {
    vi.stubEnv('ADMIN_BYPASS_EMAILS', OWNER);
    docs.clear(); closed = false;
    docs.set('users/u1', { email: 'guest@example.com', tripCoins: 900 });
    docs.set('users/u1/coupons/c1', { type: 'percent', value: 5, isUsed: false });
    login = { ok: true, uid: 'u1', email: 'guest@example.com', emailVerified: true };
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const steps: Array<[string, object]> = [['use-coupon', { couponId: 'c1' }], ['spend', { couponId: 'c1', coins: 100 }]];

  it.each(steps)('%s: 손님의 쿠폰은 쓴 것으로 적힌다', async (action, more) => {
    expect((await call({ action, ...more })).status).toBe(200);
    expect(coupon().isUsed).toBe(true);
  });

  it.each(steps)('%s: 프로필에 무엇이 적혀 있든 로그인으로 본다', async (action, more) => {
    docs.set('users/u1', { email: OWNER, tripCoins: 900 });
    expect((await call({ action, ...more })).status).toBe(200);
    expect(coupon().isUsed).toBe(true);
    expect(audits()).toEqual([]);
  });

  it.each(steps)('%s: 확인되지 않은 메일은 운영자가 아니다', async (action, more) => {
    login = { ...login, email: OWNER, emailVerified: false };
    await call({ action, ...more });
    expect(coupon().isUsed).toBe(true);
  });

  it.each(steps)('%s: 운영자로 로그인하면 전처럼 쿠폰이 남는다', async (action, more) => {
    docs.set('users/u1', { tripCoins: 900 });
    login = { ...login, email: OWNER };
    expect((await call({ action, ...more })).status).toBe(200);
    expect(coupon().isUsed).toBe(false);
    if (action === 'use-coupon') expect(audits()).toHaveLength(1);
    else expect(docs.get('users/u1').tripCoins).toBe(800); // 포인트는 운영자도 그대로 준다
  });

  it.each(steps)('%s: 관리 화면이 잠겨 있으면 운영자로 보지 않는다', async (action, more) => {
    login = { ...login, email: OWNER };
    closed = true;
    expect((await call({ action, ...more })).status).toBe(200);
    expect(coupon().isUsed).toBe(true);
    expect(audits()).toEqual([]);
  });

  it('실제 할인은 결제 쪽이 따로 잠근다: 한 주문에 쓴 쿠폰은 다른 주문에서 깎이지 않는다', async () => {
    expect((await verifyCouponForCharge(db, 'u1', 'c1', 'charter_seoul')).valid).toBe(true);
    // 결제가 주문 번호로 잡은 뒤(capturePaypalOrder)의 모습. 이 처리를 부르지 않아도 그렇게 된다.
    docs.set('users/u1/coupons/c1', { ...coupon(), isUsed: true, usedOrderID: 'ORDER1', pendingCapture: false });
    login = { ...login, email: OWNER };
    expect((await call({ action: 'use-coupon', couponId: 'c1' })).status).toBe(200);
    expect(coupon().usedOrderID).toBe('ORDER1');
    expect((await verifyCouponForCharge(db, 'u1', 'c1', 'charter_seoul')).valid).toBe(false);
    expect(couponStateFor(coupon(), 'ORDER2')).toBe('other');
  });
});
