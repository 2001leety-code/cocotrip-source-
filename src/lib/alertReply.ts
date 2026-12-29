import { isWebchatDetail, isWebchatReply } from '@/lib/adminWebchatInboxContract';
import { isExternalInboxDetail } from '@/lib/adminExternalInboxCopy';
import { isCompanyEmailReplyActionResult, isCompanyEmailReplyDetail, isWhatsAppDraftSuggestion, type CompanyEmailReplyDetail, type ManualReplyChannel } from '@/lib/adminCompanyEmailReply';
import { textLanguage, type ReplyLanguage, type TokenSource } from '@/lib/replyKorean';

/**
 * 폰 알림에서 "답장하기"에 한국어로 적었거나 "AI 초안"을 눌러 온 답장 (2026-12-29, 운영자 "카톡은 막 답장하기 이런 것도 있고").
 * 새 발송 길을 만들지 않는다: 읽기, 초안 저장, 발송은 답장 화면이 쓰던 서버 길 그대로다. 여기서는 그 둘(저장, 발송)을 "보내기" 한 번에 잇는다.
 */
export interface AlertTarget { kind: 'inbox' | 'chat'; id: string }
export interface AlertGuest { name: string; text: string; language: 'ko' | ReplyLanguage; channel: ManualReplyChannel | 'chat'; atMs: number; textKo: string }
/** sent = 받아 줌, unknown = 나갔는지 모름(다시 누르면 두 번 갈 수 있다), stale = 그사이 새 글, blocked = 지금은 보낼 수 없음, failed = 확실히 안 나감 */
export type SendResult = 'sent' | 'unknown' | 'stale' | 'blocked' | 'failed';

const HASH = /^[a-f0-9]{64}$/;
/** 주소에서 이 화면이 할 일을 읽는다. 할 일이 없으면 null(지금까지처럼 그 글만 열린다). */
export function alertWork(search: string): { target: AlertTarget; typed: string; draft: boolean } | null {
  const query = new URLSearchParams(search);
  const typed = query.get('typed') || '';
  const draft = query.get('draft') === '1';
  if (typed ? !HASH.test(typed) : !draft) return null;
  const inbox = query.get('inbox') || '';
  const chat = query.get('chat') || '';
  if (HASH.test(inbox)) return { target: { kind: 'inbox', id: inbox }, typed, draft: draft && !typed };
  return typed && /^sess_[\w-]{24,120}$/.test(chat) ? { target: { kind: 'chat', id: chat }, typed, draft: false } : null;
}

async function ask(token: TokenSource, url: string, init: { method?: string; body?: unknown; waitMs?: number } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const bearer = await token();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), init.waitMs || 12_000);
  try {
    const response = await fetch(url, { method: init.method || 'GET', cache: 'no-store', signal: controller.signal,
      headers: { Authorization: `Bearer ${bearer}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
    const body: unknown = await response.json();
    return { status: response.status, body: body && typeof body === 'object' ? body as Record<string, unknown> : {} };
  } finally { window.clearTimeout(timer); }
}

const nameOf = (sender: string) => {
  const raw = sender.replace(/\s*<[^<>]*>\s*$/, '').replace(/^["']+|["']+$/g, '').trim();
  return raw && !raw.includes('@') ? raw : '';
};

export async function loadGuest(token: TokenSource, target: AlertTarget): Promise<AlertGuest> {
  if (target.kind === 'chat') {
    const { body } = await ask(token, `/api/admin-webchat-inbox?sessionId=${encodeURIComponent(target.id)}`);
    if (body.ok !== true || !isWebchatDetail(body.data)) throw new Error('GUEST_UNAVAILABLE');
    const { session, messages } = body.data;
    const last = [...messages].reverse().find((message) => message.from === 'customer');
    const text = last ? last.text : '';
    return { name: '', text, language: session.language ? session.language : textLanguage(text), channel: 'chat', atMs: session.lastMessageAtMs, textKo: '' };
  }
  const { body } = await ask(token, `/api/admin-external-inbox?id=${target.id}`);
  if (body.ok !== true || !isExternalInboxDetail(body.data) || (body.data.channel !== 'email' && body.data.channel !== 'whatsapp')) throw new Error('GUEST_UNAVAILABLE');
  const { sender, text, channel, sourceAtMs, textKo } = body.data;
  return { name: channel === 'email' ? nameOf(sender) : '', text, language: textLanguage(text), channel, atMs: sourceAtMs, textKo: textKo || '' };
}

export async function readTyped(token: TokenSource, id: string): Promise<string> {
  const { body } = await ask(token, `/api/admin-owner-alerts?typed=${id}`);
  const data = body.data as { text?: unknown } | undefined;
  if (body.ok !== true || typeof data?.text !== 'string') throw new Error('TYPED_UNAVAILABLE');
  return data.text;
}
/** 못 지워도 하루 뒤에는 읽히지 않는다. */
export const dropTyped = (token: TokenSource, id: string) => ask(token, `/api/admin-owner-alerts?typed=${id}`, { method: 'DELETE' }).then(() => undefined, () => undefined);

export async function suggestReply(token: TokenSource, id: string, channel: ManualReplyChannel): Promise<{ text: string; korean: string }> {
  const { body } = await ask(token, channel === 'whatsapp' ? '/api/admin-whatsapp-draft-suggest' : '/api/admin-company-email-draft-suggest', { method: 'POST', body: { messageId: id }, waitMs: 30_000 });
  if (body.ok !== true || !isWhatsAppDraftSuggestion(body.data)) throw new Error('DRAFT_UNAVAILABLE');
  return { text: body.data.text, korean: body.data.koreanGloss || '' };
}

const STALE = ['DRAFT_CONFLICT', 'SOURCE_EXPIRED', 'DRAFT_EXPIRED', 'RETENTION_CHANGED', 'APPROVAL_EXPIRED', 'SOURCE_CHANGED'];

async function sendInbox(token: TokenSource, id: string, channel: ManualReplyChannel, atMs: number, text: string): Promise<SendResult> {
  const endpoint = channel === 'whatsapp' ? '/api/admin-whatsapp-reply' : '/api/admin-company-email-reply';
  const read = async (): Promise<CompanyEmailReplyDetail<ManualReplyChannel> | null> => {
    const { body } = await ask(token, `${endpoint}?id=${id}`);
    return body.ok === true && isCompanyEmailReplyDetail(body.data, channel) && body.data.messageId === id ? body.data : null;
  };
  let sending = false;
  try {
    const before = await read();
    if (!before || !before.canCompose) return 'blocked';
    const old = before.workflow;
    // 앞의 답장이 나갔거나 나갔는지 모르면 여기서 또 보내지 않는다. 자세한 화면에서 본다.
    if (old && (old.providerAccepted || ['sending', 'outcome_unknown', 'failed_pre_send'].includes(old.status))) return 'blocked';
    let saved = old && old.request.text === text ? before : null;
    if (!saved) {
      const request = { messageId: id, channel, expectedSourceAtMs: atMs, text, key: crypto.randomUUID() };
      const { body } = await ask(token, endpoint, { method: 'POST', body: { action: 'draft', request, ...(old ? { expectedRevision: old.revision, expectedDraftHash: old.draftHash } : {}) } });
      if (!isCompanyEmailReplyActionResult(body) || !body.ok) return isCompanyEmailReplyActionResult(body) && STALE.includes(body.code) ? 'stale' : 'failed';
      saved = await read();
    }
    const flow = saved ? saved.workflow : null;
    // 화면에 보인 글과 한 글자도 다르지 않은 것만 보낸다.
    if (!saved || !flow || flow.request.text !== text) return 'failed';
    if (!saved.canSend) return 'blocked';
    sending = true;
    const { body } = await ask(token, endpoint, { method: 'POST', waitMs: 25_000, body: { action: 'send', request: flow.request, expectedRevision: flow.revision,
      expectedDraftHash: flow.draftHash, expectedApprovalExpiresAtMs: flow.approvalExpiresAtMs, confirmed: true } });
    if (!isCompanyEmailReplyActionResult(body)) return 'unknown';
    if (!body.ok) return ['DELIVERY_UNCERTAIN', 'REPLY_UNAVAILABLE'].includes(body.code) ? 'unknown' : STALE.includes(body.code) ? 'stale' : 'failed';
    const after = await read().catch(() => null);
    return after?.workflow?.providerAccepted ? 'sent' : 'unknown';
  } catch { return sending ? 'unknown' : 'failed'; }
}

async function sendChat(token: TokenSource, id: string, atMs: number, text: string, requestId: string): Promise<SendResult> {
  try {
    const { status, body } = await ask(token, '/api/admin-webchat-inbox', { method: 'POST', waitMs: 15_000, body: { sessionId: id, requestId, text, expectedLastMessageAtMs: atMs } });
    if (body.ok === true && isWebchatReply(body.data) && body.data.requestId === requestId && body.data.message.text === text) return 'sent';
    if (body.code === 'STALE_THREAD') return 'stale';
    return body.ok === false && [400, 401, 403, 404, 409].includes(status) ? 'failed' : 'unknown';
  } catch { return 'unknown'; }
}

/** requestId: 채팅은 같은 번호로 다시 물으면 두 번 나가지 않는다. */
export const sendReply = (token: TokenSource, target: AlertTarget, guest: AlertGuest, text: string, requestId: string): Promise<SendResult> =>
  (guest.channel === 'chat' ? sendChat(token, target.id, guest.atMs, text, requestId) : sendInbox(token, target.id, guest.channel, guest.atMs, text));
