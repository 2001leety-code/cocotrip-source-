// @vitest-environment jsdom
// 2026-12-23: 5단계의 이메일·만나는 곳은 필수(*)로 보이는데 비워도 결제까지 갔다.
//   막되, 이어하기로 돌아온 손님과 그 값이 없던 옛 저장본이 갇히지 않아야 한다.
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PAUSED_NOTE } from '../../api/_shared/sales-pause.js';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: () => ({ quote: null, loading: false, geocodingFailed: false, distanceSource: null }),
}));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }), charterWaypointsEnabled: () => false }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({
  ResumeWizardModal: ({ open, onContinue }: { open: boolean; onContinue: () => void }) =>
    open ? <button type="button" onClick={onContinue}>Continue saved charter</button> : null,
}));
vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');

const emailInput = () => screen.getByPlaceholderText('you@email.com') as HTMLInputElement;
const meetingInput = () => screen.getByPlaceholderText(/^e\.g\. L7 Myeongdong/) as HTMLInputElement;
const next = () => screen.getByRole('button', { name: 'Next' });
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });

/** 저장본을 두고 다시 들어와 이어서 하기 → 5단계 → 약관 동의까지. 저장본은 약관 동의와 손님 정보를 기억하지 않는다. */
async function resumeAtStep5(step: number, extra: Partial<WizardState> = {}) {
  const state: WizardState = {
    ...INITIAL_WIZARD_STATE,
    origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-central', startDate: '2099-09-01',
    ...extra,
  };
  localStorage.setItem('cocotrip:wizard:charter', JSON.stringify({ values: { state, manualKm: null }, step, ts: Date.now() }));
  render(<MemoryRouter><Suspense fallback={null}><CharterWizard /></Suspense></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
  await screen.findByPlaceholderText('you@email.com');
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
}

function typeNameAndPhone() {
  type(screen.getByPlaceholderText('HONG') as HTMLInputElement, 'FIXTURE');
  type(screen.getByPlaceholderText('GILDONG') as HTMLInputElement, 'GUEST');
  type(screen.getByPlaceholderText('555 123 4567') as HTMLInputElement, '2025550123');
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
  if (typeof window.matchMedia !== 'function') {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false, media: q, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    }));
  }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('차터 5단계 — 이메일과 만나는 곳', () => {
  it.each([5, 6])('이어하기로 돌아온 손님(%s단계 저장본): 연락처를 다시 적으면 넘어간다', async (step) => {
    await resumeAtStep5(step);
    typeNameAndPhone();
    expect(next()).toBeDisabled();

    type(emailInput(), 'guest@example.test');
    expect(next()).toBeDisabled();
    type(meetingInput(), '   ');
    expect(next()).toBeDisabled();
    type(meetingInput(), 'Fixture Hotel');
    expect(next()).toBeEnabled();
  });

  it('손님 정보가 든 옛 저장본: 앞 손님 값은 보이지 않고, 새로 적으면 넘어간다', async () => {
    await resumeAtStep5(5, {
      customerName: 'OLD GUEST', customerLastName: 'OLD', customerFirstName: 'GUEST', customerPhone: '+82 1000000000',
      customerEmail: 'old@example.test', meetingPlace: 'Old Hotel',
    });
    expect((screen.getByPlaceholderText('HONG') as HTMLInputElement).value).toBe('');
    expect(emailInput().value).toBe('');
    expect(meetingInput().value).toBe('');
    expect(next()).toBeDisabled();

    typeNameAndPhone();
    type(emailInput(), 'guest@example.test');
    type(meetingInput(), 'Fixture Hotel');
    expect(next()).toBeEnabled();
  });

  it('적었다가 지우거나 이메일 꼴이 아니면 다시 막힌다', async () => {
    await resumeAtStep5(5);
    typeNameAndPhone();
    type(emailInput(), 'guest@example.test');
    type(meetingInput(), 'Fixture Hotel');
    expect(next()).toBeEnabled();

    for (const wrong of ['', 'guest', 'guest@example']) {
      type(emailInput(), wrong);
      expect(next()).toBeDisabled();
    }
    type(emailInput(), ' Guest@Example.test ');
    expect(next()).toBeEnabled();
    type(meetingInput(), '');
    expect(next()).toBeDisabled();
  });

  it('6단계에 갔다가 돌아오면 적은 값이 그대로 보인다', async () => {
    await resumeAtStep5(5);
    typeNameAndPhone();
    type(emailInput(), 'guest@example.test');
    type(meetingInput(), 'Fixture Hotel');
    fireEvent.click(next());
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));

    await screen.findByPlaceholderText('you@email.com');
    expect(emailInput().value).toBe('guest@example.test');
    expect(meetingInput().value).toBe('Fixture Hotel');
  });
});

describe('새 예약을 멈춘 상품(DMZ, 2026-12-23)', () => {
  const resume = async (destinationKey: string, step: number) => {
    const state: WizardState = { ...INITIAL_WIZARD_STATE, origin: 'SEL_METRO', service: 'day_tour', destinationKey, startDate: '2099-09-01' };
    localStorage.setItem('cocotrip:wizard:charter', JSON.stringify({ values: { state, manualKm: null }, step, ts: Date.now() }));
    render(<MemoryRouter><Suspense fallback={null}><CharterWizard /></Suspense></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
    await screen.findByRole('button', { name: 'Next' });
  };
  it.each([3, 4])('%s단계에서 연락처를 적기 전에 멈췄다고 말하고 Next 를 끈다', async (step) => {
    await resume('dmz', step);
    expect(await screen.findByTestId('charter-paused-note')).toHaveTextContent(PAUSED_NOTE.en);
    expect(next()).toBeDisabled();
  });
  it('다른 목적지는 그대로 넘어간다', async () => {
    await resume('seoul-city', 4);
    expect(screen.queryByTestId('charter-paused-note')).toBeNull();
    expect(next()).toBeEnabled();
  });
});
