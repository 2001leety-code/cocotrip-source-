// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { REGION_IDS, regionPath } from '../../src/data/regions';
import { HOME_V3_COPY } from '../../src/sections/home/v3/homeV3Copy';
import { FilmLayer } from '../../src/sections/home/v3/FilmLayer';
import en from '../../src/i18n/locales/en.json';

/**
 * The whole home with the new look on: what region-inbound-links, home-next-trip-account-switch,
 * mobile-first-paint and public-accessibility-controls lock for the live home.
 */
vi.stubGlobal('React', React);
const trip = vi.hoisted(() => ({ value: null as null | { title: string; dday: number } }));
vi.mock('@/lib/homeV3Flag', () => ({ HOME_V3: true }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: () => {} }) }));
vi.mock('../../src/sections/home/useNextTrip', () => ({ useNextTrip: () => trip.value }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));

const { HomeEditorial } = await import('../../src/sections/home');
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;

let readyState: DocumentReadyState;
let connection: { saveData?: boolean; effectiveType?: string };
let reduced: boolean;
beforeEach(() => {
  trip.value = null;
  readyState = 'complete';
  connection = { effectiveType: '4g' };
  reduced = false;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduced-motion'), media: query, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState });
  Object.defineProperty(navigator, 'connection', { configurable: true, get: () => connection });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, 'readyState');
  Reflect.deleteProperty(navigator, 'connection');
});

const home = async () => {
  const { container } = render(<MemoryRouter><React.Suspense fallback={null}><HomeEditorial /></React.Suspense></MemoryRouter>);
  await screen.findByRole('heading', { level: 1 }, { timeout: 15000 });
  return container;
};

describe('the new home keeps what the live home promises', () => {
  it('links every region page and holds the #regions landing', async () => {
    const container = await home();
    const links = [...container.querySelectorAll('#regions a[href^="/region/"]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(REGION_IDS.map(regionPath));
  }, 20000);

  it('shows the next trip of the hook above the film, and nothing when there is none', async () => {
    trip.value = { title: 'Busan, 3 days', dday: 4 };
    const container = await home();
    const strip = screen.getByRole('link', { name: /Busan, 3 days/ });
    expect(strip.getAttribute('href')).toBe('/my-plans');
    expect(strip.compareDocumentPosition(container.querySelector('.v3-hero')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    trip.value = null;
    expect((await home()).textContent).not.toContain('Busan, 3 days');
  }, 20000);
});

describe('film of the first screen', () => {
  const film = (lang: (typeof LANGS)[number] = 'en') => {
    const { play, pause } = HOME_V3_COPY[lang].hero.video;
    return render(<FilmLayer playLabel={play} pauseLabel={pause} />).container;
  };

  it('waits for the page load, then mounts with a button', () => {
    readyState = 'loading';
    const container = film();
    expect(container.querySelector('video, button')).toBeNull();
    act(() => {
      readyState = 'complete';
      window.dispatchEvent(new Event('load'));
    });
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/home-v3/CocoTrip-A.mp4');
    expect(container.querySelector('button')).not.toBeNull();
  });

  it.each([['slow line', { effectiveType: '3g' }, false], ['data saver', { saveData: true, effectiveType: '4g' }, false], ['reduced motion', { effectiveType: '4g' }, true]] as const)('stays a picture: %s', (_, line, still) => {
    connection = line;
    reduced = still;
    expect(film().querySelector('video, button')).toBeNull();
  });

  it.each(LANGS)('%s: the button has a spoken name', (lang) => {
    const name = film(lang).querySelector('button')?.getAttribute('aria-label') || '';
    expect(name).toBe(HOME_V3_COPY[lang].hero.video.play);
    expect(name.trim().length).toBeGreaterThan(1);
  });
});
