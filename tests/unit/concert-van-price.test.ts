/**
 * Concert private van — price (2026-12-20). One table (pricing_spec concert_van.zones) holds the amounts; every test reads the
 * table and only the first one pins the eight numbers, so a price change is one table edit plus one line here.
 */
import { describe, expect, it } from 'vitest';
import { checkConcertVanOrder, concertVanKrw } from '../../api/_shared/concert-van.js';
import { resolveKrwAmount, resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { resolveKrwAmount as estimateKrwAmount } from '../../api/_shared/pricing.js';
import { checkPaymentInvariants, priceAuditKind } from '../../api/_shared/opsWatchdogChecks.js';
import { couponMatchesProduct } from '../../api/_shared/coupon-charge.js';
import { CONCERTS, OPTIONS, RETURN, ROUND, SHOW_BY_ZONE, SPEC, orderBody, tablePrice, vanBooking, type VanCode } from './helpers/concert-van-fixture';

const NOW = new Date('2026-12-20T00:00:00Z');
const check = (body: unknown, spec: unknown = SPEC) => checkConcertVanOrder({ spec, concerts: CONCERTS, body, now: NOW });
const ZONES = Object.keys(SHOW_BY_ZONE);
const OLD = ['kpop_shuttle_oneway', 'kpop_shuttle_roundtrip'];

describe('concert van price table', () => {
  it('the owner\'s eight prices (the only place a test writes them)', () => {
    const rows = Object.fromEntries(Object.entries(SPEC.concert_van.zones).map(([z, v]) => [z, [v.price_return, v.price_roundtrip]]));
    expect(rows).toEqual({ seoul: [120_000, 220_000], goyang: [130_000, 250_000], incheon_city: [150_000, 270_000], inspire: [180_000, 330_000] });
  });

  it.each(ZONES.flatMap((zone) => OPTIONS.map((code) => [zone, code] as const)))('%s / %s = the table price, the same for 1 and 7 people', (zone, code) => {
    for (const passengers of [1, 7]) {
      const out = check(orderBody(zone, code, {}, { passengers }));
      expect(out.ok, JSON.stringify(out)).toBe(true);
      expect(out.order!.krw).toBe(tablePrice(zone, code));
    }
  });

  it('follows the table: a changed number changes the charge', () => {
    const dearer = structuredClone(SPEC);
    dearer.concert_van.zones.seoul.price_return += 10_000;
    expect(check(orderBody('seoul', RETURN), dearer).order!.krw).toBe(tablePrice('seoul', RETURN) + 10_000);
  });

  it.each([0, -1, 8, 1.5, NaN, Infinity, '2', null, undefined, [2]])('passengers %s → refused', (passengers) => {
    expect(check(orderBody('seoul', RETURN, {}, { passengers }))).toMatchObject({ ok: false, status: 400, code: 'INVALID_PASSENGERS' });
  });

  it('no fallback zone: unknown venue or broken table = no price', () => {
    for (const key of ['nowhere', 'constructor', '__proto__', '', undefined, null]) expect(concertVanKrw(SPEC, key as string, RETURN), String(key)).toBeNull();
    expect(concertVanKrw({}, 'kspo-dome', RETURN)).toBeNull();
    expect(concertVanKrw(SPEC, 'kspo-dome', 'kpop_shuttle_oneway')).toBeNull();
    for (const bad of [0, -1, 1.5, '100000']) {
      const broken = structuredClone(SPEC) as typeof SPEC;
      (broken.concert_van.zones.seoul as Record<string, unknown>).price_return = bad;
      expect(concertVanKrw(broken, 'kspo-dome', RETURN), String(bad)).toBeNull();
    }
  });
});

describe('every other price path', () => {
  it('cart and shared price functions know neither the old codes nor the van codes', () => {
    for (const code of [...OLD, ...OLD.map((c) => c.replace(/_/g, '-')), ...OPTIONS]) {
      expect(resolveKrwAmount(SPEC, code, 2, 1, 'staria'), code).toBeNull();
      expect(resolveLineItemKrw(SPEC, { productType: code, passengers: 2, pickupTime: '20:00', options: { licensedGuide: true } }), code).toBeNull();
      expect(estimateKrwAmount(code, 2), code).toBeNull();
    }
  });

  it('coupons cover the van the way they covered the shuttle', () => {
    for (const code of OPTIONS) {
      expect(couponMatchesProduct('charter', code)).toBe(true);
      expect(couponMatchesProduct('both', code)).toBe(true);
      expect(couponMatchesProduct('ai_planner', code)).toBe(false);
    }
  });
});

describe('ops watchdog', () => {
  const paid = (code: VanCode, amountKRW: number, extra = {}) =>
    ({ ...vanBooking(code), status: 'CONFIRMED', orderID: 'FX', amountUSD: '100.00', amountKRW, ...extra });

  it('audits a van booking with its own concert data, per van not per person', () => {
    const seoul = tablePrice('seoul', ROUND);
    expect(checkPaymentInvariants([paid(ROUND, seoul, { paxCount: 7 })], SPEC)).toMatchObject({ findings: [], audited: 1, blindspot: 0 });
    const over = checkPaymentInvariants([paid(ROUND, seoul * 2)], SPEC);
    expect(over.findings).toHaveLength(1);
    expect(over.findings[0]).toMatchObject({ kind: 'overcharge', listKrw: seoul });
  });

  it('old shuttle bookings and a van without concert data are "cannot audit", never an alarm', () => {
    for (const code of OLD) expect(priceAuditKind(code)).toBe('unsupported');
    const rows = [...OLD.map((productType) => ({ productType, status: 'CONFIRMED', orderID: 'OLD', amountUSD: '96.00', amountKRW: 130_000, paxCount: 2 })),
      paid(RETURN, 999_999_999, { concertVan: undefined })];
    expect(checkPaymentInvariants(rows, SPEC)).toMatchObject({ findings: [], audited: 0, blindspot: 3 });
  });
});
