/**
 * 플래너가 문 닫은 곳으로 보내지 않는다 (2026-12-25).
 * 왜: 월요일에 창덕궁, 09:00 에 10:30 여는 도서관, 없어진 박물관, 10:58 점심이 손님 플랜에 나갔다.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('../../api/_shared/llm/index.js', () => ({
  createLlmModel: () => ({ modelId: 'test', generateContent: sdk.generateContent }),
  resolveLlmModel: () => 'test',
}));

import {
  expandBlocksToItinerary, expandBlocksToItineraryMultiCity, fetchAvailableBlocks, selectBlocksMultiCity, selectBlocksWithGemini,
} from '../../api/_ai_core/blockMode.js';
import { warnClosedStops } from '../../api/_ai_core/closedStops.js';
import { enforceOpenCourses, fitCourseToDay, isCourseOpen, spreadIdleBeforeDinner, stopWindow, withoutClosedStops } from '../../api/_ai_core/courseCalendar.js';
import { findStitchViolation, stitchStartMins } from '../../api/_ai_core/agents/RouteAgent.js';
import { closedPlacesByDate, closedReason, PLANNER_PLACES, placeEntry, visitWindow } from '../../api/_shared/place-hours.js';
import { PLACE_FACTS } from '../../api/_shared/place-facts.js';

type Stop = { name: string; category: string; start_time: string; stay_min: number; placeholder?: string; start_time_offset_min?: number; tips_i18n?: { ko?: string }; entry_fee?: { notes?: string } };
type Block = { id: string; city: string; block_type?: string; dietary_options?: string[]; status?: string; stops: Stop[] };
const DIR = 'src/data/zone_courses';
const COURSES: Block[] = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')));
const course = (id: string) => COURSES.find((b) => b.id === id)!;
const cityDays = (city: string) => COURSES.filter((b) => b.city === city && (b.block_type || 'city_day') === 'city_day' && !/_RUN_/.test(b.id));
const seoul = cityDays('seoul');
const TEMPLE = 'SEOUL_DAY_TEMPLE_CULTURE_STANDARD'; // 창덕궁 + 서울공예박물관
const JONGNO = 'SEOUL_DAY_JONGNO_STANDARD';         // 경복궁
const MYEONGDONG = 'SEOUL_DAY_MYEONGDONG_STANDARD'; // N서울타워
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** 하루짜리 확인 — 도착일·출국일이 아닌 날로 만든다(3일 중 가운데). */
function oneDay(blockId: string, date: string | undefined, blocks: Block[] = seoul, extra: object = {}) {
  const start = date && new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10);
  const it = expandBlocksToItinerary({ day_selections: [{ day: 2, block_id: blockId, tweak_notes: 'why' }] }, blocks,
    { durationDays: 3, language: 'en', area: blocks[0].city, startDate: start, foodIndex: [], dietPrefs: [], ...extra });
  return it.days[0] as { source_block_id: string; tweak_notes: string; stops: Stop[] };
}
const names = (day: { stops: Stop[] }) => day.stops.map((s) => s.name);

describe('쉬는 날 규칙', () => {
  it.each([
    ['경복궁', '2027-04-13', 'closed'],  // 화요일
    ['경복궁', '2027-04-12', null],
    ['창덕궁', '2027-04-12', 'closed'],  // 월요일
    ['창덕궁', '2027-05-03', null],      // 대체공휴일인 월요일 = 연다
    ['창덕궁', '2027-05-04', 'closed'],  // 그 다음 첫 평일에 쉰다
    ['경복궁', '2027-02-09', null],      // 설 연휴 화요일
    ['경복궁', '2027-02-10', 'closed'],
    ['창덕궁', '2027-02-10', 'closed'],  // 월요일이 연휴 안 — 연휴가 끝난 첫 평일
    ['서울공예박물관', '2027-05-03', null],
    ['서울공예박물관', '2027-05-04', null], // 공휴일에 열어도 다음 날 쉬지 않는다
    ['제3땅굴', '2027-05-05', 'closed'], // 평일 공휴일
    ['제3땅굴', '2027-05-06', null],
    ['국립중앙박물관', '2027-04-12', null],
    ['국립중앙박물관', '2027-06-07', 'closed'], // 6월 첫 월요일
    ['국립중앙박물관', '2027-02-07', 'closed'], // 설날 당일
    ['국립중앙박물관', '2027-02-08', null],
    ['국립중앙박물관', '2027-09-15', 'closed'], // 추석 당일
    ['N서울타워', '2027-02-10', 'closed'],
    ['N서울타워 야경', '2027-04-10', null],
    ['반포대교 달빛 무지개분수', '2027-01-10', 'closed'],
    ['자갈치 시장', '2027-04-06', 'closed'], // 첫째 화요일
    ['자갈치시장', '2027-04-13', null],
    ['경복궁역 카페', '2027-04-13', null], // 이름이 비슷한 다른 곳
    ['덕수궁 돌담길', '2027-04-12', null],
    ['처음 보는 곳', '2027-04-12', null],
    ['통인시장', '2027-04-13', 'closed'],        // 화요일(도시락카페)
    ['통인시장', '2027-04-18', 'closed'],        // 셋째 일요일
    ['통인시장', '2027-04-11', null],
    ['지구샵 연남점', '2027-04-13', 'closed'],
    ['홈어스', '2027-04-11', 'closed'],          // 일요일
    ['유치환의 우체통', '2027-04-12', 'closed'],
    ['유치환의 우체통', '2027-05-05', 'closed'], // 공휴일에도 쉰다
    ['국립아시아문화전당', '2027-04-12', 'closed'],
    ['국립아시아문화전당', '2027-01-01', 'closed'],
    ['대전근현대사전시관', '2027-04-12', 'closed'],
    ['남산타워', '2027-02-10', 'closed'],         // 같은 곳을 부르는 다른 이름
    ['남산 N서울타워', '2027-02-10', 'closed'],
    ['창덕궁과 후원', '2027-04-12', 'closed'],
    ['창경궁 대온실', '2027-04-12', 'closed'],
    ['경복궁 야간개장', '2027-04-13', null],      // 따로 정한 날에 연다 — 낮 규칙으로 판단하지 않는다
    ['광화문 (경복궁)', '2027-04-13', null],      // 문은 늘 밖에서 볼 수 있다
  ])('%s %s → %s', (name, date, expected) => expect(closedReason(name, date)).toBe(expected));

  it('요일마다 다른 시각, 닫는 시각만 아는 곳은 30분 전까지', () => {
    expect(visitWindow('홈어스', '2027-04-17')).toEqual({ open: 13 * 60, last: 20 * 60 }); // 토요일
    expect(visitWindow('홈어스', '2027-04-14')).toEqual({ open: 11 * 60, last: 18 * 60 + 30 });
    expect(visitWindow('대오서점', '2027-04-14')!.open).toBe(12 * 60);
    expect(visitWindow('통인시장', '2027-04-14')).toEqual({ open: 11 * 60, last: 15 * 60 });
  });

  it('없어진 곳은 날짜가 없어도 걸러지고, 다시 여는 곳은 그날부터 갈 수 있다', () => {
    for (const name of ['HYBE Insight', '실로암 사우나', '드래곤힐 스파', '국립한글박물관']) expect(closedReason(name, null), name).toBe('gone');
    expect(closedReason('국립한글박물관', '2028-11-01')).toBeNull();
    expect(closedReason('창덕궁', undefined)).toBeNull();
  });

  it('사실은 한 곳에만 있고, 플래너만 가는 곳도 출처와 확인한 날이 있다', () => {
    const tourNames = Object.entries(PLACE_FACTS).flatMap(([k, f]) => [k, ...((f as { also?: string[] }).also || [])]);
    for (const [name, place] of Object.entries(PLANNER_PLACES)) {
      expect(tourNames, name).not.toContain(name);
      expect(place.source, name).not.toBe('');
      expect(place.checkedOn, name).toMatch(/^20\d\d-\d\d-\d\d$/);
    }
    const withRule = Object.values(PLACE_FACTS).filter((f) => 'rule' in f) as { checkedOn: string | null }[];
    expect(withRule.length).toBeGreaterThan(5);
    for (const f of withRule) expect(f.checkedOn).not.toBeNull();
  });
});

describe('코스 고르기는 날짜를 따른다', () => {
  it('월요일에 창덕궁 코스를 고르면 그날 여는 다른 서울 코스로 바뀐다(늘 같은 답)', () => {
    const day = oneDay(TEMPLE, '2027-04-12');
    expect(day.source_block_id).not.toBe(TEMPLE);
    expect(seoul.map((b) => b.id)).toContain(day.source_block_id);
    expect(day.tweak_notes).toBe('');
    for (const n of names(day)) expect(closedReason(n, '2027-04-12'), n).toBeNull();
    expect(oneDay(TEMPLE, '2027-04-12').source_block_id).toBe(day.source_block_id);
    expect(oneDay(TEMPLE, '2027-04-14').source_block_id).toBe(TEMPLE);
  });

  it('화요일 경복궁, 1~3월 N서울타워, 공휴일 월요일', () => {
    expect(names(oneDay(JONGNO, '2027-04-13'))).not.toContain('경복궁');
    expect(names(oneDay(JONGNO, '2027-04-14'))).toContain('경복궁');
    expect(oneDay(JONGNO, '2027-04-13').source_block_id).not.toMatch(/DMZ/); // 여권이 필요한 코스를 대신 넣지 않는다
    expect(names(oneDay(MYEONGDONG, '2027-02-17'))).not.toContain('N서울타워');
    expect(names(oneDay(MYEONGDONG, '2027-04-14'))).toContain('N서울타워');
    expect(names(oneDay(TEMPLE, '2027-05-03'))).toContain('창덕궁');
    expect(names(oneDay(TEMPLE, '2027-05-04'))).not.toContain('창덕궁');
  });

  it('여러 날을 바꿔도 같은 코스나 같은 곳이 두 번 나오지 않는다', () => {
    const picks = [MYEONGDONG, TEMPLE, 'SEOUL_DAY_MUSEUM_HISTORY_STANDARD', JONGNO];
    const it = expandBlocksToItinerary({ day_selections: picks.map((block_id, i) => ({ day: i + 1, block_id })) }, seoul,
      { durationDays: 4, language: 'en', area: 'seoul', startDate: '2027-01-10', foodIndex: [], dietPrefs: [] });
    const ids = it.days.map((d: { source_block_id: string }) => d.source_block_id);
    expect(new Set(ids).size).toBe(4);
    const sights = it.days.flatMap((d: { stops: Stop[] }) => d.stops.filter((s) => s.category !== 'food').map((s) => s.name));
    expect(new Set(sights).size).toBe(sights.length);
  });

  it('쓸 수 있는 코스가 하나도 없으면 쉬는 곳만 빼고, 빈 날은 만들지 않는다', () => {
    const only = [course(TEMPLE)];
    const day = oneDay(TEMPLE, '2027-04-12', only);
    expect(day.source_block_id).toBe(TEMPLE);
    expect(names(day)).toContain('조계사');
    expect(names(day)).not.toContain('창덕궁');
  });

  it('없어진 곳: 볼 곳이 남으면 그 stop 만 빼고, 너무 적게 남으면 코스를 쓰지 않는다. 날짜가 없으면 그 밖은 거르지 않는다', () => {
    const gone = (name: string) => ({ ...course(TEMPLE).stops[0], name });
    const rich = { ...course(TEMPLE), id: 'RICH', stops: [gone('국립한글박물관'), ...course(TEMPLE).stops] };
    const poor = { ...course('SEOUL_DAY_YONGSAN_STANDARD'), id: 'POOR', stops: course('SEOUL_DAY_YONGSAN_STANDARD').stops.map((s, i) => (i === 0 ? { ...s, name: 'HYBE Insight' } : s)) };
    const blocks = [rich, poor, course(JONGNO), course(MYEONGDONG)] as Block[];
    const richDay = oneDay('RICH', undefined, blocks);
    expect(richDay.source_block_id).toBe('RICH');
    expect(names(richDay)).not.toContain('국립한글박물관');
    expect(names(richDay)).toContain('창덕궁');
    expect(isCourseOpen(poor, null)).toBe(false);
    expect(oneDay('POOR', undefined, blocks).source_block_id).not.toBe('POOR');
  });

  it('도착일: 움직이기 시작하는 시각에 이미 입장이 끝난 곳이 든 코스는 쓰지 않는다', () => {
    // 4월 14:30 인천 도착 → 권역 17시 무렵. 경복궁 마지막 입장 17:00.
    const it = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: JONGNO }, { day: 2, block_id: MYEONGDONG }] }, seoul,
      { durationDays: 2, language: 'en', area: 'seoul', startDate: '2027-04-14', arrival_time: '14:30', arrival_airport: 'ICN', foodIndex: [], dietPrefs: [] });
    expect(names(it.days[0])).not.toContain('경복궁');
  });

  it('다도시: 부산 날은 부산 코스로만 바꾼다', () => {
    const busan = cityDays('busan');
    const it = expandBlocksToItineraryMultiCity({ day_selections: [
      { day: 1, city: 'seoul', block_id: MYEONGDONG }, { day: 2, city: 'busan', block_id: 'BUSAN_DAY_MUSEUM_CULTURE_STANDARD' }, { day: 3, city: 'busan', block_id: 'BUSAN_DAY_GAMCHEON_STANDARD' },
    ] }, [{ city: 'seoul', blocks: seoul, ok: true }, { city: 'busan', blocks: busan, ok: true }],
    { durationDays: 3, language: 'en', regions: ['seoul', 'busan'], startDate: '2027-04-11', foodIndex: [], dietPrefs: [] });
    expect(it.days[1].source_block_id).not.toBe('BUSAN_DAY_MUSEUM_CULTURE_STANDARD');
    expect(busan.map((b) => b.id)).toContain(it.days[1].source_block_id);
    expect(it.days[1].source_block_id).not.toBe(it.days[2].source_block_id);
    for (const n of names(it.days[1])) expect(closedReason(n, '2027-04-12'), n).toBeNull();
  });

  it('식이로 거른 후보 밖으로는 바꾸지 않는다', async () => {
    const query = { where: () => query, get: async () => ({ empty: false, forEach: (cb: (d: unknown) => void) => seoul.forEach((b) => cb({ id: b.id, data: () => b })) }) };
    const halal = await fetchAvailableBlocks({ collection: () => query }, 'seoul', { dietaryRequired: ['Halal'] }) as Block[];
    expect(halal.length).toBeGreaterThan(1);
    const swapped = enforceOpenCourses([{ day: 1, block_id: 'SEOUL_DAY_MUSEUM_ART_STANDARD' }], [halal], { startDate: '2027-04-12', placeKeys: () => new Set<string>() });
    expect(course(swapped[0].block_id).dietary_options!.map((d) => d.toLowerCase())).toContain('halal');
  });
});

describe('볼 곳이 없는 날과 되풀이된 코스', () => {
  afterEach(() => sdk.generateContent.mockReset());

  it('가운데 날에 쉬는 곳을 빼고 볼 곳이 하나도 없으면 긴 지시문 경로로 넘긴다', () => {
    const only = { ...course(TEMPLE), id: 'ONLY', stops: course(TEMPLE).stops.filter((s) => s.name === '창덕궁' || s.category === 'food') };
    expect(() => oneDay('ONLY', '2027-04-12', [only])).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
    expect(names(oneDay('ONLY', '2027-04-14', [only]))).toContain('창덕궁');
    const allClosed = { ...only, stops: only.stops.filter((s) => s.name === '창덕궁') }; // 밥도 없는 코스 — 닫힌 곳으로 보내지 않는다
    expect(() => oneDay('ONLY', '2027-04-12', [allClosed])).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
    // 낮 비행기로 떠나는 출국일은 밥만 있는 날이 정상이다.
    const last = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: JONGNO }, { day: 2, block_id: 'ONLY' }] }, [course(JONGNO), only],
      { durationDays: 2, language: 'en', area: 'seoul', startDate: '2027-04-11', departure_time: '15:00', departure_airport: 'ICN_T1', foodIndex: [], dietPrefs: [] });
    expect(last.days[1].stops.length).toBeGreaterThan(0);
  });

  it('AI 가 같은 코스를 두 번 고르면 그날 여는 코스로 바꾼다', async () => {
    // 후보 순서상 먼저 오는 쉬는 코스(월요일의 창덕궁)를 건너뛴다.
    const blocks = [course(MYEONGDONG), course(TEMPLE), course('SEOUL_DAY_GANGNAM_STANDARD')];
    sdk.generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ day_selections: [{ day: 1, block_id: MYEONGDONG }, { day: 2, block_id: MYEONGDONG }] }) } });
    const picked = await selectBlocksWithGemini(blocks, { durationDays: 2, startDate: '2027-04-11', area: 'seoul' }, { apiKey: 'x' });
    expect(picked.day_selections.map((d: { block_id: string }) => d.block_id)).toEqual([MYEONGDONG, 'SEOUL_DAY_GANGNAM_STANDARD']);
  });
});

describe('섬과 밤에 볼 곳', () => {
  const at = (day: { stops: Stop[] }, name: string) => min(day.stops.find((s) => s.name === name)!.start_time);
  const jeju = (id: string) => oneDay(id, '2027-01-20', [course(id)]);

  it('우도: 오전에 들어가고, 섬 안의 간식은 바로 뒤, 점심은 14:30 전', () => {
    const full = jeju('JEJU_DAY_FULL_ACTION');
    expect(at(full, '우도')).toBeLessThan(12 * 60);
    expect(names(full).indexOf('우도 땅콩 아이스크림')).toBe(names(full).indexOf('우도') + 1);
    const packed = jeju('JEJU_DAY_SEONGSAN_PACKED');
    expect(at(packed, '우도')).toBeLessThan(12 * 60);
    expect(min(packed.stops.find((s) => s.name.includes('verified_lunch'))!.start_time)).toBeLessThanOrEqual(14 * 60 + 30);
  });

  it('우도는 13시가 넘어 닿는 날(이동하는 날)에는 보내지 않는다 — 배 시간표를 확인하기 전까지의 안전 기준', () => {
    expect(stopWindow({ name: '우도' }, '2027-01-20')!.last).toBe(13 * 60);
    expect(stopWindow({ name: '우도' }, null)!.last).toBe(13 * 60);
    expect(stopWindow({ name: '우도 땅콩 아이스크림' }, '2027-01-20')).toBeNull();
  });

  it('늦게 시작해 우도를 못 가는 날에는 우도 안의 간식도 없다', () => {
    const stops = course('JEJU_DAY_FULL_ACTION').stops;
    const fit = (start: number) => fitCourseToDay(stops, { date: '2027-10-02', dayStartMin: start, tourEndMin: 21 * 60, placeMeals: true }).map((s: Stop) => s.name);
    expect(fit(9 * 60)).toEqual(expect.arrayContaining(['우도', '우도 땅콩 아이스크림']));
    for (const start of [11 * 60, 12 * 60, 14 * 60]) {
      expect(fit(start).filter((n: string) => n.startsWith('우도'))).toEqual([]);
      expect(fit(start).length).toBeGreaterThan(0);
    }
  });

  it('섬을 빼면 섬 안의 간식도 뺀다', () => {
    const block = course('JEJU_DAY_FULL_ACTION');
    const noUdo = { ...block, stops: [{ ...block.stops[0], name: '국립한글박물관' }, ...block.stops.filter((s) => s.name !== '우도')] };
    expect(withoutClosedStops(noUdo, null).stops.map((s: Stop) => s.name)).not.toContain('우도 땅콩 아이스크림');
    expect(withoutClosedStops(block, null)).toBe(block);
  });

  it('길찾기까지 마친 일정에서도 우도는 오전이고, 밤에 볼 곳은 18시 뒤다', () => {
    const script = `
      import { readFileSync, readdirSync } from 'node:fs';
      const say = console.log; console.log = console.info = console.warn = console.error = () => {};
      const { installMocks } = await import('./scripts/plan-local/_mocks.mjs'); installMocks();
      const { runOfflinePlan } = await import('./scripts/plan-local/_pipeline.mjs');
      const all = readdirSync('${DIR}').filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync('${DIR}/' + f, 'utf8')));
      const run = async (city, ids, startDate) => {
        const blocks = all.filter((b) => b.city === city && (b.block_type || 'city_day') === 'city_day');
        const { itinerary } = await runOfflinePlan({ blocks, selection: { day_selections: ids.map((block_id, i) => ({ day: i + 1, block_id })) },
          userInput: { startDate, durationDays: 3, language: 'en', regions: [city], area: city, dietPrefs: [], pax: 2, tour_start_time: '09:00', tour_end_time: '21:00' } });
        return itinerary.days[1].stops.map((s) => ({ name: s.name, start_time: s.start_time, category: s.category }));
      };
      say(JSON.stringify([
        await run('jeju', ['JEJU_DAY_HANLIM_STANDARD', 'JEJU_DAY_FULL_ACTION', 'JEJU_DAY_JUNGMUN_PACKED'], '2027-01-19'),
        await run('jeju', ['JEJU_DAY_HANLIM_STANDARD', 'JEJU_DAY_SEONGSAN_PACKED', 'JEJU_DAY_JUNGMUN_PACKED'], '2027-01-19'),
        await run('seoul', ['SEOUL_DAY_HONGDAE_STANDARD', 'SEOUL_DAY_NIGHT_EXPERIENCE_STANDARD', 'SEOUL_DAY_GANGNAM_STANDARD'], '2027-04-13'),
      ]));
      process.exit(0);`;
    const offline = Object.fromEntries(['GEMINI_API_KEY', 'NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET', 'NCP_CLIENT_ID', 'NCP_CLIENT_SECRET'].map((k) => [k, 'offline-harness']));
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', timeout: 50_000, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, ...offline, ROUTE_TRANSIT_CACHE_ENABLED: 'true', TELEGRAM_BOT_TOKEN: '', SENTRY_DSN: '', ODSAY_API_KEY: '', GOOGLE_PLACES_API_KEY: '' },
    });
    const [full, packed, night] = (JSON.parse(out.trim().split('\n').pop()!) as Stop[][]).map((stops) => ({ stops }));
    for (const day of [full, packed]) expect(at(day, '우도')).toBeLessThan(12 * 60);
    expect(at(full, '우도 땅콩 아이스크림')).toBeLessThan(15 * 60);
    const evening = night.stops.filter((s) => /야경|분수/.test(s.name));
    expect(evening.length).toBeGreaterThan(0);
    for (const s of evening) expect(min(s.start_time), s.name).toBeGreaterThanOrEqual(18 * 60);
    expect(night.stops.some((s) => s.category === 'food' && min(s.start_time) >= 17 * 60 && min(s.start_time) <= 19 * 60 + 30)).toBe(true);
  }, 60_000);

  it('밤에 보는 곳은 여는 시각을 몰라도 18시부터', () => {
    expect(stopWindow({ name: '제주 연동 야경' }, '2027-04-14')!.open).toBe(18 * 60);
    expect(stopWindow({ name: '홍대 버스킹 + 거리 아트' }, null)!.open).toBe(18 * 60);
    expect(stopWindow({ name: '조계사' }, '2027-04-14')).toBeNull();
  });

  it('저녁 앞에 빈 시간은 고르게 나누고, 저녁과 순서는 그대로 두며 마지막 입장을 넘기지 않는다', () => {
    const places = [['food', 60], ['culture', 60], ['culture', 60], ['food', 60]].map(([category, stay_min]) => ({ category, stay_min, source_block_id: 'X' }));
    const starts = [720, 800, 880, 1050];
    const ctx = { legMins: [10, 10, 10], buffer: 10, lastMins: [NaN, NaN, 900, NaN] };
    const out = spreadIdleBeforeDinner(places, starts, ctx);
    expect(out[3]).toBe(1050);
    expect(out[2]).toBeGreaterThan(880);
    expect(out[2]).toBeLessThanOrEqual(900);
    expect(out).toEqual([...out].sort((a, b) => a - b));
    expect(spreadIdleBeforeDinner(places, [720, 800, 880, 960 + 60], { ...ctx, lastMins: [] })).toHaveLength(4);
  });
});

describe('여는 시각과 밥때', () => {
  it('별마당 도서관은 10:30 전에 가지 않는다', () => {
    const day = oneDay('SEOUL_DAY_GANGNAM_STANDARD', '2027-04-14');
    expect(min(day.stops.find((s) => s.name === '별마당 도서관')!.start_time)).toBeGreaterThanOrEqual(10 * 60 + 30);
  });

  it('모든 일반 코스: 점심 11:30~13:30(섬 뒤는 14:30), 저녁 17:00~19:30, 여는 시각 안, 밤에 볼 곳은 18시부터, 시각은 앞으로만', () => {
    for (const b of COURSES.filter((c) => (c.block_type || 'city_day') === 'city_day')) {
      const date = '2027-04-15'; // 목요일
      if (!isCourseOpen(b, date)) continue;
      const day = oneDay(b.id, date, [b]);
      const at = (kind: string) => day.stops.filter((s) => s.name.includes(`verified_${kind}`)).map((s) => min(s.start_time));
      const lunchLast = b.stops.some((s) => s.stay_min >= 150) ? 870 : 810;
      for (const t of at('lunch')) { expect(t, b.id).toBeGreaterThanOrEqual(690); expect(t, b.id).toBeLessThanOrEqual(lunchLast); }
      for (const t of at('dinner')) { expect(t, b.id).toBeGreaterThanOrEqual(1020); expect(t, b.id).toBeLessThanOrEqual(1170); }
      for (const s of day.stops) {
        const w = stopWindow(s, date);
        if (w && s.category !== 'food') { expect(min(s.start_time), `${b.id} ${s.name}`).toBeGreaterThanOrEqual(w.open); expect(min(s.start_time), `${b.id} ${s.name}`).toBeLessThanOrEqual(w.last); }
      }
      const starts = day.stops.map((s) => min(s.start_time));
      expect(starts, b.id).toEqual([...starts].sort((x, y) => x - y));
      day.stops.slice(1).forEach((s, i) => expect(min(s.start_time), `${b.id} ${s.name}`).toBeGreaterThanOrEqual(starts[i] + day.stops[i].stay_min)); // 앞 곳을 다 보기 전에 시작하지 않는다
    }
  });

  it('출국일에는 끼니를 마감 밖으로 밀지 않는다', () => {
    const stops = course(JONGNO).stops; // 점심 칸 10:45
    const kept = fitCourseToDay(stops, { date: '2027-04-14', dayStartMin: 540, tourEndMin: 1260, deadlineMin: 12 * 60, placeMeals: true }) as Stop[];
    const lunch = kept.find((s) => s.placeholder === 'verified_lunch')!;
    expect(540 + lunch.start_time_offset_min! + lunch.stay_min).toBeLessThanOrEqual(12 * 60);
  });

  it('고칠 것이 없으면 코스를 그대로 돌려준다', () => {
    const stops = [{ name: '조계사', category: 'culture', stay_min: 60, start_time_offset_min: 0 }];
    expect(fitCourseToDay(stops, { date: null, dayStartMin: 540, tourEndMin: 1260, placeMeals: true })).toBe(stops);
  });

  it('길찾기가 시각을 다시 이어도 여는 시각 전으로 당기지 않고, 마지막 입장이 지나면 뺄 곳으로 알린다', () => {
    const places = [{ category: 'culture', stay_min: 30 }, { category: 'culture', stay_min: 60 }];
    const { starts, meals } = stitchStartMins(places, { firstMin: 540, legMins: [10], openMins: [NaN, 630] });
    expect(starts[1]).toBe(630);
    expect(findStitchViolation(places, { starts, meals }, { lastMins: [NaN, 620] })).toMatchObject({ kind: 'last_entry', index: 1 });
    expect(findStitchViolation(places, { starts, meals }, { lastMins: [NaN, 700] })).toBeNull();
  });
});

describe('AI 에게 날짜를 알려 준다', () => {
  afterEach(() => sdk.generateContent.mockReset());
  const respond = (day_selections: unknown[]) => sdk.generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ day_selections }) } });
  const sent = () => JSON.parse(sdk.generateContent.mock.calls[0][0].contents[0].parts[0].text);

  it('한 도시: 날마다 날짜·요일·못 쓰는 코스. 날짜가 없으면 달력을 넣지 않는다', async () => {
    respond([{ day: 1, block_id: JONGNO }, { day: 2, block_id: MYEONGDONG }]);
    await selectBlocksWithGemini(seoul, { durationDays: 2, startDate: '2027-04-12', area: 'seoul' }, { apiKey: 'x' });
    const { calendar } = sent();
    expect(calendar).toMatchObject([{ day: 1, date: '2027-04-12', weekday: 'Monday' }, { day: 2, date: '2027-04-13', weekday: 'Tuesday' }]);
    expect(calendar[0].not_allowed_block_ids).toContain(TEMPLE);
    expect(calendar[1].not_allowed_block_ids).toContain(JONGNO);
    sdk.generateContent.mockClear();
    await selectBlocksWithGemini(seoul, { durationDays: 2, area: 'seoul' }, { apiKey: 'x' });
    expect(sent().calendar).toBeUndefined();
  });

  it('다도시: 그날 쉬는 코스는 그날 목록에서 빠진다', async () => {
    respond([{ day: 1, block_id: MYEONGDONG }, { day: 2, block_id: 'BUSAN_DAY_GAMCHEON_STANDARD' }]);
    await selectBlocksMultiCity([{ city: 'seoul', blocks: seoul }, { city: 'busan', blocks: cityDays('busan') }], { durationDays: 2, startDate: '2027-04-11' }, { apiKey: 'x' }, ['seoul', 'busan']);
    const day2 = sent().day_schedule[1];
    expect(day2).toMatchObject({ date: '2027-04-12', weekday: 'Monday' });
    expect(day2.available_blocks.map((b: { id: string }) => b.id)).not.toContain('BUSAN_DAY_MUSEUM_CULTURE_STANDARD');
  });

  it('긴 지시문에 실을 날마다 쉬는 곳, 저장 전 운영자 경고', () => {
    const days = closedPlacesByDate('2027-04-12', 2, ['seoul']);
    expect(days[0].closed).toContain('창덕궁');
    expect(days[1].closed.filter((n: string) => closedReason(n, null) !== 'gone')).toEqual(['경복궁', '통인시장', '지구샵 연남점']);
    const plan = { days: [{ day: 1, date: '2027-04-12', stops: [{ name: '창덕궁', category: 'culture' }, { name: '조계사', category: 'culture' }] }] } as { days: unknown[]; quality_warnings?: { kind: string }[] };
    expect(warnClosedStops(plan, undefined)).toHaveLength(1);
    expect(plan.quality_warnings![0].kind).toBe('stop_closed_on_date');
  });
});

describe('코스 자료', () => {
  it('없어진 곳이 든 코스가 없다', () => {
    const files = [...COURSES, ...readdirSync(`${DIR}/templates`).map((f) => JSON.parse(readFileSync(`${DIR}/templates/${f}`, 'utf8')) as Block)];
    expect(files.flatMap((b) => b.stops.filter((s) => closedReason(s.name, null)).map((s) => `${b.id}: ${s.name}`))).toEqual([]);
  });

  it('안내 글에 쉬는 날이 적힌 곳은 규칙도 있다', () => {
    // 정해진 쉬는 날이 없다고 적은 곳: 가게마다 다른 골목, 그때그때 인스타그램에 알리는 책방.
    const perShop = ['망원동 빈티지·소품샵 골목', '헬로인디북스'];
    const missing = COURSES.flatMap((b) => b.stops.filter((s) => /휴무|휴관|휴궁/.test(`${s.tips_i18n?.ko || ''} ${s.entry_fee?.notes || ''}`)
      && !placeEntry(s.name) && !perShop.includes(s.name)).map((s) => `${b.id}: ${s.name}`));
    expect(missing).toEqual([]);
  });
});
