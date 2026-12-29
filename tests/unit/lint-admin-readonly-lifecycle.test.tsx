// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminTourAvailability from '../../src/pages/AdminTourAvailability';
import TelegramLogs from '../../src/components/admin/TelegramLogs';
import type { AvailabilityEntry } from '../../src/lib/tour-availability-store';

const state = vi.hoisted(() => ({
  fetchMonth: vi.fn(), save: vi.fn(), unsubscribe: vi.fn(),
  receive: null as null | ((snapshot: { forEach: (visit: (doc: { id: string; data: () => Record<string, unknown> }) => void) => void }) => void),
}));
vi.mock('@/sections/Header', () => ({ Header: () => <header /> }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/hooks/useAuth', () => { const user = { getIdToken: async () => 't' }; return { useAuth: () => ({ user }) }; });
vi.mock('@/lib/tour-availability-store', () => ({ fetchMonthAvailability: state.fetchMonth, setAvailability: state.save }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), query: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
  onSnapshot: (_query: unknown, _options: unknown, receive: typeof state.receive) => { state.receive = receive; return state.unsubscribe; },
}));
beforeEach(() => { vi.clearAllMocks(); state.receive = null; });
afterEach(cleanup);

describe('admin read-only request lifecycle', () => {
  it('ignores an old month response after navigating to the next month', async () => {
    const pending: Array<{ month: string; finish: (map: Map<string, AvailabilityEntry>) => void }> = [];
    state.fetchMonth.mockImplementation((_tour: string, month: string) => new Promise<Map<string, AvailabilityEntry>>(finish => { pending.push({ month, finish }); }));
    render(<MemoryRouter><AdminTourAvailability /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '→' }));
    const latest = pending[1];
    await act(async () => { latest.finish(new Map([[`${latest.month}-01`, { tourId: 'synthetic', date: `${latest.month}-01`, status: 'blackout' }]])); });
    expect(screen.getByRole('button', { name: '1 휴업' })).toBeInTheDocument();
    await act(async () => { pending[0].finish(new Map()); });
    expect(screen.getByRole('button', { name: '1 휴업' })).toBeInTheDocument();
    expect(state.save).not.toHaveBeenCalled();
  });

  it('읽지 못한 달을 가능하다고 하지 않고, 바꾸지 못하면 말한다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.fetchMonth.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(new Map());
    render(<MemoryRouter><AdminTourAvailability /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('어느 날이 막혀 있는지 알 수 없습니다');
    expect(screen.getByRole('button', { name: '1 모름' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    state.save.mockRejectedValueOnce(new Error('permission'));
    fireEvent.click(await screen.findByRole('button', { name: '1 가능' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1일을 바꾸지 못했습니다');
    expect(screen.getByRole('button', { name: '1 가능' })).toBeEnabled();
  });

  it('막은 날을 열 때 화면에서 보던 기록을 함께 보내고, 거절되면 지금 상태를 다시 읽어 보인다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const day = (status: AvailabilityEntry['status']) => (_tour: string, month: string) => Promise.resolve(new Map([[`${month}-01`, { tourId: 'T', date: `${month}-01`, status, updatedAt: 'seen' }]]));
    state.fetchMonth.mockImplementationOnce(day('blackout')).mockImplementation(day('fully_booked'));
    state.save.mockRejectedValueOnce(new Error('그 사이 다른 곳에서 바뀐 날이라 그대로 두었습니다.'));
    render(<MemoryRouter><AdminTourAvailability /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: '1 휴업' }));
    expect(await screen.findByRole('button', { name: '1 만석' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('다른 곳에서 바뀐 날');
    expect(state.save.mock.calls[0][4]).toMatchObject({ status: 'blackout', updatedAt: 'seen' });
  });

  it('막은 뒤에는 저장된 시각을 다시 읽어 올 때까지 같은 날을 또 누르지 못한다', async () => {
    let finish: (days: Map<string, AvailabilityEntry>) => void = () => undefined;
    state.fetchMonth.mockResolvedValueOnce(new Map()).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    state.save.mockResolvedValue(undefined);
    render(<MemoryRouter><AdminTourAvailability /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: '1 가능' }));
    expect(await screen.findByRole('button', { name: '1 만석' }, { timeout: 5000 })).toBeDisabled();
    const month = state.fetchMonth.mock.calls[1][1];
    await act(async () => { finish(new Map([[`${month}-01`, { tourId: 'T', date: `${month}-01`, status: 'fully_booked', updatedAt: 'saved' }]])); });
    fireEvent.click(screen.getByRole('button', { name: '1 만석' }));
    expect(state.save.mock.calls[1][4]).toMatchObject({ status: 'fully_booked', updatedAt: 'saved' });
  });

  it('renders the subscription result and releases the log listener on unmount', async () => {
    const view = render(<TelegramLogs />);
    expect(state.receive).toBeTypeOf('function');
    await act(async () => { state.receive?.({ forEach: visit => visit({ id: 'log-1', data: () => ({ driverName: 'Synthetic driver', orderID: 'LOCAL-1', status: 'accepted' }) }) }); });
    expect(screen.getAllByText('Synthetic driver').length).toBeGreaterThan(0);
    expect(screen.getByText('LOCAL-1')).toBeInTheDocument();
    view.unmount();
    expect(state.unsubscribe).toHaveBeenCalledOnce();
  });
});
