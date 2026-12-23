/**
 * 도시간/공항 차터 transfer(편도/왕복 1회 이동) 가격 backend 재계산 — 운영자 2026-06-05 (4-tier 통일).
 *
 * 결제 금액은 client priceKRW/km 불신 — backend 가 matrix 직접 조회(P311). 멀티데이 #764 패턴.
 *
 * ── 2026-06-05 가격 공식 통일 (운영자 결정) ──────────────────────────────────────────
 * 옛 `km × 1500` 단순공식 폐기 (톨비 누락 + flat 이라 단거리 과소·장거리 과다청구). 경쟁사 염탐:
 *   - 단거리 공항: 외국인 OTA 밴 $100~125 (우리 옛 km×1500 ₩102K = 너무 쌈).
 *   - 장거리 편도: 현지 대형콜밴 부산↔ICN ₩590~636K (우리 옛 km×1500 ₩705K = 과다 → 시장가로 ↓ 필요).
 * → 운영자 **공식 4-tier(airport_transfer_pricing_formula, include_toll:true)** 로 통일. airport 픽업과 동일 기반.
 *
 * 공식:
 *   curatedKRW = matrix.priceKRW (큐레이션 zone, 톨+VAT 포함) ‖ 먼 길 실제 도로 km × 1,470 (far-fare.js, 2026-12-23) ‖ 4-tier(km) + tollEstimate(km)  ← staria 기준, VAT 내장
 *   vehicleBase = curatedKRW × MULT[vehicle]   (staria 1.0 / sprinter 2.0)
 *   편도: tripBase = vehicleBase,      쿠폰 5%
 *   왕복: tripBase = vehicleBase × 2,  쿠폰 10%
 *   total = round(tripBase × (1 - couponPct/100))   ← VAT 별도 가산 없음 (curatedKRW 에 이미 포함)
 *   예: ICN→강남(65km, priceKRW 145,600) 편도 ₩138,320 / 왕복 ₩262,080. ICN→부산(450km) 편도 ₩627,000.
 */
import { lookupMatrixKm, captainPremiumKrw } from './charter-multiday-price.js';
import { farRoadKm, farRouteKrw, farStopsKrw } from './far-fare.js';

// staria_9(9인승) = staria 와 동일가(1.0). bus = inquiry(결제 불가).
const VEHICLE_MULT = { staria: 1.0, staria_9: 1.0, sprinter: 2.0 };
// FEATURE_DISCOUNT_V2 (운영자 2026-06-07): 왕복 할인 10→5%. oneway 5% 유지. 프론트 transferQuote.ts 와 byte-identical.
const TRANSFER_DISCOUNT_V2_ROUNDTRIP_PCT = 5;

/** 톨비 추정 (프론트 src/lib/calculator.ts tollEstimate 와 byte-identical). <50km 0 / 50~200 ₩100·km / 200+ ₩150·km. */
export function tollEstimate(km) {
  const safeKm = Number.isFinite(km) && km > 0 ? km : 0;
  if (safeKm < 50) return 0;
  if (safeKm < 200) return Math.round(safeKm * 100);
  return Math.round(safeKm * 150);
}

/**
 * 4-tier staria 거리요금 + 톨 (VAT 내장) — SSOT airport_transfer_pricing_formula.staria.
 * 프론트 useQuoteCalculator.calcPickupTransferFormula 와 동일 산식. 매트릭스 priceKRW 없는 경로용.
 */
export function fourTierStariaKRW(spec, km) {
  const f = spec && spec.airport_transfer_pricing_formula && spec.airport_transfer_pricing_formula.staria;
  if (!f) return null;
  const safeKm = Number.isFinite(km) && km > 0 ? km : 0;
  if (safeKm === 0) return null;
  let priceKRW;
  if (safeKm <= f.tier1_flat_km) {
    priceKRW = f.tier1_price_krw;
  } else if (safeKm <= f.tier2_max_km) {
    priceKRW = f.tier1_price_krw + (safeKm - f.tier1_flat_km) * f.tier2_per_km_krw;
  } else if (safeKm <= f.tier3_max_km) {
    const tier2Cap = (f.tier2_max_km - f.tier1_flat_km) * f.tier2_per_km_krw;
    priceKRW = f.tier1_price_krw + tier2Cap + (safeKm - f.tier2_max_km) * f.tier3_per_km_krw;
  } else {
    const tier2Cap = (f.tier2_max_km - f.tier1_flat_km) * f.tier2_per_km_krw;
    const tier3Cap = (f.tier3_max_km - f.tier2_max_km) * f.tier3_per_km_krw;
    priceKRW = f.tier1_price_krw + tier2Cap + tier3Cap + (safeKm - f.tier3_max_km) * f.tier4_per_km_krw;
  }
  const toll = (f.include_toll ? tollEstimate(safeKm) : 0);
  return Math.round(priceKRW) + toll;
}

/**
 * 경로의 staria curated 가격 (톨+VAT 포함). matrix.priceKRW 우선, 먼 길이면 실제 도로 km 요금(far-fare.js), 그 밖은 4-tier(km).
 * @returns {number|null} staria 기준가, 또는 경로 미존재 시 null(결제 불가→협의).
 */
export function curatedStariaKRW(spec, originKey, destKey) {
  if (!spec || !spec.distance_matrix) return null;
  const m = spec.distance_matrix;
  const o = String(originKey || '').trim();
  const d = String(destKey || '').trim();
  const entry = m[`${o}→${d}`] || m[`${d}→${o}`];
  if (!entry) return null; // matrix 미존재 → 협의
  if (typeof entry.priceKRW === 'number' && entry.priceKRW > 0) return entry.priceKRW; // 큐레이션 zone
  const far = farRouteKrw(spec, o, d);
  if (far != null) return far;
  const km = lookupMatrixKm(spec, o, d);
  if (km == null) return null;
  return fourTierStariaKRW(spec, km); // 4-tier + 톨
}

/** 경유지가 있는 길 — 서울 출발·도착의 먼 길은 실제 도로 km 요금, 그 밖은 4-tier(경로 km). 프론트 stopsStariaKRW 와 같다. */
export function stopsStariaKRW(spec, routeKm, routeEnds, destKey) {
  return farStopsKrw(spec, routeKm, routeEnds, destKey) || fourTierStariaKRW(spec, routeKm);
}

/**
 * transfer 영수증 breakdown. curatedKRW(staria, VAT 내장) → 차종배수 → 캡틴프리미엄 → 편도5%/왕복(×2)10% 할인.
 * opts.discountV2=true: 왕복 할인 10→5% (편도 5% 유지). FEATURE_DISCOUNT_V2 플래그 ON 시만 전달. OFF(기본)=현행.
 * opts.captainPremiumKrw: 7인승 캡틴시트 정액(SSOT, staria=33,000 / staria_9·sprinter=0). 호출처(resolveTransferCheckoutKrw)
 *   가 spec 에서 captainPremiumKrw(spec, vehicle) 로 산출해 전달. 프론트 transferQuote.ts 는 CAPTAIN_PREMIUM_KRW[vehicle]
 *   로 동일값 → byte-identical → 표시가==청구가(P311).
 * @param {{curatedKRW:number, tripType:'oneway'|'roundtrip', vehicle:string}} args
 * @param {{discountV2?:boolean, captainPremiumKrw?:number}} [opts]
 */
export function calcTransferQuote({ curatedKRW = 0, tripType = 'oneway', vehicle } = {}, opts = {}) {
  const mult = VEHICLE_MULT[vehicle];
  if (!mult) return null;
  if (!Number.isFinite(curatedKRW) || curatedKRW <= 0) return null;
  const isRound = tripType === 'roundtrip';
  const vehicleBase = Math.round(curatedKRW * mult);
  // 캡틴프리미엄 정액 — multiplier·왕복 배수 직후, 쿠폰 할인 전 1회 가산 (프론트 transferQuote.ts 와 동일).
  const captain = Number.isFinite(opts.captainPremiumKrw) && opts.captainPremiumKrw > 0 ? opts.captainPremiumKrw : 0;
  const tripBase = (isRound ? vehicleBase * 2 : vehicleBase) + captain;
  // v2: 왕복 10→5% (편도 5% 유지). 플래그 OFF(기본)=현행 10%.
  const couponPct = isRound ? (opts.discountV2 ? TRANSFER_DISCOUNT_V2_ROUNDTRIP_PCT : 10) : 5;
  const coupon = Math.round((tripBase * couponPct) / 100);
  const total = tripBase - coupon; // VAT 는 curatedKRW 에 이미 포함 (별도 가산 X)
  return { curatedKRW, vehicleBase, tripType, tripBase, couponPct, coupon, total };
}

/**
 * transfer 추정 원가 (최소마진 가드용) — spec.transfer_margin_guard.cost_model 기반.
 * 편도: 적재 km + 공차복귀(deadhead_factor). 왕복: 양방향 적재(복귀=fare, deadhead 없음).
 * staria 기준(스프린터는 가격 2배 ≫ 원가라 항상 통과). cost_model 미설정 시 null(가드 skip).
 * ⚠️ 기본 cost_model 은 추정치 — 운영자 실 기사일당/연료로 교체 권장.
 * @returns {number|null} 추정 원가 KRW, 또는 산정 불가 시 null
 */
export function estimateTransferCostKrw(spec, km, tripType) {
  const cm = spec && spec.transfer_margin_guard && spec.transfer_margin_guard.cost_model;
  if (!cm || !Number.isFinite(km) || km <= 0) return null;
  const isRound = tripType === 'roundtrip';
  const dh = cm.deadhead_factor || 1.8;
  const distance = isRound ? km * 2 : km * dh;
  const fuel = distance * (cm.fuel_krw_per_km || 170);
  const hours = distance / (cm.avg_speed_kmh || 60) + (cm.overhead_hours || 1);
  const driver = hours * (cm.driver_krw_per_hour || 25000);
  const toll = tollEstimate(km) * (isRound ? 2 : dh);
  return Math.round(fuel + driver + toll);
}

/**
 * 결제 핸들러 게이트 — 플래그 + matrix curated 가격 + total 재계산 (+ 선택적 최소마진 가드).
 * client 는 originKey/destKey/tripType/vehicle 만 전달(priceKRW/km 무시 = 변조 차단).
 * 마진가드 enabled: opts.marginGuardEnabled(어드민 조종석 런타임 토글) 우선, 없으면 spec.transfer_margin_guard.enabled.
 * enabled 시 total < 추정원가×margin_multiple 이면 결제 차단(→협의/null).
 * @param {{marginGuardEnabled?:boolean}} [opts] - 런타임 override (admin-runtime-flags)
 * @returns {number|null} 결제 총액, 또는 비활성/미존재/마진미달 시 null
 */
export function resolveTransferCheckoutKrw(spec, body, featureEnabled, opts = {}) {
  if (!featureEnabled || !body) return null;
  const o = String(body.originKey || '').trim();
  const d = String(body.destKey || '').trim();
  // 경유지(FEATURE_CHARTER_WAYPOINTS): opts.routeKm(서버 TMAP 재조회) 있으면 경로 km 로 산정 (opts.routeEnds = 그 출발·도착 좌표).
  //   zone 큐레이션 priceKRW 는 무경유 직선가라 경유지 경로엔 부적합 → 4-tier(실제 주행 km) 로 대체.
  //   routeKm 없으면 기존 curatedStariaKRW(matrix priceKRW 우선) = 무영향. P311: routeKm 은 서버 산출값.
  const hasRoute = Number.isFinite(opts.routeKm) && opts.routeKm > 0;
  const curatedKRW = hasRoute ? stopsStariaKRW(spec, opts.routeKm, opts.routeEnds, d) : curatedStariaKRW(spec, o, d);
  if (curatedKRW == null) return null; // 경로 미존재 → 결제 불가(협의)
  const vehicle = String(body.vehicle || '').trim();
  // 7인승 캡틴시트 프리미엄 정액(SSOT) — body.vehicle 로 spec 조회 (프론트 CAPTAIN_PREMIUM_KRW 와 동일값 = P311).
  const captain = captainPremiumKrw(spec, vehicle);
  const q = calcTransferQuote({ curatedKRW, tripType: body.tripType, vehicle }, { discountV2: opts.discountV2, captainPremiumKrw: captain });
  if (!q) return null;
  const guard = spec && spec.transfer_margin_guard;
  // 2026-06-06 어드민 조종석: 런타임 토글(opts.marginGuardEnabled) 우선, 미지정 시 spec 기본값.
  const guardEnabled = typeof opts.marginGuardEnabled === 'boolean' ? opts.marginGuardEnabled : (guard && guard.enabled);
  if (guard && guardEnabled) {
    const km = hasRoute ? opts.routeKm : farRoadKm(spec, o, d) || lookupMatrixKm(spec, o, d); // 경유지 시 실제 경로 km 로 원가 추정
    const cost = km != null ? estimateTransferCostKrw(spec, km, body.tripType) : null;
    if (cost != null && q.total < cost * (guard.margin_multiple || 1.2)) return null; // 마진 미달 → 협의
  }
  return q.total;
}

/**
 * 총 할인 상한(10%) 계산용 — transfer 의 '정가'(왕복/편도 할인 전 tripBase) 반환.
 * resolveTransferCheckoutKrw 와 동일 입력으로 산출하되 할인 전 tripBase 만 취한다.
 * createPaypalOrder 가 딜(왕복 5%)+쿠폰(5%) 합산 할인을 정가 대비 10% 로 clamp 할 때 기준선.
 * @returns {number|null} 할인 전 정가 KRW, 또는 결제 불가 조건 시 null
 */
export function transferListBaseKrw(spec, body, featureEnabled, opts = {}) {
  if (!featureEnabled || !body) return null;
  const o = String(body.originKey || '').trim();
  const d = String(body.destKey || '').trim();
  // 정가 기준선도 결제와 동일 소스: 경유지 시 4-tier(routeKm), 아니면 기존 curated.
  const hasRoute = Number.isFinite(opts.routeKm) && opts.routeKm > 0;
  const curatedKRW = hasRoute ? stopsStariaKRW(spec, opts.routeKm, opts.routeEnds, d) : curatedStariaKRW(spec, o, d);
  if (curatedKRW == null) return null;
  const vehicle = String(body.vehicle || '').trim();
  const captain = captainPremiumKrw(spec, vehicle);
  const q = calcTransferQuote({ curatedKRW, tripType: body.tripType, vehicle }, { discountV2: opts.discountV2, captainPremiumKrw: captain });
  return q ? q.tripBase : null;
}

export { VEHICLE_MULT as TRANSFER_VEHICLE_MULT };
