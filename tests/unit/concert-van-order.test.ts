/**
 * createPaypalOrder + concert private van — the real handler with Firestore, PayPal and the concert file faked.
 * Locks: the server alone decides price, venue, show time and booking text; every doubtful input is refused before a PayPal
 * order exists; screen USD = PayPal USD = snapshot USD.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONCERTS, HOTEL, OPTIONS, PHONE, RETURN, ROUND, SHOW_BY_ZONE, SPEC, orderBody, tablePrice, usdOf } from './helpers/concert-van-fixture';

const state = vi.hoisted(() => ({ concertFile: '' as string | null, snapshots: [] as Record<string, unknown>[], coupon: null as null | Record<string, unknown> }));

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  const readFileSync = ((path: string, ...rest: unknown[]) => {
    if (!String(path).endsWith('kpopConcerts.json')) return (actual.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    if (state.concertFile === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return state.concertFile;
  }) as typeof actual.readFileSync;
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async (data: Record<string, unknown>) => { state.snapshots.push(data); },
    get: async () => ({ exists: false, data: () => ({}) }),
  }) }) }),
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async (token: string) => ({ uid: token, email: `${token}@Example.invalid` }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));
vi.mock('../../api/_shared/coupon-charge.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/_shared/coupon-charge.js')>()),
  verifyCouponForCharge: async () => state.coupon || { valid: false },
}));

const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
const { evaluateRefundPolicy } = await import('../../api/_refund-policy.js');

const paypalOrders = () => (global.fetch as unknown as { mock: { calls: [string, { body: string }][] } }).mock.calls.map(([, init]) => JSON.parse(init.body).purchase_units[0]);
async function create(body: unknown, headers = {}) {
  const out = { status: 0, text: '' };
  await createPaypalOrder({ method: 'POST', headers, body }, {
    writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.text = text || ''; },
  });
  return { status: out.status, body: JSON.parse(out.text) };
}
async function refused(body: unknown, status: number, code: string, headers = {}) {
  const out = await create(body, headers);
  expect(out, JSON.stringify(body)).toMatchObject({ status, body: { ok: false, code } });
  expect(global.fetch, 'no PayPal order').not.toHaveBeenCalled();
  expect(state.snapshots, 'no snapshot').toHaveLength(0);
}
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-20T00:00:00Z');
  state.concertFile = JSON.stringify(CONCERTS);
  state.snapshots.length = 0;
  state.coupon = null;
  global.fetch = vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 'FXORDER', status: 'CREATED' }) })) as never;
  vi.stubEnv('CONCERT_VAN_ENABLED', 'true'); // the server switch is off by default — the tests below sell with it on
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('server switch CONCERT_VAN_ENABLED (operator 2026-12-21: off by default)', () => {
  it.each([[undefined], [''], ['1'], ['TRUE'], ['yes'], [' true']])('%s → refused before any PayPal order', async (value) => {
    if (value === undefined) delete process.env.CONCERT_VAN_ENABLED; else vi.stubEnv('CONCERT_VAN_ENABLED', value);
    for (const code of OPTIONS) await refused(orderBody('seoul', code), 400, 'PRODUCT_NOT_ON_SALE');
  });
  it('only exactly "true" sells', async () => {
    const out = await create(orderBody('seoul', RETURN));
    expect(out.status).toBe(200);
    expect(global.fetch, 'PayPal order').toHaveBeenCalledTimes(1);
    expect(state.snapshots).toHaveLength(1);
  });
});

it('the order copy keeps the member who ordered, from the sign-in and not from the request', async () => {
  await create(orderBody('seoul', RETURN, {}, { userEmail: 'other@example.invalid' }), { authorization: 'Bearer m1' });
  await create(orderBody('seoul', RETURN, {}, { userEmail: 'other@example.invalid' }));
  expect(state.snapshots).toMatchObject([{ ownerUid: 'm1', ownerEmail: 'm1@example.invalid' }, { ownerUid: null, ownerEmail: '' }]);
});

describe('amount: screen = PayPal = snapshot', () => {
  it.each(Object.keys(SHOW_BY_ZONE).flatMap((zone) => OPTIONS.map((code) => [zone, code] as const)))('%s / %s', async (zone, code) => {
    const out = await create(orderBody(zone, code));
    const krw = tablePrice(zone, code);
    const usd = `${usdOf(krw)}.00`;
    expect(out).toMatchObject({ status: 200, body: { ok: true, data: { orderID: 'FXORDER', usdAmount: usd, krwAmount: krw } } });
    expect(paypalOrders()[0].amount).toEqual({ currency_code: 'USD', value: usd });
    expect(state.snapshots[0]).toMatchObject({ productType: code, expectedKRW: krw, expectedUSD: usd, expectedCurrency: 'USD' });
  });

  it('a night pickup, guide options, a vehicle, days, a slot and a price in the body change nothing', async () => {
    const out = await create(orderBody('inspire', ROUND, {}, {
      options: { licensedGuide: true, night: true, airportPicket: true, childSeat: true }, vehicle: 'sprinter', durationDays: 5, pickupTime: '23:30',
      customAmountKRW: 30_000, discountedPrice: 1, tourId: 't', tourSlotId: 's', bookingDate: '2027-01-02', slotCapacity: 8,
      dateStart: '2030-01-01', dateEnd: '2030-01-05', pickupLocation: 'X', dropoffLocation: 'X', memo: 'X', tourTime: '03:00', customerPhone: 'X',
      routeCoords: {}, airport: { terminal: 'T1' },
    }));
    expect(out.body.data).toMatchObject({ krwAmount: tablePrice('inspire', ROUND) });
    expect(state.snapshots[0]).toMatchObject({ vehicle: 'staria', durationDays: null, slotBooking: null, dateStart: '2027-01-02', dateEnd: '2027-01-02' });
  });

  it('expectedUSD is mandatory and must match', async () => {
    for (const expectedUSD of [undefined, null, 'x', '74', 0, -1, NaN]) await refused(orderBody('seoul', RETURN, {}, { expectedUSD }), 400, 'MISSING_EXPECTED_AMOUNT');
    const right = usdOf(tablePrice('seoul', RETURN));
    for (const expectedUSD of [right - 1, right + 1, right + 0.01]) await refused(orderBody('seoul', RETURN, {}, { expectedUSD }), 409, 'AMOUNT_MISMATCH');
  });

  it('a verified coupon lowers the charge and the screen must show the lowered amount', async () => {
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'true');
    state.coupon = { valid: true, kind: 'percent', discountPct: 5 };
    const krw = Math.round(tablePrice('goyang', ROUND) * 0.95);
    const coupon = { couponDocId: 'c', couponUserId: 'u' };
    const lowered = orderBody('goyang', ROUND, {}, { ...coupon, expectedUSD: usdOf(krw) });
    await refused(lowered, 409, 'COUPON_NOT_APPLIED'); // not signed in as the coupon's owner
    const owner = { authorization: 'Bearer u' };
    await refused(orderBody('goyang', ROUND, {}, coupon), 409, 'AMOUNT_MISMATCH', owner);
    expect((await create(lowered, owner)).status).toBe(200);
    expect(state.snapshots[0]).toMatchObject({ expectedKRW: krw, expectedUSD: `${usdOf(krw)}.00` });
  });
});

describe('snapshot = everything the booking needs, from the server', () => {
  it('return: show start is the refund time, no pickup time, venue → hotel', async () => {
    await create(orderBody('seoul', RETURN, { pickupTime: '03:00' }, { passengers: 7 }));
    expect(state.snapshots[0]).toMatchObject({
      productType: RETURN, passengers: 7, dateStart: '2027-01-02', dateEnd: '2027-01-02', tourTime: '18:00', pickupTime: '',
      pickupLocation: SPEC.concert_van.venues['kspo-dome'].name_en, dropoffLocation: HOTEL, customerPhone: PHONE,
      concertVan: { concertId: 'fx-seoul', artist: 'Fixture One', title: 'Fixture One Tour', showDate: '2027-01-02', showTime: '18:00',
        venueKey: 'kspo-dome', venue: SPEC.concert_van.venues['kspo-dome'].name_en, venueKo: SPEC.concert_van.venues['kspo-dome'].name_ko, zone: 'seoul', option: 'return' },
    });
    // The retention sweep clears top-level keys only, so no personal value may sit inside concertVan.
    const nested = JSON.stringify(state.snapshots[0].concertVan);
    for (const personal of ['Hotel', '가상로', '000']) expect(nested).not.toContain(personal);
  });

  it('round trip: hotel pickup time is both times, hotel → venue', async () => {
    await create(orderBody('goyang', ROUND));
    expect(state.snapshots[0]).toMatchObject({
      tourTime: '14:00', pickupTime: '14:00', pickupLocation: HOTEL, dropoffLocation: SPEC.concert_van.venues.kintex.name_en,
      concertVan: { showTime: '17:00', option: 'roundtrip', zone: 'goyang' },
    });
  });

  it('hyphen or upper-case codes are stored under the one real code', async () => {
    await create(orderBody('seoul', RETURN, {}, { productType: 'Concert-Van-Return' }));
    expect(state.snapshots[0].productType).toBe(RETURN);
  });

  it('PayPal text: the guest name of the product, no code, at most 127 characters', async () => {
    const long = CONCERTS.map((c) => ({ ...c, artist: 'Long Name '.repeat(20) }));
    state.concertFile = JSON.stringify(long);
    for (const [language, name] of [['en', 'Concert Private Van'], ['ja', 'コンサート貸切バン'], ['zh', '演唱会专车'], ['ko', '공연 전용 밴']]) {
      await create(orderBody('seoul', RETURN, {}, { language }));
      const { description } = paypalOrders().at(-1);
      expect(description).toContain(name);
      expect(description).toContain('2027-01-02');
      expect(description).not.toMatch(/concert_van|shuttle/i);
      expect(description.length).toBeLessThanOrEqual(127);
    }
  });
});

describe('refused before any PayPal order', () => {
  it('unknown concert, wrong date, switched-off concert, no start time, unknown venue', async () => {
    for (const van of [{ concertId: 'nope' }, { concertId: undefined }, { concertId: ['fx-seoul'] }, { showDate: '2027-01-04' }, { showDate: undefined },
      { showDate: '2027-1-2' }, { concertId: 'fx-off' }, { concertId: 'fx-no-time' }, { concertId: 'fx-unknown-venue' }]) {
      await refused(orderBody('seoul', RETURN, van), 400, 'CONCERT_NOT_FOUND');
    }
    for (const concertVan of [undefined, null, 'x', []]) await refused(orderBody('seoul', RETURN, {}, { concertVan }), 400, 'CONCERT_NOT_FOUND');
  });

  it.each([0, 8, 1.5, -1, '2', null])('%s people', async (passengers) => {
    await refused(orderBody('seoul', RETURN, {}, { passengers }), 400, 'INVALID_PASSENGERS');
  });

  it('hotel: name and full Seoul address needed, never shortened silently', async () => {
    for (const van of [{ hotelName: '' }, { hotelName: undefined }, { hotelName: 'https://example.invalid/x' }, { hotelName: 'H'.repeat(300) }, { hotelName: { a: 1 } },
      { hotelAddress: '' }, { hotelAddress: undefined }, { hotelAddress: '경기도 고양시 일산서구 가상로 1' }, { hotelAddress: '인천광역시 중구 가상로 1' },
      { hotelAddress: '부산광역시 중구 서울로 1' }, { hotelAddress: '서울특별시 해운대구 가상로 1' }, { hotelAddress: '서울특별시 중구' }, { hotelAddress: '서울특별시 중구 가상로' },
      { hotelAddress: `서울특별시 중구 ${'가'.repeat(300)} 1` }, { hotelAddress: 'Gasang-ro 1, Jung-gu, Seoul' }]) {
      await refused(orderBody('seoul', RETURN, van), 400, 'INVALID_HOTEL');
    }
    for (const hotelAddress of ['서울 중구 가상로 1', '서울시 강남구 가상대로 12길 3', '대한민국 서울특별시 동대문구 가상로 1 지하 1층']) {
      expect((await create(orderBody('seoul', RETURN, { hotelAddress }))).status, hotelAddress).toBe(200);
    }
  });

  it('phone with country code (or a Korean number) needed', async () => {
    for (const phone of [undefined, '', '123', '1 555 010 0000', 'call me', '+', '+999 000 0000 <b>', '+090-0000-0000', `+${'0'.repeat(16)}`, '090-0000-0000', '000-0000-0000', '010-0000', '010-0000-000', '+82 10-0000-000', '+82 (0)10-0000-000', '02-0000', '02-000-000', '+82 2-000-000', '031-000-000', '+82 (0)31-000-000', '070-0000-000', '010-0000-00000', '011-000-0000', '0507-000-000', '+82 507-000-000', '039-000-0000', '+999 000 0']) await refused(orderBody('seoul', RETURN, { phone }), 400, 'INVALID_PHONE');
    for (const phone of ['+999-000-000-000', '010-0000-0000', '+82 10-0000-0000', '+82 (0)10-0000-0000', '02-000-0000', '02-0000-0000', '+82 2-000-0000', '031-000-0000', '+82 (0)31-0000-0000', '070-0000-0000', '0500-0000-0000', '0507-000-0000', '064-000-0000', '+999 (00) 0000 0000']) expect((await create(orderBody('seoul', RETURN, { phone }))).status, phone).toBe(200);
  });

  it('round trip pickup: inside the zone window only', async () => {
    const lead = (zone: string) => SPEC.concert_van.zones[zone].pickup_min_lead_minutes;
    const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    expect(Object.fromEntries(Object.keys(SHOW_BY_ZONE).map((z) => [z, lead(z)]))).toEqual({ seoul: 90, goyang: 120, incheon_city: 120, inspire: 150 });
    for (const [zone, show] of Object.entries(SHOW_BY_ZONE)) {
      const [h, m] = CONCERTS.find((c) => c.id === show.concertId)!.startTimes[show.showDate].split(':').map(Number);
      const start = h * 60 + m;
      for (const pickupTime of [clock(start - lead(zone)), clock(start - 360)]) expect((await create(orderBody(zone, ROUND, { pickupTime }))).status, `${zone} ${pickupTime}`).toBe(200);
      vi.mocked(global.fetch).mockClear();
      state.snapshots.length = 0;
      for (const pickupTime of [clock(start - lead(zone) + 1), clock(start - 361), clock(start), clock(start + 1), undefined, '', '9:00', '25:00', '1400', 1400]) {
        await refused(orderBody(zone, ROUND, { pickupTime }), 400, 'INVALID_PICKUP_TIME');
      }
    }
  });

  it('old shuttle codes cannot be ordered', async () => {
    for (const productType of ['kpop_shuttle_oneway', 'kpop_shuttle_roundtrip', 'kpop-shuttle-oneway']) {
      await refused({ productType, passengers: 2, dateStart: '2027-01-02', dateEnd: '2027-01-02', pickupTime: '14:00', expectedUSD: 52 }, 400, 'PRODUCT_NOT_ON_SALE');
      await refused(orderBody('seoul', RETURN, {}, { productType }), 400, 'PRODUCT_NOT_ON_SALE');
    }
  });
});

describe('cutoff: 24 hours before the show starts (return) or the hotel pickup (round trip)', () => {
  // fx-newyear: 2026-12-31 21:00 KST = 12:00Z, 2027-01-01 09:00 KST = 2027-01-01T00:00Z (its cutoff is still 31 December in Korea).
  it.each([
    ['2026-12-31', '2026-12-30T11:59:00Z', '2026-12-30T12:00:00Z', '2026-12-30T12:01:00Z'],
    ['2027-01-01', '2026-12-30T23:59:00Z', '2026-12-31T00:00:00Z', '2026-12-31T00:01:00Z'],
  ])('%s', async (showDate, before, exact, after) => {
    const body = () => orderBody('seoul', RETURN, { concertId: 'fx-newyear', showDate }, { dateStart: '2030-01-01', pickupTime: '23:00' });
    for (const open of [before, exact]) { at(open); expect((await create(body())).status, open).toBe(200); }
    vi.mocked(global.fetch).mockClear();
    state.snapshots.length = 0;
    at(after);
    await refused(body(), 400, 'BOOKING_CLOSED');
    expect((await create(body())).body.cutoffHours).toBe(24);
  });

  it('a round trip closes 24 hours before its own pickup, so a fresh order can still be cancelled for free', async () => {
    at('2027-01-01T03:00:00Z'); // 24 h before the 12:00 KST pickup on 2 January; the show starts at 18:00
    const { tourTime, dateStart } = (await create(orderBody('seoul', ROUND, { pickupTime: '12:00' })), state.snapshots.at(-1)) as { tourTime: string; dateStart: string };
    expect(evaluateRefundPolicy({ tourDate: dateStart, tourTime, now: new Date() }).refundPercent).toBe(100);
    expect((await create(orderBody('seoul', ROUND, { pickupTime: '12:00' }))).status).toBe(200);
    vi.mocked(global.fetch).mockClear();
    state.snapshots.length = 0;
    at('2027-01-01T03:01:00Z');
    expect((await create(orderBody('seoul', ROUND, { pickupTime: '12:01' }))).status, 'a later pickup is still open').toBe(200);
    vi.mocked(global.fetch).mockClear();
    state.snapshots.length = 0;
    await refused(orderBody('seoul', ROUND, { pickupTime: '12:00' }), 400, 'BOOKING_CLOSED');
  });
});

describe('the concert file', () => {
  it('missing or broken → only this product stops (503), other orders go through', async () => {
    for (const file of [null, '{', '{}']) {
      state.concertFile = file;
      await refused(orderBody('seoul', RETURN), 503, 'CONCERT_DATA_UNAVAILABLE');
      expect((await create({ productType: 'airport_seoul_central', vehicle: 'staria_9', passengers: 2, dateStart: '2027-01-02', pickupTime: '10:00' })).status).toBe(200);
      vi.mocked(global.fetch).mockClear();
      state.snapshots.length = 0;
    }
  });

  it('other products write no van fields to the snapshot', async () => {
    await create({ productType: 'airport_seoul_central', vehicle: 'staria_9', passengers: 2, dateStart: '2027-01-02', pickupTime: '10:00', concertVan: { concertId: 'fx-seoul' } });
    for (const key of ['concertVan', 'tourTime', 'pickupTime', 'pickupLocation', 'dropoffLocation', 'customerPhone']) expect(state.snapshots[0], key).not.toHaveProperty(key);
  });
});

it('a page opened before the show moved: new start time or venue → nothing is charged until the guest reloads', async () => {
  for (const code of OPTIONS) {
    for (const old of [{ showTime: '19:00' }, { venueKey: 'gocheok-sky-dome' }, { showTime: undefined }]) await refused(orderBody('seoul', code, old), 409, 'CONCERT_CHANGED');
  }
});
