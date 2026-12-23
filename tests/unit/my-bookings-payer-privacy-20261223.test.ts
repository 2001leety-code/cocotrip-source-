/**
 * 내 예약 목록 — 결제자 메일로 찾은 예약 중 다른 회원의 것은 보이지 않는다 (2026-12-23).
 * 회원 A 가 B 의 PayPal 로 결제하고 B 가 나중에 그 메일로 가입하면, B 의 목록에 A 의 픽업 주소·항공편이 떴다.
 * 실제 Firestore 없음.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = Record<string, unknown>;
const state = vi.hoisted(() => ({ byUser: [] as Array<{ id: string; data: Record<string, unknown> }>, byPayer: [] as Array<{ id: string; data: Record<string, unknown> }> }));

vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => ({ ok: true, email: 'b@example.com', uid: 'uid-b', emailVerified: true }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/owned-cart-bookings.js', async (original) => ({ ...(await original() as object), loadOwnedCartBookings: async () => [] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: () => ({
      where: (field: string) => {
        const rows = field === 'userEmail' ? state.byUser : state.byPayer;
        const get = async () => ({ docs: rows.map((r) => ({ id: r.id, data: () => r.data })) });
        return { orderBy: () => ({ limit: () => ({ get }) }), limit: () => ({ get }) };
      },
      doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
    }),
    getAll: async (...refs: unknown[]) => refs.map(() => ({ exists: false, data: () => undefined })),
  }),
}));

const { default: handler } = await import('../../api/my-bookings.js');
const { payerMaySeeBooking } = await import('../../api/_shared/booking-access.js');

const booking = (over: Doc = {}): Doc => ({
  bookingRef: 'CT-1', orderID: 'O-1', status: 'CONFIRMED', productType: 'charter_transfer', tourDate: '2099-01-15', payerEmail: 'b@example.com',
  userEmail: '', uid: null, pickupLocation: 'SECRET Hotel 123', dropoffLocation: 'SECRET House 9', airport: { flightNumber: 'KE085' }, ...over,
});

async function list() {
  const out = { status: 0, body: '' };
  await handler({ method: 'GET', url: '/api/my-bookings', headers: { host: 'unit.test' } } as never,
    { writeHead(s: number) { out.status = s; }, end(b: string) { out.body = b || ''; } } as never);
  expect(out.status).toBe(200);
  return { text: out.body, ids: JSON.parse(out.body).data.bookings.map((b: { id: string }) => b.id) as string[] };
}

beforeEach(() => { state.byUser = []; state.byPayer = []; });

describe('GET /api/my-bookings — 결제자 메일만 같은 예약', () => {
  it.each<[string, Doc]>([
    ['다른 회원(메일 있음)', { userEmail: 'a@example.com', uid: 'uid-a' }],
    ['다른 회원(uid 칸이 없던 때의 예약)', { userEmail: 'a@example.com', uid: undefined }],
    ['다른 회원(전화로 가입해 메일 없음)', { userEmail: '', uid: 'uid-a' }],
  ])('%s의 예약은 목록에도 응답 어디에도 없다', async (_name, over) => {
    state.byPayer = [{ id: 'A1', data: booking(over) }];
    const r = await list();
    expect(r.ids).toEqual([]);
    expect(r.text).not.toMatch(/SECRET|KE085/);
  });

  it.each<[string, Doc]>([
    ['로그인 없이 결제한 예약', {}],
    ['같은 계정이 전화로 가입해 결제한 예약', { uid: 'uid-b' }],
    ['대문자·빈칸이 섞여 저장된 옛 예약', { userEmail: ' B@Example.com ', uid: undefined }],
    ['내가 로그인한 채 다른 메일을 적고 결제한 AI 플랜', { userEmail: 'typed@example.com', uid: 'uid-b' }],
    ['같은 메일로 다시 가입한 회원의 예전 예약', { userEmail: 'b@example.com', uid: 'uid-b-before' }],
  ])('%s은 전처럼 보인다', async (_name, over) => {
    state.byPayer = [{ id: 'B1', data: booking(over) }];
    expect((await list()).ids).toEqual(['B1']);
  });

  it('내 메일로 찾은 예약과 겹치면 한 번만, 다른 회원의 예약만 빠진다', async () => {
    const mine = { id: 'B1', data: booking({ userEmail: 'b@example.com', uid: 'uid-b' }) };
    state.byUser = [mine];
    state.byPayer = [mine, { id: 'A1', data: booking({ userEmail: 'a@example.com', uid: 'uid-a' }) }, { id: 'G1', data: booking() }];
    expect((await list()).ids).toEqual(['B1', 'G1']);
  });
});

describe('payerMaySeeBooking', () => {
  it('빈 값으로는 열리지 않는다', () => {
    expect(payerMaySeeBooking(null, { email: 'b@example.com', uid: 'uid-b' })).toBe(false);
    expect(payerMaySeeBooking({ userEmail: '', payerEmail: '' }, { email: '', uid: '' })).toBe(false);
    expect(payerMaySeeBooking({ uid: 'uid-a', payerEmail: 'b@example.com' })).toBe(false);
    expect(payerMaySeeBooking({ payerEmail: 'b@example.com', parentOrderID: 'P' }, { email: 'b@example.com', uid: 'uid-b' })).toBe(false);
  });
});
