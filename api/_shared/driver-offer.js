/**
 * 기사님 배차 링크 (2026-12-23) — 텔레그램 없이 링크 하나로 수락한다.
 *
 * 흐름: 운영자가 기사님마다 링크를 하나씩 만든다 → 카톡 등으로 보낸다 → 기사님이 화면에서 [수락하기]를 누른다.
 *
 * 규칙
 *   - 링크를 여는 것(view)은 아무것도 바꾸지 않는다. 바꾸는 것은 accept·reject 뿐이다.
 *   - 수락 전: 날짜·시간·인원·지역 이름만(운영자 2026-12-23 "지역명은 있어야 돼"). 손님 이름·연락처·호텔·메모는 응답에 넣지 않는다.
 *   - 수락 뒤: 수락한 폰에서만 전부 보인다(폰이 만든 열쇠의 해시를 수락할 때 묶는다).
 *   - 한 예약에 한 분: bookings.dispatchStatus 를 트랜잭션에서 읽고 쓴다. 텔레그램 수락(telegram-webhook-driver.js)과 같은 칸이라
 *     두 길을 같이 써도 한 분만 확정된다.
 *   - 기사님이 받는 금액은 수락 전부터 보인다. 링크를 만든 뒤에는 바뀌지 않고, 고치려면 새 링크를 보낸다(그 기사님의 앞 링크는 닫힌다).
 *     예약 문서에는 적지 않는다 — 손님이 자기 예약 문서를 읽을 수 있다(firestore.rules). 손님이 낸 금액은 어떤 응답에도 없다.
 *   - driver_offers 에는 손님 정보를 저장하지 않는다. 화면은 늘 예약 문서를 새로 읽는다.
 *
 * db·FieldValue·지금 시각을 밖에서 받는다 — 시험이 진짜 Firestore 없이 돈다.
 */
import { createHash, randomBytes } from 'node:crypto';
import { cleanContactName, bookingGuestName } from './booking-contact.js';
import { bookingPickupTime } from './pickup-time.js';
import { airportDetails, isMeetingPointBooking, isNoRideBooking, MEETING_POINT, MEETING_POINT_TIME } from './booking-details.js';
import { concertVanDriverLines } from './concert-van.js';
import { customerDropoffLabel } from './place-labels.js';
import { dispatchArea } from './dispatch-area.js';
import { DRIVER_PAY_RECORDS, hideMoney, payText, validPayKrw } from './driver-pay.js';
import { isCalendarDate, tourDateEndKstMs } from './calendar-date.js';

export const DRIVER_OFFERS = 'driver_offers';
export const OFFER_MINUTES = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 운행이 끝난 뒤 이만큼 지나면 화면에서 손님 정보가 사라지고 링크 기록도 지운다(처리방침의 1개월보다 짧다). */
const KEEP_AFTER_TOUR_MS = 7 * DAY_MS;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const str = (value) => (typeof value === 'string' ? value.trim() : '');
const lower = (value) => str(value).toLowerCase();
export const isOfferSecret = (value) => typeof value === 'string' && TOKEN_RE.test(value);

/** 'open' = 기사님께 보내도 되는 예약. 모르는 상태는 보내지 않는다. ponytail: #1629 의 bookingState().canDispatch 가 들어오면 그걸 쓴다. */
function bookingGate(booking, nowMs) {
  if (!booking) return 'cancelled';
  const status = lower(booking.status);
  const shown = lower(booking.adminStatus);
  const byOperator = lower(booking.createdBy) === 'admin' || lower(booking.paymentMethod) === 'admin-quick-book';
  if (shown === 'cancelled' || shown === 'canceled') return 'cancelled';
  if (status !== 'confirmed' && !(byOperator && (!status || status === 'pending') && shown === 'confirmed')) return 'cancelled';
  if (isNoRideBooking(booking)) return 'cancelled';
  const end = lastDayEndMs(booking);
  return end === null || end < nowMs ? 'ended' : 'open';
}

/** 여러 날 예약은 메모의 정해진 조각 'Last day: YYYY-MM-DD' 가 마지막 날이다(charterGuestMemo). */
function lastDayEndMs(booking) {
  const first = tourDateEndKstMs(booking.tourDate);
  const day = str(booking.memo).split(' | ').map((p) => /^Last day: (\d{4}-\d{2}-\d{2})$/.exec(p.trim())).find(Boolean);
  const last = day && isCalendarDate(day[1]) ? tourDateEndKstMs(day[1]) : null;
  return first !== null && last !== null && last > first ? last : first;
}

/** 수락 전에 보이는 전부. 새 칸을 넣으려면 운영자에게 먼저 묻는다. */
export function offerSummary(booking) {
  const meeting = isMeetingPointBooking(booking);
  const pax = Number(booking.paxCount);
  return {
    date: isCalendarDate(booking.tourDate) ? booking.tourDate : '',
    time: meeting ? MEETING_POINT_TIME : bookingPickupTime(booking) || '',
    pax: Number.isInteger(pax) && pax > 0 ? pax : 0,
    from: dispatchArea(meeting ? MEETING_POINT.ko.place : booking.pickupLocation),
    to: dispatchArea(booking.dropoffLocation),
  };
}

/** 기사님이 본 내용이 그대로인지 확인하는 값 — 화면을 열어 둔 사이 날짜가 바뀌면 옛 내용으로 수락되지 않게. */
const summaryKey = (booking) => sha256(JSON.stringify(offerSummary(booking))).slice(0, 16);

// 위 칸에 이미 나온 조각과 기사님께 필요 없는 동의 기록은 메모에서 뺀다.
const MEMO_SKIP = /^(Name|Phone|Messenger|Terms agreed|Marketing|Child under 14|Guardian consent)\b/;

/** 수락한 기사님 한 분에게만 보이는 예약 정보. */
export function offerDetails(booking) {
  const memo = str(booking.memo).split(' | ').map((part) => part.trim()).filter(Boolean);
  const fromMemo = (name) => {
    const part = memo.find((p) => p.startsWith(`${name}: `));
    return part ? part.slice(name.length + 2).trim() : '';
  };
  const meeting = isMeetingPointBooking(booking);
  const van = concertVanDriverLines(booking);
  const place = (value) => (str(value) ? customerDropoffLabel(str(value), 'ko') : '');
  const air = airportDetails(booking.airport) || {};
  const bags = Object.values(air.luggage || {}).reduce((sum, n) => sum + n, 0);
  return {
    guest: bookingGuestName(booking) || fromMemo('Name'),
    phone: str(booking.customerPhone) || fromMemo('Phone'),
    messenger: fromMemo('Messenger'),
    pickup: meeting ? MEETING_POINT.ko.place : van.length ? '' : place(booking.pickupLocation),
    dropoff: van.length ? '' : place(booking.dropoffLocation),
    flight: [air.terminal ? `터미널 ${air.terminal}` : '', air.flightNumber ? `편명 ${air.flightNumber}` : '', bags ? `짐 ${bags}개` : ''].filter(Boolean).join(' · '),
    // 집합 장소 상품은 손님 호텔로 가지 않게 메모의 호텔 조각도 뺀다.
    notes: [...van, ...memo.filter((p) => !MEMO_SKIP.test(p) && p !== 'Notes:' && !p.startsWith('✈') && !(meeting && p.startsWith('Pickup: ')))].map(hideMoney),
  };
}

/**
 * 기사님마다 링크 하나. 예약 문서는 바꾸지 않고 아무에게도 보내지 않는다.
 * @param {{ db: any, FieldValue: any, orderID: string, drivers: { name: string, vehicle?: string, chatId?: string }[], payKrw: number, minutes?: number, origin: string, nowMs?: number }} args
 */
export async function createDriverOffers({ db, FieldValue, orderID, drivers, payKrw, minutes = OFFER_MINUTES, origin, nowMs = Date.now() }) {
  const people = (Array.isArray(drivers) ? drivers : []).map((d) => ({
    name: cleanContactName(d && d.name),
    vehicle: str(d && d.vehicle).slice(0, 60),
    chatId: /^\d{1,20}$/.test(String((d && d.chatId) || '')) ? String(d.chatId) : '',
  }));
  if (!str(orderID) || String(orderID).includes('/')) return { ok: false, code: 'MISSING_ORDER_ID' };
  if (!people.length || people.length > 20 || people.some((d) => !d.name)) return { ok: false, code: 'INVALID_DRIVERS' };
  if (new Set(people.map((d) => d.name)).size !== people.length) return { ok: false, code: 'DUPLICATE_DRIVERS' };
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 24 * 60) return { ok: false, code: 'INVALID_MINUTES' };
  if (!validPayKrw(payKrw)) return { ok: false, code: 'PAY_REQUIRED' };

  const bookingRef = db.collection('bookings').doc(String(orderID));
  const sentBefore = db.collection(DRIVER_OFFERS).where('orderID', '==', String(orderID));
  return db.runTransaction(async (tx) => {
    const [snap, before] = [await tx.get(bookingRef), await tx.get(sentBefore)];
    if (!snap.exists) return { ok: false, code: 'NOT_FOUND' };
    const booking = snap.data();
    if (bookingGate(booking, nowMs) !== 'open') return { ok: false, code: 'NOT_DISPATCHABLE' };
    if (booking.dispatchStatus === 'accepted') return { ok: false, code: 'ALREADY_ACCEPTED' };
    const expiresAtMs = nowMs + minutes * 60_000;
    const { date, time, from, to } = offerSummary(booking);
    const route = from && to ? `${from} → ${to}` : from || to;
    // 금액을 고쳐 다시 보내면 옛 금액 링크로는 수락되지 않는다
    for (const doc of before.docs) {
      const old = doc.data();
      if (old.status === 'sent' && people.some((d) => d.name === old.driverName)) tx.update(doc.ref, { status: 'replaced', openUntilMs: FieldValue.delete() });
    }
    const offers = people.map((driver) => {
      const token = randomBytes(32).toString('base64url');
      tx.set(db.collection(DRIVER_OFFERS).doc(sha256(token)), {
        orderID: String(orderID),
        driverName: driver.name,
        driverVehicle: driver.vehicle,
        driverChatId: driver.chatId ? Number(driver.chatId) : null,
        payKrw,
        status: 'sent',
        sentAtMs: nowMs,
        expiresAtMs,
        openUntilMs: expiresAtMs, // 답하거나 만료되면 지운다 → 점검이 색인 하나로 남은 링크만 찾는다
        deleteAtMs: lastDayEndMs(booking) + KEEP_AFTER_TOUR_MS,
      });
      const url = `${origin}/driver/offer#t=${token}`;
      return { driverName: driver.name, url, message: `[코코트립] 새 배차예요. ${[date, time].filter(Boolean).join(' ')}${route ? `\n${route}` : ''}\n받는 금액 ${payText(payKrw)}\n링크를 열어 수락해 주세요.\n${url}` };
    });
    return { ok: true, expiresAtMs, offers };
  });
}

/** 지금 이 링크로 보여 줄 화면. 읽기만 한다. */
function describe({ offer, offerId, booking, deviceHash, nowMs }) {
  const gate = bookingGate(booking, nowMs);
  const { payKrw } = offer;
  if (offer.status === 'accepted') {
    if (!booking || gate === 'cancelled') return { state: 'cancelled' };
    if (nowMs >= (lastDayEndMs(booking) || 0) + KEEP_AFTER_TOUR_MS) return { state: 'ended' };
    const mine = booking.dispatchStatus === 'accepted' && booking.dispatchOfferId === offerId && booking.driver === offer.driverName;
    if (!mine) return { state: 'reassigned' };
    if (!deviceHash || deviceHash !== offer.deviceHash) return { state: 'other_device' };
    return { state: 'accepted', payKrw, summary: offerSummary(booking), details: offerDetails(booking), changedAfter: offer.acceptedKey !== summaryKey(booking) };
  }
  if (offer.status === 'rejected') return { state: 'rejected' };
  if (gate !== 'open') return { state: gate };
  if (booking.dispatchStatus === 'accepted') return { state: 'taken' };
  if (offer.status === 'replaced') return { state: 'replaced' };
  if (offer.status !== 'sent' || nowMs >= offer.expiresAtMs) return { state: 'expired' };
  return { state: 'open', payKrw, summary: offerSummary(booking), seen: summaryKey(booking), msLeft: offer.expiresAtMs - nowMs };
}

/**
 * 기사님 화면의 요청 하나(view | accept | reject).
 * @returns {Promise<{ result: object, changed: '' | 'accepted' | 'rejected', offer?: object }>} changed = 이번 요청으로 바뀐 것(운영자 알림용)
 */
export async function handleDriverOffer({ db, FieldValue, action, token, device, seen, nowMs = Date.now() }) {
  if (!isOfferSecret(token)) return { result: { state: 'invalid' }, changed: '' };
  const offerId = sha256(token);
  const offerRef = db.collection(DRIVER_OFFERS).doc(offerId);
  const deviceHash = isOfferSecret(device) ? sha256(device) : '';

  return db.runTransaction(async (tx) => {
    const offerSnap = await tx.get(offerRef);
    if (!offerSnap.exists) return { result: { state: 'invalid' }, changed: '' };
    const offer = offerSnap.data();
    const bookingRef = db.collection('bookings').doc(offer.orderID);
    const bookingSnap = await tx.get(bookingRef);
    const booking = bookingSnap.exists ? bookingSnap.data() : null;
    const now = describe({ offer, offerId, booking, deviceHash, nowMs });
    if (now.state !== 'open' || (action !== 'accept' && action !== 'reject')) return { result: now, changed: '' };

    if (action === 'reject') {
      tx.update(offerRef, { status: 'rejected', respondedAtMs: nowMs, openUntilMs: FieldValue.delete() });
      return { result: { state: 'rejected' }, changed: 'rejected', offer };
    }
    if (!deviceHash) return { result: { ...now, notice: 'device' }, changed: '' };
    if (seen !== now.seen) return { result: { ...now, notice: 'changed' }, changed: '' };

    const answer = { status: 'accepted', deviceHash, acceptedKey: now.seen };
    tx.update(offerRef, { ...answer, respondedAtMs: nowMs, openUntilMs: FieldValue.delete() });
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
      orderID: offer.orderID, driverName: offer.driverName, tourDate: str(booking.tourDate), payKrw: offer.payKrw, acceptedAtMs: nowMs,
    });
    return { result: describe({ offer: { ...offer, ...answer }, offerId, booking: { ...booking, ...assigned }, deviceHash, nowMs }), changed: 'accepted', offer };
  });
}

/**
 * 5분마다: 답이 없는 링크를 닫고, 한 예약의 링크가 모두 닫혔는데 수락한 분이 없으면 운영자에게 한 번 알린다. 오래된 기록은 지운다.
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
    await onNobody(orderID);
  }

  const old = await offers.where('deleteAtMs', '<=', nowMs).limit(100).get();
  let deleted = 0;
  for (const doc of old.docs) {
    // 날짜가 뒤로 밀린 예약이면 기사님 링크를 남긴다
    const booking = await db.collection('bookings').doc(doc.data().orderID).get();
    const keepUntil = booking.exists ? (lastDayEndMs(booking.data()) || 0) + KEEP_AFTER_TOUR_MS : 0;
    if (keepUntil > nowMs) await doc.ref.update({ deleteAtMs: keepUntil });
    else { await doc.ref.delete(); deleted++; }
  }
  return { expired, unanswered, deleted };
}
