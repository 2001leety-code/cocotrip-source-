/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 같이 타는 투어(나이트투어) 가까운 날 규칙(운영자 2026-12-23): 집합 18:00 KST 까지 48시간이 안 남은 날은
 * 이미 3명이 확정된 날이거나 한 팀이 3명 이상일 때만 받는다(운영자 2026-12-23 "3명 이상 한 팀은 받아"). 예약·장바구니·날짜 바꾸기 세 길 모두 실제 핸들러로 확인한다(외부 호출 없음).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';

const state = vi.hoisted(() => ({ db: null as any, paypalOrders: 0 }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: FakeFieldValue }));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1400 }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'm@example.com', uid: 'u1' }) }));
vi.mock('../../api/_shared/notify.js', async (original) => ({ ...(await original() as object), sendPlainOperatorAlert: async () => undefined }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/booking-change-emails.js', () => ({ sendBookingChangeEmail: async () => ({ sent: true }) }));

const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
const { default: createCartOrder } = await import('../../api/createCartOrder.js');
const { default: modifyBooking } = await import('../../api/modifyBooking.js');
const { default: manualPayment } = await import('../../api/manual-payment-request.js');
const { default: sharedTourDates } = await import('../../api/shared-tour-dates.js');
const server = await import('../../api/_shared/shared-tour.js');
const slotCapacity = await import('../../api/_shared/slot-capacity.js');
const screen = await import('../../src/lib/sharedTour');

const NOW = '2027-01-10T12:00:00+09:00';
const NEAR = '2027-01-12';
const night = (id: string, tourDate: string, paxCount: number, over: any = {}) =>
  ({ [`bookings/${id}`]: { status: 'CONFIRMED', productType: 'tour_seoul_night', tourDate, paxCount, ...over } });

async function call(handler: any, req: any) {
  const out = { status: 0, headers: {} as any, body: '' };
  await handler({ headers: {}, url: '/', ...req }, { writeHead(s: number, h: any) { out.status = s; out.headers = h || {}; }, end(b?: string) { out.body = b || ''; } });
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}
const order = (dateStart: string, over: any = {}) => call(createPaypalOrder, {
  method: 'POST', body: { productType: 'tour_seoul_night', passengers: 1, dateStart, dateEnd: dateStart, pickupTime: '18:00', language: 'en', ...over },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  vi.stubEnv('FEATURE_CART', 'true');
  state.db = createFakeFirestore();
  state.paypalOrders = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    if (String(input) !== 'https://paypal.invalid/v2/checkout/orders') throw new Error(`Blocked: ${input}`);
    state.paypalOrders += 1;
    return new Response(JSON.stringify({ id: `ORDER${state.paypalOrders}`, status: 'CREATED' }), { status: 201 });
  }));
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('48시간 경계 — 화면과 서버가 같다', () => {
  it('집합 정확히 48시간 전은 아직 열려 있고, 1분 뒤부터 가까운 날이다', () => {
    const cases: [string, boolean][] = [['2027-01-10T17:59:00+09:00', false], ['2027-01-10T18:00:00+09:00', false], ['2027-01-10T18:01:00+09:00', true], ['2027-01-12T09:00:00+09:00', true]];
    for (const [now, near] of cases) {
      expect(server.isSharedTourNearDate(NEAR, new Date(now)), now).toBe(near);
      expect(screen.isSharedTourNearDate('tour_seoul_night', NEAR, new Date(now)), now).toBe(near);
    }
    expect(screen.isSharedTourNearDate('charter_seoul_city', NEAR, new Date('2027-01-12T09:00:00+09:00'))).toBe(false);
  });
  it('숫자가 같다', () => {
    expect([screen.SHARED_TOUR_MIN, screen.SHARED_TOUR_NEAR_HOURS]).toEqual([server.SHARED_TOUR.min, server.SHARED_TOUR_NEAR_HOURS]);
  });
});

describe('확정 인원 세기', () => {
  it('확정 예약만 더한다 — 결제 전·취소·환불 중·시험·다른 상품·다른 날은 빼고, 옛 상품 이름은 넣는다', async () => {
    state.db = createFakeFirestore({
      ...night('A', '2027-01-11', 1), ...night('B', '2027-01-11', 1, { productType: 'tour-seoul-night' }),
      ...night('C', '2027-01-11', 5, { status: 'PENDING' }), ...night('D', '2027-01-11', 5, { status: 'CANCELED' }), ...night('E', '2027-01-11', 5, { status: 'REFUND_PENDING' }),
      ...night('TEST-F', '2027-01-11', 5), ...night('G', '2027-01-11', 5, { paypalEnvironment: 'sandbox' }),
      ...night('H', '2027-01-11', 5, { productType: 'charter_dmz' }), ...night('I', '2027-01-12', 5),
    });
    expect(await server.countSharedTourGuests(state.db, '2027-01-11')).toBe(2);
  });
});

describe('새 예약 — 주문을 만들기 전에 거절한다', () => {
  it('내일인데 2명뿐 → 409, PayPal 주문 없음', async () => {
    state.db = createFakeFirestore(night('A', '2027-01-11', 2));
    const r = await order('2027-01-11');
    expect([r.status, r.json.code, state.paypalOrders]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH', 0]);
  });
  it('아무도 없는 날: 한 팀 2명은 거절, 3명과 7명은 받는다', async () => {
    const two = await order('2027-01-11', { passengers: 2 });
    expect([two.status, two.json.code, state.paypalOrders]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH', 0]);
    expect([(await order('2027-01-11', { passengers: 3 })).status, state.paypalOrders]).toEqual([200, 1]);
    expect([(await order('2027-01-11', { passengers: 7 })).status, state.paypalOrders]).toEqual([200, 2]);
  });
  it('이미 있는 2명과 새 1명을 더해 3명이 되어도 거절한다', async () => {
    state.db = createFakeFirestore(night('A', '2027-01-11', 2));
    const r = await order('2027-01-11', { passengers: 1 });
    expect([r.status, r.json.code, state.paypalOrders]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH', 0]);
  });
  it('이미 3명이 모인 날에는 2명도 받는다', async () => {
    state.db = createFakeFirestore(night('A', '2027-01-11', 3));
    const r = await order('2027-01-11', { passengers: 2 });
    expect([r.status, state.paypalOrders]).toEqual([200, 1]);
  });
  it('3명 이상 한 팀도 당일 오전 10시가 지나면 마감이다', async () => {
    vi.setSystemTime(new Date('2027-01-11T10:01:00+09:00'));
    const r = await order('2027-01-11', { passengers: 4 });
    expect([r.status, r.json.code, state.paypalOrders]).toEqual([400, 'BOOKING_CLOSED', 0]);
  });
  it('인원 값이 이상하면(소수·글자·한 차를 넘는 수) 한 팀으로 보지 않는다', () => {
    for (const bad of [2, 3.5, 8, '3명', '', null, undefined, NaN, Infinity]) expect(server.isSharedTourFullParty(bad), String(bad)).toBe(false);
    for (const good of [3, '3', 7]) expect(server.isSharedTourFullParty(good), String(good)).toBe(true);
  });
  it('이미 3명(여러 예약 합계)이면 받는다', async () => {
    state.db = createFakeFirestore({ ...night('A', '2027-01-11', 2), ...night('B', '2027-01-11', 1) });
    const r = await order('2027-01-11');
    expect([r.status, state.paypalOrders]).toEqual([200, 1]);
  });
  it('이틀 넘게 남은 날은 0명이어도 받는다', async () => {
    const r = await order('2027-01-13');
    expect([r.status, state.paypalOrders]).toEqual([200, 1]);
  });
  it('인원을 못 읽으면 503, 주문 없음', async () => {
    const read = state.db.collection;
    state.db.collection = (name: string) => { if (name === 'bookings') throw new Error('down'); return read(name); };
    const r = await order('2027-01-11');
    expect([r.status, r.json.code, state.paypalOrders]).toEqual([503, 'SHARED_TOUR_CHECK_UNAVAILABLE', 0]);
  });
  it('날짜를 빼거나 늦은 시각을 보내도 못 지나간다', async () => {
    expect((await order('')).json.code).toBe('INVALID_DATE');
    vi.setSystemTime(new Date('2027-01-11T11:00:00+09:00')); // 18:00 의 7시간 전 = 마감 뒤
    state.db = createFakeFirestore(night('A', '2027-01-11', 5));
    expect((await order('2027-01-11', { pickupTime: '23:50' })).json.code).toBe('BOOKING_CLOSED');
    expect(state.paypalOrders).toBe(0);
  });
  it('다른 투어는 그대로 받는다', async () => {
    const r = await order('2027-01-11', { productType: 'charter_seoul_city', pickupTime: '09:00' });
    expect([r.status, state.paypalOrders]).toEqual([200, 1]);
  });
});

describe('장바구니 — 같은 규칙, 막힌 상품의 자리를 알려 준다', () => {
  const item = (productType: string, dateStart: string, passengers = 1) => ({ id: productType, productType, priceKRW: 1, displayName: productType, booking: { productType, passengers, dateStart, dateEnd: dateStart, pickupTime: '18:00' } });
  const cart = (dateStart: string, passengers = 1) => call(createCartOrder, { method: 'POST', body: { items: [item('charter_seoul_city', '2027-01-11'), item('tour_seoul_night', dateStart, passengers)] } });
  it('가까운 날 0명 → 409 와 itemIndex 1, 주문 없음', async () => {
    const r = await cart('2027-01-11');
    expect([r.status, r.json.code, r.json.itemIndex, state.paypalOrders]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH', 1, 0]);
  });
  it('아무도 없는 가까운 날: 한 팀 2명은 거절, 3명은 받는다', async () => {
    const two = await cart('2027-01-11', 2);
    expect([two.status, two.json.code, two.json.itemIndex, state.paypalOrders]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH', 1, 0]);
    expect([(await cart('2027-01-11', 3)).status, state.paypalOrders]).toEqual([200, 1]);
  });
  it('오늘 오전 10시가 지나면 3명이 모였어도 마감 — 단건 결제와 같다', async () => {
    state.db = createFakeFirestore(night('A', '2027-01-10', 5)); // 지금 = 1/10 12:00
    const r = await cart('2027-01-10');
    expect([r.status, r.json.code, r.json.itemIndex, state.paypalOrders]).toEqual([400, 'BOOKING_CLOSED', 1, 0]);
  });
  it('그날 오전 10시 전이면 담긴 줄에 픽업 시각이 없거나 09:00 이어도 받는다 — 마감은 집합 18:00 으로 센다', async () => {
    vi.setSystemTime(new Date('2027-01-11T09:30:00+09:00'));
    for (const pickupTime of [undefined, '09:00']) {
      const line = item('tour_seoul_night', '2027-01-11', 3);
      const r = await call(createCartOrder, { method: 'POST', body: { items: [{ ...line, booking: { ...line.booking, pickupTime } }] } });
      expect([r.status, r.json.code], String(pickupTime)).toEqual([200, undefined]);
    }
  });
  it('3명이 모인 날은 받는다', async () => {
    state.db = createFakeFirestore(night('A', '2027-01-11', 3));
    const r = await cart('2027-01-11');
    expect([r.status, state.paypalOrders]).toEqual([200, 1]);
  });
});

describe('QR 송금 안내 전 확인 — 결제창이 안 떠도 받지 않는 날짜로 돈을 보내게 하지 않는다', () => {
  const check = (dateStart: string, passengers: number) => call(manualPayment, { method: 'POST', body: { checkOnly: true, productType: 'tour_seoul_night', dateStart, passengers } });
  it('마감·인원 부족·못 읽음은 거절, 받는 날짜는 통과 — 아무것도 쓰지 않는다', async () => {
    state.db = createFakeFirestore({ ...night('A', '2027-01-10', 5), ...night('B', '2027-01-12', 3) });
    const before = JSON.stringify(state.db.__dump());
    const codes = [await check('2027-01-10', 4), await check('2027-01-11', 2), await check('2027-01-11', 3), await check('2027-01-12', 1), await check('2027-01-20', 1)]
      .map((r) => [r.status, r.json.code ?? 'ok']);
    expect(codes).toEqual([[400, 'BOOKING_CLOSED'], [409, 'SHARED_TOUR_NOT_ENOUGH'], [200, 'ok'], [200, 'ok'], [200, 'ok']]);
    expect(JSON.stringify(state.db.__dump())).toBe(before);
    state.db = null;
    expect((await check('2027-01-11', 1)).json.code).toBe('SHARED_TOUR_CHECK_UNAVAILABLE');
  });
  it('이미 보낸 돈의 신고는 날짜가 지났어도 받는다', async () => {
    const r = await call(manualPayment, { method: 'POST', body: { bookingRef: 'CT-20270110-123', productType: 'tour_seoul_night', dateStart: '2027-01-10', dateEnd: '2027-01-10', passengers: 1, priceKRW: 79650, priceUSD: '59.00', customerEmail: 'g@example.com' } });
    expect([r.status, r.json.ok]).toEqual([200, true]);
  });
});

describe('날짜 바꾸기 — 막힌 날로는 못 옮긴다', () => {
  const TO = '2027-01-12';
  const mine = { ...night('MINE', '2027-01-20', 2, { userEmail: 'm@example.com', uid: 'u1', orderID: 'MINE', bookingRef: 'MINE', paypalEnvironment: 'live', tourTime: '' }) };
  const move = () => call(modifyBooking, {
    method: 'POST', headers: { authorization: 'Bearer t' },
    body: { bookingID: 'MINE', changes: { tourDate: TO }, requestId: 'b7e3f8a2-1c4d-4e5f-9a6b-1234567890ab' },
  });
  beforeEach(() => vi.setSystemTime(new Date('2027-01-10T20:00:00+09:00'))); // 새 날짜까지 46시간: 24시간 규칙은 지나고 48시간 규칙에 걸린다
  it('새 날짜에 2명뿐이면 409, 예약은 그대로(옮기는 손님 2명은 안 센다)', async () => {
    state.db = createFakeFirestore({ ...mine, ...night('A', TO, 2) });
    const before = JSON.stringify(state.db.__dump());
    const r = await move();
    expect([r.status, r.json.code]).toEqual([409, 'SHARED_TOUR_NOT_ENOUGH']);
    expect(JSON.stringify(state.db.__dump())).toBe(before);
  });
  // 이 예약에는 좌석 기록이 없다. 그런 야경 투어를 옮기게 하는 고침은 #1639(slot-capacity 의 canMoveSeat)에 있고 그쪽이 먼저 나간다.
  //   #1639 가 들어오면 200 과 옮겨진 날짜, 그 전에는 '좌석 기록 없음' 하나만 — 다른 오류는 어느 쪽에서도 통과하지 못한다.
  const canMoveSeat = (slotCapacity as { canMoveSeat?: (state: { kind: string }, productType: string) => boolean }).canMoveSeat;
  const outcome = async () => {
    const r = await move();
    return [r.status, r.json.code ?? 'ok', state.db.__dump()['bookings/MINE'].tourDate];
  };
  const moved = canMoveSeat?.({ kind: 'none' }, 'tour_seoul_night') ? [200, 'ok', TO] : [409, 'SLOT_BINDING_MISSING', '2027-01-20'];
  it('이미 3명이 모인 날이면 옮겨진다', async () => {
    state.db = createFakeFirestore({ ...mine, ...night('A', TO, 3) });
    expect(await outcome()).toEqual(moved);
  });
  it('옮기는 팀이 3명 이상이면 아무도 없는 가까운 날로도 옮겨진다', async () => {
    state.db = createFakeFirestore({ 'bookings/MINE': { ...mine['bookings/MINE'], paxCount: 3 } });
    expect(await outcome()).toEqual(moved);
  });
  it('좌석 기록이 있는 예약은 3명이 모인 날로 옮겨진다', async () => {
    const slot = { tourId: 'tour-seoul-night', tourSlotId: 's18' };
    state.db = createFakeFirestore({
      ...mine, ...night('A', TO, 3),
      'paypal_order_snapshots/MINE': { slotBooking: { ...slot, bookingDate: '2027-01-20', slotCapacity: 7, passengers: 2 } },
      'tours/tour-seoul-night': { maxPax: 7, slots: [{ id: 's18', capacity: 7 }] },
      'tour_availability/tour-seoul-night/dates/2027-01-20': { tourId: slot.tourId, date: '2027-01-20', status: 'available', slot_bookings: { s18: 2 }, slot_confirmed: { s18: { MINE: { count: 2, at: 'T0', releasedAt: null } } } },
    });
    const r = await move();
    expect([r.status, r.json.ok, state.db.__dump()['bookings/MINE'].tourDate]).toEqual([200, true, TO]);
  });
});

describe('달력이 묻는 곳 — 열린 날짜만 답한다', () => {
  it('3명이 모인 가까운 날만 주고, 인원 수는 주지 않는다', async () => {
    vi.setSystemTime(new Date('2027-01-10T20:00:00+09:00'));
    state.db = createFakeFirestore({ ...night('A', '2027-01-11', 2), ...night('B', '2027-01-12', 4), ...night('C', '2027-01-14', 9) });
    const r = await call(sharedTourDates, { method: 'GET' });
    expect([r.status, r.json]).toEqual([200, { ok: true, data: { open: ['2027-01-12'] } }]);
  });
  it('마감이 지난 오늘은 빼고, 예약 창을 열어 둔 채 18:00 이 지나도 맞게 사흘 뒤까지 준다', async () => {
    vi.setSystemTime(new Date('2027-01-10T12:00:00+09:00'));
    state.db = createFakeFirestore({ ...night('A', '2027-01-10', 5), ...night('B', '2027-01-12', 3), ...night('C', '2027-01-13', 3) });
    expect((await call(sharedTourDates, { method: 'GET' })).json.data.open).toEqual(['2027-01-12', '2027-01-13']);
  });
  it('못 읽으면 503(캐시 안 함), GET 만 받는다', async () => {
    state.db = null;
    const r = await call(sharedTourDates, { method: 'GET' });
    expect([r.status, r.headers['Cache-Control']]).toEqual([503, 'no-store']);
    expect((await call(sharedTourDates, { method: 'POST' })).status).toBe(405);
  });
});

describe('손님 글', () => {
  it('네 언어 모두 48시간과 3명을 말하고, 거절 코드 세 개만 글이 있다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const text = screen.sharedTourRejectText('SHARED_TOUR_NOT_ENOUGH', lang)!;
      expect(text).toContain('48'); expect(text).toContain('3');
      for (const code of ['SHARED_TOUR_CHECK_UNAVAILABLE', 'BOOKING_CLOSED']) expect(screen.sharedTourRejectText(code, lang)!.length).toBeGreaterThan(15);
    }
    expect(screen.sharedTourRejectText('SLOT_FULL', 'en')).toBeNull();
  });
});
