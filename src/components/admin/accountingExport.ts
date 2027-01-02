/**
 * 회계자료 엑셀 내보내기 (법인 세무사 제출용) — 2026-06-02.
 *
 * 운영자 요청: 월별 손익 데이터를 한국 법인 회계자료 엑셀로 내보내기.
 * 딥서치(3 에이전트) 결과 반영 — 핵심 설계 원칙:
 *
 *  1. 🔴 세무 판단을 코드에 박지 않는다. 매출유형(과세/영세율)·부가세·계정과목은 모두
 *     "잠정(빈칸) + 세무사확인필요=Y". 이유: 국세청 예규(서면-2016-법령해석부가-3979)상
 *     PayPal 외화 용역대금은 영세율(0%) 미적용 가능성 → 우리가 단정하면 세무 사고.
 *     엑셀은 "세무사가 보고 판단할 깨끗한 원천 데이터"로만.
 *  2. 거래일 환율 기준. 결제 시점에 booking 에 저장된 capturedExchangeRate / amountKRW
 *     (PR #425) 를 사용 — 화면의 실시간 환율(추정) 아님. 외화 원화환산은 거래일 환율이 원칙.
 *     구버전 booking(환율 미저장)은 fallbackRate(현재 환율)로 추정 + "추정" 출처 표기.
 *  3. USD 원금·거래일 환율·주문ID 등 원천 데이터 무손실 보존 → 세무사가 어떤 기준을 택하든 재계산 가능.
 *
 * 산수는 `profitSettlement.ts` 의 enrichBooking 을 그대로 재사용(환율만 거래일 환율로 주입) — SSOT.
 * write-excel-file 은 버튼 클릭 시 동적 import(lazy) → 메인/어드민 entry 번들 영향 0.
 */
import type { Cell, SheetData } from 'write-excel-file/browser';
import { enrichBooking, EMPTY_COST, type CostRow } from '@/lib/profitSettlement';
import { kstDatePlusDays } from '@/lib/bookingDateChange';

/** write-excel-file 다중시트 한 장 (Sheet<FileContent> 의 우리 사용 부분만 — 이미지/조건부서식 미사용). */
interface XlsxSheet {
  data: SheetData;
  sheet: string;
  columns?: { width?: number }[];
  stickyRowsCount?: number;
}

/** ProfitSettlement → 회계 export 입력 (예약 1건). */
export interface AccountingInputBooking {
  bookingId: string;        // = PayPal orderID (doc ID)
  productType: string;      // 상품유형
  tourDate: string;         // 거래일(투어일) YYYY-MM-DD
  customer: string;         // 고객명
  amountUSD: number;        // 결제 외화 원금 (USD)
  amountKRW?: number;       // 거래일 원화 (capture 시점 저장, PR #425+). 없으면 추정.
  capturedExchangeRate?: number; // 거래일 환율 (capture 시점 저장). 없으면 fallback.
  wonOnly?: boolean;        // 원화로 받은 돈뿐인 예약 — 달러도 환율도 없다. amountKRW 가 받은 금액
  balanceKRW?: number;      // 만나는 날 현장에서 원화로 받는 잔금
  dueKRW?: number;          // 그 가운데 아직 안 받은 것
  balanceMethod?: string;   // 받았으면 card / cash
  balancePaidAtMs?: number; // 현장 잔금을 받은 때
  paidOnIsEntry?: boolean;  // 견적 화면에서 받은 잔금 — 받은 날 칸이 없어 단추를 누른 날만 안다
  paidReceipt?: string;     // 미리 받은 돈의 현금영수증 (hand-amount.js paidReceiptState)
  cashReceipt?: string;     // 현금으로 받은 잔금의 현금영수증: 끊음 / 아직 안 끊음 / 확인 필요 (hand-amount.js receiptState)
  paidUnknown?: boolean;    // 금액이 안 적힌 예약 — 0원이 아니다. 순이익과 마진에서 뺀다(정산 화면과 같게)
  status?: string;          // CONFIRMED / CANCELED ...
  paymentMethod?: string;   // 결제수단 (기본 PayPal)
  closed?: boolean;         // 취소·전액 환불 — 매출 0원으로 넘어오고, 이미 쓴 비용만 싣는다
}

export interface AccountingSalesRow {
  date: string; orderId: string; customer: string; product: string;
  amountUSD: number; exchangeRate: number; exchangeRateSource: string;
  revenueKRW: number; balanceKRW: number; balanceState: string; balancePaidOn: string; cashReceipt: string; paidReceipt: string; paidUnknown: boolean; overtimeKRW: number; status: string; paymentMethod: string; currency: 'USD' | 'KRW';
}
export interface AccountingCostRow {
  date: string; orderId: string; product: string;
  driverFee: number; fuelCost: number; tollCost: number; parkingCost: number;
  mealCost: number; otherCost: number; costTotal: number;
}
export interface AccountingFxRow {
  date: string; orderId: string; amountUSD: number; exchangeRate: number; revenueKRW: number; source: string;
}
export interface AccountingSummary {
  period: string; count: number;
  totalRevenueKRW: number; totalCostKRW: number; netProfitKRW: number; marginPct: number;
  noneKnown: boolean;       // 금액을 아는 예약이 하나도 없다 — 총 매출과 순이익을 0원이라고 하지 않는다
  unknownCount: number;     // 금액을 몰라 순이익과 마진에서 뺀 예약
  unknownCostKRW: number; unknownOvertimeKRW: number; // 그 예약에 적어 둔 비용과 추가 수금 (총 비용과 총 매출에는 들어 있다)
  dueKRW: number;           // 총 매출 가운데 아직 못 받은 현장 잔금
  upcomingKRW: number;      // 총 매출 가운데 아직 안 간 투어 몫 (투어를 마친 날의 매출이라 그 전에는 매출로 신고할 돈이 아니다)
}
export interface AccountingData {
  sales: AccountingSalesRow[]; costs: AccountingCostRow[]; fx: AccountingFxRow[]; summary: AccountingSummary;
}

export const RATE_SOURCE_STORED = '저장(결제한 날)';
export const RATE_SOURCE_ESTIMATED = '추정(현재환율)';
export const RATE_SOURCE_WON = '원화로 받음';

/** 현장 잔금이 지금 어떤가. 안 받은 돈을 받은 돈으로, 카드로 받은 돈을 현금으로 읽지 않게 (현금 10만 원부터는 현금영수증 의무). */
const balanceStateOf = (b: AccountingInputBooking): string => {
  if (!(Number(b.balanceKRW) > 0)) return '';
  if (Number(b.dueKRW) > 0) return '아직 안 받음';
  return b.balanceMethod === 'card' ? '카드로 받음' : b.balanceMethod === 'cash' ? '현금으로 받음' : '받음';
};

/**
 * 회계 원천 데이터 계산 (PURE — 테스트 가능). 거래일 환율 기준.
 * 매출 원화 = 저장된 amountKRW 우선(= round(USD×거래일환율)), 없으면 enrichBooking 재계산.
 * 원화로 받은 돈(통장 입금, 현장 잔금)은 환율을 쓰지 않고 그대로 적는다 (2027-01-02, 전에는 원화로만 받은 예약이 매출 0원으로 나갔다).
 * 합계는 profitSettlement 의미와 동일: 총매출 = Σ(원화매출 + 현장잔금 + OT수금), 총비용 = Σ(6개 비용).
 */
export function computeAccountingData(
  bookings: ReadonlyArray<AccountingInputBooking>,
  costsById: ReadonlyMap<string, CostRow>,
  fallbackRate: number,
  period: string,
  today = '',
): AccountingData {
  const sales: AccountingSalesRow[] = [];
  const costs: AccountingCostRow[] = [];
  const fx: AccountingFxRow[] = [];
  let totalRevenueKRW = 0;
  let totalCostKRW = 0;
  let dueKRW = 0;
  let upcomingKRW = 0;
  let unknownCount = 0;
  let unknownCostKRW = 0;
  let unknownOvertimeKRW = 0;

  for (const b of bookings) {
    const hasCaptured = Number.isFinite(b.capturedExchangeRate) && (b.capturedExchangeRate as number) > 0;
    const inWon = b.wonOnly === true && Number(b.amountKRW) > 0;
    const balanceKRW = b.balanceKRW || 0;
    const noPaid = b.amountUSD === 0 && !inWon && (balanceKRW > 0 || b.paidUnknown === true); // 미리 받은 돈이 없거나 모른다. 환율도 결제수단도 없다
    const rate = inWon || noPaid ? 0 : hasCaptured ? (b.capturedExchangeRate as number) : fallbackRate;
    const source = noPaid ? '' : inWon ? RATE_SOURCE_WON : hasCaptured ? RATE_SOURCE_STORED : RATE_SOURCE_ESTIMATED;
    const cost = costsById.get(b.bookingId) || EMPTY_COST;
    // 산수 SSOT 재사용 — 환율만 거래일 환율로 주입.
    const e = enrichBooking(b.amountUSD, cost, rate);
    // 거래일 원화: 저장값(amountKRW) 우선(권위), 없으면 enrichBooking 계산값(동일 공식).
    const revenueKRW = ((hasCaptured || inWon) && Number.isFinite(b.amountKRW) && (b.amountKRW as number) > 0)
      ? (b.amountKRW as number)
      : e.revenueKRW;

    sales.push({
      date: b.tourDate, orderId: b.bookingId, customer: b.customer, product: b.productType,
      amountUSD: b.amountUSD, exchangeRate: rate, exchangeRateSource: source,
      revenueKRW, balanceKRW, balanceState: balanceStateOf(b), balancePaidOn: b.balancePaidAtMs ? `${kstDatePlusDays(0, b.balancePaidAtMs)}${b.paidOnIsEntry ? ' (적은 날)' : ''}` : '', cashReceipt: b.cashReceipt || '', paidReceipt: b.paidReceipt || '', paidUnknown: b.paidUnknown === true, overtimeKRW: cost.overtimeKRW, currency: inWon || noPaid ? 'KRW' : 'USD',
      status: b.status || '', paymentMethod: noPaid || b.paidUnknown ? '' : inWon && (!b.paymentMethod || b.paymentMethod === 'PayPal') ? '' : b.paymentMethod || 'PayPal',
    });
    costs.push({
      date: b.tourDate, orderId: b.bookingId, product: b.productType,
      driverFee: cost.driverFee, fuelCost: cost.fuelCost, tollCost: cost.tollCost,
      parkingCost: cost.parkingCost, mealCost: cost.mealCost, otherCost: cost.otherCost,
      costTotal: e.totalCost,
    });
    if (b.paidUnknown) { unknownCount += 1; unknownCostKRW += e.totalCost; unknownOvertimeKRW += cost.overtimeKRW; }
    else if (!inWon && !noPaid) fx.push({ date: b.tourDate, orderId: b.bookingId, amountUSD: b.amountUSD, exchangeRate: rate, revenueKRW, source });

    totalRevenueKRW += revenueKRW + balanceKRW + cost.overtimeKRW; // 총매출 = 원화매출 + 현장잔금 + OT수금 (profitSettlement 의미)
    totalCostKRW += e.totalCost;
    dueKRW += Number(b.dueKRW) || 0;
    if (today && b.tourDate > today) upcomingKRW += revenueKRW + balanceKRW + cost.overtimeKRW;
  }

  // 금액을 모르는 예약은 비용만 있어 손해로 보인다. 정산 화면처럼 순이익과 마진에서 뺀다.
  const knownRevenueKRW = totalRevenueKRW - unknownOvertimeKRW;
  const netProfitKRW = knownRevenueKRW - (totalCostKRW - unknownCostKRW);
  const marginPct = knownRevenueKRW > 0 ? Math.round((netProfitKRW / knownRevenueKRW) * 100) : 0;

  return {
    sales, costs, fx,
    summary: { period, noneKnown: unknownCount > 0 && !bookings.some((b) => !b.closed && !b.paidUnknown), count: bookings.filter((b) => !b.closed).length, totalRevenueKRW, totalCostKRW, netProfitKRW, marginPct, dueKRW, upcomingKRW, unknownCount, unknownCostKRW, unknownOvertimeKRW },
  };
}

// ── 셀 헬퍼 (write-excel-file Cell) ──────────────────────────────────────────
const KRW_FMT = '#,##0';
const USD_FMT = '$#,##0.00';
const HEAD_BG = '#1A1B26';
const head = (text: string): Cell => ({ value: text, fontWeight: 'bold', backgroundColor: HEAD_BG, textColor: '#FFFFFF', align: 'center' });
const txt = (value: string): Cell => ({ value, type: String });
const won = (value: number): Cell => ({ value, type: Number, format: KRW_FMT });
const usd = (value: number): Cell => ({ value, type: Number, format: USD_FMT });
const blank: Cell = { value: '' };                 // 세무 판단 잠정칸
const review: Cell = { value: 'Y', align: 'center' }; // 세무사확인필요

/**
 * 회계 데이터 → write-excel-file 다중 시트 (매출장 / 비용장 / 월별손익요약 / 환율기록).
 * 세무 판단 칸(매출유형·부가세·계정과목)은 잠정(빈칸) + 세무사확인필요=Y.
 */
export function buildAccountingSheets(data: AccountingData): XlsxSheet[] {
  const { sales, costs, fx, summary } = data;

  // 시트 1: 매출장
  const salesHead: Cell[] = ['투어 날짜', '주문ID', '고객', '상품유형', '결제통화', 'USD금액', '결제한 날 환율', '환율출처',
    '미리 받은 돈 원화액(KRW)', '현장잔금(KRW)', '잔금상태', '잔금 받은 날', '현금영수증(현장 현금 잔금)', '현금영수증(미리 받은 돈)', 'OT수금(KRW)', '매출유형(잠정)', '부가세액(잠정)', '결제수단', '상태', '세무사확인필요'].map(head);
  const salesData: Cell[][] = [salesHead, ...sales.map((r) => [
    txt(r.date), txt(r.orderId), txt(r.customer), txt(r.product), txt(r.paidUnknown ? '' : r.currency),
    ...(r.paidUnknown ? [blank, blank, blank, txt('금액 모름')] : [usd(r.amountUSD), won(r.exchangeRate), txt(r.exchangeRateSource), won(r.revenueKRW)]),
    r.paidUnknown ? blank : won(r.balanceKRW), txt(r.balanceState), txt(r.balancePaidOn), txt(r.cashReceipt), txt(r.paidReceipt), won(r.overtimeKRW), blank, blank, txt(r.paymentMethod), txt(r.status), review,
  ])];
  const salesCols = [{ width: 22 }, { width: 22 }, { width: 18 }, { width: 18 }, { width: 9 }, { width: 11 },
    { width: 11 }, { width: 14 }, { width: 22 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 24 }, { width: 24 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 11 }, { width: 11 }, { width: 13 }];

  // 시트 2: 매입·비용장
  const costHead: Cell[] = ['투어 날짜', '주문ID', '상품유형', '기사비', '유류비', '통행료', '주차비', '식대', '기타',
    '비용합계(KRW)', '계정과목(추정)', '세무사확인필요'].map(head);
  const costData: Cell[][] = [costHead, ...costs.map((r) => [
    txt(r.date), txt(r.orderId), txt(r.product),
    won(r.driverFee), won(r.fuelCost), won(r.tollCost), won(r.parkingCost), won(r.mealCost), won(r.otherCost),
    won(r.costTotal), blank, review,
  ])];
  const costCols = [{ width: 22 }, { width: 22 }, { width: 18 }, { width: 11 }, { width: 11 }, { width: 11 },
    { width: 11 }, { width: 11 }, { width: 11 }, { width: 14 }, { width: 16 }, { width: 13 }];

  // 시트 3: 월별 손익요약
  const known = (value: number): Cell => (summary.noneKnown ? txt('금액 모름') : won(value));
  const summaryData: Cell[][] = [
    [head('항목'), head('값')],
    [txt('기간'), txt(summary.period)],
    [txt('예약 건수'), { value: summary.count, type: Number, format: '#,##0"건"' }],
    [txt('총 매출 (결제한 날 환율 기준, KRW)'), known(summary.totalRevenueKRW)],
    [txt('  그중 아직 안 간 투어 (KRW)'), won(summary.upcomingKRW)],
    [txt('  그중 아직 못 받은 현장 잔금 (KRW)'), won(summary.dueKRW)],
    [txt('총 비용 (KRW)'), won(summary.totalCostKRW)],
    [txt('순이익 (KRW)'), known(summary.netProfitKRW)],
    ...(summary.unknownCount ? [
      [txt('  순이익에서 뺀 금액 모르는 예약'), { value: summary.unknownCount, type: Number, format: '#,##0"건"' }],
      [txt('  그 예약에 쓴 비용 (KRW)'), won(summary.unknownCostKRW)],
      [txt('  그 예약의 OT수금 (KRW)'), won(summary.unknownOvertimeKRW)],
    ] : []),
    [txt('평균 마진율'), summary.noneKnown ? txt('금액 모름') : { value: summary.marginPct, type: Number, format: '0"%"' }],
    [txt('비고'), txt('확정 예약만(취소·환불 예약은 매출 0원, 이미 쓴 비용만 포함하고 건수에서 제외) · 거래를 투어 날짜로 모으고 환율은 결제한 날 것을 씀 · 만나는 날 원화로 받는 잔금은 매출장의 현장잔금 칸에 따로 적고 총 매출에 더함(손님이 안 와서 못 받은 잔금은 뺌) · 현금영수증 칸은 달력에서 직접 넣은 예약과 현장 잔금만 봄(OT수금은 따로 확인) · 잔금 받은 날의 (적은 날)은 견적 화면에서 단추를 누른 날 · 부가세/매출유형/계정과목은 세무사 확정 필요')],
  ];
  const summaryCols = [{ width: 30 }, { width: 60 }];

  // 시트 4: 환율기록 (외화 회계 근거)
  const fxHead: Cell[] = ['투어 날짜', '주문ID', '결제통화', 'USD금액', '적용환율', '원화금액(KRW)', '환율출처'].map(head);
  const fxData: Cell[][] = [fxHead, ...fx.map((r) => [
    txt(r.date), txt(r.orderId), txt('USD'), usd(r.amountUSD), won(r.exchangeRate), won(r.revenueKRW), txt(r.source),
  ])];
  const fxCols = [{ width: 22 }, { width: 22 }, { width: 9 }, { width: 11 }, { width: 11 }, { width: 14 }, { width: 16 }];

  return [
    { data: salesData, sheet: '매출장', columns: salesCols, stickyRowsCount: 1 },
    { data: costData, sheet: '비용장', columns: costCols, stickyRowsCount: 1 },
    { data: summaryData, sheet: '월별손익요약', columns: summaryCols },
    { data: fxData, sheet: '환율기록', columns: fxCols, stickyRowsCount: 1 },
  ];
}

/**
 * 회계자료 엑셀(.xlsx) 생성 + 브라우저 다운로드 트리거.
 * write-excel-file 은 여기서 동적 import → 클릭 전엔 번들에 미포함(lazy).
 */
export async function exportAccountingXlsx(
  bookings: ReadonlyArray<AccountingInputBooking>,
  costsById: ReadonlyMap<string, CostRow>,
  opts: { period: string; fallbackRate: number; today: string },
): Promise<void> {
  const data = computeAccountingData(bookings, costsById, opts.fallbackRate, opts.period, opts.today);
  const sheets = buildAccountingSheets(data);
  const writeXlsxFile = (await import('write-excel-file/browser')).default;
  await writeXlsxFile(sheets).toFile(`코코트립-회계자료-${opts.period}.xlsx`);
}
