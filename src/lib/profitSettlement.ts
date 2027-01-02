/**
 * Profit Settlement (M8 월별 손익) — PURE 손익 계산 추출.
 *
 * src/components/admin/ProfitSettlement.tsx 가 인라인으로 갖고 있던 매출/비용/순이익/마진/환율
 * 계산을 byte-identical 하게 옮긴 것. 컴포넌트는 Firestore 실시간 구독 + 편집 UI 만 담당하고,
 * "USD → KRW 환산 + 비용 합산 + 순이익 + 마진" 산수는 여기서 deterministic 하게 계산.
 *
 * ⚠️ BEHAVIOR-PRESERVING (test/admin-financial-coverage):
 *   환율 기본값(1380), revenueKRW = round(USD × FX), totalRevenue = revenueKRW + OT수금,
 *   totalCost = 6개 비용 합, netProfit, margin = round(netProfit/totalRevenue × 100),
 *   합계(totalRev/totalCost/totalProfit/avgMargin) 전부 원본 ProfitSettlement.tsx 와 동일.
 *   값/계수/공식 변경 0 — coverage 목적.
 */

/** 운영자 편집 가능한 건별 비용 (KRW). ProfitSettlement.tsx CostRow 와 동일. */
export interface CostRow {
  overtimeKRW: number;
  driverFee: number;
  fuelCost: number;
  tollCost: number;
  parkingCost: number;
  mealCost: number;
  otherCost: number;
}

/** 모든 비용 0 — 비용 미입력 예약 기본값. */
export const EMPTY_COST: CostRow = {
  overtimeKRW: 0, driverFee: 0, fuelCost: 0, tollCost: 0, parkingCost: 0, mealCost: 0, otherCost: 0,
};

/**
 * 결제한 때의 원화도 환율도 적혀 있지 않아, 지금 환율로 어림해야 하는 예약인가.
 * 실제 환율을 못 받은 날 이런 예약을 0원이나 지어낸 값으로 세지 않으려고 화면이 묻는다 (2026-12-26, 전에는 1,450원으로 채웠다).
 */
export function needsRate(b: { tourPriceUSD: number; amountKRW?: number; capturedExchangeRate?: number }): boolean {
  return b.tourPriceUSD > 0 && !((b.amountKRW || 0) > 0) && !((b.capturedExchangeRate || 0) > 0);
}

/**
 * 받은 돈이 원화로도 달러로도 안 적힌 예약(달력에서 손으로 넣은 예약). 0원에 판 것이 아니다 (2026-12-28).
 * 매출을 모르면 순이익도 모르므로, 화면은 이런 예약을 순이익과 마진에서 빼고 몇 건을 뺐는지 말한다.
 * 적어 둔 비용과 추가 수금은 진짜로 오간 돈이라 매출과 비용 합계에 그대로 센다.
 */
export const paidUnknown = (b: { paidUnknown?: boolean }): boolean => b.paidUnknown === true;

/** enrichBooking 가 계산하는 건별 손익 파생값 (KRW). */
export interface EnrichedFinancials {
  revenueKRW: number;       // 투어가 원화 환산 — capturedAmountKRW 우선, 없으면 round(USD × 유효환율). 만나는 날 받는 잔금이 있으면 더한 값
  totalRevenue: number;     // revenueKRW + OT수금(현장 추가 수금)
  totalCost: number;        // 기사비 + 유류 + 톨 + 주차 + 식비 + 기타
  netProfit: number;        // totalRevenue - totalCost
  margin: number;           // round(netProfit / totalRevenue × 100), 매출 0 이면 0
  usedExchangeRate: number; // 실제 계산에 사용된 환율 (capturedRate > capturedAmountKRW역산 > fallback 순)
}

/** 합계 KPI. */
export interface SettlementTotals {
  totalRev: number;
  totalCost: number;
  totalProfit: number;
  avgMargin: number;
}

/**
 * 건별 손익 파생값 계산. ProfitSettlement.tsx enriched useMemo 의 산수와 byte-identical.
 *
 * @param tourPriceUSD 투어가 (USD)
 * @param cost 건별 비용 (KRW). 미입력 시 EMPTY_COST.
 * @param exchangeRate USD→KRW 환율 폴백 (화면이 받은 실제 환율). 못 받았으면 0 — 화면이 needsRate 로 가려야 한다.
 *   거래시점 값이 있을 때는 아래 옵션 인자가 우선하고 이 값은 무시된다.
 * @param capturedAmountKRW (옵션) capturePaypalOrder 가 저장한 실제 청구 KRW.
 *   있으면 USD×환율 재환산 없이 이 값을 그대로 revenueKRW 로 사용 (가장 정확).
 * @param capturedRate (옵션) capturePaypalOrder 가 저장한 거래시점 환율.
 *   capturedAmountKRW 가 없고 이 값이 있으면 round(USD × capturedRate) 로 계산.
 *   둘 다 없으면 fallback exchangeRate 사용.
 *
 * @param balanceKRW (옵션) 만나는 날 원화로 받는 잔금 (2027-01-02). 환율과 상관없이 그대로 더한다. 먼저 받은 돈만 세면
 *   보증금만 받은 예약이 기사비를 적는 순간 큰 손해로 보인다.
 *
 * 하위호환: 기존 호출부(옵션 인자 없음)는 동작 변경 없음.
 */
export function enrichBooking(
  tourPriceUSD: number,
  cost: CostRow,
  exchangeRate: number,
  capturedAmountKRW?: number,
  capturedRate?: number,
  balanceKRW = 0,
): EnrichedFinancials {
  // 거래시점 KRW 우선 → 거래시점 환율 → 현재 라이브 환율(폴백)
  const effectiveRate = (capturedRate && capturedRate > 0) ? capturedRate : exchangeRate;
  const revenueKRW = ((capturedAmountKRW && capturedAmountKRW > 0)
    ? capturedAmountKRW
    : Math.round(tourPriceUSD * effectiveRate)) + balanceKRW;
  const totalRevenue = revenueKRW + cost.overtimeKRW;
  const totalCost = cost.driverFee + cost.fuelCost + cost.tollCost + cost.parkingCost + cost.mealCost + cost.otherCost;
  const netProfit = totalRevenue - totalCost;
  const margin = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;
  // usedExchangeRate: capturedAmountKRW 를 그대로 쓴 경우에는 역산(소수점 버림), 아니면 effectiveRate
  const usedExchangeRate = (capturedAmountKRW && capturedAmountKRW > 0 && tourPriceUSD > 0)
    ? Math.round(capturedAmountKRW / tourPriceUSD)
    : effectiveRate;
  return { revenueKRW, totalRevenue, totalCost, netProfit, margin, usedExchangeRate };
}

/**
 * 합계 KPI 계산. ProfitSettlement.tsx 의 totalRev/totalCost/totalProfit/avgMargin 와 byte-identical.
 *
 * @param rows enrichBooking 결과(최소 totalRevenue/totalCost 포함) 배열
 */
export function summarizeSettlement(
  rows: ReadonlyArray<Pick<EnrichedFinancials, 'totalRevenue' | 'totalCost'>>,
): SettlementTotals {
  const totalRev = rows.reduce((s, e) => s + e.totalRevenue, 0);
  const totalCost = rows.reduce((s, e) => s + e.totalCost, 0);
  const totalProfit = totalRev - totalCost;
  const avgMargin = totalRev > 0 ? Math.round((totalProfit / totalRev) * 100) : 0;
  return { totalRev, totalCost, totalProfit, avgMargin };
}
