/**
 * 관리자 화면의 참고 원화 (2026-12-26). 서버(api/_exchange-rate.js getBooksRate)가 실제로 받은 환율만 쓴다.
 * 못 받았으면 null 이고, 그때는 원화를 지어내지 않고 달러만 보인다.
 */
export type BooksRate = number | null | undefined;

/** "₩133,910". 환율이 없으면 빈 글. */
export function booksWon(usd: number, rate: BooksRate): string {
  return rate ? `₩${Math.round(usd * rate).toLocaleString('ko-KR')}` : '';
}

/** 화면 아래에 적는 한 줄: 얼마로 바꿨고 언제 받은 환율인지. */
export function booksRateNote(rate: BooksRate, at?: string | null): string {
  if (!rate) return '실제 환율을 받지 못해 달러 금액만 보여 줍니다';
  const day = at ? new Date(at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }) : '';
  return `원화는 1달러 ${rate.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원으로 바꾼 참고 금액${day ? ` (${day}에 받은 실제 환율)` : ''}`;
}

/**
 * 매출 한 칸. unknown = 금액을 몰라 usd 에 못 넣은 예약 수(api/_shared/booking-amount.js). 구버전 응답이면 없다.
 * wonKRW = usd 가운데 원화로 정해진 부분(만나는 날 잔금 등), dueKRW = 그 가운데 아직 안 받은 잔금.
 */
export interface MoneyBucket { usd: number; count: number; unknown?: number; wonKRW?: number; dueKRW?: number }

/** booking-amount.js 의 WON_PER_USD 와 같다(이 파일은 밖의 것을 부르지 않는다. 시험이 견준다). */
export const WON_PER_USD = 1350;

export const AMOUNT_UNKNOWN = '금액 모름';

/** 예약은 있는데 금액을 아는 것이 하나도 없다. booking-amount.js 의 것과 같다(이 파일은 control-lib 묶음이라 밖의 것을 부르지 않는다). */
const allUnknown = (bucket: MoneyBucket): boolean => Boolean(bucket.unknown && bucket.unknown >= bucket.count);

/** 그 칸의 금액. 예약이 있는데 모두 금액을 모르면 0원이라고 하지 않는다. */
export const bucketMoney = (bucket: MoneyBucket, format: (usd: number) => string): string => (allUnknown(bucket) ? AMOUNT_UNKNOWN : format(bucket.usd));

/** 그 옆에 다는 원화 참고 금액. 모두 금액을 모르면 ₩0 이라고 하지 않고 비운다. 원화로 정해진 돈은 오늘 환율로 다시 바꾸지 않고 그대로 더한다. */
export function bucketWon(bucket: MoneyBucket, rate: BooksRate): string {
  if (!rate || allUnknown(bucket)) return '';
  const fixed = bucket.wonKRW || 0;
  return `₩${Math.round(Math.max(0, bucket.usd - fixed / WON_PER_USD) * rate + fixed).toLocaleString('ko-KR')}`;
}

/** "만나는 날 받을 잔금 560,000원 포함". 없으면 빈 글. 매출에 아직 안 받은 돈이 들어 있으면 말한다. */
export const dueIn = (due: number | undefined): string => (due ? `만나는 날 받을 잔금 ${due.toLocaleString('ko-KR')}원 포함` : '');

/** "달러 금액 모름 1건 뺌". 뺀 것이 없으면 빈 글. 원화만 적힌 예약도 달러 합계에는 못 넣으므로 '달러' 라고 말한다. */
export const leftOut = (unknown: number | undefined): string => (unknown ? `달러 ${AMOUNT_UNKNOWN} ${unknown}건 뺌` : '');

/** 예약 한 건의 받은 돈을 원화 먼저로. 안 적혔으면 달러로, 둘 다 없으면 모른다고 말한다. 0원이라고 하지 않는다. */
export function wonFirst(row: { amountKRW?: number | null; amountUSD?: number | string | null }): string {
  if (row.amountKRW) return `₩${row.amountKRW.toLocaleString('ko-KR')}`;
  return Number(row.amountUSD) > 0 ? `$${Number(row.amountUSD).toFixed(2)}` : AMOUNT_UNKNOWN;
}
