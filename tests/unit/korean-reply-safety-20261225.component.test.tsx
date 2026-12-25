// @vitest-environment jsdom
// 한국어로 쓰는 동안 옛 외국어 글이 나가거나, 늦게 온 번역이 다른 손님의 칸에 들어가지 않는지 (Astra #1713 1회차 세 건).
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCompanyEmailReply } from '@/components/AdminCompanyEmailReply';
import { AdminWebchatInbox } from '@/components/AdminWebchatInbox';
import InquiryResponsePanel from '@/components/admin/InquiryResponsePanel';
import { adminCompanyEmailReplyCopy } from '@/lib/adminCompanyEmailReply';
import { adminWebchatInboxCopy } from '@/lib/adminWebchatInboxCopy';
import { forgetReplyKorean } from '@/lib/replyKorean';

void React;
const auth = vi.hoisted(() => ({ user: null as { uid: string; getIdToken: () => Promise<string> } | null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

const NOW = Date.now();
const copy = adminWebchatInboxCopy.ko;
const json = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => (status < 300 ? { ok: true, data } : { ok: false, code: 'X' }) });
const session = (id: string) => ({ sessionId: `sess_synthetic_${id}_0_chat`, lastMessageAtMs: NOW - 60_000, lastMessageFrom: 'customer', ownerType: 'guest', language: 'en' });
const sessions = [session('guest_a'), session('guest_b')];
const detail = (sessionId: string) => ({
  generatedAtMs: NOW, session: sessions.find((row) => row.sessionId === sessionId), messagesPossiblyTruncated: false,
  messages: [{ id: 'message_1', from: 'customer', text: `안녕하세요 ${sessionId}`, language: 'ko', truncated: false, ts: NOW - 60_000 }],
});
const savedMail = {
  request: { messageId: 'a'.repeat(64), channel: 'email', expectedSourceAtMs: NOW - 1000, text: 'Old saved reply.', key: '11111111-1111-4111-8111-111111111111' },
  status: 'draft', revision: 1, draftHash: 'd'.repeat(64), approvalExpiresAtMs: 0, draftExpiresAtMs: NOW + 86_400_000, failedAttemptId: '', providerAccepted: false, deliveryVerified: false,
};
let writes: { finish: (data: unknown, status?: number) => void }[] = [];
let sent: { url: string; body: Record<string, unknown> }[] = [];
let reply: (body: Record<string, unknown>) => unknown;

beforeEach(() => {
  forgetReplyKorean();
  writes = []; sent = [];
  auth.user = { uid: 'owner', getIdToken: async () => 'token' };
  reply = () => { throw new Error('답을 못 받음'); };
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (url === '/api/admin-reply-korean') {
      if (!body) return json({ enabled: true });
      if (body.action === 'meaning') return json({ korean: body.texts.map((text: string) => `뜻(${text})`) });
      return new Promise((resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('ABORTED')));
        writes.push({ finish: (data, status) => resolve(json(data, status)) });
      });
    }
    if (body) { sent.push({ url, body }); return reply(body); }
    if (url.startsWith('/api/admin-company-email-reply')) {
      return json({ messageId: savedMail.request.messageId, sourceAtMs: NOW - 1000, recipient: 'guest@example.invalid', canCompose: true, canSend: true, reason: null, workflow: savedMail });
    }
    const id = new URL(url, 'https://x.test').searchParams.get('sessionId');
    return json(id ? detail(id) : { generatedAtMs: NOW, sessions, possiblyTruncated: false });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const startWriting = async (text: string) => {
  fireEvent.change(await screen.findByLabelText('한국어로 쓰기'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '영어로 바꾸기' }));
  await waitFor(() => expect(writes.length).toBeGreaterThan(0));
};
/** 뜻이 다 옮겨져 누를 수 있게 된 '한국어로 고치기'. 옮기는 동안에도 단추는 보이지만 잠겨 있다. */
const editButton = () => waitFor(() => {
  const button = screen.getByRole('button', { name: '한국어로 고치기' });
  expect(button).toBeEnabled();
  return button;
}, { timeout: 4000 });
const openChat = async (index: number) => {
  fireEvent.click((await screen.findAllByRole('button', { name: copy.show }))[index]);
  await screen.findByText(`안녕하세요 ${sessions[index === 0 ? 0 : 1].sessionId}`);
};

describe('한국어로 답장 쓰기의 안전', () => {
  it('바꾸는 동안 다른 손님을 열면, 늦게 온 글이 그 손님의 칸에 들어가지 않는다', async () => {
    render(<AdminWebchatInbox language="ko" />);
    await openChat(0);
    await startWriting('A 손님께만 드리는 말');
    fireEvent.click(screen.getByRole('button', { name: copy.show })); // B 손님
    await screen.findByText(`안녕하세요 ${sessions[1].sessionId}`);
    expect(window.confirm).toHaveBeenCalledTimes(1); // 쓰던 글이 있으니 먼저 묻는다
    await act(async () => { writes[0].finish({ text: 'Only for guest A', korean: 'A 손님께만 드리는 말' }); });
    expect(screen.getByLabelText(copy.replyLabel)).toHaveValue('');
    expect(screen.getByLabelText('한국어로 쓰기')).toHaveValue('');
    expect(screen.getByRole('button', { name: copy.review })).toBeDisabled();
  });

  it('채팅: 고치기 시작하면 마지막 확인 칸이 닫히고, 바뀔 때까지 옛 글을 보낼 수 없다', async () => {
    render(<AdminWebchatInbox language="ko" />);
    await openChat(0);
    fireEvent.change(await screen.findByLabelText(copy.replyLabel), { target: { value: 'Old text' } });
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    expect(screen.getByRole('button', { name: copy.confirmSend })).toBeEnabled();
    fireEvent.click(await editButton());
    expect(screen.queryByRole('button', { name: copy.confirmSend })).toBeNull();
    expect(screen.getByRole('button', { name: copy.review })).toBeDisabled();
    await startWriting('새 글');
    await act(async () => { writes[0].finish(null, 502); });
    expect(await screen.findByText(/바꾸지 못했어요/)).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.review })).toBeDisabled(); // 바꾸지 못했으면 계속 막힌다
    fireEvent.click(screen.getByRole('button', { name: '그만두기' }));
    expect(screen.queryByRole('button', { name: copy.confirmSend })).toBeNull(); // 옛 글도 다시 확인해야 나간다
    expect(screen.getByRole('button', { name: copy.review })).toBeEnabled();
  });

  it('채팅: 보냈는지 모르는 동안에는 고칠 수 없고, 다시 보내기는 확인한 그 글이다', async () => {
    render(<AdminWebchatInbox language="ko" />);
    await openChat(0);
    fireEvent.change(await screen.findByLabelText(copy.replyLabel), { target: { value: 'Reviewed text' } });
    await editButton();
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    fireEvent.click(screen.getByRole('button', { name: copy.confirmSend }));
    await screen.findByText(copy.uncertain);
    expect(screen.getByRole('button', { name: '한국어로 고치기' })).toBeDisabled();
    expect(screen.getByLabelText(copy.replyLabel)).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: copy.retrySame }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual(sent[0].body);
  });

  it('메일: 고치는 동안 확인 표시가 풀리고 저장도 발송도 막힌다', async () => {
    const mail = adminCompanyEmailReplyCopy.ko;
    const account = { getIdToken: async () => 'token' };
    render(<AdminCompanyEmailReply language="ko" messageId={savedMail.request.messageId} sourceAtMs={NOW - 1000} account={account} />);
    const edit = await editButton();
    await waitFor(() => expect(edit).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('checkbox', { name: mail.approve }));
    expect(screen.getByRole('button', { name: mail.send })).toBeEnabled();
    fireEvent.click(edit);
    expect(screen.getByRole('checkbox', { name: mail.approve })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: mail.approve })).toBeDisabled();
    expect(screen.getByRole('button', { name: mail.send })).toBeDisabled();
    expect(screen.getByRole('button', { name: mail.saveDraft })).toBeDisabled();
    await startWriting('새 글');
    await act(async () => { writes[0].finish({ text: 'New reply.', korean: '새 글' }); });
    expect(screen.getByLabelText(mail.draft)).toHaveValue('New reply.');
    expect(screen.queryByRole('button', { name: mail.send })).toBeNull(); // 저장하기 전에는 보낼 수 없다
    expect(screen.getByRole('button', { name: mail.saveDraft })).toBeEnabled();
    expect(sent).toHaveLength(0);
  });

  it('문의: 고치는 동안 고객 이메일 발송과 복사가 막히고, 바뀐 뒤에는 새 글이 나간다', async () => {
    reply = () => ({ ok: true, status: 200, json: async () => ({ ok: true, code: 'SENT' }) });
    render(<InquiryResponsePanel inquiryId="q1" email="stored@example.invalid" getIdToken={async () => 'token'}
      workflow={{ draftStatus: 'ready', draftSubject: 'Hello', draftBody: 'Old body', draftLanguage: 'en', draftRevision: 2, deliveryStatus: 'not_sent' }} />);
    const edit = await editButton();
    await waitFor(() => expect(edit).toBeEnabled(), { timeout: 3000 });
    const send = screen.getByRole('button', { name: /고객 이메일 발송/ });
    fireEvent.click(edit);
    expect(send).toBeDisabled();
    expect(screen.getByRole('button', { name: /초안 복사/ })).toBeDisabled();
    await startWriting('새 글');
    await act(async () => { writes[0].finish({ text: 'New body', korean: '새 글' }); });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.body).toBe('New body');
  });
});
