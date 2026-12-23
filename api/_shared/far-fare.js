/**
 * 먼 곳 편도 요금 — 화면(src)과 결제 서버(api)가 같이 쓰는 한 벌. 값도 셈도 여기 하나다(요금표 사본은 부르는 쪽이 spec 으로 준다).
 *
 * 2026-12-23 운영자: 공항 화면(50,000 + 2,000원/km)과 도시 이동 화면(4단 요금)이 같은 길에 다른 값을 냈고, 둘 다
 *   실제 도로보다 긴 거리표를 썼다(인천→경주 420km, 실제 369km). 더 가까운 경주가 부산보다 비쌌다.
 *   → 실제 도로 거리가 100km 를 넘으면 km × 1,470원(최소 220,000원) 한 가지로 정한다.
 * road_km = 카카오맵 자동차 길찾기 실측(2026-12-23 밤, 도시 대표 지점). distance_matrix 의 km 은 여러 날 차터·투어 값의 바탕이라 따로 두고 고치지 않는다.
 *   서울→가평·춘천은 전 값을 그대로 두기로 해 넣지 않았다. 요금표에 값이 있는 ICN 도시의 km 은 이웃 도시와 순서를 맞추는 기준점이다.
 * 값은 스타리아 기준, 통행료·세금 포함. 차종 배수·할인·야간할증은 부르는 쪽이 하던 대로 얹는다.
 */
export const FAR_TRANSFER = {
  min_km: 100,
  rate_per_km_krw: 1470,
  floor_krw: 220000,
  round_krw: 10000,
  /** @type {Record<string, number>} */
  road_km: {
    'ICN→CHUNCHEON': 157.2, 'ICN→PYEONGCHANG': 234.4, 'ICN→SOKCHO': 254.9, 'ICN→GANGNEUNG': 266.7, 'ICN→BUSAN': 440.3, 'ICN→JEONJU': 252, 'ICN→ANDONG': 279.8, 'ICN→DAMYANG': 316.9, 'ICN→DAEGU': 329.4, 'ICN→GYEONGJU': 368.8, 'ICN→YEOSU': 393.9,
    'GMP→CHUNCHEON': 117.6, 'GMP→PYEONGCHANG': 203.3, 'GMP→SOKCHO': 215.3, 'GMP→JEONJU': 230.6, 'GMP→GANGNEUNG': 240.4, 'GMP→ANDONG': 256.6, 'GMP→GYEONGJU': 348.1, 'GMP→BUSAN': 419.9,
    'PUS→DAEGU': 100.8, 'PUS→YEOSU': 180.9, 'PUS→ANDONG': 195.6, 'PUS→JEONJU': 245.5, 'PUS→GANGNEUNG': 348.6, 'PUS→SEL_METRO': 394.7,
    'TAE→BUSAN': 109.7, 'TAE→SEL_METRO': 298.5,
    'CJJ→SEL_METRO': 128.6, 'CJJ→GAPYEONG': 166.6, 'CJJ→GYEONGJU': 227.3,
    'MWX→JEONJU': 143.3, 'MWX→YEOSU': 170.1, 'MWX→BUSAN': 311.8,
    'KWJ→JEONJU': 103.5, 'KWJ→YEOSU': 134.1,
    'RSU→DAMYANG': 102.4, 'RSU→JEONJU': 131.3, 'RSU→BUSAN': 186.3,
    'USN→DAEGU': 105.9,
    'SEL_METRO→PYEONGCHANG': 187.8, 'SEL_METRO→SOKCHO': 199.4, 'SEL_METRO→JEONJU': 216.2, 'SEL_METRO→GANGNEUNG': 224.5, 'SEL_METRO→ANDONG': 241.1, 'SEL_METRO→DAMYANG': 286.9, 'SEL_METRO→DAEGU': 292.6, 'SEL_METRO→GYEONGJU': 332, 'SEL_METRO→YEOSU': 358.1, 'SEL_METRO→BUSAN': 396.4,
    'BUS_METRO→SEL_METRO': 394.8,
  },
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const rowOf = (table, o, d) => table[`${o}→${d}`] || table[`${d}→${o}`] || null;

/** 먼 길의 실제 도로 km. 표에 없는 길은 null (= 전 값 그대로). */
export function farRoadKm(originKey, destKey) {
  return num(rowOf(FAR_TRANSFER.road_km, originKey, destKey));
}

/** 요금표에 값이 있는 인천 출발 도시 — [도로 km, 값]. 표에 없는 곳의 값이 이웃 도시와 뒤집히지 않게 하는 기준. */
function icnAnchors(spec) {
  return Object.entries(FAR_TRANSFER.road_km)
    .filter(([route]) => route.startsWith('ICN→'))
    .map(([route, km]) => [km, num(spec.distance_matrix[route] && spec.distance_matrix[route].priceKRW)])
    .filter(([, krw]) => krw != null);
}

/**
 * 실제 도로 km → 요금. min_km 이하는 null (= 부르는 쪽의 가까운 거리 값).
 * originKey 가 ICN 이면 요금표의 앞뒤 도시 값 사이로 맞춘다.
 */
export function farKmKrw(spec, km, originKey) {
  const f = FAR_TRANSFER;
  const safeKm = num(km);
  if (safeKm == null || safeKm <= f.min_km) return null;
  let krw = Math.max(Math.round((safeKm * f.rate_per_km_krw) / f.round_krw) * f.round_krw, f.floor_krw);
  if (originKey === 'ICN') {
    const anchors = icnAnchors(spec);
    const nearer = anchors.filter(([a]) => a <= safeKm).map(([, p]) => p);
    const farther = anchors.filter(([a]) => a >= safeKm).map(([, p]) => p);
    if (farther.length) krw = Math.min(krw, ...farther);
    if (nearer.length) krw = Math.max(krw, ...nearer);
  }
  return krw;
}

/** 표에 있는 먼 길의 요금 (요금표 값이 있으면 부르는 쪽이 그 값을 먼저 쓴다). 먼 길이 아니면 null. */
export function farRouteKrw(spec, originKey, destKey) {
  return farKmKrw(spec, farRoadKm(originKey, destKey), originKey);
}

/**
 * 공항 화면의 길 요금: 요금표 값 → 먼 길 → 가까운 길(50,000 + 2,000원/km, 먼 길의 최소값을 넘지 않는다).
 * 김포 출발은 같은 곳의 인천 값을 넘지 않는다 — 김포가 언제나 더 가깝다.
 */
export function airportRouteKrw(spec, originKey, destKey) {
  const row = spec && spec.distance_matrix && spec.distance_matrix[`${originKey}→${destKey}`];
  if (!row) return null;
  if (num(row.priceKRW)) return row.priceKRW;
  const far = farRouteKrw(spec, originKey, destKey);
  const near = num(row.km) ? Math.min(50_000 + row.km * 2_000, FAR_TRANSFER.floor_krw) : null;
  const krw = far || near;
  if (krw == null || originKey !== 'GMP') return krw;
  return Math.min(krw, airportRouteKrw(spec, 'ICN', destKey) || krw);
}

/** 서울 안의 좌표인가 — 주소로 넣은 출발지가 서울인지 화면과 서버가 똑같이 본다. */
export function inSeoul(point) {
  return !!point && point.lat >= 37.42 && point.lat <= 37.7 && point.lng >= 126.76 && point.lng <= 127.19;
}

/**
 * 경유지가 있는 도시 이동 — 실제 경로 km 로 센다. 서울 출발·도착이고 100km 를 넘으면 먼 곳 요금.
 * 들르는 곳이 있는데 곧장 가는 값보다 싸지지 않게, 아는 도시면 곧장 가는 값 아래로 내리지 않는다.
 * 해당 없으면 null (= 부르는 쪽의 4단 요금).
 */
export function farStopsKrw(spec, km, ends, destKey) {
  if (!ends || !(inSeoul(ends.origin) || inSeoul(ends.dest))) return null;
  const krw = farKmKrw(spec, km);
  if (krw == null) return null;
  return Math.max(krw, (inSeoul(ends.origin) && farRouteKrw(spec, 'SEL_METRO', destKey)) || 0);
}
