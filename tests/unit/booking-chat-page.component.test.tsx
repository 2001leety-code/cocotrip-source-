// @vitest-environment jsdom
/** 예약 손님 메신저 화면 (2026-12-29): 누가 답하는지, 보내기와 다시 보내기, 주소에서 토큰 지우기, 열 수 없을 때. */
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
const user = vi.hoisted(() => ({ now: null as null | { uid: string } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: user.now, loading: false }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null, authStateReady: async () => {} } }));
vi.mock('@/components/AuthRequired', () => ({ AuthRequired: () => <p>sign in here</p> }));

const { default: BookingChatPage } = await import('@/pages/BookingChatPage');
const ID = `sess_b${'x'.repeat(43)}`;
const T = Date.parse('2027-03-01T03:00:00Z');
const view = (over = {}) => ({ chatId: ID, messages: [], trip: { date: '2027-03-10', service: 'DMZ Tour' }, turn: 'ai', phones: [], ...over });
const requests: Record<string, unknown>[] = [];
let answers: ((body: Record<string, unknown>) => [number, unknown])[] = [];
const page = (state?: unknown, path = '/messages') => render(
  <MemoryRouter initialEntries={[{ pathname: path, state }]}><Routes><Route path="/messages/:chatId?" element={<BookingChatPage />} /></Routes></MemoryRouter>);
const flush = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); await vi.advanceTimersByTimeAsync(1); });

beforeEach(() => {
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
  it('takes the token of the mail out of the address and sends no login with it', async () => {
    window.history.replaceState(null, '', '/messages#t=abc.def');
    page(); await flush();
    expect(requests[0]).toMatchObject({ action: 'open', chatToken: 'abc.def' });
    expect(window.location.pathname + window.location.hash).toBe(`/messages/${ID}`);
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); }); await flush();
    expect(requests.at(-1)).toMatchObject({ action: 'poll', chatId: ID });
    expect(requests.at(-1)).not.toHaveProperty('chatToken');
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
