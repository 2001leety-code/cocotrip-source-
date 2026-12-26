/**
 * 손님이 자유 글에 적은 "못 먹는 것"을 읽는다 (2026-12-26).
 *
 * 왜: 특별 요청에 "해산물 알레르기"라고 적어도 횟집이 나왔고, 넓게 고치자 "해산물을 좋아해요"라고 적은 손님이 횟집을 잃었다.
 * 그래서 문장을 조각으로 나눠, 못 먹는다고 말한 조각에 나온 재료만 뺀다. 좋아한다, 없다, 필요 없다는 조각은 빼지 않는다.
 * 가게의 이름과 종류만 보고 주재료가 그것인 가게를 고르지 않을 뿐이다 — 안전을 약속하지 않는다(재료 자료가 없다).
 */
import { dietaryEvidenceFor, dietaryTagsOfRow } from './dietary-trust.js';

const SENTENCE = /[.!?\n;。！？；]+/;
const PIECE = /[,、，]|\b(?:but|however|although|though|except(?: for)?|and (?=(?:we|i|she|he|they|my|our) )|the rest|others)\b|(?<=지만|는데|은데)\s|하지만|그런데|けど|ですが|但是|但|不过|不過/i;

/** 요청 본문에서 손님이 직접 쓴 글(특별 요청 + 수정 요청). 동선 계산 전후의 모든 식당 판정이 같은 글을 본다. */
export function guestTextOfBody(body) {
  const parts = [body?.special_request || body?.message, body?.revisionNote || body?.planner_intent_v1?.revision?.note];
  return parts.filter((t) => typeof t === 'string').join('\n');
}

/** 못 먹는 것이 없다는 말. */
const NOT_A_LIMIT = /\bno (?:\w+ ){0,2}(?:allerg|diet|restriction)|\b(?:not|n['’]?t) (?:\w+ )?(?:allergic|vegetarians?|vegans?|muslims?|halal)\b|(?:do ?n['’]?t|do not|no) need|(?:halal|vegan|vegetarian)(?: food)?(?: is)? not (?:needed|necessary|required)|not necessary|without (?:any )?allerg|알레르기(?:는|가|도|은)? ?(?:전혀 |하나도 )?없|알러지(?:는|가|도|은)? ?(?:전혀 |하나도 )?없|(?:할랄|비건|채식|채식주의자|무슬림)(?:은|는|이|가|을|를|도)? ?(?:아니|아닙|안 ?해도|필요 ?없|상관 ?없)|アレルギー(?:は|が|も)?(?:特に)?(?:ない|無|なし|ありません)|(?:没有|沒有|无|無)(?:任何|食物)*(?:过敏|過敏|忌口)|不需要|不是(?:素食|穆斯林)|不用清真/i;
/** 못 먹는다, 피한다는 말. */
const LIMIT = /allerg|alergi|알레르기|알러지|アレルギー|过敏|過敏|anaphyla|epi-?pen|intoleran|c(?:o?e)liac|셀리악|\bhives\b|두드러기|不耐|(?:can ?not|can['’]?t|could ?n['’]?t|unable to|not able to|not allowed to|must ?n['’]?t|must not|should ?n['’]?t|should not) (?:\w+ )?(?:eat|have|take|tolerate|digest|consume|do)|(?:do ?n['’]?t|do not|does ?n['’]?t|does not|never|not) (?:\w+ )?(?:eat|like|want|have|take|consume|touch|fond)|avoid|\bhates?\b|dislike|without|exclude|\bno\b(?! (?:problem|issue|need|worr|matter|rush|idea|limit|preference))|[- ]free\b|free (?:of|from)|(?:안|못) ?(?:먹|드시|드세|드십|드셔|드실|좋아)|먹지 ?(?:못|않|말|안)|먹으면 ?안|드시면 ?안|빼 ?(?:주|고|줘)|제외|싫어|食べ(?:られ(?:な|ま)|な|ませ)|苦手|抜き|除いて|嫌い|だめ|ダメ|\bNG\b|不能(?:吃|碰|沾)|不吃|不食|忌口|忌|不喜欢|不喜歡|不要|讨厌|討厭/i;
const LIKES = /\blov(?:e|es|ing)\b|\blikes?\b|enjoy|favou?rite|\bwant(?:s|ed)? to (?:try|eat|taste)|would like|we['’]d like|\btry\b|좋아|먹고 ?싶|드시고 ?싶|맛보|즐겨|최애|好き|食べたい|大好物|喜欢|喜歡|想吃|爱吃|愛吃/i;

/** 못 먹는다고 말한 조각만 이어 붙인 글. 어느 쪽인지 말하지 않은 조각("새우, 게, 땅콩 알레르기")은 같은 문장에 못 먹는다는 말이 있으면 함께 본다. */
function limitedText(text) {
  return String(text || '').split(SENTENCE).flatMap((sentence) => {
    const pieces = sentence.split(PIECE).filter((p) => typeof p === 'string' && p.trim()).map((p) => ({
      p, kind: NOT_A_LIMIT.test(p) ? 'none' : LIMIT.test(p) ? 'limit' : LIKES.test(p) ? 'likes' : '',
    }));
    // "no allergies except shrimp" 는 except 뒤 조각에 못 먹는다는 말이 없다.
    const except = /except/i.test(sentence) && pieces.some(({ kind }) => kind === 'none');
    if (!except && !pieces.some(({ kind }) => kind === 'limit')) return [];
    return pieces.filter(({ kind }) => kind === 'limit' || kind === '').map(({ p }) => p);
  }).join('\n');
}

const SEA_FOOD_ROWS = /sea ?food|fish|sushi|sashimi|shrimp|prawn|crab|oyster|lobster|clam|\beels?\b|octopus|squid|해물|해산물|해선|수산|횟집|회센터|생선|초밥|스시|사시미|조개|새우|게장|게요리|대게|꽃게|킹크랩|랍스터|낙지|주꾸미|쭈꾸미|오징어|문어|꼼장어|장어|굴국|굴밥|굴요리|굴전|굴구이|(?<![가-힣])굴(?![가-힣])|전복|아귀|복어|복국|추어|매운탕|물회|멸치|고등어|갈치|어묵|바지락|홍합|가리비|코다리|동태|명태|대구탕|자갈치/i;
const PORK_ROWS = /pork|samgyeop|jokbal|bossam|gopchang|sundae|돼지|삼겹|족발|보쌈|순대|곱창|막창|제육|돈가스|돈까스|국밥|감자탕|부대찌개|수육|오겹|목살|갈매기살|편육|두루치기|머릿고기|\bBBQ\b|고기요리|밀면/i;
const BEEF_ROWS = /beef|bulgogi|hanwoo|galbi|소고기|쇠고기|한우|불고기|갈비|육회|설렁탕|곰탕|우육|소머리|차돌|gopchang|곱창|\bBBQ\b|고기요리|햄버거|버거|스테이크/i;
const CHICKEN_ROWS = /chicken|닭|치킨|삼계/i;

/** [손님 글에 나오는 재료, 그 재료가 주인공인 가게의 이름·종류]. 적은 말이 넓으면 넓게 뺀다. */
const INGREDIENTS = [
  [/sea ?food|shellfish|crustacean|mollus|shrimp|prawn|\bcrabs?\b|lobster|oyster|clam|mussel|scallop|squid|octopus|\bfish\b|sushi|sashimi|raw food|날것|날음식|生もの|生食|갑각류|조개|새우|해산물|해물|생선|(?<![가-힣])(?:게|회|굴)(?:는|를|와|과|랑|이랑|나|이나|도|은|을)?(?![가-힣])|오징어|문어|초밥|甲殻|貝|魚|海鮮|シーフード|エビ|海老|えび|カニ|かに|イカ|タコ|刺身|寿司|海鲜|虾|蝦|蟹|贝|鱼|生鱼|寿司/i, SEA_FOOD_ROWS],
  [/\bnuts?\b|peanut|almond|cashew|walnut|땅콩|견과|호두|아몬드|ナッツ|ピーナ|落花生|くるみ|花生|坚果|堅果|核桃/i, /\bnuts?\b|peanut|땅콩|견과|호두|아몬드|잣|Thai|태국|베트남|동남아|SEA\b/i],
  [/\beggs?\b|계란|달걀|卵|玉子|たまご|鸡蛋|雞蛋|蛋类/i, /\beggs?\b|omelet|계란|달걀|에그|오믈렛|오므라이스|토스트|Brunch|브런치|Bakery|베이커리|Dessert|디저트/i],
  [/dairy|\bmilk\b|lactose|cheese|butter|유제품|우유|유당|치즈|乳製品|牛乳|乳糖|チーズ|乳制品|牛奶|奶制品|奶製品/i, /dairy|milk|cheese|pizza|cream|우유|치즈|피자|크림|파스타|이탈리아|Western|양식|Dessert|디저트|Bakery|베이커리|Brunch|브런치/i],
  [/gluten|wheat|c(?:o?e)liac|flour|글루텐|밀가루|(?<![가-힣])밀(?![가-힣])|셀리악|グルテン|小麦|麸质|麩質|小麥|面粉|麵粉/i, /noodle|ramen|udon|pasta|pizza|burger|sandwich|bakery|brunch|dumpling|국수|칼국수|만두|라멘|라면|우동|파스타|피자|햄버거|버거|샌드위치|베이커리|빵|토스트|브런치|돈가스|돈까스|밀면|수제비|짜장|짬뽕|치킨|Chicken|Western|Chinese|중식/i],
  [/\bpork\b|돼지|豚|猪肉|豬肉/i, PORK_ROWS],
  [/\bbeef\b|소고기|쇠고기|牛肉/i, BEEF_ROWS],
  [/red meat|붉은 ?고기|赤身肉|红肉|紅肉/i, new RegExp(`${PORK_ROWS.source}|${BEEF_ROWS.source}`, 'i')],
  [/chicken|닭고기|鶏肉|鸡肉|雞肉/i, CHICKEN_ROWS],
  [/sesame|(?<![가-힣])깨(?![가-힣])|참깨|ごま|ゴマ|芝麻/i, /sesame|참깨|들깨|막국수/i],
  [/buckwheat|\bsoba\b|메밀|そば|蕎麦|荞麦|蕎麥/i, /buckwheat|soba|메밀|막국수|소바|냉면|Naengmyeon/i],
  [/\bsoy|(?<!땅)콩|대두|大豆|黄豆|黃豆/i, /soy|tofu|두부|콩국수|순두부|청국장/i],
];

/** 이름만 적어도 뜻이 정해지는 식이. 고르는 칸과 같은 근거(신뢰 등급)가 있는 가게만 남긴다. */
const DIETS = [
  ['halal', /halal|할랄|ハラ[ーール]|清真|\bmuslims?\b|무슬림|이슬람|ムスリム|イスラム|穆斯林/i],
  ['vegan', /\bvegans?\b|비건|ヴィーガン|ビーガン|纯素|純素|全素/i],
  ['vegetarian', /vegetarian|채식|ベジタリアン|素食|吃素/i],
];
const NO_MEAT = /\bmeat\b(?! ?(?:market|street))|(?<![가-힣])(?:고기|육류)|お肉|肉類|(?<![牛豚猪豬鸡雞鶏])肉/i;
const RED_MEAT = /red meat|붉은 ?고기|红肉|紅肉/i;
const PESCATARIAN = /pescat|페스카테리언|페스코/i;
const KOSHER = /kosher|코셔|コーシャ/i;

/**
 * 손님 글에서 읽은 것.
 * @returns {{ diets: string[], avoid: RegExp[], any: boolean }} any = 못 먹는 것을 적었는가(재료를 몰라도 — 음식이 정해진 코스는 식당 칸으로 바꾼다)
 */
export function guestFoodCare(text) {
  const all = String(text || '');
  if (!all.trim()) return { diets: [], avoid: [], any: false };
  const limited = limitedText(all);
  // 식이 이름은 "아니다, 필요 없다, 비건 음식도 좋아해요" 조각을 빼고 본다. 할랄은 좋아한다고 적어도 지킨다.
  const pieces = all.split(SENTENCE).flatMap((s) => s.split(PIECE)).filter((p) => typeof p === 'string' && p && !NOT_A_LIMIT.test(p));
  const says = (re, likesCount) => pieces.some((p) => re.test(p) && (likesCount || !LIKES.test(p)));
  const diets = DIETS.filter(([diet, re]) => says(re, diet === 'halal')).map(([diet]) => diet);
  if (NO_MEAT.test(limited) && !RED_MEAT.test(limited) && !diets.includes('vegan') && !diets.includes('vegetarian')) diets.push('vegetarian');
  const avoid = INGREDIENTS.filter(([said]) => said.test(limited)).map(([, rows]) => rows);
  if (diets.includes('halal') || says(KOSHER, true)) avoid.push(PORK_ROWS);
  if (says(PESCATARIAN, true)) avoid.push(PORK_ROWS, BEEF_ROWS, CHICKEN_ROWS);
  return { diets, avoid, any: diets.length > 0 || avoid.length > 0 || /allerg|alergi|알레르기|알러지|アレルギー|过敏|過敏|anaphyla|epi-?pen|intoleran/i.test(limited) };
}

/**
 * 이 손님에게 고를 수 있는 식당. 처음 고를 때, 쉬는 식당을 바꿀 때, 겹치는 식당을 바꿀 때, 저장 전 판정이 모두 이 목록을 쓴다.
 * @param {Array<object>} foodIndex @param {string} guestText 손님이 직접 쓴 글 @param {string[]} [avoidNames] 빼 달라고 한 이름
 */
export function restaurantsForGuest(foodIndex, guestText = '', avoidNames = []) {
  let rows = Array.isArray(foodIndex) ? foodIndex : [];
  const banned = new Set((avoidNames || []).map((n) => String(n || '').trim()).filter(Boolean));
  if (banned.size > 0) rows = rows.filter((r) => ![r?.name, r?.nameEn, r?.name_ko].some((n) => banned.has(String(n || '').trim())));
  const { diets, avoid } = guestFoodCare(guestText);
  if (diets.length > 0) rows = rows.filter((r) => { const tags = dietaryTagsOfRow(r); return diets.every((d) => dietaryEvidenceFor(r, d, tags)); });
  return avoid.length === 0 ? rows : rows.filter((r) => !avoid.some((re) => re.test([r?.name, r?.nameEn, r?.type, r?.category, r?.cuisine, r?.cuisineKo].filter(Boolean).join(' '))));
}
