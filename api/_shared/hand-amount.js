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

/** 먼저 받은 돈을 어떻게 받았나. 통장과 현금은 현금영수증 대상이다. 안 고르면 '안 적음' 이고, PayPal 이라고 짐작하지 않는다. */
export const PAID_METHODS = Object.freeze([
  ['paypal', 'PayPal'],
  ['bank', '통장'],
  ['card', '카드'],
  ['cash', '현금'],
  ['platform', '판매 사이트'],
]);
const cashLike = (method) => method === 'bank' || method === 'cash';

/**
 * 금액 칸의 빈 값. receipt 는 현장에서 현금으로 받은 잔금의, paidReceipt 는 먼저 받은 돈의 현금영수증을 끊었는지.
 * receiptUnknown = 영수증 칸이 없던 때 적은 현금이라 끊었는지 모른다. 체크를 만지지 않으면 모르는 채로 둔다.
 */
export const EMPTY_HAND_AMOUNT = Object.freeze({ received: '', currency: 'USD', method: '', paidReceipt: false, balance: '', state: 'due', paidOn: '', receipt: false, receiptUnknown: false, cleared: false });

const say = (error) => ({ ok: false, error, data: null });
/** 쉼표는 천 단위 자리에 있을 때만 뺀다. "12,50" 을 1250 으로 읽지 않게 남겨 두면 아래에서 막힌다. */
const clean = (value) => {
  const typed = String(value || '').replace(/\s/g, '');
  return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replace(/,/g, '') : typed;
};
const kstDay = (ms) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const commas = (value) => Number(value).toLocaleString('en-US');

/**
 * 칸 하나를 고친다. 영수증은 끊을 때의 금액에 대한 것이라, 금액이나 받은 방법이 바뀌면 체크를 지우고 알린다(cleared).
 * 27만 원에 체크해 두고 40만 원으로 올리면 세무사께 전부 끊었다고 나갔다 (2027-01-02 재검수).
 * @template {Record<string, any>} T
 * @param {T} form
 * @param {Record<string, any>} patch
 * @param {string} [usualDay] 잔금을 받은 날로 먼저 적어 둘 날(투어 날, 아직 안 왔으면 오늘)
 * @returns {T}
 */
export function editHandAmount(form, patch, usualDay = '') {
  const next = { ...form, ...patch, cleared: false };
  const differs = (key) => clean(next[key]) !== clean(form[key]);
  if (form.receipt && (differs('balance') || next.state !== form.state)) { next.receipt = false; next.cleared = true; }
  if (form.paidReceipt && (differs('received') || next.currency !== form.currency || next.method !== form.method)) { next.paidReceipt = false; next.cleared = true; }
  if ('receipt' in patch) next.receiptUnknown = false;
  if ((next.state === 'card' || next.state === 'cash') && !next.paidOn && next.state !== form.state) next.paidOn = usualDay;
  return next;
}

/** 잔금 받은 날 → 저장할 때(ms). 날을 안 바꿨으면 전에 적은 때를 그대로 둔다. */
function paidAt(day, nowMs, before) {
  if (before && kstDay(before) === day) return before;
  return day === kstDay(nowMs) ? nowMs : Date.parse(`${day}T12:00:00+09:00`);
}

/**
 * 적은 글자를 예약에 저장할 칸으로 바꾼다. 안 맞으면 error 에 태윤 님께 보일 말.
 * @param {Record<string, any>} form EMPTY_HAND_AMOUNT 꼴
 * @param {number} nowMs 0 이면 셈만 하고 받은 날은 보지 않는다
 * @param {number|null} [paidAtMs] 전에 적어 둔 잔금 받은 때. 받은 날을 안 바꿨으면 그대로 둔다
 * @returns {{ ok: boolean, error: string, data: Record<string, any>|null }}
 */
export function readHandAmount(form, nowMs, paidAtMs = null) {
  const inWon = form.currency === 'KRW';
  const received = clean(form.received);
  const balance = clean(form.balance);
  if (!received && !balance) {
    return { ok: true, error: '', data: { amountUSD: null, amountKRW: null, paidCurrency: '', balanceDueKRW: null, balanceMissed: false, balancePaidKRW: 0, balancePaidMethod: '', balancePaidAtMs: null, cashReceiptDone: false, paidMethod: '', paidReceiptDone: false } };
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
  const day = String(form.paidOn || '');
  if (paid && nowMs) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return say('잔금 받은 날을 골라 주세요.');
    if (day > kstDay(nowMs)) return say('잔금 받은 날이 오늘보다 뒤예요. 받은 날을 봐 주세요.');
  }
  const method = got > 0 && PAID_METHODS.some(([key]) => key === form.method) ? form.method : '';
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
      balancePaidAtMs: paid && nowMs ? paidAt(day, nowMs, paidAtMs) : null,
      cashReceiptDone: state === 'cash' && form.receiptUnknown === true ? null : state === 'cash' && form.receipt === true,
      paidMethod: method,
      paidReceiptDone: cashLike(method) && form.paidReceipt === true,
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
  const collected = Number(booking.balancePaidKRW) > 0 && booking.balanceMissed !== true;
  return {
    ...EMPTY_HAND_AMOUNT,
    received: String(inWon ? booking.amountKRW : usd),
    currency: inWon ? 'KRW' : 'USD',
    balance: due ? String(due) : '',
    state: booking.balanceMissed === true ? 'missed' : collected ? method : 'due',
    method: booking.paidMethod || '',
    paidReceipt: booking.paidReceiptDone === true,
    paidOn: collected && booking.balancePaidAtMs ? kstDay(Number(booking.balancePaidAtMs)) : '',
    receipt: booking.cashReceiptDone === true,
    receiptUnknown: collected && method === 'cash' && typeof booking.cashReceiptDone !== 'boolean',
  };
}

/** 이 예약 전체가 원화로 얼마쯤인지(고정환율). 모르면 null. @param {Record<string, any>|null} data */
export function handTotalKRW(data) {
  const usd = recordedUSD(data);
  if (usd === null) return null;
  return (data && paidInWon(data) ? Number(data.amountKRW) : Math.round(usd * WON_PER_USD)) + balanceKRW(data);
}

/**
 * 통장이나 현금으로 받은 돈이 있을 때 현금영수증에 대해 할 말. 없으면 빈 글. 잔금만이 아니라 거래 전체 금액으로 본다.
 * 여러 날 예약은 날마다 나눠 적으므로 하루 몫이 적어도 안 끊어도 된다고 하지 않는다.
 * @param {Record<string, any>} form
 */
export function receiptHint(form) {
  const { data } = readHandAmount(form, 0);
  if (!data) return '';
  const open = (data.balancePaidMethod === 'cash' && data.cashReceiptDone !== true) || (cashLike(data.paidMethod) && !data.paidReceiptDone);
  if (!open) return '';
  return Number(handTotalKRW(data)) >= HAND_CASH_RECEIPT_KRW
    ? '전체가 10만 원 이상인 예약이라 현금영수증을 받은 날부터 5일 안에 끊어야 해요.'
    : '여러 날 예약을 모두 더해 10만 원 이상이면 현금영수증을 끊어야 해요.';
}

/** 안 끊은 것이 분명하면 '아직 안 끊음', 이 예약만으로는 의무인지 모르거나 끊었는지 모르면 '확인 필요'. */
const openReceipt = (booking, done) => (done === true ? '끊음' : done === false && Number(handTotalKRW(booking)) >= HAND_CASH_RECEIPT_KRW ? '아직 안 끊음' : '확인 필요');

/**
 * 먼저 받은 돈의 현금영수증(달력에서 직접 넣은 예약). 통장이나 현금으로 받았거나 어떻게 받았는지 안 적었을 때만 말한다. 견적 예약의 보증금은 견적 화면이 안다.
 * @param {Record<string, any>} booking
 * @returns {'' | '끊음' | '아직 안 끊음' | '확인 필요'}
 */
export function paidReceiptState(booking) {
  if (!(Number(booking.amountUSD) > 0) || booking.createdBy !== 'admin' || booking.quoteId) return '';
  if (cashLike(booking.paidMethod)) return openReceipt(booking, booking.paidReceiptDone);
  return booking.paidMethod ? '' : '확인 필요';
}

/** 먼저 받은 돈을 어떻게 받았는지. 안 적었으면 '안 적음'. @param {Record<string, any>} booking */
export const paidMethodText = (booking) => (PAID_METHODS.find(([key]) => key === booking.paidMethod) || ['', '안 적음'])[1];

/**
 * 현장에서 현금으로 받은 잔금의 현금영수증. 예약 카드와 회계 엑셀이 같이 쓴다. 현금으로 받은 것이 아니면 빈 글.
 * 견적 화면에서 받은 현금은 끊었는지 적는 칸이 없고(cashReceiptDone 없음) 날마다 나뉜 금액이라, 얼마든 확인하라고만 한다.
 * @param {Record<string, any>} booking
 * @returns {'' | '끊음' | '아직 안 끊음' | '확인 필요'}
 */
export function receiptState(booking) {
  if (booking.balancePaidMethod !== 'cash' || !(Number(booking.balancePaidKRW) > 0)) return '';
  return openReceipt(booking, booking.cashReceiptDone);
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
  if (receiptState(booking) === '아직 안 끊음' || paidReceiptState(booking) === '아직 안 끊음') lines.push('현금영수증 아직 안 끊음');
  return lines;
}
