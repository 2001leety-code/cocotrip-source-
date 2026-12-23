/**
 * QR 송금 신고의 날짜 (2026-12-23) — 예약일만 있거나 이용 일수로만 온 신고는 기록에 날짜가 없었다.
 * 운영자 결제 화면·예약 확인·알림은 dateStart/dateEnd 를 본다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ saved: [] as Record<string, unknown>[], alerts: [] as string[] }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS' } }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({
  collection: () => ({
    doc: () => ({ get: async () => ({ exists: false }), set: async (row: Record<string, unknown>) => { h.saved.push(row); } }),
    where: function where() { return this; }, get: async () => ({ forEach: () => {} }),
  }),
}) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: async (_channel: string, text: string) => { h.alerts.push(text); } }));
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({ checkIpRateLimit: async () => ({ ok: true }), getClientIp: () => '1.2.3.4' }));
const { default: handler } = await import('../../api/manual-payment-request.js');

async function report(trip: Record<string, unknown>) {
  let status = 0;
  const res = { writeHead(code: number) { status = code; return this; }, end() { return this; }, setHeader() {} };
  const body = { bookingRef: 'CT-20261223-123', productType: 'charter_seoul_city', passengers: 2, priceKRW: 100000, priceUSD: '74.00', customerEmail: 'guest@example.com', ...trip };
  await handler({ method: 'POST', headers: {}, body } as never, res as never);
  expect(status).toBe(200);
  return { row: h.saved[0], alert: h.alerts.join('\n') };
}
beforeEach(() => { h.saved.length = 0; h.alerts.length = 0; });

describe('QR 송금 신고에 여행 날짜가 남는다(1박2일·2박3일, 마지막 날 포함)', () => {
  it.each([
    [{ dateStart: '2027-01-21', dateEnd: '2027-01-21' }, '2027-01-21', '2027-01-21'],
    [{ bookingDate: '2027-01-21' }, '2027-01-21', ''],
    [{ dateStart: '', bookingDate: '2027-01-21', durationDays: 3 }, '2027-01-21', '2027-01-23'],
    [{ dateStart: '2027-01-30', durationDays: 2 }, '2027-01-30', '2027-01-31'],
    [{ dateStart: '2027-01-21', dateEnd: '2027-01-23', durationDays: 1 }, '2027-01-21', '2027-01-23'],
  ])('%j', async (trip, start, end) => {
    const { row, alert } = await report(trip);
    expect(row).toMatchObject({ dateStart: start, dateEnd: end, ...(('bookingDate' in trip) ? { bookingDate: trip.bookingDate } : {}), ...(('durationDays' in trip) ? { durationDays: trip.durationDays } : {}) });
    expect(alert).toContain(start);
    if (end !== start) expect(alert).toContain(end);
    expect(row).not.toHaveProperty('qrShown');
  });
  it('날짜가 없는 상품과 이상한 값은 날짜를 만들지 않는다', async () => {
    const { row } = await report({ bookingDate: 'soon', durationDays: 3, qrShown: ['x', 7, null, { date: 'soon', priceUSD: '1' }] });
    expect(row).toMatchObject({ dateStart: '', dateEnd: '' });
    expect(row).not.toHaveProperty('bookingDate');
    expect(row).not.toHaveProperty('qrShown');
  });
  it('QR 을 연 날짜가 둘이면 날짜·상품·금액을 둘 다 남기고 운영자에게 알린다', async () => {
    const first = { date: '2027-01-21', productType: 'charter_dmz', priceKRW: 343200, priceUSD: '254.00' };
    const second = { date: '2027-01-22', productType: 'charter_seoul_city', priceKRW: 100000, priceUSD: '74.00' };
    const { row, alert } = await report({ dateStart: '2027-01-22', qrShown: [{ ...first, productType: 'charter_dmz<b>' }, second] });
    expect(row).toMatchObject({ dateStart: '2027-01-22', priceKRW: 100000, qrShown: [{ ...first, productType: 'charter_dmzb' }, second] });
    expect(alert).toContain('2027-01-21 charter_dmzb $254.00 (₩343,200)');
    expect(alert).toContain('2027-01-22 charter_seoul_city $74.00 (₩100,000)');
  });
});
