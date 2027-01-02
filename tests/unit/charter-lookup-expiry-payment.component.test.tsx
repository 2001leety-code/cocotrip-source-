// @vitest-environment jsdom
// 2027-01-02: 결제 화면에 머무는 동안 조회 기한이 지나면 옛 도착 시각·터미널이 주문과 장바구니로 나갔다.
//   진짜 페이지·결제 화면·결제 단추를 띄우고 위저드·장바구니 단추·PayPal 창만 가짜로 둔다. 합성 값만 쓴다.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';

type Paypal = { onApprove: (d: { orderID: string }) => Promise<void>; onCancel: () => void };
const fake = vi.hoisted(() => ({ complete: null as null | ((s: unknown, c: unknown, at: number) => void), cart: vi.fn(), paypal: null as unknown }));
const empty = () => null;
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: () => {} }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ db: {}, storage: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null }, signOutUser: vi.fn(), signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [], coupons: [], loading: false }) }));
vi.mock('@/hooks/useGuestSignup', () => ({ useGuestSignup: () => ({ open: () => {} }) }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: empty }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/hooks/useQuoteCalculator', () => ({ useQuoteCalculator: () => ({ quote: null }) }));
vi.mock('@/lib/charterRouteKm', async (original) => ({ ...(await original<object>()), useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
vi.mock('@/sections/Header', () => ({ Header: empty }));
vi.mock('@/sections/Footer', () => ({ Footer: empty }));
vi.mock('@/components/CharterIntroModal', () => ({ CharterIntroModal: empty }));
vi.mock('@/components/charter/CharterSeoInfo', () => ({ CharterSeoInfo: empty }));
vi.mock('@/components/ConcertVanSection', () => ({ ConcertVanSection: empty }));
vi.mock('@/components/page-head/PageHead', () => ({ PageHead: empty }));
vi.mock('@/components/charter/CharterWizard', () => ({ CharterWizard: (props: { onComplete: never }) => { fake.complete = props.onComplete; return <p>wizard</p>; } }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: ({ booking }: { booking: { memo?: string; flightLookup?: unknown } }) => <button type="button" onClick={() => fake.cart(booking.memo, booking.flightLookup)}>Cart</button> }));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: empty }));

const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');
await import('../../src/components/PayPalBookingButton');

const LIFE = 60_000;
const AUTO: WizardState = {
  ...INITIAL_WIZARD_STATE, vehicle: 'staria', origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', startDate: '2099-09-01', pickupTime: '20:30',
  customerName: 'FIXTURE GUEST', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerPhone: '+82 1012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel',
  airport: { flightNumber: 'CX410', terminal: 'T1', terminalLookedUp: true, luggage: { large: 2 } },
  flightArrivalTime: '13:50', flightArrivalFor: 'CX410', flightArrivalTyped: false,
};
const orders = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/createPaypalOrder'));
const charges = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/capturePaypalOrder'));
const book = () => screen.getAllByRole('button').find((b) => b.style.background === 'rgb(0, 112, 186)')!; // PayPal 파란 단추
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (el: HTMLElement) => act(async () => { fireEvent.click(el); await vi.advanceTimersByTimeAsync(50); });
const asleep = () => vi.setSystemTime(Date.now() + LIFE + 1000); // 시계만 앞으로, 타이머는 아직
const notice = () => screen.queryByTestId('charter-lookup-expired');
const paypal = () => fake.paypal as Paypal;

async function pay(state: Partial<WizardState> = {}) {
  render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
  await act(async () => { fake.complete!({ ...AUTO, flightLookupExpiresAt: Date.now() + LIFE, ...state }, { termsAgreed: true, marketingConsent: false }, Date.now()); });
  await wait(50);
  expect(book()).toBeTruthy();
}

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); fake.cart.mockClear(); fake.paypal = null;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('scrollTo', () => {});
  vi.stubGlobal('paypal', { Buttons: (config: unknown) => { fake.paypal = config; return { render: () => {} }; } });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/api/createPaypalOrder')
    ? Response.json({ ok: true, data: { orderID: 'FIXTUREORDER1', displayUSD: '$89 USD', currentRate: 1400 } })
    : Response.json({ ok: false, code: 'FIXTURE' }, { status: 503 }))));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('결제 화면에 머무는 동안 조회 기한이 지나면', () => {
  it('비우고 알리고 결제를 막는다. 터미널을 그 자리에서 고르면 연락처를 잃지 않고 이어 간다', async () => {
    await pay();
    expect(screen.getByText('T1')).toBeVisible();
    await wait(LIFE + 1000);
    expect(notice()).toBeVisible();
    expect(book()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Cart' })).toBeNull();
    await press(screen.getByRole('button', { name: 'T2' }));
    expect(book()).toBeEnabled();
    await press(book());
    expect(orders()).toHaveLength(1);
    await act(async () => { await paypal().onApprove({ orderID: 'FIXTUREORDER1' }); });
    const sent = JSON.parse(String((charges()[0][1] as RequestInit).body)); // 항공편과 메모는 승인할 때 나간다
    expect(sent).toMatchObject({ orderID: 'FIXTUREORDER1', airport: { terminal: 'T2', flightNumber: 'CX410' }, bookerEmail: 'guest@example.test' });
    expect(sent.memo).toMatch(/1012345678.*Fixture Hotel.*Terminal: T2/);
    expect(JSON.stringify(sent)).not.toMatch(/13:50|Terminal: T1|"terminal":"T1"|flightLookupExpiresAt/);
  });

  it('타이머가 늦은 잠든 폰: 누르는 순간 멈추고 주문을 만들지 않는다', async () => {
    await pay(); asleep();
    await press(book());
    expect(orders()).toHaveLength(0);
    expect(notice()).toBeVisible();
    expect(book()).toBeDisabled();
  });

  it('장바구니 담기도 옛 값을 담지 않는다. 기한 안이면 그대로 담는다', async () => {
    await pay();
    await press(screen.getByRole('button', { name: 'Cart' }));
    expect(fake.cart).toHaveBeenCalledTimes(1);
    expect(fake.cart.mock.calls[0][0]).toMatch(/Terminal: T1.*13:50/);
    expect(fake.cart.mock.calls[0][1]).toEqual({ expiresAt: expect.any(Number), terminal: 'T1', arrival: 'Flight arrives: 13:50' }); // 장바구니에서도 기한을 다시 본다
    asleep();
    await press(screen.getByRole('button', { name: 'Cart' }));
    expect(fake.cart).toHaveBeenCalledTimes(1);
    expect(notice()).toBeVisible();
  });

  const HAND: Partial<WizardState> = { flightArrivalTime: '12:34', flightArrivalTyped: true, airport: { flightNumber: 'CX410', terminal: 'T1', luggage: { large: 2 } } };
  it('손님이 넣은 값뿐이면 첫 누름에 장바구니에 담긴다', async () => {
    await pay(HAND); asleep();
    await press(screen.getByRole('button', { name: 'Cart' }));
    expect(fake.cart.mock.calls[0][0]).toMatch(/Terminal: T1.*12:34/);
    expect(fake.cart.mock.calls[0][1]).toBeUndefined();
  });

  it('손님이 넣은 값뿐이면 첫 누름에 결제가 된다', async () => {
    await pay(HAND); asleep();
    await press(book());
    expect(orders()).toHaveLength(1);
    expect(notice()).toBeNull();
  });

  it('주문이 열려 있는 동안에는 건드리지 않는다: 승인하면 그 주문이 그대로 결제된다', async () => {
    await pay();
    await press(book());
    expect(orders()).toHaveLength(1);
    await wait(LIFE + 1000);
    expect(notice()).toBeNull();
    expect(screen.getByText('T1')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cart' })).toBeNull();
    await act(async () => { await paypal().onApprove({ orderID: 'FIXTUREORDER1' }); });
    const bodies = charges().map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(bodies[0]).toMatchObject({ orderID: 'FIXTUREORDER1', airport: { terminal: 'T1' } });
    expect(bodies.slice(1)).toEqual([{ orderID: 'FIXTUREORDER1', reconcile: true }]); // 답이 503 이라 같은 주문을 확인만 한다
    expect(orders()).toHaveLength(1);
  });

  it('승인했는데 결과를 모르는 동안에도 건드리지 않는다: 터미널을 다시 고르게 하지 않는다', async () => {
    await pay();
    await press(book());
    await act(async () => { await paypal().onApprove({ orderID: 'FIXTUREORDER1' }); }); // 답이 503 → 같은 주문 확인을 기다린다
    await wait(LIFE + 1000);
    expect(JSON.stringify(localStorage)).toContain('FIXTUREORDER1');
    expect(notice()).toBeNull();
    expect(screen.queryByRole('button', { name: 'T2' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cart' })).toBeNull();
    expect(screen.getByText('T1')).toBeVisible();
  });

  it('열린 주문을 손님이 닫으면 그때 비우고 알린다', async () => {
    await pay();
    await press(book());
    await wait(LIFE + 1000);
    await act(async () => { paypal().onCancel(); });
    await wait(50);
    expect(notice()).toBeVisible();
    expect(book()).toBeDisabled();
  });
});
