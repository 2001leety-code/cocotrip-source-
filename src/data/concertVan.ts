/**
 * Concert private van — what the screen needs, from the same functions and table the order API uses
 * (api/_shared/concert-van.js, pricing_spec.json `concert_van`). No price, zone or rule is written here.
 * Concerts: src/data/kpopConcerts.ts (venueKey, dates, startTimes).
 */
import spec from './pricing_spec.json';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { checkConcertVanOrder, concertVanGuestRows, concertVanKrw, concertVanPickupWindow } from '../../api/_shared/concert-van.js';
import { isPastCutoff } from '../../api/_shared/booking-cutoff.js';

export type ConcertVanOption = 'concert_van_return' | 'concert_van_roundtrip';

export const CONCERT_VAN_MAX_PASSENGERS: number = spec.concert_van.max_passengers;

/** Price zone of a venue, only to name the area on the screen (t.concertVan.areas). */
export function concertVanArea(venueKey: string): string {
  const venues: Record<string, { zone: string }> = spec.concert_van.venues;
  return Object.prototype.hasOwnProperty.call(venues, venueKey) ? venues[venueKey].zone : '';
}

/** Price per van before coupons: won, and the whole dollars PayPal charges (send `usd` as expectedUSD). Unknown venue = null: show no price, no button. */
export function concertVanPrice(venueKey: string, option: ConcertVanOption): { krw: number; usd: number } | null {
  const krw = concertVanKrw(spec, venueKey, option);
  return krw === null ? null : { krw, usd: charterUsdFromKrw(krw) };
}

/** First and last hotel pickup ("HH:MM", Korea time, both allowed) of a round trip on the show day. null = no round trip. */
export function concertVanPickupRange(venueKey: string, showTime: string): { earliest: string; latest: string } | null {
  return concertVanPickupWindow(spec, venueKey, showTime);
}

// The hotel and phone rules live in the order check. The screen asks that check itself, with a made-up show, so the two cannot disagree.
const SHOW = {
  id: 'ask', artist: 'ask', tourName: 'ask', venueKey: Object.keys(spec.concert_van.venues)[0],
  dates: ['2027-01-01'], startTimes: { '2027-01-01': '18:00' }, shuttleAvailable: true,
};
const refusal = (van: Record<string, string>): string | undefined => {
  const result = checkConcertVanOrder({
    spec, concerts: [SHOW], now: new Date(0),
    body: {
      productType: 'concert_van_return', passengers: 1, expectedUSD: 1,
      concertVan: { concertId: SHOW.id, showDate: SHOW.dates[0], showTime: '18:00', venueKey: SHOW.venueKey, hotelName: 'ask', hotelAddress: '서울특별시 중구 1', phone: '+00 000 000 0000', ...van },
    },
  }) as { ok: boolean; code?: string };
  return result.code;
};
export const isConcertVanHotel = (hotelName: string, hotelAddress: string): boolean => refusal({ hotelName, hotelAddress }) !== 'INVALID_HOTEL';
export const isConcertVanPhone = (phone: string): boolean => refusal({ phone }) !== 'INVALID_PHONE';

/** Where and until when a guest boards after the show: the sentence of the confirmation mail and the voucher (their last row). */
export function concertVanBoarding(language: string): string {
  const concertVan = { artist: 'ask', title: 'ask', showDate: SHOW.dates[0], showTime: '18:00', venue: 'ask', venueKo: 'ask' };
  const rows = concertVanGuestRows({ productType: 'concert_van_return', concertVan }, language);
  return rows[rows.length - 1][1];
}

/** The show of a booking as the server answered it: concert, start, venue — the rows of the confirmation mail. */
export type ConcertVanBooked = { artist: string; title: string; showDate: string; showTime: string; venue: string; venueKo: string; roundtrip: boolean };
export function concertVanBookedRows(booked: ConcertVanBooked, language: string): [string, string][] {
  return concertVanGuestRows({ productType: 'concert_van_return', concertVan: booked }, language).slice(0, 3) as [string, string][];
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Hotel pickups a guest can still choose: every half hour inside the range, without the ones already closed. [] = no round trip. */
export function concertVanPickupTimes(venueKey: string, showDate: string, showTime: string, now: Date = new Date()): string[] {
  const range = concertVanPickupRange(venueKey, showTime);
  if (!range) return [];
  const times: string[] = [];
  for (let m = Math.ceil(minutes(range.earliest) / 30) * 30; m <= minutes(range.latest); m += 30) {
    const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    if (!isConcertVanClosed(showDate, time, now)) times.push(time);
  }
  return times;
}

/** Online booking closed: less than 24 hours to `time` = the show start (return) or the chosen hotel pickup (round trip). */
export function isConcertVanClosed(showDate: string, time: string, now: Date = new Date()): boolean {
  return isPastCutoff(showDate, time, 'concert_van_return', undefined, now);
}
