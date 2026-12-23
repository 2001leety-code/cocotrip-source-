// charterCtaPrefill.ts -- Charter CTA real-route prefill builder (firebase-free pure module)
//
// WARNING: this file must NOT import firebase / PayPal / React.
// Pure helper used by CharterCTA component -- directly importable in vitest.

/** Minimal day shape */
export interface DayLike {
  day?: number;
  date?: string;
}

/** Minimal plan.input shape */
export interface PlanInputLike {
  adults?: number;
  pax?: number;
}

/** Where the wizard should start. The Busan cards are shown only for Busan origins (components/charter/destinationOrigins.ts). */
function originFor(start: 'seoul' | 'busan' | null | undefined): string {
  return start === 'busan' ? 'BUS_METRO' : 'SEL_METRO';
}

// -- Feature flag --
/**
 * Returns true when VITE_FEATURE_CHARTER_CTA_REALROUTE === 'true'.
 * Vite env vars are strings, so strict === 'true' is required.
 * Always returns false in SSR / plain Node environments.
 */
export function isRealRoutePrefillEnabled(): boolean {
  if (typeof import.meta === 'undefined') return false;
  // Use || not nullish-coalescing to avoid pre-commit guard (env var is always string or undefined)
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  return (env?.VITE_FEATURE_CHARTER_CTA_REALROUTE || '') === 'true';
}

// -- URL builder --

export interface CharterCTAUrlOptions {
  day: DayLike;
  planInput?: PlanInputLike;
  /** The day's card from dayCharter (planCharter.ts, by coordinates). null = not certain, so no card is preselected. */
  detectedTourType?: string | null;
  /** The day's start area from dayStart (planCharter.ts) */
  start?: 'seoul' | 'busan' | null;
  /** pricing.hours from dayCharter (planCharter.ts) */
  pricingHours?: number;
  /** Flag override for testing */
  featureEnabled?: boolean;
}

export interface CharterCTAUrlResult {
  url: string;
  /** true when real-route prefill was applied; false = hardcoded fallback */
  isRealRoute: boolean;
  /** The destinationKey that was applied (may be undefined) */
  destinationKey: string | undefined;
}

/**
 * Pure function returning the charter CTA href. The preselected card is the one whose price this day shows --
 * never guessed from a city name (2026-12-24). Without a certain card the guest picks one in the wizard.
 *
 * Flag ON also fills in the guest count and the date.
 */
export function buildCharterCTAUrl(opts: CharterCTAUrlOptions): CharterCTAUrlResult {
  const { day, planInput, detectedTourType, start, pricingHours, featureEnabled } = opts;
  const enabled = featureEnabled !== undefined ? featureEnabled : isRealRoutePrefillEnabled();

  const qs = new URLSearchParams({
    from: 'planDetail',
    day: String(day.day || 1),
    origin: originFor(start),
    service: 'day_tour',
  });
  if (detectedTourType) qs.set('destinationKey', detectedTourType);
  if (pricingHours != null) qs.set('hours', String(pricingHours));
  if (enabled) {
    const pax = planInput?.adults || planInput?.pax;
    if (pax) qs.set('pax', String(pax));
    if (day.date) qs.set('date', day.date);
  }
  return { url: `/charter?${qs.toString()}`, isRealRoute: enabled, destinationKey: detectedTourType || undefined };
}
