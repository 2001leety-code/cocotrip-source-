/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore/Vercel 문맥 모킹 스캐폴딩. */
/**
 * 결제·환불 알림이 빠지던 빈틈 (2026-12-25).
 *
 * 1) 기다리지 않고 던진 알림은 응답 뒤 함수가 멈추면 끊긴다 → 모든 운영자 알림을 Vercel waitUntil 에 맡긴다.
 *    손님 응답은 알림을 기다리지 않고, 맡길 문맥이 없을 때만 3초까지 기다린다.
 * 2) 결제 만들기·받기에서 난 뜻밖의 오류가 서버 기록에만 남았다 → Sentry 와 텔레그램 둘 다.
 * 알림이 느리거나 실패해도 결제·환불 결과(응답, 청구 횟수, 예약 상태)는 그대로여야 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { memoryDb, fakeRes, providerFetch, completedOrder, type MemoryDb } from './helpers/payment-recovery-fixture';
import { newCheckoutCapability, checkoutCookie } from '../../api/_shared/payment-fulfillment-recovery.js';

const h = vi.hoisted(() => ({
  db: null as any,
  auth: { ok: true, email: 'guest@example.invalid', uid: 'u1', emailVerified: true } as any,
  refund: vi.fn(),
  processor: vi.fn(async () => ({ ok: true, status: 200, outcome: 'completed' })),
  captureError: vi.fn(async () => {}),
  accessToken: vi.fn(async () => ({ accessToken: 'offline-token', baseUrl: 'https://paypal.invalid' })),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS', delete: () => 'DEL', increment: (n: number) => ({ inc: n }) } }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token, email: `${token}@example.invalid` }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: (label: string) => (label === 'telegram-throttle' || label === 'owner-alerts' ? null : h.db) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: h.captureError }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => h.auth }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: h.accessToken, resolveIsSandbox: () => false }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: h.refund }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: h.processor }));
vi.mock('../../api/_shared/internal-base-url.js', () => ({ internalApiBase: () => 'https://offline.invalid', vercelBypassHeaders: () => ({}) }));
vi.mock('../../api/_shared/feature-flag.js', () => ({ featureEnabled: () => true }));
vi.mock('../../api/_shared/runtime-flags.js', () => ({ getRuntimeFlags: async () => ({}) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1350 }));

import { __resetInMemoryThrottleForTests } from '../../api/_shared/telegram-throttle.js';
const { handToWaitUntil, keepAlive, settleAlert } = await import('../../api/_shared/after-response.js') as any;
const { alertPaymentError } = await import('../../api/_shared/payment-error-alert.js') as any;
const { notify } = await import('../../api/_shared/notify.js') as any;
const { notifyOperator } = await import('../../api/_shared/operator-alerts.js') as any;
const { default: capture } = await import('../../api/capturePaypalOrder.js') as any;
const { default: captureCart } = await import('../../api/captureCartOrder.js') as any;
const { default: create } = await import('../../api/createPaypalOrder.js') as any;
const { default: createCart } = await import('../../api/createCartOrder.js') as any;
const { default: cancel } = await import('../../api/cancelBooking.js') as any;

const CTX = Symbol.for('@vercel/request-context') as any;
const TELEGRAM = 'https://api.telegram.org/';
let handed: Promise<unknown>[];
let sent: any[];
let releaseTelegram: (() => void) | null;
let paypal: ReturnType<typeof providerFetch>;
let telegramMode: 'ok' | 'hang' | 'fail';

function vercelContext() { vi.stubGlobal(CTX, { get: () => ({ waitUntil: (p: Promise<unknown>) => { handed.push(p); } }) }); }
const texts = () => sent.map((m) => String(m.text));

beforeEach(() => {
  vi.clearAllMocks();
  __resetInMemoryThrottleForTests();
  handed = []; sent = []; releaseTelegram = null; telegramMode = 'ok';
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 't'); vi.stubEnv('TELEGRAM_CHAT_ID', 'c');
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('OWNER_EVENT_PUSH_ENABLED', '');
  vi.stubEnv('DISCORD_WEBHOOK_URL', ''); vi.stubEnv('OPERATOR_ALERT_PRIMARY', '');
  paypal = providerFetch([]);
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    if (!String(url).startsWith(TELEGRAM)) return (paypal.impl as any)(url, init);
    if (telegramMode === 'fail') throw new Error('telegram down');
    if (telegramMode === 'hang') await new Promise<void>((resolve) => { releaseTelegram = resolve; });
    sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('응답 뒤에 마칠 일', () => {
  it('맡겼으면 기다리지 않고, 못 맡겼으면 끝날 때까지 기다린다', async () => {
    let done = false;
    const slow = () => new Promise<void>((resolve) => { setTimeout(() => { done = true; resolve(); }, 30); });
    vercelContext();
    await settleAlert(slow());
    expect(done).toBe(false);
    await Promise.all(handed);
    expect(done).toBe(true);
    vi.stubGlobal(CTX, undefined);
    done = false;
    await settleAlert(slow());
    expect(done).toBe(true);
  });

  it('못 맡긴 일이 끝나지 않아도 3초까지만 기다린다', async () => {
    vi.useFakeTimers();
    let back = false;
    const wait = settleAlert(new Promise(() => {})).then(() => { back = true; });
    await vi.advanceTimersByTimeAsync(2_900);
    expect(back).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await wait;
    expect(back).toBe(true);
  });

  it('실패한 일은 던지지 않고, 맡긴 약속도 거절되지 않는다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(settleAlert(Promise.reject(new Error('x')))).resolves.toBeUndefined();
    vercelContext();
    await expect(settleAlert(Promise.reject(new Error('x')))).resolves.toBeUndefined();
    await expect(keepAlive(Promise.reject(new Error('caller sees it')))).rejects.toThrow('caller sees it');
    await expect(Promise.all(handed)).resolves.toBeTruthy();
    expect(handed).toHaveLength(2);
    vi.stubGlobal(CTX, { get: () => { throw new Error('broken'); } });
    expect(handToWaitUntil(Promise.resolve())).toBe(false);
  });

  it.each([
    ['notify', () => notify('admin', 'A')],
    ['notifyOperator', () => notifyOperator('refund', 'B')],
  ])('%s: 부른 쪽이 기다리지 않아도 발송이 통째로 맡겨지고, 텔레그램 요청에는 시간 제한이 있다', async (_name, send) => {
    vercelContext(); telegramMode = 'hang';
    const result = send();
    expect(handed.length).toBeGreaterThan(0);
    let settled = false;
    const all = Promise.all(handed).then(() => { settled = true; });
    await vi.waitFor(() => expect(releaseTelegram).toBeTypeOf('function'));
    expect(settled).toBe(false);
    releaseTelegram!();
    await all;
    expect(sent).toHaveLength(1);
    await expect(result).resolves.toMatchObject({ ok: true });
    expect((fetch as any).mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe('뜻밖의 결제 오류 알림', () => {
  it('Sentry 와 텔레그램으로 함께 간다 — 주문번호와 오류 이름만, 오류 원문과 이상한 번호는 없다', async () => {
    const err = Object.assign(new TypeError('guest@example.invalid 010-1234-5678 <b>'), { code: 14 });
    await alertPaymentError(err, { source: 'capturePaypalOrder', alert: 'errorWhileCharging', ref: 'OFFLINE-SINGLE-1' });
    // Sentry 에도 원문이 없다 — 이름·코드와 난 자리만 (2026-12-25 Astra 1회차 #1).
    const [reported, tags] = h.captureError.mock.calls[0];
    expect(tags).toEqual({ route: '/api/capturePaypalOrder', orderID: 'OFFLINE-SINGLE-1' });
    expect(reported).toMatchObject({ name: 'TypeError', message: 'TypeError 14' });
    expect(reported.stack).toContain('payment-alert-gaps-20261225.test.ts');
    expect(JSON.stringify([reported.message, reported.stack, Object.values(reported)])).not.toMatch(/guest@|1234|5678/);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain('OFFLINE-SINGLE-1');
    expect(texts()[0]).toContain('TypeError 14');
    expect(texts()[0]).not.toMatch(/guest@|1234/);
    // 상품·날짜·금액은 텔레그램에만 적는다. Sentry 에는 안 간다.
    await alertPaymentError(err, { source: 'createCartOrder', alert: 'errorWhileCharging', ref: 'OFFLINE-SINGLE-2', trip: { productType: 'charter_dmz', tourDate: '2099-12-31', amountUSD: '215.00', payerName: '홍길동', payerEmail: 'guest@example.invalid' } });
    expect(texts()[1]).toContain('2099-12-31');
    expect(texts()[1]).not.toMatch(/홍길동|guest@/);
    expect(JSON.stringify(h.captureError.mock.calls[1])).not.toMatch(/2099-12-31|215|charter_dmz|홍길동/);
    await alertPaymentError(err, { source: 'capturePaypalOrder', alert: 'errorWhileCharging', ref: '../<script>' });
    expect(texts()[2]).not.toMatch(/script/);
    // 이상한 번호는 처리기 하나로 묶인다 — 번호를 바꿔 가며 알림을 쏟아 내지 못한다.
    await alertPaymentError(err, { source: 'capturePaypalOrder', alert: 'errorWhileCharging', ref: 'a/b' });
    await alertPaymentError(err, { source: 'capturePaypalOrder', alert: 'errorWhileCharging', ref: '__aaaaaaaa__' });
    expect(texts()).toHaveLength(3);
  });

  it('원문이 여러 줄이거나, 이름·코드·cause 에 손님 정보가 들어 있어도 Sentry 와 텔레그램에 실리지 않는다', async () => {
    const bad = 'guest@example.invalid\n    at Hotel Lobby (010-1234-5678:1:2)';
    const err = Object.assign(new Error(bad, { cause: new Error('cause guest@example.invalid') }), { code: 'mail guest@example.invalid', name: 'Kim 010-1234-5678', customer: 'guest@example.invalid' });
    await alertPaymentError(err, { source: 'cancelBooking', alert: 'errorWhileCharging', ref: 'BOOK-0001' });
    const reported = h.captureError.mock.calls[0][0];
    expect(reported.cause).toBeUndefined();
    expect(reported.customer).toBeUndefined();
    expect(`${reported.name}|${reported.message}|${reported.stack}|${texts()[0]}`).not.toMatch(/guest@|1234|Kim|Lobby/);
    // 우리가 정한 코드 꼴의 글은 남겨 무엇이 안 됐는지 알 수 있다.
    await alertPaymentError(new Error('Firestore unavailable — check FIREBASE_* env vars'), { source: 'a', alert: 'errorWhileCharging' });
    await alertPaymentError(new Error('SLOT_LOCK_FAILED'), { source: 'b', alert: 'errorWhileCharging' });
    expect(texts()[1]).toContain('Error FIRESTORE_UNAVAILABLE');
    expect(texts()[2]).toContain('Error SLOT_LOCK_FAILED');
    await alertPaymentError(new Error('KIM_MIN_SU'), { source: 'c', alert: 'errorWhileCharging' });
    expect(texts()[3]).not.toContain('KIM');
  });

  it('돈이 움직이기 전의 알림은 처리기 하나로 묶이고, 뒤이은 같은 주문의 돈 문제 알림을 가리지 않는다', async () => {
    const send = (ref: string, beforeMoney: boolean) => alertPaymentError(new Error('x'), { source: 'capturePaypalOrder', alert: 'errorWhileCharging', ref, beforeMoney });
    await send('OFFLINE-SINGLE-1', true);
    await send('OFFLINE-SINGLE-2', true);
    expect(texts()).toHaveLength(1);
    await send('OFFLINE-SINGLE-1', false);
    await send('OFFLINE-SINGLE-2', false);
    expect(texts()).toHaveLength(3);
  });

  it('Sentry 나 텔레그램이 실패해도 던지지 않는다', async () => {
    telegramMode = 'fail';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.captureError.mockRejectedValueOnce(new Error('sentry down'));
    await expect(alertPaymentError(null, { source: 's', alert: 'errorWhileCharging' })).resolves.toBeUndefined();
    await expect(alertPaymentError({ get name() { throw new Error('getter'); } }, { source: 's', alert: 'errorWhileCharging' })).resolves.toBeUndefined();
  });
});

const ORDER = 'OFFLINE-SINGLE-1';
const CART = 'OFFLINE-CART-1';
const cap = newCheckoutCapability();
const single = { method: 'POST', headers: { cookie: checkoutCookie('single', ORDER, cap.secret).split(';')[0] }, body: { orderID: ORDER, userEmail: 'guest@example.invalid', customerPhone: '01012345678' } };
const cart = { method: 'POST', headers: { cookie: checkoutCookie('cart', CART, cap.secret).split(';')[0] }, body: { orderID: CART, userEmail: 'guest@example.invalid' } };
async function run(handler: any, req: any) { const res = fakeRes() as any; await handler(req, res); return res.state; }
let mem: ReturnType<typeof memoryDb>;
function seed() {
  mem = memoryDb(); h.db = mem.db as MemoryDb;
  mem.rows.set(`paypal_order_snapshots/${ORDER}`, { productType: 'airport_seoul_central', expectedUSD: '100.00', expectedKRW: 135000, expectedCurrency: 'USD', usdRate: 1350, passengers: 2, dateStart: '2099-12-01', recoveryDigest: cap.digest, ownerUid: null });
  mem.rows.set(`cart_orders/${CART}`, { orderID: CART, status: 'created', totalKRW: 135000, usdAmount: '100.00', usdRate: 1350, recoveryDigest: cap.digest, ownerUid: null,
    lines: [{ lineId: 'L0', productType: 'airport_seoul_central', amountKRW: 135000, amountUSD: '100.00', booking: { dateStart: '2099-12-01', passengers: 2 } }] });
}

describe('결제 받기·만들기에서 난 뜻밖의 오류가 운영자에게 간다', () => {
  beforeEach(() => { seed(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it.each([
    ['단건', capture, single, ORDER, 'capturePaypalOrder'],
    ['장바구니', captureCart, cart, CART, 'captureCartOrder'],
  ])('%s 받기: 500 그대로 + 알림 한 통, 청구 요청 0회, 손님 정보 없음', async (_n, handler, req, id, source) => {
    h.accessToken.mockRejectedValueOnce(Object.assign(new Error('oauth down guest@example.invalid'), { name: 'PaypalTokenError' }));
    const state = await run(handler, req);
    expect(state.status).toBe(500);
    expect(state.body).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' });
    expect(paypal.calls).toHaveLength(0);
    expect(h.captureError).toHaveBeenCalledWith(expect.any(Error), { route: `/api/${source}`, orderID: id });
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain(id as string);
    expect(texts()[0]).toContain('PaypalTokenError');
    expect(texts()[0]).not.toMatch(/guest@|0101234/);
  });

  it('텔레그램이 멈춰 있어도 손님은 바로 답을 받고, 알림은 맡겨진 채 끝까지 간다', async () => {
    vercelContext(); telegramMode = 'hang';
    h.accessToken.mockRejectedValueOnce(new Error('oauth down'));
    const state = await run(capture, single);
    expect(state.status).toBe(500);
    expect(sent).toHaveLength(0);
    await vi.waitFor(() => expect(releaseTelegram).toBeTypeOf('function'));
    releaseTelegram!();
    await Promise.all(handed);
    expect(texts()[0]).toContain(ORDER);
  });

  it('오류 뒤 같은 주문을 다시 확인하면 한 번만 청구되고 예약이 확정된다', async () => {
    telegramMode = 'fail';
    h.accessToken.mockRejectedValueOnce(new Error('oauth down'));
    expect((await run(capture, single)).status).toBe(500);
    paypal.push({ method: 'GET', reply: { status: 200, body: { id: ORDER, status: 'APPROVED' } } }, { method: 'POST', reply: { status: 201, body: completedOrder(ORDER, '100.00') } });
    expect((await run(capture, single)).status).toBe(200);
    expect(paypal.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(mem.rows.has(`bookings/${ORDER}`)).toBe(true);
  });

  it('주문을 확인할 저장소가 안 되면(503) 이것도 알린다', async () => {
    h.db = null;
    expect((await run(capture, single)).status).toBe(503);
    expect(texts()).toHaveLength(1);
    expect(h.captureError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['단건', create, { productType: 'airport_seoul_central', passengers: 2, dateStart: '2099-12-01', pickupTime: '10:00' }, 'createPaypalOrder'],
    ['장바구니', createCart, { items: [{ booking: { productType: 'airport_seoul_central', passengers: 2, dateStart: '2099-12-01', pickupTime: '10:00' } }] }, 'createCartOrder'],
  ])('%s 주문 만들기: PayPal 오류가 알림으로 가고, 5분 안의 되풀이는 한 통으로 묶인다', async (_n, handler, body, source) => {
    h.accessToken.mockRejectedValue(new Error('oauth down'));
    for (let i = 0; i < 2; i++) {
      const state = await run(handler, { method: 'POST', headers: {}, body });
      expect(state.body).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' });
      expect(state.status).toBe(500);
    }
    h.accessToken.mockResolvedValue({ accessToken: 'offline-token', baseUrl: 'https://paypal.invalid' });
    expect(h.captureError).toHaveBeenCalledTimes(2);
    expect(h.captureError).toHaveBeenCalledWith(expect.any(Error), { route: `/api/${source}` });
    expect(texts()).toHaveLength(1);
  });

  it('손님 입력 문제로 거절한 주문은 알리지 않는다', async () => {
    const state = await run(create, { method: 'POST', headers: {}, body: { productType: 'no_such_product', passengers: 2, dateStart: '2099-12-01' } });
    expect(state.status).toBeGreaterThanOrEqual(400);
    expect(state.status).toBeLessThan(500);
    expect(sent).toHaveLength(0);
    expect(h.captureError).not.toHaveBeenCalled();
  });
});

describe('예약 취소·환불', () => {
  const ID = 'CT-20991231-001';
  const req = { method: 'POST', headers: { authorization: 'Bearer t' }, body: { bookingID: ID, reason: 'plans' } };
  beforeEach(() => {
    seed();
    mem.rows.set(`bookings/${ID}`, { userEmail: 'guest@example.invalid', status: 'CONFIRMED', captureID: 'CAP-1', productType: 'airport-pickup', tourDate: '2099-12-31', tourTime: '10:00', amountUSD: '100.00', amountKRW: 143000, currency: 'USD' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('환불 결과를 모를 때: 텔레그램이 멈춰도 202 가 바로 나가고 알림은 맡겨진다', async () => {
    vercelContext(); telegramMode = 'hang';
    h.refund.mockResolvedValue({ ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502 });
    const state = await run(cancel, req);
    expect(state.status).toBe(202);
    expect(mem.rows.get(`bookings/${ID}`)!.status).toBe('REFUND_UNKNOWN');
    await vi.waitFor(() => expect(releaseTelegram).toBeTypeOf('function'));
    releaseTelegram!();
    await Promise.all(handed);
    expect(texts().join()).toContain('환불이 됐는지 아직 몰라요');
  });

  it('5분 안에 두 손님의 환불 결과를 모르면 두 통 모두 온다', async () => {
    const OTHER = 'CT-20991231-002';
    mem.rows.set(`bookings/${OTHER}`, { ...mem.rows.get(`bookings/${ID}`)!, captureID: 'CAP-2' });
    h.refund.mockResolvedValue({ ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502 });
    for (const bookingID of [ID, OTHER]) expect((await run(cancel, { ...req, body: { ...req.body, bookingID } })).status).toBe(202);
    const unknown = texts().filter((text: string) => text.includes('환불이 됐는지 아직 몰라요'));
    expect(unknown).toHaveLength(2);
    expect(unknown[1]).toContain(OTHER);
  });

  it.each([
    ['PayPal 답이 이상해 돈이 나갔을 수도 있으면 알린다', true, 1],
    ['환불이 안 된 것이 분명하면 알리지 않는다', false, 0],
  ])('%s — 예약과 손님 답은 전과 같다', async (_n, outcomeUnknown, alerts) => {
    h.refund.mockResolvedValue({ ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'x', status: 502, outcomeUnknown });
    const state = await run(cancel, req);
    expect(state.status).toBe(502);
    expect(mem.rows.get(`bookings/${ID}`)!.status).toBe('CONFIRMED');
    expect(texts().filter((text: string) => text.includes('환불이 됐는지 아직 몰라요'))).toHaveLength(alerts as number);
    expect(texts().join()).not.toContain('CAP-1'); // 이 알림에는 원래 PayPal 결제번호가 없었다
    // 다시 취소했는데 이번엔 시간 초과면 그 알림도 온다 — 앞의 알림에 묶이지 않는다.
    h.refund.mockResolvedValue({ ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502, outcomeUnknown: true });
    expect((await run(cancel, req)).status).toBe(202);
    expect(texts().filter((text: string) => text.includes('환불이 됐는지 아직 몰라요'))).toHaveLength((alerts as number) + 1);
  });

  it('맡길 문맥이 없으면 알림이 나간 뒤에 202 를 보낸다', async () => {
    h.refund.mockResolvedValue({ ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502 });
    expect((await run(cancel, req)).status).toBe(202);
    expect(texts().join()).toContain('환불이 됐는지 아직 몰라요');
  });

  it('알림이 모두 실패해도 환불은 한 번, 예약은 취소로 끝난다', async () => {
    telegramMode = 'fail';
    h.refund.mockResolvedValue({ ok: true, final: true, refund: { id: 'RF-1', status: 'COMPLETED' } });
    const state = await run(cancel, req);
    expect(state.status).toBe(200);
    expect(h.refund).toHaveBeenCalledTimes(1);
    expect(mem.rows.get(`bookings/${ID}`)!.status).toBe('CANCELED');
  });

  it('환불을 요청하기 전에 난 오류는 환불이 나갔다고 적지 않는다', async () => {
    mem.failNextMatching((_p, v) => !!v && v.status === 'CANCELING');
    expect((await run(cancel, req)).status).toBe(500);
    expect(h.refund).not.toHaveBeenCalled();
    expect(texts().join()).toContain('<b>손님 환불:</b> 아직 보내지 않았어요');
  });

  it('환불 뒤 예약 기록이 실패하면 500 과 함께 운영자가 안다 — 환불은 되풀이되지 않는다', async () => {
    h.refund.mockResolvedValue({ ok: true, final: true, refund: { id: 'RF-1', status: 'COMPLETED' } });
    mem.failNextMatching((_p, v) => !!v && v.status === 'CANCELED');
    expect((await run(cancel, req)).status).toBe(500);
    expect(texts().join()).toContain(ID);
    expect(texts().join()).toContain('환불이 나갔는데 예약은 그대로일 수 있어요');
    expect((await run(cancel, req)).status).toBe(409); // 선점 상태(CANCELING)라 다시 환불하지 않는다
    expect(h.refund).toHaveBeenCalledTimes(1);
  });
});

describe('Sentry 로 가는 요청 정보', () => {
  // 오류 이벤트와 추적(5% 표본, 여기선 100%)을 둘 다 가짜 Sentry 로 받아 본다. 비밀 글자는 돌릴 때 만든다 — 소스 줄이 함께 실리므로.
  it('쿠키·로그인 토큰·접속 IP·본문·서버 기록 줄·텔레그램·디스코드 열쇠가 실리지 않고, 맡긴 약속은 실제로 보낸 뒤 끝난다', async () => {
    const script = `
      import { createServer } from 'node:http';
      import { gunzipSync } from 'node:zlib';
      const s = (name) => ['LEAK', name].join('_');
      const got = [];
      const sink = createServer((q, r) => { const c = []; q.on('data', (d) => c.push(d)); q.on('end', () => { let b = Buffer.concat(c); if (b[0] === 0x1f) b = gunzipSync(b);
        if (q.url.startsWith('/api/1/')) got.push(b.toString()); setTimeout(() => r.end('{}'), q.url.startsWith('/api/1/') ? 100 : 0); }); });
      await new Promise((r) => sink.listen(0, '127.0.0.1', r));
      const base = '127.0.0.1:' + sink.address().port;
      process.env.SENTRY_DSN = 'http://public@' + base + '/1';
      const { captureError } = await import(${JSON.stringify(`file://${path.join(process.cwd(), 'api/_shared/sentry.js')}`)});
      let handed = [];
      globalThis[Symbol.for('@vercel/request-context')] = { get: () => ({ waitUntil: (p) => handed.push(p) }) };
      const app = createServer(async (q, r) => {
        for await (const c of q) void c;
        console.error(s('CONSOLE'));
        await (await fetch('http://' + base + '/bot123456:' + s('BOT') + '/sendMessage', { method: 'POST', body: s('OUT') })).text();
        await (await fetch('http://' + base + '/api/webhooks/9876/' + s('HOOK') + '?wait=true', { method: 'POST' })).text();
        await captureError(new Error('x'), { route: '/api/capturePaypalOrder', orderID: 'O1' }); r.end('ok'); });
      await new Promise((r) => app.listen(0, '127.0.0.1', r));
      const events = () => got.filter((x) => x.includes('"type":"event"')).length;
      const seen = [];
      for (let i = 0; i < 2; i++) {
        await (await fetch('http://127.0.0.1:' + app.address().port + '/api/capturePaypalOrder?email=' + s('QUERY'), { method: 'POST', headers: { cookie: 'cocotrip_checkout_single=O1.' + s('COOKIE'), authorization: 'Bearer ' + s('TOKEN'), 'x-forwarded-for': '203.0.113.9' }, body: s('BODY') })).text();
        await Promise.all(handed);
        seen.push(events());
      }
      const { flush } = await import(${JSON.stringify(`file://${path.join(process.cwd(), 'api/_shared/sentry-sdk.js')}`)});
      await flush(3000);
      // 가짜 텔레그램·디스코드도 이 프로세스의 서버라 '받은 쪽' 추적이 생긴다 — 운영에는 없는 것이라 뺀다.
      const all = got.filter((x) => !/"transaction":"POST \\/(bot|api\\/webhooks)/.test(x)).join('\\n');
      process.stdout.write('\\n' + JSON.stringify({ seen, traced: all.includes('"type":"transaction"') && all.includes('bot***'), order: all.includes('"orderID":"O1"'), leaks: [...new Set(all.match(/LEAK_[A-Z]+|203\\.0\\.113\\.9/g) || [])] }));
      process.exit(0);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { PATH: process.env.PATH, SENTRY_TRACES_SAMPLE_RATE: '1' } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    await new Promise((resolve) => { child.on('close', resolve); });
    expect(JSON.parse(out.trim().split('\n').pop()!)).toEqual({ seen: [1, 2], traced: true, order: true, leaks: [] });
  }, 60_000);
});
