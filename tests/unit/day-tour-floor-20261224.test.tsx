// @vitest-environment jsdom
/**
 * 카드에 없는 곳으로 가는 하루 투어의 가장 낮은 값 (운영자 2026-12-24 "다 추천대로 해"):
 * 부산 쪽 ₩457,000(부산 카드), 그 밖은 모두 ₩403,000(근교 카드) — 2026-12-29 운영자 "같이 299달러로 올려"(그 전 450,000, 343,200). 전에는 서울 호텔 → 인천 ₩136,600, 부산 호텔 → 울산 ₩171,170.
 * 금액은 일부러 손으로 적었다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import React from 'react';

const { orders } = vi.hoisted(() => ({ orders: [] as unknown[] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({ set: async () => {}, get: async () => ({ exists: false, data: () => ({}) }) }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic-token', baseUrl: 'https://api.sandbox.paypal.com' }),
  resolveIsSandbox: () => true,
}));

import createPaypalOrder from '../../api/createPaypalOrder.js';
import { ESTIMATE_SET } from '../../api/_shared/day-tour-cards.js';
import { SUPPORT_MANUAL } from '../../api/_shared/support-manual.js';
import { ESTIMATE_CONSENT_TEXT, RECONCILIATION_NOTICE } from '../../api/_shared/estimate-consent.js';
import { ESTIMATE_POLICY_VERSION } from '@/lib/estimateConsent';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { calcSimpleByVehicle } from '@/lib/calculator';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { Step6Quote } from '@/components/charter/Step6Quote';
import { normalizeDestinationToMatrixKey } from '@/components/charter/destinationKeyMap';
import type { WizardState } from '@/components/charter/types';

const SEOUL_HOTEL = { origin: 'CUSTOM', originCustom: '서울 중구 명동길 1', originLat: 37.5636, originLng: 126.9822 } as const;
const BUSAN_HOTEL = { origin: 'CUSTOM', originCustom: '부산 해운대구 1', originLat: 35.1587, originLng: 129.1604 } as const;
const DAEJEON_HOTEL = { origin: 'CUSTOM', originCustom: '대전 중구 1', originLat: 36.3504, originLng: 127.3845 } as const;
const to = (name: string, destLat: number, destLng: number): Partial<WizardState> => {
  const matched = normalizeDestinationToMatrixKey(name) || undefined;
  return { destinationKey: matched, destinationCustom: name, destinationCustomMatched: matched, destName: name, destAddress: name, destLat, destLng };
};
const INCHEON = to('인천 중구', 37.4738, 126.6217);
const GANGHWA = to('강화군', 37.7469, 126.4878);
const ULSAN = to('울산', 35.5384, 129.3114);
const DAEGU = to('대구 중구', 35.8694, 128.606);
const ANDONG = to('안동시', 36.5684, 128.7294);
const trip = (over: Partial<WizardState>): WizardState => ({ service: 'day_tour', vehicle: 'staria_9', paxCount: 2, startDate: '2030-01-08', pickupTime: '09:00', options: {}, ...over }) as WizardState;
const quote = (state: WizardState) => renderHook(() => useQuoteCalculator(state)).result.current.quote!;

beforeEach(() => { for (const flag of ['TOUR_HOURLY', 'TRANSFER_CHECKOUT', 'MULTIDAY_CHECKOUT', 'DISCOUNT_V2']) vi.stubEnv(`VITE_FEATURE_${flag}`, 'true'); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('카드에 없는 곳의 하루 값', () => {
  it.each([
    ['서울 → 인천', SEOUL_HOTEL, INCHEON, 403_000],
    ['서울 → 강화', SEOUL_HOTEL, GANGHWA, 403_000],
    ['부산 → 울산', BUSAN_HOTEL, ULSAN, 457_000],
    ['부산 → 대구', BUSAN_HOTEL, DAEGU, 457_000],
  ])('%s: 9인승은 그 값, 7인승은 좌석 값 33,000원을 더하고, 스프린터는 두 배', (_name, origin, dest, floor) => {
    const krw = (vehicle: WizardState['vehicle']) => quote(trip({ ...origin, ...dest, vehicle })).subtotalKRW;
    expect([krw('staria_9'), krw('staria'), krw('sprinter')]).toEqual([floor, floor + 33_000, floor * 2]);
  });

  it('대전·대구·광주·울산·제주에서 떠나도 403,000원보다 싸지 않다 (운영자 "다른 도시도 넣어 올려") — 울산·대구 출발은 부산 쪽이 아니다', () => {
    const starts: Array<[string, number, number, Partial<WizardState>]> = [
      ['대전', 36.3504, 127.3845, to('공주', 36.4465, 127.119)], ['대구', 35.8694, 128.606, to('경주', 35.7903, 129.3319)], ['광주', 35.1547, 126.915, to('담양', 35.3211, 126.9882)],
      ['울산', 35.5384, 129.3114, to('부산 해운대', 35.1587, 129.1604)], ['제주', 33.4996, 126.5312, to('서귀포', 33.2541, 126.5601)],
    ];
    for (const [name, originLat, originLng, dest] of starts) {
      const at = { origin: 'CUSTOM', originCustom: name, originLat, originLng, ...dest } as Partial<WizardState>;
      expect(quote(trip(at)).subtotalKRW, name).toBe(403_000);
      expect(quote(trip({ ...at, vehicle: 'sprinter' })).subtotalKRW, name).toBe(806_000);
    }
    const far = quote(trip({ ...DAEJEON_HOTEL, ...to('강릉시', 37.7519, 128.8761) }));
    expect(far.subtotalKRW).toBe(calcSimpleByVehicle('staria_9', far.distanceKm!)!.krw);
    expect(far.subtotalKRW).toBeGreaterThan(403_000);
  });

  it('거리 값이 더 비싸면 그 값 그대로이고 거리 영수증도 그대로다', () => {
    const q = quote(trip({ ...SEOUL_HOTEL, ...ANDONG }));
    expect(q.subtotalKRW).toBe(calcSimpleByVehicle('staria_9', q.distanceKm!)!.krw);
    expect(q.subtotalKRW).toBeGreaterThan(403_000);
    expect(q.receipt).toMatchObject({ isPackage: false });
    expect(q.receipt).not.toHaveProperty('isDayMinimum');
  });

  it('야간 20%와 가이드는 올린 값 위에 카드와 똑같이 붙는다', () => {
    const extra = { pickupTime: '19:00', options: { licensedGuide: true } } as Partial<WizardState>;
    const card = quote(trip({ origin: 'SEL_METRO', destinationKey: 'seoul-suburb', ...extra }));
    expect(quote(trip({ ...SEOUL_HOTEL, ...INCHEON, ...extra })).subtotalKRW).toBe(card.subtotalKRW);
  });

  it('영수증은 거리 항목 대신 한 줄이고, 그 줄이 총액과 같다', () => {
    const state = trip({ ...SEOUL_HOTEL, ...INCHEON });
    render(<Step6Quote quote={quote(state)} state={state} language="ko" />);
    expect(screen.getAllByText('₩403,000').length).toBe(2); // 차량 줄과 합계
    expect(document.body.textContent).not.toContain('136,600');
    for (const lang of ['ko', 'en', 'ja', 'zh']) expect(readFileSync(`src/i18n/locales/${lang}.json`, 'utf-8')).toContain('"dayMinimumRowLabel": "');
  });

  it('장바구니에는 전처럼 안 담긴다 — 추정가는 따로 결제한다', () => {
    const state = trip({ ...SEOUL_HOTEL, ...INCHEON });
    expect(resolveProductType(state).payable).toBe(false);
    expect(buildCharterCartItem(state, resolveProductType(state))).toBeNull();
  });
});

describe('바뀌지 않는 것', () => {
  it('도시 간 이동, 공항 픽업, 여러 날은 안 올라간다', () => {
    for (const service of ['transfer', 'airport_transfer', 'multi_day'] as const) {
      const q = quote(trip({ ...SEOUL_HOTEL, ...INCHEON, service, endDate: '2030-01-09' }));
      expect(q.receipt || {}, service).not.toHaveProperty('isDayMinimum');
      if (service !== 'multi_day' && !q.needsCustomQuote) expect([343_200, 403_000], service).not.toContain(q.subtotalKRW);
    }
  });

  it('카드 값과 시간제 투어 값은 그대로다', () => {
    expect(quote(trip({ origin: 'SEL_METRO', destinationKey: 'dmz' })).subtotalKRW).toBe(403_000);
    const hourly = trip({ origin: 'CJU', ...to('제주시', 33.4996, 126.5312) });
    expect(resolveProductType(hourly)).toMatchObject({ productType: 'tour_hourly', priceKRW: 423_225 });
    expect(quote(hourly).subtotalKRW).toBe(423_225);
  });
});

describe('최저 요금은 하루 정액이라는 안내', () => {
  const FLAT = { ko: '차액을 돌려드리지 않', en: 'gives no money back', ja: '差額の返金は', zh: '也不退差价' } as const;
  it('결제 전 동의, 결제 뒤 메일·바우처·지갑, 차터 안내, 챗봇 글에 네 언어로 있고 영수증 줄 이름과 같은 말을 쓴다', () => {
    const page = readFileSync('src/components/charter/CharterSeoInfo.tsx', 'utf-8');
    const manual = JSON.stringify(SUPPORT_MANUAL.find((entry) => entry.id === 'CHAR-8')) + readFileSync('api/_shared/support-manual-ja-zh.js', 'utf-8');
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
      const wizard = JSON.parse(readFileSync(`src/i18n/locales/${lang}.json`, 'utf-8')).charterWizard;
      const label = wizard.dayMinimumRowLabel.split(/\s*[（(]/)[0];
      for (const text of [wizard.estimatePayDisclaimer, ESTIMATE_CONSENT_TEXT[lang], RECONCILIATION_NOTICE[lang].body]) {
        expect(text).toContain(FLAT[lang]);
        expect(text).toContain(label);
        expect(text).not.toContain('${');
      }
      expect(page).toContain(FLAT[lang]);
      expect(manual).toContain(FLAT[lang]);
    }
  });
});

describe('서버', () => {
  const order = async (body: Record<string, unknown>) => {
    let status = 0; let text = '';
    const res = { setHeader() {}, writeHead(s: number) { status = s; }, end(t = '') { text = String(t); } };
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: { body?: string }) => {
      orders.push(JSON.parse(init?.body || '{}'));
      return { ok: true, status: 201, json: async () => ({ id: 'ORDER-1', status: 'CREATED' }) };
    }));
    const before = orders.length;
    await createPaypalOrder({ method: 'POST', headers: {}, body: {
      productType: 'charter_custom_estimate', passengers: 2, dateStart: '2030-01-08', dateEnd: '2030-01-08', pickupTime: '09:00', durationDays: 1, vehicle: 'staria_9',
      estimateConsent: { agreed: true, policyVersion: ESTIMATE_POLICY_VERSION }, language: 'en', ...body,
    } } as never, res as never);
    return { status, json: JSON.parse(text || '{}'), made: orders.slice(before) as Array<{ purchase_units: Array<{ amount: { value: string } }> }> };
  };

  it('화면에 보인 값 그대로 주문이 만들어진다', async () => {
    const krw = quote(trip({ ...BUSAN_HOTEL, ...ULSAN })).subtotalKRW;
    const out = await order({ customAmountKRW: krw, expectedUSD: charterUsdFromKrw(krw), estimateSet: ESTIMATE_SET });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect(Number(out.made[0].purchase_units[0].amount.value)).toBe(charterUsdFromKrw(457_000));
  });

  it('바뀌기 전에 열어 둔 화면의 옛 값은 주문을 만들지 않고 새로고침을 부탁한다', async () => {
    // 2026-12-29 값이 오르기 전 화면은 판 번호 1 로 343,200원을 보낸다
    expect(await order({ customAmountKRW: 343_200, expectedUSD: 254, estimateSet: 1 })).toMatchObject({ status: 409, made: [], json: { code: 'PRICE_CHANGED' } });
    const out = await order({ customAmountKRW: 110_000, expectedUSD: charterUsdFromKrw(110_000) });
    expect(out).toMatchObject({ status: 409, json: { code: 'PRICE_CHANGED' } });
    expect(out.json.error).toContain('refresh');
    expect(out.made).toHaveLength(0);
    expect(readFileSync('src/components/PayPalBookingButton.tsx', 'utf-8')).toContain("productType === 'charter_custom_estimate' ? { estimateSet: ESTIMATE_SET }");
  });
});
