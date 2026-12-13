/**
 * mustVisitPlaces.ts — "꼭 갈 곳" 자료 모양·걸러내기·식이 낱말 판정, 화면 쪽 (1차 A3, 2026-12-09).
 *
 * 서버 짝: api/_shared/mustVisitPlaces.js (api/ ↔ src/ 는 서로 가져다 쓰지 않는다 —
 * tests/unit/must-visit-sanitize.test.ts·must-visit-diet-status.test.ts 가 두 쪽 결과가 같은지 잠근다. 고치면 둘 다).
 *
 * - sanitizeMustVisitPlaces 는 절대 던지지 않는다. 결과는 9칸(글자 또는 유한한 숫자)뿐 — 식이 근거 칸은 없다.
 * - 식이 판정에는 경고를 빼는 인자가 없다(장소·식이 둘뿐). 1차에는 "확인됨"이 없다 — 우리 자료 식당도 노란 줄.
 *   카드·확인 화면·일정 칸 세 곳이 모두 이 함수 하나를 같은 입력(9칸 + 식이)으로 부른다.
 */

export type MustVisitSource = 'our_data' | 'naver' | 'google_link';

export interface MustVisitPlace {
  id: string;
  name: string;
  nameKo: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
  city: string;
  source: MustVisitSource;
}

export type MustVisitFoodKind = 'food' | 'not_food' | 'unknown';
export type MustVisitDietStatus = 'none' | 'unverified' | 'conflict';

export const MUST_VISIT_LIMITS = Object.freeze({
  maxPlaces: 5, id: 80, name: 120, nameKo: 120, category: 40, address: 200, city: 60,
  latMin: 33, latMax: 39, lngMin: 124, lngMax: 132,
});
export const MUST_VISIT_SOURCES: readonly MustVisitSource[] = Object.freeze(['our_data', 'naver', 'google_link'] as const);

/** 줄바꿈·제어 글자 → 빈칸, 빈칸 하나로, 상한에서 자르고 잘린 이모지 반쪽은 지운다. 글자가 아니면 빈 글자. */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    // eslint-disable-next-line no-control-regex -- 제어 글자를 지우는 것이 목적
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ') // 줄 구분 글자(U+2028·2029)는 다음 줄 \s 가 지운다
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '');
}

const isCoord = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function sanitizeOne(item: unknown): MustVisitPlace | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const L = MUST_VISIT_LIMITS;
  const rec = item as Record<string, unknown>;
  const { lat, lng, source } = rec;
  if (!isCoord(lat, L.latMin, L.latMax) || !isCoord(lng, L.lngMin, L.lngMax)) return null;
  if (!(MUST_VISIT_SOURCES as readonly unknown[]).includes(source)) return null;
  const name = cleanText(rec.name, L.name);
  if (!name) return null;
  const src = source as MustVisitSource;
  return {
    id: cleanText(rec.id, L.id) || `${src}:${lat},${lng}`.slice(0, L.id),
    name,
    nameKo: cleanText(rec.nameKo, L.nameKo),
    category: cleanText(rec.category, L.category),
    address: cleanText(rec.address, L.address),
    lat,
    lng,
    city: cleanText(rec.city, L.city),
    source: src,
  };
}

export function sanitizeMustVisitPlaces(raw: unknown): MustVisitPlace[] {
  try {
    if (!Array.isArray(raw)) return [];
    const out: MustVisitPlace[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (out.length >= MUST_VISIT_LIMITS.maxPlaces) break;
      let p: MustVisitPlace | null = null;
      try { p = sanitizeOne(item); } catch { p = null; }
      if (!p) continue;
      const byId = `id:${p.id}`;
      const byNameAt = `at:${p.name.toLowerCase().replace(/\s+/g, '')}@${p.lat},${p.lng}`;
      if (seen.has(byId) || seen.has(byNameAt)) continue;
      seen.add(byId);
      seen.add(byNameAt);
      out.push(p);
    }
    return out;
  } catch {
    return [];
  }
}

// ── 먹는 곳인지 ────────────────────────────────────────────────────────────
const FOOD_CATEGORY_RE = /^(음식점|한식|중식|일식|양식|분식|카페|디저트|베이커리|술집|패스트푸드|뷔페|치킨|피자)/;
const FOOD_NAME_RE = /식당|맛집|카페|cafe|coffee|bakery|restaurant/i;
// 먹으러 가는 곳일 수 있는 분류·이름 → not_food 로 치지 않는다(unknown = 식이 손님에게 노란 줄).
//   시장(광장시장, 07a 바) + 우리 관광 자료의 food_street·nightlife·night_market 테마(분류 "관광명소>food_street" 꼴,
//   linkPlaceMatch) + 먹자골목·포차 같은 이름(검토 09 꼭 1: "장충동 족발골목"이 관광명소라 할랄 줄이 사라졌다).
const MAYBE_FOOD_RE = /시장|market|food|nightlife|먹자|먹거리|포차|포장마차/i;
const NOT_FOOD_CATEGORY_RE = /관광|명소|공원|박물관|궁궐|쇼핑|숙박|호텔|전시|미술관|도서관/;

type PlaceLike = Partial<Pick<MustVisitPlace, 'id' | 'name' | 'nameKo' | 'category' | 'source'>> | null | undefined;

export function mustVisitFoodKind(place: PlaceLike): MustVisitFoodKind {
  const p: NonNullable<PlaceLike> = place && typeof place === 'object' ? place : {};
  const category = String(p.category || '').trim();
  const names = `${p.name || ''} ${p.nameKo || ''}`;
  if (p.source === 'our_data' && String(p.id || '').startsWith('food:')) return 'food';
  if (FOOD_CATEGORY_RE.test(category) || FOOD_NAME_RE.test(names)) return 'food';
  if (MAYBE_FOOD_RE.test(`${category} ${names}`)) return 'unknown';
  if (NOT_FOOD_CATEGORY_RE.test(category)) return 'not_food';
  return 'unknown';
}

// ── 식이 충돌 낱말 ─────────────────────────────────────────────────────────
// api/_ai_core/responseValidator.js:109-114 stripNegatedConflicts 를 그대로 옮겨 적음. 2차에서 하나로 모은다.
function stripNegatedConflicts(hayLow: string): string {
  return hayLow
    .replace(/\b(?:no|without|non|zero|never\s+(?:serves?|uses?d?)?|free\s+(?:of|from)|contains?\s+no)[\s-]*(?:any\s+)?(?:pork|beef|chicken|fish|seafood|meat)\b/gi, ' ')
    .replace(/\b(?:pork|beef|chicken|fish|seafood|meat)[\s-]?free\b/gi, ' ')
    .replace(/(?:돼지(?:고기)?|소고기|닭(?:고기)?|생선|해산물|고기)\s*(?:없|무\b|안\s*(?:씀|들어|사용))[가-힣]*/g, ' ');
}

// 한글·긴 영어 낱말 = 글자 포함(Porkbelly, Steakhouse 도 걸린다). 짧은 영어 낱말만 낱말 경계(Republic·Public·Steel·Scrabble 은 안 걸린다).
const wordRe = (words: string[]) => new RegExp(`\\b(?:${words.join('|')})\\b`, 'i');
const HALAL_CONTAINS = [
  '돼지', '삼겹', '족발', '보쌈', '순대', '돈까스', '돈가스', '술집', '주점', '포차', '호프', '이자카야', '펍', '와인바', '칵테일', '맥주',
  'pork', 'bacon', 'izakaya', 'brewery', 'wine bar', 'cocktail',
];
const HALAL_WORD_RE = wordRe(['pub']);
const VEG_CONTAINS = [
  '갈비', '삼겹', '정육', '스테이크', '바베큐', '바비큐', '치킨', '횟집', '회센터', '초밥', '스시', '곱창', '막창', '족발', '보쌈', '순대',
  '돼지', '소고기', '한우', '양고기', '닭', '오리고기', '생선', '해산물', '새우', '오징어', '문어', '장어', '게장',
  'beef', 'chicken', 'pork', 'fish', 'seafood', 'lamb', 'mutton', 'shrimp', 'squid', 'octopus', 'steak', 'barbecue', 'sushi', 'bacon',
];
const VEG_MEAT_RE = /고기(?![리동])/; // 고기리막국수·고기동 = 땅 이름
const VEG_WORD_RE = wordRe(['duck', 'eel', 'crab', 'bbq']);

const hasAny = (hay: string, list: string[]) => list.some((w) => hay.includes(w));

/** diets = dietPrefs + dietaryRestrictions. 인자는 이 둘뿐이다 — 경고를 빼는 인자를 만들지 않는다. */
// `diets` 는 dietPrefs + dietaryRestrictions(글자 배열). 글자 하나를 넘기는 실수는 빌드에서 잡히게 좁혀 둔다.
export function mustVisitDietStatus(place: PlaceLike, diets: readonly string[] | null | undefined): MustVisitDietStatus {
  const list = Array.isArray(diets) ? diets.map((d) => String(d)) : [];
  const halal = list.some((d) => /halal/i.test(d));
  const vegan = list.some((d) => /vegan/i.test(d));
  const vegetarian = list.some((d) => /vegetarian/i.test(d));
  if (!halal && !vegan && !vegetarian) return 'none';
  const p: NonNullable<PlaceLike> = place && typeof place === 'object' ? place : {};
  const hay = stripNegatedConflicts(`${p.name || ''} ${p.nameKo || ''} ${p.category || ''}`.toLowerCase());
  const clash = (halal && (hasAny(hay, HALAL_CONTAINS) || HALAL_WORD_RE.test(hay)))
    || ((vegan || vegetarian) && (hasAny(hay, VEG_CONTAINS) || VEG_MEAT_RE.test(hay) || VEG_WORD_RE.test(hay)));
  // 먹는 곳이 아니라고 본 곳이라도 이름·분류에 충돌 낱말이 있으면 조용히 넘기지 않는다(노란 줄) — 분류를 잘못 봐도
  // 줄은 남는다. [넣기]를 막는 것은 먹는 곳·모르는 곳뿐이다.
  if (mustVisitFoodKind(place) === 'not_food') return clash ? 'unverified' : 'none';
  return clash ? 'conflict' : 'unverified';
}
