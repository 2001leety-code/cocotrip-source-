// @vitest-environment jsdom
//
// 2026-12-23: 비건 손님이 저장본을 이어 하거나 옛 일정을 고칠 때, 전에 고른 한국 치킨·해산물이 되살아나
//   그대로 보내졌다. 되살리는 두 길(이어 하기, 고치기) 모두 못 먹는 음식을 뺀다. 합성 값만 쓴다.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.hoisted(() => {
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0;
  (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};
});

const saved = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
const snap = vi.hoisted(() => ({ extra: {} as Record<string, unknown> }));
const foodStep = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: { planner: {} }, language: 'en' }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/notify', () => ({ requestNotifyPermission: vi.fn() }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/useWizardPersistence', () => ({
  // 화면 상태를 그대로 받는 자리 — 되살린 뒤 저장될 값(=보낼 값의 원본)을 여기서 본다.
  useWizardPersistence: (_ns: string, values: Record<string, unknown>) => { saved.current = values; return { clear: vi.fn() }; },
  loadFreshestWizardSnapshot: () => ({
    snapshot: {
      values: {
        reservationStatus: 'nothing', mainCity: 'Seoul', mainCityKey: 'seoul', extraCities: [], selectedActivities: ['Food'], freeText: '',
        dietPrefs: ['Seafood', 'Street'], dietaryRestrictions: ['Vegan'], dietaryConsentAt: '2026-12-01T00:00:00.000Z',
        bucketDishes: ['kfc', 'bibimbap'], paxInput: '2', arrivalTerminal: 'ICN_T1', ...snap.extra,
      },
      step: 4,
    },
    staleSource: null,
  }),
  clearWizardSnapshot: vi.fn(), clearPlannerWizardSnapshot: vi.fn(), markWizardDirtyExit: vi.fn(),
  PLANNER_WIZARD_NS: 'planner', PLANNER_WIZARD_PAUSED_NS: 'planner_paused',
}));
vi.mock('../../src/components/WizardForm/WizardStepHint', () => ({ WizardStepHint: () => null }));
// 음식 단계가 받은 값·함수를 그대로 잡는다(단추를 누르는 것과 같은 함수).
vi.doMock('../../src/components/WizardForm/WizardStep1Food', () => ({ WizardStep1Food: (props: Record<string, unknown>) => { foodStep.props = props; return null; } }));
for (const step of ['WizardStep0Reservation', 'WizardStep0Destination', 'WizardStep2Details', 'WizardStep3Review']) {
  vi.doMock(`../../src/components/WizardForm/${step}`, () => ({ [step]: () => null }));
}

const { WizardForm } = await import('../../src/components/WizardForm');

void React;
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); };
const food = () => ({ styles: saved.current?.dietPrefs, dishes: saved.current?.bucketDishes, diets: saved.current?.dietaryRestrictions });

const consent = () => saved.current?.dietaryConsentAt;

afterEach(() => { cleanup(); saved.current = null; snap.extra = {}; foodStep.props = null; });

describe('못 먹는 음식은 되살아나지 않는다', () => {
  it('이어 하기', async () => {
    render(<WizardForm onSubmit={vi.fn()} isLoading={false} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    await settle();
    expect(food()).toEqual({ styles: ['Street'], dishes: ['bibimbap'], diets: ['Vegan'] });
  });

  it('옛 일정 고치기', async () => {
    render(<WizardForm onSubmit={vi.fn()} isLoading={false} isRevision
      initialValues={{ regions: ['seoul'], dietary: ['Meat', 'Street'], dietaryRestrictions: ['Vegetarian'], bucketDishes: ['naengmyeon', 'bibimbap'] }} />);
    await settle();
    expect(food()).toEqual({ styles: ['Street'], dishes: ['bibimbap'], diets: ['Vegetarian'] });
  });

  it('옛 링크처럼 식이가 음식 종류 칸에 섞여 와도 뺀다', async () => {
    render(<WizardForm onSubmit={vi.fn()} isLoading={false} isRevision
      initialValues={{ regions: ['seoul'], dietary: ['Vegan', 'Seafood'], bucketDishes: ['kfc'] }} />);
    await settle();
    // 비건은 정식 식이 칸으로 옮겨져 단추에 보이고, 동의는 아직 없다(음식 단계에서 다시 받는다).
    expect(food()).toEqual({ styles: [], dishes: [], diets: ['Vegan'] });
    expect(consent()).toBeNull();
  });

  it('취향 칸에 섞인 비건을 이어 하면 동의받는 음식 단계에서 멈추고, "없음"을 고르면 어느 칸에도 안 남는다', async () => {
    snap.extra = { dietPrefs: ['Vegan', 'Street'], dietaryRestrictions: [], selectedActivities: ['Food'], arrivalTime: '10:00', dateRangeFrom: '2099-01-05', dateRangeTo: '2099-01-07' };
    render(<WizardForm onSubmit={vi.fn()} isLoading={false} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    await settle();
    expect(food()).toMatchObject({ styles: ['Street'], diets: ['Vegan'] });
    expect(consent()).toBeNull();
    expect(foodStep.props).toMatchObject({ dietaryRestrictions: ['Vegan'], dietaryConsent: false });
    act(() => (foodStep.props?.toggleDietaryRestriction as (key: string) => void)('None'));
    await settle();
    expect(food()).toMatchObject({ styles: ['Street'], diets: [] });
  });

  it('동의할 때 안 보이던 식이가 옮겨 오면 옛 동의를 쓰지 않는다', async () => {
    snap.extra = { dietPrefs: ['Vegan'], dietaryRestrictions: ['Halal'] };
    render(<WizardForm onSubmit={vi.fn()} isLoading={false} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    await settle();
    expect(food().diets).toEqual(['Halal', 'Vegan']);
    expect(consent()).toBeNull();
  });
});
