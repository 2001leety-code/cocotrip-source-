// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForSheetBack } from '../helpers/waitForSheetBack';
import { AlertReplySheet } from '@/components/admin/AlertReplySheet';
import { alertWork } from '@/lib/alertReply';

void React;
const ID = 'a'.repeat(64);
const TYPED = 'b'.repeat(64);
const CHAT = `sess_${'c'.repeat(30)}`;
const AT = Date.now() - 60_000;
const token = () => Promise.resolve('server-token');
const GUEST = 'One van is fine. Please send me the final price.';
const ENGLISH = "Sure, I'll book one van for you.";

let saved: { request: Record<string, unknown>; status: string } | null;
let sendAnswer: () => unknown;
let canSend = true;
const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
const of = (url: string, method = 'POST') => calls.filter((call) => call.url.startsWith(url) && call.method === method);
const detail = () => ({ messageId: ID, sourceAtMs: AT, recipient: 'bruno@example.invalid', canCompose: true, canSend: Boolean(saved) && canSend, reason: null,
  workflow: saved ? { request: saved.request, status: saved.status, revision: 1, draftHash: 'd'.repeat(64), approvalExpiresAtMs: 0, draftExpiresAtMs: Date.now() + 1e6, failedAttemptId: '', providerAccepted: saved.status === 'provider_accepted', deliveryVerified: false } : null });

let routes: (url: string, method: string, body: Record<string, unknown> | null) => unknown;
beforeEach(() => {
  saved = null; canSend = true; calls.length = 0;
  sendAnswer = () => { saved!.status = 'provider_accepted'; return { ok: true, code: 'PROVIDER_ACCEPTED' }; };
  routes = (url, method, body) => {
    if (url.startsWith('/api/admin-owner-alerts')) return { ok: true, data: { text: '네, 한 대로 잡을게요.' } };
    if (url.startsWith('/api/admin-external-inbox?')) return { ok: true, data: { id: ID, channel: 'email', accountId: 'cocotripkr@gmail.com', sourceAtMs: AT, receivedAtMs: AT, sender: 'Bruno Fakeman <bruno@example.invalid>', subject: 'Re: Van', kind: 'text', truncated: false, replySupported: true, text: GUEST } };
    if (url === '/api/admin-reply-korean') return { ok: true, data: { text: ENGLISH, korean: '네, 밴 한 대를 잡아 드리겠습니다.' } };
    if (url === '/api/admin-company-email-draft-suggest') return { ok: true, data: { text: 'Hello, the van is free.', koreanGloss: '안녕하세요, 밴이 비어 있습니다.', warnings: [] } };
    if (url.startsWith('/api/admin-company-email-reply')) {
      if (method === 'GET') return { ok: true, data: detail() };
      if (body!.action === 'draft') { saved = { request: body!.request as Record<string, unknown>, status: 'draft' }; return { ok: true, code: 'DRAFT_SAVED' }; }
      return sendAnswer();
    }
    if (url.startsWith('/api/admin-webchat-inbox')) {
      const session = { sessionId: CHAT, lastMessageAtMs: AT, lastMessageFrom: 'customer', ownerType: 'guest', language: 'ko' };
      if (method === 'GET') return { ok: true, data: { generatedAtMs: AT, session, messages: [{ id: 'm1', from: 'customer', text: '몇 시까지 되나요?', truncated: false, language: 'ko', ts: AT }], messagesPossiblyTruncated: false } };
      return { ok: true, data: { session: { ...session, lastMessageFrom: 'admin' }, requestId: body!.requestId, translated: false, message: { id: 'm2', from: 'admin', text: body!.text, truncated: false, language: 'ko', ts: AT } } };
    }
    throw new Error(`no route ${url}`);
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    calls.push({ url, method: init.method || 'GET', body });
    const answer = routes(url, init.method || 'GET', body) as { ok?: boolean };
    return { ok: answer.ok !== false, status: answer.ok === false ? 409 : 200, json: async () => answer };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(waitForSheetBack);

const open = (over: Partial<React.ComponentProps<typeof AlertReplySheet>> = {}) => {
  const onClose = vi.fn();
  render(<AlertReplySheet target={{ kind: 'inbox', id: ID }} typed={TYPED} draft={false} token={token} onClose={onClose} {...over} />);
  return onClose;
};
const button = (name: string) => screen.getByRole('button', { name, hidden: true });
const target = { kind: 'inbox' as const, id: ID };

describe('알림에서 넘어온 답장', () => {
  it('주소에 할 일이 있을 때만 열린다', () => {
    expect(alertWork(`?inbox=${ID}&typed=${TYPED}`)).toEqual({ target, typed: TYPED, draft: false });
    expect(alertWork(`?inbox=${ID}&draft=1`)).toEqual({ target, typed: '', draft: true });
    expect(alertWork(`?chat=${CHAT}&typed=${TYPED}`)).toEqual({ target: { kind: 'chat', id: CHAT }, typed: TYPED, draft: false });
    for (const none of [`?inbox=${ID}`, '?inbox=mail&draft=1', `?inbox=${ID}&typed=x`, `?chat=${CHAT}&draft=1`, '']) expect(alertWork(none)).toBeNull();
  });

  it('적은 글의 뜻과 나갈 글을 보여 주고, "보내기"를 누르기 전에는 저장도 발송도 없다. 누르면 보인 글 그대로 한 번 나간다', async () => {
    open();
    await screen.findByText('네, 밴 한 대를 잡아 드리겠습니다.');
    expect(screen.getByText('Bruno Fakeman 님께 답장')).toBeTruthy();
    expect(screen.getByText(ENGLISH)).toBeTruthy();
    expect(screen.getByText('영어로 이렇게 나가요')).toBeTruthy();
    expect(of('/api/admin-company-email-reply')).toHaveLength(0);
    fireEvent.click(button('보내기'));
    fireEvent.click(document.querySelector('.ar-send') as HTMLElement);
    await screen.findByText('보냈어요');
    const posts = of('/api/admin-company-email-reply');
    expect(posts.map((call) => call.body!.action)).toEqual(['draft', 'send']);
    expect((posts[1].body!.request as { text: string }).text).toBe(ENGLISH);
    expect(posts[1].body).toMatchObject({ confirmed: true, expectedRevision: 1 });
    await waitFor(() => expect(of('/api/admin-owner-alerts', 'DELETE')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: '보내기', hidden: true })).toBeNull();
  });

  it('나갔는지 모르면 다시 보내는 단추가 없다', async () => {
    sendAnswer = () => ({ ok: false, code: 'DELIVERY_UNCERTAIN' });
    open();
    await screen.findByText(ENGLISH);
    fireEvent.click(button('보내기'));
    await screen.findByText(/나갔는지 확인하지 못했어요/);
    expect(screen.queryByRole('button', { name: '보내기', hidden: true })).toBeNull();
    expect(of('/api/admin-company-email-reply').filter((call) => call.body!.action === 'send')).toHaveLength(1);
  });

  it('이미 보낸 메일이나 보낼 수 없는 메일은 새로 보내지 않는다', async () => {
    saved = { request: { messageId: ID, channel: 'email', expectedSourceAtMs: AT, text: '앞의 답장', key: '11111111-2222-4333-8444-555555555555' }, status: 'provider_accepted' };
    const onClose = open();
    await screen.findByText(ENGLISH);
    fireEvent.click(button('보내기'));
    await screen.findByText(/여기서는 보낼 수 없는 글이에요/);
    expect(of('/api/admin-company-email-reply')).toHaveLength(0);
    // 못 나간 글은 닫기 전에 복사하라고 말하고, 이미 복사했으면 묻지 않는다.
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: vi.fn(async () => undefined) } }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(button('자세한 화면으로'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('먼저 복사해 주세요'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(button('이 글 복사'));
    await screen.findByText('복사했어요');
    await act(async () => { fireEvent.click(button('자세한 화면으로')); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('손님 말로 못 바꾸면 적은 글이 남아 있고, 다시 누르면 된다', async () => {
    const good = routes;
    routes = (url, method, body) => (url === '/api/admin-reply-korean' ? { ok: false, code: 'TRANSLATION_FAILED' } : good(url, method, body));
    open();
    await screen.findByText(/손님 말로 바꾸지 못했어요/);
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('네, 한 대로 잡을게요.');
    routes = good;
    fireEvent.click(button('영어로 바꾸기'));
    await screen.findByText(ENGLISH);
  });

  it('AI 초안: 초안과 뜻을 보여 주고 멈춘다. 고치면 바뀐 글만 나간다', async () => {
    open({ typed: '', draft: true });
    await screen.findByText('안녕하세요, 밴이 비어 있습니다.');
    expect(of('/api/admin-company-email-reply')).toHaveLength(0);
    fireEvent.click(button('한국어로 고치기'));
    fireEvent.change(document.querySelector('textarea') as HTMLElement, { target: { value: '네, 한 대로 잡을게요.' } });
    fireEvent.click(button('영어로 바꾸기'));
    await screen.findByText(ENGLISH);
    fireEvent.click(button('보내기'));
    await screen.findByText('보냈어요');
    expect((saved!.request as { text: string }).text).toBe(ENGLISH);
  });

  it('사이트 채팅의 한국어 손님께는 옮기지 않고 적은 글 그대로', async () => {
    open({ target: { kind: 'chat', id: CHAT } });
    await screen.findByText('이렇게 나가요');
    expect(of('/api/admin-reply-korean')).toHaveLength(0);
    fireEvent.click(button('보내기'));
    await screen.findByText('보냈어요');
    expect(of('/api/admin-webchat-inbox')[0].body).toMatchObject({ sessionId: CHAT, text: '네, 한 대로 잡을게요.', expectedLastMessageAtMs: AT });
  });

  it('안 보낸 답이 있으면 닫기 전에 묻고, 닫으면 맡겨 둔 글을 지운다', async () => {
    const onClose = open();
    await screen.findByText(ENGLISH);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(button('자세한 화면으로'));
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => { fireEvent.click(button('자세한 화면으로')); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(of('/api/admin-owner-alerts', 'DELETE')).toHaveLength(1);
  });

  it('손님 글을 못 읽어도 적은 글을 보여 주고, 묻지 않고 지우지 않는다', async () => {
    const good = routes;
    routes = (url, method, body) => (url.startsWith('/api/admin-external-inbox') ? { ok: false } : good(url, method, body));
    const onClose = open();
    await screen.findByText(/손님 글을 읽지 못했어요/);
    await screen.findByText('네, 한 대로 잡을게요.');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(button('자세한 화면으로'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('먼저 복사해 주세요'));
    expect(onClose).not.toHaveBeenCalled();
    expect(of('/api/admin-owner-alerts', 'DELETE')).toHaveLength(0);
    routes = good;
    fireEvent.click(button('다시 읽기'));
    await screen.findByText(ENGLISH);
  });

  it('다시 읽은 뒤 고친 글을, 늦게 온 앞의 읽기가 되돌리지 않는다', async () => {
    const good = fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
    let late: (() => void) | null = null;
    let guestReads = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/admin-external-inbox') && ++guestReads === 1) return { ok: false, status: 503, json: async () => ({ ok: false }) };
      if (url.startsWith('/api/admin-owner-alerts') && !late) {
        await new Promise<void>((resolve) => { late = resolve; });
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { text: '아홉 시에 가요' } }) };
      }
      return good(url, init);
    }));
    open();
    await screen.findByText(/손님 글을 읽지 못했어요/);
    fireEvent.click(button('다시 읽기'));
    await screen.findByText(ENGLISH);
    fireEvent.click(button('한국어로 고치기'));
    fireEvent.change(document.querySelector('textarea') as HTMLElement, { target: { value: '열 시에 가요' } });
    await act(async () => { late!(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('열 시에 가요');
  });

  it('적은 글을 아직 못 가져왔으면 그렇게 말하고 묻는다', async () => {
    const good = routes;
    routes = (url, method, body) => (url.startsWith('/api/admin-owner-alerts') ? { ok: false } : good(url, method, body));
    const onClose = open();
    await screen.findByText(/손님 글을 읽지 못했어요|못 읽었어요/);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(button('자세한 화면으로'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('아직 못 가져왔어요'));
    expect(onClose).not.toHaveBeenCalled();
    expect(of('/api/admin-owner-alerts', 'DELETE')).toHaveLength(0);
  });
});
