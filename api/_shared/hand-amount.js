/**
 * 달력에서 손으로 넣은 예약의 금액 (2027-01-02). 예약 추가 칸과 금액 고치기 칸이 같이 쓴다. 읽어서 말하기만 한다.
 *
 * 전에는 달력에 금액 칸이 없어 손으로 넣은 예약이 매출에서 늘 '금액 모름' 이었다.
 * 저장하는 칸은 견적 예약(deposit-quote.js)과 같다: amountUSD 먼저 받은 돈, balanceDueKRW 만나는 날 받을 잔금, balancePaid* 받은 잔금.
 * 여기서 더하는 것은 먼저 받은 돈을 원화로 받은 경우뿐이다: amountKRW 받은 원화, paidCurrency 'KRW', amountUSD 는 고정환율로 바꾼 값.
 *
 * 안 적은 금액은 0 이 아니다. 둘 다 비면 모르는 채로 둔다(amountUSD null). 금액을 적으면 balanceDueKRW 도 숫자로 함께 적어,
 * 2027-01-02 전에 뜻 없이 저장된 0 과 정말 아직 받은 돈이 없다는 0 이 갈린다(booking-amount.js recordedUSD).
 */
import { balanceKRW, dueKRW, paidInWon, recordedUSD, WON_PER_USD } from './booking-amount.js';

/** 이보다 큰 금액은 원과 달러를 바꿔 적었거나 0 을 더 적은 것이다. */
const MAX_USD = 20_000;
const MAX_KRW = 30_000_000;
/** 거래 전체(미리 받은 돈 + 잔금)가 이만큼이면 현금으로 받은 몫은 적어도 현금영수증을 끊어야 한다. 견적 화면(deposit-quote.js CASH_RECEIPT_KRW)과 같다(시험이 견준다). */
export const HAND_CASH_RECEIPT_KRW = 100_000;

/** 잔금이 지금 어떤가. */
export const BALANCE_STATES = Object.freeze([
  ['due', '아직 안 받음'],
  ['card', '카드로 받음'],
  ['cash', '현금으로 받음'],
  ['missed', '손님이 안 와서 못 받음'],
]);

/** 금액 칸의 빈 값. */
export const EMPTY_HAND_AMOUNT = Object.freeze({ received: '', currency: 'USD', balance: '', state: 'due', receipt: false });

const say = (error) => ({ ok: false, error, data: null });
/** 쉼표는 천 단위 자리에 있을 때만 뺀다. "12,50" 을 1250 으로 읽지 않게 남겨 두면 아래에서 막힌다. */
const clean = (value) => {
  const typed = String(value || '').replace(/\s/g, '');
  return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replace(/,/g, '') : typed;
};
const commas = (value) => Number(value).toLocaleString('en-US');

/**
 * 적은 글자를 예약에 저장할 칸으로 바꾼다. 안 맞으면 error 에 태윤 님께 보일 말.
 * @param {{ received?: string, currency?: string, balance?: string, state?: string, receipt?: boolean }} form
 * @param {number} nowMs
 * @param {number|null} [paidAtMs] 전에 적어 둔 잔금 받은 때. 그대로 받은 상태면 바꾸지 않는다
 * @returns {{ ok: boolean, error: string, data: Record<string, any>|null }}
 */
export function readHandAmount(form, nowMs, paidAtMs = null) {
  const inWon = form.currency === 'KRW';
  const received = clean(form.received);
  const balance = clean(form.balance);
  if (!received && !balance) {
    return { ok: true, error: '', data: { amountUSD: null, amountKRW: null, paidCurrency: '', balanceDueKRW: null, balanceMissed: false, balancePaidKRW: 0, balancePaidMethod: '', balancePaidAtMs: null, cashReceiptDone: false } };
  }
  if (received.includes(',') && !inWon) return say('쉼표는 천 단위에만 써요. 센트는 점으로 적어 주세요. 예: 12.50');
  if (received.includes(',') || balance.includes(',')) return say('쉼표 자리를 봐 주세요. 예: 280,000');
  if (!received) return say('먼저 받은 돈도 적어 주세요. 아직 받은 돈이 없으면 0을 적어요.');
  if (inWon && !/^\d+$/.test(received)) return say('먼저 받은 돈은 원 단위 숫자로만 적어 주세요.');
  if (!inWon && !/^\d+(\.\d{1,2})?$/.test(received)) return say('먼저 받은 돈은 숫자로만 적어 주세요. 예: 50.25');
  if (balance && !/^\d+$/.test(balance)) return say('만나는 날 받을 잔금은 원 단위 숫자로만 적어 주세요.');
  const got = Number(received);
  const due = Number(balance || 0);
  if (!inWon && got > MAX_USD) return say('먼저 받은 돈이 너무 커요. 원으로 받았으면 달러를 원으로 바꿔 주세요.');
  if ((inWon && got > MAX_KRW) || due > MAX_KRW) return say('금액이 너무 커요. 0이 더 들어갔는지 봐 주세요.');
  if ((inWon && got > 0 && got < 1000) || (due > 0 && due < 1000)) return say('원으로 적은 금액이 너무 작아요. 천 원 단위를 빼고 적었는지 봐 주세요.');
  const state = due > 0 ? form.state : 'due';
  const paid = state === 'card' || state === 'cash';
  return {
    ok: true,
    error: '',
    data: {
      amountUSD: inWon ? Math.round((got / WON_PER_USD) * 100) / 100 : got,
      amountKRW: inWon && got > 0 ? got : null,
      paidCurrency: got > 0 ? (inWon ? 'KRW' : 'USD') : '',
      balanceDueKRW: due,
      balanceMissed: state === 'missed',
      balancePaidKRW: paid ? due : 0,
      balancePaidMethod: paid ? state : '',
      balancePaidAtMs: paid ? paidAtMs || nowMs : null,
      cashReceiptDone: state === 'cash' && form.receipt === true,
    },
  };
}

/** 저장된 예약을 금액 고치기 칸으로. @param {Record<string, any>} booking */
export function handAmountForm(booking) {
  const usd = recordedUSD(booking);
  if (usd === null) return { ...EMPTY_HAND_AMOUNT };
  const inWon = paidInWon(booking);
  const due = Number(booking.balanceDueKRW) || 0;
  const method = booking.balancePaidMethod === 'cash' ? 'cash' : 'card';
  return {
    received: String(inWon ? booking.amountKRW : usd),
    currency: inWon ? 'KRW' : 'USD',
    balance: due ? String(due) : '',
    state: booking.balanceMissed === true ? 'missed' : Number(booking.balancePaidKRW) > 0 ? method : 'due',
    receipt: booking.cashReceiptDone === true,
  };
}

/** 이 예약 전체가 원화로 얼마쯤인지(고정환율). 모르면 null. @param {Record<string, any>|null} data */
export function handTotalKRW(data) {
  const usd = recordedUSD(data);
  if (usd === null) return null;
  return (data && paidInWon(data) ? Number(data.amountKRW) : Math.round(usd * WON_PER_USD)) + balanceKRW(data);
}

/** 현금영수증을 끊어야 하는 잔금인지. 잔금만이 아니라 거래 전체 금액으로 본다. @param {{ received?: string, currency?: string, balance?: string, state?: string }} form */
export function needsCashReceipt(form) {
  const { data } = readHandAmount(form, 0);
  return Boolean(data && data.balancePaidMethod === 'cash') && Number(handTotalKRW(data)) >= HAND_CASH_RECEIPT_KRW;
}

/**
 * 현장에서 현금으로 받은 잔금의 현금영수증. 예약 카드와 회계 엑셀이 같이 쓴다. 현금으로 받은 것이 아니거나 거래 전체가 적어서 의무가 아니면 빈 글.
 * 견적 화면에서 받은 현금은 끊었는지 적는 칸이 없고(cashReceiptDone 없음) 날마다 나뉜 금액이라, 얼마든 확인하라고만 한다.
 * @param {Record<string, any>} booking
 * @returns {'' | '끊음' | '아직 안 끊음' | '확인 필요'}
 */
export function receiptState(booking) {
  if (booking.balancePaidMethod !== 'cash' || !(Number(booking.balancePaidKRW) > 0)) return '';
  if (booking.cashReceiptDone === true) return '끊음';
  if (booking.cashReceiptDone !== false) return '확인 필요';
  return Number(handTotalKRW(booking)) >= HAND_CASH_RECEIPT_KRW ? '아직 안 끊음' : '';
}

/**
 * 예약 카드에 보일 금액 줄. 모르면 빈 목록. 사이트에서 원화로만 적힌 예약은 그 원화를 보인다.
 * @param {Record<string, any>} booking
 * @returns {string[]}
 */
export function amountLines(booking) {
  const usd = recordedUSD(booking);
  if (usd === null) return Number(booking.amountKRW) > 0 ? [`받은 돈 ${commas(booking.amountKRW)}원`] : [];
  const due = Number(booking.balanceDueKRW) || 0;
  const dollars = `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const first = paidInWon(booking) ? `${commas(booking.amountKRW)}원` : usd > 0 ? dollars : due ? '아직 없음' : '0원';
  const lines = [`${due ? '먼저 받은 돈' : '받은 돈'} ${first}`];
  if (due && booking.balanceMissed === true) lines.push(`못 받은 잔금 ${commas(due)}원`);
  else if (due) lines.push(`${dueKRW(booking) > 0 ? '만나는 날 받을' : '현장에서 받은'} 잔금 ${commas(due)}원`);
  if (receiptState(booking) === '아직 안 끊음') lines.push('현금영수증 아직 안 끊음');
  return lines;
}
