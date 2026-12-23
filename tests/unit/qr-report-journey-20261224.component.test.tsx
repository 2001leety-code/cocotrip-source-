// @vitest-environment jsdom
/**
 * QR 을 본 뒤 견적을 바꾼 손님 (2026-12-24) — 결제 단추부터 서버가 저장한 기록까지 한 줄로.
 * 같은 결제 화면에서는 예약 번호와 앞서 낸 QR 기록이 모두 이어지고, 새 결제 화면이나 다른 손님에게는 아무것도 넘어가지 않는다.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

void React;
const h = vi.hoisted(() => ({ docs: new Map<string, Record<string, unknown>>(), alerts: [] as string[], days: [] as string[], uid: 'guest-a' }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS' } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({
  collection: () => ({
    doc: (id: string) => ({ get: async () => ({ exists: h.docs.has(id) }), set: async (row: Record<string, unknown>) => { h.docs.set(id, row); } }),
    where: function where() { return this; }, get: async () => ({ forEach: () => {} }),
  }),
}) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async (_c: string, text: string) => { h.alerts.push(text); } }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true }), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ ok: false }) })) }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: vi.fn(), trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: h.uid ? { uid: h.uid, email: `${h.uid}@example.com`, getIdToken: async () => "" } : null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));

import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import { charterUsdFromKrw } from '../../src/lib/charterUsd';
const { default: handler } = await import('../../api/manual-payment-request.js');

const link = () => document.querySelector('a[href^="https://paypal.me/"]');
const reference = () => /CT-\d{8}-\d{3}/.exec(document.body.textContent || '')![0];
const ui = (over: Record<string, unknown>) => <MemoryRouter><PayPalBookingButton {...{ passengers: 2, userEmail: `${h.uid}@example.com`, lang: 'en', ...over } as never} /></MemoryRouter>;
const open = async (over: Record<string, unknown>) => {
  const view = render(ui(over));
  fireEvent.click(await screen.findByRole('button', { name: /Pay via QR/ }));
  await waitFor(() => expect(link()).not.toBeNull());
  return view;
};
const report = () => fireEvent.click(screen.getByRole('button', { name: /Report payment|I've paid|sent/i }));
const FIRST = { productType: 'charter_dmz', dateStart: '2027-01-21', dateEnd: '2027-01-21', priceKRW: 343200, pickupLocation: 'Lotte Hotel Myeongdong', memo: 'Flight KE085' };
const SECOND = { productType: 'charter_seoul_city', dateStart: '2027-01-23', dateEnd: '2027-01-23', priceKRW: 350000, pickupLocation: 'Hongdae L7' };

beforeEach(() => {
  h.docs.clear(); h.alerts.length = 0; h.days = []; h.uid = 'guest-a';
  vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'demo');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('day-blocks')) return { ok: true, json: async () => ({ ok: true, days: h.days }) };
    let status = 0; let body = '';
    const res = { writeHead(code: number) { status = code; return this; }, end(text: string) { body = text; return this; }, setHeader() {} };
    await handler({ method: 'POST', headers: {}, body: JSON.parse(String(init?.body)) } as never, res as never);
    return { ok: status === 200, status, json: async () => JSON.parse(body) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('QR 을 본 뒤 견적을 바꾼 손님의 신고', () => {
  it('같은 화면에서 견적을 바꾸면 번호가 이어지고, 처음 견적의 날짜·금액·픽업까지 저장된다(열두 번 바꿔도)', async () => {
    const view = await open(FIRST);
    const ref = reference();
    for (let i = 0; i < 12; i += 1) {
      view.rerender(ui({ ...SECOND, priceKRW: 350000 + i * 13500 }));
      await waitFor(() => expect(link()?.getAttribute('href')).toContain(String(charterUsdFromKrw(350000 + i * 13500))));
    }
    expect(reference()).toBe(ref);
    report();
    await waitFor(() => expect(h.docs.size).toBe(1));
    const saved = h.docs.get(ref)!;
    expect(saved).toMatchObject({ productType: 'charter_seoul_city', dateStart: '2027-01-23', priceKRW: 350000 + 11 * 13500 });
    expect(saved.qrShown).toHaveLength(13);
    expect((saved.qrShown as unknown[])[0]).toMatchObject({ productType: 'charter_dmz', date: '2027-01-21', priceKRW: 343200, passengers: 2, pickupLocation: 'Lotte Hotel Myeongdong', memo: 'Flight KE085' });
    expect(h.alerts.join('\n')).toContain('2027-01-21 charter_dmz 2명');
  });
  it('마감된 날로 바꾸면 QR 은 없고 처음 번호와 처음 견적으로 신고한다', async () => {
    const view = await open(FIRST);
    const ref = reference();
    h.days = ['2027-01-23'];
    view.rerender(ui(SECOND));
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
    report();
    await waitFor(() => expect(h.docs.get(ref)).toMatchObject({ productType: 'charter_dmz', dateStart: '2027-01-21', priceKRW: 343200, pickupLocation: 'Lotte Hotel Myeongdong' }));
  });
  it('같은 화면에서 다른 손님이 로그인하면 앞 손님의 번호와 예약 내용은 보이지도 실리지도 않는다', async () => {
    const view = await open(FIRST);
    const ref = reference();
    vi.spyOn(Math, 'random').mockReturnValue((Number(ref.slice(-3)) === 550 ? 0.9 : 0.5));
    h.uid = 'guest-b';
    view.rerender(ui(SECOND));
    await waitFor(() => expect(link()).not.toBeNull());
    expect(reference()).not.toBe(ref);
    report();
    await waitFor(() => expect(h.docs.size).toBe(1));
    expect(JSON.stringify([...h.docs.values()])).not.toContain('Lotte');
    vi.restoreAllMocks();
  });
  it('새 결제 화면은 새 번호로 시작하고, 두 번째 신고도 따로 저장된다', async () => {
    const first = await open(FIRST);
    const ref = reference();
    report();
    await waitFor(() => expect(h.docs.size).toBe(1));
    first.unmount();
    vi.spyOn(Math, 'random').mockReturnValue((Number(ref.slice(-3)) === 550 ? 0.9 : 0.5));
    await open(SECOND);
    expect(reference()).not.toBe(ref);
    report();
    await waitFor(() => expect(h.docs.size).toBe(2));
    const second = [...h.docs.values()][1];
    expect(second).toMatchObject({ productType: 'charter_seoul_city', dateStart: '2027-01-23' });
    expect(second.qrShown).toBeUndefined();
    vi.restoreAllMocks();
  });
});
