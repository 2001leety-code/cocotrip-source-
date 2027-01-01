// @vitest-environment jsdom
// 2027-01-01: 조회가 채운 도착 시각·터미널은 5단계에 있을 때만 기한을 쟀다. 6단계나 4단계에 있는 동안 지나면 옛 값이 예약 메모로 나갔다. 합성 값만 쓴다.
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';
import { charterGuestMemo } from '../../src/components/charter/charterGuestMemo';
import { charterDraft, hasCharterChoices } from '../../src/components/charter/charterSnapshotContent';
import { applyScope, expireLookup, forBooking } from '../../src/components/charter/flightLookup';

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: () => ({
    quote: {
      mode: 'airport_transfer', source: 'matrix', vehicle: 'staria', vehicleChargeKRW: 124800, addons: [], subtotalKRW: 124800, surchargeKRW: 0, surchargePercent: 0,
      multiDayDiscountKRW: 0, multiDayDiscountPercent: 0, vatExcluded: true, vatPercent: 10, estimatedMealsKRW: 0, estimatedAttractionsKRW: 0,
      showMeals: false, showAttractions: false, includes: [], excludes: [], warnings: [], needsCustomQuote: false,
    },
    loading: false, distanceSource: null,
  }),
}));
vi.mock('@/lib/charterRouteKm', async (original) => ({ ...(await original<object>()), useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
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
const LIFE = 60_000;
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, vehicle: 'staria', origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central',
  startDate: DATE, pickupTime: '20:30', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerName: 'FIXTURE GUEST',
  customerPhone: '+82 1012345678', customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel', airport: { flightNumber: 'CX410', luggage: { large: 2 } },
};
const advice = (life = LIFE, changed = '13:50', suggestion = 'T1') => Response.json({ ok: true, found: false, flight: null, reason: 'detail_advice',
  advice: { flightId: 'CX410', date: DATE, scheduled: '13:50', changed, arrived: false, suggestion, expiresAt: Date.now() + life } });
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const arrival = () => document.querySelectorAll<HTMLInputElement>('input[type="time"]')[1];
const terminal = () => ['T1', 'T2'].find((t) => screen.getByRole('button', { name: t }).getAttribute('aria-pressed') === 'true');
const atStep5 = () => screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
const quoted = async () => JSON.parse((await screen.findByTestId('quote')).textContent!) as WizardState;
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const pay = () => screen.getByRole('button', { name: /pay|checkout/i });
const onComplete = vi.fn();

async function open() {
  render(<MemoryRouter><Suspense fallback={null}><CharterWizard onComplete={onComplete} returning={{ values: { state: TRIP }, step: 5, ts: Date.now() }} /></Suspense></MemoryRouter>);
  await atStep5();
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
}
async function lookup(response = advice()) {
  vi.mocked(fetch).mockResolvedValueOnce(response);
  await click(/look ?up|check flight|auto/i);
}

beforeEach(() => {
  localStorage.clear(); onComplete.mockClear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('조회가 채운 값의 기한은 단계를 옮겨도 이어진다', () => {
  it('6단계에서 지나면 시각과 터미널을 비우고 결제를 막고 알린다. 5단계에도 비어 있고, 다시 조회하면 이어 간다', async () => {
    await open(); await lookup();
    expect([arrival().value, terminal()]).toEqual(['13:50', 'T1']);
    await click('Next');
    expect(charterGuestMemo(await quoted())).toContain('13:50');
    expect(pay()).toBeEnabled();
    await wait(LIFE + 1000);
    const after = await quoted();
    expect(charterGuestMemo(after)).not.toContain('13:50');
    expect(after.airport).toMatchObject({ flightNumber: 'CX410', luggage: { large: 2 } });
    expect(after.airport!.terminal).toBeUndefined();
    expect([after.startDate, after.pickupTime, after.meetingPlace]).toEqual([DATE, '20:30', 'Fixture Hotel']);
    expect(pay()).toBeDisabled();
    expect(screen.getByTestId('charter-lookup-expired')).toHaveTextContent(/Terminal/);
    await click(/back|prev/i); await atStep5();
    expect([arrival().value, terminal()]).toEqual(['', undefined]);
    expect(screen.getByText(/We couldn’t verify/)).toBeVisible();
    await lookup(advice(LIFE, '14:07', 'T2'));
    expect([arrival().value, terminal()]).toEqual(['14:07', 'T2']);
    await click('Next'); await quoted();
    expect(screen.queryByTestId('charter-lookup-expired')).toBeNull();
    expect(pay()).toBeEnabled();
  });

  it('4단계에 있는 동안 지나도 비우고 알린다', async () => {
    await open(); await lookup();
    await click(/back|prev/i); await screen.findByText('step four');
    await wait(LIFE + 1000);
    // 단계를 옮길 때도 비우므로, 4단계 타이머가 한 일인지 보려면 시계를 기한 전으로 돌려놓고 넘어간다.
    vi.setSystemTime(Date.now() - LIFE);
    await click('Next'); await atStep5();
    expect([arrival().value, terminal()]).toEqual(['', undefined]);
    expect(screen.getByText(/We couldn’t verify/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('기한 전에 5단계로 돌아오면 값이 남고, 그 화면에서 지나면 비운다', async () => {
    await open(); await lookup();
    await click('Next'); await quoted();
    await wait(LIFE / 2);
    await click(/back|prev/i); await atStep5();
    expect([arrival().value, terminal()]).toEqual(['13:50', 'T1']);
    await wait(LIFE);
    expect([arrival().value, terminal()]).toEqual(['', undefined]);
    expect(screen.getByText(/We couldn’t verify/)).toBeVisible();
  });

  it('손님이 적은 시각과 고른 터미널은(조회와 같은 T1 도) 어디서 지나든 그대로다', async () => {
    await open(); await lookup();
    fireEvent.change(arrival(), { target: { value: '12:34' } });
    await click('T1');
    await click('Next'); await quoted();
    await wait(LIFE + 1000);
    const after = await quoted();
    expect([after.flightArrivalTime, after.airport!.terminal]).toEqual(['12:34', 'T1']);
    expect(pay()).toBeEnabled();
    expect(screen.queryByTestId('charter-lookup-expired')).toBeNull();
    await click(/back|prev/i); await atStep5();
    expect([arrival().value, terminal()]).toEqual(['12:34', 'T1']);
  });

  it('손님이 넣은 값뿐이면 잠들었다 깬 폰에서도 첫 누름에 결제로 간다. 기한은 함께 넘기지 않는다', async () => {
    await open(); await lookup();
    fireEvent.change(arrival(), { target: { value: '12:34' } });
    await click('T1');
    await click('Next'); await quoted();
    vi.setSystemTime(Date.now() + LIFE + 1000);
    await click(/pay|checkout/i);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ flightArrivalTime: '12:34', airport: { terminal: 'T1' } });
    expect(onComplete.mock.calls[0][0].flightLookupExpiresAt).toBeUndefined();
  });

  it('직접 지운 시각과 직접 고른 터미널뿐이면 6단계에서 알리지 않는다', async () => {
    await open(); await lookup();
    fireEvent.change(arrival(), { target: { value: '' } });
    await click('T2');
    await click('Next'); await quoted();
    await wait(LIFE + 1000);
    expect(screen.queryByTestId('charter-lookup-expired')).toBeNull();
    expect(pay()).toBeEnabled();
  });

  it('마케팅 동의는 5단계로 돌아와도 켜진 그대로 보이고, 끄면 꺼진 값이 나간다', async () => {
    await open();
    const box = () => screen.getByRole('checkbox', { name: /marketing/i });
    await click('T1');
    expect(box()).toBeChecked(); // 모두 동의
    await click('Next'); await quoted();
    await click(/back|prev/i); await atStep5();
    expect(box()).toBeChecked();
    await act(async () => { fireEvent.click(box()); });
    await click('Next'); await quoted();
    await click(/back|prev/i); await atStep5();
    expect(box()).not.toBeChecked();
    await click('Next'); await quoted();
    await click(/pay|checkout/i);
    expect(onComplete.mock.calls[0][1]).toMatchObject({ termsAgreed: true, marketingConsent: false });
  });

  it('손님이 지운 시각은 비어 있고, 자동 터미널만 비운다', async () => {
    await open(); await lookup();
    fireEvent.change(arrival(), { target: { value: '' } });
    await click('Next'); await quoted();
    await wait(LIFE + 1000);
    const after = await quoted();
    expect([after.flightArrivalTime, after.airport!.terminal]).toEqual(['', undefined]);
  });

  it('잠들어 타이머가 늦은 채 결제를 누르면 넘어가지 않고 비운다', async () => {
    await open(); await lookup();
    await click('Next'); await quoted();
    vi.setSystemTime(Date.now() + LIFE + 1000); // 시계만 앞으로, 타이머는 아직
    await click(/pay|checkout/i);
    expect(onComplete).not.toHaveBeenCalled();
    expect((await quoted()).airport!.terminal).toBeUndefined();
    expect(pay()).toBeDisabled();
  });

  it('기한 안에 결제로 가면 값이 그대로 넘어간다', async () => {
    await open(); await lookup();
    await click('Next'); await quoted();
    await click(/pay|checkout/i);
    expect(onComplete).toHaveBeenCalledTimes(1);
    const sent = onComplete.mock.calls[0][0] as WizardState;
    expect([sent.flightArrivalTime, sent.airport!.terminal]).toEqual(['13:50', 'T1']);
    expect('flightLookupExpiresAt' in forBooking(sent)).toBe(false);
  });
});

describe('기한 값의 경계', () => {
  const auto: WizardState = { ...TRIP, flightArrivalTime: '13:50', flightArrivalFor: 'CX410', flightArrivalTyped: false, flightLookupExpiresAt: 1000,
    airport: { ...TRIP.airport, terminal: 'T1', terminalLookedUp: true } };
  it('아직 안 지났거나 기한이 없거나 이미 비웠으면 같은 상태를 돌려준다', () => {
    expect(expireLookup(auto, 999)).toBe(auto);
    const none = { ...auto, flightLookupExpiresAt: undefined };
    expect(expireLookup(none, 5000)).toBe(none);
    const done = expireLookup(auto, 1000);
    expect(done).toMatchObject({ flightLookupExpiresAt: 0, flightArrivalTime: '', flightArrivalFor: '' });
    expect(expireLookup(done, 9999)).toBe(done);
  });
  it('기한이 없는 옛 방식 조회 결과는 건드리지 않는다', () => {
    const legacy = { ...auto, airport: { ...auto.airport, arrival: { scheduledTime: '13:50', lookedUp: true } } };
    expect(expireLookup(legacy, 2000)).toMatchObject({ flightArrivalTime: '13:50', airport: { terminal: 'T1' } });
  });
  it('저장본에 남지 않고, 그것만으로 이어하기 창을 띄우지 않는다. 손님이 고른 T2 와 짐은 남는다', () => {
    for (const expiry of [1000, 0]) {
      const saved = charterDraft({ ...auto, flightLookupExpiresAt: expiry }, 5).state;
      expect('flightLookupExpiresAt' in saved).toBe(false);
      expect(saved.airport).toEqual({ terminal: undefined, luggage: { large: 2 } });
      expect(hasCharterChoices({ ...INITIAL_WIZARD_STATE, flightLookupExpiresAt: expiry })).toBe(false);
    }
    expect(charterDraft({ ...auto, airport: { ...TRIP.airport, terminal: 'T2' } }, 5).state.airport).toEqual({ terminal: 'T2', luggage: { large: 2 } });
  });
  it('인천공항 픽업을 벗어나면 기한도 버린다', () => {
    expect(applyScope(auto, { ...auto, origin: 'GMP' }).flightLookupExpiresAt).toBeUndefined();
  });
});
