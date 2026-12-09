// 꼭 갈 곳 1차 A4 (2026-12-09): 요청 본문 `mustVisitPlaces` 는 requestShaper 에서 걸러 plannerIntent 에 싣기만 한다.
//   - 결제 지문·결제 주문 입력 검사는 어떤 값이 와도 꼭 갈 곳이 없을 때와 같은 글자 (돈 경계 불변).
//   - 걸러내기는 절대 던지지 않는다 — 던지면 결제 주문이 400, 결제 뒤 생성이 500.
//   - 1차에는 LLM 입력에 넣지 않는다(소스 잠금).
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizePrepayInput, prepayFingerprint } from '../../api/_shared/prepay-coverage.js';
import { shapeRequest } from '../../api/_ai_core/requestShaper.js';
import { normalizePlannerIntentV1 } from '../../api/_shared/plannerIntentV1.js';
import { buildFullPlannerIntentPayload, buildPlannerOrderInput } from '../../src/pages/PlannerPage/lib/plannerIntent';
import type { PlannerFormValues } from '../../src/components/PlannerForm';

type Dict = Record<string, unknown>;

const place = (n: number, o: Dict = {}): Dict => ({
  id: `food:test-${n}`, name: `Test Place ${n}`, nameKo: `시험 식당 ${n}`, category: '한식',
  address: `서울특별시 중구 시험로 ${n}`, lat: 37.5 + n / 1000, lng: 126.9 + n / 1000, city: 'seoul', source: 'our_data', ...o,
});
const TWO = [place(1), place(2, { source: 'naver', id: 'naver:2' })];
const SIX = [1, 2, 3, 4, 5, 6].map((n) => place(n));

const VARIANTS: Record<string, unknown> = {
  '없음': undefined,
  '정상 2곳': TWO,
  '정상 6곳(5곳 상한)': SIX,
  '잘못된 6곳': [null, 'x', 7, [], { name: 'no coords', source: 'naver' }, place(9, { lat: 51.5, lng: -0.1 })],
  '글자': 'Gwangjang Market',
  '숫자': 42,
  'null': null,
  '깊은 객체': { a: { b: { c: [place(1)] } } },
};

const BASE: Dict = {
  regions: ['Seoul'], dietPrefs: ['Seafood'], dietaryRestrictions: ['Halal'],
  startDate: '2099-12-01', durationDays: 3, pax: 2, arrival_airport: 'ICN', departure_airport: 'ICN',
  arrival_city: 'seoul', departure_city: 'seoul',
  revisionReason: 'too_busy', revisionNote: 'slower please', avoidList: 'N Seoul Tower',
};
const bodyWith = (mv: unknown): Dict => (mv === undefined ? { ...BASE } : { ...BASE, mustVisitPlaces: mv });

describe('꼭 갈 곳 A4 — 결제 지문·결제 주문 입력은 꼭 갈 곳과 상관없다', () => {
  const fp = (body: Dict) => {
    const n = normalizePrepayInput(body);
    expect(n.ok, JSON.stringify(n)).toBe(true);
    return prepayFingerprint((n as { input: Dict }).input);
  };
  const baseFp = fp(bodyWith(undefined));

  it.each(Object.keys(VARIANTS))('%s → 결제 주문 입력 통과 + 지문이 같은 글자', (name) => {
    expect(fp(bodyWith(VARIANTS[name]))).toBe(baseFp);
  });

  it.each(Object.keys(VARIANTS))('%s → planner_intent_v1 안에 넣어 보내도 통과 + 지문이 같은 글자', (name) => {
    const body = { ...bodyWith(VARIANTS[name]), planner_intent_v1: { version: 1, mustVisitPlaces: VARIANTS[name] } };
    expect(fp(body)).toBe(baseFp);
  });
});

describe('꼭 갈 곳 A4 — requestShaper 가 걸러 plannerIntent 에 싣는다(던지지 않음)', () => {
  const base = shapeRequest(bodyWith(undefined), null, true, null);

  it.each(Object.keys(VARIANTS))('%s → 던지지 않고 배열, 다른 칸은 그대로', (name) => {
    const s = shapeRequest(bodyWith(VARIANTS[name]), null, true, null);
    const mv = s.plannerIntent.mustVisitPlaces;
    expect(Array.isArray(mv)).toBe(true);
    expect(JSON.parse(JSON.stringify(mv))).toEqual(mv); // 칸이 조용히 사라지지 않는다(undefined·함수 없음)
    for (const k of ['arrivalCity', 'departureCity', 'departure_airport', 'regions', 'dietPrefs', 'dietaryRestrictions', 'startDate', 'durationDays', 'pax'] as const) {
      expect(s[k], `${name}: ${k}`).toEqual(base[k]);
    }
    expect(s.plannerIntent.revision, name).toEqual(base.plannerIntent.revision);
    const { mustVisitPlaces: _a, ...restIntent } = s.plannerIntent;
    const { mustVisitPlaces: _b, ...restBase } = base.plannerIntent;
    void _a; void _b;
    expect(restIntent, name).toEqual(restBase);
  });

  it('개수: 없음 → [], 정상 2곳 → 2곳(9칸 그대로), 6곳 → 5곳, 잘못된 값 → []', () => {
    const mv = (v: unknown) => shapeRequest(bodyWith(v), null, true, null).plannerIntent.mustVisitPlaces;
    expect(mv(undefined)).toEqual([]);
    expect(mv(TWO)).toEqual(TWO);
    expect(mv(SIX)).toHaveLength(5);
    for (const name of ['잘못된 6곳', '글자', '숫자', 'null', '깊은 객체']) expect(mv(VARIANTS[name]), name).toEqual([]);
  });

  it('planner_intent_v1.mustVisitPlaces 에 잘못된 값이 와도 던지지 않는다(requestShaper 길·v1 만 읽는 길 모두)', () => {
    for (const [name, v] of Object.entries(VARIANTS)) {
      const body = { ...BASE, planner_intent_v1: { version: 1, mustVisitPlaces: v } };
      expect(() => shapeRequest(body, null, true, null), name).not.toThrow();
      const intent = normalizePlannerIntentV1(body);
      expect(Array.isArray(intent.mustVisitPlaces), name).toBe(true);
    }
    expect(normalizePlannerIntentV1({ planner_intent_v1: { version: 1, mustVisitPlaces: SIX } }).mustVisitPlaces).toHaveLength(5);
  });
});

describe('꼭 갈 곳 A4 — 화면 쪽 요청 본문', () => {
  const values = {
    regions: ['Seoul'], startDate: '2099-12-01', endDate: '2099-12-03', durationDays: 3, pax: 2,
    categories: ['Food'], dietPrefs: ['Seafood'], dietaryRestrictions: ['Halal'],
  } as unknown as PlannerFormValues;
  const revision = { reasonCodes: ['too_busy'], note: 'slower', avoidStopNames: ['N Seoul Tower', 'Myeongdong'] };

  it('2곳이면 그 2곳, 0곳이면 열쇠가 undefined, 잘못된 값은 걸러진다', () => {
    expect(buildFullPlannerIntentPayload({ ...values, mustVisitPlaces: TWO } as PlannerFormValues, 'en').flat.mustVisitPlaces).toEqual(TWO);
    expect(buildFullPlannerIntentPayload({ ...values, mustVisitPlaces: [] } as PlannerFormValues, 'en').flat.mustVisitPlaces).toBeUndefined();
    expect(buildFullPlannerIntentPayload(values, 'en').flat.mustVisitPlaces).toBeUndefined();
    const junk = { ...values, mustVisitPlaces: VARIANTS['잘못된 6곳'] } as unknown as PlannerFormValues;
    expect(buildFullPlannerIntentPayload(junk, 'en').plannerIntentV1.mustVisitPlaces).toEqual([]);
  });

  it('다시 만들기: avoidList 는 꼭 갈 곳 유무와 상관없이 같다', () => {
    const without = buildFullPlannerIntentPayload(values, 'en', revision).flat;
    const withMv = buildFullPlannerIntentPayload({ ...values, mustVisitPlaces: TWO } as PlannerFormValues, 'en', revision).flat;
    expect(withMv.avoidList).toBe(without.avoidList);
    expect(withMv.avoidList).toBe('N Seoul Tower,Myeongdong');
  });

  it('화면이 실제 결제 주문에 보내는 입력(buildPlannerOrderInput)을 서버가 받아도 결제 지문이 같다', () => {
    const order = (v: PlannerFormValues) => {
      const input = buildPlannerOrderInput(v, 'en');
      const n = normalizePrepayInput(input);
      expect(n.ok, JSON.stringify(n)).toBe(true);
      return prepayFingerprint((n as { input: Dict }).input);
    };
    const withMv = { ...values, mustVisitPlaces: TWO } as PlannerFormValues;
    expect(buildPlannerOrderInput(withMv, 'en').mustVisitPlaces).toEqual(TWO); // 본문에는 실린다
    expect(order(withMv)).toBe(order(values));
    expect(order({ ...values, mustVisitPlaces: VARIANTS['잘못된 6곳'] } as unknown as PlannerFormValues)).toBe(order(values));
  });
});

describe('꼭 갈 곳 A4 — 소스 잠금(1차 한정, 2차에서 푼다)', () => {
  it('1차에서는 LLM 입력에 안 넣는다: api/_ai_core/ 에서 mustVisit 글자가 든 파일 = requestShaper.js 하나', () => {
    const dir = resolve(process.cwd(), 'api/_ai_core');
    const hits = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile() && /\.(m?js|ts)$/.test(d.name))
      .filter((d) => readFileSync(resolve(d.parentPath, d.name), 'utf8').includes('mustVisit'))
      .map((d) => d.name);
    expect(hits).toEqual(['requestShaper.js']);
  });
});
