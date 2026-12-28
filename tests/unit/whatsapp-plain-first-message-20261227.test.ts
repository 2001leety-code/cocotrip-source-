/**
 * From 2027-01-04 a guest who just writes is answered at once, without the start message or the button (operator 2026-12-27 "세 가지 모두 추천대로").
 * The day is that of the privacy policy that says so. After STOP nothing opens by itself. Fake data only: no Meta, no model.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createWhatsAppInboxHandler } from '../../api/whatsapp-inbox-webhook.js';
import { AUTO_INTRO, AUTO_INTRO_PLAIN } from '../../api/_shared/whatsapp-auto-reply.js';
import { counterIds } from '../../api/_shared/auto-reply-center.js';
import { readWhatsAppInboxConfig } from '../../api/_shared/whatsapp-inbox.js';
import { createWhatsAppReplyResolver } from '../../api/_shared/whatsapp-reply-source.js';
import { START_FRESHNESS_MS, PLAIN_START_DATE, PLAIN_START_MS, sessionDocId, SESSION_DURATION_MS, transitionSupportSession } from '../../api/_shared/whatsapp-support-sessions.js';

const SECRET = 'synthetic-app-secret-only';
const ENV: Record<string, string> = {
  VERCEL_ENV: 'production', WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
  WHATSAPP_INBOX_APP_SECRET: SECRET, WHATSAPP_INBOX_VERIFY_TOKEN: 'synthetic-verify-token-only',
  WHATSAPP_INBOX_CAPTURE_START_AT: '2026-12-20T00:00:00Z', WHATSAPP_INBOX_RETENTION_DAYS: '30', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
  WHATSAPP_REPLY_ENABLED: 'true', WHATSAPP_REPLY_SEND_ENABLED: 'true', WHATSAPP_REPLY_ACCESS_TOKEN: 'synthetic-token-only-123456',
};
const QUESTION = 'Is there WiFi in the van?';
type Part = Record<string, unknown>;
let FROM = '821066660000';

function setup({ at = PLAIN_START_MS + 3_600_000, flag = true, seed = {} } = {}) {
  let clock = at;
  const db = createFakeFirestore({ 'admin_config/runtime_flags': { whatsapp_auto_reply_enabled: flag }, ...seed });
  const alerts: string[] = [];
  const guides: unknown[] = [];
  const replies: string[] = [];
  const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => clock, loadDb: async () => db,
    notify: async (text: string) => { alerts.push(text); return { ok: true }; },
    autoReplyDeps: { wait: async () => {}, recordUsage: () => {},
      sendGuide: async (guide: unknown) => { guides.push(guide); return { status: 'provider_accepted' }; },
      send: async ({ text }: { text: string }) => { replies.push(text); return { status: 'provider_accepted', providerMessageId: 'wamid.out' }; },
      createModel: async () => ({ modelId: 'fake', generateContent: async () => ({ response: { candidates: [{ finishReason: 'STOP' }], text: () => 'CHECK | status=answer | lang=en | money=no | entries=CAR-8' } }) }) } });
  let sequence = 0;
  const post = async (...parts: Part[]) => {
    clock += 2000;
    const messages = parts.map(part => ({ id: `wamid.${FROM}.${(sequence += 1)}`, from: FROM, timestamp: String((clock - 1000) / 1000), ...part }));
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '111', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: '222' }, messages } }] }] });
    const response = await handler(new Request('https://example.invalid/api/whatsapp-inbox-webhook', { method: 'POST', body: raw,
      headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } }));
    expect(response.status).toBe(200);
  };
  const say = (body: string, extra: Part = {}) => post({ type: 'text', text: { body }, ...extra });
  const dump = () => db.__dump() as Record<string, Record<string, unknown>>;
  const stored = () => Object.entries(dump()).filter(([path]) => path.startsWith('external_inbox_messages/')).map(([, data]) => data);
  const session = (sender = FROM) => dump()[`whatsapp_inbox_sessions/${sessionDocId('222', sender)}`];
  return { db, alerts, guides, replies, post, say, stored, session, advance: (ms: number) => { clock += ms; }, now: () => clock };
}

beforeEach(() => { FROM = String(Number(FROM) + 1); vi.stubGlobal('fetch', vi.fn(() => { throw new Error('NETWORK_FORBIDDEN'); })); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the day', () => {
  it('is the day of the policy, at midnight in Korea', () => {
    expect(PLAIN_START_DATE).toBe('2027-01-04');
    expect(new Date(PLAIN_START_MS).toISOString()).toBe('2027-01-03T15:00:00.000Z');
  });
  it('one minute before it: nothing is stored, the guide with the button goes out', async () => {
    const context = setup({ at: PLAIN_START_MS - 60_000 });
    await context.say(QUESTION);
    expect(context.stored()).toEqual([]);
    expect(context.session()).toBeUndefined();
    expect(context.guides).toHaveLength(1);
    expect(context.replies).toEqual([]);
  });
  it('a message written before midnight that arrives after it still needs the button', async () => {
    const context = setup({ at: PLAIN_START_MS });
    await context.say(QUESTION, { timestamp: String(PLAIN_START_MS / 1000 - 1) });
    expect(context.stored()).toEqual([]);
    expect(context.guides).toHaveLength(1);
  });
  it('the same guest around midnight: the button before it, the answer after it', async () => {
    const context = setup({ at: PLAIN_START_MS - 10 * 60_000 });
    await context.say(QUESTION);
    expect([context.guides.length, context.replies.length, context.stored().length]).toEqual([1, 0, 0]);
    context.advance(10 * 60_000);
    await context.say(QUESTION);
    expect([context.guides.length, context.replies.length, context.stored().length]).toEqual([1, 1, 1]);
  });
  it('before it whoever taps the button or sends the start message is answered as today, with the short words', async () => {
    const context = setup({ at: PLAIN_START_MS - 60 * 60_000 });
    await context.say('COCOTRIP SUPPORT START');
    context.advance(5000);
    await context.say(QUESTION);
    expect(context.replies.at(-1)?.endsWith(AUTO_INTRO.en)).toBe(true);
    expect(context.replies.join()).not.toContain(AUTO_INTRO_PLAIN.en);
  });
});

describe('from that day on', () => {
  it('the first message is stored and answered at once, and the reply says what is stored, who reads it, how to stop and where the policy is', async () => {
    const context = setup();
    await context.say(QUESTION);
    expect(context.stored()).toMatchObject([{ text: QUESTION, sender: FROM }]);
    expect(context.guides).toEqual([]);
    expect(context.replies).toHaveLength(1);
    expect(context.replies[0].endsWith(AUTO_INTRO_PLAIN.en)).toBe(true);
    expect(context.session()).toMatchObject({ status: 'active', expiresAtMs: Number(context.session().startedAtMs) + SESSION_DURATION_MS });
    // Later replies are only the answer, as in every consultation.
    context.advance(60_000);
    await context.say('And how many people fit?');
    expect(context.replies[1]).not.toContain('CocoTrip\'s AI');
  });
  it('the notice names all of it in four languages', () => {
    for (const lang of ['en', 'ko', 'ja', 'zh'] as const) {
      const text = AUTO_INTRO_PLAIN[lang];
      expect(text).toContain('https://cocotripkr.com/privacy');
      expect(text).toContain('STOP');
      expect(text).toContain('HUMAN');
      expect(text).not.toContain('🤖');
      expect(text).toMatch({ en: /AI chat.*store the message you just sent.*24 hours.*AI may read/, ko: /AI 상담.*방금 보내신 글.*24시간.*저장되고.*AI가 읽을/, ja: /AI相談.*今お送りいただいた.*24時間.*保存され.*AIが読む/, zh: /AI咨询.*刚才发送.*24小时.*被保存.*AI可能会阅读/ }[lang]);
    }
  });
  it('whoever sent the start message has read it on the support page, so the short words stay', async () => {
    const context = setup();
    await context.say('COCOTRIP SUPPORT START');
    context.advance(5000);
    await context.say(QUESTION);
    expect(context.replies.at(-1)?.endsWith(AUTO_INTRO.en)).toBe(true);
  });
  it('after 24 hours the next message opens a new consultation, with the notice again', async () => {
    const context = setup();
    await context.say(QUESTION);
    context.advance(SESSION_DURATION_MS + 60_000);
    await context.say(QUESTION);
    expect(context.stored()).toHaveLength(2);
    expect(context.replies[1].endsWith(AUTO_INTRO_PLAIN.en)).toBe(true);
  });
  it('after STOP nothing is stored until the start message or the button', async () => {
    const context = setup();
    await context.say(QUESTION);
    await context.say('STOP');
    context.advance(60_000);
    await context.say('One more thing');
    context.advance(2 * SESSION_DURATION_MS);
    await context.say('And another one');
    expect(context.stored()).toHaveLength(1);
    expect(context.replies).toHaveLength(1);
    expect(context.guides).toHaveLength(2);
    context.advance(60_000);
    await context.say('COCOTRIP SUPPORT START');
    context.advance(5000);
    await context.say(QUESTION);
    expect(context.stored()).toHaveLength(2);
  });
  it('STOP under the user ID holds when the same guest writes with a phone number', async () => {
    const context = setup();
    const id = `KR.${FROM}`;
    await context.say(QUESTION, { from: undefined, from_user_id: id });
    await context.say('STOP', { from: undefined, from_user_id: id });
    const before = context.stored().length;
    context.advance(60_000);
    await context.say(QUESTION, { from_user_id: id });
    expect(context.stored()).toHaveLength(before);
    expect(context.guides).toHaveLength(1);
  });
  it('STOP under the phone number holds when the same guest writes under the user ID, also when nothing stood there before', async () => {
    const context = setup();
    const id = `KR.${FROM}`;
    await context.say(QUESTION);
    await context.say('STOP', { from_user_id: id });
    context.advance(60_000);
    await context.say(QUESTION, { from: undefined, from_user_id: id });
    expect(context.stored()).toHaveLength(1);
    expect(context.guides).toHaveLength(1);
    expect(context.session(id)).toMatchObject({ status: 'closed' });
  });
  it('a chat that is open under the user ID gets no second one under the phone number', async () => {
    const context = setup();
    const id = `KR.${FROM}`;
    await context.say(QUESTION, { from: undefined, from_user_id: id });
    await context.say(QUESTION, { from_user_id: id });
    expect(context.session()).toBeUndefined();
    expect(context.guides).toHaveLength(1);
  });
  it('words about health after a "Hi" are not stored either, until the guest taps the button; then the chat goes on and ends when it would have ended', async () => {
    const context = setup();
    await context.say('Hi');
    const before = context.session();
    context.advance(5 * 60_000);
    await context.say('My mother uses a wheelchair');
    expect(context.stored().map(row => row.text)).toEqual(['Hi']);
    expect(context.guides).toHaveLength(1);
    context.advance(5 * 60_000);
    // Anything else is still stored and answered.
    await context.say(QUESTION);
    expect(context.stored().map(row => row.text)).toEqual(['Hi', QUESTION]);
    const { id, title } = (context.guides[0] as { button: { id: string; title: string } }).button;
    await context.post({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
    expect(context.stored().map(row => row.text).sort()).toEqual(['Hi', QUESTION, 'My mother uses a wheelchair'].sort());
    expect(context.session()).toMatchObject({ status: 'active', startedAtMs: before.startedAtMs, expiresAtMs: before.expiresAtMs });
    expect(String(context.session().lastStartMessageId)).toMatch(/^button:/);
    context.advance(60_000);
    await context.say('She is also diabetic');
    expect(context.stored()).toHaveLength(4);
  });
  it('the typed start message is the same consent in a chat that is open already', async () => {
    const context = setup();
    await context.say('Hi');
    context.advance(60_000);
    await context.say('COCOTRIP SUPPORT START');
    context.advance(60_000);
    await context.say('My mother uses a wheelchair');
    expect(context.stored().map(row => row.text)).toEqual(['Hi', 'My mother uses a wheelchair']);
  });
  it('our team can still answer the question from before that start message or tap', async () => {
    for (const agree of ['typed', 'tapped']) {
      const context = setup();
      await context.say('Can we change the pickup place?');
      const [path] = Object.entries(context.db.__dump() as Record<string, Record<string, unknown>>).find(([key]) => key.startsWith('external_inbox_messages/'))!;
      const answerable = () => context.db.runTransaction((tx: unknown) => createWhatsAppReplyResolver({ db: context.db, now: context.now,
        inboxConfig: readWhatsAppInboxConfig(ENV, context.now()) } as never)(tx, { channel: 'whatsapp', messageId: path.split('/')[1] }));
      expect(await answerable(), agree).toBeTruthy();
      context.advance(60_000);
      if (agree === 'typed') await context.say('COCOTRIP SUPPORT START');
      else {
        await context.say('My mother uses a wheelchair');
        const { id, title } = (context.guides[0] as { button: { id: string; title: string } }).button;
        await context.post({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
      }
      expect(String(context.session().lastStartMessageId)).not.toMatch(/^plain:/);
      context.advance(1000);
      expect(await answerable(), agree).toBeTruthy();
      FROM = String(Number(FROM) + 1);
    }
  });
  it('STOP under the user ID alone ends the chat under the phone number too; the start message opens a new one', async () => {
    const context = setup();
    const id = `KR.${FROM}`;
    await context.say(QUESTION, { from_user_id: id });
    context.advance(60_000);
    await context.say('STOP', { from: undefined, from_user_id: id });
    context.advance(60_000);
    await context.say('Hello again', { from_user_id: id });
    expect(context.stored().map(row => row.text)).toEqual([QUESTION]);
    expect(context.replies).toHaveLength(1);
    expect(context.guides).toHaveLength(1);
    context.advance(60_000);
    await context.say('COCOTRIP SUPPORT START', { from_user_id: id });
    context.advance(60_000);
    await context.say('Hello again', { from_user_id: id });
    expect(context.stored().map(row => row.text)).toEqual([QUESTION, 'Hello again']);
  });
  it('in a month that is full whoever sounds urgent still reads 119 and 112', async () => {
    const now = PLAIN_START_MS + 3_600_000;
    const context = setup({ at: now, seed: { [`whatsapp_auto_reply_counters/${counterIds('whatsapp', now)[1]}`]: { count: 800 } } });
    await context.say('There is a fire in the hotel');
    expect(context.guides).toHaveLength(1);
    expect(context.alerts).toHaveLength(1);
    await context.say(QUESTION, { from: String(Number(FROM) + 5000) });
    expect(context.guides).toHaveLength(1);
  });
  it('on a day or in a month without a reply left nobody could tell the guest what is stored: only the button', async () => {
    for (const [at, count] of [[0, 95], [1, 795]]) {
      const now = PLAIN_START_MS + 3_600_000;
      const context = setup({ at: now, seed: { [`whatsapp_auto_reply_counters/${counterIds('whatsapp', now)[at]}`]: { count } } });
      await context.say(QUESTION);
      expect(context.stored()).toEqual([]);
      expect(context.session()).toBeUndefined();
      expect(context.guides).toHaveLength(1);
      FROM = String(Number(FROM) + 1);
    }
  });
  it('an old message and a new one in one delivery: one button, no chat beside it', async () => {
    const context = setup();
    await context.post({ type: 'text', text: { body: 'How late do you drive?' }, timestamp: String((context.now() - 10 * 60_000) / 1000) }, { type: 'text', text: { body: QUESTION } });
    expect(context.stored()).toEqual([]);
    expect(context.guides).toHaveLength(1);
    expect(context.replies).toEqual([]);
  });
  it('a first message about health, a disability, a diet or a belief is not stored: only the button', async () => {
    for (const text of ['My daughter has a nut allergy, is lunch included?', 'My mother uses a wheelchair', '저는 임신 중인데 참여해도 되나요?', 'ムスリムです。お祈りの場所はありますか', '我怀孕了，可以参加吗',
      'Is there a prayer room on the tour?', 'We are Jewish and need kosher food', '할랄 식당 있나요?', '일요일에 교회 예배 보러 가고 싶어요', '清真餐厅有吗', 'I am vegan']) {
      const context = setup();
      await context.say(text);
      expect(context.stored(), text).toEqual([]);
      expect(context.session(), text).toBeUndefined();
      expect(context.guides, text).toHaveLength(1);
      expect(context.replies, text).toEqual([]);
      // The rest of the sentence comes right after it.
      await context.say('Is lunch included?');
      expect(context.stored(), text).toEqual([]);
      FROM = String(Number(FROM) + 1);
    }
  });
  it('also when it stands beside other words in one delivery', async () => {
    const context = setup();
    await context.post({ type: 'text', text: { body: 'Hi' } }, { type: 'text', text: { body: 'I have a peanut allergy' } });
    expect(context.stored()).toEqual([]);
    expect(context.guides).toHaveLength(1);
  });
  it('an urgent first message: the guest reads whom to call and the operator is told, whichever way it takes', async () => {
    const urgent = async (text: string, before: (context: ReturnType<typeof setup>) => Promise<unknown> = async () => {}) => {
      FROM = String(Number(FROM) + 1);
      const context = setup();
      await before(context);
      const [alerts, sent] = [context.alerts.length, context.guides.length + context.replies.length];
      await context.say(text);
      const words = [...context.guides.map(guide => (guide as { text: string }).text), ...context.replies].slice(sent);
      expect(words, text).toHaveLength(1);
      expect(words[0], text).toMatch(/119/);
      expect(context.alerts.length - alerts, text).toBe(1);
    };
    for (const text of ['There is a fire in the hotel', 'I lost my son, he is gone', '아이가 사라졌어요', 'My friend fell and is bleeding', 'My son has a high fever and cannot breathe', `${'We are staying at the hotel near the station. '.repeat(12)} There is a fire!`]) {
      await urgent(text);
      await urgent(text, async context => { await context.say('STOP'); context.advance(60_000); });
      await urgent(text, async context => { await context.say('My mother uses a wheelchair'); });
    }
  });
  it('an excluded number, a reaction, a notice and a type that nobody can read open nothing', async () => {
    const excluded = setup({ seed: { [`whatsapp_inbox_sessions/${sessionDocId('222', FROM)}`]: { policyVersion: 1, accountId: '222', sender: FROM, status: 'blocked',
      startedAtMs: 0, expiresAtMs: 0, updatedAtMs: PLAIN_START_MS, closedAtMs: PLAIN_START_MS, lastStartMessageId: '' } } });
    await excluded.say(QUESTION);
    expect(excluded.stored()).toEqual([]);
    expect(excluded.replies).toEqual([]);
    for (const type of ['reaction', 'system', 'something_new']) {
      const context = setup();
      await context.post({ type });
      expect(context.session(), type).toBeUndefined();
      expect(context.stored(), type).toEqual([]);
    }
  });
  it('a photo first: the kind is stored, the guest is asked for words', async () => {
    const context = setup();
    await context.post({ type: 'image' });
    expect(context.stored()).toMatchObject([{ kind: 'image', text: '' }]);
    expect(context.replies).toHaveLength(1);
    expect(context.replies[0].endsWith(AUTO_INTRO_PLAIN.en)).toBe(true);
  });
  it('with the bot off nobody could tell the guest what is stored: the start message is still needed', async () => {
    const context = setup({ flag: false });
    await context.say(QUESTION);
    expect(context.stored()).toEqual([]);
    expect(context.session()).toBeUndefined();
    expect(context.alerts).toHaveLength(1);
  });
  it('with the bot switched off in the middle words about health are still not stored', async () => {
    const context = setup();
    await context.say('Hi');
    await context.db.collection('admin_config').doc('runtime_flags').set({ whatsapp_auto_reply_enabled: false });
    context.advance(60_000);
    await context.say('My mother uses a wheelchair');
    expect(context.stored()).toHaveLength(1);
  });
  it('a message that reached us too late opens nothing, and without the word of the caller none does', () => {
    const at = PLAIN_START_MS + 60_000;
    const message = { accountId: '222', sender: FROM, providerMessageId: 'wamid.x', kind: 'text', text: QUESTION, sourceAtMs: at };
    const move = (nowMs: number, plainStart?: boolean) => transitionSupportSession(null, message, { nowMs, plainStart });
    expect(move(at + 1000, true)).toMatchObject({ changed: true, allowMessage: true });
    expect(move(at + START_FRESHNESS_MS + 1, true)).toMatchObject({ changed: false, allowMessage: false });
    expect(move(at + 1000)).toMatchObject({ changed: false, allowMessage: false });
  });
});
