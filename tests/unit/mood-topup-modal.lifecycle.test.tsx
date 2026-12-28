// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authFetchMock = vi.fn();
vi.mock('../../src/lib/authFetch', () => ({ authFetch: (...args: unknown[]) => authFetchMock(...args) }));

const { MoodTopupModal } = await import('../../src/components/admin/MoodTopupModal');

afterEach(cleanup);
beforeEach(() => { authFetchMock.mockReset(); sessionStorage.clear(); });

describe('MoodTopupModal lifecycle', () => {
  it('loads balance when opened, resets draft on reopen, and never submits while editing', async () => {
    authFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, data: { clientId: 'mood', client: { name: 'MOOD', balanceKRW: 1100000 } } }),
    });
    const onClose = vi.fn();
    const view = render(<MoodTopupModal open={false} onClose={onClose} />);

    expect(screen.queryByText('무드 선불 잔액 충전')).toBeNull();
    view.rerender(<MoodTopupModal open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('₩1,100,000')).toBeInTheDocument());

    const amount = screen.getByPlaceholderText('예: 1100000');
    fireEvent.change(amount, { target: { value: '50000' } });
    expect(amount).toHaveValue(50000);
    expect(screen.getByRole('button', { name: '충전하기' })).toBeEnabled();

    view.rerender(<MoodTopupModal open={false} onClose={onClose} />);
    view.rerender(<MoodTopupModal open onClose={onClose} />);
    await waitFor(() => expect((screen.getByPlaceholderText('예: 1100000') as HTMLInputElement).value).toBe(''));
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(authFetchMock).toHaveBeenCalledWith('/api/mood-data');
    expect(authFetchMock.mock.calls.every(([url]) => url === '/api/mood-data')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('결과를 모르는 충전은 창을 닫았다 열어도 같은 번호로 다시 보내고, 성공하면 새 번호를 쓴다', async () => {
    const keys: string[] = [];
    let failing = true;
    authFetchMock.mockImplementation(async (url: string, init?: { body: string }) => {
      if (url === '/api/mood-data') return { ok: true, status: 200, json: async () => ({ ok: true, data: { clientId: 'mood', client: { name: 'MOOD', balanceKRW: 1100000 } } }) };

      keys.push(JSON.parse(init!.body).idempotencyKey);
      if (failing) throw new TypeError('network');
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { balanceKRW: 1150000 } }) };
    });
    const view = render(<MoodTopupModal open onClose={vi.fn()} />);
    const press = async () => {
      await waitFor(() => expect(screen.getByPlaceholderText('예: 1100000')).toBeEnabled());
      fireEvent.change(screen.getByPlaceholderText('예: 1100000'), { target: { value: '50000' } });
      fireEvent.click(screen.getByRole('button', { name: '충전하기' }));
    };
    await press();
    await waitFor(() => expect(screen.getByText(/연결이 끊겨/)).toBeInTheDocument());
    view.rerender(<MoodTopupModal open={false} onClose={vi.fn()} />);
    view.rerender(<MoodTopupModal open onClose={vi.fn()} />);
    failing = false;
    await press();
    await waitFor(() => expect(screen.getByText(/충전 완료/)).toBeInTheDocument());
    await press();
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('새로고침한 뒤에도 같은 번호로 보내고, 이미 들어갔다는 답 뒤의 새 입금은 새 번호로 보낸다', async () => {
    const keys: string[] = [];
    const answers: Array<() => unknown> = [
      () => { throw new TypeError('network'); },
      () => ({ ok: true, data: { balanceKRW: 1150000, replayed: true } }),
      () => ({ ok: true, data: { balanceKRW: 1200000 } }),
    ];
    authFetchMock.mockImplementation(async (url: string, init?: { body: string }) => {
      if (url === '/api/mood-data') return { ok: true, status: 200, json: async () => ({ ok: true, data: { clientId: 'mood', client: { name: 'MOOD', balanceKRW: 1100000 } } }) };
      const answer = answers[keys.length];
      keys.push(JSON.parse(init!.body).idempotencyKey);
      const json = answer();
      return { ok: true, status: 200, json: async () => json };
    });
    const press = async () => {
      await waitFor(() => expect(screen.getByPlaceholderText('예: 1100000')).toBeEnabled());
      fireEvent.change(screen.getByPlaceholderText('예: 1100000'), { target: { value: '50000' } });
      fireEvent.click(screen.getByRole('button', { name: '충전하기' }));
    };
    const first = render(<MoodTopupModal open onClose={vi.fn()} />);
    await press();
    await waitFor(() => expect(screen.getByText(/연결이 끊겨/)).toBeInTheDocument());
    first.unmount();
    render(<MoodTopupModal open onClose={vi.fn()} />);
    await press();
    await waitFor(() => expect(screen.getByText(/새로 들어온 돈이면/)).toBeInTheDocument());
    await press();
    await waitFor(() => expect(screen.getByText(/충전 완료/)).toBeInTheDocument());
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
