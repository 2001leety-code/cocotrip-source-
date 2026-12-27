/**
 * AI 가 직접 고른 일정(긴 지시문 경로)에서 그날 쉬는 곳·없어진 곳을 없앤다 (2026-12-26).
 *
 * 예전에는 쉬는 곳이 들어와도 그대로 저장했다. 미리 만든 코스는 courseCalendar.js 가 먼저 뺀다(같은 규칙으로 한 번 더 본다).
 *  1) fixClosedStops — 길찾기 **전에** 빼고, 옆 stop 의 안내에 까닭을 적는다. 다른 날로 옮기지는 않는다(여는 시각과 예약을 아직 모른다).
 *  2) warnClosedStops — 저장 전 마지막 확인. 남은 것은 운영자에게 알린다(막지 않는다).
 * 여는 시각과 마지막 입장은 아직 보지 않는다.
 */
import { closedReason, closedWithin, isHolidayKnown, placeEntry } from '../_shared/place-hours.js';
import { isSight, tripDate } from './courseCalendar.js';

const NOT_A_PLACE = new Set(['lodging', 'airport', 'airport_transfer', 'travel']);

const daysOf = (itinerary) => (Array.isArray(itinerary?.days) ? itinerary.days : []);
const stopsOf = (day) => (Array.isArray(day?.stops) ? day.stops : []);
// 저장된 일정의 이름 칸은 신·구 두 벌이다(.claude/rules/planner-schema.md). 어느 칸에 적혔든 아는 곳이면 본다.
const namesOf = (stop) => ['name', 'name_ko', 'display_name', 'name_en'].map((f) => stop?.[f]).filter((n) => typeof n === 'string' && n);
/** 손님이 고른 날짜가 먼저다 — 모델이 적은 날짜는 그것이 없을 때만 쓴다. */
const dateOf = (day, i, startDate) => tripDate(startDate, Number(day?.day) || i + 1) || tripDate(day?.date, 1);

/** 이 stop 에 그날 못 가는 까닭('closed'|'gone'|'partly'|null). */
export function stopClosedReason(stop, date) {
  if (!stop || NOT_A_PLACE.has(stop.category)) return null;
  const reasons = namesOf(stop).map((name) => closedReason(name, date)).filter(Boolean);
  return reasons.find((r) => r !== 'partly') || reasons[0] || null;
}

const LEFT_OUT = {
  ko: (name) => `${name}은(는) 이날 문을 열지 않아 일정에서 뺐습니다.`,
  en: (name) => `${name} is not open on this date, so we left it out.`,
  ja: (name) => `${name}はこの日は営業していないため、日程から外しました。`,
  zh: (name) => `${name}当天不开放，因此未列入行程。`,
};
const FOOD_CLOSED = {
  ko: '이날은 쉬는 날이라 닫은 가게가 많을 수 있어요. 가기 전에 확인하거나 가까운 다른 식당을 골라 주세요.',
  en: 'Many shops here may be closed on this date. Please check before you go, or pick another restaurant nearby.',
  ja: 'この日は定休日のため、閉まっているお店が多いかもしれません。行く前に確認するか、近くの別のお店をお選びください。',
  zh: '这一天是休息日，许多店铺可能不营业。请先确认，或选择附近的其他餐厅。',
};
const PARTLY_CLOSED = {
  ko: '이날은 이곳의 일부가 쉬는 날이에요. 가기 전에 확인해 주세요.',
  en: 'Part of this stop is closed on this date. Please check before you go.',
  ja: 'この日は、ここの一部がお休みです。行く前にご確認ください。',
  zh: '这一天此处有部分地点不开放，请先确认。',
};
/** 가게 하나로 된 밥집이 쉬는 날. 다른 식당을 코드가 고르지 않는다(식이와 부탁을 모른다). */
const SHOP_CLOSED = {
  ko: '이날은 쉬는 날이에요. 가까운 다른 식당을 골라 주세요.',
  en: 'This place is closed on this date. Please pick another restaurant nearby.',
  ja: 'この日は定休日です。近くの別のお店をお選びください。',
  zh: '这一天休息，请选择附近的其他餐厅。',
};
/** 이어 쓴 이름에 쉬는 곳이 들었을 때 — 어디가 쉬는지 이름을 적는다. */
const ONE_CLOSED = {
  ko: (names) => `${names}은(는) 이날 문을 열지 않아요. 가기 전에 확인해 주세요.`,
  en: (names) => `${names}: not open on this date. Please check before you go.`,
  ja: (names) => `${names}はこの日は営業していません。行く前にご確認ください。`,
  zh: (names) => `${names}这一天不开放，请先确认。`,
};
const isMarket = (place) => Boolean(place) && (Boolean(place.rule.street) || /(?:시장|청년몰)(?:\s*\+|$)/.test(place.name));
const forgetLeg = (stop) => { if (stop) { delete stop.transit_from_prev; delete stop.travelFromPrev; } }; // 앞 자리가 바뀌면 거기서 오던 이동 안내도 틀리다
const addTip = (stop, text) => { if (!String(stop.tip || '').includes(text)) stop.tip = [stop.tip, text].filter(Boolean).join(' '); };

/**
 * 하루에 하나뿐인 볼 곳이 쉬면 그 자리를 비우지 않고 자유 시간으로 둔다 — 빈 하루도, 닫힌 문 앞도 만들지 않는다.
 * 위치는 넣지 않는다: 어디가 갈 만한지 짐작하지 않는다. 이름에 날짜를 넣어 다른 날의 자유 시간과 겹치지 않게 하고, 장소 검색을 타지 않게 분류를 activity 로 둔다.
 */
const FREE_TIME = {
  ko: { name: (m, d) => `${m}월 ${d}일 자유 시간`, undated: (n) => `${n}일째 자유 시간`, why: (name) => `${name}은(는) 이날 문을 열지 않아 자유 시간으로 두었습니다.` },
  en: { name: (m, d) => `Free time (${m}/${d})`, undated: (n) => `Free time (Day ${n})`, why: (name) => `${name} is not open on this date, so this is free time.` },
  ja: { name: (m, d) => `${m}月${d}日の自由時間`, undated: (n) => `${n}日目の自由時間`, why: (name) => `${name}はこの日は営業していないため、自由時間にしました。` },
  zh: { name: (m, d) => `${m}月${d}日自由活动`, undated: (n) => `第${n}天自由活动`, why: (name) => `${name}当天不开放，因此安排为自由活动。` },
};
function freeTime(stop, date, dayNumber, language) {
  const words = FREE_TIME[language] || FREE_TIME.en;
  const named = (w) => (date ? w.name(Number(date.slice(5, 7)), Number(date.slice(8))) : w.undated(dayNumber));
  return { ...(stop.order === undefined ? {} : { order: stop.order }), start_time: stop.start_time, category: 'activity', stay_min: stop.stay_min,
    name: named(FREE_TIME.ko), display_name: named(words), tip: words.why(stop.display_name || stop.name_en || namesOf(stop)[0]),
    entry_fee_krw: 0, reservation_required: false };
}

/** 빼지 않고 알리기만 하는 것: 이어 쓴 이름에 든 쉬는 곳, 길은 열린 시장, 쉬는 날의 밥집. */
export function noteClosedPlaces(stops, date, language) {
  for (const stop of stops) {
    const reason = stopClosedReason(stop, date);
    if (reason !== 'partly' && !(stop?.category === 'food' && reason === 'closed')) continue;
    const place = namesOf(stop).map(placeEntry).find(Boolean);
    const inside = [...new Set(namesOf(stop).flatMap((name) => closedWithin(name, date)))].join(', ');
    const text = place ? (stop.category !== 'food' ? PARTLY_CLOSED : isMarket(place) ? FOOD_CLOSED : SHOP_CLOSED) : inside ? ONE_CLOSED : PARTLY_CLOSED;
    const words = text[language] || text.en;
    addTip(stop, typeof words === 'function' ? words(inside) : words);
  }
}

/**
 * 쉬는 볼 곳과 없어진 식당을 빼고 손님에게 까닭을 적는다. 그날 하나뿐인 볼 곳이면 자유 시간으로 바꾼다. 쉬는 날의 밥 자리에는 안내만 붙인다.
 * 손님이 고른 날짜를 알면 날마다의 날짜도 그것으로 맞춘다(모델이 틀리게 적으면 쉬는 날 계산과 화면, 교통 시간표가 갈라진다).
 * @returns {Array<{day: number, date: string|null, stop: string, reason: string}>}
 */
export function fixClosedStops(itinerary, { startDate, language = 'en' } = {}) {
  const days = daysOf(itinerary);
  const dates = days.map((day, i) => dateOf(day, i, startDate));
  const fixed = [];
  days.forEach((day, i) => {
    if (day && dates[i] && tripDate(startDate, 1)) day.date = dates[i];
    noteClosedPlaces(stopsOf(day), dates[i], language);
    const notes = []; // 뺀 자리와 까닭 — 다 뺀 뒤에 붙인다(곧 빠질 곳에 적으면 사라진다)
    for (let k = 0; k < stopsOf(day).length; k++) {
      const stop = day.stops[k];
      const reason = stopClosedReason(stop, dates[i]);
      if (!reason || reason === 'partly' || (stop.category === 'food' && reason === 'closed')) continue;
      const name = stop.display_name || namesOf(stop)[0];
      fixed.push({ day: Number(day.day) || i + 1, date: dates[i], stop: name, reason });
      if (isSight(stop) && day.stops.filter(isSight).length === 1) { day.stops[k] = freeTime(stop, dates[i], i + 1, language); forgetLeg(day.stops[k + 1]); continue; }
      day.stops.splice(k, 1);
      forgetLeg(day.stops[k]);
      day.stops.forEach((s, n) => { if (typeof s?.order === 'number') s.order = n + 1; });
      notes.push([k, (LEFT_OUT[language] || LEFT_OUT.en)(name)]);
      k--;
    }
    for (const [k, text] of notes) {
      const beside = [day.stops[k], day.stops[k - 1]].filter((s) => s && !NOT_A_PLACE.has(s.category));
      const near = beside.find((s) => s.category !== 'food') || beside[0]; // 식당 안내는 뒤에서 식이 검사가 다시 쓴다
      if (near) addTip(near, text);
    }
  });
  if (fixed.length > 0) {
    warn(itinerary, 'closed_stop_fixed', 'high', fixed, `쉬거나 없어진 곳 ${fixed.length}건을 뺐습니다: ${fixed.map((f) => `Day${f.day} ${f.stop}(${f.reason})`).join(', ')}`);
  }
  return fixed;
}

function warn(itinerary, kind, severity, items, message) {
  itinerary.quality_warnings = (itinerary.quality_warnings || []).filter((w) => w.kind !== kind);
  itinerary.quality_warnings.push({ kind, type: kind, severity, count: items.length, items, message });
}

/**
 * 마지막 확인: 그날 쉬는 곳이 남았는지, 볼 곳이 하나도 없는 가운데 날이 있는지, 공휴일을 아직 모르는 날짜인지 운영자 경고로 적는다(막지 않는다).
 * @returns {Array<{day: number, date: string|null, stop: string, reason: string}>} 남은 쉬는 곳
 */
export function warnClosedStops(itinerary, startDate) {
  const days = daysOf(itinerary);
  const dates = days.map((day, i) => dateOf(day, i, startDate));
  const dayNo = (day, i) => Number(day.day) || i + 1;
  const found = days.flatMap((day, i) => stopsOf(day).flatMap((s) => {
    const reason = stopClosedReason(s, dates[i]);
    return reason ? [{ day: dayNo(day, i), date: dates[i], stop: namesOf(s)[0], reason }] : [];
  }));
  if (found.length > 0) {
    warn(itinerary, 'stop_closed_on_date', 'high', found, `그날 쉬거나 없어진 곳 ${found.length}건: ${found.map((f) => `Day${f.day} ${f.stop}(${f.reason})`).join(', ')}`);
  }
  const empty = days.flatMap((day, i) => (i > 0 && i < days.length - 1 && !stopsOf(day).some(isSight) ? [{ day: dayNo(day, i), date: dates[i] }] : []));
  if (empty.length > 0) warn(itinerary, 'day_without_sight', 'high', empty, `볼 곳이 하나도 없는 날: ${empty.map((e) => `Day${e.day}`).join(', ')}`);
  const unknown = days.flatMap((day, i) => (dates[i] && !isHolidayKnown(dates[i]) ? [{ day: dayNo(day, i), date: dates[i] }] : []));
  if (unknown.length > 0) {
    warn(itinerary, 'holiday_unknown', 'medium', unknown, `공휴일 표가 끝난 뒤의 날짜라 쉬는 날을 다 알지 못합니다: ${unknown[0].date}부터 ${unknown.length}일`);
  }
  return found;
}
