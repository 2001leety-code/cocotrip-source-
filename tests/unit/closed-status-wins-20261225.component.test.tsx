// @vitest-environment jsdom
/**
 * 관리 화면 네 곳: 운행종료로 바꾼 뒤 환불·취소한 예약은 매출과 운행에서 빠진다 (2026-12-25). 손님 값은 모두 지어낸 것이다.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
type Row = Record<string, unknown> & { id: string };
const h = vi.hoisted(() => ({ rows: [] as unknown[], costs: [] as unknown[], exportXlsx: vi.fn(), user: { getIdToken: async () => 'synthetic-token' } }));
const snap = (rows: Row[]) => {
  const docs = rows.map(({ id, ...data }) => ({ id, data: () => data }));
  return { docs, empty: !docs.length, metadata: { fromCache: false }, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
};
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ krwPerUsd: 1000 }) })));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/components/admin/accountingExport', () => ({ exportAccountingXlsx: h.exportXlsx }));
vi.mock('firebase/firestore', () => {
  const read = (q: { name: string; field?: string }) => snap(q.name === 'drivers' ? [{ id: '1', name: '가기사' }] : q.name === 'bookings' && q.field !== 'createdAt' ? h.rows as Row[] : q.name === 'booking_costs' ? h.costs as Row[] : []);
  return {
    collection: (_db: unknown, name: string) => ({ name }), where: (field: string) => ({ field }),
    query: (c: object, w: object) => ({ ...c, ...w }), doc: vi.fn(), runTransaction: vi.fn(), serverTimestamp: vi.fn(),
    addDoc: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(), orderBy: vi.fn(),
    getDocs: async (q: { name: string }) => read(q),
    onSnapshot: (q: { name: string }, _options: unknown, ok: (s: unknown) => void) => { ok(read(q)); return () => undefined; },
  };
});
const { default: AdminAnalytics } = await import('@/pages/AdminAnalytics');
const { default: AdminCalendar } = await import('@/pages/AdminCalendar');
const { default: ProfitSettlement } = await import('@/components/admin/ProfitSettlement');
const { default: DispatchTimeline } = await import('@/components/admin/DispatchTimeline');

const DAY = '2027-02-10';
const row = (id: string, amountUSD: number, more: Record<string, unknown>): Row => ({
  id, tourDate: DAY, pickupTime: '10:00', bookerName: `손님-${id}`, productType: 'charter_dmz', paxCount: 2, driver: '가기사', amountUSD, status: 'CONFIRMED', ...more,
});
const LIVE = [row('plain', 100, {}), row('done', 20, { adminStatus: 'completed' }), row('part', 3, { status: 'PARTIALLY_REFUNDED', adminStatus: 'completed' })];
const CLOSED = [
  row('refunded', 5000, { status: 'REFUNDED', adminStatus: 'completed' }), row('canceled', 6000, { status: 'CANCELED', adminStatus: 'completed' }),
  row('calendar', 7000, { adminStatus: 'cancelled' }),
];
const show = (page: React.ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>);

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${DAY}T03:00:00Z`) }); h.rows = [...LIVE, ...CLOSED]; h.costs = []; h.exportXlsx.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('운행종료로 바꾼 뒤 환불·취소한 예약', () => {
  it('통계: 이번 달 매출과 건수에서 빠진다', async () => {
    show(<AdminAnalytics />);
    expect(await screen.findByText('3건', { selector: 'p' })).toBeInTheDocument();
    expect(await screen.findByText('₩123,000')).toBeInTheDocument();
  });

  it('손익 정산: 줄과 합계에서 빠지고, 일부 환불은 지금처럼 남는다', async () => {
    show(<ProfitSettlement />);
    for (const name of ['손님-plain', '손님-done', '손님-part']) expect(await screen.findByText(name)).toBeInTheDocument();
    for (const name of ['손님-refunded', '손님-canceled', '손님-calendar']) expect(screen.queryByText(name)).toBeNull();
    expect(await screen.findAllByText('123,000원')).toHaveLength(2); // 총 매출과, 비용이 없는 순이익
  });

  it('손익 정산: 환불·취소 전에 적은 기사비는 화면과 회계 엑셀에 비용으로 남고, 매출은 0원이다', async () => {
    const { computeAccountingData } = await vi.importActual<typeof import('@/components/admin/accountingExport')>('@/components/admin/accountingExport');
    // 거래일 원화가 저장된 예약도 매출이 되살아나지 않는다
    h.rows = [...LIVE, { ...CLOSED[0], amountKRW: 5_000_000, capturedExchangeRate: 1000 }, ...CLOSED.slice(1)];
    h.costs = [{ id: 'plain', driverFee: 10_000 }, { id: 'refunded', driverFee: 8_000, tollCost: 500, overtimeKRW: 30_000 }, { id: 'canceled', driverFee: 0 }];
    show(<ProfitSettlement />);
    const line = (await screen.findByText('손님-refunded')).closest('tr')!;
    expect(within(line).getByText('$0')).toBeInTheDocument();
    expect(within(line).getByText('취소·환불: 매출 0원, 적어 둔 비용만')).toBeInTheDocument();
    for (const name of ['손님-canceled', '손님-calendar']) expect(screen.queryByText(name)).toBeNull(); // 적은 금액이 없으면 지어내지 않는다
    const card = (label: string) => screen.getByText(label, { selector: 'p' }).parentElement!;
    await waitFor(() => expect(card('총 매출')).toHaveTextContent('123,000원')); // 환율을 받은 뒤
    expect(card('총 비용')).toHaveTextContent('18,500원');
    expect(card('순이익')).toHaveTextContent('104,500원');

    fireEvent.click(screen.getByRole('button', { name: '회계 엑셀' }));
    await waitFor(() => expect(h.exportXlsx).toHaveBeenCalledTimes(1));
    const [bookings, costs, { period, fallbackRate }] = h.exportXlsx.mock.calls[0];
    const { summary, sales } = computeAccountingData(bookings, costs, fallbackRate, period);
    expect(summary).toMatchObject({ count: 3, totalRevenueKRW: 123_000, totalCostKRW: 18_500, netProfitKRW: 104_500 });
    expect(sales.find((row) => row.orderId === 'refunded')).toMatchObject({ amountUSD: 0, revenueKRW: 0, overtimeKRW: 0, status: 'REFUNDED' });
  });

  it('손익 정산: 환불된 예약뿐인 달은 비용까지 읽은 뒤에야 예약 없음이라고 한다', async () => {
    h.rows = [CLOSED[0]];
    show(<ProfitSettlement />);
    expect(screen.queryByText(/예약 없음/)).toBeNull();
    expect(await screen.findByText(/예약 없음/)).toBeInTheDocument();
  });

  it('배차 시간표: 막대가 없다', async () => {
    show(<DispatchTimeline />);
    expect(await screen.findAllByRole('button', { pressed: false })).toHaveLength(LIVE.length);
  });

  it('캘린더: 취소로 보이고, 표시만 되살리는 버튼이 없다. 캘린더에서만 취소한 예약은 지금처럼 되살릴 수 있다', () => {
    const at = `/admin/calendar?date=${DAY}`;
    h.rows = [CLOSED[0]];
    show(<AdminCalendar />, at);
    // 색 설명에 하나씩 있고, 예약에 하나 더 붙는다
    expect([screen.getAllByText('취소').length, screen.getAllByText('운행종료').length]).toEqual([2, 1]);
    expect(screen.queryByRole('button', { name: /로 바꾸기$|되돌리기$/ })).toBeNull();
    cleanup();
    h.rows = [CLOSED[2]];
    show(<AdminCalendar />, at);
    expect(screen.getByRole('button', { name: '대기로 바꾸기' })).toBeInTheDocument();
    cleanup();
    h.rows = [LIVE[1]];
    show(<AdminCalendar />, at);
    expect([screen.getAllByText('취소').length, screen.getAllByText('운행종료').length]).toEqual([1, 2]);
    expect(screen.getByRole('button', { name: '확정으로 되돌리기' })).toBeInTheDocument();
  });
});
