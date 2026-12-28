import { describe, expect, it } from 'vitest';
import { TOURS } from '../../src/data/tours';
import guidesIndex from '../../src/content/guides/_index.json';
import { GUIDE_TOURS, TOUR_TITLES, toursForGuide } from '../../src/sections/guide/guideTours';

describe('guide → tours', () => {
  it('every guide and tour named here exists, and the titles are the ones of the product', () => {
    const guides = new Set(guidesIndex.map((guide) => guide.slug));
    for (const [guide, tours] of Object.entries(GUIDE_TOURS)) {
      expect(guides.has(guide), guide).toBe(true);
      expect(new Set(tours).size).toBe(tours.length);
      for (const slug of tours) expect(TOUR_TITLES[slug], slug).toBeDefined();
      for (const slug of tours) expect(TOUR_TITLES[slug], slug).toEqual(TOURS.find((tour) => tour.slug === slug)?.title);
    }
  });

  it('answers in the reader\'s language, English otherwise, and nothing for a guide without a tour', () => {
    expect(toursForGuide('best-seoul-street-food-markets-2026', 'ja')).toEqual([{ slug: 'seoul-night-tour', title: 'ソウル ナイトツアー' }]);
    expect(toursForGuide('best-seoul-street-food-markets-2026', 'fr')[0].title).toBe('Seoul Night Tour');
    expect(toursForGuide('jjimjilbang-2026-your-ultimate-first', 'en')).toEqual([]);
    expect(toursForGuide(undefined, 'en')).toEqual([]);
    expect(toursForGuide('constructor', 'en')).toEqual([]); // an address anyone can type
  });
});
