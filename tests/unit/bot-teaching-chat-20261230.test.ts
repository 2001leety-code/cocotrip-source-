/** 배운 답이 진짜 길을 지나 나가는가: 채팅과 메신저의 answerTurn, 왓츠앱 웹훅. 손님, 번호, AI는 모두 지어낸 것이다. */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
/* eslint-disable @typescript-eslint/no-explicit-any */
const s = vi.hoisted(() => ({ db: null as any, generate: vi.fn(), notify: vi.fn() }));
vi.mock('firebase-admin/firestore', async () => ({ FieldValue: (await import('../helpers/fake-firestore.js')).FieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => s.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ wrapHandler: (h: unknown) => h, captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/llm/index.js', () => ({ resolveLlmApiKey: () => 'k', createLlmModel: (config: { systemInstruction: string }) => ({ modelId: 'm', generateContent: (input: string) => s.generate(config.systemInstruction, input) }) }));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: s.notify }));
vi.mock('../../api/_shared/translator.js', () => ({ detectAndTranslate: async () => ({ sourceLang: 'en', isOriginal: false, translation: '차에 우산이 있나요?' }), translate: async (t: string) => t }));

const ID = 'LEARN-AAAA1111';
const answer = { ko: '네, 차에 우산이 2개 있어요.', en: 'Yes, there are 2 umbrellas in the car.', ja: 'はい、車内に傘が2本あります。', zh: '有的，车上有2把雨伞。' };
const seed = (on: boolean) => ({ 'admin_config/runtime_flags': { learned_answers_enabled: on, whatsapp_auto_reply_enabled: true, guest_messenger_enabled: true },
  [`learned_answers/${ID}`]: { kind: 'answer', on: true, ask: '차에 우산이 있나요?', askEn: 'Is there an umbrella in the car?', answer, used: 0 } });
const said = (text: string) => ({ response: { text: () => text, candidates: [{ finishReason: 'STOP' }] } });
const think = (system: string) => said(/You match one guest question/.test(system) ? `LEARN | fits=yes | id=${ID}` : 'CHECK | status=handoff | lang=en | money=no | urgent=no | cancel=no | entries=none');
const Q = 'Is there an umbrella in the car?';

// 학습을 넣기 전 같은 입력에 대한 각 채널의 전체 답문.
const web = 'Our team will check this and get back to you. They reply on weekdays, 10:00 to 18:00 Korea time. In an emergency, please call 119 or 112 first.';
const messenger = web.replace('on weekdays, 10:00 to 18:00', 'every day, 9:00 to 21:00');
const whatsapp = web + "\n\nThis is CocoTrip's AI chat. To talk to a person, send HUMAN. To end the chat, send STOP.";
beforeEach(() => {
  s.generate.mockReset().mockImplementation(async (system: string) => think(system)); s.notify.mockReset().mockResolvedValue({ ok: true, messageId: 9 });
  for (const name of ['warn', 'error', 'log', 'info'] as const) vi.spyOn(console, name).mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('채팅과 예약 손님 메신저', () => {
  const ask = async (on: boolean, sessionId = `sess_${'a'.repeat(32)}`, over = {}) => {
    s.db = createFakeFirestore(seed(on));
    vi.resetModules();
    const { answerTurn } = await import('../../api/chat.js');
    return answerTurn({ message: Q, messages: [], language: 'en', apiKey: 'k', chatSession: { sessionId, uid: null, ownerFields: {} }, ...over } as any);
  };
  const gaps = () => Object.keys(s.db.__dump()).filter((path) => path.startsWith('manual_gaps/'));
  it('켜져 있으면 저장된 글이 그대로 나가고, 못 답한 질문에 남지 않는다', async () => {
    expect(await ask(true)).toMatchObject({ reply: answer.en, escalated: false });
    expect(gaps()).toEqual([]);
    expect(s.db.__dump()[`learned_answers/${ID}`].used).toBe(1);
    expect(s.generate).toHaveBeenCalledTimes(2);
  });
  it('메신저에서도 같다', async () => { expect((await ask(true, 'sess_b' + 'a'.repeat(43))).reply).toBe(answer.en); });
  it('꺼져 있으면 AI를 한 번만 부르고 전과 똑같이 넘기며, 가르칠 질문으로 남는다', async () => {
    const off = await ask(false);
    expect(off).toMatchObject({ reply: web, escalated: true });
    expect(s.notify).toHaveBeenCalledExactlyOnceWith('inquiry', expect.stringContaining(web));
    expect(s.generate).toHaveBeenCalledTimes(1);
    expect(gaps()).toHaveLength(1);
  });
  it('꺼진 예약 메신저도 안내 시간까지 전과 같다', async () => {
    expect(await ask(false, 'sess_b' + 'a'.repeat(43))).toMatchObject({ reply: messenger, escalated: true });
    expect(s.notify).toHaveBeenCalledExactlyOnceWith('inquiry', expect.stringContaining(messenger));
    expect(s.generate).toHaveBeenCalledTimes(1);
    expect(gaps()).toHaveLength(1);
  });
  it.each([false, true])('알리는 사이에 꺼지거나 고친 답은 저장하지 않고 담당자에게 넘긴다 (메신저 %s)', async booking => {
    for (const patch of [null, { on: false }, { ask: '가방이 있나요?' }, { revision: 1 }, { answer: { ...answer, en: 'No.' } }]) {
      s.notify.mockImplementationOnce(async () => {
        if (patch) s.db.__patch('learned_answers/' + ID, patch);
        else s.db.__patch('admin_config/runtime_flags', { learned_answers_enabled: false });
        return { ok: true, messageId: 9 };
      });
      const response = await ask(true, booking ? 'sess_b' + 'a'.repeat(43) : undefined);
      expect(response).toMatchObject({ reply: booking ? messenger : web, escalated: true });
      expect(gaps()).toHaveLength(1);
      expect(s.db.__get('learned_answers/' + ID).used).toBe(0);
      const replies = Object.values(s.db.__dump()).filter((row: any) => row.from === 'ai');
      expect(replies).toEqual([expect.objectContaining({ text: response.reply })]);
    }
  });
  it('사람이 답하는 중이거나 사람을 불렀으면 배운 답도 끼어들지 않는다', async () => {
    expect((await ask(true, undefined, { staffAnswering: true })).reply).toBe('');
    expect((await ask(true, undefined, { askPerson: true })).reply).not.toContain('umbrellas');
    expect(s.generate).not.toHaveBeenCalled();
  });
});

describe('왓츠앱', () => {
  const SECRET = 'synthetic-app-secret-only'; let from = 821012349000;
  async function guest(on: boolean, texts: string[], change?: (db: ReturnType<typeof createFakeFirestore>) => void, fail = false) {
    const { createWhatsAppInboxHandler } = await import('../../api/whatsapp-inbox-webhook.js');
    const { AUTO_REPLY_OPEN_MS } = await import('../../api/_shared/whatsapp-auto-reply.js');
    const { sessionDocId, SESSION_DURATION_MS } = await import('../../api/_shared/whatsapp-support-sessions.js');
    const FROM = String(from += 1); let clock = AUTO_REPLY_OPEN_MS + 5 * 3_600_000; const startedAtMs = clock - 60_000;
    const db = createFakeFirestore({ ...seed(on), [`whatsapp_inbox_sessions/${sessionDocId('222', FROM)}`]: { policyVersion: 1, accountId: '222', sender: FROM, status: 'active', startedAtMs, expiresAtMs: startedAtMs + SESSION_DURATION_MS, updatedAtMs: startedAtMs, closedAtMs: 0, lastStartMessageId: 'x' } });
    const env = { VERCEL_ENV: 'production', WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222', WHATSAPP_INBOX_APP_SECRET: SECRET, WHATSAPP_INBOX_VERIFY_TOKEN: 'synthetic-verify-token-only', WHATSAPP_INBOX_CAPTURE_START_AT: '2026-12-20T00:00:00Z', WHATSAPP_INBOX_RETENTION_DAYS: '30', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1', WHATSAPP_REPLY_ENABLED: 'true', WHATSAPP_REPLY_SEND_ENABLED: 'true', WHATSAPP_REPLY_ACCESS_TOKEN: 'synthetic-token-only-123456' };
    const sent: string[] = []; const alerts: string[] = []; const prompts: string[] = []; const works: Promise<unknown>[] = []; const waits: (() => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('NETWORK_FORBIDDEN'); }));
    (globalThis as any)[Symbol.for('@vercel/request-context')] = { get: () => ({ waitUntil: (work: Promise<unknown>) => { works.push(work); } }) };
    const handler = createWhatsAppInboxHandler({ getEnv: () => env, now: () => clock, loadDb: async () => db, notify: async (text: string) => { alerts.push(text); return { ok: true }; }, autoReplyDeps: {
      wait: () => new Promise<void>((resolve) => { waits.push(resolve); }), send: async ({ text }: { text: string }) => { sent.push(text); if (fail) return { status: 'failed_pre_send' }; return { status: 'provider_accepted', providerMessageId: 'out' }; }, recordUsage: () => undefined,
      createModel: async (config: { systemInstruction: string }) => ({ modelId: 'f', generateContent: async (input: string) => { prompts.push(config.systemInstruction.slice(0, 40), input); if (config.systemInstruction.includes('You match one guest')) change?.(db); return think(config.systemInstruction); } }),
      createTranslator: async () => ({ modelId: 'f', generateContent: async () => said('번역') }) } } as any);
    for (const [i, body] of texts.entries()) {
      clock += 2000;
      const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '111', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '222' }, messages: [{ id: `wamid.${FROM}.${i}`, from: FROM, timestamp: String((clock - 1000) / 1000), type: 'text', text: { body } }] } }] }] });
      await handler(new Request('https://example.invalid/api/whatsapp-inbox-webhook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } }));
      while (waits.length) waits.shift()!(); await Promise.all(works.splice(0));
    }
    delete (globalThis as any)[Symbol.for('@vercel/request-context')];
    const rows = Object.entries(db.__dump() as Record<string, any>).filter(([path]) => path.startsWith('whatsapp_auto_replies/')).map(([, row]) => row);
    return { sent, alerts, prompts, rows, db };
  }
  it('켜져 있으면 배운 글이 나가고 태윤 님을 부르지 않는다. 기록에는 번호와 한국어 글이 남는다', async () => {
    const { sent, alerts, rows } = await guest(true, [Q]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(answer.en);
    expect(alerts).toEqual([]);
    expect(rows[0]).toMatchObject({ status: 'sent', gap: false, needsStaff: false, entries: [ID] });
    expect(rows[0].textKo).toContain(answer.ko);
  });
  it('꺼져 있으면 전과 똑같다: 태윤 님을 부르고 못 답한 질문으로 남는다', async () => {
    const { sent, alerts, rows, prompts } = await guest(false, [Q]);
    expect(sent).toEqual([whatsapp]);
    expect(alerts).toHaveLength(1);
    expect(rows[0]).toMatchObject({ gap: true, needsStaff: true });
    expect(prompts).toHaveLength(2);
  });
  it('선택 후 스위치나 질문이 바뀌면 기존 글을 보내고 세지 않는다', async () => {
    for (const patch of [null, { on: false }, { askEn: 'Other question?' }, { revision: 2 }]) {
      const { sent, db, alerts } = await guest(true, [Q], store => {
        if (patch) store.__patch('learned_answers/' + ID, patch);
        else store.__patch('admin_config/runtime_flags', { learned_answers_enabled: false });
      });
      expect(sent).toEqual([whatsapp]);
      expect(alerts).toHaveLength(1);
      expect(db.__get('learned_answers/' + ID).used).toBe(0);
    }
  });
  it('발송하지 못한 답은 세지 않는다', async () => {
    const { db, sent } = await guest(true, [Q], undefined, true);
    expect(sent[0]).toContain(answer.en);
    expect(db.__get('learned_answers/' + ID).used).toBe(0);
  });
  it('AI가 읽으면 안 되는 앞 글은 배운 답을 고르는 AI에게도 가지 않는다', async () => {
    const { prompts } = await guest(true, ['My wife is diabetic', Q]);
    expect(prompts.join('\n')).not.toMatch(/diabetic/);
  });
  it('오늘 일에는 배운 답 대신 사람이 본다', async () => {
    const { sent, alerts } = await guest(true, ['Is there an umbrella in the car today?']);
    expect(sent.join()).not.toContain('umbrellas');
    expect(alerts.length).toBeGreaterThan(0);
  });
});
