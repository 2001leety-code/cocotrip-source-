// Revision prefill: plan document -> wizard values for "다시 만들기".
// Lives outside RevisionCard.tsx so the component file only exports components
// (react-refresh/only-export-components) and the mapping can be unit-tested.
import type { PlannerFormValues } from '@/components/PlannerForm';
import type { PlanDocument } from '../types';
import { sanitizeMustVisitPlaces } from '@/pages/PlannerPage/lib/mustVisitPlaces';
// 2026-12-09: the wizard's food-style chips (dietPrefs) for "다시 만들기". The plan doc keeps them only inside
// `input.dietary`, which the server writes as dietPrefs + dietaryRestrictions merged (handlerCore dietaryAll).
// Used by BOTH revision senders (the snapshot below and RevisionCard's legacy `prefillDiet` URL param) so they
// can never disagree. Rule: the saved list minus the values that surely come back as safety chips. So a
// Halal/Vegan/Vegetarian copy can no longer come back as a hidden taste chip the traveller cannot see or remove,
// while no safety value can drop out of the request on any route (every plan the wizard or server wrote: the request's
// dietPrefs ∪ dietaryRestrictions is exactly what it was before; old docs without the field: unchanged).
// For every plan the wizard made, what is left is just the food-style chips (Seafood/Meat/Street).
export function savedDietPrefsForRevision(input: unknown): string[] | undefined {
  const inp = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const strs = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
  // What surely arrives as a safety chip on BOTH routes — same source as RevisionCard's `prefillDietaryRestrictions`
  // (the canonical array, else plans saved before 2026-08-24: legacy `allergies`), counted only when the value is
  // exactly Halal/Vegan/Vegetarian (server whitelist, requestShaper) within the first five non-blank strings
  // (snapshot sanitizeDietary). Anything less certain is NOT subtracted, so its copy stays in the list.
  const safetySource = Array.isArray(inp.dietaryRestrictions)
    ? inp.dietaryRestrictions.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 5)
    : strs(inp.allergies);
  const shownAsSafetyChip = new Set(
    safetySource.filter((v) => ['Halal', 'Vegan', 'Vegetarian'].includes(v)).map((v) => v.toLowerCase()),
  );
  // Both saved spellings, de-duplicated: the legacy URL param read `dietary` (else `dietPrefs`), the pre-fix
  // snapshot read camel `dietPrefs`, so reading both can only carry more, never drop a value either route carried.
  // 2026-12-23: a plan saved before it finished keeps them only inside planner_intent_v1.
  const intent = (inp.planner_intent_v1 && typeof inp.planner_intent_v1 === 'object' ? inp.planner_intent_v1 : {}) as Record<string, unknown>;
  const saved = [...new Set([...strs(inp.dietary), ...strs(inp.dietPrefs), ...strs(intent.foodStyles), ...strs(intent.dietaryRestrictions)])];
  const kept = saved.filter((v) => !shownAsSafetyChip.has(v.trim().toLowerCase()));
  return kept.length ? kept : undefined;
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
    dietPrefs: savedDietPrefsForRevision(inp),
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
  // 꼭 갈 곳 1차 A6 (2026-12-09): 저장 3곳이 모두 input.planner_intent_v1 에 싣는다. 모양은 믿지 않는다.
  const intent = inp.planner_intent_v1 && typeof inp.planner_intent_v1 === 'object' ? inp.planner_intent_v1 as Record<string, unknown> : {};
  const mustVisitPlaces = sanitizeMustVisitPlaces(intent.mustVisitPlaces);
  if (mustVisitPlaces.length) values.mustVisitPlaces = mustVisitPlaces;
  return values;
}
