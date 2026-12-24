// @vitest-environment jsdom
/**
 * Cream account pages (package C1): sign-in wall, phone window, /mypage, /my-plans, /s/:id, and the
 * header badge. What the pages do is the same in both looks; these follow the traveller through the
 * cream one with made-up answers and check that the switch off still draws today's markup.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../src/i18n';

void React;

type Doc = { id: string; data: () => Record<string, unknown> };
const s = vi.hoisted(() => ({
  on: true,
  user: null as null | { uid: string; displayName: string; email: string; photoURL: string | null },
  authLoading: false,
  accountLoading: false,
  itineraries: [] as unknown[],
  wishlist: [] as unknown[],
  next: null as null | ((snap: { docs: Doc[] }) => void),
  getDocs: vi.fn(),
  deleteItinerary: vi.fn(),
  authFetch: vi.fn(),
  auth: {
    handleRedirectResult: vi.fn(), signInWithGoogle: vi.fn(), signInWithLine: vi.fn(),
    setUpRecaptchaVerifier: vi.fn(), signInWithPhone: vi.fn(), verifyPhoneCode: vi.fn(),
  },
}));
const TRAVELLER = { uid: 'made-up', displayName: 'Coco Traveler', email: 'traveler@example.com', photoURL: null };

vi.mock('../../src/lib/homeV3Flag', () => ({ get HOME_V3() { return s.on; } }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: s.user, loading: s.authLoading }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', changeLanguage: vi.fn(), t: translations.en }) }));
vi.mock('../../src/hooks/useLoyalty', () => ({
  useLoyalty: () => ({
    loyalty: { tier: 'Gold', tripCoins: 1450, totalSpentUSD: 840, bookingCount: 3, earnRate: 0.02 },
    coupons: [], activeCoupons: [], pointHistory: [], loading: s.accountLoading, coinsToUSD: (c: number) => (c * 0.01).toFixed(2),
  }),
}));
vi.mock('../../src/hooks/useWishlist', () => ({ useWishlist: () => ({ items: s.wishlist, loading: false }) }));
vi.mock('../../src/hooks/useItinerary', () => ({ useItinerary: () => ({ itineraries: s.itineraries, loading: false, deleteItinerary: s.deleteItinerary }) }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/sections/Header', () => ({ Header: () => <header data-testid="header" /> }));
vi.mock('../../src/sections/Footer', () => ({ Footer: () => <footer /> }));
vi.mock('../../src/components/MyBookingsTab', () => ({ MyBookingsTab: () => <div data-testid="bookings" /> }));
vi.mock('../../src/pages/PlannerPage/components/courseBuilder/CourseMiniMap', () => ({ CourseMiniMap: () => <div data-testid="map" /> }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('../../src/lib/firebase-auth.js', () => s.auth);
vi.mock('../../src/lib/authFetch', () => ({ authFetch: s.authFetch }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), query: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), startAfter: vi.fn(),
  onSnapshot: (_q: unknown, next: typeof s.next) => { s.next = next; return vi.fn(); },
  getDocs: (...args: unknown[]) => s.getDocs(...args),
}));

import { AuthRequired } from '../../src/components/AuthRequired';
import { LoyaltyBadge } from '../../src/components/LoyaltyBadge';
import MyPage from '../../src/pages/MyPage';
import MyPlansPage from '../../src/pages/MyPlansPage';
import SharedCoursePage from '../../src/pages/SharedCoursePage';

const Here = () => <output data-testid="here">{useLocation().pathname + useLocation().search}</output>;
function open(path: string) {
  window.history.replaceState({}, '', path); // the sign-in wall and the header badge read the address bar
  const tree = () => (
    <MemoryRouter initialEntries={[path]}>
      <Here />
      <Routes>
        <Route path="/mypage" element={<AuthRequired><MyPage /></AuthRequired>} />
        <Route path="/my-plans" element={<AuthRequired><MyPlansPage /></AuthRequired>} />
        <Route path="/admin/made-up" element={<AuthRequired><p>admin</p></AuthRequired>} />
        <Route path="/s/:id" element={<SharedCoursePage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(tree());
  return { ...view, again: () => view.rerender(tree()), head: () => view.container.querySelector<HTMLElement>('.page-head') };
}
const reply = (status: number, body: unknown) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
const stop = (title: string) => ({ id: title, title, time: '09:00', category: 'sight', memo: '' });

beforeEach(() => {
  Object.assign(s, { on: true, user: null, authLoading: false, accountLoading: false, itineraries: [], wishlist: [], next: null });
  s.getDocs.mockReset().mockResolvedValue({ forEach: () => {}, docs: [] });
  s.deleteItinerary.mockReset();
  s.authFetch.mockReset().mockResolvedValue({ json: async () => ({ reviews: [] }) });
  Object.values(s.auth).forEach((fn) => fn.mockReset());
  s.auth.handleRedirectResult.mockResolvedValue(null);
  s.auth.setUpRecaptchaVerifier.mockReturnValue({ clear: vi.fn() });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in tests'); }));
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('sign-in wall in cream', () => {
  it('puts the words on the photo, the buttons on a card outside it, and keeps one h1', async () => {
    const view = open('/mypage');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible();
    expect(view.container.querySelectorAll('h1')).toHaveLength(1);
    const card = view.container.querySelector('.auth-required-card')!;
    expect(view.head()).not.toBeNull();
    expect(view.head()!.contains(card)).toBe(false);
    expect(view.head()!.className).not.toContain('overlay'); // no site header on this screen
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(3);
  });

  it('waits on the named busy screen, then goes on to the page once the visitor is known', async () => {
    s.authLoading = true;
    const view = open('/mypage');
    expect(await screen.findByText('Checking your account.')).toBeInTheDocument();
    s.authLoading = false;
    s.user = TRAVELLER;
    view.again();
    expect(await screen.findByRole('heading', { level: 1, name: 'Coco Traveler' })).toBeVisible();
    expect(screen.queryByTestId('auth-required-shell')).toBeNull();
  });

  it('Google: one call, a failure is said on the card, a second try goes through', async () => {
    s.auth.signInWithGoogle.mockRejectedValueOnce(new Error('provider unavailable')).mockResolvedValueOnce(undefined);
    const view = open('/my-plans');
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('provider unavailable');
    expect(screen.getByTestId('auth-required-shell')).toHaveAttribute('data-state', 'error');
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(s.auth.signInWithGoogle).toHaveBeenCalledTimes(2));
    s.user = TRAVELLER;
    view.again();
    expect(await screen.findByRole('heading', { level: 1, name: 'My Plans' })).toBeVisible();
  });

  it('LINE stays hidden until its own switch is on, and then calls LINE', async () => {
    const first = open('/mypage');
    await screen.findByRole('button', { name: 'Continue with Google' });
    expect(screen.queryByRole('button', { name: 'Continue with LINE' })).toBeNull();
    first.unmount();
    vi.stubEnv('VITE_LINE_OIDC_ENABLED', 'true');
    open('/mypage');
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with LINE' }));
    await waitFor(() => expect(s.auth.signInWithLine).toHaveBeenCalledTimes(1));
  });

  it('phone window: opens in cream, closes, and a late success never brings it back after signing out', async () => {
    let sent: (v: unknown) => void = () => {};
    s.auth.signInWithPhone.mockReturnValue(new Promise((resolve) => { sent = resolve; }));
    const view = open('/mypage');
    const openPhone = async () => fireEvent.click(await screen.findByRole('button', { name: 'Continue with phone' }));
    await openPhone();
    expect(await screen.findByLabelText('Phone number')).toBeVisible();
    expect(view.container.querySelector('.phone-signin-backdrop')).toHaveClass('ec-cream');
    expect(view.container.querySelector('.phone-signin')!.outerHTML).not.toMatch(/0f1220|gradient|124, ?92, ?252/i);
    expect(view.container.querySelector('[class*="cocotrip-mobile-"]')).toBeNull();

    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '2025550123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send SMS code' }));
    expect(s.auth.signInWithPhone).toHaveBeenCalledTimes(1);
    fireEvent.click(view.container.querySelector('.phone-signin-backdrop')!);
    await waitFor(() => expect(view.container.querySelector('.phone-signin')).toBeNull());
    await act(async () => { sent({ confirm: vi.fn() }); });
    expect(view.container.querySelector('.phone-signin')).toBeNull();

    await openPhone();
    s.user = TRAVELLER;
    view.again();
    expect(await screen.findByRole('heading', { level: 1, name: 'Coco Traveler' })).toBeVisible();
    s.user = null;
    view.again();
    expect(await screen.findByRole('button', { name: 'Continue with phone' })).toBeVisible();
    expect(view.container.querySelector('.phone-signin')).toBeNull();
  });

  it('phone window: the code step signs in and closes', async () => {
    s.auth.signInWithPhone.mockResolvedValue({ confirm: vi.fn() });
    s.auth.verifyPhoneCode.mockResolvedValue({});
    const view = open('/mypage');
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with phone' }));
    fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '2025550123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send SMS code' }));
    fireEvent.change(await screen.findByLabelText('Verification code (6 digits)'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(s.auth.verifyPhoneCode).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.container.querySelector('.phone-signin')).toBeNull());
  });

  it.each([['the switch is off', false, '/mypage'], ['the address is the admin', true, '/admin/made-up']])('keeps today\'s screen while %s', async (_name, on, path) => {
    s.on = on;
    const view = open(path);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible();
    expect(view.container.querySelector('.auth-required-shell .auth-required-layout > .auth-required-card')).not.toBeNull();
    expect(view.container.querySelector('.page-head, .signin-cream')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with phone' }));
    expect(await screen.findByLabelText('Phone number')).toBeVisible();
    expect(view.container.querySelector('.cocotrip-mobile-modal-backdrop > .cocotrip-mobile-phone-modal')).not.toBeNull();
    expect(view.container.querySelector('.phone-signin')).toBeNull();
  });

  it('is reached from the first paint by a lazy import only', () => {
    const source = readFileSync('src/components/AuthRequired.tsx', 'utf8');
    expect(source).toContain("lazy(() => import('@/components/CreamSignIn'))");
    expect(source).not.toMatch(/^import[^\n]*(?:CreamSignIn|PageHead|planHeadPhoto)/m);
    expect(readFileSync('src/components/LoyaltyBadge.tsx', 'utf8')).not.toMatch(/import [^\n]*\.css/);
  });
});

describe('/mypage in cream', () => {
  beforeEach(() => { s.user = TRAVELLER; });

  it('shows name, mail and tier on the photo and every tab under it', async () => {
    const view = open('/mypage');
    const head = within(await waitFor(() => { expect(view.head()).not.toBeNull(); return view.head()!; }));
    expect(head.getByRole('heading', { level: 1, name: 'Coco Traveler' })).toBeVisible();
    expect(head.getByText('traveler@example.com')).toBeVisible();
    expect(head.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(head.queryByRole('tablist')).toBeNull();
    expect(view.container.querySelectorAll('h1')).toHaveLength(1);

    const seen: Record<string, () => void> = {
      'My Bookings': () => expect(screen.getByTestId('bookings')).toBeVisible(),
      'My Courses': () => expect(screen.getByRole('button', { name: 'Open course builder' })).toBeVisible(),
      'Coupons (0)': () => expect(screen.getByText('Redeem Trip Coins')).toBeVisible(),
      'Wishlist (0)': () => expect(screen.getByRole('tabpanel')).toBeVisible(),
      Points: () => expect(screen.getByRole('tabpanel')).toBeVisible(),
    };
    for (const [name, check] of Object.entries(seen)) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      check();
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Reviews' }));
    await waitFor(() => expect(s.authFetch.mock.calls.filter(([url]) => String(url).startsWith('/api/reviews'))).toHaveLength(1));
  });

  it('never shows a wrong tier while the account loads', async () => {
    s.accountLoading = true;
    const view = open('/mypage');
    expect(await screen.findByRole('heading', { level: 1, name: 'Coco Traveler' })).toBeVisible();
    expect(screen.getByTestId('mypage-loading')).toHaveAttribute('aria-busy', 'true');
    expect(view.head()!.textContent).not.toMatch(/Gold|Bronze|coins|🥇|🥉/);
  });

  it('My Courses: opens a saved course in the planner and deletes only after a yes', async () => {
    s.itineraries = [{ id: 'a', title: 'Seoul palaces', startDate: '2027-03-01', endDate: '2027-03-02', createdAt: 1, updatedAt: 2,
      days: [{ dayNumber: 1, date: '2027-03-01', slots: [{ slotId: 'x', productId: 'x', productType: 'planner', name: 'Gyeongbokgung' }] }] }];
    const view = open('/mypage?tab=courses');
    expect(await screen.findByText('Seoul palaces')).toBeVisible();
    expect(view.container.querySelector('.mycourses-card')!.outerHTML).not.toMatch(/gradient|text-white|B668FC/);
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(s.deleteItinerary).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(s.deleteItinerary).toHaveBeenCalledWith('a');
    ask.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Open in planner' }));
    expect(screen.getByTestId('here')).toHaveTextContent('/planner?mode=course');
  });

  it('with the switch off the profile is today\'s card and the courses keep today\'s markup', async () => {
    s.on = false;
    const view = open('/mypage?tab=courses');
    expect(await screen.findByRole('heading', { level: 1, name: 'Coco Traveler' })).toHaveClass('ec-h3');
    expect(view.head()).toBeNull();
    expect(view.container.querySelector('main > .mypage-editorial-back + .mypage-editorial-profile + .mypage-editorial-tabs')).not.toBeNull();
    expect(view.container.querySelector('[class*="mycourses-"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open course builder' }).getAttribute('style')).toMatch(/gradient/);
  });
});

describe('/my-plans in cream', () => {
  const doc = (i: number): Doc => ({ id: `r${i}`, data: () => ({ planId: `plan-${i}`, createdAt: '2026-08-13T00:00:00.000Z', status: 'ready', tourTitle: `Korea plan ${i}`, titleChecked: true, area: 'Busan', pax: 2 }) });
  const emit = async (docs: Doc[]) => { await waitFor(() => expect(s.next).not.toBeNull()); await act(async () => { s.next!({ docs }); }); };
  beforeEach(() => { s.user = TRAVELLER; });

  it('no plans: the head stands and the way on is the planner', async () => {
    const view = open('/my-plans');
    await emit([]);
    expect(screen.getByTestId('my-plans-list-empty')).toBeVisible();
    expect(within(view.head()!).getByRole('heading', { level: 1, name: 'My Plans' })).toHaveAttribute('id', 'my-plans-title');
    expect(within(view.head()!).getByText('Coco Traveler')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start planning' })).toHaveAttribute('href', '/planner');
  });

  it('plans, a search without result, "more" failing and the bookings tab', async () => {
    open('/my-plans');
    await emit(Array.from({ length: 30 }, (_, i) => doc(i)));
    expect(screen.getAllByTestId('my-plans-plan-card')).toHaveLength(30);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing like it' } });
    expect(screen.getByTestId('my-plans-list-no-match')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

    s.getDocs.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByTestId('my-plans-list-partial')).toBeVisible();
    expect(screen.getAllByTestId('my-plans-plan-card')).toHaveLength(30);

    fireEvent.click(screen.getByRole('tab', { name: 'My Bookings' }));
    expect(screen.getByTestId('bookings')).toBeVisible();
  });

  it('with the switch off the masthead is today\'s', async () => {
    s.on = false;
    const view = open('/my-plans');
    await emit([]);
    expect(view.head()).toBeNull();
    expect(view.container.querySelector('main > .my-plans-editorial-masthead > .my-plans-editorial-heading + .my-plans-editorial-account')).not.toBeNull();
  });
});

describe('/s/:id in cream', () => {
  const course = { days: [{ stops: [stop('Gyeongbokgung'), stop('Bukchon')] }, { stops: [stop('Seongsu')] }] };

  it('dark band without a photo; day tabs; the course goes into the planner', async () => {
    vi.stubGlobal('fetch', reply(200, { ok: true, data: course }));
    const view = open('/s/ok');
    expect(await screen.findByText('Gyeongbokgung')).toBeVisible();
    expect(within(view.head()!).getByRole('heading', { level: 1, name: 'Shared course' })).toBeVisible();
    expect(view.head()!.querySelector('img')).toBeNull();
    expect(within(view.head()!).getByText('2 days · 3 places')).toBeVisible();

    fireEvent.keyDown(screen.getByRole('tab', { name: /Day 1/ }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Day 2/ })).toHaveFocus();
    expect(screen.getByText('Seongsu')).toBeVisible();
    expect(screen.queryByText('Bukchon')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Use this course in my planner' }));
    expect(screen.getByTestId('here')).toHaveTextContent('/planner?mode=course');
    expect(JSON.stringify({ ...localStorage })).toContain('Gyeongbokgung');
  });

  it.each([
    ['not found', 404, { ok: false, code: 'NOT_FOUND' }, 'shared-course-not-found'],
    ['server trouble', 500, {}, 'shared-course-error'],
    ['no places', 200, { ok: true, data: { days: [{ stops: [] }] } }, 'shared-course-empty'],
  ])('%s: the head stays and the state is named', async (_name, status, body, testId) => {
    vi.stubGlobal('fetch', reply(status, body));
    const view = open('/s/x');
    expect(await screen.findByTestId(testId)).toBeVisible();
    expect(view.head()).not.toBeNull();
  });

  it('says that a part is missing and shows the rest', async () => {
    vi.stubGlobal('fetch', reply(200, { ok: true, data: { days: [{ stops: [stop('Bukchon'), { title: '' }] }] } }));
    open('/s/partly');
    expect(await screen.findByText('Some place details are unavailable.')).toBeVisible();
    expect(screen.getByText('Bukchon')).toBeVisible();
  });

  it('with the switch off the masthead is today\'s', async () => {
    s.on = false;
    vi.stubGlobal('fetch', reply(200, { ok: true, data: course }));
    const view = open('/s/ok');
    expect(await screen.findByText('Gyeongbokgung')).toBeVisible();
    expect(view.head()).toBeNull();
    expect(view.container.querySelector('main > .shared-course-masthead h1')).toHaveClass('ec-display');
  });
});

describe('tier badge in the header', () => {
  it.each([[true, '/tours'], [false, '/tours'], [true, '/admin']])('switch %s on %s: same figures, its own clothes', (on, path) => {
    s.on = on;
    s.user = TRAVELLER;
    window.history.replaceState({}, '', path);
    const { container } = render(<LoyaltyBadge />);
    fireEvent.click(screen.getByRole('button'));
    expect(container.textContent).toMatch(/Gold.*1,450.*2\.0%.*14\.50.*\$840.*3/);
    const cream = on && path === '/tours';
    expect(/gradient|text-white|#[0-9a-f]{6}/i.test(container.innerHTML)).toBe(!cream);
  });
});
