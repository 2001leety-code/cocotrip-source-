// @vitest-environment jsdom
/**
 * 카드가 있는 곳은 카드를 누르든 주소로 적든 같은 값이다 (운영자 2026-12-23). 보이는 값 = 서버가 청구하는 값도 같이 본다.
 * 전: 주소로 적은 속초 ₩684,475, 카드 ₩560,000 / 김해공항 → 해운대 ₩110,000, 카드 ₩450,000 (2026-12-24 실제 사이트).
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { TOUR_AREAS, dayTourCardKey } from '@/components/charter/dayTourCard';
import { DAY_TOUR_ORIGINS, dayTourOrigin } from '@/components/charter/destinationOrigins';
import { isClosedDay } from '../../api/_shared/closed-days.js';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { Step3Destination } from '@/components/charter/Step3Destination';
import { Step6Quote } from '@/components/charter/Step6Quote';
import type { WizardState } from '@/components/charter/types';
import { getCutoffHours } from '@/lib/bookingCutoff';
import { computeCartTotalKrw, resolveLineItemKrw } from '../../api/_shared/resolve-line-item.js';

const SPEC = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf-8'));
const FINAL: Record<string, number> = {
  'danyang-day': 480_000, 'yongpyong-day': 520_000, 'sokcho-day': 560_000, 'high1-day': 610_000, 'gangneung-day': 630_000, 'gyeongju-day': 630_000,
  'seoul-city': 350_000, 'seoul-suburb': 343_200, 'dmz': 343_200, 'chuncheon-day': 436_800, 'vivaldi-day': 416_000, 'jeonju-day': 600_000,
  'busan-day': 450_000, 'gyeongju-jeonju': 600_000,
};
const VEHICLES = ['staria', 'staria_9', 'sprinter'] as const;
const ORIGINS: Record<string, Partial<WizardState>> = {
  인천공항: { origin: 'ICN' }, 김포공항: { origin: 'GMP' }, 서울: { origin: 'SEL_METRO' },
  명동호텔: { origin: 'CUSTOM', originCustom: '서울 중구 명동길 1', originLat: 37.5636, originLng: 126.985 },
  수원호텔: { origin: 'CUSTOM', originCustom: '경기 수원시 팔달구 1', originLat: 37.2636, originLng: 127.0286 },
};
/** 부산 카드가 보이는 출발지. */
const BUSAN_SIDE: Record<string, Partial<WizardState>> = {
  김해공항: { origin: 'PUS' }, 부산: { origin: 'BUS_METRO' },
  해운대호텔: { origin: 'CUSTOM', originCustom: '부산 해운대구 1', originLat: 35.1587, originLng: 129.1604 },
  김해호텔: { origin: 'CUSTOM', originCustom: '경남 김해시 1', originLat: 35.2285, originLng: 128.8894 },
};
const sideOf = (card: string) => (DAY_TOUR_ORIGINS[card].includes('PUS') ? BUSAN_SIDE : ORIGINS);
const trip = (over: Partial<WizardState>): WizardState => ({
  service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria_9', paxCount: 2, startDate: '2027-01-15', pickupTime: '09:00', options: {}, ...over,
}) as WizardState;
/** 3단계 주소 검색이 채우는 칸 그대로(Step3Destination onChange). korean = 번역된 주소의 한글 원문. */
const typed = (name: string, address: string, destLat: number, destLng: number, korean = ''): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(name) || normalizeDestinationToMatrixKey(address) || normalizeDestinationToMatrixKey(korean) || undefined;
  return { destinationKey: matched, destinationCustom: address || name, destinationCustomMatched: matched, destName: name, destAddress: address, destLat, destLng };
};
const shown = (state: WizardState) => renderHook(() => useQuoteCalculator(state)).result.current.quote;
const server = (state: WizardState) => {
  const paid = resolveProductType(state);
  return resolveLineItemKrw(SPEC, { productType: paid.productType, passengers: 2, durationDays: 1, vehicle: state.vehicle, options: state.options, pickupTime: state.pickupTime, originKey: paid.originKey, destKey: paid.destKey }, { tourHourlyEnabled: true });
};

const PLACES: Array<[string, Partial<WizardState>]> = [
  ['sokcho-day', typed('속초관광수산시장', '강원특별자치도 속초시 중앙로147번길 12', 38.2049, 128.5905)],
  ['sokcho-day', typed('설악산국립공원', '강원특별자치도 속초시 설악산로 833', 38.1735, 128.4885)],
  ['sokcho-day', typed('Seoraksan National Park', '833, Seoraksan-ro, Sokcho-si, Gangwon-do', 38.1735, 128.4885)],
  ['sokcho-day', typed('ある店', '韓国 江原特別自治道 束草市', 38.207, 128.59, '강원특별자치도 속초시 중앙로 1')],
  ['gangneung-day', typed('경포해변', '강원특별자치도 강릉시 창해로 514', 37.8056, 128.9086)],
  ['gangneung-day', typed('정동진역', '강원특별자치도 강릉시 강동면 정동역길 17', 37.6914, 129.0339)],
  ['gangneung-day', typed('옥계해변', '강원특별자치도 강릉시 옥계면 금진리', 37.63, 129.05)],
  ['gyeongju-day', typed('불국사', '경상북도 경주시 불국로 385', 35.7903, 129.3319)],
  ['gyeongju-day', typed('감포항', '경상북도 경주시 감포읍 감포리', 35.806, 129.503)],
  ['gyeongju-day', typed('Hilton', '庆尚北道 庆州市 普门路', 35.843, 129.283)],
  ['yongpyong-day', typed('용평리조트', '강원특별자치도 평창군 대관령면 올림픽로 715', 37.6447, 128.6811)],
  ['yongpyong-day', typed('알펜시아리조트', '강원특별자치도 평창군 대관령면 솔봉로 325', 37.6573, 128.673)],
  ['high1-day', typed('하이원리조트', '강원특별자치도 정선군 고한읍 하이원길 500', 37.2073, 128.8375)],
  ['high1-day', typed('강원랜드', '강원특별자치도 정선군 사북읍 하이원길 265', 37.2089, 128.8316)],
  ['danyang-day', typed('도담삼봉', '충청북도 단양군 매포읍 삼봉로 644', 37.0003, 128.3443)],
  ['danyang-day', typed('사인암', '충청북도 단양군 대강면 사인암리', 36.894, 128.345)],
  ['busan-day', typed('Haeundae Beach', 'Haeundae-gu, Busan', 35.1587, 129.1604)],
  ['busan-day', typed('자갈치시장', '부산 중구 자갈치해안로 52', 35.0966, 129.0306)],
  ['busan-day', typed('다대포해수욕장', '부산 사하구 다대동', 35.0466, 128.9663)],
  ['busan-day', typed('기장시장', '부산 기장군 기장읍', 35.2445, 129.2222)],
  ['busan-day', typed('ある店', '韓国 釜山広域市', 35.1587, 129.1604)],
  ['gyeongju-jeonju', typed('불국사', '경상북도 경주시 불국로 385', 35.7903, 129.3319)],
  ['gyeongju-jeonju', typed('전주한옥마을', '전북특별자치도 전주시 완산구', 35.8147, 127.1526)],
  ['jeonju-day', typed('전주한옥마을', '전북특별자치도 전주시 완산구', 35.8147, 127.1526)],
  ['seoul-city', typed('경복궁', '서울 종로구 사직로 161', 37.5796, 126.977)],
  ['seoul-city', typed('코엑스', '서울 강남구 영동대로 513', 37.5126, 127.0588)],
  ['seoul-city', typed('속초식당', '서울 중구 명동길 1', 37.5636, 126.985)],
  ['seoul-suburb', typed('남이섬', '강원특별자치도 춘천시 남산면 남이섬길 1', 37.7917, 127.5251)],
  ['seoul-suburb', typed('쁘띠프랑스', '경기 가평군 청평면 호반로 1063', 37.7151, 127.4905)],
  ['seoul-suburb', typed('아침고요수목원', '경기 가평군 상면 수목원로 432', 37.7437, 127.3526)],
  ['seoul-suburb', typed('수원화성', '경기 수원시 장안구 영화동', 37.2871, 127.0119)],
  ['seoul-suburb', typed('알파카월드', '강원특별자치도 홍천군 화촌면 덕밭재길 146-155', 37.8276, 127.8837)],
  ['seoul-suburb', typed('신세계 파주 프리미엄 아울렛', '경기 파주시 탄현면 필승로 200', 37.7693, 126.6963)],
  ['dmz', typed('임진각', '경기 파주시 문산읍 임진각로 148-40', 37.8895, 126.7404)],
  ['dmz', typed('오두산통일전망대', '경기 파주시 탄현면 필승로 369', 37.7733, 126.6767)],
  ['chuncheon-day', typed('소양강스카이워크', '강원특별자치도 춘천시 영서로 2663', 37.8936, 127.7236)],
  ['vivaldi-day', typed('비발디파크', '강원특별자치도 홍천군 서면', 37.6453, 127.682)],
];

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('주소로 적은 곳 = 카드', () => {
  it.each(PLACES)('%s: 그 카드가 보이는 모든 출발지와 세 차종에서 카드, 화면, 서버 값이 같다', (card, place) => {
    for (const [from, origin] of Object.entries(sideOf(card))) for (const vehicle of VEHICLES) for (const extra of [{}, { pickupTime: '19:00', options: { licensedGuide: true } }] as Partial<WizardState>[]) {
      const state = trip({ ...place, ...origin, vehicle, ...extra });
      const pressed = trip({ destinationKey: card, ...origin, vehicle, ...extra });
      const label = `${place.destName} ${from} ${vehicle}`;
      const paid = resolveProductType(state);
      expect(paid, label).toEqual(resolveProductType(pressed));
      expect(paid.payable, label).toBe(true);
      expect(shown(state)!.subtotalKRW, label).toBe(paid.priceKRW);
      expect(shown(state)!.needsCustomQuote, label).toBe(false);
      expect(server(state), label).toBe(paid.priceKRW);
      if (vehicle !== 'staria' && !extra.pickupTime) expect(paid.priceKRW, label).toBe(vehicle === 'sprinter' && card === 'seoul-city' ? 600_000 : FINAL[card] * (vehicle === 'sprinter' ? 2 : 1));
    }
  });

  it('장바구니도 같은 값이고, 담은 줄의 번호에 주소가 안 들어간다', () => {
    for (const [card, place] of PLACES) {
      const state = trip({ ...place, ...Object.values(sideOf(card))[0] });
      const line = buildCharterCartItem(state, resolveProductType(state))!;
      expect(line.priceKRW).toBe(FINAL[card]);
      expect(computeCartTotalKrw(SPEC, [{ booking: line.booking }], { tourHourlyEnabled: true })).toMatchObject({ ok: true, totalKRW: FINAL[card] });
      expect(line.id).not.toContain(state.destinationCustom);
    }
  });

  it('예약 마감도 카드와 같다(화면과 서버가 같은 상품으로 본다)', () => {
    expect(getCutoffHours(resolveProductType(trip(PLACES[0][1])).productType)).toBe(getCutoffHours('charter_sokcho'));
  });

  it('쉬는 날도 카드와 같다: 주소로 적은 임진각은 월요일에 막히고, 아울렛만 가면 안 막힌다', () => {
    const at = (name: string) => resolveProductType(trip(PLACES.find(([, place]) => place.destName === name)![1])).productType;
    expect(isClosedDay(at('임진각'), '2027-01-18')).toBe(true);
    expect(isClosedDay(at('신세계 파주 프리미엄 아울렛'), '2027-01-18')).toBe(false);
  });

  it('3단계: 거리표에 없는 단양도 카드 이름으로 알려 준다 — 값이 나오는데 따로 문의하라고 하지 않는다', () => {
    render(<Step3Destination state={trip(PLACES[14][1])} patch={() => {}} language="en" />);
    expect(screen.queryByText(/Not in our route matrix/)).toBeNull();
    expect(screen.getByText(/Matrix matched: Danyang Day Tour/)).toBeTruthy();
  });

  it('6단계: 카드 값이 보이고 시간제 영수증은 안 나온다', () => {
    const state = trip(PLACES[0][1]);
    render(<Step6Quote quote={shown(state)} state={state} language="ko" />);
    expect(screen.getAllByText('₩560,000').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('684,475');
  });
});

describe('자리로 정한다', () => {
  it('같은 알펜시아는 이름이나 주소에 어느 도시가 읽히든 용평 카드다', () => {
    for (const destinationCustomMatched of ['PYEONGCHANG', 'GANGNEUNG', 'SOKCHO', undefined]) {
      const state = trip({ destinationCustom: 'Alpensia', destName: 'Alpensia', destinationKey: destinationCustomMatched, destinationCustomMatched, destLat: 37.6573, destLng: 128.673 });
      expect(dayTourCardKey(state)).toBe('yongpyong-day');
      expect(resolveProductType(state).priceKRW).toBe(520_000);
    }
  });

  it('가평과 춘천 사이는 이름이 어느 도시로 읽히든 가까운 쪽 한 값이다', () => {
    const at = (destinationCustomMatched: string) => dayTourCardKey(trip({ destinationCustom: 'x', destinationCustomMatched, destLat: 37.805, destLng: 127.63 }));
    expect([at('CHUNCHEON'), at('GAPYEONG')]).toEqual(['chuncheon-day', 'chuncheon-day']);
  });

  it('입장료 어림도 카드와 같은 기준이다', () => {
    for (const [card, place] of PLACES) for (const origin of Object.values(sideOf(card))) expect(shown(trip({ ...place, ...origin }))!.estimatedAttractionsKRW, card).toBe(shown(trip({ ...origin, destinationKey: card }))!.estimatedAttractionsKRW);
  });
});

describe('주소로 넣은 출발지에서 고르는 카드 (Astra 2026-12-24: 해운대 호텔에서 서울 출발 경주 카드 63만 원이 골라졌다)', () => {
  const cards = (origin: Partial<WizardState>) => {
    const { container, unmount } = render(<Step3Destination state={trip(origin)} patch={() => {}} language="ko" />);
    const keys = [...container.querySelectorAll('[data-testid="charter-destination-card"]')].map((el) => el.getAttribute('data-destination-key')!);
    unmount();
    return keys.sort();
  };

  it('호텔 주소에서도 공항·시내 출발과 같은 카드만 보인다', () => {
    for (const origin of Object.values(BUSAN_SIDE)) expect(cards(origin)).toEqual(['busan-day', 'gyeongju-jeonju']);
    for (const origin of Object.values(ORIGINS)) expect(cards(origin)).toEqual(cards({ origin: 'ICN' }));
  });

  it('보이는 카드와 주소로 적은 곳이 같은 상품, 같은 값이다', () => {
    for (const [card, place] of PLACES) for (const origin of [...Object.values(ORIGINS), ...Object.values(BUSAN_SIDE)]) {
      const typedKey = dayTourCardKey(trip({ ...place, ...origin }));
      if (typedKey) expect(cards(origin), `${card} ${place.destName}`).toContain(typedKey);
    }
    const hotel = BUSAN_SIDE.해운대호텔;
    const bulguksa = PLACES.find(([card]) => card === 'gyeongju-jeonju')![1];
    expect(resolveProductType(trip({ ...bulguksa, ...hotel }))).toEqual(resolveProductType(trip({ destinationKey: 'gyeongju-jeonju', ...hotel })));
  });

  it('출발지를 바꿔 그쪽에서 안 파는 카드가 남으면 값도 결제도 없고, 3단계가 지워 다시 고르게 한다', () => {
    for (const [destinationKey, origin] of [['gyeongju-day', BUSAN_SIDE.해운대호텔], ['gyeongju-day', BUSAN_SIDE.김해공항], ['busan-day', ORIGINS.명동호텔]] as const) {
      const state = trip({ destinationKey, ...origin });
      expect(resolveProductType(state)).toMatchObject({ payable: false, productType: null });
      expect(shown(state)?.subtotalKRW || 0).toBe(0);
      const patch = vi.fn();
      render(<Step3Destination state={state} patch={patch} language="ko" />);
      expect(patch).toHaveBeenCalledWith({ destinationKey: undefined });
      cleanup();
    }
  });

  it('서울 쪽도 부산 쪽도 아닌 주소(대전, 울산)는 지금처럼 출발 권역을 적은 카드가 모두 보이고 고를 수 있다', () => {
    for (const [originLat, originLng] of [[36.3504, 127.3845], [35.5384, 129.3114]]) {
      const origin = { origin: 'CUSTOM', originLat, originLng } as Partial<WizardState>;
      expect(dayTourOrigin(trip(origin))).toBe('CUSTOM');
      expect(cards(origin)).toEqual(Object.keys(DAILY_TOUR_PRICES).sort());
      expect(resolveProductType(trip({ destinationKey: 'gyeongju-day', ...origin })).priceKRW).toBe(630_000);
    }
  });
});

describe('바뀌지 않는 것', () => {
  it.each([
    ['부산의 경주식당', typed('경주식당', '부산 해운대구 우동', 35.16, 129.16)],
    ['안동', typed('하회마을', '경상북도 안동시 풍천면', 36.5389, 128.518)],
    ['서울에서 부산', typed('해운대', '부산 해운대구', 35.1587, 129.1604)],
    ['인천 시내', typed('월미도', '인천 중구', 37.4738, 126.6217)],
    ['강화', typed('강화', '인천 강화군', 37.7469, 126.4878)],
    ['한국민속촌', typed('한국민속촌', '경기 용인시 기흥구', 37.2589, 127.1181)],
    ['에버랜드', typed('에버랜드', '경기 용인시 처인구', 37.2939, 127.2026)],
    ['군산', typed('군산', '전북특별자치도 군산시', 35.9676, 126.7369)],
    ['휘닉스파크', typed('휘닉스파크', '강원특별자치도 평창군 봉평면', 37.5822, 128.3246)],
    ['영월', typed('영월역', '강원특별자치도 영월군 영월읍', 37.18, 128.4757)],
    ['제천', typed('청풍호', '충청북도 제천시 청풍면', 37.0, 128.17)],
  ])('%s 는 카드 값이 아니다', (_name, place) => {
    expect(dayTourCardKey(trip(place))).toBeNull();
  });

  it('부산에서 떠나면 서울 카드가, 서울에서 떠나면 부산 카드가 안 붙는다', () => {
    for (const [card, place] of PLACES) {
      const other = sideOf(card) === ORIGINS ? BUSAN_SIDE : ORIGINS;
      for (const origin of Object.values(other)) expect(dayTourCardKey(trip({ ...place, ...origin })), `${card} ${place.destName}`).not.toBe(card);
    }
    for (const [lat, lng] of [[35.5384, 129.3114], [35.2285, 128.8894], [34.8806, 128.6211]]) for (const origin of Object.values(BUSAN_SIDE)) {
      expect(dayTourCardKey(trip({ destinationCustom: '울산, 김해, 거제', destLat: lat, destLng: lng, ...origin }))).toBeNull();
    }
  });

  it('제주, 대전에서 떠나거나 출발지를 모르면 카드 값이 아니다', () => {
    for (const origin of [
      { origin: 'CJU' }, { origin: undefined }, { origin: 'CUSTOM' }, { origin: 'CUSTOM', originLat: 36.3504, originLng: 127.3845 },
    ] as Partial<WizardState>[]) expect(dayTourCardKey(trip({ ...PLACES[7][1], ...origin }))).toBeNull();
  });

  it('여러 날 차터, 도시 이동, 공항 픽업은 카드를 안 본다', () => {
    for (const service of ['multi_day', 'transfer', 'airport_transfer'] as const) expect(dayTourCardKey(trip({ ...PLACES[0][1], service }))).toBeNull();
  });

  it('고치기 전에 열어 둔 화면은 그 화면에 보인 값 그대로 청구된다', () => {
    expect(resolveLineItemKrw(SPEC, { productType: 'tour_hourly', originKey: 'SEL_METRO', destKey: 'SOKCHO', vehicle: 'staria_9', passengers: 2, durationDays: 1, options: {}, pickupTime: '09:00' }, { tourHourlyEnabled: true })).toBe(684_475);
  });

  it('카드 구역은 같은 출발지에서 서로 겹치지 않고, 파는 카드마다 하나씩 있다', () => {
    const all = Object.entries(TOUR_AREAS).flatMap(([card, areas]) => areas.map((area) => ({ card, area })));
    expect(Object.keys(TOUR_AREAS).sort()).toEqual(Object.keys(FINAL).sort());
    expect(Object.keys(TOUR_AREAS).sort()).toEqual(Object.keys(DAY_TOUR_ORIGINS).sort());
    for (const a of all) {
      expect(DAILY_TOUR_PRICES[a.card].priceKRW).toBe(FINAL[a.card]);
      for (const b of all) {
        if (a.card === b.card || sideOf(a.card) !== sideOf(b.card)) continue;
        const km = Math.hypot((a.area[0] - b.area[0]) * 111.2, (a.area[1] - b.area[1]) * 111.2 * Math.cos((a.area[0] * Math.PI) / 180));
        expect(km, `${a.card} / ${b.card}`).toBeGreaterThan(a.area[2] + b.area[2]);
      }
    }
  });
});
