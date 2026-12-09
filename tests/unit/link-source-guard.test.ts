/* eslint-disable @typescript-eslint/no-explicit-any -- 가짜 fetch 스캐폴딩. */
/**
 * 링크 읽기와 주소 안전 검사 (꼭 갈 곳 1차 A1, 2026-12-09).
 * 바깥 요청 0 — fetch 는 전부 가짜. 틱톡 oEmbed 는 2026-11 부터 title 을 안 준다(07b) → null 이 정상.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { classifyLinkUrl, fetchLinkInfo, LINK_LIMITS } from '../../api/_shared/linkSource.js';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const redirect = (loc?: string, status = 302) => new Response(null, { status, headers: loc ? { location: loc } : {} });

function fakeFetch(handler: (url: string, init: any) => Response | Promise<Response>) {
  const fn = vi.fn(async (url: string, init: any) => handler(String(url), init));
  return fn;
}
const link = (raw: string) => {
  const c = classifyLinkUrl(raw);
  if (!c) throw new Error(`test link rejected: ${raw}`);
  return c;
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('classifyLinkUrl — 허용 (폰 공유 호스트 포함)', () => {
  it.each([
    ['https://www.tiktok.com/@coco/video/123', 'tiktok'],
    ['https://vm.tiktok.com/ZMabc/', 'tiktok'],
    ['https://vt.tiktok.com/ZSabc/', 'tiktok'],
    ['https://m.tiktok.com/v/123.html', 'tiktok'],
    ['https://www.youtube.com/watch?v=abc', 'youtube'],
    ['https://youtube.com/shorts/abc', 'youtube'],
    ['https://m.youtube.com/watch?v=abc', 'youtube'],
    ['https://youtu.be/abc', 'youtube'],
    ['https://www.instagram.com/reel/abc/', 'instagram'],
    ['https://instagram.com/p/abc/', 'instagram'],
    ['https://maps.app.goo.gl/abc123', 'google_maps'],
    ['https://www.google.com/maps/place/X/@37.5,127.0,17z', 'google_maps'],
    ['https://www.google.com/maps?q=x', 'google_maps'],
    ['  https://youtu.be/abc  ', 'youtube'],
  ])('%s → %s', (raw, kind) => {
    expect(classifyLinkUrl(raw)?.kind).toBe(kind);
  });
});

describe('classifyLinkUrl — 거절', () => {
  it.each([
    'http://www.tiktok.com/@a/video/1',
    'https://evil.com/x',
    'https://tiktok.com.evil.com/x',
    'https://evil.com/?u=tiktok.com',
    'https://127.0.0.1/x',
    'https://2130706433/x',
    'https://[::1]/x',
    'https://localhost/x',
    'https://user@www.tiktok.com/x',
    'https://user:pw@www.youtube.com/x',
    'https://www.tiktok.com:8443/@a/video/1',
    'https://www.tiktok.com./@a/video/1',
    'https://www.google.com\\maps/place/X/@37.5,127.0',
    'https://www.google.com/maps/../url?q=https://evil.com',
    'https://www.google.com/mapsevil',
    'https://www.google.com/url?q=https://www.google.com/maps',
    'https://maps.google.com.evil.com/maps',
    'javascript:alert(1)',
    'not a url',
    '',
    `https://www.youtube.com/watch?v=${'a'.repeat(2000)}`,
  ])('%s → null', (raw) => {
    expect(classifyLinkUrl(raw)).toBeNull();
  });

  it('글자가 아니면 null — 던지지 않는다', () => {
    for (const v of [null, undefined, 1, {}, [], true]) expect(classifyLinkUrl(v as any)).toBeNull();
  });

  it('주소 2000자 상한', () => {
    expect(LINK_LIMITS.maxUrlLength).toBe(2000);
    const base = 'https://youtu.be/';
    expect(classifyLinkUrl(base + 'a'.repeat(2000 - base.length))).not.toBeNull();
    expect(classifyLinkUrl(base + 'a'.repeat(2001 - base.length))).toBeNull();
  });
});

describe('classifyLinkUrl — 공유 추적 값을 뗀다 (igsh·si·_t·_r·utm_*)', () => {
  it.each([
    ['https://www.instagram.com/reel/abc/?igsh=xyz&utm_source=ig_web', 'https://www.instagram.com/reel/abc/'],
    ['https://youtu.be/abc?si=TRACK&t=30', 'https://youtu.be/abc?t=30'],
    ['https://www.tiktok.com/@a/video/1?_t=x&_r=1#frag', 'https://www.tiktok.com/@a/video/1'],
    ['https://www.youtube.com/watch?v=abc&utm_medium=share&UTM_CAMPAIGN=x', 'https://www.youtube.com/watch?v=abc'],
  ])('%s → %s', (raw, clean) => {
    expect(classifyLinkUrl(raw)?.url).toBe(clean);
  });
});

describe('fetchLinkInfo — oEmbed (손님 주소는 직접 열지 않는다)', () => {
  it('유튜브: oEmbed 1번, 제목 = 글, 추적 값 뗀 주소를 넘긴다, 자동 넘겨주기 끔', async () => {
    const f = fakeFetch(() => json({ title: 'Best tteokbokki in Mangwon', author_name: 'x' }));
    const r = await fetchLinkInfo(link('https://youtu.be/abc?si=TRACK'), { fetchImpl: f, env: {} });
    expect(r).toEqual({ text: 'Best tteokbokki in Mangwon' });
    expect(f).toHaveBeenCalledTimes(1);
    const u = new URL(f.mock.calls[0][0]);
    expect(u.origin + u.pathname).toBe('https://www.youtube.com/oembed');
    expect(u.searchParams.get('url')).toBe('https://youtu.be/abc');
    expect(f.mock.calls[0][1].redirect).toBe('manual');
  });

  it('틱톡: 제목 없는 응답 → null(오류 아님), 바깥 요청은 oEmbed 1번', async () => {
    const f = fakeFetch(() => json({ version: '1.0', type: 'video', html: '<blockquote/>', embed_product_id: '1', embed_type: 'video' }));
    const r = await fetchLinkInfo(link('https://www.tiktok.com/@a/video/1?_t=x'), { fetchImpl: f, env: {} });
    expect(r).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    const u = new URL(f.mock.calls[0][0]);
    expect(u.origin + u.pathname).toBe('https://www.tiktok.com/oembed');
    expect(u.searchParams.get('url')).toBe('https://www.tiktok.com/@a/video/1');
  });

  it('틱톡: 제목이 다시 오면 그 글을 쓴다', async () => {
    const f = fakeFetch(() => json({ title: '성수 월송정 꼭 가세요' }));
    expect(await fetchLinkInfo(link('https://vm.tiktok.com/ZMabc/'), { fetchImpl: f, env: {} })).toEqual({ text: '성수 월송정 꼭 가세요' });
  });

  it('인스타: 토큰이 없으면 바깥 요청 0번, null(= 붙여 넣기 길)', async () => {
    const f = fakeFetch(() => json({ title: 'x' }));
    expect(await fetchLinkInfo(link('https://www.instagram.com/reel/abc/'), { fetchImpl: f, env: {} })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('인스타: 토큰이 있으면 메타 oEmbed 1번 — 같은 코드, 환경 변수만 다름. 로그에 토큰 없음', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: any[]) => { logs.push(a.join(' ')); });
    const f = fakeFetch(() => json({ title: 'Gwangjang Market bindaetteok' }));
    const r = await fetchLinkInfo(link('https://www.instagram.com/reel/abc/?igsh=Q'), { fetchImpl: f, env: { INSTAGRAM_OEMBED_TOKEN: 'SECRET-TOKEN-123' } });
    expect(r).toEqual({ text: 'Gwangjang Market bindaetteok' });
    expect(f).toHaveBeenCalledTimes(1);
    const u = new URL(f.mock.calls[0][0]);
    expect(u.hostname).toBe('graph.facebook.com');
    expect(u.pathname.endsWith('/instagram_oembed')).toBe(true);
    expect(u.searchParams.get('url')).toBe('https://www.instagram.com/reel/abc/');
    expect(logs.join('\n')).not.toContain('SECRET-TOKEN-123');
  });

  it('oEmbed 가 200 이 아니거나 JSON 이 아니면 null', async () => {
    expect(await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: fakeFetch(() => json({ title: 'x' }, 404)), env: {} })).toBeNull();
    expect(await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: fakeFetch(() => new Response('<html>')), env: {} })).toBeNull();
    expect(await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: fakeFetch(() => redirect('https://evil.com/')), env: {} })).toBeNull();
  });

  it('응답이 64KB 를 넘으면 흘려 읽다가 끊고 null', async () => {
    expect(LINK_LIMITS.maxResponseBytes).toBe(64 * 1024);
    const f = fakeFetch(() => json({ title: 'x'.repeat(70 * 1024) }));
    expect(await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: f, env: {} })).toBeNull();
    const ok = fakeFetch(() => json({ title: 'y'.repeat(60 * 1024) }));
    expect((await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: ok, env: {} }))?.text.length).toBeGreaterThan(0);
  });

  it('fetch 가 던져도 던지지 않고 null', async () => {
    const f = fakeFetch(() => { throw new Error('network down'); });
    expect(await fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: f, env: {} })).toBeNull();
  });
});

describe('fetchLinkInfo — 5초는 넘겨주기 전체를 합친 시간 (중단 신호 하나)', () => {
  const hang = (_u: string, init: any) => new Promise<Response>((_res, rej) => {
    init.signal.addEventListener('abort', () => rej(new Error('aborted')));
  });

  it('답이 없으면 5초에 null, 그 전에는 기다린다. 중단 신호가 fetch 에 간다', async () => {
    vi.useFakeTimers();
    const f = fakeFetch(hang);
    let done = false;
    const p = fetchLinkInfo(link('https://youtu.be/abc'), { fetchImpl: f, env: {} }).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBeNull();
    expect(f.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('넘겨주기마다 2초 — 3번째 도중 5초가 차면 null', async () => {
    vi.useFakeTimers();
    let n = 0;
    const f = fakeFetch((_u, init) => new Promise<Response>((res, rej) => {
      n += 1;
      const t = setTimeout(() => res(redirect(`https://maps.app.goo.gl/hop${n}`)), 2000);
      init.signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')); });
    }));
    const p = fetchLinkInfo(link('https://maps.app.goo.gl/start'), { fetchImpl: f, env: {} });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toBeNull();
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe('fetchLinkInfo — 구글 지도', () => {
  const PLACE = 'https://www.google.com/maps/place/Gwangjang+Market/@37.5700,126.9990,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d37.5701!4d126.9997';

  it('긴 주소는 바깥 요청 0번 — 주소 글자에서 이름·좌표(!3d!4d 우선)', async () => {
    const f = fakeFetch(() => json({}));
    const r = await fetchLinkInfo(link(PLACE), { fetchImpl: f, env: {} });
    expect(r).toEqual({ text: 'Gwangjang Market', pin: { name: 'Gwangjang Market', lat: 37.5701, lng: 126.9997 } });
    expect(f).not.toHaveBeenCalled();
  });

  it('한글 이름(퍼센트 꼴)과 @좌표만 있는 주소', async () => {
    const r = await fetchLinkInfo(link('https://www.google.com/maps/place/%EA%B4%91%EC%9E%A5%EC%8B%9C%EC%9E%A5/@37.57,126.999,17z'), { fetchImpl: fakeFetch(() => json({})), env: {} });
    expect(r).toEqual({ text: '광장시장', pin: { name: '광장시장', lat: 37.57, lng: 126.999 } });
  });

  it('이름이 없는 주소 → null', async () => {
    expect(await fetchLinkInfo(link('https://www.google.com/maps/@37.57,126.99,15z'), { fetchImpl: fakeFetch(() => json({})), env: {} })).toBeNull();
  });

  it('짧은 주소 → 넘겨주기를 손으로 따라가 이름·좌표 (본문은 읽지 않는다)', async () => {
    const f = fakeFetch(() => redirect(PLACE));
    const r = await fetchLinkInfo(link('https://maps.app.goo.gl/abc'), { fetchImpl: f, env: {} });
    expect(r?.pin).toEqual({ name: 'Gwangjang Market', lat: 37.5701, lng: 126.9997 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1].redirect).toBe('manual');
  });

  it('상대 Location 은 지금 주소 기준으로 풀고 다시 허용 목록 검사', async () => {
    const f = fakeFetch((u) => (u.endsWith('/abc') ? redirect('/hop2') : redirect(PLACE)));
    const r = await fetchLinkInfo(link('https://maps.app.goo.gl/abc'), { fetchImpl: f, env: {} });
    expect(f.mock.calls[1][0]).toBe('https://maps.app.goo.gl/hop2');
    expect(r?.text).toBe('Gwangjang Market');
  });

  it.each([
    ['허용 목록 밖', 'https://evil.com/maps/place/X/@37.5,127.0'],
    ['http 로 내려감', 'http://www.google.com/maps/place/X/@37.5,127.0'],
    ['다른 종류(유튜브)', 'https://www.youtube.com/watch?v=x'],
    ['포트', 'https://www.google.com:8443/maps/place/X/@37.5,127.0'],
  ])('%s 로 넘겨주면 멈춘다 → null', async (_label, loc) => {
    const f = fakeFetch(() => redirect(loc));
    expect(await fetchLinkInfo(link('https://maps.app.goo.gl/abc'), { fetchImpl: f, env: {} })).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('Location 없는 3xx · 200 · 404 → null', async () => {
    for (const res of [() => redirect(undefined, 301), () => new Response('<html>'), () => new Response('', { status: 404 })]) {
      expect(await fetchLinkInfo(link('https://maps.app.goo.gl/abc'), { fetchImpl: fakeFetch(res), env: {} })).toBeNull();
    }
  });

  it('넘겨주기 3번까지는 따라가고, 4번째가 필요하면 멈춘다', async () => {
    expect(LINK_LIMITS.maxRedirects).toBe(3);
    const chain = (hops: number) => fakeFetch((u) => {
      const i = Number(u.match(/s(\d+)$/)?.[1] || 0);
      return redirect(i + 1 < hops ? `https://maps.app.goo.gl/s${i + 1}` : PLACE);
    });
    const three = chain(3);
    expect((await fetchLinkInfo(link('https://maps.app.goo.gl/s0'), { fetchImpl: three, env: {} }))?.text).toBe('Gwangjang Market');
    expect(three).toHaveBeenCalledTimes(3);
    const four = chain(4);
    expect(await fetchLinkInfo(link('https://maps.app.goo.gl/s0'), { fetchImpl: four, env: {} })).toBeNull();
    expect(four).toHaveBeenCalledTimes(3);
  });
});
