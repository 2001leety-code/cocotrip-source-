// @vitest-environment jsdom
/**
 * 여러 날 차터에 들르는 곳을 넣었는데 그 길을 못 재면(출발지나 목적지를 카드로 고르면 좌표가 없다)
 * 곧장 가는 값으로 보이고 결제됐다(서울→경주에 여수를 넣어도 같은 값). 도시 이동처럼 개별 견적으로 받는다(운영자 2026-12-24).
 */
import React from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import en from '../../src/i18n/locales/en.json';
import spec from '../../api/_pricing_spec.json';
import { resolveMultiDayCheckoutKrw } from '../../api/_shared/charter-multiday-price.js';
import { buildCharterCartItem } from '../../src/components/charter/charterCartItem';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { INITIAL_WIZARD_STATE, type WizardState } from '../../src/components/charter/types';

const wizard = vi.hoisted(() => ({ complete: null as unknown, pay: null as unknown }));
const empty = vi.hoisted(() => () => null);
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: en, changeLanguage: () => {} }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/firebase-auth', () => ({ signOutUser: vi.fn() }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/sections/Header', () => ({ Header: empty }));
vi.mock('@/sections/Footer', () => ({ Footer: empty }));
vi.mock('@/components/CharterIntroModal', () => ({ CharterIntroModal: empty }));
vi.mock('@/components/charter/CharterSeoInfo', () => ({ CharterSeoInfo: empty }));
vi.mock('@/components/ConcertVanSection', () => ({ ConcertVanSection: empty }));
vi.mock('@/components/CartButton', () => ({ CartAddButton: empty }));
vi.mock('@/components/page-head/PageHead', () => ({ PageHead: empty }));
vi.mock('@/components/charter/CharterWizard', () => ({ CharterWizard: (props: { onComplete: unknown }) => { wizard.complete = props.onComplete; return null; } }));
vi.mock('@/components/PayPalBookingButton', () => ({
  PayPalBookingButton: (p: { productType: string; priceKRW: number }) => { wizard.pay = p; return <button type="button">{`Pay ${p.productType} ${p.priceKRW}`}</button>; },
}));
vi.mock('@/components/tours/RefundPolicyModal', () => ({ RefundPolicyModal: empty }));

const { default: CharterNewPage } = await import('../../src/pages/CharterNewPage');
const { Step6Quote } = await import('../../src/components/charter/Step6Quote');
const { useQuoteCalculator } = await import('../../src/hooks/useQuoteCalculator');

const YEOSU = { name: '여수EXPO역 (고속철도)', address: '전라남도 여수시 망양로 2', lat: 34.7528, lng: 127.7486 };
const trip = (more: Partial<WizardState> = {}): WizardState => ({
  ...INITIAL_WIZARD_STATE, service: 'multi_day', origin: 'SEL_METRO', destinationKey: 'GYEONGJU', vehicle: 'staria_9',
  startDate: '2099-03-02', endDate: '2099-03-03', pickupTime: '10:00', paxCount: 2, ...more,
});
/** 두 끝을 모두 주소로 적은 여정 — 길을 잴 수 있다. */
const typed = (shift: number, more: Partial<WizardState> = {}) => trip({
  origin: 'CUSTOM', originCustom: '서울 중구 어느 호텔', originLat: 37.563 + shift, originLng: 126.983,
  destinationKey: undefined, destinationCustom: '경주 어느 길 1', destLat: 35.84, destLng: 129.21, waypoints: [YEOSU], ...more,
});
const quoteOf = (state: WizardState, routeKm: number | null = null) => renderHook(() => useQuoteCalculator(state, routeKm)).result.current.quote!;
const roadAnswers = (km: number | null) => vi.stubGlobal('fetch', vi.fn(async () => (km == null
  ? new Response('{}', { status: 502 })
  : new Response(JSON.stringify({ ok: true, data: { km } })))));

async function openPayment(state: WizardState) {
  render(<MemoryRouter initialEntries={['/charter']}><CharterNewPage /></MemoryRouter>);
  act(() => (wizard.complete as (s: WizardState, c: undefined, at: number) => void)(state, undefined, Date.now()));
}
const payButton = () => screen.queryByRole('button', { name: /^Pay / });
const inquiry = () => new URL(screen.getByRole('link', { name: en.charterWizard.payWhatsappBtn }).getAttribute('href')!).searchParams.get('text')!;

beforeEach(() => {
  vi.stubEnv('VITE_FEATURE_MULTIDAY_CHECKOUT', 'true');
  vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'true');
  vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'true');
  roadAnswers(null);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('여러 날 차터의 들르는 곳', () => {
  it.each(['staria', 'staria_9', 'sprinter'] as const)('%s: 카드로 고른 길에 들르는 곳을 넣으면 값도 결제도 없다', (vehicle) => {
    const direct = trip({ vehicle });
    const stop = trip({ vehicle, waypoints: [YEOSU] });
    expect(resolveProductType(direct).payable).toBe(true);
    expect(resolveProductType(stop)).toMatchObject({ payable: false, priceKRW: null, productType: null });
    expect(quoteOf(stop)).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
    expect(quoteOf(stop).warnings).toEqual([]);
  });

  it('들르는 곳이 없거나 그 기능이 꺼져 있으면 값은 전과 같다: 화면 = 결제 = 서버', () => {
    for (const vehicle of ['staria', 'staria_9', 'sprinter'] as const) for (const endDate of ['2099-03-03', '2099-03-05']) {
      const state = trip({ vehicle, endDate });
      const paid = resolveProductType(state);
      expect(quoteOf(state)).toMatchObject({ needsCustomQuote: false, subtotalKRW: paid.priceKRW });
      expect(resolveMultiDayCheckoutKrw(spec, { originKey: 'SEL_METRO', destKey: 'GYEONGJU', durationDays: paid.durationDays, vehicle }, true, { discountV2: true })).toBe(paid.priceKRW);
      vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'false');
      expect(resolveProductType({ ...state, waypoints: [YEOSU] }).priceKRW).toBe(paid.priceKRW);
      vi.stubEnv('VITE_FEATURE_CHARTER_WAYPOINTS', 'true');
    }
    expect(resolveProductType(trip()).priceKRW).toBe(1290000);
  });

  it('한쪽만 주소로 적어도 잴 수 없다 → 어림한 값도 내지 않는다', () => {
    const one = typed(0.01, { origin: 'SEL_METRO', originLat: undefined, originLng: undefined });
    expect(resolveProductType(one).payable).toBe(false);
    expect(quoteOf(one)).toMatchObject({ needsCustomQuote: true, subtotalKRW: 0 });
  });

  it('두 끝을 주소로 적어 길을 쟀으면 그 거리로 받는다: 화면 = 결제 = 서버', () => {
    const state = typed(0.02);
    const paid = resolveProductType(state, { routeKm: 610 });
    expect(paid.payable).toBe(true);
    expect(paid.priceKRW!).toBeGreaterThan(resolveProductType(trip()).priceKRW!);
    expect(quoteOf(state, 610)).toMatchObject({ needsCustomQuote: false, subtotalKRW: paid.priceKRW });
    expect(resolveMultiDayCheckoutKrw(spec, { originKey: '', destKey: paid.destKey, durationDays: 2, vehicle: 'staria_9' }, true, { discountV2: true, routeKm: 610 })).toBe(paid.priceKRW);
    // 못 쟀으면 곧장 가는 값으로 돌아가지 않는다
    expect(resolveProductType(state).payable).toBe(false);
    expect(quoteOf(state).needsCustomQuote).toBe(true);
  });

  it('견적 단계는 왜 개별 견적인지 4개 언어로 알린다', () => {
    const state = trip({ waypoints: [YEOSU] });
    const said = (['ko', 'en', 'ja', 'zh'] as const).map((language) => {
      const { container } = render(<Step6Quote quote={quoteOf(state)} state={state} routeKm={null} language={language} />);
      const text = container.textContent!;
      cleanup();
      return text;
    });
    ['들르는 곳까지', 'distance to your stops', '立ち寄り先', '途经地点'].forEach((words, i) => expect(said[i]).toContain(words));
    expect(said.join()).not.toMatch(/₩|\$\d/);
  });
});

describe('결제 화면', () => {
  it('들르는 곳을 못 쟀으면 결제 단추 대신 문의 단추가 나오고, 문의 글에 들르는 지역이 실린다', async () => {
    await openPayment(trip({ waypoints: [YEOSU, { name: '어느 집', address: '나만의 주소 12-3', lat: 35.1, lng: 128.1 }] }));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/distance to your stops/)).toBeTruthy();
    expect(inquiry()).toContain('들르는 곳: 여수, 직접 적음 (대화에서 확인)\n');
    expect(inquiry()).not.toMatch(/망양로|12-3/);
  });

  it('들르는 곳이 없으면 전처럼 바로 결제한다', async () => {
    await openPayment(trip());
    expect(await screen.findByRole('button', { name: 'Pay charter_multiday 1290000' })).toBeTruthy();
    expect(wizard.pay).toMatchObject({ stopCount: 0, routeCoords: undefined });
    expect(buildCharterCartItem(trip(), resolveProductType(trip()))!.booking.stopCount).toBe(0);
    expect(document.body.innerHTML).not.toContain(encodeURIComponent('들르는 곳'));
  });

  it('길을 쟀으면 잰 값으로 결제한다', async () => {
    roadAnswers(610);
    const state = typed(0.03);
    await openPayment(state);
    const { priceKRW } = resolveProductType(state, { routeKm: 610 });
    expect(await screen.findByRole('button', { name: `Pay charter_multiday ${priceKRW}` })).toBeTruthy();
    // 여수의 좌표가 거리 계산과 결제 단추에 그대로 닿는다
    const waypoints = [{ lng: YEOSU.lng, lat: YEOSU.lat }];
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('/api/charter-route-km');
    expect(JSON.parse(String(init!.body)).routeCoords).toMatchObject({ waypoints });
    expect(wizard.pay).toMatchObject({ stopCount: 1, routeCoords: { waypoints } });
  });

  it('여러 날 바로 결제가 꺼져 있으면 들르는 곳과 상관없이 결제 단추가 없다', async () => {
    vi.stubEnv('VITE_FEATURE_MULTIDAY_CHECKOUT', 'false');
    for (const waypoints of [[], [YEOSU]]) {
      await openPayment(trip({ waypoints }));
      expect(screen.queryByRole('button', { name: /^Pay charter_multiday/ })).toBeNull();
      cleanup();
    }
  });
});
