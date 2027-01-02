// @vitest-environment jsdom
// 견적과 보증금 화면: 견적 만들기부터 잔금까지 누르는 순서, 꺼져 있을 때와 못 읽었을 때의 말.
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { forgetQuotesOn } from '@/hooks/useQuotesOn';
import { seedFromSender } from '@/lib/depositQuotes';
import { forgetJobs } from '@/lib/jobs';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';

void React;
const auth = vi.hoisted(() => ({ user: { email: 'admin@test.invalid', uid: 'a', getIdToken: async () => 'token' }, loading: false, error: null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
const { default: AdminQuotes } = await import('../../src/pages/AdminQuotes');
const { MakeQuoteLink } = await import('../../src/components/short/MakeQuoteLink');

let posts: Record<string, unknown>[] = [];
let server: (body: Record<string, unknown>) => Promise<Response>;
let lose = '';
let shop: ReturnType<typeof createFakeFirestore>;
function serve(on = true, link = false) {
  const db = createFakeFirestore(on ? { 'admin_config/runtime_flags': { deposit_quote_enabled: true, quote_pay_enabled: link } } : {});
  shop = db;
  const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a' }), loadDb: async () => db, loadStamp: async () => () => FieldValue.serverTimestamp() } as unknown as Parameters<typeof createAdminQuotesHandler>[0]);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (body) posts.push(body);
    let status = 0; let text = '';
    await handler({ method: init.method || 'GET', headers: {}, body, query: url.includes('only=flag') ? { only: 'flag' } : {} }, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
    if (body && body.action === lose) throw new TypeError('network'); // 서버는 했는데 답이 끊겼다
    return { ok: status === 200, status, json: async () => JSON.parse(text) };
  }));
  server = (body) => fetch('/api/admin-quotes', { method: 'POST', body: JSON.stringify(body) });
}
const day = (plus: number) => new Date(Date.now() + 9 * 3_600_000 + plus * 86_400_000).toISOString().slice(0, 10);
const show = (state?: unknown) => render(<MemoryRouter initialEntries={[{ pathname: '/admin/quotes', state }]}><AdminQuotes /></MemoryRouter>);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  posts = []; lose = '';
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  cleanup(); forgetJobs(); forgetQuotesOn(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  // 닫힌 창의 뒤로 가기 칸이 다 치워진 뒤에 다음 시험을 연다. 늦게 오면 다음 시험의 창을 닫는다(컴퓨터가 바쁠 때).
  await new Promise((done) => { setTimeout(done, 0); });
  await waitFor(() => expect(Boolean((window.history.state as { sheetBack?: number } | null)?.sheetBack)).toBe(false));
});
// 창을 닫은 뒤 뒤로 가기 칸을 치우는 일(sheetBack)이 잠깐 뒤에 돈다. 그 전에 시험이 끝나면 없는 화면을 만져 오류로 남는다.
afterAll(async () => { await new Promise((done) => { setTimeout(done, 1_200); }); });

async function make() {
  await waitFor(() => expect(screen.getByRole('button', { name: '견적 만들기' })).toHaveProperty('disabled', false));
  press('견적 만들기');
  type('손님 이름', 'Mina Test');
  press('다음');
  type('1일째 날짜', day(3));
  press('하루 더');
  type(/전체 금액/, '700000');
  expect(screen.getByRole('dialog').textContent).toContain('140,000원 ($103.70)');
  expect(within(screen.getByRole('dialog')).getAllByText('280,000원')).toHaveLength(2);
  press('보낼 글 보기');
  await screen.findByText('손님께 갈 글');
  // 글은 창이 열리기 조금 전에 먼저 붙는다. 컴퓨터가 바쁘면 그 틈에 단추를 못 찾으므로 창이 열린 것까지 기다린다.
  await screen.findByRole('dialog');
}

describe('견적과 보증금 화면', () => {
  it('견적 만들기부터 잔금까지 간다', async () => {
    serve();
    show();
    await make();
    press('글이 맞아요');
    expect(screen.getByRole('button', { name: '글 복사하기' })).toHaveProperty('disabled', true);
    screen.getAllByRole('checkbox').forEach((tick) => fireEvent.click(tick));
    press('글 복사하기');
    await screen.findByText('손님께 보내셨나요?');
    expect(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]).toContain('KRW 280,000 on the day');
    press('네, 보냈어요');
    await screen.findByText('보냄');
    press('닫기');
    press(/Mina Test/);
    press('보증금 들어왔어요');
    // 돈이 들어왔다고 적는 단추는 스쳐서 되지 않는다.
    fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 확인' }));
    expect(posts.map((post) => post.action)).toEqual(['create', 'sent']);
    fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
    await screen.findByText('보증금 받음');
    press('확인');
    press('현금으로 받음');
    expect(screen.getByText(/현금영수증을 5일 안에/)).toBeTruthy();
    press('네, 받았어요');
    await screen.findByText('잔금 받음');
    press('확인');
    press('카드로 받음');
    expect(screen.queryByText(/현금영수증/)).toBeNull();
    press('네, 받았어요');
    await screen.findByText('모두 받은 돈');
    expect(posts.map((post) => post.action)).toEqual(['create', 'sent', 'deposit', 'collect', 'collect']);
  });

  it('못 받은 잔금에는 못 받은 돈이 나오고, 그만둔 견적에 늦게 온 보증금을 적을 수 있다', async () => {
    serve();
    show();
    await make();
    press('그만두기');
    fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 그만두기' }));
    fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
    await screen.findByText('그만둠');
    press('확인');
    press('늦게 보증금이 들어왔어요');
    expect(screen.getByText(/그만둔 견적을 다시 살려요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 확인' }));
    fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
    await screen.findByText('보증금 받음');
    press('확인');
    press('카드로 받음');
    press('네, 받았어요');
    await screen.findByText('잔금 받음');
    press('확인');
    press('못 받았어요');
    fireEvent.click(screen.getAllByRole('button', { name: '못 받았어요' }).slice(-1)[0]);
    await screen.findByText('못 받음', { selector: '.cs-paper *' }).catch(() => undefined);
    await waitFor(() => expect(posts.map((post) => post.action)).toEqual(['create', 'cancel', 'deposit', 'collect', 'missed']));
    press('닫기');
    const row = await screen.findByRole('button', { name: /Mina Test/ });
    expect(row.textContent).toContain('못 받은 잔금');
    expect(row.textContent).toContain('₩280,000');
  });

  it('링크로 받은 견적에 보증금을 또 받았으면 적을 수 있고, 목록에 두 번 들어옴이 보인다', async () => {
    serve(true, true);
    const view = show();
    await make();
    const { id } = posts[0] as { id: string };
    await shop.collection('deposit_quotes').doc(id).update({ status: 'paid', depositBy: 'paypal', pay: { n: 1, orderID: 'O1', state: 'captured', captureIDs: ['C1'], money: { C1: { orderID: 'O1', cents: 10_370, refunds: {} } } } });
    view.unmount();
    show();
    press(await screen.findByRole('button', { name: /Mina Test/ }).then(() => /Mina Test/));
    press('보증금을 또 받았어요');
    expect(screen.getByText(/예약은 그대로예요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 확인' }));
    fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
    await screen.findByText('두 번 받음');
    press('확인');
    expect(screen.getByRole('alert').textContent).toContain('두 번 들어왔어요');
    press('닫기');
    expect((await screen.findByRole('button', { name: /Mina Test/ })).textContent).toContain('두 번 들어옴');
  });

  it('환불이 실패한 견적은 목록과 창에 남고, 그대로 두기로 하면 사라진다', async () => {
    serve(true, true);
    const view = show();
    await make();
    const { id } = posts[0] as { id: string };
    await shop.collection('deposit_quotes').doc(id).update({ status: 'paid', depositBy: 'paypal', pay: { n: 1, orderID: 'O1', state: 'captured', captureIDs: ['C1'], money: { C1: { orderID: 'O1', cents: 10_370, refunds: { R1: { cents: 10_370, state: 'FAILED', atMs: 1 } } } } } });
    view.unmount();
    show();
    press(await screen.findByRole('button', { name: /Mina Test/ }).then((row) => { expect(row.textContent).toContain('환불 실패'); return /Mina Test/; }));
    expect(screen.getByRole('alert').textContent).toContain('손님께 돈이 안 갔어요');
    press('그대로 두기');
    press('그대로 둘게요');
    await screen.findByText('그대로 둠');
    expect(posts.at(-1)).toMatchObject({ action: 'seen' });
    press('확인');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('PayPal 이 답하지 않은 견적은 링크 돈인지 다른 길로 받은 돈인지 골라 적는다', async () => {
    for (const [button, from] of [['링크로 들어왔어요', 'link'], ['다른 길로 받았어요', 'other']]) {
      posts = [];
      serve(true, true);
      const view = show();
      await make();
      const { id } = posts[0] as { id: string };
      const ref = shop.collection('deposit_quotes').doc(id);
      await ref.update({ status: 'sent', pay: { n: 1, orderID: 'O1', state: 'lost' } });
      view.unmount();
      const again = show();
      press(await screen.findByRole('button', { name: /Mina Test/ }).then((row) => { expect(row.textContent).toContain('보증금 확인'); return /Mina Test/; }));
      expect(screen.queryByRole('button', { name: '결제 링크 복사' })).toBeNull();
      press(button);
      if (from === 'other') expect(screen.getByText(/링크로도 들어오면 따로 알려/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 확인' }));
      fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
      await screen.findByText('보증금 받음');
      expect(posts.at(-1)).toMatchObject({ action: 'deposit', from });
      again.unmount();
    }
  });

  it('복사가 막힌 폰에서는 글을 보여 주고 직접 복사한 뒤 보냈다고 적을 수 있다', async () => {
    serve();
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
    show();
    await make();
    press('글이 맞아요');
    screen.getAllByRole('checkbox').forEach((tick) => fireEvent.click(tick));
    press('글 복사하기');
    await screen.findByText('글을 길게 눌러 복사해 주세요');
    expect(screen.getByText(/KRW 280,000 on the day/)).toBeTruthy();
    press('직접 복사했어요');
    press('네, 보냈어요');
    await screen.findByText('보냄');
  });

  it('창을 연 사이에 다른 기기에서 적은 잔금을 옛 화면의 되돌리기가 지우지 않는다', async () => {
    serve();
    const view = show();
    await make();
    const id = String(posts[0].id);
    const first = day(3);
    await server({ action: 'sent', id, rev: 1 });
    await server({ action: 'deposit', id, rev: 2 });
    await server({ action: 'missed', id, rev: 3, date: first });
    view.unmount();
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Mina Test/ }));
    press('고치기');
    // 다른 기기가 '못 받음'을 고쳐 받은 것으로 적었고, 이 화면의 목록만 새로 읽혔다.
    await server({ action: 'undo', id, rev: 4, date: first });
    await server({ action: 'collect', id, rev: 5, date: first, method: 'cash' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh', hidden: true }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([, init]) => !init || !init.method || init.method === 'GET').length).toBeGreaterThan(2));
    press('되돌리기');
    await screen.findByText(/그사이 이 견적이 바뀌었어요/);
    expect(posts.slice(-1)[0]).toMatchObject({ action: 'undo', rev: 4 });
  });

  it('결제 링크를 켜면 손님 글에 링크가 들어 있고, 보낸 뒤에는 링크 복사가 큰 단추다', async () => {
    vi.stubEnv('PAYPAL_ENV', 'live'); vi.stubEnv('VERCEL_ENV', 'production');
    serve(true, true);
    show();
    await make();
    press('글이 맞아요');
    screen.getAllByRole('checkbox').forEach((tick) => fireEvent.click(tick));
    press('글 복사하기');
    await screen.findByText('손님께 보내셨나요?');
    const link = /https:\/\/\S+\/quote#t=q[0-9a-f]{24}\.[\w-]{22}/.exec(String(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]));
    expect(link).not.toBeNull();
    press('네, 보냈어요');
    await screen.findByText('보냄');
    press('닫기');
    press(/Mina Test/);
    press('결제 링크 복사');
    expect(vi.mocked(navigator.clipboard.writeText).mock.calls[1][0]).toBe(link && link[0]);
    press('다른 길로 받았어요');
    expect(screen.getByRole('button', { name: '꾹 눌러 확인' })).toBeTruthy();
    vi.unstubAllEnvs();
  });

  it('답이 끊기면 됐다고 하지 않고 단추를 거둔다', async () => {
    serve();
    show();
    await make();
    lose = 'cancel';
    press('그만두기');
    fireEvent.click(screen.getByRole('button', { name: '꾹 눌러 그만두기' }));
    fireEvent.click(screen.getByRole('button', { name: /한 번 더 누르면/ }));
    await screen.findByText(/됐는지 답을 못 받았어요/);
    expect(screen.queryByText('그만둠')).toBeNull();
    expect(screen.queryByRole('button', { name: /꾹 눌러/ })).toBeNull();
  });

  it('날마다 다르게 적은 잔금은 합이 맞아야 저장된다', async () => {
    serve();
    show({ quote: { guestName: 'Seed Guest', guestEmail: 'seed@example.test', date: day(5), pax: 3 } });
    expect((await screen.findByLabelText('손님 이름') as HTMLInputElement).value).toBe('Seed Guest');
    press('다음');
    press('하루 더');
    type(/전체 금액/, '700,000');
    press('날마다 다르게');
    type('1일째 잔금', '300000');
    expect(screen.getByText('20,000원이 넘어요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '보낼 글 보기' })).toHaveProperty('disabled', true);
    type('2일째 잔금', '260000');
    press('보낼 글 보기');
    await screen.findByText('손님께 갈 글');
    expect((posts[0].quote as { days: { balanceKRW: number }[] }).days.map((item) => item.balanceKRW)).toEqual([300_000, 260_000]);
  });

  it('꺼져 있으면 꺼져 있다고 하고, 못 읽으면 없다고 하지 않는다', async () => {
    serve(false);
    const off = show();
    await screen.findByText('아직 켜지 않은 기능이에요.');
    off.unmount();
    render(<MemoryRouter><MakeQuoteLink seed={{}} /></MemoryRouter>);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    show();
    await screen.findByText('견적을 못 읽었어요. 없다는 뜻이 아니에요.');
    expect(screen.queryByText('보낼 견적이 없어요.')).toBeNull();
    expect(screen.getByRole('button', { name: '견적 만들기' })).toHaveProperty('disabled', true);
  });

  it('보증금 알림에서 오면 그 견적이 바로 열려 이름과 남은 잔금이 보인다', async () => {
    const days = [{ date: day(3), place: '', balanceKRW: 280_000, state: 'due', method: null, atMs: null }, { date: day(5), place: '', balanceKRW: 280_000, state: 'due', method: null, atMs: null }];
    const quote = (id: string, guestName: string) => ({ id, guestName, guestEmail: '', language: 'en', pax: 4, totalKRW: 700_000, depositKRW: 140_000, depositUsdCents: 10_370, krwPerUsd: 1350, status: 'paid', rev: 3, createdAtMs: 1, updatedAtMs: 1, sentAtMs: 1, depositAtMs: 1, stopWait: false, payLink: null, pay: 'link', refundedUsdCents: 0, days });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, enabled: true, quotes: [quote('q1', 'Mina Test'), quote('q2', 'Jordan Test')] }) })));
    render(<MemoryRouter initialEntries={['/admin/quotes?focus=q2']}><AdminQuotes /></MemoryRouter>);
    const sheet = await screen.findByRole('dialog');
    expect(sheet.textContent).toContain('Jordan Test');
    expect(within(sheet).getAllByText('280,000원').length).toBeGreaterThan(1);
    press('닫기');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('메일의 보낸 사람에서 이름과 주소를 나눈다', () => {
    expect(seedFromSender('"Mina Test" <mina@example.test>')).toEqual({ guestName: 'Mina Test', guestEmail: 'mina@example.test' });
    expect(seedFromSender('mina@example.test')).toEqual({ guestEmail: 'mina@example.test' });
    expect(seedFromSender('손님')).toEqual({});
  });
});
