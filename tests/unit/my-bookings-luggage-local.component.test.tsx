// @vitest-environment jsdom
/**
 * 마이페이지 예약 — 공항 수하물 표시 언어화 (2026-12-16).
 * 잠그는 것: 카드 요약의 수하물 라벨이 언어별 번역(mbDetailLuggage) + 합계 · 터미널 유지 ·
 * 상세 수하물 행 S:2 · L:5 · 0/0/0 이면 라벨 없음 + 상세에 고아 '0' 텍스트 없음.
 * 가상 예약 1건 · authFetch 모킹 — 실제 계정·네트워크 없음.
 */
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { loadLocale } from '../../src/i18n';

void React;

const authFetchMock = vi.hoisted(() => vi.fn<(path: string, init?: unknown) => Promise<unknown>>());
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'm@example.com' }, loading: false }) }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('../../src/lib/authFetch', () => ({
  authFetch: (path: string, init?: unknown) => authFetchMock(path, init),
  authDownload: vi.fn(),
}));

const { MyBookingsTab } = await import('../../src/components/MyBookingsTab');
const { getWizardI18n } = await import('../../src/components/charter/wizard-i18n');

const EXPECTED_LABEL = { ko: '수하물', en: 'Luggage', ja: '荷物', zh: '行李' } as const;

function booking(luggage: { small: number; medium: number; large: number }) {
  return {
    id: 'B1', bookingRef: 'CT-B1', status: 'CONFIRMED', productType: 'airport_pickup', tourDate: '2099-01-10',
    pickupLocation: '', dropoffLocation: '', paxCount: 2, vehicleType: 'van', amountKRW: 135000, amountUSD: '100.00',
    createdAt: null, canceledAt: null, refundedAmount: 0, canRefund: false, canModify: false, refundPercent: 0,
    hoursUntilTour: 720, airport: { terminal: 'T2', flightNumber: 'KE123', luggage },
  };
}

async function renderCard(b: ReturnType<typeof booking>, language: 'ko' | 'en' | 'ja' | 'zh') {
  authFetchMock.mockImplementation(async (path: string) => {
    if (path.startsWith('/api/my-bookings')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { bookings: [b] } }) };
    }
    throw new Error(`unexpected ${path}`);
  });
  render(<MemoryRouter><MyBookingsTab userEmail="m@example.com" language={language} /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector('.customer-booking-card')).toBeTruthy());
  return document.querySelector('.customer-booking-card') as HTMLElement;
}

function bareZeroTextNodes(root: Node): string[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n.textContent || '').trim() === '0') found.push(n.parentElement?.outerHTML || '');
  }
  return found;
}

beforeAll(async () => { await Promise.all((['ko', 'en', 'ja', 'zh'] as const).map((l) => loadLocale(l))); });
beforeEach(() => { authFetchMock.mockReset(); });
afterEach(() => cleanup());

describe('MyBookingsTab — airport luggage label per language', () => {
  for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
    it(`${lang}: card shows translated luggage total 7 + terminal, detail shows S:2 · L:5`, async () => {
      const label = getWizardI18n(lang).mbDetailLuggage || 'Luggage';
      expect(label).toBe(EXPECTED_LABEL[lang]);

      const card = await renderCard(booking({ small: 2, medium: 0, large: 5 }), lang);
      const cardText = card.textContent || '';
      expect(cardText).toContain(`${label} 7`);
      expect(cardText).toContain('✈ T2');
      expect(cardText).toContain('KE123');
      if (lang !== 'ko') expect(cardText).not.toContain('수하물');

      fireEvent.click(card);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(label)).toBeTruthy();
      expect(within(dialog).getByText('S:2 · L:5')).toBeTruthy();
    });

    it(`${lang}: 0/0/0 luggage — no luggage label on card or detail, no stray "0"`, async () => {
      const label = getWizardI18n(lang).mbDetailLuggage || 'Luggage';
      const card = await renderCard(booking({ small: 0, medium: 0, large: 0 }), lang);
      expect(card.textContent || '').not.toContain(label);
      expect(card.textContent || '').toContain('✈ T2');

      fireEvent.click(card);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText(label)).toBeNull();
      expect(bareZeroTextNodes(dialog)).toEqual([]);
    });
  }
});
