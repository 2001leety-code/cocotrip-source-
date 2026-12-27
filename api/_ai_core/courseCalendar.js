/**
 * 미리 만든 하루 코스에서 그날 쉬는 곳·없어진 곳을 뺀다 (2026-12-25, 12-26 에 작게 줄임).
 *
 * 왜: AI 는 코스 번호만 고르고 날짜를 몰랐고, 코드는 요일을 보지 않았다. 월요일에 창덕궁이 손님 플랜에 나갔다.
 *   운영 코스는 Firestore 에서 오므로 자료를 다시 올리지 않아도 여기서 막는다.
 *
 * 하는 일은 셋뿐이다. 남은 곳의 시각·순서·끼니는 건드리지 않는다(여는 시각과 마지막 입장은 아직 보지 않는다).
 *  1) dayCalendar — AI 에게 날짜·요일·그날 쉬는 곳이 든 코스를 알려 준다.
 *  2) settleClosedCourses — 고른 코스에서 쉬는 곳을 빼면 하루가 비는 날만, 그날 다 여는 코스로 바꾼다.
 *  3) withoutClosedStops — 남은 쉬는 곳을 뺀다.
 * 사실은 place-hours.js 만 본다. 후보 코스는 부르는 쪽이 식이로 이미 거른 목록이고, 여기서 넓히지 않는다.
 */
import { addDays, closedReason, isIsoDate, koreanDate, weekdayName } from '../_shared/place-hours.js';

const NOT_A_SIGHT = new Set(['food', 'lodging', 'airport', 'airport_transfer', 'travel']);
export const isSight = (s) => !!s && !NOT_A_SIGHT.has(s.category) && !s.placeholder;
const stopsOf = (block) => (Array.isArray(block?.stops) ? block.stops : []);
const reasonOf = (stop, date) => (stop?.name ? closedReason(stop.name, date) : null); // 식당 칸(이름 없음)은 이 표의 대상이 아니다
const isShut = (stop, date) => ['closed', 'gone'].includes(reasonOf(stop, date)); // 'partly' 는 빼지 않고 안내만 붙인다
const openSights = (block, date) => stopsOf(block).filter((s) => isSight(s) && !isShut(s, date)).length;
/** 쉬는 곳을 빼고도 볼 곳이 둘(원래 하나뿐인 코스는 하나) 남는가 — 고른 코스를 그대로 쓰는 기준이자 AI 에게 금지하지 않는 기준. */
const hasEnough = (block, date) => openSights(block, date) >= Math.min(2, stopsOf(block).filter(isSight).length);
const closedCount = (block, date) => stopsOf(block).filter((s) => reasonOf(s, date) && reasonOf(s, date) !== 'gone').length;

/** n일째 날짜(없으면 null). 날짜 약속(inclusive): 시작일이 Day 1, 마지막 날도 여행에 포함. */
export function tripDate(startDate, dayNumber) {
  const start = koreanDate(startDate);
  return isIsoDate(start) ? addDays(start, dayNumber - 1) : null;
}

/** 그날 못 가는 볼 곳을 뺀 코스. 밥은 빼지 않는다 — 시장은 쉬는 날에도 여는 집이 있어 안내만 붙인다(closedStops.noteClosedPlaces). */
export function withoutClosedStops(block, date) {
  const kept = stopsOf(block).filter((s) => s.category === 'food' ? reasonOf(s, date) !== 'gone' : !isShut(s, date));
  return kept.length === stopsOf(block).length ? block : { ...block, stops: kept };
}

/**
 * AI 메시지용 하루 달력. 날짜가 없으면 null.
 *  not_allowed_block_ids = 쉬는 곳을 빼면 하루가 거의 비는 코스(모든 코스가 그러면 지킬 수 없으니 싣지 않는다)
 *  one_place_closed_block_ids = 쉬는 곳만 빼고 쓸 수 있는 코스 — 다른 날이 더 낫다
 */
export function dayCalendar(startDate, dayNumber, blocks) {
  const date = tripDate(startDate, dayNumber);
  if (!date) return null;
  const ids = (list) => list.map((b) => b.id);
  const bare = ids(blocks.filter((b) => !hasEnough(b, date)));
  const partly = ids(blocks.filter((b) => hasEnough(b, date) && closedCount(b, date) > 0));
  return { day: dayNumber, date, weekday: weekdayName(date),
    ...(bare.length > 0 && bare.length < blocks.length ? { not_allowed_block_ids: bare } : {}),
    ...(partly.length > 0 ? { one_place_closed_block_ids: partly } : {}) };
}

/** 손님의 하루(분) 안에 끝나는 끼니들 — 그 밖의 끼니는 나중에 잘린다. 카페는 끼니로 세지 않는다. */
const mealsWithin = (block, dayMinutes) => stopsOf(block).filter((s) => s.category === 'food' && s.placeholder !== 'verified_cafe')
  .map((s) => ({ slot: s.placeholder || '', from: Number(s.start_time_offset_min) || 0, stay: Number(s.stay_min) || 0 })).filter((m) => m.from + m.stay <= dayMinutes);
/** 같은 끼니인가: 점심·저녁 칸이면 칸으로, 식당 이름만 적혀 칸을 모르면 시작이 한 시간 반 안일 때만. */
const sameMeal = (a, b) => (a.slot && b.slot ? a.slot === b.slot : Math.abs(a.from - b.from) <= 90);
/** 대신 넣는 코스가 끼니를 줄이지 않는가: 원래 먹을 수 있던 끼니가 하나하나 남고, 밥의 수도 줄지 않는다. 하루 전체와 손님의 하루 안 둘 다 본다. */
function keepsMeals(next, mine, dayMinutes) {
  return [Infinity, dayMinutes].every((limit) => {
    const [a, b] = [mealsWithin(next, limit), mealsWithin(mine, limit)];
    return a.length >= b.length && b.every((meal) => a.some((other) => sameMeal(meal, other)));
  });
}

/**
 * 쉬는 곳을 빼면 볼 곳이 거의 안 남는 날만 다른 코스로 바꾼다. 결정적이다(같은 입력 = 같은 답).
 *   볼 곳이 둘 이상 남으면 고른 코스 그대로 → 아니면 같은 도시의 안 쓴 일반 코스 중 볼 곳이 충분한 것(끼니가 줄지 않는 것) → 없으면 그대로.
 *   여권이나 예약이 필요한 코스(DMZ 등)는 고른 코스도 그럴 때만 대신 넣는다 — 그때는 같은 종류를 먼저 고른다.
 * @param {Array<{day:number, block_id:string}>} selections
 * @param {Array<Array<object>>} blocksByDay 날마다 그 도시의 후보(식이로 거른 뒤)
 * @param {{ startDate?: string, skipDays?: Set<number>, dayMinutes?: number, canReplace: (block: object) => boolean, placeKeys: (block: object) => Set<string> }} opts
 *   dayMinutes = 손님의 하루 길이(분): 고른 코스에서 그 안에 끝나던 끼니가 대신 넣는 코스에서도 그 안에 끝나야 한다.
 *   canReplace = 이 손님에게 AI 대신 코드가 골라 줘도 되는 코스인가(거동·글로 적은 부탁은 부르는 쪽이 안다).
 */
export function settleClosedCourses(selections, blocksByDay, { startDate, skipDays = new Set(), dayMinutes = Infinity, canReplace, placeKeys }) {
  const result = selections.map((sel, i) => (blocksByDay[i] || []).find((b) => b.id === sel.block_id));
  return selections.map((sel, i) => {
    const day = Number(sel.day) || i + 1;
    const date = tripDate(startDate, day);
    const mine = result[i];
    if (!mine || skipDays.has(day) || !stopsOf(mine).some((s) => isShut(s, date))) return sel;
    const same = { ...sel, tweak_notes: '' }; // AI 의 설명에 뺀 곳 이름이 남지 않게
    if (hasEnough(mine, date)) return same;
    const others = result.filter((b, j) => j !== i && b);
    const usedIds = new Set(others.map((b) => b.id));
    const usedKeys = new Set(others.flatMap((b) => [...placeKeys(b)]));
    const likes = new Set((mine.best_for || []).map((x) => String(x).toLowerCase()));
    const likeness = (b) => (b.best_for || []).filter((x) => likes.has(String(x).toLowerCase())).length + (b.intensity === mine.intensity ? 1 : 0);
    const next = (blocksByDay[i] || []).filter((b) => b !== mine && (b.block_type || 'city_day') === 'city_day'
      && (mine.passport_required || !b.passport_required) && (mine.requires_advance_booking || !b.requires_advance_booking) && canReplace(b)
      && !usedIds.has(b.id) && ![...placeKeys(b)].some((k) => usedKeys.has(k))
      && hasEnough(b, date) && openSights(b, date) > openSights(mine, date) && keepsMeals(b, mine, dayMinutes))
      .sort((a, b) => Number(!!b.passport_required) - Number(!!a.passport_required) || closedCount(a, date) - closedCount(b, date) || likeness(b) - likeness(a))[0]; // 안정 정렬 — 점수가 같으면 자료 순서
    if (!next) return same;
    result[i] = next;
    return { ...same, block_id: next.id };
  });
}
