/**
 * PR-C2 (2026-06-01): Charter CTA per-day real-route prefill -- feature flag.
 *
 * Source: src/pages/PlanDetailPage/lib/charterCtaPrefill.ts
 *
 * Covers:
 *   (a) Flag OFF (unset) -> origin=SEL_METRO, service=day_tour
 *   (b) the preselected card = the day's card by coordinates; without one no card is preselected
 *   (c) Flag ON -> pax/date prefill
 *
 * NOTE: imports only the pure module (charterCtaPrefill.ts).
 *   Direct import of CharterCTA component is FORBIDDEN
 *   (firebase/React pulls crash CI with "0 test" -- R_Phase1 guard pattern).
 */
import { describe, it, expect } from 'vitest';

import {
  buildCharterCTAUrl,
  type DayLike,
} from '../../src/pages/PlanDetailPage/lib/charterCtaPrefill';

// -- helpers --
function parseQS(url: string): URLSearchParams {
  const idx = url.indexOf('?');
  return new URLSearchParams(idx >= 0 ? url.slice(idx + 1) : '');
}

function makeDay(overrides: Partial<DayLike> = {}): DayLike {
  return { day: 2, date: '2026-07-15', ...overrides };
}

// -- (a) Flag OFF -- hardcoded byte-identical --
describe('Flag OFF -- hardcoded fallback', () => {
  it('origin=SEL_METRO, service=day_tour fixed', () => {
    const result = buildCharterCTAUrl({
      day: makeDay(),
      featureEnabled: false,
    });
    expect(result.isRealRoute).toBe(false);
    const qs = parseQS(result.url);
    expect(qs.get('origin')).toBe('SEL_METRO');
    expect(qs.get('service')).toBe('day_tour');
    expect(qs.get('from')).toBe('planDetail');
  });

  it('detectedTourType present -> destinationKey included', () => {
    const result = buildCharterCTAUrl({
      day: makeDay({ day: 3 }),
      detectedTourType: 'seoul-city',
      pricingHours: 8,
      featureEnabled: false,
    });
    const qs = parseQS(result.url);
    expect(qs.get('destinationKey')).toBe('seoul-city');
    expect(qs.get('hours')).toBe('8');
  });

  it('day number reflected in query', () => {
    const result = buildCharterCTAUrl({
      day: makeDay({ day: 5 }),
      featureEnabled: false,
    });
    const qs = parseQS(result.url);
    expect(qs.get('day')).toBe('5');
  });
});

// -- (b) the card comes from the day's coordinates only (2026-12-24) --
describe('the preselected card', () => {
  it('no certain card -> no destinationKey, whatever the city says', () => {
    for (const featureEnabled of [false, true]) {
      const day = { ...makeDay(), city: 'Busan' } as DayLike;
      const qs = parseQS(buildCharterCTAUrl({ day, detectedTourType: null, featureEnabled }).url);
      expect(qs.get('destinationKey')).toBeNull();
      expect(qs.get('origin')).toBe('SEL_METRO');
    }
  });

  it('a certain card is passed on, and a Busan day starts from Busan', () => {
    const qs = parseQS(buildCharterCTAUrl({ day: makeDay(), detectedTourType: 'gyeongju-jeonju', start: 'busan', featureEnabled: true }).url);
    expect(qs.get('destinationKey')).toBe('gyeongju-jeonju');
    expect(qs.get('origin')).toBe('BUS_METRO');
  });
});

// -- (g) pax / date prefill --
describe('Flag ON -- pax and date prefill', () => {
  it('adults prefilled as pax', () => {
    const result = buildCharterCTAUrl({
      day: makeDay({ date: '2026-08-01' }),
      planInput: { adults: 4 },
      featureEnabled: true,
    });
    const qs = parseQS(result.url);
    expect(qs.get('pax')).toBe('4');
    expect(qs.get('date')).toBe('2026-08-01');
  });

  it('planInput.pax used as alternative', () => {
    const result = buildCharterCTAUrl({
      day: makeDay(),
      planInput: { pax: 3 },
      featureEnabled: true,
    });
    const qs = parseQS(result.url);
    expect(qs.get('pax')).toBe('3');
  });

  it('no pax -> omitted from query', () => {
    const result = buildCharterCTAUrl({
      day: makeDay(),
      planInput: {},
      featureEnabled: true,
    });
    const qs = parseQS(result.url);
    expect(qs.get('pax')).toBeNull();
  });
});
