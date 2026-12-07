/**
 * 2026-12-07 (진행표 web-04-10, 운영자 "기본 길과 같게") — legacy 여러 날 여행의 출국 컷을 길찾기 **전**에.
 *   예전: 컷이 길찾기 뒤(applyBackfillsAndTmoney)에만 있어서
 *     ① 마지막 날 밤 식당 + 좌표 있는 공항 구간(62분)이 자정을 넘겨 ROUTE_DAY_INFEASIBLE(422)
 *     ② 길찾기가 숙소 복귀 카드(last_to_lodging)를 만든 뒤 컷이 공항 stop 을 덧붙였다.
 *   지금: runRouteEnrichment 가 blockMode === false && 여러 날이면 맨 앞에서 같은 컷을 한다. 1일 여행·blockMode·플래그 없음은 그대로.
 * 실제 RouteAgent 오프라인 실행: axios·transit·ODsay·transitCache·텔레그램·LLM 전부 mock, 구간 20분(공항역 구간만 따로).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('offline'))), post: vi.fn(() => Promise.reject(new Error('offline'))) } }));
vi.mock('../../api/_transit_provider.js', () => ({ searchTransit: vi.fn(async () => null), getTransitProvider: () => 'odsay' }));
vi.mock('../../api/_odsay_helper.js', () => ({ formatTransitSummary: () => '', getSubwayStationInfo: vi.fn(async () => null), getSubwayTimetable: vi.fn(async () => null), searchTransitRoute: vi.fn(async () => null) }));
vi.mock('../../api/_ai_core/transitCache.js', () => ({ lookupTransitCache: vi.fn(async () => null), getTransitCacheStats: () => ({}) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/llm/index.js', () => ({ createLlmModel: () => { throw new Error('no LLM in tests'); }, resolveLlmModel: () => 'mock' }));

import { readFileSync } from 'node:fs';
import { AIRPORT_COORDS, AIRPORT_STATION_COORDS, isAirportHomeMetro } from '../../api/_ai_core/constants.js';
import { RouteAgent } from '../../api/_ai_core/agents/RouteAgent.js';
import { runRouteEnrichment } from '../../api/_ai_core/postResponsePipeline.js';
import { applyDepartureDayFlightCap } from '../../api/_ai_core/blockMode.js';

type Stop = Record<string, unknown> & { transit_from_prev?: Record<string, unknown> };
type Plan = { days: Array<{ day: number; city: string; stops: Stop[]; last_to_lodging?: unknown }> };
const P = { lat: 37.5636, lng: 126.9826 };
const station = { lat: AIRPORT_STATION_COORDS.ICN_T1!.lat, lng: AIRPORT_STATION_COORDS.ICN_T1!.lng };
const toMin = (v: unknown) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return m ? +m[1] * 60 + +m[2] : -1; };
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// 진짜 길찾기 함수(네트워크는 위 mock 으로 전부 실패 → 직선 ÷ 25km/h 폴백) — 걱정 2 재현용.
const realTransit = RouteAgent.prototype._getTransitData;
let transitSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.ROUTE_TSP_ENABLED = 'false';
  // 공항역까지 62분(인천 실측 근처), 나머지 20분.
  transitSpy = vi.spyOn(RouteAgent.prototype, '_getTransitData').mockImplementation(async (_p: unknown, c: unknown, _a: unknown, _b: unknown, index: number) =>
    ({ index, durationMin: (c as Stop)?.lat === station.lat ? 62 : 20, distanceKm: 2, publicTransit: null, drivingMin: null }) as never);
});
afterEach(() => { transitSpy.mockRestore(); delete process.env.ROUTE_TSP_ENABLED; });

const day1 = () => ({ day: 1, city: 'seoul', stops: [
  { category: 'lodging', name: 'Hotel', start_time: '09:00', ...P },
  { category: 'culture', name: 'Palace', start_time: '10:00', stay_min: 60, lat: 37.5796, lng: 126.977 },
  { category: 'food', name: 'Lunch', start_time: '12:00', stay_min: 60, lat: 37.57, lng: 126.98 },
] as Stop[] });

/** blockMode: false = legacy(이번 고침), true = blockMode, undefined = 플래그를 안 넘기는 예전 호출. */
async function run(days: Plan['days'], opts: { blockMode?: boolean; departureTime?: string }) {
  const itinerary: Plan = structuredClone({ days });
  const body: Record<string, unknown> = { area: 'seoul', regions: ['seoul'], language: 'en', recommendedZone: 'myeongdong' };
  if (opts.departureTime) body.departureTime = opts.departureTime;
  const ctx: Record<string, unknown> = { apiKey: null, body, language: 'en', hotel_address: '', arrival_airport: 'ICN_T1', departure_airport: 'ICN_T1', pax: 2, zone_id: null };
  if (opts.blockMode !== undefined) ctx.blockMode = opts.blockMode;
  if (opts.departureTime) ctx.departureTime = opts.departureTime;
  await runRouteEnrichment(itinerary as never, ctx as never);
  return itinerary;
}
const lastOf = (p: Plan) => p.days[p.days.length - 1].stops[p.days[p.days.length - 1].stops.length - 1];

// 입력 A: 마지막 날 밤 저녁 + 좌표 있는 한글 공항 stop + 23:55 출국.
const inputA = () => [day1(), { day: 2, city: 'seoul', stops: [
  { category: 'lodging', name: 'Hotel', start_time: '09:00', ...P },
  { category: 'food', name: 'Late Dinner', start_time: '21:30', stay_min: 90, lat: 37.534, lng: 126.994 },
  { category: 'airport', name: '인천국제공항 제1여객터미널', start_time: '23:20', stay_min: 0, lat: AIRPORT_COORDS.ICN_T1.lat, lng: AIRPORT_COORDS.ICN_T1.lng },
] as Stop[] }];
// 입력 B: 마지막 날 공항 stop 없음 + 18:00 출국.
const inputB = () => [day1(), { day: 2, city: 'seoul', stops: [
  { category: 'lodging', name: 'Hotel', start_time: '09:00', ...P },
  { category: 'culture', name: 'Palace', start_time: '10:00', stay_min: 60, lat: 37.5796, lng: 126.977 },
] as Stop[] }];

describe('legacy 여러 날 — 출국 컷을 길찾기 전에', () => {
  it('T1 밤 저녁 + 좌표 있는 공항 + 23:55 → 422 없이 저장, 저녁 빠짐, 마지막 = 공항(안내 점), 공항 ≤ 20:55', async () => {
    const plan = await run(inputA(), { blockMode: false, departureTime: '23:55' });
    const stops = plan.days[1].stops;
    expect(stops.some((s) => s.name === 'Late Dinner')).toBe(false);
    const last = lastOf(plan);
    expect(last.name).toBe('인천국제공항 제1여객터미널');
    expect({ lat: last.lat, lng: last.lng }).toEqual(station);
    expect(toMin(last.start_time)).toBeGreaterThanOrEqual(toMin(stops[0].start_time));
    expect(toMin(last.start_time)).toBeLessThanOrEqual(20 * 60 + 55);
    expect(plan.days[1].last_to_lodging).toBeUndefined();
  });

  it('T1 거꾸로 — 플래그를 안 넘기면(예전 순서) 같은 입력이 ROUTE_DAY_INFEASIBLE 로 막힌다', async () => {
    await expect(run(inputA(), { departureTime: '23:55' })).rejects.toThrow(/ROUTE_DAY_INFEASIBLE|자정|midnight/i);
  });

  it('T2 공항 stop 없음 + 18:00 → 길찾기 전에 공항 stop 이 붙어 복귀 카드 없음, 공항 앞 구간은 진짜 조회', async () => {
    const plan = await run(inputB(), { blockMode: false, departureTime: '18:00' });
    const last = lastOf(plan);
    expect(last._departure_airport_stop).toBe(true);
    expect(plan.days[1].last_to_lodging).toBeUndefined();
    expect(transitSpy.mock.calls.some(([prev, curr]) => (prev as Stop).name === 'Palace' && (curr as Stop)._departure_airport_stop === true)).toBe(true);
    expect(last.transit_from_prev?.distance_km).not.toBe(5);
    expect(plan.days[0].last_to_lodging).toBeTruthy(); // 첫날 복귀 카드는 그대로
  });

  it('T2 거꾸로 — 플래그를 안 넘기면 예전처럼 마지막 날 복귀 카드가 생기고 공항 stop 은 아직 없다', async () => {
    const plan = await run(inputB(), { departureTime: '18:00' });
    expect(plan.days[1].last_to_lodging).toBeTruthy();
    expect(plan.days[1].stops.some((s) => s._departure_airport_stop)).toBe(false);
  });

  it('T3 blockMode 는 길찾기 전 컷을 안 한다(expand 에서 이미 잘랐다) — 플래그 없음과 결과가 같다', async () => {
    const withFlag = await run(inputB(), { blockMode: true, departureTime: '18:00' });
    const without = await run(inputB(), { departureTime: '18:00' });
    expect(withFlag).toEqual(without);
  });

  it('T4 1일 여행은 길찾기 전 컷을 안 한다(RouteAgent 가 끼니 창·면제 근거를 정한다) — 플래그 없음과 결과가 같다', async () => {
    const oneDay = () => [{ day: 1, city: 'seoul', stops: [
      { category: 'lodging', name: 'Hotel', start_time: '09:00', ...P },
      { category: 'culture', name: 'Palace', start_time: '10:00', stay_min: 60, lat: 37.5796, lng: 126.977 },
      { category: 'food', name: 'Lunch', start_time: '15:30', stay_min: 60, lat: 37.57, lng: 126.98 },
    ] as Stop[] }];
    const settle = (p: Promise<Plan>) => p.then((v) => ({ v }), (e: Error) => ({ e: e.message }));
    const withFlag = await settle(run(oneDay(), { blockMode: false, departureTime: '19:00' }));
    const without = await settle(run(oneDay(), { departureTime: '19:00' }));
    expect(withFlag).toEqual(without);
    if ('v' in withFlag) expect(withFlag.v.days[0].stops.some((s) => s.name === 'Lunch')).toBe(true);
  });

  it('T5 출국 시각이 없으면 아무것도 안 바뀐다 — 플래그 없음과 결과가 같다', async () => {
    const withFlag = await run(inputB(), { blockMode: false });
    const without = await run(inputB(), {});
    expect(withFlag).toEqual(without);
  });

  it('T7 끼니 — 마지막 날 점심 12:00 + 저녁 18:00~19:30, 23:55 출국: 길찾기 뒤 컷까지 마친 남는 끼니가 예전과 같다(점심 남고 저녁 빠짐)', async () => {
    const meals = () => [day1(), { day: 2, city: 'seoul', stops: [
      { category: 'lodging', name: 'Hotel', start_time: '09:00', ...P },
      { category: 'food', name: 'Halal Lunch', start_time: '12:00', stay_min: 60, lat: 37.57, lng: 126.98 },
      { category: 'culture', name: 'Museum', start_time: '14:00', stay_min: 90, lat: 37.5796, lng: 126.977 },
      { category: 'food', name: 'Halal Dinner', start_time: '18:00', stay_min: 90, lat: 37.534, lng: 126.994 },
    ] as Stop[] }];
    const finish = (p: Plan) => { applyDepartureDayFlightCap(p.days[1].stops, '23:55', 'ICN_T1', 'en', 'seoul'); return p.days[1].stops.filter((s) => s.category === 'food').map((s) => s.name); };
    const now = finish(await run(meals(), { blockMode: false, departureTime: '23:55' }));
    const before = finish(await run(meals(), { departureTime: '23:55' }));
    expect(now).toEqual(before);
    expect(now).toEqual(['Halal Lunch']);
  });

  it('새벽 비행기(01:00) — 마감이 음수여도 길찾기가 막히지 않는다: 마지막 날 시각 있는 활동은 빠지고 공항 stop 은 안 붙는다(예전 컷과 같은 결과)', async () => {
    const plan = await run(inputB(), { blockMode: false, departureTime: '01:00' });
    expect(plan.days[1].stops.map((s) => s.category)).toEqual(['lodging']);
  });

  // 검토 12/7 걱정 2(재현됨): 마지막 날이 부산인데 인천 출국 — 길찾기 전에 공항 stop 을 붙이면 RouteAgent 가 늘 고정해
  //   부산→인천 구간을 계산하고, 길찾기 API 가 둘 다 실패하면 직선 ÷ 25km/h ≈ 844분 → 자정 넘김 422. 권역 밖은 예전 순서 그대로.
  it('T8 마지막 날이 출국 공항 권역 밖(부산 → 인천 20:00) + 길찾기 실패 → 422 없이 플래그 없음과 같은 결과', async () => {
    transitSpy.mockImplementation(function (this: unknown, ...args: unknown[]) { return (realTransit as (...a: unknown[]) => unknown).apply(this, args); } as never);
    const busanLast = () => [day1(), { day: 2, city: 'busan', stops: [
      { category: 'lodging', name: 'Busan Hotel', start_time: '09:00', lat: 35.1631, lng: 129.1635 },
      { category: 'culture', name: 'Haeundae Beach', start_time: '10:00', stay_min: 90, lat: 35.1587, lng: 129.1604 },
      { category: 'food', name: 'Busan Lunch', start_time: '12:00', stay_min: 60, lat: 35.155, lng: 129.06 },
    ] as Stop[] }];
    const withFlag = await run(busanLast(), { blockMode: false, departureTime: '20:00' });
    const without = await run(busanLast(), { departureTime: '20:00' });
    expect(withFlag).toEqual(without);
    expect(withFlag.days[1].stops.some((s) => s._departure_airport_stop)).toBe(false);
  });

  // 재검토 12/7: 마지막 날 도시가 비면 plan area(서울)로 짐작해 부산 하루를 인천 권역으로 보면 T8 의 422 가 다시 난다.
  it('T8b 마지막 날 도시가 비어 있음(실제 부산, area=seoul) + 길찾기 실패 → 길찾기 전 컷 안 함, 플래그 없음과 같은 결과', async () => {
    transitSpy.mockImplementation(function (this: unknown, ...args: unknown[]) { return (realTransit as (...a: unknown[]) => unknown).apply(this, args); } as never);
    const noCityLast = () => [day1(), { day: 2, city: '', stops: [
      { category: 'lodging', name: 'Busan Hotel', start_time: '09:00', lat: 35.1631, lng: 129.1635 },
      { category: 'culture', name: 'Haeundae Beach', start_time: '10:00', stay_min: 90, lat: 35.1587, lng: 129.1604 },
      { category: 'food', name: 'Busan Lunch', start_time: '12:00', stay_min: 60, lat: 35.155, lng: 129.06 },
    ] as Stop[] }];
    const withFlag = await run(noCityLast(), { blockMode: false, departureTime: '20:00' });
    const without = await run(noCityLast(), { departureTime: '20:00' });
    expect(withFlag).toEqual(without);
  });

  it('권역 판정 — 도시 중심 ↔ 공항 60km 안만 true, 모르는 도시·공항은 false', () => {
    expect(isAirportHomeMetro('seoul', 'ICN_T1')).toBe(true);
    expect(isAirportHomeMetro('seoul', 'ICN_T2')).toBe(true);
    expect(isAirportHomeMetro('seoul', 'GMP')).toBe(true);
    expect(isAirportHomeMetro('busan', 'PUS')).toBe(true);
    expect(isAirportHomeMetro('jeju', 'CJU')).toBe(true);
    expect(isAirportHomeMetro('busan', 'ICN_T1')).toBe(false);
    expect(isAirportHomeMetro('seoul', 'PUS')).toBe(false);
    expect(isAirportHomeMetro('atlantis', 'ICN_T1')).toBe(false);
    expect(isAirportHomeMetro('seoul', 'ALREADY')).toBe(false);
    expect(isAirportHomeMetro('', '')).toBe(false);
  });
});

describe('T6 배선 — 운영 호출 두 곳이 모두 blockMode 를 넘긴다', () => {
  it('동기 handlerCore: blockMode + 출발 시각(shaped) 을 runRouteEnrichment 에', () => {
    expect(read('api/_ai_core/handlerCore.js')).toMatch(/runRouteEnrichment\(itinerary, \{[^}]*blockMode: !!blockModeUsed, departureTime,[^}]*\}\)/);
  });
  it('일꾼 processPlanAfterAI: payload 의 plannerMode 로 판정(blockModeUsed 는 payload 에 없다)', () => {
    const worker = read('api/_inngest/functions/processPlanAfterAI.js');
    const call = worker.slice(worker.indexOf('await runRouteEnrichment(itinerary, {'), worker.indexOf("step.run('backfillsAndTmoney'"));
    expect(call).toMatch(/blockMode: ctx\.plannerMode === 'block_mode',/);
    expect(read('api/_ai_core/inngestDispatch.js')).toMatch(/plannerMode: blockModeUsed \? 'block_mode' : PLANNER_MODE/);
  });
  it('길찾기 전 컷은 RouteAgent 호출보다 앞, 길찾기 뒤 컷(안전망)도 남아 있다 — 두 자리가 같은 함수', () => {
    const post = read('api/_ai_core/postResponsePipeline.js');
    const fn = post.slice(post.indexOf('export async function runRouteEnrichment'), post.indexOf('export function applyBackfillsAndTmoney'));
    const pre = 'cutLastDayForDeparture(itinerary, ctx, { homeMetroOnly: true })';
    expect(fn.indexOf(pre)).toBeGreaterThan(-1);
    expect(fn.indexOf(pre)).toBeLessThan(fn.indexOf('enrichItineraryWithRoute('));
    const backfills = post.slice(post.indexOf('export function applyBackfillsAndTmoney'));
    expect(backfills).toMatch(/cutLastDayForDeparture\(itinerary, ctx\);/);
  });
});
