// @vitest-environment jsdom
/**
 * 차터 견적 화면(3~6단계의 "현재 견적"·예약 요약·결제 정보·아래쪽 막대)이 보여 주는 값 = 결제 금액 (P311).
 *
 * 2026-12-24 실제 사이트에서 본 것: 서울 출발 당일 투어에 속초를 주소로 적으면 화면은 ₩470,000, 결제 화면은 ₩684,475.
 * 화면은 옛 왕복 거리 공식(useQuoteCalculator), 결제는 시간제 투어 영수증(resolveProductType)으로 따로 세고 있었다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { AIRPORT_TRANSFER_PRICES, DISTANCE_MATRIX } from '@/data/charterPricing';
import { calculateQuote, useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { Step6Quote } from '@/components/charter/Step6Quote';
import type { WizardState } from '@/components/charter/types';
import { resolveTourCheckoutKrw } from '../../api/_shared/tour-price.js';

const SPEC = JSON.parse(readFileSync('api/_pricing_spec.json', 'utf-8'));
const KEYS = Object.keys(DISTANCE_MATRIX).map((pair) => pair.split('→')).filter((pair) => pair.length === 2);
const VEHICLES = ['staria', 'staria_9', 'sprinter'] as const;
const trip = (over: Partial<WizardState>): WizardState => ({
  service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria_9', paxCount: 2, startDate: '2027-01-15', pickupTime: '09:00', options: {}, ...over,
}) as WizardState;
/** 화면에 뜨는 값과 결제 값. */
const pair = (state: WizardState) => ({ shown: calculateQuote(state)?.subtotalKRW, charged: resolveProductType(state) });

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('바로 결제되는 여정은 화면 값과 결제 값이 같다', () => {
  for (const service of ['day_tour', 'transfer', 'multi_day', 'airport_transfer'] as const) {
    it(service, () => {
      const wrong: string[] = [];
      let payable = 0;
      // 거꾸로 적힌 구간도 본다. 도시 간 이동은 거꾸로면 거리를 잰 다음 같은 요금표를 읽으므로 여기서는 바로만.
      // 공항은 요금표 구역 이름으로 결제한다.
      const pairs = service === 'airport_transfer' ? Object.keys(AIRPORT_TRANSFER_PRICES).map((zone) => ['ICN', zone]) : KEYS;
      for (const [from, to] of pairs) for (const [origin, destinationKey] of service === 'transfer' || service === 'airport_transfer' ? [[from, to]] : [[from, to], [to, from]]) for (const vehicle of VEHICLES) {
        for (const extra of [{}, { pickupTime: '19:00', options: { licensedGuide: true } }] as Partial<WizardState>[]) {
          const state = trip({ service, origin, destinationKey, vehicle, ...(service === 'multi_day' ? { endDate: '2027-01-17' } : {}), ...extra } as Partial<WizardState>);
          const { shown, charged } = pair(state);
          if (!charged.payable) continue;
          payable += 1;
          if (shown !== charged.priceKRW) wrong.push(`${origin}→${destinationKey} ${vehicle}: ${shown} / ${charged.priceKRW}`);
        }
      }
      expect(payable).toBeGreaterThan(service === 'airport_transfer' ? 60 : 100);
      expect(wrong.length, wrong.slice(0, 8).join('\n')).toBe(0);
    });
  }
});

describe('카드가 없는 곳을 주소로 적은 당일 투어 — 안동 (2026-12-24 에는 속초로 봤다. 속초는 이제 카드 값: typed-far-tour-price-20261224)', () => {
  const andong = trip({ destinationCustom: '경상북도 안동시 풍천면 하회종가길 2-1', destinationCustomMatched: 'ANDONG', destName: '하회마을', destLat: 36.5389, destLng: 128.518 });

  it('화면 값 = 결제 값 = 서버가 다시 센 값, 세 차종 모두', () => {
    for (const vehicle of VEHICLES) {
      const state = { ...andong, vehicle };
      const { shown, charged } = pair(state);
      expect(charged.productType).toBe('tour_hourly');
      expect(shown).toBe(charged.priceKRW);
      expect(shown).toBe(resolveTourCheckoutKrw(SPEC, { originKey: 'SEL_METRO', destKey: 'ANDONG', vehicle }, true));
    }
  });

  it('6단계: 9인승도 결제 값과 같은 영수증 총액이 보인다', () => {
    const { charged } = pair(andong);
    render(<Step6Quote quote={calculateQuote(andong)} state={andong} language="ko" />);
    expect(screen.getByText('견적 영수증')).toBeTruthy();
    expect(screen.getByText(`₩${charged.priceKRW!.toLocaleString('ko-KR')}`)).toBeTruthy();
  });

  it('6단계: 직접 넣은 출발지는 견적 금액 그대로 결제되므로 시간제 영수증 대신 그 견적이 보인다', () => {
    const state = { ...andong, origin: 'CUSTOM', vehicle: 'staria' } as WizardState;
    expect(resolveProductType(state).payable).toBe(false);
    const quote = { ...calculateQuote(andong)!, vehicleChargeKRW: 503_000, subtotalKRW: 503_000, distanceKm: 210 };
    render(<Step6Quote quote={quote} state={state} language="ko" />);
    expect(screen.queryByText('견적 영수증')).toBeNull();
    expect(screen.getAllByText('₩503,000').length).toBeGreaterThan(0);
  });

  it('6단계: 직접 넣은 출발지의 거리 견적은 영수증 항목을 더하면 총액이다 (세 차종, 7인승 좌석 값 포함)', () => {
    const won = (text: string | null | undefined) => Number((text || '').replace(/[^\d]/g, ''));
    for (const vehicle of VEHICLES) {
      const state = { ...andong, vehicle, origin: 'CUSTOM', originCustom: '경기도 남양주시 테스트로 1', originLat: 37.636, originLng: 127.2165 } as WizardState;
      const quote = renderHook(() => useQuoteCalculator(state)).result.current.quote!;
      expect(quote.receipt?.isPackage, vehicle).toBe(false);
      const { container, unmount } = render(<Step6Quote quote={quote} state={state} language="ko" />);
      const rows = [...container.querySelectorAll('.charter-funnel-receipt-rows > *')].map((row) => won(row.lastElementChild?.textContent));
      expect(rows.length, vehicle).toBeGreaterThanOrEqual(3);
      expect(rows.reduce((a, b) => a + b, 0), vehicle).toBe(quote.subtotalKRW);
      expect(won(container.querySelector('.charter-funnel-receipt-total .text-3xl')?.textContent), vehicle).toBe(quote.subtotalKRW);
      unmount();
    }
  });

  it('여러 날: 주소로 찾은 도시도 화면과 결제가 같은 거리로 센다', () => {
    const state = { ...andong, service: 'multi_day', destinationCustom: '이름만으로는 도시를 알 수 없는 주소', endDate: '2027-01-17' } as WizardState;
    const { shown, charged } = pair(state);
    expect(charged.payable).toBe(true);
    expect(shown).toBe(charged.priceKRW);
  });

  it('시간제 결제가 꺼져 있으면 전처럼 견적 금액을 보여 주고 그대로 받는다', () => {
    vi.stubEnv('VITE_FEATURE_TOUR_HOURLY', 'false');
    const { shown, charged } = pair(andong);
    expect(charged.payable).toBe(false);
    expect(shown).toBe(590_000); // 270km 왕복 공식
  });
});
