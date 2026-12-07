/**
 * Operator 2026-12-07: Seoul city 8h Sprinter = vehicle ₩600,000. The licensed guide
 * (₩300,000/day) is an optional add-on ("가이드 옵션으로 넣어"). Every other Sprinter price
 * stays Staria × 2.0 ("원래 두배").
 *
 * The quote screen (calculateQuote) and the payment decision (resolveProductType) must read
 * the same vehicle number, otherwise the header shows one amount and the estimate pays another.
 */
import { describe, it, expect } from 'vitest';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { AIRPORT_TRANSFER_PRICES, DAILY_TOUR_PRICES, dayTourVehicleKrw } from '../../src/data/charterPricing';
import type { WizardState, VehicleType } from '../../src/components/charter/types';

const dayTour = (vehicle: VehicleType, destinationKey: string, paxCount = 10): WizardState => ({
  vehicle,
  paxCount,
  adultCount: paxCount,
  childCount: 0,
  options: {},
  service: 'day_tour',
  destinationKey,
  origin: 'SEL_METRO',
  startDate: '2026-12-20',
  startTime: '09:00',
});

describe('dayTourVehicleKrw', () => {
  it('Seoul city Sprinter uses the fixed ₩600,000 vehicle price, not base × 2', () => {
    expect(dayTourVehicleKrw('seoul-city', 'sprinter', 2.0)).toBe(600_000);
  });

  it('Seoul city Staria still uses the base price × 1.0', () => {
    expect(dayTourVehicleKrw('seoul-city', 'staria', 1.0)).toBe(350_000);
    expect(dayTourVehicleKrw('seoul-city', 'staria_9', 1.0)).toBe(350_000);
  });

  it('other day packages keep Sprinter = base × 2.0', () => {
    for (const key of Object.keys(DAILY_TOUR_PRICES)) {
      if (key === 'seoul-city') continue;
      expect(dayTourVehicleKrw(key, 'sprinter', 2.0)).toBe(Math.round(DAILY_TOUR_PRICES[key].priceKRW * 2.0));
    }
  });

  it('unknown package → null', () => {
    expect(dayTourVehicleKrw('no-such-tour', 'sprinter', 2.0)).toBeNull();
  });
});

describe('Seoul city Sprinter quote = ₩600,000 (+₩300,000 only if the guide is chosen)', () => {
  it('quote without guide: ₩600,000', () => {
    const q = calculateQuote(dayTour('sprinter', 'seoul-city'));
    expect(q).not.toBeNull();
    expect(q!.needsCustomQuote).toBe(false);
    expect(q!.vehicleChargeKRW).toBe(600_000);
    expect(q!.addons).toEqual([]);
    expect(q!.subtotalKRW).toBe(600_000);
  });

  it('quote with the guide option: ₩600,000 + ₩300,000 = ₩900,000', () => {
    const q = calculateQuote({ ...dayTour('sprinter', 'seoul-city'), options: { licensedGuide: true } });
    expect(q!.addons.map(a => a.key)).toEqual(['licensed_guide']);
    expect(q!.subtotalKRW).toBe(900_000);
  });

  it('payment decision: same ₩600,000 vehicle price, instant-pay (server prices Sprinter since 2026-12-07)', () => {
    const r = resolveProductType(dayTour('sprinter', 'seoul-city'));
    expect(r.productType).toBe('charter_seoul_city');
    expect(r.payable).toBe(true);
    expect(r.priceKRW).toBe(600_000);
  });

  it('Staria Seoul city is unchanged (₩350,000 + captain ₩33,000)', () => {
    const q = calculateQuote(dayTour('staria', 'seoul-city', 4));
    expect(q!.subtotalKRW).toBe(383_000);
    const r = resolveProductType(dayTour('staria', 'seoul-city', 4));
    expect(r.payable).toBe(true);
    expect(r.priceKRW).toBe(383_000);
  });

  it('Sprinter DMZ day tour stays base × 2.0', () => {
    const q = calculateQuote(dayTour('sprinter', 'dmz'));
    expect(q!.vehicleChargeKRW).toBe(Math.round(DAILY_TOUR_PRICES.dmz.priceKRW * 2.0));
  });

  it('Sprinter airport pickup stays base × 2.0', () => {
    const r = resolveProductType({
      vehicle: 'sprinter', paxCount: 10, adultCount: 10, childCount: 0, options: {},
      service: 'airport_transfer', destinationKey: 'seoul-central',
    });
    expect(r.priceKRW).toBe(Math.round(AIRPORT_TRANSFER_PRICES['seoul-central'].priceKRW * 2.0));
  });
});
