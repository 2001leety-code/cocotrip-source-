// @vitest-environment jsdom
/**
 * 기사 이름은 배차를 보내는 순간 예약에 적힌다. 거절했거나, 답이 없거나, 글이 안 나간 배차가
 * 캘린더·시간표·운영센터에서 '배정됨' 으로 보이면 아무도 안 가는 투어가 생긴다 (2026-12-25).
 * 관리 화면의 진짜 배차 API 와 기사 웹훅이 쓰는 칸 그대로 예약을 만들어 확인한다.
 */
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchLine, dispatchSettled, dispatchState } from '../../api/_shared/dispatch-state.js';
import { normalizeReservation } from '../../api/_shared/adminAiOpsAggregate.js';
import { kstDatePlusDays } from '../../src/lib/bookingDateChange';

void React;

const h = vi.hoisted(() => ({ bookings: {} as Record<string, Record<string, unknown>>, writes: [] as unknown[] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { getIdToken: async () => 'fake' }, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const snap = (docs: { id: string; data: () => unknown }[]) => ({ docs, empty: !docs.length, metadata: { fromCache: false }, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) });
  return {
    collection: (_db: unknown, name: string) => ({ name }), query: (c: unknown) => c, where: () => null, doc: () => null, addDoc: vi.fn(), setDoc: vi.fn(), serverTimestamp: () => 'now', runTransaction: vi.fn(),
    getDocs: async () => snap([{ id: '7', data: () => ({ name: '가기사', vehicle: '스타리아' }) }, { id: '8', data: () => ({ name: '나기사', vehicle: '카니발' }) }]),
    onSnapshot: (q: { name: string }, _o: unknown, ok: (s: unknown) => void) => {
      ok(snap(q.name === 'bookings' ? Object.entries(h.bookings).map(([id, data]) => ({ id, data: () => data })) : []));
      return () => undefined;
    },
  };
});

const NOW = Date.parse('2026-12-25T03:00:00Z');
const MIN = 60_000;
const ts = (ms: number) => ({ toMillis: () => ms });

/** 관리 화면에서 배차를 보낸 예약 (api/admin-update-booking.js 가 적는 칸). */
const sent = (agoMin: number, more: Record<string, unknown> = {}) => ({
  driver: '가기사', driverName: '가기사', driverVehicle: '스타리아', driverChatId: 7,
  dispatchedAt: ts(NOW - agoMin * MIN), dispatchedTo: { chatId: 7, name: '가기사' }, updatedAt: ts(NOW - agoMin * MIN), ...more,
});

describe('dispatchState', () => {
  it.each([
    ['nobody asked', {}, 'none', false, '기사 미배정'],
    ['just sent', sent(3), 'waiting', false, '가기사 답 기다리는 중'],
    ['no answer for 10 minutes, or the message never went out', sent(10), 'no_answer', false, '기사 미배정 · 가기사 답 없음'],
    ['refused', sent(30, { dispatchStatus: 'rejected', updatedAt: ts(NOW - 28 * MIN) }), 'rejected', false, '기사 미배정 · 거절한 기사 있음'],
    ['refused, then sent again', sent(2, { dispatchStatus: 'rejected' }), 'waiting', false, '가기사 답 기다리는 중'],
    ['accepted on Telegram', sent(30, { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 25 * MIN) }), 'accepted', true, '가기사'],
    ['written for one, accepted by another on Telegram, which changes only one of the two name fields', sent(30, { driver: '나기사', driverChatId: 8, dispatchStatus: 'accepted', dispatchedDriverId: 8, acceptedAt: ts(NOW - 5 * MIN) }), 'accepted', true, '나기사'],
    ['written for one, then the bot asked another', sent(60, { dispatchedAt: ts(NOW - 2 * MIN), dispatchedTo: { chatId: 8, name: '나기사' } }), 'waiting', false, '나기사 답 기다리는 중'],
    ['written for one, then sent to every driver', sent(60, { dispatchedAt: ts(NOW - 2 * MIN), dispatchBroadcast: { attemptedAt: ts(NOW - 2 * MIN) } }), 'waiting', false, '기사들 답 기다리는 중'],
    ['accepted, then the same driver was written again', sent(1, { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 25 * MIN) }), 'accepted', true, '가기사'],
    ['accepted by one, then sent to another who cannot accept', sent(1, { driver: '나기사', driverName: '나기사', driverChatId: 8, dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 60 * MIN) }), 'mismatch', false, '확인 필요 · 다른 기사가 이미 수락했는데 나기사에게 다시 보냄'],
    ['accepted by a link without Telegram, then sent to another', sent(1, { dispatchStatus: 'accepted', dispatchOfferId: 'x', acceptedAt: ts(NOW - 60 * MIN) }), 'mismatch', false, '확인 필요 · 다른 기사가 이미 수락했는데 가기사에게 다시 보냄'],
    ['accepted by a link after an older Telegram request', { driver: '다기사', driverName: '다기사', dispatchStatus: 'accepted', dispatchOfferId: 'x', dispatchedAt: ts(NOW - 90 * MIN), acceptedAt: ts(NOW - 5 * MIN) }, 'accepted', true, '다기사'],
    ['sent by the Telegram bot, which writes no name on the booking', { dispatchedAt: ts(NOW - 2 * MIN), dispatchedTo: { chatId: 7, name: '가기사' } }, 'waiting', false, '가기사 답 기다리는 중'],
    ['released, the old request is over', { driver: '', driverName: '', dispatchedAt: ts(NOW - 90 * MIN), dispatchReleasedAtMs: NOW - 60 * MIN }, 'none', false, '기사 미배정'],
    ['written by hand, nothing was sent', { driver: '라기사' }, 'by_hand', true, '라기사'],
  ] as const)('%s', (_name, booking, state, assigned, line) => {
    expect(dispatchState(booking, NOW)).toMatchObject({ state, assigned });
    expect(dispatchLine(booking, NOW)).toBe(line);
  });

  it('reads server and web timestamps alike, and never throws on odd values', () => {
    const seconds = Math.floor((NOW - 3 * MIN) / 1000);
    for (const at of [{ _seconds: seconds }, { seconds, nanoseconds: 0 }, NOW - 3 * MIN, new Date(NOW - 3 * MIN), new Date(NOW - 3 * MIN).toISOString()]) {
      expect(dispatchState({ driver: '가기사', dispatchedAt: at }, NOW).state).toBe('waiting');
    }
    for (const odd of [null, undefined, { driver: 5, dispatchedAt: 'x', dispatchedTo: 'y', dispatchStatus: 3 }]) expect(dispatchState(odd as never, NOW).state).toBe('none');
  });
});

describe('changed after the driver accepted', () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const accepted = (more: Record<string, unknown>) => sent(60, { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 50 * MIN), tourDate: '2026-12-30', ...more });
  const change = (agoMin: number, changes: Record<string, { from: unknown; to: unknown }>) => ({ at: iso(NOW - agoMin * MIN), changes });

  it.each([
    ['the date', { modifications: [change(5, { tourDate: { from: '2026-12-28', to: '2026-12-30' } })] }, ['날짜'], '가기사 · 수락한 뒤 날짜 바뀜'],
    ['the flight', { airport: { flight: 'KE1' }, modifications: [change(5, { airport: { from: null, to: { flight: 'KE1' } } })] }, ['항공편·터미널'], '가기사 · 수락한 뒤 항공편·터미널 바뀜'],
    ['the date before the driver accepted', { modifications: [change(55, { tourDate: { from: '2026-12-28', to: '2026-12-30' } })] }, [], '가기사'],
    ['the date, and back again', { modifications: [change(5, { tourDate: { from: '2026-12-30', to: '2027-01-02' } }), change(2, { tourDate: { from: '2027-01-02', to: '2026-12-30' } })] }, [], '가기사'],
    ['the date, saved just after the driver accepted', { modifications: [change(50.3, { tourDate: { from: '2026-12-28', to: '2026-12-30' } })] }, ['날짜'], '가기사 · 수락한 뒤 날짜 바뀜'],
    ['the date just after accepting, then the request later', { memo: 'new', modifications: [change(50.3, { tourDate: { from: '2026-12-28', to: '2026-12-30' } }), change(5, { memo: { from: 'old', to: 'new' } })] }, ['날짜', '요청 글'], '가기사 · 수락한 뒤 날짜, 요청 글 바뀜'],
    ['the date just before accepting, and back after it', { tourDate: '2026-12-28', modifications: [change(50.6, { tourDate: { from: '2026-12-28', to: '2026-12-30' } }), change(45, { tourDate: { from: '2026-12-30', to: '2026-12-28' } })] }, ['날짜'], '가기사 · 수락한 뒤 날짜 바뀜'],
    ['nothing, with odd records', { modifications: [null, {}, { at: 'x', changes: 'y' }] }, [], '가기사'],
  ] as const)('%s', (_name, more, changed, line) => {
    const booking = accepted(more);
    expect(dispatchState(booking, NOW)).toMatchObject({ state: 'accepted', assigned: true, changed });
    expect(dispatchLine(booking, NOW)).toBe(line);
    expect(dispatchSettled(booking, NOW)).toBe(changed.length === 0);
    expect(normalizeReservation('bookings', 'B1', { status: 'CONFIRMED', productType: 'charter_dmz', ...booking }, NOW)).toMatchObject({ dispatchStatus: changed.length ? 'changed' : 'accepted', actionRequired: false });
  });

  it('a new acceptance knows the new date', () => {
    expect(dispatchSettled(accepted({ acceptedAt: ts(NOW - MIN), modifications: [change(5, { tourDate: { from: '2026-12-28', to: '2026-12-30' } })] }), NOW)).toBe(true);
  });
});

describe('operations centre', () => {
  const trip = (more: Record<string, unknown>) => normalizeReservation('bookings', 'B1', { status: 'CONFIRMED', productType: 'charter_dmz', tourDate: '2026-12-26', createdAt: ts(NOW - 9 * 86400_000), ...more }, NOW);

  it('a trip tomorrow without a driver who accepted is something to do', () => {
    for (const booking of [sent(10), sent(30, { dispatchStatus: 'rejected', updatedAt: ts(NOW - 20 * MIN) }), {}]) {
      expect(trip(booking)).toMatchObject({ actionRequired: true, priority: 'P0', nextAction: '배차 상태 확인' });
    }
    expect(trip(sent(10)).dispatchStatus).toBe('no_answer');
  });

  it('waiting for the first ten minutes, accepted or written by hand is not', () => {
    expect(trip(sent(3))).toMatchObject({ actionRequired: false, dispatchStatus: 'waiting' });
    expect(trip(sent(30, { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 25 * MIN) }))).toMatchObject({ actionRequired: false, dispatchStatus: 'accepted' });
    expect(trip({ driver: '라기사' })).toMatchObject({ actionRequired: false, dispatchStatus: 'accepted' });
  });
});

describe('screens', () => {
  const today = kstDatePlusDays(0, NOW);
  const booking = (more: Record<string, unknown>) => ({ tourDate: today, bookerName: '가짜 손님', productType: 'airport-transfer', pickupTime: '14:00', status: 'CONFIRMED', paxCount: 2, ...more });
  beforeEach(() => { vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true }); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('the calendar says why there is no driver, and stops saying "waiting" when the ten minutes are over', async () => {
    h.bookings = { A: booking(sent(8)) };
    const { default: AdminCalendar } = await import('../../src/pages/AdminCalendar');
    render(<MemoryRouter initialEntries={[`/admin/calendar?date=${today}`]}><AdminCalendar /></MemoryRouter>);
    expect(screen.getAllByText(/가기사 답 기다리는 중/).length).toBeGreaterThanOrEqual(2); // 목록과 날짜 창
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * MIN); });
    expect(screen.queryByText(/답 기다리는 중/)).toBeNull();
    expect(screen.getAllByText(/기사 미배정 · 가기사 답 없음/).length).toBeGreaterThanOrEqual(2);
  });

  it('one booking with two reasons is one row', async () => {
    h.bookings = { A: booking(sent(20, { pickupTime: '' })) };
    const { default: DispatchTimeline } = await import('../../src/components/admin/DispatchTimeline');
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('기사 미배정 · 가기사 답 없음 · 픽업 시각 없음 · 가기사')).toBeInTheDocument();
    expect(screen.getByText('확인할 예약 1건')).toBeInTheDocument();
  });

  it('the dispatch timeline does not draw a refused trip like a confirmed one', async () => {
    h.bookings = {
      NO: booking(sent(30, { dispatchStatus: 'rejected', updatedAt: ts(NOW - 20 * MIN) })),
      YES: booking({ ...sent(30, { driver: '나기사', driverName: '나기사', driverChatId: 8 }), dispatchStatus: 'accepted', dispatchedDriverId: 8, acceptedAt: ts(NOW - 25 * MIN) }),
    };
    const { default: DispatchTimeline } = await import('../../src/components/admin/DispatchTimeline');
    render(<MemoryRouter><DispatchTimeline /></MemoryRouter>);
    expect(await screen.findByText('기사 미배정 · 거절한 기사 있음')).toBeInTheDocument();
    expect(screen.getByText('확인할 예약 1건')).toBeInTheDocument();
    const bars = screen.getAllByRole('button', { pressed: false });
    expect(bars.map((bar) => bar.className.includes('bg-emerald-700'))).toEqual([true]); // 거절한 기사의 줄에는 막대가 없다
  });

  it('a driver who did not answer is not double-booked, one who may still go is', async () => {
    const accepted = { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 25 * MIN) };
    h.bookings = { YES: booking(sent(30, accepted)), OLD: booking(sent(20)) };
    const { default: DispatchTimeline } = await import('../../src/components/admin/DispatchTimeline');
    const page = <MemoryRouter><DispatchTimeline /></MemoryRouter>;
    render(page);
    await screen.findByText('기사 미배정 · 가기사 답 없음');
    expect(screen.queryByText(/시간이 겹친 예약/)).toBeNull();
    cleanup();
    h.bookings = { YES: booking(sent(30, accepted)), NEW: booking(sent(2)) };
    render(page);
    expect(await screen.findByText('시간이 겹친 예약 2건')).toBeInTheDocument();
  });
});
