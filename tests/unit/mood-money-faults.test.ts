/* eslint-disable @typescript-eslint/no-explicit-any -- 실제 핸들러를 인메모리 Firestore 위에서 이어 부르는 시험. */
/**
 * 2026-12-29 무드 점검에서 찾은 돈·예약 잘못 회귀 방지.
 * 예약 → 정산 제안 → 변경 → 승인 → 취소 → 조회를 실제 핸들러로 이어 부른다(핸들러 하나만 보면 안 보이던 잘못들).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2027-01-05T03:00:00.000Z'); // 한국 12:00
const ADMIN = 'admin@example.test';
const STAFF = 'staff@example.test';
const APPROVER = 'boss@example.test';
const world = vi.hoisted(() => ({ db: null as any, email: '', route: (() => ({})) as (stops: number) => any }));

vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: world.email, uid: world.email, emailVerified: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => world.db }));
vi.mock('../../api/_shared/mood-allowlist.js', () => {
  const allowlist = { emails: ['admin@example.test', 'staff@example.test', 'boss@example.test'], admins: ['admin@example.test'], settlementApproverEmails: ['boss@example.test'], clientId: 'A' };
  return {
    getMoodAllowlist: async () => allowlist,
    isAllowedEmail: (_: any, email: string) => allowlist.emails.includes(email),
    isAdminEmail: (_: any, email: string) => allowlist.admins.includes(email),
    isSettlementApproverEmail: (_: any, email: string) => allowlist.settlementApproverEmails.includes(email),
    normEmail: (email: string) => email,
  };
});
vi.mock('../../api/_shared/mood-route.js', () => ({
  computeRoute: async ({ waypoints = [] }: any) => ({ ok: true, durationMin: 60, path: [[127, 37.5], [127.1, 37.6]], points: [], ...world.route(waypoints.length + 2) }),
  geocodeAddress: async () => ({ ok: true, lat: 37.5, lng: 127 }),
}));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn() }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/cors.js', () => ({ buildAdminJsonCors: () => ({}) }));

/** 읽기를 모두 마친 뒤 쓰는 Firestore 규칙까지 지키는 작은 대역. */
function memoryDb() {
  const docs = new Map<string, any>();
  let auto = 0;
  const snap = (path: string) => ({ exists: docs.has(path), id: path.split('/')[1], data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined) });
  const ref = (path: string) => ({ path, id: path.split('/')[1], get: async () => snap(path) });
  const query = (name: string, filters: Array<(d: any) => boolean> = [], max = Infinity): any => ({
    where: (field: string, _op: string, value: unknown) => query(name, [...filters, (d) => d[field] === value]),
    orderBy: () => query(name, filters),
    limit: (n: number) => query(name, filters, n),
    select: () => query(name, filters, max),
    get: async () => {
      const found = [...docs.keys()].filter((k) => k.startsWith(`${name}/`) && filters.every((f) => f(docs.get(k)))).slice(0, max).map(snap);
      return { docs: found, empty: found.length === 0, size: found.length };
    },
  });
  return {
    docs,
    collection: (name: string) => ({ ...query(name), doc: (id?: string) => ref(`${name}/${id || `auto-${++auto}`}`) }),
    async runTransaction(work: (tx: any) => Promise<any>) {
      const writes: Array<() => void> = [];
      const result = await work({
        get: async (r: any) => { if (writes.length) throw new Error('READ_AFTER_WRITE'); return snap(r.path); },
        set: (r: any, value: any, options?: any) => { writes.push(() => docs.set(r.path, options?.merge ? { ...docs.get(r.path), ...structuredClone(value) } : structuredClone(value))); },
        update: (r: any, value: any) => { writes.push(() => docs.set(r.path, { ...docs.get(r.path), ...structuredClone(value) })); },
      });
      writes.forEach((write) => write());
      return result;
    },
  };
}

const handlers: Record<string, () => Promise<any>> = {
  book: () => import('../../api/mood-book.js'),
  data: () => import('../../api/mood-data.js'),
  cancel: () => import('../../api/mood-cancel.js'),
  topup: () => import('../../api/mood-topup.js'),
  change: () => import('../../api/mood-change.js'),
  preview: () => import('../../api/mood-settle-preview.js'),
  settle: () => import('../../api/mood-settle.js'),
  respond: () => import('../../api/mood-settle-respond.js'),
  places: () => import('../../api/mood-places.js'),
};
async function call(api: string, email: string, body?: any, method = 'POST') {
  world.email = email;
  const { default: handler } = await handlers[api]();
  let status = 0; let text = '';
  const res: any = { setHeader() {}, writeHead(code: number) { status = code; return res; }, end(value?: string) { text = value || ''; } };
  await handler({ method, url: `/api/mood-${api}`, headers: { host: 'unit.test' }, body }, res);
  return { status, json: JSON.parse(text || '{}') };
}
let keys = 0;
const key = () => `request-key-${++keys}`;
const balance = () => world.db.docs.get('mood_clients/A').balanceKRW;
const stored = (id: string) => world.db.docs.get(`mood_bookings/${id}`);
const book = (email = STAFF, extra: any = {}) => call('book', email, { clientId: 'A', date: '2027-01-10', startTime: '10:00', durationHours: 4, serviceType: 'vehicle', idempotencyKey: key(), ...extra });
const portal = () => call('data', STAFF, undefined, 'GET');
async function proposeSettlement(bookingId: string) {
  const base = { bookingId, actualHours: 5, settlementReason: '연장' };
  const preview = await call('preview', ADMIN, base);
  return call('settle', ADMIN, { ...base, expectedRevision: preview.json.data.revision, previewHash: preview.json.data.previewHash, idempotencyKey: key() });
}
const respond = (email: string, proposalId: string, action: string) => call('respond', email, { proposalId, action, reason: '사유', idempotencyKey: key() });
async function proposeChange(bookingId: string, patch: any) {
  const b = stored(bookingId); const d = b.breakdown;
  const base = {
    bookingId, expectedRevision: b.revision, reason: '변경',
    booking: { date: b.date, startTime: b.startTime, durationHours: b.durationHours, serviceType: b.serviceType, origin: d.origin || '', destination: d.destination || '', waypoints: d.waypoints || [], note: b.note || '', airportDirection: b.airportDirection, airportCode: b.airportCode, courseMoodPercentages: b.courseMoodPercentages, ...patch },
  };
  const preview = await call('change', ADMIN, { ...base, action: 'preview', idempotencyKey: key() });
  const quoteId = preview.json.data.quoteId;
  const proposed = await call('change', ADMIN, { ...base, action: 'propose', quoteId, idempotencyKey: key() });
  expect(proposed.status).toBe(200);
  return quoteId;
}
const move = (email: string, bookingId: string, patch: any) => {
  const b = stored(bookingId); const d = b.breakdown;
  return call('change', email, {
    bookingId, action: 'confirm', expectedRevision: b.revision, reason: '날짜 변경', idempotencyKey: key(),
    booking: { date: b.date, startTime: b.startTime, durationHours: b.durationHours, serviceType: b.serviceType, origin: d.origin || '', destination: d.destination || '', waypoints: d.waypoints || [], note: b.note || '', airportDirection: b.airportDirection, airportCode: b.airportCode, courseMoodPercentages: b.courseMoodPercentages, ...patch },
  });
};
const approveChange = (bookingId: string, quoteId: string) => call('change', APPROVER, { action: 'approve', bookingId, quoteId, idempotencyKey: key() });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  world.db = memoryDb();
  world.db.docs.set('mood_config/booking_availability', { schemaVersion: 1, revision: 0, rules: [], exceptions: [] });
  world.db.docs.set('mood_clients/A', { name: '시험 회사', balanceKRW: 1_000_000 });
  world.route = (stops) => ({ km: 20 * (stops - 1), tollKRW: 1000 * (stops - 1) });
});
afterEach(() => { vi.useRealTimers(); });

describe('한 예약 때문에 포털 전체가 닫히지 않는다', () => {
  it('경유지만 있는 예약은 돈을 빼지 않고 거절한다', async () => {
    const result = await book(STAFF, { waypoints: ['성수동'] });
    expect(result.status).toBe(400);
    expect(result.json.error).toBe('ROUTE_ENDPOINTS_REQUIRED');
    expect(balance()).toBe(1_000_000);
  });

  it('예전에 그렇게 저장된 예약이 있어도 조회는 열린다', async () => {
    const id = (await book()).json.data.bookingId;
    world.db.docs.set(`mood_bookings/${id}`, { ...stored(id), breakdown: { ...stored(id).breakdown, waypoints: ['성수동'] } });
    const result = await portal();
    expect(result.status).toBe(200);
    expect(result.json.data.bookings).toHaveLength(1);
  });

  it('정산 제안을 거둔 뒤 금액을 바꾸고 취소해도 조회가 열린다', async () => {
    const id = (await book()).json.data.bookingId;
    const proposal = await proposeSettlement(id);
    expect((await respond(ADMIN, proposal.json.data.proposalId, 'withdraw')).status).toBe(200);
    const quoteId = await proposeChange(id, { durationHours: 6 });
    expect((await approveChange(id, quoteId)).status).toBe(200);
    expect((await portal()).status).toBe(200);
    expect((await call('cancel', STAFF, { bookingId: id })).json.refundKRW).toBe(180_000);
    expect((await portal()).status).toBe(200);
    expect(balance()).toBe(1_000_000);
  });

  it('살아 있는 정산 제안의 금액이 예약과 다르면 지금처럼 닫는다', async () => {
    const id = (await book()).json.data.bookingId;
    await proposeSettlement(id);
    world.db.docs.set(`mood_bookings/${id}`, { ...stored(id), amountKRW: 1 });
    expect((await portal()).json.error).toBe('INVALID_SETTLEMENT_APPROVAL');
  });
});

describe('변경 금액 승인', () => {
  it('제안 뒤 다른 예약으로 잔액이 움직여도 같은 차액을 지금 잔액에 적용한다', async () => {
    const id = (await book()).json.data.bookingId;
    const quoteId = await proposeChange(id, { durationHours: 6 });
    await book(STAFF, { date: '2027-01-11' });
    expect(balance()).toBe(760_000);
    const approved = await approveChange(id, quoteId);
    expect(approved.status).toBe(200);
    expect(balance()).toBe(700_000);
    expect(stored(id)).toMatchObject({ amountKRW: 180_000, balanceAfterKRW: 700_000 });
    expect(stored(id).bookingChangeApproval).toMatchObject({ status: 'approved', balanceBeforeKRW: 760_000, balanceAfterKRW: 700_000 });
    expect((await approveChange(id, quoteId)).status).toBe(409);
    expect(balance()).toBe(700_000);
    expect((await portal()).status).toBe(200);
  });

  it('외상 한도는 지금 잔액으로 다시 본다', async () => {
    world.db.docs.set('mood_clients/A', { name: '시험 회사', balanceKRW: 200_000, creditLimitKRW: 100_000 });
    const id = (await book()).json.data.bookingId;
    const quoteId = await proposeChange(id, { durationHours: 6 });
    await book(STAFF, { date: '2027-01-11' });
    expect(balance()).toBe(-40_000);
    world.db.docs.set('mood_clients/A', { name: '시험 회사', balanceKRW: -50_000, creditLimitKRW: 100_000 });
    expect((await approveChange(id, quoteId)).json.error).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(balance()).toBe(-50_000);
  });

  it('공항 변경은 요금이 붙은 우회 거리를 km 에, 전체 거리를 routeKm 에 남긴다', async () => {
    world.route = (stops) => ({ km: stops > 2 ? 65 : 50, tollKRW: 0 });
    const id = (await book(STAFF, { serviceType: 'airport', airportCode: 'ICN', origin: '집', destination: '공항', waypoints: ['용산'] })).json.data.bookingId;
    const quoteId = await proposeChange(id, { airportCode: 'GMP' });
    expect((await approveChange(id, quoteId)).status).toBe(200);
    expect(stored(id).breakdown).toMatchObject({ km: 15, routeKm: 65, airportDetourKm: 15, distanceSurchargeKRW: 9_000 });
  });
});

describe('취소와 되돌림', () => {
  it('이미 시작한 예약은 직원이 돌려받지 못하고 운영자만 취소한다', async () => {
    const id = (await book(ADMIN, { serviceType: 'airport', airportCode: 'ICN', date: '2027-01-05', startTime: '11:59' })).json.data.bookingId;
    const staff = await call('cancel', STAFF, { bookingId: id });
    expect(staff.status).toBe(409);
    expect(staff.json.error).toBe('BOOKING_ALREADY_STARTED');
    expect(balance()).toBe(890_000);
    expect((await call('cancel', ADMIN, { bookingId: id })).json.balanceKRW).toBe(1_000_000);
  });

  it('시작 전이면 당일에도 직원이 취소한다', async () => {
    const id = (await book(STAFF, { date: '2027-01-05', startTime: '12:01' })).json.data.bookingId;
    expect((await call('cancel', STAFF, { bookingId: id })).status).toBe(200);
    expect(balance()).toBe(1_000_000);
  });

  it('수정 요청을 받은 정산 제안도 운영자가 거둘 수 있고, 그 뒤 취소가 된다', async () => {
    const id = (await book()).json.data.bookingId;
    const proposalId = (await proposeSettlement(id)).json.data.proposalId;
    expect((await respond(APPROVER, proposalId, 'request_changes')).status).toBe(200);
    expect((await respond(APPROVER, proposalId, 'approve')).status).toBe(409);
    expect((await respond(ADMIN, proposalId, 'withdraw')).json.data.status).toBe('withdrawn');
    expect((await respond(ADMIN, proposalId, 'withdraw')).status).toBe(409);
    expect((await call('cancel', STAFF, { bookingId: id })).status).toBe(200);
    expect(balance()).toBe(1_000_000);
  });
});

describe('날짜 옮기기로 취소 제한을 돌아가지 못한다', () => {
  const at = (iso: string) => vi.setSystemTime(new Date(iso));

  it('시작한 예약을 직원이 앞날로 옮긴 뒤 취소해 돌려받을 수 없다', async () => {
    const id = (await book()).json.data.bookingId;
    at('2027-01-12T03:00:00.000Z');
    expect((await call('cancel', STAFF, { bookingId: id })).json.error).toBe('BOOKING_ALREADY_STARTED');
    for (const patch of [{ date: '2027-01-20' }, { startTime: '23:00' }]) {
      const moved = await move(STAFF, id, patch);
      expect(moved.status).toBe(409);
      expect(moved.json.error).toBe('BOOKING_ALREADY_STARTED');
    }
    expect((await move(APPROVER, id, { date: '2027-01-20' })).json.error).toBe('BOOKING_ALREADY_STARTED');
    expect(stored(id)).toMatchObject({ date: '2027-01-10', startTime: '10:00', status: 'confirmed' });
    expect(balance()).toBe(880_000);
    expect((await move(STAFF, id, { note: '짐 두 개' })).status).toBe(200);
    expect((await move(ADMIN, id, { date: '2027-01-20' })).status).toBe(200);
  });

  it('직원은 지난 날짜로 못 옮기고, 너무 먼 날짜는 아무도 못 옮긴다', async () => {
    const id = (await book()).json.data.bookingId;
    expect((await move(STAFF, id, { date: '2027-01-04' })).json.error).toBe('BOOKING_DATE_PAST');
    expect((await move(ADMIN, id, { date: '9999-12-31' })).json.error).toBe('BOOKING_DATE_TOO_FAR');
    expect((await move(STAFF, id, { date: '2027-01-09' })).status).toBe(200);
    expect((await move(ADMIN, id, { date: '2027-01-04' })).status).toBe(200);
  });

  it('운행 전에 한 옮기기 제안은 운행이 시작된 뒤 확정되지 않고, 다시 제안하면 된다', async () => {
    const id = (await book()).json.data.bookingId;
    const patch = { date: '2027-01-20', durationHours: 6 };
    const quoteId = await proposeChange(id, patch);
    at('2027-01-12T03:00:00.000Z');
    expect((await approveChange(id, quoteId)).json.error).toBe('BOOKING_ALREADY_STARTED');
    expect(balance()).toBe(880_000);
    expect((await call('change', ADMIN, { action: 'withdraw', bookingId: id, quoteId, idempotencyKey: key() })).status).toBe(200);
    expect((await approveChange(id, await proposeChange(id, patch))).status).toBe(200);
    expect(stored(id)).toMatchObject({ date: '2027-01-20', amountKRW: 180_000 });
  });

  it('날짜를 그대로 둔 금액 제안은 운행이 시작된 뒤에도 확정된다', async () => {
    const id = (await book()).json.data.bookingId;
    const quoteId = await proposeChange(id, { durationHours: 6 });
    at('2027-01-12T03:00:00.000Z');
    expect((await approveChange(id, quoteId)).status).toBe(200);
    expect(balance()).toBe(820_000);
    expect((await portal()).json.data.bookings[0]).toMatchObject({ runningBalanceKRW: 820_000, balanceAfterChange: true });
  });
});

describe('충전', () => {
  it('같은 번호로 다시 보내면 한 번만 더하고, 메모만 고친 것도 같은 충전이다', async () => {
    const body = { clientId: 'A', amountKRW: 500_000, note: '입금', idempotencyKey: key() };
    await call('topup', ADMIN, body);
    const again = await call('topup', ADMIN, { ...body, note: '입금 확인' });
    expect(again.json.data).toMatchObject({ balanceKRW: 1_500_000, replayed: true });
    expect(balance()).toBe(1_500_000);
    expect((await call('topup', ADMIN, { ...body, amountKRW: 600_000 })).json.error).toBe('IDEMPOTENCY_CONFLICT');
    await call('topup', ADMIN, { ...body, idempotencyKey: key() });
    expect(balance()).toBe(2_000_000);
  });
});

describe('보인 금액과 빠지는 금액', () => {
  const route = { origin: '서울', destination: '이천' };
  it('다시 잰 금액이 더 크면 빼지 않고 새 금액을 알려 준다', async () => {
    world.route = () => ({ km: 50.1, tollKRW: 3500 });
    const idempotencyKey = key();
    const stopped = await book(STAFF, { ...route, expectedAmountKRW: 120_000, idempotencyKey });
    expect(stopped.status).toBe(409);
    expect(stopped.json).toMatchObject({ error: 'PRICE_CHANGED', data: { amountKRW: 153_560, km: 50.1, tollKRW: 3500 } });
    expect(balance()).toBe(1_000_000);
    const confirmed = await book(STAFF, { ...route, expectedAmountKRW: 153_560, idempotencyKey });
    expect(confirmed.json.data.amountKRW).toBe(153_560);
    expect(balance()).toBe(846_440);
    // 같은 번호 재전송은 예전 금액이 적혀 있어도 저장된 결과를 돌려준다.
    expect((await book(STAFF, { ...route, expectedAmountKRW: 120_000, idempotencyKey })).status).toBe(200);
    expect(balance()).toBe(846_440);
  });

  it('더 싸졌으면 싼 금액으로 진행하고, 잘못된 값은 거절한다', async () => {
    world.route = () => ({ km: 10, tollKRW: 0 });
    expect((await book(STAFF, { ...route, expectedAmountKRW: 153_560 })).json.data.amountKRW).toBe(120_000);
    expect((await book(STAFF, { ...route, expectedAmountKRW: '1' })).json.error).toBe('INVALID_EXPECTED_AMOUNT');
  });
});

describe('예약 날짜', () => {
  it('지난 날짜는 운영자만, 2년 넘게 먼 날짜는 아무도 못 넣는다', async () => {
    expect((await book(STAFF, { date: '2027-01-04' })).json.error).toBe('BOOKING_DATE_PAST');
    expect((await book(STAFF, { date: '2027-01-05' })).status).toBe(200);
    expect((await book(ADMIN, { date: '2027-01-04' })).status).toBe(200);
    expect((await book(ADMIN, { date: '9999-12-31' })).json.error).toBe('BOOKING_DATE_TOO_FAR');
  });
});

describe('주소록', () => {
  it('이사님 표시가 둘 남아 있어도 새로 저장된다', async () => {
    world.db.docs.set('mood_places/p1', { name: '가', address: '가', isDirector: true });
    world.db.docs.set('mood_places/p2', { name: '나', address: '나', isDirector: true });
    const result = await call('places', ADMIN, { name: '다', address: '서울 강남구', isDirector: true });
    expect(result.status).toBe(200);
    expect(world.db.docs.get('mood_places/p1').isDirector).toBe(false);
    expect(world.db.docs.get('mood_places/p2').isDirector).toBe(false);
  });
});

describe('달마다 쓴 돈', () => {
  it('목록이 200건에서 잘리면 서버가 취소를 뺀 모든 예약으로 달마다 센다', async () => {
    const first = await book(STAFF);
    expect(first.status).toBe(200);
    const made = world.db.docs.get(`mood_bookings/${first.json.data.bookingId}`);
    expect((await portal()).json.data).toMatchObject({ truncated: false, spendByMonth: null });
    for (let i = 0; i < 230; i++) world.db.docs.set(`mood_bookings/x${i}`, { ...made, date: '2027-02-03', ...(i === 0 ? { status: 'cancelled' } : {}) });
    world.db.docs.set('mood_bookings/other', { ...made, clientId: 'B', date: '2027-02-03' });
    const { data } = (await portal()).json;
    expect(data.bookings).toHaveLength(200);
    expect(data).toMatchObject({ truncated: true, spendByMonth: { [made.date.slice(0, 7)]: made.amountKRW, '2027-02': 229 * made.amountKRW } });
  });
});
