/* eslint-disable @typescript-eslint/no-explicit-any -- handler / Firestore fakes (same set-up as modify-booking-date-change). */
/** The show decides the date of a concert van: no date change online, only a pointer to WhatsApp, and nothing is written. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import { kstDatePlusDays } from '../../api/_shared/calendar-date.js';
import { RETURN, ROUND, vanBooking } from './helpers/concert-van-fixture';

let db: ReturnType<typeof createFakeFirestore>;
const mail = vi.fn(async () => ({ sent: true }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'u1', email: 'm@example.invalid' }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/booking-change-emails.js', () => ({ sendBookingChangeEmail: () => mail() }));
const { default: handler } = await import('../../api/modifyBooking.js');

const FROM = kstDatePlusDays(Date.now(), 30);
const PATH = 'bookings/ORD-V';
const booking = (over: Record<string, unknown>) => ({
  bookingRef: 'ORD-V', orderID: 'ORD-V', userEmail: 'm@example.invalid', uid: 'u1', payerEmail: 'm@example.invalid', status: 'CONFIRMED',
  paypalEnvironment: 'live', language: 'en', ...over, tourDate: FROM,
});
async function changeDate() {
  const out = { status: 0, body: '' };
  await handler({ method: 'POST', url: '/api/modifyBooking', headers: { authorization: 'Bearer t', host: 'unit.test' },
    body: { bookingID: 'ORD-V', changes: { tourDate: kstDatePlusDays(Date.now(), 40) }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' } } as any,
  { writeHead: (c: number) => { out.status = c; }, end: (b?: string) => { out.body = b || ''; } } as any);
  return { status: out.status, json: JSON.parse(out.body) };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('VERCEL_ENV', 'production'); });

describe('modifyBooking — concert van', () => {
  it.each([RETURN, ROUND] as const)('%s: date change refused, WhatsApp named, document unchanged', async (code) => {
    const doc = booking(vanBooking(code));
    db = createFakeFirestore({ [PATH]: doc });
    const { status, json } = await changeDate();
    expect(status).toBe(409);
    expect(json).toMatchObject({ ok: false, code: 'CONCERT_VAN_DATE_FIXED' });
    expect(json.error).toMatch(/WhatsApp/);
    expect((await db.collection('bookings').doc('ORD-V').get()).data()).toEqual(doc);
    expect(mail).not.toHaveBeenCalled();
  });

  it('other products do not get this answer', async () => {
    db = createFakeFirestore({ [PATH]: booking({ ...vanBooking(RETURN), productType: 'charter_seoul_city' }) });
    expect((await changeDate()).json.code).not.toBe('CONCERT_VAN_DATE_FIXED');
  });
});
