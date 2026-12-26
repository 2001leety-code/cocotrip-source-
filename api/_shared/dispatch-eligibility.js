/**
 * 기사가 [수락] 을 누른 순간 이 배차를 받아도 되는가 (순수 함수).
 *
 * 배차 글을 보낸 뒤 손님이 취소하거나 환불받아도 글과 단추는 기사 폰에 남아 있어, 취소된 예약에 기사가 배정되고
 * 손님 연락처까지 보였다(2026-12-23 검토). 텔레그램 수락 트랜잭션이 예약과 배차 문서를 읽은 직후에 부른다.
 */

import { partlyRefundedByAdmin } from './admin-cancelled.js';

/** 운행이 없는 예약 상태. 일부 환불(PARTIALLY_REFUNDED)은 운행한다. 결과를 모르는 환불은 운행으로 보지 않는다. */
const STOPPED = new Set(['CANCELED', 'CANCELLED', 'REFUNDED', 'REFUND_PENDING', 'REFUND_UNKNOWN', 'REFUND_FAILED']);
/** 취소를 처리하는 몇 초 동안의 상태. PayPal 이 거절하면 CONFIRMED 로 돌아온다(cancelBooking.js) → 요청을 닫지 않고 다시 누르게 한다. */
const CANCELING = new Set(['CANCELING', 'CANCELLING']);
const code = (value) => String(value || '').trim().toUpperCase();

/** Firestore Timestamp · Date · 밀리초. 읽을 수 없으면 null. */
function millis(value) {
  if (!value) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  const n = value instanceof Date ? value.getTime() : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 요청을 닫지 않는 까닭 — 잠시 뒤 다시 누르면 된다. */
export const DISPATCH_RETRY = new Set(['NO_BOOKING', 'CANCELING']);
export const DISPATCH_REFUSAL_TEXT = {
  NO_BOOKING: '예약을 찾을 수 없습니다. 잠시 뒤 다시 누르거나 운영자에게 확인해 주세요.',
  CANCELING: '손님이 취소하는 중인 예약입니다. 잠시 뒤 다시 눌러 확인해 주세요.',
  STOPPED: '취소되었거나 환불된 예약입니다',
  EXPIRED: '만료된 배차 요청입니다',
};

/**
 * @param {object} dispatch dispatch_messages 문서 값
 * @param {object|null} booking bookings 문서 값(없으면 null)
 * @returns {''|'NO_BOOKING'|'CANCELING'|'STOPPED'|'EXPIRED'} 빈 글자면 수락해도 된다
 */
export function dispatchRefusal(dispatch, booking, now = Date.now()) {
  if (!booking) return 'NO_BOOKING';
  if (STOPPED.has(code(booking.paymentStatus)) || (STOPPED.has(code(booking.status)) && !partlyRefundedByAdmin(booking))) return 'STOPPED';
  const expires = millis(dispatch && dispatch.expiresAt);
  return expires !== null && expires <= now ? 'EXPIRED' : CANCELING.has(code(booking.status)) ? 'CANCELING' : '';
}
