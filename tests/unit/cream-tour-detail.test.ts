import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCreamRoute } from '@/lib/creamRoutes';

/** Tour detail in cream. The rules every cream sheet obeys are in cream-pages-foundation.test.ts. */
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');
const css = read('src/styles/cream-tour-detail.css').replace(/\/\*[\s\S]*?\*\//g, '');
const page = read('src/pages/TourDetailPage.tsx');

describe('tour detail in cream', () => {
  it('turns on for a tour and for nothing below or beside it', () => {
    for (const path of ['/tours/seoul-city-full-day', '/tours/x/']) expect(isCreamRoute(path), path).toBe(true);
    for (const path of ['/tours/x/y', '/toursx', '/charter', '/planner', '/my-plans/abc']) expect(isCreamRoute(path), path).toBe(false);
  });

  it('leaves the price and booking bar alone', () => {
    expect(css).not.toContain('tour-detail-booking');
    expect(css).not.toContain('data-testid');
  });

  it('holds no gradient, no !important and no width that counts the scrollbar', () => {
    expect(css).not.toMatch(/gradient|!important|100vw/);
  });

  it('puts no veil on the photos', () => {
    expect(css).not.toMatch(/\.tour-detail-(gallery|stage|gallery-slide)::?(before|after)/);
  });

  it('inks the route map of this page only, pins and line through one token', () => {
    expect(css).toMatch(/\.ec-cream \.tour-detail-stop-map \.ec-route-map \{ --ec-brand: var\(--ecp-charcoal\)/);
    expect(read('src/lib/maps/mapEngine.ts')).toContain("brand: token('--ec-brand')");
    expect(read('src/styles/editorial-route-map.css')).toContain('--ec-brand: var(--ecp-violet-600)');
  });

  it('hides the hotel pictures by style alone, the card and its link stay as they are', () => {
    expect(css).toContain('.tour-detail-hotel-media > :is(img, .tour-detail-hotel-fallback) { display: none; }');
    expect(page).toContain("placement: 'tour_detail_hotels'");
  });

  it('marks the header only where the dark band is drawn, and only with the flag', () => {
    expect(page.match(/<HeadMark/g)).toHaveLength(1);
    expect(page).toContain('{HOME_V3 && <HeadMark />}');
    const ready = page.indexOf('onLanguageChange={changeLanguage} withBar>');
    expect(ready).toBeGreaterThan(0);
    expect(page.indexOf('<HeadMark')).toBeGreaterThan(ready);
    expect(page.indexOf('<HeadMark')).toBeLessThan(page.indexOf('className="tour-detail-breadcrumb"'));
  });
});
