import { departureMealContext, exemptImpossibleDepartureMeals } from './departureMealExemption.js';
/**
 * blockMode.js — zone_courses 기반 block-mode planner pipeline (P128, 2026-05-21).
 *
 * 운영자가 사전 큐레이트한 day-block (zone_courses Firestore 컬렉션) 을 가지고
 * Gemini 가 block ID 만 선택 + 약간의 tweak 만 수행. Gemini 부하 1/10 + 검증된
 * 동선 동시 확보.
 *
 * 진입 조건:
 *   shouldUseBlockMode(city, durationDays, dietPrefs)
 *     - Firestore zone_courses where city == ? AND status == 'published'
 *       (block_type 은 FEATURE_ACTIVITY_BLOCKS 플래그로 in-code 필터: OFF=city_day 만 / ON=+trekking/running_route)
 *     - count >= 3 이면 block-mode 가능. 부족하면 legacy path 로 폴백.
 *     - dietPrefs 가 비어있거나 (none) 또는 block 의 dietary_options 가 매칭 가능한
 *       경우만 (예: vegan plan + vegan block 없음 = block-mode 불가, legacy 폴백).
 *
 * Pipeline:
 *   1. fetchAvailableBlocks(city) — Firestore published blocks (FEATURE_ACTIVITY_BLOCKS OFF=city_day 만 / ON=+활동 블록)
 *   2. selectBlocksWithGemini(blocks, userInput, geminiClient) — Gemini 빠른 모델 호출.
 *      block ID 배열 (day 별) + tweak instructions 반환.
 *   3. expandBlocksToItinerary(blockSelections, blocks, userInput) — block stops 를
 *      itinerary.days[].stops[] 로 변환 + start_time 계산 + food placeholder 매칭.
 *
 * SAFETY-CRITICAL (CLAUDE.md J — dietary):
 *   - dietPrefs 가 있고 block dietary_options 가 매칭 안 되면 expand 단에서 throw.
 *   - food placeholder 매칭은 _food_index.json + preferred_dietary 매칭. 다중 후보 중
 *     dietary_tags 가 사용자 dietPrefs 와 일치하는 식당만 선택. 매칭 실패 시 throw.
 *
 * ENV flag PLANNER_BLOCK_MODE:
 *   - 'enabled' : 무조건 block-mode (블록 부족하면 throw)
 *   - 'disabled': 무조건 legacy (block-mode 비활성)
 *   - 'auto'    : shouldUseBlockMode 결과에 따라 결정 (기본값)
 */

import { createLlmModel, resolveLlmModel } from '../_shared/llm/index.js';
import {
  AIRPORT_NAMES, AIRPORT_NAMES_KO, AIRPORT_ADDRESSES, airportPoint,
  AIRPORT_ARRIVE_BEFORE_MIN,
  // 도착·출국 계산 — buildPrompt(Gemini 경로)와 같은 값을 쓰기 위해 constants 로 옮겼다.
  // 거리 보정판(estimateAirportTransitMinFrom)은 출국일에만 배선돼 있었는데 도착일도
  // 같이 쓰게 되면서 leaf 로 올렸다(2026-08-04).
  estimateAirportTransitMinFrom, hhmmToMin, arrivalReadyMinutes, arrivalRestDayInfo, departureActivityDeadlineMin,
  MEAL_ROLE_WINDOWS, SCHEDULE_BUFFER_MIN, DEFAULT_LEG_MIN, FIRST_TRAIN_MIN,
} from './constants.js';
import { checkRequiredMeals, repairAndParseJSON, normalizeRegionKey, arrivalRestDayCityKey, regionCityKey } from './responseValidator.js';
import { hasSafetyDiet, tripTimesFrom } from './finalItineraryGate.js';
import { stopDuplicateKey } from './qualityMetrics.js';
import { buildCityPerDayWithBookends } from '../_shared/plannerIntentV1.js';
import { bookendsWithDepartureAirport } from './airportInference.js';
// 2026-12-25: 여행 날짜에 쉬는 곳·없어진 곳·여는 시각·밥때 (사실 = _shared/place-hours.js).
import { closedReason, koreanDate } from '../_shared/place-hours.js';
import { dayCalendar, enforceOpenCourses, fitCourseToDay, isCourseOpen, isSight, openCoursesFor, tripDate, withoutClosedStops, withoutNamedFood } from './courseCalendar.js';
import { recordGeminiUsage } from '../_shared/apiUsageRecorder.js';
// 식이 신뢰 등급 SSOT (.claude/rules/dietary-safety.md). 태그만 보고 "인증" 판정 금지 —
// unverified(naver_local/ai_curated) 행은 점수 경쟁 전에 후보에서 탈락시킨다.
import { dietaryEvidenceFor, dietaryTagsOfRow, describeDietaryEvidence } from '../_shared/dietary-trust.js';
import { DIETARY } from '../_shared/food-care-words.js';

/** 2026-10-26: 블록 도시 키 = 공용 responseValidator.regionCityKey(ja/zh 표시명 → 영문 키, 쉼표 값은 종전 정규화). */
export const blockCityKey = regionCityKey;

// 사용량 실측 기록(비용 가시화 2026-07-09) — fire-and-forget, 어떤 실패도 본 흐름에 영향 0.
// block_mode 는 legacy(logCacheMetrics)와 달리 기록이 전혀 없던 sleeper 공백.
// 2026-10-21 런타임 스위치: modelId = 응답 후 읽은 모델 객체의 .modelId(실제 사용 모델). 없을 때만 env 예측.
function recordBlockUsage(cm, modelId) {
  try {
    recordGeminiUsage({ stage: 'block', model: modelId || resolveLlmModel('block'), cm });
  } catch { /* ignore */ }
}
// The model actually used rides on cacheMetadata as a NON-enumerable field: never persisted with
// itinerary._cache_metadata, invisible to toEqual, and the P278 return shapes stay byte-identical.
function attachModelId(cacheMetadata, modelId) {
  Object.defineProperty(cacheMetadata, 'modelId', { value: modelId, enumerable: false });
  return cacheMetadata;
}

/** 기본 ENV mode — 운영자가 PLANNER_BLOCK_MODE 미설정 시 'auto' (자동 폴백). */
export function getBlockModeEnv() {
  const raw = String(process.env.PLANNER_BLOCK_MODE || '').trim().toLowerCase().replace(/[\r\n]/g, '');
  if (raw === 'enabled' || raw === 'disabled') return raw;
  return 'auto';
}

/**
 * PR-E (2026-06-01): 트레킹/러닝 block_type 을 block_mode 에 편입하는 feature flag.
 *
 * 끊긴 고리 #1 — 위저드 칩·4lang·백엔드 헬퍼·zone_courses 블록(trekking 3 + running_route 2)
 * 인프라는 prod 가동 중이나, fetchAvailableBlocks 가 block_type !== 'city_day' 를 명시적 제외
 * → P321 전환된 빠른 block_mode 경로에서 트레킹/러닝 day 선택 불가.
 *
 * OFF (FEATURE_ACTIVITY_BLOCKS 미설정/'false') → 현재처럼 city_day 만 (byte-identical 절대 보장).
 * ON  ('true')                                  → trekking / running_route 블록도 허용.
 *
 * P102 패턴 (CRLF strip + case-insensitive) 동일 적용 — Vercel env 줄바꿈 오염 방지.
 *
 * @returns {boolean}
 */
export function isActivityBlocksEnabled() {
  const raw = String(process.env.FEATURE_ACTIVITY_BLOCKS || '').trim().toLowerCase().replace(/[\r\n]/g, '');
  return raw === 'true';
}

/**
 * (2026-06-03) "선택한 취미 = 전용 day 1개 보장" feature flag.
 * 운영자 신고/실측(plan c7192a27): HangangBike(따릉이) 스타일을 선택해도 plan 에 안 나옴.
 *   따릉이 블록은 block_type='city_day' 라 서울 city_day ~15개와 동등 경쟁 → Gemini 선택기가 탈락시킴
 *   (블록↔스타일 결정론적 매핑 부재, 순수 LLM theme 추론에만 의존).
 * OFF (미설정/'false') → Gemini 선택 그대로 (현행 byte-identical 절대 보장).
 * ON  ('true')        → Gemini 선택 후 day_selections 후처리로 선택 취미 블록을 안전 day 에 강제 pin.
 */
export function isPinnedActivityDayEnabled() {
  const raw = String(process.env.FEATURE_PINNED_ACTIVITY_DAY || '').trim().toLowerCase().replace(/[\r\n]/g, '');
  return raw === 'true';
}

/**
 * 거동 제약(mobility) 여부 — 활동 블록(트레킹/러닝)의 unsuitable_for 안전 필터 게이트.
 *
 * prod 위저드는 mobility='ok' 하드코딩(WizardForm/index.tsx:213, handlers 디폴트도 'ok').
 * 'normal'/'good' 등 benign 값도 정상 거동 → 활동 블록 유지해야 함(과거 화이트리스트가 'ok'/'none'
 *   뿐이라 'normal' 을 limited 오판 → 트레킹/러닝 silent 제외 trap, 2026-06-04 발견).
 * 화이트리스트 밖(wheelchair_user/severe_mobility_limitation 등 실제 제약값)만 limited=true →
 *   보수적 SAFETY 디폴트(미지의 값 = 안전하게 제외) 유지.
 *
 * @param {string} mobility
 * @returns {boolean}
 */
const NON_LIMITED_MOBILITY = new Set(['ok', 'none', 'normal', 'good', 'full', 'fine']);
export function isLimitedMobility(mobility) {
  const m = String(mobility || '').trim().toLowerCase();
  return !!m && !NON_LIMITED_MOBILITY.has(m);
}

// 자유 글에 적힌 거동 제약 — 위저드에는 고르는 칸이 없어 특별 요청이 유일한 자리다.
const MOBILITY_WORDS = new RegExp([
  /wheel ?chair|mobility (?:issue|problem|impair|limit|scooter|aid)|(?:limited|reduced|poor|low) mobility|handicap|disab(?:led|ility)|crutch|(?:uses?|using|with|has) a (?:walker|cane)/,
  /(?:trouble|difficult(?:y|ies)?|problems?|pain)(?: with| in| when| while)? walking|walking (?:is |are )?(?:very |so |a bit |quite )?(?:difficult|hard|problem|issue|stick|cane|frame|painful)/,
  /(?:can ?not|can['’]?t|could ?n['’]?t|unable to|not able to|does ?n['’]?t|do ?n['’]?t|hard (?:for \w+ )?to|difficult (?:for \w+ )?to|struggles? to)(?: really)? (?:walk|climb|do stairs)|walks? (?:very |quite |a bit )?(?:slow|poorly)|(?:bad|weak|sore|injured) (?:knee|leg|hip|back|ankle|foot|feet)|(?:knee|hip|leg) (?:pain|problem|surgery|injury|replacement)/,
  /휠체어|목발|지팡이|보행기|보행 ?(?:이|에)? ?(?:힘|어려|불편|장애)|거동|장애(?:가|인)|(?:못|힘들게|불편하게|천천히만) ?[걷걸]/,
  /걷지(?:를|는|도)? ?(?:잘 ?)?못|걷(?:기(?:가|를|에|도)?|는 ?(?:게|것이|것을|것도|거|데)(?:가|에)?) ?(?:너무 |많이 |좀 |조금 |아주 |매우 )?(?:힘|어려|불편|싫|아프)|걸을 ?수(?:가|는|도)? ?없|(?:무릎|다리|허리|발목|관절)(?:이|가|을|를|도|에)? ?(?:많이 |너무 |좀 |조금 |매우 )?(?:아프|아파|아픈|안 ?좋|불편|다[쳤치]|수술|약하|통증)/,
  /車椅子|車いす|松葉杖|歩行(?:器|が|に|困難)|歩け(?:な|ま?せん)|歩くこと(?:が|は)(?:でき(?:な|ま?せん)|難|困難)|歩く(?:の|こと)(?:が|は)(?:困難|大変|つら|辛|難し|苦手|遅|きつ)|(?:膝|ひざ|足|腰)(?:が|の)(?:悪|痛|弱|不自由|手術)/,
  /轮椅|輪椅|拐杖|助行|行动不[便方]|行動不[便方]|(?:走|步|腿脚|腿腳)(?:路|行)?(?:有)?(?:困难|困難|不便|不方便|不好|不了|不动|不動|很慢|吃力)|(?:不能|无法|無法|没法|不太能)(?:长时间|長時間|走|步行|多|久)|膝(?:盖|蓋)(?:疼|痛|不好|受伤|受傷|手术|手術)/,
].map((r) => r.source).join('|'), 'i');
const UNSUITABLE_FOR_LIMITED = new Set(['wheelchair_user', 'severe_mobility_limitation', 'mobility_limited', 'mobility_impaired']);
// DIETARY(손님 응대와 같은 목록)에 없는, 알레르기를 적을 때 쓰는 말.
const ALLERGY_WORDS = /(?:do ?n['’]?t|do not|does ?n['’]?t|does not|never|avoid(?:ing)?|no) (?:eat |eating )?(?:any |raw )?(?:meat|fish|sea ?food|beef|chicken|eggs?|dairy|milk|gluten|spicy|shrimp|crab|oysters?|garlic|onions?|alcohol)|(?:안|못) ?(?:먹|드시|드세)|빼 ?주세요|食べません|食べない|不吃|\bnuts?\b|anaphyla|epi-?pen|intoleran|땅콩|견과|ナッツ|ピーナ|落花生|花生|坚果|堅果/i;

/**
 * 손님이 적은 조건에 맞는 코스만 남긴다. 코스 후보는 AI 가 고를 때도, 쉬는 날 때문에 코드가 바꿀 때도 이 목록에서만 나온다.
 *   거동 제약(칸 또는 특별 요청) → unsuitable_for 에 거동 제약이 적힌 코스를 뺀다.
 *   못 먹는 것을 적은 손님 → 이름이 정해진 음식을 식당 칸으로 바꾼다(withoutNamedFood). 재료 자료가 없어 어떤 음식이 괜찮은지
 *   판단하지 않고, 안전을 약속하지 않는다. 코스를 통째로 빼면 코스가 적은 도시의 손님이 모두 긴 지시문 경로로 갔다.
 * @param {Array<object>} blocks @param {{mobility?: string, guestText?: string}} guest
 */
export function coursesForGuest(blocks, { mobility, guestText = '' } = {}) {
  const limited = isLimitedMobility(mobility) || MOBILITY_WORDS.test(guestText);
  const foodCare = saysFoodCare(guestText);
  if (!limited && !foodCare) return blocks;
  const listed = (b) => (Array.isArray(b.unsuitable_for) ? b.unsuitable_for : []).map((x) => String(x).toLowerCase());
  const fit = limited ? blocks.filter((b) => !listed(b).some((x) => UNSUITABLE_FOR_LIMITED.has(x))) : blocks;
  return foodCare ? fit.map(withoutNamedFood) : fit;
}

// 못 먹는 것을 글로 적은 손님에게 그 재료가 주인공인 가게(횟집·땅콩 가게)는 고르지 않는다. 자료의 이름과 종류만 본다 — 안전을 약속하는 것이 아니다.
//   [손님 글에 나오는 말, 가게 이름과 종류에 나오는 말]. 적은 말이 넓으면(해산물, 유제품) 넓게 뺀다.
const SEA_ROWS = /sea ?food|fish|sushi|sashimi|shrimp|prawn|crab|oyster|lobster|clam|\beels?\b|octopus|squid|해물|해산물|해선|수산|횟집|회센터|생선|초밥|스시|사시미|조개|새우|게장|게요리|대게|꽃게|킹크랩|랍스터|낙지|주꾸미|쭈꾸미|오징어|문어|꼼장어|장어|굴국|굴밥|굴요리|굴전|굴구이|(?<![가-힣])굴(?![가-힣])|전복|아귀|복어|복국|추어|매운탕|물회|멸치|고등어|갈치|어묵|바지락|홍합|가리비|코다리|동태|명태|대구탕/i;
const AVOID_ROWS = [
  [/sea ?food|shellfish|crustacean|mollus|shrimp|prawn|\bcrabs?\b|lobster|oyster|clam|mussel|scallop|squid|octopus|\bfish\b|갑각류|조개|새우|해산물|해물|생선|(?<![가-힣])게(?:는|를|와|랑|도)?(?![가-힣])|(?<![가-힣])굴|오징어|문어|甲殻|貝|魚|海鮮|シーフード|エビ|海老|えび|カニ|かに|イカ|タコ|海鲜|虾|蝦|蟹|贝|魚|鱼/i, SEA_ROWS],
  [/\bnuts?\b|peanut|almond|cashew|walnut|땅콩|견과|호두|아몬드|ナッツ|ピーナ|落花生|くるみ|花生|坚果|堅果|核桃/i, /\bnuts?\b|peanut|땅콩|견과|호두|아몬드|잣|Thai|태국|베트남|동남아|SEA\b/i],
  [/\beggs?\b|계란|달걀|卵|玉子|たまご|鸡蛋|雞蛋|蛋类/i, /\beggs?\b|omelet|계란|달걀|에그|오믈렛|오므라이스|토스트|Brunch|브런치|Bakery|베이커리|Dessert|디저트/i],
  [/dairy|\bmilk\b|lactose|cheese|butter|유제품|우유|유당|치즈|乳製品|牛乳|乳糖|チーズ|乳制品|牛奶|奶制品|奶製品/i, /dairy|milk|cheese|pizza|cream|우유|치즈|피자|크림|파스타|이탈리아|Western|양식|Dessert|디저트|Bakery|베이커리|Brunch|브런치/i],
  [/gluten|wheat|c(?:o?e)liac|flour|글루텐|밀가루|(?<![가-힣])밀(?![가-힣])|셀리악|グルテン|小麦|麸质|麩質|小麥|面粉|麵粉/i, /noodle|ramen|udon|pasta|pizza|burger|sandwich|bakery|brunch|dumpling|국수|칼국수|만두|라멘|라면|우동|파스타|피자|햄버거|버거|샌드위치|베이커리|빵|토스트|브런치|돈가스|돈까스|막국수|밀면|수제비|짜장|짬뽕|치킨|Chicken|Noodles|Western|Chinese|중식/i],
  [/\bpork\b|돼지|豚|猪肉|豬肉|halal|할랄|ハラ[ール]|清真|muslim|무슬림|이슬람|ムスリム|穆斯林|kosher|코셔/i, /pork|samgyeop|jokbal|bossam|gopchang|sundae|돼지|삼겹|족발|보쌈|순대|곱창|막창|제육|돈가스|돈까스|국밥|감자탕|부대찌개|흑돼지|수육|오겹|목살|갈매기살|편육|두루치기|머릿고기|\bBBQ\b|고기요리|Gopchang/i],
  [/\bbeef\b|소고기|쇠고기|牛肉/i, /beef|bulgogi|hanwoo|galbi|소고기|쇠고기|한우|불고기|갈비|육회|설렁탕|곰탕|우육|소머리|차돌|Gopchang|곱창|\bBBQ\b|햄버거|버거|스테이크/i],
  [/(?:no|avoid|allerg\w*(?: to)?|can ?not eat|can['’]?t eat|without) (?:\w+ )?chicken|chicken allerg|닭(?:고기)?[^.\n]{0,8}(?:못|안|알레|알러)|鶏肉|鸡肉|雞肉/i, /chicken|닭|치킨|삼계|찜닭/i],
  [/sesame|깨 ?알레|참깨|ごま|ゴマ|芝麻/i, /sesame|참깨|들깨|막국수/i],
  [/buckwheat|\bsoba\b|메밀|そば|蕎麦|荞麦|蕎麥/i, /buckwheat|soba|메밀|막국수|소바|냉면|Naengmyeon/i],
  [/\bsoy|콩 ?알레|대두|大豆|黄豆|黃豆/i, /soy|tofu|두부|콩국수|순두부|청국장/i],
];
// 글로만 적은 식이(할랄·비건·채식)도 고르는 칸과 같은 근거(신뢰 등급)가 있는 가게만 남긴다. 없으면 가게 이름 없이 "자유 선택"이 된다.
const SAID_DIETS = [
  ['halal', /halal|할랄|ハラ[ーール]|清真|muslim|무슬림|ムスリム|穆斯林/i],
  ['vegan', /\bvegans?\b|비건|ヴィーガン|ビーガン|纯素|純素|全素/i],
  ['vegetarian', /vegetarian|(?:do ?n['’]?t|do not|never|no) (?:eat )?(?:any )?meat\b|(?<![가-힣])고기(?:는|를|도)? ?(?:못|안) ?먹|채식|ベジタリアン|素食|吃素/i],
];
/** 손님 글이 못 먹는 것을 말하는가. 재료 이름만 있고 "좋아해요"라고 적은 글로는 가게를 빼지 않는다. */
const saysFoodCare = (text) => DIETARY.test(text) || ALLERGY_WORDS.test(text);
/**
 * 이 손님에게 고를 수 있는 식당. 처음 고를 때, 쉬는 식당을 바꿀 때, 겹치는 식당을 바꿀 때 모두 이 목록에서만 고른다.
 * @param {Array<object>} foodIndex @param {string} guestText 손님이 직접 쓴 글 @param {string[]} [avoidNames] 빼 달라고 한 이름
 */
export function restaurantsForGuest(foodIndex, guestText = '', avoidNames = []) {
  let rows = Array.isArray(foodIndex) ? foodIndex : [];
  const banned = new Set((avoidNames || []).map((n) => String(n || '').trim()).filter(Boolean));
  if (banned.size > 0) rows = rows.filter((r) => ![r?.name, r?.nameEn, r?.name_ko].some((n) => banned.has(String(n || '').trim())));
  if (!saysFoodCare(guestText)) return rows;
  const avoid = AVOID_ROWS.filter(([said]) => said.test(guestText)).map(([, row]) => row);
  const diets = SAID_DIETS.filter(([, said]) => said.test(guestText)).map(([diet]) => diet);
  if (diets.length > 0) rows = rows.filter((r) => { const tags = dietaryTagsOf(r); return diets.every((d) => dietaryEvidenceFor(r, d, tags)); });
  return avoid.length === 0 ? rows : rows.filter((r) => !avoid.some((re) => re.test([r?.name, r?.nameEn, r?.type, r?.category, r?.cuisine, r?.cuisineKo].filter(Boolean).join(' '))));
}

/** 손님이 직접 쓴 글(특별 요청 + 수정 요청). */
export const guestTextOf = (userInput) => [userInput?.special_request, userInput?.revision?.note].filter((t) => typeof t === 'string').join('\n');

/**
 * 출국일 공항 복귀 메타 주입 (2026-07-03 Daily Sentinel B-15 fix).
 *
 * 배경: block_mode 성공 시 handlerCore 가 Gemini 파이프라인을 스킵하는데, 출국일 공항
 * stop 을 보장하는 3중 장치(ABSOLUTE MUST 프롬프트·validatePatternStructure B-15·강화
 * 재시도)가 전부 그 파이프라인 안에만 있다. 큐레이션 블록엔 공항 stop 이 없으므로
 * block_mode 출국일엔 공항 흔적이 구조적으로 0개 → Sentinel B-15 연속 fail + 저장된
 * block_mode plan 의 수정 요청이 전부 422 PATTERN_VIOLATION(ai-planner-modify 재검증).
 *
 * fix: 마지막 day 에 return_to_airport 메타 1개 주입 — 서버 B-15 가드
 * (responseValidator.js)·회귀 어서션(validate-prod-regression.mjs)·buildPrompt GOOD
 * 패턴 2 가 모두 정식 PASS 기준으로 인정하는 필드. 프롬프트·돈 코드 무접촉, UI 소비자 0.
 * 공항 travel stop 합성(시각 재계산·RouteAgent 영향)은 별도 후속.
 *
 * @param {object} itinerary — { days: [...] } (마지막 day 에 in-place 주입)
 * @param {object} userInput — { departure_airport, arrival_airport }
 * @returns {boolean} 주입했으면 true (한국 거주 already_* / 공항 미지정 / days 없음 = false)
 */
export function markReturnToAirport(itinerary, userInput) {
  const dep = String(userInput?.departure_airport || userInput?.arrival_airport || '').trim();
  if (!dep || /^already/i.test(dep)) return false; // already_in_korea 등 = 출국편 없음
  if (!Array.isArray(itinerary?.days) || itinerary.days.length === 0) return false;
  itinerary.days[itinerary.days.length - 1].return_to_airport = true;
  return true;
}

/**
 * 위저드 취미 스타일 키 → 후보 블록 매칭 predicate (결정론적 pin 용).
 * zone_courses 블록에 구조화된 style 필드가 없어(best_for 컨벤션 오염) id/block_type/theme 로 매칭.
 * 향후 개선: 블록에 activity_styles:[] 필드 추가 후 그걸로 대체하면 더 견고 (재시드 필요).
 */
const PINNED_ACTIVITY_STYLES = {
  HangangBike: (b) => /hangang.?bike|따릉이|ttareungi/i.test(`${b && b.id || ''} ${b && b.zone || ''} ${b && b.theme || ''}`),
  Trekking:    (b) => (b && b.block_type) === 'trekking',
  Hallasan:    (b) => (b && b.block_type) === 'trekking' && /halla/i.test(`${b && b.id || ''} ${b && b.theme || ''}`),
  HangangRun:  (b) => (b && b.block_type) === 'running_route' || /hangang.?run/i.test(`${b && b.id || ''} ${b && b.theme || ''}`),
  Running:     (b) => (b && b.block_type) === 'running_route',
};

/**
 * "선택한 취미 = 전용 day 1개 보장" — Gemini 블록 선택 후처리. selections.day_selections in-place 보정.
 *
 * flag OFF / 취미 미선택 / day < 3 / hard dietary / 매칭 블록 부재 → no-op (현행 byte-identical).
 * 안전 day(도착=첫날, 출국=마지막날 제외)의 그 도시 후보에서 취미 블록을 찾아 교체 → expand 의 city 정합
 * 가드(cityValidBlockIds)를 자연 통과 (그 도시 후보 풀에서 골랐으므로). 취미 1종당 최대 1 day.
 *
 * @param {object} selections — { day_selections: [{day, block_id, city?, tweak_notes}] } (in-place mutate)
 * @param {(cityKey: string) => Array<object>} getBlocksForCity — 도시별 후보 블록 (단도시는 city 무시 단일 pool)
 * @param {object} userInput — { styles, dietPrefs }
 * @returns {string[]} pin 된 스타일 목록 (로깅/테스트용)
 */
export function pinActivityDays(selections, getBlocksForCity, userInput) {
  const pinnedStyles = [];
  if (!isPinnedActivityDayEnabled()) return pinnedStyles;
  const ds = selections && selections.day_selections;
  if (!Array.isArray(ds) || ds.length < 3) return pinnedStyles; // 도착=출국 사이 중간 day 없으면 skip (cap)
  const styles = Array.isArray(userInput && userInput.styles) ? userInput.styles : [];
  const wanted = styles.filter((s) => typeof PINNED_ACTIVITY_STYLES[s] === 'function');
  if (wanted.length === 0) return pinnedStyles;
  // 식이 가드: 취미/활동 블록은 dietary_options 빈약 → hard dietary(halal/vegan/veg) 면 식당 매칭 throw 위험 → skip.
  const hardDiet = (Array.isArray(userInput && userInput.dietPrefs) ? userInput.dietPrefs : [])
    .some((d) => /halal|vegan|vegetarian/i.test(String(d || '')));
  if (hardDiet) return pinnedStyles;

  const n = ds.length;
  const candsFor = (sel) => getBlocksForCity(String((sel && sel.city) || '').toLowerCase()) || [];
  const blockOf = (sel) => candsFor(sel).find((b) => b && b.id === sel.block_id) || null;
  const pinnedIdx = new Set();

  for (const style of wanted) {
    const match = PINNED_ACTIVITY_STYLES[style];
    // 이미 그 취미 블록이 plan 에 있으면 skip (중복 방지)
    if (ds.some((sel) => { const b = blockOf(sel); return b && match(b); })) continue;
    // 안전 day (첫날·마지막날 제외, 미pin) 중 그 도시 후보에 매칭 블록 있는 첫 day 교체
    for (let i = 1; i < n - 1; i++) {
      if (pinnedIdx.has(i)) continue;
      const hobby = candsFor(ds[i]).find((b) => b && match(b));
      if (hobby) {
        ds[i] = { ...ds[i], block_id: hobby.id, tweak_notes: `취미 전용 day 확정 배정 (${style})` };
        pinnedIdx.add(i);
        pinnedStyles.push(style);
        break;
      }
    }
  }
  return pinnedStyles;
}

/**
 * PR-E: flag ON 시 block_mode 가 허용하는 block_type 집합 (city_day + 활동 블록).
 * flag OFF 시 city_day 단독 (현재 동작 byte-identical).
 *
 * 활동 블록은 stops 가 충분하므로 (trekking/running 모두 3 stops) 기존 stops.length>=3 가드 통과.
 */
const ACTIVITY_BLOCK_TYPES = ['trekking', 'running_route'];
function isAllowedBlockType(blockType, activityEnabled) {
  if (blockType === 'city_day') return true;
  if (activityEnabled && ACTIVITY_BLOCK_TYPES.includes(blockType)) return true;
  return false;
}

/**
 * PR-E: Gemini block 선택용 압축 카드 1개 생성.
 *
 * flag OFF → 기존 카드 shape byte-identical (block_type / activity 키 없음).
 * flag ON  → block_type + (활동 블록이면) activity 요약(difficulty/distance/unsuitable_for) 추가
 *            → Gemini 가 트레킹/러닝 day 를 적절히 배치 (full-day / 도착·출국일 회피).
 *
 * @param {object} b — raw block
 * @param {boolean} activityEnabled
 * @returns {object} block card
 */
function toBlockCard(b, activityEnabled) {
  const card = {
    id: b.id,
    zone: b.zone,
    theme: b.theme,
    intensity: b.intensity,
    duration_min: b.duration_min,
    best_for: Array.isArray(b.best_for) ? b.best_for.slice(0, 6) : [],
    dietary_options: Array.isArray(b.dietary_options) ? b.dietary_options : [],
    stops_summary: Array.isArray(b.stops)
      ? b.stops.slice(0, 8).map((s) => ({
          order: s.order,
          category: s.category,
          name: s.name || (s.placeholder ? `[placeholder:${s.placeholder}]` : '???'),
        }))
      : [],
  };
  if (activityEnabled) {
    const blockType = b.block_type || 'city_day';
    card.block_type = blockType;
    const am = buildActivityMeta(b);
    if (am) {
      // 활동 블록은 full-day 성격 — Gemini 배치 판단용 핵심 요약만 (난이도/거리/부적합 대상).
      card.activity = {
        type: am.activity_type,
        difficulty: am.difficulty,
        distance_km: am.distance_km,
        elevation_gain_m: am.elevation_gain_m,
        unsuitable_for: am.unsuitable_for,
        requires_advance_booking: am.requires_advance_booking,
      };
    }
  }
  return card;
}

/**
 * Firestore 의 zone_courses 컬렉션에서 city 의 published city_day blocks 가져오기.
 *
 * @param {object} adminDb — Firebase Admin Firestore instance
 * @param {string} city — 'seoul' / 'busan' / ...
 * @param {object} [opts]
 * @param {string[]} [opts.dietaryRequired] — 사용자 dietPrefs. 매칭되는 block 만 반환.
 * @param {string} [opts.mobility] — 거동 제약 칸
 * @param {string} [opts.guestText] — 손님이 쓴 글(coursesForGuest)
 * @returns {Promise<Array<object>>}  blocks[] (raw Firestore doc data)
 */
export async function fetchAvailableBlocks(adminDb, city, opts = {}) {
  if (!adminDb || !city) return [];
  const cityLc = String(city).trim().toLowerCase();
  if (!cityLc) return [];

  try {
    const snap = await adminDb
      .collection('zone_courses')
      .where('city', '==', cityLc)
      .where('status', '==', 'published')
      .get();
    if (snap.empty) return [];

    // PR-E (2026-06-01): 활동 블록(trekking/running_route) flag — OFF 시 city_day 단독 (byte-identical).
    const activityEnabled = isActivityBlocksEnabled();

    let blocks = [];
    snap.forEach((doc) => {
      const data = doc.data();
      if (!data || typeof data !== 'object') return;
      // block_type 누락 시 default 'city_day' (backward compat — PR-A 의 schema 확장 전 block).
      const blockType = data.block_type || 'city_day';
      // PR-E: flag OFF → city_day 만 (현재 동작). flag ON → trekking / running_route 추가 허용.
      if (!isAllowedBlockType(blockType, activityEnabled)) return;
      if (!Array.isArray(data.stops) || data.stops.length < 3) return; // 너무 적은 stops 는 invalid block
      blocks.push({ ...data, id: doc.id });
    });

    // dietPrefs 필터링 — SAFETY-CRITICAL (CLAUDE.md J).
    // halal / vegan / vegetarian 사용자는 block.dietary_options 에 그 옵션이 포함된 block 만 선택.
    const dietary = Array.isArray(opts.dietaryRequired) ? opts.dietaryRequired : [];
    const critical = dietary.filter((d) => /halal|vegan|vegetarian/i.test(String(d || '')));
    if (critical.length > 0) {
      blocks = blocks.filter((b) => {
        const opts2 = Array.isArray(b.dietary_options) ? b.dietary_options : [];
        return critical.every((d) => opts2.some((o) => String(o).toLowerCase() === String(d).toLowerCase()));
      });
    }

    return coursesForGuest(blocks, opts);
  } catch (err) {
    // Firestore 인덱스 누락 또는 권한 오류 — graceful fallback (legacy path).
    console.warn('[blockMode] fetchAvailableBlocks failed:', err && err.message ? err.message : err);
    return [];
  }
}

/**
 * block-mode 사용 가능 여부.
 *
 * @param {string} city
 * @param {number} durationDays
 * @param {string[]} dietPrefs
 * @param {Array<object>} availableBlocks — fetchAvailableBlocks 결과 (이미 dietary 필터 적용)
 * @returns {{eligible: boolean, reason: string}}
 */
export function shouldUseBlockMode(city, durationDays, dietPrefs, availableBlocks) {
  const env = getBlockModeEnv();
  if (env === 'disabled') return { eligible: false, reason: 'env_disabled' };

  const cityLc = String(city || '').trim().toLowerCase();
  if (!cityLc) return { eligible: false, reason: 'no_city' };
  const days = Number(durationDays) || 0;
  if (!Number.isFinite(days) || days < 1 || days > 14) {
    return { eligible: false, reason: 'invalid_duration' };
  }

  const blocks = Array.isArray(availableBlocks) ? availableBlocks : [];
  if (blocks.length < 3) {
    return { eligible: false, reason: `insufficient_blocks:${blocks.length}` };
  }

  // env=enabled 일 때는 강제. auto 면 조건 만족 시.
  if (env === 'enabled') return { eligible: true, reason: 'env_enabled' };
  return { eligible: true, reason: 'auto_eligible' };
}

/**
 * Gemini 빠른 모델 (2.5 flash) 로 block ID 선택 + tweak 받기.
 * 일반 legacy / 3-pass 보다 가볍게: block ID 배열 + per-day 변경 사유만 응답하면 OK.
 *
 * @param {Array<object>} blocks — available blocks
 * @param {object} userInput — { durationDays, styles, special_request, dietPrefs, language, ... }
 * @param {object} geminiClient — { apiKey, model? }
 * @returns {Promise<{ day_selections: Array<{day:number, block_id:string, tweak_notes?:string}>, language: string }>}
 */
/**
 * planner-intent-v1 (2026-08-24): the Wizard answers block-mode used to drop.
 *
 * These reached the legacy/Gemini path through userMessageBuilder but never
 * block-mode, so the same traveller got a materially different plan depending
 * on which pipeline their request happened to take. Everything is optional —
 * an unanswered field is OMITTED rather than sent as a fabricated default,
 * because a JSON key that says `"reservation_status": "nothing"` is a claim
 * about the traveller's bookings, not a neutral placeholder.
 *
 * @param {object} userInput
 * @returns {object} JSON-safe context block
 */
export function buildTravelerContextForBlocks(userInput) {
  const u = userInput || {};
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const arr = (v) => (Array.isArray(v) && v.length > 0 ? v : undefined);
  const rec = (v) => (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 ? v : undefined);
  const rev = u.revision && typeof u.revision === 'object' ? u.revision : null;
  const mealBudget = str(u.meal_budget);
  // planner-intent-v1: companions + foodStyles were reaching the legacy/Gemini prompt
  // (userMessageBuilder) but never block-mode's selector — a "family with kids" or
  // "loves spicy street food" traveller got the same block picks as anyone else.
  const foodStyles = u.plannerIntent && Array.isArray(u.plannerIntent.foodStyles) ? u.plannerIntent.foodStyles : [];
  return {
    reservation_status: str(u.reservation_status),
    arrival_city: str(u.arrival_city),
    departure_city: str(u.departure_city),
    hotel_address: str(u.hotel_address),
    hotels_by_city: rec(u.hotelByCity),
    recommended_zone: str(u.recommended_zone),
    recommended_zones: rec(u.recommended_zones),
    tour_pace: str(u.tour_pace),
    zone_intensity: str(u.pace),
    companions: str(u.companions),
    food_styles: arr(foodStyles),
    spice_level: str(u.spice_level),
    bucket_dishes: arr(u.bucket_dishes),
    // 'Any' carries no preference — sending it would read as a deliberate choice.
    meal_budget: mealBudget && mealBudget !== 'Any' ? mealBudget : undefined,
    luggage: u.luggage && typeof u.luggage === 'object' ? u.luggage : undefined,
    want_accommodation: u.want_accommodation ? true : undefined,
    accommodation_budget: u.want_accommodation ? str(u.accommodation_budget) : undefined,
    revision_reasons: rev ? arr(rev.reasonCodes) : undefined,
    revision_note: rev ? str(rev.note) : undefined,
    recent_block_ids: Array.isArray(u.recentBlockIds)
      ? u.recentBlockIds.filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)).slice(0, 42)
      : undefined,
    // 🔴 Advisory only. The deterministic removal happens in avoidStops.js after
    // the last mutation — a model instruction is not an enforcement mechanism.
    avoid_stop_names: rev ? arr(rev.avoidStopNames) : undefined,
  };
}

export async function selectBlocksWithGemini(blocks, userInput, geminiClient) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new Error('selectBlocksWithGemini: no blocks available');
  }
  if (!userInput || typeof userInput !== 'object') {
    throw new Error('selectBlocksWithGemini: userInput required');
  }
  if (!geminiClient || !geminiClient.apiKey) {
    throw new Error('selectBlocksWithGemini: geminiClient.apiKey required');
  }

  const durationDays = Math.max(1, Math.min(14, Number(userInput.durationDays) || 1));
  const styles = Array.isArray(userInput.styles) ? userInput.styles : [];
  const language = String(userInput.language || 'en');
  const specialRequest = String(userInput.special_request || '').slice(0, 800);
  const dietPrefs = Array.isArray(userInput.dietPrefs) ? userInput.dietPrefs : [];

  // 압축된 block 카드만 prompt 에 넣음 — Gemini 가 ID 만 선택하면 되므로 stops/transit 풀 detail X.
  // PR-E: flag OFF → 카드 shape byte-identical. flag ON → block_type + activity 요약 추가.
  const activityEnabled = isActivityBlocksEnabled();
  // 2026-12-25: 없어진 곳뿐인 코스는 보여 주지 않고, 날마다 날짜·요일·못 쓰는 코스를 함께 알려 준다(답은 expand 가 다시 확인).
  const blockCards = openCoursesFor(blocks, null).map((b) => toBlockCard(b, activityEnabled));
  const hours = tripHours(userInput, () => userInput.area || blocks[0]?.city, durationDays);
  const isOpenOn = (block, day) => isCourseOpen(block, tripDate(userInput.startDate, day), hours(day));
  const calendar = Array.from({ length: durationDays }, (_, i) => dayCalendar(userInput.startDate, i + 1, blocks, hours(i + 1))).filter(Boolean);

  const systemPrompt = buildBlockSelectionSystemPrompt(language, { activityEnabled });
  const userMessage = JSON.stringify({
    duration_days: durationDays,
    styles,
    special_request: specialRequest || undefined,
    diet_preferences: dietPrefs.length > 0 ? dietPrefs : undefined,
    // planner-intent-v1 (2026-08-24): the rest of what the traveller actually answered.
    ...buildTravelerContextForBlocks(userInput),
    ...(calendar.length > 0 ? { calendar } : {}),
    available_blocks: blockCards,
  });

  // 2026-05-21 P135: 2.5 Flash → resolveGeminiModel('block') default 3.5 Flash.
  // ENV GEMINI_BLOCK_MODEL 또는 GEMINI_MODEL_OVERRIDE 로 override.
  // JSON-only response — block ID 선택만 책임 (Gemini 부하 1/10).
  // LLM 공급자 전환 (2026-10-13): 공용 어댑터. geminiClient.model 은 gemini 공급자에서만 의미.
  const model = createLlmModel({
    ...(geminiClient.model ? { model: geminiClient.model } : {}),
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 4000,
      responseMimeType: 'application/json',
    },
  }, { role: 'block', stage: 'block', apiKey: geminiClient.apiKey });

  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    systemInstruction: { role: 'system', parts: [{ text: systemPrompt }] },
  });

  // P278 (2026-05-29): cache instrumentation (P266 chain 의 block_mode 측정 누락 fix).
  // Gemini usageMetadata 추출 — implicit cache hit 측정. legacy 만 측정되던 sleeper bug 해소.
  // 측정 100 plan 중 block_mode 46건 _cache_metadata 0% = handlerCore:400 의 itinerary._cache_metadata
  // 가 null (block_mode 가 attach 안 함) → P266 chain layer 2-5 silent skip.
  const cacheMetadata = attachModelId((() => {
    const um = result?.response?.usageMetadata;
    if (!um) return { cached: 0, total: 0, output: 0 };
    return {
      cached: Number(um.cachedContentTokenCount) || 0,
      total: Number(um.promptTokenCount) || 0,
      output: Number(um.candidatesTokenCount) || 0,
    };
  })(), model.modelId);

  const raw = (result && result.response && typeof result.response.text === 'function')
    ? result.response.text().trim()
    : '';
  if (!raw) {
    throw new Error('selectBlocksWithGemini: empty Gemini response');
  }

  let parsed;
  try {
    parsed = repairAndParseJSON(raw);
  } catch (err) {
    throw new Error(`selectBlocksWithGemini: parse failed — ${err && err.message ? err.message : err}`);
  }

  const daySelections = Array.isArray(parsed?.day_selections) ? parsed.day_selections : [];
  if (daySelections.length !== durationDays) {
    // Gemini 가 day 수 무시한 경우 — clamp + 부족 시 첫 block 반복 (fail-safe).
    const safe = [];
    for (let i = 1; i <= durationDays; i++) {
      const existing = daySelections.find((d) => Number(d?.day) === i);
      if (existing && existing.block_id && blocks.some((b) => b.id === String(existing.block_id).trim())) {
        safe.push({
          day: i,
          block_id: String(existing.block_id).trim(),
          tweak_notes: typeof existing.tweak_notes === 'string' ? existing.tweak_notes.slice(0, 400) : '',
        });
      } else {
        // round-robin available blocks (배치 다양성).
        const fallback = blocks[(i - 1) % blocks.length];
        safe.push({ day: i, block_id: fallback.id, tweak_notes: 'auto-fallback (Gemini omitted day)' });
      }
    }
    return { day_selections: repairRepeatedBlockSelections(safe, safe.map(() => blocks), isOpenOn), language, cacheMetadata };
  }

  // Validate block IDs.
  const validIds = new Set(blocks.map((b) => b.id));
  const cleaned = daySelections.map((d, idx) => {
    const day = Number(d?.day) || (idx + 1);
    let blockId = String(d?.block_id || '').trim();
    if (!validIds.has(blockId)) {
      blockId = blocks[(idx) % blocks.length].id; // fallback to round-robin
    }
    return {
      day,
      block_id: blockId,
      tweak_notes: typeof d?.tweak_notes === 'string' ? d.tweak_notes.slice(0, 400) : '',
    };
  });
  return { day_selections: repairRepeatedBlockSelections(cleaned, cleaned.map(() => blocks), isOpenOn), language, cacheMetadata };
}

/** 블록 원본 stops 전체의 장소 키(카드 stops_summary 아님) — 종단 중복 게이트와 같은 정규화. */
function blockPlaceKeys(block) {
  const keys = new Set();
  for (const stop of (block && block.stops) || []) {
    const key = stopDuplicateKey(stop);
    if (key) keys.add(key);
  }
  return keys;
}

/** 앞 날짜에 이미 간 볼 곳은 뺀다 — 겹치지 않는 코스가 없던 날에도 일정이 나오게. 볼 곳이 하나도 안 남으면 그대로 둔다(종단 중복 게이트 몫). */
function withoutRepeatedSights(block, earlierDays) {
  const seen = new Set(earlierDays.flatMap((day) => day.stops).map(stopDuplicateKey).filter(Boolean));
  const stops = (block.stops || []).filter((s) => !isSight(s) || !seen.has(stopDuplicateKey(s)));
  return stops.length === (block.stops || []).length || !stops.some(isSight) ? block : { ...block, stops };
}

/**
 * Replace repeated normal-day blocks only when that day has an unused normal block.
 * "반복" = 같은 block_id, 또는 앞 날짜들이 실제로 남긴 블록과 장소가 하나라도 겹침(2026-10-23 — 서로 다른
 * 서울 DMZ 블록 둘이 "임진각 평화누리공원" 을 공유해 종단 게이트가 ×2 로 막았다). 겹침 없는 후보가 없으면
 * 원본을 둔다 — 펼칠 때 겹치는 볼 곳을 빼고(withoutRepeatedSights), 그래도 중복이 남으면 기존 종단 게이트가 막는다.
 */
function repairRepeatedBlockSelections(daySelections, blocksByDay, isOpenOn = () => true) {
  const reserved = new Set();
  daySelections.forEach((selection, index) => {
    const selected = (blocksByDay[index] || []).find((block) => block.id === selection.block_id);
    if (selected) reserved.add(selected.id);
  });

  const used = new Set();
  const usedKeys = new Set();
  const overlapsUsed = (block) => [...blockPlaceKeys(block)].some((key) => usedKeys.has(key));
  const keep = (block) => {
    if (!block) return;
    used.add(block.id);
    for (const key of blockPlaceKeys(block)) usedKeys.add(key);
  };
  return daySelections.map((selection, index) => {
    const candidates = blocksByDay[index] || [];
    const selected = candidates.find((block) => block.id === selection.block_id);
    const duplicate = used.has(selection.block_id) || (Boolean(selected) && overlapsUsed(selected));
    const selectedType = String(selected?.block_type || '').toLowerCase();
    if (!duplicate || (selected && selectedType && selectedType !== 'city_day')) {
      keep(selected);
      return selection;
    }

    const unused = candidates.filter((block) => {
      const type = String(block.block_type || '').toLowerCase();
      return (!type || type === 'city_day') && !reserved.has(block.id) && !used.has(block.id) && !overlapsUsed(block);
    });
    // 2026-12-26: 그날 여는 코스를 먼저 — 없으면 아무 안 쓴 코스(펼칠 때 쉬는 곳을 다시 본다).
    const replacement = unused.find((block) => isOpenOn(block, Number(selection.day) || index + 1)) || unused[0];
    if (!replacement) {
      keep(selected);
      return selection;
    }

    reserved.add(replacement.id);
    keep(replacement);
    return { ...selection, block_id: replacement.id, tweak_notes: '' };
  });
}

/**
 * block-mode 전용 system prompt — Gemini 가 block ID 선택만 책임짐.
 *
 * PR-E: opts.activityEnabled=true (FEATURE_ACTIVITY_BLOCKS ON) 시 트레킹/러닝 day 배치 규칙 추가.
 *   flag OFF (default) → 반환 문자열 byte-identical (회귀 0). ON 시에만 ## ACTIVITY BLOCKS 섹션 append.
 */
export function buildBlockSelectionSystemPrompt(language = 'en', opts = {}) {
  const activityEnabled = !!opts.activityEnabled;
  const activityRules = activityEnabled
    ? `

## ACTIVITY BLOCKS (trekking / running_route)
Some available_blocks carry block_type "trekking" or "running_route" with an "activity" summary (difficulty, distance_km, elevation_gain_m, unsuitable_for). Treat these as physically demanding FULL-DAY blocks:
- A trekking block occupies the ENTIRE day — do NOT combine it with a city_day block on the same day. Pick at most ONE activity block per day.
- NEVER place a trekking block on the arrival day (day 1 if the user just landed) or the departure day (last day) — fatigue + flight risk. Prefer a middle day.
- Only select an activity block when the user's styles indicate it (e.g. "Trekking", "Hallasan", "Running", "HangangRun") or special_request asks for it. Otherwise prefer city_day blocks.
- The block's difficulty / elevation / hazards / unsuitable_for are preserved downstream and shown to the user — do NOT hide or downplay them in tweak_notes.`
    : '';
  return `You are CocoTrip's block selector — pick the best pre-curated day-blocks for the user.

## OUTPUT FORMAT — STRICT JSON ONLY
No markdown. No code blocks. No explanation. Pure JSON only.

{
  "day_selections": [
    {
      "day": 1,
      "block_id": "<one of available_blocks[].id>",
      "tweak_notes": "Optional 1-sentence note in ${language} (max 200 chars) about why this block fits the user. Empty if no rationale needed."
    }
  ]
}

## RULES
1. day_selections MUST contain EXACTLY duration_days entries (one per day). day = 1, 2, ..., duration_days.
2. block_id MUST be one of available_blocks[].id (string match). NEVER invent new IDs.
3. Prefer variety — do NOT repeat the same block_id across multiple days unless duration_days exceeds unique blocks count.
4. Match user's styles (e.g. "Food", "Kpop") to block.best_for and block.theme.
5. Honor diet_preferences strictly — every selected block's dietary_options MUST cover all user dietary needs (halal/vegan/vegetarian). The system already filtered the available_blocks to dietary-compatible ones; you only need to focus on preference variety.
6. tweak_notes is optional and short. NEVER use it to invent new stops — actual stop substitutions happen later.
7. Day 1 should be an easy / standard intensity block (arrival fatigue). Day N can be packed if styles indicate. Otherwise alternate intensity.${activityRules}
8. If companions is present, weigh block intensity/theme accordingly (e.g. "family" → avoid the most physically demanding blocks on non-activity days; "couple"/"friends" → packed/nightlife-leaning blocks are fine). If food_styles is present, prefer blocks whose best_for/theme match those cuisines when otherwise tied.
9. If recent_block_ids is present, treat it as a soft tie-breaker only: prioritize personal constraints, dietary needs, bookings, and schedule fit; avoid those blocks only when an equally suitable alternative exists.
10. If calendar is present, it gives each day's date and weekday. NEVER pick a block listed in that day's not_allowed_block_ids — a place in it is closed on that date. Put blocks with closing days on the days they are open.

## OUTPUT LANGUAGE
- tweak_notes text MUST be in language=${language}.
- block_id values are language-neutral identifiers — copy them verbatim.`;
}

// ─────────────────────────────────────────────────────────────────────
// Expand block selections to itinerary.days[].stops[].
// ─────────────────────────────────────────────────────────────────────

const DEFAULT_DAY_START_HHMM = '09:00';
const DEFAULT_TOUR_END_HHMM = '21:00';

/**
 * 날마다 움직이는 시각 (day) => { from, until }(분). expand 의 dayStart·투어 종료·출국 마감과 같은 식.
 *   첫날 from = 도착 준비와 투어 시작 중 늦은 쪽(휴식일이면 Infinity = 관광 0), 마지막 날 until = 출국 활동 마감까지.
 */
function tripHours(userInput, cityOf, totalDays) {
  const hhmm = (v, fallback) => (/^\d{1,2}:\d{2}$/.test(String(v || '')) ? String(v) : fallback);
  const start = hhmmToMin(hhmm(userInput?.tour_start_time || userInput?.tourStartTime, DEFAULT_DAY_START_HHMM));
  const end = hhmmToMin(hhmm(userInput?.tour_end_time || userInput?.tourEndTime, DEFAULT_TOUR_END_HHMM));
  const arrival = hhmm(userInput?.arrival_time || userInput?.arrivalTime, '');
  const departure = hhmm(userInput?.departure_time || userInput?.departureTime, '');
  const arrivalAirport = String(userInput?.arrival_airport || '').trim();
  return (day) => {
    const hours = { from: start, until: end };
    if (day === 1 && arrival) {
      const at = Math.max(start, arrivalReadyMinutes(arrival, arrivalAirport, cityOf(day)) ?? start);
      hours.from = userInput?.arrival_rest_day === true || at >= end ? Infinity : at;
    }
    if (day === totalDays && departure) {
      hours.until = Math.min(end, departureActivityDeadlineMin(hhmmToMin(departure), String(userInput?.departure_airport || arrivalAirport).trim(), cityOf(day)));
    }
    return hours;
  };
}

const EDGE_DAY_MIN = 180; // 도착일·출국일이라도 이만큼 움직일 수 있으면 볼 곳이 있어야 한다

/**
 * 쉬는 곳을 빼고 남은 하루를 쓸 수 있는가. 아니면 미리 만든 코스를 포기하고 긴 지시문 경로로 넘긴다(2026-12-26).
 *   가운데 날은 여는 볼 곳이 하나는 있어야 한다. 도착일·출국일은 시간이 모자라 밥만 있는 날이 정상이지만,
 *   시간이 있는데 코스의 볼 곳이 모두 쉬어서 비었거나 아무것도 안 남았으면 마찬가지로 넘긴다.
 */
function assertDayUsable(stops, dayNum, block, date, { from, until }, isEdgeDay) {
  const isOpen = (s) => isSight(s) && !closedReason(s.name, date);
  if (!block.stops.some(isSight) || stops.some(isOpen)) return;
  const allClosed = !block.stops.some(isOpen);
  if (isEdgeDay && stops.length > 0 && !(allClosed && until - from >= EDGE_DAY_MIN)) return;
  const err = new Error(`Block-mode day ${dayNum} (${block.id}) has no sight open on that date. Falling back to legacy planner is recommended.`);
  err.code = 'BLOCK_MODE_NO_OPEN_SIGHT';
  err.statusCode = 422;
  throw err;
}

/**
 * 저장 직전 검사가 어차피 거부할 일정이면 여기서 긴 지시문 경로로 넘긴다 — 그대로 두면 손님은 일정 대신 거부를 받는다.
 *   1) 코스를 바꾸고 겹치는 곳을 빼도 같은 볼 곳이 두 번 남은 일정(코스가 서너 개뿐인 도시).
 *   2) 식이 손님의 출국일에 끼니가 빈 일정. 길찾기는 끼니를 앞당기지 않으므로 뒤에서도 비어 있다. 다른 날은 길찾기가 옮길 수 있어 보지 않는다.
 */
function assertSavable(itinerary, userInput) {
  const fail = (code, why) => {
    const err = new Error(`Block-mode plan would be refused at save (${why}). Falling back to legacy planner is recommended.`);
    err.code = code;
    err.statusCode = 422;
    throw err;
  };
  const sights = itinerary.days.flatMap((d) => d.stops.filter(isSight)).map(stopDuplicateKey).filter(Boolean);
  if (new Set(sights).size < sights.length) fail('BLOCK_MODE_REPEATED_SIGHT', 'repeated sight');
  const last = itinerary.days.length;
  if (last > 1 && hasSafetyDiet(userInput?.dietPrefs)) {
    const missing = checkRequiredMeals(itinerary, tripTimesFrom(userInput)).filter((m) => m.startsWith(`Day ${last} `));
    if (missing.length > 0) fail('BLOCK_MODE_DIETARY_UNSATISFIED', missing[0]);
  }
  return itinerary;
}

/** 고른 코스를 그날 여는 코스로 바꾼 selections. AI 답·취미 배정 뒤, 펼치기 바로 앞에서 부른다(단·다도시 공용). */
function openSelections(daySelections, blocksFor, userInput, cityOf) {
  const hours = tripHours(userInput, cityOf, daySelections.length);
  const hoursByDay = Object.fromEntries(daySelections.map((sel, i) => Number(sel.day) || i + 1).map((day) => [day, hours(day)]));
  return enforceOpenCourses(daySelections, daySelections.map(blocksFor), {
    startDate: userInput?.startDate, hoursByDay,
    skipDays: new Set(hoursByDay[1]?.from === Infinity ? [1] : []), placeKeys: blockPlaceKeys,
  });
}

// 공항 이동 거리 보정(SAME_METRO_KM / INTERCITY_* / estimateAirportTransitMinFrom)은
// constants.js 로 옮겼다(2026-08-04). 출국일 컷만 쓰던 것을 도착일 5개 표면도 쓰게 되어
// 두 벌이 되면 또 갈린다 — 단일 원천은 leaf 에 둔다.

/**
 * "HH:mm" + minutes → "HH:mm" (24h wrap-around).
 */
function addMinutesToHHMM(hhmm, minutes) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const mn = parseInt(m[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(mn) || h < 0 || h > 23 || mn < 0 || mn > 59) return null;
  const minTotal = h * 60 + mn + Math.floor(Number(minutes) || 0);
  const wrapped = ((minTotal % (24 * 60)) + 24 * 60) % (24 * 60);
  const oh = Math.floor(wrapped / 60);
  const om = wrapped % 60;
  return `${String(oh).padStart(2, '0')}:${String(om).padStart(2, '0')}`;
}

/**
 * 출국일 처리 — 손님이 비행기를 놓치지 않게 한다.
 *
 * 🔴 2026-08-03 운영 실측: departure_time 이 있는 출국일 **7/7 이 항공기 출발 시각
 *   이후에 끝났고, 7/7 에 공항 stop 이 없었다.** 실제 예시(비행기 10:00 ICN, 손님은 부산):
 *     [lodging 09:00] [자갈치시장 09:00~10:30] [술고당 10:41~11:41] [lodging 12:41]
 *   비행기가 뜬 뒤에도 밥을 먹고 호텔로 "복귀" 한다.
 *
 * 왜 기존 컷이 안 먹었나 — 두 가지가 겹쳤다:
 *   1. tail-pop + `stops.length > 2` 하한. block_mode 는 이 단계에서 숙소 bookend 가
 *      아직 없어 활동이 2개뿐인 날이 흔하다 → 루프가 **한 번도 안 돈다**.
 *      (바로 위 tour_end cap 은 같은 이유로 이미 tail-pop → filter 로 고쳐졌다.
 *       prod 9f9f37a1: trailing lodging 에 보호돼 20:15 stop 이 안 잘린 건.)
 *   2. `start_time > cap` 비교. 시작이 cap 이전이어도 **끝나는 시각**이 넘으면 못 간다.
 *
 * 그리고 공항까지 가는 시간이 빠져 있었다. 그래서:
 *   공항 도착 마감 = 출발 − AIRPORT_ARRIVE_BEFORE_MIN
 *   활동 종료 마감 = 공항 도착 마감 − 공항 이동 추정
 *
 * 활동 개수 하한을 두지 않는다 — 이른 비행기면 관광할 시간이 **실제로 없다**.
 * 그 대신 공항 stop 을 넣어 그날이 비지 않게 한다(legacy/Gemini 경로가 내는 것과 같은 모양:
 * category 'travel' + 한글 공항명 + 실주소·좌표).
 *
 * @param {Array<object>} stops  해당 day 의 stops (제자리 수정)
 * @param {string} departureTime "HH:mm"
 * @param {string} departureAirport 공항 코드 (ICN_T1 등)
 * @param {string} language ko|en|ja|zh
 * @param {string} [cityKey] 그날 손님이 있는 도시(day.city). 공항과 다른 권역이면
 *   이동 추정을 도시간 이동으로 올린다 — 없으면 공항 권역 기준(기존 동작).
 * @returns {{ trimmed: number, airportStopAdded: boolean, airportStopRetimed?: boolean,
 *             lodgingPulledBack?: boolean }}
 *
 * 🔴 2026-08-04: 이 함수는 blockMode expand 안에서만 호출돼 **legacy(Gemini) 경로는
 *   무방비**였다. 두 경로가 합류하는 postResponsePipeline.applyBackfillsAndTmoney 에서
 *   마지막 day 에 한 번 더 부른다. 두 번 불러도 안전하다 — 초과 활동이 없으면 filter 가
 *   no-op 이고, 공항 stop 이 이미 마감 안이면 시각도 안 건드린다.
 */
/**
 * 2026-10-26 (첫날 도착 PR2): 첫날(휴식일 아님) 투어 종료 cap 이 지우려는 음식 stop 구제 — 블록 offset 이 늦은 준비 시각에
 *   더해져 종료 뒤로 밀린 저녁을 미리 지우면 RouteAgent 가 식사 창 안으로 배치할 후보가 없다. 역할 시각(자정 넘김이면 +1440)
 *   기준 역할(17:00 전 점심, 아니면 저녁) 창이 [dayStart, tourEnd) 와 1분이라도 겹치면 남긴다 — **역할별 첫 1곳**만
 *   (이미 남은 같은 역할 식사가 있으면 구제하지 않는다). 11:00 전 역할(조식)·다른 날은 종전 cap 그대로. 부작용 = keptRoles 갱신 + 구제한 stop 에 _blockMealRole.
 * @returns {boolean} 남기면 true
 */
export function rescueFirstDayMeal(stop, m, pastMidnight, dayStartMin, capMin, keptRoles) {
  if (stop.category !== 'food' || stop._blockMealRole === 'cafe' || m < 0 || dayStartMin < 0) return false;
  const roleMin = pastMidnight ? m + 24 * 60 : m;
  if (roleMin < MEAL_ROLE_WINDOWS.lunch[0]) return false;
  const role = roleMin < MEAL_ROLE_WINDOWS.dinner[0] ? 'lunch' : 'dinner';
  const [from, to] = MEAL_ROLE_WINDOWS[role];
  // r3-8: 겹침 = 창 [from,to) ∩ [dayStart, cap) 에 시작 가능한 분이 하나라도 있음(예전 식은 dayStart ≥ cap 을 놓쳤다).
  const lo = Math.max(dayStartMin, from);
  const hi = Math.min(capMin - 1, to - 1);
  if (keptRoles.has(role) || lo > hi) return false;
  keptRoles.add(role);
  // PR2 r2: 구제한 역할을 stop 에 붙여 RouteAgent 배치까지 전달 — 자정 넘김(01:30) 저녁을 조식 시각으로 읽어 창을 안 쓰던 문제.
  //   routeEnrichment 가 지운다(저장 안 함). PR3 _blockMealRole 의 최소 선행분(구제 식당에 한해).
  stop._blockMealRole = role;
  // PR2 r3-8: 잠정 배치 — 창·하루 범위 안 가장 늦은 자리(원래 시각에 가장 가까운 곳)로 미리 옮긴다. RouteAgent 가 실패해
  //   병합이 건너뛰어져도 01:30 같은 시각이 저장되지 않게. 정상 경로는 RouteAgent 가 창 안에서 다시 배치한다.
  stop.start_time = `${String(Math.floor(hi / 60)).padStart(2, '0')}:${String(hi % 60).padStart(2, '0')}`;
  if (stop.end_time) delete stop.end_time; // 옛 종료 시각은 버린다(planPersister 가 체류로 다시 채움)
  return true;
}

/**
 * PR2 r4: RouteAgent 가 배치하지 못한(일반 실패·타임아웃·병합 건너뜀 — 구제 표식이 남은) 구제 식당의 최소 결정론 정리.
 *   잠정 배치(창 끝) 시각이 앞 활동(관광·식사; 숙소·공항·이동 표식은 제외)의 시작 + 체류(누락·비숫자 60, RouteAgent 와 같은 규칙)
 *   + 버퍼와 겹치면 겹친 앞 관광을 뺀다. 앞이 식사라 뺄 수 없으면 구제 식당을 뺀다(구제 전 기준과 같은 결과) + 그날 필수 끼니 검사 표식.
 *   실제 이동 시간은 이 경로에 없다(경로 계산 실패) — r5: 이동 기본값(DEFAULT_LEG_MIN 25분) + 버퍼로 추정. 표식은 지운다(저장 안 함). 제자리 수정.
 */
const NOT_ACTIVITY = new Set(['lodging', 'airport', 'airport_transfer', 'travel']);
const stayMinOf = (p) => {
  const raw = p?.stay_min;
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 60;
};
export function settleUnroutedRescuedMeals(itinerary) {
  for (const d of (itinerary?.days || [])) {
    const stops = Array.isArray(d.stops) ? d.stops : [];
    for (let i = 0; i < stops.length; i++) {
      const meal = stops[i];
      if (!meal || !meal._blockMealRole || meal._blockMealRole === 'cafe') continue;
      delete meal._blockMealRole;
      const mealStart = hhmmToMin(meal.start_time);
      if (mealStart < 0) continue;
      for (let j = i - 1; j >= 0; j--) {
        const prev = stops[j];
        const cat = String(prev?.category || '').toLowerCase();
        if (NOT_ACTIVITY.has(cat)) continue;
        const start = hhmmToMin(prev.start_time);
        // r5: 이동 추정(기본 25분, RouteAgent.legTransitMin 과 같은 상수) + 버퍼까지 — 도착이 식당 시작을 넘으면 겹침.
        if (start < 0 || start + stayMinOf(prev) + DEFAULT_LEG_MIN + SCHEDULE_BUFFER_MIN <= mealStart) break; // 겹침 없음
        if (cat === 'food' && prev._blockMealRole !== 'cafe') { stops.splice(i, 1); d._routeMealRemoved = true; i -= 1; break; }
        stops.splice(j, 1); i -= 1; // 겹친 앞 관광(카페 포함) 제거 후 그 앞을 계속 본다
      }
    }
    for (const s of stops) if (s) delete s._blockMealRole;
  }
}

/** 종전 cap 에서 살아남은 음식 stop 의 역할 — 구제는 비어 있는 역할만. 카페는 끼니가 아니다. */
function keptMealRoles(stops, isKept) {
  const roles = new Set();
  for (const s of stops) {
    if (s.category !== 'food' || s._blockMealRole === 'cafe' || !isKept(s)) continue;
    const m = hhmmToMin(s.start_time);
    if (m >= MEAL_ROLE_WINDOWS.lunch[0]) roles.add(m < MEAL_ROLE_WINDOWS.dinner[0] ? 'lunch' : 'dinner');
  }
  return roles;
}

export function applyDepartureDayFlightCap(stops, departureTime, departureAirport, language, cityKey) {
  const result = { trimmed: 0, airportStopAdded: false };
  if (!Array.isArray(stops)) return result;
  if (!/^\d{1,2}:\d{2}$/.test(String(departureTime || ''))) return result;

  const depMin = hhmmToMin(departureTime);
  if (depMin < 0) return result;
  const airportArriveMin = depMin - AIRPORT_ARRIVE_BEFORE_MIN;
  const transitMin = estimateAirportTransitMinFrom(cityKey, departureAirport);
  // 출국 활동 마감 = 출국 − 공항 도착 여유 − 공항 이동 — 1일 끼니 창(constants.singleDayMealWindows)과 같은 함수.
  const activityDeadlineMin = departureActivityDeadlineMin(depMin, departureAirport, cityKey);

  const isProtected = (s) => s.category === 'lodging' || s.category === 'airport' || s.category === 'travel';
  const endMinOf = (s) => {
    const start = hhmmToMin(s.start_time);
    if (start < 0) return -1;
    return start + (Number(s.stay_min) || 0);
  };

  // tail-pop 이 아니라 filter — 뒤에 보호 stop 이 있어도 그 앞의 초과 활동을 잘라야 한다.
  const before = stops.length;
  const kept = stops.filter((s) => {
    if (isProtected(s)) return true;
    const end = endMinOf(s);
    if (end < 0) return true;           // 시각을 모르면 건드리지 않는다
    return end <= activityDeadlineMin;
  });
  result.trimmed = before - kept.length;
  stops.length = 0;
  stops.push(...kept);

  // 공항 stop — 이미 있으면 존중하되, **시각이 늦으면 당긴다**.
  //
  // 🔴 2026-08-04: "있으면 그대로 둔다" 만 있어서 legacy(Gemini)가 낸 늦은 공항 stop 을
  //   그대로 통과시켰다. 운영 실측 — departure_time 이 들어간 legacy plan 2건 **전부**:
  //     358e84c9: 출국 10:00 ICN → [lodging 06:30] [airport 09:31]  (이륙 29분 전)
  //     6ee989d2: 출국 10:00 ICN → [lodging 06:30] [travel  09:35]  (이륙 25분 전)
  //   프롬프트(P124 "NEVER: stop start_time > departure_time - 180min")는 지켜지지 않았고
  //   validator 의 departure_time 규칙은 식사 누락(B-MEAL)뿐이라 아무도 못 잡았다.
  //   품질점수도 이 plan 에 79점을 줬다. → 존중은 "있다/없다" 까지, 시각은 여기서 강제한다.
  const code = String(departureAirport || '').trim().toUpperCase();
  const airportStops = stops.filter((s) => s.category === 'airport' || s.category === 'travel');
  const nameKo = AIRPORT_NAMES_KO[code];
  const address = AIRPORT_ADDRESSES[code];
  // 2026-11-16: 출국 안내(RouteAgent departure_guide)와 같은 점 — 지하철역 있으면 역, 없으면 여객터미널.
  const coord = airportPoint(code);
  if (airportStops.length && airportArriveMin >= 0) {
    const fixedHHMM = addMinutesToHHMM(departureTime, -AIRPORT_ARRIVE_BEFORE_MIN);
    for (const s of airportStops) {
      const cur = hhmmToMin(s.start_time);
      if (cur >= 0 && cur > airportArriveMin) {
        s.start_time = fixedHHMM;
        if (s.end_time) s.end_time = fixedHHMM;   // stay_min 0 — 도착 즉시가 끝
        result.airportStopRetimed = true;
      }
      // #1231 과 같은 구멍 방지 — 숙소 bookend 가 나중에 합성될 때 이동 시간을 모르면
      // 체크아웃이 공항 도착보다 늦게 잡힌다. 이미 있으면 덮지 않는다.
      if (!Number.isFinite(Number(s._airport_transit_est_min))) {
        s._airport_transit_est_min = transitMin;
      }
    }
  }
  if (!airportStops.length && nameKo && address && coord && airportArriveMin >= 0) {
    stops.push({
      order: stops.length + 1,
      category: 'travel',
      name: nameKo,                                  // 지도 API 조회 키 — 항상 한글
      display_name: AIRPORT_NAMES[code] || nameKo,
      address,
      lat: coord.lat,
      lng: coord.lng,
      start_time: addMinutesToHHMM(departureTime, -AIRPORT_ARRIVE_BEFORE_MIN),
      stay_min: 0,
      tip: departureAirportTip(language, departureTime),
      _departure_airport_stop: true,
      // 숙소 → 공항 이동 추정(도시-공항 거리 보정 포함). 바로 위에서 이미 계산한 값이다.
      // 이 stop 은 그날의 첫 stop 이라 RouteAgent 가 실측 transit 을 붙일 앞 구간이 없고,
      // 숙소 stop 은 planPersister.selfHealLodgingBookend 가 **나중에** 앞에 붙인다.
      // 그때 이 값이 없으면 "이동 시간 미상" 으로 떨어져 체크아웃 시각이 공항 도착보다
      // 늦게 잡힌다(운영 plan a159c200 출국일: 숙소 09:00 → 공항 07:00).
      _airport_transit_est_min: transitMin,
    });
    result.airportStopAdded = true;
  }

  // 체크아웃 → 공항 이동 시간 확보.
  //
  // 🔴 2026-08-04 운영 실측(plan 55b2a04e, legacy, CJU 10:00 출국):
  //     [lodging 07:00] Jeju Sun Hotel
  //     [airport 07:00] Jeju International Airport
  //   숙소를 나서는 시각과 공항 도착 시각이 **같다** — 손님이 지킬 수 없다(#1225 와 같은 모양).
  //   같은 조건 block_mode(f6ad61b8)는 06:38 → 07:00 로 정상이었다.
  //   차이는 숙소 stop 의 출처다: block_mode 는 planPersister.selfHealLodgingBookend 가
  //   나중에 합성하며 위 `_airport_transit_est_min` 을 쓰지만, legacy 는 Gemini 가 숙소·공항을
  //   **둘 다 이미** 내놔서 bookend 가 손대지 않는다 → 공항 시각만 당겨지고 숙소는 그대로.
  //   비행기를 놓치지는 않지만(3시간 버퍼가 흡수) 못 지키는 시각이라 여기서 같이 당긴다.
  //
  // 앞으로만 움직인다 — 이미 이르면 그대로 둔다(손님이 일찍 나서는 건 문제가 아니다).
  // 체크아웃이 자정 이전으로 되감기면(초장거리 + 새벽 비행기) 손대지 않는다 — 24h wrap 된
  // 시각을 적으면 그 자체가 새 결함이 된다.
  // 기준은 컷 마감이 아니라 **실제 공항 stop 시각**이다. Gemini 가 마감보다 이른 공항
  // stop 을 내면(마감 기준으로만 보면 통과) 숙소가 그 뒤에 남아 순서가 뒤집힌다 — #1231 과
  // 같은 모양. 공항 stop 이 아예 없으면(공항 코드 미상) 컷 마감을 쓴다.
  const airportStartMins = stops
    .filter((s) => s.category === 'airport' || s.category === 'travel')
    .map((s) => hhmmToMin(s.start_time))
    .filter((m) => m >= 0);
  const anchorMin = airportStartMins.length ? Math.min(...airportStartMins) : airportArriveMin;
  const checkoutDeadline = anchorMin - transitMin;
  if (checkoutDeadline >= 0) {
    const checkoutHHMM = addMinutesToHHMM('00:00', checkoutDeadline);
    for (const s of stops) {
      if (s.category !== 'lodging') continue;
      const cur = hhmmToMin(s.start_time);
      if (cur < 0 || cur <= checkoutDeadline) continue;
      s.start_time = checkoutHHMM;
      if (s.end_time) s.end_time = checkoutHHMM;   // 체크아웃 = 머무는 시간 0
      result.lodgingPulledBack = true;
    }
  }

  return result;
}

/** 출국 공항 stop 안내 문구. 손님 언어로 낸다. */
function departureAirportTip(language, departureTime) {
  const hours = Math.round(AIRPORT_ARRIVE_BEFORE_MIN / 60);
  const lang = ['ko', 'en', 'ja', 'zh'].includes(String(language)) ? String(language) : 'en';
  if (lang === 'ko') return `${departureTime} 출발 항공편 — 출국 ${hours}시간 전까지 공항에 도착해 수속하세요.`;
  if (lang === 'ja') return `${departureTime} 出発の便 — 出発の${hours}時間前までに空港に到着してください。`;
  if (lang === 'zh') return `${departureTime} 起飞航班 — 请在起飞前 ${hours} 小时抵达机场办理手续。`;
  return `Flight departs at ${departureTime} — arrive at the airport ${hours} hours before departure.`;
}

/**
 * food placeholder 매칭 — dbMatcher 패턴과 유사.
 * preferred_dietary 가 있으면 매칭 식당의 dietary_tags 와 교집합 검사.
 *
 * @param {object} placeholderStop — { placeholder, preferred_dietary, ... }
 * @param {Array<object>} foodIndex — _food_index.json 항목
 * @param {string} city
 * @param {string[]} userDietPrefs
 * @returns {object|null} foodIndex entry 또는 null (매칭 실패)
 */
/** 두 좌표 간 거리(km) — food 근접 가중용 haversine. 호출 측에서 좌표 유효성 가드. */
function foodDistanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// 도시별 대략 중심 좌표 (lat, lng) — 좌표-city 정합 검사용 (2026-06-05).
// foodIndex 오태깅 감사: city 태그는 맞는데 좌표가 다른 도시인 entry 25개 발견 (23개가 서울/수도권
// 식당인데 city='busan' — 부산 zone명 '송도'로 인천 송도 식당 수집 등). 예: '한국이슬람교 서울중앙성원'
// city=busan lat=37.5(서울). 부산 day 에 서울 식당 노출 = 지리 파탄. 70km+ 배제 (오태깅 25개 전부 ≥77km,
// 정상 도시권 entry 는 <60km → false 배제 0). 좌표 없는 entry 는 미적용 (graceful).
const FOOD_CITY_CENTROID = {
  seoul: [37.55, 126.99], busan: [35.16, 129.07], jeju: [33.45, 126.55], incheon: [37.45, 126.70],
  daegu: [35.87, 128.60], gyeongju: [35.84, 129.21], jeonju: [35.82, 127.15], gwangju: [35.15, 126.85],
  daejeon: [36.35, 127.38], gangneung: [37.75, 128.90], sokcho: [38.20, 128.59], suwon: [37.26, 127.03],
  changwon: [35.23, 128.68], ulsan: [35.54, 129.31], pohang: [36.02, 129.36], chuncheon: [37.88, 127.73],
  andong: [36.57, 128.73], yeosu: [34.76, 127.66], tongyeong: [34.85, 128.43], geoje: [34.88, 128.62],
  wonju: [37.34, 127.92], cheongju: [36.64, 127.49], gunsan: [35.97, 126.74], mokpo: [34.81, 126.39],
};
const FOOD_CITY_MAX_KM = 70; // 같은 도시권 최대 반경 — 이 이상 = 오태깅. 좌표 없으면 미적용.

// 식당 dietary 태그 정규화 — 프로덕션 _food_index.json 은 r.tag (단일 문자열, 예 "halal"),
// 일부 mock/legacy 데이터는 r.dietary_tags (배열). 둘 다 읽어 소문자 배열로 반환.
// ⚠️ SAFETY (CLAUDE.md J): 과거 이 매칭이 r.dietary_tags 만 읽어, 프로덕션(r.tag)에선 halal/vegan
//    후보가 항상 0 → dietRequired 사용자는 매번 throw→legacy 폴백(fail-closed=안전하나 block_mode
//    식이 매칭이 죽어 품질 저하)이었다. 두 필드 모두 읽어 실제로 동작하게 한다.
// (2026-08-24) 구현은 dietary-trust SSOT 로 이동 — 같은 정규화가 세 파일에 복제돼 있으면
//   한쪽만 고쳐지는 사고가 반복된다. 이름은 호출부 호환을 위해 유지.
function dietaryTagsOf(r) {
  return dietaryTagsOfRow(r);
}

// stop 좌표 추출 — 유효(finite, 0/0 아님)하면 [lat, lng], 아니면 null. (zone_course 큐레이션 좌표.)
function stopCoord(s) {
  if (!s || typeof s !== 'object') return null;
  const lat = Number(s.lat);
  const lng = Number(s.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  return [lat, lng];
}

// 보호 stop 판정 — lodging/airport/travel 은 위치·순서 불변(체크인·공항·이동).
function isProtectedCategory(cat) {
  return cat === 'lodging' || cat === 'airport' || cat === 'travel';
}

/**
 * #arrival-needle (운영자 신고) — 도착일에 한해, 숙소에서 먼 큐레이션 첫 stop 이 짧은 저녁 window 에
 *   들어가 호텔→먼stop→호텔 왕복 needle 을 만드는 것을 막는다. 보호 아닌(관광) stop 들을 숙소 근접순으로
 *   재정렬하되, 각 관광 stop 이 차지하던 start_time_offset_min 슬롯(오름차순)은 그대로 두어 "가장 가까운
 *   stop 이 가장 이른 슬롯" 을 갖게 한다 → cutoff 가 짧은 window 로 자를 때 가까운 stop 이 살아남는다.
 *   보호 stop(lodging/airport/travel)은 위치·offset 불변.
 *
 *   안전 가드:
 *   - enabled=false (도착일 아님 / 휴식일 / 도착이 시작을 안 밀었음) → 원본 그대로 반환.
 *   - 숙소 좌표(보호 stop 중 lodging 우선)를 모르면 → 원본 그대로 (좌표 없으면 무변).
 *   - 좌표 있는 관광 stop 이 2개 미만 → 재정렬 의미 없음 → 원본 그대로.
 *   - 정렬은 stable: 좌표 없는 관광 stop 은 원래 상대순서 유지(끝쪽으로 밀지 않음 — 보수적).
 *
 * @param {Array<object>} blockStops
 * @param {{enabled:boolean}} opts
 * @returns {Array<object>} 재정렬된 (또는 원본) stop 배열
 */
export function reorderArrivalStopsByLodgingProximity(blockStops, opts = {}) {
  const stops = Array.isArray(blockStops) ? blockStops : [];
  if (!opts.enabled || stops.length < 3) return stops;

  // 숙소 좌표: lodging 우선, 없으면 다른 보호 stop(airport/travel) 의 좌표.
  let lodgingCoord = null;
  for (const s of stops) {
    if (s && s.category === 'lodging') {
      const c = stopCoord(s);
      if (c) { lodgingCoord = c; break; }
    }
  }
  if (!lodgingCoord) {
    for (const s of stops) {
      if (s && isProtectedCategory(s.category)) {
        const c = stopCoord(s);
        if (c) { lodgingCoord = c; break; }
      }
    }
  }
  if (!lodgingCoord) return stops; // 숙소 좌표 모름 → 무변 (안전)

  // 관광(비보호) stop 의 원본 인덱스 수집.
  const sightIdx = [];
  for (let i = 0; i < stops.length; i++) {
    if (stops[i] && !isProtectedCategory(stops[i].category)) sightIdx.push(i);
  }
  const coordCount = sightIdx.filter((i) => stopCoord(stops[i]) !== null).length;
  if (coordCount < 2) return stops; // 좌표 있는 관광 stop < 2 → 재정렬 의미 없음

  // 관광 stop 을 숙소 근접순(가까운 것 먼저)으로 stable sort.
  //   좌표 없는 stop 은 거리=+Infinity 로 뒤로(원래 상대순서 유지). 동거리는 원래 순서 유지.
  const orderRank = new Map(sightIdx.map((idx, rank) => [idx, rank]));
  const distOf = (idx) => {
    const c = stopCoord(stops[idx]);
    if (!c) return Number.POSITIVE_INFINITY;
    return foodDistanceKm(lodgingCoord[0], lodgingCoord[1], c[0], c[1]);
  };
  const sortedSightIdx = sightIdx.slice().sort((a, b) => {
    const da = distOf(a);
    const db = distOf(b);
    if (da !== db) return da - db;
    return orderRank.get(a) - orderRank.get(b); // stable: 동거리/무좌표는 원래 순서
  });

  // 관광 stop 이 차지하던 슬롯(원본 위치 + start_time_offset_min)에 근접순 stop 을 끼워 넣는다.
  //   offset 은 슬롯의 것(오름차순 유지)으로 덮어써 "가까운 stop = 이른 슬롯".
  const result = stops.slice();
  for (let k = 0; k < sightIdx.length; k++) {
    const slotIdx = sightIdx[k];          // 원본 슬롯 위치
    const srcStop = stops[sortedSightIdx[k]]; // 근접순 k 번째 stop
    const slotOffset = stops[slotIdx].start_time_offset_min;
    result[slotIdx] = { ...srcStop, start_time_offset_min: slotOffset };
  }
  return result;
}

const NOT_MEAL_CUISINE = /cafe|dessert|bakery|tea ?house|카페|디저트|베이커리|찻집|전통차|떡,한과|아이스크림/i;
/** 밥을 파는 근거가 없는 가게(찻집·디저트)인가 — 점심·저녁 자리에 두지 않는다. */
export const isNotMealRow = (r) => NOT_MEAL_CUISINE.test(String(r?.type || r?.category || r?.cuisine || ''));

export function matchFoodPlaceholder(placeholderStop, foodIndex, city, userDietPrefs = [], excludeNames = null, recentNames = null, todayNames = null) {
  if (!placeholderStop || !placeholderStop.placeholder) return null;
  if (!Array.isArray(foodIndex) || foodIndex.length === 0) return null;
  const cityLc = String(city || '').trim().toLowerCase();
  const placeholder = String(placeholderStop.placeholder || '').toLowerCase();

  // placeholder 타입별 카테고리 매핑.
  // verified_lunch / verified_dinner / verified_breakfast / verified_cafe
  const cafeTypes = ['cafe', 'dessert', 'bakery'];
  const isCafe = placeholder.includes('cafe');

  // Diet filtering — SAFETY-CRITICAL (CLAUDE.md J).
  const dietary = Array.isArray(userDietPrefs)
    ? userDietPrefs.map((d) => String(d).toLowerCase())
    : [];
  const dietRequired = dietary.filter((d) => /halal|vegan|vegetarian/i.test(d));

  // preferred_dietary 가 명시되면 (block stop 운영자 의도) 추가 필터.
  const preferred = Array.isArray(placeholderStop.preferred_dietary)
    ? placeholderStop.preferred_dietary.map((d) => String(d).toLowerCase())
    : [];

  // 1) SAFETY 후보 — city + cafe + dietRequired(사용자 실제 식이) hard filter.
  //    dietRequired 는 SAFETY-CRITICAL (CLAUDE.md J) — 절대 relax 금지.
  //
  //    🔴 2026-08-24: 여기 필터가 **태그만** 봤다. 태그는 절반 이상이 naver 키워드검색·AI 큐레이션
  //      산출물이라 인증 근거가 0인데(docs/DIETARY-DATA-AUDIT-2026-07-11.md), 아래 점수 정렬은
  //      rating × log(reviews) 라 "평점 높은 unverified 치킨집(halal 태그)" 이 "평점 낮은
  //      trusted 할랄식당" 을 이겼다. dietaryStopReplacer/dbMatcher/responseValidator 는 이미
  //      isDietaryTrusted 로 unverified 를 배제하는데 block_mode 만 뚫려 있었다.
  //      → 신뢰 등급을 **점수 경쟁 전에** 적용한다. 등급은 evidence 로 stop 까지 전파.
  const dietEvidenceByRow = new Map();
  const safetyCandidates = foodIndex.filter((r) => {
    if (!r || typeof r !== 'object') return false;
    const rCity = String(r.city || '').toLowerCase();
    if (cityLc && rCity && !rCity.includes(cityLc) && !cityLc.includes(rCity)) return false;
    // 좌표-city 정합 (2026-06-05): city 태그 맞아도 좌표가 그 도시 중심에서 70km+ 면 오태깅 → 배제
    //   (예: '한국이슬람교 서울중앙성원' city=busan 좌표=서울 → 부산 day 노출 = 지리 파탄). 좌표 없으면 통과.
    const _cen = FOOD_CITY_CENTROID[cityLc];
    if (_cen) {
      const rLat = Number(r.lat), rLng = Number(r.lng);
      if (Number.isFinite(rLat) && Number.isFinite(rLng) && (rLat !== 0 || rLng !== 0)) {
        if (foodDistanceKm(rLat, rLng, _cen[0], _cen[1]) > FOOD_CITY_MAX_KM) return false;
      }
    }
    // food_index.json 은 cuisine 필드 사용 (type/category 없음) — verified_cafe 매칭 누락 fix
    // (2026-06-02, plan 279c7ce0: 서울 cafe/dessert 356개 있는데 r.type 부재로 전부 탈락했음).
    const rType = String(r.type || r.category || r.cuisine || '').toLowerCase();
    if (isCafe) {
      if (!cafeTypes.some((t) => rType.includes(t))) return false;
    } else if (/lunch|dinner/.test(placeholder) && isNotMealRow(r)) return false; // 2026-12-26: 저녁이 찻집이 되지 않게 — 밥집이 없으면 "자유 선택"으로 둔다
    const tags = dietaryTagsOf(r); // r.tag(문자열) + r.dietary_tags(배열) 정규화 — SAFETY hard-filter
    if (dietRequired.length > 0) {
      const evidence = [];
      for (const d of dietRequired) {
        // 태그 일치 + 신뢰 등급(unverified 제외) 둘 다 만족해야 후보. vegetarian 은 SSOT 가
        // 허용하는 범위(vegan 식당)까지만 커버 — 역방향(vegan 요청을 vegetarian 으로) 은 불가.
        const ev = dietaryEvidenceFor(r, d, tags);
        if (!ev) return false;
        evidence.push(ev);
      }
      dietEvidenceByRow.set(r, evidence);
    }
    return true;
  });

  if (safetyCandidates.length === 0) {
    // dietRequired 불만족 (또는 city 후보 0) → caller(expandBlocksToItinerary)가 dietCritical 시 throw.
    // SAFETY-CRITICAL: 사용자 식이 못 맞추면 placeholder/임의식당 대신 null → legacy fallback.
    return null;
  }

  // 2) preferred_dietary(seed 블록의 soft 힌트, 사용자 SAFETY 아님) — 후보 있으면 우선, 없으면 relax.
  //    2026-06-05 (plan b6b2fd9b Day5 "[추천 verified_lunch - 부산광역시 사하구]"): seed 의 preferred_dietary
  //    (vegetarian 등)가 부산 식당 323개를 0으로 만들어 placeholder 양산 → 사용자엔 "이름 빠진 가게".
  //    soft 힌트는 못 맞춰도 실제 식당 추천이 placeholder 보다 나음 (SAFETY=dietRequired 는 위 1)에서 이미 보존).
  let candidates = safetyCandidates;
  if (preferred.length > 0) {
    const preferredMatch = safetyCandidates.filter((r) => {
      const tags = dietaryTagsOf(r); // r.tag(문자열) + r.dietary_tags(배열) 정규화
      return preferred.every((d) => tags.includes(d));
    });
    if (preferredMatch.length > 0) candidates = preferredMatch;
    // else: relax — safetyCandidates 유지 (preferred 못 맞춰도 실제 식당 > placeholder).
  }

  // 근접 가중 정렬 (2026-06-02, plan b720d6db/9c0c2eaa 운영자 "동선 이상" + PR #760 후속 "③거리필터").
  //   기존: rating × log(reviews) 만 → 도시(seoul/jeju) 전체 1등 → 종로 코스에 강남 식당 박힘 = 동선 zigzag.
  //   (게다가 food_index 필드는 reviewCount 라 r.reviews 는 undefined → 기존 가중치가 죽어 사실상 배열순 선택.)
  //   개선: placeholder 앵커 좌표(빌드 시 geocoding)에서 가까울수록 가산. score = base / (1 + dist_km/DECAY).
  //   앵커 좌표 0/누락(mock seed·비-block 호출) 또는 후보 좌표 누락 시 base 만 = 현행 폴백(회귀 0).
  const DECAY_KM = 4.5; // 이 거리에서 가중치 ~절반 — 서울 구·제주 클러스터 모두 합리적(원거리만 강하게 배제).
  const aLat = Number(placeholderStop.lat);
  const aLng = Number(placeholderStop.lng);
  const hasAnchor = Number.isFinite(aLat) && Number.isFinite(aLng) && (aLat !== 0 || aLng !== 0);
  const scoreOf = (r) => {
    const base = (Number(r.rating) || 0) * Math.log10(Number(r.reviewCount || r.reviews) || 1);
    if (!hasAnchor) return base;
    const rLat = Number(r.lat);
    const rLng = Number(r.lng);
    const hasRC = Number.isFinite(rLat) && Number.isFinite(rLng) && (rLat !== 0 || rLng !== 0);
    const dist = hasRC ? foodDistanceKm(aLat, aLng, rLat, rLng) : 50; // 좌표 없는 후보 = 멀리 취급(배제 아님, sparse graceful)
    return base / (1 + dist / DECAY_KM);
  };
  candidates.sort((a, b) => scoreOf(b) - scoreOf(a));

  // 중복 방지 (2026-06-02, plan 4d214e83 신고 "같은 식당 6번 반복"): 이미 배정한 식당 제외하고
  // 차순위 선택. 전부 소진(작은 도시 식당 부족) 시에만 1순위 재사용 허용 (graceful).
  // 선택된 행에 **어떤 등급의 증거로** 통과했는지 붙여 반환 (호출부가 stop 에 전파 →
  //   화면·tip 이 "인증" 과 "친화" 를 섞어 말하지 않게 한다). foodIndex 는 프로세스 공유
  //   배열이라 원본을 mutate 하지 않고 얕은 복사본에 얹는다.
  //   식이 요구가 없으면 원본 그대로 반환 — 기존 동작 byte-identical.
  const decorate = (row) => {
    if (!row) return row;
    const evidence = dietEvidenceByRow.get(row);
    if (!evidence || evidence.length === 0) return row;
    return { ...row, dietary_evidence: evidence };
  };

  const currentFresh = excludeNames instanceof Set && excludeNames.size > 0
    ? candidates.find((c) => {
      const nm = String((c && (c.name || c.name_ko || c.display_name)) || '').trim();
      return nm && !excludeNames.has(nm);
    })
    : candidates[0];
  // 2026-10-24 재방문 정책(식이 손님만): 좁힌 후보가 소진되면 → 도시 전체 미사용 안전 후보 중 최근접 →
  //   그것도 없으면 **오늘 미사용** 안전 후보 중 최근접 + 반환 복사본에 revisit: true(다른 날 재방문 — 같은 날 금지).
  //   최종 정확성(소진 증명·검증 행·같은 날 금지)은 공용 후처리 revisitPolicy 가 다시 판정한다. 식이 필터는 그대로(완화 아님).
  if (!currentFresh && dietRequired.length > 0) {
    const nameOf = (c) => String((c && (c.name || c.name_ko || c.display_name)) || '').trim();
    const byDistance = (rows) => (hasAnchor
      ? rows.slice().sort((a, b) => {
        const da = Number.isFinite(Number(a.lat)) && Number(a.lat) !== 0 ? foodDistanceKm(aLat, aLng, Number(a.lat), Number(a.lng)) : Infinity;
        const db = Number.isFinite(Number(b.lat)) && Number(b.lat) !== 0 ? foodDistanceKm(aLat, aLng, Number(b.lat), Number(b.lng)) : Infinity;
        return da - db || (Number(b.rating) || 0) - (Number(a.rating) || 0);
      })
      : rows.slice().sort((a, b) => scoreOf(b) - scoreOf(a)));
    const used = excludeNames instanceof Set ? excludeNames : new Set();
    const cityFresh = byDistance(safetyCandidates.filter((c) => nameOf(c) && !used.has(nameOf(c))))[0];
    if (cityFresh) return decorate(cityFresh);
    const today = todayNames instanceof Set ? todayNames : new Set();
    const todayFree = byDistance(safetyCandidates.filter((c) => nameOf(c) && !today.has(nameOf(c))))[0];
    if (todayFree) return { ...decorate(todayFree), revisit: true };
  }
  const baseline = currentFresh || candidates[0];
  const baselineName = String((baseline && (baseline.name || baseline.name_ko || baseline.display_name)) || '').trim();
  if (!(recentNames instanceof Set) || recentNames.size === 0 || !baselineName || !recentNames.has(baselineName)) {
    return decorate(baseline);
  }

  const isCurrentFresh = (c) => {
    const nm = String((c && (c.name || c.name_ko || c.display_name)) || '').trim();
    return nm && (!(excludeNames instanceof Set) || !excludeNames.has(nm));
  };
  const baselineLat = Number(baseline.lat);
  const baselineLng = Number(baseline.lng);
  const baselineHasCoords = Number.isFinite(baselineLat) && baselineLat !== 0 && Number.isFinite(baselineLng) && baselineLng !== 0;
  let recentAlternative = null;
  if (!hasAnchor) {
    recentAlternative = candidates.find((c) => {
      if (!isCurrentFresh(c)) return false;
      const nm = String((c && (c.name || c.name_ko || c.display_name)) || '').trim();
      return nm && !recentNames.has(nm);
    });
  } else if (baselineHasCoords) {
    const baselineDistance = foodDistanceKm(aLat, aLng, baselineLat, baselineLng);
    recentAlternative = candidates.find((c) => {
      if (!isCurrentFresh(c)) return false;
      const nm = String((c && (c.name || c.name_ko || c.display_name)) || '').trim();
      const lat = Number(c.lat), lng = Number(c.lng);
      return nm && !recentNames.has(nm) && Number.isFinite(lat) && lat !== 0 && Number.isFinite(lng) && lng !== 0
        && foodDistanceKm(aLat, aLng, lat, lng) <= baselineDistance;
    });
  }
  return decorate(recentAlternative || baseline);
}

/**
 * 매칭된 식당의 등급 증거를 손님 tip 으로 정직하게 옮긴다 (2026-08-24).
 *
 * 🔴 muslim_friendly 를 "할랄 인증" 처럼 적으면 안 된다. seed 블록 tip 은 등급을 모르므로
 *   등급 문구를 **덧붙인다**(덮어쓰지 않음). 등급 문구가 없는(미지의) 등급이면 아무것도 안 붙인다 —
 *   지어내지 않는다.
 *
 * @param {string} baseTip
 * @param {Array<{verification_status: string}>} evidence
 * @param {string} language
 * @returns {string}
 */
export function appendDietaryEvidenceTip(baseTip, evidence, language) {
  if (!Array.isArray(evidence) || evidence.length === 0) return baseTip || '';
  const seen = new Set();
  const notes = [];
  for (const ev of evidence) {
    const status = ev && ev.verification_status;
    if (!status || seen.has(status)) continue;
    seen.add(status);
    const note = describeDietaryEvidence(status, language);
    if (note) notes.push(note);
  }
  if (notes.length === 0) return baseTip || '';
  const base = String(baseTip || '').trim();
  return base ? `${base} ${notes.join(' ')}` : notes.join(' ');
}

/**
 * PR-E SAFETY (2026-06-01): 활동 블록(trekking/running_route) 의 안전 메타데이터를 day 에 보존.
 *
 * 트레킹/러닝 day 는 난이도·체력·고도·hazards·부적합 대상이 plan 에 반드시 표기되어야 함
 * (외국인 사고 예방 — 표기 누락 금지). zone_courses 의 trekking_meta / running_meta /
 * unsuitable_for / requires_advance_booking 을 day.activity_meta 로 정규화.
 *
 * city_day 블록 또는 메타 부재 시 null 반환 → 호출자가 day 에 attach 안 함 (현재 동작 유지).
 *
 * @param {object} block — fetchAvailableBlocks 의 raw block (block_type / *_meta 포함)
 * @returns {object|null} activity_meta 또는 null
 */
export function buildActivityMeta(block) {
  if (!block || typeof block !== 'object') return null;
  const blockType = block.block_type || 'city_day';
  if (blockType !== 'trekking' && blockType !== 'running_route') return null;

  const meta = blockType === 'trekking'
    ? (block.trekking_meta && typeof block.trekking_meta === 'object' ? block.trekking_meta : null)
    : (block.running_meta && typeof block.running_meta === 'object' ? block.running_meta : null);

  const unsuitableFor = Array.isArray(block.unsuitable_for)
    ? block.unsuitable_for.map((x) => String(x)).filter(Boolean)
    : [];

  // 난이도/체력/고도/hazards — 두 meta 타입 공통/개별 필드를 보존 (값 없으면 생략).
  const out = {
    activity_type: blockType,
    // SAFETY 핵심 — 난이도/체력/고도 (표기 누락 금지).
    difficulty: meta && meta.difficulty != null ? String(meta.difficulty) : undefined,
    elevation_gain_m: meta && Number.isFinite(Number(meta.elevation_gain_m)) ? Number(meta.elevation_gain_m) : undefined,
    distance_km: meta && Number.isFinite(Number(meta.total_distance_km || meta.total_km))
      ? Number(meta.total_distance_km || meta.total_km)
      : undefined,
    estimated_duration_min: meta && Number.isFinite(Number(meta.estimated_duration_min))
      ? Number(meta.estimated_duration_min)
      : undefined,
    hazards: meta && Array.isArray(meta.hazards) && meta.hazards.length > 0 ? meta.hazards.slice() : undefined,
    recommended_gear: meta && Array.isArray(meta.recommended_gear) && meta.recommended_gear.length > 0
      ? meta.recommended_gear.slice()
      : undefined,
    // 부적합 대상 — 휠체어/노약자/유아/고산 민감 (SAFETY 노출 의무).
    unsuitable_for: unsuitableFor.length > 0 ? unsuitableFor : undefined,
    requires_advance_booking: !!block.requires_advance_booking,
  };
  return out;
}

/**
 * block-mode 의 핵심: blockSelections 를 받아 itinerary.days[] 형식으로 변환.
 *
 * @param {{day_selections: Array}} blockSelections
 * @param {Array<object>} blocks — fetchAvailableBlocks 결과
 * @param {object} userInput — { durationDays, dietPrefs, language, startDate, arrival_time, departure_time, foodIndex, area }
 * @returns {object} itinerary (legacy 와 호환되는 days[] 포함)
 */
export function expandBlocksToItinerary(blockSelections, blocks, userInput) {
  if (!blockSelections || !Array.isArray(blockSelections.day_selections)) {
    throw new Error('expandBlocksToItinerary: invalid blockSelections');
  }
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new Error('expandBlocksToItinerary: no blocks');
  }
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const daySelections = openSelections(blockSelections.day_selections, () => blocks, userInput, () => blocks[0].city || userInput?.area);

  // P281 (2026-05-29): placeholder fallback 카운터 — itinerary.quality_warnings 박제용.
  // Agent 2 deep-search 결과 68% (15/22 post-P245) block_mode plan 영향. 운영자 admin panel
  // (P121) 즉시 발견 → seed block 정정 trigger.
  let placeholderSynthesizedCount = 0;
  // 중복 식당 방지 (2026-06-02 plan 4d214e83): plan 전체에서 이미 배정한 식당명 추적.
  //   코스가 볼 곳으로 이미 가는 이름(시장 등)도 식당 후보로 다시 고르지 않는다 — 종단 중복 게이트에 막혔다.
  const usedFoodNames = new Set(daySelections.flatMap((sel) => blockMap.get(sel.block_id)?.stops || []).map((s) => String(s.name || '').trim()).filter(Boolean));
  // PR-E: 활동 블록(트레킹/러닝) day 수집 — SAFETY quality_warning 박제용 (난이도/체력 표기 의무).
  const activityDays = [];

  const language = String(userInput?.language || 'en');
  const dietPrefs = Array.isArray(userInput?.dietPrefs) ? userInput.dietPrefs : [];
  const dietCritical = dietPrefs.filter((d) => /halal|vegan|vegetarian/i.test(String(d || '')));
  const foodIndex = restaurantsForGuest(userInput?.foodIndex, guestTextOf(userInput));
  const recentFoodNames = new Set(Array.isArray(userInput?.recentFoodNames) ? userInput.recentFoodNames.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()).slice(0, 20) : []);
  const area = String(userInput?.area || '').toLowerCase();
  const startDate = userInput?.startDate || null;
  const arrivalTime = String(userInput?.arrival_time || userInput?.arrivalTime || '');
  const departureTime = String(userInput?.departure_time || userInput?.departureTime || '');
  // P245 (2026-05-27): tour_start_time architectural — block_mode 가 P239 tour_start_time 무시했던
  // sleeper bug 진짜 fix. arrival=14:00 + 9h = 23:00 → Day1 stops cascade 00:45/02:23/04:10 (P159 alert).
  // 운영자 의도 (P239): arrival_time 무관하게 Day1 stops 시작 시각을 고정 (default '09:00').
  // 본 fix = buildPrompt + RouteAgent 와 동일 룰을 block_mode 에도 적용 (sleeper bug 해소).
  const tourStartTimeRaw = String(userInput?.tour_start_time || userInput?.tourStartTime || '09:00');
  const tourStartTime = /^\d{1,2}:\d{2}$/.test(tourStartTimeRaw) ? tourStartTimeRaw : DEFAULT_DAY_START_HHMM;
  // #arrival-realtime/tour-end (2026-06-05, 운영자): 종료 시간 cap + 도착 현실 계산용 공항.
  const tourEndTimeRaw = String(userInput?.tour_end_time || userInput?.tourEndTime || DEFAULT_TOUR_END_HHMM);
  const tourEndTime = /^\d{1,2}:\d{2}$/.test(tourEndTimeRaw) ? tourEndTimeRaw : DEFAULT_TOUR_END_HHMM;
  const arrivalAirportInput = String(userInput?.arrival_airport || '').trim();
  // 출국 공항 — 출국일 컷과 공항 stop 생성에 쓴다. 미입력이면 입국 공항으로 왕복 가정
  // (departure_guide 를 만드는 아래 :1147 과 같은 폴백).
  const departureAirportInput = String(userInput?.departure_airport || arrivalAirportInput).trim();
  // 2026-10-26 운영자 승인 휴식일 — handlerCore 공통 판정(userInput.arrival_rest_day) 우선, 없으면 같은 식(요청 도시 키)으로.
  //   블록 도시로 따로 계산하지 않는다. 1일 여행은 휴식일 없음.
  const totalDays = blockSelections.day_selections.length;
  const restFlag = totalDays > 1 && (typeof userInput?.arrival_rest_day === 'boolean'
    ? userInput.arrival_rest_day
    : arrivalRestDayInfo({ arrivalTime, arrivalAirport: arrivalAirportInput, cityKey: arrivalRestDayCityKey({ arrivalCity: userInput?.arrival_city, regions: userInput?.regions, area }), tourEndTime }).rest);

  const hours = tripHours(userInput, () => blocks[0].city || area, totalDays);
  const days = [];
  for (const sel of daySelections) {
    const dayNum = Number(sel.day) || (days.length + 1);
    const date = tripDate(startDate, dayNum);
    let block = blockMap.get(sel.block_id);
    if (!block) {
      throw new Error(`expandBlocksToItinerary: block_id not found: ${sel.block_id}`);
    }

    // start_time 결정 — Day 1 이면 P239/P245 룰 적용:
    //   - dayStart = max(tour_start_time, arrival_time + 60min)
    //   - 옛 룰 (arrival + 9h) 폐기 — 14:00 + 9h = 23:00 wrap 으로 P159 새벽 stops cascade 유발했음.
    // Day N (마지막) 이면 departure_time 으로 cap.
    let dayStart = tourStartTime;  // P245: default = tour_start_time (옛 '09:00' literal 대체)
    let arrivalRestDay = false; // #tour-end: 도착이 너무 늦어 Day1 투어 시간 0 → 호텔 휴식 (아래 cutoff 가 관광 전부 trim)
    // #arrival-needle (운영자 신고): 도착이 늦어 dayStart 가 tour_start 보다 밀린 "짧은 저녁 window" 인지.
    //   true 일 때만 도착일 stop 을 숙소 근접순으로 재정렬 (먼 첫 stop 왕복 needle 차단).
    let arrivalLateStart = false;
    const isFirstDay = dayNum === 1;
    const isLastDay = dayNum === blockSelections.day_selections.length;
    if (isFirstDay && arrivalTime && /^\d{1,2}:\d{2}$/.test(arrivalTime)) {
      // #arrival-realtime (2026-06-05, 운영자): 도착 + 입국수속(~90분) + 공항→권역 이동(공항별 추정).
      // 옛 '+60분' 은 비현실(입국심사+짐+세관+이동 = 2~3시간). 예: ICN 14:00 도착 → 17:00 시작.
      // 도시를 넘긴다 — 공항과 다른 권역이면 이동 시간이 거리로 보정된다(출국일 :1223 과 같은 식).
      const readyMin = arrivalReadyMinutes(arrivalTime, arrivalAirportInput, block.city || area);
      const tourStartMin = hhmmToMin(tourStartTime);
      const capMin = hhmmToMin(tourEndTime);
      const effMin = readyMin === null ? tourStartMin : Math.max(tourStartMin, readyMin);
      // 2026-10-26 운영자 승인 휴식일 정의(도착 ≥18:00 또는 준비 ≥ 종료−60분, constants.arrivalRestDayInfo)와 통일 —
      //   해당하면 기존 arrivalRestDay 경로(관광 0)를 그대로 탄다.
      if (effMin >= capMin || (totalDays > 1 && restFlag)) {
        // 수속+이동 후 종료시간까지 투어 시간 없음 → Day1 = 호텔 휴식 (아래 cutoff 가 관광 stop 전부 trim).
        dayStart = tourEndTime;
        arrivalRestDay = true;
      } else {
        dayStart = `${String(Math.floor(effMin / 60)).padStart(2, '0')}:${String(effMin % 60).padStart(2, '0')}`;
        // 도착으로 시작이 tour_start 보다 밀렸으면 = 짧은 저녁 window (근접 재정렬 대상).
        if (effMin > tourStartMin) arrivalLateStart = true;
      }
    }

    // 2026-12-25: 바꿀 코스가 없던 날은 그날 못 가는 곳만 뺀다(하루가 비면 아래 assertDayUsable).
    if (!arrivalRestDay) block = withoutRepeatedSights(withoutClosedStops(block, date, hours(dayNum)), days);

    // stops expand
    const stops = [];
    const departureMealRoles = new Map();
    const blockStops = Array.isArray(block.stops) ? block.stops : [];
    // #arrival-needle (운영자 신고): 밤도착 → 짧은 저녁 window 에 큐레이션 "첫 stop" 이 숙소에서 멀면
    //   (예: 명동 호텔 ↔ 조계사 1.2km) 호텔→먼stop→호텔 왕복 needle 패턴. 도착일에 한해, stop 좌표와
    //   숙소 좌표를 모두 알면 보호 아닌(관광) stop 들을 숙소 근접순으로 재정렬 → 짧은 window 에 가장 가까운
    //   stop 이 살아남게 한다. 보호 stop(lodging/airport/travel)·offset 슬롯은 불변, 도착일 외 day 는 무변.
    //   ⚠️ 좌표 없으면 무변(안전). 도착으로 시작이 밀린(arrivalLateStart) 경우에만 발동.
    const orderedStops = reorderArrivalStopsByLodgingProximity(blockStops, {
      enabled: isFirstDay && arrivalLateStart && !arrivalRestDay,
    });
    // (이하 loop 는 blockStops 대신 fittedStops 순회 — 맞출 것이 없는 날은 동일 순서)
    // 2026-12-25: 여는 시각·마지막 입장·밥때에 맞춰 순서와 시각을 다시 놓는다(고칠 것이 없으면 그대로).
    //   도착이 늦은 날의 끼니는 기존 첫날 규칙(rescueFirstDayMeal·RouteAgent)이 놓으므로 여기서는 여는 시각만 본다.
    const fittedStops = arrivalRestDay ? orderedStops : fitCourseToDay(orderedStops, {
      date,
      dayStartMin: hhmmToMin(dayStart),
      tourEndMin: hhmmToMin(tourEndTime),
      deadlineMin: isLastDay && /^\d{1,2}:\d{2}$/.test(departureTime)
        ? departureActivityDeadlineMin(hhmmToMin(departureTime), departureAirportInput, block.city || area) : null,
      placeMeals: (block.block_type || 'city_day') === 'city_day' && dayStart === tourStartTime,
      earlyMeal: isLastDay && days.length > 0 && dietCritical.length > 0 && hhmmToMin(departureTime) >= 17 * 60,
    });
    // 2026-06-10: 식당 placeholder 근접 매칭 앵커. matchFoodPlaceholder 의 근접 가중(score=
    //   base/(1+dist/DECAY))은 placeholderStop.lat/lng 가 있어야 작동하는데, seed 블록의 food
    //   placeholder 는 좌표가 없어(주소만) hasAnchor=false → 평점만으로 도시 전체 1등 선택 →
    //   종로 day 에 잠실/대학로 식당 박힘(plan 550fb532 Day3 24.9km). 주석상 "빌드 시 geocoding"
    //   앵커는 실재하지 않음(#783 가 공식만 추가, 앵커 입력 누락). 직전 named 명소(landmark)
    //   좌표를 앵커로 넘겨 "그날 동선 위 식당"을 고르게 한다. SAFETY(dietRequired) 필터는 불변.
    let lastAnchorLat = null;
    let lastAnchorLng = null;
    // 2026-10-24 재방문 정책: 하루 단위 사용 식당 — 소진 시 "오늘 미사용" 후보만 재방문(같은 날 두 번 금지).
    const todayFoodNames = new Set();
    for (const bs of fittedStops) {
      const offsetMin = Number(bs.start_time_offset_min) || 0;
      const startTime = addMinutesToHHMM(dayStart, offsetMin) || dayStart;

      // food placeholder 매칭
      let resolvedName = bs.name || '';
      let resolvedDisplay = (bs.name_i18n && bs.name_i18n[language]) || resolvedName;
      let resolvedAddress = bs.address || '';
      let resolvedCoord = stopCoord(bs);
      let verified = false;
      let dietaryTags = Array.isArray(bs.preferred_dietary) ? bs.preferred_dietary.slice() : [];
      // verified 는 "DB 에 실재하는 장소" 라는 뜻만 유지한다(식이 안전과 무관 — AGENTS.md §1-4).
      //   식이 근거는 등급이 실린 이 필드로만 말한다.
      let dietaryEvidence = null;
      let revisit = false;
      if (bs.placeholder && !resolvedName) {
        // 앵커 주입: placeholder 자체 좌표 없으면 직전 명소(landmark) 좌표를 넘겨 근접 매칭 활성화.
        const _phLat = Number(bs.lat);
        const _phHasOwn = Number.isFinite(_phLat) && _phLat !== 0;
        const anchorBs = (!_phHasOwn && lastAnchorLat != null)
          ? { ...bs, lat: lastAnchorLat, lng: lastAnchorLng }
          : bs;
        const matched = matchFoodPlaceholder(anchorBs, foodIndex, area, dietPrefs, usedFoodNames, recentFoodNames, todayFoodNames);
        if (matched) {
          resolvedName = matched.name || matched.name_ko || matched.display_name || '';
          resolvedDisplay = matched.display_name || matched.name_en || resolvedName;
          resolvedAddress = matched.address || resolvedAddress;
          resolvedCoord = stopCoord(matched) || resolvedCoord;
          verified = true;
          revisit = matched.revisit === true;
          if (resolvedName) { usedFoodNames.add(String(resolvedName).trim()); todayFoodNames.add(String(resolvedName).trim()); }
          // 매칭된 식당의 실제 dietary 태그(r.tag/r.dietary_tags)를 stop 에 전파 — seed 의
          // soft preferred_dietary 보다 매칭 식당의 검증된 속성이 정확.
          const mTags = dietaryTagsOf(matched);
          if (mTags.length) dietaryTags = mTags;
          if (Array.isArray(matched.dietary_evidence) && matched.dietary_evidence.length > 0) {
            dietaryEvidence = matched.dietary_evidence;
          }
        } else if (dietCritical.length > 0) {
          // SAFETY-CRITICAL: dietary 사용자에게 매칭 안 됨 = throw (block-mode 폐기 + legacy fallback).
          const err = new Error(
            `Block-mode unable to satisfy dietary preference (${dietCritical.join(', ')}) for placeholder "${bs.placeholder}" in ${area}. ` +
            `Falling back to legacy planner is recommended.`
          );
          err.code = 'BLOCK_MODE_DIETARY_UNSATISFIED';
          err.statusCode = 422;
          throw err;
        } else {
          // P281 (2026-05-29): placeholder 매칭 실패 + dietary 강제 X → 명시적 placeholder text.
          // 이전: `resolvedName = bs.address || 'Local restaurant'` → 행정 주소 (예: "서울특별시
          //   종로구 가회동") 가 stop.name 으로 직접 노출 → 운영자 시점 "이름이 빠진 가게" sleeper bug.
          //   prod 측정 68% (15/22 post-P245 plan) block_mode 영향 (Agent 2 deep-search).
          // 현재: `[추천 venue - <지역명>]` 명시적 placeholder text + quality_warnings 박제.
          //   사용자 혼란 차단 + 운영자 admin panel (P121) 즉시 발견 → seed block 정정 trigger.
          const placeholderType = bs.placeholder || 'venue';
          const addrShort = String(bs.address || area || '').split(' ').slice(0, 2).join(' ') || area;
          resolvedName = `[추천 ${placeholderType} - ${addrShort}]`;
          resolvedDisplay = resolvedName;
          placeholderSynthesizedCount++;
        }
      }

      // 다음 food placeholder 앵커용 — 이 stop 이 좌표 있는 명소(landmark)면 기억.
      // (placeholder 자체는 좌표 없어 lastAnchor 갱신 안 함 → 직전 명소가 유지됨.)
      const _bsLat = Number(bs.lat);
      const _bsLng = Number(bs.lng);
      if (Number.isFinite(_bsLat) && Number.isFinite(_bsLng) && (_bsLat !== 0 || _bsLng !== 0)) {
        lastAnchorLat = _bsLat;
        lastAnchorLng = _bsLng;
      }

      stops.push({
        order: bs.order,
        start_time: startTime,
        name: resolvedName || '',
        display_name: resolvedDisplay || resolvedName || '',
        category: bs.category || 'culture',
        address: resolvedAddress || '',
        ...(resolvedCoord ? { lat: resolvedCoord[0], lng: resolvedCoord[1] } : {}),
        stay_min: Number(bs.stay_min) || 0,
        entry_fee_krw: Number(bs.entry_fee_krw) || 0,
        entry_fee_note: bs.entry_fee_note || undefined,
        reservation_required: !!bs.reservation_required,
        local_tag: bs.local_tag || '',
        tip: appendDietaryEvidenceTip((bs.tips_i18n && bs.tips_i18n[language]) || bs.tip || '', dietaryEvidence, language),
        verified,
        dietary_tags: dietaryTags.length > 0 ? dietaryTags : undefined,
        // 등급 증거 (halal_certified / muslim_friendly / vegan_restaurant / vegan_options).
        //   verified(=DB 실재) 와 별개 필드 — 둘을 섞으면 "친화" 가 "인증" 으로 승격된다.
        dietary_evidence: dietaryEvidence || undefined,
        ...(revisit ? { revisit: true } : {}), // 2026-10-24: 후보 소진 시 다른 날 재방문 표시(판정은 revisitPolicy)
        personalization_reasoning: sel.tweak_notes
          ? sel.tweak_notes
          : `Pre-curated ${block.zone} block — ${block.theme}`,
        // block source 추적 — admin dashboard 에서 plan 진단용
        source_block_id: block.id,
        // P112: end_time backfill 은 planPersister 가 처리 — 여기서는 skip.
      });
      const departureRole = /^verified_(lunch|dinner|cafe|breakfast)$/.exec(String(bs.placeholder || ''))?.[1];
      if (departureRole) departureMealRoles.set(stops[stops.length - 1], departureRole);
      // 길찾기가 카페를 끼니로 세지 않게 알린다 — 17시가 넘은 카페가 저녁 자리를 차지했다(저장 전에 지운다).
      if (departureRole === 'cafe') stops[stops.length - 1]._blockMealRole = 'cafe';
    }

    const departureMealMeta = exemptImpossibleDepartureMeals(stops, departureMealContext(userInput, block.city || area, totalDays), departureMealRoles);

    // 일별 tour_end_time cap + Day1(도착일) late-arrival 새벽 cutoff + 휴식일
    //   (2026-06-05 운영자: 종료시간 정확 설정 / 2026-06-02 plan 4d214e83 새벽 cascade 신고):
    //   - 모든 날: tour_end_time(기본 21:00) 초과 관광(non-lodging) stop trim → 종료시간 준수.
    //   - 도착일: 자정 넘어간 새벽 stop(pastMidnight)도 trim. 휴식일(arrivalRestDay)이면 관광 0.
    //   - tail-pop 아닌 filter: 뒤에 호텔복귀(lodging) stop 이 있어도 그 앞 초과 관광 trim
    //     (prod 9f9f37a1 Day1 20:15 인사동이 trailing lodging 에 보호돼 안 잘린 lesson).
    //   lodging/airport/travel 보존(휴식·귀가·체크인). 마지막 날 departure cap 은 아래 별도 처리.
    {
      const toMin = (hhmm) => { const mm = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return mm ? (+mm[1]) * 60 + (+mm[2]) : -1; };
      const capMin = toMin(tourEndTime);
      const dayStartMin = toMin(dayStart);
      const isProtected = (s) => s.category === 'lodging' || s.category === 'airport' || s.category === 'travel';
      const orig = stops.slice();
      const capKeeps = (s) => {
        const m = toMin(s.start_time);
        if (m < 0) return true;
        const pastMidnight = dayStartMin >= 0 && m < dayStartMin;
        return !(pastMidnight || m > capMin);       // 종료 초과 / 자정 넘김 = 제거
      };
      // PR2: 첫날(휴식일 아님) — 역할 식사 창이 하루 범위와 겹치는 음식 stop 은 역할별 첫 1곳 유지(배치는 RouteAgent).
      const d1Roles = isFirstDay && !arrivalRestDay ? keptMealRoles(orig, capKeeps) : null;
      const kept = orig.filter((s) => {
        if (isProtected(s)) return true;            // 호텔/공항/이동 = 보존
        if (arrivalRestDay) return false;           // 휴식일 = 모든 관광 제거
        if (capKeeps(s)) return true;
        const m = toMin(s.start_time);
        return !!d1Roles && rescueFirstDayMeal(s, m, dayStartMin >= 0 && m < dayStartMin, dayStartMin, capMin, d1Roles);
      });
      stops.length = 0;
      // 🔴 2026-08-03: "최소 1개(anchor) 보장" 폴백은 stops[0] 이 숙소라는 가정으로 쓰였다.
      //   실제 zone_courses 128개는 **하나도** stops[0] 이 lodging 이 아니다(전부 명소, offset 0).
      //   그래서 도착 휴식일에도 관광 stop 이 1개 살아남았다 — 손님이 24:00 에 권역에
      //   도착하는데 21:00 관광 일정이 남는다. 휴식일은 관광 0 이 맞다
      //   (숙소 bookend 는 planPersister 가 뒤에 합성한다).
      if (kept.length) stops.push(...kept);
      else if (!arrivalRestDay) stops.push(...orig.slice(0, 1)); // 휴식일 아닐 때만 anchor 보존
    }

    // Day N (departure day): 항공기 출발 시각을 넘는 활동을 자르고 공항 stop 을 넣는다.
    // 사용자가 departure_time 미입력이면 graceful skip. 상세 = applyDepartureDayFlightCap.
    if (isLastDay) {
      // 도시는 day.city 와 같은 식으로 구한다(아래 city: block.city || area) —
      // 다도시 여행에서 마지막 날 도시가 plan area 와 다를 수 있다(부산에서 인천 출국 등).
      applyDepartureDayFlightCap(stops, departureTime, departureAirportInput, language, block.city || area);
    }

    // PR-E SAFETY: 트레킹/러닝 블록이면 난이도/체력/hazards/부적합 대상을 day 에 보존 (표기 누락 금지).
    //   buildActivityMeta 는 city_day / 메타 부재 시 null → city_day plan 은 day shape 불변 (byte-identical).
    if (!arrivalRestDay) assertDayUsable(stops, dayNum, blockMap.get(sel.block_id), date, hours(dayNum), isFirstDay || isLastDay);
    const dayActivityMeta = buildActivityMeta(block);
    if (dayActivityMeta) activityDays.push({ day: dayNum, activity_type: dayActivityMeta.activity_type, difficulty: dayActivityMeta.difficulty });

    days.push({
      day: dayNum,
      date: startDate ? offsetDate(startDate, dayNum - 1) : undefined,
      theme: (block.theme_i18n && block.theme_i18n[language]) || block.theme || `Day ${dayNum}`,
      city: block.city || area,
      lodging: undefined, // planPersister.backfillDayLodging 가 stops[] 의 lodging 으로 채움
      stops,
      ...departureMealMeta,
      // block-mode trace — admin dashboard 분석용
      source_block_id: block.id,
      source_block_zone: block.zone,
      source_block_intensity: block.intensity,
      tweak_notes: sel.tweak_notes || '',
      // PR-E SAFETY: 활동 블록 day 에만 존재 (city_day day 는 undefined → JSON 직렬화 시 생략).
      ...(dayActivityMeta ? { activity_meta: dayActivityMeta } : {}),
    });
  }

  // P271 (2026-05-28): arrival_guide / departure_guide / daily_budget_summary minimal default.
  // 이전: 3 field 누락 → backend self_heal (postResponsePipeline.selfHealArrivalGuide /
  // selfHealDailyBudget) 가 generic 5-step placeholder 합성 (5/28 P266 5/5 plan _self_healed 발동).
  // 본 fix = expand 가 user input 받은 airport/regions/durationDays 로 user-aware minimal default 채움
  // → self_heal 가 already-filled 인식 + step 5 transport_to_hotel/route_to_hotel 만 enrich.
  const arrivalAirport = String(userInput?.arrival_airport || '').trim();
  const departureAirport = String(userInput?.departure_airport || arrivalAirport).trim();
  const itinerary = {
    tour_title: `Pre-curated ${area || 'Korea'} ${days.length}-day plan`,
    days,
    planner_pipeline: 'block_mode',
  };
  if (arrivalAirport && arrivalAirport.toLowerCase() !== 'already_in_korea') {
    itinerary.arrival_guide = { airport: arrivalAirport };
  }
  if (departureAirport && departureAirport.toLowerCase() !== 'already_in_korea') {
    itinerary.departure_guide = { airport: departureAirport };
  }
  // P281 (2026-05-29): placeholder 매칭 실패 박제 — quality_warnings 에 운영자 admin panel 노출.
  if (placeholderSynthesizedCount > 0) {
    itinerary.quality_warnings = itinerary.quality_warnings || [];
    itinerary.quality_warnings.push({
      kind: 'block_mode_placeholder_synthesized',
      type: 'block_mode_placeholder_synthesized',
      severity: 'medium',
      count: placeholderSynthesizedCount,
      message: `P281: block_mode seed block 의 placeholder ${placeholderSynthesizedCount}개 매칭 실패 → '[추천 venue - ...]' 명시. seed block 정정 권고 (Agent 2 deep-search 68% plan 영향).`,
    });
  }
  // PR-E SAFETY: 활동 블록(트레킹/러닝) day 포함 시 박제 — 난이도/체력 표기 의무 + 운영자 admin panel 노출.
  if (activityDays.length > 0) {
    itinerary.quality_warnings = itinerary.quality_warnings || [];
    itinerary.quality_warnings.push({
      kind: 'block_mode_activity_day',
      type: 'block_mode_activity_day',
      severity: 'info',
      count: activityDays.length,
      days: activityDays,
      message: `PR-E: 활동 블록(트레킹/러닝) ${activityDays.length}개 day 편입. 난이도·체력·hazards·부적합 대상은 day.activity_meta 에 보존 (SAFETY 표기 의무).`,
    });
  }

  // daily_budget_summary: per-day skeleton (selfHealDailyBudget 가 정확값 계산 — 본 default 는 array shape 만).
  // P300/B2 (2026-05-29): 필드명 BudgetTable.tsx:9-15 일치 (food_krw→meals_krw, activity_krw→entry_fees_krw).
  //   기존 food_krw/activity_krw 는 frontend 가 안 읽어 예산표 0원. selfHealDailyBudget 가 rootValid=false 판정 시 덮어씀.
  //   [#2 HIGH] transport_krw:0 도 self-heal 이 day.intercity_transit.est_fare_krw×pax 로 보정 (all-zero rows → rootValid=false → 재생성).
  //   즉 KTX/항공 intercity 요금은 여기서 채우지 않고 selfHealDailyBudget 단일 경로에서 채운다 (SSOT).
  itinerary.daily_budget_summary = days.map((d) => ({
    day: d.day,
    transport_krw: 0,
    entry_fees_krw: 0,
    meals_krw: 0,
    total_krw: 0,
  }));
  return itinerary;
}

// P10 inclusive/exclusive 컨벤션 (P1 lint rule 요구):
// - yyyymmdd: ISO 'YYYY-MM-DD' 형식의 시작일 (inclusive)
// - offsetDays: 시작일 기준 N 일 뒤. 0 이면 startDate 자체.
// - 반환: startDate + N 일의 ISO date string
// - 예: offsetDate('2026-06-01', 0) = '2026-06-01' (Day 1, inclusive)
//       offsetDate('2026-06-01', 4) = '2026-06-05' (Day 5, 5박6일 trip 의 마지막 day inclusive)
// - durationDays = 5 → days[].date 가 [Day0, Day1, ..., Day4] = startDate + [0..4] = startDate + 4 inclusive
function offsetDate(startDate, offsetDays) {
  const yyyymmdd = koreanDate(startDate); // 쉬는 날 계산(tripDate)과 같게 읽는다
  if (!yyyymmdd) return undefined;
  try {
    const d = new Date(yyyymmdd + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return undefined;
    d.setUTCDate(d.getUTCDate() + Math.floor(Number(offsetDays) || 0));
    return d.toISOString().slice(0, 10);
  } catch {
    return undefined;
  }
}

/**
 * 전체 block-mode pipeline 의 컨비니언스 wrapper.
 * shouldUseBlockMode 통과 후 호출자 (ai-planner-full.js) 가 1줄로 호출 가능.
 *
 * 에러 시 BLOCK_MODE_* 코드 throw — 호출자가 catch 해서 legacy fallback 결정.
 *
 * @param {object} args
 * @param {object} args.adminDb
 * @param {string} args.city
 * @param {object} args.userInput — { durationDays, dietPrefs, styles, special_request, language, startDate, arrival_time, departure_time, area, foodIndex }
 * @param {object} args.geminiClient — { apiKey, model? }
 * @returns {Promise<{itinerary: object, eligible: true, blocks_used: string[]}>}
 */
export async function runBlockModePipeline({ adminDb, city, userInput, geminiClient }) {
  if (!adminDb) throw new Error('runBlockModePipeline: adminDb required');
  if (!city) throw new Error('runBlockModePipeline: city required');
  if (!userInput) throw new Error('runBlockModePipeline: userInput required');

  const dietPrefs = Array.isArray(userInput.dietPrefs) ? userInput.dietPrefs : [];
  const blocks = await fetchAvailableBlocks(adminDb, city, { dietaryRequired: dietPrefs, mobility: userInput.mobility, guestText: guestTextOf(userInput) });
  const elig = shouldUseBlockMode(city, userInput.durationDays, dietPrefs, blocks);
  if (!elig.eligible) {
    const err = new Error(`block-mode ineligible: ${elig.reason}`);
    err.code = 'BLOCK_MODE_INELIGIBLE';
    err.reason = elig.reason;
    throw err;
  }

  const selections = await selectBlocksWithGemini(blocks, userInput, geminiClient);
  // (2026-06-03) 선택한 취미 = 전용 day 보장 (flag OFF 기본 = no-op). 단도시는 city 무시 단일 pool.
  pinActivityDays(selections, () => blocks, userInput);
  const itinerary = assertSavable(expandBlocksToItinerary(selections, blocks, userInput), userInput);
  // P278 (2026-05-29): block_mode 의 _cache_metadata 측정 (P266 chain layer 1 호환).
  // handlerCore:400 가 itinerary?._cache_metadata 를 explicit pass-through → P266 chain layer 2-5
  // (savePlan / Inngest dispatch / worker / planPersister _debug.cacheMetrics) 자동 작동.
  // 이전: block_mode 46/100 plan _cache_metadata 0% (legacy 만 측정) sleeper bug.
  if (selections.cacheMetadata) {
    itinerary._cache_metadata = selections.cacheMetadata;
    recordBlockUsage(selections.cacheMetadata, selections.cacheMetadata.modelId);
  }
  return {
    itinerary,
    eligible: true,
    blocks_used: itinerary.days.map((d) => d.source_block_id), // 쉬는 날 때문에 바뀐 코스까지 반영
  };
}

// ─────────────────────────────────────────────────────────────────────
// P167 (2026-05-23): 다도시 block-mode 지원
// 운영자 PR #514 (서울 4) + PR #518 (부산 5 + 제주 4 + 한라산/설악산/올레 = 18+)
// zone block 이 다도시 plan 에서도 활용되도록. 기존: regions.length >= 2 이면
// multi_city_not_supported → legacy 3-pass 폴백 4분 30초. 수정: 도시별
// fetchAvailableBlocks 병렬 + city-per-day 매핑으로 1-2분 추정.
// ─────────────────────────────────────────────────────────────────────

/**
 * 다도시 plan 에서 도시별 blocks 병렬 fetch.
 *
 * @param {object} adminDb
 * @param {string[]} cities — 정규화된 city key 목록 (예: ['seoul', 'busan'])
 * @param {string[]} dietPrefs — 사용자 dietary preferences
 * @returns {Promise<Array<{city: string, blocks: Array<object>, ok: boolean, error?: Error}>>}
 */
export async function fetchAvailableBlocksMultiCity(adminDb, cities, dietPrefs = [], opts = {}) {
  const results = await Promise.all(
    cities.map(async (city) => {
      try {
        const blocks = await fetchAvailableBlocks(adminDb, city, { ...opts, dietaryRequired: dietPrefs });
        return { city, blocks, ok: true };
      } catch (err) {
        console.warn(`[blockMode] fetchAvailableBlocksMultiCity failed for ${city}:`, err && err.message ? err.message : err);
        return { city, blocks: [], ok: false, error: err };
      }
    }),
  );
  return results;
}

/**
 * 다도시 block-mode 사용 가능 여부 판단.
 * 각 도시 최소 3 blocks + dietary 매칭 가능 검증.
 *
 * @param {Array<{city: string, blocks: Array<object>, ok: boolean}>} cityBlocksList
 * @param {string[]} dietPrefs
 * @returns {{eligible: boolean, reason: string}}
 */
export function shouldUseBlockModeMultiCity(cityBlocksList, dietPrefs = []) {
  const env = getBlockModeEnv();
  if (env === 'disabled') return { eligible: false, reason: 'env_disabled' };

  const dietCritical = dietPrefs.filter((d) => /halal|vegan|vegetarian/i.test(String(d || '')));

  for (const { city, blocks, ok } of cityBlocksList) {
    if (!ok || !Array.isArray(blocks) || blocks.length < 3) {
      return { eligible: false, reason: `insufficient_blocks_for_${city}:${ok ? blocks.length : 'fetch_failed'}` };
    }
    // dietary 사용자 시 도시별 매칭 block 최소 1개 검증 (SAFETY-CRITICAL CLAUDE.md J).
    if (dietCritical.length > 0) {
      const hasDietary = blocks.some((b) => {
        const opts = Array.isArray(b.dietary_options) ? b.dietary_options : [];
        return dietCritical.every((d) =>
          opts.some((o) => String(o).toLowerCase() === String(d).toLowerCase()),
        );
      });
      if (!hasDietary) {
        return { eligible: false, reason: `no_dietary_block_for_${city}` };
      }
    }
  }

  if (env === 'enabled') return { eligible: true, reason: 'env_enabled' };
  return { eligible: true, reason: 'auto_eligible' };
}

/**
 * 마지막 날 아침 가장 이른 열차로도 비행기를 놓치면 하루 먼저 옮긴다(전날 이동). 앞 도시의 하루뿐인 날은 옮기지 않는다 — 고른 도시가 사라진다.
 * @param {string[]} cityPerDay @param {{departureTime?: string, departureAirport?: string}} flight @returns {string[]}
 */
export function moveEarlierForFlight(cityPerDay, { departureTime, departureAirport } = {}) {
  const last = cityPerDay.length - 1;
  const flight = hhmmToMin(String(departureTime || ''));
  if (last < 1 || flight < 0 || !departureAirport || cityPerDay[last] === cityPerDay[last - 1]) return cityPerDay;
  const morningMove = FIRST_TRAIN_MIN + estimateAirportTransitMinFrom(cityPerDay[last - 1], departureAirport) <= flight - AIRPORT_ARRIVE_BEFORE_MIN;
  if (morningMove || cityPerDay.filter((c) => c === cityPerDay[last - 1]).length < 2) return cityPerDay;
  return cityPerDay.map((c, i) => (i === last - 1 ? cityPerDay[last] : c));
}

/**
 * 다도시 plan 의 city-per-day 매핑 계산.
 * userInput.perDayCity 가 있으면 우선 사용, 없으면 균등 분배 fallback.
 *
 * @param {string[]} cities — 순서 있는 도시 목록
 * @param {number} durationDays
 * @param {object|null} perDayCity — { 1: 'seoul', 2: 'seoul', 3: 'busan', ... } 명시 매핑
 * @returns {string[]} 길이 = durationDays, 각 day 의 city (1-indexed array[day-1])
 */
export function buildCityPerDay(cities, durationDays, perDayCity = null, bookends = null) {
  // planner-intent-v1 (2026-08-24): explicit entry/exit cities win over the even
  // split. The traveller marks these in the Wizard cycle precisely because the
  // pick ORDER isn't the visit order — a Seoul-then-Busan pick with a Seoul exit
  // used to produce a plan that ended in Busan, i.e. at the wrong airport.
  // 2026-08-24: bookends win even when perDayCity is also set — explicit
  // arrival/departure cities are the traveller's airport commitment, and a
  // per-day map that disagrees with them would silently strand the traveller
  // in the wrong city on the day they need to catch a flight.
  if (bookends && (bookends.arrivalCityKey || bookends.departureCityKey)) {
    const perDay = buildCityPerDayWithBookends(cities, durationDays, bookends);
    if (perDay.length === Number(durationDays)) return perDay;
  }
  if (perDayCity && typeof perDayCity === 'object') {
    const result = [];
    for (let d = 1; d <= durationDays; d++) {
      // P321 standing obligation: city 키 흐르는 모든 경로 normalizeRegionKey 필수.
      // perDayCity 값도 한/영/일/중 → 영문 cityKey 로 정규화 (기존 .toLowerCase() 만으론
      // 한글 '서울' 이 Firestore/cityBlocksList 영문 키 'seoul' 과 mismatch → daySchedule
      // available_blocks 빈 배열 + day_selections.city 한글 → 취미 pin 실패).
      // 현재 perDayCity 는 미wiring(dead input)=fallback 만 사용 → byte-identical.
      // 향후 per-day 도시 위저드 wiring 시 P321 재발 예방용 선제 하드닝. split('_')[0] = L1567 패턴 동일.
      const explicit = blockCityKey(perDayCity[d] || perDayCity[String(d)]);
      result.push(explicit || cities[0]);
    }
    return result;
  }
  // fallback: 균등 분배 (cities[0] = 전반, cities[1] = 후반, ...).
  // 예: 5-day [seoul, busan] → [seoul, seoul, busan, busan, busan]
  const result = [];
  const cityCount = cities.length;
  for (let d = 1; d <= durationDays; d++) {
    // (d-1) / durationDays 비율로 도시 인덱스 결정
    const idx = Math.min(Math.floor(((d - 1) / durationDays) * cityCount), cityCount - 1);
    result.push(cities[idx]);
  }
  return result;
}

/**
 * 다도시 Gemini block 선택 — 도시별 available blocks + city-per-day 매핑 전달.
 *
 * @param {Array<{city: string, blocks: Array<object>}>} cityBlocksList
 * @param {object} userInput — { durationDays, styles, special_request, dietPrefs, language, perDayCity? }
 * @param {object} geminiClient — { apiKey, model? }
 * @param {string[]} cityPerDay — buildCityPerDay 결과
 * @returns {Promise<{ day_selections: Array<{day:number, city:string, block_id:string, tweak_notes?:string}>, language: string }>}
 */
export async function selectBlocksMultiCity(cityBlocksList, userInput, geminiClient, cityPerDay) {
  if (!Array.isArray(cityBlocksList) || cityBlocksList.length === 0) {
    throw new Error('selectBlocksMultiCity: no cityBlocksList');
  }
  if (!geminiClient || !geminiClient.apiKey) {
    throw new Error('selectBlocksMultiCity: geminiClient.apiKey required');
  }

  const durationDays = Math.max(1, Math.min(14, Number(userInput.durationDays) || 1));
  const styles = Array.isArray(userInput.styles) ? userInput.styles : [];
  const language = String(userInput.language || 'en');
  const specialRequest = String(userInput.special_request || '').slice(0, 800);
  const dietPrefs = Array.isArray(userInput.dietPrefs) ? userInput.dietPrefs : [];

  // 도시별 block 카드 + city-per-day 일정 조합
  // PR-E: flag OFF → 카드 shape byte-identical. flag ON → block_type + activity 요약 추가.
  const activityEnabled = isActivityBlocksEnabled();
  const allValidIds = new Set();
  for (const { blocks } of cityBlocksList) blocks.forEach((b) => allValidIds.add(b.id));

  // day-schedule: day 번호 → 도시 + 해당 도시 available blocks
  // 2026-12-25: 그날 쉬는 곳이 든 코스는 그날 목록에서 뺀다(답은 expand 가 다시 확인).
  const hours = tripHours(userInput, (day) => cityPerDay[day - 1], cityPerDay.length);
  const isOpenOn = (block, day) => isCourseOpen(block, tripDate(userInput.startDate, day), hours(day));
  const daySchedule = cityPerDay.map((city, idx) => {
    const cityBlocks = cityBlocksList.find((c) => c.city === city)?.blocks || [];
    const { date, weekday } = dayCalendar(userInput.startDate, idx + 1, []) || {};
    return {
      day: idx + 1,
      city,
      ...(date ? { date, weekday } : {}),
      available_blocks: openCoursesFor(cityBlocks, date || null, hours(idx + 1)).map((b) => toBlockCard(b, activityEnabled)),
    };
  });

  const systemPrompt = buildBlockSelectionMultiCitySystemPrompt(language, { activityEnabled });
  const userMessage = JSON.stringify({
    duration_days: durationDays,
    styles,
    special_request: specialRequest || undefined,
    diet_preferences: dietPrefs.length > 0 ? dietPrefs : undefined,
    // planner-intent-v1 (2026-08-24): same traveller context the single-city
    // selector now gets — entry/exit cities matter most here.
    ...buildTravelerContextForBlocks(userInput),
    day_schedule: daySchedule,
  });

  // LLM 공급자 전환 (2026-10-13): 공용 어댑터. geminiClient.model 은 gemini 공급자에서만 의미.
  const model = createLlmModel({
    ...(geminiClient.model ? { model: geminiClient.model } : {}),
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 4000,
      responseMimeType: 'application/json',
    },
  }, { role: 'block', stage: 'block', apiKey: geminiClient.apiKey });

  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    systemInstruction: { role: 'system', parts: [{ text: systemPrompt }] },
  });

  // P278 (2026-05-29): cache instrumentation — multi-city block selection.
  // selectBlocksWithGemini 와 동일 패턴 (block_mode sleeper bug fix).
  const cacheMetadata = attachModelId((() => {
    const um = result?.response?.usageMetadata;
    if (!um) return { cached: 0, total: 0, output: 0 };
    return {
      cached: Number(um.cachedContentTokenCount) || 0,
      total: Number(um.promptTokenCount) || 0,
      output: Number(um.candidatesTokenCount) || 0,
    };
  })(), model.modelId);

  const raw = (result && result.response && typeof result.response.text === 'function')
    ? result.response.text().trim()
    : '';
  if (!raw) throw new Error('selectBlocksMultiCity: empty Gemini response');

  let parsed;
  try {
    parsed = repairAndParseJSON(raw);
  } catch (err) {
    throw new Error(`selectBlocksMultiCity: parse failed — ${err && err.message ? err.message : err}`);
  }

  const daySelections = Array.isArray(parsed?.day_selections) ? parsed.day_selections : [];

  // city-per-day 정합성 validator — 서울 day 에 부산 block 거부 (P167 city mismatch 가드).
  const blockCityMap = new Map();
  for (const { city, blocks } of cityBlocksList) {
    for (const b of blocks) blockCityMap.set(b.id, city);
  }

  const safe = [];
  for (let i = 1; i <= durationDays; i++) {
    const expectedCity = cityPerDay[i - 1];
    const existing = daySelections.find((d) => Number(d?.day) === i);
    let blockId = existing && existing.block_id ? String(existing.block_id) : '';

    // block ID 유효성 + city 정합성 검증
    const blockCity = blockCityMap.get(blockId);
    if (!blockId || !allValidIds.has(blockId) || (blockCity && blockCity !== expectedCity)) {
      // fallback: 해당 도시의 round-robin block
      const cityBlocks = cityBlocksList.find((c) => c.city === expectedCity)?.blocks || [];
      const fallback = cityBlocks[(i - 1) % Math.max(1, cityBlocks.length)];
      blockId = fallback ? fallback.id : (cityBlocksList[0]?.blocks[0]?.id || '');
    }

    safe.push({
      day: i,
      city: expectedCity,
      block_id: blockId,
      tweak_notes: typeof existing?.tweak_notes === 'string' ? existing.tweak_notes.slice(0, 400) : '',
    });
  }

  const blocksByDay = cityPerDay.map((city) =>
    cityBlocksList.find((entry) => entry.city === city)?.blocks || [],
  );
  return { day_selections: repairRepeatedBlockSelections(safe, blocksByDay, isOpenOn), language, cacheMetadata };
}

/**
 * 다도시 block-mode 전용 system prompt.
 *
 * PR-E: opts.activityEnabled=true 시 트레킹/러닝 day 배치 규칙 추가. OFF (default) → byte-identical.
 */
export function buildBlockSelectionMultiCitySystemPrompt(language = 'en', opts = {}) {
  const activityEnabled = !!opts.activityEnabled;
  const activityRules = activityEnabled
    ? `

## ACTIVITY BLOCKS (trekking / running_route)
Some available_blocks carry block_type "trekking" or "running_route" with an "activity" summary (difficulty, distance_km, elevation_gain_m, unsuitable_for). Treat these as physically demanding FULL-DAY blocks:
- A trekking block occupies the ENTIRE day — pick at most ONE activity block per day, never alongside a city_day block.
- NEVER place a trekking block on the arrival day (day 1) or the departure day (last day). Prefer a middle day in the relevant city.
- Only select an activity block when the user's styles (e.g. "Trekking", "Hallasan", "Running", "HangangRun") or special_request indicate it.
- difficulty / elevation / hazards / unsuitable_for are preserved downstream and shown to the user — do NOT hide them.`
    : '';
  return `You are CocoTrip's multi-city block selector — pick the best pre-curated day-blocks for each city in a multi-city trip.

## OUTPUT FORMAT — STRICT JSON ONLY
No markdown. No code blocks. No explanation. Pure JSON only.

{
  "day_selections": [
    {
      "day": 1,
      "city": "<must match the city given in day_schedule[day-1].city>",
      "block_id": "<one of day_schedule[day-1].available_blocks[].id>",
      "tweak_notes": "Optional 1-sentence note in ${language} (max 200 chars). Empty if not needed."
    }
  ]
}

## RULES
1. day_selections MUST contain EXACTLY duration_days entries. day = 1, 2, ..., duration_days.
2. city MUST exactly match day_schedule[day-1].city — do NOT swap cities between days.
3. block_id MUST be one of day_schedule[day-1].available_blocks[].id (city-specific list). NEVER use a block from a different city.
4. Prefer variety within each city — do NOT repeat the same block_id for the same city unless blocks run out.
5. Match user styles to block.best_for and block.theme.
6. Honor diet_preferences strictly — every selected block's dietary_options MUST cover all user dietary needs.
7. Day 1 should be standard intensity. Last day can be lighter for departure prep.${activityRules}
8. If companions is present, weigh block intensity/theme accordingly (e.g. "family" → avoid the most physically demanding blocks on non-activity days). If food_styles is present, prefer blocks whose best_for/theme match those cuisines when otherwise tied.
9. If recent_block_ids is present, treat it as a soft tie-breaker only: prioritize personal constraints, dietary needs, bookings, and schedule fit; avoid those blocks only when an equally suitable alternative exists.
10. day_schedule entries may carry date and weekday. available_blocks already leaves out blocks with a place closed on that date — a block missing from one day may still be listed on another.

## OUTPUT LANGUAGE
- tweak_notes text MUST be in language=${language}.
- city and block_id values are identifiers — copy them verbatim from day_schedule.`;
}

/**
 * 다도시 block 선택 결과를 itinerary.days[] 형식으로 변환.
 * 기존 expandBlocksToItinerary 의 다도시 변종.
 *
 * @param {{ day_selections: Array<{day,city,block_id,tweak_notes}> }} blockSelections
 * @param {Array<{city: string, blocks: Array<object>}>} cityBlocksList
 * @param {object} userInput
 * @returns {object} itinerary
 */
export function expandBlocksToItineraryMultiCity(blockSelections, cityBlocksList, userInput) {
  if (!blockSelections || !Array.isArray(blockSelections.day_selections)) {
    throw new Error('expandBlocksToItineraryMultiCity: invalid blockSelections');
  }

  // 전체 blockMap: id → block (도시 무관 조회용)
  const blockMap = new Map();
  for (const { blocks } of cityBlocksList) {
    for (const b of blocks) blockMap.set(b.id, b);
  }

  // P167 city mismatch 가드: 각 도시의 valid block IDs set
  const cityValidBlockIds = new Map();
  for (const { city, blocks } of cityBlocksList) {
    cityValidBlockIds.set(city, new Set(blocks.map((b) => b.id)));
  }

  const daySelections = openSelections(
    blockSelections.day_selections,
    (sel) => cityBlocksList.find((c) => String(c.city).toLowerCase() === String(sel.city || '').toLowerCase())?.blocks || [],
    userInput,
    (day) => blockSelections.day_selections[day - 1]?.city,
  );

  const language = String(userInput?.language || 'en');
  const dietPrefs = Array.isArray(userInput?.dietPrefs) ? userInput.dietPrefs : [];
  const dietCritical = dietPrefs.filter((d) => /halal|vegan|vegetarian/i.test(String(d || '')));
  const foodIndex = restaurantsForGuest(userInput?.foodIndex, guestTextOf(userInput));
  const recentFoodNames = new Set(Array.isArray(userInput?.recentFoodNames) ? userInput.recentFoodNames.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()).slice(0, 20) : []);
  const startDate = userInput?.startDate || null;
  const arrivalTime = String(userInput?.arrival_time || userInput?.arrivalTime || '');
  const departureTime = String(userInput?.departure_time || userInput?.departureTime || '');
  // P245 (2026-05-27): tour_start_time — multi-city block_mode 도 동일 룰 적용
  // (단도시 expandBlocksToItinerary 와 일관). default '09:00' (P239 architectural).
  const tourStartTimeRaw = String(userInput?.tour_start_time || userInput?.tourStartTime || '09:00');
  const tourStartTime = /^\d{1,2}:\d{2}$/.test(tourStartTimeRaw) ? tourStartTimeRaw : DEFAULT_DAY_START_HHMM;
  // #arrival-realtime/tour-end (2026-06-05, 운영자): 종료시간 cap + 도착 현실 계산용 공항 (loop 전 hoist).
  const tourEndTimeRaw = String(userInput?.tour_end_time || userInput?.tourEndTime || DEFAULT_TOUR_END_HHMM);
  const tourEndTime = /^\d{1,2}:\d{2}$/.test(tourEndTimeRaw) ? tourEndTimeRaw : DEFAULT_TOUR_END_HHMM;
  const mcArrivalAirport = String(userInput?.arrival_airport || '').trim();
  // 출국 공항도 loop 전 hoist — 출국일 컷·공항 stop 이 day loop 안에서 쓴다.
  // 미입력이면 입국 공항으로 왕복 가정(아래 departure_guide 폴백과 동일).
  const mcDepartureAirportHoisted = String(userInput?.departure_airport || mcArrivalAirport).trim();
  // P123 학습: hotelByCity Record 로 도시별 lodging 정합성 보장.
  const hotelByCity = (userInput?.hotelByCity && typeof userInput.hotelByCity === 'object' && !Array.isArray(userInput.hotelByCity))
    ? userInput.hotelByCity
    : {};
  // PR-E: 활동 블록(트레킹/러닝) day 수집 — SAFETY quality_warning 박제용 (단도시 expand 와 동일).
  const activityDays = [];
  // 중복 식당 방지 (2026-06-02 plan 4d214e83): plan 전체 배정 식당명 추적 (단도시 expand 와 동일).
  //   코스가 볼 곳으로 이미 가는 이름(시장 등)도 식당 후보로 다시 고르지 않는다 — 종단 중복 게이트에 막혔다.
  const usedFoodNames = new Set(daySelections.flatMap((sel) => blockMap.get(sel.block_id)?.stops || []).map((s) => String(s.name || '').trim()).filter(Boolean));
  // 2026-10-26 운영자 승인 휴식일 — 단도시 expand 와 같은 공통 판정(userInput.arrival_rest_day 우선, 없으면 요청 도시 키).
  //   Day1 블록 도시(dayCityKey)로 따로 계산하지 않는다 — 다도시에서 공통 판정과 갈리던 것. 1일 여행은 휴식일 없음.
  const totalDays = blockSelections.day_selections.length;
  const restFlag = totalDays > 1 && (typeof userInput?.arrival_rest_day === 'boolean'
    ? userInput.arrival_rest_day
    : arrivalRestDayInfo({ arrivalTime, arrivalAirport: mcArrivalAirport, cityKey: arrivalRestDayCityKey({ arrivalCity: userInput?.arrival_city, regions: userInput?.regions, area: userInput?.area }), tourEndTime }).rest);

  const hours = tripHours(userInput, (day) => blockSelections.day_selections[day - 1]?.city, daySelections.length);
  const days = [];
  for (const sel of daySelections) {
    const dayNum = Number(sel.day) || (days.length + 1);
    const date = tripDate(startDate, dayNum);
    const dayCityKey = String(sel.city || '').toLowerCase();
    let block = blockMap.get(sel.block_id);

    if (!block) {
      throw new Error(`expandBlocksToItineraryMultiCity: block_id not found: ${sel.block_id}`);
    }

    // P167 city mismatch 가드: 선택된 block 이 해당 day 의 도시와 일치하는지 재확인.
    // (selectBlocksMultiCity 에서 이미 검증했지만 이중 안전망).
    const validIds = cityValidBlockIds.get(dayCityKey);
    if (validIds && !validIds.has(sel.block_id)) {
      // wrong city block 박힘 → runtime error + fallback 대신 명시적 throw (운영자 alert 용).
      throw new Error(
        `expandBlocksToItineraryMultiCity: city mismatch — block "${sel.block_id}" ` +
        `does not belong to city "${dayCityKey}" (day ${dayNum})`,
      );
    }

    // start_time 결정 — P245 (2026-05-27): tour_start_time architectural fix.
    // 옛 룰 (arrival + 9h) 폐기 — 14:00 + 9h = 23:00 wrap → P159 새벽 stops cascade.
    // 신 룰: dayStart = max(tour_start_time, arrival_time + 60min) — buildPrompt/RouteAgent 와 일치.
    let dayStart = tourStartTime;
    let arrivalRestDay = false; // #tour-end: 야간 도착 → Day1 호텔 휴식 (단도시 expand 와 동일)
    const isFirstDay = dayNum === 1;
    const isLastDay = dayNum === blockSelections.day_selections.length;
    if (isFirstDay && arrivalTime && /^\d{1,2}:\d{2}$/.test(arrivalTime)) {
      // #arrival-realtime (2026-06-05, 운영자): 도착 + 입국수속(~90분) + 공항→권역 이동(공항별 추정).
      // 옛 '+60분' 비현실(입국심사+짐+세관+이동 2~3시간). 단도시 expandBlocksToItinerary 와 동일 룰.
      // 도시를 넘긴다 — 다도시는 Day 1 도시가 plan area 와 다를 수 있다(출국일과 같은 식).
      const readyMin = arrivalReadyMinutes(arrivalTime, mcArrivalAirport, dayCityKey || block.city);
      const tourStartMin = hhmmToMin(tourStartTime);
      const capMin = hhmmToMin(tourEndTime);
      const effMin = readyMin === null ? tourStartMin : Math.max(tourStartMin, readyMin);
      // 2026-10-26 운영자 승인 휴식일 정의(constants.arrivalRestDayInfo)와 통일 — 단도시 expand 와 같은 조건.
      if (effMin >= capMin || (totalDays > 1 && restFlag)) {
        dayStart = tourEndTime;
        arrivalRestDay = true;
      } else {
        dayStart = `${String(Math.floor(effMin / 60)).padStart(2, '0')}:${String(effMin % 60).padStart(2, '0')}`;
      }
    }

    // 2026-12-25: 바꿀 코스가 없던 날은 그날 못 가는 곳만 뺀다(하루가 비면 아래 assertDayUsable).
    if (!arrivalRestDay) block = withoutRepeatedSights(withoutClosedStops(block, date, hours(dayNum)), days);

    // stops expand (단도시 expandBlocksToItinerary 와 동일 로직)
    const stops = [];
    const departureMealRoles = new Map();
    const blockStops = Array.isArray(block.stops) ? block.stops : [];
    // 2026-12-25: 여는 시각·마지막 입장·밥때에 맞춰 순서와 시각을 다시 놓는다(고칠 것이 없으면 그대로).
    //   도착이 늦은 날의 끼니는 기존 첫날 규칙(rescueFirstDayMeal·RouteAgent)이 놓으므로 여기서는 여는 시각만 본다.
    const fittedStops = arrivalRestDay ? blockStops : fitCourseToDay(blockStops, {
      date,
      dayStartMin: hhmmToMin(dayStart),
      tourEndMin: hhmmToMin(tourEndTime),
      deadlineMin: isLastDay && /^\d{1,2}:\d{2}$/.test(departureTime)
        ? departureActivityDeadlineMin(hhmmToMin(departureTime), mcDepartureAirportHoisted, dayCityKey || block.city) : null,
      placeMeals: (block.block_type || 'city_day') === 'city_day' && dayStart === tourStartTime,
      earlyMeal: isLastDay && days.length > 0 && dietCritical.length > 0 && hhmmToMin(departureTime) >= 17 * 60,
      movesCity: days.length > 0 && days[days.length - 1].city !== (dayCityKey || block.city),
    });
    // 2026-06-10: 식당 placeholder 근접 앵커 — 단도시 expandBlocksToItinerary 와 동일.
    //   다도시(서울+부산 등)는 본 함수를 타므로 여기에도 적용해야 식당이 동선 위에 온다
    //   (단도시만 고치고 누락 시 다도시 plan 식당 여전히 도시 전체 1등=먼 식당. plan 550fb532 Day3).
    let lastAnchorLat = null;
    let lastAnchorLng = null;
    const todayFoodNames = new Set(); // 2026-10-24 재방문 정책 — 단도시와 동일(하루 단위 사용 식당)
    for (const bs of fittedStops) {
      const offsetMin = Number(bs.start_time_offset_min) || 0;
      const startTime = addMinutesToHHMM(dayStart, offsetMin) || dayStart;

      let resolvedName = bs.name || '';
      let resolvedDisplay = (bs.name_i18n && bs.name_i18n[language]) || resolvedName;
      let resolvedAddress = bs.address || '';
      let resolvedCoord = stopCoord(bs);
      let verified = false;
      let dietaryTags = Array.isArray(bs.preferred_dietary) ? bs.preferred_dietary.slice() : [];
      let dietaryEvidence = null; // 단도시와 동일 — 등급 증거는 verified 와 분리해 전파.
      let revisit = false;

      if (bs.placeholder && !resolvedName) {
        // 앵커 주입: placeholder 좌표 없으면 직전 명소 좌표로 근접 매칭 활성화 (단도시와 동일).
        const _phLat = Number(bs.lat);
        const _phHasOwn = Number.isFinite(_phLat) && _phLat !== 0;
        const anchorBs = (!_phHasOwn && lastAnchorLat != null)
          ? { ...bs, lat: lastAnchorLat, lng: lastAnchorLng }
          : bs;
        const matched = matchFoodPlaceholder(anchorBs, foodIndex, dayCityKey, dietPrefs, usedFoodNames, recentFoodNames, todayFoodNames);
        if (matched) {
          resolvedName = matched.name || matched.name_ko || matched.display_name || '';
          resolvedDisplay = matched.display_name || matched.name_en || resolvedName;
          resolvedAddress = matched.address || resolvedAddress;
          resolvedCoord = stopCoord(matched) || resolvedCoord;
          verified = true;
          revisit = matched.revisit === true;
          if (resolvedName) { usedFoodNames.add(String(resolvedName).trim()); todayFoodNames.add(String(resolvedName).trim()); }
          // SAFETY (단도시 L868 정합): 매칭 식당의 dietary 태그를 dietaryTagsOf(r.tag 문자열 +
          //   r.dietary_tags 배열 정규화)로 전파. 이전엔 matched.dietary_tags(배열)만 읽어
          //   프로덕션(r.tag=문자열)에선 항상 undefined → halal/vegan 검증태그가 stop 에 미전파.
          const mTags = dietaryTagsOf(matched);
          if (mTags.length) dietaryTags = mTags;
          if (Array.isArray(matched.dietary_evidence) && matched.dietary_evidence.length > 0) {
            dietaryEvidence = matched.dietary_evidence;
          }
        } else if (dietCritical.length > 0) {
          const err = new Error(
            `Block-mode multi-city unable to satisfy dietary (${dietCritical.join(', ')}) ` +
            `for placeholder "${bs.placeholder}" in city "${dayCityKey}" day ${dayNum}. Legacy fallback.`,
          );
          err.code = 'BLOCK_MODE_DIETARY_UNSATISFIED';
          err.statusCode = 422;
          throw err;
        } else {
          // P281 (2026-05-29) 다도시 적용 (2026-06-02 plan 4d214e83): 단도시 expandBlocksToItinerary
          //   와 동일 — 행정 주소("서울특별시 종로구 가회동")를 stop.name 으로 직접 노출 금지.
          //   "[추천 venue - <지역명>]" 명시 placeholder text 로 사용자 혼란 차단.
          const placeholderType = bs.placeholder || 'venue';
          const addrShort = String(bs.address || dayCityKey || '').split(' ').slice(0, 2).join(' ') || dayCityKey;
          resolvedName = `[추천 ${placeholderType} - ${addrShort}]`;
          resolvedDisplay = resolvedName;
        }
      }

      // 다음 food placeholder 앵커용 — 좌표 있는 명소면 기억 (단도시와 동일).
      const _bsLat = Number(bs.lat);
      const _bsLng = Number(bs.lng);
      if (Number.isFinite(_bsLat) && Number.isFinite(_bsLng) && (_bsLat !== 0 || _bsLng !== 0)) {
        lastAnchorLat = _bsLat;
        lastAnchorLng = _bsLng;
      }

      stops.push({
        order: bs.order,
        start_time: startTime,
        name: resolvedName || '',
        display_name: resolvedDisplay || resolvedName || '',
        category: bs.category || 'culture',
        address: resolvedAddress || '',
        ...(resolvedCoord ? { lat: resolvedCoord[0], lng: resolvedCoord[1] } : {}),
        stay_min: Number(bs.stay_min) || 0,
        entry_fee_krw: Number(bs.entry_fee_krw) || 0,
        entry_fee_note: bs.entry_fee_note || undefined,
        reservation_required: !!bs.reservation_required,
        local_tag: bs.local_tag || '',
        tip: appendDietaryEvidenceTip((bs.tips_i18n && bs.tips_i18n[language]) || bs.tip || '', dietaryEvidence, language),
        verified,
        dietary_tags: dietaryTags.length > 0 ? dietaryTags : undefined,
        dietary_evidence: dietaryEvidence || undefined,
        ...(revisit ? { revisit: true } : {}), // 2026-10-24 재방문 표시 — 단도시와 동일
        personalization_reasoning: sel.tweak_notes
          ? sel.tweak_notes
          : `Pre-curated ${block.zone} block — ${block.theme}`,
        source_block_id: block.id,
      });
      const departureRole = /^verified_(lunch|dinner|cafe|breakfast)$/.exec(String(bs.placeholder || ''))?.[1];
      if (departureRole) departureMealRoles.set(stops[stops.length - 1], departureRole);
      // 길찾기가 카페를 끼니로 세지 않게 알린다 — 17시가 넘은 카페가 저녁 자리를 차지했다(저장 전에 지운다).
      if (departureRole === 'cafe') stops[stops.length - 1]._blockMealRole = 'cafe';
    }

    const departureMealMeta = exemptImpossibleDepartureMeals(stops, departureMealContext(userInput, dayCityKey || block.city, totalDays), departureMealRoles);

    // 일별 tour_end_time cap + Day1(도착일) late-arrival 새벽 cutoff + 휴식일 (2026-06-05 운영자: 종료시간
    //   정확 설정 / 2026-06-02 plan 4d214e83 새벽 cascade 신고 20:29 도착→02:16 북촌). 모든 날 tour_end_time
    //   (기본 21:00) 초과 관광 stop trim. 도착일은 새벽 stop·휴식일(arrivalRestDay) 관광 0. tail-pop 아닌
    //   filter — trailing lodging 에 보호된 초과 관광도 trim (prod 9f9f37a1 lesson). 단도시 expand 와 동일 룰.
    {
      const toMin = (hhmm) => { const mm = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return mm ? (+mm[1]) * 60 + (+mm[2]) : -1; };
      const capMin = toMin(tourEndTime);
      const dayStartMin = toMin(dayStart);
      const isProtected = (s) => s.category === 'lodging' || s.category === 'airport' || s.category === 'travel';
      const orig = stops.slice();
      const capKeeps = (s) => {
        const m = toMin(s.start_time);
        if (m < 0) return true;
        const pastMidnight = dayStartMin >= 0 && m < dayStartMin;
        return !(pastMidnight || m > capMin);
      };
      // PR2: 단도시 expand 와 같은 첫날 식사 유지(rescueFirstDayMeal).
      const d1Roles = isFirstDay && !arrivalRestDay ? keptMealRoles(orig, capKeeps) : null;
      const kept = orig.filter((s) => {
        if (isProtected(s)) return true;
        if (arrivalRestDay) return false;
        if (capKeeps(s)) return true;
        const m = toMin(s.start_time);
        return !!d1Roles && rescueFirstDayMeal(s, m, dayStartMin >= 0 && m < dayStartMin, dayStartMin, capMin, d1Roles);
      });
      stops.length = 0;
      // 🔴 2026-08-07 (#1229 후속): 단도시(1256)만 고치고 여기는 옛 무조건 폴백이 남아
      //   도착 휴식일에 관광 stop 이 부활했다 — zone_courses 128개 전부 stops[0]=명소라
      //   21:00 도착 손님에게 21:00 관광이 남는다. 휴식일은 관광 0
      //   (숙소 bookend 는 planPersister 가 뒤에 합성한다).
      if (kept.length) stops.push(...kept);
      else if (!arrivalRestDay) stops.push(...orig.slice(0, 1)); // 휴식일 아닐 때만 anchor 보존
    }

    // departure day: 항공기 출발 시각 컷 + 공항 stop (단일 도시 경로와 같은 헬퍼)
    if (isLastDay) {
      // day.city 와 같은 식(아래 city: dayCityKey || block.city)
      applyDepartureDayFlightCap(
        stops, departureTime, mcDepartureAirportHoisted, language, dayCityKey || block.city,
      );
    }

    // P123 학습: hotelByCity[dayCityKey] 우선 사용 → day.lodging 정합성.
    // planPersister.backfillDayLodging 가 stops[] 의 lodging 으로 채우나,
    // hotelByCity 가 있으면 해당 도시 호텔을 hint 로 남겨둠.
    const lodgingHint = hotelByCity[dayCityKey] || hotelByCity[block.city] || undefined;

    // PR-E SAFETY: 트레킹/러닝 블록이면 난이도/체력/hazards/부적합 대상 보존 (단도시 expand 와 동일).
    if (!arrivalRestDay) assertDayUsable(stops, dayNum, blockMap.get(sel.block_id), date, hours(dayNum), isFirstDay || isLastDay);
    const dayActivityMeta = buildActivityMeta(block);
    if (dayActivityMeta) activityDays.push({ day: dayNum, activity_type: dayActivityMeta.activity_type, difficulty: dayActivityMeta.difficulty });

    days.push({
      day: dayNum,
      date: startDate ? offsetDate(startDate, dayNum - 1) : undefined,
      theme: (block.theme_i18n && block.theme_i18n[language]) || block.theme || `Day ${dayNum}`,
      city: dayCityKey || block.city,
      lodging: lodgingHint ? { name: lodgingHint } : undefined,
      stops,
      ...departureMealMeta,
      source_block_id: block.id,
      source_block_zone: block.zone,
      source_block_intensity: block.intensity,
      tweak_notes: sel.tweak_notes || '',
      // PR-E SAFETY: 활동 블록 day 에만 존재 (city_day day 는 생략 → byte-identical).
      ...(dayActivityMeta ? { activity_meta: dayActivityMeta } : {}),
    });
  }

  const cityList = [...new Set(blockSelections.day_selections.map((s) => s.city))].join('/');
  // P271 (2026-05-28): 다도시 expand 도 arrival_guide / departure_guide / daily_budget_summary minimal default.
  // mcArrivalAirport 는 위(loop 전)에서 hoist 됨 (#arrival-realtime).
  const mcDepartureAirport = mcDepartureAirportHoisted;
  const mcItinerary = {
    tour_title: `Pre-curated ${cityList} ${days.length}-day plan`,
    days,
    planner_pipeline: 'block_mode',
  };
  if (mcArrivalAirport && mcArrivalAirport.toLowerCase() !== 'already_in_korea') {
    mcItinerary.arrival_guide = { airport: mcArrivalAirport };
  }
  if (mcDepartureAirport && mcDepartureAirport.toLowerCase() !== 'already_in_korea') {
    mcItinerary.departure_guide = { airport: mcDepartureAirport };
  }
  // PR-E SAFETY: 활동 블록(트레킹/러닝) day 포함 시 박제 — 난이도/체력 표기 의무 (단도시 expand 와 동일).
  if (activityDays.length > 0) {
    mcItinerary.quality_warnings = mcItinerary.quality_warnings || [];
    mcItinerary.quality_warnings.push({
      kind: 'block_mode_activity_day',
      type: 'block_mode_activity_day',
      severity: 'info',
      count: activityDays.length,
      days: activityDays,
      message: `PR-E: 활동 블록(트레킹/러닝) ${activityDays.length}개 day 편입. 난이도·체력·hazards·부적합 대상은 day.activity_meta 에 보존 (SAFETY 표기 의무).`,
    });
  }
  // P300/B2 필드명 통일 (#10): 단도시 skeleton(L1046-1051)과 동일하게 meals_krw/entry_fees_krw 사용.
  //   기존 food_krw/activity_krw 는 BudgetTable.tsx 가 안 읽어 예산표 0원. selfHealDailyBudget 가 덮어씀.
  //   [#2 HIGH] 다도시 skeleton 의 transport_krw:0 도 self-heal 이 day.intercity_transit.est_fare_krw×pax 로 보정
  //   (all-zero rows → rootValid=false → 재생성). KTX 예산은 selfHealDailyBudget SSOT 한 곳에서만 채운다.
  mcItinerary.daily_budget_summary = days.map((d) => ({
    day: d.day,
    transport_krw: 0,
    entry_fees_krw: 0,
    meals_krw: 0,
    total_krw: 0,
  }));
  return mcItinerary;
}

/**
 * 다도시 block-mode pipeline 전체 (runBlockModePipeline 의 다도시 변종).
 *
 * @param {object} args
 * @param {object} args.adminDb
 * @param {string[]} args.cities — 정규화된 city key 목록
 * @param {object} args.userInput
 * @param {object} args.geminiClient
 * @returns {Promise<{itinerary: object, eligible: true, blocks_used: string[]}>}
 */
export async function runBlockModeMultiCity({ adminDb, cities, userInput, geminiClient }) {
  if (!adminDb) throw new Error('runBlockModeMultiCity: adminDb required');
  if (!Array.isArray(cities) || cities.length < 2) {
    throw new Error('runBlockModeMultiCity: cities must have >= 2 items');
  }

  const dietPrefs = Array.isArray(userInput.dietPrefs) ? userInput.dietPrefs : [];
  const cityBlocksList = await fetchAvailableBlocksMultiCity(adminDb, cities, dietPrefs, { mobility: userInput.mobility, guestText: guestTextOf(userInput) });
  const elig = shouldUseBlockModeMultiCity(cityBlocksList, dietPrefs);
  if (!elig.eligible) {
    const err = new Error(`block-mode multi-city ineligible: ${elig.reason}`);
    err.code = 'BLOCK_MODE_INELIGIBLE';
    err.reason = elig.reason;
    throw err;
  }

  const durationDays = Math.max(1, Math.min(14, Number(userInput.durationDays) || 1));
  // 2026-11-18: no exit city marked → the departure airport's city closes the trip (ICN out = end in Seoul).
  const cityPerDay = moveEarlierForFlight(buildCityPerDay(cities, durationDays, userInput.perDayCity || null, bookendsWithDepartureAirport(cities, {
    // planner-intent-v1: normalizeRegionKey — '부산' 같은 현지어 입력도 영문 cityKey 와 맞춘다 (P321).
    arrivalCityKey: blockCityKey(userInput.arrival_city),
    departureCityKey: blockCityKey(userInput.departure_city),
  }, userInput.departure_airport || userInput.arrival_airport)), {
    departureTime: userInput.departure_time || userInput.departureTime, departureAirport: userInput.departure_airport || userInput.arrival_airport,
  });

  const selections = await selectBlocksMultiCity(cityBlocksList, userInput, geminiClient, cityPerDay);
  // (2026-06-03) 선택한 취미 = 전용 day 보장 (flag OFF 기본 = no-op). 도시별 후보에서 매칭 → city 정합 가드 통과.
  pinActivityDays(selections, (cityKey) => (cityBlocksList.find((c) => String(c.city).toLowerCase() === cityKey)?.blocks || []), userInput);
  const itinerary = assertSavable(expandBlocksToItineraryMultiCity(selections, cityBlocksList, userInput), userInput);
  // P278 (2026-05-29): multi-city block_mode cache_metadata attach (P266 chain layer 1 호환).
  if (selections.cacheMetadata) {
    itinerary._cache_metadata = selections.cacheMetadata;
    recordBlockUsage(selections.cacheMetadata, selections.cacheMetadata.modelId);
  }

  return {
    itinerary,
    eligible: true,
    blocks_used: itinerary.days.map((d) => d.source_block_id), // 쉬는 날 때문에 바뀐 코스까지 반영
  };
}

/**
 * Branch helper — ai-planner-full.js 의 길이 lock (800 lines) 보호용 컨비니언스 wrapper.
 *
 * shouldUseBlockMode 사전 check 없이 직접 호출 — runBlockModePipeline 내부 elig 체크에 위임.
 * env='disabled' 이면 result.skipped=true 반환 (legacy path 사용 안내).
 * env='enabled' + 실패 시 throw — 운영자가 명시적으로 강제했으므로 fail-fast.
 * env='auto' + 실패 시 result.skipped=true + result.error 반환 (legacy path 폴백).
 *
 * P167 (2026-05-23): 다도시 regions.length >= 2 지원 추가.
 * 기존 `multi_city_not_supported` 분기 제거 — 운영자 PR #514/#518 의 zone block 18+
 * 이 다도시 plan 에서도 활용됨. 단도시 흐름 backward-compat 100% 보장.
 *
 * @param {object} args
 * @param {object} args.adminDb
 * @param {string[]} args.regions — body.regions (다도시 지원)
 * @param {string} args.area — 단도시 fallback
 * @param {object} args.userInput — runBlockModePipeline 동일 spec + foodIndex
 * @param {string} args.apiKey
 * @returns {Promise<{skipped: true, reason: string} | {skipped: false, itinerary: object, blocks_used: string[]}>}
 */
export async function tryRunBlockMode({ adminDb, regions, area, userInput, apiKey, foodIndex }) {
  const env = getBlockModeEnv();
  if (env === 'disabled') return { skipped: true, reason: 'env_disabled' };

  // P167+P321: regions 정규화 — 도시 key 추출 (예: 'seoul_city' → 'seoul', '서울' → 'seoul').
  // P321 (2026-05-31): normalizeRegionKey 로 한/영/일/중 → 영문 cityKey. 기존 .toLowerCase() 만으론
  // 한국어 regions(['서울','부산'])가 Firestore zone_courses 영문 키('seoul')와 mismatch → 블록 0건
  // → block_mode silent legacy 폴백 (ko/ja/zh 다도시 사용자 100% 영향 = 5일+ 느림 직접 원인).
  // 영문/unmapped 는 그대로 반환 → en 사용자 동작 불변(회귀 0). split('_')[0] 로 area-key 선처리.
  const cities = Array.isArray(regions) && regions.length > 0
    ? regions.map((r) => blockCityKey(r)).filter(Boolean)
    : [blockCityKey(area)].filter(Boolean);

  if (cities.length === 0) return { skipped: true, reason: 'no_city' };

  // ── 단도시: 기존 runBlockModePipeline (backward-compat 100%) ─────────────
  if (cities.length === 1) {
    const city = cities[0];
    try {
      const blockOut = await runBlockModePipeline({
        adminDb,
        city,
        userInput: { ...userInput, foodIndex, area: city },
        geminiClient: { apiKey },
      });
      markReturnToAirport(blockOut.itinerary, userInput); // B-15: 출국일 공항 메타 (Gemini 파이프라인 스킵 보완)
      return {
        skipped: false,
        itinerary: blockOut.itinerary,
        blocks_used: blockOut.blocks_used,
      };
    } catch (err) {
      const code = err && err.code ? err.code : 'BLOCK_MODE_UNKNOWN';
      if (env === 'enabled') throw err;
      return { skipped: true, reason: code, error: err };
    }
  }

  // ── 다도시: P167 신규 분기 ────────────────────────────────────────────────
  try {
    const blockOut = await runBlockModeMultiCity({
      adminDb,
      cities,
      userInput: { ...userInput, foodIndex },
      geminiClient: { apiKey },
    });
    markReturnToAirport(blockOut.itinerary, userInput); // B-15: 출국일 공항 메타 (Gemini 파이프라인 스킵 보완)
    return {
      skipped: false,
      itinerary: blockOut.itinerary,
      blocks_used: blockOut.blocks_used,
    };
  } catch (err) {
    const code = err && err.code ? err.code : 'BLOCK_MODE_UNKNOWN';
    console.warn(`[blockMode] multi-city block-mode failed (${code}) — falling back to legacy:`, err && err.message ? err.message : err);
    if (env === 'enabled') throw err;
    return { skipped: true, reason: code, error: err };
  }
}
