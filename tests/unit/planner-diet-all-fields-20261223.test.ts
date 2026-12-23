/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 할랄·비건·채식은 두 칸(정식 식이 칸, 음식 취향 칸)에 나뉘어 저장·전송될 수 있다. 한 칸만 읽던 곳마다 제한이
 * 사라져, 저장된 일정의 식당을 바꾸면 비건 손님에게 고깃집이 들어갔다. 읽는 곳은 모두 같은 함수를 쓴다.
 * 수정 요청(/api/ai-planner-modify)은 실제 핸들러·식당 고르기·재방문 교체·중복 판정으로 확인한다. 합성 식당만 쓴다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({ plan: null as any, saved: null as any, dietaryRequired: null as any, newDay: null as any }));
const BBQ = { name: '합성고깃집', nameEn: 'Synthetic BBQ', city: 'seoul', tag: 'general', cuisine: 'Korean BBQ', address: '서울특별시 중구 세종대로 1', lat: 37.5665, lng: 126.978, rating: 4.9, reviewCount: 9000 };
const vegan = (n: number) => ({ name: `합성비건${n}`, nameEn: `Synthetic Vegan ${n}`, city: 'seoul', tag: 'vegan', verification_status: 'vegan_options', address: `서울특별시 중구 세종대로 ${10 + n}`, lat: 37.5665, lng: 126.978, rating: 4.1, reviewCount: 50 });

vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({
    doc: () => ({ get: async () => ({ exists: true, updateTime: 1, data: () => structuredClone(fx.plan) }) }),
    add: async () => undefined,
  }) }),
}));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, uid: 'synthetic-owner', email: 'synthetic@example.invalid' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: async () => undefined }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => undefined }));
vi.mock('../../api/_shared/save-if-unchanged.js', () => ({ saveIfUnchanged: async (_db: any, _ref: any, _t: any, patch: any) => { fx.saved = structuredClone(patch); return { conflict: false }; } }));
vi.mock('../../api/_ai_core/geminiPipeline.js', () => ({ loadFoodIndex: async () => [BBQ, vegan(1), vegan(2), vegan(3)] }));
vi.mock('../../api/_ai_core/planPersister.js', () => ({ backfillStopEndTimes: () => {}, applyArrivalRestNote: () => {}, applyDepartureMealNote: () => {} }));
vi.mock('../../api/_ai_core/responseValidator.js', async (original) => ({ ...(await original() as object), validatePatternStructure: () => [] }));
vi.mock('../../api/_ai_core/blockMode.js', async (original) => ({
  ...(await original() as object),
  fetchAvailableBlocks: async (_db: any, _city: any, opts: any) => { fx.dietaryRequired = opts.dietaryRequired; return [{ id: 'block-new', zone: '강남' }]; },
  expandBlocksToItinerary: () => ({ days: [structuredClone(fx.newDay)] }),
}));

const { default: handler } = await import('../../api/ai-planner-modify.js');
const { savedPlanDiets, splitDiets } = await import('../../api/_shared/diet-dishes.js');
const { shapeRequest } = await import('../../api/_ai_core/requestShaper.js');
const { normalizeQuickPreviewIntent } = await import('../../api/_shared/quickPreviewIntent.js');

const food = (row: any, order = 2) => ({ order, name: row.name, display_name: row.nameEn, category: 'food', start_time: '12:00', stay_min: 60, address: row.address, lat: row.lat, lng: row.lng, ...(row.tag === 'vegan' ? { dietary_tags: ['vegan'], tag: 'vegan' } : {}) });
const place = (name: string, order: number) => ({ order, name, category: 'culture', start_time: `${10 + order}:00`, stay_min: 60 });
const foods = () => fx.saved.itinerary.days.map((d: any) => d.stops.filter((s: any) => s.category === 'food').map((s: any) => s.name));

async function modify(request_text: string) {
  const out = { statusCode: 0, json: null as any };
  const res = { headersSent: false, writeHead(c: number) { out.statusCode = c; }, end(b?: string) { out.json = b ? JSON.parse(b) : null; } };
  await handler({ method: 'POST', headers: {}, body: { planId: 'synthetic', request_text } } as any, res as any);
  return out;
}

beforeEach(() => {
  fx.saved = null; fx.dietaryRequired = null; fx.newDay = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fx.plan = {
    uid: 'synthetic-owner',
    // 두 칸에 나눠 저장된 일정: 취향 칸에는 비건이 없고 정식 칸에만 있다.
    input: { language: 'en', area: 'seoul', regions: ['seoul'], arrival_rest_day: false, dietary: ['Seafood', 'Street'], dietaryRestrictions: ['Vegan'] },
    itinerary: { days: [
      { day: 1, city: 'Seoul', stops: [place('합성박물관', 1), food(vegan(1)), place('합성공원', 3)] },
      { day: 2, city: 'Seoul', stops: [place('합성미술관', 1), food(vegan(2)), place('합성시장', 3)] },
    ] },
  };
});
afterEach(() => vi.restoreAllMocks());

describe('저장된 일정 수정 — 어느 칸에 저장된 식이도 끝까지 지킨다', () => {
  it('식당 바꾸기: 평점이 더 높은 고깃집이 아니라 비건 식당으로 바뀐다', async () => {
    const r = await modify('Day 1 식당 바꿔줘');
    expect(r.statusCode).toBe(200);
    expect(foods().flat()).not.toContain(BBQ.name);
    expect(foods()[0][0]).toMatch(/^합성비건/);
    expect(foods()[0][0]).not.toBe('합성비건1');
  });

  it('식이가 없는 일정은 전처럼 평점 높은 식당으로 바뀐다(이 시험이 실제로 고르기를 거친다는 확인)', async () => {
    fx.plan.input = { ...fx.plan.input, dietary: [], dietaryRestrictions: [] };
    expect((await modify('Day 1 식당 바꿔줘')).statusCode).toBe(200);
    expect(foods()[0]).toEqual([BBQ.name]);
  });

  it('채식 손님에게 비건 식당은 된다', async () => {
    fx.plan.input = { ...fx.plan.input, dietary: null, dietaryRestrictions: ['Vegetarian'] };
    expect((await modify('Day 1 식당 바꿔줘')).statusCode).toBe(200);
    expect(foods()[0][0]).toMatch(/^합성비건/);
  });

  it('하루 전체 바꾸기: 블록을 고를 때 식이를 넘기고, 맞지 않는 식당이 들어오면 저장하지 않는다', async () => {
    fx.newDay = { city: 'Seoul', stops: [place('합성전망대', 1), food(BBQ), place('합성거리', 3)] };
    const r = await modify('Day 1 강남');
    expect(fx.dietaryRequired).toContain('Vegan');
    expect(r.statusCode).toBe(422);
    expect(r.json.code).toBe('DIETARY_UNSATISFIED');
    expect(fx.saved).toBeNull();
  });

  it('겹친 식당 바꾸기: 다른 날과 같은 식당이 들어오면 비건 식당으로만 바뀐다', async () => {
    fx.newDay = { city: 'Seoul', stops: [place('합성전망대', 1), food(vegan(2)), place('합성거리', 3)] };
    expect((await modify('Day 1 강남')).statusCode).toBe(200);
    const [first, second] = foods().map((d: string[]) => d[0]);
    expect(first).not.toBe(second);
    expect([first, second].every((n) => /^합성비건/.test(n))).toBe(true);
  });
});

describe('식이 칸 읽기 규칙', () => {
  it.each([
    [{ dietary: ['Seafood', 'Street'], dietaryRestrictions: ['Vegan'] }, ['Vegan', 'Street']],
    [{ dietary: ['Halal', 'Meat'] }, ['Halal', 'Meat']],
    [{ dietPrefs: ['Meat'], allergies: ['Vegetarian', 'Nuts'] }, ['Vegetarian']],
    [{ dietPrefs: ['Seafood'], allergies: ['vegan', 'nuts'] }, ['Vegan']],
    [{ dietaryRestrictions: [], allergies: ['Vegan'] }, []],
    [{ planner_intent_v1: { foodStyles: ['Street'], dietaryRestrictions: ['Vegan'] } }, ['Vegan', 'Street']],
    [null, []],
  ])('저장된 일정 %j → %j', (input, expected) => { expect(savedPlanDiets(input)).toEqual(expected); });

  it('취향 칸의 식이는 정식 칸으로 옮긴다', () => {
    expect(splitDiets(['vegan', 'Seafood', 'Street'], ['Halal'])).toEqual({ foodStyles: ['Street'], dietaryRestrictions: ['Halal', 'Vegan'] });
  });

  it('서버가 받은 요청: 유료 일정과 저장 값의 정식 칸에도 들어간다', () => {
    const shaped = shapeRequest({ regions: ['seoul'], durationDays: 2, startDate: '2099-01-05', pax: 2, dietPrefs: ['Vegan', 'Seafood'] }, null, false, null);
    expect(shaped.dietaryRestrictions).toEqual(['Vegan']);
    expect(shaped.plannerIntent.dietaryRestrictions).toEqual(['Vegan']);
    expect(shaped.dietPrefs).not.toContain('Seafood');
    // 옛 이름의 칸에 소문자로 온 비건 — 미리보기만 지키고 유료 일정에서는 빠졌다.
    const old = shapeRequest({ regions: ['seoul'], durationDays: 2, startDate: '2099-01-05', pax: 2, dietPrefs: ['Seafood'], allergies: ['vegan', 'nuts'] }, null, false, null);
    expect(old.dietaryRestrictions).toEqual(['Vegan']);
    expect(old.dietPrefs).not.toContain('Seafood');
  });

  it('무료 미리보기: 옛 링크의 비건도 식당 확인에 쓰인다', () => {
    const { intent } = normalizeQuickPreviewIntent({ regions: ['seoul'], dietPrefs: ['Vegan', 'Street'], bucketDishes: ['kfc', 'bibimbap'] });
    expect(intent).toMatchObject({ dietaryRestrictions: ['Vegan'], dietPrefs: ['Street'], bucketDishes: ['bibimbap'] });
  });
});
