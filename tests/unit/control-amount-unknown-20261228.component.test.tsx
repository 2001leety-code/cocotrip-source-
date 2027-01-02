// @vitest-environment jsdom
/**
 * 2026-12-28: 관리 앱이 모르는 금액을 0원으로 보이지 않고 합계에 섞지 않는다. 플랜 찾기는 못 찾았을 때 앞 손님의 목록을 남기지 않는다.
 * 달력에서 손으로 넣은 예약(createdBy admin)에는 금액 칸이 없어 0 이 저장되고, 원화로만 받은 예약에는 달러 금액이 없다.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForSheetBack } from '../helpers/waitForSheetBack';
import { LanguageProvider } from '../../src/hooks/useLanguage';
import { salesSummary } from '../../src/lib/controlGlance';
import { addBooking, allUnknown, recordedUSD } from '../../api/_shared/booking-amount.js';
import { AMOUNT_UNKNOWN, bucketMoney } from '../../src/lib/booksRate';
import { aggregateAdminSales } from '../../api/_shared/adminSalesAggregate.js';
import { aggregateMorningBriefing } from '../../api/_shared/morningBriefingAggregate.js';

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
const PAID = booking('PAID', { amountUSD: '100', amountKRW: 145000, capturedExchangeRate: 1450 });
const FREE = booking('FREE', { amountUSD: 0, amountKRW: 0 });
const HAND = booking('HAND', { amountUSD: 0, createdBy: 'admin' });
const WON = booking('WON', { amountUSD: null, amountKRW: 300000 });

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

describe('what counts as unknown', () => {
  it('a missing amount and a hand-made booking are unknown, a free coupon is 0', () => {
    expect([PAID, FREE, HAND, WON, { amountUSD: '' }, { amountUSD: 'abc' }, {}, null].map((b) => recordedUSD(b))).toEqual([100, 0, null, null, null, null, null, null]);
    expect(recordedUSD({ amountUSD: 50, createdBy: 'admin' })).toBe(50);
  });
  it('is counted as a booking, left out of the sum, and said only when there is one', () => {
    const bucket = { usd: 0, count: 0 };
    addBooking(bucket, PAID); addBooking(bucket, FREE);
    expect(bucket).toEqual({ usd: 100, count: 2 });
    addBooking(bucket, HAND); addBooking(bucket, WON);
    expect(bucket).toEqual({ usd: 100, count: 4, unknown: 2 });
  });
});

it('the screens and the server agree on when nothing is known', () => {
  for (const count of [0, 1, 2, 3]) for (const unknown of [undefined, 0, 1, 2, 3]) {
    const bucket = { usd: 0, count, unknown };
    expect(bucketMoney(bucket, () => '$0') === AMOUNT_UNKNOWN).toBe(allUnknown(bucket));
  }
});

const rows = [PAID, HAND, WON].map((row) => ({ ...row, _createdAtMs: Date.parse('2026-12-28T01:00:00Z') }));
const sales = () => { const told = aggregateAdminSales(rows, { now: new Date(NOW), days: 30 }); return { ok: true, ...told, data: told }; };

describe('매출', () => {
  it('the server says how many amounts it does not know', () => {
    const told = aggregateAdminSales(rows, { now: new Date(NOW), days: 30 });
    expect(told.kpi.today).toEqual({ usd: 100, count: 3, unknown: 2 });
    expect(told.recent.map((r: Row) => [r.bookingRef, r.amountUSD, r.amountKRW]).sort()).toEqual([['HAND', null, null], ['PAID', 100, 145000], ['WON', null, 300000]]);
  });
  it.each(['long', 'short'] as const)('%s view: never $0.00 for an unknown amount, and the sum says what it left out', async (view) => {
    h.api = (url) => (url.includes('admin-sales') ? sales() : null);
    await show(() => import('../../src/pages/AdminSales'), view);
    await waitFor(() => expect(text()).toContain('금액 모름 2건 뺌'));
    if (view === 'short') { fireEvent.click(screen.getByRole('tab', { name: /최근/ })); await act(async () => undefined); }
    expect(text()).toContain('₩300,000');
    expect(text()).toMatch(/금액 모름(?! 2건)/);
    expect(text()).not.toMatch(/\$0\.00(?! · 0건)/);
  });
});

describe('어제 한 장', () => {
  const told = () => aggregateMorningBriefing({ bookingDocs: rows.slice(1).map((row) => ({ ...row, _createdAtMs: Date.parse('2026-12-27T03:00:00Z'), createdAt: at('2026-12-27T03:00:00Z') })) } as never, { now: new Date(NOW) } as never) as Row;
  it.each(['long', 'short'] as const)('%s view: a day whose amounts are all unknown is not a 0 dollar day', async (view) => {
    const data = told();
    expect(data.revenue).toEqual({ usd: 0, count: 2, unknown: 2 });
    h.api = (url) => (url.includes('admin-briefing') ? { ok: true, unread: [], ...data, data: { unread: [], ...data } } : null);
    await show(() => import('../../src/pages/AdminBriefing'), view);
    await waitFor(() => expect(text()).toContain('금액 모름 2건 뺌'));
    expect(text()).toMatch(/금액 모름(?! 2건)/);
  });
});

describe('아침 텔레그램', () => {
  it('a day and a month whose amounts are all unknown are not $0.00', async () => {
    const { buildMessage } = await import('../../api/_crons/morning-briefing.js');
    const mail = (docs: Row[]) => String(buildMessage(aggregateMorningBriefing({ bookingDocs: docs.map((row) => ({ ...row, createdAt: at('2026-12-27T03:00:00Z') })) } as never, { now: new Date(NOW) } as never), 1450, null, null, null, [], null, {}));
    const none = mail([HAND, WON]);
    expect(none).toContain('어제 매출 <b>금액 모름</b> · 2건(달러 금액 모름 2건 뺌)');
    expect(none).toContain('이번달 금액 모름(2건)');
    expect(none).not.toMatch(/\$0\.00|₩0/);
    expect(mail([PAID, HAND])).toContain('어제 매출 <b>$100.00</b> · 2건(달러 금액 모름 1건 뺌)');
    expect(mail([PAID])).not.toContain('모름');
  });
});

describe('통계', () => {
  it.each(['long', 'short'] as const)('%s view: the average is over the amounts we know', async (view) => {
    h.store.bookings = [PAID, HAND, WON];
    await show(() => import('../../src/pages/AdminAnalytics'), view);
    await waitFor(() => expect(text()).toContain('금액 모름 2건 뺌'));
    expect(text()).toContain('$100'); // 전에는 100 / 3 = $33
    expect(text()).not.toContain('$33');
  });
});

describe('정산', () => {
  const load = (short: boolean) => async () => { const { default: ProfitSettlement } = await import('../../src/components/admin/ProfitSettlement'); return { default: () => <ProfitSettlement short={short} /> }; };
  it.each(['long', 'short'] as const)('%s view: a booking with no amount leaves the profit, and its written costs stay in the costs', async (view) => {
    h.store.bookings = [PAID, HAND, WON];
    h.store.booking_costs = [{ id: 'PAID', driverFee: 45000 }, { id: 'HAND', driverFee: 70000, overtimeKRW: 20000 }];
    await show(load(view === 'short'), view);
    await waitFor(() => expect(text()).toContain('받은 돈이 안 적힌 예약 1건은 순이익과 마진에서 뺐어요. 회계 엑셀에도 금액 모름으로 적혀요.'));
    expect(text()).toContain(view === 'long' ? '순이익 (1건 뺌)400,000원' : '순이익 (1건 뺌)+₩400,000'); // 145,000 + 300,000 - 45,000. 전에는 350,000
    expect(text()).toContain(view === 'long' ? '총 비용115,000원' : '₩115,000'); // 45,000 + 70,000. 적어 둔 기사비는 사라지지 않는다
    expect(text()).toContain('465,000'); // 받은 돈을 아는 445,000 + 추가 수금 20,000
    if (view === 'long') { expect(screen.getByText('Guest WON').closest('tr')).not.toHaveTextContent('$0'); return; }
    fireEvent.click(screen.getByText(/Guest WON/)); // 원화만 적힌 예약의 창
    const sheet = () => screen.getByRole('dialog').textContent;
    expect(sheet()).toContain('₩300,000');
    expect(sheet()).not.toContain('$0');
  });
  it.each(['long', 'short'] as const)('%s view: when no amount is known, the month did not earn 0 won', async (view) => {
    h.store.bookings = [HAND];
    h.store.booking_costs = [{ id: 'HAND', driverFee: 70000 }];
    await show(load(view === 'short'), view);
    await waitFor(() => expect(text()).toMatch(/순이익 \(1건 뺌\)금액 모름/));
    expect(text()).toMatch(/매출금액 모름/);
    expect(text()).toContain('70,000');
    expect(text()).not.toMatch(/-₩?70,000원?평균/);
  });
  it('says nothing when every amount is known', async () => {
    h.store.bookings = [PAID, WON];
    await show(load(false), 'long');
    await waitFor(() => expect(text()).toContain('445,000'));
    expect(text()).not.toMatch(/금액 모름|뺐어요/);
  });
});

describe('정산과 복구', () => {
  it.each(['long', 'short'] as const)('%s view: an amount we do not know is not ₩0', async (view) => {
    const suspect = (id: string, more: Row) => ({ id, bookingRef: id, status: 'CONFIRMED', productType: 'charter_dmz', createdAt: '2026-12-27T00:00:00Z', reasons: [], ...more });
    const list = [suspect('S1', { amountKRW: 0, amountUSD: null }), suspect('S2', { amountKRW: null, amountUSD: '95' })];
    const data = { suspects: list, candidates: list, bookings: list, total: 2, totalScanned: 2, stuckRetries: [], retries: [], generatedAt: new Date(NOW).toISOString() };
    h.api = (url) => (url.includes('admin-scan-suspect-bookings') ? { ok: true, ...data, data } : null);
    await show(() => import('../../src/pages/AdminReconciliation'), view);
    await waitFor(() => expect(text()).toContain('금액 모름'));
    expect(text()).toContain('$95.00');
    expect(text()).not.toContain('₩0');
  });
});

describe('오늘', () => {
  it('the month says how many bookings its sum leaves out', () => {
    const base = { today: 2, last: [{ usd: 5, count: 1 }], month: '2026-12', daysInMonth: 31 };
    const got = salesSummary({ ...base, daily: [{ usd: 10, count: 1 }, { usd: 0, count: 2, unknown: 2 }] } as never);
    expect(got).toMatchObject({ total: 10, unknown: 2, blank: false, diffText: '' }); // 다 모르면 지난달과 비교하지 않는다
    expect(got.note).toContain('비교 못 해요');
    expect(salesSummary({ ...base, daily: [{ usd: 0, count: 1, unknown: 1 }] } as never).blank).toBe(true);
    expect(salesSummary({ ...base, daily: [{ usd: 10, count: 1 }], last: [{ usd: 0, count: 1, unknown: 1 }] } as never).diffText).toBe('');
  });
});

describe('플랜 찾기', () => {
  const plan = { planId: 'P-MIA', title: 'P-MIA', userEmail: 'mia@example.com', days: 3, revisionCredits: 1, paymentStatus: null, complaints: [], complaintsCount: 0, createdAt: null, itinerary: null };
  const ask = async (email: string, view: string) => {
    const box = view === 'short' ? screen.getByLabelText(/손님 이메일이나 플랜 번호/) : screen.getByPlaceholderText(/@|이메일|email/i);
    fireEvent.change(box, { target: { value: email } });
    await act(async () => { fireEvent.submit(box.closest('form') || box); if (!box.closest('form')) fireEvent.click(within(box.parentElement!).getByRole('button')); });
  };
  it.each([['long', 'fail'], ['long', 'none'], ['short', 'fail'], ['short', 'none']] as const)('%s view: when the next search ends in "%s", the list of the guest before is gone', async (view, end) => {
    h.api = (url) => (url.includes('mia%40') ? { ok: true, data: { plans: [plan] } } : end === 'none' ? { ok: true, data: { plans: [] } } : null);
    await show(() => import('../../src/pages/AdminPlans'), view);
    await ask('mia@example.com', view);
    await waitFor(() => expect(text()).toContain('P-MIA'));
    await ask('leo@example.com', view);
    await waitFor(() => expect(text()).not.toContain('P-MIA'));
    expect(text()).toMatch(end === 'none' ? /플랜이 없(습니다|어요)/ : /못했습니다|못 읽/);
  });
  it('a late answer about the guest before does not bring that plan back over the next guest', async () => {
    let answer: (body: unknown) => void = () => undefined;
    vi.stubGlobal('confirm', () => true);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init && init.method === 'POST') return { ok: true, status: 200, json: () => new Promise((done) => { answer = done; }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, data: url.includes('planId=') ? plan : { plans: url.includes('mia%40') ? [plan] : [] } }) };
    }));
    await show(() => import('../../src/pages/AdminPlans'), 'long');
    await ask('mia@example.com', 'long');
    await waitFor(() => expect(text()).toContain('P-MIA'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '상세' })); });
    const change = await screen.findByRole('spinbutton');
    fireEvent.change(change, { target: { value: '1' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /적용|조정/ })); });
    await ask('leo@example.com', 'long');
    await waitFor(() => expect(text()).not.toContain('P-MIA'));
    await act(async () => { answer({ ok: true, data: { revisionCredits: 2 } }); });
    await act(async () => { await new Promise((next) => { setTimeout(next, 30); }); });
    expect(text()).not.toContain('P-MIA');
  });
  it('typing a new address does not put it over the list of the guest before', async () => {
    h.api = () => ({ ok: true, data: { plans: [plan] } });
    await show(() => import('../../src/pages/AdminPlans'), 'long');
    await ask('mia@example.com', 'long');
    await waitFor(() => expect(text()).toContain('mia@example.com — 1개 플랜'));
    fireEvent.change(screen.getByPlaceholderText(/@|이메일|email/i), { target: { value: 'leo@example.com' } });
    expect(text()).toContain('mia@example.com — 1개 플랜');
  });
});
