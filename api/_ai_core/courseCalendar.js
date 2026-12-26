/**
 * 미리 만든 하루 코스를 여행 날짜에 맞춘다 (2026-12-25).
 *
 * 왜: AI 는 코스 번호만 고르고 날짜를 몰랐고, 코드는 요일을 보지 않았다. 월요일에 창덕궁, 09:00 에 10:30 여는 도서관,
 *   10:58 점심이 손님 플랜에 나갔다. 운영 코스는 Firestore 에서 오므로 자료를 다시 올리지 않아도 여기서 막는다.
 *
 * 1) openCoursesFor / enforceOpenCourses — 그날 쉬는 곳이 든 코스를 쓰지 않는다(AI 답 뒤에 코드가 다시 확인).
 * 2) fitCourseToDay — 여는 시각·마지막 입장·밥때에 맞춰 순서와 시각을 다시 놓는다.
 * 사실은 place-hours.js 만 본다. 후보 코스는 부르는 쪽이 식이·거동으로 이미 거른 목록이고, 여기서 넓히지 않는다.
 */
import { DEFAULT_LEG_MIN } from './constants.js';
import { addDays, closedReason, closingMin, isIsoDate, koreanDate, visitWindow, weekdayName } from '../_shared/place-hours.js';

const LUNCH = [11 * 60 + 30, 13 * 60 + 30];
const DINNER = [17 * 60 + 30, 19 * 60 + 30];
const DINNER_EARLY = 17 * 60;    // 저녁 앞이 오래 비거나 저녁 뒤에 밤에 볼 곳이 있으면 이 시각부터
const FIRST_STOP_WAIT_MAX = 120; // 하루 첫 곳은 여기까지는 늦게 시작하며 기다린다
const LUNCH_WAIT_MAX = 60;       // 점심까지 이만큼은 순서를 두고 하루를 늦게 시작한다
const WAIT_MAX = 30;             // 하루 중간에는 이보다 오래 비면 다른 곳을 먼저 간다
export const isSight = (s) => !!s && !['food', 'lodging', 'airport', 'airport_transfer', 'travel'].includes(s.category) && !s.placeholder;
const nameOf = (s) => s?.name || s?.name_i18n?.ko || '';
const stopsOf = (block) => (Array.isArray(block?.stops) ? block.stops : []);
const EVENING = /야경|분수|야시장|버스킹/;
const EVENING_FROM = 18 * 60;    // 밤에 보는 곳은 이 시각 전에 보내지 않는다
const LONG_STAY = 150;           // 이만큼 머무는 곳(섬·등산) 앞으로 점심을 당기지 않는다
const LONG_LUNCH_LAST = 14 * 60 + 30;
const ISLAND = /^(우도|가파도|소매물도|외도)/; // 배로 들어가는 섬 — 섬 안의 곳끼리 붙여 둔다
const ISLAND_ARRIVE_BY = 13 * 60;
const islandOf = (s) => ISLAND.exec(nameOf(s))?.[1] || null;

/** 계획한 시간의 이만큼도 못 보면 그 시각에는 보내지 않는다. 그보다 많이 보면 머무는 시간을 닫는 시각까지로 줄인다(stayUntilClose). */
const MIN_VISIT_SHARE = 2 / 3;

/**
 * 이 곳에 들어갈 수 있는 시각(분): 여는 시각·마지막 입장·닫는 시각에 "밤에 보는 곳은 18시부터"를 더한 것. 제한이 없으면 null.
 * 코스 맞추기와 길찾기(RouteAgent)가 이것 하나만 쓴다.
 */
export function stopWindow(stop, date) {
  const name = nameOf(stop);
  const win = visitWindow(name, date, Math.ceil((Number(stop?.stay_min) || 0) * MIN_VISIT_SHARE));
  // 섬은 돌아오는 배가 있다. 배 시간표를 공식 안내에서 읽지 못해, 13시가 넘어 닿는 날에는 보내지 않는다(우리 안전 기준, 배 시간 아님).
  // 확인하면 place-hours.js 의 규칙으로 바꾼다.
  if (ISLAND.test(name) && !/아이스크림|식당|카페/.test(name)) return { open: win ? win.open : 0, last: win ? Math.min(ISLAND_ARRIVE_BY, win.last) : ISLAND_ARRIVE_BY };
  if (!EVENING.test(name)) return win;
  return { open: Math.max(EVENING_FROM, win?.open ?? 0), last: win?.last ?? 24 * 60 - 1 };
}

const SHORT_VISIT = 30; // AI 가 직접 고른 곳은 계획한 시간이 어림이라, 이만큼 볼 수 있으면 보낸다
/**
 * 길찾기 뒤에 다시 보는 마지막 입장(분). 모르면 NaN.
 *   미리 만든 코스는 stopWindow 그대로, AI 가 직접 고른 곳은 이름을 아는 곳만 본다. 시각을 예약한 곳은 건드리지 않는다.
 */
export function lastEntryMin(stop, date) {
  if (!stop || stop.category === 'food') return NaN;
  if (stop.source_block_id) return stopWindow(stop, date)?.last ?? NaN;
  if (stop.reservation_required || !isSight(stop)) return NaN;
  const wins = ['name', 'name_ko', 'display_name', 'name_en'].map((f) => stop[f]).filter((n) => typeof n === 'string' && n).map((n) => visitWindow(n, date, SHORT_VISIT));
  return wins.find(Boolean)?.last ?? NaN;
}

/** 그 시각에 들어가 문 닫기 전까지 머물 수 있는 시간(분). 닫는 시각을 모르면 계획한 그대로. */
export function stayUntilClose(stop, date, startMin) {
  const stay = Number(stop?.stay_min) || 0;
  const close = closingMin(nameOf(stop), date);
  return close === null || startMin >= close ? stay : Math.min(stay, close - startMin);
}

/** 섬이 빠져 갈 까닭이 없어진 그 섬 안의 먹을 곳("우도" 없이 "우도 땅콩 아이스크림")인가. */
export function isIslandOrphan(stop, stops) {
  const island = stop?.category === 'food' ? islandOf(stop) : null;
  return !!island && !stops.some((s) => isSight(s) && islandOf(s) === island);
}

/** 섬을 못 가게 된 날에는 그 섬 안의 간식도 뺀다. */
const withoutIslandOrphans = (stops) => stops.filter((s) => !isIslandOrphan(s, stops));

/** n일째 날짜(없으면 null). */
// 날짜 약속(inclusive): 시작일이 Day 1, 마지막 날도 여행에 포함.
export function tripDate(startDate, dayNumber) {
  const start = koreanDate(startDate);
  return isIsoDate(start) ? addDays(start, dayNumber - 1) : null;
}

/**
 * 이 stop 에 그날 못 가는 까닭. hours = 그날 움직이는 시각 { from, until }(분) — 도착 준비, 투어 종료·출국 마감.
 *   from 전에 입장이 끝나면 'closed', until 까지 30분도 못 보면 'late'(그 stop 만 뺀다).
 */
function stopBlock(stop, date, { from = 0, until = Infinity } = {}) {
  const name = nameOf(stop);
  if (!name) return null; // 식당 칸(placeholder)은 이 표의 대상이 아니다
  const reason = closedReason(name, date);
  if (reason) return reason;
  const win = stopWindow(stop, date);
  if (!win) return null;
  return win.last < from ? 'closed' : win.open + 30 > until ? 'late' : null;
}

/**
 * 이 코스를 그날 그대로 써도 되는가: 쉬는 곳이 없고, 없어진 곳·늦어서 못 보는 곳을 빼도 볼 곳이 2곳 이상.
 * 그런 곳만 있는 코스는 그 stop 을 빼고 쓴다(운영 자료를 다시 올리기 전에도 하루가 산다).
 */
export function isCourseOpen(block, date, hours = {}) {
  const reasons = stopsOf(block).map((s) => stopBlock(s, date, hours));
  if (reasons.includes('closed')) return false;
  return !reasons.some(Boolean) || stopsOf(block).filter((s, i) => isSight(s) && !reasons[i]).length >= 2;
}

const hasFood = (block) => stopsOf(block).some((s) => s.category === 'food');

/**
 * AI 에게 보여 줄 그날의 코스. 하나도 없으면 원래 목록(뒤에서 쉬는 stop 을 뺀다).
 * 여는 코스가 밥 없는 코스(달리기)뿐이면 밥이 있는 코스도 함께 둔다 — 저녁에 도착한 손님이 저녁 대신 달리기만 받지 않게.
 */
export function openCoursesFor(blocks, date, hours = {}) {
  const open = blocks.filter((b) => isCourseOpen(b, date, hours));
  if (open.length === 0) return blocks;
  return open.some(hasFood) ? open : blocks.filter((b) => open.includes(b) || hasFood(b));
}

/** AI 메시지용 하루 달력. 날짜가 없으면 null(메시지에 넣지 않는다). 모든 코스가 닫는 날에는 지킬 수 없는 금지 목록을 싣지 않는다. */
export function dayCalendar(startDate, dayNumber, blocks, hours = {}) {
  const date = tripDate(startDate, dayNumber);
  if (!date) return null;
  const usable = new Set(openCoursesFor(blocks, date, hours));
  const closed = blocks.filter((b) => !usable.has(b)).map((b) => b.id);
  return { day: dayNumber, date, weekday: weekdayName(date), ...(closed.length ? { not_allowed_block_ids: closed } : {}) };
}

/** 그날 못 가는 stop 을 뺀 코스. 다 빠지면 빈 코스다 — 닫힌 곳을 되살리지 않는다(빈 날의 처리는 blockMode.assertDayUsable). */
export function withoutClosedStops(block, date, hours = {}) {
  const open = stopsOf(block).filter((s) => !stopBlock(s, date, hours));
  const kept = open.length === stopsOf(block).length ? open : open.filter((s) => !isIslandOrphan(s, open));
  return kept.length === stopsOf(block).length ? block : { ...block, stops: kept };
}

/**
 * AI 가 고른 코스를 그날 여는 코스로 바꾼다. 결정적이다(같은 입력 = 같은 답).
 *   여는 코스면 그대로 → 아니면 같은 도시의 안 쓴 일반 코스 중 그날 여는 것 → 그것도 없으면 쉬는 곳을 빼고도 볼 곳이 가장 많이 남는 코스.
 *   여권이나 예약이 필요한 코스(DMZ 등)는 손님이 고르지 않았는데 대신 넣지 않는다.
 * @param {Array<{day:number, block_id:string}>} selections
 * @param {Array<Array<object>>} blocksByDay 날마다 그 도시의 후보(식이·거동 거른 뒤)
 * @param {{ startDate?: string, hoursByDay?: Record<number, { from: number, until: number }>, skipDays?: Set<number>, placeKeys: (block: object) => Set<string> }} opts
 */
export function enforceOpenCourses(selections, blocksByDay, { startDate, hoursByDay = {}, skipDays = new Set(), placeKeys }) {
  const dayOf = (sel, i) => Number(sel.day) || i + 1;
  const picked = selections.map((sel, i) => (blocksByDay[i] || []).find((b) => b.id === sel.block_id));
  const isOpenOn = (block, i) => isCourseOpen(block, tripDate(startDate, dayOf(selections[i], i)), hoursByDay[dayOf(selections[i], i)]);
  const settled = picked.map((block, i) => !block || skipDays.has(dayOf(selections[i], i)) || isOpenOn(block, i));
  if (settled.every(Boolean)) return selections;

  const result = picked.slice();
  return selections.map((sel, i) => {
    if (settled[i]) return sel;
    const mine = picked[i];
    const others = result.filter((b, j) => j !== i && b);
    const usedIds = new Set(others.map((b) => b.id));
    const usedKeys = new Set(others.flatMap((b) => [...placeKeys(b)]));
    const tagsOf = (b) => new Set((b.best_for || []).map((x) => String(x).toLowerCase().split(/[_\s]/)[0])); // 'culture_lover' = 'Culture'
    const likes = tagsOf(mine);
    const free = (blocksByDay[i] || []).filter((b) => b !== mine && (b.block_type || 'city_day') === 'city_day'
      && !b.passport_required && !b.requires_advance_booking
      && !usedIds.has(b.id) && ![...placeKeys(b)].some((k) => usedKeys.has(k)));
    // 닮은 정도: 같은 손님 꼬리표, 같은 종류의 볼 곳(고궁 대신 화장품 거리가 되지 않게), 같은 강도.
    const kinds = new Set(stopsOf(mine).filter(isSight).map((s) => s.category));
    const likeness = (b) => [...tagsOf(b)].filter((x) => likes.has(x)).length * 2
      + stopsOf(b).filter((s) => isSight(s) && kinds.has(s.category)).length + (b.intensity === mine.intensity ? 1 : 0);
    // 끼니 수가 줄지 않게 한다(두 끼까지) — 저녁이 있는 코스 대신 밥이 없는 코스(달리기)를 넣지 않는다.
    const mealsIn = (b) => Math.min(2, stopsOf(b).filter((s) => s.category === 'food' && s.placeholder !== 'verified_cafe' && (nameOf(s).includes('시장') || !NOT_A_MEAL.test(nameOf(s)))).length);
    const fed = free.filter((b) => mealsIn(b) >= mealsIn(mine));
    // 끼니까지 맞는 여는 코스가 없으면 한 끼라도 있는 여는 코스를 쓴다 — 닫힌 곳이 든 코스보다 낫다.
    const open = [fed, free.filter((b) => mealsIn(b) > 0)].map((rows) => rows.filter((b) => isOpenOn(b, i))).find((rows) => rows.length > 0) || [];
    const date = tripDate(startDate, dayOf(sel, i));
    const sightsLeft = (b) => stopsOf(b).filter((s) => isSight(s) && !stopBlock(s, date, hoursByDay[dayOf(sel, i)])).length;
    // sort 는 안정 정렬이라 점수가 같으면 자료 순서를 지킨다.
    const next = open.length > 0
      ? open.slice().sort((a, b) => likeness(b) - likeness(a))[0]
      : [mine, ...fed].sort((a, b) => sightsLeft(b) - sightsLeft(a))[0];
    result[i] = next;
    // 다른 코스가 되면 AI 가 앞 코스를 두고 쓴 설명은 버린다.
    return next === mine ? sel : { ...sel, block_id: next.id, tweak_notes: '' };
  });
}

const NOT_A_MEAL = /카페|커피|시장|성심당|이성당|아이스크림|베이커리|빵/;

/** stop 마다 끼니 역할(lunch/dinner/null). 이름 있는 식당은 첫 곳이 점심, 그 뒤 마지막 곳이 저녁. 한 곳뿐이면 놓인 시각으로 가른다. */
function mealRoles(stops, plannedAt) {
  const roles = stops.map((s) => /^verified_(lunch|dinner)$/.exec(String(s.placeholder || ''))?.[1] || null);
  if (roles.some(Boolean)) return roles;
  const named = stops.flatMap((s, i) => (s.category === 'food' && nameOf(s) && !NOT_A_MEAL.test(nameOf(s)) ? [i] : []));
  if (named.length > 0) roles[named[0]] = named.length === 1 && plannedAt(stops[named[0]]) > LONG_LUNCH_LAST ? 'dinner' : 'lunch';
  if (named.length > 1) roles[named[named.length - 1]] = 'dinner';
  return roles;
}

/**
 * 못 먹는 것을 적은 손님용 코스: 이름이 정해진 음식을 식당 칸으로 바꾼다(첫 끼 점심, 마지막 끼 저녁). 간식·카페는 뺀다.
 *   그 음식을 설명하던 글도 지운다. 어떤 재료가 괜찮은지는 판단하지 않는다 — 식당 칸은 다른 코스와 같은 규칙으로 채운다.
 */
export function withoutNamedFood(block) {
  const isNamed = (s) => s.category === 'food' && !!s.name && !s.placeholder; // 칸 이름이 붙은 것(자유 선택)은 음식이 정해진 것이 아니다
  const stops = stopsOf(block);
  if (!stops.some(isNamed)) return block;
  // 이미 점심·저녁 칸이 있는 코스면 이름 있는 음식은 간식이다. 시장은 끼니로 본다.
  const slots = stops.map((s) => /^verified_(lunch|dinner)$/.exec(String(s.placeholder || ''))?.[1]);
  const meals = slots.includes('lunch') && slots.includes('dinner') ? [] : stops.flatMap((s, i) => (isNamed(s) && (nameOf(s).includes('시장') || !NOT_A_MEAL.test(nameOf(s))) ? [i] : []));
  // 점심 칸만 있으면 그 뒤 마지막 끼니가 저녁이고, 저녁 칸만 있으면 그 앞 첫 끼니가 점심이다 — 이름을 지우다 끼니를 잃지 않게.
  const before = slots.includes('dinner') ? meals.filter((i) => i < slots.indexOf('dinner')) : meals;
  const after = slots.includes('lunch') ? meals.filter((i) => i > slots.indexOf('lunch')) : meals;
  const roles = {};
  if (!slots.includes('dinner') && after.length > 0) roles[after[after.length - 1]] = 'dinner';
  if (!slots.includes('lunch') && before.length > 0) roles[before[0]] = 'lunch';
  return { ...block, stops: stops.flatMap((s, i) => {
    if (!isNamed(s)) return [s];
    const place = { ...s };
    for (const field of ['name', 'name_i18n', 'address', 'tip', 'tips_i18n', 'local_tag', 'preferred_dietary']) delete place[field]; // 주소도 음식 거리 이름이다. 좌표는 가까운 식당을 고르는 데 쓴다
    return roles[i] ? [{ ...place, placeholder: `verified_${roles[i]}` }] : [];
  }) };
}

/**
 * 코스의 순서와 시각을 그날에 맞춘다. 고칠 것이 없으면 받은 배열을 그대로 돌려준다.
 *   여는 시각 전이면 기다리거나 다른 곳을 먼저, 마지막 입장이 지나면 뺀다. 점심 11:30~13:30, 저녁 17:30~19:30.
 * @param {Array<object>} course 코스 stop (start_time_offset_min = dayStart 기준)
 * @param {{ date: string|null, dayStartMin: number, tourEndMin: number, deadlineMin?: number|null, placeMeals: boolean, movesCity?: boolean, earlyMeal?: boolean }} ctx
 *   deadlineMin = 출국일 활동 마감. placeMeals=false = 도착이 늦은 날(끼니는 기존 첫날 규칙이 놓는다).
 *   earlyMeal = 식이 손님의 저녁 출국일(최종 검사가 11시 전 끼니를 요구한다).
 *   movesCity = 도시를 옮기는 날. 실제로는 여기 시각보다 늦게 시작하므로 하나뿐인 끼니를 점심으로 당기지 않는다(당기면 오후 4시쯤 먹고 저녁이 없다).
 */
export function fitCourseToDay(course, { date, dayStartMin, tourEndMin, deadlineMin = null, placeMeals, movesCity = false, earlyMeal = false }) {
  if (course.length === 0) return course;
  const offsetOf = (s) => Number(s.start_time_offset_min) || 0;
  // 늦게 도착한 날 앞의 곳이 닫혀 빠졌으면 그만큼 당긴다 — 그대로 두면 두 시간을 비우고 밤 10시에 저녁을 먹는다.
  const lead = placeMeals ? 0 : offsetOf(course[0]);
  const stops = lead > 0 ? course.map((s) => ({ ...s, start_time_offset_min: offsetOf(s) - lead })) : course;
  const planned = placeMeals ? mealRoles(stops, (s) => dayStartMin + offsetOf(s)) : [];
  const onlyLunch = movesCity && planned.filter(Boolean).length === 1 && planned.includes('lunch');
  const roles = stops.map((_, i) => (onlyLunch ? null : planned[i] || null));
  const stayOf = (s) => Number(s.stay_min) || 0;
  // 점심 앞에 오래 머무는 곳이 있는 코스는 점심이 14:30 까지 늦어도 된다.
  const longBefore = (i) => stops.slice(0, i).some((s) => stayOf(s) >= LONG_STAY);
  const dinner = stops.some((s) => EVENING.test(nameOf(s))) ? [DINNER_EARLY, DINNER[1]] : DINNER;
  const items = stops.map((stop, i) => {
    const at = dayStartMin + offsetOf(stop);
    // 도착일은 하루가 늦게 시작해 저녁 칸이 오후 3~5시에 놓이기도 한다 — 그때만 17시까지 늦춘다.
    const lateDinner = !placeMeals && stop.placeholder === 'verified_dinner' && at >= 15 * 60 && at < DINNER_EARLY;
    const window = lateDinner ? [DINNER_EARLY, DINNER[1]] : roles[i] === 'lunch' ? (longBefore(i) ? [LUNCH[0], LONG_LUNCH_LAST] : LUNCH) : roles[i] === 'dinner' ? dinner : null;
    // 출국 마감이나 투어 종료 전에 못 끝내는 끼니는 밀지 않는다 — 밀면 잘려 나간다.
    const latest = (deadlineMin ?? tourEndMin) - 30 - (deadlineMin === null ? 0 : stayOf(stop));
    return {
      stop, i, role: roles[i], stay: stayOf(stop), planned: at,
      visit: nameOf(stop) ? stopWindow(stop, date) : null,
      meal: window && window[0] <= latest ? [window[0], deadlineMin === null ? Math.min(window[1], latest) : window[1]] : null, // 투어 종료 뒤로 밀린 저녁은 잘려 나간다
      gap: i === 0 ? 0 : Math.max(0, offsetOf(stop) - offsetOf(stops[i - 1]) - stayOf(stops[i - 1])),
    };
  });
  const fits = (it, at) => (!it.visit || (at >= it.visit.open && at <= it.visit.last)) && (!it.meal || (at >= it.meal[0] && at <= it.meal[1]));
  if (items.every((it) => fits(it, it.planned))) return stops;

  const out = [];
  const left = items.slice();
  const arrive = (it) => {
    const prev = out[out.length - 1];
    if (!prev) return dayStartMin + (it.i === 0 ? offsetOf(it.stop) : 0);
    return prev.at + prev.it.stay + (prev.it.i === it.i - 1 ? it.gap : DEFAULT_LEG_MIN);
  };
  const ready = (it) => Math.max(arrive(it), it.visit?.open ?? 0, it.meal?.[0] ?? 0);
  const wait = (it) => ready(it) - arrive(it);
  // 오래 머무는 곳(등산)은 멀리 있어 길이 어림보다 길다 — 마감 한 시간 안쪽이면 못 가는 것으로 본다.
  const tooLate = (it) => !!it.visit && ready(it) > it.visit.last - (it.stay >= LONG_STAY ? 60 : 0);
  const pick = () => {
    const first = left[0];
    // 배로 들어간 섬에서는 그 섬 안의 곳을 먼저 다 본다.
    const island = out.length > 0 && islandOf(out[out.length - 1].it.stop);
    const here = island && left.find((it) => islandOf(it.stop) === island);
    if (here) return here;
    const meal = left.find((it) => it.meal);
    // 오전에 시작하는 섬·등산은 점심보다 먼저 — 점심을 당기면 배나 해가 끊긴 뒤에 나온다.
    if (meal && meal !== first && first.stay >= LONG_STAY && ready(first) < 12 * 60 && !tooLate(first)) return first;
    const missesMeal = (it) => !!meal && ready(it) + it.stay + DEFAULT_LEG_MIN > meal.meal[1];
    if (meal && meal !== first && missesMeal(first) && ready(meal) <= meal.meal[1] && wait(meal) <= 60) return meal;
    const patience = first.role === 'lunch' ? LUNCH_WAIT_MAX : out.length === 0 && !first.meal ? FIRST_STOP_WAIT_MAX : WAIT_MAX;
    if (wait(first) <= patience) return first;
    // 오래 비는 자리 — 뒤에 있는 곳(카페 포함)을 먼저. 밤에 볼 곳은 당기지 않는다.
    const early = left.find((it) => it !== first && !it.meal && !tooLate(it) && wait(it) <= WAIT_MAX && !missesMeal(it)
      && (isSight(it.stop) || (it.stop.placeholder === 'verified_cafe' && meal?.role === 'dinner')) && !EVENING.test(nameOf(it.stop)));
    if (early) return early;
    return meal && meal !== first && ready(meal) < ready(first) ? meal : first;
  };
  while (left.length > 0) {
    const it = pick();
    left.splice(left.indexOf(it), 1);
    if (tooLate(it)) continue; // 문 닫은 뒤에 보내지 않는다
    const early = it.role === 'dinner' && it.meal && out.length > 0 && wait(it) >= 120 ? DINNER_EARLY : 0;
    const at = early ? Math.max(arrive(it), early) : ready(it);
    const idle = at - arrive(it);
    out.push({ it, at });
    // 점심까지 비는 시간은 오전 중간에 두지 않고 하루를 그만큼 늦게 시작한다(마지막 입장이 허락할 때만).
    // 밤에만 볼 것이 있는 코스는 카페와 저녁부터 시작한다.
    const starts = it.meal && (it.role === 'lunch' || out.slice(0, -1).every((o) => !isSight(o.it.stop)));
    if (starts && idle > 0 && out.length > 1) {
      const morning = out.slice(0, -1);
      if (morning.every((o) => !o.it.visit || o.at + idle <= o.it.visit.last)) for (const o of morning) o.at += idle;
    }
  }

  // 출국일: 여는 시각을 기다리다 마감 안에 끼니가 하나도 안 남으면, 원래 시각을 두고 그 시각에 안 여는 곳만 뺀다.
  //   earlyMeal 이면 11시 전 끼니도 같이 지킨다 — 밀어서 없어지면 최종 끼니 검사가 일정 전체를 거부한다.
  const mealBy = (rows, until) => rows.some(({ it, at }) => it.stop.category === 'food' && at < until && at + it.stay <= deadlineMin);
  const hasMeal = (rows) => mealBy(rows, Infinity) && (!earlyMeal || mealBy(rows, 11 * 60));
  if (deadlineMin !== null) {
    const original = items.map((it) => ({ it, at: it.planned }));
    if (hasMeal(original) && !hasMeal(out)) {
      const openNow = original.filter(({ it, at }) => !it.visit || (at >= it.visit.open && at <= it.visit.last));
      return withoutIslandOrphans(openNow.map(({ it }) => it.stop));
    }
  }
  return withoutIslandOrphans(out.map(({ it, at }) => ({ ...it.stop, start_time_offset_min: at - dayStartMin })));
}

/**
 * 저녁 앞에 오래 빈 시간을 고르게 나눈다: 점심과 저녁 사이의 곳을 뒤로, 그래도 3시간 가까이 비면 점심과 오전도 뒤로(점심은 13:30 까지).
 * 미리 만든 코스의 곳만 옮기고, 순서와 저녁 시각은 그대로 둔다. 순수 함수 — 옮길 것이 없으면 받은 배열을 그대로 돌려준다.
 * @param {Array<object>} places @param {number[]} starts 분
 * @param {{ legMins: number[], buffer: number, lastMins: number[] }} ctx lastMins = 마지막 입장(없으면 NaN)
 */
export function spreadIdleBeforeDinner(places, starts, { legMins, buffer, lastMins }) {
  const isFood = (p) => p?.category === 'food';
  const dinner = places.findIndex((p, i) => isFood(p) && p.source_block_id && starts[i] >= DINNER_EARLY);
  if (dinner < 1) return starts;
  const out = starts.slice();
  const idleBefore = (i) => out[i] - out[i - 1] - (Number(places[i - 1].stay_min) || 0) - legMins[i - 1] - buffer;
  const room = (i) => (Number.isFinite(lastMins[i]) ? Math.max(0, lastMins[i] - out[i]) : Infinity);
  let first = dinner;
  while (first > 0 && isSight(places[first - 1]) && places[first - 1].source_block_id) first--;
  const slack = idleBefore(dinner);
  if (slack < 60) return starts;
  const count = dinner - first;
  for (let i = dinner - 1, next = Infinity; i >= first; i--) {
    const shift = Math.min(Math.round((slack * (i - first + 1)) / (count + 1)), room(i), next);
    out[i] += shift;
    next = shift;
  }
  const lunch = first - 1;
  if (lunch >= 0 && isFood(places[lunch]) && places[lunch].source_block_id) {
    const wait = idleBefore(first);
    const morning = places.slice(0, lunch);
    if (wait > 120 && morning.every((p) => p.source_block_id || p.category === 'lodging')) {
      const shift = Math.min(wait - 60, LUNCH[1] - out[lunch], ...morning.map((_, i) => room(i)));
      if (shift > 0) for (let i = 0; i <= lunch; i++) out[i] += shift;
    }
  }
  return out;
}
