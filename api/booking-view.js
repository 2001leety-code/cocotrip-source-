/**
 * POST /api/booking-view (2026-12-29) — "내 예약 보기" 화면(`/booking/view#t=<token>`)의 예약 조회. 읽기만 한다.
 *
 * body: { viewToken } — URL 쿼리로는 받지 않는다. 관리(취소) 토큰은 여기서 통하지 않고, 이 토큰은 취소·변경에서 통하지 않는다(pur 로 가른다).
 * 🔴 링크를 받은 누구나 보는 화면이다: 확인 메일 본문에 없는 것은 답에 넣지 않고, 메일에 있어도 금액·전화·메일 주소·결제 번호·항공편은 뺀다.
 * 답: 200 state 'confirmed' | 'checking' | 'canceled' (뒤 둘은 이름과 장소를 뺀다) · 410 CLOSED(여행 끝 + 7일이 지남) · 401(그 밖 전부 같은 답)
 */
import { captureError } from './_shared/sentry.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { AUTH_REQUIRED_MESSAGE, matchGuestEnvironment } from './_shared/booking-access.js';
import { tripLastDay, verifyBookingViewToken, viewClosesAtMs } from './_shared/booking-view-link.js';
import { asGuestSees } from './_shared/refund-request.js';
import { dispatchRefusal } from './_shared/dispatch-eligibility.js';
import { bookingGuestName } from './_shared/booking-contact.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { seoulCitySchedule } from './_shared/seoul-city-schedule.js';
import { customerServiceLabel, customerVehicleLabel } from './_shared/customer-labels.js';
import { customerPickupLabel, customerDropoffLabel } from './_shared/place-labels.js';
import { concertVanGuestRows, isConcertVanReturn } from './_shared/concert-van.js';
import { isAirportBooking, isMeetingPointBooking, isNoRideBooking, MEETING_POINT, MEETING_POINT_TIME, MEETING_POINT_NOTES, PICKUP_NOTES } from './_shared/booking-details.js';
import { kstDatePlusDays } from './_shared/calendar-date.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};
const LANGS = ['ko', 'en', 'ja', 'zh'];
/** 메일(_send-email.js KNOWN_VEHICLES)과 같은 목록 — 손님 쪽이 보낸 차종 글은 안 보인다. */
const KNOWN_VEHICLES = new Set(['Hyundai Staria', 'Sprinter', 'Bus']);
const RUNNING = new Set(['CONFIRMED', 'MODIFIED', 'COMPLETED', 'PARTIALLY_REFUNDED']);
const ENDED = new Set(['CANCELED', 'CANCELLED', 'REFUNDED']);

function send(res, status, payload) {
  res.writeHead(status, HEADERS);
  return res.end(JSON.stringify(payload));
}
const deny = (res) => send(res, 401, { ok: false, error: AUTH_REQUIRED_MESSAGE, code: 'AUTH_REQUIRED' });
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** 바우처 발급(api/voucher.js)과 같은 판정. 취소 처리 중·환불 확인 중·자리 확인 중은 취소라고도 확정이라고도 하지 않는다. */
function stateOf(booking) {
  const status = str(booking.status).toUpperCase();
  if (dispatchRefusal(null, booking)) return ENDED.has(status) ? 'canceled' : 'checking';
  return RUNNING.has(status) && booking.seatUnconfirmed !== true && booking.checksPending !== true ? 'confirmed' : 'checking';
}

/** 만나는 시각. 공연 뒤 귀가 차는 시각을 약속하지 않는다(공연 시작 시각을 픽업 시각으로 읽지 않게) — guest-trip-mails.js tripFacts 와 같은 규칙. */
const timeOf = (b) => (isConcertVanReturn(b) ? '' : isMeetingPointBooking(b) ? MEETING_POINT_TIME : bookingPickupTime(b) || '');

/** 언어 하나의 글 — 확인 메일의 탑승권 카드·안내와 같은 규칙(_send-email.js confirmationFacts). */
function words(booking, lang) {
  const meetAt = isMeetingPointBooking(booking);
  const isAirport = isAirportBooking(booking);
  const noHotelPickup = isConcertVanReturn(booking);
  const rawPickup = str(booking.pickupLocation);
  const notes = meetAt ? [MEETING_POINT_NOTES[lang].ready, MEETING_POINT[lang].note]
    : noHotelPickup ? []
      : [PICKUP_NOTES[lang].ready, isAirport ? '' : PICKUP_NOTES[lang].sign];
  return {
    service: [customerServiceLabel(booking, lang), seoulCitySchedule(booking)?.label[lang]].filter(Boolean).join(' · '),
    pickup: meetAt ? MEETING_POINT[lang].place : customerPickupLabel(rawPickup, lang) || (isAirport || rawPickup ? '' : PICKUP_NOTES[lang].hotelLobby),
    dropoff: customerDropoffLabel(str(booking.dropoffLocation), lang),
    extra: concertVanGuestRows(booking, lang),
    notes: notes.filter(Boolean),
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    // 서명 먼저 — 통과 전에는 Firestore 를 읽지 않는다.
    const token = verifyBookingViewToken(body && body.viewToken);
    if (!token.ok) return deny(res);

    const db = initAdminDb('booking-view');
    if (!db) throw new Error('Firestore unavailable');
    const snap = await db.collection('bookings').doc(token.payload.oid).get();
    const booking = snap.exists ? asGuestSees(snap.data() || {}) : null;
    if (!booking || isNoRideBooking(booking) || !matchGuestEnvironment(booking, token.payload)) return deny(res);

    const closesAt = viewClosesAtMs(booking);
    if (closesAt === null || closesAt <= Date.now()) return send(res, 410, { ok: false, error: 'This link has closed', code: 'CLOSED' });

    const state = stateOf(booking);
    const vehicle = customerVehicleLabel(booking.vehicleType);
    const all = Object.fromEntries(LANGS.map((l) => [l, words(booking, l)]));
    return send(res, 200, {
      ok: true,
      data: {
        state,
        bookingRef: str(booking.bookingRef), // 없으면 그 줄을 안 보인다 — 문서 id 는 PayPal 주문 번호라 대신 쓰지 않는다
        tourDate: booking.tourDate,
        ...(tripLastDay(booking) ? { tourEndDate: tripLastDay(booking) } : {}),
        closesOn: kstDatePlusDays(closesAt),
        ...(state === 'confirmed' ? {
          time: timeOf(booking),
          guestName: bookingGuestName(booking),
          paxCount: Number(booking.paxCount) || 0,
          vehicle: KNOWN_VEHICLES.has(vehicle) ? vehicle : '',
          meetingPoint: isMeetingPointBooking(booking),
          words: all,
        } : { words: Object.fromEntries(LANGS.map((l) => [l, { service: all[l].service }])) }),
      },
    });
  } catch (err) {
    console.error('[booking-view] error:', err && err.message);
    await captureError(err, { route: 'booking-view', method: req.method });
    return send(res, 500, { ok: false, error: 'Internal error', code: 'INTERNAL_ERROR' });
  }
}
