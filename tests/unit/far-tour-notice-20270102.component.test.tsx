// @vitest-environment jsdom
/**
 * 먼 하루 투어 안내 (2027-01-02). 서울에서 통영을 고르면 값만 나오고, 차에 오래 있는 것과 9시간 뒤의 추가 요금은 어디에서도 말하지 않았다.
 * 안내만 더한다: 값, 파는 곳, 다음 단추는 그대로다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));

import { loadLocale, translations } from '@/i18n';
import { MemoryRouter } from 'react-router-dom';
import { DAILY_TOUR_PRICES, OVERTIME_HOURLY_KRW } from '@/data/charterPricing';
import { ESTIMATE_RECONCILE_TOLERANCE_PCT } from '@/lib/estimateConsent';
import { CharterSeoInfo } from '@/components/charter/CharterSeoInfo';
import { Step2Service } from '@/components/charter/Step2Service';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { calcTourQuote } from '@/lib/tourQuote';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { Step3Destination } from '@/components/charter/Step3Destination';
import { CharterWizard } from '@/components/charter/CharterWizard';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';

const to = (destName: string, address: string, destLat: number, destLng: number): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(destName) || normalizeDestinationToMatrixKey(address) || undefined;
  return { destinationKey: matched, destinationCustom: address, destinationCustomMatched: matched, destName, destAddress: address, destLat, destLng };
};
const TONGYEONG = to('통영케이블카', '경상남도 통영시 발개로 205', 34.8266, 128.4253);
const DAEGU = to('동성로', '대구광역시 중구 동성로', 35.8694, 128.5944);
const NAMI = to('남이섬', '경기도 가평군 가평읍 북한강변로 1024', 37.8072, 127.5256);
const PALACE = to('경복궁', '서울특별시 종로구 사직로 161', 37.5796, 126.977);
const WOLMIDO = to('월미도', '인천광역시 중구 월미문화로 36', 37.4753, 126.5966);
const SOKCHO = to('속초해수욕장', '강원특별자치도 속초시 해오름로 190', 38.1907, 128.6035);
const ULLEUNG = to('울릉도', '경상북도 울릉군 울릉읍', 37.4845, 130.9058);

/** 안내를 넣기 전 main 1e3a05355 에서 잰 값. */
const TONGYEONG_KRW = 975_575;
const trip = (over: Partial<WizardState>): WizardState => ({ service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria_9', paxCount: 2, startDate: '2030-01-08', pickupTime: '09:00', options: {}, ...over }) as WizardState;
const quoteOf = (state: WizardState) => renderHook(() => useQuoteCalculator(state)).result.current.quote!;
const wizard = (state: WizardState) => render(<CharterWizard language="en" returning={{ step: 3, ts: Date.now(), values: { state } } as never} />);
const notice = () => screen.queryByTestId('charter-far-tour');

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }))); window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('위저드 3단계', () => {
  it('통영: 멀다는 것과 추가 요금을 알리고, 값과 다음 단추는 전과 같다', async () => {
    const state = trip(TONGYEONG);
    wizard(state);
    const text = (await screen.findByTestId('charter-far-tour')).textContent!;
    expect(text).toMatch(/about \d{3} km one way/);
    // 추정가로 결제하는 곳이라 9시간 추가 요금이 아니라 결제 화면에서 동의하는 정산을 말한다.
    expect(resolveProductType(state).payable).toBe(false);
    expect(text).toContain('more than 10% longer');
    expect(text).not.toMatch(/9 hours|₩/);
    // 안내가 생기기 전과 같은 값.
    expect(quoteOf(state)).toMatchObject({ subtotalKRW: TONGYEONG_KRW, needsCustomQuote: false });
    expect(document.body.textContent).toContain(TONGYEONG_KRW.toLocaleString('ko-KR'));
    for (const next of screen.getAllByRole('button', { name: /^Next/ })) expect((next as HTMLButtonElement).disabled).toBe(false);
  });

  it('거리표에 있는 먼 도시(대구)도 알린다', async () => {
    wizard(trip(DAEGU));
    expect(resolveProductType(trip(DAEGU)).productType).toBe('tour_hourly'); // 영수증에 9시간 추가 요금 줄이 있는 길
    const text = (await screen.findByTestId('charter-far-tour')).textContent!;
    expect(text).toContain('9 hours');
    expect(text).not.toContain('estimate');
  });

  it.each([
    ['가평(투어 카드)', NAMI], ['서울 안(투어 카드)', PALACE], ['속초(투어 카드)', SOKCHO], ['월미도(가까운 곳)', WOLMIDO], ['울릉도(거리를 모름)', ULLEUNG],
  ])('%s: 나오지 않는다', async (_name, place) => {
    wizard(trip(place));
    await screen.findAllByText(place.destName!);
    expect(notice()).toBeNull();
  });
});

describe('3단계 부품', () => {
  const step = (state: WizardState, distanceKm?: number, language: 'ko' | 'en' | 'ja' | 'zh' = 'en') =>
    render(<Step3Destination state={state} patch={() => {}} language={language} price="ready" distanceKm={distanceKm} />);

  it('네 언어로: 시간제는 영수증과 같은 추가 요금을 두 차종 모두, 추정가는 정산 기준을 말한다', async () => {
    const fee = (vehicle: string) => `₩${calcTourQuote({ km: 280, vehicle })!.overtimeHourly.toLocaleString('ko-KR')}`;
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      for (const vehicle of ['staria', 'staria_9', 'sprinter'] as const) { // 차종은 다음 단계에서 고른다
        step(trip({ ...DAEGU, vehicle }), 284.4, language);
        const hourly = notice()!.textContent!;
        for (const part of ['280', '9', fee(vehicle), fee('staria'), fee('sprinter')]) expect(hourly, language).toContain(part);
        expect(hourly, language).not.toContain('%');
        cleanup();
        step(trip({ ...TONGYEONG, vehicle }), 388.4, language);
        const estimate = notice()!.textContent!;
        for (const part of ['390', `${ESTIMATE_RECONCILE_TOLERANCE_PCT}%`]) expect(estimate, language).toContain(part);
        expect(estimate, language).not.toMatch(/₩|[{}]/);
        cleanup();
      }
    }
    expect(OVERTIME_HOURLY_KRW).toMatchObject({ staria: 33_000, staria_9: 33_000, sprinter: 55_000 });
  });

  it('하루 투어 글이 한 가지 시간(8~10시간)을 약속하지 않는다: 경주는 16시간이다', async () => {
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      const { container } = render(<MemoryRouter><CharterSeoInfo language={language} t={translations[language]} /><Step2Service state={trip({})} patch={() => {}} language={language} /></MemoryRouter>);
      expect(container.textContent, language).not.toMatch(/8\s?[-~〜至]\s?10/);
      cleanup();
    }
    expect(DAILY_TOUR_PRICES['gyeongju-day'].hours).toBe(16);
  });

  it('거리를 모르거나, 가깝거나, 하루 투어가 아니거나, 버스면 말하지 않는다', () => {
    for (const [state, km] of [
      [trip(TONGYEONG), undefined], [trip(TONGYEONG), 150], [trip({ ...TONGYEONG, service: 'transfer' }), 390],
      [trip({ ...TONGYEONG, service: 'multi_day' }), 390], [trip({ ...TONGYEONG, vehicle: 'bus' }), 390], [trip({ destinationKey: 'gyeongju-day' }), 390],
    ] as const) { step(state, km); expect(notice()).toBeNull(); cleanup(); }
  });

  it('값 안내에 개발자 말이나 도시 코드가 없다', async () => {
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      await loadLocale(language);
      const { container } = step(trip(DAEGU), 280, language);
      expect(container.textContent, language).not.toMatch(/matrix|매트릭스|マトリックス|匹配|DAEGU/);
      cleanup();
    }
  });
});
