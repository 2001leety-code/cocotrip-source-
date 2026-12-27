import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ doc: undefined as Record<string, unknown> | undefined, up: true, ids: [] as string[] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => (db.up ? {
    collection: () => ({ doc: (id: string) => { db.ids.push(id); return { set: async (d: Record<string, unknown>) => { db.doc = d; } }; } }),
    runTransaction: async (fn: (tx: unknown) => unknown) => fn({ get: async () => ({ data: () => db.doc }), set: (_ref: unknown, d: Record<string, unknown>) => { db.doc = d; } }),
  } : null),
}));

const TOKEN = '12345:synthetic-token';
const derived = createHmac('sha256', TOKEN).update('cocotrip:telegram-webhook:v1').digest('hex');
const PATH = '/api/telegram-webhook-driver';
const req = (value?: unknown) => ({ method: 'POST', body: {}, headers: value === undefined ? {} : { 'x-telegram-bot-api-secret-token': value } });

let info: Record<string, unknown>;
let calls: Array<{ method: string; body: Record<string, unknown> }>;
async function load() { vi.resetModules(); return import('../../api/_shared/telegram-bot.js'); }

beforeEach(() => {
  info = { url: `https://cocotripkr.com${PATH}`, pending_update_count: 1, max_connections: 40, allowed_updates: ['message', 'callback_query'] };
  calls = [];
  Object.assign(db, { doc: undefined, up: true, ids: [] });
  vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', '');
  vi.stubEnv('TELEGRAM_DRIVER_BOT_TOKEN', TOKEN);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    const method = url.split('/').pop() as string;
    calls.push({ method, body: JSON.parse(init.body) });
    return { json: async () => ({ ok: true, result: method === 'getWebhookInfo' ? info : true }) };
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('telegram webhook secret', () => {
  it('uses a value made from the bot token when none is set', async () => {
    const { verifyWebhookSecret } = await load();
    expect(derived).toMatch(/^[A-Za-z0-9_-]{1,256}$/);
    expect(verifyWebhookSecret(req(derived), TOKEN)).toBe(true);
    for (const v of [undefined, '', 'x', `${derived}0`, derived.toUpperCase(), [derived]]) expect(verifyWebhookSecret(req(v), TOKEN)).toBe(false);
    expect(verifyWebhookSecret(req(derived), '67890:another-token')).toBe(false);
    expect(verifyWebhookSecret(req(''), '')).toBe(false);
    expect(verifyWebhookSecret(req(), undefined as never)).toBe(false);
  });
  it('uses the configured value when there is one', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'synthetic-fixed-value');
    const { verifyWebhookSecret, refreshWebhookRegistration } = await load();
    expect(verifyWebhookSecret(req('synthetic-fixed-value'), TOKEN)).toBe(true);
    expect(verifyWebhookSecret(req(derived), TOKEN)).toBe(false);
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('telegram webhook registration refresh', () => {
  it('registers the same address again with the secret and keeps waiting messages', async () => {
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['getWebhookInfo', 'setWebhook']);
    expect(calls[1].body).toEqual({ url: info.url, secret_token: derived, max_connections: 40, allowed_updates: ['message', 'callback_query'] });
  });
  it('also registers when the last delivery failed a moment ago, and on the www address', async () => {
    info = { url: `https://www.cocotripkr.com${PATH}/`, pending_update_count: 0, last_error_date: Math.floor(Date.now() / 1000) - 5 };
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(true);
    expect(calls[1].body).toEqual({ url: info.url, secret_token: derived });
  });
  it('changes nothing while deliveries are fine', async () => {
    info = { ...info, pending_update_count: 0, last_error_date: Math.floor(Date.now() / 1000) - 3600 };
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['getWebhookInfo']);
  });
  it('answers false when Telegram does not respond', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('slow', 'TimeoutError'); }));
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
  });
  it('runs once in ten minutes per webhook, across servers', async () => {
    const first = await load();
    expect(await first.refreshWebhookRegistration(TOKEN, PATH)).toBe(true);
    expect(db.ids).toEqual(['webhook-telegram-webhook-driver']);
    expect(await first.refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    const second = await load();
    expect(await second.refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls.filter((c) => c.method === 'setWebhook')).toHaveLength(1);
    expect(Number(db.doc?.nextAtMs) - Date.now()).toBeGreaterThan(9 * 60_000);
    db.doc = { nextAtMs: Date.now() - 1 };
    const later = await load();
    expect(await later.refreshWebhookRegistration(TOKEN, PATH)).toBe(true);
  });
  it.each([
    ['answers no', async () => ({ json: async () => ({ ok: false, description: 'busy' }) })],
    ['stays silent', async () => { throw new DOMException('slow', 'TimeoutError'); }],
  ])('waits one minute, not ten, when Telegram %s', async (_name, answer) => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => (url.endsWith('setWebhook') ? answer() : ok(url, init as never))));
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    const wait = Number(db.doc?.nextAtMs) - Date.now();
    expect(wait).toBeGreaterThan(50_000);
    expect(wait).toBeLessThanOrEqual(60_000);
    vi.stubGlobal('fetch', ok);
    const other = await load();
    expect(await other.refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    db.doc = { nextAtMs: Date.now() - 1 };
    const later = await load();
    expect(await later.refreshWebhookRegistration(TOKEN, PATH)).toBe(true);
  });
  it('lets only one of several servers register', async () => {
    const servers = [await load(), await load(), await load()];
    const done = await Promise.all(servers.map((one) => one.refreshWebhookRegistration(TOKEN, PATH)));
    expect(done.filter(Boolean)).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'setWebhook')).toHaveLength(1);
  });
  it('does not register without the shared record', async () => {
    db.up = false;
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls.map((c) => c.method)).not.toContain('setWebhook');
  });
  it.each([
    ['', 'not connected'], ['https://example.com/api/telegram-webhook-driver', 'another host'],
    ['https://cocotripkr.com/api/other', 'another path'], ['https://cocotripkr.com.example.com/api/telegram-webhook-driver', 'look-alike'],
    ['https://someone.vercel.app/api/telegram-webhook-driver', 'any Vercel address'], ['https://cocotripkr.com:8443/api/telegram-webhook-driver', 'another port'], ['http://cocotripkr.com/api/telegram-webhook-driver', 'http'],
  ])('leaves a bot connected elsewhere alone: "%s" (%s)', async (url) => {
    info.url = url;
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls.map((c) => c.method)).not.toContain('setWebhook');
  });
  it('does nothing outside production', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const { refreshWebhookRegistration } = await load();
    expect(await refreshWebhookRegistration(TOKEN, PATH)).toBe(false);
    expect(calls).toEqual([]);
  });
});
