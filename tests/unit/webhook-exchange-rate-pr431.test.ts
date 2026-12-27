/* eslint-disable @typescript-eslint/no-explicit-any -- handler/Firestore stand-ins. */
/**
 * Dollar rate when a booking has no stored dollar amount (PR #431 slot, rewritten 2026-12-26).
 *
 * The payment files typed 1380, then 1430, and let KRW_USD_RATE / VITE_USD_KRW_RATE win. The site has sold
 * at the price book rate (1,350 won) since 2026-09-24, so a guest who paid the right dollars was checked
 * against a smaller number. All of them now read USD_TO_KRW (price book). A stored dollar amount or a
 * stored rate always wins: finished bookings are never priced again.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import spec from '../../src/data/pricing_spec.json';

const h = vi.hoisted(() => ({ db: null as any, confirm: vi.fn(), refund: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: async () => ({}) }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/booking-confirm.js', () => ({ confirmBookingAsPaid: h.confirm }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, email: 'a@x.invalid', uid: 'admin1' }) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: h.refund }));
vi.mock('../../api/_shared/slot-capacity.js', () => ({ releaseSlotForCanceledOrder: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined), maskEmailForLog: () => '' }));
vi.mock('../../api/_shared/paypal.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://api-m.paypal.com' }),
}));

const { default: webhook } = await import('../../api/paypal-webhook.js') as any;
const { default: adminAction } = await import('../../api/admin-booking-action.js') as any;

const RATE = spec.charter_usd_fix_rate;
const REF = 'CT-20261226-001';

function answer() {
  const out = { status: 0, body: null as any };
  return { out, res: { writeHead: (s: number) => { out.status = s; }, end: (b?: string) => { out.body = b ? JSON.parse(b) : null; } } };
}
async function paid(dollars: string, pending: object) {
  h.db = createFakeFirestore({ [`pending_bookings/${REF}`]: { status: 'PENDING', paypalEnvironment: 'live', ...pending } });
  const { out, res } = answer();
  await webhook({
    method: 'POST',
    headers: { 'paypal-transmission-id': 'E-1', 'paypal-auth-algo': 'a', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-sig': 's', 'paypal-transmission-time': '2026-12-26T00:00:00Z' },
    body: JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'TX-1', note_to_payee: REF, amount: { value: dollars, currency_code: 'USD' } } }),
  }, res);
  return out.body.status;
}
async function partialRefund(krw: number, booking: object) {
  h.db = createFakeFirestore({
    [`pending_bookings/${REF}`]: { status: 'CONFIRMED', priceKRW: 350_000, paypalTransactionId: 'TX-1' },
    'bookings/TX-1': { status: 'CONFIRMED', amountKRW: 350_000, captureID: 'CAP-1', currency: 'USD', ...booking },
  });
  h.refund.mockClear();
  const { out, res } = answer();
  await adminAction({ method: 'POST', url: '/api/admin-booking-action', headers: { host: 'unit.test' }, body: { action: 'mark-refunded', bookingRef: REF, refundedKRW: krw } }, res);
  return out.status === 200 ? h.refund.mock.calls.at(-1)![0].refundUSD : { ...out.body, sent: h.refund.mock.calls.length };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.confirm.mockResolvedValue({ ok: true, bookingId: 'B1' });
  h.refund.mockResolvedValue({ ok: true, final: true, refund: { id: 'RF-1', status: 'COMPLETED' } });
  vi.stubEnv('PAYPAL_WEBHOOK_ID', 'WH');
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('PAYPAL_ENV', '');
  // The old settings must not win over the price book any more.
  vi.stubEnv('KRW_USD_RATE', '1430');
  vi.stubEnv('VITE_USD_KRW_RATE', '1430');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ verification_status: 'SUCCESS' }), text: async () => '' })));
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Payment files use the price book rate when no dollar amount is stored', () => {
  it('a guest who paid the dollars shown on the site is confirmed, not held as a wrong amount', async () => {
    expect(RATE).toBe(1350);
    expect(await paid('259.26', { priceKRW: 350_000 })).not.toBe('amount_mismatch');
    expect(h.confirm).toHaveBeenCalledTimes(1);
  });

  it('a short payment is still held', async () => {
    expect(await paid('244.76', { priceKRW: 350_000 })).toBe('amount_mismatch'); // 350,000 / 1,430
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it('the stored dollar amount wins over any rate', async () => {
    expect(await paid('250.00', { priceKRW: 350_000, priceUSD: 250 })).not.toBe('amount_mismatch');
    expect(await paid('259.26', { priceKRW: 350_000, priceUSD: 250 })).toBe('amount_mismatch');
  });

  it('partial refund: a share of the dollars the guest paid, never a guess from a rate', async () => {
    expect(await partialRefund(175_000, { amountUSD: '259.00' })).toBe('129.50');
    expect(await partialRefund(175_000, { receivedUSD: 244.76 })).toBe('122.38'); // sold at an older rate
    expect(await partialRefund(175_000, { amountUSD: '259.00', receivedUSD: 258 })).toBe('129.50');
  });

  it('partial refund: with no dollar amount at all nothing is sent', async () => {
    for (const booking of [{}, { amountUSD: null }, { amountUSD: 'x' }]) {
      expect(await partialRefund(135_000, booking)).toMatchObject({ code: 'REFUND_USD_UNKNOWN', sent: 0 });
    }
  });
});

describe('No file types the dollar rate again', () => {
  const root = resolve(__dirname, '../..');
  const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(root, path)).isDirectory()) return name === 'node_modules' ? [] : files(path);
    return /\.(?:m?js|tsx?)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
  const code = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

  it('no server file reads the rate from a setting', () => {
    expect(files('api').filter((path) => /KRW_USD_RATE|USD_KRW_RATE/.test(code(path)))).toEqual([]);
  });

  it('a typed spare for the price book rate is the price book number', () => {
    const wrong = [...files('api'), ...files('src')].flatMap((path) => [...code(path).matchAll(/(?:charter_usd_fix_rate|policy_krw_per_usd|usdRate\s*:|USD_KRW\w*\)?)\s*\)?\s*(?:\|\||:)?\s*(1[34]\d\d)\b/g)]
      .filter((m) => Number(m[1]) !== RATE).map((m) => `${path}: ${m[0]}`));
    expect(wrong).toEqual([]);
    expect(spec.policy_krw_per_usd).toBe(RATE);
  });
});
