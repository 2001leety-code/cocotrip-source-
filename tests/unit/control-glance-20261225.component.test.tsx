// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForSheetBack } from '../helpers/waitForSheetBack';
import type { GlanceData } from '@/lib/controlGlance';
import { mailDigestView } from '../../api/_shared/mail-sort.js';
import { openOwnerView, sealOwnerView } from '../../api/_shared/owner-alert-view.js';

void React;
const user = vi.hoisted(() => ({ uid: 'operator', getIdToken: () => Promise.resolve('server-token') }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', changeLanguage: () => undefined }) }));
vi.mock('@/pages/AdminAiOpsCenter', () => ({ default: () => <div data-testid="full" /> }));

const driver = (id: string, name: string, busy = false, asked: '' | 'rejected' | 'no_answer' = '') => ({ id, name, vehicle: '스타리아', busy, asked });
const decide = (n: number): GlanceData['decide'][number] => ({
  id: `bookings:A${n}`, kind: 'driver', link: '/admin/calendar', ageHours: 1, urgent: true, source: 'bookings', recordId: `A${n}`,
  date: '2027-01-0' + n, time: '09:00', product: '', pax: 4, usd: 0, dispatch: { state: 'none', driver: '' }, drivers: [driver('11', '김기사'), driver('22', '박기사', true)],
});
const data = (over: Partial<GlanceData> = {}): GlanceData => ({
  generatedAt: new Date().toISOString(), glanceHome: false, limited: false, decide: [decide(1)], troubles: [], retrying: [], notices: [],
  cron: { status: 'ok', total: 24, checked: 24, waiting: 0, troubles: [], jobs: [] }, done: { total: 7, items: [{ key: 'a', label: '손님 메일 다시 보내기', count: 7 }] },
  sales: { month: '2026-12', today: 2, days: 31, daily: [{ usd: 100, count: 1 }, { usd: 50, count: 2 }], last: Array.from({ length: 30 }, () => ({ usd: 0, count: 0 })) },
  counts: { today: 0, week: 3, waiting: 1 }, trips: [], unread: [], ...over,
});

const calls: { url: string; init?: RequestInit }[] = [];
let reply: (url: string) => { status?: number; body: unknown };
const posts = () => calls.filter((call) => call.init && call.init.method === 'POST');

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  calls.length = 0;
  reply = () => ({ body: { ok: true, data: data() } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const { status = 200, body } = reply(url);
    return { ok: status < 400, status, json: async () => body };
  }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(waitForSheetBack);

async function open(path = '/admin/ai-center?view=glance') {
  await import('@/pages/AdminGlance'); // 화면 파일을 읽는 시간을 findBy 의 기다림에 넣지 않는다
  const { default: AdminHome } = await import('@/pages/AdminHome');
  render(<MemoryRouter initialEntries={[path]}><AdminHome /></MemoryRouter>);
}
const update = (body: unknown, status = 200) => { const before = reply; reply = (url) => (url === '/api/admin-update-booking' ? { status, body } : before(url)); };

describe('관리 첫 화면', () => {
  it('꺼져 있으면 지금 화면이 나온다', async () => {
    await open('/admin/ai-center');
    expect(await screen.findByTestId('full')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('켜 두면 새 화면이 먼저 나오고, 스위치를 끄면 다음 답부터 지금 화면으로 돌아간다', async () => {
    localStorage.setItem('cocotrip.controlHome', 'glance');
    await open('/admin/ai-center'); // 서버 답: glanceHome false
    expect(await screen.findByTestId('full')).toBeTruthy();
    expect(localStorage.getItem('cocotrip.controlHome')).toBe('full');
  });

  it.each([[true, true], [false, false]])('예약이 많아 일부만 읽었을 때, 매출을 읽었으면(%s) 다 셌다고 말하고 아니면 말하지 않는다', async (read, says) => {
    reply = () => ({ body: { ok: true, data: data({ limited: true, ...(read ? {} : { sales: null, unread: ['bookings_month'] }) }) } });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /알아 둘 일/ }));
    expect(screen.getByText(/최근 것과 곧 떠나는 것만 세었어요/).textContent!.includes('매출은 모두 셌어요')).toBe(says);
  });

  describe('방금 온 알림', () => {
    const alert = (n: number, path: string) => ({ id: String(n).repeat(64), atMs: Date.now() - n * 60_000, title: `새 알림 ${n}`, body: `본문 ${n}`, path });
    const withAlerts = (alerts: object[], status = 200) => {
      const before = reply;
      reply = (url) => (url === '/api/admin-owner-alerts' ? { status, body: { ok: status < 400, data: { alerts } } } : before(url));
    };

    it('누르면 알림의 글을 끝까지 보여 주고, 그 건으로 가면 줄에서 사라진다', async () => {
      withAlerts([alert(1, '/admin/ai-center?inbox=m1')]);
      await open();
      fireEvent.click(await screen.findByRole('button', { name: /새 알림 1/ }));
      expect(within(screen.getByRole('dialog')).getByText('본문 1')).toBeTruthy();
      const link = within(screen.getByRole('dialog')).getByRole('link', { name: /새 알림 1/ });
      expect(link.getAttribute('href')).toBe('/admin/ai-center?inbox=m1');
      fireEvent.click(link);
      await waitFor(() => expect(screen.queryByText(/새 알림 1/)).toBeNull());
      expect(await screen.findByTestId('full')).toBeTruthy(); // 누른 메일이 있는 화면
    });

    it('급하지 않은 메일을 누르면 창이 닫히고 메일 목록이 있는 화면이 열린다 (새 첫 화면이 켜져 있어도)', async () => {
      // 장부에 잠가 두었다가 관리자가 열 때의 꼴 그대로.
      const secret = 's'.repeat(40);
      const digest = openOwnerView(sealOwnerView(mailDigestView([{ version: 1, ring: 'later', line: '가 · 청구서' }])!, secret), secret)!;
      withAlerts([{ ...alert(1, digest.path), title: digest.title, body: digest.body }]);
      reply = ((before) => (url: string) => (url.includes('view=glance') ? { body: { ok: true, data: data({ glanceHome: true }) } } : before(url)))(reply);
      localStorage.setItem('cocotrip.controlHome', 'glance');
      await open('/admin/ai-center');
      fireEvent.click(await screen.findByRole('button', { name: /급하지 않은 메일 1통/ }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('link', { name: /급하지 않은 메일 1통/ }));
      expect(await screen.findByTestId('full')).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(digest.path).toBe('/admin/ai-center?inbox=mail');
    });

    it('여럿이면 창에서 모두 보고 고른다. 모두 봤다고 하면 줄이 없어진다', async () => {
      withAlerts([alert(1, '/admin/all-bookings?focus=CT-1'), alert(2, '/admin/claims?focus=2'), alert(3, '/admin/calendar'), alert(4, '/admin/calendar')]);
      await open();
      fireEvent.click(await screen.findByRole('button', { name: /방금 온 알림 4개/ }));
      const sheet = within(screen.getByRole('dialog'));
      expect(sheet.getAllByRole('link')).toHaveLength(4);
      expect(sheet.getByText('본문 2')).toBeTruthy();
      fireEvent.click(sheet.getByRole('button', { name: '모두 봤어요' }));
      expect(screen.queryByText(/방금 온 알림/)).toBeNull();
      expect(screen.getByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
    });

    it('첫 화면을 못 읽어도 새 알림은 다시 확인한다', async () => {
      reply = () => ({ status: 500, body: { ok: false } });
      await open();
      const alert1 = await screen.findByRole('alert');
      withAlerts([alert(1, '/admin/calendar')]);
      fireEvent.click(within(alert1).getByRole('button', { name: '다시 확인' }));
      expect(await screen.findByRole('button', { name: /새 알림 1/ })).toBeTruthy();
      expect(screen.getByRole('heading', { name: '못 읽었어요' })).toBeTruthy();
    });

    it('알림을 못 읽어도 나머지 화면은 그대로 보인다', async () => {
      withAlerts([], 500);
      await open();
      expect(await screen.findByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
      expect(screen.queryByText(/방금 온 알림/)).toBeNull();
    });
  });

  it('켜 둔 채 자정이 지나면 새로 읽는다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-25T14:59:00Z') });
    await open();
    await vi.waitFor(() => screen.getByRole('heading', { name: '정할 것 1개' }));
    const reads = () => calls.filter((call) => call.url.includes('view=glance')).length;
    const before = reads();
    act(() => { vi.setSystemTime(Date.parse('2026-12-25T15:00:10Z')); vi.advanceTimersByTime(30_000); });
    await vi.waitFor(() => expect(reads()).toBe(before + 1));
    vi.useRealTimers();
  });

  it('자정 뒤 새로 못 읽으면 어제 일정과 수를 오늘 것이라고 하지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-25T14:59:00Z') });
    reply = () => ({ body: { ok: true, data: data({ generatedAt: '2026-12-25T14:59:00Z', counts: { today: 3, week: 8, waiting: 1 } }) } });
    await open();
    await vi.waitFor(() => screen.getByText('오늘 떠나는 일정은 없어요.'));
    reply = () => ({ status: 500, body: { ok: false } });
    act(() => { vi.setSystemTime(Date.parse('2026-12-25T15:00:10Z')); vi.advanceTimersByTime(30_000); });
    await vi.waitFor(() => expect(screen.getByText('오늘 일정을 못 읽었어요.')).toBeTruthy());
    expect(screen.queryByText('오늘 떠나는 일정은 없어요.')).toBeNull();
    for (const label of ['오늘 떠남', '오늘+7일']) expect(screen.getByText(label).closest('a')?.textContent).toContain('못 읽었어요');
    vi.useRealTimers();
  });

  it('정할 것과 숫자를 보인다', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
    expect(screen.getByText('나머지는 사이트가 알아서 하고 있어요')).toBeTruthy();
    expect(screen.getByText('오늘 떠나는 일정은 없어요.')).toBeTruthy();
  });

  it('정할 것이 없으면 없다고 하고, 못 읽었으면 없다고 하지 않는다', async () => {
    reply = () => ({ body: { ok: true, data: data({ decide: [], sales: null, counts: { today: null, week: null, waiting: null }, unread: ['bookings'] }) } });
    await open();
    expect(await screen.findByText('다 읽지 못했어요')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '정할 것 없음' })).toBeNull();
    expect(screen.getByText(/못 읽은 자료가 1가지/)).toBeTruthy();
    expect(screen.getAllByText('못 읽었어요').length).toBe(4);
    fireEvent.click(screen.getByRole('button', { name: /못 읽은 자료가/ }));
    expect(screen.getByRole('dialog', { name: '지금 사이트 상태' }).textContent).toContain('못 읽은 것: 예약');
  });

  it('처음부터 못 읽으면 못 읽었다고 하고 다시 확인할 수 있다', async () => {
    reply = () => ({ status: 500, body: { ok: false } });
    await open();
    expect(await screen.findByRole('heading', { name: '못 읽었어요' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('정할 것이 없다는 뜻이 아니에요');
    reply = () => ({ body: { ok: true, data: data() } });
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 확인' }));
    expect(await screen.findByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
  });

  it('많아도 아래로 쌓지 않고 옆으로 넘기며, 모두 보기에서 한 줄씩 본다', async () => {
    vi.setSystemTime(Date.parse('2026-12-26T03:00:00Z')); // 견본 날짜(1월 1~5일)가 진짜 오늘이 되면 '오늘', '내일'로 나온다
    reply = () => ({ body: { ok: true, data: data({ decide: [1, 2, 3, 4, 5].map(decide) }) } });
    window.innerWidth = 360;
    await open();
    await screen.findByRole('heading', { name: '정할 것 5개' });
    const strip = screen.getByRole('list', { name: '정할 것' });
    expect(strip.className).not.toContain('is-stacked');
    expect(within(strip).getAllByRole('button', { name: '기사님 고르기' })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: '모두 보기' }));
    const all = screen.getByRole('dialog', { name: '정할 것 모두' });
    fireEvent.click(within(all).getAllByRole('button')[1]); // 둘째 줄을 누르면 바로 그 예약의 기사님 고르기
    expect(screen.queryByRole('dialog', { name: '정할 것 모두' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '기사님 고르기' }).textContent).toContain('1월 2일');
  });

  it('넓은 화면은 높이만큼만 편다', async () => {
    reply = () => ({ body: { ok: true, data: data({ decide: [1, 2, 3, 4, 5].map(decide) }) } });
    window.innerWidth = 1280; window.innerHeight = 800;
    await open();
    await screen.findByRole('heading', { name: '정할 것 5개' });
    expect(screen.getAllByRole('button', { name: '기사님 고르기' })).toHaveLength(2);
    window.innerWidth = 360;
  });

  it('거절했거나 답이 없던 기사님을 비어 있다고 하지 않는다', async () => {
    const item = { ...decide(1), drivers: [driver('11', '김기사'), driver('22', '박기사', false, 'rejected'), driver('33', '이기사', false, 'no_answer')] };
    reply = () => ({ body: { ok: true, data: data({ decide: [item] }) } });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    expect(screen.getByRole('button', { name: /김기사님/ }).textContent).toContain('비어 있음');
    expect(screen.getByRole('button', { name: /박기사님/ }).textContent).toContain('거절했어요');
    expect(screen.getByRole('button', { name: /이기사님/ }).textContent).toContain('답이 없었어요');
    fireEvent.click(screen.getByRole('button', { name: /박기사님/ }));
    expect(screen.getByText('이 예약을 이미 거절한 분이에요.')).toBeTruthy();
  });

  it('새로 못 읽은 예약의 일은 끝난 것으로 보지 않고 그대로 둔다', async () => {
    const refund = { ...decide(1), id: 'bookings:R', kind: 'refund' as const, recordId: 'R', usd: 50 };
    reply = () => ({ body: { ok: true, data: data({ decide: [refund] }) } });
    await open();
    await screen.findByRole('heading', { name: '정할 것 1개' });
    reply = () => ({ body: { ok: true, data: data({ decide: [], unread: ['bookings'] }) } });
    fireEvent.click(screen.getByRole('button', { name: '다시 확인' }));
    expect(await screen.findByText(/못 읽은 자료가 1가지/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '환불 보러 가기' })).toBeTruthy();
    expect(screen.queryByText('끝났어요')).toBeNull();
  });

  it('보내는 중에 창을 닫을 수 없고, 답을 못 받은 예약은 다시 열어도 또 보내지 않는다', async () => {
    reply = ((before) => (url: string) => { if (url === '/api/admin-update-booking') throw new Error('network'); return before(url); })(reply);
    await open();
    const ask = async () => {
      fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
      fireEvent.click(screen.getByRole('button', { name: /김기사님/ }));
      fireEvent.click(screen.getByRole('button', { name: '보내기' }));
      await screen.findByRole('link', { name: '달력에서 확인하기' });
      expect(screen.queryByRole('button', { name: '보내기' })).toBeNull();
    };
    await ask();
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await ask();
    expect(posts()).toHaveLength(1);
  });

  it('열어 둔 사이에 달이 바뀌어도 화면이 멈추지 않는다', async () => {
    await open();
    const road = await screen.findByRole('slider');
    fireEvent.keyDown(road, { key: 'End' });
    expect(road.getAttribute('aria-valuetext')).toContain('12월 2일');
    reply = () => ({ body: { ok: true, data: data({ sales: { month: '2027-01', today: 1, days: 31, daily: [{ usd: 0, count: 0 }], last: Array.from({ length: 31 }, () => ({ usd: 1, count: 1 })) } }) } });
    fireEvent.click(screen.getByRole('button', { name: '다시 확인' }));
    expect(await screen.findByText('1월 매출')).toBeTruthy();
  });

  it('서버가 답하지 않으면, 지금 화면은 두되 다음에 열 때는 예전 화면부터', async () => {
    localStorage.setItem('cocotrip.controlHome', 'glance');
    reply = () => ({ status: 500, body: { ok: false } });
    await open('/admin/ai-center');
    expect(await screen.findByRole('link', { name: '예전 화면 열기' })).toBeTruthy();
    cleanup();
    vi.resetModules(); // 앱을 다시 연 것
    await open('/admin/ai-center');
    expect(await screen.findByTestId('full')).toBeTruthy();
  });

  it('기사님을 고르고 확인해야 보내고, 두 번 눌러도 한 번만 간다', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    fireEvent.click(screen.getByRole('button', { name: /김기사님/ }));
    expect(posts()).toHaveLength(0);
    const send = screen.getByRole('button', { name: '보내기' });
    update({ ok: true });
    reply = ((before) => (url: string) => (url.includes('view=glance') ? { body: { ok: true, data: data({ decide: [] }) } } : before(url)))(reply);
    fireEvent.click(send);
    fireEvent.click(send);
    expect(await screen.findByText('김기사님께 물어봤어요')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0].init!.body))).toEqual({ orderID: 'A1', action: 'dispatch', driverChatId: '11' });
    expect(await screen.findByRole('heading', { name: '정할 것 없음' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('김기사님께 물어봤어요')).toBeNull(), { timeout: 3000 });
  });

  it('글이 안 갔으면 물어봤다고 하지 않는다', async () => {
    update({ ok: true, partial: true });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    fireEvent.click(screen.getByRole('button', { name: /박기사님/ }));
    expect(screen.getByText('이분은 그날 다른 일이 있어요.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('텔레그램에 글이 안 갔어요');
    expect(screen.getByRole('heading', { name: '정할 것 1개' })).toBeTruthy();
  });

  it('답을 못 받으면 보냈다고도 안 보냈다고도 하지 않는다', async () => {
    reply = ((before) => (url: string) => { if (url === '/api/admin-update-booking') throw new Error('network'); return before(url); })(reply);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    fireEvent.click(screen.getByRole('button', { name: /김기사님/ }));
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('보냈는지 확인하지 못했어요');
    // 다른 화면에 다녀와도 같은 예약을 다시 묻지 않는다
    cleanup();
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    fireEvent.click(screen.getByRole('button', { name: /김기사님/ }));
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('이미 물어보는 중이에요');
    expect(posts()).toHaveLength(1);
  });

  it('좌우 글쇠로 그날 매출을 본다', async () => {
    await open();
    const road = await screen.findByRole('slider');
    fireEvent.keyDown(road, { key: 'ArrowLeft' });
    const last = road.getAttribute('aria-valuetext');
    expect(last).toMatch(/12월 [12]일/);
    fireEvent.keyDown(road, { key: 'ArrowLeft' });
    fireEvent.keyDown(road, { key: 'ArrowLeft' });
    expect(road.getAttribute('aria-valuetext')).toContain('12월 1일 $100, 예약 1건');
  });
});
