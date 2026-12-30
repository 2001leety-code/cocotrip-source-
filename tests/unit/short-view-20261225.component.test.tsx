// @vitest-environment jsdom
// 관리 화면 '짧게 보기': 갈래와 수가 먼저, 자세한 것은 창에서, 돈과 손님 메일의 경고는 접지 않는다. 꺼져 있으면 지금 화면.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForSheetBack } from '../helpers/waitForSheetBack';
import { forgetJobs, runJob } from '@/lib/jobs';
import AdminAllBookings from '@/pages/AdminAllBookings';
import AdminReconciliation from '@/pages/AdminReconciliation';
import AdminSales from '@/pages/AdminSales';
import { bookingGroup } from '@/lib/bookingGroup';
import { readFileSync } from 'node:fs';
import { kstDate } from '@/lib/controlGlance';
import { plainTrouble } from '@/lib/plainTrouble';
import { PagedRows } from '@/components/short/ShortParts';

void React;
const auth = vi.hoisted(() => ({ user: { getIdToken: async () => 'token' }, loading: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/authFetch', () => ({ authFetch: async () => ({ ok: false, status: 500, json: async () => null }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('sonner', () => ({ Toaster: () => null, toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const DAY = 86_400_000;
const on = (days: number) => kstDate(Date.now() + days * DAY);
const booking = (id: string, over: object = {}) => ({
  source: 'cocotrip', kind: 'paypal', id, bookingRef: id, label: `상품 ${id}`, date: on(3), amountKRW: 135000, priceUSD: 100, status: 'CONFIRMED', detail: `손님 ${id}`,
  createdAtMs: 1, isTest: false, captureID: 'CAP', parentOrderID: null, refundable: true, guestManaged: false, manageLinkPending: false, ...over,
});
const suspect = (id: string, over: object = {}) => ({
  state: 'failed', missingSteps: ['email'], lastFailureReason: null, telegram: 'complete', bookingId: id, bookingRef: id, productType: 'x', productLabel: `상품 ${id}`, amountKRW: 1000, amountUSD: '1',
  userEmail: 'g@example.invalid', tourDate: on(3), provider: 'paypal', captureID: 'C', createdAt: new Date().toISOString(), requiresReconciliation: false, ...over,
});
let answers: Record<string, unknown>;
let posts: { url: string; body: unknown }[];

beforeEach(() => {
  localStorage.clear();
  posts = [];
  answers = {};
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.stubGlobal('confirm', vi.fn(() => false));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') { posts.push({ url, body: JSON.parse(String(init.body)) }); return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }; }
    const body = answers[url.split('?')[0]];
    return { ok: body !== undefined, status: body === undefined ? 500 : 200, json: async () => (body === undefined ? { ok: false, error: '서버가 답하지 않음' } : body) };
  }));
});
afterEach(() => { cleanup(); forgetJobs(); vi.unstubAllGlobals(); });
afterAll(waitForSheetBack);

const show = (page: React.ReactNode, path = '/x?view=short') => render(<MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>);
const tab = (name: RegExp) => screen.getByRole('tab', { name });
const bookings = (items: object[], extra: object = {}) => { answers['/api/admin-all-bookings'] = { ok: true, data: { items, total: items.length, counts: { cocotrip: items.length, mood: 0 }, ...extra } }; };
const scan = (over: object = {}) => { answers['/api/admin-scan-suspect-bookings'] = { ok: true, data: { candidates: [], reconciliation: [], stuckRetries: [], scanned: 21, rangeSince: '2026-05-03T00:00:00Z', rangeUntil: new Date().toISOString(), ...over } }; };

describe('언제 짧게 보이나', () => {
  it('스위치가 꺼져 있으면 지금 화면, 켜져 있으면 짧게, ?view=long 은 언제나 지금 화면', async () => {
    bookings([booking('A')]);
    show(<AdminAllBookings />, '/x');
    expect(await screen.findByText('상품 A')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    cleanup();
    localStorage.setItem('cocotrip.controlHome', 'glance');
    show(<AdminAllBookings />, '/x');
    expect(await screen.findByRole('tab', { name: /떠날 예약/ })).toBeTruthy();
    cleanup();
    show(<AdminAllBookings />, '/x?view=long');
    await screen.findByText('상품 A');
    expect(screen.queryByRole('tab')).toBeNull();
  });
});

describe('쉬운 말', () => {
  it('영어로만 온 실패는 쉬운 말로 바꾸고 원래 글을 남긴다. 한글은 그대로', () => {
    expect(plainTrouble('PayPal refund HTTP 422: X')).toBe('PayPal에서 환불이 안 됐어요. PayPal에서 이 결제를 먼저 봐 주세요. (PayPal refund HTTP 422: X)');
    expect(plainTrouble('환불 금액이 달라요')).toBe('환불 금액이 달라요');
  });
});

describe('모든 예약', () => {
  it('상태와 날짜로 네 갈래. 모르는 상태도 사라지지 않는다', () => {
    const at = (status: string, date: string) => bookingGroup({ status, date }, '2026-12-25');
    expect([at('CONFIRMED', '2026-12-25'), at('confirmed', '2026-12-24'), at('AWAITING_VERIFICATION', '2026-12-01'), at('REFUNDED', '2027-01-01'), at('cancelled', '2027-01-01'), at('completed', '2026-12-28'), at('새 상태', '2027-01-01')])
      .toEqual(['next', 'past', 'wait', 'off', 'off', 'past', 'next']);
  });

  it('갈래의 수를 합하면 전체이고, 많은 목록은 옆으로 넘긴다', async () => {
    bookings([...Array.from({ length: 14 }, (_, i) => booking(`N${i}`, { date: on(i) })), booking('W', { kind: 'pending', status: 'AWAITING_VERIFICATION' }), booking('P', { date: on(-3) }), booking('R', { status: 'REFUNDED' })]);
    show(<AdminAllBookings />);
    await screen.findByRole('tab', { name: /떠날 예약/ });
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['14떠날 예약', '1입금 대기', '1지난 예약', '1취소·환불']);
    expect(screen.getByText('1 / 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }));
    expect(screen.getByText('2 / 3')).toBeTruthy();
    fireEvent.click(tab(/취소·환불/));
    expect(screen.getByText('상품 R')).toBeTruthy();
  });

  it('비어 있다가 채워진 목록도 남은 높이를 재서 나눈다(아래 줄이 가려지지 않게)', () => {
    vi.stubGlobal('ResizeObserver', class { act: () => void; constructor(act: () => void) { this.act = act; } observe() { this.act(); } disconnect() { /* 지켜보기 끝 */ } });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(62 * 4);
    const list = (items: string[]) => <PagedRows label="목록" items={items} keyOf={(item) => item} render={(item) => <span>{item}</span>} empty="없음" />;
    const view = render(list([]));
    view.rerender(list(Array.from({ length: 9 }, (_, i) => `줄 ${i}`)));
    expect(screen.getByText('1 / 3')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('목록의 줄은 내용보다 낮아지지 않는다: 낮아지면 다음 줄이 앞줄의 단추를 덮는다', () => {
    render(<PagedRows label="목록" items={['가', '나']} rowHeight={78} keyOf={(item) => item} render={(item) => <button type="button">{item}</button>} empty="없음" />);
    const row = screen.getByRole('button', { name: '가' }).closest('li') as HTMLElement;
    expect(row.style.minHeight).toBe('78px');
    expect((row.parentElement as HTMLElement).style.gridAutoRows).toBe('max-content');
  });

  it('줄이 쪽보다 길면 그 쪽만 아래로 밀린다: 못 밀면 아래 기사님의 예약에 닿을 수 없다', () => {
    const css = readFileSync('src/styles/control-short.css', 'utf8');
    const page = /\.cs-pages > ul \{([^}]*)\}/.exec(css)?.[1] || '';
    expect(page).toContain('overflow-y: auto');
    // 상자째 아래로 밀면 짧은 다음 쪽이 빈 화면으로 보인다.
    expect(/\.cs-pages \{([^}]*)\}/.exec(css)?.[1]).not.toContain('overflow-y');
  });

  it('환불 단추는 창에서 누르고, 지금까지의 확인 창과 경고가 그대로 나온다. 누르기만 해서는 나가지 않는다', async () => {
    bookings([booking('A')]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('button', { name: /상품 A/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '상품 A' })).getByRole('button', { name: '취소하고 전액 환불' }));
    expect(screen.queryByRole('dialog', { name: '상품 A' })).toBeNull();
    const ask = within(screen.getByRole('dialog', { name: '취소와 전액 환불' }));
    expect(ask.getByText(/PayPal로 전액이 돌아가요/)).toBeTruthy();
    expect(ask.getByRole('button', { name: '꾹 눌러 전액 환불' })).toBeDisabled(); // 까닭을 적기 전에는 안 눌린다
    expect(posts).toHaveLength(0);
  });

  it('확인할 예약과 환불할 수 없는 까닭은 접히지 않는다', async () => {
    bookings([booking('L', { guestManaged: true, manageLinkPending: true, date: on(-9) }), booking('F', { linkLookupFailed: true, refundable: false })], { partialErrors: { mood: 'x' } });
    show(<AdminAllBookings />);
    expect(await screen.findByText('못 읽은 예약이 있어요: 무드 예약')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /확인해 주실 예약이 2건/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /상품 F/ }));
    expect(within(screen.getByRole('dialog', { name: '상품 F' })).getByText('연결 예약 확인 실패 — 환불 보류')).toBeTruthy();
  });

  it('일부 예약을 못 읽었으면 0건도 "없어요"도 말하지 않고, 센 것은 "더 있을 수 있음"으로 보인다', async () => {
    answers['/api/admin-all-bookings'] = { ok: true, data: { items: [booking('A')], total: 1, counts: { cocotrip: 1, mood: 0 }, partialErrors: { mood: 'x' } } };
    show(<AdminAllBookings />);
    await screen.findByRole('tab', { name: /떠날 예약/ });
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['1+떠날 예약', '?입금 대기', '?지난 예약', '?취소·환불']);
    fireEvent.click(tab(/입금 대기/));
    expect(screen.queryByText('입금을 기다리는 예약이 없어요.')).toBeNull();
    expect(screen.getByText(/없다고 할 수 없어요/)).toBeTruthy();
  });

  it('환불한 뒤 목록을 새로 읽지 못해도 같은 예약을 다시 환불할 수 없고, 다른 예약의 환불도 새로 읽을 때까지 잠근다', async () => {
    bookings([booking('A'), booking('B')]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('button', { name: /상품 A/ }));
    fireEvent.click(screen.getByRole('button', { name: '취소하고 전액 환불' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '시험' } });
    answers = {};
    const hold = screen.getByRole('button', { name: '꾹 눌러 전액 환불' });
    fireEvent.click(hold, { detail: 0 });
    expect(posts).toHaveLength(0);
    fireEvent.click(hold, { detail: 0 });
    await screen.findByText(/새로 읽지 못했어요/, undefined, { timeout: 4000 });
    expect(posts).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: /상품 A/ }));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: '취소하고 전액 환불' })).toBeNull();
    expect(within(screen.getByRole('dialog')).getByText(/방금 취소와 환불을 마쳤어요/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: /상품 B/ }));
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: '취소하고 전액 환불' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('취소만 된 예약은 직접 송금했다는 기록이 생길 때까지만 송금할 돈이라고 말한다', async () => {
    bookings([booking('A', { kind: 'pending', status: 'CANCELED', handRefundOwed: true }), booking('B', { kind: 'pending', status: 'CANCELED', handRefundOwed: false })]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('tab', { name: /취소·환불/ }));
    fireEvent.click(screen.getByRole('button', { name: /상품 A/ }));
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain('이체 내역부터 봐 주세요');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: /상품 B/ }));
    expect(screen.getByRole('dialog').textContent).not.toContain('송금');
  });

  it('긴 화면에서 취소만 되고 목록을 못 읽어도, 직접 송금하라는 창이 뜬다', async () => {
    bookings([booking('A', { kind: 'pending' })]);
    vi.stubGlobal('alert', vi.fn());
    show(<AdminAllBookings />, '/x?view=long');
    fireEvent.click(await screen.findByRole('button', { name: '배차실패 취소' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '시험' } });
    answers = {};
    vi.mocked(fetch).mockImplementation(async (_url, init) => (init?.method === 'POST' ? new Response(JSON.stringify({ ok: true, data: { refundSource: 'manual-pending' } }), { status: 200 }) : new Response('{"ok":false}', { status: 500 })));
    const go = screen.getAllByRole('button').filter((node) => /취소/.test(node.textContent || '') && !(node as HTMLButtonElement).disabled);
    fireEvent.click(go[go.length - 1]);
    await waitFor(() => expect(vi.mocked(alert).mock.calls.length + screen.queryAllByRole('button', { name: /맞|확정|실행|진행/ }).length).toBeGreaterThan(0));
    if (!vi.mocked(alert).mock.calls.length) fireEvent.click(screen.getAllByRole('button', { name: /맞|확정|실행|진행/ })[0]);
    await waitFor(() => expect(vi.mocked(alert).mock.calls[0]?.[0]).toContain('직접 돌려주세요'));
  });

  it('긴 화면에서도 직접 송금할 예약은 기록이 생길 때까지 그렇게 적혀 있다', async () => {
    bookings([booking('A', { kind: 'pending', status: 'CANCELED', handRefundOwed: true })]);
    show(<AdminAllBookings />, '/x?view=long');
    expect(await screen.findByText(/직접 송금했다는 기록이 아직 없어요/)).toBeTruthy();
    bookings([booking('A', { kind: 'pending', status: 'CANCELED', handRefundOwed: false })]);
    fireEvent.click(screen.getByRole('button', { name: /새로고침|Refresh/ }));
    await waitFor(() => expect(screen.queryByText(/직접 송금했다는 기록이 아직 없어요/)).toBeNull());
  });

  it('결제 화면에서 됐는지 모르는 환불은 모든 예약에서도 다시 시킬 수 없다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runJob('pay:A:CONFIRMED', async () => ({ ok: false, unsure: true }));
    bookings([booking('A', { kind: 'pending' })]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('button', { name: /상품 A/ }));
    fireEvent.click(screen.getByRole('button', { name: '차를 못 구해 취소' }));
    expect(screen.queryByRole('button', { name: '꾹 눌러 전액 환불' })).toBeNull();
    expect(screen.getByRole('button', { name: '다시 읽어 확인하기' })).toBeTruthy();
  });

  it.each([
    ['상태는 그대로인데 이제 환불할 수 없으면', { refundable: false, linkLookupFailed: true }, /지금은 환불할 수 없어요. 연결 예약 확인 실패/],
    ['상태가 바뀌었으면', { status: 'REFUNDED', refundable: false }, /그사이 이 예약의 상태가 바뀌었어요/],
  ])('됐는지 모르는 환불은 그 예약이 빠진 답으로는 풀리지 않고, 다시 읽어 %s 단추를 내지 않는다', async (_name, over, words) => {
    bookings([booking('A'), booking('B')]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('button', { name: /상품 A/ }));
    fireEvent.click(screen.getByRole('button', { name: '취소하고 전액 환불' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '시험' } });
    const read = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => { if (init?.method === 'POST') throw new TypeError('Failed to fetch'); return read(url, init); });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const hold = screen.getByRole('button', { name: '꾹 눌러 전액 환불' });
    fireEvent.click(hold, { detail: 0 });
    fireEvent.click(hold, { detail: 0 });
    const check = await screen.findByRole('button', { name: '다시 읽어 확인하기' });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    bookings([booking('B')], { partialErrors: { bookings: 'x' } });
    fireEvent.click(check);
    await screen.findByText(/새로 확인하지 못했어요/);
    expect(screen.queryByRole('button', { name: '꾹 눌러 전액 환불' })).toBeNull();
    bookings([booking('A', over), booking('B')]);
    fireEvent.click(screen.getByRole('button', { name: '다시 읽어 확인하기' }));
    await screen.findByText(words);
    expect(screen.queryByRole('button', { name: '꾹 눌러 전액 환불' })).toBeNull();
    vi.restoreAllMocks();
  });

  it('자정이 지나면 "오늘"이 저절로 바뀐다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-25T14:59:00Z') });
    bookings([booking('A', { date: '2026-12-26' })]);
    show(<AdminAllBookings />);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /상품 A/ }).textContent).toContain('내일'));
    act(() => { vi.setSystemTime(Date.parse('2026-12-25T15:00:10Z')); vi.advanceTimersByTime(30_000); });
    expect(screen.getByRole('button', { name: /상품 A/ }).textContent).toContain('오늘');
    vi.useRealTimers();
  });

  it('날을 골라 둔 채 자정이 지나면 고른 것이 풀려 예약이 그대로 보인다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-25T14:59:00Z') });
    bookings([booking('A', { date: '2026-12-25' }), booking('B', { date: '2026-12-27' })]);
    show(<AdminAllBookings />);
    await vi.waitFor(() => screen.getByRole('button', { name: /상품 A/ }));
    fireEvent.click(screen.getByRole('button', { name: '12월 25일 1건' }));
    expect(screen.queryByRole('button', { name: /상품 B/ })).toBeNull();
    act(() => { vi.setSystemTime(Date.parse('2026-12-25T15:00:10Z')); vi.advanceTimersByTime(30_000); });
    expect(screen.getByRole('button', { name: /상품 B/ })).toBeTruthy();
    expect(screen.queryByText('앞으로 떠날 예약이 없어요.')).toBeNull();
    vi.useRealTimers();
  });

  it('일부를 못 읽었으면 날짜마다의 수도 다 센 것처럼 보이지 않는다', async () => {
    bookings([booking('A', { date: on(0) })], { partialErrors: { bookings: '못 읽음' } });
    show(<AdminAllBookings />);
    const days = await screen.findByRole('group', { name: '앞으로 이레' });
    expect(within(days).getAllByRole('button').map((node) => node.querySelector('span')?.textContent)).toEqual(['1+', '?', '?', '?', '?', '?', '?']);
  });

  it('알림에서 누른 예약은 다른 갈래나 시험 예약이어도 바로 열리고, 닫으면 다시 열리지 않는다', async () => {
    bookings([booking('A'), booking('B', { status: 'REFUNDED', isTest: true })]);
    show(<AdminAllBookings />, '/x?view=short&focus=B');
    expect(within(await screen.findByRole('dialog')).getByText('손님 B')).toBeTruthy();
    expect(tab(/취소·환불/).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(tab(/떠날 예약/));
    expect(screen.getByRole('button', { name: /상품 A/ })).toBeTruthy();
  });

  it('화면이 열린 채 다른 알림을 누르면 그 예약으로 바뀌고, 목록에 없으면 앞 예약의 창을 닫는다', async () => {
    bookings([booking('A'), booking('B', { status: 'REFUNDED' })]);
    const Alert = ({ to }: { to: string }) => { const go = useNavigate(); return <button type="button" onClick={() => go(`/x?view=short&focus=${to}`)}>{`알림 ${to}`}</button>; };
    show(<><Alert to="A" /><Alert to="B" /><Alert to="없음" /><AdminAllBookings /></>, '/x?view=short&focus=A');
    const press = (to: string) => fireEvent.click(screen.getByRole('button', { name: `알림 ${to}`, hidden: true }));
    expect(within(await screen.findByRole('dialog')).getByText('손님 A')).toBeTruthy();
    press('B');
    expect(within(screen.getByRole('dialog')).getByText('손님 B')).toBeTruthy();
    press('A');
    expect(within(screen.getByRole('dialog')).getByText('손님 A')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    press('A'); // 같은 알림을 다시 눌러도 다시 열린다
    expect(within(screen.getByRole('dialog')).getByText('손님 A')).toBeTruthy();
    press('없음');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('없음');
  });

  it('알림에서 누른 예약이 목록에 없으면 그렇다고 말한다', async () => {
    bookings([booking('A')]);
    show(<AdminAllBookings />, '/x?view=short&focus=CT-없음');
    expect((await screen.findByRole('alert')).textContent).toContain('CT-없음');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('출처를 바꾸거나 목록이 비었다가 차면 첫 쪽부터 보이고, 보이는 쪽을 누를 수 있다', async () => {
    bookings([...Array.from({ length: 14 }, (_, i) => booking(`N${i}`, { date: on(i) })), ...Array.from({ length: 8 }, (_, i) => booking(`M${i}`, { source: 'mood', kind: 'mood', date: on(i) }))]);
    show(<AdminAllBookings />);
    fireEvent.click(await screen.findByRole('button', { name: '다음 쪽' }));
    fireEvent.change(screen.getByRole('combobox', { name: '어디서 온 예약' }), { target: { value: 'mood' } });
    expect(screen.getByText('1 / 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: /상품 M0/ }).closest('ul')?.hasAttribute('inert')).toBe(false);
  });

  it('못 읽으면 없다고 하지 않는다', async () => {
    show(<AdminAllBookings />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('앞으로 떠날 예약이 없어요.')).toBeNull();
  });
});

describe('매출', () => {
  const bucket = (usd: number, count = 1) => ({ usd, count });
  const sales = (over: object = {}) => { answers['/api/admin-sales'] = { kpi: { today: bucket(10), week: bucket(20), month: bucket(30.5), ytd: bucket(40) }, daily: [{ date: '2026-12-24', usd: 5, count: 1 }, { date: '2026-12-25', usd: 10, count: 1 }],
    byProduct: { 전세: bucket(20, 2), 셔틀: bucket(10.5) }, recent: [{ bookingRef: 'REF-1', tourDate: '2026-12-30', productType: 't', productLabel: '경복궁 투어', paxCount: 2, amountUSD: 15, status: 'CANCELED', customerEmail: 'g@example.invalid', createdAt: null }],
    exchangeRate: 1480, totalBookings: 7, excluded: { adminBypass: 2, canceled: 1 }, generatedAt: new Date().toISOString(), ...over }; };

  it('네 숫자는 늘 보이고, 나머지는 갈래로 나눈다. 뺀 것과 환율 설명은 지우지 않는다', async () => {
    sales();
    show(<AdminSales />);
    expect(await screen.findByText('$30.5')).toBeTruthy();
    const road = screen.getByRole('slider');
    fireEvent.keyDown(road, { key: 'ArrowLeft' });
    fireEvent.keyDown(road, { key: 'ArrowLeft' });
    expect(road.getAttribute('aria-valuetext')).toBe('12월 24일 $5, 예약 1건');
    fireEvent.click(tab(/상품별/));
    expect(screen.getByText(/2건 · 66%/)).toBeTruthy();
    fireEvent.click(tab(/최근 예약/));
    fireEvent.click(screen.getByRole('button', { name: /경복궁 투어/ }));
    expect(within(screen.getByRole('dialog')).getByText('g@example.invalid')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '본인 시험 결제 2건, 취소 1건은 뺐어요' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/1달러 1,480원/);
  });

  it('갈래에도 수가 보이고, 기간을 바꾸면 다 읽을 때까지 앞 기간의 금액을 새 기간 아래에 두지 않는다', async () => {
    sales();
    show(<AdminSales />);
    await screen.findByText('모두 $15');
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['2건날마다', '2개상품별', '1건최근 예약', '보기제휴']);
    answers = {};
    fireEvent.change(screen.getByRole('combobox', { name: '기간' }), { target: { value: '7' } });
    expect(screen.queryByText('모두 $15')).toBeNull();
    expect(screen.getByText('최근 7일 매출을 읽는 중이에요.')).toBeTruthy();
    expect(await screen.findByText(/최근 7일 매출을 못 읽었어요/)).toBeTruthy();
    expect(screen.queryByText('모두 $15')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: '기간' }), { target: { value: '90' } });
    expect(screen.queryByRole('alert')).toBeNull(); // 7일을 못 읽었다는 말이 90일의 말이 되지 않는다
    expect(screen.getByText('최근 90일 매출을 읽는 중이에요.')).toBeTruthy();
  });

  it('못 읽으면 0원이라고 하지 않는다', async () => {
    show(<AdminSales />);
    expect((await screen.findByRole('alert')).textContent).toContain('0원이라는 뜻이 아니에요');
    expect(screen.queryByText('$0')).toBeNull();
  });
});

describe('정산과 복구', () => {
  it('두 번 갈 수 있다는 경고는 목록에 늘 보이고, 확인하지 않으면 보내지 않는다', async () => {
    scan({ candidates: [suspect('U', { state: 'unknown' }), suspect('F'), suspect('OLD', { pastTrip: true, tourDate: on(-40) })] });
    show(<AdminReconciliation />);
    expect((await screen.findByRole('alert')).textContent).toContain('손님이 메일을 두 번 받을 수 있어요');
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['2다시 보낼 것', '0멈춘 것', '0정산할 것', '1지난 것']);
    fireEvent.click(screen.getByRole('button', { name: /상품 U/ }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('손님이 메일을 받았는지 먼저 확인하세요.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: '알림 재전송' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(posts).toHaveLength(0);
    fireEvent.click(tab(/지난 것/));
    fireEvent.click(screen.getByRole('button', { name: /상품 OLD/ }));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: '알림 재전송' })).toBeNull();
  });

  it('정산할 예약에는 보내기 단추가 없고, 멈춘 일을 못 읽었으면 그렇게 말한다', async () => {
    scan({ reconciliation: [suspect('S', { requiresReconciliation: true })], stuckRetries: null });
    show(<AdminReconciliation />);
    expect((await screen.findByRole('alert')).textContent).toContain('없다는 뜻이 아니에요');
    expect(tab(/멈춘 것/).textContent).toBe('?멈춘 것');
    fireEvent.click(tab(/정산할 것/));
    expect(screen.getByText(/내역서를 먼저/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /상품 S/ }));
    expect(screen.getByRole('dialog').textContent).toContain('카드에 없는 곳의 하루 투어를 최저 요금(9인승 403,000원, 부산 쪽 출발 457,000원. 값을 올리기 전 예약은 343,200원과 450,000원)으로 받았으면 짧게 운행해도 환불하지 않습니다');
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: '알림 재전송' })).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '10% 넘게 다르면 정산해요' }));
    expect(screen.getByRole('dialog').textContent).toContain('403,000원');
    expect(screen.getByRole('dialog').textContent).toContain('343,200원'); // 값을 올리기 전 예약
  });

  it('예전 형식의 답에 없는 갈래는 0 이 아니라 모른다고 한다', async () => {
    scan({ reconciliation: undefined, stuckRetries: undefined });
    show(<AdminReconciliation />);
    expect((await screen.findByRole('alert')).textContent).toContain('멈춘 일과 정산할 예약을 못 읽었어요');
    expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['0다시 보낼 것', '?멈춘 것', '?정산할 것', '0지난 것']);
    fireEvent.click(tab(/정산할 것/));
    expect(screen.queryByText(/정산할 예약이 없어요/)).toBeNull();
  });

  it('보내는 중이거나 다시 읽는 중에는 같은 예약을 또 보내지 않는다', async () => {
    scan({ candidates: [suspect('F'), suspect('G')] });
    show(<AdminReconciliation />);
    const row = await screen.findByRole('button', { name: /상품 F/ });
    fireEvent.click(row);
    const send = within(screen.getByRole('dialog')).getByRole('button', { name: '알림 재전송' });
    fireEvent.click(send);
    fireEvent.click(screen.getByRole('button', { name: /상품 F/ }));
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: '새로 읽는 중' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '새로 읽는 중' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(JSON.stringify(posts[0].body)).toMatch(/"F"/);
  });

  it('지난 것 가운데 다시 보낼 수 있는 예약이 있으면 "막아 뒀다"고 하지 않고 경고를 보인다', async () => {
    scan({ candidates: [suspect('NODATE', { state: 'unknown', tourDate: null, createdAt: new Date(Date.now() - 40 * DAY).toISOString() })] });
    show(<AdminReconciliation />);
    fireEvent.click(await screen.findByRole('tab', { name: /지난 것/ }));
    expect(screen.getByRole('alert').textContent).toContain('손님이 메일을 두 번 받을 수 있어요');
    expect(screen.queryByText('다시 보내기를 막아 뒀어요')).toBeNull();
  });

  it('못 읽으면 갈래도 0 도 보이지 않는다', async () => {
    show(<AdminReconciliation />);
    expect((await screen.findByRole('alert')).textContent).toContain('없다는 뜻이 아니에요');
    expect(screen.queryByRole('tab')).toBeNull();
  });
});
