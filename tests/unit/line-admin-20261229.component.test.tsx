// @vitest-environment jsdom
/** 컨트롤의 라인 화면 (운영자 2026-12-29). 글과 번호는 지어낸 것이다. */
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminExternalInbox } from '../../src/components/AdminExternalInbox';
import { AdminCompanyEmailReply } from '../../src/components/AdminCompanyEmailReply';
import { adminExternalInboxCopy, isExternalInboxOverview } from '../../src/lib/adminExternalInboxCopy';
import { adminLineReplyCopy, lineReplyBlockedReason } from '../../src/lib/adminCompanyEmailReply';

void React;
const auth = vi.hoisted(() => ({ user: { uid: 'synthetic-owner', getIdToken: async () => 'synthetic-token' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
const ID = 'e'.repeat(64);
const GUEST = `U${'a1'.repeat(14)}beef`;
const AT = Date.now() - 60_000;
const TEXT = '請問明天機場接送幾點到？';
const copy = adminExternalInboxCopy.ko;
const reply = adminLineReplyCopy.ko;
const row = { id: ID, channel: 'line', sourceAtMs: AT, receivedAtMs: AT, sender: GUEST, subject: '', kind: 'text', truncated: false };
const status = (channel: string, extra = {}) => ({ channel, status: 'received', lastSuccessAtMs: AT, lastReceivedAtMs: AT, ...extra });
let list: Record<string, unknown>;
let detail: Record<string, unknown>;
let saved: { request: Record<string, unknown>; status: string } | null;
const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];

beforeEach(() => {
  saved = null; calls.length = 0;
  list = { generatedAtMs: Date.now(), channels: [status('email'), status('email', { accountId: '2001leety@gmail.com' }), status('whatsapp'), status('instagram'), status('line')], messages: [row], possiblyTruncated: false, listStatus: 'ok' };
  detail = { messageId: ID, sourceAtMs: AT, recipient: GUEST, canCompose: true, reason: null };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const method = init.method || 'GET';
    calls.push({ url, method, body });
    const answer = () => {
      if (url.startsWith('/api/admin-line-reply')) {
        if (method === 'GET') return { ok: true, data: { canSend: saved?.status === 'draft', ...detail, workflow: saved && { request: saved.request, status: saved.status, revision: 1, draftHash: 'd'.repeat(64), approvalExpiresAtMs: 0, draftExpiresAtMs: Date.now() + 1e6, failedAttemptId: '', providerAccepted: saved.status === 'provider_accepted', deliveryVerified: false } } };
        if (body.action === 'draft') { saved = { request: body.request, status: 'draft' }; return { ok: true, code: 'DRAFT_SAVED' }; }
        saved = { ...saved!, status: 'provider_accepted' };
        return { ok: true, code: 'PROVIDER_ACCEPTED' };
      }
      if (url.startsWith('/api/admin-external-inbox?')) return { ok: true, data: { ...row, text: TEXT, textKo: '내일 공항에 몇 시에 오시나요?' } };
      if (url.startsWith('/api/admin-external-inbox')) return { ok: true, data: list };
      return { ok: false };
    };
    const value = answer();
    return { ok: value.ok, status: value.ok ? 200 : 503, json: async () => value };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('컨트롤 문의함의 라인', () => {
  it('메일 둘, 왓츠앱, 인스타그램, 라인이 함께 있어도 문의함이 열린다', () => {
    expect(isExternalInboxOverview(list)).toBe(true);
  });

  it('라인만 골라 보고, 손님은 끝 네 글자로만, 한국어 뜻과 원문을 함께 보여 준다', async () => {
    render(<AdminExternalInbox language="ko" />);
    await screen.findByText(`${copy.lineSender} (beef)`);
    const filter = screen.getAllByRole('combobox').find((item) => within(item).queryByRole('option', { name: 'LINE' }))!;
    fireEvent.change(filter, { target: { value: 'line' } });
    fireEvent.click(screen.getAllByRole('button', { name: copy.show })[0]);
    await screen.findByText('내일 공항에 몇 시에 오시나요?');
    expect(screen.getByText(TEXT)).toBeTruthy();
    expect(document.body.textContent).not.toContain(GUEST);
    expect(await screen.findByText(reply.quota)).toBeTruthy();
  });

  it('손님이 취소한 글은 취소했다고만 하고 답장 칸이 없다', async () => {
    list = { ...list, messages: [{ ...row, kind: 'unsent' }] };
    render(<AdminExternalInbox language="ko" />);
    fireEvent.click((await screen.findAllByRole('button', { name: copy.show }))[0]);
    await screen.findByText(copy.lineUnsent);
    expect(document.body.textContent).not.toContain(TEXT);
    expect(calls.some((call) => call.url.startsWith('/api/admin-line-reply'))).toBe(false);
  });
});

describe('라인 답장 칸', () => {
  const open = () => render(<AdminCompanyEmailReply channel="line" language="ko" messageId={ID} sourceAtMs={AT} account={auth.user} guestText={TEXT} />);

  it('저장, 확인, 보내기를 차례로 눌러야 나간다. 보내기는 노랑에 남색 글씨, AI 초안은 없다', async () => {
    open();
    fireEvent.change(await screen.findByLabelText(reply.draft), { target: { value: '明天早上九點到。' } });
    fireEvent.click(screen.getByRole('button', { name: reply.saveDraft }));
    await screen.findByText(reply.savedDraft);
    const send = screen.getByRole('button', { name: reply.send });
    expect(send).toBeDisabled();
    expect(send.className).toMatch(/bg-\[#ffc917\].*text-\[#23211f\]/);
    expect(send.className).not.toMatch(/violet|purple|indigo/);
    expect(screen.queryByRole('button', { name: /AI/ })).toBeNull();
    const posts = () => calls.filter((call) => call.method === 'POST');
    expect(posts().map((call) => call.body!.action)).toEqual(['draft']);
    fireEvent.click(screen.getByRole('checkbox', { name: reply.approve }));
    fireEvent.click(send);
    await screen.findByText(reply.gmailAccepted);
    expect(posts().map((call) => [call.url, call.body!.action, call.body!.confirmed])).toEqual([['/api/admin-line-reply', 'draft', undefined], ['/api/admin-line-reply', 'send', true]]);
    expect(document.body.textContent).not.toContain(GUEST);
  });

  it.each([['LINE_GUEST_BLOCKED', reply.sessionStopped], ['LINE_WINDOW_EXPIRED', reply.sessionExpired], ['REPLY_DISABLED', reply.dispatchOff], ['INBOX_CONNECTION_REQUIRED', reply.connectionRequired]])('%s 까닭을 쉬운 말로', async (reason, text) => {
    detail = { ...detail, canCompose: false, canSend: false, reason };
    open();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: reply.send })).toBeNull();
  });

  it('네 말 모두 라인 이름으로, 왓츠앱이라는 말은 없다', () => {
    for (const language of ['ko', 'en', 'ja', 'zh'] as const) {
      expect(JSON.stringify(adminLineReplyCopy[language])).not.toMatch(/WhatsApp|왓츠앱|Gmail/);
      expect(lineReplyBlockedReason(language, 'something-else')).toBeTruthy();
    }
  });
});
