/**
 * 플래너가 문 닫은 곳으로 보내지 않는다 (2026-12-25).
 * 왜: 월요일에 창덕궁이, 없어진 박물관이 손님 플랜에 나갔다.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('../../api/_shared/llm/index.js', () => ({
  createLlmModel: () => ({ modelId: 'test', generateContent: sdk.generateContent }),
  resolveLlmModel: () => 'test',
}));

vi.mock('axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('offline'))), post: vi.fn(() => Promise.reject(new Error('offline'))) } }));

import {
  expandBlocksToItinerary, expandBlocksToItineraryMultiCity, fetchAvailableBlocks, selectBlocksMultiCity, selectBlocksWithGemini, tryRunBlockMode,
} from '../../api/_ai_core/blockMode.js';
import { fixClosedStops, warnClosedStops } from '../../api/_ai_core/closedStops.js';
import { dayCalendar, settleClosedCourses } from '../../api/_ai_core/courseCalendar.js';
import { applyBackfillsAndTmoney, runRouteEnrichment } from '../../api/_ai_core/postResponsePipeline.js';
import { runDuplicateStopGate } from '../../api/_ai_core/finalItineraryGate.js';
import { buildUserMessage } from '../../api/_ai_core/userMessageBuilder.js';
import { closedPlacesByDate, closedReason, closedWithin, PLANNER_PLACES, placeEntry } from '../../api/_shared/place-hours.js';
import { PLACE_FACTS } from '../../api/_shared/place-facts.js';

type Stop = { name: string; category: string; start_time: string; stay_min: number; placeholder?: string; start_time_offset_min?: number; tip?: string; tips_i18n?: { ko?: string }; entry_fee?: { notes?: string } };
type Block = { id: string; city: string; block_type?: string; dietary_options?: string[]; status?: string; stops: Stop[] };
const DIR = 'src/data/zone_courses';
const COURSES: Block[] = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')));
const course = (id: string) => COURSES.find((b) => b.id === id)!;
const cityDays = (city: string) => COURSES.filter((b) => b.city === city && (b.block_type || 'city_day') === 'city_day' && !/_RUN_/.test(b.id));
const seoul = cityDays('seoul');
const TEMPLE = 'SEOUL_DAY_TEMPLE_CULTURE_STANDARD'; // 창덕궁 + 서울공예박물관
const JONGNO = 'SEOUL_DAY_JONGNO_STANDARD';         // 경복궁
const MYEONGDONG = 'SEOUL_DAY_MYEONGDONG_STANDARD'; // N서울타워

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
    ['통인시장', '2027-04-13', 'partly'],        // 화요일(도시락카페만 쉰다)
    ['통인시장', '2027-04-18', 'partly'],        // 셋째 일요일
    ['국제시장·깡통시장', '2027-04-18', 'partly'], // 이어 쓴 이름은 일부만 닫으면 빼지 않는다
    ['경복궁 + 북촌한옥마을', '2027-04-13', 'partly'],
    ['통인시장 도시락카페', '2027-04-13', 'closed'],            // 시장 길과 달리 가게는 닫는다
    ['넥슨컴퓨터박물관', '2027-04-12', 'closed'],
    ['옥순봉 출렁다리', '2027-05-03', null],       // 대체공휴일인 월요일
    ['옥순봉 출렁다리', '2027-05-04', 'closed'],
    ['남부시장 청년몰', '2027-04-12', 'partly'],
    ['통영 케이블카', '2027-04-14', 'closed'],     // 둘째 수요일
    ['통영 케이블카', '2027-04-21', null],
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

  it('없어진 곳은 날짜가 없어도 걸러지고, 다시 여는 곳은 그날부터 갈 수 있다', () => {
    for (const name of ['HYBE Insight', '실로암 사우나', '드래곤힐 스파', '국립한글박물관']) expect(closedReason(name, null), name).toBe('gone');
    expect(closedReason('국립한글박물관', '2028-11-01')).toBeNull();
    expect(closedReason('창덕궁', undefined)).toBeNull();
  });

  it.each([
    ['경복궁 + 북촌한옥마을 산책', '2027-04-13', ['경복궁']], ['창덕궁 + DDP', '2027-04-12', ['창덕궁']], ['창덕궁, DDP', '2027-04-12', ['창덕궁']],
    ['창덕궁 / Changdeokgung Palace', '2027-04-12', ['창덕궁']], ['Changdeokgung Palace (창덕궁) 관람', '2027-04-12', ['창덕궁']], ['HYBE Insight + BTS 굿즈 쇼핑', '2027-04-12', ['HYBE Insight']],
    ['Gyeongbokgung Palace (경복궁) + Changdeokgung Palace (창덕궁)', '2027-04-12', ['창덕궁']], ['Gyeongbokgung Palace (경복궁) + Changdeokgung Palace (창덕궁)', '2027-04-13', ['경복궁']],
    ['N Seoul Tower Plaza (N서울타워)', '2027-02-10', []], // 전망대만 공사하고 아래 플라자는 연다
    ['도라전망대 + 임진각 평화공원', '2027-04-12', ['도라전망대']], // 규칙을 같이 쓰는 제3땅굴이라고 적지 않는다
    ['경복궁역 카페', '2027-04-13', []], ['북촌 카페 (창덕궁)', '2027-04-12', []], ['Bukchon cafe (창덕궁 옆)', '2027-04-12', []], ['창덕궁 + DDP', '2027-04-14', []],
  ])('이어 쓴 이름은 빼지 않고 쉬는 곳의 이름만 알린다: %s %s → %s', (name, date, expected) => {
    expect(closedWithin(name, date)).toEqual(expected);
    expect(closedReason(name, date)).toBe(expected.length ? 'partly' : null);
  });

  it('적힌 곳이 모두 아는 곳이고 모두 쉬면 뺀다. 길은 열린 시장은 이름을 대고 쉰다고 하지 않는다', () => {
    expect(closedReason('창덕궁 & 창경궁', '2027-04-12')).toBe('closed');
    expect(closedReason('창덕궁 & 창경궁', '2027-04-13')).toBeNull();
    expect(closedReason('통인시장 + 서촌 산책', '2027-04-13')).toBe('partly');
    expect(closedWithin('통인시장 + 서촌 산책', '2027-04-13')).toEqual([]);
  });

  // 공휴일 표가 끝난 뒤는 "여는 날"이 아니라 "모르는 날" — 어느 쪽으로든 닫으면 닫는다.
  it.each([
    ['유치환의 우체통', '2028-01-01', 'closed'],
    ['유치환의 우체통', '2028-05-05', 'closed'],
    ['유치환의 우체통', '2028-04-12', 'closed'],   // 국회의원 선거일(수요일)
    ['유치환의 우체통', '2028-01-05', null],
    ['유치환의 우체통', '2029-03-01', 'closed'],
    ['국립중앙박물관', '2028-01-27', 'closed'],
    ['국립중앙박물관', '2028-01-28', null],
    ['창덕궁', '2028-05-01', 'closed'],
    ['창덕궁', '2028-05-03', 'closed'],
    ['창덕궁', '2028-04-26', null],
    ['창덕궁', '2029-05-07', 'closed'],            // 어린이날(토)의 대체공휴일이면 열지만, 아니면 쉰다
    ['창덕궁', '2029-05-08', 'closed'],            // 대체공휴일이면 그 다음 날 쉰다
    ['창덕궁', '2029-05-09', null],
    ['임진각_평화곤돌라', '2027-06-07', 'closed'],
    ['평화곤돌라', '2027-06-14', null],
  ])('%s %s → %s (표 밖의 날)', (name, date, expected) => expect(closedReason(name, date)).toBe(expected));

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
  it('쉬는 곳을 빼도 볼 곳이 둘 넘게 남으면 고른 코스를 그대로 쓴다', () => {
    const rich = { ...course(TEMPLE), id: 'RICH', stops: [{ ...course(TEMPLE).stops[0], name: '북촌한옥마을' }, ...course(TEMPLE).stops] } as Block;
    const day = oneDay('RICH', '2027-04-12', [...seoul, rich]);
    expect(day.source_block_id).toBe('RICH');
    expect(names(day)).toEqual(expect.arrayContaining(['북촌한옥마을', '조계사']));
    expect(names(day)).not.toContain('창덕궁');
    const open = oneDay('RICH', '2027-04-14', [...seoul, rich]).stops;
    for (const s of day.stops) expect(s.start_time, s.name).toBe(open.find((o) => o.name === s.name)!.start_time); // 남은 곳의 시각은 건드리지 않는다
  });

  it('볼 곳이 거의 안 남으면 그날 여는 다른 서울 코스로 바뀐다(늘 같은 답)', () => {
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
    expect(oneDay('POOR', undefined, blocks).source_block_id).not.toBe('POOR');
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

  it('코스를 바꿀 때 손님의 하루 안에 먹을 수 있던 점심을 잃지 않는다', () => {
    const course = (id: string, sights: string[], lunch: number) => ({ id, block_type: 'city_day', stops: [...sights.map((name, i) => ({ name, category: 'culture', start_time_offset_min: i * 60, stay_min: 60 })),
      { category: 'food', placeholder: 'verified_lunch', start_time_offset_min: lunch, stay_min: 60 }, { category: 'food', placeholder: 'verified_dinner', start_time_offset_min: 540, stay_min: 60 }] });
    const mine = course('MINE', ['창덕궁', '창경궁'], 180);
    const pick = (lunch: number, dayMinutes: number) => settleClosedCourses([{ day: 1, block_id: 'MINE' }], [[mine, course('NEXT', ['조계사', '인사동'], lunch)]] as never, { startDate: '2027-04-12', dayMinutes, canReplace: () => true, placeKeys: () => new Set<string>() })[0].block_id;
    expect(pick(300, 270)).toBe('MINE'); // 09:00~13:30 손님: 바꾸면 점심(14시)이 잘린다
    expect(pick(180, 270)).toBe('NEXT');
    expect(pick(300, 600)).toBe('NEXT');
    // 칸 표시가 없는 식당: 아침이 생겼다고 점심을 잃어도 되는 것은 아니다
    const named = { ...mine, stops: [...mine.stops.filter((s) => s.category !== 'food'), { name: '통인시장 도시락카페', category: 'food', start_time_offset_min: 180, stay_min: 60 }] };
    const withMeals = (from: number[]) => ({ ...course('NEXT', ['조계사', '인사동'], 0), stops: [...course('NEXT', ['조계사', '인사동'], 0).stops.filter((s) => s.category !== 'food'), ...from.map((start) => ({ name: '밥집', category: 'food', start_time_offset_min: start, stay_min: 60 }))] });
    const pickNamed = (from: number[]) => settleClosedCourses([{ day: 1, block_id: 'MINE' }], [[named, withMeals(from)]] as never, { startDate: '2027-04-12', dayMinutes: 270, canReplace: () => true, placeKeys: () => new Set<string>() })[0].block_id;
    expect(pickNamed([0, 300])).toBe('MINE');
    expect(pickNamed([0, 200])).toBe('NEXT');
  });

  it('식이로 거른 후보 밖으로는 바꾸지 않는다', async () => {
    const query = { where: () => query, get: async () => ({ empty: false, forEach: (cb: (d: unknown) => void) => seoul.forEach((b) => cb({ id: b.id, data: () => b })) }) };
    const halal = await fetchAvailableBlocks({ collection: () => query }, 'seoul', { dietaryRequired: ['Halal'] }) as Block[];
    expect(halal.length).toBeGreaterThan(1);
    const swapped = settleClosedCourses([{ day: 1, block_id: 'SEOUL_DAY_MUSEUM_ART_STANDARD' }], [halal], { startDate: '2027-04-12', canReplace: () => true, placeKeys: () => new Set<string>() });
    expect(course(swapped[0].block_id).dietary_options!.map((d) => d.toLowerCase())).toContain('halal');
  });
});

describe('코드가 대신 고르지 않는 때', () => {
  const only = () => ({ ...course(TEMPLE), id: 'ONLY', stops: course(TEMPLE).stops.filter((s) => s.name === '창덕궁' || s.category === 'food') }) as Block;

  it('볼 곳이 하나도 안 남으면 긴 지시문 경로로 넘긴다', async () => {
    expect(() => oneDay('ONLY', '2027-04-12', [only()])).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
    expect(names(oneDay('ONLY', '2027-04-14', [only()]))).toContain('창덕궁');
    const three = ['A', 'B', 'C'].map((id) => ({ ...only(), id }));
    const query = { where: () => query, get: async () => ({ empty: false, forEach: (cb: (d: unknown) => void) => three.forEach((b) => cb({ id: b.id, data: () => b })) }) };
    sdk.generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ day_selections: [{ day: 1, block_id: 'A' }] }) } });
    const out = await tryRunBlockMode({ adminDb: { collection: () => query }, regions: ['seoul'], area: 'seoul', apiKey: 'x', foodIndex: [], userInput: { durationDays: 1, dietPrefs: [], styles: [], language: 'en', startDate: '2027-04-12' } });
    expect(out).toMatchObject({ skipped: true, reason: 'BLOCK_MODE_NO_OPEN_SIGHT' });
    sdk.generateContent.mockReset();
  });

  it('손님이 글로 부탁을 적었으면 AI 가 고른 코스에서 쉬는 곳만 빼거나 AI 에게 다시 맡긴다', () => {
    const guest = { special_request: 'I have a severe peanut allergy' };
    const day = oneDay(TEMPLE, '2027-04-12', seoul, guest);
    expect(day.source_block_id).toBe(TEMPLE);
    expect(names(day)).toContain('조계사');
    expect(names(day)).not.toContain('창덕궁');
    expect(oneDay(TEMPLE, '2027-04-12', seoul, { revision: { note: '', avoidStopNames: ['경복궁'] } }).source_block_id).toBe(TEMPLE);
    expect(() => oneDay('ONLY', '2027-04-12', [only(), ...seoul], guest)).toThrow(expect.objectContaining({ code: 'BLOCK_MODE_NO_OPEN_SIGHT' }));
  });

  it('걷기 힘든 손님에게 맞지 않다고 적힌 코스, 끼니가 줄어드는 코스, 예약이 필요한 코스는 대신 넣지 않는다', () => {
    const pick = (next: object, extra: object = {}) => oneDay(TEMPLE, '2027-04-12', [course(TEMPLE), { ...course(JONGNO), ...next } as Block], extra).source_block_id;
    expect(pick({})).toBe(JONGNO);
    expect(pick({}, { mobility: 'wheelchair_user' })).toBe(TEMPLE);
    expect(pick({ stops: course(JONGNO).stops.filter((s) => s.placeholder !== 'verified_dinner') })).toBe(TEMPLE);
    expect(pick({ requires_advance_booking: true })).toBe(TEMPLE);
    // 18시에 끝나는 투어: 고른 코스의 저녁은 그 안인데 대신 넣을 코스의 저녁이 밖이면 바꾸지 않는다
    const early = { ...course(TEMPLE), stops: course(TEMPLE).stops.map((s) => (s.placeholder === 'verified_dinner' ? { ...s, start_time_offset_min: 450, stay_min: 60 } : s)) } as Block;
    const late = { ...course(JONGNO), stops: course(JONGNO).stops.map((s) => (s.placeholder === 'verified_dinner' ? { ...s, start_time_offset_min: 600, stay_min: 60 } : s)) } as Block;
    const ends = (tour_end_time: string) => oneDay(TEMPLE, '2027-04-12', [early, late], { tour_start_time: '09:00', tour_end_time }).source_block_id;
    expect(ends('18:00')).toBe(TEMPLE);
    expect(ends('21:00')).toBe(JONGNO);
    expect(pick({ passport_required: true })).toBe(TEMPLE);
  });

  it('DMZ 를 고른 손님은 월요일에도 DMZ 코스를 받는다', () => {
    const [ODUSAN, TOUR] = ['SEOUL_DAY_DMZ_ODUSAN_STANDARD', 'SEOUL_DAY_DMZ_TOUR_STANDARD'];
    const calendar = dayCalendar('2027-04-12', 1, seoul) as { not_allowed_block_ids: string[]; one_place_closed_block_ids: string[] };
    expect(calendar.one_place_closed_block_ids).toContain(ODUSAN);
    expect(calendar.not_allowed_block_ids).not.toContain(ODUSAN);
    expect(oneDay(ODUSAN, '2027-04-12').source_block_id).toBe(ODUSAN);
    const day = oneDay(TOUR, '2027-04-12');
    expect([ODUSAN, TOUR]).toContain(day.source_block_id);
    for (const n of names(day)) expect(closedReason(n, '2027-04-12'), n).toBeNull();
  });
});

describe('AI 가 직접 짠 일정: 닫힌 곳을 저장하지 않는다', () => {
  type Plan = { days: Array<{ day: number; city: string; stops: Stop[] }>; quality_warnings?: Array<{ kind: string }> };
  const at = (name: string, start_time: string, n: number, extra: object = {}) => ({ name, category: 'culture', start_time, stay_min: 60, lat: 37.5636 + n * 0.004, lng: 126.9826 + n * 0.004, ...extra }) as Stop;
  const kinds = (plan: Plan) => (plan.quality_warnings || []).map((w) => w.kind);

  it('길찾기 전에 빠지고, 옆 안내에 까닭이 남고, 운영자에게 알린다', async () => {
    const plan: Plan = { days: [{ day: 1, city: 'seoul', stops: [at('조계사', '10:00', 1), at('용산 전시관', '11:30', 2, { display_name: 'HYBE Insight' }), at('Palace', '13:00', 2, { name_ko: '창덕궁' }), at('남산공원', '15:00', 3)] }] };
    const ctx = { apiKey: null, body: { area: 'seoul', regions: ['seoul'], date: '2027-04-12' }, language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: false, dietPrefs: [], hotelByCity: {} };
    await runRouteEnrichment(plan, ctx);
    applyBackfillsAndTmoney(plan, ctx);
    expect(names(plan.days[0]).filter((n) => !/lodging|hotel|숙소/i.test(n))).toEqual(expect.arrayContaining(['조계사', '남산공원']));
    expect(names(plan.days[0])).not.toContain('Palace');
    expect(names(plan.days[0])).not.toContain('용산 전시관');
    const tip = plan.days[0].stops.find((s) => s.name === '남산공원')!.tip;
    expect(tip).toContain('HYBE Insight is not open');
    expect(tip).toContain('Palace is not open');
    expect(kinds(plan)).toContain('closed_stop_fixed');
    expect(kinds(plan)).not.toContain('stop_closed_on_date');
  });

  it('쉬는 날의 시장이 밥 자리면 빼지 않고 손님 말로 알린다(두 번 적지 않는다). 볼 곳이면 뺀다', () => {
    const plan: Plan = { days: [{ day: 1, city: 'busan', stops: [at('BIFF 광장', '10:00', 1), at('자갈치시장', '12:30', 1, { category: 'food', tip: '회' })] }] };
    fixClosedStops(plan, { startDate: '2027-04-06', language: 'ko' });
    expect(fixClosedStops(plan, { startDate: '2027-04-06', language: 'ko' })).toEqual([]);
    expect(names(plan.days[0])).toEqual(['BIFF 광장', '자갈치시장']);
    expect(plan.days[0].stops[1].tip!.match(/쉬는 날/g)).toHaveLength(1);
    plan.days[0].stops[1].category = 'market';
    expect(fixClosedStops(plan, { startDate: '2027-04-06', language: 'ko' })).toHaveLength(1);
    expect(names(plan.days[0])).toEqual(['BIFF 광장']);
  });

  it('손님이 고른 날짜를 모델이 적은 날짜보다 먼저 보고, 볼 곳이 없는 가운데 날과 공휴일을 모르는 날을 알린다', () => {
    const day = (n: number, stops: Stop[]) => ({ day: n, city: 'seoul', date: '2027-04-14', stops });
    const plan: Plan = { days: [day(1, [at('조계사', '10:00', 1)]), day(2, [at('창덕궁', '10:00', 1)]), day(3, [at('조계사', '10:00', 1)])] };
    expect(fixClosedStops(plan, { startDate: '2027-04-11', language: 'ja' })).toMatchObject([{ day: 2, date: '2027-04-12', stop: '창덕궁', reason: 'closed' }]);
    expect((plan.days as Array<{ date?: string }>).map((d) => d.date)).toEqual(['2027-04-11', '2027-04-12', '2027-04-13']); // 화면과 교통 시간표도 같은 날짜
    warnClosedStops(plan, '2027-04-11');
    expect(kinds(plan)).toEqual(['closed_stop_fixed']);
    plan.days[1].stops = [at('밥집', '12:00', 1, { category: 'food' })];
    warnClosedStops(plan, '2027-04-11');
    expect(kinds(plan)).toContain('day_without_sight');
    warnClosedStops(plan, '2028-01-10');
    expect(kinds(plan)).toContain('holiday_unknown');
  });

  it('이어 쓴 이름은 남기고 어디가 쉬는지 적는다. 쉬는 날의 밥집 하나는 쉰다고 적는다', () => {
    const plan: Plan = { days: [{ day: 1, city: 'seoul', stops: [at('조계사', '10:00', 1), at('창덕궁 + DDP', '11:00', 1), at('경복궁 + 북촌한옥마을 산책', '15:00', 1)] },
      { day: 2, city: 'seoul', stops: [at('조계사', '10:00', 1), at('통인시장 + 서촌 산책', '11:00', 1), at('통인시장 도시락카페', '12:00', 1, { category: 'food' })] }] };
    expect(fixClosedStops(plan, { startDate: '2027-04-12', language: 'en' })).toEqual([]);
    expect(plan.days[0].stops[1].tip).toContain('창덕궁: not open on this date');
    expect(plan.days[0].stops[2].tip || '').not.toContain('not open');
    expect(plan.days[1].stops[1].tip).toContain('Part of this stop is closed');
    expect(plan.days[1].stops[2].tip).toContain('This place is closed on this date');
  });

  it('여행 날짜를 모르면 자유 시간에 며칠째인지 적는다', () => {
    for (const [language, shown] of [['ko', '1일째 자유 시간'], ['en', 'Free time (Day 1)'], ['ja', '1日目の自由時間'], ['zh', '第1天自由活动']]) {
      const plan: Plan = { days: [{ day: 1, city: 'seoul', stops: [at('HYBE Insight', '10:00', 1)] }] };
      fixClosedStops(plan, { language });
      expect(plan.days[0].stops[0]).toMatchObject({ name: '1일째 자유 시간', display_name: shown });
    }
  });

  it('자유 시간이 든 날도 길찾기와 뒷정리를 지나 저장할 수 있다', async () => {
    const plan: Plan = { days: [{ day: 1, city: 'seoul', stops: [at('밥집', '12:00', 1, { category: 'food', lat: 37.57, lng: 126.98 }), at('창덕궁', '14:00', 2, { lat: 37.58, lng: 126.99 }), at('밥집 둘', '18:00', 1, { category: 'food', lat: 37.56, lng: 126.98 })] }] };
    const ctx = { apiKey: null, body: { area: 'seoul', regions: ['seoul'], date: '2027-04-12' }, language: 'en', hotel_address: '', pax: 2, zone_id: null, blockMode: false, dietPrefs: [], hotelByCity: {} };
    await runRouteEnrichment(plan, ctx);
    applyBackfillsAndTmoney(plan, ctx);
    expect(names(plan.days[0])).toEqual(expect.arrayContaining(['밥집', '4월 12일 자유 시간', '밥집 둘']));
    expect(kinds(plan)).not.toContain('stop_closed_on_date');
    expect(runDuplicateStopGate(plan).ok).toBe(true);
  });

  it('그날 하나뿐인 볼 곳이 쉬면 빈 하루 대신 날짜를 적은 자유 시간이 되고, 위치는 넣지 않는다', () => {
    for (const [language, shown] of [['ko', '4월 12일 자유 시간'], ['en', 'Free time (4/12)'], ['ja', '4月12日の自由時間'], ['zh', '4月12日自由活动']]) {
      const plan: Plan = { days: [
        { day: 1, city: 'seoul', stops: [at('밥집', '12:00', 2, { category: 'food', lat: 37.57, lng: 126.98, address: '종로 1' }), at('창덕궁 후원', '14:00', 1, { order: 2, lat: 37.5826, lng: 126.9919, address: '율곡로 99', tip: 'Book the Secret Garden tour', reservation_required: true, entry_fee_krw: 3000 }), at('밥집 둘', '18:00', 3, { category: 'food', transit_from_prev: { est_min: 7 } })] },
        { day: 2, city: 'seoul', stops: [at('인사동', '10:00', 1), at('창덕궁', '14:00', 1)] },
        { day: 3, city: 'seoul', stops: [at('국립한글박물관', '10:00', 1)] },
      ] };
      expect(fixClosedStops(plan, { startDate: '2027-04-12', language })).toHaveLength(2);
      const stop = plan.days[0].stops[1] as Stop & Record<string, unknown>;
      expect(stop).toMatchObject({ name: '4월 12일 자유 시간', category: 'activity', display_name: shown, start_time: '14:00', order: 2, reservation_required: false, entry_fee_krw: 0 });
      expect(stop.tip).toContain('창덕궁');
      expect(stop.tip).not.toContain('Secret Garden');
      for (const key of ['lat', 'lng', 'address']) expect(stop).not.toHaveProperty(key);
      expect(plan.days[0].stops[2]).not.toHaveProperty('transit_from_prev'); // 닫힌 곳에서 오던 길 안내
      expect(names(plan.days[2])).toEqual(['4월 14일 자유 시간']);
      warnClosedStops(plan, '2027-04-12');
      expect(kinds(plan)).toEqual(['closed_stop_fixed']);
      expect(runDuplicateStopGate(plan).ok).toBe(true); // 다른 날의 창덕궁과 겹치지 않는다
    }
  });

  it('긴 지시문에 그날 쉬는 곳과 없어진 곳이 실린다', () => {
    const message = JSON.stringify(buildUserMessage({ shaped: { startDate: '2027-04-12', durationDays: 1, area: 'seoul', regions: ['seoul'], language: 'en', styles: [], dietPrefs: [], dietaryRestrictions: [], recommendedZones: {}, hotelByCity: {}, bucketDishes: [], priceRange: 'Any' }, foodContext: '' } as never));
    expect(message).toContain('HYBE Insight');
    expect(message).toContain('창덕궁');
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
    expect(calendar[1].one_place_closed_block_ids).toContain(JONGNO);
    sdk.generateContent.mockClear();
    await selectBlocksWithGemini(seoul, { durationDays: 2, area: 'seoul' }, { apiKey: 'x' });
    expect(sent().calendar).toBeUndefined();
  });

  it('다도시: 날마다 그 도시의 못 쓰는 코스를 알려 준다', async () => {
    respond([{ day: 1, block_id: MYEONGDONG }, { day: 2, block_id: 'BUSAN_DAY_GAMCHEON_STANDARD' }]);
    await selectBlocksMultiCity([{ city: 'seoul', blocks: seoul }, { city: 'busan', blocks: cityDays('busan') }], { durationDays: 2, startDate: '2027-04-11' }, { apiKey: 'x' }, ['seoul', 'busan']);
    const day2 = sent().day_schedule[1];
    expect(day2).toMatchObject({ date: '2027-04-12', weekday: 'Monday' });
    expect(day2.not_allowed_block_ids).toContain('BUSAN_DAY_MUSEUM_CULTURE_STANDARD');
  });

  it('긴 지시문에 실을 날마다 쉬는 곳, 저장 전 운영자 경고', () => {
    const days = closedPlacesByDate('2027-04-12', 2, ['seoul']);
    expect(days[0].closed).toContain('창덕궁');
    expect(days[1].closed.filter((n: string) => closedReason(n, null) !== 'gone')).toEqual(['경복궁', '통인시장 도시락카페', '지구샵 연남점']);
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
