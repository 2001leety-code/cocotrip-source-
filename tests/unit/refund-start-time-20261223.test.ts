/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 환불·날짜 변경의 24시간 = 투어의 실제 시작 시각(한국 시간)부터 (운영자 2026-12-23 "투어 시작 전 24시간.").
 * 전에는 예약에 시각이 없어 투어 날 00:00 부터 셌다 → 저녁 6시 투어가 32시간 전에도 환불 거절.
 * 잠그는 것: 시작 시각 정하는 순서 · 네 화면(취소·예약 관리·내 예약·날짜 변경)이 같은 순간에 같은 답 ·
 *   24시간 정각 허용/1분 뒤 거절 · 옛 예약 문서를 고치지 않음. 실제 PayPal·Firestore·메일 없음.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

let db: ReturnType<typeof createFakeFirestore>;
const refundSpy = vi.fn<(args: any) => Promise<any>>();
const memberDocs: { list: any[] } = { list: [] };

vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: vi.fn(async (req: any) => (req.headers?.authorization
  ? { ok: true, email: 'm@example.com', uid: 'u1', emailVerified: true } : { ok: false, status: 401, error: 'x' })) }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({ refundPaypalCapture: (args: any) => refundSpy(args) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original() as object), notify: vi.fn(async () => ({ ok: true })), sendPlainOperatorAlert: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/booking-change-emails.js', () => ({ sendBookingChangeEmail: vi.fn(async () => ({ sent: true, voucherAttached: true })) }));
vi.mock('../../api/_shared/owned-cart-bookings.js', async (original) => ({ ...(await original() as object), loadOwnedCartBookings: async () => [] }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    ...db,
    runTransaction: db.runTransaction,
    getAll: async (...refs: any[]) => Promise.all(refs.map((r) => r.get())),
    collection: (name: string) => (name === 'bookings' ? {
      ...db.collection(name),
      doc: (id: string) => db.collection(name).doc(id),
      where: (field: string, _op: string, value: string | string[]) => { // 내 예약 목록 조회 세 가지(userEmail 정렬 · payerEmail · uid)
        const get = async () => ({ docs: memberDocs.list.filter((d: any) => (Array.isArray(value) ? value.includes(d.data()[field]) : d.data()[field] === value)) });
        return { orderBy: () => ({ limit: () => ({ get }) }), limit: () => ({ get }) };
      },
    } : db.collection(name)),
  }),
}));

const { refundStartTime, pickedOrderTime, promisedStart, EARLIER_START, PAGE_START, PROMISED_START } = await import('../../api/_shared/refund-start-time.js');
const { DEFAULT_DEPARTURE_TIME } = await import('../../api/_shared/booking-cutoff.js');
const { default: cancelHandler } = await import('../../api/cancelBooking.js');
const { default: manageHandler } = await import('../../api/booking-manage.js');
const { default: myBookingsHandler } = await import('../../api/my-bookings.js');
const { default: modifyHandler } = await import('../../api/modifyBooking.js');
const { default: previewHandler } = await import('../../api/refundPolicy.js');

const slotMemo = (at: string) => `Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +1 | Notes: x | Slot: s1 @ ${at}`;
const noSlotMemo = 'Tour: Seoul City Full-Day Tour | 2 pax | EN driver | Phone: +1 | Notes: x';

describe('refundStartTime — 시작 시각을 정하는 순서', () => {
  it.each<[string, any, string]>([
    ['확정 때 얼린 값이 먼저(그 뒤 메모가 바뀌어도)', { refundStartTime: '18:00', memo: slotMemo('23:30') }, '18:00'],
    ['공연 밴 귀가 = 공연 시작(pickupTime 은 일부러 빈칸)', { tourTime: '19:00', pickupTime: '', productType: 'concert_van_return' }, '19:00'],
    ['보이는 시각이 tourTime 보다 먼저 — 화면과 같은 시각으로 센다', { pickupTime: '00:00', tourTime: '14:00' }, '00:00'],
    ['거꾸로도 같다', { pickupTime: '23:55', tourTime: '09:30' }, '23:55'],
    ['설악산 새 코스 = 07:30 출발', { productType: 'charter_seoraksan', pickupTime: '' }, '07:30'],
    ['겨울 눈 새 코스 = 10:00 출발', { productType: 'charter_winter_snow' }, '10:00'],
    ['처리기가 남긴 픽업 시각', { pickupTime: '18:00', productType: 'airport_seoul_central' }, '18:00'],
    ['차터 마법사 픽업 시각', { itineraryData: { wizard: { pickupTime: '18:00' } }, productType: 'charter_transfer' }, '18:00'],
    ['투어 슬롯(메모)', { memo: slotMemo('18:00'), productType: 'charter_seoul_city' }, '18:00'],
    ['플랜 카드', { memo: 'Inline booking from plan p1 — Airport | Time: 18:00' }, '18:00'],
    ['나이트투어 = 집합 6시', { productType: 'tour_seoul_night', memo: noSlotMemo, pickupTime: '' }, '18:00'],
    ['나이트투어 — 하이픈 코드도', { productType: 'tour-seoul-night' }, '18:00'],
    ['DMZ = 서울 9시 출발(첫 정류지 10:20 보다 앞)', { productType: 'charter_dmz', memo: noSlotMemo, pickupTime: '' }, '09:00'],
    ['DMZ 라도 손님이 고른 시각이 먼저', { productType: 'charter_dmz', pickupTime: '10:00' }, '10:00'],
    ['시각을 묻지 않는 투어 = 표준 출발', { productType: 'charter_seoul_city', memo: noSlotMemo, pickupTime: '' }, '09:00'],
    ['꼴이 틀린 값은 건너뛴다', { refundStartTime: '25:00', tourTime: '9 am', memo: slotMemo('18:00') }, '18:00'],
    ['한 자리 시각', { tourTime: '9:05' }, '09:05'],
    ['빈 예약', null, '09:00'],
  ])('%s', (_name, booking, expected) => {
    expect(refundStartTime(booking)).toBe(expected);
  });

  it('페이지 첫 정류지와 같다 · 표준 출발보다 이른 투어가 빠지지 않는다 · 표준 출발 = 예약 창이 쓰는 값', async () => {
    const { TOURS, getTourProductType } = await import('../../src/data/tours');
    for (const tour of TOURS) {
      const code = getTourProductType(tour.id);
      const first = (tour as { startTime?: string }).startTime || tour.stops?.[0]?.time || '';
      if (!code || !/^\d\d:\d\d$/.test(first)) continue;
      const fixed = ({ ...PAGE_START, ...EARLIER_START } as Record<string, string>)[code];
      if (fixed) expect(fixed, tour.id).toBe(first);
      else expect(first >= DEFAULT_DEPARTURE_TIME, `${tour.id} 첫 정류지 ${first}`).toBe(true);
    }
    const dialog = readFileSync('src/components/tours/TourBookingDialog.tsx', 'utf8');
    expect(/TOUR_DEFAULT_PICKUP_TIME = '(\d\d:\d\d)'/.exec(dialog)![1]).toBe(DEFAULT_DEPARTURE_TIME);
    for (const m of dialog.matchAll(/pickupTime="(\d\d:\d\d)"/g)) expect(m[1]).toBe(DEFAULT_DEPARTURE_TIME);
  });
});

describe('promisedStart — 투어 예약창이 약속한 출발 시각 (2026-12-29)', () => {
  const memo = 'Tour: Majang Lake Bridge & North Korea View Tour | 2 pax | EN driver | Phone: x';
  it('목록 = src/data/tours.ts 에서 startTime 이 있는 투어 전부, 시각도 같다. 환불을 세는 시각과도 같다', async () => {
    const { TOURS, getTourProductType } = await import('../../src/data/tours');
    const page = Object.fromEntries(TOURS.filter((t) => (t as { startTime?: string }).startTime)
      .map((t) => [getTourProductType(t.id), (t as { startTime?: string }).startTime]));
    expect(PROMISED_START).toEqual(page);
    for (const [productType, at] of Object.entries(PROMISED_START)) expect(refundStartTime({ productType, memo }, { paidNow: true }), productType).toBe(at);
  });
  it.each([
    ['투어 예약창', { product: 'charter_majang', memo }, '09:00'],
    ['예약 문서 꼴', { productType: 'charter_seoraksan', memo }, '07:30'],
    ['약속하지 않은 투어', { product: 'charter_dmz', memo }, ''],
    ['서울 출발 경주(2026-12-29)', { product: 'charter_gyeongju_seoul', memo }, '06:00'],
    ['나이트투어(집합 시각은 따로 나온다)', { product: 'tour_seoul_night', memo }, ''],
    ['같은 상품 코드의 차터·플랜 예약', { product: 'charter_majang', memo: 'Notes: hi' }, ''],
    ['memo 없음', { product: 'charter_majang' }, ''], ['빈 예약', null, ''],
  ])('%s', (_name, booking, expected) => { expect(promisedStart(booking)).toBe(expected); });
  it('표준보다 일찍 떠나는 투어는 새 결제만 실제 출발부터 24시간을 센다. 옛 예약의 마감은 얼린 값이 없어도 당겨지지 않는다', () => {
    for (const [productType, at] of [['charter_gyeongju_seoul', '06:00'], ['charter_danyang', '07:00'], ['charter_nami_chuncheon', '08:00']]) {
      expect(refundStartTime({ productType, memo }, { paidNow: true }), productType).toBe(at);
      expect(refundStartTime({ productType, memo }), productType).toBe('09:00');
      expect(refundStartTime({ productType, memo, refundStartTime: at }), productType).toBe(at);
      expect(refundStartTime({ productType, memo, refundStartTime: '09:00' }), productType).toBe('09:00');
      expect(refundStartTime({ productType, pickupTime: '10:30' }), productType).toBe('10:30'); // 같은 코드의 차터는 고른 시각
    }
  });
});

it('값을 얼리는 결제 확정 자리만 새 출발 시각을 쓴다', () => {
  expect(readFileSync('api/capturePaypalOrder.js', 'utf8').match(/paidNow: true/g)).toHaveLength(1);
  for (const file of ['api/booking-manage.js', 'api/modifyBooking.js', 'api/my-bookings.js', 'api/cancelBooking.js', 'api/_crons/guest-day-before.js', 'api/_shared/driver-auto-next.js']) expect(readFileSync(file, 'utf8'), file).not.toContain('paidNow');
});

describe('pickedOrderTime — 주문 때 픽업 시각이 손님이 고른 시각인가', () => {
  it.each([
    ['18:00', 'charter_transfer', '18:00'], ['8:15', 'charter_seoul_city', '08:15'], ['14:00', 'charter_dmz', '14:00'],
    ['09:00', 'charter_dmz', ''], ['08:30', 'charter_dmz', '08:30'], ['18:00', 'tour_seoul_night', ''], ['07:30', 'charter_seoraksan', ''],
    ['25:00', 'charter_transfer', ''], [undefined, 'charter_transfer', ''],
  ])('%s · %s → "%s"', (at, product, expected) => { expect(pickedOrderTime(at, product)).toBe(expected); });
});

const ID = 'ORD-6PM';
const PATH = `bookings/${ID}`;
const TOUR_DATE = '2027-01-15';
const kst = (s: string) => new Date(`${s}+09:00`);
const base = (over: any = {}) => ({
  status: 'CONFIRMED', captureID: 'CAP-1', orderID: ID, bookingRef: 'CT-1', productType: 'charter_transfer',
  tourDate: TOUR_DATE, tourTime: '', amountUSD: '100.00', amountKRW: 135000, currency: 'USD', paxCount: 2, memo: '',
  paypalEnvironment: 'live', userEmail: 'm@example.com', uid: 'u1', payerEmail: 'm@example.com', language: 'en', ...over,
});
async function call(handler: any, method: string, url: string, body?: any) {
  const out = { status: 0, body: '' };
  const res = { writeHead(c: number) { out.status = c; }, end(b?: string) { out.body = b || ''; } };
  await handler({ method, url, headers: { host: 'unit.test', authorization: 'Bearer t' }, body }, res);
  return { status: out.status, json: out.body ? JSON.parse(out.body) : null };
}
/** 같은 순간에 네 곳에 묻는다. 취소는 문서를 바꾸므로 맨 뒤. */
async function askAll(doc: any, now: Date) {
  vi.setSystemTime(now);
  db = createFakeFirestore({ [PATH]: doc });
  memberDocs.list = [{ id: ID, data: () => doc }];
  const mine = (await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0];
  const memo = await call(modifyHandler, 'POST', '/api/modifyBooking', { bookingID: ID, changes: { memo: 'later please' } });
  db = createFakeFirestore({ [PATH]: doc });
  const cancel = await call(cancelHandler, 'POST', '/api/cancelBooking', { bookingID: ID, reason: 'x' });
  return { listRefund: mine.canRefund, listModify: mine.canModify, modify: memo.status === 200, cancel: cancel.status === 200 };
}

const saved: Record<string, string | undefined> = {};
let quiet: { mockRestore: () => void }[] = [];
beforeEach(() => {
  for (const k of ['VERCEL_ENV', 'PAYPAL_ENV', 'BOOKING_MANAGE_SIGNING_SECRET', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.VERCEL_ENV = 'production';
  process.env.BOOKING_MANAGE_SIGNING_SECRET = 'r'.repeat(48);
  vi.useFakeTimers({ toFake: ['Date'] });
  refundSpy.mockReset();
  refundSpy.mockResolvedValue({ ok: true, final: true, httpStatus: 201, refund: { id: 'RF-1', status: 'COMPLETED', amount: { value: '100.00', currency_code: 'USD' } } });
  quiet = (['log', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  quiet.forEach((s) => s.mockRestore());
  vi.useRealTimers();
});

const YES = { listRefund: true, listModify: true, modify: true, cancel: true };
const NO = { listRefund: false, listModify: false, modify: false, cancel: false };

describe('저녁 6시 시작 — 취소·변경·내 예약이 모두 시작 24시간 전까지 연다', () => {
  // 새 예약은 refundStartTime 이 있고, 나머지는 이미 있는 예약(그 칸 없음).
  const cases: Array<[string, any]> = [
    ['새 예약', { refundStartTime: '18:00' }],
    ['옛 예약 — 처리기가 남긴 픽업 시각', { pickupTime: '18:00' }],
    ['옛 예약 — 수동 결제 차터(마법사 입력이 문서에 남음)', { itineraryData: { wizard: { pickupTime: '18:00' } } }],
    ['옛 예약 — 투어 슬롯 메모', { productType: 'charter_seoul_city', memo: slotMemo('18:00') }],
    ['옛 예약 — 나이트투어', { productType: 'tour_seoul_night', pickupTime: '' }],
  ];
  it.each(cases)('%s: 32시간 전과 24시간 정각은 되고, 1분 지나면 안 된다', async (_name, over) => {
    const doc = base(over);
    expect(await askAll(doc, kst('2027-01-14T10:00:00'))).toEqual(YES);
    expect(await askAll(doc, kst('2027-01-14T18:00:00'))).toEqual(YES);
    expect(refundSpy).toHaveBeenCalledTimes(2);
    expect(await askAll(doc, kst('2027-01-14T18:01:00'))).toEqual(NO);
    expect(refundSpy, '마감 뒤에는 PayPal 환불을 부르지 않는다').toHaveBeenCalledTimes(2);
  });

  it('시각을 묻지 않는 투어는 표준 출발 09:00 기준', async () => {
    const doc = base({ productType: 'charter_seoul_city', memo: noSlotMemo, pickupTime: '' });
    expect(await askAll(doc, kst('2027-01-14T09:00:00'))).toEqual(YES);
    expect(await askAll(doc, kst('2027-01-14T09:01:00'))).toEqual(NO);
  });

  it('날짜 변경: 새 날짜도 저녁 6시부터 센다 — 새 시작 24시간 정각은 되고 1분 지나면 안 된다', async () => {
    const move = async (now: Date) => {
      vi.setSystemTime(now);
      db = createFakeFirestore({ [PATH]: base({ refundStartTime: '18:00', tourDate: '2027-01-20' }) });
      const r = await call(modifyHandler, 'POST', '/api/modifyBooking', { bookingID: ID, changes: { tourDate: TOUR_DATE }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' });
      return { status: r.status, doc: db.__get(PATH)! };
    };
    const ok = await move(kst('2027-01-14T18:00:00'));
    expect(ok.status).toBe(200);
    expect(ok.doc).toMatchObject({ tourDate: TOUR_DATE, refundStartTime: '18:00' });
    const late = await move(kst('2027-01-14T18:01:00'));
    expect(late.status).not.toBe(200);
    expect(late.doc.tourDate).toBe('2027-01-20');
  });

  it('게스트 예약 관리 화면도 같은 시각으로 세고, 옛 예약 문서는 고치지 않는다', async () => {
    const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
    const doc = base({ userEmail: '', uid: null, pickupTime: '18:00' });
    const ask = async (now: Date) => {
      vi.setSystemTime(now);
      db = createFakeFirestore({ [PATH]: doc });
      const before = JSON.stringify(db.__dump());
      const manageToken = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: TOUR_DATE }).token;
      const r = await call(manageHandler, 'POST', '/api/booking-manage', { manageToken });
      expect(JSON.stringify(db.__dump())).toBe(before);
      return r.json.data;
    };
    expect(await ask(kst('2027-01-14T10:00:00'))).toMatchObject({ canRefund: true, canModify: true, refundPercent: 100, hoursUntilTour: 32, displayPickupTime: '18:00' });
    expect(await ask(kst('2027-01-14T18:01:00'))).toMatchObject({ canRefund: false, canModify: false });
  });
});

// Astra 2026-12-23 꼭 3: 화면이 "날짜 변경"을 보여 주면 서버도 받아 준다(좌석 기록 규칙 = canMoveSeat 한 곳).
describe('날짜 변경 단추 = 서버가 실제로 받아 주는 예약만', () => {
  const SNAP = `paypal_order_snapshots/${ID}`;
  const SEAT = { tourId: 't1', tourSlotId: 's1', bookingDate: TOUR_DATE, slotCapacity: 8, passengers: 2 };
  it.each<[string, any, any, boolean]>([
    ['나이트투어 — 좌석 기록 없음(null)', { productType: 'tour_seoul_night' }, { slotBooking: null }, true],
    ['나이트투어 — 하이픈 코드 · 주문 기록 자체가 없음', { productType: 'tour-seoul-night' }, null, true],
    ['나이트투어 — 옛 예약에 좌석 기록이 없는데 지금은 시간대 좌석으로 판다', { productType: 'tour_seoul_night', memo: 'SEATS-NOW' }, { slotBooking: null }, false],
    ['나이트투어 — 좌석 기록이 반쪽', { productType: 'tour_seoul_night' }, { slotBooking: { tourId: 't1' } }, false],
    ['다른 투어 — 좌석 기록 없음', { productType: 'tour_hourly', pickupTime: '18:00' }, { slotBooking: null }, false],
    ['공항 픽업', { productType: 'airport_seoul_central', pickupTime: '18:00' }, { slotBooking: null }, false],
    ['전세차', { productType: 'charter_transfer', pickupTime: '18:00' }, { slotBooking: null }, true],
    ['전세차 — 좌석 기록이 반쪽', { productType: 'charter_seoul_city', pickupTime: '18:00' }, { slotBooking: { tourId: 't1' } }, false],
    ['슬롯 투어', { productType: 'charter_seoul_city', pickupTime: '18:00' }, { slotBooking: SEAT }, true],
    ['슬롯 투어 — 확정된 좌석이 없음', { productType: 'charter_seoul_city', pickupTime: '18:00', bookingRef: 'NO-SEAT' }, { slotBooking: SEAT }, false],
  ])('%s', async (_name, over, snapshot, movable) => {
    const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
    vi.setSystemTime(kst('2027-01-14T10:00:00')); // 32시간 전
    const seed = (doc: any) => { db = createFakeFirestore({ [PATH]: doc, ...(snapshot ? { [SNAP]: snapshot } : {}),
      ...(over.memo === 'SEATS-NOW' ? { 'tours/tour-seoul-night': { maxPax: 8, slots: [{ id: 'pm', capacity: 8 }] } } : {}),
      ...(over.bookingRef === 'NO-SEAT' ? {} : { [`tour_availability/t1/dates/${TOUR_DATE}`]: { slot_bookings: { s1: 2 }, slot_confirmed: { s1: { [ID]: { count: 2 } } } } }) }); };
    const member = base(over);
    seed(member);
    memberDocs.list = [{ id: ID, data: () => member }];
    const mine = (await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0];
    // 메모·공항 변경은 좌석과 무관 — 변경 창은 그대로 열린다.
    expect(mine).toMatchObject({ canModify: true, canRefund: true, canChangeDate: movable });
    const move = await call(modifyHandler, 'POST', '/api/modifyBooking', { bookingID: ID, changes: { tourDate: '2027-01-20' }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' });
    if (movable && (!snapshot || !snapshot.slotBooking)) { // 장부 없는 상품 = 예약 날짜만 바뀐다
      expect(move.status).toBe(200);
      expect(db.__get(PATH)).toMatchObject({ tourDate: '2027-01-20', status: 'CONFIRMED' });
      expect(db.__get(SNAP) || null).toEqual(snapshot);
    } else if (movable) expect(move.json?.code).not.toBe('SLOT_BINDING_MISSING');
    else expect(move).toMatchObject({ status: 409, json: { code: 'SLOT_BINDING_MISSING' } });

    seed(base({ ...over, userEmail: '', uid: null }));
    const manageToken = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: TOUR_DATE }).token;
    const guest = (await call(manageHandler, 'POST', '/api/booking-manage', { manageToken })).json.data;
    expect(guest).toMatchObject({ canRefund: true, canModify: movable, dateChangeByContact: !movable });
  });

  it('좌석 기록을 못 읽어도 취소는 된다 — 날짜만 문의 안내', async () => {
    const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    const real = createFakeFirestore({ [PATH]: base({ pickupTime: '18:00', userEmail: '', uid: null }) });
    db = { ...real, collection: (name: string) => (name === 'paypal_order_snapshots'
      ? { doc: () => ({ get: async () => { throw new Error('read failed'); } }) } : real.collection(name)) } as any;
    const manageToken = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: TOUR_DATE }).token;
    expect(await call(manageHandler, 'POST', '/api/booking-manage', { manageToken })).toMatchObject({ status: 200, json: { data: { canRefund: true, canModify: false, dateChangeByContact: true } } });
  });

  it('내 예약: 좌석 기록을 못 읽으면 전세차·나이트투어만 단추, 공항 픽업은 문의 안내', async () => {
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    for (const [productType, movable] of [['airport_seoul_central', false], ['charter_transfer', true], ['tour_seoul_night', true]] as const) {
      const doc = base({ productType, pickupTime: '18:00' });
      const real = createFakeFirestore({ [PATH]: doc });
      db = { ...real, collection: (name: string) => (name === 'paypal_order_snapshots'
        ? { doc: () => ({ get: async () => { throw new Error('read failed'); } }) } : real.collection(name)) } as any;
      memberDocs.list = [{ id: ID, data: () => doc }];
      expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0]).toMatchObject({ canRefund: true, canModify: true, canChangeDate: movable });
    }
  });

  it('기한이 지나면 문의 안내도 없다', async () => {
    const { createBookingManageToken } = await import('../../api/_shared/booking-manage-token.js');
    vi.setSystemTime(kst('2027-01-14T18:01:00'));
    db = createFakeFirestore({ [PATH]: base({ productType: 'tour_seoul_night', userEmail: '', uid: null }) });
    const manageToken = createBookingManageToken({ orderID: ID, version: 0, paypalEnvironment: 'live', deployment: 'production', tourDate: TOUR_DATE }).token;
    expect((await call(manageHandler, 'POST', '/api/booking-manage', { manageToken })).json.data).toMatchObject({ canModify: false, dateChangeByContact: false });
  });
});

// 로그인 없이 결제하고 나중에 가입한 손님 — 화면의 단추와 서버의 답이 같다.
describe('로그인 없이 결제한 예약을 가입한 계정에서 볼 때', () => {
  it('결제자 메일이 확인된 메일과 같으면 단추가 보이고 서버도 받아 준다', async () => {
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    const doc = base({ pickupTime: '18:00', userEmail: '', uid: null });
    db = createFakeFirestore({ [PATH]: doc });
    memberDocs.list = [{ id: ID, data: () => doc }];
    expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0])
      .toMatchObject({ canRefund: true, canModify: true, contactNote: '' });
    expect((await call(modifyHandler, 'POST', '/api/modifyBooking', { bookingID: ID, changes: { memo: 'x' } })).status).toBe(200);
    expect((await call(cancelHandler, 'POST', '/api/cancelBooking', { bookingID: ID, reason: 'x' })).status).toBe(200);
  });

  it('전화로 가입한 회원이 다른 메일의 PayPal 로 결제: 회원 번호로 찾아 보이고, 변경·취소도 된다', async () => {
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    const doc = base({ pickupTime: '18:00', userEmail: '', uid: 'u1', payerEmail: 'spouse@example.com' });
    db = createFakeFirestore({ [PATH]: doc });
    memberDocs.list = [{ id: ID, data: () => doc }];
    expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0])
      .toMatchObject({ canRefund: true, canModify: true, contactNote: '' });
    expect((await call(modifyHandler, 'POST', '/api/modifyBooking', { bookingID: ID, changes: { memo: 'x' } })).status).toBe(200);
    expect((await call(cancelHandler, 'POST', '/api/cancelBooking', { bookingID: ID, reason: 'x' })).status).toBe(200);
  });

  it('회원 번호가 다르거나 장바구니 자식이면 메일 없는 예약은 열리지 않는다', async () => {
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    for (const [over, status] of [[{ uid: 'someone-else' }, 403], [{ uid: 'u1', parentOrderID: 'CART-1' }, 409]] as const) {
      const doc = base({ pickupTime: '18:00', userEmail: '', ...over });
      db = createFakeFirestore({ [PATH]: doc });
      memberDocs.list = [{ id: ID, data: () => doc }];
      expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings).toEqual([]);
      expect((await call(cancelHandler, 'POST', '/api/cancelBooking', { bookingID: ID, reason: 'x' })).status).toBe(status);
      expect(db.__get(PATH)).toMatchObject({ status: 'CONFIRMED' });
    }
  });

  it.each<[string, any, any]>([
    ['QR 송금을 사람이 확인한 예약(결제 번호 자리에 예약번호)', { captureID: 'CT-1', provider: 'paypal-manual' }, { canRefund: false, canModify: true, contactNote: 'contact' }],
    ['QR 송금이지만 PayPal 거래 번호가 있는 예약', { captureID: '7AB12345CD678901E', provider: 'paypal-manual' }, { canRefund: true, canModify: true, contactNote: '' }],
    ['옛 Braintree 예약', { provider: 'braintree' }, { canRefund: false, contactNote: 'contact' }],
  ])('본인 예약 · %s', async (_name, over, expected) => {
    vi.setSystemTime(kst('2027-01-14T10:00:00'));
    const doc = base({ pickupTime: '18:00', ...over });
    db = createFakeFirestore({ [PATH]: doc });
    memberDocs.list = [{ id: ID, data: () => doc }];
    expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0]).toMatchObject(expected);
  });
});

describe('windowClosesInMs — 화면이 기한에 맞춰 닫을 남은 시간', () => {
  it('저녁 6시 투어: 32시간 전에 8시간 남음 · 정각 0 · 지나면 null', async () => {
    const doc = base({ pickupTime: '18:00' });
    memberDocs.list = [{ id: ID, data: () => doc }];
    for (const [at, left] of [['2027-01-14T10:00:00', 8 * 3_600_000], ['2027-01-14T18:00:00', 0], ['2027-01-14T18:01:00', null]] as const) {
      vi.setSystemTime(kst(at));
      db = createFakeFirestore({ [PATH]: doc });
      expect((await call(myBookingsHandler, 'GET', '/api/my-bookings')).json.data.bookings[0].windowClosesInMs).toBe(left);
    }
  });
});

describe('GET /api/refundPolicy — 시각이 없거나 틀리면 00:00 이 아니라 표준 출발', () => {
  it.each([['', 100], ['&tourTime=18:00', 100], ['&tourTime=junk', 100]])('%s', async (q, percent) => {
    vi.setSystemTime(kst('2027-01-14T09:00:00'));
    const r = await (await previewHandler(new Request(`https://unit.test/api/refundPolicy?tourDate=${TOUR_DATE}${q}`))).json();
    expect(r.data.refundPercent).toBe(percent);
    vi.setSystemTime(kst('2027-01-14T18:01:00'));
    expect((await (await previewHandler(new Request(`https://unit.test/api/refundPolicy?tourDate=${TOUR_DATE}${q}`))).json()).data.refundPercent).toBe(0);
  });
});
