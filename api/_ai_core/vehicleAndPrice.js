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

export function selectVehicle(pax, requestedVehicle) {
  // A Staria asked for by a party it cannot take is ignored (operator 2026-12-23: 8 or more = Sprinter).
  const tooSmall = pax > STARIA_GUEST_CAP && /^staria/.test(String(requestedVehicle || ''));
  if (requestedVehicle && requestedVehicle !== 'auto' && !tooSmall) return requestedVehicle;
  if (pax <= STARIA_GUEST_CAP) return 'staria_8'; // stored key of the Staria; the 8 is not a guest count
  if (pax <= GUEST_CAP.sprinter) return 'sprinter';
  return 'large_bus';
}

// sprinter = Seoul city 8h vehicle price (operator 2026-12-07: ₩600,000; the licensed guide
// ₩300,000/day is an optional add-on on the charter quote). Locked to the spec by vehicle-base-price-lock.test.ts.
const BASE_PRICES_KRW = { staria_8: 350000, sprinter: 600000, large_bus: 650000 };

export function calcPrice(vehicle, durationDays) {
  const base = BASE_PRICES_KRW[vehicle] || BASE_PRICES_KRW.staria_8;
  return base * Math.max(1, durationDays);
}

export const VEHICLE_LABELS = {
  staria_8: 'Staria Van (1-7 pax)',
  sprinter: 'Sprinter (8-15 pax)',
  large_bus: 'Large Bus',
};
