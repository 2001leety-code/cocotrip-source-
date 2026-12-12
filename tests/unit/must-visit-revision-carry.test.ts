// @vitest-environment jsdom
/**
 * 꼭 갈 곳 1차 A6 (2026-12-09) — "다시 만들기" 길 3군데: 값 뽑기 → 스냅숏 sanitizeValues → 읽기.
 * 허용한 칸만 통과시키는 sanitizeValues 에 줄이 빠지면 조용히 버려진다 — 그 자리를 잠근다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPlannerValuesFromPlan } from '../../src/pages/PlanDetailPage/lib/revisionPrefill';
import {
  clearPlannerRevisionSnapshot, readPlannerRevisionSnapshot, writePlannerRevisionSnapshot,
} from '../../src/pages/PlannerPage/lib/plannerRevisionSnapshot';
import type { PlanDocument } from '../../src/pages/PlanDetailPage/types';

afterEach(() => clearPlannerRevisionSnapshot());

const PLACE = { id: 'naver:1', name: 'Onion Anguk', nameKo: '어니언 안국', category: '카페', address: '서울 종로구 계동길 5', lat: 37.578, lng: 126.986, city: 'seoul', source: 'naver' };
const six = Array.from({ length: 6 }, (_, i) => ({ ...PLACE, id: `n:${i}`, name: `P${i}`, lat: 37 + i / 10 }));
const plan = (mustVisitPlaces: unknown, extra: Record<string, unknown> = {}) => ({
  input: { regions: ['seoul'], startDate: '2027-03-10', dietaryRestrictions: ['Halal'], planner_intent_v1: { mustVisitPlaces }, ...extra },
  itinerary: { days: [{ date: '2027-03-10', stops: [{ name: 'Gyeongbokgung' }, { name: 'Namsan Tower' }] }] },
}) as unknown as PlanDocument;

describe('extractPlannerValuesFromPlan', () => {
  it('input.planner_intent_v1.mustVisitPlaces → mustVisitPlaces (9칸)', () => {
    expect(extractPlannerValuesFromPlan(plan([PLACE])).mustVisitPlaces).toEqual([PLACE]);
  });
  it.each([
    ['칸 없는 옛 일정', plan(undefined, { planner_intent_v1: undefined })],
    ['빈 목록', plan([])],
    ['깨진 값', plan('junk')],
    ['planner_intent_v1 가 글자', plan(undefined, { planner_intent_v1: 'x' })],
  ])('%s → 열쇠 없음', (_l, doc) => {
    expect('mustVisitPlaces' in extractPlannerValuesFromPlan(doc)).toBe(false);
  });
});

describe('스냅숏 쓰기 → 읽기', () => {
  const roundTrip = (values: Record<string, unknown>, avoid = ['Gyeongbokgung', 'Namsan Tower']) => {
    writePlannerRevisionSnapshot('plan-1', values, { reasonCodes: [], note: '', avoidStopNames: avoid });
    return readPlannerRevisionSnapshot('plan-1');
  };
  it('일정 문서에서 뽑은 값이 스냅숏을 지나도 남는다', () => {
    expect(roundTrip(extractPlannerValuesFromPlan(plan([PLACE]))).values.mustVisitPlaces).toEqual([PLACE]);
  });
  it('6곳 → 5곳', () => {
    expect(roundTrip({ mustVisitPlaces: six }).values.mustVisitPlaces).toHaveLength(5);
  });
  it('깨진 값 → 열쇠 없음', () => {
    expect('mustVisitPlaces' in roundTrip({ mustVisitPlaces: [{ id: 1 }, null, 'x'] }).values).toBe(false);
  });
  it('PlannerPage 가 읽은 스냅숏 값을 위자드 initialValues 로 넘긴다(위자드가 다시 거른다)', () => {
    expect(readFileSync('src/pages/PlannerPage/index.tsx', 'utf8')).toContain('mustVisitPlaces: snapshotValues?.mustVisitPlaces,');
  });
  it('avoidStopNames 는 꼭 갈 곳 유무와 상관없이 같다', () => {
    const withPlaces = roundTrip(extractPlannerValuesFromPlan(plan([PLACE]))).revision;
    clearPlannerRevisionSnapshot();
    const without = roundTrip(extractPlannerValuesFromPlan(plan(undefined))).revision;
    expect(withPlaces.avoidStopNames).toEqual(['Gyeongbokgung', 'Namsan Tower']);
    expect(withPlaces).toEqual(without);
  });
});
