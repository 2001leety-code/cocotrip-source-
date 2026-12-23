// 막아 둔 날을 다시 열 때 이미 받은 자리를 지우지 않는다.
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
beforeEach(() => { store.data = {}; store.sent = []; vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });
const call = async (handler: unknown, req: Record<string, unknown>) => {
  const res = { statusCode: 0, body: '', writeHead(code: number) { this.statusCode = code; }, setHeader() { /* 쓰지 않음 */ }, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = JSON.stringify(body); return this; }, end(text = '') { this.body = text; } };
  await (handler as (req: unknown, res: unknown) => Promise<unknown>)({ headers: { host: 'x' }, url: '/api/x', ...req }, res);
  return { code: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

describe('막은 날 다시 열기', () => {
  const path = 'tour_availability/T/dates';
  const open = async (body: Doc = { tourId: 'T', date: '2026-12-30', from: 'blackout' }) => {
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
    expect((await open({ tourId: '../x', date: '2026-12-30', from: 'blackout' })).code).toBe(400);
    expect((await open({ tourId: 'T', date: 'x', from: 'blackout' })).code).toBe(400);
    expect((await open({ tourId: 'T', date: '2026-12-30' })).code).toBe(400);
  });
  it('예전에 열어 둔 화면은 그 사이 새로 막은 날을 풀지 못한다', async () => {
    const at = (ms: number) => ({ toMillis: () => ms });
    store.data = { [path]: { '2026-12-30': { status: 'fully_booked', updatedAt: at(2) } } };
    expect(await open({ tourId: 'T', date: '2026-12-30', from: 'blackout', seenAt: '2' })).toMatchObject({ code: 409, body: { code: 'CHANGED' } });
    store.data[path]['2026-12-30'] = { status: 'blackout', updatedAt: at(2) };
    expect((await open({ tourId: 'T', date: '2026-12-30', from: 'blackout', seenAt: '1' })).code).toBe(409);
    expect((await open({ tourId: 'T', date: '2026-12-30', from: 'blackout' })).code).toBe(409);
    expect(store.data[path]['2026-12-30']).toMatchObject({ status: 'blackout' });
    expect((await open({ tourId: 'T', date: '2026-12-30', from: 'blackout', seenAt: '2' })).code).toBe(200);
    expect(store.data[path]).toEqual({});
  });
});
