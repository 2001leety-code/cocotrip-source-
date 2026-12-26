/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * 2026년 5~6월에 만든 예약은 모두 시험 결제였다(운영자 확인 2026-12-24).
 * 잠그는 것: 한국 날짜로 5/1 0시부터 6/30 끝까지만 시험 · 매출 합계·건수·최근 목록에서 빠지고 뺀 건수에 들어감 ·
 *   환불 가능 여부(isAutoRefundBlocked)는 그대로.
 */
import { describe, it, expect, vi } from 'vitest';
import { isAutoRefundBlocked, isKnownTestBooking } from '../../api/_shared/booking-test-flags.js';

let docs: Record<string, any> = {};
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/cors.js', () => ({ buildAdminCors: () => ({}), buildAdminJsonCors: () => ({}) }));
vi.mock('../../api/_exchange-rate.js', () => ({ getBooksRate: async () => ({ krwPerUsd: 1450, source: 'test', fetchedAt: new Date() }) }));
vi.mock('firebase-admin/firestore', () => ({ Timestamp: { fromDate: (d: Date) => d } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: () => ({ where: () => ({ get: async () => ({
    forEach: (fn: (d: any) => void) => Object.keys(docs).forEach((id) => fn({ id, data: () => docs[id] })),
  }) }) }) }),
}));
const { default: salesHandler } = await import('../../api/admin-sales.js');

const ts = (iso: string) => ({ toDate: () => new Date(iso), toMillis: () => Date.parse(iso) });
const live = (iso: string, over = {}) => ({ status: 'CONFIRMED', paymentVerified: true, paypalEnvironment: 'live', captureID: 'CAP', amountUSD: '100', createdAt: ts(iso), ...over });

describe('isKnownTestBooking', () => {
  it.each([
    ['2026-04-30T14:59:59Z', false],
    ['2026-04-30T15:00:00Z', true],
    ['2026-06-30T14:59:59Z', true],
    ['2026-06-30T15:00:00Z', false],
    ['2025-05-15T03:00:00Z', false],
    ['2026-12-24T03:00:00Z', false],
  ])('created %s → %s', (iso, expected) => {
    expect(isKnownTestBooking('ORD', live(iso))).toBe(expected);
    expect(isKnownTestBooking('ORD', { ...live(iso), createdAt: iso })).toBe(expected);
  });

  it('explicit signals still count; a booking without a creation date is not guessed to be a test', () => {
    expect(isKnownTestBooking('ORD', live('2026-12-01T00:00:00Z', { paypalEnvironment: 'sandbox' }))).toBe(true);
    expect(isKnownTestBooking('ORD', { status: 'CONFIRMED' })).toBe(false);
    expect(isKnownTestBooking('ORD', undefined)).toBe(false);
  });

  it('does not change whether a booking can be refunded', () => {
    expect(isAutoRefundBlocked('ORD', live('2026-05-20T00:00:00Z'))).toBe(false);
  });
});

describe('admin-sales leaves the test bookings out', () => {
  it('total, count and recent list hold only the guest; the left-out count names every test once', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T03:00:00Z'), toFake: ['Date'] });
    docs = {
      'ORD-MAY': live('2026-05-20T03:00:00Z'),
      'ORD-JUN': live('2026-06-11T03:00:00Z'),
      'ORD-SANDBOX': live('2026-12-20T03:00:00Z', { paypalEnvironment: 'sandbox' }),
      'TEST-1': live('2026-05-21T03:00:00Z'),
      'ORD-GUEST': live('2026-12-22T03:00:00Z', { amountUSD: '250.50' }),
    };
    const out = { status: 0, body: '' };
    await salesHandler({ method: 'GET', query: {} } as any, { writeHead: (c: number) => { out.status = c; }, end: (b: string) => { out.body = b; } } as any);
    vi.useRealTimers();
    const data = JSON.parse(out.body);
    expect(out.status).toBe(200);
    expect(data.kpi.ytd).toEqual({ usd: 250.5, count: 1 });
    expect(data.recent.map((r: any) => r.bookingRef)).toEqual(['ORD-GUEST']);
    expect(data.excluded.adminBypass).toBe(4);
  });
});
