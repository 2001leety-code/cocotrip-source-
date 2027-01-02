// @vitest-environment jsdom
/**
 * 2026-12-25: "서울 시내" 카드에서 떠나 카드에 없는 곳(월미도)을 주소로 적으면 값 없이 WhatsApp 문의로 빠졌다. 호텔 주소를 적은 손님은 ₩343,200 을 봤다.
 * 그리고 값이 나온 곳 아래에도 "거리표에 없는 곳, WhatsApp 으로 문의"가 떴다. 금액은 일부러 손으로 적었다.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useUserProfile', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/hooks/useProfileContactSync', () => ({ useProfileContactSync: vi.fn() }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('../../src/components/charter/useCharterFunnelTracking', () => ({ useCharterFunnelTracking: vi.fn() }));

import { translations, loadLocale } from '@/i18n';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { Step3Destination, type DestinationPrice } from '@/components/charter/Step3Destination';
import { CharterWizard } from '@/components/charter/CharterWizard';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';

const to = (name: string, destLat: number, destLng: number): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(name) || undefined;
  return { destinationKey: matched, destinationCustom: name, destinationCustomMatched: matched, destName: name, destAddress: name, destLat, destLng };
};
const WOLMIDO = { ...to('인천광역시 중구 월미문화로 36', 37.4753, 126.5966), destName: '월미도' }; // 실제 검색처럼 이름과 주소가 다르다
const ULSAN = to('태화강 국가정원', 35.5478, 129.2965);
const DAEJEON = to('대전광역시 서구', 36.3504, 127.3845);
const JEJU = to('성산일출봉', 33.4581, 126.9425);
const HALLIM = to('한림공원', 33.3895, 126.2391);
/** 어느 도시 이름으로도 읽히지 않은 자리 — 거리표를 거치지 않는다. */
const at = (destName: string, destLat: number, destLng: number): Partial<WizardState> => ({ destName, destAddress: destName, destinationCustom: destName, destLat, destLng });
const trip = (over: Partial<WizardState>): WizardState => ({ service: 'day_tour', vehicle: 'staria_9', paxCount: 2, startDate: '2030-01-08', pickupTime: '09:00', options: {}, ...over }) as WizardState;
const read = (state: WizardState) => renderHook(() => useQuoteCalculator(state)).result.current;
const fetchMock = vi.fn(async (): Promise<{ ok: boolean; json: () => Promise<object> }> => ({ ok: false, json: async () => ({}) }));

beforeEach(() => {
  for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true');
  fetchMock.mockReset(); fetchMock.mockImplementation(async () => ({ ok: false, json: async () => ({}) })); vi.stubGlobal('fetch', fetchMock); window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('공항·도시 카드에서 떠나 카드에 없는 곳으로 가는 하루 투어', () => {
  it.each([
    ['서울 시내 → 월미도', 'SEL_METRO', WOLMIDO, 403_000],
    ['인천공항 → 월미도', 'ICN', WOLMIDO, 403_000],
    ['부산 시내 → 울산', 'BUS_METRO', ULSAN, 457_000],
    ['제주공항 → 한림공원', 'CJU', HALLIM, 403_000],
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
    expect(read(trip({ origin: 'SEL_METRO', ...DAEJEON })).quote!.subtotalKRW).toBeGreaterThan(403_000);
  });

  it('추정가로 결제하는 길이다: 카드 상품도 장바구니 줄도 아니다', () => {
    const state = trip({ origin: 'SEL_METRO', ...WOLMIDO });
    expect(resolveProductType(state)).toMatchObject({ productType: null, payable: false });
    expect(buildCharterCartItem(state, resolveProductType(state))).toBeNull();
  });

  it.each([
    ['서울 시내 → 제주', 'SEL_METRO', JEJU],
    ['제주공항 → 비양도', 'CJU', at('비양도', 33.408, 126.228)],
    ['제주공항 → 울릉도', 'CJU', at('도동항', 37.4836, 130.9104)],
    ['제주공항 → 마라도', 'CJU', at('마라도', 33.117, 126.2677)],
    ['무안공항 → 흑산도', 'MWX', at('흑산도', 34.684, 125.435)],
    ['인천공항 → 덕적도', 'ICN', at('덕적도', 37.226, 126.144)],
    ['인천공항 → 백령도', 'ICN', at('백령도', 37.957, 124.665)],
    ['부산 시내 → 욕지도', 'BUS_METRO', at('욕지도', 34.634, 128.264)],
  ])('%s: 배를 타야 하는 곳은 차 값을 지어내지 않는다 — 주소로 거리를 다시 찾지도 않고, 호텔 주소도 같다', async (_name, origin, dest) => {
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ km: 100 }) }));
    const hotel = { SEL_METRO: [37.566, 126.978], CJU: [33.51, 126.493], MWX: [34.991, 126.383], ICN: [37.46, 126.44], BUS_METRO: [35.18, 129.075] }[origin]!;
    for (const from of [{ origin }, { origin: 'CUSTOM', originCustom: '호텔', originLat: hotel[0], originLng: hotel[1] }] as Partial<WizardState>[]) {
      const { result } = renderHook(() => useQuoteCalculator(trip({ ...from, ...dest })));
      await act(async () => {});
      expect(result.current).toMatchObject({ loading: false, quote: { subtotalKRW: 0, needsCustomQuote: true } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('배로만 가는 읍·면은 어디서 떠나도, 섬끼리도, 실제 주소로 찾아도 값이 없다', () => {
    const ferry: Array<[string, number, number]> = [
      ['인천광역시 옹진군 백령면', 37.957, 124.665], ['인천광역시 옹진군 대청면', 37.826, 124.717], ['인천광역시 옹진군 연평면', 37.666, 125.695], ['인천광역시 옹진군 덕적면', 37.226, 126.144], ['인천광역시 옹진군 자월면', 37.252, 126.31], ['인천광역시 강화군 서도면', 37.652, 126.232],
      ['경상북도 울릉군 울릉읍', 37.4836, 130.9104], ['경상북도 울릉군 서면', 37.462, 130.82], ['경상북도 울릉군 북면', 37.535, 130.872], ['제주특별자치도 제주시 우도면', 33.5056, 126.9535], ['제주특별자치도 제주시 추자면', 33.963, 126.297],
      ['전북특별자치도 부안군 위도면', 35.597, 126.285], ['전라남도 영광군 낙월면', 35.2, 126.14],
      ['전라남도 신안군 흑산면', 34.684, 125.435], ['전라남도 신안군 비금면', 34.757, 125.935], ['전라남도 신안군 도초면', 34.71, 125.955], ['전라남도 신안군 하의면', 34.602, 126.04], ['전라남도 신안군 신의면', 34.567, 126.07], ['전라남도 신안군 장산면', 34.644, 126.155],
      ['전라남도 진도군 조도면', 34.303, 126.045], ['전라남도 완도군 금일읍', 34.345, 127.045], ['전라남도 완도군 생일면', 34.325, 126.99], ['전라남도 완도군 금당면', 34.43, 127.06], ['전라남도 완도군 노화읍', 34.2, 126.57], ['전라남도 완도군 보길면', 34.15, 126.56], ['전라남도 완도군 소안면', 34.17, 126.65], ['전라남도 완도군 청산면', 34.18, 126.86],
      ['전라남도 여수시 삼산면', 34.028, 127.309], ['전라남도 여수시 남면', 34.517, 127.76], ['경상남도 통영시 욕지면', 34.634, 128.264], ['경상남도 통영시 한산면', 34.785, 128.49], ['경상남도 통영시 사량면', 34.84, 128.225],
    ];
    const wando = { origin: 'CUSTOM', originCustom: '전라남도 완도군 완도읍', originLat: 34.3166, originLng: 126.7594 } as const;
    const saengil = { origin: 'CUSTOM', originCustom: '전라남도 완도군 생일면', originLat: 34.325, originLng: 126.99 } as const;
    for (const [name, lat, lng] of ferry) for (const from of [{ origin: 'SEL_METRO' }, { origin: 'MWX' }, wando, saengil] as Partial<WizardState>[]) {
      const state = trip({ ...from, ...to(name, lat, lng) }); // "여수시", "제주시"처럼 거리표에 있는 도시로 읽히는 주소도 있다
      const label = `${from.originCustom || from.origin} → ${name}`;
      expect(read(state).quote, label).toMatchObject({ subtotalKRW: 0, needsCustomQuote: true });
      expect(resolveProductType(state).payable, label).toBe(false);
    }
    const udo = trip({ origin: 'CJU', ...to('제주특별자치도 제주시 우도면', 33.5056, 126.9535) }); // 전에는 제주 시내까지 15km 로 세어 ₩423,225 에 팔았다
    expect([read(udo).quote!.needsCustomQuote, resolveProductType(udo).payable]).toEqual([true, false]);
    const seongsan = trip({ origin: 'CJU', ...to('제주특별자치도 서귀포시 성산읍', 33.4581, 126.9425) });
    expect([read(seongsan).quote!.subtotalKRW, resolveProductType(seongsan).priceKRW]).toEqual([423_225, 423_225]); // 차로 가는 곳은 전과 같다
    expect(read(trip({ ...wando, ...to('전라남도 완도군 약산면', 34.383, 126.905) })).quote!.subtotalKRW).toBe(403_000); // 다리로 간다
  });

  it('다리로 이어진 곳과 카드에 적힌 곳의 자리는 육지다', () => {
    const land: Array<[string, number, number]> = [
      ['남이섬', 37.7914, 127.5255], ['석모도', 37.6898, 126.3215], ['교동도', 37.7795, 126.2787], ['영종도', 37.4917, 126.4875], ['무의도', 37.3862, 126.4152], ['영흥도', 37.2561, 126.4696],
      ['안면도 영목항', 36.3985, 126.4275], ['태안 만대항', 36.9627, 126.3021], ['선유도', 35.8112, 126.4095], ['자은도', 34.8936, 126.0337], ['안좌도 퍼플섬', 34.6937, 126.1016], ['진도 세방낙조', 34.4671, 126.0851],
      ['진도항', 34.3777, 126.1337], ['땅끝', 34.2987, 126.5257], ['완도항', 34.3166, 126.7594], ['여수 향일암', 34.5935, 127.8041], ['남해 미조항', 34.7117, 128.0467], ['통영 달아공원', 34.7736, 128.4051], ['거제 바람의언덕', 34.7441, 128.6636],
    ];
    for (const [name, lat, lng] of land) expect(read(trip({ origin: 'SEL_METRO', ...at(name, lat, lng) })).quote!.subtotalKRW, name).toBeGreaterThanOrEqual(403_000);
    for (const [name, lat, lng] of [['성산항', 33.4735, 126.9334], ['섭지코지', 33.4239, 126.9293], ['송악산', 33.1996, 126.2901], ['차귀도 포구', 33.3083, 126.1659]] as const) {
      expect(read(trip({ origin: 'CJU', ...at(name, lat, lng) })).quote!.subtotalKRW, name).toBeGreaterThanOrEqual(403_000);
    }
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
      expect(show(language, 'unknown')).not.toMatch(/WhatsApp|✓|⚠/);
      expect(show(language, 'ask')).toContain(`✓ ${text.destCustomAskToBook}`);
      expect(show(language, 'none')).toContain(`⚠ ${text.destCustomUnmatched}`);
      for (const key of ['destCustomAskToBook', 'destCustomUnmatched']) expect(text[key]).toContain('WhatsApp');
      expect(text.destCustomUnmatched).not.toMatch(/matrix|매트릭스|マトリックス|矩阵/i);
    }
  });

  it('이름을 아는 도시라도 값이 없으면 견적이 된다고 하지 않는다', () => {
    expect(show('en', 'ready', DAEJEON)).toContain('Price available: Daejeon');
    expect(show('en', 'none', DAEJEON)).not.toContain('Price available');
  });

  it('위저드: 차종을 아직 안 골랐으면 값도 문의도 말하지 않는다', async () => {
    render(<CharterWizard language="en" returning={{ step: 3, ts: Date.now(), values: { state: trip({ origin: 'SEL_METRO', ...WOLMIDO, vehicle: undefined }) } } as never} />);
    expect((await screen.findAllByText('월미도')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/ask us on WhatsApp|Price available/);
  });

  it('위저드: 서울 시내에서 월미도를 고르면 값과 함께 "값이 나온다"고 한다', async () => {
    render(<CharterWizard language="en" returning={{ step: 3, ts: Date.now(), values: { state: trip({ origin: 'SEL_METRO', ...WOLMIDO }) } } as never} />);
    expect(await screen.findByText(/Price available for this place/)).toBeTruthy();
    expect(document.body.textContent).toContain('403,000');
    expect(document.body.textContent).not.toContain('ask us on WhatsApp');
  });
});
