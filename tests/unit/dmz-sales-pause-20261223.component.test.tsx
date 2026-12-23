// @vitest-environment jsdom
/**
 * DMZ 새 예약 멈춤 (2026-12-23) — 안내문을 고칠 때까지 투어 달력·차터·단건 결제·장바구니가 함께 멈추고,
 * 이미 있는 예약의 날짜 변경은 이 스위치를 보지 않는다. 다시 열면(PAUSED_PRODUCTS 비우기) 이 파일을 함께 지운다.
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PAUSED_ACCESS_NOTE, PAUSED_COURSE_NOTE, PAUSED_NOTE, isSalesPaused } from '../../api/_shared/sales-pause.js';
import { checkAvailability, REASON_LABELS } from '../../src/data/tour-availability';
import { TOURS, getMatchedOwnTours } from '../../src/data/tours';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import type { WizardState } from '../../src/components/charter/types';

void React;

const state = vi.hoisted(() => ({ snapshots: 0 }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({
    set: async () => { state.snapshots += 1; },
    get: async () => ({ exists: false, data: () => ({}) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'tok', baseUrl: 'https://paypal.invalid' }), resolveIsSandbox: () => true,
}));
const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
const { default: createCartOrder } = await import('../../api/createCartOrder.js');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T00:00:00Z'));
  state.snapshots = 0;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 'ORD', status: 'CREATED' }) })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function post(handler: (req: unknown, res: unknown) => unknown, body: unknown) {
  const out = { status: 0, text: '' };
  await handler({ method: 'POST', headers: {}, body }, {
    writeHead: (code: number) => { out.status = code; }, setHeader: () => {}, end: (text?: string) => { out.text = text || ''; },
  });
  return { status: out.status, body: JSON.parse(out.text) };
}
const booking = (productType: string) => ({ productType, passengers: 2, durationDays: 1, dateStart: '2026-12-29', pickupTime: '09:00', vehicle: 'staria', userEmail: '' });

describe('DMZ 새 예약 멈춤', () => {
  it('DMZ 상품만 멈춘다', () => {
    for (const pt of ['charter_dmz', 'combo_airport_dmz', 'combo-airport-dmz']) expect(isSalesPaused(pt), pt).toBe(true);
    for (const pt of ['charter_seoul_city', '', null, undefined]) expect(isSalesPaused(pt)).toBe(false);
  });
  it('투어 달력은 여는 날도 못 고르고 까닭을 네 언어로 말한다', () => {
    expect(checkAvailability('tour-dmz', '2026-12-29')).toEqual({ available: false, reason: 'paused' });
    expect(checkAvailability('tour-seoul-city', '2026-12-29')).toEqual({ available: true });
    expect(REASON_LABELS.paused).toEqual(PAUSED_NOTE);
    const said = TOURS.find((t) => t.id === 'tour-dmz')!.highlights.map((h) => h.text);
    expect(said.slice(0, 3)).toEqual([PAUSED_NOTE, PAUSED_COURSE_NOTE, PAUSED_ACCESS_NOTE]);
    // 멈춘 동안에는 날짜를 고르라고도, 안쪽을 우리 차로 간다고도 말하지 않는다.
    expect(said.map((t) => t.ko).join(' ')).not.toContain('다른 날을 골라');
    expect((TOURS.find((t) => t.id === 'tour-dmz')!.stops || []).slice(1).map((s) => s.transit_from_prev?.method)).not.toContain('car');
  });
  it('플랜 결과가 멈춘 투어를 권하지 않는다', () => {
    expect(getMatchedOwnTours([], 'DMZ')).toEqual([]);
    expect(getMatchedOwnTours(['임진각 평화공원', '제3땅굴'], '파주')).toEqual([]);
    expect(getMatchedOwnTours([], 'Busan').length).toBeGreaterThan(0);
  });
  it('투어 예약창은 첫 화면에서 멈췄다고 말하고, 저장된 2단계로 돌아가지 않으며, 날짜 단추를 끈다', () => {
    const src = readFileSync('src/components/tours/TourBookingDialog.tsx', 'utf8');
    expect(src).toMatch(/isSalesPaused\(getTourProductType\(tour\.id\)\) \? 1 :/);
    expect(src).toContain('disabled={salesPaused}');
    expect(src).toContain('{salesPaused && (');
    expect(src).toContain('!date && productType && !salesPaused && (');
  });
  it('단건 결제는 PayPal 주문을 만들기 전에 거절하고, 다른 투어는 막지 않는다', async () => {
    for (const pt of ['charter_dmz', 'combo_airport_dmz']) {
      expect(await post(createPaypalOrder, booking(pt)), pt).toMatchObject({ status: 410, body: { ok: false, code: 'DATE_UNAVAILABLE' } });
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(state.snapshots).toBe(0);
    expect((await post(createPaypalOrder, booking('charter_seoul_city'))).body.code).not.toBe('DATE_UNAVAILABLE');
  });
  it('장바구니도 거절하고 어느 항목인지 알려 준다', async () => {
    vi.stubEnv('FEATURE_CART', 'true');
    const items = ['charter_seoul_city', 'charter_dmz'].map((pt) => ({ booking: booking(pt) }));
    expect(await post(createCartOrder, { items })).toMatchObject({ status: 410, body: { code: 'DATE_UNAVAILABLE', itemIndex: 1 } });
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it.each(['ko', 'en', 'ja', 'zh'] as const)('%s: 차터 날짜 단계가 멈췄다고 말한다', (language) => {
    const wizard = { origin: 'SEL_METRO', service: 'day_tour', destinationKey: 'dmz', vehicle: 'staria', paxCount: 2, startDate: '2026-12-29', pickupTime: '09:00', options: {} } as WizardState;
    render(<MemoryRouter><Step5DateOptions state={wizard} patch={() => {}} language={language} termsAgreed={false} onTermsChange={() => {}} /></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent(PAUSED_NOTE[language]);
  });
  it('이미 있는 예약(날짜 변경, 결제 마무리, 취소)은 이 스위치를 보지 않는다', () => {
    for (const file of ['modifyBooking', 'capturePaypalOrder', 'captureCartOrder', 'cancelBooking']) {
      expect(readFileSync(`api/${file}.js`, 'utf8'), file).not.toContain('sales-pause');
    }
  });
});
