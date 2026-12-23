/**
 * 다른 손님과 같이 타는 투어(서울 나이트투어) 규칙 — 서버 정본. 화면 사본 = src/lib/sharedTour.ts(시험이 같은지 잠금).
 *
 * 운영자 결정 2026-12-23: 최소 3명. 안 모이면 투어 이틀 전에 알리고 날짜 변경 또는 전액 환불.
 * 그래서 투어까지 이틀(집합 시각까지 48시간)이 안 남은 날은 **이미 3명이 확정된 날**이거나 **한 팀이 3명 이상일 때만** 받는다.
 * 이미 모인 인원과 새 손님을 더해서 세지는 않는다(2명 있는 날에 1명은 안 받는다). 확정 인원을 못 읽으면 받지 않는다(돈이 움직이기 전에 거절).
 */
import { hoursUntilDeparture, isPastCutoff } from './booking-cutoff.js';
import { hasExplicitTestSignal } from './booking-test-flags.js';
import { MEETING_POINT_TIME } from './booking-details.js';
import { isCalendarDate } from './calendar-date.js';

/** 값은 src/data/tours.ts 나이트투어 minPax·maxPax 와 같다(시험이 잠금). */
export const SHARED_TOUR = { code: 'tour_seoul_night', min: 3, max: 7 };
export const SHARED_TOUR_NEAR_HOURS = 48;

export const isSharedTourProduct = (productType) =>
  String(productType || '').trim().toLowerCase().replace(/-/g, '_') === SHARED_TOUR.code;

/** 집합(18:00 KST)까지 48시간이 안 남았나. */
export const isSharedTourNearDate = (date, now) =>
  hoursUntilDeparture(date, MEETING_POINT_TIME, now) < SHARED_TOUR_NEAR_HOURS;

/** 예약 마감(집합 8시간 전 = 그날 오전 10시)이 지났나. */
export const isSharedTourClosed = (date, now) => isPastCutoff(date, MEETING_POINT_TIME, SHARED_TOUR.code, 1, now);

/** 한 예약의 인원만으로 최소 인원이 되나(운영자 2026-12-23 "3명 이상 한 팀은 받아"). 값도 이 인원으로 매기므로 인원을 부풀리면 그만큼 낸다. */
export const isSharedTourFullParty = (passengers) => {
  const pax = Number(passengers);
  return Number.isSafeInteger(pax) && pax >= SHARED_TOUR.min && pax <= SHARED_TOUR.max;
};

/** 실제로 올 손님인가 — 이 투어의 확정(CONFIRMED) 예약만. 결제 전·취소·환불 중·시험 예약은 아니다. 아침 요약도 이 판정을 쓴다. */
export const isSharedTourGuest = (id, b) => isSharedTourProduct(b.productType)
  && String(b.status || '').toUpperCase() === 'CONFIRMED' && !hasExplicitTestSignal(id, b);

/** 그 날 확정 인원. */
export async function countSharedTourGuests(db, date) {
  const snap = await db.collection('bookings').where('tourDate', '==', date).get();
  return snap.docs.reduce((sum, doc) => {
    const b = doc.data() || {};
    return isSharedTourGuest(doc.id, b) ? sum + (Number(b.paxCount) || 0) : sum;
  }, 0);
}

/**
 * 이 날짜로 새 예약(또는 날짜 변경)을 받아도 되나(passengers = 이 예약의 인원). 같이 타는 투어가 아니면 늘 통과하고 아무것도 읽지 않는다.
 * @returns {Promise<{ok: true} | {ok: false, status: number, code: string, error: string}>}
 */
export async function checkSharedTourDate({ getDb, productType, date, passengers, now }) {
  if (!isSharedTourProduct(productType)) return { ok: true };
  if (!isCalendarDate(date)) return { ok: false, status: 400, code: 'INVALID_DATE', error: 'A tour date (YYYY-MM-DD) is required' };
  if (isSharedTourClosed(date, now)) return { ok: false, status: 400, code: 'BOOKING_CLOSED', error: 'Booking for that date is closed.' };
  if (!isSharedTourNearDate(date, now) || isSharedTourFullParty(passengers)) return { ok: true };
  let guests;
  try {
    const db = getDb();
    if (!db) throw new Error('Firestore unavailable');
    guests = await countSharedTourGuests(db, date);
  } catch (err) {
    console.error('[shared-tour] guest count unavailable → refused:', err.message);
    return { ok: false, status: 503, code: 'SHARED_TOUR_CHECK_UNAVAILABLE', error: 'Could not check how many guests have booked that date. Please try again.' };
  }
  if (guests >= SHARED_TOUR.min) return { ok: true };
  return {
    ok: false, status: 409, code: 'SHARED_TOUR_NOT_ENOUGH',
    error: `Less than ${SHARED_TOUR_NEAR_HOURS} hours before the tour, only a party of ${SHARED_TOUR.min} or more, or a date that already has ${SHARED_TOUR.min} guests, can be booked.`,
  };
}
