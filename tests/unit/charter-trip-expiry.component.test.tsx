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

type Returning = { values: { state: WizardState; manualKm: number | null }; step: number; ts: number } | null;
type WizardProps = { returning: Returning; leftPayment?: boolean; onExpire: () => void; onComplete: (s: WizardState, c: undefined, km: number | null, at: number) => void };
const wizard = vi.hoisted(() => ({ props: null as unknown }));
const pay = vi.hoisted(() => ({ props: null as unknown }));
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
  CharterWizard: (props: WizardProps) => { wizard.props = props; return <p>wizard for {props.returning ? props.returning.values.state.origin : 'a new guest'}</p>; },
}));
vi.mock('@/components/PayPalBookingButton', () => ({
  PayPalBookingButton: (props: { bookerEmail: string }) => { pay.props = props; return <div><button type="button">Pay</button><p>Booked by {props.bookerEmail}</p><iframe title="PayPal" tabIndex={0} /></div>; },
}));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</> }));

const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');

const MIN = 60_000;
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', vehicle: 'staria',
  startDate: '2099-09-01', pickupTime: '10:30', airport: { terminal: 'T1' }, customerName: 'FIXTURE GUEST', customerPhone: '+821000000000', customerEmail: 'fixture@example.test',
};
const props = () => wizard.props as WizardProps;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pass = (minutes: number) => act(() => { vi.advanceTimersByTime(minutes * MIN); });
const paying = () => screen.queryByRole('button', { name: 'Pay' }) !== null;

/** 다른 사이트의 틀이라 이 페이지에는 누름 대신 초점이 넘어간 것만 온다. Tab 키로 초점만 옮겨도 똑같이 보인다. */
const clickPayPal = () => { screen.getByTitle('PayPal').focus(); fireEvent(window, new Event('blur')); };

/** 마지막으로 손댄 지 23시간 55분 된 여정으로 결제 화면을 연다. */
async function openPayment(minutesAgo = 24 * 60 - 5) {
  render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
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
    pass(29);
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

// Astra d4c9052b: 칸마다 가리면 결제 완료 창, QR 신고, 다시 채워진 연락처처럼 남는 곳이 계속 나왔다 → 통째로 새로 연다.
describe('30분 넘게 비운 결제 화면은 여정만 남기고 새로 연다', () => {
  it('결제 단추 안의 완료 창과 QR 화면까지 버리고, 고른 여정만 위저드에 돌려주며 까닭을 알린다', async () => {
    await openPayment(0);
    const touched = Date.now();
    expect(screen.getByText('Booked by fixture@example.test')).toBeTruthy();
    pass(29);
    expect(paying()).toBe(true);
    pass(2);
    expect(paying()).toBe(false);
    expect(props()).toMatchObject({ leftPayment: true, returning: { values: { state: { origin: 'ICN', destinationKey: 'seoul-central', startDate: '2099-09-01' } }, step: 5, ts: touched } });
    expect(JSON.stringify(props().returning) + document.body.textContent).not.toMatch(/fixture|821000000000/i);

    // 다음 손님의 결제 화면에는 다음 손님이 적은 것만 있고, 안내는 되풀이되지 않는다.
    act(() => props().onComplete({ ...TRIP, customerEmail: 'next@example.test' }, undefined, null, Date.now()));
    expect(await screen.findByText('Booked by next@example.test')).toBeTruthy();
    press('Edit quote');
    expect(props().leftPayment).toBe(false);
  });

  it('PayPal 창을 열거나 승인하면 그때부터 다시 센다 — 결제하는 중에 치워지지 않는다', async () => {
    await openPayment(0);
    pass(25);
    act(() => (pay.props as { onPayerAction: () => void }).onPayerAction());
    pass(29);
    expect(paying()).toBe(true);
    pass(2);
    expect(paying()).toBe(false);
  });

  it('몇 시간 전에 고른 여정으로 방금 결제 화면에 온 손님은 그때부터 30분이다', async () => {
    await openPayment(5 * 60);
    pass(29);
    expect(paying()).toBe(true);
    pass(2);
    expect(paying()).toBe(false);
  });

  it('컴퓨터가 잠든 사이 30분이 지났으면, 깨자마자 누른 단추에는 닿지 않는다', async () => {
    await openPayment(0);
    vi.setSystemTime(Date.now() + 40 * MIN);
    press('Edit quote');
    expect(paying()).toBe(false);
    expect(props().leftPayment).toBe(true);
  });
});
