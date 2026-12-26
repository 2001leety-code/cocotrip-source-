// @vitest-environment jsdom
/**
 * 관리 화면이 '못 읽음' 과 '읽는 중' 을 0·없음 으로 보이지 않는다 (2026-12-25).
 * 정산에서는 돈이 걸려 있다: 비용을 못 읽었는데 0 으로 계산하면 순이익이 부풀고 회계 엑셀까지 그대로 나간다.
 * 상품·코스 고치기에서는 빈 양식이 자동 저장으로 원래 내용을 덮는다.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;

type Doc = { id: string; data: () => Record<string, unknown> };
type Sub = { next: (snap: unknown) => void; fail: (error: Error) => void };
const h = vi.hoisted(() => ({
  user: { uid: 'admin', email: '2001leety@gmail.com', getIdToken: async () => 'synthetic-token' } as unknown,
  subs: [] as unknown[],
  costs: vi.fn(),
  costWrite: vi.fn(), costOnServer: {} as Record<string, unknown>,
  exportXlsx: vi.fn(),
  productDraft: vi.fn(), productPublished: vi.fn(), productSave: vi.fn(),
  zoneDraft: vi.fn(), zonePublished: vi.fn(), zoneSave: vi.fn(),
  currentUser: null as unknown,
  authFetch: vi.fn(),
}));
const sub = (i = -1) => h.subs.at(i) as Sub;

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: h.user, loading: false }) }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {}, storage: {} }));
vi.mock('@/lib/authFetch', () => ({ authFetch: h.authFetch }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() }, Toaster: () => null }));
vi.mock('../../src/components/admin/accountingExport', () => ({ exportAccountingXlsx: h.exportXlsx }));
vi.mock('@/lib/tours-firestore', () => ({ fetchDraft: h.productDraft, fetchTourById: h.productPublished, saveDraft: h.productSave, publishDraft: vi.fn() }));
vi.mock('@/lib/zone-courses-firestore', () => ({ fetchDraft: h.zoneDraft, fetchZoneCourseById: h.zonePublished, saveDraft: h.zoneSave, publishDraft: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}), query: () => ({}), where: () => ({}), orderBy: () => ({}), doc: () => ({}), setDoc: vi.fn(),
  runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<void>) => work({ get: async () => ({ data: () => h.costOnServer }), set: h.costWrite }), serverTimestamp: vi.fn(),
  getDocs: h.costs,
  onSnapshot: (_q: unknown, _o: unknown, next: Sub['next'], fail: Sub['fail']) => { h.subs.push({ next, fail }); return () => {}; },
}));

const snap = (docs: Doc[], fromCache = false) => ({ docs, empty: docs.length === 0, metadata: { fromCache }, forEach: (fn: (d: Doc) => void) => docs.forEach(fn) });
const month = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 7); // 화면과 같이 한국 날짜의 달
const booking = (id: string): Doc => ({ id, data: () => ({ productType: 'charter_dmz', tourDate: `${month()}-10`, amountUSD: 100, amountKRW: 145000, status: 'CONFIRMED', bookerName: 'Guest' }) });
const cost = (id: string, driverFee: number): Doc => ({ id, data: () => ({ driverFee }) });
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

beforeEach(() => {
  h.subs.length = 0;
  h.costOnServer = {};
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => reply({ krwPerUsd: 1450 })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('monthly settlement', () => {
  const open = async () => {
    const { default: ProfitSettlement } = await import('../../src/components/admin/ProfitSettlement');
    return render(<ProfitSettlement />);
  };
  const card = (label: string) => screen.getByText(label, { selector: 'p' }).parentElement!;

  it('says it is checking until the server answers, never 0 won', async () => {
    await open();
    for (const label of ['총 매출', '총 비용', '순이익', '평균 마진율']) expect(card(label)).toHaveTextContent('확인 중');
    expect(screen.queryByText(/예약 없음/)).toBeNull();
    await act(async () => sub().next(snap([], true))); // 연결이 끊긴 폰이 주는 빈 답
    expect(card('총 매출')).toHaveTextContent('확인 중');
    await act(async () => sub().next(snap([])));
    expect(card('총 매출')).toHaveTextContent('0원');
    expect(screen.getByText(new RegExp(`${month()} 예약 없음`))).toBeInTheDocument();
  });

  it('a failed booking read is not an empty month, and can be read again', async () => {
    await open();
    await act(async () => sub().fail(new Error('Missing or insufficient permissions.')));
    expect(card('순이익')).toHaveTextContent('확인 실패');
    expect(screen.queryByText(/예약 없음/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }));
    expect(h.subs).toHaveLength(2);
    h.costs.mockResolvedValue(snap([cost('B1', 45000)]));
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('100,000원');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('unknown costs are never counted as zero: no profit, no Excel, no editing over them', async () => {
    h.costs.mockRejectedValue(new Error('unavailable'));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('총 매출')).toHaveTextContent('145,000원'); // 매출은 확인됐다
    expect(card('총 비용')).toHaveTextContent('확인 실패');
    expect(card('순이익')).toHaveTextContent('확인 실패');
    expect(screen.getByRole('table')).not.toHaveTextContent('+145,000');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '비용 고치기' })).toBeDisabled();

    h.costs.mockResolvedValue(snap([cost('B1', 45000)]));
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }));
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('100,000원');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '비용 고치기' })).toBeEnabled();
  });

  // 2026-12-26: 못 받은 환율을 1,450원으로 채우던 것을 없앴다.
  it('without a real rate, only bookings that need one are held back, and typing a rate opens them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'rate_unavailable' }, false)));
    h.costs.mockResolvedValue(snap([]));
    const old: Doc = { id: 'OLD', data: () => ({ ...booking('OLD').data(), amountKRW: undefined }) };
    const stored: Doc = { id: 'B1', data: () => ({ ...booking('B1').data(), capturedExchangeRate: 1450 }) };
    await open();
    await act(async () => sub().next(snap([stored])));
    expect(card('총 매출')).toHaveTextContent('145,000원'); // 결제한 때의 원화가 있으면 오늘 환율이 필요 없다
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeEnabled();
    expect(screen.getByText(/환율을 못 받았어요/)).toBeInTheDocument();

    await act(async () => sub().next(snap([stored, old])));
    for (const label of ['총 매출', '순이익', '평균 마진율']) expect(card(label)).toHaveTextContent('환율 필요');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('환율'), { target: { value: '1340' } });
    expect(card('총 매출')).toHaveTextContent('279,000원'); // 145,000 + 100 × 1,340
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeEnabled();
  });

  it('a booking that arrives later waits for its own costs', async () => {
    h.costs.mockResolvedValueOnce(snap([cost('B1', 45000)]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('100,000원');
    h.costs.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => sub().next(snap([booking('B1'), booking('B2')])));
    expect(card('순이익')).toHaveTextContent('확인 중');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();
  });

  it('the bookings of the month before do not stay under the name of the new month', async () => {
    h.costs.mockResolvedValue(snap([]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    expect(screen.getByRole('table')).toHaveTextContent('Guest');
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(card('총 매출')).toHaveTextContent('확인 중');
  });

  it('coming back to a month, the costs read before do not count until they are read again', async () => {
    h.costs.mockResolvedValueOnce(snap([cost('B1', 0)]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('145,000원');
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }));
    fireEvent.click(screen.getByRole('button', { name: '지난달' }));
    h.costs.mockRejectedValueOnce(new Error('unavailable')); // 그사이 다른 기기에서 기사비가 45,000 이 됐다
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('확인 실패');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '비용 고치기' })).toBeDisabled();
  });

  it('an editor that is already open cannot save once the costs could not be read again', async () => {
    h.costs.mockResolvedValueOnce(snap([cost('B1', 45000)]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    fireEvent.click(screen.getByRole('button', { name: '비용 고치기' }));
    h.costs.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => sub().next(snap([booking('B1')])));
    expect(screen.queryByRole('button', { name: '비용 저장' })).toBeNull();
    expect(screen.getByRole('button', { name: '비용 고치기' })).toBeDisabled();
    expect(screen.queryByDisplayValue('45000')).toBeNull();
    expect(h.costWrite).not.toHaveBeenCalled();
  });

  it('saves only the cells that were changed, so a cost fixed on another device stays', async () => {
    h.costs.mockResolvedValue(snap([cost('B1', 45000)]));
    h.costOnServer = { driverFee: 65000 }; // 다른 기기에서 기사비만 고쳤다
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    fireEvent.click(screen.getByRole('button', { name: '비용 고치기' }));
    fireEvent.change(screen.getByPlaceholderText('주차'), { target: { value: '5000' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '비용 저장' })); });
    expect(h.costWrite).toHaveBeenCalledTimes(1);
    const [, written, how] = h.costWrite.mock.calls[0] as unknown as [unknown, Record<string, unknown>, unknown];
    expect(Object.keys(written).sort()).toEqual(['parkingCost', 'updatedAt']);
    expect(how).toEqual({ merge: true });
    expect(card('순이익')).toHaveTextContent('95,000원');
  });

  it('does not write over the same cost changed on another device after the editor was opened', async () => {
    const alerts: string[] = [];
    vi.stubGlobal('alert', (text: string) => { alerts.push(text); });
    h.costs.mockResolvedValue(snap([cost('B1', 45000)]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    fireEvent.click(screen.getByRole('button', { name: '비용 고치기' }));
    h.costOnServer = { driverFee: 65000 };
    h.costs.mockResolvedValue(snap([cost('B1', 65000)]));
    fireEvent.change(screen.getByDisplayValue('45000'), { target: { value: '50000' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '비용 저장' })); });
    expect(h.costWrite).not.toHaveBeenCalled();
    expect(alerts.join()).toContain('다른 곳에서 비용이 바뀌어');
    await act(async () => sub().next(snap([booking('B1')])));
    expect(card('순이익')).toHaveTextContent('80,000원'); // 145,000 - 65,000
  });

  it('an open editor shows the cost just read, and keeps only what the person typed', async () => {
    h.costs.mockResolvedValueOnce(snap([cost('B1', 45000)]));
    await open();
    await act(async () => sub().next(snap([booking('B1')])));
    fireEvent.click(screen.getByRole('button', { name: '비용 고치기' }));
    fireEvent.change(screen.getByPlaceholderText('주차'), { target: { value: '5000' } });
    let answer: (value: unknown) => void = () => {};
    h.costs.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await act(async () => sub().next(snap([booking('B1')])));
    expect(screen.queryByDisplayValue('45000')).toBeNull(); // 다시 읽는 동안 옛 기사비를 보이지 않는다
    h.costOnServer = { driverFee: 65000 };
    await act(async () => answer(snap([cost('B1', 65000)])));
    expect(screen.getByDisplayValue('65000')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('45000')).toBeNull();
    expect(screen.getByPlaceholderText('주차')).toHaveValue(5000);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '비용 저장' })); });
    expect(Object.keys(h.costWrite.mock.calls[0][1] as object).sort()).toEqual(['parkingCost', 'updatedAt']);
  });

  it('while the costs are read again, the ones read before are not used', async () => {
    h.costs.mockResolvedValueOnce(snap([cost('B1', 0), cost('B2', 0)]));
    await open();
    await act(async () => sub().next(snap([booking('B1'), booking('B2')])));
    expect(card('순이익')).toHaveTextContent('290,000원');
    let answer: (value: unknown) => void = () => {};
    h.costs.mockReturnValueOnce(new Promise((ok) => { answer = ok; }));
    await act(async () => sub().next(snap([booking('B1')]))); // 다른 예약이 취소돼 다시 읽는다
    expect(card('순이익')).toHaveTextContent('확인 중');
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();
    await act(async () => answer(snap([cost('B1', 45000)])));
    expect(card('순이익')).toHaveTextContent('100,000원');
  });
});

describe('writing in the community', () => {
  it('a draft does not stay for the next person who signs in on the same tab', async () => {
    const { CommunityComposePage } = await import('../../src/pages/CommunityPage');
    const person = (uid: string) => ({ uid, email: `${uid}@example.test`, getIdToken: async () => 't' });
    const page = () => <MemoryRouter initialEntries={['/community/new']}><CommunityComposePage /></MemoryRouter>;
    const admin = h.user;
    try {
      h.user = person('A');
      const view = render(page());
      const text = () => view.container.querySelector<HTMLTextAreaElement>('#community-body')!;
      fireEvent.change(text(), { target: { value: 'my draft' } });
      h.user = null;
      view.rerender(page());
      h.user = person('A');
      view.rerender(page());
      expect(text().value).toBe('my draft'); // 같은 사람이 다시 들어오면 그대로
      h.user = person('B');
      view.rerender(page());
      expect(text().value).toBe('');
    } finally { h.user = admin; }
  });
});

describe('morning briefing', () => {
  const aggregate = {
    revenue: { usd: 0, count: 0 }, trends: { week: { usd: 0, count: 0 }, month: { usd: 0, count: 0 } }, byProduct: {},
    aiPlanner: { paidCount: 0, feeUsd: 0 }, newUsers: 3, errors: { total: 0, bySeverity: {}, top: [] },
    customer: { newTickets: 0, reviewsSent: 0 }, meta: { excludedBypass: 0, excludedCanceled: 0 },
    marketing: { skipped: true }, exchangeRate: 1450, generatedAt: '2026-12-25T00:00:00Z',
  };
  const open = async (body: unknown) => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(body)));
    const { default: AdminBriefing } = await import('../../src/pages/AdminBriefing');
    render(<MemoryRouter><AdminBriefing /></MemoryRouter>);
    await screen.findByText('매출');
  };

  it('names what could not be read instead of showing 0', async () => {
    await open({ ...aggregate, unread: ['bookings', 'errors', 'tickets'] });
    expect(screen.getByRole('alert')).toHaveTextContent('0 이라는 뜻이 아닙니다');
    expect(screen.queryByText('$0.00')).toBeNull();
    expect(screen.queryByText('어제 예약 없음')).toBeNull();
    expect(screen.getByText('어제 오류를 확인하지 못했습니다')).toBeInTheDocument();
    expect(screen.getByText('3명')).toBeInTheDocument(); // 읽은 것은 그대로
  });

  it('when everything was read, zero is zero (also with a server that does not send the list yet)', async () => {
    await open(aggregate);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByText('$0.00')).toHaveLength(3);
    expect(screen.getByText('어제 예약 없음')).toBeInTheDocument();
  });

  it('the server says which reads failed', async () => {
    vi.resetModules();
    const good = { get: async () => ({ docs: [] }) };
    const chain = (name: string) => { const c: Record<string, unknown> = { where: () => c, get: async () => { if (name === 'bookings' || name === 'cs_tickets') throw new Error('down'); return good.get(); } }; return c; };
    vi.doMock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
    vi.doMock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({ collection: chain }) }));
    vi.doMock('../../api/_exchange-rate.js', () => ({ getBooksRate: async () => ({ krwPerUsd: 1450, source: 'test', fetchedAt: new Date() }) }));
    vi.doMock('../../api/_shared/morningBriefingMarketing.js', () => ({ fetchMarketingMetrics: async () => ({ skipped: true }) }));
    const { default: handler } = await import('../../api/admin-briefing.js') as { default: (req: unknown, res: unknown) => Promise<void> };
    let text = '';
    await handler({ method: 'GET', headers: {} }, { writeHead: () => {}, end: (b: string) => { text = b; } });
    expect(JSON.parse(text).unread).toEqual(['bookings', 'tickets']);
  });
});

describe('product and course editors', () => {
  const cases = [
    ['product', '/admin/products/edit/x', '/admin/products/edit/:tourId', h.productDraft, h.productPublished, h.productSave, () => import('../../src/pages/AdminProductEditor'), { slug: 'x', title: { ko: '원래 상품' } }],
    ['course', '/admin/zone-courses/edit/x', '/admin/zone-courses/edit/:blockId', h.zoneDraft, h.zonePublished, h.zoneSave, () => import('../../src/pages/AdminZoneCourseEditor'), { id: 'x', zone: '원래 코스', stops: [] }],
  ] as const;

  it.each(cases)('%s: a failed read opens no empty form that autosave could write over the original', async (_n, url, path, draft, published, save, load, doc) => {
    draft.mockRejectedValueOnce(new Error('unavailable'));
    published.mockResolvedValue(null);
    const { default: Editor } = await load();
    const view = render(<MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={<Editor />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('불러오지 못했습니다');
    expect(view.container.querySelector('input, select, textarea')).toBeNull();
    expect(screen.queryByRole('button', { name: /저장|공개/ })).toBeNull();
    expect(save).not.toHaveBeenCalled();

    draft.mockResolvedValueOnce(doc);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 읽기' }));
    await waitFor(() => expect(view.container.querySelector('input, select, textarea')).not.toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(cases)('%s: an address that does not exist is not a new draft', async (_n, url, path, draft, published, _s, load) => {
    draft.mockResolvedValueOnce(null);
    published.mockResolvedValue(null);
    const { default: Editor } = await load();
    const view = render(<MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={<Editor />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('찾지 못했습니다');
    expect(view.container.querySelector('input, select, textarea')).toBeNull();
  });

  it.each(cases)('%s: what was typed while an autosave was on its way is saved too', async (name, url, path, draft, _p, save, load, doc) => {
    draft.mockResolvedValueOnce(doc);
    const { default: Editor } = await load();
    render(<MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={<Editor />} /></Routes></MemoryRouter>);
    const field = await screen.findByDisplayValue(name === 'product' ? '원래 상품' : '원래 코스');
    vi.useFakeTimers();
    let finish = () => {};
    save.mockImplementationOnce(() => new Promise<void>((ok) => { finish = ok; }));
    fireEvent.change(field, { target: { value: '첫 고침' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    fireEvent.change(field, { target: { value: '마지막 고침' } });
    await act(async () => { finish(); });
    save.mockResolvedValue(undefined);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(save.mock.calls.map((call) => { const saved = call[1] as { title?: { ko: string }; zone?: string }; return saved.zone || saved.title?.ko; })).toEqual(['첫 고침', '마지막 고침']);
  });
});

describe('payments', () => {
  it('an administrator who is confirmed a moment later sees "loading", not an empty list', async () => {
    const admin = h.user;
    h.user = null;
    const { default: AdminPayments } = await import('../../src/pages/AdminPayments');
    const view = render(<MemoryRouter><AdminPayments /></MemoryRouter>);
    h.user = admin;
    view.rerender(<MemoryRouter><AdminPayments /></MemoryRouter>);
    expect(screen.getByText('불러오는 중')).toBeInTheDocument();
    expect(view.container).not.toHaveTextContent(/총 0건|예약이 없습니다|손님 예약 0/);
    await act(async () => sub().next(snap([])));
    expect(screen.getByText('총 0건')).toBeInTheDocument();
  });
});

describe('sign-in state of a screen opened after the sign-in is known', () => {
  it('starts signed in instead of flashing "signed out"', async () => {
    vi.resetModules();
    const user = { uid: 'u1', email: 'a@example.test' };
    vi.doMock('@/lib/firebase-auth', () => ({ auth: { currentUser: user } }));
    vi.doMock('firebase/auth', () => ({ onAuthStateChanged: () => () => {} }));
    vi.doUnmock('@/hooks/useAuth');
    const { useAuth } = await vi.importActual<typeof import('../../src/hooks/useAuth')>('../../src/hooks/useAuth');
    const seen: unknown[] = [];
    const Probe = () => { const s = useAuth(); seen.push([s.user, s.loading]); return null; };
    render(<Probe />);
    expect(seen[0]).toEqual([user, false]);
  });
});
