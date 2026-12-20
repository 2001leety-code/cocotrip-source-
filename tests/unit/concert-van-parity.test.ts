/** Concert private van — what the screen shows and what the server does are the same rule (screen binding: src/data/concertVan.ts). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkConcertVanOrder } from '../../api/_shared/concert-van.js';
import { getCutoffHours as serverCutoffHours, isPastCutoff as serverPastCutoff } from '../../api/_shared/booking-cutoff.js';
import { getCutoffHours as screenCutoffHours } from '../../src/lib/bookingCutoff';
import { isCharterExtrasProduct } from '../../api/_shared/charter-extras.js';
import { charterUsdFromKrw } from '../../src/lib/charterUsd';
import { concertVanPickupRange, concertVanPrice, isConcertVanClosed } from '../../src/data/concertVan';
import { CONCERTS, OPTIONS, RETURN, ROUND, SHOW_BY_ZONE, SPEC, orderBody } from './helpers/concert-van-fixture';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const NOW = new Date('2026-12-20T00:00:00Z');
const server = (body: unknown, now = NOW) => checkConcertVanOrder({ spec: SPEC, concerts: CONCERTS, body, now });
const concertOf = (zone: string) => CONCERTS.find((c) => c.id === SHOW_BY_ZONE[zone].concertId)!;

describe('screen = server', () => {
  it('both price table copies are the same file', () => {
    expect(read('src/data/pricing_spec.json')).toBe(read('api/_pricing_spec.json'));
  });

  it.each(Object.keys(SHOW_BY_ZONE).flatMap((zone) => OPTIONS.map((code) => [zone, code] as const)))('%s / %s: won and dollars', (zone, code) => {
    const { order } = server(orderBody(zone, code));
    const screen = concertVanPrice(concertOf(zone).venueKey, code)!;
    expect(screen.krw).toBe(order!.krw);
    expect(screen.usd).toBe(charterUsdFromKrw(order!.krw));
    expect(Number.isInteger(screen.usd)).toBe(true);
  });

  it('an unknown venue has no price and no pickup range on the screen either', () => {
    expect(concertVanPrice('nowhere', RETURN)).toBeNull();
    expect(concertVanPickupRange('nowhere', '18:00')).toBeNull();
  });

  it.each(Object.keys(SHOW_BY_ZONE))('%s: the first and last pickup the screen offers are accepted, one minute outside is not', (zone) => {
    const { showDate } = SHOW_BY_ZONE[zone];
    const range = concertVanPickupRange(concertOf(zone).venueKey, concertOf(zone).startTimes[showDate])!;
    const shift = (hhmm: string, by: number) => new Date(Date.parse(`2027-01-02T${hhmm}:00Z`) + by * 60_000).toISOString().slice(11, 16);
    expect(server(orderBody(zone, ROUND, { pickupTime: range.earliest })).ok).toBe(true);
    expect(server(orderBody(zone, ROUND, { pickupTime: range.latest })).ok).toBe(true);
    expect(server(orderBody(zone, ROUND, { pickupTime: shift(range.earliest, -1) })).code).toBe('INVALID_PICKUP_TIME');
    expect(server(orderBody(zone, ROUND, { pickupTime: shift(range.latest, 1) })).code).toBe('INVALID_PICKUP_TIME');
  });

  it('closing time: same answer a minute before, at and a minute after the 24-hour line', () => {
    const line = Date.parse('2027-01-01T18:00:00+09:00');
    for (const offset of [-60_000, 0, 60_000]) {
      const now = new Date(line + offset);
      expect(isConcertVanClosed('2027-01-02', '18:00', now), String(offset)).toBe(server(orderBody('seoul', RETURN), now).code === 'BOOKING_CLOSED');
    }
    expect(isConcertVanClosed('2027-01-02', '18:00', new Date(line + 60_000))).toBe(true);
  });

  it('24 hours in both shared cutoff files; no charter extras (night, guide, sign, seat)', () => {
    for (const code of [...OPTIONS, 'concert-van-return']) {
      expect(serverCutoffHours(code)).toBe(24);
      expect(screenCutoffHours(code)).toBe(24);
      expect(isCharterExtrasProduct(code)).toBe(false);
    }
    expect(serverPastCutoff('2027-01-02', '18:00', RETURN, undefined, new Date('2027-01-01T09:01:00Z'))).toBe(true);
  });
});

describe('deploy', () => {
  it('vercel ships the concert list with the order function, and still ships the food index', () => {
    const { functions } = JSON.parse(read('vercel.json'));
    const { includeFiles } = functions['api/createPaypalOrder.js'];
    expect(functions['api/capturePaypalOrder.js'].includeFiles, 'the charge reads the list again').toBe(includeFiles);
    expect(includeFiles).toBe('{api/_food_index.json,src/data/kpopConcerts.json}');
    for (const path of includeFiles.slice(1, -1).split(',')) expect(read(path).length, path).toBeGreaterThan(0);
  });
});
