// @vitest-environment jsdom
// 짧게 보기 셋째 묶음: 결제, 통계, 캘린더, 커뮤니티, 쿠폰 통계, AI 플랜 품질. 단추는 지금 확인을 그대로 거치는지, 못 읽은 것을 0 으로 말하지 않는지.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
type Data = Record<string, unknown>;
const store = vi.hoisted(() => ({ lists: {} as Record<string, { id: string; data: Record<string, unknown> }[] | null>, updates: [] as unknown[][], writes: [] as unknown[][] }));
const auth = vi.hoisted(() => ({ user: { email: 'admin@test.invalid', uid: 'a', getIdToken: async () => 'token' }, loading: false, error: null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
const community = vi.hoisted(() => ({ body: null as unknown, posts: [] as unknown[] }));
vi.mock('@/lib/authFetch', () => ({ authFetch: async (_url: string, init?: { method?: string; body?: string }) => { if (init?.method === 'POST') { community.posts.push(JSON.parse(String(init.body))); return { ok: true, status: 200, json: async () => ({ ok: true }) }; } return { ok: community.body !== null, status: community.body === null ? 500 : 200, json: async () => ({ ok: community.body !== null, data: community.body }) }; } }));
vi.mock('@/components/admin/PromoBannerPanel', () => ({ PromoBannerPanel: () => <p>배너 고치기</p>, default: () => <p>배너 고치기</p> }));
vi.mock('@/components/admin/DriverLinkMaker', () => ({ DriverLinkMaker: () => null }));
vi.mock('@/components/admin/RuntimeFlagsPanel', () => ({ RuntimeFlagsPanel: () => <p>자동 접수 켜고 끄기</p> }));
vi.mock('firebase/firestore', () => {
  const snap = (name: string) => { const list = store.lists[name] || []; const docs = list.map((row) => ({ id: row.id, data: () => row.data })); return { docs, empty: !docs.length, forEach: (act: (d: unknown) => void) => docs.forEach(act), metadata: { fromCache: false } }; };
  return {
    collection: (_db: unknown, name: string) => ({ name }), query: (source: unknown) => source, where: () => ({}), orderBy: () => ({}), limit: () => ({}), serverTimestamp: () => 'now',
    doc: (_db: unknown, name: string, id: string) => ({ name, id }), addDoc: vi.fn(),
    updateDoc: async (...args: unknown[]) => { store.updates.push(args); },
    getDocs: async (source: { name: string }) => { if (store.lists[source.name] === null) throw new Error('permission-denied'); return snap(source.name); },
    onSnapshot: (source: { name: string }, _options: unknown, next: (s: unknown) => void, fail: (e: Error) => void) => { queueMicrotask(() => act(() => { if (store.lists[source.name] === null) fail(new Error('permission-denied')); else next(snap(source.name)); })); return () => undefined; },
    runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<void>) => work({ get: async () => ({ data: () => ({ driverFee: 100000 }) }), set: (...args: unknown[]) => { store.writes.push(args); } }),
  };
});

const { default: AdminPayments } = await import('../../src/pages/AdminPayments');
const { default: AdminAnalytics } = await import('../../src/pages/AdminAnalytics');
const { default: AdminCalendar } = await import('../../src/pages/AdminCalendar');
const { default: AdminPromoStats } = await import('../../src/pages/AdminPromoStats');
const { CommunityModerationPage } = await import('../../src/pages/CommunityPage');

const put = (name: string, rows: Data[]) => { store.lists[name] = rows.map((data, i) => ({ id: `${name}-${i}`, data })); };
const at = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const show = (page: React.ReactNode, path: string) => render(<MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>);
const sheet = () => screen.getByRole('dialog');

beforeEach(() => {
  localStorage.clear();
  store.lists = {}; store.updates = []; store.writes = [];
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.stubEnv('VITE_ADMIN_EMAIL', 'admin@test.invalid');
  vi.stubGlobal('confirm', vi.fn(() => false));
  vi.stubGlobal('prompt', vi.fn(() => null));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: '못 읽음' }) })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('결제', () => {
  const pay = (over: Data = {}) => ({ bookingRef: 'CT-1', status: 'AWAITING_VERIFICATION', productType: 'charter_dmz', priceKRW: 250000, priceUSD: '170', customerEmail: 'g@example.invalid', passengers: 2, createdAt: at('2026-12-25T01:00:00Z'), ...over });

  it('기다리는 입금이 먼저이고, 입금 확인은 창에서 두 번 물은 뒤에만 나간다', async () => {
    put('pending_bookings', [pay(), pay({ bookingRef: 'CT-2', status: 'CONFIRMED' }), pay({ bookingRef: 'CT-3', paymentMethod: 'admin-bypass' })]);
    vi.stubGlobal('prompt', vi.fn(() => ''));
    show(<AdminPayments />, '/admin/payments?view=short');
    await waitFor(() => expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['1입금 대기', '1결제 완료', '0환불', '0취소', '2모두']));
    expect(screen.getByRole('button', { name: '시험 1건 보기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /g@example.invalid/ }));
    const before = vi.mocked(fetch).mock.calls.length;
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(before);
  });

  it('환불 창은 돈이 저절로 돌아가는 예약과 직접 돌려줘야 하는 예약을 둘 다 말한다', async () => {
    put('pending_bookings', [pay({ status: 'CONFIRMED' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /결제 완료/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(within(sheet()).getByRole('button', { name: '환불하기' })).toBeTruthy();
    expect(sheet().textContent).toMatch(/결제 번호가 있으면: 환불하기를 누르는 즉시 돈이 실제로 돌아가요/);
    expect(sheet().textContent).toMatch(/결제 번호가 없으면: 기록과 손님 메일만 나가요. 돈은 PayPal에서 직접 돌려주셔야 해요/);
  });

  it('못 읽으면 0 이 아니라 물음표와 다시 읽기', async () => {
    store.lists.pending_bookings = null;
    show(<AdminPayments />, '/admin/payments?view=short');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('기다리는 입금이 없다는 뜻이 아니에요');
    expect(within(alert).getByRole('button', { name: '다시 읽기' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /입금 대기/ }).textContent).toBe('?입금 대기');
  });
});

describe('숫자 화면', () => {
  it('통계: 막대를 누르면 그 달의 건수와 금액, 못 읽으면 0 이라고 하지 않는다', async () => {
    const month = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 7);
    put('bookings', [{ productType: 'charter_dmz', tourDate: `${month}-10`, amountUSD: '200', status: 'CONFIRMED' }]);
    const page = show(<AdminAnalytics />, '/admin/analytics?view=short');
    expect(await screen.findByText(/1건$/, { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `${Number(month.slice(5))}월 1건` }));
    expect(screen.getByText(/1건$/, { selector: 'p' })).toBeTruthy();
    page.unmount();
    store.lists.bookings = null;
    show(<AdminAnalytics />, '/admin/analytics?view=short');
    expect((await screen.findByRole('alert')).textContent).toContain('못 읽어');
    expect(screen.queryByText('0건')).toBeNull();
  });

  it('쿠폰 통계: 못 읽으면 0장이라고 하지 않는다', async () => {
    show(<AdminPromoStats />, '/admin/promo-stats?view=short');
    expect((await screen.findByRole('alert')).textContent).toContain('0장이라는 뜻이 아니에요');
  });
});

describe('예약 캘린더', () => {
  it('달력과 일정을 나누고, 일정을 누르면 지금까지의 그날 창이 열린다', async () => {
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    put('bookings', [{ productType: 'charter_dmz', tourDate: today, status: 'CONFIRMED', bookerName: '손님하나', paxCount: 2 }]);
    show(<AdminCalendar />, '/admin/calendar?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: '다가오는 일정' }));
    fireEvent.click(await screen.findByRole('button', { name: /손님하나 2명/ }));
    expect(await screen.findByText(`${today} 일정`)).toBeTruthy();
    expect(screen.getByRole('button', { name: '일정 삭제' })).toBeTruthy();
    expect(store.updates).toEqual([]);
  });

  it('앞 예약의 배차 답이 늦게 와도 다음 예약의 창에 쓰지 않는다. 실패는 숨기지 않고 어느 예약인지 알린다', async () => {
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    put('bookings', ['첫손님', '둘째손님'].map((bookerName) => ({ productType: 'charter_dmz', tourDate: today, status: 'CONFIRMED', bookerName, paxCount: 2 })));
    put('drivers', [{ name: '김기사', active: true }]);
    const waiting: ((body: unknown) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((done) => { waiting.push((body) => done({ ok: true, status: 200, json: async () => body })); })));
    const warned = vi.fn();
    vi.stubGlobal('alert', warned);
    show(<AdminCalendar />, '/admin/calendar?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: '다가오는 일정' }));
    const ask = async (index: number) => {
      fireEvent.click(await screen.findByRole('button', { name: /첫손님 2명/ }));
      fireEvent.click((await screen.findAllByRole('button', { name: '배차 입력' }))[index]);
      const save = await screen.findByRole('button', { name: '배차 저장' });
      await waitFor(() => expect(within(save.closest('form') as HTMLElement).queryByRole('option', { name: /김기사/ })).toBeTruthy());
      fireEvent.change(within(save.closest('form') as HTMLElement).getAllByRole('combobox')[0], { target: { value: 'drivers-0' } });
      return save;
    };
    const send = async (body: unknown) => {
      const before = waiting.length;
      fireEvent.submit((await ask(0)).closest('form') as HTMLElement);
      await waitFor(() => expect(waiting.length).toBe(before + 1));
      const form = screen.getByRole('button', { name: '배차 저장' }).closest('form') as HTMLElement;
      fireEvent.click((form.previousElementSibling as HTMLElement).querySelector('button') as HTMLElement);
      await waitFor(() => expect(screen.queryByRole('button', { name: '배차 저장' })).toBeNull());
      await ask(1);
      await act(async () => { waiting[before](body); await new Promise((done) => { setTimeout(done, 20); }); });
      expect(screen.queryByText(/배차했습니다|저장하지 못했습니다/)).toBeNull();
      fireEvent.click(((screen.getByRole('button', { name: '배차 저장' }).closest('form') as HTMLElement).previousElementSibling as HTMLElement).querySelector('button') as HTMLElement);
      await waitFor(() => expect(screen.queryByRole('button', { name: '배차 저장' })).toBeNull());
    };
    await send({ ok: true });
    expect(warned).not.toHaveBeenCalled();
    await send({ ok: false, error: '막힘' });
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0][0])).toContain(today);
    expect(String(warned.mock.calls[0][0])).toContain('막힘');
  });
});

describe('커뮤니티', () => {
  it('신고를 창에서 처리하고, 못 읽으면 0 이라고 하지 않는다', async () => {
    community.body = { queue: [], reports: [{ reportId: 'r1', postId: 'p1', replyId: null, reason: 'spam', createdAt: 1, post: { title: '신고된 글', body: '내용', status: 'active', authorName: '쓴이' } }], autoHidden: [], autoHiddenNext: null, stats: { pendingReview: 0, openReports: 1 } };
    const page = show(<CommunityModerationPage />, '/admin/community?view=short');
    fireEvent.click(await screen.findByRole('button', { name: /신고된 글/ }));
    const buttons = within(sheet()).getAllByRole('button');
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(community.posts).toEqual([{ action: 'resolve_report', reportId: 'r1' }]));
    page.unmount();
    community.body = null;
    show(<CommunityModerationPage />, '/admin/community?view=short');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((node) => (node.textContent || '').charAt(0))).toEqual(['?', '?', '?']);
  });
});
