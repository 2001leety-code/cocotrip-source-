/**
 * Concert private van (2026-12-20): one van per group between a Seoul hotel and a concert, priced per van.
 *
 * Every rule of the product is here: price, people, show lookup, 24-hour cutoff, hotel and phone checks, pickup window,
 * what the order snapshot holds, and the lines the driver and the guest read.
 * Pure on purpose (no fs, no env, no clock of its own): the screen imports the same functions (src/data/concertVan.ts), so the
 * price and the rules cannot drift apart. Amounts and venues = pricing_spec.json `concert_van`; shows = src/data/kpopConcerts.json.
 *
 * Rule for every doubt: refuse the order. There is no default venue, zone, start time or price.
 */
import { cleanPickupText } from './booking-contact.js';
import { getCutoffHours, isPastCutoff } from './booking-cutoff.js';
import { hhmm } from './pickup-time.js';

export const CONCERT_VAN_RETURN = 'concert_van_return';
export const CONCERT_VAN_ROUNDTRIP = 'concert_van_roundtrip';

/** Own keys only: 'constructor' or '__proto__' from a request is never a table row. */
const own = (table, key) => (table && typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);
const text = (v) => (typeof v === 'string' ? v : '');

/** The one real product code, or '' when this is another product. */
export function concertVanCode(productType) {
  const code = String(productType || '').trim().toLowerCase().replace(/-/g, '_');
  return code === CONCERT_VAN_RETURN || code === CONCERT_VAN_ROUNDTRIP ? code : '';
}
export const isConcertVanProduct = (productType) => concertVanCode(productType) !== '';

function zoneOf(spec, venueKey) {
  const table = spec && spec.concert_van;
  const venue = own(table && table.venues, venueKey);
  return venue ? own(table.zones, venue.zone) : null;
}

/** Price per van in KRW, or null (unknown venue, other product, broken table). People never change it. */
export function concertVanKrw(spec, venueKey, productType) {
  const code = concertVanCode(productType);
  const zone = zoneOf(spec, venueKey);
  if (!code || !zone) return null;
  const krw = code === CONCERT_VAN_RETURN ? zone.price_return : zone.price_roundtrip;
  return Number.isSafeInteger(krw) && krw > 0 ? krw : null;
}

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const toClock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** First and last hotel pickup of a round trip, on the show day. */
export function concertVanPickupWindow(spec, venueKey, showTime) {
  const zone = zoneOf(spec, venueKey);
  const start = hhmm(showTime);
  if (!zone || !start) return null;
  const latest = toMinutes(start) - zone.pickup_min_lead_minutes;
  const earliest = Math.max(0, toMinutes(start) - spec.concert_van.pickup_max_lead_minutes);
  return latest >= earliest ? { earliest: toClock(earliest), latest: toClock(latest) } : null;
}

/** The show as the server knows it, or null. `shuttleAvailable: false` in the concert file switches one concert off. */
function findShow(spec, concerts, concertId, showDate) {
  const concert = typeof concertId === 'string' ? concerts.find((c) => c && c.id === concertId) : null;
  if (!concert || concert.shuttleAvailable !== true || !Array.isArray(concert.dates) || !concert.dates.includes(showDate)) return null;
  const showTime = hhmm(own(concert.startTimes, showDate));
  const venue = own(spec.concert_van.venues, concert.venueKey);
  if (!showTime || !venue) return null;
  return {
    concertId: concert.id, artist: concert.artist, title: concert.tourName, showDate, showTime,
    venueKey: concert.venueKey, venue: venue.name_en, venueKo: venue.name_ko, zone: venue.zone,
  };
}

// The 25 districts of Seoul: "서울특별시 해운대구" or a street called "서울로" elsewhere is not a Seoul hotel.
const SEOUL_ADDRESS = /^(?:대한민국 )?서울(?:특별시|시)? (?:종로|중|용산|성동|광진|동대문|중랑|성북|강북|도봉|노원|은평|서대문|마포|양천|강서|구로|금천|영등포|동작|관악|서초|강남|송파|강동)구 .*\d/;

/** "name, address" — or '' when a part is missing, not in Seoul, or would have to be cut (a cut address sends the driver wrong). */
function hotelText(name, address) {
  const cleanName = cleanPickupText(name);
  const cleanAddress = cleanPickupText(address);
  if (!cleanName || !SEOUL_ADDRESS.test(cleanAddress)) return '';
  const hotel = `${cleanName}, ${cleanAddress}`;
  return text(name).length <= 200 && text(address).length <= 200 && cleanPickupText(hotel) === hotel ? hotel : '';
}

/** Complete Korean numbers as dialled at home: mobile 010 + 8 digits, Seoul 02 + 7 or 8, other areas 031 … 064 + 7 or 8, internet 070 + 8, personal 050x + 7 or 8. */
const KOREAN_PHONE = /^0(?:10\d{8}|2\d{7,8}|(?:3[1-3]|4[1-4]|5[1-5]|6[1-4])\d{7,8}|50\d{8,9}|70\d{8})$/;

/** A number we can call: "+country code …" or a Korean number starting with 0 (090… without a country code is a phone in Japan, not here). */
function phoneText(value) {
  const phone = text(value).normalize('NFKC').trim();
  if (!/^\+?[\d ()-]+$/.test(phone)) return '';
  const digits = phone.replace(/\D/g, '');
  if (phone[0] === '+' && !digits.startsWith('82')) return /^[1-9]\d{7,14}$/.test(digits) ? phone : ''; // no country code starts with 0
  return KOREAN_PHONE.test(phone[0] === '+' ? digits.replace(/^820?/, '0') : digits) ? phone : ''; // "+82 10 …" and "+82 (0)10 …" are 010 …
}

/** 7 guests need the 9-seat Staria (same rule as vehiclePassengerCap in vehicleInfo.ts). The price does not change. */
const vanFor = (passengers) => (passengers > 6 ? 'staria_9' : 'staria');

/**
 * Checks a create-order request. Reads from the request: productType, passengers, expectedUSD (presence only — the amount is
 * compared after coupons) and `concertVan` { concertId, showDate, showTime and venueKey as shown, hotelName, hotelAddress, pickupTime (round trip), phone }.
 * @returns {{ok: true, order: object} | {ok: false, status: number, code: string, error: string, cutoffHours?: number}}
 */
export function checkConcertVanOrder({ spec, concerts, body, now = new Date() }) {
  const refuse = (code, error, status = 400) => ({ ok: false, status, code, error });
  const productType = concertVanCode(body && body.productType);
  if (!productType) return refuse('INVALID_PRODUCT', 'Unknown productType');
  if (!spec || !spec.concert_van || !Array.isArray(concerts)) return refuse('CONCERT_DATA_UNAVAILABLE', 'Concert list is unavailable right now — please retry', 503);

  const input = body.concertVan && typeof body.concertVan === 'object' ? body.concertVan : {};
  const show = findShow(spec, concerts, input.concertId, input.showDate);
  const krw = show && concertVanKrw(spec, show.venueKey, productType);
  if (!show || !krw) return refuse('CONCERT_NOT_FOUND', 'This concert date is not available. Please choose a date from the list.');
  // The page may have been open since before the show moved: the guest must see the new time or venue before paying.
  if (input.showTime !== show.showTime || input.venueKey !== show.venueKey) return refuse('CONCERT_CHANGED', 'The start time or the venue of this concert has changed. Please reload the page.', 409);

  const { passengers } = body;
  if (!Number.isInteger(passengers) || passengers < 1 || !(passengers <= spec.concert_van.max_passengers)) {
    return refuse('INVALID_PASSENGERS', `One van takes 1 to ${spec.concert_van.max_passengers} people`);
  }
  if (typeof body.expectedUSD !== 'number' || !(body.expectedUSD > 0)) return refuse('MISSING_EXPECTED_AMOUNT', 'The displayed amount is missing. Please refresh and try again.');

  const hotel = hotelText(input.hotelName, input.hotelAddress);
  if (!hotel) return refuse('INVALID_HOTEL', 'A hotel name and a full street address in Seoul are required');
  const phone = phoneText(input.phone);
  if (!phone) return refuse('INVALID_PHONE', 'A phone number with country code is required');

  // Return trip: there is no pickup time — the van waits until the show ends — so a time in the request is dropped.
  const roundTrip = productType === CONCERT_VAN_ROUNDTRIP;
  const pickupTime = roundTrip ? text(input.pickupTime) : '';
  if (roundTrip) {
    const range = concertVanPickupWindow(spec, show.venueKey, show.showTime);
    if (!range || !/^\d{2}:\d{2}$/.test(pickupTime) || !hhmm(pickupTime) || pickupTime < range.earliest || pickupTime > range.latest) {
      return refuse('INVALID_PICKUP_TIME', range ? `Pickup must be between ${range.earliest} and ${range.latest} (Korea time) on the show day` : 'Pickup time is not available');
    }
  }

  // tourTime is what the refund rule counts 24 hours back from: hotel pickup, or the show start when there is no pickup.
  // Booking closes at that same moment, so nobody can buy a van that is already past its free cancellation.
  const tourTime = pickupTime || show.showTime;
  if (isPastCutoff(show.showDate, tourTime, productType, undefined, now)) {
    const cutoffHours = getCutoffHours(productType);
    return { ...refuse('BOOKING_CLOSED', `Booking closes ${cutoffHours} hours before ${roundTrip ? 'the hotel pickup' : 'the show starts'}.`), cutoffHours };
  }

  return {
    ok: true,
    order: {
      productType, krw, passengers, showDate: show.showDate, artist: show.artist,
      vehicle: vanFor(passengers),
      // Order snapshot fields. Hotel and phone stay top-level: the retention sweep clears these keys, and only top-level ones.
      snapshot: {
        tourTime,
        pickupTime,
        pickupLocation: roundTrip ? hotel : show.venue,
        dropoffLocation: roundTrip ? show.venue : hotel,
        customerPhone: phone,
        concertVan: { ...show, option: roundTrip ? 'roundtrip' : 'return' },
      },
    },
  };
}

/**
 * Why an ordered van may no longer be charged for the first time, or null. The guest saw and agreed to the copy; the show may have moved,
 * been switched off or reached its closing time since. Not asked again once a charge was started.
 */
export function concertVanChargeRefusal(fields, concerts, now = new Date()) {
  if (!fields || isPastCutoff(fields.tourDate, fields.tourTime, CONCERT_VAN_RETURN, undefined, now)) return 'BOOKING_CLOSED';
  if (!Array.isArray(concerts)) return 'CONCERT_DATA_UNAVAILABLE';
  const { concertId, showDate, showTime, venueKey } = fields.concertVan;
  const concert = concerts.find((c) => c && c.id === concertId);
  if (!concert || concert.shuttleAvailable !== true || !Array.isArray(concert.dates) || !concert.dates.includes(showDate)) return 'CONCERT_NOT_FOUND';
  return hhmm(own(concert.startTimes, showDate)) === showTime && concert.venueKey === venueKey ? null : 'CONCERT_CHANGED';
}

const validFacts = (v) => !!v && typeof v === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(v.showDate) && !!hhmm(v.showTime)
  && [v.artist, v.title, v.venue, v.venueKo].every((s) => text(s) !== '');

/**
 * Booking values for the capture step, from the order snapshot only.
 * @returns {object|null|false} null = another product, false = the snapshot is not usable → refuse before the money moves
 */
export function concertVanBookingFields(snapshot) {
  const code = concertVanCode(snapshot && snapshot.productType);
  if (!code) return null;
  const { concertVan, tourTime, pickupTime, pickupLocation, dropoffLocation, customerPhone, passengers, vehicle, dateStart } = snapshot;
  const timesOk = code === CONCERT_VAN_RETURN ? pickupTime === '' && !!concertVan && tourTime === concertVan.showTime : !!hhmm(pickupTime) && tourTime === pickupTime;
  if (!validFacts(concertVan) || dateStart !== concertVan.showDate || !timesOk || ![pickupLocation, dropoffLocation, customerPhone].every((s) => text(s) !== '')
    || !(Number.isInteger(passengers) && passengers > 0 && passengers <= 7) || vehicle !== vanFor(passengers)) return false;
  return { concertVan, tourDate: dateStart, tourTime, pickupTime, pickupLocation, dropoffLocation, customerPhone, paxCount: passengers, vehicleType: vehicle, ownerEmail: text(snapshot.ownerEmail) };
}

/** Facts for the lines below. null = another product; facts null = a van booking without usable concert data. */
function readBooking(booking) {
  const code = concertVanCode(booking && (booking.product || booking.productType));
  if (!code) return null;
  const roundTrip = code === CONCERT_VAN_ROUNDTRIP;
  return {
    roundTrip,
    facts: validFacts(booking.concertVan) ? booking.concertVan : null,
    hotel: text(roundTrip ? booking.pickupLocation : booking.dropoffLocation) || '-',
    pickup: roundTrip ? `${booking.tourDate} ${hhmm(booking.pickupTime) || '-'}` : '',
  };
}
export const isConcertVanReturn = (booking) => concertVanCode(booking && (booking.product || booking.productType)) === CONCERT_VAN_RETURN;

/**
 * Driver and operator lines (Korean, not escaped) that replace 픽업/드롭오프. [] for other products.
 * `place` rewrites the guest's hotel: the offer every driver sees passes dispatchAreaText, so only the area name shows (2026-12-23).
 */
export function concertVanDriverLines(booking, place = (value) => value) {
  const b = readBooking(booking);
  if (!b) return [];
  if (!b.facts) return ['⚠️ 공연 정보 없음 — 배차 전에 예약을 확인하세요', `픽업: ${place(text(booking.pickupLocation) || '-')}`, `드롭오프: ${place(text(booking.dropoffLocation) || '-')}`];
  const { artist, title, showDate, showTime, venueKo } = b.facts;
  return [
    ...(b.roundTrip ? [`호텔 픽업: ${b.pickup} (한국 시간)`] : []),
    `공연 시작: ${showDate} ${showTime} (한국 시간)`,
    `공연장: ${venueKo}`,
    `공연: ${artist} — ${title}`,
    ...(Number(booking.paxCount) > 6 ? ['차량: 9인승 필요 (7명)'] : []),
    `호텔: ${place(b.hotel)}`,
    `${b.roundTrip ? '돌아오는 길' : '귀가'}: 공연이 끝난 뒤 공연장에서 탑승 (끝나고 60분까지 대기)`,
  ];
}

const GUEST = {
  en: { concert: 'Concert', start: 'Show starts', venue: 'Venue', back: 'Ride back', time: (t) => `${t} (Korea time)`, board: 'Board at the venue after the show ends. The driver waits for up to 60 minutes after the end of the show.' },
  ja: { concert: '公演', start: '開演', venue: '会場', back: 'お帰り', time: (t) => `${t}（韓国時間）`, board: '終演後、会場でご乗車いただきます。ドライバーは終演から60分までお待ちします。' },
  zh: { concert: '演出', start: '开演时间', venue: '场馆', back: '返程', time: (t) => `${t}（韩国时间）`, board: '演出结束后在场馆上车，司机最多等候至散场后60分钟。' },
  ko: { concert: '공연', start: '공연 시작', venue: '공연장', back: '귀가', time: (t) => `${t} (한국 시간)`, board: '공연이 끝난 뒤 공연장에서 탑승합니다. 기사는 공연이 끝나고 60분까지 기다립니다.' },
};

/** Guest rows [label, value] for the confirmation mail and the voucher, next to their pickup / destination rows (not escaped). [] for other products. */
export function concertVanGuestRows(booking, lang) {
  const b = readBooking(booking);
  if (!b || !b.facts) return [];
  const L = own(GUEST, lang) || GUEST.en;
  return [
    [L.concert, `${b.facts.artist} — ${b.facts.title}`],
    [L.start, L.time(`${b.facts.showDate} ${b.facts.showTime}`)],
    [L.venue, lang === 'ko' ? b.facts.venueKo : b.facts.venue],
    [L.back, L.board],
  ];
}
