// 당일 투어에서 손님이 고른 곳 → 가격표 카드 키. 화면 값(useQuoteCalculator)과 결제 값(resolveProductType)이 이 함수 하나를 같이 쓴다.
// 2026-12-24: 카드가 있는 곳은 카드를 누르든 주소로 적든 카드 값이다(운영자 2026-12-23: 같은 값이어야 한다). 처음엔 서울에서 떠나는 먼 곳 여섯 곳만이었다.
//   그때 실제 사이트에서 김해공항 → 해운대(주소)가 ₩110,000, 카드는 ₩450,000 이었고, 호텔 주소에서 떠나면 서울·근교·DMZ 도 카드보다 쌌다.
//   카드 상품으로 팔므로 서버 계산, 예약 마감, 쉬는 날은 카드 그대로다.
// 이름만으로는 정하지 않는다 — 서울의 "속초식당"은 속초가 아니다. 고른 곳의 지도 위치를 본다.
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { DAY_TOUR_ORIGINS } from './destinationOrigins';
import type { WizardState } from './types';

type Circle = readonly [lat: number, lng: number, km: number];

const GYEONGJU: readonly Circle[] = [[35.82, 129.27, 12]];
const JEONJU: readonly Circle[] = [[35.8147, 127.1526, 8]];
/** 카드에 적힌 곳들을 감싸는 원. 같은 출발지에 보이는 카드끼리는 겹치지 않는다(시험이 잠금). */
export const TOUR_AREAS: Record<string, readonly Circle[]> = {
  'seoul-city': [[37.5665, 126.978, 14]],
  // 남이섬·가평·쁘띠프랑스·아침고요, 수원, 알파카월드, 파주 아울렛. 아울렛은 DMZ 카드에도 적혀 있지만 월요일에도 연다 —
  // 값이 같은 근교 카드로 두어 아울렛만 가는 손님이 DMZ 쉬는 날에 막히지 않게 한다.
  'seoul-suburb': [[37.79, 127.46, 12], [37.283, 127.015, 7], [37.8276, 127.8837, 2], [37.7693, 126.6963, 0.7]],
  // 쉬는 날이 있는 곳만: 임진각·도라산, 오두산 전망대.
  'dmz': [[37.9, 126.72, 6], [37.7733, 126.6767, 1]],
  'danyang-day': [[36.97, 128.39, 15]],
  'chuncheon-day': [[37.87, 127.73, 10]],
  'yongpyong-day': [[37.665, 128.7, 8], [37.731, 128.589, 4]], // 용평·알펜시아·대관령 목장, 월정사
  'sokcho-day': [[38.17, 128.56, 10]], // 속초·설악산·낙산사
  'high1-day': [[37.207, 128.838, 5]],
  'vivaldi-day': [[37.645, 127.682, 4]],
  'gangneung-day': [[37.815, 128.88, 14], [37.67, 129.03, 6]], // 시내·경포·주문진, 정동진
  'gyeongju-day': GYEONGJU,
  'jeonju-day': JEONJU,
  'gyeongju-jeonju': [...GYEONGJU, ...JEONJU], // 부산 출발
  'busan-day': [[35.16, 129.1, 18]], // 해운대·자갈치·감천·다대포·기장. 김해시는 아니다
};
/** 카드 원 밖이어도, 주소에서 알아낸 도시(거리표 키)이고 이 원 안이면 그 도시의 카드. 시 끝의 마을까지 들어오게 넉넉하다. */
const CITY: Record<string, { cards: readonly string[]; area: Circle }> = {
  SEL_METRO: { cards: ['seoul-city'], area: [37.5665, 126.978, 18] },
  SEL_GANGNAM: { cards: ['seoul-city'], area: [37.5665, 126.978, 18] },
  GAPYEONG: { cards: ['seoul-suburb'], area: [37.83, 127.45, 20] },
  CHUNCHEON: { cards: ['chuncheon-day'], area: [37.88, 127.74, 20] },
  SOKCHO: { cards: ['sokcho-day'], area: [38.17, 128.56, 20] },
  GANGNEUNG: { cards: ['gangneung-day'], area: [37.75, 128.88, 30] },
  GYEONGJU: { cards: ['gyeongju-day', 'gyeongju-jeonju'], area: [35.85, 129.25, 30] },
  JEONJU: { cards: ['jeonju-day', 'gyeongju-jeonju'], area: [35.82, 127.12, 14] },
  BUSAN: { cards: ['busan-day'], area: [35.18, 129.07, 26] },
};
/** 주소로 넣은 출발지: 이 원 안이면 그 도시 카드로 고른 출발지와 같은 카드가 보인다. */
const FROM: ReadonlyArray<readonly [origin: string, area: Circle]> = [
  ['SEL_METRO', [37.5665, 126.978, 70]],
  ['BUS_METRO', [35.16, 129.06, 30]], // 김해공항·김해·양산까지, 울산은 아니다
];

function within(at: { lat: number; lng: number }, [lat, lng, km]: Circle): boolean {
  return Math.hypot((at.lat - lat) * 111.2, (at.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180)) <= km;
}
const point = (lat?: number, lng?: number) => (typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null);

/** 카드를 눌렀으면 그 카드, 주소로 적었으면 그 출발지에서 파는 카드 가운데 그 자리의 카드. 카드 값이 아닌 여정은 null. */
export function dayTourCardKey(state: WizardState): string | null {
  if (state.service !== 'day_tour') return null;
  const picked = state.destinationKey;
  if (picked && DAILY_TOUR_PRICES[picked]) return picked;
  const to = point(state.destLat, state.destLng);
  if (!to || !state.origin) return null;
  const at = point(state.originLat, state.originLng);
  const from = state.origin === 'CUSTOM' ? at && FROM.find(([, area]) => within(at, area))?.[0] : state.origin;
  const sold = (card: string) => !!from && (DAY_TOUR_ORIGINS[card] ?? []).includes(from);
  // 자리가 먼저다: 원끼리 겹치지 않아, 같은 리조트는 이름이 어떻게 적혔든 늘 같은 카드다. 도시 이름은 원 밖의 끝 마을에만 쓴다.
  const card = Object.keys(TOUR_AREAS).find((key) => sold(key) && TOUR_AREAS[key].some((area) => within(to, area)));
  const city = CITY[state.destinationCustomMatched || ''];
  return card || (city && within(to, city.area) && city.cards.find(sold)) || null;
}
