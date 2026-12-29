/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 운영자 2026-12-25 "문의는 10분 안에 답한다": 답이 없는 문의는 10분에 한 번, 60분에 한 번 더 운영자에게만 알린다.
 * 모두 지어낸 값이고, 네트워크·실제 DB·실제 발송은 없다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import handler, { WAIT_COLLECTION, dueReminder, inquiryWaitReminderTask, isQuietTime, reminderText } from '../../api/_crons/inquiry-wait-reminder.js';
import { externalInboxReplyDocId } from '../../api/_shared/external-inbox-reply-workflow.js';
import { inboxCaseId, nextInboxCaseOnMessage, transitionInboxCase } from '../../api/_shared/external-inbox-retention.js';
import { LINE_OPEN } from '../../api/_shared/line-inbox.js';
import { sessionDocId } from '../../api/_shared/whatsapp-support-sessions.js';
import { discordSafeText } from '../../api/_shared/discord-safe-text.js';

const authorize = vi.hoisted(() => vi.fn());
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: authorize }));
const PRIVATE = 'fake-guest-name-mail-phone-text';
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOON = Date.parse('2026-12-28T12:00:00+09:00');
const kst = (text: string) => Date.parse(`2026-12-${text}:00+09:00`);
const UID = 'fake-owner';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-controller-endpoint';
const SUB_ID = `${UID}_${Buffer.from(ENDPOINT).toString('base64').slice(-32)}`;
const key = (size: number) => Buffer.alloc(size, 4).toString('base64url');
const ACCOUNT = '100200300';
const GUEST_NUMBER = '15550001111';
const mailEnv = (prefix: string, email: string) => ({ [`${prefix}ENABLED`]: 'true', [`${prefix}EMAIL`]: email, [`${prefix}CLIENT_ID`]: 'fake', [`${prefix}CLIENT_SECRET`]: 'fake',
  [`${prefix}REFRESH_TOKEN`]: 'fake', [`${prefix}CAPTURE_START_AT`]: '2026-12-01T00:00:00Z', [`${prefix}RETENTION_DAYS`]: '30' });
const environment = (): Record<string, string> => ({
  VERCEL_ENV: 'production', OWNER_EVENT_PUSH_ENABLED: 'true', OWNER_NOTIFICATION_UID: UID, OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID,
  OWNER_NOTIFICATION_LANGUAGE: 'ko', OWNER_NOTIFICATION_RETENTION_DAYS: '7', ADMIN_EMAIL: 'fake-owner@example.invalid',
  CRON_SECRET: 'fake-only-cursor-secret-with-32-characters', VAPID_PUBLIC_KEY: key(65), VITE_VAPID_PUBLIC_KEY: key(65), VAPID_PRIVATE_KEY: key(32),
  ...mailEnv('COMPANY_GMAIL_INBOX_', 'cocotripkr@gmail.com'), ...mailEnv('SECONDARY_GMAIL_INBOX_', '2001leety@gmail.com'), SECONDARY_GMAIL_INBOX_LABEL_ID: 'Label_9',
});
// The WhatsApp switch is read by its own module with its own tests; here only its answer matters.
vi.mock('../../api/_shared/whatsapp-inbox.js', async (original) => ({ ...(await original() as object),
  readWhatsAppInboxConfig: (env: Record<string, string>) => ({ ready: env.WA !== 'off', accountId: '100200300', captureStartAtMs: Date.parse('2026-12-01T00:00:00Z'), retentionDays: 30, channel: 'whatsapp', status: 'ready' }) }));

type Row = Record<string, any>;
const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 });
const num = (value: any): any => (value instanceof Date ? value.getTime() : value && typeof value === 'object' && 'seconds' in value ? value.seconds * 1000 + value.nanoseconds / 1e6 : value);
const pick = (row: Row, field: string) => field.split('.').reduce((at: any, part) => at?.[part], row);

function world(at = NOON) {
  const records = new Map<string, Row>();
  const broken = new Set<string>();
  const queries: { name: string; fields: string[] }[] = [];
  const writes: string[] = [];
  let current = at;
  let step = 0; // 시계를 부를 때마다 이만큼 흐른다
  let chain: Promise<unknown> = Promise.resolve();
  const snapshot = (path: string, row?: Row) => ({ id: path.split('/').at(-1), ref: ref(path), exists: Boolean(row), data: () => row && structuredClone(row) });
  const put = (path: string, data: Row, merge = false) => {
    if (!path.startsWith(`${WAIT_COLLECTION}/`)) throw new Error('SOURCE_WRITE_FORBIDDEN');
    writes.push(path);
    records.set(path, merge ? { ...records.get(path), ...data } : data);
  };
  const ref = (path: string): any => ({ path, id: path.split('/').at(-1), collection: (name: string) => collection(`${path}/${name}`),
    get: async () => { if (broken.has(path.split('/')[0])) throw new Error(PRIVATE); return snapshot(path, records.get(path)); },
    set: async (data: Row, options?: Row) => put(path, data, options?.merge) });
  const collection = (name: string): any => {
    const tests: ((path: string, row: Row) => boolean)[] = [];
    let fields: string[] = [];
    let order: [string, number] | null = null;
    let maximum = 1e9;
    let after = '';
    const query: any = {
      doc: (id: string) => ref(`${name}/${id}`),
      where: (field: string, op: string, value: any) => {
        tests.push((path, row) => {
          const actual = field === '__name__' ? path.split('/').at(-1) : num(pick(row, field));
          return op === 'in' ? value.includes(actual) : actual !== undefined && (op === '>=' ? actual >= num(value) : actual <= num(value));
        });
        return query;
      },
      orderBy: (field: string, direction = 'asc') => { order = [field, direction === 'desc' ? -1 : 1]; return query; },
      select: (...names: string[]) => { fields = names; return query; },
      limit: (count: number) => { maximum = count; return query; },
      startAfter: (last: Row) => { after = last.id; return query; },
      get: async () => {
        if (broken.has(name.split('/')[0])) throw new Error(PRIVATE);
        if (fields.length) queries.push({ name, fields });
        const rows = [...records].filter(([path, row]) => path.startsWith(`${name}/`) && !path.slice(name.length + 1).includes('/') && tests.every((test) => test(path, row)));
        if (order) rows.sort((a, b) => (num(pick(a[1], order![0])) - num(pick(b[1], order![0]))) * order![1]);
        const from = after ? rows.findIndex(([path]) => path === `${name}/${after}`) + 1 : 0;
        return { docs: rows.slice(from, from + maximum).map(([path, row]) => {
          if (!fields.length) return snapshot(path, row);
          const out: Row = {};
          for (const field of fields) {
            const value = pick(row, field);
            if (value === undefined) continue;
            const [group, leaf] = field.split('.');
            if (leaf) out[group] = { ...out[group], [leaf]: value }; else out[field] = value;
          }
          return snapshot(path, out);
        }) };
      },
    };
    return query;
  };
  const db = { collection, runTransaction: (run: (tx: any) => Promise<unknown>) => {
    const next = chain.then(async () => {
      const staged: (() => void)[] = [];
      const answer = await run({ get: (target: any) => { if (staged.length) throw new Error('READ_AFTER_WRITE'); return target.get(); },
        set: (target: any, data: Row, options?: Row) => { staged.push(() => put(target.path, data, options?.merge)); },
        delete: (target: any) => { staged.push(() => { records.delete(target.path); }); } });
      staged.forEach((write) => write());
      return answer;
    });
    chain = next.catch(() => {});
    return next;
  } };
  records.set(`push_subscriptions/${SUB_ID}`, { uid: UID, endpoint: ENDPOINT, keys: { p256dh: key(65), auth: key(16) } });
  const env = environment();
  const threads = new Map<string, Row[] | null>();
  const gmail = vi.fn(async (url: string) => {
    if (url.startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'fake', token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/gmail.readonly' });
    const id = decodeURIComponent(new URL(url).pathname.split('/').at(-1)!);
    const messages = threads.get(id);
    return messages ? Response.json({ messages: messages.map((m) => ({ ...m, internalDate: String(m.at), at: undefined })) }) : new Response('', { status: 404 });
  });
  const send = vi.fn<(...args: any[]) => Promise<Row>>(async () => ({ outcome: 'accepted' }));
  const notify = vi.fn<(...args: any[]) => Promise<Row>>(async () => ({ ok: true }));
  const auth = { getUser: async () => ({ uid: UID, email: 'fake-owner@example.invalid', emailVerified: true, disabled: false, customClaims: {} }) };
  const loadServices = vi.fn(async () => ({ db, auth, documentId: '__name__' }));
  const run = () => inquiryWaitReminderTask({ env, now: () => { const was = current; current += step; return was; }, loadServices, fetchImpl: gmail, send, notify } as any) as Promise<Row>;

  const quote = (id: string, createdMs: number, data: Row = {}) => records.set(`charter_inquiries/${id}`, { status: 'NEW', createdAt: ts(createdMs), name: PRIVATE, email: PRIVATE, details: PRIVATE, ...data });
  const inbox = (channel: 'email' | 'whatsapp' | 'instagram' | 'line', name: string, sourceAtMs: number, data: Row = {}, thread = 'thread1') => {
    const accountId = data.accountId || (channel === 'email' ? 'cocotripkr@gmail.com' : ACCOUNT); // Instagram: the same fake number
    const providerThreadId = channel === 'email' ? thread : GUEST_NUMBER;
    const base = { channel, accountId, providerThreadId, providerMessageId: name, sourceAtMs, receivedAtMs: sourceAtMs + 1000, sender: PRIVATE, subject: PRIVATE, text: PRIVATE,
      kind: channel === 'email' ? 'email' : 'text', retentionPolicyVersion: 2, expiresAtMs: 0, expiresAt: null };
    const row: Row = { ...base, caseId: inboxCaseId(base), ...(channel === 'whatsapp' ? { whatsappPolicyVersion: 1, whatsappSessionId: sessionDocId(ACCOUNT, GUEST_NUMBER) }
      : channel !== 'email' ? {} : { gmailReply: { autoSubmitted: false, listHeader: false, noReply: false, recipient: 'guest@example.invalid' } }), ...data };
    const id = createHash('sha256').update(JSON.stringify(['external-inbox.v1', channel, accountId, name])).digest('hex');
    records.set(`external_inbox_messages/${id}`, row);
    const casePath = `external_inbox_cases/${row.caseId}`;
    records.set(casePath, nextInboxCaseOnMessage(records.get(casePath) || null, row, row.receivedAtMs));
    if (channel === 'email') threads.set(thread, [...(threads.get(thread) || []), { id: name, at: sourceAtMs, labelIds: ['INBOX', 'CATEGORY_PERSONAL', 'UNREAD'] }]);
    return { id, casePath };
  };
  const instagram = (name: string, atMs: number) => {
    Object.assign(env, { INSTAGRAM_INBOX_ENABLED: 'true', INSTAGRAM_INBOX_ACCOUNT_ID: ACCOUNT, INSTAGRAM_INBOX_APP_SECRET: 'fake-secret', INSTAGRAM_INBOX_VERIFY_TOKEN: 'fake-token',
      INSTAGRAM_INBOX_CAPTURE_START_AT: '2026-12-01T00:00:00Z', INSTAGRAM_INBOX_RETENTION_DAYS: '30' });
    return inbox('instagram', name, atMs);
  };
  const line = (name: string, atMs: number, data: Row = {}) => {
    LINE_OPEN.date = '2026-12-01';
    Object.assign(env, { LINE_INBOX_ENABLED: 'true', LINE_INBOX_CHANNEL_ID: ACCOUNT, LINE_INBOX_CHANNEL_SECRET: 'fake-line-secret-value' });
    return inbox('line', name, atMs, data);
  };
  const mail = (name: string, atMs: number, data: Row = {}, thread?: string) => inbox('email', name, atMs, data, thread);
  const session = (startedAtMs: number, data: Row = {}) => records.set(`whatsapp_inbox_sessions/${sessionDocId(ACCOUNT, GUEST_NUMBER)}`, { policyVersion: 1, accountId: ACCOUNT, sender: GUEST_NUMBER,
    status: 'active', startedAtMs, expiresAtMs: startedAtMs + 24 * HOUR, updatedAtMs: startedAtMs, closedAtMs: 0, lastStartMessageId: 'start', ...data });
  const whatsapp = (name: string, atMs: number, data: Row = {}) => { if (![...records.keys()].some((path) => path.startsWith('whatsapp_inbox_sessions/'))) session(atMs - MIN); return inbox('whatsapp', name, atMs, data); };
  const chat = (id: string, rows: [string, number, boolean?][]) => {
    const needed = rows.filter(([, , staff]) => staff).map(([, atMs]) => atMs);
    records.set(`chat_sessions/${id}`, { lastMessageFrom: rows.at(-1)![0], ...(needed.length ? { staffNeededAtMs: Math.max(...needed) } : {}) });
    rows.forEach(([from, atMs, staff], index) => records.set(`chat_sessions/${id}/messages/m${index}`, { from, text: PRIVATE, ts: ts(atMs), ...(staff ? { staffNeeded: true } : {}) }));
  };
  const reply = (channel: string, id: string, status: string, atMs: number, approvedAtMs = atMs) => records.set(`external_inbox_reply_workflows/${externalInboxReplyDocId({ channel, messageId: id })}`, { status, updatedAtMs: atMs, approval: { approvedAtMs }, text: PRIVATE });
  const close = (casePath: string, atMs: number) => { const row = records.get(casePath)!; records.set(casePath, transitionInboxCase(row, { action: 'close', expectedRevision: row.revision, confirmation: 'ordinary_no_evidence', nowMs: atMs })); };
  return { records, broken, queries, writes, env, threads, gmail, send, notify, loadServices, run, quote, mail, whatsapp, instagram, line, session, chat, reply, close,
    ticking: (ms: number) => { step = ms; },
    at: async (ms: number) => { current = ms; return run(); }, said: () => send.mock.calls.map(([, payload]) => payload as { title: string; body: string }) };
}
let w: ReturnType<typeof world>;
beforeEach(() => { LINE_OPEN.date = ''; w = world(); });

it('인스타그램 앱에서 이미 답한 쪽지는 알리지 않는다', async () => {
  const { id } = w.instagram('mid1', NOON);
  w.records.set(`whatsapp_auto_replies/${id}`, { status: 'handed', staffAtMs: NOON + 3 * MIN });
  expect(await w.at(NOON + 10 * MIN)).toMatchObject({ code: 'NOTHING_DUE' });
});

it('라인: 손님이 취소한 글과 우리를 차단한 손님은 알리지 않는다', async () => {
  w.line('5001', NOON, { kind: 'unsent', text: '' });
  expect(await w.at(NOON + 10 * MIN)).toMatchObject({ code: 'NOTHING_DUE' });
  const { casePath } = w.line('5002', NOON + 11 * MIN);
  w.records.set(casePath, { ...w.records.get(casePath), blockedAtMs: NOON + 12 * MIN });
  expect(await w.at(NOON + 25 * MIN)).toMatchObject({ code: 'NOTHING_DUE' });
});

it('인스타그램에서 봇의 답이 나갔는지 모르면 알림에 그렇게 적는다', async () => {
  const { id } = w.instagram('mid1', NOON);
  w.records.set(`whatsapp_auto_replies/${id}`, { status: 'unknown' });
  expect(await w.at(NOON + 10 * MIN)).toMatchObject({ code: 'REMINDED' });
  expect(w.said()[0].body).toMatch(/확인하지 못/);
});

describe('10분에 한 번, 60분에 한 번 더, 그 뒤에는 없다', () => {
  const waiting: [string, () => void, string][] = [
    ['견적', () => w.quote('q1', NOON), '견적 문의가'],
    ['메일', () => w.mail('m1', NOON), '메일 문의가'],
    ['왓츠앱', () => w.whatsapp('wamid1', NOON), '왓츠앱 문의가'],
    ['인스타그램', () => w.instagram('mid1', NOON), '인스타그램 문의가'],
    ['라인', () => w.line('5001', NOON), '라인 문의가'],
    ['사이트 채팅', () => w.chat('s1', [['customer', NOON - 1000], ['ai', NOON, true]]), '사이트 채팅 문의가'],
  ];
  it.each(waiting)('%s', async (_name, seed, title) => {
    seed();
    expect(await w.at(NOON + 9 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: true, code: 'REMINDED', reminded: 1, path: 'phone' });
    for (const minute of [15, 30, 55]) await w.at(NOON + minute * MIN);
    expect(w.send).toHaveBeenCalledTimes(1);
    await w.at(NOON + 60 * MIN);
    for (const minute of [65, 120, 500]) await w.at(NOON + minute * MIN);
    expect(w.said().map((text) => text.title)).toEqual([`${title} 10분 넘게 답을 기다려요`, `${title} 1시간 넘게 답을 기다려요`]);
    expect(w.said()[0].body).toMatch(/1건\. 기다린 시간은 10분이에요\. AI 운영센터를 열어 답해 주세요\.$/);
    expect(w.notify).not.toHaveBeenCalled();
    expect(JSON.stringify([w.send.mock.calls.map(([, payload]) => payload), [...w.records].filter(([path]) => path.startsWith(WAIT_COLLECTION))])).not.toMatch(new RegExp(`${PRIVATE}|guest@|${GUEST_NUMBER}`));
  });
  it('늦게 처음 본 문의(이미 60분 넘음)는 한 번만', async () => {
    w.quote('q1', NOON - 90 * MIN);
    await w.at(NOON); await w.at(NOON + 5 * MIN); await w.at(NOON + 70 * MIN);
    expect(w.said()).toEqual([expect.objectContaining({ title: '견적 문의가 1시간 넘게 답을 기다려요' })]);
  });
  it('하루가 지난 문의는 아침 요약 몫이다', async () => {
    w.quote('old', NOON - 25 * HOUR); w.mail('old', NOON - 25 * HOUR); w.chat('old', [['ai', NOON - 25 * HOUR, true]]);
    expect(await w.run()).toMatchObject({ code: 'NOTHING_DUE' });
  });
  it('여러 건이면 한 통에 건수와 가장 오래 기다린 시간', async () => {
    w.quote('q1', NOON); w.whatsapp('w1', NOON - 5 * MIN); w.mail('m1', NOON - 40 * MIN);
    await w.at(NOON + 12 * MIN);
    expect(w.said()).toEqual([expect.objectContaining({ title: '답을 기다리는 문의 3건', body: '왓츠앱 1건, 메일 1건, 견적 1건. 가장 오래 기다린 시간은 52분이에요. AI 운영센터를 열어 답해 주세요.' })]);
  });
  it('같은 손님의 여러 글은 한 건이고, 뒤에 온 글이 따로 울리지 않는다', async () => {
    w.whatsapp('w1', NOON); w.whatsapp('w2', NOON + 5 * MIN); await w.at(NOON + 10 * MIN);
    w.whatsapp('w3', NOON + 12 * MIN); await w.at(NOON + 25 * MIN); await w.at(NOON + 60 * MIN);
    expect(w.said()).toHaveLength(2);
    expect(w.said()[0].body).toContain('왓츠앱 1건.');
  });
  it('60분 알림 뒤에 손님이 또 쓰면 그 글은 새로 센다', async () => {
    w.mail('m1', NOON); await w.at(NOON + 10 * MIN); await w.at(NOON + 60 * MIN);
    w.mail('m2', NOON + 3 * HOUR);
    await w.at(NOON + 3 * HOUR + 5 * MIN); expect(w.send).toHaveBeenCalledTimes(2);
    await w.at(NOON + 3 * HOUR + 10 * MIN); expect(w.send).toHaveBeenCalledTimes(3);
  });
});

describe('답한 문의는 알리지 않는다', () => {
  it.each(['responded', 'rejected', 'closed', 'converted'])('견적 상태 %s', async (status) => {
    w.quote('q1', NOON, { status }); expect(await w.at(NOON + 20 * MIN)).toMatchObject({ code: 'NOTHING_DUE' });
  });
  it.each([['sent', 0], ['sending', 0], ['retryable', 1], ['outcome_unknown', 1], ['manual_required', 1], ['not_sent', 1]])('견적 답장 상태 %s → %i통', async (deliveryStatus, count) => {
    w.quote('q1', NOON, { responseWorkflow: { deliveryStatus, draftBody: PRIVATE } }); await w.at(NOON + 20 * MIN); expect(w.send).toHaveBeenCalledTimes(count);
  });
  it('저절로 다시 보내기로 한 견적 답장은 그때까지 기다리고, 때가 지나도 못 보냈으면 알린다', async () => {
    w.quote('q1', NOON, { responseWorkflow: { deliveryStatus: 'retryable', nextDeliveryAttemptAtMs: NOON + 15 * MIN } });
    await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled();
    await w.at(NOON + 25 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('답장이 갔는지 모르면 알리되 확인하지 못했다고 적는다', async () => {
    w.quote('q1', NOON, { responseWorkflow: { deliveryStatus: 'outcome_unknown' } });
    const { id } = w.whatsapp('w1', NOON); w.reply('whatsapp', id, 'outcome_unknown', NOON + 3 * MIN);
    await w.at(NOON + 10 * MIN);
    expect(w.said()[0]).toMatchObject({ title: '답을 기다리는 문의 2건', body: expect.stringContaining('답이 이미 갔는지 확인하지 못한 문의가 있어요.') });
  });
  it('답장이 갔는지 몰라도 Gmail 대화에 보낸 글이 있으면 답한 것이다', async () => {
    const { id } = w.mail('m1', NOON); w.reply('email', id, 'outcome_unknown', NOON + 3 * MIN);
    w.threads.get('thread1')!.push({ id: 'ours', at: NOON + 3 * MIN, labelIds: ['SENT'] });
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
  });
  it.each(['whatsapp', 'email'] as const)('%s: 나가는 중이던 답장이 실패하면 다시 기다리는 문의다', async (channel) => {
    const { id } = channel === 'email' ? w.mail('m1', NOON) : w.whatsapp('w1', NOON);
    w.reply(channel, id, 'sending', NOON + 10 * MIN);
    await w.at(NOON + 10 * MIN); expect(w.send).not.toHaveBeenCalled();
    w.reply(channel, id, 'failed_pre_send', NOON + 11 * MIN);
    await w.at(NOON + 15 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('보내는 중에서 멈춘 답장은 답한 것이 아니다', async () => {
    const { id } = w.whatsapp('w1', NOON); w.reply('whatsapp', id, 'sending', NOON + 2 * MIN);
    await w.at(NOON + 10 * MIN); expect(w.send).not.toHaveBeenCalled();
    await w.at(NOON + 15 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it.each(['whatsapp', 'email'] as const)('%s: 답장을 보내는 사이 들어온 새 질문은 답한 것이 아니다', async (channel) => {
    const add = (name: string, atMs: number) => (channel === 'email' ? w.mail(name, atMs) : w.whatsapp(name, atMs));
    const { id } = add('one', NOON);
    w.reply(channel, id, 'provider_accepted', NOON + 5 * MIN + 8000, NOON + 5 * MIN);
    if (channel === 'email') w.threads.get('thread1')!.push({ id: 'ours', at: NOON + 5 * MIN + 6000, labelIds: ['SENT'] });
    add('two', NOON + 5 * MIN + 3000);
    await w.at(NOON + 11 * MIN); expect(w.send).not.toHaveBeenCalled();
    await w.at(NOON + 16 * MIN); expect(w.said()).toEqual([expect.objectContaining({ body: expect.stringContaining('기다린 시간은 10분') })]);
  });
  it('채팅: 담당자 답장을 번역해 저장하는 사이 넘어온 새 질문은 답한 것이 아니다', async () => {
    w.chat('s1', [['ai', NOON, true], ['ai', NOON + 5 * MIN + 2000, true], ['admin', NOON + 5 * MIN + 4000]]);
    w.records.get('chat_sessions/s1/messages/m2')!.replyStartedAtMs = NOON + 5 * MIN;
    await w.at(NOON + 11 * MIN); expect(w.send).not.toHaveBeenCalled();
    await w.at(NOON + 16 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('자동 접수 확인 메일은 사람의 답이 아니다', async () => {
    w.quote('q1', NOON, { ackWorkflow: { deliveryStatus: 'sent' } }); await w.at(NOON + 10 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it.each([['provider_accepted', 0], ['sending', 0], ['outcome_unknown', 1], ['draft', 1], ['approved', 1], ['failed_pre_send', 1]])('관리 화면 답장 %s → %i통 (왓츠앱·메일)', async (status, count) => {
    const { id } = w.whatsapp('w1', NOON); w.reply('whatsapp', id, status, NOON + 3 * MIN);
    const mail = w.mail('m1', NOON); w.reply('email', mail.id, status, NOON + 3 * MIN);
    await w.at(NOON + 10 * MIN);
    expect(w.send).toHaveBeenCalledTimes(count);
    if (count) expect(w.said()[0].title).toContain('2건');
  });
  it('Gmail 에서 바로 답했으면 끝, 그 뒤에 온 글은 새로 센다', async () => {
    w.mail('m1', NOON);
    w.threads.get('thread1')!.push({ id: 'ours', at: NOON + 4 * MIN, labelIds: ['SENT'] });
    await w.at(NOON + 10 * MIN); expect(w.send).not.toHaveBeenCalled();
    w.mail('m2', NOON + 30 * MIN);
    await w.at(NOON + 35 * MIN); expect(w.send).not.toHaveBeenCalled();
    await w.at(NOON + 40 * MIN); expect(w.said()).toEqual([expect.objectContaining({ body: expect.stringContaining('기다린 시간은 10분') })]);
  });
  it('10분 알림을 보고 답하면 60분 알림은 없고, 그 뒤의 새 글은 제때 센다', async () => {
    w.chat('s1', [['ai', NOON, true]]); await w.at(NOON + 10 * MIN);
    w.chat('s1', [['ai', NOON, true], ['admin', NOON + 15 * MIN], ['ai', NOON + 20 * MIN, true]]);
    await w.at(NOON + 25 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
    await w.at(NOON + 30 * MIN); expect(w.send).toHaveBeenCalledTimes(2);
    expect(w.said()[1].title).toContain('10분');
  });
  it('운영자가 닫은 상담, 손님이 STOP 으로 끝낸 상담', async () => {
    const mail = w.mail('m1', NOON); w.close(mail.casePath, NOON + 2 * MIN);
    w.whatsapp('w1', NOON); w.session(NOON - MIN, { status: 'closed', updatedAtMs: NOON + MIN, closedAtMs: NOON + MIN });
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
  });
  it('채팅: 담당자 답장이 있으면 끝, 챗봇이 스스로 답한 채팅은 처음부터 아니다', async () => {
    w.chat('done', [['ai', NOON, true], ['admin', NOON + 5 * MIN]]); w.chat('bot', [['customer', NOON], ['ai', NOON + 1000]]);
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ code: 'NOTHING_DUE' });
  });
  it('채팅: 손님이 계속 물어도 처음 넘긴 때부터 센다', async () => {
    w.chat('s1', [['ai', NOON, true], ['ai', NOON + 9 * MIN, true]]); await w.at(NOON + 10 * MIN);
    expect(w.said()[0].body).toContain('기다린 시간은 10분');
  });
});

describe('늦게 보이는 글도 빠지지 않고, 같은 알림은 한 번뿐이다', () => {
  it('확인을 시작한 뒤 들어온 메일은 다음 실행이 본다', async () => {
    w.mail('m1', NOON); w.threads.get('thread1')!.push({ id: 'ours', at: NOON + 2 * MIN, labelIds: ['SENT'] });
    // 12:03 에 온 메일이 12:10 확인이 시작된 바로 뒤에 장부에 들어왔다
    w.mail('m2', NOON + 3 * MIN, { receivedAtMs: NOON + 10 * MIN + 500 });
    w.ticking(1000);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
    w.ticking(0);
    await w.at(NOON + 15 * MIN);
    expect(w.said()).toEqual([expect.objectContaining({ body: expect.stringContaining('기다린 시간은 12분') })]);
  });
  it('답한 뒤에야 늦게 들어온 글은 더 먼저 쓴 글이라도 건너뛰지 않는다', async () => {
    w.session(NOON - MIN);
    w.whatsapp('w2', NOON + 2 * MIN); const { id } = w.whatsapp('w3', NOON + 3 * MIN);
    w.reply('whatsapp', id, 'provider_accepted', NOON + 5 * MIN);
    await w.at(NOON + 15 * MIN); expect(w.send).not.toHaveBeenCalled();
    w.whatsapp('w1', NOON + MIN, { receivedAtMs: NOON + 16 * MIN });
    await w.at(NOON + 20 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('이미 알린 앞 글에 단 답장은 그 뒤에 온 글에도 답한 것이다', async () => {
    const { id } = w.whatsapp('w1', NOON); await w.at(NOON + 10 * MIN); await w.at(NOON + 60 * MIN);
    w.whatsapp('w2', NOON + 70 * MIN); w.reply('whatsapp', id, 'provider_accepted', NOON + 72 * MIN);
    await w.at(NOON + 85 * MIN); expect(w.send).toHaveBeenCalledTimes(2);
  });
  it('10분 알림 뒤에 더 오래된 글이 늦게 들어와도 10분 알림을 또 보내지 않는다', async () => {
    w.whatsapp('w1', NOON); await w.at(NOON + 10 * MIN);
    w.whatsapp('w0', NOON - 30_000, { receivedAtMs: NOON + 12 * MIN });
    for (const minute of [15, 20, 30, 60, 65, 100]) await w.at(NOON + minute * MIN);
    expect(w.said().map((text) => text.title)).toEqual(['왓츠앱 문의가 10분 넘게 답을 기다려요', '왓츠앱 문의가 1시간 넘게 답을 기다려요']);
  });
  it('60분 알림까지 간 뒤 늦게 들어온 글은 새로 센다', async () => {
    w.whatsapp('w1', NOON); await w.at(NOON + 10 * MIN); await w.at(NOON + 60 * MIN);
    w.whatsapp('w0', NOON - 30_000, { receivedAtMs: NOON + 65 * MIN });
    await w.at(NOON + 70 * MIN); await w.at(NOON + 75 * MIN); await w.at(NOON + 140 * MIN);
    expect(w.send).toHaveBeenCalledTimes(3);
  });
  it.each([['표식이 먼저', 'messages'], ['글이 먼저', 'mark']])('채팅: %s 저장돼도 10분에 알리고, 두 번 알리지 않는다', async (_name, late) => {
    w.chat('s1', [['ai', NOON + 40, true]]); // 표식은 글보다 조금 이르다
    w.records.get('chat_sessions/s1')!.staffNeededAtMs = NOON;
    const path = late === 'mark' ? 'chat_sessions/s1' : 'chat_sessions/s1/messages/m0';
    const kept = w.records.get(path)!;
    w.records.delete(path);
    await w.at(NOON + 100); expect(w.send).not.toHaveBeenCalled();
    w.records.set(path, kept);
    for (const minute of [5, 10, 15, 30]) await w.at(NOON + minute * MIN);
    expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('채팅: 글이 끝내 저장되지 않아도 표식만으로 알리고, 뒤늦게 글이 보여도 또 알리지 않는다', async () => {
    w.records.set('chat_sessions/s1', { staffNeededAtMs: NOON });
    await w.at(NOON + 10 * MIN);
    w.records.set('chat_sessions/s1/messages/m0', { from: 'ai', ts: ts(NOON + 40), staffNeeded: true });
    await w.at(NOON + 15 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('뒤에 온 문의가 많아도 가장 오래 기다린 손님이 빠지지 않는다', async () => {
    w.quote('oldest', NOON - 40 * MIN); w.chat('oldest', [['ai', NOON - 35 * MIN, true]]);
    for (let index = 0; index < 130; index++) { w.quote(`q${index}`, NOON - 20 * MIN + index, { status: 'responded' }); w.chat(`s${index}`, [['ai', NOON - 20 * MIN + index, true], ['admin', NOON - 10 * MIN]]); }
    await w.run();
    expect(w.said()).toEqual([expect.objectContaining({ title: '답을 기다리는 문의 2건', body: expect.stringContaining('가장 오래 기다린 시간은 40분') })]);
  });
});

describe('손님 문의가 아닌 것', () => {
  it.each([{ isTest: true }, { testMode: true }])('시험 견적 %j', async (data) => { w.quote('t', NOON, data); await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled(); });
  it.each([{ autoSubmitted: true }, { listHeader: true }, { noReply: true }, { recipient: 'cocotripkr@gmail.com' }, { recipient: 'help@cocotripkr.com' }])('자동·뉴스레터·우리 메일 %j', async (gmailReply) => {
    w.mail('m1', NOON, { gmailReply }); await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled(); expect(w.gmail).not.toHaveBeenCalled();
  });
  it('나눌 때 손님 메일이 아니라고 한 메일은 기다리는 문의로 세지 않고, 손님 메일이나 나눈 기록이 없는 메일은 센다', async () => {
    w.mail('m1', NOON, { mailSort: { version: 1, ring: 'now', group: 'service', line: '가짜 서비스' } }); await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled();
    w.mail('m2', NOON, { mailSort: { version: 1, ring: 'now', group: 'guest' } }, 'thread2'); await w.at(NOON + 21 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it.each(['SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'SENT'])('Gmail 이 %s 로 나눈 메일', async (label) => {
    w.mail('m1', NOON); w.threads.get('thread1')![0].labelIds.push(label); await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled();
  });
  it('봇이 보낸 답은 사람의 답이 아니다: 봇이 답하는 사이 온 추가 글은 그대로 알린다', async () => {
    for (const mark of [{ status: 'sent', sentMessageId: 'bot1', sendingAtMs: NOON + 2 * MIN }, { status: 'unknown', sentMessageId: '', sendingAtMs: NOON + 2 * MIN }]) {
      const w = world();
      w.mail('m1', NOON); w.mail('m2', NOON + MIN);
      const [first] = [...w.records].filter(([path]) => path.startsWith('external_inbox_messages/')).map(([path]) => path.split('/')[1]);
      w.records.set(`whatsapp_auto_replies/${first}`, { ...mark, needsStaff: mark.status !== 'sent' });
      w.threads.get('thread1')!.push({ id: 'bot1', labelIds: ['SENT'], at: NOON + 2 * MIN + 3000 });
      expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'REMINDED' });
    }
    // 번호를 받지 못했고 Gmail 이 한참 뒤의 시각으로 적은 봇의 답. 그 뒤에 사람이 답하면 끝난 문의다.
    for (const [people, code] of [[[], 'REMINDED'], [[{ id: 'person', labelIds: ['SENT'], at: NOON + 9 * MIN }], 'NOTHING_DUE']] as const) {
      const w = world();
      const { id } = w.mail('m1', NOON);
      w.mail('m2', NOON + 2 * MIN + 2000);
      w.records.set(`whatsapp_auto_replies/${id}`, { status: 'unknown', sentMessageId: '', sendingAtMs: NOON + 2 * MIN, needsStaff: true });
      w.threads.get('thread1')!.push({ id: 'bot1', labelIds: ['SENT'], at: NOON + 2 * MIN + 10_000 }, ...people);
      expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code });
      if (code === 'REMINDED') expect(w.said()[0].body).toMatch(/확인하지 못/);
    }
    const w = world();
    w.mail('m1', NOON);
    w.threads.get('thread1')!.push({ id: 'person', labelIds: ['SENT'], at: NOON + 2 * MIN });
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
  });
  it.each([['표시가 보인다', [{ name: 'Auto-Submitted', value: 'auto-replied' }], false], ['표시가 보이지 않는다', undefined, true]])('사람이 먼저 답한 뒤에 봇의 답이 늦게 적혀도, 그 사이 온 손님 글을 알린다(%s)', async (_name, headers, unsure) => {
    const { id } = w.mail('m1', NOON);
    w.mail('m2', NOON + 5 * MIN);
    w.records.set(`whatsapp_auto_replies/${id}`, { status: 'unknown', sentMessageId: '', sendingAtMs: NOON + 2 * MIN, needsStaff: true });
    w.threads.get('thread1')!.push({ id: 'person', labelIds: ['SENT'], at: NOON + 3 * MIN }, { id: 'bot1', labelIds: ['SENT'], at: NOON + 6 * MIN, ...(headers ? { payload: { headers } } : {}) });
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'REMINDED' });
    expect(/확인하지 못/.test(w.said()[0].body)).toBe(unsure);
  });
  it('관리 화면에서 보낸 답을 봇의 답으로 잘못 고르지 않는다: 늦게 들어온 추가 글도 알린다', async () => {
    const { id } = w.mail('m1', NOON);
    w.mail('m2', NOON + 2 * MIN + 2000, { receivedAtMs: NOON + 5 * MIN });
    w.records.set(`whatsapp_auto_replies/${id}`, { status: 'unknown', sentMessageId: '', sendingAtMs: NOON + 2 * MIN, needsStaff: true });
    w.reply('email', id, 'provider_accepted', NOON + 3 * MIN);
    w.threads.get('thread1')!.push({ id: 'bot1', labelIds: ['SENT'], at: NOON + 2 * MIN + 10_000 }, { id: 'console', labelIds: ['SENT'], at: NOON + 3 * MIN });
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'REMINDED' });
  });
  it('표시로 봇의 답을 알아보면 사람의 답은 그대로 센다. "Auto-Submitted: no" 는 사람의 글이다', async () => {
    const { id } = w.mail('m1', NOON);
    w.mail('m2', NOON + 5 * MIN);
    w.records.set(`whatsapp_auto_replies/${id}`, { status: 'unknown', sentMessageId: '', sendingAtMs: NOON + 2 * MIN, needsStaff: true });
    w.threads.get('thread1')!.push({ id: 'bot1', labelIds: ['SENT'], at: NOON + 6 * MIN, payload: { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] } },
      { id: 'person', labelIds: ['SENT'], at: NOON + 7 * MIN, payload: { headers: [{ name: 'Auto-Submitted', value: 'no' }] } });
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
  });
  it('보관함으로 치운 메일, 지운 대화', async () => {
    w.mail('m1', NOON); w.threads.get('thread1')![0].labelIds = ['CATEGORY_PERSONAL'];
    w.mail('m2', NOON, {}, 'thread2'); w.threads.set('thread2', null);
    expect(await w.at(NOON + 20 * MIN)).toMatchObject({ ok: true, code: 'NOTHING_DUE' });
  });
  it('운영자가 직접 표식을 붙인 두 번째 메일함은 Gmail 분류를 보지 않는다', async () => {
    w.mail('m1', NOON, { accountId: '2001leety@gmail.com' }); w.threads.get('thread1')![0].labelIds = ['Label_9', 'CATEGORY_UPDATES'];
    await w.at(NOON + 10 * MIN); expect(w.send).toHaveBeenCalledTimes(1);
  });
  it('왓츠앱 이모지 반응', async () => { w.whatsapp('w1', NOON, { kind: 'reaction' }); await w.at(NOON + 20 * MIN); expect(w.send).not.toHaveBeenCalled(); });
  it('손님 이름·주소·글이 든 칸은 묻지 않는다', async () => {
    w.quote('q1', NOON); w.mail('m1', NOON); w.chat('s1', [['ai', NOON, true]]); await w.at(NOON + 10 * MIN);
    const fields = w.queries.flatMap((query) => query.fields);
    for (const field of ['name', 'email', 'phone', 'sender', 'subject', 'text', 'details', 'gmailReply']) expect(fields).not.toContain(field);
    const thread = w.gmail.mock.calls.map(([url]) => String(url)).find((url) => url.includes('/threads/'))!;
    expect(new URL(thread).searchParams.get('fields')).toBe('messages(id,labelIds,internalDate,payload/headers)');
    expect(new URL(thread).searchParams.getAll('metadataHeaders')).toEqual(['Auto-Submitted']);
  });
});

describe('밤 10시부터 아침 8시', () => {
  it('경계', () => {
    expect(['28T21:59', '28T22:00', '29T00:00', '29T07:59', '29T08:00'].map((text) => isQuietTime(kst(text)))).toEqual([false, true, true, true, false]);
  });
  it('밤에는 급하지 않은 문의에 울리지도 적지도 않고, 8시에 한 통', async () => {
    w.quote('q1', kst('28T21:55')); w.whatsapp('w1', kst('29T02:00')); w.mail('m1', kst('29T07:40'));
    expect(await w.at(kst('29T03:00'))).toMatchObject({ ok: true, code: 'NOTHING_DUE', due: 0 });
    expect(w.send).not.toHaveBeenCalled(); expect(w.writes).toEqual([]);
    await w.at(kst('29T08:00'));
    expect(w.said()).toEqual([expect.objectContaining({ title: '밤사이 답을 기다리는 문의 3건', body: expect.stringContaining('가장 오래 기다린 시간은 10시간 5분') })]);
    await w.at(kst('29T08:05')); await w.at(kst('29T08:35')); expect(w.send).toHaveBeenCalledTimes(1);
    await w.at(kst('29T08:40')); expect(w.said()[1].title).toBe('메일 문의가 1시간 넘게 답을 기다려요'); // 60분째이자 앞 알림 30분 뒤
  });
  // 운영자 2026-12-29: 사고와 기사 문제만 밤에도 10분 안에 받는다.
  const urgentMark = (id: string, reason = 'now') => w.records.set(`whatsapp_auto_replies/${id}`, { status: 'handed', reason });
  it.each(['danger', 'now'])('급한 왓츠앱(%s)은 밤에도 10분과 60분에 울리고, 그래도 답이 없으면 아침 한 통에 들어간다', async (reason) => {
    urgentMark(w.whatsapp('w1', kst('29T02:00')).id, reason);
    await w.at(kst('29T02:05')); expect(w.send).not.toHaveBeenCalled();
    for (const time of ['29T02:10', '29T02:15', '29T03:00', '29T03:05', '29T07:55']) await w.at(kst(time));
    expect(w.said().map((text) => text.title)).toEqual(['급한 문의 1건이 10분 넘게 답을 기다려요', '급한 문의 1건이 1시간 넘게 답을 기다려요']);
    await w.at(kst('29T08:00')); expect(w.said()[2].title).toBe('밤사이 답을 기다리는 문의 1건'); // 밤새 답이 없었으면 아침에 한 번 더
    expect(w.send.mock.calls[0][3]).toMatchObject({ ttlSeconds: 1800 });
  });
  it('급한 사이트 채팅도 밤에 울리고, 담당자가 답했으면 울리지 않는다', async () => {
    const urgentChat = (id: string, rows: [string, number, boolean?][]) => {
      w.chat(id, rows);
      w.records.set(`chat_sessions/${id}`, { ...w.records.get(`chat_sessions/${id}`), staffUrgentAtMs: rows.find(([, , staff]) => staff)![1] });
      const row = `chat_sessions/${id}/messages/m0`; w.records.set(row, { ...w.records.get(row), urgent: true });
    };
    urgentChat('open', [['ai', kst('28T23:00'), true]]);
    urgentChat('answered', [['ai', kst('28T23:00'), true], ['admin', kst('28T23:04')]]);
    await w.at(kst('28T23:10'));
    expect(w.said()).toEqual([expect.objectContaining({ title: '급한 문의 1건이 10분 넘게 답을 기다려요', body: expect.stringMatching(/^사이트 채팅 1건/) })]);
  });
  it('급하지 않은 것은 밤에 울리지도 적지도 않고, 급한 글과 함께 있어도 아침에 남는다', async () => {
    w.quote('q1', kst('29T01:00')); w.chat('s1', [['ai', kst('29T01:00'), true]]);
    urgentMark(w.whatsapp('w1', kst('29T01:00')).id, 'change');
    await w.at(kst('29T01:10')); await w.at(kst('29T02:00'));
    expect(w.send).not.toHaveBeenCalled(); expect(w.writes).toEqual([]);
    urgentMark(w.whatsapp('w2', kst('29T02:30')).id); w.whatsapp('w3', kst('29T02:31'));
    await w.at(kst('29T02:40')); await w.at(kst('29T03:30')); expect(w.send).toHaveBeenCalledTimes(2);
    await w.at(kst('29T08:00')); expect(w.said()[2].title).toBe('밤사이 답을 기다리는 문의 3건');
  });
  it('밤에 기록을 못 읽으면 울리지 않고 못 읽었다고 남기고, 아침에 다시 본다', async () => {
    w.whatsapp('w1', kst('29T02:00')); w.broken.add('whatsapp_auto_replies');
    expect(await w.at(kst('29T02:10'))).toMatchObject({ ok: false, code: 'PARTIAL_SOURCE_FAILURE', failedSources: ['whatsapp'] });
    w.broken.clear(); await w.at(kst('29T08:00')); expect(w.said()).toHaveLength(1);
  });
  it('8시 알림 바로 뒤에 60분이 되어도 30분은 띄운다', async () => {
    w.quote('q1', kst('29T07:02'));
    await w.at(kst('29T08:00')); await w.at(kst('29T08:05')); expect(w.send).toHaveBeenCalledTimes(1);
    await w.at(kst('29T08:30')); expect(w.send).toHaveBeenCalledTimes(2);
  });
  it('밤 9시대에 10분 알림을 받은 문의는 60분 알림을 아침으로 미룬다', async () => {
    w.quote('q1', kst('28T21:20')); await w.at(kst('28T21:30')); await w.at(kst('28T22:20')); await w.at(kst('29T08:00'));
    expect(w.said().map((text) => text.title)).toEqual(['견적 문의가 10분 넘게 답을 기다려요', '밤사이 답을 기다리는 문의 1건']);
  });
  it('폰이 꺼져 있어도 밤 10시를 넘겨 울리지 않는다', async () => {
    w.quote('q1', kst('28T21:20')); await w.at(kst('28T21:40')); expect(w.send.mock.calls[0][3]).toMatchObject({ ttlSeconds: 1200 });
  });
  it('낮에 온 새 문의는 밤 글이 아니다', () => { expect(dueReminder({ at: kst('29T07:50'), seenAt: kst('29T07:50') }, null, kst('29T08:00'))).toEqual({ stage: 1, night: false }); });
});

describe('한 통만 간다', () => {
  it('두 실행이 겹쳐도 한 통', async () => {
    w.quote('q1', NOON - 11 * MIN); w.mail('m1', NOON - 11 * MIN);
    await Promise.all([w.run(), w.run(), w.run()]);
    expect(w.send.mock.calls.length + w.notify.mock.calls.length).toBe(1);
  });
  it.each([['모름', async () => ({ outcome: 'unknown' })], ['발송 중 오류', async () => { throw new Error(PRIVATE); }]])('갔는지 모르면(%s) 다시 보내지 않고 다른 길로도 보내지 않는다', async (_name, answer) => {
    w.send.mockImplementationOnce(answer as any); w.quote('q1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: false, code: 'OUTCOME_UNKNOWN' });
    await w.at(NOON + 15 * MIN); expect(w.send).toHaveBeenCalledTimes(1); expect(w.notify).not.toHaveBeenCalled();
  });
  it.each(['rejected', 'retryable'])('폰에 확실히 안 갔으면(%s) 같은 실행에서 운영자 길로', async (outcome) => {
    w.send.mockResolvedValueOnce({ outcome }); w.quote('q1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: true, code: 'REMINDED', path: 'operator' });
    await w.at(NOON + 15 * MIN); expect(w.send).toHaveBeenCalledTimes(1); expect(w.notify).toHaveBeenCalledTimes(1);
  });
  it('두 길 모두 확실히 안 갔으면 되돌리고 다음 실행이 다시 낸다', async () => {
    w.send.mockResolvedValueOnce({ outcome: 'rejected' }); w.notify.mockResolvedValueOnce({ ok: false, delivery: 'rejected' }); w.quote('q1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: false, code: 'NOT_SENT', reminded: 0 });
    expect(await w.at(NOON + 15 * MIN)).toMatchObject({ code: 'REMINDED' });
    await w.at(NOON + 60 * MIN); expect(w.send).toHaveBeenCalledTimes(3);
  });
  it('되돌리기는 60분 알림에서도 10분 알림 기록을 지킨다', async () => {
    w.quote('q1', NOON); await w.at(NOON + 10 * MIN);
    w.send.mockResolvedValueOnce({ outcome: 'rejected' }); w.notify.mockResolvedValueOnce({ ok: false, error: 'no_token_or_chat' });
    await w.at(NOON + 60 * MIN); await w.at(NOON + 65 * MIN); await w.at(NOON + 70 * MIN);
    expect(w.said()).toHaveLength(3); expect(w.said()[2].title).toContain('1시간');
  });
  it.each([{ ok: false, delivery: 'unknown' }, { ok: false, error: 'timeout' }])('운영자 길의 결과를 모르면 다시 보내지 않는다 %j', async (answer) => {
    w.env.OWNER_EVENT_PUSH_ENABLED = 'false'; w.notify.mockResolvedValueOnce(answer); w.quote('q1', NOON);
    await w.at(NOON + 10 * MIN); await w.at(NOON + 15 * MIN); expect(w.notify).toHaveBeenCalledTimes(1);
  });
  it('기록을 못 남기면 보내지 않는다', async () => {
    w.quote('q1', NOON); w.broken.add(WAIT_COLLECTION);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: false, failedSources: ['quote'] });
    expect(w.send).not.toHaveBeenCalled(); expect(w.notify).not.toHaveBeenCalled();
  });
});

describe('폰 알림을 받을 곳이 없으면', () => {
  it.each<[string, () => void]>([
    ['설정이 꺼짐', () => { w.env.OWNER_EVENT_PUSH_ENABLED = 'false'; }],
    ['설정이 모자람', () => { w.env.VAPID_PUBLIC_KEY = ''; }],
    ['등록된 폰이 없음', () => { w.records.delete(`push_subscriptions/${SUB_ID}`); }],
    ['폰 등록을 못 읽음', () => { w.broken.add('push_subscriptions'); }],
  ])('%s → 다른 운영자 알림과 같은 길로 한 통', async (_name, change) => {
    change(); w.quote('q1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ code: 'REMINDED', path: 'operator' });
    expect(w.send).not.toHaveBeenCalled();
    expect(w.notify).toHaveBeenCalledExactlyOnceWith('cs-overdue', '견적 문의가 10분 넘게 답을 기다려요. 견적 1건. 기다린 시간은 10분이에요. AI 운영센터를 열어 답해 주세요.', { skipPrefix: true });
    expect(discordSafeText(w.notify.mock.calls[0][1])).toContain('견적 문의가 10분 넘게 답을 기다려요. 견적 1건. 기다린 시간은 10분이에요.');
  });
  it('운영 배포가 아니면 아무것도 하지 않는다', async () => {
    w.env.VERCEL_ENV = 'preview'; w.quote('q1', NOON - HOUR);
    expect(await w.run()).toEqual({ ok: true, code: 'PRODUCTION_ONLY' }); expect(w.loadServices).not.toHaveBeenCalled();
  });
  it('DB 를 못 열면 0건이라고 하지 않는다', async () => { w.loadServices.mockResolvedValueOnce(null as any); expect(await w.run()).toEqual({ ok: false, code: 'SERVICES_UNAVAILABLE' }); });
});

describe('한 곳을 못 읽어도', () => {
  it.each([['charter_inquiries', ['quote'], '견적'], ['external_inbox_messages', ['whatsapp', 'email'], '왓츠앱, 메일'], ['chat_sessions', ['chat'], '사이트 채팅']])('%s: 나머지는 알리고 못 본 곳을 적는다', async (name, failed, words) => {
    w.quote('q1', NOON); w.mail('m1', NOON); w.chat('s1', [['ai', NOON, true]]); w.broken.add(name);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: false, code: 'REMINDED', failedSources: failed });
    expect(w.said()[0].title).toBe('답을 기다리는 문의 2건');
    expect(w.said()[0].body).toContain(`확인하지 못한 곳이 있어요(${words}).`);
    expect(JSON.stringify(w.said())).not.toContain('0건');
  });
  it('알릴 것이 없고 못 읽은 곳만 있으면 보내지 않고 결과에 남긴다', async () => {
    w.broken.add('external_inbox_messages');
    expect(await w.run()).toMatchObject({ ok: false, code: 'PARTIAL_SOURCE_FAILURE', failedSources: ['whatsapp', 'email'] }); expect(w.send).not.toHaveBeenCalled();
  });
  it('상담 기록이 없는 메일 한 통이 다른 문의를 막지 않는다', async () => {
    const { casePath } = w.mail('m1', NOON); w.records.delete(casePath); w.whatsapp('w1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ reminded: 1, failedSources: ['email'] });
  });
  it.each<[string, () => void]>([
    ['답이 없음', () => w.gmail.mockRejectedValue(new Error(PRIVATE))],
    ['이상한 답', () => w.gmail.mockImplementation(async (url: string) => (url.includes('oauth2') ? Response.json({ access_token: 'fake', token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/gmail.readonly' }) : Response.json({ messages: [{ id: 'm1' }] })))],
  ])('Gmail 이 %s: 놓치지 않게 알리되 확인하지 못했다고 적는다', async (_name, fail) => {
    fail(); w.mail('m1', NOON); await w.at(NOON + 10 * MIN);
    expect(w.said()[0].body).toContain('답이 이미 갔는지 확인하지 못한 문의가 있어요.');
  });
  it('메일함과 왓츠앱이 꺼져 있으면 그곳은 읽지 않는다', async () => {
    w.env.COMPANY_GMAIL_INBOX_ENABLED = 'false'; w.env.SECONDARY_GMAIL_INBOX_ENABLED = 'false'; w.env.WA = 'off'; w.mail('m1', NOON); w.quote('q1', NOON);
    expect(await w.at(NOON + 10 * MIN)).toMatchObject({ ok: true, reminded: 1 });
    expect(w.queries.some((query) => query.name === 'external_inbox_messages')).toBe(false);
  });
});

describe('기록과 글', () => {
  it('해시 이름과 시각만 남기고, 원본은 쓰지 않고, 기한이 지난 기록은 지운다', async () => {
    w.quote('q-secret', NOON); await w.at(NOON + 10 * MIN);
    const [[path, row]] = [...w.records].filter(([name]) => name.startsWith(WAIT_COLLECTION));
    expect(path).toMatch(/^owner_inquiry_waits\/[a-f0-9]{64}$/);
    expect(Object.keys(row).sort()).toEqual(['doneThroughMs', 'expiresAtMs', 'sent', 'sentAtMs', 'sinceMs', 'updatedAtMs', 'version']);
    expect(w.writes.every((name) => name.startsWith(`${WAIT_COLLECTION}/`))).toBe(true);
    await w.at(NOON + 5 * 24 * HOUR);
    expect(w.records.has(path)).toBe(false);
  });
  it('너무 많아 다 못 세면 "이상"이라고 한다', async () => {
    for (let index = 0; index < 501; index++) w.quote(`q${index}`, NOON);
    await w.at(NOON + 10 * MIN); expect(w.said()[0].title).toBe('답을 기다리는 문의 500건 이상');
  });
  it('폰 글자 한도(300자) 안, 긴 줄표 없음', () => {
    const items = ['whatsapp', 'email', 'chat', 'quote'].map((channel) => ({ channel, sinceMs: NOON - 23 * HOUR - 59 * MIN, night: true, unverified: true }));
    const text = reminderText(items, NOON, { failed: ['quote', 'whatsapp', 'email', 'chat'], more: true });
    expect(text.body.length).toBeLessThan(300); expect(text.title.length).toBeLessThan(60); expect(text.title + text.body).not.toMatch(/[—–]/);
  });
  it('밤에도 5분마다 돈다: 밤에는 급한 문의만 본다', () => {
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(crons.filter((cron: Row) => cron.path.endsWith('job=inquiry-wait-reminder'))).toEqual([{ path: '/api/cron-runner?job=inquiry-wait-reminder', schedule: '*/5 * * * *' }]);
    expect(readFileSync('api/cron-runner.js', 'utf8')).toMatch(/'inquiry-wait-reminder':\s+inquiryWaitReminder,/);
  });
  it('예약 실행이나 관리자가 아니면 401, 운영 배포가 아니면 일하지 않는다', async () => {
    const res = { status: vi.fn(), json: vi.fn() }; res.status.mockReturnValue(res);
    authorize.mockResolvedValueOnce({ ok: false }); await handler({ headers: {} } as any, res as any);
    expect(res.status).toHaveBeenLastCalledWith(401);
    authorize.mockResolvedValueOnce({ ok: true }); await handler({ headers: {} } as any, res as any);
    expect(res.status).toHaveBeenLastCalledWith(200); expect(res.json).toHaveBeenLastCalledWith({ ok: true, code: 'PRODUCTION_ONLY' });
  });
});
