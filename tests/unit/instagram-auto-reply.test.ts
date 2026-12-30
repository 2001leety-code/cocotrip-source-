/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore scaffold. */
/**
 * Instagram messages on the centre of the automatic replies (operator 2026-12-26). Synthetic webhooks and a fake Graph API: nothing leaves this test.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createInstagramInboxHandler } from '../../api/instagram-inbox-webhook.js';
import { AUTO_CHANNELS, alertStuckAutoReplies } from '../../api/_shared/auto-reply-center.js';
import { inboxCaseId, transitionInboxCase } from '../../api/_shared/external-inbox-retention.js';
import { INSTAGRAM_NOTICE, instagramText } from '../../api/_shared/instagram-auto-reply.js';
import { fitsInstagram, readInstagramInboxConfig } from '../../api/_shared/instagram-inbox.js';
import { externalInboxConfigs, loadExternalInbox, loadExternalInboxDetail } from '../../api/_shared/adminExternalInboxRead.js';
import { externalInboxEventAllowed } from '../../api/_crons/owner-notification-sweep.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';
import { isExternalInboxOverview } from '../../src/lib/adminExternalInboxCopy';

const NOW = Date.parse('2027-02-03T03:00:00.000Z');
const US = '17841400000000001';
const GUEST = '900000000000001';
const SECRET = 'app-secret-for-tests';
const ENV: Record<string, string> = { VERCEL_ENV: 'production', INSTAGRAM_INBOX_ENABLED: 'true', INSTAGRAM_INBOX_ACCOUNT_ID: US, INSTAGRAM_INBOX_APP_SECRET: SECRET, INSTAGRAM_INBOX_VERIFY_TOKEN: 'verify-token-1',
  INSTAGRAM_INBOX_CAPTURE_START_AT: '2027-01-01T00:00:00.000Z', INSTAGRAM_INBOX_RETENTION_DAYS: '30', INSTAGRAM_INBOX_SEND_ENABLED: 'true', INSTAGRAM_INBOX_ACCESS_TOKEN: 'token-for-tests' };
const byId = new Map(loadChatEntries().map((item: any) => [item.id, item]));
const pick = (status: string, ids: string, lang = 'en') => `CHECK | status=${status} | lang=${lang} | money=no | entries=${ids}`;

function setup({ env = ENV, flags = { instagram_auto_reply_enabled: true } as Record<string, boolean>, model = pick('answer', 'CAR-8') as string | Error, graph = () => 200 as number, onModel, onWait, onSend, lost = false, at: start = NOW }: any = {}) {
  let clock = start;
  let sequence = 0;
  const now = () => clock;
  const db = createFakeFirestore({ 'admin_config/runtime_flags': flags }) as any;
  const sent: any[] = [];
  const prompts: string[] = [];
  const alerts: any[] = [];
  const fetchImpl = vi.fn(async (url: string, init: any) => {
    sent.push({ url, auth: init.headers.Authorization, ...JSON.parse(init.body) });
    const status = graph(sent.length);
    await onSend?.(sent.length);
    if (lost) throw new Error('the line broke after Meta took it');
    return new Response(JSON.stringify(status === 200 ? { recipient_id: GUEST, message_id: `out${sent.length}` } : { error: { message: 'secret words of the guest', ...(status < 500 ? { code: 100 } : {}) } }), { status });
  });
  const createModel = vi.fn(async (config: any) => ({ modelId: 'fake', generateContent: async (input: string) => {
    if (config.systemInstruction.startsWith('You translate')) return { response: { candidates: [{ finishReason: 'STOP' }], text: () => '번역된 질문' } };
    prompts.push(input);
    await onModel?.();
    if (model instanceof Error) throw model;
    return { response: { candidates: [{ finishReason: 'STOP' }], text: () => model } };
  } }));
  const handler = createInstagramInboxHandler({ getEnv: () => env, now, loadDb: async () => db, fetchImpl: fetchImpl as any, defer: () => false,
    deps: { createModel, wait: async (ms: number) => { await onWait?.(ms); }, alert: async (reason: string, options: any) => { alerts.push([reason, options]); return true; } } as any });
  const post = async (messaging: any[], { secret = SECRET, body }: any = {}) => {
    const raw = body || JSON.stringify({ object: 'instagram', entry: [{ id: US, time: clock, messaging }] });
    return handler(new Request('https://example.invalid/api/instagram-inbox-webhook', { method: 'POST', body: raw,
      headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` } }));
  };
  const message = (text: string, extra: any = {}, { from = GUEST, to = US, at = clock } = {}) => ({ sender: { id: from }, recipient: { id: to }, timestamp: at, message: { mid: `mid${sequence += 1}`, text, ...extra } });
  const echo = (text: string, mid?: string) => message(text, { is_echo: true, ...(mid ? { mid } : {}) }, { from: US, to: GUEST });
  const takeBack = (mid: string, from = GUEST) => ({ sender: { id: from }, recipient: { id: US }, timestamp: clock, message: { mid, is_deleted: true } });
  const caseId = inboxCaseId({ channel: 'instagram', accountId: US, providerThreadId: GUEST });
  const paths = (name: string) => Object.entries(db.__dump()).filter(([path]) => path.startsWith(`${name}/`)).map(([path, data]) => ({ id: path.split('/')[1], ...(data as any) }));
  return { db, handler, post, message, echo, takeBack, sent, caseId, inboxCase: () => db.__dump()[`external_inbox_cases/${caseId}`], talk: () => db.__dump()[`instagram_talks/${caseId}`], prompts, alerts, createModel, now, advance: (ms: number) => { clock += ms; }, rows: () => paths('whatsapp_auto_replies'), stored: () => paths('external_inbox_messages'),
    configs: () => externalInboxConfigs(env, clock) };
}

let openDate = '';
beforeEach(() => { openDate = AUTO_CHANNELS.instagram.openDate; AUTO_CHANNELS.instagram.openDate = '2027-02-01'; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { AUTO_CHANNELS.instagram.openDate = openDate; vi.restoreAllMocks(); });

describe('closed by default', () => {
  it('without the settings nothing is received, and the admin list does not name it', async () => {
    const context = setup({ env: { VERCEL_ENV: 'production' } });
    expect((await context.post([context.message('Is there WiFi in the van?')])).status).toBe(503);
    expect(context.configs()).not.toHaveProperty('instagram');
    expect(readInstagramInboxConfig({ ...ENV, VERCEL_ENV: 'preview' }, NOW)).toMatchObject({ enabled: false, ready: false, sendReady: false });
  });
  it('before the day of the privacy policy a signed message is not even stored', async () => {
    AUTO_CHANNELS.instagram.openDate = openDate;
    expect(openDate).toBe('');
    const context = setup();
    expect(await (await context.post([context.message('Is there WiFi in the van?')])).json()).toEqual({ ok: true, code: 'NOT_OPEN' });
    expect([context.stored(), context.rows(), context.sent]).toEqual([[], [], []]);
  });
  it('a message written before that day and delivered after midnight is not kept', async () => {
    AUTO_CHANNELS.instagram.openDate = '2027-02-03';
    const midnight = Date.parse('2027-02-03T00:00:00+09:00');
    const context = setup({ at: midnight + 60_000 });
    await context.post([context.message('Is there WiFi in the van?', {}, { at: midnight - 60_000 })]);
    expect([context.stored(), context.rows(), context.sent]).toEqual([[], [], []]);
    await context.post([context.message('Is there WiFi in the van?', {}, { at: midnight + 30_000 })]);
    expect(context.sent).toHaveLength(1);
  });
  it.each([['the switch is off', { flags: {} }], ['everything is paused', { flags: { instagram_auto_reply_enabled: true, auto_reply_paused: true } }], ['sending is not allowed', { env: { ...ENV, INSTAGRAM_INBOX_SEND_ENABLED: 'false' } }]])(
    '%s: the message is kept for a person', async (_, options) => {
      const context = setup(options);
      await context.post([context.message('Is there WiFi in the van?')]);
      expect(context.sent).toEqual([]);
      expect(context.createModel).not.toHaveBeenCalled();
      expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'OFF', needsStaff: true }]);
    });
  it('echoes from before the day of the policy are not noted, also when we had connected earlier', async () => {
    const context = setup();
    await context.post([context.message('Hello from us', { is_echo: true }, { from: US, to: GUEST, at: Date.parse('2027-01-20T00:00:00Z') })]);
    expect(context.talk()).toBeUndefined();
  });
  it('echoes from before the day we connected are not noted', async () => {
    const context = setup();
    await context.post([context.message('Hello from us', { is_echo: true }, { from: US, to: GUEST, at: Date.parse('2026-12-31T00:00:00Z') })]);
    expect(context.talk()).toBeUndefined();
  });
  it('a wrong signature, a foreign account and a wrong token get nowhere', async () => {
    const context = setup();
    expect((await context.post([context.message('x')], { secret: 'another-secret' })).status).toBe(401);
    await context.post([], { body: JSON.stringify({ object: 'instagram', entry: [{ id: '17841400000000009', messaging: [context.message('Is there WiFi in the van?')] }] }) });
    expect(context.stored()).toEqual([]);
    const ask = (token: string) => context.handler(new Request(`https://example.invalid/?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=123`));
    expect((await ask('wrong')).status).toBe(403);
    expect(await (await ask('verify-token-1')).text()).toBe('123');
  });
});

describe('a question that the manual answers', () => {
  it('is answered with the manual\'s sentences under the notice', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([{ url: `https://graph.instagram.com/v26.0/${US}/messages`, auth: 'Bearer token-for-tests', recipient: { id: GUEST }, message: { text: `${INSTAGRAM_NOTICE.en}\n\n${byId.get('CAR-8').en}` } }]);
    expect(context.rows()).toMatchObject([{ channel: 'instagram', status: 'sent', needsStaff: false, entries: ['CAR-8'], textKo: instagramText(byId.get('CAR-8').ko, 'ko') }]);
    expect(JSON.stringify(context.rows())).not.toMatch(/WiFi in the van\?|token/);
  });
  it('is shown in Korean on the admin screen, and the phone does not ring', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    const [{ id, ...data }] = context.stored();
    expect(await loadExternalInboxDetail({ db: context.db, id, configs: context.configs(), nowMs: context.now() })).toMatchObject({ channel: 'instagram', textKo: '번역된 질문', autoReply: { status: 'sent' } });
    expect(isExternalInboxOverview(await loadExternalInbox({ db: context.db, configs: context.configs(), nowMs: context.now() }))).toBe(true);
    expect(await externalInboxEventAllowed(context.db, id, data, context.now(), context.configs())).toBe(false);
  });
  it('a greeting is answered', async () => {
    const context = setup({ model: pick('hello', 'none') });
    await context.post([context.message('Hello')]);
    expect(context.sent).toHaveLength(1);
  });
  it('the same delivery twice is answered once', async () => {
    const context = setup();
    const event = context.message('Is there WiFi in the van?');
    await context.post([event]);
    await context.post([event]);
    expect(context.sent).toHaveLength(1);
  });
  it('three quick messages get one answer', async () => {
    const context = setup();
    await context.post([context.message('Hi', {}, { at: NOW - 3000 }), context.message('about the van', {}, { at: NOW - 2000 }), context.message('is there WiFi?')]);
    expect(context.sent).toHaveLength(1);
    expect(context.prompts[0]).toMatch(/Hi[\s\S]*about the van[\s\S]*is there WiFi/);
    expect(context.rows().every(row => row.status === 'sent' && row.needsStaff === false)).toBe(true);
  });
});

describe('what a person answers', () => {
  const leaves = async (event: (context: any) => any, reason: string, options: any = {}) => {
    const context = setup(options);
    await context.post([event(context)]);
    expect(context.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', needsStaff: true, reason, text: '' }]);
    const [{ id, ...data }] = context.stored();
    expect(await externalInboxEventAllowed(context.db, id, data, context.now(), context.configs())).toBe(true);
    return context;
  };
  it.each<[string, (context: any) => any, string]>([
    ['a photo', c => c.message('', { attachments: [{ type: 'image', payload: { url: 'https://cdn.example/x' } }] }), 'NOT_TEXT'],
    ['words about our story', c => c.message('wow', { reply_to: { story: { id: '1', url: 'https://cdn.example/s' } } }), 'NOT_TEXT'],
    ['a diet in everyday words', c => c.message('My son cannot drink milk. Is there WiFi in the van?'), 'PERSONAL'],
    ['health', c => c.message('My mother uses a wheelchair. Is there WiFi?'), 'PERSONAL'], ['a person asked for', c => c.message('HUMAN please'), 'PERSON_ASKED'],
    ['a name', c => c.message('私は山田です。WiFiはありますか？'), 'NOT_FOR_AI'],
    ['a contact', c => c.message('Is there WiFi? My LINE is grace77'), 'NOT_FOR_AI'], ['an old message', c => c.message('Is there WiFi in the van?', {}, { at: NOW - 31 * 60_000 }), 'OLD'],
  ])('%s: no AI reads it', async (_, event, reason) => {
    const context = await leaves(event, reason);
    expect(context.createModel).not.toHaveBeenCalled();
    expect(JSON.stringify(context.stored())).not.toContain('cdn.example');
  });
  it.each([['a price', pick('answer', 'QUOTE-1')], ['half an answer', pick('partial', 'CAR-8')], ['nothing in the manual', pick('handoff', 'none')], ['the model fails', new Error('x')]])(
    '%s', async (_, model) => { await leaves(c => c.message('Is there WiFi in the van?'), 'NOT_CERTAIN', { model }); });
  it('somebody hurt rings at once', async () => {
    const context = await leaves(c => c.message('There was an accident, he is bleeding'), 'PERSONAL');
    expect(context.alerts).toEqual([['danger', { count: 1, channel: 'instagram' }]]);
  });
  it('after a question was handed over, the bot stays out for a day', async () => {
    const context = setup();
    await context.post([context.message('HUMAN')]);
    context.advance(60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([]);
    context.advance(25 * 3_600_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
  });
  it('after our answer in the app the bot stays out; its own echo does not count', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    await context.post([context.echo(context.sent[0].message.text, 'out1')]);
    context.advance(60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(2);
    await context.post([context.echo('Hi, this is Taeyoon.')]);
    context.advance(60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(2);
    expect(context.rows().some(row => row.reason === 'STAFF_ACTIVE')).toBe(true);
    expect(JSON.stringify(context.db.__dump())).not.toContain('this is Taeyoon');
  });
  it('we answered in the app while the bot was thinking', async () => {
    const context: any = setup({ onModel: () => context.post([context.echo('One moment please')]) });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'STAFF_ACTIVE' }]);
  });
  it('counts the day from our answer, not from the guest\'s question', async () => {
    const context = setup({ flags: {} });
    await context.post([context.message('Is there WiFi in the van?')]);
    context.advance(23.8 * 3_600_000);
    await context.post([context.echo('Yes, there is.')]);
    context.db.collection('admin_config').doc('runtime_flags').set({ instagram_auto_reply_enabled: true });
    context.advance(11 * 60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([]);
    expect(context.rows().at(-1)).toMatchObject({ reason: 'STAFF_ACTIVE' });
    context.advance(25 * 3_600_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
  });
  it('our answer that arrives before the question it answers counts too', async () => {
    const context = setup();
    await context.post([context.echo('Yes, there is.')]);
    await context.post([context.message('Is there WiFi in the van?', {}, { at: NOW - 60_000 })]);
    expect(context.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ reason: 'STAFF_ACTIVE', staffAtMs: NOW }]);
  });
  it('we copied a sentence that the bot had sent: still our answer', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    await context.post([context.echo(context.sent[0].message.text, 'typed-by-us')]);
    context.advance(60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
  });
  it('an echo faster than the answer with its id: the bot\'s own does not count, ours with the same words does', async () => {
    for (const [mid, sends] of [['out1', 2], ['typed-by-us', 1]] as const) {
      const context: any = setup({ onSend: (n: number) => (n === 1 ? context.post([context.echo(context.sent[0].message.text, mid)]) : undefined) });
      await context.post([context.message('Is there WiFi in the van?')]);
      expect(context.rows()).toMatchObject([{ status: 'sent' }]);
      expect(context.talk()).toMatchObject({ send: null, botMids: ['out1'] });
      context.advance(60_000);
      await context.post([context.message('Is there WiFi in the van?')]);
      expect(context.sent, mid).toHaveLength(sends);
    }
  });
  it.each([['health', 'My mother uses a wheelchair', 'PERSONAL'], ['a person asked for', 'HUMAN', 'PERSON_ASKED']])(
    'a message that arrives while the bot is choosing is read before anything goes out: %s', async (_, text, reason) => {
      let came = false;
      const context: any = setup({ onModel: () => { if (!came) { came = true; return context.post([context.message(text, {}, { at: NOW + 1 })]); } } });
      context.advance(5);
      await context.post([context.message('Is there WiFi in the van?', {}, { at: NOW })]);
      expect(context.sent).toEqual([]);
      expect(context.rows().map((row: any) => [row.status, row.reason])).toEqual([['handed', reason], ['handed', reason]]);
      expect(context.prompts).toHaveLength(1);
    });
  it('the later message is still waiting its three seconds: the first answer is held back and both are answered together', async () => {
    let first = true;
    let second: Promise<any> | undefined;
    let release = () => {};
    const context: any = setup({
      onWait: () => (first ? (first = false, undefined) : new Promise<void>(resolve => { release = resolve; })),
      onModel: async () => { if (!second) { second = context.post([context.message('And in the big van?', {}, { at: NOW + 1 })]); await new Promise(resolve => { setTimeout(resolve, 5); }); } },
    });
    context.advance(5);
    await context.post([context.message('Is there WiFi in the van?', {}, { at: NOW })]);
    expect(context.sent).toEqual([]);
    release();
    await second;
    expect(context.sent).toHaveLength(1);
    expect(context.prompts[1]).toMatch(/WiFi in the van[\s\S]*big van/);
    expect(context.rows().every((row: any) => row.status === 'sent')).toBe(true);
  });
  it('HUMAN under another message is a request for a person', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?', {}, { at: NOW - 1000 }), context.message('HUMAN')]);
    expect(context.sent).toEqual([]);
    expect(context.rows().every(row => row.reason === 'PERSON_ASKED')).toBe(true);
  });
  it('an answer whose result is not known holds the bot back until a person has looked', async () => {
    const context = setup({ graph: () => 500 });
    await context.post([context.message('Is there WiFi in the van?')]);
    context.advance(60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    expect(context.rows().map(row => [row.status, row.reason])).toEqual([['unknown', ''], ['handed', 'STAFF_ACTIVE']]);
  });
  it('words that point at another message, or a kind without a name, are for a person', async () => {
    for (const extra of [{ reply_to: { mid: 'photo-1' } }, { attachments: [{}] }, { is_unsupported: true }]) {
      const context = setup();
      await context.post([context.message('How much is this?', extra)]);
      expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'NOT_TEXT' }]);
      expect(context.createModel).not.toHaveBeenCalled();
    }
  });
  it.each([['cancel', 'I want to cancel and get a refund'], ['취소', '예약을 취소하고 환불받고 싶어요'], ['変更', '予約を変更したいです'], ['忌口', '我们吃素，可以吗？']])(
    '%s: nothing goes out in any language', async (_, text) => {
      const context = setup();
      await context.post([context.message(text)]);
      expect(context.sent).toEqual([]);
      expect(context.rows()).toMatchObject([{ status: 'handed', needsStaff: true }]);
    });
  it('an old question that is delivered late together with a new one is for a person', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?', {}, { at: NOW - 40 * 60_000 }), context.message('Is there a USB port?')]);
    expect(context.sent).toEqual([]);
    expect(context.createModel).not.toHaveBeenCalled();
    expect(context.rows().every(row => row.reason === 'OLD')).toBe(true);
  });
  it.each([['我不能', '喝。午餐包括吗？'], ['My son cannot', 'drink milk']])('a diet told in two halves with the same time is a person\'s, in whichever order they are read: %s / %s', async (first, second) => {
    for (const halves of [[first, second], [second, first]]) {
      const context = setup();
      await context.post(halves.map(text => context.message(text)));
      expect(context.createModel).not.toHaveBeenCalled();
      expect(context.rows().map((row: any) => row.reason)).toEqual(['PERSONAL', 'PERSONAL']);
    }
  });
  it('a question in two messages is one gap in the list, not two', async () => {
    const context = setup({ model: pick('partial', 'CAR-8') });
    await context.post([context.message('Hi', {}, { at: NOW - 1000 }), context.message('Can I bring my bike?')]);
    expect(context.rows().filter(row => row.gap)).toHaveLength(1);
  });
  it('a send that Meta refuses is not repeated, and its words are not logged', async () => {
    const context = setup({ graph: () => 400 });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    expect(context.rows()).toMatchObject([{ status: 'failed', needsStaff: true }]);
    expect(JSON.stringify((console.warn as any).mock.calls)).not.toContain('secret words');
  });
  it('a run that stopped half way is found', async () => {
    const context = setup({ onModel: () => { throw new Error('never caught by a run'); } });
    await context.post([context.message('Is there WiFi in the van?')]);
    const [row] = context.rows();
    await context.db.collection('whatsapp_auto_replies').doc(row.id).set({ status: 'answering' }, { merge: true });
    const alert = vi.fn(async () => true);
    context.advance(4 * 60_000);
    await alertStuckAutoReplies({ db: context.db, now: context.now, alert });
    expect(alert).toHaveBeenCalledWith('stuck', { count: 1, channel: 'instagram' });
  });
});

describe('a message that the guest takes back', () => {
  it('goes from our copy too, and only by the guest who wrote it', async () => {
    const context = setup();
    const event = context.message('Is there WiFi in the van?');
    await context.post([event]);
    const deletion = (from: string) => context.takeBack(event.message.mid, from);
    await context.post([deletion('900000000000002')]);
    expect(context.stored()).toHaveLength(1);
    await context.post([deletion(GUEST)]);
    expect(JSON.stringify(context.db.__dump())).not.toMatch(/WiFi in the van\?|번역된 질문/);
    expect(context.rows()).toEqual([]);
  });
  it('Meta delivers the first notice again, or late: it stays gone, and nothing goes out a second time', async () => {
    const context = setup();
    const event = context.message('Is there WiFi in the van?');
    await context.post([event]);
    await context.post([context.takeBack(event.message.mid)]);
    await context.post([event]);
    expect([context.stored(), context.rows()]).toEqual([[], []]);
    expect(context.sent).toHaveLength(1);
    const late = context.message('Is there WiFi in the bus?');
    await context.post([context.takeBack(late.message.mid)]);
    await context.post([late]);
    expect(context.stored()).toEqual([]);
    expect(JSON.stringify(context.db.__dump())).not.toContain('WiFi in the');
  });
  it('one of two messages that got one answer: that answer goes too, the other message stays', async () => {
    const context = setup();
    const first = context.message('Is there WiFi in the van?', {}, { at: NOW - 1000 });
    await context.post([first, context.message('And a USB port?')]);
    await context.post([context.takeBack(first.message.mid)]);
    expect(context.stored()).toMatchObject([{ text: 'And a USB port?' }]);
    expect(context.rows()).toMatchObject([{ status: 'sent', text: '', textKo: '', entries: [] }]);
  });
  it('the shared answer goes also when 45 more messages came after it', async () => {
    const context = setup();
    const first = context.message('Is there WiFi in the van?', {}, { at: NOW - 1000 });
    await context.post([first, context.message('And a USB port?')]);
    context.db.collection('admin_config').doc('runtime_flags').set({ instagram_auto_reply_enabled: false });
    for (let index = 0; index < 45; index += 1) { context.advance(1000); await context.post([context.message(`more ${index}`)]); }
    expect(context.rows().filter(row => row.text)).toHaveLength(1);
    await context.post([context.takeBack(first.message.mid)]);
    expect(context.rows().filter(row => row.text || row.textKo || row.entries.length)).toEqual([]);
    expect(context.stored()).toHaveLength(46);
  });
  it('taken back while the answer is on its way and the result is lost: the same question again gets no second answer', async () => {
    const context: any = setup({ lost: true, onSend: (n: number) => (n === 1 ? context.post([context.takeBack('mid1')]) : undefined) });
    await context.post([context.message('Is there WiFi in van?')]);
    expect(context.rows()).toEqual([]);
    context.advance(30_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'STAFF_ACTIVE', needsStaff: true }]);
  });
  it('a new message together with its own deletion does not open a closed case', async () => {
    const context = setup({ flags: {} });
    await context.post([context.message('Is there WiFi in the van?')]);
    const close = () => context.db.collection('external_inbox_cases').doc(context.caseId).set(transitionInboxCase(context.inboxCase(),
      { action: 'close', expectedRevision: context.inboxCase().revision, confirmation: 'ordinary_no_evidence', nowMs: context.now() }));
    context.advance(60_000);
    await close();
    const closed = context.inboxCase();
    context.advance(29 * 86_400_000);
    const event = context.message('Never mind');
    await context.post([event, context.takeBack(event.message.mid)]);
    expect(context.inboxCase()).toEqual(closed);
    // The same in two deliveries: the case is closed again, with its old day.
    const again = context.message('Never mind');
    const more = context.message('Sorry');
    await context.post([again]);
    await context.post([more]);
    expect(context.inboxCase().status).toBe('open');
    await context.post([context.takeBack(again.message.mid)]);
    expect(context.inboxCase().status).toBe('open');
    await context.post([context.takeBack(more.message.mid)]);
    expect(context.inboxCase()).toMatchObject({ status: 'closed', closedAtMs: closed.closedAtMs, deleteAfterMs: closed.deleteAfterMs });
  });
  it('a conversation protected as evidence keeps it, and the bot does not answer it', async () => {
    const context = setup({ flags: {} });
    const event = context.message('Is there WiFi in the van?');
    await context.post([event]);
    await context.db.collection('external_inbox_cases').doc(context.caseId).set(transitionInboxCase(context.inboxCase(), { action: 'protect', expectedRevision: 1, nowMs: context.now() }));
    await context.post([context.takeBack(event.message.mid)]);
    expect(context.stored()).toHaveLength(1);
    expect(context.rows()).toMatchObject([{ takenBackAtMs: NOW }]);
  });
  it('while the bot is thinking: nothing is sent and nothing comes back', async () => {
    const context: any = setup({ onModel: () => context.post([{ sender: { id: GUEST }, recipient: { id: US }, timestamp: NOW, message: { mid: 'mid1', is_deleted: true } }]) });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([]);
    expect(context.rows()).toEqual([]);
  });
});

describe('Instagram\'s 1,000 bytes', () => {
  it('one manual answer is one message, but for a few in Japanese', () => {
    const long = (loadChatEntries() as any[]).flatMap(item => (['en', 'ko', 'ja', 'zh'] as const).filter(language => !fitsInstagram(instagramText(item[language], language))).map(language => `${item.id} ${language}`));
    expect(long.every(name => name.endsWith(' ja'))).toBe(true);
    expect(long.length).toBe(0); // 2026-12-29: 줄인 답은 모두 한 글에 들어간다. The number in docs/AUTO-REPLY-CENTER.
    expect(fitsInstagram('가'.repeat(333))).toBe(true);
    expect(fitsInstagram('가'.repeat(334))).toBe(false);
  });
  it('an answer that does not fit in one message is a person\'s, and nothing goes out', async () => {
    const context = setup({ model: pick('answer', 'TOUR-62,CAR-2,CAR-3,TOUR-60') });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'TOO_LONG', needsStaff: true, text: '' }]);
  });
});

describe('a send whose result is lost', () => {
  const waits = (context: any) => context.rows().map((row: any) => [row.status, row.needsStaff, row.staffAtMs || 0]);
  const rings = async (context: any) => { const [{ id, ...data }] = context.stored(); return externalInboxEventAllowed(context.db, id, data, context.now(), context.configs()); };
  it.each([['right after it', 1000, false], ['with words that Instagram changed', 5000, true], ['late', 10 * 60_000, false]])(
    'one echo after it can be the bot\'s or a person\'s, so the guest still waits: %s', async (_, later, changed) => {
      const context = setup({ lost: true });
      await context.post([context.message('Is there WiFi in the van?')]);
      expect(context.rows()).toMatchObject([{ status: 'unknown', needsStaff: true }]);
      context.advance(later);
      const first = context.now();
      const words = context.sent[0].message.text;
      await context.post([context.echo(changed ? words.replace('CocoTrip', 'Coco Trip') : words, 'out1')]);
      // Meta delivers it again.
      await context.post([context.message(words, { is_echo: true, mid: 'out1' }, { from: US, to: GUEST, at: first })]);
      expect(waits(context)).toEqual([['unknown', true, 0]]);
      expect(await rings(context)).toBe(true);
      // One of two is a person's, so the question has its answer.
      context.advance(60_000);
      await context.post([context.echo('Yes, there is WiFi.')]);
      expect(waits(context)).toEqual([['unknown', true, first]]);
    });
  it('an echo that comes before the line breaks is not taken as an answer either', async () => {
    const context: any = setup({ lost: true, onSend: () => context.post([context.echo(context.sent[0].message.text, 'out1')]) });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(waits(context)).toEqual([['unknown', true, 0]]);
    expect(context.talk()).toMatchObject({ send: { unknown: true, echoes: [{ mid: 'out1' }] }, staffAtMs: 0, botMids: [] });
    expect(await rings(context)).toBe(true);
  });
  it.each([
    ['a person answers in other words', () => 'We answer it ourselves', (words: string) => words, 1000],
    ['a person pastes the bot\'s own words', (words: string) => words, (words: string) => words, 1000],
    ['Instagram changes the bot\'s words, and they come after two minutes', () => 'We answer it ourselves', (words: string) => words.replace('CocoTrip', 'Coco Trip'), 121_000],
  ])('%s, the guest asks something else, and the bot\'s echo comes last: the later question still waits', async (_, person, bot, late) => {
    const context: any = setup({ lost: true, onSend: async () => {
      context.advance(1000);
      await context.post([context.echo(person(context.sent[0].message.text), 'person')]);
      context.advance(1000);
    } });
    await context.post([context.message('Is there WiFi in the van?')]);
    await context.post([context.message('I want to cancel my booking')]);
    context.advance(late);
    await context.post([context.echo(bot(context.sent[0].message.text), 'out1')]);
    const [first, second] = context.rows().sort((x: any, y: any) => x.sourceAtMs - y.sourceAtMs);
    expect([first.staffAtMs, second.staffAtMs || 0, second.status, second.needsStaff]).toEqual([NOW + 1000, 0, 'handed', true]);
    // The next answer of a person closes it.
    context.advance(1000);
    await context.post([context.echo('Cancelled for you.')]);
    expect(context.rows().every((row: any) => row.staffAtMs > 0)).toBe(true);
  });
  it('changed words that come back before the result: with the id they are the bot\'s, and another echo is a person\'s', async () => {
    const context: any = setup({ onSend: () => context.post([context.echo('Coco Trip says hello', 'out1'), context.echo('We answer it ourselves')]) });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(waits(context)).toEqual([['sent', false, NOW]]);
    expect(context.talk()).toMatchObject({ send: null, staffAtMs: NOW, botMids: ['out1'] });
  });
  it('an echo that nobody can place keeps the bot out for 24 hours from its own time', async () => {
    const context = setup({ graph: () => 500 });
    await context.post([context.message('Is there WiFi in the van?')]);
    context.advance(90_000);
    await context.post([context.echo('Yes, there is.')]);
    expect(await rings(context)).toBe(true);
    context.advance(24 * 3600_000 - 60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    context.advance(24 * 3600_000 + 60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(2);
  });
  it('a person who pastes the same words 23 hours later has answered then: the bot keeps out for another 24 hours', async () => {
    const context = setup({ lost: true });
    await context.post([context.message('Is there WiFi in the van?')]);
    context.advance(23 * 3600_000);
    await context.post([context.echo(context.sent[0].message.text)]);
    context.advance(2 * 3600_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    expect(context.rows().at(-1)).toMatchObject({ status: 'handed', reason: 'STAFF_ACTIVE' });
  });
  it('a plain no from Meta: nothing went out, so an answer right after it is a person\'s', async () => {
    const context = setup({ graph: () => 400 });
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.rows()).toMatchObject([{ status: 'failed', needsStaff: true, text: '', textKo: '' }]);
    expect(await rings(context)).toBe(true);
    context.advance(90_000);
    await context.post([context.echo('Yes, there is.')]);
    expect(waits(context)).toEqual([['failed', true, context.now()]]);
    context.advance(24 * 3600_000 - 60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
  });
  it('a run that stopped with an echo in hand: with the next one, one of them is a person\'s', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    const [row] = context.rows();
    await context.db.collection('whatsapp_auto_replies').doc(row.id).set({ status: 'sending' }, { merge: true });
    await context.db.collection('instagram_talks').doc(context.caseId).set({ ...context.talk(), botMids: [], send: { atMs: NOW, echoes: [{ mid: 'out1', atMs: NOW + 500 }] } });
    context.advance(90_000);
    await context.post([context.echo('Yes, there is.', 'person')]);
    expect(context.talk()).toMatchObject({ send: { unknown: true, echoes: [{ mid: 'out1' }, { mid: 'person' }] }, staffAtMs: NOW + 500 });
  });
  it('one byte decides whether an answer fits', () => {
    expect([fitsInstagram('가'.repeat(333) + 'a'), fitsInstagram('가'.repeat(333) + 'ab')]).toEqual([true, false]);
  });
  it('a run that stopped after the send: the bot stays out, and its echo is not taken as an answer', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    const [row] = context.rows();
    await context.db.collection('whatsapp_auto_replies').doc(row.id).set({ status: 'sending' }, { merge: true });
    await context.db.collection('instagram_talks').doc(context.caseId).set({ ...context.talk(), botMids: [], send: { atMs: NOW, echoes: [] } });
    context.advance(5 * 60_000);
    await context.post([context.message('Is there WiFi in the van?')]);
    expect(context.sent).toHaveLength(1);
    await context.post([context.echo(row.text, 'out1')]);
    expect(context.talk()).toMatchObject({ send: { unknown: true, echoes: [{ mid: 'out1' }] }, staffAtMs: 0 });
  });
  it('an echo of an older send that comes a second time is no echo of the next one', async () => {
    const context = setup();
    await context.post([context.message('Is there WiFi in the van?')]);
    await context.db.collection('instagram_talks').doc(context.caseId).set({ ...context.talk(), botMids: [], send: { atMs: NOW, unknown: true, echoes: [{ mid: 'old', atMs: NOW + 500 }] } });
    context.advance(25 * 60 * 60_000);
    await context.post([context.message('Is there a charger in the van?')]);
    expect(context.sent).toHaveLength(2);
    const before = context.talk();
    await context.post([context.echo('Yes, there is.', 'old')]);
    expect(context.talk()).toEqual(before);
  });
  it('an old echo that comes again while the next send runs and gets lost: no person has answered', async () => {
    const context: any = setup({ lost: true, onSend: (n: number) => (n === 2 ? context.post([context.echo('Yes, there is.', 'old'), context.echo(context.sent[1].message.text, 'out2')]) : undefined) });
    await context.post([context.message('Is there WiFi in the van?')]);
    await context.db.collection('instagram_talks').doc(context.caseId).set({ ...context.talk(), botMids: [], send: { atMs: NOW, unknown: true, echoes: [{ mid: 'old', atMs: NOW + 500 }] } });
    context.advance(25 * 60 * 60_000);
    await context.post([context.message('Is there a charger in the van?')]);
    expect(context.sent).toHaveLength(2);
    expect(context.talk()).toMatchObject({ staffAtMs: 0, send: { unknown: true, echoes: [{ mid: 'out2' }] } });
    expect(context.rows().at(-1)).toMatchObject({ status: 'unknown', needsStaff: true });
  });
});
