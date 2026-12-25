/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 디스코드가 주 길이어도 같은 일이 다시 오면 알림은 한 번뿐이다 (2026-12-19).
 * notify.js·_telegram.js 는 **실제 코드**이고 fetch 만 가짜다 — delivery 값이 어긋나면 여기서 되풀이된다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

let db: any;
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({ appendBooking: vi.fn(async () => ({ appendedRow: '시트1!A2' })), updateBookingStatus: vi.fn(async () => true) }));
vi.mock('../../api/_send-email.js', () => ({ sendBookingConfirmation: vi.fn(async () => undefined), buildDefaultConfirmationEmail: () => ({ subject: 's', html: 'h', text: 't' }) }));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: vi.fn(async () => null) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: vi.fn(async () => null) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/booking-confirm.js', () => ({ confirmBookingAsPaid: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/paypal.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api-m.paypal.com' }),
}));

const { default: processor } = await import('../../api/booking-processor.js');
const { default: webhook } = await import('../../api/paypal-webhook.js');

const ENV = ['VERCEL_ENV', 'VERCEL_URL', 'INTERNAL_API_TOKEN', 'PAYPAL_WEBHOOK_ID', 'PAYPAL_ENV', 'DISCORD_WEBHOOK_URL', 'OPERATOR_ALERT_PRIMARY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
const saved: Record<string, string | undefined> = {};
let discord: string[];
let telegram: string[];
let discordStatus: number;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, {
    VERCEL_ENV: 'production', VERCEL_URL: 'unit.vercel.app', INTERNAL_API_TOKEN: 'secret-tok', PAYPAL_WEBHOOK_ID: 'LIVE-WH-ID',
    DISCORD_WEBHOOK_URL: 'https://discord.invalid/hook', OPERATOR_ALERT_PRIMARY: 'discord',
  });
  discord = []; telegram = []; discordStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const u = String(url);
    if (u.startsWith('https://discord.invalid')) { discord.push(JSON.parse(init.body).content); return { ok: discordStatus < 300, status: discordStatus, json: async () => (discordStatus < 300 ? { id: 'm1' } : null), text: async () => '' }; }
    if (u.startsWith('https://api.telegram.org')) telegram.push(u);
    return { ok: true, status: 200, json: async () => ({ ok: true, verification_status: 'SUCCESS' }), text: async () => '' };
  }));
  for (const m of ['warn', 'error', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('booking-processor', () => {
  const PATH = 'bookings/ORD-DC-1';
  async function run() {
    const out: any = {};
    const res: any = { setHeader() {}, status(c: number) { out.code = c; return res; }, json(b: any) { out.body = b; return res; }, end() { return res; } };
    await processor({ method: 'POST', headers: { 'x-internal-token': 'secret-tok' }, body: { orderID: 'ORD-DC-1', payerEmail: 'buyer@example.com', payerName: 'Buyer', amount: '9.90', product: 'charter', tourDate: '2026-08-01' } } as any, res);
    return String(out.body?.data?.steps?.telegram);
  }
  beforeEach(() => {
    db = createFakeFirestore({ [PATH]: { paymentVerified: true, captureID: 'CAP-1', amountUSD: 9.9, amountKRW: 14454, capturedExchangeRate: 1460, bookingRef: 'CT-DC-1' } });
  });

  it('두 통이 sent 로 기록되고, 다시 돌려도 0번 — 텔레그램 0번', async () => {
    expect(await run()).toBe('ok');
    expect(db.__get(PATH)).toMatchObject({ telegramDispatchSentAtState: 'completed', telegramPaymentSentAtState: 'completed' });
    expect(discord).toHaveLength(2);
    await run();
    expect(discord).toHaveLength(2);
    expect(telegram).toHaveLength(0);
    expect(discord.join('\n')).not.toMatch(/Buyer|buyer@example\.com/);
  });

  it('디스코드 5xx(갔는지 모름) + 텔레그램 설정 없음 → 격리, 다시 보내지 않는다', async () => {
    discordStatus = 500;
    await run();
    expect(db.__get(PATH)).toMatchObject({ telegramPaymentSentAtState: 'outcome_unknown' });
    await run();
    expect(discord).toHaveLength(2);
  });

  it('디스코드 404(확실히 안 감) → 선점이 풀려 다음에 다시 보낸다', async () => {
    discordStatus = 404;
    await run();
    expect(db.__get(PATH)).not.toHaveProperty('telegramPaymentSentAtState');
    discordStatus = 200;
    expect(await run()).toBe('ok');
    expect(discord).toHaveLength(4);
  });
});

describe('paypal-webhook — 미결제로 닫은 주문에 결제 완료', () => {
  const ORDER = '7R20TOMBSTONE00X';
  async function fire(eventId: string) {
    const out = { code: 0, body: '' };
    await webhook({
      method: 'POST',
      headers: { 'paypal-transmission-id': eventId, 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-sig': 'sig', 'paypal-transmission-time': '2026-11-01T00:00:00Z' },
      body: JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP-R20', amount: { value: '100.00', currency_code: 'USD' }, supplementary_data: { related_ids: { order_id: ORDER } } } }),
    } as any, { writeHead(c: number) { out.code = c; }, end(b?: string) { out.body = b || ''; } } as any);
    return out;
  }
  beforeEach(() => {
    db = createFakeFirestore({ [`used_paypal_orders/${ORDER}`]: { status: 'void_not_captured', captureState: 'not_captured', reason: 'no_attempt_record', flow: 'single', environment: 'live', voidedAtMs: 1, voidedAt: '2026-11-01T00:00:00.000Z', claimUntil: 0 } });
  });

  it('200 + 알림 1번, 다시 와도 1번', async () => {
    const first = await fire('txn-1');
    expect(first.code).toBe(200);
    expect(JSON.parse(first.body)).toMatchObject({ status: 'payment_review' });
    expect(discord).toHaveLength(1);
    expect(discord[0]).toContain(`예약번호: ${ORDER}`);
    expect(discord[0]).toContain('예약으로 받을지 환불할지 정해 주세요');
    expect((await fire('txn-2')).code).toBe(200);
    expect(discord).toHaveLength(1);
    expect(telegram).toHaveLength(0);
  });

  it('디스코드가 안 받으면 503 → 다시 왔을 때 보내고 기록한다', async () => {
    discordStatus = 404;
    expect((await fire('txn-3')).code).toBe(503);
    discordStatus = 200;
    expect((await fire('txn-3')).code).toBe(200);
    expect((await fire('txn-4')).code).toBe(200);
    expect(discord).toHaveLength(2);
  });
});
