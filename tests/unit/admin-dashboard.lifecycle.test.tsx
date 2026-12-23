// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();
const firestoreState = vi.hoisted(() => ({ bookings: [] as Array<(snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void>, pending: [] as Array<(snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void> }));
const authState = vi.hoisted(() => ({ user: { getIdToken: vi.fn(async () => 'synthetic-token') }, loading: false, error: null }));

vi.stubGlobal('fetch', fetchMock);
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => authState }));
vi.mock('../../src/lib/firebase', () => ({ db: {} }));
vi.mock('../../src/lib/firebase-auth.js', () => ({ auth: { get currentUser() { return authState.user; } } }));
vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(), collection: (_db: unknown, name: string) => name, serverTimestamp: vi.fn(), query: (name: string, ...parts: unknown[]) => (parts.some((part) => Array.isArray(part)) ? 'refund_copies' : name), orderBy: vi.fn(), where: (_field: string, _op: string, value: unknown) => value, Timestamp: { fromMillis: (ms: number) => ms },
  onSnapshot: vi.fn((source: unknown, _options: unknown, send: (snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void) => {
    const onNext: typeof send = ({ docs }) => send({ docs, forEach: (fn: (doc: unknown) => void) => docs.forEach(fn) } as never);
    if (source === 'refund_copies') onNext({ docs: [] });
    if (source === 'bookings') firestoreState.bookings.push(onNext); // 매출과 오늘 환불은 실제 예약에서 센다
    if (source === 'pending_bookings') firestoreState.pending.push(onNext);
    return vi.fn();
  }),
}));

const { default: Admin } = await import('../../src/pages/Admin');

function snapshot() {
  const confirmedAtMs = new Date('2026-09-21T09:00:00.000Z').getTime();
  return { docs: [{ id: 'booking-1', data: () => ({ status: 'CONFIRMED', paymentMethod: 'paypal', amountUSD: '100', createdAt: { toMillis: () => confirmedAtMs } }) }] };
}

function renderAdmin() {
  return render(<MemoryRouter><LanguageProvider><Admin /></LanguageProvider></MemoryRouter>);
}

beforeEach(() => {
  cleanup();
  fetchMock.mockImplementation(async (url: string) => url.includes('posthog')
    ? { ok: true, json: async () => ({ ok: true, data: { today: { uniqueVisitors: 1, pageviews: 2 }, week: { uniqueVisitors: 1, pageviews: 2 }, month: { uniqueVisitors: 1, pageviews: 2 }, topPages: [], excludedAdmin: null } }) }
    : { ok: true, json: async () => ({ data: { bookings: [], total: 0 } }) });
  authState.loading = false;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); firestoreState.bookings = []; firestoreState.pending = []; });

describe('Admin dashboard lifecycle', () => {
  it('same user의 auth loading 완료는 booking만 다시 읽고, 새 사용자는 visitors와 booking을 모두 다시 읽는다', async () => {
    const userA = { getIdToken: vi.fn(async () => 'token-a') };
    const userB = { getIdToken: vi.fn(async () => 'token-b') };
    authState.user = userA;
    authState.loading = true;
    const view = renderAdmin();

    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('posthog')).length).toBe(1));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/admin-bookings')).length).toBe(0);

    authState.loading = false;
    view.rerender(<MemoryRouter><LanguageProvider><Admin /></LanguageProvider></MemoryRouter>);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/admin-bookings')).length).toBe(1));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('posthog')).length).toBe(1);

    authState.user = userB;
    view.rerender(<MemoryRouter><LanguageProvider><Admin /></LanguageProvider></MemoryRouter>);
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('posthog')).length).toBe(2);
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/admin-bookings')).length).toBe(2);
    });
  });

  it('fixed confirmedAt snapshot is recalculated against the following day clock', async () => {
    let now = new Date('2026-09-21T12:00:00.000Z').getTime();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    renderAdmin();
    await waitFor(() => expect(firestoreState.bookings.length).toBeGreaterThan(1));

    act(() => { firestoreState.bookings.forEach((send) => send(snapshot())); });
    const card = screen.getByText('오늘 실결제').parentElement?.parentElement;
    expect(card).toHaveTextContent('1건');

    now = new Date('2026-09-22T12:00:00.000Z').getTime();
    act(() => { document.dispatchEvent(new Event('visibilitychange')); }); // 폰을 다시 켜면 새 자료가 없어도 날짜가 바뀐다
    await waitFor(() => expect(card).toHaveTextContent('0건'));
  });

  it('오늘 환불은 페이팔로 바로 결제한 예약까지 세고, 끝나지 않은 환불은 세지 않는다', async () => {
    const now = Date.parse('2026-12-23T14:00:00+09:00');
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    renderAdmin();
    await waitFor(() => expect(firestoreState.bookings.length).toBeGreaterThan(1));
    const card = () => screen.getByText('오늘 환불').parentElement?.parentElement;
    const today = { toMillis: () => now - 3600_000 };
    const doc = (id: string, data: Record<string, unknown>) => ({ id, data: () => ({ amountUSD: '100', refundedAt: today, ...data }) });
    act(() => { firestoreState.pending.forEach((send) => send({ docs: [
      doc('CT-SAME', { status: 'REFUNDED', paypalTransactionId: 'DIRECT' }), // 아래 DIRECT 와 같은 예약
      doc('CT-OLD', { status: 'REFUNDED' }),
    ] })); });
    expect(card()).toHaveTextContent('확인 중'); // 실제 예약을 아직 못 읽었다
    act(() => { firestoreState.bookings.forEach((send) => send({ docs: [
      doc('DIRECT', { status: 'REFUNDED', refundedUSDTotal: 100 }),
      doc('PART', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 40 }),
      doc('WAIT', { status: 'PARTIALLY_REFUNDED', refundStatus: 'PENDING', refundSource: 'paypal-api' }),
    ] })); });
    expect(card()).toHaveTextContent('3건');
  });
});
