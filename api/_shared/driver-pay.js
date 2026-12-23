/**
 * 기사님이 받는 금액 (2026-12-23 운영자: "기사들이 가격을 보고 잡거든", "편도 기준이야. 그리고 다 포함이야.").
 *
 * - 금액표 한 줄 = { area, krw }: 인천공항에서 그 지역까지 편도, 기름값·통행료 포함.
 * - 금액표는 저장소가 아니라 Firestore `driver_pay_rates/current` 에만 있다(저장소가 공개라 코드에 적으면 누구나 본다). 관리자 API 만 읽고 쓴다.
 * - 표는 **제안**이다. 배차를 만들 때 채워 줄 뿐이고, 보내는 금액은 운영자가 건마다 확인해 넘긴 값이다. 표에 없는 구간은 비운다.
 * - 손님이 낸 금액은 여기서 읽지도 돌려주지도 않는다.
 */
import { productCode } from './booking-details.js';
import { dispatchArea } from './dispatch-area.js';

export const DRIVER_PAY_RATES = 'driver_pay_rates';
/** 수락한 순간의 금액 기록. 배차 링크(driver_offers)는 7일 뒤 지우지만 이 기록은 남긴다. 고치는 길은 없다. 손님 정보 없음. */
export const DRIVER_PAY_RECORDS = 'driver_pay_records';
const RATE_DOC = 'current';
const ICN = dispatchArea('ICN');

/** 0 을 빠뜨린 금액(8,000원)이 기사님께 가지 않게 아래위를 막는다. */
export const validPayKrw = (value) => Number.isSafeInteger(value) && value >= 10_000 && value <= 10_000_000;
export const payText = (krw) => `${krw.toLocaleString('ko-KR')}원 (기름값·통행료 포함)`;

/** 표와 예약을 같은 이름으로 맞춘다. 터미널은 금액을 가르지 않는다. 모르는 곳은 ''. */
const areaKey = (value) => dispatchArea(dispatchArea(value)).replace(/ [12]터미널$/, '');

/**
 * 인천공항에서 출발하는 공항 편도 예약이고 그 지역이 표에 있을 때만 금액. 아니면 null = 운영자가 적는다.
 * ponytail: 공항으로 가는 길·종일·여러 날은 운영자가 기준을 말하면 줄에 칸을 더한다.
 */
export function suggestDriverPay(rates, booking) {
  if (!/^airport(?:_|$)/.test(productCode(booking)) || areaKey(booking.pickupLocation) !== ICN) return null;
  const area = areaKey(booking.dropoffLocation);
  const row = area && (rates || []).find((r) => r.area === area);
  return row ? row.krw : null;
}

/** 운영자가 적은 표를 검사한다. 한 줄이라도 틀리면 통째로 거절한다. */
export function cleanDriverPayRates(input) {
  if (!Array.isArray(input) || input.length > 300) return { ok: false, code: 'INVALID_RATES' };
  const rates = [];
  for (const [index, row] of input.entries()) {
    const area = areaKey(row && row.area);
    if (!area || !validPayKrw(row.krw)) return { ok: false, code: 'INVALID_RATE', index };
    if (rates.some((r) => r.area === area)) return { ok: false, code: 'DUPLICATE_RATE', index };
    rates.push({ area, krw: row.krw });
  }
  return { ok: true, rates };
}

export async function readDriverPayRates(db) {
  const snap = await db.collection(DRIVER_PAY_RATES).doc(RATE_DOC).get();
  const rows = snap.exists ? snap.data().rates : null;
  return Array.isArray(rows) ? rows : [];
}

export async function saveDriverPayRates(db, input, nowMs = Date.now()) {
  const cleaned = cleanDriverPayRates(input);
  if (cleaned.ok) await db.collection(DRIVER_PAY_RATES).doc(RATE_DOC).set({ rates: cleaned.rates, updatedAtMs: nowMs });
  return cleaned;
}

const CODE = '(?<![a-z])(?:KRW|USD|EUR|JPY|CNY|won|dollars?|yen|euros?)(?![a-z])';
const SIGN = 'US\\$|[$₩€£¥￦]';
const NUMBER = '\\d[\\d,.]*(?:\\s?[만천백万千]+(?:\\s?\\d[\\d,.]*)?)*';
// '원·달러·円' 은 숫자 뒤에서만 돈이다 — 앞에서도 읽으면 "인원 4명" 이 가려진다.
const MONEY = new RegExp(`(?:${SIGN}|${CODE})\\s?${NUMBER}|${NUMBER}\\s?(?:${SIGN}|${CODE.replace('(?<![a-z])', '')}|원|달러|엔|유로|円|元|ウォン)`, 'gi');
/** 메모에 적힌 돈 이야기(예: 투어 시간대 추가금 "+₩20,000")를 가린다 — 손님이 낸 금액이 기사님께 보이지 않게. 나머지 글은 그대로 둔다. */
export const hideMoney = (text) => String(text || '').replace(MONEY, '(금액 가림)');
