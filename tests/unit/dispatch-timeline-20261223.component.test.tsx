// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assignLanes, bookingRange, clockLabel } from '@/lib/dispatchSchedule';
import { kstDatePlusDays } from '@/lib/bookingDateChange';

void React;

type Doc = Record<string, unknown> & { id: string };
const state = vi.hoisted(() => ({ byDate: {} as Record<string, Doc[]>, hold: false, waiting: [] as (() => void)[] }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const snap = (docs: Doc[]) => {
    const list = docs.map(({ id, ...data }) => ({ id, data: () => data }));
    return { docs: list, empty: !list.length, metadata: { fromCache: false }, forEach: (fn: (d: unknown) => void) => list.forEach(fn) };
  };
  return {
    collection: (_db: unknown, name: string) => ({ name }), query: (_c: unknown, day: string) => day, where: (_f: string, _o: string, day: string) => day,
    getDocs: async () => snap([{ id: '1', name: '가기사', vehicle: '스타리아' }]),
    onSnapshot: (day: string, _options: unknown, ok: (s: unknown) => void) => {
      const send = () => ok(snap(state.byDate[day] || []));
      if (state.hold) state.waiting.push(send); else send();
      return () => undefined;
    },
  };
});
const { default: DispatchTimeline } = await import('@/components/admin/DispatchTimeline');

beforeEach(() => { state.byDate = {}; state.hold = false; state.waiting = []; });
afterEach(cleanup);

describe('배차 시간 계산', () => {
  it('공항 이동은 예약에 적힌 시각에 두고, 시각이 없으면 아무 시간에나 그리지 않는다', () => {
    expect(bookingRange({ productType: 'airport-transfer', pickupTime: '14:30' })).toEqual({ start: 14.5, end: 16.5, estimated: false });
    expect(bookingRange({ productType: 'airport-transfer', tourTime: '04:00' })).toEqual({ start: 4, end: 6, estimated: false });
    expect(bookingRange({ productType: 'airport-transfer' })).toBeNull();
  });
  it('투어는 적힌 시각을 쓰고, 없으면 보통 시간대라고 표시한다', () => {
    expect(bookingRange({ productType: 'charter_day', pickupTime: '10:00' })).toEqual({ start: 10, end: 19, estimated: false });
    expect(bookingRange({ productType: 'charter_day' })).toEqual({ start: 9, end: 18, estimated: true });
    expect(bookingRange({ productType: 'concert_van_return', tourTime: '19:00' })).toEqual({ start: 19, end: 23, estimated: false });
  });
  it('겹치는 막대는 다른 줄, 이어지는 막대는 같은 줄에 둔다', () => {
    expect(assignLanes([{ start: 9, end: 11 }, { start: 10, end: 12 }, { start: 11, end: 13 }])).toEqual([0, 1, 0]);
    expect(clockLabel(14.5)).toBe('14:30');
  });
});

describe('배차 시간표', () => {
  const today = kstDatePlusDays(0); const tomorrow = kstDatePlusDays(1);
  const trip = (id: string, extra: Record<string, unknown>): Doc => ({ id, driver: '가기사', productType: 'airport-transfer', bookerName: id, paxCount: 2, status: 'CONFIRMED', ...extra });

  it('다음 날로 넘기면 오늘 막대가 바로 사라진다', async () => {
    state.byDate = { [today]: [trip('TODAY', { pickupTime: '10:00' })], [tomorrow]: [] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(1));
    state.hold = true;
    fireEvent.click(screen.getByRole('button', { name: '다음 날' }));
    expect(screen.queryAllByRole('button', { pressed: false })).toHaveLength(0);
    act(() => state.waiting.forEach((send) => send()));
    expect(await screen.findByText('배정 없음')).toBeInTheDocument();
  });

  it('시각이 없거나 기사가 없는 예약을 숨기지 않고 따로 적는다', async () => {
    state.byDate = { [today]: [trip('NOTIME', {}), trip('NODRIVER', { driver: '', pickupTime: '10:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('픽업 시각 없음 · 가기사')).toBeInTheDocument();
    expect(screen.getByText('기사 미배정')).toBeInTheDocument();
  });

  it('막대를 누르면 손님과 시각이 보이고, 다른 시각의 공항 예약은 겹쳤다고 하지 않는다', async () => {
    state.byDate = { [today]: [trip('EARLY', { pickupTime: '05:30' }), trip('LATE', { pickupTime: '20:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2));
    expect(screen.queryByText(/시간이 겹친/)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { pressed: false })[0]);
    expect(screen.getByText('05:30 픽업')).toBeInTheDocument();
    expect(screen.getByText(/EARLY 2명/)).toBeInTheDocument();
  });
});
