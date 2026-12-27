/**
 * 미리보기 배포에서만 여는 가짜 배차 화면: /driver/offer#t=demo-open (accepted·taken·expired·… 도 같다).
 * 데이터베이스를 읽지도 쓰지도 않고 아무에게도 보내지 않는다. 운영에서는 부르는 쪽(api/driver-offer.js)이 막는다.
 */
import { offerDetails, offerGuestTexts, offerStops, offerSummary } from './driver-offer.js';

const BOOKING = {
  tourDate: '2027-01-15',
  productType: 'airport_seoul_central',
  pickupTime: '14:30',
  paxCount: 4,
  pickupLocation: '인천국제공항 1터미널',
  dropoffLocation: '가짜호텔 명동점, 서울특별시 중구 명동길 0',
  bookerName: 'TEST GUEST',
  customerPhone: '+82 10-0000-0000',
  memo: 'Vehicle: staria | Messenger: WhatsApp | Notes: Two large suitcases and one child seat, please',
};
/** 가짜 금액 */
const payKrw = 80_000;
const CLOSED = ['taken', 'rejected', 'expired', 'cancelled', 'check', 'reassigned', 'ended', 'replaced', 'locked', 'other_device'];

/** @returns {object|null} 가짜 답. 가짜 열쇠가 아니면 null */
export function demoOffer(token, action) {
  const name = /^demo-([a-z_]+)$/.exec(String(token || ''));
  if (!name) return null;
  if (CLOSED.includes(name[1])) return { state: name[1] };
  if (name[1] === 'accepted' || (name[1] === 'open' && (action === 'accept' || action === 'guest'))) {
    if (action !== 'guest') return { state: 'accepted', driverName: '김가짜' };
    return { state: 'accepted', driverName: '김가짜', payKrw, summary: offerSummary(BOOKING), details: offerDetails(BOOKING, offerGuestTexts(BOOKING).map((item) => item.key)), stops: offerStops({ memo: 'Tour: Seoul City Full-Day Tour' }), changedAfter: false, closesInMs: 7 * 24 * 60 * 60_000 };
  }
  if (name[1] !== 'open') return { state: 'invalid' };
  return action === 'reject' ? { state: 'rejected' } : { state: 'open', driverName: '김가짜', payKrw, summary: offerSummary(BOOKING), seen: 'demo', keepsPhone: true, msLeft: 28 * 60_000 };
}
