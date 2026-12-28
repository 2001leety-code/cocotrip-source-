/**
 * cart-capture 단위 테스트 — captureCartOrder 순수 코어 (PR2d, money-critical).
 * (1) 라인 child booking/fan-out 빌더 (2) 핸들러 머니 안전 가드(source).
 *
 * ⚠️ 캡처 금액 검증은 구 verifyCartCaptureAmount(float 비교, currency 미검증)에서
 *    _shared/paypal-capture-verify.js(정수 minor + currency + status + cardinality)로 이전됨.
 *    검증기 자체 테스트 = tests/unit/paypal-capture-verify.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCartChildBookings, cartLineUsdAmounts } from '../../api/_shared/cart-capture.js';
import { acquirePaymentAttempt } from '../../api/_shared/payment-fulfillment-recovery.js';

const captureSrc = readFileSync(resolve(process.cwd(), 'api/captureCartOrder.js'), 'utf8');

type Doc = Record<string, unknown>;
type Ref = { __path: string };
/** In-memory Firestore — transaction writes are staged and committed when the callback resolves (serial only). */
function memoryDb() {
  const store = new Map<string, Doc>();
  const read = (path: string) => {
    const data = store.get(path);
    return { exists: !!data, data: () => (data ? structuredClone(data) : undefined) };
  };
  const db = {
    store,
    transactions: 0,
    collection: (name: string) => ({ doc: (id: string): Ref => ({ __path: `${name}/${id}` }) }),
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      db.transactions += 1;
      const staged: Array<() => void> = [];
      const result = await fn({
        get: async (ref: Ref) => read(ref.__path),
        set: (ref: Ref, data: Doc, opts?: { merge?: boolean }) => {
          staged.push(() => { store.set(ref.__path, opts && opts.merge ? { ...(store.get(ref.__path) || {}), ...data } : { ...data }); });
        },
      });
      staged.forEach((commit) => commit());
      return result;
    },
  };
  return db;
}
const cartAttempt = (db: ReturnType<typeof memoryDb>, orderID: string) => acquirePaymentAttempt({
  db, orderID, flow: 'cart', environment: 'live', requestKey: `${orderID}-cart-cap`, intent: { version: 1, body: { lineCount: 2 } }, product: 'cart',
});

describe('buildCartChildBookings — 라인 child + fan-out', () => {
  const snapshot = {
    usdRate: 1400, totalKRW: 280000, usdAmount: '200.00',
    lines: [
      { lineId: 'L0', productType: 'charter_seoul_city', amountKRW: 140000, booking: { productType: 'charter_seoul_city', passengers: 2, dateStart: '2026-07-01', pickupLocation: '명동', vehicleType: 'staria', memo: 'x' } },
      { lineId: 'L1', productType: 'charter_busan', amountKRW: 140000, booking: { productType: 'charter_busan', passengers: 3, dateStart: '2026-07-03' } },
    ],
  };
  it('childOrderID = orderID__lineId (부모 doc 충돌 회피 = batch-fanout 결함#1)', () => {
    const out = buildCartChildBookings('ORD9', snapshot, {});
    expect(out.map(c => c.childOrderID)).toEqual(['ORD9__L0', 'ORD9__L1']);
    expect(out.map(c => c.retryDocId)).toEqual(['ORD9__L0', 'ORD9__L1']);
  });
  it('amountKRW = 스냅샷 authoritative (고정 1400 기준)', () => {
    const out = buildCartChildBookings('ORD9', snapshot, {});
    expect(out[0].amountKRW).toBe(140000);
    expect(out[0].bookingDoc.amountKRW).toBe(140000);
    expect(out[0].bookingDoc.amountUSD).toBe('100.00');
    expect(out[0].processorPayload.amount).toBe('100.00');
  });
  it('payload/bookingDoc = 부모·라인 식별 + fulfillment', () => {
    const out = buildCartChildBookings('ORD9', snapshot, { payerEmail: 'a@b.c', captureID: 'CAP1' });
    expect(out[0].processorPayload.orderID).toBe('ORD9__L0');
    expect(out[0].processorPayload.bookingRef).toBe('ORD9__L0');
    expect(out[0].processorPayload.tourDate).toBe('2026-07-01');
    expect(out[0].processorPayload.paxCount).toBe(2);
    expect(out[0].bookingDoc.parentOrderID).toBe('ORD9');
    expect(out[0].bookingDoc.captureID).toBe('CAP1');
    expect(out[0].bookingDoc.pickupLocation).toBe('명동');
  });
  it('오두산이 쉬는 날 다른 길에 동의한 줄만 동의 기록이 예약에 남는다', () => {
    const line = (dateStart: string, courseSwap?: string) => ({ lineId: 'L0', productType: 'charter_dmz', amountKRW: 280000, booking: { productType: 'charter_dmz', passengers: 2, dateStart, courseSwap } });
    const saved = (l: ReturnType<typeof line>) => buildCartChildBookings('ORD9', { ...snapshot, lines: [l] }, {})[0].bookingDoc as Record<string, unknown>;
    expect(saved(line('2027-01-04', 'majang')).courseSwapAgreed).toEqual({ id: 'majang', date: '2027-01-04' });
    expect(saved(line('2027-01-04'))).not.toHaveProperty('courseSwapAgreed');
    expect(saved(line('2027-01-05', 'majang'))).not.toHaveProperty('courseSwapAgreed');
  });
  it('손님 언어 — 아는 네 가지만 예약 문서와 처리기 값에, 더럽혀진 기록 값은 열쇠째 없음', () => {
    for (const language of ['ko', 'en', 'ja', 'zh']) for (const c of buildCartChildBookings('ORD9', { ...snapshot, language }, {})) {
      expect([c.bookingDoc.language, c.processorPayload.language]).toEqual([language, language]);
    }
    for (const language of [undefined, null, '', 'fr', 'KO', '__proto__', 1, {}, ['ko']]) for (const c of buildCartChildBookings('ORD9', { ...snapshot, language } as never, {})) {
      expect(c.bookingDoc).not.toHaveProperty('language');
      expect(c.processorPayload).not.toHaveProperty('language');
    }
  });
  it('픽업 칸 링크·길이 막기(운영자 결정 C) — 예약 문서와 처리기 값 둘 다, 스냅샷은 그대로', () => {
    const raw = '명동 https://evil.example/pay www.evil.example ' + 'a'.repeat(300);
    const snap = { ...snapshot, lines: [{ ...snapshot.lines[0], booking: { ...snapshot.lines[0].booking, pickupLocation: raw } }, snapshot.lines[1]] };
    const out = buildCartChildBookings('ORD9', snap, {});
    for (const v of [out[0].bookingDoc.pickupLocation, out[0].processorPayload.pickupLocation]) {
      expect(v).not.toMatch(/https?:|www\./i);
      expect(v.startsWith('명동 ')).toBe(true);
      expect(Array.from(v).length).toBeLessThanOrEqual(200);
    }
    expect(snap.lines[0].booking.pickupLocation).toBe(raw);
    expect(out[1].bookingDoc.pickupLocation).toBe('');
  });
  it('빈/무효 입력 = []', () => {
    expect(buildCartChildBookings('', snapshot, {})).toEqual([]);
    expect(buildCartChildBookings('ORD9', null, {})).toEqual([]);
    expect(buildCartChildBookings('ORD9', { lines: 'x' }, {})).toEqual([]);
  });
  it('이전 주문의 홀수 센트도 부모 금액과 정확히 일치한다', () => {
    const amounts = cartLineUsdAmounts({ ...snapshot, usdAmount: '200.01' });
    expect(amounts).toEqual(['100.01', '100.00']);
  });
  it('저장된 라인 금액이 부모와 다르거나 일부만 있으면 거절한다', () => {
    expect(() => cartLineUsdAmounts({ ...snapshot, lines: snapshot.lines.map(line => ({ ...line, amountUSD: '99.00' })) })).toThrow('INVALID_CART_AMOUNTS');
    expect(() => cartLineUsdAmounts({ ...snapshot, lines: [{ ...snapshot.lines[0], amountUSD: '100.00' }, snapshot.lines[1]] })).toThrow('INVALID_CART_AMOUNTS');
  });
});

describe('captureCartOrder 핸들러 — 머니 안전 가드 (source)', () => {
  it('FEATURE_CART flag-gated', () => {
    expect(captureSrc).toMatch(/featureEnabled\(process\.env\.FEATURE_CART\)/);
  });
  it('v1 쿠폰 거부 (global-promo cap PR#434 이슈 회피)', () => {
    expect(captureSrc).toMatch(/CART_PROMO_UNSUPPORTED/);
    expect(captureSrc).toMatch(/body\.promoCode\s*\|\|\s*body\.couponDocId/);
  });
  // 2026-10-10: used_paypal_orders 트랜잭션 락은 인라인 runTransaction 에서 공유 헬퍼
  //   acquirePaymentAttempt 로 이동했다. 핸들러 배선은 여기서, 락 동작은 아래 describe 에서 고정한다.
  it('used_paypal_orders 트랜잭션 락 (이중청구 차단) — 공유 acquirePaymentAttempt 경유', () => {
    expect(captureSrc).toMatch(/import\s*\{[^}]*\bacquirePaymentAttempt\b[^}]*\}\s*from\s*'\.\/_shared\/payment-fulfillment-recovery\.js'/);
    const acquireCall = captureSrc.indexOf('acquirePaymentAttempt({');
    const captureCall = captureSrc.indexOf('/capture`');
    expect(acquireCall).toBeGreaterThan(-1);
    expect(captureCall).toBeGreaterThan(acquireCall); // 락 획득이 PayPal capture POST 보다 먼저
    expect(captureSrc.slice(acquireCall, captureCall)).toMatch(/flow:\s*'cart'/);
    expect(captureSrc).toMatch(/acquired\.kind === 'duplicate'[\s\S]*?DUPLICATE_ORDER/);
  });
  it('capture 무결성 검증 — 스냅샷 기준 amount(정수 minor) + currency + status', () => {
    expect(captureSrc).toMatch(/toMinorUnits\(snapshot\.usdAmount/);
    expect(captureSrc).toMatch(/verifyCaptureIntegrity\(/);
    expect(captureSrc).toMatch(/expectedCurrency:\s*'USD'/);
  });
  it('불일치 = 예약 미확정 + durable 격리 + 202 (구: alert 후 CONFIRMED 강행)', () => {
    expect(captureSrc).toMatch(/if\s*\(!verdict\.ok\)/);
    expect(captureSrc).toMatch(/recordPaymentReview/);
    expect(captureSrc).toMatch(/buildPaymentReviewResponse/);
    expect(captureSrc).toMatch(/writeHead\(202/);
    // 불일치 분기는 batch(CONFIRMED)/fan-out 호출부 이전에 return 해야 함.
    // (import 줄이 아니라 실제 호출부 기준 — indexOf('triggerBookingProcessor') 는 import 에 먼저 걸림.)
    const mismatchIdx = captureSrc.indexOf('if (!verdict.ok)');
    const confirmIdx = captureSrc.indexOf("status: 'CONFIRMED'");
    const fanoutCallIdx = captureSrc.indexOf('triggerBookingProcessor({');
    expect(mismatchIdx).toBeGreaterThan(-1);
    expect(confirmIdx).toBeGreaterThan(-1);
    expect(fanoutCallIdx).toBeGreaterThan(-1);
    expect(mismatchIdx).toBeLessThan(confirmIdx);
    expect(mismatchIdx).toBeLessThan(fanoutCallIdx);
    // 불일치 분기 안에서 먼저 응답을 끝내고 빠져나감.
    expect(captureSrc.slice(mismatchIdx, confirmIdx)).toMatch(/return res\.end/);
  });
  it('구 float 비교(verifyCartCaptureAmount) 미사용 — 정수 minor 로 대체', () => {
    expect(captureSrc).not.toMatch(/verifyCartCaptureAmount/);
  });
  it('라인별 fan-out (retryDocId=childOrderID, PR2a 활용)', () => {
    expect(captureSrc).toMatch(/triggerBookingProcessor/);
    expect(captureSrc).toMatch(/retryDocId:\s*child\.retryDocId/);
  });
  it('자동환불 없음 (capture 후 롤백 금지 + promo 거부=환불경로 없음)', () => {
    expect(captureSrc).not.toMatch(/refundPaypalCapture/);
  });
});

// 실제 동시 경합의 원자성은 Firestore 트랜잭션이 보장한다(이 mock 은 직렬 실행만 모델링).
describe('acquirePaymentAttempt — cart 주문 락 동작 (used_paypal_orders)', () => {
  it('락 획득은 트랜잭션 안에서 일어나고, 같은 주문의 다음 요청은 claim 하지 못한다 (capture 1회)', async () => {
    const db = memoryDb();
    const first = await cartAttempt(db, 'CART-1');
    const second = await cartAttempt(db, 'CART-1');
    expect(first.kind).toBe('claimed');
    expect(second.kind).toBe('in_progress');
    expect(db.transactions).toBe(2);
    expect(db.store.get('used_paypal_orders/CART-1')).toMatchObject({ flow: 'cart', status: 'pending', captureState: 'none' });
  });

  it('완료된 주문은 finalized 로 재생만 하고 다시 claim 하지 않는다', async () => {
    const db = memoryDb();
    db.store.set('used_paypal_orders/CART-2', { flow: 'cart', environment: 'live', intent: { body: {} }, finalized: true, finalResponse: { status: 200 } });
    expect((await cartAttempt(db, 'CART-2')).kind).toBe('finalized');
  });

  it('레거시 captured 락(intent 없음)은 duplicate → 핸들러 DUPLICATE_ORDER', async () => {
    const db = memoryDb();
    db.store.set('used_paypal_orders/CART-3', { status: 'captured', createdAtMs: 1 });
    expect((await cartAttempt(db, 'CART-3')).kind).toBe('duplicate');
  });

  it('단건 흐름이 잡은 같은 주문 ID 는 cart 로 claim 하지 못한다 (cross_flow)', async () => {
    const db = memoryDb();
    db.store.set('used_paypal_orders/CART-4', { flow: 'single', environment: 'live', intent: { body: {} }, claimUntil: 0 });
    expect((await cartAttempt(db, 'CART-4')).kind).toBe('cross_flow');
  });
});
