import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { HELD_DUE_MS, HELD_KEEP_MS, OWNER_HELD_COLLECTION, holdTelegram, settleHeldTelegrams } from '../../api/_shared/owner-app-first.js';
import { ownerNotificationSweepTask } from '../../api/_crons/owner-notification-sweep.js';
import { ownerTelegramFallbackTask } from '../../api/_crons/owner-telegram-fallback.js';
import { createOwnerAppAnswerHandler } from '../../api/owner-app-answer.js';
import { ownerPushSender } from '../../api/_shared/owner-native-push.js';
import { ownerAlertRetentionSweepTask } from '../../api/_crons/owner-alert-retention-sweep.js';
import { paymentAlertText } from '../../api/_shared/payment-alert-text.js';

/**
 * 운영자 2026-12-26 "겹치는 것만 끄기": 앱이 알리면 텔레그램은 안 가고, 앱이 못 알리면 텔레그램으로 간다.
 * 실제 앱 점검(owner-notification-sweep)과 맡아 둔 글 처리(owner-telegram-fallback)를 메모리 저장소 위에서 함께 돌린다.
 */
const any = (value: unknown) => value as any;
const START = Date.parse('2026-12-26T03:00:00Z');
const MIN = 60_000;
const UID = 'fake-owner';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-controller-endpoint';
const SUB_ID = `${UID}_${Buffer.from(ENDPOINT).toString('base64').slice(-32)}`;
const key = (size: number) => Buffer.alloc(size, 4).toString('base64url');
const ENV = {
  OWNER_EVENT_PUSH_ENABLED: 'true', VERCEL_ENV: 'production', OWNER_NOTIFICATION_UID: UID, OWNER_NOTIFICATION_SUBSCRIPTION_ID: SUB_ID,
  OWNER_NOTIFICATION_LANGUAGE: 'ko', OWNER_NOTIFICATION_RETENTION_DAYS: '30', ADMIN_EMAIL: 'fake-owner@example.invalid',
  CRON_SECRET: 'fake-only-cursor-secret-with-32-characters', VAPID_PUBLIC_KEY: key(65), VITE_VAPID_PUBLIC_KEY: key(65), VAPID_PRIVATE_KEY: key(32),
};
const GUEST = 'SYNTHETIC GUEST guest@example.invalid';

const world = vi.hoisted(() => ({ db: null as unknown, now: 0 }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => world.db }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: async () => ({ uid: 'fake-owner', email: 'fake-owner@example.invalid', emailVerified: true, disabled: false, customClaims: {} }) }) }));
vi.mock('../../api/_shared/after-response.js', () => ({ handToWaitUntil: () => true, keepAlive: (work: unknown) => work }));

type Row = Record<string, any>;
const num = (v: any) => (v && typeof v === 'object' && 'seconds' in v ? v.seconds * 1000 + v.nanoseconds / 1e6 : v);
function memory() {
  const rows = new Map<string, Row>();
  let failReads = '';
  const put = (path: string, patch: Row) => {
    const row = structuredClone(rows.get(path) || {});
    for (const [name, value] of Object.entries(patch)) {
      const [group, leaf] = name.split('.');
      if (leaf) row[group] = { ...row[group], [leaf]: value }; else row[name] = value;
    }
    rows.set(path, row);
  };
  const create = (path: string, row: Row) => { if (rows.has(path)) throw Object.assign(new Error('exists'), { code: 6 }); rows.set(path, structuredClone(row)); };
  const ref = (path: string): any => ({ path, id: path.split('/')[1],
    get: async () => { if (path.startsWith(failReads || '\0')) throw new Error('down'); return { id: path.split('/')[1], ref: ref(path), exists: rows.has(path), data: () => structuredClone(rows.get(path)) }; },
    create: async (row: Row) => create(path, row), update: async (patch: Row) => put(path, patch), delete: async () => { rows.delete(path); } });
  let added = 0;
  let chain: Promise<unknown> = Promise.resolve();
  const db = {
    collection: (name: string) => {
      const tests: ((path: string, row: Row) => boolean)[] = [];
      const order: string[] = [];
      let max = 1000;
      let after: any[] = [];
      const at = (path: string, row: Row, field: string) => (field === '__name__' ? path.split('/')[1] : num(row[field]));
      const q: any = {
        doc: (id: string) => ref(`${name}/${id}`),
        add: async (row: Row) => { const one = ref(`${name}/auto-${added++}`); await one.create(row); return one; },
        where: (field: string, op: string, value: any) => { tests.push((path, row) => { const v = at(path, row, field); return v !== undefined && (op === '==' ? v === num(value) : op === '>=' ? v >= num(value) : v <= num(value)); }); return q; },
        orderBy: (field: string) => { order.push(field); return q; }, select: () => q, limit: (n: number) => { max = n; return q; },
        startAfter: (...values: any[]) => { after = values.map(num); return q; },
        get: async () => {
          if (name === failReads) throw new Error('down');
          const found = [...rows].filter(([path, row]) => path.startsWith(`${name}/`) && tests.every((t) => t(path, row)) && order.every((f) => at(path, row, f) !== undefined))
            .sort(([a, x], [b, y]) => order.reduce((d, f) => d || (at(a, x, f) < at(b, y, f) ? -1 : at(a, x, f) > at(b, y, f) ? 1 : 0), 0))
            .filter(([path, row]) => !after.length || order.reduce((d, f, i) => d || (at(path, row, f) < after[i] ? -1 : at(path, row, f) > after[i] ? 1 : 0), 0) > 0);
          return { docs: found.slice(0, max).map(([path, row]) => ({ id: path.split('/')[1], ref: ref(path), data: () => structuredClone(row) })) };
        },
      };
      return q;
    },
    runTransaction: (run: any) => { const next = chain.then(() => commit(run)); chain = next.catch(() => {}); return next; },
  };
  const commit = async (run: any) => {
      const staged: (() => void)[] = [];
      const answer = await run({ get: (target: any) => target.get(), create: (t: any, row: Row) => staged.push(() => create(t.path, row)),
        update: (t: any, row: Row) => staged.push(() => put(t.path, row)), delete: (t: any) => staged.push(() => { rows.delete(t.path); }), set: (t: any, row: Row) => staged.push(() => { rows.set(t.path, row); }) });
      staged.forEach((write) => write());
      return answer;
  };
  return { db, rows, count: (name: string) => [...rows.keys()].filter((path) => path.startsWith(`${name}/`)).length, fail: (name: string) => { failReads = name; } };
}

let store: ReturnType<typeof memory>;
let push: ReturnType<typeof vi.fn>;
let chrome: ReturnType<typeof vi.fn>;
let telegram: { chat: string; room: string; text: string }[];
/** 폰: 켜져 있으면 알림을 띄우고, 앱 1.1.0 처럼 서버에 답한다. */
let phoneOn: boolean;
const PHONE = 'fake_installation_id_1234';
let telegramAnswer: () => any;
const now = () => world.now;
const seconds = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0 });
const services = () => ({ db: store.db, auth: { getUser: async () => ({ uid: UID, email: ENV.ADMIN_EMAIL, emailVerified: true, disabled: false, customClaims: {} }) }, documentId: '__name__', timestamp: (t: unknown) => t });
const sweep = () => ownerNotificationSweepTask(any({ env: ENV, now, loadServices: async () => services(),
  send: ownerPushSender(any(services()), any({ sendWeb: chrome, sendNative: push })) }));
const phoneAnswers = async (payload: any, installationId = PHONE) => {
  if (!phoneOn || payload.ack !== true) return;
  const res: any = { writeHead: () => res, end: () => res };
  await createOwnerAppAnswerHandler(any({ env: ENV, now, loadDb: async () => store.db }))(any({ method: 'POST', headers: { 'content-type': 'application/json' }, body: { installationId, tag: payload.tag, shown: true, able: true, send: '' } }), res);
};
const fallback = () => ownerTelegramFallbackTask(any({ env: ENV, now, loadDb: async () => store.db }));
const held = () => store.count(OWNER_HELD_COLLECTION);
/** 5분마다 앱 점검, 3분 뒤 맡아 둔 글 처리 — 운영과 같은 차례. */
async function pass(rounds: number, { sweeps = true } = {}) {
  for (let i = 0; i < rounds; i++) {
    world.now += 2 * MIN; vi.setSystemTime(world.now); if (sweeps) await sweep();
    world.now += 3 * MIN; vi.setSystemTime(world.now); await fallback();
  }
}
const REF = 'CT-20261230-AB12';
const booking = (over: Row = {}) => ({ status: 'CONFIRMED', bookingRef: REF, createdAt: seconds(world.now - 5000), productType: 'airport_transfer', tourDate: '2026-12-30', amountUSD: 89, customerName: GUEST, ...over });
const receipt = (over: Row = {}) => ({ bookingRef: REF, transactionId: 'ORDER1', customerName: GUEST, customerEmail: 'guest@example.invalid', productType: 'airport_transfer', tourDate: '2026-12-30', amountUSD: '89.00',
  appRow: { source: 'bookings', id: 'ORDER1', data: { status: 'CONFIRMED', bookingRef: REF } }, ...over });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  world.now = START; vi.setSystemTime(START);
  store = memory(); world.db = store.db;
  phoneOn = true;
  chrome = vi.fn(async () => ({ outcome: 'rejected' }));
  push = vi.fn(async (_id: string, payload: any) => { await phoneAnswers(payload); return { outcome: 'accepted' }; });
  telegram = [];
  telegramAnswer = () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    if (!String(url).includes('api.telegram.org')) throw new Error('unexpected');
    const answer = telegramAnswer();
    const body = JSON.parse(init.body);
    telegram.push({ chat: String(url).split('/bot')[1].split('/')[0], room: body.chat_id, text: body.text });
    return answer;
  }));
  for (const [name, value] of Object.entries({ ...ENV, TELEGRAM_BOT_TOKEN: 'main', TELEGRAM_CHAT_ID: 'c', TELEGRAM_BOOKING_BOT_TOKEN: 'booking-bot', TELEGRAM_DISPATCH_BOT_TOKEN: 'dispatch-bot',
    DISCORD_WEBHOOK_URL: '', OPERATOR_ALERT_PRIMARY: '' })) vi.stubEnv(name, value);
  store.rows.set(`push_subscriptions/${SUB_ID}`, { uid: UID, endpoint: ENDPOINT, keys: { p256dh: key(65), auth: key(16) } });
  store.rows.set('owner_notification_control/native-v1', { version: 1, uid: UID, installationId: PHONE, status: 'on', confirmed: true, updatedAtMs: START - MIN });
  await Promise.all([import('../../api/_shared/firebase-admin.js'), import('firebase-admin/auth')]);
  await sweep(); // 첫 실행은 자리만 잡는다
  world.now += 5 * MIN; vi.setSystemTime(world.now);
  await sweep();
  world.now += MIN; vi.setSystemTime(world.now);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const lib = async () => ({
  ...(await import('../../api/_shared/notify.js') as any), ...(await import('../../api/_shared/operator-alerts.js') as any),
  ...(await import('../../api/_shared/telegram-throttle.js') as any), ...(await import('../../api/_telegram.js') as any),
});

describe('앱이 알리면 텔레그램은 가지 않는다', () => {
  it('새 예약: 결제 영수증은 앱으로만, 부른 쪽에는 보낸 것과 같고, 맡아 둔 글은 곧 지워진다', async () => {
    store.rows.set('bookings/ORDER1', booking());
    const result = await (await lib()).sendBookingPaymentAlert(receipt());
    expect(result).toMatchObject({ ok: true, delivery: 'sent', held: true, channel: 'booking' });
    expect(telegram).toEqual([]);
    expect(held()).toBe(1);
    expect(JSON.stringify([...store.rows].filter(([path]) => path.startsWith(OWNER_HELD_COLLECTION)))).not.toMatch(/GUEST|guest@|AB12|결제/); // 잠근 글로만
    await pass(3);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][1].title).toContain('새 예약');
    expect(telegram).toEqual([]);
    expect(held()).toBe(0);
  });

  it('결제 문제와 환불: 앱으로만', async () => {
    const { throttledTelegramAlert, notifyOperator, notify } = await lib();
    const problem = await throttledTelegramAlert({ key: 'single-capture-unknown-A1', channel: 'admin', message: paymentAlertText('paymentUnknown', any({ ref: REF, trip: booking() })), context: { orderID: 'A1' } });
    expect(problem).toMatchObject({ ok: true, alerted: true });
    expect(await notify('admin', paymentAlertText('refundFailed', any({ ref: REF, trip: booking() })))).toMatchObject({ held: true });
    expect(await notifyOperator('refund', '💸 환불 처리\n예약번호: <code>CT-20261230-AB12</code>\n환불액: <b>$89.00 (100%)</b>')).toMatchObject({ held: true, category: 'refund' });
    expect(telegram).toEqual([]);
    await pass(3);
    expect(push).toHaveBeenCalledTimes(3);
    expect(telegram).toEqual([]);
    expect(held()).toBe(0);
  });

  it('손님 취소: 환불 글 두 통이 앱 알림 한 번으로, 배차 취소 글은 그대로 간다', async () => {
    const src = readFileSync(new URL('../../api/cancelBooking.js', import.meta.url), 'utf8');
    expect(src).toMatch(/notify\('booking', {2}refundMsg, \{ app \}\),\s*notify\('dispatch', dispatchMsg\),\s*notifyOperator\('refund', operatorMsg, \{ app \}\)/);
    const { startOwnerAlert } = await import('../../api/_shared/owner-alerts.js') as any;
    const { notify, notifyOperator } = await lib();
    const refundMsg = `🔴 <b>예약 취소·환불 처리</b>\n<code>${REF}</code>\n상품: airport_transfer · 2명 · 2026-12-30\n고객: guest@example.invalid\n환불액: <b>$89.00 (100%)</b>\n고객 사유: ${GUEST}`;
    const app = startOwnerAlert('refund', { once: ['text', refundMsg], text: refundMsg });
    // 운영에서는 나란히 보낸다. 여기서는 차례로(vitest 가 겹친 동적 import 에서 가짜를 놓친다).
    const [money, dispatch, operator] = [await notify('booking', refundMsg, { app }), await notify('dispatch', '❌ <b>배차 취소</b>'), await notifyOperator('refund', '💸 환불 처리', { app })];
    expect([money.held, dispatch.held, operator.held]).toEqual([true, undefined, true]);
    expect(telegram.map((one) => one.chat)).toEqual(['dispatch-bot']);
    expect(store.count('owner_alerts')).toBe(1);
    await pass(3);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][1].body).toContain('환불액 $89.00');
    expect(telegram).toHaveLength(1);
    expect(held()).toBe(0);
  });
});

describe('앱이 못 알리면 텔레그램으로 간다', () => {
  const start = async () => { store.rows.set('bookings/ORDER1', booking()); return (await lib()).sendBookingPaymentAlert(receipt()); };
  const cameOnce = () => {
    expect(telegram).toHaveLength(1);
    expect(telegram[0].chat).toBe('booking-bot');
    expect(telegram[0].text).toContain('폰에 앱 알림이 뜬 것을 확인하지 못해 텔레그램으로 보내요');
    expect(telegram[0].text).toContain('결제 완료');
    expect(held()).toBe(0);
  };
  it('폰으로 보내기가 실패하면 원래 글이 한 번 간다', async () => {
    expect(await start()).toMatchObject({ held: true });
    push.mockResolvedValue({ outcome: 'rejected' });
    await pass(3);
    cameOnce();
    await pass(4);
    expect(telegram).toHaveLength(1);
  });
  it('갔는지 모를 때도 간다', async () => {
    await start();
    push.mockResolvedValue({ outcome: 'unknown' });
    await pass(1);
    cameOnce();
  });
  it('폰이 꺼져 있으면: 구글이 받았다고 해도 정한 시간 뒤에 텔레그램으로 간다', async () => {
    phoneOn = false;
    await start();
    await pass(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect([...store.rows].find(([path]) => path.startsWith('owner_notification_events/'))?.[1].status).toBe('accepted');
    expect(telegram).toEqual([]);
    await pass(2);
    cameOnce();
  });
  it('앱이 못 받아 크롬 알림으로 대신 갔으면: 떴는지 알 수 없으니 텔레그램으로도 간다', async () => {
    await start();
    push.mockResolvedValue({ outcome: 'rejected' });
    chrome.mockResolvedValue({ outcome: 'accepted' });
    await pass(3);
    expect(chrome).toHaveBeenCalledTimes(1);
    cameOnce();
  });
  it('모르는 폰이 띄웠다고 답해도 지우지 않는다', async () => {
    phoneOn = false;
    await start();
    push.mockImplementation(async (_id: string, payload: any) => { await phoneAnswers(payload, 'some_other_installation_9'); return { outcome: 'accepted' }; });
    phoneOn = true;
    await pass(3);
    cameOnce();
  });
  it('앱 점검이 멈추면 정한 시간 뒤에 간다', async () => {
    await start();
    await pass(2, { sweeps: false });
    expect(telegram).toEqual([]);
    await pass(1, { sweeps: false });
    cameOnce();
  });
  it('앱이 무슨 일인지 못 싣고 고정 문구만 울렸으면 텔레그램 글도 간다', async () => {
    await start();
    store.rows.set('bookings/ORDER1', { ...booking(), productType: '', tourDate: '' });
    store.fail('bookings');
    await sweep(); store.fail('');
    world.now += 5 * MIN; vi.setSystemTime(world.now);
    await sweep();
    expect(push).toHaveBeenCalledTimes(1);
    for (const [path, row] of store.rows) if (path.startsWith('owner_notification_events/')) { expect(row.shownAtMs).toBeTypeOf('number'); delete row.view; }
    await fallback();
    cameOnce();
  });
  it('앱이 이 예약을 알리지 않으면(이미 알렸거나 원천에 없으면) 정한 시간 뒤에 간다', async () => {
    await (await lib()).sendBookingPaymentAlert(receipt());
    await pass(4);
    cameOnce();
  });
  it('텔레그램이 거절하면 다음 번에 다시 보낸다. 기한이 되면 지우고 서버 오류로 남긴다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start();
    push.mockResolvedValue({ outcome: 'rejected' });
    telegramAnswer = () => ({ ok: false, status: 400, json: async () => ({ ok: false, description: 'no' }) });
    await pass(2);
    expect(held()).toBe(1);
    telegramAnswer = () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) });
    await pass(1);
    expect(held()).toBe(0);
    const before = telegram.length;
    store.rows.set(`${OWNER_HELD_COLLECTION}/old`, { version: 1, eventKey: 'x', urgent: false, heldAtMs: world.now - HELD_KEEP_MS, leaseUntilMs: 0, sealed: 'broken' });
    expect(await fallback()).toMatchObject({ ok: false, code: 'ALERT_DROPPED' });
    expect(held()).toBe(0);
    expect(telegram).toHaveLength(before); // 기한이 된 글은 보내지도 않는다
    expect(error.mock.calls.some(([line]) => String(line).includes('neither the app nor Telegram'))).toBe(true);
  });
  it('거절 두 번 뒤 통신 오류가 나도 지우지 않고, 통신 오류가 이어지면 점점 띄엄띄엄 다시 보낸다', async () => {
    await start();
    push.mockResolvedValue({ outcome: 'rejected' });
    telegramAnswer = () => ({ ok: false, status: 400, json: async () => ({ ok: false, description: 'no' }) });
    await pass(4);
    expect(telegram.length).toBeGreaterThanOrEqual(2); // 정말 두 번 넘게 거절됐다
    expect(held()).toBe(1);
    telegramAnswer = () => { throw new Error('down'); };
    let tries = 0;
    const down = telegramAnswer; telegramAnswer = () => { tries++; return down(); };
    await pass(24); // 두 시간
    expect(held()).toBe(1);
    expect(tries).toBeGreaterThanOrEqual(4); expect(tries).toBeLessThanOrEqual(7);
    telegramAnswer = () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) });
    const refused = telegram.length;
    await pass(12); // 통신이 돌아오면 한 시간 안에 간다
    expect(telegram).toHaveLength(refused + 1);
    expect(held()).toBe(0);
  });
  it('열쇠가 잠깐 바뀌면 글을 지우지 않는다: 한 번 알리고, 열쇠가 돌아오면 원래 글이 간다', async () => {
    await start();
    push.mockResolvedValue({ outcome: 'rejected' });
    await sweep();
    const other = () => ownerTelegramFallbackTask(any({ env: { ...ENV, CRON_SECRET: 'another-fake-secret-with-32-characters!' }, now, loadDb: async () => store.db }));
    world.now += HELD_DUE_MS; await other(); world.now += 5 * MIN; await other();
    expect(telegram.map((one) => one.text)).toEqual([expect.stringContaining('알림 글을 읽지 못했어요')]);
    expect(held()).toBe(1);
    world.now += 5 * MIN; await fallback();
    expect(telegram).toHaveLength(2);
    expect(telegram[1].text).toContain('결제 완료');
    expect(held()).toBe(0);
  });
  it('긴 글은 끊긴 조각부터 이어 보내고, 다 간 뒤에만 지운다', async () => {
    const text = Array.from({ length: 300 }, (_, i) => `${i}번째 줄 ${'가'.repeat(30)}`).join('\n');
    expect(await holdTelegram(receipt().appRow, { via: 'booking', text }, any({ env: ENV, now, loadServices: async () => services() }))).toBe(true);
    let left = 2;
    telegramAnswer = () => (left-- > 0 ? { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) } : { ok: false, status: 429, json: async () => ({ ok: false, description: 'slow down' }) });
    world.now += HELD_DUE_MS; await fallback();
    expect(held()).toBe(1);
    expect(telegram).toHaveLength(3); // 셋째 조각이 거절됐다
    telegram.splice(2);
    left = 99;
    world.now += 5 * MIN; await fallback();
    expect(held()).toBe(0);
    expect(telegram.map((one) => one.text).join('').endsWith(text)).toBe(true);
    expect(telegram.every((one) => one.text.length <= 4096)).toBe(true);
  });
  it('견적 문의는 바로 보낼 때와 같은 봇과 방으로 간다', async () => {
    for (const [name, value] of Object.entries({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_INQUIRY_BOT_TOKEN: '', INQUIRY_BOT_TOKEN: 'old-inquiry-bot', TELEGRAM_INQUIRY_CHAT_ID: '', INQUIRY_CHAT_ID: 'inquiry-room' })) vi.stubEnv(name, value);
    expect(await holdTelegram({ source: 'bookings', id: 'ORDER1', data: receipt().appRow.data }, { via: 'charter', text: '문의' }, any({ env: ENV, now, loadServices: async () => services() }))).toBe(true);
    world.now += HELD_DUE_MS; await fallback();
    expect(telegram).toMatchObject([{ chat: 'old-inquiry-bot', room: 'inquiry-room' }]);
    expect(held()).toBe(0);
  });
  it('한 건이 고장 나도 다음 건은 간다', async () => {
    await start();
    store.rows.set(`${OWNER_HELD_COLLECTION}/first`, { version: 1, urgent: false, heldAtMs: world.now - MIN, sealed: 'x', leaseUntilMs: 0, eventKey: 'y' });
    const send = vi.fn(async () => ({ ok: true, delivery: 'sent' }));
    world.now += HELD_DUE_MS;
    const db = { ...store.db, runTransaction: vi.fn(store.db.runTransaction).mockRejectedValueOnce(new Error('down')) };
    expect(await settleHeldTelegrams(any({ db, send, secret: ENV.CRON_SECRET, now }))).toMatchObject({ ok: false, code: 'STORE_UNAVAILABLE', sent: 1 });
  });
  it('맡긴 시각과 정리하는 시각이 어긋나도 하루(24시간)를 넘기지 않는다: 이 일이 통째로 멈춰 한 시간마다 도는 정리만 남아도', async () => {
    const HOUR = 60 * MIN;
    const tidy = () => ownerAlertRetentionSweepTask(any({ env: ENV, now, loadDb: async () => store.db }));
    const begun = world.now;
    for (const offset of [0, 1, 11, 30, 59]) {
      world.now = begun; await start();
      let at = begun + offset * MIN;
      for (; held(); at += HOUR) { world.now = at; await tidy(); expect(at - begun).toBeLessThan(24 * HOUR); }
      expect(at - begun).toBeGreaterThan(HELD_KEEP_MS); // 너무 일찍 지우지도 않는다
      store.rows.delete('bookings/ORDER1');
    }
    const crons = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).crons;
    expect(crons).toContainEqual({ path: '/api/cron-runner?job=owner-alert-retention-sweep', schedule: '11 * * * *' });
  });
  it('여러 조각을 보내는 사이에 기한이 되면 나머지는 보내지 않고 지운다', async () => {
    const text = '가'.repeat(9000);
    await holdTelegram(receipt().appRow, { via: 'booking', text }, any({ env: ENV, now, loadServices: async () => services() }));
    world.now += HELD_KEEP_MS - 5000;
    const send = vi.fn(async () => { world.now += 6000; return { ok: true, delivery: 'sent' }; });
    expect(await settleHeldTelegrams(any({ db: store.db, send, secret: ENV.CRON_SECRET, now }))).toMatchObject({ code: 'ALERT_DROPPED', dropped: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(held()).toBe(0);
  });
  it('겹쳐 돌아도 다시 보낼 때까지 기다리는 시간을 건너뛰지 않는다', async () => {
    await start();
    world.now += HELD_DUE_MS;
    const send = vi.fn(async () => ({ ok: false, delivery: 'unknown' }));
    await Promise.all([1, 2].map(() => settleHeldTelegrams(any({ db: store.db, send, secret: ENV.CRON_SECRET, now }))));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('겹쳐 돌아도 한 통만 간다', async () => {
    await start();
    world.now += HELD_DUE_MS;
    const send = vi.fn(async () => ({ ok: true, delivery: 'sent' }));
    await Promise.all([1, 2].map(() => settleHeldTelegrams(any({ db: store.db, send, secret: ENV.CRON_SECRET, now }))));
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('앱에 맡기지 않고 바로 텔레그램으로 가는 때', () => {
  const now1 = async () => { store.rows.set('bookings/ORDER1', booking()); return (await lib()).sendBookingPaymentAlert(receipt()); };
  const direct = async (change: () => void) => {
    change();
    expect((await now1()).held).toBeUndefined();
    expect(telegram).toHaveLength(1);
    expect(telegram[0].text).not.toContain('폰에 앱 알림이 뜬 것을 확인하지 못해');
    expect(held()).toBe(0);
  };
  const control = () => store.rows.get('owner_notification_control/v1') as Row;
  it('앱 알림이 꺼져 있다', () => direct(() => vi.stubEnv('OWNER_EVENT_PUSH_ENABLED', 'false')));
  it('앱 점검이 12분 넘게 안 돌았다', () => direct(() => { control().deliveryCheckedAtMs = world.now - 13 * MIN; }));
  it('마지막 앱 알림이 실패했다', () => direct(() => { control().deliveryFailures = 1; }));
  it('예약을 읽는 데 실패하고 있다', () => direct(() => { control().sourceHealth = { bookings: { consecutiveFailures: 1 } }; }));
  it('Control 앱이 직접 받고 있지 않다(크롬 알림뿐이면 폰에 떴는지 알 수 없다)', () => direct(() => { any(store.rows.get('owner_notification_control/native-v1')).status = 'gone'; }));
  it('받을 폰이 없다', () => direct(() => { store.rows.delete(`push_subscriptions/${SUB_ID}`); store.rows.delete('owner_notification_control/native-v1'); }));
  it('저장소를 못 읽는다', () => direct(() => store.fail('owner_notification_control')));
  it('시험 예약이라 앱이 알리지 않는다', async () => {
    const { sendBookingPaymentAlert } = await lib();
    expect((await sendBookingPaymentAlert(receipt({ appRow: { source: 'bookings', id: 'ORDER1', data: { status: 'CONFIRMED', bookingRef: REF, isTest: true } } }))).held).toBeUndefined();
    expect((await sendBookingPaymentAlert(receipt({ appRow: null }))).held).toBeUndefined();
    expect(telegram).toHaveLength(2);
  });
  it('2초 안에 못 정한다', async () => {
    const never = any({ env: ENV, loadServices: () => new Promise(() => {}), timeoutMs: 20 });
    expect(await holdTelegram(receipt().appRow, { via: 'booking', text: 'x' }, never)).toBe(false);
  });
  it('디스코드가 주 길이면 상관하지 않는다', async () => {
    vi.stubEnv('OPERATOR_ALERT_PRIMARY', 'discord');
    expect((await now1()).held).toBeUndefined();
    expect(held()).toBe(0);
  });
});

describe('앱에 없는 알림은 텔레그램에 남는다', () => {
  it('서버 오류, 배차, 예약 변경, 하나뿐인 기록, 무슨 일인지 모르는 글, 오늘 이미 알린 일', async () => {
    const { notify, notifyOperator, throttledTelegramAlert, sendPlainOperatorAlert } = await lib();
    const once = () => notify('admin', paymentAlertText('refundFailed', any({ ref: REF })));
    expect((await once()).held).toBe(true);
    const results = [
      await notify('error', '⚠️ 오류'), await notify('dispatch', '⏰ 배차 만료', { ownerAlert: 'driver_unassigned' }), await notifyOperator('dispatch', `기사님 없는 예약\n- <code>${REF}</code>`),
      await throttledTelegramAlert({ key: 'gemini-quota', channel: 'error', message: 'AI' }),
      await notify('admin', paymentAlertText('paymentMismatchNoRecord', any({ ref: REF }))), await notify('admin', '확인해 주세요'), await once(),
      await notify('booking', '🌍 커뮤니티 글'), await notify('admin', paymentAlertText('refundFailed', any({ ref: REF, trip: booking() })), { chatId: 'test-room' }),
    ];
    expect(results.filter((one) => one.held)).toEqual([]);
    await sendPlainOperatorAlert(`🟡 [예약 날짜 변경]\n${REF}\n날짜: 2026-12-30 → 2026-12-31\n⚠️ 시트 수동 갱신 필요`, { ownerAlert: 'booking_change' });
    expect(telegram).toHaveLength(results.length + 1);
  });

  it('사이트 채팅과 왓츠앱은 그대로다: 한국어 번역과 답장 번역이 텔레그램에만 있다', () => {
    const read = (path: string) => readFileSync(new URL(`../../api/${path}`, import.meta.url), 'utf8');
    expect(read('chat.js')).toContain("await notify('inquiry', telegramMsg);");
    expect(read('whatsapp-inbox-webhook.js')).toContain("notifyOperator('whatsapp-inbox', text)");
  });

  it('앱에 안 나오는 말이 붙은 예약은 텔레그램도 간다', () => {
    const read = (path: string) => readFileSync(new URL(`../../api/${path}`, import.meta.url), 'utf8');
    expect(read('mood-book.js')).toContain('overdraftLine || noteLine || stopLines ? null');
    expect(read('manual-payment-request.js')).toContain("text.includes('⚠️') ? null");
  });

  it('맡아 둔 글을 보내는 일이 5분마다 따로 돈다', () => {
    const crons = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).crons;
    expect(crons).toContainEqual({ path: '/api/cron-runner?job=owner-telegram-fallback', schedule: '3-59/5 * * * *' });
    expect(readFileSync(new URL('../../api/cron-runner.js', import.meta.url), 'utf8')).toMatch(/'owner-telegram-fallback':\s+ownerTelegramFallback/);
  });
});
