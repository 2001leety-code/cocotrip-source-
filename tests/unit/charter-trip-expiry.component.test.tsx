// @vitest-environment jsdom
// Astra 1b585f8d: 24시간이 지난 앞 손님의 여정이 결제 화면·수정 화면·페이지 메모리에 남았다.
//   진짜 페이지(CharterNewPage)와 결제 화면을 띄우고, 위저드·결제 단추만 가짜로 둔다. 합성 값만 쓴다.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';

type Returning = { values: { state: WizardState; manualKm: number | null }; step: number; ts: number; cleared?: boolean } | null;
type WizardProps = { returning: Returning; onExpire: () => void; onComplete: (s: WizardState, c: undefined, km: number | null, at: number) => void };
const wizard = vi.hoisted(() => ({ props: null as unknown }));
const empty = vi.hoisted(() => () => null);

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: () => {} }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/hooks/useQuoteCalculator', () => ({ useQuoteCalculator: () => ({ quote: null }) }));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
vi.mock('@/sections/Header', () => ({ Header: empty }));
vi.mock('@/sections/Footer', () => ({ Footer: empty }));
vi.mock('@/components/CharterIntroModal', () => ({ CharterIntroModal: empty }));
vi.mock('@/components/charter/CharterSeoInfo', () => ({ CharterSeoInfo: empty }));
vi.mock('@/components/ConcertVanSection', () => ({ ConcertVanSection: empty }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: () => <p>Add to cart</p> }));
vi.mock('@/components/page-head/PageHead', () => ({ PageHead: empty }));
vi.mock('@/components/charter/CharterWizard', () => ({
  CharterWizard: (props: WizardProps) => { wizard.props = props; return <p>wizard for {props.returning ? props.returning.values.state.origin : 'a new guest'}</p>; },
}));
vi.mock('@/components/PayPalBookingButton', () => ({
  PayPalBookingButton: ({ disabled }: { disabled?: boolean }) => <div><button type="button">Pay</button><output>{disabled ? 'closed' : 'open'}</output><iframe title="PayPal" tabIndex={0} /></div>,
}));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</> }));

const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');

const MIN = 60_000;
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', vehicle: 'staria',
  startDate: '2099-09-01', pickupTime: '10:30', airport: { terminal: 'T1', flightNumber: 'ZZ0001' }, customerName: 'FIXTURE GUEST', customerPhone: '+821000000000',
};
const props = () => wizard.props as WizardProps;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pass = (minutes: number) => act(() => { vi.advanceTimersByTime(minutes * MIN); });
const paying = () => screen.queryByRole('button', { name: 'Pay' }) !== null;

/** 다른 사이트의 틀이라 이 페이지에는 누름 대신 초점이 넘어간 것만 온다. Tab 키로 초점만 옮겨도 똑같이 보인다. */
const clickPayPal = () => { screen.getByTitle('PayPal').focus(); fireEvent(window, new Event('blur')); };

/** 마지막으로 손댄 지 23시간 55분 된 여정으로 결제 화면을 연다. */
async function openPayment() {
  await openPaymentLeftFor(24 * 60 - 5);
}
async function openPaymentLeftFor(minutes: number, trip = TRIP) {
  render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
  act(() => props().onComplete(trip, undefined, null, Date.now() - minutes * MIN));
  await screen.findByRole('button', { name: 'Pay' });
}

// Astra aa15b43d: 결제 화면을 열어 둔 채 자리를 뜨면 다음 손님이 앞 손님의 호텔과 편명을 봤다.
const HOTEL_TRIP: WizardState = { ...TRIP, destinationCustom: 'FIXTURE HOTEL', destName: 'FIXTURE HOTEL', destLat: 1, destLng: 1 };
const page = () => document.body.textContent || '';
const HIDDEN = 'Hidden (screen left for 30+ min)';

// 결제 단추는 느리게 불러온다 → 불러오기에 쓰는 시계는 진짜로 둔다.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); });
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); });

describe('30분 넘게 비운 결제 화면은 손님이 적은 것만 가린다', () => {
  it('30분까지는 보이고, 넘으면 곧바로 호텔과 편명이 가려지지만 날짜와 결제 단추는 그대로다', async () => {
    await openPaymentLeftFor(0, HOTEL_TRIP);
    pass(29);
    expect(page()).toContain('FIXTURE HOTEL');
    expect(page()).toContain('ZZ0001');
    act(() => { vi.advanceTimersByTime(MIN + 2_000); }); // 30분을 넘긴 뒤 곧바로 — 다음 검사까지 보이지 않는다
    expect(page()).not.toMatch(/FIXTURE HOTEL|ZZ0001/);
    expect(page()).toContain(HIDDEN);
    expect(page()).toContain('2099-09-01');
    expect(paying()).toBe(true);
  });

  it('카드로 고른 목적지는 가리지 않는다', async () => {
    await openPaymentLeftFor(0);
    pass(31);
    expect(page().split(HIDDEN)).toHaveLength(2); // 편명 한 곳
  });

  it('한번 가리면 다시 손대도 보여 주지 않는다', async () => {
    await openPaymentLeftFor(0, HOTEL_TRIP);
    pass(31);
    press('Pay');
    pass(1);
    expect(page()).not.toMatch(/FIXTURE HOTEL|ZZ0001/);
  });

  // Astra 776cdbad: 화면만 가려서, 다음 손님이 앞 손님의 이름과 연락처로 결제할 수 있었다.
  it('가린 뒤에는 새 결제도 장바구니 담기도 막고, "수정"에서 다시 적게 한다', async () => {
    await openPaymentLeftFor(0, TRIP);
    expect(page()).toMatch(/open.*Add to cart/);
    pass(31);
    expect(page()).toContain('closed');
    expect(page()).not.toContain('Add to cart');
    expect(page()).toContain('tap "Edit quote" and enter your contact details again');
    press('Edit quote');
    expect(props().returning).toMatchObject({ cleared: true, values: { state: { origin: 'ICN' } } });
    expect(JSON.stringify(props().returning)).not.toMatch(/FIXTURE GUEST|821000000000/);
  });

  it('오래 전에 고른 여정이라도 방금 연 결제 화면은 가리지 않는다', async () => {
    await openPayment();
    pass(1);
    expect(page()).not.toContain(HIDDEN);
    expect(page()).toContain('open');
  });
});

describe('차터 여정은 마지막으로 손댄 때부터 24시간만 — 결제 화면과 페이지', () => {
  it('취소 규정을 읽어도 늘어나지 않는다: 24시간이 되면 결제 화면이 치워지고 앞 손님 정보가 남지 않는다', async () => {
    await openPayment();
    press('Cancellation policy');
    pass(10);
    expect(paying()).toBe(false);
    expect(screen.getByText('wizard for a new guest')).toBeTruthy();
  });

  it('컴퓨터가 잠든 사이 24시간이 지났으면, 깨자마자 "수정"을 눌러도 앞 손님 정보가 열리지 않는다', async () => {
    await openPayment();
    vi.setSystemTime(Date.now() + 10 * MIN);
    press('Edit quote');
    expect(screen.getByText('wizard for a new guest')).toBeTruthy();
    expect(props().returning).toBeNull();
  });

  // Astra 38127879: 만료를 살피기 전에 PayPal 틀을 누르면, 앞 손님의 여정이 새 24시간을 얻었다.
  it('컴퓨터가 잠든 사이 24시간이 지났으면, 첫 누름이 PayPal 틀이어도 되살아나지 않는다', async () => {
    await openPayment();
    vi.setSystemTime(Date.now() + 10 * MIN);
    act(clickPayPal);
    expect(paying()).toBe(false);
    expect(props().returning).toBeNull();
  });

  // Astra 420c238d·aeaf99ef: 자리를 뜬 손님 다음에 온 손님이 같은 탭에서 "수정"을 누르면 앞 손님의 연락처·호텔이 다시 채워졌다.
  it('"수정"은 고른 여정만 돌려주고(손댄 때도 그대로) 연락처는 페이지에도 남기지 않는다', async () => {
    await openPayment();
    const before = Date.now();
    press('Edit quote');
    expect(screen.getByText('wizard for ICN')).toBeTruthy();
    expect(props().returning).toMatchObject({ values: { state: { origin: 'ICN', destinationKey: 'seoul-central', startDate: '2099-09-01' } }, step: 5, ts: before - (24 * 60 - 5) * MIN });
    expect(JSON.stringify(props().returning)).not.toMatch(/FIXTURE GUEST|821000000000/);
  });

  it('수정 화면이 만료되면 페이지가 들고 있던 원본도 버린다', async () => {
    await openPayment();
    press('Edit quote');
    act(() => props().onExpire());
    expect(props().returning).toBeNull();
  });

  it('결제 단추를 누르면 그때부터 다시 센다 — 결제 도중에 화면이 치워지지 않는다', async () => {
    await openPayment();
    press('Pay');
    pass(60);
    expect(paying()).toBe(true);
    pass(24 * 60);
    expect(paying()).toBe(false);
  });

  it.each<[string, () => void]>([
    ['다른 창으로 옮겨 가기만 한 것은', () => { fireEvent(window, new Event('blur')); }],
    ['PayPal 틀로 초점만 옮긴 것은', clickPayPal],
  ])('%s 손댄 것이 아니다', async (_name, act1) => {
    await openPayment();
    act(act1);
    pass(10);
    expect(paying()).toBe(false);
  });
});
