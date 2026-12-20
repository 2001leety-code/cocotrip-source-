/** Fictional concerts for the concert-van tests: the real list changes every month, these never do. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const RETURN = 'concert_van_return';
export const ROUND = 'concert_van_roundtrip';
export const OPTIONS = [RETURN, ROUND] as const;
export type VanCode = typeof OPTIONS[number];

type Zone = { price_return: number; price_roundtrip: number; pickup_min_lead_minutes: number };
export type VanTable = {
  max_passengers: number; pickup_max_lead_minutes: number;
  zones: Record<string, Zone>; venues: Record<string, { zone: string; name_en: string; name_ko: string }>;
};
// Read as text so that this helper also loads on code that has no such table yet.
export const SPEC = JSON.parse(readFileSync(resolve(process.cwd(), 'api/_pricing_spec.json'), 'utf8')) as Record<string, unknown> & { concert_van: VanTable };

const concert = (id: string, artist: string, venueKey: string, startTimes: Record<string, string>) => ({
  id, artist, tourName: `${artist} Tour`, venueKey, venue: SPEC.concert_van?.venues[venueKey]?.name_en, dates: Object.keys(startTimes), startTimes, shuttleAvailable: true,
});
export const CONCERTS = [
  concert('fx-seoul', 'Fixture One', 'kspo-dome', { '2027-01-02': '18:00', '2027-01-03': '17:00' }),
  concert('fx-goyang', 'Fixture Two', 'kintex', { '2027-01-02': '17:00' }),
  concert('fx-incheon', 'Fixture Three', 'namdong-gymnasium', { '2027-01-02': '18:00' }),
  concert('fx-inspire', 'Fixture Four', 'inspire-arena', { '2027-01-02': '21:00' }),
  concert('fx-newyear', 'Fixture Five', 'kspo-dome', { '2026-12-31': '21:00', '2027-01-01': '09:00' }),
  concert('fx-unknown-venue', 'Fixture Six', 'constructor', { '2027-01-02': '18:00' }),
  { ...concert('fx-off', 'Fixture Seven', 'kspo-dome', { '2027-01-02': '18:00' }), shuttleAvailable: false },
  { ...concert('fx-no-time', 'Fixture Eight', 'kspo-dome', {}), dates: ['2027-01-02'] },
];
/** One bookable show per price zone. */
export const SHOW_BY_ZONE: Record<string, { concertId: string; showDate: string; pickupTime: string }> = {
  seoul: { concertId: 'fx-seoul', showDate: '2027-01-02', pickupTime: '16:00' },
  goyang: { concertId: 'fx-goyang', showDate: '2027-01-02', pickupTime: '14:00' },
  incheon_city: { concertId: 'fx-incheon', showDate: '2027-01-02', pickupTime: '15:00' },
  inspire: { concertId: 'fx-inspire', showDate: '2027-01-02', pickupTime: '18:30' },
};

export const tablePrice = (zone: string, code: VanCode, spec = SPEC) =>
  spec.concert_van.zones[zone][code === RETURN ? 'price_return' : 'price_roundtrip'];
export const usdOf = (krw: number) => Math.round(krw / 1350);

export const HOTEL_NAME = 'Fixture Hotel';
export const HOTEL_ADDRESS = '서울특별시 중구 가상로 1';
export const HOTEL = `${HOTEL_NAME}, ${HOTEL_ADDRESS}`;
export const PHONE = '+00 000 000 0000';

/** What the screen shows for a show: start time and venue of the list it was opened with. */
export function shown(concertId: unknown, showDate: unknown) {
  const show = CONCERTS.find((c) => c.id === concertId);
  return { showTime: show && (show.startTimes as Record<string, string>)[String(showDate)], venueKey: show && show.venueKey };
}

/** A valid create-order body for a zone and option; `van` changes the product fields, `over` the top level. */
export function orderBody(zone: string, code: VanCode, van: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const { pickupTime, ...show } = SHOW_BY_ZONE[zone];
  const picked = { ...show, ...van } as { concertId: unknown; showDate: unknown };
  return {
    productType: code, passengers: 2, language: 'en',
    expectedUSD: SPEC.concert_van ? usdOf(tablePrice(zone, code)) : 1,
    concertVan: {
      ...show, ...shown(picked.concertId, picked.showDate), hotelName: HOTEL_NAME, hotelAddress: HOTEL_ADDRESS, phone: PHONE,
      ...(code === ROUND ? { pickupTime } : {}), ...van,
    },
    ...over,
  };
}

/** The booking document fields a paid van order ends up with. */
export function vanBooking(code: VanCode) {
  const back = code === RETURN;
  return {
    productType: code, tourDate: '2027-01-02', paxCount: 2, vehicleType: 'staria', memo: '', customerPhone: PHONE, airport: null,
    tourTime: back ? '18:00' : '14:30', pickupTime: back ? '' : '14:30',
    pickupLocation: back ? 'Gocheok Sky Dome' : HOTEL, dropoffLocation: back ? HOTEL : 'Gocheok Sky Dome',
    concertVan: {
      concertId: 'fx', artist: 'Fixture One', title: 'Fixture One Tour', showDate: '2027-01-02', showTime: '18:00',
      venueKey: 'gocheok-sky-dome', venue: 'Gocheok Sky Dome', venueKo: '고척스카이돔', zone: 'seoul', option: back ? 'return' : 'roundtrip',
    },
  };
}
