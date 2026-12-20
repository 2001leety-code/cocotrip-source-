/**
 * Concert private van — what the screen needs, from the same functions and table the order API uses
 * (api/_shared/concert-van.js, pricing_spec.json `concert_van`). No price, zone or rule is written here.
 * Concerts: src/data/kpopConcerts.ts (venueKey, dates, startTimes).
 */
import spec from './pricing_spec.json';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { concertVanKrw, concertVanPickupWindow } from '../../api/_shared/concert-van.js';
import { isPastCutoff } from '../../api/_shared/booking-cutoff.js';

export type ConcertVanOption = 'concert_van_return' | 'concert_van_roundtrip';

export const CONCERT_VAN_MAX_PASSENGERS: number = spec.concert_van.max_passengers;

/** Price per van before coupons: won, and the whole dollars PayPal charges (send `usd` as expectedUSD). Unknown venue = null: show no price, no button. */
export function concertVanPrice(venueKey: string, option: ConcertVanOption): { krw: number; usd: number } | null {
  const krw = concertVanKrw(spec, venueKey, option);
  return krw === null ? null : { krw, usd: charterUsdFromKrw(krw) };
}

/** First and last hotel pickup ("HH:MM", Korea time, both allowed) of a round trip on the show day. null = no round trip. */
export function concertVanPickupRange(venueKey: string, showTime: string): { earliest: string; latest: string } | null {
  return concertVanPickupWindow(spec, venueKey, showTime);
}

/** Online booking closed: less than 24 hours to `time` = the show start (return) or the chosen hotel pickup (round trip). */
export function isConcertVanClosed(showDate: string, time: string, now: Date = new Date()): boolean {
  return isPastCutoff(showDate, time, 'concert_van_return', undefined, now);
}
