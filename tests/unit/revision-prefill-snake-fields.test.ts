// 2026-12-09: "다시 만들기"가 손님이 고른 값 6칸을 빈 채로 미리 채우던 구멍.
//   저장(planPersister.persistPlan)은 snake 이름(bucket_dishes·spice_level·tour_pace·price_range·want_accom·accom_budget),
//   미리 채우기(extractPlannerValuesFromPlan, 예전엔 RevisionCard.tsx 안)는 camel 이름만 읽었다.
//   이 시험은 진짜 저장 함수가 쓴 문서를 그대로 미리 채우기에 넣어, 저장 이름과 읽기 이름이 어긋나면 깨진다.
//   음식 취향 칩(dietPrefs)은 저장 이름 `dietary`(= 취향 + 식이 안전 값을 합친 것)에만 있다 → 화면에 식이 안전 칩으로
//   이미 보이는 값만 빼고 읽는다(운영자 2026-12-09 "같이 고침"). 식이 안전 칸 읽기는 그대로이고, 요청에 실리는
//   식이 값(취향 ∪ 안전)은 어떤 문서 모양에서도 고치기 전과 같다(총괄 조건 가·나·다).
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
import { extractPlannerValuesFromPlan, savedDietPrefsForRevision } from '../../src/pages/PlanDetailPage/lib/revisionPrefill';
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

  it('음식 취향 칩: 진짜 저장 문서에서 취향만 돌아오고, 식이 안전 값은 dietaryRestrictions 에만 남는다', async () => {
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

  it('(가) 할랄만 고른 새 문서 → 취향 칸 빈칸, 식이 안전 칸 Halal (스냅숏·옛 URL 두 길 모두)', async () => {
    const plan = await savedPlan({ dietaryRestrictions: ['Halal'] }, { dietary: ['Halal'] });
    const v = extractPlannerValuesFromPlan(plan);
    expect(v.dietPrefs).toBeUndefined();
    expect(v.dietaryRestrictions).toEqual(['Halal']);
    expect(savedDietPrefsForRevision(plan.input)).toBeUndefined(); // = RevisionCard 의 prefillDiet 도 안 실림
  });

  // (나)(다) 고치기 전/뒤의 "다시 만들기 요청에 실리는 식이 값"을 그대로 재현해 비교한다.
  //   PlannerPage: dietary = 스냅숏 dietPrefs || prefillDiet(URL), dietaryRestrictions = 스냅숏 || prefillDietaryRestrictions(URL)
  //   위자드는 받은 그대로 요청 dietPrefs·dietaryRestrictions 로 보내고, 서버는 둘을 합친다(handlerCore dietaryAll).
  const strs = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : undefined;
  const urlParam = (v: unknown): string => (strs(v) || []).join(',');
  function requestDiets(inp: Record<string, unknown>, mode: 'before' | 'after') {
    const legacyUrlDiet = inp.dietary !== undefined && inp.dietary !== null ? inp.dietary : inp.dietPrefs;
    const snapPrefs = mode === 'before' ? strs(inp.dietPrefs) : extractPlannerValuesFromPlan({ input: inp } as unknown as PlanDocument).dietPrefs;
    const urlDiet = mode === 'before' ? urlParam(legacyUrlDiet) : urlParam(savedDietPrefsForRevision(inp));
    const prefs = snapPrefs || urlDiet.split(',').filter(Boolean);
    // 식이 안전 칸 읽기는 이번에 안 바뀌었다 — 전·후 같은 식.
    const snapRestr = extractPlannerValuesFromPlan({ input: inp } as unknown as PlanDocument).dietaryRestrictions;
    const urlRestr = Array.isArray(inp.dietaryRestrictions)
      ? urlParam(inp.dietaryRestrictions)
      : urlParam((strs(inp.allergies) || []).filter((v) => ['Halal', 'Vegan', 'Vegetarian'].includes(v)));
    const restrictions = snapRestr || urlRestr.split(',').filter(Boolean);
    return { prefs, restrictions, all: new Set([...prefs, ...restrictions]) };
  }
  const SHAPES: Record<string, Record<string, unknown>> = {
    '새: 할랄만': { dietary: ['Halal'], dietaryRestrictions: ['Halal'] },
    '새: 취향 + 할랄': { dietary: ['Seafood', 'Street', 'Halal'], dietaryRestrictions: ['Halal'] },
    '새: 비건·채식 + 고기': { dietary: ['Meat', 'Vegan', 'Vegetarian'], dietaryRestrictions: ['Vegan', 'Vegetarian'] },
    '새: 아무것도 안 고름': { dietary: [], dietaryRestrictions: [] },
    '새: 안전 칸 비었는데 dietary 에 할랄(옛 버그로 다시 저장된 것)': { dietary: ['Halal'], dietaryRestrictions: [] },
    '옛: dietaryRestrictions 없음': { dietary: ['Seafood', 'Halal'] },
    '옛: allergies 만': { dietary: ['Halal', 'Nuts'], allergies: ['Halal', 'Nuts'] },
    '옛: camel dietPrefs 만': { dietPrefs: ['Halal'] },
    '빈 문서': {},
  };

  it('(나)(다) 어떤 문서 모양이든 요청에 실리는 식이 값(취향 ∪ 안전)이 고치기 전과 같다 — 식이 안전 값이 빠지는 길 0', () => {
    for (const [name, inp] of Object.entries(SHAPES)) {
      const before = requestDiets(inp, 'before');
      const after = requestDiets(inp, 'after');
      expect([...after.all].sort(), name).toEqual([...before.all].sort());
      expect(after.restrictions, name).toEqual(before.restrictions);
    }
  });

  it('(나) 식이 안전 칸이 아예 없는 옛 문서는 취향 칸까지 고치기 전과 글자 그대로 같다', () => {
    for (const name of ['옛: dietaryRestrictions 없음', '옛: camel dietPrefs 만', '빈 문서']) {
      expect(requestDiets(SHAPES[name], 'after').prefs, name).toEqual(requestDiets(SHAPES[name], 'before').prefs);
    }
    // allergies 시절 문서: 할랄은 옛 URL 길로 식이 안전 칩에 보이므로 숨은 취향 칩 중복만 빠진다(요청 값은 위 시험대로 같다).
    expect(requestDiets(SHAPES['옛: allergies 만'], 'after').prefs).toEqual(['Nuts']);
    expect(requestDiets(SHAPES['옛: allergies 만'], 'after').restrictions).toEqual(['Halal']);
  });

  it('(다) 화면에 보이는 식이 안전 칩과 같은 값은 숨은 취향 칩으로 다시 오지 않는다(스냅숏·URL 같은 값)', () => {
    for (const [name, inp] of Object.entries(SHAPES)) {
      const after = requestDiets(inp, 'after');
      const shown = new Set(after.restrictions.map((v) => v.toLowerCase()));
      expect(after.prefs.filter((v) => shown.has(v.toLowerCase())), name).toEqual([]);
      const snap = extractPlannerValuesFromPlan({ input: inp } as unknown as PlanDocument).dietPrefs;
      expect(urlParam(savedDietPrefsForRevision(inp)), name).toBe(urlParam(snap));
    }
    expect(requestDiets(SHAPES['새: 취향 + 할랄'], 'after').prefs).toEqual(['Seafood', 'Street']);
    expect(requestDiets(SHAPES['새: 비건·채식 + 고기'], 'after').prefs).toEqual(['Meat']);
  });

  it('손님이 고르지 않은 칸은 비운 채 둔다 (빈 값을 새로 만들지 않음)', async () => {
    const v = extractPlannerValuesFromPlan(await savedPlan({}));
    expect(v.dietPrefs).toBeUndefined();
    expect(v.wantAccom).toBe(false); // persistPlan 은 want_accom = !!wantAccom 으로 저장 → 위자드 기본값(false)과 같다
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
