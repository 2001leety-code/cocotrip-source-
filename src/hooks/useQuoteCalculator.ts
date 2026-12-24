// useQuoteCalculator — pricing_spec.json SSOT 기반 실시간 견적 훅
// 정책 B (2026-05-07 사용자 확정):
//   1. spec.daily_tour_prices key 매칭 → 기존 가격
//   2. distance_matrix lookup → entry.priceKRW
//   3. matrix miss → 공항·서울 편도는 실제 도로 km(charterFare), 그 밖은 Geocoding km × 차량별 공식
//   4. 거리를 못 재면 금액 없이 문의로 (2026-12-23: 손님이 km 를 적던 칸은 없앴다 — 3 만 적어도 3km 값이 나왔다)
// zone fallback 폐기 — 충청권 평균 200km로 모든 도시 균일 가격이 비현실적.
//
// 옵션 C-FINAL (2026-05-12):
//   airport_transfer 자유입력 fallback 은 calcPickupTransferFormula (4-tier) 적용.
//   day_tour / multi_day 는 기존 calcIntercityFormula (왕복 × 차량 배수) 유지.
//
// async 처리 — Geocoding은 fetch이므로 useEffect + useState 패턴.
import { useEffect, useMemo, useState } from 'react';
import {
  AIRPORT_TRANSFER_PRICES,
  DAILY_TOUR_PRICES,
  EXTRA_CHARGES,
  DISTANCE_MATRIX,
  SERVICE_CONFIG,
  AIRPORT_TRANSFER_PRICING_FORMULA,
  VEHICLE_INTERCITY,
  FARE_SPEC,
  CAPTAIN_PREMIUM_KRW,
  dayTourVehicleKrw,
} from '@/data/charterPricing';
import { placeFeeKrw } from '../../api/_shared/place-facts.js';
import type { WizardState, QuoteBreakdown, QuoteAddon, VehicleType } from '@/components/charter/types';
import {
  normalizeDestinationToMatrixKey,
  getMatrixKeyAlternatives,
} from '@/components/charter/destinationKeyMap';
import { tourHourlyPay } from '@/components/charter/resolveProductType';
import { dayTourCardKey, dayTourFloorKrw } from '@/components/charter/dayTourCard';
import { resolveKm, resolveKmFromCoords } from '@/lib/calculatorDistance';
import { calcSimpleByVehicle, tollEstimate } from '@/lib/calculator';
import { calcTransferQuote, curatedStariaKRW, fourTierStariaKRW, stopsStariaKRW, captainPremiumKrwFor } from '@/lib/transferQuote';
import { dayTourEnds, fareDestKey, fareOriginKey, ferryDayTour, roadKmRequest, roadKmStariaKrw } from '@/lib/charterFare';
import { hasStops, routeCoordsFromState, useRouteKm } from '@/lib/charterRouteKm';
import { airportRouteKrw, farRoadKm } from '../../api/_shared/far-fare.js';
import { discountV2Enabled } from '@/lib/discountFlags';
import { DISCOUNT_V2_MULTIDAY_PCT } from '@/lib/multidayQuote';
import { MAX_CHARTER_DAYS, charterExtrasKrw, charterTripDays, withDerivedNight } from '@/lib/charterExtras';

// 차종별 배수 — 권역 정의 가격(daily_tour_prices / matrix.priceKRW)에 곱해서 적용.
// 2026-05-03 사용자 정책: sprinter 1.45→2.0, bus 2.3→3.0. resolveProductType.ts와 동기화.
// staria_9(9인승) = staria 와 동일가(1.0). bus 는 결제 불가(협의 → null 반환). 안전상 3.0.
const VEHICLE_MULTIPLIER: Record<VehicleType, number> = {
  staria: 1.0,
  staria_9: 1.0,
  sprinter: 2.0,
  bus: 3.0,
};

// pricing_spec.json staria.intercity 기준 (rate_per_km: 1000) — 매트릭스 km만 알 때 사용.
// 옵션 C-FINAL 이후 SSOT VEHICLE_INTERCITY.staria 와 일치 확인됨 — hardcode 보조용.
const STARIA_BASE_FEE = 50_000;
const STARIA_RATE_PER_KM = 1000;

// Formula 1 (Pickup/Transfer one-way) — SSOT airport_transfer_pricing_formula 기반.
// 검증 (운영자 PR #381 자연 도출):
//   PUS → 해운대 (30km)         : flat ₩77K ✓
//   ICN → 부산 (450km, toll ₩67K): ₩463K + 150×0.85 + 67 = ₩658K ≈ ₩660K ✓
//   ICN → 명동 (55km)           : ₩77K + 25×1.8 = ₩122K
//   ICN → 강남 (70km)           : ₩77K + 40×1.8 = ₩149K
//   CJU → 중문 (40km)           : ₩77K + 10×1.8 = ₩95K
export function calcPickupTransferFormula(
  km: number,
  vehicleType: VehicleType,
  includeToll: boolean = true,
): { krw: number; breakdown: { base: number; perKm: number; toll: number } } | null {
  // Bus 는 협의 (formula 미적용). staria_9 는 staria 기준(아래 staria formula 사용).
  if (vehicleType === 'bus') return null;
  const safeKm = Number.isFinite(km) && km > 0 ? km : 0;
  if (safeKm === 0) return null;

  const f = AIRPORT_TRANSFER_PRICING_FORMULA.staria;
  let priceKRW: number;
  let baseKRW = f.tier1_price_krw;
  let perKmKRW = 0;

  if (safeKm <= f.tier1_flat_km) {
    // Tier 1: 0-30km flat
    priceKRW = f.tier1_price_krw;
  } else if (safeKm <= f.tier2_max_km) {
    // Tier 2: 30-100km
    perKmKRW = (safeKm - f.tier1_flat_km) * f.tier2_per_km_krw;
    priceKRW = f.tier1_price_krw + perKmKRW;
  } else if (safeKm <= f.tier3_max_km) {
    // Tier 3: 100-300km
    const tier2Cap = (f.tier2_max_km - f.tier1_flat_km) * f.tier2_per_km_krw;
    perKmKRW = tier2Cap + (safeKm - f.tier2_max_km) * f.tier3_per_km_krw;
    priceKRW = f.tier1_price_krw + perKmKRW;
  } else {
    // Tier 4: 300km+
    const tier2Cap = (f.tier2_max_km - f.tier1_flat_km) * f.tier2_per_km_krw;
    const tier3Cap = (f.tier3_max_km - f.tier2_max_km) * f.tier3_per_km_krw;
    perKmKRW = tier2Cap + tier3Cap + (safeKm - f.tier3_max_km) * f.tier4_per_km_krw;
    priceKRW = f.tier1_price_krw + perKmKRW;
  }

  const toll = includeToll && f.include_toll ? tollEstimate(safeKm) : 0;
  priceKRW += toll;

  // Sprinter 는 staria × multiplier_vs_staria
  if (vehicleType === 'sprinter') {
    const mult = AIRPORT_TRANSFER_PRICING_FORMULA.sprinter.multiplier_vs_staria;
    priceKRW = Math.round(priceKRW * mult);
    baseKRW = Math.round(baseKRW * mult);
    perKmKRW = Math.round(perKmKRW * mult);
  } else {
    priceKRW = Math.round(priceKRW);
  }

  return {
    krw: priceKRW,
    breakdown: {
      base: baseKRW,
      perKm: perKmKRW,
      toll,
    },
  };
}

// Bus는 결제 불가 — 항상 협의(상담 폼) 신호. staria/staria_9/sprinter 는 견적/결제 가능.
function isInquiryOnly(vehicle: VehicleType): boolean {
  return vehicle === 'bus';
}

function matrixLookup(origin: string, destination: string): { km?: number; hours?: number; priceKRW?: number } | null {
  const candidates = getMatrixKeyAlternatives(destination);
  for (const dest of candidates) {
    const key = `${origin}→${dest}`;
    const entry = (DISTANCE_MATRIX as unknown as Record<string, unknown>)[key];
    if (entry && typeof entry === 'object') {
      return entry as { km?: number; hours?: number; priceKRW?: number };
    }
  }
  return null;
}

// 결제(lookupMatrixKm)는 거꾸로 적힌 구간도 읽는다 — 당일 투어·여러 날은 화면도 같이 읽어야 값이 같다.
function matrixLookupBothWays(origin: string, destination: string) {
  return matrixLookup(origin, destination) || matrixLookup(destination, origin);
}

function tryResolveCustomDestination(state: WizardState): string | null {
  if (state.service === 'airport_transfer' || state.service === 'transfer') return fareDestKey(state);
  if (state.destinationKey) return state.destinationKey;
  // 여러 날: 결제(resolveDestMatrixKey)는 주소를 고를 때 찾아 둔 도시를 먼저 읽는다 — 화면도 같이.
  if (state.service === 'multi_day' && state.destinationCustomMatched) return state.destinationCustomMatched;
  if (!state.destinationCustom) return null;
  return normalizeDestinationToMatrixKey(state.destinationCustom);
}

// 매트릭스 km만 있을 때 — staria 공식 × 차종 배수.
function calcIntercityFormula(vehicle: VehicleType, km: number): number {
  const staria = STARIA_BASE_FEE + km * 2 * STARIA_RATE_PER_KM;
  return Math.round(staria * VEHICLE_MULTIPLIER[vehicle]);
}

// (야간할증 계산은 2026-07-18 부터 src/lib/charterExtras.ts charterExtrasKrw 로 일원화 —
//  청구 정본 api/_shared/charter-extras.js 미러.)

// 외부 거리 입력 (Geocoding 결과). 동기 함수 — useEffect에서 호출.
// roadKm: 표에 없는 곳까지 잰 실제 도로 km (공항·서울 편도).
// routeKm (FEATURE_CHARTER_WAYPOINTS): 경유지 경로 km(서버 /api/charter-route-km). transfer/multi_day 에서
//   matrix·externalKm 보다 **우선**(detour 반영). 결제(createPaypalOrder)도 동일 좌표로 재조회 → 표시가==청구가.
function calculateQuoteWithKm(state: WizardState, externalKm: number | null, routeKm: number | null = null, roadKm: number | null = null): QuoteBreakdown | null {
  const warnings: string[] = [];
  if (!state.service || !state.vehicle) return null;

  const mode = state.service;
  const vehicle = state.vehicle;
  const svcCfg = (SERVICE_CONFIG as unknown as Record<string, {
    show_meals: boolean;
    show_attractions: boolean;
    meals_count_default?: number;
    meal_per_person?: number;
  }>)[mode];

  const includes = ['fuel', 'tolls', 'parking'];
  const excludes = ['meals', 'attractions', 'drinks', 'shopping'];

  const resolvedDest = tryResolveCustomDestination(state);
  let needsCustomQuote = false;

  // Bus/VIP는 즉시 needsCustomQuote — 결제 불가 신호.
  if (isInquiryOnly(vehicle)) {
    needsCustomQuote = true;
  }

  let vehicleChargeKRW = 0;
  let source: QuoteBreakdown['source'] = 'formula';
  let distanceKm: number | undefined;
  let durationHours: number | undefined;
  // 영수증 분해 (PR-F) — formula 일 때 base/distance/toll 채움. package/matrix 일 때 isPackage=true.
  let receiptBase: number | undefined;
  let receiptDistance: number | undefined;
  let receiptToll: number | undefined;
  let receiptIsPackage = false;
  let receiptIsDayMinimum = false;
  const tourCard = dayTourCardKey(state); // 카드를 눌렀거나 주소로 적은 먼 곳 — resolveProductType 과 같은 함수
  const hourly = tourHourlyPay(state); // 시간제 투어로 바로 결제되는 여정 — 화면도 결제와 같은 값(캡틴시트 포함)

  if (!isInquiryOnly(vehicle)) {
    if ((mode as string) === 'kpop_shuttle') {
      // 2026-12-20: 이제 안 파는 상품 — 옛 화면이 저장한 값이 들어와도 다른 상품의 값으로 흘러가지 않게 한다(값 없음).
      needsCustomQuote = true;
    } else if (mode === 'airport_transfer') {
      // 1. 권역 정의 (AIRPORT_TRANSFER_PRICES) 우선
      if (state.destinationKey && AIRPORT_TRANSFER_PRICES[state.destinationKey]) {
        vehicleChargeKRW = Math.round(AIRPORT_TRANSFER_PRICES[state.destinationKey].priceKRW * VEHICLE_MULTIPLIER[vehicle]);
        source = 'matrix';
        receiptIsPackage = true;
      } else if (state.origin && resolvedDest) {
        // 2. matrix lookup
        const m = matrixLookup(state.origin, resolvedDest);
        if (m?.priceKRW) {
          vehicleChargeKRW = Math.round(m.priceKRW * VEHICLE_MULTIPLIER[vehicle]);
          distanceKm = m.km; durationHours = m.hours; source = 'matrix';
          receiptIsPackage = true;
        } else if (m?.km) {
          vehicleChargeKRW = Math.round((airportRouteKrw(FARE_SPEC, state.origin, resolvedDest) ?? calcIntercityFormula('staria', m.km)) * VEHICLE_MULTIPLIER[vehicle]);
          distanceKm = farRoadKm(state.origin, resolvedDest) ?? m.km; durationHours = m.hours; source = 'formula';
          receiptIsPackage = true;
        }
      }
      // 표에 없는 곳 — 실제 도로 km. 차종 배수는 주소 요금이 쓰던 그대로.
      const roadStaria = vehicleChargeKRW === 0 && roadKm != null ? roadKmStariaKrw(state, roadKm, null) : null;
      if (roadStaria != null) {
        vehicleChargeKRW = Math.round(roadStaria * (vehicle === 'sprinter' ? AIRPORT_TRANSFER_PRICING_FORMULA.sprinter.multiplier_vs_staria : 1));
        distanceKm = roadKm!; source = 'formula'; receiptIsPackage = true;
      }
      // 3. matrix miss + externalKm (Geocoding) → Pickup/Transfer Formula 1 (4-tier)
      //    옵션 C-FINAL 2026-05-12: airport_transfer 는 단방향이므로 calcSimpleByVehicle (왕복식) 대신
      //    calcPickupTransferFormula 사용. SSOT airport_transfer_pricing_formula 기반.
      if (vehicleChargeKRW === 0 && externalKm != null && externalKm > 0) {
        const formula = calcPickupTransferFormula(externalKm, vehicle, true);
        if (formula) {
          vehicleChargeKRW = formula.krw;
          distanceKm = externalKm; source = 'formula';
          receiptBase = formula.breakdown.base;
          receiptDistance = formula.breakdown.perKm;
          receiptToll = formula.breakdown.toll;
        }
      }
      // 4. Geocoding fail / km 없음 → needsCustomQuote
      if (vehicleChargeKRW === 0 && state.destinationCustom) {
        needsCustomQuote = true;
      }
    } else if (mode === 'day_tour') {
      // 1. 권역 정의 (DAILY_TOUR_PRICES) 우선
      if (tourCard) {
        // 차종 고정값(서울 시내 스프린터 ₩600,000) 우선, 없으면 기본가 × 배수 — resolveProductType 와 같은 함수.
        vehicleChargeKRW = dayTourVehicleKrw(tourCard, vehicle, VEHICLE_MULTIPLIER[vehicle]) ?? 0;
        source = 'package';
        receiptIsPackage = true;
      } else if (hourly) {
        vehicleChargeKRW = hourly.total;
        distanceKm = hourly.km; durationHours = matrixLookupBothWays(hourly.originKey, hourly.destKey)?.hours; source = 'formula';
        receiptIsPackage = true;
      } else if (state.origin && resolvedDest && !ferryDayTour(state)) {
        // 2. matrix lookup
        const m = matrixLookup(state.origin, resolvedDest);
        if (m?.km) {
          vehicleChargeKRW = calcIntercityFormula(vehicle, m.km);
          distanceKm = m.km; durationHours = m.hours; source = 'formula';
          receiptIsPackage = true;
        }
      }
      // 3. matrix miss + externalKm → 단순 공식
      if (vehicleChargeKRW === 0 && externalKm != null && externalKm > 0) {
        const simple = calcSimpleByVehicle(vehicle, externalKm);
        if (simple) {
          vehicleChargeKRW = simple.krw;
          distanceKm = externalKm; source = 'formula';
          receiptBase = simple.breakdown.base;
          receiptDistance = simple.breakdown.perKm;
          receiptToll = simple.toll;
        }
      }
      // 4. 카드에도 시간제에도 없는 곳: 거리 값이 근교(부산 쪽은 부산) 카드보다 싸면 그 카드 값까지 올린다.
      const floor = tourCard || hourly || vehicleChargeKRW === 0 ? 0 : dayTourFloorKrw(state, VEHICLE_MULTIPLIER[vehicle]);
      if (vehicleChargeKRW < floor) {
        vehicleChargeKRW = floor;
        receiptBase = receiptDistance = receiptToll = undefined; // 거리 항목을 더해도 총액이 안 된다 → 한 줄로
        receiptIsPackage = true;
        receiptIsDayMinimum = true;
      }
      if (vehicleChargeKRW === 0 && state.destinationCustom) {
        needsCustomQuote = true;
      }
    } else if (mode === 'multi_day') {
      // 1박 이상: 매트릭스 또는 externalKm 기반 + 일당 운영비 + 숙박비
      // P1 #6 fix (옵션 C-FINAL 2026-05-12): 차종별 daily/overnight 분기.
      //   staria  : daily ₩200K + overnight ₩130K (SSOT staria.intercity)
      //   sprinter: daily ₩280K + overnight ₩180K (SSOT sprinter.intercity)
      //   기존 hardcode (200K/130K) 는 sprinter 도 staria 값 적용 → underprice.
      const ic = VEHICLE_INTERCITY[vehicle as 'staria' | 'staria_9' | 'sprinter'] ?? VEHICLE_INTERCITY.staria;
      const daily = ic.daily_service_fee;
      const overnight = ic.overnight_driver_fee;
      const tourDays = charterTripDays(state);
      const nights = Math.max(0, tourDays - 1);

      let kmForFormula: number | null = null;
      // 경유지가 있는데 그 길을 못 쟀으면 곧장 가는 값을 대신 보여 주지 않는다(문의로) — transfer 와 같은 규칙.
      const stopsUnmeasured = !(routeKm != null && routeKm > 0) && hasStops(state);
      // 경유지 경로 km 우선 (matrix 직선 대신 detour 반영).
      if (routeKm != null && routeKm > 0) {
        kmForFormula = routeKm; distanceKm = routeKm; source = 'formula';
      }
      if (kmForFormula == null && !stopsUnmeasured && state.origin && resolvedDest) {
        const m = matrixLookupBothWays(state.origin, resolvedDest);
        if (m?.km) {
          kmForFormula = m.km; distanceKm = m.km; durationHours = m.hours; source = 'matrix';
        }
      }
      if (kmForFormula == null && !stopsUnmeasured && externalKm != null && externalKm > 0) {
        kmForFormula = externalKm; distanceKm = externalKm; source = 'formula';
      }
      if (tourDays > MAX_CHARTER_DAYS) {
        needsCustomQuote = true;
      } else if (kmForFormula != null) {
        const intercity = calcIntercityFormula(vehicle, kmForFormula);
        vehicleChargeKRW = intercity + daily * tourDays + overnight * nights;
        receiptIsPackage = true;
      } else if (state.destinationCustom || stopsUnmeasured) {
        needsCustomQuote = true;
      }
    } else if (mode === 'transfer') {
      // 도시간 transfer(편도/왕복 1회 이동, 2026-06-02). 가격 표시는 Step6 TransferReceipt(calcTransferQuote),
      // 결제가는 resolveProductType(charter_transfer)=calcTransferQuote 가 권위. 여기 vehicleChargeKRW 는
      // canAdvance(subtotalKRW>0) + displayKRW fallback 용. multiDayDiscount/lodging 미적용(transfer=숙박 없음).
      let kmT: number | null = null;
      // 경유지가 있는데 그 길을 못 쟀다(카드로 고른 곳은 좌표가 없어 잴 수 없다) → 곧장 가는 값을 대신 보여 주지 않는다(문의로).
      const stopsUnmeasured = !(routeKm != null && routeKm > 0) && hasStops(state);
      // 경유지 경로 km 우선 (matrix 직선 대신 detour 반영).
      if (routeKm != null && routeKm > 0) { kmT = routeKm; distanceKm = routeKm; source = 'formula'; }
      const fareOrigin = fareOriginKey(state);
      if (kmT == null && !stopsUnmeasured && fareOrigin && resolvedDest) {
        const m = matrixLookup(fareOrigin, resolvedDest);
        if (m?.km) { kmT = farRoadKm(fareOrigin, resolvedDest) ?? m.km; distanceKm = kmT; durationHours = m.hours; source = 'matrix'; }
      }
      const listed = kmT != null;
      if (kmT == null && roadKm != null) { kmT = roadKm; distanceKm = roadKm; source = 'formula'; }
      if (kmT == null && !stopsUnmeasured && externalKm != null && externalKm > 0) { kmT = externalKm; distanceKm = externalKm; source = 'formula'; }
      if (kmT != null) {
        const tripType = state.tripType === 'roundtrip' ? 'roundtrip' : 'oneway';
        // 2026-06-05 통일: curatedKRW = 매트릭스 priceKRW ‖ 4-tier(km)+톨 (백 charter-transfer-price 와 동일).
        // 경유지 시(routeKm): zone 직선 priceKRW 대신 경로 km 요금 — 백 hasRoute 경로와 동일.
        const curatedKRW = routeKm != null
          ? stopsStariaKRW(routeKm, routeCoordsFromState(state), resolvedDest)
          : ((fareOrigin && resolvedDest ? curatedStariaKRW(fareOrigin, resolvedDest) : null)
            ?? (!listed && roadKm != null ? roadKmStariaKrw(state, roadKm, externalKm) : fourTierStariaKRW(kmT)));
        const tq = curatedKRW != null ? calcTransferQuote({ curatedKRW, tripType, vehicle }, { discountV2: discountV2Enabled(), captainPremiumKrw: captainPremiumKrwFor(vehicle) }) : null;
        if (tq) { vehicleChargeKRW = tq.total; receiptIsPackage = true; }
        else needsCustomQuote = true;
      } else if (state.destinationCustom || stopsUnmeasured) {
        needsCustomQuote = true;
      }
    }

    // 7인승 캡틴시트 프리미엄 정액(₩33,000, SSOT CAPTAIN_PREMIUM_KRW) — multiplier 적용 직후,
    // 옵션/할증(야간·멀티데이 할인) 전에 가산. 표시가==청구가(P311): 백엔드(createPaypalOrder/
    // charter-multiday-price/tour-price)도 동일 SSOT 로 가산. 9인승(staria_9)=0.
    //   ⚠️ transfer 는 위 calcTransferQuote 가 자체적으로 프리미엄을 포함하므로 여기서 제외(중복 방지).
    const captainPremium = CAPTAIN_PREMIUM_KRW[vehicle] ?? 0;
    if (captainPremium > 0 && vehicleChargeKRW > 0 && mode !== 'transfer' && !hourly) {
      vehicleChargeKRW += captainPremium;
      if (receiptBase != null) receiptBase += captainPremium; // 영수증 항목을 더하면 총액이 되게 — 좌석 값은 기본료에
    }
  }

  if (vehicleChargeKRW === 0 && !needsCustomQuote) {
    warnings.push('견적을 산출하기에 입력이 부족합니다.');
  }

  // ── 멀티데이 할인 — 차량요금(코어)에만 적용 (2026-07-18 청구 공식 정렬) ──
  // 이전엔 (코어+옵션+야간할증) 전체에 할인해 표시가 청구(서버: 코어만 내부 할인 + 옵션·할증
  // 정액 가산)보다 낮게 나왔다. 순서 = 코어 할인 → 옵션 → 야간할증, 서버와 동일.
  let multiDayDiscountKRW = 0;
  let multiDayDiscountPercent = 0;
  if (mode === 'multi_day') {
    // dayDiff = 박수. endDate 는 inclusive(마지막 여행일) → dayDiff = endDate - startDate 일수,
    // 체류 일수(durationDays) = dayDiff + 1. (1박2일: dayDiff=1, 2박3일: dayDiff=2.)
    // 백엔드 SSOT (src/lib/multidayQuote.ts MULTIDAY_DISCOUNT_MIN_DAYS=3, 즉 3일+=2박+):
    //   할인 조건: durationDays >= 3  ↔  dayDiff >= 2
    const MULTIDAY_DISCOUNT_MIN_NIGHTS = 2; // multidayQuote.ts MULTIDAY_DISCOUNT_MIN_DAYS(3) - 1
    const dayDiff = state.startDate && state.endDate
      ? Math.round((new Date(state.endDate).getTime() - new Date(state.startDate).getTime()) / 86_400_000)
      : 0;
    if (dayDiff >= MULTIDAY_DISCOUNT_MIN_NIGHTS) {
      // v2(FEATURE_DISCOUNT_V2 ON, prod 현행) = 5% — 청구(calcMultiDayCharterKrw discountV2)와 동일.
      // 이전엔 무조건 10% 표시라 v2 환경에서 표시 < 청구 drift (Step5 스티키바 포함).
      const pct = discountV2Enabled()
        ? DISCOUNT_V2_MULTIDAY_PCT
        : (EXTRA_CHARGES.multiDayDiscountPercent || 10);
      multiDayDiscountPercent = pct;
      multiDayDiscountKRW = Math.round(vehicleChargeKRW * (pct / 100));
    }
  }
  const coreAfterDiscountKRW = vehicleChargeKRW - multiDayDiscountKRW;

  // ── 추가 옵션·야간할증 — 청구 정본(api/_shared/charter-extras.js) 미러 charterExtrasKrw 로 일원화 ──
  // 가이드(모든 차종 선택 옵션, 2026-12-07)·픽켓·카시트·야간 20% 기준액 규칙 전부 helper 안.
  const extras = isInquiryOnly(vehicle)
    ? { addons: [] as QuoteAddon[], addonsKRW: 0, surchargeKRW: 0, surchargePercent: 0, totalKRW: 0 }
    // night = pickupTime 재파생(withDerivedNight) — 서버 청구 override 와 동형 (2026-07-18 재점검).
    : charterExtrasKrw(coreAfterDiscountKRW, vehicle, withDerivedNight(state.options, state.pickupTime), mode === 'multi_day' ? charterTripDays(state) : 1);
  const addons: QuoteAddon[] = extras.addons;
  const surchargeKRW = extras.surchargeKRW;
  const surchargePercent = extras.surchargePercent;

  const subtotalKRW = coreAfterDiscountKRW + extras.totalKRW;

  // VAT 정보 — pricing_spec.json 의 vat_excluded 가 false 로 바뀌면 가산 처리. 현재는 부가세 포함 표기.
  const vatExcluded = (EXTRA_CHARGES as Record<string, unknown>).vatExcluded === true;
  const vatPercent = ((EXTRA_CHARGES as Record<string, unknown>).vatPercent as number) ?? 10;

  const showMeals = svcCfg?.show_meals ?? false;
  const showAttractions = svcCfg?.show_attractions ?? false;
  const pax = state.paxCount ?? 1;
  const days = Math.max(1, state.startDate && state.endDate ?
    Math.round((new Date(state.endDate).getTime() - new Date(state.startDate).getTime()) / 86_400_000) : 1);
  const mealPerMeal = svcCfg?.meal_per_person ?? 0;
  const mealsCount = svcCfg?.meals_count_default ?? 0;
  const estimatedMealsKRW = showMeals ? pax * mealPerMeal * mealsCount * days : 0;

  let estimatedAttractionsKRW = 0;
  if (showAttractions && tourCard) {
    const spots = DAILY_TOUR_PRICES[tourCard].spots ?? [];
    for (const spot of spots) {
      // 투어 화면과 같은 사실표.
      const fee = placeFeeKrw(spot);
      if (typeof fee === 'number') estimatedAttractionsKRW += fee * pax;
    }
  }

  // 영수증 분해 정보 — formula 일 때만 base/distance/toll 채움. 그 외 isPackage=true.
  const receipt = (receiptBase != null || receiptDistance != null || receiptToll != null || receiptIsPackage)
    ? {
        baseFeeKRW: receiptBase,
        distanceFeeKRW: receiptDistance,
        tollFeeKRW: receiptToll,
        isPackage: receiptIsPackage,
        ...(receiptIsDayMinimum ? { isDayMinimum: true } : {}),
      }
    : undefined;

  return {
    mode,
    source,
    vehicle,
    vehicleChargeKRW,
    addons,
    subtotalKRW,
    surchargeKRW,
    surchargePercent,
    multiDayDiscountKRW,
    multiDayDiscountPercent,
    vatExcluded,
    vatPercent,
    estimatedMealsKRW,
    estimatedAttractionsKRW,
    showMeals,
    showAttractions,
    includes,
    excludes,
    distanceKm,
    durationHours,
    warnings,
    needsCustomQuote,
    receipt,
  };
}

export type DistanceSourceLabel = 'matrix' | 'geocoding' | 'road' | null;

export interface QuoteCalculatorResult {
  quote: QuoteBreakdown | null;
  loading: boolean;
  distanceSource: DistanceSourceLabel;
}

// 권역 정의(AIRPORT_TRANSFER_PRICES / DAILY_TOUR_PRICES) 또는 matrix priceKRW 가 hit 인지 사전 체크 —
// 사전에 결정 가능한 케이스에서는 Geocoding 호출을 건너뛴다.
function hasSpecOrMatrixPrice(state: WizardState): boolean {
  if (!state.service) return false;
  const vehicle = state.vehicle;
  if (!vehicle || isInquiryOnly(vehicle)) return false;
  if (state.service === 'airport_transfer' && state.destinationKey && AIRPORT_TRANSFER_PRICES[state.destinationKey]) return true;
  if (dayTourCardKey(state)) return true;
  if (tourHourlyPay(state)) return true;
  const origin = state.service === 'transfer' ? fareOriginKey(state) : state.origin;
  const dest = origin ? tryResolveCustomDestination(state) : null;
  return !!origin && !!dest && !!(state.service === 'multi_day' ? matrixLookupBothWays : matrixLookup)(origin, dest);
}

// React 훅 — 표에 없는 곳의 거리 조회 + 로딩 상태 노출.
// routeKm (FEATURE_CHARTER_WAYPOINTS): 경유지 경로 km — CharterWizard/PaymentPanel 이 useCharterRouteKm 로
//   조회해 주입. transfer/multi_day 에서 matrix 보다 우선. 미전달=현행 동작(무경유).
export function useQuoteCalculator(state: WizardState, routeKm?: number | null): QuoteCalculatorResult {
  const canResolve = !!state.service && !!state.vehicle && !isInquiryOnly(state.vehicle);
  const matrixHit = canResolve && hasSpecOrMatrixPrice(state);
  const road = canResolve && !matrixHit ? roadKmRequest(state) : null;
  const roadResult = useRouteKm(road ? road.ends : null);
  const tour = canResolve && !matrixHit ? dayTourEnds(state) : null;
  const coords = tour ? (tour.byRoad ? resolveKmFromCoords(tour.origin.lat, tour.origin.lng, tour.dest.lat, tour.dest.lng) : null)
    : canResolve && !matrixHit &&
    typeof state.originLat === 'number' && typeof state.originLng === 'number' &&
    typeof state.destLat === 'number' && typeof state.destLng === 'number'
    ? resolveKmFromCoords(state.originLat, state.originLng, state.destLat, state.destLng)
    : null;
  const originLabel = state.origin != null ? state.origin : state.originCustom;
  const destLabel = state.destinationKey != null ? state.destinationKey : state.destinationCustom;
  const needsLookup = canResolve && !matrixHit && !coords && !tour && !road?.needed && !!originLabel && !!destLabel;
  const request = useMemo(() => needsLookup
    ? { origin: String(originLabel), destination: String(destLabel) }
    : null, [needsLookup, originLabel, destLabel]);
  const [resolved, setResolved] = useState<{
    request: typeof request;
    km: number | null;
    source: DistanceSourceLabel;
  } | null>(null);

  // 동기 거리와 로딩은 현재 입력에서 도출하고, 비동기 결과는 해당 요청에만 연결한다.
  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    resolveKm(request.origin, request.destination)
      .then(result => {
        if (cancelled) return;
        setResolved({ request, km: result?.km || null, source: result?.source || null });
      })
      .catch(() => {
        if (cancelled) return;
        setResolved({ request, km: null, source: null });
      });
    return () => { cancelled = true; };
  }, [request]);

  const current = request && resolved?.request === request ? resolved : null;
  const roadKm = roadResult.routeKm;
  // 재야 하는 길을 못 쟀으면 좌표 어림으로 값을 내지 않는다(문의로).
  const guess = coords && (!road?.needed || roadKm != null) ? coords.km : null;
  const externalKm = guess ?? current?.km ?? null;
  const distanceSource: DistanceSourceLabel = matrixHit ? 'matrix' : roadKm != null ? 'road' : guess != null ? 'geocoding' : current?.source || null;

  const quote = calculateQuoteWithKm(state, externalKm, routeKm ?? null, roadKm);
  // 카드로 고른 출발지에서 표에 없는 곳은 전에도 바로 결제가 없었다 — 값은 보여 주되 문의로 잇는다.
  if (quote && roadKm != null && state.origin !== 'CUSTOM') quote.askToBook = true;
  return { quote, loading: (!!request && !current) || roadResult.loading, distanceSource };
}

// 순수 동기 함수 — 매트릭스/권역 hit 케이스만 즉시 산출. 외부 km 없을 땐 호출 측에서 useQuoteCalculator 사용.
export function calculateQuote(state: WizardState): QuoteBreakdown | null {
  return calculateQuoteWithKm(state, null);
}
