/**
 * 숙소 소개 월말 표 (운영자 12/9 결정):
 *  1 투어 날짜가 있는 상품만 소개비(AI 일정 제외) — 코드는 다 저장, 표에서 거름
 *  2 다 세되 "한국 의심"(화면 언어 ko 또는 전화 +82·0082·010) 표시. 전화번호 자체는 표에 없음
 *  4 정산 달 = 투어 날짜(tourDate 앞 7자)가 든 달
 *  5 장바구니 한 번 결제에 예약 2개 = 2건(예약 문서 단위)
 * 인정 = status CONFIRMED + 환불 표시 없음 + 결제 보류 아님 + 운영(live) 결제.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStayReferralReport, STAY_REFERRAL_FEE_KRW } from '../../api/_shared/stay-referral-report.js';

const PII_KEYS = ['payerName', 'payerEmail', 'userEmail', 'customerPhone', 'pickupLocation', 'dropoffLocation', 'memo', 'uid', 'itineraryData', 'rawCapturePayload', 'language'];

function booking(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, orderID: id, stayCode: 'gh-test-01', status: 'CONFIRMED', productType: 'charter_seoul_city', tourDate: '2026-12-20',
    paypalEnvironment: 'live', language: 'en', customerPhone: '+1 415 555 0100', payerName: 'Pay Er', payerEmail: 'p@example.invalid',
    userEmail: 'u@example.invalid', pickupLocation: 'Hotel lobby', memo: 'note', uid: 'uid-1', ...extra,
  };
}

function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); allKeys(v, out); }
  return out;
}

describe('buildStayReferralReport', () => {
  it('counts only CONFIRMED live bookings with no refund marker; cancel/refund statuses are excluded', () => {
    const r = buildStayReferralReport([
      booking('OK-1'),
      booking('CANCEL-1', { status: 'CANCELED' }),
      booking('REFUND-1', { status: 'REFUNDED' }),
      booking('REFUND-2', { status: 'REFUND_PENDING' }),
      booking('REFUND-3', { status: 'REFUND_FAILED' }),
    ], '2026-12');
    expect(r.rows.map((x: { orderID: string }) => x.orderID)).toEqual(['OK-1']);
    expect(r.excluded.map((x: { orderID: string; reason: string }) => [x.orderID, x.reason])).toEqual([
      ['CANCEL-1', 'status_CANCELED'], ['REFUND-1', 'status_REFUNDED'], ['REFUND-2', 'status_REFUND_PENDING'], ['REFUND-3', 'status_REFUND_FAILED'],
    ]);
    expect(r.stays).toEqual([{ stayCode: 'gh-test-01', month: '2026-12', count: 1, amountKRW: 10_000 }]);
    expect(STAY_REFERRAL_FEE_KRW).toBe(10_000);
  });

  it('CONFIRMED with any refund marker, a pending payment, or an unknown status goes to "needs review", never silently counted', () => {
    const r = buildStayReferralReport([
      booking('R-STATUS', { refundStatus: 'PENDING' }),
      booking('R-ID', { refundID: 'REF-1' }),
      booking('R-AT', { refundedAt: '2026-12-21T00:00:00Z' }),
      booking('R-REQ', { refundRequestedAt: '2026-12-21T00:00:00Z' }),
      booking('PENDING-PAY', { paymentPending: true }),
      booking('ODD', { status: 'SOMETHING_NEW' }),
    ], '2026-12');
    expect(r.rows).toEqual([]);
    expect(r.stays).toEqual([]);
    expect(r.needsReview.map((x: { orderID: string; reason: string }) => [x.orderID, x.reason])).toEqual([
      ['R-STATUS', 'refund_marker'], ['R-ID', 'refund_marker'], ['R-AT', 'refund_marker'], ['R-REQ', 'refund_marker'],
      ['PENDING-PAY', 'payment_pending'], ['ODD', 'unknown_status'],
    ]);
  });

  it('sandbox payments, admin bypass orders and bookings without a code never appear', () => {
    const r = buildStayReferralReport([
      booking('SBX-1', { paypalEnvironment: 'sandbox' }),
      booking('LEGACY-NOENV', { paypalEnvironment: undefined }),
      booking('ADMIN-BYPASS-1'),
      booking('NOCODE-1', { stayCode: '' }),
      booking('NOCODE-2', { stayCode: undefined }),
    ], '2026-12');
    expect(r.rows).toEqual([]);
    expect(r.needsReview).toEqual([]);
    expect(r.excluded).toEqual([]);
  });

  it('decision 1: AI itineraries are listed as excluded (not a tour product), charters, tours and K-pop count', () => {
    const r = buildStayReferralReport([
      booking('AI-1', { productType: 'ai_planner_full' }),
      booking('AI-2', { productType: 'ai-planner-quick' }),
      booking('TOUR-1', { productType: 'tour' }),
      booking('KPOP-1', { productType: 'kpop_shuttle_roundtrip' }),
      booking('AIR-1', { productType: 'airport_seoul_central' }),
    ], '2026-12');
    expect(r.rows.map((x: { orderID: string }) => x.orderID)).toEqual(['TOUR-1', 'KPOP-1', 'AIR-1']);
    expect(r.excluded.map((x: { orderID: string; reason: string }) => [x.orderID, x.reason])).toEqual([['AI-1', 'not_tour_product'], ['AI-2', 'not_tour_product']]);
  });

  it('decision 4: the month is the tour date month (string prefix, no time zone math); a bad tour date needs review', () => {
    const list = [
      booking('DEC-31', { tourDate: '2026-12-31', createdAt: '2027-01-02T00:00:00Z' }),
      booking('JAN-01', { tourDate: '2027-01-01', createdAt: '2026-12-01T00:00:00Z' }),
      booking('BAD-DATE', { tourDate: '12/20/2026' }),
      booking('NO-DATE', { tourDate: '' }),
    ];
    const dec = buildStayReferralReport(list, '2026-12');
    expect(dec.rows.map((x: { orderID: string }) => x.orderID)).toEqual(['DEC-31']);
    expect(dec.needsReview.map((x: { orderID: string; reason: string }) => [x.orderID, x.reason])).toEqual([['BAD-DATE', 'bad_tour_date'], ['NO-DATE', 'bad_tour_date']]);
    const jan = buildStayReferralReport(list, '2027-01');
    expect(jan.rows.map((x: { orderID: string }) => x.orderID)).toEqual(['JAN-01']);
  });

  it('decision 5: two bookings from one cart payment count as 2; codes are summed per hotel', () => {
    const r = buildStayReferralReport([
      booking('CART-1__a', { parentOrderID: 'CART-1' }),
      booking('CART-1__b', { parentOrderID: 'CART-1', productType: 'tour' }),
      booking('OTHER-1', { stayCode: 'seoul-inn' }),
    ], '2026-12');
    expect(r.stays).toEqual([
      { stayCode: 'gh-test-01', month: '2026-12', count: 2, amountKRW: 20_000 },
      { stayCode: 'seoul-inn', month: '2026-12', count: 1, amountKRW: 10_000 },
    ]);
    expect(r.rows.filter((x: { parentOrderID?: string }) => x.parentOrderID === 'CART-1')).toHaveLength(2);
    expect(r.totalCount).toBe(3);
    expect(r.totalAmountKRW).toBe(30_000);
  });

  it('decision 2: "Korea suspected" = UI language ko or phone +82 / 0082 / 010; the phone itself is never in the table', () => {
    const r = buildStayReferralReport([
      booking('KO-LANG', { language: 'ko' }),
      booking('KR-PLUS', { customerPhone: '+82 10-1234-5678' }),
      booking('KR-00', { customerPhone: '0082 10 1234 5678' }),
      booking('KR-010', { customerPhone: '010-1234-5678' }),
      booking('US', { customerPhone: '+1 828 555 0100' }),
      booking('US-NOPLUS', { customerPhone: '828-555-0100' }),
      booking('NOPHONE', { customerPhone: '' }),
    ], '2026-12');
    expect(Object.fromEntries(r.rows.map((x: { orderID: string; koreaSuspected: boolean | null }) => [x.orderID, x.koreaSuspected]))).toEqual({
      'KO-LANG': true, 'KR-PLUS': true, 'KR-00': true, 'KR-010': true, US: false, 'US-NOPLUS': false, NOPHONE: null,
    });
    expect(JSON.stringify(r)).not.toMatch(/1234|555/);
  });

  it('decision 2 after retention: a phone erased 1 month after the trip means "unknown" (null), not "not Korea"; the top line counts them', () => {
    const erased = booking('ERASED', { language: 'en' }) as Record<string, unknown>;
    delete erased.customerPhone; // privacy-retention BOOKING_TRIP_KEYS removes the field
    const r = buildStayReferralReport([
      erased,
      booking('KO-ERASED', { language: 'ko', customerPhone: undefined }),
      booking('US', { customerPhone: '+1 828 555 0100' }),
    ], '2026-12');
    expect(Object.fromEntries(r.rows.map((x: { orderID: string; koreaSuspected: boolean | null }) => [x.orderID, x.koreaSuspected]))).toEqual({
      ERASED: null, 'KO-ERASED': true, US: false,
    });
    expect(r.koreaUnknownCount).toBe(1);
    expect(r.totalCount).toBe(3);
  });

  it('no personal data key anywhere in the result; the hotel summary is code, month, count and amount only', () => {
    const r = buildStayReferralReport([
      booking('A'), booking('B', { refundID: 'R' }), booking('C', { status: 'CANCELED' }), booking('D', { tourDate: 'x' }),
    ], '2026-12');
    const keys = allKeys(r);
    for (const k of PII_KEYS) expect(keys.has(k), k).toBe(false);
    for (const s of r.stays) expect(Object.keys(s).sort()).toEqual(['amountKRW', 'count', 'month', 'stayCode']);
  });

  it('never throws on junk rows', () => {
    expect(() => buildStayReferralReport([null, undefined, 1, 'x', {}, { stayCode: 5 }, booking('OK')] as unknown[], '2026-12')).not.toThrow();
    expect(buildStayReferralReport([null, booking('OK')] as unknown[], '2026-12').rows).toHaveLength(1);
  });
});

// ── 관리자 조회 주소 ─────────────────────────────────────────────────────────────
const admin = vi.hoisted(() => ({ ok: true, docs: [] as Array<Record<string, unknown>>, where: vi.fn() }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => (admin.ok ? { ok: true } : { ok: false, status: 401, error: 'Unauthorized' }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => ({
      where: (...args: unknown[]) => {
        admin.where(name, ...args);
        return { get: async () => ({ docs: admin.docs.map((d) => ({ id: d.id as string, data: () => ({ ...d }) })) }) };
      },
    }),
  }),
}));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));

import adminHandler from '../../api/admin-stay-referrals.js';

function fakeRes() {
  const state: { status?: number; body?: unknown } = {};
  return {
    state,
    writeHead(code: number) { state.status = code; return this; },
    setHeader() {},
    end(text?: string) { state.body = text ? JSON.parse(text) : undefined; },
  };
}

describe('GET /api/admin-stay-referrals', () => {
  beforeEach(() => { admin.ok = true; admin.docs = []; admin.where.mockClear(); });

  it('requires an admin token', async () => {
    admin.ok = false;
    const res = fakeRes();
    await adminHandler({ method: 'GET', query: { month: '2026-12' }, headers: {} }, res);
    expect(res.state.status).toBe(401);
    expect(admin.where).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '2026-13', '2026-1', '26-12', '2026-12-01', ['2026-12']])('rejects month=%j with 400', async (month) => {
    const res = fakeRes();
    await adminHandler({ method: 'GET', query: { month }, headers: {} }, res);
    expect(res.state.status).toBe(400);
  });

  it('reads bookings that have a code and returns the report with no personal data', async () => {
    admin.docs = [booking('A'), booking('B', { status: 'CANCELED' })];
    const res = fakeRes();
    await adminHandler({ method: 'GET', query: { month: '2026-12' }, headers: {} }, res);
    expect(res.state.status).toBe(200);
    expect(admin.where).toHaveBeenCalledWith('bookings', 'stayCode', '>', '');
    expect(res.state.body).toMatchObject({ ok: true, month: '2026-12', totalCount: 1, totalAmountKRW: 10_000 });
    const keys = allKeys(res.state.body);
    for (const k of PII_KEYS) expect(keys.has(k), k).toBe(false);
  });
});
