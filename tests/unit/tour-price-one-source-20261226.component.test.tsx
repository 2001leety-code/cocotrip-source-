// @vitest-environment jsdom
/**
 * A tour price has one source, the price book (2026-12-26).
 *   - a tour published from the admin screen carries the price of that day; the guest page must show today's book price,
 *     because the checkout charges the book price;
 *   - the admin editor shows that price and does not let it be edited;
 *   - the admin editor and the site use the same exchange rate;
 *   - a card shows the won of the price book, not won counted back from rounded dollars.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';

const store = vi.hoisted(() => ({ docs: {} as Record<string, Record<string, unknown>> }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async (original) => ({
  ...(await original<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  getDoc: async ({ col, id }: { col: string; id: string }) => {
    const data = store.docs[`${col}/${id}`];
    return { id, exists: () => !!data, data: () => data };
  },
}));
vi.mock('@/hooks/useTourRatingAggregates', () => ({ useTourRatingAggregates: () => ({}) }));

vi.mock('@/components/admin/ProductEditor/I18nField', () => ({ I18nField: () => null, I18nTextarea: () => null }));
vi.mock('@/components/admin/PhotoUploader', () => ({ PhotoUploader: () => null }));
vi.mock('@/components/tours/TourStopMap', () => ({ TourStopMap: () => null }));
vi.mock('@/components/WishlistButton', () => ({ WishlistToggle: () => null }));

import spec from '@/data/pricing_spec.json';
import { TOURS, getTourPriceKRW, priceBookTour, withPriceBook, type Tour } from '@/data/tours';
import { fetchDraft, fetchTourById } from '@/lib/tours-firestore';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { KRW_PER_USD } from '@/lib/exchange-rate';
import { PricingTab } from '@/components/admin/ProductEditor/PricingTab';
import { StopsTab } from '@/components/admin/ProductEditor/StopsTab';
import { TourCard } from '@/components/tours/TourCard';

const DANYANG = priceBookTour('tour-danyang')!;
const at = (ko: string, entry_fee_krw: number, entry_fee_max_krw?: number) =>
  ({ ...DANYANG.stops![0], name: { ...DANYANG.stops![0].name, ko }, entry_fee_krw, entry_fee_max_krw });

afterEach(() => { cleanup(); store.docs = {}; });

describe('published tours follow the price book', () => {
  it('an old published price, price unit and entry fee are replaced', async () => {
    const stops = DANYANG.stops!.map((stop) => ({ ...stop, entry_fee_krw: 1 }));
    store.docs['tours/tour-danyang'] = { ...DANYANG, status: 'published', priceFrom: 254, priceUnit: 'per_person', stops };
    const tour = (await fetchTourById('tour-danyang'))!;
    expect(tour.priceFrom).toBe(DANYANG.priceFrom);
    expect(tour.priceUnit).toBe(DANYANG.priceUnit);
    expect(tour.source).toBe('firestore');
    const cave = tour.stops!.find((stop) => stop.name.ko === '고수동굴');
    expect(cave!.entry_fee_krw).toBe(11000);
  });

  it('the editor draft gets the same values, so a publish writes today\'s price', async () => {
    store.docs['tours_drafts/tour-danyang'] = { ...DANYANG, status: 'draft', priceFrom: 254 };
    expect((await fetchDraft('tour-danyang'))!.priceFrom).toBe(DANYANG.priceFrom);
  });

  it('a new product that is not in the price book keeps its own price', () => {
    const own = { ...DANYANG, id: 'my-new-tour', priceFrom: 123, priceUnit: 'group' } as Tour;
    expect(withPriceBook(own)).toMatchObject({ priceFrom: 123, priceUnit: 'group' });
  });

  it('a new product is left as it was typed, entry fees included; a tour on sale follows the table', () => {
    const own = { ...DANYANG, id: 'my-new-tour', stops: [at('임진각 평화곤돌라', 15000), at('고수동굴', 0)] } as Tour;
    expect(withPriceBook(own)).toEqual(own);
    const sold = withPriceBook({ ...DANYANG, stops: [at('임진각 평화곤돌라', 15000), at('비발디파크 스노위랜드', 1), at('고수동굴', 1, 48000)] } as Tour);
    expect(sold.stops!.map((s) => [s.entry_fee_krw, s.entry_fee_max_krw])).toEqual([[12000, undefined], [43000, 48000], [11000, undefined]]);
  });

  it.each(TOURS.map((tour) => [tour.id, tour] as const))('%s: the shown dollars are the charged dollars', (_id, tour) => {
    expect(charterUsdFromKrw(getTourPriceKRW(tour.id, tour.priceFrom, tour.priceUnit))).toBe(tour.priceFrom);
  });
});

describe('admin price tab', () => {
  it('shows the book price of a known tour without an input', () => {
    const { container } = render(<PricingTab draft={{ id: 'tour-danyang', priceFrom: 254 }} onChange={() => {}} />);
    const box = screen.getByTestId('price-from-book');
    expect(box.textContent).toContain('$356 USD');
    expect(box.textContent).toContain('₩480,000');
    expect(container.querySelector('input[type="number"]')).toBeNull();
  });

  it('a new product is still priced by hand, with the exchange rate of the site', () => {
    const onChange = vi.fn();
    const { container } = render(<PricingTab draft={{ id: 'my-new-tour', priceFrom: 100 }} onChange={onChange} />);
    expect(KRW_PER_USD).toBe(spec.policy_krw_per_usd);
    expect(container.textContent).toContain('₩135,000 (1350 KRW/USD)');
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '200' } });
    expect(onChange).toHaveBeenCalledWith({ priceFrom: 200 });
  });
});

describe('admin entry fee', () => {
  it('is the locked table fee for a tour on sale, and typed by hand for a new product', () => {
    const stops = [at('고수동굴', 4000)];
    const fee = () => screen.getByLabelText('입장료 1') as HTMLInputElement;
    const { rerender } = render(<StopsTab draft={{ stops }} tourId="tour-danyang" onChange={() => {}} />);
    expect([fee().value, fee().disabled]).toEqual(['11000', true]);
    rerender(<StopsTab draft={{ stops }} tourId="my-new-tour" onChange={() => {}} />);
    expect([fee().value, fee().disabled]).toEqual(['4000', false]);
  });
});

describe('tour card', () => {
  it('shows the won of the price book', () => {
    render(<MemoryRouter><TourCard tour={priceBookTour('tour-seoul-city')!} language="en" /></MemoryRouter>);
    expect(document.body.textContent).toContain('$259');
    expect(document.body.textContent).toContain('≈ ₩350,000');
    expect(document.body.textContent).not.toContain('349,650');
  });
});
