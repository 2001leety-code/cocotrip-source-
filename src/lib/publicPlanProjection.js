/** Shared public-view contract. Unknown keys are omitted at every nesting level.
 * Pure/browser-safe: no database, environment, or network access.
 * Known private-string filtering supplements the schema; it cannot detect paraphrases.
 */
import { defaultArrivalSteps } from '../../api/_shared/arrival-default-steps.js';
import { departureBreakfastNote, hasBreakfastNote, stripBreakfastNoteText } from './departureBreakfastNote.js';
import { departureMealNote, hasDepartureMealNote, stripDepartureMealNoteText } from './departureMealNote.js';
import { arrivalRestNote, hasArrivalRestNote, stripArrivalRestText } from './arrivalRestNote.js';
import { hiddenEatingPlace, itineraryForGuest, plainTripTitle } from '../../api/_shared/diet-dishes.js';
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
  entry_fee_krw: N, entry_fee_note: S,
  reservation_required: B, reservation_note: S, reservation_url: S, reservation_phone: S,
  accessibility_note: S, tip: S, tip_en: S, description: S, local_tag: S,
  // dietary_tags·dietary_evidence 는 싣지 않는다 — 식당마다 붙은 vegan·halal 표시만으로 손님의 식이가 드러난다.
  verified: B, _no_place: B,
  revisit: B, // 2026-10-24 검증 식당 재방문 정책 — 안내 문구(revisit_note)는 projectStop 이 보는 사람 언어로
};
const restaurantSchema = {
  name: S, nameEn: S, address: S, lat: N, lng: N, rating: N, reviewCount: N,
  cuisine: S, cuisineKo: S, priceLabel: S, priceLabelKo: S, placeId: S,
  googleMapsUrl: S, dong: S, dongEn: S, district: S, nearestStopKm: N, region: S,
};
const genericStay = { ko: '숙소', en: 'Stay', ja: '宿泊先', zh: '住宿' };
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStay = (stop) => isRecord(stop) && /^(lodging|hotel|accommodation)$/i.test(String(stop.category || ''));

// ── 손님이 적은 사정(식이·요청 글)은 공개 사본에 싣지 않는다 (2026-12-24) ──
//   식이 칸과 요청 칸은 원래 빠지지만, 그것을 읽고 쓴 글(팁·설명·메뉴·제목·날짜 주제)과 추천 식당 묶음에 그대로 드러났다.
//   낱말로는 다 고를 수 없다("You avoid pork, so try the chicken") → 식이를 골랐거나 요청 글을 남긴 손님의 사본에서는
//   글 칸을 통째로 뺀다. 장소 이름·주소·시각·요금·길 안내는 그대로 두고, 모델이 쓴 공항·도시 이동 글은 정해진 안내로 바꾼다. 둘 다 없는 손님의 글은 드러낼 것이 없어 그대로다.
const DIET_WORDS = /vegan|vegetarian|halal|비건|채식|할랄|ヴィーガン|ベジタリアン|ハラー?ル|ビーガン|菜食|纯素|素食|清真/i;

/** 손님이 식이를 골랐거나(저장 시기마다 다른 칸을 모두 본다) 자유 글을 남겼나. */
function hasGuestWords(plan) {
  if (!isRecord(plan)) return false;
  const input = isRecord(plan.input) ? plan.input : {};
  const intent = isRecord(input.planner_intent_v1) ? input.planner_intent_v1 : {};
  const written = [input.specialRequest, input.special_request, input.freeText, intent.specialRequest, intent.revision?.note,
    ...(Array.isArray(plan.revisionReasons) ? plan.revisionReasons.map((r) => r?.freeText) : [])];
  if (written.some((v) => typeof v === 'string' && v.trim())) return true;
  const some = (lists, test) => lists.some((list) => (Array.isArray(list) ? list : [list]).some((v) => typeof v === 'string' && test(v.trim())));
  // 못 먹는 것만 적는 칸은 어떤 말이든 손님의 사정이고, 취향 칸은 식이 낱말이 있을 때만 그렇다.
  return some([input.dietaryRestrictions, input.allergies, intent.dietaryRestrictions], (v) => v !== '' && !/^(?:none|no|n\/a|-|없음|なし|无|無)$/i.test(v))
    || some([input.dietary, input.dietPrefs, intent.foodStyles, intent.bucketDishes], (v) => DIET_WORDS.test(v));
}

function omit(record, keys) {
  if (!isRecord(record)) return record;
  const result = { ...record };
  for (const key of keys) delete result[key];
  return result;
}

/** 도시 사이 이동 안내를 저장된 칸(교통편·역)으로만 다시 쓴다. 예: "KTX: 서울역 → 부산역" */
function plainIntercity(transit) {
  const result = omit(transit, ['instruction']);
  const from = transit.from_station || transit.from_city_display || transit.from_city;
  const to = transit.to_station || transit.to_city_display || transit.to_city;
  if (from && to) result.instruction = `${transit.method || transit.mode || ''}: ${from} → ${to}`.replace(/^: /, '');
  return result;
}

/** 모델이 손님의 말을 읽고 쓸 수 있는 글 칸을 뺀 일정(원본은 그대로). 제목과 공항·도시 이동은 정해진 안내로 바꾸고, 숙소·재방문 안내는 projectStop 이 다시 붙인다. */
function withoutWrittenText(itinerary, language) {
  const stopText = ['tip', 'tip_en', 'description', 'local_tag', 'entry_fee_note', 'reservation_note', 'accessibility_note', 'recommended_items'];
  const result = omit(itinerary, ['recommended_restaurants']);
  if (result.tour_title) result.tour_title = plainTripTitle(language);
  if (Array.isArray(result.days)) {
    result.days = result.days.map((day) => {
      if (!isRecord(day)) return day;
      const plain = omit(day, ['theme']);
      if (Array.isArray(plain.stops)) plain.stops = plain.stops.map((stop) => omit(stop, stopText));
      if (isRecord(plain.intercity_transit)) plain.intercity_transit = plainIntercity(plain.intercity_transit);
      return plain;
    });
  }
  if (isRecord(result.arrival_guide) && Array.isArray(result.arrival_guide.steps) && result.arrival_guide.steps.length > 0) {
    result.arrival_guide = { ...result.arrival_guide, steps: defaultArrivalSteps(result.arrival_guide.steps, language) };
  }
  if (isRecord(result.departure_guide)) {
    result.departure_guide = omit(result.departure_guide, ['last_minute_shopping']);
    if (isRecord(result.departure_guide.tax_refund)) result.departure_guide.tax_refund = omit(result.departure_guide.tax_refund, ['note']);
  }
  return result;
}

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
  // 요청 글은 넣지 않는다: 글 칸은 withoutWrittenText 가 이미 빼고, 짧은 요청("할랄")이 길 안내와 장소 이름을 지웠다.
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
  // 2026-10-24 재방문 안내: 저장 언어 문장을 떼고 보는 사람 언어 고정 문장으로(언어 전환 재투영에도 1회·정확한 언어).
  if (typeof result.tip === 'string') result.tip = stripRevisitNote(result.tip, stop.revisit_note);
  if (stop.revisit === true && stop.category === 'food') {
    const note = revisitNote(language);
    // 본문 = 화면과 같은 폴백(tip 우선, 1회) — 저장 tip 이 비어도 옛 필드 설명이 사라지지 않게.
    const body = String(stripRevisitNote(result.tip || result.tip_en || '', stop.revisit_note) || '').trim();
    result.revisit_note = note;
    result.tip = body ? `${body} ${note}` : note;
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
  if (Array.isArray(stop.recommended_items)) {
    result.recommended_items = stop.recommended_items.map((item) => project(item,
      typeof item === 'string' ? S : { name: S, price_krw: N, note: S }, terms))
      .filter((item) => item !== undefined);
  }
  assign(result, 'transit_from_prev', projectTravel(stop.transit_from_prev, privateEndpoint, terms));
  assign(result, 'travelFromPrev', projectTravel(stop.travelFromPrev, privateEndpoint, terms));
  return result;
}

function projectDay(day, language, terms) {
  if (!isRecord(day)) return undefined;
  const result = project(day, { day: N, date: S, theme: S, city: S, activity_meta: activityMeta, _routes_checked: B }, terms);
  if (Array.isArray(day.stops)) {
    result.stops = day.stops.map((stop, index) => projectStop(stop,
      index === 0 || isStay(day.stops[index - 1]), language, terms)).filter((stop) => stop !== undefined);
  }
  for (const key of ['lodging_to_first', 'last_to_lodging', 'lodging_to_station', 'station_to_lodging']) {
    assign(result, key, project(day[key], summaryTransit, terms));
  }
  if (isRecord(day.intercity_transit)) {
    result.intercity_transit = project(day.intercity_transit, {
      mode: S, method: S, from_city: S, to_city: S, from_city_display: S, to_city_display: S,
      from_station: S, to_station: S, est_min: N, est_fare_krw: N,
      duration_min: N, cost_krw: N, recommended_depart: S, arrival_at: S, depart_estimated: B,
      instruction: S, booking_url: S,
      lodging_to_station: summaryTransit, station_to_lodging: summaryTransit,
    }, terms);
  }
  return result;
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
    id: S, planId: S, isPublic: B, status: S, title: S, tourTitle: S,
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
  // 번역본은 손님의 말이 이미 빠진 입력으로 다시 거친다 → 원본(privateSource)도 본다.
  const guarded = hasGuestWords(source) || hasGuestWords(options.privateSource);
  if (guarded) for (const key of ['title', 'tourTitle']) if (result[key]) result[key] = plainTripTitle(language);
  if (!isRecord(source.itinerary)) return result;
  // 화면은 공개 사본에서 식이를 알 수 없다 → 식이 손님에게 안 맞는 식당을 여기서 먼저 뺀다(번역본은 이미 뺀 일정이라 그대로).
  const checked = options.privateSource ? source.itinerary : itineraryForGuest(source, language, { publicCopy: true });
  const shown = guarded ? withoutWrittenText(checked, language) : checked;
  const itinerary = project(shown, {
    tour_title: S, t_money_recommended_load: N, _truncated_days: N, _streaming_skeleton: B,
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
      tax_refund: { eligible: B, min_purchase_krw: N, threshold_krw: N, location: S, note: S },
      last_minute_shopping: S,
    },
  }, terms);
  if (Array.isArray(shown.days)) {
    itinerary.days = shown.days.map((day) => projectDay(day, language, terms)).filter((day) => day !== undefined);
  }
  const restaurants = shown.recommended_restaurants;
  if (Array.isArray(restaurants)) itinerary.recommended_restaurants = project(restaurants, [restaurantSchema], terms);
  else if (isRecord(restaurants)) itinerary.recommended_restaurants = project(restaurants,
    { general: [restaurantSchema], vegan: [restaurantSchema], halal: [restaurantSchema] }, terms);
  result.itinerary = itinerary;
  return result;
}
