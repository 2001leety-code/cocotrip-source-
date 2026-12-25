/** 내 예약의 환불 표시 — 웹훅이 적는 원화는 달러에서 되돌린 값이라 전액이어도 조금 모자란다. "일부 환불"은 달러로 가른다 (2026-12-25). */
import { expect, it, vi } from 'vitest';

type Doc = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Array<{ id: string; data: Record<string, unknown> }> }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'b@example.com', uid: 'u', emailVerified: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/owned-cart-bookings.js', async (original) => ({ ...(await original() as object), loadOwnedCartBookings: async () => [] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: () => ({
      where: (field: string) => {
        const get = async () => ({ docs: (field === 'userEmail' ? state.rows : []).map((r) => ({ id: r.id, data: () => r.data })) });
        return { orderBy: () => ({ limit: () => ({ get }) }), limit: () => ({ get }) };
      },
      doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
    }),
    getAll: async (...refs: unknown[]) => refs.map(() => ({ exists: false, data: () => undefined })),
  }),
}));
const { default: handler } = await import('../../api/my-bookings.js');

it.each<[string, Doc, Doc]>([
  ['전액 환불인데 웹훅 원화가 349,650원', { status: 'REFUNDED', refundedUSDTotal: 259, refundedKRWTotal: 349650, refundedKRW: 349650 }, { refundPartial: false, refundedAmount: 350000 }],
  ['100달러만 환불', { status: 'REFUNDED', refundedUSDTotal: 100, refundedKRWTotal: 135000, refundedKRW: 135000 }, { refundPartial: true, refundedAmount: 135000 }],
  ['웹훅이 아직 안 온 관리자 일부 환불', { status: 'REFUNDED', refundedKRW: 50000 }, { refundPartial: true, refundedAmount: 50000 }],
  ['웹훅이 적은 일부 환불', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 60, refundedKRWTotal: 81000, refundedKRW: 27000 }, { refundPartial: true, refundedAmount: 81000 }],
  ['손님이 취소한 예약', { status: 'CANCELED', refundedAmount: 350000 }, { refundPartial: false, refundedAmount: 350000 }],
  ['처리 중인 환불', { status: 'CANCELED', refundedAmount: 350000, refundStatus: 'PENDING', refundOpen: true }, { refundPending: true }],
  ['스윕이 안 보는 환불이 처리 중이었다가 웹훅이 끝을 알림', { status: 'REFUNDED', refundedUSDTotal: 259, refundStatus: 'PENDING', lastRefundId: 'RF-1' }, { refundPending: false }],
])('%s', async (_name, over, shown) => {
  state.rows = [{ id: 'B1', data: { bookingRef: 'B1', orderID: 'B1', productType: 'charter_transfer', tourDate: '2099-01-15', userEmail: 'b@example.com', uid: 'u', amountKRW: 350000, amountUSD: '259.00', ...over } }];
  let body = '';
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'unit.test' } } as never, { writeHead() {}, end(b: string) { body = b || ''; } } as never);
  expect(JSON.parse(body).data.bookings[0]).toMatchObject(shown);
});
