/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러/Firestore 모킹 스캐폴딩. */
/**
 * F2 (2026-07-16) — cancelBooking 이 환불 **결과 미상**을 "환불 안 됨"으로 단정하던 버그.
 *
 * 이전 !ok 분기: best-effort `ref.update({status:'CONFIRMED', cancelClaimedAt: delete})`.
 *   문제 1) 타임아웃(PAYPAL_REFUND_TIMEOUT)·소켓단절(PAYPAL_NETWORK_ERROR)은 **결과 미상**이다
 *          — PayPal 이 환불을 처리했을 수 있다. 이를 CONFIRMED 로 되돌리면 사용자가 재시도 →
 *          멱등키 보존기간 밖이면 **이중환불**(직접 손실).
 *   문제 2) 무조건 update = webhook(PAYMENT.CAPTURE.REFUNDED, t≈3s)이 먼저 쓴 REFUNDED 를
 *          우리 복구(t≈21s)가 **덮어쓴다**. webhook 은 eventId 멱등 + 200 이라 재전송 없음 = 영구 clobber.
 *
 * fix: OUTCOME_UNKNOWN 은 REFUND_UNKNOWN + 텔레그램 알럿 + 202. 확정실패만 CONFIRMED 복구.
 *   두 경로 모두 **CAS**(status==='CANCELING' 일 때만 write) — webhook 이 이겼으면 건드리지 않는다.
 *
 * 행위 테스트 — 핸들러를 실행하고 stateful Firestore 모킹으로 CAS 를 실제로 흉내낸다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const authHolder: { r: any } = { r: { ok: true, email: 'cust@x.com', uid: 'u1', emailVerified: true } };
const refundHolder: { r: any; onCall?: () => void; lastArgs?: any } = { r: { ok: true, refund: { id: 'RF-1', status: 'COMPLETED' } } };
const alertSpy = vi.fn(async () => ({ ok: true }));
let bookingState: any;
let txUpdates: any[];
let plainUpdates: any[];

vi.mock('../../api/_shared/user-auth.js', () => ({ verifyUserToken: async () => authHolder.r }));
vi.mock('../../api/_shared/paypal-refund.js', () => ({
  refundPaypalCapture: async (args: any) => { refundHolder.lastArgs = args; if (refundHolder.onCall) refundHolder.onCall(); return refundHolder.r; },
}));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: (...a: any[]) => alertSpy(...a) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/operator-alerts.js', () => ({ notifyOperator: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_send-email.js', () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/manual-payment-emails.js', () => ({ buildManualPaymentEmail: () => ({ subject: '', html: '', text: '' }) }));
vi.mock('../../api/_shared/pricing.js', () => ({ productDisplayLabel: (x: string) => x }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'TS', delete: () => 'DEL', increment: (n: number) => ({ inc: n }) } }));

function makeDb() {
  const bookingsDoc = {
    get: async () => ({ exists: true, data: () => ({ ...bookingState }) }),
    update: async (patch: any) => { plainUpdates.push(patch); Object.assign(bookingState, patch); },
  };
  return {
    collection: (name: string) => ({
      doc: () => (name === 'users'
        ? { get: async () => ({ exists: true, data: () => ({ tier: 'Bronze' }) }) }
        : bookingsDoc),
    }),
    runTransaction: async (fn: any) => fn({
      get: async () => ({ exists: true, data: () => ({ ...bookingState }) }),
      update: (_ref: any, patch: any) => { txUpdates.push(patch); Object.assign(bookingState, patch); },
    }),
  };
}
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => makeDb() }));

const { default: handler } = await import('../../api/cancelBooking.js');
const { asGuestSees } = await import('../../api/_shared/refund-request.js') as any;

function mockRes() {
  const out = { statusCode: 0, body: '' };
  return { out, writeHead(c: number) { out.statusCode = c; }, end(b?: string) { out.body = b || ''; } };
}
async function cancel() {
  const res = mockRes();
  await handler({ method: 'POST', url: '/api/cancelBooking', headers: { host: 'unit.test', authorization: 'Bearer t' }, body: { bookingID: 'CT-1', reason: 'change of plans' } } as any, res as any);
  return { ...res.out, json: res.out.body ? JSON.parse(res.out.body) : null };
}

// 2026-10-23: cancelBooking 환불 환경 = resolveIsSandbox(). 이 파일은 live 배포(isSandbox:false)를 고정한다.
const savedEnv = { VERCEL_ENV: process.env.VERCEL_ENV, PAYPAL_ENV: process.env.PAYPAL_ENV };
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

beforeEach(() => {
  process.env.VERCEL_ENV = 'production';
  delete process.env.PAYPAL_ENV;
  authHolder.r = { ok: true, email: 'cust@x.com', uid: 'u1', emailVerified: true };
  refundHolder.r = { ok: true, refund: { id: 'RF-1', status: 'COMPLETED' } };
  refundHolder.onCall = undefined;
  refundHolder.lastArgs = undefined;
  alertSpy.mockClear();
  txUpdates = []; plainUpdates = [];
  // 100% 환불 창(먼 미래 tourDate). captureID 존재. AI 플래너 아님.
  bookingState = {
    userEmail: 'cust@x.com', status: 'CONFIRMED', captureID: 'CAP-1',
    productType: 'airport-pickup', tourDate: '2099-12-31', tourTime: '10:00',
    amountUSD: '100.00', amountKRW: 143000, currency: 'USD',
  };
});

describe('F2 — 미상 결과는 CONFIRMED 로 단정하지 않는다', () => {
  it('PAYPAL_REFUND_TIMEOUT → status REFUND_UNKNOWN (CONFIRMED 아님) + 스윕에 맡김 + 202', async () => {
    refundHolder.r = { ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502 };
    const r = await cancel();
    expect(bookingState.status).toBe('REFUND_UNKNOWN');            // ★ 뮤테이션 실증
    expect(txUpdates.some((u) => u.status === 'CONFIRMED')).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();                       // 2026-12-25: 스윕이 먼저 PayPal 에 묻는다
    expect(bookingState).toMatchObject({ refundOpen: true, refundRequest: { key: 'CT-1', captureID: 'CAP-1', refundUSD: null } });
    expect(r.statusCode).toBe(202);
    expect(r.json.code).toBe('REFUND_PENDING_VERIFICATION');
  });

  it('PAYPAL_NETWORK_ERROR(미상) → REFUND_UNKNOWN + 스윕에 맡김 + 202', async () => {
    refundHolder.r = { ok: false, code: 'PAYPAL_NETWORK_ERROR', error: 'ECONNRESET', status: 502 };
    const r = await cancel();
    expect(bookingState.status).toBe('REFUND_UNKNOWN');
    expect(alertSpy).not.toHaveBeenCalled();
    expect(r.statusCode).toBe(202);
  });

  it('PAYPAL_REFUND_FAILED(확정 실패) → CONFIRMED 복구(재시도 허용), 알럿 없음, 502', async () => {
    refundHolder.r = { ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'declined', status: 502 };
    const r = await cancel();
    expect(bookingState.status).toBe('CONFIRMED');                 // ★ 오격리 방지
    expect(alertSpy).not.toHaveBeenCalled();
    expect(r.statusCode).toBe(502);
  });

  it('🔴 PayPal 5xx·읽을 수 없는 답(outcomeUnknown)도 CONFIRMED 로 되돌리지 않는다 — 손님이 다시 취소할 수 없다', async () => {
    refundHolder.r = { ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'HTTP 503', status: 502, outcomeUnknown: true };
    const r = await cancel();
    expect(bookingState.status).toBe('REFUND_UNKNOWN');
    expect(r.statusCode).toBe(202);
    expect((await cancel()).statusCode).toBe(409);
  });

  it('REFUND_REQUEST_INVALID(F5, 송신 전) → CONFIRMED 복구, REFUND_UNKNOWN 아님', async () => {
    refundHolder.r = { ok: false, code: 'REFUND_REQUEST_INVALID', error: 'no money moved', status: 500 };
    const r = await cancel();
    expect(bookingState.status).toBe('CONFIRMED');                 // ★ F5→F2 인터락 증명
    expect(alertSpy).not.toHaveBeenCalled();
    expect(r.statusCode).toBe(500);
  });

  it('🔴 webhook 이 먼저 REFUNDED 를 썼으면 미상 복구가 덮지 않는다 (CAS)', async () => {
    // refund 호출 도중 webhook 이 t≈3s 에 REFUNDED 를 씀 (CANCELING 선점 이후).
    refundHolder.r = { ok: false, code: 'PAYPAL_REFUND_TIMEOUT', error: 'timed out', status: 502 };
    refundHolder.onCall = () => { bookingState.status = 'REFUNDED'; };
    await cancel();
    expect(bookingState.status).toBe('REFUNDED');                  // ★ CAS 뮤테이션 실증: 덮어쓰지 않음
    expect(txUpdates.some((u) => u.status === 'REFUND_UNKNOWN')).toBe(false);
  });

  it('성공(COMPLETED) → CANCELED 확정 (회귀 없음)', async () => {
    const r = await cancel();
    expect(bookingState.status).toBe('CANCELED');
    expect(r.statusCode).toBe(200);
  });

  // F3c-lite (옵션 B, 2026-07-16): PENDING 은 종단 유지(CANCELED) + 관측 알럿.
  //   비종단 REFUND_PENDING 상태로 바꾸는 strict 버전은 eCheck 가 API 에서 영구 PENDING 으로 남으면
  //   정상 경로가 퇴행하는 리스크 → 샌드박스 실측 전엔 관측만. FAILED 뒤집힘은 F4 webhook 이 치유.
  it('운영자가 먼저 보낸 환불의 결과를 모르면 손님 취소로 또 환불하지 않는다', async () => {
    bookingState.manualRefundSent = '환불 50,000원';
    const r = await cancel();
    expect(r.statusCode).toBe(202);
    expect(refundHolder.lastArgs).toBeUndefined();
    expect(bookingState).toMatchObject({ status: 'CONFIRMED', cancelAskedMs: expect.any(Number), cancelAskedReason: 'change of plans' });
    expect(asGuestSees(bookingState).status).toBe('REFUND_UNKNOWN'); // 손님 화면은 처리 중, 취소 단추가 다시 나오지 않는다
    expect(asGuestSees({ ...bookingState, manualRefundSent: undefined }).status).toBe('REFUND_UNKNOWN'); // 운영자 환불이 거절돼도 사흘은 기다린다
    expect(asGuestSees({ status: 'CONFIRMED', cancelAskedMs: Date.now() - 4 * 86_400_000 }).status).toBe('CONFIRMED'); // 그 뒤에는 손님이 다시 누를 수 있다
    expect(JSON.stringify(alertSpy.mock.calls)).toContain('먼저 보낸 환불이 있어 멈췄어요');
  });

  it.each([['금액이 적힌', { value: '100.00', currency_code: 'USD' }], ['금액이 빠진', undefined]])('끝났다는 소식이 먼저 왔으면 늦게 온 "처리 중" 답(%s)이 되돌리지 않는다', async (_name, amount) => {
    refundHolder.r = { ok: true, pending: true, final: false, refund: { id: 'RF-1', status: 'PENDING', amount } };
    refundHolder.onCall = () => { Object.assign(bookingState, { status: 'REFUNDED', lastRefundId: 'RF-1', lastRefundStatus: 'COMPLETED', refundedUSD: 100 }); };
    const r = await cancel();
    expect(r.json.data.refundPending).toBe(false);
    expect(bookingState).toMatchObject({ status: 'CANCELED', refundStatus: 'COMPLETED', 'refundRequest.finalSeen': true });
  });

  it('성공이지만 PENDING(eCheck) → CANCELED 유지 + 끝날 때까지 열어 둠', async () => {
    refundHolder.r = { ok: true, final: false, pending: true, refund: { id: 'RF-1', status: 'PENDING' } };
    const r = await cancel();
    expect(r.statusCode).toBe(200);
    expect(bookingState.status).toBe('CANCELED');          // 옵션 B: 종단 유지
    expect(bookingState.refundStatus).toBe('PENDING');     // 기록은 남음
    expect(alertSpy).not.toHaveBeenCalled();               // 2026-12-25: 끝났는지는 refund-settle-sweep 이 본다
    await vi.waitFor(() => expect(plainUpdates.at(-1)).toMatchObject({ refundOpen: true }));
  });
});

// 2026-10-21 (review item C): strict full-refund proof — only a receipt that proves a FULL refund of this capture.
describe('cancelBooking — strict full-refund proof on the bookings update', () => {
  const receipt = (value: string, status = 'COMPLETED', extra: Record<string, unknown> = {}) => ({
    ok: true, final: status === 'COMPLETED', ...(status === 'PENDING' ? { pending: true } : {}), httpStatus: 201,
    refund: { id: 'RF-1', status, amount: { value, currency_code: 'USD' } }, ...extra,
  });

  it('receipt amount equal to the booking ⇒ fullRefundProof written (cancel-api, live); refund asked for a receipt', async () => {
    refundHolder.r = receipt('100.00');
    const r = await cancel();
    expect(r.statusCode).toBe(200);
    expect(refundHolder.lastArgs).toMatchObject({ captureID: 'CAP-1', idempotencyKey: 'CT-1', receipt: true, isSandbox: false });
    expect(txUpdates.find((u) => u.status === 'CANCELED').status).toBe('CANCELED');
    expect(txUpdates.find((u) => u.status === 'CANCELED').fullRefundProof).toMatchObject({
      captureID: 'CAP-1', currency: 'USD', amountMinor: 10000, refundIDs: ['RF-1'], source: 'cancel-api', environment: 'live',
    });
  });

  it('영수증 금액이 예약 금액과 다르면 "취소·환불 완료"가 아니다 ⇒ 202, 증명 없음, 다시 보내지 않음', async () => {
    refundHolder.r = receipt('50.00');
    const r = await cancel();
    expect(r.statusCode).toBe(202);
    expect(bookingState.status).toBe('REFUND_UNKNOWN');
    expect(bookingState['refundRequest.noResend']).toBe(true);
    expect(plainUpdates).toEqual([]);
    expect(txUpdates.some((u) => u.status === 'CANCELED')).toBe(false);
  });

  it('PayPal 이 거절했는데 그사이 웹훅이 REFUNDED 로 적었으면 "취소 실패"라고 하지 않는다 ⇒ 202', async () => {
    refundHolder.r = { ok: false, code: 'PAYPAL_REFUND_FAILED', error: 'already refunded', status: 422 };
    refundHolder.onCall = () => { bookingState.status = 'REFUNDED'; };
    const r = await cancel();
    refundHolder.onCall = undefined;
    expect(r.statusCode).toBe(202);
    expect(bookingState.status).toBe('REFUNDED');
  });

  it('pending refund ⇒ no proof', async () => {
    refundHolder.r = receipt('100.00', 'PENDING');
    const r = await cancel();
    expect(r.statusCode).toBe(200);
    expect(txUpdates.find((u) => u.status === 'CANCELED')).not.toHaveProperty('fullRefundProof');
  });

  it('an existing proof is kept and refund ids are unioned', async () => {
    bookingState.fullRefundProof = { captureID: 'CAP-1', currency: 'USD', amountMinor: 10000, refundIDs: ['OLD-1'], source: 'webhook-authoritative', environment: 'live', provenAtMs: 1 };
    refundHolder.r = receipt('100.00');
    await cancel();
    expect(txUpdates.find((u) => u.status === 'CANCELED').fullRefundProof).toMatchObject({ source: 'webhook-authoritative', provenAtMs: 1, refundIDs: ['OLD-1', 'RF-1'] });
  });
});

// F7/F8 보호조치 (2026-07-16): cart 자식 예약(parentOrderID 보유)은 형제와 captureID 를 공유하므로
//   여기서 개별 환불하면 refundRatio=1.0 → refundUSD=null → capture **전액환불**(카트 전체)이 된다.
//   현재는 child doc 에 userEmail 이 없어 위 소유자 가드(403)가 우연히 막고 있지만, 그건 설계가 아니라
//   필드 누락 사고다. "카트가 My Bookings 에 안 떠요" 를 고치려 userEmail 한 줄만 추가하면 이 전액환불
//   경로가 무장된다. parentOrderID 를 명시적으로 거부해 그 사고를 원천 차단한다(capture 단위 환불 원장은 P1 밖).
describe('F7/F8 보호조치 — cart 자식(parentOrderID)은 개별 환불 거부', () => {
  it('parentOrderID 보유 booking → 409 CART_CHILD_REFUND_UNSUPPORTED, PayPal 미터치', async () => {
    bookingState.parentOrderID = 'CART-PARENT-1';
    const r = await cancel();
    expect(r.statusCode).toBe(409);
    expect(r.json.code).toBe('CART_CHILD_REFUND_UNSUPPORTED');
    expect(bookingState.status).toBe('CONFIRMED');   // 상태 미변경
  });
});
