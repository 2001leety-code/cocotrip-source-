// @vitest-environment jsdom
//
// 2026-12-09: "다시 만들기" 전 구간 — 저장 문서 → RevisionCard 가 쓰는 스냅숏(진짜 write/read) + 옛 URL 값
//   → PlannerPage 가 합치는 식 → 진짜 WizardForm → 위자드가 보내는 값.
//   꼭 고칠 것 1: 식사 예산·매운맛·꼭 먹을 음식이 스냅숏에는 실렸지만 위자드까지 안 갔다.
//   꼭 고칠 것 2: 스냅숏 취향 칸이 비면 옛 URL 길(`dietary` 그대로)로 넘어가 할랄이 숨은 취향 칩이 됐다.
//   PlannerPage 의 합치는 식은 컴포넌트 안에 있어 아래 mergeLikePlannerPage 로 옮겨 적었다 — 같은 줄이
//   PlannerPage/RevisionCard 에 있는지는 맨 아래 소스 잠금이 본다.
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WizardForm, type WizardInitialValues } from '../../src/components/WizardForm';
import type { PlannerFormValues } from '../../src/components/PlannerForm';
import { extractPlannerValuesFromPlan, savedDietPrefsForRevision } from '../../src/pages/PlanDetailPage/lib/revisionPrefill';
import { writePlannerRevisionSnapshot, readPlannerRevisionSnapshot } from '../../src/pages/PlannerPage/lib/plannerRevisionSnapshot';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

void React;

vi.mock('../../src/lib/firebase', () => ({ auth: { currentUser: null } }));
vi.mock('../../src/lib/firebase-auth.js', () => ({ auth: { currentUser: null } }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (user: null) => void) => { callback(null); return () => {}; },
}));
vi.mock('../../src/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('../../src/lib/analytics', () => ({ trackEvent: vi.fn(), markPlannerPendingComplete: vi.fn() }));

// 위자드 관문을 통과하는 최소 값(planner-preview-journey 와 같은 값) — 식이·음식 칸만 저장 문서에서 온다.
const BASE: WizardInitialValues = {
  reservationStatus: 'flight', arrivalAirport: 'PUS', arrivalTime: '09:00',
  regions: ['Busan'], categories: ['Kpop'], pax: 2,
  startDate: '2099-01-10', endDate: '2099-01-12',
};

function mergeLikePlannerPage(planId: string, inp: Record<string, unknown>): WizardInitialValues {
  const snap = readPlannerRevisionSnapshot(planId)?.values;
  const urlDiet = (savedDietPrefsForRevision(inp) || []).join(',');
  // = RevisionCard 의 prefillDietaryRestrictions(옛 allergies 승격 포함) — 아래 소스 잠금이 그 줄을 묶는다.
  const urlRestr = (Array.isArray(inp.dietaryRestrictions)
    ? inp.dietaryRestrictions as string[]
    : (Array.isArray(inp.allergies) ? inp.allergies as string[] : []).filter((v) => ['Halal', 'Vegan', 'Vegetarian'].includes(v))
  ).join(',');
  return {
    ...BASE,
    dietary: snap?.dietPrefs || urlDiet.split(',').filter(Boolean),
    dietaryRestrictions: snap?.dietaryRestrictions || urlRestr.split(',').filter(Boolean),
    priceRange: snap?.priceRange,
    spiceLevel: snap?.spiceLevel,
    bucketDishes: snap?.bucketDishes,
  };
}

async function submitRevision(input: Record<string, unknown>): Promise<PlannerFormValues> {
  const planId = 'plan-revision-test';
  writePlannerRevisionSnapshot(planId, extractPlannerValuesFromPlan({ input } as unknown as PlanDocument), {
    reasonCodes: [], note: '', avoidStopNames: [],
  });
  const iv = mergeLikePlannerPage(planId, input);
  const onSubmit = vi.fn<(values: PlannerFormValues) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
  render(<MemoryRouter><WizardForm initialValues={iv} isLoading={false} onSubmit={onSubmit} /></MemoryRouter>);
  if ((iv.dietaryRestrictions || []).length || (iv.dietary || []).some((v) => ['Halal', 'Vegan', 'Vegetarian'].includes(v))) {
    // 식이 안전 값이 있으면 손님이 음식 단계에서 동의를 다시 체크해야 넘어간다(동의 시각은 저장하지 않는다).
    const stepButtons = await screen.findAllByRole('button', { name: /^Step \d+:/ });
    const food = stepButtons.find((b) => /food|dining|meal|eat/i.test(b.getAttribute('aria-label') || ''));
    expect(food, stepButtons.map((b) => b.getAttribute('aria-label')).join(' | ')).toBeTruthy();
    fireEvent.click(food!);
    fireEvent.click(await screen.findByRole('checkbox', { name: /dietary information/i }));
  }
  const review = await screen.findByRole('button', { name: 'Step 5: Review + free preview' });
  await waitFor(() => expect(review).not.toBeDisabled());
  fireEvent.click(review);
  fireEvent.click(await screen.findByRole('button', { name: 'See day one free' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  return onSubmit.mock.calls[0][0];
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear(); sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('다시 만들기 — 저장 문서에서 위자드가 보내는 값까지', () => {
  it('꼭 1: 식사 예산·매운맛·꼭 먹을 음식이 위자드를 거쳐 그대로 다시 나간다 + 취향 칩도', async () => {
    const sent = await submitRevision({
      dietary: ['Seafood', 'Street'], dietaryRestrictions: [],
      price_range: 'Budget', spice_level: 'hot', bucket_dishes: ['bibimbap', 'tteokbokki'],
    });
    expect(sent.priceRange).toBe('Budget');
    expect(sent.spiceLevel).toBe('hot');
    expect(sent.bucketDishes).toEqual(['bibimbap', 'tteokbokki']);
    expect(sent.dietPrefs).toEqual(['Seafood', 'Street']);
    expect(sent.dietaryRestrictions).toBeUndefined();
  });

  it('꼭 2·(가): 할랄만 고른 새 문서 → 취향 칸 빈칸(숨은 Halal 없음), 식이 안전 칸 Halal', async () => {
    const sent = await submitRevision({ dietary: ['Halal'], dietaryRestrictions: ['Halal'], price_range: 'Any' });
    expect(sent.dietPrefs).toBeUndefined();
    expect(sent.dietaryRestrictions).toEqual(['Halal']);
    // 기본값 문서: 세 칸은 고치기 전처럼 안 실린다('Any' = 위자드 기본값, 매운맛·꼭 먹을 음식 = 저장 안 됨).
    expect(sent.priceRange).toBeUndefined();
    expect(sent.spiceLevel).toBeUndefined();
    expect(sent.bucketDishes).toBeUndefined();
  });

  it('allergies 시절 옛 문서: 할랄은 식이 안전 칸으로 오고 숨은 취향 칩으로는 안 온다', async () => {
    const sent = await submitRevision({ dietary: ['Halal', 'Nuts'], allergies: ['Halal', 'Nuts'] });
    expect(sent.dietaryRestrictions).toEqual(['Halal']);
    expect(sent.dietPrefs).toEqual(['Nuts']);
  });

  it('(나): 식이 안전 칸이 없는 옛 문서 → 할랄은 식이 안전 칸으로 옮겨 동의를 받고 보낸다(2026-12-23)', async () => {
    const sent = await submitRevision({ dietary: ['Seafood', 'Halal'] });
    expect(sent.dietPrefs).toEqual(['Seafood']);
    expect(sent.dietaryRestrictions).toEqual(['Halal']);
  });
});

describe('소스 잠금 — 위 mergeLikePlannerPage 가 실제 줄과 같다', () => {
  const plannerPage = readFileSync(resolve(process.cwd(), 'src/pages/PlannerPage/index.tsx'), 'utf8');
  const revisionCard = readFileSync(resolve(process.cwd(), 'src/pages/PlanDetailPage/components/RevisionCard.tsx'), 'utf8');
  it('PlannerPage 가 스냅숏의 세 칸을 위자드로 넘기고, 취향 칸은 스냅숏 → prefillDiet 순서다', () => {
    expect(plannerPage).toMatch(/priceRange:\s*snapshotValues\?\.priceRange/);
    expect(plannerPage).toMatch(/spiceLevel:\s*snapshotValues\?\.spiceLevel/);
    expect(plannerPage).toMatch(/bucketDishes:\s*snapshotValues\?\.bucketDishes/);
    expect(plannerPage).toMatch(/dietary:\s*snapshotValues\?\.dietPrefs\s*\|\|\s*\(searchParams\.get\('prefillDiet'\)/);
    expect(plannerPage).toMatch(/dietaryRestrictions:\s*snapshotValues\?\.dietaryRestrictions\s*\|\|\s*\(searchParams\.get\('prefillDietaryRestrictions'\)/);
  });
  it('RevisionCard 의 prefillDiet 가 스냅숏과 같은 규칙(savedDietPrefsForRevision)을 쓰고, 식이 안전 칸 규칙이 그대로다', () => {
    expect(revisionCard).toMatch(/setIfArr\('prefillDiet',\s*savedDietPrefsForRevision\(inp\)\)/);
    // savedDietPrefsForRevision 의 "보이는 칩" 규칙이 기대는 줄: 정식 배열, 없으면 옛 allergies 의 세 값만.
    expect(revisionCard).toMatch(/Array\.isArray\(dietaryRestrictionsRaw\)\s*\?\s*dietaryRestrictionsRaw\s*:\s*Array\.isArray\(legacyAllergiesRaw\)/);
    expect(revisionCard).toMatch(/\['Halal', 'Vegan', 'Vegetarian'\]\.includes\(v\)\)\s*:\s*undefined;\s*setIfArr\('prefillDietaryRestrictions',\s*dietaryRestrictionsForPrefill\)/);
  });
});
