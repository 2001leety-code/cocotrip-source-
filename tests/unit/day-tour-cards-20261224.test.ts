// 2026-12-24 먼 곳 당일 투어 여섯 곳의 값과 카드 나누기.
// 운영자가 정한 최종 값(2026-12-23): 단양 48만, 용평·알펜시아 52만, 속초·설악산 56만, 하이원 61만, 강릉 63만, 경주(서울 출발) 63만. 나머지는 그대로.
// 약속: 카드에 보이는 값 = 서버가 청구하는 값. 값이 바뀌기 전 화면의 주문은 만들지 않는다. 일정 화면은 값이 하나가 아니면 값을 보이지 않는다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { charterDraft } from '@/components/charter/charterSnapshotContent';
import { buildCharterPrefill } from '@/components/charter/charterQueryPrefill';
import { DAY_TOUR_ORIGINS, dayTourVisibleForOrigin } from '@/components/charter/destinationOrigins';
import { resolveProductType } from '@/components/charter/resolveProductType';
import type { WizardState } from '@/components/charter/types';
import { computeComboPriceKRW, DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { charterTourKeysForRegion, dayTourPick, detectCharterRecommendation, planPrimaryRegion } from '@/data/planTourMatch';
import { calculateQuote } from '@/hooks/useQuoteCalculator';
import { bookingRange } from '@/lib/dispatchSchedule';
import { buildCharterCTAUrl } from '@/pages/PlanDetailPage/lib/charterCtaPrefill';
import { CHARTER_MAP, computeCartTotalKrw, resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { isCharterExtrasProduct } from '../../api/_shared/charter-extras.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { isOldTourCardOrder, READD_OLD_TOUR, TOUR_CARD_SET } from '../../api/_shared/day-tour-cards.js';
import { resolvePlanInquiryQuote } from '../../api/_shared/inquiry-quote.js';
import { productDisplayLabel } from '../../api/_shared/pricing.js';

const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
const FINAL: Record<string, number> = {
  'danyang-day': 484_000, 'yongpyong-day': 520_000, 'sokcho-day': 560_000, 'high1-day': 610_000, 'gangneung-day': 630_000, 'gyeongju-day': 633_000,
};
const SAME: Record<string, number> = {
  'seoul-city': 350_000, 'seoul-suburb': 403_000, dmz: 403_000, 'chuncheon-day': 436_800, 'vivaldi-day': 416_000,
  'jeonju-day': 600_000, 'gyeongju-jeonju': 600_000, 'busan-day': 457_000,
};
const VEHICLES = ['staria', 'staria_9', 'sprinter'] as const;
const CAPTAIN: Record<string, number> = { staria: 33_000, staria_9: 0, sprinter: 0 };

const state = (over: Partial<WizardState>): WizardState => ({
  service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria', paxCount: 2, startDate: '2027-03-10', pickupTime: '09:00', options: {}, ...over,
} as WizardState);
/** 그 카드를 파는 출발지. */
const from = (key: string) => DAY_TOUR_ORIGINS[key][0] as WizardState['origin'];
const server = (body: Record<string, unknown>) => resolveLineItemKrw(spec, { passengers: 2, durationDays: 1, options: {}, pickupTime: '09:00', ...body }, { tourHourlyEnabled: true });

describe('운영자가 정한 값', () => {
  it('운영자가 정한 값 그대로이고(2026-12-24, 2026-12-29), 두 가격표가 같다', () => {
    const prices = Object.fromEntries(Object.entries(DAILY_TOUR_PRICES).map(([key, tour]) => [key, tour.priceKRW]));
    expect(prices).toEqual({ ...FINAL, ...SAME });
    for (const [key, tour] of Object.entries<any>(spec.daily_tour_prices)) if (key !== 'comment') expect(tour.priceUSD, key).toBe(Math.round(tour.priceKRW / 1350));
    expect(readFileSync('src/data/pricing_spec.json', 'utf8')).toBe(readFileSync('api/_pricing_spec.json', 'utf8'));
  });

  it('스프린터는 두 배(서울 시내만 고정 60만 원)', () => {
    for (const [key, krw] of Object.entries({ ...FINAL, ...SAME })) {
      expect(resolveProductType(state({ origin: from(key), destinationKey: key, vehicle: 'sprinter' })).priceKRW, key).toBe(key === 'seoul-city' ? 600_000 : krw * 2);
    }
  });

  it('공항 + 춘천 콤보(옛 이름 강원 콤보) 값은 안 바뀐다', () => {
    const airport = spec.airport_transfer_prices['seoul-central'].priceKRW;
    expect(computeComboPriceKRW('combo_airport_gangwon')).toBe(Math.round((airport + 436_800) * 0.9));
    expect(server({ productType: 'combo_airport_gangwon' })).toBe(computeComboPriceKRW('combo_airport_gangwon'));
  });

  it('콤보 값이 춘천 값이라 이름도 네 언어 모두 춘천이다 — 속초·강릉을 기대하고 사지 않게', () => {
    expect(['ko', 'en', 'ja', 'zh'].map((lang) => customerServiceLabel({ productType: 'combo_airport_gangwon' }, lang))).toEqual(['춘천 콤보', 'Chuncheon Combo', '春川コンボ', '春川套餐']);
    expect(productDisplayLabel('combo_airport_gangwon')).toBe('콤보 (공항 + 춘천)');
    const ad = readFileSync('src/pages/PlanDetailPage/components/ads/TourPackageInlineAd.tsx', 'utf-8');
    const line = ad.split('combo_airport_gangwon: {')[1].split('}')[0];
    for (const name of ['춘천 콤보', 'Chuncheon Combo', '春川コンボ', '春川套餐']) expect(line).toContain(name);
    expect(ad).not.toMatch(/강원|Gangwon|江原/);
  });
});

describe('카드에 보이는 값을 서버가 청구한다', () => {
  it('모든 카드에 결제 상품이 있고, 차종·밤마다 화면 값 = 서버 값', () => {
    const daily = Object.entries(CHARTER_MAP).filter(([, key]) => key !== 'nami-chuncheon' && !spec.course_tour_prices[key]); // 남이섬과 투어 상세에서만 파는 코스는 카드가 없다
    const byKey = Object.fromEntries(daily.map(([product, key]) => [key, product]));
    expect(Object.keys(byKey).sort()).toEqual(Object.keys(DAILY_TOUR_PRICES).sort());
    for (const [key, product] of Object.entries(byKey)) {
      expect(isCharterExtrasProduct(product), product).toBe(true);
      expect(productDisplayLabel(product), product).not.toBe('전세 차터');
      expect(customerServiceLabel({ productType: product }, 'en'), product).not.toBe('Private Charter');
      for (const vehicle of VEHICLES) for (const pickupTime of ['09:00', '19:00']) {
        const card = state({ origin: from(key), destinationKey: key, vehicle, pickupTime, options: { night: pickupTime === '19:00' } });
        const paid = resolveProductType(card);
        expect(paid, key).toMatchObject({ productType: product, payable: true });
        expect(server({ productType: product, vehicle, pickupTime }), `${key} ${vehicle} ${pickupTime}`).toBe(paid.priceKRW);
        expect(calculateQuote(card)!.subtotalKRW, `${key} ${vehicle} ${pickupTime}`).toBe(paid.priceKRW);
        if (pickupTime === '09:00' && vehicle !== 'sprinter') expect(paid.priceKRW).toBe({ ...FINAL, ...SAME }[key] + CAPTAIN[vehicle]);
      }
    }
  });

  it('경주·전주 묶음은 부산 출발에서만, 서울 출발은 곳마다 한 장', () => {
    const shown = (origin: string) => Object.keys(DAY_TOUR_ORIGINS).filter((key) => dayTourVisibleForOrigin(key, origin));
    for (const origin of ['PUS', 'BUS_METRO']) expect(shown(origin)).toEqual(['gyeongju-jeonju', 'busan-day']);
    for (const origin of ['ICN', 'GMP', 'SEL_METRO']) {
      expect(shown(origin)).toEqual(expect.arrayContaining(['gyeongju-day', 'jeonju-day', ...Object.keys(FINAL)]));
      expect(shown(origin)).not.toContain('gyeongju-jeonju');
    }
    expect(Object.keys(DAY_TOUR_ORIGINS).sort()).toEqual(Object.keys(DAILY_TOUR_PRICES).sort());
  });

  it('배차 시간표: 나눈 스키 카드도 옛 스키 카드와 같은 시간을 잡는다', () => {
    for (const productType of ['charter_ski', 'charter_yongpyong', 'charter_high1', 'charter_vivaldi']) expect(bookingRange({ productType })).toEqual({ start: 7, end: 19, estimated: true });
  });
});

describe('값이 바뀌기 전 화면의 주문은 만들지 않는다', () => {
  it('뜻이 바뀐 코드는 지금 화면의 번호가 있어야 하고, 없어진 코드는 늘 거절한다', () => {
    for (const productType of ['charter_seoul_suburb', 'charter_gyeongju', 'charter-gyeongju']) {
      expect(isOldTourCardOrder({ productType })).toBe(true);
      expect(isOldTourCardOrder({ productType, tourCards: TOUR_CARD_SET })).toBe(false);
    }
    for (const productType of ['charter_gangwon', 'charter_ski']) expect(isOldTourCardOrder({ productType, tourCards: TOUR_CARD_SET })).toBe(true);
    for (const productType of ['charter_danyang', 'charter_busan', 'charter_seoul_city', 'airport_seoul_central', 'tour_hourly']) expect(isOldTourCardOrder({ productType })).toBe(false);
  });

  it('장바구니: 옛 줄은 다시 담으라고 하고, 새 줄은 지금 값으로 센다', () => {
    const cart = (booking: Record<string, unknown>) => computeCartTotalKrw(spec, [{ booking: { passengers: 2, durationDays: 1, options: {}, pickupTime: '09:00', ...booking } }], {}) as any;
    for (const productType of ['charter_gyeongju', 'charter_seoul_suburb', 'charter_gangwon', 'charter_ski']) expect(cart({ productType })).toMatchObject({ ok: false, code: 'OLD_TOUR_CARD' });
    expect(cart({ productType: 'charter_gyeongju', tourCards: TOUR_CARD_SET })).toMatchObject({ ok: true });
    expect(cart({ productType: 'charter_sokcho', vehicle: 'staria_9' }).lines[0].amountKRW).toBe(560_000);
    expect(Object.keys(READD_OLD_TOUR).sort()).toEqual(['en', 'ja', 'ko', 'zh']);
  });

  it('결제 단추와 장바구니가 번호를 보내고, 주문 서버는 주문을 만들기 전에 본다', () => {
    const read = (path: string) => readFileSync(path, 'utf8');
    for (const path of ['src/components/PayPalBookingButton.tsx', 'src/components/charter/charterCartItem.ts', 'src/components/tours/TourBookingDialog.tsx']) expect(read(path), path).toContain('tourCards: TOUR_CARD_SET');
    const order = read('api/createPaypalOrder.js');
    expect(order.indexOf('isOldTourCardOrder(body)')).toBeGreaterThan(0);
    expect(order.indexOf('isOldTourCardOrder(body)')).toBeLessThan(order.indexOf('/v2/checkout/orders`'));
  });

  it('옛 링크와 저장본의 나뉜 카드는 고르지 않은 것이 되어 3단계로 간다', () => {
    const link = (query: string) => buildCharterPrefill(new URLSearchParams(query)).destinationKey;
    for (const query of ['service=day_tour&destinationKey=gangwon', 'tour=ski-resort', 'service=day_tour&origin=SEL_METRO&destinationKey=gyeongju-jeonju']) expect(link(query), query).toBeUndefined();
    for (const [query, key] of [['service=day_tour&origin=BUS_METRO&destinationKey=gyeongju-jeonju', 'gyeongju-jeonju'], ['tour=dmz', 'dmz'], ['service=day_tour&origin=ICN&destinationKey=sokcho-day', 'sokcho-day'], ['service=transfer&destinationKey=BUSAN', 'BUSAN']]) expect(link(query), query).toBe(key);
    const draft = (over: Partial<WizardState>) => charterDraft(state(over), 5);
    for (const over of [{ destinationKey: 'gangwon' }, { destinationKey: 'ski-resort' }, { destinationKey: 'gyeongju-jeonju' }]) {
      expect(draft(over).step, over.destinationKey).toBe(3);
      expect(draft(over).state.destinationKey).toBeUndefined();
    }
    expect(draft({ destinationKey: 'gyeongju-jeonju', origin: 'BUS_METRO' })).toMatchObject({ step: 5, state: { destinationKey: 'gyeongju-jeonju' } });
    expect(draft({ destinationKey: 'gangneung-day' })).toMatchObject({ step: 5, state: { destinationKey: 'gangneung-day' } });
  });
});

describe('일정 화면: 값이 하나가 아니면 값을 보이지 않고 예약 화면으로 보낸다', () => {
  const plan = (region: string, ...stops: string[]) => ({ input: { regions: [region] }, itinerary: { days: [{ stops: stops.map((name_ko) => ({ name_ko })) }] } });
  it.each([['Seoul', ['속초중앙시장'], 'gangwon'], ['Gangneung', ['강릉역'], 'gangwon'], ['Seoul', ['용평리조트'], 'ski-resort'],
    ['Gyeongju', ['불국사'], 'gyeongju-jeonju'], ['Jeonju', ['전주한옥마을'], 'gyeongju-jeonju'], ['', ['경주역', '전주역'], 'gyeongju-jeonju'], ['Seoul', ['경복궁', '춘천역'], 'gangwon']] as const)('%s %j', (region, stops, tourType) => {
    const allowed = charterTourKeysForRegion(region);
    const found = detectCharterRecommendation(stops.map((name) => ({ name })), { preferHighestPrice: true, ...(allowed ? { allowedTourKeys: allowed } : {}) });
    expect(found).toMatchObject({ recommended: true, tourType, pricing: null });
    // 서버도 견적을 내지 않는다 — 화면이 값을 보이지 않은 일정에 값을 적어 접수하지 않게.
    expect(resolvePlanInquiryQuote(plan(region, ...stops))).toMatchObject({ ok: false, code: 'NO_CHARTER_RECOMMENDATION' });
    for (const featureEnabled of [true, false]) {
      const { url, destinationKey } = buildCharterCTAUrl({ day: { day: 1 }, detectedTourType: found.tourType, featureEnabled });
      expect(destinationKey).toBeUndefined();
      expect(url).toMatch(/^\/charter\?.*service=day_tour/);
      expect(url).not.toContain('destinationKey');
    }
  });

  it('다른 투어 둘이 걸리면(같은 날이든 다른 날이든) 화면도 서버도 값을 내지 않고, 예약 화면은 카드를 미리 고르지 않는다', () => {
    const allowedTourKeys = charterTourKeysForRegion('Seoul')!;
    const names = ['N서울타워', '임진각'];
    expect(detectCharterRecommendation(names.map((name) => ({ name })), { preferHighestPrice: true, allowedTourKeys })).toMatchObject({ recommended: true, pricing: null });
    expect(resolvePlanInquiryQuote(plan('Seoul', ...names))).toMatchObject({ ok: false });
    const twoDays = { input: { regions: ['Seoul'] }, itinerary: { days: names.map((name_ko) => ({ stops: [{ name_ko }] })) } };
    expect(resolvePlanInquiryQuote(twoDays)).toMatchObject({ ok: false, code: 'NO_CHARTER_RECOMMENDATION' });
    // 주 지역 밖의 곳도 센다: 부산 일정의 해운대 + 경주 불국사
    const busan = ['해운대', '불국사'];
    expect(detectCharterRecommendation(busan.map((name) => ({ name })), { preferHighestPrice: true, allowedTourKeys: charterTourKeysForRegion('Busan')! })).toMatchObject({ recommended: true, tourType: 'busan-day', pricing: null });
    expect(resolvePlanInquiryQuote(plan('Busan', ...busan))).toMatchObject({ ok: false });
    // 같은 투어의 곳만 여러 날 걸리면 값은 하나다
    const sameTour = { input: { regions: ['Seoul'] }, itinerary: { days: ['N서울타워', '경복궁 서울'].map((name_ko) => ({ stops: [{ name_ko }] })) } };
    expect(resolvePlanInquiryQuote(sameTour)).toMatchObject({ ok: true, tourKey: 'seoul-city', amountKRW: 350_000 });
  });

  it('날짜별 카드: 그날이 딱 한 투어와 맞을 때만 값·카드·출발지를 고르고, 아니면 셋 다 비운 채 예약 화면을 연다', () => {
    const link = (day: object, input: object, featureEnabled: boolean) => {
      const tour = dayTourPick(day, input as never);
      const url = buildCharterCTAUrl({ day: { day: 1, ...day }, planInput: { ...input, adults: 6, children: 2 }, tourKey: tour ? tour.key : null, featureEnabled }).url;
      const q = new URL(url, 'https://x').searchParams;
      expect([q.get('service'), q.get('pax')]).toEqual(['day_tour', '8']); // 어른 6 + 아이 2
      // 예약 화면까지 따라간다: 고르지 않은 것은 화면에서도 비어 있고, 8명이면 스프린터로 열린다
      const opened = buildCharterPrefill(q);
      expect(opened).toMatchObject({ service: 'day_tour', paxCount: 8, vehicle: 'sprinter' });
      expect([opened.destinationKey, opened.origin]).toEqual(tour ? [q.get('destinationKey'), q.get('origin')] : [undefined, undefined]);
      return [tour && tour.pricing.priceKRW, q.get('destinationKey'), q.get('origin')];
    };
    const none = [null, null, null];
    const busan = { regions: ['Busan'], area: 'Busan' };
    const seoul = { regions: ['Seoul'], area: 'Seoul' };
    const cases: [object, object, unknown[]][] = [
      // 이름이 언어마다 다른 곳을 가리켜도 모든 이름을 본다(Astra 3회차 1·2번)
      [{ stops: [{ name: '해운대', name_ko: '불국사' }] }, busan, none],
      [{ city: 'Busan', stops: [{ name_en: 'Haeundae Beach', name_ko: '불국사' }] }, busan, none],
      [{ city: 'Seoul', stops: [{ name: 'N서울타워' }, { name: '임진각' }] }, busan, none], // 3번
      [{ city: 'Gyeongju', stops: [{ name: '불국사' }] }, busan, none],
      [{ city: 'Seoul', stops: [{ name: '속초중앙시장' }] }, seoul, none],
      [{ city: 'Busan', stops: [{ name: 'N서울타워' }] }, seoul, none], // 도시와 투어가 어긋난다
      [{ stops: [{ name: '해운대' }] }, seoul, none],
      [{ city: 'Busan', stops: [{ name: '이름 모를 곳' }] }, busan, none],
      [{ city: 'Busan' }, busan, none],
      [{ stops: [{ name: '해운대' }] }, {}, none], // 도시도 주 지역도 모른다
      [{ city: 'Busan', stops: [{ name: '해운대' }] }, busan, [457_000, 'busan-day', 'BUS_METRO']],
      [{ city: 'Busan', stops: [{ name: '해운대' }] }, seoul, [457_000, 'busan-day', 'BUS_METRO']], // 서울·부산을 함께 가는 일정의 부산 날
      [{ city: 'Seoul', stops: [{ name: 'N서울타워' }] }, busan, [350_000, 'seoul-city', 'SEL_METRO']],
      [{ city: 'Seoul', stops: [{ name: '임진각' }] }, seoul, [403_000, 'dmz', 'SEL_METRO']], // 보인 값과 같은 카드가 열린다
      [{ stops: [{ name: '남이섬' }] }, seoul, [403_000, 'seoul-suburb', 'SEL_METRO']],
    ];
    for (const [day, input, want] of cases) for (const on of [true, false]) expect(link(day, input, on), JSON.stringify([day, input, on])).toEqual(want);
    expect([{ regions: ['Busan', 'Gyeongju'] }, { area: '부산' }, { destination: 'Seoul', area: 'Busan' }, {}, null].map((input) => planPrimaryRegion(input as never))).toEqual(['Busan', '부산', 'Seoul', '', '']);
  });

  it('8명부터는 전에 열어 둔 문의 창에서 와도 스타리아 한 대 값을 적지 않는다', () => {
    const quote = (input: object) => { const p = plan('Seoul', 'N서울타워'); return resolvePlanInquiryQuote({ ...p, input: { ...p.input, ...input } }); };
    for (const input of [{}, { adults: 7 }, { pax: 7 }, { adults: 5, children: 2 }]) expect(quote(input), JSON.stringify(input)).toMatchObject({ ok: true, amountKRW: 350_000 });
    for (const input of [{ adults: 8 }, { pax: 8 }, { adults: 6, children: 2 }]) expect(quote(input), JSON.stringify(input)).toEqual({ ok: false, code: 'PARTY_NEEDS_SPRINTER' });
  });

  it('값이 하나인 곳은 전과 같다', () => {
    for (const [region, stop, key] of [['Seoul', 'N서울타워', 'seoul-city'], ['Seoul', '남이섬', 'seoul-suburb'], ['Seoul', '임진각', 'dmz'], ['Busan', '해운대', 'busan-day']]) {
      const found = detectCharterRecommendation([{ name: stop }], { preferHighestPrice: true, allowedTourKeys: charterTourKeysForRegion(region)! });
      expect(found.tourType).toBe(key);
      expect(found.pricing!.priceKRW).toBe(SAME[key]);
      expect(resolvePlanInquiryQuote(plan(region, stop))).toMatchObject({ ok: true, tourKey: key, amountKRW: SAME[key] });
    }
    // 새로 권하지 않는다: 단양은 전에도 일정에서 찾지 않았다.
    expect(detectCharterRecommendation([{ name: '도담삼봉' }]).recommended).toBe(false);
  });
});

describe('나누기 전 상품', () => {
  it('강원·스키 묶음은 더 안 팔고, 전에 받은 예약의 이름은 남는다', () => {
    for (const [product, name] of [['charter_gangwon', '강원 차터'], ['charter_ski', '스키 리조트 차터']]) {
      expect(server({ productType: product, vehicle: 'staria' })).toBeNull();
      expect(customerServiceLabel({ productType: product }, 'ko')).toBe(name);
    }
  });

  it('투어 이름은 새 코드와 옛 코드 둘 다에서 나온다', () => {
    const memo = (title: string) => `Tour: ${title} | 2 pax | EN driver`;
    for (const productType of ['charter_danyang', 'charter_seoul_suburb']) expect(customerServiceLabel({ productType, memo: memo('Danyang Nature Day Tour') }, 'ko')).toBe('단양 자연 투어 (1일)');
    for (const productType of ['charter_gyeongju_seoul', 'charter_gyeongju']) expect(customerServiceLabel({ productType, memo: memo('Gyeongju History Day Tour') }, 'ko')).toBe('경주 역사 투어 (1일)');
    expect(customerServiceLabel({ productType: 'charter_dmz', memo: memo('Danyang Nature Day Tour') }, 'ko')).toBe('DMZ 차터');
  });
});
