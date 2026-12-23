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
 * 할랄과 비건·채식을 함께 고른 손님: 같은 식당에서 둘 다 확인된 표시(diets_checked)가 있는 줄만 남긴다. 옛 목록에는
 * 그 표시가 없어 빈 묶음이 되고, 화면과 PDF 가 "아직 없습니다"라고 적는다.
 * @template T
 * @param {T} recs itinerary.recommended_restaurants
 * @param {unknown} diets savedPlanDiets(plan.input) 같은 식이 목록
 * @returns {T}
 */
export function recommendedForDiets(recs, diets) {
  if (!recs || typeof recs !== 'object' || !Array.isArray(diets) || !hasSafetyDiet(diets)) return recs;
  const bucket = wantsPlantFood(diets) ? 'vegan' : 'halal';
  /** @type {any} */
  const saved = recs;
  const list = Array.isArray(saved[bucket]) ? saved[bucket] : [];
  const both = wantsPlantFood(diets) && wantsHalalFood(diets);
  /** @type {any} */
  const own = { [bucket]: both ? list.filter((r) => Array.isArray(r?.diets_checked) && diets.map(safetyDietName).filter(Boolean).every((d) => r.diets_checked.includes(d.toLowerCase()))) : list };
  return own;
}

/** 서버가 식당을 바꿀 때 적는 이유(revisitPolicy) — 식이 손님에게 남겨도 되는 유일한 "고른 이유" 글. */
export const REPLACED_REASON = Object.freeze({
  ko: '검증 식당 대안으로 교체했습니다.',
  en: 'Replaced with a verified alternative restaurant.',
  ja: '確認済みの代替レストランに差し替えました。',
  zh: '已替换为经核实的替代餐厅。',
});

// 먹을거리를 권하는 글이 붙는 장소. 시장도 넣는다 — 시장 팁은 거의 "무엇을 먹어 보라"는 글이다.
const FOOD_PLACES = ['food', 'restaurant', 'cafe', 'dessert', 'bar', 'street_food', 'market'];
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
 * @returns {T}
 */
export function stopForDiets(stop, diets, language = 'en') {
  if (!stop || typeof stop !== 'object' || !hasSafetyDiet(diets)) return stop;
  /** @type {any} */
  const out = { ...stop };
  delete out.recommended_items;
  if (!FOOD_PLACES.includes(String(out.category || '').toLowerCase())) return out;
  const written = [out.tip, out.tip_en].filter((v) => typeof v === 'string').join(' ');
  let statuses = evidenceStatusesInText(written);
  // 팁에 등급 문구가 없으면 칸에 적힌 등급으로 — "인증 아님"이라고 알리는 두 등급만(옛 일정의 인증 등급은 모델이 적었을 수 있다).
  if (statuses.length === 0 && Array.isArray(out.dietary_evidence)) {
    statuses = [...new Set(out.dietary_evidence.map((e) => e?.verification_status))].filter((s) => s === 'muslim_friendly' || s === 'vegan_options');
  }
  const notes = SERVER_NOTE_FIELDS.map((field) => out[field]).filter((note) => typeof note === 'string' && note && written.includes(note));
  const tip = [...statuses.map((status) => describeDietaryEvidence(status, language)), ...notes].join(' ');
  if (tip) out.tip = tip; else delete out.tip;
  for (const field of ['tip_en', 'description', 'reason']) delete out[field];
  if (!Object.values(REPLACED_REASON).includes(out.personalization_reasoning)) delete out.personalization_reasoning;
  return out;
}

/**
 * 저장된 일정을 보여 주는 곳(화면·PDF 두 가지·내보내기·공개 보기)이 읽기 전에 한 번 거치는 문. 식이가 없는 손님은 그대로.
 * @template T
 * @param {T} itinerary
 * @param {unknown} diets savedPlanDiets(plan.input)
 * @param {string} [language]
 * @returns {T}
 */
export function itineraryForDiets(itinerary, diets, language = 'en') {
  if (!itinerary || typeof itinerary !== 'object' || !hasSafetyDiet(diets)) return itinerary;
  /** @type {any} */
  const out = { ...itinerary };
  if (Array.isArray(out.days)) {
    out.days = out.days.map((day) => (day && Array.isArray(day.stops) ? { ...day, stops: day.stops.map((stop) => stopForDiets(stop, diets, language)) } : day));
  }
  if (out.recommended_restaurants) out.recommended_restaurants = recommendedForDiets(out.recommended_restaurants, diets);
  return out;
}
