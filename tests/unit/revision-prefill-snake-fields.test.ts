// 2026-12-09: "다시 만들기"가 손님이 고른 값 6칸을 빈 채로 미리 채우던 구멍.
//   저장(planPersister.persistPlan)은 snake 이름(bucket_dishes·spice_level·tour_pace·price_range·want_accom·accom_budget),
//   미리 채우기(extractPlannerValuesFromPlan, 예전엔 RevisionCard.tsx 안)는 camel 이름만 읽었다.
//   이 시험은 진짜 저장 함수가 쓴 문서를 그대로 미리 채우기에 넣어, 저장 이름과 읽기 이름이 어긋나면 깨진다.
//   음식 취향 칩(dietPrefs)은 저장 이름 `dietary`(= 취향 + 식이 안전 값을 합친 것)에만 있다 → 취향 3개만 걸러 읽는다
//   (운영자 2026-12-09 "같이 고침"). 식이 안전 값은 `dietaryRestrictions` 에서만 읽고, 취향 칸으로 새지 않는다.
import { describe, it, expect, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

vi.mock('../../api/_shared/telegram-throttle.js', () => ({
  throttledTelegramAlert: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_ai_core/qualityMetrics.js', () => ({
  computeQualityScore: () => ({
    score: 80,
    metrics: {
      dietary_violation: { count: 0 },
      unverified_restaurant: { count: 0 },
      language_mismatch: { count: 0 },
      route_failure: { count: 0 },
    },
  }),
}));

import { persistPlan } from '../../api/_ai_core/planPersister.js';
import { extractPlannerValuesFromPlan } from '../../src/pages/PlanDetailPage/lib/revisionPrefill';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

const baseArgs = {
  itinerary: { tour_title: 'Prefill', regions: ['seoul'], days: [{ day: 1, stops: [{ name: 'A' }] }] },
  uid: 'u-prefill',
  vehicle: 'sedan',
  priceKRW: 26600,
  priceUSD: 18.6,
  guestName: 'Test',
  pax: 2,
  styles: ['food'],
  area: 'seoul',
  duration: 1,
  startDate: '2026-06-01',
  email: 'test@example.com',
  specialRequest: '',
  arrival_airport: 'ICN',
  departure_airport: 'ICN',
  hotel_address: null,
  mobility: null,
  language: 'en',
  dietary: [],
  foodIndex: [],
};

async function savedPlan(bodyExtra: Record<string, unknown>, argsExtra: Record<string, unknown> = {}): Promise<PlanDocument> {
  const db = createFakeFirestore();
  await persistPlan(db, { ...baseArgs, ...argsExtra, body: { regions: ['seoul'], adults: 2, children: 0, ...bodyExtra } });
  const entry = Object.entries(db.__dump()).find(([path]) => path.startsWith('plans/'));
  expect(entry).toBeTruthy();
  return entry![1] as PlanDocument;
}

describe('다시 만들기 미리 채우기 — 저장된 손님 값이 그대로 돌아온다', () => {
  it('persistPlan 이 저장한 6칸을 extractPlannerValuesFromPlan 이 읽는다', async () => {
    const plan = await savedPlan({
      bucketDishes: ['bibimbap', 'tteokbokki'],
      spiceLevel: 'hot',
      tourPace: 'half',
      priceRange: 'mid',
      wantAccom: true,
      accomBudget: '200k',
    });
    const v = extractPlannerValuesFromPlan(plan);
    expect(v.bucketDishes).toEqual(['bibimbap', 'tteokbokki']);
    expect(v.spiceLevel).toBe('hot');
    expect(v.tourPace).toBe('half');
    expect(v.priceRange).toBe('mid');
    expect(v.wantAccom).toBe(true);
    expect(v.accomBudget).toBe('200k');
  });

  it('음식 취향 칩: 저장된 `dietary` 에서 취향 3개만 돌아오고, 식이 안전 값은 dietaryRestrictions 에만 남는다', async () => {
    // handlerCore 는 persistPlan 에 dietary = dietPrefs + dietaryRestrictions 합친 값을 넘긴다.
    const plan = await savedPlan(
      { dietPrefs: ['Seafood', 'Street'], dietaryRestrictions: ['Halal'] },
      { dietary: ['Seafood', 'Street', 'Halal'] },
    );
    expect(plan.input?.dietary).toEqual(['Seafood', 'Street', 'Halal']);
    const v = extractPlannerValuesFromPlan(plan);
    expect(v.dietPrefs).toEqual(['Seafood', 'Street']);
    expect(v.dietaryRestrictions).toEqual(['Halal']);
  });

  it('음식 취향 칩: 식이 안전 값만 있으면 취향 칸은 비고, 대소문자·중복·모르는 값은 정리된다', async () => {
    const onlySafety = extractPlannerValuesFromPlan(
      await savedPlan({ dietaryRestrictions: ['Vegan'] }, { dietary: ['Vegan', 'Vegetarian'] }),
    );
    expect(onlySafety.dietPrefs).toBeUndefined();
    expect(onlySafety.dietaryRestrictions).toEqual(['Vegan']);

    const messy = extractPlannerValuesFromPlan({
      input: { dietary: ['street', ' Meat ', 'Meat', 'Nuts', 'Halal'], dietPrefs: ['Seafood'] },
    } as unknown as PlanDocument);
    expect(messy.dietPrefs).toEqual(['Seafood', 'Street', 'Meat']);
    expect(messy.dietaryRestrictions).toBeUndefined();
  });

  it('손님이 고르지 않은 칸은 비운 채 둔다 (빈 값을 새로 만들지 않음)', async () => {
    const v = extractPlannerValuesFromPlan(await savedPlan({}));
    expect(v.dietPrefs).toBeUndefined();
    expect(v.bucketDishes).toBeUndefined();
    expect(v.spiceLevel).toBeUndefined();
    expect(v.tourPace).toBeUndefined();
    expect(v.priceRange).toBeUndefined();
    expect(v.accomBudget).toBeUndefined();
  });

  it('옛 문서(camel 이름으로 저장된 것)도 그대로 읽는다', () => {
    const v = extractPlannerValuesFromPlan({
      input: { bucketDishes: ['kimchi'], spiceLevel: 'mild', tourPace: 'full', priceRange: 'low', wantAccom: false, accomBudget: '100k' },
    } as unknown as PlanDocument);
    expect(v.bucketDishes).toEqual(['kimchi']);
    expect(v.spiceLevel).toBe('mild');
    expect(v.tourPace).toBe('full');
    expect(v.priceRange).toBe('low');
    expect(v.wantAccom).toBe(false);
    expect(v.accomBudget).toBe('100k');
  });
});
