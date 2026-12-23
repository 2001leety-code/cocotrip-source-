// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PageHead } from '@/components/page-head/PageHead';
import { HeroFilm } from '@/sections/home/v3/HeroFilm';
import { HOME_V3_COPY } from '@/sections/home/v3/homeV3Copy';

void React;

vi.mock('@/components/WishlistButton', () => ({ WishlistToggle: () => null }));
vi.mock('@/hooks/useTourRatingAggregates', () => ({ useTourRatingAggregates: () => ({}) }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('@/lib/firebase-auth.js', () => ({ auth: { currentUser: null } }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));
vi.mock('@/lib/analytics', () => ({ trackEvent: () => {} }));
vi.mock('@/lib/affiliateTracking', () => ({ observeAffiliateImpression: () => () => {}, trackAffiliateClick: () => {} }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: {}, changeLanguage: () => {} }) }));

const root = document.documentElement;
const photo = { src: '/x.jpg', width: 3, height: 2, focus390: '40% 45%', focus1280: '50% 45%', kogl: true };
let report: (visible: boolean) => void;
const disconnect = vi.fn();

beforeEach(() => {
  disconnect.mockClear();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      report = (visible) => cb([{ isIntersecting: visible }]);
    }
    observe() {}
    unobserve() {}
    disconnect() { disconnect(); }
  });
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete (window as { __PRERENDER_INJECTED?: boolean }).__PRERENDER_INJECTED;
});

describe('PageHead: header mark', () => {
  it('follows the head, never sets the film mark, and leaves nothing behind', () => {
    const { unmount } = render(<PageHead language="en" photo={photo}><h1>Title</h1></PageHead>);
    act(() => report(true));
    expect(root.hasAttribute('data-hero-top')).toBe(true);
    expect(root.hasAttribute('data-hero-inview')).toBe(false);
    act(() => report(false));
    expect(root.hasAttribute('data-hero-top')).toBe(false);
    act(() => report(true));
    unmount();
    expect(root.hasAttribute('data-hero-top')).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('is already set before the observer answers', () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: 120 } as DOMRect);
    render(<PageHead language="en"><h1>Title</h1></PageHead>);
    expect(root.hasAttribute('data-hero-top')).toBe(true);
    rect.mockRestore();
  });

  it('marks before it measures, so the browser works the page out once; after a scrolled static page it does not mark first', () => {
    const seen: boolean[] = [];
    let bottom = 120;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => {
      seen.push(root.hasAttribute('data-hero-top'));
      return { bottom } as DOMRect;
    });
    const first = render(<PageHead language="en"><h1>Title</h1></PageHead>);
    expect(seen[0]).toBe(true);
    first.unmount();
    (window as { __heroScrolled?: boolean }).__heroScrolled = true;
    bottom = -900;
    seen.length = 0;
    const scrolled = render(<PageHead language="en"><h1>Title</h1></PageHead>);
    expect(seen[0]).toBe(false);
    expect(root.hasAttribute('data-hero-top')).toBe(false);
    expect('__heroScrolled' in window).toBe(false); // asked once: the next page starts at its top
    scrolled.unmount();
    rect.mockRestore();
  });

  it('a browser without IntersectionObserver loses the marks the static page brought, on the home too', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    root.setAttribute('data-hero-top', '');
    root.setAttribute('data-hero-inview', '');
    const home = render(<MemoryRouter><HeroFilm copy={HOME_V3_COPY.en} overlay /></MemoryRouter>);
    expect([root.hasAttribute('data-hero-top'), root.hasAttribute('data-hero-inview')]).toEqual([false, false]);
    home.unmount();
  });

  it('stays off without overlay and while prerendering', () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: 120 } as DOMRect);
    root.setAttribute('data-hero-top', ''); // brought by the static page
    const { container, unmount } = render(<PageHead language="en" overlay={false}><h1>Title</h1></PageHead>);
    expect(root.hasAttribute('data-hero-top')).toBe(false);
    expect(container.querySelector('.page-head--overlay')).toBeNull();
    unmount();
    (window as { __PRERENDER_INJECTED?: boolean }).__PRERENDER_INJECTED = true;
    render(<PageHead language="en"><h1>Title</h1></PageHead>);
    expect(root.hasAttribute('data-hero-top')).toBe(false);
    rect.mockRestore();
  });
});

describe('PageHead: photo and credit', () => {
  it('draws the photo first in line with its credit right under the head', () => {
    const { container } = render(<PageHead language="en" photo={photo} aside={<aside>Side</aside>}><h1>Title</h1></PageHead>);
    const img = container.querySelector('img.ph-photo') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/x.jpg');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(container.querySelector('.page-head')?.nextElementSibling?.querySelector('[data-photo-credit]')).not.toBeNull();
    expect(container.querySelector('.ph-inner > aside')?.textContent).toBe('Side');
  });

  it('needs neither photo nor credit', () => {
    const { container } = render(<PageHead language="en"><h1>Title</h1></PageHead>);
    expect(container.querySelector('img, [data-photo-credit]')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('Title');
  });
});

describe('tour list head', () => {
  const tours = async (env: string) => {
    vi.resetModules();
    vi.stubEnv('VITE_FEATURE_HOME_V3', env);
    const { default: ToursPage } = await import('@/pages/ToursPage');
    return render(<MemoryRouter initialEntries={['/tours']}><ToursPage /></MemoryRouter>).container;
  };
  const emptyTiles = (el: HTMLElement) => [...el.querySelectorAll('.tours-catalog-region-card')]
    .filter((card) => !card.querySelector('img')).map((card) => card.querySelector('strong')?.textContent);

  it('flag off: the masthead of today, no page head, the notes above the list', async () => {
    const el = await tours('');
    expect(el.querySelector('.tours-catalog-masthead')).not.toBeNull();
    expect(el.querySelector('.page-head, .tours-catalog-notes')).toBeNull();
    expect(emptyTiles(el)).toEqual(['DMZ', 'Ganghwa', 'Chuncheon', 'Seoraksan & Sokcho', 'Suwon', 'Gapyeong', 'Multi-City']);
  }, 30_000);

  it('flag on: photo head without clouds, notes after the first card, a photo on every region that has one', async () => {
    const off = await tours('');
    const text = (el: HTMLElement, s: string) => el.querySelector(s)?.textContent;
    const before = [text(off, 'h1'), off.querySelectorAll('.tour-catalog-card').length];
    cleanup();
    const el = await tours('true');
    expect([text(el, '.page-head h1'), el.querySelectorAll('.tour-catalog-card').length]).toEqual(before);
    expect(el.querySelector('.tours-catalog-masthead, [class*="cloud"]')).toBeNull();
    expect(el.querySelector('.tours-catalog-grid')?.children[1].className).toContain('tours-catalog-notes');
    expect(emptyTiles(el)).toEqual(['Gapyeong']); // 겨울 코스뿐인데 맞는 진짜 사진이 없다(운영자 2026-12-23: 사진 없이)
  }, 30_000);
});
