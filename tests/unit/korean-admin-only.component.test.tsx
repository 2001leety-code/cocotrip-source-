// @vitest-environment jsdom
/**
 * Korean is the admin's language (owner's decision, 2026-12-20). Rules: src/lib/languageAccess.ts.
 *
 * The real provider, router and browser storage run here; only Firebase's answer is played by the test. The mark's key
 * is written out on purpose: it is what a browser keeps, so renaming it must fail here.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useEffect, useState } from 'react';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type User = { email: string | null } | null;
const fake = vi.hoisted(() => ({
  track: vi.fn(),
  answers: [] as ((user: { email: string | null } | null) => void)[],
  errors: [] as ((error: Error) => void)[],
  unsubscribed: 0,
}));

vi.mock('@/lib/posthog', () => ({ track: fake.track }));
vi.mock('firebase/auth', () => ({
  signOut: vi.fn(),
  onAuthStateChanged: (_auth: unknown, next: (user: User) => void, error: (e: Error) => void) => {
    fake.answers.push(next);
    fake.errors.push(error);
    return () => { fake.unsubscribed += 1; };
  },
}));
vi.mock('@/lib/firebase-auth', () => ({ auth: {}, signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('@/hooks/useChatSession', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/hooks/useChatSession')>(),
  useChatSession: () => ({
    user: null, messages: [], loading: false, sendMessage: vi.fn(), quickShown: false,
    sessionId: 'fixture', guestQuestionCount: 0, guestGated: false,
  }),
}));
vi.mock('@/components/LoyaltyBadge', () => ({ LoyaltyBadge: () => null }));
vi.mock('@/components/WishlistButton', () => ({ WishlistPanel: () => null }));
vi.mock('@/components/CartButton', () => ({ CartPanel: () => null }));
vi.mock('@/components/PwaInstallButton', () => ({ PwaInstallButton: () => null }));
vi.mock('@/lib/sentry', () => ({ captureException: vi.fn() }));

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RouteLanguageProvider } from '@/components/RouteLanguageProvider';
import { useLanguage } from '@/hooks/useLanguage';
import { loadLocale, type Language } from '@/i18n';
import AssistantPage from '@/pages/AssistantPage';
import CommunityPage from '@/pages/CommunityPage';
import WhatsAppSupportPage from '@/pages/WhatsAppSupportPage';
import { Header } from '@/sections/Header';
import notFoundHandler from '../../api/not-found.js';

const SAVED = 'cocotrip_lang';
const MARK = 'cocotrip_admin_confirmed';
const OWNER = 'owner@example.com';
const HANGUL = /[가-힣]/;
const GUEST_MENU = 'en,ja,zh';
const FULL_MENU = 'en,ko,ja,zh';
const LANGUAGES: Language[] = ['en', 'ko', 'ja', 'zh'];
const LINKS = ['/tours', '/privacy', '/terms', '/mood', '/admin'];

let mounts = 0;
let drawn: { path: string; language: string; text: string }[] = [];

function Probe() {
  const { language, languages, t, changeLanguage } = useLanguage();
  const { pathname } = useLocation();
  const [draft, setDraft] = useState('');
  useEffect(() => { mounts += 1; }, []);
  drawn.push({ path: pathname, language, text: t.nav.tours });
  return (
    <main>
      <output data-testid="language">{language}</output>
      <output data-testid="menu">{languages?.join(',')}</output>
      <output data-testid="text">{t.nav.tours}</output>
      <input aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      {LANGUAGES.map((l) => <button key={l} type="button" onClick={() => changeLanguage(l)}>{l}</button>)}
      {LINKS.map((to) => <Link key={to} to={to}>{to}</Link>)}
    </main>
  );
}

function open(url: string, element: React.ReactNode = <Probe />) {
  cleanup();
  window.history.replaceState(null, '', url);
  return render(<BrowserRouter><RouteLanguageProvider>{element}</RouteLanguageProvider></BrowserRouter>);
}
const language = () => screen.getByTestId('language').textContent;
const menu = () => screen.getByTestId('menu').textContent;
const pick = (l: Language) => fireEvent.click(screen.getByRole('button', { name: l }));
const go = (to: string) => fireEvent.click(screen.getByRole('link', { name: to }));
const saved = () => window.localStorage.getItem(SAVED);
const mark = () => window.localStorage.getItem(MARK);
const firebaseAnswers = (user: User) => act(() => fake.answers[fake.answers.length - 1](user));
const otherTabSaves = (key: string, value: string) => act(() => {
  window.localStorage.setItem(key, value);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: window.localStorage }));
});
const browserSpeaks = (value: string) =>
  Object.defineProperty(window.navigator, 'languages', { configurable: true, value: [value] });

beforeAll(async () => { await Promise.all(LANGUAGES.map(loadLocale)); });
beforeEach(() => {
  window.localStorage.clear();
  fake.track.mockClear();
  fake.answers.length = 0;
  fake.errors.length = 0;
  fake.unsubscribed = 0;
  mounts = 0;
  drawn = [];
  browserSpeaks('en-US');
  vi.stubEnv('VITE_ADMIN_EMAILS', OWNER);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { posts: [] } }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('a guest page has no Korean', () => {
  it.each([['en-US', 'en'], ['ja-JP', 'ja'], ['zh-CN', 'zh'], ['ko-KR', 'en']])(
    'an old saved ko is ignored, not deleted: %s browser → %s from the first drawing', (browser, expected) => {
      window.localStorage.setItem(SAVED, 'ko');
      browserSpeaks(browser);
      open('/tours');
      expect(language()).toBe(expected);
      expect(menu()).toBe(GUEST_MENU);
      expect(document.documentElement.lang).toBe(expected);
      expect(saved()).toBe('ko');
      expect(drawn.filter((d) => d.language === 'ko' || HANGUL.test(d.text))).toEqual([]);
    });

  it.each(['ko', 'KO'])('?lang=%s is ignored and not saved', (value) => {
    window.localStorage.setItem(SAVED, 'ja');
    open(`/tours?lang=${value}`);
    expect(language()).toBe('ja');
    expect(saved()).toBe('ja');
  });

  it('?lang=ko with nothing saved saves nothing', () => {
    open('/?lang=ko');
    expect(language()).toBe('en');
    expect(saved()).toBeNull();
  });

  it('another tab that saves ko does not turn this page Korean; ja still follows', () => {
    window.localStorage.setItem(SAVED, 'zh');
    open('/tours');
    otherTabSaves(SAVED, 'ko');
    expect(language()).toBe('zh');
    otherTabSaves(SAVED, 'ja');
    expect(language()).toBe('ja');
  });

  it('a change asked for in code is refused: nothing shown, saved or counted', () => {
    open('/tours');
    pick('ko');
    expect(language()).toBe('en');
    expect(saved()).toBeNull();
    expect(fake.track).not.toHaveBeenCalled();
  });

  it.each(['/', '/moody', '/administrator', '/whatsapp-support', '/privacy/x', '/termsofuse', '/no-such-page'])(
    '%s is a guest page', (path) => {
      window.localStorage.setItem(SAVED, 'ko');
      open(path);
      expect(language()).toBe('en');
      expect(menu()).toBe(GUEST_MENU);
    });

  it.each(['/mood', '/mood/', '/mood/dev-ui', '/privacy', '/privacy/', '/Terms', '/travel-terms', '/account-deletion'])(
    '%s may be read in Korean, with the menu in its old order', (path) => {
      window.localStorage.setItem(SAVED, 'ko');
      open(path);
      expect(language()).toBe('ko');
      expect(menu()).toBe(FULL_MENU);
      expect(document.documentElement.lang).toBe('ko');
    });
});

describe('policy pages', () => {
  it('?lang=ko opens in Korean and is not saved', () => {
    window.localStorage.setItem(SAVED, 'ja');
    open('/privacy?lang=ko');
    expect(language()).toBe('ko');
    expect(saved()).toBe('ja');
    open('/privacy');
    expect(language()).toBe('ja');
  });

  it('Korean picked there lasts for the policy pages only, and the app is not rebuilt on the way', async () => {
    window.localStorage.setItem(SAVED, 'ja');
    open('/tours');
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'half-filled form' } });

    go('/privacy');
    expect(menu()).toBe(FULL_MENU);
    expect(language()).toBe('ja');
    pick('ko');
    await waitFor(() => expect(screen.getByTestId('text').textContent).toMatch(HANGUL));
    expect(language()).toBe('ko');
    expect(saved()).toBe('ja');

    go('/terms');
    expect(language()).toBe('ko');

    go('/tours');
    expect(language()).toBe('ja');
    expect(menu()).toBe(GUEST_MENU);
    expect(document.documentElement.lang).toBe('ja');
    expect(saved()).toBe('ja');
    // Not even one drawing of the guest page carried Korean.
    expect(drawn.some((d) => d.path === '/terms' && HANGUL.test(d.text))).toBe(true);
    expect(drawn.filter((d) => d.path === '/tours' && (d.language === 'ko' || HANGUL.test(d.text)))).toEqual([]);

    go('/privacy');
    expect(language()).toBe('ja');

    expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('half-filled form');
    expect(mounts).toBe(1);
    // Only the person's own change is counted, not the page's way back.
    expect(fake.track).toHaveBeenCalledExactlyOnceWith('language_switched', { from: 'ja', to: 'ko' });
  });
});

describe('/mood keeps Korean as before', () => {
  it('Korean picked there is saved, hidden on a guest page, and back on /mood', () => {
    open('/mood');
    pick('ko');
    expect(saved()).toBe('ko');
    go('/tours');
    expect(language()).toBe('en');
    expect(saved()).toBe('ko');
    go('/mood');
    expect(language()).toBe('ko');
  });

  it('?lang=ko is saved, and another tab is followed', () => {
    open('/mood?lang=ko');
    expect(language()).toBe('ko');
    expect(saved()).toBe('ko');
    pick('en');
    otherTabSaves(SAVED, 'ko');
    expect(language()).toBe('ko');
  });
});

describe('the admin mark', () => {
  it('is written when Firebase confirms the admin, and the open page turns Korean at once', () => {
    window.localStorage.setItem(SAVED, 'ko');
    open('/tours');
    expect(language()).toBe('en');
    expect(mark()).toBeNull();
    firebaseAnswers({ email: OWNER.toUpperCase() });
    expect(mark()).toBe('1');
    expect(language()).toBe('ko');
    expect(menu()).toBe(FULL_MENU);
  });

  it.each<[string, User]>([
    ['signed out', null], ['another member', { email: 'guest@example.com' }], ['a member without e-mail', { email: null }],
  ])('is removed at once when Firebase answers: %s', (_label, user) => {
    window.localStorage.setItem(SAVED, 'ko');
    window.localStorage.setItem(MARK, '1');
    open('/tours');
    expect(language()).toBe('ko');
    firebaseAnswers(user);
    expect(mark()).toBeNull();
    expect(language()).toBe('en');
    expect(menu()).toBe(GUEST_MENU);
    expect(document.documentElement.lang).toBe('en');
    expect(saved()).toBe('ko');
  });

  it('is left alone while Firebase is loading and when it fails: Korean from the first drawing', () => {
    window.localStorage.setItem(SAVED, 'ko');
    window.localStorage.setItem(MARK, '1');
    open('/tours');
    expect(drawn[0].language).toBe('ko');
    expect(mark()).toBe('1');
    act(() => fake.errors[0](new Error('offline')));
    expect(mark()).toBe('1');
    expect(language()).toBe('ko');
  });

  it('never appears in a guest browser', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    open('/tours');
    firebaseAnswers(null);
    firebaseAnswers({ email: 'guest@example.com' });
    expect(mark()).toBeNull();
    expect(write.mock.calls.filter(([key]) => key === MARK)).toEqual([]);
    write.mockRestore();
  });

  it('lets the admin pick Korean on a guest page as today: saved and counted once', () => {
    window.localStorage.setItem(MARK, '1');
    open('/tours');
    pick('ko');
    expect(language()).toBe('ko');
    expect(saved()).toBe('ko');
    expect(fake.track).toHaveBeenCalledExactlyOnceWith('language_switched', { from: 'en', to: 'ko' });
    open('/tours?lang=ja');
    open('/tours?lang=ko');
    expect(language()).toBe('ko');
    expect(saved()).toBe('ko');
  });

  it('signing out in another tab turns this page at once', () => {
    window.localStorage.setItem(SAVED, 'ko');
    window.localStorage.setItem(MARK, '1');
    open('/tours');
    expect(language()).toBe('ko');
    act(() => {
      window.localStorage.removeItem(MARK);
      window.dispatchEvent(new StorageEvent('storage', { key: MARK, newValue: null }));
    });
    expect(language()).toBe('en');
  });

  it('one listener for the whole app, kept while moving between customer and admin screens', () => {
    const view = open('/tours');
    go('/admin');
    expect(language()).toBe('ko');
    go('/tours');
    expect(language()).toBe('en');
    expect(fake.answers).toHaveLength(1);
    expect(fake.unsubscribed).toBe(0);
    view.unmount();
    expect(fake.unsubscribed).toBe(1);
  });
});

function HeaderWithLanguage() {
  const { language: shown, t, changeLanguage } = useLanguage();
  return <Header language={shown} t={t} onLanguageChange={changeLanguage} />;
}

describe('language menus', () => {
  const korean = () => document.body.textContent?.includes('한국어');

  it.each([[false, ['English', '日本語', '中文']], [true, ['한국어', 'English', '日本語', '中文']]] as const)(
    'Header (admin: %s)', async (admin, expected) => {
      if (admin) window.localStorage.setItem(MARK, '1');
      open('/tours', <HeaderWithLanguage />);
      screen.getByRole('button', { name: /^EN · / }).focus();
      await userEvent.setup().keyboard('{Enter}');
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(expected);
    });

  it.each([[false, ['EN', '日本語', '中文']], [true, ['EN', '한국어', '日本語', '中文']]] as const)(
    'Assistant (admin: %s)', (admin, expected) => {
      if (admin) window.localStorage.setItem(MARK, '1');
      open('/assistant?__fixture=guest-gated', <AssistantPage />);
      const group = screen.getByRole('group', { name: 'Choose language' });
      expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(expected);
    });

  it.each([[false, ['ja', 'zh', 'en']], [true, ['ko', 'ja', 'zh', 'en']]] as const)(
    'Community button goes round (admin: %s)', async (admin, expected) => {
      if (admin) window.localStorage.setItem(MARK, '1');
      open('/community', <><CommunityPage /><Probe /></>);
      const seen = [];
      for (let i = 0; i < expected.length; i += 1) {
        fireEvent.click(document.querySelector('.community-language-button')!);
        seen.push(language());
      }
      expect(seen).toEqual(expected);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
    });

  it.each([[false, ['en', 'ja', 'zh']], [true, ['ko', 'en', 'ja', 'zh']]] as const)(
    'WhatsApp support (admin: %s)', (admin, expected) => {
      if (admin) window.localStorage.setItem(MARK, '1');
      open('/whatsapp-support', <WhatsAppSupportPage />);
      expect([...document.querySelectorAll('option')].map((o) => o.value)).toEqual(expected);
      expect(korean()).toBe(admin);
    });
});

describe('outside the provider', () => {
  function Broken(): never { throw new Error('broken on purpose'); }

  it.each([['/tours', false], ['/privacy', true], ['/mood', true]])('the error screen on %s is Korean: %s', (path, korean) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.localStorage.setItem(SAVED, 'ko');
    window.history.replaceState(null, '', path);
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(HANGUL.test(document.body.textContent || '')).toBe(korean);
    quiet.mockRestore();
  });

  it.each([['ja-JP,ja;q=0.9', 'ja'], ['ko-KR,ko;q=0.9', 'en'], ['', 'en']])(
    'the server 404 has no Korean: ?lang=ko with Accept-Language "%s" → %s', (accept, expected) => {
      const sent = { headers: {} as Record<string, string>, body: '' };
      notFoundHandler({ method: 'GET', query: { lang: 'ko' }, headers: { 'accept-language': accept } }, {
        writeHead: (_status: number, headers: Record<string, string>) => { sent.headers = headers; },
        end: (body = '') => { sent.body = body; },
      });
      expect(sent.headers['Content-Language']).toBe(expected);
      expect(sent.body).toContain(`<html lang="${expected}">`);
      expect(sent.body).not.toMatch(HANGUL);
      expect([...sent.body.matchAll(/href="\?lang=(\w+)"/g)].map((m) => m[1])).toEqual(['en', 'ja', 'zh']);
    });
});
