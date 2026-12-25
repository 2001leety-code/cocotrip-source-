// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlanceData } from '@/lib/controlGlance';

void React;
const user = vi.hoisted(() => ({ uid: 'operator', getIdToken: () => Promise.resolve('server-token') }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: false }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => undefined }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', changeLanguage: () => undefined }) }));
vi.mock('@/pages/AdminAiOpsCenter', () => ({ default: () => <div data-testid="full" /> }));

const driver = (id: string, name: string, busy = false) => ({ id, name, vehicle: '스타리아', busy });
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

  it('정할 것과 숫자를 보인다', async () => {
    await open();
    expect(await screen.findByText('정할 것 1개')).toBeTruthy();
    expect(screen.getByText('나머지는 사이트가 알아서 하고 있어요')).toBeTruthy();
    expect(screen.getByText('오늘은 없어요.')).toBeTruthy();
  });

  it('정할 것이 없으면 없다고 하고, 못 읽었으면 없다고 하지 않는다', async () => {
    reply = () => ({ body: { ok: true, data: data({ decide: [], sales: null, counts: { today: null, week: null, waiting: null }, unread: ['bookings'] }) } });
    await open();
    expect(await screen.findByText('정할 것 없음')).toBeTruthy();
    expect(screen.getByText(/못 읽은 자료가 1가지/)).toBeTruthy();
    expect(screen.getAllByText('못 읽었어요').length).toBe(4);
  });

  it('처음부터 못 읽으면 못 읽었다고 하고 다시 확인할 수 있다', async () => {
    reply = () => ({ status: 500, body: { ok: false } });
    await open();
    expect(await screen.findByRole('heading', { name: '못 읽었어요' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('정할 것이 없다는 뜻이 아니에요');
    reply = () => ({ body: { ok: true, data: data() } });
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '다시 확인' }));
    expect(await screen.findByText('정할 것 1개')).toBeTruthy();
  });

  it('많으면 급한 셋만 펴고 나머지는 눌러서 본다', async () => {
    reply = () => ({ body: { ok: true, data: data({ decide: [1, 2, 3, 4, 5].map(decide) }) } });
    await open();
    await screen.findByText('정할 것 5개');
    expect(screen.getAllByRole('button', { name: '기사님 고르기' })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '나머지 2개 보기' }));
    expect(screen.getAllByRole('button', { name: '기사님 고르기' })).toHaveLength(5);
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
    expect(await screen.findByText('정할 것 없음')).toBeTruthy();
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
    expect(screen.getByText('정할 것 1개')).toBeTruthy();
  });

  it('답을 못 받으면 보냈다고도 안 보냈다고도 하지 않는다', async () => {
    reply = ((before) => (url: string) => { if (url === '/api/admin-update-booking') throw new Error('network'); return before(url); })(reply);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '기사님 고르기' }));
    fireEvent.click(screen.getByRole('button', { name: /김기사님/ }));
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('보냈는지 확인하지 못했어요');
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
