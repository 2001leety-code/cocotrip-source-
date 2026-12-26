/**
 * 저장할 일정에서 그날 쉬는 곳·없어진 곳을 없앤다 (2026-12-26).
 *
 * 긴 지시문 경로는 AI 가 곳을 직접 고른다. 예전에는 쉬는 곳이 들어와도 운영자 경고만 남기고 그대로 저장했다.
 * 미리 만든 코스는 courseCalendar.js 가 먼저 거르므로 여기서는 할 일이 없다(같은 규칙으로 한 번 더 본다).
 *
 * 1) fixClosedStops — 길찾기 **전에** 고친다(이동 안내와 시각은 고친 순서로 계산된다).
 * 2) fitStaysToClosing — 길찾기 뒤, 문 닫은 뒤까지 머무는 시간을 줄인다.
 * 3) warnClosedStops — 마지막 확인과 운영자 경고.
 */
import { closedReason, isHolidayKnown } from '../_shared/place-hours.js';
import { matchFoodPlaceholder, restaurantsForGuest } from './blockMode.js';
import { haversineKm, hhmmToMin } from './constants.js';
import { isSight, lastEntryMin, stayUntilClose, stopWindow, tripDate } from './courseCalendar.js';
import { applyFoodRowToStop } from './revisitPolicy.js';
import { normalizeRegionKey } from './responseValidator.js';

const NOT_A_PLACE = new Set(['lodging', 'airport', 'airport_transfer', 'travel']);
const SWAP_MAX_KM = 8; // 이보다 멀면 다른 날로 옮기지 않는다(그날 동선이 갈라진다)
const DINNER_FROM = 17 * 60;
const FULL_DAY_STAY = 180;
const SHORTEST_STAY = 20; // 이보다 짧게는 줄이지 않는다(들렀다고 할 수 없다)

const daysOf = (itinerary) => (Array.isArray(itinerary?.days) ? itinerary.days : []);
const stopsOf = (day) => (Array.isArray(day?.stops) ? day.stops : []);
// 저장된 일정의 이름 칸은 신·구 두 벌이다(.claude/rules/planner-schema.md). 어느 칸에 적혔든 아는 곳이면 본다.
const namesOf = (stop) => ['name', 'name_ko', 'display_name', 'name_en'].map((f) => stop?.[f]).filter((n) => typeof n === 'string' && n);
/** 손님이 고른 날짜가 먼저다 — 모델이 적은 날짜는 그것이 없을 때만 쓴다. */
const dateOf = (day, i, startDate) => tripDate(startDate, Number(day?.day) || i + 1) || tripDate(day?.date, 1);

/** 이 stop 에 그날 못 가는 까닭('closed'|'gone'|null). */
export function stopClosedReason(stop, date) {
  if (!stop || NOT_A_PLACE.has(stop.category)) return null;
  return namesOf(stop).map((name) => closedReason(name, date)).find(Boolean) || null;
}

const LEFT_OUT = {
  ko: (name) => `${name}은(는) 이날 문을 열지 않아 일정에서 뺐습니다.`,
  en: (name) => `${name} is not open on this date, so we left it out.`,
  ja: (name) => `${name}はこの日は営業していないため、日程から外しました。`,
  zh: (name) => `${name}当天不开放，因此未列入行程。`,
};

/** 그 시각에 그날 들어갈 수 있는가. */
const fitsSlot = (stop, date, start) => {
  if (stopClosedReason(stop, date)) return false;
  const win = stopWindow(stop, date);
  return !win || (start >= win.open && start <= win.last);
};
const resetRoute = (stop) => { if (stop) { delete stop.transit_from_prev; delete stop.travelFromPrev; } };

/** 같은 도시의 다른 날에 있는 가까운 볼 곳과 자리를 바꾼다 — 두 곳 다 여는 날이 될 때만. 손님이 부탁한 곳을 살린다. */
function swapDay(days, dates, i, k) {
  const stop = days[i].stops[k];
  const city = String(days[i].city || '').toLowerCase();
  const options = days.flatMap((day, j) => (j === i || String(day.city || '').toLowerCase() !== city ? [] : stopsOf(day).flatMap((other, m) => {
    const km = haversineKm(stop, other);
    return isSight(other) && !other.reservation_required && km !== null && km <= SWAP_MAX_KM
      && fitsSlot(stop, dates[j], hhmmToMin(other.start_time)) && fitsSlot(other, dates[i], hhmmToMin(stop.start_time)) ? [{ j, m, km }] : [];
  })));
  const best = options.sort((a, b) => a.km - b.km)[0];
  if (!best) return false;
  const other = days[best.j].stops[best.m];
  const slot = ({ start_time, order }) => ({ start_time, order });
  const [mine, theirs] = [slot(stop), slot(other)];
  Object.assign(stop, theirs);
  Object.assign(other, mine);
  days[i].stops[k] = other;
  days[best.j].stops[best.m] = stop;
  for (const [day, at] of [[days[i], k], [days[best.j], best.m]]) {
    delete day.stops[at].end_time;
    resetRoute(day.stops[at]);
    resetRoute(day.stops[at + 1]);
  }
  return true;
}

/**
 * 쉬는 곳을 고친다: 볼 곳은 여는 날과 맞바꾸고, 안 되면 빼고 손님에게 까닭을 적는다. 식사 자리는 같은 도시의 식당으로 바꾼다(식이 조건 그대로).
 *   바꿔 넣는 식당은 처음 고를 때와 같은 손님 조건을 지킨다(guestText = 손님이 쓴 글, avoidNames = 빼 달라고 한 이름).
 * @returns {Array<{day: number, date: string|null, stop: string, reason: string, action: 'moved'|'replaced'|'removed'}>}
 */
export function fixClosedStops(itinerary, { startDate, area, language = 'en', dietPrefs = [], foodIndex = [], guestText = '', avoidNames = [] } = {}) {
  const days = daysOf(itinerary);
  const dates = days.map((day, i) => dateOf(day, i, startDate));
  days.forEach((day, i) => { if (dates[i] && day.date !== dates[i]) day.date = dates[i]; }); // 길찾기가 마지막 입장을 이 날짜로 본다
  const allowed = restaurantsForGuest(foodIndex, guestText, avoidNames);
  const fixed = [];
  days.forEach((day, i) => {
    for (let k = 0; k < stopsOf(day).length; k++) {
      const stop = day.stops[k];
      const reason = stopClosedReason(stop, dates[i]);
      if (!reason) continue;
      const name = stop.display_name || namesOf(stop)[0];
      const record = (action) => fixed.push({ day: Number(day.day) || i + 1, date: dates[i], stop: name, reason, action });
      if (stop.category === 'food') {
        const used = new Set(days.flatMap(stopsOf).flatMap(namesOf));
        const city = normalizeRegionKey(day.city || '') || normalizeRegionKey(area || '');
        const row = matchFoodPlaceholder({ placeholder: hhmmToMin(stop.start_time) >= DINNER_FROM ? 'verified_dinner' : 'verified_lunch', lat: stop.lat, lng: stop.lng },
          allowed, city, dietPrefs, used);
        if (row && !row.revisit && !used.has(row.name) && !closedReason(row.name, dates[i])) {
          applyFoodRowToStop(stop, row, { diets: dietPrefs.map((d) => String(d).toLowerCase()), language });
          resetRoute(stop);
          resetRoute(day.stops[k + 1]);
          record('replaced');
          continue;
        }
      } else if (reason === 'closed' && swapDay(days, dates, i, k)) { record('moved'); continue; }
      day.stops.splice(k, 1);
      resetRoute(day.stops[k]);
      day.stops.forEach((s, n) => { if (typeof s.order === 'number') s.order = n + 1; });
      const near = [day.stops[k], day.stops[k - 1]].find((s) => s && !NOT_A_PLACE.has(s.category));
      if (near) near.tip = [near.tip, (LEFT_OUT[language] || LEFT_OUT.en)(name)].filter(Boolean).join(' ');
      record('removed');
      k--;
    }
  });
  if (fixed.length > 0) {
    warn(itinerary, 'closed_stop_fixed', 'high', fixed, `쉬거나 없어진 곳 ${fixed.length}건을 고쳤습니다: ${fixed.map((f) => `Day${f.day} ${f.stop}(${f.reason}, ${f.action})`).join(', ')}`);
  }
  return fixed;
}

/** 문 닫은 뒤까지 머무는 일정이 없게 머무는 시간을 줄인다(길찾기로 시각이 정해진 뒤). */
export function fitStaysToClosing(itinerary, startDate) {
  daysOf(itinerary).forEach((day, i) => {
    for (const stop of stopsOf(day)) {
      const start = hhmmToMin(stop?.start_time);
      if (start < 0 || !stop.stay_min || NOT_A_PLACE.has(stop.category)) continue;
      const stay = stayUntilClose(stop, dateOf(day, i, startDate), start);
      if (stay >= SHORTEST_STAY && stay < Number(stop.stay_min)) { stop.stay_min = stay; delete stop.end_time; } // end_time 은 backfillStopEndTimes 가 다시 채운다
    }
  });
}

function warn(itinerary, kind, severity, items, message) {
  itinerary.quality_warnings = (itinerary.quality_warnings || []).filter((w) => w.kind !== kind);
  itinerary.quality_warnings.push({ kind, type: kind, severity, count: items.length, items, message });
}

/**
 * 마지막 확인: 그날 쉬는 곳이 남았는지, 볼 곳이 하나도 없거나 하나뿐인 가운데 날이 있는지, 공휴일을 아직 모르는 날짜인지 운영자 경고로 적는다(막지 않는다).
 * @returns {Array<{day: number, date: string|null, stop: string, reason: string}>} 남은 쉬는 곳
 */
export function warnClosedStops(itinerary, startDate) {
  const days = daysOf(itinerary);
  const dates = days.map((day, i) => dateOf(day, i, startDate));
  const dayNo = (day, i) => Number(day.day) || i + 1;
  const found = days.flatMap((day, i) => stopsOf(day).flatMap((s) => {
    const reason = stopClosedReason(s, dates[i]);
    return reason ? [{ day: dayNo(day, i), date: dates[i], stop: s.name || s.name_ko, reason }] : [];
  }));
  if (found.length > 0) {
    warn(itinerary, 'stop_closed_on_date', 'high', found, `그날 쉬거나 없어진 곳 ${found.length}건: ${found.map((f) => `Day${f.day} ${f.stop}(${f.reason})`).join(', ')}`);
  }
  const late = days.flatMap((day, i) => stopsOf(day).flatMap((s) => (hhmmToMin(s?.start_time) > lastEntryMin(s, dates[i]) ? [{ day: dayNo(day, i), date: dates[i], stop: namesOf(s)[0] }] : [])));
  if (late.length > 0) warn(itinerary, 'stop_after_last_entry', 'high', late, `마지막 입장이 지난 뒤 닿는 곳 ${late.length}건: ${late.map((l) => `Day${l.day} ${l.stop}`).join(', ')}`);
  const empty = days.flatMap((day, i) => (i > 0 && i < days.length - 1 && !stopsOf(day).some(isSight) ? [{ day: dayNo(day, i), date: dates[i] }] : []));
  if (empty.length > 0) warn(itinerary, 'day_without_sight', 'high', empty, `볼 곳이 하나도 없는 날: ${empty.map((e) => `Day${e.day}`).join(', ')}`);
  // 겹치거나 닫힌 곳을 빼서 볼 곳이 하나만 남은 가운데 날(등산·섬처럼 오래 머무는 곳은 하나로도 하루다).
  const thin = days.flatMap((day, i) => {
    const sights = i > 0 && i < days.length - 1 ? stopsOf(day).filter(isSight) : [];
    return sights.length === 1 && (Number(sights[0].stay_min) || 0) < FULL_DAY_STAY ? [{ day: dayNo(day, i), date: dates[i], stop: sights[0].name || sights[0].name_ko }] : [];
  });
  if (thin.length > 0) warn(itinerary, 'thin_day', 'medium', thin, `볼 곳이 하나뿐인 날(곳을 더할지 확인): ${thin.map((t) => `Day${t.day} ${t.stop}`).join(', ')}`);
  const unknown = days.flatMap((day, i) => (dates[i] && !isHolidayKnown(dates[i]) ? [{ day: dayNo(day, i), date: dates[i] }] : []));
  if (unknown.length > 0) {
    warn(itinerary, 'holiday_unknown', 'medium', unknown, `공휴일 표가 끝난 뒤의 날짜라 쉬는 날을 다 알지 못합니다: ${unknown[0].date}부터 ${unknown.length}일`);
  }
  return found;
}
