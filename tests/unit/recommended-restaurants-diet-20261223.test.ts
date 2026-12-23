/* eslint-disable @typescript-eslint/no-explicit-any -- 합성 식당·일정 조각. */
/**
 * 할랄·비건·채식 손님의 일정 아래 "근처 추천 식당" 맨 위에 고깃집·횟집이 섞인 일반 목록이 나왔다.
 * 새 일정은 자기 식이 묶음만 만들고, 이미 저장된 일정은 화면·PDF·내보내기·공개 보기에서 일반 목록을 뺀다.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { pickRecommendedRestaurantsByStyle } from '../../api/_ai_core/recommendedRestaurants.js';
import { recommendedForDiets, savedPlanDiets } from '../../api/_shared/diet-dishes.js';
import { projectPublicPlan } from '../../src/lib/publicPlanProjection.js';
import { buildSystemPrompt } from '../../api/_ai_core/buildPrompt.js';

vi.mock('../../src/lib/firebase', () => ({ auth: { currentUser: null } }));
const { planToMarkdown } = await import('../../src/pages/PlanDetailPage/lib/planToMarkdown');

const row = (name: string, tag: string, extra = {}) => ({ name, nameEn: name, city: 'seoul', tag, lat: 37.5636, lng: 126.9826, rating: 4.5, reviewCount: 100, cuisine: tag === 'general' ? 'Korean BBQ' : 'Vegetarian', address: '서울특별시 중구 세종대로 1', ...extra });
const INDEX = [row('Synthetic BBQ', 'general'), row('Synthetic Vegan', 'vegan', { verification_status: 'vegan_options' }), row('Synthetic Halal', 'halal', { verification_status: 'muslim_friendly' })];
const TRIP = { days: [{ day: 1, city: 'Seoul', stops: [{ name: '합성광장', lat: 37.5636, lng: 126.9826 }] }, { day: 2, city: 'Busan', stops: [{ name: '합성해변', lat: 35.16, lng: 129.16 }] }] };
const names = (recs: any) => Object.fromEntries(Object.entries(recs).map(([k, v]) => [k, (v as any[]).map((r) => r.name)]));

describe('새 일정 — 식이 손님은 자기 식이 묶음만', () => {
  it.each([
    [[], undefined, { general: ['Synthetic BBQ'] }],
    [['Seafood'], undefined, { general: ['Synthetic BBQ'] }],
    [['Vegan', 'Street'], undefined, { vegan: ['Synthetic Vegan'] }],
    [['Vegetarian'], undefined, { vegan: ['Synthetic Vegan'] }],
    [['Vegan', 'Vegetarian'], undefined, { vegan: ['Synthetic Vegan'] }],
    [['Halal'], undefined, { halal: ['Synthetic Halal'] }],
    [['Vegetarian'], ['Seoul', 'Busan'], { vegan: ['Synthetic Vegan'] }],
    [[], ['Seoul', 'Busan'], { general: ['Synthetic BBQ'] }],
  ])('%j %j → %j', (diets, regions, expected) => {
    expect(names(pickRecommendedRestaurantsByStyle(INDEX, TRIP, 'seoul', diets as string[], regions as any))).toEqual(expected);
  });
});

describe('이미 저장된 일정 — 보여 줄 때 일반 목록을 뺀다', () => {
  const saved = (input: object, recs: unknown = { general: [row('Synthetic BBQ', 'general')], vegan: [row('Synthetic Vegan', 'vegan')] }) => ({ planId: 'synthetic', input: { language: 'en', ...input }, itinerary: { tour_title: 'Synthetic', days: [], recommended_restaurants: recs } }) as any;
  it.each([[{ dietary: ['Vegan'] }], [{ dietary: ['Street'], dietaryRestrictions: ['Vegetarian'] }], [{ allergies: ['Halal'] }]])('%j: 공개 보기와 내보내기에 고깃집이 없다', (input) => {
    const plan = saved(input);
    expect(JSON.stringify(projectPublicPlan(plan))).not.toContain('Synthetic BBQ');
    expect(JSON.stringify(projectPublicPlan(plan))).toContain('Synthetic Vegan');
    expect(planToMarkdown(plan, { language: 'en' })).not.toContain('Synthetic BBQ');
  });
  it('식이가 없는 손님은 전과 같다', () => {
    const plan = saved({ dietary: ['Seafood'], dietaryRestrictions: [] });
    expect(JSON.stringify(projectPublicPlan(plan))).toContain('Synthetic BBQ');
    expect(planToMarkdown(plan, { language: 'en' })).toContain('Synthetic BBQ');
    expect(recommendedForDiets(plan.itinerary.recommended_restaurants, savedPlanDiets(plan.input))).toBe(plan.itinerary.recommended_restaurants);
  });
  it('옛 한 줄 목록도 일반 식당이라 뺀다', () => {
    expect(recommendedForDiets([row('Synthetic BBQ', 'general')], ['Vegan'])).toEqual({});
  });
  it('화면·브라우저 PDF·서버 PDF 도 같은 함수를 거친다', () => {
    for (const file of ['src/pages/PlanDetailPage/index.tsx', 'src/pages/PlanDetailPage/pdfGenerator.ts', 'api/pdf/generate.js']) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/recommendedForDiets\([^\n]*recommended_restaurants, savedPlanDiets\(plan\.input\)\)/);
    }
  });
});

it('일정 만들기 지시: 매운맛·길거리 음식·지역 음식 예시는 식이 손님에게 쓰지 않는다', () => {
  expect(buildSystemPrompt('en')).toMatch(/examples for guests WITHOUT a diet/);
});
