/**
 * 기사님 배차 링크 (2026-12-23) — 텔레그램 없이 링크 하나로 수락한다.
 *
 * 흐름: 운영자가 기사님마다 링크를 하나씩 만든다 → 카톡 등으로 보낸다 → 기사님이 화면에서 [수락하기]를 누른다.
 *
 * 규칙
 *   - 링크를 여는 것(view)은 아무것도 바꾸지 않는다. 바꾸는 것은 accept·reject 뿐이다.
 *   - 수락 전: 날짜·시간·인원·지역 이름만(운영자 2026-12-23 "지역명은 있어야 돼"). 손님 이름·연락처·호텔·메모는 응답에 넣지 않는다.
 *   - 답(수락·거절)은 그 기사님만: 링크를 다른 기사님께 잘못 보내도 배정과 손님 정보가 넘어가지 않게 본인 휴대폰 번호 전체를 맞춰 본다(뒤 4자리는 다른 기사님과 겹칠 수 있다).
 *     번호는 링크 열쇠와 섞은 해시만 둔다(열쇠가 없으면 되짚을 수 없다). 다섯 번 틀리면 잠근다.
 *     번호 그대로는 한 경우에만 둔다(2026-12-27): 손님께 하루 전 안내를 보내는 스위치가 켜져 있고, 화면이 그 말을 보여 준 뒤 기사님이 수락했을 때.
 *     링크 기록의 driverPhone 에만 적고(예약 문서는 손님이 읽을 수 있다) 어떤 응답에도 싣지 않는다. 운행이 끝나거나 이 기사님 배차가 아니게 되면 sweepDriverPhones 가 지운다.
 *   - 수락 뒤: 손님 정보는 guest 물음의 답에만 있고, 물을 때마다 그 순간의 배차를 다시 본다. 수락한 폰에서만 보인다(폰이 만든 열쇠의 해시를 수락할 때 묶는다). 손님이 적은 글은 운영자가 링크를 만들며 확인한 것만 보인다(driver-guest-text.js).
 *   - 링크에는 여행 날짜를 적어 두지 않는다(상황 단추를 누른 날짜 stepsDate 만은 적고, 날짜가 바뀌었는지 견주는 데만 쓴다). 열 때마다, 지울 때마다 예약의 첫날(tourDate)과 마지막 날(tourEndDate)을 새로 읽는다.
 *     여러 날 운행의 마지막 날은 운영자가 링크를 만들 때 확인해 예약에 적는다. 운영자가 본 날짜(tripKey)가 지금 예약과 다르면 적지 않고 다시 묻는다.
 *     손님이 날짜를 바꾸면(modifyBooking.js) 마지막 날도 같은 만큼 옮겨진다.
 *   - 한 예약에 한 분: bookings.dispatchStatus 를 트랜잭션에서 읽고 쓴다. 텔레그램 수락(telegram-webhook-driver.js)과 같은 칸이라
 *     두 길을 같이 써도 한 분만 확정된다.
 *   - 기사님이 받는 금액은 수락 전부터 보인다. 링크를 만든 뒤에는 바뀌지 않고, 고치려면 새 링크를 보낸다(그 기사님의 앞 링크는 닫힌다).
 *     예약 문서에는 적지 않는다 — 손님이 자기 예약 문서를 읽을 수 있다(firestore.rules). 손님이 낸 금액은 어떤 응답에도 없다.
 *   - driver_offers 에는 손님 정보를 저장하지 않는다. 화면은 늘 예약 문서를 새로 읽는다.
 *
 *   - 배차 바로가기(2026-12-25, /driver): 운영자가 초대한 구글 계정으로 들어온 기사님께는 임시 열쇠(pass)를 준다. 임시 열쇠는 구글 로그인과
 *     초대 명단이 이미 본인임을 확인한 것이라 번호를 묻지 않고, 수락한 폰이 아니어도 본인 배차를 다시 볼 수 있다. 쓸 때마다 스위치와 명단을 다시 본다 —
 *     스위치를 끄거나 초대를 지우면 그 순간부터 열리지 않는다. 카톡 링크의 규칙은 그대로다.
 *     임시 열쇠만으로는 열리지 않는다: 그 기사님으로 로그인한 브라우저의 표시(session 쿠키)가 함께 있어야 한다. 카톡 링크로 수락한 배차의 손님 정보는
 *     바로가기에서 보이지 않는다(viaApp) — 링크를 받은 분과 바로가기에서 고른 분이 다를 수 있다.
 *
 * db·FieldValue·지금 시각을 밖에서 받는다 — 시험이 진짜 Firestore 없이 돈다.
 */
import { createHash, randomBytes } from 'node:crypto';
import { bookingPickupTime } from './pickup-time.js';
import { isMeetingPointBooking, isNoRideBooking, MEETING_POINT, MEETING_POINT_TIME } from './booking-details.js';
import { concertVanDriverLines, isConcertVanReturn } from './concert-van.js';
import { dispatchArea } from './dispatch-area.js';
import { needsRelease, releasePatch } from './dispatch-wipe.js';
import { DRIVER_PAY_RECORDS, payText, validPayKrw } from './driver-pay.js';
import { guestTexts, shownTexts, telOf } from './driver-guest-text.js';
import { isMultiDay, rideAsk, rideFlight, rideMissing, rideNotes, rideProduct, rideView, tripArea } from './driver-ride-notes.js';
import { stopCards, tourStops } from './stop-notes.js';
import { isCalendarDate, tourDateEndKstMs } from './calendar-date.js';
import { agreedTo, DISPATCH_APP_FLAG, DISPATCH_MEMBERS, sessionLeftMs } from './dispatch-member-keys.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { balanceLeftKRW } from './site-deposit.js';
import { mapQuery, rideReminder, stepsOpen, takeStep } from './ride-day.js';

export const DRIVER_OFFERS = 'driver_offers';
export const OFFER_MINUTES = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 운행이 끝난 뒤 이만큼 지나면 화면에서 손님 정보가 사라지고 링크 기록도 지운다(처리방침의 1개월보다 짧다). */
const KEEP_AFTER_TOUR_MS = 7 * DAY_MS;
/** 배차 바로가기가 만드는 임시 열쇠. 문서에는 열쇠의 해시와 어느 링크의 누구 것인지만 있다. 지나면 바로가기에서 다시 열면 된다. */
export const DRIVER_OFFER_PASSES = 'driver_offer_passes';
const PASS_MS = 12 * 60 * 60 * 1000;
const ID_RE = /^[0-9a-f]{64}$/;
const MAX_WRONG_PHONES = 5;
const MAX_TRIP_DAYS = 30;
/** 기사님 번호를 손님께 알리는 스위치. 꺼져 있으면 번호를 받아도 저장하지 않는다 */
const PHONE_FLAG = 'guest_day_before_enabled';
/** 마지막 운행일이 끝나고 번호를 지우기까지. 밤늦은 픽업은 자정 뒤에도 고친 안내를 볼 수 있어(guest-day-before.js LATE_MS 2시간) 그보다 길어야 한다 */
const PHONE_AFTER_TOUR_MS = 3 * 60 * 60 * 1000;
/** 번호를 둔 기록을 이만큼마다 다시 본다(점검이 5분 간격이라 늦어도 한 시간 안). 취소와 재배차는 여러 곳에서 일어나 여기 한 곳에서 지운다 */
const PHONE_CHECK_MS = 50 * 60 * 1000;
/** 링크 기록의 꼴. 이 값이 없는 기록은 닫힌 링크로 본다(여행 날짜를 링크에 적던 개발 중의 꼴, 사이트에 올라간 적 없음). */
const OFFER_VERSION = 2;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const str = (value) => (typeof value === 'string' ? value.trim() : '');
const lower = (value) => str(value).toLowerCase();
/** 국내 휴대폰 번호를 숫자만으로 맞춘다: "+82 10-…"·"010-…"·"10…" → "010…". 아니면 ''. */
export const mobileOf = (value) => {
  const digits = String(value || '').replace(/\D/g, '').replace(/^82(?=0?1)/, '').replace(/^(?=1\d{8,9}$)/, '0');
  return /^01\d{8,9}$/.test(digits) ? digits : '';
};
/** 기사님 번호를 이 링크 열쇠와 섞은 값 */
export const phoneHashOf = (token, mobile) => sha256(`${token}:${mobile}`);
export const isOfferSecret = (value) => typeof value === 'string' && TOKEN_RE.test(value);

/** 'open' = 기사님께 보내도 되는 예약. 모르는 상태는 보내지 않는다. ponytail: #1629 의 bookingState().canDispatch 가 들어오면 그걸 쓴다. */
const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);
function bookingGate(booking, nowMs) {
  if (!booking) return 'cancelled';
  const status = lower(booking.status);
  const shown = lower(booking.adminStatus);
  const byOperator = lower(booking.createdBy) === 'admin' || lower(booking.paymentMethod) === 'admin-quick-book';
  if ([shown, status].some((s) => CLOSED.has(s))) return 'cancelled';
  // 일부 환불·취소 처리 중처럼 운행할지 여기서 알 수 없는 상태: 안 간다고도 간다고도 하지 않는다
  if (status !== 'confirmed' && !(byOperator && (!status || status === 'pending') && shown === 'confirmed')) return 'check';
  if (isNoRideBooking(booking)) return 'cancelled';
  const end = lastDayEndMs(booking);
  return end === null || end < nowMs ? 'ended' : 'open';
}

/** 첫날에서 last 까지 며칠 뒤인지(첫날이면 0). 날짜가 아니거나 첫날보다 앞이거나 너무 멀면 null. */
function extraDays(booking, last) {
  if (!isCalendarDate(booking.tourDate) || !isCalendarDate(last)) return null;
  const days = (Date.parse(last) - Date.parse(booking.tourDate)) / DAY_MS;
  return days >= 0 && days <= MAX_TRIP_DAYS ? days : null;
}
/** 지금 예약의 마지막 운행일 끝. 마지막 날을 알 수 없으면 첫날까지만 센다 — 손님 정보가 더 오래 남지 않는 쪽. 첫날도 모르면 null. */
function lastDayEndMs(booking) {
  const first = tourDateEndKstMs(booking.tourDate);
  return first === null ? null : first + (extraDays(booking, booking.tourEndDate) || 0) * DAY_MS;
}
/** 금액 기록에 적는 운행일. 여러 날이면 마지막 날(해를 넘기면 다음 해의 기록이다) */
const payDay = (booking) => str(extraDays(booking, booking.tourEndDate) ? booking.tourEndDate : booking.tourDate);
/** 이 시각부터 손님 정보를 닫고 링크 기록을 지운다. 예약이나 날짜를 읽을 수 없으면 0(바로 닫는다). */
function deleteDueMs(booking) {
  const end = booking ? lastDayEndMs(booking) : null;
  return end === null ? 0 : end + KEEP_AFTER_TOUR_MS;
}

/** 링크 기록(손님 정보 없음)을 지우는 때. 마지막 날을 모르면 운행 중에 지워지지 않게 가장 긴 여행만큼 두고, 화면은 위 기한에 먼저 닫힌다. */
function recordDueMs(booking) {
  const first = booking ? tourDateEndKstMs(booking.tourDate) : null;
  return first !== null && extraDays(booking, booking.tourEndDate) === null ? first + MAX_TRIP_DAYS * DAY_MS : deleteDueMs(booking);
}
/** 이 예약의 지금 배차가 이 링크로 수락한 이 기사님 것인가 */
const holdsRide = (booking, offer, offerId) => booking.dispatchStatus === 'accepted' && booking.dispatchOfferId === offerId && booking.driver === offer.driverName;
/** 이 시각부터 기사님 번호를 두지 않는다. 예약이 없거나, 취소됐거나, 다른 기사님 배차면 0(바로 지운다). */
function phoneDueMs(booking, offer, offerId, nowMs) {
  if (bookingGate(booking, nowMs) === 'cancelled' || !holdsRide(booking, offer, offerId)) return 0;
  const end = lastDayEndMs(booking);
  return end === null ? 0 : end + PHONE_AFTER_TOUR_MS;
}
/** 등록 번호(drivers/{chatId}.phone)가 수락한 뒤 바뀌었는지 견주는 값. 고친 때(phoneAtMs)는 봇에서 고칠 때만 남아 콘솔에서 고친 것은 내용으로 안다 */
const registeredKey = (offerId, driver) => phoneHashOf(offerId, mobileOf(driver && driver.phone));
/** 봇에서 등록 번호를 적을 때 저장할 것. 고친 때(phoneAtMs)는 번호가 정말 바뀌었을 때만 남긴다. 카톡 아이디만 고쳐도 번호를 함께 적기 때문이다 */
export function registeredPhone(before, phone, nowMs = Date.now()) {
  const digits = (value) => mobileOf(value) || String(value || '').replace(/\D/g, '');
  return { phone, ...(digits(before) === digits(phone) ? {} : { phoneAtMs: nowMs }) };
}
/**
 * 손님께 알릴 기사님 번호('010…'). 기사님이 이 링크로 수락하며 적은 것이 먼저고, 그 뒤에 운영자가 등록 번호를 바꿨으면 바꾼 것이다. 모르면 ''.
 * offer = driver_offers/{booking.dispatchOfferId}, driver = drivers/{chatId}. 없으면 null
 */
export function guestDriverPhone(booking, offer, driver) {
  const registered = mobileOf(driver && driver.phone);
  const mine = offer && offer.status === 'accepted' && holdsRide(booking, offer, booking.dispatchOfferId) ? mobileOf(offer.driverPhone) : '';
  const changed = registered && offer && (offer.registeredKey !== registeredKey(booking.dispatchOfferId, driver) || driver.phoneAtMs > offer.respondedAtMs);
  return mine && !changed ? mine : registered;
}
/** 운영자가 본 여행 날짜. 마지막 날을 적어 보낼 때 함께 보내, 그 사이 예약이 바뀌었으면 늦은 요청이 덮지 못하게 한다. */
export const tripKey = (booking) => `${str(booking.tourDate)}~${str(booking.tourEndDate)}`;

/** 공연 밴의 공연장 이름(가격표의 닫힌 목록) */
function vanVenue(booking) {
  const line = concertVanDriverLines(booking).find((l) => l.startsWith('공연장: '));
  return line ? line.slice('공연장: '.length) : '';
}

/** 수락 전에 보이는 전부. 새 칸을 넣으려면 운영자에게 먼저 묻는다. */
export function offerSummary(raw) {
  const booking = rideView(raw);
  const venue = vanVenue(booking);
  const back = isConcertVanReturn(booking);
  const meeting = isMeetingPointBooking(booking);
  const pax = Number(booking.paxCount);
  return {
    date: isCalendarDate(booking.tourDate) ? booking.tourDate : '',
    lastDay: extraDays(booking, booking.tourEndDate) ? booking.tourEndDate : '',
    time: meeting ? MEETING_POINT_TIME : bookingPickupTime(booking) || '',
    afterShow: back, // 공연 밴 귀가: 시각 대신 '공연이 끝난 뒤'
    pax: Number.isInteger(pax) && pax > 0 ? pax : 0,
    from: back && venue ? venue : dispatchArea(meeting ? MEETING_POINT.ko.place : booking.pickupLocation),
    ask: [...rideAsk(booking), ...(booking.tourEndDate && extraDays(booking, booking.tourEndDate) === null ? ['날짜가 바뀌었어요. 마지막 운행일을 운영자에게 확인해 주세요.'] : [])],
    to: (!back && venue) || dispatchArea(booking.dropoffLocation) || tripArea(booking),
  };
}

const shortHash = (value) => sha256(JSON.stringify(value)).slice(0, 16);
/** 기사님이 본 내용과 금액이 그대로인지 확인하는 값 — 화면을 열어 둔 사이 바뀌면 옛 내용으로 수락되지 않게. */
const seenKey = (booking, offer, offerId) => shortHash([offerId, offer.payKrw, offerSummary(booking)]);
/** 수락한 뒤 호텔·시간·연락처 어느 것이라도 바뀌었는지. 가린 글이 바뀐 것도 알린다(내용은 나가지 않는다). */
const acceptedKeyOf = (booking, offerId) => shortHash([offerId, offerSummary(booking), offerDetails(booking, offerGuestTexts(booking).map((item) => item.key))]);

/** 운영자가 링크를 만들기 전에 확인할 손님 글. 고른 것의 key 를 createDriverOffers 의 shown 으로 보낸다. */
export const offerGuestTexts = (raw) => guestTexts(rideView(raw));

/** 수락한 기사님 한 분에게만 보이는 운행 정보. shown = 운영자가 확인한 손님 글의 key. 없으면 손님이 적은 글은 하나도 나가지 않는다. */
export function offerDetails(raw, shown = []) {
  const booking = rideView(raw);
  const meeting = isMeetingPointBooking(booking);
  const texts = shownTexts(booking, shown);
  const van = concertVanDriverLines(booking, () => texts.van || '운영자에게 확인해 주세요');
  const flight = rideFlight(booking);
  return {
    product: rideProduct(booking),
    missing: rideMissing(booking, { guest: texts.has.has('guest'), phone: texts.has.has('phone'), flight, fixedPlace: meeting || van.length > 0 }),
    guest: texts.guest,
    phone: texts.phone,
    tel: telOf(texts.phone),
    messenger: texts.messenger,
    pickup: meeting ? MEETING_POINT.ko.place : van.length ? '' : texts.pickup,
    dropoff: van.length ? '' : texts.dropoff,
    van: van.length > 0, // 공연 밴: 타는 곳·내리는 곳을 아래 줄이 설명한다
    flight,
    notes: [...van, ...rideNotes(booking, texts)],
  };
}

/** 가는 곳마다 주차·내려 줄 곳·쉬는 날. 투어로 정해진 곳만, 우리 표의 글자로만 나간다 — 손님이 고른 곳은 운영자가 확인하지 않았을 수 있어 넣지 않는다. */
export const offerStops = (booking) => stopCards(tourStops(booking));

const forgetPhone = (FieldValue) => ({ driverPhone: FieldValue.delete(), registeredKey: FieldValue.delete(), phoneCheckAtMs: FieldValue.delete() });

/** 날짜가 앞당겨져도 보관 기한을 넘기지 않게 하루에 한 번은 예약을 다시 본다. */
const nextCheckMs = (booking, nowMs) => Math.min(nowMs + DAY_MS, recordDueMs(booking));

const millis = (at) => (at && typeof at.toMillis === 'function' ? at.toMillis() : String(at || ''));
/** 지금 확정된 배차를 가리키는 값. 정해진 배차가 없으면 ''. 운영자가 본 그 배차만 풀게 한다. */
export const dispatchKey = (booking) => (booking.dispatchStatus === 'accepted'
  ? sha256(JSON.stringify([booking.dispatchOfferId || '', booking.driver || '', booking.dispatchedDriverId || '', millis(booking.acceptedAt)])).slice(0, 24)
  : '');

/** 카카오톡에 붙일 글에서 링크를 뺀 앞부분. 지역 이름과 기사님 금액까지만 적는다. */
function offerText(booking, payKrw) {
  const { date, lastDay: until, time, from, to } = offerSummary(booking);
  const route = from && to ? `${from} → ${to}` : from || to;
  return `[코코트립] 새 배차예요. ${[until ? `${date} ~ ${until}` : date, time].filter(Boolean).join(' ')}${route ? `\n${route}` : ''}\n받는 금액 ${payText(payKrw)}\n링크를 열어 수락해 주세요.`;
}

/**
 * 기사님마다 링크 하나. 아무에게도 보내지 않는다. 예약 문서에는 운영자가 확인한 마지막 날(tourEndDate)만 적는다.
 * 다만 replace = 풀려는 배차의 dispatchKey 면 그 배차를 풀고 새로 보낸다(기사님이 못 가게 됐거나 폰을 바꿨을 때). 앞 기사님 화면은 바로 닫힌다.
 * 그 사이 배차가 바뀌었거나 같은 요청이 두 번 오면 DISPATCH_CHANGED — 새로 확정된 기사님을 지우지 않는다.
 * @param {{ db: any, FieldValue: any, orderID: string, drivers: { name: string, phone: string, vehicle?: string, chatId?: string, memberId?: string }[], payKrw: number, shown?: string[], lastDay?: string, trip?: string, replace?: string, minutes?: number, origin: string, nowMs?: number }} args
 */
export async function createDriverOffers({ db, FieldValue, orderID, drivers, payKrw, shown = [], lastDay = '', trip = '', replace = '', minutes = OFFER_MINUTES, origin, nowMs = Date.now() }) {
  const people = (Array.isArray(drivers) ? drivers : []).map((d) => ({
    name: str(d && d.name).normalize('NFC').replace(/[\p{C}<>]/gu, '').slice(0, 40).trim(),
    mobile: mobileOf(d && d.phone),
    vehicle: str(d && d.vehicle).slice(0, 60),
    chatId: /^\d{1,20}$/.test(String((d && d.chatId) || '')) ? String(d.chatId) : '',
    memberId: ID_RE.test(str(d && d.memberId)) ? d.memberId : '', // 부르는 쪽이 초대 명단과 맞춰 본 것만 보낸다
  }));
  if (!str(orderID) || String(orderID).includes('/')) return { ok: false, code: 'MISSING_ORDER_ID' };
  if (!people.length || people.length > 20 || people.some((d) => !d.name)) return { ok: false, code: 'INVALID_DRIVERS' };
  if (new Set(people.map((d) => d.name)).size !== people.length) return { ok: false, code: 'DUPLICATE_DRIVERS' };
  if (people.some((d) => !d.mobile)) return { ok: false, code: 'DRIVER_PHONE_REQUIRED' };
  if (new Set(people.map((d) => d.mobile)).size !== people.length) return { ok: false, code: 'DUPLICATE_PHONES' };
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 24 * 60) return { ok: false, code: 'INVALID_MINUTES' };
  if (!validPayKrw(payKrw)) return { ok: false, code: 'PAY_REQUIRED' };

  // 보여도 된다고 운영자가 고른 손님 글(글이 아니라 해시). 예약의 글이 바뀌면 맞지 않아 저절로 가려진다
  const okay = (Array.isArray(shown) ? shown : []).filter((key) => /^[0-9a-f]{16}$/.test(key)).slice(0, 10);

  const bookingRef = db.collection('bookings').doc(String(orderID));
  const sentBefore = db.collection(DRIVER_OFFERS).where('orderID', '==', String(orderID));
  const telegramBefore = db.collection('dispatch_messages').where('orderID', '==', String(orderID));
  return db.runTransaction(async (tx) => {
    const [snap, before, telegram] = [await tx.get(bookingRef), await tx.get(sentBefore), await tx.get(telegramBefore)];
    if (!snap.exists) return { ok: false, code: 'NOT_FOUND' };
    const booking = snap.data();
    // 여러 날 상품은 마지막 날을 운영자가 적는다. 비운 채 보내면 둘째 날부터 기사님 화면이 닫힌다.
    // trip = 마지막 날을 적을 때 운영자가 본 날짜. 첫날이든 마지막 날이든 그 사이 바뀌었으면 늦은 요청이다 — 적지 않고 지금 날짜로 다시 묻는다.
    const late = lastDay && trip !== tripKey(booking);
    if (late || (!lastDay && (isMultiDay(booking) || extraDays(booking, booking.tourEndDate) || /(?:^| \| )Last day: /.test(str(rideView(booking).memo))))) {
      return { ok: false, code: 'LAST_DAY_REQUIRED', firstDay: str(booking.tourDate), trip: tripKey(booking) };
    }
    if (lastDay && extraDays(booking, lastDay) === null) return { ok: false, code: 'INVALID_LAST_DAY' };
    const tourEndDate = lastDay || str(booking.tourDate);
    const dated = { ...booking, tourEndDate };
    if (bookingGate(dated, nowMs) !== 'open') return { ok: false, code: 'NOT_DISPATCHABLE' };
    if (booking.dispatchStatus === 'accepted' && !replace) return { ok: false, code: 'ALREADY_ACCEPTED' };
    if (replace && replace !== dispatchKey(booking)) return { ok: false, code: 'DISPATCH_CHANGED' };
    if (booking.tourEndDate !== tourEndDate) tx.update(bookingRef, { tourEndDate });
    if (replace) {
      const gone = FieldValue.delete();
      tx.update(bookingRef, {
        dispatchStatus: gone, dispatchOfferId: gone, dispatchedDriverId: gone, driverChatId: gone, acceptedAt: gone,
        driver: '', driverName: '', driverVehicle: '', dispatchReleasedAtMs: nowMs, updatedAt: FieldValue.serverTimestamp(),
      });
      // 앞 기사님이 수락한 금액은 지우지 않고, 풀린 때만 적는다. 이 뒤로는 keepPayDay 가 맞추지 않으니 방금 적은 마지막 날까지 넣어 여기서 마지막으로 맞춘다
      if (booking.dispatchOfferId) tx.set(db.collection(DRIVER_PAY_RECORDS).doc(booking.dispatchOfferId), { releasedAtMs: nowMs, ...(isCalendarDate(booking.tourDate) ? { tourDate: payDay(dated) } : {}) }, { merge: true });
      // 앞 차수의 텔레그램 요청도 닫는다. 답하지 않은 글로는 수락하지 못하고, 수락했던 기사 글의 손님 정보는 dispatch-sweep 이 지운다.
      for (const doc of telegram.docs) if (needsRelease(doc.data())) tx.update(doc.ref, releasePatch(doc.data(), nowMs));
    }
    const expiresAtMs = nowMs + minutes * 60_000;
    // 금액을 고쳐 다시 보내면 그 기사님의 옛 링크로는 수락되지 않는다. 배차를 풀 때는 앞 차수의 링크를 누구 것이든 모두 닫는다.
    for (const doc of before.docs) {
      const old = doc.data();
      const again = people.some((d) => d.name === old.driverName);
      if (old.status === 'sent' && (again || replace)) tx.update(doc.ref, { status: again ? 'replaced' : 'taken', openUntilMs: FieldValue.delete() });
      else if (old.driverPhone) tx.update(doc.ref, forgetPhone(FieldValue)); // 앞 기사님의 배차를 풀었다
    }
    const offers = people.map((driver) => {
      const token = randomBytes(32).toString('base64url');
      tx.set(db.collection(DRIVER_OFFERS).doc(sha256(token)), {
        v: OFFER_VERSION,
        orderID: String(orderID),
        driverName: driver.name,
        driverVehicle: driver.vehicle,
        driverChatId: driver.chatId ? Number(driver.chatId) : null,
        phoneHash: phoneHashOf(token, driver.mobile),
        ...(driver.memberId ? { memberId: driver.memberId } : {}),
        payKrw,
        shown: okay,
        status: 'sent',
        sentAtMs: nowMs,
        expiresAtMs,
        openUntilMs: expiresAtMs, // 답하거나 만료되면 지운다 → 점검이 색인 하나로 남은 링크만 찾는다
        checkAtMs: nextCheckMs(dated, nowMs), // 이때마다 예약 날짜를 다시 읽어 지울지 정한다
      });
      const url = `${origin}/driver/offer#t=${token}`;
      return { id: sha256(token), driverName: driver.name, ...(driver.memberId ? { memberId: driver.memberId } : {}), url, message: `${offerText(dated, payKrw)}\n${url}` };
    });
    return { ok: true, expiresAtMs, offers, trip: tripKey(dated) };
  });
}

/**
 * 만들어 둔 링크로 지금 보낼 글(링크는 뺀 앞부분). 보내면 안 되면 ''.
 * 운영자가 복사할 때마다 묻는다 — 그 사이 다른 기기에서 기사님을 바꿨거나 예약 날짜와 장소가 바뀌었을 수 있다.
 * 링크가 아직 열려 있고, 그 뒤에 만든 링크(답이 무엇이든)나 보낸 텔레그램 배차가 없을 때만 글을 준다.
 */
export async function offerTextNow({ db, orderID, offerId, nowMs = Date.now() }) {
  const [snap, sent] = await Promise.all([
    db.collection('bookings').doc(String(orderID)).get(),
    db.collection(DRIVER_OFFERS).where('orderID', '==', String(orderID)).get(),
  ]);
  const mine = sent.docs.find((doc) => doc.id === offerId);
  if (!snap.exists || !mine) return '';
  const [booking, offer] = [snap.data(), mine.data()];
  if (describe({ offer, offerId, booking, deviceHash: '', nowMs }).state !== 'open') return '';
  if (sent.docs.some((doc) => doc.data().sentAtMs > offer.sentAtMs) || Number(millis(booking.dispatchedAt)) > offer.sentAtMs) return '';
  return offerText(booking, offer.payKrw);
}

/**
 * 지금 이 링크로 보여 줄 화면. 읽기만 한다.
 * full = 'guest' 로 물었을 때만. 손님 정보는 그 답에만 넣는다 — 열기와 수락의 답은 아무리 늦게 도착해도 손님 정보가 없고,
 * 손님 정보를 달라는 물음마다 이 순간의 배차를 다시 읽는다. 다시 배차한 뒤에 온 물음에는 'reassigned' 만 나간다.
 * 남는 틈 하나: 다시 배차하기 바로 전에 떠난 답은 서버가 거둘 수 없다(인터넷으로 보내는 어떤 화면도 같다).
 * 그 답도 화면이 물은 지 5초 안에 받은 것만 쓰고, 5초 뒤 한 번 더 확인해 닫는다(driver-offer-page.js). 새로 보인 화면은 통신이 되면 약 10초(확인이 느리면 20초까지),
 * 답이 늘 5초 넘게 걸리는 곳에서는 보여 주지 않고 통신이 좋은 곳에서 열라고 안내한다 — 더 늦은 답까지 받으면 그 사이 다시 배차된 손님 정보가 보인다.
 * known = 배차 바로가기의 임시 열쇠로 열었다(본인 확인이 끝났다). 화면은 번호 칸을 두지 않는다.
 *   day = 운행하는 날의 단추(길찾기, 상황). 바로가기로 연 화면에만 있다.
 * 이미 보던 화면은 1분마다의 확인에서 닫힌다. 그 순간 폰의 통신이 끊기면 10분 뒤 화면이 스스로 가린다.
 * 그 답은 아직 배차가 이 기사님 것일 때, 이미 수락해 볼 수 있던 분께 나간 것이다. 새로 알게 되는 사람은 없다.
 */
/** 누른 단추. 날짜가 바뀐 운행은 처음부터 다시 누른다. */
const stepsOf = (offer, booking) => (offer.stepsDate === booking.tourDate && offer.steps) || {};
function describe({ offer, offerId, booking, deviceHash, nowMs, full, known }) {
  if (offer.v !== OFFER_VERSION) return { state: 'check' };
  const { payKrw, driverName } = offer;
  const gate = bookingGate(booking, nowMs);
  if (offer.status === 'accepted') {
    if (gate === 'cancelled' || gate === 'check') return { state: gate };
    if (nowMs >= deleteDueMs(booking)) return { state: 'ended' };
    if (!holdsRide(booking, offer, offerId)) return { state: 'reassigned' };
    if (known ? !offer.viaApp : !deviceHash || deviceHash !== offer.deviceHash) return { state: 'other_device' };
    if (!full) return { state: 'accepted', driverName };
    const details = offerDetails(booking, offer.shown);
    return { state: 'accepted', driverName, payKrw, summary: offerSummary(booking), details, stops: offerStops(booking), ...(balanceLeftKRW(booking) ? { balanceKRW: balanceLeftKRW(booking) } : {}), changedAfter: offer.acceptedKey !== acceptedKeyOf(booking, offerId), closesInMs: deleteDueMs(booking) - nowMs, ...(known ? { day: { open: stepsOpen(offerSummary(booking), nowMs), steps: stepsOf(offer, booking), map: { pickup: mapQuery(details.pickup), dropoff: mapQuery(details.dropoff) } } } : {}) };
  }
  if (offer.status === 'rejected' || offer.status === 'locked') return { state: offer.status };
  if (gate !== 'open') return { state: gate };
  // 배차가 풀리기 전 차수의 링크는 어떤 상태로 남아 있어도 수락되지 않는다
  const oldRound = offer.sentAtMs < (booking.dispatchReleasedAtMs || 0) && offer.status !== 'replaced';
  if (booking.dispatchStatus === 'accepted' || offer.status === 'taken' || oldRound) return { state: 'taken' };
  if (offer.status === 'replaced') return { state: 'replaced' };
  if (offer.status !== 'sent' || nowMs >= offer.expiresAtMs) return { state: 'expired' };
  // 마지막 날이 첫날과 어긋난 예약(손으로 한쪽만 고친 경우)은 며칠 운행인지 알 수 없다 — 수락하지 않고 운영자에게 묻게 한다
  if (extraDays(booking, booking.tourEndDate) === null) return { state: 'check' };
  return { state: 'open', driverName, payKrw, summary: offerSummary(booking), seen: seenKey(booking, offer, offerId), msLeft: offer.expiresAtMs - nowMs };
}

/** 이 기사님의 이 링크를 여는 임시 열쇠를 만든다. partner = 우리 예약이 아니라 사장님이 올린 배차(partner_dispatches). 부르는 쪽이 본인(구글 로그인 + 초대 명단)과 링크의 주인을 확인한 뒤에만 부른다. */
export async function makeOfferPass({ db, offerId, memberId, partner = false, nowMs = Date.now() }) {
  const pass = randomBytes(32).toString('base64url');
  await db.collection(DRIVER_OFFER_PASSES).doc(sha256(pass)).set({ offerId, memberId, expiresAtMs: nowMs + PASS_MS, ...(partner ? { partner: true } : {}) });
  return pass;
}

/** 임시 열쇠가 가리키는 링크. 없는 열쇠면 null. 스위치가 꺼졌거나, 초대가 지워졌거나, 개인정보 글이 바뀌어 다시 동의받아야 하거나, 시간이 지났거나, 링크의 주인이 아니거나, 그 기사님으로 로그인한 브라우저가 아니면 reopen */
async function offerByPass({ db, tx, passId, session, nowMs }) {
  const pass = await tx.get(db.collection(DRIVER_OFFER_PASSES).doc(passId));
  if (!pass.exists || pass.data().partner) return null; // 사장님 배차의 열쇠는 partner-dispatch.js 가 본다
  const { offerId, memberId, expiresAtMs } = pass.data();
  if (!(expiresAtMs > nowMs) || !(await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG))) return { state: 'reopen' };
  const [member, offer] = [await tx.get(db.collection(DISPATCH_MEMBERS).doc(memberId)), await tx.get(db.collection(DRIVER_OFFERS).doc(offerId))];
  if (!member.exists || !agreedTo(member.data(), 'driver') || !sessionLeftMs(member.data(), session, nowMs) || !offer.exists || offer.data().memberId !== memberId) return { state: 'reopen' };
  return { offerId, offer };
}

/**
 * 배차 바로가기에 보일 이 기사님의 배차: 답을 기다리는 것과 수락한 앞으로의 운행. 읽기만 한다. 손님 정보와 열쇠는 없다.
 * @returns {Promise<{ id: string, state: 'open' | 'accepted', msLeft: number, summary: object }[]>}
 */
export async function memberOffers({ db, memberId, nowMs = Date.now() }) {
  const sent = await db.collection(DRIVER_OFFERS).where('memberId', '==', memberId).get();
  const live = sent.docs.filter((doc) => doc.data().status === 'accepted' || (doc.data().status === 'sent' && doc.data().expiresAtMs > nowMs));
  const list = await Promise.all(live.map(async (doc) => {
    const offer = doc.data();
    const snap = await db.collection('bookings').doc(offer.orderID).get();
    const booking = snap.exists ? snap.data() : null;
    const now = describe({ offer, offerId: doc.id, booking, deviceHash: '', nowMs, known: true }).state;
    const state = now === 'other_device' ? 'accepted' : now; // 카톡 링크로 수락한 배차도 목록에는 보인다. 눌러도 손님 정보는 나오지 않는다
    if (!(state === 'open' || state === 'accepted') || bookingGate(booking, nowMs) !== 'open') return null;
    return { id: doc.id, state, msLeft: state === 'open' ? offer.expiresAtMs - nowMs : 0, summary: offerSummary(booking) };
  }));
  const when = (one) => `${one.summary.date} ${one.summary.time}`;
  return list.filter(Boolean).sort((a, b) => (a.state === b.state ? (a.state === 'open' ? a.msLeft - b.msLeft : when(a).localeCompare(when(b))) : a.state === 'open' ? -1 : 1));
}

/**
 * 5분마다: 바로가기로 받은 기사님께 운행 전날 저녁과 2시간 전에 알린다. 배차가 넘어갔거나 취소됐으면 더 보지 않는다.
 * @param {{ db: any, FieldValue: any, remind: (due: 'eve' | 'soon', offer: object, offerId: string, summary: object) => Promise<unknown>, nowMs?: number }} args
 */
export async function sweepRideReminders({ db, FieldValue, remind, nowMs = Date.now() }) {
  const due = await db.collection(DRIVER_OFFERS).where('remindAtMs', '<=', nowMs).limit(100).get();
  let sent = 0;
  for (const doc of due.docs) {
    // 보내기 바로 전에 지금의 배차를 다시 읽고, 보내기 전에 적는다 — 점검이 겹치거나 보내다 끊겨도 같은 알림이 되풀이되지 않게
    const go = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (!fresh.exists || !(fresh.data().remindAtMs <= nowMs)) return null;
      const offer = fresh.data();
      const snap = await tx.get(db.collection('bookings').doc(offer.orderID));
      const booking = snap.exists ? snap.data() : null;
      // 바로가기로 수락한 분께만. 카톡 링크로 수락한 분이 명단의 그 기사님인지는 서버가 모른다
      if (describe({ offer, offerId: doc.id, booking, deviceHash: '', nowMs, known: true }).state !== 'accepted') { tx.update(doc.ref, { remindAtMs: FieldValue.delete() }); return null; }
      const summary = offerSummary(booking);
      const next = rideReminder({ summary, acceptedAtMs: offer.respondedAtMs, sent: offer.reminded, nowMs });
      tx.update(doc.ref, { remindAtMs: next.nextAtMs === null ? FieldValue.delete() : next.nextAtMs, ...(next.due ? { reminded: [...(offer.reminded || []), next.key].slice(-6) } : {}) });
      return next.due ? { due: next.due, offer, summary } : null;
    });
    if (!go) continue;
    sent++;
    await Promise.resolve(remind(go.due, go.offer, doc.id, go.summary)).catch((err) => console.error('[driver-offer] 미리 알림 실패:', err.message));
  }
  return { sent };
}

/**
 * 기사님 화면의 요청 하나(view | guest | accept | reject | step). step = 상황 단추(바로가기로 연 화면만). guest = 수락한 기사님이 손님 정보를 불러온다. 읽기만 한다.
 * told = 화면이 "번호를 저장하고 손님께 안내한다" 는 말(result.keepsPhone)을 보여 준 뒤 눌렀다. 이것과 스위치가 모두 참일 때만 번호를 저장한다.
 * @returns {Promise<{ result: object, changed: '' | 'accepted' | 'rejected' | 'locked' | 'step', nobody?: boolean, offer?: object }>}
 *   changed = 이번 요청으로 바뀐 것(운영자 알림용), nobody = 답할 수 있는 기사님이 이제 한 분도 없다
 */
export async function handleDriverOffer({ db, FieldValue, action, token, device, seen, phone, told, step, session = '', nowMs = Date.now() }) {
  if (!isOfferSecret(token)) return { result: { state: 'invalid' }, changed: '' };
  const tokenId = sha256(token);
  const offers = db.collection(DRIVER_OFFERS);
  const deviceHash = isOfferSecret(device) ? sha256(device) : '';
  const keepsPhone = action !== 'guest' && action !== 'step' && await getFailClosedRuntimeFlag(db, PHONE_FLAG);

  const answered = await db.runTransaction(async (tx) => {
    let offerId = tokenId;
    let offerSnap = await tx.get(offers.doc(tokenId));
    const known = !offerSnap.exists; // 링크의 열쇠가 아니면 배차 바로가기의 임시 열쇠인지 본다
    if (known) {
      const via = await offerByPass({ db, tx, passId: tokenId, session, nowMs });
      if (!via || via.state) return { result: via || { state: 'invalid' }, changed: '' };
      ({ offerId, offer: offerSnap } = via);
    }
    const offerRef = offers.doc(offerId);
    const offer = offerSnap.data();
    const bookingRef = db.collection('bookings').doc(offer.orderID);
    const bookingSnap = await tx.get(bookingRef);
    const booking = bookingSnap.exists ? bookingSnap.data() : null;
    const now = describe({ offer, offerId, booking, deviceHash, nowMs, full: action === 'guest' || action === 'step', known });
    if (action === 'step' && now.state === 'accepted') {
      // 단추의 답에는 손님 정보를 싣지 않는다. 손님 정보는 guest 로 물은 답에만 있다
      const open = known && now.day.open;
      const steps = open ? takeStep(stepsOf(offer, booking), step, nowMs) : null;
      const said = { state: 'accepted', driverName: now.driverName, ...(known ? { day: { open, steps: steps || now.day.steps } } : {}) };
      if (!steps) return { result: said, changed: '', known };
      tx.update(offerRef, { steps, stepsDate: booking.tourDate });
      return { result: said, changed: 'step', offer, known };
    }
    if (now.state !== 'open' || (action !== 'accept' && action !== 'reject')) return { result: now, changed: '', known };

    const mobile = mobileOf(phone);
    if (!known && !mobile) return { result: { ...now, notice: 'phone' }, changed: '' };
    const others = (await tx.get(offers.where('orderID', '==', offer.orderID))).docs.filter((doc) => doc.id !== offerId && doc.data().status === 'sent');
    const nobody = !others.some((doc) => doc.data().expiresAtMs > nowMs);
    const close = (status) => ({ status, respondedAtMs: nowMs, openUntilMs: FieldValue.delete() });

    if (!known && phoneHashOf(token, mobile) !== offer.phoneHash) {
      const wrongPhones = (offer.wrongPhones || 0) + 1;
      if (wrongPhones < MAX_WRONG_PHONES) {
        tx.update(offerRef, { wrongPhones });
        return { result: { ...now, notice: 'wrong_phone' }, changed: '' };
      }
      tx.update(offerRef, { wrongPhones, ...close('locked') });
      return { result: { state: 'locked' }, changed: 'locked', nobody, offer };
    }
    if (action === 'reject') {
      tx.update(offerRef, close('rejected'));
      return { result: { state: 'rejected' }, changed: 'rejected', nobody, offer, known };
    }
    if (!deviceHash) return { result: { ...now, notice: 'device' }, changed: '', known };
    if (seen !== now.seen) return { result: { ...now, notice: 'changed' }, changed: '', known };

    const saves = !known && keepsPhone && told === true;
    const registered = saves && offer.driverChatId ? await tx.get(db.collection('drivers').doc(String(offer.driverChatId))) : null;
    const answer = { deviceHash, acceptedKey: acceptedKeyOf(booking, offerId), ...(known ? { viaApp: true, remindAtMs: nowMs } : {}) };
    const keep = saves ? { driverPhone: mobile, registeredKey: registeredKey(offerId, registered && registered.data()), phoneCheckAtMs: nowMs + PHONE_CHECK_MS } : {};
    tx.update(offerRef, { ...close('accepted'), ...answer, ...keep });
    // 나머지 링크를 닫는다 — 나중에 배정이 풀려도 옛 링크로 다시 수락되지 않는다
    for (const doc of others) tx.update(doc.ref, { status: 'taken', openUntilMs: FieldValue.delete() });
    const assigned = {
      driver: offer.driverName,
      driverName: offer.driverName, // 관리자 달력이 이 칸을 먼저 읽는다 — 앞 기사 이름이 남지 않게 함께 쓴다
      driverVehicle: offer.driverVehicle || '',
      vehicleType: offer.driverVehicle || booking.vehicleType || null,
      dispatchStatus: 'accepted',
      dispatchOfferId: offerId,
    };
    tx.update(bookingRef, {
      ...assigned,
      // 텔레그램이 없는 기사님이면 앞 기사의 번호를 지운다 — 남으면 엉뚱한 분께 글이 간다
      driverChatId: offer.driverChatId || FieldValue.delete(),
      dispatchedDriverId: offer.driverChatId || FieldValue.delete(),
      acceptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection(DRIVER_PAY_RECORDS).doc(offerId), {
      orderID: offer.orderID, driverName: offer.driverName, tourDate: payDay(booking), payKrw: offer.payKrw, acceptedAtMs: nowMs,
    });
    return { result: describe({ offer: { ...offer, ...answer, status: 'accepted' }, offerId, booking: { ...booking, ...assigned }, deviceHash, nowMs, known }), changed: 'accepted', offer, known };
  });
  const { known: viaApp, ...answer } = answered;
  if (viaApp) return { ...answer, result: { ...answer.result, known: true } };
  return keepsPhone && answer.result.state === 'open' ? { ...answer, result: { ...answer.result, keepsPhone } } : answer;
}

/**
 * 5분마다: 운행이 끝났거나, 취소됐거나, 이제 이 기사님 배차가 아닌 링크 기록에서 기사님 번호를 지운다. 스위치를 꺼도 돈다.
 * @param {{ db: any, FieldValue: any, nowMs?: number }} args
 */
export async function sweepDriverPhones({ db, FieldValue, nowMs = Date.now() }) {
  const due = await db.collection(DRIVER_OFFERS).where('phoneCheckAtMs', '<=', nowMs).limit(100).get();
  let forgotten = 0;
  let failed = 0;
  for (const doc of due.docs) {
    // 지금 예약의 날짜로 다시 센다. 손님이 날짜를 미뤘으면 그만큼 더 둔다. 한 건의 오류가 다른 번호를 지우는 일을 막지 않는다
    const gone = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (!fresh.exists) return false;
      const snap = await tx.get(db.collection('bookings').doc(fresh.data().orderID));
      const until = phoneDueMs(snap.exists ? snap.data() : null, fresh.data(), doc.id, nowMs);
      tx.update(doc.ref, until > nowMs ? { phoneCheckAtMs: Math.min(until, nowMs + PHONE_CHECK_MS) } : forgetPhone(FieldValue));
      return until <= nowMs;
    }).catch((err) => { failed++; console.error('[driver-offer] 번호 지우기 실패:', doc.id, err.message); return false; });
    if (gone) forgotten++;
  }
  return { forgotten, failed };
}

/** 금액 기록을 이제 지워도 되는 마지막 해(한국 시간). 2027년 운행은 2028-03-31 신고, 2033-03-31 까지 두고 4월 1일부터 지운다. */
export function payYearDone(nowMs) {
  const now = new Date(nowMs + 9 * 3_600_000);
  return now.getUTCFullYear() - (now.getUTCMonth() >= 3 ? 6 : 7);
}

/** 수락한 뒤 예약 날짜가 바뀌었으면 금액 기록의 운행일도 맞춘다. 해가 바뀌면 지울 때도 바뀐다. 다른 기사님께 넘어간 배차의 기록은 그대로 둔다. */
async function keepPayDay(db, offerId, booking) {
  if (!booking || booking.dispatchOfferId !== offerId || !isCalendarDate(booking.tourDate)) return;
  const ref = db.collection(DRIVER_PAY_RECORDS).doc(offerId);
  const snap = await ref.get();
  if (snap.exists && snap.data().tourDate !== payDay(booking)) await ref.update({ tourDate: payDay(booking) });
}

/**
 * 5분마다: 답이 없는 링크를 닫고, 한 예약의 링크가 모두 닫혔는데 수락한 분이 없으면 운영자에게 한 번 알린다. 보관 기한이 지난 기록은 지운다.
 * @param {{ db: any, FieldValue: any, onNobody: (orderID: string) => Promise<unknown>, nowMs?: number }} args
 */
export async function sweepDriverOffers({ db, FieldValue, onNobody, nowMs = Date.now() }) {
  const offers = db.collection(DRIVER_OFFERS);
  const due = await offers.where('openUntilMs', '<=', nowMs).limit(100).get();
  const touched = new Set();
  let expired = 0;
  for (const doc of due.docs) {
    const closed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (!fresh.exists || fresh.data().status !== 'sent') return false; // 그 사이 답했다
      tx.update(doc.ref, { status: 'expired', openUntilMs: FieldValue.delete() });
      return true;
    });
    if (closed) { expired++; touched.add(doc.data().orderID); }
  }

  let unanswered = 0;
  for (const orderID of touched) {
    const all = await offers.where('orderID', '==', orderID).get();
    if (all.docs.some((d) => d.data().status === 'sent')) continue; // 아직 답할 분이 남았다
    const booking = await db.collection('bookings').doc(orderID).get();
    if (!booking.exists || booking.data().dispatchStatus === 'accepted' || bookingGate(booking.data(), nowMs) !== 'open') continue;
    unanswered++;
    await Promise.resolve(onNobody(orderID)).catch((err) => console.error('[driver-offer] 미배차 알림 실패:', err.message));
  }

  // 예약 날짜는 앞뒤로 바뀐다 — 적어 둔 날을 믿지 않고 지금 예약으로 다시 센다
  const check = await offers.where('checkAtMs', '<=', nowMs).limit(100).get();
  let deleted = 0;
  for (const doc of check.docs) {
    const booking = await db.collection('bookings').doc(doc.data().orderID).get();
    const data = booking.exists ? booking.data() : null;
    await keepPayDay(db, doc.id, data);
    if (recordDueMs(data) > nowMs) await doc.ref.update({ checkAtMs: nextCheckMs(data, nowMs) });
    else { await doc.ref.delete(); deleted++; }
  }
  // 지난 임시 열쇠. 열리지는 않지만 남겨 둘 까닭이 없다
  const passes = await db.collection(DRIVER_OFFER_PASSES).where('expiresAtMs', '<=', nowMs).limit(100).get();
  for (const doc of passes.docs) await doc.ref.delete();
  // 수락한 금액 기록. 세금 증빙이라 운행한 해의 신고 기한(이듬해 3월 31일)부터 5년을 두고 지운다(국세기본법 제85조의3)
  const lastYear = payYearDone(nowMs);
  // 운행일로 찾는다 — 수락한 때로 찾으면 아직 둘 기록이 앞자리를 채워 뒤의 지난 기록을 못 지운다. 운행일이 없는 기록은 수락한 때로 센다
  const paid = await db.collection(DRIVER_PAY_RECORDS).where('tourDate', '<=', `${lastYear}-12-31`).limit(100).get();
  let payDeleted = 0;
  for (const doc of paid.docs) if (doc.data().tourDate || doc.data().acceptedAtMs <= Date.parse(`${lastYear}-12-31T23:59:59.999+09:00`)) { await doc.ref.delete(); payDeleted++; }
  return { expired, unanswered, deleted, payDeleted };
}
