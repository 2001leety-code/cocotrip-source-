// 2026-12-24 먼 곳 당일 투어 여섯 곳의 값과 카드 나누기.
// 운영자가 정한 최종 값(2026-12-23): 단양 48만, 용평·알펜시아 52만, 속초·설악산 56만, 하이원 61만, 강릉 63만, 경주(서울 출발) 63만. 나머지는 그대로.
// 약속: 카드를 누르든 주소로 적든 같은 값, 화면 값 = 서버가 청구하는 값.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { dayTourCardKey } from '@/components/charter/dayTourCard';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';
import { computeComboPriceKRW, DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { calculateQuote } from '@/hooks/useQuoteCalculator';
import { dayCharter, planCharter } from '@/pages/PlanDetailPage/lib/planCharter';
import { dayTourVisibleForOrigin } from '@/components/charter/destinationOrigins';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { REFRESH_OLD_TOUR, TOUR_CARD_SET, isOldTourCardOrder, tourOriginRegion } from '../../api/_shared/day-tour-cards.js';
import { resolvePlanInquiryQuote } from '../../api/_shared/inquiry-quote.js';
import { CHARTER_MAP, computeCartTotalKrw, resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';
import { isCharterExtrasProduct } from '../../api/_shared/charter-extras.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { productDisplayLabel } from '../../api/_shared/pricing.js';

const spec = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf8'));
const FINAL: Record<string, number> = {
  'danyang-day': 480_000, 'yongpyong-day': 520_000, 'sokcho-day': 560_000, 'high1-day': 610_000, 'gangneung-day': 630_000, 'gyeongju-day': 630_000,
};
const SAME: Record<string, number> = {
  'seoul-city': 350_000, 'seoul-suburb': 343_200, dmz: 343_200, 'chuncheon-day': 436_800, 'vivaldi-day': 416_000,
  'jeonju-day': 600_000, 'gyeongju-jeonju': 600_000, 'busan-day': 450_000,
};
const VEHICLES = ['staria', 'staria_9', 'sprinter'] as const;
const CAPTAIN: Record<string, number> = { staria: 33_000, staria_9: 0, sprinter: 0 };

const state = (over: Partial<WizardState>): WizardState => ({
  service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria', paxCount: 2, startDate: '2027-03-10', pickupTime: '09:00', options: {}, ...over,
} as WizardState);
/** 그 카드를 파는 출발지. */
const originOf = (key: string) => (dayTourVisibleForOrigin(key, 'SEL_METRO') ? 'SEL_METRO' : 'PUS');
/** 3단계 주소 검색이 채우는 칸 그대로(Step3Destination onChange). */
const typed = (name: string, address: string): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(name) || normalizeDestinationToMatrixKey(address);
  return { destinationKey: matched || undefined, destinationCustom: address || name, destinationCustomMatched: matched || undefined,
    destName: name, destAddress: address, destLat: 37.5, destLng: 128 };
};
const server = (body: Record<string, unknown>) => resolveLineItemKrw(spec, { passengers: 2, durationDays: 1, options: {}, pickupTime: '09:00', ...body }, { tourHourlyEnabled: true });

const PLACES: Array<[string, string, string]> = [
  ['설악산국립공원', '강원특별자치도 속초시 설악산로 1091', 'sokcho-day'],
  ['Seoraksan National Park', '강원특별자치도 속초시 설악산로 1091', 'sokcho-day'],
  ['낙산사', '강원특별자치도 양양군 강현면 낙산사로 100', 'sokcho-day'],
  ['경포대', '강원특별자치도 강릉시 경포로 365', 'gangneung-day'],
  ['용평리조트', '강원특별자치도 평창군 대관령면 올림픽로 715', 'yongpyong-day'],
  ['Alpensia Resort', '강원특별자치도 평창군 대관령면 솔봉로 325', 'yongpyong-day'],
  ['하이원리조트', '강원특별자치도 정선군 고한읍 하이원길 424', 'high1-day'],
  ['High1 Resort', '강원특별자치도 정선군 고한읍 하이원길 424', 'high1-day'],
  ['소노벨 비발디파크', '강원특별자치도 홍천군 서면 한치골길 262', 'vivaldi-day'],
  ['도담삼봉', '충청북도 단양군 매포읍 삼봉로 644', 'danyang-day'],
  ['만천하스카이워크', '충북 단양군 적성면 옷바위길 10', 'danyang-day'],
  ['불국사', '경상북도 경주시 불국로 385', 'gyeongju-day'],
  ['전주한옥마을', '전북특별자치도 전주시 완산구 기린대로 99', 'jeonju-day'],
  ['춘천명동닭갈비골목', '강원특별자치도 춘천시 금강로62번길', 'chuncheon-day'],
  ['남이섬', '강원특별자치도 춘천시 남산면 남이섬길 1', 'seoul-suburb'],
  ['수원화성', '경기도 수원시 장안구 영화동 320-2', 'seoul-suburb'],
  // 이름에 다른 도시가 있어도 서울 주소는 서울이다.
  ['북촌한옥마을', '서울특별시 종로구 계동길 37', 'seoul-city'],
  ['평창동갤러리', '서울특별시 종로구 평창동 97', 'seoul-city'],
];

describe('운영자가 정한 값', () => {
  it('여섯 곳은 새 값, 나머지는 그대로, 두 가격표가 같다', () => {
    const prices = Object.fromEntries(Object.entries(DAILY_TOUR_PRICES).map(([key, tour]) => [key, tour.priceKRW]));
    expect(prices).toEqual({ ...FINAL, ...SAME });
    expect(readFileSync('src/data/pricing_spec.json', 'utf8')).toBe(readFileSync('api/_pricing_spec.json', 'utf8'));
  });

  it('스프린터는 두 배(서울 시내만 고정 60만 원)', () => {
    for (const [key, krw] of Object.entries({ ...FINAL, ...SAME })) {
      expect(resolveProductType(state({ origin: originOf(key), destinationKey: key, vehicle: 'sprinter' })).priceKRW, key).toBe(key === 'seoul-city' ? 600_000 : krw * 2);
    }
  });

  it('공항 + 강원 콤보 값은 안 바뀐다', () => {
    const airport = spec.airport_transfer_prices['seoul-central'].priceKRW;
    expect(computeComboPriceKRW('combo_airport_gangwon')).toBe(Math.round((airport + 436_800) * 0.9));
    expect(server({ productType: 'combo_airport_gangwon' })).toBe(computeComboPriceKRW('combo_airport_gangwon'));
  });
});

describe('카드와 적은 곳은 같은 값이고, 서버가 같은 값을 청구한다', () => {
  beforeEach(() => { vi.stubEnv('VITE_FEATURE_TOUR_HOURLY', 'true'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('모든 카드에 결제 상품이 있고 옵션·야간 계산을 받는다', () => {
    const byKey = Object.fromEntries(Object.entries(CHARTER_MAP).map(([product, key]) => [key, product]));
    expect(Object.keys(byKey).sort()).toEqual(Object.keys(DAILY_TOUR_PRICES).sort());
    for (const [key, product] of Object.entries(byKey)) {
      expect(resolveProductType(state({ origin: originOf(key), destinationKey: key })).productType, key).toBe(product);
      expect(isCharterExtrasProduct(product), product).toBe(true);
      expect(productDisplayLabel(product), product).not.toBe('전세 차터');
      expect(customerServiceLabel({ productType: product }, 'en'), product).not.toBe('Private Charter');
    }
  });

  it.each(PLACES)('%s (%s) → %s', (name, address, key) => {
    for (const vehicle of VEHICLES) for (const origin of ['SEL_METRO', 'ICN', 'GMP'] as const) for (const pickupTime of ['09:00', '19:00']) {
      const card = state({ destinationKey: key, vehicle, origin, pickupTime });
      const text = state({ ...typed(name, address), vehicle, origin, pickupTime });
      expect(dayTourCardKey(text)).toBe(key);
      const paid = resolveProductType(text);
      expect(paid).toEqual(resolveProductType(card));
      expect(paid.payable).toBe(true);
      expect(server({ productType: paid.productType, vehicle, pickupTime })).toBe(paid.priceKRW);
      const night = pickupTime === '19:00';
      const shown = calculateQuote({ ...text, options: { night } } as WizardState);
      expect(shown!.subtotalKRW).toBe(paid.priceKRW);
      expect(shown!.source).toBe('package');
    }
  });

  // 외국 손님 화면의 이름·주소는 번역된 글이다(api/place-search.js). 한글 원문을 같이 들고 있어야 같은 값이 나온다.
  it.each([
    ['島潭三峯', '忠清北道 丹陽郡', '도담삼봉', '충북 단양군 매포읍 삼봉로 644', 'danyang-day'],
    ['ビバルディパーク', '江原道 洪川郡', '비발디파크', '강원 홍천군 서면 한치골길 262', 'vivaldi-day'],
    ['ハイワンリゾート', '江原道 旌善郡', '하이원리조트', '강원 정선군 고한읍 하이원길 424', 'high1-day'],
    ['Seoraksan', 'Seoraksan-ro, Sokcho-si', '설악산국립공원', '강원 속초시 설악산로 1091', 'sokcho-day'],
    ['Bukchon Hanok Village', 'Gyedong-gil, Jongno-gu, Seoul', '북촌한옥마을', '서울 종로구 계동길 37', 'seoul-city'],
  ])('번역된 이름 %s 도 카드 값이다', (destName, destAddress, destNameKo, destAddressKo, key) => {
    const place = { ...typed(destName, destAddress), destNameKo, destAddressKo };
    const matched = place.destinationKey || normalizeDestinationToMatrixKey(destAddressKo) || undefined;
    const text = state({ ...place, destinationKey: matched, destinationCustomMatched: matched,
      origin: 'CUSTOM', originAddress: 'Eulji-ro, Jung-gu, Seoul', originAddressKo: '서울 중구 을지로 30', originLat: 37.56, originLng: 126.98 });
    expect(dayTourCardKey(text)).toBe(key);
    const paid = resolveProductType(text);
    expect(paid).toMatchObject({ payable: true, priceKRW: DAILY_TOUR_PRICES[key].priceKRW + CAPTAIN.staria });
    expect(calculateQuote(text)!.subtotalKRW).toBe(paid.priceKRW);
  });

  it('출발지를 주소로 적어도 서울·경기·인천이면 카드 값, 모르는 곳이면 전처럼 따로 견적', () => {
    const go = (originAddress: string) => dayTourCardKey(state({ origin: 'CUSTOM', originAddress, ...typed('속초관광수산시장', '강원 속초시 중앙로147번길 12') }));
    for (const address of ['서울특별시 중구 을지로 30', '경기도 고양시 일산동구', '인천광역시 중구 공항로']) expect(go(address), address).toBe('sokcho-day');
    for (const address of ['대구광역시 중구', '', '부산광역시 해운대구']) expect(go(address), address).toBeNull();
  });

  it('부산 출발 경주·전주는 지금 값 그대로다', () => {
    for (const origin of ['PUS', 'BUS_METRO'] as const) for (const [name, address] of [['불국사', '경북 경주시 불국로 385'], ['전주한옥마을', '전북 전주시 완산구']]) {
      const paid = resolveProductType(state({ origin, ...typed(name, address) }));
      expect(paid).toMatchObject({ productType: 'charter_gyeongju', priceKRW: 633_000, payable: true });
    }
  });

  it('카드가 없는 곳은 거리 공식 그대로다', () => {
    for (const [name, address] of [['하회마을', '경북 안동시 풍천면'], ['에버랜드', '경기 용인시 처인구 포곡읍 에버랜드로 199']]) {
      const text = state(typed(name, address));
      expect(dayTourCardKey(text), name).toBeNull();
    }
    const andong = resolveProductType(state(typed('하회마을', '경북 안동시 풍천면')));
    expect(andong.productType).toBe('tour_hourly');
    expect(server({ productType: 'tour_hourly', originKey: andong.originKey, destKey: andong.destKey, vehicle: 'staria' })).toBe(andong.priceKRW);
  });

  it('옛 화면이 거리 공식으로 보낸 주문도 서버는 카드 값으로 센다', () => {
    for (const [destKey, key] of [['SOKCHO', 'sokcho-day'], ['GANGNEUNG', 'gangneung-day'], ['PYEONGCHANG', 'yongpyong-day'], ['GYEONGJU', 'gyeongju-day']]) {
      for (const vehicle of VEHICLES) {
        expect(server({ productType: 'tour_hourly', originKey: 'SEL_METRO', destKey, vehicle }), `${destKey} ${vehicle}`)
          .toBe(FINAL[key] * (vehicle === 'sprinter' ? 2 : 1) + CAPTAIN[vehicle]);
      }
      expect(server({ productType: 'tour_hourly', originKey: 'SEL_METRO', destKey, vehicle: 'bus' })).toBeNull();
    }
  });

  it('여러 날 차터와 도시 간 이동은 당일 투어 카드를 안 본다', () => {
    for (const service of ['multi_day', 'transfer', 'airport_transfer'] as const) expect(dayTourCardKey(state({ service, ...typed('속초', '강원 속초시') }))).toBeNull();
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

describe('Astra 5c011806 에서 찾은 다섯 가지', () => {
  beforeEach(() => { vi.stubEnv('VITE_FEATURE_TOUR_HOURLY', 'true'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('1. 값이 바뀌기 전에 담은 장바구니 줄은 옛 값으로 안 팔고, 새로 담은 줄은 산다', () => {
    for (const productType of ['charter_seoul_suburb', 'charter_gyeongju']) {
      const booking = { productType, passengers: 2, durationDays: 1, pickupTime: '09:00' };
      expect(computeCartTotalKrw(spec, [{ booking }], {})).toEqual({ ok: false, code: 'OLD_TOUR_CARD', productType });
      expect(computeCartTotalKrw(spec, [{ booking: { ...booking, tourCards: TOUR_CARD_SET } }], {})).toMatchObject({ ok: true });
    }
    for (const productType of ['charter_danyang', 'charter_seoul_city', 'charter_gyeongju_seoul', 'airport_seoul_central', 'charter_multiday']) expect(isOldTourCardOrder({ productType }), productType).toBe(false);
    for (const [origin, destinationKey] of [['SEL_METRO', 'seoul-suburb'], ['PUS', 'gyeongju-jeonju']]) {
      const s = state({ origin, destinationKey });
      expect(buildCharterCartItem(s, resolveProductType(s))!.booking.tourCards).toBe(TOUR_CARD_SET);
    }
  });

  it.each([
    ['부산 해운대구 해운대해변로 296', 'gyeongju-jeonju', 'gyeongju-day'],
    ['Haeundae-gu, Busan', 'gyeongju-jeonju', 'gyeongju-day'],
    ['釜山広域市 海雲台区', 'busan-day', 'seoul-city'],
    ['서울 중구 을지로 30', 'gyeongju-day', 'gyeongju-jeonju'],
    ['Eulji-ro, Jung-gu, Seoul', 'gyeongju-day', 'gyeongju-jeonju'],
    ['ソウル特別市 中区', 'seoul-city', 'busan-day'],
  ])('2. 주소로 적은 출발지 %s 는 그 권역 카드만 살 수 있다', (originAddress, own, other) => {
    const at = { origin: 'CUSTOM', originAddress } as const;
    expect(dayTourVisibleForOrigin(own, 'CUSTOM', originAddress)).toBe(true);
    expect(dayTourVisibleForOrigin(other, 'CUSTOM', originAddress)).toBe(false);
    expect(resolveProductType(state({ ...at, destinationKey: own }))).toMatchObject({ payable: true, priceKRW: DAILY_TOUR_PRICES[own].priceKRW + CAPTAIN.staria });
    const wrong = state({ ...at, destinationKey: other });
    expect(resolveProductType(wrong)).toMatchObject({ payable: false, productType: null });
    expect(calculateQuote(wrong)!.needsCustomQuote).toBe(true);
  });

  it('2. 주소로도 권역을 모르는 출발지는 값이 있는 카드를 안 보여 주고 안 판다', () => {
    for (const originAddress of ['대구 중구 동성로', 'Seoul Restaurant, Dongseong-ro, Daegu', undefined]) for (const destinationKey of Object.keys(DAILY_TOUR_PRICES)) {
      expect(dayTourVisibleForOrigin(destinationKey, 'CUSTOM', originAddress)).toBe(false);
      expect(resolveProductType(state({ origin: 'CUSTOM', originAddress, destinationKey }))).toMatchObject({ payable: false, productType: null });
    }
  });

  it.each([
    ['시흥 한라비발디', '경기 시흥시 배곧동 123', null],
    ['한라비발디 센트럴파크', '경기 화성시 동탄대로', null],
    ['비발디파크공인중개사', '경기 시흥시 배곧동 77', null],
    ['하이원빌딩', '경기 성남시 분당구', null],
    ['단양면옥', '경기 안양시 동안구', null],
    ['강릉시장횟집', '경기 시흥시 정왕동', null],
    ['전주시골밥상', '강원 속초시 중앙로', 'sokcho-day'],
    ['대관령박물관', '강원 강릉시 성산면', 'gangneung-day'],
    ['양동한옥마을', '경북 경주시 강동면', 'gyeongju-day'],
    ['비발디파크', '', 'vivaldi-day'],
    ['Vivaldi Park', 'Hanchigol-gil, Seo-myeon, Hongcheon-gun, Gangwon-do', 'vivaldi-day'],
  ])('3. 이름만 비슷한 %s (%s) 는 그 카드 값이 아니다', (name, address, key) => {
    const text = state(typed(name, address));
    expect(dayTourCardKey(text)).toBe(key);
    const paid = resolveProductType(text);
    if (key) return expect(paid.priceKRW).toBe(DAILY_TOUR_PRICES[key].priceKRW + CAPTAIN.staria);
    expect(paid.priceKRW).toBeNull(); // 먼 도시의 거리 공식 값도 붙지 않는다
    expect(calculateQuote(text)!.vehicleChargeKRW).toBe(0);
  });

  it('4. 옛 화면이 거리 공식으로 보낸 수원 주문은 안 만들고, 지금 화면의 용인 주문은 그대로 받는다', () => {
    const old = { productType: 'tour_hourly', originKey: 'ICN', destKey: 'SUWON', vehicle: 'staria' };
    expect(isOldTourCardOrder(old)).toBe(true);
    expect(isOldTourCardOrder({ ...old, tourCards: TOUR_CARD_SET })).toBe(false);
    for (const change of [{ destKey: 'ANDONG' }, { originKey: 'PUS' }, { productType: 'charter_transfer' }]) expect(isOldTourCardOrder({ ...old, ...change })).toBe(false);
    const everland = resolveProductType(state({ origin: 'ICN', ...typed('에버랜드', '경기 용인시 처인구 포곡읍 에버랜드로 199') }));
    expect(everland).toMatchObject({ productType: 'tour_hourly', destKey: 'SUWON' });
    expect(server({ productType: 'tour_hourly', originKey: everland.originKey, destKey: everland.destKey, vehicle: 'staria' })).toBe(everland.priceKRW);
    expect(resolveProductType(state({ origin: 'ICN', ...typed('수원갈비', '경기 용인시 처인구') })).productType).toBe('tour_hourly');
  });

  it.each([
    ['danyang-day', ['서울역', '도담삼봉', '만천하스카이워크', '고수동굴']],
    ['danyang-day', ['Seoul Station', 'Dodamsambong Peaks', 'Mancheonha Skywalk', 'Gosu Cave']],
    ['sokcho-day', ['서울역', '낙산사', '영금정']],
    ['gangneung-day', ['서울역', '정동진', '안목해변', '오죽헌']],
    ['yongpyong-day', ['서울역', '대관령 양떼목장', '월정사']],
    ['vivaldi-day', ['서울역', '비발디파크']],
    ['seoul-city', ['경복궁', '북촌한옥마을', '평창동 갤러리', '서울 한라비발디']],
  ])('5. 일정 문의와 일정 화면이 %s 값을 말한다', (key, stops) => {
    const day = { stops: stops.map((name) => ({ name })) };
    const plan = { input: { regions: ['서울'] }, itinerary: { days: [day] } } as never;
    expect(resolvePlanInquiryQuote(plan, spec)).toMatchObject({ ok: true, tourKey: key, amountKRW: DAILY_TOUR_PRICES[key].priceKRW });
    expect(dayCharter(day as never, plan)!.key).toBe(key);
    expect(planCharter([day] as never, plan)!.key).toBe(key);
  });
});

describe('Astra 32020352 에서 찾은 네 가지', () => {
  it('1. 옛 화면 안내는 네 언어 모두 있다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) expect(REFRESH_OLD_TOUR[lang].length).toBeGreaterThan(20);
  });

  it.each([
    ['대한민국 부산광역시 해운대구 해운대해변로 296', 'busan'],
    ['한국 서울특별시 중구 을지로 30', 'seoul'],
    ['(04533) 대한민국 서울 중구 을지로 30', 'seoul'],
    ['대한민국 경기도 고양시 일산동구', 'seoul'],
    ['韓国 釜山広域市 海雲台区', 'busan'],
    ['30, Eulji-ro, Jung-gu, Seoul 04533, Republic of Korea', 'seoul'],
    ['부산 서면 서울식당', 'busan'],
    ['대구 중구 서울식당', null],
    ['서울식당 해운대점', null],
    ['Seoul Restaurant, Haeundae-gu, Busan', 'busan'],
  ])('2. 출발지 주소 %s → %s', (address, region) => {
    expect(tourOriginRegion('CUSTOM', address)).toBe(region);
    const cards = Object.keys(DAILY_TOUR_PRICES).filter((key) => dayTourVisibleForOrigin(key, 'CUSTOM', address));
    expect(cards.includes('gyeongju-day')).toBe(region === 'seoul');
    expect(cards.includes('gyeongju-jeonju')).toBe(region === 'busan');
  });

  it('2. 도착지 주소 앞에 나라 이름이 붙어도 같은 카드 값이다', () => {
    for (const [name, address, key] of [['단양강잔도', '대한민국 충청북도 단양군 적성면', 'danyang-day'], ['평창동 갤러리', '대한민국 서울특별시 종로구', 'seoul-city']]) {
      expect(dayTourCardKey(state(typed(name, address)))).toBe(key);
    }
  });

  const DAYS: Array<[string, string, Array<[string, string?]>, string | null]> = [
    ['부산 출발 전주 하루(이름만)', 'Busan', [['부산역'], ['전주 한옥마을'], ['경기전']], null],
    ['부산 출발 전주 하루(주소)', 'Busan', [['부산역', '부산 동구 중앙대로 206'], ['전주한옥마을', '전북특별자치도 전주시 완산구 기린대로 99']], 'gyeongju-jeonju'],
    ['서울의 춘천 닭갈비(이름만)', 'Seoul', [['경복궁'], ['춘천닭갈비 명동점'], ['서울타워']], null],
    ['서울의 춘천 닭갈비(주소)', 'Seoul', [['경복궁', '서울특별시 종로구 사직로 161'], ['춘천닭갈비 명동점', '대한민국 서울특별시 중구 명동길 10']], 'seoul-city'],
    ['부산의 강릉 식당', 'Busan', [['해운대'], ['강릉초당순두부', '부산광역시 해운대구 우동 1']], 'busan-day'],
    ['춘천 하루', 'Seoul', [['서울역'], ['소양강스카이워크', '강원특별자치도 춘천시 영서로 2675']], 'chuncheon-day'],
    ['남이섬', 'Seoul', [['남이섬', '강원특별자치도 춘천시 남산면 남이섬길 1'], ['쁘띠프랑스', '경기도 가평군 청평면']], 'seoul-suburb'],
    ['먼 곳 두 군데', 'Seoul', [['속초중앙시장', '강원 속초시 중앙로147번길 12'], ['오죽헌', '강원 강릉시 율곡로3139번길 24']], null],
    ['카드가 없는 곳이 섞인 날', 'Seoul', [['경복궁', '서울 종로구'], ['동성로', '대구광역시 중구 동성로']], null],
    ['공항에 내리는 날', 'Seoul', [['인천국제공항', '인천광역시 중구 공항로 272'], ['명동', '서울특별시 중구 명동길']], 'seoul-city'],
    ['경주에서 자는 날', 'Gyeongju', [['불국사', '경상북도 경주시 불국로 385']], null],
  ];
  it.each(DAYS)('3·4. %s', (_title, city, places, key) => {
    const day = { city, stops: places.map(([name, address]) => ({ name, address })) };
    const plan = { input: { regions: [city] }, itinerary: { days: [day] } } as never;
    expect(dayCharter(day as never, plan)?.key || null).toBe(key);
    expect(planCharter([day] as never, plan)?.key || null).toBe(key);
    expect(resolvePlanInquiryQuote(plan, spec)).toMatchObject(key ? { ok: true, tourKey: key, amountKRW: DAILY_TOUR_PRICES[key].priceKRW } : { ok: false });
  });

  it('3·4. 여러 도시 일정은 첫 도시에서 보내는 날만 보고, 도시를 모르는 일정의 먼 곳은 값을 말하지 않는다', () => {
    const seoul = { city: 'Seoul', stops: [{ name: '경복궁', address: '서울특별시 종로구 사직로 161' }] };
    const busan = { city: 'Busan', stops: [{ name: '해운대', address: '부산광역시 해운대구' }] };
    expect(planCharter([seoul, busan] as never, { input: { regions: ['Seoul', 'Busan'] } } as never)!.key).toBe('seoul-city');
    expect(planCharter([{ stops: seoul.stops }] as never, undefined)!.key).toBe('seoul-city');
    expect(planCharter([{ stops: [{ name: '도담삼봉', address: '충북 단양군 매포읍' }] }] as never, undefined)).toBeNull();
  });
});
