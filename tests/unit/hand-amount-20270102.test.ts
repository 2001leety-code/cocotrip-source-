/** 달력에서 직접 넣은 예약의 금액: 적은 만큼 매출에 들어가고, 안 적은 것은 0 이 아니라 모르는 것으로 남는다. 숫자와 이름은 모두 지어낸 것이다. */
import { describe, expect, it } from 'vitest';
import { addBooking, bookedUSD, dueKRW, recordedUSD, WON_PER_USD } from '../../api/_shared/booking-amount.js';
import { aggregateAdminSales } from '../../api/_shared/adminSalesAggregate.js';
import { CASH_RECEIPT_KRW, QUOTE_KRW_PER_USD } from '../../api/_shared/deposit-quote.js';
import { amountLines, editHandAmount, EMPTY_HAND_AMOUNT, HAND_CASH_RECEIPT_KRW, handAmountForm, handTotalKRW, paidMethodText, paidReceiptState, readHandAmount, receiptHint, receiptState } from '../../api/_shared/hand-amount.js';
import { WON_PER_USD as SCREEN_RATE, bucketWon, dueIn } from '../../src/lib/booksRate';

const NOW = 1_800_000_000_000;
const form = (more: Record<string, string>) => ({ received: '', currency: 'USD', balance: '', state: 'due', paidOn: '2027-01-15', ...more }); // NOW 의 한국 날짜
const made = (more: Record<string, string>) => {
  const read = readHandAmount(form(more), NOW);
  expect(read.error).toBe('');
  return { createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', ...read.data } as Record<string, unknown>;
};

describe('금액 칸 읽기', () => {
  it('안 적으면 모르는 채로 남는다. 0원 매출이 되지 않는다', () => {
    const b = made({});
    expect(b.amountUSD).toBeNull();
    expect(recordedUSD(b)).toBeNull();
    expect(bookedUSD(b)).toBeNull();
    expect(amountLines(b)).toEqual([]);
    const bucket: { usd: number; count: number; unknown?: number } = { usd: 0, count: 0 };
    addBooking(bucket, b);
    expect(bucket).toEqual({ usd: 0, count: 1, unknown: 1 });
  });

  it('전에 저장된 뜻 없는 0 은 여전히 모르는 것이고, 이제 적은 0 은 정말 0 이다', () => {
    expect(recordedUSD({ createdBy: 'admin', amountUSD: 0 })).toBeNull();
    expect(recordedUSD(made({ received: '0' }))).toBe(0);
    expect(recordedUSD(made({ received: '0', balance: '270000' }))).toBe(0);
    expect(bookedUSD(made({ received: '0', balance: '270000' }))).toBe(200);
  });

  it('달러로 먼저 받고 잔금은 원으로', () => {
    const b = made({ received: '40.50', balance: '270,000' });
    expect(b).toMatchObject({ amountUSD: 40.5, amountKRW: null, paidCurrency: 'USD', balanceDueKRW: 270000, balancePaidKRW: 0 });
    expect(bookedUSD(b)).toBe(240.5);
    expect(dueKRW(b)).toBe(270000);
    expect(handTotalKRW(b)).toBe(54675 + 270000);
    expect(amountLines(b)).toEqual(['먼저 받은 돈 $40.50', '만나는 날 받을 잔금 270,000원']);
  });

  it('원으로 먼저 받은 돈은 적은 원화를 그대로 지킨다', () => {
    const b = made({ received: '100,000', currency: 'KRW' });
    expect(b).toMatchObject({ amountUSD: 74.07, amountKRW: 100000, paidCurrency: 'KRW', balanceDueKRW: 0 });
    const bucket = { usd: 0, count: 0 };
    addBooking(bucket, b);
    expect(bucketWon(bucket, 1500)).toBe('₩100,000'); // 오늘 환율이 달라도
    expect(amountLines(b)).toEqual(['받은 돈 100,000원']);
  });

  it('잔금을 받으면 받을 돈에서 빠지고 매출은 그대로다. 못 받으면 매출에서도 빠진다', () => {
    const got = made({ received: '40.5', balance: '270000', state: 'cash' });
    expect(got).toMatchObject({ balancePaidKRW: 270000, balancePaidMethod: 'cash', balancePaidAtMs: NOW });
    expect([bookedUSD(got), dueKRW(got)]).toEqual([240.5, 0]);
    const missed = made({ received: '40.5', balance: '270000', state: 'missed' });
    expect([bookedUSD(missed), dueKRW(missed)]).toEqual([40.5, 0]);
    expect(amountLines(missed)[1]).toBe('못 받은 잔금 270,000원');
  });

  it('다시 고칠 때 받은 때는 바뀌지 않고, 칸은 저장한 그대로 열린다', () => {
    for (const more of [{}, { received: '0' }, { received: '40.5', balance: '270000', state: 'card' }, { received: '90000', currency: 'KRW', balance: '50000', state: 'missed' }]) {
      const first = made(more);
      const again = readHandAmount(handAmountForm(first), NOW + 999, Number(first.balancePaidAtMs) || null);
      expect(again.data).toEqual(readHandAmount(form(more), NOW).data);
    }
  });

  it.each([
    [{ balance: '270000' }, '먼저 받은 돈도'],
    [{ received: '12만' }, '숫자로만'],
    [{ received: '-5' }, '숫자로만'],
    [{ received: '1.234' }, '숫자로만'],
    [{ received: '12,50' }, '센트는 점으로'],
    [{ received: '1,2500' }, '센트는 점으로'],
    [{ received: '10', balance: '28,0000' }, '쉼표 자리'],
    [{ received: '28,0000', currency: 'KRW' }, '쉼표 자리'],
    [{ received: '280000' }, '원으로 바꿔'],
    [{ received: '100.5', currency: 'KRW' }, '원 단위'],
    [{ received: '10', balance: '28만' }, '원 단위'],
    [{ received: '10', balance: '280' }, '너무 작아요'],
    [{ received: '100', currency: 'KRW' }, '너무 작아요'],
    [{ received: '10', balance: '2800000000' }, '너무 커요'],
  ])('잘못 적은 %o 은 저장하지 않고 이유를 말한다', (more, words) => {
    const read = readHandAmount(form(more as Record<string, string>), NOW);
    expect(read.ok).toBe(false);
    expect(read.data).toBeNull();
    expect(read.error).toContain(words);
  });

  it('통장이나 현금으로 받았으면 거래 전체로 현금영수증을 말하고, 하루 몫이 적어도 안 끊어도 된다고 하지 않는다', () => {
    const hint = (more: Record<string, unknown>) => receiptHint({ ...form({ received: '0' }), ...more });
    expect(hint({ balance: '100,000', state: 'cash' })).toContain('5일 안에');
    expect(hint({ received: '150', balance: '50000', state: 'cash' })).toContain('5일 안에'); // 현금은 5만 원이어도 거래 전체가 10만 원을 넘는다
    expect(hint({ balance: '50000', state: 'cash' })).toContain('여러 날 예약');
    expect(hint({ balance: '100000', state: 'card' })).toBe('');
    expect(hint({ balance: '100000', state: 'cash', receipt: true })).toBe('');
    expect(hint({ received: '200000', currency: 'KRW', method: 'bank' })).toContain('5일 안에');
    expect(hint({ received: '200', method: 'paypal' })).toBe('');
    expect(HAND_CASH_RECEIPT_KRW).toBe(CASH_RECEIPT_KRW);
  });

  it('천 단위 쉼표는 그대로 받는다', () => {
    expect(made({ received: '1,250.50', balance: '1,270,000' })).toMatchObject({ amountUSD: 1250.5, balanceDueKRW: 1270000 });
  });

  it('현금영수증: 현금으로 받은 10만 원부터 끊었는지 말하고, 상태를 바꾸면 체크도 지운다', () => {
    const cash = (more: Record<string, unknown>) => readHandAmount({ ...form({ received: '10', balance: '150000', state: 'cash' }), ...more }, NOW).data!;
    expect(receiptState(cash({}))).toBe('아직 안 끊음');
    expect(receiptState(cash({ receipt: true }))).toBe('끊음');
    expect(receiptState(cash({ balance: '50000' }))).toBe('확인 필요'); // 여러 날 예약의 하루 몫일 수 있다
    expect(receiptState(cash({ received: '150', balance: '50000' }))).toBe('아직 안 끊음');
    expect(cash({ receipt: true, state: 'card' }).cashReceiptDone).toBe(false);
    expect(receiptState(cash({ receipt: true, state: 'card' }))).toBe('');
    expect(receiptState({ balancePaidMethod: 'cash', balancePaidKRW: 150000 })).toBe('확인 필요'); // 견적 화면에서 받은 현금
    expect(amountLines(cash({}))).toContain('현금영수증 아직 안 끊음');
  });

  it('끊었다고 체크한 뒤 금액이나 방법이 바뀌면 체크를 지우고 알린다', () => {
    const ticked = editHandAmount({ ...EMPTY_HAND_AMOUNT, received: '10', balance: '270000', state: 'cash', paidOn: '2027-01-14' }, { receipt: true });
    expect(ticked).toMatchObject({ receipt: true, cleared: false });
    const raised = editHandAmount(ticked, { balance: '400000' });
    expect(raised).toMatchObject({ receipt: false, cleared: true });
    expect(receiptState(readHandAmount(raised, NOW).data!)).toBe('아직 안 끊음');
    expect(editHandAmount(ticked, { balance: '270,000' })).toMatchObject({ receipt: true, cleared: false }); // 쉼표만 더했다
    expect(editHandAmount(ticked, { received: '20' }).receipt).toBe(true); // 잔금의 영수증은 잔금에만 달렸다
    expect(editHandAmount(ticked, { paidOn: '2027-01-13' }).receipt).toBe(true);
    const bank = editHandAmount({ ...EMPTY_HAND_AMOUNT, received: '200000', currency: 'KRW', method: 'bank' }, { paidReceipt: true });
    for (const patch of [{ received: '300000' }, { method: 'cash' }, { currency: 'USD' }]) expect(editHandAmount(bank, patch)).toMatchObject({ paidReceipt: false, cleared: true });
  });

  it('잔금 받은 날은 적은 날이 아니라 고른 날이다', () => {
    const on = (paidOn: string, before: number | null = null) => readHandAmount(form({ received: '10', balance: '150000', state: 'card', paidOn }), NOW, before);
    expect(new Date(on('2027-01-14').data!.balancePaidAtMs).toISOString()).toBe('2027-01-14T03:00:00.000Z');
    expect(on('2027-01-15').data!.balancePaidAtMs).toBe(NOW);
    const before = Date.parse('2027-01-14T01:23:45Z');
    expect(on('2027-01-14', before).data!.balancePaidAtMs).toBe(before); // 날을 안 바꿨으면 그대로
    expect(handAmountForm(on('2027-01-14').data!).paidOn).toBe('2027-01-14');
    expect(on('').error).toContain('골라');
    expect(on('2027-01-16').error).toContain('오늘보다 뒤');
    expect(editHandAmount(EMPTY_HAND_AMOUNT, { state: 'cash' }, '2027-01-01').paidOn).toBe('2027-01-01'); // 투어 날로 먼저 적어 둔다
    expect(editHandAmount({ ...EMPTY_HAND_AMOUNT, state: 'cash', paidOn: '2027-01-02' }, { state: 'card' }, '2027-01-01').paidOn).toBe('2027-01-02');
  });

  it('영수증 칸이 없던 때 받은 현금은 먼저 받은 돈만 고쳐도 확인 필요로 남는다', () => {
    const old = { createdBy: 'admin', amountUSD: 30, balanceDueKRW: 150000, balancePaidKRW: 150000, balancePaidMethod: 'cash', balancePaidAtMs: NOW - 86_400_000 };
    const edited = editHandAmount(handAmountForm(old), { received: '35' });
    expect(receiptState(readHandAmount(edited, NOW, old.balancePaidAtMs).data!)).toBe('확인 필요');
    expect(receiptState(readHandAmount(editHandAmount(edited, { receipt: true }), NOW).data!)).toBe('끊음');
  });

  it('먼저 받은 돈: 방법을 안 적었으면 PayPal 이라고 하지 않고, 통장과 현금은 영수증을 말한다', () => {
    const paid = (more: Record<string, unknown>) => ({ createdBy: 'admin', ...readHandAmount({ ...form({ received: '200000', currency: 'KRW' }), ...more }, NOW).data! });
    expect([paidMethodText(paid({})), paidReceiptState(paid({}))]).toEqual(['안 적음', '확인 필요']);
    expect([paidMethodText(paid({ method: 'bank' })), paidReceiptState(paid({ method: 'bank' }))]).toEqual(['통장', '아직 안 끊음']);
    expect(paidReceiptState(paid({ method: 'bank', paidReceipt: true }))).toBe('끊음');
    expect(paidReceiptState(paid({ method: 'card', paidReceipt: true }))).toBe('');
    expect(paid({ method: 'card', paidReceipt: true })).toMatchObject({ paidReceiptDone: false });
    expect(paidReceiptState(paid({ received: '50', currency: 'USD' }))).toBe('확인 필요');
    expect(paidReceiptState(paid({ received: '50', currency: 'USD', method: 'paypal' }))).toBe('');
    expect(paidReceiptState({ amountUSD: 100 })).toBe(''); // 사이트에서 결제한 예약
    expect(paidReceiptState({ createdBy: 'admin', quoteId: 'Q-가짜', amountUSD: 100 })).toBe('');
  });

  it('환율은 견적, 서버, 화면이 같다', () => {
    expect([WON_PER_USD, SCREEN_RATE]).toEqual([QUOTE_KRW_PER_USD, QUOTE_KRW_PER_USD]);
  });
});

describe('매출 셈', () => {
  const at = Date.parse('2027-02-10T03:00:00Z');
  const sales = (list: Record<string, unknown>[]) => aggregateAdminSales(list.map((b, i) => ({ id: `F${i}`, orderID: `F${i}`, productType: '가짜 투어', _createdAtMs: at - 3_600_000, ...b })), { now: new Date(at + 9 * 3_600_000), days: 30 });

  it('금액을 적은 예약 둘은 잔금까지 이번 달 매출에 들어가고 모름이 없다', () => {
    const { kpi } = sales([made({ received: '40.5', balance: '270000' }), made({ received: '40.5', balance: '270000' })]);
    expect(kpi.month).toMatchObject({ usd: 481, count: 2, dueKRW: 540000 });
    expect(kpi.month.unknown).toBeUndefined();
  });

  it('하나만 적었으면 나머지 하나는 모름으로 센다', () => {
    expect(sales([made({ received: '40.5', balance: '270000' }), made({})]).kpi.month).toMatchObject({ usd: 240.5, count: 2, unknown: 1 });
  });

  it('달력에서 취소한 예약은 매출에서 빠진다', () => {
    const { kpi } = sales([{ ...made({ received: '100' }), adminStatus: 'cancelled' }, made({ received: '60' })]);
    expect(kpi.month).toMatchObject({ usd: 60, count: 1 });
  });

  it('화면 말: 받을 잔금이 있을 때만', () => {
    expect(dueIn(540000)).toBe('만나는 날 받을 잔금 540,000원 포함');
    expect(dueIn(0)).toBe('');
  });
});
