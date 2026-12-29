/**
 * 사이트에서 바로 사는 투어의 보증금 (2026-12-29, 스위치 site_deposit_enabled, 꺼짐이 기본).
 *
 * 운영자: "페이팔은 보증금 받는 용도로만 써야 될 것 같아" / "사이트 투어도".
 * 차 한 대를 통째로 빌리는 상품만 20%를 PayPal 로 받고, 나머지는 만나는 날 받는다. 화면과 서버가 이 파일 하나로 센다.
 *
 * 예약 문서의 amountUSD / amountKRW 는 지금처럼 "PayPal 로 실제 받은 돈"이다. 그래서 환불, 웹훅, 대사 코드는 그대로 맞는다
 * (취소하면 받은 보증금만 돌려준다). 전체 금액과 잔금은 따로 totalKRW / balanceDueKRW 에 적는다. 견적 예약(deposit-quote.js)과 같은 칸이다.
 */
import { DEPOSIT_QUOTE_FLAG, depositOf } from './deposit-quote.js';

export const SITE_DEPOSIT_FLAG = 'site_deposit_enabled';
export const SITE_DEPOSIT_PERCENT = 20;
/** 이보다 싼 예약은 전액을 받는다. 아끼는 수수료보다 안 오는 손님 한 명의 손해가 크다. */
export const SITE_DEPOSIT_MIN_KRW = 200_000;

/** 차 한 대를 통째로 빌리는 상품. 추정가 상품은 정산 조건이 따로 있어 뺀다. 여럿이 타는 투어, AI 일정, 공연 밴은 이름이 달라 들어오지 않는다. */
const WHOLE_CAR = /^(?:charter_(?!custom_estimate$)[a-z0-9_]+|tour_hourly|airport_[a-z0-9_]+)$/;

/**
 * 이 상품을 보증금으로 받는다면 얼마인가. 보증금으로 팔지 않으면 null = 지금처럼 전액.
 * @param {string} productType
 * @param {number} totalKRW  할인까지 끝난 전체 금액
 * @param {number} krwPerUsd
 * @returns {{ totalKRW: number, depositKRW: number, balanceKRW: number, depositUSD: number } | null}
 */
export function siteDepositOf(productType, totalKRW, krwPerUsd = 1350) {
  if (!WHOLE_CAR.test(String(productType || '').toLowerCase().replace(/-/g, '_'))) return null;
  if (!Number.isSafeInteger(totalKRW) || totalKRW < SITE_DEPOSIT_MIN_KRW || !(krwPerUsd > 0)) return null;
  const depositKRW = depositOf(totalKRW, SITE_DEPOSIT_PERCENT);
  const depositUSD = Math.round(depositKRW / krwPerUsd);
  return depositUSD > 0 ? { totalKRW, depositKRW, balanceKRW: totalKRW - depositKRW, depositUSD } : null;
}

/**
 * 지금 보증금으로 파는가. 잔금을 적을 자리("견적과 보증금")가 꺼져 있으면 팔지 않는다. 못 읽으면 꺼짐.
 * @param {any} db
 * @param {(db: any, key: string) => Promise<boolean>} readFlag  runtime-flags.js getFailClosedRuntimeFlag (화면 묶음에 서버 코드가 들어가지 않게 받아서 쓴다)
 */
export async function siteDepositOn(db, readFlag) {
  return (await readFlag(db, SITE_DEPOSIT_FLAG)) && readFlag(db, DEPOSIT_QUOTE_FLAG);
}

/** 주문 기록의 보증금 칸을 예약 문서의 칸으로. 셈이 맞지 않으면 아무것도 적지 않는다. */
export function depositBookingFields(saved, paidKRW) {
  if (!saved || typeof saved !== 'object') return {};
  const { totalKRW, depositKRW, balanceKRW } = saved;
  if (![totalKRW, depositKRW, balanceKRW].every((n) => Number.isSafeInteger(n) && n > 0)) return {};
  if (depositKRW + balanceKRW !== totalKRW || depositKRW !== paidKRW) return {};
  return { totalKRW, balanceDueKRW: balanceKRW, balancePaidKRW: 0 };
}

/** 만나는 날 받을 잔금. 다 받았거나, 취소됐거나, 보증금 예약이 아니면 0. */
export function balanceLeftKRW(booking) {
  if (!booking || ['CANCELED', 'CANCELLED', 'REFUNDED', 'REFUND_PENDING', 'REFUND_UNKNOWN'].includes(booking.status)) return 0;
  const due = Number(booking.balanceDueKRW);
  const paid = Number(booking.balancePaidKRW) || 0;
  return Number.isSafeInteger(due) && due > 0 && paid < due ? due - paid : 0;
}

/** 현장에서 다 받은 잔금. 아직 안 받았거나 보증금 예약이 아니면 0. */
export function balancePaidOnDayKRW(booking) {
  const due = Number(booking && booking.balanceDueKRW);
  return Number.isSafeInteger(due) && due > 0 && Number(booking.balancePaidKRW) >= due ? due : 0;
}
/** 운영자가 보는 알림과 예약 표: 적힌 금액이 전부가 아니라 보증금이라는 말. 보증금 예약이 아니면 ''. */
export function depositNoteKo(booking) {
  const left = balanceLeftKRW(booking);
  return left ? `보증금만 받음, 만나는 날 받을 잔금 ${left.toLocaleString('ko-KR')}원` : '';
}

const won = (krw) => `₩${krw.toLocaleString('en-US')}`;
const GUEST = {
  ko: { deposit: '지금 낼 보증금', balance: '만나는 날 낼 잔금', how: '잔금은 만나는 날 카드나 현금으로 내세요.', paid: '만나는 날 낸 잔금', left: (n) => `${n} (만나는 날, 카드나 현금)` },
  en: { deposit: 'Deposit now', balance: 'Balance on the day', how: 'Pay the balance by card or cash when we meet.', paid: 'Balance paid on the day', left: (n) => `${n} (on the day, by card or cash)` },
  ja: { deposit: '今お支払いの予約金', balance: '当日お支払いの残金', how: '残金は当日、カードか現金でお支払いください。', paid: '当日お支払い済みの残金', left: (n) => `${n}(当日、カードまたは現金)` },
  zh: { deposit: '现在支付的订金', balance: '当天支付的余款', how: '余款请在当天用银行卡或现金支付。', paid: '当天已付余款', left: (n) => `${n}(当天，银行卡或现金)` },
};
export const depositWords = (lang) => GUEST[lang] || GUEST.en;
/** 메일, 바우처, 내 예약에 붙는 잔금 한 줄. 남은 잔금이 없으면 null. */
export function balanceRow(booking, lang) {
  const left = balanceLeftKRW(booking);
  const words = depositWords(lang);
  return left ? [words.balance, words.left(won(left))] : null;
}
