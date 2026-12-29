/* eslint-disable @typescript-eslint/no-explicit-any -- Firestore and handler doubles. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ALERT_TEXT_OPEN, alertKorean, guestName, ownerAlertDetail } from '../../api/_shared/owner-alert-detail.js';
import { chatView, inboxView, quoteView } from '../../api/_shared/owner-alert-view.js';
import { newOwnerEvent, ownerEventId } from '../../api/_shared/owner-notification-delivery.js';
import { ownerHash, ownerPayload, validateOwnerSubscription } from '../../api/_shared/owner-notification-policy.js';
import { sendNativeOwnerPush } from '../../api/_shared/owner-native-push.js';
import { sessionDocId } from '../../api/_shared/whatsapp-support-sessions.js';
import { createOwnerAppAlertHandler } from '../../api/owner-app-alert.js';
import { createAdminOwnerAlertsHandler } from '../../api/admin-owner-alerts.js';
import { PRIVACY_EFFECTIVE_DATE } from '../../src/pages/privacyVersions';

const NOW = Date.parse('2026-12-29T11:00:00.000Z');
const JAN5 = Date.parse('2027-01-05T03:00:00.000Z');
const UID = 'fake-owner';
const ID = 'dA1b2C3d4E5f6G7h8I9j0K';
const SECRET = 'test-only-secret-0123456789abcdef0123';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-controller-endpoint';
const SUB_ID = `${UID}_${Buffer.from(ENDPOINT).toString('base64').slice(-32)}`;
const bytes = (size: number) => Buffer.alloc(size, 4).toString('base64url');
const config: any = { enabled: true, uid: UID, subscriptionId: SUB_ID, adminEmail: 'fake-owner@example.invalid', language: 'ko', retentionDays: 7, cursorSecret: SECRET,
  scope: ownerHash('owner-notifications-v1', UID, SUB_ID, 'ko', 7) };
const device = validateOwnerSubscription(SUB_ID, { uid: UID, endpoint: ENDPOINT, keys: { p256dh: bytes(65), auth: bytes(16) } }, config) as any;
const SEND = '11111111-2222-4333-8444-555555555555';
const KEY = ownerHash('inquiry', 'x', 'y');
const TAG = `owner-${KEY}`;
const ACCOUNT = 'fake-company@example.invalid';
const configs: any = { email: { channel: 'email', ready: true, accountId: ACCOUNT, captureStartAtMs: 1, retentionDays: 30, replySupported: true },
  whatsapp: { channel: 'whatsapp', ready: true, accountId: '123456789012345', captureStartAtMs: 1, retentionDays: 30 } };

const WA = { accountId: '123456789012345', sender: '821000000000', whatsappPolicyVersion: 1, whatsappSessionId: sessionDocId('123456789012345', '821000000000') };
const message = (over: any = {}, at = NOW) => {
  const row = { channel: 'email', accountId: ACCOUNT, providerMessageId: 'm-1', providerThreadId: 't-1', kind: 'text', subject: 'Re: Van quote', sender: 'Bruno Fakeman <bruno@example.invalid>',
    text: 'One van is fine. Please send me the final price.', sourceAtMs: at - 60_000, receivedAtMs: at - 50_000, expiresAtMs: at - 60_000 + 30 * 86_400_000, mailSort: { version: 1, ring: 'now', group: 'guest', line: '' }, ...over };
  const id = createHash('sha256').update(JSON.stringify(['external-inbox.v1', row.channel, row.accountId, row.providerMessageId])).digest('hex');
  return { id, row };
};

function store(rows: Record<string, any>) {
  const records = new Map<string, any>(Object.entries(rows));
  const snap = (path: string) => ({ id: path.split('/').pop(), exists: records.has(path), data: () => structuredClone(records.get(path)) });
  const collection = (name: string): any => ({
    doc: (id: string) => ({ path: `${name}/${id}`, get: async () => snap(`${name}/${id}`), collection: (sub: string) => collection(`${name}/${id}/${sub}`) }),
    orderBy: () => ({ select: () => ({ limit: () => ({ get: async () => ({ docs: [...records].filter(([path]) => path.startsWith(`${name}/`)).map(([path]) => snap(path)) }) }) }) }),
  });
  return { records, db: { collection, runTransaction: async (work: any) => work({ get: (ref: any) => ref.get(), update: (ref: any, value: any) => records.set(ref.path, { ...records.get(ref.path), ...value }) }) } };
}
/** 폰이 방금 받은 알림 한 건과, 그 알림이 가리키는 글. */
function alertFor(view: any, extra: Record<string, any> = {}, { at = NOW, row = {}, native = {} }: any = {}) {
  const event = { ...newOwnerEvent({ kind: 'inquiry', eventKey: KEY, view } as any, config, device, at), status: 'accepted', attemptToken: SEND, ...row };
  return store({ 'owner_notification_control/native-v1': { version: 1, uid: UID, installationId: ID, status: 'on', updatedAtMs: 1, ...native },
    'owner_notification_control/v1': { version: 1, scope: config.scope, deviceHash: device.deviceHash },
    [`owner_notification_events/${ownerEventId({ eventKey: KEY } as any, config, device)}`]: event, ...extra });
}
const ask = (db: any, { at = NOW, flags = ['reply_korean_enabled', 'email_ai_draft_enabled'], translate = async (text: string) => `옮김: ${text}`, input = {} }: any = {}) =>
  ownerAlertDetail({ db } as any, config, { installationId: ID, tag: TAG, send: SEND, ...input }, at, { translate, configs, flag: async (key: string) => flags.includes(key) }) as Promise<any>;

describe('알림을 받은 폰에 누가 무슨 말을 썼는지 준다', () => {
  it('메일: 이름, 한국어 글, 답장하기와 AI 초안. 처리방침이 메일 번역을 말하는 날 전에는 원문 그대로', async () => {
    for (const [at, body] of [[JAN5, '옮김: One van is fine. Please send me the final price.'], [NOW, 'One van is fine. Please send me the final price.']] as const) {
      const { id, row } = message({}, at);
      const { db } = alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row }, { at });
      expect(await ask(db, { at })).toEqual({ open: `/admin/ai-center?inbox=${id}`, title: 'Bruno Fakeman 님 메일 답장', body, actions: [
        { kind: 'reply', label: '답장하기', path: `/admin/ai-center?inbox=${id}` }, { kind: 'open', label: 'AI 초안', path: `/admin/ai-center?inbox=${id}&draft=1` }] });
    }
    expect(ALERT_TEXT_OPEN.mailKorean).toBe(PRIVACY_EFFECTIVE_DATE);
    expect(readFileSync('src/pages/Privacy.tsx', 'utf8')).toContain('번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글)');
  });

  it('꺼진 기능의 단추는 만들지 않는다', async () => {
    const { id, row } = message();
    const { db } = alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row });
    expect((await ask(db, { flags: [] })).actions).toEqual([{ kind: 'open', label: '답장하기', path: `/admin/ai-center?inbox=${id}` }]);
  });

  it('손님 메일이 아니면 짧은 글 그대로 두고 여는 곳만 준다. 지운 글도 같다', async () => {
    const { id, row } = message({ mailSort: { version: 1, ring: 'now', group: 'service', line: '서비스', title: '도메인 만료', body: '연장해 주세요.' } });
    expect(await ask(alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row }).db)).toEqual({ open: `/admin/ai-center?inbox=${id}` });
    expect(await ask(alertFor(inboxView(id, row)).db)).toEqual({ open: `/admin/ai-center?inbox=${id}` });
  });

  it('왓츠앱은 처리방침의 약속이 있는 동안 글도 단추도 주지 않는다', async () => {
    const { id, row } = message({ channel: 'whatsapp', providerMessageId: 'wa-1', text: 'Can you pick us up?', mailSort: undefined, subject: '', ...WA });
    const { db } = alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row }, { at: JAN5 });
    expect(await ask(db, { at: JAN5 })).toEqual({ open: `/admin/ai-center?inbox=${id}` });
    // 이 문장을 고친 판이 시행되기 전에는 날짜를 적지 않는다.
    expect(readFileSync('src/pages/Privacy.tsx', 'utf8')).toContain('그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다');
    expect(ALERT_TEXT_OPEN.whatsapp).toBe('');
  });

  it('라인: 한국어 뜻을 보여 주고 답장하기만 준다. 스티커와 취소한 글은 여는 곳만', async () => {
    const LINE = { channel: 'line', accountId: '1650000001', providerMessageId: '5001', sender: `U${'a1'.repeat(16)}`, subject: '', mailSort: undefined };
    const lineConfigs = { ...configs, line: { channel: 'line', ready: true, accountId: LINE.accountId, captureStartAtMs: 1, retentionDays: 30 } };
    const run = async (over: any) => {
      const { id, row } = message({ ...LINE, ...over });
      const { db } = alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row, [`external_inbox_translations/${id}`]: { textKo: '내일 몇 시예요?' } });
      return { id, answer: await ownerAlertDetail({ db } as any, config, { installationId: ID, tag: TAG, send: SEND } as any, NOW, { translate: async () => '', configs: lineConfigs, flag: async () => true } as any) as any };
    };
    const text = await run({ text: '明日は何時ですか？' });
    expect(text.answer).toMatchObject({ title: '라인 손님', actions: [{ kind: 'reply', label: '답장하기', path: `/admin/ai-center?inbox=${text.id}` }] });
    expect(text.answer.body).toMatch(/몇 시|何時/);
    for (const over of [{ kind: 'sticker', text: '' }, { kind: 'unsent', text: '' }]) { const other = await run(over); expect(other.answer).toEqual({ open: `/admin/ai-center?inbox=${other.id}` }); }
  });

  it('사이트 채팅과 견적 문의', async () => {
    const chatId = `sess_${'a'.repeat(30)}`;
    const text = 'Can we stay one more hour?';
    const chat = alertFor(chatView(chatId, text), { [`chat_sessions/${chatId}/messages/1`]: { from: 'admin', text: 'Hi' }, [`chat_sessions/${chatId}/messages/2`]: { from: 'customer', text } });
    expect(await ask(chat.db)).toEqual({ open: `/admin/ai-center?chat=${chatId}`, title: '사이트 채팅 손님', body: `옮김: ${text}`, actions: [{ kind: 'reply', label: '답장하기', path: `/admin/ai-center?chat=${chatId}` }] });
    const q = { name: 'Emma Fakeson', vehicle: 'bus', eventDate: '2027-01-08', pax: 25, region: 'Gangneung', details: 'We have a lot of ski gear.' };
    const quote = alertFor(quoteView('INQ-1', q, NOW), { 'charter_inquiries/INQ-1': q });
    expect(await ask(quote.db)).toEqual({ open: '/admin/claims?focus=INQ-1', title: 'Emma Fakeson 님 견적 문의 · 대형버스', body: '2027년 1월 8일(금) · 강릉까지 · 25명\n옮김: We have a lot of ski gear.',
      actions: [{ kind: 'open', label: '문의 열기', path: '/admin/claims?focus=INQ-1' }] });
    expect((await ask(quote.db, { flags: ['deposit_quote_enabled'] })).actions[0].label).toBe('견적 만들기');
  });

  it('구글로 가는 알림에는 이름도 손님 글도 없다', async () => {
    const { id, row } = message();
    const { records } = alertFor(inboxView(id, row));
    const event = [...records].find(([path]) => path.startsWith('owner_notification_events/'))![1];
    let sent = '';
    await sendNativeOwnerPush(ID, ownerPayload('inquiry', KEY, 'ko', event.view) as any, { sendId: SEND }, { access: async () => ({ projectId: 'example-project', accessToken: 'x' }),
      fetchImpl: (async (_url: string, init: any) => { sent = init.body; return { ok: true, status: 200 }; }) as any });
    expect(sent).toContain('메일 답장');
    expect(sent).not.toMatch(/Bruno|Fakeman|van is fine/);
    expect(JSON.stringify(event)).not.toMatch(/Bruno|Fakeman|van is fine/);
  });
});

describe('다른 사람은 받아 가지 못한다', () => {
  const { id, row } = message();
  const rows = { [`external_inbox_messages/${id}`]: row };
  const view = inboxView(id, row);
  it.each([
    ['다른 폰', {}, { installationId: 'eZ9y8X7w6V5u4T3s2R1q0P' }],
    ['다른 배달 번호', {}, { send: '99999999-2222-4333-8444-555555555555' }],
    ['없는 알림', {}, { tag: `owner-${'b'.repeat(64)}` }],
    ['연결을 끊은 폰', { native: { status: 'gone' } }, {}],
    ['하루가 지난 알림', { row: { queuedAtMs: NOW - 86_400_001 } }, {}],
    ['되돌아간 알림', { row: { status: 'retryable' } }, {}],
  ])('%s', async (_name, state, input) => {
    expect(await ask(alertFor(view, rows, state).db, { input })).toBeNull();
  });
});

describe('한국어로 옮기기', () => {
  it('연락처는 가리고 보내고, 되돌려 놓는다. 표시가 하나라도 없어지면 원문을 보인다', async () => {
    const seen: string[] = [];
    const text = 'Please call me at +82 10-0000-0000 or write to bruno@example.invalid about the van.';
    const korean = await alertKorean(text, async (masked: string) => { seen.push(masked); return '밴 일로 ⟦1⟧ 로 전화하시거나 ⟦2⟧ 로 써 주세요.'; });
    expect(seen[0]).not.toMatch(/0000|example/);
    expect(korean).toBe('밴 일로 +82 10-0000-0000 로 전화하시거나 bruno@example.invalid 로 써 주세요.');
    expect(await alertKorean(text, async () => '밴 일로 전화 주세요.')).toBe(text);
  });
  it('건강·식사·종교 이야기는 AI 에 보내지 않고, 한국어 글은 옮기지 않는다. 옮기다 실패하면 원문', async () => {
    const translate = vi.fn(async () => { throw new Error('x'); });
    for (const text of ['My mother uses a wheelchair.', 'We need halal food.', '한 대로 할게요.']) expect(await alertKorean(text, translate)).toBe(text);
    expect(translate).not.toHaveBeenCalled();
    expect(await alertKorean('How much is it?', translate)).toBe('How much is it?');
  });
  it('이름 칸에 주소나 링크가 있으면 이름으로 쓰지 않고, 긴 이름은 자른다', () => {
    expect(guestName('"Emma Fakeson" <e@example.invalid>')).toBe('Emma Fakeson');
    for (const bad of ['e@example.invalid', '<e@example.invalid>', 'https://example.invalid', '', null, '1234']) expect(guestName(bad as any)).toBe('');
    expect(Array.from(guestName('가'.repeat(80)))).toHaveLength(24);
    expect(guestName('A\u202Eb\nc')).toBe('Ab c');
  });
});

describe('/api/owner-app-alert 와 알림에 적은 답', () => {
  const env = { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_UID: UID, OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID, ADMIN_EMAIL: 'fake-owner@example.invalid', OWNER_NOTIFICATION_LANGUAGE: 'ko',
    OWNER_NOTIFICATION_RETENTION_DAYS: '7', OWNER_NOTIFICATION_CURSOR_SECRET: SECRET };
  const call = async (handler: any, req: any) => {
    const out: any = {};
    await handler({ headers: { 'content-type': 'application/json' }, ...req }, { writeHead: (status: number) => { out.status = status; }, end: (body: string) => { out.body = JSON.parse(body); } });
    return out;
  };
  it('형식이 다르면 400, 설정이 없으면 503', async () => {
    const handler = createOwnerAppAlertHandler({ env: {}, loadDb: async () => null });
    const good = { installationId: ID, tag: TAG, send: SEND };
    for (const body of [null, {}, { ...good, extra: 1 }, { ...good, tag: 'owner-link-test' }, { ...good, send: '' }, { ...good, reply: ' ' }, { ...good, reply: 'x'.repeat(2001) }]) expect((await call(handler, { method: 'POST', body })).status).toBe(400);
    expect((await call(handler, { method: 'GET' })).status).toBe(405);
    expect((await call(handler, { method: 'POST', body: good })).status).toBe(503);
  });

  it('적은 글은 잠겨서 남고, 로그인한 운영자만 한 번 찾아가고, 지우면 없다. 손님께 보내는 것은 없다', async () => {
    const keys = await import('web-push').then((m: any) => (m.default || m).generateVAPIDKeys());
    const full = { ...env, VAPID_PUBLIC_KEY: keys.publicKey, VITE_VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
    const { id, row } = message();
    const { db, records } = alertFor(inboxView(id, row), { [`external_inbox_messages/${id}`]: row });
    const handler = createOwnerAppAlertHandler({ env: full, loadDb: async () => db, now: () => NOW });
    const kept = await call(handler, { method: 'POST', body: { installationId: ID, tag: TAG, send: SEND, reply: '네, 한 대로 잡을게요.' } });
    expect(kept.status).toBe(200);
    const typed = /^\/admin\/ai-center\?inbox=[a-f0-9]{64}&typed=([a-f0-9]{64})$/.exec(kept.body.open)![1];
    expect(JSON.stringify([...records])).not.toContain('한 대로');
    const admin = (ok: boolean, now = NOW) => createAdminOwnerAlertsHandler({ authenticate: (async () => (ok ? { ok: true, uid: UID } : { ok: false, status: 401 })) as any, loadDb: async () => db as any, now: () => now, env: full as any });
    const url = `/api/admin-owner-alerts?typed=${typed}`;
    expect((await call(admin(false), { method: 'GET', url })).status).toBe(401);
    expect((await call(admin(true), { method: 'GET', url })).body.data.text).toBe('네, 한 대로 잡을게요.');
    expect((await call(admin(true, NOW + 86_400_001), { method: 'GET', url })).body.data.text).toBe('');
    expect((await call(admin(true), { method: 'DELETE', url: '/api/admin-owner-alerts' })).status).toBe(400);
    expect((await call(admin(true), { method: 'DELETE', url })).status).toBe(200);
    expect((await call(admin(true), { method: 'GET', url })).body.data.text).toBe('');
    // 배달 번호가 다르면 남기지 못한다.
    expect((await call(handler, { method: 'POST', body: { installationId: ID, tag: TAG, send: SEND.replace('1', '2'), reply: 'x' } })).status).toBe(404);
  });
});
