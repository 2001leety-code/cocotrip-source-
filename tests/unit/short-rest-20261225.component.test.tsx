// @vitest-environment jsdom
// 짧게 보기 셋째 묶음: 결제, 통계, 캘린더, 커뮤니티, 쿠폰 통계, AI 플랜 품질. 단추는 지금 확인을 그대로 거치는지, 못 읽은 것을 0 으로 말하지 않는지.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetJobs } from '@/lib/jobs';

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
/** 결제 화면에서 서버로 나간 요청(예약에 적는 것만) */
const actions = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('admin-booking-action')).map(([, init]) => JSON.parse(String(init!.body)));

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
afterEach(async () => { cleanup(); forgetJobs(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); await new Promise((next) => { setTimeout(next, 30); }); }); // 창이 닫힌 뒤의 뒤로 가기 정리까지 기다린다

describe('결제', () => {
  const pay = (over: Data = {}) => ({ bookingRef: 'CT-1', status: 'AWAITING_VERIFICATION', productType: 'charter_dmz', priceKRW: 250000, priceUSD: '170', customerEmail: 'g@example.invalid', passengers: 2, createdAt: at('2026-12-25T01:00:00Z'), ...over });

  it('기다리는 입금이 먼저이고, 입금 확인은 창에서 두 번 물은 뒤에만 나간다', async () => {
    put('pending_bookings', [pay(), pay({ bookingRef: 'CT-2', status: 'CONFIRMED' }), pay({ bookingRef: 'CT-3', paymentMethod: 'admin-bypass' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    await waitFor(() => expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['1입금 대기', '1결제 완료', '0환불', '0취소', '2모두']));
    expect(screen.getByRole('button', { name: '시험 1건 보기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /g@example.invalid/ }));
    const before = vi.mocked(fetch).mock.calls.length;
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    expect(within(sheet()).getByRole('heading', { name: '₩250,000, 받은 것이 맞나요?' })).toBeTruthy();
    expect(sheet().textContent).toContain('손님께 영수증과 플랜 메일이 바로 나가요');
    expect(vi.mocked(fetch).mock.calls).toHaveLength(before);
    fireEvent.click(within(sheet()).getByRole('button', { name: '뒤로' }));
    expect(vi.mocked(fetch).mock.calls).toHaveLength(before);
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error: 'state' }) })));
    fireEvent.click(within(sheet()).getByRole('button', { name: '네, 받았어요' }));
    // 서버가 안 됐다고 하면 도장을 찍지 않는다
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('안 됐어요');
    expect(actions()).toEqual([expect.objectContaining({ bookingRef: 'CT-1', action: 'mark-paid' })]);
  });

  it('서버가 됐다고 해야 도장이 찍히고, 두 번 빨리 눌러도 한 번만 나간다', async () => {
    put('pending_bookings', [pay()]);
    let done: (value: unknown) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { done = resolve; })));
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    const yes = within(sheet()).getByRole('button', { name: '네, 받았어요' });
    fireEvent.click(yes); fireEvent.click(yes);
    await waitFor(() => expect(actions()).toHaveLength(1));
    expect(within(sheet()).getByRole('status').textContent).toBe('확인하는 중');
    done({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) });
    await waitFor(() => expect(within(sheet()).getByRole('status').textContent).toBe('입금 확인'));
    expect(within(sheet()).queryByRole('button', { name: '네, 받았어요' })).toBeNull();
  });

  it('된 뒤에 목록이 아직 옛것이어도 같은 입금 확인을 다시 내지 않는다', async () => {
    put('pending_bookings', [pay()]);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) })));
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '네, 받았어요' }));
    await waitFor(() => expect(document.querySelector('.cg-stamp')).toBeTruthy());
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(sheet().textContent).toContain('방금 마친 예약이에요');
    expect(within(sheet()).queryByRole('button', { name: '입금 확인' })).toBeNull();
    expect(within(sheet()).queryByRole('button', { name: '취소' })).toBeNull();
  });

  it('직접 돌려줘야 했던 환불은 다시 열어도 그렇게 적혀 있고, 받은 돈보다 많이는 돌려줄 수 없다', async () => {
    put('pending_bookings', [pay({ status: 'REFUNDED', refundSource: 'manual', refundedKRW: 100000 }), pay({ bookingRef: 'CT-2', status: 'CONFIRMED' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /환불/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(sheet().textContent).toContain('환불, 직접 송금');
    expect(sheet().textContent).toContain('₩100,000을 직접 돌려주셨는지');
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('tab', { name: /결제 완료/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '환불하기' }));
    fireEvent.change(within(sheet()).getAllByRole('textbox')[0], { target: { value: '250001' } });
    expect(sheet().textContent).toContain('손님이 낸 ₩250,000보다 많아요');
    expect(within(sheet()).getByRole('button', { name: /꾹 눌러/ })).toBeDisabled();
  });

  it('직접 송금했다고 적은 뒤에는, 목록이 아직 옛것이어도 또 송금하라고 하지 않는다', async () => {
    put('pending_bookings', [pay({ status: 'CANCELED', refundSource: 'manual-pending' })]);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { refundSource: 'manual' } }) })));
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /취소/ }));
    expect((await screen.findByRole('button', { name: /g@example.invalid/ })).textContent).toContain('송금 확인할 것');
    fireEvent.click(screen.getByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '직접 송금했어요' }));
    const button = within(sheet()).getByRole('button', { name: /꾹 눌러/ });
    fireEvent.click(button, { detail: 0 });
    fireEvent.click(button, { detail: 0 });
    await waitFor(() => expect(document.querySelector('.cg-stamp')).toBeTruthy());
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    const row = await screen.findByRole('button', { name: /g@example.invalid/ });
    expect(row.textContent).toContain('방금 마침');
    expect(row.textContent).not.toContain('송금할 것');
    fireEvent.click(row);
    expect(sheet().textContent).not.toContain('송금할 것');
    expect(within(sheet()).queryByRole('button', { name: '직접 송금했어요' })).toBeNull();
  });

  it('직접 송금했다고 적다가 답이 끊기면, 또 송금하라고 하지 않는다', async () => {
    put('pending_bookings', [pay({ status: 'CANCELED', refundSource: 'manual-pending' })]);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /취소/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '직접 송금했어요' }));
    const button = within(sheet()).getByRole('button', { name: /꾹 눌러/ });
    fireEvent.click(button, { detail: 0 });
    fireEvent.click(button, { detail: 0 });
    await waitFor(() => expect(sheet().textContent).toContain('됐는지 답을 못 받았어요'));
    fireEvent.click(within(sheet()).getByRole('button', { name: '뒤로' }));
    expect(sheet().textContent).toContain('다시 보내지 마세요');
    expect(sheet().textContent).not.toContain('보내신 것이 맞으면');
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    expect((await screen.findByRole('button', { name: /g@example.invalid/ })).textContent).toContain('보냈는지 확인');
    expect(document.body.textContent).not.toContain('송금할 것');
  });

  it('긴 화면에서 기록만 된 환불은 어느 예약의 얼마인지 함께 말한다', async () => {
    put('pending_bookings', [pay({ status: 'CONFIRMED' })]);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { refundSource: 'manual' } }) })));
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('prompt', vi.fn((_text: string, first?: string) => first || ''));
    show(<AdminPayments />, '/admin/payments?view=long');
    fireEvent.click(await screen.findByRole('button', { name: /^전체/ }));
    fireEvent.click(await screen.findByRole('button', { name: /환불 처리|환불하기|^환불$/ }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    const said = String(vi.mocked(alert).mock.calls[0][0]);
    expect(said).toContain(`${pay({}).bookingRef} 예약은 기록과 손님 메일만`);
    expect(said).toContain(`₩${pay({}).priceKRW.toLocaleString('ko-KR')}을 PayPal`);
  });

  it('답을 못 받으면 됐다고도 안 됐다고도 하지 않고, 같은 단추를 다시 내지 않는다', async () => {
    put('pending_bookings', [pay()]);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '입금 확인' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '네, 받았어요' }));
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('됐는지 답을 못 받았어요');
    expect(within(sheet()).queryByRole('button', { name: '네, 받았어요' })).toBeNull();
    // 창을 닫았다 다시 열어도 잠겨 있다
    fireEvent.click(within(sheet()).getByRole('button', { name: '뒤로' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(within(sheet()).queryByRole('button', { name: '입금 확인' })).toBeNull();
    expect(within(sheet()).getByRole('alert').textContent).toContain('잠가 뒀어요');
  });

  it('돈을 PayPal 이 아니라 직접 돌려줘야 하는 환불에는 환불했다는 도장을 찍지 않는다', async () => {
    put('pending_bookings', [pay({ status: 'CONFIRMED' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /결제 완료/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '환불하기' }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { refundSource: 'manual' } }) })));
    const button = within(sheet()).getByRole('button', { name: /꾹 눌러/ });
    fireEvent.click(button, { detail: 0 });
    expect(actions()).toHaveLength(0);
    fireEvent.click(button, { detail: 0 });
    await waitFor(() => expect(document.querySelector('.cg-stamp')?.textContent).toBe('환불 기록만'));
    expect(sheet().textContent).toContain('돈은 아직 안 나갔어요');
    expect(sheet().textContent).toContain('₩250,000을 직접 돌려주세요');
    // 목록이 아직 옛것일 때 다시 열어도 보낼 돈을 잊지 않는다
    fireEvent.click(within(sheet()).getByRole('button', { name: '닫기' }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(within(sheet()).getByRole('alert').textContent).toContain('이체 내역부터 봐 주세요. 안 보내셨으면 ₩250,000을 직접 돌려주세요');
    expect(within(sheet()).queryByRole('button', { name: '환불하기' })).toBeNull();
  });

  it('환불은 짧게 스친 손가락으로는 안 되고, 꾹 눌러야 한 번 나간다', async () => {
    put('pending_bookings', [pay({ status: 'CONFIRMED' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /결제 완료/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '환불하기' }));
    const hold = () => within(sheet()).getByRole('button', { name: /꾹 눌러|그대로 누르고/ });
    fireEvent.pointerDown(hold(), { button: 0 });
    fireEvent.pointerUp(hold());
    fireEvent.click(hold(), { detail: 1 });
    await new Promise((r) => setTimeout(r, 1000));
    expect(actions()).toHaveLength(0);
    fireEvent.pointerDown(hold(), { button: 0 });
    await waitFor(() => expect(actions()).toEqual([expect.objectContaining({ action: 'mark-refunded', refundedKRW: 250000 })]), { timeout: 2000 });
  });

  it('환불 창은 돈이 저절로 돌아가는 예약과 직접 돌려줘야 하는 예약을 둘 다 말한다', async () => {
    put('pending_bookings', [pay({ status: 'CONFIRMED' })]);
    show(<AdminPayments />, '/admin/payments?view=short');
    fireEvent.click(await screen.findByRole('tab', { name: /결제 완료/ }));
    fireEvent.click(await screen.findByRole('button', { name: /g@example.invalid/ }));
    expect(within(sheet()).getByRole('button', { name: '환불하기' })).toBeTruthy();
    expect(sheet().textContent).toMatch(/결제 번호가 있으면: 환불하는 즉시 돈이 실제로 돌아가요. PayPal에서 따로 환불하지 마세요/);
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
    expect(await screen.findByText(new Date(`${today}T00:00:00`).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }))).toBeTruthy();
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
