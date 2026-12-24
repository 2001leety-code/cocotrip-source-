// 식이 제한과 "꼭 먹어 볼 음식" 고르기가 부딪히는 곳을 한 군데서 정한다 (2026-12-23).
//
// 왜: 플래너 3단계에서 비건을 골라도 한국 치킨, 냉면, 순두부찌개를 고를 수 있었고, 채식은 아무것도
//   막지 않았다. 고른 음식은 "MUST eat" 로 일정에 들어가므로(buildPrompt 의 bucket list), 못 먹는 음식이
//   식사로 잡힐 수 있었다. 화면(WizardStep1Food)과 서버(requestShaper, _food_helper, 무료 미리보기)가
//   같은 표를 쓴다.
//
// 비빔밥만 비건·채식에 남긴다 — 고기와 달걀을 빼고 만들 수 있다. 떡볶이(어묵, 멸치 육수),
//   순두부찌개(해물, 달걀), 냉면(고기 육수)은 보통 방식으로는 맞지 않는다.
// 할랄은 돼지고기 음식만 막는다(이전과 같다). 닭 요리는 할랄 식당이 있어 식당 고르기 단계에서 거른다.
import { describeDietaryEvidence, evidenceStatusesInText } from './dietary-evidence-notes.js';
import { defaultArrivalSteps } from './arrival-default-steps.js';
import { rowNotesIn } from './food-row-hours.js';

const MEAT_OR_BROTH_DISHES = ['kbbq', 'kfc', 'tteokbokki', 'samgyetang', 'naengmyeon', 'jokbal', 'sundubu'];

/** @type {Readonly<Record<string, readonly string[]>>} */
export const DIET_BLOCKED_DISHES = Object.freeze({
  Halal: ['kbbq', 'jokbal'],
  Vegan: MEAT_OR_BROTH_DISHES,
  Vegetarian: MEAT_OR_BROTH_DISHES,
});

/** @type {Readonly<Record<string, readonly string[]>>} */
export const DIET_BLOCKED_FOOD_STYLES = Object.freeze({
  Vegan: ['Seafood', 'Meat'],
  Vegetarian: ['Seafood', 'Meat'],
});

/**
 * @param {Readonly<Record<string, readonly string[]>>} table
 * @param {unknown} key
 * @param {unknown} diets
 * @returns {string} 막은 식이 이름, 없으면 ''
 */
function blockedBy(table, key, diets) {
  if (!Array.isArray(diets)) return '';
  const picked = diets.map((diet) => String(diet).toLowerCase());
  return Object.keys(table).find((diet) => picked.includes(diet.toLowerCase()) && table[diet].includes(String(key))) || '';
}

/** @param {unknown} dish @param {unknown} diets @returns {string} */
export const dishBlockedByDiet = (dish, diets) => blockedBy(DIET_BLOCKED_DISHES, dish, diets);

/** @param {unknown} style @param {unknown} diets @returns {string} */
export const foodStyleBlockedByDiet = (style, diets) => blockedBy(DIET_BLOCKED_FOOD_STYLES, style, diets);

/** @param {string[]} dishes @param {unknown} diets @returns {string[]} */
export const dishesForDiet = (dishes, diets) => dishes.filter((dish) => !dishBlockedByDiet(dish, diets));

/** @param {string[]} styles @param {unknown} diets @returns {string[]} */
export const foodStylesForDiet = (styles, diets) => styles.filter((style) => !foodStyleBlockedByDiet(style, diets));

// ── 식이 제한 읽기 (2026-12-23) ─────────────────────────────────────────────
// 할랄·비건·채식은 두 칸에 나뉘어 올 수 있다: 정식 칸(dietaryRestrictions)과 음식 취향 칸(dietPrefs / 저장된
//   dietary). 한 칸만 읽은 곳마다 제한이 조용히 사라졌다 → 읽는 곳은 모두 아래 두 함수를 쓴다.
const SAFETY_DIET_NAMES = ['Halal', 'Vegan', 'Vegetarian'];

/** @param {unknown} value @returns {string} 'Halal' | 'Vegan' | 'Vegetarian', 그 밖은 '' */
export const safetyDietName = (value) => {
  const text = String(value || '').trim().toLowerCase();
  return SAFETY_DIET_NAMES.find((name) => name.toLowerCase() === text) || '';
};

/**
 * 어느 칸에 적혀 있든 식이 제한은 정식 칸으로 모으고, 음식 취향 칸에는 먹을 수 있는 취향만 남긴다.
 * @param {unknown} foodStyles 음식 취향 칸
 * @param {unknown} restrictions 정식 식이 칸
 * @returns {{ foodStyles: string[], dietaryRestrictions: string[] }}
 */
export function splitDiets(foodStyles, restrictions) {
  const texts = (list) => (Array.isArray(list) ? list.filter((v) => typeof v === 'string') : []);
  const styles = texts(foodStyles);
  const dietaryRestrictions = [...new Set([...texts(restrictions), ...styles].map(safetyDietName).filter(Boolean))];
  return { foodStyles: foodStylesForDiet(styles.filter((v) => !safetyDietName(v)), dietaryRestrictions), dietaryRestrictions };
}

/**
 * 저장된 일정(plan.input)의 식이 — 저장 시기마다 칸이 달라 모두 읽는다. 식이 제한이 앞, 먹을 수 있는 취향이 뒤.
 * `allergies` 는 2026-08-24 이전 이름이라 정식 칸이 없을 때만 본다(정식 칸이 비어 있으면 손님이 지운 것).
 * @param {unknown} input
 * @returns {string[]}
 */
export function savedPlanDiets(input) {
  /** @type {Record<string, any>} */
  const inp = input && typeof input === 'object' ? input : {};
  const intent = inp.planner_intent_v1 && typeof inp.planner_intent_v1 === 'object' ? inp.planner_intent_v1 : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const { foodStyles, dietaryRestrictions } = splitDiets(
    [...list(inp.dietary), ...list(inp.dietPrefs), ...list(intent.foodStyles)],
    [...(Array.isArray(inp.dietaryRestrictions) ? inp.dietaryRestrictions : list(inp.allergies)), ...list(intent.dietaryRestrictions)],
  );
  return [...dietaryRestrictions, ...new Set(foodStyles)];
}

const wantsPlantFood = (diets) => diets.some((d) => ['Vegan', 'Vegetarian'].includes(safetyDietName(d)));
const wantsHalalFood = (diets) => diets.some((d) => safetyDietName(d) === 'Halal');

/** 할랄·비건·채식 손님인가 — 이 손님에게는 서버가 확인하지 않은 음식 글을 보여 주지 않는다. @param {unknown} diets @returns {boolean} */
export const hasSafetyDiet = (diets) => Array.isArray(diets) && diets.some((d) => Boolean(safetyDietName(d)));

/**
 * "근처 추천 식당" 목록에서 식이 손님에게 보이면 안 되는 것을 뺀다. `general`(과 옛 한 줄 목록)은 고깃집·횟집이 섞인
 * 일반 식당이고, 할랄 묶음에는 고기 식당이 있다 → 자기 식이 묶음 하나만 남긴다(비건·채식은 비건 묶음, 할랄은 할랄 묶음).
 * 줄마다 어떤 식이를 확인했는지 적혀 있다(diets_checked) — 손님의 식이가 모두 적힌 줄만 남긴다. 그 표시가 없던 때의 줄은
 * 식이가 한 가지이고, 확인 안 된 식당을 거르기 시작한 뒤에 만든 일정일 때만 믿는다. 남는 줄이 없으면 빈 묶음이 되고
 * 화면과 PDF 가 "아직 없습니다"라고 적는다.
 * @template T
 * @param {T} recs itinerary.recommended_restaurants
 * @param {unknown} diets savedPlanDiets(plan.input) 같은 식이 목록
 * @param {{trustUnmarked?: boolean}} [opts] 표시가 없는 줄을 믿어도 되는 때 만든 일정인가(itineraryForGuest 가 정한다)
 * @returns {T}
 */
export function recommendedForDiets(recs, diets, { trustUnmarked = false } = {}) {
  if (!recs || typeof recs !== 'object' || !Array.isArray(diets) || !hasSafetyDiet(diets)) return recs;
  const bucket = wantsPlantFood(diets) ? 'vegan' : 'halal';
  /** @type {any} */
  const saved = recs;
  const list = Array.isArray(saved[bucket]) ? saved[bucket] : [];
  const wanted = diets.map((d) => safetyDietName(d).toLowerCase()).filter(Boolean);
  const oneKind = !(wantsPlantFood(diets) && wantsHalalFood(diets));
  /** @type {any} */
  const own = { [bucket]: list.filter((r) => (Array.isArray(r?.diets_checked) ? wanted.every((d) => r.diets_checked.includes(d)) : trustUnmarked && oneKind)) };
  return own;
}

/** 서버가 식당을 바꿀 때 적는 이유(revisitPolicy) — 식이 손님에게 남겨도 되는 유일한 "고른 이유" 글. */
export const REPLACED_REASON = Object.freeze({
  ko: '검증 식당 대안으로 교체했습니다.',
  en: 'Replaced with a verified alternative restaurant.',
  ja: '確認済みの代替レストランに差し替えました。',
  zh: '已替换为经核实的替代餐厅。',
});

// 먹을거리를 권하는 글이 붙는 장소. 일정의 시장은 분류가 culture·shopping 이라 이름으로도 가린다 — 시장 팁은 거의
//   "무엇을 먹어 보라"는 글이다(동문재래시장의 흑돼지, 망원시장의 닭강정이 채식 손님에게 나왔다).
const FOOD_PLACES = ['food', 'restaurant', 'cafe', 'dessert', 'bar', 'street_food', 'market'];
const MARKET_NAME = /시장|먹자골목|야시장|\bmarket\b|市場|市场|夜市|street[_ -]?food/i;
// 분류는 모델이 적어 'street food', 'street-food' 로도 온다.
const kindOf = (stop) => String(stop?.category || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
const isFoodPlace = (stop) => FOOD_PLACES.includes(kindOf(stop)) || EATING_PLACES.includes(kindOf(stop))
  || MARKET_NAME.test([stop.name, stop.display_name, stop.local_tag].filter((v) => typeof v === 'string').join(' '));

// ── 확인된 식당만 이름을 보인다 (2026-12-23) ─────────────────────────────────
// 식이를 한 칸만 읽던 때 식당을 바꾼 비건 일정에는 고깃집이 저장돼 있다. 글만 숨기면 손님은 그 이름과 주소로 찾아간다.
//   서버는 식당 DB 의 근거를 찾았을 때만 dietary_evidence 를 적는다(모델 응답 틀에 없는 칸) → 손님의 식이가 모두 그 칸에
//   있을 때만 식당을 보인다. 예전 식당 바꾸기는 옛 식당의 근거를 남긴 채 이름만 바꿨다 → 식당에 붙은 식이 표시도 함께 본다.
//   길거리 음식점도 한 가게다 — 시장·골목(market)과 달리 이름과 지도가 그 가게로 데려간다.
const EATING_PLACES = ['food', 'restaurant', 'dining', 'meal', 'cafe', 'dessert', 'bakery', 'bar', 'pub', 'street_food', 'streetfood', 'food_stall', 'food_court', 'snack', 'snacks', 'eatery'];
const PLANT_STATUSES = ['vegan_restaurant', 'vegan_options'];
const DIET_EVIDENCE = { Halal: { tags: ['halal'], statuses: ['halal_certified', 'muslim_friendly'] },
  Vegan: { tags: ['vegan'], statuses: PLANT_STATUSES }, Vegetarian: { tags: ['vegetarian', 'vegan'], statuses: PLANT_STATUSES } };

/** @param {any} stop @param {unknown[]} diets @returns {boolean} 이 식당이 손님의 식이를 모두 지킨다는 서버 근거가 있는가 */
function eatingPlaceConfirmed(stop, diets) {
  const tags = [stop.dietary_tags, stop.tag].flat().filter(Boolean).map((tag) => String(tag).toLowerCase());
  const evidence = Array.isArray(stop.dietary_evidence) ? stop.dietary_evidence : [];
  return diets.map(safetyDietName).filter(Boolean).every((diet) => {
    const need = DIET_EVIDENCE[diet];
    return evidence.some((e) => need.tags.includes(e?.tag) && need.statuses.includes(e?.verification_status))
      && (tags.length === 0 || tags.some((tag) => need.tags.includes(tag)));
  });
}

const HIDDEN_PLACE = Object.freeze({
  ko: { name: '식사 (확인된 식당 없음)', tip: '이 자리에 저장된 식당은 선택하신 식이 조건에 맞는지 확인되지 않아 숨겼습니다. 가실 식당은 식이 조건을 직접 확인하고 골라 주세요.' },
  en: { name: 'Meal (no confirmed restaurant)', tip: 'We hid the restaurant saved here because we could not confirm that it fits the diet you selected. Please choose a place and check with them directly.' },
  ja: { name: '食事（確認済みの店なし）', tip: 'ここに保存されていた店は、お選びの食事制限に合うか確認できないため非表示にしました。お店は直接ご確認のうえお選びください。' },
  zh: { name: '用餐（暂无已确认的餐厅）', tip: '此处保存的餐厅无法确认是否符合您选择的饮食要求，因此已隐藏。请直接向餐厅确认后再选择。' },
});

// 공유한 일정에는 "식이 조건"이라는 말도 싣지 않는다 — 식사 자리가 정해지지 않았다고만 적는다.
const OPEN_MEAL = Object.freeze({ ko: '식사 (장소 미정)', en: 'Meal (place not set)', ja: '食事（場所未定）', zh: '用餐（地点未定）' });

/**
 * 확인되지 않은 식당 자리 — 시각과 순서만 남기고 이름·주소·지도·메뉴를 모두 뺀다.
 * @param {any} stop @param {string} [language] @param {{publicCopy?: boolean}} [opts] 다른 사람에게 보이는 사본인가
 */
export function hiddenEatingPlace(stop, language = 'en', { publicCopy = false } = {}) {
  const text = publicCopy ? { name: OPEN_MEAL[language] || OPEN_MEAL.en, tip: '' } : HIDDEN_PLACE[language] || HIDDEN_PLACE.en;
  /** @type {any} */
  const out = { _no_place: true, name: text.name, display_name: text.name };
  if (text.tip) out.tip = text.tip;
  for (const field of ['order', 'start_time', 'end_time', 'stay_min', 'category']) if (stop[field] !== undefined) out[field] = stop[field];
  return out;
}

// ── 이동 안내 ────────────────────────────────────────────────────────────────
// 길 안내에도 식당이 남는다: 숨긴 곳을 오가는 길, 지우거나 바꾼 식당에서 출발하는 옛 길, 모델이 쓴 안내문.
//   길마다 출발·도착 이름이 지금 일정과 같은지 보고, 다르면 그 길을 통째로 뺀다.
const namesOf = (stop) => [stop?.name, stop?.display_name, stop?.name_ko, stop?.name_en].filter(Boolean);
const isStay = (stop) => /^(?:lodging|hotel|accommodation)$/i.test(String(stop?.category || ''));
const OWN_STEPS = /^(?:이동 거리|Distance|移動距離|移动距离): /; // RouteAgent 가 좌표로 만든 거리·시간·택시 안내

// 숙소 칸의 이름은 서버가 "명동 지역 숙소"로, 길에는 "명동"으로 적는다 → 그 꼬리만 떼고 똑같을 때만 같은 숙소다.
const stayName = (value) => String(value || '').toLowerCase().replace(/[\s·,()\-]/g, '').replace(/(?:지역)?숙소$/, '');
/**
 * 길에 적힌 이름이 이 숙소인가. "명동교자"나 "호텔 갈비"처럼 숙소와 비슷한 식당 이름이 있어 품는 것만으로는 믿지 않는다.
 * 이름을 모를 때 서버가 적는 'Hotel' 은 숙소를 뜻한다.
 */
function isThisStay(label, stop, lodging) {
  const own = stayName(label);
  return own === 'hotel' || [...namesOf(stop), ...namesOf(lodging)].map(stayName).filter(Boolean).includes(own);
}

/** @param {any} leg @param {{from?: any, to?: any, lodging?: any}} ends 장소 칸(숙소·역이면 비운다) @returns {any} 보여 줄 길, 뺄 길이면 undefined */
function legForGuest(leg, { from, to, lodging }) {
  if (!leg || typeof leg !== 'object') return undefined;
  const moved = (label, stop) => Boolean(stop && label && !(isStay(stop) ? isThisStay(String(label), stop, lodging) : namesOf(stop).includes(label)));
  if (leg._stale === true || leg._from_removed === true || moved(leg.from_label, from) || moved(leg.to_label, to)) return undefined;
  const out = { ...leg };
  if (!['odsay', 'cache'].includes(out.source) && out._bookend_fallback !== true) {
    for (const field of ['instruction', 'instruction_en', 'from_label', 'to_label']) delete out[field];
    if (!OWN_STEPS.test(String(out.step_by_step?.[0] || ''))) delete out.step_by_step;
  }
  // 요약이 없을 때 서버가 채운 문장에는 그때의 장소 이름이 들어 있다(뒤에 식당만 바뀌면 옛 이름이 남는다).
  if (/^(?:Take public transit from|Return to) /.test(String(out.instruction || ''))) delete out.instruction;
  return out;
}

const sameLeg = (a, b) => Boolean(a && b) && ['method', 'est_min', 'est_fare_krw', 'source', 'step_by_step', 'from_label'].every((field) => JSON.stringify(a[field]) === JSON.stringify(b[field]));

const hasPlace = (stop) => Boolean(Number(stop?.lat) && Number(stop?.lng));

/** @param {any} day 보여 줄 날(바꿔도 되는 복사본, stops 는 이미 거른 것) */
function withCheckedRoutes(day) {
  const { stops } = day;
  const hidden = (stop) => stop?._no_place === true;
  const set = (target, field, leg) => { if (leg) target[field] = leg; else delete target[field]; };
  const first = stops[isStay(stops[0]) ? 1 : 0]; // 하루가 숙소 칸으로 시작하면 첫 길은 그다음 칸에 적혀 있다
  const last = stops.filter((stop) => !isStay(stop)).pop(); // 숙소로 돌아가는 길은 마지막 장소에서 출발한다
  // 숙소 → 첫 장소 길은 첫 칸에도 똑같이 적힌다. 첫 칸을 지우거나 옮기면 하루의 길에는 표시가 남지 않는다 → 두 길이 같을 때만 믿는다.
  const toFirst = day.lodging_to_first;
  //   시간이 우연히 같은 다른 길일 수 있어 출발지 이름도 같아야 하고, 아는 숙소 이름이 있으면 그 이름이어야 한다.
  const stayStop = isStay(stops[0]) ? stops[0] : null;
  const anchor = { name: toFirst?.anchor_label }; // 서버가 이 길을 만들 때 쓴 숙소 이름
  const stayKnown = [stayStop, day.lodging, anchor].some((place) => namesOf(place).length > 0);
  const fromStay = !toFirst?.from_label || !stayKnown || isThisStay(toFirst.from_label, stayStop, day.lodging) || isThisStay(toFirst.from_label, anchor);
  const firstOk = !hidden(first) && first?._stale_transit !== true && fromStay && sameLeg(toFirst, first?.transit_from_prev);
  set(day, 'lodging_to_first', firstOk ? legForGuest(toFirst, { to: first }) : undefined);
  // 마지막 장소 → 숙소 길에는 늘 출발한 곳의 이름이 있다. 이름이 없거나 다르면 지운 곳에서 출발하는 길이다.
  const toStay = day.last_to_lodging;
  set(day, 'last_to_lodging', last && !hidden(last) && toStay?.from_label ? legForGuest(toStay, { from: last }) : undefined);
  day.stops = stops.map((stop, index) => {
    if (!stop || typeof stop !== 'object') return stop;
    const next = { ...stop };
    // 옛 상세 칸은 transit_from_prev 와 같은 길을 한 번 더 적은 것이고, 앞 장소를 지워도 표시 없이 남는다 → 싣지 않는다.
    delete next.travelFromPrev;
    const prev = stops[index - 1];
    const leg = next.transit_from_prev;
    const ownFirst = index === 1 && isStay(prev) && Boolean(day.lodging_to_first) && sameLeg(toFirst, leg); // 위에서 이미 확인한 숙소 → 첫 장소 길
    // 장소 사이의 길에는 서버가 출발지 이름을 적지 않는다(이름은 숙소·역·공항 길에만 있다). 앞 장소를 지우면 편집기가 표시를 달고 서버가
    //   좌표로 새로 잰다. 예전 서버는 좌표가 없으면 표시만 지우고 옛 길을 남겼다 → 이름 없이 잰 길은 양쪽 좌표가 있을 때만 믿는다.
    const measured = !leg?.from_label && ['odsay', 'cache', 'naver_fallback'].includes(leg?.source);
    const unmeasurable = index > 0 && measured && !(hasPlace(prev) && hasPlace(next));
    // 서버의 컷은 저녁을 빼고 공항·이동·숙소 칸만 남긴다. 예전 일정에는 그 표시가 없어, 그런 칸의 이름 없는 길은 믿지 않는다.
    const afterCut = index > 0 && day._routes_checked !== true && /^(?:airport|travel|lodging)$/.test(String(next.category || '')) && !leg?.from_label;
    const oddFirst = index === 1 && isStay(prev) && Boolean(toFirst) && !firstOk && !leg?.from_label; // 숙소 다음 칸이 하루의 첫 길과 어긋난다
    const ok = index === 0 ? Boolean(day.lodging_to_first || (!toFirst && leg?.from_label)) : !hidden(prev) && !oddFirst && !unmeasurable && !afterCut;
    if (leg) set(next, 'transit_from_prev', ok && !hidden(next) && next._stale_transit !== true ? legForGuest(leg, { from: ownFirst ? undefined : prev, to: next, lodging: day.lodging }) : undefined);
    return next;
  });
}

// 그 밖의 장소(야경·공원 등)에서 모델이 쓴 글은 통째로 숨긴다(2026-12-23 운영자 결정 — 낱말 목록은 모르는 음식 이름을 늘 놓쳤다).
//   미리 만든 코스의 글(source_block_id)만 남기고, 그 글에서도 음식 이야기를 하는 문장은 뺀다. 코스 글은 저장소에 있어 시험이 전부 읽는다.
const FOOD_TALK = new RegExp([
  '\\b(?:eat|eats|eating|eateries|eatery|foods?|foodies?|restaurants?|breakfast|brunch|lunch|dinner|snacks?|dish|dishes|menus?|delicac(?:y|ies)|tast(?:e|es|ing|y)|cuisine|gourmet|feast|dining|dine|grill(?:ed)?|fried|stew|soup|broth|noodles?|ramen|dumplings?|skewers?|specialt(?:y|ies))\\b',
  '\\b(?:pork|beef|hanwoo|chicken|meats?|steak|bbq|barbecue|sashimi|sushi|seafood|fish|crabs?|shrimps?|prawns?|squid|octopus|eel|abalone|oysters?|clams?|lamb|mutton|duck|bacon|ham|sausages?|anchov(?:y|ies)|yukhoe|samgyeopsal|bulgogi|galbi|kalbi|jokbal|bossam|sundae|gopchang|samgyetang|dakgalbi|dakgangjeong|chimaek)\\b',
  '먹|음식|맛집|식당|점심|저녁 ?식사|별미|미식|간식|분식|요리|만두|국수|찌개|구이|튀김|국밥',
  '돼지|고기|한우|닭|치킨|치맥|횟집|생선|모둠회|물회|육회|해산물|해물|새우|오징어|문어|낙지|전복|게장|대게|장어|족발|순대|곱창|막창|삼겹|갈비|어묵|멸치|육수|설렁탕|냉면|(?:^|[\\s/·,])회(?=[\\s/·,]|$)',
  // 위 표(DIET_BLOCKED_DISHES)의 음식과 흔한 국물·면·술 — 시험이 표의 모든 음식 이름을 네 언어로 확인한다.
  '\\b(?:tteokbokki|ddeokbokki|ramyeon|ramyun|naengmyeon|milmyeon|j?jajangmyeon|breads?|bakery|pastr(?:y|ies)|ice ?cream|kalguksu|gukbap|sundubu|\\w*jjigae|galbitang|seolleongtang|gomtang|maeuntang|eomuk|odeng|gimbap|kimbap|bibimbap|hotteok|buldak|hot ?dogs?|tuna|jerky|beers?|soju|makgeolli|wines?|pubs?)\\b',
  '떡볶이|라면|밀면|쫄면|칼국수|짜장|불닭|보쌈|김밥|비빔밥|호떡|순댓국|전골|핫도그|광어|참치|육포|[삼곰설감매갈]\\S{0,2}탕|맥주|소주|막걸리|와인|술집|포장마차|푸드코트|빵|아이스크림',
  'ラーメン|ラーミョン|サムゲタン|カムジャタン|ソルロンタン|トッポッキ|トッポギ|チゲ|クッパ|キンパ|ビビンバ|ホットク|ホットドッグ|ブルダック|ボッサム|ポッサム|スープ|鍋|餅|ビール|焼酎|マッコリ|ワイン|居酒屋|チャジャンミョン|フードコート|揚げ|パン(?!ダ|ソリ|フ)|アイス(?!リンク|ランド)',
  '泡面|拉面|冷面|汤面|火鸡面|炸酱面|年糕|汤|锅|排骨|热狗|豆腐|拌饭|啤酒|烧酒|米酒|面包|冰淇淋',
  '食べ|食事|食堂|グルメ|料理|屋台|レストラン|ランチ|ディナー|おやつ|焼き|麺|美食|小吃|餐|吃|特色菜|烤|炸|火锅|面馆',
  '肉|豚|和牛|韓牛|韩牛|鶏|魚|刺身|寿司|海鮮|海老|蟹|うなぎ|ウナギ|アワビ|チキン|チメク|ユッケ|スンデ|チョッパル|プルコギ|カルビ|サムギョプサル|ハヌ(?!ル)',
  '猪|鸡|雞|鱼|海鲜|虾|鱿|鳗|鲍|牡蛎|牛骨|牛杂|血肠',
].join('|'), 'i');
// 음식이 아닌데 걸리는 말: 皮肉(비꼼)·筋肉(근육)·海豚(돌고래)·ジャパン·野餐(소풍)·餐具(그릇)·名汤(온천)·먹이·먹구름.
const talksAboutFood = (text) => FOOD_TALK.test(text.replace(/皮肉|筋肉|海豚|ジャパン|野餐|餐具|名汤|먹이|먹구름/g, ''));
const SENTENCES = /[^.!?。！？\n]*(?:[.!?](?!\s|$)[^.!?。！？\n]*)*(?:[.!?。！？\n]+\s*|$)/g;
/** @param {string} text @returns {string} 음식 이야기를 뺀 나머지 문장 */
const withoutFoodTalk = (text) => (text.match(SENTENCES) || []).filter((part) => part && !talksAboutFood(part)).join('').trim();
const WRITTEN_FIELDS = ['tip', 'tip_en', 'description', 'reason', 'personalization_reasoning', 'entry_fee_note', 'reservation_note', 'accessibility_note'];
// 모델 응답 틀(PLAN_RESPONSE_SCHEMA)에 없는 칸이라 서버만 적는다: 미리 만든 코스, 출국 공항 칸, 서버가 넣은 숙소 칸.
const isServerWritten = (stop) => Boolean(stop.source_block_id || stop._departure_airport_stop || stop._self_healed);
// 코스 칸의 고른 이유는 모델의 한마디(tweak_notes)가 덮을 수 있다 → 정해진 문구만 남긴다.
const COURSE_REASON = /^Pre-curated /;
const PLAIN_TAGS = ['Local Pick', 'Hidden Gem', 'Blue Ribbon'];
// 서버가 팁 끝에 붙이는 안내 — 붙인 문장을 같은 이름의 칸에도 적어 둔다.
const SERVER_NOTE_FIELDS = ['arrival_rest_note', 'breakfast_note', 'departure_meal_note', 'revisit_note'];

/**
 * 식이 손님에게 보여 줄 일정 칸. 추천 메뉴와 식당 글(팁·소개·고른 이유)은 모델이 쓴 것이고 글 검사는 영어·한국어 낱말만
 * 본다 → 서버가 확인한 등급 문구와 서버 안내만 남기고 나머지는 숨긴다. 새 일정은 저장 전에 같은 일을 하지만(revisitPolicy
 * keepCheckedFoodText), 이미 저장된 일정은 읽을 때 걸러야 한다. 원본은 바꾸지 않는다.
 * @template T
 * @param {T} stop
 * @param {unknown} diets savedPlanDiets(plan.input)
 * @param {string} [language] 보는 사람 언어
 * @param {{publicCopy?: boolean}} [opts] 다른 사람에게 보이는 사본이면 식이 등급 문구도 뺀다(그 글로 손님의 식이가 드러난다)
 * @returns {T}
 */
export function stopForDiets(stop, diets, language = 'en', { publicCopy = false } = {}) {
  if (!stop || typeof stop !== 'object' || !hasSafetyDiet(diets)) return stop;
  /** @type {any} */
  const out = { ...stop };
  if (out._no_place) return hiddenEatingPlace(out, language, { publicCopy });
  // _userAdded = 손님이 일정 편집에서 직접 적은 곳(plan-edit-operation) — 손님이 고른 곳이라 그대로 둔다.
  if (EATING_PLACES.includes(kindOf(out)) && out._userAdded !== true
    && !eatingPlaceConfirmed(out, Array.isArray(diets) ? diets : [])) return hiddenEatingPlace(out, language, { publicCopy });
  delete out.recommended_items;
  const notesIn = (text) => SERVER_NOTE_FIELDS.map((field) => out[field]).filter((note) => typeof note === 'string' && note && text.includes(note));
  if (!isFoodPlace(out)) {
    const own = isServerWritten(out);
    for (const field of WRITTEN_FIELDS) {
      if (typeof out[field] !== 'string') continue;
      const notes = notesIn(out[field]);
      const text = own && (field !== 'personalization_reasoning' || COURSE_REASON.test(out[field]))
        ? withoutFoodTalk(notes.reduce((rest, note) => rest.replace(note, ''), out[field])) : '';
      const kept = [text, ...notes].filter(Boolean).join(' ');
      if (kept) out[field] = kept; else delete out[field];
    }
    if (!own && out.local_tag && !PLAIN_TAGS.includes(out.local_tag)) delete out.local_tag;
    return out;
  }
  if (out.local_tag && !PLAIN_TAGS.includes(out.local_tag)) delete out.local_tag;
  const written = [out.tip, out.tip_en].filter((v) => typeof v === 'string').join(' ');
  let statuses = evidenceStatusesInText(written);
  // 팁에 등급 문구가 없으면 칸에 적힌 등급으로 — "인증 아님"이라고 알리는 두 등급만(옛 일정의 인증 등급은 모델이 적었을 수 있다).
  if (statuses.length === 0 && Array.isArray(out.dietary_evidence)) {
    statuses = [...new Set(out.dietary_evidence.map((e) => e?.verification_status))].filter((s) => s === 'muslim_friendly' || s === 'vegan_options');
  }
  if (publicCopy) statuses = [];
  const tip = [...statuses.map((status) => describeDietaryEvidence(status, language)), ...rowNotesIn(written), ...notesIn(written)].join(' ');
  if (tip) out.tip = tip; else delete out.tip;
  for (const field of ['tip_en', 'description', 'reason', 'entry_fee_note', 'reservation_note', 'accessibility_note']) delete out[field];
  if (!Object.values(REPLACED_REASON).includes(out.personalization_reasoning)) delete out.personalization_reasoning;
  return out;
}

/**
 * 만드는 중에 보이는 날. 식당 확인은 다 만든 뒤에 하므로, 식이 손님에게는 그때까지 먹는 곳과 모델이 쓴 글을 보이지 않는다.
 * @param {any[]} days @param {unknown} diets @returns {any[]} 식이가 없는 손님은 받은 배열 그대로
 */
export function unfinishedDaysForDiets(days, diets) {
  if (!Array.isArray(days) || !hasSafetyDiet(diets)) return days;
  return days.map((day) => {
    if (!day || typeof day !== 'object') return day;
    const shown = { ...day };
    delete shown.theme;
    delete shown.tweak_notes;
    if (Array.isArray(day.stops)) {
      shown.stops = day.stops.filter((stop) => stop && typeof stop === 'object' && stop.category && !isFoodPlace(stop)).map((stop) => {
        const place = { ...stop };
        for (const field of [...WRITTEN_FIELDS, 'recommended_items', 'local_tag']) delete place[field];
        return place;
      });
    }
    return shown;
  });
}

/** 출국 안내에서 모델이 쓴 글을 뺀다. 서버가 쓴 문장(selfHealDepartureGuide)과 시각, 금액, 경로는 남는다. @param {any} guide */
function departureForDiets(guide) {
  const out = { ...guide };
  delete out.last_minute_shopping;
  for (const field of ['recommended_departure_time', 'latest_leave_hotel']) {
    if (typeof out[field] === 'string' && !/^(?:\d{1,2}:\d{2}$|3 hours before your international flight$|Leave .+ about 3\.5 hours before departure )/.test(out[field].trim())) delete out[field];
  }
  if (out.luggage_storage && !/ front desk, or paid storage at /.test(String(out.luggage_storage.location))) delete out.luggage_storage;
  if (out.tax_refund && typeof out.tax_refund === 'object') {
    out.tax_refund = { ...out.tax_refund };
    delete out.tax_refund.note;
    if (!/^Tax refund kiosks at /.test(String(out.tax_refund.location))) delete out.tax_refund.location;
  }
  if (out.to_airport && typeof out.to_airport === 'object') {
    out.to_airport = { ...out.to_airport };
    delete out.to_airport.instruction;
  }
  return out;
}

const PLAIN_TRIP_TITLE = Object.freeze({ ko: '나의 한국 여행 일정', en: 'Your Korea Itinerary', ja: '韓国旅行プラン', zh: '您的韩国旅行行程' });
/** 식이 손님 일정의 제목 — 음식 이름이 들어갈 자리가 없는 정해진 문구. @param {string} [language] @returns {string} */
export const plainTripTitle = (language = 'en') => PLAIN_TRIP_TITLE[language] || PLAIN_TRIP_TITLE.en;

/**
 * 화면·공유에 쓰는 여행 제목. 식이가 없는 손님은 저장된 제목 그대로, 없으면 ''(부르는 곳이 기본 제목을 쓴다).
 * @param {any} plan 저장된 일정 문서 @param {string} [language] @returns {string}
 */
export function tripTitleForGuest(plan, language = 'en') {
  const title = plan?.itinerary?.tour_title;
  if (!title) return '';
  return hasSafetyDiet(savedPlanDiets(plan?.input)) ? plainTripTitle(language) : String(title);
}

/**
 * "내 일정" 목록 줄(users/{uid}/plans)의 제목. 줄에는 식이가 없어 거를 수 없다 → 저장할 때 이미 거른 줄(titleChecked)만
 * 적힌 제목을 쓰고, 그 표시가 없는 옛 줄은 정해진 제목으로 보인다(날짜, 도시, 인원은 줄에 따로 나온다).
 * @param {{tourTitle?: unknown, titleChecked?: unknown}} row @param {string} [language] @returns {string}
 */
export function listedTripTitle(row, language = 'en') {
  if (!row?.tourTitle) return '';
  return row.titleChecked === true ? String(row.tourTitle) : plainTripTitle(language);
}

// 이 날부터 만든 일정의 추천 식당에는 확인 안 된 식당이 없다(recommendedRestaurants 의 isDietaryTrusted, 2026-07-11 배포).
const TRUSTED_LISTS_SINCE = Date.UTC(2026, 6, 12);

/** 일정이 만들어진 때(ms). 저장 모양이 여럿이라 모두 읽고, 모르면 0(믿지 않는 쪽). @param {any} plan @returns {number} */
function planCreatedMs(plan) {
  const at = plan?.createdAt;
  const ms = Number(plan?.createdAtMs)
    || (typeof at === 'string' ? Date.parse(at) : 0)
    || (typeof at?.toMillis === 'function' ? at.toMillis() : 0)
    || Number(at?.seconds || at?._seconds || 0) * 1000;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 저장된 일정을 보여 주는 곳(화면·PDF 두 가지·내보내기·공개 보기·공유 그림)이 읽기 전에 한 번 거치는 문. 식이가 없는 손님은 그대로.
 * @template {{itinerary?: any, input?: any}} P
 * @param {P} plan 저장된 일정 문서(만든 때와 식이를 여기서 읽는다)
 * @param {string} [language] 보는 사람 언어
 * @param {{publicCopy?: boolean}} [opts] 다른 사람에게 보이는 사본(공개 보기)인가
 * @returns {P['itinerary']}
 */
export function itineraryForGuest(plan, language = 'en', { publicCopy = false } = {}) {
  const itinerary = plan?.itinerary;
  const diets = savedPlanDiets(plan?.input);
  if (!itinerary || typeof itinerary !== 'object' || !hasSafetyDiet(diets)) return itinerary;
  // 이미 거른 일정(번역본 포함)은 다시 거르지 않는다 — 번역한 글은 서버 문구와 달라 보여 또 빠진다. 정해진 문구만 지금 언어로 바꾼다.
  //   이 표시는 화면에서만 생기고 저장 문서에는 없다(모델 응답 틀에도 없다).
  const relabeled = (day) => (Array.isArray(day?.stops)
    ? { ...day, stops: day.stops.map((stop) => (stop?._no_place ? hiddenEatingPlace(stop, language, { publicCopy }) : stop)) } : day);
  if (itinerary._diet_checked === true) {
    return { ...itinerary, ...(itinerary.tour_title ? { tour_title: tripTitleForGuest(plan, language) } : {}),
      ...(Array.isArray(itinerary.days) ? { days: itinerary.days.map(relabeled) } : {}) };
  }
  const out = { ...itinerary, _diet_checked: true };
  // 제목도 모델이 쓴 글이다("Seoul, Try Hanwoo for dinner"). 낱말로 고르지 않고 정해진 제목과 날짜·도시만 보인다.
  if (out.tour_title) out.tour_title = tripTitleForGuest(plan, language);
  if (out.departure_guide && typeof out.departure_guide === 'object') {
    out.departure_guide = departureForDiets(out.departure_guide);
  }
  // 도착 안내의 단계도 모델이 쓴다 → 정해진 안내로 바꾸고 표시를 남긴다(두 번 거쳐도, 번역한 뒤에도 그대로).
  if (out.arrival_guide?.steps?.length > 0 && !out.arrival_guide._self_healed) {
    out.arrival_guide = { ...out.arrival_guide, steps: defaultArrivalSteps(out.arrival_guide.steps, language, { airport: out.arrival_guide.airport }), _self_healed: true };
  }
  if (out.accommodation && typeof out.accommodation === 'object') {
    out.accommodation = { ...out.accommodation };
    for (const field of ['why', 'reason', 'recommendation_reason', 'booking_tip', 'bookingTip', 'tip', 'note', 'description']) delete out.accommodation[field];
  }
  if (Array.isArray(out.days)) {
    out.days = out.days.map((day) => {
      if (!day || typeof day !== 'object') return day;
      if (day._diet_checked === true) return relabeled(day);
      const shown = { ...day, _diet_checked: true };
      delete shown.theme;
      delete shown.tweak_notes;
      if (day.intercity_transit?.instruction) {
        shown.intercity_transit = { ...day.intercity_transit };
        delete shown.intercity_transit.instruction;
      }
      if (Array.isArray(day.stops)) {
        shown.stops = day.stops.map((stop) => stopForDiets(stop, diets, language, { publicCopy }));
        withCheckedRoutes(shown);
      }
      return shown;
    });
  }
  if (out.recommended_restaurants) {
    out.recommended_restaurants = recommendedForDiets(out.recommended_restaurants, diets, { trustUnmarked: planCreatedMs(plan) >= TRUSTED_LISTS_SINCE });
  }
  return out;
}

/**
 * 화면이 저장된 일정을 읽는 문. 읽자마자 한 번 거쳐, 그 아래 화면 조각이 원본을 볼 일이 없게 한다(편집과 번역만 원본을 쓴다).
 * 식이가 없는 손님은 받은 문서 그대로.
 * @template {{itinerary?: any, input?: any}} P
 * @param {P} plan @param {string} [language] @returns {P}
 */
export function planForGuest(plan, language = 'en') {
  const itinerary = itineraryForGuest(plan, language);
  return itinerary === plan?.itinerary ? plan : { ...plan, itinerary };
}
