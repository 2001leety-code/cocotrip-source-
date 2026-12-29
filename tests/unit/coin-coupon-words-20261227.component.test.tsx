// @vitest-environment jsdom
// 마이페이지의 코인 교환 안내가 서버가 주는 쿠폰, 결제가 깎는 만큼과 같은지 본다 (2026-12-27).
// 화면은 $5, $10, $25와 1년이라고 했는데 서버는 5%, 10%, 15%와 90일을 주고, 결제는 10%까지만 깎았다.
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../src/i18n';

void React;
type Lang = 'ko' | 'en' | 'ja' | 'zh';
const s = vi.hoisted(() => ({ coupons: [] as unknown[], language: 'en' as 'ko' | 'en' | 'ja' | 'zh', loading: false, user: { uid: 'made-up', displayName: 'Coco', email: 'traveler@example.com', photoURL: null }, authFetch: vi.fn(), getDocs: vi.fn() }));
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: s.user, loading: false }) }));
vi.mock('../../src/hooks/useLanguage', () => ({ useLanguage: () => ({ language: s.language, changeLanguage: vi.fn(), t: translations[s.language] }) }));
vi.mock('../../src/hooks/useLoyalty', () => ({
  useLoyalty: () => ({ loyalty: { tier: 'Gold', tripCoins: 2450, totalSpentUSD: 840, bookingCount: 3, earnRate: 0.02 }, coupons: s.coupons, activeCoupons: [], pointHistory: [], loading: s.loading }),
}));
vi.mock('../../src/hooks/useWishlist', () => ({ useWishlist: () => ({ items: [], loading: false }) }));
vi.mock('../../src/hooks/useItinerary', () => ({ useItinerary: () => ({ itineraries: [], loading: false, deleteItinerary: vi.fn() }) }));
vi.mock('../../src/hooks/usePageMeta', () => ({ usePageMeta: vi.fn() }));
vi.mock('../../src/sections/Header', () => ({ Header: () => null }));
vi.mock('../../src/sections/Footer', () => ({ Footer: () => null }));
vi.mock('../../src/components/MyBookingsTab', () => ({ MyBookingsTab: () => null }));
vi.mock('../../src/pages/PlannerPage/components/courseBuilder/CourseMiniMap', () => ({ CourseMiniMap: () => null }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ collection: (_db: unknown, ...path: string[]) => path.join('/'), query: (name: string) => name, where: vi.fn(), orderBy: vi.fn(), getDocs: s.getDocs }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: s.authFetch }));

import { LoyaltyBadge } from '../../src/components/LoyaltyBadge';
import MyPage from '../../src/pages/MyPage';

const server = readFileSync('api/loyalty.js', 'utf8');
const charge = readFileSync('api/_shared/coupon-charge.js', 'utf8');
const given = Object.fromEntries([...server.matchAll(/(\d+):\s*\{ percent: (\d+),/g)].map((m) => [Number(m[1]), Number(m[2])]));
const cap = Number(/Math\.min\(pct, (\d+)\)/.exec(charge)?.[1]);
const days = Number(/now \+ (\d+) \* 24 \* 3600 \* 1000/.exec(server)?.[1]);
const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><MyPage /></MemoryRouter>);
const tiers = (root: HTMLElement) => [...root.querySelectorAll('.mypage-editorial-redeem-option')].map((b) => {
  const [coins, percent] = (b.textContent || '').match(/[\d,]+/g)!.map((n) => Number(n.replace(',', '')));
  return { coins, percent, text: b.textContent || '' };
});

beforeEach(() => { s.loading = false; s.coupons = []; s.getDocs.mockReset().mockResolvedValue({ forEach: () => {} }); s.authFetch.mockReset().mockResolvedValue({ json: async () => ({}) }); vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network'); })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe.each(['ko', 'en', 'ja', 'zh'] as Lang[])('코인 쿠폰 안내 (%s)', (language) => {
  it('서버가 주는 할인율을 적고, 결제가 다 깎아 주지 못하는 쿠폰은 내놓지 않는다', () => {
    s.language = language;
    expect([given[500], given[1000], cap, days]).toEqual([5, 10, 10, 90]);
    const shown = tiers(open('/mypage?tab=coupons').container);
    expect(shown.map((t) => t.coins)).toEqual(Object.keys(given).map(Number).filter((coins) => given[coins] <= cap));
    for (const tier of shown) {
      expect(tier.percent).toBe(given[tier.coins]);
      expect(tier.text).toContain(`${tier.percent}%`);
      expect(tier.text).not.toContain('$');
    }
  });

  it('기한과 합친 상한이 실제와 같다', () => {
    s.language = language;
    const note = translations[language].mypage.couponValid;
    expect(note).toMatch(new RegExp(`${days} ?(일|days|日|天)`));
    expect(note).toContain(`${cap}%`);
    expect(note).not.toMatch(/1 ?(년|year|年)/);
    open('/mypage?tab=coupons');
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it('바꾸기 전에 무엇을 받는지 손님 말로 묻고, 취소하면 아무것도 보내지 않는다', () => {
    s.language = language;
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    const { container } = open('/mypage?tab=coupons');
    s.authFetch.mockClear();
    fireEvent.click(container.querySelectorAll('.mypage-editorial-redeem-option')[1]);
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/1,000.*10%/));
    expect(s.authFetch).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    fireEvent.click(container.querySelectorAll('.mypage-editorial-redeem-option')[1]);
    expect(JSON.parse(s.authFetch.mock.calls[0][1].body)).toEqual({ action: 'redeem-coupon', coins: 1000 });
  });
});

it('코인을 달러로 바꿔 적지 않는다 (마이페이지 첫 탭, 머리 배지)', () => {
  s.language = 'en';
  const page = open('/mypage');
  expect(page.container.textContent).toContain('2,450');
  expect(page.container.textContent).not.toContain('24.50');
  cleanup();
  const badge = render(<MemoryRouter><LoyaltyBadge /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button'));
  expect(badge.container.textContent).not.toMatch(/≈|24\.50/);
});

it('포인트와 쿠폰이 온 뒤에야 저장된 일정을 부른다', async () => {
  s.language = 'en';
  s.loading = true;
  const tree = () => <MemoryRouter initialEntries={['/mypage']}><MyPage /></MemoryRouter>;
  const page = render(tree());
  expect(screen.getByTestId('mypage-loading')).toBeInTheDocument();
  expect(s.getDocs).not.toHaveBeenCalled();
  s.loading = false;
  page.rerender(tree());
  expect(screen.queryByTestId('mypage-loading')).toBeNull();
  await waitFor(() => expect(s.getDocs).toHaveBeenCalled());
  expect(s.getDocs.mock.calls[0]).toEqual(['users/made-up/plans']); // 플랜 문서가 아니라 짧은 목록
});

it('바꾸고 나면 새 쿠폰 옆에 받았다는 표시가 뜨고 코드가 복사된다', async () => {
  s.language = 'en';
  s.coupons = [{ id: 'c1', code: 'SAVE-MADEUP', type: 'percent', value: 5, label: 'Trip Coins redemption', isUsed: false, expiresAt: Date.now() + 86400000 }];
  const copy = vi.fn(async () => undefined);
  vi.stubGlobal('confirm', () => true);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  s.authFetch.mockResolvedValue({ json: async () => ({ ok: true, data: { code: 'SAVE-MADEUP' } }) });
  const { container } = open('/mypage?tab=coupons');
  const before = container.innerHTML;
  await act(async () => { fireEvent.click(container.querySelectorAll('.mypage-editorial-redeem-option')[0]); });
  expect(copy).toHaveBeenCalledWith('SAVE-MADEUP');
  expect(container.innerHTML).not.toBe(before);
});

it('내 후기가 있으면 보인다 (서버 규격 { ok, data })', async () => {
  s.language = 'en';
  s.authFetch.mockResolvedValue({ json: async () => ({ ok: true, data: { reviews: [{ id: 'r1', authorUid: 'made-up', rating: 5, text: 'A made-up review', targetType: 'plan', targetId: 'p1', createdAt: 1 }] } }) });
  open('/mypage?tab=reviews');
  expect(await screen.findByText(/A made-up review/)).toBeInTheDocument();
});
