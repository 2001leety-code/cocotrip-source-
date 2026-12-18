/**
 * 묶음 1 (2026-12-09) — 외국어 장소 검색어를 한글 검색어로 바꿔 네이버에 한 번 더 묻는다.
 * 운영에서 본 것: `Wolsongjeong`(en) → 경남 고성 식당 1건(찾던 곳 = 경북 울진 월송정).
 * 원인: 한글 색인(네이버 지역 검색)에 영어를 그대로 물었다. 번역은 결과에만 있었다.
 *
 * 잠금:
 *   A. handler — 언제 바꾸나(lang en/ja/zh + 한글 없음 + 영문 4자↑ 또는 한자·가나 2자↑) · 합치는 순서(한글 검색 먼저)
 *      · 같은 곳 1번 · 번역 전에 limit 으로 자르기 · 실패는 조용히 예전 결과 · lang=ko 는 그대로.
 *   B. toKoreanPlaceQuery — 답 검사(한 줄·한글 2자↑·40자↓·NONE 아님) · throw 없음 · 3초 · 메모리 캐시만(Firestore 안 씀).
 *   C. translatePlaceNames — 검색 1번의 결과 번역 = LLM 1번(번호 키 JSON) · 틀린 답(잘림·키 수 틀림·여러 줄·한글 남음)은 캐시에 안 감.
 *   D. handler — 결과 번역은 translatePlaceNames 1번(글 = 줄 × 4칸, 검색 전용 장부) · 응답 칸 그대로.
 * 실제 네이버·LLM 은 부르지 않는다(axios·llm 모킹).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type PlaceRow = { text: string; source: string; original: string };
type TranslateManyFn = (texts: string[], lang: string, opts?: { ledger?: string }) => Promise<PlaceRow[]>;

const axiosGetMock = vi.hoisted(() => vi.fn());
const toKoMock = vi.hoisted(() => vi.fn());
// 옛 한 글짜리 번역 — 처리기가 더는 이것을 부르지 않는지 보려고 모의에 남긴다.
const translateMock = vi.hoisted(() => vi.fn(async (text: string) => ({ text, source: 'original' })));
// 묶음 번역 — 처음 구현은 받은 글 그대로(mockReset 하면 이것으로 돌아온다).
const translateManyMock = vi.hoisted(() => vi.fn<TranslateManyFn>(
  async (texts) => texts.map((t) => ({ text: t, source: 'original', original: t }))));
const generateContentMock = vi.hoisted(() => vi.fn());
const createLlmMock = vi.hoisted(() => vi.fn<(cfg?: unknown, ctx?: Record<string, unknown>) => unknown>(
  () => ({ modelId: 'mock-model', generateContent: generateContentMock })));
const setCachedTranslationMock = vi.hoisted(() => vi.fn<
  (text: string, lang: string, translated: string, source: string, meta?: unknown) => Promise<void>>(async () => {}));
const getCachedTranslationMock = vi.hoisted(() => vi.fn<
  (text: string, lang: string) => Promise<{ translatedText: string; source: string } | null>>(async () => null));
const rateLimitMock = vi.hoisted(() => vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true })));
// 운영자 알림 — 진짜를 쓰면 DB 없음 → notify() 를 실제로 부른다. 처음 구현 = 바로 끝남(mockReset 하면 이것으로 돌아온다).
const alertMock = vi.hoisted(() => vi.fn<(args: Record<string, unknown>) => Promise<unknown>>(async () => ({ ok: true, alerted: true })));

vi.mock('axios', () => ({ default: { get: axiosGetMock } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => null }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({
  checkIpRateLimit: rateLimitMock,
  getClientIp: () => '1.2.3.4',
}));
// A·D 부분(handler)은 번역기를 통째로 모킹한다. B·C 부분은 vi.importActual 로 진짜 번역기를 쓰되 LLM·캐시만 모킹.
vi.mock('../../api/_shared/translator.js', () => ({
  translatePlaceName: translateMock,
  translatePlaceNames: translateManyMock,
  toKoreanPlaceQuery: toKoMock,
}));
vi.mock('../../api/_shared/llm/index.js', () => ({
  createLlmModel: createLlmMock,
  resolveLlmApiKey: () => 'test-key',
  resolveLlmModel: () => 'mock-model',
}));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordGeminiUsage: () => {} }));
vi.mock('../../api/_shared/place-translation-cache.js', () => ({
  getCachedTranslation: getCachedTranslationMock,
  setCachedTranslation: setCachedTranslationMock,
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: alertMock }));

// Vercel 요청 문맥(@vercel/functions 의 getContext 가 읽는 곳) — 시험마다 끝에 지운다.
const VERCEL_CTX = Symbol.for('@vercel/request-context');
const setVercelStore = (store: unknown) => { (globalThis as any)[VERCEL_CTX] = store; };
const setVercelContext = (ctx: unknown) => setVercelStore({ get: () => ctx });
const clearVercelContext = () => { delete (globalThis as any)[VERCEL_CTX]; };
// 약속이 ms 안에 끝나면 'returned', 아니면 'waited' — "기다리지 않는다"를 시험 시간 초과 없이 본다.
// 200ms: 바쁜 CI 에서도 마이크로태스크만 도는 길은 넉넉히 끝난다('returned' 쪽이 흔들리지 않게).
const returnsWithin = (p: Promise<unknown>, ms = 200) =>
  Promise.race([p.then(() => 'returned'), new Promise((r) => { setTimeout(() => r('waited'), ms); })]);

// 네이버 응답 한 줄 — 좌표는 현행 API 꼴(WGS84 × 1e7 정수).
const nv = (title: string, mapx: string, mapy: string, address = '') => ({
  title, address, roadAddress: address, category: '', telephone: '', mapx, mapy,
});
const ULJIN = nv('월송정', '1294640000', '367100000', '경상북도 울진군 평해읍 월송리'); // 맞는 곳
const GOSEONG = nv('월송 한정식', '1283200000', '349800000', '경상남도 고성군');      // 영어 검색이 준 엉뚱한 곳

function fakeRes() {
  const r: any = { statusCode: 0, headers: null, body: '' };
  r.writeHead = (code: number, headers: any) => { r.statusCode = code; r.headers = headers; return r; };
  r.end = (body?: string) => { r.body = body || ''; return r; };
  return r;
}

// 네이버 모킹: 검색어 → 결과 목록(또는 상태 숫자).
function naverReturns(byQuery: Record<string, any[] | number>) {
  axiosGetMock.mockImplementation(async (_url: string, opts: any) => {
    const v = byQuery[opts.params.query];
    if (typeof v === 'number') return { status: v, data: {} };
    return { status: 200, data: { items: v || [] } };
  });
}
const queriesSent = () => axiosGetMock.mock.calls.map((c: any) => c[1].params.query);

async function search(query: string, lang: string, limit = '10') {
  const handler = (await import('../../api/place-search.js')).default;
  const res = fakeRes();
  await handler({ method: 'GET', query: { query, limit, lang } }, res);
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

// handler 시험(A·D) 앞마다: 네이버 키·모의 초기화.
function resetHandlerMocks() {
  vi.unstubAllEnvs();
  vi.stubEnv('NAVER_CLIENT_ID', 'live-id');
  vi.stubEnv('NAVER_CLIENT_SECRET', 'live-secret');
  for (const k of ['NAVER_LOCAL_SEARCH_CLIENT_ID', 'NAVER_LOCAL_SEARCH_SECRET', 'NAVER_DEVELOPERS_CLIENT_ID',
    'NAVER_DEVELOPERS_SECRET', 'NCP_CLIENT_ID', 'NCP_CLIENT_SECRET']) vi.stubEnv(k, '');
  axiosGetMock.mockReset();
  toKoMock.mockReset();
  translateMock.mockClear();
  translateManyMock.mockReset(); // 처음 구현(받은 글 그대로)으로 되돌림
  vi.resetModules(); // 모듈 안 lastGoodSource 초기화
}

describe('A. place-search — 외국어 검색어를 한글로 바꿔 한 번 더 찾기', () => {
  beforeEach(resetHandlerMocks);

  it('1. Wolsongjeong(en) → 월송정으로 한 번 더 찾고 울진 월송정이 첫 줄, queryKo = 월송정', async () => {
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: [GOSEONG], 월송정: [ULJIN] });
    const { status, body } = await search('Wolsongjeong', 'en');
    expect(status).toBe(200);
    expect(toKoMock).toHaveBeenCalledTimes(1);
    expect(toKoMock).toHaveBeenCalledWith('Wolsongjeong');
    expect(queriesSent()).toEqual(['Wolsongjeong', '월송정']);
    expect(body.items.map((i: any) => i.originalName)).toEqual(['월송정', '월송 한정식']);
    expect(body.items[0].lat).toBeCloseTo(36.71, 2);
    expect(body.items[0].lng).toBeCloseTo(129.464, 2);
    expect(body.queryKo).toBe('월송정');
  });

  it('2. 월송정(ko) → 바꾸지 않음, 네이버 1번, 응답 칸은 items·lang 뿐', async () => {
    naverReturns({ 월송정: [ULJIN] });
    const { status, body } = await search('월송정', 'ko');
    expect(status).toBe(200);
    expect(toKoMock).not.toHaveBeenCalled();
    expect(queriesSent()).toEqual(['월송정']);
    expect(Object.keys(body)).toEqual(['items', 'lang']);
    expect(body.items).toHaveLength(1);
  });

  it('3. 불국사(en) — 한글이 든 검색어 → 바꾸지 않음', async () => {
    naverReturns({ 불국사: [ULJIN] });
    await search('불국사', 'en');
    expect(toKoMock).not.toHaveBeenCalled();
    expect(queriesSent()).toEqual(['불국사']);
  });

  it('4. Wolsongjeong(ko) — 한국어 화면 → 바꾸지 않음', async () => {
    naverReturns({ Wolsongjeong: [GOSEONG] });
    const { body } = await search('Wolsongjeong', 'ko');
    expect(toKoMock).not.toHaveBeenCalled();
    expect(queriesSent()).toEqual(['Wolsongjeong']);
    expect(body).not.toHaveProperty('queryKo');
  });

  it('5. 바꾸기 실패(null) → 네이버 1번, 200, 예전 결과', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Wolsongjeong: [GOSEONG] });
    const { status, body } = await search('Wolsongjeong', 'en');
    expect(status).toBe(200);
    expect(queriesSent()).toEqual(['Wolsongjeong']);
    expect(body.items.map((i: any) => i.originalName)).toEqual(['월송 한정식']);
    expect(body).not.toHaveProperty('queryKo');
  });

  it('6. 둘째 검색 실패(네이버 500) → 200, 예전 결과, queryKo 없음', async () => {
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: [GOSEONG], 월송정: 500 });
    const { status, body } = await search('Wolsongjeong', 'en');
    expect(status).toBe(200);
    expect(queriesSent()).toEqual(['Wolsongjeong', '월송정']);
    expect(body.items.map((i: any) => i.originalName)).toEqual(['월송 한정식']);
    expect(body).not.toHaveProperty('queryKo');
  });

  it('7. 두 검색에 같은 곳(이름+좌표) → 한 번만, 한글 검색 쪽 순서', async () => {
    const OTHER = nv('월송정 주차장', '1294650000', '367110000');
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: [GOSEONG, ULJIN], 월송정: [ULJIN, OTHER] });
    const { body } = await search('Wolsongjeong', 'en');
    expect(body.items.map((i: any) => i.originalName)).toEqual(['월송정', '월송정 주차장', '월송 한정식']);
  });

  it('8. 10건 + 10건, limit=10 → 10건(한글 검색 쪽 먼저), 번역은 자른 뒤 1번(글 40개 = 10줄 × 4칸)', async () => {
    const many = (prefix: string, base: number) => Array.from({ length: 10 }, (_, i) =>
      nv(`${prefix}${i}`, String(1270000000 + base + i * 1000), String(375000000 + base + i * 1000)));
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: many('영어', 500000), 월송정: many('한글', 0) });
    const { body } = await search('Wolsongjeong', 'en', '10');
    expect(body.items).toHaveLength(10);
    expect(body.items.every((i: any) => i.originalName.startsWith('한글'))).toBe(true);
    expect(translateManyMock).toHaveBeenCalledTimes(1);
    expect(translateManyMock.mock.calls[0][0]).toHaveLength(40);
  });

  it('9. Wol(영문 3자) → 바꾸지 않음', async () => {
    naverReturns({ Wol: [GOSEONG] });
    await search('Wol', 'en');
    expect(toKoMock).not.toHaveBeenCalled();
    expect(queriesSent()).toEqual(['Wol']);
  });

  it('9-1. 한자·가나 2자 이상(ja 景福宮, zh 明洞) → 바꾼다', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({});
    await search('景福宮', 'ja');
    await search('明洞', 'zh');
    expect(toKoMock.mock.calls.map((c: any) => c[0])).toEqual(['景福宮', '明洞']);
  });

  // 순서 잠금: 횟수 제한이 LLM·네이버보다 먼저다. 누가 한글 검색어 만들기를 제한 위로 올리면 여기서 깨진다.
  it('10. 횟수 제한(429)에 걸리면 한글 검색어 만들기(LLM)도 네이버도 부르지 않는다', async () => {
    rateLimitMock.mockResolvedValueOnce({ ok: false, status: 429, retryAfterSec: 1800, error: 'Too many searches' });
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: [GOSEONG], 월송정: [ULJIN] });
    const { status, body } = await search('Wolsongjeong', 'en');
    expect(status).toBe(429);
    expect(body.code).toBe('RATE_LIMITED');
    expect(toKoMock).not.toHaveBeenCalled();
    expect(axiosGetMock).not.toHaveBeenCalled();
  });

  // 2026-12-09 미리보기 실측: 외국어 검색 1번 = LLM 최대 21번(줄 5 × 칸 4 + 검색어 1). 무료 미리보기·채팅·일정 번역과
  // 같은 장부에 두면 검색 몇 번이 그날 그 기능들을 멈춘다 → 검색이 부르는 번역은 검색 전용 장부로 센다.
  // 묶음 번역 뒤: 결과 번역은 translatePlaceNames 1번(줄 × 4칸을 한 배열로) — 장부 이름은 셋째 인자로 넘긴다.
  it('11. 검색 결과 번역은 translatePlaceNames 1번, 검색 전용 장부(ledger: search)로 부른다', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Wolsongjeong: [GOSEONG] });
    await search('Wolsongjeong', 'en');
    expect(translateManyMock).toHaveBeenCalledTimes(1);
    const [texts, lang, opts] = translateManyMock.mock.calls[0];
    expect(texts).toHaveLength(4); // 이름·주소·도로명·분류
    expect(lang).toBe('en');
    expect(opts).toEqual({ ledger: 'search' });
  });

  // 2026-12-09 미리보기 3차 실측(build 57cfa45c) vs 운영: 호텔 이름을 한글로 찾으면 네이버가 "호텔 안 식당"을 5줄 먼저 준다.
  // 그 5줄이 앞을 다 채워 원래 검색이 주던 진짜 호텔 줄이 잘려 나갔다(Lahan Select Gyeongju · Shilla Stay Haeundae — 운영은 호텔이 첫 줄).
  // 외국 손님이 가장 많이 넣는 곳이 호텔이다 → 합친 뒤 자르기 전에 줄을 세운다:
  //   ① 이름이 한글 검색어와 같은 줄(띄어쓰기 무시) ② 두 검색이 다 준 줄 ③ 나머지. 같은 등급 안에서는 원래 순서(한글 검색 결과가 앞).
  it('12. 한글 검색 결과가 호텔 안 식당뿐이어도, 이름이 검색어와 같은 호텔 줄이 첫 줄(limit 은 그대로)', async () => {
    toKoMock.mockResolvedValue('라한셀렉트 경주');
    const food = [1, 2, 3, 4, 5].map((n) => nv(`라한셀렉트 경주 식당${n}`, `12928${n}0000`, '358500000', '경상북도 경주시'));
    const hotel = nv('라한 셀렉트 경주', '1292899000', '358510000', '경상북도 경주시 신평동'); // 띄어쓰기만 다름
    naverReturns({ 'Lahan Select Gyeongju': [hotel], '라한셀렉트 경주': food });
    const { body } = await search('Lahan Select Gyeongju', 'en', '5');
    expect(body.items).toHaveLength(5);
    expect(body.items[0].originalName).toBe('라한 셀렉트 경주');
    expect(body.items.slice(1).map((i: any) => i.originalName)).toEqual(['라한셀렉트 경주 식당1', '라한셀렉트 경주 식당2', '라한셀렉트 경주 식당3', '라한셀렉트 경주 식당4']);
  });

  it('13. 이름이 딱 맞는 줄도, 두 검색이 다 준 줄도 없으면 순서 그대로 — 한글 검색 결과가 앞', async () => {
    toKoMock.mockResolvedValue('명동교자');
    const a = nv('명동교자 본점', '1269850000', '375620000', '서울특별시 중구');
    const b = nv('명동교자 분점', '1269860000', '375630000', '서울특별시 중구');
    naverReturns({ 'Myeongdong Kyoja': [b], 명동교자: [a] });
    const { body } = await search('Myeongdong Kyoja', 'en', '5');
    expect(body.items.map((i: any) => i.originalName)).toEqual(['명동교자 본점', '명동교자 분점']);
  });

  // 같은 3차 실측: "Lotte Hotel Seoul" 은 어느 검색도 호텔 줄을 안 준다. 운영 첫 줄 = 소공동 호텔 안 식당(맞는 건물),
  // 미리보기 첫 줄 = 시그니엘 서울(송파 — 12km 떨어진 다른 호텔). 두 검색이 다 준 줄(소공동)이 앞에 와야 한다.
  it('14. 두 검색이 다 준 줄은 한글 검색만 준 줄보다 앞', async () => {
    toKoMock.mockResolvedValue('롯데호텔 서울');
    const signiel = nv('시그니엘 서울 STAY', '1271020000', '375130000', '서울특별시 송파구 신천동');
    const laseine = nv('더그랜드롯데 서울 라세느', '1269810000', '375650000', '서울특별시 중구 소공동');
    const dorim = nv('더그랜드롯데 서울 도림', '1269811000', '375651000', '서울특별시 중구 소공동');
    const mugunghwa = nv('더그랜드롯데 서울 무궁화', '1269812000', '375652000', '서울특별시 중구 소공동');
    naverReturns({ 'Lotte Hotel Seoul': [dorim, mugunghwa], '롯데호텔 서울': [signiel, laseine, dorim] });
    const { body } = await search('Lotte Hotel Seoul', 'en', '5');
    expect(body.items.map((i: any) => i.originalName)).toEqual(
      ['더그랜드롯데 서울 도림', '시그니엘 서울 STAY', '더그랜드롯데 서울 라세느', '더그랜드롯데 서울 무궁화']);
  });

  // 독립 검토 3번: ①(이름 같음)이 ②(두 검색이 다 줌)보다 먼저 — 순서를 바꾸면 영어 검색이 준 식당이 진짜 곳을 넘어선다.
  it('15. 이름이 검색어와 같은 줄이 두 검색이 다 준 줄보다 앞 (남이섬 > 남이섬 웰빙닭갈비)', async () => {
    toKoMock.mockResolvedValue('남이섬');
    const dak = nv('남이섬 웰빙닭갈비', '1275100000', '378200000', '경기도 가평군 가평읍');
    const island = nv('남이섬', '1275250000', '377910000', '강원특별자치도 춘천시 남산면');
    naverReturns({ 'Nami Island': [dak], 남이섬: [dak, island] });
    const { body } = await search('Nami Island', 'en', '5');
    expect(body.items.map((i: any) => i.originalName)).toEqual(['남이섬', '남이섬 웰빙닭갈비']);
  });
});

describe('B. toKoreanPlaceQuery — 답 검사·실패 삼키기', () => {
  let toKoreanPlaceQuery: (q: string) => Promise<string | null>;
  const answer = (text: string) => generateContentMock.mockResolvedValue({ response: { text: () => text } });

  beforeEach(async () => {
    vi.useRealTimers();
    vi.resetModules(); // 번역기 메모리 캐시 초기화
    generateContentMock.mockReset();
    setCachedTranslationMock.mockClear();
    alertMock.mockReset();
    const actual: any = await vi.importActual('../../api/_shared/translator.js');
    toKoreanPlaceQuery = actual.toKoreanPlaceQuery;
  });

  it('바른 답 → 한글 검색어 · Firestore 번역 캐시에 안 씀 · 같은 검색어(대소문자 무시)는 LLM 다시 안 부름', async () => {
    answer('월송정');
    expect(await toKoreanPlaceQuery('Wolsongjeong')).toBe('월송정');
    expect(await toKoreanPlaceQuery('wolsongjeong')).toBe('월송정');
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    const prompt = String(generateContentMock.mock.calls[0][0]);
    expect(prompt).toContain('Wolsongjeong');
    expect(prompt).toMatch(/instruction/i); // 검색어 안의 지시를 따르지 말라는 줄
    expect(prompt).toContain('NONE');
  });

  it.each([
    ['한글 없음', 'Wolsongjeong Pavilion'],
    ['한글 1자', '월 A'],
    ['41자 이상', '월송정'.repeat(14)],
    ['NONE', 'NONE'],
    ['NONE 뒤에 설명', 'NONE\n\nThis does not look like a place in Korea.'],
    ['영어 설명뿐', 'I am not sure what place this is.\nIt could be several places.'],
    ['영어 문장 속 한글', 'Wolsongjeong is written 월송정 in Korean.'],
    ['빈 답', ''],
  ])('답 검사 탈락(%s) → null', async (_label, text) => {
    answer(text);
    expect(await toKoreanPlaceQuery('Wolsongjeong')).toBeNull();
  });

  // 2026-12-09 미리보기 실측(claude-haiku-5-5): 낯선 이름(Wolsongjeong·Sabuk Station)에는 답 뒤로 설명·고쳐 쓰기를 붙여
  // 출력 상한(64)까지 쓰고, 답 전체를 한 줄로 검사하던 옛 규칙에서 탈락했다(queryKo 없음 = 엉뚱한 곳 그대로).
  // 그래서 줄마다 보고 "한글 검색어 꼴인 첫 줄"을 쓴다. 옛 규칙 "두 줄이면 탈락"은 이 실측으로 바꿨다.
  it.each([
    ['답 뒤에 설명이 붙음', '월송정\n\nWait, let me double-check: Wolsongjeong is a pavilion in Uljin.', '월송정'],
    ['괄호 설명', '월송정 (Wolsongjeong Pavilion)', '월송정'],
    ['영어 군말 뒤에 답', 'I am not certain about this place.\n\n사북역', '사북역'],
    ['두 줄이면 첫 줄', '월송정\n울진 월송정', '월송정'],
    ['상표 글자 유지', 'JW메리어트 동대문', 'JW메리어트 동대문'],
    ['상표 글자가 한글보다 많음', 'CGV 용산', 'CGV 용산'],
    ['따옴표·마침표', '"월송정."', '월송정'],
  ])('군말이 섞인 답(%s) → 한글 검색어 한 줄', async (_label, text, expected) => {
    answer(text);
    expect(await toKoreanPlaceQuery('Wolsongjeong')).toBe(expected);
  });

  // 독립 검토(14-review-fix3.md 1번): 출력 상한에서 끊긴 마지막 줄("월송")은 반쪽 이름일 수 있다 → 검색어로 쓰지 않는다.
  it('출력 상한(MAX_TOKENS)에서 잘린 마지막 줄은 버린다 — 앞줄이 답이면 앞줄, 아니면 null', async () => {
    const cut = (text: string) => generateContentMock.mockResolvedValue({
      response: { text: () => text, candidates: [{ finishReason: 'MAX_TOKENS' }] },
    });
    cut('Let me think about which place this is.\n월송');
    expect(await toKoreanPlaceQuery('Wolsongjeong')).toBeNull();
    cut('사북역\n\nWait, let me double-check: 사북');
    expect(await toKoreanPlaceQuery('Sabuk Station')).toBe('사북역');
  });

  // 2026-12-09 미리보기 2차 실측(build 185a3138): "Wolsongjeong" 호출이 out=64 를 다 쓰고 글자 0 을 돌려줬다
  // (로그 `no usable line { finish: 'MAX_TOKENS', chars: 0 }`). claude-haiku-5-5 는 속생각(adaptive thinking)이 늘 켜져 있고
  // 그 토큰이 max_tokens 를 같이 쓴다 → 상한 64 면 낯선 이름에서 답을 쓰기 전에 끝난다. 그래서 여유분을 준다.
  // 답 길이는 상한이 아니라 pickKoreanQuery(40자)가 지킨다.
  it('검색어 호출은 속생각 여유분이 있는 출력 상한으로 부른다(64 로 되돌리면 낯선 이름이 다시 빈 답)', async () => {
    answer('월송정');
    await toKoreanPlaceQuery('Wolsongjeong');
    const cfg = createLlmMock.mock.calls.at(-1)?.[0] as { generationConfig?: { maxOutputTokens?: number } };
    expect(cfg.generationConfig?.maxOutputTokens).toBeGreaterThanOrEqual(400);
  });

  it('검색어 바꾸기와 검색 결과 번역은 검색 전용 장부로 센다(그 밖의 번역은 예전 장부)', async () => {
    const actual: any = await vi.importActual('../../api/_shared/translator.js');
    answer('월송정');
    await toKoreanPlaceQuery('Wolsongjeong');
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate', ledger: 'search' });
    answer('{"1":"Bwek Diner"}');
    await actual.translatePlaceNames(['뷁뷁 쀍쀍'], 'en', { ledger: 'search' });
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate', ledger: 'search' });
    await actual.translatePlaceNames(['쀍쀍 뷁뷁'], 'en');
    expect(createLlmMock.mock.calls.at(-1)?.[1]?.ledger).toBeUndefined();
  });

  // 계획 고침 04: 속생각 끄기(noThinking)는 묶음 번역 호출 하나만 부탁한다. 검색어 바꾸기는 이미 out 8~9·0.8초로 정상이고,
  // translate()(채팅·문의 번역)는 따로 재 보기 전에는 바꾸지 않는다 — 형제 호출부가 안 바뀜을 잠근다.
  it('04-11. 검색어 바꾸기·translate() 는 noThinking 을 넘기지 않는다', async () => {
    const actual: any = await vi.importActual('../../api/_shared/translator.js');
    answer('월송정');
    const n0 = createLlmMock.mock.calls.length;
    await toKoreanPlaceQuery('Wolsongjeong');
    expect(createLlmMock.mock.calls.length).toBe(n0 + 1);
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate' });
    expect(createLlmMock.mock.calls.at(-1)?.[1]?.noThinking).toBeUndefined();
    answer('Hello');
    expect(await actual.translate('안녕하세요', 'en')).toBe('Hello');
    expect(createLlmMock.mock.calls.length).toBe(n0 + 2);
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate' });
    expect(createLlmMock.mock.calls.at(-1)?.[1]?.noThinking).toBeUndefined();
  });

  it('LLM 이 LlmBlockedError(하루 상한)·보통 오류를 던져도 null, 실패는 캐시하지 않음', async () => {
    class LlmBlockedError extends Error { code = 'LLM_DAILY_LIMIT'; statusCode = 503; }
    generateContentMock.mockRejectedValueOnce(new LlmBlockedError('LLM daily call limit reached'));
    await expect(toKoreanPlaceQuery('Wolsongjeong')).resolves.toBeNull();
    generateContentMock.mockRejectedValueOnce(new Error('boom'));
    await expect(toKoreanPlaceQuery('Bulguksa Temple')).resolves.toBeNull();
    answer('월송정');
    expect(await toKoreanPlaceQuery('Wolsongjeong')).toBe('월송정');
  });

  it('3초 안에 답이 없으면 null', async () => {
    vi.useFakeTimers();
    try {
      generateContentMock.mockReturnValue(new Promise(() => {}));
      const p = toKoreanPlaceQuery('Wolsongjeong');
      await vi.advanceTimersByTimeAsync(3000);
      await expect(p).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // 2026-12-12 (12/09 검토): 기다림만 끊으면 호출은 SDK 제한까지 돌고 다시 걸려 값이 든다 → 호출도 끊는다.
  it('3초가 지나면 LLM 호출도 끊는다(signal) — 시간 초과는 캐시에 안 적어 다음 검색이 다시 해 보고, 알리지 않는다', async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      generateContentMock.mockImplementationOnce((_prompt: unknown, opts?: { signal?: AbortSignal }) => {
        seen = opts?.signal;
        return new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Request was aborted.'), { status: 400 })));
        });
      });
      const p = toKoreanPlaceQuery('Wolsongjeong');
      await vi.advanceTimersByTimeAsync(1);
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(3000);
      await expect(p).resolves.toBeNull();
      expect(seen?.aborted).toBe(true);
      answer('월송정');
      expect(await toKoreanPlaceQuery('Wolsongjeong')).toBe('월송정');
      expect(generateContentMock).toHaveBeenCalledTimes(2);
      expect(alertMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // 번역이 다 캐시에서 나오는 검색은 묶음 호출이 없다 — 키·모델이 깨진 것을 검색어 호출에서도 알린다(같은 key).
  it('404 거절(모델 이름) → 운영자 알림 1번(route translator-query, 묶음 번역과 같은 key) · 보통 오류·하루 상한은 알리지 않는다', async () => {
    generateContentMock.mockRejectedValueOnce(Object.assign(new Error('model: claude-x not found'), { status: 404 }));
    await expect(toKoreanPlaceQuery('Wolsongjeong')).resolves.toBeNull();
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toMatchObject({
      key: 'place-translate-llm-rejected', channel: 'admin', context: { status: 404, route: 'translator-query' },
    });
    class LlmBlockedError extends Error { code = 'LLM_DAILY_LIMIT'; statusCode = 503; }
    generateContentMock.mockRejectedValueOnce(new LlmBlockedError('LLM daily call limit reached'));
    await toKoreanPlaceQuery('Bulguksa Temple');
    generateContentMock.mockRejectedValueOnce(new Error('boom'));
    await toKoreanPlaceQuery('Seokguram Grotto');
    expect(alertMock).toHaveBeenCalledTimes(1);
  });

  it('한글이 든 검색어는 바꾸지 않는다(LLM 0번)', async () => {
    expect(await toKoreanPlaceQuery('월송정')).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });
});

// 2026-12-09 미리보기 4차 실측(build dea27c0a, /charter 에 "Lahan Select Gyeongju"): 검색 결과 번역 20칸 중 3칸에 모델 혼잣말이
// 붙어 손님 주소창에 그대로 떴다(LEAK = 그때 응답 그대로). 이름·주소·분류 번역은 한 줄이다 → 줄이 둘 이상이면 실패로 본다.
// 운영은 같은 검색에 1줄만 나와 안 보였고, 한글 검색을 더하면서 번역할 줄이 늘어 드러났다.
//
// 2026-12-09 묶음 번역(계획 01-plan.md 0-2): 줄마다 4번 부르던 번역(검색 1번 = LLM 최대 26번, 출력 상한 128 을 속생각이 다 써서
// 빈 답·잘린 답 — 잘린 한 줄 답은 손님끼리 같이 쓰는 캐시에까지 들어갔다)을 검색 1번 = LLM 1번으로 묶는다. 답 = 번호 키 JSON 객체 하나.
//   묶음 전체 실패(오류·8초·빈 답·MAX_TOKENS·JSON 아님·키가 정확히 "1"…"N" 아님) → 보낸 글 전부 fallback, 캐시 0, 경고 1줄.
//   항목별 실패(문자열 아님·빈 값·여러 줄·한글 남음) → 그 항목만 fallback, 캐시 안 씀. 나머지 항목은 쓴다.
// 2026-12-11: fallback 글 = 원문의 한글만 로마자(운영 ja `경복궁 노원점` 이 손님 칸에 한글로 떴다). 기대값은 손으로 셈한 글자 그대로 적는다.
describe('C. translatePlaceNames — 검색 1번 = LLM 1번(번호 키 JSON), 틀린 답은 캐시에 안 간다', () => {
  let translatePlaceNames: TranslateManyFn;
  let warnSpy: { mock: { calls: unknown[][] }; mockRestore: () => void };
  let errorSpy: { mock: { calls: unknown[][] }; mockRestore: () => void };
  const KO = '라한셀렉트 경주 더플레이트';
  const LEAK = 'Ralla Select Gyeongju The Plate\n\nWait, I need to correct that. The output should be:\n\nRaon Select Gyeongju The Plate';
  // 시험 글 → 번역. 지시문 예시(롯데호텔·명동·을지로…)와 안 겹치고, 서로 다른 글의 일부도 아니다(지시문 속 횟수를 셀 수 있게).
  // 매핑 표(place-name-map.json)로 다 풀리는 글도 없다('경주'만 표에 있어 한글이 남는다 → LLM 으로 간다).
  const EN: Record<string, string> = {
    '청간정': 'Cheonggangjeong Pavilion',
    '죽서루': 'Jukseoru Pavilion',
    '의상대': 'Uisangdae Pavilion',
    '라한셀렉트 경주': 'Lahan Select Gyeongju',
    '강원특별자치도 고성군 토성면 청간리 89-2': '89-2 Cheonggan-ri, Toseong-myeon, Goseong-gun, Gangwon-do',
    '강원특별자치도 삼척시 성내동 9-3': '9-3 Seongnae-dong, Samcheok-si, Gangwon-do',
    '강원특별자치도 고성군 토성면 동해대로 5110': '5110 Donghae-daero, Toseong-myeon, Goseong-gun, Gangwon-do',
    '강원특별자치도 고성군 토성면 아야진길 7': '7 Ayajin-gil, Toseong-myeon, Goseong-gun, Gangwon-do',
    '강원특별자치도 삼척시 엑스포로 54': '54 Expo-ro, Samcheok-si, Gangwon-do',
    '여행,명소>정자': 'Travel,Attraction>Pavilion',
    '경상북도 경주시 신평동 370': '370 Sinpyeong-dong, Gyeongju-si, Gyeongsangbuk-do',
    '경상북도 경주시 보문로 338': '338 Bomun-ro, Gyeongju-si, Gyeongsangbuk-do',
    '숙박>호텔': 'Accommodation>Hotel',
    [KO]: 'Lahan Select Gyeongju The Plate',
  };
  const X = '강원특별자치도 고성군 토성면 청간리 89-2';
  const Y = '강원특별자치도 삼척시 성내동 9-3';
  const CAT = '여행,명소>정자';
  // 2줄 × 4칸(이름·주소·도로명·분류), 8개 다 다름.
  const TWO_ROWS = ['청간정', X, '강원특별자치도 고성군 토성면 동해대로 5110', CAT,
    '라한셀렉트 경주', '경상북도 경주시 신평동 370', '경상북도 경주시 보문로 338', '숙박>호텔'];
  // 3줄 × 4칸 = 12개 — 분류 3번·주소 2번 겹침 → 서로 다른 글 9개.
  const THREE_ROWS = ['청간정', X, '강원특별자치도 고성군 토성면 동해대로 5110', CAT,
    '죽서루', X, '강원특별자치도 고성군 토성면 아야진길 7', CAT,
    '의상대', Y, '강원특별자치도 삼척시 엑스포로 54', CAT];
  const THREE = ['청간정', '죽서루', '의상대'];

  // 정해진 답 글자(끝난 까닭 포함).
  const reply = (text: string, finishReason = 'STOP') =>
    generateContentMock.mockResolvedValue({ response: { text: () => text, candidates: [{ finishReason }] } });
  // 지시문의 번호 줄("1. 원문")을 읽어 dict 에 있는 원문만 그 번호 키로 답한다 — 번호를 어떤 순서로 매기는지 시험이 가정하지 않는다.
  const replyByText = (dict: Record<string, unknown>, finishReason = 'STOP', wrap = (json: string) => json) =>
    generateContentMock.mockImplementation(async (prompt: unknown) => {
      const out: Record<string, unknown> = {};
      for (const line of String(prompt).split(/\r?\n/)) {
        const m = line.match(/^\s*\[?(\d+)\]?[.):]?\s+(.*\S)\s*$/);
        const src = m ? m[2].replace(/^["']|["']$/g, '') : '';
        if (m && src in dict) out[m[1]] = dict[src];
      }
      return { response: { text: () => wrap(JSON.stringify(out)), candidates: [{ finishReason }] } };
    });
  const prompts = () => generateContentMock.mock.calls.map((c: unknown[]) => String(c[0]));
  const written = () => setCachedTranslationMock.mock.calls.map((c) => c[0]);
  const logged = () => warnSpy.mock.calls.length + errorSpy.mock.calls.length;
  const pairs = (rows: PlaceRow[]) => rows.map((r) => [r.text, r.source]);
  // fallback 글 = 한글만 로마자. 로마자 함수로 기대값을 만들지 않는다(자기를 자기로 시험하는 꼴) — 손으로 셈한 글자.
  const ROMAN: Record<string, string> = { '청간정': 'Cheongganjeong', '죽서루': 'Jukseoru', '의상대': 'Uisangdae' };
  const allFallback = (texts: string[]) => texts.map((t) => [ROMAN[t], 'fallback']);
  const HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/; // translator.js HANGUL_RE 와 같은 범위
  let romanizeHangul: (text: string) => string;

  beforeEach(async () => {
    vi.useRealTimers();
    vi.resetModules();
    generateContentMock.mockReset();
    createLlmMock.mockClear();
    setCachedTranslationMock.mockReset();
    setCachedTranslationMock.mockResolvedValue(undefined);
    getCachedTranslationMock.mockReset();
    getCachedTranslationMock.mockResolvedValue(null);
    alertMock.mockReset();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const actual: any = await vi.importActual('../../api/_shared/translator.js');
    translatePlaceNames = actual.translatePlaceNames;
    romanizeHangul = actual.romanizeHangul;
  });

  afterEach(() => {
    vi.useRealTimers(); // 가짜 타이머가 다른 시험에 새지 않게
    clearVercelContext(); // 가짜 요청 문맥·VERCEL 표시도
    vi.unstubAllEnvs();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('1. 한글 글 8개(2줄 × 4칸) → LLM 1번, 순서대로 gemini, 캐시 쓰기 8번 — 쓰기를 다 기다린 뒤 돌려준다', async () => {
    replyByText(EN);
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    setCachedTranslationMock.mockImplementation(() => gate);
    let settled = false;
    const p = translatePlaceNames(TWO_ROWS, 'en').then((r) => { settled = true; return r; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false); // 쓰기 전에 돌려주면 응답 뒤 쓰기가 사라질 수 있다(캐시가 안 쌓여 검색마다 LLM)
    release();
    const out = await p;
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(out).toEqual(TWO_ROWS.map((t) => ({ text: EN[t], source: 'gemini', original: t })));
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(8);
    for (const t of TWO_ROWS) expect(setCachedTranslationMock).toHaveBeenCalledWith(t, 'en', EN[t], 'gemini', expect.anything());
  });

  it('2. 같은 글이 섞인 12개(분류 3번·주소 2번) → 지시문에 글마다 한 번, 키 = 서로 다른 글 9개, 겹친 칸은 같은 번역, 캐시 쓰기 9번', async () => {
    replyByText(EN);
    const out = await translatePlaceNames(THREE_ROWS, 'en');
    const distinct = [...new Set(THREE_ROWS)];
    expect(distinct).toHaveLength(9);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    const prompt = prompts()[0];
    for (const t of distinct) expect(prompt.split(t).length - 1, t).toBe(1);
    expect(out.map((r) => r.text)).toEqual(THREE_ROWS.map((t) => EN[t]));
    expect(out.every((r) => r.source === 'gemini')).toBe(true);
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(9);
    expect([...written()].sort()).toEqual([...distinct].sort());
  });

  it('3. manual 캐시 값·매핑 표로 다 풀리는 글·한글 없는 글만 → LLM 0번 · manual 글은 다른 글과 같이 와도 LLM 에 안 가고 안 덮인다', async () => {
    const MANUAL = 'Lahan Select Gyeongju The Plate';
    getCachedTranslationMock.mockImplementation(async (t) => (t === KO ? { translatedText: MANUAL, source: 'manual' } : null));
    replyByText(EN);
    expect(await translatePlaceNames([KO, '롯데호텔', 'Starbucks'], 'en')).toEqual([
      { text: MANUAL, source: 'cache', original: KO },
      { text: 'Lotte Hotel', source: 'mapping', original: '롯데호텔' },
      { text: 'Starbucks', source: 'original', original: 'Starbucks' },
    ]);
    expect(generateContentMock).not.toHaveBeenCalled();
    const out = await translatePlaceNames([KO, '청간정', '죽서루'], 'en');
    expect(out[0]).toEqual({ text: MANUAL, source: 'cache', original: KO });
    expect(pairs(out.slice(1))).toEqual([[EN['청간정'], 'gemini'], [EN['죽서루'], 'gemini']]);
    expect(generateContentMock).toHaveBeenCalledTimes(1); // 남은 2개를 묶어 1번
    expect(prompts()[0]).not.toContain(KO);
    expect(written()).not.toContain(KO);
  });

  it.each([
    ['모자람', '{"1":"A","2":"B"}'],
    ['남음', '{"1":"A","2":"B","3":"C","4":"D"}'],
    ['"1" 부터가 아님', '{"0":"A","1":"B","2":"C"}'],
  ])('4. 3개 보냈는데 답 키가 %s → 3개 모두 로마자(fallback), 캐시 0, 던지지 않음, 경고 1줄', async (_label, text) => {
    reply(text);
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    expect(logged()).toBe(1);
  });

  it('5. 항목별 실패(여러 줄 혼잣말·문자열 아님·따옴표뿐) → 그 항목만 로마자·캐시 안 씀, 나머지는 번역·캐시', async () => {
    replyByText({ ...EN, '죽서루': LEAK, '의상대': null, [CAT]: '""' });
    const texts = ['청간정', '죽서루', '의상대', CAT, '숙박>호텔'];
    expect(pairs(await translatePlaceNames(texts, 'en'))).toEqual([
      [EN['청간정'], 'gemini'], ['Jukseoru', 'fallback'], ['Uisangdae', 'fallback'], ['Yeohaeng,Myeongso>Jeongja', 'fallback'],
      [EN['숙박>호텔'], 'gemini'],
    ]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect([...written()].sort()).toEqual(['숙박>호텔', '청간정'].sort());
  });

  it('6. 답 값에 한글이 남음(Lahan 셀렉트) → 그 항목만 로마자·캐시 안 씀', async () => {
    replyByText({ ...EN, '라한셀렉트 경주': 'Lahan 셀렉트 Gyeongju' });
    expect(pairs(await translatePlaceNames(['라한셀렉트 경주', '청간정'], 'en')))
      .toEqual([['Rahanselrekteu Gyeongju', 'fallback'], [EN['청간정'], 'gemini']]);
    expect(written()).toEqual(['청간정']);
  });

  it('6-1. 한 줄로 붙은 긴 혼잣말(200자 초과)·지시문 자리표시(<line N translated>)를 베낀 값 → 그 항목만 로마자·캐시 안 씀(분류의 > 는 정상)', async () => {
    // 옛 출력 상한 128 이 값 길이를 저절로 막았다. JSON 값 안에서는 혼잣말이 줄바꿈 없이 한 줄로 붙어 올 수 있다.
    const ONE_LINE_LEAK = `${EN['죽서루']} Wait, I need to correct that. `.repeat(6);
    expect(ONE_LINE_LEAK.trim().length).toBeGreaterThan(200);
    replyByText({ ...EN, '죽서루': ONE_LINE_LEAK, '의상대': '<line 2 translated>' });
    const texts = ['청간정', '죽서루', '의상대', '숙박>호텔'];
    expect(pairs(await translatePlaceNames(texts, 'en'))).toEqual([
      [EN['청간정'], 'gemini'], ['Jukseoru', 'fallback'], ['Uisangdae', 'fallback'], [EN['숙박>호텔'], 'gemini'],
    ]);
    expect([...written()].sort()).toEqual(['숙박>호텔', '청간정'].sort());
  });

  // 2026-12-09 미리보기 실측(속생각 끈 뒤 21번 검색, 주소 약 240칸 중 1칸): "경상북도 안동시 풍천면 하회리 276 이화식당 안동점" →
  // "Ihwa Sikdang Andong Branch" — 주소가 통째로 빠지고 가게 이름만 남은 답이 캐시에 남았다. 번지·도로 번호는 번역해도 그대로여야 한다.
  it('6-2. 원문의 두 자리 이상 숫자가 사라진 답·끝이 > 로 잘린 답 → 그 항목만 로마자·캐시 안 씀(한 자리 숫자·전각 숫자는 통과)', async () => {
    const ADDR = '경상북도 안동시 풍천면 하회리 276 이화식당 안동점';
    const FLOOR = '강원특별자치도 삼척시 엑스포로 54 1층';
    const FLOOR_EN = 'First Floor, ５４ Expo-ro, Samcheok-si, Gangwon-do'; // 1층 → 글자(한 자리는 안 본다), 54 → 전각 숫자(같은 숫자)
    replyByText({ ...EN, [ADDR]: 'Ihwa Sikdang Andong Branch', '숙박>호텔': 'Accommodation >', [FLOOR]: FLOOR_EN });
    const texts = ['청간정', ADDR, '숙박>호텔', FLOOR, CAT];
    expect(pairs(await translatePlaceNames(texts, 'en'))).toEqual([
      [EN['청간정'], 'gemini'],
      ['Gyeongsangbukdo Andongsi Pungcheonmyeon Hahoeri 276 Ihwasikdang Andongjeom', 'fallback'],
      ['Sukbak>Hotel', 'fallback'], [FLOOR_EN, 'gemini'], [EN[CAT], 'gemini'],
    ]);
    expect([...written()].sort()).toEqual(['청간정', FLOOR, CAT].sort());
  });

  it.each([
    ['MAX_TOKENS'],
    ['STOP'],
  ])('7. 빈 답(끝난 까닭 %s) → 전부 로마자(fallback), 캐시 0, 경고 1줄(조용한 실패를 다시 못 만들게)', async (finish) => {
    reply('', finish);
    expect(pairs(await translatePlaceNames(['청간정', '죽서루'], 'en'))).toEqual(allFallback(['청간정', '죽서루']));
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    expect(logged()).toBe(1);
  });

  it.each([
    ['잘린 JSON', '{"1":"Lahan Select","2":"…Underground Parking L'],
    ['다 닫힌 JSON 이어도 끝난 까닭이 MAX_TOKENS', '{"1":"Cheonggangjeong Pavilion","2":"Jukseoru Pavilion"}'],
  ])('8. %s + MAX_TOKENS → 전부 로마자(fallback), 캐시 0', async (_label, text) => {
    reply(text, 'MAX_TOKENS');
    expect(pairs(await translatePlaceNames(['청간정', '죽서루'], 'en'))).toEqual(allFallback(['청간정', '죽서루']));
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    expect(logged()).toBe(1);
  });

  it('9. 답 앞뒤에 군말·코드 울타리가 붙은 JSON → 바깥 중괄호로 읽어 통과', async () => {
    replyByText(EN, 'STOP', (json) => `Here is the JSON:\n\`\`\`json\n${json}\n\`\`\`\nAll lines translated.`);
    expect(pairs(await translatePlaceNames(['청간정', '죽서루'], 'en')))
      .toEqual([[EN['청간정'], 'gemini'], [EN['죽서루'], 'gemini']]);
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(2);
  });

  it('9. 글자뿐인 답(JSON 없음) → 전부 로마자(fallback), 캐시 0, 경고 1줄', async () => {
    reply('I cannot translate these place names.');
    expect(pairs(await translatePlaceNames(['청간정', '죽서루'], 'en'))).toEqual(allFallback(['청간정', '죽서루']));
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    expect(logged()).toBe(1);
  });

  it('10. LLM 이 LlmBlockedError(하루 상한)·보통 오류를 던짐 → 전부 로마자(fallback), 던지지 않음, 항목별로 다시 부르지 않음', async () => {
    class LlmBlockedError extends Error { code = 'LLM_DAILY_LIMIT'; statusCode = 503; }
    generateContentMock.mockRejectedValueOnce(new LlmBlockedError('LLM daily call limit reached'));
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    generateContentMock.mockRejectedValueOnce(new Error('boom'));
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    expect(generateContentMock).toHaveBeenCalledTimes(2); // 묶음마다 1번
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
    expect(logged()).toBe(2); // 실패마다 경고 1줄
  });

  it('10. 8초 안에 답이 없으면 전부 로마자(fallback, 가짜 타이머)', async () => {
    vi.useFakeTimers();
    generateContentMock.mockReturnValue(new Promise(() => {}));
    const box: { out?: PlaceRow[] } = {};
    void translatePlaceNames(['청간정', '죽서루'], 'en').then((r) => { box.out = r; });
    await vi.advanceTimersByTimeAsync(1); // 캐시 읽기(마이크로태스크)가 끝나 LLM 호출·타이머가 걸리게
    await vi.advanceTimersByTimeAsync(8000);
    expect(box.out).toBeDefined(); // 8초에 끊어야 한다(SDK 제한 15초 + 재시도는 함수 한도 15초를 넘는다)
    expect(pairs(box.out || [])).toEqual(allFallback(['청간정', '죽서루']));
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
  });

  it('11. 설정 잠금 — JSON 응답(Claude 어댑터가 속생각 여유분을 붙이는 길)·출력 상한 2400 이상·장부 이름 전달', async () => {
    replyByText(EN);
    await translatePlaceNames(['청간정'], 'en', { ledger: 'search' });
    const [cfg, ctx] = createLlmMock.mock.calls.at(-1) as [{ generationConfig?: Record<string, unknown> }, Record<string, unknown>];
    expect(cfg.generationConfig?.responseMimeType).toBe('application/json');
    expect(Number(cfg.generationConfig?.maxOutputTokens)).toBeGreaterThanOrEqual(2400);
    expect(ctx).toMatchObject({ role: 'translate', ledger: 'search' });
    await translatePlaceNames(['죽서루'], 'en');
    expect(createLlmMock.mock.calls.at(-1)?.[1]?.ledger).toBeUndefined();
  });

  it('12. 캐시에 든 여러 줄 값은 없는 것으로 보고 다시 번역 — 좋은 답이면 캐시 쓰기 1번(쓰기 실패는 결과에 영향 없음)', async () => {
    getCachedTranslationMock.mockResolvedValue({ translatedText: LEAK, source: 'gemini' });
    setCachedTranslationMock.mockRejectedValue(new Error('firestore down'));
    replyByText(EN);
    expect(await translatePlaceNames([KO], 'en')).toEqual([{ text: EN[KO], source: 'gemini', original: KO }]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).toHaveBeenCalledWith(KO, 'en', EN[KO], 'gemini', expect.anything());
  });

  // 옛 코드(글마다 호출·출력 상한 128)가 캐시에 남긴 잘린 값("음식점>한식" → "Restaurants >")이 미리보기에서 계속 떴다(2026-12-09).
  // 지우지 않고, 읽을 때 걸러 다시 번역해 덮어쓴다. 운영자가 고친 값(manual)은 검사 없이 그대로 쓴다.
  it('12-1. 캐시에 든 잘린 값(끝이 >)·번지가 빠진 값은 없는 것으로 보고 다시 번역해 덮어쓴다 — manual 값은 그대로', async () => {
    const ADDR = '경상북도 경주시 신평동 370';
    const ROAD = '경상북도 경주시 보문로 338';
    const MANUAL = 'Bomun Lake Road (checked by staff)'; // 번지 338 이 없어도 운영자 값이면 쓴다
    getCachedTranslationMock.mockImplementation(async (t) => {
      if (t === '숙박>호텔') return { translatedText: 'Accommodation >', source: 'gemini' };
      if (t === ADDR) return { translatedText: 'Gyeongju-si, Gyeongsangbuk-do', source: 'gemini' };
      if (t === ROAD) return { translatedText: MANUAL, source: 'manual' };
      return null;
    });
    replyByText(EN);
    expect(pairs(await translatePlaceNames(['숙박>호텔', ADDR, ROAD], 'en'))).toEqual([
      [EN['숙박>호텔'], 'gemini'], [EN[ADDR], 'gemini'], [MANUAL, 'cache'],
    ]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect([...written()].sort()).toEqual(['숙박>호텔', ADDR].sort());
  });

  // 계획 고침 04(2026-12-09 미리보기 실측): 글 20·22개 묶음이 out=2395·2865, 9~11초로 8초 제한을 넘었다 — 출력의 약 80% 가 속생각.
  // 묶음 번역 호출만 어댑터에 속생각 끄기(noThinking: true)를 부탁한다(어댑터가 Claude Haiku 5.5 에서만 thinking disabled 로 바꾼다).
  it('04-10. 묶음 번역 호출은 속생각 끄기 표시(noThinking: true)를 어댑터에 넘긴다(장부 이름과 함께)', async () => {
    replyByText(EN);
    await translatePlaceNames(['청간정', '죽서루'], 'en', { ledger: 'search' });
    expect(createLlmMock).toHaveBeenCalledTimes(1);
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate', noThinking: true, ledger: 'search' });
    await translatePlaceNames(['의상대'], 'en');
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate', noThinking: true });
  });

  // 2026-12-11 운영 실측(ja 景福宮 검색 5번째 줄): 이름 답 `景福宮 노원店` 에 한글이 남아 탈락 → 손님 칸에 `경복궁 노원점` 이 한글 그대로 떴다
  // (경고 `lines kept original { failed: 1, items: 3 }`). 이름 하나만 다시 보내도 또 탈락했다 → 끝에서 한글만 로마자로 바꾼다.
  const NOWON = '경복궁 노원점';
  const NOWON_ADDR = '서울특별시 노원구 상계동 1021-1 2층';
  const NOWON_ROAD = '서울특별시 노원구 동일로 1608 2층';
  const NOWON_JA: Record<string, string> = {
    [NOWON]: '景福宮 노원店',
    [NOWON_ADDR]: 'ソウル特別市 ノウォン区 サンゲ洞 1021-1 2階',
    [NOWON_ROAD]: 'ソウル特別市 ノウォン区 トンイルロ 1608 2階',
  };
  const placeWarns = () => warnSpy.mock.calls.filter((c) => String(c[0]).includes('translatePlaceNames'));

  it('13. (12/11 그대로) ja 이름 답에 한글이 남음 → 그 칸만 로마자(fallback)·캐시 안 씀, 나머지 2개 gemini·캐시, 경고에 hangul 1(글 원문 없음)', async () => {
    replyByText(NOWON_JA);
    const out = await translatePlaceNames([NOWON, NOWON_ADDR, NOWON_ROAD], 'ja');
    expect(pairs(out)).toEqual([
      ['Gyeongbokgung Nowonjeom', 'fallback'],
      ['ソウル特別市 ノウォン区 サンゲ洞 1021-1 2階', 'gemini'],
      ['ソウル特別市 ノウォン区 トンイルロ 1608 2階', 'gemini'],
    ]);
    expect(out.map((r) => r.original)).toEqual([NOWON, NOWON_ADDR, NOWON_ROAD]); // 정렬·고른 값의 한글 원문은 그대로 간다
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect([...written()].sort()).toEqual([NOWON_ADDR, NOWON_ROAD].sort());
    expect(placeWarns()).toContainEqual([expect.stringContaining('answer check'), { failed: 1, hangul: 1, items: 3 }]);
    expect(HANGUL.test(JSON.stringify(placeWarns()))).toBe(false);
  });

  it('14. 묶음 전체 실패(ja, JSON 아님) → 모든 칸 한글 0(fallback), 캐시 0', async () => {
    reply('not json');
    const out = await translatePlaceNames([NOWON, NOWON_ADDR, NOWON_ROAD], 'ja');
    expect(out.map((r) => r.source)).toEqual(['fallback', 'fallback', 'fallback']);
    expect(out[0].text).toBe('Gyeongbokgung Nowonjeom');
    for (const r of out) expect(HANGUL.test(r.text), r.text).toBe(false);
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
  });

  it('15. manual 캐시 값에 한글(Lotte Hotel 서울) → 한글만 로마자(cache), LLM 0번·캐시 쓰기 0번', async () => {
    getCachedTranslationMock.mockImplementation(async (t) =>
      (t === '롯데호텔 서울' ? { translatedText: 'Lotte Hotel 서울', source: 'manual' } : null));
    replyByText(EN);
    expect(await translatePlaceNames(['롯데호텔 서울'], 'en'))
      .toEqual([{ text: 'Lotte Hotel Seoul', source: 'cache', original: '롯데호텔 서울' }]);
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
  });

  it('16. manual 아닌 캐시 값에 한글 → 없는 것으로 보고 LLM 다시 1번, 좋은 답이면 덮어쓰기 1번', async () => {
    getCachedTranslationMock.mockResolvedValue({ translatedText: 'Lahan 셀렉트 Gyeongju', source: 'gemini' });
    replyByText(EN);
    expect(await translatePlaceNames(['라한셀렉트 경주'], 'en'))
      .toEqual([{ text: 'Lahan Select Gyeongju', source: 'gemini', original: '라한셀렉트 경주' }]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(1);
    expect(setCachedTranslationMock).toHaveBeenCalledWith('라한셀렉트 경주', 'en', 'Lahan Select Gyeongju', 'gemini', expect.anything());
  });

  it('17. lang=ko → 한글 그대로(original), LLM 0번', async () => {
    replyByText(EN);
    expect(await translatePlaceNames(['경복궁'], 'ko')).toEqual([{ text: '경복궁', source: 'original', original: '경복궁' }]);
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it.each([
    ['경복궁 노원점', 'Gyeongbokgung Nowonjeom'],
    ['청간정', 'Cheongganjeong'],
    ['죽서루', 'Jukseoru'],
    ['의상대', 'Uisangdae'],
    ['여행,명소>정자', 'Yeohaeng,Myeongso>Jeongja'],
    ['라한셀렉트 경주', 'Rahanselrekteu Gyeongju'],
    ['경상북도 안동시 풍천면 하회리 276 이화식당 안동점', 'Gyeongsangbukdo Andongsi Pungcheonmyeon Hahoeri 276 Ihwasikdang Andongjeom'],
    ['숙박>호텔', 'Sukbak>Hotel'],
    ['Lotte Hotel 서울', 'Lotte Hotel Seoul'],
    ['ㅋㅋ치킨', 'Chikin'],
    ['景福宮 노원店', '景福宮 Nowon店'],
    ['음식점>한식', 'Eumsikjeom>Hansik'],
    ['ㅋㅋ카페', 'Kape'],
    ['ㅋㅋ', '-'], // 빈 글이면 place-search.js 의 `n.text || it.name` 이 한글 원문을 되살린다
    ['\u1100\u1167\u11BC', 'Gyeong'], // 낱자모를 이어 붙인 글(NFD) → NFC 로 합친 뒤 바꾼다
    ['\uAC00\uD7A5', 'Ga'], // U+D7A4~D7AF(음절 아님) → 지운다
  ])('18. romanizeHangul(%s) → %s (한글 0, 빈 글 아님)', (src, want) => {
    const got = romanizeHangul(src);
    expect(got).toBe(want);
    expect(HANGUL.test(got)).toBe(false);
  });

  it('19. en·ja·zh 지시문에 "값에 한글 금지" 줄이 있다', async () => {
    replyByText(EN);
    for (const lang of ['en', 'ja', 'zh']) await translatePlaceNames(['청간정'], lang);
    expect(prompts()).toHaveLength(3);
    for (const p of prompts()) expect(p).toMatch(/Never leave Hangul/);
  });

  // ── 2026-12-12 후속(web-10-04, 12/09 검토 "고치면 좋을 것") ──

  // 캐시 쓰기는 응답 전에 다 기다린다 — 12/12 운영 로그로 잰 기다림이 0.33초 이하라 계획(0.5초 기준)대로 응답 뒤로 미루지 않는다.
  it('1-1. Vercel 요청 문맥이 있어도 캐시 쓰기를 다 기다린 뒤 돌려준다 — 쓰기는 waitUntil 에 안 맡긴다', async () => {
    replyByText(EN);
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    setCachedTranslationMock.mockImplementation(() => gate);
    const waitUntil = vi.fn();
    setVercelContext({ waitUntil });
    const p = translatePlaceNames(['청간정', '죽서루'], 'en');
    expect(await returnsWithin(p)).toBe('waited'); // 쓰기(gate)를 풀기 전엔 안 돌아온다
    release();
    expect(pairs(await p)).toEqual([[EN['청간정'], 'gemini'], [EN['죽서루'], 'gemini']]);
    expect(waitUntil).not.toHaveBeenCalled();
  });

  // 8초에 기다림만이 아니라 호출도 끊는다 — 안 끊으면 SDK 제한 15초까지 돌고 다시 걸어 값이 든다.
  it('10-1. 8초가 지나면 LLM 호출도 끊는다(signal) — 끊긴 호출의 오류는 시간 초과로 적고 알리지 않는다(가짜 타이머)', async () => {
    vi.useFakeTimers();
    let seen: AbortSignal | undefined;
    generateContentMock.mockImplementation((_prompt: unknown, opts?: { signal?: AbortSignal }) => {
      seen = opts?.signal;
      return new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Request was aborted.'), { status: 400 })));
      });
    });
    const box: { out?: PlaceRow[] } = {};
    void translatePlaceNames(['청간정', '죽서루'], 'en').then((r) => { box.out = r; });
    await vi.advanceTimersByTimeAsync(1);
    expect(seen?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(8000);
    expect(seen?.aborted).toBe(true);
    expect(pairs(box.out || [])).toEqual(allFallback(['청간정', '죽서루']));
    expect(placeWarns()).toContainEqual([expect.stringContaining('batch failed'), expect.objectContaining({ reason: 'timeout' })]);
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('10-2. 8초 안에 온 답은 끊지 않는다 — 8초가 지나도 signal 그대로(타이머를 치운다)', async () => {
    vi.useFakeTimers();
    replyByText(EN);
    expect(pairs(await translatePlaceNames(['청간정'], 'en'))).toEqual([[EN['청간정'], 'gemini']]);
    const signal = (generateContentMock.mock.calls[0][1] as { signal?: AbortSignal } | undefined)?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    await vi.advanceTimersByTimeAsync(9000);
    expect(signal?.aborted).toBe(false);
  });

  // 묶음은 왔는데 한 글만 답 검사에서 떨어지면 10분 동안 그 글은 다시 안 보낸다(같은 글엔 같은 답 — 검색마다 호출 값만 들었다).
  const LAHAN = '라한셀렉트 경주';
  const LAHAN_BAD = { ...EN, [LAHAN]: 'Lahan 셀렉트 Gyeongju' };

  it('20. 한 글만 답 검사에서 떨어짐 → 10분 안에 그 글은 LLM 에 다시 안 보낸다(바로 로마자·경고 없음) · 다른 글과 오면 그 글만 빠진다', async () => {
    replyByText(LAHAN_BAD);
    await translatePlaceNames([LAHAN, '청간정'], 'en');
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    warnSpy.mockClear();
    expect(pairs(await translatePlaceNames([LAHAN], 'en'))).toEqual([['Rahanselrekteu Gyeongju', 'fallback']]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(placeWarns()).toHaveLength(0);
    expect(pairs(await translatePlaceNames([LAHAN, '죽서루'], 'en')))
      .toEqual([['Rahanselrekteu Gyeongju', 'fallback'], [EN['죽서루'], 'gemini']]);
    expect(generateContentMock).toHaveBeenCalledTimes(2);
    expect(prompts()[1]).not.toContain(LAHAN);
    expect(prompts()[1]).toContain('죽서루');
  });

  it('21. 10분이 지나면 그 글을 다시 보낸다', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
    replyByText(LAHAN_BAD);
    await translatePlaceNames([LAHAN], 'en');
    vi.setSystemTime(new Date('2026-12-12T00:09:59Z'));
    await translatePlaceNames([LAHAN], 'en');
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-12T00:10:01Z'));
    replyByText(EN);
    expect(pairs(await translatePlaceNames([LAHAN], 'en'))).toEqual([[EN[LAHAN], 'gemini']]);
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });

  it('22. 묶음 전체 실패(JSON 아님·오류)는 표시하지 않는다 — 다음 검색이 다시 보낸다', async () => {
    reply('not json');
    await translatePlaceNames(['청간정'], 'en');
    generateContentMock.mockRejectedValueOnce(new Error('boom'));
    await translatePlaceNames(['청간정'], 'en');
    replyByText(EN);
    expect(pairs(await translatePlaceNames(['청간정'], 'en'))).toEqual([[EN['청간정'], 'gemini']]);
    expect(generateContentMock).toHaveBeenCalledTimes(3);
  });

  it('23. 표시가 있어도 캐시 값(운영자가 고친 manual)이 먼저 이긴다', async () => {
    replyByText(LAHAN_BAD);
    await translatePlaceNames([LAHAN], 'en');
    getCachedTranslationMock.mockImplementation(async (t) =>
      (t === LAHAN ? { translatedText: 'Lahan Select Gyeongju (checked by staff)', source: 'manual' } : null));
    expect(await translatePlaceNames([LAHAN], 'en'))
      .toEqual([{ text: 'Lahan Select Gyeongju (checked by staff)', source: 'cache', original: LAHAN }]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('24. 표시는 언어마다 따로 — ja 에서 떨어진 글도 en 으로는 보낸다', async () => {
    replyByText(NOWON_JA);
    await translatePlaceNames([NOWON], 'ja');
    replyByText({ [NOWON]: 'Gyeongbokgung Nowon Branch' });
    expect(pairs(await translatePlaceNames([NOWON], 'en'))).toEqual([['Gyeongbokgung Nowon Branch', 'gemini']]);
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });

  // 저절로 안 낫는 LLM 거절(요청 꼴 400·키 401·403·모델 이름 404) → 운영자 텔레그램. 12/09 검토: 400 이면 경고 1줄뿐 조용히 전부 대체였다.
  const llmError = (status?: number, message = 'invalid_request_error: thinking.type disabled is not supported') =>
    Object.assign(new Error(message), status === undefined ? {} : { status });

  it('25. LLM 400 거절 → 운영자 알림 1번(5분 묶음 key·admin·high) — 글에 상태·모델·오류(HTML 이스케이프), 장소 글·오류 속 한글은 없음', async () => {
    generateContentMock.mockRejectedValueOnce(llmError(400, 'messages.0: 청간정 <bad> & thinking.type disabled is not supported'));
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    expect(alertMock).toHaveBeenCalledTimes(1);
    const arg = alertMock.mock.calls[0][0] as { message: string };
    expect(arg).toMatchObject({
      key: 'place-translate-llm-rejected', channel: 'admin', severity: 'high',
      context: { status: 400, route: 'translator-place', reason: 'llm-rejected' },
    });
    expect(arg.message).toContain('HTTP 400');
    expect(arg.message).toContain('mock-model');
    expect(arg.message).toContain('&lt;bad&gt; &amp; thinking.type disabled');
    expect(arg.message).not.toContain('<bad>');
    for (const t of THREE) expect(arg.message).not.toContain(t);
    expect(placeWarns()).toContainEqual([expect.stringContaining('batch failed'), expect.objectContaining({ reason: 'error', status: 400 })]);
  });

  it.each([401, 403, 404])('26. LLM %i 거절(키·권한·모델 이름) → 알림 1번', async (status) => {
    generateContentMock.mockRejectedValueOnce(llmError(status));
    await translatePlaceNames(THREE, 'en');
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toMatchObject({ context: { status } });
  });

  class LlmBlockedError extends Error { code = 'LLM_DAILY_LIMIT'; statusCode = 503; }
  it.each([
    ['408', llmError(408)], ['409', llmError(409)], ['429', llmError(429)], ['500', llmError(500)], ['529', llmError(529)],
    ['상태 없음', llmError()],
    ['하루 상한(LlmBlockedError — statusCode 만 있음)', new LlmBlockedError('LLM daily call limit reached')],
  ])('27. 저절로 낫거나 SDK 가 다시 거는 실패(%s) → 알림 0, 결과는 로마자', async (_label, err) => {
    generateContentMock.mockRejectedValueOnce(err);
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('28. 알림이 끝나지 않아도(텔레그램·Firestore 느림) 결과는 바로 돌아온다 · 문맥이 있으면 알림을 waitUntil 에 맡긴다', async () => {
    alertMock.mockImplementationOnce(() => new Promise(() => {}));
    generateContentMock.mockRejectedValueOnce(llmError(400));
    expect(await returnsWithin(translatePlaceNames(THREE, 'en'))).toBe('returned');
    const waitUntil = vi.fn();
    setVercelContext({ waitUntil });
    generateContentMock.mockRejectedValueOnce(llmError(400));
    await translatePlaceNames(['의상대'], 'en');
    expect(alertMock).toHaveBeenCalledTimes(2);
    expect(waitUntil).toHaveBeenCalledTimes(1); // 알림 1개(캐시 쓰기는 안 맡긴다)
  });

  it.each([
    ['문맥 읽기가 던짐', { get: () => { throw new Error('boom'); } }],
    ['문맥에 waitUntil 없음', { get: () => ({}) }],
    ['get 이 함수가 아님', { get: 'nope' }],
  ])('29. %s + LLM 400 → 알림은 그대로 1번, 결과는 로마자(던지지 않는다)', async (_label, store) => {
    setVercelStore(store);
    generateContentMock.mockRejectedValueOnce(llmError(400));
    expect(pairs(await translatePlaceNames(THREE, 'en'))).toEqual(allFallback(THREE));
    expect(alertMock).toHaveBeenCalledTimes(1);
  });

  it('30. Vercel 인데 요청 문맥이 없으면(알림을 못 맡김) 경고는 인스턴스당 1번', async () => {
    vi.stubEnv('VERCEL', '1');
    generateContentMock.mockRejectedValue(llmError(400));
    await translatePlaceNames(['청간정'], 'en');
    await translatePlaceNames(['죽서루'], 'en');
    expect(alertMock).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls.filter((c) => String(c[0]).includes('no Vercel request context'))).toHaveLength(1);
  });
});

describe('D. place-search — 결과 번역은 translatePlaceNames 1번(검색 1번 = 번역 LLM 1번)', () => {
  beforeEach(resetHandlerMocks);
  const ROW_A = { ...nv('월송정', '1294640000', '367100000', '경상북도 울진군 평해읍 월송리 362-2'),
    roadAddress: '경상북도 울진군 평해읍 월송정로 517', category: '여행,명소>정자' };
  const ROW_B = { ...nv('월송 한정식', '1283200000', '349800000', '경상남도 고성군 고성읍 동외리 1'),
    roadAddress: '경상남도 고성군 고성읍 중앙로 2', category: '음식점>한식' };
  const cells = (r: typeof ROW_A) => [r.title, r.address, r.roadAddress, r.category];
  const toEn = (t: string) => `EN ${t}`;
  const expectRow = (r: typeof ROW_A, translationSource: string) => expect.objectContaining({
    name: toEn(r.title), address: toEn(r.address), roadAddress: toEn(r.roadAddress), category: toEn(r.category),
    originalName: r.title, originalAddress: r.address, originalRoadAddress: r.roadAddress, originalCategory: r.category,
    translationSource,
  });

  it('13. lang=en 결과 2줄 → translatePlaceNames 1번, 글 8개, 셋째 인자 {ledger: search} · 응답 칸 이름·값 그대로', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Wolsongjeong: [ROW_A, ROW_B] });
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => ({ text: toEn(t), source: 'gemini', original: t })));
    const { status, body } = await search('Wolsongjeong', 'en');
    expect(status).toBe(200);
    expect(translateManyMock).toHaveBeenCalledTimes(1);
    const [texts, lang, opts] = translateManyMock.mock.calls[0];
    expect([...texts].sort()).toEqual([...cells(ROW_A), ...cells(ROW_B)].sort());
    expect(lang).toBe('en');
    expect(opts).toEqual({ ledger: 'search' });
    expect(translateMock).not.toHaveBeenCalled(); // 옛 한 글짜리 번역(줄마다 4번)은 안 부른다
    expect(body.items).toEqual([expectRow(ROW_A, 'gemini'), expectRow(ROW_B, 'gemini')]);
  });

  it('14. 4칸 중 1칸이 fallback → 그 줄만 partial_fallback(그 칸은 받은 글 그대로) · lang=ko → translatePlaceNames 0번', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Wolsongjeong: [ROW_A, ROW_B], 월송정: [ROW_A] });
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => (t === ROW_A.category
      ? { text: t, source: 'fallback', original: t }
      : { text: toEn(t), source: 'gemini', original: t })));
    const { body } = await search('Wolsongjeong', 'en');
    expect(body.items.map((i: any) => i.translationSource)).toEqual(['partial_fallback', 'gemini']);
    expect(body.items[0].category).toBe(ROW_A.category);
    expect(body.items[0].name).toBe(toEn(ROW_A.title));
    translateManyMock.mockClear();
    await search('월송정', 'ko');
    expect(translateManyMock).not.toHaveBeenCalled();
  });

  // 2026-12-12 (12/09 미리보기 실측: 이름이 붙은 주소 36칸 중 5칸이 `Ihwa Sikdang` / `Ihwa Restaurant` 처럼 이름 칸과 철자가 달랐다).
  // 주소 끝에 " " + 가게 이름이 붙은 칸은 이름을 뗀 앞부분만 번역하고, 응답에서 이름 칸 번역을 붙인다.
  const GBG = { ...nv('경복궁', '1269769000', '375788000', '서울특별시 종로구 세종로 1-1 경복궁'),
    roadAddress: '서울특별시 종로구 사직로 161 경복궁', category: '여행,명소>궁궐' };
  const GBG_JA: Record<string, string> = {
    '경복궁': '景福宮', '서울특별시 종로구 세종로 1-1': 'ソウル特別市 鍾路区 世宗路 1-1',
    '서울특별시 종로구 사직로 161': 'ソウル特別市 鍾路区 社稷路 161', '여행,명소>궁궐': '旅行,名所>宮殿',
  };

  it('15. 주소·도로명 끝에 가게 이름 → 번역에는 이름 뗀 앞부분만(배열은 줄 × 4칸 그대로) · 응답 주소 = 앞부분 번역 + " " + 이름 칸 번역 · original* 그대로', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Gyeongbokgung: [GBG] });
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => ({ text: GBG_JA[t] || `?${t}`, source: 'gemini', original: t })));
    const { body } = await search('Gyeongbokgung', 'ja');
    expect(translateManyMock.mock.calls[0][0]).toEqual(['경복궁', '서울특별시 종로구 세종로 1-1', '서울특별시 종로구 사직로 161', '여행,명소>궁궐']);
    expect(body.items[0]).toMatchObject({
      name: '景福宮', address: 'ソウル特別市 鍾路区 世宗路 1-1 景福宮', roadAddress: 'ソウル特別市 鍾路区 社稷路 161 景福宮',
      category: '旅行,名所>宮殿', originalName: '경복궁', originalAddress: GBG.address, originalRoadAddress: GBG.roadAddress,
      translationSource: 'gemini',
    });
  });

  it.each([
    ['주소 = 이름', '경복궁'],
    ['이름 뒤에 층이 붙음', '서울특별시 종로구 세종로 1-1 경복궁 2층'],
    ['띄어쓰기 없이 붙음', '서울특별시 종로구 세종로 1-1경복궁'],
    ['이름이 가운데', '서울특별시 종로구 경복궁 세종로 1-1'],
    ['빈 주소', ''],
  ])('16. 떼지 않는 경우(%s) → 그 칸은 통째로 번역(예전과 같다)', async (_label, address) => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Gyeongbokgung: [{ ...GBG, address }] });
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => ({ text: t ? toEn(t) : t, source: t ? 'gemini' : 'original', original: t })));
    const { body } = await search('Gyeongbokgung', 'en');
    const sent = translateManyMock.mock.calls[0][0];
    expect(sent[1]).toBe(address);
    expect(sent[2]).toBe('서울특별시 종로구 사직로 161'); // 도로명은 따로 본다(이쪽은 뗀다)
    expect(body.items[0].address).toBe(address ? toEn(address) : '');
    expect(body.items[0].roadAddress).toBe(`${toEn('경복궁')}, ${toEn('서울특별시 종로구 사직로 161')}`);
    expect(body.items[0].originalAddress).toBe(address);
  });

  it.each([
    ['en', 'EN 경복궁, EN 서울특별시 종로구 세종로 1-1'],
    ['zh', 'ZH 서울특별시 종로구 세종로 1-1 ZH 경복궁'],
  ])('16-1. 붙이는 모양 — %s (en = 이름 앞 + 쉼표, 12/09 모델 답 꼴 · ja·zh = 끝)', async (lang, want) => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Gyeongbokgung: [GBG] });
    const tag = lang.toUpperCase();
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => ({ text: `${tag} ${t}`, source: 'gemini', original: t })));
    const { body } = await search('Gyeongbokgung', lang);
    expect(body.items[0].address).toBe(want);
    expect(body.items[0].name).toBe(`${tag} 경복궁`);
  });

  it('17. 이름 칸이 로마자 대체(fallback)여도 주소 끝 이름은 이름 칸과 같은 글 · 출처는 예전처럼 partial_fallback', async () => {
    toKoMock.mockResolvedValue(null);
    const ROW = { ...nv('경복궁 노원점', '1270600000', '376500000', '서울특별시 노원구 상계동 1021-1 경복궁 노원점'),
      roadAddress: '서울특별시 노원구 동일로 1608 2층', category: '' };
    naverReturns({ 'Gyeongbokgung Nowon': [ROW] });
    const JA: Record<string, { text: string; source: string }> = {
      '경복궁 노원점': { text: 'Gyeongbokgung Nowonjeom', source: 'fallback' },
      '서울특별시 노원구 상계동 1021-1': { text: 'ソウル特別市 ノウォン区 サンゲ洞 1021-1', source: 'gemini' },
      '서울특별시 노원구 동일로 1608 2층': { text: 'ソウル特別市 ノウォン区 トンイルロ 1608 2階', source: 'gemini' },
    };
    translateManyMock.mockImplementation(async (texts) => texts.map((t) => ({ ...(JA[t] || { text: t, source: 'original' }), original: t })));
    const { body } = await search('Gyeongbokgung Nowon', 'ja');
    expect(body.items[0]).toMatchObject({
      name: 'Gyeongbokgung Nowonjeom',
      address: 'ソウル特別市 ノウォン区 サンゲ洞 1021-1 Gyeongbokgung Nowonjeom',
      roadAddress: 'ソウル特別市 ノウォン区 トンイルロ 1608 2階',
      translationSource: 'partial_fallback',
    });
  });
});

// 2026-12-19 web-10-03: "롯데호텔" 은 호텔 안 식당만, "명동"·"이태원" 은 주민센터가 첫 줄이었다 → 맞는 줄이 없을 때만 한 번 더 찾는다.
// 이름·분류 = 운영 실측 응답 그대로(2026-12-19). 좌표는 줄을 구분하려고 붙인 값이다.
describe('E. place-search — 숙박·거리를 한 번 더 찾아 앞에 올리기', () => {
  beforeEach(resetHandlerMocks);
  afterEach(() => { vi.useRealTimers(); });

  const seen: string[] = [];
  const rows = (list: [string, string][]) => list.map(([title, category]) => {
    if (!seen.includes(title)) seen.push(title);
    const n = seen.indexOf(title); // 같은 이름 = 같은 좌표(같은 곳)
    return { ...nv(title, String(1269800000 + n * 1000), String(375600000 + n * 1000)), category };
  });
  const LOTTE = rows([['더그랜드롯데 서울 라세느', '음식점>뷔페'], ['더그랜드롯데 서울 델리카한스', '카페,디저트>베이커리'],
    ['더그랜드롯데 서울 무궁화', '한식>한정식'], ['피에르가니에르서울', '음식점>프랑스음식'], ['더그랜드롯데 서울 도림', '중식>중식당']]);
  const LOTTE_STAY = rows([['더그랜드롯데 서울', '숙박>호텔'], ['더그랜드롯데 서울 이그제큐티브 타워', '숙박>호텔'],
    ['롯데시티호텔 명동', '숙박>호텔'], ['롯데시티호텔 마포', '숙박>호텔'], ['L7 명동 바이 롯데호텔', '숙박>호텔']]);
  const SHILLA = rows([['서울신라호텔', '숙박>호텔'], ['서울신라호텔 콘티넨탈', '음식점>프랑스음식'], ['서울신라호텔 라연', '음식점>한식'],
    ['신라스테이 광화문', '숙박>호텔'], ['신라스테이 서대문', '숙박>호텔']]);
  const ITAEWON = rows([['이태원2동 주민센터', '행정복지센터'], ['이태원1동주민센터', '행정복지센터'], ['로투스하우스', '음식점>아시아음식'],
    ['스모크타운 이태원점', '음식점>양식'], ['이태원사랑방', '술집>요리주점']]);
  const ITAEWON_STREET = rows([['이태원거리', '여행,명소>거리,골목'], ['경리단길', '여행,명소>문화거리'], ['이태원세계음식거리', '여행,명소>먹자거리'],
    ['이태원세계음식문화거리', '여행,명소>문화거리'], ['이태원앤틱가구거리', '여행,명소>거리,골목']]);
  const MYEONGDONG = rows([['회현동주민센터', '행정복지센터'], ['명동 주민센터', '행정복지센터']]);
  const MYEONGDONG_STREET = rows([['명동거리', '여행,명소>거리,골목'], ['이디야커피 명동거리점', '카페,디저트>카페'], ['메이원호텔', '숙박>호텔'],
    ['올리브영 명동거리점', '쇼핑,유통>H&B스토어'], ['명동문고 명동성당점', '쇼핑,유통>서점']]);
  const INSADONG = rows([['인사동문화의거리', '여행,명소>문화거리']]);
  const titles = (list: { title: string }[]) => list.map((r) => r.title);
  const names = (body: any) => body.items.map((i: any) => i.originalName || i.name);

  it('1. Lotte Hotel Seoul(en): 식당뿐 → "롯데호텔 서울 숙박" 을 더 찾아 호텔 3줄이 앞, 예전 첫 줄은 남고 번역은 1번', async () => {
    toKoMock.mockResolvedValue('롯데호텔 서울');
    naverReturns({ 'Lotte Hotel Seoul': LOTTE, '롯데호텔 서울': LOTTE, '롯데호텔 서울 숙박': LOTTE_STAY });
    const { body } = await search('Lotte Hotel Seoul', 'en', '5');
    expect(queriesSent()).toEqual(['Lotte Hotel Seoul', '롯데호텔 서울', '롯데호텔 서울 숙박']);
    expect(names(body)).toEqual([...titles(LOTTE_STAY).slice(0, 3), ...titles(LOTTE).slice(0, 2)]);
    expect(body.queryKo).toBe('롯데호텔 서울');
    expect(translateManyMock).toHaveBeenCalledTimes(1);
  });

  // 2026-12-19 미리보기 실측: 차터 칸은 10줄을 부른다. 영어 그대로 찾은 결과에 다른 호텔(프레지던트 호텔)이 끼어 있어 "숙박 줄이 이미 있다"로 보고 안 찾았다.
  it('1-1. 10줄 화면: 영어 검색에 딸려 온 다른 호텔은 숙박 줄로 안 친다 → 호텔을 더 찾아 앞에', async () => {
    const ko = rows([['피에르가니에르서울', '음식점>프랑스음식'], ['더그랜드롯데 서울 라세느', '음식점>뷔페'], ['더그랜드롯데 서울 델리카한스', '카페,디저트>베이커리'],
      ['시그니엘 서울 STAY', '음식점>프랑스음식'], ['롯데호텔 월드 라세느', '음식점>뷔페']]);
    const raw = rows([['피에르가니에르서울', '음식점>프랑스음식'], ['더그랜드롯데 서울 도림', '중식>중식당'], ['더그랜드롯데 서울 무궁화', '한식>한정식'],
      ['프레지던트 호텔', '숙박>호텔'], ['더그랜드롯데 서울 모모야마', '음식점>일식>일식당']]);
    toKoMock.mockResolvedValue('롯데호텔 서울');
    naverReturns({ 'Lotte Hotel Seoul': raw, '롯데호텔 서울': ko, '롯데호텔 서울 숙박': LOTTE_STAY });
    const { body } = await search('Lotte Hotel Seoul', 'en', '10');
    expect(queriesSent()).toEqual(['Lotte Hotel Seoul', '롯데호텔 서울', '롯데호텔 서울 숙박']);
    expect(names(body)).toEqual([...titles(LOTTE_STAY).slice(0, 3), titles(ko)[0], '프레지던트 호텔', ...titles(ko).slice(1), '더그랜드롯데 서울 도림']);
  });

  it('1-2. 한글 검색 결과에 숙박 줄이 있으면(Shilla Hotel Seoul, 10줄) 더 찾지 않는다', async () => {
    toKoMock.mockResolvedValue('신라호텔 서울');
    naverReturns({ 'Shilla Hotel Seoul': LOTTE, '신라호텔 서울': SHILLA });
    const { body } = await search('Shilla Hotel Seoul', 'en', '10');
    expect(queriesSent()).toEqual(['Shilla Hotel Seoul', '신라호텔 서울']);
    expect(names(body)[0]).toBe('서울신라호텔');
  });

  it('1-3. 영어 검색에만 나온 호텔은 예전 첫 줄 바로 뒤에 남는다(5줄 화면에서도 안 잘린다)', async () => {
    toKoMock.mockResolvedValue('신라호텔 서울');
    naverReturns({ 'Shilla Hotel Seoul': SHILLA.slice(0, 1), '신라호텔 서울': LOTTE.slice(0, 3), '신라호텔 서울 숙박': LOTTE_STAY });
    const { body } = await search('Shilla Hotel Seoul', 'en', '5');
    expect(names(body)).toEqual([...titles(LOTTE_STAY).slice(0, 3), titles(LOTTE)[0], '서울신라호텔']);
  });

  it('1-4. 손님이 영문 상호를 그대로 침(대소문자·띄어쓰기 무시) → 그 줄이 첫 줄, 호텔을 더 찾지 않는다', async () => {
    const GRILL = rows([['Hotel Blue Grill', '음식점>양식']]);
    toKoMock.mockResolvedValue('호텔 블루 그릴');
    naverReturns({ 'hotel blue grill': [...GRILL, ...LOTTE_STAY.slice(0, 1)], '호텔 블루 그릴': GRILL });
    const { body } = await search('hotel blue grill', 'en', '5');
    expect(queriesSent()).toEqual(['hotel blue grill', '호텔 블루 그릴']);
    expect(names(body)[0]).toBe('Hotel Blue Grill');
  });

  it('1-5. 호텔 안 식당을 찾는 검색(Lotte Hotel Seoul La Seine) → 다른 호텔이 여럿 끼어도 그 식당 줄이 남는다', async () => {
    const LA_SEINE = rows([['더그랜드롯데 서울 라세느', '음식점>뷔페']]);
    toKoMock.mockResolvedValue('롯데호텔 서울 라세느');
    naverReturns({ 'Lotte Hotel Seoul La Seine': rows([['프레지던트 호텔', '숙박>호텔'], ['롯데시티호텔 마포', '숙박>호텔']]), '롯데호텔 서울 라세느': LA_SEINE, '롯데호텔 서울 라세느 숙박': LOTTE_STAY });
    const { body } = await search('Lotte Hotel Seoul La Seine', 'en', '5');
    expect(names(body)).toEqual([...titles(LOTTE_STAY).slice(0, 3), '더그랜드롯데 서울 라세느', '프레지던트 호텔']);
  });

  it('1-6. 영문 상호 그대로인 호텔이 있으면(Itaewon Hotel) 거리 검색으로도 넘어가지 않는다', async () => {
    const HOTEL = rows([['Itaewon Hotel', '숙박>호텔']]);
    toKoMock.mockResolvedValue('이태원 호텔');
    naverReturns({ 'Itaewon Hotel': HOTEL, '이태원 호텔': ITAEWON.slice(0, 4), '이태원 호텔거리': ITAEWON_STREET });
    const { body } = await search('Itaewon Hotel', 'en', '5');
    expect(queriesSent()).toEqual(['Itaewon Hotel', '이태원 호텔']);
    expect(names(body)).toContain('Itaewon Hotel');
  });

  it('1-7. 첫 검색이 0건인 호텔 이름 → 더 찾은 호텔만 보낸다(오류 없음)', async () => {
    naverReturns({ 롯데호텔: [], '롯데호텔 숙박': LOTTE_STAY });
    const { status, body } = await search('롯데호텔', 'ko', '5');
    expect(status).toBe(200);
    expect(names(body)).toEqual(titles(LOTTE_STAY).slice(0, 3));
  });

  it('2. 롯데호텔(ko) → 숙박 검색 1번 더, 첫 줄 숙박, ko 응답에도 queryKo(화면이 다시 줄 세우지 않게)', async () => {
    naverReturns({ 롯데호텔: LOTTE, '롯데호텔 숙박': LOTTE_STAY });
    const { body } = await search('롯데호텔', 'ko', '5');
    expect(queriesSent()).toEqual(['롯데호텔', '롯데호텔 숙박']);
    expect(body.items[0]).toMatchObject({ name: '더그랜드롯데 서울', category: '숙박>호텔' });
    expect(body.queryKo).toBe('롯데호텔');
    expect(toKoMock).not.toHaveBeenCalled();
  });

  it.each([
    ['3. 숙박 줄이 이미 있음', '신라호텔 서울', SHILLA],
    ['3-1. "숙박"만 쓴 검색', '이태원 숙박', ITAEWON],
    ['6. 주민센터를 찾는 검색', '명동 주민센터', MYEONGDONG],
    ['6-2. 숫자 붙은 행정동 이름', '이태원2동', ITAEWON],
    ['6-1. 이미 "거리"로 끝나는 검색', '명동거리', MYEONGDONG],
    ['7. 첫 줄이 행정복지센터가 아님', '인사동', INSADONG],
  ])('%s(%s) → 네이버 1번, 응답은 예전 그대로', async (_label, query, list) => {
    naverReturns({ [query]: list });
    const { body } = await search(query, 'ko', '5');
    expect(queriesSent()).toEqual([query]);
    expect(Object.keys(body)).toEqual(['items', 'lang']);
    expect(names(body)).toEqual(titles(list));
  });

  it.each([
    ['검색 실패(500)', '롯데호텔', LOTTE, '롯데호텔 숙박', 500],
    ['0건', '롯데호텔', LOTTE, '롯데호텔 숙박', []],
    ['숙박 아닌 줄만', '롯데호텔', LOTTE, '롯데호텔 숙박', LOTTE],
    ['거리 0건 — 주민센터 줄도 제자리', '이태원', ITAEWON, '이태원거리', []],
  ] as [string, string, any[], string, any[] | number][])('4. 더 찾은 것이 %s → 예전 결과 그대로, queryKo 없음', async (_label, query, list, more, answer) => {
    naverReturns({ [query]: list, [more]: answer });
    const { status, body } = await search(query, 'ko', '5');
    expect(status).toBe(200);
    expect(queriesSent()).toEqual([query, more]);
    expect(names(body)).toEqual(titles(list));
    expect(Object.keys(body)).toEqual(['items', 'lang']);
  });

  it('5. 명동(ko) → 명동거리가 첫 줄, 거리 검색의 가게는 안 올리고 주민센터 줄은 뒤로', async () => {
    naverReturns({ 명동: MYEONGDONG, 명동거리: MYEONGDONG_STREET });
    const { body } = await search('명동', 'ko');
    expect(queriesSent()).toEqual(['명동', '명동거리']);
    expect(names(body)).toEqual(['명동거리', ...titles(MYEONGDONG)]);
    expect(body.queryKo).toBe('명동');
  });

  it('5-1. 이태원(en 화면에서 한글로 침) → 거리 3줄 → 가게 → 주민센터 순서, 올리는 줄은 3줄까지', async () => {
    naverReturns({ 이태원: ITAEWON, 이태원거리: ITAEWON_STREET });
    const { body } = await search('이태원', 'en');
    expect(names(body)).toEqual([...titles(ITAEWON_STREET).slice(0, 3), ...titles(ITAEWON).slice(2), ...titles(ITAEWON).slice(0, 2)]);
    expect(body.queryKo).toBe('이태원');
  });

  it('8. 숙박 낱말 + 첫 줄 주민센터 → 숙박 검색만(네이버 2번)', async () => {
    naverReturns({ '이태원 호텔': ITAEWON });
    await search('이태원 호텔', 'ko');
    expect(queriesSent()).toEqual(['이태원 호텔', '이태원 호텔 숙박']);
  });

  it('10. 호텔 안 식당 이름을 정확히 침 → 그 줄이 있으면 호텔을 더 찾아 올리지 않는다', async () => {
    naverReturns({ '서울신라호텔 라연': SHILLA.filter((r) => r.title === '서울신라호텔 라연'), '서울신라호텔 라연 숙박': SHILLA });
    const { body } = await search('서울신라호텔 라연', 'ko', '5');
    expect(queriesSent()).toEqual(['서울신라호텔 라연']);
    expect(names(body)[0]).toBe('서울신라호텔 라연');
  });

  // 시간 상한: 첫 검색이 느렸으면 더 찾지 않는다(maxDuration 15초 안). 더 찾는 검색은 2.5초에 끊는다.
  it.each([
    [3900, ['롯데호텔', '롯데호텔 숙박']],
    [4100, ['롯데호텔']], // 외국어 화면은 뒤에 번역 8초가 더 있다: 4 + 2.5 + 8 < 15
  ])('9. 첫 검색에 %ims → 보낸 검색어 %j', async (ms, sent) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    naverReturns({ 롯데호텔: LOTTE, '롯데호텔 숙박': LOTTE_STAY });
    const answer = axiosGetMock.getMockImplementation()!;
    axiosGetMock.mockImplementationOnce(async (...args: any[]) => { vi.setSystemTime(Date.now() + ms); return answer(...args); });
    const { body } = await search('롯데호텔', 'ko', '5');
    expect(queriesSent()).toEqual(sent);
    expect('queryKo' in body).toBe(sent.length > 1);
    if (sent.length > 1) expect(axiosGetMock.mock.calls[1][1].timeout).toBe(2500);
  });
});
