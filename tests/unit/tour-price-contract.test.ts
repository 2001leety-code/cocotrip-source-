import { describe, expect, it } from 'vitest';
import { TOURS, getTourPriceKRW, getTourProductType } from '../../src/data/tours';
import { charterUsdFromKrw, fixedUsdAmountForProduct } from '../../src/lib/charterUsd';
import pricingSpec from '../../src/data/pricing_spec.json';
import serverPricingSpec from '../../api/_pricing_spec.json';

describe('tour checkout price contract', () => {
  it('keeps both 8-hour Staria base tariffs at $259 in the browser and server price books', () => {
    for (const spec of [pricingSpec, serverPricingSpec]) {
      for (const vehicle of ['staria', 'staria_9'] as const) {
        expect(spec.vehicles[vehicle].metro_charter.h8).toBe(350_000);
        expect(charterUsdFromKrw(spec.vehicles[vehicle].metro_charter.h8)).toBe(259);
      }
    }
  });

  it('maps the join-in night tour to its $59-per-person SKU and keeps displayed totals aligned', () => {
    const night = TOURS.find((tour) => tour.id === 'tour-seoul-night');
    expect(night).toBeTruthy();
    expect(getTourProductType('tour-seoul-night')).toBe('tour_seoul_night');
    expect(getTourPriceKRW('tour-seoul-night', night!.priceFrom, night!.priceUnit)).toBe(79_650);
    for (const passengers of [1, 2, 4]) {
      const totalKRW = getTourPriceKRW('tour-seoul-night', night!.priceFrom, night!.priceUnit) * passengers;
      const fixedUsd = fixedUsdAmountForProduct('tour_seoul_night', passengers);
      expect(fixedUsd).toBe(59 * passengers);
      expect(charterUsdFromKrw(totalKRW)).toBe(fixedUsd);
    }
  });

  it('keeps the Seoul private group at ₩350,000 / $259 regardless of passenger count', () => {
    const city = TOURS.find((tour) => tour.id === 'tour-seoul-city');
    expect(city).toBeTruthy();
    const totalKRW = getTourPriceKRW('tour-seoul-city', city!.priceFrom, city!.priceUnit);
    expect(getTourProductType('tour-seoul-city')).toBe('charter_seoul_city');
    expect(totalKRW).toBe(350_000);
    for (const passengers of [1, 2, 4]) {
      const bookingKRW = city!.priceUnit === 'per_person' ? totalKRW * passengers : totalKRW;
      expect(charterUsdFromKrw(bookingKRW)).toBe(259);
    }
  });

  it('maps Gyeongju, Danyang and Busan to server-supported tour SKUs at the final operator prices', () => {
    expect(getTourProductType('tour-gyeongju')).toBe('charter_gyeongju_seoul');
    expect(getTourProductType('tour-danyang')).toBe('charter_danyang');
    expect(getTourPriceKRW('tour-danyang', 254)).toBe(480_000);
    expect(getTourProductType('tour-busan-day')).toBe('charter_busan');
    expect(getTourPriceKRW('tour-gyeongju', 444)).toBe(630_000);
    expect(getTourPriceKRW('tour-busan-day', 333)).toBe(450_000);
  });
});
