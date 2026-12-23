/* eslint-disable @typescript-eslint/no-explicit-any -- 합성 식당·일정 조각. */
/**
 * 할랄·비건·채식 손님의 일정 아래 "근처 추천 식당" 맨 위에 고깃집·횟집이 섞인 일반 목록이 나왔다.
 * 새 일정은 자기 식이 묶음만 만들고, 이미 저장된 일정은 화면·PDF·내보내기·공개 보기에서 일반 목록을 뺀다.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { pickRecommendedRestaurantsByStyle } from '../../api/_ai_core/recommendedRestaurants.js';
import { itineraryForGuest, recommendedForDiets, savedPlanDiets } from '../../api/_shared/diet-dishes.js';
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

describe('할랄과 채식을 함께 고른 손님 — 같은 식당이 두 조건을 모두 지켜야 한다', () => {
  const BOTH = row('Synthetic Both', 'vegan', { dietary_tags: ['halal', 'vegan'] });
  it.each([[['Halal', 'Vegan']], [['Vegetarian', 'Halal']]])('%j: 한쪽만 확인된 식당은 새 목록에 없다', (diets) => {
    expect(names(pickRecommendedRestaurantsByStyle(INDEX, TRIP, 'seoul', diets))).toEqual({ vegan: [] });
    const recs: any = pickRecommendedRestaurantsByStyle([...INDEX, BOTH], TRIP, 'seoul', diets);
    expect(names(recs)).toEqual({ vegan: ['Synthetic Both'] });
    expect(names(recommendedForDiets(recs, diets))).toEqual({ vegan: ['Synthetic Both'] });
    expect(names(pickRecommendedRestaurantsByStyle([...INDEX, BOTH], TRIP, 'seoul', diets, ['Seoul', 'Busan'] as any))).toEqual({ vegan: ['Synthetic Both'] });
  });
  it.each([
    [{ general: [1], halal: [{ name: 'Synthetic Halal BBQ' }] }],
    [{ general: [1], halal: [{ name: 'Synthetic Halal BBQ' }], vegan: [{ name: 'Synthetic Vegan' }] }],
  ])('두 조건을 확인한 표시가 없는 옛 목록은 비우고 "아직 없습니다"를 남긴다', (recs) => {
    expect(recommendedForDiets(recs as any, ['Halal', 'Vegetarian'])).toEqual({ vegan: [] });
  });
  it('새 줄마다 확인한 식이가 적혀 있고, 그 식이의 손님에게만 보인다', () => {
    const recs: any = pickRecommendedRestaurantsByStyle(INDEX, TRIP, 'seoul', ['Halal', 'Street']);
    expect(recs.halal[0].diets_checked).toEqual(['halal']);
    expect(names(recommendedForDiets(recs, ['Halal']))).toEqual({ halal: ['Synthetic Halal'] });
    const plain: any = pickRecommendedRestaurantsByStyle(INDEX, TRIP, 'seoul', ['Street']);
    expect(plain.general[0]).not.toHaveProperty('diets_checked');
  });
  it('채식만 고른 옛 일정에 남은 할랄 묶음도 고기 식당이 있어 뺀다', () => {
    expect(recommendedForDiets({ general: [1], halal: [2] } as any, ['Vegetarian'])).toEqual({ vegan: [] });
  });
});

describe('이미 저장된 일정 — 보여 줄 때 일반 목록을 뺀다', () => {
  const saved = (input: object, recs: unknown = { general: [row('Synthetic BBQ', 'general')], vegan: [row('Synthetic Vegan', 'vegan')] }) => ({ planId: 'synthetic', createdAtMs: Date.UTC(2026, 9, 1), input: { language: 'en', ...input }, itinerary: { tour_title: 'Synthetic', days: [], recommended_restaurants: recs } }) as any;
  it.each([[{ dietary: ['Vegan'] }], [{ dietary: ['Street'], dietaryRestrictions: ['Vegetarian'] }], [{ allergies: ['Vegan'] }]])('%j: 공개 보기와 내보내기에 고깃집이 없다', (input) => {
    const plan = saved(input);
    expect(JSON.stringify(projectPublicPlan(plan))).not.toContain('Synthetic BBQ');
    // 공개 보기에는 추천 목록 자체가 없다 — 요리 종류와 이름만으로 손님의 식이가 드러난다.
    expect(JSON.stringify(projectPublicPlan(plan))).not.toMatch(/Synthetic Vegan|recommended_restaurants/);
    expect(planToMarkdown(plan, { language: 'en' })).toContain('Synthetic Vegan');
    expect(planToMarkdown(plan, { language: 'en' })).not.toContain('Synthetic BBQ');
  });
  it('할랄 손님에게는 고깃집도 비건 묶음도 없고 "아직 없습니다"가 남는다', () => {
    const plan = saved({ allergies: ['Halal'] });
    // 공유받은 사람에게 빈 할랄 칸을 보이면 손님의 식이가 드러난다.
    expect(JSON.stringify(projectPublicPlan(plan))).not.toMatch(/halal|recommended_restaurants/i);
    const md = planToMarkdown(plan, { language: 'en' });
    expect(md).not.toMatch(/Synthetic (BBQ|Vegan)/);
    expect(md).toMatch(/Halal[^]*(yet|database|DB)/);
  });
  // 2026-05-05 ~ 07-10 의 비건·할랄 묶음에는 이름표만 있고 확인하지 않은 식당(횟집 등)이 들어 있었다.
  it.each([
    [{ createdAtMs: Date.UTC(2026, 5, 1) }, []],
    [{ createdAtMs: undefined }, []],
    [{ createdAtMs: undefined, createdAt: '2026-06-20T03:00:00.000Z' }, []],
    [{ createdAtMs: undefined, createdAt: '2026-08-20T03:00:00.000Z' }, ['Synthetic Vegan']],
    [{ createdAtMs: undefined, createdAt: { seconds: Date.UTC(2026, 8, 1) / 1000 } }, ['Synthetic Vegan']],
  ])('확인 표시가 없는 옛 목록은 만든 때로 가린다: %j', (when, expected) => {
    const plan = { ...saved({ dietaryRestrictions: ['Vegan'] }), ...when };
    expect(names(itineraryForGuest(plan, 'en').recommended_restaurants)).toEqual({ vegan: expected });
  });
  it('공개 보기의 번역본에도 추천 목록이 없다', () => {
    const source = saved({ dietaryRestrictions: ['Vegan'] }, { vegan: [row('Synthetic Vegan', 'vegan', { diets_checked: ['vegan'] })] });
    const first: any = projectPublicPlan(source);
    expect(JSON.stringify(first)).not.toMatch(/diets_checked|"vegan":/);
    const again: any = projectPublicPlan({ input: source.input, itinerary: first.itinerary }, { language: 'ja', privateSource: source });
    expect(again.itinerary).not.toHaveProperty('recommended_restaurants');
  });
  it('식이가 없는 손님은 전과 같다(공개 사본에는 누구의 일정이든 목록을 싣지 않는다, #1668)', () => {
    const plan = saved({ dietary: ['Seafood'], dietaryRestrictions: [] });
    expect((projectPublicPlan(plan) as any).itinerary).not.toHaveProperty('recommended_restaurants');
    expect(planToMarkdown(plan, { language: 'en' })).toContain('Synthetic BBQ');
    expect(recommendedForDiets(plan.itinerary.recommended_restaurants, savedPlanDiets(plan.input))).toBe(plan.itinerary.recommended_restaurants);
  });
  it('옛 한 줄 목록도 일반 식당이라 뺀다', () => {
    expect(recommendedForDiets([row('Synthetic BBQ', 'general')], ['Vegan'])).toEqual({ vegan: [] });
  });
  it('화면·브라우저 PDF·서버 PDF 도 같은 함수를 거친다', () => {
    expect(readFileSync('src/pages/PlanDetailPage/index.tsx', 'utf8')).toMatch(/const plan = useMemo\(\(\) => \(storedPlan \? planForGuest\(storedPlan, language\)[\s\S]*const recs = plan\.itinerary\?\.recommended_restaurants;/);
    for (const file of ['src/pages/PlanDetailPage/pdfGenerator.ts', 'api/pdf/generate.js', 'src/pages/PlanDetailPage/lib/planToMarkdown.ts']) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/itineraryForGuest\(plan, /);
    }
  });
});

it('일정 만들기 지시: 매운맛·길거리 음식·지역 음식 예시는 식이 손님에게 쓰지 않는다', () => {
  expect(buildSystemPrompt('en')).toMatch(/examples for guests WITHOUT a diet/);
});
