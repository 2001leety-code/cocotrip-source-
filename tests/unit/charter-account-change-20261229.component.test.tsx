// @vitest-environment jsdom
// 2026-12-29: 차터 화면을 연 채 로그인 계정이 바뀌면 앞사람의 이름·전화·메일·호텔이 남고, 그 번호가 새 계정에 저장됐다. 합성 값만 쓴다.
import React, { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { INITIAL_WIZARD_STATE } from '../../src/components/charter/types';
import type { WizardState } from '../../src/components/charter/types';
import { charterDraft } from '../../src/components/charter/charterSnapshotContent';

type Who = { uid: string; email: string } | null;
const who = vi.hoisted(() => ({
  now: null as { uid: string; email: string } | null, loading: false, tell: new Set<() => void>(), synced: [] as Array<[string, string]>,
  profiles: {} as Record<string, { name: string; phone: string; countryCode: string }>,
}));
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
vi.mock('@/lib/charterRouteKm', async (original) => ({ ...(await original<object>()), useCharterRouteKm: () => ({ routeKm: null, routeCoords: null }), charterWaypointsEnabled: () => true }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: (who.now && who.profiles[who.now.uid]) || null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({
  useProfileContactSync: (phone?: string) => { if (who.now && (phone || '').replace(/\D/g, '').length > 6) who.synced.push([who.now.uid, phone!]); },
}));
vi.mock('@/hooks/useAuth', async () => {
  const { useSyncExternalStore } = await import('react');
  return { useAuth: () => {
    useSyncExternalStore((f) => { who.tell.add(f); return () => who.tell.delete(f); }, () => `${who.now?.uid}:${who.loading}`);
    return { user: who.now, loading: who.loading };
  } };
});
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));
vi.mock('../../src/components/charter/Step6Quote', () => ({ Step6Quote: () => <p>Step 6 quote</p> }));
vi.mock('../../src/components/coco/CocoUI', () => ({ CocoStepper: () => null }));
vi.mock('../../src/components/ResumeWizardModal', () => ({ ResumeWizardModal: ({ open }: { open: boolean }) => (open ? <p>resume?</p> : null) }));
vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

const { CharterWizard } = await import('../../src/components/charter/CharterWizard');

const A: Who = { uid: 'a', email: 'a@example.test' };
const B: Who = { uid: 'b', email: 'b@example.test' };
const TRIP: WizardState = {
  ...INITIAL_WIZARD_STATE, vehicle: 'staria', origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central',
  startDate: '2099-09-01', pickupTime: '10:30', airport: { terminal: 'T1', luggage: { large: 2 } },
};
const HOTEL = /^e\.g\. L7 Myeongdong/;
const box = (p: string | RegExp) => screen.getByPlaceholderText(p) as HTMLInputElement;
const phone = () => document.querySelector<HTMLInputElement>('input[inputmode="tel"]')!;
const typed = () => [box('HONG').value, box('GILDONG').value, phone().value, box('you@email.com').value, box(HOTEL).value, box(/KE5760|OZ521/).value];
const agreed = () => (screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked;
const signIn = (next: Who) => act(async () => { who.now = next; who.tell.forEach((f) => f()); });

/** 여정을 고른 손님이 5단계에 있다. */
async function atContacts() {
  const { step, ...values } = charterDraft(TRIP, 5);
  render(<MemoryRouter><Suspense fallback={null}><CharterWizard returning={{ values, step, ts: Date.now() }} /></Suspense></MemoryRouter>);
  await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
}
function fill() {
  const type = (el: HTMLElement, text: string) => fireEvent.change(el, { target: { value: text } });
  type(box('HONG'), 'FIXTURE'); type(box('GILDONG'), 'GUEST'); type(phone(), '1012345678');
  type(box('you@email.com'), 'guest@example.test'); type(box(HOTEL), 'Fixture Hotel'); type(box(/KE5760|OZ521/), 'ZZ001');
  if (!agreed()) fireEvent.click(screen.getAllByRole('checkbox')[0]);
}

beforeEach(() => {
  localStorage.clear();
  who.now = null; who.loading = false; who.synced.length = 0; who.profiles = {};
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network disabled in unit test'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('차터: 계정이 바뀌면', () => {
  it.each<[string, Who]>([['다른 계정이 되면', B], ['로그아웃하면', null]])('%s 앞사람의 연락처와 동의를 비우고, 고른 여정은 남긴다', async (_n, next) => {
    who.now = A;
    await atContacts();
    fill();
    expect(agreed()).toBe(true);
    await signIn(next);
    expect(typed()).toEqual(['', '', '', '', '', '']);
    expect(agreed()).toBe(false);
    expect(document.body.innerHTML).not.toMatch(/fixture|guest@|1012345678|ZZ001/i);
    expect(document.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe('2099-09-01');
    expect(screen.getByRole('button', { name: 'T1' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('앞사람의 번호가 새 계정에 저장되지 않고, 새 계정의 번호를 채운다', async () => {
    who.now = A;
    who.profiles = { b: { name: 'SECOND', phone: '010-9999-8888', countryCode: 'KR' } };
    await atContacts();
    fill();
    await signIn(B);
    expect(who.synced.filter(([uid, n]) => uid === 'b' && n.includes('1012345678'))).toEqual([]);
    expect(phone().value).toBe('1099998888');
  });

  it('로그인하지 않고 적다가 로그인하면 적은 글이 남는다', async () => {
    await atContacts();
    fill();
    await signIn(B);
    expect(typed()).toEqual(['FIXTURE', 'GUEST', '1012345678', 'guest@example.test', 'Fixture Hotel', 'ZZ001']);
    expect(agreed()).toBe(true);
  });

  it('마지막 단계에 있었으면 연락처를 적는 단계로 돌아온다', async () => {
    who.now = A;
    await atContacts();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Step 6 quote');
    await signIn(B);
    await screen.findByPlaceholderText('you@email.com', {}, { timeout: 5000 });
    expect(typed()).toEqual(['', '', '', '', '', '']);
  });
});
