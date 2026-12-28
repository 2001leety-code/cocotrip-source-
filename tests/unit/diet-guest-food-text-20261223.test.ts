/* eslint-disable @typescript-eslint/no-explicit-any -- 합성 일정 조각. */
/**
 * 식이 손님에게 맞는 식당을 골라도, 그 아래 모델이 쓴 추천 메뉴와 팁에 고기 요리가 붙어 나왔다. 글 검사는 영어와
 * 한국어만 읽어 일본어·중국어 팁은 그냥 지나갔다 → 저장 전에 서버가 확인한 문구만 남기고, 저장된 일정에서는 숨긴다.
 */
import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { foodStopKeepsDiets, keepCheckedFoodText } from '../../api/_ai_core/revisitPolicy.js';
import { selfHealDepartureGuide, selfHealLodgingBookend } from '../../api/_ai_core/planPersister.js';
import { applyBackfillsAndTmoney } from '../../api/_ai_core/postResponsePipeline.js';
import { PLAN_RESPONSE_SCHEMA } from '../../api/_ai_core/geminiPipeline.js';
import { pass3Enrich } from '../../api/_ai_core/threePassPipeline.js';
import { describeDietaryEvidence } from '../../api/_shared/dietary-trust.js';
import { DIET_BLOCKED_DISHES, itineraryForGuest, listedTripTitle, planForGuest, stopForDiets, tripTitleForGuest, unfinishedDaysForDiets } from '../../api/_shared/diet-dishes.js';
import { projectPublicPlan } from '../../src/lib/publicPlanProjection.js';
import { buildPlanHtml } from '../../api/pdf/generate.js';

vi.mock('../../src/lib/firebase', () => ({ auth: { currentUser: null } }));
const { planToMarkdown } = await import('../../src/pages/PlanDetailPage/lib/planToMarkdown');

const INDEX = [
  { name: '합성국숫집', nameEn: 'Synthetic Noodles', city: 'seoul', tag: 'vegan', verification_status: 'vegan_options', address: '서울특별시 중구 세종대로 1', lat: 37.56, lng: 126.97 },
  { name: '합성할랄집', nameEn: 'Synthetic Halal', city: 'seoul', tag: 'halal', verification_status: 'muslim_friendly', address: '서울특별시 중구 세종대로 2', lat: 37.56, lng: 126.97 },
];
const trip = (name: string, tip: string) => ({ days: [{ day: 1, city: 'Seoul', stops: [
  { order: 1, category: 'market', name: '합성시장', tip: '시장 팁', recommended_items: ['육회'] },
  { order: 2, category: 'food', name, tip, recommended_items: [{ name: '소고기 비빔국수', price_krw: 9000 }], personalization_reasoning: 'You love beef.' },
] }] }) as any;
// 서버가 식당 DB 에서 근거를 찾은 칸(저장된 일정에 남는 모양).
const CHECKED = { dietary_tags: ['vegan'], dietary_evidence: [{ diet: 'vegan', tag: 'vegan', verification_status: 'vegan_options' }] };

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

describe('이미 저장된 일정 — 확인하지 않은 식당 글을 숨긴다', () => {
  const plan = (input: object, tip = '牛肉麺がおすすめ。', food: object = CHECKED) => {
    const itinerary = trip('합성국숫집', tip);
    Object.assign(itinerary.days[0].stops[1], food);
    return { planId: 'synthetic', input: { language: 'ja', ...input }, itinerary } as any;
  };
  const shown = {
    '공개 보기': (p: any) => JSON.stringify(projectPublicPlan(p)),
    '내보내기': (p: any) => planToMarkdown(p, { language: 'ja' }),
    '서버 PDF': (p: any) => buildPlanHtml(p),
  };
  it.each(Object.entries(shown))('%s: 옛 비건 일정의 일본어 고기 추천이 나오지 않는다', (_name, render) => {
    const guest = render(plan({ dietaryRestrictions: ['Vegan'] }));
    expect(guest).toContain('합성국숫집');
    expect(guest).not.toMatch(/牛肉|비빔국수|You love beef/);
    // 공개 사본에는 누구의 일정이든 글을 싣지 않는다(#1668).
    if (_name === '공개 보기') expect(render(plan({ dietary: ['Seafood'] }))).not.toContain('牛肉');
    else expect(render(plan({ dietary: ['Seafood'] }))).toContain('牛肉');
  });

  // 식이를 한 칸만 읽던 때 식당을 바꾼 비건 일정에는 고깃집이 저장돼 있다 — 글만 숨기면 그 이름과 주소로 찾아간다.
  const BBQ = { name: '합성고깃집', display_name: 'Synthetic BBQ', name_en: 'Synthetic BBQ', address: '서울특별시 중구 고기로 1', lat: 37.5511, lng: 126.9911, naverMapUrl: 'https://map.naver.com/bbq', googleMapsUrl: 'https://maps.google.com/bbq', verified: true, tag: 'general', dietary_tags: ['general'], start_time: '12:00', stay_min: 60,
    transit_from_prev: { method: 'bus', instruction: '합성고깃집 앞 하차' } };
  const withBbq = (input: object, bbq: object = BBQ) => {
    const p = plan(input, '', bbq);
    p.itinerary.days[0].stops.push({ order: 3, category: 'culture', name: '합성궁', lat: 37.57, lng: 126.98, transit_from_prev: { method: 'walk', instruction: '합성고깃집에서 5분' } });
    return p;
  };
  const TRACES = /고깃집|고기로|BBQ|bbq|37\.5511|126\.9911/;
  it.each(Object.entries(shown))('%s: 옛 비건 일정에 저장된 고깃집은 이름도 주소도 길 안내도 나오지 않는다', (_name, render) => {
    const guest = render(withBbq({ dietaryRestrictions: ['Vegan'] }));
    expect(guest).not.toMatch(TRACES);
    // 공유한 사본에는 "확인"이라는 말도 없다 — 식이를 골랐다는 뜻이 된다.
    expect(guest).toContain(_name === '공개 보기' ? '食事（場所未定）' : '食事（確認済みの店なし）');
    expect(guest).toContain('합성궁');
    expect(render(withBbq({}))).toMatch(/고깃집|BBQ/);
  });

  it('확인된 근거가 손님의 식이를 모두 덮을 때만 식당을 보인다', () => {
    const e = (tag: string, verification_status: string) => ({ diet: tag, tag, verification_status });
    const hidden = (stop: object, diets: string[]) => (stopForDiets({ category: 'food', name: 'x', ...stop }, diets, 'ko') as any)._no_place === true;
    expect(hidden(CHECKED, ['Vegan'])).toBe(false);
    expect(hidden(CHECKED, ['Vegetarian'])).toBe(false);
    expect(hidden(CHECKED, ['Halal'])).toBe(true);
    expect(hidden(CHECKED, ['Vegan', 'Halal'])).toBe(true);
    expect(hidden({ dietary_evidence: [e('vegan', 'vegan_options'), e('halal', 'muslim_friendly')] }, ['Vegan', 'Halal'])).toBe(false);
    expect(hidden({ dietary_evidence: [e('vegetarian', 'vegan_options')] }, ['Vegan'])).toBe(true);
    expect(hidden({ dietary_evidence: [e('vegan', 'unverified')] }, ['Vegan'])).toBe(true);
    expect(hidden({ dietary_evidence: [e('halal', 'vegan_restaurant')] }, ['Halal'])).toBe(true);
    // 예전 식당 바꾸기: 옛 식당의 근거가 남은 채 이름과 식당 표시만 바뀌었다.
    expect(hidden({ ...CHECKED, dietary_tags: ['general'] }, ['Vegan'])).toBe(true);
    expect(hidden({ dietary_tags: ['vegan'], verified: true, tip: 'vegan' }, ['Vegan'])).toBe(true);
    for (const category of ['restaurant', 'cafe', 'Food', 'bakery', 'pub', 'dining', 'meal']) expect(hidden({ category }, ['Halal']), category).toBe(true);
    expect(hidden({}, ['Seafood'])).toBe(false);
    // 손님이 직접 적어 넣은 곳은 그대로다.
    expect(hidden({ _userAdded: true }, ['Vegan'])).toBe(false);
    // 근거 칸은 서버만 적는다. 모델 응답 틀에 들어가면 이 판정이 무너진다.
    expect(JSON.stringify(PLAN_RESPONSE_SCHEMA)).not.toMatch(/dietary_evidence|_userAdded/);
  });

  it('숨긴 자리는 시각만 남고, 두 번 거쳐도 보는 사람 언어로 나온다. 숙소에서 오가는 길도 뺀다', () => {
    const day = { day: 1, lodging_to_first: { instruction: '합성고깃집' }, last_to_lodging: { instruction: '합성고깃집' }, stops: [{ category: 'food', order: 1, ...BBQ }] };
    const source = { input: { dietaryRestrictions: ['Vegan'] }, itinerary: { days: [day] } };
    const once: any = itineraryForGuest(source, 'ko');
    expect(JSON.stringify(once)).not.toMatch(TRACES);
    expect(once.days[0].stops[0]).toEqual({ _no_place: true, category: 'food', order: 1, start_time: '12:00', stay_min: 60, name: '식사 (확인된 식당 없음)', display_name: '식사 (확인된 식당 없음)', tip: expect.stringContaining('숨겼습니다') });
    expect((itineraryForGuest({ ...source, itinerary: once }, 'en') as any).days[0].stops[0].name).toBe('Meal (no confirmed restaurant)');
    expect(source.itinerary.days[0].stops[0].name).toBe('합성고깃집');
    // 편집으로 지운 식당에서 출발하는 옛 길도 다시 계산할 때까지 숨긴다.
    const stale = { ...source, itinerary: { days: [{ day: 1, stops: [{ category: 'culture', name: '합성궁', transit_from_prev: { instruction: '합성고깃집에서 5분', _stale: true } }] }] } };
    expect(JSON.stringify(itineraryForGuest(stale, 'ko'))).not.toMatch(TRACES);
    // 공유 화면의 번역본도 정해진 문구로 되돌린다.
    const translated: any = projectPublicPlan({ input: {}, itinerary: once }, { language: 'zh', privateSource: source });
    expect(translated.itinerary.days[0].stops[0]).toMatchObject({ _no_place: true, name: '用餐（地点未定）' });
  });

  // 공유한 일정은 다른 사람도 본다 — 어디에도 그 손님의 식이가 드러나면 안 된다.
  it.each([['Vegan', 'vegan_options'], ['Halal', 'muslim_friendly'], ['Vegetarian', 'vegan_restaurant']])('공개 보기: %s 손님의 식이를 알 수 있는 칸과 글이 없다', (diet, status) => {
    const tag = diet.toLowerCase();
    const p = plan({ dietaryRestrictions: [diet] }, describeDietaryEvidence(status, 'en'), { tag, dietary_tags: [tag], dietary_evidence: [{ diet: tag, tag, verification_status: status }] });
    p.itinerary.days[0].stops.push({ order: 3, category: 'food', ...BBQ });
    p.itinerary.recommended_restaurants = { general: [], [diet === 'Halal' ? 'halal' : 'vegan']: [{ name: '합성국숫집', cuisine: diet, cuisineKo: '비건', diets_checked: [tag] }] };
    p.tourTitle = 'Seoul Vegan Trip';
    p.itinerary.days[0].stops[1].local_tag = `${diet} Friendly`;
    for (const language of ['ko', 'en', 'ja', 'zh']) {
      const shared = JSON.stringify(projectPublicPlan(p, { language }));
      expect(shared).toContain('합성국숫집');
      expect(shared, language).not.toMatch(/vegan|vegetarian|halal|muslim|diet|certif|비건|채식|할랄|무슬림|식이|인증|ヴィーガン|ビーガン|ベジタリアン|ハラ|ムスリム|食事制限|素食|清真|穆斯林|饮食要求/i);
    }
  });

  describe('이동 안내 — 지우거나 바꾼 식당에서 출발하는 옛 길', () => {
    const palace = { category: 'culture', name: '합성궁', lat: 37.57, lng: 126.98 };
    const tower = { category: 'culture', name: '합성탑', lat: 37.55, lng: 126.99 };
    const show = (day: object): any => (itineraryForGuest({ input: { dietaryRestrictions: ['Vegan'] }, itinerary: { days: [day] } }, 'ko') as any).days[0];
    const odsay = { method: 'bus', est_min: 12, est_fare_krw: 1500, source: 'odsay', step_by_step: ['합성역 승차'] };

    it('옛 상세 칸(travelFromPrev)은 싣지 않는다. 표시가 어느 칸에 있든 옛 길은 뺀다', () => {
      const old = { transitOptions: { publicTransit: { method: 'bus', steps: [{ description: '합성고깃집 앞 승차' }] } } };
      for (const stop of [{ ...tower, _stale_transit: true, travelFromPrev: old }, { ...tower, travelFromPrev: old }, { ...tower, transit_from_prev: { ...odsay, _stale: true, instruction: '합성고깃집' }, travelFromPrev: old }]) {
        expect(JSON.stringify(show({ stops: [palace, stop] }))).not.toMatch(TRACES);
      }
      expect(show({ stops: [palace, { ...tower, transit_from_prev: odsay }] }).stops[1].transit_from_prev).toMatchObject(odsay);
    });

    it('이름이 지금 일정과 다른 길은 뺀다: 앞 장소, 숙소로 돌아가는 길, 숙소에서 첫 장소로 가는 길', () => {
      const back = { ...odsay, from_label: '합성고깃집', to_label: '합성호텔' };
      expect(show({ stops: [palace, { ...tower, transit_from_prev: { ...odsay, from_label: '합성고깃집' } }] }).stops[1].transit_from_prev).toBeUndefined();
      expect(show({ stops: [palace], last_to_lodging: back }).last_to_lodging).toBeUndefined();
      // 관광이 모두 빠지고 숙소만 남은 쉬는 날에는 돌아올 곳도 없다.
      for (const stops of [[{ category: 'lodging', name: '합성호텔' }], []]) expect(show({ stops, last_to_lodging: back }).last_to_lodging).toBeUndefined();
      expect(show({ stops: [palace], last_to_lodging: { ...back, from_label: '합성궁' } }).last_to_lodging).toMatchObject({ est_min: 12 });
      // 하루가 숙소 칸으로 끝나도, 지운 저녁 식당에서 출발하는 길은 빠진다.
      expect(show({ stops: [palace, { category: 'lodging', name: '합성호텔' }], last_to_lodging: back }).last_to_lodging).toBeUndefined();
      // 첫 칸을 지우면 하루의 길에는 아무 표시도 남지 않는다 → 첫 칸에 적힌 같은 길과 비교한다.
      const out = { ...odsay, from_label: '합성호텔', instruction: 'Take public transit from 합성호텔 to 합성고깃집' };
      const kept = show({ stops: [{ ...palace, transit_from_prev: out }], lodging_to_first: out });
      expect(kept.lodging_to_first).toMatchObject({ est_min: 12, from_label: '합성호텔' });
      expect(JSON.stringify(kept)).not.toMatch(TRACES);
      const removed = show({ stops: [{ ...palace, transit_from_prev: { ...odsay, est_min: 5 } }], lodging_to_first: out });
      expect(removed.lodging_to_first).toBeUndefined();
      expect(removed.stops[0].transit_from_prev).toBeUndefined();
    });

    it('서버가 나중에 넣은 숙소 칸으로 시작하는 새 일정은 숙소에서 첫 장소로 가는 길을 잃지 않는다', () => {
      const out = { ...odsay, from_label: '명동' };
      const day = { day: 1, lodging_to_first: out, stops: [{ ...palace, start_time: '10:00', transit_from_prev: out }, { ...tower, transit_from_prev: odsay }] };
      const itinerary: any = { days: [day] };
      selfHealLodgingBookend(itinerary, { recommendedZone: '명동', language: 'ko' });
      expect(itinerary.days[0].stops[0].category).toBe('lodging');
      const shown = show(itinerary.days[0]);
      expect(shown.lodging_to_first).toMatchObject({ est_min: 12 });
      expect(shown.stops[1].transit_from_prev).toMatchObject({ est_min: 12, step_by_step: ['합성역 승차'] });
    });

    it('숙소 칸 바로 다음 장소로 가는 길도, 지운 식당에서 출발한 길이면 뺀다. 이름만 다르게 적힌 숙소의 길은 남긴다', () => {
      const stay = { category: 'lodging', name: '명동 지역 숙소' };
      const after = (from_label: string, extra: object = {}) => show({ ...extra, stops: [palace, stay, { ...tower, transit_from_prev: { ...odsay, from_label } }] }).stops[2].transit_from_prev;
      expect(after('합성고깃집')).toBeUndefined();
      expect(after('명동')).toMatchObject({ est_min: 12 });
      expect(after('Hotel')).toMatchObject({ est_min: 12 });
      for (const name of ['명동교자', '명동 갈비', '호텔 갈비', '합성호텔 뷔페', '合成ホテル焼肉']) expect(after(name), name).toBeUndefined();
      expect(after('합성호텔', { lodging: { name: '합성호텔' } })).toMatchObject({ est_min: 12 });
      expect(after('합성스테이')).toBeUndefined();
      expect(after('합성스테이', { lodging: { name: '합성스테이' } })).toMatchObject({ est_min: 12 });
      const into = (to_label: string) => show({ stops: [palace, { ...stay, transit_from_prev: { ...odsay, from_label: '합성궁', to_label } }] }).stops[1].transit_from_prev;
      expect(into('합성고깃집')).toBeUndefined();
      expect(into('명동')).toMatchObject({ est_min: 12 });
    });

    it('하루의 첫 길도 출발지를 숙소와 맞춰 본다: 시간이 우연히 같아도 지운 식당에서 출발했으면 뺀다', () => {
      const stay = { category: 'lodging', name: '명동 지역 숙소' };
      const day = (toFirst: string | undefined, leg: string | undefined, extra: object = {}, stops: any[] = [stay]) => {
        const shown = show({ ...extra, lodging_to_first: { ...odsay, from_label: toFirst, ...(extra as any).out }, stops: [...stops, { ...palace, transit_from_prev: { ...odsay, from_label: leg } }] });
        return [Boolean(shown.lodging_to_first), Boolean(shown.stops[stops.length].transit_from_prev)];
      };
      for (const stops of [[stay], []]) {
        expect(day('명동', '합성고깃집', {}, stops)).toEqual([false, false]);
        expect(day('명동', undefined, {}, stops)).toEqual([false, false]);
      }
      expect(day('합성고깃집', '합성고깃집')).toEqual([false, false]);
      expect(day('합성고깃집', '합성고깃집', { lodging: { name: '합성호텔' } }, [])).toEqual([false, false]);
      expect(day('명동', '명동')).toEqual([true, true]);
      expect(day('Hotel', 'Hotel')).toEqual([true, true]);
      // 장소 사이의 길에는 이름이 없다 → 표시가 없으면 그대로 두고, 앞 장소를 지운 표시가 있으면 뺀다.
      const plain = (extra: object) => show({ stops: [stay, palace, { ...tower, transit_from_prev: { ...odsay, from_label: undefined, ...extra } }] }).stops[2].transit_from_prev;
      expect(plain({})).toMatchObject({ est_min: 12 });
      expect(plain({ _stale: true })).toBeUndefined();
      // 예전 서버는 좌표가 없으면 새로 재지 못한 옛 길의 표시만 지웠다: 좌표 없는 숙소 → (지운 식당) → 궁.
      const old = (lodging: object, source: string) => show({ stops: [lodging, { ...palace, transit_from_prev: { ...odsay, source } }] }).stops[1].transit_from_prev;
      for (const source of ['odsay', 'cache', 'naver_fallback']) {
        expect(old(stay, source), source).toBeUndefined();
        expect(old({ ...stay, lat: 37.56, lng: 126.98 }, source), source).toMatchObject({ est_min: 12 });
      }
      expect(day('롯데 명동', '롯데 명동', { out: { anchor_label: '롯데 명동' } })[0]).toBe(true);
    });

    it('길을 잰 뒤 종료 시각이나 출국 컷으로 저녁 식당이 빠지면, 그다음 칸의 옛 길에 표시를 달아 숨긴다', () => {
      const airport = { category: 'airport', name: '합성공항', start_time: '22:30', lat: 37.46, lng: 126.44, transit_from_prev: { ...odsay } };
      const dinner = { category: 'food', name: '합성고깃집', start_time: '21:30', stay_min: 30, lat: 37.56, lng: 126.98, transit_from_prev: { ...odsay } };
      const make = (stops: any[]) => {
        const itinerary: any = { days: [{ day: 1, city: 'Seoul', stops: [{ ...palace, start_time: '15:00', stay_min: 60 }, { ...tower, start_time: '17:00', stay_min: 60, transit_from_prev: { ...odsay } }, ...stops] }] };
        applyBackfillsAndTmoney(itinerary, { body: { tour_end_time: '21:00' }, language: 'ko' });
        return itinerary.days[0];
      };
      const cut = make([dinner, { ...airport }]);
      expect(JSON.stringify(cut)).not.toContain('합성고깃집');
      const at = (day: any, name: string) => day.stops.find((stop: any) => stop.name === name);
      expect(at(cut, '합성공항').transit_from_prev._from_removed).toBe(true);
      expect(at(cut, '합성탑').transit_from_prev._from_removed).toBeUndefined();
      expect(at(show(cut), '합성공항').transit_from_prev).toBeUndefined();
      expect(at(show(cut), '합성탑').transit_from_prev).toMatchObject({ est_min: 12 });
      // 아무것도 빠지지 않으면 표시도 없다.
      const whole = make([{ ...airport }]);
      expect(JSON.stringify(whole)).not.toContain('_from_removed');
      expect(at(show(whole), '합성공항').transit_from_prev).toMatchObject({ est_min: 12 });
      // 고치기 전에 저장된 일정에는 표시가 없다: 공항 칸의 이름 없는 길은 숨기고, 관광지 사이의 길은 그대로 둔다.
      const saved: any = { ...whole, _routes_checked: undefined };
      expect(at(show(saved), '합성공항').transit_from_prev).toBeUndefined();
      expect(at(show(saved), '합성탑').transit_from_prev).toMatchObject({ est_min: 12 });
      expect(projectPublicPlan({ itinerary: { days: [whole] } }).itinerary.days[0]._routes_checked).toBe(true);
    });

    it('모델이 쓴 안내문은 빼고 시간과 요금, 서버가 만든 거리 안내는 남긴다. 번역한 뒤 다시 거쳐도 그대로다', () => {
      const own = ['이동 거리: 약 2.0km', '예상 시간: 약 10분 (차량 기준)'];
      const leg = (extra: object) => show({ stops: [palace, { ...tower, transit_from_prev: { method: 'car', est_min: 10, source: 'naver_fallback', ...extra } }] }).stops[1].transit_from_prev;
      expect(leg({ instruction_en: 'Stop by 합성고깃집', step_by_step: ['합성고깃집에서 식사'] })).toEqual({ method: 'car', est_min: 10, source: 'naver_fallback' });
      const once = show({ stops: [palace, { ...tower, transit_from_prev: { method: 'car', est_min: 10, source: 'naver_fallback', step_by_step: own } }] });
      once.stops[0].display_name = '合成宮';
      once.stops[1].transit_from_prev.step_by_step = ['距離: 約2.0km'];
      expect(show(once).stops[1].transit_from_prev.step_by_step).toEqual(['距離: 約2.0km']);
    });

    it('도시 이동 안내문도 화면이 원본이 아니라 거른 날에서 읽는다', () => {
      expect(show({ stops: [palace], intercity_transit: { mode: 'ktx', from_city: 'seoul', to_city: 'busan', instruction: '합성고깃집에서 점심 뒤 출발' } }).intercity_transit).toEqual({ mode: 'ktx', from_city: 'seoul', to_city: 'busan' });
      const timeline = readFileSync('src/pages/PlanDetailPage/components/DayTimeline.tsx', 'utf8');
      expect(timeline).not.toMatch(/\bday\.(?:stops|theme|intercity_transit|last_to_lodging as|lodging_to_first as)/);
    });
  });

  it('길거리 음식점도 근거가 없으면 이름·주소·지도를 숨긴다. 근거가 있거나 시장이면 그대로 둔다', () => {
    for (const category of ['street_food', 'Street Food', 'street-food', 'food_court', 'snack']) {
      const stall = { category, name: '합성닭강정', display_name: 'Synthetic Fried Chicken', address: '서울특별시 중구 1', lat: 37.5, lng: 126.9, naverMapUrl: 'https://map.naver.com/x' };
      const shown: any = stopForDiets(stall, ['vegan'], 'en');
      expect(shown, category).toMatchObject({ _no_place: true, name: 'Meal (no confirmed restaurant)' });
      expect(JSON.stringify(shown)).not.toMatch(/닭강정|Chicken|naver|37\.5/);
      expect(stopForDiets({ ...stall, ...CHECKED }, ['vegan'], 'en')).toMatchObject({ name: '합성닭강정' });
      expect(stopForDiets(stall, [], 'en')).toBe(stall);
    }
    expect(stopForDiets({ category: 'market', name: '합성시장' }, ['vegan'], 'en')).toMatchObject({ name: '합성시장' });
  });

  it('화면은 읽자마자 한 번 거른다: 원본은 편집과 번역만 쓴다', () => {
    const page = readFileSync('src/pages/PlanDetailPage/index.tsx', 'utf8');
    expect(page).toContain('planForGuest(storedPlan, language)');
    const uses = page.split('\n').filter((line) => /\bstoredPlan\b/.test(line) && !line.trim().startsWith('//'));
    expect(uses).toHaveLength(4); // 상태 선언, 거르기, 편집, 번역
    expect(uses.join('\n')).toMatch(/usePlanEditor\(planId \|\| '', storedPlan,[\s\S]*useAutoTranslate\(loading \? null : storedPlan,/);
    const plain = { input: {}, itinerary: { days: [] } };
    expect(planForGuest(plain, 'ko')).toBe(plain);
  });

  it('새 일정은 저장 전에 근거를 적어 두어 숨겨지지 않는다', () => {
    const it = trip('합성국숫집', 'x');
    keepCheckedFoodText(it, { foodIndex: INDEX, dietary: ['Vegan'], language: 'en' });
    expect((itineraryForGuest({ input: { dietaryRestrictions: ['Vegan'] }, itinerary: it }, 'en') as any).days[0].stops[1].name).toBe('합성국숫집');
  });

  it('서버가 붙인 등급 문구와 재방문 안내는 남는다', () => {
    const note = describeDietaryEvidence('vegan_options', 'ja');
    const stop = { ...CHECKED, category: 'food', name: 'x', tip: `牛肉麺がおすすめ。 ${note} 再訪の案内`, tip_en: 'Try the beef.', description: 'beef', revisit_note: '再訪の案内' };
    const before = structuredClone(stop);
    expect(stopForDiets(stop, ['Vegan'], 'ja')).toEqual({ ...CHECKED, category: 'food', name: 'x', tip: `${note} 再訪の案内`, revisit_note: '再訪の案内' });
    expect(stop).toEqual(before);
    expect((stopForDiets(stop, ['Vegan'], 'en') as any).tip).toContain(describeDietaryEvidence('vegan_options', 'en'));
  });

  it('팁에 등급 문구가 없으면 "인증 아님"을 알리는 등급만 칸에서 읽는다', () => {
    const stop = (status: string) => ({ category: 'food', tip: '豚肉が人気', dietary_evidence: [{ diet: 'halal', tag: 'halal', verification_status: status }] });
    expect(stopForDiets(stop('muslim_friendly'), ['Halal'], 'en').tip).toBe(describeDietaryEvidence('muslim_friendly', 'en'));
    expect(stopForDiets(stop('halal_certified'), ['Halal'], 'en')).not.toHaveProperty('tip');
  });

  it('시장은 먹을거리 팁을 숨기고, 관광지 팁은 그대로다. 식이가 없는 손님은 모두 그대로다', () => {
    const market = { category: 'market', tip: 'ユッケが名物' };
    const palace = { category: 'culture', tip: '月曜休み', recommended_items: ['육회'], source_block_id: 'SYNTH' };
    expect(stopForDiets(market, ['Vegetarian'], 'ja')).toEqual({ category: 'market' });
    expect(stopForDiets(palace, ['Vegetarian'], 'ja')).toEqual({ category: 'culture', tip: '月曜休み', source_block_id: 'SYNTH' });
    expect(stopForDiets(market, ['Seafood'], 'ja')).toBe(market);
  });

  // 저장된 시장은 분류가 market 이 아니라 culture·shopping 이다 — 분류만 보던 때 흑돼지·닭강정 팁이 채식 손님에게 나왔다.
  it.each([
    [{ category: 'culture', name: '합성재래시장', tip: 'Black pork skewers are the must-try.' }],
    [{ category: 'shopping', name: '합성골목', display_name: 'Synthetic Market', tip: 'Crispy fried snacks.' }],
    [{ category: 'culture', name: '합성골목', local_tag: 'street_food', tip: 'おすすめの屋台' }],
  ])('분류가 시장이 아닌 시장도 먹을거리 팁을 숨긴다: %j', (stop) => {
    expect(stopForDiets(stop, ['Vegan'], 'en')).not.toHaveProperty('tip');
    expect(stopForDiets(stop, ['Seafood'], 'en')).toBe(stop);
  });

  it.each(['Try the black pork alley.', 'Best Majang-style dinner in town', 'Hanwoo street nearby', '토박이가 먹는 골목', '밤에는 흑돼지 골목이 붐빈다', '名物の刺身を', '推荐海鲜大餐'])('미리 만든 코스의 글이 음식을 권하면 그 문장만 숨긴다: %s', (text) => {
    const stop = { category: 'nature', name: '합성공원', tip: text, description: '강가 산책로', source_block_id: 'SYNTH' };
    expect(stopForDiets(stop, ['Vegetarian'], 'en')).toEqual({ category: 'nature', name: '합성공원', description: '강가 산책로', source_block_id: 'SYNTH' });
    expect(stopForDiets({ ...stop, tip: `${text} 휴식 안내`, arrival_rest_note: '휴식 안내' }, ['Vegetarian'], 'en').tip).toBe('휴식 안내');
  });

  // 낱말 목록은 모르는 이름을 늘 놓쳤다(타칸마리, 소프트크림) → 모델이 쓴 관광지 글은 뜻을 보지 않고 숨긴다. 서버 글은 남는다.
  it('모델이 쓴 관광지 글은 음식 이야기가 아니어도 숨기고, 서버가 쓴 글은 남긴다', () => {
    const place = { category: 'culture', name: '합성문', entry_fee_krw: 3000 };
    const written = { tip: '近くのタッカンマリがおすすめです。', tip_en: 'Milk soft serve nearby', description: '牧場の牛乳ソフトクリーム', reason: 'x', personalization_reasoning: 'y', entry_fee_note: 'z', reservation_note: 'w', local_tag: 'Try dakhanmari' };
    expect(stopForDiets({ ...place, ...written }, ['Vegan'], 'ja')).toEqual(place);
    expect(stopForDiets({ ...place, tip: 'x', local_tag: 'Hidden Gem' }, ['Halal'], 'en')).toEqual({ ...place, local_tag: 'Hidden Gem' });
    for (const own of [{ source_block_id: 'SYNTH' }, { _departure_airport_stop: true }, { _self_healed: true }]) {
      expect(stopForDiets({ category: 'travel', tip: 'Arrive 3 hours early.', ...own }, ['Vegan'], 'en')).toEqual({ category: 'travel', tip: 'Arrive 3 hours early.', ...own });
    }
    // 코스 칸이라도 고른 이유는 모델의 한마디일 수 있다.
    const course = { category: 'culture', source_block_id: 'SYNTH' };
    expect(stopForDiets({ ...course, personalization_reasoning: 'タッカンマリ好きに' }, ['Vegan'], 'ja')).toEqual(course);
    expect(stopForDiets({ ...course, personalization_reasoning: 'Pre-curated Jongno block — walk' }, ['Vegan'], 'ja').personalization_reasoning).toBe('Pre-curated Jongno block — walk');
    // 서버만 적는 칸이 모델 응답 틀에 들어가면 이 구분이 무너진다.
    expect(JSON.stringify(PLAN_RESPONSE_SCHEMA)).not.toMatch(/source_block_id|_departure_airport_stop|_self_healed/);
  });

  // 정해진 코스의 팁은 blockMode 가 tips_i18n 에서 그대로 일정에 옮긴다.
  it('실제 코스 자료: 식당이 아닌 곳의 팁 어디에도 고기와 생선이 남지 않는다', () => {
    const dir = 'src/data/zone_courses';
    const stops: any[] = [];
    const walk = (v: any) => {
      if (!v || typeof v !== 'object') return;
      if (v.tips_i18n && v.category) stops.push(v);
      Object.values(v).forEach(walk);
    };
    readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => walk(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))));
    expect(stops.length).toBeGreaterThan(100);
    const left = stops.filter((s) => s.category !== 'food').flatMap((s) => Object.entries(s.tips_i18n).map(([lang, tip]) => (stopForDiets({ category: s.category, name: s.name, tip, source_block_id: 'SYNTH' }, ['Vegan'], lang) as any).tip))
      .filter((tip) => /pork|chicken|sashimi|seafood|beef|dakgangjeong|돼지|닭강정|순대|(^| )회 |黒豚|刺身|スンデ|猪肉|海鲜|生鱼片|炸鸡|ramen|라면|맥주|ラーメン|ビール|泡面|啤酒|ニラパン|아이스크림|ice cream|アイス|冰淇淋|황남빵|皇南パン|黄南面包/i.test(tip || ''));
    expect(left).toEqual([]);
  });

  it('음식 이야기가 아닌 문장과 산행 안내는 남긴다', () => {
    const stop = { category: 'nature', name: '합성대피소', source_block_id: 'SYNTH', tip: 'Summit cutoff (must pass by 12:30 PM). Lunch break here. 1.2km to the top.' };
    expect(stopForDiets(stop, ['Vegan'], 'en').tip).toBe('Summit cutoff (must pass by 12:30 PM). 1.2km to the top.');
  });

  it('표에서 막은 음식의 이름은 네 언어 모두 관광지 글에서 빠진다', () => {
    const keys = [...new Set(Object.values(DIET_BLOCKED_DISHES).flat())].map((k) => `bucket${k[0].toUpperCase()}${k.slice(1)}`.toLowerCase());
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const labels: string[] = [];
      const walk = (v: any) => Object.entries(v).forEach(([k, x]) => { if (x && typeof x === 'object') walk(x); else if (keys.includes(k.toLowerCase())) labels.push(String(x)); });
      walk(JSON.parse(readFileSync(`src/i18n/locales/${lang}.json`, 'utf8')));
      expect(labels.length, lang).toBeGreaterThanOrEqual(keys.length);
      for (const label of labels) expect(stopForDiets({ category: 'shopping', name: '합성거리', source_block_id: 'SYNTH', tip: `${label}!` }, ['Vegan'], lang), `${lang} ${label}`).not.toHaveProperty('tip');
    }
  });

  it('출국 쇼핑 글과, 만드는 중인 날의 식당과 글을 숨긴다', () => {
    const plan = { input: { dietaryRestrictions: ['Halal'] }, itinerary: { departure_guide: { airport: 'ICN', last_minute_shopping: 'Grab beef jerky at duty free. K-beauty near gate 28.' }, days: [] } };
    expect(itineraryForGuest(plan, 'en').departure_guide).toEqual({ airport: 'ICN' });
    expect(plan.itinerary.departure_guide.last_minute_shopping).toContain('beef');
    // 도착 안내의 단계도 모델이 쓴다 → 정해진 안내로 바꾸고, 숫자와 서버 교통편만 가져온다. 두 번 거쳐도 그대로다.
    const taxi = { taxi: { est_price_krw: 75000, duration_min: 60, instruction: '' } };
    const written = { airport: 'ICN', route_to_hotel: { est_min: 60 }, steps: [{ step: 1, title: 'Korean BBQ stop', description: '駅前のタッカンマリがおすすめ。', t_money_recommended_load_krw: 20000 }, { step: 2, title: 'Hotel', transport_to_hotel: taxi }] };
    const arrive = { ...plan, itinerary: { arrival_guide: written, accommodation: { name: '합성호텔', why: 'Next to the pork belly alley' }, days: [{ day: 1, tweak_notes: 'Try dakhanmari', stops: [] }] } };
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const shown: any = itineraryForGuest(arrive, lang);
      expect(shown.arrival_guide.steps).toHaveLength(5);
      expect(JSON.stringify(shown)).not.toMatch(/BBQ|タッカンマリ|pork|dakhanmari/);
      expect(shown.arrival_guide.steps[2].t_money_recommended_load_krw).toBe(20000);
      expect(shown.arrival_guide.steps[4].transport_to_hotel).toEqual(taxi);
      expect(shown.arrival_guide.route_to_hotel).toEqual({ est_min: 60 });
      expect(itineraryForGuest({ ...arrive, itinerary: shown }, 'en')).toEqual(shown);
    }
    const healed = { airport: 'ICN', steps: [{ step: 1, title: 'Immigration & Baggage' }], _self_healed: true };
    expect(itineraryForGuest({ ...plan, itinerary: { arrival_guide: healed } }, 'ja').arrival_guide).toBe(healed);
    expect(readFileSync('src/pages/PlanDetailPage/components/IntroSlide.tsx', 'utf8')).toMatch(/itineraryForGuest\(plan, language\)/);
    // 출국 안내: 서버가 쓴 문장은 남고, 모델이 쓴 문장은 빠진다.
    const holder: any = { departure_guide: { airport: 'ICN T1' } };
    selfHealDepartureGuide(holder, 'ICN T1', { recommendedZone: '명동' });
    const kept = { ...holder.departure_guide };
    delete kept.last_minute_shopping;
    expect(itineraryForGuest({ ...plan, itinerary: holder }, 'en').departure_guide).toEqual(kept);
    const byModel = { airport: 'ICN', recommended_departure_time: '14:00', latest_leave_hotel: 'After a last bowl of seolleongtang', luggage_storage: { available: true, location: 'Beside the soft serve shop' }, tax_refund: { threshold_krw: 30000, note: 'x', location: 'y' }, to_airport: { method: 'AREX', instruction: 'z', cost_krw: 9500 } };
    expect(itineraryForGuest({ ...plan, itinerary: { departure_guide: byModel } }, 'en').departure_guide).toEqual({ airport: 'ICN', recommended_departure_time: '14:00', tax_refund: { threshold_krw: 30000 }, to_airport: { method: 'AREX', cost_krw: 9500 } });
    expect(readFileSync('src/pages/PlanDetailPage/components/OutroSlide.tsx', 'utf8')).toMatch(/itineraryForGuest\(plan, language\)/);
    expect(readFileSync('api/_ai_core/geminiPipeline.js', 'utf8')).toMatch(/'itinerary\.days': unfinishedDaysForDiets\(partial\.days, dietary\)/);
    // 확인 전 식당은 이름과 주소도 만드는 중 화면에 나오지 않는다.
    const days = [{ day: 1, theme: 'Chicken night', stops: [{ category: 'food', name: '치킨집', address: '서울' }, { name: '이름만 온 곳' }, { category: 'nature', name: '남산', tip: 'タッカンマリがおすすめ' }] }, null];
    expect(unfinishedDaysForDiets(days, ['Vegan'])).toEqual([{ day: 1, stops: [{ category: 'nature', name: '남산' }] }, null]);
    expect(unfinishedDaysForDiets(days, [])).toBe(days);
  });

  it('목록 줄: 거른 표시가 없는 옛 제목은 정해진 제목으로, 새 줄은 적힌 제목으로 보인다', () => {
    const old = { tourTitle: 'Seoul, Try Hanwoo for dinner' };
    expect(listedTripTitle(old, 'en')).toBe('Your Korea Itinerary');
    expect(listedTripTitle({ ...old, titleChecked: true }, 'en')).toBe(old.tourTitle);
    expect(listedTripTitle({}, 'ja')).toBe('');
    const read = (f: string) => readFileSync(f, 'utf8');
    expect(read('api/_shared/plan-persistence-guard.js')).toMatch(/tourTitle: tripTitleForGuest\(root, input\.language\).*titleChecked: true/);
    for (const f of ['src/pages/MyPlansPage.tsx', 'src/pages/MapPage.tsx']) {
      expect(read(f), f).toMatch(/listedTripTitle\(plan(?:Ref)?, /);
      expect(read(f), f).not.toMatch(/\bplan(?:Ref)?\.tourTitle\b/);
    }
    expect(read('src/pages/PlanDetailPage/pdfGenerator.ts')).not.toMatch(/itinerary\?\.tour_title as string/);
    expect(read('api/_inngest/functions/processPlanAfterAI.js')).not.toMatch(/tourTitle: itinAfterBackfill/);
  });

  it('비꼼(皮肉)과 돌고래(海豚)는 음식이 아니라 남긴다', () => {
    for (const tip of ['歴史の皮肉。', '展有海豚标本。', '适合野餐。', '韩国名汤。', '양 먹이 주기.', 'ジャパンのパンダ。', 'パンソリの公演。']) expect(stopForDiets({ category: 'culture', name: '합성박물관', source_block_id: 'SYNTH', tip }, ['Vegan'], 'ja').tip).toBe(tip);
  });

  // 제목은 낱말로 고르지 않는다 — "Hanwoo" 가 소고기인 줄 목록이 몰라 옛 비건 일정의 제목과 PDF 에 저녁 추천으로 남았다.
  it('식이 손님의 여행 제목과 하루 제목에는 모델이 쓴 글이 나오지 않는다', () => {
    const days = [{ day: 1, city: 'Seoul', theme: 'Seoul — Try Hanwoo for dinner', stops: [] }];
    const plan = { planId: 'synthetic', input: { language: 'en', dietaryRestrictions: ['Vegan'] }, itinerary: { tour_title: 'Hanwoo Heaven', days } } as any;
    expect(itineraryForGuest(plan, 'en')).toMatchObject({ tour_title: 'Your Korea Itinerary', days: [{ day: 1, city: 'Seoul', stops: [] }] });
    expect((itineraryForGuest(plan, 'en') as any).days[0]).not.toHaveProperty('theme');
    for (const text of [JSON.stringify(projectPublicPlan(plan)), planToMarkdown(plan, { language: 'en' }), buildPlanHtml(plan)]) expect(text).not.toMatch(/Hanwoo/);
    expect(tripTitleForGuest(plan, 'ja')).toBe('韓国旅行プラン');
    expect(tripTitleForGuest({ ...plan, input: {} })).toBe('Hanwoo Heaven');
    expect(tripTitleForGuest(null)).toBe('');
    keepCheckedFoodText(plan.itinerary, { foodIndex: INDEX, dietary: ['Vegan'], language: 'ko' });
    expect(plan.itinerary.tour_title).toBe('나의 한국 여행 일정');
  });

  it('제목을 직접 읽는 화면이 남아 있지 않다', () => {
    for (const file of ['src/sections/home/useNextTrip.ts', 'src/sections/MobileHome.tsx', 'src/pages/MapPage.tsx', 'src/pages/MyPage.tsx', 'api/plan-status.js', 'src/pages/PlanDetailPage/index.tsx', 'src/pages/PlanDetailPage/components/PlanDocumentMasthead.tsx', 'src/pages/PlanDetailPage/components/ShareButton.tsx']) {
      const src = readFileSync(file, 'utf8');
      // 짧은 목록(users/{uid}/plans)을 읽는 화면은 저장할 때 거른 제목을 쓴다.
      const listed = ['useNextTrip', 'MobileHome', 'MyPage'].some((name) => file.includes(name));
      expect(src, file).toContain(listed ? 'listedTripTitle(' : 'tripTitleForGuest(');
      expect(src, file).not.toMatch(/itinerary\?{0,1}\.tour_title/);
    }
    // 공유 그림은 공개 사본의 제목을 쓴다(그 문이 정해진 제목으로 바꾼다).
    expect(readFileSync('api/og-image.js', 'utf8')).toContain('projectPublicPlan(plan, { language: lang }).itinerary?.tour_title');
  });

  it('화면과 브라우저 PDF 도 같은 문을 거친다', () => {
    const timeline = readFileSync('src/pages/PlanDetailPage/components/DayTimeline.tsx', 'utf8');
    expect(timeline).toContain('itineraryForGuest({ input: plan?.input, itinerary: { days: [day] } }, language)');
    // 카드뿐 아니라 이동 안내·지도·차량 안내에도 식당 이름이 나온다 → 모두 거른 칸(stops = shownDay.stops)만 쓴다.
    expect(timeline).toMatch(/const stops = shownDay\.stops \|\| \[\];/);
    expect(timeline).not.toMatch(/\bday\.stops\b/);
    expect(timeline).toMatch(/<CharterCTA day=\{shownDay\}/);
    expect(readFileSync('src/pages/PlanDetailPage/components/AdSlide.tsx', 'utf8')).toMatch(/const days = itineraryForGuest\(plan, language\)/);
    expect(readFileSync('src/pages/MapPage.tsx', 'utf8')).toMatch(/const itinerary = itineraryForGuest\(data, /);
    const pdf = readFileSync('src/pages/PlanDetailPage/pdfGenerator.ts', 'utf8');
    const at = pdf.indexOf('itineraryForGuest(plan, lang)');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(pdf.indexOf('const it = plan.itinerary'));
  });
});

it('일정 고치기: 식당에 붙은 식이 표시만으로는 통과하지 못한다', () => {
  const ctx = { foodIndex: INDEX, dietary: ['Vegan'], city: 'seoul' };
  expect(foodStopKeepsDiets({ category: 'food', name: '합성국숫집' }, ctx)).toBe(true);
  expect(foodStopKeepsDiets({ category: 'food', name: '표시만있는집', dietary_tags: ['vegan'] }, ctx)).toBe(false);
  expect(foodStopKeepsDiets({ category: 'food', name: '합성국숫집' }, { ...ctx, dietary: ['Halal', 'Vegan'] })).toBe(false);
  expect(foodStopKeepsDiets({ category: 'food', name: '표시만있는집' }, { ...ctx, dietary: ['Seafood'] })).toBe(true);
  expect(readFileSync('api/ai-planner-modify.js', 'utf8')).toContain('foodStopKeepsDiets(s, { foodIndex, dietary: dietPrefs, city: d.city || city })');
});

it('일정 고치기: 식당 바꾸기는 그날의 도시에서 고른다', () => {
  expect(readFileSync('api/ai-planner-modify.js', 'utf8')).toContain('area: cityOfTarget(itinerary, classified) || city');
});
