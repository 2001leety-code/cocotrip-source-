// 2026-12-23: 결제 버튼(PurchaseSection)은 상품 이름을 'ai-planner-full'(하이픈)로 보내고 예약에도 그대로 저장된다.
// 구매 기록·환불 회수·알림 판정이 'ai_planner'(밑줄)만 보면, 돈을 낸 손님에게 구매 기록이 안 생겨 맛집 지도가 안 열린다.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFakeFirestore, FieldValue } from '../helpers/fake-firestore.js';
import { activateAiPlannerPurchase } from '../../api/_shared/ai-purchase-benefits.js';
import { isAiPlannerProduct } from '../../api/_shared/ai-planner-policy.js';
import { applyRefundEvent } from '../../api/_shared/refund-ledger.js';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const ORDER = 'ORDER-NAME-1';
const UID = 'USER-NAME-1';
const CAPTURE = 'CAP-NAME-1';

// 화면이 실제로 보내는 값을 소스에서 읽는다 — 이름이 바뀌면 이 시험도 새 이름으로 돈다.
const buttonName = read('src/pages/PlannerPage/components/PurchaseSection.tsx').match(/<PayPalBookingButton\s+productType="([^"]+)"/)?.[1] || '';

// 처리기의 ensurePaidAiBenefits 본문만 꺼내, 바깥으로 나가는 것(DB 연결·쿠폰)을 넣어 준 값으로 돌린다.
type Benefits = (a: { ledger: Record<string, unknown>; orderID: string }) => Promise<{ ok: boolean; skipped?: boolean; reason?: string }>;
function benefits(db: unknown): Benefits {
  const src = read('api/booking-processor.js');
  const start = src.indexOf('async function ensurePaidAiBenefits(');
  const end = src.indexOf('\n}\n', start);
  if (start < 0 || end < 0) throw new Error('ensurePaidAiBenefits not found');
  const body = src.slice(start, end + 2).replace("await import('firebase-admin/firestore')", 'firestoreModule');
  return new Function('initAdminDb', 'firestoreModule', 'activateAiPlannerPurchase', 'isAiPlannerProduct', 'issuePurchaseCouponsForOrder', `return (${body});`)(
    () => db, { FieldValue }, activateAiPlannerPurchase, isAiPlannerProduct, async () => ({ issued: 0 }),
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

      const refund = await applyRefundEvent({
        db: db as never, FieldValue, eventId: 'EV-1', eventType: 'PAYMENT.CAPTURE.REFUNDED', refundId: 'RF-1',
        captureId: CAPTURE, refundedUSD: 9.9, refundedKRW: 0, webhookEnvironment: 'live', bookingsDocId: ORDER, bookingRef: 'CT-NAME-1',
      } as never) as { status?: string };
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
