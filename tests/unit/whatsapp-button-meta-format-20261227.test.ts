/**
 * The start button from the first message to the answer, with the site's own handler and its own senders, against the payloads in Meta's documentation
 * (developers.facebook.com, interactive reply buttons and messages webhook, read 2026-12-27). Only the network is replaced: what would go to Meta is
 * caught and measured against the documented limits. Fake data only: no Meta, no model.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { createWhatsAppInboxHandler } from '../../api/whatsapp-inbox-webhook.js';
import { AUTO_ALERT_REASONS } from '../../api/_shared/auto-reply-center.js';
import { AUTO_REPLY_OPEN_MS } from '../../api/_shared/whatsapp-auto-reply.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';
import { customerLanguage } from '../../api/_shared/support-manual-draft.js';
import { buildStartGuide, GUIDE } from '../../api/_shared/whatsapp-start-guide.js';

const SECRET = 'synthetic-app-secret-only';
const ENV: Record<string, string> = {
  VERCEL_ENV: 'production', WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
  WHATSAPP_INBOX_APP_SECRET: SECRET, WHATSAPP_INBOX_VERIFY_TOKEN: 'synthetic-verify-token-only',
  WHATSAPP_INBOX_CAPTURE_START_AT: '2026-12-20T00:00:00Z', WHATSAPP_INBOX_RETENTION_DAYS: '30', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
  WHATSAPP_REPLY_ENABLED: 'true', WHATSAPP_REPLY_SEND_ENABLED: 'true', WHATSAPP_REPLY_ACCESS_TOKEN: 'synthetic-token-only-123456',
};
type Json = Record<string, any>;
let serial = 0;

function phone(from: string, lang: string) {
  let clock = AUTO_REPLY_OPEN_MS + 5 * 3_600_000;
  const sent: Json[] = [];
  const alerts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    expect(url).toBe('https://graph.facebook.com/v26.0/222/messages');
    const body = JSON.parse(init.body);
    sent.push(body);
    return new Response(JSON.stringify({ messaging_product: 'whatsapp', contacts: [{ input: body.to, wa_id: body.to }], messages: [{ id: `wamid.OUT${sent.length}==` }] }), { status: 200 });
  }));
  const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => clock,
    loadDb: (db => async () => db)(createFakeFirestore({ 'admin_config/runtime_flags': { whatsapp_auto_reply_enabled: true } })),
    notify: async (text: string) => { alerts.push(text); return { ok: true }; },
    autoReplyDeps: { wait: async () => {}, recordUsage: () => {}, createModel: async () => ({ modelId: 'fake', generateContent: async () => (
      { response: { candidates: [{ finishReason: 'STOP' }], text: () => `CHECK | status=answer | lang=${lang} | money=no | entries=CAR-8` } }) }) } });
  const post = async (part: Json, { id = `wamid.IN${(serial += 1)}==`, wait = 5000 } = {}) => {
    clock += wait;
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '111', changes: [{ value: { messaging_product: 'whatsapp',
      metadata: { display_phone_number: '821077951467', phone_number_id: '222' }, contacts: [{ profile: { name: 'Synthetic Guest' }, wa_id: from }],
      messages: [{ from, id, timestamp: String(Math.floor(clock / 1000) - 1), ...part }] }, field: 'messages' }] }] });
    const response = await handler(new Request('https://example.invalid/api/whatsapp-inbox-webhook', { method: 'POST', body: raw,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } }));
    expect(response.status).toBe(200);
    return sent.splice(0);
  };
  const context = { from: '821077951467', id: 'wamid.OUT1==' };
  return { alerts, post, write: (body: string, opts = {}) => post({ text: { body }, type: 'text' }, opts),
    press: (button: Json, opts = {}) => post({ context, type: 'interactive', interactive: { type: 'button_reply', button_reply: button } }, opts) };
}

function button(messages: Json[]) {
  expect(messages).toHaveLength(1);
  const [message] = messages;
  expect(Object.keys(message).sort()).toEqual(['context', 'interactive', 'messaging_product', 'recipient_type', 'to', 'type']);
  expect(message).toMatchObject({ messaging_product: 'whatsapp', recipient_type: 'individual', type: 'interactive', interactive: { type: 'button' } });
  const { body, footer, action } = message.interactive;
  expect(body.text.length).toBeGreaterThan(0);
  expect(body.text.length).toBeLessThanOrEqual(1024);
  expect(footer.text.length).toBeLessThanOrEqual(60);
  expect(action.buttons).toHaveLength(1);
  const { reply } = action.buttons[0];
  expect(action.buttons[0].type).toBe('reply');
  expect(reply.title.length).toBeLessThanOrEqual(20);
  expect(reply.id).toBe(reply.id.trim());
  expect(reply.id.length).toBeLessThanOrEqual(256);
  return { ...reply, text: body.text } as { id: string; title: string; text: string };
}
const answered = (messages: Json[], text: string) => {
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ type: 'text', text: { preview_url: false, body: text } });
  expect(messages[0].text.body.length).toBeLessThanOrEqual(4096);
};

beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const car = loadChatEntries().find((entry: Json) => entry.id === 'CAR-8') as Json;
const GUESTS = [
  ['en', '14155550', 'Is there WiFi in the van?', 'Is there a charger too?'],
  ['ja', '81905555', '車にWiFiはありますか？', '充電器はありますか？'],
  ['zh', '86138555', '车上有WiFi吗？', '有充电器吗？'],
  ['ko', '82105555', '차에 와이파이 있나요?', '충전기 있나요?'],
] as const;

describe.each(GUESTS)('Meta payloads, %s', (lang, prefix, question, later) => {
  const words = GUIDE[lang];
  const reply = car[lang];
  let guest: ReturnType<typeof phone>;
  beforeEach(() => { guest = phone(`${prefix}${String((serial += 1)).padStart(4, '0')}`, lang); });

  it('message, tap, answer; the next message is answered without a button', async () => {
    const sent = button(await guest.write(question));
    expect(sent.title).toBe(words.answer);
    expect(sent.text).toContain(words.hello);
    answered(await guest.press({ id: sent.id, title: sent.title }), reply);
    answered(await guest.write(later), reply);
    expect(guest.alerts).toEqual([]);
  });
  it('the same tap delivered twice is answered once; a second real tap adds no error', async () => {
    const { id, title } = button(await guest.write(question));
    answered(await guest.press({ id, title }, { id: 'wamid.TAP==' }), reply);
    expect(await guest.press({ id, title }, { id: 'wamid.TAP==' })).toEqual([]);
    answered(await guest.press({ id, title }), reply);
  });
  it('an old button still works after two days', async () => {
    const { id, title } = button(await guest.write(question));
    answered(await guest.press({ id, title }, { wait: 48 * 3_600_000 }), reply);
  });
  it('STOP, then a new message: a button again, and its tap brings the answer', async () => {
    const first = button(await guest.write(question));
    await guest.press({ id: first.id, title: first.title });
    await guest.write('STOP');
    const again = button(await guest.write(later));
    expect(again.text).toContain(words.carried);
    answered(await guest.press({ id: again.id, title: again.title }), reply);
  });
  it('a press on the old button after STOP opens the chat again', async () => {
    const { id, title } = button(await guest.write(question));
    await guest.press({ id, title });
    await guest.write('STOP');
    answered(await guest.press({ id, title }), reply);
  });
  it('HUMAN instead of a tap is answered in the language of the guide before it', async () => {
    button(await guest.write(question));
    const { id, title, text } = button(await guest.write('HUMAN'));
    expect(text).toContain(words.person);
    const [{ text: { body } }] = await guest.press({ id, title });
    expect(customerLanguage(body)).toBe(lang);
    expect(guest.alerts.join()).toContain(AUTO_ALERT_REASONS.person);
  });
  it('a tap that WhatsApp Web delivers without its button (error 131000) gets a new button, not silence', async () => {
    button(await guest.write(question));
    const broken = await guest.post({ context: { from: '821077951467', id: 'wamid.OUT1==' }, type: 'interactive',
      errors: [{ code: 131000, title: 'Something went wrong', message: 'Something went wrong', error_data: { details: 'Unsupported webhook payload.' } }] });
    const next = button(broken);
    expect(next.title).toBe(words.start);
    expect((await guest.press({ id: next.id, title: next.title }))[0].text.body).toBe(words.started);
    answered(await guest.write(question), reply);
  });
});

it('words beside HUMAN tell the language, whatever the number is', () => {
  expect(buildStartGuide({ sender: '14155550000', text: 'HUMAN 아이가 사라졌어요!', urgent: true }).text).toContain(GUIDE.ko.urgent);
  expect(buildStartGuide({ sender: '14155550000', text: 'HUMAN 助けてください' }).text).toContain(GUIDE.ja.carried);
});
