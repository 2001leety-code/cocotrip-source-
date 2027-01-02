// @vitest-environment jsdom
/**
 * 달력에서 금액을 적은 예약이 화면마다 같은 값으로 나온다 (2027-01-02): 먼저 받은 돈 + 만나는 날 받을 잔금. 숫자와 이름은 지어낸 것이다.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aggregateAdminSales } from '../../api/_shared/adminSalesAggregate.js';
import { aggregateMorningBriefing } from '../../api/_shared/morningBriefingAggregate.js';
import { monthSales } from '../../api/_shared/control-glance.js';
import { SalesRoad } from '../../src/components/glance/SalesRoad';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { waitForSheetBack } from '../helpers/waitForSheetBack';

void React;
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ store: {} as Record<string, Record<string, unknown>[]>, api: (() => null) as (url: string) => unknown }));
const auth = vi.hoisted(() => ({ user: { email: 'admin@example.test', uid: 'a', getIdToken: async () => 'token' }, loading: false, error: null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }));
vi.mock('../../src/lib/firebase-auth', () => ({ auth: {} }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('sonner', () => ({ Toaster: () => null, toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('firebase/firestore', () => {
  const snap = (name: string) => { const docs = (h.store[name] || []).map((row, i) => ({ id: String(row.id || `${name}-${i}`), data: () => row })); return { docs, size: docs.length, empty: !docs.length, forEach: (each: (d: unknown) => void) => docs.forEach(each), metadata: { fromCache: false } }; };
  return {
    collection: (_db: unknown, name: string) => ({ name }), query: (source: unknown) => source, where: () => ({}), orderBy: () => ({}), limit: () => ({}), doc: () => ({}), serverTimestamp: () => null,
    addDoc: vi.fn(), updateDoc: vi.fn(), setDoc: vi.fn(), deleteDoc: vi.fn(), runTransaction: vi.fn(),
    getDocs: async (source: { name: string }) => snap(source.name), getDocsFromServer: async (source: { name: string }) => snap(source.name),
    onSnapshot: (source: { name: string }, ...rest: unknown[]) => { const next = rest.find((item) => typeof item === 'function') as (s: unknown) => void; queueMicrotask(() => act(() => next(snap(source.name)))); return () => undefined; },
  };
});

const NOW = Date.parse('2026-12-28T03:00:00Z');
const at = (iso: string) => ({ toMillis: () => Date.parse(iso), toDate: () => new Date(iso) });
const booking = (id: string, more: Row): Row => ({ id, bookingRef: id, productType: 'charter_dmz', status: 'CONFIRMED', tourDate: '2026-12-10', bookerName: `Guest ${id}`, createdAt: at('2026-12-28T01:00:00Z'), ...more });

const show = async (load: () => Promise<{ default: React.ComponentType }>, view: 'long' | 'short') => {
  const { default: Page } = await load();
  await act(async () => { render(<LanguageProvider scope="admin"><MemoryRouter initialEntries={[`/x?view=${view}`]}><Page /></MemoryRouter></LanguageProvider>); });
};
const text = () => (document.body.textContent || '').replace(/\s+/g, ' ');

beforeEach(() => {
  localStorage.clear(); h.store = {}; h.api = () => null;
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubEnv('VITE_ADMIN_EMAIL', 'admin@example.test');
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = h.api(String(url)) || (String(url).includes('exchange-rate') ? { krwPerUsd: 1450 } : null);
    return { ok: Boolean(body), status: body ? 200 : 500, json: async () => body || { ok: false, error: '못 읽음' } };
  }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(waitForSheetBack);


// 먼저 받은 50달러 + 잔금 135,000원(= 100달러) = 150달러. 환율 1,450원이면 72,500 + 135,000 = 207,500원.
const DUE = booking('DUE', { createdBy: 'admin', status: 'confirmed', adminStatus: 'confirmed', amountUSD: 50, amountKRW: null, paidCurrency: 'USD', balanceDueKRW: 135000, balancePaidKRW: 0, balanceMissed: false });
const IN = '만나는 날 받을 잔금 135,000원 포함';
const rows = [{ ...DUE, _createdAtMs: Date.parse('2026-12-28T01:00:00Z') }];

it('첫 화면: 이번 달 매출에 들어가고 금액 모름이 없다', async () => {
  await act(async () => { render(<MemoryRouter><SalesRoad sales={monthSales(rows, NOW) as never} play={false} /></MemoryRouter>); });
  expect(text()).toContain('$150');
  expect(text()).toContain(IN);
  expect(text()).not.toContain('모름');
});

describe.each(['long', 'short'] as const)('%s', (view) => {
  it('매출', async () => {
    const told = aggregateAdminSales(rows, { now: new Date(NOW), days: 30 });
    h.api = (url) => (url.includes('admin-sales') ? { ok: true, ...told, exchangeRate: 1450, exchangeRateAt: NOW } : null);
    await show(() => import('../../src/pages/AdminSales'), view);
    await waitFor(() => expect(text()).toContain(IN));
    expect(text()).toContain('$150');
    expect(text()).toContain('₩207,500'); // 잔금은 오늘 환율로 다시 바꾸지 않는다
    expect(text()).not.toContain('모름');
    if (view === 'short') {
      fireEvent.click(screen.getByRole('tab', { name: /최근/ }));
      fireEvent.click(await screen.findByText(/^손님 \d+명/));
      expect((await screen.findByRole('dialog')).textContent).toContain('그중 만나는 날 받을 잔금135,000원');
      expect(screen.getByRole('dialog').textContent).toContain('확정');
    }
  });

  it('어제 한 장', async () => {
    const data = aggregateMorningBriefing({ bookingDocs: [{ ...DUE, _createdAtMs: Date.parse('2026-12-27T03:00:00Z'), createdAt: at('2026-12-27T03:00:00Z') }] } as never, { now: new Date(NOW) } as never) as Row;
    expect(data.revenue).toMatchObject({ usd: 150, count: 1, dueKRW: 135000 });
    h.api = (url) => (url.includes('admin-briefing') ? { ok: true, unread: [], ...data, data: { unread: [], ...data } } : null);
    await show(() => import('../../src/pages/AdminBriefing'), view);
    await waitFor(() => expect(text()).toContain('$150'));
    expect(text()).toContain(IN);
  });

  it('통계', async () => {
    h.store.bookings = [DUE];
    await show(() => import('../../src/pages/AdminAnalytics'), view);
    await waitFor(() => expect(text()).toContain('$150'));
    expect(text()).not.toMatch(/금액 모름 \d/);
  });

  it('정산', async () => {
    h.store.bookings = [DUE];
    h.store.booking_costs = [{ id: 'DUE', driverFee: 100000 }];
    const { default: ProfitSettlement } = await import('../../src/components/admin/ProfitSettlement');
    await show(async () => ({ default: () => <ProfitSettlement short={view === 'short'} /> }), view);
    await waitFor(() => expect(text()).toContain('207,500'));
    expect(text()).toContain('107,500'); // 보증금만 세면 27,500원 손해로 보였다
    if (view === 'long') { expect(text()).toContain('만나는 날 받을 잔금 135,000원 포함'); return; }
    fireEvent.click(screen.getByText(/Guest DUE/));
    const sheet = (await screen.findByRole('dialog')).textContent;
    expect(sheet).toContain('먼저 받은 돈₩72,500 ($50)');
    expect(sheet).toContain('만나는 날 받을 잔금₩135,000');
  });
});

it('아침 텔레그램도 잔금이 들어간 값이라고 말한다', async () => {
  const { buildMessage } = await import('../../api/_crons/morning-briefing.js');
  const mail = String(buildMessage(aggregateMorningBriefing({ bookingDocs: [{ ...DUE, createdAt: at('2026-12-27T03:00:00Z') }] } as never, { now: new Date(NOW) } as never), 1450, null, null, null, [], null, {}));
  expect(mail).toContain('$150.00');
  expect(mail).toContain(IN);
});
