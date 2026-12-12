// @vitest-environment jsdom
/**
 * 결제 버튼 → 결제 확정 요청에 숙소 소개 코드(stayCode)가 실린다. 쿠키 동의가 없어도(attribution null) 실린다.
 * 결제 복구 표시(localStorage)·쿠키·sessionStorage 어디에도 코드가 남지 않는다(운영자 12/9 결정 6).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ authFetch: vi.fn(), track: vi.fn(), paid: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: mocks.track }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: mocks.paid, trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/exchange-rate', () => ({ formatPrice: (n: number) => String(n) }));
vi.mock('@/lib/discountFlags', () => ({ discountV2Enabled: () => false }));
vi.mock('@/lib/charterExtras', () => ({ charterOptionsBody: (o: unknown) => o }));
vi.mock('@/lib/tourSlotBooking', () => ({ tourSlotBody: () => ({}), SLOT_REJECT_LABELS: { en: { SLOT_FULL: 'full', DATE_UNAVAILABLE: 'unavailable' } } }));
vi.mock('@/lib/aiPlannerPrice', () => ({ fillPrice: (s: string) => s }));
vi.mock('@/lib/charterUsd', () => ({ charterCheckoutExpectedUsd: () => undefined, charterUsdFromKrw: () => 100 }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
vi.mock('../../src/components/PayPalQrPanel', async () => {
  const R = await import('react');
  return { PayPalQrPanel: () => R.createElement('div', null, 'QR PANEL') };
});
vi.mock('react-router-dom', async () => {
  const R = await import('react');
  return { Link: ({ children, to }: { children: React.ReactNode; to: string }) => R.createElement('a', { href: to }, children) };
});

type ButtonsConfig = { onApprove: (data: { orderID: string }) => Promise<void> };
const buttons: ButtonsConfig[] = [];
const createOk = { ok: true, data: { orderID: 'ORD-STAY', usdAmount: '100.00', krwAmount: 135000, currentRate: 1350, displayKRW: '135,000원', displayUSD: '$100.00 USD' } };
const final = { ok: true, finalized: true, data: { orderID: 'ORD-STAY', amount: '100.00', currency: 'USD', payerName: 'Pay Er', payerEmail: 'payer@example.invalid' } };

function deviceDump() {
  const dump = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i)!)}`).join('|');
  return `${dump(localStorage)}#${dump(sessionStorage)}#${document.cookie}`.toLowerCase();
}

async function payOnce(): Promise<Record<string, unknown>> {
  const captured: Record<string, unknown>[] = [];
  mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const body = init && init.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/createPaypalOrder') return { ok: true, status: 200, json: async () => createOk };
    if (url === '/api/capturePaypalOrder') { captured.push(body); return { ok: true, status: 200, json: async () => final }; }
    throw new Error(`OFFLINE: unexpected ${url}`);
  });
  const { PayPalBookingButton } = await import('../../src/components/PayPalBookingButton');
  render(<PayPalBookingButton productType="charter_seoul_city" passengers={2} priceKRW={135000} dateStart="2026-12-20" lang="en" onPaymentSuccess={vi.fn()} p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }} />);
  fireEvent.click(screen.getByText('Book now'));
  await waitFor(() => expect(buttons).toHaveLength(1));
  await act(async () => { await buttons[0].onApprove({ orderID: 'ORD-STAY' }); });
  expect(captured).toHaveLength(1);
  return captured[0];
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  buttons.length = 0;
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
});

describe('PayPalBookingButton — stayCode in the capture request', () => {
  it('a code read from the landing URL rides on the capture request with no consent; nothing about it is left on the device', async () => {
    const { captureStayCodeFromUrl } = await import('../../src/lib/stayCode');
    captureStayCodeFromUrl('?stay=GH-Test-01');
    const body = await payOnce();
    expect(body).toMatchObject({ orderID: 'ORD-STAY', stayCode: 'gh-test-01' });
    expect(body).not.toHaveProperty('attribution');
    expect(deviceDump()).not.toContain('gh-test-01');
  });

  it('no code in memory => the request carries no stayCode key at all', async () => {
    const body = await payOnce();
    expect(body).not.toHaveProperty('stayCode');
  });
});
