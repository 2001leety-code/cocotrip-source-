// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coupon } from '../../src/hooks/useLoyalty';
import { translations } from '../../src/i18n';
import { createBinding } from '../../api/_shared/ai-coupon-persistence.js';

const testState = vi.hoisted(() => ({
  loading: false,
  language: 'en',
  coupons: [] as Coupon[],
  wishlistItems: [] as { id: string; productType: string; name: string; priceUSD?: number; thumbnailUrl?: string; href?: string }[],
  authFetch: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'editorial-owner', displayName: 'Coco Traveler', email: 'traveler@example.com', photoURL: null } }),
}));

vi.mock('../../src/hooks/useLanguage', () => ({
  useLanguage: () => {
    const localizedCopy = testState.language === 'ja'
      ? {
          redeemTripCoins: 'Tripコインを使う',
          couponValid: '1年間有効・決済時にコード入力',
          coinsLabel: 'コイン',
          walletAvailable: '利用可能',
          walletUsed: '使用済み',
          walletExpired: '期限切れ',
        }
      : {
          redeemTripCoins: 'Redeem Trip Coins',
          couponValid: 'Valid for 1 year. Enter code at checkout.',
          coinsLabel: 'coins',
          walletAvailable: 'Available',
          walletUsed: 'Used',
          walletExpired: 'Expired',
        };
    return {
      language: testState.language,
      changeLanguage: vi.fn(),
      t: {
        mypage: {
        ...translations[testState.language as keyof typeof translations].mypage,
        tabOverview: 'Overview',
        tabBookings: 'My Bookings',
        tabCoupons: 'Coupons ({n})',
        tabWishlist: 'Wishlist ({n})',
        tabReviews: 'Reviews',
        tabPoints: 'Points',
        wlEmptyTitle: 'No wishlisted items',
        wlEmptySub: 'Tap the heart on any tour to save it here',
        home: 'Home',
        traveler: 'Traveler',
        ...localizedCopy,
        },
        nav: {},
        pageMeta: { myPage: { title: 'My Page', description: 'Manage your account' } },
      },
    };
  },
}));

vi.mock('../../src/hooks/useLoyalty', () => ({
  useLoyalty: () => ({
    loyalty: { tier: 'Bronze', tripCoins: 0, totalSpentUSD: 0, bookingCount: 0, earnRate: 0.01 },
    coupons: testState.coupons,
    activeCoupons: testState.coupons.filter(c => !c.isUsed && c.expiresAt > Date.now()),
    pointHistory: [],
    coinsToUSD: (c: number) => (c * 0.01).toFixed(2),
    loading: testState.loading,
  }),
}));

vi.mock('../../src/hooks/useWishlist', () => ({
  useWishlist: () => ({ items: testState.wishlistItems, loading: false, toggle: vi.fn(), isWishlisted: () => false }),
}));

vi.mock('../../src/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/sections/Header', () => ({ Header: () => <header data-testid="header" /> }));
vi.mock('../../src/components/MyBookingsTab', () => ({ MyBookingsTab: () => <div data-testid="bookings-boundary" /> }));
vi.mock('../../src/components/MyCoursesTab', () => ({ MyCoursesTab: () => <div data-testid="courses-boundary" /> }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('../../src/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: testState.authFetch }));
vi.mock('../../src/lib/weatherDesc', () => ({
  wttrLangParam: () => '', pickWeatherDesc: () => '', pickWeatherIcon: () => '',
}));
vi.mock('../../src/lib/pointLogText', () => ({ describePointLog: (d: string) => d }));
vi.mock('../../src/lib/aiPlannerPrice', () => ({ fillPrice: (s: string) => s }));
vi.mock('../../src/data/tours', () => ({ slugForTourId: () => null }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ kind: 'collection' })),
  query: vi.fn(() => ({ kind: 'query' })),
  where: vi.fn(() => ({ kind: 'where' })),
  getDocs: vi.fn(() => Promise.resolve({ forEach: () => {} })),
}));
global.fetch = vi.fn(() => Promise.reject(new Error('no network in tests'))) as unknown as typeof fetch;

import MyPage from '../../src/pages/MyPage';

function renderPage(path = '/mypage') {
  return render(<MemoryRouter initialEntries={[path]}><MyPage /></MemoryRouter>);
}

describe('/mypage editorial shell', () => {
  beforeEach(() => {
    testState.loading = false;
    testState.language = 'en';
    testState.coupons = [];
    testState.wishlistItems = [];
    testState.authFetch.mockReset();
  });

  it.each([
    ['ko', '무료', '가입 환영 — 무료 AI 일정 (1~3일)'],
    ['en', 'FREE', 'Welcome — Free AI Plan (1~3 days)'],
    ['ja', '無料', '新規登録特典 — 無料AIプラン（1〜3日）'],
    ['zh', '免费', '新用户礼遇 — 免费AI行程（1~3天）'],
  ])('shows a free coupon and localized title instead of a monetary value (%s)', (language, value, label) => {
    testState.language = language;
    testState.coupons = [{
      id: 'welcome-ai', code: 'WELCOME-AI', source: 'onboarding', productScope: 'ai-plan', maxDays: 3,
      label: 'Welcome — Free AI Plan (1~3 days)', type: 'free', value: 100,
      currency: 'USD', minOrderUSD: 0, isUsed: false, createdAt: 0, expiresAt: Date.UTC(2099, 0, 1),
    } as Coupon];
    const view = renderPage('/mypage?tab=coupons');
    expect(view.container.querySelector('.mypage-editorial-coupon-value')).toHaveTextContent(value);
    expect(view.container.querySelector('.mypage-editorial-coupon-label')).toHaveTextContent(label);
    expect(view.container.textContent).not.toContain('$100');
  });

  it('renders the editorial paper shell, not the legacy dark shell', () => {
    const { container } = renderPage();
    expect(container.querySelector('.mypage-editorial')).toBeTruthy();
    expect(container.innerHTML).not.toContain('bg-[#080b14]');
    expect(container.innerHTML).not.toContain('cocotrip-mobile-account');
    expect(container.innerHTML).not.toContain('linear-gradient');
  });

  it.each(['ko', 'en', 'ja', 'zh'] as const)('keeps a legacy coupon visible in a separate localized review section (%s)', language => {
    testState.language = language;
    testState.coupons = [{
      id: 'legacy', code: 'LEGACY', productScope: 'ai-plan', label: 'Legacy AI coupon', type: 'free', value: 0,
      currency: 'USD', minOrderUSD: 0, isUsed: false, createdAt: 0, expiresAt: Date.UTC(2099, 0, 1), restoredAt: 0,
    }];
    const view = renderPage('/mypage?tab=coupons');
    const copy = translations[language].mypage;
    expect(screen.getByRole('heading', { name: copy.aiCouponReviewTitle })).toBeVisible();
    expect(screen.getByText(copy.aiCouponReviewBody)).toBeVisible();
    expect(screen.getByRole('link', { name: copy.aiCouponSupport })).toHaveAttribute('href', 'https://wa.me/821087140611');
    expect(view.container.querySelector('a[href^="/planner?coupon="]')).toBeNull();
    expect(screen.getAllByText('LEGACY')).toHaveLength(1);
    expect(screen.getByRole('button', { name: language === 'ja' ? '利用可能 (0)' : 'Available (0)' })).toBeVisible();
    for (const name of language === 'ja' ? ['使用済み (0)', '期限切れ (0)'] : ['Used (0)', 'Expired (0)']) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getAllByText('LEGACY')).toHaveLength(1);
      expect(screen.getByRole('link', { name: copy.aiCouponSupport })).toBeVisible();
    }
    // 2026-12-23: 마이페이지가 열리면 차터 예약 이용권 확인 한 번만 부른다(쿠폰을 고치는 호출은 없다).
    expect(testState.authFetch.mock.calls).toEqual([['/api/charter-plan-perk', { method: 'POST' }]]);
  });

  it('preserves normal, binding-backed, used, expired and other-product wallet categories', () => {
    const base: Coupon = { id: 'normal', code: 'NORMAL', productScope: 'ai-plan', label: 'Normal coupon', type: 'free', value: 0,
      currency: 'USD', minOrderUSD: 0, isUsed: false, createdAt: 0, expiresAt: Date.UTC(2099, 0, 1) };
    testState.coupons = [base,
      { ...base, id: 'bound', code: 'BOUND', restoredAt: 0, aiPlanBinding: createBinding({ consumerUid: 'editorial-owner',
        couponDocId: 'bound', consumptionId: 'old-attempt', requestProjection: { durationDays: 3 },
        planOwnerUid: 'editorial-owner', verifiedHistoryUid: null, forceGuestToken: false }) },
      { ...base, id: 'used', code: 'USED', isUsed: true, restoredAt: 0 },
      { ...base, id: 'expired', code: 'EXPIRED', expiresAt: 1, restoredAt: 0 },
      { ...base, id: 'tour', code: 'TOUR', productScope: 'tour-package', restoredAt: 0 },
    ];
    const view = renderPage('/mypage?tab=coupons');
    expect(screen.queryByRole('heading', { name: translations.en.mypage.aiCouponReviewTitle })).toBeNull();
    expect(screen.getByRole('button', { name: 'Available (3)' })).toBeVisible();
    expect(view.container.querySelectorAll('a[href^="/planner?coupon="]')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Used (1)' })); expect(screen.getByText('USED')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Expired (1)' })); expect(screen.getByText('EXPIRED')).toBeVisible();
    expect(view.container.querySelector('a[href^="/planner?coupon="]')).toBeNull();
  });

  it('hides revoked coupons from every wallet tab and shows the charter gift with its conditions', async () => {
    testState.authFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, uid: 'editorial-owner', passes: [{ code: 'CHARTER-AIPLAN-A', maxDays: 5, expiresAt: Date.UTC(2099, 0, 1) }] }) });
    const gift = { id: 'charter-plan-A', code: 'CHARTER-AIPLAN-A', source: 'charter-booking', productScope: 'ai-plan', maxDays: 5, label: 'raw', type: 'free',
      value: 100, currency: 'USD', minOrderUSD: 0, isUsed: false, createdAt: 0, expiresAt: Date.UTC(2099, 0, 1) } as Coupon;
    testState.coupons = [gift, { ...gift, id: 'charter-plan-B', code: 'CHARTER-AIPLAN-B', isRevoked: true }];
    renderPage('/mypage?tab=coupons');
    expect(await screen.findByText('Charter booking gift — Free AI Plan (1~5 days)')).toBeVisible();
    expect(screen.queryByText('CHARTER-AIPLAN-B')).toBeNull();
    expect(screen.getByRole('button', { name: 'Available (1)' })).toBeVisible();
    expect(screen.getByText(/One free AI plan of up to 5 days per booking/)).toBeVisible();
  });

  it('checks again when the coupons tab opens and offers a retry when the check fails', async () => {
    testState.authFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, uid: 'editorial-owner', passes: [] }) });
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Coupons (0)' }));
    await waitFor(() => expect(testState.authFetch).toHaveBeenCalledTimes(2));
    testState.authFetch.mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Coupons (0)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(testState.authFetch).toHaveBeenCalledTimes(4));
  });

  it('follows a coupons link pressed while the page is open, and checks again', async () => {
    testState.authFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, uid: 'editorial-owner', passes: [] }) });
    render(<MemoryRouter initialEntries={['/mypage']}><Link to="/mypage?tab=coupons">menu coupons</Link><MyPage /></MemoryRouter>);
    fireEvent.click(screen.getByText('menu coupons'));
    expect(screen.getByRole('tab', { name: 'Coupons (0)' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(testState.authFetch).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByText('menu coupons'));
    await waitFor(() => expect(testState.authFetch).toHaveBeenCalledTimes(3));
  });

  it('lets a charter pass be used only when the check just confirmed it', async () => {
    testState.coupons = [{
      id: 'charter', code: 'CHARTER-A', source: 'charter-booking', productScope: 'ai-plan', maxDays: 5, label: 'Charter booking free AI plan', type: 'free', value: 100,
      currency: 'USD', minOrderUSD: 0, isUsed: false, createdAt: 0, expiresAt: Date.UTC(2099, 0, 1),
    } as Coupon];
    testState.authFetch.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, json: async () => ({ ok: true, uid: 'editorial-owner', passes: [{ code: 'CHARTER-A', maxDays: 5, expiresAt: Date.now() + 86_400_000 }] }) });
    const { container } = renderPage('/mypage?tab=coupons');
    const useLink = () => container.querySelector('a[href="/planner?coupon=CHARTER-A"]');
    const retry = await screen.findByRole('button', { name: 'Check again' });
    expect(useLink()).toBeNull();
    expect(screen.queryByText('CHARTER-A')).toBeNull(); // not in the wallet or its counts either
    expect(screen.queryByText('Available (1)')).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(useLink()).not.toBeNull());
    expect(screen.getByText('Available (1)')).toBeVisible();
  });

  it('announces the loyalty fetch as a named loading region', () => {
    testState.loading = true;
    renderPage();
    const status = screen.getByTestId('mypage-loading');
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('exposes the tabs as a labelled tablist reachable by keyboard', () => {
    renderPage();
    const tablist = screen.getByRole('tablist');
    expect(tablist).toBeTruthy();
    const overviewTab = screen.getByRole('tab', { name: 'Overview' });
    expect(overviewTab).toHaveAttribute('aria-selected', 'true');
    const wishlistTab = screen.getByRole('tab', { name: 'Wishlist (0)' });
    fireEvent.keyDown(overviewTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'My Bookings' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(wishlistTab);
    expect(wishlistTab).toHaveAttribute('aria-selected', 'true');
  });

  it('gives the empty wishlist an actionable editorial empty state', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Wishlist (0)' }));
    expect(screen.getByText('No wishlisted items')).toBeTruthy();
    expect(screen.getByText('Tap the heart on any tour to save it here')).toBeTruthy();
  });

  it('exposes the account deletion request path inside My Account', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Request account deletion' }))
      .toHaveAttribute('href', '/account-deletion');
  });

  it('keeps the development fixture read-only while rendering a review', () => {
    renderPage('/mypage?__fixture=normal&tab=reviews');
    expect(screen.getByText('The route and preparation notes were easy to follow.')).toBeTruthy();
    expect(testState.authFetch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });

  it('does not mount live booking or course data components in the fixture', () => {
    renderPage('/mypage?__fixture=normal');
    fireEvent.click(screen.getByRole('tab', { name: 'My Bookings' }));
    expect(screen.queryByTestId('bookings-boundary')).toBeNull();
    expect(screen.getByText('Read-only preview')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'My Courses' }));
    expect(screen.queryByTestId('courses-boundary')).toBeNull();
    expect(screen.getByText('Live booking and course data is not loaded.')).toBeTruthy();
    expect(testState.authFetch).not.toHaveBeenCalled();
  });

  it('keeps live booking and course tabs on a readable inverse boundary', () => {
    renderPage();

    fireEvent.click(screen.getByRole('tab', { name: 'My Bookings' }));
    expect(screen.getByTestId('bookings-boundary').closest('.mypage-editorial-legacy-panel')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'My Courses' }));
    expect(screen.getByTestId('courses-boundary').closest('.mypage-editorial-legacy-panel')).toBeTruthy();

    const css = readFileSync(resolve(process.cwd(), 'src/styles/editorial-mypage.css'), 'utf8');
    expect(css).toMatch(/\.mypage-editorial-legacy-panel\s*\{[\s\S]*background:\s*#17161a/);
    expect(css).toMatch(/\.mypage-editorial-legacy-panel\s+:where\(button, a, \[role='button'\]\)\s*\{[\s\S]*min-height:\s*44px/);
    expect(css).toMatch(/\.mypage-editorial-legacy-panel\s+:where\(input, textarea, select\)\s*\{[\s\S]*font-size:\s*16px/);
  });

  it('disables coin redemption in the read-only fixture', () => {
    const { container } = renderPage('/mypage?__fixture=normal&tab=coupons');
    const redeemButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.mypage-editorial-redeem-option'));
    expect(redeemButtons).toHaveLength(3);
    for (const button of redeemButtons) expect(button).toBeDisabled();
  });

  it('uses Japanese coupon display copy without English fallbacks', () => {
    testState.language = 'ja';
    renderPage('/mypage?__fixture=normal&tab=coupons');
    expect(screen.getByText('Tripコインを使う')).toBeTruthy();
    expect(screen.getAllByText('割引クーポン')).toHaveLength(3);
    expect(screen.getByText('ツアー5%割引クーポン')).toBeTruthy();
    expect(screen.getByText(/有効期限:/)).toBeTruthy();
    expect(screen.queryByText('Redeem Trip Coins')).toBeNull();
  });

  it('localizes fixture weather and itinerary copy instead of leaking English city labels', () => {
    testState.language = 'ja';
    renderPage('/mypage?__fixture=normal');
    expect(screen.getByText('韓国')).toBeTruthy();
    expect(screen.getByText('晴れ')).toBeTruthy();
    expect(screen.getByText('路地と宮殿の旅')).toBeTruthy();
    expect(screen.queryByText('Seoul')).toBeNull();
    expect(screen.queryByText('Clear')).toBeNull();
  });

  it('keeps the phone shell compact without touching the desktop rules', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/editorial-mypage.css'), 'utf8');
    const phone = css.slice(css.indexOf('@media (max-width: 767px)'));
    expect(phone).toBeTruthy();

    expect(phone).toMatch(/\.mypage-editorial-back,\s*\n\s*\.mypage-editorial-benefits\s*\{[\s\S]*?display:\s*none/);
    expect(css).not.toContain('@media (max-width: 420px)');
    expect(phone).toMatch(/\.mypage-editorial-profile\s*\{[\s\S]*?grid-template-columns:\s*44px minmax\(0, 1fr\)/);
    expect(phone).toMatch(/\.mypage-editorial-avatar\s*\{[\s\S]*?width:\s*44px;\s*\n\s*height:\s*44px/);
    expect(phone).toMatch(/\.mypage-editorial-name\s*\{[\s\S]*?overflow:\s*hidden[\s\S]*?text-overflow:\s*ellipsis[\s\S]*?white-space:\s*nowrap/);
    expect(phone).toMatch(/\.mypage-editorial-email\s*\{[\s\S]*?text-overflow:\s*ellipsis/);
    expect(phone).toMatch(/\.mypage-editorial-tabs\s*\{[\s\S]*?flex-wrap:\s*nowrap/);
    expect(phone).toMatch(/\.mypage-editorial-tabs\s*\{[\s\S]*?overflow-x:\s*auto/);
    expect(phone).toMatch(/\.mypage-editorial-tabs\s*\{[\s\S]*?scrollbar-width:\s*none/);
    expect(phone).toMatch(/\.mypage-editorial-tabs::-webkit-scrollbar\s*\{\s*\n\s*display:\s*none/);
    expect(phone).toMatch(/\.mypage-editorial-stat-label\s*\{\s*\n\s*font-size:\s*11px/);
    expect(phone).toMatch(/\.mypage-editorial-stat-value\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums/);
    expect(css).not.toMatch(/linear-gradient|radial-gradient|backdrop-filter/);
  });

  it('keeps the tier benefit block in the document for desktop readers', () => {
    const { container } = renderPage();
    expect(container.querySelector('.mypage-editorial-benefits')).toBeTruthy();
    expect(container.querySelector('.mypage-editorial-back')).toBeTruthy();
  });

  // 실제 정렬 픽셀은 e2e(`360px deep-linked tab stays horizontally in view`)가 잰다.
  // 여기서는 "줄만 움직이고 문서·애니메이션은 건드리지 않는다"는 수단만 잠근다.
  it('aligns a deep-linked tab by moving only the rail, without animating', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/pages/MyPage.tsx'), 'utf8');
    expect(source).toContain('tablistRef');
    expect(source).toMatch(/list\.scrollLeft/);
    expect(source).not.toContain('scrollIntoView');
    expect(source).not.toContain("behavior: 'smooth'");
  });

  it('re-aligns the tab rail when the language changes', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/pages/MyPage.tsx'), 'utf8');
    const effectDeps = source.match(
      /document\.fonts\?\.ready\.then\(align\)\.catch\(\(\) => \{\}\);\s*\n\s*\}, \[([^\]]*)\]\);/,
    );
    expect(effectDeps).not.toBeNull();
    const deps = effectDeps![1].split(',').map((dep) => dep.trim());
    expect(deps).toContain('language');
  });

  it('keeps the real route authenticated and the fixture route development-only', () => {
    const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const myPageRoute = app.slice(app.indexOf('path="/mypage"'), app.indexOf('path="/dev/mypage-editorial"'));
    expect(myPageRoute).toContain('<AuthRequired>');
    expect(app).toMatch(/\{import\.meta\.env\.DEV && \(\s*<Route\s+path="\/dev\/mypage-editorial"/);
  });
});
