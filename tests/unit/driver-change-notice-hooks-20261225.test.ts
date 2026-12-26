/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩 */
/**
 * 기사님께 취소·변경 알리기가 불리는 자리 (2026-12-25). 돈과 예약이 저장된 뒤에만 불리고, 텔레그램이 멈춰도 손님·운영자 응답이 늦지 않는다.
 * 실제 PayPal·메일·텔레그램 없음. 이름과 번호는 지어낸 것이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { kstDatePlusDays } from '../../api/_shared/calendar-date.js';

let db: ReturnType<typeof createFakeFirestore>;
const refund = vi.fn<(args: any) => Promise<any>>();
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'm@example.com', uid: 'u1', emailVerified: true }) }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'admin@example.com', uid: 'a1' }) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: (args: any) => refund(args) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined), maskEmailForLog: () => '' }));
vi.mock('../../api/_shared/booking-change-emails.js', () => ({ sendBookingChangeEmail: vi.fn(async () => ({ sent: true })) }));

const cancelBooking = (await import('../../api/cancelBooking.js')).default as any;
const modifyBooking = (await import('../../api/modifyBooking.js')).default as any;
const adminAction = (await import('../../api/admin-booking-action.js')).default as any;

const ID = 'CT-MADEUP-2';
const FROM = kstDatePlusDays(Date.now(), 30);
const TO = kstDatePlusDays(Date.now(), 40);
const CONTEXT = Symbol.for('@vercel/request-context');
const ride = (over: any = {}) => ({
  status: 'CONFIRMED', orderID: ID, captureID: 'CAP-1', paymentVerified: true, paypalEnvironment: 'live', currency: 'USD', amountUSD: '100.00', amountKRW: 135000,
  userEmail: 'm@example.com', uid: 'u1', productType: 'charter_hourly', tourDate: FROM, paxCount: 2, memo: '', pickupLocation: 'Myeongdong, Seoul',
  dispatchStatus: 'accepted', dispatchedDriverId: 11, driver: '가나다', ...over,
});
const receipt = (ok = true) => (ok
  ? { ok: true, final: true, httpStatus: 201, refund: { id: 'RF-1', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' } } }
  : { ok: false, outcomeUnknown: false, status: 502, code: 'PAYPAL_REFUND_FAILED', error: 'x' });
let driverTexts: string[];
let statusWhenSent: string[];

function seed(on: boolean, extra: any = {}) {
  db = createFakeFirestore({ [`bookings/${ID}`]: ride(), ...(on ? { 'admin_config/runtime_flags': { driver_change_notice_enabled: true } } : {}), ...extra });
}
async function call(handler: any, body: any) {
  let status = 0;
  const started = Date.now();
  await handler({ method: 'POST', url: '/', headers: { host: 'unit.test', authorization: 'Bearer t' }, body }, { writeHead: (c: number) => { status = c; }, end: () => {} });
  return { status, ms: Date.now() - started };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 30); });

beforeEach(() => {
  driverTexts = [];
  statusWhenSent = [];
  refund.mockReset(); refund.mockResolvedValue(receipt());
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('PAYPAL_ENV', '');
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', 'drv');
  for (const key of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'DISCORD_WEBHOOK_URL']) vi.stubEnv(key, '');
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  (globalThis as any)[CONTEXT] = { get: () => ({ waitUntil: () => {} }) };
  // 기사 봇이 답을 안 한다(가장 나쁜 때).
  vi.stubGlobal('fetch', vi.fn((url: string, init: any) => {
    if (String(url).includes('/botdrv/')) { driverTexts.push(JSON.parse(init.body).text); statusWhenSent.push(db.__get(`bookings/${ID}`)!.status); }
    return new Promise(() => {});
  }));
});
afterEach(() => { delete (globalThis as any)[CONTEXT]; vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const pending = { [`pending_bookings/${ID}`]: { status: 'CONFIRMED', priceKRW: 135000, customerEmail: 'm@example.com' } };
const CASES: [string, any, any, any, RegExp][] = [
  ['손님 취소', cancelBooking, { bookingID: ID }, {}, /이 예약은 취소됐어요/],
  ['관리자 환불(refund-booking)', adminAction, { bookingRef: ID, action: 'refund-booking', cancelCategory: 'customer_request', reason: 'r' }, {}, /이 예약은 취소됐어요/],
  ['관리자 전액 환불(mark-refunded)', adminAction, { bookingRef: ID, action: 'mark-refunded' }, pending, /이 예약은 취소됐어요/],
  ['배차 실패 취소(dispatch-cancel)', adminAction, { bookingRef: ID, action: 'dispatch-cancel', cancelCategory: 'no_vehicle', reason: 'r' }, pending, /이 예약은 취소됐어요/],
  ['손님 날짜 변경', modifyBooking, { bookingID: ID, changes: { tourDate: TO }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' }, {}, new RegExp(`원래 날짜: ${FROM}\\n바뀐 날짜: ${TO}`)],
  ['손님 요청 글 변경', modifyBooking, { bookingID: ID, changes: { memo: 'hello' } }, {}, /손님이 요청 글을 바꿨어요/],
];
describe('부르는 자리', () => {
  it.each(CASES)('%s: 저장된 뒤 한 번. 기사 봇이 멈춰도 응답은 바로 200', async (_name, handler, body, extra, words) => {
    seed(true, extra);
    const res = await call(handler, body);
    await settle();
    expect(res.status).toBe(200);
    expect(res.ms).toBeLessThan(1500);
    expect(driverTexts).toHaveLength(1);
    expect(driverTexts[0]).toMatch(words);
    expect(statusWhenSent[0]).not.toBe('CANCELING');
  });

  it.each(CASES)('%s: 꺼져 있으면 기사 봇을 부르지 않고 예약에도 새 칸이 없다', async (_name, handler, body, extra) => {
    seed(false, extra);
    expect((await call(handler, body)).status).toBe(200);
    await settle();
    expect(driverTexts).toHaveLength(0);
    expect(db.__get(`bookings/${ID}`)).not.toHaveProperty('driverNotice');
  });

  it('환불이 거절되면 부르지 않고, 일부 환불이면 운행할 수 있어 부르지 않는다', async () => {
    refund.mockResolvedValue(receipt(false));
    for (const [, handler, body, extra] of CASES.slice(0, 4)) {
      seed(true, extra);
      expect((await call(handler, body)).status).toBe(502);
    }
    refund.mockResolvedValue(receipt());
    seed(true, pending);
    expect((await call(adminAction, { bookingRef: ID, action: 'mark-refunded', refundedKRW: 50000 })).status).toBe(200);
    await settle();
    expect(driverTexts).toHaveLength(0);
  });
});
