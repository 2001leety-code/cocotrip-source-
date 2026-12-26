/**
 * 쉬는 날 플래너 둘째 검토에서 나온 것 (2026-12-26) — 저녁이 사라지는 날, 손님에게 가던 거부, 얇아진 날의 알림, 넓었던 알레르기 거르기.
 * 앞 시험은 planner-closed-days-review-20261226.test.ts. 외부 호출 없음.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('../../api/_shared/llm/index.js', () => ({ createLlmModel: () => ({ modelId: 'test', generateContent: sdk.generateContent }), resolveLlmModel: () => 'test' }));
vi.mock('axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('offline'))), post: vi.fn(() => Promise.reject(new Error('offline'))) } }));
vi.mock('../../api/_transit_provider.js', () => ({ searchTransit: vi.fn(async () => null), getTransitProvider: () => 'odsay' }));
vi.mock('../../api/_ai_core/transitCache.js', () => ({ lookupTransitCache: vi.fn(async () => null), getTransitCacheStats: () => ({}) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => undefined) }));

import { findStitchViolation, RouteAgent, sightToDropForMeal, withLoneMealAsDinner } from '../../api/_ai_core/agents/RouteAgent.js';
import { coursesForGuest, matchFoodPlaceholder, restaurantsForGuest, tryRunBlockMode } from '../../api/_ai_core/blockMode.js';
import { warnClosedStops } from '../../api/_ai_core/closedStops.js';
import { dayCalendar, enforceOpenCourses, fitCourseToDay, openCoursesFor } from '../../api/_ai_core/courseCalendar.js';
import { runRouteEnrichment } from '../../api/_ai_core/postResponsePipeline.js';

type Stop = { name: string; category: string; start_time: string; stay_min: number; placeholder?: string; start_time_offset_min: number; tip?: string; [k: string]: unknown };
type Block = { id: string; city: string; stops: Stop[]; [k: string]: unknown };
type Plan = { days: Array<{ day: number; city: string; date?: string; stops: Stop[]; _routeMealRemoved?: boolean }>; quality_warnings?: Array<{ kind: string; message: string }> };
const load = (file: string): Block => JSON.parse(readFileSync(`src/data/zone_courses/${file}.json`, 'utf8'));
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const names = (stops: Stop[]) => stops.map((s) => s.name || s.placeholder);
const at = (stops: Stop[], key: string, dayStart: number) => dayStart + stops.find((s) => s.name === key || s.placeholder === key)!.start_time_offset_min;

let legs: Record<string, number> = {};
beforeEach(() => {
  legs = {};
  process.env.ROUTE_TSP_ENABLED = 'false';
  vi.spyOn(RouteAgent.prototype, '_getTransitData').mockImplementation(async (_from: unknown, to: unknown, _a: unknown, _b: unknown, index: number) =>
    ({ index, durationMin: 20, distanceKm: 2, drivingMin: null, publicTransit: { method: 'subway', duration: legs[(to as Stop).name] || 20, fare: 1500, steps: [] } }) as never);
});
afterEach(() => { vi.restoreAllMocks(); sdk.generateContent.mockReset(); delete process.env.ROUTE_TSP_ENABLED; });

const sight = (name: string, start_time: string, extra: object = {}): Stop => ({ name, display_name: name, category: 'culture', start_time, stay_min: 60, start_time_offset_min: 0, source_block_id: 'X', lat: 37.5636, lng: 126.9826, ...extra });
const food = (name: string, start_time: string, extra: object = {}): Stop => sight(name, start_time, { category: 'food', ...extra });
const adminDb = (blocks: Block[]) => { const q = { where: () => q, get: async () => ({ empty: false, forEach: (cb: (d: unknown) => void) => blocks.forEach((b) => cb({ id: b.id, data: () => b })) }) }; return { collection: () => q }; };
const run = (blocks: Block[], picks: string[], userInput: object) => {
  sdk.generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ day_selections: picks.map((block_id, i) => ({ day: i + 1, block_id })) }) } });
  return tryRunBlockMode({ adminDb: adminDb(blocks), regions: [blocks[0].city], area: blocks[0].city, apiKey: 'x', foodIndex: [],
    userInput: { durationDays: picks.length, dietPrefs: [], styles: [], language: 'en', startDate: '2027-04-13', ...userInput } }) as Promise<{ skipped: boolean; reason?: string; itinerary?: Plan }>;
};

describe('저녁 칸에는 진짜 식당', () => {
  const anchor = { placeholder: 'verified_dinner', lat: 37.56, lng: 126.98 };
  const cafe = { name: '유명 찻집', city: 'seoul', cuisine: 'Cafe', rating: 5, reviewCount: 9000, lat: 37.56, lng: 126.98 };
  const meal = { name: '동네 밥집', city: 'seoul', cuisine: 'Korean', rating: 4, reviewCount: 20, lat: 37.6, lng: 127.0 };
  const pick = (stop: object, rows: object[], diet: string[] = []) => (matchFoodPlaceholder(stop, rows, 'seoul', diet) as { name: string } | null)?.name;

  it('가까운 식당이 있으면 점수가 높은 카페보다 먼저 고르고, 카페 칸은 그대로 카페다', () => {
    expect(pick(anchor, [cafe, meal])).toBe('동네 밥집');
    expect(pick({ ...anchor, placeholder: 'verified_lunch' }, [cafe, meal])).toBe('동네 밥집');
    expect(pick({ ...anchor, placeholder: 'verified_cafe' }, [cafe, meal])).toBe('유명 찻집');
  });
  it('밥집이 없거나 식이에 맞는 곳이 카페뿐이면 카페로 채우지 않고 비워 둔다(손님에게는 자유 선택으로 간다)', () => {
    expect(pick(anchor, [cafe])).toBeUndefined();
    const vegan = { ...cafe, name: '비건 카페', tag: 'vegan', dietary_claim: 'vegan', verification_status: 'vegan_restaurant' };
    expect(pick(anchor, [vegan, meal], ['Vegan'])).toBeUndefined();
    expect(pick(anchor, [vegan, { ...vegan, name: '비건 밥집', cuisine: 'Vegan' }], ['Vegan'])).toBe('비건 밥집');
  });
});

describe('저녁이 잘리거나 오후에 끝나지 않는다', () => {
  it('투어가 18시에 끝나는 날은 저녁을 그 전에 놓는다', () => {
    const { stops } = load('chuncheon_soyangho_packed');
    const out = fitCourseToDay(stops, { date: '2027-05-19', dayStartMin: 660, tourEndMin: 1080, placeMeals: true, movesCity: true }) as Stop[];
    expect(at(out, '춘천 막국수 본점', 660)).toBeLessThan(1080);
    expect(at(out, '춘천 막국수 본점', 660)).toBeGreaterThanOrEqual(1020);
  });
  it('도착일에 오후 3~5시에 놓인 저녁 칸은 17시까지 늦춘다', () => {
    const { stops } = load('jeju_jungmun_packed');
    const out = fitCourseToDay(stops, { date: '2027-06-29', dayStartMin: 580, tourEndMin: 1260, placeMeals: false }) as Stop[];
    expect(at(stops, 'verified_dinner', 580)).toBeLessThan(1020);
    expect(at(out, 'verified_dinner', 580)).toBe(1020);
  });
  it('늦게 도착한 날 앞의 곳이 닫혀 빠지면 저녁을 당긴다', () => {
    const rest = [{ ...food('저녁', ''), start_time_offset_min: 105 }, { ...sight('거리', ''), start_time_offset_min: 180 }];
    const out = fitCourseToDay(rest, { date: '2028-01-29', dayStartMin: 1215, tourEndMin: 1320, placeMeals: false }) as Stop[];
    expect(out.map((s) => s.start_time_offset_min)).toEqual([0, 75]);
  });
  it('오후 늦게 밀린 점심 때문에 저녁이 투어 종료를 넘기면 그 점심을 뺀다', () => {
    const day = [sight('불국사', ''), food('점심', ''), food('저녁', '')];
    expect(findStitchViolation(day, { starts: [882, 980, 1081], meals: [] }, { dinnerBy: 1080 })).toEqual({ kind: 'late_lunch', index: 1 });
    expect(findStitchViolation(day, { starts: [700, 780, 1081], meals: [] }, { dinnerBy: 1080 })).toBeNull(); // 제때 먹은 점심은 그대로
  });
  it('하나뿐인 끼니를 저녁으로 늦출 때, 이미 투어 종료를 넘긴 곳은 따지지 않는다', () => {
    const day = [food('저녁', ''), sight('등대', ''), sight('해변', '')];
    const opts = { firstMin: 1013, legMins: [14, 20], buffer: 10, mealOrigins: [NaN, NaN, NaN], openMins: [], lastMins: [NaN, NaN, NaN] };
    expect(withLoneMealAsDinner(day, { starts: [1013, 1097, 1187], meals: [], merged: [] }, opts, 1080).starts[0]).toBe(1020);
    expect(withLoneMealAsDinner(day, { starts: [1013, 1075, 1187], meals: [], merged: [] }, opts, 1080).starts[0]).toBe(1013); // 볼 곳을 새로 잃으면 그대로
  });
  it('도시를 옮겨 온 출국일에는 볼 곳 하나를 빼서 점심을 지킨다(볼 곳이 하나는 남을 때만)', () => {
    const day = [sight('동성로', ''), sight('근대골목', ''), food('점심', '')];
    expect(sightToDropForMeal(day, [712, 790, 880], 900)).toBe(1);
    expect(sightToDropForMeal(day, [712, 790, 880], 1000)).toBe(-1); // 점심이 이미 맞는다
    expect(sightToDropForMeal(day.slice(1), [790, 880], 900)).toBe(-1); // 하나뿐인 볼 곳은 빼지 않는다
  });
  it('도착일 16시 뒤로 밀린 점심에 맞추려고 볼 곳을 모두 빼지 않는다', async () => {
    const plan: Plan = { days: [
      { day: 1, city: 'seoul', date: '2027-10-08', stops: [sight('조계사', '13:15'), sight('인사동', '15:25', { stay_min: 75 }), food('밥집', '16:50')] },
      { day: 2, city: 'seoul', date: '2027-10-09', stops: [sight('봉은사', '10:00')] },
    ] };
    legs = { '인사동': 70 };
    await runRouteEnrichment(plan, { apiKey: null, body: { area: 'seoul', regions: ['seoul'], date: '2027-10-08', arrival_time: '10:15', arrival_airport: 'ICN_T1', tourStartTime: '09:00', tourEndTime: '18:00', durationDays: 2 },
      arrival_airport: 'ICN_T1', language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: true, dietPrefs: [] });
    expect(names(plan.days[0].stops)).toEqual(expect.arrayContaining(['조계사', '밥집']));
    expect(min(plan.days[0].stops.find((s) => s.name === '밥집')!.start_time)).toBeGreaterThanOrEqual(1020);
  });
});

describe('손님에게 거부로 끝나던 것', () => {
  it('자리가 없어 뺀 카페는 필수 끼니 검사를 켜지 않는다', async () => {
    const plan: Plan = { days: [
      { day: 1, city: 'seoul', date: '2027-04-13', stops: [sight('조계사', '10:00')] },
      { day: 2, city: 'seoul', date: '2027-04-14', stops: [sight('인사동', '14:00', { stay_min: 120 }), food('찻집', '16:20', { _blockMealRole: 'cafe' }), food('저녁', '17:40')] },
      { day: 3, city: 'seoul', date: '2027-04-15', stops: [sight('봉은사', '10:00')] },
    ] };
    legs = { '저녁': 40 };
    await runRouteEnrichment(plan, { apiKey: null, body: { area: 'seoul', regions: ['seoul'], date: '2027-04-13', tourStartTime: '09:00', tourEndTime: '18:00', durationDays: 3 },
      language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: true, dietPrefs: [] });
    expect(names(plan.days[1].stops)).not.toContain('찻집');
    expect(names(plan.days[1].stops)).toContain('저녁');
    expect(plan.days[1]._routeMealRemoved).toBeUndefined();
  });

  const veg = (id: string, foodAt: number): Block => ({ id, city: 'seoul', dietary_options: ['Vegetarian'], stops: [
    { ...sight(`${id} 거리`, ''), start_time_offset_min: 0 }, { ...food(`${id} 밥집`, ''), start_time_offset_min: foodAt }, { ...sight(`${id} 공원`, ''), start_time_offset_min: foodAt + 70 }] });
  it('식이 손님의 출국일에 끼니가 비면 거부 대신 긴 지시문 경로로 넘긴다', async () => {
    const courses = ['A', 'B', 'C'].map((id) => veg(id, 400));
    const trip = { dietPrefs: ['Vegetarian'], departure_time: '15:00', departure_airport: 'ICN_T1', arrival_time: '08:00', arrival_airport: 'ICN_T1' };
    expect(await run(courses, ['A', 'B'], trip)).toMatchObject({ skipped: true, reason: 'BLOCK_MODE_DIETARY_UNSATISFIED' });
    expect((await run(courses, ['A', 'B'], { ...trip, dietPrefs: [] })).skipped).toBe(false); // 식이가 없는 손님은 종전대로
  });
  it('저녁 출국일의 11시 전 끼니는 식이 손님이면 뒤로 밀지 않는다', () => {
    const stops = [{ ...sight('경의선숲길', ''), stay_min: 40 }, { ...food('', ''), placeholder: 'verified_lunch', start_time_offset_min: 60 }, { ...food('', ''), placeholder: 'verified_dinner', start_time_offset_min: 300 }];
    const fit = (earlyMeal: boolean) => at(fitCourseToDay(stops, { date: '2027-11-19', dayStartMin: 540, tourEndMin: 1260, deadlineMin: 1080, placeMeals: true, earlyMeal }) as Stop[], 'verified_lunch', 540);
    expect(fit(true)).toBe(600);
    expect(fit(false)).toBeGreaterThanOrEqual(690);
  });
  it('겹치는 볼 곳을 다 빼면 하루가 비는 일정은 거부 대신 긴 지시문 경로로 넘긴다', async () => {
    const same = ['A', 'B', 'C'].map((id) => ({ ...veg('A', 180), id }));
    expect(await run(same, ['A', 'B', 'C'], {})).toMatchObject({ skipped: true, reason: 'BLOCK_MODE_REPEATED_SIGHT' });
  });
});

describe('볼 곳이 하나뿐인 날은 운영자에게 알린다', () => {
  const plan = (stay_min: number): Plan => ({ days: [1, 2, 3].map((day) => ({ day, city: 'seoul', stops: [sight(`곳${day}`, '10:00', { stay_min }), food('밥', '12:00')] })) });
  it('가운데 날만, 오래 머무는 곳은 빼고', () => {
    const thin = plan(60);
    warnClosedStops(thin, '2027-04-13');
    expect(thin.quality_warnings!.filter((w) => w.kind === 'thin_day').map((w) => w.message)).toEqual([expect.stringContaining('Day2 곳2')]);
    const hike = plan(240);
    warnClosedStops(hike, '2027-04-13');
    expect((hike.quality_warnings || []).map((w) => w.kind)).not.toContain('thin_day');
  });
});

describe('알레르기를 적은 손님의 코스', () => {
  const guestText = 'I have a severe peanut allergy';
  it('코스를 통째로 빼지 않고 이름이 정해진 음식만 식당 칸으로 바꾼다', () => {
    const [jeju] = coursesForGuest([load('jeju_full_action')], { guestText }) as Block[];
    expect(names(jeju.stops)).toEqual(['성산일출봉', '우도', 'verified_lunch', '한라산 영실', '오설록 티 뮤지엄']);
    expect(JSON.stringify(jeju.stops.filter((s) => s.category === 'food'))).not.toMatch(/땅콩|흑돼지/);
    const [anmok] = coursesForGuest([load('gangneung_anmokbeach_packed')], { guestText }) as Block[];
    expect(names(anmok.stops).filter((n) => /verified/.test(n!))).toEqual(['verified_lunch', 'verified_dinner']);
  });
  it('손님이 고르는 자유 식사 칸과, 조건을 적지 않은 손님의 코스는 그대로다', () => {
    const dmz = load('seoul_dmz_odusan_standard');
    expect((coursesForGuest([dmz], { guestText }) as Block[])[0]).toBe(dmz);
    const jeju = load('jeju_full_action');
    expect((coursesForGuest([jeju], { guestText: 'We love hiking' }) as Block[])[0]).toBe(jeju);
  });
  it('적은 재료가 주인공인 가게는 고르지 않는다', () => {
    const rows = [{ name: '고고횟집', cuisine: '한식>생선회' }, { name: '땅콩집', cuisine: 'Dessert' }, { name: '두부집', cuisine: 'Korean' }];
    const left = (text: string) => (restaurantsForGuest(rows, text) as Array<{ name: string }>).map((r) => r.name);
    expect(left('shellfish allergy please')).toEqual(['땅콩집', '두부집']);
    expect(left(guestText)).toEqual(['고고횟집', '두부집']);
    expect(left('We love shrimp')).toHaveLength(3);
  });
});

describe('그날 여는 코스가 달리기뿐일 때', () => {
  it('밥이 있는 코스도 후보에 남긴다', () => {
    const jog = { id: 'RUN', city: 'seoul', stops: [sight('공원 시작', ''), sight('공원 둘레', '')] };
    const palace = { id: 'PALACE', city: 'seoul', stops: [sight('창덕궁', ''), food('밥집', '')] };
    expect((openCoursesFor([jog, palace], '2027-04-12') as Block[]).map((b) => b.id)).toEqual(['RUN', 'PALACE']);
    expect(dayCalendar('2027-04-12', 1, [jog, palace])).not.toHaveProperty('not_allowed_block_ids');
    // AI 가 고른 코스를 코드가 바꿀 때도 한 끼 있는 코스를 밥 없는 코스로 바꾸지 않는다.
    const picked = [{ day: 1, block_id: 'PALACE' }];
    expect(enforceOpenCourses(picked, [[jog, palace]], { startDate: '2027-04-12', placeKeys: () => new Set() })).toEqual(picked);
    const open = { ...palace, id: 'OPEN', stops: [sight('조계사', ''), food('밥집', '')] };
    expect(dayCalendar('2027-04-12', 1, [jog, palace, open])).toMatchObject({ not_allowed_block_ids: ['PALACE'] });
  });
});
