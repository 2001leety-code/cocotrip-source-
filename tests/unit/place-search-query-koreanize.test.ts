/**
 * 묶음 1 (2026-12-09) — 외국어 장소 검색어를 한글 검색어로 바꿔 네이버에 한 번 더 묻는다.
 * 운영에서 본 것: `Wolsongjeong`(en) → 경남 고성 식당 1건(찾던 곳 = 경북 울진 월송정).
 * 원인: 한글 색인(네이버 지역 검색)에 영어를 그대로 물었다. 번역은 결과에만 있었다.
 *
 * 잠금:
 *   A. handler — 언제 바꾸나(lang en/ja/zh + 한글 없음 + 영문 4자↑ 또는 한자·가나 2자↑) · 합치는 순서(한글 검색 먼저)
 *      · 같은 곳 1번 · 번역 전에 limit 으로 자르기 · 실패는 조용히 예전 결과 · lang=ko 는 그대로.
 *   B. toKoreanPlaceQuery — 답 검사(한 줄·한글 2자↑·40자↓·NONE 아님) · throw 없음 · 3초 · 메모리 캐시만(Firestore 안 씀).
 * 실제 네이버·LLM 은 부르지 않는다(axios·llm 모킹).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const axiosGetMock = vi.hoisted(() => vi.fn());
const toKoMock = vi.hoisted(() => vi.fn());
const translateMock = vi.hoisted(() => vi.fn(async (text: string) => ({ text, source: 'original' })));
const generateContentMock = vi.hoisted(() => vi.fn());
const createLlmMock = vi.hoisted(() => vi.fn<(cfg?: unknown, ctx?: Record<string, unknown>) => unknown>(
  () => ({ modelId: 'mock-model', generateContent: generateContentMock })));
const setCachedTranslationMock = vi.hoisted(() => vi.fn(async () => {}));
const getCachedTranslationMock = vi.hoisted(() => vi.fn(
  async (): Promise<{ translatedText: string; source: string } | null> => null));
const rateLimitMock = vi.hoisted(() => vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true })));

vi.mock('axios', () => ({ default: { get: axiosGetMock } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => null }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({
  checkIpRateLimit: rateLimitMock,
  getClientIp: () => '1.2.3.4',
}));
// A 부분(handler)은 번역기를 통째로 모킹한다. B 부분은 vi.importActual 로 진짜 번역기를 쓰되 LLM 만 모킹.
vi.mock('../../api/_shared/translator.js', () => ({
  translatePlaceName: translateMock,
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

describe('A. place-search — 외국어 검색어를 한글로 바꿔 한 번 더 찾기', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('NAVER_CLIENT_ID', 'live-id');
    vi.stubEnv('NAVER_CLIENT_SECRET', 'live-secret');
    for (const k of ['NAVER_LOCAL_SEARCH_CLIENT_ID', 'NAVER_LOCAL_SEARCH_SECRET', 'NAVER_DEVELOPERS_CLIENT_ID',
      'NAVER_DEVELOPERS_SECRET', 'NCP_CLIENT_ID', 'NCP_CLIENT_SECRET']) vi.stubEnv(k, '');
    axiosGetMock.mockReset();
    toKoMock.mockReset();
    translateMock.mockClear();
    vi.resetModules(); // 모듈 안 lastGoodSource 초기화
  });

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

  it('8. 10건 + 10건, limit=10 → 10건(한글 검색 쪽 먼저), 번역은 자른 뒤라 40번 이하', async () => {
    const many = (prefix: string, base: number) => Array.from({ length: 10 }, (_, i) =>
      nv(`${prefix}${i}`, String(1270000000 + base + i * 1000), String(375000000 + base + i * 1000)));
    toKoMock.mockResolvedValue('월송정');
    naverReturns({ Wolsongjeong: many('영어', 500000), 월송정: many('한글', 0) });
    const { body } = await search('Wolsongjeong', 'en', '10');
    expect(body.items).toHaveLength(10);
    expect(body.items.every((i: any) => i.originalName.startsWith('한글'))).toBe(true);
    expect(translateMock.mock.calls.length).toBeLessThanOrEqual(40);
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
  it('11. 검색 결과 번역은 전부 검색 전용 장부(ledger: search)로 부른다', async () => {
    toKoMock.mockResolvedValue(null);
    naverReturns({ Wolsongjeong: [GOSEONG] });
    await search('Wolsongjeong', 'en');
    expect(translateMock.mock.calls.length).toBe(4); // 이름·주소·도로명·분류
    for (const call of translateMock.mock.calls as unknown[][]) expect(call[2]).toEqual({ ledger: 'search' });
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
    answer('Bwek Diner');
    await actual.translatePlaceName('뷁뷁 쀍쀍', 'en', { ledger: 'search' });
    expect(createLlmMock.mock.calls.at(-1)?.[1]).toMatchObject({ role: 'translate', ledger: 'search' });
    await actual.translatePlaceName('쀍쀍 뷁뷁', 'en');
    expect(createLlmMock.mock.calls.at(-1)?.[1]?.ledger).toBeUndefined();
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

  it('한글이 든 검색어는 바꾸지 않는다(LLM 0번)', async () => {
    expect(await toKoreanPlaceQuery('월송정')).toBeNull();
    expect(generateContentMock).not.toHaveBeenCalled();
  });
});

// 2026-12-09 미리보기 4차 실측(build dea27c0a, /charter 에 "Lahan Select Gyeongju"): 검색 결과 번역 20칸 중 3칸에 모델 혼잣말이
// 붙어 손님 주소창에 그대로 떴다(LEAK = 그때 응답 그대로). 이름·주소·분류 번역은 한 줄이다 → 줄이 둘 이상이면 실패로 본다.
// 운영은 같은 검색에 1줄만 나와 안 보였고, 한글 검색을 더하면서 번역할 줄이 늘어 드러났다.
describe('C. translatePlaceName — 답은 한 줄(모델 혼잣말이 손님 화면에 안 나가게)', () => {
  let translatePlaceName: (t: string, lang: string) => Promise<{ text: string; source: string }>;
  const answer = (text: string) => generateContentMock.mockResolvedValue({ response: { text: () => text } });
  const KO = '라한셀렉트 경주 더플레이트';
  const LEAK = 'Ralla Select Gyeongju The Plate\n\nWait, I need to correct that. The output should be:\n\nRaon Select Gyeongju The Plate';

  beforeEach(async () => {
    vi.useRealTimers();
    vi.resetModules();
    generateContentMock.mockReset();
    setCachedTranslationMock.mockClear();
    getCachedTranslationMock.mockReset();
    getCachedTranslationMock.mockResolvedValue(null);
    const actual: any = await vi.importActual('../../api/_shared/translator.js');
    translatePlaceName = actual.translatePlaceName;
  });

  it('줄이 둘 이상인 답 → 원문 그대로(fallback) · 캐시에 안 씀', async () => {
    answer(LEAK);
    expect(await translatePlaceName(KO, 'en')).toEqual({ text: KO, source: 'fallback' });
    expect(setCachedTranslationMock).not.toHaveBeenCalled();
  });

  it('한 줄 답은 그대로 쓰고 캐시에 쓴다(막는 것은 여러 줄뿐)', async () => {
    answer('Lahan Select Gyeongju The Plate');
    expect(await translatePlaceName(KO, 'en')).toEqual({ text: 'Lahan Select Gyeongju The Plate', source: 'gemini' });
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(1);
  });

  it('캐시에 이미 든 여러 줄 값은 없는 것으로 보고 다시 번역한다(좋은 답이 오면 덮어씀)', async () => {
    getCachedTranslationMock.mockResolvedValue({ translatedText: LEAK, source: 'gemini' });
    answer('Lahan Select Gyeongju The Plate');
    expect(await translatePlaceName(KO, 'en')).toEqual({ text: 'Lahan Select Gyeongju The Plate', source: 'gemini' });
    expect(setCachedTranslationMock).toHaveBeenCalledTimes(1);
  });
});
