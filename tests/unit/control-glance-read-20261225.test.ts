/** 첫 화면 자료 읽기: 오래전에 예약한 오늘 손님이 빠지지 않고, 물은 기록을 못 읽으면 모른다고 한다. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const deps = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => deps.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
import handler from '../../api/admin-ai-ops-center.js';

const NOW = Date.parse('2026-12-25T09:00:00+09:00');
type Row = Record<string, unknown>;
let rows: Record<string, Record<string, Row>>;
let broken: string[];
let unreadable: string[] = [];

/** 두 읽기를 나눠 본다: 최근에 만든 순서(상한 있음)와 여행일 범위. */
function fakeDb() {
  return { collection: (name: string) => {
    const make = (filters: [string, string, unknown][], order: string, max: number) => ({
      where: (field: string, op: string, value: unknown) => make([...filters, [field, op, value]], order, max),
      orderBy: (field: string) => make(filters, field, max),
      limit: (n: number) => make(filters, order, n),
      select: () => make(filters, order, max),
      doc: (id: string) => ({ get: async () => { if (unreadable.includes(id)) throw new Error('unavailable'); return { exists: Boolean(rows[name]?.[id]), data: () => rows[name]?.[id] }; } }),
      get: async () => {
        if (broken.includes(name)) throw new Error('unavailable');
        const pass = (row: Row) => filters.every(([field, op, value]) => {
          const mine = row[field] as string | number;
          if (op === 'in') return (value as unknown[]).includes(mine);
          if (op === '==') return (mine ?? null) === value;
          const limit = value instanceof Date ? value.getTime() : value as string;
          return mine !== undefined && (op === '>=' ? mine >= limit : mine <= limit);
        });
        const list = Object.entries(rows[name] || {}).filter(([, row]) => pass(row));
        if (order) list.sort(([, a], [, b]) => Number(b[order]) - Number(a[order]));
        return { docs: list.slice(0, max).map(([id, row]) => ({ id, data: () => row })) };
      },
    });
    return make([], '', Infinity);
  } };
}
async function glance() {
  const out = { body: '' };
  await handler({ method: 'GET', url: '/api/admin-ai-ops-center?view=glance&limit=3', headers: { host: 'localhost' } } as never, { writeHead: vi.fn(), end: (text: string) => { out.body = text; } } as never);
  return JSON.parse(out.body).data;
}
const DAY = 86_400_000;
const trip = (over: Row): Row => ({ status: 'CONFIRMED', productType: 'charter_dmz', paymentVerified: true, amountUSD: 100, tourTime: '09:00', createdAt: NOW - DAY, tourDate: '2027-03-01', ...over });

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  broken = [];
  unreadable = [];
  rows = {
    drivers: { 11: { name: '김기사' }, 22: { name: '박기사' } },
    bookings: {
      new1: trip({}), new2: trip({}), new3: trip({}),
      // 석 달 전에 예약했다. 최근 3건에는 없다.
      oldToday: trip({ createdAt: NOW - 90 * DAY, tourDate: '2026-12-25', tourTime: '14:00', dispatchStatus: 'accepted', driver: '김기사', driverChatId: 11, dispatchedTo: { chatId: 11, name: '김기사' }, dispatchedAt: NOW - DAY, acceptedAt: NOW - DAY / 2 }),
      needsDriver: trip({ createdAt: NOW - 80 * DAY, tourDate: '2026-12-25', tourTime: '16:00' }),
    },
    mood_bookings: { m1: { status: 'CONFIRMED', date: '2026-12-25', startTime: '10:00', serviceType: 'vehicle', createdAt: NOW - 100 * DAY } },
    dispatch_messages: { needsDriver_22: { orderID: 'needsDriver', driverChatId: 22, status: 'rejected', sentAt: NOW - 3_600_000 } },
  };
  deps.db = fakeDb();
});

describe('첫 화면이 읽는 자료', () => {
  it('오래전에 예약한 오늘 손님도 세고, 그 일을 맡은 기사님은 비어 있다고 하지 않는다', async () => {
    const data = await glance();
    expect(data.unread).toEqual([]);
    expect(data.counts.today).toBe(3);
    expect(data.trips.map((row: Row) => row.time)).toEqual(['10:00', '14:00', '16:00']);
    const [item] = data.decide.filter((row: Row) => row.kind === 'driver');
    expect(item.recordId).toBe('needsDriver');
    expect(item.drivers).toEqual([
      { id: '11', name: '김기사', vehicle: '', busy: true, asked: '' },
      { id: '22', name: '박기사', vehicle: '', busy: false, asked: 'rejected' },
    ].sort((a, b) => Number(a.busy) - Number(b.busy)));
  });

  it('물은 기록을 못 읽으면 명단을 비어 있다고 내보내지 않는다', async () => {
    broken = ['dispatch_messages'];
    const data = await glance();
    expect(data.unread).toEqual(['dispatch_messages']);
    expect(data.decide[0].drivers).toBeNull();
  });

  // 진짜 자료의 모양 그대로: 뒤처리 줄에는 시험이라는 표시도 만든 날도 없고, 6월에 만든 예약에만 있다.
  it('뒤처리에 표시가 없어도 예약이 시험이면 못 끝낸 일로 세지 않는다', async () => {
    rows.pending_processor_retries = { june: { status: 'manual-intervention', updatedAt: NOW - 190 * DAY } };
    rows.bookings.june = trip({ status: 'COMPLETED', createdAt: Date.parse('2026-06-10T12:00:00+09:00'), tourDate: '2026-06-15' });
    let data = await glance();
    expect(data.troubles).toEqual([]);
    expect(data.notices.map((line: Row) => line.label)).toContain('시험 예약에서 멈춘 뒤처리 1건은 빼고 세었어요');

    rows.bookings.june.createdAt = Date.parse('2026-11-10T12:00:00+09:00');
    data = await glance();
    expect(data.troubles).toHaveLength(1);

    delete rows.bookings.june;
    expect((await glance()).troubles).toHaveLength(1);
  });

  const june = (over: Row = {}) => trip({ status: 'COMPLETED', createdAt: Date.parse('2026-06-10T12:00:00+09:00'), tourDate: '2026-06-15', ...over });
  const stuckRow = (over: Row = {}): Row => ({ status: 'manual-intervention', updatedAt: NOW - 190 * DAY, ...over });

  it('뒤처리 목록이 상한에서 잘렸으면 시험만 보여도 알린다', async () => {
    rows.pending_processor_retries = { j1: stuckRow(), j2: stuckRow(), j3: stuckRow() }; // 상한 3건
    Object.assign(rows.bookings, { j1: june(), j2: june(), j3: june() });
    expect((await glance()).troubles).toHaveLength(1);
    delete rows.pending_processor_retries.j3;
    expect((await glance()).troubles).toEqual([]);
  });

  it('시험을 빼도 다시 해 보는 중인 진짜 예약은 남고, 손님 정보는 나가지 않는다', async () => {
    rows.pending_processor_retries = { j1: stuckRow(), real: { status: 'pending', attempts: 2, updatedAt: NOW } };
    rows.bookings.j1 = june({ customerName: 'SECRET NAME', customerEmail: 'secret@example.com' });
    const data = await glance();
    expect(data.troubles).toEqual([]);
    expect(data.retrying).toMatchObject([{ count: 1, tried: 2 }]);
    expect(JSON.stringify(data)).not.toMatch(/secret/i);
  });

  it('장바구니 예약은 안에 줄 없는 주문번호가 적혀 있어도 시험으로 가린다', async () => {
    rows.pending_processor_retries = { PAY1__L0: stuckRow({ payload: { orderID: 'PAY1' } }) };
    rows.bookings.PAY1__L0 = june();
    expect((await glance()).troubles).toEqual([]);
  });

  it('주문번호가 다르거나 메일 줄이면 같은 이름의 시험 예약으로 가리지 않는다', async () => {
    rows.bookings.j1 = june();
    rows.pending_processor_retries = { j1: stuckRow({ payload: { orderID: 'other' } }) };
    expect((await glance()).troubles).toHaveLength(1);
    rows.pending_processor_retries = { j1: stuckRow() };
    rows.pending_email_retries = { j1: stuckRow() };
    expect((await glance()).troubles.map((line: Row) => line.label)).toEqual(['손님 메일']);
  });

  it('예약을 못 읽으면 알린다', async () => {
    rows.pending_processor_retries = { j1: stuckRow() };
    rows.bookings.j1 = june();
    unreadable = ['j1'];
    expect((await glance()).troubles).toHaveLength(1);
  });
});
