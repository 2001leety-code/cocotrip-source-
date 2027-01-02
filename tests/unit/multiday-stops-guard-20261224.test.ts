/**
 * 들르는 곳 고침(#1673) 전에 열어 둔 화면과 그때 담은 장바구니는 여러 날 차터를 곧장 가는 값으로 보낸다.
 * 서버는 들르는 곳 수(stopCount)가 없으면 주문을 만들지 않고 새로 고침을 부탁한다. 다른 상품은 그대로다.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { snapshots } = vi.hoisted(() => ({ snapshots: [] as Array<Record<string, unknown>> }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ runTransaction: async (run: (tx: unknown) => unknown) => run({ get: (ref: { get: () => unknown }) => ref.get(), set: (ref: { set: (d: unknown) => unknown }, d: unknown) => ref.set(d) }), collection: () => ({ doc: () => ({
    set: async (data: Record<string, unknown>) => { snapshots.push(data); },
    get: async () => ({ exists: false, data: () => ({}) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic-token', baseUrl: 'https://api.sandbox.paypal.com' }),
  resolveIsSandbox: () => true,
}));

import createPaypalOrder from '../../api/createPaypalOrder.js';
import createCartOrder from '../../api/createCartOrder.js';
import { computeCartTotalKrw } from '../../api/_shared/resolve-line-item.js';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { charterRideDetailsChanged } from '@/lib/cart-storage';

const LANGS = [['ko', '결제되지 않았습니다', '새로 고친', '다시 담아'], ['en', 'not been charged', 'refresh', 'add it again'], ['ja', 'お支払いは行われていません', '再読み込み', 'もう一度追加'], ['zh', '尚未被扣款', '刷新', '重新添加']] as const;
const YEOSU = { lng: 127.7486, lat: 34.7528 };
const ROUTE = { origin: { lng: 126.983, lat: 37.563 }, dest: { lng: 129.21, lat: 35.84 }, waypoints: [YEOSU] };
const DATES = { passengers: 2, dateStart: '2030-03-04', dateEnd: '2030-03-05', durationDays: 2, pickupTime: '10:00' };
const TRIP = { ...DATES, productType: 'charter_multiday', originKey: 'SEL_METRO', destKey: 'GYEONGJU', vehicle: 'staria_9' };

let made: Array<{ purchase_units: Array<{ amount: { value: string } }> }>;
let asked: Array<Record<string, unknown>>;
async function call(handler: typeof createPaypalOrder, body: Record<string, unknown>) {
  let status = 0; let text = '';
  await handler({ method: 'POST', headers: {}, body } as never, { setHeader() {}, writeHead(s: number) { status = s; }, end(t = '') { text = String(t); } } as never);
  return { status, json: JSON.parse(text || '{}') };
}
const order = (body: Record<string, unknown>) => call(createPaypalOrder, { ...TRIP, language: 'en', ...body });
const cart = (booking: Record<string, unknown>, language = 'en') => call(createCartOrder, { items: [{ booking: { ...TRIP, ...booking } }], language });

beforeEach(() => {
  snapshots.length = 0; made = []; asked = [];
  for (const flag of ['FEATURE_CHARTER_WAYPOINTS', 'FEATURE_MULTIDAY_CHECKOUT', 'FEATURE_TRANSFER_CHECKOUT', 'FEATURE_DISCOUNT_V2', 'FEATURE_CART']) vi.stubEnv(flag, 'true');
  vi.stubEnv('TMAP_APP_KEY', 'synthetic-key');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body || '{}');
    if (String(url).includes('/v2/checkout/orders')) { made.push(body); return new Response(JSON.stringify({ id: `ORDER-${made.length}` }), { status: 201 }); }
    asked.push(body); // 길 찾기: 들르는 곳이 있으면 더 멀다
    return new Response(JSON.stringify({ features: [{ properties: { totalDistance: body.passList ? 700_000 : 330_000, totalTime: 30_000 } }] }));
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('바로 결제', () => {
  it('들르는 곳 수가 없는 옛 화면의 주문은 만들지 않고, 손님 말로 새로 고침을 부탁한다', async () => {
    for (const [language, free, refresh] of LANGS) {
      const out = await order({ language });
      expect(out).toMatchObject({ status: 409, json: { ok: false, code: 'PRICE_CHANGED' } });
      expect(out.json.error).toContain(free);
      expect(out.json.error).toContain(refresh);
    }
    expect([made, snapshots]).toEqual([[], []]);
  });

  it('지금 화면의 주문은 전처럼 만들어진다: 들르는 곳 0', async () => {
    expect(await order({ stopCount: 0 })).toMatchObject({ status: 200 });
    expect(snapshots.at(-1)).toMatchObject({ expectedKRW: 1_290_000 });
    expect(asked).toEqual([]);
  });

  it('들르는 곳이 있으면 그 좌표로 길을 재서 받고, 좌표가 없으면 받지 않는다', async () => {
    expect(await order({ stopCount: 1, routeCoords: ROUTE })).toMatchObject({ status: 200 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ passList: `${YEOSU.lng},${YEOSU.lat}` });
    expect(Number(snapshots.at(-1)!.expectedKRW)).toBeGreaterThan(1_290_000);
    for (const routeCoords of [undefined, { ...ROUTE, waypoints: [] }, { ...ROUTE, origin: null }]) expect(await order({ stopCount: 1, routeCoords })).toMatchObject({ status: 409 });
    for (const stopCount of ['0', null, -1, 0.5]) expect(await order({ stopCount })).toMatchObject({ status: 409 });
    expect(made).toHaveLength(1);
  });

  it('다른 상품은 이 수가 없어도 전과 같고, 들르는 곳 기능이 꺼져 있으면 여러 날 차터도 같다', async () => {
    for (const body of [{ productType: 'airport_seoul_central' }, { productType: 'charter_seoul_city', dateEnd: DATES.dateStart, durationDays: 1 }, { productType: 'charter_transfer', tripType: 'oneway', dateEnd: DATES.dateStart, durationDays: 1 }]) {
      expect(await order(body), JSON.stringify(body)).toMatchObject({ status: 200 });
    }
    vi.stubEnv('FEATURE_CHARTER_WAYPOINTS', 'false');
    expect(await order({})).toMatchObject({ status: 200 });
  });
});

describe('장바구니', () => {
  it('수가 없는 옛 줄은 결제하지 않고 다시 담아 달라고 한다', async () => {
    for (const [language, free, , readd] of LANGS) {
      const out = await cart({}, language);
      expect(out).toMatchObject({ status: 409, json: { ok: false, code: 'PRICE_CHANGED', itemIndex: 0 } });
      expect(out.json.error).toContain(free);
      expect(out.json.error).toContain(readd);
    }
    expect(await cart({ stopCount: 1 })).toMatchObject({ status: 409 });
    expect(made).toEqual([]);
  });

  it('지금 화면이 담은 줄과 다른 상품은 전처럼 결제한다', async () => {
    expect(await cart({ stopCount: 0 })).toMatchObject({ status: 200 });
    expect(await cart({ productType: 'charter_seoul_city', durationDays: 1, dateEnd: DATES.dateStart })).toMatchObject({ status: 200 });
    expect(made).toHaveLength(2);
  });
});

describe('화면이 담은 줄 그대로', () => {
  beforeEach(() => { for (const flag of ['MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true'); });
  /** 위저드 → 장바구니 줄 → 저장(JSON) → 서버. */
  const line = () => {
    const state = { service: 'multi_day', origin: 'SEL_METRO', destinationKey: 'GYEONGJU', vehicle: 'staria_9', paxCount: 2, startDate: DATES.dateStart, endDate: DATES.dateEnd, pickupTime: '10:00', options: {} } as never;
    return JSON.parse(JSON.stringify(buildCharterCartItem(state, resolveProductType(state))));
  };

  it('들르는 곳이 없는 0 은 저장과 서버의 다시 계산을 지나도 남아 결제된다', async () => {
    const item = line();
    expect(item.booking).toMatchObject({ productType: 'charter_multiday', stopCount: 0 });
    const spec = JSON.parse(readFileSync(join(process.cwd(), 'api/_pricing_spec.json'), 'utf8'));
    const total = computeCartTotalKrw(spec, [item], { multidayEnabled: true, discountV2: true }) as { ok: boolean; lines: Array<{ booking: { stopCount?: number } }> };
    expect(total.ok).toBe(true);
    expect(total.lines[0].booking.stopCount).toBe(0);
    expect(await call(createCartOrder, { items: [item], language: 'en' })).toMatchObject({ status: 200 });
  });

  it('수가 없던 옛 줄이 남아 있어도 같은 여정을 다시 담으면 새 줄로 바뀐다', () => {
    const now = line();
    const { stopCount: _gone, ...booking } = now.booking;
    expect(charterRideDetailsChanged({ ...now, booking }, now)).toBe(true);
    expect(charterRideDetailsChanged(now, now)).toBe(false);
  });
});

it('결제 단추는 받은 수를 주문에 싣는다', () => {
  const button = readFileSync(join(process.cwd(), 'src/components/PayPalBookingButton.tsx'), 'utf8');
  expect(button).toContain("...(typeof stopCount === 'number' ? { stopCount } : {}),");
});
