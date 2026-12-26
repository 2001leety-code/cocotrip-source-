/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 지난 운행을 '운행종료'로 (2026-12-25). 손님 값은 모두 지어낸 것이다.
 * db 는 복합 색인이 없는 Firestore 흉내에 트랜잭션(읽은 뒤 바뀌면 다시 한다)만 더한 것이다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noCompositeIndexDb } from './helpers/noCompositeIndexDb';

type Data = Record<string, any>;
const h = vi.hoisted(() => ({ db: null as any, operator: [] as string[], bot: [] as string[], auth: true }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('firebase-admin/firestore', async (original) => ({ ...(await original<object>()), FieldValue: { serverTimestamp: () => 'now', delete: () => 'del', increment: () => 'inc', arrayUnion: () => 'union' } }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => (h.auth ? { ok: true } : { ok: false, status: 401, error: 'no' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/dispatch-sweep.js', () => ({ sweepExpiredDispatches: vi.fn(async () => ({})) }));
vi.mock('../../api/_shared/operator-alerts.js', () => {
  const send = vi.fn(async (_category: string, text: string) => { h.operator.push(text); return { ok: true }; });
  return { notifyOperator: send, notifyOperatorLong: send };
});
vi.mock('../../api/_shared/telegram-bot.js', async (original) => ({
  ...(await original<object>()),
  callBot: vi.fn(async () => ({ result: { message_id: 1 } })),
  sendBotMessage: vi.fn(async (_token: string, _chat: number, text: string) => { h.bot.push(text); return { ok: true }; }),
}));

const { default: handler, judgeRide, tripLastDay } = await import('../../api/_crons/auto-complete-rides.js');
const { default: adminBot } = await import('../../api/telegram-webhook-admin.js');
const { aggregateAdminSales } = await import('../../api/_shared/adminSalesAggregate.js');
const { normalizeReservation } = await import('../../api/_shared/adminAiOpsAggregate.js');
const { qualifiesForReview } = await import('../../api/_crons/review-request.js');
const { buildTodayTrips } = await import('../../api/_crons/morning-briefing.js');
const { bookingRetentionState, bookingSettled, tripEndYmd } = await import('../../api/_shared/privacy-retention.js');
const { isClosedBooking } = await import('../../api/_shared/admin-cancelled.js');

const NOW = Date.parse('2026-12-25T20:10:00Z'); // 한국 12월 26일 05:10
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const DRIVER = { driver: '가기사', driverChatId: 7, dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 5 * 86_400_000), dispatchedAt: ts(NOW - 5 * 86_400_000 - 60_000) };
const ride = (more: Data = {}): Data => ({
  status: 'CONFIRMED', tourDate: '2026-12-25', productType: 'charter_dmz', paxCount: 2, payerName: 'MADE UP', payerEmail: 'guest@example.invalid',
  amountUSD: 100, createdAt: ts(NOW - 9 * 86_400_000), ...DRIVER, ...more,
});
const DONE = { adminStatus: 'completed', updatedAt: 'now', autoCompletedAt: 'now' };

/** onRead: 트랜잭션이 읽은 바로 뒤(적기 전)에 다른 곳에서 바꾸는 것을 흉내 낸다. */
function store(bookings: Record<string, Data>, more: Record<string, Record<string, Data>> = {}, { on = true, onRead = undefined as ((id: string) => void) | undefined } = {}) {
  const all: Record<string, Record<string, Data>> = { bookings, admin_config: { runtime_flags: { auto_complete_rides_enabled: on } }, ...more };
  const writes: { id: string; patch: Data }[] = [];
  const versions = new Map<string, number>();
  const set = (id: string, patch: Data) => { bookings[id] = { ...bookings[id], ...patch }; versions.set(id, (versions.get(id) || 0) + 1); };
  const base = noCompositeIndexDb(all);
  const asked: string[] = [];
  return {
    writes, set, asked,
    collection: (name: string) => {
      asked.push(name);
      const col = base.collection(name) as any;
      const withRefs = (q: any): any => ({ ...q, where: (...a: any[]) => withRefs(q.where(...a)), get: async () => {
        const snap = await q.get();
        const docs = snap.docs.map((d: any) => ({ ...d, ref: { id: d.id } }));
        return { ...snap, docs, forEach: (fn: any) => docs.forEach(fn) };
      } });
      return { ...withRefs(col), doc: col.doc };
    },
    runTransaction: async (work: (tx: any) => Promise<any>) => {
      for (let i = 0; i < 5; i += 1) {
        const staged: { id: string; patch: Data }[] = []; let seen = 0; let read = '';
        const out = await work({
          get: async (ref: any) => { read = ref.id; seen = versions.get(read) || 0; const data = bookings[read]; const got = { exists: Boolean(data), data: () => data }; onRead?.(read); return got; },
          update: (ref: any, patch: Data) => staged.push({ id: ref.id, patch }),
        });
        if ((versions.get(read) || 0) !== seen) continue;
        staged.forEach((w) => { writes.push(w); set(w.id, w.patch); });
        return out;
      }
      throw new Error('too much contention');
    },
  };
}
async function run(db: any, query: Data = {}) {
  h.db = db;
  const out = { status: 0, body: null as any };
  const res: any = { status(c: number) { out.status = c; return res; }, json(b: any) { out.body = b; return res; }, end() { return res; } };
  await handler({ method: 'GET', query, headers: {} } as any, res);
  return out;
}

const FLAG = readFileSync('api/_shared/runtime-flags.js', 'utf8');
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  h.operator.length = 0; h.bot.length = 0; h.auth = true;
  for (const [k, v] of Object.entries({ TELEGRAM_CHAT_ID: '1', TELEGRAM_ADMIN_BOT_TOKEN: 't', TELEGRAM_WEBHOOK_SECRET: 's' })) vi.stubEnv(k, v);
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('스위치', () => {
  it('꺼져 있으면(기본) 플래그만 읽고 끝난다', async () => {
    expect(FLAG).toMatch(/auto_complete_rides_enabled: \{[^}]*default: false/);
    for (const flags of [{ runtime_flags: { auto_complete_rides_enabled: false } }, { runtime_flags: { auto_complete_rides_enabled: 'true' } }, {}] as Record<string, Data>[]) {
      const db = store({ A: ride() }, { admin_config: flags });
      expect(await run(db)).toEqual({ status: 200, body: { ok: true, skipped: 'flag_off' } });
      expect(db.asked).toEqual(['admin_config']);
      expect(db.writes).toEqual([]);
    }
    expect(h.operator).toEqual([]);
  });
  it('스위치를 못 읽거나 db 가 없으면 꺼진 것으로 본다', async () => {
    expect((await run({ collection: () => ({ doc: () => ({ get: async () => { throw new Error('down'); } }) }) })).body).toEqual({ ok: true, skipped: 'flag_off' });
    expect((await run(null)).body).toEqual({ ok: true, skipped: 'flag_off' });
    expect(h.operator).toEqual([]);
  });
  it('미리 보기(dryRun)는 꺼져 있어도 읽기만 한다', async () => {
    const db = store({ A: ride(), B: ride({ status: 'CANCELED' }) }, {}, { on: false });
    expect((await run(db, { dryRun: '1' })).body).toMatchObject({ ok: true, dryRun: true, completed: 0, would: ['A'], skipped: { notConfirmed: 1 } });
    expect(db.writes).toEqual([]);
  });
  it('크론 인증이 없으면 아무것도 읽지 않는다', async () => {
    h.auth = false;
    const db = store({ A: ride() });
    expect((await run(db)).status).toBe(401);
    expect(db.asked).toEqual([]);
  });
  it('cron-runner 와 vercel.json 에 한국 새벽 5시대로 등록돼 있다', () => {
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(crons.filter((c: Data) => c.path.endsWith('job=auto-complete-rides'))).toEqual([{ path: '/api/cron-runner?job=auto-complete-rides', schedule: '10 20 * * *' }]);
    expect(readFileSync('api/cron-runner.js', 'utf8')).toMatch(/'auto-complete-rides':\s+autoCompleteRides,/);
  });
});

/** [이름, 예약, 결과, 문서 번호] */
const CASES: [string, Data, string, string?][] = [
  ['어제 운행, 기사 수락', ride(), 'complete'],
  ['손으로 넣어 소문자, 기사 이름을 직접 적음', { ...ride({ status: 'confirmed', adminStatus: 'confirmed' }), dispatchStatus: undefined, dispatchedAt: undefined, acceptedAt: undefined, dispatchedDriverId: undefined, driverChatId: undefined }, 'complete', 'MANUAL-1'],
  ['빠른 예약의 대문자 adminStatus', ride({ status: 'confirmed', adminStatus: 'CONFIRMED' }), 'complete'],
  ['차가 없는 상품은 기사를 안 본다', ride({ productType: 'ai_planner_full', driver: '', dispatchStatus: '', dispatchedAt: null, acceptedAt: null, driverChatId: null }), 'complete'],
  ['7일 전', ride({ tourDate: '2026-12-19' }), 'complete'],
  ['8일 전', ride({ tourDate: '2026-12-18' }), 'tooOld'],
  ['취소', ride({ status: 'CANCELED' }), 'notConfirmed'],
  ['확정 전', ride({ status: 'PENDING' }), 'notConfirmed'],
  ['환불 결과 모름', ride({ status: 'REFUND_UNKNOWN' }), 'notConfirmed'],
  ['일부 환불', ride({ status: 'PARTIALLY_REFUNDED' }), 'notConfirmed'],
  ['캘린더에서 취소', ride({ adminStatus: 'cancelled' }), 'setByOwner'],
  ['캘린더에서 대기', ride({ adminStatus: 'pending' }), 'setByOwner'],
  ['이미 운행종료', ride({ adminStatus: 'completed' }), 'setByOwner'],
  ['전에 바꿨고 운영자가 확정으로 되돌림', ride({ adminStatus: 'confirmed', autoCompletedAt: ts(NOW - 86_400_000) }), 'doneBefore'],
  ['시험 결제(샌드박스)', ride({ paypalEnvironment: 'sandbox' }), 'test'],
  ['시험 결제(5~6월에 만든 예약)', ride({ createdAt: ts(Date.parse('2026-06-10T00:00:00Z')) }), 'test'],
  ['관리자 우회 결제', ride(), 'test', 'ADMIN-BYPASS-1'],
  ['관리자 우회 결제(주문번호)', ride({ orderID: 'ADMIN-BYPASS-1' }), 'test'],
  ['끝나지 않은 환불', ride({ refundOpen: true }), 'openMark'],
  ['자리 확인이 안 됨', ride({ seatUnconfirmed: true }), 'openMark'],
  ['확인이 덜 끝남', ride({ checksPending: true }), 'openMark'],
  ['환불 결과를 몰랐던 기록', ride({ refundUnknownAt: ts(NOW) }), 'openMark'],
  ['환불 금액이 이상해 사람이 보는 중', ride({ refundRequest: { odd: true } }), 'openMark'],
  ['운영자가 보낸 환불의 결과를 아직 모름', ride({ manualRefundSent: '환불' }), 'openMark'],
  ['결제 칸에 환불로 적힘', ride({ paymentStatus: 'REFUNDED' }), 'openMark'],
  ['기사 없음', ride({ driver: '', dispatchStatus: '', dispatchedAt: null, acceptedAt: null, driverChatId: null }), 'noDriver'],
  ['기사가 답하지 않음', ride({ dispatchStatus: 'sent', acceptedAt: null }), 'noDriver'],
  ['기사가 거절', ride({ dispatchStatus: 'rejected', acceptedAt: null, updatedAt: ts(NOW - 86_400_000) }), 'noDriver'],
  ['여러 날: 마지막 날이 어제', ride({ tourDate: '2026-12-10', tourEndDate: '2026-12-25', productType: 'charter_multiday' }), 'complete'],
  ['여러 날: 아직 여행 중', ride({ tourDate: '2026-12-24', tourEndDate: '2026-12-26', productType: 'charter_multiday' }), 'notOver'],
  ['여러 날: 예약에 적힌 날수', ride({ tourDate: '2026-12-24', durationDays: 3 }), 'notOver'],
  ['여러 날: 예약에 적힌 끝날', ride({ tourDate: '2026-12-24', dateEnd: '2026-12-26' }), 'notOver'],
  ['여러 날인데 마지막 날을 모름', ride({ productType: 'charter_multiday' }), 'unknownEnd'],
  ['견적 차터라 며칠인지 모름', ride({ productType: 'charter_custom_estimate' }), 'unknownEnd'],
  ['손으로 적은 1박2일', ride({ productType: '경주 1박2일' }), 'unknownEnd'],
  ['메모에만 마지막 날이 있음', ride({ memo: 'Charter: DMZ | Last day: 2026-12-27' }), 'unknownEnd'],
  ['마지막 날이 첫날보다 앞', ride({ tourEndDate: '2026-12-20' }), 'unknownEnd'],
];

describe('어떤 예약을 바꾸나', () => {
  it.each(CASES)('%s', async (_name, booking, verdict, id = 'B') => {
    expect(judgeRide(id, booking, null, NOW)).toBe(verdict);
    const db = store({ [id]: booking });
    const { body } = await run(db);
    expect(body.ok).toBe(true);
    expect(db.writes).toEqual(verdict === 'complete' ? [{ id, patch: DONE }] : []);
    expect(body.completed).toBe(verdict === 'complete' ? 1 : 0);
    expect(body.skipped).toEqual(verdict === 'complete' ? {} : { [verdict]: 1 });
    expect(h.operator).toEqual([]);
  });

  it('오늘과 앞으로 떠나는 예약은 묻지도 않는다', async () => {
    const db = store({ TODAY: ride({ tourDate: '2026-12-26' }), NEXT: ride({ tourDate: '2026-12-27' }) });
    expect((await run(db)).body).toMatchObject({ completed: 0, skipped: {} });
  });

  it('주문 기록에 적힌 날수로 마지막 날을 안다(단건과 장바구니). 첫날을 옮긴 예약은 옮긴 날부터 센다', async () => {
    const order = { dateStart: '2026-12-01', dateEnd: '2026-12-03', durationDays: 3 };
    expect(tripLastDay(ride({ tourDate: '2026-12-24' }), order)).toBe('2026-12-26');
    expect(tripLastDay(ride({ productType: 'charter_custom_estimate' }), { dateStart: '2026-12-25', dateEnd: '2026-12-25' })).toBe('2026-12-25');
    const db = store({
      GOING: ride({ tourDate: '2026-12-24', orderID: 'GOING' }), OVER: ride({ tourDate: '2026-12-22', productType: 'charter_multiday', orderID: 'OVER' }),
      CART__L0: ride({ tourDate: '2026-12-24', orderID: 'CART__L0', parentOrderID: 'CART', lineId: 'L0' }),
      CART__L1: ride({ tourDate: '2026-12-24', orderID: 'CART__L1', parentOrderID: 'CART', lineId: 'L1' }),
    }, {
      paypal_order_snapshots: { GOING: order, OVER: order },
      cart_orders: { CART: { lines: [{ lineId: 'L0', booking: order }, { lineId: 'L1', booking: { dateStart: '2026-12-24' } }] } },
    });
    expect((await run(db)).body).toMatchObject({ completed: 2, skipped: { notOver: 2 } });
    expect(db.writes.map((w) => w.id).sort()).toEqual(['CART__L1', 'OVER']);
  });
});

describe('겹침과 실패', () => {
  it('두 번 돌아도 한 번만 바꾸고, 되돌린 예약은 다시 바꾸지 않는다', async () => {
    const db = store({ A: ride() });
    expect((await run(db)).body.completed).toBe(1);
    expect((await run(db)).body).toMatchObject({ completed: 0, skipped: { setByOwner: 1 } });
    db.set('A', { adminStatus: 'confirmed', updatedAt: 'later' }); // 캘린더의 [확정으로 되돌리기]
    expect((await run(db)).body).toMatchObject({ completed: 0, skipped: { doneBefore: 1 } });
    expect(db.writes).toHaveLength(1);
  });

  it.each([['취소', { status: 'CANCELING' }, 'notConfirmed'], ['환불', { status: 'REFUNDED' }, 'notConfirmed'], ['캘린더 취소', { adminStatus: 'cancelled' }, 'setByOwner']])(
    '적기 직전에 들어온 %s 를 덮지 않는다', async (_name, change, why) => {
      let once = false;
      const db: any = store({ A: ride() }, {}, { onRead: (id) => { if (!once) { once = true; db.set(id, change); } } });
      expect((await run(db)).body).toMatchObject({ ok: true, completed: 0, skipped: { [why]: 1 } });
      expect(db.writes).toEqual([]);
    });

  it('한 번에 50건까지. 나머지는 다음에 이어 간다', async () => {
    const db = store(Object.fromEntries(Array.from({ length: 53 }, (_, i) => [`R${i}`, ride()])));
    expect((await run(db)).body).toMatchObject({ completed: 50, left: 3 });
    expect((await run(db)).body).toMatchObject({ completed: 3, left: 0 });
    expect(h.operator).toEqual([]);
  });

  it('조회가 실패하면 500 과 한 줄, 하나만 실패하면 나머지는 바꾸고 한 줄', async () => {
    const down = store({ A: ride() });
    const real = down.collection;
    down.collection = (name: string) => (name === 'bookings' ? { where: () => { throw new Error('down'); } } : real(name));
    expect(await run(down)).toMatchObject({ status: 500, body: { ok: false, code: 'FAILED', notified: true } });
    expect(h.operator).toHaveLength(1);

    h.operator.length = 0;
    const db = store({ A: ride(), B: ride() });
    const tx = db.runTransaction; let n = 0;
    db.runTransaction = async (work: any) => { n += 1; if (n === 1) throw new Error('tx down'); return tx(work); };
    expect(await run(db)).toMatchObject({ status: 500, body: { ok: false, code: 'PARTLY_FAILED', completed: 1, failed: 1 } });
    expect(h.operator).toHaveLength(1);
    expect(h.operator[0]).not.toMatch(/MADE UP|example|tx down|—/);
  });
});

describe('운행종료로 바꿔도 돈과 다른 일은 그대로다', () => {
  const bookings = () => ({
    A: ride(), B: ride({ amountUSD: 40, tourDate: '2026-12-22' }), C: ride({ amountUSD: 7, status: 'CANCELED' }), D: ride({ amountUSD: 9, status: 'PARTIALLY_REFUNDED', refundedKRW: 500 }),
    E: ride({ amountUSD: 11, adminStatus: 'cancelled' }), F: ride({ amountUSD: 13, tourDate: '2026-12-28' }), G: ride({ amountUSD: 17, status: 'REFUNDED', refundedKRW: 900 }),
  });
  const say = async (text: string) => {
    const res: any = { status: () => res, json: () => res, setHeader() {}, writeHead: () => res, end: () => res };
    await adminBot({ method: 'POST', query: {}, headers: { 'x-telegram-bot-api-secret-token': 's' }, body: { update_id: 1, message: { message_id: 1, from: { id: 1 }, chat: { id: 1 }, text } } } as any, res);
    return h.bot.at(-1)!;
  };
  /** 예약을 읽어 돈이나 할 일을 정하는 곳들의 답. ✓ 는 '운행종료' 표시라 ● 로 맞춘다. */
  async function numbers(rows: Record<string, Data>) {
    h.db = noCompositeIndexDb({ bookings: rows });
    const list = Object.entries(rows).map(([id, b]) => ({ id, ...b, _createdAtMs: b.createdAt.toMillis() }));
    const money = [];
    for (const ask of ['매출 2026-12', '예약 2026-12-25', '환불', '운행']) money.push((await say(ask)).replaceAll('✓', '●'));
    return {
      money, sales: aggregateAdminSales(list as any, { now: new Date(NOW + 9 * 3_600_000), days: 30 }),
      counted: list.filter((b) => !isClosedBooking(b)).map((b) => b.id),
      review: list.filter((b) => qualifiesForReview(b, '2026-12-25')).map((b) => b.id),
      trips: buildTodayTrips(list as any),
      todo: list.map((b) => { const { priority, nextAction, paymentStatus, reservationStatus } = normalizeReservation('bookings', b.id, b, NOW); return { priority, nextAction, paymentStatus, reservationStatus }; }),
      erase: list.map((b: Data) => [bookingSettled(b.status), bookingRetentionState(tripEndYmd(b.tourDate, [b.tourEndDate]), b, NOW)]),
    };
  }

  it('매출, 환불, 후기 메일 대상, 할 일, 정보 삭제 시기가 바꾸기 전과 같다', async () => {
    const rows = bookings();
    const before = await numbers(rows);
    const db = store(rows);
    expect((await run(db)).body.completed).toBe(2);
    expect([rows.A.adminStatus, rows.B.adminStatus]).toEqual(['completed', 'completed']);
    expect(await numbers(rows)).toEqual(before);
    expect(before.counted).toEqual(['A', 'B', 'D', 'F']);
    expect(before.money[0]).toContain('$162.00');
    expect(h.operator).toEqual([]);
  });

  it('바꾼 뒤 환불하면 매출에서 빠지고, 일부 환불은 환불 목록에 나온다', async () => {
    const rows = bookings();
    await run(store(rows));
    Object.assign(rows.A, { status: 'REFUNDED', refundedKRW: 150_000 });
    Object.assign(rows.B, { status: 'PARTIALLY_REFUNDED', refundedKRW: 10_000 });
    const after = await numbers(rows);
    expect(after.money[0]).toContain('$62.00');
    expect(after.money[2]).toContain('환불: <b>4건</b> · 환불액 <b>₩161,400</b>');
  });
});
