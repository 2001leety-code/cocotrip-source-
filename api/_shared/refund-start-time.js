/**
 * 환불·날짜 변경의 24시간을 세는 시작 시각(HH:MM, 한국 시간) — 한 곳에만 둔다 (2026-12-23).
 *
 * 운영자 결정(2026-12-23): "투어 시작 전 24시간." 전에는 예약에 시각이 없으면 투어 날 00:00 부터 세어
 * 저녁 6시 투어가 18시간 일찍 막혔다. 취소·변경·내 예약·예약 관리 네 곳이 모두 이 함수로 센다.
 *
 * 순서:
 *  1. refundStartTime — 결제 확정 때 예약 문서에 얼려 둔 값(아래 규칙으로 한 번 정한 것). 그 뒤 메모가 바뀌어도 그대로.
 *  2. 손님에게 보이는 시각 — 화면·메일·바우처·기사 글과 같은 읽기(pickup-time.js). 화면에 보이는 시각과 세는 시각은 늘 같다.
 *  3. tourTime — 보이는 시각이 없을 때만: 공연 전용 밴 귀가(공연 시작, pickupTime 은 일부러 빈칸)와 수동 결제 확정 길.
 *  4. 투어 페이지가 시작 시각을 못 박은 상품 = 그 시각(PAGE_START). 지금 결제하는 예약은 EARLIER_START 도 본다.
 *  5. 그 밖에 시각을 묻지 않는 투어 = 예약 마감이 쓰는 표준 출발 시각(booking-cutoff.js).
 *
 * 옛 예약(refundStartTime 없음)은 문서를 고치지 않고 읽을 때 2–5 로 정한다. 시각이 하나만 남은 예약은 전(00:00 기준)보다 기한이 짧아지지 않는다.
 * 🔴 5 는 손님에게 시각으로 보여 주지 않는다(약속하지 않은 시각) — 그래서 pickupTime·tourTime 칸에 쓰지 않는다.
 *    4 가운데 예약창이 "호텔에서 HH:MM에 출발합니다" 라고 약속한 투어만 처리기가 pickupTime 에 적는다(promisedStart, 2026-12-29).
 */
import { DEFAULT_DEPARTURE_TIME } from './booking-cutoff.js';
import { MEETING_POINT_TIME, productCode } from './booking-details.js';
import { bookingPickupTime, hhmm, isTourWindowMemo } from './pickup-time.js';

/** 상품 코드 → 투어 페이지에 나온 시작 시각. src/data/tours.ts 의 출발 시각(없으면 첫 정류지)과 같은지 시험이 잠근다. */
export const PAGE_START = {
  tour_seoul_night: MEETING_POINT_TIME,
  charter_seoraksan: '07:30', // 새 코스(PR #1645) — 이 값이 없으면 09:00 부터 세어 출발 22시간 30분 전까지 환불된다
  charter_winter_snow: '10:00',
  // charter_dmz 는 일부러 없다: 새 코스(#1661, 2026-12-23)는 09:00 서울 출발 = 아래 표준. 옛 코스(08:30)로 앞으로 갈 예약은 없다(운영자 확인 2026-12-23).
};

/**
 * 표준(09:00)보다 일찍 떠나기로 2026-12-29 에 정한 세 투어. **지금 결제하는 예약**에만 쓴다(paidNow): 그 값이 refundStartTime 에 얼려진다.
 * 얼린 값도 보이는 시각도 없는 옛 예약에 쓰면 이미 약속한 무료 취소 마감이 1~3시간 당겨진다(PC 검사 2026-12-29). 그 예약은 전처럼 표준으로 센다.
 */
export const EARLIER_START = {
  charter_gyeongju_seoul: '06:00',
  charter_danyang: '07:00',
  charter_nami_chuncheon: '08:00',
};

/**
 * 투어 페이지와 예약창이 "호텔에서 HH:MM에 출발합니다" 라고 약속하는 투어 (2026-12-29).
 * 전에는 이 시각이 결제 뒤 화면에만 나오고 확인 메일·PDF·배차 글에는 빠졌다. src/data/tours.ts startTime 과 같은지 시험이 잠근다.
 */
export const PROMISED_START = {
  charter_seoraksan: '07:30',
  charter_gyeongju_busan: '09:00',
  charter_suwon: '09:00',
  charter_winter_snow: '10:00',
  charter_majang: '09:00',
  // 2026-12-29 운영자가 정한 여섯 투어
  charter_seoul_city: '09:00',
  charter_seoul_suburb: '09:00', // 강화
  charter_busan: '09:00',
  charter_nami_chuncheon: '08:00',
  charter_danyang: '07:00',
  charter_gyeongju_seoul: '06:00',
};

/** 투어 예약창에서 온 예약이고 그 투어가 출발 시각을 약속했으면 그 시각, 아니면 ''. 같은 상품 코드의 차터·플랜 예약에는 붙이지 않는다. */
export const promisedStart = (booking) => (isTourWindowMemo(booking && booking.memo) && PROMISED_START[productCode(booking)]) || '';

/**
 * 주문 때 화면이 보낸 마감 검사용 픽업 시각이 손님이 **고른** 시각이면 그 값, 아니면 ''.
 * 투어 예약창은 시각을 묻지 않고 표준 출발(09:00)이나 투어 페이지 시각을 보내므로 그 둘은 고른 시각이 아니다.
 */
export function pickedOrderTime(pickupTime, productType) {
  const t = hhmm(pickupTime);
  return t && t !== DEFAULT_DEPARTURE_TIME && t !== PAGE_START[productCode({ productType })] && t !== EARLIER_START[productCode({ productType })] ? t : '';
}

/** paidNow = 결제를 확정하며 값을 얼리는 자리(capturePaypalOrder)만 true. @returns {string} 언제나 유효한 "HH:MM" */
export function refundStartTime(booking, { paidNow = false } = {}) {
  const b = booking && typeof booking === 'object' ? booking : {};
  return hhmm(b.refundStartTime) || bookingPickupTime(b) || hhmm(b.tourTime)
    || PAGE_START[productCode(b)] || (paidNow && EARLIER_START[productCode(b)]) || DEFAULT_DEPARTURE_TIME;
}
