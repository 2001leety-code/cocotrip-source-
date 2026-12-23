import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectPublicPlan } from '../../api/_shared/public-plan-projection.js';
import { describeDietaryEvidence } from '../../api/_shared/dietary-trust.js';

// 공유한 일정(공개 사본)만 보고 손님이 할랄·비건·채식인지 알 수 있으면 안 된다.
const DIET = /vegan|vegetarian|halal|muslim|비건|채식|할랄|무슬림|ヴィーガン|ハラール|ムスリム|纯素|清真|穆斯林/i;
type Out = { itinerary: { tour_title?: string; recommended_restaurants?: unknown; days: { theme?: string; stops: Record<string, unknown>[] }[] } };

function makePlan(input: Record<string, unknown>, tip = 'Order the set menu') {
  return {
    isPublic: true, title: 'Vegan Seoul',
    input: { language: 'en', nights: 1, ...input },
    itinerary: {
      tour_title: 'Halal and vegan Seoul',
      arrival_guide: { airport: 'ICN', steps: [{ step: 1, title: 'Eat', instruction: 'Halal food court on B1' }, { step: 2, title: 'Train', instruction: 'Take AREX' }] },
      recommended_restaurants: { general: [], vegan: [{ name: 'Green Table' }], halal: [{ name: 'Blue Table' }] },
      days: [{ day: 1, theme: 'Vegetarian day', stops: [
        { category: 'food', name: 'Green Table', tip, tip_en: 'Vegan set', local_tag: 'Halal', description: 'Vegan place',
          dietary_tags: ['vegan'], dietary_evidence: [{ diet: 'vegan', tag: 'vegan', verification_status: 'vegan_options' }],
          recommended_items: [{ name: 'Vegan bibimbap' }, { name: 'Tea' }] },
        { category: 'culture', name: 'Seoul Central Mosque', address: 'Muslim Street 1', tip: 'Dress modestly', start_time: '10:00' },
      ] }],
    },
  };
}

describe('공유한 일정은 손님의 식이를 알려 주지 않는다', () => {
  it.each([
    ['dietaryRestrictions', { dietaryRestrictions: ['Halal'] }],
    ['dietary', { dietary: ['Vegan'] }],
    ['dietPrefs', { dietPrefs: ['Vegetarian'] }],
    ['allergies(옛 칸)', { allergies: ['halal'] }],
    ['planner_intent_v1', { planner_intent_v1: { dietaryRestrictions: ['Vegan'] } }],
  ])('%s 칸', (_name, input) => {
    const plan = makePlan(input);
    const before = JSON.stringify(plan);
    const out = projectPublicPlan(plan) as Out;
    const [food, mosque] = out.itinerary.days[0].stops;
    expect(food).toEqual({ category: 'food', name: 'Green Table', tip: 'Order the set menu', recommended_items: [{ name: 'Tea' }] });
    // 장소 이름과 주소는 그 장소의 것이라 그대로 둔다.
    expect(mosque).toMatchObject({ name: 'Seoul Central Mosque', address: 'Muslim Street 1', tip: 'Dress modestly', start_time: '10:00' });
    expect(out.itinerary.recommended_restaurants).toBeUndefined();
    expect(JSON.stringify(out).replace('Muslim Street 1', '')).not.toMatch(DIET);
    expect(JSON.stringify(out)).toContain('Take AREX');
    expect(JSON.stringify(plan)).toBe(before);
  });

  it.each(['halal_certified', 'muslim_friendly', 'vegan_restaurant', 'vegan_options'].flatMap((s) => ['ko', 'en', 'ja', 'zh'].map((l) => [s, l])))(
    '식당 확인 문구 %s (%s)', (status, language) => {
      const note = describeDietaryEvidence(status, language);
      expect(note).not.toBe('');
      const out = projectPublicPlan(makePlan({ language, dietaryRestrictions: ['Vegan'] }, note), { language }) as Out;
      expect(out.itinerary.days[0].stops[0].tip).toBeUndefined();
    });

  it('번역한 일정도 원본의 식이를 보고 거른다', () => {
    const plan = makePlan({ dietaryRestrictions: ['Halal'] });
    const translated = { input: { language: 'en' }, itinerary: { days: [{ day: 1, theme: 'ハラールの一日', stops: [{ category: 'food', name: 'Green Table', tip: '清真餐厅' }] }] } };
    const out = projectPublicPlan(translated, { language: 'ja', privateSource: plan }) as Out;
    expect(out.itinerary.days[0]).toEqual({ day: 1, stops: [{ category: 'food', name: 'Green Table' }] });
  });

  it('식이가 없는 손님의 일정은 글과 추천 식당이 그대로다', () => {
    const out = projectPublicPlan(makePlan({ dietPrefs: ['Seafood'] })) as Out;
    expect(out.itinerary.tour_title).toBe('Halal and vegan Seoul');
    expect(out.itinerary.days[0].theme).toBe('Vegetarian day');
    expect(out.itinerary.days[0].stops[0]).toMatchObject({ description: 'Vegan place', recommended_items: [{ name: 'Vegan bibimbap' }, { name: 'Tea' }] });
    expect(out.itinerary.recommended_restaurants).toEqual({ general: [], vegan: [{ name: 'Green Table' }], halal: [{ name: 'Blue Table' }] });
    expect(out.itinerary.days[0].stops[0]).not.toHaveProperty('dietary_tags');
  });

  it('공유 그림의 제목도 같은 문을 거친다', () => {
    expect(readFileSync('api/og-image.js', 'utf8')).toMatch(/tour_title: projectPublicPlan\(plan\)\.itinerary\?\.tour_title/);
  });
});
