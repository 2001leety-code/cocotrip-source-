// 2026-12-23: 결제 버튼(PurchaseSection)은 상품 이름을 'ai-planner-full'(하이픈)로 보내고 예약에도 그대로 저장된다.
// 구매 기록·환불 회수·알림 판정이 'ai_planner'(밑줄)만 보면, 돈을 낸 손님에게 구매 기록이 안 생겨 맛집 지도가 안 열린다.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';
import { activateAiPlannerPurchase } from '../../api/_shared/ai-purchase-benefits.js';
import { isAiPlannerProduct } from '../../api/_shared/ai-planner-policy.js';
import { applyRefundEvent, decideRefundStatus } from '../../api/_shared/refund-ledger.js';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const ORDER = 'ORDER-NAME-1';
const UID = 'USER-NAME-1';
const CAPTURE = 'CAP-NAME-1';

// 화면이 실제로 보내는 값을 소스에서 읽는다 — 이름이 바뀌면 이 시험도 새 이름으로 돈다.
const buttonName = read('src/pages/PlannerPage/components/PurchaseSection.tsx').match(/<PayPalBookingButton\s+productType="([^"]+)"/)?.[1] || '';

// 처리기의 ensurePaidAiBenefits 본문만 꺼내, 바깥으로 나가는 것(DB 연결·쿠폰)을 넣어 준 값으로 돌린다.
type Benefits = (a: { ledger: Record<string, unknown>; orderID: string }) => Promise<{ ok: boolean; skipped?: boolean; reason?: string }>;
function benefits(db: unknown, captureStatus: string | null = 'PENDING'): Benefits {
  const src = read('api/booking-processor.js');
  const start = src.indexOf('async function ensurePaidAiBenefits(');
  const end = src.indexOf('\n}\n', start);
  if (start < 0 || end < 0) throw new Error('ensurePaidAiBenefits not found');
  const body = src.slice(start, end + 2).replace("await import('firebase-admin/firestore')", 'firestoreModule');
  return new Function('initAdminDb', 'firestoreModule', 'activateAiPlannerPurchase', 'isAiPlannerProduct', 'issuePurchaseCouponsForOrder', 'fetchAuthoritativeCaptureStatus', 'getPaypalAccessToken', 'resolveIsSandbox', `return (${body});`)(
    () => db, { FieldValue }, activateAiPlannerPurchase, isAiPlannerProduct, async () => ({ issued: 0 }), async (id: string) => (id === CAPTURE ? captureStatus : null), async () => ({}), () => false,
  ) as Benefits;
}

const seed = (productType: string) => ({
  [`bookings/${ORDER}`]: {
    orderID: ORDER, bookingRef: 'CT-NAME-1', uid: UID, captureID: CAPTURE, amountUSD: 9.9, amountKRW: 13365,
    currency: 'USD', paymentVerified: true, productType, paypalEnvironment: 'live', status: 'CONFIRMED',
  },
  [`users/${UID}`]: { aiFeaturesUnlocked: false, activeAiPlannerPurchaseCount: 0 },
});
const ledger = (productType: string) => ({ ok: true, uid: UID, amountUSD: 9.9, captureID: CAPTURE, productType, purchaseCouponsEnabled: false });

const refundOf = (db: unknown, usd: number, n = 1) => applyRefundEvent({
  db, FieldValue, eventId: `EV-${n}`, eventType: 'PAYMENT.CAPTURE.REFUNDED', refundId: `RF-${n}`,
  captureId: CAPTURE, refundedUSD: usd, refundedKRW: 0, webhookEnvironment: 'live', bookingsDocId: ORDER, bookingRef: 'CT-NAME-1',
} as never) as Promise<{ status?: string }>;

describe('유료 플래너 상품 이름 — 하이픈·밑줄 둘 다 같은 구매로 본다', () => {
  it('결제 버튼이 보내는 이름을 찾았다', () => {
    expect(isAiPlannerProduct(buttonName)).toBe(true);
  });

  for (const name of [...new Set([buttonName, 'ai-planner-full', 'ai_planner_full'])]) {
    it(`${name}: 결제하면 구매 기록이 생기고, 전액 환불하면 회수된다`, async () => {
      const db = createFakeFirestore(seed(name));
      const done = await benefits(db)({ ledger: ledger(name), orderID: ORDER });
      expect(done).toMatchObject({ ok: true });
      expect(done.skipped).toBeUndefined();
      expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toMatchObject({ status: 'active' });
      expect(db.__get(`users/${UID}`)).toMatchObject({ aiFeaturesUnlocked: true, activeAiPlannerPurchaseCount: 1 });

      const refund = await refundOf(db, 9.9);
      expect(refund.status).toBe('REFUNDED');
      expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toMatchObject({ status: 'refunded' });
      expect(db.__get(`users/${UID}`)).toMatchObject({ aiFeaturesUnlocked: false, activeAiPlannerPurchaseCount: 0 });
    });
  }

  it('차터·투어 결제에는 구매 기록을 만들지 않는다', async () => {
    const db = createFakeFirestore(seed('tour_gyeongbok'));
    expect(await benefits(db)({ ledger: ledger('tour_gyeongbok'), orderID: ORDER })).toEqual({ ok: true, skipped: true });
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toBeFalsy();
  });

  it('api 에서 밑줄 이름만 보는 정규식을 다시 쓰지 않는다', () => {
    const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : []));
    // booking-details.js 의 productCode() 는 하이픈을 밑줄로 바꾼 뒤 비교하므로 괜찮다.
    const raw = files('api').filter((f) => read(f).split('\n').some((l) => /\/\^ai_planner\S*\/\.test\(/.test(l) && !/productCode\(/.test(l)));
    expect(raw).toEqual([]);
  });
});

describe('PayPal 이 돈을 잡아 두면(정산 대기) 아직 혜택을 주지 않는다', () => {
  const held = () => {
    const base = seed(buttonName);
    return createFakeFirestore({ ...base, [`bookings/${ORDER}`]: { ...base[`bookings/${ORDER}`], paymentPending: true } });
  };
  const settle = (db: unknown, captureID: string) => activateAiPlannerPurchase({ db: db as never, FieldValue, uid: UID, orderID: ORDER, settledCaptureID: captureID });

  it('대기 중에는 구매 기록도 해금도 없다 — 처리는 실패가 아니라 건너뜀', async () => {
    const db = held();
    expect(await benefits(db)({ ledger: { ...ledger(buttonName), purchaseCouponsEnabled: true }, orderID: ORDER }))
      .toEqual({ ok: true, skipped: true, reason: 'payment-pending' });
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toBeFalsy();
    expect(db.__get(`users/${UID}`)).toMatchObject({ aiFeaturesUnlocked: false });
  });

  it.each(['COMPLETED', 'PARTIALLY_REFUNDED'])('완료 알림이 예약 저장보다 먼저 왔어도, 처리할 때 PayPal 이 %s 라고 하면(돈이 들어왔으면) 연다', async (status) => {
    const db = held();
    expect(await benefits(db, status)({ ledger: ledger(buttonName), orderID: ORDER })).toMatchObject({ ok: true, activation: { activated: true } });
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toMatchObject({ status: 'active' });
    expect(db.__get(`bookings/${ORDER}`)).toMatchObject({ paymentPending: false });
  });

  it('PayPal 에 물어보지 못하면 끝난 것으로 치지 않고 다시 시도하게 남긴다. 거절됐으면 주지 않는다', async () => {
    const db = held();
    expect(await benefits(db, null)({ ledger: ledger(buttonName), orderID: ORDER })).toEqual({ ok: false, reason: 'capture-status-unavailable' });
    for (const status of ['PENDING', 'DECLINED', 'FAILED', 'REFUNDED']) {
      expect(await benefits(db, status)({ ledger: ledger(buttonName), orderID: ORDER })).toMatchObject({ ok: true, skipped: true });
    }
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toBeFalsy();
  });

  it('다른 결제의 완료 알림으로는 열리지 않는다', async () => {
    const db = held();
    expect(await settle(db, 'CAP-OTHER')).toMatchObject({ activated: false, reason: 'payment-pending' });
    expect(db.__get(`bookings/${ORDER}`)).toMatchObject({ paymentPending: true });
  });

  it('그 결제가 완료되면 대기가 풀리고 구매가 한 번만 시작된다', async () => {
    const db = held();
    expect(await settle(db, CAPTURE)).toMatchObject({ activated: true });
    expect(await settle(db, CAPTURE)).toMatchObject({ alreadyActive: true });
    expect(db.__get(`bookings/${ORDER}`)).toMatchObject({ paymentPending: false });
    expect(db.__get(`users/${UID}`)).toMatchObject({ aiFeaturesUnlocked: true, activeAiPlannerPurchaseCount: 1 });
  });
});

describe('플래너 부분 환불 — PayPal 상태 조회가 실패해도 1센트까지 센다', () => {
  it('$9.90 중 $9.89 는 부분 환불 — 구매는 그대로, 나머지 1센트까지 돌려주면 회수', async () => {
    const db = createFakeFirestore({
      ...seed(buttonName),
      [`users/${UID}`]: { aiFeaturesUnlocked: true, activeAiPlannerPurchaseCount: 1 },
      [`users/${UID}/aiPlannerPurchases/${ORDER}`]: { orderID: ORDER, status: 'active' },
    });
    expect((await refundOf(db, 9.89, 1)).status).toBe('PARTIALLY_REFUNDED');
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toMatchObject({ status: 'active' });
    expect((await refundOf(db, 0.01, 2)).status).toBe('REFUNDED');
    expect(db.__get(`users/${UID}/aiPlannerPurchases/${ORDER}`)).toMatchObject({ status: 'refunded' });
  });

  it('PayPal 이 전액 환불이라고 알려 주면 그 말이 먼저다', () => {
    expect(decideRefundStatus({ cumulativeRefundedUSD: 9.89, originalUSD: 9.9, exactUSD: true, authoritativeCaptureStatus: 'REFUNDED' } as never)).toBe('REFUNDED');
  });
});
