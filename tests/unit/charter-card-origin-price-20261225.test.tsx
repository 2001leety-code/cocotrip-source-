// @vitest-environment jsdom
/**
 * 2026-12-25: "서울 시내" 카드에서 떠나 카드에 없는 곳(월미도)을 주소로 적으면 값 없이 WhatsApp 문의로 빠졌다. 호텔 주소를 적은 손님은 ₩343,200 을 봤다.
 * 그리고 값이 나온 곳 아래에도 "거리표에 없는 곳, WhatsApp 으로 문의"가 떴다. 금액은 일부러 손으로 적었다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));

import { translations, loadLocale } from '@/i18n';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { Step3Destination, type DestinationPrice } from '@/components/charter/Step3Destination';
import { CharterWizard } from '@/components/charter/CharterWizard';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';

const to = (name: string, destLat: number, destLng: number): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(name) || undefined;
  return { destinationKey: matched, destinationCustom: name, destinationCustomMatched: matched, destName: name, destAddress: name, destLat, destLng };
};
const WOLMIDO = to('월미도', 37.4753, 126.5966);
const ULSAN = to('태화강 국가정원', 35.5478, 129.2965);
const DAEJEON = to('대전광역시 서구', 36.3504, 127.3845);
const JEJU = to('성산일출봉', 33.4581, 126.9425);
const HALLIM = to('한림공원', 33.3895, 126.2391);
const trip = (over: Partial<WizardState>): WizardState => ({ service: 'day_tour', vehicle: 'staria_9', paxCount: 2, startDate: '2030-01-08', pickupTime: '09:00', options: {}, ...over }) as WizardState;
const read = (state: WizardState) => renderHook(() => useQuoteCalculator(state)).result.current;
const fetchMock = vi.fn(async () => ({ ok: false, json: async () => ({}) }));

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
  fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('공항·도시 카드에서 떠나 카드에 없는 곳으로 가는 하루 투어', () => {
  it.each([
    ['서울 시내 → 월미도', 'SEL_METRO', WOLMIDO, 343_200],
    ['인천공항 → 월미도', 'ICN', WOLMIDO, 343_200],
    ['부산 시내 → 울산', 'BUS_METRO', ULSAN, 450_000],
    ['제주공항 → 한림공원', 'CJU', HALLIM, 343_200],
  ])('%s: 바로 값이 나오고 거리 조회를 부르지 않는다', (_name, origin, dest, krw) => {
    const { quote, loading } = read(trip({ origin, ...dest } as Partial<WizardState>));
    expect(loading).toBe(false);
    expect(quote).toMatchObject({ subtotalKRW: krw, needsCustomQuote: false });
    expect(quote!.askToBook).toBeUndefined(); // 호텔 주소와 같이 추정가로 예약한다
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('같은 자리의 호텔 주소와 값, 거리, 결제 길이 같다 — 최저 값보다 비싼 곳도, 세 차종 모두', () => {
    for (const dest of [WOLMIDO, DAEJEON]) for (const vehicle of ['staria_9', 'staria', 'sprinter'] as const) {
      const card = trip({ origin: 'SEL_METRO', ...dest, vehicle });
      const hotel = trip({ origin: 'CUSTOM', originCustom: '서울 중구', originLat: 37.566, originLng: 126.978, ...dest, vehicle });
      expect(read(card).quote).toEqual(read(hotel).quote);
      expect(resolveProductType(card)).toEqual(resolveProductType(hotel));
    }
    expect(read(trip({ origin: 'SEL_METRO', ...DAEJEON })).quote!.subtotalKRW).toBeGreaterThan(343_200);
  });

  it('배를 타야 하는 길은 자동차 값을 지어내지 않는다: 서울 → 제주는 전처럼 문의', async () => {
    const { result } = renderHook(() => useQuoteCalculator(trip({ origin: 'SEL_METRO', ...JEJU })));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.quote).toMatchObject({ subtotalKRW: 0, needsCustomQuote: true });
  });
});

describe('주소 아래 안내는 값과 다른 말을 하지 않는다', () => {
  const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
  const show = (language: typeof LANGS[number], price: DestinationPrice | undefined, dest = WOLMIDO) => {
    cleanup();
    render(<Step3Destination state={trip({ origin: 'SEL_METRO', ...dest })} patch={() => {}} language={language} price={price} />);
    return document.body.textContent!;
  };

  it('네 언어: 값이 나오면 문의하라고 하지 않고, 값이 없을 때와 예약을 문의로 받을 때만 WhatsApp 을 말한다', async () => {
    for (const language of LANGS) {
      await loadLocale(language);
      const text = (translations[language] as unknown as { charterWizard: Record<string, string> }).charterWizard;
      expect(show(language, 'ready')).toContain(`✓ ${text.destCustomPriced}`);
      expect(show(language, 'ready')).not.toContain('WhatsApp');
      expect(show(language, 'loading')).not.toMatch(/WhatsApp|✓|⚠/);
      expect(show(language, 'ask')).toContain(`✓ ${text.destCustomAskToBook}`);
      expect(show(language, 'none')).toContain(`⚠ ${text.destCustomUnmatched}`);
      for (const key of ['destCustomAskToBook', 'destCustomUnmatched']) expect(text[key]).toContain('WhatsApp');
      expect(text.destCustomUnmatched).not.toMatch(/matrix|매트릭스|マトリックス|矩阵/i);
    }
  });

  it('이름을 아는 도시라도 값이 없으면 견적이 된다고 하지 않는다', () => {
    expect(show('en', 'ready', DAEJEON)).toContain('Matrix matched');
    expect(show('en', 'none', DAEJEON)).not.toContain('Matrix matched');
  });

  it('위저드: 서울 시내에서 월미도를 고르면 값과 함께 "값이 나온다"고 한다', async () => {
    render(<CharterWizard language="en" returning={{ step: 3, ts: Date.now(), values: { state: trip({ origin: 'SEL_METRO', ...WOLMIDO }) } } as never} />);
    expect(await screen.findByText(/Price available for this place/)).toBeTruthy();
    expect(document.body.textContent).toContain('343,200');
    expect(document.body.textContent).not.toContain('ask us on WhatsApp');
  });
});
