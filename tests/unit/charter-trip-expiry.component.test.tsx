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

type Returning = { state: WizardState; manualKm: number | null; changedAt: number } | null;
type WizardProps = { initialState?: Partial<WizardState>; returning: Returning; onExpire: () => void; onComplete: (s: WizardState, c: undefined, km: number | null, at: number) => void };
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
vi.mock('@/components/CartButton', () => ({ CartAddButton: empty }));
vi.mock('@/components/page-head/PageHead', () => ({ PageHead: empty }));
vi.mock('@/components/charter/CharterWizard', () => ({
  CharterWizard: (props: WizardProps) => { wizard.props = props; return <p>wizard for {props.returning ? props.returning.state.customerName : 'a new guest'}</p>; },
}));
vi.mock('@/components/PayPalBookingButton', () => ({
  PayPalBookingButton: () => <div><button type="button">Pay</button><iframe title="PayPal" tabIndex={0} /></div>,
}));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</> }));

const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');

const MIN = 60_000;
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', vehicle: 'staria',
  startDate: '2099-09-01', pickupTime: '10:30', airport: { terminal: 'T1' }, customerName: 'FIXTURE GUEST', customerPhone: '+821000000000',
};
const props = () => wizard.props as WizardProps;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pass = (minutes: number) => act(() => { vi.advanceTimersByTime(minutes * MIN); });
const paying = () => screen.queryByRole('button', { name: 'Pay' }) !== null;

/** 다른 사이트의 틀이라 이 페이지에는 누름 대신 초점이 넘어간 것만 온다. Tab 키로 초점만 옮겨도 똑같이 보인다. */
const clickPayPal = () => { screen.getByTitle('PayPal').focus(); fireEvent(window, new Event('blur')); };

/** 마지막으로 손댄 지 23시간 55분(또는 minutesAgo) 된 여정으로 결제 화면을 연다. */
async function openPayment(minutesAgo = 24 * 60 - 5, link = '/charter') {
  render(<MemoryRouter initialEntries={[link]}><CharterNewPage /></MemoryRouter>);
  act(() => props().onComplete(TRIP, undefined, null, Date.now() - minutesAgo * MIN));
  await screen.findByRole('button', { name: 'Pay' });
}

// 결제 단추는 느리게 불러온다 → 불러오기에 쓰는 시계는 진짜로 둔다.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); });
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); });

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

  it('손댄 지 30분 안에 "수정"을 누르면 그대로 돌아가고, 손댄 때도 그대로 이어진다', async () => {
    await openPayment(29);
    const before = Date.now();
    press('Edit quote');
    expect(screen.getByText('wizard for FIXTURE GUEST')).toBeTruthy();
    expect(props().returning!.changedAt).toBe(before - 29 * MIN);
  });

  // Astra 420c238d: 자리를 뜬 손님 다음에 온 손님이 같은 탭에서 "수정"을 누르면 앞 손님의 연락처가 다시 채워졌다.
  it('30분 넘게 손대지 않은 결제 화면의 "수정"은 연락처를 돌려주지 않는다: 여정만 저장해 두고 이어 갈지 묻는다', async () => {
    await openPayment(31);
    const before = Date.now();
    press('Edit quote');
    expect(screen.getByText('wizard for a new guest')).toBeTruthy();
    expect(props().returning).toBeNull();
    const raw = localStorage.getItem('cocotrip:wizard:charter')!;
    expect(raw).not.toMatch(/FIXTURE GUEST|821000000000/);
    expect(JSON.parse(raw)).toMatchObject({ values: { state: { origin: 'ICN', destinationKey: 'seoul-central' } }, step: 5, ts: before - 31 * MIN });
  });

  it('그때 링크로 미리 채운 값이 저장본을 밀어내지 않는다', async () => {
    await openPayment(31, '/charter?service=day_tour&pax=4');
    press('Edit quote');
    expect(props().initialState).toBeUndefined(); // 미리 채운 값이 있으면 위저드가 이어 갈지 묻지 않는다
  });

  it('그때 다른 탭에서 고른 저장본이 있으면 덮지 않는다', async () => {
    await openPayment(31);
    localStorage.setItem('cocotrip:wizard:charter', 'from another tab');
    press('Edit quote');
    expect(localStorage.getItem('cocotrip:wizard:charter')).toBe('from another tab');
  });

  it('수정 화면이 만료되면 페이지가 들고 있던 원본도 버린다', async () => {
    await openPayment(1);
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
