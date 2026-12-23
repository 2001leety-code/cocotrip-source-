// 2026-12-24 먼 곳 당일 투어 여섯 곳의 값과 카드 나누기.
// 운영자가 정한 최종 값(2026-12-23): 단양 48만, 용평·알펜시아 52만, 속초·설악산 56만, 하이원 61만, 강릉 63만, 경주(서울 출발) 63만. 나머지는 그대로.
// 약속: 화면 값 = 서버가 청구하는 값. 일정에 붙는 값은 들르는 곳의 좌표로만 정한다(plan-tour-card.js).
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { dayTourCardKey } from '@/components/charter/dayTourCard';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';
import { computeComboPriceKRW, DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { calculateQuote } from '@/hooks/useQuoteCalculator';
import { dayCharter, dayStart, planCharter } from '@/pages/PlanDetailPage/lib/planCharter';
import { buildCharterCTAUrl } from '@/pages/PlanDetailPage/lib/charterCtaPrefill';
import { dayTourVisibleForOrigin } from '@/components/charter/destinationOrigins';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { TOUR_CARD_SET, isOldTourCardOrder } from '../../api/_shared/day-tour-cards.js';
import { TOUR_AREAS, planDayTourCard } from '../../api/_shared/plan-tour-card.js';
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

describe('카드 값과 적은 곳의 값 모두 서버가 같은 값을 청구한다', () => {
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

  it('주소로 적은 곳은 전처럼 거리 공식이고 서버도 그 값을 청구한다', () => {
    for (const [name, address, destKey] of [
      ['속초관광수산시장', '강원 속초시 중앙로147번길 12', 'SOKCHO'], ['경포대', '강원특별자치도 강릉시 경포로 365', 'GANGNEUNG'],
      ['하회마을', '경북 안동시 풍천면', 'ANDONG'],
    ]) for (const vehicle of VEHICLES) {
      const text = state({ ...typed(name, address), vehicle });
      expect(dayTourCardKey(text), name).toBeNull();
      const paid = resolveProductType(text);
      expect(paid, name).toMatchObject({ productType: 'tour_hourly', payable: true, destKey });
      expect(server({ productType: 'tour_hourly', originKey: paid.originKey, destKey, vehicle }), name).toBe(paid.priceKRW);
    }
  });

  it('여러 날 차터와 도시 간 이동은 당일 투어 카드를 안 본다', () => {
    for (const service of ['multi_day', 'transfer', 'airport_transfer'] as const) expect(dayTourCardKey(state({ service, destinationKey: 'sokcho-day' }))).toBeNull();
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

describe('값이 바뀌기 전에 열어 둔 화면과 장바구니', () => {
  it('뜻이 달라진 코드와 없어진 묶음 코드는 옛 값으로 안 팔고, 새로 담은 줄은 산다', () => {
    for (const productType of ['charter_seoul_suburb', 'charter_gyeongju', 'charter_gangwon', 'charter_ski']) {
      const booking = { productType, passengers: 2, durationDays: 1, pickupTime: '09:00' };
      expect(isOldTourCardOrder({ productType }), productType).toBe(true);
      expect(computeCartTotalKrw(spec, [{ booking }], {})).toEqual({ ok: false, code: 'OLD_TOUR_CARD', productType });
    }
    for (const productType of ['charter_seoul_suburb', 'charter_gyeongju']) {
      const booking = { productType, passengers: 2, durationDays: 1, pickupTime: '09:00', tourCards: TOUR_CARD_SET };
      expect(computeCartTotalKrw(spec, [{ booking }], {})).toMatchObject({ ok: true });
    }
    for (const productType of ['charter_danyang', 'charter_seoul_city', 'charter_gyeongju_seoul', 'airport_seoul_central', 'charter_multiday', 'tour_hourly']) expect(isOldTourCardOrder({ productType }), productType).toBe(false);
    for (const [origin, destinationKey] of [['SEL_METRO', 'seoul-suburb'], ['PUS', 'gyeongju-jeonju']]) {
      const s = state({ origin, destinationKey });
      expect(buildCharterCartItem(s, resolveProductType(s))!.booking.tourCards).toBe(TOUR_CARD_SET);
    }
  });
});

describe('직접 넣은 출발지는 좌표로 본다', () => {
  it.each([
    ['해운대 호텔', 35.1601, 129.1603, 'gyeongju-jeonju', 'gyeongju-day'],
    ['김해 호텔', 35.2285, 128.889, 'busan-day', 'seoul-city'],
    ['명동 호텔', 37.5636, 126.985, 'gyeongju-day', 'gyeongju-jeonju'],
    ['수원 호텔', 37.2636, 127.0286, 'dmz', 'busan-day'],
  ])('%s 는 그 권역 카드만 살 수 있다', (_name, originLat, originLng, own, other) => {
    const at = { origin: 'CUSTOM', originLat, originLng } as const;
    expect(resolveProductType(state({ ...at, destinationKey: own }))).toMatchObject({ payable: true, priceKRW: DAILY_TOUR_PRICES[own].priceKRW + CAPTAIN.staria });
    const wrong = state({ ...at, destinationKey: other });
    expect(dayTourVisibleForOrigin(other, 'CUSTOM', { lat: originLat, lng: originLng })).toBe(false);
    expect(resolveProductType(wrong)).toMatchObject({ payable: false, productType: null });
    expect(calculateQuote(wrong)!.needsCustomQuote).toBe(true);
  });

  it('두 곳 다 먼 출발지와 좌표를 모르는 출발지는 전처럼 카드를 다 보여 주고 판다', () => {
    for (const at of [{ originLat: 36.3504, originLng: 127.3845 }, {}]) for (const destinationKey of Object.keys(DAILY_TOUR_PRICES)) {
      expect(resolveProductType(state({ origin: 'CUSTOM', ...at, destinationKey })), destinationKey).toMatchObject({ payable: true });
    }
  });
});

// [위도, 경도]
const P = {
  명동호텔: [37.5636, 126.985], 경복궁: [37.5796, 126.977], 홍대: [37.5563, 126.9236], 남이섬: [37.7915, 127.5251], 쁘띠프랑스: [37.7148, 127.4905],
  아침고요수목원: [37.7439, 127.3527], 강촌레일파크: [37.8183, 127.7142], 수원화성: [37.2866, 127.0119], 임진각: [37.8918, 126.7437], 파주아울렛: [37.769, 126.696],
  도담삼봉: [37.0003, 128.3443], 구인사: [37.0339, 128.4866], 춘천닭갈비골목: [37.8799, 127.7282], 설악산: [38.1735, 128.4885], 낙산사: [38.1246, 128.628],
  속초시장: [38.204, 128.5898], 안목해변: [37.7714, 128.9487], 주문진: [37.905, 128.82], 정동진: [37.6914, 129.0339], 용평: [37.6447, 128.6811], 양떼목장: [37.6886, 128.7527],
  월정사: [37.7311, 128.5894], 하이원: [37.2073, 128.8375], 비발디파크: [37.6453, 127.682], 불국사: [35.7903, 129.3319], 첨성대: [35.8347, 129.2191], 전주한옥마을: [35.8147, 127.1526],
  해운대호텔: [35.1601, 129.1603], 부산역: [35.1151, 129.0415], 자갈치: [35.0967, 129.0306], 감천: [35.0975, 129.0106], 용궁사: [35.1884, 129.2233],
  인천공항1: [37.4494, 126.4505], 인천공항2: [37.4684, 126.4332], 김포공항: [37.5587, 126.7905], 김해공항: [35.1795, 128.9381],
  인천차이나타운: [37.4759, 126.6178], 송도: [37.3925, 126.6395], 공항옆호텔: [37.4395, 126.4568], 김포아울렛: [37.601, 126.787], 에버랜드: [37.2939, 127.2026], 과천대공원: [37.4275, 127.017], 대구: [35.8714, 128.6014], 제주: [33.499, 126.531],
} as Record<string, [number, number]>;
const at = (name: string, over: Record<string, unknown> = {}) => ({ name, lat: P[name] ? P[name][0] : null, lng: P[name] ? P[name][1] : null, ...over });
const plan = (days: unknown[], region = 'Seoul') => ({ input: { regions: [region] }, itinerary: { days } }) as never;

describe('일정에 붙는 값은 좌표로만 정한다', () => {
  it.each([
    [['명동호텔', '경복궁', '홍대', '명동호텔'], 'seoul-city'],
    [['명동호텔', '남이섬', '쁘띠프랑스', '아침고요수목원', '명동호텔'], 'seoul-suburb'], // Astra a0a3ccba 3번: 호텔이 들어가면 서울 시내 값이 됐다
    [['명동호텔', '남이섬', '강촌레일파크', '명동호텔'], 'seoul-suburb'],
    [['명동호텔', '수원화성', '명동호텔'], 'seoul-suburb'],
    [['명동호텔', '임진각', '파주아울렛', '명동호텔'], 'dmz'],
    [['명동호텔', '도담삼봉', '구인사', '명동호텔'], 'danyang-day'],
    [['명동호텔', '춘천닭갈비골목', '명동호텔'], 'chuncheon-day'],
    [['명동호텔', '설악산', '속초시장', '낙산사', '명동호텔'], 'sokcho-day'],
    [['명동호텔', '주문진', '안목해변', '정동진', '명동호텔'], 'gangneung-day'],
    [['명동호텔', '용평', '양떼목장', '월정사', '명동호텔'], 'yongpyong-day'],
    [['명동호텔', '하이원', '명동호텔'], 'high1-day'],
    [['명동호텔', '비발디파크', '명동호텔'], 'vivaldi-day'],
    [['명동호텔', '불국사', '첨성대', '명동호텔'], 'gyeongju-day'],
    [['명동호텔', '전주한옥마을', '명동호텔'], 'jeonju-day'],
    [['인천공항1', '경복궁', '명동호텔'], 'seoul-city'],
    [['명동호텔', '경복궁', '인천공항2'], 'seoul-city'],
    [['김포공항', '남이섬', '명동호텔'], 'seoul-suburb'],
    [['해운대호텔', '자갈치', '감천', '용궁사', '부산역'], 'busan-day'],
    [['김해공항', '자갈치', '해운대호텔'], 'busan-day'],
    [['부산역', '전주한옥마을', '부산역'], 'gyeongju-jeonju'],
    [['해운대호텔', '불국사', '해운대호텔'], 'gyeongju-jeonju'],
    // 값을 말하지 않는 날
    [['명동호텔', '남이섬', '춘천닭갈비골목', '명동호텔'], null], // 두 카드
    [['명동호텔', '속초시장', '안목해변', '명동호텔'], null],
    [['명동호텔', '인천차이나타운', '송도', '명동호텔'], null], // Astra a0a3ccba 4번: 인천 관광지는 공항이 아니다
    [['공항옆호텔', '경복궁'], null],
    [['명동호텔', '김포아울렛'], null],
    [['명동호텔', '경복궁', '좌표없는곳', '명동호텔'], null],
    [['좌표없는곳', '경복궁'], null],
    [['명동호텔', '에버랜드'], null],
    [['명동호텔', '경복궁', '과천대공원'], null],
    [['명동호텔', '부산역', '해운대호텔'], null],
    [['해운대호텔', '설악산'], null],
    [['첨성대', '불국사'], null], [['대구', '대구'], null], [['제주'], null], [[], null],
  ] as Array<[string[], string | null]>)('%j → %s', (stops, key) => {
    const day = { stops: stops.map((name) => at(name)) };
    expect(dayCharter(day as never)?.key || null).toBe(key);
    expect(planCharter([day] as never)?.key || null).toBe(key);
    expect(resolvePlanInquiryQuote(plan([day]), spec)).toMatchObject(key ? { ok: true, tourKey: key, day: 1, amountKRW: DAILY_TOUR_PRICES[key].priceKRW } : { ok: false, code: 'NO_CHARTER_RECOMMENDATION' });
  });

  it('이름·주소·도시 글은 값에 아무 영향이 없다', () => {
    for (const text of [
      { name: '춘천닭갈비 명동점' }, { name: '시흥 한라비발디' }, { name: 'Busan Restaurant', address: '부산 서면' },
      { address: '明洞, ソウル特別市, 韓国' }, { address: '明洞, 首尔特别市, 韩国' }, // Astra a0a3ccba 5번: 서울이 둘째 칸이면 부산 값이 됐다
      { name: '', address: '' },
    ]) {
      const day = { city: 'Busan', stops: [at('명동호텔', text), at('경복궁', text)] };
      expect(dayCharter(day as never)!.key).toBe('seoul-city');
    }
  });

  it('숙소가 목록에 없는 일정은 경로 계산이 적어 둔 숙소 좌표에서 떠난다', () => {
    const nami = { stops: [at('남이섬'), at('쁘띠프랑스')] };
    expect(dayCharter(nami as never)).toBeNull();
    expect(dayCharter({ ...nami, lodging_to_first: { anchor_lat: P.명동호텔[0], anchor_lng: P.명동호텔[1] } } as never)!.key).toBe('seoul-suburb');
    expect(dayCharter({ ...nami, lodging_to_first: { anchor_lat: P.대구[0], anchor_lng: P.대구[1] } } as never)).toBeNull();
  });

  it('여러 날 일정은 처음 떠난 구역의 가장 비싼 하루와 그날 번호를 말하고, 애매한 날은 건너뛴다', () => {
    const day = (...stops: string[]) => ({ stops: stops.map((name) => at(name)) });
    const seoulBusan = [day('명동호텔', '경복궁'), day('명동호텔', '부산역'), day('해운대호텔', '자갈치')];
    expect(planCharter(seoulBusan as never)).toMatchObject({ key: 'seoul-city', day: 1 });
    expect(planCharter([day('명동호텔', '좌표없는곳'), day('명동호텔', '경복궁'), day('명동호텔', '설악산')] as never)).toMatchObject({ key: 'sokcho-day', day: 3 });
    expect(planCharter([day('명동호텔', '에버랜드')] as never)).toBeNull();
    expect(planCharter([] as never)).toBeNull();
  });

  it('카드 구역은 서로, 그리고 떠나는 구역과 겹치지 않는다', () => {
    const point = ([lat, lng, km]: number[], turn: number) => ({
      lat: lat + (km * 0.999 * Math.sin(turn)) / 111.2, lng: lng + (km * 0.999 * Math.cos(turn)) / (111.2 * Math.cos((lat * Math.PI) / 180)),
    });
    const home = { seoul: P.명동호텔, busan: P.해운대호텔 };
    for (const [start, area] of Object.entries(TOUR_AREAS)) {
      const from = { lat: home[start as 'seoul'][0], lng: home[start as 'seoul'][1] };
      for (const [key, circles] of Object.entries(area.cards)) for (const circle of circles) {
        for (const spot of [{ lat: circle[0], lng: circle[1] }, ...Array.from({ length: 72 }, (_, i) => point(circle, (i * Math.PI) / 36))]) {
          const found = Object.keys(area.cards).filter((other) => planDayTourCard({ stops: [from, spot] }) === other);
          expect(found, `${key} ${spot.lat},${spot.lng}`).toEqual([key]);
          for (const other of Object.keys(area.cards).filter((k) => k !== key)) {
            for (const [lat, lng, km] of area.cards[other as never] as number[][]) {
              expect(Math.hypot((spot.lat - lat) * 111.2, (spot.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180)), `${key} / ${other}`).toBeGreaterThan(km);
            }
          }
        }
      }
    }
  });

  it('비교 카드와 차터 링크도 같은 카드를 쓴다 — 확실하지 않으면 카드를 미리 고르지 않는다', () => {
    const go = (stops: string[]) => {
      const day = { day: 2, city: 'Seoul', stops: stops.map((name) => at(name)) } as never;
      const card = dayCharter(day);
      return new URL(buildCharterCTAUrl({ day, detectedTourType: card && card.key, start: dayStart(day), featureEnabled: true }).url, 'https://x.test').searchParams;
    };
    expect(go(['명동호텔', '남이섬']).get('destinationKey')).toBe('seoul-suburb');
    expect(go(['명동호텔', '송도']).get('destinationKey')).toBeNull();
    expect(go(['해운대호텔', '불국사']).get('origin')).toBe('BUS_METRO');
    expect(go(['해운대호텔', '설악산']).get('origin')).toBe('BUS_METRO');
  });
});
