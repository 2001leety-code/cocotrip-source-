/* eslint-disable @typescript-eslint/no-explicit-any -- serial Firestore and handler doubles. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  OWNER_DELIVERY_TIMEOUT_MS, OWNER_NATIVE_CONTROL, OWNER_NATIVE_DOC, isOwnerInstallationId, answerFromOwnerApp, ownerPushSender, readOwnerDevice, sendNativeOwnerPush,
} from '../../api/_shared/owner-native-push.js';
import { OWNER_LEASE_MS, deliverOwnerEvent, newOwnerEvent, ownerEventId } from '../../api/_shared/owner-notification-delivery.js';
import { ownerHash, ownerPayload, validateOwnerSubscription } from '../../api/_shared/owner-notification-policy.js';
import { createAdminOwnerAppPushHandler, ownerAppPushTask, parseOwnerAppPushBody } from '../../api/admin-owner-app-push.js';
import { createOwnerAppAnswerHandler } from '../../api/owner-app-answer.js';

const NOW = Date.parse('2026-12-23T07:00:00.000Z');
const UID = 'fake-owner';
const ID = 'dA1b2C3d4E5f6G7h8I9j0K';
const OTHER_ID = 'eZ9y8X7w6V5u4T3s2R1q0P';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-controller-endpoint';
const SUB_ID = `${UID}_${Buffer.from(ENDPOINT).toString('base64').slice(-32)}`;
const bytes = (size: number) => Buffer.alloc(size, 4).toString('base64url');
const config = { enabled: true, uid: UID, subscriptionId: SUB_ID, adminEmail: 'fake-owner@example.invalid', language: 'ko', retentionDays: 7,
  scope: ownerHash('owner-notifications-v1', UID, SUB_ID, 'ko', 7) };
const NATIVE = `${OWNER_NATIVE_CONTROL}/${OWNER_NATIVE_DOC}`;
const record = (extra = {}) => ({ version: 1, uid: UID, installationId: ID, status: 'on', tested: true, testedAtMs: NOW - 1000, updatedAtMs: NOW - 900, ...extra });
const sub = { uid: UID, endpoint: ENDPOINT, keys: { p256dh: bytes(65), auth: bytes(16) } };
const auth = { getUser: async () => ({ uid: UID, email: 'fake-owner@example.invalid', emailVerified: true, disabled: false }) };
const device = validateOwnerSubscription(SUB_ID, sub, config) as any;
const CONTROL = 'owner_notification_control/v1';
/** What a healthy sweep leaves behind: the bound phone and a check that just finished. */
const running = (at = NOW, extra = {}) => ({ [`push_subscriptions/${SUB_ID}`]: sub,
  [CONTROL]: { version: 1, scope: config.scope, deviceHash: device.deviceHash, deliveryCheckedAtMs: at,
    sourceHealth: { bookings: { code: 'CHECKED', checkedAtMs: at, consecutiveFailures: 0 } }, ...extra } });

function store(rows: Record<string, any> = {}) {
  const records = new Map<string, any>(Object.entries(rows));
  let unreadable = '';
  let tail = Promise.resolve();
  const ref = (path: string) => ({ path, get: async () => {
    if (unreadable === path) throw new Error('private database detail');
    return { id: path.split('/')[1], exists: records.has(path), data: () => structuredClone(records.get(path)) };
  } });
  const db = {
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`),
      where: (field: string, _op: string, values: unknown[]) => ({ limit: () => ({ get: async () => ({ docs: [...records]
        .filter(([path, row]) => path.startsWith(`${name}/`) && values.includes(row[field])).map(([, row]) => ({ data: () => structuredClone(row) })) }) }) }) }),
    runTransaction: async (work: any) => {
      const before = tail; let release!: () => void;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await before;
      try {
        return await work({ get: (target: any) => target.get(),
          set: (target: any, value: any) => { records.set(target.path, structuredClone(value)); },
          update: (target: any, value: any) => { records.set(target.path, { ...records.get(target.path), ...structuredClone(value) }); } });
      } finally { release(); }
    },
  };
  return { db, records, breakRead: (path: string) => { unreadable = path; } };
}

/** What the app does with one message: show it and, when asked, say so; or say that it could not show. */
const phoneAnswers = (db: any, id: string, payload: any, shown: boolean, at: number) =>
  shown && !payload.ack ? Promise.resolve({ linked: false }) : answerFromOwnerApp({ db } as any, config as any, { installationId: id, tag: payload.tag, shown, able: shown, send: '' }, at);
const accepted = (db: any, at = NOW) => vi.fn(async (id: string, payload: any) => { await phoneAnswers(db, id, payload, true, at); return { outcome: 'accepted' } as any; });
const heldBack = (db: any, tag: string, at: number, installationId = ID, send = 'send-1', able = false) =>
  answerFromOwnerApp({ db } as any, config as any, { installationId, tag, shown: false, able, send }, at);

beforeEach(() => { vi.stubEnv('VERCEL_ENV', 'production'); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('Control 앱으로 한 번 보내기 (FCM HTTP v1)', () => {
  const access = async () => ({ projectId: 'example-project', accessToken: 'fake-access-token' });
  const payload = ownerPayload('inquiry', 'a'.repeat(64), 'ko') as any;
  const answer = (status: number, body: unknown = {}) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
  const send = (fetchImpl: any, options: any = undefined, deps: any = {}) => sendNativeOwnerPush(ID, payload, options, { access, fetchImpl, ...deps });

  it('우리 앱 하나에만, 급하게, 남은 시간만큼만, 정해진 문구로 보낸다', async () => {
    const fetchImpl = answer(200, { name: 'x' });
    expect(await send(fetchImpl, { ttlSeconds: 3600 })).toEqual({ outcome: 'accepted', code: 'ACCEPTED' });
    const [url, init] = fetchImpl.mock.calls[0] as any;
    expect(url).toBe('https://fcm.googleapis.com/v1/projects/example-project/messages:send');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fake-access-token' } });
    expect(JSON.parse(init.body)).toEqual({ message: { fid: ID,
      data: { title: 'CocoTrip 운영 알림', body: '새 문의가 왔어요. 내용을 불러오지 못해 자세히 못 적었어요. 앱에서 확인해 주세요.', tag: `owner-${'a'.repeat(64)}` },
      android: { priority: 'HIGH', ttl: '3600s', restricted_package_name: 'com.cocotrip.owner' } } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['앱이 지워짐', 404, { error: { details: [{ errorCode: 'UNREGISTERED' }] } }, 'rejected', 'PHONE_GONE'],
    ['다른 프로젝트의 앱', 403, { error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } }, 'rejected', 'PHONE_GONE'],
    ['권한이나 API 가 꺼짐', 403, { error: { status: 'PERMISSION_DENIED' } }, 'rejected', 'PERMISSION_REQUIRED'],
    ['없는 프로젝트', 404, { error: { status: 'NOT_FOUND' } }, 'rejected', 'REFUSED'],
    ['잘못된 요청', 400, { error: { details: [{ errorCode: 'INVALID_ARGUMENT' }] } }, 'rejected', 'REFUSED'],
    ['한도 초과', 429, {}, 'retryable', 'PROVIDER_BUSY'],
    ['구글 과부하', 503, {}, 'retryable', 'PROVIDER_BUSY'],
    ['구글 오류', 500, {}, 'retryable', 'PROVIDER_BUSY'],
  ])('%s', async (_name, status, body, outcome, code) => {
    const fetchImpl = answer(status as number, body);
    expect(await send(fetchImpl)).toEqual({ outcome, code });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('답을 못 받으면 "모름", 아예 나가지 못했으면 "안 감"', async () => {
    expect(await send(vi.fn(async () => { throw new TypeError('fetch failed'); }))).toMatchObject({ outcome: 'unknown' });
    expect(await send(vi.fn(async () => { throw Object.assign(new TypeError('x'), { cause: { code: 'ECONNRESET' } }); }))).toMatchObject({ outcome: 'unknown' });
    expect(await send(vi.fn(async () => { throw Object.assign(new TypeError('x'), { cause: { code: 'ENOTFOUND' } }); }))).toMatchObject({ outcome: 'rejected', code: 'NOT_SENT' });
    const late = vi.fn((_url: string, init: any) => new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('late'))); }));
    expect(await send(late, undefined, { timeoutMs: 5 })).toMatchObject({ outcome: 'unknown' });
  });

  it('보낼 권한을 못 얻으면 보내지 않는다', async () => {
    const fetchImpl = answer(200);
    for (const broken of [async () => { throw new Error('private key detail'); }, async () => ({}), async () => ({ projectId: '../x', accessToken: 'a' }), () => new Promise(() => {})]) {
      expect(await send(fetchImpl, undefined, { access: broken, accessTimeoutMs: 5 })).toEqual({ outcome: 'rejected', code: 'ACCESS_UNAVAILABLE' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('미리보기 배포에서는 어디로도 보내지 않는다', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const fetchImpl = answer(200);
    expect(await send(fetchImpl)).toMatchObject({ outcome: 'suppressed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('두 길 중 하나로만', () => {
  const web = () => vi.fn(async () => ({ outcome: 'accepted' }));
  const native = (outcome: string, code = 'X') => vi.fn(async () => ({ outcome, code }));
  const alert = { title: 't', body: 'b', tag: 'owner-1' };
  const ring = async (rows: any, sendNative: any, sendWeb = web()) => {
    const s = store(rows);
    const outcome = await ownerPushSender({ db: s.db } as any, { sendWeb, sendNative } as any)({ endpoint: ENDPOINT } as any, alert, config, { ttlSeconds: 60 });
    return { outcome, sendWeb, sendNative, row: s.records.get(NATIVE) };
  };

  it.each([
    ['연결한 적 없음', {}], ['시험 중', { [NATIVE]: record({ status: 'testing' }) }], ['직접 끔', { [NATIVE]: record({ status: 'off' }) }],
    ['끊긴 폰', { [NATIVE]: record({ status: 'gone' }) }], ['다른 사람 기록', { [NATIVE]: record({ uid: 'other' }) }],
    ['깨진 기록', { [NATIVE]: record({ installationId: '../x' }) }],
  ])('%s → 지금처럼 웹 푸시로만', async (_name, rows) => {
    const r = await ring(rows, native('accepted'));
    expect(r.sendNative).not.toHaveBeenCalled();
    expect(r.sendWeb.mock.calls).toEqual([[{ endpoint: ENDPOINT }, alert, config, { ttlSeconds: 60 }]]);
  });

  it('켜져 있으면 앱으로만', async () => {
    const r = await ring({ [NATIVE]: record() }, native('accepted'));
    expect(r.sendNative.mock.calls).toEqual([[ID, { ...alert, linked: true }, { ttlSeconds: 60 }]]);
    expect(r.sendWeb).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'retryable'])('앱에 갔는지 모르거나 다시 보낼 일(%s)이면 웹 푸시를 겹쳐 보내지 않는다', async (outcome) => {
    const r = await ring({ [NATIVE]: record() }, native(outcome));
    expect(r.outcome).toMatchObject({ outcome });
    expect(r.sendWeb).not.toHaveBeenCalled();
    expect(r.row.status).toBe('on');
  });

  it('확실히 안 갔으면 그 자리에서 웹 푸시로 보내고, 사라진 폰만 끊는다', async () => {
    const gone = await ring({ [NATIVE]: record() }, native('rejected', 'PHONE_GONE'));
    expect(gone.outcome).toEqual({ outcome: 'accepted' });
    expect(gone.sendWeb).toHaveBeenCalledTimes(1);
    expect(gone.row.status).toBe('gone');
    const refused = await ring({ [NATIVE]: record() }, native('rejected', 'PERMISSION_REQUIRED'));
    expect(refused.sendWeb).toHaveBeenCalledTimes(1);
    expect(refused.row.status).toBe('on');
  });

  it('기록을 못 읽어도 웹 푸시로 간다', async () => {
    const s = store({ [NATIVE]: record() });
    s.breakRead(NATIVE);
    const sendWeb = web();
    expect(await ownerPushSender({ db: s.db } as any, { sendWeb, sendNative: native('accepted') } as any)({} as any, alert, config)).toEqual({ outcome: 'accepted' });
    expect(sendWeb).toHaveBeenCalledTimes(1);
  });
});

describe('실제 장부와 함께: 겹치거나 빠지지 않는다', () => {
  it('알림 2,000건을 앱·웹이 제멋대로 실패하는 상황에서 보내도 두 번 울리지 않는다', async () => {
    let seed = 7;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const rings = new Map<string, string[]>();
    const s = store({ [`push_subscriptions/${SUB_ID}`]: sub });
    const hit = (tag: string, way: string) => { rings.set(tag, [...(rings.get(tag) || []), way]); };
    const webRefused = new Set<string>();
    const busy = new Map<string, number>();
    const sendNative = async (_id: string, payload: any) => {
      const roll = random();
      if (roll < 0.7) { hit(payload.tag, 'app'); return { outcome: 'accepted' }; }
      if (roll < 0.78) { if (random() < 0.5) hit(payload.tag, 'app'); return { outcome: 'unknown', code: 'NO_ANSWER' }; }
      if (roll < 0.88) { busy.set(payload.tag, (busy.get(payload.tag) || 0) + 1); return { outcome: 'retryable', code: 'PROVIDER_BUSY' }; }
      return { outcome: 'rejected', code: roll < 0.94 ? 'PHONE_GONE' : 'REFUSED' };
    };
    const sendWeb = async (_sub: any, payload: any) => {
      if (random() < 0.9) { hit(payload.tag, 'web'); return { outcome: 'accepted' }; }
      webRefused.add(payload.tag);
      return { outcome: 'rejected' };
    };
    const send = ownerPushSender({ db: s.db } as any, { sendWeb, sendNative } as any);
    let at = NOW;
    let unknown = 0;
    let gaveUp = 0;
    for (let i = 0; i < 2000; i++) {
      // The owner links, unlinks and changes phones along the way; a rolled-back deployment ignores the record altogether.
      if (i % 25 === 0) s.records.set(NATIVE, record({ status: random() < 0.75 ? 'on' : 'off', updatedAtMs: at }));
      const event = { kind: 'refund', eventKey: ownerHash('alert', i), occurredAtMs: at };
      const id = ownerEventId(event, config, device);
      s.records.set(`owner_alert_events/${id}`, newOwnerEvent(event, config, device, at));
      const tag = `owner-${event.eventKey}`;
      let code = '';
      for (let turn = 0; turn < 6; turn++) {
        const rolledBack = random() < 0.1;
        const result = await deliverOwnerEvent({ db: s.db, auth } as any, config as any, device, id,
          { now: () => at, send: rolledBack ? sendWeb : send, collection: 'owner_alert_events', timeoutMs: OWNER_DELIVERY_TIMEOUT_MS } as any);
        if (!['ALREADY_HANDLED', 'NOT_DUE'].includes(result.code)) code = result.code;
        at += 300_000;
      }
      const count = (rings.get(tag) || []).length;
      expect(count).toBeLessThanOrEqual(1);
      if (code === 'PROVIDER_ACCEPTED') expect(count).toBe(1);
      else if (code === 'OUTCOME_UNKNOWN') unknown++;
      else {
        // Nothing gives up silently: both ways refused it, or Google was busy on the last try. Telegram still has these.
        expect(code).toBe('MANUAL_REQUIRED');
        expect(webRefused.has(tag) || (busy.get(tag) || 0) > 0).toBe(true);
        gaveUp++;
      }
    }
    expect(unknown).toBeGreaterThan(0);
    expect(gaveUp).toBeGreaterThan(0);
  });

  it('앱이 받는 동안에는 크롬 등록이 지워져도 같은 장부로 계속 보내고, 두 번 울리지 않는다', async () => {
    const rows = { ...running(), [NATIVE]: record() } as any;
    delete rows[`push_subscriptions/${SUB_ID}`];
    const s = store(rows);
    const services = { db: s.db, auth } as any;
    const kept = await readOwnerDevice(services, config);
    expect(kept).toEqual({ subscription: null, deviceHash: device.deviceHash });
    const deliver = async (key: string, outcome: any) => {
      const event = { kind: 'refund', eventKey: ownerHash('alert', key), occurredAtMs: NOW };
      const id = ownerEventId(event, config, device);
      s.records.set(`owner_alert_events/${id}`, newOwnerEvent(event, config, device, NOW));
      const sendNative = vi.fn(async () => outcome);
      const sendWeb = vi.fn();
      const run = () => deliverOwnerEvent(services, config as any, kept as any, id, { now: () => NOW, collection: 'owner_alert_events',
        send: ownerPushSender(services, { sendWeb, sendNative } as any), readDevice: readOwnerDevice } as any);
      const codes = [(await run()).code, (await run()).code];
      expect(sendNative).toHaveBeenCalledTimes(1);
      expect(sendWeb).not.toHaveBeenCalled();
      return codes;
    };
    expect(await deliver('a', { outcome: 'accepted' })).toEqual(['PROVIDER_ACCEPTED', 'ALREADY_HANDLED']);
    // Nobody got it: tried again. Once the phone is gone for good, alerts wait until the owner links one again.
    expect(await deliver('b', { outcome: 'rejected', code: 'ACCESS_UNAVAILABLE' })).toEqual(['RETRY_SCHEDULED', 'NOT_DUE']);
    expect(await deliver('c', { outcome: 'rejected', code: 'PHONE_GONE' })).toEqual(['RETRY_SCHEDULED', 'NOT_DUE']);
    for (const status of ['gone', 'off', 'testing']) {
      if (status !== 'gone') s.records.set(NATIVE, record({ status }));
      expect(await readOwnerDevice(services, config)).toEqual({ subscription: null, deviceHash: device.deviceHash, nobody: true });
    }
    // Never linked, or another account's record: the same, so that the app can be linked.
    for (const row of [record({ uid: 'other' }), undefined]) {
      if (row) s.records.set(NATIVE, row); else s.records.delete(NATIVE);
      expect(await readOwnerDevice(services, config)).toMatchObject({ nobody: true });
    }
    // No binding yet: as before, there is no phone to send to.
    s.records.set(NATIVE, record());
    expect(await readOwnerDevice({ db: s.db, auth: { getUser: async () => ({ uid: UID, disabled: true }) } } as any, config)).toBeNull();
    s.records.set(CONTROL, { ...s.records.get(CONTROL), scope: 'c'.repeat(64) });
    expect(await readOwnerDevice(services, config)).toBeNull();
  });

  it('폰이 알림을 못 띄웠다고 알리면 그 알림을 되돌려 크롬으로 보내고, 번호를 모르면 아무 일도 없다', async () => {
    const s = store({ ...running(), [NATIVE]: record() });
    const services = { db: s.db, auth } as any;
    const add = (key: string) => {
      const event = { kind: 'refund', eventKey: ownerHash('alert', key), occurredAtMs: NOW };
      const id = ownerEventId(event, config, device);
      s.records.set(`owner_alert_events/${id}`, newOwnerEvent(event, config, device, NOW));
      return { id, tag: `owner-${event.eventKey}`, path: `owner_alert_events/${id}` };
    };
    let at = NOW;
    const sendWeb = vi.fn(async () => ({ outcome: 'accepted' }));
    const sendNative = vi.fn(async () => ({ outcome: 'accepted' }));
    const deliver = (id: string) => deliverOwnerEvent(services, config as any, device, id, { now: () => at, collection: 'owner_alert_events',
      send: ownerPushSender(services, { sendWeb, sendNative } as any), readDevice: readOwnerDevice } as any);
    const [one, two] = [add('one'), add('two')];
    const sends = new Map<string, string>();
    const held = (tag: string, installationId = ID) => heldBack(s.db, tag, at, installationId, sends.get(tag) || '');
    expect([(await deliver(one.id)).code, (await deliver(two.id)).code]).toEqual(['PROVIDER_ACCEPTED', 'PROVIDER_ACCEPTED']);
    for (const { tag, path } of [one, two]) sends.set(tag, s.records.get(path).attemptToken);
    expect(await held(one.tag, OTHER_ID)).toEqual({ linked: false });
    expect(await held(one.tag, `${ID}x`)).toEqual({ linked: false });
    expect(s.records.get(one.path).status).toBe('accepted');
    expect(s.records.get(NATIVE).status).toBe('on');
    at += 5000;
    await held(one.tag); await held(two.tag); await held('owner-link-done');
    expect(s.records.get(NATIVE).status).toBe('gone');
    expect([(await deliver(one.id)).code, (await deliver(two.id)).code]).toEqual(['PROVIDER_ACCEPTED', 'PROVIDER_ACCEPTED']);
    expect(sendNative).toHaveBeenCalledTimes(2);
    expect(sendWeb).toHaveBeenCalledTimes(2);
    // The answer to the first call was lost and the app calls again, at once or much later: it does not ring twice.
    await held(one.tag);
    at += 7_200_000;
    await held(one.tag);
    expect(await deliver(one.id)).toEqual({ code: 'ALREADY_HANDLED' });
    // An unknown number changes nothing.
    s.records.set(NATIVE, record({ installationId: OTHER_ID }));
    at += 120_000;
    await held(one.tag);
    expect(s.records.get(one.path).status).toBe('accepted');
    expect(s.records.get(NATIVE).status).toBe('on');
  });

  it('폰의 답이 서버 기록보다 먼저 오거나, 그 사이 되돌리기·폰 바꾸기를 해도 그 알림은 남는다', async () => {
    for (const change of ['none', 'crash', 'off', 'switch', 'retest'] as const) {
      const s = store({ ...running(), [NATIVE]: record({ confirmed: true }) });
      const services = { db: s.db, auth } as any;
      const event = { kind: 'refund', eventKey: ownerHash('alert', change), occurredAtMs: NOW };
      const id = ownerEventId(event, config, device);
      const path = `owner_alert_events/${id}`;
      s.records.set(path, newOwnerEvent(event, config, device, NOW));
      let first = '';
      const held = (at: number) => heldBack(s.db, `owner-${event.eventKey}`, at, ID, first);
      const rang: string[] = [];
      let at = NOW;
      const run = (sendNative: any) => deliverOwnerEvent(services, config as any, device, id, { now: () => at, collection: 'owner_alert_events',
        send: ownerPushSender(services, { sendWeb: async () => { rang.push('chrome'); return { outcome: 'accepted' }; }, sendNative } as any), readDevice: readOwnerDevice } as any);
      const press = (input: any) => ownerAppPushTask({ db: s.db, auth, config, input, now: () => at, send: accepted(s.db, at), sendWeb: async () => ({ outcome: 'accepted' }), wait: async () => {} } as any) as Promise<any>;
      await run(async (_id: string, _payload: any, options: any) => {
        first = options.sendId;
        // Google took it, and the phone answers before this result is written.
        if (change === 'none' || change === 'crash') await held(at);
        return { outcome: 'accepted' };
      });
      if (change === 'crash') {
        s.records.set(path, { ...s.records.get(path), status: 'sending', heldWhileSending: true, leaseUntilMs: NOW + OWNER_LEASE_MS });
        at += OWNER_LEASE_MS + 1;
        expect(await run(vi.fn())).toEqual({ code: 'RETRY_SCHEDULED' });
      }
      at += 21_000;
      if (change === 'off') expect((await press({ action: 'off', revision: NOW - 900 })).data.state).toBe('off');
      if (change === 'switch' || change === 'retest') {
        if (change === 'retest') s.records.set(NATIVE, record({ status: 'gone' }));
        const test = await press({ action: 'register', installationId: OTHER_ID });
        if (change === 'switch') expect((await press({ action: 'confirm', revision: test.data.revision, installationId: OTHER_ID })).data.state).toBe('on');
      }
      if (!['none', 'crash'].includes(change)) await held(at);
      expect(s.records.get(path)).toMatchObject({ status: 'retryable', outcomeCode: 'HELD_BY_PHONE' });
      // The next run brings it to whoever receives alerts now, once.
      for (let i = 0; i < 3; i++) { await run(async (to: string) => { rang.push(to); return { outcome: 'accepted' }; }); await held(at + 20_000); at += 300_000; }
      expect([change, rang]).toEqual([change, [change === 'switch' ? OTHER_ID : 'chrome']]);
    }
  });

  it('크롬 기기를 새로 등록한 뒤에도, 그 전에 쌓인 알림을 폰이 되돌리면 찾는다', async () => {
    const before = { scope: 'd'.repeat(64), deviceHash: 'e'.repeat(64), completedAtMs: NOW - 60_000 };
    const s = store({ ...running(NOW, { previousDevices: [before] }), [NATIVE]: record() });
    const event = { kind: 'refund', eventKey: ownerHash('alert', 'waited'), occurredAtMs: NOW - 120_000 };
    const path = `owner_alert_events/${ownerEventId(event, before, before)}`;
    s.records.set(path, { ...newOwnerEvent(event, { ...config, ...before } as any, before as any, NOW - 120_000), status: 'accepted', attempts: 1, attemptToken: 'send-1' });
    await heldBack(s.db, `owner-${event.eventKey}`, NOW);
    expect(s.records.get(path)).toMatchObject({ status: 'retryable', nextAttemptAtMs: NOW });
    // While the registration is being replaced it cannot be looked up yet: the app keeps it and asks again.
    s.records.set(CONTROL, { ...s.records.get(CONTROL), scope: 'c'.repeat(64) });
    s.records.set(NATIVE, record());
    expect(await heldBack(s.db, `owner-${event.eventKey}`, NOW + 120_000)).toEqual({ linked: true, later: true });
    expect(s.records.get(NATIVE).status).toBe('on');
  });

  it('며칠 뒤 다시 연결된 폰이 옛 알림을 돌려줘도 연결은 그대로이고, 그 알림만 다시 간다', async () => {
    const s = store({ ...running(), [NATIVE]: record() });
    const event = { kind: 'refund', eventKey: ownerHash('alert', 'old'), occurredAtMs: NOW };
    const path = `owner_alert_events/${ownerEventId(event, config, device)}`;
    s.records.set(path, { ...newOwnerEvent(event, config, device, NOW), status: 'accepted', attempts: 1, attemptToken: 'send-1' });
    expect(await heldBack(s.db, `owner-${event.eventKey}`, NOW + 3_600_000, ID, 'send-1', true)).toEqual({ linked: true });
    expect(s.records.get(NATIVE).status).toBe('on');
    expect(s.records.get(path).status).toBe('retryable');
    // The first copy of the same answer arrives only now, from when the alerts were still off: nothing ends.
    expect(await heldBack(s.db, `owner-${event.eventKey}`, NOW + 3_600_001, ID, 'send-1', false)).toEqual({ linked: true });
    expect(s.records.get(NATIVE).status).toBe('on');
  });

  it('폰이 부르는 주소는 모양이 맞는 요청만 받고, 모르는 번호에는 아무 일도 하지 않는다', async () => {
    const env = { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_UID: UID, OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID,
      OWNER_NOTIFICATION_LANGUAGE: 'ko', OWNER_NOTIFICATION_RETENTION_DAYS: '7', ADMIN_EMAIL: 'fake-owner@example.invalid', CRON_SECRET: 'x'.repeat(32),
      VAPID_PUBLIC_KEY: bytes(65), VITE_VAPID_PUBLIC_KEY: bytes(65), VAPID_PRIVATE_KEY: bytes(32) };
    const s = store({ ...running(), [NATIVE]: record() });
    const loadDb = vi.fn(async () => s.db);
    const call = async (body: unknown, request: any = {}, options: any = {}) => {
      const res: any = { writeHead(status: number) { res.status = status; }, end(text: string) { res.body = JSON.parse(text); } };
      await createOwnerAppAnswerHandler({ env, loadDb, now: () => NOW, ...options } as any)({ method: 'POST', headers: { 'content-type': 'application/json' }, body, ...request }, res);
      return [res.status, res.body];
    };
    for (const bad of [null, {}, '{', { installationId: ID }, { installationId: ID, tag: 'owner-a' }, { installationId: '../x', tag: 'owner-a', shown: false, able: false, send: 'send-1' }, { installationId: ID, tag: 'x', shown: false, able: false, send: 'send-1' }, { installationId: ID, tag: 'owner-a', shown: 'no', able: false, send: 'send-1' }, { installationId: ID, tag: 'owner-a', shown: false, able: false, send: 'X y' }, { installationId: ID, tag: 'owner-a', shown: false, able: false, send: '', extra: 1 }, 'x'.repeat(900)]) {
      expect((await call(bad))[0]).toBe(400);
    }
    expect((await call({ installationId: ID, tag: 'owner-a', shown: false, able: false, send: 'send-1' }, { method: 'GET' }))[0]).toBe(405);
    expect(loadDb).not.toHaveBeenCalled();
    expect(await call({ installationId: OTHER_ID, tag: 'owner-a', shown: false, able: false, send: 'send-1' })).toEqual([200, { ok: true, linked: false }]);
    expect(await call({ installationId: ID, tag: 'owner-status', shown: true, able: true, send: '' })).toEqual([200, { ok: true, linked: true }]);
    expect(s.records.get(NATIVE).status).toBe('on');
    expect(await call({ installationId: ID, tag: 'owner-a', shown: false, able: false, send: 'send-1' })).toEqual([200, { ok: true, linked: false }]);
    expect(s.records.get(NATIVE).status).toBe('gone');
    expect(await call({ installationId: ID, tag: 'owner-a', shown: false, able: false, send: 'send-1' }, {}, { loadDb: async () => { throw new Error('private'); } })).toEqual([503, { ok: false }]);
  });

  it('보내기 전 확인만 잠깐 실패하면 아무것도 안 간 것이므로 5분 뒤 다시 보낸다', async () => {
    const event = { kind: 'refund', eventKey: ownerHash('alert', 'z'), occurredAtMs: NOW };
    const id = ownerEventId(event, config, device);
    const s = store({ ...running(), [`owner_alert_events/${id}`]: newOwnerEvent(event, config, device, NOW) });
    const send = vi.fn(async () => ({ outcome: 'accepted' }));
    let at = NOW;
    let broken = true;
    const readDevice = async (...args: [any, any]) => { if (broken) throw new Error('private'); return readOwnerDevice(...args); };
    const run = () => deliverOwnerEvent({ db: s.db, auth } as any, config as any, device, id, { now: () => at, collection: 'owner_alert_events', send, readDevice } as any);
    expect((await run()).code).toBe('RETRY_SCHEDULED');
    expect(send).not.toHaveBeenCalled();
    broken = false;
    at += 300_000;
    expect((await run()).code).toBe('PROVIDER_ACCEPTED');
    expect(send).toHaveBeenCalledTimes(1);
    // The link unreadable and no Chrome registration left: not sent either.
    s.breakRead(NATIVE);
    expect(await ownerPushSender({ db: s.db } as any)(null as any, { title: 't' } as any, config)).toEqual({ outcome: 'retryable' });
  });

  it('두 길을 이어 써도 시간 안에 끝난다', () => {
    const source = readFileSync(new URL('../../api/_crons/owner-notification-sweep.js', import.meta.url), 'utf8');
    expect(source).toContain('const send = options.send || ownerPushSender(services);');
    expect(source).toContain('timeoutMs: OWNER_DELIVERY_TIMEOUT_MS, readDevice: readOwnerDevice');
    // access 2 s + app 4 s + web push 5 s fit in one delivery; a delivery that starts last ends before the 60 s limit.
    expect(OWNER_DELIVERY_TIMEOUT_MS).toBeGreaterThan(11_000);
    expect(32_000 + OWNER_DELIVERY_TIMEOUT_MS).toBeLessThan(55_000);
    expect(OWNER_DELIVERY_TIMEOUT_MS).toBeLessThan(OWNER_LEASE_MS);
  });
});

describe('폰 연결 화면의 API', () => {
  const alertOf = (turn: number) => ({ title: 't', body: 'b', tag: `owner-${turn}` });
  const task = (db: any, input: any, send: any = accepted(db, NOW), at = NOW, sendWeb: any = async () => ({ outcome: 'accepted' })) =>
    ownerAppPushTask({ db, auth, config, input, now: () => at, send, sendWeb, wait: async () => {} } as any) as Promise<any>;

  it('시험 알림 → "떴어요" → 켜짐 → 되돌리기 → 다시 켜기', async () => {
    const s = store(running());
    const send = accepted(s.db);
    expect(await task(s.db, { action: 'status', installationId: ID })).toEqual({ ok: true, data: { state: 'none', revision: 0, tested: false, delivering: true, failing: false, receiver: 'chrome' } });
    const registered = await task(s.db, { action: 'register', installationId: ID }, send);
    expect(registered.data).toMatchObject({ state: 'testing', tested: true, phone: 'this', test: 'SENT' });
    expect(s.records.get(NATIVE).status).toBe('testing');
    expect((send.mock.calls[0] as any)[1].linked).toBeUndefined();
    const on = await task(s.db, { action: 'confirm', revision: registered.data.revision, installationId: ID }, send, NOW + 5000);
    expect(on.data.state).toBe('on');
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[1] as any)[1]).toMatchObject({ ack: true, tag: expect.stringMatching(/^owner-link-done-/) });
    expect((send.mock.calls[1] as any)[1].linked).toBeUndefined();
    expect((await task(s.db, { action: 'confirm', revision: on.data.revision, installationId: ID }, send, NOW + 6000)).data.state).toBe('on');
    expect(send).toHaveBeenCalledTimes(2);
    const off = await task(s.db, { action: 'off', revision: on.data.revision }, send, NOW + 7000);
    expect(off.data.state).toBe('off');
    expect((await task(s.db, { action: 'resume', revision: off.data.revision }, send, NOW + 8000)).data.state).toBe('on');
    expect(JSON.stringify([registered, on, off])).not.toContain(ID);
  });

  /**
   * Everything together, with the real ledger: phones whose alerts go on and off (Google hears of it at once or late),
   * Chrome registrations that disappear, end or are replaced, presses on both phones, and alerts all the while.
   * Whatever happened, each alert shows exactly once by the time the owner has linked a working phone.
   */
  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))('무슨 순서로 바꿔도 알림은 하나도 빠지지 않고 한 번씩만 뜬다 (%i)', async (first) => {
    let seed = first * 7919;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
    const s = store(running());
    const services = { db: s.db, auth } as any;
    const chromeDoc = `push_subscriptions/${SUB_ID}`;
    let chromeEnded = false;
    let at = NOW;
    const shown: string[] = [];
    const phones = new Map([ID, OTHER_ID].map((id) => [id, { allowed: true, registered: true }]));
    const log: string[] = [];
    const sendNative = async (id: string, payload: any, options: any) => {
      const phone = phones.get(id)!;
      if (!phone.registered) return { outcome: 'rejected', code: 'PHONE_GONE' };
      if (phone.allowed) {
        shown.push(payload.tag);
        const answer = () => phoneAnswers(s.db, id, payload, true, at);
        if (random() < 0.7) await answer(); else later.push(answer);
        return { outcome: 'accepted' };
      }
      phone.registered = false;
      // It answers again days later too, or first when its alerts are on again and it may be linked again.
      const held = async () => {
        await heldBack(s.db, payload.tag, at, id, options?.sendId || '', phone.allowed);
        if (random() < 0.3) again.push(() => heldBack(s.db, payload.tag, at, id, options?.sendId || '', phone.allowed));
      };
      if (random() < 0.5) await held(); else later.push(held);
      return { outcome: 'accepted' };
    };
    const later: Array<() => Promise<unknown>> = [];
    const again: Array<() => Promise<unknown>> = [];
    const sendWeb = async (_sub: any, payload: any) => {
      if (chromeEnded) return { outcome: 'rejected', ended: true };
      shown.push(payload.tag); return { outcome: 'accepted' };
    };
    const events: Array<{ id: string; tag: string }> = [];
    const sweep = async () => {
      at += 300_000;
      const phone = await readOwnerDevice(services, config) as any;
      if (!phone) return;
      for (const { id } of phone.nobody ? [] : events) await deliverOwnerEvent(services, config as any, device, id, { now: () => at, collection: 'owner_alert_events',
        send: ownerPushSender(services, { sendWeb, sendNative } as any), readDevice: readOwnerDevice } as any);
      s.records.set(CONTROL, { ...s.records.get(CONTROL), deliveryCheckedAtMs: at });
    };
    const press = async (id: string, action: string) => {
      const current = (await task(s.db, { action: 'status', installationId: id }, sendNative, at, sendWeb)).data;
      if (action === 'confirm' && !(current.state === 'testing' && current.tested && current.phone === 'this')) return;
      log.push(`${action}:${id === ID ? 'A' : 'B'}`);
      await task(s.db, action === 'register' ? { action, installationId: id } : action === 'confirm' ? { action, revision: current.revision, installationId: id }
        : { action, revision: current.revision || 1 }, sendNative, at, sendWeb);
    };
    await press(ID, 'register');
    for (let turn = 0; turn < 60; turn++) {
      const id = pick([ID, OTHER_ID]);
      const phone = phones.get(id)!;
      const roll = random();
      if (roll < 0.3) {
        const event = { kind: 'refund', eventKey: ownerHash('alert', String(turn)), occurredAtMs: at };
        const key = ownerEventId(event, config, device);
        s.records.set(`owner_alert_events/${key}`, newOwnerEvent(event, config, device, at));
        events.push({ id: key, tag: `owner-${event.eventKey}` });
      } else if (roll < 0.45) { phone.allowed = false; if (random() < 0.5) phone.registered = false; log.push('alerts off'); }
      else if (roll < 0.6) { phone.allowed = true; phone.registered = true; log.push('alerts on'); }
      else if (roll < 0.65) { chromeEnded = true; log.push('chrome ended'); }
      else if (roll < 0.68) { s.records.delete(chromeDoc); log.push('chrome deleted'); }
      else await press(id, pick(['register', 'confirm', 'confirm', 'off', 'resume']));
      while (later.length && random() < 0.7) await later.shift()!();
      while (again.length && random() < 0.3) await again.shift()!();
      at += 21_000;
      if (random() < 0.7) await sweep();
    }
    await sweep();
    for (const answer of later.splice(0)) await answer();
    at += 21_000;
    phones.set(OTHER_ID, { allowed: true, registered: true });
    await press(OTHER_ID, 'register');
    await press(OTHER_ID, 'confirm');
    for (const answer of later.splice(0)) await answer();
    for (let i = 0; i < 4; i++) { await sweep(); for (const answer of again.splice(0)) await answer(); }
    const count = (tag: string) => shown.filter((item) => item === tag).length;
    expect([log.join(' '), events.map(({ tag }) => count(tag))]).toEqual([log.join(' '), events.map(() => 1)]);
  });

  it('시험 알림이 거절되면 켤 수 없고 까닭을 정해진 말로만 알린다', async () => {
    const s = store(running());
    const r = await task(s.db, { action: 'register', installationId: ID }, async () => ({ outcome: 'rejected', code: 'PERMISSION_REQUIRED' }));
    expect(r.data).toMatchObject({ state: 'testing', tested: false, test: 'PERMISSION_REQUIRED' });
    expect(await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: ID })).toEqual({ ok: false, code: 'STATE_CHANGED' });
    expect(s.records.get(NATIVE).status).toBe('testing');
  });

  it('두 폰에서 함께 시험하면, 한 폰에서 본 것으로 다른 폰을 켜지 않는다', async () => {
    const s = store(running());
    const a = await task(s.db, { action: 'register', installationId: ID });
    const b = await task(s.db, { action: 'register', installationId: OTHER_ID }, undefined, NOW + 21_000);
    expect(b.data).toMatchObject({ state: 'testing', phone: 'this' });
    expect(await task(s.db, { action: 'confirm', revision: a.data.revision, installationId: ID })).toEqual({ ok: false, code: 'STATE_CHANGED' });
    const seenByA = await task(s.db, { action: 'status', installationId: ID });
    expect(seenByA.data).toMatchObject({ state: 'testing', phone: 'other' });
    expect(await task(s.db, { action: 'confirm', revision: seenByA.data.revision, installationId: ID })).toEqual({ ok: false, code: 'STATE_CHANGED' });
    for (const action of ['off', 'resume']) {
      expect(await task(s.db, { action, revision: b.data.revision })).toEqual({ ok: false, code: 'STATE_CHANGED' });
    }
    expect(s.records.get(NATIVE)).toMatchObject({ installationId: OTHER_ID, status: 'testing' });
  });

  it('새 폰에서 열면 다른 폰이 받고 있다고 알리고, 앱 밖에서 열면 폰을 말하지 않는다', async () => {
    const s = store({ ...running(), [NATIVE]: record() });
    expect((await task(s.db, { action: 'status', installationId: OTHER_ID })).data).toMatchObject({ state: 'on', phone: 'other' });
    expect((await task(s.db, { action: 'status', installationId: ID })).data.phone).toBe('this');
    expect((await task(s.db, { action: 'status', installationId: '' })).data).not.toHaveProperty('phone');
  });

  it.each([
    ['크롬 기기 정보가 바뀜', running(NOW, { deviceHash: 'b'.repeat(64) })],
    ['설정이 바뀜', running(NOW, { scope: 'c'.repeat(64) })],
    ['보내는 작업이 20분 넘게 안 돎', running(NOW - 21 * 60_000)],
    ['보내는 작업이 돈 적 없음', { [`push_subscriptions/${SUB_ID}`]: sub }],
    ['읽기만 하고 보내는 데까지 못 감', running(NOW, { deliveryCheckedAtMs: undefined })],
    ['문의를 계속 못 읽음', running(NOW, { sourceHealth: { charter_inquiries: { code: 'SOURCE_QUERY_FAILED', checkedAtMs: NOW, consecutiveFailures: 3 } } })],
  ])('실제 알림이 나가지 않는 상태(%s)면 시험이 떠도 켜지 않는다', async (_name, rows) => {
    const s = store(rows);
    const send = vi.fn(async () => ({ outcome: 'accepted' }));
    expect((await task(s.db, { action: 'status', installationId: ID })).data.delivering).toBe(false);
    const r = await task(s.db, { action: 'register', installationId: ID }, send);
    expect(await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: ID }, send)).toEqual({ ok: false, code: 'DELIVERY_STOPPED' });
    expect(s.records.get(NATIVE).status).toBe('testing');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('크롬 등록이 없고 앱 연결도 끊겼으면 받는 곳이 없다고 알리고, 알림을 다시 켠 폰에서 바로 연결할 수 있다', async () => {
    const s = store({ [CONTROL]: running()[CONTROL], [NATIVE]: record({ status: 'gone', testedAtMs: NOW - 60_000 }) });
    expect((await task(s.db, { action: 'status', installationId: ID })).data).toMatchObject({ state: 'gone', delivering: true, receiver: 'none' });
    const r = await task(s.db, { action: 'register', installationId: ID });
    expect((await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: ID })).data.state).toBe('on');
    expect((await task(s.db, { action: 'status', installationId: ID })).data).toMatchObject({ state: 'on', receiver: 'app' });
  });

  it('새 폰의 앱이 "떴다"고 답할 때까지는 받던 곳이 그대로 받고, 늦게 답해도 그때 바뀐다', async () => {
    const silent = async () => ({ outcome: 'accepted' });
    for (const [name, send] of [['답이 없음', silent], ['구글이 못 보냄', async () => ({ outcome: 'rejected', code: 'PHONE_GONE' })], ['답을 못 받음', async () => ({ outcome: 'unknown', code: 'NO_ANSWER' })],
      ['알림이 꺼져 있음', 'held']] as const) {
      const s = store({ ...running(), [NATIVE]: record({ testedAtMs: NOW - 60_000 }) });
      const r = await task(s.db, { action: 'register', installationId: OTHER_ID });
      const used = send === 'held' ? async (id: string, payload: any) => { await phoneAnswers(s.db, id, payload, false, NOW); return { outcome: 'accepted' }; } : send;
      const pressed = await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: OTHER_ID }, used);
      expect([name, pressed.data.state, pressed.data.test]).toEqual([name, 'testing', send === 'held' || send === silent ? 'NO_ANSWER' : name === '구글이 못 보냄' ? 'PHONE_GONE' : 'NO_ANSWER']);
      expect(s.records.get(NATIVE)).toMatchObject({ installationId: ID, status: 'on' });
      // A real alert in the meantime still goes to the phone that works.
      const app = vi.fn(async () => ({ outcome: 'accepted' }));
      await ownerPushSender({ db: s.db } as any, { sendNative: app } as any)(null as any, alertOf(1), config);
      expect(app.mock.calls.map((call: any) => call[0])).toEqual([ID]);
      const { asking } = s.records.get(NATIVE);
      const late = (at: number, tag = asking?.tag) => answerFromOwnerApp({ db: s.db } as any, config as any, { installationId: OTHER_ID, tag: tag || 'owner-link-done-x', shown: true, able: true, send: '' }, at);
      expect(await late(NOW + 60_000, 'owner-link-done-other')).toEqual({ linked: false });
      expect(await late(NOW + 11 * 60_000)).toEqual({ linked: false });
      expect(await late(NOW + 60_000)).toEqual({ linked: send !== 'held' });
      expect(s.records.get(NATIVE)).toMatchObject({ installationId: send === 'held' ? ID : OTHER_ID, status: 'on' });
    }
  });

  it('답을 기다리는 사이 되돌리거나 새로 시험하면, 늦은 답은 아무것도 바꾸지 않는다', async () => {
    for (const change of ['off', 'register'] as const) {
      const s = store({ ...running(), [NATIVE]: record({ testedAtMs: NOW - 60_000 }) });
      const r = await task(s.db, { action: 'register', installationId: OTHER_ID });
      const pressed = await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: OTHER_ID }, async () => ({ outcome: 'accepted' }));
      const { asking } = s.records.get(NATIVE);
      await task(s.db, change === 'off' ? { action: 'off', revision: pressed.data.revision } : { action: 'register', installationId: ID }, undefined, NOW + 30_000);
      expect(await answerFromOwnerApp({ db: s.db } as any, config as any, { installationId: OTHER_ID, tag: asking.tag, shown: true, able: true, send: '' }, NOW + 31_000)).toEqual({ linked: false });
      expect(s.records.get(NATIVE)).toMatchObject({ installationId: ID, status: change === 'off' ? 'off' : 'on' });
    }
  });

  it('하루 사이 못 간 알림을 종류와 시각만 보여 준다', async () => {
    const row = (kind: string, status: string, ago: number) => ({ kind, status, queuedAtMs: NOW - ago, scope: config.scope, deviceHash: device.deviceHash });
    const s = store({ ...running(), 'owner_alert_events/a': row('refund', 'manual_required', 1000), 'owner_alert_events/b': row('cancellation', 'accepted', 1000),
      'owner_notification_events/c': row('booking', 'unknown', 5000), 'owner_alert_events/d': row('refund', 'manual_required', 90_000_000) });
    expect((await task(s.db, { action: 'status', installationId: ID })).data.missed).toEqual([{ kind: 'refund', atMs: NOW - 1000 }, { kind: 'booking', atMs: NOW - 5000 }]);
  });

  it('앱을 처음 연결하기 전에 크롬 등록이 만료돼도, 알림은 기다렸다가 연결한 앱으로 간다', async () => {
    const s = store(running());
    const services = { db: s.db, auth } as any;
    const event = { kind: 'refund', eventKey: ownerHash('alert', 'first'), occurredAtMs: NOW };
    const id = ownerEventId(event, config, device);
    s.records.set(`owner_alert_events/${id}`, newOwnerEvent(event, config, device, NOW));
    const sendNative = vi.fn(async () => ({ outcome: 'accepted' }));
    const run = (at: number) => deliverOwnerEvent(services, config as any, device, id, { now: () => at, collection: 'owner_alert_events',
      send: ownerPushSender(services, { sendWeb: async () => ({ outcome: 'rejected', ended: true }), sendNative } as any), readDevice: readOwnerDevice } as any);
    expect(await run(NOW)).toEqual({ code: 'RETRY_SCHEDULED' });
    expect(await readOwnerDevice(services, config)).toMatchObject({ nobody: true });
    const r = await task(s.db, { action: 'register', installationId: ID });
    expect((await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: ID })).data.state).toBe('on');
    expect(await run(NOW + 600_000)).toEqual({ code: 'PROVIDER_ACCEPTED' });
    expect(sendNative).toHaveBeenCalledTimes(1);
  });

  it('쓰던 폰은 다시 시험하거나 새 폰을 시험하는 동안에도 켜진 채로, 새 폰에서 확인하면 그때 바뀐다', async () => {
    const s = store({ ...running(), [NATIVE]: record({ testedAtMs: NOW - 60_000 }) });
    expect((await task(s.db, { action: 'register', installationId: ID })).data.state).toBe('on');
    // Also when Chrome holds no registration any more: the old phone is then the only way.
    s.records.delete(`push_subscriptions/${SUB_ID}`);
    const at = NOW + 60_000;
    const test = await task(s.db, { action: 'register', installationId: OTHER_ID }, undefined, at);
    expect(test.data).toMatchObject({ state: 'testing', phone: 'this', tested: true });
    expect(s.records.get(NATIVE)).toMatchObject({ installationId: ID, status: 'on' });
    expect((await task(s.db, { action: 'status', installationId: ID }, undefined, at)).data).toMatchObject({ state: 'on', phone: 'this', delivering: true });
    expect(await task(s.db, { action: 'off', revision: test.data.revision }, undefined, at)).toEqual({ ok: false, code: 'CHROME_NOT_REGISTERED' });
    expect((await task(s.db, { action: 'confirm', revision: test.data.revision, installationId: OTHER_ID }, undefined, at)).data).toMatchObject({ state: 'on', phone: 'this' });
    expect(s.records.get(NATIVE)).toMatchObject({ installationId: OTHER_ID, status: 'on', confirmed: true });
    expect(s.records.get(NATIVE)).not.toHaveProperty('next');
  });

  it('새 폰의 시험이 거절되면 쓰던 폰이 그대로 받고, 그 기록으로 새 폰을 켤 수 없다', async () => {
    const s = store({ ...running(), [NATIVE]: record({ testedAtMs: NOW - 60_000 }) });
    const r = await task(s.db, { action: 'register', installationId: OTHER_ID }, async () => ({ outcome: 'rejected', code: 'PHONE_GONE' }));
    expect(r.data).toMatchObject({ state: 'testing', tested: false, test: 'PHONE_GONE' });
    expect(await task(s.db, { action: 'confirm', revision: r.data.revision, installationId: OTHER_ID })).toEqual({ ok: false, code: 'STATE_CHANGED' });
    expect(s.records.get(NATIVE)).toMatchObject({ installationId: ID, status: 'on' });
  });

  it('연달아 누르거나 낡은 화면에서 누르면 아무것도 바꾸지 않는다', async () => {
    const s = store(running());
    const send = accepted(s.db);
    const first = await task(s.db, { action: 'register', installationId: ID }, send);
    const second = await task(s.db, { action: 'register', installationId: OTHER_ID }, send, NOW + 1000);
    expect(second.data.test).toBe('RATE_LIMITED');
    expect(send).toHaveBeenCalledTimes(1);
    expect(s.records.get(NATIVE).installationId).toBe(ID);
    expect(await task(s.db, { action: 'confirm', revision: first.data.revision - 1, installationId: ID }, send)).toEqual({ ok: false, code: 'STATE_CHANGED' });
    expect(await task(s.db, { action: 'off', revision: first.data.revision + 9 }, send)).toEqual({ ok: false, code: 'STATE_CHANGED' });
  });

  it('두 폰에서 5,000번 제멋대로 눌러도: 확인한 폰만 받고, 어떤 버튼도 받는 곳을 없애지 않는다', async () => {
    let seed = 11;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
    const s = store(running());
    const chrome = `push_subscriptions/${SUB_ID}`;
    let chromeWorks = true; // The registration can be there and long expired.
    const sendWeb = async () => ({ outcome: chromeWorks ? 'accepted' : 'rejected' });
    const phones = [ID, OTHER_ID];
    const alive = new Map(phones.map((id) => [id, true]));
    // What each phone's screen last showed, and on which phones the owner really saw a test since the last change there.
    const screens = new Map<string, any>();
    const seen = new Set<string>();
    const everConfirmed = new Set<string>();
    let at = NOW;
    const sendNative = async (id: string, payload: any) => {
      if (!alive.get(id)) return { outcome: 'rejected', code: 'PHONE_GONE' };
      if (random() < 0.1) return { outcome: 'retryable', code: 'PROVIDER_BUSY' };
      if (String(payload.tag).startsWith('owner-link-') && !payload.ack) seen.add(id);
      if (random() < 0.9) await phoneAnswers(s.db, id, payload, true, at); // Sometimes the answer never arrives.
      return { outcome: 'accepted' };
    };
    const target = () => { const row = s.records.get(NATIVE); return row?.status === 'on' ? row.installationId : s.records.has(chrome) ? 'chrome' : 'none'; };
    const changes = new Set<string>();
    for (let turn = 0; turn < 5000; turn++) {
      at += pick([1_000, 25_000, 120_000]);
      s.records.set(CONTROL, { ...s.records.get(CONTROL), deliveryCheckedAtMs: at });
      const roll = random();
      if (roll < 0.05) { if (s.records.has(chrome)) s.records.delete(chrome); else s.records.set(chrome, sub); continue; }
      if (roll < 0.07) { chromeWorks = !chromeWorks; continue; }
      if (roll < 0.1) { const id = pick(phones); alive.set(id, !alive.get(id)); continue; }
      if (roll < 0.3) {
        // A real alert goes to exactly one place, and it is the one the record names.
        const before = target();
        const web = vi.fn(async () => ({ outcome: 'accepted' }));
        const app = vi.fn(sendNative);
        const phone = await readOwnerDevice({ db: s.db, auth } as any, config);
        if (before === 'none') { expect(phone === null || phone.nobody).toBeTruthy(); continue; } // The sweep keeps it in the queue.
        expect(phone && !phone.nobody).toBe(true);
        if (!phone) continue;
        const sent = await ownerPushSender({ db: s.db } as any, { sendWeb: web, sendNative: app } as any)(phone.subscription as any, alertOf(turn), config);
        expect(app.mock.calls.map(([id]) => id)).toEqual(before === 'chrome' ? [] : [before]);
        if (before === 'chrome') expect(web).toHaveBeenCalledTimes(1);
        else if (!alive.get(before)) expect(web).toHaveBeenCalledTimes(s.records.has(chrome) ? 1 : 0);
        else expect(web).not.toHaveBeenCalled();
        if (web.mock.calls.length === 0 && !alive.get(before)) expect(sent?.outcome).toBe('retryable');
        if (sent?.outcome === 'accepted' && before !== 'chrome' && alive.get(before)) expect(everConfirmed.has(before)).toBe(true);
        continue;
      }
      const id = pick(phones);
      const screen = screens.get(id);
      const action = pick(['status', 'register', 'confirm', 'confirm', 'off', 'resume']);
      const before = target();
      const usable = before === 'chrome' || (before !== 'none' && alive.get(before));
      const input = action === 'status' || action === 'register' ? { action, installationId: id }
        : action === 'confirm' ? { action, revision: screen?.revision || 1, installationId: id } : { action, revision: screen?.revision || 1 };
      // The owner says yes only when the test showed on this very phone.
      if (action === 'confirm' && !seen.has(id)) continue;
      if (action === 'register') seen.delete(id);
      const r = await task(s.db, input, sendNative, at, sendWeb);
      if (r.ok) screens.set(id, r.data);
      const after = target();
      if (after !== before) changes.add(`${action}:${before.length > 6 ? 'app' : before}>${after.length > 6 ? 'app' : after}`);
      if (action === 'confirm' && r.ok) { expect(after).toBe(r.data.state === 'on' ? id : before); if (after === id) everConfirmed.add(id); }
      if (['status', 'register'].includes(action)) expect(after).toBe(before);
      if (usable) expect(after).not.toBe('none');
      if (action === 'off' && r.ok) expect(chromeWorks).toBe(true);
      if (after !== 'chrome' && after !== 'none') expect(everConfirmed.has(after)).toBe(true);
    }
    expect([...changes].sort()).toEqual(['confirm:app>app', 'confirm:chrome>app', 'confirm:none>app', 'off:app>chrome', 'resume:chrome>app', 'resume:none>app']);
  });

  it('크롬에서 세 번 못 간 기록이 새로 연결한 앱의 문제로 보이지 않는다', async () => {
    const s = store({ ...running(NOW, { deliveryFailures: 3 }), [NATIVE]: record({ status: 'testing', tested: true }) });
    const status = async () => (await task(s.db, { action: 'status', installationId: ID })).data.failing;
    expect(await status()).toBe(true);
    expect((await task(s.db, { action: 'confirm', revision: NOW - 900, installationId: ID })).data.state).toBe('on');
    expect(await status()).toBe(false);
  });

  it('크롬 등록이 만료됐으면 되돌리지 않고, 낡은 화면에서는 크롬으로 보내 보지도 않는다', async () => {
    const s = store({ ...running(), [NATIVE]: record() });
    const refused = vi.fn(async () => ({ outcome: 'rejected' }));
    expect(await task(s.db, { action: 'off', revision: 5 }, undefined, NOW, refused)).toEqual({ ok: false, code: 'STATE_CHANGED' });
    expect(refused).not.toHaveBeenCalled();
    expect(await task(s.db, { action: 'off', revision: NOW - 900 }, undefined, NOW, refused)).toEqual({ ok: false, code: 'CHROME_NOT_REGISTERED' });
    expect(s.records.get(NATIVE).status).toBe('on');
    const taken = vi.fn(async () => ({ outcome: 'accepted' }));
    expect((await task(s.db, { action: 'off', revision: NOW - 900 }, undefined, NOW, taken)).data.state).toBe('off');
    expect((taken.mock.calls[0] as any)[1]).toMatchObject({ url: '/admin/ai-center', body: '이제 급한 알림이 다시 크롬으로 옵니다.' });
  });

  it('요청 모양이 조금이라도 다르면 받지 않는다', () => {
    const parse = (body: unknown, type = 'application/json') => parseOwnerAppPushBody({ headers: { 'content-type': type }, body } as any);
    expect(parse({ action: 'status', installationId: '' })).toEqual({ action: 'status', installationId: '' });
    expect(parse({ action: 'resume', revision: 5 })).toEqual({ action: 'resume', revision: 5 });
    expect(parse(JSON.stringify({ action: 'register', installationId: ID }))).toEqual({ action: 'register', installationId: ID });
    for (const bad of [null, [], {}, { action: 'toString' }, { action: 'status' }, { action: 'status', installationId: 'x' }, { action: 'status', installationId: ID, extra: 1 }, { action: 'register' }, { action: 'register', installationId: '' },
      { action: 'confirm', revision: 5 }, { action: 'confirm', revision: 5, installationId: '' }, { action: 'register', installationId: '../x' },
      { action: 'confirm', revision: 0, installationId: ID }, { action: 'confirm', revision: '5', installationId: ID }, { action: 'off' }, '{', 'x'.repeat(2000)]) expect(parse(bad)).toBeNull();
    expect(parse({ action: 'status', installationId: ID }, 'text/plain')).toBeNull();
    expect(isOwnerInstallationId(`${ID}/`)).toBe(false);
  });

  it('지정된 운영자만, 우리 주소에서만 쓸 수 있다', async () => {
    const env = { OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_UID: UID, OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID,
      OWNER_NOTIFICATION_LANGUAGE: 'ko', OWNER_NOTIFICATION_RETENTION_DAYS: '7', ADMIN_EMAIL: 'fake-owner@example.invalid', CRON_SECRET: 'x'.repeat(32),
      VAPID_PUBLIC_KEY: bytes(65), VITE_VAPID_PUBLIC_KEY: bytes(65), VAPID_PRIVATE_KEY: bytes(32) };
    const call = async (options: any, request: any = {}) => {
      const res: any = { writeHead(status: number, headers: any) { res.status = status; res.headers = headers; }, end(body: string) { res.body = body && JSON.parse(body); } };
      const loadServices = vi.fn(async () => ({ db: store(running()).db, auth }));
      await createAdminOwnerAppPushHandler({ env, loadServices, authenticate: async () => ({ ok: true, uid: UID }), ...options } as any)(
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'status', installationId: ID }, ...request }, res);
      return { status: res.status, body: res.body, headers: res.headers, loadServices };
    };
    const ok = await call({});
    expect([ok.status, ok.body.data.state, ok.headers['Cache-Control']]).toEqual([200, 'none', 'no-store']);
    for (const [options, request, status, code] of [
      [{ authenticate: async () => ({ ok: false, status: 401 }) }, {}, 401, 'AUTH_REQUIRED'],
      [{ authenticate: async () => ({ ok: false, status: 403 }) }, {}, 403, 'ADMIN_REQUIRED'],
      [{ authenticate: async () => ({ ok: true, uid: 'other-admin' }) }, {}, 403, 'OWNER_MISMATCH'],
      [{}, { headers: { origin: 'https://example.com', 'content-type': 'application/json' } }, 403, 'ORIGIN_NOT_ALLOWED'],
      [{}, { method: 'GET' }, 405, 'METHOD_NOT_ALLOWED'],
      [{}, { body: { action: 'delete' } }, 400, 'INVALID_REQUEST'],
      [{ env: { ...env, OWNER_EVENT_PUSH_ENABLED: 'false' } }, {}, 503, 'DISABLED'],
      [{ env: { ...env, VERCEL_ENV: 'preview' } }, {}, 503, 'PRODUCTION_REQUIRED'],
    ] as any[]) {
      const r = await call(options, request);
      expect([r.status, r.body.code]).toEqual([status, code]);
      expect(r.loadServices).not.toHaveBeenCalled();
    }
    expect((await call({ loadServices: async () => { throw new Error('private'); } })).body).toEqual({ ok: false, code: 'OWNER_APP_PUSH_UNAVAILABLE' });
  });
});
