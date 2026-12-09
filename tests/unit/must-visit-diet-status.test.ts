/* eslint-disable @typescript-eslint/no-explicit-any -- 판정 표. */
/**
 * 꼭 갈 곳 식이 판정 (1차 A3, 2026-12-09). 서버·화면 짝을 같은 표로 잰다.
 * 1차에는 "확인됨"이 없다 — 우리 자료 식당이라도 식이 손님에게는 노란 줄(unverified). 경고를 빼는 인자도 없다.
 */
import { describe, it, expect } from 'vitest';
import * as server from '../../api/_shared/mustVisitPlaces.js';
import * as client from '../../src/pages/PlannerPage/lib/mustVisitPlaces';

const P = (o: Record<string, unknown>) => ({
  id: 'x', name: '', nameKo: '', category: '', address: '', lat: 37.5, lng: 127, city: 'seoul', source: 'naver', ...o,
});
const OUR_FOOD = P({ id: 'food:ChIJabc', source: 'our_data', name: 'Hansik Wangbijip', nameKo: '한식왕비집 을지로점', category: '음식점>한식' });

const TABLE: [string, string[], any, string][] = [
  ['할랄 + 하남돼지집', ['halal'], P({ name: 'Hanam Pig House', nameKo: '하남돼지집' }), 'conflict'],
  ['할랄 + 술집>이자카야', ['halal'], P({ name: 'Sakaba', category: '술집>이자카야' }), 'conflict'],
  ['할랄 + No Pork Halal Kitchen', ['halal'], P({ name: 'No Pork Halal Kitchen', category: '음식점' }), 'unverified'],
  ['할랄 + Seoul Public Library(구글 링크)', ['halal'], P({ name: 'Seoul Public Library', source: 'google_link' }), 'unverified'],
  ['할랄 + Republic Cafe', ['halal'], P({ name: 'Republic Cafe', category: '카페,디저트' }), 'unverified'],
  ['할랄 + The Pub Itaewon', ['halal'], P({ name: 'The Pub Itaewon' }), 'conflict'],
  ['할랄 + Seoul Brewery', ['halal'], P({ name: 'Seoul Brewery' }), 'conflict'],
  ['할랄 + Porkbelly House', ['halal'], P({ name: 'Porkbelly House' }), 'conflict'],
  ['비건 + 한식>육류,고기요리', ['vegan'], P({ name: 'Mapo Galbi', category: '한식>육류,고기요리' }), 'conflict'],
  ['채식 + 스시 오마카세', ['vegetarian'], P({ name: 'Omakase', nameKo: '스시 오마카세' }), 'conflict'],
  ['비건 + 카페', ['vegan'], P({ name: 'Cafe Onion', category: '카페,디저트' }), 'unverified'],
  ['비건 + 고기리막국수', ['vegan'], P({ name: 'Gogiri Makguksu', nameKo: '고기리막국수', category: '한식>국수' }), 'unverified'],
  ['비건 + Seoul Steakhouse', ['vegan'], P({ name: 'Seoul Steakhouse' }), 'conflict'],
  ['비건 + Mapo BBQ', ['vegan'], P({ name: 'Mapo BBQ' }), 'conflict'],
  ['비건 + 홍대 바비큐', ['vegan'], P({ name: 'Hongdae', nameKo: '홍대 바비큐' }), 'conflict'],
  ['비건 + Steel Cafe (eel 은 낱말 경계)', ['vegan'], P({ name: 'Steel Cafe' }), 'unverified'],
  ['채식 + Duck Restaurant', ['vegetarian'], P({ name: 'Duck Restaurant' }), 'conflict'],
  ['채식 + Ducky Cafe (duck 은 낱말 경계)', ['vegetarian'], P({ name: 'Ducky Cafe' }), 'unverified'],
  ['비건 + Scrabble Cafe (crab 은 낱말 경계)', ['vegan'], P({ name: 'Scrabble Cafe' }), 'unverified'],
  ['할랄 + 분류 없는 구글 링크', ['halal'], P({ name: 'Seoul Forest Spot', source: 'google_link' }), 'unverified'],
  ['할랄 + 관광명소>궁궐', ['halal'], P({ name: 'Gyeongbokgung', category: '관광명소>궁궐' }), 'none'],
  ['식이 없음 + 삼겹살집', [], P({ name: 'Samgyeopsal House', nameKo: '삼겹살집', category: '한식>육류,고기요리' }), 'none'],
  ['할랄 + 우리 자료 식당(충돌 낱말 없음)', ['halal'], OUR_FOOD, 'unverified'],
  ['할랄 + 시장(not_food 아님)', ['halal'], P({ name: 'Gwangjang Market', nameKo: '광장시장', category: '시장' }), 'unverified'],
  ['할랄 + 관광명소>market', ['halal'], P({ name: 'Mangwon Market', source: 'our_data', category: '관광명소>market' }), 'unverified'],
  ['대소문자 섞인 식이 값', ['Halal-Friendly'], P({ name: 'Pork Cutlet' }), 'conflict'],
  ['알레르기만(할랄·비건·채식 아님)', ['nut_allergy'], P({ name: 'Pork Cutlet' }), 'none'],
];

for (const [label, mod] of [['서버', server], ['화면', client]] as const) {
  describe(`mustVisitDietStatus — ${label}`, () => {
    it.each(TABLE)('%s', (_l, diets, place, want) => {
      expect(mod.mustVisitDietStatus(place, diets)).toBe(want);
    });
    it('인자는 장소와 식이 둘뿐 — 경고를 빼는 인자가 없다', () => {
      expect(mod.mustVisitDietStatus.length).toBe(2);
    });
    it('깨진 입력에도 던지지 않는다', () => {
      expect(() => mod.mustVisitDietStatus(null as any, null as any)).not.toThrow();
      expect(mod.mustVisitDietStatus(null as any, ['halal'])).toBe('unverified');
      expect(mod.mustVisitDietStatus(P({ name: 'x' }), 'halal' as any)).toBe('none');
    });
  });

  describe(`mustVisitFoodKind — ${label}`, () => {
    it.each([
      ['우리 식당 자료', OUR_FOOD, 'food'],
      ['네이버 카페,디저트', P({ category: '카페,디저트' }), 'food'],
      ['이름에 bakery', P({ name: 'Mangwon Bakery' }), 'food'],
      ['분류 없음', P({ name: 'Somewhere' }), 'unknown'],
      ['공원', P({ category: '공원' }), 'not_food'],
      ['시장', P({ category: '시장' }), 'unknown'],
      ['관광명소>궁궐', P({ category: '관광명소>궁궐' }), 'not_food'],
    ])('%s → %s', (_l, place, want) => {
      expect(mod.mustVisitFoodKind(place as any)).toBe(want);
    });
  });
}
