// 관리 화면이 읽는 서버 답: 오래된 미해결 문의, 멀리 옮긴 뒤 취소한 예약, 다시 연 날의 받은 자리.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = Record<string, unknown>;
const store = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>>, sent: [] as string[] }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => 'DELETE', serverTimestamp: () => 'NOW' }, Timestamp: { fromMillis: (ms: number) => ms } }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ HEALTH_CHECK_ROLE: 'health-check', verifyAdminToken: async () => ({ ok: true, uid: 'u', email: 'owner@example.test' }) }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperatorLong: async (_channel: string, text: string) => { store.sent.push(text); return { ok: true }; } }));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  const value = (v: unknown) => (v == null ? null : v) as string | number | null;
  const field = (doc: Doc, path: string) => path.split('.').reduce<unknown>((at, key) => (at as Doc | undefined)?.[key], doc);
  const test: Record<string, (a: never, b: never) => boolean> = { '==': (a, b) => a === b, '>=': (a, b) => a != null && a >= b, '<=': (a, b) => a != null && a <= b, '<': (a, b) => a != null && a < b, in: (a, b) => (b as unknown[]).includes(a) };
  const snap = (id: string, data?: Doc) => ({ id, exists: Boolean(data), data: () => data });
  const query = (name: string, rows: [string, Doc][]): Record<string, unknown> => ({
    where: (path: string, op: string, wanted: unknown) => query(name, rows.filter(([, doc]) => test[op](value(field(doc, path)) as never, wanted as never))),
    orderBy: (path: string, way: string) => query(name, [...rows].filter(([, doc]) => field(doc, path) != null).sort(([, a], [, b]) => (way === 'desc' ? -1 : 1) * (Number(field(a, path)) - Number(field(b, path))))),
    limit: (count: number) => query(name, rows.slice(0, count)),
    select: () => query(name, rows),
    get: async () => { const docs = rows.map(([id, doc]) => snap(id, doc)); return { docs, size: docs.length, empty: !docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) }; },
  });
  const collection = (name: string): Record<string, unknown> => ({
    ...query(name, Object.entries(store.data[name] || {})),
    doc: (id: string) => ({ name, id, get: async () => snap(id, store.data[name]?.[id]), collection: (sub: string) => collection(`${name}/${id}/${sub}`) }),
  });
  type Ref = { name: string; id: string };
  const tx = {
    get: async ({ name, id }: Ref) => snap(id, store.data[name]?.[id]),
    update: ({ name, id }: Ref, changes: Doc) => { for (const [key, v] of Object.entries(changes)) { if (v === 'DELETE') delete store.data[name][id][key]; else store.data[name][id][key] = v; } },
    delete: ({ name, id }: Ref) => { delete store.data[name][id]; },
  };
  return { initAdminDb: () => ({ collection, getAll: async (...refs: { get: () => unknown }[]) => Promise.all(refs.map((ref) => ref.get())), runTransaction: (work: (t: typeof tx) => unknown) => work(tx) }) };
});

const NOW = Date.parse('2026-12-23T09:00:00+09:00');
const DAY = 24 * 60 * 60 * 1000;
beforeEach(() => { store.data = {}; store.sent = []; vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });
const call = async (handler: unknown, req: Record<string, unknown>) => {
  const res = { statusCode: 0, body: '', writeHead(code: number) { this.statusCode = code; }, setHeader() { /* 쓰지 않음 */ }, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = JSON.stringify(body); return this; }, end(text = '') { this.body = text; } };
  await (handler as (req: unknown, res: unknown) => Promise<unknown>)({ headers: { host: 'x' }, url: '/api/x', ...req }, res);
  return { code: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

describe('운영센터', () => {
  const many = (count: number, doc: Doc) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`N${i}`, { ...doc, createdAt: NOW - i * 1000 }]));
  it('오래된 미해결 문의와 일찍 예약해 곧 떠나는 여행은 새 자료가 많아도 할 일에 남는다', async () => {
    store.data = {
      cs_tickets: { ...many(200, { status: 'resolved' }), OLD: { status: 'open', createdAt: NOW - 60 * DAY } },
      charter_inquiries: { ...many(200, { status: 'DONE' }), OLDQ: { status: 'NEW', createdAt: NOW - 60 * DAY } },
      pending_bookings: { ...many(200, { status: 'CONFIRMED' }), WAIT: { status: 'AWAITING_VERIFICATION', createdAt: NOW - 60 * DAY } },
      bookings: { ...many(200, { status: 'CONFIRMED', tourDate: '2027-06-01' }), EARLY: { status: 'CONFIRMED', productType: 'charter_day', tourDate: '2026-12-24', createdAt: NOW - 200 * DAY } },
    };
    const { default: handler } = await import('../../api/admin-ai-ops-center.js');
    const { body } = await call(handler, { method: 'GET', url: '/api/admin-ai-ops-center?limit=180' });
    expect(body.data.partialErrors).toEqual([]);
    const ids = body.data.workItems.map((item: { sourceRecordId: string }) => item.sourceRecordId);
    for (const id of ['OLD', 'OLDQ', 'WAIT', 'EARLY']) expect(ids.filter((x: string) => x === id)).toEqual([id]);
  });

  it('여행이 멀어도 환불이 안 끝났거나 기사가 옛 날짜로 아는 예약은 새 예약이 많아도 남고, 오늘 MOOD 도 센다', async () => {
    const far = { productType: 'charter_day', tourDate: '2027-02-10', createdAt: NOW - 200 * DAY, amountUSD: 100 };
    store.data = {
      mood_bookings: { ...many(200, { status: 'confirmed', date: '2027-06-01' }), MOOD: { status: 'confirmed', date: '2026-12-23', createdAt: NOW - 60 * DAY } },
      bookings: { ...many(200, { status: 'CONFIRMED', tourDate: '2027-06-01' }), FAILED: { ...far, status: 'REFUND_FAILED' }, OPEN: { ...far, status: 'CANCELED', refundStatus: 'PENDING', canceledAt: 1 }, HAND: { ...far, status: 'CANCELED', refundSource: 'manual-pending', canceledAt: 1 },
        MOVED: { ...far, status: 'CONFIRMED', driver: '가기사', dispatchStatus: 'accepted', dispatchedAt: '2026-12-20T00:00:00Z', acceptedAt: '2026-12-20T00:01:00Z', lastChangeRequest: { at: '2026-12-22T00:00:00.000Z', tourDate: '2027-02-10' }, modifications: [{ at: '2026-12-22T00:00:00.000Z', changes: { tourDate: { from: '2026-12-24', to: '2027-02-10' } } }] } },
    };
    const { default: handler } = await import('../../api/admin-ai-ops-center.js');
    const { body } = await call(handler, { method: 'GET', url: '/api/admin-ai-ops-center?limit=180' });
    const ids = body.data.workItems.map((item: { sourceRecordId: string }) => item.sourceRecordId);
    expect(['FAILED', 'OPEN', 'HAND', 'MOVED'].filter((id) => !ids.includes(id))).toEqual([]);
    expect(body.data.summary.todayReservations).toBe(1);
  });

  it('끝난 여행의 환불, 오래된 일부 환불 뒤의 실패, 상태 말이 낯선 문의도 빠지지 않는다', async () => {
    const old = { productType: 'charter_day', tourDate: '2026-11-01', createdAt: NOW - 200 * DAY, amountUSD: 100, captureID: 'C' };
    store.data = {
      cs_tickets: { ...many(200, { status: 'resolved' }), ODD: { status: 'waiting_customer', createdAt: NOW - 60 * DAY }, EMPTY: { createdAt: NOW - 60 * DAY } },
      pending_bookings: { ...many(200, { status: 'CONFIRMED' }), P: { status: 'REFUND_FAILED', refundStatus: 'FAILED', refundID: 'R', paypalTransactionId: 'ENDED', createdAt: NOW - 200 * DAY } },
      bookings: { ...many(200, { status: 'CONFIRMED', tourDate: '2027-06-01' }), ENDED: { ...old, status: 'CONFIRMED', createdAt: NOW },
        PART: { ...old, status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 20, refundEvents: { A: {} }, refundID: 'B', refundStatus: 'UNKNOWN' } },
    };
    const { default: handler } = await import('../../api/admin-ai-ops-center.js');
    const { body } = await call(handler, { method: 'GET', url: '/api/admin-ai-ops-center?limit=180' });
    const ids = body.data.workItems.map((item: { sourceRecordId: string }) => item.sourceRecordId);
    expect(['ODD', 'EMPTY', 'ENDED', 'PART'].filter((id) => !ids.includes(id))).toEqual([]);
  });

  it('오래된 입금 대기와 입금 목록에만 남은 취소는 끝난 환불이 많아도 남는다', async () => {
    store.data = {
      pending_bookings: { ...many(300, { status: 'REFUNDED', refundedUSDTotal: 100, priceUSD: 100 }), WAIT: { status: 'AWAITING_VERIFICATION', createdAt: NOW - 200 * DAY }, GONE: { status: 'CANCELED', canceledAt: 1, paypalTransactionId: 'FAR', createdAt: NOW - 200 * DAY } },
      bookings: { FAR: { status: 'CONFIRMED', captureID: 'C', productType: 'charter_day', tourDate: '2027-03-01', createdAt: NOW - 200 * DAY } },
    };
    const { default: handler } = await import('../../api/admin-ai-ops-center.js');
    const { body } = await call(handler, { method: 'GET', url: '/api/admin-ai-ops-center?limit=180' });
    const ids = body.data.workItems.map((item: { sourceRecordId: string }) => item.sourceRecordId);
    expect(['WAIT', 'FAR'].filter((id) => !ids.includes(id))).toEqual([]);
  });

  it('환불이 입금 목록에만 적힌 예약을 확정으로 지나가지 않는다', async () => {
    store.data = {
      pending_bookings: { P: { status: 'REFUNDED', refundStatus: 'PENDING', refundID: 'R', paypalTransactionId: 'B', createdAt: NOW } },
      bookings: { B: { status: 'CONFIRMED', captureID: 'C', tourDate: '2027-03-01', createdAt: NOW } },
    };
    const { default: handler } = await import('../../api/admin-ai-ops-center.js');
    const { body } = await call(handler, { method: 'GET' });
    expect(body.data.workItems).toHaveLength(1);
    expect(body.data.workItems[0]).toMatchObject({ sourceRecordId: 'B', priority: 'P0' });
  });
});

describe('배차 알림', () => {
  it('입금 목록에만 취소로 적힌 예약을 기사 미배정이라고 알리지 않는다', async () => {
    const trip = { status: 'CONFIRMED', captureID: 'C', productType: 'charter_day', tourDate: '2026-12-24', pickupTime: '09:00' };
    store.data = { bookings: { LIVE: trip, GONE: trip }, pending_bookings: { P: { status: 'CANCELED', canceledAt: 1, paypalTransactionId: 'GONE' } } };
    const { default: handler } = await import('../../api/_crons/dispatch-reminder.js');
    await call(handler, { method: 'GET' });
    expect(store.sent.join('\n')).toContain('LIVE');
    expect(store.sent.join('\n')).not.toContain('GONE');
  });

  it('다음 달로 미룬 뒤 취소한 예약은 기사가 나오는 옛 날짜가 가까우면 알린다', async () => {
    const moved = (from: string): Doc => ({ status: 'CANCELED', canceledAt: '2026-12-22T10:00:00Z', productType: 'charter_day', tourDate: '2027-01-24', driver: '가기사', dispatchStatus: 'accepted', dispatchedAt: '2026-12-20T00:00:00Z', acceptedAt: '2026-12-20T00:01:00Z',
      lastChangeRequest: { at: '2026-12-22T00:00:00.000Z', tourDate: '2027-01-24' }, modifications: [{ at: '2026-12-22T00:00:00.000Z', changes: { tourDate: { from, to: '2027-01-24' } } }] });
    store.data = { bookings: { SOON: moved('2026-12-24'), LATER: moved('2027-01-10') } };
    const { default: handler } = await import('../../api/_crons/dispatch-reminder.js');
    await call(handler, { method: 'GET' });
    const text = store.sent.join('\n');
    expect(text).toContain('SOON');
    expect(text).toContain('내일 출발');
    expect(text).toContain('취소를 기사에게 알렸는지 확인');
    expect(text).not.toContain('LATER');
  });
});

describe('막은 날 다시 열기', () => {
  const path = 'tour_availability/T/dates';
  const open = async (body: Doc = { tourId: 'T', date: '2026-12-30' }) => {
    const { default: handler } = await import('../../api/admin-tour-availability.js');
    return call(handler, { method: 'POST', body });
  };
  it('받은 자리 기록이 있으면 막은 표시만 지운다', async () => {
    store.data = { [path]: { '2026-12-30': { status: 'blackout', note: '휴업', slot_bookings: { am: 3 }, slot_confirmed: { am: { O: { count: 3 } } } } } };
    expect((await open()).code).toBe(200);
    expect(store.data[path]['2026-12-30']).toMatchObject({ status: 'available', slot_bookings: { am: 3 }, slot_confirmed: { am: { O: { count: 3 } } } });
    expect(store.data[path]['2026-12-30']).not.toHaveProperty('note');
  });
  it('자리 기록이 없으면 문서를 지우고, 이상한 날짜는 받지 않는다', async () => {
    store.data = { [path]: { '2026-12-30': { status: 'blackout' } } };
    expect((await open()).code).toBe(200);
    expect(store.data[path]).toEqual({});
    expect((await open({ tourId: '../x', date: '2026-12-30' })).code).toBe(400);
    expect((await open({ tourId: 'T', date: 'x' })).code).toBe(400);
  });
});
