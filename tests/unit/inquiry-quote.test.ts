import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  buildPlanInquiryContext,
  canAccessPlanForInquiry,
  detectPlanTour,
  resolveInquiryQuoteByTourKey,
} from '../../api/_shared/inquiry-quote.js';

describe('PlanDetail charter inquiry server quote SSOT', () => {
  it.each([
    ['seoul-city', 350000, 8],
    ['seoul-suburb', 343200, 8],
    ['dmz', 343200, 9],
    ['danyang-day', 480000, 11],
    ['chuncheon-day', 436800, 10],
    ['sokcho-day', 560000, 10],
    ['gangneung-day', 630000, 10],
    ['yongpyong-day', 520000, 10],
    ['high1-day', 610000, 10],
    ['vivaldi-day', 416000, 10],
    ['gyeongju-day', 630000, 10],
    ['jeonju-day', 600000, 10],
    ['gyeongju-jeonju', 600000, 10],
    ['busan-day', 450000, 10],
  ])('%s is recalculated from the server pricing spec', (tourKey, amountKRW, hours) => {
    expect(resolveInquiryQuoteByTourKey(tourKey)).toMatchObject({
      ok: true,
      tourKey,
      amountKRW,
      hours,
      currency: 'KRW',
      pricingVersion: '2.0.0',
      provenance: 'server_pricing_spec',
    });
  });

  it('picks the card by coordinates only and rejects unknown keys', () => {
    // The full table of places is in day-tour-cards-20261224.test.ts.
    const day = { stops: [{ name: 'Haeundae Beach', lat: 37.5636, lng: 126.985 }, { name: 'x', lat: 37.7915, lng: 127.5251 }] };
    expect(detectPlanTour({ input: { regions: ['부산'] }, itinerary: { days: [day] } })).toEqual({ key: 'seoul-suburb', day: 1 });
    expect(detectPlanTour({ days: [{ stops: [] }, { ...day, day: 4 }] })).toEqual({ key: 'seoul-suburb', day: 4 });
    expect(detectPlanTour({ itinerary: { days: [{ stops: [{ name: 'Gyeongbokgung Palace' }] }] } })).toBeNull();
    expect(resolveInquiryQuoteByTourKey('client-invented-key')).toEqual({ ok: false, code: 'INVALID_QUOTE_KEY' });
  });

  it('derives date, pax and bounded itinerary context only from the plan', () => {
    expect(buildPlanInquiryContext({
      input: { startDate: '2026-09-10', adults: 3 },
      itinerary: {
        days: [
          { day: 1, theme: 'Palaces', stops: [{ name: 'Seoul' }, { name: 'Bukchon' }] },
          { day: 2, theme: 'Markets', stops: [] },
        ],
      },
    })).toEqual({
      startDate: '2026-09-10',
      eventDate: '2026-09-10',
      pax: 3,
      dayCount: 2,
      itinerarySummary: [
        { day: 1, theme: 'Palaces', stopCount: 2 },
        { day: 2, theme: 'Markets', stopCount: 0 },
      ],
    });
  });

  it('allows owner, matching guest token or public plan only', () => {
    const privatePlan = { uid: 'owner-1', accessToken: 'secret', isPublic: false };
    expect(canAccessPlanForInquiry(privatePlan, 'owner-1', '')).toBe(true);
    expect(canAccessPlanForInquiry(privatePlan, '', 'secret')).toBe(true);
    expect(canAccessPlanForInquiry({ ...privatePlan, isPublic: true }, '', '')).toBe(true);
    expect(canAccessPlanForInquiry(privatePlan, 'other-user', 'wrong')).toBe(false);
  });

  it('keeps frontend and API daily-tour price data in full parity', () => {
    const front = JSON.parse(readFileSync(resolve(process.cwd(), 'src/data/pricing_spec.json'), 'utf8'));
    const api = JSON.parse(readFileSync(resolve(process.cwd(), 'api/_pricing_spec.json'), 'utf8'));
    expect(api.version).toBe(front.version);
    expect(api.daily_tour_prices).toEqual(front.daily_tour_prices);
  });
});
