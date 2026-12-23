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

/**
 * "근처 추천 식당" 목록에서 식이 손님에게 보이면 안 되는 묶음을 뺀다. `general`(과 옛 한 줄 목록)은 고깃집·횟집이
 * 섞인 일반 식당이라, 할랄·비건·채식 손님에게는 자기 식이 묶음만 남긴다. 이미 저장된 일정에도 들어 있어 화면·PDF·
 * 내보내기·공개 보기가 모두 이 함수를 거친다.
 * @template T
 * @param {T} recs itinerary.recommended_restaurants
 * @param {unknown} diets savedPlanDiets(plan.input) 같은 식이 목록
 * @returns {T}
 */
export function recommendedForDiets(recs, diets) {
  if (!recs || typeof recs !== 'object' || !Array.isArray(diets) || !diets.some((d) => safetyDietName(d))) return recs;
  /** @type {any} */
  const own = Array.isArray(recs) ? {} : { ...recs };
  delete own.general;
  // 할랄과 채식을 함께 고른 손님: 할랄 묶음에는 고기 식당이 있어 채식 묶음만 남긴다.
  if (own.vegan && diets.some((d) => ['Vegan', 'Vegetarian'].includes(safetyDietName(d)))) delete own.halal;
  return own;
}

/**
 * 일정에 붙은 "추천 메뉴"를 이 손님에게 보여도 되는가. 추천 메뉴는 모델이 쓴 글이고 식이 검사를 거치지 않아,
 * 식이 손님에게는 보여 주지 않는다(새 일정은 저장 전에 지운다. 이 함수는 이미 저장된 일정용).
 * @param {unknown} diets @returns {boolean}
 */
export const showsDishList = (diets) => !(Array.isArray(diets) && diets.some((d) => safetyDietName(d)));
