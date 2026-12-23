import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectPublicPlan } from '../../api/_shared/public-plan-projection.js';

// 공유한 일정(공개 사본)만 보고 손님의 식이나 요청을 알 수 있으면 안 된다.
type Out = { title?: string; itinerary: Record<string, unknown> & { days: ({ stops: Record<string, unknown>[] } & Record<string, unknown>)[] } };

// 낱말 목록에 없는 말까지: 글 칸이 통째로 빠지지 않으면 이 표시가 남는다.
const PRIVATE = 'You avoid pork, so try the chicken.';
const LEFT_TURN = '할랄 거리 입구에서 좌회전';

function makePlan(input: Record<string, unknown>, more: Record<string, unknown> = {}) {
  return {
    isPublic: true, title: PRIVATE, tourTitle: PRIVATE,
    input: { language: 'en', nights: 1, ...input },
    itinerary: {
      tour_title: PRIVATE,
      arrival_guide: { airport: 'ICN', steps: [{ step: 1, title: PRIVATE, instruction: PRIVATE }], route_to_hotel: { method: 'taxi', est_min: 50 } },
      departure_guide: { airport: 'ICN', latest_leave_hotel: '09:00', last_minute_shopping: PRIVATE, tax_refund: { eligible: true, note: PRIVATE } },
      recommended_restaurants: { general: [], vegan: [{ name: 'Green Table' }], halal: [{ name: 'Blue Table' }] },
      days: [{ day: 1, theme: PRIVATE, intercity_transit: { method: 'KTX', from_station: 'Seoul Station', to_station: 'Busan Station', instruction: PRIVATE }, stops: [
        { category: 'food', name: 'Green Table', start_time: '12:00', tip: PRIVATE, tip_en: PRIVATE, local_tag: PRIVATE, description: PRIVATE,
          entry_fee_note: PRIVATE, reservation_note: PRIVATE, accessibility_note: PRIVATE, reservation_required: true,
          dietary_tags: ['vegan'], dietary_evidence: [{ diet: 'vegan', tag: 'vegan', verification_status: 'vegan_options' }],
          recommended_items: [{ name: 'Bibimbap', price_krw: 9000, note: 'No pork or lard, as requested.' }] },
        { category: 'culture', name: 'Seoul Central Mosque', address: 'Halal Street 1', lat: 37.53, lng: 126.99, tip: PRIVATE, start_time: '14:00' },
        { category: 'culture', name: 'Palace', lat: 37.57, lng: 126.97, start_time: '16:00',
          transit_from_prev: { method: 'walk', est_min: 7, source: 'tmap', from_label: 'Seoul Central Mosque', steps_detail: [{ mode: 'walk', description: LEFT_TURN }] } },
      ] }],
    },
    ...more,
  };
}

describe('공유한 일정은 손님의 식이와 요청을 알려 주지 않는다', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>?]>([
    ['식이 칸', { dietaryRestrictions: ['Halal'] }],
    ['저장된 취향 칸', { dietary: ['Vegan'] }],
    ['취향 칸', { dietPrefs: ['Vegetarian'] }],
    ['옛 칸', { allergies: ['halal'] }],
    ['옛 칸의 일본어', { allergies: ['ハラル'] }],
    ['옛 칸의 다른 말', { allergies: ['pork'] }],
    ['정리된 의도의 식이', { planner_intent_v1: { dietaryRestrictions: ['Vegan'] } }],
    ['꼭 먹고 싶은 음식', { planner_intent_v1: { bucketDishes: ['Vegan bibimbap'] } }],
    ['요청 글만(식이는 고르지 않음)', { specialRequest: 'Please arrange halal meals for my family.' }],
    ['길 이름과 겹치는 짧은 요청 글', { specialRequest: '할랄' }],
    ['낱말 목록에 없는 요청 글', { specialRequest: 'My mother cannot eat pork.' }],
    ['정리된 의도의 요청 글', { planner_intent_v1: { specialRequest: 'No pork please' } }],
    ['고쳐 달라며 적은 글', { planner_intent_v1: { revision: { note: 'No pork please' } } }],
    ['고치는 까닭에 적은 글', {}, { revisionReasons: [{ reason: 'food', freeText: 'No pork please' }] }],
  ])('%s', (_name, input, more) => {
    const plan = makePlan(input, more);
    const before = JSON.stringify(plan);
    const out = projectPublicPlan(plan) as Out;
    expect(JSON.stringify(out)).not.toMatch(/avoid pork|as requested|cannot eat|No pork|vegan/i);
    // 제목은 정해진 글로 바뀐다(없애면 화면마다 다른 기본 제목이 나온다).
    expect([out.title, out.itinerary.tour_title]).toEqual(['Your Korea Itinerary', 'Your Korea Itinerary']);
    expect(out.itinerary.recommended_restaurants).toBeUndefined();
    const [food, mosque, palace] = out.itinerary.days[0].stops;
    // 식이를 고른 손님에게 확인하지 않은 식당은 이름도 숨긴다. 요청 글만 있으면 장소는 그대로, 글만 빠진다.
    expect(food).toEqual(food._no_place
      ? { category: 'food', name: 'Meal (place not set)', display_name: 'Meal (place not set)', start_time: '12:00', _no_place: true }
      : { category: 'food', name: 'Green Table', start_time: '12:00', reservation_required: true });
    expect(mosque).toEqual({ category: 'culture', name: 'Seoul Central Mosque', address: 'Halal Street 1', lat: 37.53, lng: 126.99, start_time: '14:00' });
    // 길 안내는 이름에 할랄이 든 길에서도 도는 방향이 남는다.
    expect(palace.transit_from_prev).toMatchObject({ method: 'walk', est_min: 7, steps_detail: [{ mode: 'walk', description: LEFT_TURN }] });
    expect(out.itinerary).toMatchObject({ arrival_guide: { airport: 'ICN', route_to_hotel: { method: 'taxi', est_min: 50 } },
      departure_guide: { latest_leave_hotel: '09:00', tax_refund: { eligible: true } } });
    // 공항과 도시 이동은 사라지지 않고 정해진 안내로 남는다.
    const steps = (out.itinerary.arrival_guide as { steps: { title: string }[] }).steps;
    expect(steps.map((s) => s.title)).toEqual(['Immigration & Baggage', 'Get Connected (SIM / Wi-Fi)', 'Get a T-money Card', 'Cash & Cards', 'Get to Your Hotel']);
    expect(out.itinerary.days[0].intercity_transit).toEqual({ method: 'KTX', from_station: 'Seoul Station', to_station: 'Busan Station', instruction: 'KTX: Seoul Station → Busan Station' });
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('정해진 안내(재방문·조식)는 글을 뺀 뒤에도 보는 사람 언어로 남는다', () => {
    const plan = makePlan({ dietaryRestrictions: ['Halal'] });
    Object.assign(plan.itinerary.days[0].stops[0], { revisit: true, revisit_note: 'x' });
    Object.assign(plan.itinerary.days[0].stops[1], { breakfast_note: 'x' });
    const [food, last] = (projectPublicPlan(plan, { language: 'ko' }) as Out).itinerary.days[0].stops;
    expect(food.tip).toBe(food.revisit_note);
    expect(last.tip).toBe(last.breakfast_note);
    expect(String(food.tip).length).toBeGreaterThan(3);
    expect(String(last.tip).length).toBeGreaterThan(3);
  });

  it('번역한 일정도 원본을 보고 거른다', () => {
    const translated = { input: { language: 'en' }, itinerary: { days: [{ day: 1, theme: '豚肉なしの一日', stops: [{ category: 'food', name: 'Green Table', tip: '豚肉を避ける方へ' }] }] } };
    const out = projectPublicPlan(translated, { language: 'ja', privateSource: makePlan({ specialRequest: 'No pork please' }) }) as Out;
    expect(out.itinerary.days[0]).toEqual({ day: 1, stops: [{ category: 'food', name: 'Green Table' }] });
  });

  it.each([{}, { dietPrefs: ['Seafood'], specialRequest: '  ', planner_intent_v1: { specialRequest: '', revision: null, bucketDishes: ['Samgyeopsal'] }, allergies: null }, { allergies: ['none'], dietaryRestrictions: [] }])(
    '식이도 요청 글도 없는 손님의 일정은 글과 추천 식당이 그대로다 %#', (input) => {
      const out = projectPublicPlan(makePlan(input)) as Out;
      expect(out.title).toBe(PRIVATE);
      expect(out.itinerary).toMatchObject({ tour_title: PRIVATE, recommended_restaurants: { vegan: [{ name: 'Green Table' }] } });
      expect(out.itinerary.days[0]).toMatchObject({ theme: PRIVATE, intercity_transit: { instruction: PRIVATE } });
      expect(out.itinerary.days[0].stops[0]).toMatchObject({ tip: PRIVATE, recommended_items: [{ name: 'Bibimbap' }] });
      expect(out.itinerary.days[0].stops[0]).not.toHaveProperty('dietary_tags');
    });

  it('공유 그림의 제목도 같은 문을 거친다', () => {
    expect(readFileSync('api/og-image.js', 'utf8')).toMatch(/tour_title: projectPublicPlan\(plan, \{ language: lang \}\)\.itinerary\?\.tour_title/);
  });
});
