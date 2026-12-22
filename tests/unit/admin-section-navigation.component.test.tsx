// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAiOpsCenter, { type OpsCenterData } from '@/pages/AdminAiOpsCenter';
import { AdminBottomNav } from '@/components/admin/AdminBottomNav';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { adminAiOpsCopy } from '@/lib/adminAiOpsCopy';
import { adminNavCopy } from '@/lib/adminNavCopy';
import type { Language } from '@/i18n';

void React;

const LANGUAGES: Language[] = ['ko', 'en', 'ja', 'zh'];
const languageState = vi.hoisted(() => ({ language: 'ko' as Language }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: languageState.language, changeLanguage: vi.fn() }) }));
vi.mock('@/components/OwnerControllerSetupPanel', () => ({ OwnerControllerSetupPanel: () => null }));
vi.mock('@/components/OwnerNotificationSetup', () => ({ OwnerNotificationSetup: () => null }));

const data: OpsCenterData = {
  generatedAt: '2026-09-08T00:00:00Z',
  summary: { actionRequired: 0, urgent: 0, todayReservations: 0, upcoming7d: 0, openInquiries: 0, openCs: 0, paymentReviews: 0, automationAttention: 0 },
  workItems: [], reservations: [], inboxItems: [], automation: [], sources: [], partialErrors: [],
  deduplication: { rule: 'synthetic', removedMirrorCount: 0 },
  window: { perSourceLimit: 180, note: 'synthetic' },
};

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}{location.hash}</output>;
}

beforeEach(() => {
  languageState.language = 'ko';
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No external calls in navigation tests'); }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('아래 메뉴', () => {
  it.each(LANGUAGES)('%s: 다섯 곳으로 가고 누르는 자리가 충분히 크다', (language) => {
    languageState.language = language;
    const copy = adminNavCopy[language];
    render(<MemoryRouter initialEntries={['/admin/ai-center']}><AdminBottomNav /></MemoryRouter>);
    const links = within(screen.getByRole('navigation', { name: copy.nav })).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/admin/ai-center', '/admin/calendar', '/admin/ai-center#ops-inbox', '/admin/payments', '/admin',
    ]);
    expect(links.map((link) => link.textContent)).toEqual([copy.today, copy.calendar, copy.inquiries, copy.payments, copy.all]);
    for (const link of links) expect(link).toHaveClass('min-h-[56px]', 'focus-visible:ring-2');
  });

  it.each([
    ['/admin/ai-center', '오늘'], ['/admin/ai-center#ops-inbox', '문의'], ['/admin/claims?tab=inquiries', '문의'],
    ['/admin/calendar?date=2026-12-24', '예약'], ['/admin/all-bookings', '예약'],
    ['/admin/payments', '결제'], ['/admin/payment-reviews', '결제'], ['/admin', '전체'], ['/admin/coupons', '전체'],
  ])('%s 에서는 %s 하나만 지금 있는 곳으로 표시한다', (path, label) => {
    render(<MemoryRouter initialEntries={[path]}><AdminBottomNav /></MemoryRouter>);
    const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual([label]);
  });
});

describe('화면 머리글', () => {
  it('앱이 이 화면부터 열렸으면 뒤로는 전체 메뉴로 간다', () => {
    render(<MemoryRouter initialEntries={['/admin/calendar?date=2026-12-24']}><AdminPageHeader title="예약 캘린더" /><Where /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByTestId('where').textContent).toBe('/admin');
  });

  it('옮겨 다닌 뒤에는 방금 있던 화면으로 돌아간다', () => {
    render(
      <MemoryRouter initialEntries={['/admin/ops?tab=review']}>
        <AdminBottomNav /><AdminPageHeader title="화면" /><Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: '예약' }));
    expect(screen.getByTestId('where').textContent).toBe('/admin/calendar');
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByTestId('where').textContent).toBe('/admin/ops?tab=review');
  });

  it('새로고침은 도는 동안 두 번 눌리지 않는다', () => {
    const onRefresh = vi.fn();
    const view = render(<MemoryRouter><AdminPageHeader title="결제" onRefresh={onRefresh} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    view.rerender(<MemoryRouter><AdminPageHeader title="결제" onRefresh={onRefresh} refreshing /></MemoryRouter>);
    expect(screen.getByRole('button', { name: '새로고침' })).toBeDisabled();
  });
});

describe('운영센터 안에서 옮겨 가기', () => {
  it.each(LANGUAGES)('%s: 숫자 네 개가 실제 있는 자리로 이어진다', (language) => {
    languageState.language = language;
    render(<MemoryRouter><AdminAiOpsCenter previewData={data} /></MemoryRouter>);
    const links = within(screen.getByRole('region', { name: adminAiOpsCopy[language].summaryLabel })).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/#ops-queue', '/#ops-reservation', '/#ops-inbox', '/#ops-system']);
    for (const link of links) {
      expect(link).toHaveClass('min-h-[44px]');
      expect(document.getElementById(link.getAttribute('href')!.split('#')[1])).not.toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['ops-system', 'ops-automation', 'ops-source', 'ops-cost', 'ops-settings'])('접힌 묶음 안의 #%s 로 오면 그 묶음을 열어 보여준다', (id) => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<MemoryRouter initialEntries={[`/admin/ai-center#${id}`]}><AdminAiOpsCenter previewData={data} /></MemoryRouter>);
    expect(document.getElementById(id)!.closest('details')).toHaveAttribute('open');
    expect(scroll).toHaveBeenCalled();
  });

  it('자료를 못 읽었으면 접힌 시스템 묶음 제목에서도 알린다', () => {
    render(<MemoryRouter><AdminAiOpsCenter previewData={{ ...data, partialErrors: ['bookings'] }} /></MemoryRouter>);
    const summary = screen.getByText(adminAiOpsCopy.ko.systemTitle).closest('summary');
    expect(summary).toHaveTextContent(adminAiOpsCopy.ko.systemAttention(1));
    expect(summary).not.toHaveTextContent(adminAiOpsCopy.ko.systemOk);
  });
});
