// @vitest-environment jsdom
// 시킨 일의 장부(lib/jobs)와 꾹 누르는 단추: 답을 못 받은 일은 창을 닫아도 잠겨 있고, 잠긴 단추는 누르던 중이라도 나가지 않는다.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HoldButton } from '@/components/glance/Feel';
import { forgetJobs, freeJob, runJob, SETTLE_MS } from '@/lib/jobs';

void React;
afterEach(() => { cleanup(); forgetJobs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('시킨 일의 장부', () => {
  it('하는 중이거나 됐는지 모르는 일은 다시 시키지 않는다', async () => {
    const work = vi.fn(async () => ({ ok: false, unsure: true }));
    const first = runJob('pay:1', work);
    expect(await runJob('pay:1', work)).toBeNull();
    await first;
    expect(await runJob('pay:1', work)).toBeNull();
    expect(work).toHaveBeenCalledTimes(1);
  });
  it('끊긴 지 1분이 지난 뒤에 읽은 것이라야 풀린다', async () => {
    await runJob('pay:1', async () => ({ ok: false, unsure: true }));
    expect(freeJob('pay:1', Date.now())).toBe(false);
    expect(freeJob('pay:1', Date.now() + SETTLE_MS + 1)).toBe(true);
    expect(await runJob('pay:1', async () => ({ ok: true }))).toEqual({ ok: true });
  });
  it('하다가 터진 일도 모르는 것으로 적고, 분명히 안 된 일은 바로 다시 할 수 있다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await runJob('a', async () => { throw new Error('x'); })).toMatchObject({ ok: false, unsure: true });
    expect(await runJob('a', async () => ({ ok: true }))).toBeNull();
    await runJob('b', async () => ({ ok: false, error: '안 됨' }));
    expect(await runJob('b', async () => ({ ok: true }))).toEqual({ ok: true });
  });
});

describe('꾹 누르는 단추', () => {
  it('누르는 사이에 잠기면 나가지 않는다', () => {
    vi.useFakeTimers();
    const done = vi.fn();
    const page = render(<HoldButton onDone={done}>환불</HoldButton>);
    fireEvent.pointerDown(screen.getByRole('button'), { button: 0 });
    act(() => { vi.advanceTimersByTime(500); });
    page.rerender(<HoldButton disabled onDone={done}>환불</HoldButton>);
    act(() => { vi.advanceTimersByTime(2000); });
    page.rerender(<HoldButton onDone={done}>환불</HoldButton>);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(done).not.toHaveBeenCalled();
  });
  it('손을 떼거나 화면이 손가락을 가져가면(스크롤) 처음으로 돌아간다', () => {
    vi.useFakeTimers();
    const done = vi.fn();
    render(<HoldButton onDone={done}>환불</HoldButton>);
    const button = screen.getByRole('button');
    fireEvent.pointerDown(button, { button: 0 });
    act(() => { vi.advanceTimersByTime(700); });
    fireEvent.pointerCancel(button);
    act(() => { vi.advanceTimersByTime(700); });
    expect(done).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { button: 0 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(done).toHaveBeenCalledTimes(1);
  });
});
