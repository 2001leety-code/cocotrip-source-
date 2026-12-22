// @vitest-environment jsdom
// 2026-12-23: 5단계의 이메일·만나는 곳은 필수(*)로 보이는데 비워도 결제까지 갔다.
//   막되, 이어하기로 돌아온 손님과 그 값이 없던 옛 저장본이 갇히지 않아야 한다.
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';

vi.mock('@/hooks/useQuoteCalculator', () => ({
  useQuoteCalculator: () => ({ quote: null, loading: false, geocodingFailed: false, distanceSource: null }),
}));
vi.mock('@/lib/charterRouteKm', () => ({ useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }) }));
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

/** 저장본을 두고 다시 들어와 이어서 하기 → 5단계 → 약관 동의까지. 저장본은 약관 동의를 기억하지 않는다. */
async function resumeAtStep5(extra: Partial<WizardState>, step: number) {
  const state: WizardState = {
    ...INITIAL_WIZARD_STATE,
    origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'seoul-central', startDate: '2099-09-01',
    customerName: 'FIXTURE GUEST', customerLastName: 'FIXTURE', customerFirstName: 'GUEST', customerPhone: '+82 1000000000',
    ...extra,
  };
  localStorage.setItem('cocotrip:wizard:charter', JSON.stringify({ values: { state, manualKm: null }, step, ts: Date.now() }));
  render(<MemoryRouter><Suspense fallback={null}><CharterWizard /></Suspense></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Continue saved charter' }));
  await screen.findByPlaceholderText('you@email.com');
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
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
  it.each([5, 6])('두 칸이 없던 옛 저장본(%s단계): 5단계로 돌아와 채우면 넘어간다', async (step) => {
    await resumeAtStep5({}, step);
    expect(next()).toBeDisabled();

    type(emailInput(), 'guest@example.test');
    expect(next()).toBeDisabled();
    type(meetingInput(), '   ');
    expect(next()).toBeDisabled();
    type(meetingInput(), 'Fixture Hotel');
    expect(next()).toBeEnabled();
  });

  it('둘 다 적고 돌아온 손님: 적은 값이 보이고 약관만 다시 동의하면 넘어간다', async () => {
    await resumeAtStep5({ customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel' }, 5);
    expect(emailInput().value).toBe('guest@example.test');
    expect(meetingInput().value).toBe('Fixture Hotel');
    expect(next()).toBeEnabled();
  });

  it('적었다가 지우면 다시 막힌다', async () => {
    await resumeAtStep5({ customerEmail: 'guest@example.test', meetingPlace: 'Fixture Hotel' }, 5);
    type(emailInput(), '');
    expect(next()).toBeDisabled();
    type(emailInput(), 'guest@example.test');
    expect(next()).toBeEnabled();
    type(meetingInput(), '');
    expect(next()).toBeDisabled();
  });
});
