/**
 * Automatic replies to the company mailbox (operator 2026-12-26). A synthetic Gmail: the real sweep stores the mail, the real code answers it.
 * No network, no model, no database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { AUTO_CHANNELS, alertStuckAutoReplies, buildAutoReplyAlert, channelOpen, clearUnsentReplies, readAutoReply } from '../../api/_shared/auto-reply-center.js';
import { EMAIL_HELLO, EMAIL_NOTICE, guestQuestion, mailText, refusedByMail, senderProven } from '../../api/_shared/email-auto-reply.js';
import { answerNewMailsTask, companyGmailInboxSweepsTask } from '../../api/_crons/company-gmail-inbox-sweep.js';
import { externalInboxEventAllowed } from '../../api/_crons/owner-notification-sweep.js';
import { loadExternalInboxDetail, externalInboxConfigs } from '../../api/_shared/adminExternalInboxRead.js';
import { listManualGaps } from '../../api/_shared/manual-gaps.js';
import { isOwnName, mayNameSomebody } from '../../api/_shared/guest-names.js';
import { discordSafeText } from '../../api/_shared/discord-safe-text.js';
import { externalInboxReplyDocId } from '../../api/_shared/external-inbox-reply-workflow.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';
import { RUNTIME_FLAG_KEYS } from '../../api/_shared/runtime-flags.js';

const NOW = Date.parse('2027-02-03T03:00:00.000Z');
const US = 'cocotripkr@gmail.com';
const GUEST = 'grace.park@gmail.com';
const ENV: Record<string, string> = {
  VERCEL_ENV: 'production', COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: US, COMPANY_GMAIL_INBOX_CLIENT_ID: 'i', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 's',
  COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'r', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2027-01-01T00:00:00.000Z', COMPANY_GMAIL_INBOX_RETENTION_DAYS: '30',
  COMPANY_GMAIL_REPLY_ENABLED: 'true', COMPANY_GMAIL_REPLY_SEND_ENABLED: 'true', COMPANY_GMAIL_REPLY_EMAIL: US, COMPANY_GMAIL_REPLY_CLIENT_ID: 'id',
  COMPANY_GMAIL_REPLY_CLIENT_SECRET: 'secret', COMPANY_GMAIL_REPLY_REFRESH_TOKEN: 'refresh',
};
const byId = new Map(loadChatEntries().map(item => [item.id, item]));
const pick = (status: string, lang: string, ids: string, money = 'no') => `CHECK | status=${status} | lang=${lang} | money=${money} | entries=${ids}`;
const proven = (domain: string, result = 'pass') => `mx.google.com; dkim=pass header.i=@${domain} header.s=x; spf=pass smtp.mailfrom=x@${domain}; dmarc=${result} (p=NONE sp=QUARANTINE dis=NONE) header.from=${domain}`;

type Mail = { from?: string; to?: string; subject?: string; body?: string; html?: string; headers?: [string, string][]; labels?: string[]; auth?: string; attachment?: boolean; parts?: unknown[]; agoMs?: number; snippet?: string };
type Options = { env?: Record<string, string>; flags?: Record<string, boolean>; model?: string | Error; sendStatus?: number; onModel?: (box: ReturnType<typeof mailbox>) => void; alertOk?: boolean; at?: number };

function mailbox(clock: () => number) {
  const mails: { id: string; threadId: string; payload: unknown; labelIds: string[]; internalDate: string; snippet: string }[] = [];
  const sent: { raw: string; threadId: string }[] = [];
  let sequence = 0;
  return { mails, sent, add: ({ from = `Grace Park <${GUEST}>`, to = US, subject = 'Question about the van', body = 'Is there WiFi in the van?', html, headers = [], labels = ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'], auth, attachment, parts, agoMs = 60_000, snippet }: Mail = {}, threadId = '') => {
    sequence += 1;
    const id = `mail${sequence}`;
    const domain = /@([^>\s]+)/.exec(from)?.[1] || '';
    const part = html ? { mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } } : { mimeType: 'text/plain', body: { data: Buffer.from(body).toString('base64url') } };
    mails.push({ id, threadId: threadId || `thread${sequence}`, labelIds: labels, internalDate: String(clock() - agoMs), snippet: snippet || body.replace(/\s+/g, ' ').slice(0, 180), payload: {
      mimeType: 'multipart/mixed', headers: [['Authentication-Results', auth || proven(domain)], ['From', from], ['To', to], ['Subject', subject], ['Message-ID', `<${id}@example.invalid>`], ...headers].map(([name, value]) => ({ name, value })),
      parts: parts || [part, ...(attachment ? [{ mimeType: 'application/pdf', filename: 'a.pdf', body: { attachmentId: 'x' } }] : [])] } });
    return id;
  } };
}

function setup({ env = ENV, flags = { email_auto_reply_enabled: true }, model = pick('answer', 'en', 'CAR-8'), sendStatus = 200, onModel, alertOk = true, at = NOW }: Options = {}) {
  let clock = at;
  const now = () => clock;
  const box = mailbox(now);
  const db = createFakeFirestore({ 'admin_config/runtime_flags': flags });
  const calls: string[] = [];
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-length': String(Buffer.byteLength(JSON.stringify(value))) } });
  const fetchImpl = vi.fn(async (input: string, init?: { body?: string }) => {
    const url = new URL(input);
    const path = url.pathname.replace('/gmail/v1/users/me/', '');
    calls.push(path);
    if (url.hostname === 'oauth2.googleapis.com') return reply({ access_token: 'token', token_type: 'Bearer', expires_in: 3600,
      scope: String(init?.body).includes('client_id=id') ? 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.metadata' : 'https://www.googleapis.com/auth/gmail.readonly' });
    if (path === 'profile') return reply({ emailAddress: US, historyId: '10' });
    if (path === 'messages') return reply({ messages: box.mails.map(({ id }) => ({ id })), resultSizeEstimate: box.mails.length });
    if (path === 'history') return reply({ history: [{ id: '11', messagesAdded: box.mails.map(({ id, labelIds }) => ({ message: { id, labelIds } })) }], historyId: '12' });
    if (path === 'messages/send') {
      box.sent.push(JSON.parse(String(init?.body)));
      return reply({ id: `sent${box.sent.length}`, threadId: JSON.parse(String(init?.body)).threadId }, sendStatus);
    }
    if (path.startsWith('threads/')) return reply({ messages: box.mails.filter(mail => mail.threadId === path.slice(8)).map(({ id }) => ({ id })) });
    const mail = box.mails.find(item => `messages/${item.id}` === path);
    return mail ? reply(mail) : reply({}, 404);
  });
  const prompts: string[] = [];
  const translations: string[] = [];
  const alerts: string[] = [];
  const createModel = vi.fn(async (config: { systemInstruction: string }) => ({ modelId: 'fake', generateContent: async (input: string) => {
    if (config.systemInstruction.startsWith('You translate')) { translations.push(input); return { response: { candidates: [{ finishReason: 'STOP' }], text: () => '번역된 질문' } }; }
    prompts.push(input);
    onModel?.(box);
    if (model instanceof Error) throw model;
    return { response: { candidates: [{ finishReason: 'STOP' }], text: () => model } };
  } }));
  const answer = () => answerNewMailsTask({ env, now, startedAtMs: clock, loadDb: async () => db, fetchImpl, createModel,
    alert: async (reason: string, options: { count: number; channel: string }) => { alerts.push(buildAutoReplyAlert({ reason, ...options, deadline: '', adminUrl: 'https://cocotripkr.com/admin/ai-center' })); return alertOk; } } as never);
  const sweep = () => companyGmailInboxSweepsTask({ env, now, fetchImpl, loadServices: async () => ({ db }) } as never);
  const run = async () => { await sweep(); clock += 3000; return answer(); };
  const rows = () => Object.entries(db.__dump() as Record<string, Record<string, unknown>>).filter(([path]) => path.startsWith('whatsapp_auto_replies/')).map(([path, data]) => ({ id: path.split('/')[1], ...data } as Record<string, unknown> & { id: string }));
  const decoded = () => box.sent.map(item => Buffer.from(item.raw, 'base64url').toString('utf8'));
  const text = (raw: string) => { const [head, ...rest] = raw.split('\r\n\r\n'); const body = rest.join('\r\n\r\n');
    return (/quoted-printable/i.test(head) ? Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8')
      : /base64/i.test(head) ? Buffer.from(body, 'base64').toString('utf8') : body).replace(/\r\n/g, '\n').trim(); };
  return { db, box, calls, run, sweep, answer, rows, prompts, translations, alerts, createModel, decoded, text, now, advance: (ms: number) => { clock += ms; }, configs: () => externalInboxConfigs(env, clock) };
}

let openDate = '';
const openDates = Object.values(AUTO_CHANNELS).map(channel => channel.openDate);
beforeEach(() => { openDate = AUTO_CHANNELS.email.openDate; AUTO_CHANNELS.email.openDate = '2027-02-01'; });
afterEach(() => { Object.values(AUTO_CHANNELS).forEach((channel, index) => { channel.openDate = openDates[index]; }); vi.restoreAllMocks(); });

describe('closed until every gate is open', () => {
  it('the privacy policy names no day yet, so even with the switch on nothing is read or sent', async () => {
    AUTO_CHANNELS.email.openDate = openDate;
    expect(openDate).toBe('');
    const context = setup();
    context.box.add();
    expect(await context.run()).toEqual({ code: 'CLOSED' });
    expect(context.box.sent).toEqual([]);
    expect(context.rows()).toEqual([]);
    expect(context.createModel).not.toHaveBeenCalled();
  });
  it.each([
    ['the switch is off', { flags: {} }], ['everything is paused', { flags: { email_auto_reply_enabled: true, auto_reply_paused: true } }],
    ['sending is not allowed by the settings', { env: { ...ENV, COMPANY_GMAIL_REPLY_SEND_ENABLED: 'false' } }], ['not production', { env: { ...ENV, VERCEL_ENV: 'preview' } }],
  ])('%s', async (_, options) => {
    const context = setup(options);
    context.box.add();
    expect(await context.run()).toEqual({ code: 'CLOSED' });
    expect(context.box.sent).toEqual([]);
    expect(context.createModel).not.toHaveBeenCalled();
  });
  it('both switches are off by default, and the pause stops every channel at once', async () => {
    expect(RUNTIME_FLAG_KEYS.email_auto_reply_enabled.default).toBe(false);
    expect(RUNTIME_FLAG_KEYS.auto_reply_paused.default).toBe(false);
    for (const channel of Object.values(AUTO_CHANNELS)) channel.openDate = channel.openDate || '2027-02-01';
    for (const [channel, { flag }] of Object.entries(AUTO_CHANNELS)) {
      expect(RUNTIME_FLAG_KEYS[flag as keyof typeof RUNTIME_FLAG_KEYS].default).toBe(false);
      expect(await channelOpen(createFakeFirestore({ 'admin_config/runtime_flags': { [flag]: true } }), channel, NOW)).toBe(true);
      expect(await channelOpen(createFakeFirestore({ 'admin_config/runtime_flags': { [flag]: true, auto_reply_paused: true } }), channel, NOW)).toBe(false);
    }
  });
});

describe('a first question that the manual answers', () => {
  it('is answered in the same conversation, word for word from the manual, marked as automatic', async () => {
    const context = setup();
    context.box.add({ body: 'Hi CocoTrip team,\n\nIs there WiFi in the van?\n\nBest regards,\nGrace Park' });
    expect(await context.run()).toEqual({ code: 'DONE', taken: 1, sent: 1 });
    const [raw] = context.decoded();
    expect(context.box.sent[0].threadId).toBe('thread1');
    expect(raw).toMatch(/^To: grace\.park@gmail\.com\r$/m);
    expect(raw).toMatch(/^In-Reply-To: <mail1@example\.invalid>\r$/m);
    expect(raw).toMatch(/^Auto-Submitted: auto-replied\r$/m);
    expect(raw).toMatch(/^X-Auto-Response-Suppress: All\r$/m);
    expect(raw).not.toMatch(/^(?:cc|bcc):/im);
    expect(context.text(raw)).toBe(`${EMAIL_HELLO.en}\n\n${EMAIL_NOTICE.en}\n\n${byId.get('CAR-8')?.en}\n\nCocoTrip`);
    // The AI sees the question, not the name under it.
    expect(context.prompts[0]).toContain('Is there WiFi in the van?');
    expect(context.prompts[0]).not.toMatch(/Grace|gmail/);
  });
  it('shows the operator the question and the answer in Korean, and does not ring for it', async () => {
    const context = setup();
    context.box.add();
    await context.run();
    const [row] = context.rows();
    expect(row).toMatchObject({ channel: 'email', status: 'sent', needsStaff: false, entries: ['CAR-8'], textKo: mailText(byId.get('CAR-8')?.ko || '', 'ko') });
    expect(JSON.stringify(row)).not.toMatch(/grace|WiFi in the van\?/i);
    const detail = await loadExternalInboxDetail({ db: context.db, id: row.id, configs: context.configs(), nowMs: context.now() });
    expect(detail).toMatchObject({ channel: 'email', textKo: '번역된 질문', autoReply: { status: 'sent', textKo: row.textKo } });
    const source = (await context.db.collection('external_inbox_messages').doc(row.id).get()).data();
    expect(await externalInboxEventAllowed(context.db, row.id, source, context.now(), context.configs())).toBe(false);
    expect(await readAutoReply(context.db, row.id)).toMatchObject({ status: 'sent' });
  });
  it('one answer for one mail, however often the sweep runs', async () => {
    const context = setup();
    context.box.add();
    await context.run();
    context.advance(300_000);
    await Promise.all([context.answer(), context.answer()]);
    expect(context.box.sent).toHaveLength(1);
  });
  it('answers a German company-free mailbox and an HTML mail alike', async () => {
    const context = setup();
    context.box.add({ from: 'Jo <jo@web.de>', html: '<div>Is there WiFi in the van?</div>' });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
  });
});

describe('mails that the bot leaves to a person', () => {
  const leaves = async (mail: Mail, reason: string | null, options: Options = {}) => {
    const context = setup(options);
    context.box.add(mail);
    await context.run();
    expect(context.box.sent).toEqual([]);
    const rows = context.rows();
    if (reason === null) expect(rows).toEqual([]);
    else expect(rows).toMatchObject([{ status: 'handed', needsStaff: true, reason, text: '' }]);
    // The operator hears about it. Our own mail is the one exception: it only stays in the app list (mail-sort.js).
    for (const path of Object.keys(context.db.__dump()).filter(key => key.startsWith('external_inbox_messages/'))) {
      const id = path.split('/')[1];
      expect(await externalInboxEventAllowed(context.db, id, (await context.db.collection('external_inbox_messages').doc(id).get()).data(), context.now(), context.configs())).toBe(mail.from !== `CocoTrip <${US}>`);
    }
    return context;
  };
  it.each<[string, Mail, string | null]>([
    ['an automatic reply', { headers: [['Auto-Submitted', 'auto-replied']] }, null],
    ['a mailing list', { headers: [['List-Unsubscribe', '<mailto:x@example.invalid>']] }, null],
    ['a no-reply address', { from: 'x <no-reply@gmail.com>' }, null],
    ['a company address: agencies, partners and booking sites', { from: 'Kim <kim@hanatour.example>' }, null],
    ['a reply to one of our mails', { subject: 'Re: Your booking' }, null],
    ['a Japanese or Chinese reply mark', { subject: '回复: 包车' }, null],
    ['a former mail in the headers', { headers: [['References', '<old@example.invalid>']] }, null],
    ['an old mail', { agoMs: 31 * 60_000 }, null],
    ['another Reply-To', { headers: [['Reply-To', 'boss@gmail.com']] }, 'OTHER_REPLY_ADDRESS'],
    ['a sender Gmail could not prove', { auth: proven('gmail.com', 'fail') }, 'SENDER_NOT_PROVEN'],
    ['a verdict about another domain', { auth: proven('evil.example') }, 'SENDER_NOT_PROVEN'],
    ['a verdict that Gmail did not write', { auth: proven('gmail.com').replace('mx.google.com', 'mail.example') }, 'SENDER_NOT_PROVEN'],
    ['spam', { labels: ['INBOX', 'SPAM'] }, 'NOT_GUEST_MAIL'],
    ['promotions', { labels: ['INBOX', 'CATEGORY_PROMOTIONS'] }, 'NOT_GUEST_MAIL'],
    ['a bulk sender', { headers: [['Feedback-ID', 'a:b:c']] }, 'AUTOMATIC_OR_UNCLEAR'],
    ['an empty return path', { headers: [['Return-Path', '<>']] }, 'AUTOMATIC_OR_UNCLEAR'],
    ['somebody in copy', { headers: [['Cc', 'friend@gmail.com']] }, 'MORE_RECIPIENTS'],
    ['a mail that was not written to us', { to: 'undisclosed-recipients:;' }, 'MORE_RECIPIENTS'],
    ['a forwarded mail below', { body: 'Is WiFi included?\n\n---------- Forwarded message ----------\nFrom: x' }, 'CONVERSATION'],
    ['an attachment', { attachment: true }, 'ATTACHMENT'],
    ['a long mail', { body: 'Is there WiFi in the van? '.repeat(60) }, 'TEXT_TOO_LONG_OR_EMPTY'],
    ['a travel agency on a private address', { body: 'We are a travel agency. Is there WiFi in the van?' }, 'BUSINESS'],
    ['an offer', { subject: 'SEO for your site', body: 'Can we help you?' }, 'BUSINESS'],
    ['a job title in the signature', { body: 'Is there WiFi in the van?\n\n-- \nJo, Sales, Our company' }, 'BUSINESS'],
    ['a Korean partner', { body: '안녕하세요 제휴 문의드립니다. 차에 와이파이가 있나요?' }, 'BUSINESS'],
    ['health', { body: 'My mother uses a wheelchair. Is there WiFi in the van?' }, 'PERSONAL'],
    ['a diet in everyday words', { body: 'My son cannot drink milk. Is there WiFi in the van?' }, 'PERSONAL'],
    ['a diet in Korean', { body: '고기는 빼 주세요. 차에 와이파이가 있나요?' }, 'PERSONAL'],
    ['a diet in Japanese', { body: '昼食は肉抜きでお願いします。車内にWiFiはありますか？' }, 'PERSONAL'],
    ['a diet in Chinese', { body: '午餐不要肉。车上有WiFi吗？' }, 'PERSONAL'],
    ['a diet in two places', { subject: 'Lunch', body: 'Only vegetables for my wife. Is there WiFi in the van?' }, 'PERSONAL'],
    ['a diet, below the closing', { body: 'Is there WiFi in the van?\n\nThanks\nI am vegan' }, 'PERSONAL'],
    ['a person asked for', { body: 'I want to talk to a person.' }, 'PERSON_ASKED'],
    ['a way to reach the guest', { body: 'Is there WiFi in the van? My WhatsApp is 123456789' }, 'NOT_FOR_AI'],
    ['a name the bot does not know', { body: 'Is there WiFi in the van? Qwertina asked me.' }, 'NOT_FOR_AI'],
    ['cancelling beside the greeting, another question below', { body: 'Hi, please cancel my tour.\nIs there WiFi in the van?' }, 'CHANGE_ASKED'],
    ['cancelling beside a Korean greeting', { body: '안녕하세요. 예약 취소 부탁드립니다.\n차에 와이파이가 있나요?' }, 'CHANGE_ASKED'],
    ['a refund where a name would stand', { body: '차에 와이파이가 있나요?\n감사합니다.\n환불요청' }, 'CHANGE_ASKED'],
    ['cancelling in Chinese where a name would stand', { body: '车上有WiFi吗？\n谢谢\n取消预订' }, 'CHANGE_ASKED'],
    ['cancelling below the signature mark', { body: 'Is there WiFi in the van?\n-- \nPlease cancel my booking' }, 'CHANGE_ASKED'],
    ['a Japanese name under the question that the mailbox does not show', { from: `G <${GUEST}>`, body: '車内にWiFiはありますか？\n山田太郎' }, 'NOT_FOR_AI'],
    ['a guest who gives a name in Korean', { from: `G <${GUEST}>`, body: '저는 김하나입니다. 차에 와이파이가 있나요?' }, 'NOT_FOR_AI'],
    ['the name of the mailbox inside a sentence', { from: `王小明 <${GUEST}>`, body: '王小明想知道车上有没有WiFi' }, 'NOT_FOR_AI'],
    ['a second text: the wheelchair stands there', { parts: ['Is there WiFi in the van?', 'My mother uses a wheelchair.'].map(value => ({ mimeType: 'text/plain', body: { data: Buffer.from(value).toString('base64url') } })) }, 'UNCLEAR_PARTS'],
    ['an attachment without a file name', { parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('Is there WiFi in the van?').toString('base64url') } }, { mimeType: 'image/png', body: { attachmentId: 'x' } }] }, 'UNCLEAR_PARTS'],
    ['a text that is marked as an attachment', { parts: [{ mimeType: 'text/plain', headers: [{ name: 'Content-Disposition', value: 'attachment' }], body: { data: Buffer.from('Is there WiFi in the van?').toString('base64url') } }] }, 'UNCLEAR_PARTS'],
    ['the HTML says more than the plain text', { parts: [{ mimeType: 'multipart/alternative', parts: [['text/plain', 'Is there WiFi in the van?'], ['text/html', '<p>Is there WiFi in the van?</p><p>My son has an allergy</p>']].map(([mimeType, value]) => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })) }] }, 'PERSONAL'],
    ['the HTML asks one more thing', { parts: [{ mimeType: 'multipart/alternative', parts: [['text/plain', 'Is there WiFi in the van?'], ['text/html', '<p>Is there WiFi in the van?</p><p>Can you pick us up at the airport too?</p>']].map(([mimeType, value]) => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })) }] }, 'UNCLEAR_PARTS'],
    ['one more question under the signature mark', { body: 'Is there WiFi in the van?\n--\nCan you pick us up at the airport too?' }, 'MORE_BELOW'],
    ['an account with the own name in it under the signature mark', { from: `Grace Park <${GUEST}>`, body: 'Is there WiFi in the van?\n-- \n@grace_park' }, 'MORE_BELOW'],
    ['an account that is written just like the name of the mailbox', { from: `G.Park <${GUEST}>`, body: 'Is there WiFi in the van?\n-- \ng.park' }, 'MORE_BELOW'],
    ['the same one under the closing', { from: `Grace.Park <${GUEST}>`, body: 'Is there WiFi in the van?\n\nThanks\ngrace.park' }, 'NOT_FOR_AI'],
    ['the same account under the closing', { from: `Grace Park <${GUEST}>`, body: 'Is there WiFi in the van?\n\nThanks\n@grace_park' }, 'NOT_FOR_AI'],
    ['a guest who gives a name after the greeting', { from: `G <${GUEST}>`, body: '안녕하세요, 김하나입니다.\n차에 와이파이가 있나요?' }, 'NOT_FOR_AI'],
    ['a number under the signature mark', { body: 'Is there WiFi in the van?\n-- \nGrace Park\nMy WhatsApp is 123456789' }, 'MORE_BELOW'],
    ['the HTML holds a former mail', { parts: [{ mimeType: 'multipart/alternative', parts: [['text/plain', 'Is there WiFi in the van?'], ['text/html', '<p>Is there WiFi in the van?</p><blockquote>old</blockquote>']].map(([mimeType, value]) => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })) }] }, 'CONVERSATION'],
    ['a Reply-To that cannot be read', { headers: [['Reply-To', 'somebody else']] }, null],
    ['our own address', { from: `CocoTrip <${US}>` }, null],
  ])('%s', async (_, mail, reason) => {
    const context = await leaves(mail, reason);
    expect(context.createModel).not.toHaveBeenCalled();
  });
  it.each([
    ['a half answer', pick('partial', 'en', 'CAR-8')], ['no entry', pick('handoff', 'en', 'none')], ['a price or a booking', pick('answer', 'en', 'QUOTE-1')],
    ['cancelling', pick('answer', 'en', 'CXL-1')], ['money', pick('answer', 'en', 'CAR-8', 'yes')], ['an answer that needs our team', pick('answer', 'en', 'CAR-6')],
    ['only a greeting', pick('hello', 'en', 'none')], ['only thanks', pick('thanks', 'en', 'none')], ['a line that is no choice', 'Sure! Yes, there is WiFi.'], ['an entry that does not exist', pick('answer', 'en', 'CAR-999')],
  ])('the manual does not settle all of it: %s', async (_, model) => { await leaves({}, 'NOT_CERTAIN', { model }); });
  it('the model fails', async () => { await leaves({}, 'NOT_CERTAIN', { model: new Error('x') }); });
  it('a mail with a plain and an HTML text that say the same is one text', async () => {
    const context = setup();
    context.box.add({ parts: [{ mimeType: 'multipart/alternative', parts: [['text/plain', 'Is there WiFi in the van?'], ['text/html', '<p>Is there WiFi in the van?</p>']].map(([mimeType, value]) => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })) }] });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
  });
  it('a mail written before the day the policy names is read by no AI, also when the switch goes on right after midnight', async () => {
    const day = '2027-02-03';
    AUTO_CHANNELS.email.openDate = day;
    const context = setup({ at: Date.parse(`${day}T00:01:00+09:00`) });
    context.box.add({ agoMs: 3 * 60_000 });
    context.box.add({ from: 'Jo <jo@web.de>', agoMs: 30_000 });
    expect(await context.run()).toEqual({ code: 'DONE', taken: 1, sent: 1 });
    expect(context.decoded()[0]).toMatch(/^To: jo@web\.de\r$/m);
    expect(context.prompts).toHaveLength(1);
  });
  it('the messages of other channels do not push a mail out', async () => {
    const context = setup();
    for (let index = 0; index < 120; index += 1) await context.db.collection('external_inbox_messages').doc(`other${String(index).padStart(3, '0')}`).set({ channel: 'whatsapp', receivedAtMs: context.now() - 60_000 });
    context.box.add();
    await context.run();
    expect(context.box.sent).toHaveLength(1);
  });
  it('an alert about a hurt guest that did not get out is tried again, and does not wait for the other channels', async () => {
    const context = await leaves({ body: 'There was an accident and my son is bleeding' }, 'danger', { alertOk: false });
    expect(context.rows()).toMatchObject([{ alertOwed: true }]);
    await context.db.collection('whatsapp_auto_replies').doc('wa').set({ channel: 'whatsapp', status: 'waiting', reason: '', updatedAtMs: NOW - 3_600_000 });
    const told: string[] = [];
    const alert = (ok: (channel: string) => boolean) => async (reason: string, { channel }: { channel: string }) => { told.push(`${channel} ${reason}`); return ok(channel); };
    await alertStuckAutoReplies({ db: context.db, now: context.now, alert: alert(channel => channel === 'email') });
    await alertStuckAutoReplies({ db: context.db, now: context.now, alert: alert(() => true) });
    await alertStuckAutoReplies({ db: context.db, now: context.now, alert: alert(() => true) });
    expect(told.sort()).toEqual(['email danger', 'whatsapp handed', 'whatsapp stuck']);
  });
  it('somebody may be hurt: it rings at once, without the guest\'s words', async () => {
    const context = await leaves({ body: 'There was an accident and my son is bleeding' }, 'PERSONAL');
    expect(context.rows()).toMatchObject([{ personal: true }]);
    expect(context.alerts).toHaveLength(1);
    expect(context.alerts[0]).toContain('메일 답이 필요한 글 1건');
    expect(context.alerts[0]).toContain('다쳤을 수 있습니다');
    expect(context.alerts[0]).not.toMatch(/bleeding|grace/i);
    expect(discordSafeText(context.alerts[0])).toContain('메일 답이 필요한 글');
  });
  it('a question the manual cannot answer joins the list of open questions', async () => {
    const context = await leaves({}, 'NOT_CERTAIN', { model: pick('handoff', 'en', 'none') });
    const { items } = await listManualGaps(context.db, { nowMs: context.now(), readWhatsApp: (id: string) => loadExternalInboxDetail({ db: context.db, id, configs: context.configs(), nowMs: context.now() }) });
    expect(items).toMatchObject([{ source: 'email', textKo: '번역된 질문' }]);
  });
});

describe('no loop, no second voice', () => {
  it('a second mail in the conversation always reaches a person', async () => {
    const context = setup();
    context.box.add({}, 'threadX');
    await context.run();
    context.advance(300_000);
    context.box.add({ body: 'Is there WiFi in the van?' }, 'threadX');
    await context.run();
    expect(context.box.sent).toHaveLength(1);
    expect(context.rows().filter(row => row.status === 'handed')).toMatchObject([{ reason: 'CONVERSATION' }]);
    // No AI has read the second one: not for the answer and not for the translation.
    expect([context.prompts.length, context.translations.length]).toEqual([1, 1]);
  });
  it('the name alone under the signature mark, and an HTML part that says the same, are no reason to leave it', async () => {
    const context = setup();
    const body = 'Hi,\n\nIs there WiFi in the van?\n\nThanks\n-- \nGrace Park\nSent from my iPhone';
    context.box.add({ parts: [{ mimeType: 'multipart/alternative', parts: [['text/plain', body], ['text/html', `<div>${body.replace(/\n/g, '<br>')}</div>`]].map(([mimeType, value]) => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })) }] });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
  });
  it('the run ends right after Gmail took the mail: the address stays closed for the whole 24 hours', async () => {
    const context = setup();
    context.box.add({ subject: 'One' });
    await context.run();
    // Only what the approval wrote is there: nothing was written after the send.
    const [row] = context.rows();
    await context.db.collection('whatsapp_auto_replies').doc(row.id).set({ status: 'sending', sentMessageId: '' }, { merge: true });
    context.advance(24 * 3_600_000 + 1000);
    context.box.add({ subject: 'Two', agoMs: 500 });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
  });
  it('one automatic answer for one address in 24 hours', async () => {
    const context = setup();
    context.box.add({ subject: 'One' });
    await context.run();
    for (const [ms, count] of [[3_600_000, 1], [23.5 * 3_600_000, 2]]) {
      context.advance(ms);
      context.box.add({ subject: 'Two' });
      await context.run();
      expect(context.box.sent).toHaveLength(count);
    }
  });
  it('24 hours count from the send, not from the moment the bot began', async () => {
    const context = setup({ onModel: () => { context.advance(20_000); } });
    context.box.add({ subject: 'One' });
    await context.run();
    context.advance(24 * 3_600_000 - 25_000);
    context.box.add({ subject: 'Two', agoMs: 1_000 });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
    expect(context.rows().filter(row => row.status === 'handed')).toMatchObject([{ reason: 'SAME_SENDER' }]);
  });
  it('a dot or a tag in a Gmail address is the same address, and nothing of the address is kept as it is', async () => {
    const context = setup();
    context.box.add();
    await context.run();
    context.box.add({ from: 'Grace Park <gracepark+two@gmail.com>' });
    await context.run();
    expect(context.box.sent).toHaveLength(1);
    const kept = Object.entries(context.db.__dump() as Record<string, unknown>).filter(([path]) => path.startsWith('inquiry_auto_ack_recipients/'));
    expect(kept.length).toBeGreaterThan(0);
    expect(JSON.stringify(kept)).not.toMatch(/grace|@/);
  });
  it('keeps the number of the mail it sent, so that the reminder does not take it for a person', async () => {
    const context = setup();
    context.box.add();
    await context.run();
    expect(context.rows()[0]).toMatchObject({ sentMessageId: 'sent1', sendingAtMs: expect.any(Number) });
  });
  it('the switches cannot be read: closed for every channel, although the pause alone would read as "off"', async () => {
    for (const channel of Object.values(AUTO_CHANNELS)) channel.openDate = channel.openDate || '2027-02-01';
    for (const [channel, { flag }] of Object.entries(AUTO_CHANNELS)) {
      const good = createFakeFirestore({ 'admin_config/runtime_flags': { [flag]: true, auto_reply_paused: true } });
      let reads = 0;
      const db = { collection: (name: string) => ({ doc: (id: string) => ({ get: async () => { reads += 1; if (reads > 1) throw new Error('unavailable'); return good.collection(name).doc(id).get(); } }) }) };
      expect(await channelOpen(db as never, channel, NOW)).toBe(false);
      expect(await channelOpen({ collection: () => ({ doc: () => ({ get: async () => { throw new Error('unavailable'); } }) }) } as never, channel, NOW)).toBe(false);
      expect(await channelOpen(createFakeFirestore({ 'admin_config/runtime_flags': { [flag]: true, auto_reply_paused: 'yes' } }), channel, NOW)).toBe(false);
    }
  });
  it('the operator answered in Gmail while the bot was thinking', async () => {
    const context = setup({ onModel: box => { box.mails.push({ ...box.mails[0], id: 'ours', labelIds: ['SENT'] }); } });
    context.box.add();
    await context.run();
    expect(context.box.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'CONVERSATION' }]);
  });
  it('the operator started a reply on the admin screen', async () => {
    const context = setup();
    context.box.add();
    await context.sweep();
    const [path] = Object.keys(context.db.__dump()).filter(key => key.startsWith('external_inbox_messages/'));
    await context.db.collection('external_inbox_reply_workflows').doc(externalInboxReplyDocId({ channel: 'email', messageId: path.split('/')[1] })).set({ status: 'draft' });
    await context.answer();
    expect(context.box.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'STAFF_ACTIVE' }]);
  });
  it('the switch goes off while the bot is thinking', async () => {
    const context: ReturnType<typeof setup> = setup({ onModel: () => { void context.db.collection('admin_config').doc('runtime_flags').set({ email_auto_reply_enabled: true, auto_reply_paused: true }); } });
    context.box.add();
    await context.run();
    expect(context.box.sent).toEqual([]);
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'OFF' }]);
  });
  it('the daily limit', async () => {
    const context = setup();
    await context.db.collection('whatsapp_auto_reply_counters').doc('email-day-2027-02-03').set({ count: AUTO_CHANNELS.email.limits.day });
    context.box.add();
    await context.run();
    expect(context.rows()).toMatchObject([{ status: 'handed', reason: 'LIMIT' }]);
  });
  it('a send whose result is not known is never repeated, and a person looks', async () => {
    const context = setup({ sendStatus: 500 });
    context.box.add();
    await context.run();
    await context.answer();
    expect(context.box.sent).toHaveLength(1);
    expect(context.rows()).toMatchObject([{ status: 'unknown', needsStaff: true }]);
    // Its words go after 7 days, and the state stays.
    context.advance(7 * 86_400_000 - 60_000);
    expect(await clearUnsentReplies({ db: context.db, now: context.now })).toEqual({ cleared: 0 });
    expect(context.rows()[0].text).toContain('WiFi');
    context.advance(120_000);
    expect(await clearUnsentReplies({ db: context.db, now: context.now })).toEqual({ cleared: 1 });
    expect(context.rows()).toMatchObject([{ status: 'unknown', needsStaff: true, text: '', textKo: '', language: '', entries: [] }]);
    const id = Object.keys(context.db.__dump()).filter(path => path.startsWith('whatsapp_auto_replies/'))[0].split('/')[1];
    expect(await readAutoReply(context.db, id)).toMatchObject({ status: 'unknown', needsStaff: true, text: '', textKo: '', language: '' });
  });
  it('a reply that went out keeps its words after 7 days', async () => {
    const context = setup();
    context.box.add();
    await context.run();
    context.advance(8 * 86_400_000);
    expect(await clearUnsentReplies({ db: context.db, now: context.now })).toEqual({ cleared: 0 });
    expect(context.rows()).toMatchObject([{ status: 'sent', text: expect.stringContaining('WiFi') }]);
  });
});

describe('only the greeting and the name are taken away', () => {
  it.each([
    ['Hi,\nIs there WiFi?\nThanks!\nGrace', 'Is there WiFi?', 'Grace Park'], ['Dear CocoTrip team,\n\nIs there WiFi?\n\nKind regards,\nGrace Park\n\nSent from my iPhone', 'Is there WiFi?', 'Grace Park'],
    ['안녕하세요.\n와이파이가 있나요?\n감사합니다.\n김하나 드림', '와이파이가 있나요?', '하나 김'], ['こんにちは。\nWiFiはありますか？\nよろしくお願いいたします。\n田中', 'WiFiはありますか？', '田中 太郎'], ['您好！\n有WiFi吗？\n谢谢\n王小明', '有WiFi吗？', '王小明'],
    ['Hi, is there WiFi?', 'Hi, is there WiFi?'], ['Is there WiFi?\nThanks\nPlease cancel', 'Is there WiFi?\nThanks\nPlease cancel'], ['Is there WiFi?\nThanks\nwe need a bus', 'Is there WiFi?\nThanks\nwe need a bus'],
    ['Hi, please cancel my tour.\nIs there WiFi?', 'Hi, please cancel my tour.\nIs there WiFi?'], ['안녕하세요. 예약 취소 부탁드립니다.', '안녕하세요. 예약 취소 부탁드립니다.'],
    ['안녕하세요 코코트립 담당자님,\nこんにちは', ''], ['WiFi?\n감사합니다\n환불요청', 'WiFi?\n감사합니다\n환불요청', '김하나'], ['WiFi?\n谢谢\n取消预订', 'WiFi?\n谢谢\n取消预订', '王小明'],
    ['Is there WiFi?\nSent from my bus, call me', 'Is there WiFi?\nSent from my bus, call me'], ['Is there WiFi?\nGrace Park', 'Is there WiFi?', 'Grace Park'],
    ['Is there WiFi?\nThanks\nGrace\nSeoul\nMonday', 'Is there WiFi?\nThanks\nGrace\nSeoul\nMonday'],
  ] as [string, string, string?][])('%j', (text, left, name) => { expect(guestQuestion(text, name)).toBe(left); });
});

describe('a name in Korean, Japanese or Chinese looks like any other word', () => {
  it.each(['山田太郎', '王小明', '김하나 드림', '私は山田です', '我叫王小明', '저는 김하나예요', '佐藤と申します', '김하나라고 합니다', '김하나입니다. 차에 와이파이가 있나요?', '山田太郎です。車内にWiFiはありますか？'])('%s: may name somebody', text => {
    expect(mayNameSomebody(`車内にWiFiはありますか？\n${text}`)).toBe(true);
  });
  it.each(['차에 와이파이가 있나요?', '와이파이 문의', '공항에서 몇 시간 걸리나요?', '車内にWiFiはありますか', '荷物はいくつまで載せられますか？', '车上有WiFi吗', '请问接送时间', '감사합니다', '공항입니다. 버스가 있나요?', 'Is there WiFi in the van?'])('%s: names nobody', text => {
    expect(mayNameSomebody(text)).toBe(false);
  });
  it('the own name only when the line holds nothing else', () => {
    expect(isOwnName('Grace', 'Grace Park')).toBe(true);
    expect(isOwnName('김하나 드림', '하나 김')).toBe(true);
    expect(isOwnName('Grace cancel', 'Grace Park')).toBe(false);
    expect(isOwnName('환불요청', '김하나')).toBe(false);
    expect(isOwnName('Grace', '')).toBe(false);
    expect(isOwnName('- G. Park,', 'G Park')).toBe(true);
    for (const [id, name] of [['g.park', 'G Park'], ['g.park', 'G.Park'], ['grace.park', 'Grace.Park'], ['grace.park', 'grace.park'], ['grace-park', 'Grace-Park'], ['grace-park', 'grace-park']]) expect(isOwnName(id, name)).toBe(false);
    expect(isOwnName('grace.p', 'Grace P')).toBe(false);
    expect(isOwnName('- Mary-Jane', 'Mary-Jane Watson')).toBe(true);
    expect(isOwnName("Grace O'Neil", "Grace O'Neil")).toBe(true);
    for (const contact of ['@grace_park', 'grace_park', 'grace.park', 'grace/park', '#grace', 'g.park', 'grace-park', 'grace.p', 'Grace: Park', 'Ｇｒａｃｅ＿Park']) expect(isOwnName(contact, 'Grace Park')).toBe(false);
  });
});

describe('who really sent it', () => {
  const header = (value: string) => [{ name: 'Authentication-Results', value }];
  it('only the topmost verdict counts', () => {
    expect(senderProven([...header('mx.google.com; dmarc=fail header.from=gmail.com'), ...header(proven('gmail.com'))], GUEST)).toBe(false);
    expect(senderProven(header(proven('gmail.com')), GUEST)).toBe(true);
    expect(senderProven([], GUEST)).toBe(false);
  });
  it.each([
    ['in a comment', 'mx.google.com; spf=pass (x; dmarc=pass header.from=gmail.com) smtp.mailfrom=x@evil.example'],
    ['in a comment inside a comment', 'mx.google.com; spf=pass (a (b) ; dmarc=pass header.from=gmail.com) smtp.mailfrom=x@evil.example'],
    ['in quoted words', 'mx.google.com; spf=pass smtp.mailfrom="; dmarc=pass header.from=gmail.com"'],
    ['after another verdict', 'mx.google.com; spf=pass smtp.mailfrom=x dmarc=pass header.from=gmail.com'],
    ['with two domains', 'mx.google.com; dmarc=pass header.from=gmail.com header.from=evil.example'],
    ['with two domains, one of them spaced', 'mx.google.com; dmarc=pass header.from =evil.example header.from=gmail.com'],
    ['with a comment that never ends', 'mx.google.com; spf=pass (x; dmarc=pass header.from=gmail.com'],
  ])('a verdict %s is the sender\'s own words', (_, value) => { expect(senderProven(header(value), GUEST)).toBe(false); });
  it('two verdicts in one line prove nothing', () => { expect(senderProven(header(`${proven('gmail.com')}; dmarc=pass header.from=gmail.com`), GUEST)).toBe(false); });
  it('two senders are refused', () => {
    expect(refusedByMail({ headers: [{ name: 'From', value: `${GUEST}, other@gmail.com` }], labelIds: ['INBOX'], text: 'x', whole: 'x', cut: false, hasAttachment: false, quoted: false }, GUEST)).toBe('OTHER_REPLY_ADDRESS');
  });
});

it('the notice says that an AI answered and that a reply reaches a person, in four languages', () => {
  for (const language of ['en', 'ko', 'ja', 'zh'] as const) {
    expect(EMAIL_NOTICE[language]).toMatch(/AI/);
    expect(EMAIL_NOTICE[language]).toMatch(/10:00.{1,4}18:00/);
  }
});
