import { OWNER_VIEW_FIELDS } from '../../api/_shared/owner-alert-view.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createECDH } from 'node:crypto';
import {
  OWNER_SOURCES, OWNER_SOURCE_FIELDS, eventFromSource, isOwnerAdmin, openOwnerCursor, ownerHash,
  ownerPayload, readOwnerNotificationConfig, sealOwnerCursor, sourceTime, timeAtMs, validateOwnerSubscription,
} from '../../api/_shared/owner-notification-policy.js';
import {
  OWNER_CONTROL_COLLECTION, OWNER_EVENT_COLLECTION, OWNER_LEASE_MS, OWNER_URGENT_EVENT_COLLECTION, deliverOwnerEvent, newOwnerEvent,
  ownerEventId, sendSingleOwnerPush,
} from '../../api/_shared/owner-notification-delivery.js';
import ownerHandler, { ownerNotificationSweepTask } from '../../api/_crons/owner-notification-sweep.js';
import { inboxCaseId, nextInboxCaseOnMessage, transitionInboxCase } from '../../api/_shared/external-inbox-retention.js';
import { buildCartChildBookings } from '../../api/_shared/cart-capture.js';

const transport = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock('web-push', () => ({ default: transport }));
const authorize = vi.hoisted(() => vi.fn());
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: authorize }));
const PRIVATE = 'fake-customer-email-phone-order-do-not-copy';
const EPOCH = Date.parse('2026-09-07T00:00:00.000Z');
const UID = 'fake-owner';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-controller-endpoint';
const SUB_ID = `${UID}_${Buffer.from(ENDPOINT).toString('base64').slice(-32)}`;
const key = (size: number, byte = 4) => Buffer.alloc(size, byte).toString('base64url');
const environment = () => ({
  OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_UID: UID,
  OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID, OWNER_NOTIFICATION_LANGUAGE: 'ko', OWNER_NOTIFICATION_RETENTION_DAYS: '7',
  ADMIN_EMAIL: 'fake-owner@example.invalid', CRON_SECRET: 'fake-only-cursor-secret-with-32-characters',
  VAPID_PUBLIC_KEY: key(65), VITE_VAPID_PUBLIC_KEY: key(65), VAPID_PRIVATE_KEY: key(32),
});
const subscription = () => ({ uid: UID, endpoint: ENDPOINT, keys: { p256dh: key(65), auth: key(16) }, userAgent: PRIVATE });
const userRecord = () => ({ uid: UID, email: 'fake-owner@example.invalid', emailVerified: true, disabled: false, customClaims: {} });
type Row = Record<string, unknown>;
type Ref = { path: string; id: string; get: () => Promise<ReturnType<typeof snapshot>> };
function snapshot(ref: Ref, row: Row | undefined) {
  return { id: ref.id, ref, exists: Boolean(row), data: () => row && structuredClone(row) };
}
function compare(a: unknown, b: unknown): number {
  if (a && b && typeof a === 'object' && typeof b === 'object' && 'seconds' in a && 'seconds' in b) {
    const left = a as { seconds: number; nanoseconds: number };
    const right = b as { seconds: number; nanoseconds: number };
    return left.seconds - right.seconds || left.nanoseconds - right.nanoseconds;
  }
  return a === b ? 0 : (a as number) < (b as number) ? -1 : 1;
}

/** Strict in-memory Firestore double: projections, tuple cursors, staged atomic commits, no SDK/network. */
function memoryStore() {
  const records = new Map<string, Row>();
  const writes: string[] = [];
  const reads: string[] = [];
  const queries: { collection: string; fields: string[]; orders: string[]; after: unknown[] }[] = [];
  const failedCollections = new Set<string>();
  const failedDocuments = new Set<string>();
  let failCommit = false;
  let failEventCommit = false;
  let failReads = false;
  let chain = Promise.resolve();
  const ref = (filename: string): Ref => ({ path: filename, id: filename.split('/').at(-1) || '',
    get: async () => { reads.push(filename); if (failReads || failedDocuments.has(filename)) throw new Error(PRIVATE); return snapshot(ref(filename), records.get(filename)); } });
  const apply = (kind: string, target: Ref, data: Row) => {
    const alertCleanup = kind === 'delete' && target.path.startsWith('owner_alerts/');
    if (!alertCleanup && ![OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION, OWNER_CONTROL_COLLECTION].includes(target.path.split('/')[0])) throw new Error('SOURCE_WRITE_FORBIDDEN');
    writes.push(target.path);
    if (kind === 'delete') { records.delete(target.path); return; }
    if (kind === 'create' && records.has(target.path)) throw new Error('ALREADY_EXISTS');
    const row = kind === 'update' ? structuredClone(records.get(target.path) || {}) : {};
    for (const [field, v] of Object.entries(data)) {
      if (field.includes('.')) {
        const [group, leaf] = field.split('.');
        row[group] = { ...(row[group] as Row || {}), [leaf]: v };
      }
      else row[field] = v;
    }
    records.set(target.path, row);
  };
  const db = {
    collection: (name: string) => {
      const predicates: [string, string, unknown][] = [];
      const orders: string[] = [];
      let fields: string[] = [];
      let after: unknown[] = [];
      let maximum = 1000;
      const query = {
        doc: (id: string) => ref(`${name}/${id}`),
        where: (field: string, operator: string, value: unknown) => { predicates.push([field, operator, value]); return query; },
        orderBy: (field: string) => { orders.push(field); return query; },
        select: (...projection: string[]) => { fields = projection; return query; },
        startAfter: (...cursor: unknown[]) => { after = cursor; return query; },
        limit: (count: number) => { maximum = count; return query; },
        get: async () => {
          if (failReads || failedCollections.has(name)) throw new Error(PRIVATE);
          queries.push({ collection: name, fields: [...fields], orders: [...orders], after: [...after] });
          const extract = (filename: string, row: Row, field: string) => field === '__name__' ? filename.split('/').at(-1) : row[field];
          const rows = [...records].filter(([filename, row]) => filename.startsWith(`${name}/`) && !filename.slice(name.length + 1).includes('/')
            && predicates.every(([field, operator, expected]) => {
              const actual = extract(filename, row, field);
              if (actual === undefined) return false;
              const delta = compare(actual, expected);
              return operator === '==' ? delta === 0 : operator === '>=' ? delta >= 0 : operator === '<=' ? delta <= 0 : false;
            }) && orders.every((field) => extract(filename, row, field) !== undefined))
            .sort(([a, av], [b, bv]) => orders.reduce((delta, field) => delta || compare(extract(a, av, field), extract(b, bv, field)), 0))
            .filter(([filename, row]) => !after.length || orders.reduce((delta, field, index) => delta || compare(extract(filename, row, field), after[index]), 0) > 0)
            .slice(0, maximum);
          return { docs: rows.map(([filename, row]) => snapshot(ref(filename), fields.length
            ? Object.fromEntries(fields.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]])) : row)) };
        },
      };
      return query;
    },
    runTransaction: async <T,>(run: (tx: { get: (target: Ref) => Promise<ReturnType<typeof snapshot>>;
      create: (target: Ref, data: Row) => void; update: (target: Ref, data: Row) => void; delete: (target: Ref) => void }) => Promise<T>): Promise<T> => {
      const previous = chain;
      let release: () => void = () => {};
      chain = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        const staged: [string, Ref, Row][] = [];
        const answer = await run({
          get: async (target) => { if (staged.length) throw new Error('READ_AFTER_WRITE'); return target.get(); },
          create: (target, data) => { staged.push(['create', target, data]); },
          update: (target, data) => { staged.push(['update', target, data]); },
          delete: (target) => { staged.push(['delete', target, {}]); },
        });
        if (failCommit || (failEventCommit && staged.some(([, target]) => target.path.startsWith(`${OWNER_EVENT_COLLECTION}/`)))) throw new Error(PRIVATE);
        staged.forEach(([kind, target, data]) => apply(kind, target, data));
        return answer;
      } finally { release(); }
    },
  };
  return { db, records, writes, reads, queries, failedCollections, failedDocuments,
    setFailCommit: (value: boolean) => { failCommit = value; }, setFailEventCommit: (value: boolean) => { failEventCommit = value; },
    setFailReads: (value: boolean) => { failReads = value; } };
}
function fixture() {
  const store = memoryStore();
  const env = environment();
  const config = readOwnerNotificationConfig(env);
  const auth = { getUser: vi.fn(async () => userRecord()) };
  const services = { db: store.db, auth, documentId: '__name__', timestamp: (time: Row) => time };
  const device = validateOwnerSubscription(SUB_ID, subscription(), config);
  store.records.set(`push_subscriptions/${SUB_ID}`, subscription());
  let current = EPOCH;
  const now = () => current;
  const send = vi.fn(async () => ({ outcome: 'accepted' }));
  const loadServices = vi.fn(async () => services);
  const run = () => ownerNotificationSweepTask({ env, now, send, loadServices });
  return { ...store, env, config, auth, services, device, now, send, loadServices, run,
    setNow: (next: number) => { current = next; },
    seed: (source: string, id: string, data: Row = {}) => store.records.set(`${source}/${id}`, {
      createdAt: source === 'mood_bookings' ? EPOCH + 1000 : timeAtMs(EPOCH + 1000),
      status: source.includes('inquiries') || source === 'cs_tickets' ? 'NEW' : 'CONFIRMED',
      name: PRIVATE, email: PRIVATE, phone: PRIVATE, amount: PRIVATE, memo: PRIVATE, ...data,
    }),
    ledger: () => [...store.records].filter(([filename]) => filename.startsWith(`${OWNER_EVENT_COLLECTION}/`)),
    // Source scans carry a field projection; expired-row cleanup of this worker's own collections does not.
    scans: () => store.queries.filter((query) => query.fields.length > 0),
    urgent: () => [...store.records].filter(([filename]) => filename.startsWith(`${OWNER_URGENT_EVENT_COLLECTION}/`)),
  };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); transport.sendNotification.mockReset(); authorize.mockReset(); });

describe('explicit owner-only activation and privacy policy', () => {
  it.each(['', 'false', 'TRUE', '1', undefined])('OFF (%s) performs zero service initialization, reads and sends', async (flag) => {
    const f = fixture();
    const result = await ownerNotificationSweepTask({ env: { ...f.env, OWNER_EVENT_PUSH_ENABLED: flag }, loadServices: f.loadServices, send: f.send });
    expect(result).toEqual({ ok: true, enabled: false, code: 'DISABLED' });
    expect(f.loadServices).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled(); expect(f.reads).toEqual([]);
  });
  it.each(['OWNER_NOTIFICATION_UID', 'OWNER_NOTIFICATION_SUBSCRIPTION_ID', 'OWNER_NOTIFICATION_LANGUAGE', 'OWNER_NOTIFICATION_RETENTION_DAYS',
    'ADMIN_EMAIL', 'CRON_SECRET', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VITE_VAPID_PUBLIC_KEY'])('missing %s is closed before I/O', async (field) => {
    const f = fixture();
    const result = await ownerNotificationSweepTask({ env: { ...f.env, [field]: '' }, loadServices: f.loadServices, send: f.send });
    expect(result.ok).toBe(false); expect(f.loadServices).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
  it.each(['preview', 'development', undefined])('cannot activate in %s', (deployment) => {
    expect(readOwnerNotificationConfig({ ...environment(), VERCEL_ENV: deployment }).code).toBe('PRODUCTION_REQUIRED');
  });
  it.each(['0', '-1', '91', '7x', '7.5', ''])('requires a bounded explicit retention: %s', (days) => {
    expect(readOwnerNotificationConfig({ ...environment(), OWNER_NOTIFICATION_RETENTION_DAYS: days }).enabled).toBe(false);
  });
  it('uses ADMIN_EMAIL fallback and the actual server admin claim predicate, not frontend email alone', () => {
    const config = readOwnerNotificationConfig({ ...environment(), ADMIN_EMAIL: '', VITE_ADMIN_EMAIL: 'fake-owner@example.invalid' });
    expect(config.enabled).toBe(true);
    expect(isOwnerAdmin(userRecord(), config)).toBe(true);
    expect(isOwnerAdmin({ ...userRecord(), email: 'another@example.invalid', customClaims: { admin: true } }, config)).toBe(true);
    for (const changes of [{ disabled: true }, { emailVerified: false }, { uid: 'other' }, { email: '' }, { email: 'other@example.invalid' }]) {
      expect(isOwnerAdmin({ ...userRecord(), ...changes }, config)).toBe(false);
    }
  });
  it('requires exact account, namespace, endpoint-derived ID and keys for the selected one device', () => {
    const config = readOwnerNotificationConfig(environment());
    expect(validateOwnerSubscription(SUB_ID, subscription(), config)).toBeTruthy();
    expect(validateOwnerSubscription(SUB_ID, { ...subscription(), uid: `${UID}_other` }, config)).toBeNull();
    expect(validateOwnerSubscription(`${SUB_ID}_other`, subscription(), config)).toBeNull();
    expect(validateOwnerSubscription(SUB_ID, { ...subscription(), keys: {} }, config)).toBeNull();
    expect(validateOwnerSubscription(SUB_ID, { ...subscription(), endpoint: ENDPOINT + '-other' }, config)).toBeNull();
  });
  it.each(['http://fcm.googleapis.com/fcm/send/x', 'https://127.0.0.1/fcm/send/x', 'https://fcm.googleapis.com.evil.invalid/fcm/send/x',
    'https://fcm.googleapis.com/fcm/send/x?secret=fake', 'https://fcm.googleapis.com/fcm/send/x#fake',
    'https://fake:secret@fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:444/fcm/send/x', 'https://fcm.googleapis.com/other'])('rejects endpoint %s', (endpoint) => {
    expect(validateOwnerSubscription(SUB_ID, { ...subscription(), endpoint }, readOwnerNotificationConfig(environment()))).toBeNull();
  });
  it.each(['ko', 'en', 'ja', 'zh'])('constructs only fixed PII-free %s payloads', (language) => {
    for (const source of OWNER_SOURCES) {
      const data = source.name === 'external_inbox_messages'
        ? { channel: 'email', accountId: 'company@example.invalid', receivedAtMs: EPOCH, sourceAtMs: EPOCH, expiresAtMs: EPOCH + 86_400_000 }
        : source.name === 'chat_sessions'
          ? { ownerNotificationEligible: true }
          : source.name === 'owner_alerts' ? { kind: 'refund' }
          : { status: source.name.includes('inquiries') || source.name === 'cs_tickets' ? 'new' : 'confirmed' };
      const event = eventFromSource(source.name, PRIVATE, { ...data, name: PRIVATE, email: PRIVATE });
      const payload = ownerPayload(event.kind, event.eventKey, language);
      expect(Object.keys(payload).sort()).toEqual(['body', 'tag', 'title', 'url']);
      expect(payload.url).toBe('/admin/ai-center');
      expect(JSON.stringify(payload)).not.toContain(PRIVATE);
      expect(payload.tag).toMatch(/^owner-[a-f0-9]{64}$/);
    }
    expect(ownerPayload('mail', ownerHash('x'), language)).toBeNull();
    expect(ownerPayload('booking', PRIVATE, language)).toBeNull();
  });
  it.each([{ isTest: true }, { testMode: true }, { paypalEnvironment: 'sandbox' }, { status: 'refunded' }, { status: 'cancelled' }, { status: 'completed' }])('excludes test/closed sources (%j)', (changes) => {
    expect(eventFromSource('bookings', 'fake-order', { status: 'CONFIRMED', ...changes })).toBeNull();
  });
  it('deduplicates pending mirrors and cart children, but separates MOOD and inquiries', () => {
    const pending = eventFromSource('pending_bookings', 'fake-order', { status: 'AWAITING_VERIFICATION' });
    expect(eventFromSource('bookings', 'fake-order', { status: 'CONFIRMED' })).toEqual(pending);
    expect(eventFromSource('bookings', 'child-a', { status: 'CONFIRMED', parentOrderID: 'fake-order' })).toEqual(pending);
    expect(eventFromSource('bookings', 'child-b', { status: 'CONFIRMED', parentOrderID: 'fake-order' })).toEqual(pending);
    expect(eventFromSource('mood_bookings', 'fake-order', { status: 'confirmed' })?.eventKey).not.toBe(pending.eventKey);
  });
});

describe('authenticated encrypted exact resume cursor', () => {
  it('preserves nanoseconds and document ID while hiding both in fresh randomized ciphertext', () => {
    const config = readOwnerNotificationConfig(environment());
    const cursor = { time: { seconds: 100, nanoseconds: 123456789 }, id: PRIVATE };
    const first = sealOwnerCursor(cursor, config, 'bookings');
    const second = sealOwnerCursor(cursor, config, 'bookings');
    expect(first).not.toEqual(second);
    expect(first).not.toContain(PRIVATE);
    expect(Buffer.from(first, 'base64url').toString()).not.toContain(PRIVATE);
    expect(openOwnerCursor(first, config, 'bookings')).toEqual(cursor);
  });
  it('preserves numeric MOOD timestamps, including an initial null ID', () => {
    const config = readOwnerNotificationConfig(environment());
    const cursor = { time: { ms: EPOCH }, id: null };
    expect(openOwnerCursor(sealOwnerCursor(cursor, config, 'mood_bookings'), config, 'mood_bookings')).toEqual(cursor);
  });
  it.each(['secret', 'scope', 'source', 'iv', 'tag', 'ciphertext', 'truncate'])('rejects %s tampering with a fixed nonsecret error', (change) => {
    const config = readOwnerNotificationConfig(environment());
    let sealed = sealOwnerCursor({ time: timeAtMs(EPOCH), id: PRIVATE }, config, 'bookings');
    let source = 'bookings';
    if (change === 'secret') config.cursorSecret = 'different-private-cursor-secret-with-32-characters';
    else if (change === 'scope') config.scope = ownerHash('other-scope');
    else if (change === 'source') source = 'pending_bookings';
    else if (change === 'truncate') sealed = sealed.slice(0, -20);
    else {
      const bytes = Buffer.from(sealed, 'base64url');
      bytes[change === 'iv' ? 0 : change === 'tag' ? 12 : 28] ^= 1;
      sealed = bytes.toString('base64url');
    }
    expect(() => openOwnerCursor(sealed, config, source)).toThrow('CURSOR_INVALID');
  });
  it.each([{ seconds: 1, nanoseconds: -1 }, { seconds: 1, nanoseconds: 1e9 }, { seconds: -1, nanoseconds: 0 }, {}])('rejects invalid timestamp %j', (time) => {
    expect(sourceTime(time)).toBeNull();
  });
});

describe('metadata scanner, cutover and atomic queue/cursor', () => {
  it('initializes without scanning or sending historical records, then scans new metadata only', async () => {
    const f = fixture();
    f.seed('bookings', 'old', { createdAt: timeAtMs(EPOCH - 1000) });
    expect((await f.run()).code).toBe('INITIALIZED'); expect(f.scans()).toEqual([]); expect(f.send).not.toHaveBeenCalled();
    f.seed('bookings', PRIVATE);
    f.setNow(EPOCH + 300_000);
    const result = await f.run();
    expect(result).toMatchObject({ ok: true, scanned: 1, accepted: 1 });
    expect(f.ledger()).toHaveLength(1);
    // The number of the booking is kept only sealed (owner-alert-ref.js).
    expect(JSON.stringify(f.ledger())).not.toContain(PRIVATE);
    expect(JSON.stringify(f.send.mock.calls)).not.toContain(PRIVATE);
    expect(JSON.stringify(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`))).not.toContain(PRIVATE);
    // Read once by number, only for what is announced now: never the name, contact or message columns.
    for (const query of f.queries.filter((entry) => entry.collection === 'bookings' && !entry.orders.length)) {
      expect(query.fields).toEqual(OWNER_VIEW_FIELDS.bookings);
      for (const field of ['customerName', 'userEmail', 'payerEmail', 'customerEmail', 'customerPhone', 'phone', 'email', 'name']) expect(query.fields).not.toContain(field);
    }
    for (const query of f.queries.filter((entry) => entry.orders.length && OWNER_SOURCES.some((spec) => spec.name === entry.collection)
      && !(entry.collection === 'owner_alerts' && !entry.fields.length)) /* retention cleanup, not a scan */) {
      const spec = OWNER_SOURCES.find((source) => source.name === query.collection);
      expect(query.orders).toEqual([spec?.timeField, '__name__']);
      expect(query.fields.length).toBeGreaterThan(0);
      expect(query.fields.every((field) => OWNER_SOURCE_FIELDS.includes(field))).toBe(true);
      expect(query.fields).not.toEqual(expect.arrayContaining(['name', 'email', 'phone', 'amount', 'memo']));
    }
    expect(f.writes.every((filename) => filename.startsWith('owner_notification_'))).toBe(true);
    expect(f.send.mock.calls[0][0]).toEqual({ endpoint: ENDPOINT, keys: subscription().keys });
  });

  it('starts newly added inbox and webchat sources at upgrade time and never backfills them', async () => {
    const f = fixture();
    Object.assign(f.env, {
      COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: 'cocotripkr@gmail.com',
      COMPANY_GMAIL_INBOX_CLIENT_ID: 'fake-client', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secret',
      COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-token', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z',
      COMPANY_GMAIL_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const control = f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`) as Row;
    control.sourceSchemaVersion = 1;
    delete (control.cursors as Row).external_inbox_messages;
    delete (control.cursors as Row).chat_sessions;
    delete (control.cursors as Row).owner_alerts;
    f.records.set('external_inbox_messages/old-receipt', {
      channel: 'email', accountId: 'cocotripkr@gmail.com', receivedAtMs: EPOCH - 1000, sourceAtMs: EPOCH - 1000, expiresAtMs: EPOCH + 86_400_000,
    });
    f.records.set('chat_sessions/old-session', { ownerNotificationEligible: true, ownerNotificationAt: timeAtMs(EPOCH - 1000) });
    f.setNow(EPOCH + 300_000);
    expect((await f.run()).code).toBe('CHECKED');
    expect(f.ledger()).toHaveLength(0);
    expect(f.send).not.toHaveBeenCalled();
    expect(Object.keys((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors || {}) as Row))
      .toEqual(OWNER_SOURCES.map((source) => source.name));
  });

  describe('urgent alerts (owner_alerts)', () => {
    const DAY = 86_400_000;
    const control = (f: ReturnType<typeof fixture>) => f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`) as Row;
    const alert = (f: ReturnType<typeof fixture>, id: string, createdAtMs: number, data: Row = {}) =>
      f.records.set(`owner_alerts/${id}`, { kind: 'refund', createdAtMs, ...data });

    it('starts on an existing control row: rows since the deployment count, older than a day never, only fixed text leaves', async () => {
      const f = fixture(); await f.run();
      delete (control(f).cursors as Row).owner_alerts; // written by the deployment before urgent alerts
      const at = EPOCH + 5 * DAY;
      alert(f, 'old', at - DAY - 1);
      alert(f, 'before-first-sweep', at - 240_000, { name: PRIVATE, email: PRIVATE });
      f.setNow(at);
      expect((await f.run()).accepted).toBe(1);
      expect(f.urgent()).toHaveLength(1);
      const payload = JSON.stringify(f.send.mock.calls[0][1]);
      expect(payload).toContain('환불');
      expect(payload).not.toContain(PRIVATE);
      // The stored row stays one that the previous deployment accepts, so a rollback does not stop owner push.
      expect(control(f).sourceSchemaVersion).toBe(2);
      expect(control(f).nextSource as number).toBeLessThan(7);
      f.setNow(at + 300_000); await f.run();
      expect(f.send).toHaveBeenCalledTimes(1);
    });

    it('queues urgent kinds apart, so they do not wait behind other events and an older deployment never meets them', async () => {
      const f = fixture(); await f.run();
      for (let i = 0; i < 9; i++) f.seed('charter_inquiries', `inquiry-${i}`);
      alert(f, 'refund', EPOCH + 200_000);
      f.setNow(EPOCH + 300_000); await f.run();
      expect(JSON.stringify(f.send.mock.calls[0][1])).toContain('환불');
      expect(f.urgent()).toHaveLength(1);
      expect(f.ledger().every(([, row]) => ['booking', 'inquiry'].includes(row.kind as string))).toBe(true);
    });

    it('after a long stop: pushes nothing older than a day, then works through a backlog longer than one page', async () => {
      const f = fixture(); await f.run();
      const at = EPOCH + 40 * DAY;
      for (let i = 0; i < 12; i++) alert(f, `stale-${String(i).padStart(2, '0')}`, at - 3 * DAY + i);
      for (let i = 0; i < 14; i++) alert(f, `fresh-${String(i).padStart(2, '0')}`, at - 600_000 + i);
      for (let run = 0; run < 8; run++) { f.setNow(at + run * 300_000); expect((await f.run()).ok).toBe(true); }
      expect(f.urgent()).toHaveLength(14);
      expect(f.send).toHaveBeenCalledTimes(14);
    });

    it('drops a queued urgent push that has waited for more than a day, but still sends a waiting booking', async () => {
      const f = fixture(); await f.run();
      f.send.mockImplementation(async () => ({ outcome: 'retryable' }));
      alert(f, 'refund', EPOCH + 200_000); f.seed('bookings', 'waiting');
      f.setNow(EPOCH + 300_000); await f.run();
      f.send.mockClear(); f.send.mockImplementation(async () => ({ outcome: 'accepted' }));
      f.setNow(EPOCH + 2 * DAY); await f.run();
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(f.send.mock.calls[0][1])).toContain('새 예약');
      expect(f.urgent()[0][1]).toMatchObject({ status: 'manual_required', outcomeCode: 'ATTEMPTS_OR_AGE_LIMIT' });
    });

    it('counts the day from when it happened: a late or retried push never shows an older refund, on the server or at the provider', async () => {
      const f = fixture(); await f.run();
      const at = EPOCH + 5 * DAY; const HOUR = 3_600_000;
      f.send.mockImplementation(async () => ({ outcome: 'retryable' }));
      alert(f, 'refund', at - 23 * HOUR); f.seed('bookings', 'waiting');
      f.setNow(at); await f.run();
      const options = () => f.send.mock.calls.map((call) => (call as unknown as unknown[])[3]);
      const sendId = expect.stringMatching(/^[a-f0-9-]{36}$/);
      expect(options()).toEqual([{ ttlSeconds: 3600, sendId }, { sendId }]);
      expect(f.urgent()[0][1]).toMatchObject({ status: 'retryable', occurredAtMs: at - 23 * HOUR, queuedAtMs: at });
      f.send.mockClear(); f.setNow(at + HOUR); await f.run();
      expect(options()).toEqual([{ sendId }]); // only the booking is tried again
      expect(f.urgent()[0][1].status).toBe('manual_required');
    });

    it.each([11, 25, 60])('removes %i expired rows of each kind over several runs and nothing within the period', async (count) => {
      const f = fixture(); await f.run();
      const at = EPOCH + 40 * DAY;
      for (let i = 0; i < count; i++) {
        alert(f, `expired-${i}`, at - 8 * DAY - i);
        for (const kind of ['refund', 'inquiry']) {
          const event = { kind, eventKey: ownerHash(kind, 'expired', i) };
          f.records.set(`${kind === 'refund' ? OWNER_URGENT_EVENT_COLLECTION : OWNER_EVENT_COLLECTION}/${ownerEventId(event, f.config, f.device)}`,
            { ...newOwnerEvent(event, f.config, f.device, at - 8 * DAY), status: 'accepted', nextAttemptAtMs: Number.MAX_SAFE_INTEGER });
        }
      }
      alert(f, 'kept', at - 2 * DAY);
      let removed = 0;
      for (let run = 0; run < Math.ceil(count / 25); run++) { f.setNow(at + run * 300_000); removed += (await f.run()).removed; }
      expect(removed).toBe(count * 3);
      expect([...f.records.keys()].filter((name) => name.startsWith('owner_alerts/'))).toEqual(['owner_alerts/kept']);
      expect(f.send).not.toHaveBeenCalled();
    });
  });

  it('reads urgent alerts first in every run and keeps the stored rotation inside the previous seven sources', async () => {
    const f = fixture(); await f.run();
    for (let run = 1; run <= 9; run++) {
      f.setNow(EPOCH + run * 300_000); f.queries.length = 0;
      expect((await f.run()).code).toBe('CHECKED');
      expect(f.queries[0].collection).toBe('owner_alerts');
      expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.nextSource as number).toBeLessThan(7);
    }
  });

  it('removes only urgent-alert rows older than the retention period', async () => {
    const f = fixture(); await f.run();
    const later = EPOCH + 20 * 86_400_000;
    f.records.set('owner_alerts/old', { kind: 'refund', createdAtMs: later - 8 * 86_400_000 });
    f.records.set('owner_alerts/recent', { kind: 'refund', createdAtMs: later - 2 * 86_400_000 });
    f.seed('bookings', 'kept', { createdAt: timeAtMs(EPOCH + 1000) });
    f.setNow(later);
    expect((await f.run()).removed).toBe(1);
    expect(f.records.has('owner_alerts/old')).toBe(false);
    expect(f.records.has('owner_alerts/recent')).toBe(true);
    expect(f.records.has('bookings/kept')).toBe(true);
  });

  it('treats a missing legacy cursor as corruption instead of silently skipping it', async () => {
    const f = fixture();
    await f.run();
    const control = f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`) as Row;
    delete (control.cursors as Row).bookings;
    f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ ok: false, code: 'CURSOR_INVALID' });
    expect(f.scans()).toEqual([]);
    expect(f.send).not.toHaveBeenCalled();
  });

  it('queues a delayed company-email receipt by received time, plus new metadata-only customer chat', async () => {
    const f = fixture();
    Object.assign(f.env, {
      COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: 'cocotripkr@gmail.com',
      COMPANY_GMAIL_INBOX_CLIENT_ID: 'fake-client', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secret',
      COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-token', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z',
      COMPANY_GMAIL_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    f.records.set('external_inbox_messages/new-receipt', {
      channel: 'email', accountId: 'cocotripkr@gmail.com', receivedAtMs: EPOCH + 1000, sourceAtMs: EPOCH - 60_000, expiresAtMs: EPOCH + 86_400_000,
      sender: PRIVATE, subject: PRIVATE, text: PRIVATE,
    });
    f.records.set('chat_sessions/new-session', {
      ownerNotificationEligible: true, ownerNotificationAt: timeAtMs(EPOCH + 1000), text: PRIVATE,
    });
    f.setNow(EPOCH + 300_000);
    expect((await f.run()).accepted).toBe(2);
    expect(f.ledger()).toHaveLength(2);
    expect(JSON.stringify(f.ledger())).not.toContain(PRIVATE);
    const sourceQueries = f.queries.filter((entry) => ['external_inbox_messages', 'chat_sessions'].includes(entry.collection));
    expect(sourceQueries.flatMap((entry) => entry.fields)).not.toEqual(expect.arrayContaining(['sender', 'subject', 'text']));
  });

  describe('mail that can wait (mail-sort.js)', () => {
    const DAY = 86_400_000; // EPOCH is 09:00 in Korea.
    const mailbox = async () => {
      const f = fixture();
      Object.assign(f.env, { COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: 'cocotripkr@gmail.com', COMPANY_GMAIL_INBOX_CLIENT_ID: 'fake-client',
        COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secret', COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-token', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', COMPANY_GMAIL_INBOX_RETENTION_DAYS: '7' });
      await f.run(); f.setNow(EPOCH + 300_000); await f.run();
      const mail = (id: string, at: number, mailSort?: Row, data: Row = {}) => f.records.set(`external_inbox_messages/${id}`, { channel: 'email', accountId: 'cocotripkr@gmail.com',
        receivedAtMs: at, sourceAtMs: at, expiresAtMs: at + 5 * DAY, sender: PRIVATE, subject: PRIVATE, text: PRIVATE, ...(mailSort ? { mailSort } : {}), ...data });
      return { ...f, mail, said: () => f.send.mock.calls.map((call) => call[1] as unknown as { title: string; body: string }) };
    };
    const later = { version: 1, ring: 'later', group: 'service', line: '가짜 서비스 · 청구 안내' };
    const ad = { version: 1, ring: 'list', group: 'ad', line: '광고' };

    it('does not ring for it, rings with our words for the rest, and as before without a sort', async () => {
      const f = await mailbox();
      const at = EPOCH + 400_000;
      f.mail('ad', at, ad); f.mail('bill', at, later); f.mail('old-row', at);
      f.mail('login', at, { version: 1, ring: 'now', group: 'service', line: 'x', title: '가짜 서비스 · 새 로그인', body: '본인이면 그냥 두세요.' });
      f.setNow(at + 60_000); await f.run();
      expect(f.said().map((said) => said.title).sort()).toEqual(['가짜 서비스 · 새 로그인', '메일 문의']);
      expect(JSON.stringify(f.said())).not.toContain(PRIVATE);
    });
    it('gathers it once at 09:00 in Korea, and says nothing on a day with ads only', async () => {
      const f = await mailbox();
      f.mail('bill-1', EPOCH + 400_000, later); f.mail('bill-2', EPOCH + 500_000, later); f.mail('ad', EPOCH + 600_000, ad);
      f.mail('elsewhere', EPOCH + 600_000, later, { accountId: 'other@example.invalid' });
      f.setNow(EPOCH + DAY - 60_000); await f.run(); expect(f.send).not.toHaveBeenCalled();
      f.setNow(EPOCH + DAY + 60_000); await f.run(); expect(f.send).not.toHaveBeenCalled(); // 09:01: mail stamped 08:59 may still be landing
      f.setNow(EPOCH + DAY + 130_000); await f.run(); f.setNow(EPOCH + DAY + 430_000); await f.run();
      expect(f.said()).toEqual([expect.objectContaining({ title: '급하지 않은 메일 2통', body: '가짜 서비스 · 청구 안내 2통\n광고·소식 1통은 목록에만 있어요.' })]);
      f.mail('ad-2', EPOCH + DAY + 500_000, ad);
      f.setNow(EPOCH + 2 * DAY + 180_000); await f.run(); expect(f.send).toHaveBeenCalledTimes(1);
    });
    it('a digest that cannot be queued waits for the next run and is told once', async () => {
      const f = await mailbox();
      f.mail('bill', EPOCH + 400_000, later);
      f.setNow(EPOCH + DAY - 60_000); await f.run();
      f.setNow(EPOCH + DAY + 180_000); f.setFailEventCommit(true); expect(await f.run()).toMatchObject({ ok: true, digest: 'RETRY' }); expect(f.send).not.toHaveBeenCalled();
      f.setFailEventCommit(false); f.setNow(EPOCH + DAY + 360_000); await f.run(); f.setNow(EPOCH + DAY + 660_000); await f.run();
      expect(f.send).toHaveBeenCalledTimes(1);
    });
    it('after a long stop it looks back three days at most', async () => {
      const f = await mailbox();
      f.mail('ancient', EPOCH + 400_000, later, { expiresAtMs: EPOCH + 30 * DAY }); f.mail('recent', EPOCH + 9 * DAY, later);
      f.setNow(EPOCH + 10 * DAY + 180_000); await f.run(); f.setNow(EPOCH + 10 * DAY + 480_000); await f.run();
      expect(f.said().map((said) => said.title)).toEqual(['급하지 않은 메일 1통']);
    });
  });

  it.each(['open', 'protected', 'closed'] as const)('queues v2 company email with %s case despite a zero source deadline', async (status) => {
    const f = fixture();
    Object.assign(f.env, {
      COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: 'cocotripkr@gmail.com',
      COMPANY_GMAIL_INBOX_CLIENT_ID: 'fake-client', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secret',
      COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-token', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z',
      COMPANY_GMAIL_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const data = { channel: 'email', accountId: 'cocotripkr@gmail.com', providerMessageId: 'fake-v2-email',
      providerThreadId: 'fake-thread', sourceAtMs: EPOCH + 1000, receivedAtMs: EPOCH + 1000,
      retentionPolicyVersion: 2, expiresAtMs: 0, expiresAt: null, sender: PRIVATE, subject: PRIVATE, text: PRIVATE };
    const caseId = inboxCaseId(data);
    let record = nextInboxCaseOnMessage(null, data, EPOCH + 1000);
    if (status !== 'open') record = transitionInboxCase(record, { action: status === 'protected' ? 'protect' : 'close',
      expectedRevision: 1, ...(status === 'closed' ? { confirmation: 'ordinary_no_evidence' } : {}), nowMs: EPOCH + 2000 });
    const id = ownerHash('external-inbox.v1', data.channel, data.accountId, data.providerMessageId);
    f.records.set(`external_inbox_messages/${id}`, { ...data, caseId });
    f.records.set(`external_inbox_cases/${caseId}`, record);
    f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ ok: true, accepted: 1 });
    expect(f.ledger()).toHaveLength(1);
    expect(JSON.stringify(f.ledger())).not.toContain(PRIVATE);
    expect(await f.run()).toMatchObject({ ok: true, accepted: 0 });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each([['nobody has answered it', 'handed', true, 1], ['the bot answered it', 'sent', false, 0]] as const)('Instagram message, %s: the whole sweep rings %s', async (_, botStatus, needsStaff, rings) => {
    const f = fixture();
    Object.assign(f.env, { INSTAGRAM_INBOX_ENABLED: 'true', INSTAGRAM_INBOX_ACCOUNT_ID: '17841400000000001', INSTAGRAM_INBOX_APP_SECRET: 'fake-secret',
      INSTAGRAM_INBOX_VERIFY_TOKEN: 'fake-token', INSTAGRAM_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', INSTAGRAM_INBOX_RETENTION_DAYS: '30' });
    await f.run();
    const data = { channel: 'instagram', accountId: '17841400000000001', providerMessageId: 'fake-mid', providerThreadId: '900000000000001',
      sourceAtMs: EPOCH + 1000, receivedAtMs: EPOCH + 1000, retentionPolicyVersion: 2, expiresAtMs: 0, expiresAt: null, sender: PRIVATE, subject: '', text: PRIVATE };
    const caseId = inboxCaseId(data);
    const id = ownerHash('external-inbox.v1', data.channel, data.accountId, data.providerMessageId);
    f.records.set(`external_inbox_messages/${id}`, { ...data, caseId });
    f.records.set(`external_inbox_cases/${caseId}`, nextInboxCaseOnMessage(null, data, EPOCH + 1000));
    f.records.set(`whatsapp_auto_replies/${id}`, { status: botStatus, needsStaff });
    f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ ok: true, accepted: rings });
    expect(f.send).toHaveBeenCalledTimes(rings);
    expect(JSON.stringify(f.ledger())).not.toContain(PRIVATE);
  });

  it('queues only the configured secondary work inbox and never treats the primary account as interchangeable', async () => {
    const f = fixture();
    Object.assign(f.env, {
      SECONDARY_GMAIL_INBOX_ENABLED: 'true', SECONDARY_GMAIL_INBOX_EMAIL: '2001leety@gmail.com',
      SECONDARY_GMAIL_INBOX_CLIENT_ID: 'fake-secondary-client', SECONDARY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secondary-secret',
      SECONDARY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-secondary-token', SECONDARY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z',
      SECONDARY_GMAIL_INBOX_RETENTION_DAYS: '7', SECONDARY_GMAIL_INBOX_LABEL_ID: 'Label_10',
    });
    await f.run();
    for (const [accountId, providerMessageId] of [['2001leety@gmail.com', 'secondary-notice'], ['cocotripkr@gmail.com', 'primary-notice']]) {
      const data = { channel: 'email', accountId, providerMessageId, providerThreadId: `${providerMessageId}-thread`,
        sourceAtMs: EPOCH + 1000, receivedAtMs: EPOCH + 1000, retentionPolicyVersion: 2, expiresAtMs: 0, expiresAt: null };
      const caseId = inboxCaseId(data);
      const record = nextInboxCaseOnMessage(null, data, EPOCH + 1000);
      const id = ownerHash('external-inbox.v1', data.channel, data.accountId, data.providerMessageId);
      f.records.set(`external_inbox_messages/${id}`, { ...data, caseId });
      f.records.set(`external_inbox_cases/${caseId}`, record);
    }
    f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ ok: true, accepted: 1 });
    expect(f.ledger()).toHaveLength(1);
  });

  it.each(['missing', 'read_failure', 'expired_floor', 'wrong_document', 'future_case'] as const)('does not queue a v2 email with %s evidence', async (failure) => {
    const f = fixture();
    Object.assign(f.env, {
      COMPANY_GMAIL_INBOX_ENABLED: 'true', COMPANY_GMAIL_INBOX_EMAIL: 'cocotripkr@gmail.com',
      COMPANY_GMAIL_INBOX_CLIENT_ID: 'fake-client', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'fake-secret',
      COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'fake-token', COMPANY_GMAIL_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z',
      COMPANY_GMAIL_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const data = { channel: 'email', accountId: 'cocotripkr@gmail.com', providerMessageId: 'fake-v2-email',
      providerThreadId: 'fake-thread', sourceAtMs: EPOCH + 1000, receivedAtMs: EPOCH + 1000,
      retentionPolicyVersion: 2, expiresAtMs: 0, expiresAt: null };
    const caseId = inboxCaseId(data);
    const record = nextInboxCaseOnMessage(null, data, failure === 'future_case' ? EPOCH + 900_000 : EPOCH + 1000);
    const id = failure === 'wrong_document' ? 'f'.repeat(64) : ownerHash('external-inbox.v1', data.channel, data.accountId, data.providerMessageId);
    f.records.set(`external_inbox_messages/${id}`, { ...data, caseId });
    if (failure !== 'missing') f.records.set(`external_inbox_cases/${caseId}`, { ...record,
      ...(failure === 'expired_floor' ? { expiredThroughMs: data.receivedAtMs } : {}) });
    if (failure === 'read_failure') f.failedDocuments.add(`external_inbox_cases/${caseId}`);
    const cursorBefore = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).external_inbox_messages;
    f.setNow(EPOCH + 300_000);
    const result = await f.run();
    expect(result.accepted).toBe(0);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.ledger()).toHaveLength(0);
    if (['missing', 'read_failure', 'future_case'].includes(failure)) {
      expect(result.code).toBe('PARTIAL_SOURCE_FAILURE');
      expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).external_inbox_messages).toBe(cursorBefore);
    }
  });

  it('does not queue WhatsApp text after consent is closed or the message has expired', async () => {
    const f = fixture();
    Object.assign(f.env, {
      WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
      WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
      WHATSAPP_INBOX_APP_SECRET: 'fake-app-secret', WHATSAPP_INBOX_VERIFY_TOKEN: 'fake-verify-token',
      WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', WHATSAPP_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const sessionId = 'a'.repeat(64);
    f.records.set(`whatsapp_inbox_sessions/${sessionId}`, {
      policyVersion: 1, accountId: '222', status: 'closed', startedAtMs: EPOCH - 10_000,
      expiresAtMs: EPOCH + 3_600_000, closedAtMs: EPOCH, updatedAtMs: EPOCH,
    });
    f.records.set('external_inbox_messages/private-receipt', {
      channel: 'whatsapp', accountId: '222', receivedAtMs: EPOCH + 1000, sourceAtMs: EPOCH + 1000, expiresAtMs: EPOCH + 10_000,
      whatsappPolicyVersion: 1, whatsappSessionId: sessionId, sender: PRIVATE, text: PRIVATE,
    });
    f.setNow(EPOCH + 300_000);
    expect((await f.run()).accepted).toBe(0);
    expect(f.ledger()).toHaveLength(0);
    expect(f.send).not.toHaveBeenCalled();
  });

  it('queues a new WhatsApp receipt only while its exact consent session is active', async () => {
    const f = fixture();
    Object.assign(f.env, {
      WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
      WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
      WHATSAPP_INBOX_APP_SECRET: 'fake-app-secret', WHATSAPP_INBOX_VERIFY_TOKEN: 'fake-verify-token',
      WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', WHATSAPP_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const sessionId = 'b'.repeat(64);
    f.records.set(`whatsapp_inbox_sessions/${sessionId}`, {
      policyVersion: 1, accountId: '222', status: 'active', startedAtMs: EPOCH - 10_000,
      expiresAtMs: EPOCH + 3_600_000, closedAtMs: 0, updatedAtMs: EPOCH,
    });
    f.records.set('external_inbox_messages/active-receipt', {
      channel: 'whatsapp', accountId: '222', receivedAtMs: EPOCH + 1000, sourceAtMs: EPOCH + 1000, expiresAtMs: EPOCH + 86_400_000,
      whatsappPolicyVersion: 1, whatsappSessionId: sessionId, sender: PRIVATE, text: PRIVATE,
    });
    f.setNow(EPOCH + 300_000);
    expect((await f.run()).accepted).toBe(1);
    expect(f.ledger()).toHaveLength(1);
    expect(JSON.stringify(f.ledger())).not.toContain(PRIVATE);
  });

  it('does not push a WhatsApp question that the bot answered and nobody has to look at, but pushes every other one', async () => {
    const f = fixture();
    Object.assign(f.env, {
      WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
      WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
      WHATSAPP_INBOX_APP_SECRET: 'fake-app-secret', WHATSAPP_INBOX_VERIFY_TOKEN: 'fake-verify-token',
      WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', WHATSAPP_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const sessionId = 'b'.repeat(64);
    f.records.set(`whatsapp_inbox_sessions/${sessionId}`, {
      policyVersion: 1, accountId: '222', status: 'active', startedAtMs: EPOCH - 10_000,
      expiresAtMs: EPOCH + 3_600_000, closedAtMs: 0, updatedAtMs: EPOCH,
    });
    const states: Record<string, Row> = { answered: { status: 'sent', needsStaff: false }, price: { status: 'sent', needsStaff: true }, unproven: { status: 'unknown', needsStaff: true } };
    for (const [id, state] of Object.entries(states)) {
      f.records.set(`external_inbox_messages/${id}`, {
        channel: 'whatsapp', accountId: '222', receivedAtMs: EPOCH + 1000, sourceAtMs: EPOCH + 1000, expiresAtMs: EPOCH + 86_400_000,
        whatsappPolicyVersion: 1, whatsappSessionId: sessionId, sender: PRIVATE, text: PRIVATE,
      });
      f.records.set(`whatsapp_auto_replies/${id}`, state);
    }
    f.setNow(EPOCH + 300_000);
    expect((await f.run()).accepted).toBe(2);
    expect(f.ledger()).toHaveLength(2);
  });

  it('holds the WhatsApp source cursor when its consent-session read fails', async () => {
    const f = fixture();
    Object.assign(f.env, {
      WHATSAPP_INBOX_ENABLED: 'true', WHATSAPP_INBOX_PRIVACY_MODE: 'explicit_sessions_v1',
      WHATSAPP_INBOX_WABA_ID: '111', WHATSAPP_INBOX_PHONE_NUMBER_ID: '222',
      WHATSAPP_INBOX_APP_SECRET: 'fake-app-secret', WHATSAPP_INBOX_VERIFY_TOKEN: 'fake-verify-token',
      WHATSAPP_INBOX_CAPTURE_START_AT: '2026-09-06T00:00:00.000Z', WHATSAPP_INBOX_RETENTION_DAYS: '7',
    });
    await f.run();
    const sessionId = 'c'.repeat(64);
    f.records.set(`whatsapp_inbox_sessions/${sessionId}`, {
      policyVersion: 1, accountId: '222', status: 'active', startedAtMs: EPOCH - 10_000,
      expiresAtMs: EPOCH + 3_600_000, closedAtMs: 0, updatedAtMs: EPOCH,
    });
    f.records.set('external_inbox_messages/read-failure-receipt', {
      channel: 'whatsapp', accountId: '222', receivedAtMs: EPOCH + 1000, sourceAtMs: EPOCH + 1000,
      expiresAtMs: EPOCH + 86_400_000, whatsappPolicyVersion: 1, whatsappSessionId: sessionId,
    });
    f.failedDocuments.add(`whatsapp_inbox_sessions/${sessionId}`);
    f.setNow(EPOCH + 300_000);
    const cursorBefore = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).external_inbox_messages;
    const result = await f.run();
    expect(result).toMatchObject({ code: 'PARTIAL_SOURCE_FAILURE', sourceFailures: [{ source: 'external_inbox_messages', code: 'WHATSAPP_SESSION_READ_FAILED' }] });
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).external_inbox_messages).toBe(cursorBefore);
    expect(f.ledger()).toHaveLength(0);
    expect(f.send).not.toHaveBeenCalled();
  });
  it('continues exact timestamp ties past a page boundary without offset, loss or duplicate queue entries', async () => {
    const f = fixture(); await f.run();
    for (let index = 0; index < 23; index++) f.seed('bookings', `fake-${String(index).padStart(3, '0')}`);
    f.setNow(EPOCH + 300_000); expect((await f.run()).scanned).toBe(10);
    f.setNow(EPOCH + 600_000); expect((await f.run()).scanned).toBe(10);
    f.setNow(EPOCH + 900_000); expect((await f.run()).scanned).toBe(3);
    expect(f.ledger()).toHaveLength(23);
    const pages = f.queries.filter((query) => query.collection === 'bookings' && query.orders.length);
    expect(pages[1].after).toEqual([timeAtMs(EPOCH + 1000), 'fake-009']);
    expect(pages[2].after).toEqual([timeAtMs(EPOCH + 1000), 'fake-019']);
  });
  it('discovers all five active receipt sources without reading raw customer fields', async () => {
    const f = fixture(); await f.run();
    for (const spec of OWNER_SOURCES) f.seed(spec.name, `fake-${spec.name}`);
    f.setNow(EPOCH + 300_000); const result = await f.run();
    expect(result.scanned).toBe(5); expect(f.ledger()).toHaveLength(5); expect(f.send).toHaveBeenCalledTimes(3);
  });
  it('does not enqueue an old pending booking again when a new confirmation mirror is created', async () => {
    const f = fixture(); await f.run();
    f.seed('pending_bookings', 'fake-pending', { createdAt: timeAtMs(EPOCH - 1000) });
    f.seed('bookings', 'fake-provider-capture', { bookingRef: 'fake-pending', provider: 'paypal-manual' });
    f.setNow(EPOCH + 300_000); expect((await f.run()).ok).toBe(true);
    expect(f.ledger()).toEqual([]); expect(f.send).not.toHaveBeenCalled();
  });
  it.each(['paypal-manual', 'paypal-webhook'])('links actual mirror provider %s by bookingRef, not capture document ID', async (provider) => {
    const f = fixture(); await f.run();
    f.seed('pending_bookings', 'fake-pending-reference', { status: 'AWAITING_VERIFICATION' });
    f.seed('bookings', 'fake-distinct-capture-id', { bookingRef: 'fake-pending-reference', provider });
    f.setNow(EPOCH + 300_000); expect((await f.run()).ok).toBe(true);
    expect(f.ledger()).toHaveLength(1); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it.each(['paypal-manual', 'paypal-webhook'])('isolates a missing pending source for %s across repeated runs; independent inquiries and queued delivery continue', async (provider) => {
    const f = fixture(); await f.run();
    const cursorBefore = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings;
    f.seed('bookings', PRIVATE, { bookingRef: 'fake-missing-pending', provider });
    f.seed('charter_inquiries', 'fake-independent-inquiry');
    const queued = eventFromSource('mood_bookings', 'fake-already-queued', { status: 'confirmed' });
    const queuedId = ownerEventId(queued, f.config, f.device);
    f.records.set(`${OWNER_EVENT_COLLECTION}/${queuedId}`, newOwnerEvent(queued, f.config, f.device, EPOCH));
    f.setNow(EPOCH + 300_000);
    const first = await f.run();
    expect(first).toMatchObject({ ok: true, code: 'PARTIAL_SOURCE_FAILURE', sourceFailureCount: 1, accepted: 2,
      sourceFailures: [{ source: 'bookings', code: 'SOURCE_LINK_INVALID' }] });
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.ledger()).toHaveLength(2);
    expect(f.ledger().filter(([, data]) => data.kind === 'inquiry')).toHaveLength(1);
    expect(f.ledger().some(([, data]) => data.eventKey === eventFromSource('bookings', PRIVATE, { status: 'confirmed', bookingRef: 'fake-missing-pending' }).eventKey)).toBe(false);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings).toBe(cursorBefore);
    f.setNow(EPOCH + 600_000);
    const second = await f.run();
    expect(second).toMatchObject({ ok: true, code: 'PARTIAL_SOURCE_FAILURE', sourceFailureCount: 1, accepted: 0 });
    expect(f.send).toHaveBeenCalledTimes(2);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings).toBe(cursorBefore);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.sourceHealth as Row).bookings)
      .toEqual({ code: 'SOURCE_LINK_INVALID', checkedAtMs: EPOCH + 600_000, consecutiveFailures: 2 });
    expect(JSON.stringify([first, second, f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`), f.ledger()])).not.toContain(PRIVATE);
    expect(f.writes.every((filename) => filename.startsWith('owner_notification_'))).toBe(true);
  });
  it('does not skip a blocked booking or later records within its source, retaining the last safely committed tuple', async () => {
    const f = fixture(); await f.run();
    f.seed('bookings', 'a-safe');
    f.seed('bookings', 'b-blocked', { bookingRef: 'fake-missing', provider: 'paypal-manual' });
    f.seed('bookings', 'c-must-not-skip-to');
    f.setNow(EPOCH + 300_000); expect((await f.run()).code).toBe('PARTIAL_SOURCE_FAILURE');
    const sealed = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings;
    expect(openOwnerCursor(sealed, f.config, 'bookings')).toEqual({ time: timeAtMs(EPOCH + 1000), id: 'a-safe' });
    expect(f.ledger()).toHaveLength(1);
    f.setNow(EPOCH + 600_000); await f.run(); expect(f.ledger()).toHaveLength(1);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings).toBe(sealed);
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it.each(['', undefined, 'fake/path', ' fake-reference ', 'x'.repeat(513)])('keeps an active mirror with invalid bookingRef (%s) blocked rather than silently advancing', async (bookingRef) => {
    const f = fixture(); await f.run();
    const cursorBefore = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings;
    f.seed('bookings', 'fake-invalid-link', { bookingRef, provider: 'paypal-manual' });
    f.seed('charter_inquiries', 'fake-independent'); f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ code: 'PARTIAL_SOURCE_FAILURE', accepted: 1,
      sourceFailures: [{ source: 'bookings', code: 'SOURCE_LINK_INVALID' }] });
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings).toBe(cursorBefore);
    expect(f.ledger()).toHaveLength(1);
  });
  it('continues to exclude closed or test mirrors without treating their unused links as a blocking failure', async () => {
    const f = fixture(); await f.run();
    f.seed('bookings', 'fake-closed', { status: 'refunded', bookingRef: '', provider: 'paypal-manual' });
    f.seed('bookings', 'fake-test', { isTest: true, bookingRef: '', provider: 'paypal-webhook' });
    f.setNow(EPOCH + 300_000); expect((await f.run()).code).toBe('CHECKED'); expect(f.ledger()).toHaveLength(0);
  });
  it('isolates a source query failure with a fixed code and still handles an independent inquiry', async () => {
    const f = fixture(); await f.run(); f.failedCollections.add('bookings');
    f.seed('charter_inquiries', 'fake-inquiry'); f.setNow(EPOCH + 300_000);
    const result = await f.run();
    expect(result).toMatchObject({ ok: true, code: 'PARTIAL_SOURCE_FAILURE', accepted: 1,
      sourceFailures: [{ source: 'bookings', code: 'SOURCE_QUERY_FAILED' }] });
    expect(JSON.stringify(result)).not.toContain(PRIVATE);
  });
  it('isolates invalid source timestamps instead of silently skipping the record or halting other sources', async () => {
    const f = fixture(); await f.run();
    f.seed('bookings', 'fake-bad-time', { createdAt: { seconds: Math.floor(EPOCH / 1000) + 1, nanoseconds: -1 } });
    f.seed('cs_tickets', 'fake-cs'); f.setNow(EPOCH + 300_000);
    expect(await f.run()).toMatchObject({ code: 'PARTIAL_SOURCE_FAILURE', accepted: 1,
      sourceFailures: [{ source: 'bookings', code: 'SOURCE_TIME_INVALID' }] });
    expect(f.ledger()).toHaveLength(1);
  });
  it('isolates an over-policy Firestore source ID without treating it as cursor corruption; CS and queued delivery continue once', async () => {
    const f = fixture(); await f.run();
    const longId = 'x'.repeat(513);
    const cursorBefore = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).charter_inquiries;
    f.seed('charter_inquiries', longId);
    f.seed('cs_tickets', 'fake-independent-cs', { status: 'open' });
    const queued = eventFromSource('mood_bookings', 'fake-queued-before-id-error', { status: 'confirmed' });
    const id = ownerEventId(queued, f.config, f.device);
    f.records.set(`${OWNER_EVENT_COLLECTION}/${id}`, newOwnerEvent(queued, f.config, f.device, EPOCH));
    for (let run = 1; run <= 2; run++) {
      f.setNow(EPOCH + run * 300_000);
      const result = await f.run();
      expect(result).toMatchObject({ ok: true, code: 'PARTIAL_SOURCE_FAILURE', accepted: run === 1 ? 2 : 0,
        sourceFailures: [{ source: 'charter_inquiries', code: 'SOURCE_ID_INVALID' }] });
      expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).charter_inquiries).toBe(cursorBefore);
      expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.sourceHealth as Row).charter_inquiries)
        .toEqual({ code: 'SOURCE_ID_INVALID', checkedAtMs: EPOCH + run * 300_000, consecutiveFailures: run });
      expect(JSON.stringify([result, f.ledger(), f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)])).not.toContain(longId);
    }
    expect(f.send).toHaveBeenCalledTimes(2); expect(f.ledger()).toHaveLength(2);
    expect(f.records.has(`charter_inquiries/${longId}`)).toBe(true);
  });
  it('resumes the blocked source only when its fake prerequisite becomes valid, resetting source health without duplicate inquiries', async () => {
    const f = fixture(); await f.run();
    f.seed('bookings', 'fake-capture', { bookingRef: 'fake-pending', provider: 'paypal-webhook' });
    f.seed('charter_inquiries', 'fake-inquiry'); f.setNow(EPOCH + 300_000); await f.run();
    f.seed('pending_bookings', 'fake-pending'); // In-memory test repair only; product code never repairs source documents.
    f.setNow(EPOCH + 600_000); expect((await f.run()).code).toBe('CHECKED');
    expect(f.ledger()).toHaveLength(2); expect(f.send).toHaveBeenCalledTimes(2);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.sourceHealth as Row).bookings)
      .toEqual({ code: 'CHECKED', checkedAtMs: EPOCH + 600_000, consecutiveFailures: 0 });
  });
  it('uses the real pure cart child builder output to group one parent instead of line IDs', async () => {
    const f = fixture(); await f.run();
    const children = buildCartChildBookings('fake-cart-order', { usdRate: 1400, usdAmount: '30.00', lines: [
      { lineId: 'L1', productType: 'charter', amountKRW: 14000, amountUSD: '10.00', booking: {} },
      { lineId: 'L2', productType: 'charter', amountKRW: 28000, amountUSD: '20.00', booking: {} },
    ] }, {});
    for (const child of children) f.seed('bookings', child.childOrderID, { ...child.bookingDoc, paypalEnvironment: 'live' });
    f.setNow(EPOCH + 300_000); await f.run(); expect(f.ledger()).toHaveLength(1);
    expect(JSON.stringify(f.send.mock.calls)).not.toMatch(/amountKRW|amountUSD|fake-cart-order|L1|L2/);
    // One of several items: its own price is not the order's price, so no price is said.
    expect(f.send.mock.calls[0][1].body).toBe('1명\n장바구니로 함께 산 예약이 더 있을 수 있어요.');
  });
  it.each(['responded', 'resolved', 'closed', 'rejected', 'converted'])('a new inquiry already %s before first scan is not a pending-inquiry alert', async (status) => {
    const f = fixture(); await f.run(); f.seed('charter_inquiries', 'fake-auto-handled', { status });
    f.setNow(EPOCH + 300_000); expect((await f.run()).scanned).toBe(1);
    expect(f.ledger()).toHaveLength(0); expect(f.send).not.toHaveBeenCalled();
  });
  it('deduplicates cart children and pending/confirmed copies across source collections', async () => {
    const f = fixture(); await f.run();
    f.seed('pending_bookings', 'fake-order'); f.seed('bookings', 'fake-order');
    f.seed('bookings', 'child1', { parentOrderID: 'fake-cart' }); f.seed('bookings', 'child2', { parentOrderID: 'fake-cart' });
    f.setNow(EPOCH + 300_000); await f.run(); expect(f.ledger()).toHaveLength(2);
  });
  it('concurrent sweeps enqueue/send only once', async () => {
    const f = fixture(); await f.run(); f.seed('charter_inquiries', 'fake-inquiry'); f.setNow(EPOCH + 300_000);
    const results = await Promise.all([f.run(), f.run()]);
    expect(results.some((result) => result.code === 'BUSY')).toBe(true);
    expect(f.ledger()).toHaveLength(1); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('a failed atomic commit neither queues nor advances; raw database errors never escape', async () => {
    const f = fixture(); await f.run(); f.seed('bookings', PRIVATE); f.setNow(EPOCH + 300_000);
    const before = structuredClone(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`));
    f.setFailCommit(true); const result = await f.run();
    expect(result.ok).toBe(false); expect(JSON.stringify(result)).not.toContain(PRIVATE);
    expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)).toEqual(before);
    expect(f.ledger()).toEqual([]); expect(f.send).not.toHaveBeenCalled();
  });
  it('an event+cursor commit failure retains the exact source cursor and discovers the event on recovery', async () => {
    const f = fixture(); await f.run(); f.seed('bookings', PRIVATE); f.setNow(EPOCH + 300_000);
    const before = (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings;
    f.setFailEventCommit(true); expect((await f.run()).ok).toBe(false);
    expect((f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings).toEqual(before);
    expect(f.ledger()).toHaveLength(0); expect(f.send).not.toHaveBeenCalled();
    f.setFailEventCommit(false); f.setNow(EPOCH + 600_000); expect((await f.run()).ok).toBe(true);
    expect(f.ledger()).toHaveLength(1); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('a selected-device worker does not dispatch to other subscriptions under the same owner', async () => {
    const f = fixture(); await f.run(); f.seed('charter_inquiries', 'fake-new'); f.setNow(EPOCH + 300_000);
    f.records.set(`push_subscriptions/${UID}_other`, { ...subscription(), endpoint: ENDPOINT + '-another' });
    await f.run(); expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.reads.filter((path) => path.startsWith('push_subscriptions/')).every((path) => path === `push_subscriptions/${SUB_ID}`)).toBe(true);
  });
  it('a deleted previous document still resumes correctly with the stored scalar cursor', async () => {
    const f = fixture(); await f.run();
    for (let i = 0; i < 11; i++) f.seed('bookings', `fake-${String(i).padStart(2, '0')}`);
    f.setNow(EPOCH + 300_000); await f.run();
    f.records.delete('bookings/fake-09');
    f.setNow(EPOCH + 600_000); expect((await f.run()).scanned).toBe(1); expect(f.ledger()).toHaveLength(11);
  });
  it.each(['secret', 'scope', 'cursor', 'device'])('does not reset/backfill after %s changes', async (change) => {
    const f = fixture(); await f.run(); f.seed('bookings', 'fake-new'); f.setNow(EPOCH + 300_000);
    if (change === 'secret') f.env.CRON_SECRET = 'fake-rotated-secret-with-at-least-32-bytes';
    if (change === 'scope') f.env.OWNER_NOTIFICATION_LANGUAGE = 'en';
    if (change === 'cursor') (f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)?.cursors as Row).bookings = 'tampered';
    if (change === 'device') f.records.set(`push_subscriptions/${SUB_ID}`, { ...subscription(), keys: { p256dh: key(65, 5), auth: key(16) } });
    const before = structuredClone(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`));
    expect((await f.run()).ok).toBe(false); expect(f.send).not.toHaveBeenCalled(); expect(f.scans()).toEqual([]);
    expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)).toEqual(before);
  });
  it('does not look at source records when the owner is disabled or selected subscription is absent', async () => {
    const f = fixture(); f.auth.getUser.mockResolvedValue({ ...userRecord(), disabled: true });
    expect((await f.run()).code).toBe('OWNER_DEVICE_REQUIRED'); expect(f.reads).toEqual([]);
    f.auth.getUser.mockResolvedValue(userRecord()); f.records.delete(`push_subscriptions/${SUB_ID}`);
    expect((await f.run()).code).toBe('OWNER_DEVICE_REQUIRED'); expect(f.scans()).toEqual([]); expect(f.writes).toEqual([]);
  });
  it('says that delivery was checked only after every due alert had its turn', async () => {
    const f = fixture(); await f.run();
    const checked = () => f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`).deliveryCheckedAtMs;
    expect(checked()).toBeUndefined();
    f.setNow(EPOCH + 300_000); await f.run();
    expect(checked()).toBe(EPOCH + 300_000);
    // Reading took 33 s: the alert waits for the next run, and this run must not look healthy.
    f.seed('charter_inquiries', 'slow', { createdAt: timeAtMs(EPOCH + 400_000) }); f.setNow(EPOCH + 600_000);
    const realRun = f.services.timestamp;
    f.services.timestamp = (time: Row) => { f.setNow(EPOCH + 633_000); return realRun(time); };
    await f.run();
    expect(f.send).not.toHaveBeenCalled();
    expect(checked()).toBe(EPOCH + 300_000);
  });
  it('counts alerts in a row that did not get through, and starts again after one that did', async () => {
    const f = fixture(); await f.run();
    const failures = () => f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`).deliveryFailures;
    f.send.mockResolvedValue({ outcome: 'retryable' });
    f.seed('charter_inquiries', 'a'); f.setNow(EPOCH + 60_000); await f.run();
    expect(failures()).toBe(1);
    f.setNow(EPOCH + 360_000 + 1); await f.run();
    f.setNow(EPOCH + 960_000 + 2); await f.run();
    expect(failures()).toBe(3);
    f.setNow(EPOCH + 1_300_000); await f.run();
    expect(failures()).toBe(3);
    f.send.mockResolvedValue({ outcome: 'accepted' });
    f.seed('charter_inquiries', 'b', { createdAt: timeAtMs(EPOCH + 1_299_000) }); f.setNow(EPOCH + 1_600_000); await f.run();
    expect(failures()).toBe(0);
  });
  it('keeps going under the same binding without a Chrome registration while the app itself receives alerts', async () => {
    const f = fixture(); await f.run();
    f.records.delete(`push_subscriptions/${SUB_ID}`); f.seed('charter_inquiries', 'while-gone'); f.setNow(EPOCH + 60_000);
    const native = { version: 1, uid: UID, installationId: 'dA1b2C3d4E5f6G7h8I9j0K', status: 'on', tested: true, testedAtMs: 1, updatedAtMs: 1 };
    f.records.set(`${OWNER_CONTROL_COLLECTION}/native-v1`, native);
    const binding = f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`).deviceHash;
    expect(await f.run()).toMatchObject({ ok: true, code: 'CHECKED', accepted: 1 });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect((f.send.mock.calls[0] as unknown[])[0]).toBeNull();
    expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`).deviceHash).toBe(binding);
    f.records.set(`${OWNER_CONTROL_COLLECTION}/native-v1`, { ...native, status: 'off' });
    // Nobody receives alerts now: they are still collected and wait, without using up their tries.
    f.seed('charter_inquiries', 'nobody', { createdAt: timeAtMs(EPOCH + 100_000) });
    for (const at of [200_000, 900_000, 1_800_000, 2_700_000]) { f.setNow(EPOCH + at); expect(await f.run()).toMatchObject({ ok: false, code: 'OWNER_DEVICE_REQUIRED' }); }
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`).deliveryCheckedAtMs).toBe(EPOCH + 2_700_000);
    // Linked again: the one that waited arrives, once.
    f.records.set(`${OWNER_CONTROL_COLLECTION}/native-v1`, native); f.setNow(EPOCH + 3_000_000);
    expect(await f.run()).toMatchObject({ ok: true, code: 'CHECKED', accepted: 1 });
    expect(await f.run()).toMatchObject({ ok: true, accepted: 0 });
    expect(f.send).toHaveBeenCalledTimes(2);
  });
});

describe('changing the phone (handover through the sweep)', () => {
  const DAY = 86_400_000;
  const STEP = 300_000;
  const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/fake-phone-${name}`;
  const subId = (name: string) => `${UID}_${Buffer.from(endpoint(name)).toString('base64').slice(-32)}`;
  function phones() {
    const f = fixture();
    const pair = createECDH('prime256v1'); pair.setPrivateKey(Buffer.alloc(32, 7));
    const publicKey = pair.getPublicKey().toString('base64url');
    Object.assign(f.env, { VAPID_PUBLIC_KEY: publicKey, VITE_VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: pair.getPrivateKey().toString('base64url') });
    for (const name of ['a', 'b', 'c']) f.records.set(`push_subscriptions/${subId(name)}`,
      { ...subscription(), endpoint: endpoint(name), vapidPublicKey: publicKey });
    const setPhone = (name: string, previous = '') => Object.assign(f.env, { OWNER_NOTIFICATION_SUBSCRIPTION_ID: subId(name),
      OWNER_NOTIFICATION_PREVIOUS_SUBSCRIPTION_ID: previous && subId(previous) });
    const at = async (time: number) => { f.setNow(time); return f.run(); };
    const sentTo = () => f.send.mock.calls.map((call) => (call as unknown as [{ endpoint: string }])[0].endpoint.at(-1)).join('');
    const alert = (id: string, createdAtMs: number) => f.records.set(`owner_alerts/${id}`, { kind: 'refund', createdAtMs });
    setPhone('a');
    return { ...f, setPhone, at, sentTo, alert };
  }
  /** Accepted history of n rows per ledger, bound to the phone in use now. */
  function history(f: ReturnType<typeof phones>, n: number, queuedAtMs: number, label: string) {
    const control = f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`) as { scope: string; deviceHash: string };
    for (let i = 0; i < n; i++) for (const [kind, name] of [['refund', OWNER_URGENT_EVENT_COLLECTION], ['inquiry', OWNER_EVENT_COLLECTION]]) {
      const event = { kind, eventKey: ownerHash(label, kind, i) };
      f.records.set(`${name}/${ownerEventId(event, control, control)}`, { ...newOwnerEvent(event, { ...f.config, ...control }, control, queuedAtMs),
        status: 'accepted', nextAttemptAtMs: Number.MAX_SAFE_INTEGER });
    }
  }

  it('is accepted with 60 rows in the period plus 30 expired ones; no row is lost, copied or sent again', async () => {
    const f = phones(); await f.at(EPOCH);
    const start = EPOCH + 40 * DAY;
    history(f, 60, start - DAY, 'kept'); history(f, 30, start - 8 * DAY, 'expired');
    const kept = () => [...f.ledger(), ...f.urgent()].filter(([, row]) => row.expiresAtMs as number > f.now()).map(([name]) => name).sort();
    f.setNow(start); const before = kept(); expect(before).toHaveLength(120);
    f.setPhone('b', 'a');
    expect(await f.at(start)).toMatchObject({ ok: true, code: 'DEVICE_RECONNECTED' });
    expect(kept()).toEqual(before);
    for (let run = 1; run <= 3; run++) expect(await f.at(start + run * STEP)).toMatchObject({ ok: true, code: 'CHECKED' });
    expect([...f.ledger(), ...f.urgent()]).toHaveLength(120);
    expect(f.send).not.toHaveBeenCalled();
    f.alert('new', start + 3 * STEP);
    await f.at(start + 4 * STEP);
    expect(f.sentTo()).toBe('b');
  });

  it('delivers what was still waiting once, to the new phone, and never repeats a finished or uncertain one', async () => {
    const f = phones(); await f.at(EPOCH);
    f.send.mockImplementationOnce(async () => ({ outcome: 'accepted' })).mockImplementationOnce(async () => ({ outcome: 'unknown' }))
      .mockImplementation(async () => ({ outcome: 'retryable' }));
    for (let i = 0; i < 5; i++) f.alert(`urgent-${i}`, EPOCH + 1000 + i);
    f.seed('bookings', 'waiting');
    await f.at(EPOCH + STEP); // 1 accepted, 1 unknown, 1 retry; 2 more still pending; the booking retries
    expect(f.urgent().map(([, row]) => row.status).sort()).toEqual(['accepted', 'pending', 'pending', 'retryable', 'unknown']);
    f.send.mockClear(); f.send.mockImplementation(async () => ({ outcome: 'accepted' }));
    f.setPhone('b', 'a');
    expect((await f.at(EPOCH + 2 * STEP)).code).toBe('DEVICE_RECONNECTED');
    expect(f.send).not.toHaveBeenCalled();
    for (let run = 3; run < 8; run++) await f.at(EPOCH + run * STEP);
    expect(f.sentTo()).toBe('bbbb'); // three urgent, one booking
    expect(f.urgent()).toHaveLength(5); expect(f.ledger()).toHaveLength(1);
  });

  it('recognises after the change an event already sent to the earlier phone, even through two changes and back', async () => {
    const f = phones(); await f.at(EPOCH);
    f.seed('pending_bookings', 'order-1', { status: 'AWAITING_VERIFICATION' });
    await f.at(EPOCH + STEP);
    expect(f.sentTo()).toBe('a');
    let step = 2;
    for (const [next, previous] of [['b', 'a'], ['c', 'b'], ['a', 'c']]) {
      f.setPhone(next, previous);
      expect((await f.at(EPOCH + step * STEP)).code).toBe('DEVICE_RECONNECTED');
      // The confirmed copy of the same reservation arrives while each phone is in use.
      f.records.set(`bookings/order-1`, { createdAt: timeAtMs(EPOCH + step * STEP), status: 'CONFIRMED' });
      f.alert(`after-${next}`, EPOCH + step * STEP);
      expect((await f.at(EPOCH + (step + 1) * STEP)).code).toBe('CHECKED');
      step += 2;
    }
    expect(f.sentTo()).toBe('abca');
    expect(f.ledger()).toHaveLength(1);
  });

  it('keeps unsent alerts when a shorter retention period and a new phone are set together and the change is refused', async () => {
    const f = phones(); f.env.OWNER_NOTIFICATION_RETENTION_DAYS = '30'; await f.at(EPOCH);
    const at = EPOCH + 5 * DAY; await f.at(at - 20 * 3_600_000);
    f.alert('unsent', at - 19 * 3_600_000); f.alert('last-week', EPOCH + 1000);
    f.setPhone('b', 'a'); f.env.OWNER_NOTIFICATION_RETENTION_DAYS = '1';
    for (let run = 0; run < 3; run++) expect((await f.at(at + run * STEP)).code).toBe('RECONNECT_CONTROL_MISMATCH');
    expect([...f.records.keys()].filter((name) => name.startsWith('owner_alerts/'))).toEqual(['owner_alerts/unsent']);
    f.env.OWNER_NOTIFICATION_RETENTION_DAYS = '30'; // the operator corrects the setting
    expect((await f.at(at + 3 * STEP)).code).toBe('DEVICE_RECONNECTED');
    await f.at(at + 4 * STEP);
    expect(f.sentTo()).toBe('b');
  });

  it('works when the phone changes before the first sweep after the deployment, with a backlog', async () => {
    const f = phones(); await f.at(EPOCH);
    const control = f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`) as Row;
    delete (control.cursors as Row).owner_alerts;
    for (let i = 0; i < 13; i++) f.alert(`gap-${String(i).padStart(2, '0')}`, EPOCH + 1000 + i);
    f.setPhone('b', 'a');
    expect((await f.at(EPOCH + STEP)).code).toBe('DEVICE_RECONNECTED');
    for (let run = 2; run < 10; run++) await f.at(EPOCH + run * STEP);
    expect(f.sentTo()).toBe('b'.repeat(13));
  });

  it.each(['refused handover', 'wrong previous phone', 'no phone', 'rotated secret'])('keeps the retention period while held by: %s', async (reason) => {
    const f = phones(); await f.at(EPOCH);
    const at = EPOCH + 40 * DAY;
    history(f, 30, at - 8 * DAY, 'expired'); history(f, 2, at - DAY, 'kept');
    f.alert('expired', at - 8 * DAY); f.alert('kept', at - DAY);
    if (reason === 'refused handover') { f.setPhone('b', 'a'); f.records.set(`push_subscriptions/${subId('a')}`, { uid: UID }); }
    if (reason === 'wrong previous phone') f.setPhone('b', 'c');
    if (reason === 'no phone') f.records.delete(`push_subscriptions/${subId('a')}`);
    if (reason === 'rotated secret') f.env.CRON_SECRET = 'fake-rotated-secret-with-at-least-32-bytes';
    const before = structuredClone(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`));
    for (let run = 0; run < 2; run++) expect((await f.at(at + run * STEP)).ok).toBe(false);
    // Without any phone the sweep goes on collecting, so that the owner can link the app and get what waited.
    const waits = reason === 'no phone';
    expect(f.ledger()).toHaveLength(2); expect(f.urgent()).toHaveLength(waits ? 3 : 2);
    expect([...f.records.keys()].filter((name) => name.startsWith('owner_alerts/'))).toEqual(['owner_alerts/kept']);
    if (!waits) { expect(f.records.get(`${OWNER_CONTROL_COLLECTION}/v1`)).toEqual(before); expect(f.scans()).toEqual([]); }
    expect(f.send).not.toHaveBeenCalled();
  });
});

describe('single-device durable delivery and uncertain outcomes', () => {
  function queued() {
    const f = fixture();
    const event = eventFromSource('bookings', PRIVATE, { status: 'confirmed' });
    const id = ownerEventId(event, f.config, f.device);
    f.records.set(`${OWNER_EVENT_COLLECTION}/${id}`, newOwnerEvent(event, f.config, f.device, EPOCH));
    const runDelivery = () => deliverOwnerEvent(f.services, f.config, f.device, id, { now: f.now, send: f.send });
    const row = () => f.records.get(`${OWNER_EVENT_COLLECTION}/${id}`) || {};
    return { ...f, id, row, runDelivery };
  }
  it('provider acceptance is not called phone receipt, and replay sends zero additional messages', async () => {
    const f = queued();
    expect((await f.runDelivery()).code).toBe('PROVIDER_ACCEPTED');
    expect((await f.runDelivery()).code).toBe('ALREADY_HANDLED');
    expect(f.send).toHaveBeenCalledTimes(1); expect(f.row().status).toBe('accepted');
    expect(JSON.stringify(f.row())).not.toContain(PRIVATE);
  });
  it('a second simultaneous claim cannot send while the first is pending', async () => {
    const f = queued();
    let release: (result: { outcome: string }) => void = () => {};
    f.send.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const first = f.runDelivery();
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect((await f.runDelivery()).code).toBe('BUSY');
    release({ outcome: 'accepted' }); await first; expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('fresh admin/device revocation after enqueue prevents dispatch without subscription deletion', async () => {
    const f = queued(); f.auth.getUser.mockResolvedValue({ ...userRecord(), disabled: true });
    expect((await f.runDelivery()).code).toBe('MANUAL_REQUIRED'); expect(f.send).not.toHaveBeenCalled();
    expect(f.records.has(`push_subscriptions/${SUB_ID}`)).toBe(true);
  });
  it('does not dispatch if account verification returns after the claim lease expired', async () => {
    const f = queued();
    f.auth.getUser.mockImplementation(async () => { f.setNow(EPOCH + OWNER_LEASE_MS + 1); return userRecord(); });
    expect((await f.runDelivery()).code).toBe('MANUAL_REQUIRED'); expect(f.send).not.toHaveBeenCalled();
  });
  it('known temporary rejection retries only when due, at most three attempts', async () => {
    const f = queued(); f.send.mockResolvedValue({ outcome: 'retryable' });
    expect((await f.runDelivery()).code).toBe('RETRY_SCHEDULED'); expect((await f.runDelivery()).code).toBe('NOT_DUE');
    f.setNow(EPOCH + 300_000); expect((await f.runDelivery()).code).toBe('RETRY_SCHEDULED');
    f.setNow(EPOCH + 900_000); expect((await f.runDelivery()).code).toBe('MANUAL_REQUIRED');
    f.setNow(EPOCH + 1_800_000); expect((await f.runDelivery()).code).toBe('ALREADY_HANDLED');
    expect(f.send).toHaveBeenCalledTimes(3);
  });
  it.each(['unknown', 'unexpected'])('never auto-retries an ambiguous %s result', async (outcome) => {
    const f = queued(); f.send.mockResolvedValue({ outcome });
    expect((await f.runDelivery()).code).toBe('OUTCOME_UNKNOWN'); f.setNow(EPOCH + 300_000);
    expect((await f.runDelivery()).code).toBe('ALREADY_HANDLED'); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('a never-settling sender is quarantined on timeout, not retried', async () => {
    const f = queued(); f.send.mockImplementation(() => new Promise(() => {}));
    expect((await deliverOwnerEvent(f.services, f.config, f.device, f.id, { now: f.now, send: f.send, timeoutMs: 5 })).code).toBe('OUTCOME_UNKNOWN');
    expect(f.row().status).toBe('unknown');
  });
  it('a post-send persistence failure becomes unknown after the lease, never a second send', async () => {
    const f = queued();
    f.send.mockImplementation(async () => { f.setFailCommit(true); return { outcome: 'accepted' }; });
    await expect(f.runDelivery()).rejects.toThrow(); f.setFailCommit(false);
    f.setNow(EPOCH + OWNER_LEASE_MS + 1);
    expect((await f.runDelivery()).code).toBe('OUTCOME_UNKNOWN'); expect(f.send).toHaveBeenCalledTimes(1);
  });
  it('requires the pinned fingerprint and valid ledger kind, not a raw arbitrary payload', async () => {
    const f = queued(); Object.assign(f.row(), { kind: 'mail', title: PRIVATE, body: PRIVATE, url: 'https://evil.invalid' });
    expect((await f.runDelivery()).code).toBe('EVENT_INVALID'); expect(f.send).not.toHaveBeenCalled();
  });
  it('expired records never dispatch and cleanup only removes the new ledger, never sources', async () => {
    const f = queued(); f.setNow(EPOCH + 8 * 86_400_000);
    expect((await f.runDelivery()).code).toBe('MANUAL_REQUIRED'); expect(f.send).not.toHaveBeenCalled();
    await f.run(); await f.run(); expect(f.ledger()).toHaveLength(0);
    expect(f.records.has(`push_subscriptions/${SUB_ID}`)).toBe(true);
  });
});

describe('transport adapter and schedule contracts, with no external calls', () => {
  it.each(['SERVICES', 'DEVICE', 'CONTROL', 'DELIVERY'])('reports the fixed %s failure phase without private exception details', async (phase) => {
    const f = fixture();
    if (phase === 'SERVICES') f.loadServices.mockRejectedValue(new Error(PRIVATE));
    if (phase === 'DEVICE') f.auth.getUser.mockRejectedValue(new Error(PRIVATE));
    if (phase === 'CONTROL') f.setFailCommit(true);
    if (phase === 'DELIVERY') {
      await f.run();
      f.failedCollections.add(OWNER_EVENT_COLLECTION);
    }
    const result = await f.run();
    expect(result).toMatchObject({ ok: false, code: 'OWNER_SWEEP_FAILED', phase });
    expect(JSON.stringify(result)).not.toContain(PRIVATE);
    expect(f.send).not.toHaveBeenCalled();
  });
  it('logs only fixed configuration diagnostics after cron authentication, without weakening the key gate', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [name, value] of Object.entries(environment())) vi.stubEnv(name, value);
    vi.stubEnv('CRON_SECRET', 'private-short-sentinel');
    const response = { status: vi.fn(), json: vi.fn() }; response.status.mockReturnValue(response);
    authorize.mockResolvedValue({ ok: false });
    await ownerHandler({ headers: {} }, response);
    expect(warning).not.toHaveBeenCalled();
    authorize.mockResolvedValue({ ok: true });
    await ownerHandler({ headers: {}, body: { value: PRIVATE } }, response);
    expect(response.status).toHaveBeenLastCalledWith(503);
    expect(warning).toHaveBeenCalledExactlyOnceWith('[owner-notification-sweep]', {
      code: 'CONFIGURATION_REQUIRED', phase: 'CONFIGURATION', issues: ['CURSOR_SECRET_INVALID'],
    });
    const output = JSON.stringify([warning.mock.calls, response.json.mock.calls]);
    for (const secret of [PRIVATE, 'private-short-sentinel', UID, SUB_ID, ENDPOINT, ...Object.values(subscription().keys)]) {
      expect(output).not.toContain(secret);
    }
    expect(transport.sendNotification).not.toHaveBeenCalled();
  });
  it('refuses unauthenticated handler calls and ignores caller-supplied UID/body when disabled', async () => {
    const fetch = vi.fn(() => { throw new Error('NETWORK_FORBIDDEN'); }); vi.stubGlobal('fetch', fetch);
    vi.stubEnv('OWNER_EVENT_PUSH_ENABLED', 'false');
    const response = { status: vi.fn(), json: vi.fn() }; response.status.mockReturnValue(response);
    const request = { headers: {}, body: { uid: PRIVATE }, query: { uid: PRIVATE } };
    authorize.mockResolvedValue({ ok: false, error: PRIVATE }); await ownerHandler(request, response);
    expect(response.status).toHaveBeenCalledWith(401); expect(response.json).toHaveBeenCalledWith({ ok: false, code: 'AUTH_REQUIRED' });
    authorize.mockResolvedValue({ ok: true }); await ownerHandler(request, response);
    expect(response.json).toHaveBeenLastCalledWith({ ok: true, enabled: false, code: 'DISABLED' });
    expect(fetch).not.toHaveBeenCalled(); expect(transport.sendNotification).not.toHaveBeenCalled();
  });
  it.each([200, 201, 202])('accepts provider HTTP %s using one selected subscription and request-local VAPID settings', async (statusCode) => {
    transport.sendNotification.mockResolvedValue({ statusCode });
    const config = readOwnerNotificationConfig(environment());
    const payload = ownerPayload('booking', ownerHash('fake-event'), 'ko');
    expect(await sendSingleOwnerPush(subscription(), payload, config)).toEqual({ outcome: 'accepted' });
    expect(transport.sendNotification).toHaveBeenCalledWith(subscription(), JSON.stringify(payload), expect.objectContaining({ timeout: 5000, TTL: 86_400, urgency: 'high' }));
  });
  it.each([429, 500, 502, 503, 504])('bounded retry classification for HTTP %s without logging response text', async (statusCode) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    transport.sendNotification.mockRejectedValue({ statusCode, body: PRIVATE, message: PRIVATE });
    expect(await sendSingleOwnerPush(subscription(), {}, readOwnerNotificationConfig(environment()))).toEqual({ outcome: 'retryable' });
    expect(log).not.toHaveBeenCalled();
  });
  it.each([400, 401, 403, 404, 410, 413])('permanent rejection HTTP %s does not delete shared subscription or retry forever', async (statusCode) => {
    transport.sendNotification.mockRejectedValue({ statusCode, body: PRIVATE });
    expect(await sendSingleOwnerPush(subscription(), {}, readOwnerNotificationConfig(environment())))
      .toEqual({ outcome: 'rejected', ...([404, 410].includes(statusCode) ? { ended: true } : {}) });
  });
  it('network reset/no status is unknown, and no raw exception escapes', async () => {
    transport.sendNotification.mockRejectedValue(new Error(PRIVATE));
    expect(await sendSingleOwnerPush(subscription(), {}, readOwnerNotificationConfig(environment()))).toEqual({ outcome: 'unknown' });
  });
  it('registers one five-minute authenticated dispatcher job with no query-provided recipient', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(vercel.crons.filter((entry: { path: string }) => entry.path.includes('owner-notification-sweep')))
      .toEqual([{ path: '/api/cron-runner?job=owner-notification-sweep', schedule: '*/5 * * * *' }]);
    const dispatcher = readFileSync('api/cron-runner.js', 'utf8');
    expect(dispatcher).toContain("'owner-notification-sweep':    ownerNotificationSweep");
    expect(dispatcher.indexOf('await verifyCronRequest(req)')).toBeLessThan(dispatcher.indexOf('return JOBS[job](req, res)'));
    const worker = readFileSync('api/_crons/owner-notification-sweep.js', 'utf8');
    expect(worker).not.toMatch(/req\.(body|query)|sendPushToUser|console\./);
  });
  it('guards the producer metadata contracts separately from runtime query/queue behavior', () => {
    const source = (file: string) => readFileSync(file, 'utf8');
    expect(source('api/manual-payment-request.js')).toMatch(/status: 'AWAITING_VERIFICATION',\s*createdAt: FieldValue\.serverTimestamp\(\)/);
    expect(source('api/inquiry-submit.js')).toMatch(/status: 'NEW',\s*createdAt: FieldValue\.serverTimestamp\(\)/);
    expect(source('api/telegram-webhook-admin.js')).toMatch(/status: 'open',\s*createdAt: FieldValue\.serverTimestamp\(\)/);
    expect(source('api/mood-book.js')).toContain('const createdAt = Date.now()');
    expect(source('api/mood-book.js')).toContain("status: 'confirmed'");
    expect(source('api/capturePaypalOrder.js')).toContain('bookingRef: orderID');
    expect(source('api/capturePaypalOrder.js')).toContain("paypalEnvironment: _isSandboxCapture ? 'sandbox' : 'live'");
    expect(source('api/captureCartOrder.js')).toContain("paypalEnvironment: isSandbox ? 'sandbox' : 'live'");
    // 2026-10-10 recovery rewrite: `const bookingId = paypalTransactionId || bookingRef` → first confirm still derives it that way,
    //   re-confirm reuses the stored id (behavior proven in the next test).
    expect(source('api/_shared/booking-confirm.js')).toContain('const bookingId = alreadyConfirmed ? pending.paypalTransactionId || bookingRef : paypalTransactionId || bookingRef');
    // 2026-10-10 recovery rewrite: `provider: source === 'webhook' ? …` → `originalSource === 'webhook' ? …` inside bookingMirror
    expect(source('api/_shared/booking-confirm.js')).toContain("provider: originalSource === 'webhook' ? 'paypal-webhook' : 'paypal-manual'");
    expect(source('api/_shared/inquiry-response-delivery.js')).toContain("{ status: 'responded' }");
  });
  it('booking-confirm bookingId: PayPal tx id (else bookingRef) on first confirm, stable on re-confirm; provider by source', async () => {
    vi.resetModules();
    vi.doMock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: async () => ({ ok: true }) }));
    vi.doMock('../../api/_shared/ai-planner-trigger.js', () => ({ triggerAiPlanner: async () => ({ ok: true }) }));
    vi.doMock('../../api/_shared/customer-email-trigger.js', () => ({ sendCustomerEmailWithAlert: async () => ({ ok: true }) }));
    vi.doMock('../../api/_shared/notify.js', () => ({ notify: async () => {} }));
    vi.doMock('../../api/_shared/manual-payment-emails.js', () => ({ buildManualPaymentEmail: () => ({ subject: 's', html: 'h', text: 't' }) }));
    try {
      const { confirmBookingAsPaid } = await import('../../api/_shared/booking-confirm.js');
      const makeDb = (pendingId: string) => {
        const docs = new Map<string, Record<string, unknown>>([[`pending_bookings/${pendingId}`, {
          status: 'PENDING', productType: 'tour', customerEmail: 'a@example.com', priceKRW: 100000, passengers: 2,
        }]]);
        const ref = (path: string) => ({
          path,
          get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
          update: async (patch: Record<string, unknown>) => { docs.set(path, { ...(docs.get(path) || {}), ...patch }); },
        });
        const db = {
          collection: (c: string) => ({ doc: (id: string) => ref(`${c}/${id}`) }),
          runTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
            get: async (r: { path: string }) => ({ exists: docs.has(r.path), data: () => docs.get(r.path) }),
            set: (r: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => { docs.set(r.path, opts?.merge ? { ...(docs.get(r.path) || {}), ...data } : { ...data }); },
            update: (r: { path: string }, patch: Record<string, unknown>) => { docs.set(r.path, { ...(docs.get(r.path) || {}), ...patch }); },
          }),
        };
        return { db, docs };
      };
      // first confirm with a PayPal transaction id → bookings/{txId}
      const a = makeDb('REF-A');
      const first = await confirmBookingAsPaid({ db: a.db, bookingRef: 'REF-A', paypalTransactionId: 'TX-1', source: 'webhook' });
      expect(first).toMatchObject({ ok: true, bookingId: 'TX-1' });
      expect(a.docs.get('bookings/TX-1')).toMatchObject({ captureID: 'TX-1', bookingRef: 'REF-A', provider: 'paypal-webhook' });
      // re-confirm with a different id (admin) must NOT mint a second booking id — it reuses the stored one
      const again = await confirmBookingAsPaid({ db: a.db, bookingRef: 'REF-A', paypalTransactionId: 'TX-OTHER', source: 'admin', adminUid: 'u1' });
      expect(again).toMatchObject({ ok: true, bookingId: 'TX-1', alreadyConfirmed: true });
      expect(a.docs.has('bookings/TX-OTHER')).toBe(false);
      // first confirm without a transaction id → bookingRef is the id; admin → manual provider
      const b = makeDb('REF-B');
      const noTx = await confirmBookingAsPaid({ db: b.db, bookingRef: 'REF-B', source: 'admin', adminUid: 'u1' });
      expect(noTx).toMatchObject({ ok: true, bookingId: 'REF-B' });
      expect(b.docs.get('bookings/REF-B')).toMatchObject({ captureID: 'REF-B', provider: 'paypal-manual' });
    } finally {
      vi.doUnmock('../../api/_shared/booking-processor-trigger.js');
      vi.doUnmock('../../api/_shared/ai-planner-trigger.js');
      vi.doUnmock('../../api/_shared/customer-email-trigger.js');
      vi.doUnmock('../../api/_shared/notify.js');
      vi.doUnmock('../../api/_shared/manual-payment-emails.js');
      vi.resetModules();
    }
  });
});
