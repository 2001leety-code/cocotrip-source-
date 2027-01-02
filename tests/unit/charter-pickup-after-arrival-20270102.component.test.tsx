// @vitest-environment jsdom
/**
 * 공항 픽업 시각이 비행기 도착보다 빠를 때 (2027-01-02). 도착 17:30 을 적어도 픽업은 처음 값 09:00 그대로 결제까지 갔다.
 * 값 계산은 진짜 것을 쓴다(야간 할증 확인). 합성 값만 쓴다.
 */
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { loadLocale } from '@/i18n';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { charterStep5Missing } from '../../src/components/charter/charterStep5Missing';
import { pickupAgainstArrival } from '../../src/components/charter/pickupAfterArrival';
import { PickupArrivalNote } from '../../src/components/charter/PickupArrivalNote';

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('../../src/components/charter/Step6Quote', () => ({ Step6Quote: ({ state }: { state: WizardState }) => <output data-testid="quote">{JSON.stringify(state)}</output> }));
vi.mock('../../src/components/charter/Step4PaxVehicle', () => ({ Step4PaxVehicle: () => <p>step four</p> }));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({ ResumeWizardModal: () => null }));
vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');
await import('../../src/components/charter/Step5DateOptions');

const DATE = '2099-09-01';
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, vehicle: 'staria', origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central',
  startDate: DATE, customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerName: 'FIXTURE GUEST',
  customerPhone: '+82 1012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', airport: { flightNumber: 'CX410', terminal: 'T1' },
};
const note = () => screen.queryByTestId('charter-pickup-arrival-note');
const times = () => document.querySelectorAll<HTMLInputElement>('input[type="time"]');
const pickup = () => times()[0];
const arrival = () => times()[1];
const setTime = (input: HTMLInputElement, value: string) => act(async () => { fireEvent.change(input, { target: { value } }); });
const next = () => screen.getByRole('button', { name: 'Next' });
const missing = () => screen.queryByTestId('charter-step5-missing');

async function open(over: Partial<WizardState> = {}) {
  render(<MemoryRouter><Suspense fallback={null}><CharterWizard onComplete={vi.fn()} returning={{ values: { state: { ...TRIP, ...over } }, step: 5, ts: Date.now() }} /></Suspense></MemoryRouter>);
  await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('5단계', () => {
  it('도착 17:30, 픽업 처음 값 09:00: 알리고 못 넘어간다. 손님이 단추를 누를 때만 픽업이 바뀐다', async () => {
    await open();
    expect(pickup().value).toBe('09:00');
    expect(note()).toBeNull();
    expect(next()).toBeEnabled(); // 도착 칸이 비면 전과 같다
    await setTime(arrival(), '17:30');
    expect(pickup().value).toBe('09:00');
    expect(note()).toHaveTextContent('Your flight arrives at 17:30, but your pickup time is 09:00.');
    expect(missing()).toHaveTextContent('Pickup time after your flight arrives');
    expect(next()).toBeDisabled();
    fireEvent.click(within(note()!).getByRole('button', { name: 'Change pickup to 17:30' }));
    expect(pickup().value).toBe('17:30');
    expect(arrival().value).toBe('17:30');
    expect(note()).toBeNull();
    expect(missing()).toBeNull();
    expect(next()).toBeEnabled();
  });

  it('픽업을 직접 고치거나 도착 시각을 비워도 풀린다', async () => {
    await open();
    await setTime(arrival(), '17:30');
    await setTime(pickup(), '18:15');
    expect(note()).toBeNull();
    expect(next()).toBeEnabled();
    await setTime(pickup(), '16:00');
    expect(next()).toBeDisabled();
    await setTime(arrival(), '');
    expect(note()).toBeNull();
    expect(next()).toBeEnabled();
  });

  it('자정을 넘기는 픽업(23:50 도착, 00:30 픽업)은 막지 않고 날짜만 확인하게 한다', async () => {
    await open({ pickupTime: '00:30' });
    await setTime(arrival(), '23:50');
    expect(note()).toHaveTextContent('Your driver comes at 00:30 on Sep 1. That is right if your flight lands at 23:50 the night before.');
    expect(within(note()!).queryByRole('button')).toBeNull();
    expect(missing()).toBeNull();
    expect(next()).toBeEnabled();
  });

  const lookUp = async (scheduledTime: string) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, found: true, flight: { flightId: 'CX410', date: DATE, scheduledTime, estimatedTime: scheduledTime, terminal: 'T1' } }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /look ?up|check flight|auto/i })); });
    expect(arrival().value).toBe(scheduledTime);
  };

  it('조회가 채운 23:50 은 바로 그 날 도착이다: 같은 날 00:30 픽업은 못 넘어간다. 시간을 비우거나 직접 적거나 픽업을 바꾸면 풀린다', async () => {
    await open({ pickupTime: '00:30' });
    await lookUp('23:50');
    expect(note()).toHaveTextContent('The flight we looked up arrives at 23:50 on Sep 1, but your pickup is at 00:30 that same day.');
    expect(note()).toHaveTextContent('If you land the night before Sep 1, please clear the arrival time.');
    expect(missing()).toHaveTextContent('Pickup time after your flight arrives');
    expect(next()).toBeDisabled();
    await setTime(arrival(), '');
    expect(note()).toBeNull();
    expect(next()).toBeEnabled();
    await setTime(arrival(), '23:50'); // 손님이 적은 시각은 어느 날인지 모른다: 전처럼 알리기만
    expect(note()).toHaveTextContent('That is right if your flight lands at 23:50 the night before.');
    expect(next()).toBeEnabled();
  });

  it('… 그 안내의 단추로 픽업을 도착 시각에 맞출 수 있다', async () => {
    await open({ pickupTime: '00:30' });
    await lookUp('23:50');
    fireEvent.click(within(note()!).getByRole('button', { name: 'Change pickup to 23:50' }));
    expect(pickup().value).toBe('23:50');
    expect(note()).toBeNull();
    expect(next()).toBeEnabled();
  });

  it('단추를 누르면 밤 할증이 새 픽업 시각으로 붙고, 누르기 전에 알린다', async () => {
    await open();
    await setTime(arrival(), '20:00');
    expect(note()).not.toHaveTextContent('night surcharge');
    await setTime(arrival(), '22:10');
    expect(note()).toHaveTextContent('20% night surcharge');
    fireEvent.click(within(note()!).getByRole('button'));
    const won = (pickupTime: string, night: boolean) => calculateQuote({ ...TRIP, pickupTime, options: { night } })!;
    expect(won('22:10', true).surchargeKRW).toBeGreaterThan(0);
    expect(document.body.textContent).toContain(won('22:10', true).subtotalKRW.toLocaleString('ko-KR'));
    await setTime(pickup(), '23:00');
    await setTime(arrival(), '');
    await setTime(pickup(), '09:00');
    expect(document.body.textContent).toContain(won('09:00', false).subtotalKRW.toLocaleString('ko-KR'));
  });

  it('예전 항공편 조회가 채운 도착 시각도 같은 규칙을 탄다(픽업은 말없이 안 바뀐다)', async () => {
    await open();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, found: true, flight: { flightId: 'CX410', date: DATE, scheduledTime: '17:30', estimatedTime: '17:42', terminal: 'T1' } }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /look ?up|check flight|auto/i })); });
    expect(arrival().value).toBe('17:42');
    expect(pickup().value).toBe('09:00');
    expect(next()).toBeDisabled();
    fireEvent.click(within(note()!).getByRole('button', { name: 'Change pickup to 17:42' }));
    expect(next()).toBeEnabled();
  });

  it('새 조회(기한이 있는 값)가 비워지면 안내도 사라지고, 바꾼 픽업은 그대로다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open();
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, found: false, flight: null, reason: 'detail_advice',
        advice: { flightId: 'CX410', date: DATE, scheduled: '17:30', changed: '17:30', arrived: false, suggestion: 'T1', expiresAt: Date.now() + 60_000 } }));
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /look ?up|check flight|auto/i })); });
      expect(next()).toBeDisabled();
      fireEvent.click(within(note()!).getByRole('button', { name: 'Change pickup to 17:30' }));
      await act(async () => { vi.advanceTimersByTime(61_000); });
      expect([pickup().value, arrival().value]).toEqual(['17:30', '']);
      expect(note()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('조회 단추가 없는 김포 출발에서도 알린다', async () => {
    await open({ origin: 'GMP', destinationKey: 'gimpo-seoul-central', airport: { flightNumber: 'OZ111' } });
    expect(screen.queryByRole('button', { name: /look ?up|check flight|auto/i })).toBeNull();
    await setTime(arrival(), '17:30');
    expect(note()).toBeTruthy();
    expect(next()).toBeDisabled();
  });

  it('서울에서 공항으로 가는 길은 건드리지 않는다', async () => {
    await open({ origin: 'SEL_METRO', destinationKey: undefined, destinationCustom: 'Incheon Airport', destName: 'Incheon Airport', destLat: 37.4491, destLng: 126.4509, airport: {} });
    if (arrival()) await setTime(arrival(), '17:30');
    expect(note()).toBeNull();
    expect(missing()).toBeNull();
  });
});

describe('규칙', () => {
  const at = (pickupTime: string, flightArrivalTime: string, over: Partial<WizardState> = {}) => ({ ...TRIP, pickupTime, flightArrivalTime, ...over }) as WizardState;

  it.each([
    ['09:00', '17:30', 'before'], ['17:29', '17:30', 'before'], ['17:30', '17:30', 'ok'], ['18:00', '17:30', 'ok'], ['09:00', '', 'ok'], ['', '17:30', 'ok'],
    ['00:30', '23:50', 'overnight'], ['04:00', '22:00', 'overnight'], ['04:01', '22:00', 'before'], ['00:00', '18:00', 'overnight'], ['09:00', '23:50', 'before'], ['23:50', '00:30', 'ok'],
  ])('픽업 %s, 도착 %s → %s', (pickupTime, flightArrivalTime, want) => {
    const state = at(pickupTime, flightArrivalTime);
    expect(pickupAgainstArrival(state)).toBe(want);
    expect(charterStep5Missing(state, true).includes('timeBeforeArrival')).toBe(want === 'before');
  });

  it.each([['00:30', '23:50', 'before'], ['00:00', '18:00', 'before'], ['23:50', '23:50', 'ok'], ['23:55', '23:50', 'ok']])('조회가 채운 도착(그 날짜의 것): 픽업 %s, 도착 %s → %s', (pickupTime, flightArrivalTime, want) => {
    expect(pickupAgainstArrival(at(pickupTime, flightArrivalTime, { flightArrivalTyped: false }))).toBe(want);
    expect(pickupAgainstArrival(at('00:30', '23:50', { flightArrivalTyped: false, startDate: '' }))).toBe('overnight');
  });

  it('공항에서 타는 공항 픽업만 본다', () => {
    for (const over of [{ origin: 'SEL_METRO' }, { origin: 'CUSTOM' }, { service: 'day_tour' }, { service: 'transfer' }, { service: 'multi_day' }] as Array<Partial<WizardState>>) {
      expect(pickupAgainstArrival(at('09:00', '17:30', over))).toBe('ok');
    }
  });

  it('네 언어로 두 시각과 날짜를 말한다', async () => {
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      const show = (state: WizardState) => render(<PickupArrivalNote state={state} patch={() => {}} language={language} nightWarning="NIGHT" />);
      show(at('09:00', '17:30'));
      for (const part of ['09:00', '17:30']) expect(note()!.textContent, language).toContain(part);
      expect(screen.getByRole('button').textContent, language).toContain('17:30');
      expect(note()!.textContent, language).not.toContain('NIGHT');
      cleanup();
      show(at('00:30', '23:50', { flightArrivalTyped: false }));
      const sep1 = { ko: '9월 1일', en: 'Sep 1', ja: '9月1日', zh: '9月1日' }[language];
      expect(note()!.textContent!.split(sep1).length - 1, language).toBe(2);
      for (const part of ['00:30', '23:50']) expect(note()!.textContent, language).toContain(part);
      cleanup();
      show(at('00:30', '23:50'));
      for (const part of ['00:30', '23:50', language === 'en' ? 'Sep 1' : '9月1日'.replace(/月|日/g, (c) => (language === 'ko' ? { 月: '월 ', 日: '일' }[c]! : c))]) expect(note()!.textContent, language).toContain(part);
      cleanup();
    }
  });
});
