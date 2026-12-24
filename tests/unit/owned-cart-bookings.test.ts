// 2026-12-16: 회원 cart 주문 자식 읽기 전용 조회 — 합성 자료만.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const state = vi.hoisted(() => ({ db: null as unknown, auth: null as unknown }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => state.auth }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: async () => {} }));
import handler from '../../api/my-bookings.js';
import { loadOwnedCartBookings, MAX_CART_CHILDREN, MAX_OWNED_CART_ORDERS } from '../../api/_shared/owned-cart-bookings.js';

const UID = 'uid-synthetic-owner';
const EMAIL = 'owner@example.test';

type Doc = Record<string, unknown>;
type CartLine = { lineId: unknown; productType: unknown; amountKRW?: number; amountUSD?: string; booking?: Doc };
type CartParent = { orderID?: unknown; ownerUid: string; status: string; captureID?: string; capturedAt?: string; lines: CartLine[] | string };
type Data = { cart_orders: Record<string, CartParent>; bookings: Record<string, Doc>; used_paypal_orders: Record<string, Doc> };
type Snap = { id: string; exists: boolean; data: () => Doc | undefined };
type Ref = { _c: string; _id: string; get: () => Promise<Snap> };
type Query = {
  where: (field: string, op: string, val: unknown) => Query;
  orderBy: (field: string, dir?: string) => Query;
  limit: (n: number) => Query;
  get: () => Promise<{ docs: Snap[] }>;
};
type Listed = { id: string };

const child = (orderID: string, lineId: string, productType: string, captureID: string): Doc => ({
  bookingRef: `${orderID}__${lineId}`, orderID: `${orderID}__${lineId}`, parentOrderID: orderID, lineId,
  captureID, status: 'CONFIRMED', paymentVerified: true, productType, amountUSD: '120.00', amountKRW: 165000,
  currency: 'USD', tourDate: '2030-01-05', paxCount: 2, pickupLocation: 'Synthetic Hotel', vehicleType: '',
  memo: 'synthetic secret memo', payerEmail: EMAIL,
});
const proof = (captureID: string): Doc => ({ captureID, flow: 'cart', finalized: true, finalOutcome: 'confirmed' });

function fixtures(): Data {
  return {
    cart_orders: {
      SYNCART1: {
        orderID: 'SYNCART1', ownerUid: UID, status: 'captured', captureID: 'SYNCAP1', capturedAt: '2026-12-10T00:00:00.000Z',
        lines: [
          { lineId: 'L0', productType: 'charter_seoul_city', amountKRW: 165000, amountUSD: '120.00', booking: { memo: 'synthetic secret memo' } },
          { lineId: 'L1', productType: 'charter_suwon', amountKRW: 165000, amountUSD: '120.00', booking: {} },
        ],
      },
    },
    bookings: {
      SYNSINGLE1: { orderID: 'SYNSINGLE1', userEmail: EMAIL, status: 'CONFIRMED', productType: 'charter_seoul_city', tourDate: '2030-02-01', amountKRW: 330000, amountUSD: '240.00', createdAt: '2026-12-01' },
      SYNCART1__L0: child('SYNCART1', 'L0', 'charter_seoul_city', 'SYNCAP1'),
      SYNCART1__L1: child('SYNCART1', 'L1', 'charter_suwon', 'SYNCAP1'),
    },
    used_paypal_orders: { SYNCART1: proof('SYNCAP1') },
  };
}

// 기본 capturedAt 은 나중에 더한 주문일수록 오래된 값 — 더한 순서 = capturedAt 내림차순 순서.
let addSeq = 0;

/** 합성 cart 주문 하나(부모·자식·최종 증거)를 더한다. */
function addOrder(f: Data, orderID: string, lineCount: number, extra: Partial<CartParent> = {}) {
  const captureID = `${orderID}-CAP`;
  const capturedAt = new Date(Date.UTC(2026, 11, 1) - (addSeq++) * 60000).toISOString();
  const lines: CartLine[] = Array.from({ length: lineCount }, (_, i) => ({ lineId: `L${i}`, productType: 'charter_suwon' }));
  f.cart_orders[orderID] = { orderID, ownerUid: UID, status: 'captured', captureID, capturedAt, lines, ...extra };
  for (const l of lines) f.bookings[`${orderID}__${l.lineId}`] = child(orderID, String(l.lineId), 'charter_suwon', captureID);
  f.used_paypal_orders[orderID] = proof(captureID);
}

function fakeDb(data: Data, opts: { failWhere?: boolean; failGetAll?: boolean; ignoreWhere?: boolean } = {}) {
  const calls = { queries: [] as string[], orders: [] as string[], limits: [] as number[], getAll: 0, refs: [] as string[] };
  const table = (name: string): Record<string, Doc> => (data as unknown as Record<string, Record<string, Doc>>)[name] || {};
  const snap = (id: string, d: Doc | undefined): Snap => ({ id, exists: !!d, data: () => d });
  const db = {
    collection(name: string) {
      const rows = table(name);
      return {
        doc: (id: string): Ref => ({ _c: name, _id: id, get: async () => snap(id, rows[id]) }),
        where(field: string, op: string, val: unknown): Query {
          // Firestore 처럼: 같음 필터 전부 적용 → orderBy 필드 없는 doc 제외·정렬 → limit.
          const filters: Array<[string, unknown]> = [];
          let order: { field: string; desc: boolean } | null = null;
          let lim = Infinity;
          const q: Query = {
            where(f: string, o: string, v: unknown) {
              calls.queries.push(`${name}.${f}`);
              if (opts.failWhere && name === 'cart_orders') throw new Error('synthetic lookup failure');
              if (o !== '==' && o !== 'in') throw new Error(`unsupported op ${o}`);
              filters.push([f, v]);
              return q;
            },
            orderBy(f: string, dir = 'asc') { calls.orders.push(`${name}.${f}.${dir}`); order = { field: f, desc: dir === 'desc' }; return q; },
            limit: (n: number) => { calls.limits.push(n); lim = n; return q; },
            get: async () => {
              let rowsOut = Object.entries(rows).filter(([, d]) => opts.ignoreWhere || filters.every(([f, v]) => (Array.isArray(v) ? v.includes(d[f]) : d[f] === v)));
              const o = order as { field: string; desc: boolean } | null;
              if (o) {
                rowsOut = rowsOut.filter(([, d]) => d[o.field] !== undefined)
                  .sort(([, a], [, b]) => {
                    const x = String(a[o.field]), y = String(b[o.field]);
                    const c = x < y ? -1 : x > y ? 1 : 0;
                    return o.desc ? -c : c;
                  });
              }
              return { docs: rowsOut.slice(0, lim).map(([id, d]) => snap(id, d)) };
            },
          };
          return q.where(field, op, val);
        },
      };
    },
    async getAll(...refs: Ref[]) {
      calls.getAll++;
      calls.refs.push(...refs.map(r => `${r._c}/${r._id}`));
      if (opts.failGetAll) throw new Error('synthetic getAll failure');
      return refs.map(r => snap(r._id, table(r._c)[r._id]));
    },
  };
  return { db, calls };
}

type Req = Parameters<typeof handler>[0];
type Res = Parameters<typeof handler>[1];

async function call() {
  const out = { status: 0, body: '' };
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'site.test' } } as unknown as Req,
    { writeHead(s: number) { out.status = s; }, end(b: string) { out.body = b || ''; } } as unknown as Res);
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}

beforeEach(() => { state.auth = { ok: true, uid: UID, email: EMAIL, emailVerified: true }; });

describe('my-bookings cart read-only retrieval', () => {
  it('shows ordinary single booking plus both verified cart lines, view-only and minimal', async () => {
    const { db, calls } = fakeDb(fixtures());
    state.db = db;
    const r = await call();
    expect(r.status).toBe(200);
    const list = r.json.data.bookings;
    expect(list.map((b: Listed) => b.id)).toEqual(['SYNSINGLE1', 'SYNCART1__L0', 'SYNCART1__L1']);
    expect(list[0].cartReadOnly).toBeUndefined();
    for (const b of list.slice(1)) {
      expect(b).toMatchObject({ cartReadOnly: true, canRefund: false, canModify: false, refundPercent: 0, hoursUntilTour: null, planId: null, status: 'CONFIRMED' });
    }
    expect(calls.queries).toContain('cart_orders.ownerUid');
    expect(calls.queries).toContain('cart_orders.status');
    expect(calls.orders).toEqual(['bookings.createdAt.desc', 'cart_orders.capturedAt.desc']);
    expect(calls.limits).toContain(MAX_OWNED_CART_ORDERS);
    // 최종 증거 한 번 + 자식 한 번 + 단건 예약의 좌석 기록 한 번(cart 자식은 묻지 않는다).
    expect(calls.getAll).toBe(3);
    expect(calls.refs.filter(r => r.startsWith('paypal_order_snapshots/'))).toHaveLength(1);
    for (const leak of ['synthetic secret memo', UID, 'SYNCAP1', 'parentOrderID', 'ownerUid', 'captureID', 'lineId', '"lines"', EMAIL, 'payerEmail', 'paymentVerified', 'finalOutcome']) {
      expect(r.body).not.toContain(leak);
    }
  });

  it('failed auth returns the auth error and reads nothing', async () => {
    const { db, calls } = fakeDb(fixtures());
    state.db = db;
    state.auth = { ok: false, status: 401, error: 'Authentication required' };
    const r = await call();
    expect(r.status).toBe(401);
    expect(calls.queries).toEqual([]);
  });

  it('no uid: no cart lookup, and cart children reached by email are not shown independently', async () => {
    const { db, calls } = fakeDb(fixtures());
    state.db = db;
    state.auth = { ok: true, uid: '', email: EMAIL, emailVerified: true };
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.json.data.bookings.map((b: Listed) => b.id)).toEqual(['SYNSINGLE1']);
    expect(calls.queries).not.toContain('cart_orders.ownerUid');
  });

  it('different owner sees nothing from the cart', async () => {
    const { db } = fakeDb(fixtures());
    state.db = db;
    state.auth = { ok: true, uid: 'uid-synthetic-other', email: EMAIL, emailVerified: true };
    const r = await call();
    expect(r.json.data.bookings.map((b: Listed) => b.id)).toEqual(['SYNSINGLE1']);
    // 쿼리가 거르지 못해도 부모 ownerUid 를 다시 본다.
    const loose = fakeDb(fixtures(), { ignoreWhere: true });
    expect(await loadOwnedCartBookings(loose.db, 'uid-synthetic-other')).toEqual([]);
    expect(await loadOwnedCartBookings(loose.db, '')).toEqual([]);
    expect(loose.calls.getAll).toBe(0);
  });

  it('lookup errors fail closed for cart lines without breaking normal bookings', async () => {
    for (const opt of [{ failWhere: true }, { failGetAll: true }]) {
      state.db = fakeDb(fixtures(), opt).db;
      const r = await call();
      expect(r.status).toBe(200);
      expect(r.json.data.bookings.map((b: Listed) => b.id)).toEqual(['SYNSINGLE1']);
    }
  });

  it('captured parent and CONFIRMED children without final proof are not shown', async () => {
    const f = fixtures();
    delete f.used_paypal_orders.SYNCART1;
    state.db = fakeDb(f).db;
    const r = await call();
    expect(r.json.data.bookings.map((b: Listed) => b.id)).toEqual(['SYNSINGLE1']);
  });
});

describe('loadOwnedCartBookings predicates', () => {
  const ids = async (mutate: (f: Data) => void) => {
    const f = fixtures();
    mutate(f);
    return (await loadOwnedCartBookings(fakeDb(f).db, UID)).map((c: Listed) => c.id);
  };
  const linesOf = (p: CartParent) => p.lines as CartLine[];

  it('parent predicates reject the whole order', async () => {
    const parentMutations: Array<(p: CartParent) => void> = [
      p => { p.status = 'created'; },
      p => { p.captureID = ''; },
      p => { delete p.captureID; },
      p => { p.orderID = 'SYNCART2'; },
      p => { p.lines = []; },
      p => { p.lines = 'L0'; },
      p => { linesOf(p)[1].lineId = '../SYNSINGLE1'; },
      p => { linesOf(p)[1].lineId = 'L0'; },
      p => { linesOf(p)[0].productType = ''; },
      // id 는 진짜 빈칸 없는 문자열이어야 한다.
      p => { linesOf(p)[1].lineId = ['L1']; },
      p => { linesOf(p)[1].lineId = 1; },
      p => { linesOf(p)[1].lineId = ''; },
      p => { p.orderID = ['SYNCART1']; },
    ];
    for (const m of parentMutations) {
      expect(await ids(f => m(f.cart_orders.SYNCART1))).toEqual([]);
    }
  });

  it('missing, pending, stopped, mismatched or quarantined final proof rejects the whole order', async () => {
    const proofMutations: Array<(d: Doc, f: Data) => void> = [
      (_d, f) => { delete f.used_paypal_orders.SYNCART1; },
      d => { d.captureID = 'SYNCAPX'; },
      d => { delete d.captureID; },
      d => { d.flow = 'single'; },
      d => { delete d.flow; },
      d => { d.finalized = false; },
      d => { d.finalized = 'true'; },
      d => { delete d.finalized; },
      d => { d.finalOutcome = 'pending'; },
      d => { d.finalOutcome = 'stopped'; },
      d => { d.finalOutcome = 'mismatch'; },
      d => { delete d.finalOutcome; },
      d => { d.reviewQuarantined = true; },
      d => { d.reviewQuarantined = '2026-12-16T00:00:00Z'; },
    ];
    for (const m of proofMutations) {
      expect(await ids(f => m(f.used_paypal_orders.SYNCART1, f))).toEqual([]);
    }
  });

  it('child predicates drop only the mismatched line', async () => {
    const childMutations: Array<(c: Doc) => void> = [
      c => { c.captureID = 'SYNCAPX'; },
      c => { c.parentOrderID = 'SYNCART9'; },
      c => { c.lineId = 'L0'; },
      c => { c.orderID = 'SYNCART1__L9'; },
      c => { c.productType = 'charter_seoul_city'; },
      c => { c.status = 'CANCELED'; },
      c => { delete c.paymentVerified; },
      c => { c.paymentVerified = false; },
      c => { c.paymentVerified = 'true'; },
      c => { c.lineId = ['L1']; },
    ];
    for (const m of childMutations) {
      expect(await ids(f => m(f.bookings.SYNCART1__L1))).toEqual(['SYNCART1__L0']);
    }
    expect(await ids(f => { delete f.bookings.SYNCART1__L1; })).toEqual(['SYNCART1__L0']);
  });

  it('positive: owner with two captured lines returns exactly the expected children', async () => {
    expect(await ids(() => {})).toEqual(['SYNCART1__L0', 'SYNCART1__L1']);
  });

  it('reads final proof only for eligible parents, in one batch', async () => {
    const f = fixtures();
    addOrder(f, 'SYNCART3', 1, { status: 'created' });
    const { db, calls } = fakeDb(f);
    expect((await loadOwnedCartBookings(db, UID)).map((c: Listed) => c.id)).toEqual(['SYNCART1__L0', 'SYNCART1__L1']);
    expect(calls.getAll).toBe(2);
    expect(calls.refs.filter(r => r.startsWith('used_paypal_orders/'))).toEqual(['used_paypal_orders/SYNCART1']);
    expect(calls.refs).not.toContain('bookings/SYNCART3__L0');
  });

  it('total line cap skips a whole parent instead of slicing it', async () => {
    const f = fixtures();
    delete f.cart_orders.SYNCART1;
    for (let i = 0; i < 6; i++) addOrder(f, `SYNCAP${i}`, 19);
    addOrder(f, 'SYNSMALL', 5);
    const { db, calls } = fakeDb(f);
    const got = (await loadOwnedCartBookings(db, UID)).map((c: Listed) => c.id);
    // 19×5 = 95, 6번째(19줄)는 넘쳐 통째로 빠지고, 5줄 주문은 들어간다.
    expect(got.length).toBe(MAX_CART_CHILDREN);
    expect(got.some((id: string) => id.startsWith('SYNCAP5__'))).toBe(false);
    expect(got.filter((id: string) => id.startsWith('SYNSMALL__')).length).toBe(5);
    expect(calls.refs).not.toContain('used_paypal_orders/SYNCAP5');
    expect(calls.refs.length).toBeLessThanOrEqual(MAX_OWNED_CART_ORDERS + MAX_CART_CHILDREN);
  });

  it('20 abandoned owner carts ahead of a confirmed parent do not hide it', async () => {
    const f = fixtures();
    const paid = f.cart_orders.SYNCART1;
    f.cart_orders = {};
    // 버려진 주문은 captured 가 아니고 capturedAt 도 없다.
    for (let i = 0; i < MAX_OWNED_CART_ORDERS; i++) {
      addOrder(f, `SYNABANDON${i}`, 1, { status: 'created' });
      delete f.cart_orders[`SYNABANDON${i}`].capturedAt;
    }
    f.cart_orders.SYNCART1 = paid;
    const { db, calls } = fakeDb(f);
    expect((await loadOwnedCartBookings(db, UID)).map((c: Listed) => c.id)).toEqual(['SYNCART1__L0', 'SYNCART1__L1']);
    expect(calls.refs.filter(r => r.startsWith('used_paypal_orders/'))).toEqual(['used_paypal_orders/SYNCART1']);
  });

  it('more than 20 confirmed parents: newest 20 by capturedAt, most recent first', async () => {
    const f = fixtures();
    delete f.cart_orders.SYNCART1;
    const total = MAX_OWNED_CART_ORDERS + 5;
    const name = (i: number) => `SYNMANY${String(i).padStart(2, '0')}`;
    // 오래된 것부터 더해 doc 순서와 capturedAt 순서를 뒤집는다.
    for (let i = 0; i < total; i++) addOrder(f, name(i), 1, { capturedAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() });
    const { db, calls } = fakeDb(f);
    const got = (await loadOwnedCartBookings(db, UID)).map((c: Listed) => c.id);
    const want = Array.from({ length: MAX_OWNED_CART_ORDERS }, (_, k) => `${name(total - 1 - k)}__L0`);
    expect(got).toEqual(want);
    expect(calls.refs).not.toContain(`used_paypal_orders/${name(0)}`);
  });
});

// 2026-12-18: without this composite index the query throws in production and my-bookings drops every cart line silently.
describe('cart_orders owner index', () => {
  it('firestore.indexes.json declares the index the owner query needs', () => {
    const src = readFileSync(resolve(process.cwd(), 'api/_shared/owned-cart-bookings.js'), 'utf8');
    expect(src).toMatch(/collection\('cart_orders'\)\s*\.where\('ownerUid', '==', uid\)\s*\.where\('status', '==', 'captured'\)\s*\.orderBy\('capturedAt', 'desc'\)/);
    const { indexes } = JSON.parse(readFileSync(resolve(process.cwd(), 'firestore.indexes.json'), 'utf8'));
    expect(indexes).toContainEqual({
      collectionGroup: 'cart_orders',
      queryScope: 'COLLECTION',
      fields: [
        { fieldPath: 'ownerUid', order: 'ASCENDING' },
        { fieldPath: 'status', order: 'ASCENDING' },
        { fieldPath: 'capturedAt', order: 'DESCENDING' },
      ],
    });
  });
});
