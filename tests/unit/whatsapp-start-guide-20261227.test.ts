/**
 * A guest who just writes (operator's own first try, 2026-12-27 14:14, got no answer): a fixed guide with one start button goes out at once,
 * nothing is stored, and one tap brings the answer without typing the question again. Fake data only: no Meta, no model.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createWhatsAppInboxHandler } from '../../api/whatsapp-inbox-webhook.js';
import { AUTO_INTRO, AUTO_REPLY_OPEN_MS } from '../../api/_shared/whatsapp-auto-reply.js';
import { discordSafeText } from '../../api/_shared/discord-safe-text.js';
import { buildWhatsAppGuidePayload } from '../../api/_shared/whatsapp-reply-payload.js';
import { createWhatsAppGuideSender } from '../../api/_shared/whatsapp-reply-sender.js';
import { BUTTON_ID_MAX, readStartButton, startButton } from '../../api/_shared/whatsapp-start-button.js';
import { buildStartGuide, buildStartGuideAlert, GUIDE, GUIDE_ALERT, sendStartGuides } from '../../api/_shared/whatsapp-start-guide.js';
import { sessionDocId, SESSION_DURATION_MS } from '../../api/_shared/whatsapp-support-sessions.js';

const NOW = AUTO_REPLY_OPEN_MS + 5 * 3_600_000;
const SECRET = 'synthetic-app-secret-only';
const ENV: Record<string, string> = {
  VERCEL_ENV: 'production', WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
  WHATSAPP_INBOX_APP_SECRET: SECRET, WHATSAPP_INBOX_VERIFY_TOKEN: 'synthetic-verify-token-only',
  WHATSAPP_INBOX_CAPTURE_START_AT: '2026-12-20T00:00:00Z', WHATSAPP_INBOX_RETENTION_DAYS: '30', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
  WHATSAPP_REPLY_ENABLED: 'true', WHATSAPP_REPLY_SEND_ENABLED: 'true', WHATSAPP_REPLY_ACCESS_TOKEN: 'synthetic-token-only-123456',
};
const QUESTION = 'How much is airport pickup?';
type Guide = { recipient: string; providerMessageId: string; text: string; button?: { id: string; title: string }; footer?: string };
type Part = Record<string, unknown>;
let FROM = '821055550000';

function setup({ flag = true, seed = {}, result = { status: 'provider_accepted' } as unknown, notifyOk = true } = {}) {
  let clock = NOW;
  const db = createFakeFirestore({ 'admin_config/runtime_flags': { whatsapp_auto_reply_enabled: flag }, ...seed });
  const alerts: string[] = [];
  const guides: Guide[] = [];
  const replies: string[] = [];
  const prompts: string[] = [];
  const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => clock, loadDb: async () => db,
    notify: async (text: string) => { alerts.push(text); return { ok: notifyOk }; },
    autoReplyDeps: { wait: async () => {}, recordUsage: () => {},
      sendGuide: async (guide: Guide) => { guides.push(guide); if (result instanceof Error) throw result; return result; },
      send: async ({ text }: { text: string }) => { replies.push(text); return { status: 'provider_accepted', providerMessageId: 'wamid.out' }; },
      createModel: async () => ({ modelId: 'fake', generateContent: async (input: string) => { prompts.push(input);
        return { response: { candidates: [{ finishReason: 'STOP' }], text: () => 'CHECK | status=answer | lang=en | money=no | entries=CAR-8' } }; } }) } });
  let sequence = 0;
  const post = async (...parts: Part[]) => {
    clock += 2000;
    const messages = parts.map(part => ({ id: `wamid.${FROM}.${(sequence += 1)}`, from: FROM, timestamp: String((clock - 1000) / 1000), ...part }));
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '111', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: '222' }, messages } }] }] });
    const response = await handler(new Request('https://example.invalid/api/whatsapp-inbox-webhook', { method: 'POST', body: raw,
      headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } }));
    expect(response.status).toBe(200);
    return response.json();
  };
  const say = (body: string, extra: Part = {}) => post({ type: 'text', text: { body }, ...extra });
  const tap = (id: string, extra: Part = {}) => post({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } }, ...extra });
  const dump = () => db.__dump() as Record<string, Record<string, unknown>>;
  const stored = () => Object.entries(dump()).filter(([path]) => path.startsWith('external_inbox_messages/')).map(([, data]) => data);
  return { db, alerts, guides, replies, prompts, post, say, tap, dump, stored, advance: (ms: number) => { clock += ms; }, now: () => clock };
}
beforeEach(() => {
  FROM = String(Number(FROM) + 1);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('NETWORK_FORBIDDEN'); }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a first message without the start words', () => {
  it('gets one guide with one button at once; no AI reads it, nothing of it is stored, and the operator is left alone', async () => {
    const chat = setup();
    expect(await chat.say(QUESTION)).toMatchObject({ created: 0, ignored: 1 });
    expect(chat.guides).toHaveLength(1);
    expect(chat.guides[0]).toMatchObject({ recipient: FROM, button: { title: GUIDE.en.answer } });
    expect(chat.guides[0].text).toContain(GUIDE.en.carried);
    expect(chat.guides[0].text).toContain('https://cocotripkr.com/privacy');
    expect(chat.prompts).toEqual([]);
    expect(chat.alerts).toEqual([]);
    const kept = JSON.stringify(chat.dump());
    for (const secret of [QUESTION, FROM, 'wamid', chat.guides[0].button!.id]) expect(kept).not.toContain(secret);
  });
  it('is answered after one tap, without typing the question again', async () => {
    const chat = setup();
    await chat.say(QUESTION);
    expect(await chat.tap(chat.guides[0].button!.id)).toMatchObject({ created: 1 });
    expect(chat.stored()).toMatchObject([{ text: QUESTION, kind: 'text', sender: FROM }]);
    // The guide above the button has said that this is an AI, so the reply is only the answer.
    expect(chat.replies).toHaveLength(1);
    expect(chat.replies[0]).toMatch(/^Airport pickup from Incheon Airport to central Seoul .* starts at ₩/);
    expect(chat.replies[0]).not.toContain('HUMAN');
    expect(chat.prompts.join()).toContain(QUESTION);
    expect(chat.guides).toHaveLength(1);
    expect(chat.dump()[`whatsapp_inbox_sessions/${sessionDocId('222', FROM)}`]).toMatchObject({ status: 'active' });
    // The chat is open now: the next words are answered as in any other chat.
    await chat.say('And at night?');
    expect(chat.replies).toHaveLength(2);
  });
  it('is stored and answered once when Meta delivers the same tap twice', async () => {
    const chat = setup();
    await chat.say(QUESTION);
    const id = `wamid.${FROM}.tap`;
    const timestamp = String((chat.now() + 1000) / 1000);
    await chat.tap(chat.guides[0].button!.id, { id, timestamp });
    expect(await chat.tap(chat.guides[0].button!.id, { id, timestamp })).toMatchObject({ created: 0, duplicate: 1 });
    expect(chat.replies).toHaveLength(1);
    expect(chat.guides).toHaveLength(1);
  });
  it('works the same when the guest comes back after 24 hours', async () => {
    const chat = setup();
    await chat.say(QUESTION);
    await chat.tap(chat.guides[0].button!.id);
    chat.advance(SESSION_DURATION_MS + 60_000);
    await chat.say('Is the van heated?');
    expect(chat.guides).toHaveLength(2);
    expect(await chat.tap(chat.guides[1].button!.id)).toMatchObject({ created: 1 });
    expect(chat.stored().map(row => row.text)).toEqual([QUESTION, 'Is the van heated?']);
    expect(chat.replies).toHaveLength(2);
  });
  it('answers each of two taps when the guest sent a greeting and then the question', async () => {
    const chat = setup();
    await chat.say('Hi');
    await chat.say(QUESTION);
    expect(chat.guides).toHaveLength(2);
    await chat.tap(chat.guides[1].button!.id);
    await chat.tap(chat.guides[0].button!.id);
    expect(chat.stored().map(row => row.text).sort()).toEqual(['Hi', QUESTION].sort());
  });
  it('puts one message into the button, the one that the guide answers, and never the words beside it', async () => {
    const chat = setup();
    await chat.post({ type: 'text', text: { body: 'We stay at Nine Tree' } }, { type: 'text', text: { body: QUESTION }, id: 'wamid.question' }, { type: 'text', text: { body: 'thanks' } });
    expect(chat.guides).toHaveLength(1);
    expect(chat.guides[0].providerMessageId).toBe('wamid.question');
    await chat.tap(chat.guides[0].button!.id);
    expect(chat.stored().map(row => row.text)).toEqual([QUESTION]);
  });
  it('keeps out what was written in the second of the tap, before it and after it', async () => {
    const chat = setup();
    await chat.say(QUESTION);
    const timestamp = String((chat.now() + 1000) / 1000);
    const button = { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: chat.guides[0].button!.id, title: 'x' } }, timestamp };
    await chat.post(button, { type: 'text', text: { body: 'a private word' }, timestamp });
    expect(chat.stored().map(row => row.text)).toEqual([QUESTION]);
    await chat.say('And at night?');
    expect(chat.stored().map(row => row.text)).toEqual([QUESTION, 'And at night?']);
  });
  it('asks for the words once more when a photo or a very long text cannot travel in the button', async () => {
    const long = Array.from({ length: 300 }, (_, i) => String.fromCharCode(0xac00 + ((i * 7919) % 11000))).join('');
    for (const part of [{ type: 'image', image: { id: 'x' } }, { type: 'text', text: { body: long } }]) {
      const chat = setup();
      await chat.post(part);
      expect(chat.guides[0].text).toContain(GUIDE.ko.again);
      expect(chat.guides[0].button!.title).toBe(GUIDE.ko.start);
      expect(await chat.tap(chat.guides[0].button!.id)).toMatchObject({ created: 0 });
      // The tap opened the chat, and the guest hears that it is their turn.
      expect(chat.guides).toHaveLength(2);
      expect(chat.guides[1]).toMatchObject({ text: GUIDE.ko.started });
      expect(chat.guides[1].button).toBeUndefined();
      await chat.say('질문이요');
      expect(chat.replies).toHaveLength(1);
      FROM = String(Number(FROM) + 1);
    }
  });
  it('hears that the chat is open after the typed or prefilled START as well', async () => {
    const chat = setup();
    await chat.say('COCOTRIP SUPPORT START');
    expect(chat.guides).toMatchObject([{ text: GUIDE.ko.started }]);
    await chat.say(QUESTION);
    expect(chat.replies[0]).toContain(AUTO_INTRO.en);
    expect(chat.replies).toHaveLength(1);
    expect(chat.guides).toHaveLength(1);
  });
});

describe('who hears what', () => {
  it('says once that it is an AI and how to reach a person, in every language and without a robot', () => {
    for (const words of Object.values(GUIDE)) {
      expect(words.hello).toMatch(/CocoTrip.*AI/);
      expect(words.hello).toContain('HUMAN');
      expect(JSON.stringify(words)).not.toContain('🤖');
      expect(words.ended).toMatch(/119[^]*112/);
      // A second tap in an open chat moves no deadline, so no sentence promises 24 hours from now.
      expect(`${words.agree}${words.agreeAgain}`).not.toMatch(/next 24|앞으로 24|今後24|接下来24/);
    }
    expect(GUIDE.ko.hello).toContain('CocoTrip AI 상담이에요');
  });
  it('HUMAN before the tap: the guide says what the tap does, and after it a person is called', async () => {
    for (const [text, lang] of [['HUMAN', 'en'], ['담당자', 'ko'], ['担当者', 'ja'], ['人工', 'zh']] as const) {
      expect(buildStartGuide({ sender: { en: '1', ko: '82', ja: '81', zh: '86' }[lang], text }).text).toContain(GUIDE[lang].person);
      expect(GUIDE[lang].person).toMatch(/10:00/);
    }
    // The guide's own words ("사람과 말하려면"), as guests write them back.
    for (const text of ['사람과 말하고 싶어요', '담당자와 말씀 나누고 싶어요', '사람이랑 말할 수 있나요?']) expect(buildStartGuide({ sender: '82', text }).text, text).toContain(GUIDE.ko.person);
    for (const text of ['가이드가 영어로 말하나요?', '기사님께 말하면 되나요?', '세 사람과 말하고 싶은 개']) expect(buildStartGuide({ sender: '82', text }).text, text).not.toContain(GUIDE.ko.person);
    expect(buildStartGuide({ sender: '86', text: '有人？' }).text).toContain(GUIDE.zh.person);
    const chat = setup();
    await chat.say('HUMAN');
    expect(chat.alerts).toEqual([]);
    await chat.tap(chat.guides[0].button.id);
    expect(chat.alerts).toHaveLength(1);
    expect(chat.alerts[0]).toContain('사람과 이야기하고 싶어');
  });
  it('somebody hurt goes into the button before somebody who looks for the driver', async () => {
    const chat = setup();
    await chat.post({ type: 'text', text: { body: 'Where is our driver? We are at the hotel lobby' } }, { type: 'text', text: { body: 'My husband fell and is bleeding' } });
    expect(chat.guides).toHaveLength(1);
    expect(chat.guides[0].button.id).toBe(startButton('My husband fell and is bleeding').id);
  });
  it('stays silent for STOP, a reaction, an excluded contact and an open chat', async () => {
    const chat = setup();
    await chat.say('STOP');
    await chat.post({ type: 'reaction', reaction: { emoji: '👍' } });
    expect(chat.guides).toEqual([]);
    FROM = String(Number(FROM) + 1);
    const blocked = setup({ seed: { [`whatsapp_inbox_sessions/${sessionDocId('222', FROM)}`]: { policyVersion: 1, accountId: '222', sender: FROM, status: 'blocked',
      startedAtMs: 0, expiresAtMs: 0, updatedAtMs: NOW, closedAtMs: NOW, lastStartMessageId: '' } } });
    await blocked.say('private chat');
    await blocked.tap(startButton('private chat').id);
    expect(blocked.guides).toEqual([]);
    expect(blocked.alerts).toEqual([]);
    expect(blocked.stored()).toEqual([]);
  });
  it('sends nothing while the switch is off, and reports the count as before', async () => {
    const chat = setup({ flag: false });
    await chat.say(QUESTION);
    expect(chat.guides).toEqual([]);
    expect(chat.alerts.join()).toContain('받지 못한 글');
  });
  it('tells the operator what to do when it looks urgent, and the guest whom to call', async () => {
    for (const text of ['My daughter fell and is bleeding', 'There is a fire in the van', 'I am at the airport and my driver is not here']) {
      const chat = setup();
      await chat.say(text);
      expect(chat.guides[0].text).toContain('119 or 112 first');
      expect(chat.alerts, text).toEqual([buildStartGuideAlert('urgent')]);
      expect(chat.alerts.join()).not.toContain(text);
      FROM = String(Number(FROM) + 1);
    }
  });
  it.each([['is refused', { status: 'outcome_unknown' }], ['throws', new Error('x')], ['was never tried', { status: 'failed_pre_send' }]])('alerts each guest whose guide %s', async (_label, result) => {
    const chat = setup({ result });
    await chat.say(QUESTION);
    FROM = String(Number(FROM) + 1);
    await chat.say(QUESTION); // another guest right after: not held back
    expect(chat.alerts).toEqual([buildStartGuideAlert('unsent'), buildStartGuideAlert('unsent')]);
  });
  it('an urgent message is heard although the guest has just written four times without a tap', async () => {
    const chat = setup();
    for (const text of ['Hi', 'Hello?', 'Anyone?', 'Hello']) await chat.say(text);
    expect(chat.alerts).toEqual([]);
    for (let i = 0; i < 4; i += 1) await chat.say(`Where is my driver? ${i}`);
    // Two more for something urgent, and then only the operator hears of it: one guest must not use up the guides of the others.
    expect(chat.guides).toHaveLength(6);
    expect(chat.guides[4].text).toContain('119 or 112 first');
    expect(chat.alerts).toEqual(['urgent', 'urgent', 'urgentAgain', 'urgentAgain'].map(buildStartGuideAlert));
  });
  it('and although the day is full: no guide, but the operator hears of it', async () => {
    const day = new Date(NOW + 9 * 3_600_000).toISOString().slice(0, 10);
    const nearly = setup({ seed: { [`whatsapp_auto_reply_counters/start-day-${day}`]: { count: 60 } } });
    await nearly.say('There is a fire in the van'); // the last 20 are kept for this
    expect(nearly.alerts).toEqual([buildStartGuideAlert('urgent')]);
    FROM = String(Number(FROM) + 1);
    const chat = setup({ seed: { [`whatsapp_auto_reply_counters/start-day-${day}`]: { count: 80 } } });
    await chat.say('There is a fire in the van');
    expect(chat.guides).toEqual([]);
    expect(chat.alerts).toEqual([buildStartGuideAlert('urgentUnsent')]);
  });
  it('one message that Meta delivers twice gets one guide', async () => {
    const chat = setup();
    const again = { id: `wamid.${FROM}.same`, timestamp: String((chat.now() + 1000) / 1000) };
    await chat.say(QUESTION, again);
    await chat.say(QUESTION, again);
    expect(chat.guides).toHaveLength(1);
    const kept = JSON.stringify(chat.dump()['whatsapp_auto_reply_counters/start-guided']);
    for (const secret of [again.id, FROM, QUESTION]) expect(kept).not.toContain(secret);
    // Delivered once more beside a new message: only the new one is answered.
    await chat.post({ type: 'text', text: { body: `${QUESTION} And how long does it take to Hongdae?` }, ...again }, { type: 'text', text: { body: 'Is it heated?' } });
    expect(readStartButton({ type: 'interactive', interactive: { type: 'button_reply', button_reply: chat.guides[1].button } })).toEqual({ text: 'Is it heated?' });
  });
  it('also when another instance gets it: two that start together send one guide, and the hash is gone after an hour', async () => {
    const { db } = setup();
    vi.resetModules();
    const other = await import('../../api/_shared/whatsapp-start-guide.js');
    const sent: string[] = [];
    const message = { channel: 'whatsapp', accountId: '222', sender: FROM, providerMessageId: 'wamid.twice', kind: 'text', text: QUESTION, sourceAtMs: NOW };
    const input = (at: number, ...unstarted: object[]) => ({ db, unstarted, started: [], now: () => at, notify: async () => ({ ok: true }), send: async (guide: Guide) => { sent.push(guide.text); return { status: 'provider_accepted' }; } });
    await sendStartGuides(input(NOW + 1000, message) as never);
    await other.sendStartGuides(input(NOW + 2000, message) as never);
    expect(sent).toHaveLength(1);
    await sendStartGuides(input(NOW + 3_700_000, { ...message, providerMessageId: 'wamid.later', sourceAtMs: NOW + 3_699_000 }) as never);
    const { seen } = (db.__dump() as Record<string, { seen: object }>)['whatsapp_auto_reply_counters/start-guided'];
    expect(Object.keys(seen)).toHaveLength(1);
  });
  it('words and STOP in one delivery: the guest has ended it, so no guide; something urgent hears whom to call, without a button', async () => {
    for (const [text, guides] of [[QUESTION, 0], ['There is a fire in the van', 1], ['Where is my driver?', 1]] as const) {
      const chat = setup();
      const timestamp = String((chat.now() + 1000) / 1000);
      await chat.post({ type: 'text', text: { body: text }, timestamp }, { type: 'text', text: { body: 'STOP' }, timestamp });
      expect(chat.guides, text).toHaveLength(guides);
      if (guides) {
        expect(chat.guides[0]).toMatchObject({ text: GUIDE.en.ended });
        expect(chat.guides[0].button).toBeUndefined();
        expect(chat.alerts).toEqual([buildStartGuideAlert('urgentEnded')]);
      }
      expect(chat.stored()).toEqual([]);
      FROM = String(Number(FROM) + 1);
    }
  });
  it('words from before a STOP get no guide when they arrive after it, and never travel in the button of a later question', async () => {
    const chat = setup();
    const before = String(chat.now() / 1000);
    await chat.say('STOP');
    await chat.say(QUESTION, { timestamp: before });
    expect(chat.guides).toEqual([]);
    chat.advance(60_000);
    const at = (seconds: number) => String((chat.now() - seconds * 1000) / 1000);
    await chat.post({ type: 'text', text: { body: 'a very long old question of the guest' }, timestamp: at(9) }, { type: 'text', text: { body: 'STOP' }, timestamp: at(6) }, { type: 'text', text: { body: 'New one?' }, timestamp: at(3) });
    expect(chat.guides).toHaveLength(1);
    expect(readStartButton({ type: 'interactive', interactive: { type: 'button_reply', button_reply: chat.guides[0].button } })).toEqual({ text: 'New one?' });
  });
  it('"Hi" and "HUMAN" in one delivery: after the tap a person is asked for, no AI picks an answer, and the bot stays silent from then on', async () => {
    const chat = setup();
    await chat.post({ type: 'text', text: { body: 'Hi' } }, { type: 'text', text: { body: 'HUMAN' } });
    await chat.tap(chat.guides[0].button!.id);
    expect(chat.prompts).toEqual([]);
    expect(chat.alerts).toHaveLength(1);
    expect(chat.alerts[0]).toContain('사람과 이야기하고 싶어 합니다');
    expect(chat.replies).toHaveLength(1);
    await chat.say(QUESTION);
    expect(chat.replies).toHaveLength(1);
    expect(chat.prompts).toEqual([]);
  });
  it('does not talk to another machine for ever, and stops at the day limit with an alert', async () => {
    const chat = setup();
    for (let i = 0; i < 8; i += 1) await chat.say(`auto ${i}`);
    expect(chat.guides).toHaveLength(4);
    expect(chat.alerts).toEqual([]);
    FROM = String(Number(FROM) + 1);
    const day = new Date(NOW + 9 * 3_600_000).toISOString().slice(0, 10);
    const full = setup({ seed: { [`whatsapp_auto_reply_counters/start-day-${day}`]: { count: 60 } } });
    await full.say(QUESTION);
    expect(full.guides).toEqual([]);
    expect(full.alerts).toEqual([buildStartGuideAlert('unsent')]);
  });
  it('keeps the alerts whole on Discord', () => {
    for (const kind of Object.keys(GUIDE_ALERT)) {
      const copy = discordSafeText(`<b>[운영자 알림 · WhatsApp 새 문의]</b>\n${buildStartGuideAlert(kind)}`).replaceAll('글:', '글');
      for (const line of buildStartGuideAlert(kind).split('\n')) expect(copy).toContain(line);
    }
  });
});

describe('the button', () => {
  const tapOf = (id: string) => readStartButton({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id } } });
  it.each([QUESTION, '안녕하세요, 12월 30일 오후 3시에 인천공항에서 명동 호텔까지 어른 4명, 짐 5개인데 픽업 가능한가요? 가격도 알려 주세요.',
    '1月3日に仁川空港から明洞まで大人2名と子ども1名でお願いしたいのですが、料金はいくらですか？', '你好，请问从仁川机场到明洞的接机多少钱？我们有四个人和五件行李。',
    'We land at Incheon on Jan 3 at 11 pm with 4 adults, 2 kids and 7 suitcases. Can you pick us up and take us to a hotel in Myeongdong, and is there an extra charge at night? Thank you so much!', '👋 hi\nhow much?'])(
    'brings the question back whole: %s', text => {
      const { id, carried } = startButton(text);
      expect(carried).toBe(true);
      expect(id.length).toBeLessThanOrEqual(BUTTON_ID_MAX);
      expect(tapOf(id)).toEqual({ text });
    });
  it('ignores other buttons, and opens a chat without a question for a broken or forged one', () => {
    expect(tapOf('change-button')).toBeNull();
    expect(readStartButton({ type: 'text', text: { body: startButton('x').id } })).toBeNull();
    for (const id of ['ct-start.0', 'ct-start.b.AAAA', 'ct-start.u.____', `ct-start.u.${Buffer.from('STOP').toString('base64url')}`, 'ct-start.z.QQ']) expect(tapOf(id)).toEqual({ text: '' });
    expect(tapOf(`ct-start.u.${'Q'.repeat(300)}`)).toBeNull();
  });
  it('fits every limit of Meta in every language', () => {
    for (const [text, sender] of [['Help, there is a fire', '14155550000'], ['불이 났어요 도와주세요', '821000000000'], ['火事です。助けて', '819000000000'], ['着火了，救命', '8613000000000'], ['', '819000000000'], ['', 'TW.123']]) {
      const guide = buildStartGuide({ sender, text });
      expect(guide.urgent, text).toBe(Boolean(text));
      const payload = buildWhatsAppGuidePayload({ recipient: sender, providerMessageId: 'wamid.x', ...guide });
      expect(payload).toMatchObject({ type: 'interactive', context: { message_id: 'wamid.x' }, interactive: { type: 'button', action: { buttons: [{ type: 'reply', reply: { id: guide.button.id } }] } } });
      expect(payload).not.toHaveProperty('text');
    }
  });
  it('goes to Meta once, and only while sending is on', async () => {
    const guide = { recipient: '821000000000', providerMessageId: 'wamid.x', ...buildStartGuide({ sender: '821000000000', text: QUESTION }) };
    const fetchImpl = vi.fn(async () => Response.json({ messaging_product: 'whatsapp', contacts: [{ input: '821000000000', wa_id: '821000000000' }], messages: [{ id: 'wamid.y' }] }));
    expect(await createWhatsAppGuideSender({ env: ENV, fetchImpl: fetchImpl as never, now: () => NOW })(guide)).toMatchObject({ status: 'provider_accepted' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await createWhatsAppGuideSender({ env: { ...ENV, WHATSAPP_REPLY_SEND_ENABLED: 'false' }, fetchImpl: fetchImpl as never, now: () => NOW })(guide)).toEqual({ status: 'failed_pre_send', preSendVerified: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
