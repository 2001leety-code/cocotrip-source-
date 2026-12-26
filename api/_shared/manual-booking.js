/**
 * 운영자가 손으로 넣은 예약(예약 캘린더 · 텔레그램 빠른 예약)인지, 그리고 손님께 안내 메일을 보내도 되는지 (2026-12-25).
 * 화면(예약 추가 칸)과 서버(크론)가 같이 읽는다. 읽어서 말하기만 한다.
 *
 * 손님 메일은 guestEmail 칸에 둔다. payerEmail·userEmail 에 넣으면 그 메일로 로그인한 사람에게 예약 목록과 취소가 열린다
 * (booking-access.js isMemberBooking) — 손으로 적은 주소는 잘못 적었을 수 있어 메일을 보내는 데만 쓴다.
 */
import { cleanContactEmail } from './booking-contact.js';

/** 어디서 온 예약인지(salesChannel). 'direct' 만 우리가 안내한다. 나머지는 그 판매 사이트가 손님에게 안내한다. */
export const SALES_CHANNELS = Object.freeze([
  ['direct', '직접 연락 (WhatsApp, 메일, 전화)'],
  ['getyourguide', 'GetYourGuide'],
  ['viator', 'Viator'],
  ['kkday', 'KKday'],
  ['klook', 'Klook'],
  ['tripcom', 'Trip.com'],
  ['bookingcom', 'Booking.com'],
  ['other', '그 밖의 판매 사이트'],
]);

/** 판매 사이트가 손님 대신 만들어 주는 메일 주소. '직접 연락' 으로 잘못 골라도 보내지 않는다. */
const RELAY = /(?:^|\.)(?:getyourguide|viator|tripadvisor|kkday|klook|trip|ctrip|booking|expedia|airbnb|agoda)\.com$/;
const lower = (value) => String(value || '').trim().toLowerCase();

export function isHandEnteredBooking(booking) {
  const b = booking || {};
  return lower(b.createdBy) === 'admin' || lower(b.paymentMethod) === 'admin-quick-book' || lower(b.source) === 'admin-quick-book';
}

/** 캘린더에서 지금 '확정'인가. 취소했다가 대기로 돌리면 status 는 confirmed 로 남고 adminStatus 만 pending 이다. */
export function isHandEnteredConfirmed(booking) {
  const b = booking || {};
  return lower(b.status) === 'confirmed' && (lower(b.adminStatus) || 'confirmed') === 'confirmed';
}

/** 손으로 넣은 예약의 손님께 보낼 주소. 어디서 왔는지 모르거나 판매 사이트에서 온 예약이면 ''. */
export function handEnteredMailTo(booking) {
  if (!isHandEnteredBooking(booking) || booking.salesChannel !== 'direct') return '';
  const email = cleanContactEmail(booking.guestEmail);
  return RELAY.test(email.split('@')[1] || '') ? '' : email;
}
