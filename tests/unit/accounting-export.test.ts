/**
 * 회계자료 엑셀 내보내기 회귀 가드 (2026-06-02, FINANCIAL — 법인 세무사 제출용).
 *
 * 고정하는 것:
 *  1. 거래일 환율 기준 — capturedExchangeRate(저장값) 우선, 없으면 fallbackRate(현재환율) + "추정" 출처.
 *  2. 매출 원화 = 저장된 amountKRW 우선(권위), 없으면 round(USD×거래일환율) 재계산.
 *  3. 합계 = profitSettlement 의미와 동일(총매출 = Σ(원화매출+OT), 총비용 = Σ6, 마진).
 *  4. 세무 판단(매출유형/부가세/계정과목)은 잠정(빈칸) + 세무사확인필요=Y — 코드가 단정 안 함.
 *     (PayPal 외화 영세율 미적용 가능성, 국세청 예규 서면-2016-법령해석부가-3979.)
 */
import { describe, it, expect } from 'vitest';
import {
  computeAccountingData,
  buildAccountingSheets,
  RATE_SOURCE_STORED,
  RATE_SOURCE_ESTIMATED,
  type AccountingInputBooking,
} from '../../src/components/admin/accountingExport';
import { EMPTY_COST, type CostRow } from '../../src/lib/profitSettlement';

type CellObj = { value: unknown };
const v = (cell: unknown): unknown => (cell as CellObj).value;

const cost = (over: Partial<CostRow> = {}): CostRow => ({ ...EMPTY_COST, ...over });

const bk = (over: Partial<AccountingInputBooking> = {}): AccountingInputBooking => ({
  bookingId: 'CT-1', productType: '서울시티', tourDate: '2026-06-10', customer: '홍길동',
  amountUSD: 100, status: 'CONFIRMED', ...over,
});

describe('computeAccountingData — 거래일 환율 기준', () => {
  it('저장된 거래일 환율(capturedExchangeRate) + amountKRW 우선 사용', () => {
    const b = bk({ bookingId: 'CT-A', amountUSD: 9.9, capturedExchangeRate: 1452, amountKRW: 14375 });
    const d = computeAccountingData([b], new Map(), 9999 /* fallback 무시돼야 */, '2026-06');
    expect(d.sales[0].exchangeRate).toBe(1452);
    expect(d.sales[0].exchangeRateSource).toBe(RATE_SOURCE_STORED);
    expect(d.sales[0].revenueKRW).toBe(14375); // 저장된 amountKRW 사용 (fallback/재계산 아님)
  });

  it('거래일 환율 없음 → fallbackRate(현재환율)로 추정 + "추정" 출처', () => {
    const b = bk({ bookingId: 'CT-B', amountUSD: 100 }); // capturedExchangeRate 없음
    const d = computeAccountingData([b], new Map(), 1450, '2026-06');
    expect(d.sales[0].exchangeRate).toBe(1450);
    expect(d.sales[0].exchangeRateSource).toBe(RATE_SOURCE_ESTIMATED);
    expect(d.sales[0].revenueKRW).toBe(145000); // round(100 × 1450)
  });

  it('capturedExchangeRate 있고 amountKRW 없음 → round(USD×거래일환율) 재계산', () => {
    const b = bk({ bookingId: 'CT-C', amountUSD: 9.9, capturedExchangeRate: 1400 });
    const d = computeAccountingData([b], new Map(), 9999, '2026-06');
    expect(d.sales[0].exchangeRate).toBe(1400);
    expect(d.sales[0].exchangeRateSource).toBe(RATE_SOURCE_STORED);
    expect(d.sales[0].revenueKRW).toBe(Math.round(9.9 * 1400)); // 13860
  });

  it('비용장 = booking_costs 매핑, 비용합계 = 6개 합 (OT 제외)', () => {
    const b = bk({ bookingId: 'CT-D' });
    const costs = new Map<string, CostRow>([['CT-D', cost({ driverFee: 50000, fuelCost: 20000, mealCost: 10000, overtimeKRW: 99999 })]]);
    const d = computeAccountingData([b], costs, 1450, '2026-06');
    expect(d.costs[0].driverFee).toBe(50000);
    expect(d.costs[0].costTotal).toBe(80000); // 50000+20000+10000 (overtime 은 매출 측, 비용 아님)
    expect(d.sales[0].overtimeKRW).toBe(99999); // OT 수금은 매출장에
  });

  it('월별 손익요약 = Σ(원화매출+OT) / Σ6 / 마진 (profitSettlement 의미 동일)', () => {
    const a = bk({ bookingId: 'A', amountUSD: 100, capturedExchangeRate: 1450, amountKRW: 145000 });
    const b = bk({ bookingId: 'B', amountUSD: 10 }); // fallback 1500
    const costs = new Map<string, CostRow>([['A', cost({ driverFee: 50000, overtimeKRW: 10000 })]]);
    const d = computeAccountingData([a, b], costs, 1500, '2026-06');
    // A: rev 145000 + OT 10000 = 155000, cost 50000 / B: rev 15000(=10×1500) + 0, cost 0
    expect(d.summary.totalRevenueKRW).toBe(170000);
    expect(d.summary.totalCostKRW).toBe(50000);
    expect(d.summary.netProfitKRW).toBe(120000);
    expect(d.summary.marginPct).toBe(71); // round(120000/170000×100)=70.59→71
    expect(d.summary.count).toBe(2);
    expect(d.summary.period).toBe('2026-06');
  });

  it('현장 잔금: 따로 적고 총 매출에 더하고, 아직 못 받은 돈과 안 간 투어를 나눠 보인다', () => {
    const late = { ...bk({ bookingId: 'D1', amountUSD: 40, amountKRW: 54000, capturedExchangeRate: 1350 }), balanceKRW: 200000, dueKRW: 200000, tourDate: '2026-06-20' };
    const paid = { ...bk({ bookingId: 'D2', amountUSD: 40, amountKRW: 54000, capturedExchangeRate: 1350 }), balanceKRW: 100000, dueKRW: 0, balanceMethod: 'cash', cashReceipt: '아직 안 끊음', balancePaidAtMs: Date.parse('2026-05-31T16:00:00Z'), tourDate: '2026-06-01' };
    const d = computeAccountingData([late, paid], new Map(), 9999, '2026-06', '2026-06-10');
    expect(d.sales.map((r) => [r.revenueKRW, r.balanceKRW, r.balanceState])).toEqual([[54000, 200000, '아직 안 받음'], [54000, 100000, '현금으로 받음']]);
    expect([d.sales[1].balancePaidOn, d.sales[1].cashReceipt, d.sales[0].balancePaidOn]).toEqual(['2026-06-01', '아직 안 끊음', '']); // 한국 날짜
    expect(d.summary).toMatchObject({ totalRevenueKRW: 408000, dueKRW: 200000, upcomingKRW: 254000 });
  });

  it('금액을 모르는 예약은 0원이 아니라 금액 모름이고, 순이익과 마진은 정산 화면과 같다', () => {
    const list = [bk({ bookingId: 'K1', amountUSD: 100, amountKRW: 140000, capturedExchangeRate: 1400 }), bk({ bookingId: 'U1', amountUSD: 0, wonOnly: true, paidUnknown: true })];
    const d = computeAccountingData(list, new Map([['K1', cost({ driverFee: 40000 })], ['U1', cost({ driverFee: 70000, overtimeKRW: 20000 })]]), 1450, '2026-06');
    expect(d.summary).toMatchObject({ totalRevenueKRW: 160000, totalCostKRW: 110000, netProfitKRW: 100000, marginPct: 71, unknownCount: 1, unknownCostKRW: 70000, unknownOvertimeKRW: 20000 });
    expect(d.fx.map((r) => r.orderId)).toEqual(['K1']);
    const [salesSheet, , summarySheet] = buildAccountingSheets(d);
    const at = salesSheet.data[0].map(v).indexOf('미리 받은 돈 원화액(KRW)');
    expect([v(salesSheet.data[1][at]), v(salesSheet.data[2][at])]).toEqual([140000, '금액 모름']);
    expect(summarySheet.data.map((r) => v(r[0]))).toContain('  순이익에서 뺀 금액 모르는 예약');
    for (const row of salesSheet.data) expect(row).toHaveLength(salesSheet.columns!.length); // 칸이 밀리지 않는다
  });

  it('금액을 아는 예약이 하나도 없는 달은 총 매출과 순이익이 0원이 아니라 금액 모름이다', () => {
    const d = computeAccountingData([bk({ bookingId: 'U1', amountUSD: 0, wonOnly: true, paidUnknown: true, paymentMethod: '안 적음' }), bk({ bookingId: 'X1', amountUSD: 0, closed: true })], new Map([['U1', cost({ driverFee: 70000 })]]), 1450, '2026-06');
    const [salesSheet, , summarySheet] = buildAccountingSheets(d);
    const told = Object.fromEntries(summarySheet.data.map((r) => [v(r[0]), v(r[1])]));
    expect([told['총 매출 (결제한 날 환율 기준, KRW)'], told['순이익 (KRW)'], told['평균 마진율'], told['총 비용 (KRW)']]).toEqual(['금액 모름', '금액 모름', '금액 모름', 70000]);
    const head = salesSheet.data[0].map(v);
    expect(head[0]).toBe('투어 날짜');
    expect(v(salesSheet.data[1][head.indexOf('결제수단')])).toBe(''); // 모르는 예약을 PayPal 이라고 하지 않는다
  });

  it('잔금만 있는 예약에는 환율과 결제수단이 없고, 견적에서 받은 잔금의 날은 적은 날이라고 말한다', () => {
    const d = computeAccountingData([bk({ bookingId: 'B1', amountUSD: 0, balanceKRW: 200000, paidOnIsEntry: true, balanceMethod: 'card', balancePaidAtMs: Date.parse('2026-06-10T03:00:00Z') })], new Map(), 1450, '2026-06');
    expect(d.sales[0]).toMatchObject({ exchangeRate: 0, exchangeRateSource: '', paymentMethod: '', balancePaidOn: '2026-06-10 (적은 날)' });
    expect(d.fx).toEqual([]);
  });

  it('원화로 받은 예약: 적힌 원화 그대로, 달러도 환율도 환율기록도 없다(전에는 매출 0원)', () => {
    const d = computeAccountingData([{ ...bk({ bookingId: 'W1', amountUSD: 0, amountKRW: 120000, capturedExchangeRate: undefined }), wonOnly: true, paymentMethod: 'PayPal' }], new Map(), 1450, '2026-06');
    expect(d.sales[0]).toMatchObject({ amountUSD: 0, exchangeRate: 0, exchangeRateSource: '원화로 받음', revenueKRW: 120000, currency: 'KRW', paymentMethod: '' });
    expect(d.fx).toEqual([]);
    expect(d.summary.totalRevenueKRW).toBe(120000);
  });

  it('빈 입력 → 0 합계, 마진 0 (0 division 방어)', () => {
    const d = computeAccountingData([], new Map(), 1450, '2026-06');
    expect(d.summary).toMatchObject({ count: 0, totalRevenueKRW: 0, totalCostKRW: 0, netProfitKRW: 0, marginPct: 0 });
  });
});

describe('buildAccountingSheets — 4 시트 + 세무 잠정칸', () => {
  const data = computeAccountingData(
    [bk({ bookingId: 'CT-A', amountUSD: 9.9, capturedExchangeRate: 1452, amountKRW: 14375 })],
    new Map(), 1450, '2026-06',
  );
  const sheets = buildAccountingSheets(data);

  it('실제 XLSX 압축을 만들고 4개 시트와 한글 내용을 복원한다', async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/node');
    const { unzipSync, strFromU8 } = await import('fflate');
    const bytes = await writeXlsxFile(sheets).toBuffer();
    const files = unzipSync(bytes);
    expect(Object.keys(files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))).toHaveLength(4);
    const xml = Object.values(files).map((value) => strFromU8(value)).join('\n');
    expect(xml).toContain('매출장');
    expect(xml).toContain('세무사확인필요');
    expect(xml).toContain('CT-A');
    expect(xml).toContain('14375');
  });

  it('시트 4개 + 이름 (매출장/비용장/월별손익요약/환율기록)', () => {
    expect(sheets.map((s) => s.sheet)).toEqual(['매출장', '비용장', '월별손익요약', '환율기록']);
  });

  it('매출장 헤더에 매출유형(잠정)·부가세액(잠정)·세무사확인필요 포함', () => {
    const header = sheets[0].data[0].map(v);
    expect(header).toContain('매출유형(잠정)');
    expect(header).toContain('부가세액(잠정)');
    expect(header).toContain('세무사확인필요');
  });

  it('매출장 데이터행: 매출유형/부가세 = 빈칸(잠정), 세무사확인필요 = Y (코드가 세무 단정 안 함)', () => {
    const row = sheets[0].data[1];
    // 헤더 인덱스: 매출유형(15), 부가세액(16), 세무사확인필요(19). 2027-01-02 현장잔금, 잔금상태, 잔금 받은 날, 현금영수증 칸이 앞에 늘었다
    expect(v(row[15])).toBe('');
    expect(v(row[16])).toBe('');
    expect(v(row[19])).toBe('Y');
  });

  it('비용장 헤더에 계정과목(추정)·세무사확인필요 포함', () => {
    const header = sheets[1].data[0].map(v);
    expect(header).toContain('계정과목(추정)');
    expect(header).toContain('세무사확인필요');
  });
});
