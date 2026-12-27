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
  expect(document.body.textContent).toContain('다시 읽어야 할 날이 1일');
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

it('이틀을 연달아 바꿔도, 먼저 시작한 읽기의 늦은 답이 새 달력을 덮지 않는다', async () => {
  const saves: (() => void)[] = [];
  const reads: ((days: Map<string, object>) => void)[] = [];
  state.save.mockImplementation(() => new Promise<void>((next) => { saves.push(next); }));
  state.month.mockResolvedValue(new Map());
  render(<MemoryRouter initialEntries={['/x?view=short']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  const change = (name: RegExp, word: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: word }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '이대로 바꾸기' }));
  };
  change(/^12월 28일/, '쉬는 날');
  await rest(20_500);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
  await rest(100);
  // 여기서부터 달력 읽기의 답을 손으로 준다
  state.month.mockImplementation(() => new Promise((next) => { reads.push(next); }));
  change(/^12월 29일/, '만석');
  await act(async () => { saves[1](); await vi.advanceTimersByTimeAsync(10); });
  const old = reads.length;
  expect(old).toBeGreaterThan(0);
  await act(async () => { saves[0](); await vi.advanceTimersByTimeAsync(10); });
  expect(reads.length).toBeGreaterThan(old);
  const both = new Map([...shutDay, ['2026-12-29', { tourId: 't', date: '2026-12-29', status: 'fully_booked' }]]);
  await act(async () => { reads[reads.length - 1](both); await vi.advanceTimersByTimeAsync(10); });
  expect(day('쉬는 날')).toBeEnabled();
  await act(async () => { for (const answer of reads.slice(0, -1)) answer(new Map([['2026-12-29', both.get('2026-12-29')!]])); await vi.advanceTimersByTimeAsync(10); });
  expect(day('쉬는 날')).toBeEnabled();
});

it('긴 화면에서 저장하는 사이 다음 달로 넘어가도 그 달이 읽힌다', async () => {
  let finish: () => void = () => undefined;
  const reads: { month: string; answer: (days: Map<string, object>) => void }[] = [];
  state.save.mockImplementation(() => new Promise<void>((next) => { finish = next; }));
  state.month.mockResolvedValue(new Map());
  render(<MemoryRouter initialEntries={['/x?view=long']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  state.month.mockImplementation((_tour: string, month: string) => new Promise((answer) => { reads.push({ month, answer }); }));
  fireEvent.click(screen.getByRole('button', { name: '28 가능' }));
  fireEvent.click(screen.getByRole('button', { name: '→' }));
  await rest(10);
  expect(reads.map((read) => read.month)).toContain('2027-01');
  await act(async () => { finish(); await vi.advanceTimersByTimeAsync(10); });
  await act(async () => { for (const read of reads) read.answer(read.month === '2027-01' ? new Map([['2027-01-05', { tourId: 't', date: '2027-01-05', status: 'blackout' }]]) : new Map()); await vi.advanceTimersByTimeAsync(10); });
  expect(screen.getByRole('button', { name: '5 휴업' })).toBeEnabled();
});

it('다른 달의 읽기가 늦게 실패해도 지금 달의 다시 읽기 단추가 남는다', async () => {
  let finish: () => void = () => undefined;
  const reads: { month: string; fail: (error: Error) => void }[] = [];
  state.save.mockImplementation(() => new Promise<void>((next) => { finish = next; }));
  state.month.mockResolvedValue(new Map());
  render(<MemoryRouter initialEntries={['/x?view=long']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  state.month.mockImplementation((_tour: string, month: string) => new Promise((_, fail) => { reads.push({ month, fail }); }));
  fireEvent.click(screen.getByRole('button', { name: '28 가능' }));
  fireEvent.click(screen.getByRole('button', { name: '→' }));
  await rest(10);
  await act(async () => { finish(); await vi.advanceTimersByTimeAsync(10); });
  const fail = async (month: string) => act(async () => { for (const read of reads.filter((item) => item.month === month)) read.fail(new Error('unavailable')); await vi.advanceTimersByTimeAsync(10); });
  await fail('2027-01');
  expect(screen.getByRole('button', { name: /다시 불러오기/ })).toBeTruthy();
  await fail('2026-12');
  expect(screen.getByRole('button', { name: /다시 불러오기/ })).toBeTruthy();
});

it('다시 온 달을 못 읽으면 앞서 읽은 달력을 지금 것처럼 두지 않는다', async () => {
  state.month.mockResolvedValue(new Map());
  render(<MemoryRouter initialEntries={['/x?view=long']}><AdminTourAvailability /></MemoryRouter>);
  await rest();
  state.month.mockRejectedValue(new Error('unavailable'));
  fireEvent.click(screen.getByRole('button', { name: '→' }));
  await rest(10);
  fireEvent.click(screen.getByRole('button', { name: '←' }));
  await rest(10);
  expect(screen.getByRole('button', { name: /다시 불러오기/ })).toBeTruthy();
  expect((screen.getByRole('button', { name: /^28/ }) as HTMLButtonElement).disabled).toBe(true);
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
