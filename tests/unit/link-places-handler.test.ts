/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * POST /api/link-places 끝점 (꼭 갈 곳 1차 A2, 2026-12-09). 바깥 요청 0 — fetch·LLM·네이버·Firestore 전부 가짜.
 * 어떤 경우에도 500 없음. POST 만, CORS 머리 없음. 운영에서 발효 전에는 닫힘(바깥 요청·LLM·IP 쓰기 0).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const state = vi.hoisted(() => ({ db: null as any, models: [] as any[], llmImpl: null as any, naverImpl: null as any }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('../../api/_shared/llm/index.js', () => ({
  createLlmModel: (config: any, ctx: any) => {
    const m = { config, ctx, generateContent: vi.fn((...a: any[]) => state.llmImpl(...a)) };
    state.models.push(m);
    return m;
  },
}));
vi.mock('../../api/_shared/naverLocalSearch.js', () => ({ searchNaverLocal: (...a: any[]) => state.naverImpl(...a) }));

import handler, { LINK_PLACES_OPEN_DATE, normalizeLinkPlacesBody } from '../../api/link-places.js';

const llmReturns = (places: unknown) => () => Promise.resolve({ response: { text: () => JSON.stringify({ places }) } });
const GWANGJANG = { name: 'Gwangjang Market', queryKo: '광장시장', area: '종로', evidence: 'bindaetteok at Gwangjang' };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

function makeRes(): any {
  const res: any = {
    statusCode: undefined, headers: {}, body: '',
    setHeader(k: string, v: string) { res.headers[k] = v; },
    writeHead(s: number, h?: any) { res.statusCode = s; if (h) Object.assign(res.headers, h); return res; },
    end(s?: string) { if (s !== undefined && s !== null) res.body = s; return res; },
  };
  return res;
}
let ipSeq = 0;
const req = (body: unknown, o: any = {}) => ({ method: 'POST', headers: { 'x-forwarded-for': o.ip || `10.0.0.${(ipSeq += 1)}` }, body, ...o });
async function call(r: any) {
  const res = makeRes();
  await handler(r, res);
  return { status: res.statusCode as number, body: res.body ? JSON.parse(res.body) : null, headers: res.headers as Record<string, string> };
}
const hasCors = (h: Record<string, string>) => Object.keys(h).some((k) => k.toLowerCase().startsWith('access-control-'));
const rateDocs = async () => (await state.db.collection('link_places_rate_limits').get()).size;

let fetchFn: any;
const ENV_KEYS = ['VERCEL_ENV', 'LLM_DAILY_CALL_LIMIT', 'INSTAGRAM_OEMBED_TOKEN'];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  state.db = createFakeFirestore();
  state.models = [];
  state.llmImpl = llmReturns([GWANGJANG]);
  state.naverImpl = async () => [{ title: '광장시장', address: '서울특별시 종로구 창경궁로 88', roadAddress: '서울특별시 종로구 창경궁로 88', category: '시장', lat: 37.57, lng: 126.9996 }];
  fetchFn = vi.fn(async () => json({ title: 'Gwangjang Market bindaetteok' }));
  vi.stubGlobal('fetch', fetchFn);
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
});

describe('POST 만, CORS 머리 없음', () => {
  it('GET → 405, Access-Control-* 머리 없음', async () => {
    const r = await call({ method: 'GET', headers: {}, query: {} });
    expect(r.status).toBe(405);
    expect(hasCors(r.headers)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it('OPTIONS → 405 (다른 사이트용 사전 요청을 받지 않는다)', async () => {
    expect((await call({ method: 'OPTIONS', headers: {} })).status).toBe(405);
  });
  it('정상 POST(유튜브) → 200 ok, CORS 머리 없음, oEmbed 1번', async () => {
    const r = await call(req({ url: 'https://youtu.be/abc', cities: ['seoul'], language: 'en' }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', kind: 'youtube' });
    expect(r.body.places[0]).toMatchObject({ name: 'Gwangjang Market', nameKo: '광장시장', inTripCity: true });
    expect(['naver', 'our_data']).toContain(r.body.places[0].source); // 실제 우리 자료에 광장시장이 있으면 our_data
    expect(hasCors(r.headers)).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('횟수·장부·LLM 실패', () => {
  it('같은 IP 21번째 요청 → 429 rate_limited + Retry-After', async () => {
    const ip = '203.0.113.7';
    for (let i = 0; i < 20; i += 1) expect((await call(req({ text: '광장시장 빈대떡', cities: ['seoul'] }, { ip }))).status).toBe(200);
    const r = await call(req({ text: '광장시장 빈대떡', cities: ['seoul'] }, { ip }));
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ status: 'rate_limited', code: 'RATE_LIMITED', places: [] });
    expect(Number(r.headers['Retry-After'])).toBeGreaterThan(0);
  });

  it.each([
    ['끄는 스위치', { code: 'LLM_DISABLED', statusCode: 503 }],
    ['장부 100 넘음', { code: 'LLM_DAILY_LIMIT', statusCode: 503 }],
    ['LLM 오류', {}],
  ])('%s → 503 unavailable', async (_l, extra) => {
    state.llmImpl = () => Promise.reject(Object.assign(new Error('blocked'), extra));
    const r = await call(req({ text: '광장시장 빈대떡', cities: ['seoul'] }));
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ status: 'unavailable', places: [] });
  });

  it('가짜 LLM 이 끝내 답하지 않음 → 6초(다시 시도까지 합친 전체 마감) 뒤 503, 중단 신호가 간다', async () => {
    vi.useFakeTimers();
    state.llmImpl = () => new Promise(() => {});
    let done = false;
    const p = call(req({ text: '광장시장 빈대떡', cities: ['seoul'] })).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(5999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(r.status).toBe(503);
    const opts = state.models[0].generateContent.mock.calls[0][1];
    expect(opts.signal.aborted).toBe(true);
  });

  it('LLM 을 부를 때 ledger=link, timeoutMs=6000, 하루 상한 ≤ 100, 역할은 main·block 아님', async () => {
    for (const [envVal, want] of [[undefined, '100'], ['50', '50'], ['500', '100'], ['abc', '100']] as const) {
      state.models = [];
      if (envVal === undefined) delete process.env.LLM_DAILY_CALL_LIMIT; else process.env.LLM_DAILY_CALL_LIMIT = envVal;
      await call(req({ text: '광장시장 빈대떡', cities: ['seoul'] }));
      const { ctx } = state.models[0];
      expect(ctx.ledger).toBe('link');
      expect(ctx.timeoutMs).toBe(6000);
      expect(ctx.env.LLM_DAILY_CALL_LIMIT).toBe(want);
      expect(['main', 'block']).not.toContain(ctx.role);
      expect(ctx.role).toBe('classifier');
    }
  });

  it('search 장부 0번 — translator.js 를 안 부른다(소스)', () => {
    for (const f of ['api/link-places.js', 'api/_shared/linkPlaceMatch.js']) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect(src).not.toMatch(/import[^;]*translator/);
      expect(src).not.toMatch(/ledger:\s*'search'/);
    }
  });
});

describe('500 없음 · 입력 상한', () => {
  it.each([['글자', 'garbage{'], ['null', null], ['배열', [1, 2]], ['숫자', 7], ['undefined', undefined], ['깨진 칸', { url: 5, text: {}, cities: 'seoul', language: [] }]])(
    '본문이 %s → 500 아님(200 not_found)', async (_l, body) => {
      const r = await call(req(body));
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ status: 'not_found', places: [] });
    },
  );

  it('네이버 쪽이 던져도 500 아님 → 503', async () => {
    state.naverImpl = () => { throw new Error('boom'); };
    expect((await call(req({ text: '광장시장 빈대떡', cities: ['seoul'] }))).status).toBe(503);
  });

  it('허용 밖 주소 → 200 unsupported, 바깥 요청 0·LLM 0', async () => {
    for (const url of ['https://evil.com/x', 'http://www.tiktok.com/@a/video/1', 'https://127.0.0.1/']) {
      const r = await call(req({ url, cities: ['seoul'] }));
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ status: 'unsupported', places: [] });
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(state.models).toHaveLength(0);
  });

  it('글을 못 얻었고 text 도 없음 → not_found + kind (틱톡: title 없는 oEmbed)', async () => {
    fetchFn.mockImplementation(async () => json({ html: '<blockquote/>', embed_type: 'video' }));
    const r = await call(req({ url: 'https://www.tiktok.com/@a/video/1', cities: ['seoul'] }));
    expect(r.body).toEqual({ status: 'not_found', kind: 'tiktok', places: [] });
    expect(state.models).toHaveLength(0);
  });

  it('인스타(토큰 없음) → 바깥 요청 0, not_found + kind', async () => {
    const r = await call(req({ url: 'https://www.instagram.com/reel/abc/?igsh=Q', cities: ['seoul'] }));
    expect(r.body).toEqual({ status: 'not_found', kind: 'instagram', places: [] });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('text 를 같이 보내면 링크를 다시 읽지 않고 그 글로 찾는다', async () => {
    const r = await call(req({ url: 'https://www.tiktok.com/@a/video/1', text: '광장시장 빈대떡 맛집', cities: ['seoul'] }));
    expect(r.body).toMatchObject({ status: 'ok', kind: 'tiktok' });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(state.models[0].generateContent.mock.calls[0][0]).toContain('광장시장 빈대떡 맛집');
  });

  it('주소 꼴이 아닌 url 칸 = 가게 이름 → 글로 찾는다', async () => {
    const r = await call(req({ url: 'Wolsongjeong', cities: ['seoul'] }));
    expect(r.status).toBe(200);
    expect(state.models[0].generateContent.mock.calls[0][0]).toContain('Wolsongjeong');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('text 5000자 → 2000자만 LLM 에 간다, cities 9개 → 앞 5개, language 가 4개 밖 → en', async () => {
    const text = 'x'.repeat(1998) + 'MARK_' + 'y'.repeat(2997);
    await call(req({ text, cities: ['busan'] }));
    const prompt: string = state.models[0].generateContent.mock.calls[0][0];
    expect(prompt).toContain(`${'x'.repeat(1998)}MA\n`);
    expect(prompt).not.toContain('MARK_');
    expect(prompt).not.toContain('yy');
    const n = normalizeLinkPlacesBody({ text, cities: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], language: 'fr' });
    expect(n.text).toHaveLength(2000);
    expect(n.cities).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(n.language).toBe('en');
    expect(normalizeLinkPlacesBody({ language: 'ja' }).language).toBe('ja');
    expect(normalizeLinkPlacesBody({ url: 'Onion: Anguk' })).toMatchObject({ url: '', text: 'Onion: Anguk' });
    expect(normalizeLinkPlacesBody({ url: 'youtu.be/abc' }).url).toBe('https://youtu.be/abc');
    expect(normalizeLinkPlacesBody({ url: 'https://youtu.be/abc', text: 'a' })).toMatchObject({ text: '' }); // 2자 미만 글은 없는 것으로
    // 6번째 도시(seoul)는 버려진다 → 서울 장소가 여행 도시 밖으로 나온다
    const r = await call(req({ text: '광장시장', cities: ['busan', 'daegu', 'jeju', 'gyeongju', 'jeonju', 'seoul'] }));
    expect(r.body.places[0].inTripCity).toBe(false);
  });

  it('로그로 넘어간 글자 어디에도 요청 주소와 캡션·붙여 넣은 글이 없다', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: any[]) => { logs.push(a.map(String).join(' ')); });
    fetchFn.mockImplementation(async () => json({ title: 'CAPTION_SECRET 광장시장' }));
    await call(req({ url: 'https://youtu.be/SECRETVID?si=TRACKTOKEN', cities: ['seoul'] }));
    await call(req({ text: 'PASTED_SECRET 광장시장', cities: ['seoul'] }));
    state.llmImpl = () => Promise.reject(new Error('fail with PASTED_SECRET2'));
    await call(req({ text: 'PASTED_SECRET2 광장시장', cities: ['seoul'] }));
    const all = logs.join('\n');
    for (const s of ['SECRETVID', 'TRACKTOKEN', 'youtu.be', 'CAPTION_SECRET', 'PASTED_SECRET', '광장시장']) expect(all).not.toContain(s);
  });
});

describe('발효일 스위치 (운영에서만, 한국 시각 0시)', () => {
  const prevDay = (() => { const d = new Date(`${LINK_PLACES_OPEN_DATE}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();

  it('운영 + 발효 전날 23:59(한국) → 503, 바깥 요청 0·LLM 0·IP 모음 쓰기 0', async () => {
    process.env.VERCEL_ENV = 'production';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${prevDay}T14:59:59Z`));
    const r = await call(req({ url: 'https://youtu.be/abc', cities: ['seoul'] }));
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ status: 'unavailable', places: [] });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(state.models).toHaveLength(0);
    expect(await rateDocs()).toBe(0);
  });

  it('운영 + 발효일 00:00(한국) → 열림', async () => {
    process.env.VERCEL_ENV = 'production';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${prevDay}T15:00:00Z`));
    const r = await call(req({ url: 'https://youtu.be/abc', cities: ['seoul'] }));
    expect(r.status).toBe(200);
    expect(await rateDocs()).toBe(1);
  });

  // 2026-12-17 판(운영자 2026-12-13): 글자 그대로 적은 경계 — 날짜 상수가 바뀌면 이 시험이 먼저 떨어진다.
  it('운영: 2026-12-16 23:59:59(한국) → 503, 2026-12-17 00:00(한국) → 열림', async () => {
    process.env.VERCEL_ENV = 'production';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T23:59:59+09:00'));
    const before = await call(req({ url: 'https://youtu.be/abc', cities: ['seoul'] }));
    expect(before.status).toBe(503);
    expect(fetchFn).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-12-17T00:00:00+09:00'));
    expect((await call(req({ url: 'https://youtu.be/abc', cities: ['seoul'] }))).status).toBe(200);
  });

  it('미리보기·dev → 날짜와 상관없이 열림', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    for (const env of ['preview', 'development', undefined]) {
      if (env === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = env;
      expect((await call(req({ text: '광장시장', cities: ['seoul'] }))).status).toBe(200);
    }
  });

  it('LINK_PLACES_OPEN_DATE 는 글자 그대로 적은 날짜(YYYY-MM-DD)', () => {
    expect(LINK_PLACES_OPEN_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('서버 LINK_PLACES_OPEN_DATE = 화면 src/pages/privacyVersions.ts 의 LINK_PLACES_OPEN_DATE', async () => {
    const screenSide = await import('../../src/pages/privacyVersions');
    expect(screenSide.LINK_PLACES_OPEN_DATE).toBe(LINK_PLACES_OPEN_DATE);
  });
});
