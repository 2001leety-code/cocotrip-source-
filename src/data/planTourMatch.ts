// AI 플래너 코스 자동 감지. 플랜 화면만 쓴다. charterPricing.ts 는 첫 화면 묶음에 들어가므로 여기로 나눴다(2026-12-24).
import spec from './pricing_spec.json';
import { DAILY_TOUR_PRICES, type DailyTourEntry } from './charterPricing';

const CHARTER_TOUR_KEYS_BY_REGION: Record<string, string[]> = {
  seoul: ['seoul-city', 'seoul-suburb', 'dmz', 'gangwon', 'ski-resort'],
  busan: ['busan-day'],
  gyeongju: ['gyeongju-jeonju'],
  jeonju: ['gyeongju-jeonju'],
  gangneung: ['gangwon'],
  jeju: [],
};

// 2026-12-24 에 곳마다 나눈 묶음(강원·스키·경주/전주). 이 낱말이 맞으면 값이 하나가 아니다 → 추천은 하되 값은 비운다(pricing null).
//   서버 문의 견적(api/_shared/inquiry-quote.js)도 같은 표를 읽는다.
const PLAN_TOUR_GROUPS = Object.entries(spec.plan_tour_groups)
  .filter((entry): entry is [string, { cards: string[]; keywords: string[] }] => typeof entry[1] !== 'string');

/** 묶음이면 나뉜 카드들, 아니면 그 카드 하나. */
export function tourCardsForPlanKey(key: string): string[] {
  const group = PLAN_TOUR_GROUPS.find(([groupKey]) => groupKey === key);
  return group ? group[1].cards : [key];
}

// 나누기 전과 같은 순서 — 묶음은 gyeongju-jeonju 카드 자리에 들어간다(새 카드는 낱말이 없어 걸리지 않는다).
type PlanCandidate = { key: string; keywords: string[]; pricing: DailyTourEntry | null; rank: number };
const PLAN_CANDIDATES = Object.entries(DAILY_TOUR_PRICES).flatMap(([key, tour]): PlanCandidate[] => key === 'gyeongju-jeonju'
  ? PLAN_TOUR_GROUPS.map(([groupKey, group]) => ({
    key: groupKey, keywords: group.keywords, pricing: null,
    rank: Math.max(...group.cards.map((card) => DAILY_TOUR_PRICES[card].priceKRW)),
  }))
  : [{ key, keywords: tour.keywords, pricing: tour, rank: tour.priceKRW }]);

/** 일정의 주 지역 — 서버(inquiry-quote.js planPrimaryTourKeys)와 같은 순서. */
export function planPrimaryRegion(input: Record<string, unknown> | null | undefined): string {
  const { regions, destination, area, region } = input || {};
  return String((Array.isArray(regions) && regions[0]) || destination || area || region || '');
}

/** 화면과 문의 API가 같은 주 지역 상품군을 고르기 위한 4개 언어 지역 어댑터. */
export function charterTourKeysForRegion(region: string | undefined): string[] | null {
  const normalized = String(region || '').trim().toLowerCase();
  let regionKey = '';
  if (normalized.includes('busan') || normalized.includes('부산') || normalized.includes('釜山')) regionKey = 'busan';
  else if (normalized.includes('gyeongju') || normalized.includes('경주') || normalized.includes('慶州') || normalized.includes('庆州')) regionKey = 'gyeongju';
  else if (normalized.includes('jeonju') || normalized.includes('전주') || normalized.includes('全州')) regionKey = 'jeonju';
  else if (normalized.includes('gangneung') || normalized.includes('강릉') || normalized.includes('江陵')) regionKey = 'gangneung';
  else if (normalized.includes('jeju') || normalized.includes('제주') || normalized.includes('済州') || normalized.includes('濟州') || normalized.includes('济州')) regionKey = 'jeju';
  else if (normalized.includes('seoul') || normalized.includes('서울') || normalized.includes('ソウル') || normalized.includes('首尔') || normalized.includes('首爾')) regionKey = 'seoul';
  return regionKey ? CHARTER_TOUR_KEYS_BY_REGION[regionKey] || null : null;
}

/** 곳의 이름을 모두 모은다 — 언어가 섞여 들어와도 서버(inquiry-quote.js stopSearchText)와 같은 이름을 읽는다. */
export function stopMatchNames(stop: object): { name: string } {
  const { name, display_name, name_en, name_ko } = stop as Record<string, unknown>;
  return { name: [name, display_name, name_en, name_ko].map((value) => String(value || '').trim()).filter(Boolean).join(' ') };
}

/**
 * 날짜별 카드가 미리 고를 수 있는 단 하나의 투어. 그날 곳이 딱 한 투어와 맞고, 그 투어가 그날 도시(없거나 모르는 도시면 일정의 주 지역)에서 파는 것일 때만 준다. 둘 다 모르면 고르지 않는다.
 * 아니면 null — 값도 카드도 출발지도 고르지 않고 예약 화면으로 보낸다(2026-12-24).
 */
export function dayTourPick(day: { city?: string; stops?: object[] }, input?: Record<string, unknown> | null): { key: string; pricing: DailyTourEntry } | null {
  const { tourType, pricing } = detectCharterRecommendation((day.stops || []).map(stopMatchNames));
  if (!tourType || !pricing) return null;
  const sold = charterTourKeysForRegion(day.city) || charterTourKeysForRegion(planPrimaryRegion(input));
  return sold?.includes(tourType) ? { key: tourType, pricing } : null;
}

/** 일정에 다른 투어가 둘 넘게 걸리면(주 지역 밖의 곳도 센다) 값이 하나가 아니라 pricing 이 null 이다 — 서버(inquiry-quote.js)와 같은 규칙. */
export function detectCharterRecommendation(
  places: { name: string; nameEn?: string }[],
  options: { allowedTourKeys?: string[]; preferHighestPrice?: boolean } = {},
): {
  recommended: boolean;
  tourType: string | null;
  pricing: typeof DAILY_TOUR_PRICES[string] | null;
  reason: string;
} {
  const allText = places
    .map((p) => `${p.name} ${p.nameEn || ''}`)
    .join(' ')
    .toLowerCase();

  const allowed = Array.isArray(options.allowedTourKeys)
    ? new Set(options.allowedTourKeys)
    : null;
  const matched = PLAN_CANDIDATES
    .filter(({ keywords }) => keywords.some((kw) => allText.includes(kw.toLowerCase())));
  const candidates = matched
    .filter(({ key }) => !allowed || allowed.has(key));
  if (options.preferHighestPrice) {
    candidates.sort((a, b) => b.rank - a.rank);
  }

  if (candidates.length > 0) {
    const { key, pricing } = candidates[0];
    return {
      recommended: true,
      tourType: key,
      pricing: matched.length > 1 ? null : pricing,
      reason: key === 'seoul-city'
        ? '짐이 많거나 이동이 불편한 경우 전세차량을 추천합니다.'
        : '이 코스는 대중교통으로 이동이 불편합니다. 전세차량을 강력 추천합니다.',
    };
  }

  return { recommended: false, tourType: null, pricing: null, reason: '' };
}
