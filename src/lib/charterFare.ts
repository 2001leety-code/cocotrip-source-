/**
 * 차터 편도 요금(공항 픽업·도시 이동)에서 "어느 길의 값인가"를 정하는 한 곳.
 *   견적 화면(useQuoteCalculator)·결제 판정(resolveProductType)·경유지 요금이 모두 여기를 쓴다 — 따로 풀면 값이 갈라진다.
 *   값 자체는 서버와 같이 쓰는 api/_shared/far-fare.js.
 */
import { AIRPORTS_CATALOG, CITIES_CATALOG, DISTANCE_MATRIX, FARE_SPEC } from '@/data/charterPricing';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';
import { FAR_TRANSFER, farKmKrw } from '../../api/_shared/far-fare.js';
import { inSeoul } from '../../api/_shared/seoul-area.js';
import { hasStops, type RouteCoord, type RouteCoords } from '@/lib/charterRouteKm';
import { fourTierStariaKRW } from '@/lib/transferQuote';

const oneWay = (state: WizardState) => state.service === 'airport_transfer' || state.service === 'transfer';

/** 좌표가 다 있는 곳만. */
function point(lng: number | undefined, lat: number | undefined): RouteCoord | null {
  return typeof lng === 'number' && typeof lat === 'number' ? { lng, lat } : null;
}

function originPoint(state: WizardState): RouteCoord | null {
  if (state.origin === 'CUSTOM') return point(state.originLng, state.originLat);
  const card = { ...AIRPORTS_CATALOG, ...CITIES_CATALOG } as Record<string, { lat: number; lng: number } | undefined>;
  const place = state.origin ? card[state.origin] : undefined;
  return place ? { lng: place.lng, lat: place.lat } : null;
}

/** 주소로 넣은 서울 출발지는 도시 이동에서 '서울 시내' 카드와 같은 값을 쓴다. 다른 주소는 표에 없는 출발지(null). */
export function fareOriginKey(state: WizardState): string | null {
  if (state.origin !== 'CUSTOM') return state.origin || null;
  return state.service === 'transfer' && inSeoul(originPoint(state)) ? 'SEL_METRO' : null;
}

// 주소에 '서울'이 들어 있으면 서울 시내로 먼저 읽혀, 강남·서초·송파 주소가 도심 값으로 나왔다(2026-12-23).
const GANGNAM_DISTRICT = /(강남|서초|송파)구|(gangnam|seocho|songpa)-?\s?gu|(江南|瑞草|松坡)区/i;

/** 매트릭스 도착 키 — 고른 카드 → 주소에서 알아낸 도시. 서울 강남 주소는 강남 값이 있는 길(인천·김포)이면 강남, 없으면 서울 시내 값. */
export function fareDestKey(state: WizardState): string | null {
  const key = state.destinationKey && state.destinationKey !== 'CUSTOM' ? state.destinationKey
    : state.destinationCustomMatched || (state.destinationCustom ? normalizeDestinationToMatrixKey(state.destinationCustom) : null);
  const gangnam = key === 'SEL_GANGNAM' || (key === 'SEL_METRO' && GANGNAM_DISTRICT.test(state.destinationCustom || ''));
  if (!gangnam || !oneWay(state)) return key;
  const origin = fareOriginKey(state);
  if (`${origin}→SEL_GANGNAM` in DISTANCE_MATRIX) return 'SEL_GANGNAM';
  return `${origin}→SEL_METRO` in DISTANCE_MATRIX ? 'SEL_METRO' : key;
}

// 배를 타야 하는 섬(제주·울릉·흑산) — 자동차 길찾기가 뱃길을 거리로 돌려줄 수 있다.
const offMainland = (p: RouteCoord) => p.lat < 33.8 || p.lng > 130.5 || p.lng < 125.7;

/** 배를 타야 하는 섬 [남, 북, 서, 동]. 다리로 이어진 섬(강화·교동·안면·거제·남해·완도·진도·압해·안좌 등)은 육지다. 남이섬·외도처럼 선착장에 차를 두고 다녀오는 곳은 넣지 않는다. */
const FERRY_ISLANDS: ReadonlyArray<readonly [south: number, north: number, west: number, east: number]> = [
  [33.485, 33.55, 126.935, 127], [30, 33.19, 124, 132], // 우도, 가파도·마라도
  [33.8, 34.24, 124, 127.6], // 추자·보길·노화·소안·청산·거문도
  [36.9, 39, 130.5, 132], [30, 39, 124, 125.7], // 울릉·독도, 백령·대청·흑산·홍도
  [37.4, 38, 124, 126.05], [37.6, 37.7, 126.05, 126.27], [37.5, 37.57, 126.2, 126.385], [37.06, 37.32, 124, 126.4], // 연평, 볼음·주문, 장봉, 덕적·자월·승봉
  [36, 36.37, 124, 126.39], [35.3, 35.75, 124, 126.33], // 외연·삽시, 위도·안마
  [34.55, 34.8, 124, 126.03], [34.55, 34.665, 126.03, 126.2], [34.24, 34.36, 124, 126.13], // 비금·도초, 하의·장산, 조도
  [34.4, 34.57, 127.7, 127.85], [34.5, 34.68, 128.12, 128.75], [34.68, 34.76, 128.12, 128.55], [34.76, 34.81, 128.45, 128.53], [34.81, 34.87, 128.15, 128.27], // 금오도, 욕지·매물, 비진·연화, 한산, 사량
];
const JEJU_NORTH = 33.8;

/** 하루 투어의 두 끝을 차로 이을 수 있는가 — 둘 다 육지이거나 둘 다 제주 본섬. */
function byRoad(a: RouteCoord, b: RouteCoord): boolean {
  const ferry = (p: RouteCoord) => FERRY_ISLANDS.some(([south, north, west, east]) => p.lat >= south && p.lat < north && p.lng >= west && p.lng < east);
  return !ferry(a) && !ferry(b) && a.lat < JEJU_NORTH === b.lat < JEJU_NORTH;
}

/**
 * 하루 투어에서 거리를 어림할 두 끝. 자리를 모르거나 하루 투어가 아니면 null.
 * 2026-12-25: 호텔 주소를 적으면 값이 나오는 곳도 "서울 시내" 카드로 고르면 값 없이 문의로 빠졌다 → 카드도 요금표에 적힌 자리에서 똑같이 어림한다.
 * byRoad 가 아니면(서울 → 제주) 차로 가는 값을 말하지 않고 문의로 둔다. 전에는 서울 호텔 → 성산일출봉이 하루 ₩1,326,025 이었다.
 */
export function dayTourEnds(state: WizardState): { origin: RouteCoord; dest: RouteCoord; byRoad: boolean } | null {
  if (state.service !== 'day_tour') return null;
  const origin = originPoint(state);
  const dest = point(state.destLng, state.destLat);
  return origin && dest ? { origin, dest, byRoad: byRoad(origin, dest) } : null;
}

/**
 * 표에 없는 곳까지의 실제 도로 거리를 재야 하는 편도인가.
 *   needed = 재야 값을 말할 수 있다(못 재면 금액 대신 문의로). ends = 잴 두 끝, 잴 수 없는 곳(섬)이면 null.
 *   서울과 상관없는 주소끼리의 이동은 전처럼 좌표로 어림한다.
 */
export function roadKmRequest(state: WizardState): { needed: boolean; ends: RouteCoords | null } {
  const none = { needed: false, ends: null };
  if (!oneWay(state) || (state.service === 'transfer' && hasStops(state))) return none;
  const origin = originPoint(state);
  const dest = point(state.destLng, state.destLat);
  if (!origin || !dest) return none;
  if (state.origin === 'CUSTOM' && !(state.service === 'transfer' && (inSeoul(origin) || inSeoul(dest)))) return none;
  return { needed: true, ends: offMainland(origin) === offMainland(dest) ? { origin, dest, waypoints: [] } : null };
}

/**
 * 잰 도로 km → 스타리아 편도 값. 공항 출발과 서울 출발·도착은 먼 곳 요금, 100km 까지와 그 밖의 길은 4단 요금.
 * @param guessKm 손님이 넣은 두 주소의 좌표로 어림한 거리 — 가까운 길은 이 거리로 세던 값 그대로 둔다.
 */
export function roadKmStariaKrw(state: WizardState, roadKm: number, guessKm: number | null): number | null {
  const farRule = !!state.origin && state.origin in AIRPORTS_CATALOG || inSeoul(originPoint(state)) || inSeoul(point(state.destLng, state.destLat));
  if (!farRule) return fourTierStariaKRW(roadKm);
  const far = farKmKrw(FARE_SPEC, roadKm, state.origin);
  if (far != null) return far;
  const near = fourTierStariaKRW(guessKm || roadKm);
  return near == null ? null : Math.min(near, FAR_TRANSFER.floor_krw);
}
