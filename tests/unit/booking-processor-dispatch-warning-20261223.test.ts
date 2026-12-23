/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 자동 배차 경고 (2026-12-23): 쉬는 날이거나 받은 기사가 없으면 운영자에게 알리고, 그 알림이 안 가도 경고가 사라지지 않는다.
 * 배차 글, 쉬는 날 판단, 처리기는 진짜 길을 그대로 돈다. 바깥으로 나가는 텔레그램만 막는다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const { callBot, notify, alertAgain, captureError } = vi.hoisted(() => ({
  callBot: vi.fn<(...a: any[]) => Promise<any>>(async () => ({ result: { message_id: 1 } })),
  notify: vi.fn<(...a: any[]) => Promise<any>>(), alertAgain: vi.fn<(...a: any[]) => Promise<any>>(), captureError: vi.fn(),
}));
let db: any;
vi.mock('../../api/_shared/sentry.js', () => ({ captureError }));
vi.mock('../../api/_shared/notify.js', () => ({ notify }));
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot, sendBotMessage: vi.fn() }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: alertAgain }));
vi.mock('../../api/_telegram.js', () => ({ sendDispatchAlert: async () => ({ ok: true, delivery: 'sent' }), sendBookingPaymentAlert: async () => ({ ok: true, delivery: 'sent' }), sendErrorAlert: async () => ({ ok: true }) }));
vi.mock('../../api/_google-sheets.js', () => ({ appendBooking: async () => ({ appendedRow: '시트1!A2' }), updateBookingStatus: async () => true }));
vi.mock('../../api/_send-email.js', () => ({ sendBookingConfirmation: async () => undefined, sendEmail: async () => ({ ok: true }), buildDefaultConfirmationEmail: () => ({ subject: 's', html: 'h', text: 't' }) }));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: async () => null }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: async () => null }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1430 }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue, Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n } }));
const { default: handler } = await import('../../api/booking-processor.js');

const booking = { product: 'tour', tourDate: '2027-01-12', memo: 'Tour: Seoul City Full-Day Tour | 2 pax' }; // 화요일: 경복궁 쉼
async function run(orderID: string, drivers: any = { 'drivers/42': { name: '기사', active: true } }) {
  db = createFakeFirestore({ [`bookings/${orderID}`]: { ...booking, paymentVerified: true, captureID: 'CAP', amountUSD: 9.9, bookingRef: 'CT-1' }, ...drivers });
  let body: any;
  const res = { setHeader() {}, status() { return this; }, json(b: any) { body = b; return this; }, end() { return this; } };
  await handler({ method: 'POST', headers: { 'x-internal-token': 'secret-tok' }, body: { orderID, payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '9.90', ...booking } } as any, res as any);
  return body.data.steps;
}
const warned = () => notify.mock.calls.filter((c) => c[0] === 'dispatch').map((c) => String(c[1])).join('\n');

beforeEach(() => {
  for (const [k, v] of Object.entries({ INTERNAL_API_TOKEN: 'secret-tok', VERCEL_ENV: 'production', AUTO_DISPATCH_BROADCAST: '1', TELEGRAM_DRIVER_BOT_TOKEN: 't' })) vi.stubEnv(k, v);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })));
  for (const f of [callBot, notify, alertAgain, captureError]) f.mockClear();
  notify.mockResolvedValue({ ok: true }); alertAgain.mockResolvedValue({ ok: true, alerted: true });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('자동 배차 경고', () => {
  it('쉬는 날이면 배차는 나가고 운영자에게 어느 곳이 쉬는지 간다', async () => {
    const steps = await run('ORD-A');
    expect(steps.dispatchBroadcast).toBe('sent=1 failed=0');
    expect(warned()).toContain('경복궁(1월 12일 화요일)');
    expect(steps.dispatchNotice).toBeUndefined();
  });
  it('받은 기사가 없으면 그 말과 쉬는 날이 함께 간다', async () => {
    await run('ORD-B', {});
    expect(warned()).toContain('한 명도 없어요');
    expect(warned()).toContain('경복궁(1월 12일 화요일)');
  });
  it('알림이 안 가면 예약마다 따로 다시 보내고, 그것도 안 가면 오류로 남긴다', async () => {
    notify.mockResolvedValue({ ok: false });
    for (const order of ['ORD-C', 'ORD-D']) {
      await run(order, {});
      const again = alertAgain.mock.calls.map((c) => c[0]).find((a) => a.key.endsWith(`:${order}`));
      expect(again.message).toContain('한 명도 없어요');
    }
    expect(captureError).not.toHaveBeenCalled();
    for (const lost of [{ ok: true, alerted: false }, { ok: false, alerted: true }]) {
      captureError.mockClear();
      alertAgain.mockResolvedValue(lost);
      await run('ORD-E', {});
      expect(captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ orderID: 'ORD-E', step: 'dispatchNotice' }));
    }
  });
});
