/**
 * 2026-12-19 카카오톡 배차 — 운영자가 붙여 보내는 글과 배차 기록(admin-update-booking).
 * 글: 손님 이름·연락처·메신저 ID 0번(처리방침 제7조 제공 항목), 1개월 삭제 부탁은 남는다.
 * 기록: 텔레그램·drivers 모음 없이 적고, 취소·환불된 예약은 막는다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  booking: {} as Record<string, unknown> | null,
  update: vi.fn<(u: Record<string, unknown>) => Promise<void>>(async () => {}),
  collections: [] as string[],
  callBot: vi.fn(async () => ({ result: { message_id: 7 } })),
  notify: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_shared/telegram-bot.js', () => ({ callBot: h.callBot }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: h.notify }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'admin1', email: 'op@example.test' }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => {
      h.collections.push(name);
      return { doc: () => ({ get: async () => ({ exists: h.booking !== null, data: () => h.booking }), update: h.update }) };
    },
  }),
}));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'ts', delete: () => 'DEL' } }));

import { buildDispatchShareText, DISPATCH_RETENTION_NOTICE } from '../../api/_shared/dispatch-helpers.js';
import handler from '../../api/admin-update-booking.js';

const CUSTOMER = { customerName: 'MINSU TESTER', customerPhone: '+82 10-1234-5678', customerEmail: 'guest@example.test', payerName: 'PAYER X', userEmail: 'guest2@example.test' };
const TOUR = {
  ...CUSTOMER, bookingRef: 'CT-TEST-1', productType: 'seoul-city', tourDate: '2027-03-04', pickupTime: '09:00', paxCount: 2,
  pickupLocation: 'Lotte Hotel Myeongdong',
  memo: 'Tour: seoul-city | 2 pax | EN driver | Messenger: WhatsApp: guest_wa_id | call me 010-1234-5678 or guest@example.test | on 2027-03-04',
};

async function post(body: Record<string, unknown>) {
  const out = { status: 0, json: {} as { ok?: boolean; code?: string; data?: { text?: string } } };
  const res = { writeHead: (s: number) => { out.status = s; }, end: (t?: string) => { out.json = t ? JSON.parse(t) : {}; } };
  await handler({ method: 'POST', headers: {}, body }, res);
  return out;
}

beforeEach(() => { vi.clearAllMocks(); h.collections.length = 0; h.booking = { ...TOUR }; });

describe('카카오톡 배차 글', () => {
  it('운행에 필요한 줄만 평문으로 만든다', () => {
    const text = buildDispatchShareText('PAYPAL-ORDER-1', TOUR);
    for (const part of ['예약번호: CT-TEST-1', '날짜: 2027-03-04', '시간: 09:00', '인원: 2명', '픽업: Lotte Hotel Myeongdong', 'on 2027-03-04']) expect(text).toContain(part);
    expect(text.endsWith(DISPATCH_RETENTION_NOTICE)).toBe(true);
    expect(text).not.toMatch(/<\/?(b|code)>|10분 내|PAYPAL-ORDER-1/);
  });

  it('손님 이름·전화·이메일·메신저 ID 가 한 번도 안 나온다', () => {
    const text = buildDispatchShareText('X', TOUR);
    for (const secret of ['MINSU', 'PAYER X', '1234-5678', 'example.test', 'guest_wa_id', 'Messenger']) expect(text).not.toContain(secret);
  });

  it('공항 예약은 편명·터미널·짐, 운영자 전달 사항은 그대로', () => {
    const text = buildDispatchShareText('X', { ...TOUR, memo: '', airport: { terminal: 'T2', flightNumber: 'KE123', luggage: { small: 1, large: 2 } } }, '기사님 010-0000-0000 으로 연락');
    expect(text).toContain('공항: 터미널 T2 · 편명 KE123 · 짐 3개');
    expect(text).toContain('전달 사항: 기사님 010-0000-0000 으로 연락');
    expect(text).not.toContain('메모:');
  });

  it('집합 장소 상품은 픽업 대신 집합', () => {
    const text = buildDispatchShareText('X', { ...TOUR, productType: 'tour_seoul_night', memo: 'Tour: seoul-night | Pickup: Some Hotel' });
    expect(text).toContain('집합: ');
    expect(text).not.toContain('Some Hotel');
    expect(text).not.toContain('픽업:');
  });
});

describe('admin-update-booking 카카오톡 배차', () => {
  it('dispatch-text 는 읽기만 한다', async () => {
    const r = await post({ orderID: 'O1', action: 'dispatch-text', dispatchMemo: '주차장 B1' });
    expect(r.status).toBe(200);
    expect(r.json.data?.text).toContain('전달 사항: 주차장 B1');
    expect(h.update).not.toHaveBeenCalled();
  });

  it('dispatch-manual 은 텔레그램·drivers 없이 적고, 옛 텔레그램 기사 번호를 지운다', async () => {
    const r = await post({ orderID: 'O1', action: 'dispatch-manual', driverName: ' 김기사 ', driverVehicle: '스타리아', extraCost: 5000 });
    expect(r.status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update.mock.calls[0][0]).toMatchObject({ driver: '김기사', driverName: '김기사', vehicleType: '스타리아', driverChatId: 'DEL', dispatchedVia: 'messenger', dispatchedAt: 'ts', extraCost: 5000 });
    expect(h.collections).toEqual(['bookings']);
    expect(h.callBot).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('기사 이름이 없으면 400, 예약이 없으면 404', async () => {
    expect((await post({ orderID: 'O1', action: 'dispatch-manual', driverName: '  ' })).status).toBe(400);
    h.booking = null;
    expect((await post({ orderID: 'O1', action: 'dispatch-text' })).status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it.each([{ status: 'CANCELED' }, { status: 'cancelled' }, { status: 'CONFIRMED', adminStatus: 'cancelled' }, { status: 'REFUNDED' }])('닫힌 예약 %o 은 글도 기록도 409', async (s) => {
    h.booking = { ...TOUR, ...s };
    for (const action of ['dispatch-text', 'dispatch-manual']) expect((await post({ orderID: 'O1', action, driverName: '김기사' })).status).toBe(409);
    expect(h.update).not.toHaveBeenCalled();
  });
});
