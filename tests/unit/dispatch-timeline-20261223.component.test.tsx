// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assignLanes, bookingRange, clockLabel } from '@/lib/dispatchSchedule';
import { kstDatePlusDays } from '@/lib/bookingDateChange';

void React;

type Doc = Record<string, unknown> & { id: string };
const state = vi.hoisted(() => ({ byDate: {} as Record<string, Doc[]>, moved: [] as Doc[], copies: [] as Doc[], drivers: [] as Doc[], hold: false, waiting: [] as (() => void)[], cached: false }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const snap = (docs: Doc[]) => {
    const list = docs.map(({ id, ...data }) => ({ id, data: () => data }));
    return { docs: list, empty: !list.length, metadata: { fromCache: state.cached }, forEach: (fn: (d: unknown) => void) => list.forEach(fn) };
  };
  return {
    collection: (_db: unknown, name: string) => ({ name }), query: (_c: unknown, ...range: string[]) => range, where: (_f: string, _o: string, day: string) => day,
    getDocs: async () => snap(state.drivers),
    onSnapshot: ([from, to]: string[], _options: unknown, ok: (s: unknown) => void) => {
      if (Array.isArray(from)) { ok(snap(state.copies)); return () => undefined; }
      const send = () => ok(snap(!to ? state.moved : Object.keys(state.byDate).filter((day) => day >= from && day <= to).flatMap((day) => state.byDate[day].map((doc) => ({ ...doc, tourDate: day })))));
      if (state.hold) state.waiting.push(send); else send();
      return () => undefined;
    },
  };
});
const { default: DispatchTimeline } = await import('@/components/admin/DispatchTimeline');

// 시험을 돌리는 시각에 따라 '끝난 운행' 이 달라지지 않게 아침 6시로 고정한다.
const MORNING = Date.parse('2026-12-23T06:00:00+09:00');
vi.useFakeTimers({ toFake: ['Date'], now: MORNING });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(MORNING); state.drivers = [{ id: '1', name: '가기사', vehicle: '스타리아' }]; state.byDate = {}; state.moved = []; state.copies = []; state.hold = false; state.waiting = []; state.cached = false; });
afterEach(cleanup);

describe('배차 시간 계산', () => {
  it('공항 이동은 예약에 적힌 시각에 두고, 시각이 없으면 아무 시간에나 그리지 않는다', () => {
    expect(bookingRange({ productType: 'airport-transfer', pickupTime: '14:30' })).toEqual({ start: 14.5, end: 16.5, estimated: false });
    expect(bookingRange({ productType: 'airport-transfer', tourTime: '04:00' })).toEqual({ start: 4, end: 6, estimated: false });
    expect(bookingRange({ productType: 'airport-transfer' })).toBeNull();
    expect(bookingRange({ productType: 'airport-transfer', pickupTime: '23:30' })?.end).toBe(25.5);
  });
  it('투어는 적힌 시각을 쓰고, 없으면 보통 시간대라고 표시한다', () => {
    expect(bookingRange({ productType: 'charter_day', pickupTime: '10:00' })).toEqual({ start: 10, end: 19, estimated: false });
    expect(bookingRange({ productType: 'charter_day' })).toEqual({ start: 9, end: 18, estimated: true });
    expect(bookingRange({ productType: 'concert_van_return', tourTime: '19:30' })).toEqual({ start: 19.5, end: 23, estimated: false });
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

  it('서버가 확인해 주기 전에는 배정 없음이라고 하지 않는다', async () => {
    state.hold = true;
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('배정 확인 중')).toBeInTheDocument();
    state.cached = true;
    act(() => state.waiting.forEach((send) => send()));
    expect(screen.queryByText('배정 없음')).not.toBeInTheDocument();
    state.cached = false;
    act(() => state.waiting.forEach((send) => send()));
    expect(screen.getByText('배정 없음')).toBeInTheDocument();
  });

  it('자정을 넘기는 운행은 전날과 다음 날 예약과의 겹침까지 찾는다', async () => {
    state.byDate = { [today]: [trip('NIGHT', { pickupTime: '23:30' })], [tomorrow]: [trip('DAWN', { pickupTime: '00:30' }), trip('NOON', { pickupTime: '12:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('시간이 겹친 예약 1건')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { pressed: false }));
    expect(screen.getByText(/같은 기사의 다른 예약과 시간이 겹칩니다: .*다음 날 00:30 픽업 \(DAWN\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다음 날' }));
    // 전날 밤 운행도 다음 날 시간표에 이어서 보인다.
    expect(await screen.findByText('시간이 겹친 예약 2건')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(3);
  });

  it('달력에서만 취소한 결제 예약은 배차에 남기고 확인하게 하며, 실제 취소된 예약은 옛 표시로 되살리지 않는다', async () => {
    state.byDate = { [today]: [
      trip('PAID', { pickupTime: '10:00', adminStatus: 'cancelled' }),
      trip('REFUNDED', { pickupTime: '13:00', status: 'REFUNDED', adminStatus: 'confirmed' }),
      trip('MANUAL', { pickupTime: '16:00', createdBy: 'admin', status: 'confirmed', adminStatus: 'cancelled' }),
    ] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(1));
    expect(screen.getByText(/취소 처리 확인 필요/)).toBeInTheDocument();
    expect(screen.getByText(/PAID 2명/)).toBeInTheDocument();
  });

  it('전날 밤에 떠나 오늘 새벽에 끝나는 예약의 취소 확인 경고도 오늘 보인다', async () => {
    const yesterday = kstDatePlusDays(-1);
    state.byDate = { [yesterday]: [trip('NIGHT', { pickupTime: '23:30', adminStatus: 'cancelled' }), trip('NOON', { pickupTime: '12:00', adminStatus: 'cancelled' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText(/^전날 취소 처리 확인 필요/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /NIGHT/ })).toHaveAttribute('href', `/admin/calendar?date=${yesterday}&booking=NIGHT`);
    expect(screen.queryByText(/NOON/)).not.toBeInTheDocument();
  });

  it('기사 이름이 driverName 칸에만 있어도 그 기사 줄에 놓고, 이름이 같으면 등록 번호로 가른다', async () => {
    state.drivers.push({ id: '2', name: '가기사', vehicle: '카니발' }, { id: '3', name: '나기사', vehicle: '카니발' });
    state.byDate = { [today]: [
      trip('NAMEONLY', { driver: undefined, driverName: '나기사', driverVehicle: '스타리아', pickupTime: '08:00' }),
      trip('SECOND', { driverChatId: 2, pickupTime: '08:00' }),
    ] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2));
    expect(screen.queryByText('기사 미배정')).not.toBeInTheDocument();
    expect(screen.queryByText(/시간이 겹친/)).not.toBeInTheDocument(); // 다른 사람이다
  });

  it('여러 날 여행은 둘째 날에도 그 기사 줄에 놓여 겹침이 보이고, 마지막 날을 모르면 여행 중일 수 있다고 보인다', async () => {
    const yesterday = kstDatePlusDays(-1);
    state.byDate = {
      [yesterday]: [trip('LONG', { productType: 'charter_multiday', tourEndDate: tomorrow, pickupTime: '09:00' }), trip('OPEN', { productType: 'charter_custom_estimate', driver: '나기사', pickupTime: '09:00' })],
      [today]: [trip('SHORT', { pickupTime: '10:00' }), trip('OTHER', { driver: '나기사', pickupTime: '15:00' })],
    };
    state.drivers.push({ id: '2', name: '나기사', vehicle: '카니발' });
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('시간이 겹친 예약 2건')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(4);
    expect(screen.getByRole('button', { name: /^여행 중일 수 있음/ })).toBeInTheDocument();
    expect(screen.getByText('여행 중일 수 있는 기사에게 다른 예약이 있음 · 나기사')).toBeInTheDocument();
    expect(screen.queryByText('배정 없음')).not.toBeInTheDocument();
  });

  it('일찍 끝난 운행과 운행종료로 바꾼 운행은 다음 예약과 겹치지 않는다', async () => {
    const early = { productType: 'charter_day', pickupTime: '07:00' };
    state.byDate = { [today]: [trip('DONE', { ...early, actualEndAt: `${today}T11:00` }), trip('NEXT', { pickupTime: '12:00' })] };
    const view = render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2));
    expect(screen.queryByText(/시간이 겹친 예약/)).not.toBeInTheDocument();
    view.unmount();
    state.byDate = { [today]: [trip('DONE', { ...early, adminStatus: 'completed' }), trip('NEXT', { pickupTime: '12:00' })] };
    const marked = render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2));
    expect(screen.queryByText(/시간이 겹친 예약/)).not.toBeInTheDocument();
    marked.unmount();
    state.byDate = { [today]: [trip('ON', early), trip('NEXT', { pickupTime: '12:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('시간이 겹친 예약 2건')).toBeInTheDocument();
  });

  it('취소와 환불이 모두 끝나도 맡은 기사에게 알릴 일은 남고, 알렸다고 적으면 빠진다', async () => {
    const canceled = { pickupTime: '14:00', status: 'CANCELED', canceledAt: '2026-12-23T01:00:00Z', refundStatus: 'COMPLETED', dispatchStatus: 'accepted', dispatchedAt: '2026-12-22T01:00:00Z', acceptedAt: '2026-12-22T01:01:00Z' };
    state.byDate = { [today]: [trip('GONE', canceled)] };
    const view = render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('취소를 기사에게 알렸는지 확인 · 가기사')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: false })).toHaveLength(0); // 기사 시간은 비어 있다
    view.unmount();
    state.byDate = { [today]: [trip('GONE', { ...canceled, driverCancelToldAt: '2026-12-23T02:00:00Z' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('배정 없음')).toBeInTheDocument();
    expect(screen.queryByText(/취소를 기사에게/)).not.toBeInTheDocument();
  });

  it('입금 목록에만 취소로 적힌 예약을 정상 운행으로 보여 주지 않는다', async () => {
    state.byDate = { [today]: [trip('HALF', { pickupTime: '14:00', status: 'CONFIRMED', captureID: 'C' })] };
    state.copies = [{ id: 'P', status: 'CANCELED', canceledAt: '2026-12-22T00:00:00Z', paypalTransactionId: 'HALF' }];
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('환불·취소 확인 필요')).toBeInTheDocument();
  });

  it('날짜를 옮긴 뒤 취소한 예약은 기사가 아는 옛 날짜의 시간표에 나온다', async () => {
    const moved = trip('MOVED', { tourDate: '2027-01-20', status: 'CANCELED', canceledAt: '2026-12-22T10:00:00Z', dispatchStatus: 'accepted', dispatchedAt: '2026-12-20T00:00:00Z', acceptedAt: '2026-12-20T00:01:00Z',
      lastChangeRequest: { at: '2026-12-22T00:00:00.000Z', tourDate: '2027-01-20' }, modifications: [{ at: '2026-12-22T00:00:00.000Z', changes: { tourDate: { from: today, to: '2027-01-20' } } }] });
    state.moved = [moved, { ...moved, id: 'TOLD', driverCancelToldAt: '2026-12-22T11:00:00Z' }];
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText(/가기사 · 지금은 2027-01-20/)).toBeInTheDocument(); // 알린 예약은 빼고 하나만
    fireEvent.click(screen.getByRole('button', { name: '다음 날' }));
    await waitFor(() => expect(screen.queryByText(/지금은 2027-01-20/)).not.toBeInTheDocument());
  });

  it('여행을 앞당긴 예약은 앞서 맡은 기사가 나올 늦은 옛 날짜의 시간표에도 나온다', async () => {
    state.moved = [trip('EARLY', { tourDate: '2026-01-05', driver: '나기사', driverChatId: '2', dispatchStatus: 'send_failed', earlierDriver: { name: '가기사', chatId: '1', date: today } })];
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText(/가기사 · 지금은 2026-01-05/)).toBeInTheDocument();
  });

  it('새 기사가 거절한 예약은 옛 날짜에 나올 앞 기사가 거절한 것처럼 적지 않는다', async () => {
    state.moved = [trip('LATER', { tourDate: '2027-01-20', driver: '나기사', driverChatId: '2', dispatchStatus: 'rejected', earlierDriver: { name: '가기사', chatId: '1', date: today } })];
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText(/가기사 · 지금은 2027-01-20/)).toBeInTheDocument();
    expect(screen.getByText('바뀐 날짜나 항공편을 기사가 모름')).toBeInTheDocument();
    expect(screen.queryByText('기사가 거절함')).not.toBeInTheDocument();
  });

  it('취소는 끝나고 환불만 남은 예약은 확인할 일에만 있고 기사 시간을 차지하지 않는다', async () => {
    state.byDate = { [today]: [trip('REFUND', { status: 'CANCELED', refundStatus: 'FAILED', pickupTime: '10:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('환불·취소 확인 필요')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: false })).toHaveLength(0);
    expect(screen.getByText('배정 없음')).toBeInTheDocument();
  });

  it('이름만 적힌 예약의 기사가 둘이면 앞사람 줄에 넣지 않고 확인하게 한다', async () => {
    state.drivers.push({ id: '2', name: '가기사', vehicle: '카니발' });
    state.byDate = { [today]: [trip('WHO', { pickupTime: '08:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('이름이 같은 기사가 2명: 가기사')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: false })).toHaveLength(0);
  });

  it('기사에게 보내지 못했거나 기사가 거절한 배차는 확인할 예약으로 적는다', async () => {
    state.byDate = { [today]: [trip('LOST', { pickupTime: '08:00', dispatchStatus: 'send_failed' }), trip('NO', { pickupTime: '14:00', dispatchStatus: 'rejected' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('기사에게 보내지 못함 · 가기사')).toBeInTheDocument();
    expect(screen.getByText('기사가 거절함 · 가기사')).toBeInTheDocument();
  });

  it('입금 전이거나 환불을 확인 중인 예약은 확인할 예약으로 적는다', async () => {
    state.byDate = { [today]: [trip('UNPAID', { status: 'PENDING', pickupTime: '08:00' }), trip('STUCK', { status: 'REFUND_UNKNOWN', pickupTime: '12:00' })] };
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('입금 확인 전')).toBeInTheDocument();
    expect(screen.getByText('환불·취소 확인 필요')).toBeInTheDocument();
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
