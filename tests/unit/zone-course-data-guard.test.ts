// 2026-12-12 zone course data guard.
//   - 경주 코스 이름에 키릴 글자("Hwangni" + "\u0434\u0430\u043D" + "gil")가 섞여 손님 화면에 나갔다.
//   - DMZ 하루의 점심이 서울 식당 목록에서 골라져 "홍대 맛집"(42km)이 됐다. 파주 식당은 목록에 0곳이라
//     식사 칸은 이름 + 실제 좌표를 가진 stop 이어야 한다(그래야 matchFoodPlaceholder 를 타지 않는다).
//   - 도라산역 "southernmost"·imjingak.co.kr 예약·"1.6m 높이" 같은 틀린 사실이 돌아오지 않게 한다.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import dmzOdusan from '../../src/data/zone_courses/seoul_dmz_odusan_standard.json';
import dmzTour from '../../src/data/zone_courses/seoul_dmz_tour_standard.json';
import { expandBlocksToItinerary } from '../../api/_ai_core/blockMode.js';
import { runDuplicateStopGate } from '../../api/_ai_core/finalItineraryGate.js';
import { isCacheGeoConsistent } from '../../api/_ai_core/agents/RouteAgent.js';
import { methodLabel } from '../../src/pages/PlanDetailPage/lib/transitArrow';

const ZONE_DIR = join(process.cwd(), 'src', 'data', 'zone_courses');
const DMZ_INDEX = resolve(process.cwd(), 'api/_dmz_index.json');
const ODD_SCRIPT = /[\u0370-\u03FF\u0400-\u052F\uFFFD]/u; // 그리스·키릴·깨진 글자
const WRONG_FACTS = ['southernmost', '최남단', '最南端', 'imjingak.co.kr', '1.6m', '1.6米'];

type Stop = { order: number; name?: string; category?: string; lat?: number; lng?: number };

function km(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

describe('zone course data guard', () => {
  it('zone course JSON and the DMZ index carry no Cyrillic, Greek or U+FFFD characters', () => {
    const files = readdirSync(ZONE_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => join(ZONE_DIR, f))
      .concat(DMZ_INDEX);
    const bad = files.flatMap((f) => readFileSync(f, 'utf8')
      .split(/\r?\n/)
      .flatMap((line, i) => (ODD_SCRIPT.test(line) ? [`${f}:${i + 1}`] : [])));
    expect(bad).toEqual([]);
  });

  it('DMZ blocks and the DMZ index do not repeat known-wrong facts', () => {
    const texts = [JSON.stringify(dmzTour), JSON.stringify(dmzOdusan), readFileSync(DMZ_INDEX, 'utf8')];
    for (const text of texts) {
      for (const wrong of WRONG_FACTS) expect(text).not.toContain(wrong);
    }
    // 도라산역은 파주시 DMZ 평화관광 셔틀 코스에 없다(별도 열차·별도 출입).
    expect((dmzTour.stops as Stop[]).map((s) => s.name)).not.toContain('도라산역');
  });

  // transitCache.js 는 source 가 mock 이 아닌 구간을 그대로 손님 화면에 쓴다(mixed → 'subway+bus').
  // 이름표가 없는 수단은 methodLabel() 이 "shuttle" 같은 날것 영어를 4개 언어 화면에 찍는다.
  it('transit modes shown from zone course data have a label in all four languages', () => {
    const modes = new Set<string>();
    for (const f of readdirSync(ZONE_DIR).filter((name) => name.endsWith('.json'))) {
      const legs = Object.values(JSON.parse(readFileSync(join(ZONE_DIR, f), 'utf8')).transit_matrix || {});
      for (const leg of legs as { mode?: string; source?: string }[]) {
        if (leg.source !== 'mock') modes.add(!leg.mode || leg.mode === 'mixed' ? 'subway+bus' : leg.mode);
      }
    }
    expect(modes).toContain('shuttle');
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const locale = JSON.parse(readFileSync(resolve(process.cwd(), `src/i18n/locales/${lang}.json`), 'utf8'));
      for (const mode of modes) expect(methodLabel(mode, locale.planDetail.transit), `${lang}:${mode}`).not.toBe(mode);
    }
  });

  // RouteAgent 는 캐시 구간의 distance_m 이 두 stop 직선거리의 ±50% 밖이면 캐시를 버리고 길찾기로 간다
  // (isCacheGeoConsistent). 셔틀만 다니는 DMZ 구간에 도로 거리를 넣으면 "Car 5min" 이 조용히 돌아온다.
  it('DMZ shuttle legs keep a distance the transit cache still trusts', () => {
    const stops = new Map((dmzTour.stops as Stop[]).map((s) => [s.order, s]));
    const legs = Object.values(dmzTour.transit_matrix) as { from_order: number; to_order: number; source: string; distance_m: number }[];
    const manual = legs.filter((leg) => leg.source === 'manual');
    expect(manual.length).toBeGreaterThan(0);
    for (const leg of manual) {
      const a = stops.get(leg.from_order)!;
      const b = stops.get(leg.to_order)!;
      expect(leg.distance_m).toBeGreaterThan(0);
      // transitCache.lookupTransitCache 와 같은 반올림(0.1km)
      const cached = { distanceKm: Math.round((leg.distance_m / 1000) * 10) / 10 };
      expect(isCacheGeoConsistent(km(a.lat!, a.lng!, b.lat!, b.lng!), cached), `${leg.from_order}->${leg.to_order}`).toBe(true);
    }
  });

  // 실제 식당 목록을 넣는다 — 옛 자료(이름 없는 placeholder)라면 여기서 홍대 식당이 골라져 실패한다.
  const foodIndex = JSON.parse(readFileSync(resolve(process.cwd(), 'api/_food_index.json'), 'utf8'));
  const input = { durationDays: 1, language: 'en', area: 'seoul', startDate: '2026-09-01', dietPrefs: [], foodIndex };

  for (const block of [dmzTour, dmzOdusan]) {
    it(`${block.id}: meal stops keep their own name and stay within 10 km of the previous sight`, () => {
      const mealStops = (block.stops as Stop[]).filter((s) => s.category === 'food');
      expect(mealStops.length).toBeGreaterThan(0);
      for (const s of mealStops) {
        expect(s.name).toBeTruthy();
        expect(Number(s.lat)).not.toBe(0);
        expect(Number(s.lng)).not.toBe(0);
      }

      const itinerary = expandBlocksToItinerary({ day_selections: [{ day: 1, block_id: block.id }] }, [block], input);
      let anchor: [number, number] | null = null;
      for (const s of itinerary.days[0].stops as Stop[]) {
        if (s.category === 'food') {
          expect(s.name).toBe(mealStops.find((m) => m.order === s.order)?.name);
          expect(anchor).not.toBeNull();
          expect(km(anchor![0], anchor![1], Number(s.lat), Number(s.lng))).toBeLessThanOrEqual(10);
        } else if (Number(s.lat) && Number(s.lng)) {
          anchor = [Number(s.lat), Number(s.lng)];
        }
      }
      expect(runDuplicateStopGate(itinerary).ok).toBe(true);
    });
  }
});
