/**
 * 손으로 넣은 예약의 메일 주소가 그 손님 것인지 (2026-12-25).
 *
 * 운영자가 다른 손님의 주소를 잘못 붙여 넣으면 그 사람에게 호텔과 기사님 번호가 간다. 그래서 손님이 직접 쓴 기록과 맞을 때만 보낸다:
 * 사이트 문의(charter_inquiries) 하나에 같은 주소, 같은 이름, 같은 전화번호(나라 번호까지)가 함께 적혀 있다. 이름과 여행 날짜만 같으면 같은 날 여행하는 동명이인일 수 있다.
 * 맞는 기록이 없으면 보내지 않고 운영자에게 직접 알려 달라고 한다.
 */
import { bookingGuestName } from './booking-contact.js';
import { handEnteredMailTo } from './manual-booking.js';

const SCAN = 20;

/** 이름 견주기: 대소문자·띄어쓰기·성과 이름 순서는 보지 않는다. */
const nameKey = (name) => (typeof name === 'string' ? name : '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean).sort().join(' ');

/** 나라 번호까지 적힌 전화번호의 숫자 전부(+1 202…, 001 202…, 한국 010…). 나라를 모르는 번호는 '' = 같은지 말할 수 없다. */
function phoneKey(value) {
  const text = String(value || '').trim();
  const digits = text.replace(/\D/g, '');
  const full = text.startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : /^010\d{8}$/.test(digits) ? `82${digits.slice(1)}` : '';
  return full.length >= 9 ? full.replace(/^820/, '82') : '';
}

/** 확인할 때 본 값. 보내기 바로 전에 다시 읽은 예약과 다르면 확인하지 않은 것이다. */
export const addressFacts = (booking) => JSON.stringify([handEnteredMailTo(booking), bookingGuestName(booking), booking.tourDate || '', booking.customerPhone || '']);

/** @returns {Promise<boolean>} 조회가 실패하면 던진다 — 모르는 것을 맞다고 하지 않는다. */
export async function isGuestsOwnAddress(db, booking) {
  const email = handEnteredMailTo(booking);
  const want = nameKey(bookingGuestName(booking));
  if (!email || want.length < 2) return false;
  const phone = phoneKey(booking.customerPhone);
  if (!phone) return false;
  const snap = await db.collection('charter_inquiries').where('email', '==', email).limit(SCAN).get();
  return snap.docs.map((doc) => doc.data()).some((q) => nameKey(q.name) === want
    && [q.phone, q.whatsapp].some((one) => phoneKey(one) === phone));
}
