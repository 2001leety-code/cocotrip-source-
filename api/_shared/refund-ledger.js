/**
 * 환불 원장 — 웹훅 환불 처리를 **하나의 transaction** 으로 묶는다 (2026-07-29).
 *
 * 🔴 이전 구조가 깨지는 지점 (전부 실측 가능한 시나리오):
 *   1. paypal_webhook_log 확인 → 예약 갱신 → log 기록 이 **따로따로** 였다.
 *      예약을 갱신하고 log 기록 전에 죽으면, 재전송 때 **또 더한다**.
 *   2. 서로 다른 부분환불 2건이 동시에 오면 둘 다 같은 prior 를 읽는다.
 *      $5 + $4.90 → 누계가 $9.90 이 아니라 $5 또는 $4.90 으로 남는다(갱신 유실).
 *   3. pending_bookings 는 성공하고 bookings 는 실패해도 processed 로 기록됐다.
 *      두 저장소가 영원히 어긋난다.
 *   4. 같은 환불(refundId)이 다른 eventId 로 재전송되면 이벤트 멱등이 안 걸려 **두 번 누적**.
 *   5. 전액 환불(REFUNDED) 뒤에 작은 부분환불 이벤트가 늦게 도착하면
 *      상태가 PARTIALLY_REFUNDED 로 **내려갔다**.
 *
 * 해결: 읽기(로그·예약·대기예약) → 판정 → 쓰기(예약 2벌 + 로그 processed) 를
 *   **같은 transaction** 안에서 끝낸다. 하나라도 실패하면 아무것도 안 남고 재시도 가능.
 *   Firestore 는 읽은 문서가 커밋 전에 바뀌면 transaction 을 재실행하므로,
 *   동시 부분환불 2건은 재실행되며 최신 누계를 다시 읽는다.
 *
 * ⚠️ 네트워크 호출(PayPal 조회·텔레그램)은 transaction 밖에서 한다.
 *    transaction 함수는 재실행될 수 있어 부작용을 넣으면 안 된다.
 */
import { calculateLoyaltyTier } from './loyalty-policy.js';
import { isAiPlannerProduct } from './ai-planner-policy.js';
import { toMinorUnits } from './paypal-capture-verify.js';
import { buildFullRefundProof, mergeFullRefundProof } from './payment-fulfillment-recovery.js';

/**
 * Strict full-refund proof for the bookings document only (2026-10-21 review item C). Written ONLY when PayPal's
 * own capture status is REFUNDED for THIS capture of a non-cart-child booking, with the event's refund currency
 * explicitly USD (a missing currency is NOT eligible). FULL_REFUND_RATIO / cumulative totals never produce proof;
 * pending_bookings never receives it.
 * @returns {object|null} the proof to merge, or null when not eligible
 */
function webhookFullRefundProof({ bookingData, captureId, authoritativeCaptureStatus, refundId, refundCurrency, webhookEnvironment }) {
  const eligible = bookingData && !bookingData.parentOrderID && captureId && bookingData.captureID === captureId
    && String(authoritativeCaptureStatus || '').toUpperCase() === 'REFUNDED'
    && String(refundCurrency || '').toUpperCase() === 'USD';
  if (!eligible) return null;
  const ids = Object.keys({ ...(bookingData.refundEvents || {}), ...(refundId ? { [refundId]: true } : {}) });
  return buildFullRefundProof({
    captureID: captureId, currency: 'USD', amountMinor: toMinorUnits(bookingData.amountUSD, 'USD'),
    refundIDs: ids, source: 'webhook-authoritative', environment: webhookEnvironment,
  });
}

/** 다른 실행이 처리 중인 이벤트로 보는 시간. 서버리스 최대 실행시간보다 넉넉히. */
export const REFUND_EVENT_IN_FLIGHT_MS = 2 * 60 * 1000;

/** 전액으로 보는 하한 (수수료·환율 잔돈 흡수). */
export const FULL_REFUND_RATIO = 0.99;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const safeLedgerId = (value) => String(value || '').replace(/\//g, '_');

/** 상태 서열 — 뒤늦게 온 작은 이벤트가 전액환불을 되돌리지 못하게 한다. */
const STATUS_RANK = { REFUNDED: 3, PARTIALLY_REFUNDED: 2 };
const rankOf = (s) => STATUS_RANK[s] || 0;

/**
 * 이번 환불 뒤의 예약 상태를 정한다. **절대 내려가지 않는다.**
 *
 * 우선순위:
 *   1. PayPal 이 알려준 capture 상태 (권위) — 있으면 그것이 진실이다.
 *   2. 누적 환불 USD vs 원결제 USD
 *   3. (레거시: 원결제 USD 를 모르는 옛 문서) KRW 비교
 *
 * exactUSD: 달러로만 받고 달러로만 돌려주는 상품(AI 플래너) — 1센트라도 덜 돌려줬으면 부분 환불이다.
 */
export function decideRefundStatus({
  priorStatus,
  cumulativeRefundedUSD,
  originalUSD,
  priceKRW,
  cumulativeRefundedKRW,
  authoritativeCaptureStatus,
  exactUSD = false,
} = {}) {
  let next;
  const auth = String(authoritativeCaptureStatus || '').toUpperCase();
  if (auth === 'REFUNDED') {
    next = 'REFUNDED';
  } else if (auth === 'PARTIALLY_REFUNDED') {
    next = 'PARTIALLY_REFUNDED';
  } else if (Number(originalUSD) > 0) {
    next = round2(cumulativeRefundedUSD) < Number(originalUSD) * FULL_REFUND_RATIO
      || (exactUSD && round2(cumulativeRefundedUSD) < round2(originalUSD))
      ? 'PARTIALLY_REFUNDED'
      : 'REFUNDED';
  } else if (Number(priceKRW) > 0) {
    next = Number(cumulativeRefundedKRW) < Math.round(Number(priceKRW) * FULL_REFUND_RATIO)
      ? 'PARTIALLY_REFUNDED'
      : 'REFUNDED';
  } else {
    // 원결제 금액을 아예 모르는 문서 — 부분으로 두고 운영자가 확인하게 한다(전액 단정 금지).
    next = 'PARTIALLY_REFUNDED';
  }
  return rankOf(next) >= rankOf(priorStatus) ? next : priorStatus;
}

/**
 * 두 저장소의 상태 중 **서열이 높은 쪽**을 이전 상태로 본다.
 *
 * 🔴 bookings 우선으로 고르면 안 된다: pending_bookings 만 REFUNDED 로 갱신된 레거시 문서에서
 *   bookings 의 PARTIALLY_REFUNDED(또는 CONFIRMED)를 기준 삼으면, 이미 전액 환불된 예약이
 *   늦은 부분환불 이벤트 한 방에 **부분환불로 되돌아간다**. 단조성은 두 문서를 함께 봐야 성립한다.
 */
export function higherStatus(a, b) {
  return rankOf(a) >= rankOf(b) ? (a || b || null) : (b || null);
}

/**
 * 이 환불 웹훅이 이 예약 문서를 건드려도 되는 환경인가?
 *
 * 🔴 샌드박스(가짜 돈) 웹훅이 운영 예약을 환불처리하거나, 라이브 웹훅이 샌드박스 예약을
 *   건드리는 것을 막는다. 환경이 어긋나면 **데이터를 갱신하지 않고 격리**한다.
 *   환경 표시가 없는 레거시 문서는 live 웹훅만 허용한다(sandbox 는 확실할 때만 쓴다).
 *
 * @returns {{ok: true} | {ok: false, bookingEnvironment: string|null}}
 */
export function checkEnvironmentMatch(docEnv, webhookEnv) {
  return checkEnvironmentsMatch([docEnv], webhookEnv);
}

/**
 * 여러 저장소(bookings + pending_bookings)의 환경을 **함께** 본다.
 *
 * 🔴 한쪽만 골라서 비교하면 안 된다: bookings 는 sandbox 인데 pending 은 live 인 경우
 *   어느 쪽을 고르냐에 따라 통과/격리가 갈린다. 값이 있는 것은 **전부** 일치해야 한다.
 *
 * 규칙:
 *   · 환경값이 하나라도 있으면 → 그 값들이 전부 웹훅 환경과 같아야 한다.
 *   · 환경값이 하나도 없으면(레거시) → live 웹훅만 허용한다.
 *   · verifiedEnvironment 가 'unverified' 면 어떤 문서도 건드리지 않는다.
 */
export function checkEnvironmentsMatch(docEnvs, webhookEnv) {
  const hook = String(webhookEnv || '').toLowerCase();
  if (hook !== 'live' && hook !== 'sandbox') {
    return { ok: false, bookingEnvironment: null, webhookEnvironment: hook || 'unverified' };
  }
  const known = (docEnvs || [])
    .filter((e) => e !== null && e !== undefined && e !== '')
    .map((e) => String(e).toLowerCase());

  if (known.length === 0) {
    // 환경 표시 이전에 만들어진 예약 — sandbox 웹훅이 건드리게 두지 않는다.
    return hook === 'live'
      ? { ok: true }
      : { ok: false, bookingEnvironment: null, webhookEnvironment: hook };
  }
  const mismatch = known.find((e) => e !== hook);
  if (mismatch) return { ok: false, bookingEnvironment: mismatch, webhookEnvironment: hook };
  return { ok: true };
}

/** 이미 기록된 환불 이벤트인지 — refundId 기준(이벤트 재전송·eventId 변경에 견딘다). */
function alreadyCounted(ledgerData, refundId) {
  if (!refundId) return false;
  const map = (ledgerData && ledgerData.refundEvents) || {};
  return Boolean(map[refundId]);
}

/**
 * 환불 이벤트 1건을 원자적으로 반영한다.
 *
 * @returns {Promise<{applied: boolean, reason?: string, status?: string,
 *                    cumulativeRefundedUSD?: number, wroteBooking?: boolean, wrotePending?: boolean}>}
 */
export async function applyRefundEvent({
  db,
  FieldValue,
  eventId,
  eventType,
  refundId,
  captureId,
  refundedUSD,
  refundedKRW,
  usdToKrw,
  bookingsDocId,
  bookingRef,
  authoritativeCaptureStatus,
  webhookEnvironment,
  refundCurrency,
  refundStatus = '',
  nowMs,
}) {
  if (!db) throw new Error('refund-ledger: db required');
  if (!eventId) throw new Error('refund-ledger: eventId required');

  const now = Number(nowMs) || Date.now();
  const logRef = db.collection('paypal_webhook_log').doc(eventId);
  const bookingDocRef = bookingsDocId ? db.collection('bookings').doc(bookingsDocId) : null;
  const pendingDocRef = bookingRef ? db.collection('pending_bookings').doc(bookingRef) : null;

  return db.runTransaction(async (tx) => {
    // ── 읽기 (Firestore 규칙: 쓰기 전에 읽기를 전부 끝내야 한다) ──
    const logSnap = await tx.get(logRef);
    const logData = logSnap.exists ? logSnap.data() : null;

    if (logData && logData.status === 'processed') {
      return { applied: false, reason: 'duplicate_event' };
    }
    if (logData && logData.status === 'in_progress') {
      const claimedAt = Number(logData.claimedAtMs) || 0;
      if (claimedAt && now - claimedAt < REFUND_EVENT_IN_FLIGHT_MS) {
        return { applied: false, reason: 'in_flight' };
      }
    }

    const bookingSnap = bookingDocRef ? await tx.get(bookingDocRef) : null;
    const pendingSnap = pendingDocRef ? await tx.get(pendingDocRef) : null;
    const bookingData = bookingSnap && bookingSnap.exists ? bookingSnap.data() : null;
    const pendingData = pendingSnap && pendingSnap.exists ? pendingSnap.data() : null;

    if (!bookingData && !pendingData) {
      // 갱신할 문서가 없다 → processed 로 못 박지 않는다(나중에 문서가 생기면 재처리 가능).
      return { applied: false, reason: 'unmatched' };
    }

    // 🔴 환경 교차 차단 — 샌드박스 웹훅이 운영 예약을(또는 그 반대) 건드리지 못한다.
    //   갱신은 전혀 하지 않고 이벤트만 격리 기록한다(운영자 확인 대상).
    // 두 저장소의 환경을 **함께** 본다. 한쪽만 골라 비교하면 어느 쪽을 고르냐로 판정이 갈린다.
    const envMatch = checkEnvironmentsMatch([
      bookingData && bookingData.paypalEnvironment,
      pendingData && pendingData.paypalEnvironment,
    ], webhookEnvironment);
    if (!envMatch.ok) {
      tx.set(logRef, {
        eventId,
        eventType: eventType || 'unknown',
        status: 'environment_mismatch',
        paypalEnvironment: String(webhookEnvironment || 'live').toLowerCase(),
        detail: {
          reason: 'webhook_environment_differs_from_booking',
          bookingEnvironment: envMatch.bookingEnvironment,
          captureId: captureId || null,
          refundId: refundId || null,
        },
        receivedAtMs: now,
      }, { merge: true });
      return {
        applied: false,
        reason: 'environment_mismatch',
        bookingEnvironment: envMatch.bookingEnvironment,
      };
    }

    const latest = {
      lastRefundStatus: refundStatus || null,
      lastRefundCurrency: refundCurrency || null,
      lastRefundCaptureStatus: authoritativeCaptureStatus || null,
    };
    // 같은 환불이 다른 eventId 로 재전송된 경우 — 두 저장소 어느 쪽에든 기록이 있으면 중복.
    if (alreadyCounted(bookingData, refundId) || alreadyCounted(pendingData, refundId)) {
      tx.set(logRef, {
        eventId,
        eventType: eventType || 'unknown',
        status: 'processed',
        paypalEnvironment: String(webhookEnvironment || 'live').toLowerCase(),
        detail: { reason: 'duplicate_refund_id', refundId: refundId || null, captureId: captureId || null },
        receivedAtMs: now,
      }, { merge: true });
      // 처리 중이던 같은 환불이 끝났다는 소식일 수 있다 — 손님 화면이 "처리 중"에 머물지 않게 상태만 새로 적는다.
      for (const [data, ref] of [[bookingData, bookingDocRef], [pendingData, pendingDocRef]]) {
        if (refundStatus && data?.lastRefundId === refundId && data.lastRefundStatus !== 'COMPLETED') {
          tx.set(ref, latest, { merge: true });
        }
      }
      return { applied: false, reason: 'duplicate_refund' };
    }

    // 두 저장소가 어긋나 있으면(레거시) 큰 쪽을 진실로 본다 — 이미 돌려준 돈을 잊지 않는다.
    const priorUSD = Math.max(
      Number(bookingData && bookingData.refundedUSDTotal) || 0,
      Number(pendingData && pendingData.refundedUSDTotal) || 0,
    );
    const priorKRWTotal = Math.max(
      Number(bookingData && bookingData.refundedKRWTotal) || 0,
      Number(pendingData && pendingData.refundedKRWTotal) || 0,
    );
    // 🔴 bookings 우선이 아니라 **서열이 높은 쪽**. 한쪽만 REFUNDED 로 갱신된 레거시 문서에서
    //   낮은 쪽을 기준 삼으면 전액 환불이 늦은 부분환불 한 방에 되돌아간다.
    const priorStatus = higherStatus(
      bookingData && bookingData.status,
      pendingData && pendingData.status,
    );

    const thisUSD = round2(refundedUSD);
    const thisKRW = Number(refundedKRW) || 0;
    const cumulativeRefundedUSD = round2(priorUSD + thisUSD);
    const cumulativeRefundedKRW = priorKRWTotal + thisKRW;

    const originalUSD = Number((bookingData && bookingData.amountUSD)
      || (pendingData && pendingData.amountUSD)) || 0;
    const priceKRW = Number((bookingData && bookingData.amountKRW)
      || (pendingData && pendingData.priceKRW)) || 0;

    const status = decideRefundStatus({
      priorStatus,
      cumulativeRefundedUSD,
      originalUSD,
      priceKRW,
      cumulativeRefundedKRW,
      authoritativeCaptureStatus,
      exactUSD: isAiPlannerProduct((bookingData || pendingData).productType),
    });

    // ── 결제 혜택 되돌리기 준비 ───────────────────────────────────────
    // 예약·적립·환불이 동시에 들어와도 같은 bookings 문서를 읽으므로
    // Firestore 충돌 재실행을 통해 최종 금액 하나로 수렴한다.
    const sourceData = bookingData || pendingData || {};
    const orderID = String(
      bookingsDocId
      || sourceData.orderID
      || sourceData.bookingRef
      || '',
    );
    const uid = String(sourceData.uid || '');
    let benefitContext = null;

    if (uid && orderID) {
      const userRef = db.collection('users').doc(uid);
      const historyRef = db.collection(`users/${uid}/pointHistory`);
      const earnRef = historyRef.doc(`earn_${safeLedgerId(orderID)}`);
      const reversalRef = historyRef.doc(`refund_${safeLedgerId(orderID)}`);
      const userSnap = await tx.get(userRef);
      const earnSnap = await tx.get(earnRef);
      const reversalSnap = await tx.get(reversalRef);

      const isAiPlanner = isAiPlannerProduct(sourceData.productType);
      const purchaseRef = isAiPlanner
        ? db.collection(`users/${uid}/aiPlannerPurchases`).doc(orderID)
        : null;
      const couponMarkerRef = isAiPlanner
        ? db.collection(`users/${uid}/purchaseCouponOrders`).doc(orderID)
        : null;
      const purchaseSnap = purchaseRef ? await tx.get(purchaseRef) : null;
      const couponMarkerSnap = couponMarkerRef ? await tx.get(couponMarkerRef) : null;
      const couponMarker = couponMarkerSnap && couponMarkerSnap.exists
        ? couponMarkerSnap.data() || {}
        : null;
      const couponIds = couponMarker && Array.isArray(couponMarker.couponIds)
        ? couponMarker.couponIds.map(String).filter(Boolean)
        : [];
      const couponSnaps = [];
      for (const couponId of couponIds) {
        couponSnaps.push(await tx.get(db.collection(`users/${uid}/coupons`).doc(couponId)));
      }

      benefitContext = {
        userRef,
        earnRef,
        reversalRef,
        userSnap,
        earnSnap,
        reversalSnap,
        isAiPlanner,
        purchaseRef,
        purchaseSnap,
        couponMarkerRef,
        couponMarkerSnap,
        couponMarker,
        couponSnaps,
        orderID,
      };
    }

    const updates = {
      status,
      refundedUSDTotal: cumulativeRefundedUSD,
      refundedKRWTotal: cumulativeRefundedKRW,
      // 마지막 이벤트 금액(표시용) — 판정 근거는 위 누계다.
      refundedUSD: thisUSD,
      refundedKRW: thisKRW,
      refundReason: 'PayPal webhook auto-refund',
      refundedAt: FieldValue.serverTimestamp(),
      refundedBySource: 'webhook',
      updatedAt: FieldValue.serverTimestamp(),
      lastRefundEventId: eventId,
      lastRefundId: refundId || null,
      ...latest,
      lastRefundCaptureId: captureId || null,
      lastRefundEnvironment: String(webhookEnvironment || 'live').toLowerCase(),
    };
    if (usdToKrw) updates.refundExchangeRate = Number(usdToKrw);
    if (refundId) {
      // 환불 1건당 1줄 — 다음 이벤트가 이걸 보고 중복을 거른다.
      updates.refundEvents = {
        [refundId]: { usd: thisUSD, krw: thisKRW, eventId, captureId: captureId || null, atMs: now },
      };
    }

    const benefitResult = {
      loyaltyReversed: false,
      aiEntitlementReversed: false,
      couponsRevoked: 0,
      manualReviewReasons: [],
    };

    if (benefitContext && benefitContext.userSnap.exists) {
      const user = benefitContext.userSnap.data() || {};
      const earn = benefitContext.earnSnap.exists ? benefitContext.earnSnap.data() || {} : null;
      const previous = benefitContext.reversalSnap.exists
        ? benefitContext.reversalSnap.data() || {}
        : {};

      if (earn) {
        const earnedCoins = Math.max(0, Number(earn.amount) || 0);
        const earnedSpentUSD = Math.max(
          0,
          Number(earn.amountUSD) || Number(originalUSD) || 0,
        );
        const targetSpentUSD = round2(Math.min(earnedSpentUSD, cumulativeRefundedUSD));
        const targetCoins = earnedSpentUSD > 0
          ? Math.min(earnedCoins, Math.round(earnedCoins * (targetSpentUSD / earnedSpentUSD)))
          : (status === 'REFUNDED' ? earnedCoins : 0);
        const targetBookingCount = status === 'REFUNDED' ? 1 : 0;

        const previousSpentTarget = Math.max(0, Number(previous.targetSpentUSD) || 0);
        const previousCoinsTarget = Math.max(0, Number(previous.targetCoins) || 0);
        const previousCountTarget = Math.max(0, Number(previous.targetBookingCount) || 0);
        const spentDelta = Math.max(0, round2(targetSpentUSD - previousSpentTarget));
        const coinsDelta = Math.max(0, targetCoins - previousCoinsTarget);
        const countDelta = Math.max(0, targetBookingCount - previousCountTarget);

        const currentSpent = Math.max(0, Number(user.totalSpentUSD) || 0);
        const currentCoins = Math.max(0, Number(user.tripCoins) || 0);
        const currentCount = Math.max(0, Number(user.bookingCount) || 0);
        const actualSpentDelta = Math.min(currentSpent, spentDelta);
        const actualCoinsDelta = Math.min(currentCoins, coinsDelta);
        const actualCountDelta = Math.min(currentCount, countDelta);
        const nextSpent = round2(currentSpent - actualSpentDelta);
        const nextCoins = currentCoins - actualCoinsDelta;
        const nextCount = currentCount - actualCountDelta;
        const nextTier = calculateLoyaltyTier(nextSpent, nextCount);

        tx.set(benefitContext.userRef, {
          totalSpentUSD: nextSpent,
          tripCoins: nextCoins,
          bookingCount: nextCount,
          tier: nextTier.name,
          tierUpdatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        tx.set(benefitContext.reversalRef, {
          type: 'refund_reversal',
          orderID: benefitContext.orderID,
          captureId: captureId || null,
          targetSpentUSD,
          targetCoins,
          targetBookingCount,
          spentUSDReversed: round2((Number(previous.spentUSDReversed) || 0) + actualSpentDelta),
          coinsReversed: (Number(previous.coinsReversed) || 0) + actualCoinsDelta,
          bookingCountReversed: (Number(previous.bookingCountReversed) || 0) + actualCountDelta,
          spentUSDShortfall: round2(Math.max(0, targetSpentUSD - ((Number(previous.spentUSDReversed) || 0) + actualSpentDelta))),
          coinsShortfall: Math.max(0, targetCoins - ((Number(previous.coinsReversed) || 0) + actualCoinsDelta)),
          bookingCountShortfall: Math.max(0, targetBookingCount - ((Number(previous.bookingCountReversed) || 0) + actualCountDelta)),
          balance: nextCoins,
          updatedAt: FieldValue.serverTimestamp(),
          createdAt: previous.createdAt || FieldValue.serverTimestamp(),
        }, { merge: true });
        benefitResult.loyaltyReversed = spentDelta > 0 || coinsDelta > 0 || countDelta > 0;
        if (coinsDelta > actualCoinsDelta) benefitResult.manualReviewReasons.push('loyalty_coins_already_spent');
        if (spentDelta > actualSpentDelta) benefitResult.manualReviewReasons.push('loyalty_spend_shortfall');
        if (countDelta > actualCountDelta) benefitResult.manualReviewReasons.push('loyalty_booking_count_shortfall');
      }

      if (status === 'REFUNDED' && benefitContext.isAiPlanner) {
        const purchase = benefitContext.purchaseSnap && benefitContext.purchaseSnap.exists
          ? benefitContext.purchaseSnap.data() || {}
          : null;
        if (purchase && purchase.status === 'active') {
          const activeCount = Math.max(0, Number(user.activeAiPlannerPurchaseCount) || 0);
          const nextActiveCount = Math.max(0, activeCount - 1);
          tx.set(benefitContext.purchaseRef, {
            status: 'refunded',
            refundedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          tx.set(benefitContext.userRef, {
            activeAiPlannerPurchaseCount: nextActiveCount,
            aiFeaturesUnlocked: nextActiveCount > 0,
            aiFeaturesUpdatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          benefitResult.aiEntitlementReversed = true;
        } else if (!purchase && user.aiFeaturesUnlocked === true) {
          benefitResult.manualReviewReasons.push('untracked_ai_entitlement');
        }

        if (benefitContext.couponMarker) {
          if (benefitContext.couponMarker.couponIds && benefitContext.couponMarker.couponIds.length > 0) {
            for (const couponSnap of benefitContext.couponSnaps) {
              if (!couponSnap.exists) continue;
              const coupon = couponSnap.data() || {};
              if (coupon.isUsed === true) {
                benefitResult.manualReviewReasons.push(`purchase_coupon_already_used:${couponSnap.id}`);
              } else if (coupon.isRevoked !== true) {
                tx.set(couponSnap.ref, {
                  isRevoked: true,
                  revokedReason: 'source_order_refunded',
                  revokedOrderID: benefitContext.orderID,
                  revokedAt: FieldValue.serverTimestamp(),
                }, { merge: true });
                benefitResult.couponsRevoked += 1;
              }
            }
            tx.set(benefitContext.couponMarkerRef, {
              status: benefitResult.manualReviewReasons.some((r) => r.startsWith('purchase_coupon_already_used'))
                ? 'refunded_manual_review'
                : 'refunded',
              refundedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          } else {
            benefitResult.manualReviewReasons.push('legacy_purchase_coupon_marker_without_ids');
          }
        }
      }
    } else if (benefitContext && !benefitContext.userSnap.exists) {
      benefitResult.manualReviewReasons.push('refund_user_missing');
    }

    updates.benefitReversalStatus = benefitResult.manualReviewReasons.length > 0
      ? 'manual_review'
      : 'completed';
    updates.benefitReversalReasons = benefitResult.manualReviewReasons;

    if (benefitResult.manualReviewReasons.length > 0 && benefitContext) {
      tx.set(db.collection('refund_benefit_reviews').doc(safeLedgerId(benefitContext.orderID)), {
        orderID: benefitContext.orderID,
        uid,
        status: 'open',
        reasons: benefitResult.manualReviewReasons,
        lastEventId: eventId,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    // ── 쓰기 — 예약 2벌과 로그를 **같은 transaction** 에 넣는다.
    //    한쪽만 갱신된 채 processed 가 되는 상태가 구조적으로 불가능해진다.
    const fullProof = webhookFullRefundProof({ bookingData, captureId, authoritativeCaptureStatus, refundId, refundCurrency, webhookEnvironment });
    // Strict full-refund proof goes ONLY to the bookings document (never into the shared `updates`).
    const bookingUpdates = fullProof ? { ...updates, fullRefundProof: mergeFullRefundProof(bookingData.fullRefundProof, fullProof) } : updates;
    if (bookingData) tx.set(bookingDocRef, bookingUpdates, { merge: true });
    if (pendingData) tx.set(pendingDocRef, updates, { merge: true });

    tx.set(logRef, {
      eventId,
      eventType: eventType || 'unknown',
      status: 'processed',
      // 어느 PayPal 환경에서 검증된 이벤트인지 — 사후 대사·격리 판정 근거.
      paypalEnvironment: String(webhookEnvironment || 'live').toLowerCase(),
      detail: {
        bookingRef: bookingRef || null,
        bookingsDocId: bookingsDocId || null,
        captureId: captureId || null,
        refundId: refundId || null,
        refundedUSD: thisUSD,
        refundedKRW: thisKRW,
        cumulativeRefundedUSD,
        resultStatus: status,
        authoritativeCaptureStatus: authoritativeCaptureStatus || null,
        benefitReversalStatus: updates.benefitReversalStatus,
        benefitReversalReasons: benefitResult.manualReviewReasons,
      },
      receivedAtMs: now,
    }, { merge: true });

    return {
      applied: true,
      status,
      cumulativeRefundedUSD,
      benefitReversal: benefitResult,
      wroteBooking: Boolean(bookingData),
      wrotePending: Boolean(pendingData),
    };
  });
}

/**
 * Proof-only reinforcement (2026-10-21 review item C): an earlier run of the same event may have failed before
 * the proof existed. In its own transaction, re-reads bookings/{bookingsDocId} and — when eligible by the same
 * rule as applyRefundEvent, computed from the fresh doc — writes ONLY `fullRefundProof` (merge/union).
 * Never totals, never status, never pending_bookings. Idempotent: an existing proof holding this refundId is left.
 *
 * `shouldSkip` (optional): checked inside the transaction after the read and before any write. The duplicate
 * webhook path passes "the response was already sent / the budget is spent", which closes the window where a
 * slow transaction (e.g. a slow tx.get) would otherwise write after the webhook answered. The only remaining
 * window is a commit already in flight after the callback returned (milliseconds, inherent to Firestore).
 * @returns {Promise<{written: boolean, reason?: string}>}
 */
export async function ensureFullRefundProof({ db, bookingsDocId, captureId, authoritativeCaptureStatus, refundId, refundCurrency, webhookEnvironment, shouldSkip }) {
  if (!db || !bookingsDocId) return { written: false, reason: 'no_booking' };
  const ref = db.collection('bookings').doc(bookingsDocId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (typeof shouldSkip === 'function' && shouldSkip()) return { written: false, reason: 'response_already_sent' };
    if (!snap.exists) return { written: false, reason: 'unmatched' };
    const bookingData = snap.data() || {};
    const envMatch = checkEnvironmentsMatch([bookingData.paypalEnvironment], webhookEnvironment);
    if (!envMatch.ok) return { written: false, reason: 'environment_mismatch' };
    const proof = webhookFullRefundProof({ bookingData, captureId, authoritativeCaptureStatus, refundId, refundCurrency, webhookEnvironment });
    if (!proof) return { written: false, reason: 'not_eligible' };
    const existing = bookingData.fullRefundProof;
    const existingIds = existing && Array.isArray(existing.refundIDs) ? existing.refundIDs : [];
    if (existing && proof.refundIDs.every((id) => existingIds.includes(id))) return { written: false, reason: 'already_proven' };
    tx.set(ref, { fullRefundProof: mergeFullRefundProof(existing, proof) }, { merge: true });
    return { written: true };
  });
}

/**
 * 환불 PENDING / FAILED 상태 변경을 **하나의 transaction** 으로 반영한다 (2026-07-29).
 *
 * 🔴 이전 구조: bookings 저장 실패를 catch 로 숨기고, pending_bookings 동기화 실패도 숨긴 뒤
 *   paypal_webhook_log 만 processed 로 남겼다. 그 결과
 *     · 돈이 고객에게 안 갔는데(REFUND.FAILED) 예약은 그대로 REFUNDED 로 남고
 *     · processed 가 찍혀 PayPal 재전송도 차단돼 **영구히 은폐**됐다.
 *     · 두 저장소 중 한쪽만 바뀐 상태도 그대로 남았다.
 *
 * 이제 예약 2벌 + processed 기록이 같은 커밋이다. 하나라도 실패하면 아무것도 안 남고
 * 호출부가 5xx 로 응답해 PayPal 이 재전송한다.
 *
 * @returns {Promise<{applied: boolean, reason?: string, bookingRef?: string,
 *                    wroteBooking?: boolean, wrotePending?: boolean}>}
 */
export async function applyRefundStatusEvent({
  db, FieldValue, eventId, eventType, bookingsDocId, bookingRef,
  refundId, captureId, updates, webhookEnvironment, nowMs,
}) {
  if (!db) throw new Error('refund-ledger: db required');
  if (!eventId) throw new Error('refund-ledger: eventId required');
  if (!bookingsDocId && (!bookingRef || !captureId)) throw new Error('refund-ledger: booking required');

  const now = Number(nowMs) || Date.now();
  const logRef = db.collection('paypal_webhook_log').doc(eventId);
  const bookingDocRef = bookingsDocId ? db.collection('bookings').doc(bookingsDocId) : null;
  const pendingDocRef = bookingRef ? db.collection('pending_bookings').doc(bookingRef) : null;

  return db.runTransaction(async (tx) => {
    const logSnap = await tx.get(logRef);
    const logData = logSnap.exists ? logSnap.data() : null;
    if (logData && logData.status === 'processed') {
      return { applied: false, reason: 'duplicate_event' };
    }

    const bookingSnap = bookingDocRef ? await tx.get(bookingDocRef) : null;
    if (bookingDocRef && !bookingSnap.exists) return { applied: false, reason: 'unmatched' };
    const pendingSnap = pendingDocRef ? await tx.get(pendingDocRef) : null;
    const pendingData = pendingSnap && pendingSnap.exists ? pendingSnap.data() : null;
    // 수기 입금만 찾았는데 연결이 바뀌면 재전송 때 처음부터 다시 찾는다.
    if (!bookingDocRef && pendingData?.paypalTransactionId !== captureId) {
      throw new Error('refund-ledger: manual payment changed');
    }
    const booking = bookingSnap?.data() || {};

    // 환경 검사는 호출부(guardWebhookEnvironment)에서 이미 했지만, transaction 안에서
    // 한 번 더 본다 — 그 사이 문서가 바뀌었을 수 있고, 여기가 마지막 관문이다.
    const envMatch = checkEnvironmentsMatch([
      booking.paypalEnvironment,
      pendingData && pendingData.paypalEnvironment,
    ], webhookEnvironment);
    if (!envMatch.ok) {
      return { applied: false, reason: 'environment_mismatch', bookingEnvironment: envMatch.bookingEnvironment };
    }

    // 취소·관리자 환불은 완료 전에 상태와 refundID 를 적고, 누계에는 PENDING 도 섞인다.
    // 같은 결제에서 다른 번호로 전액을 돌려준 한 건이 확인될 때만 뒤늦은 소식을 넘긴다.
    const ledger = bookingDocRef ? booking : pendingData;
    const last = ledger.refundEvents?.[ledger.lastRefundId];
    const paid = toMinorUnits(ledger.receivedUSD || ledger.amountUSD || ledger.priceUSD, 'USD');
    const capture = captureId || (booking.refundID === refundId && booking.captureID);
    // 옛 원장은 환불마다 usd만 기록했다. 새 통지에서 통화가 빠진 경우(null)와 구별한다.
    const currency = ledger.lastRefundCurrency === undefined ? ledger.currency || 'USD' : ledger.lastRefundCurrency;
    // 대기 후 완료된 환불은 첫 통지 때의 예약 상태보다 마지막 결제 조회가 정확하다.
    const full = ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(ledger.status)
      && (ledger.lastRefundCaptureStatus || ledger.status) === 'REFUNDED';
    const superseded = refundId && ledger.lastRefundId && refundId !== ledger.lastRefundId
      && full && ledger.lastRefundStatus === 'COMPLETED' && capture && last?.captureId === capture
      && currency === 'USD' && paid && toMinorUnits(last.usd, 'USD') === paid;

    tx.set(logRef, {
      eventId,
      eventType: eventType || 'unknown',
      status: 'processed',
      paypalEnvironment: String(webhookEnvironment || 'live').toLowerCase(),
      detail: {
        bookingsDocId, bookingRef: bookingRef || null,
        refundId: refundId || null, captureId: captureId || null,
        refundStatus: updates && updates.refundStatus,
        ...(superseded ? { reason: 'superseded_refund', completedRefundId: ledger.lastRefundId } : {}),
      },
      receivedAtMs: now,
    }, { merge: true });
    if (superseded) return { applied: false, reason: 'superseded_refund' };

    // 결과를 모르는 채 스윕이 보고 있는 환불의 번호를 PayPal 이 먼저 알려 왔다 → 적어 둔다. 스윕은 그 번호의 결과를 본 뒤에만 끝내고, 다시 보내지 않는다.
    const known = refundId && booking.refundOpen === true && ['CANCELING', 'REFUND_UNKNOWN'].includes(booking.status) && !(booking.refundRequest || {}).refundID;
    if (bookingDocRef) tx.set(bookingDocRef, { ...updates, ...(known ? { refundRequest: { refundID: refundId } } : {}) }, { merge: true });
    if (pendingData) tx.set(pendingDocRef, updates, { merge: true });

    return {
      applied: true,
      bookingRef: bookingRef || bookingsDocId,
      wroteBooking: Boolean(bookingDocRef),
      wrotePending: Boolean(pendingData),
    };
  });
}

/**
 * PayPal 에서 capture 의 **권위 있는** 환불 상태를 읽는다.
 * COMPLETED / PARTIALLY_REFUNDED / REFUNDED.
 *
 * 실패하면 null 을 돌려주고 호출부는 누적 계산으로 판정한다 —
 * PayPal 이 느리다고 환불 기록이 멈추면 안 된다.
 */
export async function fetchAuthoritativeCaptureStatus(captureId, deps = {}) {
  if (!captureId) return null;
  const getToken = deps.getPaypalAccessToken;
  const isSandbox = deps.isSandbox;
  if (typeof getToken !== 'function') return null;
  try {
    const { accessToken, baseUrl } = await getToken(isSandbox);
    const res = await fetch(`${baseUrl}/v2/payments/captures/${encodeURIComponent(captureId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const status = String(body && body.status ? body.status : '').toUpperCase();
    return status || null;
  } catch (e) {
    console.warn('[refund-ledger] capture 상태 조회 실패 (누적 계산으로 진행):', e.message);
    return null;
  }
}
