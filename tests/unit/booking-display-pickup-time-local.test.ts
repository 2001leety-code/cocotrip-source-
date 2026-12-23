import { beforeEach, describe, expect, it, vi } from 'vitest';

type Fixture = Record<string, unknown>;

const h = vi.hoisted(() => ({
  doc: { current: {} as Record<string, unknown> },
  evaluateRefundPolicy: vi.fn(),
}));

vi.mock('../../api/_refund-policy.js', () => ({ evaluateRefundPolicy: h.evaluateRefundPolicy }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/user-auth.js', () => ({
  verifyUserToken: vi.fn(async () => ({ ok: true, email: 'member@example.invalid', emailVerified: true })),
}));
vi.mock('../../api/_shared/booking-access.js', async (original) => ({
  ...(await original() as object),
  AUTH_REQUIRED_MESSAGE: 'DEMO auth required',
  verifyGuestManageToken: vi.fn(() => ({ ok: true, payload: { oid: 'DEMO-ORDER-1' } })),
  matchGuestBooking: vi.fn(() => ({ ok: true })),
  emailLookupForms: (e: string) => [e],
  isMemberBooking: () => true,
}));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  const snap = (docs: unknown[]) => ({ docs });
  const db = {
    collection: (name: string) => ({
      where: (field: string) => {
        const rows = field === 'userEmail' ? [{ id: 'DEMO-ORDER-1', data: () => h.doc.current }] : [];
        const get = async () => snap(rows);
        return { orderBy: () => ({ limit: () => ({ get }) }), limit: () => ({ get }) };
      },
      doc: (id: string) => ({
        id,
        get: async () => ({ exists: name === 'bookings', data: () => h.doc.current }),
      }),
    }),
    getAll: async (...refs: unknown[]) => refs.map(() => ({ exists: false, data: () => ({}) })),
  };
  return { initAdminDb: () => db };
});

import memberHandler from '../../api/my-bookings.js';
import guestHandler from '../../api/booking-manage.js';

const MEMO = 'DEMO-RAW-MEMO-MARKER';
const ITINERARY = 'DEMO-RAW-ITINERARY-MARKER';
const TOUR_DATE = '2027-01-15';

const booking = (extra: Fixture): Fixture => ({
  bookingRef: 'DEMO-REF',
  status: 'CONFIRMED',
  productType: 'DEMO_RIDE',
  tourDate: TOUR_DATE,
  captureID: 'DEMO-CAPTURE',
  payerEmail: 'guest@example.invalid',
  memo: MEMO,
  itineraryData: { note: ITINERARY },
  ...extra,
});

async function call(handler: (req: unknown, res: unknown) => Promise<unknown>, req: Fixture) {
  const out = { status: 0, body: '' };
  const res = {
    writeHead: (status: number) => { out.status = status; },
    end: (body: string) => { out.body = body || ''; },
  };
  await handler(req, res);
  return { status: out.status, text: out.body, json: JSON.parse(out.body) };
}

const memberReq = { method: 'GET', url: '/api/my-bookings', headers: { host: 'example.invalid' } };
const guestReq = { method: 'POST', body: { manageToken: 'DEMO-TOKEN' } };

// [name, booking, time the guest sees, start the refund counts from (refund-start-time.js)]
// When the guest sees a time, the refund counts from that same time (Astra 2026-12-23).
const cases: Array<[string, Fixture, string, string]> = [
  ['pickupTime 00:05 beats tourTime', { pickupTime: '00:05', tourTime: '14:00' }, '00:05', '00:05'],
  ['pickupTime 00:00 beats tourTime', { pickupTime: '00:00', tourTime: '14:00' }, '00:00', '00:00'],
  ['pickupTime 23:55 beats tourTime', { pickupTime: '23:55', tourTime: '09:30' }, '23:55', '23:55'],
  ['explicit empty pickupTime ignores stale tourTime', { pickupTime: '', tourTime: '14:00' }, '', '14:00'],
  ['invalid 24:01 pickupTime ignores stale tourTime', { pickupTime: '24:01', tourTime: '14:00' }, '', '14:00'],
  ['tourTime-only is normalized', { tourTime: '9:05' }, '09:05', '09:05'],
  ['no time at all: the guest sees none, the refund counts from the standard departure', {}, '', '09:00'],
  ['ai-planner shows no ride time', { productType: 'ai-planner-demo', pickupTime: '10:00', tourTime: '11:00' }, '', '10:00'],
];

describe('displayPickupTime on member and guest booking responses', () => {
  beforeEach(() => {
    h.evaluateRefundPolicy.mockReset();
    h.evaluateRefundPolicy.mockReturnValue({ canRefund: true, canModify: true, refundPercent: 100, hoursUntilTour: 99 });
  });

  it.each(cases)('%s', async (_name, extra, expected, policyTime) => {
    h.doc.current = booking(extra);
    const stored = extra.tourTime;

    const member = await call(memberHandler, memberReq);
    expect(member.status).toBe(200);
    expect(member.json.data.bookings).toHaveLength(1);
    expect(member.json.data.bookings[0].displayPickupTime).toBe(expected);

    const guest = await call(guestHandler, guestReq);
    expect(guest.status).toBe(200);
    expect(guest.json.data.displayPickupTime).toBe(expected);
    expect(guest.json.data.tourTime).toBe(stored || '');

    expect(h.evaluateRefundPolicy).toHaveBeenCalledTimes(2);
    for (const [args] of h.evaluateRefundPolicy.mock.calls) {
      expect(args.tourDate).toBe(TOUR_DATE);
      expect(args.tourTime).toBe(policyTime);
    }

    for (const text of [member.text, guest.text]) {
      expect(text).not.toContain(MEMO);
      expect(text).not.toContain(ITINERARY);
    }
    expect(Object.keys(member.json.data.bookings[0])).not.toContain('memo');
    expect(Object.keys(guest.json.data)).not.toContain('memo');
    expect(Object.keys(guest.json.data)).not.toContain('itineraryData');
  });
});
