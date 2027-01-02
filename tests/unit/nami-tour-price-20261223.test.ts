/**
 * 남이섬·춘천 투어 값 (운영자 2026-12-23): 차량 1대 10시간 ₩404,000 = US$299(2026-12-29 까지 ₩405,000 = US$300), 10시간 뒤 1시간 ₩33,000 현장 결제,
 * 배표(1인 ₩19,000)는 불포함. 이 투어 하나만 바뀌고 다른 투어·차터·콤보 값은 그대로인지 잠근다.
 * 아래 숫자는 일부러 손으로 적었다(바꾸기 전 main 061b937 의 값). 가격표에서 읽으면 같이 틀려도 통과한다.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { snapshots, paypalOrders } = vi.hoisted(() => ({
  snapshots: [] as Array<Record<string, unknown>>,
  paypalOrders: [] as Array<{ purchase_units?: Array<{ amount?: { value?: string } }> }>,
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async (data: Record<string, unknown>) => { snapshots.push(data); },
    get: async () => ({ exists: false, data: () => ({}) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic-token', baseUrl: 'https://api.sandbox.paypal.com' }),
  resolveIsSandbox: () => true,
}));

import createPaypalOrder from '../../api/createPaypalOrder.js';
import { CHARTER_MAP, computeCartTotalKrw, resolveKrwAmount } from '../../api/_shared/resolve-line-item.js';
import { productDisplayLabel, resolveKrwAmount as pricingKrw } from '../../api/_shared/pricing.js';
import { isOldNamiCartLine } from '../../api/_shared/old-nami-page.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { getCutoffHours } from '../../api/_shared/booking-cutoff.js';
import { placeFeeKrw } from '../../api/_shared/place-facts.js';
import { isCharterExtrasProduct } from '../../api/_shared/charter-extras.js';
import { detectPlanTourKey, resolveInquiryQuoteByTourKey } from '../../api/_shared/inquiry-quote.js';
import { tableFare } from '../../api/_shared/quick-book-form.js';
import { loadDraftEntries } from '../../api/_shared/support-manual-draft.js';
import { MANUAL_HANDOFF } from '../../api/_shared/support-manual.js';
import { evaluateRefundPolicy } from '../../api/_refund-policy.js';
import { DAILY_TOUR_PRICES } from '../../src/data/charterPricing';
import { getTourPriceKRW, getTourProductType, TOURS } from '../../src/data/tours';
import { charterUsdFromKrw, isPlanDetailDailyCharterProduct } from '../../src/lib/charterUsd';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const spec = JSON.parse(read('api/_pricing_spec.json'));
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const CODE = 'charter_nami_chuncheon';
const MEMO = 'Tour: Nami Island & Chuncheon Tour | 2 pax | EN driver | Phone: x';
const nami = TOURS.find((tour) => tour.id === 'tour-nami-chuncheon')!;

async function order(body: Record<string, unknown>) {
  const out = { status: 0, body: '' };
  await createPaypalOrder({ method: 'POST', headers: {}, body: {
    passengers: 2, dateStart: '2030-01-05', dateEnd: '2030-01-05', pickupTime: '09:00', durationDays: 1, language: 'en', ...body,
  } }, { writeHead: (code: number) => { out.status = code; }, end: (text?: string) => { out.body = text || ''; } });
  return out;
}

beforeEach(() => {
  snapshots.length = 0;
  paypalOrders.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    paypalOrders.push(JSON.parse(String(init && init.body)));
    return new Response(JSON.stringify({ id: `ORDER-${paypalOrders.length}` }), { status: 201 });
  }));
});

describe('남이섬 투어: 보이는 값 = 청구하는 값 = ₩404,000 / US$299', () => {
  it('화면 값', () => {
    expect(getTourPriceKRW(nami.id, nami.priceFrom, nami.priceUnit)).toBe(404_000);
    expect(nami.priceFrom).toBe(299);
    expect(charterUsdFromKrw(404_000)).toBe(299);
    expect(nami.durationHours).toBe(10);
    expect(read('src/data/tours.ts')).toMatch(/priceFrom: 299, \/\/ fallback only: pricing_spec single_tour_prices/);
  });
  it('주문 서버(createPaypalOrder): 인원과 상관없이 차량 1대 값, PayPal 금액 299.00', async () => {
    expect(getTourProductType(nami.id)).toBe(CODE);
    for (const passengers of [1, 2, 4, 7]) {
      const res = await order({ productType: getTourProductType(nami.id), passengers, expectedUSD: 299 });
      expect(res.status, res.body).toBe(200);
      expect(snapshots.at(-1)).toMatchObject({ expectedKRW: 404_000 });
      expect(Number(snapshots.at(-1)!.expectedUSD)).toBe(299);
      expect(paypalOrders.at(-1)!.purchase_units![0].amount!.value).toBe('299.00');
    }
  });
  it('주문 서버는 브라우저가 보낸 금액을 믿지 않는다', async () => {
    const res = await order({ productType: CODE, expectedUSD: 254, priceKRW: 343_200, customAmountKRW: 343_200 });
    expect(res.status).toBe(409);
    expect(paypalOrders).toHaveLength(0);
  });
  it('장바구니 서버: 손님이 적은 값과 상관없이 ₩404,000', () => {
    const cart = computeCartTotalKrw(spec, [{ priceKRW: 1, priceUSD: 1, booking: {
      productType: CODE, passengers: 4, durationDays: 1, dateStart: '2030-01-05', vehicleType: 'staria', memo: MEMO } }]);
    expect(cart).toMatchObject({ ok: true, totalKRW: 404_000 });
    expect(pricingKrw(CODE, 2)).toBe(404_000);
  });
  it('가격표 두 벌이 같다', () => {
    expect(read('api/_pricing_spec.json')).toBe(read('src/data/pricing_spec.json'));
    expect(spec.single_tour_prices['nami-chuncheon']).toMatchObject({ priceKRW: 404_000, priceUSD: 299, hours: 10 });
  });
});

describe('다른 상품은 그대로', () => {
  it('다른 투어 12개', () => {
    const before: Record<string, [number, number, string | null]> = {
      'tour-seoul-city': [350_000, 259, 'charter_seoul_city'],
      'tour-seoul-night': [79_650, 59, 'tour_seoul_night'], // 2026-12-24 운영자가 정한 값
      'tour-danyang': [484_000, 359, 'charter_danyang'], // 2026-12-24 운영자가 정한 값
      'tour-ganghwa': [403_000, 299, 'charter_seoul_suburb'],
      'tour-dmz': [403_000, 299, 'charter_dmz'],
      'tour-gyeongju': [741_000, 549, 'charter_gyeongju_seoul'],
      'tour-busan-day': [457_000, 339, 'charter_busan'],
      // 2026-12-23 새 코스 (값은 운영자가 정함)
      'tour-seoraksan-sokcho': [565_000, 419, 'charter_seoraksan'],
      'tour-gyeongju-busan': [485_000, 359, 'charter_gyeongju_busan'],
      'tour-suwon-folk-village': [404_000, 299, 'charter_suwon'], // 2026-12-24 운영자가 정한 값
      'tour-winter-snow': [417_000, 309, 'charter_winter_snow'],
      'tour-majang-lake': [403_000, 299, 'charter_majang'], // 2026-12-28 운영자가 정한 값
    };
    expect(TOURS.map((tour) => tour.id).sort()).toEqual([...Object.keys(before), nami.id].sort());
    for (const [id, [krw, usd, product]] of Object.entries(before)) {
      const tour = TOURS.find((item) => item.id === id)!;
      expect([getTourPriceKRW(id, tour.priceFrom, tour.priceUnit), tour.priceFrom, getTourProductType(id)], id).toEqual([krw, usd, product]);
      expect(tour.excluded, id).toBeUndefined();
    }
  });
  it('차터 목적지(값·시간)와 서버 청구 — 2026-12-24 에 곳마다 나눈 뒤', () => {
    const before: Record<string, [string, number, number]> = {
      'seoul-city': ['charter_seoul_city', 350_000, 8], 'seoul-suburb': ['charter_seoul_suburb', 403_000, 8], dmz: ['charter_dmz', 403_000, 9],
      'danyang-day': ['charter_danyang', 484_000, 11], 'chuncheon-day': ['charter_chuncheon', 436_800, 10], 'sokcho-day': ['charter_sokcho', 560_000, 10],
      'gangneung-day': ['charter_gangneung', 630_000, 10], 'yongpyong-day': ['charter_yongpyong', 520_000, 10], 'high1-day': ['charter_high1', 610_000, 10],
      'vivaldi-day': ['charter_vivaldi', 416_000, 10], 'gyeongju-day': ['charter_gyeongju_seoul', 741_000, 16], 'jeonju-day': ['charter_jeonju', 600_000, 10],
      'gyeongju-jeonju': ['charter_gyeongju', 600_000, 10], 'busan-day': ['charter_busan', 457_000, 10],
    };
    expect(Object.keys(DAILY_TOUR_PRICES).sort()).toEqual(Object.keys(before).sort());
    for (const [key, [product, krw, hours]] of Object.entries(before)) {
      expect([DAILY_TOUR_PRICES[key].priceKRW, DAILY_TOUR_PRICES[key].hours], key).toEqual([krw, hours]);
      expect(resolveKrwAmount(spec, product, 2, 1), product).toBe(krw);
      expect(resolveInquiryQuoteByTourKey(key, spec), key).toMatchObject({ ok: true, amountKRW: krw, hours });
    }
    expect(Object.keys(CHARTER_MAP)).toHaveLength(20); // 투어 상세에서만 파는 코스 5개 포함(마장호수는 아직 안 팜)
  });
  it('공항 이동과 콤보', () => {
    const before: Record<string, number> = {
      airport_seoul_central: 131_000, airport_seoul_gangnam: 145_600, airport_suwon_yongin: 150_000, airport_gapyeong_nami: 208_000,
      airport_chuncheon: 220_000, airport_pyeongchang_yongpyong: 340_000, airport_sokcho: 380_000, airport_gangneung: 410_000, airport_busan: 660_000,
      airport_busan_metro: 77_000, airport_gimpo_seoul_central: 107_000, airport_gimpo_seoul_gangnam: 117_000, airport_jeju_metro: 72_800,
      combo_airport_seoul: 432_900, combo_airport_nami: 480_600, combo_airport_dmz: 480_600, combo_airport_gangwon: 511_020, combo_airport_busan: 558_600,
    };
    for (const [product, krw] of Object.entries(before)) expect(resolveKrwAmount(spec, product, 2, 1), product).toBe(krw);
  });
  it('문의 견적·빠른 예약·플랜 추천은 새 상품을 모르고, 남이섬이 적힌 글은 전처럼 서울 근교 차터 값이다', () => {
    expect(resolveInquiryQuoteByTourKey('nami-chuncheon', spec)).toEqual({ ok: false, code: 'INVALID_QUOTE_KEY' });
    expect(detectPlanTourKey({ days: [{ stops: [{ name_en: 'Nami Island' }] }] }, spec)).toBe('seoul-suburb');
    const quick = tableFare({ service: 'day_tour', from: '명동', to: '남이섬', date: '2030-01-05', time: '09:00', vehicle: 'staria_9', adultCount: 2, childCount: 0, options: [], notes: '' } as never, spec);
    expect(quick).toMatchObject({ krw: 403_000 });
  });
});

describe('글: 배표 불포함과 추가 시간', () => {
  it('배표가 들어 있다고 말하는 글이 없고, 불포함·현장 결제·1인 값을 말한다', () => {
    const all = JSON.stringify(nami);
    for (const old of ['tickets included', '배편 포함', '乗船券込み', '含南怡岛渡轮票']) expect(all).not.toContain(old);
    for (const lang of LANGS) {
      const words = { ko: ['불포함', '1인', '현장 결제'], en: ['not included', 'per person', 'paid on site'], ja: ['含まれません', '1人', '現地払い'], zh: ['不含', '每人', '现场支付'] }[lang];
      const highlight = nami.highlights.find((item) => item.icon === 'Boat')!.text[lang];
      for (const word of [...words, '₩19,000']) expect(highlight, lang).toContain(word);
      expect((nami.excluded || [])[0].text[lang], lang).toContain('₩19,000');
      expect(nami.stops![0].tip![lang], lang).toContain('₩19,000');
    }
    expect(spec.single_tour_prices['nami-chuncheon'].onsite_ferry_per_person).toBe(19_000);
    expect(nami.stops![0].entry_fee_krw).toBe(19_000);
  });
  it('추가 시간 글이 네 언어에 있고 가격표와 같다', () => {
    const overtime = (nami.excluded || []).find((item) => item.text.en.startsWith('Extra time'))!.text;
    expect(overtime.en).toBe('Extra time after 10 hours: ₩33,000 per hour per vehicle, paid on site');
    for (const lang of LANGS) expect(overtime[lang], lang).toMatch(/10[^₩]+₩33,000/);
    expect(new Set(LANGS.map((lang) => overtime[lang])).size).toBe(4);
    expect(spec.single_tour_prices['nami-chuncheon'].onsite_overtime_per_hour).toBe(33_000);
    for (const item of [...nami.highlights.slice(0, 1), ...(nami.excluded || [])]) for (const lang of LANGS) expect(item.text[lang]).not.toMatch(/[—–]|\p{Extended_Pictographic}/u);
  });
  it('응대 매뉴얼과 채팅도 같은 값을 말한다', () => {
    const entries = loadDraftEntries(spec) as Array<Record<string, string>>;
    const byId = (id: string) => entries.find((item) => item.id === id)!;
    for (const lang of LANGS) {
      expect(byId('PRICE-NAMI-CHUNCHEON')[lang]).toMatch(/₩404,000.*US\$299/);
      for (const amount of ['₩19,000', '₩33,000']) expect(byId('TOUR-11')[lang]).toContain(amount);
      expect(byId('TOUR-2')[lang]).toMatch(/투어 화면|tour page|ツアーのページ|行程页面/); // 금액은 TOUR-11 과 투어 화면에
    }
    expect(byId('PRICE-SEOUL-SUBURB').en).not.toContain('Nami');
    expect(byId('PRICE-SEOUL-SUBURB').en).toContain('₩403,000');
    // 배표 줄은 하나뿐: 배표 포함으로 이미 예약한 손님만 사람에게 넘긴다.
    expect(MANUAL_HANDOFF.filter((line) => line.includes('ferry'))).toHaveLength(1);
    // 홈페이지 채팅은 이 매뉴얼만 읽는다(#1644). 옛 값이나 '배표 포함'을 따로 적은 곳이 없다.
    expect(read('api/chat.js') + read('api/_shared/support-chat.js')).not.toMatch(/nami|남이섬/i);
  });
});

describe('이름과 규칙: 새 코드, 그리고 값이 바뀌기 전 예약', () => {
  it('새 코드와 옛 코드(서울 근교 + 남이섬 memo)가 같은 투어 이름으로 나간다', () => {
    const names = { ko: '남이섬·춘천 투어 (1일)', en: 'Nami Island & Chuncheon Tour', ja: 'ナミ島・春川 ツアー（1日）', zh: '南怡岛·春川一日游' };
    for (const lang of LANGS) {
      expect(customerServiceLabel({ product: CODE }, lang)).toBe(names[lang]);
      expect(customerServiceLabel({ product: CODE, memo: MEMO }, lang)).toBe(names[lang]);
      expect(customerServiceLabel({ product: 'charter_seoul_suburb', memo: MEMO }, lang)).toBe(names[lang]);
      const locale = JSON.parse(read(`src/i18n/locales/${lang}.json`));
      expect(locale.mypage.productLabels[CODE]).toBe(names[lang]);
    }
    // 다른 상품을 결제하고 memo 만 남이섬으로 바꾼 예약은 전처럼 결제한 상품 이름이다.
    expect(customerServiceLabel({ product: 'charter_dmz', memo: MEMO }, 'en')).toBe('DMZ Charter');
    expect(productDisplayLabel(CODE)).toBe('남이섬·춘천 투어');
    expect(productDisplayLabel('charter_seoul_suburb')).toBe('전세 투어 (서울 근교)');
  });
  it('마감·옵션·쿠폰 뒤 금액 규칙은 옛 코드와 같다', () => {
    expect(getCutoffHours(CODE)).toBe(getCutoffHours('charter_seoul_suburb'));
    expect(isCharterExtrasProduct(CODE)).toBe(true);
    expect(isPlanDetailDailyCharterProduct(CODE)).toBe(true);
    expect(evaluateRefundPolicy({ tourDate: '2030-01-05', tourTime: '09:00', now: new Date('2030-01-03T00:00:00Z') })).toMatchObject({ refundPercent: 100 });
  });
});

describe('값이 바뀌기 전에 열어 둔 화면과 장바구니 (Astra 2026-12-23)', () => {
  const order = async (body: Record<string, unknown>) => {
    let status = 0; let text = '';
    const res = { setHeader() {}, writeHead(s: number) { status = s; }, end(t = '') { text = String(t); } };
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: { body?: string }) => {
      paypalOrders.push(JSON.parse(init?.body || '{}'));
      return { ok: true, status: 201, json: async () => ({ id: 'ORDER-1', status: 'CREATED' }) };
    }));
    const before = paypalOrders.length;
    await createPaypalOrder({ method: 'POST', headers: {}, body: { passengers: 2, dateStart: '2030-01-08', dateEnd: '2030-01-08', expectedUSD: 254, ...body } } as never, res as never);
    return { status, json: JSON.parse(text || '{}'), made: paypalOrders.length - before };
  };
  const OLD_PAGE = { productType: 'charter_seoul_suburb', pickupTime: '09:00', durationDays: 1 };

  it('옛 투어 화면의 254달러 주문은 만들지 않고, 손님 말로 새로 고침을 부탁한다', async () => {
    for (const [language, word] of [['en', 'refresh'], ['ja', '再読み込み'], ['zh', '刷新'], ['ko', '새로 고친']]) {
      const out = await order({ ...OLD_PAGE, language });
      expect(out).toMatchObject({ status: 409, made: 0, json: { ok: false, code: 'PRICE_CHANGED' } });
      expect(out.json.error).toContain(word);
    }
    expect((await order({ ...OLD_PAGE, tourPage: 'tour-nami-chuncheon' })).status).toBe(409);
  });
  it('새 강화 화면, 차터, 플래너 카드는 299달러 주문이 만들어지고, 값이 바뀌기 전 화면(254달러, 또는 카드 번호 없음)은 거절한다', async () => {
    const card = { productType: 'charter_seoul_suburb' }; // 플래너 카드: 시각도 차량도 안 보낸다
    for (const body of [{ ...OLD_PAGE, tourPage: 'tour-ganghwa' }, { ...OLD_PAGE, vehicle: 'staria_9' }, card]) {
      expect(await order({ ...body, tourCards: 2 }), JSON.stringify(body)).toMatchObject({ status: 409, made: 0, json: { code: 'AMOUNT_MISMATCH' } });
      expect(await order({ ...body, tourCards: 2, expectedUSD: 299 }), JSON.stringify(body)).toMatchObject({ status: 200, made: 1 });
      expect(await order(body), JSON.stringify(body)).toMatchObject({ status: 409, made: 0, json: { code: 'PRICE_CHANGED' } });
    }
  });
  it('장바구니는 옛 남이섬 줄만 가려낸다. 투어 창은 어느 투어인지 함께 보낸다', () => {
    expect(isOldNamiCartLine({ productType: 'charter_seoul_suburb', memo: MEMO })).toBe(true);
    expect(isOldNamiCartLine({ productType: 'charter_seoul_suburb', memo: 'Tour: Danyang Nature Day Tour | 2 pax' })).toBe(false);
    expect(isOldNamiCartLine({ productType: CODE, memo: MEMO })).toBe(false);
    const cart = read('api/createCartOrder.js');
    expect(cart.indexOf('isOldNamiCartLine(l.booking)')).toBeGreaterThan(cart.indexOf('computeCartTotalKrw(SPEC'));
    expect(cart.indexOf('isOldNamiCartLine(l.booking)')).toBeLessThan(cart.indexOf('await acquireSlotLock('));
    expect(read('src/components/tours/TourBookingDialog.tsx')).toContain('tourPage={tour.id}');
    expect(read('src/components/PayPalBookingButton.tsx')).toContain('...(tourPage ? { tourPage } : {})');
    // 차터 화면이 차량을 빼먹으면 옛 투어 화면으로 잘못 거절된다.
    expect(read('src/pages/CharterNewPage.tsx')).toContain(`vehicle={state.vehicle ${'?'.repeat(2)} 'staria'}`);
    expect(read('src/pages/CharterPage.tsx')).toContain('vehicle={vehicle}');
  });
  it('현장 요금은 가격표와 일정표가 같고, 네 언어 모두 "현장 추가 비용 0"이라고 하지 않는다', () => {
    const stops = TOURS.find((t) => t.id === 'tour-nami-chuncheon')!.stops!;
    const fee = (name: string) => stops.find((s) => s.name.ko === name)!.entry_fee_krw;
    expect([fee('남이섬'), fee('쁘띠프랑스')]).toEqual([19_000, 12_000]);
    expect([placeFeeKrw('남이섬'), placeFeeKrw('쁘띠프랑스')]).toEqual([19_000, 12_000]);
    for (const tour of TOURS) expect(JSON.stringify(tour), tour.id).not.toMatch(/추가 비용 (제로|0)|no extra cost|zero extra/i);
  });
  it('"배표 포함"일 때 이미 예약한 손님에게는 그대로 포함이라고, 묻지 않아도 네 언어로 알린다', () => {
    const still = [/그대로 포함/, /still included/, /そのまま含まれます/, /仍然包含/];
    for (const id of ['TOUR-2', 'TOUR-11']) {
      const text = JSON.stringify((loadDraftEntries(spec) as Array<{ id: string }>).find((e) => e.id === id));
      for (const re of still) expect(text, id).toMatch(re);
    }
    // 투어 화면에서 배 삯을 말하는 글은 특징, 불포함, 일정 어디든 모두 이 말을 함께 한다.
    const langs = ['ko', 'en', 'ja', 'zh'] as const;
    const texts: Array<Record<(typeof langs)[number], string>> = [];
    const collect = (v: unknown): void => {
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, string>;
      if (typeof o.ko === 'string' && o.ko.includes('₩19,000')) texts.push(o as never);
      Object.values(v).forEach(collect);
    };
    collect(TOURS.find((t) => t.id === 'tour-nami-chuncheon'));
    expect(texts.length).toBeGreaterThanOrEqual(3);
    for (const text of texts) langs.forEach((lang, i) => expect(text[lang]).toMatch(still[i]));
    expect(MANUAL_HANDOFF.find((l) => l.includes('ferry'))).toMatch(/never tell them to pay for it themselves/);
  });
});

// 2027-01-02: 같은 값, 같은 코스인데 투어 화면은 16시간(오전 6시 출발, 밤 10시쯤 도착), 차량 예약 카드는 10시간이라고 했다.
it('경주 투어(서울 출발): 투어 화면과 차량 예약 카드의 시간과 값이 같다', () => {
  const tour = TOURS.find((item) => item.id === 'tour-gyeongju')!;
  expect(tour.durationHours).toBe(16);
  expect(DAILY_TOUR_PRICES['gyeongju-day']).toMatchObject({ hours: tour.durationHours, priceKRW: 741_000 });
  expect([getTourPriceKRW(tour.id, tour.priceFrom, tour.priceUnit), tour.priceFrom]).toEqual([741_000, 549]);
});
