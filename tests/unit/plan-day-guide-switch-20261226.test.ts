/** 하루 안내 스위치(2026-12-26): 기본 꺼짐, 못 읽으면 꺼짐, 화면은 오류와 3초 넘김을 모두 꺼짐으로 본다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ preview: false, get: null as null | (() => Promise<unknown>), dbThrows: false, admin: null as null | (() => unknown), adminAsked: 0 }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: vi.fn() }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => { env.adminAsked += 1; return env.admin ? env.admin() : { ok: false, status: 401 }; } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  isIsolatedPreview: () => env.preview,
  initAdminDb: () => {
    if (env.dbThrows) throw new Error('no db');
    return env.get ? { collection: () => ({ doc: () => ({ get: env.get }) }) } : null;
  },
}));
import handler from '../../api/plan-guide.js';
import { RUNTIME_FLAG_KEYS } from '../../api/_shared/runtime-flags.js';
import { readGuideSwitch, resetGuideSwitch } from '../../src/pages/PlanDetailPage/guide/useGuideSwitch';

const flags = (data: unknown) => { env.get = async () => ({ exists: true, data: () => data }); };
async function call(method = 'GET', url = '/api/plan-guide') {
  let status = 0; let body = ''; let headers: Record<string, string> = {};
  await handler({ method, url, headers: {} } as never, { writeHead: (s: number, h: Record<string, string>) => { status = s; headers = h; }, end: (b: string) => { body = b; } } as never);
  return { status, json: JSON.parse(body), cache: headers['Cache-Control'] };
}

beforeEach(() => {
  env.preview = false; env.get = null; env.dbThrows = false; env.admin = null; env.adminAsked = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); resetGuideSwitch(); });

describe('GET /api/plan-guide', () => {
  it('조종석에 한국어 이름과 설명이 있고 기본은 꺼짐이다', () => {
    expect(RUNTIME_FLAG_KEYS.plan_day_guide_enabled).toMatchObject({ label: '손님 플랜 새 화면 (하루 안내)', default: false });
    expect(RUNTIME_FLAG_KEYS.plan_day_guide_enabled.desc).toContain('읽기 실패 시 꺼짐');
  });

  it('켜진 때만 200 { open: true }', async () => {
    flags({ plan_day_guide_enabled: true });
    expect(await call()).toEqual({ status: 200, json: { open: true }, cache: 'public, max-age=60, s-maxage=60' });
    for (const off of [{}, { plan_day_guide_enabled: false }, { plan_day_guide_enabled: 'true' }, { food_map_enabled: true }]) {
      flags(off);
      expect(await call()).toMatchObject({ status: 404, json: { ok: false, code: 'NOT_OPEN' } });
    }
  });

  it('데이터베이스가 없거나 읽기가 실패하면 꺼짐이다', async () => {
    expect((await call()).status).toBe(404);
    env.get = async () => { throw new Error('boom'); };
    expect((await call()).status).toBe(404);
    env.dbThrows = true;
    expect((await call()).status).toBe(404);
  });

  it('미리보기 배포에서는 늘 열리고, GET 만 받는다', async () => {
    env.preview = true; env.dbThrows = true;
    expect((await call()).status).toBe(200);
    expect(await call('POST')).toEqual({ status: 405, json: { ok: false, code: 'METHOD_NOT_ALLOWED' }, cache: 'no-store' });
  });
});

describe('GET /api/plan-guide?mine=1: 손님께 켜기 전에 운영자 본인만', () => {
  const MINE = '/api/plan-guide?mine=1';
  const closed = { status: 404, json: { ok: false, code: 'NOT_OPEN' }, cache: 'private, no-store' };
  beforeEach(() => { vi.stubEnv('ADMIN_EMAIL', 'Me@Example.com'); });

  it('스위치가 꺼져 있어도 본인이면 열리고, 그 답은 저장하지 않는다', async () => {
    flags({ plan_day_guide_enabled: false });
    env.admin = () => ({ ok: true, email: 'me@example.com', uid: 'u' });
    expect(await call('GET', MINE)).toEqual({ status: 200, json: { open: true }, cache: 'private, no-store' });
    // 본인이 본 뒤에도 손님이 묻는 주소는 그대로 닫혀 있다.
    env.adminAsked = 0;
    expect((await call()).status).toBe(404);
    expect(env.adminAsked).toBe(0);
  });

  it.each([
    ['로그인 안 함', () => ({ ok: false, status: 401 })],
    ['손님 계정', () => ({ ok: false, status: 403 })],
    ['관리 역할만 받은 다른 계정', () => ({ ok: true, email: 'staff@example.com', uid: 's' })],
    ['확인하다 던짐', () => { throw new Error('auth down'); }],
  ])('%s 이면 닫혀 있다', async (_name, admin) => {
    env.admin = admin;
    expect(await call('GET', MINE)).toEqual(closed);
  });

  it('이상한 주소는 던지지 않고 모두가 묻는 길로 답한다', async () => {
    env.admin = () => ({ ok: true, email: 'me@example.com', uid: 'u' });
    for (const url of ['http://[', '/api/plan-guide?mine=01', '/api/plan-guide?Mine=1', '']) expect((await call('GET', url)).status).toBe(404);
    expect(env.adminAsked).toBe(0);
  });

  it('운영자 메일이 정해져 있지 않으면 아무에게도 열지 않는다', async () => {
    vi.stubEnv('ADMIN_EMAIL', ''); vi.stubEnv('VITE_ADMIN_EMAIL', '');
    env.admin = () => ({ ok: true, email: '', uid: 'u' });
    expect(await call('GET', MINE)).toEqual(closed);
  });
});

describe('화면이 묻는 법', () => {
  const answer = (status: number, body: unknown) => vi.fn(async () => ({ status, json: async () => body }));

  it('한 번만 묻고 첫 답을 다시 쓴다', async () => {
    const fetcher = answer(200, { open: true });
    vi.stubGlobal('fetch', fetcher);
    expect(await Promise.all([readGuideSwitch(), readGuideSwitch()])).toEqual([true, true]);
    expect(await readGuideSwitch()).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/api/plan-guide', expect.anything());
  });

  it('1분이 지나면 다시 묻는다: 끈 뒤에 옛 답으로 열리지 않게', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', answer(200, { open: true }));
    expect(await readGuideSwitch()).toBe(true);
    vi.stubGlobal('fetch', answer(404, { ok: false }));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(await readGuideSwitch()).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await readGuideSwitch()).toBe(false);
  });

  it.each([
    ['404', answer(404, { ok: false })], ['다른 모양', answer(200, { open: 'yes' })], ['빈 답', answer(200, null)],
    ['HTML', vi.fn(async () => ({ status: 200, json: async () => { throw new SyntaxError('<'); } }))],
    ['인터넷 없음', vi.fn(async () => { throw new TypeError('offline'); })],
    ['바로 던짐', vi.fn(() => { throw new Error('sync'); })],
  ])('%s 이면 false 이고 던지지 않는다', async (_name, fetcher) => {
    vi.stubGlobal('fetch', fetcher);
    expect(await readGuideSwitch()).toBe(false);
  });

  it('3초 안에 답이 없으면 false 이고 요청을 끊는다', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => { signal = init.signal as AbortSignal; return new Promise(() => {}); }));
    const asked = readGuideSwitch();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await asked).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it('개발 서버의 ?guide=1 은 묻지 않고 켠다', async () => {
    const fetcher = answer(404, {});
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('window', { location: { search: '?localPlan=sample&guide=1' } });
    expect(await readGuideSwitch()).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
