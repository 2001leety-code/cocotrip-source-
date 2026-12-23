/* eslint-disable @typescript-eslint/no-explicit-any -- 합성 일정 조각. */
/**
 * 식이 손님에게 맞는 식당을 골라도, 그 아래 모델이 쓴 추천 메뉴와 팁에 고기 요리가 붙어 나왔다. 글 검사는 영어와
 * 한국어만 읽어 일본어·중국어 팁은 그냥 지나갔다 → 저장 전에 서버가 확인한 문구만 남기고, 저장된 일정에서는 숨긴다.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { keepCheckedFoodText } from '../../api/_ai_core/revisitPolicy.js';
import { pass3Enrich } from '../../api/_ai_core/threePassPipeline.js';
import { describeDietaryEvidence } from '../../api/_shared/dietary-trust.js';
import { recommendedForDiets, showsDishList } from '../../api/_shared/diet-dishes.js';
import { projectPublicPlan } from '../../src/lib/publicPlanProjection.js';

const INDEX = [
  { name: '합성국숫집', nameEn: 'Synthetic Noodles', city: 'seoul', tag: 'vegan', verification_status: 'vegan_options', address: '서울특별시 중구 세종대로 1', lat: 37.56, lng: 126.97 },
  { name: '합성할랄집', nameEn: 'Synthetic Halal', city: 'seoul', tag: 'halal', verification_status: 'muslim_friendly', address: '서울특별시 중구 세종대로 2', lat: 37.56, lng: 126.97 },
];
const trip = (name: string, tip: string) => ({ days: [{ day: 1, city: 'Seoul', stops: [
  { order: 1, category: 'market', name: '합성시장', tip: '시장 팁', recommended_items: ['육회'] },
  { order: 2, category: 'food', name, tip, recommended_items: [{ name: '소고기 비빔국수', price_krw: 9000 }], personalization_reasoning: 'You love beef.' },
] }] }) as any;

describe('새 일정 — 식당 글은 서버가 확인한 말만', () => {
  it.each([
    ['Vegan', '합성국숫집', 'vegan_options', 'ja', '牛肉麺がおすすめ。ヴィーガン対応あり。'],
    ['vegetarian', '합성국숫집', 'vegan_options', 'zh', '推荐牛肉面和猪肉饺子'],
    ['Halal', '합성할랄집', 'muslim_friendly', 'ja', '豚肉料理が人気'],
    ['Vegan', '합성국숫집', 'vegan_options', 'en', 'Try the gimbap with anchovy broth and ham'],
  ])('%s · %s', (diet, name, status, language, tip) => {
    const it = trip(name, tip);
    keepCheckedFoodText(it, { foodIndex: INDEX, dietary: ['Street', diet], language });
    const [market, food] = it.days[0].stops;
    expect(food.tip).toBe(describeDietaryEvidence(status, language));
    expect(food).not.toHaveProperty('recommended_items');
    expect(food).not.toHaveProperty('personalization_reasoning');
    expect(market).not.toHaveProperty('recommended_items');
    expect(market.tip).toBe('시장 팁');
  });

  it('식이가 없는 손님의 일정은 그대로다', () => {
    const it = trip('합성국숫집', 'Order the beef noodles.');
    const before = structuredClone(it);
    keepCheckedFoodText(it, { foodIndex: INDEX, dietary: ['Seafood'], language: 'en' });
    expect(it).toEqual(before);
  });

  it('증거를 못 찾은 식당은 문구를 지어내지 않는다(종단 게이트가 거부한다)', () => {
    const it = trip('없는식당', 'Great pork.');
    keepCheckedFoodText(it, { foodIndex: INDEX, dietary: ['Vegan'], language: 'en' });
    expect(it.days[0].stops[1].tip).toBe('Great pork.');
  });

  it('식이를 모른 채 메뉴를 새로 쓰는 단계는 식이 손님에게 돌지 않는다', async () => {
    const model = { generateContent: vi.fn(async () => { throw new Error('called'); }) };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const it = trip('합성국숫집', 'tip');
    expect(await pass3Enrich(model, it, 'en', ['Vegan'])).toBe(it);
    expect(model.generateContent).not.toHaveBeenCalled();
    await pass3Enrich(model, it, 'en', ['Seafood']);
    expect(model.generateContent).toHaveBeenCalledTimes(1);
  });

  it('저장 전 공용 후처리에서 식이 게이트보다 먼저 불린다', () => {
    const src = readFileSync('api/_ai_core/postResponsePipeline.js', 'utf8');
    const at = src.indexOf('keepCheckedFoodText(itinerary, { foodIndex: foodIndexForQuality, dietary: dietPrefs, language })');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(src.indexOf('assertFinalItineraryValid(\n'));
  });
});

describe('이미 저장된 일정 — 추천 메뉴를 숨긴다', () => {
  const plan = (input: object) => ({ planId: 'synthetic', input: { language: 'en', ...input }, itinerary: trip('합성국숫집', 'tip') });
  it('공개 보기', () => {
    expect(JSON.stringify(projectPublicPlan(plan({ dietaryRestrictions: ['Vegan'] })))).not.toContain('비빔국수');
    expect(JSON.stringify(projectPublicPlan(plan({ dietary: ['Seafood'] })))).toContain('비빔국수');
  });
  it('화면과 PDF 도 같은 함수로 가른다', () => {
    expect(showsDishList(['Halal'])).toBe(false);
    expect(showsDishList(['Seafood'])).toBe(true);
    expect(showsDishList(undefined)).toBe(true);
    for (const file of ['src/pages/PlanDetailPage/components/DayTimeline.tsx', 'src/pages/PlanDetailPage/pdfGenerator.ts']) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/showsDishList\(savedPlanDiets\(plan\??\.input\)\)/);
    }
    expect(readFileSync('src/pages/PlanDetailPage/components/StopCard.tsx', 'utf8')).toMatch(/showDishes && \(stop\.recommended_items/);
  });
  it('할랄과 비건을 함께 고르면 고기 식당이 있는 할랄 묶음은 뺀다', () => {
    expect(recommendedForDiets({ general: [1], halal: [2], vegan: [3] } as any, ['Halal', 'Vegan'])).toEqual({ vegan: [3] });
  });
});
