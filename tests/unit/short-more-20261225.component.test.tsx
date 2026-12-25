// @vitest-environment jsdom
// 짧게 보기 둘째 묶음: 정산, 신청과 문의, 전체 메뉴, 리뷰와 문의, 기사 연락. 숨기는 것 없이 나누기만 했는지, 못 읽은 것을 0 으로 말하지 않는지.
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
vi.mock('@/lib/authFetch', () => ({ authFetch: async () => ({ ok: false, status: 500, json: async () => null }) }));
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

const { default: Admin } = await import('../../src/pages/Admin');
const { default: AdminClaims } = await import('../../src/pages/AdminClaims');
const { default: AdminOpsHub } = await import('../../src/pages/AdminOpsHub');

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

describe('전체 메뉴', () => {
  it('지금 메뉴에 있는 곳은 짧은 메뉴에도 하나도 빠지지 않는다', async () => {
    const hrefs = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    const long = show(<Admin />, '/admin?view=long');
    await waitFor(() => expect(screen.getAllByText('0건').length).toBeGreaterThan(0));
    const before = new Set(hrefs());
    long.unmount();
    show(<Admin />, '/admin?view=short');
    const after = new Set<string | null>();
    for (const tab of screen.getAllByRole('tab')) { fireEvent.click(tab); hrefs().forEach((href) => after.add(href)); }
    // '배차와 정산' 하나였던 것은 다섯 갈래로 바로 간다.
    before.delete('/admin/ops');
    expect([...before].filter((href) => !after.has(href))).toEqual([]);
    for (const tab of ['dispatch', 'telegram', 'profit', 'funnel', 'review']) expect(after).toContain(`/admin/ops?tab=${tab}`);
  });

  it('입금 대기를 못 읽으면 0건이라고 하지 않고, 알림 시험은 물어보고 보낸다', async () => {
    store.lists.pending_bookings = null;
    show(<Admin />, '/admin?view=short');
    expect((await screen.findByRole('alert')).textContent).toContain('없다는 뜻이 아니에요');
    expect(screen.queryByText('0건')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '살펴보기' }));
    const sent = vi.mocked(fetch).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /알림 시험/ }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(sent);
  });
});

describe('신청과 문의', () => {
  const ask = (over: Data = {}) => ({ email: 'g@example.invalid', vehicle: 'tour_custom', status: 'NEW', eventDate: '2027-01-03', pax: 4, details: 'two kids', createdAt: at('2026-12-25T01:00:00Z'), ...over });

  it('새 것과 지난 것을 나누고, 답장이 갔는지 모르는 문의는 접지 않는다', async () => {
    put('charter_inquiries', [ask(), ask({ email: 'x@example.invalid', status: 'responded' }), ask({ email: 'u@example.invalid', responseWorkflow: { deliveryStatus: 'outcome_unknown', draftRevision: 1, draftSubject: 's', draftBody: 'b' } })]);
    put('pending_free_claims', [{ email: 'c@example.invalid', status: 'pending' }]);
    show(<AdminClaims />, '/admin/claims?view=short');
    await screen.findByText('g@example.invalid');
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['2새 문의', '1지난 문의', '1무료 신청', '0지난 신청']);
    fireEvent.click(screen.getByRole('button', { name: /답장이 갔는지 모르는 문의가 1건/ }));
    expect(within(sheet()).getByRole('button', { name: '실제 발송 안 됨' })).toBeVisible();
  });

  it('고치던 답장은 문의 내용을 보고 와도 남아 있고, 거절은 이유를 묻고 나서만 된다', async () => {
    put('charter_inquiries', [ask({ responseWorkflow: { draftRevision: 1, draftSubject: 'Hello', draftBody: 'Draft', deliveryStatus: 'not_sent' } })]);
    show(<AdminClaims />, '/admin/claims?view=short');
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('tab', { name: '답장' }));
    fireEvent.change(within(sheet()).getByLabelText('이메일 제목'), { target: { value: '고친 제목' } });
    fireEvent.click(within(sheet()).getByRole('tab', { name: '문의 내용' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '거절' }));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(store.updates).toEqual([]);
    fireEvent.click(within(sheet()).getByRole('tab', { name: '답장' }));
    expect(within(sheet()).getByLabelText('이메일 제목')).toHaveValue('고친 제목');
  });

  it('못 읽으면 수 대신 물음표와 경고', async () => {
    store.lists.charter_inquiries = null;
    show(<AdminClaims />, '/admin/claims?view=short');
    expect((await screen.findByRole('alert')).textContent).toContain('없다는 뜻이 아니에요');
    expect(screen.getByRole('tab', { name: /새 문의/ }).textContent).toBe('?새 문의');
  });

  it('알림에서 누른 문의는 바로 열린다', async () => {
    put('charter_inquiries', [ask(), ask({ email: 'second@example.invalid' })]);
    show(<AdminClaims />, '/admin/claims?view=short&tab=inquiries&focus=charter_inquiries-1');
    expect(await screen.findByRole('dialog', { name: 'second@example.invalid' })).toBeTruthy();
  });
});

describe('배차와 정산', () => {
  const month = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 7);
  const trip = { tourDate: `${month}-10`, productType: 'charter_dmz', bookerName: '손님', amountUSD: '200', amountKRW: 300000, status: 'CONFIRMED' };

  it('정산: 비용을 못 읽으면 순이익을 말하지 않고 고치기와 엑셀을 잠근다', async () => {
    put('bookings', [trip]);
    store.lists.booking_costs = null;
    show(<AdminOpsHub />, '/admin/ops?tab=profit&view=short');
    expect((await screen.findByRole('alert')).textContent).toContain('비용을 못 읽었어요');
    expect(screen.getAllByText('확인 실패').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole('button', { name: '회계 엑셀' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /DMZ/ }));
    expect(within(sheet()).getByRole('button', { name: '비용 고치기' })).toBeDisabled();
  });

  it('정산: 고친 칸만 저장하고, 저장하지 않고 닫으면 아무것도 적지 않는다', async () => {
    put('bookings', [trip]);
    store.lists.booking_costs = [{ id: 'bookings-0', data: { driverFee: 100000 } }];
    show(<AdminOpsHub />, '/admin/ops?tab=profit&view=short');
    await waitFor(() => expect(screen.getAllByText('+₩200,000').length).toBeGreaterThan(0));
    const edit = () => { fireEvent.click(screen.getByRole('button', { name: /DMZ/ })); fireEvent.click(within(sheet()).getByRole('button', { name: '비용 고치기' })); fireEvent.change(within(sheet()).getByLabelText('기사비'), { target: { value: '120000' } }); };
    edit();
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    expect(store.writes).toEqual([]);
    edit();
    fireEvent.click(within(sheet()).getByRole('button', { name: '비용 저장' }));
    await waitFor(() => expect(store.writes).toHaveLength(1));
    expect(store.writes[0][1]).toEqual({ driverFee: 120000, updatedAt: 'now' });
  });

  it('리뷰와 문의: 상태를 한 칸씩 옮기고, 못 읽으면 0 이라고 하지 않는다', async () => {
    put('cs_tickets', [{ bookingId: 'B-1', customer: '손님', issue: '픽업 늦음', priority: 'critical', status: 'open' }]);
    store.lists.reviews = null;
    show(<AdminOpsHub />, '/admin/ops?tab=review&view=short');
    fireEvent.click(await screen.findByRole('button', { name: /픽업 늦음/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '처리 시작' }));
    await waitFor(() => expect(store.updates).toHaveLength(1));
    expect(store.updates[0][1]).toEqual({ status: 'in_progress' });
    expect(screen.getByRole('tab', { name: /후기/ }).textContent).toBe('?후기');
    fireEvent.click(screen.getByRole('tab', { name: /후기/ }));
    expect(screen.getByRole('alert').textContent).toContain('없다는 뜻이 아니에요');
  });

  it('기사 연락: 답 갈래마다 세고, 화면은 위에서 고른다', async () => {
    const sentAt = at('2026-12-25T01:00:00Z');
    put('dispatch_messages', [{ driverName: '김기사', status: 'accepted', sentAt, orderID: 'O1' }, { driverName: '이기사', status: 'rejected', sentAt, orderID: 'O2' }, { driverName: '이기사', status: 'sent', sentAt, orderID: 'O3' }]);
    show(<AdminOpsHub />, '/admin/ops?tab=telegram&view=short');
    await waitFor(() => expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['3모두', '1답 기다림', '1수락', '1거절', '0답 없음']));
    fireEvent.click(screen.getByRole('tab', { name: /거절/ }));
    expect(screen.getByRole('button', { name: /이기사/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /김기사/ })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: '볼 화면' }), { target: { value: 'review' } });
    expect(await screen.findByRole('tab', { name: /새 문의/ })).toBeTruthy();
  });
});
