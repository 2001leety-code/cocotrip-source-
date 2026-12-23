/** Shared public-view contract. Unknown keys are omitted at every nesting level.
 * Pure/browser-safe: no database, environment, or network access.
 * Known private-string filtering supplements the schema; it cannot detect paraphrases.
 *
 * 2026-12-24: 모델이 손님의 식이와 요청을 읽고 쓴 글은 누구의 일정이든 공개 사본에 싣지 않는다(제목·날짜 주제·팁·설명·메모·
 *   추천 메뉴·추천 식당 묶음·식이 표시). 식이인지 알아맞히려 들면 새는 말과 지워지는 길이 번갈아 나왔다 → 아무것도 가리지 않는다.
 *   이동·시각·길 안내 칸은 전과 같다. 공항 도착 단계와 도시 이동 안내 문장만은 모델이 쓰므로, 일정에 저장된 칸으로 만든 정해진 글로 바꾼다. 손님 본인이 보는 화면은 이 함수를 거치지 않는다.
 */
import { defaultArrivalSteps } from '../../api/_shared/arrival-default-steps.js';
import { canonicalCityDisplayName, resolveUiCityKey } from '../../api/_shared/cityResolver.js';
import { hiddenEatingPlace, itineraryForGuest } from '../../api/_shared/diet-dishes.js';
import { departureBreakfastNote, hasBreakfastNote, stripBreakfastNoteText } from './departureBreakfastNote.js';
import { departureMealNote, hasDepartureMealNote, stripDepartureMealNoteText } from './departureMealNote.js';
import { arrivalRestNote, hasArrivalRestNote, stripArrivalRestText } from './arrivalRestNote.js';
import { revisitNote, stripRevisitNote } from './revisitNote.js';
import { strictHHMMToMin, REST_DAY_LATE_ARRIVAL_MIN } from './arrivalRestRules.js';

const S = 'string';
const N = 'number';
const B = 'boolean';
const texts = [S];
const xy = { x: N, y: N };
const trainTimes = { first: S, last: S, firstDest: S, lastDest: S };
const stationInfo = {
  stationName: S, address: S, phone: S, lostCenterPhone: S,
  hasElevator: B, hasWheelchairLift: B, hasRestroom: B,
  transferLines: [{ lineKo: S, lineEn: S, lineKoJa: S, lineKoZh: S, stationID: N }],
};
const summaryTransit = {
  method: S, est_min: N, est_fare_krw: N, transfers: N, total_walk_m: N,
  source: S, _downgraded_from: S, _odsay_failed: B, _stale: B, _failed: B,
};
const detailStep = {
  mode: S, description: S, duration: N, line: S, lineKo: S, lineEn: S,
  subwayCode: N, fromStationID: N, toStationID: N,
  fromStationInfo: stationInfo, toStationInfo: stationInfo,
  fromTimetable: { up: trainTimes, down: trainTimes },
  from: S, fromRoman: S, to: S, toRoman: S, way: S, wayRoman: S,
  fromExit: S, toExit: S, fromExitCoord: xy, toExitCoord: xy,
  stationCount: N, intervalMin: N, passStops: texts,
  busNo: S, busType: S, fromArs: S, toArs: S, fromCoord: xy, toCoord: xy,
  distance: N, lineJa: S, lineZh: S, fromJa: S, fromZh: S,
  toJa: S, toZh: S, wayJa: S, wayZh: S, busTypeJa: S, busTypeZh: S,
  path: 'coordinates', routeColor: S, fromPoint: { lat: N, lng: N, name: S },
};
const publicTransit = {
  method: S, instruction: S, instruction_en: S,
  est_min: N, est_fare_krw: N, transfers: N, total_walk_m: N,
  source: S, _downgraded_from: S, _odsay_failed: B, _stale: B, _failed: B,
  from_label: S, first_station: S, last_station: S,
  step_by_step: texts, steps_detail: [detailStep],
};
const activityMeta = {
  activity_type: S, difficulty: S, elevation_gain_m: N, distance_km: N,
  estimated_duration_min: N, hazards: texts, recommended_gear: texts,
  unsuitable_for: texts, requires_advance_booking: B,
};
const inputSchema = {
  language: S, area: S, regions: texts, destination: S,
  startDate: S, endDate: S, nights: N, adults: N, pax: N, children: N,
  tour_start_time: S, tourStartTime: S,
  // 2026-10-26: 휴식 카드 판정용 boolean 만 공개(도착 시각 원값은 비공개 — 아래 projectPublicPlan 에서 옛 플랜만 파생).
  arrival_rest_day: B,
};
const stopSchema = {
  order: N, start_time: S, end_time: S, stay_min: N, category: S,
  name: S, name_ko: S, name_en: S, display_name: S, address: S, address_en: S,
  lat: N, lng: N, naverMapUrl: S, googleMapsUrl: S,
  entry_fee_krw: N,
  reservation_required: B, reservation_url: S, reservation_phone: S,
  verified: B, _no_place: B,
  revisit: B, // 2026-10-24 검증 식당 재방문 정책 — 안내 문구(revisit_note)는 projectStop 이 보는 사람 언어로
};
const genericStay = { ko: '숙소', en: 'Stay', ja: '宿泊先', zh: '住宿' };
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStay = (stop) => isRecord(stop) && /^(lodging|hotel|accommodation)$/i.test(String(stop.category || ''));

function normalized(value) {
  try { return decodeURIComponent(value).trim().toLowerCase(); }
  catch { return value.trim().toLowerCase(); }
}

function privateTerms(plan) {
  const terms = new Set();
  const add = (value) => {
    if (typeof value === 'string') {
      const term = normalized(value);
      if (term.length >= 2 && !Object.values(genericStay).some((label) => normalized(label) === term)) terms.add(term);
    } else if (Array.isArray(value)) {
      value.forEach(add);
    } else if (isRecord(value)) {
      Object.values(value).forEach(add);
    }
  };
  const addNamed = (record, names) => {
    if (isRecord(record)) names.forEach((name) => add(record[name]));
  };
  addNamed(plan, ['uid', 'verifiedHistoryUid', 'guestEmail', 'guestName', 'accessToken', 'regenerationToken']);
  // 요청 글은 넣지 않는다: 글 칸은 싣지 않고, 짧은 요청("할랄")이 그 낱말이 든 길 안내와 장소 이름을 지웠다.
  addNamed(plan?.input, ['guestName', 'guestEmail', 'hotel_address', 'hotelByCity', 'recommended_zone_address']);
  const addStay = (stay) => {
    if (typeof stay === 'string') add(stay);
    else addNamed(stay, ['name', 'name_ko', 'name_en', 'display_name', 'hotel_name', 'address', 'address_en']);
  };
  for (const day of Array.isArray(plan?.itinerary?.days) ? plan.itinerary.days : []) {
    addStay(day.lodging);
    for (const stop of Array.isArray(day.stops) ? day.stops : []) {
      if (isStay(stop)) addStay(stop);
    }
  }
  return Array.from(terms);
}

function project(value, schema, terms) {
  if (schema === S) {
    if (typeof value !== 'string') return undefined;
    const text = normalized(value);
    return terms.some((term) => text.includes(term)) ? undefined : value;
  }
  if (schema === N) return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  if (schema === B) return typeof value === 'boolean' ? value : undefined;
  if (schema === 'coordinates') {
    if (!Array.isArray(value)) return undefined;
    // Firestore routes use flat coordinates; retain the older paired shape too.
    if (value.length % 2 === 0 && value.every((n) => typeof n === 'number' && Number.isFinite(n))) return value.slice();
    return value.filter((point) => Array.isArray(point) && point.length === 2 && point.every((n) => typeof n === 'number' && Number.isFinite(n)))
      .map((point) => [point[0], point[1]]);
  }
  if (Array.isArray(schema)) {
    if (!Array.isArray(value)) return undefined;
    return value.map((item) => project(item, schema[0], terms)).filter((item) => item !== undefined);
  }
  if (!isRecord(value)) return undefined;
  const result = {};
  for (const key of Object.keys(schema)) {
    const item = project(value[key], schema[key], terms);
    if (item !== undefined) result[key] = item;
  }
  return result;
}

function assign(result, key, value) {
  if (value !== undefined) result[key] = value;
}

function projectTravel(value, privateEndpoint, terms) {
  if (!isRecord(value)) return undefined;
  // Legacy travelFromPrev can use the direct TransitFromPrev shape.
  const result = project(value, privateEndpoint ? summaryTransit : publicTransit, terms);
  const legacy = value.transitOptions?.publicTransit;
  if (isRecord(legacy)) {
    if (privateEndpoint) {
      // Keep the legacy wrapper so existing consumers can still display timing.
      result.transitOptions = { publicTransit: project(legacy,
        { method: S, duration: N, fare: N, transfers: N }, terms) };
    } else {
      result.transitOptions = { publicTransit: project(legacy, {
        method: S, duration: N, fare: N, transfers: N,
        steps: [{ mode: S, description: S }],
      }, terms) };
    }
  }
  return result;
}

function projectStop(stop, privateEndpoint, language, terms) {
  if (!isRecord(stop)) return undefined;
  if (isStay(stop)) {
    const result = project(stop, { order: N, start_time: S, end_time: S, stay_min: N }, terms);
    result.category = 'lodging';
    result.name = genericStay[language] || genericStay.en;
    result.display_name = result.name;
    // 2026-10-24: 숙소 tip 원문(호텔 고유 메모)은 비공개 그대로 — 백엔드가 붙인 출국일 조식 안내만 공개.
    //   문구는 저장값이 아니라 보는 사람 언어의 고정 문구(언어 전환 재투영에서 원문 언어로 되돌아가지 않게).
    //   breakfast_note 도 남겨 재투영해도 같은 결과(멱등).
    // 2026-10-26: 도착 휴식일 안내도 같은 방식(보는 사람 언어 고정 문구) — 둘 다 있으면 도착 안내 → 조식 안내 순서로 공백 연결.
    const notes = [];
    if (hasArrivalRestNote(stop)) {
      result.arrival_rest_note = arrivalRestNote(language);
      notes.push(result.arrival_rest_note);
    }
    if (hasBreakfastNote(stop)) {
      result.breakfast_note = departureBreakfastNote(language);
      notes.push(result.breakfast_note);
    }
    // 2026-11-02 (PR3 결정 ③): 1일 출국일 공항 식사 안내 — 같은 방식(보는 사람 언어 고정 문구).
    if (hasDepartureMealNote(stop)) {
      result.departure_meal_roles = (Array.isArray(stop.departure_meal_roles) ? stop.departure_meal_roles : []).filter((r) => r === 'lunch' || r === 'dinner');
      result.departure_meal_note = departureMealNote(language, result.departure_meal_roles);
      notes.push(result.departure_meal_note);
    }
    if (notes.length) result.tip = notes.join(' ');
    return result;
  }
  const result = project(stop._no_place === true ? hiddenEatingPlace(stop, language, { publicCopy: true }) : stop, stopSchema, terms);
  // 2026-10-24 재방문 안내: 보는 사람 언어 고정 문장만(저장된 팁은 싣지 않는다).
  if (stop.revisit === true && stop.category === 'food') {
    const note = revisitNote(language);
    result.revisit_note = note;
    result.tip = note;
  }
  // 2026-10-26: 숙소가 아닌 stop(블록모드 출국일 공항/이동 stop 등)에 붙은 휴식·조식 안내 — 표식이 있으면 저장 언어
  //   문장을 떼고 보는 사람 언어 고정 문구로(숙소 분기와 같은 순서: 도착 휴식 → 조식). 표식 필드도 남겨 재투영 멱등.
  {
    const rest = hasArrivalRestNote(stop);
    const breakfast = hasBreakfastNote(stop);
    const depMeal = hasDepartureMealNote(stop); // 2026-11-02 PR3 결정 ③ — 공항 stop 에 붙는 공항 식사 안내
    if (rest || breakfast || depMeal) {
      let body = stripDepartureMealNoteText(stripBreakfastNoteText(stripArrivalRestText(typeof result.tip === 'string' ? result.tip : '', stop.arrival_rest_note), stop.breakfast_note), stop.departure_meal_note);
      if (rest) { result.arrival_rest_note = arrivalRestNote(language); body = body ? `${body} ${result.arrival_rest_note}` : result.arrival_rest_note; }
      if (breakfast) { result.breakfast_note = departureBreakfastNote(language); body = body ? `${body} ${result.breakfast_note}` : result.breakfast_note; }
      if (depMeal) { result.departure_meal_roles = (Array.isArray(stop.departure_meal_roles) ? stop.departure_meal_roles : []).filter((r) => r === 'lunch' || r === 'dinner');
      result.departure_meal_note = departureMealNote(language, result.departure_meal_roles); body = body ? `${body} ${result.departure_meal_note}` : result.departure_meal_note; }
      result.tip = body;
    }
  }
  assign(result, 'transit_from_prev', projectTravel(stop.transit_from_prev, privateEndpoint, terms));
  assign(result, 'travelFromPrev', projectTravel(stop.travelFromPrev, privateEndpoint, terms));
  return result;
}

/** 도시 사이 이동 문장을 저장된 칸으로만 만든다(모델이 쓴 문장은 싣지 않는다). 예: "서울역 → 부산역, KTX" */
function intercityLine(transit, day, previousDay, language) {
  const cityName = (city) => { const key = resolveUiCityKey(city); return key ? canonicalCityDisplayName(key, language).replace(/^[a-z]/, (c) => c.toUpperCase()) : undefined; };
  const from = transit.from_station || transit.from_city_display || transit.from_city || cityName(previousDay?.city);
  const to = transit.to_station || transit.to_city_display || transit.to_city || cityName(day.city);
  const by = transit.method || transit.mode;
  return [from && to ? `${from} → ${to}` : from || to, by].filter((part) => typeof part === 'string' && part).join(', ') || undefined;
}

function projectDay(day, language, terms, previousDay) {
  if (!isRecord(day)) return undefined;
  const result = project(day, { day: N, date: S, city: S, activity_meta: activityMeta, _routes_checked: B }, terms);
  if (Array.isArray(day.stops)) {
    result.stops = day.stops.map((stop, index) => projectStop(stop,
      index === 0 || isStay(day.stops[index - 1]), language, terms)).filter((stop) => stop !== undefined);
  }
  for (const key of ['lodging_to_first', 'last_to_lodging', 'lodging_to_station', 'station_to_lodging']) {
    assign(result, key, project(day[key], summaryTransit, terms));
  }
  if (isRecord(day.intercity_transit)) {
    result.intercity_transit = project({ ...day.intercity_transit, instruction: intercityLine(day.intercity_transit, day, previousDay, language) }, {
      mode: S, method: S, from_city: S, to_city: S, from_city_display: S, to_city_display: S,
      from_station: S, to_station: S, est_min: N, est_fare_krw: N,
      duration_min: N, cost_krw: N, recommended_depart: S, arrival_at: S, depart_estimated: B,
      instruction: S, booking_url: S,
      lodging_to_station: summaryTransit, station_to_lodging: summaryTransit,
    }, terms);
  }
  return result;
}

const TITLES = { ko: (c) => `${c} 여행`, en: (c) => `${c} trip`, ja: (c) => `${c}旅行`, zh: (c) => `${c}旅行` };
const COUNTRY = { ko: '한국', en: 'Korea', ja: '韓国', zh: '韩国' };
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));

/** 공개 사본의 제목: 아는 도시 이름과 날짜로만 만든다. 예: "Seoul, Busan trip (2027-01-03 ~ 2027-01-06)" */
function neutralTitle(source, language) {
  const lang = TITLES[language] ? language : 'en';
  const days = (Array.isArray(source.itinerary?.days) ? source.itinerary.days : []).filter(isRecord);
  const input = isRecord(source.input) ? source.input : {};
  const keysOf = (list) => [...new Set(list.map(resolveUiCityKey).filter(Boolean))];
  const byDay = keysOf(days.map((day) => day.city));
  const keys = byDay.length ? byDay : keysOf([...(Array.isArray(input.regions) ? input.regions : []), input.area, input.destination]);
  const cities = keys.map((key) => canonicalCityDisplayName(key, lang).replace(/^[a-z]/, (c) => c.toUpperCase()));
  // 기간 = 첫날 + 날 수. 가운데 날의 날짜가 비어도 어긋나지 않고, 첫날을 모르면 날짜를 적지 않는다.
  const from = [days[0]?.date, input.startDate].find(isDate) || '';
  const to = from && new Date(Date.parse(from) + Math.max(days.length - 1, 0) * 86_400_000).toISOString().slice(0, 10);
  const when = from === to ? from : `${from} ~ ${to}`;
  return TITLES[lang](cities.join(lang === 'ja' || lang === 'zh' ? '・' : ', ') || COUNTRY[lang]) + (when ? ` (${when})` : '');
}

/** The same projection is used on server reads, client fallback reads, and translated responses.
 * @param {object} plan
 * @param {{language?: string, privateSource?: object}} options
 * @returns {object}
 */
export function projectPublicPlan(plan, options = {}) {
  const source = isRecord(plan) ? plan : {};
  const terms = privateTerms(source).concat(privateTerms(options.privateSource));
  const language = options.language || source.input?.language || 'en';
  const result = project(source, {
    id: S, planId: S, isPublic: B, status: S,
    _streaming_in_progress: B, _streaming_progress: N, __truncated: B,
    input: inputSchema,
  }, terms);
  // 2026-10-26: 옛 플랜(arrival_rest_day 필드 자체가 없음)은 원본 도착 시각 엄격 HH:MM ≥ 18:00 이면 true 로 파생 —
  //   화면·PDF 의 isArrivalRestDay1 대체 판정과 같은 규칙. 시각 자체는 공개 결과에 넣지 않는다.
  if (isRecord(source.input) && source.input.arrival_rest_day === undefined) {
    const arr = strictHHMMToMin(source.input.arrival_time || source.input.arrivalTime);
    if (arr !== null && arr >= REST_DAY_LATE_ARRIVAL_MIN) {
      result.input = isRecord(result.input) ? result.input : {};
      result.input.arrival_rest_day = true;
    }
  }
  const title = neutralTitle(source, language);
  for (const key of ['title', 'tourTitle']) if (source[key]) result[key] = title;
  if (!isRecord(source.itinerary)) return result;
  // 화면은 공개 사본에서 식이를 알 수 없다 → 식이 손님에게 안 맞는 식당을 여기서 먼저 뺀다(번역본은 이미 뺀 일정이라 그대로).
  const shown = options.privateSource ? source.itinerary : itineraryForGuest(source, language, { publicCopy: true });
  const itinerary = project(shown, {
    t_money_recommended_load: N, _truncated_days: N, _streaming_skeleton: B,
    daily_budget_summary: [{ day: N, transport_krw: N, entry_fees_krw: N, meals_krw: N,
      total_krw: N, food_krw: N, transit_krw: N, entry_krw: N, activities_krw: N, shopping_estimate_krw: N }],
    arrival_guide: { airport: S,
      steps: [{ step: N, title: S, instruction: S, description: S, details: S, fare_krw: N, est_min: N }],
      route_to_hotel: summaryTransit,
      transport_to_hotel: { method: S, est_min: N, est_fare_krw: N, duration_min: N, cost_krw: N },
    },
    departure_guide: { airport: S, recommended_departure_time: S, latest_leave_hotel: S,
      route_to_airport: summaryTransit,
      to_airport: { method: S, est_min: N, est_fare_krw: N, duration_min: N, cost_krw: N },
      tax_refund: { eligible: B, min_purchase_krw: N, threshold_krw: N, location: S },
    },
  }, terms);
  if (Array.isArray(shown.days)) {
    itinerary.days = shown.days.map((day, index, all) => projectDay(day, language, terms, all[index - 1])).filter((day) => day !== undefined);
  }
  // 도착 단계의 글도 모델이 쓴다 → 정해진 다섯 단계. 단계마다의 시간은 적지 않는다: 저장된 시간은 이동 칸(route_to_hotel)에 그대로 있다.
  if (Array.isArray(itinerary.arrival_guide?.steps) && itinerary.arrival_guide.steps.length > 0) {
    itinerary.arrival_guide.steps = defaultArrivalSteps([], language, { airport: itinerary.arrival_guide.airport });
  }
  if (source.itinerary.tour_title) itinerary.tour_title = title;
  result.itinerary = itinerary;
  return result;
}
