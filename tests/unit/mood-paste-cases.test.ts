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
  // 여기서는 일부러 틀리거나 빠진 AI 답을 검사한다. 모양을 읽을 수 있어도 그 답을 쓰게 한다.
  resolveLlmApiKey: () => 'fake', runWithLlmContext: (_: unknown, fn: () => unknown) => fn(), wantsLlmMock: () => true,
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

import handler, { readRawStops } from '../../api/mood-parse-schedule.js';
import { dateMarks, isTimeInText, readScheduleTime, splitTimeRange, timeTokens } from '../../api/_shared/mood-schedule-read.js';
import { computeRoute } from '../../api/_shared/mood-route.js';
import { computeMoodTotalKRW } from '../../api/_shared/mood-pricing.js';
import { guessDayService, nextIsoDate, readPasteTiming, reviewPaste, sortStopsByTime, stopsOfDay, type PasteDay, type PasteSignal, type PasteStop } from '../../src/lib/moodPasteReview';

type Stop = PasteStop & { order: number; address: string; lat: number; lng: number };
type Body = { ok: boolean; stops: Stop[]; days: PasteDay[]; leftoverTimes: string[]; leftoverDates: string[]; signals: PasteSignal[]; cancelled: string[] };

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
  const checks = reviewPaste({ stops, day, date, startTime, durationHours, timing, service: guess.service, touched: {}, leftoverTimes: body.leftoverTimes, leftoverDates: body.leftoverDates, signals: body.signals, cancelled: body.cancelled });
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
  { id: 'c02', name: '오전, 낮, 저녁, 밤으로 쓴 시간대별', want: { date: '2026-12-30', spots: [6, 4, 7, 6], times: ['08:30', '12:00', '19:00', '23:00'], hours: 15, km: 45, won: 600000, asks: ['round-trip', 'date-relative', 'time-long'] } },
  { id: 'c03', name: '화살표 한 줄, 시각은 처음과 끝만', want: { date: '2027-01-06', spots: [1, 4, 5, 1], start: '10:00', hours: 10, km: 89, won: 453400, asks: [] } },
  { id: 'c07', name: '오전 오후가 없는 시각', want: { date: '2027-01-08', spots: [1, 4, 1], times: ['09:00', '13:00', '17:00'], hours: 8, km: 18, won: 320000, asks: ['last-stop', 'time-guess'] } },
  { id: 'c09', name: '자정을 넘기는 일정', want: { date: '2027-01-09', spots: [7, 1], times: ['22:00', '01:30'], start: '22:00', hours: 4, km: 14, won: 160000, asks: [] } },
  { id: 'c10', name: '기다렸다 다시 떠나는 곳', want: { spots: [1, 3, 1], times: ['10:00', '11:00~16:00', '17:00'], hours: 7, km: 14, won: 280000, asks: [] } },
  { id: 'c11', name: '줄임말과 네 자리 시각', want: { date: '2027-01-08', spots: [1, 4, 9], times: ['09:00', '11:00', '15:00'], service: 'airport', airport: 'ICN', way: 'sending', won: 121400, asks: ['last-stop', 'airport-long'] } },
  { id: 'c14', name: 'PICNIC 은 공항이 아니다', want: { spots: [1, 11, 1], times: ['10:00', '11:00', '14:00'], service: 'manager', hours: 4, km: 4, won: 160000, asks: ['last-stop', 'time-guess'] } },
  { id: 'c15', name: '넓은 곳만 적힌 글', want: { spots: [12, 13, 14], times: ['10:00', '12:00', '15:00'], hours: 5, km: 75, won: 245000, asks: ['last-stop', 'place-vague'] } },
  { id: 'c16', name: '인사말, 전화번호, 주차 말이 섞인 글', want: { spots: [1, 4, 1], times: ['10:00', '12:00', '16:00'], hours: 6, km: 18, won: 240000, asks: ['last-stop'] } },
  { id: 'c17', name: '10:00~18:00 로 쓴 범위', want: { spots: [1, 4, 1], start: '10:00', hours: 8, km: 18, won: 320000, asks: [] } },
  { id: 'c18', name: '끝나는 시각이 없는 글', want: { spots: [1, 2, 3, 7, 1], times: ['08:00', '09:00', '11:00', '15:00', ''], km: 37, asks: ['last-stop', 'time-guess', 'time-end'] } },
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
      expect(await readDay(body, '2027-01-06')).toMatchObject({ spots: [1, 8, 1], start: '09:00', hours: 11, service: 'manager', km: 150, won: 530000, asks: ['last-stop'] });
      expect(await readDay(body, '2027-01-07')).toMatchObject({ spots: [1, 10], start: '08:00', service: 'airport', airport: 'GMP', way: 'sending', won: 80000, asks: [] });
    });
  }

  for (const [who, reply] of replies('c05')) {
    it(`여러 날: 둘째 날은 달 없이 "6일(수)" (${who})`, async () => {
      const body = await parse(CASES.c05.text, reply);
      expect(body.days.map((d) => d.key)).toEqual(['2027-01-05', '2027-01-06']);
      expect(await readDay(body, '2027-01-05')).toMatchObject({ spots: [1, 4, 1], start: '10:00', hours: 5, km: 18, won: 200000, asks: ['last-stop'] });
      expect(await readDay(body, '2027-01-06')).toMatchObject({ spots: [1, 3, 1], start: '13:00', hours: 6, km: 14, won: 240000, asks: ['last-stop'] });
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
      expect(day.asks).toEqual(['last-stop', 'date-missing', 'time-start', 'time-end']);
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
    expect(await readDay(marked, null)).toMatchObject({ spots: [1, 3, 1], times: ['09:00', '12:00', '17:00'], hours: 8, km: 14, won: 320000, asks: ['last-stop', 'cancelled'] });
    const missed = await parse(CASES.c13.text, CASES.c13.replyB);
    expect((await readDay(missed, null)).asks).toEqual(['last-stop', 'place-cancel']);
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

describe('MOOD 일정 붙여넣기 — 줄여 쓴 시각과 날짜 제목', () => {
  const today = '2026-12-30';
  it('붙여 쓴 시각 범위도 찾기·나누기·원문 대조·AI 결과가 같다', () => {
    for (const sep of ['-', '–', '~', '∼', '～', ' - ']) {
      for (const [end, leave] of [['11am', '11:00'], ['18pm', '18:00']]) {
        const hint = '9:00' + sep + end;
        const line = hint + ' 바람관 도착';
        expect(timeTokens(line)).toEqual(['9:00', end]);
        expect(splitTimeRange(hint)).toEqual(timeTokens(line));
        expect(isTimeInText(leave, line)).toBe(true);
        const { rows } = readRawStops([row(line, '바람관', '', 'arrive', hint, '')], line, today);
        expect(rows[0]).toMatchObject({ time: '09:00', leave });
      }
    }
  });
  it.each([
    ['11:20~30am', '11:20am', '11:30am', '11:30'],
    ['12:40-50pm', '12:40pm', '12:50pm', '12:50'],
    ['23시~30분', '23시', '23시 30분', '23:30'],
  ])('%s의 끝 분을 원문과 AI 답에서 똑같이 읽는다', (hint, start, end, leave) => {
    const line = `하늘샵 ${hint} 내외 종료`;
    expect(timeTokens(line)).toEqual([start, end]);
    expect(splitTimeRange(hint)).toEqual([start, end]);
    const { rows, leftovers } = readRawStops([row(line, '하늘샵', '', 'stop', hint, '')], line, today);
    expect(rows[0]).toMatchObject({ time: readScheduleTime(start), leave });
    expect(leftovers.times).toEqual([]);
  });

  it.each([
    ['1:40pm ~ 2:00', '2:00pm', '14:00'], ['1:40am ~ 2:00', '2:00am', '02:00'],
    ['12:40pm ~ 1:00', '1:00pm', '13:00'], ['1:40pm ~ 2:00am', '2:00am', '02:00'],
    ['11:40pm ~ 1:00', '1:00', '01:00'], ['1:40pm ~ 0200', '0200', '02:00'],
  ])('%s에서 같은 오전·오후가 이어질 때만 보충한다', (hint, end, time) => {
    expect(splitTimeRange(hint)[1]).toBe(end);
    expect(readScheduleTime(end)).toBe(time);
  });
  it.each(['11:20~60am', '12:40-500pm', '23시~60분', '11:20~30분 대기'])('%s에서 끝 시각을 만들지 않는다', (hint) => {
    expect(timeTokens(hint)).toHaveLength(1);
    expect(splitTimeRange(hint)[1]).toBe('');
  });

  it.each([
    ['김하나 2월6일', '2027-02-06'], ['8월13일_하나커플', '2027-08-13'], ['5월 1일 차량 요청', '2027-05-01'],
  ])('%s은 그날의 제목이다', (line, iso) => {
    expect(dateMarks(line, today)).toMatchObject([{ iso, head: true }]);
  });
  it.each(['김하나 2월6일에 만나요', '마감은 2월6일', '8월13일_하나커플 관련 문의', '5월 1일 차량 요청 드려요'])('%s은 날짜만 언급한다', (line) => {
    expect(dateMarks(line, today)).toMatchObject([{ head: false }]);
  });
});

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

  it('새벽 줄만 있으면 잇고, 뒤에 낮 일정이 있어 분명하지 않으면 나눠 두고 묻는다', async () => {
    const body = await read('1/9 밤 10시 성암로 267 픽업\n1/10 새벽 1시 동호로 249\n새벽 2시 연무장길 40 드랍', [
      row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('새벽 1시 동호로 249', '', '동호로 249', 'via', '새벽 1시', '1/10'),
      row('새벽 2시 연무장길 40 드랍', '', '연무장길 40', 'dropoff', '새벽 2시', '1/10')]);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', spots: [7, 1, 3], hours: 4, asks: ['overnight-joined'] });
    const long = await read('1/9 밤 10시 성암로 267 픽업\n1/10 새벽 1시 동호로 249\n오후 2시 연무장길 40 드랍', [
      row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('새벽 1시 동호로 249', '', '동호로 249', 'via', '새벽 1시', '1/10'),
      row('오후 2시 연무장길 40 드랍', '', '연무장길 40', 'dropoff', '오후 2시', '1/10')]);
    expect((await readDay(long, '2027-01-10')).asks).toEqual(['time-long', 'overnight-maybe']);
  });

  it('밤 12시 출발은 다음 날 0시이고 날짜를 묻는다', async () => {
    const body = await read('1/8 밤 12시 동호로 249 픽업\n1/9 새벽 3시 영동대로 513 드랍', [
      row('밤 12시 동호로 249 픽업', '', '동호로 249', 'pickup', '밤 12시'), row('새벽 3시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '새벽 3시', '1/9')]);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', start: '00:00', hours: 3, spots: [1, 4], asks: ['date-midnight', 'overnight-joined'] });
  });

  it('첫 줄의 새벽 5시는 그날 새벽이다. 순서가 뒤집히지 않는다', async () => {
    const body = await read('1/8 새벽 5시 동호로 249 픽업\n17:00 영동대로 513 드랍', [
      row('새벽 5시 동호로 249 픽업', '', '동호로 249', 'pickup', '새벽 5시'), row('17:00 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '17:00')]);
    const want = { date: '2027-01-08', start: '05:00', hours: 12, spots: [1, 4], asks: ['time-long'] };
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
    expect((await readDay(body, null)).asks).toEqual(['last-stop', 'date-not-in-text', 'time-start', 'time-end']);
  });

  it('한글로 쓴 시각을 읽고, 날짜를 빠뜨린 줄은 바로 앞 줄의 날로 본다', async () => {
    const body = await read('1/8 아홉시 동호로 249 픽업\n열한시 반 압구정로 420\n두시 영동대로 513 드랍\n1/9 10시 연무장길 40 픽업, 13시 동호로 249', [
      row('아홉시 동호로 249 픽업', '', '동호로 249', 'pickup', '아홉시'), row('열한시 반 압구정로 420', '', '압구정로 420', 'via', '열한시 반', ''),
      row('두시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '두시'), row('10시 연무장길 40 픽업', '', '연무장길 40', 'pickup', '10시', '1/9'), row('13시 동호로 249', '', '동호로 249', 'dropoff', '13시', '1/9')]);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ spots: [1, 2, 4], times: ['09:00', '11:30', '14:00'], asks: ['time-guess'] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [3, 1], hours: 3, asks: ['last-stop'] });
  });
});

describe('MOOD 일정 붙여넣기 — 자정 앞뒤를 적는 여러 모양', () => {
  const NEXT = '2027-01-09';
  const SAME = '2027-01-08';
  // [글에 적힌 말, 출발 날짜, 출발 시각] — 모두 "1/8" 아래에 적힌 출발이다.
  const STARTS: Array<[string, string, string]> = [
    ['밤 12시', NEXT, '00:00'], ['밤12시', NEXT, '00:00'], ['밤 12:00', NEXT, '00:00'], ['밤12:00', NEXT, '00:00'], ['저녁 12시', NEXT, '00:00'],
    ['밤 12시 30분', NEXT, '00:30'], ['밤 12시반', NEXT, '00:30'], ['밤 12:30', NEXT, '00:30'], ['밤 열두시', NEXT, '00:00'],
    ['자정', NEXT, '00:00'], ['24:00', NEXT, '00:00'], ['24시', NEXT, '00:00'], ['24시 30분', NEXT, '00:30'], ['밤 1시', NEXT, '01:00'],
    ['익일 00:30', NEXT, '00:30'], ['익일 새벽 1시', NEXT, '01:00'], ['다음 날 0시', NEXT, '00:00'], ['다음날 새벽 2시', NEXT, '02:00'],
    ['00:00', SAME, '00:00'], ['0시', SAME, '00:00'], ['00:30', SAME, '00:30'], ['새벽 12시 30분', SAME, '00:30'], ['오전 12시', SAME, '00:00'],
    ['새벽 1시', SAME, '01:00'], ['새벽 5시', SAME, '05:00'], ['밤 11시', SAME, '23:00'], ['밤 11:30', SAME, '23:30'], ['낮 12시', SAME, '12:00'], ['낮 12:00', SAME, '12:00'], ['정오', SAME, '12:00'],
  ];
  for (const [word, date, start] of STARTS) {
    for (const hint of [...new Set([word, start])]) {
      it(`"1/8 ${word} 픽업" → ${date.slice(5)} ${start} (AI 가 "${hint}"로 답함)`, async () => {
        const body = await read(`1/8\n${word} 동호로 249 픽업\n영동대로 513 드랍`, [row(`${word} 동호로 249 픽업`, '', '동호로 249', 'pickup', hint), row('영동대로 513 드랍', '', '영동대로 513', 'dropoff', '')]);
        const day = await readDay(body, null);
        expect([day.date, day.start]).toEqual([date, start]);
        // 0시 언저리는 사람마다 뜻이 달라서 어느 밤인지 꼭 묻는다.
        if (date === NEXT || start < '01:00') expect(day.asks).toContain('date-midnight');
        else expect(day.asks).not.toContain('date-midnight');
      });
    }
  }

  // 밤 10시에 떠나 내리는 시각. 날짜는 1/8 그대로이고 시간만 자정을 넘겨 센다.
  const ENDS: Array<[string, number]> = [
    ['밤 12시', 3], ['밤 12:00', 3], ['자정', 3], ['24:00', 3], ['00:00', 3], ['0시', 3], ['밤 12:30', 3], ['새벽 1시', 3], ['01:30', 4], ['밤 1시 30분', 4],
    ['새벽 3시', 5], ['03:00', 5], ['익일 새벽 3시', 5], ['다음 날 03:00', 5], ['익일 0시 30분', 3],
  ];
  for (const [word, hours] of ENDS) {
    it(`"1/8 밤 10시 ~ ${word}" → ${hours}시간`, async () => {
      const body = await read(`1/8\n밤 10시 동호로 249 픽업\n${word} 영동대로 513 드랍`, [row('밤 10시 동호로 249 픽업', '', '동호로 249', 'pickup', '밤 10시'), row(`${word} 영동대로 513 드랍`, '', '영동대로 513', 'dropoff', word)]);
      expect(await readDay(body, null)).toMatchObject({ date: SAME, start: '22:00', hours, spots: [1, 4], asks: [] });
    });
  }

  it('밤 12:00 에 떠나 새벽 3시에 내리면 둘 다 다음 날이다', async () => {
    const body = await read('1/8\n밤 12:00 동호로 249 픽업\n새벽 3시 영동대로 513 드랍', [row('밤 12:00 동호로 249 픽업', '', '동호로 249', 'pickup', '밤 12:00'), row('새벽 3시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '새벽 3시')]);
    const day = await readDay(body, null);
    expect(day).toMatchObject({ date: NEXT, start: '00:00', hours: 3, asks: ['date-midnight'] });
    expect(day.text).toContain('1월 8일(금)에서 1월 9일(토)로 넘어가는 밤');
  });

  for (const action of ['dropoff', 'arrive', 'via']) {
    it(`날짜를 바꿔 적은 새벽 도착도 한 운행이다 (${action})`, async () => {
      const body = await read('1/9 밤 10시 성암로 267 픽업\n1/10 새벽 1시 동호로 249 도착', [
        row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('새벽 1시 동호로 249 도착', '', '동호로 249', action, '새벽 1시', '1/10')]);
      expect(body.days).toHaveLength(1);
      expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', start: '22:00', hours: 3, asks: ['overnight-joined'] });
    });
  }

  it('"다음 날"을 날짜로 적어도 하루만 넘어간다', async () => {
    const body = await read('1/9 밤 10시 성암로 267 픽업\n다음 날 새벽 1시 동호로 249 도착', [
      row('밤 10시 성암로 267 픽업', '', '성암로 267', 'pickup', '밤 10시', '1/9'), row('다음 날 새벽 1시 동호로 249 도착', '', '동호로 249', 'arrive', '새벽 1시', '다음 날')]);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-09', start: '22:00', hours: 3 });
    const day = await read('1/9 10시 성암로 267 픽업, 14시 동호로 249 드랍\n다음 날 9시 동호로 249 픽업\n다음 날 13시 영동대로 513 드랍', [
      row('10시 성암로 267 픽업', '', '성암로 267', 'pickup', '10시', '1/9'), row('14시 동호로 249 드랍', '', '동호로 249', 'dropoff', '14시', '1/9'),
      row('다음 날 9시 동호로 249 픽업', '', '동호로 249', 'pickup', '9시', '다음 날'), row('다음 날 13시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '13시', '다음 날')]);
    expect(day.days.map((d) => d.key)).toEqual(['2027-01-09', '2027-01-10']);
    expect(await readDay(day, '2027-01-10')).toMatchObject({ date: '2027-01-10', start: '09:00', hours: 4, spots: [1, 4] });
  });
});

describe('MOOD 일정 붙여넣기 — 둘째 PC 검사에서 나온 드문 글', () => {
  it('24시간으로 바꿔 적은 시각을 따른다. AI 가 옛 시각을 주어도 묻는다', async () => {
    const body = await read('1/8\n오전 9시에서 21시로 변경, 동호로 249 픽업\n23:30 영동대로 513 드랍', [
      row('오전 9시에서 21시로 변경, 동호로 249 픽업', '', '동호로 249', 'pickup', '오전 9시'), row('23:30 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '23:30')]);
    expect(await readDay(body, null)).toMatchObject({ start: '21:00', hours: 3, asks: ['time-guess'] });
  });

  it('같은 곳을 묶을 때 "취소"를 잃지 않는다', async () => {
    const body = await read('1/8\n09:00 동호로 249 픽업\n11:00 코엑스(영동대로 513) 도착\n14:00 코엑스(영동대로 513) 출발은 취소될 수도 있음\n18:00 동호로 249 드랍', [
      row('09:00 동호로 249 픽업', '', '동호로 249', 'pickup', '09:00'), row('11:00 코엑스(영동대로 513) 도착', '코엑스', '영동대로 513', 'arrive', '11:00'),
      row('14:00 코엑스(영동대로 513) 출발은 취소될 수도 있음', '코엑스', '영동대로 513', 'via', '14:00'), row('18:00 동호로 249 드랍', '', '동호로 249', 'dropoff', '18:00')]);
    expect((await readDay(body, null)).asks).toContain('place-cancel');
  });

  it('도착한 곳에서 두 사람을 차례로 태우면 둘째가 첫째의 시각을 지우지 않는다', async () => {
    const place = (raw: string, action: string, time: string) => row(raw, '코엑스', '영동대로 513', action, time);
    const body = await read('1/8\n08:00 동호로 249 픽업\n09:00 코엑스(영동대로 513) 도착\n09:10 코엑스(영동대로 513) 지수 픽업\n09:40 코엑스(영동대로 513) 민호 픽업\n13:00 동호로 249 드랍', [
      row('08:00 동호로 249 픽업', '', '동호로 249', 'pickup', '08:00'), place('09:00 코엑스(영동대로 513) 도착', 'arrive', '09:00'), place('09:10 코엑스(영동대로 513) 지수 픽업', 'pickup', '09:10'),
      place('09:40 코엑스(영동대로 513) 민호 픽업', 'pickup', '09:40'), row('13:00 동호로 249 드랍', '', '동호로 249', 'dropoff', '13:00')]);
    expect(await readDay(body, null)).toMatchObject({ times: ['08:00', '09:00~09:10', '09:40', '13:00'], hours: 5 });
  });

  it('AI 가 다음 날 첫 줄의 날짜만 빠뜨려도 글의 날짜 아래로 간다', async () => {
    const body = await read('1/8\n09:00 동호로 249 픽업\n13:00 영동대로 513 드랍\n\n1/9\n10:00 연무장길 40 픽업\n15:00 동호로 249 드랍', [
      row('09:00 동호로 249 픽업', '', '동호로 249', 'pickup', '09:00'), row('13:00 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '13:00'),
      row('10:00 연무장길 40 픽업', '', '연무장길 40', 'pickup', '10:00', ''), row('15:00 동호로 249 드랍', '', '동호로 249', 'dropoff', '15:00', '1/9')]);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ spots: [1, 4], hours: 4, asks: [] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [3, 1], start: '10:00', hours: 5, asks: [] });
  });

  it('제목이 "저녁 일정"이면 일곱 시를 저녁으로 보고 묻는다', async () => {
    const body = await read('1/8 저녁 일정\n일곱 시 동호로 249 픽업\n열 시 영동대로 513 드랍', [
      row('일곱 시 동호로 249 픽업', '', '동호로 249', 'pickup', '일곱 시'), row('열 시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '열 시')]);
    expect(await readDay(body, null)).toMatchObject({ start: '19:00', hours: 3, asks: ['time-guess'] });
  });

  it('오전, 오후가 하나도 없고 저녁으로도 읽히면 묻는다', async () => {
    const body = await read('1/8\n7시 동호로 249 픽업\n10시 영동대로 513 드랍', [row('7시 동호로 249 픽업', '', '동호로 249', 'pickup', '7시'), row('10시 영동대로 513 드랍', '', '영동대로 513', 'dropoff', '10시')]);
    expect((await readDay(body, null)).asks).toContain('time-guess');
  });

  it('주소의 숫자는 날짜나 시각의 근거가 아니다', async () => {
    const body = await read('1/8\n동호로 249 9층 픽업\n영동대로 513 드랍', [row('동호로 249 9층 픽업', '', '동호로 249', 'pickup', '09:00'), row('영동대로 513 드랍', '', '영동대로 513', 'dropoff', '')]);
    expect((await readDay(body, null)).asks).toContain('time-start');
    const dated = await read('영동대로 513 09:00 픽업\n12:00 동호로 249 드랍', [row('영동대로 513 09:00 픽업', '', '영동대로 513', 'pickup', '09:00', '1/3'), row('12:00 동호로 249 드랍', '', '동호로 249', 'dropoff', '12:00', '1/3')]);
    expect((await readDay(dated, null)).asks).toContain('date-not-in-text');
  });
});

describe('MOOD 일정 붙여넣기 — 우리가 먼저 흔들어 본 글', () => {
  const A = '동호로 249';
  const B = '영동대로 513';
  const C = '연무장길 40';
  /** "시각|주소|하는 일|날짜" 한 줄씩. 날짜를 비우면 AI 가 빠뜨린 것이다. */
  const go = (text: string, ...list: string[]) => read(text, list.map((one) => {
    const [time, place, action, date = '1/8', raw = ''] = one.split('|');
    return row(raw || text.split('\n').find((l) => l.includes(time) && l.includes(place)) || `${time} ${place}`, '', place, action, time, date);
  }));

  it('AI 가 둘째 날의 날짜를 모두 빠뜨려도 원문의 날짜 아래로 간다', async () => {
    const two = `1/8\n10:00 ${A} 픽업\n13:00 ${B} 드랍\n1/9\n15:00 ${C} 픽업\n18:00 ${A} 드랍`;
    const body = await go(two, `10:00|${A}|pickup`, `13:00|${B}|dropoff`, `15:00|${C}|pickup|`, `18:00|${A}|dropoff|`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ hours: 3, asks: [] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ date: '2027-01-09', start: '15:00', hours: 3, asks: ['day-guess'] });
    const next = await go(two.replace('1/9', '다음날'), `10:00|${A}|pickup`, `13:00|${B}|dropoff`, `15:00|${C}|pickup|`, `18:00|${A}|dropoff|`);
    expect(next.days.map((d) => d.key)).toEqual(['2027-01-08', '2027-01-09']);
  });

  it('이틀에 똑같은 줄이 있어도 순서대로 제 날에 간다', async () => {
    const day = `10:00 ${A} 픽업\n18:00 ${B} 드랍`;
    const body = await go(`1/8\n${day}\n1/9\n${day}`, `10:00|${A}|pickup|`, `18:00|${B}|dropoff|`, `10:00|${A}|pickup|`, `18:00|${B}|dropoff|`);
    for (const key of ['2027-01-08', '2027-01-09']) expect(await readDay(body, key)).toMatchObject({ date: key, hours: 8, asks: ['day-guess'] });
  });

  it('"1/9 동일", "1/8, 1/9 양일"처럼 하루가 통째로 빠지면 알린다', async () => {
    for (const text of [`1/8\n10:00 ${A} 픽업\n18:00 ${B} 드랍\n1/9 동일`, `1/8, 1/9 양일\n10:00 ${A} 픽업\n18:00 ${B} 드랍`]) {
      const body = await go(text, `10:00|${A}|pickup`, `18:00|${B}|dropoff`);
      expect(body.leftoverDates).toEqual(['1/9']);
      expect((await readDay(body, null)).asks).toContain('leftover-date');
    }
  });

  it('원문은 1/9 아래인데 AI 가 1/8 이라고 하면 묻는다', async () => {
    const body = await go(`1/8\n10:00 ${A} 픽업\n1/9\n15:00 ${C} 픽업\n18:00 ${A} 드랍`, `10:00|${A}|pickup`, `15:00|${C}|pickup|1/8`, `18:00|${A}|dropoff|1/9`);
    expect((await readDay(body, '2027-01-08')).asks).toContain('day-guess');
  });

  it('층수나 주소의 빗금은 날짜가 아니다', async () => {
    const body = await go(`1/8\n10:00 ${A} 2/3층 픽업\n18:00 ${B} 드랍`, `10:00|${A}|pickup`, `18:00|${B}|dropoff`);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-08', asks: [] });
  });

  const OVERNIGHT: Array<[string, string[], number]> = [
    ['낮에 떠나 다음 날 새벽에 닿음', [`14:00|${A}|pickup`, `17:00|${C}|arrive`, `02:00|${B}|arrive|1/9`], 12],
    ['아침 6시 반에 내려 줌', [`20:00|${A}|pickup`, `21:00|${C}|arrive`, `06:30|${B}|dropoff|1/9`], 11],
    ['공연 종료 후 픽업', [`18:00|${A}|pickup`, `22:00|${C}|pickup|1/8|22:00 ${C} 공연 종료 후 픽업`, `00:30|${B}|dropoff|1/9`], 7],
    ['한 사람은 밤에, 한 사람은 새벽에 내려 줌', [`18:00|${A}|pickup`, `21:00|${C}|dropoff`, `01:00|${B}|dropoff|1/9`], 7],
  ];
  for (const [name, list, want] of OVERNIGHT) {
    it(`이어진 밤 운행: ${name}`, async () => {
      const lines = list.map((one) => one.split('|')).map(([t, p, act, , raw]) => raw || `${t} ${p} ${act === 'pickup' ? '픽업' : act === 'dropoff' ? '드랍' : '도착'}`);
      const body = await go(['1/8', ...lines.slice(0, -1), `1/9 ${lines[lines.length - 1]}`].join('\n'), ...list);
      expect(body.days).toHaveLength(1);
      expect(await readDay(body, null)).toMatchObject({ date: '2027-01-08', hours: want, asks: want >= 12 ? ['time-long', 'overnight-joined'] : ['overnight-joined'] });
    });
  }

  it('저녁에 끝난 날의 다음 날 아침 일정은 잇지 않는다', async () => {
    const body = await go(`1/8\n10:00 ${A} 픽업\n20:00 ${B} 드랍\n1/9\n08:00 ${C}\n12:00 ${A} 드랍`, `10:00|${A}|pickup`, `20:00|${B}|dropoff`, `08:00|${C}|via|1/9`, `12:00|${A}|dropoff|1/9`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ hours: 10, asks: [] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ start: '08:00', hours: 4, asks: [] });
  });

  it('한 날짜 아래에서 낮부터 다음 날 새벽까지 가면 세고 묻는다. 순서 바꾸기로 뒤집히지 않는다', async () => {
    const body = await go(`1/8\n14:00 ${A} 픽업\n17:00 ${C}\n02:00 ${B} 드랍`, `14:00|${A}|pickup`, `17:00|${C}|via`, `02:00|${B}|dropoff`);
    expect(await readDay(body, null, { sorted: true })).toMatchObject({ start: '14:00', hours: 12, spots: [1, 3, 4], asks: ['time-long', 'overnight-wrapped'] });
    const dawn = await go(`1/8\n저녁 8시 ${A} 픽업\n새벽 6시 ${B} 드랍`, `저녁 8시|${A}|pickup`, `새벽 6시|${B}|dropoff`);
    expect(await readDay(dawn, null)).toMatchObject({ start: '20:00', hours: 10, asks: [] });
  });

  const RANGES: Array<[string, string, string, string[]]> = [
    ['9~18시', '09:00', '18:00', ['time-guess']], ['10~19시', '10:00', '19:00', []], ['오후 2~6시', '14:00', '18:00', []], ['오후 2시~6시', '14:00', '18:00', []],
    ['10:00~18:00', '10:00', '18:00', []], ['오후 9시~새벽 2시', '21:00', '02:00', []], ['10시부터 19시', '10:00', '19:00', []],
  ];
  for (const [range, start, end] of RANGES) {
    it(`"${range}"를 통째로 주면 처음과 끝으로 읽는다`, async () => {
      const body = await go(`1/8\n${range} ${A} 촬영\n${B} 드랍`, `${range}|${A}|via`, `|${B}|dropoff|1/8|${B} 드랍`);
      const day = await readDay(body, null);
      expect([day.start, day.times[0]]).toEqual([start, `${start}~${end}`]);
      const last = await go(`1/8\n08:00 ${B} 픽업\n${range} ${A} 촬영`, `08:00|${B}|pickup`, `${range}|${A}|via`);
      expect((await readDay(last, null)).times[1]).toBe(`${start}~${end}`);
    });
  }

  it('이틀 모두 있는 시각이라도 하루에서 빠지면 알아챈다', async () => {
    const day = `10:00 ${A} 픽업\n13:00 ${C}\n18:00 ${B} 드랍`;
    const body = await go(`1/8\n${day}\n1/9\n${day}`, `10:00|${A}|pickup`, `13:00|${C}|via`, `18:00|${B}|dropoff`, `10:00|${A}|pickup|1/9`, `13:00|${C}|via|1/9`);
    expect(body.leftoverTimes).toEqual(['18:00']);
    const four = await go(`1/8\n0900 ${A} 픽업\n1100 ${C}\n1800 ${B} 드랍`, `0900|${A}|pickup`, `1100|${C}|via`);
    expect(four.leftoverTimes).toEqual(['1800']);
  });

  it('"9시 반에", "9시반쯤"의 반을 읽고, 반포동은 반이 아니다', async () => {
    for (const word of ['오전 9시 반에', '오전 9시반쯤', '오전 9시 30분에']) {
      const body = await go(`1/8\n${word} ${A} 픽업\n13:00 ${B} 드랍`, `${word}|${A}|pickup`, `13:00|${B}|dropoff`);
      expect(await readDay(body, null)).toMatchObject({ start: '09:30', asks: [] });
    }
    const place = await go(`1/8\n오전 9시 반포동 ${A} 픽업\n13:00 ${B} 드랍`, `오전 9시|${A}|pickup`, `13:00|${B}|dropoff`);
    expect((await readDay(place, null)).start).toBe('09:00');
  });

  it('둘로 읽히는 글은 묻는다: 10분 전, 10시와 밤 12시, 밤 촬영의 12시', async () => {
    const before = await go(`1/8\n오전 9시 10분 전 ${A} 픽업\n13:00 ${B} 드랍`, `오전 9시 10분|${A}|pickup`, `13:00|${B}|dropoff`);
    expect((await readDay(before, null)).asks).toContain('time-guess');
    const long = await go(`1/8\n10시 ${A} 픽업\n밤 12시 ${B} 드랍`, `10시|${A}|pickup`, `밤 12시|${B}|dropoff`);
    expect((await readDay(long, null)).asks).toContain('time-guess');
    const night = await go(`1/8 밤 촬영\n12시 ${A} 픽업\n3시 ${B} 드랍`, `12시|${A}|pickup`, `3시|${B}|dropoff`);
    expect(await readDay(night, null)).toMatchObject({ date: '2027-01-09', start: '00:00', hours: 3 });
    const noon = await go(`1/8\n1시 ${A} 픽업\n5시 ${B} 드랍`, `1시|${A}|pickup`, `5시|${B}|dropoff`);
    expect(await readDay(noon, null)).toMatchObject({ start: '13:00', hours: 4, asks: ['time-guess'] });
  });

  it('제목의 때는 그날에만 쓴다', async () => {
    const body = await go(`01.08 저녁 일정\n7시 ${A} 픽업\n10시 ${B} 드랍\n01.09\n9시 ${C} 픽업\n13:00 ${A} 드랍`, `7시|${A}|pickup|01.08`, `10시|${B}|dropoff|01.08`, `9시|${C}|pickup|01.09`, `13:00|${A}|dropoff|01.09`);
    expect((await readDay(body, '2027-01-08')).start).toBe('19:00');
    expect((await readDay(body, '2027-01-09')).start).toBe('09:00');
  });

  it('"익일"이 날짜를 되풀이한 말이거나 덧붙임이면 하루를 더 밀지 않는다', async () => {
    const body = await go(`1/9\n10:00 ${A} 픽업\n14:00 ${B} 드랍\n1/10 익일\n익일 9시 ${B} 픽업\n13:00 ${A} 드랍`, `10:00|${A}|pickup|1/9`, `14:00|${B}|dropoff|1/9`, `익일 9시|${B}|pickup|1/10`, `13:00|${A}|dropoff|1/10`);
    expect(await readDay(body, '2027-01-10')).toMatchObject({ date: '2027-01-10', start: '09:00' });
    const note = await go(`1/8\n10:00 ${A} 픽업 (다음날 귀국)\n14:00 ${B} 드랍`, `10:00|${A}|pickup`, `14:00|${B}|dropoff`);
    expect(await readDay(note, null)).toMatchObject({ date: '2027-01-08', start: '10:00', hours: 4 });
  });

  for (const [hint, iso] of [['1/9 토', '2027-01-09'], ['1/9토', '2027-01-09'], ['1/9 SAT', '2027-01-09'], ['1/9 일정', '2027-01-09'], ['1/9 오전 촬영', '2027-01-09'], ['270109', '2027-01-09'], ['20270109', '2027-01-09'], ['1월 9일 토요일', '2027-01-09'], ['1/9(토)', '2027-01-09'], ['1월9일', '2027-01-09']]) {
    it(`날짜 "${hint}"를 읽는다`, async () => {
      const body = await go(`${hint}\n10:00 ${A} 픽업\n14:00 ${B} 드랍`, `10:00|${A}|pickup|${hint}`, `14:00|${B}|dropoff|${hint}`);
      expect(await readDay(body, null)).toMatchObject({ date: iso, start: '10:00', hours: 4, asks: [] });
    });
  }

  it('"1/9" 다음의 "8일"은 2월로 넘기지 않고 묻는다', async () => {
    const body = await go(`1/9\n10:00 ${A} 픽업\n14:00 ${B} 드랍\n8일\n09:00 ${C} 픽업\n12:00 ${A} 드랍`, `10:00|${A}|pickup|1/9`, `14:00|${B}|dropoff|1/9`, `09:00|${C}|pickup|8일`, `12:00|${A}|dropoff|8일`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ date: '2027-01-08', asks: ['date-day-only'] });
  });

  it('"모두 시작 전"의 "두 시"는 시각이 아니다', async () => {
    const body = await go(`1/8\n모두 시작 전 도착\n10:00 ${A} 픽업\n14:00 ${B} 드랍`, `10:00|${A}|pickup`, `14:00|${B}|dropoff`);
    expect(body.leftoverTimes).toEqual([]);
  });

  const NOTES = ['5-6명 탑승', '2-3시간 소요', '9.5km 이동', '3-4층 주차', '1.5톤 탑차', '12-3번지 옆', '2.5만원 주차', '1/2 인원만', '2/3 정도 진행', '4/5인승 차량', '3일 뒤 정산', '15일 정산', '0315', '익일 정산',
    '1/10 귀국', '11월 12일생 모델', '주차 1/2 지원', '씬 12/15 촬영', '12/29 공유드립니다', '다음날 귀국', '1.5인분', '문의 010-1234-5678', '비밀번호 0112', '도착한 시각 알려 주세요', '한시름 놓았어요', '스탭 2-3명'];
  for (const note of NOTES) {
    it(`날짜처럼 생긴 말 "${note}"는 일정을 쪼개지도, 묻지도 않는다`, async () => {
      const text = `1/8 일정\n09:00 ${A} 픽업\n${note}\n13:00 ${C}\n18:00 ${B} 드랍`;
      for (const later of ['1/8', '']) {
        const body = await go(text, `09:00|${A}|pickup`, `13:00|${C}|via|${later}`, `18:00|${B}|dropoff|${later}`);
        expect(body.days).toHaveLength(1);
        expect(await readDay(body, null)).toMatchObject({ date: '2027-01-08', start: '09:00', hours: 9, asks: [] });
      }
      const undated = await go(`${note}\n09:00 ${A} 픽업\n18:00 ${B} 드랍`, `09:00|${A}|pickup|`, `18:00|${B}|dropoff|`);
      expect((await readDay(undated, null)).asks).toContain('date-missing');
    });
  }

  for (const head of ['토요일', '모레', 'Day 2', '둘째 날', '2일차']) {
    it(`"${head}" 아래의 줄은 앞 날짜에 붙이지 않는다`, async () => {
      const text = `1/8 일정\n09:00 ${A} 픽업\n12:00 ${B} 드랍\n${head}\n13:00 ${C} 픽업\n15:00 ${A}\n19:00 ${B} 드랍`;
      const body = await go(text, `09:00|${A}|pickup`, `12:00|${B}|dropoff`, `13:00|${C}|pickup|${head}`, `15:00|${A}|via|`, `19:00|${B}|dropoff|`);
      expect(await readDay(body, '2027-01-08')).toMatchObject({ hours: 3 });
      const none = await go(text, `09:00|${A}|pickup`, `12:00|${B}|dropoff`, `13:00|${C}|pickup|`, `15:00|${A}|via|`, `19:00|${B}|dropoff|`);
      expect((await readDay(none, null)).asks).toContain('day-guess');
    });
  }

  it('자정을 넘긴 도착이나 항공편이 있어도, 다음 날 일정이 통째로 빠지면 알린다', async () => {
    const body = await go(`1/8\n22:00 ${A} 픽업\n새벽 1시 ${B} 드랍\n1/9\n10:00 ${C} 픽업\n18:00 ${A} 드랍`, `22:00|${A}|pickup`, `새벽 1시|${B}|dropoff`);
    expect(body.leftoverDates).toEqual(['1/9']);
    const flight = await parse(`1/8\n10:00 ${A} 픽업\n14:00 ${B} 드랍\n1/9 KE701 11:00 출발\n07:00 ${C} 픽업\n08:30 ${A} 드랍`, {
      stops: [{ order: 1, ...row(`10:00 ${A} 픽업`, '', A, 'pickup', '10:00') }, { order: 2, ...row(`14:00 ${B} 드랍`, '', B, 'dropoff', '14:00') }], flights: [{ flightNo: 'KE701', timeHint: '11:00', dateHint: '1/9' }] });
    expect(flight.leftoverDates).toEqual(['1/9']);
  });

  it('날짜 없는 맨 앞 줄이 모든 날에 들어가지 않는다', async () => {
    const body = await go(`08:00 ${C} 픽업\n1/9\n10:00 ${A}\n12:00 ${B} 드랍\n1/10\n11:00 ${A} 픽업\n15:00 ${B} 드랍`, `08:00|${C}|pickup|`, `10:00|${A}|via|1/9`, `12:00|${B}|dropoff|1/9`, `11:00|${A}|pickup|1/10`, `15:00|${B}|dropoff|1/10`);
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [3, 1, 4], asks: ['day-guess'] });
    expect(await readDay(body, '2027-01-10')).toMatchObject({ start: '11:00', hours: 4, asks: [] });
  });

  it('같은 시각에 두 곳에서 태우는데 한 곳이 빠지면 알아챈다', async () => {
    const body = await go(`1/8\n09:00 ${A} 픽업\n09:00 ${C} 픽업\n14:00 ${B} 드랍`, `09:00|${A}|pickup`, `14:00|${B}|dropoff`);
    expect((await readDay(body, null)).asks).toContain('signal-lost-line');
  });

  for (const [from, to, hours] of [['10:00', '18:00', 8], ['10:00', '23:30', 14], ['6:00', '20:00', 14], ['7시', '21시', 14]] as Array<[string, string, number]>) {
    it(`24시간 표기는 오전·오후를 묻지 않고 12시간 이상만 확인한다 (${from}, ${to})`, async () => {
      const body = await go(`1/8\n${from} ${A} 픽업\n${to} ${B} 드랍`, `${from}|${A}|pickup`, `${to}|${B}|dropoff`);
      expect(await readDay(body, null)).toMatchObject({ hours, asks: hours >= 12 ? ['time-long'] : [] });
    });
  }

  it('덧붙인 말의 "저녁", "다음날"이 시각을 바꾸지 않는다', async () => {
    const meal = await go(`1/8 저녁 식사 포함\n10:00 ${A} 픽업\n15:00 ${C}\n21:00 ${B} 드랍`, `10:00|${A}|pickup`, `15:00|${C}|via`, `21:00|${B}|dropoff`);
    expect(await readDay(meal, null)).toMatchObject({ start: '10:00', hours: 11, asks: [] });
    const again = await go(`1/8\n10:00 ${A} 픽업\n18:00 ${B} 드랍 (다음날 10시 재픽업)`, `10:00|${A}|pickup`, `18:00|${B}|dropoff`);
    expect(await readDay(again, null)).toMatchObject({ date: '2027-01-08', hours: 8 });
  });

  it('밤에 공항에서 태워 내린 날과 다음 날 아침 도착은 잇지 않는다', async () => {
    const body = await go(`1/8\n20:00 ${A} 픽업\n21:30 ${C} 도착\n1/9 09:00 ${B} 도착`, `20:00|${A}|pickup`, `21:30|${C}|arrive`, `09:00|${B}|arrive|1/9`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ start: '20:00', hours: 3, asks: [] });
  });

  it('아주 긴 글도 금방 읽는다', async () => {
    const started = performance.now();
    await go(`1/8\n10:00 ${A} 픽업\n${' '.repeat(2500)}${'1/2 '.repeat(400)}\n14:00 ${B} 드랍`, `10:00|${A}|pickup`, `14:00|${B}|dropoff`);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('"10:00~22:00"의 시작은 10시다', async () => {
    const body = await go(`1/8\n10:00~22:00 ${A} 촬영\n22:30 ${B} 드랍`, `10:00~22:00|${A}|via`, `22:30|${B}|dropoff`);
    expect(await readDay(body, null)).toMatchObject({ start: '10:00', hours: 13, times: ['10:00~22:00', '22:30'], asks: ['time-long'] });
    const lost = await go(`1/8\n10:00 ${A} 픽업\n22:00 ${B} 드랍`, `22:00|${B}|dropoff`);
    expect(lost.leftoverTimes).toEqual(['10:00']);
  });

  it('줄에 다른 주소가 적혀 있으면 AI 가 다른 날에서 옮겨 온 주소를 쓰지 않는다', async () => {
    const body = await read(`1/8\n09:00 지수(${A}) 픽업\n13:00 ${C} 도착\n1/9\n09:00 지수(${B}) 픽업\n13:00 ${C} 도착`, [
      row(`09:00 지수(${A}) 픽업`, '지수', B, 'pickup', '09:00', '1/8', { kind: 'person' }), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00'),
      row(`09:00 지수(${B}) 픽업`, '지수', B, 'pickup', '09:00', '1/9', { kind: 'person' }), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00', '1/9')]);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ blocked: true, asks: ['place-not-in-text'] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [4, 3], blocked: false, asks: [] });
  });

  it('한 줄에 도착과 "픽업 취소"가 같이 있어도 취소를 묻는다', async () => {
    const line = `11:00 코엑스(${B}) 도착, 14:00 코엑스(${B}) 픽업 취소`;
    const body = await read(`1/8\n09:00 ${A} 픽업\n${line}\n18:00 ${A} 드랍`, [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'), row(`11:00 코엑스(${B}) 도착`, '코엑스', B, 'arrive', '11:00'),
      row(`14:00 코엑스(${B}) 픽업`, '코엑스', B, 'pickup', '14:00'), row(`18:00 ${A} 드랍`, '', A, 'dropoff', '18:00')]);
    const day = await readDay(body, null);
    expect(day.asks).toEqual(['place-cancel']);
    expect(day.times).toEqual(['09:00', '11:00', '14:00', '18:00']);
  });

  it('밤에 태워 다음 날 아침 6시 반에 도착하는 운행도 한 건이다', async () => {
    const body = await go(`1/8 22:00 ${A} 픽업\n1/9 06:30 ${B} 도착`, `22:00|${A}|pickup`, `06:30|${B}|arrive|1/9`);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-08', start: '22:00', hours: 9, asks: ['overnight-joined'] });
  });

  it('달 없이 "9일 일정"이라고 적은 제목 아래로 간다', async () => {
    const text = `1/8 일정\n09:00 ${A} 픽업\n12:00 ${B} 드랍\n9일 일정\n14:00 ${C} 픽업\n18:00 ${A} 드랍`;
    const body = await go(text, `09:00|${A}|pickup`, `12:00|${B}|dropoff`, `14:00|${C}|pickup|`, `18:00|${A}|dropoff|9일`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ hours: 3, asks: [] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ start: '14:00', hours: 4, asks: [] });
  });

  it('이틀의 줄이 똑같아도 오전과 저녁 제목은 그날 것을 쓴다', async () => {
    const day = `일곱 시 ${A} 픽업\n열 시 ${B} 드랍`;
    for (const later of ['1/9', '']) {
      const body = await go(`1/8 오전 일정\n${day}\n1/9 저녁 일정\n${day}`, `일곱 시|${A}|pickup`, `열 시|${B}|dropoff`, `일곱 시|${A}|pickup|${later}`, `열 시|${B}|dropoff|${later}`);
      expect((await readDay(body, '2027-01-08')).start).toBe('07:00');
      const evening = await readDay(body, '2027-01-09');
      expect(evening).toMatchObject({ start: '19:00', hours: 3 });
      expect(evening.asks).toContain('time-guess');
    }
  });

  for (const head of ['1/3~1/5 매일', '1/3 ~ 1/5', '1/3-1/5 촬영', '1월 3일~1월 5일 동일', '1/3, 1/4, 1/5 각각']) {
    it(`"${head}"는 첫 날만 말없이 잡지 않는다`, async () => {
      for (const hint of ['', '1/3', head]) {
        const body = await go(`${head}\n09:00 ${A} 픽업\n18:00 ${B} 드랍`, `09:00|${A}|pickup|${hint}`, `18:00|${B}|dropoff|${hint}`);
        expect((await readDay(body, null)).asks.some((code) => ['leftover-date', 'day-guess', 'date-missing', 'date-unreadable'].includes(code))).toBe(true);
      }
    });
  }
});

describe('MOOD 일정 붙여넣기 — 모르면 묻는 그물', () => {
  const A = '동호로 249';
  const B = '영동대로 513';
  const C = '연무장길 40';
  const day = `10:00 ${A} 픽업\n18:00 ${B} 드랍`;
  const two = (date = '1/8') => [row(`10:00 ${A} 픽업`, '', A, 'pickup', '10:00', date), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00', date)];
  const asksOf = async (text: string, stops: Array<ReturnType<typeof row>>, key: string | null = null) => (await readDay(await read(text, stops), key)).asks;

  for (const head of ['1/8(금)~10(일)', '1/8-10', '1/8,9,10', '1월 8일, 9일 동일', '1월 8-9일', '1/8부터 1/10까지', '1/8 및 1/9', '1/8 금 ~ 1/10 일', '1/8부터 3일간 매일', '1/8~9 10:00~18:00']) {
    it(`"${head}"에서 하루만 읽히면 묻는다`, async () => {
      expect((await asksOf(`${head}\n${day}`, two())).length).toBeGreaterThan(0);
    });
  }
  for (const tail of ['다음날도 동일', '9일도 같아요', '* 3일간 동일', '토요일도 같은 일정', '1/9도 동일합니다']) {
    it(`"${tail}"가 뒤에 붙어도 묻는다`, async () => {
      expect(await asksOf(`1/8\n${day}\n${tail}`, two())).toContain('signal-days');
    });
  }
  for (const [note, code] of [['총 10시간 이용', 'written-hours'], ['차량 10시간 대여', 'written-hours'], ['* 1/8 일정은 취소되었습니다', 'signal-cancel'], ['→ 1/9로 변경됐습니다', 'signal-change'],
    ['픽업 1시간 당겨주세요', 'signal-change'], ['종료 2시간 연장됐어요', 'signal-change'], [`전날 22:00 ${C} 픽업`, 'signal-eve'], [`${C} 도착`, 'signal-lost-line']] as Array<[string, string]>) {
    it(`"${note}"를 지나치지 않는다`, async () => {
      expect(await asksOf(`1/8\n${day}\n${note}`, two())).toContain(code);
    });
  }
  for (const note of ['24시간 전 연락 부탁드려요', '2-3시간 촬영', '취소 시 미리 말씀드릴게요', '수정본입니다', '픽업 차량은 카니발이요', '도착하면 전화 주세요', '총 8시간 이용', 'KE701 11:00 출발']) {
    it(`"${note}"에는 새로 묻지 않는다`, async () => {
      const asks = await asksOf(`1/8\n${day}\n${note}`, two());
      expect(asks.filter((code) => code !== 'leftover')).toEqual([]);
    });
  }

  it('요일과 날짜가 다르면 AI 가 요일을 빼고 주어도 묻는다', async () => {
    expect(await asksOf(`토요일 1/8\n${day}`, two())).toEqual(['signal-weekday']);
    expect(await asksOf(`금요일 1/8\n${day}`, two())).toEqual([]);
  });

  it('마지막 곳의 시각이 촬영 시작이면 언제 끝나는지 묻는다', async () => {
    const start = row(`10:00 ${A} 픽업`, '', A, 'pickup', '10:00');
    for (const last of [`14:00부터 ${B} 촬영`, `14:00~ ${B} 촬영`, `14:00 ${B} 미팅`]) {
      expect(await asksOf(`1/8\n10:00 ${A} 픽업\n${last}`, [start, row(last, '', B, 'via', '14:00')])).toEqual(['last-stop', 'signal-open']);
    }
    expect(await asksOf(`1/8\n10:00 ${A} 픽업\n14:00 ${B} 도착`, [start, row(`14:00 ${B} 도착`, '', B, 'arrive', '14:00')])).toEqual([]);
  });

  it('이틀에 똑같은 줄이 있는데 하루치만 오면 묻는다', async () => {
    expect(await asksOf(`1일차 - 1/8\n${day}\n2일차 - 1/9\n${day}`, two())).not.toEqual([]);
  });

  it('밤에 이어지는 일정이 이틀로 나뉘면 첫날에도 알린다', async () => {
    const text = `1/8 21:00 ${A} 픽업\n22:00 ${C} 도착\n1/9 01:30 ${C} 출발\n02:00 ${A} 드랍`;
    const stops = [row(`21:00 ${A} 픽업`, '', A, 'pickup', '21:00'), row(`22:00 ${C} 도착`, '', C, 'arrive', '22:00'), row(`01:30 ${C} 출발`, '', C, 'pickup', '01:30', '1/9'), row(`02:00 ${A} 드랍`, '', A, 'dropoff', '02:00', '1/9')];
    expect(await asksOf(text, stops, '2027-01-08')).toContain('overnight-goes-on');
    expect(await asksOf(text, stops, '2027-01-09')).toContain('overnight-maybe');
  });

  it('"10시->11시"는 바뀐 11시이고, "2시"를 AI 가 02:00 으로 고쳐 줘도 묻는다', async () => {
    const moved = await read(`1/8\n10시->11시 ${A} 픽업\n18:00 ${B} 드랍`, [row(`10시->11시 ${A} 픽업`, '', A, 'pickup', '10시->11시'), two()[1]]);
    expect((await readDay(moved, null)).start).toBe('11:00');
    expect(await asksOf(`1/8\n2시 ${A} 픽업\n4시 ${B} 드랍`, [row(A, '', A, 'pickup', '02:00'), row(B, '', B, 'dropoff', '04:00')])).toContain('time-guess');
  });

  it('AI 가 두 줄의 장소를 서로 바꿔 주면 묻는다', async () => {
    const text = `1/8\n09:00 ${A} 픽업\n13:00 ${B}\n18:00 ${C} 드랍`;
    const right = [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'), row(`13:00 ${B}`, '', B, 'via', '13:00'), row(`18:00 ${C} 드랍`, '', C, 'dropoff', '18:00')];
    expect(await asksOf(text, right)).toEqual([]);
    const swapped = [{ ...right[0], personOrPlace: B }, { ...right[1], personOrPlace: A }, right[2]];
    expect(await asksOf(text, swapped)).toContain('place-not-in-text');
  });

  it('다음 줄이나 괄호에 적힌 그 사람의 주소 대신 다른 날 주소가 오면 묻는다', async () => {
    const below = `1/8\n09:00 지수 픽업\n서울 ${A}\n18:00 ${B} 드랍\n1/9\n09:00 지수 픽업\n서울 ${C}\n18:00 ${B} 드랍`;
    const stops = (one: string, other: string) => [row('09:00 지수 픽업', '지수', one, 'pickup', '09:00'), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00'),
      row('09:00 지수 픽업', '지수', other, 'pickup', '09:00', '1/9'), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00', '1/9')];
    expect(await asksOf(below, stops(`서울 ${A}`, `서울 ${C}`), '2027-01-08')).toEqual([]);
    expect(await asksOf(below, stops(`서울 ${C}`, `서울 ${A}`), '2027-01-08')).toContain('place-not-in-text');
  });

  it('같은 시각에 두 사람을 태우는데 한 줄이 빠지면 보여 준다', async () => {
    expect(await asksOf(`1/8\n10:00 ${A} 픽업\n10:00 ${C} 픽업\n18:00 ${B} 드랍`, two())).toEqual(['signal-lost-line']);
  });
});

describe('MOOD 일정 붙여넣기 — 넷째 검사에서 나온 글', () => {
  const A = '동호로 249';
  const B = '영동대로 513';
  const C = '연무장길 40';
  const D = '성암로 267';
  const go = (text: string, ...list: string[]) => read(text, list.map((one) => {
    const [time, place, action, date = '1/8', raw = ''] = one.split('|');
    return row(raw || text.split('\n').find((l) => l.includes(time) && l.includes(place)) || `${time} ${place}`, '', place, action, time, date);
  }));
  const asksOf = async (body: Parameters<typeof readDay>[0], key: string | null) => (await readDay(body, key)).asks;

  it('첫날 12:30 픽업과 별도 줄의 둘째 날 날짜 1230을 구분한다', async () => {
    for (const time of ['12:30', '1230']) {
      const body = await go(`1229\n${time} ${A} 픽업\n15:30 ${B} 드랍\n1230\n16:00 ${C} 픽업\n19:00 ${D} 드랍`,
        `${time}|${A}|pickup|1229`, `15:30|${B}|dropoff|1229`, `16:00|${C}|pickup|1230`, `19:00|${D}|dropoff|1230`);
      expect(await readDay(body, '2026-12-29')).toMatchObject({ spots: [1, 4], asks: [] });
      expect(await readDay(body, '2026-12-30')).toMatchObject({ spots: [3, 7], asks: [] });
    }
  });

  it('양일 모두 12:30에 출발해도 날짜 1230이 남는다', async () => {
    for (const time of ['12:30', '1230']) {
      const body = await go(`1229\n${time} ${A} 픽업\n15:30 ${B} 드랍\n1230\n${time} ${C} 픽업\n19:00 ${D} 드랍`,
        `${time}|${A}|pickup|1229`, `15:30|${B}|dropoff|1229`, `${time}|${C}|pickup|1230`, `19:00|${D}|dropoff|1230`);
      expect(await readDay(body, '2026-12-29')).toMatchObject({ spots: [1, 4], start: '12:30', asks: [] });
      expect(await readDay(body, '2026-12-30')).toMatchObject({ spots: [3, 7], start: '12:30', asks: [] });
    }
  });

  it('매일 경유와 픽업이 한 줄이면 11시 픽업이 빠진 날에만 묻는다', async () => {
    const via = `10:00 ${C} 경유`;
    const pickup = `11:00 ${D} 픽업`;
    // 장소가 통째로 빠지거나 시각만 빠져도 8일의 11시로 대신할 수 없다.
    for (const missing of [[], [`|${D}|pickup|1/9|${pickup}`]]) {
      const body = await go(`1/8~1/9 매일\n09:00 ${A} 픽업\n${via}, ${pickup}\n14:00 ${B} 드랍`,
        `09:00|${A}|pickup`, `10:00|${C}|via|1/8|${via}`, `11:00|${D}|pickup|1/8|${pickup}`, `14:00|${B}|dropoff`,
        `09:00|${A}|pickup|1/9`, `10:00|${C}|via|1/9|${via}`, ...missing, `14:00|${B}|dropoff|1/9`);
      expect(await asksOf(body, '2027-01-08')).toEqual([]);
      expect(await asksOf(body, '2027-01-09')).toContain('signal-lost-line');
      expect(body.signals).toContainEqual({ kind: 'lost-line', day: '2027-01-09', text: `${via}, ${pickup}` });
    }
  });

  it('22일 일정 아래 날짜가 모두 비면 쓰지 않은 날짜로 알린다', async () => {
    const body = await go(`1/1 일정\n09:00 ${A} 픽업\n12:00 ${B} 드랍\n22일 일정\n14:00 ${C} 픽업\n18:00 ${D} 드랍`,
      `09:00|${A}|pickup|1/1`, `12:00|${B}|dropoff|1/1`, `14:00|${C}|pickup|`, `18:00|${D}|dropoff|`);
    expect(body.leftoverDates).toContain('22일');
    expect(await asksOf(body, '2027-01-01')).toContain('leftover-date');
  });

  it('다음 사람의 픽업 주소가 앞사람의 윗줄 주소와 다르면 앞사람에게 묻는다', async () => {
    const body = await read(`1/8\n${A}\n09:00 별콩 픽업\n13:00 ${C} 도착\n1/9\n${B}\n09:00 별콩 픽업\n10:00 달콩(${A}) 픽업\n13:00 ${C} 도착`, [
      row('09:00 별콩 픽업', '별콩', A, 'pickup', '09:00'), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00'),
      row('09:00 별콩 픽업', '별콩', A, 'pickup', '09:00', '1/9'), row(`10:00 달콩(${A}) 픽업`, '달콩', A, 'pickup', '10:00', '1/9'),
      row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00', '1/9')]);
    expect(await asksOf(body, '2027-01-08')).toEqual([]);
    expect(await asksOf(body, '2027-01-09')).toContain('place-not-in-text');
    expect(body.stops[2].address).not.toBe(A);
    expect(body.stops[3].address).toBe(A);
  });

  it('첫 날짜가 점으로 끝나는 메일의 기간에서도 가운데 날이 빠지면 묻는다', async () => {
    const body = await read(`2027. 1. 3. ~ 2027. 1. 5. 매일\n09:00 ${A} 픽업\n18:00 ${B} 드랍`,
      ['2027. 1. 3.', '2027. 1. 5.'].flatMap((d) => [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00', d), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00', d)]));
    expect(body.leftoverDates).toContain('1/4');
    expect(await asksOf(body, '2027-01-03')).toContain('leftover-date');
  });

  it('픽업 윗줄에 다른 주소가 있으면 장소로 읽은 이름도 그날 주소와 대조한다', async () => {
    const body = await read(`1/8\n${A}\n09:00 별콩 픽업\n13:00 ${C} 도착\n1/9\n${B}\n09:00 별콩 픽업\n13:00 ${C} 도착`,
      ['1/8', '1/9'].flatMap((d) => [row('09:00 별콩 픽업', '별콩', A, 'pickup', '09:00', d), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00', d)]));
    expect(await asksOf(body, '2027-01-08')).toEqual([]);
    expect(await asksOf(body, '2027-01-09')).toContain('place-not-in-text');
    expect(body.stops[2].address).not.toBe(A);
  });

  it('밤 경유 뒤 아침 도착까지만 잇고 다음 픽업부터 따로 잡는다', async () => {
    const body = await go(`1/8\n22:00 ${A} 픽업\n23:00 ${C} 경유\n1/9\n06:30 ${B} 도착\n14:00 ${D} 픽업\n18:00 ${A} 드랍`,
      `22:00|${A}|pickup`, `23:00|${C}|via`, `06:30|${B}|arrive|1/9`, `14:00|${D}|pickup|1/9`, `18:00|${A}|dropoff|1/9`);
    expect(await readDay(body, '2027-01-08')).toMatchObject({ spots: [1, 3, 4], hours: 9, asks: ['overnight-joined'] });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ spots: [7, 1], hours: 4, asks: [] });
  });

  it('3주 뒤 날짜가 뒤 장소에도 있으면 제목 아래 첫 픽업부터 그날이다', async () => {
    const body = await go(`1/1 일정\n09:00 ${A} 픽업\n12:00 ${B} 드랍\n22일 일정\n14:00 ${C} 픽업\n18:00 ${A} 드랍`,
      `09:00|${A}|pickup|1/1`, `12:00|${B}|dropoff|1/1`, `14:00|${C}|pickup|`, `18:00|${A}|dropoff|22일`);
    expect(await readDay(body, '2027-01-01')).toMatchObject({ hours: 3, asks: [] });
    expect(await readDay(body, '2027-01-22')).toMatchObject({ start: '14:00', hours: 4, asks: [] });
  });

  it('연도가 있는 기간에도 가운데 날이 빠지면 묻는다', async () => {
    for (const sep of ['-', '/', '.']) {
      const date = (d: string) => ['2027', '01', d].join(sep);
      const body = await read(`${date('03')}~${date('05')} 매일\n09:00 ${A} 픽업\n18:00 ${B} 드랍`,
        ['03', '05'].flatMap((d) => [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00', date(d)), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00', date(d))]));
      expect(body.leftoverDates).toContain('1/4');
    }
  });

  it('매일 같은 동선에서 첫날만 빠진 픽업은 첫날에만 묻는다', async () => {
    const body = await go(`1/8~1/9 매일\n09:00 ${A} 픽업\n10:00 ${C} 픽업\n14:00 ${B} 드랍`,
      `09:00|${A}|pickup`, `14:00|${B}|dropoff`, `09:00|${A}|pickup|1/9`, `10:00|${C}|pickup|1/9`, `14:00|${B}|dropoff|1/9`);
    expect(await asksOf(body, '2027-01-08')).toEqual(['signal-lost-line']);
    expect(await asksOf(body, '2027-01-09')).toEqual([]);
    const later = await go(`1/8~1/9 매일\n09:00 ${A} 픽업\n10:00 ${C} 픽업\n14:00 ${B} 드랍`,
      `09:00|${A}|pickup`, `10:00|${C}|pickup`, `14:00|${B}|dropoff`, `09:00|${A}|pickup|1/9`, `14:00|${B}|dropoff|1/9`);
    expect(await asksOf(later, '2027-01-08')).toEqual([]);
    expect(await asksOf(later, '2027-01-09')).toEqual(['signal-lost-line']);
  });

  it('한 줄에 이틀의 다른 운행을 나란히 쓰면 반복으로 보지 않는다', async () => {
    const body = await read(`1/8 09:00 ${A} 픽업, 12:00 ${B} 드랍, 1/9 14:00 ${C} 픽업\n18:00 ${D} 드랍`, [
      row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'), row(`12:00 ${B} 드랍`, '', B, 'dropoff', '12:00'),
      row(`14:00 ${C} 픽업`, '', C, 'pickup', '14:00', '1/9'), row(`18:00 ${D} 드랍`, '', D, 'dropoff', '18:00', '1/9')]);
    expect(await asksOf(body, '2027-01-08')).toEqual([]);
    expect(await asksOf(body, '2027-01-09')).toEqual([]);
  });

  it('AI가 네 자리 시각을 날짜에도 넣어도 날짜를 묻는다', async () => {
    const body = await read(`0130\n${A} 픽업\n0430\n${B} 드랍`, [row(`${A} 픽업`, '', A, 'pickup', '0130', '0130'), row(`${B} 드랍`, '', B, 'dropoff', '0430', '0130')]);
    expect(body.days).toEqual([]);
    expect(await readDay(body, null)).toMatchObject({ start: '01:30', hours: 3, asks: ['date-missing'] });
  });

  it('들여쓰거나 메일에서 인용한 카톡의 보낸 시각은 운행 시각이 아니다', async () => {
    const body = await read(`1/8 일정\n  [별콩] [오후 2:15] ${A} 픽업\n> > [별콩] [오후 2:16] ${B} 드랍`,
      [row(`${A} 픽업`, '', A, 'pickup', '14:15'), row(`${B} 드랍`, '', B, 'dropoff', '14:16')]);
    expect(body.stops.map((s) => s.timeHint)).toEqual(['', '']);
    expect(await asksOf(body, null)).toContain('time-start');
  });

  it('둘째 날 09:00 이 첫날 21:00 을 끌어와 밤 9시가 되지 않는다', async () => {
    const body = await read(`1/8\n18:00 ${A} 픽업\n21:00 ${B} 드랍\n1/9\n09:00 ${C} 픽업\n22:00 ${D} 드랍`, [
      row(A, '', A, 'pickup', '18:00'), row(B, '', B, 'dropoff', '21:00'), row(C, '', C, 'pickup', '09:00', '1/9'), row(D, '', D, 'dropoff', '22:00', '1/9')]);
    expect(await readDay(body, '2027-01-09')).toMatchObject({ start: '09:00', hours: 13 });
    expect(await readDay(body, '2027-01-08')).toMatchObject({ start: '18:00', hours: 3 });
  });

  it('밤에 들렀다가 다음 날 06:30 에 닿는 것은 한 운행이다', async () => {
    const body = await go(`1/8\n22:00 ${A} 픽업\n23:00 ${C} 경유\n1/9 06:30 ${B} 도착`, `22:00|${A}|pickup`, `23:00|${C}|via`, `06:30|${B}|arrive|1/9`);
    expect(await readDay(body, null)).toMatchObject({ date: '2027-01-08', start: '22:00', hours: 9, asks: ['overnight-joined'] });
  });

  it('"도착" 뒤 이른 아침에 혼자 남은 도착은 두 날 모두에서 묻는다', async () => {
    const body = await go(`1/8\n22:00 ${A} 픽업\n23:00 ${C} 도착\n1/9 06:30 ${B} 도착`, `22:00|${A}|pickup`, `23:00|${C}|arrive`, `06:30|${B}|arrive|1/9`);
    expect(await asksOf(body, '2027-01-08')).toContain('overnight-goes-on');
  });

  it('첫날 픽업 하나가 빠지면, 둘째 날이 아니라 첫날에 묻는다', async () => {
    const body = await read(`1/8\n09:00 ${A} 픽업\n09:00 ${C} 픽업\n14:00 ${B} 드랍\n1/9\n09:00 ${C} 픽업\n14:00 ${B} 드랍`, [
      row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'), row(`14:00 ${B} 드랍`, '', B, 'dropoff', '14:00'),
      row(`09:00 ${C} 픽업`, '', C, 'pickup', '09:00', '1/9'), row(`14:00 ${B} 드랍`, '', B, 'dropoff', '14:00', '1/9')]);
    expect(await asksOf(body, '2027-01-08')).toEqual(['signal-lost-line']);
    expect(await asksOf(body, '2027-01-09')).toEqual([]);
  });

  it('같은 사람의 둘째 날 주소로 첫날 주소가 오면 묻는다', async () => {
    const body = await read(`1/8\n09:00 지수 픽업 (${A})\n13:00 ${C} 도착\n1/9\n09:00 지수 픽업 (${B})\n13:00 ${C} 도착`, [
      row('09:00 지수 픽업', '지수', A, 'pickup', '09:00'), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00'),
      row('09:00 지수 픽업', '지수', A, 'pickup', '09:00', '1/9'), row(`13:00 ${C} 도착`, '', C, 'arrive', '13:00', '1/9')]);
    expect(await asksOf(body, '2027-01-08')).toEqual([]);
    expect(await asksOf(body, '2027-01-09')).toContain('place-not-in-text');
  });

  it('"픽업 → 취소시켰어요"를 지나치지 않는다', async () => {
    const line = `11:00 코엑스(${B}) 도착, 14:00 코엑스(${B}) 픽업 → 취소시켰어요`;
    const body = await read(`1/8\n09:00 ${A} 픽업\n${line}\n18:00 ${A} 드랍`, [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'),
      row(`11:00 코엑스(${B}) 도착`, '코엑스', B, 'arrive', '11:00'), row(`14:00 코엑스(${B}) 픽업`, '코엑스', B, 'pickup', '14:00'), row(`18:00 ${A} 드랍`, '', A, 'dropoff', '18:00')]);
    expect((await asksOf(body, null)).some((code) => /cancel/.test(code))).toBe(true);
  });

  it('"1/1 일정" 다음의 "9일 일정"은 첫 픽업부터 9일이다', async () => {
    const body = await read(`1/1 일정\n09:00 ${A} 픽업\n12:00 ${B} 드랍\n\n9일 일정\n14:00 ${C} 픽업\n18:00 ${A} 드랍`, [
      row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00', '1/1'), row(`12:00 ${B} 드랍`, '', B, 'dropoff', '12:00', '1/1'),
      row(`14:00 ${C} 픽업`, '', C, 'pickup', '14:00', ''), row(`18:00 ${A} 드랍`, '', A, 'dropoff', '18:00', '9일')]);
    expect(await readDay(body, '2027-01-01')).toMatchObject({ start: '09:00', hours: 3 });
    expect(await readDay(body, '2027-01-09')).toMatchObject({ start: '14:00', hours: 4 });
  });

  for (const head of ['1/3~1/5 매일', '1/3(일)~5(화) 동일', '1월 3일부터 1월 5일까지']) {
    it(`"${head}"에서 가운데 날만 빠져도 묻는다`, async () => {
      const day = (d: string) => [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00', d), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00', d)];
      const text = `${head}\n09:00 ${A} 픽업\n18:00 ${B} 드랍`;
      const missing = await read(text, [...day('1/3'), ...day('1/5')]);
      expect(missing.leftoverDates).toContain('1/4');
      const all = await read(text, [...day('1/3'), ...day('1/4'), ...day('1/5')]);
      expect(all.leftoverDates).toEqual([]);
    });
  }

  it('같은 시각의 공항 T1 과 T2 가운데 T2 가 빠지면 묻는다', async () => {
    const body = await read(`1/8\n인천공항 T1 09:00 픽업\n인천공항 T2 09:00 픽업\n11:00 ${A} 드랍`, [
      row('인천공항 T1 09:00 픽업', '인천공항 T1', '', 'pickup', '09:00'), row(`11:00 ${A} 드랍`, '', A, 'dropoff', '11:00')]);
    expect(await asksOf(body, null)).toContain('signal-lost-line');
  });

  it('"0130"을 시각으로 읽었으면 1월 30일로 또 쓰지 않는다', async () => {
    const body = await read(`0130\n${A} 픽업\n0430\n${B} 드랍`, [row(`${A} 픽업`, '', A, 'pickup', '0130', ''), row(`${B} 드랍`, '', B, 'dropoff', '0430', '')]);
    expect(await asksOf(body, null)).toContain('date-missing');
  });

  it('이틀에 똑같은 "총 8시간 이용"이 있으면 둘째 날에도 묻는다', async () => {
    const day = `10:00 ${A} 픽업\n11:00 ${B} 드랍\n총 8시간 이용`;
    const body = await go(`1/8\n${day}\n1/9\n${day}`, `10:00|${A}|pickup`, `11:00|${B}|dropoff`, `10:00|${A}|pickup|1/9`, `11:00|${B}|dropoff|1/9`);
    expect(await asksOf(body, '2027-01-08')).toContain('written-hours');
    expect(await asksOf(body, '2027-01-09')).toContain('written-hours');
  });

  it('"25:00"은 짐작하지 않고 묻는다', async () => {
    const body = await go(`1/8\n22:00 ${A} 픽업\n25:00 ${C} 경유\n27시 ${B} 드랍`, `22:00|${A}|pickup`, `25:00|${C}|via`, `27시|${B}|dropoff`);
    expect(body.leftoverTimes).toEqual(['25:00', '27시']);
    expect(await asksOf(body, null)).toContain('leftover');
  });

  it('메일에 적은 [오후 1:00]은 지우지 않고, 카톡이 붙인 시각만 지운다', async () => {
    const mail = await go(`1/8\n[오전 9:00] ${A} 픽업\n[오후 1:00] ${B} 드랍`, `오전 9:00|${A}|pickup`, `오후 1:00|${B}|dropoff`);
    expect(await readDay(mail, null)).toMatchObject({ start: '09:00', hours: 4, asks: [] });
    const talk = await read(`[김매니저] [오후 2:15] 1/8\n09:00 ${A} 픽업\n18:00 ${B} 드랍`, [row(`09:00 ${A} 픽업`, '', A, 'pickup', '09:00'), row(`18:00 ${B} 드랍`, '', B, 'dropoff', '18:00')]);
    expect(await readDay(talk, null)).toMatchObject({ start: '09:00', hours: 9, asks: [] });
  });
});
