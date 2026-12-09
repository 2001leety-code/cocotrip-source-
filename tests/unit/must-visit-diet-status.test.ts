/* eslint-disable @typescript-eslint/no-explicit-any -- 판정 표. */
/**
 * 꼭 갈 곳 식이 판정 (1차 A3, 2026-12-09). 서버·화면 짝을 같은 표로 잰다.
 * 1차에는 "확인됨"이 없다 — 우리 자료 식당이라도 식이 손님에게는 노란 줄(unverified). 경고를 빼는 인자도 없다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  // 검토 09 꼭 1 (2026-12-09): 우리 관광 자료의 먹자골목·밤거리는 분류가 "관광명소>food_street" 꼴(linkPlaceMatch).
  ['할랄 + 우리 관광 자료 족발골목', ['halal'], P({ id: 'attr:jangchung', source: 'our_data', name: 'Jangchung Jokbal Alley', nameKo: '장충동 족발골목', category: '관광명소>food_street' }), 'conflict'],
  ['할랄 + 노가리골목(충돌 낱말 없음)', ['halal'], P({ id: 'attr:nogari', source: 'our_data', name: 'Euljiro Nogari Alley', nameKo: '을지로 노가리골목', category: '관광명소>food_street' }), 'unverified'],
  ['할랄 + 낭만포차', ['halal'], P({ id: 'attr:pocha', source: 'our_data', name: 'Romance Pocha', nameKo: '낭만포차', category: '관광명소>food_street' }), 'conflict'],
  ['할랄 + 홍대거리(nightlife)', ['halal'], P({ id: 'attr:hongdae', source: 'our_data', name: 'Hongdae Street', nameKo: '홍대거리', category: '관광명소>nightlife' }), 'unverified'],
  ['비건 + N서울타워 야경(night_view)', ['vegan'], P({ id: 'attr:tower', source: 'our_data', name: 'N Seoul Tower Night', nameKo: 'N서울타워 야경', category: '관광명소>night_view' }), 'none'],
  ['할랄 + 네이버가 명소로 본 족발골목(분류를 잘못 봐도 줄은 남음)', ['halal'], P({ name: 'Jokbal Alley', nameKo: '장충동 족발골목', category: '여행,명소>테마거리' }), 'unverified'],
  ['할랄 + 맥주박물관(먹는 곳 아님 + 충돌 낱말 = 노란 줄, 막지 않음)', ['halal'], P({ name: 'Beer Museum', nameKo: '맥주박물관', category: '관광명소>museum' }), 'unverified'],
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
      ['관광명소>food_street', P({ category: '관광명소>food_street' }), 'unknown'],
      ['관광명소>nightlife', P({ category: '관광명소>nightlife' }), 'unknown'],
      ['관광명소>night_market', P({ category: '관광명소>night_market' }), 'unknown'],
    ])('%s → %s', (_l, place, want) => {
      expect(mod.mustVisitFoodKind(place as any)).toBe(want);
    });
  });

  describe(`실제 관광 자료 — ${label}`, () => {
    // linkPlaceMatch 가 우리 관광 자료를 장소로 만드는 모양 그대로(id attr:키, 분류 "관광명소>테마").
    const data = JSON.parse(readFileSync(resolve(process.cwd(), 'api/_attractions_index.json'), 'utf8'));
    const rows = (Array.isArray(data) ? data : data.attractions || []) as any[];
    const eatThemes = new Set(['food_street', 'nightlife', 'night_market']);
    const eatRows = rows.filter((r) => eatThemes.has(r.theme));
    it('먹자골목·밤거리·야시장 테마가 자료에 있다(픽스처가 실제와 어긋나지 않게)', () => {
      expect(eatRows.length).toBeGreaterThanOrEqual(10);
    });
    it('자료의 theme 목록이 이 시험이 아는 것과 같다 — 새 theme 가 생기면 먹는 곳인지 판정부터 정한다', () => {
      expect([...new Set(rows.map((r) => r.theme))].sort()).toEqual(['food_street', 'museum', 'night_market', 'night_view', 'nightlife', 'temple']);
    });
    it('그 모든 줄이 식이 손님에게 "none" 이 아니다(노란 줄 또는 막힘)', () => {
      for (const r of eatRows) {
        const place = P({ id: `attr:${r.key}`, source: 'our_data', name: r.name.en || r.name.ko, nameKo: r.name.ko || '', category: `관광명소>${r.theme}` });
        for (const diets of [['Halal'], ['Vegan'], ['Vegetarian']]) {
          expect(mod.mustVisitDietStatus(place, diets), `${r.name.ko} ${diets[0]}`).not.toBe('none');
        }
      }
    });
  });
}
