// @vitest-environment jsdom
// 투어 가능한 날(짧게 보기): 저장이 20초를 넘겨 늦게 끝나도, 옛 달력을 지금 것처럼 보이지 않는다.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetJobs } from '@/lib/jobs';

void React;
const state = vi.hoisted(() => ({ month: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('@/hooks/useAuth', () => { const user = { getIdToken: async () => 't' }; return { useAuth: () => ({ user }) }; });
vi.mock('@/lib/tour-availability-store', () => ({ fetchMonthAvailability: state.month, setAvailability: state.save }));
vi.mock('firebase/firestore', () => ({ getDocs: vi.fn(), onSnapshot: vi.fn(), collection: vi.fn(), query: vi.fn() }));
const { default: AdminTourAvailability } = await import('../../src/pages/AdminTourAvailability');

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-10T03:00:00Z') });
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); forgetJobs(); vi.useRealTimers(); vi.restoreAllMocks(); });
const rest = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const day = (word: string) => screen.getByRole('button', { name: `12월 28일 ${word}` });
const shutDay = new Map([['2026-12-28', { tourId: 't', date: '2026-12-28', status: 'blackout' }]]);

it('늦게 끝난 저장은, 그 뒤에 시작한 읽기가 될 때까지 그날을 모르는 날로 둔다', async () => {
  let finish: () => void = () => undefined;
  state.save.mockImplementation(() => new Promise<void>((next) => { finish = next; }));
  state.month.mockResolvedValue(new Map());
  render(<MemoryRouter initialEntries={['/x?view=short']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  fireEvent.click(day('가능'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '쉬는 날' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '이대로 바꾸기' }));
  await rest(20_500);
  expect(screen.getByRole('alert').textContent).toContain('저장됐는지 답을 못 받았어요');
  expect(day('모름')).toBeDisabled();
  expect(document.body.textContent).toContain('저장됐는지 모르는 날이 1일');
  expect(document.body.textContent).not.toContain('모든 날에 예약을 받아요');
  // 늦게 됐는데 다시 읽기는 끊겼다
  state.month.mockRejectedValue(new Error('unavailable'));
  await act(async () => { finish(); await vi.advanceTimersByTimeAsync(10); });
  expect(day('모름')).toBeDisabled();
  // 다시 읽으면 바뀐 것이 보인다
  state.month.mockResolvedValue(shutDay);
  fireEvent.click(screen.getAllByRole('button', { name: '다시 읽기' })[0]);
  await rest(10);
  expect(day('쉬는 날')).toBeEnabled();
  expect(state.save).toHaveBeenCalledTimes(1);
});

it('제때 끝난 저장은 바로 보인다', async () => {
  state.save.mockResolvedValue(undefined);
  state.month.mockResolvedValueOnce(new Map()).mockResolvedValue(shutDay);
  render(<MemoryRouter initialEntries={['/x?view=short']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  fireEvent.click(day('가능'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '쉬는 날' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '이대로 바꾸기' }));
  await rest(100);
  expect(document.querySelector('.cg-stamp')?.textContent).toBe('쉬는 날');
  await rest(3000);
  expect(day('쉬는 날')).toBeEnabled();
});
