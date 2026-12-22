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
