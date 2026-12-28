/**
 * 운영자가 닫은 날(어드민 → tour_availability/{투어 id}/dates/{날짜})로 예약을 옮기지 않는다 (2026-12-23).
 *
 * 좌석 원장이 있는 예약은 transferConfirmedSlot 이 같은 문서를 거래 안에서 본다. 나이트투어와 차터 코드로 파는 투어는 원장이 없어
 * 달력에서는 닫힌 날이 날짜 변경으로는 열려 있었다. 해마다 정해진 휴무(DMZ 월요일 등)는 closed-days.js 가 맡는다.
 * 어느 투어인지는 예약 창이 적은 memo 머리('Tour: <영어 제목>')로 안다 — 상품 코드 하나를 투어 세 개가 함께 쓴다(서울 근교).
 * ponytail: 제목 → id 표는 src/data/tours.ts 의 사본, 시험이 잠근다. 표에 없는 투어·차터 위저드 예약은 닫힌 날이 따로 없어 지나간다.
 */
import { isMeetingPointBooking, memoDetails, memoWithoutAirportNote } from './booking-details.js';
import { fetchOrderSlotBindingState } from './slot-capacity.js';

export const TOUR_ID_BY_EN_TITLE = Object.freeze({
  'Seoul City Full-Day Tour': 'tour-seoul-city',
  'Seoul Night Tour': 'tour-seoul-night',
  'Danyang Nature Day Tour': 'tour-danyang',
  'Incheon & Ganghwa Island Tour': 'tour-ganghwa',
  'DMZ & Paju Day Tour': 'tour-dmz',
  'Nami Island & Chuncheon Tour': 'tour-nami-chuncheon',
  'Gyeongju History Day Tour': 'tour-gyeongju',
  'Busan City Day Tour': 'tour-busan-day',
  'Seoraksan & Sokcho Day Tour': 'tour-seoraksan-sokcho',
  'Gyeongju Day Tour from Busan': 'tour-gyeongju-busan',
  'Suwon Hwaseong & Korean Folk Village Tour': 'tour-suwon-folk-village',
  'Winter Snow Park & Starlight Garden Tour': 'tour-winter-snow',
  'Majang Lake Bridge & North Korea View Tour': 'tour-majang-lake',
});

/** @returns {string} 투어 id, 투어 예약이 아니면 '' */
export function bookedTourId(booking) {
  const b = booking || {};
  if (isMeetingPointBooking(b)) return 'tour-seoul-night';
  const details = memoDetails(memoWithoutAirportNote(b.memo, b.airport));
  return (details && TOUR_ID_BY_EN_TITLE[details.tourName]) || '';
}

/** 좌석 기록이 없는 투어 예약이면 그 투어 문서, 아니면 null (2026-12-23). */
export function seatlessTourRef(db, state, booking) {
  const tourId = state.kind === 'none' ? bookedTourId(booking) : '';
  return tourId ? db.collection('tours').doc(tourId) : null;
}

/** 지금 시간대별 좌석으로 파는 투어인데 이 (옛) 예약에는 좌석 기록이 없다 → 날짜만 옮기면 새 날의 자리를 안 잡아 정원을 넘긴다 → partial(문의로). */
export function withTourSeats(state, tourSnap) {
  const slots = tourSnap && tourSnap.exists ? (tourSnap.data() || {}).slots : null;
  return Array.isArray(slots) && slots.some((s) => s && s.id && s.is_active !== false) ? { kind: 'partial' } : state;
}

/** 예약 하나의 좌석 상태 — 변경 API 와 예약 관리 화면이 같이 쓴다(내 예약은 같은 두 함수로 한꺼번에 읽는다). */
export async function bookingSeatState(db, booking, orderId) {
  const state = await fetchOrderSlotBindingState({ adminDb: db, orderId });
  const tourRef = seatlessTourRef(db, state, booking);
  return tourRef ? withTourSeats(state, await tourRef.get()) : state;
}

/** @returns {Promise<boolean>} 운영자가 그날을 닫았거나 마감했는가. 읽기 오류는 던진다(부르는 쪽이 옮기지 않는다). */
export async function isTourDateClosed(db, booking, date) {
  const tourId = bookedTourId(booking);
  if (!tourId) return false;
  const snap = await db.doc(`tour_availability/${tourId}/dates/${date}`).get();
  const status = snap.exists ? (snap.data() || {}).status : '';
  return status === 'blackout' || status === 'fully_booked';
}
