import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore, makeBarrier } from '../helpers/fake-firestore.js';
import {
  extractWhatsAppInboxMessages, readWhatsAppInboxConfig, readWhatsAppInboxRawBody,
  USERNAME_SENDERS_OPEN_DATE, verifyWhatsAppInboxSignature, WHATSAPP_INBOX_BODY_LIMIT,
} from '../../api/_shared/whatsapp-inbox.js';
const imports = vi.hoisted(() => ({ initialized: vi.fn(), imported: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => {
  imports.imported();
  return { initAdminDb: imports.initialized };
});
import webhook, { buildWhatsAppMissedAlert, createWhatsAppInboxHandler } from '../../api/whatsapp-inbox-webhook.js';
import { sessionDocId, SESSION_DURATION_MS } from '../../api/_shared/whatsapp-support-sessions.js';
import { discordSafeText } from '../../api/_shared/discord-safe-text.js';

const NOW = Date.parse('2026-09-08T02:00:00Z');
const ENV = {
  WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
  WHATSAPP_INBOX_APP_SECRET: 'synthetic-app-secret-only', WHATSAPP_INBOX_VERIFY_TOKEN: 'synthetic-verify-token-only',
  WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-08T00:00:00Z', WHATSAPP_INBOX_RETENTION_DAYS: '7',
  WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
};
const MESSAGE = { id: 'wamid.synthetic', from: '821012345678', timestamp: String((NOW - 1000) / 1000), type: 'text', text: { body: 'A synthetic question' } };
function payload(messages: unknown[] = [MESSAGE], waba = '111', phone = '222') {
  return { object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: phone, display_phone_number: 'do not store' },
    contacts: [{ profile: { name: 'do not store profile' } }], messages,
  } }] }] };
}
function signedRequest(body: string | Buffer = JSON.stringify(payload()), signature?: string) {
  const raw = Buffer.from(body);
  return new Request('https://example.invalid/api/whatsapp-inbox-webhook', {
    method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature || `sha256=${createHmac('sha256', ENV.WHATSAPP_INBOX_APP_SECRET).update(raw).digest('hex')}` },
  });
}
function setup(env = ENV, active = false) {
  const db = createFakeFirestore(active ? { [`whatsapp_inbox_sessions/${sessionDocId('222', MESSAGE.from)}`]: {
    policyVersion: 1, accountId: '222', sender: MESSAGE.from, status: 'active', startedAtMs: NOW - 60_000,
    expiresAtMs: NOW - 60_000 + SESSION_DURATION_MS, updatedAtMs: NOW - 60_000, closedAtMs: 0, lastStartMessageId: 'prior-explicit-start',
  } } : {});
  const loadDb = vi.fn(async () => db);
  const handler = createWhatsAppInboxHandler({ getEnv: () => env, now: () => NOW, loadDb, notify: async () => ({ ok: true }) });
  return { handler, db, loadDb };
}
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('NETWORK_FORBIDDEN'); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('WhatsApp mandatory company configuration', () => {
  it.each(['preview', 'development', 'staging', '', ' production '])('never receives or verifies on a non-production Vercel environment (%s)', async deployment => {
    const env = { ...ENV, VERCEL_ENV: deployment };
    expect(readWhatsAppInboxConfig(env, NOW)).toMatchObject({ enabled: false, ready: false, status: 'disabled', reason: 'PRODUCTION_ONLY' });
    const context = setup(env);
    expect((await context.handler(signedRequest())).status).toBe(503);
    const verification = new Request(`https://example.invalid/api/whatsapp-inbox-webhook?hub.mode=subscribe&hub.verify_token=${ENV.WHATSAPP_INBOX_VERIFY_TOKEN}&hub.challenge=123`);
    expect((await context.handler(verification)).status).toBe(503);
    expect(context.loadDb).not.toHaveBeenCalled();
    expect(context.db.__stats.reads).toBe(0);
    expect(context.db.__dump()).toEqual({});
  });
  it('keeps explicit production and env-free synthetic/VPS configurations available', () => {
    expect(readWhatsAppInboxConfig({ ...ENV, VERCEL_ENV: 'production' }, NOW).ready).toBe(true);
    expect(readWhatsAppInboxConfig(ENV, NOW).ready).toBe(true);
  });
  it('is OFF by default and exposes no secret in safe config', () => {
    expect(readWhatsAppInboxConfig({}, NOW)).toMatchObject({ enabled: false, ready: false, status: 'disabled' });
    const config = readWhatsAppInboxConfig(ENV, NOW);
    expect(config).toMatchObject({ enabled: true, ready: true, status: 'ready', accountId: '222', captureStartAtMs: Date.parse(ENV.WHATSAPP_INBOX_CAPTURE_START_AT), retentionDays: 7, missing: [] });
    expect(JSON.stringify(config)).not.toContain(ENV.WHATSAPP_INBOX_APP_SECRET);
    expect(JSON.stringify(config)).not.toContain(ENV.WHATSAPP_INBOX_VERIFY_TOKEN);
    expect(config).not.toHaveProperty('wabaId');
  });
  it.each(Object.keys(ENV).filter(key => key !== 'WHATSAPP_INBOX_ENABLED'))('requires %s with DB access zero when missing', async key => {
    const env = { ...ENV, [key]: '' };
    expect(readWhatsAppInboxConfig(env, NOW)).toMatchObject({ ready: false, status: 'not_configured' });
    const context = setup(env);
    expect((await context.handler(signedRequest())).status).toBe(503);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it.each(['0', '91', '7.5', ' 7', '07'])('rejects invalid explicit retention %s', value => {
    expect(readWhatsAppInboxConfig({ ...ENV, WHATSAPP_INBOX_RETENTION_DAYS: value }, NOW).ready).toBe(false);
  });
  it.each(['2026-09-08', '2026-02-30T00:00:00Z', '2026-09-09T00:00:00Z', 'not a date'])('rejects malformed/future capture start %s', value => {
    expect(readWhatsAppInboxConfig({ ...ENV, WHATSAPP_INBOX_CAPTURE_START_AT: value }, NOW).ready).toBe(false);
  });
  it('accepts ISO UTC millisecond precision without changing its exact instant', () => {
    expect(readWhatsAppInboxConfig({ ...ENV, WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-08T00:00:00.123Z' }, NOW).captureStartAtMs).toBe(Date.parse('2026-09-08T00:00:00.123Z'));
  });
  it.each(['', 'legacy', ' explicit_sessions_v1', 'explicit_sessions_v1\n'])('requires the exact privacy mode before raw body/DB access (%j)', async mode => {
    const loadDb = vi.fn();
    const readBody = vi.fn();
    const handler = createWhatsAppInboxHandler({ getEnv: () => ({ ...ENV, WHATSAPP_INBOX_PRIVACY_MODE: mode }), now: () => NOW, loadDb, readBody });
    expect((await handler(signedRequest())).status).toBe(503);
    expect(loadDb).not.toHaveBeenCalled();
    expect(readBody).not.toHaveBeenCalled();
  });
});

describe('raw bytes and callback verification, before any database import', () => {
  it('default entrypoint leaves Firebase unimported on unsigned POST, disabled and GET verification', async () => {
    for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    expect((await webhook.fetch(new Request('https://example.invalid/api/whatsapp-inbox-webhook', { method: 'POST', body: '{}' }))).status).toBe(401);
    const request = new Request(`https://example.invalid/api/whatsapp-inbox-webhook?hub.mode=subscribe&hub.verify_token=${ENV.WHATSAPP_INBOX_VERIFY_TOKEN}&hub.challenge=123456`);
    const result = await webhook.fetch(request);
    expect(result.status).toBe(200);
    expect(await result.text()).toBe('123456');
    expect(result.headers.get('content-type')).toContain('text/plain');
    vi.stubEnv('WHATSAPP_INBOX_ENABLED', 'false');
    expect((await webhook.fetch(signedRequest())).status).toBe(503);
    expect(imports.imported).not.toHaveBeenCalled();
    expect(imports.initialized).not.toHaveBeenCalled();
  });
  it.each(['bad-token', '', 'synthetic-verify-token-only&hub.verify_token=duplicate'])('rejects an invalid or duplicate verification token without reflecting private values', async token => {
    const context = setup();
    const result = await context.handler(new Request(`https://example.invalid/api/whatsapp-inbox-webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=123`));
    expect(result.status).toBe(403);
    expect(await result.text()).toBe('{"ok":false,"code":"VERIFICATION_FAILED"}');
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('does not turn arbitrary challenge HTML into a response', async () => {
    const context = setup();
    const result = await context.handler(new Request(`https://example.invalid/api/whatsapp-inbox-webhook?hub.mode=subscribe&hub.verify_token=${ENV.WHATSAPP_INBOX_VERIFY_TOKEN}&hub.challenge=%3Cscript%3E`));
    expect(result.status).toBe(403);
    expect(await result.text()).not.toContain('script');
  });
  it('verifies the received pretty-printed bytes, never a reserialized object', async () => {
    const raw = JSON.stringify(payload(), null, 2);
    const canonicalSignature = `sha256=${createHmac('sha256', ENV.WHATSAPP_INBOX_APP_SECRET).update(JSON.stringify(payload())).digest('hex')}`;
    const context = setup();
    expect((await context.handler(signedRequest(raw, canonicalSignature))).status).toBe(401);
    expect(context.loadDb).not.toHaveBeenCalled();
    expect((await context.handler(signedRequest(raw))).status).toBe(200);
    expect(context.loadDb).toHaveBeenCalledTimes(1);
  });
  it('rejects parsed objects and malformed signatures rather than inventing raw bytes', () => {
    expect(verifyWhatsAppInboxSignature(payload(), 'sha256=' + '0'.repeat(64), ENV.WHATSAPP_INBOX_APP_SECRET)).toBe(false);
    expect(verifyWhatsAppInboxSignature(Buffer.from('{}'), 'sha256=short', ENV.WHATSAPP_INBOX_APP_SECRET)).toBe(false);
    expect(verifyWhatsAppInboxSignature(Buffer.from('{}'), 'sha256=' + '0'.repeat(64), 123)).toBe(false);
  });
  it('rejects malformed signed JSON without importing DB or disclosing body', async () => {
    const context = setup();
    const response = await context.handler(signedRequest('{private synthetic invalid json'));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('private');
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('rejects oversized declared and streamed body without DB access', async () => {
    const context = setup();
    const request = signedRequest();
    request.headers.set('content-length', String(WHATSAPP_INBOX_BODY_LIMIT + 1));
    expect((await context.handler(request)).status).toBe(413);
    expect((await context.handler(signedRequest(Buffer.alloc(WHATSAPP_INBOX_BODY_LIMIT + 1)))).status).toBe(413);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('times out a stalled raw stream and cancels it, without DB or secret logging', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream({ pull: () => new Promise(() => {}), cancel });
    const request = new Request('https://example.invalid/api/whatsapp-inbox-webhook', {
      method: 'POST', body, duplex: 'half', headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
    } as RequestInit);
    const context = setup();
    const pending = context.handler(request);
    await vi.advanceTimersByTimeAsync(5001);
    const result = await pending;
    expect(result.status).toBe(408);
    expect(await result.text()).toBe('{"ok":false,"code":"BODY_TIMEOUT"}');
    expect(cancel).toHaveBeenCalled();
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('refuses consumed body and preserves bytes split across chunks', async () => {
    const consumed = signedRequest();
    await consumed.text();
    await expect(readWhatsAppInboxRawBody(consumed)).rejects.toThrow('RAW_BODY_UNAVAILABLE');
    const raw = Buffer.from('한글 😀');
    const body = new ReadableStream({ start(controller) { controller.enqueue(raw.subarray(0, 2)); controller.enqueue(raw.subarray(2)); controller.close(); } });
    const request = new Request('https://example.invalid', { method: 'POST', body, duplex: 'half' } as RequestInit);
    expect(await readWhatsAppInboxRawBody(request)).toEqual(raw);
  });
});

describe('messages without the start phrase', () => {
  const minutes = (n: number) => NOW + n * 60_000;
  const send = async (nowMs: number, text: string, session?: Record<string, unknown>, type = 'text', notify = vi.fn(async (_text: string) => ({ ok: true }))) => {
    const db = createFakeFirestore(session ? { [`whatsapp_inbox_sessions/${sessionDocId('222', MESSAGE.from)}`]: session } : {});
    const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => nowMs, loadDb: async () => db, notify });
    const message = { ...MESSAGE, type, timestamp: String(nowMs / 1000 - 1), text: { body: text } };
    const result = await (await handler(signedRequest(JSON.stringify(payload([message]))))).json();
    return { db, notify, result };
  };
  it('tells the operator a count only, stores nothing, and repeats at most every 10 minutes', async () => {
    const first = await send(minutes(1000), 'Hi, secret question');
    expect(first.result).toEqual({ ok: true, code: 'NO_NEW_MESSAGES', created: 0, duplicate: 0, ignored: 1 });
    expect(first.db.__dump()).toEqual({});
    expect(first.notify).toHaveBeenCalledTimes(1);
    const text = first.notify.mock.calls[0][0];
    expect(text).toContain('받지 못한 글 1건');
    expect(text).not.toContain('secret question');
    expect(text).not.toContain(MESSAGE.from);
    expect((await send(minutes(1005), 'Hi again')).notify).not.toHaveBeenCalled();
    const next = await send(minutes(1011), 'Hi again');
    expect(next.notify).toHaveBeenCalledTimes(1);
    expect(next.notify.mock.calls[0][0]).toContain('받지 못한 글 2건'); // the held-back one is counted too
  });
  it.each([['rejects', async () => { throw new Error('TELEGRAM_DOWN'); }], ['reports a failure', async () => ({ ok: false })]])(
    'keeps the count when the alert %s, and still answers 200', async (label, fail) => {
      const base = label === 'rejects' ? 1025 : 1037;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const failed = await send(minutes(base), 'Hi', undefined, 'text', vi.fn(fail) as never);
      expect(failed.result).toMatchObject({ ok: true, ignored: 1 });
      const retried = await send(minutes(base + 1), 'Hi');
      expect(retried.notify.mock.calls[0][0]).toContain('받지 못한 글 2건');
    });
  it('counts a message after the consultation ended, without calling the sender unknown', async () => {
    const startedAtMs = NOW - 60_000;
    const ended = { policyVersion: 1, accountId: '222', sender: MESSAGE.from, status: 'active', startedAtMs,
      expiresAtMs: startedAtMs + SESSION_DURATION_MS, updatedAtMs: startedAtMs, closedAtMs: 0, lastStartMessageId: 'prior-explicit-start' };
    const { notify, result } = await send(minutes(1500), 'one more question', ended);
    expect(result).toMatchObject({ created: 0, ignored: 1 });
    expect(notify.mock.calls[0][0]).toContain('상담 중이 아닐 때');
  });
  it('keeps the counts and the reason in the Discord copy', () => {
    const text = buildWhatsAppMissedAlert({ unstarted: 3, nonPhoneSender: 1 });
    const copy = discordSafeText(`<b>[운영자 알림 · WhatsApp 새 문의]</b>\n${text}`);
    for (const line of text.split('\n')) expect(copy.replaceAll('글:', '글')).toContain(line);
  });
  it('reports a username-only sender as a count without the name, the text or an id', async () => {
    const notify = vi.fn(async (_text: string) => ({ ok: true }));
    const nowMs = minutes(1600);
    const loadDb = vi.fn();
    const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => nowMs, loadDb, notify });
    const { from: _from, ...rest } = MESSAGE;
    const message = { ...rest, from_user_id: 'KR.synthetic-user', timestamp: String(nowMs / 1000 - 1), text: { body: 'secret question' } };
    const result = await handler(signedRequest(JSON.stringify(payload([message]))));
    expect(result.status).toBe(200);
    expect(loadDb).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    const text = notify.mock.calls[0][0];
    expect(text).toContain('사용자 이름으로 온 글 1건');
    expect(text).not.toMatch(/받지 못한 글|KR\.|secret|wamid/);
  });
  it('stays silent for START, STOP, reactions and an excluded personal contact', async () => {
    expect((await send(minutes(1700), 'COCOTRIP SUPPORT START')).notify).not.toHaveBeenCalled();
    expect((await send(minutes(1720), 'STOP')).notify).not.toHaveBeenCalled();
    expect((await send(minutes(1740), 'ignored', undefined, 'reaction')).notify).not.toHaveBeenCalled();
    const blocked = { policyVersion: 1, accountId: '222', sender: MESSAGE.from, status: 'blocked',
      startedAtMs: 0, expiresAtMs: 0, updatedAtMs: NOW, closedAtMs: NOW, lastStartMessageId: '' };
    expect((await send(minutes(1760), 'private chat', blocked)).notify).not.toHaveBeenCalled();
  });
});

describe('guests who hide the phone number behind a username', () => {
  const USER_ID = 'KR.13491208655302741918';
  const OPEN = Date.parse(`${USERNAME_SENDERS_OPEN_DATE}T00:00:00+09:00`);
  const incoming = (id: string, body: string, seconds: number, extra: Record<string, unknown> = {}, from = OPEN) =>
    ({ id, from_user_id: USER_ID, timestamp: String(from / 1000 + seconds), type: 'text', text: { body }, ...extra });
  const run = (env: Record<string, string> = ENV, from = OPEN, testWordSha256?: string) => {
    const db = createFakeFirestore({});
    const notify = vi.fn(async (_text: string) => ({ ok: true }));
    let nowMs = from;
    const handler = createWhatsAppInboxHandler({ getEnv: () => env, now: () => nowMs, loadDb: async () => db, notify, testWordSha256 });
    const receive = async (message: unknown, seconds: number) => {
      nowMs = from + seconds * 1000 + 500;
      return (await handler(signedRequest(JSON.stringify(payload([message]))))).json();
    };
    const stored = () => Object.entries(db.__dump() as Record<string, Record<string, unknown>>)
      .filter(([path]) => path.startsWith('external_inbox_messages/')).map(([, data]) => data);
    return { db, notify, receive, stored };
  };
  it('stores nothing about them before the policy date, or when switched off', async () => {
    const before = OPEN - 10_000;
    for (const [env, from] of [[ENV, before], [{ ...ENV, WHATSAPP_INBOX_USERNAME_SENDERS: 'true' }, before],
      [{ ...ENV, WHATSAPP_INBOX_USERNAME_SENDERS: 'false' }, OPEN]] as const) {
      const context = run(env, from);
      expect(await context.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 0, {}, from), 0)).toMatchObject({ created: 0, ignored: 1 });
      expect(await context.receive(incoming('wamid.q', 'question', 2, {}, from), 2)).toMatchObject({ created: 0, ignored: 1 });
      expect(context.db.__dump()).toEqual({});
    }
    expect(readWhatsAppInboxConfig(ENV, OPEN - 1).usernameSenders).toBe(false);
    expect(readWhatsAppInboxConfig(ENV, OPEN).usernameSenders).toBe(true);
    expect(readWhatsAppInboxConfig({ ...ENV, WHATSAPP_INBOX_USERNAME_SENDERS: ' FALSE ' }, OPEN).usernameSenders).toBe(false);
  });
  describe('the operator tests it before the policy date', () => {
    const WORD = 'SYNTHETICTESTWORD234567ABC'; // made up here; the real one is only a hash in the code
    const HASH = createHash('sha256').update(WORD).digest('hex');
    const BEFORE = OPEN - 86_400_000;
    it('lets in only messages that begin with the test word, stored without the word', async () => {
      const context = run(ENV, BEFORE, HASH);
      const say = (id: string, body: string, second: number, extra = {}) => context.receive(incoming(id, body, second, extra, BEFORE), second);
      await say('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0);
      expect(await say('wamid.q', `${WORD} my test`, 2)).toMatchObject({ created: 1 });
      expect(context.stored()).toMatchObject([{ sender: USER_ID, text: 'my test' }]);
      expect(await say('wamid.plain', 'without the word', 4)).toMatchObject({ created: 0, ignored: 1 });
      const dump = JSON.stringify(context.db.__dump());
      expect(dump).not.toContain(WORD);
      expect(context.notify.mock.calls.flat().join()).not.toMatch(new RegExp(`${WORD}|${USER_ID}|my test`));
      const guest = { from_user_id: 'US.99999999999999' };
      for (const [index, body] of ['COCOTRIP SUPPORT START', 'question', 'WRONGTESTWORD2345678ABCDEF COCOTRIP SUPPORT START',
        `${WORD.toLowerCase()} COCOTRIP SUPPORT START`, ` ${WORD} COCOTRIP SUPPORT START`, WORD, `${WORD} `].entries()) {
        expect(await say(`wamid.g${index}`, body, 6 + index, guest), body).toMatchObject({ created: 0, ignored: 1 });
      }
      expect(JSON.stringify(context.db.__dump())).toBe(dump);
      await say('wamid.stop', `${WORD} STOP`, 20);
      expect(await say('wamid.after', `${WORD} after stop`, 22)).toMatchObject({ created: 0 });
      expect(context.stored()).toHaveLength(1);
    });
    it('does not know this made-up word by default, ends on the policy date, and obeys the off switch', async () => {
      for (const [env, from, hash] of [[ENV, BEFORE, undefined], [{ ...ENV, WHATSAPP_INBOX_USERNAME_SENDERS: 'false' }, BEFORE, HASH]] as const) {
        const context = run(env, from, hash);
        expect(await context.receive(incoming('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0, {}, from), 0)).toMatchObject({ created: 0, ignored: 1 });
        expect(context.db.__dump()).toEqual({});
      }
      expect(readWhatsAppInboxConfig(ENV, OPEN - 1)).toMatchObject({ usernameSenders: false, usernameTest: true });
      expect(readWhatsAppInboxConfig(ENV, OPEN)).toMatchObject({ usernameSenders: true, usernameTest: false });
      const after = run(ENV, OPEN, HASH);
      await after.receive(incoming('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0), 0);
      expect(await after.receive(incoming('wamid.q', 'question', 2), 2)).toMatchObject({ created: 0 });
      expect(after.db.__dump()).toEqual({});
    });
    it('never stores a message with the word in any other form or place, whoever sent it and whenever', async () => {
      const forms = [WORD, `${WORD} `, `${WORD}  `, `${WORD}  hi`, `${WORD}\nhi`, `${WORD} ${WORD} hi`, `${WORD}${WORD} hi`, `x${WORD} hi`,
        `hi ${WORD}`, `${WORD} hi ${WORD.toLowerCase()}`, `${WORD.toLowerCase()} hi`];
      const phone = { from: MESSAGE.from };
      for (const [from, sender, start, bodies] of [
        [BEFORE, phone, 'COCOTRIP SUPPORT START', [...forms, `${WORD} hi`]], // Meta sent the phone number as well
        [BEFORE, {}, `${WORD} COCOTRIP SUPPORT START`, forms],
        [OPEN, {}, 'COCOTRIP SUPPORT START', [...forms, `${WORD} hi`]], // the policy date has begun
        [OPEN, phone, 'COCOTRIP SUPPORT START', [...forms, `${WORD} hi`]],
      ] as const) {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const context = run(ENV, from, HASH);
        await context.receive(incoming('wamid.s', start, 0, sender, from), 0);
        const open = JSON.stringify(context.db.__dump());
        expect(open).toContain('active');
        for (const [index, body] of bodies.entries()) {
          expect(await context.receive(incoming(`wamid.f${index}`, body, 2 + index, sender, from), 2 + index), body).toMatchObject({ created: 0, ignored: 1 });
        }
        expect(JSON.stringify(context.db.__dump())).toBe(open);
        expect(log.mock.calls.flat().join().toUpperCase()).not.toContain(WORD);
        log.mockRestore();
        // The session itself still works for an ordinary message, or for the allowed form.
        expect(await context.receive(incoming('wamid.ok', from === BEFORE && !('from' in sender) ? `${WORD} fine` : 'fine', 40, sender, from), 40)).toMatchObject({ created: 1 });
      }
    });
    it('judges each message of one delivery by itself', async () => {
      const db = createFakeFirestore({});
      const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => BEFORE + 10_000, loadDb: async () => db, notify: vi.fn(async () => ({ ok: true })), testWordSha256: HASH });
      const guest = { from_user_id: 'US.99999999999999' };
      const batch = [incoming('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0, {}, BEFORE), incoming('wamid.g', 'COCOTRIP SUPPORT START', 1, guest, BEFORE),
        incoming('wamid.t', `${WORD} my test`, 2, {}, BEFORE), incoming('wamid.h', 'guest question', 3, guest, BEFORE), incoming('wamid.p', 'no word', 4, {}, BEFORE),
        incoming('wamid.i', '', 5, { type: 'image', text: undefined, image: { id: '1', caption: `${WORD} photo` } }, BEFORE)];
      await handler(signedRequest(JSON.stringify(payload(batch))));
      const dump = db.__dump() as Record<string, Record<string, unknown>>;
      expect(Object.entries(dump).filter(([path]) => path.startsWith('external_inbox_messages/')).map(([, data]) => data)).toMatchObject([{ sender: USER_ID, text: 'my test' }]);
      expect(JSON.stringify(dump)).not.toMatch(new RegExp(`${WORD}|${guest.from_user_id}|guest question|no word`));
    });
    it('drops a test message that was sent just before the policy date and arrives after it', async () => {
      const from = OPEN - 10_000;
      const context = run(ENV, from, HASH);
      await context.receive(incoming('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0, {}, from), 0);
      expect(await context.receive(incoming('wamid.late', `${WORD} late`, 5, {}, from), 12)).toMatchObject({ created: 0, ignored: 1 });
      expect(await context.receive(incoming('wamid.plain', 'after midnight', 13, {}, from), 14)).toMatchObject({ created: 1 });
      expect(context.stored()).toMatchObject([{ sender: USER_ID, text: 'after midnight' }]);
      expect(JSON.stringify(context.db.__dump())).not.toContain(WORD);
    });
    it('makes no record under the user ID when a guest with a phone number sends STOP', async () => {
      const context = run(ENV, BEFORE, HASH);
      await context.receive(incoming('wamid.stop', 'STOP', 0, { from: MESSAGE.from }, BEFORE), 0);
      const dump = context.db.__dump() as Record<string, unknown>;
      expect(JSON.stringify(dump)).not.toContain(USER_ID);
      expect(Object.keys(dump).join()).not.toContain(sessionDocId('222', USER_ID));
    });
    it('ends the test consultation too when STOP comes with the phone number', async () => {
      const context = run(ENV, BEFORE, HASH);
      await context.receive(incoming('wamid.s', `${WORD} COCOTRIP SUPPORT START`, 0, {}, BEFORE), 0);
      await context.receive(incoming('wamid.stop', 'STOP', 5, { from: MESSAGE.from }, BEFORE), 5);
      expect(await context.receive(incoming('wamid.after', `${WORD} after stop`, 7, {}, BEFORE), 7)).toMatchObject({ created: 0 });
      expect(context.stored()).toEqual([]);
    });
  });
  it('needs the same START, keeps the user ID but not the username or name, and STOP ends it', async () => {
    const context = run();
    expect(await context.receive(incoming('wamid.early', 'before start', 0), 0)).toMatchObject({ created: 0 });
    expect(await context.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 1), 1)).toMatchObject({ created: 0 });
    expect(await context.receive(incoming('wamid.q', 'question', 3), 3)).toMatchObject({ created: 1 });
    expect(context.stored()).toMatchObject([{ sender: USER_ID, providerThreadId: USER_ID, text: 'question', whatsappSessionId: sessionDocId('222', USER_ID) }]);
    expect(JSON.stringify(context.db.__dump())).not.toContain('do not store');
    expect(context.notify.mock.calls.flat().join()).not.toContain(USER_ID);
    await context.receive(incoming('wamid.stop', 'STOP', 5), 5);
    expect(await context.receive(incoming('wamid.after', 'after stop', 7), 7)).toMatchObject({ created: 0 });
    expect(context.stored()).toHaveLength(1);
  });
  it('keeps using the phone number whenever Meta sends one', async () => {
    const context = run();
    await context.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 1, { from: MESSAGE.from }), 1);
    expect(await context.receive(incoming('wamid.q', 'question', 3, { from: MESSAGE.from }), 3)).toMatchObject({ created: 1 });
    expect(context.stored()).toMatchObject([{ sender: MESSAGE.from }]);
    expect(JSON.stringify(context.db.__dump())).not.toContain(USER_ID);
  });
  it('applies STOP and an exclusion made under the user ID when the phone number shows up later', async () => {
    const userSession = `whatsapp_inbox_sessions/${sessionDocId('222', USER_ID)}`;
    const context = run();
    await context.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 1), 1);
    await context.receive(incoming('wamid.stop', 'STOP', 3, { from: MESSAGE.from }), 3);
    expect(context.db.__dump()[userSession]).toMatchObject({ status: 'closed' });
    expect(await context.receive(incoming('wamid.after', 'after stop', 5), 5)).toMatchObject({ created: 0 });

    const excluded = run();
    await excluded.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 1), 1);
    const before = excluded.db.__dump()[userSession];
    await excluded.db.collection('whatsapp_inbox_sessions').doc(sessionDocId('222', USER_ID)).set({ ...before, status: 'blocked', closedAtMs: before.updatedAtMs });
    await excluded.receive(incoming('wamid.s2', 'COCOTRIP SUPPORT START', 3, { from: MESSAGE.from }), 3);
    expect(await excluded.receive(incoming('wamid.q2', 'question', 5, { from: MESSAGE.from }), 5)).toMatchObject({ created: 0 });
    expect(excluded.stored()).toEqual([]);
    expect(excluded.notify).not.toHaveBeenCalled();
  });
  it.each(['KR.ENT.11815799212886844830', 'kr.123', 'KR123', 'KR.', 'KR.a-b', `KR.${'1'.repeat(129)}`, 123, null])('drops a malformed or parent user ID %j', async value => {
    const context = run();
    expect(await context.receive(incoming('wamid.s', 'COCOTRIP SUPPORT START', 1, { from_user_id: value }), 1)).toMatchObject({ created: 0, ignored: 1 });
    expect(context.db.__dump()).toEqual({});
  });
});

describe('pinned inbound receipts and retries', () => {
  it('valid signed private conversation without an explicit session reads only the hashed session and writes nothing', async () => {
    const context = setup();
    expect(await (await context.handler(signedRequest())).json()).toMatchObject({ code: 'NO_NEW_MESSAGES', created: 0, ignored: 1 });
    expect(context.db.__stats.reads).toBe(1);
    expect(context.db.__dump()).toEqual({});
  });
  it.each(['history', 'smb_app_state_sync', 'smb_message_echoes'])('never opens a session from historical/contact/echo field %s', async field => {
    const input = payload([{ ...MESSAGE, text: { body: 'COCOTRIP SUPPORT START' } }]);
    input.entry[0].changes[0].field = field;
    const context = setup();
    expect((await context.handler(signedRequest(JSON.stringify(input)))).status).toBe(200);
    expect(context.loadDb).not.toHaveBeenCalled();
    expect(context.db.__dump()).toEqual({});
  });
  it.each(['echo', 'is_echo', 'history', 'is_history'])('ignores explicit replay/echo metadata %s before database access', async key => {
    const context = setup();
    const input = payload([{ ...MESSAGE, [key]: true, text: { body: 'COCOTRIP SUPPORT START' } }]);
    expect((await context.handler(signedRequest(JSON.stringify(input)))).status).toBe(200);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('rejects stale START before loading the database and accepts only the original exact command', async () => {
    const context = setup();
    const start = { ...MESSAGE, text: { body: 'COCOTRIP SUPPORT START' }, timestamp: String((NOW - 121_000) / 1000) };
    await context.handler(signedRequest(JSON.stringify(payload([start]))));
    expect(context.loadDb).not.toHaveBeenCalled();
    for (const body of ['COCOTRIP SUPPORT START\0', 'COCOTRIP SUPPORT START\n', ' COCOTRIP SUPPORT START']) {
      await context.handler(signedRequest(JSON.stringify(payload([{ ...MESSAGE, text: { body } }]))));
      expect(context.db.__dump()).toEqual({});
    }
    const response = await context.handler(signedRequest(JSON.stringify(payload([{ ...MESSAGE, text: { body: 'COCOTRIP SUPPORT START' } }]))));
    expect(await response.json()).toMatchObject({ created: 0 });
    expect(Object.keys(context.db.__dump())).toHaveLength(1);
    expect(JSON.stringify(context.db.__dump())).not.toContain('COCOTRIP SUPPORT START');
  });
  it.each([['999', '222'], ['111', '999']])('ignores another WABA/phone (%s/%s) with DB access zero', async (waba, phone) => {
    const context = setup();
    const result = await context.handler(signedRequest(JSON.stringify(payload([MESSAGE], waba, phone))));
    expect(result.status).toBe(200);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('excludes pre-start, future and expired receipts before SDK access', async () => {
    const env = { ...ENV, WHATSAPP_INBOX_CAPTURE_START_AT: '2026-08-01T00:00:00Z' };
    const context = setup(env);
    const messages = [Date.parse('2026-07-31T00:00:00Z'), NOW + 1000, NOW - 8 * 86_400_000]
      .map((timestamp, index) => ({ ...MESSAGE, id: String(index), timestamp: String(timestamp / 1000) }));
    const result = await context.handler(signedRequest(JSON.stringify(payload(messages))));
    expect(result.status).toBe(200);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('stores text or unsupported-media kind only, not profile, raw metadata, caption or download URL', async () => {
    const context = setup(ENV, true);
    const messages = [MESSAGE, { ...MESSAGE, id: 'image-1', type: 'image', text: { body: 'do not store mismatched text' }, image: { id: 'media-token', caption: 'private caption', url: 'https://example.invalid/download' } }];
    const result = await context.handler(signedRequest(JSON.stringify(payload(messages))));
    expect(await result.json()).toMatchObject({ created: 2 });
    const values = Object.entries(context.db.__dump()).filter(([path]) => path.startsWith('external_inbox_messages/')).map(([, data]) => data);
    expect(values).toHaveLength(2);
    expect(values.find(data => data.kind === 'image').text).toBe('');
    expect(JSON.stringify(values)).not.toMatch(/profile|do not store|media-token|caption|download/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('handles duplicates within one batch and replay without refreshing lastReceived', async () => {
    const context = setup(ENV, true);
    const raw = JSON.stringify(payload([MESSAGE, MESSAGE, { ...MESSAGE, id: 'second' }]));
    expect(await (await context.handler(signedRequest(raw))).json()).toMatchObject({ created: 2, ignored: 1 });
    const original = context.db.__dump();
    expect(await (await context.handler(signedRequest(raw))).json()).toMatchObject({ created: 0, duplicate: 2 });
    expect(context.db.__dump()).toEqual(original);
  });
  it('concurrent same webhook commits one message and absorbs the competing delivery', async () => {
    const context = setup(ENV, true);
    const barrier = makeBarrier(2);
    context.db.__beforeCommit = async ({ attempt }: { attempt: number }) => { if (attempt === 1) await barrier.wait(); };
    const responses = await Promise.all([context.handler(signedRequest()), context.handler(signedRequest())]);
    const results = await Promise.all(responses.map(result => result.json()));
    expect(results.reduce((total, result) => total + result.created, 0)).toBe(1);
    expect(results.reduce((total, result) => total + result.duplicate, 0)).toBe(1);
    expect(context.db.__version('external_inbox_state/whatsapp')).toBe(1);
  });
  it('accepts 1,000 one-message updates, then safely acknowledges their full replay', async () => {
    const context = setup(ENV, true);
    const batchedPayload = { object: 'whatsapp_business_account', entry: Array.from({ length: 1000 }, (_, index) => payload([{ ...MESSAGE, id: String(index) }]).entry[0]) };
    const raw = JSON.stringify(batchedPayload);
    expect(await (await context.handler(signedRequest(raw))).json()).toMatchObject({ created: 1000, duplicate: 0 });
    expect(context.db.__stats.transactions).toBe(5);
    expect(await (await context.handler(signedRequest(raw))).json()).toMatchObject({ created: 0, duplicate: 1000 });
  });
  it('returns 503 for partial batch save failure and retries only the unsaved item', async () => {
    const context = setup(ENV, true);
    let commits = 0;
    context.db.__beforeCommit = async () => { commits += 1; if (commits === 2) throw new Error('private diagnostic body'); };
    const raw = JSON.stringify(payload(Array.from({ length: 201 }, (_, index) => ({ ...MESSAGE, id: String(index) }))));
    const failed = await context.handler(signedRequest(raw));
    expect(failed.status).toBe(503);
    expect(await failed.text()).toBe('{"ok":false,"code":"INBOX_STORAGE_FAILED"}');
    context.db.__beforeCommit = null;
    expect(await (await context.handler(signedRequest(raw))).json()).toMatchObject({ created: 1, duplicate: 200 });
    expect(Object.keys(context.db.__dump()).filter(path => path.startsWith('external_inbox_messages/'))).toHaveLength(201);
  });
  it('returns 503, not receipt success, when the database is unavailable', async () => {
    const loadDb = vi.fn(async () => { throw new Error('synthetic private details'); });
    const handler = createWhatsAppInboxHandler({ getEnv: () => ENV, now: () => NOW, loadDb });
    const result = await handler(signedRequest());
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain('private');
  });
  it('rejects oversized batches before any message is committed', async () => {
    const context = setup();
    const result = await context.handler(signedRequest(JSON.stringify(payload(Array.from({ length: 1001 }, (_, index) => ({ ...MESSAGE, id: String(index) }))))));
    expect(result.status).toBe(413);
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('status-only callbacks do not count as a received inquiry or mark connection healthy', async () => {
    const context = setup();
    const result = await context.handler(signedRequest(JSON.stringify(payload([]))));
    expect(result.status).toBe(200);
    expect(context.db.__dump()).toEqual({});
    expect(context.loadDb).not.toHaveBeenCalled();
  });
  it('extractor never grants unsupported record provenance to the existing auto-reply workflow', () => {
    const extracted = extractWhatsAppInboxMessages(payload(), { config: readWhatsAppInboxConfig(ENV, NOW), wabaId: '111', nowMs: NOW });
    expect(extracted.messages[0]).not.toHaveProperty('autoAck');
    expect(extracted.messages[0]).not.toHaveProperty('eligibility');
    expect(extracted.messages[0]).not.toHaveProperty('vehicle');
  });
  it('does not select a 31-day-old new v2 receipt even if the legacy source window is 90 days', () => {
    const env = { ...ENV, WHATSAPP_INBOX_CAPTURE_START_AT: new Date(NOW - 40 * 86_400_000).toISOString(), WHATSAPP_INBOX_RETENTION_DAYS: '90' };
    const late = { ...MESSAGE, timestamp: String((NOW - 31 * 86_400_000) / 1000) };
    expect(extractWhatsAppInboxMessages(payload([late]), { config: readWhatsAppInboxConfig(env, NOW), wabaId: '111', nowMs: NOW }))
      .toEqual({ messages: [], ignored: 1, nonPhoneSender: 0 });
  });
  it('never logs or returns private callback, message or diagnostic values', async () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const context = setup();
    const result = await context.handler(signedRequest());
    const text = await result.text();
    for (const privateValue of [ENV.WHATSAPP_INBOX_APP_SECRET, ENV.WHATSAPP_INBOX_VERIFY_TOKEN, MESSAGE.from, MESSAGE.text.body]) {
      expect(text).not.toContain(privateValue);
    }
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
