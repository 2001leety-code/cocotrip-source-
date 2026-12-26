/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 조용히 실패하던 알림 되살리기 (2026-12-25). 손님 값은 모두 지어낸 것이다.
 *
 * 하루 두 번 도는 "기사 안 정해진 예약" 알림은 없는 색인을 써서 매번 실패하고도 ok:true 로 답했다.
 * 여기 db 는 복합 색인이 하나도 없는 Firestore 를 흉내 낸다 — 조회가 다시 색인을 요구하게 바뀌면 이 시험들이 실패한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noCompositeIndexDb } from './helpers/noCompositeIndexDb';

const h = vi.hoisted(() => ({
  db: null as any,
  operator: [] as { category: string; text: string; options: any }[],
  bot: [] as string[],
  mails: [] as string[],
  onMail: (() => {}) as () => void,
  notify: (async () => ({ ok: true })) as (channel: string, text: string) => Promise<any>,
}));

vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn(), cert: vi.fn(), getApps: () => [{}] }));
vi.mock('firebase-admin/firestore', async (original) => ({ ...(await original<object>()), getFirestore: () => h.db }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/dispatch-sweep.js', () => ({ sweepExpiredDispatches: vi.fn(async () => ({})) }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true }), getClientIp: () => '127.0.0.1' }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async ({ to }: any) => { h.mails.push(to); h.onMail(); return { ok: true }; }) }));
vi.mock('../../api/_shared/operator-alerts.js', () => {
  const send = vi.fn(async (category: string, text: string, options: any = {}) => { h.operator.push({ category, text, options }); return { ok: true }; });
  return { notifyOperator: send, notifyOperatorLong: send };
});
vi.mock('../../api/_shared/notify.js', async (original) => ({
  ...(await original<object>()),
  notify: (channel: string, text: string) => h.notify(channel, text),
  sendPlainOperatorAlert: vi.fn(async () => {}),
}));
vi.mock('../../api/_shared/telegram-bot.js', async (original) => ({
  ...(await original<object>()),
  callBot: vi.fn(async () => ({ result: { message_id: 1 } })),
  sendBotMessage: vi.fn(async (_token: string, _chat: number, text: string) => { h.bot.push(text); return { ok: true }; }),
}));

const { default: reminder, isUnassigned } = await import('../../api/_crons/dispatch-reminder.js');
const { default: refundReminder } = await import('../../api/_crons/refund-reminder.js');
const { default: reviewRequest } = await import('../../api/_crons/review-request.js');
const { default: complaint } = await import('../../api/submit-plan-complaint.js');
const { default: adminBot, handleUnassignedCommand } = await import('../../api/telegram-webhook-admin.js');
const { buildTodayTrips } = await import('../../api/_crons/morning-briefing.js');
const { discordSafeText } = await import('../../api/_shared/discord-safe-text.js');

const NOW = Date.parse('2026-12-26T00:00:00Z'); // 한국 12월 26일 09:00
const MIN = 60_000;
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const booking = (more: Record<string, unknown> = {}) => ({
  status: 'CONFIRMED', tourDate: '2026-12-27', bookingRef: 'CT-20261220-AB12', productType: 'charter_dmz', paxCount: 2,
  payerName: 'MADE UP', payerEmail: 'guest@example.invalid', createdAt: ts(NOW - 5 * 86_400_000), ...more,
});
/** 관리 화면에서 배차를 보낸 칸들. 이름은 보내는 순간 적힌다. */
const sent = (agoMin: number, more: Record<string, unknown> = {}) => ({
  driver: '가기사', driverName: '가기사', driverChatId: 7, dispatchedAt: ts(NOW - agoMin * MIN),
  dispatchedTo: { chatId: 7, name: '가기사' }, updatedAt: ts(NOW - agoMin * MIN), ...more,
});

async function call(handler: any, req: Record<string, unknown> = {}) {
  const out = { status: 0, body: null as any };
  const res: any = {
    status(c: number) { out.status = c; return res; }, json(b: any) { out.body = b; return res; }, setHeader() {},
    writeHead(c: number) { out.status = c; return res; }, end(b?: string) { if (b) out.body = JSON.parse(b); return res; },
  };
  await handler({ method: 'GET', query: {}, headers: {}, ...req }, res);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  h.operator.length = 0; h.bot.length = 0; h.mails.length = 0;
  h.notify = async () => ({ ok: true });
  for (const [k, v] of Object.entries({
    TELEGRAM_CHAT_ID: '1', TELEGRAM_ADMIN_BOT_TOKEN: 't', TELEGRAM_WEBHOOK_SECRET: 's', REVIEW_REQUEST_ENABLED: 'true', VERCEL_ENV: '',
    FIREBASE_PROJECT_ID: 'p', FIREBASE_CLIENT_EMAIL: 'c', FIREBASE_PRIVATE_KEY: 'k',
  })) vi.stubEnv(k, v);
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const CASES: [string, string, Record<string, unknown>, boolean][] = [
  ['기사가 없다', 'B', booking(), true],
  ['손으로 넣어 소문자로 저장됐다', 'MANUAL-1', booking({ status: 'confirmed', adminStatus: 'confirmed', createdBy: 'admin', payerEmail: undefined, userEmail: '' }), true],
  ['기사가 거절했다', 'B', booking(sent(30, { dispatchStatus: 'rejected', updatedAt: ts(NOW - 28 * MIN) })), true],
  ['10분 넘게 답이 없다', 'B', booking(sent(11)), true],
  ['오늘 떠난다', 'B', booking({ tourDate: '2026-12-26' }), true],
  ['수락했다', 'B', booking(sent(30, { dispatchStatus: 'accepted', dispatchedDriverId: 7, acceptedAt: ts(NOW - 25 * MIN) })), false],
  ['운영자가 기사 이름을 직접 적었다', 'B', booking({ status: 'confirmed', driver: '라기사' }), false],
  ['캘린더에서 취소했다', 'B', booking({ adminStatus: 'cancelled' }), false],
  ['취소 — 다른 철자와 대문자', 'B', booking({ adminStatus: 'CANCELED' }), false],
  ['캘린더에서 운행종료로 바꿨다', 'B', booking({ adminStatus: 'completed' }), false],
  ['취소된 예약', 'B', booking({ status: 'CANCELED' }), false],
  ['확정 전 예약', 'B', booking({ status: 'PENDING' }), false],
  ['시험 결제(샌드박스)', 'B', booking({ paypalEnvironment: 'sandbox' }), false],
  ['시험 결제(5~6월에 만든 예약)', 'B', booking({ createdAt: ts(Date.parse('2026-06-10T00:00:00Z')) }), false],
  ['관리자 우회 결제(주문번호)', 'B', booking({ orderID: 'ADMIN-BYPASS-123' }), false],
  ['차가 없는 상품', 'B', booking({ productType: 'ai_planner_full' }), false],
  ['어제 투어', 'B', booking({ tourDate: '2026-12-25' }), false],
  ['4일 뒤 투어', 'B', booking({ tourDate: '2026-12-30' }), false],
];

describe('기사 안 정해진 예약 알림', () => {
  it.each(CASES)('%s', async (_name, id, data, listed) => {
    h.db = noCompositeIndexDb({ bookings: { [id]: data } });
    const out = await call(reminder);
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, count: listed ? 1 : 0 });
    expect(h.operator).toHaveLength(listed ? 1 : 0);
  });

  it('방금 보내 답을 기다리는 10분은 재촉하지 않지만, 물어보면(미배차) 기다리는 중이라고 말한다', async () => {
    h.db = noCompositeIndexDb({ bookings: { B: booking(sent(3)) } });
    expect((await call(reminder)).body.count).toBe(0);
    await handleUnassignedCommand('t', { chatId: 1, args: [] });
    expect(h.bot[0]).toContain('가기사 답 기다리는 중');
  });

  it('왜 안 정해졌는지 적고, 손으로 쓴 상품 이름의 < 때문에 글이 거절되지 않게 한다', async () => {
    h.db = noCompositeIndexDb({ bookings: { A: booking(sent(20)), B: booking({ status: 'confirmed', bookingRef: 'MANUAL-9', productType: '부산 <1박> & 경주', tourDate: '2026-12-26' }) } });
    await call(reminder);
    const { category, text } = h.operator[0];
    expect(category).toBe('dispatch');
    expect(text).toContain('배차 미입력 2건');
    expect(text).toContain('가기사 답 없음');
    expect(text).toContain('부산 &lt;1박&gt; &amp; 경주');
    expect(text.indexOf('MANUAL-9')).toBeLessThan(text.indexOf('CT-20261220-AB12')); // 급한 날짜 먼저
  });

  it.each([
    ['조회 실패', () => ({ collection: () => { const q: any = { where: () => q, get: async () => { throw new Error('9 FAILED_PRECONDITION: index'); } }; return q; } }), 500, 'QUERY_FAILED'],
    ['DB 연결 실패', () => null, 503, 'DB_UNAVAILABLE'],
  ] as const)('%s = 실패로 답하고 운영자에게 한 번만 쉬운 말로 알린다', async (_name, db, status, code) => {
    h.db = db();
    const out = await call(reminder);
    expect(out.status).toBe(status);
    expect(out.body).toMatchObject({ ok: false, code, notified: true });
    expect(h.operator).toHaveLength(1);
    const [{ category, text, options }] = h.operator;
    expect(text.split('\n')).toHaveLength(1);
    expect(text).toContain('12월 26일부터 12월 29일까지');
    expect(text).toContain('확인하지 못했어요');
    expect(text).toContain('예약 캘린더');
    expect(text).not.toMatch(/FAILED_PRECONDITION|index|env|Firestore/);
    expect(category).toBe('todo'); // 'dispatch' 는 운영 앱에 "기사 미배정" 푸시를 띄운다
    expect(options).toMatchObject({ skipPrefix: true });
    expect(discordSafeText(text)).toContain('확인하지 못했어요'); // 디스코드로 가도 무슨 일인지 남는다
  });

  it('dryRun 은 실패해도 아무것도 보내지 않는다', async () => {
    h.db = null;
    expect((await call(reminder, { query: { dryRun: '1' } })).body).toMatchObject({ ok: false, notified: false });
    expect(h.operator).toHaveLength(0);
  });
});

describe('미배차 명령', () => {
  it.each(CASES.filter(([name]) => !name.startsWith('4일 뒤')))('알림과 같은 답: %s', async (_name, id, data, listed) => {
    h.db = noCompositeIndexDb({ bookings: { [id]: data } });
    await handleUnassignedCommand('t', { chatId: 1, args: [] });
    expect(h.bot).toHaveLength(1);
    expect(h.bot[0]).toContain(listed ? '1건' : '미배정 운행 없음');
  });

  it('조회가 실패하면 없다고 하지 않고 실패했다고 말한다', async () => {
    h.db = { collection: () => { const q: any = { where: () => q, get: async () => { throw new Error('boom'); } }; return q; } };
    await handleUnassignedCommand('t', { chatId: 1, args: [] });
    expect(h.bot).toEqual([expect.stringContaining('미배차 조회 실패')]);
  });
});

describe('아침 요약의 기사 미배정도 같은 판정', () => {
  it('거절·무응답은 미배정, 수락·직접 적은 이름은 배정, 캘린더에서 취소한 것은 빠진다', () => {
    const trips = buildTodayTrips([
      { id: 'A', ...booking(sent(30, { dispatchStatus: 'rejected', updatedAt: ts(NOW - 28 * MIN) })), pickupTime: '08:00' },
      { id: 'B', ...booking(sent(11)), pickupTime: '09:00' },
      { id: 'C', ...booking(sent(30, { dispatchStatus: 'accepted', dispatchedDriverId: 7 })), pickupTime: '10:00' },
      { id: 'D', ...booking({ driver: '라기사' }), pickupTime: '11:00' },
      { id: 'E', ...booking({ adminStatus: 'cancelled' }), pickupTime: '12:00' },
    ] as any);
    expect(trips.map((t: any) => [t.time, t.unassigned])).toEqual([['08:00', true], ['09:00', true], ['10:00', false], ['11:00', false]]);
    expect(isUnassigned(booking(sent(9)))).toBe(true); // 아직 답이 없다 = 정해지지 않았다
  });
});

describe('캘린더에서 취소한 예약의 손님에게는 메일이 가지 않는다', () => {
  it.each([
    ['투어 4일 전 안내', refundReminder, '2026-12-30'],
    ['후기 부탁', reviewRequest, '2026-12-25'],
  ] as const)('%s', async (_name, handler, tourDate) => {
    const db = noCompositeIndexDb({ bookings: {
      LIVE: booking({ tourDate, payerEmail: 'live@example.invalid' }),
      SHOWN: booking({ tourDate, payerEmail: 'shown@example.invalid', adminStatus: 'confirmed' }),
      GONE: booking({ tourDate, payerEmail: 'gone@example.invalid', adminStatus: 'cancelled' }),
      GONE2: booking({ tourDate, payerEmail: 'gone2@example.invalid', adminStatus: 'Canceled' }),
      // 손으로 넣은 예약에는 지금처럼 보내지 않는다(운영자 허락 전)
      'MANUAL-1': booking({ tourDate, payerEmail: 'manual@example.invalid', status: 'confirmed', adminStatus: 'confirmed' }),
    } });
    h.db = db;
    const out = await call(handler);
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ sentCount: 2, errorCount: 0 });
    expect(h.mails).toEqual(['live@example.invalid', 'shown@example.invalid']);
    expect(db.updated.map((u) => u.id)).toEqual(['LIVE', 'SHOWN']);
    expect(JSON.stringify(out.body.matched)).not.toContain('gone');
  });

  it.each([
    ['투어 4일 전 안내', refundReminder, '2026-12-30'],
    ['후기 부탁', reviewRequest, '2026-12-25'],
  ] as const)('%s: 앞 손님께 보내는 사이 취소한 예약에도 가지 않는다', async (_name, handler, tourDate) => {
    const rows = { A: booking({ tourDate, payerEmail: 'a@example.invalid' }), B: booking({ tourDate, payerEmail: 'b@example.invalid' }), C: booking({ tourDate, payerEmail: 'c@example.invalid' }) };
    h.db = noCompositeIndexDb({ bookings: rows });
    h.onMail = () => { rows.B = { ...rows.B, adminStatus: 'cancelled' }; rows.C = { ...rows.C, status: 'REFUNDED' }; };
    const out = await call(handler).finally(() => { h.onMail = () => {}; });
    expect(out.body).toMatchObject({ sentCount: 1, errorCount: 0 });
    expect(h.mails).toEqual(['a@example.invalid']);
  });
});

describe('플랜 신고', () => {
  const post = (body: Record<string, unknown>) => call(complaint, { method: 'POST', body: { planId: 'plan-1', reason: 'other', detail: '지어낸 글', ...body } });
  const before = (createdAt: unknown) => ({ plan_complaints: { X: { planId: 'plan-1', userEmail: 'a@example.invalid', createdAt } } });

  it('이메일이 있어도 색인 없이 저장된다(이메일은 소문자로)', async () => {
    h.db = noCompositeIndexDb({});
    expect((await post({ userEmail: ' A@Example.invalid ' })).status).toBe(200);
    expect(h.db.added).toHaveLength(1);
    expect(h.db.added[0].data).toMatchObject({ planId: 'plan-1', userEmail: 'a@example.invalid', status: 'open' });
  });

  it('같은 플랜·메일로 이미 신고가 있어도 없을 때와 똑같이 답하고 저장한다(누가 신고했는지 드러내지 않는다)', async () => {
    h.db = noCompositeIndexDb({});
    const fresh = await post({ userEmail: 'a@example.invalid' });
    h.db = noCompositeIndexDb(before(ts(NOW - 3_600_000)));
    expect(await post({ userEmail: 'a@example.invalid' })).toEqual(fresh);
    expect(h.db.added).toHaveLength(1);
  });

  it('답하기 전에 알림을 기다리고, 알림이 실패해도 접수로 답한다', async () => {
    h.db = noCompositeIndexDb({});
    let finished = false;
    h.notify = async () => { await new Promise((r) => setTimeout(r, 20)); finished = true; return { ok: true }; };
    expect((await post({})).status).toBe(200);
    expect(finished).toBe(true);
    h.notify = async () => { throw new Error('telegram down'); };
    expect((await post({})).status).toBe(200);
    expect(h.db.added).toHaveLength(2);
  });
});

describe('텔레그램 조회 명령 — 진짜 웹훅으로', () => {
  const say = (text: string) => call(adminBot, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 's' },
    body: { update_id: 1, message: { message_id: 1, from: { id: 1 }, chat: { id: 1 }, text } },
  });
  const many = (n: number, make: (i: number) => Record<string, unknown>) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`ID-${i}`, make(i)]));

  it('예약 [날짜]: 최신순으로, 손으로 쓴 글은 escape', async () => {
    h.db = noCompositeIndexDb({ bookings: {
      OLD: booking({ createdAt: ts(NOW - 9 * MIN), productType: '경주 <1박>' }), NEW: booking({ createdAt: ts(NOW) }),
      MID: booking({ createdAt: ts(NOW - 5 * MIN) }), OTHER: booking({ tourDate: '2026-12-28' }),
    } });
    await say('예약 2026-12-27');
    const text = h.bot.at(-1)!;
    expect(text).toContain('2026-12-27 예약 (3건)');
    expect(['NEW', 'MID', 'OLD'].map((id) => text.indexOf(id))).toEqual([...['NEW', 'MID', 'OLD'].map((id) => text.indexOf(id))].sort((a, b) => a - b));
    expect(text).toContain('경주 &lt;1박&gt;');
    expect(text).not.toMatch(/OTHER|일부만/);
  });

  it('예약 [날짜]: 200건을 넘으면 일부라고 말한다', async () => {
    h.db = noCompositeIndexDb({ bookings: many(201, () => booking()) });
    await say('예약 2026-12-27');
    expect(h.bot.at(-1)).toContain('200건을 넘어 일부만');
  });

  it('누구 [번호]: 7일 안에 그 기사에게 보낸 것만 센다', async () => {
    const drivers = { 7: { name: '가기사', active: true } };
    h.db = noCompositeIndexDb({ drivers, dispatch_messages: {
      a: { driverChatId: 7, status: 'accepted', sentAt: ts(NOW - 60 * MIN) }, b: { driverChatId: 7, status: 'expired', sentAt: ts(NOW - 90 * MIN) },
      c: { driverChatId: 8, status: 'accepted', sentAt: ts(NOW - 60 * MIN) }, d: { driverChatId: 7, status: 'accepted', sentAt: ts(NOW - 8 * 86_400_000) },
    } });
    await say('누구 7');
    expect(h.bot.at(-1)).toMatch(/가기사[\s\S]*수락: 1건\n거절: 0건\n만료: 1건$/);

    h.db = noCompositeIndexDb({ drivers, dispatch_messages: many(501, () => ({ driverChatId: 7, status: 'accepted', sentAt: ts(NOW - MIN) })) });
    await say('누구 7');
    expect(h.bot.at(-1)).toMatch(/수락: 500건[\s\S]*최근 500건까지만/);
  });
});

describe('색인 없는 db 흉내가 헛돌지 않는다', () => {
  it('옛 조회 네 가지는 모두 FAILED_PRECONDITION 으로 실패한다', async () => {
    const c = (name: string) => noCompositeIndexDb({}).collection(name);
    for (const q of [
      c('bookings').where('status', '==', 'CONFIRMED').where('tourDate', '>=', 'a').where('tourDate', '<=', 'b'),
      c('bookings').where('tourDate', '==', 'a').orderBy('createdAt', 'desc'),
      c('dispatch_messages').where('driverChatId', '==', 7).where('sentAt', '>=', 1),
      c('plan_complaints').where('planId', '==', 'a').where('userEmail', '==', 'b').where('createdAt', '>=', 1).limit(1),
    ]) await expect(q.get()).rejects.toThrow('FAILED_PRECONDITION');
  });
});
