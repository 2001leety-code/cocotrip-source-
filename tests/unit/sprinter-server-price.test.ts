/**
 * 2026-12-07 audit (Sprinter billing path), must-fix 1·2:
 *  1. Seoul city Sprinter went down the estimate path, so the server charged whatever amount the
 *     screen sent (an old cached screen sent ₩1,000,000).
 *  2. `charter_seoul_city` / `airport_*` + vehicle=sprinter was charged the Staria base price,
 *     and the booking still recorded "sprinter".
 * Fix: the server prices the vehicle itself (packageVehicleKrw), the screen sends Sprinter down the
 * instant-pay path (expectedUSD check → 409 on a stale screen), the order snapshot stores the
 * vehicle the server priced, and capture trusts that snapshot for bookings.vehicleType.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveKrwAmount, resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { packageVehicleKrw } from '../../api/_shared/charter-multiday-price.js';
import { bookingVehicleFromSnapshot } from '../../api/_shared/charter-extras.js';
import { buildCartChildBookings } from '../../api/_shared/cart-capture.js';
import { charterUsdFromKrw } from '../../src/lib/charterUsd';
import { checkPaymentInvariants } from '../../api/_shared/opsWatchdogChecks.js';
import { buildEstimateConsentRecord, ESTIMATE_POLICY_VERSION as SERVER_CONSENT } from '../../api/_shared/estimate-consent.js';
import { ESTIMATE_POLICY_VERSION as SCREEN_CONSENT } from '../../src/lib/estimateConsent';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { AIRPORT_TRANSFER_PRICES, DAILY_TOUR_PRICES } from '../../src/data/charterPricing';
import type { WizardState, VehicleType } from '../../src/components/charter/types';

const r = (p: string) => resolve(process.cwd(), p);
const SPEC = JSON.parse(readFileSync(r('api/_pricing_spec.json'), 'utf8'));
const createSrc = readFileSync(r('api/createPaypalOrder.js'), 'utf8');
const lineSrc = readFileSync(r('api/_shared/resolve-line-item.js'), 'utf8');
const captureSrc = readFileSync(r('api/capturePaypalOrder.js'), 'utf8');

const SEOUL = SPEC.daily_tour_prices['seoul-city'];
const DMZ = SPEC.daily_tour_prices.dmz.priceKRW;
const AIRPORT = SPEC.airport_transfer_prices['seoul-central'].priceKRW;

const wizard = (service: 'day_tour' | 'airport_transfer', vehicle: VehicleType, destinationKey: string, extra: Partial<WizardState> = {}): WizardState => ({
  vehicle, paxCount: 10, adultCount: 10, childCount: 0, options: {}, service, destinationKey,
  origin: 'SEL_METRO', startDate: '2026-12-20', startTime: '09:00', ...extra,
});
const line = (productType: string, vehicle: string | undefined, extra: Record<string, unknown> = {}) =>
  resolveLineItemKrw(SPEC, { productType, vehicle, passengers: 10, durationDays: 1, pickupTime: '09:00', ...extra });

describe('packageVehicleKrw (server vehicle price)', () => {
  it('fixed vehicle price wins (Seoul city Sprinter ₩600,000)', () => {
    expect(packageVehicleKrw(SEOUL.priceKRW, SEOUL.vehiclePriceKRW, 'sprinter')).toBe(600_000);
  });
  it('staria / staria_9 = base', () => {
    expect(packageVehicleKrw(350_000, SEOUL.vehiclePriceKRW, 'staria')).toBe(350_000);
    expect(packageVehicleKrw(350_000, SEOUL.vehiclePriceKRW, 'staria_9')).toBe(350_000);
  });
  it('no vehicle (legacy callers: tour dialog, inquiry quote) = base', () => {
    expect(packageVehicleKrw(350_000, null, undefined)).toBe(350_000);
    expect(packageVehicleKrw(350_000, null, null)).toBe(350_000);
    expect(packageVehicleKrw(350_000, null, '')).toBe(350_000);
  });
  it('sprinter without a fixed price = base × 2.0', () => {
    expect(packageVehicleKrw(401_111, null, 'sprinter')).toBe(802_222);
  });
  it('bus, unknown, prototype keys, non-strings = null (not payable)', () => {
    for (const v of ['bus', 'limo', 'constructor', '__proto__', 'toString', 'Sprinter']) {
      expect(packageVehicleKrw(350_000, SEOUL.vehiclePriceKRW, v)).toBeNull();
    }
    expect(packageVehicleKrw(350_000, null, 2 as unknown as string)).toBeNull();
    expect(packageVehicleKrw(350_000, null, { toString: () => 'sprinter' } as unknown as string)).toBeNull();
  });
  it('missing / zero / non-number base = null', () => {
    expect(packageVehicleKrw(undefined as unknown as number, null, 'sprinter')).toBeNull();
    expect(packageVehicleKrw(0, null, undefined)).toBeNull();
    expect(packageVehicleKrw('350000' as unknown as number, null, undefined)).toBeNull();
  });
});

describe('server KRW for Sprinter (audit repro inputs)', () => {
  it('charter_seoul_city + sprinter = ₩600,000 (was ₩350,000)', () => {
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 10, 1, 'sprinter')).toBe(600_000);
  });
  it('options and night on top (server charter-extras): guide 900,000 · 19:00 720,000 · both 1,020,000 (night on vehicle fare only)', () => {
    expect(line('charter_seoul_city', 'sprinter')).toBe(600_000);
    expect(line('charter_seoul_city', 'sprinter', { options: { licensedGuide: true } })).toBe(900_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '19:00' })).toBe(720_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '19:00', options: { licensedGuide: true } })).toBe(1_020_000);
  });
  it('night edges 17:59 / 18:00 / 05:59 / 06:00', () => {
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '17:59' })).toBe(600_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '18:00' })).toBe(720_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '05:59' })).toBe(720_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '06:00' })).toBe(600_000);
  });
  it('other day package and airport = base × 2.0, no captain premium', () => {
    expect(resolveKrwAmount(SPEC, 'charter_dmz', 10, 1, 'sprinter')).toBe(DMZ * 2);
    expect(resolveKrwAmount(SPEC, 'airport_seoul_central', 10, 1, 'sprinter')).toBe(AIRPORT * 2);
  });
  it('Staria unchanged: base + captain ₩33,000; staria_9 = base; no vehicle = base', () => {
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 4, 1, 'staria')).toBe(383_000);
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 9, 1, 'staria_9')).toBe(350_000);
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 4, 1, undefined)).toBe(350_000);
    expect(resolveKrwAmount(SPEC, 'airport_seoul_central', 4, 1, 'staria')).toBe(AIRPORT + 33_000);
  });
  it('bus and unknown vehicles are never priced (→ 400)', () => {
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 20, 1, 'bus')).toBeNull();
    expect(resolveKrwAmount(SPEC, 'airport_seoul_central', 20, 1, 'bus')).toBeNull();
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 4, 1, 'constructor')).toBeNull();
  });
  it('multiple days: vehicle price × days (3 days Sprinter Seoul = ₩1,800,000), guide once', () => {
    expect(resolveKrwAmount(SPEC, 'charter_seoul_city', 10, 3, 'sprinter')).toBe(1_800_000);
    expect(line('charter_seoul_city', 'sprinter', { durationDays: 3, options: { licensedGuide: true } })).toBe(2_100_000);
  });
  it('combo packages: Staria price unchanged, any other vehicle refused (review must-fix 3)', () => {
    const base = resolveKrwAmount(SPEC, 'combo_airport_seoul', 4, 1, undefined);
    expect(base).toBeGreaterThan(0);
    expect(resolveKrwAmount(SPEC, 'combo_airport_seoul', 4, 1, 'staria')).toBe(base);
    expect(resolveKrwAmount(SPEC, 'combo_airport_seoul', 4, 1, 'staria_9')).toBe(base);
    for (const v of ['sprinter', 'bus', 'Sprinter (15)', 'constructor']) {
      expect(resolveKrwAmount(SPEC, 'combo_airport_seoul', 4, 1, v), v).toBeNull();
    }
  });
  it('createPaypalOrder combo branch has the same refusal', () => {
    expect(createSrc).toMatch(/if \(!airport \|\| !tour\) return null;\r?\n[^\n]*\r?\n\s*if \(!isBasePriceVehicle\(vehicle\)\) return null;/);
  });
});

describe('screen price == server price, every package × vehicle', () => {
  const vehicles: VehicleType[] = ['staria', 'staria_9', 'sprinter'];
  it('day packages', () => {
    let checked = 0;
    for (const key of Object.keys(DAILY_TOUR_PRICES)) {
      for (const v of vehicles) {
        const res = resolveProductType(wizard('day_tour', v, key));
        if (!res.productType) continue; // not a sold package
        expect(res.payable, `${key}/${v}`).toBe(true);
        expect(line(res.productType, v), `${key}/${v}`).toBe(res.priceKRW);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
  it('airport transfers', () => {
    let checked = 0;
    for (const key of Object.keys(AIRPORT_TRANSFER_PRICES)) {
      for (const v of vehicles) {
        const res = resolveProductType(wizard('airport_transfer', v, key));
        if (!res.productType) continue;
        expect(res.payable, `${key}/${v}`).toBe(true);
        expect(line(res.productType, v), `${key}/${v}`).toBe(res.priceKRW);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
  it('quote screen total with guide == server total (Seoul city Sprinter)', () => {
    const q = calculateQuote(wizard('day_tour', 'sprinter', 'seoul-city', { options: { licensedGuide: true } }));
    expect(q!.subtotalKRW).toBe(line('charter_seoul_city', 'sprinter', { options: { licensedGuide: true } }));
  });
  it('bus stays a negotiated quote (not payable)', () => {
    expect(resolveProductType(wizard('day_tour', 'bus', 'seoul-city')).payable).toBe(false);
    expect(resolveProductType(wizard('airport_transfer', 'bus', 'seoul-central')).payable).toBe(false);
  });
});

describe('both server price paths use the same helper', () => {
  it('createPaypalOrder and resolve-line-item each call packageVehicleKrw for day + airport', () => {
    expect(createSrc.match(/packageVehicleKrw\(/g)).toHaveLength(2);
    expect(lineSrc.match(/packageVehicleKrw\(/g)).toHaveLength(2);
  });
});

describe('order snapshot vehicle → booking vehicleType', () => {
  it('createPaypalOrder writes the server-priced vehicle into the snapshot', () => {
    expect(createSrc).toMatch(/vehicle:\s*bodyVehicle\s*\|\|\s*null/);
  });
  it('capturePaypalOrder uses bookingVehicleFromSnapshot on the snapshot', () => {
    expect(captureSrc).toMatch(/bookingVehicleFromSnapshot\(_s,\s*vehicleType\)/);
    expect(captureSrc).toMatch(/vehicleType\s*=\s*_veh\.vehicle/);
  });
  it('snapshot vehicle wins over the screen claim', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city', vehicle: 'staria' }, 'sprinter'))
      .toEqual({ vehicle: 'staria', cleared: false });
  });
  it('base-priced order claiming sprinter/bus → cleared', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city', vehicle: null }, 'sprinter'))
      .toEqual({ vehicle: '', cleared: true });
    expect(bookingVehicleFromSnapshot({ productType: 'airport_seoul_central', vehicle: null }, ' BUS '))
      .toEqual({ vehicle: '', cleared: true });
  });
  it('base-priced order claiming staria (tour dialog) is kept', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city', vehicle: null }, 'staria'))
      .toEqual({ vehicle: 'staria', cleared: false });
  });
  it('estimate path (no vehicle at order) keeps the screen vehicle', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'charter_custom_estimate', vehicle: null }, 'bus'))
      .toEqual({ vehicle: 'bus', cleared: false });
  });
  it('snapshot written before this deploy (no vehicle field) keeps the screen vehicle', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city' }, 'sprinter'))
      .toEqual({ vehicle: 'sprinter', cleared: false });
    expect(bookingVehicleFromSnapshot(null, 'sprinter')).toEqual({ vehicle: 'sprinter', cleared: false });
  });
  it('allow list, not deny list: other spellings are cleared too (review must-fix 2)', () => {
    for (const claim of ['Sprinter (15)', 'SPRINTER', 'van', 'Bus 25', 3, { v: 'sprinter' }]) {
      expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city', vehicle: null }, claim), String(claim))
        .toEqual({ vehicle: '', cleared: true });
    }
  });
  it('base vehicles and blanks stay (tour dialog lowercases, K-pop sends staria, plan cards send nothing)', () => {
    for (const claim of ['staria', 'Staria', ' staria_9 ', '', undefined, null]) {
      expect(bookingVehicleFromSnapshot({ productType: 'charter_seoul_city', vehicle: null }, claim))
        .toEqual({ vehicle: claim, cleared: false });
    }
    expect(bookingVehicleFromSnapshot({ productType: 'kpop_shuttle_oneway', vehicle: null }, 'staria'))
      .toEqual({ vehicle: 'staria', cleared: false });
  });
  it('combo and other server-priced products are covered (review must-fix 3)', () => {
    expect(bookingVehicleFromSnapshot({ productType: 'combo_airport_seoul', vehicle: null }, 'sprinter'))
      .toEqual({ vehicle: '', cleared: true });
    expect(bookingVehicleFromSnapshot({ productType: 'tour_seoul_night', vehicle: null }, 'sprinter'))
      .toEqual({ vehicle: '', cleared: true });
  });
});

describe('cart capture records the priced vehicle (review must-fix 1)', () => {
  const snap = (booking: Record<string, unknown>) => ({
    usdRate: 1350, totalKRW: 350_000, usdAmount: '259.00',
    lines: [{ lineId: 'L0', productType: 'charter_seoul_city', amountKRW: 350_000, booking: { productType: 'charter_seoul_city', passengers: 10, dateStart: '2026-12-20', ...booking } }],
  });
  const recorded = (booking: Record<string, unknown>) => {
    const [child] = buildCartChildBookings('ORD1', snap(booking), {});
    expect(child.processorPayload.vehicleType).toBe(child.bookingDoc.vehicleType);
    return child.bookingDoc.vehicleType;
  };
  it('vehicleType sprinter without vehicle (priced as Staria) → blank', () => {
    expect(recorded({ vehicleType: 'sprinter' })).toBe('');
  });
  it('priced vehicle wins over the screen label', () => {
    expect(recorded({ vehicle: 'staria', vehicleType: 'sprinter' })).toBe('staria');
    expect(recorded({ vehicle: 'sprinter', vehicleType: 'sprinter' })).toBe('sprinter');
  });
  it('ordinary Staria cart line unchanged', () => {
    expect(recorded({ vehicleType: 'staria' })).toBe('staria');
    expect(recorded({})).toBe('');
  });
});

describe('instant-pay order request for Seoul city Sprinter (review must-fix 4, evidence 8)', () => {
  // PayPal is not configured on the offline dev server, so the real request could not be watched.
  // The request body = resolveProductType(...) + state.vehicle + charterUsdFromKrw(priceKRW) (wiring locked below).
  it('screen resolves to charter_seoul_city / ₩600,000 / $444, and the server agrees', () => {
    const res = resolveProductType(wizard('day_tour', 'sprinter', 'seoul-city'));
    expect(res).toMatchObject({ payable: true, productType: 'charter_seoul_city', priceKRW: 600_000 });
    expect(charterUsdFromKrw(res.priceKRW!)).toBe(444);
    expect(line('charter_seoul_city', 'sprinter')).toBe(600_000);
    expect(Math.round(600_000 / SPEC.charter_usd_fix_rate)).toBe(444);
  });
  it('guide ₩900,000 ($667) and 19:00 ₩720,000 ($533) on screen == server', () => {
    const guide = calculateQuote(wizard('day_tour', 'sprinter', 'seoul-city', { options: { licensedGuide: true } }))!;
    expect(guide.subtotalKRW).toBe(900_000);
    expect(charterUsdFromKrw(900_000)).toBe(667);
    const night = calculateQuote(wizard('day_tour', 'sprinter', 'seoul-city', { pickupTime: '19:00' }))!;
    expect(night.subtotalKRW).toBe(720_000);
    expect(line('charter_seoul_city', 'sprinter', { pickupTime: '19:00' })).toBe(720_000);
    expect(charterUsdFromKrw(720_000)).toBe(533);
  });
  it('CharterNewPage sends productType, vehicle and expectedUSD from those values', () => {
    const page = readFileSync(r('src/pages/CharterNewPage.tsx'), 'utf8');
    expect(page).toContain('productType={resolved.productType}');
    expect(page).toMatch(/vehicle=\{state\.vehicle \?\? 'staria'\}/);
    expect(page).toMatch(/expectedUSD=\{routeCoords \? undefined : charterUsdFromKrw\(resolved\.priceKRW\)\}/);
  });
});

describe('ops watchdog prices the booked vehicle', () => {
  it('Sprinter airport booking at base × 2 is not flagged as overcharge', () => {
    const krw = AIRPORT * 2;
    const res = checkPaymentInvariants([
      { id: 's1', status: 'CONFIRMED', productType: 'airport_seoul_central', vehicleType: 'sprinter', paxCount: 10, amountUSD: String(Math.round(krw / 1350)), amountKRW: krw, payerEmail: 'a@x.com' },
    ], SPEC, {});
    expect(res.findings.filter((f: { kind: string }) => f.kind === 'overcharge')).toHaveLength(0);
    expect(res.audited).toBe(1);
  });
});

describe('stale screens are blocked from the estimate path', () => {
  it('server and screen consent versions match and moved past the 2026-07-30 version', () => {
    expect(SCREEN_CONSENT).toBe(SERVER_CONSENT);
    expect(SERVER_CONSENT).not.toBe('2026-07-30.reconcile-10pct');
  });
  it('old screen consent version → ESTIMATE_CONSENT_STALE', () => {
    const res = buildEstimateConsentRecord({ agreed: true, policyVersion: '2026-07-30.reconcile-10pct' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ESTIMATE_CONSENT_STALE');
  });
});
