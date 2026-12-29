/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore scaffold. */
/** 라인 답장 (운영자 2026-12-29): 운영자가 눌러야만 나간다. 손님 번호도 글도 열쇠도 지어낸 것이고, 라인에는 닿지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createAdminLineReplyHandler } from '../../api/admin-line-reply.js';
import { LINE_OPEN } from '../../api/_shared/line-inbox.js';
import { createLineReplySender, readLineReplyConfig } from '../../api/_shared/line-reply.js';
import { prepareExternalInboxMessage } from '../../api/_shared/external-inbox-store.js';
import { nextInboxCaseOnMessage } from '../../api/_shared/external-inbox-retention.js';

const NOW = Date.parse('2027-02-03T03:00:00.000Z');
const DAY = 86_400_000;
const CHANNEL = '1650000001';
const GUEST = `U${'a1'.repeat(16)}`;
const KEY = '12345678-1234-4234-8234-123456789abc';
const TOKEN = 'synthetic-line-token-for-tests-0123456789';
const URL_BASE = 'https://cocotripkr.com/api/admin-line-reply';
const ENV: Record<string, string> = { VERCEL_ENV: 'production', LINE_INBOX_ENABLED: 'true', LINE_INBOX_CHANNEL_ID: CHANNEL, LINE_INBOX_CHANNEL_SECRET: 'line-secret-for-tests-only',
  LINE_REPLY_ENABLED: 'true', LINE_REPLY_ACCESS_TOKEN: TOKEN };

function setup({ env = ENV, kind = 'text', blockedAtMs = 0, answers = [() => new Response(JSON.stringify({ sentMessages: [{ id: '777' }] }), { status: 200 })] as (() => any)[] }: any = {}) {
  let clock = NOW;
  const prepared = prepareExternalInboxMessage({ channel: 'line', accountId: CHANNEL, providerMessageId: '5001', providerThreadId: GUEST, sender: GUEST, subject: '',
    sourceAtMs: NOW - 10_000, kind, text: kind === 'text' ? '明日は何時ですか？' : '' }, { nowMs: NOW, retentionDays: 30 }) as any;
  const casePath = `external_inbox_cases/${prepared.data.caseId}`;
  const db = createFakeFirestore({ [`external_inbox_messages/${prepared.docId}`]: prepared.data,
    [casePath]: { ...(nextInboxCaseOnMessage(null, prepared.data, NOW) as any), ...(blockedAtMs ? { blockedAtMs } : {}) } }) as any;
  const sent: any[] = [];
  const fetchImpl = vi.fn(async (url: string, init: any) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return answers[Math.min(sent.length, answers.length) - 1](); });
  const loadDb = vi.fn(async () => db);
  const handler = createAdminLineReplyHandler({ env, now: () => clock, authenticate: async () => ({ ok: true, uid: 'synthetic-owner' }), loadDb,
    senderFactory: (options: any) => createLineReplySender({ ...options, env, fetchImpl: fetchImpl as any, now: () => clock }) } as any);
  const request = { messageId: prepared.docId, channel: 'line', text: '明日は9時にお迎えに参ります。', expectedSourceAtMs: NOW - 10_000, key: KEY };
  const call = async (method: string, body?: any) => {
    const out: any = {};
    await handler({ method, url: method === 'GET' ? `${URL_BASE}?id=${prepared.docId}` : URL_BASE, headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json', origin: 'https://cocotripkr.com' },
      body: body && JSON.stringify(body) } as any, { writeHead: (status: number) => { out.status = status; }, end: (raw?: string) => { out.body = raw ? JSON.parse(raw) : null; } } as any);
    return out;
  };
  const draft = () => call('POST', { action: 'draft', request });
  const send = async (over: any = {}) => {
    const { workflow } = (await call('GET')).body.data;
    return call('POST', { action: 'send', request, expectedRevision: workflow.revision, expectedDraftHash: workflow.draftHash, expectedApprovalExpiresAtMs: 0, confirmed: true, ...over });
  };
  return { db, sent, fetchImpl, loadDb, call, draft, send, request, casePath, tick: (ms: number) => { clock += ms; } };
}

beforeEach(() => {
  LINE_OPEN.date = '2027-02-01';
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('EXTERNAL_NETWORK_FORBIDDEN'); }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { LINE_OPEN.date = ''; expect(globalThis.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('라인 답장', () => {
  it.each([
    ['답장 스위치', { LINE_REPLY_ENABLED: '' }, 'REPLY_DISABLED'], ['미리보기', { VERCEL_ENV: 'preview' }, 'REPLY_DISABLED'], ['받기 스위치', { LINE_INBOX_ENABLED: '' }, 'INBOX_CONNECTION_REQUIRED'],
  ])('%s가 꺼져 있으면 DB 도 열지 않는다', async (_label, patch, reason) => {
    const f = setup({ env: { ...ENV, ...patch } });
    expect((await f.call('GET')).body.data).toMatchObject({ canSend: false, reason });
    expect((await f.draft()).status).toBe(503);
    expect(f.loadDb).not.toHaveBeenCalled();
  });

  it('처리방침 시행일이 비어 있으면 답장도 꺼져 있다', async () => {
    LINE_OPEN.date = '';
    const f = setup();
    expect((await f.call('GET')).body.data).toMatchObject({ canSend: false, reason: 'INBOX_CONNECTION_REQUIRED' });
  });

  it('초안만으로는 나가지 않고, 확인하고 누르면 그 손님께 한 번 나간다', async () => {
    const f = setup();
    expect((await f.draft()).status).toBe(200);
    expect(f.sent).toEqual([]);
    expect((await f.send({ confirmed: false })).status).toBe(400);
    expect(f.sent).toEqual([]);
    expect(await f.send()).toMatchObject({ status: 200, body: { ok: true, code: 'PROVIDER_ACCEPTED' } });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).toMatchObject({ url: 'https://api.line.me/v2/bot/message/push', body: { to: GUEST, messages: [{ type: 'text', text: f.request.text }] } });
    expect(f.sent[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(f.sent[0].headers['X-Line-Retry-Key']).toMatch(/^[0-9a-f-]{36}$/);
    await f.send();
    expect(f.sent).toHaveLength(1);
    expect(JSON.stringify(f.db.__dump())).not.toContain(TOKEN);
  });

  it('열쇠가 없으면 초안은 되지만 보낼 수 없다', async () => {
    const f = setup({ env: { ...ENV, LINE_REPLY_ACCESS_TOKEN: '' } });
    expect((await f.draft()).status).toBe(200);
    expect((await f.call('GET')).body.data).toMatchObject({ canCompose: true, canSend: false });
    await f.send();
    expect(f.sent).toEqual([]);
    expect(readLineReplyConfig(ENV, { ready: true, accountId: CHANNEL })).toMatchObject({ dispatchEnabled: true, reason: null });
  });

  it.each([['차단한 손님', { blockedAtMs: NOW - 5000 }, 0, 'LINE_GUEST_BLOCKED'], ['이레가 지난 글', {}, 7 * DAY, 'LINE_WINDOW_EXPIRED']])('%s께는 보내지 못한다', async (_label, options, later, reason) => {
    const f = setup(options);
    f.tick(later as number);
    expect((await f.call('GET')).body.data).toMatchObject({ canSend: false, reason });
    expect((await f.draft()).body.ok).toBe(false);
    expect(f.sent).toEqual([]);
  });

  it('초안을 저장한 뒤 손님이 차단하면 나가지 않는다', async () => {
    const f = setup();
    await f.draft();
    const [collection, id] = f.casePath.split('/');
    const body = { action: 'send', request: f.request, ...(({ revision, draftHash }: any) => ({ expectedRevision: revision, expectedDraftHash: draftHash }))((await f.call('GET')).body.data.workflow), expectedApprovalExpiresAtMs: 0, confirmed: true };
    await f.db.collection(collection).doc(id).update({ blockedAtMs: NOW });
    expect((await f.call('POST', body)).body.ok).toBe(false);
    expect(f.sent).toEqual([]);
  });

  it('손님이 취소한 글에는 답장이 없다', async () => {
    const f = setup({ kind: 'unsent' });
    expect((await f.call('GET')).body.data?.canCompose || false).toBe(false);
    expect((await f.draft()).body.ok).toBe(false);
  });
});

describe('라인의 답을 우리 말로', () => {
  const json = (status: number, body: any = {}) => () => new Response(JSON.stringify(body), { status });
  const accepted = { sentMessages: [{ id: '777' }] };
  const broken = () => { throw new Error('the line broke'); };
  it.each([
    ['끊긴 뒤 같은 번호로 다시 물으니 이미 나갔다(409)', [broken, json(409, accepted)], 'PROVIDER_ACCEPTED', 2],
    ['라인 쪽 고장 뒤 다시 되었다', [json(500), json(200, accepted)], 'PROVIDER_ACCEPTED', 2],
    ['두 번 다 끊겼다: 모른다', [broken], 'DELIVERY_UNCERTAIN', 2],
    ['끊긴 뒤 거절: 첫 시도를 모른다', [broken, json(400)], 'DELIVERY_UNCERTAIN', 2],
    ['한 달 통 수를 다 썼다(429): 안 나갔다', [json(429, { message: 'You have reached your monthly limit.' })], 'PRE_SEND_FAILURE', 1],
    ['열쇠가 틀렸다(401): 안 나갔다', [json(401)], 'PRE_SEND_FAILURE', 1],
    ['번호 없는 200: 모른다', [json(200)], 'DELIVERY_UNCERTAIN', 1],
  ])('%s', async (_label, answers, code, tries) => {
    const f = setup({ answers });
    await f.draft();
    const result = await f.send();
    expect(result.body.code).toBe(code);
    expect(f.sent).toHaveLength(tries as number);
    expect(new Set(f.sent.map((item) => item.headers['X-Line-Retry-Key'])).size).toBe(1);
  });
});
