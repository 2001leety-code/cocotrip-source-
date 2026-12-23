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
 * 만들어지는 중인 일정 문서에도 식이를 적는다 — 스트리밍 중에 열어 본 식이 손님의 화면이 아직 검사하지 않은 식당 글을 숨길 수 있게.
 * @param {any} body 요청 본문 @returns {{dietaryRestrictions?: string[]}}
 */
export function skeletonDiets(body) {
  const { dietaryRestrictions } = splitDiets(body?.dietPrefs, body?.dietaryRestrictions || body?.allergies);
  return dietaryRestrictions.length > 0 ? { dietaryRestrictions } : {};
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
const isFoodPlace = (stop) => FOOD_PLACES.includes(String(stop.category || '').toLowerCase())
  || MARKET_NAME.test([stop.name, stop.display_name, stop.local_tag].filter((v) => typeof v === 'string').join(' '));
// 그 밖의 장소(야경·공원 등)의 글이 고기·생선 음식을 말하면 그 글만 숨긴다. 식당과 시장은 낱말로 가리지 않는다(위에서 통째로
//   숨긴다) — 이 목록은 관광지 글이 한 줄 새는 것을 줄이는 두 번째 그물이고, 여기 걸려도 잃는 것은 팁 한 줄이다.
const ANIMAL_FOOD = new RegExp([
  '\\b(?:pork|beef|chicken|meats?|bbq|barbecue|sashimi|sushi|seafood|fish|crabs?|shrimps?|prawns?|squid|octopus|eel|abalone|oysters?|clams?|lamb|mutton|duck|bacon|ham|sausages?|anchov(?:y|ies)|yukhoe|samgyeopsal|bulgogi|galbi|jokbal|sundae|gopchang|samgyetang|dakgalbi|dakgangjeong|chimaek)\\b',
  '돼지|고기|한우|닭|치킨|치맥|횟집|생선|모둠회|물회|육회|해산물|해물|새우|오징어|문어|낙지|전복|게장|대게|장어|족발|순대|곱창|막창|삼겹|갈비|어묵|멸치|육수|설렁탕|냉면|(?:^|[\\s/·,])회(?=[\\s/·,]|$)',
  '肉|豚|和牛|韓牛|鶏|魚|刺身|寿司|海鮮|海老|蟹|うなぎ|ウナギ|アワビ|チキン|チメク|ユッケ|スンデ|チョッパル|プルコギ|カルビ|サムギョプサル',
  '猪|鸡|雞|鱼|海鲜|虾|螃蟹|鱿|鳗|鲍|牡蛎|牛骨|牛杂|血肠',
].join('|'), 'i');
// 皮肉(비꼼)·筋肉(근육)·海豚(돌고래)은 음식이 아니다.
const namesAnimalFood = (text) => typeof text === 'string' && ANIMAL_FOOD.test(text.replace(/皮肉|筋肉|海豚/g, ''));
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
  const notesIn = (text) => SERVER_NOTE_FIELDS.map((field) => out[field]).filter((note) => typeof note === 'string' && note && text.includes(note));
  if (!isFoodPlace(out)) {
    for (const field of ['tip', 'tip_en', 'description', 'reason', 'personalization_reasoning']) {
      if (!namesAnimalFood(out[field])) continue;
      const kept = notesIn(out[field]).join(' ');
      if (kept) out[field] = kept; else delete out[field];
    }
    return out;
  }
  const written = [out.tip, out.tip_en].filter((v) => typeof v === 'string').join(' ');
  let statuses = evidenceStatusesInText(written);
  // 팁에 등급 문구가 없으면 칸에 적힌 등급으로 — "인증 아님"이라고 알리는 두 등급만(옛 일정의 인증 등급은 모델이 적었을 수 있다).
  if (statuses.length === 0 && Array.isArray(out.dietary_evidence)) {
    statuses = [...new Set(out.dietary_evidence.map((e) => e?.verification_status))].filter((s) => s === 'muslim_friendly' || s === 'vegan_options');
  }
  const tip = [...statuses.map((status) => describeDietaryEvidence(status, language)), ...notesIn(written)].join(' ');
  if (tip) out.tip = tip; else delete out.tip;
  for (const field of ['tip_en', 'description', 'reason']) delete out[field];
  if (!Object.values(REPLACED_REASON).includes(out.personalization_reasoning)) delete out.personalization_reasoning;
  return out;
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
 * 저장된 일정을 보여 주는 곳(화면·PDF 두 가지·내보내기·공개 보기)이 읽기 전에 한 번 거치는 문. 식이가 없는 손님은 그대로.
 * @template {{itinerary?: any, input?: any}} P
 * @param {P} plan 저장된 일정 문서(만든 때와 식이를 여기서 읽는다)
 * @param {string} [language] 보는 사람 언어
 * @returns {P['itinerary']}
 */
export function itineraryForGuest(plan, language = 'en') {
  const itinerary = plan?.itinerary;
  const diets = savedPlanDiets(plan?.input);
  if (!itinerary || typeof itinerary !== 'object' || !hasSafetyDiet(diets)) return itinerary;
  const out = { ...itinerary };
  if (Array.isArray(out.days)) {
    out.days = out.days.map((day) => {
      if (!day || typeof day !== 'object') return day;
      const shown = { ...day };
      if (namesAnimalFood(shown.theme)) delete shown.theme;
      if (Array.isArray(day.stops)) shown.stops = day.stops.map((stop) => stopForDiets(stop, diets, language));
      return shown;
    });
  }
  if (out.recommended_restaurants) {
    out.recommended_restaurants = recommendedForDiets(out.recommended_restaurants, diets, { trustUnmarked: planCreatedMs(plan) >= TRUSTED_LISTS_SINCE });
  }
  return out;
}
