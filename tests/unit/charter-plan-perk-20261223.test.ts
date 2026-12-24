/**
 * 차터 예약 = AI 플래너 무료 이용권(최대 5일, 예약마다 한 번) — 2026-12-23.
 * 잠그는 것: 대상 상품 · 결제 증거 · 본인 확인(다른 회원·확인 안 된 이메일) · 비회원/장바구니/QR · 두 번 발급 없음 · 취소·환불 뒤 회수.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { loadSupportManual, MANUAL_HANDOFF } from '../../api/_shared/support-manual.js';
import { getTourProductType } from '../../src/data/tours';
import { isPerkEligibleBooking, syncCharterPlanPerks } from '../../api/_shared/charter-plan-perk.js';
import {
  CHARTER_PLAN_PERK_FROM_MS, CHARTER_PLAN_PERK_MAX_DAYS, CHARTER_PLAN_PERK_VALID_MS, charterPlanPerkBookingState, charterPlanPerkCopy, isCharterPlanPerkProduct,
} from '../../api/_shared/charter-plan-perk-policy.js';

const NOW = CHARTER_PLAN_PERK_FROM_MS + 10 * 24 * 3600 * 1000;
const EMAIL = 'guest@example.test';
const member = { uid: 'member-a', email: EMAIL, emailVerified: true };
const paid = (extra: Record<string, unknown> = {}) => ({
  uid: 'member-a', userEmail: EMAIL, productType: 'charter_seoul_city', status: 'CONFIRMED', captureID: 'CAP1', paymentVerified: true,
  paypalEnvironment: 'live', createdAt: NOW - 1000, ...extra,
});

function makeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const db = createFakeFirestore(seed);
  return Object.assign(db, { getAll: (...refs: { get: () => Promise<unknown> }[]) => Promise.all(refs.map((r) => r.get())) });
}
const couponsOf = (db: ReturnType<typeof makeDb>, uid = 'member-a') => Object.entries(db.__dump() as Record<string, Record<string, unknown>>)
  .filter(([path]) => path.startsWith(`users/${uid}/coupons/`)).map(([, data]) => data);

afterEach(() => { vi.unstubAllEnvs(); });

describe('대상 상품', () => {
  it.each(['charter_seoul_city', 'charter_transfer', 'charter_multiday', 'charter_custom_estimate', 'charter-dmz', 'combo_airport_nami', 'tour_hourly'])('%s = 준다', (p) => {
    expect(isCharterPlanPerkProduct(p)).toBe(true);
  });
  it.each(['airport_seoul_central', 'concert_van_return', 'kpop_shuttle_oneway', 'tour_seoul_night', 'ai-planner-full', '', null, undefined, 42])('%s = 안 준다', (p) => {
    expect(isCharterPlanPerkProduct(p)).toBe(false);
  });
});

describe('받을 수 있는 예약', () => {
  it.each([
    ['결제가 확인된 예약', {}, true],
    ['Firestore 시각', { createdAt: { toMillis: () => NOW } }, true],
    ['QR 입금 확인', { paymentVerified: undefined, paymentStatus: 'manual_confirmed' }, true],
    ['일부 환불', { status: 'PARTIALLY_REFUNDED' }, true],
    ['결제 증거 없음', { paymentVerified: false }, false],
    ['취소 처리 중', { status: 'CANCELING' }, false],
    ['취소됨', { status: 'CANCELED' }, false],
    ['환불됨', { status: 'REFUNDED' }, false],
    ['환불 대기', { status: 'REFUND_PENDING' }, false],
    ['시작 전에 만든 예약', { createdAt: CHARTER_PLAN_PERK_FROM_MS - 1 }, false],
    ['만든 때를 모름', { createdAt: undefined }, false],
    ['이미 준 예약', { charterPlanCoupon: { uid: 'x' } }, false],
    ['운영자 무료 우회', { paymentMethod: 'admin-bypass' }, false],
  ])('%s', (_name, extra, expected) => {
    expect(isPerkEligibleBooking('ORDER1', paid(extra as Record<string, unknown>))).toBe(expected);
  });
  it('시험 결제 예약은 실서비스에서만 막는다', () => {
    const sandbox = paid({ paypalEnvironment: 'sandbox' });
    expect(isPerkEligibleBooking('ORDER1', sandbox)).toBe(true);
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(isPerkEligibleBooking('ORDER1', sandbox)).toBe(false);
  });
});

describe('넣기', () => {
  it('회원 예약 → 최대 5일·1년짜리 무료 쿠폰 한 장, 예약에 표시', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid() });
    expect(await syncCharterPlanPerks(db, member, NOW)).toMatchObject({ issued: 1, revoked: 0, passes: [{ maxDays: 5, expiresAt: NOW + CHARTER_PLAN_PERK_VALID_MS }] });
    expect(couponsOf(db)).toEqual([expect.objectContaining({
      type: 'free', value: 100, productScope: 'ai-plan', maxDays: 5, isUsed: false, expiresAt: NOW + CHARTER_PLAN_PERK_VALID_MS,
      source: 'charter-booking', sourceOrderID: 'ORDER1', code: expect.stringMatching(/^CHARTER-AIPLAN-[A-Z2-9]{8}$/),
    })]);
    expect(db.__get('bookings/ORDER1')).toMatchObject({ status: 'CONFIRMED', charterPlanCoupon: { uid: 'member-a', couponId: 'charter-plan-ORDER1' } });
  });
  it('여러 번·동시에 불러도 한 장, 예약이 둘이면 두 장', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid(), 'bookings/ORDER2': paid({ productType: 'charter_multiday' }) });
    await Promise.all([syncCharterPlanPerks(db, member, NOW), syncCharterPlanPerks(db, member, NOW)]);
    await syncCharterPlanPerks(db, member, NOW + 1);
    expect(couponsOf(db).map((c) => c.sourceOrderID).sort()).toEqual(['ORDER1', 'ORDER2']);
  });
  it('비회원 PayPal 결제 → 결제한 PayPal 이메일로 로그인하면 받는다(대문자로 온 주소는 소문자 사본으로, 사본이 생기기 전 예약은 원문을 견줘 찾는다)', async () => {
    const lower = makeDb({ 'bookings/ORDER1': paid({ uid: null, userEmail: '', payerEmail: EMAIL }) });
    expect((await syncCharterPlanPerks(lower, member, NOW)).issued).toBe(1);
    const saved = makeDb({ 'bookings/ORDER1': paid({ uid: null, userEmail: '', payerEmail: 'Guest@Example.test', payerMatchEmail: EMAIL }) });
    expect((await syncCharterPlanPerks(saved, member, NOW)).issued).toBe(1);
    const upper = makeDb({ 'bookings/ORDER1': paid({ uid: null, userEmail: '', payerEmail: 'Guest@Example.test', bookerEmail: 'other@example.test' }) });
    expect((await syncCharterPlanPerks(upper, member, NOW)).issued).toBe(1);
  });
  it('소문자 사본이 없는 예약은 다른 손님 예약이 1,000건 넘게 먼저 쌓여 있어도 찾는다', async () => {
    const others = Object.fromEntries(Array.from({ length: 1005 }, (_, i) => [`bookings/A${i}`, paid({ uid: null, userEmail: '', payerEmail: `Guest${i}@example.test`, createdAt: NOW - 5000 + i })]));
    const db = makeDb({ ...others, 'bookings/ZLAST': paid({ uid: null, userEmail: '', payerEmail: 'Guest@Example.test', createdAt: NOW }) });
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(1);
    expect(db.__get('bookings/ZLAST').charterPlanCoupon).toMatchObject({ uid: member.uid });
  });
  it('남이 예약자·화면 이메일 칸에 내 주소를 적은 비회원 결제로는 못 받고, 돈을 낸 사람이 받는다', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid({ uid: null, userEmail: EMAIL, bookerEmail: EMAIL, payerEmail: 'payer@example.test' }) });
    expect(await syncCharterPlanPerks(db, member, NOW)).toEqual({ issued: 0, revoked: 0, passes: [], used: [] });
    expect(couponsOf(db)).toEqual([]);
    expect((await syncCharterPlanPerks(db, { uid: 'payer', email: 'payer@example.test', emailVerified: true }, NOW)).issued).toBe(1);
  });
  it('QR 입금 예약(PayPal 이메일 없음) → 예약할 때 적은 이메일', async () => {
    const db = makeDb({ 'bookings/QR1': { ...paid({ uid: undefined, paymentStatus: 'manual_confirmed' }), paymentVerified: undefined } });
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(1);
  });
  it('확인되지 않은 이메일·다른 회원의 예약으로는 못 받는다', async () => {
    const guest = makeDb({ 'bookings/ORDER1': paid({ uid: null, payerEmail: EMAIL }) });
    expect((await syncCharterPlanPerks(guest, { ...member, emailVerified: false }, NOW)).issued).toBe(0);
    const other = makeDb({ 'bookings/ORDER1': paid({ uid: 'member-b' }) });
    expect((await syncCharterPlanPerks(other, member, NOW)).issued).toBe(0);
  });
  it('같은 이메일을 쓰는 두 계정이 같은 비회원 예약을 동시에 찾아도 한 장', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid({ uid: null, payerEmail: EMAIL }) });
    await Promise.all([
      syncCharterPlanPerks(db, member, NOW),
      syncCharterPlanPerks(db, { ...member, uid: 'member-b' }, NOW),
    ]);
    expect([...couponsOf(db), ...couponsOf(db, 'member-b')]).toHaveLength(1);
  });
  it('비회원 장바구니 = 차터 줄만, 회원이 낸 장바구니는 이메일로 못 받는다', async () => {
    const child = (lineId: string, productType: string) => ({ ...paid({ uid: undefined, userEmail: undefined, productType }), parentOrderID: 'CART1', lineId });
    const seed = (ownerUid: string | null) => ({
      'carts/CART1': { payerEmail: EMAIL, payerMatchEmail: EMAIL, createdAt: NOW },
      'cart_orders/CART1': { ownerUid, status: 'captured', lines: [{ lineId: 'L0' }, { lineId: 'L1' }] },
      'bookings/CART1__L0': child('L0', 'charter_dmz'), 'bookings/CART1__L1': child('L1', 'airport_seoul_central'),
    });
    const guest = makeDb(seed(null));
    await syncCharterPlanPerks(guest, member, NOW);
    expect(couponsOf(guest).map((c) => c.sourceOrderID)).toEqual(['CART1__L0']);
    for (const extra of [{ payerMatchEmail: EMAIL }, {}]) { // 사본이 있는 기록 · 사본 칸이 배포되기 전 기록
      const upper = makeDb({ ...seed(null), 'carts/CART1': { payerEmail: 'Guest@Example.test', createdAt: NOW, ...extra } });
      expect((await syncCharterPlanPerks(upper, member, NOW)).issued).toBe(1);
    }
    const owned = makeDb(seed('member-b'));
    expect((await syncCharterPlanPerks(owned, member, NOW)).issued).toBe(0);
  });
  it('장바구니 조회가 실패하면 일반 예약의 이용권은 넣고, 보여 줄 것이 없으면 없다고 하지 않고 실패로 알린다', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid(), 'carts/CART1': { payerEmail: EMAIL } });
    db.getAll = () => Promise.reject(new Error('synthetic'));
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(1);
    const cartOnly = makeDb({ 'carts/CART1': { payerEmail: EMAIL, payerMatchEmail: EMAIL } });
    cartOnly.getAll = () => Promise.reject(new Error('synthetic'));
    await expect(syncCharterPlanPerks(cartOnly, member, NOW)).rejects.toThrow('synthetic');
  });
});

it('QR 예약: 시행 전에 예약하고 시행 뒤에 입금이 확인된 것은 안 준다(예약 번호의 날짜로 본다)', () => {
  const qr = paid({ paymentVerified: undefined, paymentStatus: 'manual_confirmed' });
  expect(isPerkEligibleBooking('CT-20261222-417', qr)).toBe(false);
  expect(isPerkEligibleBooking('CT-20261223-417', qr)).toBe(true);
  expect(isPerkEligibleBooking('PAYPALTX1', { ...qr, bookingRef: 'CT-20261222-417' })).toBe(false); // 거래 번호로 맞춘 QR 예약
});

describe('PayPal 이 정산을 보류한 결제', () => {
  const settled = (extra = {}) => ({ eventType: 'PAYMENT.CAPTURE.COMPLETED', status: 'processed', paypalEnvironment: 'live', detail: { paypalTxId: 'CAP1' }, ...extra });
  it('단품: 보류 중에는 안 주고, 정산 웹훅이 온 뒤에 준다', async () => {
    const db = makeDb({ 'bookings/ORDER1': paid({ paymentPending: true }) });
    expect(await syncCharterPlanPerks(db, member, NOW)).toEqual({ issued: 0, revoked: 0, passes: [], used: [] });
    db.__set('paypal_webhook_log/E1', settled());
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(1);
  });
  it.each([
    ['다른 결제의 알림', { detail: { paypalTxId: 'CAP2' } }],
    ['시험 환경의 알림', { paypalEnvironment: 'sandbox' }],
    ['서명이 확인 안 된 알림', { status: 'verify_failed', paypalEnvironment: 'unverified' }],
    ['환불 알림', { eventType: 'PAYMENT.CAPTURE.REFUNDED' }],
  ])('%s 은 정산으로 보지 않는다', async (_name, extra) => {
    const db = makeDb({ 'bookings/ORDER1': paid({ paymentPending: true }), 'paypal_webhook_log/E1': settled(extra) });
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(0);
  });
  it('장바구니: 줄 예약에 보류 표시가 없어도 결제 시도 기록으로 알고, 정산 뒤에 준다', async () => {
    const db = makeDb({
      'carts/CART1': { payerEmail: EMAIL, payerMatchEmail: EMAIL }, 'cart_orders/CART1': { ownerUid: null, status: 'captured', lines: [{ lineId: 'L0' }] },
      'bookings/CART1__L0': { ...paid({ uid: undefined, userEmail: undefined }), parentOrderID: 'CART1', lineId: 'L0' },
      'used_paypal_orders/CART1': { captureVerified: { captureID: 'CAP1', pending: true } },
    });
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(0);
    db.__set('paypal_webhook_log/E1', settled({ status: 'unmatched' })); // 장바구니 정산 알림은 부모 예약이 없어 이렇게 남는다
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(1);
  });
});

describe('장바구니 환불', () => {
  const line = (n: number, extra = {}) => ({ ...paid({ uid: undefined, userEmail: undefined }), parentOrderID: 'CART1', lineId: `L${n}`, captureID: 'CAP1', ...extra });
  const seed = () => makeDb({
    'carts/CART1': { payerEmail: EMAIL, payerMatchEmail: EMAIL }, 'cart_orders/CART1': { ownerUid: null, status: 'captured', lines: [{ lineId: 'L0' }, { lineId: 'L1' }] },
    'bookings/CART1__L0': line(0), 'bookings/CART1__L1': line(1), 'used_paypal_orders/CART1': { captureVerified: { captureID: 'CAP1', amountMinor: 50000 } },
  });
  const refund = (usd: number, extra = {}) => ({ eventType: 'PAYMENT.CAPTURE.REFUNDED', status: 'ambiguous', paypalEnvironment: 'live', detail: { captureId: 'CAP1', refundedUSD: usd }, ...extra });
  it('전부 돌려준 장바구니는 예약 상태가 그대로여도 안 쓴 이용권을 거둔다(나눠 돌려준 것도 더한다)', async () => {
    const db = seed();
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(2);
    db.__set('paypal_webhook_log/R1', refund(200));
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(2); // 일부 = 어느 줄인지 모른다
    db.__set('paypal_webhook_log/R2', refund(300, { paypalEnvironment: 'sandbox' }));
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(2);
    db.__set('paypal_webhook_log/R3', refund(300));
    expect(await syncCharterPlanPerks(db, member, NOW)).toMatchObject({ revoked: 2, passes: [], used: [] });
    expect(await syncCharterPlanPerks(db, member, NOW)).toMatchObject({ issued: 0, passes: [], used: [] });
  });
  it('이미 전부 돌려준 장바구니에는 새로 주지 않는다', async () => {
    const db = seed();
    db.__set('paypal_webhook_log/R1', refund(500));
    expect((await syncCharterPlanPerks(db, member, NOW)).issued).toBe(0);
  });
});

describe('조회 색인', () => {
  it('쿠폰은 색인이 묶음 조회 전용인 source 로 찾지 않고, 쿠폰 조회가 실패하면 이용권은 넣되 확인 실패로 알린다', async () => {
    const overrides = JSON.parse(readFileSync(resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')).fieldOverrides as { collectionGroup: string; fieldPath: string }[];
    const source = readFileSync(resolve(process.cwd(), 'api/_shared/charter-plan-perk.js'), 'utf8');
    for (const o of overrides.filter((x) => x.collectionGroup === 'coupons')) expect(source).not.toContain(`where('${o.fieldPath}'`);
    const db = makeDb({ 'bookings/ORDER1': paid() });
    const run = db.collection.bind(db);
    db.collection = ((name: string) => {
      const col = run(name);
      if (name !== 'users') return col;
      return { ...col, doc: (id: string) => { const d = col.doc(id); return { ...d, collection: (sub: string) => ({ ...d.collection(sub), where: () => ({ get: () => Promise.reject(new Error('FAILED_PRECONDITION')) }) }) }; } };
    }) as typeof db.collection;
    await expect(syncCharterPlanPerks(db, member, NOW)).rejects.toThrow('FAILED_PRECONDITION');
    expect(couponsOf(db)).toHaveLength(1);
  });
});

describe('취소·환불', () => {
  const issued = async (extra = {}) => {
    const db = makeDb({ 'bookings/ORDER1': paid() });
    await syncCharterPlanPerks(db, member, NOW);
    db.__patch('bookings/ORDER1', extra);
    return db;
  };
  it('취소·환불된 예약의 안 쓴 이용권을 회수하고, 예약이 살아나면 되돌린다', async () => {
    const db = await issued({ status: 'REFUNDED' });
    expect(await syncCharterPlanPerks(db, member, NOW)).toEqual({ issued: 0, revoked: 1, passes: [], used: [] });
    expect(couponsOf(db)[0]).toMatchObject({ isRevoked: true });
    db.__patch('bookings/ORDER1', { status: 'CONFIRMED' });
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(1);
    expect(couponsOf(db)[0]).toMatchObject({ isRevoked: false });
  });
  it.each(['CANCELING', 'REFUND_UNKNOWN', 'REFUND_PENDING', 'REFUND_FAILED'])('처리 중(%s)에는 쓸 수 있는 것처럼 보이지 않고, 다시 확정되면 되살아난다', async (status) => {
    const db = await issued({ status });
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toEqual([]);
    expect(couponsOf(db)[0].isRevoked).toBe(true);
    db.__patch('bookings/ORDER1', { status: 'CONFIRMED' });
    expect((await syncCharterPlanPerks(db, member, NOW)).passes).toHaveLength(1);
  });
  it('이미 쓴 이용권은 건드리지 않는다', async () => {
    const used = await issued({ status: 'CANCELED' });
    used.__patch('users/member-a/coupons/charter-plan-ORDER1', { isUsed: true });
    await syncCharterPlanPerks(used, member, NOW);
    expect(couponsOf(used)[0].isRevoked).toBeUndefined();
  });
  it.each([1, 31, 60 * 24 * 30])('쓴 지 %i분 된 이용권도 이미 썼다고 알린다', async (minutes) => {
    const db = await issued();
    db.__patch('users/member-a/coupons/charter-plan-ORDER1', { code: 'X', isUsed: true, usedAt: new Date(NOW - minutes * 60_000).toISOString() });
    expect(await syncCharterPlanPerks(db, member, NOW)).toMatchObject({ passes: [], used: ['X'] });
  });
  it('운영자가 따로 회수한 이용권은 예약이 살아 있어도 되돌리지 않는다', async () => {
    const db = await issued();
    db.__patch('users/member-a/coupons/charter-plan-ORDER1', { isRevoked: true });
    await syncCharterPlanPerks(db, member, NOW);
    expect(couponsOf(db)[0].isRevoked).toBe(true);
  });
  it.each([
    [null, 'ended'], [{ status: 'CONFIRMED', canceledAt: 1 }, 'ended'], [{ status: 'CANCELLED' }, 'ended'],
    [{ status: 'CANCELING' }, 'unsure'], [{ status: 'REFUND_FAILED' }, 'unsure'], [{}, 'unsure'], [{ status: 'COMPLETED' }, 'live'],
  ])('예약 상태 %j = %s', (booking, state) => { expect(charterPlanPerkBookingState(booking)).toBe(state); });
});

describe('손님 글', () => {
  it('네 언어 모두 같은 칸이 있고, 5일·1년 조건이 적혀 있다', () => {
    const keys = Object.keys(charterPlanPerkCopy('en'));
    for (const lang of ['en', 'ko', 'ja', 'zh']) {
      const copy = charterPlanPerkCopy(lang) as Record<string, string>;
      expect(Object.keys(copy)).toEqual(keys);
      expect(Object.values(copy).every((v) => v.length > 0 && !/[!！]/.test(v))).toBe(true);
      for (const key of ['offer', 'terms', 'planner', 'wallet']) expect(copy[key]).toContain('5');
      expect(copy.terms).toMatch(/1 ?(year|년|年)/);
    }
    expect(charterPlanPerkCopy('fr')).toBe(charterPlanPerkCopy('en'));
    expect(charterPlanPerkCopy('constructor')).toBe(charterPlanPerkCopy('en'));
  });
  it('챗봇과 답장 초안의 PLAN-3 은 실제 대상·일수·시작일과 같다', () => {
    const entry = loadSupportManual().find((item: { id: string }) => item.id === 'PLAN-3') as Record<string, string>;
    const from = new Date(CHARTER_PLAN_PERK_FROM_MS + 9 * 3600 * 1000).toISOString().slice(0, 10);
    for (const lang of ['en', 'ko', 'ja', 'zh']) {
      expect(entry[lang]).toContain(String(CHARTER_PLAN_PERK_MAX_DAYS));
      expect(entry[lang]).toContain(from);
      expect(entry[lang]).toContain('PayPal');
    }
    // 2026-12-24 Astra: QR 비회원은 예약할 때 적은 이메일(ownsBooking), 일부 환불 예약은 이용권이 살아 있다(CHARTER_PLAN_PERK_LIVE).
    const words: Record<string, [string, string, string]> = {
      en: ['for a QR transfer, the email you entered for the booking', 'fully refunded', 'A partial refund does not affect the pass'],
      ko: ['QR 송금은 예약할 때 적은 이메일', '전액 환불', '일부만 환불된 예약의 이용권은 그대로'],
      ja: ['QR送金の場合はご予約時に入力したメールアドレス', '全額返金', '一部返金の場合、利用券はそのまま'],
      zh: ['QR转账请使用预订时填写的邮箱', '全额退款', '仅部分退款时，使用券仍可使用'],
    };
    for (const [lang, [qr, full, partial]] of Object.entries(words)) {
      expect(entry[lang]).toContain(qr);
      for (const text of [entry[lang], charterPlanPerkCopy(lang).terms]) { expect(text).toContain(full); expect(text).toContain(partial); }
    }
    expect(entry.en).toContain('charter or private day tour');
    expect(isCharterPlanPerkProduct(getTourProductType('tour-seoul-city'))).toBe(true);
    expect(entry.en).toContain('It does not come with an airport transfer on its own, the Seoul Night Tour or the Concert Private Van');
    for (const code of ['airport_icn', getTourProductType('tour-seoul-night'), 'concert_van_return']) expect(isCharterPlanPerkProduct(code)).toBe(false);
    expect(MANUAL_HANDOFF.join('\n')).not.toContain('trip planner is free');
  });
});
