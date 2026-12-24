import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectPublicPlan } from '../../api/_shared/public-plan-projection.js';

// 공유한 일정(공개 사본)만 보고 손님의 식이나 요청을 알 수 있으면 안 된다.
// 식이인지 알아맞히지 않는다: 모델이 쓴 글은 누구의 일정이든 빠지고, 이동과 시각 칸은 누구의 일정이든 그대로다.
type Out = { title?: string; tourTitle?: string; itinerary: Record<string, unknown> & { tour_title?: string; days: ({ stops: Record<string, unknown>[] } & Record<string, unknown>)[] } };

const PRIVATE = 'You avoid pork, so try the chicken.';
const LEFT_TURN = '할랄 거리 입구에서 좌회전';
const ARRIVAL = [{ step: 1, title: 'Immigration', description: 'You do not eat pork, so skip the food court.', est_min: 35 }, { step: 2, title: 'No pork on the way', instruction: PRIVATE, est_min: 5 }];
const INTERCITY = { method: 'KTX', from_city: 'Seoul', to_city: 'Busan', est_min: 165, est_fare_krw: 59800, recommended_depart: '08:30', arrival_at: '11:30', booking_url: 'https://www.letskorail.com', instruction: '돼지고기를 드시지 않으니 부산역 식당가는 지나치세요.' }; // 역 이름이 없는 이동

function makePlan(input: Record<string, unknown>, more: Record<string, unknown> = {}) {
  return {
    isPublic: true, title: PRIVATE, tourTitle: PRIVATE,
    input: { language: 'en', nights: 1, ...input },
    itinerary: {
      tour_title: PRIVATE,
      arrival_guide: { airport: 'ICN', steps: ARRIVAL, route_to_hotel: { method: 'taxi', est_min: 50 } },
      departure_guide: { airport: 'ICN', latest_leave_hotel: '09:00', last_minute_shopping: PRIVATE, tax_refund: { eligible: true, note: PRIVATE } },
      recommended_restaurants: { general: [], vegan: [{ name: 'Green Table' }], halal: [{ name: 'Blue Table' }] },
      days: [
        { day: 1, date: '2027-01-03', city: 'seoul', theme: PRIVATE, stops: [
          { category: 'food', name: 'Green Table', start_time: '12:00', tip: PRIVATE, tip_en: PRIVATE, local_tag: PRIVATE, description: PRIVATE,
            entry_fee_note: PRIVATE, reservation_note: PRIVATE, accessibility_note: PRIVATE, reservation_required: true,
            dietary_tags: ['vegan'], dietary_evidence: [{ diet: 'vegan', tag: 'vegan', verification_status: 'vegan_options' }],
            recommended_items: [{ name: '純素拌飯', price_krw: 9000, note: 'No pork or lard, as requested.' }] },
          { category: 'culture', name: 'Seoul Central Mosque', address: 'Halal Street 1', tip: PRIVATE, start_time: '14:00',
            transit_from_prev: { method: 'walk', est_min: 7, instruction: LEFT_TURN, step_by_step: [LEFT_TURN], steps_detail: [{ mode: 'walk', description: LEFT_TURN }] } },
        ] },
        { day: 2, date: '2027-01-04', city: 'Busan', theme: PRIVATE, intercity_transit: INTERCITY, stops: [] },
      ],
    },
    ...more,
  };
}

describe('공유한 일정은 손님의 식이와 요청을 알려 주지 않는다', () => {
  const copies = ([
    ['식이도 요청도 없음', {}],
    ['식이 칸', { dietaryRestrictions: ['Halal'] }],
    ['옛 칸의 일본어', { allergies: ['ハラル'] }],
    ['취향 칸에 풀어 쓴 말', { dietary: ['No pork'], dietPrefs: ['純素拌飯'] }],
    ['정리된 의도', { planner_intent_v1: { dietaryRestrictions: ['Vegan'], bucketDishes: ['純素拌飯'], specialRequest: 'No pork please', revision: { note: 'No pork' } } }],
    ['요청 글', { specialRequest: 'Please arrange halal meals for my family.' }],
    ['길 이름과 겹치는 짧은 요청 글', { specialRequest: '할랄' }],
    ['고치는 까닭에 적은 글', {}, { revisionReasons: [{ reason: 'food', freeText: 'No pork please' }] }],
  ] as [string, Record<string, unknown>, Record<string, unknown>?][]);

  const HIDES_PLACES = ['식이 칸', '정리된 의도'];
  const CONFIRMED = '정리된 의도'; // 비건 손님에게 비건 메뉴를 확인한 식당은 이름을 숨기지 않는다

  it.each(copies)('%s', (_name, input, more) => {
    const plan = makePlan(input, more);
    const before = JSON.stringify(plan);
    const out = projectPublicPlan(plan) as Out;
    expect(JSON.stringify(out)).not.toMatch(/pork|돼지|as requested|vegan|純素|ハラル|halal meals/i);
    expect([out.title, out.tourTitle, out.itinerary.tour_title]).toEqual(Array(3).fill('Seoul, Busan trip (2027-01-03 ~ 2027-01-04)'));
    expect(out.itinerary).not.toHaveProperty('recommended_restaurants');
    const [food, mosque] = out.itinerary.days[0].stops;
    // 식이를 고른 손님에게 확인하지 않은 식당은 사본에서도 이름을 숨기고, 이동 글은 손님 화면과 같은 정해진 안내다(diet-dishes.js).
    if (HIDES_PLACES.includes(_name)) {
      expect(food).toEqual(_name === CONFIRMED ? { category: 'food', name: 'Green Table', start_time: '12:00', reservation_required: true }
        : { category: 'food', name: 'Meal (place not set)', display_name: 'Meal (place not set)', start_time: '12:00', _no_place: true });
      expect(mosque).toMatchObject({ name: 'Seoul Central Mosque', address: 'Halal Street 1', start_time: '14:00' });
      expect((out.itinerary.arrival_guide as { steps: object[] }).steps).toHaveLength(5);
      expect(out.itinerary).toMatchObject({ arrival_guide: { route_to_hotel: { method: 'taxi', est_min: 50 } }, departure_guide: { latest_leave_hotel: '09:00' } });
      expect(out.itinerary.days[1].intercity_transit).toMatchObject({ method: 'KTX', from_city: 'Seoul', to_city: 'Busan', est_min: 165 });
      return;
    }
    expect(food).toEqual({ category: 'food', name: 'Green Table', start_time: '12:00', reservation_required: true });
    // 장소 이름·주소·이동·시각은 칸 하나도 바뀌지 않는다.
    expect(mosque).toEqual({ category: 'culture', name: 'Seoul Central Mosque', address: 'Halal Street 1', start_time: '14:00',
      transit_from_prev: { method: 'walk', est_min: 7, instruction: LEFT_TURN, step_by_step: [LEFT_TURN], steps_detail: [{ mode: 'walk', description: LEFT_TURN }] } });
    // 도착 단계는 시간 없는 정해진 글이고, 숙소까지 걸리는 시간은 저장된 이동 칸(50분) 그대로다.
    const guide = out.itinerary.arrival_guide as { steps: { title: string; description: string; est_min: number }[] };
    expect(guide).toMatchObject({ airport: 'ICN', route_to_hotel: { method: 'taxi', est_min: 50 } });
    expect(guide.steps.map((s) => s.title)).toEqual(['Immigration & Baggage', 'Get Connected (SIM / Wi-Fi)', 'Get a T-money Card', 'Cash & Cards', 'Get to Your Hotel']);
    expect(guide.steps[4].description).toContain('AREX');
    expect(JSON.stringify(guide.steps)).not.toContain('est_min');
    expect(out.itinerary.departure_guide).toEqual({ airport: 'ICN', latest_leave_hotel: '09:00', tax_refund: { eligible: true } });
    expect(out.itinerary.days[1].intercity_transit).toEqual({ ...INTERCITY, instruction: 'Seoul → Busan, KTX' });
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('숨길 식당이 없으면 적은 말이 무엇이든 사본이 똑같다', () => {
    const [plain, ...others] = copies.filter(([name]) => !HIDES_PLACES.includes(name)).map(([, input, more]) => JSON.stringify(projectPublicPlan(makePlan(input, more))));
    for (const other of others) expect(other).toBe(plain);
  });

  it('제목은 보는 사람 언어의 도시 이름과 날짜로만 만들고, 모르는 도시 글은 싣지 않는다', () => {
    const titleOf = (plan: object, language: string) => (projectPublicPlan(plan, { language }) as Out).itinerary.tour_title;
    const plan = makePlan({});
    expect(['ko', 'en', 'ja', 'zh', 'fr'].map((l) => titleOf(plan, l).replace(/ ?\(.*/, ''))).toEqual(['서울, 부산 여행', 'Seoul, Busan trip', 'ソウル・釜山旅行', '首尔・釜山旅行', 'Seoul, Busan trip']);
    const odd = { input: { area: 'halal town' }, itinerary: { tour_title: PRIVATE, days: [{ day: 1, city: 'Halal Town', date: 'soon', stops: [] }] } };
    expect(titleOf(odd, 'ko')).toBe('한국 여행');
    expect(titleOf({ ...odd, input: { regions: ['jeju'], startDate: '2027-02-01', endDate: '2027-02-01' } }, 'ko')).toBe('제주 여행 (2027-02-01)');
  });

  it('도시 이동 문장은 저장된 칸으로만 만든다: 역, 없으면 도시, 그것도 없으면 그날과 전날의 도시', () => {
    const line = (transit: object, language = 'ko') => {
      const plan = { itinerary: { days: [{ day: 1, city: 'seoul', stops: [] }, { day: 2, city: 'busan', intercity_transit: transit, stops: [] }] } };
      return ((projectPublicPlan(plan, { language }) as Out).itinerary.days[1].intercity_transit as { instruction?: string }).instruction;
    };
    expect(line({ mode: 'KTX', from_station: '서울역', to_station: '부산역', instruction: PRIVATE })).toBe('서울역 → 부산역, KTX');
    expect(line({ mode: 'KTX', from_station: '서울역', instruction: PRIVATE })).toBe('서울역 → 부산, KTX');
    expect(line({ est_min: 165, instruction: PRIVATE }, 'en')).toBe('Seoul → Busan');
  });

  it('제목의 기간은 첫날과 날 수로 센다. 첫날을 모르면 날짜를 적지 않는다', () => {
    const title = (dates: (string | undefined)[], input = {}) => (projectPublicPlan({ input, itinerary: { tour_title: PRIVATE, days: dates.map((date, i) => ({ day: i + 1, date, city: 'seoul', stops: [] })) } }, { language: 'ko' }) as Out).itinerary.tour_title;
    expect(title(['2027-01-03', '2027-01-04', undefined])).toBe('서울 여행 (2027-01-03 ~ 2027-01-05)');
    expect(title(['2027-01-30', undefined, undefined])).toBe('서울 여행 (2027-01-30 ~ 2027-02-01)');
    expect(title([undefined, '2027-01-04'])).toBe('서울 여행');
    expect(title(['2027-01-03'])).toBe('서울 여행 (2027-01-03)');
  });

  it('도착 단계마다 짐작한 시간은 적지 않고, 다른 공항에는 공항철도를 적지 않는다', () => {
    const plan = { itinerary: { arrival_guide: { airport: 'PUS', steps: [{ step: 1, title: PRIVATE }] }, days: [] } };
    const { steps } = (projectPublicPlan(plan, { language: 'ko' }) as unknown as { itinerary: { arrival_guide: { steps: Record<string, unknown>[] } } }).itinerary.arrival_guide;
    for (const step of steps) expect(step).not.toHaveProperty('est_min');
    expect(steps[4].description).not.toContain('AREX');
  });

  it('정해진 안내(재방문·조식)는 보는 사람 언어로 남는다', () => {
    const plan = makePlan({ dietaryRestrictions: ['Halal'] });
    Object.assign(plan.itinerary.days[0].stops[0], { revisit: true, revisit_note: 'x' });
    Object.assign(plan.itinerary.days[0].stops[1], { breakfast_note: 'x' });
    const [food, last] = (projectPublicPlan(plan, { language: 'ko' }) as Out).itinerary.days[0].stops;
    expect(food.tip).toBe(food.revisit_note);
    expect(last.tip).toBe(last.breakfast_note);
    expect(String(food.tip).length).toBeGreaterThan(3);
    expect(String(last.tip).length).toBeGreaterThan(3);
  });

  it('번역한 일정과 다시 거른 사본도 같은 규칙이다', () => {
    const translated = { input: { language: 'en' }, itinerary: { tour_title: '豚肉なしの旅', days: [{ day: 1, city: 'ソウル', theme: '豚肉なしの一日', stops: [{ category: 'food', name: 'Green Table', tip: '豚肉を避ける方へ' }] }] } };
    const out = projectPublicPlan(translated, { language: 'ja', privateSource: makePlan({ specialRequest: 'No pork please' }) }) as Out;
    expect(out.itinerary).toEqual({ tour_title: 'ソウル旅行', days: [{ day: 1, city: 'ソウル', stops: [{ category: 'food', name: 'Green Table' }] }] });
    const once = projectPublicPlan(makePlan({}), { language: 'zh' });
    expect(projectPublicPlan(once, { language: 'zh' })).toEqual(once);
  });

  it('공유 그림의 제목도 같은 문을 거친다', () => {
    expect(readFileSync('api/og-image.js', 'utf8')).toMatch(/tour_title: projectPublicPlan\(plan, \{ language: lang \}\)\.itinerary\?\.tour_title/);
  });
});
