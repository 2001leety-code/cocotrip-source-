/** 내 예약의 환불 표시 — 웹훅이 적는 원화는 달러에서 되돌린 값이라 전액이어도 조금 모자란다. "일부 환불"은 달러로 가른다 (2026-12-25). */
import { expect, it, vi } from 'vitest';

type Doc = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Array<{ id: string; data: Record<string, unknown> }>, voucher: {} as Record<string, unknown> }));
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
vi.mock('../../api/_ai_core/firestoreAdmin.js', () => ({ initAdminDb: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: true, id: 'B1', data: () => state.voucher }) }) }) }) }));
vi.mock('../../api/_generate-voucher.js', () => ({ generateVoucherPDF: async () => Buffer.from('%PDF') }));
const { default: handler } = await import('../../api/my-bookings.js');
const { default: voucher } = await import('../../api/voucher.js');

it.each<[string, Doc, Doc]>([
  ['전액 환불인데 웹훅 원화가 349,650원', { status: 'REFUNDED', refundedUSDTotal: 259, refundedKRWTotal: 349650, refundedKRW: 349650 }, { refundPartial: false, refundedAmount: 350000 }],
  ['100달러만 환불', { status: 'REFUNDED', refundedUSDTotal: 100, refundedKRWTotal: 135000, refundedKRW: 135000 }, { refundPartial: true, refundedAmount: 135000 }],
  ['웹훅이 아직 안 온 관리자 일부 환불', { status: 'REFUNDED', refundedKRW: 50000 }, { refundPartial: true, refundedAmount: 50000 }],
  ['웹훅이 적은 일부 환불', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 60, refundedKRWTotal: 81000, refundedKRW: 27000 }, { refundPartial: true, refundedAmount: 81000 }],
  ['손님이 취소한 예약', { status: 'CANCELED', refundedAmount: 350000 }, { refundPartial: false, refundedAmount: 350000 }],
  ['99%만 돌려준 예약', { status: 'REFUNDED', refundedUSDTotal: 256.41, refundedKRWTotal: 346154 }, { refundPartial: true, refundedAmount: 346154 }],
  ['전액 환불을 PayPal 에서 확인한 예약(받은 돈이 조금 적었음)', { status: 'REFUNDED', refundedUSDTotal: 257.5, refundedKRWTotal: 347625, fullRefundProof: { refundIDs: ['R'] } }, { refundPartial: false, refundedAmount: 350000 }],
  ['아직 송금하지 않은 수동 환불', { status: 'CANCELED', refundedKRW: 500000, refundSource: 'manual-pending' }, { refundedAmount: 0, refundPartial: false }],
  ['직접 송금한다던 환불이 PayPal 에서 끝난 것을 확인', { status: 'REFUNDED', refundedKRWTotal: 349650, refundedUSDTotal: 259, refundSource: 'manual-pending', fullRefundProof: { refundIDs: ['R'] } }, { refundedAmount: 350000, refundPartial: false }],
  ['99%만 돌려줘 사람이 보는 중인 예약은 금액 없이 일부 환불이라고 한다', { status: 'REFUNDED', refundedUSDTotal: 256.41, refundedKRWTotal: 346154, refundRequest: { odd: true, finalSeen: false } }, { refundPartial: true, refundedAmount: 0, refundPending: false }],
  ['운영자가 직접 송금할 환불은 보냈다고 적기 전까지 처리 중', { status: 'CANCELED', refundedKRW: 350000, refundSource: 'manual-pending' }, { refundPending: true, refundedAmount: 0 }],
  ['직접 송금을 끝냈다고 적은 예약', { status: 'CANCELED', refundedKRW: 350000, refundSource: 'manual' }, { refundPending: false, refundedAmount: 350000 }],
  ['취소됐지만 덜 돌아가 사람이 보는 중인 예약', { status: 'CANCELED', refundedAmount: 350000, refundedUSDTotal: 256.41, refundRequest: { odd: true } }, { refundPartial: true, refundedAmount: 0, refundPending: false }],
  ['금액을 확인 중인 예약(얼마가 돌아갔는지 모름)', { status: 'CANCELED', refundedAmount: 350000, refundRequest: { odd: true } }, { refundPartial: false, refundedAmount: 0, refundPending: true }],
  ['관리자 일부 환불의 웹훅이 왔지만 끝난 것은 아직 못 봤다', { status: 'PARTIALLY_REFUNDED', refundedKRW: 50000, refundStatus: 'PENDING', lastRefundId: 'RF-1', refundOpen: true, refundRequest: { finalSeen: false } }, { refundPending: true, refundPartial: false }],
  ['스윕이 안 보는 환불인데 웹훅도 처리 중이라고 했다', { status: 'PARTIALLY_REFUNDED', refundedKRW: 50000, refundStatus: 'PENDING', lastRefundId: 'RF-1', lastRefundStatus: 'PENDING' }, { refundPending: true, refundPartial: false }],
  ['처리 중이라는 웹훅만 온 환불(다른 표시 없음)', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 100, refundedKRWTotal: 135000, lastRefundId: 'RF-1', lastRefundStatus: 'PENDING' }, { refundPending: true, refundPartial: false }],
  ['금액이 이상하고 아직 처리 중인 환불', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 100, lastRefundId: 'RF-1', lastRefundStatus: 'PENDING', refundRequest: { odd: true } }, { refundPending: true, refundPartial: false }],
  ['처리 중이라는 소식이 남아 있어도 끝난 것을 본 환불', { status: 'CANCELED', refundedAmount: 175000, lastRefundId: 'RF-1', lastRefundStatus: 'PENDING', refundRequest: { finalSeen: true } }, { refundPending: false, refundedAmount: 175000 }],
  ['관리자 일부 환불이 처리 중', { status: 'REFUNDED', refundedKRW: 50000, refundStatus: 'PENDING' }, { refundPending: true, refundPartial: false }],
  ['완료라고 왔지만 금액을 못 본 환불', { status: 'CANCELED', refundedAmount: 350000, refundStatus: 'COMPLETED', refundOpen: true, refundRequest: { finalSeen: false } }, { refundPending: true }],
  ['끝난 것은 봤고 메일만 남은 환불', { status: 'CANCELED', refundedAmount: 350000, refundStatus: 'COMPLETED', refundOpen: true, refundRequest: { finalSeen: true } }, { refundPending: false }],
  ['달러 기록이 없는 옛 전액 환불(원화가 1%보다 덜 모자람)', { status: 'REFUNDED', refundedKRWTotal: 347000, lastRefundId: 'RF-1' }, { refundPartial: false, refundedAmount: 347000 }],
  ['관리자가 99%만 환불하고 웹훅은 아직(원화만 적힘)', { status: 'REFUNDED', refundedKRW: 346500, refundStatus: 'COMPLETED', lastRefundId: 'RF-1' }, { refundPartial: true, refundedAmount: 346500 }],
  ['처리 중인 환불', { status: 'CANCELED', refundedAmount: 350000, refundStatus: 'PENDING', refundOpen: true }, { refundPending: true }],
  ['스윕이 안 보는 환불이 처리 중이었다가 웹훅이 끝을 알림', { status: 'REFUNDED', refundedUSDTotal: 259, refundStatus: 'PENDING', lastRefundId: 'RF-1' }, { refundPending: false }],
])('%s', async (_name, over, shown) => {
  state.rows = [{ id: 'B1', data: { bookingRef: 'B1', orderID: 'B1', productType: 'charter_transfer', tourDate: '2099-01-15', userEmail: 'b@example.com', uid: 'u', amountKRW: 350000, amountUSD: '259.00', ...over } }];
  let body = '';
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'unit.test' } } as never, { writeHead() {}, end(b: string) { body = b || ''; } } as never);
  expect(JSON.parse(body).data.bookings[0]).toMatchObject(shown);
});

/** 오두산이 쉬는 날 다른 길에 동의한 예약은 이름에 그 길이 붙는다 (2026-12-28 가상 폰 확인에서 나온 것). */
it.each<[string, Doc, string | null]>([
  ['그 날짜에 동의함', { tourDate: '2027-01-04', courseSwapAgreed: { id: 'majang', date: '2027-01-04' } }, 'Majang Lake instead of Odusan'],
  ['동의한 기록이 없음', { tourDate: '2027-01-04' }, null],
  ['다른 날짜의 동의', { tourDate: '2027-01-12', courseSwapAgreed: { id: 'majang', date: '2027-01-04' } }, null],
])('다른 길의 이름: %s', async (_name, over, label) => {
  state.rows = [{ id: 'B1', data: { bookingRef: 'B1', orderID: 'B1', status: 'CONFIRMED', productType: 'charter_dmz', userEmail: 'b@example.com', uid: 'u', amountKRW: 350000, amountUSD: '259.00', ...over } }];
  let body = '';
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'unit.test' } } as never, { writeHead() {}, end(b: string) { body = b || ''; } } as never);
  const { routeLabels } = JSON.parse(body).data.bookings[0];
  expect(routeLabels?.en || null).toBe(label);
  if (label) expect(Object.keys(routeLabels).sort()).toEqual(['en', 'ja', 'ko', 'zh']);
});

/** 닫힌 예약의 창에는 바우처 단추와 진행 단계가 없다. 바우처 API(api/voucher.js)와 같은 판정이다 (2026-12-26 폰 확인에서 나온 것). */
it.each<[string, Doc, boolean]>([
  ['보통 예약', { status: 'CONFIRMED' }, false],
  ['취소', { status: 'CANCELED' }, true],
  ['전액 환불', { status: 'REFUNDED', refundedUSDTotal: 259 }, true],
  ['환불 결과를 확인하는 중', { status: 'REFUND_UNKNOWN' }, true],
  ['취소를 처리하는 몇 초', { status: 'CANCELING' }, true],
  ['환불이 실패함', { status: 'REFUND_FAILED' }, true],
  ['취소를 눌러 두고 운영자 환불의 결과를 기다림', { status: 'CONFIRMED', cancelAskedMs: 1, manualRefundSent: '환불' }, true],
  ['일부만 환불(운행함)', { status: 'PARTIALLY_REFUNDED', refundedUSDTotal: 60 }, false],
  ['관리자가 일부만 환불(운행함)', { status: 'REFUNDED', refundedByAdminUid: 'a1', refundedKRW: 50000 }, false],
])('닫힌 예약인가: %s', async (_name, over, closed) => {
  const data = { bookingRef: 'B1', orderID: 'B1', productType: 'charter_transfer', tourDate: '2099-01-15', userEmail: 'b@example.com', uid: 'u', amountKRW: 350000, amountUSD: '259.00', ...over };
  state.rows = [{ id: 'B1', data }];
  let body = '';
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'unit.test' } } as never, { writeHead() {}, end(b: string) { body = b || ''; } } as never);
  expect(JSON.parse(body).data.bookings[0].closed).toBe(closed);

  state.voucher = data;
  const res = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() {} };
  await voucher({ method: 'GET', url: '/api/voucher?bookingID=B1', query: { bookingID: 'B1' }, headers: { host: 'unit.test' } } as never, res as never);
  expect(res.statusCode).toBe(closed ? 410 : 200);
});
