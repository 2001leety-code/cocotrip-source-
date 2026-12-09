// Revision prefill: plan document -> wizard values for "다시 만들기".
// Lives outside RevisionCard.tsx so the component file only exports components
// (react-refresh/only-export-components) and the mapping can be unit-tested.
import type { PlannerFormValues } from '@/components/PlannerForm';
import type { PlanDocument } from '../types';
import { FOOD_STYLE_KEYS } from '@/components/WizardForm/data';

// 2026-12-09: the plan doc keeps the wizard's food-style chips only inside `input.dietary`, which the server
// writes as dietPrefs + dietaryRestrictions merged. Keep just the three chip keys so a Halal/Vegan/Vegetarian
// value can never come back as a hidden taste chip; safety values are read from `dietaryRestrictions` alone.
const FOOD_STYLE_BY_LOWER = new Map<string, string>(FOOD_STYLE_KEYS.map((k) => [k.toLowerCase(), k]));
function foodStylePrefs(raw: string[]): string[] | undefined {
  const keys = raw.map((v) => FOOD_STYLE_BY_LOWER.get(v.trim().toLowerCase())).filter((k): k is string => !!k);
  return keys.length ? [...new Set(keys)] : undefined;
}

// 2026-08-24 (planner-intent-v1 §3): the FULL safe brief for "다시 만들기",
// keyed to this specific plan (writePlannerRevisionSnapshot binds it to
// `planId`) — PlannerPage/Wizard reads it once and prefers it over the
// legacy URL query params in RevisionCard, which stay only as a fallback for an old
// shared link. Extracted defensively: `plan.input` shape varies across plan
// generations (legacy vs enriched), so every read is a typeof-guarded
// fallback chain, never a direct cast.
export function extractPlannerValuesFromPlan(plan: PlanDocument): Partial<PlannerFormValues> {
  const inp = (plan.input || {}) as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
  const arr = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : undefined;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const map = (v: unknown): Record<string, string> | undefined =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : undefined;

  const days = plan.itinerary?.days;
  const lastDay = Array.isArray(days) && days.length ? days[days.length - 1] : null;

  const values: Partial<PlannerFormValues> = {
    regions: arr(inp.regions),
    cityKey: str(inp.cityKey),
    cityKeys: arr(inp.cityKeys),
    startDate: str(inp.startDate),
    endDate: str(inp.endDate) || (lastDay ? str(lastDay.date) : undefined),
    // Bug fix (planner-intent-v1 §3): the request body forwards `styles`,
    // never `categories` — reading `inp.categories` here always missed.
    categories: arr(inp.styles) || arr(inp.categories),
    pax: num(inp.pax) || num(inp.adults),
    arrival_airport: str(inp.arrival_airport),
    departure_airport: str(inp.departure_airport),
    arrival_time: str(inp.arrivalTime) || str(inp.arrival_time),
    departure_time: str(inp.departureTime) || str(inp.departure_time),
    tour_start_time: str(inp.tourStartTime) || str(inp.tour_start_time),
    tour_end_time: str(inp.tourEndTime) || str(inp.tour_end_time),
    hotel_address: str(inp.hotel_address),
    hotelByCity: map(inp.hotelByCity),
    recommended_zone: str(inp.recommended_zone),
    recommended_zones: map(inp.recommended_zones),
    arrival_city: str(inp.arrival_city),
    departure_city: str(inp.departure_city),
    entry_city: str(inp.entry_city),
    reservation_status: str(inp.reservation_status) as PlannerFormValues['reservation_status'],
    // 2026-12-09: persistPlan saves these six as snake_case (bucket_dishes, spice_level, tour_pace,
    // price_range, want_accom, accom_budget) — reading only the camel names dropped them on every revision.
    tourPace: str(inp.tourPace) || str(inp.tour_pace),
    dietPrefs: foodStylePrefs([...(arr(inp.dietPrefs) || []), ...(arr(inp.dietary) || [])]),
    priceRange: str(inp.priceRange) || str(inp.price_range),
    spiceLevel: str(inp.spiceLevel) || str(inp.spice_level),
    bucketDishes: arr(inp.bucketDishes) || arr(inp.bucket_dishes),
    companions: str(inp.companions),
    wantAccom: typeof inp.wantAccom === 'boolean' ? inp.wantAccom
      : typeof inp.want_accom === 'boolean' ? inp.want_accom : undefined,
    accomBudget: str(inp.accomBudget) || str(inp.accom_budget),
    // Bug fix (planner-intent-v1 §3): Firestore persists this as
    // `specialRequest` (camelCase — see PlanDocument.input) — `inp.freeText`
    // was never the actual field, so the free-text brief was always dropped.
    freeText: str(inp.specialRequest) || str(inp.freeText) || str(inp.special_request),
  };
  if (inp.luggage && typeof inp.luggage === 'object') {
    const l = inp.luggage as { small?: unknown; medium?: unknown; large?: unknown };
    values.luggage = { small: Number(l.small) || 0, medium: Number(l.medium) || 0, large: Number(l.large) || 0 };
  }
  // dietaryRestrictions: canonical field wins; legacy `allergies` is
  // migrated elsewhere in this file already (Halal/Vegan/Vegetarian only) —
  // writePlannerRevisionSnapshot's own sanitizer re-filters regardless.
  const dietaryRestrictionsRaw = arr(inp.dietaryRestrictions);
  if (dietaryRestrictionsRaw) values.dietaryRestrictions = dietaryRestrictionsRaw;
  return values;
}
