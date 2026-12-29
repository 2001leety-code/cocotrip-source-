// @vitest-environment jsdom
// 결제 버튼의 보증금: 스위치가 켜진 상품만 두 금액을 보이고, 보인 보증금을 서버에 함께 보낸다.
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import { authFetch } from '@/lib/authFetch';

void React;
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error: 'no' }) })) }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));

let config: Record<string, unknown> | null;
beforeEach(() => {
  vi.mocked(authFetch).mockClear();
  config = { ok: true, siteDeposit: true };
  vi.stubGlobal('fetch', vi.fn(async () => { if (!config) throw new Error('down'); return { ok: true, status: 200, json: async () => config }; }));
  (window as unknown as Record<string, unknown>).paypal = { Buttons: () => ({ render: async () => undefined, isEligible: () => true, close: async () => undefined }) };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (props: Record<string, unknown> = {}, lang = 'en') => render(
  <MemoryRouter><PayPalBookingButton productType="charter_seoul_city" passengers={4} dateStart="2027-05-03" dateEnd="2027-05-03" priceKRW={350_000} expectedUSD={259} lang={lang as 'en'} p={{ paypalBookBtn: 'Book now' }} {...props} /></MemoryRouter>);
const sent = () => {
  const call = vi.mocked(authFetch).mock.calls.find(([url]) => url === '/api/createPaypalOrder');
  return JSON.parse(String((call![1] as RequestInit).body)) as Record<string, unknown>;
};
const ordered = async () => { fireEvent.click(screen.getByRole('button', { name: /Book now/ })); await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([url]) => url === '/api/createPaypalOrder')).toBe(true)); };

describe('결제 버튼의 보증금', () => {
  it('켜져 있으면 지금 낼 돈과 만나는 날 낼 돈을 보이고, 보인 보증금을 보낸다', async () => {
    show();
    expect(await screen.findByText('Balance on the day')).toBeTruthy();
    expect(screen.getByText('₩280,000')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Book now/ }).textContent).toContain('$52 USD (₩70,000)');
    expect(screen.getByRole('button', { name: /Book now/ }).textContent).not.toContain('259');
    await ordered();
    expect(sent()).toMatchObject({ expectedUSD: 259, expectedDepositUSD: 52 });
  });
  it.each([['ko', '만나는 날 낼 잔금'], ['ja', '当日お支払いの残金'], ['zh', '当天支付的余款']])('%s 로도 보인다', async (lang, words) => {
    show({}, lang);
    expect(await screen.findByText(words)).toBeTruthy();
  });
  it('꺼져 있거나 못 읽으면 지금처럼 전액이다', async () => {
    for (const next of [{ ok: true }, null]) {
      config = next;
      const view = show();
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByText('Balance on the day')).toBeNull();
      expect(screen.getByRole('button', { name: /Book now/ }).textContent).toContain('$259 USD');
      view.unmount();
    }
    show(); await ordered();
    expect(sent()).not.toHaveProperty('expectedDepositUSD');
  });
  it('여럿이 타는 투어, 싼 이동, 추정가는 켜져 있어도 전액이다', async () => {
    for (const props of [{ productType: 'tour_seoul_night', priceKRW: 238_950, expectedUSD: 177 }, { productType: 'airport_seoul_central', priceKRW: 131_000, expectedUSD: 97 }, { productType: 'charter_custom_estimate', priceKRW: 500_000, expectedUSD: 370 }, { expectedUSD: undefined }]) {
      const view = show(props);
      await new Promise((done) => setTimeout(done, 20));
      expect(screen.queryByText('Balance on the day')).toBeNull();
      view.unmount();
    }
  });
});
