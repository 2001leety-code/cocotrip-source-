/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 운행종료로 바꾼 뒤 환불한 예약이 매출로 남던 문제 (2026-12-25). 손님 값은 모두 지어낸 것이다.
 * 환불과 취소는 status 만 고치고 adminStatus('completed')는 그대로 둔다. 화면과 봇은 adminStatus 를 먼저 읽었다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noCompositeIndexDb } from './helpers/noCompositeIndexDb';

const h = vi.hoisted(() => ({ db: null as any, bot: [] as string[] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => h.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/dispatch-sweep.js', () => ({ sweepExpiredDispatches: vi.fn(async () => ({})) }));
vi.mock('../../api/_shared/telegram-bot.js', async (original) => ({
  ...(await original<object>()),
  callBot: vi.fn(async () => ({ result: { message_id: 1 } })),
  sendBotMessage: vi.fn(async (_token: string, _chat: number, text: string) => { h.bot.push(text); return { ok: true }; }),
}));

const { isClosedBooking, isClosedByStatus, shownStatus } = await import('../../api/_shared/admin-cancelled.js');
const { FULL_REFUND_RATIO } = await import('../../api/_shared/refund-ledger.js');
const { default: adminBot } = await import('../../api/telegram-webhook-admin.js');

const NOW = Date.parse('2026-12-26T00:00:00Z');
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const partByAdmin = (backKRW: number) => ({ status: 'REFUNDED', refundedByAdminUid: 'u', amountKRW: 100_000, refundedKRW: backKRW });

/** [이름, 예약 칸, 닫힌 예약인가, 보일 상태] */
const CASES: [string, Record<string, unknown>, boolean, string][] = [
  ['그냥 확정', { status: 'CONFIRMED' }, false, 'CONFIRMED'],
  ['손으로 넣은 확정', { status: 'confirmed', adminStatus: 'confirmed' }, false, 'confirmed'],
  ['운행종료', { status: 'CONFIRMED', adminStatus: 'completed' }, false, 'completed'],
  ['캘린더에서 대기로', { status: 'CONFIRMED', adminStatus: 'pending' }, false, 'pending'],
  ['운행종료 뒤 환불', { status: 'REFUNDED', adminStatus: 'completed' }, true, 'REFUNDED'],
  ['운행종료 뒤 취소', { status: 'CANCELED', adminStatus: 'completed' }, true, 'CANCELED'],
  ['운행종료 뒤 취소, 다른 철자와 소문자', { status: 'cancelled', adminStatus: 'completed' }, true, 'cancelled'],
  ['손으로 확정한 뒤 환불', { status: 'REFUNDED', adminStatus: 'confirmed' }, true, 'REFUNDED'],
  ['캘린더에서만 취소', { status: 'CONFIRMED', adminStatus: 'cancelled' }, true, 'cancelled'],
  ['그냥 취소', { status: 'CANCELED' }, true, 'CANCELED'],
  ['일부 환불', { status: 'PARTIALLY_REFUNDED' }, false, 'PARTIALLY_REFUNDED'],
  ['운행종료 뒤 일부 환불', { status: 'PARTIALLY_REFUNDED', adminStatus: 'completed' }, false, 'PARTIALLY_REFUNDED'],
  ['캘린더에서 취소하고 일부 환불', { status: 'PARTIALLY_REFUNDED', adminStatus: 'cancelled' }, true, 'cancelled'],
  ['관리자가 30%만 환불', { ...partByAdmin(30_000), adminStatus: 'completed' }, false, 'REFUNDED'],
  ['관리자가 전액 환불', { ...partByAdmin(100_000), adminStatus: 'completed' }, true, 'REFUNDED'],
  ['얼마를 돌려줬는지 모르는 관리자 환불', { status: 'REFUNDED', refundedByAdminUid: 'u' }, true, 'REFUNDED'],
  ['빈 예약', {}, false, ''],
];

describe('닫힌 예약 규칙', () => {
  it.each(CASES)('%s', (_name, booking, closed, shown) => {
    expect(isClosedBooking(booking)).toBe(closed);
    expect(shownStatus(booking)).toBe(shown);
  });
  it('예약이 없어도 던지지 않는다', () => {
    expect([isClosedBooking(null), isClosedByStatus(undefined), shownStatus(null)]).toEqual([false, false, '']);
  });
  it('전액 환불로 보는 하한은 환불 원장과 같다', () => {
    const back = (krw: number) => isClosedByStatus(partByAdmin(krw));
    expect(back(Math.ceil(100_000 * FULL_REFUND_RATIO))).toBe(true);
    expect(back(Math.ceil(100_000 * FULL_REFUND_RATIO) - 1)).toBe(false);
  });
});

describe('텔레그램 관리 봇', () => {
  const say = async (text: string) => {
    const res: any = { status: () => res, json: () => res, setHeader() {}, writeHead: () => res, end: () => res };
    await adminBot({ method: 'POST', query: {}, headers: { 'x-telegram-bot-api-secret-token': 's' }, body: { update_id: 1, message: { message_id: 1, from: { id: 1 }, chat: { id: 1 }, text } } } as any, res);
    return h.bot.at(-1)!;
  };
  const row = (amountUSD: number, more: Record<string, unknown>) => ({ tourDate: '2026-12-27', createdAt: ts(NOW - 86_400_000), productType: 'charter_dmz', paxCount: 2, payerName: 'MADE UP', amountUSD, ...more });
  const bookings = {
    PLAIN: row(100, { status: 'CONFIRMED' }),
    DONE: row(20, { status: 'CONFIRMED', adminStatus: 'completed' }),
    PART: row(3, { status: 'PARTIALLY_REFUNDED', adminStatus: 'completed', refundedKRW: 1_000 }),
    'DONE-THEN-REFUNDED': row(5000, { status: 'REFUNDED', adminStatus: 'completed', refundedKRW: 7_000_000 }),
    'DONE-THEN-CANCELED': row(6000, { status: 'CANCELED', adminStatus: 'completed' }),
    'CALENDAR-CANCELLED': row(7000, { status: 'CONFIRMED', adminStatus: 'cancelled' }),
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    h.bot.length = 0; h.db = noCompositeIndexDb({ bookings });
    for (const [k, v] of Object.entries({ TELEGRAM_CHAT_ID: '1', TELEGRAM_ADMIN_BOT_TOKEN: 't', TELEGRAM_WEBHOOK_SECRET: 's' })) vi.stubEnv(k, v);
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('예약 [날짜]: 매출에서 환불과 취소를 뺀다', async () => {
    const text = await say('예약 2026-12-27');
    expect(text).toContain('매출: <b>$123.00</b> (취소·환불 3건 제외)');
    expect(text).toContain('✓ <code>DONE</code>');
    expect(text).toContain('✗ <code>DONE-THEN-REFUNDED</code>');
  });
  it('매출 [월]', async () => {
    const text = await say('매출 2026-12');
    expect(text).toContain('유효 예약: <b>3건</b> (취소·환불 3건 별도)');
    expect(text).toContain('<b>$123.00</b>');
  });
  it('환불: 운행종료로 바꾼 뒤의 환불도 나온다', async () => {
    const text = await say('환불');
    expect(text).toContain('취소: <b>2건</b>');
    expect(text).toContain('환불: <b>2건</b> · 환불액 <b>₩7,001,000</b>');
  });
  it('운행: 환불된 예약은 다가오는 운행이 아니다', async () => {
    const text = await say('운행');
    expect(text).toContain('3건');
    expect(text).not.toMatch(/REFUNDED|CANCEL/);
  });
  it('예약상세: 실제 상태를 말한다', async () => {
    h.db = { collection: (name: string) => ({
      doc: (id: string) => ({ get: async () => ({ exists: true, id, data: () => (bookings as any)[id] }) }),
      where: () => ({ get: async () => ({ empty: true, name, forEach() {} }) }),
    }) };
    expect(await say('예약상세 DONE-THEN-REFUNDED')).toContain('상태: <b>REFUNDED</b>');
    expect(await say('예약상세 DONE')).toContain('상태: <b>completed</b>');
  });
});
