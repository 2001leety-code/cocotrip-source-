/**
 * Vehicle selection + per-day pricing (extracted from api/ai-planner-full.js).
 *
 * Why a module: hard-coded vehicle bands and base prices are referenced from
 * multiple places (planner, charter quote, future admin). One source of truth.
 *
 * `selectVehicle` honors an explicit override but otherwise picks by pax band.
 * `calcPrice` multiplies base price by `durationDays` (min 1).
 */

import { GUEST_CAP, STARIA_GUEST_CAP } from '../../src/lib/passengerCap.js';
import { loadPricingSpec } from '../_shared/pricing.js';

export function selectVehicle(pax, requestedVehicle) {
  // A Staria asked for by a party it cannot take is ignored (operator 2026-12-23: 8 or more = Sprinter).
  const tooSmall = pax > STARIA_GUEST_CAP && /^staria/.test(String(requestedVehicle || ''));
  if (requestedVehicle && requestedVehicle !== 'auto' && !tooSmall) return requestedVehicle;
  if (pax <= STARIA_GUEST_CAP) return 'staria_8'; // stored key of the Staria; the 8 is not a guest count
  if (pax <= GUEST_CAP.sprinter) return 'sprinter';
  return 'large_bus';
}

/**
 * The planner's day price per vehicle (8 hours in Seoul) and its two add-ons, read from the price book. No price is
 * typed in the planner: until 2026-12-26 the bus here said ₩650,000 while the price book said ₩759,000.
 * Staria and Sprinter = the Seoul city day tour (the Sprinter has its own price there, the licensed guide is optional);
 * bus = its 8-hour charter tariff. A bus is always a personal quote, so this is an estimate and is never charged.
 */
export function vehicleDayPrices() {
  const spec = loadPricingSpec();
  const city = spec.daily_tour_prices['seoul-city'];
  return {
    staria_8: city.priceKRW,
    sprinter: city.vehiclePriceKRW.sprinter,
    large_bus: spec.vehicles.bus.metro_charter.h8,
    guidePerDay: spec.extra_charges.licensed_guide_per_day,
    overtimePerHour: spec.extra_charges.overtime_per_hour,
  };
}

export function calcPrice(vehicle, durationDays) {
  const { staria_8, sprinter, large_bus } = vehicleDayPrices();
  const base = { staria_8, sprinter, large_bus }[vehicle] || staria_8;
  return base * Math.max(1, durationDays);
}

export const VEHICLE_LABELS = {
  staria_8: 'Staria Van (1-7 pax)',
  sprinter: 'Sprinter (8-15 pax)',
  large_bus: 'Large Bus',
};
