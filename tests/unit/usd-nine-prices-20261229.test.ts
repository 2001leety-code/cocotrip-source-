/**
 * 9로 끝나는 달러 값 (운영자 2026-12-29 "모두 이 값으로 올려", 근교 차와 하루 최저 값은 "같이 299달러로 올려").
 * 숫자는 일부러 손으로 적었다. 가격표에서 읽으면 같이 틀려도 통과한다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { made, coupon } = vi.hoisted(() => ({ made: [] as string[], coupon: { on: false } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async () => {}, get: async () => ({ exists: false, data: () => ({}) }), collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic-token', baseUrl: 'https://api.sandbox.paypal.com' }),
  resolveIsSandbox: () => true,
}));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'synthetic-uid', email: 'guest@example.com' }) }) }));
vi.mock('../../api/_shared/coupon-charge.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  verifyCouponForCharge: async () => (coupon.on ? { valid: true, kind: 'percent', discountPct: 5 } : { valid: false }),
}));

import createPaypalOrder from '../../api/createPaypalOrder.js';
import { computeCartTotalKrw, resolveKrwAmount } from '../../api/_shared/resolve-line-item.js';
import { loadDraftEntries } from '../../api/_shared/support-manual-draft.js';
import { getTourPriceKRW, getTourProductType, TOURS } from '../../src/data/tours';
import { charterCheckoutExpectedUsd, charterUsdFromKrw } from '../../src/lib/charterUsd';
import { computeComboPriceKRW } from '../../src/data/charterPricing';

const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
/** 투어: [원, 달러, 5% 쿠폰 뒤 달러] */
const DECIDED: Record<string, [number, number, number]> = {
  'tour-ganghwa': [403_000, 299, 284], 'tour-dmz': [403_000, 299, 284], 'tour-majang-lake': [403_000, 299, 284],
  'tour-nami-chuncheon': [404_000, 299, 284], 'tour-suwon-folk-village': [404_000, 299, 284],
  'tour-winter-snow': [417_000, 309, 293], 'tour-busan-day': [457_000, 339, 322], 'tour-danyang': [484_000, 359, 341],
  'tour-gyeongju-busan': [485_000, 359, 341], 'tour-seoraksan-sokcho': [565_000, 419, 398], 'tour-gyeongju': [741_000, 549, 521],
  'tour-seoul-city': [350_000, 259, 246], // 그대로
};
const order = async (body: Record<string, unknown>) => {
  let status = 0; let text = '';
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { body?: string }) => {
    made.push(JSON.parse(init?.body || '{}').purchase_units[0].amount.value);
    return { ok: true, status: 201, json: async () => ({ id: 'ORDER-1', status: 'CREATED' }) };
  }));
  await createPaypalOrder({ method: 'POST', headers: body.couponDocId ? { authorization: 'Bearer synthetic' } : {}, body: { passengers: 2, dateStart: '2027-01-14', dateEnd: '2027-01-14', pickupTime: '09:00', durationDays: 1, tourCards: 2, language: 'en', ...body } } as never,
    { setHeader() {}, writeHead(s: number) { status = s; }, end(t = '') { text = String(t); } } as never);
  return { status, json: JSON.parse(text || '{}') };
};
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });
beforeEach(() => { made.length = 0; coupon.on = false; vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T03:00:00Z') }); });

describe('투어 페이지: 보이는 달러 = PayPal 달러', () => {
  it.each(Object.entries(DECIDED))('%s', async (id, [krw, usd, withCoupon]) => {
    const tour = TOURS.find((item) => item.id === id)!;
    const productType = getTourProductType(id)!;
    expect([getTourPriceKRW(id, tour.priceFrom, tour.priceUnit), tour.priceFrom, charterUsdFromKrw(krw)]).toEqual([krw, usd, usd]);
    expect(String(usd)).toMatch(/9$/);
    expect(krw % 1000).toBe(0);
    expect((await order({ productType, expectedUSD: usd, tourPage: id })).status).toBe(200);
    expect(made).toEqual([`${usd}.00`]);
    const cart = computeCartTotalKrw(spec, [{ priceKRW: 1, booking: { productType, passengers: 2, durationDays: 1, tourCards: 2 } }]);
    expect(cart).toMatchObject({ ok: true, totalKRW: krw });
    // 5% 쿠폰: 화면이 보이고 보내는 값으로 서버도 그대로 청구한다
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'true');
    coupon.on = true;
    expect(charterCheckoutExpectedUsd(usd, Math.round(krw * 0.95), true)).toBe(withCoupon);
    const paid = await order({ productType, expectedUSD: withCoupon, tourPage: id, couponDocId: 'WELCOME-1', couponUserId: 'synthetic-uid' });
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(made.at(-1)).toBe(`${withCoupon}.00`);
  });

  it('서울 출발 경주 구가로는 주문을 만들지 않고 새로고침을 안내한다', async () => {
    const tour = { productType: 'charter_gyeongju_seoul', tourPage: 'tour-gyeongju' };
    const oldPrice = await order({ ...tour, expectedUSD: 469 });
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'true');
    coupon.on = true;
    const oldCouponPrice = await order({ ...tour, expectedUSD: 445, couponDocId: 'WELCOME-1', couponUserId: 'synthetic-uid' });
    for (const out of [oldPrice, oldCouponPrice]) {
      expect(out).toMatchObject({ status: 409, json: { code: 'AMOUNT_MISMATCH' } });
      expect(out.json.error).toContain('refresh');
    }
    expect(made).toEqual([]);
  });

  it('값이 오르기 전에 연 투어 화면(254달러)은 어느 값으로도 결제되지 않고 새로고침을 안내한다', async () => {
    for (const id of ['tour-ganghwa', 'tour-dmz', 'tour-majang-lake']) {
      const out = await order({ productType: getTourProductType(id), expectedUSD: 254, tourPage: id });
      expect(out).toMatchObject({ status: 409, json: { code: 'AMOUNT_MISMATCH' } });
      expect(out.json.error).toContain('refresh');
    }
    expect(made).toEqual([]);
  });
});

describe('공항+투어 묶음', () => {
  it('묶음은 (공항 + 투어)에서 정한 만큼 깎은 값을 따라간다', () => {
    const usd = Object.fromEntries(['nami', 'dmz', 'busan', 'seoul', 'gangwon'].map((name) => [name, charterUsdFromKrw(computeComboPriceKRW(`combo_airport_${name}`))]));
    expect(usd).toEqual({ nami: 356, dmz: 356, busan: 414, seoul: 321, gangwon: 379 });
    for (const name of ['nami', 'dmz', 'busan']) expect(resolveKrwAmount(spec, `combo_airport_${name}`, 2, 1, undefined)).toBe(computeComboPriceKRW(`combo_airport_${name}`));
  });
  it('본 금액을 보내지 않던 옛 화면의 묶음은 새 값으로 몰래 청구하지 않는다. 새 화면은 본 금액을 보낸다', async () => {
    const stopped = await order({ productType: 'combo_airport_dmz' });
    expect(stopped).toMatchObject({ status: 409, json: { code: 'PRICE_CHANGED' } });
    expect(stopped.json.error).toContain('refresh');
    expect((await order({ productType: 'combo-airport-dmz' })).status).toBe(409);
    expect(made).toEqual([]);
    expect((await order({ productType: 'combo_airport_dmz', expectedUSD: 356 })).status).toBe(200);
    expect(made).toEqual(['356.00']);
    expect(readFileSync('src/pages/PlanDetailPage/components/ads/TourPackageInlineAd.tsx', 'utf8')).toContain('expectedUSD: charterUsdFromKrw(c.priceKRW)');
  });
});

it('AI 답(네 언어)이 말하는 값도 같다', () => {
  const entries = loadDraftEntries(spec, '2026-12-30') as Array<Record<string, string>>;
  const ids: Record<string, string> = {
    'tour-ganghwa': 'SEOUL-SUBURB', 'tour-dmz': 'DMZ', 'tour-majang-lake': 'MAJANG-LAKE', 'tour-nami-chuncheon': 'NAMI-CHUNCHEON', 'tour-suwon-folk-village': 'SUWON-FOLK-VILLAGE',
    'tour-winter-snow': 'WINTER-SNOW', 'tour-busan-day': 'BUSAN-DAY', 'tour-danyang': 'DANYANG-DAY', 'tour-gyeongju-busan': 'GYEONGJU-FROM-BUSAN', 'tour-seoraksan-sokcho': 'SEORAKSAN-SOKCHO',
    'tour-gyeongju': 'GYEONGJU-DAY', 'tour-seoul-city': 'SEOUL-CITY',
  };
  for (const [id, [krw, usd]] of Object.entries(DECIDED)) {
    const answer = entries.find((entry) => entry.id === `PRICE-${ids[id]}`)!;
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      expect(answer[lang], `${id} ${lang}`).toContain(`₩${krw.toLocaleString('en-US')}`);
      expect(answer[lang], `${id} ${lang}`).toContain(`US$${usd}`);
    }
  }
});

it('봄 글의 표에 적힌 값 = 투어 페이지 값', () => {
  let rows = 0;
  for (const slug of ['best-cherry-blossom-spots-in-korea-2026', 'korea-in-may-and-june']) {
    const { html } = JSON.parse(readFileSync(`src/content/guides/${slug}.json`, 'utf8'));
    for (const [, tourSlug, usd] of html.matchAll(/<tr><td><a href="\/tours\/([^"]+)">(?:(?!<\/tr>).)*US\$(\d+)<\/td><\/tr>/g)) {
      expect(Number(usd), `${slug} ${tourSlug}`).toBe(TOURS.find((tour) => tour.slug === tourSlug)!.priceFrom);
      rows += 1;
    }
  }
  expect(rows).toBeGreaterThanOrEqual(11);
});
