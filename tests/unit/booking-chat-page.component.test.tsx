// @vitest-environment jsdom
/** 예약 손님 메신저 화면 (2026-12-29): 누가 답하는지, 보내기와 다시 보내기, 주소에서 토큰 지우기, 열 수 없을 때. */
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
const user = vi.hoisted(() => ({ now: null as null | { uid: string } }));
let report: (value: typeof user.now) => void;
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_auth: unknown, next: typeof report) => {
  report = value => { user.now = value; next(value); };
  report(user.now);
  return () => {};
} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: user.now, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }), LanguageProvider: ({ children }: React.PropsWithChildren) => children }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { get currentUser() { return user.now && { ...user.now, getIdToken: async () => `id-${user.now!.uid}` }; }, authStateReady: async () => {} } }));
vi.mock('@/components/AuthRequired', () => ({ AuthRequired: () => <p>sign in here</p> }));

const { default: BookingChatPage } = await import('@/pages/BookingChatPage');
const { RouteLanguageProvider } = await import('@/components/RouteLanguageProvider');
const { bookingChat } = await import('@/lib/bookingChat');
const ID = `sess_b${'x'.repeat(43)}`;
const T = Date.parse('2027-03-01T03:00:00Z');
const view = (over = {}) => ({ chatId: ID, messages: [], trip: { date: '2027-03-10', service: 'DMZ Tour' }, turn: 'ai', phones: [], ...over });
const requests: Record<string, unknown>[] = [];
let answers: ((body: Record<string, unknown>) => [number, unknown])[] = [];
const page = (state?: unknown, path = '/messages') => render(
  <MemoryRouter initialEntries={[{ pathname: path, state }]}><Routes><Route path="/messages/:chatId?" element={<BookingChatPage />} /></Routes></MemoryRouter>);
const flush = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); await vi.advanceTimersByTimeAsync(1); });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: T }); requests.length = 0; user.now = null;
  answers = [() => [200, { ok: true, data: view() }]];
  window.history.replaceState(null, '', '/messages');
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); requests.push(body);
    const [status, json] = (answers.length > 1 ? answers.shift()! : answers[0])(body);
    return new Response(JSON.stringify(json), { status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('shared browser', () => {
  const start = () => render(<MemoryRouter><RouteLanguageProvider>{null}</RouteLanguageProvider></MemoryRouter>);
  const open = () => bookingChat({ chatToken: 'mail.secret' }, { action: 'open', language: 'en' });
  const actions = () => requests.map(r => r.action);
  it('opens for a member restored at auth readiness without a guest mark', async () => {
    const { auth } = await import('@/lib/firebase-auth');
    const ready = vi.spyOn(auth, 'authStateReady').mockImplementationOnce(async () => { user.now = { uid: 'M' }; });
    try {
      expect(await open()).toMatchObject({ ok: true });
      expect(actions()).toEqual(['open']);
      expect(localStorage.getItem('ct_guest_chat')).toBeNull();
    } finally { ready.mockRestore(); }
  });
  it('never forgets on a guest reload', async () => {
    start();
    await open();
    expect({ ...localStorage }).toEqual({ ct_guest_chat: 'guest' });
    cleanup(); start();
    expect(await bookingChat({ chatId: ID }, { action: 'open', language: 'en' })).toMatchObject({ ok: true });
    expect(actions()).toEqual(['open', 'open']);
  });
  it('forgets once when a member has no mark, even across page loads', async () => {
    start(); report({ uid: 'B' });
    expect(localStorage.getItem('ct_guest_chat')).toBe('pending');
    await flush(); cleanup(); start(); await flush();
    expect(actions()).toEqual(['forget']);
    expect(localStorage.getItem('ct_guest_chat')).toBe('clean');
  });
  it.each(['open', 'poll'] as const)('marks a guest before %s even on 429', async action => {
    localStorage.setItem('ct_guest_chat', 'clean');
    answers = [() => {
      expect(localStorage.getItem('ct_guest_chat')).toBe('guest');
      return [429, { code: 'TOO_MANY' }];
    }];
    expect(await bookingChat({ chatToken: 'mail.secret' }, { action, language: 'en' })).toMatchObject({ status: 429 });
    expect(localStorage.getItem('ct_guest_chat')).toBe('guest');
  });
  it.each(['sign-in', 'pending cleanup'])('drops a queued guest link on %s', async reason => {
    vi.stubGlobal('navigator', { locks: { request: (_key: string, run: () => Promise<unknown>) => {
      if (reason === 'sign-in') user.now = { uid: 'B' };
      else localStorage.setItem('ct_guest_chat', 'pending');
      return run();
    } } });
    expect(await open()).toEqual({ ok: false, status: 0, code: 'NETWORK' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not send a link for a different member while waiting for cleanup', async () => {
    const { auth } = await import('@/lib/firebase-auth');
    const current = vi.spyOn(auth, 'currentUser', 'get').mockImplementation(() => user.now as typeof auth.currentUser);
    try {
      let finish!: (res: Response) => void;
      vi.mocked(fetch).mockImplementationOnce((_url, init) => new Promise(resolve => {
        requests.push(JSON.parse(String(init?.body)));
        finish = resolve;
      }));
      start(); report({ uid: 'A' });
      const link = open(); await flush();
      report({ uid: 'B' });
      finish(Response.json({ ok: true }));
      expect(await link).toEqual({ ok: false, status: 0, code: 'NETWORK' });
      expect(actions()).toEqual(['forget']);
    } finally { current.mockRestore(); }
  });
  it('blocks remembered opens after a failed forget, even after logout, until retry succeeds', async () => {
    start(); await bookingChat({ chatId: ID }, { action: 'poll', language: 'en' });
    answers = [() => [503, {}], () => { throw new Error('offline'); }, () => [200, { ok: true, data: view() }]];
    report({ uid: 'B' }); await flush(); report(null);
    page(undefined, `/messages/${ID}`); await flush();
    expect(screen.getByText(/could not load/)).toBeTruthy();
    expect(actions()).toEqual(['poll', 'forget', 'forget']);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' })); await flush();
    expect(actions()).toEqual(['poll', 'forget', 'forget', 'forget', 'open']);
  });
  it('waits for sign-in cleanup before a mail link can set its new cookie', async () => {
    start(); await open();
    let finish!: (res: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    report({ uid: 'B' });
    expect(localStorage.getItem('ct_guest_chat')).toBe('pending');
    const link = open(); await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    finish(Response.json({ ok: true }));
    expect(await link).toMatchObject({ ok: true });
    expect(requests.at(-1)).toMatchObject({ action: 'open', chatToken: 'mail.secret' });
    expect(localStorage.getItem('ct_guest_chat')).toBe('clean');
  });
  it('cleans up a guest link already in flight at first sign-in', async () => {
    start();
    let finish!: (res: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const link = open(); await flush();
    report({ uid: 'B' }); report(null);
    finish(Response.json({ ok: true, data: view() }));
    await link; await flush();
    expect(actions()).toEqual(['forget']);
    expect(localStorage.getItem('ct_guest_chat')).toBe('clean');
  });
  it('retries on signed-out startup and skips a stale cleanup queued in another tab', async () => {
    localStorage.setItem('ct_guest_chat', 'pending');
    start(); await flush();
    expect(actions()).toEqual(['forget']);
    await open();
    let resume!: () => void;
    vi.stubGlobal('navigator', { locks: { request: (_key: string, run: () => Promise<boolean>) =>
      new Promise(resolve => { resume = () => resolve(run()); }) } });
    report({ uid: 'B' });
    localStorage.setItem('ct_guest_chat', 'guest'); // Other tab finished, signed out and opened a fresh link.
    resume(); await flush();
    expect(actions()).toEqual(['forget', 'open']);
    expect(localStorage.getItem('ct_guest_chat')).toBe('guest');
  });
  it('cleans up on sign-in even when storage is blocked', async () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('private'); } });
    answers = [() => [503, {}], () => [200, { ok: true, data: view() }]];
    start(); report({ uid: 'B' }); await flush(); report(null);
    expect(actions()).toEqual(['forget']);
    await open();
    expect(actions()).toEqual(['forget', 'forget', 'open']);
    report({ uid: 'B' }); await flush();
    expect(actions().at(-1)).toBe('forget');
  });
});

describe('BookingChatPage', () => {
  it('opens from a booking, says who answers and offers a person', async () => {
    page({ bookingID: 'B1' }); await flush();
    expect(requests[0]).toMatchObject({ action: 'open', bookingID: 'B1', language: 'en' });
    expect(screen.getByText('Our AI answers first')).toBeTruthy();
    expect(screen.getByText('Mar 10 · DMZ Tour')).toBeTruthy();
    answers = [() => [200, { ok: true, data: view({ turn: 'waiting', messages: [{ id: 'a', from: 'customer', text: 'I would like to talk to a person.', ts: T }] }) }]];
    fireEvent.click(screen.getByRole('button', { name: 'Talk to a person' })); await flush();
    expect(requests.at(-1)).toMatchObject({ action: 'person', bookingID: 'B1' }); // 글이 없는 대화는 대화 번호로 열리지 않는다
    expect(screen.getByText('We told our team')).toBeTruthy();
    expect(screen.getByText('Every day 9:00 to 21:00, Korea time')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Talk to a person' })).toBeNull();
  });
  it('takes the token of the mail out of the address before it asks, and forgets it once open', async () => {
    window.history.replaceState(null, '', '/messages#t=abc.def');
    page(); await flush();
    expect(requests[0]).toMatchObject({ action: 'open', chatToken: 'abc.def' });
    expect(window.location.pathname + window.location.hash).toBe(`/messages/${ID}`);
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); }); await flush();
    expect(requests.at(-1)).toMatchObject({ action: 'poll', chatId: ID });
    expect(requests.at(-1)).not.toHaveProperty('chatToken');
    expect(JSON.stringify(window.history.state || {})).not.toContain('abc.def');
  });
  it('a first connection that fails leaves no key in the address or the tab; the button still opens it, a reload does not', async () => {
    window.history.replaceState(null, '', '/messages#t=abc.def');
    answers = [() => [500, {}]];
    page(); expect(window.location.href).not.toContain('abc.def'); await flush();
    expect(window.location.href).not.toContain('abc.def');
    expect(JSON.stringify(window.history.state || {})).not.toContain('abc.def');
    answers = [() => [200, { ok: true, data: view() }]];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' })); await flush();
    expect(requests.at(-1)).toMatchObject({ chatToken: 'abc.def' });
    expect(screen.getByText('Our AI answers first')).toBeTruthy();
    cleanup(); requests.length = 0; page(); await flush();
    expect(requests).toEqual([]);
    expect(screen.getByText(/cannot open this conversation/)).toBeTruthy();
  });
  it.each([['after it opened', 200], ['before it opened', 500]])('another account in this browser, %s: the key of the mail is not used for it', async (_when, status) => {
    window.history.replaceState(null, '', '/messages#t=abc.def');
    answers = [() => [status as number, { ok: status === 200, data: view({ messages: [{ id: 'a', from: 'customer', text: 'my secret', ts: T }] }) }]];
    const tree = () => <MemoryRouter initialEntries={['/messages']}><Routes><Route path="/messages/:chatId?" element={<BookingChatPage />} /></Routes></MemoryRouter>;
    const { rerender } = render(tree()); await flush();
    requests.length = 0; user.now = { uid: 'other' };
    answers = [(body) => (body.chatToken ? [200, { ok: true, data: view({ messages: [{ id: 'a', from: 'customer', text: 'my secret', ts: T }] }) }] : [401, { ok: false, code: 'AUTH_REQUIRED' }])];
    rerender(tree()); await flush();
    expect(requests.every((body) => !('chatToken' in body))).toBe(true);
    expect(screen.queryByText('my secret')).toBeNull();
    expect(screen.getByText(/cannot open this conversation/)).toBeTruthy();
  });
  it('sends the login along with every proof', async () => {
    user.now = { uid: 'm' }; window.history.replaceState(null, '', '/messages#t=abc.def');
    page(); await flush();
    expect(new Headers((vi.mocked(fetch).mock.calls[0][1] as RequestInit).headers).get('Authorization')).toBe('Bearer id-m');
  });
  it('"Talk to a person" takes an unsent message along, and an unsent call for a person goes with the next message', async () => {
    page({ bookingID: 'B1' }); await flush();
    const write = async (value: string) => { fireEvent.change(screen.getByLabelText('Write a message'), { target: { value } }); fireEvent.click(screen.getByRole('button', { name: 'Send' })); await flush(); };
    const person = async () => { fireEvent.click(screen.getByRole('button', { name: 'Talk to a person' })); await flush(); };
    const sent = () => requests.filter((r) => r.action === 'send' || r.action === 'person').map((r) => r.text || r.action);
    answers = [() => [500, {}]];
    await write('I left my bag in the van'); await person();
    expect(sent()).toEqual(['I left my bag in the van', 'I left my bag in the van']); // 글이 먼저다. 못 가면 둘 다 남는다
    expect(screen.getByText('I left my bag in the van')).toBeTruthy();
    let n = 0; const got: unknown[] = [];
    answers = [(body) => {
      if (body.action === 'send' || body.action === 'person') got.push({ id: String(n), from: 'customer', text: body.text || 'I would like to talk to a person.', ts: T + 60_000 + (n += 1) });
      return [200, { ok: true, data: view({ turn: body.action === 'person' ? 'waiting' : 'ai', messages: got }) }];
    }];
    fireEvent.click(screen.getByRole('button', { name: 'Not sent. Send again' })); await flush(); await flush();
    expect(sent().slice(2)).toEqual(['I left my bag in the van', 'person']);
    expect(screen.queryByText(/Not sent/)).toBeNull();
    expect(screen.getByText('We told our team')).toBeTruthy();
  });
  it('an unsent call for a person is not lost when the guest writes instead', async () => {
    page({ bookingID: 'B1' }); await flush();
    answers = [() => [500, {}]];
    fireEvent.click(screen.getByRole('button', { name: 'Talk to a person' })); await flush();
    answers = [() => [200, { ok: true, data: view() }]];
    fireEvent.change(screen.getByLabelText('Write a message'), { target: { value: 'Hello' } }); fireEvent.click(screen.getByRole('button', { name: 'Send' })); await flush(); await flush();
    expect(requests.filter((r) => r.action !== 'poll').map((r) => r.action)).toEqual(['open', 'person', 'send', 'person']);
  });
  it('asks once more right after a staff reply arrives: that tells the server it was received', async () => {
    page({ bookingID: 'B1' }); await flush();
    answers = [() => [200, { ok: true, data: view({ turn: 'staff', messages: [{ id: 'c', from: 'admin', text: 'Yes', ts: T + 5 }] }) }]];
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); }); await flush();
    expect(requests.filter((r) => r.action === 'poll').map((r) => [r.after, r.seen])).toEqual([[0, 0], [T + 5, T + 5]]);
  });
  it('continues and confirms each reply by id even when the time is the same', async () => {
    const reply = (id: string) => ({ id, from: 'admin', text: id, ts: T });
    answers = [
      () => [200, { ok: true, data: view({ messages: [reply('first')] }) }],
      () => [200, { ok: true, data: view({ messages: [reply('second')] }) }],
      () => [200, { ok: true, data: view() }],
    ];
    page({ bookingID: 'B1' }); await flush(); await flush(); await flush();
    expect(requests[1]).toMatchObject({ action: 'poll', after: T, afterId: 'first', seenIds: ['first'] });
    expect(requests[2]).toMatchObject({ action: 'poll', after: T, afterId: 'second', seenIds: ['first', 'second'] });
    expect(screen.getAllByText('second')).toHaveLength(1);
  });
  it('sends once, shows the reply, and keeps an unsent message with a button to send it again', async () => {
    page({ bookingID: 'B1' }); await flush();
    const field = screen.getByLabelText('Write a message');
    answers = [() => [503, { ok: false, code: 'NOT_SAVED' }]];
    fireEvent.change(field, { target: { value: ' Hello ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' })); fireEvent.click(screen.getByRole('button', { name: 'Send' })); await flush();
    expect(requests.filter((r) => r.action === 'send')).toEqual([expect.objectContaining({ text: 'Hello' })]);
    answers = [() => [200, { ok: true, data: view({ messages: [{ id: 'a', from: 'customer', text: 'Hello', ts: T }, { id: 'b', from: 'ai', text: 'Hi there', ts: T + 1 }] }) }]];
    fireEvent.click(screen.getByRole('button', { name: 'Not sent. Send again' })); await flush();
    expect(screen.getAllByText('Hello')).toHaveLength(1);
    expect(screen.getByText('Hi there')).toBeTruthy();
    expect(screen.queryByText(/Not sent/)).toBeNull();
  });
  it('a message that was saved although the answer got lost is not shown twice, and an unsent one goes with the next', async () => {
    page({ bookingID: 'B1' }); await flush();
    const field = screen.getByLabelText('Write a message');
    const write = async (value: string) => { fireEvent.change(field, { target: { value } }); fireEvent.click(screen.getByRole('button', { name: 'Send' })); await flush(); };
    answers = [() => [500, {}]];
    await write('First'); await write('Second');
    expect(requests.at(-1)).toMatchObject({ action: 'send', text: 'First\nSecond' });
    expect(screen.getByRole('button', { name: 'Not sent. Send again' })).toBeTruthy();
    answers = [() => [200, { ok: true, data: view({ messages: [{ id: 'a', from: 'customer', text: 'First\nSecond', ts: T }] }) }]];
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); }); await flush();
    expect(screen.queryByText(/Not sent/)).toBeNull();
    expect(document.querySelectorAll('.booking-chat-bubble')).toHaveLength(1);
  });
  it('looks for new messages every 8 seconds and shows when a person answers', async () => {
    page({ bookingID: 'B1' }); await flush();
    answers = [() => [200, { ok: true, data: view({ turn: 'staff', messages: [{ id: 'c', from: 'admin', text: 'Yes, at 9.', ts: T }] }) }]];
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); }); await flush();
    expect(requests.at(-1)).toMatchObject({ action: 'poll', looking: true });
    expect(screen.getByText('Our team is answering now')).toBeTruthy();
    expect(screen.getByText('CocoTrip team')).toBeTruthy();
  });
  it.each([[401, 'sign in here'], [410, /Your trip is over/], [500, /could not load/]])('status %s', async (status, words) => {
    answers = [() => [status, { ok: false, code: 'X' }]];
    page({ bookingID: 'B1' }); await flush();
    expect(screen.getByText(words)).toBeTruthy();
  });
  it('a signed-in stranger is told how to open it, not asked to sign in', async () => {
    user.now = { uid: 'x' }; answers = [() => [401, { ok: false, code: 'AUTH_REQUIRED' }]];
    page(undefined, `/messages/${ID}`); await flush();
    expect(requests[0]).toMatchObject({ chatId: ID });
    expect(screen.getByText(/cannot open this conversation/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ask on WhatsApp' })).toBeTruthy();
  });
});
