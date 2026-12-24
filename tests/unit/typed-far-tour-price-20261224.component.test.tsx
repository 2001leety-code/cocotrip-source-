// @vitest-environment jsdom
/**
 * 서울에서 떠나는 먼 곳 여섯 곳은 카드를 누르든 주소로 적든 같은 값이다 (운영자 2026-12-23).
 * 전: 주소로 적은 속초 ₩684,475, 카드 ₩560,000. 보이는 값 = 서버가 청구하는 값도 같이 본다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { FAR_TOUR_AREAS, dayTourCardKey } from '@/components/charter/dayTourCard';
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
};
const VEHICLES = ['staria', 'staria_9', 'sprinter'] as const;
const ORIGINS: Record<string, Partial<WizardState>> = {
  인천공항: { origin: 'ICN' }, 김포공항: { origin: 'GMP' }, 서울: { origin: 'SEL_METRO' },
  명동호텔: { origin: 'CUSTOM', originCustom: '서울 중구 명동길 1', originLat: 37.5636, originLng: 126.985 },
  수원호텔: { origin: 'CUSTOM', originCustom: '경기 수원시 팔달구 1', originLat: 37.2636, originLng: 127.0286 },
};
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
];

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('주소로 적은 먼 곳 = 카드', () => {
  it.each(PLACES)('%s: 모든 서울 쪽 출발지와 세 차종에서 카드, 화면, 서버 값이 같다', (card, place) => {
    for (const [from, origin] of Object.entries(ORIGINS)) for (const vehicle of VEHICLES) for (const extra of [{}, { pickupTime: '19:00', options: { licensedGuide: true } }] as Partial<WizardState>[]) {
      const state = trip({ ...place, ...origin, vehicle, ...extra });
      const pressed = trip({ destinationKey: card, ...origin, vehicle, ...extra });
      const label = `${place.destName} ${from} ${vehicle}`;
      const paid = resolveProductType(state);
      expect(paid, label).toEqual(resolveProductType(pressed));
      expect(paid.payable, label).toBe(true);
      expect(shown(state)!.subtotalKRW, label).toBe(paid.priceKRW);
      expect(shown(state)!.needsCustomQuote, label).toBe(false);
      expect(server(state), label).toBe(paid.priceKRW);
      if (vehicle !== 'staria' && !extra.pickupTime) expect(paid.priceKRW, label).toBe(FINAL[card] * (vehicle === 'sprinter' ? 2 : 1));
    }
  });

  it('장바구니도 같은 값이고, 담은 줄의 번호에 주소가 안 들어간다', () => {
    for (const [card, place] of PLACES) {
      const state = trip(place);
      const line = buildCharterCartItem(state, resolveProductType(state))!;
      expect(line.priceKRW).toBe(FINAL[card]);
      expect(computeCartTotalKrw(SPEC, [{ booking: line.booking }], { tourHourlyEnabled: true })).toMatchObject({ ok: true, totalKRW: FINAL[card] });
      expect(line.id).not.toContain(state.destinationCustom);
    }
  });

  it('예약 마감도 카드와 같다(화면과 서버가 같은 상품으로 본다)', () => {
    expect(getCutoffHours(resolveProductType(trip(PLACES[0][1])).productType)).toBe(getCutoffHours('charter_sokcho'));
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

  it('입장료 어림도 카드와 같은 기준이다', () => {
    for (const [card, place] of PLACES) expect(shown(trip(place))!.estimatedAttractionsKRW, card).toBe(shown(trip({ destinationKey: card }))!.estimatedAttractionsKRW);
  });
});

describe('바뀌지 않는 것', () => {
  it.each([
    ['서울의 속초식당', typed('속초식당', '서울 중구 명동길 1', 37.5636, 126.985)],
    ['부산의 경주식당', typed('경주식당', '부산 해운대구 우동', 35.16, 129.16)],
    ['안동', typed('하회마을', '경상북도 안동시 풍천면', 36.5389, 128.518)],
    ['전주', typed('전주한옥마을', '전북특별자치도 전주시 완산구', 35.8147, 127.1526)],
    ['비발디파크', typed('비발디파크', '강원특별자치도 홍천군 서면', 37.6453, 127.682)],
    ['휘닉스파크', typed('휘닉스파크', '강원특별자치도 평창군 봉평면', 37.5822, 128.3246)],
    ['영월', typed('영월역', '강원특별자치도 영월군 영월읍', 37.18, 128.4757)],
    ['제천', typed('청풍호', '충청북도 제천시 청풍면', 37.0, 128.17)],
  ])('%s 는 카드 값이 아니다', (_name, place) => {
    expect(dayTourCardKey(trip(place))).toBeNull();
  });

  it('부산, 제주에서 떠나거나 출발지를 모르면 카드 값이 아니다', () => {
    for (const origin of [
      { origin: 'PUS' }, { origin: 'BUS_METRO' }, { origin: 'CJU' }, { origin: undefined }, { origin: 'CUSTOM' },
      { origin: 'CUSTOM', originLat: 35.1601, originLng: 129.1603 }, { origin: 'CUSTOM', originLat: 36.3504, originLng: 127.3845 },
    ] as Partial<WizardState>[]) expect(dayTourCardKey(trip({ ...PLACES[7][1], ...origin }))).toBeNull();
  });

  it('여러 날 차터, 도시 이동, 공항 픽업은 카드를 안 본다', () => {
    for (const service of ['multi_day', 'transfer', 'airport_transfer'] as const) expect(dayTourCardKey(trip({ ...PLACES[0][1], service }))).toBeNull();
  });

  it('고치기 전에 열어 둔 화면은 그 화면에 보인 값 그대로 청구된다', () => {
    expect(resolveLineItemKrw(SPEC, { productType: 'tour_hourly', originKey: 'SEL_METRO', destKey: 'SOKCHO', vehicle: 'staria_9', passengers: 2, durationDays: 1, options: {}, pickupTime: '09:00' }, { tourHourlyEnabled: true })).toBe(684_475);
  });

  it('카드 구역은 서로 겹치지 않고 모두 파는 카드다', () => {
    const all = Object.entries(FAR_TOUR_AREAS).flatMap(([card, areas]) => areas.map((area) => ({ card, area })));
    expect(Object.keys(FAR_TOUR_AREAS).sort()).toEqual(Object.keys(FINAL).sort());
    for (const a of all) {
      expect(DAILY_TOUR_PRICES[a.card].priceKRW).toBe(FINAL[a.card]);
      for (const b of all) {
        if (a.card === b.card) continue;
        const km = Math.hypot((a.area[0] - b.area[0]) * 111.2, (a.area[1] - b.area[1]) * 111.2 * Math.cos((a.area[0] * Math.PI) / 180));
        expect(km, `${a.card} / ${b.card}`).toBeGreaterThan(a.area[2] + b.area[2]);
      }
    }
  });
});
