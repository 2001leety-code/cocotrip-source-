/**
 * 손님이 자유 글에 적은 "못 먹는 것"을 읽는다 (2026-12-26).
 *
 * 왜: 특별 요청에 "해산물 알레르기"라고 적어도 횟집이 나왔고, 넓게 고치자 "해산물을 좋아해요"라고 적은 손님이 횟집을 잃었다.
 * 못 먹는다는 말투는 끝이 없어(안 됩니다, 피해 주세요, 以外, 除了…) 하나씩 적어서는 다 알아듣지 못한다. 그래서 거꾸로 본다:
 *   글을 조각으로 나눠, 재료가 나왔는데 "좋아한다·먹고 싶다·괜찮다·알레르기 없다"고 말한 조각이 아니면 그 재료를 뺀다.
 *   잘못 읽어도 먹고 싶던 가게 하나가 빠지는 쪽이지, 못 먹는 것이 나오는 쪽이 아니다.
 * 가게의 이름과 종류만 보고 주재료가 그것인 가게를 고르지 않을 뿐이다 — 안전을 약속하지 않는다(재료 자료가 없다).
 */
import { dietaryEvidenceFor, dietaryTagsOfRow } from './dietary-trust.js';

/** 저장된 플랜에서 손님이 쓴 글과 빼 달라고 한 곳. 저장은 input 아래에 한다(planPersister) — 수정 요청도 처음 만들 때와 같은 조건을 지키게. */
export function savedGuestFood(planData) {
  const input = planData?.input || {};
  const intent = input.planner_intent_v1 || {};
  const text = [input.specialRequest || input.special_request || intent.specialRequest, intent.revision?.note];
  return { guestText: text.filter((t) => typeof t === 'string').join('\n'), avoidStopNames: Array.isArray(intent.revision?.avoidStopNames) ? intent.revision.avoidStopNames : [] };
}

const SENTENCE = /[.!?\n;。！？；]+/;
const PIECE = /[,、，:：]|\b(?:but|however|although|though|and (?=(?:we|i|she|he|they|my|our|eat|try|have|the)\b)|the rest|others)\b|(?<=지만|는데|은데|시고|주고|먹고|하고|말고|빼고|외에|외에는|이외에)\s|하지만|그런데|けど|ですが|(?<=以外(?:で|は|なら)?)(?!で|は|なら)|但是|但|不过|不過/i;
/** 바로 뒤에 못 먹는 것이 오는 말 — 문장이 "다 괜찮아요"로 끝나도 그 조각은 못 먹는 것이다. */
const EXCEPT = /\b(?:except(?: for)?|apart from|aside from|other than|excluding|(?:everything|anything|all|any food) but|besides|nothing with)\b|除了|除去|除開/gi;
const MARK = '\u0001';

/** 요청 본문에서 손님이 직접 쓴 글(특별 요청 + 수정 요청). 동선 계산 전후의 모든 식당 판정이 같은 글을 본다. */
export function guestTextOfBody(body) {
  const parts = [body?.special_request || body?.message, body?.revisionNote || body?.planner_intent_v1?.revision?.note];
  return parts.filter((t) => typeof t === 'string').join('\n');
}

/** 못 먹는 것이 없다는 말. */
const NOT_A_LIMIT = /\bno (?:known )?(?:\w+ ){0,2}(?:allerg|diet|restriction)|\b(?:not|n['’]?t) (?:\w+ )?(?:allergic|vegetarians?|vegans?|muslims?|halal)\b|(?:do ?n['’]?t|do not) have (?:any |a )?(?:\w+ )?(?:allerg|diet|restriction)|(?:do ?n['’]?t|do not|no) need|(?:halal|vegan|vegetarian)(?: food)?(?: is)? not (?:needed|necessary|required)|not necessary|without (?:any )?allerg|(?:알레르기|알러지)(?:는|가|도|은)? ?(?:전혀 |하나도 )?없|(?:할랄|비건|채식|채식주의자|무슬림)(?:은|는|이|가|을|를|도)? ?(?:아니|아닙|안 ?해도|필요 ?없|상관 ?없)|アレルギー(?:は|が|も)?(?:特に)?(?:ない|無|なし|ありません)|(?:没有|沒有|无|無)(?:任何|食物)*(?:过敏|過敏|忌口)|不需要|不是(?:素食|穆斯林)|不用清真/i;
/** 먹고 싶다고 뒤집는 말("놓치고 싶지 않아요"). LIMIT 보다 먼저 본다. */
const WANTS = /(?:n['’]?t|not|never) (?:\w+ ){0,2}miss|can['’]?t (?:wait|get enough)|놓치고 ?싶지 ?않|놓치지|逃したくない|不想错过|不想錯過/i;
/** 못 먹는다, 피한다는 말. 좋아한다는 말과 한 조각에 있으면 이쪽이 이긴다("좋아하지 않아요"). */
const LIMIT = /allerg|alergi|알레르기|알러지|アレルギー|过敏|過敏|anaphyla|epi-?pen|intoleran|sensitiv|c(?:o?e)liac|셀리악|불내|\bhives\b|두드러기|不耐|(?:can ?not|can['’]?t|could ?n['’]?t|unable to|not able to|not allowed|must ?n['’]?t|must not|should ?n['’]?t|should not|do ?n['’]?t|do not|does ?n['’]?t|does not|never|not) (?:\w+ ){0,2}(?:eat|have|take|tolerate|digest|consume|like|want|touch|fond|enjoy|for)|not allowed|(?:not|n['’]?t) (?:a )?(?:\w+ )?fans?|avoid|\bhates?\b|dislike|without|exclude|(?:make|get|give)s? (?:me|him|her|us|them) (?:sick|ill|hives)|react(?:s|ion)?\b|\bno\b(?! (?:problem|issue|worr|matter|rush|idea|limit|preference))|[- ]free\b|free (?:of|from)|(?:안|못) ?(?:먹|드시|드세|드십|드셔|드실|좋아|됩|돼|되)|(?:먹지|드시지|들지|좋아하지|즐기지) ?(?:못|않|말|안)|먹을 ?수 ?없|드실 ?수 ?없|먹으면 ?안|드시면 ?안|빼 ?(?:주|고|줘)|제외|피해|피하|금지|싫|별로|못 ?드|食べ(?:られ(?:な|ま)|れ(?:な|ま)|な|ませ|たくな)|苦手|抜き|避け|控え|遠慮|なしで|除いて|嫌い|だめ|ダメ|無理|\bNG\b|不能|不可以|不吃|不食|吃不了|忌口|忌|不(?:太|怎么|怎麼|是很)?(?:喜欢|喜歡|想|爱|愛|要|行)|避免|避开|避開|讨厌|討厭|别|別/i;
const LIKES = /\blov(?:e|es|ing|ed)\b|\blikes?\b|enjoy|favou?rite|\bbest\b|\bmust\b|\bwant(?:s|ed)?\b|would like|we['’]d like|looking forward|excited|recommend|include|\badd\b|\btry(?:ing)?\b|\beat (?:good|fresh|lots|some|local|real|more|as much)|\bfans? of\b|crav|\bcan (?:eat|have)\b|eats? (?:everything|anything|all)|\b(?:is|are|was|were) (?:also )?(?:fine|ok|okay|good|great|welcome)|no problem|happy (?:to|with)|markets?\b|\btours?\b|visit|잘 ?먹|좋|먹고|드시고 ?싶|먹어 ?보|먹을 ?수 ?있|맛보|맛집|즐겨|최애|괜찮|상관없|추천|넣어|가고 ?싶|꼭|시장|好き|食べたい|大好物|大丈夫|食べてみたい|おすすめ|行きたい|市場|喜欢|喜歡|想|爱吃|愛吃|可以|没问题|沒問題|推荐|推薦|市场/i;

const MORE = /^\s*(?:includ|especially|particularly|like\b|such as|특히|特に|包括|尤其|特别|特別)/i;
/** 글을 조각으로 나누고 조각마다 뜻을 붙인다: none(제약 없음) · likes(좋아함) · limit(못 먹음) · ''(어느 쪽인지 말하지 않음). */
function piecesOf(text) {
  return String(text || '').split(SENTENCE).flatMap((sentence) => sentence.replace(EXCEPT, `,${MARK}`).split(PIECE))
    .filter((p) => typeof p === 'string' && p.trim() && p !== MARK)
    .reduce((out, p) => {
      const before = out[out.length - 1]?.kind;
      const more = MORE.test(p) && (before === 'likes' || before === 'none'); // "다 잘 먹어요. 특히 해산물"
      const kind = more ? 'likes' : p.includes(MARK) ? 'limit' : NOT_A_LIMIT.test(p) ? 'none' : WANTS.test(p) ? 'likes' : LIMIT.test(p) ? 'limit' : LIKES.test(p) ? 'likes' : '';
      out.push({ p, kind });
      return out;
    }, []);
}

const SEA_FOOD_ROWS = /sea ?food|fish|sushi|sashimi|shrimp|prawn|crab|oyster|lobster|clam|\beels?\b|octopus|squid|salmon|tuna|해물|해산물|해선|짬뽕|연어|참치|수산|횟집|회센터|생선|초밥|스시|사시미|조개|새우|게장|게요리|대게|꽃게|킹크랩|랍스터|낙지|주꾸미|쭈꾸미|오징어|문어|꼼장어|장어|굴국|굴밥|굴요리|굴전|굴구이|(?<![가-힣])굴(?![가-힣])|전복|아귀|복어|복국|추어|매운탕|물회|멸치|고등어|갈치|어묵|바지락|홍합|가리비|코다리|동태|명태|대구탕|자갈치/i;
const PORK_ROWS = /pork|samgyeop|jokbal|bossam|gopchang|sundae|돼지|삼겹|족발|보쌈|순대|곱창|막창|제육|돈가스|돈까스|국밥|감자탕|고기국수|부대찌개|수육|오겹|목살|갈매기살|편육|두루치기|머릿고기|\bBBQ\b|고기요리|밀면/i;
const BEEF_ROWS = /beef|bulgogi|hanwoo|galbi|소고기|쇠고기|한우|불고기|갈비|육회|설렁탕|곰탕|우육|소머리|차돌|gopchang|곱창|\bBBQ\b|고기요리|햄버거|버거|스테이크/i;
const CHICKEN_ROWS = /chicken|닭|치킨|삼계/i;

/** [손님 글에 나오는 재료, 그 재료가 주인공인 가게의 이름·종류]. 적은 말이 넓으면 넓게 뺀다. */
const INGREDIENTS = [
  [/sea ?food|shellfish|crustacean|mollus|shrimp|prawn|\bcrabs?\b|lobster|oyster|clam|mussel|scallop|squid|octopus|\bfish\b|salmon|tuna|mackerel|anchov|cod\b|\beels?\b|sushi|sashimi|raw food|날것|날음식|生もの|生食|갑각류|조개|새우|해산물|해물|생선|(?<![가-힣])(?:게|회|굴)(?:는|를|와|과|랑|이랑|나|이나|도|은|을)?(?![가-힣])|오징어|문어|낙지|연어|장어|고등어|참치|전복|초밥|甲殻|貝|魚|海鮮|シーフード|エビ|海老|えび|カニ|かに|イカ|タコ|刺身|寿司|サバ|鯖|牡蠣|カキ|鮭|サーモン|マグロ|海鲜|虾|蝦|蟹|贝|鱼|生冷|吃生|三文鱼|生蚝/i, SEA_FOOD_ROWS],
  [/\bnuts?\b|peanut|almond|cashew|walnut|pistachio|땅콩|견과|호두|아몬드|ナッツ|ピーナ|落花生|くるみ|花生|坚果|堅果|核桃/i, /\bnuts?\b|peanut|땅콩|견과|호두|아몬드|잣|Thai|태국|베트남|동남아|SEA\b/i],
  [/\beggs?\b|계란|달걀|卵|玉子|たまご|鸡蛋|雞蛋|蛋类/i, /\beggs?\b|omelet|계란|달걀|에그|오믈렛|오므라이스|김밥|토스트|Brunch|브런치|Bakery|베이커리|Dessert|디저트/i],
  [/dairy|\bmilk\b|lactose|cheese|butter|유제품|우유|유당|치즈|乳製品|牛乳|乳糖|チーズ|乳制品|牛奶|奶制品|奶製品/i, /dairy|milk|cheese|pizza|cream|우유|치즈|피자|크림|파스타|이탈리아|Western|양식|Dessert|디저트|Bakery|베이커리|Brunch|브런치/i],
  [/gluten|(?<!buck)wheat|c(?:o?e)liac|flour|글루텐|밀가루|(?<![가-힣])밀(?![가-힣])|셀리악|グルテン|小麦|麸质|麩質|小麥|面粉|麵粉/i, /noodle|ramen|udon|pasta|pizza|burger|sandwich|bakery|brunch|dumpling|국수|칼국수|만두|라멘|라면|우동|파스타|피자|햄버거|버거|샌드위치|베이커리|빵|토스트|브런치|돈가스|돈까스|밀면|수제비|짜장|짬뽕|치킨|Chicken|Western|Chinese|중식/i],
  [/\bpork\b|\bham\b|bacon|돼지|삼겹|곱창|순대|족발|豚|猪肉|豬肉/i, PORK_ROWS],
  [/\bbeef\b|소고기|쇠고기|곱창|한우|牛肉|吃牛(?!奶)/i, BEEF_ROWS],
  [/red meat|붉은 ?고기|赤身肉|红肉|紅肉/i, new RegExp(`${PORK_ROWS.source}|${BEEF_ROWS.source}`, 'i')],
  [/chicken|닭|鶏|鸡肉|雞肉/i, CHICKEN_ROWS],
  [/sesame|(?<![가-힣])깨(?![가-힣])|참깨|ごま|ゴマ|芝麻/i, /sesame|참깨|들깨|막국수/i],
  [/buckwheat|\bsoba\b|메밀|そば|蕎麦|荞麦|蕎麥/i, /buckwheat|soba|메밀|막국수|소바|냉면|Naengmyeon/i],
  [/\bsoy|(?<!땅)콩|대두|大豆|黄豆|黃豆/i, /soy|tofu|두부|콩국수|순두부|청국장/i],
];

/** 이름만 적어도 뜻이 정해지는 식이. 고르는 칸과 같은 근거(신뢰 등급)가 있는 가게만 남긴다. */
const DIETS = [
  ['halal', /halal|할랄|ハラ[ーール]|清真|\bmuslims?\b|무슬림|이슬람|ムスリム|イスラム|穆斯林/i],
  ['vegan', /\bvegans?\b|plant[- ]based|비건|ヴィーガン|ビーガン|纯素|純素|全素/i],
  ['vegetarian', /vegetarian|\bveggies?\b|채식|ベジタリアン|素食|吃素/i],
];
const NO_MEAT = /\bmeat\b(?! ?(?:market|street))|(?<![가-힣])(?:고기|육류)|お肉|肉類|(?<![牛豚猪豬鸡雞鶏羊鸭鴨烤])肉(?!串)/i;
const RED_MEAT = /red meat|붉은 ?고기|红肉|紅肉/i;
const PESCATARIAN = /pescat|페스카테리언|페스코/i;
const KOSHER = /kosher|코셔|コーシャ/i;

/**
 * 손님 글에서 읽은 것.
 * @returns {{ diets: string[], avoid: RegExp[], any: boolean }} any = 못 먹는 것을 적었는가(재료를 몰라도 — 음식이 정해진 코스는 식당 칸으로 바꾼다)
 */
export function guestFoodCare(text) {
  const pieces = piecesOf(text);
  const join = (kinds) => pieces.filter(({ kind }) => kinds.includes(kind)).map(({ p }) => p).join('\n');
  const mentioned = join(['limit', '']);
  const limited = join(['limit']);
  // 식이 이름은 "비건 음식도 좋아해요" 조각을 빼고 본다. 할랄은 좋아한다고 적어도 지킨다.
  const said = join(['limit', '', 'likes']);
  const diets = DIETS.filter(([diet, re]) => re.test(diet === 'halal' ? said : mentioned)).map(([diet]) => diet);
  if (NO_MEAT.test(limited) && !RED_MEAT.test(limited) && !diets.includes('vegan') && !diets.includes('vegetarian')) diets.push('vegetarian');
  const avoid = INGREDIENTS.filter(([re]) => re.test(mentioned)).map(([, rows]) => rows);
  if (diets.includes('halal') || KOSHER.test(said)) avoid.push(PORK_ROWS);
  if (PESCATARIAN.test(said)) avoid.push(PORK_ROWS, BEEF_ROWS, CHICKEN_ROWS);
  return { diets, avoid, any: diets.length > 0 || avoid.length > 0 || /allerg|alergi|알레르기|알러지|アレルギー|过敏|過敏|anaphyla|epi-?pen|intoleran|불내|不耐/i.test(limited) };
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
