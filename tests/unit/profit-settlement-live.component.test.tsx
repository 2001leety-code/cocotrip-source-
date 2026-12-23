// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

void React;

type Row = [string, Record<string, unknown>];
const state = vi.hoisted(() => ({ bookings: [] as Row[], costs: [] as Row[], cached: false, costsCached: false, costsFail: false, wait: null as Promise<void> | null, saved: [] as unknown[], send: () => undefined as void }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const snap = (rows: Row[], fromCache: boolean) => {
    const docs = rows.map(([id, data]) => ({ id, data: () => data }));
    return { docs, empty: !docs.length, metadata: { fromCache }, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
  };
  return {
    collection: (_db: unknown, name: string) => name, query: (name: string) => name, where: () => null, doc: () => null, setDoc: async (_ref: unknown, data: unknown) => { state.saved.push(data); }, serverTimestamp: () => 'NOW',
    getDocs: async () => { if (state.wait) await state.wait; if (state.costsFail) throw new Error('unavailable'); return snap(state.costs, state.costsCached); },
    onSnapshot: (name: string, _o: unknown, ok: (s: unknown) => void) => { if (name === 'pending_bookings') { ok(snap([], false)); return () => undefined; } state.send = () => ok(snap(state.bookings, state.cached)); state.send(); return () => undefined; },
  };
});
const { default: ProfitSettlement } = await import('@/components/admin/ProfitSettlement');

const booking = (id: string, extra: Record<string, unknown> = {}): Row => [id, { tourDate: '2026-12-23', productType: '가짜 투어', amountUSD: 100, amountKRW: 150000, status: 'CONFIRMED', ...extra }];
const revenue = () => screen.getByText('총 매출').nextElementSibling;
const excel = () => screen.getByRole('button', { name: /회계 엑셀/ });

beforeEach(() => { Object.assign(state, { bookings: [booking('A')], costs: [], cached: false, costsCached: false, costsFail: false, wait: null, saved: [] }); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('서버가 확인한 자료일 때만 손익을 말하고 회계 엑셀을 연다', async () => {
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('150,000원'));
  expect(excel()).toBeEnabled();
  state.cached = true;
  act(() => state.send());
  expect(revenue()).toHaveTextContent('확인 중');
  expect(excel()).toBeDisabled();
});

it.each([['읽기 실패', { costsFail: true }], ['끊긴 채 받은 비용', { costsCached: true }]])('%s면 비용을 0원으로 치고 순이익을 말하지 않는다', async (_name, broken) => {
  Object.assign(state, broken);
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('확인 실패'));
  expect(excel()).toBeDisabled();
  expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument();
});

it('실제로 취소·환불된 예약만 매출에서 빼고, 달력에서만 취소한 예약은 남긴다', async () => {
  state.bookings = [booking('A'), booking('PAID', { adminStatus: 'cancelled' }), booking('BACK', { status: 'CANCELED', adminStatus: 'confirmed' })];
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('300,000원'));
});

it('결제 안 된 예약은 매출에서 빼고, 몇 건을 뺐는지 말한다', async () => {
  state.bookings = [booking('A'), booking('WAIT', { status: 'PENDING', adminStatus: 'confirmed' }), booking('EMPTY', { status: undefined }), booking('DROP', { status: 'PENDING', adminStatus: 'cancelled' }), booking('MANUAL', { status: 'confirmed', createdBy: 'admin' })];
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('300,000원'));
  expect(document.querySelectorAll('tbody tr')).toHaveLength(2); // 엑셀도 이 목록으로 만든다
  expect(screen.getByText(/입금 확인 전 예약 3건은 매출과 회계 엑셀에서 뺐습니다/)).toBeInTheDocument();
});

it('비용은 고친 칸만 저장해, 읽지 못한 기사비를 0원으로 덮지 않는다', async () => {
  state.costs = [['A', { driverFee: 80000, fuelCost: 5000 }]];
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('150,000원'));
  fireEvent.click(document.querySelector('tbody tr td:last-child button') as Element);
  fireEvent.change(screen.getByPlaceholderText('톨'), { target: { value: '3000' } });
  await act(async () => { fireEvent.click(document.querySelector('tbody tr td:last-child button') as Element); });
  expect(state.saved).toEqual([{ tollCost: 3000, updatedAt: 'NOW' }]);
});

it('비용을 아직 읽지 않은 새 예약이 들어오면 다 읽을 때까지 고치기와 손익을 닫는다', async () => {
  render(<ProfitSettlement />);
  await waitFor(() => expect(revenue()).toHaveTextContent('150,000원'));
  let finish = () => undefined as void;
  state.wait = new Promise((resolve) => { finish = resolve; });
  state.bookings = [booking('A'), booking('B')];
  state.costs = [['B', { driverFee: 70000 }]];
  act(() => state.send());
  expect(revenue()).toHaveTextContent('확인 중');
  expect(document.querySelector('tbody')).toBeNull();
  await act(async () => { finish(); });
  await waitFor(() => expect(screen.getByText('총 비용').nextElementSibling).toHaveTextContent('70,000원'));
});
