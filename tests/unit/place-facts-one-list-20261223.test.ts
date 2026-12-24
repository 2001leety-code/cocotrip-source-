// @vitest-environment jsdom
/**
 * 입장료 한 목록 (2026-12-23) — 제3땅굴이 투어 화면 7,700원, 차터 견적 4,000원, 플래너 12,200원이던 것을 한 표로 모았다.
 * 잠그는 것: 투어가 들르는 곳은 모두 사실표(api/_shared/place-facts.js)에 있고, 투어·차터·플래너가 같은 금액을 말한다.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PLACE_FACTS, placeFeeKrw } from '../../api/_shared/place-facts.js';
import { TOURS } from '../../src/data/tours';
import { useQuoteCalculator } from '../../src/hooks/useQuoteCalculator';
import type { WizardState } from '../../src/components/charter/types';
import themes from '../../src/data/attractions/themes.json';
import temples from '../../src/data/attractions/temples.json';

type Fact = { feeKRW: number; closed: string; hours: string; limits: string; source: string; checkedOn: string | null };
const facts = Object.entries(PLACE_FACTS) as [string, Fact][];
// 식당 한 끼는 입장료도 휴무도 정해진 곳이 아니다. 3일 투어는 판매에서 내리는 중(#1638)이라 옛 일정을 옮기지 않는다.
const isMeal = (name: string) => name.startsWith('점심 — ');
const SKIP_TOURS = ['tour-multicity-3d'];

describe('투어가 들르는 곳은 모두 표에 있다', () => {
  it('새 코스가 표에 없는 곳을 들르면 여기서 걸린다 — 공식 안내를 확인해 place-facts.js 에 넣는다', () => {
    const missing = TOURS.filter((t) => !SKIP_TOURS.includes(t.id))
      .flatMap((t) => (t.stops || []).map((s) => s.name.ko))
      .filter((name) => !isMeal(name) && placeFeeKrw(name) === null);
    expect(missing).toEqual([]);
  });

  it('확인한 곳은 쉬는 날·출처·확인한 날이 다 있고, 확인 못 한 곳은 늘지 않는다', () => {
    for (const [name, fact] of facts) {
      if (!fact.checkedOn) continue;
      expect(fact.checkedOn, name).toMatch(/^20\d\d-\d\d-\d\d$/);
      expect(fact.closed, `${name} 쉬는 날`).not.toBe('');
      expect(fact.source, `${name} 출처`).not.toBe('');
    }
    // 거리·공원·해변·식당가 16, 쁘띠프랑스 1(두 안내가 서로 다름), 낙산사 1(무료라는 공식 안내를 못 봄). 확인하면 이 수를 줄인다.
    expect(facts.filter(([, fact]) => !fact.checkedOn).length).toBeLessThanOrEqual(18);
  });
});

describe('같은 곳은 어디서나 같은 금액이다', () => {
  it('투어 화면', () => {
    for (const tour of TOURS) for (const stop of tour.stops || []) {
      const fee = placeFeeKrw(stop.name.ko);
      if (fee !== null) expect(stop.entry_fee_krw, `${tour.id} ${stop.name.ko}`).toBe(fee);
    }
    const fee = (id: string, name: string) => TOURS.find((t) => t.id === id)!.stops!.find((s) => s.name.ko === name)!.entry_fee_krw;
    expect(fee('tour-nami-chuncheon', '남이섬')).toBe(19000);
    expect(fee('tour-ganghwa', '전등사')).toBe(0);
  });

  it('차터 견적은 같은 표의 요금을 더하고, 가격표에는 따로 적지 않는다', () => {
    const attractions = (startDate?: string, destinationKey = 'dmz') => renderHook(() => useQuoteCalculator({
      origin: 'SEL_METRO', service: 'day_tour', destinationKey, vehicle: 'staria_9', paxCount: 2, startDate, options: {},
    } as WizardState)).result.current.quote?.estimatedAttractionsKRW;
    // DMZ 파주 = 곤돌라 12,000 만 돈을 낸다(임진각·오두산·아울렛 무료).
    expect(attractions('2026-12-30')).toBe(12000 * 2);
    expect(attractions()).toBe(12000 * 2);
    // 서울 근교 = 남이섬 19,000 + 쁘띠프랑스 12,000 + 아침고요수목원 11,000.
    expect(attractions('2026-12-30', 'seoul-suburb')).toBe((19000 + 12000 + 11000) * 2);
    for (const path of ['src/data/pricing_spec.json', 'api/_pricing_spec.json']) {
      expect(readFileSync(path, 'utf8')).not.toContain('attraction_fees');
    }
  });

  it('숫자와 글이 서로 다른 금액을 말하지 않는다', () => {
    const tip = (id: string, name: string) => TOURS.find((t) => t.id === id)!.stops!.find((s) => s.name.ko === name)!.tip!;
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
      expect(tip('tour-nami-chuncheon', '남이섬')[lang]).toContain('₩19,000');
      expect(tip('tour-seoul-city', 'N서울타워 (남산)')[lang]).toContain('₩29,000');
      expect(tip('tour-dmz', '임진각 평화곤돌라')[lang]).toContain('₩12,000');
    }
    expect(JSON.stringify(TOURS.find((t) => t.id === 'tour-nami-chuncheon'))).not.toContain('16,000');
  });

  it('플래너 자료', () => {
    const seen: string[] = [];
    const check = (name: string, fee: number, where: string) => {
      const fact = facts.find(([key, f]) => key === name || (f as { also?: string[] }).also?.includes(name));
      if (!fact || !fact[1].checkedOn) return;
      seen.push(name);
      expect(fee, `${where} ${name}`).toBe(fact[1].feeKRW);
    };
    for (const list of [themes, temples]) {
      const walk = (x: unknown): void => {
        if (Array.isArray(x)) return x.forEach(walk);
        if (!x || typeof x !== 'object') return;
        const row = x as { name?: { ko?: string }; entry_fee_krw?: number };
        if (row.name?.ko && typeof row.entry_fee_krw === 'number') check(row.name.ko, row.entry_fee_krw, 'attractions');
        Object.values(x).forEach(walk);
      };
      walk(list);
    }
    const dir = 'src/data/zone_courses';
    for (const file of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.json'))) {
      const course = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as { stops?: { name: string; entry_fee_krw?: number }[] };
      for (const stop of course.stops || []) if (typeof stop.entry_fee_krw === 'number') check(stop.name, stop.entry_fee_krw, file);
    }
    for (const name of ['남이섬', 'N서울타워', '불국사', '석굴암', '경복궁', '오두산통일전망대']) {
      expect(seen, name).toContain(name);
    }
  });
});

describe('표에 없는 곳과 닫는 곳', () => {
  it('자갈치시장 쉬는 날은 사실표·투어 화면·손님 답장이 네 언어 모두 같다(첫째·셋째·다섯째 화요일)', () => {
    expect(PLACE_FACTS['자갈치시장 + 점심'].closed).toContain('다섯째');
    expect(JSON.stringify(TOURS.find((t) => t.id === 'tour-busan-city')?.highlights || TOURS.map((t) => t.highlights))).toContain('다섯째 화요일');
    const manual = readFileSync('api/_shared/support-manual.js', 'utf8') + readFileSync('api/_shared/support-manual-ja-zh.js', 'utf8');
    for (const line of ['첫째·셋째·다섯째 화요일', 'first, third and fifth Tuesdays', '第一・第三・第五火曜日', '第一、第三和第五个周二']) expect(manual).toContain(line);
  });
  it('공사로 닫는 곳을 무료로 보이지 않고, 모르는 곳은 null 이다', () => {
    expect(placeFeeKrw('N서울타워')).toBe(29000);
    expect(placeFeeKrw('없는 곳')).toBeNull();
  });
});
