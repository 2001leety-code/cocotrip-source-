/**
 * 쉬는 날 플래너 셋째 검토에서 나온 열두 가지 (2026-12-26).
 * 앞 시험은 planner-closed-days-review-20261226.test.ts, planner-closed-days-second-review-20261226.test.ts. 외부 호출 없음.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const foods = vi.hoisted(() => ({ rows: [] as object[] }));
vi.mock('../../api/_ai_core/geminiPipeline.js', async (original) => ({ ...(await original<object>()), loadFoodIndex: async () => foods.rows }));
vi.mock('axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('offline'))), post: vi.fn(() => Promise.reject(new Error('offline'))) } }));
vi.mock('../../api/_transit_provider.js', () => ({ searchTransit: vi.fn(async () => null), getTransitProvider: () => 'odsay' }));
vi.mock('../../api/_ai_core/transitCache.js', () => ({ lookupTransitCache: vi.fn(async () => null), getTransitCacheStats: () => ({}) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => undefined) }));

import { dinnerSurvivesWithoutLunch, missesFlight, RouteAgent, withLoneMealAsDinner } from '../../api/_ai_core/agents/RouteAgent.js';
import { coursesForGuest, expandBlocksToItinerary, moveEarlierForFlight, restaurantsForGuest } from '../../api/_ai_core/blockMode.js';
import { fixClosedStops, warnClosedStops } from '../../api/_ai_core/closedStops.js';
import { enforceOpenCourses, tripDate, withoutNamedFood } from '../../api/_ai_core/courseCalendar.js';
import { runRouteEnrichment } from '../../api/_ai_core/postResponsePipeline.js';
import { runDuplicateStopGate } from '../../api/_ai_core/finalItineraryGate.js';
import { savedGuestFood } from '../../api/_shared/guest-food-care.js';
import { normalizeRevisits } from '../../api/_ai_core/revisitPolicy.js';
import { closedReason, koreanDate } from '../../api/_shared/place-hours.js';

type Stop = { name: string; category: string; start_time: string; stay_min: number; [k: string]: unknown };
type Plan = { days: Array<{ day: number; city: string; date?: string; stops: Stop[]; intercity_transit?: { recommended_depart: string; arrival_at: string } }>; quality_warnings?: Array<{ kind: string }> };
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const names = (stops: Stop[]) => stops.map((s) => s.name);
const sight = (name: string, start_time: string, extra: object = {}): Stop => ({ name, display_name: name, category: 'culture', start_time, stay_min: 60, source_block_id: 'X', lat: 37.5636, lng: 126.9826, ...extra });
const food = (name: string, start_time: string, extra: object = {}): Stop => sight(name, start_time, { category: 'food', ...extra });
const own = { source_block_id: undefined }; // 긴 지시문 경로에서 AI 가 직접 고른 곳

let legs: Record<string, number> = {};
beforeEach(() => {
  legs = {};
  foods.rows = [];
  process.env.ROUTE_TSP_ENABLED = 'false';
  vi.spyOn(RouteAgent.prototype, '_getTransitData').mockImplementation(async (_from: unknown, to: unknown, _a: unknown, _b: unknown, index: number) =>
    ({ index, durationMin: 20, distanceKm: 2, drivingMin: null, publicTransit: { method: 'subway', duration: legs[(to as Stop).name] || 20, fare: 1500, steps: [] } }) as never);
});
afterEach(() => { vi.restoreAllMocks(); delete process.env.ROUTE_TSP_ENABLED; });

async function route(plan: Plan, body: Record<string, unknown>, ctx: Record<string, unknown> = {}) {
  await runRouteEnrichment(plan, { apiKey: null, body: { area: 'seoul', regions: ['seoul'], tourStartTime: '09:00', tourEndTime: '21:00', ...body }, language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: true, dietPrefs: [], ...ctx });
  return plan;
}

describe('1~2. 손님이 적은 음식 조건은 식당을 고르는 모든 곳에서 지킨다', () => {
  const row = (name: string, cuisine: string, extra: object = {}) => ({ name, cuisine, city: 'busan', rating: 4.5, reviewCount: 100, lat: 35.0968, lng: 129.0306, ...extra });
  const rows = [row('자갈치 해산물', '한식>해물,생선요리'), row('계란집', 'Brunch'), row('돼지국밥집', '한식>국밥'), row('두부집', 'Korean')];
  const left = (text: string) => (restaurantsForGuest(rows, text) as Stop[]).map((r) => r.name);

  it.each([
    ['I have a seafood allergy', '자갈치 해산물'], ['해산물 알레르기가 있어요', '자갈치 해산물'], ["I don't eat seafood", '자갈치 해산물'], ['海鮮アレルギーです', '자갈치 해산물'], ['我对海鲜过敏', '자갈치 해산물'],
    ['egg allergy', '계란집'], ['계란 알레르기', '계란집'], ['no pork please', '돼지국밥집'], ['돼지고기 못 먹어요', '돼지국밥집'],
  ])('%s → %s을 고르지 않는다', (text, gone) => {
    expect(left(text)).not.toContain(gone);
    expect(left(text)).toContain('두부집');
  });
  it.each(['We love seafood and pork BBQ', 'No allergies. We love seafood', 'No spicy food. We love seafood', '해산물 좋아해요. 박물관은 빼주세요', '알레르기는 없어요. 돼지고기랑 회 좋아해요', '不吃辣，喜欢海鲜和烤肉', '没有过敏，喜欢吃海鲜', '豚肉が大好き', "We don't want to miss the fish market", "We can't wait to eat pork soup", '박물관 빼주시고 해산물 식당 넣어주세요', '가리는 거 없이 다 잘 먹어요. 특히 해산물', "We don't need halal food", 'Not vegetarian, we eat everything', '알레르기 없음'])('%s → 아무 가게도 빼지 않는다', (text) => {
    expect(left(text)).toHaveLength(4);
  });
  it.each([
    ["I can't have seafood", '자갈치 해산물'], ['My son cannot have shrimp or crab, he gets hives', '자갈치 해산물'], ['We do not like seafood', '자갈치 해산물'], ['회를 못 먹어요', '자갈치 해산물'], ['魚が苦手', '자갈치 해산물'], ['忌口海鲜', '자갈치 해산물'],
    ['No allergies except shrimp', '자갈치 해산물'], ['We love pork but my wife is allergic to fish', '자갈치 해산물'], ['새우, 게, 땅콩 알레르기가 있어요', '자갈치 해산물'], ['알레르기는 없지만 새우는 안 먹어요', '자갈치 해산물'],
    // 못 먹는다는 말투를 하나씩 알아듣지 못해도 지킨다 — 좋아한다고 말하지 않은 재료는 뺀다.
    ['Allergies:\n- shrimp\n- peanuts', '자갈치 해산물'], ['아이가 알레르기가 있어요. 새우랑 게요.', '자갈치 해산물'], ['过敏原：\n海鲜', '자갈치 해산물'], ['Any food except shellfish is fine', '자갈치 해산물'], ['海鮮以外は大丈夫です', '자갈치 해산물'], ['해산물 빼고 다 잘 먹어요', '자갈치 해산물'], ['seafood makes me sick', '자갈치 해산물'],
    ['We eat everything except pork', '돼지국밥집'], ['돼지고기는 안 됩니다', '돼지국밥집'], ['돼지고기는 피해주세요', '돼지국밥집'], ['除了猪肉什么都可以', '돼지국밥집'], ['pork is not allowed for us', '돼지국밥집'],
    ['egg-free please', '계란집'], ["I don't eat red meat", '돼지국밥집'], ['pescatarian', '돼지국밥집'],
  ])('%s → %s을 고르지 않는다', (text, gone) => { expect(left(text)).not.toContain(gone); expect(left(text)).toContain('두부집'); });
  it.each(['Muslim couple', 'Muslim family, need prayer room', '穆斯林', '무슬림이에요', "I don't eat meat"])('%s → 근거가 없는 가게는 고르지 않는다', (text) => { expect(left(text)).toEqual([]); });
  it('글로만 적은 할랄도 근거가 있는 가게만 남긴다', () => {
    const halal = row('할랄 식당', 'Halal', { tag: 'halal', dietary_claim: 'halal', verification_status: 'halal_certified' });
    expect((restaurantsForGuest([...rows, halal], 'Halal only, no pork') as Stop[]).map((r) => r.name)).toEqual(['할랄 식당']);
  });

  it('쉬는 식당을 바꿀 때 알레르기와 빼 달라고 한 곳을 지킨다', async () => {
    foods.rows = [row('새우 전문점', '한식>해물,생선요리'), row('지난번 그 집', 'Korean', { lat: 35.097 }), row('밥집', 'Korean', { lat: 35.12 })];
    const plan: Plan = { days: [{ day: 1, city: 'busan', stops: [sight('감천문화마을', '10:00', { lat: 35.0975, lng: 129.0106 }), food('자갈치시장', '12:00', { ...own, lat: 35.0966, lng: 129.0305 })] }] };
    await route(plan, { area: 'busan', regions: ['busan'], date: '2027-04-06', special_request: '새우 알레르기가 있어요' }, { blockMode: false, avoidStopNames: ['지난번 그 집'] });
    expect(names(plan.days[0].stops)).toContain('밥집');
    expect(names(plan.days[0].stops)).not.toContain('새우 전문점');
  });
  it('저장된 플랜을 고칠 때도 손님이 적은 글과 빼 달라고 한 곳을 읽는다', () => {
    const saved = { input: { specialRequest: '새우 알레르기', planner_intent_v1: { specialRequest: '새우 알레르기', revision: { note: 'no pork', avoidStopNames: ['자갈치시장'] } } } };
    expect(savedGuestFood(saved)).toEqual({ guestText: '새우 알레르기\nno pork', avoidStopNames: ['자갈치시장'] });
    expect(savedGuestFood({})).toEqual({ guestText: '', avoidStopNames: [] });
  });
  it('겹치는 식당을 바꿀 때도 고를 수 있는 목록에서만 고른다', () => {
    const vegan = (name: string, lat: number) => ({ name, city: 'seoul', cuisine: 'Vegan', tag: 'vegan', dietary_claim: 'vegan', verification_status: 'vegan_restaurant', rating: 4, lat, lng: 126.98 });
    const index = [vegan('첫 집', 37.56), vegan('땅콩 비건', 37.561), vegan('먼 비건', 37.6)];
    const plan = { days: [1, 2].map((day) => ({ day, city: 'seoul', stops: [food('첫 집', '12:00', own)] })) };
    normalizeRevisits(plan, { foodIndex: index, dietary: ['Vegan'], guestText: 'peanut allergy' }, { mode: 'replace' });
    expect(plan.days[1].stops[0].name).toBe('먼 비건');
  });
});

describe('적은 조건 때문에 고를 식당이 모자라도 일정은 나간다', () => {
  it('이미 간 식당뿐이면 같은 이름을 또 넣지 않고 자유 선택으로 두고, 자유 선택은 중복으로 세지 않는다', () => {
    const halal = { name: '하나뿐인 할랄', city: 'seoul', cuisine: 'Halal', tag: 'halal', dietary_claim: 'halal', verification_status: 'halal_certified', rating: 4, reviewCount: 10, lat: 37.56, lng: 126.98 };
    const block = (id: string) => ({ id, city: 'seoul', stops: [{ ...sight(`${id} 거리`, ''), start_time_offset_min: 0 }, { category: 'food', placeholder: 'verified_lunch', stay_min: 60, start_time_offset_min: 180 }, { category: 'food', placeholder: 'verified_dinner', stay_min: 60, start_time_offset_min: 540 }] });
    const plan = expandBlocksToItinerary({ day_selections: ['A', 'B', 'C'].map((block_id, i) => ({ day: i + 1, block_id })) }, ['A', 'B', 'C'].map(block),
      { startDate: '2027-04-13', language: 'en', foodIndex: [halal], dietPrefs: [], area: 'seoul', special_request: 'Halal only' }) as Plan;
    expect(plan.days.flatMap((d) => names(d.stops)).filter((n) => n === '하나뿐인 할랄')).toHaveLength(1);
    expect(plan.days[1].stops.find((s) => s.category === 'food')!.display_name).toBe('Lunch: pick a place you like'); // 손님에게 "[추천 verified_lunch …]" 를 보이지 않는다
    expect(runDuplicateStopGate(plan)).toMatchObject({ ok: true });
    expect(runDuplicateStopGate({ days: [1, 2].map((day) => ({ day, city: 'seoul', stops: [food('같은 집', '12:00')] })) }).ok).toBe(false);
  });
  it('식이 칸과 글로 적은 알레르기를 함께 지키면서 다 쓴 식당은 다른 날 다시 간다', () => {
    const vegan = (name: string) => ({ name, city: 'jeju', cuisine: 'Vegan', tag: 'vegan', dietary_claim: 'vegan', verification_status: 'vegan_restaurant', rating: 4, lat: 33.5, lng: 126.5 });
    const ctx = { foodIndex: [vegan('비건 밥집'), vegan('땅콩 비건')], dietary: ['Vegan'], guestText: 'peanut allergy' };
    const plan = { days: [1, 2].map((day) => ({ day, city: 'jeju', stops: [food('비건 밥집', '12:00', { ...own, verified: true })] })) };
    normalizeRevisits(plan, ctx, { mode: 'replace' });
    expect(plan.days[1].stops[0]).toMatchObject({ name: '비건 밥집', revisit: true });
    expect(runDuplicateStopGate(plan, ctx).ok).toBe(true);
  });
});

describe('3. 걷기 힘들다는 말', () => {
  const blocks = [{ id: 'HIKE', stops: [], unsuitable_for: ['mobility_limited'] }, { id: 'CITY', stops: [] }];
  const kept = (guestText: string) => (coursesForGuest(blocks, { guestText }) as Array<{ id: string }>).map((b) => b.id);
  it.each(['어머니가 오래 걷지 못하세요', '오래 걸을 수 없어요', '할머니가 잘 걷지 못합니다', '무릎이 안 좋으세요', '걷는 게 불편해요', "Mom can't walk long distances", 'My father walks slowly', 'She is not able to walk far', 'bad knees', '母は長く歩けません', '足が悪いです', '妈妈走路不方便', '腿脚不好', '腿不好', 'My knees are bad', 'She can only walk 10 minutes', '많이 걷는 건 힘들어요', 'Wheelchair user, but short walks are no problem', '무릎이 안 좋은데 짧은 거리는 괜찮아요', 'minimal walking please', '계단이 많은 곳은 힘들어요', '階段が苦手', '不想走太多路'])('%s', (text) => {
    expect(kept(text)).toEqual(['CITY']);
  });
  it.each(['걷기 좋아해요', '걷고 싶어요', 'We love walking', '散歩が好きです', '喜欢走路', 'We have no problem walking', 'We have no mobility issues', "We can't walk past a bakery", '걷기 힘들지 않아요', '不能长时间坐车'])('%s → 조건이 아니다', (text) => { expect(kept(text)).toEqual(['HIKE', 'CITY']); });
});

describe('4~5. 도시를 옮기는 날과 비행기', () => {
  const trip = (last: Stop[]): Plan => ({ days: [
    { day: 1, city: 'busan', date: '2027-01-12', stops: [sight('해운대 해수욕장', '10:00', { lat: 35.1587, lng: 129.1604 })] },
    { day: 2, city: 'seoul', date: '2027-01-13', stops: last },
  ] });
  const body = { regions: ['busan', 'seoul'], date: '2027-01-12' };
  it('첫 stop 이 도착 도시의 숙소여도 아침에 떠난다', async () => {
    const plan = await route(trip([sight('명동 호텔', '12:30', { category: 'lodging', stay_min: 30 }), sight('경복궁', '13:30')]), body);
    expect(min(plan.days[1].intercity_transit!.recommended_depart)).toBeLessThan(10 * 60);
  });
  it('가장 이른 열차로도 놓치는 비행기는 일정을 내보내지 않는다', async () => {
    const early = { ...body, departure_time: '09:00' };
    await expect(route(trip([sight('조계사', '07:00')]), early, { departure_airport: 'ICN_T1', departureTime: '09:00' })).rejects.toMatchObject({ code: 'ROUTE_DAY_INFEASIBLE' });
    expect(missesFlight(165, 270)).toBe(true);
    expect(missesFlight(165, 495)).toBe(false);
  });
  it('미리 만든 코스는 그런 비행기면 하루 먼저 옮긴다 — 고른 도시가 사라지지 않을 때만', () => {
    const icn = (departureTime: string) => ({ departureTime, departureAirport: 'ICN_T1' });
    expect(moveEarlierForFlight(['busan', 'busan', 'seoul'], icn('09:00'))).toEqual(['busan', 'seoul', 'seoul']);
    expect(moveEarlierForFlight(['busan', 'busan', 'seoul'], icn('20:00'))).toEqual(['busan', 'busan', 'seoul']);
    expect(moveEarlierForFlight(['seoul', 'busan', 'seoul'], icn('09:00'))).toEqual(['seoul', 'busan', 'seoul']);
    expect(moveEarlierForFlight(['seoul', 'seoul', 'busan'], icn('13:00'))).toEqual(['seoul', 'busan', 'busan']); // 앞 도시 → 그날 도시 → 공항을 다 셈한다
  });
});

describe('6. AI 가 직접 고른 곳도 길을 잰 뒤 마지막 입장을 다시 본다', () => {
  const day = (stops: Stop[], date = '2027-01-13') => route({ days: [{ day: 1, city: 'seoul', date: '2027-01-12', stops: [sight('조계사', '10:00', own)] }, { day: 2, city: 'seoul', date, stops }, { day: 3, city: 'seoul', date: '2027-01-14', stops: [sight('봉은사', '10:00', own)] }] },
    { date: '2027-01-12' }, { blockMode: false });
  it('겨울 경복궁에 16시가 넘어 닿으면 뺀다', async () => {
    legs = { '경복궁': 100 };
    const late = await day([sight('인사동', '10:00', own), food('점심', '13:00', own), sight('북촌', '14:00', own), sight('경복궁', '15:30', own), food('저녁', '18:30', own)]);
    expect(names(late.days[1].stops)).not.toContain('경복궁');
    expect(names(late.days[1].stops)).toEqual(expect.arrayContaining(['인사동', '북촌', '저녁']));
  });
  it('시각을 예약한 곳은 건드리지 않는다', async () => {
    legs = { '경복궁': 100 };
    const booked = await day([sight('북촌', '14:00', own), sight('경복궁', '15:30', { ...own, reservation_required: true })]);
    expect(names(booked.days[1].stops)).toContain('경복궁');
  });
  it('문 닫기 직전에 닿는 찜질방에 보내지 않는다', async () => {
    legs = { '숲속한방랜드': 100 };
    const spa = await day([sight('인사동', '10:00', own), food('저녁', '18:00', own), sight('숲속한방랜드', '19:30', { ...own, stay_min: 120 })]);
    expect(names(spa.days[1].stops)).not.toContain('숲속한방랜드');
  });
  it('그래도 남으면 운영자에게 알린다', () => {
    const plan: Plan = { days: [{ day: 1, city: 'seoul', stops: [sight('경복궁', '16:30', own)] }] };
    warnClosedStops(plan, '2027-01-13');
    expect(plan.quality_warnings!.map((w) => w.kind)).toContain('stop_after_last_entry');
  });
});

describe('7, 9, 10. 끼니를 고치다 다른 것을 잃지 않는다', () => {
  const opts = (n: number, extra: object = {}) => ({ firstMin: 930, legMins: Array(n).fill(25), buffer: 5, mealOrigins: Array(n).fill(NaN), openMins: [], lastMins: Array(n).fill(NaN), ...extra });
  it('7. 끼니를 늦춰 숙소 복귀가 자정을 넘으면 늦추지 않는다', () => {
    const places = [food('식사', ''), sight('야경', '', { stay_min: 90 }), sight('시장', '', { stay_min: 180 })];
    const before = { starts: [930, 1020, 1140], meals: [], merged: [] };
    expect(withLoneMealAsDinner(places, before, opts(3), 1290, 45)).toBe(before);
    expect(withLoneMealAsDinner(places, before, opts(3), 1290, 10).starts[0]).toBe(1020);
  });
  it('9. 점심을 빼도 저녁이 살지 않으면 점심을 둔다', async () => {
    const places = [sight('관광', '', { stay_min: 60 }), food('점심', ''), food('저녁', '')];
    expect(dinnerSurvivesWithoutLunch(places, 1, 85, opts(3), 1080)).toBe(false);
    expect(dinnerSurvivesWithoutLunch(places, 1, 25, { ...opts(3), mealOrigins: [NaN, NaN, 1040] }, 1080)).toBe(true);
    legs = { '점심': 20, '저녁': 85 };
    const plan = await route({ days: [{ day: 1, city: 'seoul', stops: [sight('조계사', '10:00')] }, { day: 2, city: 'seoul', stops: [sight('인사동', '15:30'), food('점심', '16:50'), food('저녁', '19:10')] }, { day: 3, city: 'seoul', stops: [sight('봉은사', '10:00')] }] },
      { date: '2027-04-13', tourStartTime: '15:30', tourEndTime: '18:00' });
    expect(names(plan.days[1].stops)).toContain('점심');
  });
  it('10. 저녁을 살릴 때 하나뿐인 볼 곳이 아니라 카페를 뺀다', async () => {
    const plan = await route({ days: [{ day: 1, city: 'seoul', stops: [sight('조계사', '10:00')] }, { day: 2, city: 'seoul', stops: [food('점심', '12:30'), food('찻집', '14:00', { stay_min: 40, _blockMealRole: 'cafe' }), sight('숲속한방랜드', '15:10', { stay_min: 150 }), food('저녁', '18:10')] }, { day: 3, city: 'seoul', stops: [sight('봉은사', '10:00')] }] },
      { date: '2027-04-13', tourEndTime: '18:00' });
    expect(names(plan.days[1].stops)).toEqual(expect.arrayContaining(['점심', '숲속한방랜드', '저녁']));
    expect(names(plan.days[1].stops)).not.toContain('찻집');
  });
});

describe('8. 카페는 저녁 한 끼가 아니다', () => {
  const block = (id: string, stops: object[]) => ({ id, city: 'seoul', stops });
  it('저녁 후보가 찻집뿐이면 가게 이름을 붙이지 않는다', () => {
    const cafe = { name: '유명 찻집', city: 'seoul', cuisine: 'Cafe', rating: 5, reviewCount: 900, lat: 37.5636, lng: 126.9826 };
    const plan = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: 'A' }] }, [block('A', [{ ...sight('조계사', ''), start_time_offset_min: 420 }, { category: 'food', placeholder: 'verified_dinner', stay_min: 60, start_time_offset_min: 540 }])],
      { startDate: '2027-04-13', language: 'en', foodIndex: [cafe], dietPrefs: [], area: 'seoul' }) as Plan;
    expect(JSON.stringify(plan.days[0].stops)).not.toContain('유명 찻집');
    expect(plan.days[0].stops.some((s) => s.category === 'food')).toBe(true);
  });
  it('대신 넣는 코스의 끼니 수에 카페를 세지 않는다', () => {
    const closed = block('CLOSED', [sight('창덕궁', ''), food('밥집', ''), food('저녁집', '')]);
    const cafes = block('CAFES', [sight('조계사', ''), food('밥집2', ''), { category: 'food', placeholder: 'verified_cafe' }]);
    const meals = block('MEALS', [sight('봉은사', ''), food('밥집3', ''), food('저녁집3', '')]);
    const [picked] = enforceOpenCourses([{ day: 1, block_id: 'CLOSED' }], [[closed, cafes, meals]], { startDate: '2027-04-12', placeKeys: () => new Set() });
    expect(picked.block_id).toBe('MEALS');
  });
  it('점심 칸이 있는 코스의 이름 있는 저녁은 이름만 지우고 저녁으로 남긴다', () => {
    const out = withoutNamedFood(block('B', [sight('조계사', ''), { category: 'food', placeholder: 'verified_lunch' }, sight('인사동', ''), food('횟집', '')])) as { stops: Array<{ placeholder?: string }> };
    expect(out.stops.map((s) => s.placeholder).filter(Boolean)).toEqual(['verified_lunch', 'verified_dinner']);
  });
});

describe('11~12. 날짜', () => {
  it('시간대가 붙은 시각은 한국 날짜로 읽는다', () => {
    expect(koreanDate('2027-04-11T15:00:00.000Z')).toBe('2027-04-12');
    expect(koreanDate('2027-04-12T00:00:00+09:00')).toBe('2027-04-12');
    expect(koreanDate('2027-04-12')).toBe('2027-04-12');
    expect(koreanDate('2027-04-12T09:00:00')).toBe('2027-04-12');
    expect(koreanDate('언젠가')).toBe('');
    expect(tripDate('2027-04-11T15:00:00.000Z', 2)).toBe('2027-04-13');
    const plan: Plan = { days: [{ day: 1, city: 'seoul', date: '2027-04-12', stops: [sight('창덕궁', '10:00', own), sight('조계사', '13:00', own)] }] };
    fixClosedStops(plan, { startDate: '2027-04-11T15:00:00.000Z' });
    expect(names(plan.days[0].stops)).toEqual(['조계사']);
  });
  it('공휴일 표가 끝난 해에도 날짜가 정해진 공휴일과 그 다음 날 휴무를 안다', () => {
    expect(closedReason('창덕궁', '2029-01-01')).toBeNull(); // 월요일이지만 공휴일이라 연다
    expect(closedReason('창덕궁', '2029-01-02')).toBe('closed');
    expect(closedReason('창덕궁', '2029-01-08')).toBe('closed');
    expect(closedReason('국립중앙박물관', '2029-05-16')).toBeNull(); // 명절 규칙이 있어도 늘 닫는 곳이 아니다
    expect(closedReason('국립중앙박물관', '2029-01-01')).toBe('closed');
  });
  it('이름이 한 칸에만 적힌 곳을 뺄 때도 이름을 알린다', () => {
    const plan = { days: [{ day: 1, city: 'seoul', stops: [{ name_ko: '창덕궁', category: 'culture', start_time: '10:00', stay_min: 60 }, sight('조계사', '13:00', own)] }] };
    fixClosedStops(plan, { startDate: '2027-04-12', language: 'ko' });
    expect((plan.days[0].stops[0] as Stop).tip).toContain('창덕궁');
  });
});
