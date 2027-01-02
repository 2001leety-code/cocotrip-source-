/**
 * 예약에 적힌 달러 금액. 모르는 것을 0 으로 바꾸지 않는다 (2026-12-28). 관리 화면(src/)과 서버가 같이 쓴다.
 *
 * 전에는 화면마다 `amountUSD || 0` 으로 읽어, 원화만 적힌 계좌이체 예약과 달력에서 손으로 넣은 예약이 "$0.00" 으로 보이고
 * 매출과 평균에 0원짜리 예약으로 섞였다. 이제 모르는 예약은 합계에서 빼고 몇 건을 뺐는지 센다.
 *
 * 2027-01-02: 보증금만 먼저 받는 예약은 amountUSD(먼저 받은 돈)와 balanceDueKRW(만나는 날 받을 원화)로 나뉘어 있다.
 * 매출은 둘을 더한 예약의 값이다. 받은 돈만 세면 70만원짜리 예약이 $104 로 보인다.
 */
import { isClosedBooking } from './admin-cancelled.js';
import { isHandEnteredBooking } from './manual-booking.js';

/**
 * 원화로 받는 돈(만나는 날 잔금, 통장으로 먼저 받은 돈)을 달러 매출에 더할 때 쓰는 환율. 견적과 사이트 값이 쓰는 고정환율(QUOTE_KRW_PER_USD)과 같다.
 * 환율은 매일 바뀌어도 이미 정한 예약의 값은 바뀌지 않게. 화면의 src/lib/booksRate.ts 도 같은 값이다(시험이 견준다).
 */
export const WON_PER_USD = 1350;

const won = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

/**
 * 이미 받은 돈(달러).
 * @param {Record<string, any>|null|undefined} booking
 * @returns {number|null} null = 모른다. 적힌 0(무료 쿠폰)은 0.
 */
export function recordedUSD(booking) {
  const raw = booking ? booking.amountUSD : null;
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const usd = parseFloat(String(raw));
  if (!Number.isFinite(usd)) return null;
  // 2027-01-02 전에는 달력에 금액 칸이 없어 손으로 넣은 예약에 늘 0 이 저장됐다. 받은 돈이 0원이라는 뜻이 아니다.
  // 이제 금액을 적으면 잔금 칸(balanceDueKRW)도 숫자로 함께 적는다(hand-amount.js). 그때의 0 은 정말 아직 받은 돈이 없다는 뜻이다.
  if (usd === 0 && booking.createdBy === 'admin' && typeof booking.balanceDueKRW !== 'number') return null;
  return usd;
}

/** 만나는 날 원화로 받기로 한 잔금. 손님이 안 와서 못 받은 것은 뺀다. @param {Record<string, any>|null|undefined} booking */
export const balanceKRW = (booking) => (booking && booking.balanceMissed !== true ? won(booking.balanceDueKRW) : 0);

/** 그 잔금 가운데 아직 안 받은 것. @param {Record<string, any>|null|undefined} booking */
export const dueKRW = (booking) => Math.max(0, balanceKRW(booking) - won(booking && booking.balancePaidKRW));

/** 먼저 받은 돈을 원화로 받은 예약(통장, 현장 카드). 달러 금액은 합계에 더하려고 고정환율로 바꿔 둔 것이다. @param {Record<string, any>|null|undefined} booking */
export const paidInWon = (booking) => Boolean(booking && booking.paidCurrency === 'KRW');

/** 예약 한 건의 값(달러): 받은 돈 + 만나는 날 잔금. 사이트에서 전액을 낸 예약과 같은 뜻의 매출이다. null = 모른다. @param {Record<string, any>|null|undefined} booking */
export function bookedUSD(booking) {
  const paid = recordedUSD(booking);
  return paid === null ? null : paid + balanceKRW(booking) / WON_PER_USD;
}

/** 그 값 가운데 원화로 정해진 부분(원). 참고 원화를 적을 때 오늘 환율로 다시 바꾸지 않게 한다. */
const wonPart = (booking) => balanceKRW(booking) + (paidInWon(booking) ? won(Number(booking.amountKRW)) : 0);

/**
 * 매출 칸 하나에 예약을 더한다. 모르는 금액은 더하지 않고 unknown 에 센다(없으면 칸도 만들지 않는다).
 * wonKRW = usd 가운데 원화로 정해진 부분, dueKRW = usd 가운데 만나는 날 받을 잔금. 없으면 칸도 만들지 않는다.
 * @param {{ usd: number, count: number, unknown?: number, wonKRW?: number, dueKRW?: number }} bucket
 * @param {Record<string, any>} booking
 */
export function addBooking(bucket, booking) {
  const usd = bookedUSD(booking);
  bucket.count += 1;
  if (usd === null) { bucket.unknown = (bucket.unknown || 0) + 1; return; }
  bucket.usd += usd;
  const [fixed, due] = [wonPart(booking), dueKRW(booking)];
  if (fixed) bucket.wonKRW = (bucket.wonKRW || 0) + fixed;
  if (due) bucket.dueKRW = (bucket.dueKRW || 0) + due;
}

/**
 * 손으로 넣은 예약(견적에서 들어온 것 포함)을 취소했는가. 달력은 adminStatus 만, 견적은 소문자 status 로 적어서
 * 'CANCELED' 만 보던 매출 셈에서는 취소한 예약이 그대로 매출이었다 (2027-01-02, 금액 칸이 생기기 전에는 금액이 없어 드러나지 않았다).
 * @param {Record<string, any>} booking
 */
export const handEnteredClosed = (booking) => isHandEnteredBooking(booking) && isClosedBooking(booking);

/**
 * 예약은 있는데 금액을 아는 것이 하나도 없는 칸. 합계가 0 이어도 0원이라고 하지 않는다.
 * @param {{ count: number, unknown?: number }} bucket
 * @returns {boolean}
 */
export function allUnknown(bucket) {
  return Boolean(bucket.unknown && bucket.unknown >= bucket.count);
}
