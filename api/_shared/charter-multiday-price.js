/**
 * 멀티데이(1박+) 차터 가격 backend 무결 재계산 — P311 SAFETY.
 *
 * 결제 금액은 절대 client priceKRW/km 를 신뢰하지 않는다 (변조 차단).
 * client 는 정규화된 matrix 키(originKey/destKey) + vehicle + durationDays 만 전달하고,
 * backend 가 SSOT(_pricing_spec.json distance_matrix + vehicles.intercity)에서 km 을
 * 직접 조회해 가격을 재계산한다. matrix 에 없는 custom 목적지는 null(결제 불가 → WhatsApp 협의).
 *
 * 프론트 useQuoteCalculator.ts multi_day 분기(L255-287)와 1:1 동일 공식.
 * charter-multiday-price.test.ts 가 프론트 공식 == backend 를 회귀 가드.
 *
 * 공식:
 *   거리부 = round((staria.base_fee + km*2*staria.rate_per_km) * MULT[vehicle])
 *            ⚠️ 거리부는 항상 staria.intercity 상수 × MULT — vehicle.intercity.base_fee/rate_per_km 는
 *               거리계산에 쓰지 않음(프론트 calcIntercityFormula 와 동일). daily/overnight 만 vehicle 별.
 *   운영비 = vehicle.daily_service_fee * days + vehicle.overnight_driver_fee * nights
 *   MULT  = staria·staria_9 1.0, sprinter 2.0 (프론트 VEHICLE_MULTIPLIER). bus 는 inquiry-only → null.
 *   캡틴프리미엄 = staria 33,000 / staria_9 0 (거리부 직후 가산, SSOT captainPremiumKrw).
 */

// 프론트 src/hooks/useQuoteCalculator.ts:38 VEHICLE_MULTIPLIER 와 일치 (결제 가능 차종만).
// staria_9(9인승) = staria 와 동일가(1.0). 거리/운영비도 staria.intercity 와 동일(spec).
const VEHICLE_MULTIPLIER = { staria: 1.0, staria_9: 1.0, sprinter: 2.0 };

/**
 * 7인승 캡틴시트 프리미엄 정액(KRW) — pricing_spec.json vehicles.{vehicle}.captain_premium_krw SSOT.
 * 프론트 src/data/charterPricing.ts CAPTAIN_PREMIUM_KRW 와 단일 소스(spec) 공유 → 표시가==청구가(P311).
 * staria=33,000 / staria_9=0 / sprinter·bus=없음(0). 하드코딩 회피. (transfer/tour-price 도 이 helper 재사용.)
 * @returns {number} 프리미엄 KRW (없으면 0)
 */
export function captainPremiumKrw(spec, vehicle) {
  const v = spec && spec.vehicles && spec.vehicles[vehicle];
  const p = v && Number(v.captain_premium_krw);
  return Number.isFinite(p) && p > 0 ? p : 0;
}

/**
 * 패키지(당일 투어·공항) 차량값(KRW) — 서버 SSOT. 화면 dayTourVehicleKrw(src/data/charterPricing.ts) 와
 * resolveProductType 공항 식(round(기본가 × 배수))과 같은 모양 → 표시가==청구가(P311). 캡틴석·옵션은 호출처가 더한다.
 * 2026-12-07 감사(outputs/web-sprinter-billing-audit-20261207 꼭 1·2): 전에는 서버가 차종을 값에 반영하지 않아
 * 스프린터가 스타리아 기본가로 청구될 수 있었다.
 * - vehicle 없음/빈 글자 → 기본가 (차종을 안 보내는 옛 호출: 투어 예약 창·inquiry-quote 호환)
 * - VEHICLE_MULTIPLIER 의 자기 키가 아닌 차종(bus·모르는 값·"constructor") → null (결제 불가)
 * - fixedMap[vehicle] 이 양의 안전 정수 → 그 값 (서울 시내 스프린터 600,000)
 * - 그 밖 → Math.round(기본가 × 배수) (스프린터 2.0)
 * @param {number} basePriceKRW  spec 기본가(스타리아)
 * @param {object|null} fixedMap  spec vehiclePriceKRW (없으면 null)
 * @param {string|undefined} vehicle
 * @returns {number|null}
 */
export function packageVehicleKrw(basePriceKRW, fixedMap, vehicle) {
  if (typeof basePriceKRW !== 'number' || !Number.isFinite(basePriceKRW) || basePriceKRW <= 0) return null;
  if (vehicle === undefined || vehicle === null || vehicle === '') return basePriceKRW;
  if (typeof vehicle !== 'string' || !Object.prototype.hasOwnProperty.call(VEHICLE_MULTIPLIER, vehicle)) return null;
  const fixed = fixedMap && Object.prototype.hasOwnProperty.call(fixedMap, vehicle) ? fixedMap[vehicle] : undefined;
  if (Number.isSafeInteger(fixed) && fixed > 0) return fixed;
  return Math.round(basePriceKRW * VEHICLE_MULTIPLIER[vehicle]);
}

// 운영자 정책 (2026-06-02): 3일(durationDays>=3) 이상 멀티데이 차터 10% 할인.
// 프론트 src/lib/multidayQuote.ts 의 동일 상수와 byte-identical (multiday-quote-frontend-parity.test.ts 가드).
const MULTIDAY_DISCOUNT_MIN_DAYS = 3;
const MULTIDAY_DISCOUNT_PCT = 10;
// FEATURE_DISCOUNT_V2 (운영자 2026-06-07): 다일 기본할인 5% (+ 가입 WELCOME 쿠폰 5% 는 결제 시 별도 가산).
// 플래그 ON 시 resolveMultiDayCheckoutKrw 가 이 값을 calc 에 전달. 프론트 multidayQuote.ts 동일 상수와 parity.
const DISCOUNT_V2_MULTIDAY_PCT = 5;

/**
 * SSOT distance_matrix 에서 origin→dest km 조회. 편도 대칭 가정(프론트 동일, 비대칭 ~5% 허용).
 * client 가 키를 위조해도 matrix 에 실재하는 키쌍 가격만 반환 → 임의 금액 생성 불가.
 * @returns {number|null} km, 또는 matrix 미존재 시 null(결제 불가)
 */
export function lookupMatrixKm(spec, originKey, destKey) {
  if (!spec || !spec.distance_matrix || !originKey || !destKey) return null;
  const m = spec.distance_matrix;
  const fwd = m[`${originKey}→${destKey}`];
  if (fwd && typeof fwd.km === 'number') return fwd.km;
  const rev = m[`${destKey}→${originKey}`];
  if (rev && typeof rev.km === 'number') return rev.km;
  return null;
}

/**
 * 멀티데이 차터 결제 금액(KRW) 재계산. 프론트 견적과 byte-identical 해야 함.
 * @param {object} spec  _pricing_spec.json
 * @param {{vehicle:string, km:number, durationDays:number}} args
 * @returns {number|null} 결제 금액, 또는 결제 불가 조건(차종/거리 무효) 시 null
 */
export function calcMultiDayCharterKrw(spec, { vehicle, km, durationDays, discountPct = MULTIDAY_DISCOUNT_PCT } = {}) {
  if (!spec || !spec.vehicles || !spec.vehicles.staria || !spec.vehicles.staria.intercity) return null;
  const mult = VEHICLE_MULTIPLIER[vehicle];
  if (!mult) return null; // staria/staria_9/sprinter 만 즉시결제 가능 (bus = inquiry-only)
  if (!Number.isFinite(km) || km <= 0) return null; // km 변조/누락 방어

  const sIc = spec.vehicles.staria.intercity;
  const distancePart = Math.round((sIc.base_fee + km * 2 * sIc.rate_per_km) * mult);

  const vIc = spec.vehicles[vehicle] && spec.vehicles[vehicle].intercity;
  if (!vIc) return null;

  const days = Math.min(30, Math.max(1, Math.floor(Number(durationDays) || 1))); // 1~30 cap
  const nights = Math.max(0, days - 1);

  // 7인승 캡틴시트 프리미엄 정액(SSOT) — 거리부(multiplier 적용) 직후, 3일+ 할인 전 1회 가산(9인승=0).
  // 프론트 src/lib/multidayQuote.ts 와 byte-identical → 표시가==청구가(P311).
  const captain = captainPremiumKrw(spec, vehicle);
  const base = distancePart + captain + vIc.daily_service_fee * days + vIc.overnight_driver_fee * nights;
  // 3일 이상 할인 (기본 10% / v2 5%). discountPct 는 호출처가 플래그에 따라 전달, 기본값=현행 10% (하위호환).
  return days >= MULTIDAY_DISCOUNT_MIN_DAYS ? Math.round(base * (1 - discountPct / 100)) : base;
}

/**
 * 결제 핸들러용 게이트 — 플래그 + matrix 조회 + 가격 재계산을 한 곳에서.
 * client body 에서 originKey/destKey/vehicle/durationDays 만 사용(priceKRW/km 무시 = 변조 차단).
 * @param {object} spec  _pricing_spec.json
 * @param {object} body  결제 요청 body
 * @param {boolean} featureEnabled  FEATURE_MULTIDAY_CHECKOUT (운영자 플래그). false 면 null(현행 WhatsApp 유지).
 * @returns {number|null} 결제 금액, 또는 비활성/미존재 시 null
 */
export function resolveMultiDayCheckoutKrw(spec, body, featureEnabled, opts = {}) {
  if (!featureEnabled) return null; // 플래그 OFF = 멀티데이 즉시결제 비활성 (운영자 정책 + 실 e2e 후 ON)
  if (!body) return null;
  const originKey = typeof body.originKey === 'string' ? body.originKey.trim() : '';
  const destKey   = typeof body.destKey === 'string' ? body.destKey.trim() : '';
  const vehicle   = typeof body.vehicle === 'string' ? body.vehicle.trim() : '';
  // 경유지(FEATURE_CHARTER_WAYPOINTS) 인식: createPaypalOrder 가 서버에서 TMAP 로 재조회한 경로 km(opts.routeKm)
  //   가 있으면 그것을(경유지 detour 반영), 없으면 기존 matrix km(무경유 = 무영향). routeKm 은 서버 산출값
  //   이므로 클라 위조 불가(P311). 견적표시==청구가는 프론트가 /api/charter-route-km 로 동일 TMAP km 를 받아 보장.
  const km = (Number.isFinite(opts.routeKm) && opts.routeKm > 0)
    ? opts.routeKm
    : lookupMatrixKm(spec, originKey, destKey);
  if (km == null) return null; // matrix 미존재 custom 목적지 → 결제 불가(협의)
  // FEATURE_DISCOUNT_V2 ON → 다일 기본할인 5% (기본 10%). 쿠폰 5% 는 createPaypalOrder 가 별도 가산.
  const discountPct = opts.discountV2 ? DISCOUNT_V2_MULTIDAY_PCT : MULTIDAY_DISCOUNT_PCT;
  return calcMultiDayCharterKrw(spec, { vehicle, km, durationDays: body.durationDays, discountPct });
}

/**
 * 총 할인 상한(10%) 계산용 — 다일 차터의 '정가'(3일+ 할인 적용 전 base) 반환.
 * resolveMultiDayCheckoutKrw 와 동일 입력(km/vehicle/durationDays)으로 discountPct=0 만 다름.
 * createPaypalOrder 가 딜(다일 5%)+쿠폰(5%) 합산 할인을 정가 대비 10% 로 clamp 할 때 기준선.
 * @returns {number|null} 할인 전 정가 KRW, 또는 결제 불가 조건(차종/거리 무효) 시 null
 */
export function multiDayListBaseKrw(spec, body, featureEnabled, opts = {}) {
  if (!featureEnabled || !body) return null;
  const originKey = typeof body.originKey === 'string' ? body.originKey.trim() : '';
  const destKey   = typeof body.destKey === 'string' ? body.destKey.trim() : '';
  const vehicle   = typeof body.vehicle === 'string' ? body.vehicle.trim() : '';
  // 정가 산출도 결제 km 과 동일 소스 사용(경유지 시 routeKm) — 아니면 할인 상한 기준선이 틀어짐.
  const km = (Number.isFinite(opts.routeKm) && opts.routeKm > 0)
    ? opts.routeKm
    : lookupMatrixKm(spec, originKey, destKey);
  if (km == null) return null;
  return calcMultiDayCharterKrw(spec, { vehicle, km, durationDays: body.durationDays, discountPct: 0 });
}

export { VEHICLE_MULTIPLIER as MULTIDAY_VEHICLE_MULTIPLIER };
