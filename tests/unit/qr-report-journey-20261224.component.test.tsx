// @vitest-environment jsdom
/**
 * QR 로 송금한 뒤 다른 견적을 연 손님 (2026-12-24) — 결제 단추부터 서버가 저장한 기록까지 한 줄로.
 * 전에는 견적을 다시 열면 단추가 새로 그려져 예약 번호와 처음 견적이 사라지고, 운영자는 입금을 맞춰 볼 수 없었다.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

void React;
const h = vi.hoisted(() => ({ docs: new Map<string, Record<string, unknown>>(), alerts: [] as string[], days: [] as string[] }));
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
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));

import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import { endQrSession, keepQrSession, readQrSession } from '../../src/lib/qrSession';
const { default: handler } = await import('../../api/manual-payment-request.js');

const link = () => document.querySelector('a[href^="https://paypal.me/"]');
const reference = () => /CT-\d{8}-\d{3}/.exec(document.body.textContent || '')![0];
const open = async (over: Record<string, unknown>) => {
  const view = render(<MemoryRouter><PayPalBookingButton {...{ passengers: 2, userEmail: 'guest@example.com', lang: 'en', ...over } as never} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /Pay via QR/ }));
  await waitFor(() => expect(link()).not.toBeNull());
  return view;
};
const FIRST = { productType: 'charter_dmz', dateStart: '2027-01-21', dateEnd: '2027-01-21', priceKRW: 343200, pickupLocation: 'Lotte Hotel Myeongdong', memo: 'Flight KE085' };
const SECOND = { productType: 'charter_seoul_city', dateStart: '2027-01-23', dateEnd: '2027-01-23', priceKRW: 350000, pickupLocation: 'Hongdae L7' };

beforeEach(() => {
  h.docs.clear(); h.alerts.length = 0; h.days = [];
  vi.stubEnv('VITE_PAYPAL_ME_USERNAME', 'demo');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('day-blocks')) return { ok: true, json: async () => ({ ok: true, days: h.days }) };
    let status = 0; let body = '';
    const res = { writeHead(code: number) { status = code; return this; }, end(text: string) { body = text; return this; }, setHeader() {} };
    await handler({ method: 'POST', headers: {}, body: JSON.parse(String(init?.body)) } as never, res as never);
    return { ok: status === 200, status, json: async () => JSON.parse(body) };
  }));
});
afterEach(() => { cleanup(); endQrSession(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('송금 뒤 다른 견적을 연 손님의 신고', () => {
  it('예약 번호가 이어지고, 처음 견적의 날짜·금액·픽업까지 저장된다', async () => {
    const first = await open(FIRST);
    const ref = reference();
    first.unmount();
    await open(SECOND);
    expect(reference()).toBe(ref);
    fireEvent.click(screen.getByRole('button', { name: /Report payment|I've paid|sent/i }));
    await waitFor(() => expect(h.docs.size).toBe(1));
    const saved = h.docs.get(ref)!;
    expect(saved).toMatchObject({ productType: 'charter_seoul_city', dateStart: '2027-01-23', priceKRW: 350000 });
    expect(saved.qrShown).toEqual([
      expect.objectContaining({ productType: 'charter_dmz', date: '2027-01-21', priceKRW: 343200, passengers: 2, pickupLocation: 'Lotte Hotel Myeongdong', memo: 'Flight KE085' }),
      expect.objectContaining({ productType: 'charter_seoul_city', date: '2027-01-23', priceKRW: 350000, pickupLocation: 'Hongdae L7' }),
    ]);
    expect(h.alerts.join('\n')).toContain('2027-01-21 charter_dmz 2명');
    // 신고가 끝났으면 다음 예약은 이 기록을 잇지 않는다.
    await waitFor(() => expect(readQrSession()).toBeNull());
  });
  it('마감된 날로 바꿔 다시 열어도 QR 은 없고 처음 번호와 신고는 남는다', async () => {
    const first = await open(FIRST);
    const ref = reference();
    first.unmount();
    h.days = ['2027-01-23'];
    render(<MemoryRouter><PayPalBookingButton {...{ passengers: 2, userEmail: 'guest@example.com', lang: 'en', ...SECOND } as never} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Pay via QR/ }));
    await screen.findByTestId('qr-day-blocked');
    expect(link()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Report payment|I've paid|sent/i }));
    await waitFor(() => expect(h.docs.get(ref)).toMatchObject({ productType: 'charter_dmz', dateStart: '2027-01-21', priceKRW: 343200, pickupLocation: 'Lotte Hotel Myeongdong' }));
  });
  it('두 시간이 지나면 버린다', () => {
    vi.useFakeTimers();
    keepQrSession({ bookingRef: 'CT-20261224-123', product: 'charter_dmz', sent: { details: {}, key: 'k', shown: [] } });
    vi.advanceTimersByTime(2 * 3_600_000 - 1);
    expect(readQrSession()?.bookingRef).toBe('CT-20261224-123');
    vi.advanceTimersByTime(2);
    expect(readQrSession()).toBeNull();
    vi.useRealTimers();
  });
});
