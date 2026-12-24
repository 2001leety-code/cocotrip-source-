// 당일 투어에서 손님이 고른 곳 → 가격표 카드 키. 화면 값(useQuoteCalculator)과 결제 값(resolveProductType)이 이 함수 하나를 같이 쓴다.
// 2026-12-24: 서울에서 떠나는 먼 곳 여섯 곳은 카드를 누르든 주소로 적든 카드 값이다(운영자 2026-12-23: 같은 값이어야 한다).
//   전에는 주소로 적은 속초가 ₩684,475, 카드는 ₩560,000 이었다. 카드 상품으로 팔므로 서버 계산과 예약 마감은 카드 그대로다.
// 이름만으로는 정하지 않는다 — 서울의 "속초식당"은 속초가 아니다. 고른 곳의 지도 위치를 본다.
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { DAY_TOUR_ORIGINS } from './destinationOrigins';
import type { WizardState } from './types';

type Circle = readonly [lat: number, lng: number, km: number];

/** 아래 카드 원 밖이어도, 주소에서 알아낸 도시(거리표 키)이고 이 원 안이면 그 도시의 카드. 시 끝의 마을까지 들어오게 넉넉하다. */
const CITY: Record<string, { card: string; area: Circle }> = {
  SOKCHO: { card: 'sokcho-day', area: [38.17, 128.56, 20] },
  GANGNEUNG: { card: 'gangneung-day', area: [37.75, 128.88, 30] },
  GYEONGJU: { card: 'gyeongju-day', area: [35.85, 129.25, 30] },
};
/** 카드에 적힌 곳들을 감싸는 원. 원끼리 겹치지 않는다(시험이 잠금). */
export const FAR_TOUR_AREAS: Record<string, readonly Circle[]> = {
  'danyang-day': [[36.97, 128.39, 15]],
  'yongpyong-day': [[37.665, 128.7, 8], [37.731, 128.589, 4]], // 용평·알펜시아·대관령 목장, 월정사
  'sokcho-day': [[38.17, 128.56, 10]], // 속초·설악산·낙산사
  'high1-day': [[37.207, 128.838, 5]],
  'gangneung-day': [[37.815, 128.88, 14], [37.67, 129.03, 6]], // 시내·경포·주문진, 정동진
  'gyeongju-day': [[35.82, 129.27, 12]],
};
const SEOUL: Circle = [37.5665, 126.978, 70]; // 주소로 넣은 출발지: 서울 시청에서 70km 안이면 서울 출발 카드 값

function within(at: { lat: number; lng: number }, [lat, lng, km]: Circle): boolean {
  return Math.hypot((at.lat - lat) * 111.2, (at.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180)) <= km;
}
const point = (lat?: number, lng?: number) => (typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null);

/** 카드를 눌렀으면 그 카드, 주소로 적었으면 여섯 곳 가운데 그 자리의 카드. 카드 값이 아닌 여정은 null. */
export function dayTourCardKey(state: WizardState): string | null {
  if (state.service !== 'day_tour') return null;
  const picked = state.destinationKey;
  if (picked && DAILY_TOUR_PRICES[picked]) return picked;
  const to = point(state.destLat, state.destLng);
  if (!to || !state.origin) return null;
  const from = point(state.originLat, state.originLng);
  if (state.origin === 'CUSTOM' ? !from || !within(from, SEOUL) : !DAY_TOUR_ORIGINS['sokcho-day'].includes(state.origin)) return null;
  // 자리가 먼저다: 원끼리 겹치지 않아, 같은 리조트는 이름이 어떻게 적혔든 늘 같은 카드다. 도시 이름은 원 밖의 끝 마을에만 쓴다.
  const card = Object.keys(FAR_TOUR_AREAS).find((key) => FAR_TOUR_AREAS[key].some((area) => within(to, area)));
  const city = CITY[state.destinationCustomMatched || ''];
  return card || (city && within(to, city.area) ? city.card : null);
}
