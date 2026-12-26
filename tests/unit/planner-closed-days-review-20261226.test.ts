/**
 * 쉬는 날 플래너 검토에서 나온 열 가지 (2026-12-26). 앞 시험은 planner-closed-days-20261225.test.ts.
 * 길찾기는 구간 시간을 정해 준 가짜로 돌린다(외부 호출 없음).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('../../api/_shared/llm/index.js', () => ({ createLlmModel: () => ({ modelId: 'test', generateContent: sdk.generateContent }), resolveLlmModel: () => 'test' }));
vi.mock('axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('offline'))), post: vi.fn(() => Promise.reject(new Error('offline'))) } }));
vi.mock('../../api/_transit_provider.js', () => ({ searchTransit: vi.fn(async () => null), getTransitProvider: () => 'odsay' }));
vi.mock('../../api/_ai_core/transitCache.js', () => ({ lookupTransitCache: vi.fn(async () => null), getTransitCacheStats: () => ({}) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => undefined) }));

import { RouteAgent, stitchStartMins } from '../../api/_ai_core/agents/RouteAgent.js';
import { expandBlocksToItinerary, expandBlocksToItineraryMultiCity, settleUnroutedRescuedMeals, tryRunBlockMode } from '../../api/_ai_core/blockMode.js';
import { departureActivityDeadlineMin } from '../../api/_ai_core/constants.js';
import { fitCourseToDay } from '../../api/_ai_core/courseCalendar.js';
import { applyBackfillsAndTmoney, runRouteEnrichment } from '../../api/_ai_core/postResponsePipeline.js';
import { buildUserMessage } from '../../api/_ai_core/userMessageBuilder.js';
import { closedPlacesByDate, closedReason, visitWindow } from '../../api/_shared/place-hours.js';

type Stop = { name: string; category: string; start_time: string; stay_min: number; tip?: string; end_time?: string; lat?: number; lng?: number; placeholder?: string; start_time_offset_min?: number; [k: string]: unknown };
type Block = { id: string; city: string; stops: Stop[]; [k: string]: unknown };
type Plan = { days: Array<{ day: number; city: string; date?: string; stops: Stop[]; intercity_transit?: { recommended_depart: string; arrival_at: string } }>; quality_warnings?: Array<{ kind: string }> };
const DIR = 'src/data/zone_courses';
const COURSES: Block[] = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')));
const course = (id: string) => COURSES.find((b) => b.id === id)!;
const TEMPLE = 'SEOUL_DAY_TEMPLE_CULTURE_STANDARD';        // 창덕궁(월요일 휴궁)
const JJIM = 'SEOUL_DAY_JJIMJILBANG_WELLNESS_STANDARD';    // 숲속한방랜드 08:00~21:00
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const names = (day: { stops: Stop[] }) => day.stops.map((s) => s.name);
const seoulAt = (n: number) => ({ lat: 37.5636 + n * 0.004, lng: 126.9826 + n * 0.004 });

/** 도착 이름 → 이동 분. 없으면 20분. */
let legs: Record<string, number> = {};
beforeEach(() => {
  legs = {};
  process.env.ROUTE_TSP_ENABLED = 'false';
  vi.spyOn(RouteAgent.prototype, '_getTransitData').mockImplementation(async (_from: unknown, to: unknown, _a: unknown, _b: unknown, index: number) =>
    ({ index, durationMin: 20, distanceKm: 2, drivingMin: null, publicTransit: { method: 'subway', duration: legs[(to as Stop).name] || 20, fare: 1500, steps: [] } }) as never);
});
afterEach(() => { vi.restoreAllMocks(); sdk.generateContent.mockReset(); delete process.env.ROUTE_TSP_ENABLED; });

async function route(plan: Plan, body: Record<string, unknown>, ctx: Record<string, unknown> = {}) {
  const c = { apiKey: null, body: { area: 'seoul', regions: ['seoul'], ...body }, language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: true, dietPrefs: [], ...ctx };
  await runRouteEnrichment(plan, c);
  applyBackfillsAndTmoney(plan, { ...c, hotelByCity: {} });
  return plan;
}
const sight = (name: string, start_time: string, n: number, extra: object = {}): Stop => ({ name, display_name: name, category: 'culture', start_time, stay_min: 60, source_block_id: 'X', ...seoulAt(n), ...extra });
const food = (name: string, start_time: string, n: number, extra: object = {}): Stop => sight(name, start_time, n, { category: 'food', ...extra });

describe('1. 대신 넣는 코스도 손님이 적은 조건을 지킨다', () => {
  const adminDb = (blocks: Block[]) => { const q = { where: () => q, get: async () => ({ empty: false, forEach: (cb: (d: unknown) => void) => blocks.forEach((b) => cb({ id: b.id, data: () => b })) }) }; return { collection: () => q }; };
  // 월요일에 쉬는 곳이 든 코스 셋과, 그날 여는 코스 하나(조건에 맞지 않는 것).
  async function monday(open: Block, guest: object, city = open.city) {
    const closed = ['A', 'B', 'C'].map((id) => ({ ...course(TEMPLE), id, city }));
    sdk.generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ day_selections: [{ day: 1, block_id: 'A' }] }) } });
    const out = await tryRunBlockMode({ adminDb: adminDb([...closed, open]), regions: [city], area: city, apiKey: 'x', foodIndex: [],
      userInput: { durationDays: 1, dietPrefs: [], styles: [], language: 'en', startDate: '2027-04-12', ...guest } }) as { skipped: boolean; itinerary?: Plan };
    return out.itinerary!.days[0];
  }

  it.each(['I have a severe peanut allergy', '땅콩 알레르기가 있어요', 'ナッツアレルギーがあります', '我对花生过敏', 'no nuts please'])('%s → 음식이 정해진 코스를 넣지 않는다', async (special_request) => {
    const jeju = course('JEJU_DAY_FULL_ACTION');
    expect(names(await monday(jeju, {})).some((n) => n.includes('우도') || n.includes('흑돼지'))).toBe(true); // 조건이 없으면 이 코스가 들어온다
    expect(names(await monday(jeju, { special_request })).filter((n) => /땅콩|흑돼지/.test(n))).toEqual([]);
  });

  it.each([{ mobility: 'wheelchair_user' }, { special_request: 'My mother uses a wheelchair' }, { special_request: '휠체어를 타세요' }, { special_request: '어머니가 오래 못 걸으세요' }, { special_request: 'Dad has trouble walking' }, { special_request: '車椅子です' }, { special_request: '奶奶坐轮椅' }])('%o → 걷기 힘든 손님에게 맞지 않다고 적힌 코스를 넣지 않는다', async (guest) => {
    const jongno = course('SEOUL_DAY_JONGNO_STANDARD');
    expect(names(await monday(jongno, {}))).toContain('경복궁');
    expect(names(await monday(jongno, guest))).not.toContain('경복궁');
  });
  it.each(['歩くのが好きです', 'We love walking', '걷는 것을 좋아해요'])('%s → 조건이 아니다', async (special_request) => {
    expect(names(await monday(course('SEOUL_DAY_JONGNO_STANDARD'), { special_request }))).toContain('경복궁');
  });
});

describe('2~4. 길을 잰 뒤에도 지킬 수 있는 하루', () => {
  const trip = (last: Stop[]): Plan => ({ days: [
    { day: 1, city: 'busan', date: '2027-01-12', stops: [sight('해운대 해수욕장', '10:00', 0, { lat: 35.1587, lng: 129.1604 })] },
    { day: 2, city: 'seoul', date: '2027-01-13', stops: last },
  ] });
  const body = { regions: ['busan', 'seoul'], date: '2027-01-12', tourStartTime: '09:00', tourEndTime: '21:00' };

  it('2. 출국일 열차는 도착 도시의 여는 시각이 아니라 숙소를 나서는 시각과 공항 마감으로 정한다', async () => {
    for (const [departure_time, arriveBy] of [['17:00', 12 * 60 + 30], ['15:00', 10 * 60 + 30]] as const) { // 출국 3시간 전 도착 − 서울→인천 90분
      const plan = await route(trip([sight('아이파크몰 용산점', '10:30', 1)]), { ...body, departure_time }, { departure_airport: 'ICN_T1', departureTime: departure_time });
      const train = plan.days[1].intercity_transit!;
      expect(min(train.recommended_depart)).toBeLessThan(10 * 60);
      expect(min(train.arrival_at), departure_time).toBeLessThanOrEqual(arriveBy);
      expect(min(train.arrival_at)).toBeGreaterThan(min(train.recommended_depart));
    }
  });

  it.each([['gwangju', 'jeonju', '전주한옥마을'], ['pohang', 'yeosu', '여수 해상케이블카']])('2. 역까지의 길을 몰라도 공항 마감은 지킨다 (%s → %s)', async (from, to, place) => {
    const plan = trip([sight(place, '10:30', 1)]);
    Object.assign(plan.days[0], { city: from });
    Object.assign(plan.days[1], { city: to });
    await route(plan, { ...body, regions: [from, to], departure_time: '17:00' }, { departure_airport: 'ICN_T1', departureTime: '17:00' });
    const train = plan.days[1].intercity_transit!;
    expect(min(train.arrival_at)).toBeLessThanOrEqual(departureActivityDeadlineMin(17 * 60, 'ICN_T1', to));
    expect(min(train.recommended_depart)).toBeGreaterThanOrEqual(5 * 60 + 30);
  });

  it('3. 이동일의 첫 장소를 빼면 새 첫 장소까지 걸리는 시간으로 시작 시각을 다시 잡는다', async () => {
    const day = (first: Stop[]) => route(trip([...first, sight('별마당 도서관', '18:00', 3), food('저녁', '19:00', 4)]), { ...body, tourStartTime: '12:30' });
    legs = { '경복궁': 15, '별마당 도서관': 50 };
    const alone = await day([]);
    const plan = await day([sight('경복궁', '16:00', 1, { stay_min: 90 })]);
    expect(names(plan.days[1])).not.toContain('경복궁'); // 늦게 닿아 빠졌다
    const start = (p: Plan) => p.days[1].stops.find((s) => s.name === '별마당 도서관')!.start_time;
    expect(min(start(plan))).toBeGreaterThanOrEqual(min(plan.days[1].intercity_transit!.arrival_at) + 50);
    expect(start(plan)).toBe(start(alone)); // 처음부터 없던 것과 같다
  });

  const winter = (lunchLeg: number, lunchAt = '12:30') => {
    legs = { '경복궁': lunchLeg };
    return route({ days: [
      { day: 1, city: 'seoul', date: '2027-01-12', stops: [sight('조계사', '10:00', 1)] },
      { day: 2, city: 'seoul', date: '2027-01-13', stops: [food('점심', lunchAt, 1), sight('경복궁', '14:00', 2, { stay_min: 90 }), food('저녁', '18:00', 3)] },
      { day: 3, city: 'seoul', date: '2027-01-14', stops: [sight('봉은사', '10:00', 1)] },
    ] }, { date: '2027-01-12' });
  };
  it('4. 하나 남은 볼 곳이 마지막 입장에 늦으면 식사보다 먼저 간다', async () => {
    const day = (await winter(155)).days[1];
    const palace = day.stops.find((s) => s.name === '경복궁')!;
    expect(min(palace.start_time)).toBeLessThanOrEqual(16 * 60);
    expect(names(day).indexOf('경복궁')).toBeLessThan(names(day).indexOf('점심'));
    expect(names(day)).toContain('저녁');
  });
  it('4. 먼저 가도 늦으면 닫힌 곳으로 보내지 않고 운영자에게 알린다', async () => {
    const plan = await winter(155, '16:30');
    expect(names(plan.days[1])).not.toContain('경복궁');
    expect(plan.quality_warnings!.map((w) => w.kind)).toContain('day_without_sight');
  });

  it('저녁이 투어 종료 뒤로 밀리면 앞의 볼 곳을 하나 빼서 저녁을 지킨다', async () => {
    legs = { '봉은사': 60, '남산공원': 60, '저녁': 60 };
    const plan = await route({ days: [
      { day: 1, city: 'seoul', date: '2027-04-13', stops: [sight('조계사', '10:00', 1)] },
      { day: 2, city: 'seoul', date: '2027-04-14', stops: [sight('조계사 앞', '14:00', 1, { stay_min: 90 }), sight('봉은사', '16:00', 2, { stay_min: 90 }), sight('남산공원', '17:30', 3), food('저녁', '19:00', 4)] },
    ] }, { date: '2027-04-13', tourEndTime: '20:00' });
    expect(names(plan.days[1])).toContain('저녁');
  });
});

describe('5. 모두 쉬는 코스를 되살리지 않는다', () => {
  const palaces = { ...course(TEMPLE), id: 'PALACES', stops: ['창덕궁', '창경궁', '덕수궁'].map((name, i) => ({ ...course(TEMPLE).stops[2], name, start_time_offset_min: i * 90 })) };
  const input = { language: 'en', area: 'seoul', foodIndex: [], dietPrefs: [], startDate: '2027-04-12' };
  const expand = (blocks: Block[], extra: object = {}) => expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: blocks[0].id }] }, blocks, { ...input, durationDays: 1, ...extra }) as Plan;

  it('하루 여행: 휴궁한 세 곳만 남으면 긴 지시문 경로로 넘긴다', () => {
    expect(() => expand([palaces])).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
    const withMeal = { ...palaces, stops: [...palaces.stops, course(TEMPLE).stops.find((s) => s.placeholder === 'verified_dinner')!] };
    expect(() => expand([withMeal])).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
  });
  it('저녁에 도착한 날은 밥만 남겨도 된다 — 닫힌 곳은 없다', () => {
    const withMeal = { ...palaces, stops: [...palaces.stops, { ...course(TEMPLE).stops.find((s) => s.placeholder === 'verified_dinner')!, start_time_offset_min: 0 }] };
    const day = expand([withMeal], { arrival_time: '15:30', arrival_airport: 'ICN_T1' }).days[0];
    expect(names(day).filter((n) => closedReason(n, '2027-04-12'))).toEqual([]);
    expect(day.stops).toHaveLength(1);
  });
  it('시각을 맞추다 다 빠져도 원래 시각의 닫힌 곳을 돌려주지 않는다', () => {
    const late = [{ ...palaces.stops[0], start_time_offset_min: 0, stay_min: 60 }];
    expect(fitCourseToDay(late, { date: '2027-04-14', dayStartMin: 19 * 60, tourEndMin: 1260, placeMeals: false })).toEqual([]);
  });
});

describe('6. 문 닫은 뒤까지 머물지 않는다', () => {
  it('들어가는 시각은 닫는 시각과 머무는 시간으로도 정해진다', () => {
    expect(visitWindow('숲속한방랜드', '2027-04-14')).toEqual({ open: 480, last: 1230 });
    expect(visitWindow('숲속한방랜드', '2027-04-14', 120)).toEqual({ open: 480, last: 1140 });
    expect(visitWindow('경복궁', '2027-01-13', 90)!.last).toBe(17 * 60 - 90);
    expect(visitWindow('국립경주박물관', '2027-04-14', 90)!.last).toBe(17 * 60); // 닫는 시각을 모르면 마지막 입장 1시간 뒤까지로 본다
    expect(visitWindow('제3땅굴', '2027-04-14', 150)!.last).toBe(14 * 60 + 30);   // 표 파는 마감 — 머무는 시간과 상관없다
  });
  it('16:00 에 움직이기 시작하는 도착일: 찜질방이 21:00 을 넘기지 않는다', async () => {
    const plan = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: JJIM }, { day: 2, block_id: TEMPLE }] }, [course(JJIM), course(TEMPLE)],
      { durationDays: 2, language: 'en', area: 'seoul', startDate: '2027-04-13', arrival_time: '13:00', arrival_airport: 'ICN_T1', foodIndex: [], dietPrefs: [] }) as Plan;
    await route(plan, { date: '2027-04-13', arrival_time: '13:00' }, { arrival_airport: 'ICN_T1' });
    const spa = plan.days[0].stops.find((x) => x.name === '숲속한방랜드')!;
    expect(spa.stay_min).toBeGreaterThanOrEqual(120);
    expect(min(spa.start_time) + spa.stay_min).toBeLessThanOrEqual(21 * 60);
  });
  it('길을 재다 조금 늦어지면 머무는 시간을 닫는 시각까지로 줄인다', async () => {
    legs = { '경복궁': 80 };
    const plan = await route({ days: [{ day: 1, city: 'seoul', date: '2027-01-12', stops: [sight('봉은사', '10:00', 1)] },
      { day: 2, city: 'seoul', date: '2027-01-13', stops: [sight('조계사', '12:00', 1), food('점심', '12:30', 1), sight('경복궁', '15:00', 2, { stay_min: 90 })] }] }, { date: '2027-01-12' });
    const palace = plan.days[1].stops.find((s) => s.name === '경복궁')!;
    expect(min(palace.start_time) + palace.stay_min).toBe(17 * 60);
    expect(palace.end_time).toBe('17:00');
  });
});

describe('7. 카페가 저녁을 대신하지 않는다', () => {
  it('첫날 시간이 모자라면 카페를 빼고 저녁 식당을 살린다', async () => {
    const foodIndex = [
      { name: '저녁집', city: 'seoul', cuisine: 'korean', rating: 4.5, reviewCount: 900, address: '서울 중구 1', ...seoulAt(3) },
      { name: '점심집', city: 'seoul', cuisine: 'korean', rating: 4.4, reviewCount: 800, address: '서울 중구 2', ...seoulAt(2) },
      { name: '찻집', city: 'seoul', cuisine: 'cafe', rating: 4.9, reviewCount: 10, address: '서울 중구 3', ...seoulAt(2) },
    ];
    const late = { ...course(JJIM), id: 'LATE', stops: course(JJIM).stops.filter((s) => s.placeholder !== 'verified_lunch').map((s, i) => ({ ...s, ...seoulAt(i), start_time_offset_min: [0, 80, 280, 370][i], ...(s.name === '숲속한방랜드' ? { stay_min: 150 } : {}) })) };
    const input = { durationDays: 2, language: 'en', area: 'seoul', startDate: '2027-04-13', arrival_time: '12:00', arrival_airport: 'ICN_T1', tour_end_time: '20:30', foodIndex, dietPrefs: [] };
    const plan = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: 'LATE' }, { day: 2, block_id: TEMPLE }] }, [late, course(TEMPLE)], input) as Plan;
    legs = { '숲속한방랜드': 40, '찻집': 40, '점심집': 40, '저녁집': 40 };
    await route(plan, { date: '2027-04-13', arrival_time: '12:00', tourEndTime: '20:30' }, { arrival_airport: 'ICN_T1' });
    const dinner = plan.days[0].stops.filter((s) => s.category === 'food' && s.name !== '찻집');
    expect(dinner.some((s) => min(s.start_time) >= 17 * 60 && min(s.start_time) < 20 * 60 + 30)).toBe(true);
    expect(plan.days.flatMap((d) => d.stops).some((s) => '_blockMealRole' in s)).toBe(false);
  });
  it('첫날 끼니 배치: 카페는 뺄 수 있는 곳이고, 저녁 자리는 식당이 갖는다', () => {
    const places = [{ category: 'food', stay_min: 60, _blockMealRole: 'cafe' }, { category: 'food', stay_min: 60, _blockMealRole: 'dinner' }];
    const { meals } = stitchStartMins(places, { firstMin: 17 * 60 + 30, legMins: [20], mealOrigins: [1050, 1200], d1Meal: { lunch: null, dinner: { from: 1020, to: 1259 } } });
    expect(meals).toMatchObject([{ i: 0, extra: true }, { i: 1, role: 'dinner', infeasible: false }]);
  });
  it('길찾기가 실패해도 겹치면 카페가 빠지고 저녁이 남는다', () => {
    const plan = { days: [{ day: 1, stops: [{ category: 'food', name: '찻집', start_time: '20:20', stay_min: 60, _blockMealRole: 'cafe' }, { category: 'food', name: '저녁집', start_time: '20:59', stay_min: 60, _blockMealRole: 'dinner' }] }] };
    settleUnroutedRescuedMeals(plan);
    expect(plan.days[0].stops.map((s) => s.name)).toEqual(['저녁집']);
    expect('_blockMealRole' in plan.days[0].stops[0]).toBe(false);
  });
});

describe('8. 임진각 평화곤돌라', () => {
  it.each([['2027-01-18', 'closed'], ['2027-01-20', 'closed'], ['2027-01-21', null], ['2027-03-01', 'closed'], ['2027-06-07', 'closed'], ['2027-06-14', null], ['2027-05-03', null]])('%s → %s', (date, expected) => {
    for (const name of ['임진각 평화곤돌라', '평화곤돌라', '임진각_평화곤돌라']) expect(closedReason(name, date), name).toBe(expected);
  });
  it('긴 지시문의 쉬는 곳 목록에도 나온다', () => {
    const [monday, tuesday] = closedPlacesByDate('2027-01-20', 2, ['seoul']);
    expect(monday.closed).toContain('임진각 평화곤돌라');
    expect(tuesday.closed).not.toContain('임진각 평화곤돌라');
    expect(visitWindow('임진각 평화곤돌라', '2027-04-14')).toEqual({ open: 540, last: 1050 });
  });
});

describe('9. 긴 지시문 경로: 닫힌 곳을 저장하지 않는다', () => {
  const legacy = (over: Partial<Plan['days'][0]>[]): Plan => ({ days: over.map((d, i) => ({ day: i + 1, city: 'seoul', stops: [], ...d })) });
  const plain = (s: Stop) => { const rest = { ...s }; delete rest.source_block_id; return rest; };
  const run = (plan: Plan, ctx: object = {}, body: object = {}) => route(plan, { date: '2027-04-12', ...body }, { blockMode: false, ...ctx });

  it('없어진 곳은 지시문의 금지 목록에 있고, 모델이 넣어도 빠지며 까닭을 적는다', async () => {
    const message = buildUserMessage({ shaped: { startDate: '2027-04-13', durationDays: 1, area: 'seoul', regions: ['seoul'], language: 'en', styles: [], dietPrefs: [], dietaryRestrictions: [], recommendedZones: {}, hotelByCity: {}, bucketDishes: [], priceRange: 'Any' }, foodContext: '' } as never);
    expect(JSON.stringify(message)).toContain('HYBE Insight');
    const plan = await run(legacy([{ stops: [plain(sight('조계사', '10:00', 1)), plain(sight('용산 전시관', '13:00', 2, { display_name: 'HYBE Insight' })), plain(sight('남산공원', '15:00', 3))] }]), {}, { date: '2027-04-13' });
    expect(plan.days[0].stops.filter((s) => s.category !== 'lodging').map((s) => s.name)).toEqual(['조계사', '남산공원']);
    expect(plan.days[0].stops.find((s) => s.name === '남산공원')!.tip).toContain('HYBE Insight is not open');
    expect(plan.quality_warnings!.map((w) => w.kind)).toContain('closed_stop_fixed');
    expect(plan.quality_warnings!.map((w) => w.kind)).not.toContain('stop_closed_on_date');
  });

  it('월요일 창덕궁은 여는 날의 가까운 곳과 자리를 바꾼다', async () => {
    const plan = await run(legacy([
      { stops: [plain(sight('조계사', '10:00', 1)), plain(sight('창덕궁', '14:00', 2))] },
      { stops: [plain(sight('인사동', '14:00', 3)), plain(food('밥집', '18:00', 3))] },
    ]));
    expect(names(plan.days[0])).toContain('인사동');
    expect(names(plan.days[1])).toContain('창덕궁');
    expect(plan.days.flatMap(names).filter((n) => n === '창덕궁')).toHaveLength(1);
    for (const d of plan.days) { const t = d.stops.map((s) => min(s.start_time)); expect(t).toEqual([...t].sort((a, b) => a - b)); }
  });

  it('바꿀 날이 없으면 뺀다. 한국어 이름 칸만 맞아도 알아본다', async () => {
    const plan = await run(legacy([{ stops: [plain(sight('Palace', '10:00', 1, { name_ko: '창덕궁' })), plain(sight('조계사', '13:00', 2))] }]));
    expect(names(plan.days[0])).not.toContain('Palace');
    expect(names(plan.days[0])).toContain('조계사');
  });

  it('쉬는 날의 시장이 식사 자리면 같은 도시의 식당으로 바꾼다 — 식이 조건은 그대로', async () => {
    const market = () => legacy([{ city: 'busan', stops: [plain(sight('해운대 해수욕장', '10:00', 1, { lat: 35.16, lng: 129.16 })), plain(food('자갈치시장', '12:30', 1, { lat: 35.0966, lng: 129.0306 }))] }]);
    const plan = await run(market(), {}, { date: '2027-04-06', area: 'busan', regions: ['busan'] }); // 첫째 화요일
    const lunch = plan.days[0].stops.find((s) => s.category === 'food')!;
    expect(lunch.name).not.toBe('자갈치시장');
    expect(lunch.start_time).toBe('12:30');
    const vegan = await run(market(), { dietPrefs: ['Vegan'] }, { date: '2027-04-06', area: 'busan', regions: ['busan'] });
    const veganLunch = vegan.days[0].stops.find((s) => s.category === 'food') as (Stop & { dietary_evidence?: unknown[] }) | undefined;
    if (veganLunch) expect(veganLunch.dietary_evidence!.length).toBeGreaterThan(0);
  });
});

describe('10. 공휴일 표가 끝난 뒤는 "여는 날"이 아니라 "모르는 날"', () => {
  it.each([
    ['유치환의 우체통', '2028-01-01', 'closed'],
    ['유치환의 우체통', '2028-05-05', 'closed'],
    ['유치환의 우체통', '2028-04-12', 'closed'],     // 국회의원 선거일(수요일)
    ['유치환의 우체통', '2028-01-05', null],
    ['유치환의 우체통', '2029-03-01', 'closed'],     // 2028년 뒤는 하나도 모른다
    ['국립중앙박물관', '2028-01-27', 'closed'],      // 설날로 보는 날
    ['국립중앙박물관', '2028-01-28', null],
    ['창덕궁', '2028-05-01', 'closed'],              // 공휴일인 월요일일 수 있지만 확정이 아니다 — 닫는 쪽으로
    ['창덕궁', '2028-05-03', 'closed'],              // 그날 열었다면 쉬는 날
    ['창덕궁', '2028-04-26', null],
  ])('%s %s → %s', (name, date, expected) => expect(closedReason(name, date)).toBe(expected));

  it('투어 예약 표는 늘리지 않았고, 표 밖의 여행은 운영자에게 알린다', async () => {
    const plan = await route({ days: [{ day: 1, city: 'busan', stops: [sight('해운대 해수욕장', '10:00', 1, { lat: 35.16, lng: 129.16 })] }, { day: 2, city: 'busan', stops: [sight('유치환의 우체통', '11:00', 1, { lat: 35.08, lng: 129.01 }), sight('감천문화마을', '14:00', 1, { lat: 35.097, lng: 129.01 })] }] },
      { date: '2027-12-31', area: 'busan', regions: ['busan'] });
    expect(names(plan.days[1])).not.toContain('유치환의 우체통');
    expect(plan.quality_warnings!.map((w) => w.kind)).toContain('holiday_unknown');
  });
});

describe('함께 고친 것', () => {
  it('두 곳을 이어 쓴 이름은 하나라도 닫으면 닫힌 것이다', () => {
    expect(closedReason('경복궁 + 창덕궁', '2027-04-12')).toBe('closed'); // 월요일: 경복궁은 열고 창덕궁은 쉰다
    expect(closedReason('경복궁 + 창덕궁', '2027-04-14')).toBeNull();
  });
  it('시각이 붙은 날짜로도 하루 날짜가 저장된다', () => {
    const plan = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: JJIM }] }, [course(JJIM)], { durationDays: 1, language: 'en', area: 'seoul', startDate: '2027-04-14T00:00:00Z', foodIndex: [], dietPrefs: [] }) as Plan;
    expect(plan.days[0].date).toBe('2027-04-14');
  });
  const expand = (ids: string[], extra: Block[] = [], foodIndex: object[] = []) => expandBlocksToItinerary(
    { day_selections: ids.map((block_id, i) => ({ day: i + 1, block_id })) }, [...new Set(ids)].map((id) => extra.find((b) => b.id === id) || course(id)),
    { durationDays: ids.length, language: 'en', area: 'seoul', startDate: '2027-04-14', tour_start_time: '09:00', foodIndex, dietPrefs: [] }) as Plan;
  const block = (id: string, stops: Stop[]): Block => ({ ...course(TEMPLE), id, stops });
  const at = (name: string, start_time_offset_min: number, extra: object = {}): Stop => ({ ...sight(name, '', 1), start_time_offset_min, ...extra });

  it('겹치지 않는 코스가 없으면 앞 날짜에 간 곳만 빼고 일정을 낸다', () => {
    const plan = expand(['P', 'Q'], [block('P', [at('봉은사', 60), at('남산공원', 180)]), block('Q', [at('남산공원', 60), at('인사동', 180), at('청계천', 270)])]);
    expect(plan.days.map(names)).toEqual([['봉은사', '남산공원'], ['인사동', '청계천']]);
  });
  it('코스가 볼 곳으로 가는 시장을 식당 자리에 또 고르지 않는다', () => {
    const market = { name: '망원시장', city: 'seoul', category: 'restaurant', rating: 5, address: '서울특별시 마포구', lat: 37.5636, lng: 126.9826 };
    const rows = [market, { ...market, name: '다른 식당', rating: 4 }];
    const plan = expand(['P', 'Q'], [block('P', [at('망원시장', 60), at('인사동', 180)]), block('Q', [at('봉은사', 60), at('', 210, { display_name: '', category: 'food', placeholder: 'verified_lunch' })])], rows);
    expect(names(plan.days[1])).toEqual(['봉은사', '다른 식당']);
  });
  it('도시를 옮긴 날 하나뿐인 끼니가 오후 3시에 놓이면 저녁때로 늦춘다', async () => {
    const day = (tourEndTime: string, after: Stop[] = []) => route({ days: [
      { day: 1, city: 'busan', date: '2027-01-12', stops: [sight('해운대 해수욕장', '10:00', 0, { lat: 35.1587, lng: 129.1604 })] },
      { day: 2, city: 'seoul', date: '2027-01-13', stops: [sight('봉은사', '13:00', 1, { stay_min: 90 }), food('고깃집', '15:00', 2), ...after] },
      { day: 3, city: 'seoul', date: '2027-01-14', stops: [sight('조계사', '10:00', 1)] },
    ] }, { regions: ['busan', 'seoul'], date: '2027-01-12', tourStartTime: '09:00', tourEndTime });
    const mealAt = (p: Plan) => p.days[1].stops.find((s) => s.name === '고깃집')!.start_time;
    expect(mealAt(await day('21:00'))).toBe('17:00');
    expect(min(mealAt(await day('18:00', [sight('인사동', '17:00', 3)])))).toBeLessThan(17 * 60); // 뒤에 갈 곳이 투어 종료를 넘기면 그대로
  });
  it('도시를 옮기는 날은 하나뿐인 끼니를 앞으로 당기지 않는다', () => {
    const daegu = course('DAEGU_DAY_PALGONGSAN_PACKED');
    const plan = expandBlocksToItineraryMultiCity({ day_selections: [{ day: 1, block_id: TEMPLE, city: 'seoul' }, { day: 2, block_id: daegu.id, city: 'daegu' }] },
      [{ city: 'seoul', blocks: [course(TEMPLE)] }, { city: 'daegu', blocks: [daegu] }],
      { durationDays: 2, language: 'en', startDate: '2027-04-28', tour_start_time: '11:00', foodIndex: [], dietPrefs: [] }) as Plan;
    const order = names(plan.days[1]);
    expect(order.indexOf('팔공산 산채정식')).toBeGreaterThan(order.indexOf('팔공산 케이블카'));
  });
});
