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

  it('받은 자리가 있는 날은 되돌리기 전에 묻는다', async () => {
    state.fetchMonth.mockImplementation(async (_tour: string, asked: string) => new Map([[`${asked}-01`, { tourId: 't', date: `${asked}-01`, status: 'blackout', slot_bookings: { am: 3 } }]]));
    const confirm = vi.fn<(message: string) => boolean>(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<MemoryRouter><AdminTourAvailability /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: '1 휴업' }));
    expect(confirm.mock.calls[0][0]).toContain('이미 3자리를 받았습니다');
    expect(state.save).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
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
