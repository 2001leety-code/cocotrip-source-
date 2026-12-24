// @vitest-environment jsdom
/**
 * 예약 마감(차량 1시간, 투어 8시간)은 장바구니에서도 지킨다 (Astra 216b5aef: 전날 담아 둔 9시 속초 투어가 새벽 2시에도 결제됐다).
 * 진짜 주문 함수(createCartOrder·createPaypalOrder)를 그대로 부르고 PayPal 과 저장소만 흉내 낸다.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_auth: unknown, done: (user: null) => void) => { done(null); return vi.fn(); } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), doc: vi.fn(), setDoc: vi.fn(), deleteDoc: vi.fn(), onSnapshot: vi.fn(), serverTimestamp: vi.fn() }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  const none = { forEach: () => {}, docs: [], empty: true };
  const query = { where: () => query, get: async () => none };
  return { initAdminDb: () => ({ collection: () => ({ ...query, doc: () => ({ set: async () => {}, get: async () => ({ exists: false, data: () => ({}) }) }) }) }) };
});
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));

import createCartOrder from '../../api/createCartOrder.js';
import createPaypalOrder from '../../api/createPaypalOrder.js';
import { CartCheckout } from '@/components/CartCheckout';
import { LanguageProvider } from '@/hooks/useLanguage';
import { addToLocalCart, getLocalCart, setLocalCart } from '@/lib/cart-storage';
import { buildCharterCartItem } from '@/components/charter/charterCartItem';
import { resolveProductType } from '@/components/charter/resolveProductType';
import type { WizardState } from '@/components/charter/types';

void React;
const CARD = { service: 'day_tour', origin: 'SEL_METRO', vehicle: 'staria_9', paxCount: 2, startDate: '2027-01-15', pickupTime: '09:00', options: {}, destinationKey: 'sokcho-day' } as WizardState;
const TYPED = { ...CARD, destinationKey: 'SOKCHO', destinationCustom: '강원특별자치도 속초시 중앙로147번길 12', destinationCustomMatched: 'SOKCHO', destName: '속초관광수산시장', destLat: 38.2049, destLng: 128.5905 } as WizardState;
const line = (state: WizardState) => ({ ...buildCharterCartItem(state, resolveProductType(state))!, addedAt: 1 });
/** 1월 15일 09:00(한국) 출발의 마감 = 01:00(한국). */
const kst = (time: string) => vi.setSystemTime(new Date(`2027-01-15T${time}+09:00`));

let made = 0;
async function call(handler: typeof createCartOrder, body: Record<string, unknown>) {
  let status = 0; let text = '';
  await handler({ method: 'POST', headers: {}, body } as never, { setHeader() {}, writeHead(s: number) { status = s; }, end(t = '') { text = String(t); } } as never);
  return { status, json: JSON.parse(text || '{}') };
}
const cart = (items: unknown[], language = 'en') => call(createCartOrder, { items, language });

beforeEach(() => {
  made = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const flag of ['FEATURE_CART', 'FEATURE_TOUR_HOURLY', 'FEATURE_DISCOUNT_V2', 'VITE_FEATURE_TOUR_HOURLY', 'VITE_FEATURE_DISCOUNT_V2']) vi.stubEnv(flag, 'true');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url).endsWith('/api/createCartOrder')) {
      const out = await call(createCartOrder, JSON.parse(init?.body || '{}'));
      return new Response(JSON.stringify(out.json), { status: out.status });
    }
    made += 1;
    return new Response(JSON.stringify({ id: `ORDER-${made}` }), { status: 201 });
  }));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('장바구니', () => {
  it('투어는 8시간 전까지 결제되고, 그 뒤에는 PayPal 주문을 만들지 않는다 (카드와 주소로 적은 곳 모두)', async () => {
    for (const state of [CARD, TYPED]) {
      made = 0;
      kst('00:59:59');
      expect(await cart([line(state)])).toMatchObject({ status: 200 });
      expect(made).toBe(1);
      kst('01:00:01');
      expect(await cart([line(state)])).toMatchObject({ status: 400, json: { ok: false, code: 'BOOKING_CLOSED', itemIndex: 0 } });
      kst('02:00:00');
      expect(await cart([line(state)])).toMatchObject({ status: 400 });
      expect(made).toBe(1);
    }
  });

  it('바로 결제와 같은 때에 닫힌다', async () => {
    const paid = resolveProductType(TYPED);
    const single = () => call(createPaypalOrder as never, { productType: paid.productType, passengers: 2, dateStart: '2027-01-15', dateEnd: '2027-01-15', durationDays: 1, vehicle: 'staria_9', pickupTime: '09:00', tourCards: 2, language: 'en' });
    kst('00:59:59');
    expect(await single()).toMatchObject({ status: 200 });
    kst('01:00:01');
    expect(await single()).toMatchObject({ status: 400, json: { code: 'BOOKING_CLOSED' } });
  });

  it('차량만 쓰는 상품은 1시간 전까지다', async () => {
    const pickup = { booking: { productType: 'airport_seoul_central', passengers: 2, dateStart: '2027-01-15', pickupTime: '09:00', vehicle: 'staria_9' } };
    kst('07:59:00');
    expect(await cart([pickup])).toMatchObject({ status: 200 });
    kst('08:01:00');
    expect(await cart([pickup])).toMatchObject({ status: 400, json: { code: 'BOOKING_CLOSED' } });
  });

  it('시각을 안 묻는 투어는 바로 결제처럼 09:00 로 보고, 날짜가 틀리면 주문을 만들지 않는다', async () => {
    const tour = (dateStart: string) => ({ booking: { productType: 'charter_seoul_city', passengers: 2, dateStart } });
    kst('00:59:00');
    expect(await cart([tour('2027-01-15')])).toMatchObject({ status: 200 });
    kst('01:01:00');
    expect(await cart([tour('2027-01-15')])).toMatchObject({ status: 400, json: { code: 'BOOKING_CLOSED' } });
    expect(await cart([tour('2027-13-45')])).toMatchObject({ status: 400 });
    expect(made).toBe(1);
  });

  it('여러 줄이면 어느 줄이 마감됐는지 손님 말로 알린다', async () => {
    kst('02:00:00');
    const later = line({ ...CARD, startDate: '2027-02-10' });
    for (const [language, words] of [['ko', '결제되지 않았습니다'], ['en', 'not been charged'], ['ja', 'お支払いは行われていません'], ['zh', '尚未被扣款']]) {
      const out = await cart([later, line(TYPED)], language);
      expect(out).toMatchObject({ status: 400, json: { code: 'BOOKING_CLOSED', itemIndex: 1 } });
      expect(out.json.error).toContain(words);
    }
    expect(made).toBe(0);
  });

  it('화면은 마감된 상품의 이름을 붙여 보여 준다', async () => {
    kst('02:00:00');
    localStorage.setItem('cocotrip_lang', 'en');
    setLocalCart([{ ...line({ ...CARD, startDate: '2027-02-10' }), id: 'later' }, { ...line(TYPED), displayName: 'Closed Sokcho trip' }] as never);
    render(<LanguageProvider><CartCheckout onClose={() => {}} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & pay' }));
    await waitFor(() => expect(screen.getByText(/Closed Sokcho trip — Booking is closed for this item\. You have not been charged/)).toBeTruthy());
    expect(made).toBe(0);
  });
});

describe('같은 투어를 카드로 담고 주소로 또 담기', () => {
  it('한 줄만 남아 한 번만 청구된다', async () => {
    kst('00:00:00');
    expect(line(TYPED).id).toBe(line(CARD).id);
    addToLocalCart(line(CARD) as never);
    addToLocalCart(line(TYPED) as never);
    expect(getLocalCart()).toHaveLength(1);
    expect(await cart(getLocalCart())).toMatchObject({ status: 200, json: { data: { totalKRW: 560_000 } } });
  });

  it('날짜, 차종, 곳이 다르면 다른 줄이다', () => {
    const ids = [TYPED, { ...TYPED, startDate: '2027-01-16' }, { ...TYPED, vehicle: 'sprinter' }, { ...CARD, destinationKey: 'gangneung-day' }].map((s) => line(s as WizardState).id);
    expect(new Set(ids).size).toBe(4);
  });
});

it('고치기 전에 열어 둔 화면의 주문은 그 화면의 값으로 만들어진다', async () => {
  kst('00:00:00');
  const old = { productType: 'tour_hourly', passengers: 2, dateStart: '2027-01-15', dateEnd: '2027-01-15', durationDays: 1, vehicle: 'staria_9', originKey: 'SEL_METRO', destKey: 'SOKCHO', pickupTime: '09:00', tourCards: 2, language: 'en' };
  expect(await call(createPaypalOrder as never, { ...old, expectedUSD: 507 })).toMatchObject({ status: 200 });
  expect(await call(createPaypalOrder as never, { ...old, expectedUSD: 415 })).toMatchObject({ status: 409, json: { code: 'AMOUNT_MISMATCH' } });
});
