// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

void React;

type Row = [string, Record<string, unknown>];
const state = vi.hoisted(() => ({ bookings: [] as Row[], costs: [] as Row[], cached: false, costsCached: false, costsFail: false, send: () => undefined as void }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const snap = (rows: Row[], fromCache: boolean) => {
    const docs = rows.map(([id, data]) => ({ id, data: () => data }));
    return { docs, empty: !docs.length, metadata: { fromCache }, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
  };
  return {
    collection: () => null, query: () => null, where: () => null, doc: () => null, setDoc: vi.fn(), serverTimestamp: () => null,
    getDocs: async () => { if (state.costsFail) throw new Error('unavailable'); return snap(state.costs, state.costsCached); },
    onSnapshot: (_q: unknown, _o: unknown, ok: (s: unknown) => void) => { state.send = () => ok(snap(state.bookings, state.cached)); state.send(); return () => undefined; },
  };
});
const { default: ProfitSettlement } = await import('@/components/admin/ProfitSettlement');

const booking = (id: string, extra: Record<string, unknown> = {}): Row => [id, { tourDate: '2026-12-23', productType: '가짜 투어', amountUSD: 100, amountKRW: 150000, status: 'CONFIRMED', ...extra }];
const revenue = () => screen.getByText('총 매출').nextElementSibling;
const excel = () => screen.getByRole('button', { name: /회계 엑셀/ });

beforeEach(() => { Object.assign(state, { bookings: [booking('A')], costs: [], cached: false, costsCached: false, costsFail: false }); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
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
