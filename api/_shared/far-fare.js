/**
 * 먼 곳 편도 요금 — 화면(src)과 결제 서버(api)가 같이 쓰는 한 벌. 순수 함수, spec 은 부르는 쪽이 준다.
 *
 * 2026-12-23 운영자: 공항 화면(50,000 + 2,000원/km)과 도시 이동 화면(4단 요금)이 같은 길에 다른 값을 냈고, 둘 다
 *   실제 도로보다 긴 거리표를 썼다(인천→경주 420km, 실제 369km). 더 가까운 경주가 부산보다 비쌌다.
 *   → 실제 도로 거리가 100km 를 넘으면 km × 1,470원(최소 220,000원) 한 가지로 정한다. 숫자는 spec.far_transfer.
 * 값은 스타리아 기준, 통행료·세금 포함. 차종 배수·할인·야간할증은 부르는 쪽이 하던 대로 얹는다.
 */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const rowOf = (table, o, d) => (table ? table[`${o}→${d}`] || table[`${d}→${o}`] || null : null);

/** 먼 길의 실제 도로 km. 표에 없는 길은 null (= 전 값 그대로). */
export function farRoadKm(spec, originKey, destKey) {
  return num(rowOf(spec && spec.far_transfer && spec.far_transfer.road_km, originKey, destKey));
}

/** 요금표에 값이 있는 인천 출발 도시 — [도로 km, 값]. 표에 없는 곳의 값이 이웃 도시와 뒤집히지 않게 하는 기준. */
function icnAnchors(spec) {
  return Object.entries(spec.far_transfer.road_km)
    .filter(([route]) => route.startsWith('ICN→'))
    .map(([route, km]) => [km, num(spec.distance_matrix[route] && spec.distance_matrix[route].priceKRW)])
    .filter(([, krw]) => krw != null);
}

/**
 * 실제 도로 km → 요금. min_km 이하는 null (= 부르는 쪽의 가까운 거리 값).
 * originKey 가 ICN 이면 요금표의 앞뒤 도시 값 사이로 맞춘다.
 */
export function farKmKrw(spec, km, originKey) {
  const f = spec && spec.far_transfer;
  const safeKm = num(km);
  if (!f || safeKm == null || safeKm <= f.min_km) return null;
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
  return farKmKrw(spec, farRoadKm(spec, originKey, destKey), originKey);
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
  const near = num(row.km) ? Math.min(50_000 + row.km * 2_000, spec.far_transfer.floor_krw) : null;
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
