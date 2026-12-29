/**
 * MOOD "일정 붙여넣기" — 사람마다 다르게 쓴 글 18개를 끝까지 따라가 본다 (2026-12-29).
 *
 * 정답(날짜, 장소 순서, 시각, 이용 시간, 킬로수, 금액, 사람에게 물어야 할 것)을 먼저 손으로 적어 두고 견준다.
 * 진짜로 도는 것: 붙여넣기 API, 경로 계산(mood-route), 요금 셈(mood-pricing), 화면의 시각/확인 규칙(moodPasteReview).
 * 가짜: AI 답(tests/fixtures/mood-paste-cases.json, 다른 AI 가 흉내 낸 두 벌), 네이버(아래 표), 로그인, 자료 저장소.
 * 그래서 이 시험은 "AI 가 이렇게 답하면 예약이 맞는가"를 보는 것이고, 진짜 Gemini 가 그렇게 답하는지는 보지 못한다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Reply = { stops: unknown[]; flights: unknown[] };
const CASES = (JSON.parse(readFileSync(resolve(__dirname, '../fixtures/mood-paste-cases.json'), 'utf8')) as {
  cases: Record<string, { text: string; replyA: Reply; replyB: Reply }>;
}).cases;

const h = vi.hoisted(() => ({ reply: '' , searched: [] as string[] }));

vi.mock('../../api/_shared/llm/index.js', () => ({
  createLlmModel: () => ({ modelId: 'fake', generateContent: async () => ({ response: { text: () => h.reply } }) }),
  resolveLlmApiKey: () => 'fake', runWithLlmContext: (_: unknown, fn: () => unknown) => fn(), wantsLlmMock: () => false,
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ get: async () => ({ forEach() {} }), doc: () => ({ get: async () => ({ exists: true, data: () => ({ emails: ['ops@example.test'] }) }) }) }) }),
}));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'ops@example.test', emailVerified: true }) }));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: () => {} }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: async () => {} }));
vi.mock('../../api/place-search.js', () => ({
  naverCoordToWgs84: (x: number, y: number) => ({ lng: x, lat: y }),
  resolveCredentialCandidates: () => [{ id: 'fake', secret: 'fake' }],
}));
// 네이버 지도: 좌표는 장소 번호이고, 거리는 아래 표의 구간을 더한 값이다.
vi.mock('axios', () => ({ default: { get: async (url: string, { params }: { params: Record<string, string> }) => {
  if (url.includes('geocode')) {
    const spot = spotOfAddress(params.query);
    return { status: 200, data: { addresses: spot ? [{ x: String(spot), y: '37' }] : [] } };
  }
  const ids = [params.start, ...(params.waypoints ? params.waypoints.split('|') : []), params.goal].map((c) => Number(c.split(',')[0]));
  const km = ids.slice(1).reduce((sum, id, i) => sum + leg(ids[i], id), 0);
  return { status: 200, data: { code: 0, route: { traoptimal: [{ summary: { distance: km * 1000, duration: 600000, tollFare: 0 }, path: [] }] } } };
} } }));

import handler from '../../api/mood-parse-schedule.js';
import { computeRoute } from '../../api/_shared/mood-route.js';
import { computeMoodTotalKRW } from '../../api/_shared/mood-pricing.js';
import { guessDayService, nextIsoDate, readPasteTiming, reviewPaste, sortStopsByTime, stopsOfDay, type PasteDay, type PasteStop } from '../../src/lib/moodPasteReview';

type Stop = PasteStop & { order: number; address: string; lat: number; lng: number };
type Body = { ok: boolean; stops: Stop[]; days: PasteDay[]; leftoverTimes: string[]; cancelled: string[] };

// 장소 번호: 1 신라호텔, 2 청담 샵, 3 성수 스튜디오, 4 코엑스, 5 파주 스튜디오, 6 이태원로 222, 7 상암 MBC, 8 남이섬,
//           9 인천공항 T2, 10 김포공항, 11 PICNIC, 12 강남, 13 홍대, 14 강화도
const ADDRESS: Array<[RegExp, number]> = [
  [/동호로 249/, 1], [/압구정로 420/, 2], [/연무장길 40/, 3], [/영동대로 513/, 4], [/회동길 145/, 5], [/이태원로 222/, 6],
  [/성암로 267/, 7], [/남이섬길 1/, 8], [/제2터미널대로 446/, 9], [/하늘길 112/, 10], [/퇴계로6가길 30/, 11],
  [/^강남$/, 12], [/^홍대$/, 13], [/^강화도$/, 14],
];
function spotOfAddress(q: string) { return ADDRESS.find(([re]) => re.test(q))?.[1]; }
const SHOPS: Record<string, [string, number]> = {
  신라호텔: ['서울 중구 동호로 249', 1], 신라: ['서울 중구 동호로 249', 1], 코엑스: ['서울 강남구 영동대로 513', 4],
  '상암 MBC': ['서울 마포구 성암로 267', 7], 남이섬: ['강원 춘천시 남산면 남이섬길 1', 8], '성수 스튜디오': ['서울 성동구 연무장길 40', 3],
  '파주 스튜디오': ['경기 파주시 회동길 145', 5], '인천공항 T2': ['인천 중구 제2터미널대로 446', 9], 김포공항: ['서울 강서구 하늘길 112', 10],
  // 이름만으로 찾으면 나오는 엉뚱한 가게. 예약에 들어가면 안 된다.
  지수님: ['부산 해운대구 엉뚱로 1', 99], 샵: ['부산 해운대구 엉뚱로 2', 98], 스튜디오: ['부산 해운대구 엉뚱로 3', 97], 귀가: ['부산 해운대구 엉뚱로 4', 96],
};
const LEGS: Record<string, number> = {
  '1-2': 6, '2-3': 5, '1-3': 7, '4-6': 11, '4-7': 24, '6-7': 10, '1-4': 9, '4-5': 45, '1-5': 35, '1-9': 62, '1-8': 75, '1-10': 22,
  '4-9': 72, '2-6': 5, '2-5': 42, '1-11': 2, '2-4': 3, '3-4': 6, '1-7': 14, '3-7': 12, '12-13': 15, '13-14': 60,
};
function leg(a: number, b: number) {
  if (a === b) return 0;
  const km = LEGS[`${Math.min(a, b)}-${Math.max(a, b)}`];
  if (km === undefined) throw new Error(`구간 표에 없음: ${a}-${b}`);
  return km;
}

async function parse(text: string, reply: Reply): Promise<Body> {
  h.reply = JSON.stringify(reply);
  let body = '';
  const res = { writeHead: () => res, end: (b: string) => { body = b; return res; } };
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { text } }, res);
  return JSON.parse(body);
}

const LIMITS = { minHours: 3, maxHours: 15 };

/** 화면이 하는 일을 그대로: 그날 장소, 시각, 추천 서비스, 확인할 것, 그리고 서버가 뺄 금액. */
async function readDay(body: Body, key: string | null, options: { sorted?: boolean } = {}) {
  const day = body.days.find((d) => d.key === key) || (body.days.length === 1 ? body.days[0] : null);
  let stops = stopsOfDay(body.stops, key);
  if (options.sorted) stops = sortStopsByTime(stops);
  const timing = readPasteTiming(stops, LIMITS);
  const guess = guessDayService(stops);
  const date = day?.date ? (timing.startsNextDay ? nextIsoDate(day.date) : day.date) : '2026-12-29';
  const startTime = timing.startTime || '10:00';
  const durationHours = timing.durationHours || 3;
  const checks = reviewPaste({ stops, day, date, startTime, durationHours, timing, service: guess.service, touched: {}, leftoverTimes: body.leftoverTimes, cancelled: body.cancelled });
  const blocked = stops.some((s) => !s.geocodeOk);
  let km: number | null = null;
  let won: number | null = null;
  if (!blocked) {
    const [origin, destination] = [stops[0].address, stops[stops.length - 1].address];
    const waypoints = stops.slice(1, -1).map((s) => s.address);
    const via = await computeRoute({ origin, destination, waypoints });
    if (!via.ok) throw new Error(`길 실패 ${via.error}`);
    km = via.km;
    const direct = guess.service === 'airport' && waypoints.length ? await computeRoute({ origin, destination }) : null;
    won = computeMoodTotalKRW({
      serviceType: guess.service, durationHours, km: guess.service === 'airport' ? 0 : km, tollKRW: 0, airportCode: guess.airportCode || undefined,
      airportDetourKm: direct && direct.ok ? Math.max(0, km - direct.km) : 0,
    }).amountKRW;
  }
  return {
    date, places: stops.map((s) => s.label), spots: stops.map((s) => s.lng),
    times: stops.map((s) => (s.leaveTime ? `${s.timeHint}~${s.leaveTime}` : s.timeHint)),
    start: startTime, hours: durationHours, km, won, service: guess.service, airport: guess.airportCode, way: guess.airportDirection,
    blocked, asks: checks.map((c) => c.code).filter((c) => c !== 'place-search'), text: checks.map((c) => c.text).join(' '),
  };
}

const saved = { id: process.env.NCP_CLIENT_ID, secret: process.env.NCP_CLIENT_SECRET };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T03:00:00Z') });
  process.env.NCP_CLIENT_ID = 'fake'; process.env.NCP_CLIENT_SECRET = 'fake';
  h.searched.length = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    const q = new URL(url).searchParams.get('query') || '';
    h.searched.push(q);
    const hit = SHOPS[q];
    return { ok: true, status: 200, json: async () => ({ items: hit ? [{ roadAddress: hit[0], mapx: hit[1], mapy: 37 }] : [] }) };
  });
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals();
  if (saved.id === undefined) delete process.env.NCP_CLIENT_ID; else process.env.NCP_CLIENT_ID = saved.id;
  if (saved.secret === undefined) delete process.env.NCP_CLIENT_SECRET; else process.env.NCP_CLIENT_SECRET = saved.secret;
});

const replies = (id: string) => [['고친 안내문의 답', CASES[id].replyA], ['옛 안내문의 답', CASES[id].replyB]] as Array<[string, Reply]>;

/** 하루짜리 글의 정답. */
const ANSWERS: Array<{ id: string; name: string; want: Record<string, unknown> }> = [
  { id: 'c01', name: '경유가 있는 하루, 날짜에 요일', want: { date: '2027-01-05', spots: [1, 2, 3, 1], times: ['09:00', '10:00', '11:30', '18:00'], hours: 9, km: 18, won: 360000, service: 'manager', asks: [] } },
  { id: 'c02', name: '오전, 낮, 저녁, 밤으로 쓴 시간대별', want: { date: '2026-12-30', spots: [6, 4, 7, 6], times: ['08:30', '12:00', '19:00', '23:00'], hours: 15, km: 45, won: 600000, asks: ['date-relative'] } },
  { id: 'c03', name: '화살표 한 줄, 시각은 처음과 끝만', want: { date: '2027-01-06', spots: [1, 4, 5, 1], start: '10:00', hours: 10, km: 89, won: 453400, asks: [] } },
  { id: 'c07', name: '오전 오후가 없는 시각', want: { date: '2027-01-08', spots: [1, 4, 1], times: ['09:00', '13:00', '17:00'], hours: 8, km: 18, won: 320000, asks: ['time-guess'] } },
  { id: 'c09', name: '자정을 넘기는 일정', want: { date: '2027-01-09', spots: [7, 1], times: ['22:00', '01:30'], start: '22:00', hours: 4, km: 14, won: 160000, asks: [] } },
  { id: 'c10', name: '기다렸다 다시 떠나는 곳', want: { spots: [1, 3, 1], times: ['10:00', '11:00~16:00', '17:00'], hours: 7, km: 14, won: 280000, asks: [] } },
  { id: 'c11', name: '줄임말과 네 자리 시각', want: { date: '2027-01-08', spots: [1, 4, 9], times: ['09:00', '11:00', '15:00'], service: 'airport', airport: 'ICN', way: 'sending', won: 121400, asks: ['airport-long'] } },
  { id: 'c14', name: 'PICNIC 은 공항이 아니다', want: { spots: [1, 11, 1], times: ['10:00', '11:00', '14:00'], service: 'manager', hours: 4, km: 4, won: 160000, asks: ['time-guess'] } },
  { id: 'c15', name: '넓은 곳만 적힌 글', want: { spots: [12, 13, 14], times: ['10:00', '12:00', '15:00'], hours: 5, km: 75, won: 245000, asks: ['place-vague'] } },
  { id: 'c16', name: '인사말, 전화번호, 주차 말이 섞인 글', want: { spots: [1, 4, 1], times: ['10:00', '12:00', '16:00'], hours: 6, km: 18, won: 240000, asks: [] } },
  { id: 'c17', name: '10:00~18:00 로 쓴 범위', want: { spots: [1, 4, 1], start: '10:00', hours: 8, km: 18, won: 320000, asks: [] } },
  { id: 'c18', name: '끝나는 시각이 없는 글', want: { spots: [1, 2, 3, 7, 1], times: ['08:00', '09:00', '11:00', '15:00', ''], km: 37, asks: ['time-guess', 'time-end'] } },
];

describe('MOOD 일정 붙여넣기 — 정답과 견주기', () => {
  for (const { id, name, want } of ANSWERS) {
    for (const [who, reply] of replies(id)) {
      it(`${name} (${who})`, async () => {
        const body = await parse(CASES[id].text, reply);
        expect(body.days.length).toBe(1);
        expect(await readDay(body, null)).toMatchObject(want);
      });
    }
  }

  for (const [who, reply] of replies('c04')) {
    it(`여러 날: 사흘이 한 예약으로 뭉치지 않고, 날마다 서비스와 공항이 다르다 (${who})`, async () => {
      const body = await parse(CASES.c04.text, reply);
      expect(body.days.map((d) => d.key)).toEqual(['2027-01-05', '2027-01-06', '2027-01-07']);
      expect(await readDay(body, '2027-01-05')).toMatchObject({ spots: [9, 1], start: '15:40', service: 'airport', airport: 'ICN', way: 'pickup', won: 110000, asks: [] });
      expect(await readDay(body, '2027-01-06')).toMatchObject({ spots: [1, 8, 1], start: '09:00', hours: 11, service: 'manager', km: 150, won: 530000, asks: [] });
      expect(await readDay(body, '2027-01-07')).toMatchObject({ spots: [1, 10], start: '08:00', service: 'airport', airport: 'GMP', way: 'sending', won: 80000, asks: [] });
    });
  }

  for (const [who, reply] of replies('c05')) {
    it(`여러 날: 둘째 날은 달 없이 "6일(수)" (${who})`, async () => {
      const body = await parse(CASES.c05.text, reply);
      expect(body.days.map((d) => d.key)).toEqual(['2027-01-05', '2027-01-06']);
      expect(await readDay(body, '2027-01-05')).toMatchObject({ spots: [1, 4, 1], start: '10:00', hours: 5, km: 18, won: 200000, asks: [] });
      expect(await readDay(body, '2027-01-06')).toMatchObject({ spots: [1, 3, 1], start: '13:00', hours: 6, km: 14, won: 240000, asks: [] });
    });
  }

  for (const [who, reply] of replies('c06')) {
    it(`순서가 뒤섞인 글: 묻고, 시각 순서로 바꾸면 맞는다 (${who})`, async () => {
      const body = await parse(CASES.c06.text, reply);
      expect((await readDay(body, null)).asks).toContain('time-order');
      expect(await readDay(body, null, { sorted: true })).toMatchObject({
        date: '2027-01-08', spots: [1, 2, 4, 1], times: ['09:00', '10:30', '13:00', '18:00'], hours: 9, km: 18, won: 360000, asks: [],
      });
    });
  }

  for (const [who, reply] of replies('c08')) {
    it(`빠진 정보: 어디인지 없으면 찾지 않고 예약을 막는다 (${who})`, async () => {
      const body = await parse(CASES.c08.text, reply);
      const day = await readDay(body, null);
      expect(day.blocked).toBe(true);
      expect(body.stops.every((s) => s.needsWhere && !s.geocodeOk)).toBe(true);
      expect(h.searched).toEqual([]);
      expect(day.asks).toEqual(['date-missing', 'time-start', 'time-end']);
    });
  }

  for (const [who, reply] of replies('c12')) {
    it(`여러 명 픽업: 주소로 태우고, "귀가"는 어디인지 묻는다 (${who})`, async () => {
      const body = await parse(CASES.c12.text, reply);
      const day = await readDay(body, null);
      expect(day.spots.slice(0, 3)).toEqual([6, 2, 5]);
      expect(day).toMatchObject({ start: '07:30', hours: 12, blocked: true });
      expect(body.stops[3]).toMatchObject({ needsWhere: true, geocodeOk: false });
    });
  }

  it('취소된 곳은 빼고 알려 준다. AI 가 취소를 놓치면 묻는다', async () => {
    const marked = await parse(CASES.c13.text, CASES.c13.replyA);
    expect(marked.cancelled).toEqual(['코엑스']);
    expect(await readDay(marked, null)).toMatchObject({ spots: [1, 3, 1], times: ['09:00', '12:00', '17:00'], hours: 8, km: 14, won: 320000, asks: ['cancelled'] });
    const missed = await parse(CASES.c13.text, CASES.c13.replyB);
    expect((await readDay(missed, null)).asks).toEqual(['place-cancel']);
  });

  it('AI 가 지어낸 주소는 쓰지 않고, 빠뜨린 줄은 시각으로 알아챈다', async () => {
    const stops = (CASES.c01.replyA.stops as Array<Record<string, unknown>>).filter((_, i) => i !== 1);
    const body = await parse(CASES.c01.text, { stops: stops.map((s, i) => (i === 1 ? { ...s, addressHint: '서울 용산구 이태원로 222' } : s)), flights: [] });
    expect(body.leftoverTimes).toEqual(['10:00']);
    const day = await readDay(body, null);
    expect(day.spots).toEqual([1, 3, 1]);
    expect(day.asks).toContain('leftover');
  });

  it('AI 가 날마다 1번부터 번호를 매겨도 날이 섞이지 않는다', async () => {
    const seen: Record<string, number> = {};
    const stops = (CASES.c05.replyA.stops as Array<Record<string, unknown>>).map((s) => ({ ...s, order: (seen[String(s.dateHint)] = (seen[String(s.dateHint)] || 0) + 1) }));
    const body = await parse(CASES.c05.text, { stops, flights: [] });
    expect(await readDay(body, '2027-01-05')).toMatchObject({ spots: [1, 4, 1], hours: 5 });
    expect(await readDay(body, '2027-01-06')).toMatchObject({ spots: [1, 3, 1], hours: 6 });
  });
});

/** 장소 하나를 AI 답 모양으로. 시각과 날짜는 글에 적힌 그대로 준다. */
const row = (rawText: string, personOrPlace: string, addressHint: string, action: string, timeHint: string, dateHint = '1/8', extra = {}) => (
  { rawText, personOrPlace, addressHint, kind: 'place', action, timeHint, dateHint, cancelled: false, ...extra });
const read = (text: string, stops: Array<ReturnType<typeof row>>) => parse(text, { stops: stops.map((s, i) => ({ order: i + 1, ...s })), flights: [] });

describe('MOOD 일정 붙여넣기 — PC 검사에서 나온 글', () => {
  it('저녁에 끝난 운행과 다음 날 새벽의 다른 운행은 합치지 않는다', async () => {
    const body = await read('1/8\n17:00 동호로 249 픽업\n20:00 영동대로 513 드랍, 운행 종료\n\n1/9 별도 일정\n05:00 압구정로 420 차량 대기\n08:00 연무장길 40 도착', [
      row('17:00 동호로 249 픽업', '', '동호로 249', 'pickup', '17:00'), row('20:00 영동대로 513 드랍, 운행 종료', '', '영동대로 513', 'dropoff', '20:00'),
      row('05:00 압구정로 420 차량 대기', '', '압구정로 420', 'via', '05:00', '1/9'), row('08:00 연무장길 40 도착', '', '연무장길 40', 'arrive', '08:00', '1/9')]);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ spots: [1, 4], start: '17:00', hours: 3, asks: [] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ date: '2027-01-09', spots: [2, 3], start: '05:00', hours: 3, asks: [] });
  });

  it('다음 날 새벽에 내려 주면 한 운행으로 잇고, 이었다고 알린다', async () => {
    const body = await read('1/9 밤 10시 성암로 267 픽업\n1/10 새벽 1시 동호로 249 드랍', [
      row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('새벽 1시 동호로 249 드랍', '', '동호로 249', 'dropoff', '새벽 1시', '1/10')]);
    expect(body.days).toHaveLength(1);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', start: '22:00', hours: 3, asks: ['overnight-joined'] });
  });

  it('이어진 것 같지만 분명하지 않으면 나눠 두고 묻는다', async () => {
    const body = await read('1/9 밤 10시 성암로 267 픽업\n1/10 새벽 1시 동호로 249\n새벽 2시 연무장길 40 드랍', [
      row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('새벽 1시 동호로 249', '', '동호로 249', 'via', '새벽 1시', '1/10'),
      row('새벽 2시 연무장길 40 드랍', '', '연무장길 40', 'dropoff', '새벽 2시', '1/10')]);
    expect((await readDay(body, '2027-01-10')).asks).toEqual(['overnight-maybe']);
  });

  it('밤 12시 출발은 다음 날 0시이고 날짜를 묻는다', async () => {
    const body = await read('1/8 밤 12시 동호로 249 픽업\n1/9 새벽 3시 영동대로 513 드랍', [
      row('밤 12시 동호로 249 픽업', '', '동호로 249', 'pickup', '밤 12시'), row('새벽 3시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '새벽 3시', '1/9')]);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', start: '00:00', hours: 3, spots: [1, 4], asks: ['date-midnight', 'overnight-joined'] });
  });

  it('첫 줄의 새벽 5시는 그날 새벽이다. 순서가 뒤집히지 않는다', async () => {
    const body = await read('1/8 새벽 5시 동호로 249 픽업\n17:00 영동대로 513 드랍', [
      row('새벽 5시 동호로 249 픽업', '', '동호로 249', 'pickup', '새벽 5시'), row('17:00 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '17:00')]);
    const want = { date: '2027-01-08', start: '05:00', hours: 12, spots: [1, 4], asks: [] };
    expect(await readDay(body, null)).toMatchObject(want);
    expect(await readDay(body, null, { sorted: true })).toMatchObject(want);
  });

  for (const hint of ['오후 9시', '21:00', '오전 9시']) {
    it(`오전 9시에서 오후 9시로 바뀐 글은 오후 9시다 (AI 가 "${hint}"라고 해도)`, async () => {
      const body = await read('1/8\n오전 9시에서 오후 9시로 변경, 동호로 249 픽업\n23:00 영동대로 513 드랍', [
        row('오전 9시에서 오후 9시로 변경, 동호로 249 픽업', '', '동호로 249', 'pickup', hint), row('23:00 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '23:00')]);
      expect(await readDay(body, null)).toMatchObject({ start: '21:00', hours: 3, asks: hint === '오전 9시' ? ['time-guess'] : [] });
    });
  }

  it('오전과 오후가 다르면 빠진 시각으로 알아챈다', async () => {
    const body = await read('1/8\n오전 9시 동호로 249 픽업\n오후 1시 압구정로 420\n오후 9시 영동대로 513 드랍', [
      row('오후 1시 압구정로 420', '', '압구정로 420', 'pickup', '오후 1시'), row('오후 9시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '오후 9시')]);
    expect(body.leftoverTimes).toEqual(['오전 9시']);
  });

  const CANCELLED = '1/8\n09:00 동호로 249 픽업\n11:00 코엑스(영동대로 513) 미팅 → 취소됐어요\n15:00 연무장길 40 도착';
  const withMeeting = (cancelled: boolean) => [
    row('09:00 동호로 249 픽업', '', '동호로 249', 'pickup', '09:00'), row('11:00 코엑스(영동대로 513) 미팅', '코엑스', '영동대로 513', 'via', '11:00', '1/8', { cancelled }),
    row('15:00 연무장길 40 도착', '', '연무장길 40', 'arrive', '15:00')];
  it('취소라는 말을 빼고 조각만 줘도 취소된 곳은 빠진다', async () => {
    const body = await read(CANCELLED, withMeeting(true));
    expect(body.cancelled).toEqual(['코엑스']);
    expect(await readDay(body, null)).toMatchObject({ spots: [1, 3], asks: ['cancelled'] });
    expect((await readDay(await read(CANCELLED, withMeeting(false)), null)).asks).toEqual(['place-cancel']);
  });

  it('AI 는 취소라는데 글에 그 말이 없으면 빼지 않고 묻는다', async () => {
    const body = await read(CANCELLED.replace(' → 취소됐어요', ''), withMeeting(true));
    expect(await readDay(body, null)).toMatchObject({ spots: [1, 4, 3], asks: ['place-cancel'] });
  });

  it('같은 건물에서 두 사람을 태우면 두 번 다 남는다', async () => {
    const body = await read('1/8\n09:00 코엑스 동문(영동대로 513) 픽업\n09:30 코엑스 서문(영동대로 513) 픽업\n13:00 동호로 249 도착', [
      row('09:00 코엑스 동문(영동대로 513) 픽업', '코엑스 동문', '영동대로 513', 'pickup', '09:00'), row('09:30 코엑스 서문(영동대로 513) 픽업', '코엑스 서문', '영동대로 513', 'pickup', '09:30'),
      row('13:00 동호로 249 도착', '', '동호로 249', 'arrive', '13:00')]);
    expect(await readDay(body, null)).toMatchObject({ places: ['코엑스 동문', '코엑스 서문', '동호로 249'], times: ['09:00', '09:30', '13:00'], hours: 4, asks: [] });
  });

  it('AI 가 지어낸 날짜와 시각은 그대로 쓰지 않는다', async () => {
    const body = await read('동호로 249 픽업해서 영동대로 513 가주세요', [
      row('동호로 249 픽업', '', '동호로 249', 'pickup', '09:00'), row('영동대로 513 가주세요', '', '영동대로 513', 'dropoff', '14:00')]);
    expect((await readDay(body, null)).asks).toEqual(['date-not-in-text', 'time-start', 'time-end']);
  });

  it('한글로 쓴 시각을 읽고, 날짜를 빠뜨린 줄은 바로 앞 줄의 날로 본다', async () => {
    const body = await read('1/8 아홉시 동호로 249 픽업\n열한시 반 압구정로 420\n두시 영동대로 513 드랍\n1/9 10시 연무장길 40 픽업, 13시 동호로 249', [
      row('아홉시 동호로 249 픽업', '', '동호로 249', 'pickup', '아홉시'), row('열한시 반 압구정로 420', '', '압구정로 420', 'via', '열한시 반', ''),
      row('두시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '두시'), row('10시 연무장길 40 픽업', '', '연무장길 40', 'pickup', '10시', '1/9'), row('13시 동호로 249', '', '동호로 249', 'dropoff', '13시', '1/9')]);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ spots: [1, 2, 4], times: ['09:00', '11:30', '14:00'], asks: ['time-guess'] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [3, 1], hours: 3, asks: [] });
  });
});
