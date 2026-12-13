// @vitest-environment jsdom
/**
 * 꼭 갈 곳 1차 A5 (2026-12-09) — 위자드 상태가 드나드는 곳(되살리기 두 길 + 요청 값).
 * 이어 쓰기(저장 값) 와 다시 만들기(initialValues) 둘 다 칩이 그대로 돌아오고, 깨진 값·옛 값은 빈 목록.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => {
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0;
  (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};
  return { snapshot: null as null | { values: Record<string, unknown>; step: number } };
});

const dict = new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? k : '') });
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: { planner: dict }, language: 'en' }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/notify', () => ({ requestNotifyPermission: vi.fn() }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../../src/components/WizardForm/WizardStepHint', () => ({ WizardStepHint: () => null }));
vi.mock('@/hooks/useWizardPersistence', () => ({
  useWizardPersistence: () => ({ clear: vi.fn() }),
  loadFreshestWizardSnapshot: () => ({ snapshot: h.snapshot, staleSource: null }),
  clearWizardSnapshot: vi.fn(),
  clearPlannerWizardSnapshot: vi.fn(),
  markWizardDirtyExit: vi.fn(),
  PLANNER_WIZARD_NS: 'planner',
  PLANNER_WIZARD_PAUSED_NS: 'planner_paused',
}));

type Named = { name: string };
vi.mock('../../src/components/WizardForm/WizardStep0Reservation', () => ({
  WizardStep0Reservation: (props: { onNext: () => void }) => <button type="button" onClick={props.onNext}>예약 다음</button>,
}));
vi.mock('../../src/components/WizardForm/WizardStep0Destination', () => ({
  WizardStep0Destination: (props: { linkPlaces?: { value: Named[] } }) => (
    <p data-testid="dest-chips">{props.linkPlaces ? `[${props.linkPlaces.value.map((v) => v.name).join('|')}]` : 'no-link-prop'}</p>
  ),
}));
vi.mock('../../src/components/WizardForm/WizardStep1Food', () => ({ WizardStep1Food: () => <p>음식</p> }));
vi.mock('../../src/components/WizardForm/WizardStep2Details', () => ({ WizardStep2Details: () => <p>상세</p> }));
vi.mock('../../src/components/WizardForm/WizardStep3Review', () => ({ WizardStep3Review: () => <p>검토</p> }));

const { WizardForm } = await import('../../src/components/WizardForm');
void React;

const PLACE = { id: 'naver:1', name: 'Onion Anguk', nameKo: '어니언 안국', category: '카페', address: '서울 종로구', lat: 37.578, lng: 126.986, city: 'seoul', source: 'naver' };
const BASE = {
  reservationStatus: 'nothing', mainCity: 'Seoul', mainCityKey: 'seoul', extraCities: [], selectedActivities: ['Food'],
  freeText: '', dietPrefs: [], dietaryRestrictions: [], priceRange: 'Any', spiceLevel: 'medium', bucketDishes: [],
  dateRangeFrom: null, dateRangeTo: null, paxInput: '2', arrivalTerminal: '', departureTerminal: '', hotelAddress: '',
  arrivalTime: '', departureTime: '', tourStartTime: '09:00', tourEndTime: '21:00', luggageSmall: 0, luggageMedium: 0, luggageLarge: 0,
  wantAccom: false, accomBudget: 'moderate', recommendedZones: {}, tourPace: 'full', companions: '',
};

async function flushLazy() {
  await new Promise((r) => setTimeout(r, 0));
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); cleanup(); h.snapshot = null; });

describe('이어 쓰기 길', () => {
  it.each([
    ['저장된 1곳', [PLACE], '[Onion Anguk]'],
    ['깨진 값(글자)', 'junk', '[]'],
    ['깨진 값(모양 틀림)', [{ id: 1 }, null], '[]'],
    ['옛 저장 값(칸 없음)', undefined, '[]'],
  ])('%s', async (_l, saved, shown) => {
    h.snapshot = { values: { ...BASE, ...(saved === undefined ? {} : { mustVisitPlaces: saved }) }, step: 1 };
    render(<WizardForm onSubmit={vi.fn(async () => ({ ok: true }))} isLoading={false} />);
    await flushLazy();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    await flushLazy();
    expect((await screen.findByTestId('dest-chips', {}, { timeout: 5000 })).textContent).toBe(shown);
  });
});

describe('다시 만들기 길(initialValues)', () => {
  it.each([
    ['1곳', [PLACE], '[Onion Anguk]'],
    ['6곳 → 5곳', Array.from({ length: 6 }, (_, i) => ({ ...PLACE, id: `n:${i}`, name: `P${i}`, lat: 37 + i / 10 })), '[P0|P1|P2|P3|P4]'],
    ['깨진 값', { nope: true }, '[]'],
  ])('%s', async (_l, iv, shown) => {
    render(<WizardForm onSubmit={vi.fn(async () => ({ ok: true }))} isLoading={false} isRevision
      initialValues={{ reservationStatus: 'nothing', regions: ['seoul'], mustVisitPlaces: iv }} />);
    await flushLazy();
    fireEvent.click(screen.getByRole('button', { name: '예약 다음' }));
    await flushLazy();
    expect((await screen.findByTestId('dest-chips', {}, { timeout: 5000 })).textContent).toBe(shown);
  });
});
