/* eslint-disable @typescript-eslint/no-explicit-any -- Firestore/fetch stand-ins. */
/**
 * The admin screens show won at the real rate (operator, 2026-12-26 "실제 환율로 바꿔").
 *
 * Until then a floor of 1,450 won (2026-05-13, made for payments at a live rate) lifted every reference amount
 * about 8 %. Locked here:
 *   1. the real rate goes out as it came in, below 1,450 too;
 *   2. a day without a rate uses the last real one with its own date, at most 7 days old;
 *   3. with none, null: the screens show dollars and invent no won;
 *   4. guest prices never read this rate.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ saved: null as any, set: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: !!h.saved, data: () => h.saved }), set: h.set }) }) }),
}));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => undefined) }));

const { getBooksRate, getExchangeRate, getUsdToKrw, isRealRate } = await import('../../api/_exchange-rate.js') as any;
const { default: rateApi } = await import('../../api/exchange-rate.js') as any;
const { USD_TO_KRW } = await import('../../api/_shared/exchange-rate.js') as any;
const { buildMessage } = await import('../../api/_crons/morning-briefing.js') as any;
const { needsRate } = await import('../../src/lib/profitSettlement');
const { booksRateNote, booksWon } = await import('../../src/lib/booksRate');

const HOUR = 3600_000;
const cached = (krwPerUsd: number, hoursOld: number) => ({ krwPerUsd, source: 'exchangerate-api(open)', fetchedAt: new Date(Date.now() - hoursOld * HOUR) });
const answers = (...rates: unknown[]) => {
  const queue = [...rates];
  vi.stubGlobal('fetch', vi.fn(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error('down');
    return { ok: true, json: async () => ({ rates: { KRW: next } }), text: async () => '' };
  }));
};
async function callApi() {
  const out = { status: 0, body: null as any };
  await rateApi({ method: 'GET', headers: {} }, { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
  return out;
}

beforeEach(() => {
  h.saved = null; h.set.mockClear(); vi.stubEnv('EXCHANGE_RATE_API_KEY', ''); answers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('the real rate, without a floor', () => {
  it('1,339 stays 1,339 (it used to become 1,450)', async () => {
    answers(1339.1);
    expect(await getBooksRate()).toMatchObject({ krwPerUsd: 1339.1 });
    h.saved = cached(1339.1, 1);
    expect(await callApi()).toMatchObject({ status: 200, body: { krwPerUsd: 1339.1 } });
    h.saved = cached(1492.5, 1);
    expect((await callApi()).body.krwPerUsd).toBe(1492.5);
  });

  it('a wrong answer is skipped and the next source is asked', async () => {
    for (const bad of [0, -5, 13.39, 5000, NaN]) expect(isRealRate(bad)).toBe(false);
    answers(13.39, 1340);
    expect(await getBooksRate()).toMatchObject({ krwPerUsd: 1340 });
    expect(h.set).toHaveBeenCalledTimes(1);
  });
});

describe('a day without a rate', () => {
  it('uses the last real rate and keeps the day it came', async () => {
    h.saved = cached(1341, 50);
    const rate = await getBooksRate();
    expect(rate.krwPerUsd).toBe(1341);
    expect(Date.now() - rate.fetchedAt.getTime()).toBeGreaterThan(49 * HOUR);
  });

  it('older than 7 days, wrong, or missing: null and 503, not another number', async () => {
    for (const saved of [null, cached(1341, 8 * 24), cached(5000, 1)]) {
      h.saved = saved;
      expect(await getBooksRate()).toBeNull();
      expect(await callApi()).toMatchObject({ status: 503 });
    }
    expect(await getExchangeRate()).toMatchObject({ krwPerUsd: USD_TO_KRW, source: 'fallback-hardcoded' }); // Telegram says it is a spare
    expect(await getUsdToKrw()).toBe(USD_TO_KRW);
  });

  it('screens and the morning message then show dollars only', () => {
    expect(booksWon(100, 1339.1)).toBe('₩133,910');
    expect(booksWon(100, null)).toBe('');
    expect(booksRateNote(1339.1, '2026-12-25T23:00:00Z')).toBe('원화는 1달러 1,339.1원으로 바꾼 참고 금액 (12월 26일에 받은 실제 환율)');
    expect(booksRateNote(null)).toContain('달러 금액만');
    const agg = { window: { todayStartMs: Date.parse('2026-12-25T15:00:00Z') }, revenue: { usd: 100, count: 1 }, trends: { week: { usd: 100, count: 1 }, month: { usd: 100, count: 1 } }, byProduct: {}, aiPlanner: { paidCount: 0, feeUsd: 0 }, newUsers: 0, errors: { total: 0, bySeverity: {}, top: [] }, customer: { newTickets: 0, reviewsSent: 0 }, meta: {} };
    const make = (rate: number | null) => buildMessage(agg, rate, { skipped: true }, { total: 0, byType: {}, top: [] }, null, []);
    expect(make(1339.1)).toContain('₩133,910');
    expect(make(null)).toContain('$100.00');
    expect(make(null)).not.toMatch(/₩|NaN|null/);
  });

  it('settlement: only a booking with neither its won nor its own rate needs today\'s rate', () => {
    expect(needsRate({ tourPriceUSD: 100 })).toBe(true);
    expect(needsRate({ tourPriceUSD: 100, amountKRW: 135000 })).toBe(false);
    expect(needsRate({ tourPriceUSD: 100, capturedExchangeRate: 1350 })).toBe(false);
    expect(needsRate({ tourPriceUSD: 0 })).toBe(false);
  });
});

describe('who may read this rate', () => {
  const root = resolve(__dirname, '../..');
  const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(root, path)).isDirectory()) return files(path);
    return /\.(?:m?js|tsx?)$/.test(name) ? [path] : [];
  });
  const code = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

  it('admin screens, reports and the coupon check only; no payment, refund or booking file', () => {
    expect(files('api').filter((path) => /_exchange-rate\.js/.test(code(path))).sort()).toEqual([
      'api/_crons/daily-report.js', 'api/_crons/morning-briefing.js', 'api/admin-briefing.js', 'api/admin-sales.js',
      'api/applyPromoCode.js', 'api/exchange-rate.js', 'api/telegram-webhook-admin.js',
    ]);
  });

  it('nobody types 1,450 as a rate again', () => {
    const typed = /(?:rate|krw|usd)\w*\s*(?:=|\|\||:)\s*1_?450\b/i;
    expect('const RATE_FLOOR = 1450;').toMatch(typed);
    expect([...files('api'), ...files('src'), 'scripts/jarvis-report.mjs'].filter((path) => typed.test(code(path)))).toEqual([]);
  });
});
