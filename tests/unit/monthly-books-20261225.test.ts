/* eslint-disable @typescript-eslint/no-explicit-any -- Firestore 문서·ESM .js 모킹 스캐폴딩. */
/**
 * 아침 요약의 지난달 장부 (2026-12-25). 모두 지어낸 자료다.
 * 잠그는 것:
 *   1. 1일과 8일에만 읽는다. 다른 날은 조회 0번.
 *   2. 못 읽은 것은 "못 불러온 것" 에 남고, "빠진 것이 없어요" 로 보이지 않는다.
 *   3. 시험·취소·전액 환불·확정 전 예약은 세지 않는다. 금액과 손님 이름은 글에 없다.
 *   4. '추정' 환율 판정과 비용 여섯 칸이 관리자 정산 화면·회계 엑셀과 같다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeAccountingData, RATE_SOURCE_ESTIMATED } from '../../src/components/admin/accountingExport';
import { EMPTY_COST } from '../../src/lib/profitSettlement';

const state = vi.hoisted(() => ({ db: null as any }));
const notifyLong = vi.hoisted(() => vi.fn<(category: string, msg: string, opts?: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true })));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperatorLong: notifyLong, notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getBooksRate: async () => ({ krwPerUsd: 1450, source: 'test', fetchedAt: new Date() }) }));
vi.mock('../../api/onboarding-coupons.js', () => ({ isOnboardingPromoOpen: () => true }));

const { collectMonthlyBooks, monthlyBooksGaps, isBookedRide, isRefundUnclear, lastMonthOf, COST_FIELDS, READ_LIMIT, BOOKS_LIMIT_MS } = await import('../../api/_shared/monthly-books.js') as any;
const { morningBriefingTask } = await import('../../api/_crons/morning-briefing.js') as any;

type Row = Record<string, any> & { id: string };
const OPS: Record<string, (a: any, b: any) => boolean> = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== undefined && a !== b, in: (a, b) => b.includes(a),
  '>=': (a, b) => typeof a === typeof b && a >= b, '<': (a, b) => typeof a === typeof b && a < b, '<=': (a, b) => typeof a === typeof b && a <= b,
};
/** 조건을 진짜로 거르는 작은 대역. 장부가 하는 조회는 queries 에 남긴다. broken 에 든 컬렉션은 읽으면 실패한다. */
function fakeDb(byName: Record<string, Row[]>, broken: string[] = []) {
  const queries: { name: string; fields: string[]; max: number }[] = [];
  const snap = (name: string, id: string) => {
    const row = (byName[name] || []).find((d) => d.id === id);
    return { id, exists: !!row, data: () => row };
  };
  const query = (name: string, conds: [string, string, any][] = [], max = Infinity): any => ({
    where: (f: string, op: string, v: any) => query(name, [...conds, [f, op, v]], max),
    limit: (n: number) => query(name, conds, n),
    startAfter: () => query(name, conds, max),
    doc: (id: string) => ({ name, id }),
    get: async () => {
      queries.push({ name, fields: [...new Set(conds.map(([f]) => f))], max });
      if (broken.includes(name)) throw new Error('unavailable');
      const docs = (byName[name] || []).filter((d) => conds.every(([f, op, v]) => OPS[op](d[f], v))).slice(0, max)
        .map((d) => ({ id: d.id, data: () => d, ref: { collection: () => query('none') } }));
      return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: any) => docs.forEach(fn) };
    },
  });
  return {
    queries,
    collection: (name: string) => query(name),
    getAll: async (...refs: { name: string; id: string }[]) => {
      if (refs.length === 0) throw new Error('getAll needs at least one document'); // 진짜도 빈 목록은 거절한다
      if (broken.includes(refs[0].name)) throw new Error('unavailable');
      return refs.map((r) => snap(r.name, r.id));
    },
  };
}

const ride = (id: string, over: Record<string, any> = {}): Row => ({
  id, status: 'CONFIRMED', tourDate: '2026-12-05', productType: 'charter_dmz', amountUSD: '100.00', capturedExchangeRate: 1400,
  bookerName: 'Kim Guest', driver: '김가짜', createdAt: '2026-11-20T00:00:00Z', processorStatus: 'completed', ...over,
});
const cost = (id: string, over: Record<string, any> = { driverFee: 11111 }): Row => ({ id, ...over });
const mood = (id: string, over: Record<string, any> = {}): Row => ({ id, status: 'confirmed', serviceType: 'vehicle', date: '2026-12-12', startTime: '10:00', clientName: '비밀 업체', ...over });

const GAPS = {
  bookings: [
    ride('AAAA1111BBBB2222C'), ride('DDDD1111BBBB2222C', { tourDate: '2026-12-08' }), ride('EEEE1111BBBB2222C', { tourDate: '2026-12-09' }),
    ride('FFFF1111BBBB2222C', { tourDate: '2026-12-20' }), ride('GGGG1111BBBB2222C', { tourDate: '2026-12-21', capturedExchangeRate: undefined }),
    ride('HHHH1111BBBB2222C', { tourDate: '2026-12-31' }),
  ],
  booking_costs: [cost('GGGG1111BBBB2222C'), cost('HHHH1111BBBB2222C', { tollCost: 2222 }), cost('AAAA1111BBBB2222C', { overtimeKRW: 3333, driverFee: 0 })],
  // 첫 기록은 날짜를 옮기기 전에 수락한 것이라 다른 달로 적혀 있다.
  driver_pay_records: [{ id: 'o1', orderID: 'HHHH1111BBBB2222C', tourDate: '2026-11-30', payKrw: 44444, driverName: '김가짜' }, { id: 'o2', orderID: 'GGGG1111BBBB2222C', tourDate: '2026-12-21', payKrw: 44444, driverName: '김가짜' }],
  mood_bookings: [mood('m1'), mood('m2', { date: '2026-12-15', settlementApproval: { status: 'awaiting_mood' } }), mood('m3', { status: 'completed' }), mood('m4', { serviceType: 'airport' }), mood('m5', { status: 'cancelled' })],
};
const COMPLETE = { bookings: [ride('AAAA1111BBBB2222C')], booking_costs: [cost('AAAA1111BBBB2222C')], mood_bookings: [mood('m3', { status: 'completed' })] };

afterEach(() => vi.restoreAllMocks());

describe('무엇을 세나', () => {
  it('지난달 = 한국 날짜의 바로 앞 달', () => {
    expect(lastMonthOf('2027-01-01')).toEqual({ month: '2026-12', from: '2026-12-01', to: '2027-01-01' });
    expect(lastMonthOf('2027-03-08')).toEqual({ month: '2027-02', from: '2027-02-01', to: '2027-03-01' });
  });

  it.each([
    ['시험 번호', ride('TEST-1')], ['관리자 우회', ride('ADMIN-BYPASS-1')], ['샌드박스 결제', ride('A', { paypalEnvironment: 'sandbox' })],
    ['시험 기간에 만든 예약', ride('A', { createdAt: '2026-06-10T00:00:00Z' })],
    ['취소', ride('A', { status: 'CANCELED' })], ['캘린더에서 취소', ride('A', { adminStatus: 'canceled' })], ['전액 환불', ride('A', { status: 'REFUNDED' })],
    ['환불 처리 중', ride('A', { status: 'REFUND_PENDING' })], ['환불 실패', ride('A', { status: 'REFUND_FAILED' })], ['확정 전', ride('A', { status: 'PENDING' })],
    ['운행종료로 바꾼 뒤 전액 환불', ride('A', { status: 'REFUNDED', adminStatus: 'completed' })],
  ])('%s 예약은 세지 않는다', (_name, b) => expect(isBookedRide(b)).toBe(false));

  it.each([
    ['확정', ride('A')], ['운행종료', ride('A', { adminStatus: 'completed' })], ['손으로 넣은 예약', ride('MANUAL-1', { status: 'confirmed', createdBy: 'admin' })],
    ['일부 환불', ride('A', { status: 'PARTIALLY_REFUNDED' })], ['관리자가 일부만 환불', ride('A', { status: 'REFUNDED', refundedByAdminUid: 'u', refundedUSDTotal: 20 })],
  ])('%s 예약은 센다', (_name, b) => expect(isBookedRide(b)).toBe(true));

  // 관리자 환불은 원화로 적힌다(admin-booking-action.js). PayPal 알림이 없는 환불은 달러 누계가 없다.
  const byAdmin = (refundedKRW: number, over: Record<string, any> = {}) => ride('A', { status: 'REFUNDED', refundedByAdminUid: 'u', refundedKRW, ...over });
  it.each<[string, Row, boolean, boolean]>([
    ['원화로 내고 원화로 일부', byAdmin(30_000, { amountKRW: 140_000 }), true, false],
    ['원화로 내고 원화로 전액', byAdmin(140_000, { amountKRW: 140_000 }), false, false],
    ['달러로 내고 원화로 일부(결제한 날 환율로 견준다)', byAdmin(30_000), true, false],
    ['달러로 내고 원화로 전액', byAdmin(140_000), false, false],
    ['달러로 냈는데 결제한 날 환율이 없음 → 모른다고 한다', byAdmin(30_000, { capturedExchangeRate: undefined }), false, true],
    ['환율이 없어도 PayPal 달러 누계가 있으면 안다', byAdmin(30_000, { capturedExchangeRate: undefined, refundedUSDTotal: 100 }), false, false],
    ['모르는 환불이라도 캘린더에서 취소했으면 끝난 예약', byAdmin(30_000, { capturedExchangeRate: undefined, adminStatus: 'cancelled' }), false, false],
  ])('환불과 결제의 통화: %s', (_name, b, booked, unclear) => {
    expect([isBookedRide(b), isRefundUnclear(b)]).toEqual([booked, unclear]);
  });

  it('AI 플래너는 차가 없어 비용은 안 묻고, 환율만 본다', () => {
    const gaps = monthlyBooksGaps({ bookings: [ride('A', { productType: 'ai_planner_full', capturedExchangeRate: 0 })], costs: new Map(), payOrderIds: new Set(['A']), moodTrips: [] });
    expect(gaps).toMatchObject({ noCost: { count: 0 }, payWithoutCost: { count: 0 }, noRate: { count: 1 } });
  });

  it("환율 줄 = 회계 엑셀이 '추정' 으로 적는 예약, 비용 칸 = 정산 화면의 비용 칸", () => {
    const rates = [1400, '1400', 0, undefined, null, 'x', -1];
    const bookings = rates.map((r, i) => ride(`R${i}`, { capturedExchangeRate: r }));
    const { sales } = computeAccountingData(bookings.map((b) => ({ // ProfitSettlement.tsx 가 넘기는 모양 그대로
      bookingId: b.id, productType: '', tourDate: b.tourDate, customer: '', amountUSD: Number(b.amountUSD), capturedExchangeRate: Number(b.capturedExchangeRate) || undefined,
    })), new Map(), 1450, '2026-12');
    const gaps = monthlyBooksGaps({ bookings, costs: new Map(), payOrderIds: new Set(), moodTrips: [] });
    expect(gaps.noRate.count).toBe(sales.filter((s) => s.exchangeRateSource === RATE_SOURCE_ESTIMATED).length);
    expect(gaps.noRate.count).toBe(5);
    expect([...COST_FIELDS, 'overtimeKRW'].sort()).toEqual(Object.keys(EMPTY_COST).sort());
  });
});

describe('collectMonthlyBooks', () => {
  it('1일과 8일이 아니면 아무것도 읽지 않는다', async () => {
    const db = fakeDb(GAPS, ['bookings']);
    for (const d of ['2027-01-02', '2027-01-07', '2027-01-09', '2027-01-18', '2027-01-31']) expect(await collectMonthlyBooks(db, d)).toEqual({ lines: [], failed: [] });
    expect(db.queries).toEqual([]);
  });

  it('조회마다 거르는 칸은 하나(색인 불필요), 예약과 MOOD 는 한도가 있다', async () => {
    const db = fakeDb(GAPS);
    await collectMonthlyBooks(db, '2027-01-01');
    expect(db.queries.map((q) => [q.name, q.fields])).toEqual([['bookings', ['tourDate']], ['mood_bookings', ['date']], ['driver_pay_records', ['orderID']]]);
    expect(db.queries.slice(0, 2).map((q) => q.max)).toEqual([READ_LIMIT + 1, READ_LIMIT + 1]);
  });

  it('8일: 남은 것이 있으면 같은 줄을 한 번 더, 다 채웠으면 아무 말도 없다', async () => {
    const first = await collectMonthlyBooks(fakeDb(GAPS), '2027-01-01');
    expect(first.lines.length).toBeGreaterThan(1);
    expect(await collectMonthlyBooks(fakeDb(GAPS), '2027-01-08')).toEqual(first);
    expect(await collectMonthlyBooks(fakeDb(COMPLETE), '2027-01-08')).toEqual({ lines: [], failed: [] });
  });

  it('일부 환불인지 모르는 예약이 있으면 다 채웠다고 하지 않고 직접 확인할 예약으로 적는다', async () => {
    const unclear = ride('ZZZZ1111BBBB2222C', { status: 'REFUNDED', refundedByAdminUid: 'u', refundedKRW: 55_555, capturedExchangeRate: undefined });
    const { lines } = await collectMonthlyBooks(fakeDb({ ...COMPLETE, bookings: [...COMPLETE.bookings, unclear] }), '2027-01-01');
    expect(lines).toEqual(['📒 <b>지난달 장부에서 채울 것</b> (12월)', '  · 일부만 환불했는지 알 수 없어 직접 확인할 예약 <b>1건</b> (12/5 ZZZZ1111BBBB2222)']);
  });

  it.each(['refunded', 'REFUNDED', 'cancelled'])('MOOD 기록이 %s 뿐인 달은 다 채웠다고 하지 않는다', async (status) => {
    expect(await collectMonthlyBooks(fakeDb({ mood_bookings: [mood('m1', { status })] }), '2027-01-01')).toEqual({ lines: [], failed: [] });
  });

  it('이번 달과 지지난달 예약은 보지 않는다', async () => {
    const db = fakeDb({ bookings: [ride('A', { tourDate: '2027-01-01' }), ride('B', { tourDate: '2026-11-30' })] });
    expect(await collectMonthlyBooks(db, '2027-01-01')).toEqual({ lines: [], failed: [] });
  });

  it.each(['bookings', 'mood_bookings', 'booking_costs', 'driver_pay_records'])('%s 를 못 읽으면 다 채운 달이어도 "빠진 것이 없어요" 라고 하지 않는다', async (name) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await collectMonthlyBooks(fakeDb(COMPLETE, [name]), '2027-01-01');
    expect(out.lines).toEqual([]);
    expect(out.failed).toHaveLength(1);
  });

  it('비용을 못 읽으면 비용 줄만 빠지고 아는 줄은 남는다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { lines, failed } = await collectMonthlyBooks(fakeDb(GAPS, ['booking_costs']), '2027-01-01');
    expect(failed).toEqual(['지난달 비용']);
    expect(lines.join('\n')).toMatch(/추정[\s\S]*MOOD/);
    expect(lines.join('\n')).not.toMatch(/비용이 비어|기사비/);
  });

  it('한도를 넘으면 일부만 봤다고 남기고, 다 채웠다고 하지 않는다', async () => {
    const many = Array.from({ length: READ_LIMIT + 5 }, (_, i) => ride(`B${i}`));
    const db = fakeDb({ bookings: many, booking_costs: many.map((b) => cost(b.id)) });
    const out = await collectMonthlyBooks(db, '2027-01-01');
    expect(out.lines).toEqual([]);
    expect(out.failed).toEqual([`지난달 예약 장부 일부(${READ_LIMIT}건까지만 봄)`]);
    expect(db.queries.filter((q) => q.name === 'driver_pay_records')).toHaveLength(Math.ceil(READ_LIMIT / 30));
  });
});

// 아침 요약에는 다른 칸도 있다(곧 끝나는 날짜 등) → 장부가 맡은 줄만 본다.
const failedLine = (msg: string) => msg.split('\n').find((l) => l.startsWith('⚠️ 못 불러온 것')) || '';
const BOOKS = /지난달/;

describe('아침 요약 한 통에 실린 모습', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] }); // KST 1/1 08:30
    vi.stubEnv('TRANSIT_PROVIDER', 'tmap');
    vi.stubEnv('POSTHOG_PERSONAL_API_KEY', '');
    notifyLong.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const send = async (db: any) => {
    state.db = db;
    await expect(morningBriefingTask()).resolves.toMatchObject({ statusCode: 200 });
    expect(notifyLong).toHaveBeenCalledTimes(1);
    const msg = notifyLong.mock.calls[0][1];
    if (process.env.SHOW_BOOKS) console.log(`\n${msg}\n`);
    return msg;
  };

  it('빠진 것이 있는 달', async () => {
    const msg = await send(fakeDb(GAPS));
    expect(msg).toContain([
      '📒 <b>지난달 장부에서 채울 것</b> (12월)',
      '  · 비용이 비어 있는 예약 <b>4건</b> (12/5 AAAA1111BBBB2222, 12/8 DDDD1111BBBB2222, 12/9 EEEE1111BBBB2222 외 1건)',
      '  · 기사님 수락 기록은 있는데 기사비가 빈 예약 <b>1건</b>',
      '  → 관리자 정산에서 지난달로 넘겨 채워요',
      "  · 결제한 날 환율이 없어 회계 엑셀에 '추정'으로 들어갈 예약 <b>1건</b> (12/21 GGGG1111BBBB2222)",
      '  · MOOD 화면에서 정산할 운행 <b>2건</b> (12/12 10:00, 12/15 10:00) 그중 1건은 MOOD 확인을 기다려요',
    ].join('\n'));
    // 금액과 이름은 어디에도 없다.
    expect(msg).not.toMatch(/11,?111|2,?222원|33,?33|44,?444|김가짜|Kim Guest|비밀 업체/);
    expect(msg.split('\n').filter((l: string) => !l.startsWith('⚠️')).join('\n')).not.toMatch(/[^\d]0건/);
  });

  it('다 채운 달', async () => {
    const msg = await send(fakeDb(COMPLETE));
    expect(msg.split('\n')).toContain('📒 지난달 장부는 빠진 것이 없어요 (12월)');
    expect(failedLine(msg)).not.toMatch(BOOKS);
  });

  it('예약이 없던 달(시험·취소만 있어도)은 말하지 않는다', async () => {
    const msg = await send(fakeDb({ bookings: [ride('TEST-1'), ride('A', { status: 'CANCELED' })], mood_bookings: [mood('m5', { status: 'cancelled' })] }));
    expect(msg).not.toMatch(/📒|장부/);
    expect(failedLine(msg)).not.toMatch(BOOKS);
  });

  it('비용을 못 읽은 달', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const msg = await send(fakeDb(COMPLETE, ['booking_costs']));
    expect(failedLine(msg)).toContain('지난달 비용');
    expect(failedLine(msg)).toContain('(0건이라는 뜻이 아니에요)');
    expect(msg).not.toContain('빠진 것이 없어요');
  });

  it.each([
    ['12월 31일 밤 11시 59분', '2026-12-31T14:59:59Z', false], ['1월 1일 0시', '2026-12-31T15:00:00Z', true],
    ['1월 1일 밤 11시 59분', '2027-01-01T14:59:59Z', true], ['1월 2일 0시', '2027-01-01T15:00:00Z', false],
  ])('한국 자정이 경계다: %s', async (_name, at, shown) => {
    vi.setSystemTime(new Date(at));
    const msg = await send(fakeDb({ bookings: [ride('LAST', { tourDate: '2026-12-31' }), ride('NEXT', { tourDate: '2027-01-01' })] }));
    expect(msg.includes('비용이 비어 있는 예약 <b>1건</b> (12/31 LAST)')).toBe(shown);
    expect(msg.includes('지난달 장부')).toBe(shown);
  });

  // 장부 말고 다른 칸의 자료. 장부가 멈춰도 이 줄은 나가야 한다.
  const TODAY = ride('TODAY', { tourDate: '2027-01-01' });
  it('장부 계산에서 오류가 나도 나머지 요약은 그대로 가고, 확인하지 못했다고 적는다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // 글자로 바꿀 수 없는 상태값 하나. 지난달 예약에만 있다.
    const broken = ride('BAD', { status: { toString() { throw new Error('broken row'); } } });
    const db = fakeDb({ ...COMPLETE, bookings: [...COMPLETE.bookings, broken, TODAY] });
    const msg = await send(db);
    expect(msg).toContain('오늘 출발 <b>1건</b>');
    expect(failedLine(msg)).toContain('지난달 장부');
    expect(msg).not.toMatch(/📒|빠진 것이 없어요/);
  });

  it('장부 조회가 끝나지 않아도 정한 시간이 지나면 나머지 요약을 보낸다', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = fakeDb({ ...COMPLETE, bookings: [...COMPLETE.bookings, TODAY] });
    db.getAll = () => new Promise(() => {}); // 비용 조회가 답하지 않는다
    const sent = send(db);
    await vi.advanceTimersByTimeAsync(BOOKS_LIMIT_MS - 1);
    expect(notifyLong).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const msg = await sent;
    expect(msg).toContain('오늘 출발 <b>1건</b>');
    expect(failedLine(msg)).toContain('지난달 장부');
    expect(msg).not.toMatch(/📒|빠진 것이 없어요/);
  });

  it('다른 날의 글은 그대로다', async () => {
    vi.setSystemTime(new Date('2027-01-01T23:30:00Z'));
    const db = fakeDb(GAPS);
    expect(await send(db)).not.toMatch(/📒|장부/);
    expect(db.queries.some((q) => q.name === 'driver_pay_records')).toBe(false);
  });
});
