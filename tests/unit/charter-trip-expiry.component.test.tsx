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

type Returning = { values: { state: WizardState }; step: number; ts: number } | null;
type WizardProps = { returning: Returning; onExpire: () => void; onComplete: (s: WizardState, c: undefined, at: number) => void };
const wizard = vi.hoisted(() => ({ props: null as unknown }));
const account = vi.hoisted(() => ({ user: null as { email: string; uid?: string } | null, signOutUser: vi.fn() }));
const pay = vi.hoisted(() => ({ tell: null as null | ((w: unknown) => void) }));
const empty = vi.hoisted(() => () => null);

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: () => {} }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: account.user }) }));
vi.mock('@/lib/firebase-auth', () => ({ signOutUser: account.signOutUser }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/hooks/useQuoteCalculator', () => ({ useQuoteCalculator: () => ({ quote: null }) }));
vi.mock('@/lib/charterRouteKm', async (original) => ({ ...(await original<object>()), useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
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
  PayPalBookingButton: ({ onWindowChange }: { onWindowChange?: (w: unknown) => void }) => { pay.tell = onWindowChange || null; return <div><button type="button">Pay</button><iframe title="PayPal" tabIndex={0} /></div>; },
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

/** 마지막으로 손댄 지 23시간 55분 된 여정으로 결제 화면을 연다. */
async function openPayment(minutesAgo = 24 * 60 - 5) {
  render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
  act(() => props().onComplete(TRIP, undefined, Date.now() - minutesAgo * MIN));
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

// Astra d4c9052b·2b413b56·7631189a: 30분 뒤에 지우면 적던 손님이 잃고, 남기면 다음 손님이 본다 → 지우지 않고 덮는다.
describe('결제 화면을 30분 넘게 비우면 덮는다', () => {
  afterEach(() => { account.user = null; account.signOutUser.mockReset(); });
  const cover = () => screen.queryByRole('dialog', { name: 'Are you still there?' });

  it('적던 손님은 결제 화면을 그대로 이어 간다', async () => {
    await openPayment(0);
    const pay = screen.getByRole('button', { name: 'Pay' });
    pass(29);
    expect(cover()).toBeNull();
    pass(2);
    expect(cover()).toBeTruthy();
    expect(cover()!.textContent).not.toMatch(/FIXTURE|821000000000/);
    press('This is my booking, continue');
    expect(cover()).toBeNull();
    expect(screen.getByRole('button', { name: 'Pay' })).toBe(pay); // 새로 연 것이 아니라 같은 화면이다 — 완료 창과 QR 화면도 남는다
    pass(29);
    expect(cover()).toBeNull();
    pass(2);
    expect(cover()).toBeTruthy();
  });

  it('누르고 있는 동안은 덮지 않는다', async () => {
    await openPayment(0);
    pass(20);
    press('Pay');
    pass(20);
    expect(cover()).toBeNull();
  });

  it('다른 손님이 새로 시작하면 여정까지 모두 사라진다', async () => {
    await openPayment(0);
    pass(31);
    await act(async () => { press('I am someone else, start new'); });
    expect(paying()).toBe(false);
    expect(cover()).toBeNull();
    expect(props().returning).toBeNull();
    expect(account.signOutUser).not.toHaveBeenCalled();
  });

  it('앞 손님이 로그인해 두었으면 로그아웃한 뒤에만 새로 시작한다', async () => {
    account.user = { email: 'previous@example.test' };
    account.signOutUser.mockRejectedValueOnce(new Error('offline'));
    await openPayment(0);
    pass(31);
    await act(async () => { press('I am someone else, sign out and start new'); });
    expect(screen.getByRole('alert').textContent).toMatch(/try again/i);
    expect(cover()).toBeTruthy();
    await act(async () => { press('I am someone else, sign out and start new'); });
    expect(account.signOutUser).toHaveBeenCalledTimes(2);
    expect(paying()).toBe(false);
  });

  it('컴퓨터가 잠든 사이 30분이 지났으면, 깨자마자 누른 단추에는 닿지 않는다', async () => {
    await openPayment(0);
    vi.setSystemTime(Date.now() + 40 * MIN);
    press('Edit quote');
    expect(paying()).toBe(true);
    expect(cover()).toBeTruthy();
  });

  it('덮인 채로도 24시간이 지나면 모두 치운다', async () => {
    await openPayment(0);
    pass(24 * 60 + 1);
    expect(paying()).toBe(false);
    expect(cover()).toBeNull();
  });
});

// 2026-12-29: 결제 화면을 연 채 계정이 바뀌면 앞사람의 이름·전화가 그대로 보이고 그 이름으로 결제됐다.
describe('결제 화면에서 계정이 바뀌면', () => {
  afterEach(() => { account.user = null; });
  const open = async (user: typeof account.user) => {
    account.user = user;
    const tree = () => <MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>;
    const view = render(tree());
    act(() => props().onComplete(TRIP, undefined, Date.now()));
    await screen.findByRole('button', { name: 'Pay' });
    return (next: typeof account.user) => { account.user = next; view.rerender(tree()); };
  };
  const A = { uid: 'a', email: 'a@example.test' };
  const B = { uid: 'b', email: 'b@example.test' };

  it.each([['다른 계정', B], ['로그아웃', null]])('%s: 연락처 없이 고른 여정만 들고 5단계로 돌아간다', async (_n, next) => {
    const become = await open(A);
    become(next);
    expect(paying()).toBe(false);
    expect(props().returning).toMatchObject({ values: { state: { origin: 'ICN', destinationKey: 'seoul-central' } }, step: 5 });
    expect(JSON.stringify(props().returning)).not.toMatch(/FIXTURE GUEST|821000000000/);
  });

  it('로그인하지 않은 손님이 여기서 로그인하면 그대로 이어 간다', async () => {
    const become = await open(null);
    become(B);
    expect(paying()).toBe(true);
    expect(props().returning).toBeNull();
  });

  it('돈을 처리하거나 결과 창이 떠 있는 동안에는 치우지 않는다', async () => {
    const become = await open(A);
    act(() => pay.tell!('busy'));
    become(B);
    expect(paying()).toBe(true);
    const close = vi.fn();
    act(() => pay.tell!(close));
    expect(paying()).toBe(true);
    expect(close).not.toHaveBeenCalled(); // 결과 창을 저절로 닫지 않는다
    act(() => pay.tell!(null));
    expect(paying()).toBe(false);
  });
});
