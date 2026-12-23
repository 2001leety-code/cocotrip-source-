/**
 * 맛집·카페 지도 이용권 — 누가 무엇을 보는가 (2026-12-23).
 * 유료 집의 이름이 이용권 없는 사람에게 새지 않는 것과, 산 손님이 잠기지 않는 것을 잠근다.
 * 유료 집은 공개 저장소에 적을 수 없으므로 여기서는 지어낸 집만 쓴다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const env = vi.hoisted(() => ({ db: null as unknown, preview: false, flag: true, uid: null as string | null }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => env.db, isIsolatedPreview: () => env.preview }));
vi.mock('../../api/_shared/runtime-flags.js', () => ({ getFailClosedRuntimeFlag: async (_db: unknown, key: string) => key === 'food_map_enabled' && env.flag }));
vi.mock('../../api/_shared/ai-entitlement.js', () => ({ verifyUidFromAuthHeader: async (h?: string) => (h ? env.uid : null) }));

import handler from '../../api/food-map.js';
import { FOOD_MAP_SAMPLES } from '../../api/_shared/food-map-samples.js';
import {
  FOOD_MAP_MIN_PLACES_ON_SALE, checkedAtMs, foodMapPassUntil, foodPlaceProblems, visiblePlaces,
} from '../../api/_shared/food-map.js';

const DAY = 86_400_000;
// 맛보기를 다시 확인해 날짜를 고쳐도 시험이 깨지지 않게, 가장 새 확인일의 이틀 뒤 낮 12시(한국)를 오늘로 쓴다.
const NOW = Math.max(...FOOD_MAP_SAMPLES.map((p) => checkedAtMs(p.checkedAt))) + 2.5 * DAY;
const day = (ago: number) => new Date(NOW - ago * DAY + 9 * 3_600_000).toISOString().slice(0, 10);
const UID = 'guest-1';

function secret(n: number, extra: Record<string, unknown> = {}) {
  const same = (s: string) => ({ ko: s, en: s, ja: s, zh: s });
  return {
    kind: n % 2 ? 'restaurant' : 'bakery', live: true, checkedAt: day(2),
    name: same(`SECRET-NAME-${n}`), area: same(`SECRET-AREA-${n}`), why: same('why'), when: same('when'),
    station: { name: same('station'), exit: '1', walkMin: 3 }, order: [{ name: same('dish'), krw: 9000 }],
    sayKo: '하나 주세요', hours: [{ from: 1, to: 7, open: '09:00', close: '21:00' }], mapQuery: `SECRET-QUERY-${n}`,
    internalNote: 'SECRET-NOTE', ...extra,
  };
}
const paid = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`food_map_places/secret-${i}`, secret(i)]));
const purchase = (activatedAt: number, status = 'active') => ({ [`users/${UID}/aiPlannerPurchases/ORDER-1`]: { status, activatedAt } });

async function call({ auth = false, method = 'GET' } = {}) {
  let status = 0; let body = '';
  await handler(
    { method, headers: auth ? { authorization: 'Bearer token' } : {} } as never,
    { writeHead: (s: number) => { status = s; }, end: (b: string) => { body = b; } } as never,
  );
  return { status, raw: body, json: JSON.parse(body) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW);
  env.preview = false; env.flag = true; env.uid = UID; env.db = createFakeFirestore(paid(4));
  return () => vi.useRealTimers();
});

describe('무료로 보이는 것', () => {
  it('공개 저장소의 맛보기는 6곳이고 칸이 다 맞다', () => {
    expect(FOOD_MAP_SAMPLES).toHaveLength(6);
    expect(FOOD_MAP_SAMPLES.filter((p) => p.kind === 'restaurant')).toHaveLength(3);
    for (const p of FOOD_MAP_SAMPLES) expect(foodPlaceProblems(p), p.id).toEqual([]);
  });

  it('이용권이 없으면 유료 집은 수만 나간다', async () => {
    const { status, raw, json } = await call();
    expect(status).toBe(200);
    expect(json.places.map((p: { id: string }) => p.id).sort()).toEqual(FOOD_MAP_SAMPLES.map((p) => p.id).sort());
    expect(json.locked).toEqual({ restaurant: 2, bakery: 2 });
    expect(json.passUntil).toBeNull();
    expect(raw).not.toContain('SECRET');
    expect(raw).not.toContain('secret-');
  });

  it('구매하지 않은 회원도 같다', async () => {
    const { raw, json } = await call({ auth: true });
    expect(json.passUntil).toBeNull();
    expect(raw).not.toContain('SECRET');
  });
});

describe('AI 플래너를 산 손님', () => {
  it('60일 동안 전체를 보고, 안쪽 메모는 받지 않는다', async () => {
    env.db = createFakeFirestore({ ...paid(4), ...purchase(NOW - 10 * DAY) });
    const { raw, json } = await call({ auth: true });
    expect(json.places).toHaveLength(10);
    expect(json.locked).toEqual({ restaurant: 0, bakery: 0 });
    expect(json.passUntil).toBe(new Date(NOW + 50 * DAY).toISOString());
    expect(raw).not.toContain('SECRET-NOTE');
  });

  it.each([
    ['60일이 지남', purchase(NOW - 60 * DAY)],
    ['환불됨', purchase(NOW - DAY, 'refunded')],
    ['산 날이 없음', { [`users/${UID}/aiPlannerPurchases/ORDER-1`]: { status: 'active' } }],
    ['다른 사람이 산 것', { 'users/other/aiPlannerPurchases/ORDER-1': { status: 'active', activatedAt: NOW } }],
    ['무료 쿠폰으로 받은 해금 표시만 있음', { [`users/${UID}`]: { aiFeaturesUnlocked: true } }],
  ])('%s: 열리지 않는다', async (_why, docs) => {
    env.db = createFakeFirestore({ ...paid(4), ...docs });
    const { raw, json } = await call({ auth: true });
    expect(json.passUntil).toBeNull();
    expect(raw).not.toContain('SECRET');
  });

  it('읽는 사이에 60일이 끝나면 유료 목록을 보내지 않는다', async () => {
    const db = createFakeFirestore({ ...paid(4), ...purchase(NOW - 60 * DAY + 1000) });
    const collection = db.collection.bind(db);
    env.db = { collection: (name: string) => (name === 'food_map_places'
      ? { get: async () => { const snap = await collection(name).get(); vi.setSystemTime(NOW + 3000); return snap; } }
      : collection(name)) };
    const { raw, json } = await call({ auth: true });
    expect(json.passUntil).toBeNull();
    expect(raw).not.toContain('SECRET');
  });

  it('두 번 샀으면 늦게 끝나는 쪽을 쓴다', async () => {
    const db = createFakeFirestore({
      ...purchase(NOW - 50 * DAY),
      [`users/${UID}/aiPlannerPurchases/ORDER-2`]: { status: 'active', activatedAt: { toMillis: () => NOW - DAY } },
    });
    expect(await foodMapPassUntil(db, UID, NOW)).toBe(NOW + 59 * DAY);
  });

  it('로그인 확인이나 읽기에 실패하면 "이용권 없음" 이 아니라 오류로 답한다', async () => {
    env.uid = null;
    expect((await call({ auth: true })).status).toBe(401);
    env.uid = UID;
    env.db = { collection: () => { throw new Error('down'); } };
    expect((await call({ auth: true })).status).toBe(503);
  });
});

describe('스위치와 판매 시작', () => {
  it('꺼져 있으면 404 이고 집 수도 알리지 않는다. 미리보기에서는 열린다', async () => {
    env.flag = false;
    const off = await call();
    expect(off.status).toBe(404);
    expect(off.json).toEqual({ ok: false, code: 'NOT_OPEN' });
    env.preview = true;
    expect((await call()).status).toBe(200);
  });

  it('보여도 되는 집이 40곳이 되어야 판다고 말한다', async () => {
    env.db = createFakeFirestore(paid(FOOD_MAP_MIN_PLACES_ON_SALE - 7));
    expect((await call()).json.onSale).toBe(false);
    env.db = createFakeFirestore(paid(FOOD_MAP_MIN_PLACES_ON_SALE - 6));
    expect((await call()).json.onSale).toBe(true);
  });

  it('답이 맞는 시간을 함께 보낸다: 한국 밤 12시 또는 이용권이 끝나는 때 가운데 빠른 쪽', async () => {
    expect((await call()).json.goodForMs).toBe(DAY / 2);
    env.db = createFakeFirestore({ ...paid(4), ...purchase(NOW - 60 * DAY + 3_600_000) });
    expect((await call({ auth: true })).json.goodForMs).toBe(3_600_000);
  });

  it('밤 12시에 오래된 집이 숨어 40곳 아래가 되면, 그 시각까지만 판다고 말한다', async () => {
    const old = Object.fromEntries(Object.entries(paid(FOOD_MAP_MIN_PLACES_ON_SALE - 6)).map(([k, v]) => [k, { ...v, checkedAt: day(44) }]));
    env.db = createFakeFirestore(old);
    const before = (await call()).json;
    expect(before.onSale).toBe(true);
    vi.setSystemTime(NOW + before.goodForMs);
    expect((await call()).json.onSale).toBe(false);
  });

  it('GET 만 받는다', async () => {
    expect((await call({ method: 'POST' })).status).toBe(405);
  });
});

describe('보여도 되는 집', () => {
  const visible = (doc: Record<string, unknown>, keepStale = false) =>
    visiblePlaces({ samples: [], docs: [{ id: 'secret-1', ...secret(1), ...doc }], nowMs: NOW, keepStale }).length;

  it('확인한 지 45일이 넘거나, 내렸거나, 칸이 빠지거나, 날짜가 앞날이면 숨긴다', () => {
    expect(visible({})).toBe(1);
    expect(visible({ checkedAt: day(44) })).toBe(1);
    expect(visible({ checkedAt: day(45) })).toBe(0);
    expect(visible({ checkedAt: day(45) }, true)).toBe(1);
    expect(visible({ checkedAt: day(-1) })).toBe(0);
    expect(visible({ live: false })).toBe(0);
    expect(visible({ order: [] })).toBe(0);
    expect(visible({ name: { ko: '이름만', en: '', ja: 'x', zh: 'x' } })).toBe(0);
  });

  it('맛보기 집도 DB 에서 내릴 수 있다', () => {
    const [first] = FOOD_MAP_SAMPLES;
    const shown = visiblePlaces({ samples: FOOD_MAP_SAMPLES, docs: [{ ...first, live: false }], nowMs: NOW });
    expect(shown.map((p) => p.id)).not.toContain(first.id);
    expect(shown).toHaveLength(5);
  });

  it('유료 집의 id 가 맛보기와 겹쳐도 그 집은 새지 않는다', async () => {
    const [first] = FOOD_MAP_SAMPLES;
    env.db = createFakeFirestore({ [`food_map_places/${first.id}`]: secret(1) });
    const { raw, json } = await call();
    expect(raw).not.toContain('SECRET');
    expect(json.places).toHaveLength(6);
    expect(json.places.find((p: { id: string }) => p.id === first.id).name).toEqual(first.name);
  });

  it('없는 날짜는 받지 않는다', () => {
    expect(checkedAtMs('2026-02-30')).toBeNaN();
    expect(checkedAtMs('2026-10-30')).toBe(Date.parse('2026-10-29T15:00:00Z'));
  });
});
