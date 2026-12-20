/* eslint-disable @typescript-eslint/no-explicit-any -- processor / Firestore fakes (same set-up as booker-contact-processor). */
/** booking-processor + concert private van: the concert facts come from the booking document; without them nothing is sent. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { RETURN, ROUND, vanBooking } from './helpers/concert-van-fixture';

const sent = vi.hoisted(() => [] as { to: string; booking: any }[]);
let db: ReturnType<typeof createFakeFirestore>;
const record = (to: string, answer: unknown) => vi.fn(async (booking: any) => { sent.push({ to, booking: { ...booking } }); return answer; });
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_telegram.js', () => ({ sendDispatchAlert: record('dispatch', { ok: true }), sendBookingPaymentAlert: record('payment', { ok: true }), sendErrorAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_google-sheets.js', () => ({ appendBooking: record('sheet', { appendedRow: 'S!A2' }), updateBookingStatus: vi.fn(async () => true) }));
vi.mock('../../api/_send-email.js', () => ({
  sendBookingConfirmation: vi.fn(async () => undefined), sendEmail: vi.fn(async () => ({ ok: true })),
  buildDefaultConfirmationEmail: vi.fn((booking: any) => { sent.push({ to: 'mail', booking: { ...booking } }); return { subject: 's', html: 'h', text: 't' }; }),
}));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: record('voucher', null) }));
vi.mock('../../api/_create-wallet-pass.js', () => ({ createWalletPass: record('wallet', null) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: vi.fn(async () => 1430) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
const { default: handler } = await import('../../api/booking-processor.js');

async function run(product: typeof RETURN | typeof ROUND, doc: Record<string, unknown>) {
  db = createFakeFirestore({ 'bookings/ORD-VAN-1': {
    ...doc, bookingRef: 'ORD-VAN-1', paymentVerified: true, captureID: 'CAP', amountUSD: '74.00', amountKRW: 100_000, capturedExchangeRate: 1350, payerEmail: 'p@example.invalid', payerName: 'P', paypalEnvironment: 'sandbox',
  } });
  const out = { status: 0, body: null as any };
  // The request names the two places the wrong way round and another phone: only the booking document counts.
  const { tourDate, pickupLocation: dropoffLocation, dropoffLocation: pickupLocation, paxCount, vehicleType } = vanBooking(product);
  const customerPhone = '+99 999 999 9999';
  await handler({ method: 'POST', headers: { 'x-internal-token': 'secret-tok' }, body: {
    orderID: 'ORD-VAN-1', payerEmail: 'p@example.invalid', payerName: 'P', amount: '74.00', product, tourDate, pickupLocation, dropoffLocation, paxCount, vehicleType, customerPhone, memo: '', language: 'en',
  } } as any, { setHeader() {}, status(c: number) { out.status = c; return this; }, json(b: any) { out.body = b; return this; }, end() { return this; } } as any);
  return out;
}
beforeEach(() => {
  sent.length = 0;
  vi.stubEnv('INTERNAL_API_TOKEN', 'secret-tok');
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('GOOGLE_SHEETS_SPREADSHEET_ID', 'S');
  vi.stubEnv('BOOKING_MANAGE_SIGNING_SECRET', 'b'.repeat(48));
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' })) as never;
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('return: mail, voucher, sheet and driver alert get the concert facts and an empty pickup time (not the show start)', async () => {
  const doc = vanBooking(RETURN);
  expect((await run(RETURN, doc)).status).toBe(200);
  expect(sent.map((s) => s.to)).toEqual(expect.arrayContaining(['mail', 'voucher', 'sheet', 'dispatch']));
  for (const { to, booking } of sent) expect(booking, to).toMatchObject({ concertVan: doc.concertVan, pickupTime: '', pickupLocation: doc.pickupLocation, dropoffLocation: doc.dropoffLocation, customerPhone: doc.customerPhone });
});

it('round trip: the hotel pickup time is passed on', async () => {
  const doc = vanBooking(ROUND);
  expect((await run(ROUND, doc)).status).toBe(200);
  expect(sent.map((s) => s.to)).toEqual(expect.arrayContaining(['mail', 'voucher', 'sheet', 'dispatch']));
  for (const { to, booking } of sent) expect(booking, to).toMatchObject({ pickupTime: '14:30', pickupLocation: doc.pickupLocation, dropoffLocation: doc.dropoffLocation, customerPhone: doc.customerPhone });
});

it('a van booking document without concert facts → retry later, nothing sent', async () => {
  const out = await run(RETURN, { ...vanBooking(RETURN), concertVan: undefined });
  expect(out).toMatchObject({ status: 503, body: { ok: false, code: 'BOOKING_DOC_UNAVAILABLE' } });
  expect(sent).toHaveLength(0);
});
