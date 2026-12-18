import { describe, expect, it } from 'vitest';
import spec from '../../src/data/pricing_spec.json';
import { bookingPlace, bookingRoute, bookingService, bookingVehicle, cartReviewDetails, reviewMemo } from '../../src/lib/bookingTravelLabel';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import { resolveProductType } from '../../src/components/charter/resolveProductType';

describe('customer travel labels leave the order intact', () => {
  for (const [lang, from, to] of [
    ['ko', '인천국제공항', '서울 도심'], ['en', 'Incheon', 'Seoul City Center'],
    ['ja', '仁川国際空港', 'ソウル都心'], ['zh', '仁川国际机场', '首尔市中心'],
  ] as const) {
    it(`uses the selected language for the cart, receipt and booking (${lang})`, () => {
      const state = {
        ...INITIAL_WIZARD_STATE, service: 'airport_transfer' as const, origin: 'ICN' as const,
        destinationKey: 'seoul-central', vehicle: 'staria_9' as const,
        paxCount: 2, adultCount: 2, startDate: '2099-06-15', pickupTime: '18:00',
        airport: { ...INITIAL_WIZARD_STATE.airport, terminal: 'T2' as const },
        notes: 'Meet at Gate 2 | Vehicle: keep my note',
      };
      const cart = buildCharterCartItem(state, resolveProductType(state))!;
      const before = JSON.stringify(cart);
      const name = bookingRoute(cart.displayName, lang);
      expect(name).toContain(from);
      expect(name).toContain(to);
      expect(name).toContain('(2099-06-15)');
      expect(bookingService(cart.booking.productType, lang, 'fallback')).toContain(to);
      expect(reviewMemo(cart.booking, cart.displayName)).toBe(state.notes);
      expect(bookingPlace(cart.booking.pickupLocation!, lang)).toContain(from);
      const rows = cartReviewDetails(cart.booking, cart.displayName, lang);
      expect(rows).not.toBe(cart.booking);
      expect(rows.pickupLocation).toContain(from);
      expect(rows.pickupLocation).toMatch(/ T2$/);
      expect(rows.memo).toBe(state.notes);
      expect(JSON.stringify(cart)).toEqual(before);
      expect(cart.booking.airport?.terminal).toBe('T2');
      expect(cart.booking.pickupTime).toBe('18:00');
      expect(bookingVehicle(cart.booking.vehicle, lang)).toBe(spec.vehicles.staria_9[`name_${lang}`]);
      expect(bookingVehicle('staria_7', lang)).toBe(spec.vehicles.staria[`name_${lang}`]);
      expect(bookingVehicle('staria', lang)).toBe(spec.vehicles.staria[`name_${lang}`]);
      expect(bookingVehicle('Hyundai Staria', lang)).toBe('Hyundai Staria');
      const address = '42 Example Road, Hall B (Guest entrance)';
      expect(bookingPlace(address, lang)).toBe(address);
    });
  }

  it('keeps the original meeting point and notes for a night tour', () => {
    const nightTour = Object.freeze({
      productType: 'tour_seoul_night', pickupLocation: 'Example Hotel',
      memo: 'Tour: Seoul Night Tour | Pickup: Example Hotel | Notes: two travelers',
    });
    expect(cartReviewDetails(nightTour, 'Seoul Night Tour', 'ko')).toBe(nightTour);
  });

  it('preserves real addresses, unrecognized routes and customer text', () => {
    expect(bookingPlace('ICN Hotel 2', 'ko')).toBe('ICN Hotel 2');
    expect(bookingPlace('CUSTOM', 'ko')).not.toBe('CUSTOM');
    expect(bookingRoute('Hotel B → Hall 4 (2099-06-15)', 'en')).toBe('Hotel B → Hall 4 (2099-06-15)');
    expect(bookingService('tour_seoul_night', 'zh', '首尔夜游')).toBe('首尔夜游');
    const memo = 'Charter: for my family | Vehicle: large van';
    expect(reviewMemo({ productType: 'charter_transfer', vehicle: 'staria', memo }, 'Hotel B')).toBe(memo);
  });
});
