/**
 * 내 예약 목록 — 결제자 메일로 찾은 예약 중 다른 회원의 것은 보이지 않는다 (2026-12-23).
 * 회원 A 가 B 의 PayPal 로 결제하고 B 가 나중에 그 메일로 가입하면, B 의 목록에 A 의 픽업 주소·항공편이 떴다.
 * 실제 Firestore 없음.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = Record<string, unknown>;
const state = vi.hoisted(() => ({ db: null as unknown, auth: {} as Record<string, unknown>, byUid: [] as Array<{ id: string; data: Record<string, unknown> }>, byUser: [] as Array<{ id: string; data: Record<string, unknown> }>, byPayer: [] as Array<{ id: string; data: Record<string, unknown> }> }));

vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => state.auth }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../api/_shared/owned-cart-bookings.js', async (original) => ({ ...(await original() as object), loadOwnedCartBookings: async () => [] }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => state.db || ({
    collection: () => ({
      where: (field: string) => {
        const rows = field === 'userEmail' ? state.byUser : field === 'uid' ? state.byUid : state.byPayer;
        const get = async () => ({ docs: rows.map((r) => ({ id: r.id, data: () => r.data })) });
        return { orderBy: () => ({ limit: () => ({ get }) }), limit: () => ({ get }) };
      },
      doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
    }),
    getAll: async (...refs: unknown[]) => refs.map(() => ({ exists: false, data: () => undefined })),
  }),
}));

const { default: handler } = await import('../../api/my-bookings.js');
const { emailRanges, isMemberBooking } = await import('../../api/_shared/booking-access.js');

const { createFakeFirestore } = await import('../helpers/fake-firestore.js');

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

const VERIFIED = { ok: true, email: 'b@example.com', uid: 'uid-b', emailVerified: true };
beforeEach(() => { state.db = null; state.auth = VERIFIED; state.byUser = []; state.byPayer = []; state.byUid = []; });

describe('GET /api/my-bookings — 결제자 메일만 같은 예약', () => {
  it.each<[string, Doc]>([
    ['다른 회원(메일 있음)', { userEmail: 'a@example.com', uid: 'uid-a' }],
    ['다른 회원(uid 칸이 없던 때의 예약)', { userEmail: 'a@example.com', uid: undefined }],
    ['다른 회원(전화로 가입해 메일 없음)', { userEmail: '', uid: 'uid-a' }],
    ['로그인 없이 다른 사람이 예약하고 내 PayPal 로 결제', { bookerEmail: 'a@example.com' }],
    ['다른 회원이 결제 칸에 내 메일을 적음', { userEmail: 'b@example.com', uid: 'uid-a' }],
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

describe('GET /api/my-bookings — 회원 번호와 확인된 메일', () => {
  it('전화로 가입해 다른 메일의 PayPal 로 결제한 회원은 회원 번호로 찾는다', async () => {
    state.byUid = [{ id: 'P1', data: booking({ uid: 'uid-b', payerEmail: 'spouse@example.com' }) }];
    expect((await list()).ids).toEqual(['P1']);
  });

  it('메일이 확인 안 된 로그인(LINE 등): 같은 주소를 적었어도 남의 예약은 어느 조회로도 안 보이고, 회원 번호가 같은 예약만 보인다', async () => {
    state.auth = { ...VERIFIED, emailVerified: false };
    state.byUser = [{ id: 'A1', data: booking({ userEmail: 'b@example.com', uid: 'uid-a' }) }];
    state.byPayer = [{ id: 'G1', data: booking() }];
    state.byUid = [{ id: 'B1', data: booking({ userEmail: 'b@example.com', uid: 'uid-b', pickupLocation: '', dropoffLocation: '', airport: null }) }];
    const r = await list();
    expect(r.ids).toEqual(['B1']);
    expect(r.text).not.toMatch(/SECRET|KE085/);
  });
});

describe('PayPal 이 준 메일의 대문자 위치', () => {
  const ask = async (email: string, over: Doc) => {
    state.auth = { ...VERIFIED, email };
    const near = `${email.slice(0, 3)}x-other@example.com`;
    state.db = createFakeFirestore({ 'bookings/B1': booking(over), 'bookings/A1': booking({ payerEmail: near }), 'bookings/A2': booking({ userEmail: near }) });
    return (await list()).ids;
  };
  it.each([
    ['johnsmith@gmail.com', 'JohnSmith@Gmail.com'],
    ['johnsmith@gmail.com', 'jOHNsmith@gMAIL.com'],
    ['john.smith99@gmail.com', 'JOHN.smith99@GMail.com'],
    ['b2@example.com', 'B2@eXample.com'],
    ['johnsmith@gmail.com', ' JohnSmith@Gmail.com '],
    ['johnsmith@gmail.com', '   johnsmith@gmail.com'],
    ['johnsmith@gmail.com', '\u3000JohnSmith@gmail.com\u3000'],
    ['johnsmith@gmail.com', '\u00a0johnsmith@gmail.com'],
    ['johnsmith@gmail.com', '\ufeffjohnsmith@gmail.com\u00a0'],
    ['johnsmith@gmail.com', '\t JohnSmith@gmail.com'],
    ['johnsmith@gmail.com', 'johnsmith@gmail.com'],
  ])('%s 로 가입한 손님이 %s 로 결제한 예약을 찾고, 앞 글자만 같은 남의 예약은 안 보인다', async (email, stored) => {
    expect(await ask(email, { payerEmail: stored })).toEqual(['B1']);
    expect(await ask(email, { userEmail: stored })).toEqual(['B1']); // 회원 번호를 저장하기 전의 예약
  });
  it('같은 머리글자의 결제자가 아주 많아도 빠뜨리지 않는다', async () => {
    state.auth = { ...VERIFIED, email: 'johnzz@gmail.com' };
    const crowd = Object.fromEntries(Array.from({ length: 650 }, (_, i) => [`bookings/A${1000 + i}`, booking({ payerEmail: `john${i}@x.com` })]));
    state.db = createFakeFirestore({ ...crowd, 'bookings/Z1': booking({ payerEmail: 'johnZZ@gmail.com' }) });
    expect((await list()).ids).toEqual(['Z1']);
  });
  it('글자가 똑같은 예약도 50건 제한·저장 시각 칸이 없다는 이유로 빠지지 않는다', async () => {
    state.auth = VERIFIED;
    const mine = (n: number, over: Doc) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`bookings/${over.payerEmail ? 'P' : 'U'}${100 + i}`, booking(over)]));
    state.db = createFakeFirestore({ ...mine(60, { uid: 'uid-b', payerEmail: 'spouse@example.com' }) });
    expect((await list()).ids).toHaveLength(60);
    state.db = createFakeFirestore({ ...mine(60, { payerEmail: 'b@example.com' }), ...mine(60, { userEmail: 'b@example.com', payerEmail: '', uid: null }) });
    expect(new Set((await list()).ids).size).toBe(120);
  });
  it('빈칸으로 시작하는 남의 메일은 읽어도 보이지 않는다', async () => {
    state.auth = { ...VERIFIED, email: 'johnsmith@gmail.com' };
    state.db = createFakeFirestore(Object.fromEntries(['\u3000other@gmail.com', ' other@gmail.com', 'john smith@gmail.com', '\u00a0johnsmith@gmail.co'].map((payerEmail, i) => [`bookings/A${i}`, booking({ payerEmail })])));
    const r = await list();
    expect(r.ids).toEqual([]);
    expect(r.text).not.toMatch(/SECRET|KE085/);
  });
  it('메일이 확인 안 됐으면 못 찾는다', async () => {
    state.auth = { ...VERIFIED, email: 'johnsmith@gmail.com', emailVerified: false };
    state.db = createFakeFirestore({ 'bookings/B1': booking({ payerEmail: 'JohnSmith@Gmail.com' }) });
    expect((await list()).ids).toEqual([]);
  });
});

// 취소·변경 API(resolveBookingAccess)와 바우처도 같은 함수를 쓴다.
describe('isMemberBooking / maySeeBooking', () => {
  const me = { email: 'b@example.com', uid: 'uid-b', emailVerified: true };
  it('회원 번호가 있으면 번호만 본다. 번호 없는 옛 예약은 확인된 메일이 같을 때만', () => {
    expect(isMemberBooking({ userEmail: 'b@example.com', uid: 'uid-a' }, me)).toBe(false);
    expect(isMemberBooking({ userEmail: 'typed@example.com', uid: 'uid-b' }, me)).toBe(true);
    const old = { userEmail: ' B@Example.com ' };
    expect(isMemberBooking(old, me)).toBe(true);
    expect(isMemberBooking(old, { ...me, emailVerified: false })).toBe(false);
    expect(isMemberBooking(old, { email: me.email, uid: me.uid })).toBe(false);
  });
  it('로그인 없이 결제한 예약은 PayPal 이 알려 준 결제자 메일이 확인된 메일과 같으면 본인', () => {
    expect(isMemberBooking({ payerEmail: 'B@Example.com' }, me)).toBe(true);
    expect(isMemberBooking({ payerEmail: 'b@example.com' }, { ...me, emailVerified: false })).toBe(false);
    expect(isMemberBooking({ uid: 'uid-a', payerEmail: 'b@example.com' }, me)).toBe(false);
    expect(isMemberBooking({ userEmail: 'other@example.com', payerEmail: 'b@example.com' }, me)).toBe(false);
  });
  it('예약자와 결제자의 메일이 다르면 어느 쪽 계정에도 자동으로 열지 않는다(관리 링크·문의로)', () => {
    const b = { bookerEmail: 'Booker@example.com ', payerEmail: 'b@example.com' };
    expect(isMemberBooking(b, me)).toBe(false);
    expect(isMemberBooking(b, { ...me, email: 'booker@example.com' })).toBe(false);
    expect(isMemberBooking({ ...b, bookerEmail: ' B@example.com' }, me)).toBe(true);
    expect(isMemberBooking({ bookerEmail: '', payerEmail: 'b@example.com' }, me)).toBe(true);
    // 셋 중 하나라도 다르면 닫는다 — 어느 칸이 내 메일이든 같다.
    expect(isMemberBooking({ customerEmail: 'b@example.com', payerEmail: 'x@example.com' }, me)).toBe(false);
    expect(isMemberBooking({ customerEmail: 'x@example.com', payerEmail: 'b@example.com' }, me)).toBe(false);
    expect(isMemberBooking({ customerEmail: 'b@example.com', bookerEmail: 'x@example.com', payerEmail: 'b@example.com' }, me)).toBe(false);
    expect(isMemberBooking({ customerEmail: 'b@example.com' }, me)).toBe(false);
    expect(isMemberBooking({ customerEmail: 'B@example.com', bookerEmail: 'b@example.com ', payerEmail: 'b@example.com' }, me)).toBe(true);
  });
  it('대문자 위치가 달라도 본인이다', () => {
    for (const stored of ['b@example.com', 'B@Example.com', ' B@EXAMPLE.COM ', 'b@eXample.Com']) {
      expect(isMemberBooking({ payerEmail: stored }, me)).toBe(true);
      expect(isMemberBooking({ userEmail: stored }, me)).toBe(true);
    }
  });
  it('결제자 메일만 같은 장바구니 자식·빈 값으로는 열리지 않는다', () => {
    expect(isMemberBooking({ payerEmail: 'b@example.com', parentOrderID: 'P' }, me)).toBe(false);
    for (const who of [undefined, {}, { email: '', uid: '', emailVerified: true }]) {
      expect(isMemberBooking({ userEmail: '', payerEmail: '' }, who)).toBe(false);
      expect(isMemberBooking(null, who)).toBe(false);
    }
  });
  it('찾는 구간은 많아야 10개', () => {
    expect(emailRanges(' John@Example.com')).toHaveLength(10);
    expect(emailRanges('b2@x.com').map(([from]: string[]) => from)).toEqual(['b2@', 'B2@', '\t', '\u0080']);
    expect(emailRanges('')).toEqual([]);
  });
});
