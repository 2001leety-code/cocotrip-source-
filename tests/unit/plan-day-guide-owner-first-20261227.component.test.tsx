/** 하루 안내를 운영자 본인에게만 먼저 여는 길(2026-12-27): 손님은 묻지도 않고, 로그인한 사람이 바뀌면 바로 닫힌다. */
// @vitest-environment jsdom
import { renderHook, waitFor, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ everyone: false, mine: null as null | (() => Promise<unknown>), asked: [] as string[] }));
vi.mock('../../src/lib/authFetch', () => ({
  authFetch: (url: string) => { net.asked.push(url); return net.mine ? net.mine() : Promise.resolve({ status: 404, json: async () => ({ ok: false }) }); },
}));
vi.mock('../../src/lib/admin', () => ({ isAdminEmail: (email: string | null) => email === 'me@example.com' }));
import { resetGuideSwitch, useGuideSwitch } from '../../src/pages/PlanDetailPage/guide/useGuideSwitch';

type Who = { uid: string; email: string | null } | null;
const me: Who = { uid: 'u-me', email: 'me@example.com' };
const guest: Who = { uid: 'u-guest', email: 'guest@example.com' };
const open = async () => ({ status: 200, json: async () => ({ open: true }) });
const show = (user: Who, own = true) => renderHook(({ who, own: mineToo }: { who: Who; own?: boolean }) => useGuideSwitch(who, mineToo !== false), { initialProps: { who: user, own } });

beforeEach(() => {
  net.everyone = false; net.mine = null; net.asked = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: net.everyone ? 200 : 404, json: async () => ({ open: net.everyone }) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); resetGuideSwitch(); });

describe('운영자 본인에게만 먼저 열기', () => {
  it('본인이면 새 화면이 열리고 로그인 표로 한 번 묻는다', async () => {
    net.mine = open;
    const { result } = show(me);
    await waitFor(() => expect(result.current).toBe(true));
    expect(net.asked).toEqual(['/api/plan-guide?mine=1']);
  });

  it.each([['손님', guest], ['로그인 안 한 사람', null], ['메일 없는 계정', { uid: 'u-x', email: null }]])('%s 은 옛 화면이고 따로 묻지 않는다', async (_name, who) => {
    net.mine = open;
    const { result } = show(who);
    await waitFor(() => expect(result.current).toBe(false));
    expect(net.asked).toEqual([]);
  });

  it('서버가 아니라고 하면 본인 메일이어도 옛 화면이다', async () => {
    const { result } = show(me);
    await waitFor(() => expect(net.asked).toHaveLength(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBe(false);
  });

  it('로그인이 늦게 확인되어도 열리고, 다른 사람으로 바뀌거나 로그아웃하면 바로 닫힌다', async () => {
    net.mine = open;
    const { result, rerender } = show(null);
    await waitFor(() => expect(result.current).toBe(false));
    rerender({ who: me });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ who: guest });
    expect(result.current).toBe(false);
    // 다시 로그인했는데 서버가 이번에는 아니라고 하면, 앞에서 받은 허락으로 열리지 않는다.
    rerender({ who: me });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ who: null });
    expect(result.current).toBe(false);
    net.mine = null; net.asked = [];
    rerender({ who: me });
    await waitFor(() => expect(net.asked).toHaveLength(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBe(false);
  });

  it('손님이 보내 준 플랜은 본인이어도 손님과 같은 화면이고 묻지 않는다', async () => {
    net.mine = open;
    const { result, rerender } = show(me, false);
    await waitFor(() => expect(result.current).toBe(false));
    expect(net.asked).toEqual([]);
    rerender({ who: me, own: true });
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('본인 확인이 10초를 넘기면 옛 화면이다', async () => {
    vi.useFakeTimers();
    net.mine = () => new Promise(() => {});
    const { result } = show(me);
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    expect(net.asked).toHaveLength(1);
    expect(result.current).toBe(false);
  });

  it('늦게 온 앞사람의 답은 다음 사람에게 쓰지 않는다', async () => {
    let answer: (value: unknown) => void = () => undefined;
    net.mine = () => new Promise((done) => { answer = done; });
    const { result, rerender } = show(me);
    await waitFor(() => expect(net.asked).toHaveLength(1));
    rerender({ who: guest });
    await act(async () => { answer({ status: 200, json: async () => ({ open: true }) }); await Promise.resolve(); });
    expect(result.current).toBe(false);
  });

  it('모두에게 켜진 뒤에는 따로 묻지 않고, 로그인이 바뀌어도 닫혔다 열리지 않는다', async () => {
    net.everyone = true;
    const { result, rerender } = show(null);
    await waitFor(() => expect(result.current).toBe(true));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    net.everyone = false; // 1분이 지난 뒤 로그인이 바뀌어도 다시 묻지 않는다.
    rerender({ who: me });
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(net.asked).toEqual([]);
  });
});
