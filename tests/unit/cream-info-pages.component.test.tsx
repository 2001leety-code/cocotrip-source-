// @vitest-environment jsdom
/**
 * Information pages in cream (package A). The cream look may only move wrappers and heads:
 * the legal wording, the links and the consent steps must be the ones the switch-off page has.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import About from '../../src/pages/About';
import AccountDeletion from '../../src/pages/AccountDeletion';
import LinksPage from '../../src/pages/LinksPage';
import NotFoundPage from '../../src/pages/NotFoundPage';
import Privacy from '../../src/pages/Privacy';
import { PRIVACY_EFFECTIVE_DATE } from '../../src/pages/privacyVersions';
import Terms from '../../src/pages/Terms';
import TravelTerms from '../../src/pages/TravelTerms';
import WhatsAppSupportPage from '../../src/pages/WhatsAppSupportPage';
import { whatsappSupportPage } from '../../src/lib/whatsappSupportCopy';
import { translations } from '../../src/i18n';
void React;

type Lang = 'ko' | 'en' | 'ja' | 'zh';
const state = vi.hoisted(() => ({ on: true, language: 'en' as Lang, languages: ['en', 'ko', 'ja', 'zh'], changeLanguage: vi.fn() }));
vi.mock('@/lib/homeV3Flag', () => ({ get HOME_V3() { return state.on; } }));
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: state.language, languages: state.languages, changeLanguage: state.changeLanguage, t: translations[state.language] }),
}));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/CookieSettings', () => ({ CookieSettings: ({ className }: { className?: string }) => <button type="button" className={className}>cookie</button> }));

beforeEach(() => {
  state.on = true; state.language = 'en'; state.changeLanguage.mockReset();
  // The switch-off /links draws SkyLayer, which asks for reduced motion on mount.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const draw = (Page: () => React.JSX.Element, url: string) => render(<MemoryRouter initialEntries={[url]}><Page /></MemoryRouter>);
const text = (el: Element) => (el.textContent || '').replace(/\s+/g, ' ').trim();
/** Everything the reader can read in the articles and the list of them, plus every link of the page. */
function legalFingerprint() {
  return {
    articles: [...document.querySelectorAll('[id^="article-"]')].map((a) => `${a.id}|${text(a)}`),
    previous: [...document.querySelectorAll('details')].map((d) => `${d.id}|${text(d)}`),
    toc: [...document.querySelectorAll('nav a')].map((a) => `${a.getAttribute('href')}|${text(a)}`),
    title: [...document.querySelectorAll('h1')].map(text),
    links: [...document.body.querySelectorAll('[href]')].map((a) => a.getAttribute('href')),
  };
}
function both(Page: () => React.JSX.Element, url: string) {
  state.on = false;
  const off = draw(Page, url);
  const before = legalFingerprint();
  const offHtml = document.body.innerHTML;
  off.unmount();
  state.on = true;
  draw(Page, url);
  return { before, after: legalFingerprint(), offHtml };
}

describe('legal pages: the same words with the switch on and off', () => {
  const PAGES = [['terms', Terms, '/terms'], ['travel-terms', TravelTerms, '/travel-terms'], ['privacy', Privacy, '/privacy']] as const;
  for (const [name, Page, url] of PAGES) {
    it.each(['en', 'ja', 'zh', 'ko'] as const)(`${name}: articles, list and links in %s`, (lang) => {
      state.language = lang;
      const { before, after } = both(Page, url);
      expect(before.articles.length).toBeGreaterThanOrEqual(4);
      expect(after).toEqual(before);
      expect(after.title).toHaveLength(1);
    });
  }

  it('privacy: the notice and the older version follow the date switch on both sides', () => {
    const START = new Date(`${PRIVACY_EFFECTIVE_DATE}T00:00:00+09:00`).getTime();
    for (const [when, pending] of [[START - 60_000, true], [START + 60_000, false]] as const) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(when));
      const { before, after } = both(Privacy, '/privacy');
      expect(!!document.querySelector('[role="note"]')).toBe(pending);
      expect(after).toEqual(before);
      expect(after.previous[0].startsWith('privacy-previous|')).toBe(true);
      cleanup();
      vi.useRealTimers();
    }
  });
});

describe('cream wrappers', () => {
  it('draws a head (one h1, no night band) with the switch on and today\'s markup with it off', () => {
    state.on = true;
    draw(Terms, '/terms');
    expect(document.querySelector('header.page-head')).toBeTruthy();
    expect(document.querySelector('main.home-dope')).toBeNull();
    expect(document.querySelector('[class*="bg-[#0a0b14]"]')).toBeNull();
    cleanup();
    state.on = false;
    draw(Terms, '/terms');
    expect(document.querySelector('header.page-head')).toBeNull();
    expect(document.querySelector('main.home-dope')).toBeTruthy();
  });

  it('about and account-deletion keep their night-sheet classes only with the switch off', () => {
    for (const [Page, url, night] of [[About, '/about', 'customer-about'], [AccountDeletion, '/account-deletion', 'customer-account-deletion']] as const) {
      state.on = true;
      draw(Page, url);
      expect(document.querySelectorAll('h1')).toHaveLength(1);
      expect(document.querySelector('header.page-head')).toBeTruthy();
      expect(document.querySelector(`.${night}`)).toBeNull();
      cleanup();
      state.on = false;
      draw(Page, url);
      expect(document.querySelector(`.${night}`)).toBeTruthy();
      expect(document.querySelector('header.page-head')).toBeNull();
      cleanup();
    }
  });

  it('404: no night class in cream, still noindex-ready markup with three recovery links, also for /administration', () => {
    for (const url of ['/no-such-page', '/administration']) {
      state.on = true;
      draw(NotFoundPage, url);
      expect(document.querySelectorAll('h1')).toHaveLength(1);
      expect(document.querySelector('.ec-night, .not-found-editorial--app')).toBeNull();
      expect(document.querySelectorAll('[data-recovery-link]')).toHaveLength(3);
      cleanup();
    }
    state.on = false;
    draw(NotFoundPage, '/no-such-page');
    expect(document.querySelector('main.ec-night.not-found-editorial--app')).toBeTruthy();
  });
});

describe('/links', () => {
  it.each(['/links', '/links?utm_source=instagram'])('every link and tracking parameter is the same in cream (%s)', (url) => {
    const { before, after } = both(LinksPage, url);
    // The photo credit under the head (KOGL licence) is the one link the cream page adds.
    expect([...new Set(after.links.filter((h) => !h?.includes('visitkorea.or.kr')))].sort()).toEqual([...new Set(before.links)].sort());
    expect(after.links.filter((h) => h?.includes('visitkorea.or.kr'))).toHaveLength(1);
    expect(before.links).toContain('mailto:cocotripkr@gmail.com');
    expect(after.title).toHaveLength(1);
  });
});

describe('/whatsapp-support in cream', () => {
  it('keeps the consent before the link, clears it when the language changes, and the folded text is in the page', () => {
    const { copy } = whatsappSupportPage('en');
    draw(WhatsAppSupportPage, '/whatsapp-support');
    expect(document.querySelector('header.page-head')).toBeTruthy();
    const link = screen.getByRole('link', { name: copy.open });
    expect(link.hasAttribute('href')).toBe(false);
    expect(link.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(copy.transport)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(link.getAttribute('href')).toContain('wa.me/');
    expect(link.getAttribute('aria-disabled')).toBe('false');
    // The page's own picker stays visible (no site header on this page).
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ja' } });
    expect(state.changeLanguage).toHaveBeenCalledWith('ja');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(link.hasAttribute('href')).toBe(false);
  });
});
