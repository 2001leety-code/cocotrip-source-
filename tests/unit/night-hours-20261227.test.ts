/**
 * 밤 할증은 저녁 9시부터 (운영자 2026-12-27: 18:00 → 21:00, 끝 05:59 와 20% 는 그대로).
 * 시각은 가격표(extra_charges.night_surcharge_from / _last)에만 있고 화면, 서버, 안내 글이 모두 그 칸을 읽는다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const state = vi.hoisted(() => ({ db: null as unknown, charged: [] as string[] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => state.db }));
vi.mock('firebase-admin/firestore', async () => ({ FieldValue: (await import('../helpers/fake-firestore.js')).FieldValue }));
vi.mock('../../api/_shared/paypal.js', () => ({ getPaypalAccessToken: async () => ({ accessToken: 'synthetic', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: async () => {} }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async () => {} }));

import { createFakeFirestore } from '../helpers/fake-firestore.js';
import createPaypalOrder from '../../api/createPaypalOrder.js';
import createCartOrder from '../../api/createCartOrder.js';
import { deriveNightFromPickup, pricedWithOldNightHours } from '../../api/_shared/charter-extras.js';
import { resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { ESTIMATE_POLICY_VERSION } from '../../api/_shared/estimate-consent.js';
import { ESTIMATE_SET, TOUR_CARD_SET } from '../../api/_shared/day-tour-cards.js';
import { loadSupportManual } from '../../api/_shared/support-manual.js';
import { deriveNightFromPickup as onScreen } from '../../src/lib/charterExtras';
import { EXTRA_CHARGES } from '../../src/data/charterPricing';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

const read = (path: string) => readFileSync(path, 'utf8');
const SPEC = JSON.parse(read('api/_pricing_spec.json'));
const DAY = 131_000, NIGHT = 157_200; // 인천공항 → 서울 도심, 스타리아 9인승
const EDGES = [['17:59', false], ['18:00', false], ['20:59', false], ['21:00', true], ['23:59', true], ['00:00', true], ['05:59', true], ['06:00', false]] as const;
const trip = (pickupTime: string) => ({
  ...INITIAL_WIZARD_STATE, origin: 'ICN', service: 'airport_transfer', destinationKey: 'seoul-central', vehicle: 'staria_9',
  paxCount: 2, adultCount: 2, childCount: 0, startDate: '2099-06-15', pickupTime, options: {},
}) as WizardState;

async function call(handler: (req: unknown, res: unknown) => unknown, body: Record<string, unknown>) {
  const out = { status: 0, json: null as unknown as { code?: string; lineUSD?: string[]; data?: { usdAmount: string } } };
  await handler({ method: 'POST', headers: {}, body }, { writeHead(code: number) { out.status = code; }, end(text?: string) { out.json = text ? JSON.parse(text) : null; } });
  return out;
}
const order = (body: Record<string, unknown>) => call(createPaypalOrder, {
  productType: 'airport_seoul_central', passengers: 2, dateStart: '2099-06-15', dateEnd: '2099-06-15', vehicle: 'staria_9', language: 'en', tourCards: TOUR_CARD_SET, ...body,
});

beforeEach(() => {
  state.db = createFakeFirestore();
  state.charged = [];
  vi.stubEnv('FEATURE_CART', 'true');
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { body: string }) => {
    state.charged.push(JSON.parse(init.body).purchase_units[0].amount.value);
    return new Response(JSON.stringify({ id: `SYNTHETIC${state.charged.length}`, status: 'CREATED' }), { status: 201 });
  }));
});

describe('21:00 ~ 05:59', () => {
  it('두 가격표가 같은 시각을 적는다', () => {
    expect(read('src/data/pricing_spec.json')).toBe(read('api/_pricing_spec.json'));
    expect([SPEC.extra_charges.night_surcharge_from, SPEC.extra_charges.night_surcharge_last, SPEC.extra_charges.night_surcharge_percent]).toEqual(['21:00', '05:59', 20]);
  });
  it.each(EDGES)('%s → 할증 %s: 화면 견적 = 결제 표시 = 서버 = PayPal', async (time, night) => {
    const krw = night ? NIGHT : DAY;
    expect([deriveNightFromPickup(time, SPEC), onScreen(time)]).toEqual([night, night]);
    expect(calculateQuote(trip(time))?.subtotalKRW).toBe(krw);
    expect(resolveProductType(trip(time)).priceKRW).toBe(krw);
    expect(resolveLineItemKrw(SPEC, { productType: 'airport_seoul_central', passengers: 2, vehicle: 'staria_9', pickupTime: time })).toBe(krw);
    const usd = Math.round(krw / 1350);
    expect((await order({ pickupTime: time, nightFrom: EXTRA_CHARGES.nightFrom, expectedUSD: usd })).status).toBe(200);
    expect(state.charged).toEqual([`${usd}.00`]);
  });
});

describe('바꾸기 전에 열어 둔 화면', () => {
  it('본 금액을 보내지 않는 화면도, 밤으로 세던 시각이면 주문을 만들지 않는다', async () => {
    for (const pickupTime of ['18:00', '19:30', '20:59']) {
      expect(await order({ pickupTime }), pickupTime).toMatchObject({ status: 409, json: { code: 'AMOUNT_MISMATCH' } });
    }
    expect(state.charged).toEqual([]);
  });
  it('값이 같은 시각은 그대로 산다', async () => {
    for (const pickupTime of ['17:59', '21:00', '05:59', '06:00', '09:00']) expect((await order({ pickupTime })).status, pickupTime).toBe(200);
  });
  it('추정가 차터: 옛 할증이 든 금액으로 팔지 않고, 새 화면은 산다', async () => {
    const estimate = { productType: 'charter_custom_estimate', pickupTime: '19:00', customAmountKRW: 240_000, estimateSet: ESTIMATE_SET, estimateConsent: { agreed: true, policyVersion: ESTIMATE_POLICY_VERSION } };
    expect(await order({ ...estimate, expectedUSD: 178 })).toMatchObject({ status: 409, json: { code: 'AMOUNT_MISMATCH' } });
    expect((await order({ ...estimate, customAmountKRW: 200_000, expectedUSD: 148, nightFrom: '21:00' })).status).toBe(200);
    expect(state.charged).toEqual(['148.00']);
  });
  it('할증이 없는 상품과 시각을 모르는 주문은 보지 않는다', () => {
    for (const productType of ['tour_seoul_night', 'concert_van_return', 'ai_planner_full']) expect(pricedWithOldNightHours({ productType, pickupTime: '19:00' }, SPEC), productType).toBe(false);
    expect(pricedWithOldNightHours({ productType: 'airport_seoul_central', pickupTime: '' }, SPEC)).toBe(false);
  });
  it('담아 둔 장바구니: 새 값을 먼저 보여 주고, 확인한 뒤 새 값으로 판다', async () => {
    const built = buildCharterCartItem(trip('19:00'), resolveProductType(trip('19:00')))!;
    const saved = { ...built, priceKRW: NIGHT, priceUSD: 116 };
    expect(await call(createCartOrder, { items: [saved], language: 'en' })).toMatchObject({ status: 409, json: { code: 'PRICE_CHANGED', lineUSD: ['97.00'] } });
    expect(await call(createCartOrder, { items: [saved], shownLineUSD: [116] })).toMatchObject({ status: 409, json: { code: 'PRICE_CHANGED', lineUSD: ['97.00'] } });
    expect(state.charged).toEqual([]);
    expect((await call(createCartOrder, { items: [saved], shownLineUSD: [97] })).json.data?.usdAmount).toBe('97.00');
  });
  it('같은 여정을 다시 담아도 바꾸기 전에 담은 줄과 같은 id 다', () => {
    const id = (time: string) => buildCharterCartItem(trip(time), resolveProductType(trip(time)))!.id;
    expect([id('17:59'), id('18:00'), id('20:59'), id('21:00'), id('05:59'), id('06:00')].map((x) => x.slice(-7))).toEqual(['n0-1759', 'n1-1800', 'n1-2059', 'n1-2100', 'n1-0559', 'n0-0600']);
  });
  it('결제 단추는 자기가 세는 시각을 보낸다', () => {
    expect(read('src/components/PayPalBookingButton.tsx')).toMatch(/nightFrom: EXTRA_CHARGES\.nightFrom,/);
  });
});

describe('안내 글', () => {
  it('답 매뉴얼은 네 언어 모두 가격표의 시각을 말하고, 가격표를 바꾸면 함께 바뀐다', () => {
    const said = (spec: unknown) => loadSupportManual(spec).filter((item: { id: string }) => ['CHAR-3', 'CHAR-13', 'AIR-10', 'AIR-11'].includes(item.id));
    const later = structuredClone(SPEC);
    later.extra_charges.night_surcharge_from = '22:00';
    for (const [spec, from] of [[SPEC, '21:00'], [later, '22:00']] as const) {
      const items = said(spec);
      expect(items).toHaveLength(4);
      for (const item of items) for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
        expect(item[lang], `${item.id} ${lang}`).toMatch(new RegExp(`${from}.{1,5}05:59`));
      }
    }
  });
  it('차터 화면의 네 언어 글에 시각 자리가 있다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh']) expect(JSON.parse(read(`src/i18n/locales/${lang}.json`)).charterPage.nightSurcharge, lang).toMatch(/\{from\}–\{to\}.*\{n\}%/);
  });
  it('코드 어디에도 밤 할증 시각을 따로 적지 않는다', () => {
    const files = execFileSync('git', ['ls-files', 'src', 'api', 'index.html', 'public/*.txt', 'public/*.html'], { encoding: 'utf8' }).split('\n')
      .filter((file) => /\.(?:[jt]sx?|mjs|json|html|txt)$/.test(file) && !/attractions|zone_courses|_index\.json$|_korea_spots|content\/guides/.test(file));
    expect(files.length).toBeGreaterThan(500);
    const found = files.filter((file) => /(?:18|21):00.{1,8}0[56]:(?:59|00)|h(?:our)? ?>= ?(?:18|21) ?\|\|/.test(read(file)));
    expect(found).toEqual([]);
  });
});
