// 식이 손님용 하루 코스(서울·부산·제주) — 실제 식당 목록과 실제 배정 함수로 확인한다.
//   막는 사고: ① 표시만 할랄/비건이고 배정할 식당이 없어 일정 전체가 버려짐
//             ② 카페 한 칸 때문에 코스가 버려짐 ③ 30km 떨어진 식당 배정 ④ 안내 글이 못 먹는 음식을 권함
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
// @ts-expect-error JS module
import { foodRowOpenAt } from '../../api/_shared/food-row-hours.js';
import { keepCheckedFoodText, normalizeRevisits } from '../../api/_ai_core/revisitPolicy.js';
import { stopForDiets } from '../../api/_shared/diet-dishes.js';
import { replaceViolatingFoodStops } from '../../api/_ai_core/dietaryStopReplacer.js';
import { runDuplicateStopGate } from '../../api/_ai_core/finalItineraryGate.js';
import { applyBlockSwap, applyStopSwap, cityOfDay } from '../../api/ai-planner-modify.js';
import { assertDietGuestFed, assertSightsOpen, expandBlocksToItinerary, expandBlocksToItineraryMultiCity, matchFoodPlaceholder } from '../../api/_ai_core/blockMode.js';
// @ts-expect-error JS module
import { isDietaryTrusted } from '../../api/_shared/dietary-trust.js';

const ROOT = resolve(__dirname, '../../');
const DIR = join(ROOT, 'src/data/zone_courses');
const foodIndex = JSON.parse(readFileSync(join(ROOT, 'api/_food_index.json'), 'utf-8'));
type Stop = { name: string; category: string; placeholder?: string; lat?: number; lng?: number; tips_i18n?: Record<string, string>; dietary_evidence?: unknown };
type Course = { id: string; city: string; block_type: string; dietary_options?: string[]; stops: Stop[] };
const courses: (Course & { file: string })[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((file) => ({ file, ...JSON.parse(readFileSync(join(DIR, file), 'utf-8')) }))
  .filter((c) => c.block_type === 'city_day' && ['seoul', 'busan', 'jeju'].includes(c.city));

// 전용 차량으로 움직이는 거리. 부산·제주는 근거 있는 비건 식당이 몇 곳뿐이라 넉넉히 둔다(예전엔 30km 넘게 배정).
const LIMIT_KM: Record<string, number> = { seoul: 8, busan: 16, jeju: 25 };
const km = (a: Stop, b: Stop) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat! - a.lat!) * r) / 2) ** 2
    + Math.cos(a.lat! * r) * Math.cos(b.lat! * r) * Math.sin(((b.lng! - a.lng!) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
// 날짜: startDate 는 그날을 포함한다(startDate inclusive) — 2박3일이면 startDate 부터 3일.
// 2027-03-04 = 목요일. 제주 비건 식당 두 곳이 함께 여는 날은 목·금뿐이다.
const expand = (c: Course, diet: string, startDate = '2027-03-04') => expandBlocksToItinerary(
  { day_selections: [{ day: 1, block_id: c.id }] }, [c],
  { durationDays: 1, language: 'en', area: c.city, dietPrefs: [diet], foodIndex, startDate },
).days[0].stops as Stop[];

const CASES = (['halal', 'vegan', 'vegetarian'] as const).flatMap((diet) => courses
  .filter((c) => (c.dietary_options || []).includes(diet)
    // 채식 표시만 있는 옛 서울 동네 코스는 이번 범위(할랄·비건) 밖
    && (diet !== 'vegetarian' || (c.dietary_options || []).includes('vegan')))
  .map((c) => [diet, c.file, c] as const));

describe('할랄·비건 하루 코스', () => {
  it.each(['seoul', 'busan', 'jeju'])('%s: 할랄 3개, 비건 3개 이상 (3개 미만이면 묶음 일정을 아예 못 쓴다)', (city) => {
    for (const diet of ['halal', 'vegan']) {
      const n = courses.filter((c) => c.city === city && (c.dietary_options || []).includes(diet)).length;
      expect(n, `${city} ${diet}`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(CASES)('%s %s: 끼니마다 근거 있는 식당이 가까이 배정된다', (_diet, _file, course) => {
    const stops = expand(course, _diet);
    const meals = stops.filter((s) => s.category === 'food');
    expect(meals.length).toBeGreaterThan(0);
    const sights = stops.filter((s) => s.category !== 'food' && s.lat);
    for (const m of meals) {
      const row = foodIndex.find((r: { name: string; city: string }) => r.name === m.name && r.city === course.city);
      expect(row, m.name).toBeTruthy();
      expect(isDietaryTrusted(row), m.name).toBe(true);
      expect(m.dietary_evidence, m.name).toBeTruthy();
      const near = Math.min(...sights.map((s) => km(s, m)));
      expect(near, `${m.name} ${near.toFixed(1)}km`).toBeLessThan(LIMIT_KM[course.city]);
    }
    expect(new Set(meals.map((m) => m.name)).size).toBe(meals.length);
  });

  it('쉬는 날과 식사 시간을 지킨다: 제주 비건은 수요일에 저녁 집이 쉬어 멈추고, 할랄은 쉬는 집 대신 여는 집이 들어간다', () => {
    const by = (f: string) => courses.find((c) => c.file === f)!;
    const food = (stops: Stop[]) => stops.filter((s) => s.category === 'food').map((s) => s.name);
    expect(food(expand(by('jeju_westcoast_greenday_standard.json'), 'vegan'))).toEqual(['비건테이블바람', 'AND유CAFE']);
    expect(() => expand(by('jeju_westcoast_greenday_standard.json'), 'vegan', '2027-03-03')).toThrow(/dietary/i);
    expect(food(expand(by('jeju_oldtown_coast_standard.json'), 'halal'))).toContain('아살람 레스토랑');
    expect(food(expand(by('jeju_oldtown_coast_standard.json'), 'halal', '2027-03-03'))).not.toContain('아살람 레스토랑');
  });

  // 저장 직전 검사에 걸리면 손님은 일정을 못 받는다 → 코스마다 하루·이틀째·사흘째에 놓아 그 검사까지 통과시킨다.
  it.each(['seoul', 'busan', 'jeju'])('%s 할랄 3일: 서로 다른 코스 세 개를 어떤 순서로 놓아도 저장 직전 검사를 통과한다', (city) => {
    const pool = courses.filter((c) => c.city === city && (c.dietary_options || []).includes('halal'));
    let ran = 0;
    for (const a of pool) for (const b of pool) for (const c of pool) {
      if (new Set([a, b, c]).size < 3) continue;
      const userInput = { durationDays: 3, language: 'en', area: city, regions: [city], dietPrefs: ['halal'], foodIndex, startDate: '2027-03-04' };
      const out = expandBlocksToItinerary({ day_selections: [a, b, c].map((x, i) => ({ day: i + 1, block_id: x.id })) }, pool, userInput);
      expect(() => assertDietGuestFed(out, userInput, foodIndex), [a.file, b.file, c.file].join(' ')).not.toThrow();
      ran += 1;
    }
    expect(ran).toBeGreaterThanOrEqual(6);
  });

  it('코스보다 긴 여행과 문 연 식당이 한 곳뿐인 날은 중복 오류 대신 예전 플래너로 넘어간다', () => {
    const run = (ids: string[], city: string, diet: string, startDate: string) => {
      const pool = courses.filter((c) => c.city === city && (c.dietary_options || []).includes(diet));
      const userInput = { durationDays: ids.length, language: 'en', area: city, regions: [city], dietPrefs: [diet], foodIndex, startDate };
      const out = expandBlocksToItinerary({ day_selections: ids.map((id, i) => ({ day: i + 1, block_id: id })) }, pool, userInput);
      return () => assertDietGuestFed(out, userInput, foodIndex);
    };
    const seoul = courses.filter((c) => c.city === 'seoul' && (c.dietary_options || []).includes('halal')).map((c) => c.id);
    expect(run([...seoul, seoul[0]], 'seoul', 'halal', '2027-03-04')).toThrowError(expect.objectContaining({ code: 'BLOCK_MODE_DIETARY_UNSATISFIED' }));
    // 토요일 제주 비건: 점심 집이 쉬어 저녁 집이 두 번 들어간다.
    expect(run(['JEJU_DAY_WESTCOAST_GREENDAY_STANDARD'], 'jeju', 'vegan', '2027-03-06')).toThrowError(expect.objectContaining({ code: 'BLOCK_MODE_DIETARY_UNSATISFIED' }));
  });

  it('재방문: 다 쓴 도시에서 다른 날 다시 가는 것은, 그 시각에 쉬는 집이어도 중복으로 막지 않는다', () => {
    const food = (name: string, start_time: string) => ({ ...foodIndex.find((r: { name: string }) => r.name === name), category: 'food', name, start_time, stay_min: 60, dietary_tags: ['vegan'] });
    const day = (n: number) => ({ day: n, city: 'jeju', date: `2027-03-0${3 + n}`, stops: [food('비건테이블바람', '12:30'), food('AND유CAFE', '18:30')] });
    const itinerary = { days: [day(1), day(2)] };
    const ctx = { foodIndex, dietary: ['vegan'], language: 'en' };
    normalizeRevisits(itinerary, ctx, { mode: 'replace' });
    expect(runDuplicateStopGate(itinerary, ctx)).toMatchObject({ ok: true, duplicates: [] });
  });

  it('재방문: 같은 날 두 번이 되었는데 문 연 다른 집이 없으면, 막지 않고 다른 집으로 바꾼다', () => {
    const food = (name: string, start_time: string) => ({ ...foodIndex.find((r: { name: string }) => r.name === name), category: 'food', name, start_time, stay_min: 60, dietary_tags: ['vegan'] });
    const itinerary = { days: [
      { day: 1, city: 'jeju', date: '2027-03-01', stops: [food('AND유CAFE', '18:30')] },
      { day: 2, city: 'jeju', date: '2027-03-02', stops: [food('AND유CAFE', '12:30'), food('비건테이블바람', '18:30')] },
    ] };
    const ctx = { foodIndex, dietary: ['vegan'], language: 'en' };
    normalizeRevisits(itinerary, ctx, { mode: 'replace' });
    expect(new Set(itinerary.days[1].stops.map((s) => s.name)).size).toBe(2);
    expect(runDuplicateStopGate(itinerary, ctx)).toMatchObject({ ok: true, duplicates: [] });
  });

  it('저녁 출국일의 아침이 11시에 바짝 붙어 있으면 예전 플래너로 넘긴다: 길찾기가 늦추면 저장 직전에 거부된다', () => {
    const pool = courses.filter((c) => c.city === 'seoul' && (c.dietary_options || []).includes('halal')).slice(0, 2);
    const input = { durationDays: 2, language: 'en', area: 'seoul', regions: ['seoul'], dietPrefs: ['halal'], foodIndex, startDate: '2027-03-04', departure_time: '21:00', departureTime: '21:00', departure_airport: 'ICN_T1' };
    const plan = (breakfast: string) => {
      const out = expandBlocksToItinerary({ day_selections: pool.map((c, i) => ({ day: i + 1, block_id: c.id })) }, pool, input);
      const used = new Set(out.days.flatMap((d: { stops: Stop[] }) => d.stops.map((s) => s.name)));
      const row = foodIndex.find((r: { name: string; tag?: string; city?: string }) => r.tag === 'halal' && r.city === 'seoul' && isDietaryTrusted(r) && !used.has(r.name));
      out.days[1].stops.unshift({ ...row, category: 'food', start_time: breakfast, stay_min: 30, dietary_tags: ['halal'] });
      return () => assertDietGuestFed(out, input, foodIndex);
    };
    expect(plan('08:30')).not.toThrow();
    expect(plan('10:45')).toThrowError(expect.objectContaining({ code: 'BLOCK_MODE_DIETARY_UNSATISFIED' }));
  });

  it('끼니가 빠진 묶음 일정은 오류가 아니라 예전 플래너로 넘어간다. 식이가 없는 손님은 보지 않는다', () => {
    const c = courses.find((x) => x.file === 'seoul_museum_history_standard.json')!;
    const early = { ...c, stops: c.stops.map((s) => (s.placeholder === 'verified_dinner' ? { ...s, start_time_offset_min: 375 } : s)) };
    const input = { durationDays: 3, language: 'en', area: 'seoul', dietPrefs: ['halal'], foodIndex, startDate: '2027-03-04' };
    const three = { day_selections: [1, 2, 3].map((day) => ({ day, block_id: c.id })) };
    const out = expandBlocksToItinerary(three, [early], input);
    expect(() => assertDietGuestFed(out, input, foodIndex)).toThrowError(expect.objectContaining({ code: 'BLOCK_MODE_DIETARY_UNSATISFIED' }));
    expect(() => assertDietGuestFed(out, { ...input, dietPrefs: ['Seafood'] }, foodIndex)).not.toThrow();
    const src = readFileSync(join(ROOT, 'api/_ai_core/blockMode.js'), 'utf-8');
    expect(src.match(/assertDietGuestFed\(blockOut\.itinerary, userInput, foodIndex\);/g)).toHaveLength(2);
  });

  it('쉬는 날이나 들어갈 수 있는 시각이 지난 관광지가 남은 코스는 쓰지 않는다', () => {
    const go = (file: string, date: string, diet: string, extra = {}) => {
      const c = courses.find((x) => x.file === file)!;
      const out = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: c.id }] }, [c], { durationDays: 1, language: 'en', area: c.city, dietPrefs: [diet], foodIndex, startDate: date, ...extra });
      return out;
    };
    const closed = expect.objectContaining({ code: 'BLOCK_MODE_SIGHT_CLOSED' });
    const thursday = go('seoul_yongsan_standard.json', '2027-03-04', 'halal');
    expect(() => assertSightsOpen(thursday)).not.toThrow();
    expect(JSON.stringify(thursday)).not.toMatch(/_open_until|_closed_sights/); // 저장되는 일정에 남기지 않는다
    expect(() => assertSightsOpen(go('seoul_yongsan_standard.json', '2027-03-08', 'halal'))).toThrowError(closed); // 월요일
    const late = go('seoul_yongsan_standard.json', '2027-03-04', 'halal');
    late.days[0].stops.find((s: Stop) => s.name.includes('장교숙소')).start_time = '16:40';
    expect(() => assertSightsOpen(late)).toThrowError(closed); // 90분을 보기 전에 18:00 에 닫는다
    // 늦게 도착한 월요일: 쉬는 미술관 칸이 종료 시각 때문에 먼저 빠져도, 미술관 없는 "미술관 코스"로 남기지 않는다.
    const lateArrival = { durationDays: 1, arrival_time: '13:00', arrivalTime: '13:00', arrival_airport: 'ICN_T1' };
    expect(() => assertSightsOpen(go('seoul_yongsan_standard.json', '2027-03-08', 'halal', lateArrival))).toThrowError(closed);
    const src = readFileSync(join(ROOT, 'api/_ai_core/blockMode.js'), 'utf-8');
    expect(src.match(/assertSightsOpen\(blockOut\.itinerary\);/g)).toHaveLength(2);
    for (const x of courses.filter((y) => /halal|vegan/.test(String(y.dietary_options)))) for (const s of x.stops) {
      if (/월요일은 쉽니다|월요일 휴관/.test(s.tips_i18n?.ko || '')) expect(s, `${x.file} ${s.name}`).toMatchObject({ closed_weekdays: [1], open_until: '18:00' });
    }
  });

  describe('이미 만든 일정을 손님이 고칠 때', () => {
    const swap = async (city: string, date: string, diet: string, wanted = '', pool = courses.filter((c) => c.city === city && (c.dietary_options || []).includes(diet))) => {
      const itinerary = { days: [{ day: 1, date: '2027-01-01', stops: [] as Stop[] }, { day: 2, date, city, stops: [] as Stop[], source_block_id: '' }] };
      const result = await applyBlockSwap({ itinerary, classified: { raw_text: 'change day 2', target: { day_index: 2, stop_name: wanted } }, dietPrefs: [diet], language: 'en', city, area: city, foodIndex, fetchBlocks: async () => pool });
      return { result, day: itinerary.days[1] as { date: string; stops: Stop[]; source_block_id: string } };
    };

    it('쉬는 곳이 있는 코스는 건너뛰고 다음 코스를 넣는다. 저장할 일정에 확인용 값을 남기지 않는다', async () => {
      const yongsan = courses.find((c) => c.file === 'seoul_yongsan_standard.json')!;
      const other = courses.filter((c) => c.city === 'seoul' && (c.dietary_options || []).includes('halal') && c !== yongsan && !c.stops.some((s) => (s as { closed_weekdays?: number[] }).closed_weekdays));
      const { result, day } = await swap('seoul', '2027-03-08', 'halal', '', [yongsan, ...other]);
      expect(result.ok).toBe(true);
      expect(day.source_block_id).not.toBe(yongsan.id);
      expect(day.date).toBe('2027-03-08');
      expect(JSON.stringify(day)).not.toMatch(/_open_until|_closed_sights/);
      expect((await swap('seoul', '2027-03-04', 'halal', '', [yongsan])).day.source_block_id).toBe(yongsan.id); // 목요일은 넣는다
    });

    it('손님이 고른 코스가 그날 쉬면 다른 코스로 몰래 바꾸지 않고 말해 준다', async () => {
      const { result, day } = await swap('seoul', '2027-03-08', 'halal', courses.find((c) => c.file === 'seoul_yongsan_standard.json')!.id);
      expect(result).toMatchObject({ ok: false, code: 'CLOSED_THAT_DAY' });
      expect(day.stops).toEqual([]);
    });

    it('제주 비건: 저녁 집이 쉬는 수요일에는 쉬는 식당이 든 코스를 넣지 않는다', async () => {
      const { result, day } = await swap('jeju', '2027-03-03', 'vegan');
      expect(result).toMatchObject({ ok: false, code: 'DIETARY_UNSATISFIED' });
      expect(day.stops).toEqual([]);
    });

    it('여러 도시 여행은 그날의 도시에서 식당을 고른다', () => {
      expect(cityOfDay({ city: 'Jeju' }, ['seoul', 'jeju'], 'seoul')).toBe('jeju');
      expect(cityOfDay({ city: '濟州' }, ['seoul'], 'seoul')).toBe('seoul');
      expect(cityOfDay({ city: 'Gangneung' }, ['seoul', 'jeju'], 'seoul')).toBe('seoul');
      expect(cityOfDay(undefined, undefined, 'busan')).toBe('busan');
      const itinerary = { days: [{ day: 1, date: '2027-03-04', city: 'Jeju', stops: [{ order: 1, name: '옛집', category: 'food', start_time: '12:30' }] }] };
      const r = applyStopSwap({ itinerary, classified: { raw_text: 'swap', target: { day_index: 1, stop_order: 1 } }, dietPrefs: ['halal'], foodIndex, area: cityOfDay(itinerary.days[0], ['seoul', 'jeju'], 'seoul'), language: 'en' });
      expect(r.ok).toBe(true);
      expect(foodIndex.find((x: { name: string }) => x.name === itinerary.days[0].stops[0].name).city).toBe('jeju');
    });
  });

  it('점심과 저녁 사이에 쉬는 시간과 예약이 필요하다는 것을 지킨다 (AND유카페 15~17시)', () => {
    const row = foodIndex.find((r: { name: string }) => r.name === 'AND유CAFE');
    const at = (minute: number) => foodRowOpenAt(row, { date: '2027-03-04', minute });
    expect([at(14 * 60 + 59), at(15 * 60), at(16 * 60 + 59), at(17 * 60), at(18 * 60 + 1)]).toEqual([true, false, false, true, false]);
    const stop = expand(courses.find((c) => c.file === 'jeju_westcoast_greenday_standard.json')!, 'vegan').find((s) => s.name === 'AND유CAFE') as Stop & { reservation_required: boolean; tip: string };
    expect(stop.reservation_required).toBe(true);
    expect(stop.tip).toContain('needs a reservation');
  });

  it('바꿔 넣은 집이 예약이 필요하거나 그 시각에 쉬면 손님에게 말하고, 묶음 일정은 쉬는 집이 남으면 쓰지 않는다', () => {
    const food = (name: string, start_time: string) => ({ ...foodIndex.find((r: { name: string }) => r.name === name), category: 'food', name, start_time, stay_min: 60, dietary_tags: ['vegan'] });
    const days = [{ day: 1, city: 'jeju', date: '2027-03-04', stops: [food('비건테이블바람', '12:00'), food('비건테이블바람', '18:30')] }];
    const itinerary = { days };
    normalizeRevisits(itinerary, { foodIndex, dietary: ['vegan'], language: 'en' }, { mode: 'replace' });
    normalizeRevisits(itinerary, { foodIndex, dietary: ['vegan'], language: 'en' }, { mode: 'markOnly' });
    const dinner = days[0].stops[1] as unknown as { name: string; tip: string; reservation_required: boolean };
    expect(dinner.name).not.toBe('비건테이블바람');
    if (dinner.name === 'AND유CAFE') expect(dinner.reservation_required).toBe(true);
    expect(dinner.tip.match(/not open at this time/g)).toHaveLength(1);
    const input = { durationDays: 1, language: 'en', area: 'jeju', regions: ['jeju'], dietPrefs: ['vegan'], foodIndex, startDate: '2027-03-04' };
    const revisit = { days: [days[0], { day: 2, city: 'jeju', date: '2027-03-07', stops: [food('비건테이블바람', '12:00'), food('AND유CAFE', '17:30')] }] };
    expect(() => assertDietGuestFed(revisit, { ...input, durationDays: 2 }, foodIndex)).toThrowError(expect.objectContaining({ code: 'BLOCK_MODE_DIETARY_UNSATISFIED' }));
  });

  it('식당 글을 등급 문구로 다시 쓰고 화면에 보일 때도, 예약이 필요하다는 말과 그 시각에 쉰다는 말은 남는다', () => {
    const row = foodIndex.find((r: { name: string }) => r.name === 'AND유CAFE');
    const stop = { ...row, category: 'food', start_time: '19:00', tip: 'Try the beef bibimbap', dietary_tags: ['vegan'] };
    const itinerary = { days: [{ day: 1, city: 'jeju', date: '2027-03-04', stops: [stop] }] };
    keepCheckedFoodText(itinerary, { foodIndex, dietary: ['vegan'], language: 'en' });
    for (const tip of [itinerary.days[0].stops[0].tip, stopForDiets(itinerary.days[0].stops[0], ['vegan'], 'en').tip]) {
      expect(tip).toContain('needs a reservation');
      expect(tip).toContain('not open at this time');
      expect(tip).not.toMatch(/beef/i);
    }
  });

  it('못 먹는 식당을 바꿀 때 그 시각에 여는 집이 있으면 그 집만 고른다', () => {
    const itinerary = { days: [{ day: 1, city: 'jeju', date: '2027-03-04', stops: [{ name: '흑돼지집', category: 'food', start_time: '17:30', lat: 33.4423, lng: 126.3287 }] }] };
    const r = replaceViolatingFoodStops(itinerary, [{ type: 'dietary_violation', stop: '흑돼지집', diet: 'vegan' }], foodIndex, ['vegan'], 'jeju', 'en');
    expect(r.replaced).toBe(1);
    expect(itinerary.days[0].stops[0].name).toBe('AND유CAFE'); // 가까운 비건테이블바람은 14시까지만 받는다
    expect(JSON.stringify(itinerary)).not.toContain('not open at this time');
  });

  it('할랄·비건·채식 손님이 받는 식당 칸에는 코스의 동네 음식 이름(돼지국밥, 갈비)이 나오지 않는다', () => {
    let seen = 0;
    for (const diet of ['halal', 'vegan', 'vegetarian']) for (const c of courses.filter((x) => (x.dietary_options || []).includes(diet))) for (const language of ['ko', 'en', 'ja', 'zh']) {
      let stops: (Stop & { tip: string })[];
      try {
        stops = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: c.id }] }, [c], { durationDays: 1, language, area: c.city, dietPrefs: [diet], foodIndex, startDate: '2027-03-04' }).days[0].stops;
      } catch { continue; } // 채울 식당이 없으면 이 코스를 쓰지 않는다
      for (const s of stops) {
        seen += 1;
        expect(s.tip.replace(/海豚/g, ''), `${c.file} ${diet} ${s.name}`).not.toMatch(/돼지|국밥|갈비|삼겹|한우|해산물|(^|\s)회(\s|$)|pork|gukbap|galbi|hanwoo|sashimi|seafood|豚|カルビ|刺身|海産|猪|排骨|海鲜|生鱼/i);
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('안내 글이 못 먹는 음식이나 술집을 권하지 않는다', () => {
    const BAD = /돼지|삼겹|족발|보쌈|순대|흑돼지|돼지국밥|술집|펍|소주|맥주|포차|\bpork\b|\bbars?\b|\bpubs?\b|\bbeer\b|soju|豚|居酒屋|ビール|焼酎|パブ|猪|啤酒|烧酒|酒吧/i;
    const SEAFOOD_MEAT = /회센터|해산물|갈비|불고기|\bseafood\b|\bbbq\b|sashimi|海鮮|刺身|焼肉|海鲜|生鱼片|烤肉/i;
    for (const c of courses) {
      const d = c.dietary_options || [];
      if (!d.includes('halal') && !d.includes('vegan')) continue;
      for (const s of c.stops) for (const raw of Object.values(s.tips_i18n || {})) {
        const t = raw.replace(/海豚/g, ''); // 돌고래
        expect(t, `${c.file} ${s.name || s.placeholder}`).not.toMatch(BAD);
        if (d.includes('vegan')) expect(t, `${c.file} ${s.name || s.placeholder}`).not.toMatch(SEAFOOD_MEAT);
      }
    }
  });
});

describe('확인된 카페가 없을 때', () => {
  const idx = [{ name: '할랄집', city: 'seoul', cuisine: 'Indian', tag: 'halal', dietary_tags: ['halal'], source: 'operator', verification_status: 'muslim_friendly', source_url: 'https://example.test', verified_by: 'op', lat: 37.53, lng: 126.99 },
    { name: '아무카페', city: 'seoul', cuisine: 'Cafe', rating: 5, reviewCount: 999, lat: 37.53, lng: 126.99 }];
  const course = (placeholder: string) => ({ id: 'X', city: 'seoul', zone: 'Z', theme: 'T', block_type: 'city_day', dietary_options: ['halal'], stops: [
    { order: 1, category: 'culture', name: 'A', lat: 37.53, lng: 126.99, stay_min: 60, start_time_offset_min: 0 },
    { order: 2, category: 'food', name: '', placeholder, stay_min: 60, start_time_offset_min: 60 },
    { order: 3, category: 'culture', name: 'B', lat: 37.53, lng: 126.99, stay_min: 60, start_time_offset_min: 120 },
  ] });
  const run = (p: string, food: unknown[]) => expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: 'X' }] }, [course(p)], { durationDays: 1, language: 'en', area: 'seoul', dietPrefs: ['halal'], foodIndex: food });
  const runMulti = (p: string, food: unknown[]) => expandBlocksToItineraryMultiCity({ day_selections: [{ day: 1, city: 'seoul', block_id: 'X' }] }, [{ city: 'seoul', blocks: [course(p)] }], { durationDays: 1, language: 'en', dietPrefs: ['halal'], foodIndex: food });

  it.each([['한 도시', run], ['여러 도시', runMulti]] as const)('%s: 카페 칸만 비우고 확인 안 된 카페는 넣지 않는다', (_n, go) => {
    const names = go('verified_cafe', idx).days[0].stops.map((s: Stop) => s.name);
    expect(names).toContain('A');
    expect(names).toContain('B');
    expect(JSON.stringify(names)).not.toMatch(/아무카페|추천/);
  });

  it.each([['한 도시', run], ['여러 도시', runMulti]] as const)('%s: 끼니를 못 채우면 지금처럼 멈춘다', (_n, go) => {
    expect(() => go('verified_lunch', [idx[1]])).toThrow(/dietary/i);
  });

  it('평점이 없는 식당끼리는 가까운 곳을 먼저 쓴다', () => {
    const far = { ...idx[0], name: '먼집', lat: 37.8, lng: 127.3 };
    const m = matchFoodPlaceholder({ placeholder: 'verified_lunch', lat: 37.53, lng: 126.99 }, [far, idx[0]], 'seoul', ['halal'], new Set());
    expect(m.name).toBe('할랄집');
  });
});
