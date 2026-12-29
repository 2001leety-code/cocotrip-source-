/**
 * Vercel API Route: Capture PayPal Order + trigger booking-processor
 * POST /api/capturePaypalOrder
 */
import { getPaypalAccessToken, resolveIsSandbox } from './_shared/paypal.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { checkAiPlannerCouponPolicy } from './_shared/ai-planner-policy.js';
import { confirmSlotLock, fetchServerSlotCapacity, readSlotFields } from './_shared/slot-capacity.js';
import { incrementGlobalPromoUsage, KNOWN_GLOBAL_PROMO_CODES } from './_shared/global-promo.js';
import { refundPaypalCapture } from './_shared/paypal-refund.js';
import { triggerBookingProcessor } from './_shared/booking-processor-trigger.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { FieldValue } from 'firebase-admin/firestore';
import { notifyOperator } from './_shared/operator-alerts.js';
import { settleAlert } from './_shared/after-response.js';
import { alertPaymentError } from './_shared/payment-error-alert.js';
import { blockedTripStart } from './_shared/day-blocks.js';
import { notify } from './_shared/notify.js';
import { featureEnabled } from './_shared/feature-flag.js';
import { sanitizeAttribution } from './_shared/attribution.js';
import { sanitizeStayCode } from './_shared/stay-code.js';
import { toMinorUnits, verifyCaptureIntegrity } from './_shared/paypal-capture-verify.js';
import { recordPaymentReview, buildPaymentReviewResponse } from './_shared/payment-review.js';
import { internalApiBase } from './_shared/internal-base-url.js';
import { loadPricingSpec } from './_shared/pricing.js';
import { paymentAlertText, usdText } from './_shared/payment-alert-text.js';
import { followSeatAlert, hasNoSeat, isSettleRun, seatAlertName, seatCheckBroke, seatWaitPatch, settleWillFollow, watchForSecondPayment } from './_shared/payment-settle.js';
import { bookingVehicleFromSnapshot } from './_shared/charter-extras.js';
import { concertVanBookingFields, concertVanChargeRefusal } from './_shared/concert-van.js';
import { loadConcerts } from './_shared/concert-list.js';
import { refundStartTime } from './_shared/refund-start-time.js';
import { hhmm } from './_shared/pickup-time.js';
import {
  closeOver, closedAsOf, endsWithoutPaypal, stillCancelling, isCancelRunning, isStoppedBookingStatus, answerFromBooking, SEAT_FULL, refundedInFull, seatStageHeld,
  isSameOrderProven, isOtherMember, mustHideContact, mayShowOrderDetails, withoutOrderDetails, findLaterPaidOrder, paymentState, isLegacyOpenSnapshot, validateIntent, acquirePaymentAttempt, reconcileCapture, summarizeVerifiedCapture,
  persistBookingsAtomically, shouldDispatchRetry, releaseHeldIntents, holdUnpaidBookings, notTaken, recordTerminalBeforeRefund, markRefundCompleted, provenFullRefundID,
  makeRetryPersister, recordProcessorResult, updateAttempt,
  releaseAttemptClaim, discardAttempt, finalizeAttempt, pendingPaymentResponse, notCapturedResponse, withBackoff,
  buildFullRefundProof, readFullRefundProof, fullRefundProofMatchesCapture, fetchPaypalOrder,
  resolveAbsentAttempt, orderVoidedResponse, replaceAttemptIntent, couponStateFor,
} from './_shared/payment-fulfillment-recovery.js';
import { depositBookingFields } from './_shared/site-deposit.js';
import { checkPrepayCoverage, loadPrepayFoodIndex, isPrepayCheckedProduct, startDateTooSoon, PREPAY_INPUT_VERSION } from './_shared/prepay-coverage.js';
import { cleanContactName, cleanContactEmail, joinContactName, cleanPickupText, emptiedPlaceNames } from './_shared/booking-contact.js';

// ── Admin bypass 허용 이메일 목록 ─────────────────────────────────────────
// ADMIN_BYPASS_EMAILS env var (쉼표 구분) 우선, 없으면 ADMIN_EMAIL env var,
// 없으면 하드코딩 fallback. body.userEmail 신뢰 종료 — Firebase token 검증값 사용.
const HARDCODED_ADMIN_EMAILS = ['2001leety@gmail.com'];
function getAdminBypassEmails() {
  const raw = (process.env.ADMIN_BYPASS_EMAILS || '').trim();
  if (raw) return raw.split(',').map(e => e.toLowerCase().trim()).filter(Boolean);
  const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  if (adminEmail) return [adminEmail, ...HARDCODED_ADMIN_EMAILS];
  return HARDCODED_ADMIN_EMAILS;
}

// Firebase ID token에서 email 추출 (보안 가드 — body.userEmail 위장 차단)
async function verifyTokenEmail(authHeader) {
  const m = /^Bearer\s+(.+)$/.exec(authHeader || '');
  if (!m) return null;
  try {
    const { getAuth } = await import('firebase-admin/auth');
    const { getApps } = await import('firebase-admin/app');
    const app = process.env.VERCEL_ENV === 'preview'
      ? (await import('./_shared/firebase-admin.js')).initAdminApp()
      : undefined;
    if (process.env.VERCEL_ENV === 'preview' ? !app : !getApps().length) return null;
    const decoded = await getAuth(app).verifyIdToken(m[1], true);
    return (decoded.email || '').toLowerCase().trim() || null;
  } catch {
    return null;
  }
}

// Firebase ID token에서 uid 추출 (쿠폰 소유자 검증 — body couponUserId 위조 IDOR 차단).
async function verifyTokenUid(authHeader) {
  const m = /^Bearer\s+(.+)$/.exec(authHeader || '');
  if (!m) return null;
  try {
    const { getAuth } = await import('firebase-admin/auth');
    const { getApps } = await import('firebase-admin/app');
    const app = process.env.VERCEL_ENV === 'preview'
      ? (await import('./_shared/firebase-admin.js')).initAdminApp()
      : undefined;
    if (process.env.VERCEL_ENV === 'preview' ? !app : !getApps().length) return null;
    const decoded = await getAuth(app).verifyIdToken(m[1], true);
    return decoded.uid || null;
  } catch {
    return null;
  }
}

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

// ── 운영자 알림의 예약 줄(손님 정보 없음) ──
const receivedText = (node) => (node?.amount?.currency_code === 'USD' ? usdText(node.amount.value) : `${node?.amount?.value ?? '?'} ${node?.amount?.currency_code ?? ''}`.trim());
const seatFacts = (slot) => (slot ? [['날짜', slot.date], ['시간', /^\d{1,2}:\d{2}$/.test(slot.slotId) ? slot.slotId : ''], ['인원', `${slot.pax}명 (정원 ${slot.capacity}명)`]] : []);
const promoFacts = (code, result) => [['할인 코드', code], ['사용', `${result.usedCount} / ${result.maxUses}`]];

// ── 표준 응답 래퍼 ──
// r20: 쿠폰 선점의 사업 규칙 거절(최종 — 이 주문 종결). 그 밖의 예외(Firestore·네트워크)는 일시 오류.
const COUPON_REJECTIONS = ['COUPON_NOT_FOUND', 'COUPON_REVOKED', 'COUPON_ALREADY_USED'];
const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

// PayPal token + baseUrl resolution moved to api/_shared/paypal.js
// (shared with cancelBooking.js + createPaypalOrder.js).
// Launch (2026-04-30) 이후 live only — sandbox 분기 제거 (dead code 정리).

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, JSON_CORS); return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED'))); }

  // r22: the attempt this request claimed and has not yet handed to the capture POST (+ the coupon it pre-locked). An unexpected
  //   exception in that window deletes an UNPROVEN request's record (and releases its coupon) — no stranger's input is left.
  const preCapture = { db: null, attempt: null, coupon: null, proven: false, orderID: null, mayCharge: false, trip: null };
  // 2026-12-25: the settle sweep (api/_crons/payment-settle-sweep.js) calls this handler to finish an interrupted payment. Such a run
  //   only looks the order up (never a charge, never a refund) and leaves "unknown" alerts to the sweep.
  const _settling = isSettleRun(req);
  const reportError = async (err, beforeMoney = false) => alertPaymentError(err, {
    quiet: _settling || await settleWillFollow(preCapture.db, preCapture.orderID),
    source: 'capturePaypalOrder', alert: beforeMoney ? 'errorBeforeCharge' : 'errorWhileCharging', ref: preCapture.orderID, trip: preCapture.trip, beforeMoney,
  });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    // P108 (2026-05-20): tourId/tourSlotId/bookingDate/slotCapacity 도 추출 —
    // 슬롯 capacity confirm 용. createPaypalOrder 의 pre-lock 과 짝.
    //
    // 🔴 2026-08-09 (F2): 이 body 슬롯 필드는 **더 이상 confirm 의 근거가 아니다.** 슬롯 확정은
    //   create 가 저장한 스냅샷 바인딩(_snapSlot)만 쓴다. 여기서 계속 읽는 이유는 두 가지뿐이다:
    //   (1) 클라가 "슬롯 예약" 이라 주장했는데 바인딩이 없는 상태를 운영자에게 알리기 위한 신호,
    //   (2) 그 알림에 클라가 무엇을 주장했는지 담아 진단 가능하게 하기 위해서.
    let { orderID, product, tourDate, tourTime, pickupLocation, dropoffLocation, paxCount, vehicleType, customerPhone, couponApplied, memo, itineraryData, userEmail = '', couponDocId, couponUserId, airport, promoCode,
      tourId, tourSlotId, bookingDate, slotCapacity,
      // 2026-06-30 트립닷컴식 예약정보 — 결제 직전 약관 동의 메타데이터(컴플라이언스 추적용). SMS 본인인증 제거 운영자.
      // 결제/금액/멱등성 로직 무관 — booking 레코드에 그대로 보존만. 미전달 시 기본값(false/'').
      // 2026-06-29 마케팅(선택) 동의 — termsAgreed 와 완전 독립. 미동의해도 결제 진행됨(강제동의 X).
      termsAgreed, termsAgreedAt, marketingConsent, marketingConsentAt,
      // P1 (2026-07-11): 장기 유입 귀속 스냅샷 (first/last UTM) — 결제/금액/멱등성 무관,
      // sanitizeAttribution 화이트리스트 통과분만 booking 레코드에 보존 (PII 미포함).
      attribution,
      // 2026-12-10 숙소 소개 코드(?stay=) — 쿠키 동의와 무관한 계약 정보(운영자 12/9 결정 A). 금액/멱등성/정원 무관.
      stayCode,
      // 2026-07-17: 고객 UI 언어 — booking-processor 이메일 언어 결정용(additive, 금액/멱등성 무관).
      language,
      // 2026-12-11 ①: 예약자(폼) 여권 영문 성·이름·이메일 — 금액/멱등성/주문 스냅샷 무관. 여기서 바로 정리하고
      //   intent 에 동결한다(재확인 때도 이 값). 비거나 형식이 틀리면 '' → 메일·화면은 PayPal 값으로 되돌린다.
      bookerLastName, bookerFirstName, bookerEmail } = body;
    bookerLastName = cleanContactName(bookerLastName);
    bookerFirstName = cleanContactName(bookerFirstName);
    bookerEmail = cleanContactEmail(bookerEmail);
    // 2026-12-12 (운영자 결정 C·2): 픽업·도착지 자유 글 — 링크·< >·맨 앞 수식 글자 지움, 200자. intent(아래)보다 앞이라 얼려지는
    //   값도 다듬은 글이다(intent 칸 목록·순서는 그대로). 같은 입력엔 늘 같은 결과 → 재시도·다시 처리가 달라지지 않는다.
    //   (결정 4) 링크만 적어 칸이 비면 결제가 잡힌 뒤 운영자 알림 한 줄 — 칸 이름만, 손님 글은 안 넣는다.
    let emptiedPlaces = emptiedPlaceNames(pickupLocation, dropoffLocation);
    pickupLocation = cleanPickupText(pickupLocation);
    dropoffLocation = cleanPickupText(dropoffLocation);
    if (!orderID) { res.writeHead(400, JSON_CORS); return res.end(JSON.stringify(_err('orderID is required', 'MISSING_FIELDS'))); }
    preCapture.orderID = orderID;

    // 🔴 cross-flow 가드 (money-critical) — 장바구니 주문을 단건 endpoint 로 캡처하는 경로 차단.
    //
    //   cart 주문은 cart_orders/{orderID} 에만 있고 단건 스냅샷(paypal_order_snapshots/{orderID})
    //   에는 없다. 아래 단건 스냅샷 필수 검증과 별개로 cart 전용 오류를 먼저 반환해
    //   정상 장바구니 결제로 재시도하게 한다.
    //
    //   배치 이유:
    //     - PayPal capture 호출 **전** = 돈이 움직이지 않음 → 사용자는 정상 cart 경로로 안전하게 재시도.
    //     - 단건 결제 lock 획득 **전** = 그 lock 을 소비해 정상 cart capture 를 막지 않음.
    //   조회 실패를 "문서 없음" 으로 취급하지 않는다 — 인프라 장애와 무결성 실패는 다르다.
    //   (아래 lock 획득도 이미 Firestore 를 필수로 요구하므로 새 의존성이 추가되는 것은 아니다.)
    //   역방향(단건 주문 → cart endpoint)은 captureCartOrder 가 cart_orders 스냅샷을 필수로
    //   요구해 capture 전 400(NO_SNAPSHOT) 으로 이미 차단된다 — 중복 방어 불필요.
    //   DB init 실패도 cart lookup 실패와 **동일한 안전 정책**을 쓴다. 이전엔 여기서 throw 해
    //   outer catch 의 500 INTERNAL_ERROR 로 빠졌고, 응답 메시지에 내부 env 변수명이 실릴 수 있었다.
    const _db = initAdminDb('capturePaypalOrder');
    preCapture.db = _db;
    try {
      if (!_db) throw new Error('admin db unavailable');
      const _cartDoc = await _db.collection('cart_orders').doc(orderID).get();
      if (_cartDoc.exists) {
        console.warn('[capturePaypalOrder] cross-flow 거부 (cart 주문이 단건 endpoint 로 들어옴):', orderID);
        res.writeHead(400, JSON_CORS);
        // 문구는 이 파일의 기존 관례대로 영어 — 프론트가 code 로 지역화한다(Korean-only 금지).
        return res.end(JSON.stringify(_err('Cart orders must be paid through cart checkout', 'CROSS_FLOW_ORDER')));
      }
    } catch (_cfErr) {
      // fail-closed — 돈이 움직이기 전이라 재시도가 안전하다.
      console.error('[capturePaypalOrder] cross-flow 조회 실패 → capture 미호출 (fail-closed):', _cfErr.message);
      await reportError(_cfErr, true);
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err('Could not verify the order right now — please retry', 'ORDER_CHECK_UNAVAILABLE')));
    }

    // SECURITY (버그헌트 #11 2026-06-14): createPaypalOrder 가 저장한 주문 스냅샷에서 product/pax/date 를
    // 가져와 capture-time body 위조(저가결제로 고가서비스 booking 기록)를 무력화. AI-planner-gate 등 모든
    // 후속 로직이 보정된 product 를 쓰도록 gate 전에 수행. 서버 주문 근거가 없으면
    // 돈이 움직이기 전에 거절한다. 클라이언트 본문으로 가격·상품을 대신하지 않는다.
    //
    // 🔴 금액 검증 (신규): 이전 주석은 "PayPal 이 capture 금액을 order amount 로 강제하므로 금액은
    //   위조 불가" 였다. 그것은 PayPal **내부** 일관성에만 참이고, "이 order 가 우리 서버 견적에서
    //   났는가 / currency 가 예상과 같은가" 라는 merchant invariant 는 보장하지 않는다.
    //   → snapshot 의 expectedUSD 를 아래 capture 검증에 사용한다 (createPaypalOrder 가 이미 저장 중).
    //
    // 🔴 F2 (2026-08-09) 슬롯 바인딩: 어떤 투어/슬롯/날짜/인원을 **결제했는지** 는 create 가
    //   pre-lock 성공 시 스냅샷에 남긴 slotBooking 이 유일한 근거다. capture body 의 같은 필드는
    //   create 가 잠근 슬롯과 아무 것에도 묶여 있지 않아, 바꿔 보내면 (a) 결제하지 않은 슬롯이
    //   confirmed 되고 (b) 결제한 슬롯의 pending 은 sweep 으로 풀려 무제한 오버부킹이 됐다.
    let _snapExpectedUSD = null;
    let _snapExpectedKRW = null;
    let _snapUsdRate = null;
    let _snapEstimateConsent = null;
    let _snapSlotBooking = null;
    let _snapSwapAgreed = null; // 오두산이 쉬는 날 손님이 동의한 다른 길 {id, date}. 주문 때 서버가 확인한 값만(요청 본문은 안 본다)
    let _snapStartTime = ''; // 주문 때 정해진 시작 시각(슬롯 = 투어 문서, 그 밖 = 손님이 고른 시각)
    let _snapRecoveryDigest = null;
    let _snapOwnerUid = null;
    let _snapCreatedAt = null; // 2026-12-22 (Astra 3rd/final review #1): when the order was made — a later-paid order of the same booking stops its charge
    let _snapProductType = ''; // 2026-12-22 (Astra re-review #6): the product the order was made for, told to a proven same-order check
    let _snapDeposit = null; // 2026-12-29 보증금 주문: 전체 금액과 만나는 날 받을 잔금(다른 주문은 null)
    let _snapDiscount; // 2026-12-20: 주문 때 실제로 깎은 할인. undefined = 이 칸이 생기기 전 주문(옛 규칙), null = 안 깎음
    let _snapPrepayInput = null; // 🔴 B6-1: createPaypalOrder 가 검사·저장한 AI 플래너 정규 입력(없으면 옛 주문)
    let _snapTrip = null; // 이 주문의 날짜 칸들 — 운영 달력 마감을 청구 바로 앞에서 다시 본다
    let _snapVan = null; // 공연 전용 밴: 주문 때 서버가 정한 예약 값(다른 상품은 null)
    try {
      const _snapDb = _db; // 위 cross-flow 가드에서 확보한 인스턴스 재사용 (initAdminDb 는 싱글톤 반환).
      if (_snapDb) {
        const _snap = await _snapDb.collection('paypal_order_snapshots').doc(orderID).get();
        if (!_snap.exists) {
          res.writeHead(409, JSON_CORS);
          return res.end(JSON.stringify(_err('Order details are missing. Please create a new order.', 'NO_ORDER_SNAPSHOT')));
        }
        if (_snap.exists) {
          const _s = _snap.data() || {};
          if (!_s.productType || _s.expectedCurrency !== 'USD' || toMinorUnits(_s.expectedUSD, 'USD') === null) {
            res.writeHead(409, JSON_CORS);
            return res.end(JSON.stringify(_err('Order details could not be verified. Please create a new order.', 'INVALID_ORDER_SNAPSHOT')));
          }
          if (_s.productType) product = _s.productType;
          if (_s.productType) _snapProductType = String(_s.productType);
          _snapTrip = { ..._s, bookingDate: _s.bookingDate || (_s.slotBooking && _s.slotBooking.bookingDate) }; // AI 플래너 주문은 날짜 칸이 비어 있다
          preCapture.trip = _snapTrip; // 뜻밖의 오류 알림에 상품·날짜·금액을 적기 위한 것
          if (_s.passengers != null) paxCount = _s.passengers;
          if (_s.dateStart) tourDate = _s.dateStart;
          // 🔴 2026-12-07 감사(꼭 2): 예약 차종 = 주문 때 서버가 값을 센 차종(스냅샷). 규칙 = charter-extras.js
          //   bookingVehicleFromSnapshot (기본가 주문인데 sprinter·bus 주장 → 빈칸 + 경고, 운영자 12/7: 확정은 거절 안 함).
          const _veh = bookingVehicleFromSnapshot(_s, vehicleType);
          if (_veh.cleared) console.warn('[capturePaypalOrder] vehicle claim without server-priced vehicle → cleared:', orderID, String(vehicleType).slice(0, 20));
          vehicleType = _veh.vehicle;
          // 🔴 2026-12-20 공연 전용 밴: 날짜·시각·장소·인원·전화 = 스냅샷 값뿐. capture body 의 같은 칸과 메모·일정은 버린다.
          //   intent(아래)보다 앞이라 다시 시도에도 같은 값이 쓰인다. 쓸 수 없는 스냅샷이면 돈이 움직이기 전에 거절한다.
          //   같은 주문 확인은 막지 않는다: 호텔·전화는 공연 한 달 뒤 지워지지만 이미 끝난 주문의 답은 읽을 수 있어야 한다(새 청구는 아래 refuseCharge 가 막음).
          _snapVan = concertVanBookingFields(_s);
          if (_snapVan === false && body.reconcile !== true) {
            res.writeHead(409, JSON_CORS);
            return res.end(JSON.stringify(_err('Order details could not be verified. Please create a new order.', 'INVALID_ORDER_SNAPSHOT')));
          }
          if (_snapVan) {
            ({ tourDate, tourTime, pickupLocation, dropoffLocation, customerPhone, paxCount, vehicleType } = _snapVan);
            memo = '';
            itineraryData = null;
            airport = null;
            emptiedPlaces = [];
            bookerLastName = bookerFirstName = bookerEmail = ''; // 이 화면은 묻지 않는 칸 — 확인 메일은 PayPal 이메일로만 간다
            marketingConsent = false; // 이것도 묻지 않는다 — 요청에 적힌 동의를 주문한 회원의 동의로 남기지 않는다
            marketingConsentAt = '';
          } else {
            tourTime = ''; // 2026-12-23: 환불 기한을 정하는 칸 — 요청 본문의 값은 쓰지 않는다(보내는 화면도 없음). 시작 시각은 아래 refundStartTime.
          }
          if (_s.expectedUSD != null) _snapExpectedUSD = _s.expectedUSD;
          if (Number.isSafeInteger(_s.expectedKRW) && _s.expectedKRW > 0) _snapExpectedKRW = _s.expectedKRW;
          if (Number.isFinite(_s.usdRate) && _s.usdRate > 0) _snapUsdRate = _s.usdRate;
          // 🔴 P0-2: 추정가 정산조건 동의는 **주문 생성 시점에 서버가 만든 기록**만 신뢰한다.
          //   capture body 로 받지 않는다 — 받으면 결제 직전에 위조로 채워 넣을 수 있다.
          if (_s.estimateConsent) _snapEstimateConsent = _s.estimateConsent;
          // 🔴 F2: 슬롯 확정의 유일한 근거. 없으면 아래에서 confirm 을 포기한다(body 로 대체 금지).
          if (_s.slotBooking) _snapSlotBooking = _s.slotBooking;
          _snapStartTime = hhmm(_s.slotBooking && _s.slotBooking.startTime) || hhmm(_s.orderStartTime) || '';
          if (_s.courseSwapAgreed) _snapSwapAgreed = _s.courseSwapAgreed;
          if (_s.recoveryDigest) _snapRecoveryDigest = _s.recoveryDigest;
          if (_s.createdAt) _snapCreatedAt = _s.createdAt;
          if (_s.ownerUid) _snapOwnerUid = _s.ownerUid;
          if (_s.appliedDiscount !== undefined) _snapDiscount = _s.appliedDiscount;
          if (_s.siteDeposit) _snapDeposit = _s.siteDeposit;
          if (_s.prepayInput && _s.prepayInputVersion === PREPAY_INPUT_VERSION) _snapPrepayInput = _s.prepayInput;
          console.log('[capturePaypalOrder] order snapshot applied:', { orderID, product: _s.productType, hasExpectedUSD: _snapExpectedUSD != null });
        }
      }
    } catch (_snapErr) {
      console.warn('[capturePaypalOrder] order snapshot read failed before capture:', _snapErr.message);
      await reportError(_snapErr, true);
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err('Could not verify the order right now — please retry', 'ORDER_CHECK_UNAVAILABLE')));
    }
    // 5필드 전부 갖춘 바인딩만 통과(cart 형제 경로와 같은 헬퍼 — 반쪽 잠금 금지). 없으면 null.
    const _snapSlot = readSlotFields(_snapSlotBooking);
    // 클라가 슬롯 예약이라 주장했는가 — 바인딩이 없을 때 "비슬롯 상품(정상)" 과 "바인딩 유실/위조"
    // 를 구분하는 신호로만 쓴다. 이 값이 confirm 인자로 흘러가면 안 된다.
    const _bodyClaimsSlot = !!(tourId && tourSlotId && bookingDate);

    // PR #433 (Audit Y-H10 — 2026-05-16): AI Planner = 디지털 상품 → 쿠폰/프로모
    // reject. 이전엔 createPaypalOrder.js 만 검증해서 product='ai_planner_full'
    // + couponDocId 를 capture-time 에 보내면 booking 이 AI planner 로 기록되되
    // 쿠폰을 함께 소비하는 우회가 가능했다 (특히 createPaypalOrder 를 우회하는
    // PayPal Smart Buttons client-side order 흐름에서). createPaypalOrder 와
    // 동일 helper 호출로 양 endpoint 정책 통일.
    // r22: coupon id format checked BEFORE any attempt record exists — an id like 'x/y' makes the Firestore SDK throw while
    //   building the coupon path (after the record was created). Coupon ids are Firestore auto ids / slugs.
    //   2026-12-20: an order that knows its own discount ignores the coupon in this request, so its format refuses nothing.
    if (_snapDiscount === undefined && couponDocId != null && couponDocId !== '' && !/^[A-Za-z0-9_-]{1,128}$/.test(String(couponDocId))) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('Coupon is invalid', 'COUPON_INVALID')));
    }
    const aiPlannerGate = checkAiPlannerCouponPolicy({ product, promoCode, couponDocId });
    if (!aiPlannerGate.ok) {
      console.warn('[capturePaypalOrder] AI Planner coupon rejected at capture:', { orderID, ...aiPlannerGate.debug });
      res.writeHead(aiPlannerGate.status, JSON_CORS);
      return res.end(JSON.stringify(_err(aiPlannerGate.error, aiPlannerGate.code)));
    }

    console.log('[capturePaypalOrder] LIVE mode | hasEmail:', !!userEmail);

    // 🔴 Same-order authority (2026-10-10 recovery contract): the browser that created the order
    //   (HttpOnly capability cookie) or the authenticated owner. Proof is what lets a caller read, adopt or
    //   replay an EXISTING attempt: without it acquirePaymentAttempt (allowRecovery=false) answers an existing
    //   record with the generic DUPLICATE_ORDER and writes nothing, and a same-order reconcile is refused up
    //   front (403). A NORMAL first capture needs no proof (2026-10-20 payments review): a browser that blocks
    //   cookies must still be able to pay, exactly as before the recovery contract — the attempt record it
    //   creates is then closed to everyone without proof. A bare orderID is never authority to replay
    //   someone's order. Snapshots without digest/owner are the documented legacy boundary.
    let verifiedBuyerUid = await verifyTokenUid(req.headers?.authorization);
    const _recoverySnapshot = { recoveryDigest: _snapRecoveryDigest, ownerUid: _snapOwnerUid };
    const _sameOrderProven = isSameOrderProven({ req, flow: 'single', orderID, snapshot: _recoverySnapshot, verifiedUid: verifiedBuyerUid });
    // 🔴 2026-12-20: an order made by member A with a request signed in as member B is handled as a same-order check —
    //   no new attempt, A's saved input only, no contact data in the answer. No sign-in at all stays an ordinary first
    //   capture (2026-10-20 decision above).
    const _otherMember = isOtherMember(_recoverySnapshot, verifiedBuyerUid);
    const _askerUid = verifiedBuyerUid; // a replay below puts the saved member in its place
    // Same-order reconcile ({orderID, reconcile:true}): never starts a new attempt from a bare orderID.
    const _reconcileOnly = body.reconcile === true || _otherMember;
    if (body.reconcile === true && !_sameOrderProven && !isLegacyOpenSnapshot(_recoverySnapshot)) {
      res.writeHead(403, JSON_CORS);
      return res.end(JSON.stringify(_err('The original checkout session is required for this order', 'RECOVERY_AUTH_REQUIRED')));
    }
    // 공연 전용 밴 예약에는 주문 사본의 호텔·전화가 들어간다 → 예약의 회원도 주문 사본에서 온다(주문을 만들 때 로그인한 회원, 없으면 비회원 예약).
    //   누가 결제하든 바뀌지 않고, 요청에 적힌 이메일은 버린다.
    if (_snapVan) { verifiedBuyerUid = _snapOwnerUid; userEmail = _snapVan.ownerEmail; }
    if (_otherMember && !_sameOrderProven) {
      // Neither the owner nor the browser that made the order: one answer, whether or not a record exists yet. "Not captured"
      //   would clear the screen's pointer while the owner's own capture may still be on its way → a second payment.
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }

    // 1. Environment. P314 (2026-05-30): sandbox e2e 토글. capture = 실제 돈 빠지는 곳 → resolveIsSandbox
    // 이중 가드 (VERCEL_ENV!=='production' AND PAYPAL_ENV==='sandbox') 로 prod 무조건 live.
    // sandbox 결정 시 prod 로그에서 즉시 감지되도록 경고 (prod 에 찍히면 안 됨).
    // r19: the OAuth token is fetched only AFTER the attempt record decided (a voided order => zero provider calls).
    const _isSandboxCapture = resolveIsSandbox();
    if (_isSandboxCapture) console.warn('[capturePaypalOrder] ⚠️ SANDBOX MODE — 실제 결제 아님 (preview e2e)');

    // 1.5 Duplicate orderID guard — used_paypal_orders 중복 방지.
    //
    // PR #425 (Audit CY1 — 2026-05-14): 이전엔 read-then-set non-atomic +
    // 캡처 성공 전 영구 lock. 두 가지 버그:
    //   (a) race — 동일 orderID 동시 호출 시 둘 다 .get() 통과 → 이중 capture
    //       → 같은 카드에서 두 번 청구.
    //   (b) capture fail 후 영구 lock — 네트워크 일시 장애로 capture 실패해도
    //       used_paypal_orders 가 남아 사용자가 재시도 시 DUPLICATE_ORDER.
    // 이제 트랜잭션으로 lock 을 acquire + capture 후 status 업데이트 +
    // capture 실패 시 lock 삭제 (재시도 허용).
    const dbForLock = initAdminDb('capturePaypalOrder');
    if (!dbForLock) throw new Error('Firestore unavailable — check FIREBASE_* env vars');

    // 1.6 쿠폰 PRE-LOCK — PR #427 (Audit CY4 — 2026-05-14).
    //
    // 이전엔 capture 성공 후에 쿠폰을 isUsed=true 로 마킹했음. 두 가지 race
    // 상황에서 사용자가 손해:
    //   A) 두 요청이 동시 진입 → 둘 다 createPaypalOrder 단계에서 쿠폰 검증
    //      통과 → 둘 다 capture 성공 → 한 명은 mark 성공, 다른 한 명은
    //      COUPON_ALREADY_USED. 패자는 PayPal 에 결제됐는데 할인 안 받음 →
    //      운영자가 수동으로 차액 환불해야 함.
    //   B) 사용자가 결제 진행 중 다른 탭/세션에서 같은 쿠폰을 별도 booking 에
    //      사용 → A 와 동일.
    //
    // 이제 capture 호출 전에 쿠폰을 트랜잭션으로 선점 (isUsed=true). 트랜잭션
    // 실패 시 즉시 409 반환 + used_paypal_orders lock 해제 → 사용자가 다른
    // 쿠폰 / 쿠폰 없이 재시도 가능. capture 실패 시 쿠폰 + lock 둘 다 해제 →
    // 정상적인 재시도 흐름 보장.
    // 🔴 돈 버그 fix (2026-06-14): 쿠폰 소진(isUsed=true)을 createPaypalOrder 청구 게이트와
    //   동일한 FEATURE_DISCOUNT_V2 조건으로 게이트. v2 OFF(현 prod 기본)면 createPaypalOrder.js:237
    //   가 청구가에 할인을 반영 안 함(=정가 청구) → capture 가 v2 게이트 없이 쿠폰을 burn 하면
    //   화면 5%할인가/실제 정가청구/1회용 쿠폰 소진 = 표시≠청구 + 쿠폰 손실. v2 OFF 시 couponLockRef
    //   를 null 로 유지 → 소진 스킵(쿠폰 보존). v2 ON 시에만 정상 pre-lock/소진. (프론트 피커도
    //   discountV2 OFF면 숨김 → 3경로 일관: 정가·미노출·미소진.)
    //   2026-12-20: 쿠폰으로 이미 깎은 주문은 그 뒤 플래그가 꺼져도 소진한다(깎음 = 소진).
    const discountV2 = featureEnabled(process.env.FEATURE_DISCOUNT_V2) || !!(_snapDiscount && _snapDiscount.couponDocId);
    // 🔴 IDOR fix (버그헌트 2026-06-19): couponUserId 는 body 값. 정의만 있고 미호출이던
    //   토큰 검증(verifyTokenUid)을 연결 — 요청자 토큰 uid 가 couponUserId 와 일치할 때만 쿠폰
    //   경로 허용. 불일치/토큰없음이면 쿠폰 소진 스킵(결제는 계속) → 타인 1회용 쿠폰 강제소진 차단.
    //   프론트는 authFetch 로 토큰 전송 = 정상 쿠폰 결제 무영향, 게스트(#969)는 쿠폰 없어 무관.
    let _couponOwnerVerified = false;
    if (couponDocId && couponUserId) {
      _couponOwnerVerified = !!verifiedBuyerUid && verifiedBuyerUid === couponUserId;
      if (!_couponOwnerVerified) {
        console.warn('[capturePaypalOrder] coupon ownership mismatch — 쿠폰 경로 스킵(IDOR 가드):', orderID);
      }
    }
    // 🔴 2026-12-20: 새 주문은 주문 때 실제로 깎은 할인만 쓴다 — 쿠폰 선점·소진·해제, 프로모 집계, 예약 표시 모두.
    //   요청이 보낸 쿠폰·코드·로그인 상태는 결과를 바꾸지 못한다. 쿠폰 소유는 주문을 만들 때 확인됐다(ownerUid).
    //   칸이 없는 옛 주문은 위 규칙 그대로. 복구가 저장된 입력을 되살린 뒤에도 한 번 더 부른다.
    const useOrderDiscount = () => {
      if (_snapDiscount === undefined) return;
      couponDocId = (_snapDiscount && _snapDiscount.couponDocId) || null;
      couponUserId = couponDocId ? _snapOwnerUid : null;
      _couponOwnerVerified = !!couponDocId;
      promoCode = (_snapDiscount && _snapDiscount.promoCode) || null;
      couponApplied = !!_snapDiscount;
    };
    useOrderDiscount();
    let bookingAttribution = sanitizeAttribution(attribution);
    // Hotel referral code: rule-checked, never throws (bad value → null → field omitted).
    // Production saves it only when FEATURE_STAY_REFERRAL=true — turn on after the #1555 privacy revision takes effect (KST).
    //   Preview/local stay on for the sandbox test. Off → null → no field anywhere (booking, intent); payment unaffected.
    let bookingStayCode = (process.env.VERCEL_ENV !== 'production' || featureEnabled(process.env.FEATURE_STAY_REFERRAL))
      ? sanitizeStayCode(stayCode) : null;
    // 🔴 Immutable pre-capture intent: everything a replay needs, frozen BEFORE any PayPal call.
    //   Storage/oversize/validation failure => zero capture calls. A retry never replaces these values.
    let intent;
    try {
      intent = validateIntent({
        version: 1,
        body: {
          product, tourDate, tourTime, pickupLocation, dropoffLocation, paxCount, vehicleType, customerPhone,
          couponApplied: !!couponApplied, memo, itineraryData: itineraryData || null, userEmail: userEmail || '',
          airport: airport || null, promoCode: promoCode || null, language: language || null,
          termsAgreed: termsAgreed === true, termsAgreedAt: termsAgreedAt || '',
          marketingConsent: marketingConsent === true, marketingConsentAt: marketingConsentAt || '',
          attribution: bookingAttribution || null,
          bookerLastName, bookerFirstName, bookerEmail,
          stayCode: bookingStayCode || null,
          ...(_snapVan ? { van: { concertVan: _snapVan.concertVan, pickupTime: _snapVan.pickupTime } } : {}), // with the rest of this input: the whole van booking
          bodyClaimsSlot: _bodyClaimsSlot, bodySlot: { tourId: tourId || null, tourSlotId: tourSlotId || null, bookingDate: bookingDate || null, slotCapacity: slotCapacity || null },
        },
        uid: verifiedBuyerUid || null,
        coupon: (discountV2 && couponDocId && couponUserId && _couponOwnerVerified) ? { couponDocId, couponUserId } : null,
        discountV2: discountV2 === true,
      });
    } catch (intentErr) {
      console.warn('[capturePaypalOrder] intent rejected before capture:', intentErr.message);
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(intentErr.message, intentErr.code || 'RECOVERY_INTENT_INVALID')));
    }

    // 🔴 2026-10-26 B6-1: AI 플래너(풀) 결제 전 재검사 판정 — snapshot·식당 자료만 필요하므로 시도 기록을 만들기 **전에** 계산(r3):
    //   계산이 터지면 기록이 'none' 으로 남아 영구 미결이 되던 경로 차단. 실패는 판정(503 표시)으로 바꿔 아래 분기가 처리한다.
    //   검사 = 저장 입력의 출발일 > KST 오늘(생성 단계와 같은 함수) + 식이 커버리지. 정규 입력 없는 옛 미결제 주문도 거부.
    let preCaptureBlock = null;
    if (!_settling && isPrepayCheckedProduct(product)) { // a settle run never charges — nothing to refuse
      try {
        const tooSoon = _snapPrepayInput ? startDateTooSoon(_snapPrepayInput.startDate) : null;
        if (!_snapPrepayInput) {
          preCaptureBlock = { status: 409, code: 'PREPAY_INPUT_MISSING', message: 'This planner order predates the pre-payment check. Please create a new order.' };
        } else if (tooSoon) {
          preCaptureBlock = { status: 400, code: 'PLANNER_DATE_TOO_SOON', message: 'Start date must be tomorrow or later', details: `Requested: ${tooSoon.reqStartDate}, today KST: ${tooSoon.todayKST}` };
        } else {
          const foodIndex = _snapPrepayInput.diets?.length ? await loadPrepayFoodIndex() : null;
          const coverage = checkPrepayCoverage(_snapPrepayInput, foodIndex);
          if (!coverage.ok) preCaptureBlock = coverage;
        }
      } catch (checkErr) {
        console.error('[capturePaypalOrder] pre-capture check failed (treated as a refusal, retry later):', orderID, checkErr.message);
        preCaptureBlock = { status: 503, code: checkErr.code === 'PREPAY_CHECK_UNAVAILABLE' ? checkErr.code : 'ORDER_CHECK_UNAVAILABLE', message: 'Could not verify the order right now — please retry', unavailable: true };
      }
    }

    // 1.5 Attempt record = the old used_paypal_orders lock, now carrying the intent + exclusive claim.
    const _environment = _isSandboxCapture ? 'sandbox' : 'live';
    const acquired = await acquirePaymentAttempt({
      db: dbForLock, orderID, flow: 'single', environment: _environment, requestKey: `${orderID}-cap`,
      intent, userEmail, product: product || 'unknown', createIfMissing: !_reconcileOnly, allowRecovery: _sameOrderProven,
      intentProven: _sameOrderProven, // r22 S1: who wrote this input
      adoptLegacy: !_otherMember,
    });
    if (acquired.kind === 'voided') {
      // r19 tombstone: proven nonpayment, permanently closed — same answer for a new capture and a check, zero provider calls.
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(orderVoidedResponse({ orderID, flow: 'single', reason: (acquired.lock || {}).reason })));
    }
    // r19: "no record right now" is not proof — read PayPal, then void in a transaction only if still absent.
    //   r22: also the end of a same-order check that refused to replay an unproven input (record deleted first, below).
    const answerAbsent = async () => {
      const out = await resolveAbsentAttempt({
        db: dbForLock, orderID, flow: 'single', environment: _environment, proven: _sameOrderProven,
        // 2026-12-20: the lost record may have reserved the coupon this order was charged with (older orders: unchanged).
        releaseCoupon: _snapDiscount && couponDocId && couponUserId
          ? dbForLock.collection('users').doc(couponUserId).collection('coupons').doc(couponDocId) : null,
        lookupOrder: async () => {
          const token = await getPaypalAccessToken(_isSandboxCapture);
          return fetchPaypalOrder({ baseUrl: token.baseUrl, accessToken: token.accessToken, orderID });
        },
      });
      if (out.alert) {
        await settleAlert(throttledTelegramAlert({
          key: `single-absent-captured-${orderID}`, channel: 'admin', severity: 'critical',
          message: paymentAlertText(out.alert === 'booked-but-paypal-says-not-paid' ? 'bookedNotPaid' : 'paidNoRecord', { ref: orderID, trip: _snapTrip, tech: [out.alert] }),
          context: { orderID, reason: out.alert },
        }));
      }
      res.writeHead(out.status, JSON_CORS);
      // 2026-12-22 Astra final review #6 / extra review #2: an answer read back from the record goes through the same filter as a replay.
      return res.end(JSON.stringify(mayShowOrderDetails({ snapshot: _recoverySnapshot, intent: null, askerUid: _askerUid, later: true }) ? out.body : withoutOrderDetails(out.body)));
    };
    if (acquired.kind === 'absent') return answerAbsent();
    if (acquired.kind === 'unauthorized') {
      // Existing attempt but no proof of same-order ownership: generic answer, no private data, no writes.
      console.warn('[capturePaypalOrder] recovery refused without same-order proof:', orderID);
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }
    if (acquired.kind === 'finalized') {
      // Same authorized caller asking again after completion: replay the recorded minimal answer.
      const stored = acquired.lock.finalResponse || { status: 200, body: _ok({ orderID, message: 'Booking already confirmed.' }) };
      let replayBody = { ...stored.body, replayed: true };
      let replayStatus = stored.status || 200;
      // 2026-12-25: 그 뒤 예약이 취소·환불됐으면 옛 "확정" 답을 돌려주지 않는다. 예약을 못 읽으면 확정이라고 하지 않고 확인 중이라고 한다.
      try {
        const now = await answerFromBooking({ db: dbForLock, orderID, flow: 'single', lock: acquired.lock });
        if (now) { replayBody = { ...now.body, replayed: true }; replayStatus = now.status; }
      } catch (readErr) {
        console.warn('[capturePaypalOrder] booking not readable on replay — answered as checking:', orderID, readErr.message);
        replayBody = pendingPaymentResponse({ orderID, flow: 'single', ...paymentState(acquired.lock) });
        replayStatus = 202;
      }
      // 2026-12-22 (Astra re-review #6): a browser record saved without its product learns it from the order itself.
      if (_snapProductType && replayBody.data && typeof replayBody.data === 'object' && !replayBody.data.productType) {
        replayBody = { ...replayBody, data: { ...replayBody.data, productType: _snapProductType } };
      }
      // 2026-10-21 (review item C): a finalized promo-limit record answered without refund proof keeps the
      // customer's recovery pointer alive. If a strict full-refund proof for THIS verified capture now exists
      // (webhook/cancel/auto-refund), surface it; otherwise the stored body is replayed unchanged. Read-only.
      if (replayBody.code === 'PROMO_LIMIT_EXCEEDED' && !replayBody.refundID) {
        const proof = await readFullRefundProof({ db: dbForLock, orderID });
        if (fullRefundProofMatchesCapture(proof, acquired.lock)) {
          replayBody = { ...replayBody, orderID, finalized: true, paymentStatus: 'REFUNDED', refundID: proof.refundIDs.join('+') };
        }
      }
      // 2026-12-22 Astra 3rd review #2, final review #5, extra review #2: an order asked again (a shared browser's next visitor, or
      //   another member, may ask) has no amount, contact or refund details unless the order's own member asks.
      if (!mayShowOrderDetails({ snapshot: _recoverySnapshot, intent: acquired.lock.intent, askerUid: _askerUid, later: true })) replayBody = withoutOrderDetails(replayBody);
      res.writeHead(replayStatus, JSON_CORS);
      return res.end(JSON.stringify(replayBody));
    }
    if (acquired.kind === 'duplicate') {
      if (acquired.lock.reviewQuarantined === true) {
        const conflict = acquired.lock.voidConflict;
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(buildPaymentReviewResponse({ orderID,
          capture: conflict ? { purchase_units: [{ payments: { captures: [{ status: 'COMPLETED' }] } }] } : undefined,
        })));
      }
      console.warn('[capturePaypalOrder] duplicate orderID blocked:', orderID);
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order already processed', 'DUPLICATE_ORDER')));
    }
    if (acquired.kind === 'in_progress') {
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', ...paymentState(acquired.lock), inProgress: true })));
    }
    if (acquired.kind === 'cross_flow') {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart orders must be paid through cart checkout', 'CROSS_FLOW_ORDER')));
    }
    if (acquired.kind === 'environment') {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('Order belongs to a different PayPal environment', 'ORDER_ENVIRONMENT_MISMATCH')));
    }
    const attempt = acquired.attempt;
    preCapture.attempt = attempt; preCapture.proven = _sameOrderProven;
    const stages = (attempt.lock && attempt.lock.stages) || {};
    const promoTrace = { promoStageUnknown: (attempt.lock || {}).promoStageUnknown, promoToldAtMs: (attempt.lock || {}).promoToldAtMs, seatToldAtMs: (attempt.lock || {}).seatToldAtMs, stages }; // for paymentState: was the order handed to the operator?
    // r21: 아직 PayPal 에 capture POST 를 보낸 적 없는 기록(captureState 'none')을 이어받은 요청 = 새 시도 — 쿠폰 거절은 종결,
    //   (전체 capture 요청이면) intent 는 지금 요청 것. "복구 중엔 쿠폰 실패여도 계속"은 posted/unknown(돈이 잡혔을 수 있음)에만.
    const beforePost = !!attempt.recovering && (attempt.lock || {}).captureState === 'none';
    // 🔴 2026-12-20: a record written before this change can hold ANOTHER member's input. It is never replayed — no new charge,
    //   no booking under that member. Nothing sent to PayPal yet: the owner's full request replaces it, a check deletes it (both
    //   below). Otherwise the record stays as it is and the operator decides.
    const _savedByOther = !!attempt.recovering && isOtherMember(_recoverySnapshot, attempt.lock.intent && attempt.lock.intent.uid);
    if (_savedByOther && !beforePost) {
      if (attempt.lock.settleOpen === true) await updateAttempt(attempt, { settleOpen: false }).catch(() => {}); // the operator decides — not the settle sweep
      await releaseAttemptClaim(attempt);
      await settleAlert(throttledTelegramAlert({
        key: `single-other-member-${orderID}`, channel: 'admin', severity: 'critical',
        message: paymentAlertText('otherMember', { ref: orderID, trip: _snapTrip, tech: ['OTHER_MEMBER'] }),
        context: { orderID },
      }));
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', ...paymentState(attempt.lock), review: true })));
    }
    // r21: 일시 오류(OAuth·사전 확인·쿠폰 인프라) — 증명 있는 요청은 claim 만 해제(같은 주문 재시도), 증명 없는 요청은 기록 삭제
    //   (orderID 만 아는 사람의 입력이 남아 주인 결제에 재사용되지 않고, 쿠키 없는 손님도 같은 주문을 다시 시도할 수 있다).
    //   2026-12-20 releaseCoupon: 쿠폰 선점이 저장됐는데 응답만 끊긴 경우 — 기록을 지울 때 이 주문이 잡은 쿠폰도 같이 푼다.
    const releaseTransient = async (releaseCoupon = null) => {
      if (_sameOrderProven) { await releaseAttemptClaim(attempt); return; }
      try { await discardAttempt(attempt, 'transient', { voidOrder: false, releaseCoupon }); } catch { await releaseAttemptClaim(attempt); }
    };
    const bookingNow = async () => (await dbForLock.collection('bookings').doc(orderID).get()).data() || {};
    let accessToken; let PAYPAL_BASE_URL;
    try {
      if (!(await endsWithoutPaypal(attempt, [orderID]).catch(() => false))) ({ accessToken, baseUrl: PAYPAL_BASE_URL } = await getPaypalAccessToken(_isSandboxCapture));
    } catch (tokenErr) {
      await releaseTransient(); // no POST happened
      throw tokenErr;
    }
    // r19: proven nonpayment => tombstone. A failed void (claim lost / money evidence) is never answered NOT_CAPTURED.
    //   r20: only a request WITH same-order proof writes the tombstone; without proof the attempt is just deleted (r18) —
    //   knowing an orderID must not let anyone void someone else's order. releaseCoupon = same transaction.
    const voidOrUnknown = async (reason, releaseCoupon = null) => {
      try { await discardAttempt(attempt, reason, { voidOrder: _sameOrderProven, releaseCoupon }); return true; } catch (voidErr) {
        console.warn('[capturePaypalOrder] void tombstone not written — answering UNKNOWN:', orderID, voidErr.message);
        return false;
      }
    };
    const unknownResponse = () => {
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN' })));
    };
    // r22 S1: a same-order check (no input of its own) never replays an input that was written WITHOUT same-order proof.
    //   Only a POST-less record (captureState 'none', no capture/booking evidence) is involved: it is deleted (claim-checked) and
    //   the check ends on the normal absent path (PayPal GET → tombstone / paid / UNKNOWN) — no endless "check" loop.
    //   A failed delete = UNKNOWN. posted/unknown records are never deleted (they never reach this branch).
    //   r23: only an EXPLICIT false is unproven — a record written before r22 (no field) is replayed exactly like main does.
    //   The coupon this record's input reserved is released in the same transaction (only while still held by this orderID).
    //   2026-12-20: an order that knows its own discount releases exactly that coupon. There, and for another member's record, any
    //   member id that fits a document path is accepted (a Firebase uid may hold other characters).
    if (beforePost && _reconcileOnly && (attempt.lock.intentProven === false || _savedByOther)) {
      const savedCoupon = _snapDiscount !== undefined ? (couponDocId ? { couponDocId, couponUserId } : null) : attempt.lock.intent && attempt.lock.intent.coupon;
      const uidFormat = _snapDiscount !== undefined || _savedByOther ? /^[^/]{1,128}$/ : /^[A-Za-z0-9_-]{1,128}$/;
      const savedCouponRef = savedCoupon && /^[A-Za-z0-9_-]{1,128}$/.test(String(savedCoupon.couponDocId)) && uidFormat.test(String(savedCoupon.couponUserId))
        ? dbForLock.collection('users').doc(savedCoupon.couponUserId).collection('coupons').doc(savedCoupon.couponDocId) : null;
      try { await discardAttempt(attempt, 'unproven-intent', { voidOrder: false, releaseCoupon: savedCouponRef }); } catch (delErr) {
        console.warn('[capturePaypalOrder] unproven input not deleted — answering UNKNOWN:', orderID, delErr.message);
        return unknownResponse();
      }
      preCapture.attempt = null;
      return answerAbsent();
    }

    // 🔴 2026-10-26 B6-1: AI 플래너(풀) — **새 capture POST 직전** 저장 입력으로 식이 커버리지 재검사(주문 후 자료가
    //   바뀌었을 수 있다). postCapture 안에서 던지면 '결제 결과 불명'이 되므로 그 앞의 명시적 사전 거부 분기다.
    //   - 이미 capture 검증된 시도 = 재검사 없음(결제된 주문의 조회·복구는 그대로). 판정은 시도 기록 전에 계산(위).
    //   - 거부 판정 시 상태기계(r3 — 시간 경과는 미결제 증거가 아니다, Astra·적대적 r2 재현):
    //     · POST 한 적 없는 새 시도 → PayPal 호출 0회, 시도 기록 삭제, 거부(판정 계산 실패면 503).
    //     · POST 했거나 결과 불명(posted/unknown/복구) → 조회. COMPLETED = 결제 기록·복구(새 capture POST 금지 —
    //       reconcileCapture forbidPost). PayPal 명시적 종결(VOIDED)만 미결제 증명 → 정리·NOT_CAPTURED.
    //       그 밖(APPROVED·PAYER_ACTION_REQUIRED·조회 불명 …) = 기록 유지 + captureState 'unknown' + 운영자 알림 + 202.
    let forbidCapturePost = false;
    let preCaptureLookup = null;
    if (preCaptureBlock && !(attempt.lock && attempt.lock.captureVerified)) {
      const lock = attempt.lock || {};
      // r4: captureState 'none' = POST 한 적 없음(reconcileCapture 는 POST 전에 'posted' 를 커밋하고, 옛 작업자는 claimToken 이
      //   바뀌어 'posted' 를 쓸 수 없다 — CLAIM_LOST). 복구 중인 기록이어도 'none' 이면 정리할 수 있다.
      const neverPosted = lock.captureState === 'none'
        || (!attempt.recovering && lock.captureState !== 'posted' && lock.captureState !== 'unknown');
      const lookup = neverPosted ? null : await fetchPaypalOrder({ baseUrl: PAYPAL_BASE_URL, accessToken, orderID });
      if (lookup && lookup.state === 'captured') {
        console.warn('[capturePaypalOrder] pre-capture block after a completed capture — recording payment, no new POST:', orderID, preCaptureBlock.code);
        forbidCapturePost = true;
        preCaptureLookup = lookup;
      } else if (lookup && !(lookup.state === 'not_captured' && lookup.reason === 'order-VOIDED')) {
        const reason = `pre-capture-${preCaptureBlock.code}:${lookup.state}${lookup.reason ? `-${lookup.reason}` : ''}`;
        console.warn('[capturePaypalOrder] pre-capture block on a posted/unknown attempt — record kept, no POST:', orderID, reason);
        await updateAttempt(attempt, { captureState: 'unknown', lastUnknownReason: reason, lastUnknownAtMs: Date.now() }).catch(() => {});
        await releaseAttemptClaim(attempt);
        if (!await settleWillFollow(dbForLock, orderID)) await settleAlert(throttledTelegramAlert({
          key: `single-capture-unknown-${orderID}`, channel: 'admin', severity: 'warning',
          message: paymentAlertText('paymentUnknownStopped', { ref: orderID, trip: _snapTrip, tech: ['PRE_CAPTURE_BLOCK', reason] }),
          context: { orderID, reason },
        }));
        res.writeHead(202, JSON_CORS);
        return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN' })));
      } else {
        if (preCaptureBlock.unavailable) {
          // r20: a temporary check failure is not proof of nonpayment — like an OAuth failure, only the claim is released
          //   (record stays as before any POST; the same order can be retried). Never a tombstone.
          await releaseTransient(); // r21: 무증명이면 기록 삭제
          console.warn('[capturePaypalOrder] AI planner pre-capture check unavailable — claim released, no capture:', orderID);
          res.writeHead(503, JSON_CORS);
          return res.end(JSON.stringify(_err(preCaptureBlock.message, preCaptureBlock.code)));
        }
        if (!(await voidOrUnknown(preCaptureBlock.code))) return unknownResponse();
        console.warn('[capturePaypalOrder] AI planner pre-capture block — no capture:', orderID, preCaptureBlock.code, preCaptureBlock.details || '');
        // 돈이 움직이지 않았음을 증명하는 기존 '미결제' 응답 모양 — 클라 복구 포인터가 풀리고 새 결제가 가능하다.
        //   preCaptureCode 로 사유(커버리지 불가·출발일·옛 주문)를 알려 손님 언어 안내를 고르게 한다.
        res.writeHead(preCaptureBlock.status, JSON_CORS);
        return res.end(JSON.stringify({
          ...notCapturedResponse({ orderID, flow: 'single', reason: preCaptureBlock.code }),
          error: preCaptureBlock.message, preCaptureCode: preCaptureBlock.code,
          ...(preCaptureBlock.details ? { details: preCaptureBlock.details } : {}),
        }));
      }
    }
    if (beforePost && !_reconcileOnly) {
      // r21: POST 전 기록을 이어받은 전체 capture 요청(증명 있는 요청만 기존 기록을 이어받는다) — 저장된 intent 대신 이 요청의 intent.
      //   같은 주문 확인(reconcile, 예약 입력 없음)은 저장된 intent 를 그대로 쓴다(아래).
      //   r22 S2: the `intent` field is replaced WHOLE (no sub-field of the previous input survives), intentProven = true.
      //   r26: the saved coupon changes only when THIS request proves the change — its coupon owner is Bearer-verified and it is
      //   a different coupon, or the verified coupon owner sent no coupon. Otherwise (e.g. cookie only, no Bearer: intent.coupon
      //   computed null) the saved coupon stays in the input and is used, as main replays it (replaceAttemptIntent then keeps it).
      const prevCoupon = attempt.lock.intent && attempt.lock.intent.coupon;
      if (prevCoupon && _snapDiscount === undefined) {
        const changedVerified = !!intent.coupon && _couponOwnerVerified;
        const droppedVerified = !couponDocId && !!verifiedBuyerUid && verifiedBuyerUid === prevCoupon.couponUserId;
        if (!changedVerified && !droppedVerified) {
          intent = { ...intent, coupon: prevCoupon };
          couponDocId = prevCoupon.couponDocId; couponUserId = prevCoupon.couponUserId; _couponOwnerVerified = true;
        }
      }
      try {
        await replaceAttemptIntent(attempt, { intent, userEmail, product: product || 'unknown', intentProven: true });
      } catch (intentErr) {
        console.warn('[capturePaypalOrder] intent replace before POST failed — answering UNKNOWN:', orderID, intentErr.message);
        return unknownResponse();
      }
    } else if (attempt.recovering) {
      // Replay uses ONLY the saved intent — capture-time body and identity never replace it.
      const saved = attempt.lock.intent;
      ({ product, tourDate, tourTime, pickupLocation, dropoffLocation, paxCount, vehicleType, customerPhone,
        couponApplied, memo, itineraryData, userEmail, airport, promoCode, language,
        termsAgreed, termsAgreedAt, marketingConsent, marketingConsentAt } = saved.body);
      // 2026-12-11 ①: an intent saved before the booker fields existed has none → PayPal fallback.
      bookerLastName = saved.body.bookerLastName || '';
      bookerFirstName = saved.body.bookerFirstName || '';
      bookerEmail = saved.body.bookerEmail || '';
      // 2026-12-12 (운영자 결정 C·2): 배포 전에 얼린 intent 는 원문 → 여기서 한 번 더(두 번 돌려도 같은 결과).
      emptiedPlaces = emptiedPlaceNames(pickupLocation, dropoffLocation);
      pickupLocation = cleanPickupText(pickupLocation);
      dropoffLocation = cleanPickupText(dropoffLocation);
      verifiedBuyerUid = saved.uid || null;
      bookingAttribution = saved.body.attribution || null;
      bookingStayCode = sanitizeStayCode(saved.body.stayCode);
      if (saved.body.van) _snapVan = { ...saved.body.van, tourDate, tourTime }; // also when the order copy broke after the charge had started
      couponDocId = saved.coupon ? saved.coupon.couponDocId : null;
      couponUserId = saved.coupon ? saved.coupon.couponUserId : null;
      _couponOwnerVerified = !!saved.coupon;
      useOrderDiscount();
      intent = saved;
    }
    const couponLockRef = (discountV2 && couponDocId && couponUserId && _couponOwnerVerified)
      ? dbForLock.collection('users').doc(couponUserId)
          .collection('coupons').doc(couponDocId)
      : null;
    // 2026-12-20: 결제가 이미 확인됐거나 결제 검토로 넘어간 주문은 쿠폰을 새로 잡지 않는다 — 결제 전에 잡은 것은 그대로 있고,
    //   담당자가 (환불하면서) 돌려준 쿠폰을 "같은 주문 확인" 한 번이 다시 가져가면 안 된다.
    //   A settle run charges nothing, so it holds nothing new either (the charge it follows already held the coupon).
    if (couponLockRef && !_settling && attempt.lock.reviewQuarantined !== true && !attempt.lock.captureVerified) {
      try {
        await dbForLock.runTransaction(async (tx) => {
          const snap = await tx.get(couponLockRef);
          if (!snap.exists) throw new Error('COUPON_NOT_FOUND');
          const data = snap.data() || {};
          if (data.isRevoked === true) throw new Error('COUPON_REVOKED');
          const state = couponStateFor(data, orderID);
          if (state === 'other') {
            // 다른 orderID 가 이미 점유. 같은 orderID 면 idempotent 재시도로 간주.
            throw new Error('COUPON_ALREADY_USED');
          }
          if (state === 'spent') return; // this order was already paid with it — never "in flight" again
          tx.update(couponLockRef, {
            isUsed: true,
            usedAt: FieldValue.serverTimestamp(),
            usedOrderID: orderID,
            // pendingCapture flag — capture 실패 시 자동 rollback 의 신호.
            // capture 성공 후 false 로 변경.
            pendingCapture: true,
          });
        });
        console.log('[capturePaypalOrder] coupon pre-locked:', couponDocId);
        preCapture.coupon = couponLockRef;
      } catch (couponErr) {
        const code = couponErr.message || 'UNKNOWN';
        console.warn('[capturePaypalOrder] coupon pre-lock failed:', code, '| orderID:', orderID);
        const maybePosted = attempt.recovering && !beforePost;
        // 2026-12-20: "no payment sent" is only what THIS record says — an earlier record of a paid order can be lost. An order that
        //   knows its discount asks PayPal before a refused coupon closes it for good (older orders: unchanged).
        const lookup = !maybePosted && _snapDiscount !== undefined && COUPON_REJECTIONS.includes(code)
          ? await fetchPaypalOrder({ baseUrl: PAYPAL_BASE_URL, accessToken, orderID }) : null;
        const alreadyPaid = !!lookup && lookup.state === 'captured';
        if (alreadyPaid) preCaptureLookup = lookup;
        if (maybePosted || alreadyPaid) {
          // Money may already be captured (posted/unknown) — never abandon the order over a coupon; operator decides.
          //   r21: a record that never POSTed is a new attempt — its coupon errors follow the fresh rules below.
          //   2026-12-20: an order charged with this coupon's discount only finishes a payment already made — no new POST
          //   without the coupon (APPROVED → UNKNOWN, the next check tries the coupon again).
          if (_snapDiscount !== undefined) forbidCapturePost = true;
          console.error('[capturePaypalOrder] coupon pre-lock failed during recovery — continuing without coupon:', orderID);
          await settleAlert(notifyOperator('coupon-race', paymentAlertText(forbidCapturePost ? 'couponNotHeldNoCharge' : 'couponNotHeld', { ref: orderID, trip: _snapTrip, tech: [code, '복구 중 쿠폰 선점 실패'] }), { skipPrefix: true }));
        } else if (!COUPON_REJECTIONS.includes(code)) {
          // r20: Firestore/네트워크 등 일시 오류 = 미결제 증거 아님 — 묘비 없음, 원문은 응답에 넣지 않는다.
          //   r21: 증명 있으면 claim 해제(같은 주문 재시도), 없으면 기록 삭제(releaseTransient).
          await releaseTransient(_snapDiscount === undefined ? null : couponLockRef);
          await reportError(couponErr, true);
          res.writeHead(503, JSON_CORS);
          return res.end(JSON.stringify(_err('Could not reserve the coupon right now — please retry', 'COUPON_CHECK_UNAVAILABLE')));
        } else if (lookup && lookup.state === 'unknown') {
          await releaseTransient(couponLockRef);
          return unknownResponse(); // paid or not is not known: nothing closed, no "pay again" — the next check asks again
        } else {
          // capture 0회 — 쿠폰 사업 규칙 거절만 최종: 이 주문은 묘비(증명 없는 요청이면 기록 삭제), 다시 결제 = 새 주문. 실패 = UNKNOWN.
          //   2026-12-20: 앞선 시도가 이미 선점해 둔 쿠폰(예: 그 뒤 취소됨)이면 같이 해제한다(이 주문이 잡은 것만, 옛 주문은 전과 같게).
          if (!(await voidOrUnknown(`coupon-${code}`, _snapDiscount === undefined ? null : couponLockRef))) return unknownResponse();
        // 운영자 알림 — 쿠폰 race 발생을 인지 (수동 환불 불필요 — capture 안 일어났음).
        await settleAlert(notifyOperator('coupon-race',
          paymentAlertText('couponRefused', { ref: orderID, trip: _snapTrip, tech: [code, couponDocId, `uid ${couponUserId.slice(0, 8)}`] }), { skipPrefix: true }
        ));
          res.writeHead(409, JSON_CORS);
          const refusal = `Coupon unavailable: ${code}`;
          if (_snapDiscount === undefined) return res.end(JSON.stringify(_err(refusal, code)));
          // 2026-12-20: not charged, and this order is closed — said the way the screen understands it. Without cookie and sign-in it
          //   cannot ask again (403) and would keep "checking your payment" in the way of a new order.
          return res.end(JSON.stringify({ ...notCapturedResponse({ orderID, flow: 'single', reason: `coupon-${code}` }), error: refusal }));
        }
      }
    }

    // 2. Capture / reconcile. Existing or unknown attempts GET the order first; a fresh attempt POSTs
    //    under the exclusive claim with the stable idempotency key. Timeout / 5xx / bad JSON keep the
    //    order lock AND the coupon reservation (UNKNOWN, 202). Only provider-proven nonpayment releases.
    const postCapture = async () => {
      const captureRes = await fetch(`${PAYPAL_BASE_URL}/v2/checkout/orders/${orderID}/capture`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          // P790 (2026-06-03): PayPal 공식 멱등성 헤더 — 재시도/복구는 항상 같은 키를 쓴다.
          'PayPal-Request-Id': `${orderID}-cap`,
        },
        signal: AbortSignal.timeout(25_000),
      });
      const text = await captureRes.text();
      let body = null; let parseError = null;
      try { body = JSON.parse(text); } catch (e) { parseError = e.message; }
      return { status: captureRes.status, body, parseError };
    };
    preCapture.attempt = null; preCapture.mayCharge = true; // from here a capture POST may be sent — never delete the record on an exception
    // 공연 전용 밴: 주문은 마감 전에 만들고 청구가 마감 뒤면, 막 결제한 손님이 환불을 못 받는다 → 청구하지 않는다. 보는 자리는 청구 바로 앞 하나뿐.
    //   그 사이 공연이 바뀌었거나 판매를 멈췄어도 같다. 이미 시작한 청구는 저장된 입력으로 끝까지 처리한다.
    // 주문을 만든 뒤 운영자가 그 날을 막았어도 같다(운영 달력 = day-blocks.js). 돈이 움직이기 전이라 청구하지 않고 끝낸다.
    //   앞서 보낸 청구가 아직 안 된 주문을 다시 확인할 때도 새로 청구하지 않는다(공연 밴은 이미 시작한 청구를 끝까지 처리한다).
    const refuseCharge = async ({ retry }) => (
      (_snapVan === null || retry ? null : concertVanChargeRefusal(_snapVan, loadConcerts()))
      || (await blockedTripStart(_db, _snapTrip || {}) ? 'DATE_UNAVAILABLE' : null)
    );
    // 2026-12-22 Astra 3rd/final review #1 (KNOWN-RISKS §14): a same-order check of an order that came back from a browser record
    //   (lookupOnly), or of an order whose booking this browser paid with ANOTHER order later, only looks the order up — its charge is
    //   never sent from here. Paid at PayPal = recorded; approved but never charged = closed; a charge sent before = "checking".
    const _lookupOnly = body.reconcile === true && body.lookupOnly === true;
    const _laterPaid = body.reconcile === true && !_lookupOnly && !forbidCapturePost && !(attempt.lock && attempt.lock.captureVerified)
      ? await findLaterPaidOrder({ db: dbForLock, req, flow: 'single', orderID, snapshot: { createdAt: _snapCreatedAt, productType: _snapProductType } })
      : null;
    if (_laterPaid) console.warn('[capturePaypalOrder] same-order check after a later payment of this booking — lookup only:', orderID, _laterPaid);
    const reconciled = await reconcileCapture({ attempt, orderID, baseUrl: PAYPAL_BASE_URL, accessToken, postCapture, forbidPost: forbidCapturePost || _lookupOnly || !!_laterPaid, lookup: preCaptureLookup, refuseCharge, settling: _settling });
    if (reconciled.state === 'not_captured') {
      // PR #427 (CY4): capture never happened — r20: the order is voided (or, without proof, its attempt deleted) AND the
      //   coupon reserved by it released in ONE transaction: a voided order can never keep the coupon (isUsed/pendingCapture).
      //   A failed transaction changes neither (UNKNOWN keeps both reservations).
      if (!(await voidOrUnknown(reconciled.reason, couponLockRef))) return unknownResponse();
      console.warn('[capturePaypalOrder] capture not completed:', orderID, reconciled.reason);
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(notCapturedResponse({ orderID, flow: 'single', reason: reconciled.reason })));
    }
    if (reconciled.state !== 'captured' && reconciled.noPost && !_sameOrderProven && (attempt.lock || {}).captureState === 'none') {
      // r23: noPost = the 'posted' write right before the POST failed — nothing was sent to PayPal. An UNPROVEN request's
      //   record is deleted (+ its coupon released) instead of being kept as 'unknown' (which a later owner check would
      //   replay with the stranger's input). Proven requests keep the existing UNKNOWN path. A failed delete = UNKNOWN below.
      //   Only a record that never POSTed ('none' at claim — the claim guard in discardAttempt keeps that true): an older
      //   'posted'/'unknown' record may have a POST in flight.
      try {
        await discardAttempt(attempt, 'post-not-sent', { voidOrder: false, releaseCoupon: couponLockRef });
        // r24: main 과 같은 202 CAPTURE_UNKNOWN 모양 — 화면엔 기존 '확인 중' 패널만(빨간 503 문구 없음). 기록 삭제·쿠폰 해제는 위 그대로.
        return unknownResponse();
      } catch (delErr) {
        console.warn('[capturePaypalOrder] unproven POST-less record not deleted — answering UNKNOWN:', orderID, delErr.message);
      }
    }
    if (reconciled.state !== 'captured') {
      const paidBefore = !!(attempt.lock || {}).captureVerified; // 돈은 받은 것을 봤고, 지금도 그대로인지만 못 봤다
      const moneyMovedAs = reconciled.moneyMovedAs || (attempt.lock || {}).moneyMovedAs; // 이번에 PayPal 이 답하지 않았으면 지난번에 본 것
      console.error('[capturePaypalOrder] capture result UNKNOWN — reservations retained:', orderID, reconciled.reason);
      await updateAttempt(attempt, { ...(reconciled.sent && !paidBefore ? { captureState: 'unknown' } : {}), lastUnknownReason: reconciled.reason || 'unknown', lastUnknownAtMs: Date.now(), ...(reconciled.moneyMovedAs ? { moneyMovedAs: reconciled.moneyMovedAs } : {}) }).catch(() => {});
      if (reconciled.moneyMovedAs) await holdUnpaidBookings({ db: dbForLock, attempt, bookingIDs: [orderID], timestamp: FieldValue.serverTimestamp() }).catch((e) => console.error('[capturePaypalOrder] unpaid booking not held:', orderID, e.message));
      await releaseAttemptClaim(attempt);
      // The settle sweep asks PayPal again and tells the operator only if it cannot settle the order in time. Paid again with another
      //   order = maybe charged twice: that one is told at once.
      if (_laterPaid || !(_settling || await settleWillFollow(dbForLock, orderID))) await settleAlert(throttledTelegramAlert({
        key: `single-capture-unknown-${orderID}`, channel: 'admin', severity: 'warning',
        message: paymentAlertText(_laterPaid ? 'paymentUnknownPaidAgain' : moneyMovedAs ? 'paidMoneyGone' : !paidBefore ? 'paymentUnknown' : attempt.lock.bookingDurable ? 'afterPaymentStuck' : 'bookingNotSaved', {
          ref: orderID, trip: _snapTrip, facts: [['다른 주문', _laterPaid]], tech: ['CAPTURE_UNKNOWN', reconciled.reason, _lookupOnly ? '조회만 함' : null],
        }),
        context: { orderID, reason: reconciled.reason },
      }));
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', ...(paidBefore && !moneyMovedAs ? paymentState(attempt.lock) : { paymentStatus: 'CAPTURE_UNKNOWN', moneyMoved: !!moneyMovedAs }) })));
    }
    // PR #427 (CY4): finalise coupon — clear the pendingCapture flag so the
    // coupon is unambiguously "spent" rather than "in-flight".
    //   2026-12-20: only the coupon THIS order holds — after a refund it can already belong to the guest's next order.
    const spendCoupon = async () => {
      if (!couponLockRef) return;
      try {
        await dbForLock.runTransaction(async (tx) => {
          const held = await tx.get(couponLockRef);
          if (held.exists && couponStateFor(held.data(), orderID) === 'held') tx.update(couponLockRef, { pendingCapture: false });
        });
      } catch (e) {
        console.warn('[capturePaypalOrder] coupon finalise failed:', e.message);
      }
    };
    //   Orders without `appliedDiscount` here (as before); newer orders after the capture was verified, below.
    if (_snapDiscount === undefined) await spendCoupon();

    const capture = reconciled.capture || null;
    const _stored = reconciled.verified || null;
    // 필드 추출 + 누락 시 명시 로그 (LIVE 응답 누락이 admin 로그 미노출의 첫 번째 원인 후보).
    const captureNode = capture ? capture.purchase_units?.[0]?.payments?.captures?.[0] : null;
    const payerEmail = _stored ? _stored.payerEmail : (capture.payer?.email_address ?? '');
    const payerName = _stored ? _stored.payerName : `${capture.payer?.name?.given_name ?? ''} ${capture.payer?.name?.surname ?? ''}`.trim();
    const amount = _stored ? _stored.amountValue : (captureNode?.amount?.value ?? '');
    const captureID = _stored ? _stored.captureID : (captureNode?.id ?? '');
    const hasPayer = !!payerEmail;
    const hasCapture = !!captureID;
    const hasAmount = !!amount;
    if (!hasPayer || !hasCapture || !hasAmount) {
      console.error('[capturePaypalOrder] field missing:', { hasPayer, hasCapture, hasAmount, orderID });
    }

    /** 끝난 주문을 닫고 답한다. 남은 화면을 이어받은 다른 손님에게는 환불 사실을 말하지 않는다. */
    const answerClosed = async (over) => {
      const body = await closeOver(attempt, { orderID, flow: 'single', ...over });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(mayShowOrderDetails({ snapshot: _recoverySnapshot, intent, askerUid: _askerUid, later: attempt.recovering }) ? body : withoutOrderDetails(body)));
    };

    // 🔴 capture 무결성 검증 (money-critical) — _shared/paypal-capture-verify.js (cart 와 공통 SSOT).
    //   amount(정수 minor) + currency + 개별 capture status + purchase-unit/capture cardinality 를
    //   서버 snapshot(expectedUSD)과 대조. A stored verified summary is replayed as-is (verified once).
    const _expectedMinor = toMinorUnits(_snapExpectedUSD, 'USD');
    if (!_stored && attempt.recovering && refundedInFull(reconciled, _expectedMinor)) {
      // 예약을 저장하기 전에 이미 전액 돌려드린 결제(운영자가 PayPal 에서 환불) — 예약도 알림도 없다.
      console.warn('[capturePaypalOrder] refunded before a booking was made — closed:', orderID);
      return answerClosed({ finalOutcome: 'refunded_before_booking', closedAs: 'refunded', couponRef: couponLockRef });
    }
    const _verdict = _stored
      ? { ok: !_stored.pending, pending: _stored.pending, code: _stored.pending ? 'CAPTURE_PENDING' : undefined, detail: 'replayed verified capture', captureID, amountMinor: _stored.amountMinor, currency: _stored.currency }
      : verifyCaptureIntegrity({ capture, expectedAmountMinor: _expectedMinor, expectedCurrency: 'USD' });

    if (_verdict && _verdict.pending) {
      // 🔴 PENDING = PayPal 리스크 홀드 / eCheck = **정상 결제 흐름** (금액·통화는 이미 정합 확인됨).
      //   격리하면 booking doc 이 생기지 않고, 홀드 해제 시 오는 PAYMENT.CAPTURE.COMPLETED webhook 이
      //   예약을 못 찾아 'unmatched' 로 흘러 → 돈은 정산되고 예약은 영영 없음.
      //   → 기존 동작대로 예약을 진행하고, 정산 대기 사실만 기록/알림한다.
      console.warn('[capturePaypalOrder] capture PENDING (정산 대기) — 예약 진행:', orderID, _verdict.detail);
      if (!attempt.lock.heldToldAtMs) await settleAlert(throttledTelegramAlert({
        key: `single-capture-pending-${orderID}`,
        channel: 'admin',
        severity: 'warning',
        message: paymentAlertText('paymentHeld', { ref: orderID, trip: _snapTrip, tech: [captureID, _verdict.code, _verdict.detail] }),
        context: { orderID, captureID, code: _verdict.code },
      }));
      await updateAttempt(attempt, { heldToldAtMs: Date.now() }).catch(() => {}); // told once, however often the order is finished again
    } else if (_verdict && !_verdict.ok) {
      // 무결성 불일치 → 예약 확정 + 후속처리(booking doc·슬롯·이메일·바우처·processor) 전부 중단.
      // 일반 실패로 버리지 않는다 (사용자 재결제 = 이중청구). 자동환불도 안 함 = 운영자 판단.
      let _reviewRecorded = false;
      try {
        const _rdb = initAdminDb('capturePaypalOrder-review');
        if (!_rdb) throw new Error('Firestore unavailable');
        await recordPaymentReview({
          db: _rdb, serverTimestamp: FieldValue.serverTimestamp(),
          flow: 'single', orderID, verdict: _verdict, capture,
          expectedAmountMinor: _expectedMinor, expectedCurrency: 'USD',
          userEmail, payerEmail,
          // 운영자 해결(MANUALLY_CONFIRMED/REFUNDED)에 필요한 최소 정보 — 없으면 해결 자체가 불가능.
          // 쿠폰은 이 시점에 이미 소진(pre-lock)됐다 → 자동 복구하지 않고(운영자 판단) 기록만 남긴다.
          coupon: (couponDocId || promoCode) ? { couponDocId: couponDocId || null, couponUserId: couponUserId || null, promoCode: promoCode || null } : null,
          bookingPayload: {
            productType: product || '', tourDate: tourDate || '', tourTime: tourTime || '',
            paxCount: paxCount || 0, pickupLocation: pickupLocation || '', dropoffLocation: dropoffLocation || '',
            vehicleType: vehicleType || '', airport: airport || null,
            ...(_snapVan ? { concertVan: _snapVan.concertVan, pickupTime: _snapVan.pickupTime, customerPhone } : {}),
            ...(_snapSwapAgreed ? { courseSwapAgreed: _snapSwapAgreed } : {}),
            // 🔴 F2: 운영자 해결 화면은 **결제된** 슬롯을 봐야 한다 — body 주장이 아니라 스냅샷 바인딩.
            tourId: (_snapSlot && _snapSlot.tourId) || null,
            tourSlotId: (_snapSlot && _snapSlot.slotId) || null,
            bookingDate: (_snapSlot && _snapSlot.date) || null,
          },
        });
        _reviewRecorded = true;
      } catch (_revErr) {
        console.error('[capturePaypalOrder] payment_review 기록 실패 (캡처된 돈의 durable 기록 없음):', _revErr);
      }
      // ⚠️ await 필수 — 서버리스는 res.end() 후 실행이 정지될 수 있다. fire-and-forget 이면
      //   review 기록까지 실패한 최악의 경우에 **돈만 나가고 기록도 알림도 0** 이 된다.
      //   throttle key 는 주문별 — 상수 key 면 5분 창 안의 다른 주문 불일치가 통째로 억제된다.
      await throttledTelegramAlert({
        key: `single-capture-mismatch-${orderID}`,
        channel: 'admin',
        severity: 'critical',
        message: paymentAlertText(!_reviewRecorded ? 'paymentMismatchNoRecord' : captureNode?.status === 'COMPLETED' ? 'paymentMismatch' : 'paymentMismatchUnpaid', {
          ref: orderID, trip: _snapTrip,
          facts: [['받은 금액', captureNode?.status === 'COMPLETED' ? receivedText(captureNode) : ''], ['쿠폰·할인 코드', (couponDocId || promoCode) ? '이미 쓴 걸로 처리됨. 환불하면 되돌려 주세요' : '']],
          tech: [captureID, _verdict.code, _verdict.detail, captureNode?.status || 'NO_STATUS'],
        }),
        context: { orderID, captureID, code: _verdict.code, reviewRecorded: _reviewRecorded },
      }).catch((e) => { console.error('[capturePaypalOrder] mismatch 알림 실패:', e?.message); });
      // Quarantined attempt: not finalized, never re-captured; new orders stay blocked until the review resolves.
      await updateAttempt(attempt, { status: 'captured', captureState: 'captured', reviewQuarantined: true, captureID, claimUntil: 0, settleOpen: false, moneyMovedAs: notTaken(capture) }).catch(() => {});

      // 202 Accepted — 예약 미확정. retryable:false (재결제 = 이중청구).
      // paymentCaptured 는 실제 capture status 에서 파생 (돈이 안 움직인 verdict 에 "결제됨" 이라 하지 않음).
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(buildPaymentReviewResponse({ orderID, capture })));
    }

    // 2026-12-20: finalise the coupon of an order that stored its discount — only after the capture itself was verified (a
    //   declined / mismatching capture ended above, its coupon stays reserved for the operator).
    if (_snapDiscount !== undefined) await spendCoupon();

    // PayPal capture 응답에서 민감정보 없는 필드만 추려서 Firestore에 보존 (디버깅 + 운영자 매칭용).
    const rawCapturePayload = {
      payer: { email_address: payerEmail },
      amount: captureNode?.amount ?? (_stored ? { value: _stored.amountValue, currency_code: _stored.currency } : null),
      captureID,
      status: capture ? (capture.status ?? '') : _stored.orderStatus,
      create_time: captureNode?.create_time ?? capture?.create_time ?? '',
    };

    // 2.4 bookings/{orderID} 정식 레코드 생성 — cancel/modify/my-bookings API가 조회.
    // captureID는 취소 시 PayPal Refund 호출에 필수.
    //
    // PR #425 (Audit CY2 — 2026-05-14): amountKRW 를 capture 시점에 계산해
    // 저장. 이전엔 amountUSD 만 저장 → cancelBooking.js:167 의
    // `(booking.amountKRW || 0) * policy.refundRatio` 가 항상 0 → 마이페이지
    // 환불 영수증에 "₩0 환불" 표기 → 사용자 신고 폭주.
    // 주문 때 확정한 금액·환율을 보존한다. 이전 주문의 기록도 현재 환율로 재가격하지 않는다.
    const usdToKrw = _snapUsdRate || (_snapExpectedKRW ? _snapExpectedKRW / Number(_snapExpectedUSD) : 0)
      || (loadPricingSpec() || {}).charter_usd_fix_rate || 1350;
    const amountKRW = _snapExpectedKRW || Math.round(_verdict.amountMinor * usdToKrw / 100);
    //
    // PR #444 (Audit Y-H14 — 2026-05-16): bookings doc write was best-effort
    // with a silent console.error catch. If the write failed (Firestore brownout,
    // quota, network blip) the user's PayPal capture had already SUCCEEDED but
    // my-bookings / cancelBooking / modifyBooking / voucher all key off this
    // doc → user sees no reservation → CS escalation. Now:
    //   - retry up to 3 times with exponential backoff (200/500/1000ms)
    //   - on total failure: throttled operator alert with orderID + captureID
    //     (operator can recover via /api/admin-replay-booking-notifications)
    //   - payment is NOT rolled back — money was captured, the right move is
    //     to recover the booking record, not refund
    // 🔴 2026-07-29 (#3 신뢰 가능한 uid 연결): 구매자 uid 는 **검증된 Firebase ID 토큰에서만**
    //   (verifiedBuyerUid, 위에서 1회 검증 + intent 에 동결). 비로그인 게스트 결제는 null.
    const processorPayload = {
      orderID,
      payerEmail,
      payerName,
      amount,
      product,
      tourDate,
      pickupLocation,
      dropoffLocation,
      paxCount,
      vehicleType,
      customerPhone,
      couponApplied,
      memo,
      itineraryData,
      airport,
      language,
    };
    const bookingDocPayload = {
      bookingRef: orderID,
      orderID,
      captureID,
      userEmail: typeof userEmail === 'string' ? userEmail.toLowerCase() : '', // a non-text value must not throw after the money moved
      // 검증된 Firebase 토큰 uid (게스트 결제는 null). 포인트 원장의 유일한 uid 출처.
      uid: verifiedBuyerUid || null,
      payerEmail,
      // 2026-12-23: 찾기 전용 소문자 사본(PayPal 이 대문자로 준 주소는 원문 조회에 안 걸린다). 이름이 …Email 로 끝나야 보관 기한 정리가 이메일 칸으로 본다.
      payerMatchEmail: typeof payerEmail === 'string' ? payerEmail.trim().toLowerCase() : '',
      payerName,
      // 2026-12-11 (운영자 결정 ①·c): 예약자(폼) 여권 영문 성·이름·이메일 — 새 칸(정리된 값, 없으면 '').
      //   booking-processor 가 확인 메일·바우처·시트·알림·지갑에 쓰고(없으면 PayPal 값), 어드민이 먼저 보여 준다.
      //   payerName·payerEmail(정산·환불 근거)과 바우처 내려받기 권한(userEmail)은 그대로.
      bookerLastName: bookerLastName || '',
      bookerFirstName: bookerFirstName || '',
      bookerName: joinContactName(bookerLastName, bookerFirstName),
      bookerEmail: bookerEmail || '',
      status: 'CONFIRMED',
      productType: product || '',
      tourDate: tourDate || '',
      tourTime: tourTime || '',
      // 2026-12-23: 환불·변경 24시간을 세는 시작 시각(한국 시간). 주문 때 정해진 시각이 먼저, 없으면 공용 규칙.
      refundStartTime: refundStartTime({
        refundStartTime: _snapStartTime, tourTime, productType: product, itineraryData, memo,
        ...(_snapVan ? { pickupTime: _snapVan.pickupTime } : {}),
      }, { paidNow: true }),
      // 손님·기사에게 보이는 시각도 같은 값(확정 요청의 메모가 달라도 갈라지지 않게). 고른 시각이 없으면 칸을 안 써 처리기가 정한다.
      ...(_snapStartTime ? { pickupTime: _snapStartTime } : {}),
      pickupLocation: pickupLocation || '',
      dropoffLocation: dropoffLocation || '',
      paxCount: paxCount || 0,
      vehicleType: vehicleType || '',
      customerPhone: customerPhone || '',
      // 공연 전용 밴: 귀가만 = pickupTime ''(공연 시작을 픽업 시각으로 읽지 않게). 기사 글·메일·바우처가 concertVan 을 읽는다.
      ...(_snapVan ? { pickupTime: _snapVan.pickupTime, concertVan: _snapVan.concertVan } : {}),
      couponApplied: !!couponApplied,
      memo: memo || '',
      ...(_snapSwapAgreed ? { courseSwapAgreed: _snapSwapAgreed } : {}),
      // 2026-06-30 트립닷컴식 예약정보 — 약관동의 메타. 결제 로직 무관, 추적용 보존 (SMS 본인인증 제거 운영자).
      termsAgreed: termsAgreed === true,
      termsAgreedAt: termsAgreedAt || '',
      // 2026-06-29 마케팅(선택) 동의 — bookings 문서 독립 필드. termsAgreed 와 무관, 결제 게이트 미포함.
      marketingConsent: marketingConsent === true,
      marketingConsentAt: marketingConsentAt || '',
      // 🔴 2026-07-30 (P0-2): 추정가 정산조건 동의 근거 — 주문 스냅샷(서버 생성)에서만 온다.
      //   { agreed, policyVersion, tolerancePct, agreedAtServer }. 확정가 상품은 null.
      estimateConsent: _snapEstimateConsent || null,
      airport: airport || null,
      // 2026-10-23 (②b): 손님 UI 언어 — 날짜 변경 확인 메일 등 후속 안내 언어의 근거(지원 4개 언어만, 그 외 null).
      language: ['ko', 'en', 'ja', 'zh'].includes(language) ? language : null,
      amountUSD: amount,
      amountKRW,
      capturedExchangeRate: usdToKrw,
      // 보증금 예약: amountUSD / amountKRW 는 받은 보증금 그대로. 전체 금액과 잔금은 주문 때 서버가 적은 값뿐이다(capture body 불신).
      ...depositBookingFields(_snapDeposit, amountKRW),
      // PayPal capture 응답에서 검증한 통화.
      currency: (_verdict && _verdict.currency) || 'USD',
      // 🔴 2026-07-29: 이 예약이 **어느 PayPal 환경**에서 만들어졌는지. 웹훅이 환경을 넘나들며
      //   문서를 건드리지 못하게 하는 근거값이다(샌드박스 웹훅이 운영 예약을 환불처리하는 사고 차단).
      paypalEnvironment: _isSandboxCapture ? 'sandbox' : 'live',
      // 감사/대사용 — false = 주문 스냅샷이 없어 amount/currency 검증을 못 한 레거시 경로.
      // (pending 은 금액·통화 검증을 통과한 상태이므로 verified 로 본다.)
      paymentVerified: !!(_verdict && (_verdict.ok || _verdict.pending)),
      // 🕒 PayPal 리스크 홀드/eCheck = 자금 정산 대기. 예약은 확정하되 정산 확인이 필요함을 남긴다.
      paymentPending: !!(_verdict && _verdict.pending),
      processorStatus: 'pending',
      purchaseCouponsEnabled: featureEnabled(process.env.FEATURE_DISCOUNT_V2), // 새 쿠폰 발급은 지금 스위치만 본다
      rawCapturePayload,
      // P1 (2026-07-11): 장기 유입 귀속 — first/last UTM 스냅샷 (화이트리스트 통과분만, PII 없음).
      // 유효 데이터 없으면 필드 생략. 어떤 실패도 결제/기록을 막지 않음(sanitize 는 throw 안 함).
      ...(bookingAttribution ? { attribution: bookingAttribution } : {}),
      // 2026-12-10 숙소 소개 코드 — 월말 소개비 표(admin-stay-referrals)만 읽는다. processorPayload(메일·장부·텔레그램)에는 넣지 않는다.
      ...(bookingStayCode ? { stayCode: bookingStayCode } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    // 2026-12-12 (운영자 결정 4): 링크만 적어 픽업·도착지 칸이 비었다 → 운영자 알림 한 줄(주문번호·칸 이름만, 손님 글 없음).
    //   capture 검증을 지난 자리라 헛알림이 없다. 기다리지 않는다 — 아래 기록·처리기(수 초)와 같이 돌아 응답을 붙잡지 않는다.
    if (emptiedPlaces.length) {
      notifyOperator('pickup-check', `<code>${orderID}</code>\n${emptiedPlaces.join('·')} 칸 링크 지워짐 — 칸이 비었습니다. 손님에게 장소를 확인하세요.`)
        .catch((alertErr) => console.error('[capturePaypalOrder] pickup-check alert failed:', alertErr.message));
    }
    // 🔴 Mandatory durable boundary: booking + processor retry intent + verified capture summary in ONE
    //   transaction (existing booking/intent docs are never replaced). Failure => 202 finalized:false,
    //   no slot / promo / processor / confirmed UI. Same-order replay reconstructs the missing state.
    const captureVerified = _stored || summarizeVerifiedCapture({ verdict: _verdict, capture, payerEmail, payerName, amountValue: amount, captureID });
    const persisted = await withBackoff(() => persistBookingsAtomically({
      db: dbForLock, attempt, timestamp: FieldValue.serverTimestamp(), lockPatch: { captureVerified, captureID },
      bookings: [{ orderID, doc: bookingDocPayload, payload: processorPayload, source: 'capturePaypalOrder' }],
    }));
    const bookingWriteOk = persisted.ok;
    if (!bookingWriteOk) {
      const lastBookingErr = persisted.error;
      console.error('[capturePaypalOrder] mandatory booking persistence failed:', lastBookingErr && lastBookingErr.message);
      await updateAttempt(attempt, { status: 'captured', captureState: 'captured', captureVerified, captureID }).catch(() => {});
      await releaseAttemptClaim(attempt);
      // CRITICAL — payment captured but reservation record missing. The settle sweep (or a same-order replay) repairs it.
      if (!(_settling || await settleWillFollow(dbForLock, orderID))) await settleAlert(throttledTelegramAlert({
        key: `bookings-doc-write-fail-${orderID}`,
        channel: 'admin',
        severity: 'critical',
        message: paymentAlertText('bookingNotSaved', {
          ref: orderID, trip: { ..._snapTrip, amountUSD: amount, amountKRW },
          facts: [['손님 메일', payerEmail || userEmail]],
          tech: [captureID, (lastBookingErr?.message || 'unknown').slice(0, 250), `POST /api/admin-replay-booking-notifications {bookingId:"${orderID}"}`],
        }),
        context: { orderID, captureID, amountUSD: amount, amountKRW, source: 'capturePaypalOrder' },
      }));
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ ...promoTrace, captureVerified }) })));
    }
    // 청구와 거의 같은 때에 그 날이 막혔거나 이미 청구된 주문이면 돈을 받은 예약이다 → 예약은 그대로 두고 운영자에게 알린다.
    const paidOnBlocked = await blockedTripStart(_db, _snapTrip || {});
    if (paidOnBlocked) {
      await settleAlert(throttledTelegramAlert({
        key: `day-blocked-after-capture-${orderID}`, channel: 'admin', severity: 'high',
        message: paymentAlertText('paidOnBlockedDay', { ref: orderID, trip: _snapTrip, facts: [['날짜', paidOnBlocked]], tech: ['DAY_BLOCKED'] }),
        context: { orderID, source: 'capturePaypalOrder' },
      }).catch((alertErr) => console.error('[capturePaypalOrder] blocked-day alert failed:', alertErr.message)));
    }
    const markStage = (stage, patch) => updateAttempt(attempt, { stages: { [stage]: { ...patch, atMs: Date.now() } } });

    // AI 해금과 구매 쿠폰은 검증된 예약 문서를 읽는 booking-processor에서
    // 멱등 처리한다. Capture 함수 종료와 함께 후속 작업이 사라지는 경로를 없앤다.

    // P108 (2026-05-20): 슬롯 capacity confirm — bookings doc 저장 성공 후 pending
    // → confirmed 전환. 실패해도 booking 자체는 이미 confirmed (결제 완료) — alert 만 발사, throw X.
    // 슬롯 lock 만료 + 다른 confirmed 가 채워졌으면 SLOT_FULL_AT_CAPTURE — 운영자가
    // overbooking 발생 사실 인지하고 수동 환불/조정 결정. payment refund 자동 X
    // (운영자 정책: 결제 일단 받고 운영자가 사후 처리).
    //
    // 🔴 2026-08-09 (F2): 게이트가 **스냅샷 바인딩(_snapSlot)** 이다. 이전엔 body 4필드였고,
    //   create 가 잠근 슬롯과 묶여 있지 않아 capture 때 값을 갈아끼우면 결제하지 않은 슬롯이
    //   확정되고 결제한 슬롯은 sweep 으로 풀렸다. cart 형제 경로(captureCartOrder)는 이미
    //   cart_orders 스냅샷 라인에서 readSlotFields 로 읽는다 — 같은 계약을 단건에도 맞춘다.
    // Stage markers: a completed/failed slot stage is never re-run on replay. 2026-12-25: a started-but-unfinished one is run again —
    //   confirmSlotLock(lineKey) counts one order's line once, so an interrupted confirm neither loses nor doubles the seats.
    let slotStageClaimed = false;
    let seatFull = seatStageHeld(stages.slot) && stages.slot.state === 'failed';
    if (bookingWriteOk && _snapSlot && (!stages.slot || stages.slot.state === 'started')) {
      const marked = await withBackoff(() => markStage('slot', { state: 'started' }));
      // Without the marker the confirm still counts once. A lost claim = another worker owns this order and confirms its seats.
      slotStageClaimed = marked.ok || marked.error?.code !== 'CLAIM_LOST';
    }
    if (slotStageClaimed) {
      try {
        const db = initAdminDb('capturePaypalOrder.slotConfirm');
        if (db) {
          // 🔴 2026-08-08 서버 정원 재확인 — 스냅샷 정원조차 그대로 믿지 않는다(create 이후
          //   운영자가 정원을 줄였을 수 있다). pending 이 만료된 주문은 confirmSlotLock 이 이 값으로
          //   SLOT_FULL_AT_CAPTURE 재검증을 하므로 과대 정원이면 재검증이 무력화된다. create
          //   경로(#1258)와 같은 원본 tours/{tourId}.slots[] 로 재확인 — 단 **어느 슬롯을**
          //   재확인할지는 스냅샷 바인딩이 정한다(F2: body 가 정하면 공격자가 고른 슬롯을 검증한다).
          //   여기는 돈이 이미 빠진 뒤 — 응답을 깨는 fail-closed 금지: 결정적 거부(삭제된 투어/슬롯·
          //   꺼짐·정원 미설정)는 confirm 을 포기하고 아래 catch 의 텔레그램 알림 경로로만 보낸다.
          //   Firestore 조회 장애(throw)만 **스냅샷 정원**(= create 시 서버가 검증한 값)으로 후퇴한다.
          let effectiveCapacity = _snapSlot.capacity;
          let verified = null;
          try {
            verified = await fetchServerSlotCapacity({ adminDb: db, tourId: _snapSlot.tourId, slotId: _snapSlot.slotId });
          } catch (verifyErr) {
            console.warn('[capturePaypalOrder] slot capacity verify failed — 스냅샷 정원으로 후퇴:', verifyErr.message);
          }
          if (verified) {
            if (!verified.ok) {
              console.warn('[capturePaypalOrder] slot capacity verify rejected:', verified.code,
                { tourId: _snapSlot.tourId, slot: _snapSlot.slotId, snapshotCapacity: effectiveCapacity });
              const e = new Error(`slot capacity verify rejected at capture: ${verified.code}`);
              e.code = verified.code;
              throw e;
            }
            if (verified.capacity !== effectiveCapacity) {
              console.warn('[capturePaypalOrder] slot capacity mismatch — 서버 값 사용:',
                { tourId: _snapSlot.tourId, slot: _snapSlot.slotId, snapshotCapacity: effectiveCapacity, serverCapacity: verified.capacity });
            }
            effectiveCapacity = verified.capacity;
          }
          // A short storage failure is tried again (lineKey: the seats are counted once); a decided answer (SLOT_*) is not.
          const confirmedSeat = await withBackoff(async () => {
            try {
              return await confirmSlotLock({
                adminDb: db,
                tourId: _snapSlot.tourId,
                date: _snapSlot.date,
                slotId: _snapSlot.slotId,
                pax: _snapSlot.pax,
                capacity: effectiveCapacity,
                orderId: orderID,
                lineKey: 'single',
                bookingId: orderID,
                lockKey: _snapSlot.lockKey,
                late: _settling || attempt.recovering, // 끊겼다가 이어서 하는 결제는 남이 잡아 둔 자리를 쓰지 않는다
              });
            } catch (error) {
              if (String(error?.code || '').startsWith('SLOT_')) return { refused: error };
              throw error;
            }
          });
          if (!confirmedSeat.ok) throw confirmedSeat.error;
          if (confirmedSeat.value?.refused) throw confirmedSeat.value.refused;
          console.log('[capturePaypalOrder] slot confirmed:', { tourId: _snapSlot.tourId, date: _snapSlot.date, slot: _snapSlot.slotId, pax: _snapSlot.pax });
          await updateAttempt(attempt, { stages: { slot: { state: 'completed', code: '', atMs: Date.now() } }, ...((attempt.lock || {}).seatToldAtMs ? { seatToldAtMs: null } : {}) }).catch(() => {});
          Object.assign(promoTrace, { seatToldAtMs: null, stages: { ...stages, slot: { state: 'completed' } } });
        }
      } catch (slotErr) {
        let code = slotErr.code || 'SLOT_CONFIRM_FAILED';
        console.error('[capturePaypalOrder] slot confirm failed:', code, slotErr.message);
        if (code === 'SLOT_HELD_BY_OTHER') {
          // 남은 자리를 다른 손님이 지금 결제하는 중이다. 돈과 예약은 저장됐고, 그 손님이 끝낸 뒤(길어야 10분) 스윕이 이어서 정한다.
          if (!(_settling || await settleWillFollow(dbForLock, orderID))) await settleAlert(throttledTelegramAlert({
            key: `slot-confirm-${code}-${orderID}`, channel: 'admin', severity: 'high',
            message: paymentAlertText('seatNotConfirmed', { ref: orderID, trip: _snapTrip, facts: seatFacts(_snapSlot), tech: [code] }), context: { orderID, code },
          }));
          await updateAttempt(attempt, seatWaitPatch(attempt.lock)).catch(() => {});
          await releaseAttemptClaim(attempt);
          res.writeHead(202, JSON_CORS);
          return res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ ...promoTrace, captureVerified }) }), reviewReason: 'seat_wait' }));
        }
        // 잠깐의 저장 오류로 자리를 확정하지 못했다 → "확정"이라고 하지 않고 스윕이 5분 안에 다시 한다. 스윕이 멈춰 있으면 전처럼 알린다.
        if (seatCheckBroke(code) && (_settling || await settleWillFollow(dbForLock, orderID))) {
          await releaseAttemptClaim(attempt);
          res.writeHead(202, JSON_CORS);
          return res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ ...promoTrace, captureVerified }) }), reviewReason: 'seat_check' }));
        }
        // An earlier run already found no seat: a storage failure now never turns that into "confirmed".
        if (seatCheckBroke(code) && seatStageHeld(stages.slot)) code = stages.slot.code;
        // 자리가 찼거나 결제하는 사이 운영자가 그 시간대를 닫았다: 자리를 세지 못했으니 확정하지 않는다. 받을지 돌려줄지는 운영자가 정한다("이 예약 받기").
        const noSeat = hasNoSeat(code);
        // Written before the alert goes out, still 'started': another tab asking right now hears "our team is checking", and a function that dies here
        //   asks for the seat again and tells the operator then.
        const refusedStage = { state: 'failed', code };
        const noted = noSeat ? await withBackoff(() => markStage('slot', { state: 'started', code })) : { ok: true };
        // Not stored: the operator is not told yet either. The settle sweep asks for the seat again and tells then.
        if (!noted.ok && (_settling || await settleWillFollow(dbForLock, orderID))) {
          await releaseAttemptClaim(attempt);
          res.writeHead(202, JSON_CORS);
          return res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ captureVerified }), review: true }), reviewReason: 'seat_check' }));
        }
        // SLOT_FULL_AT_CAPTURE = overbooking risk — operator 즉시 인지 필요.
        const severity = noSeat ? 'critical' : 'high';
        // ⚠️ await 필수 — 서버리스는 res.end() 뒤 실행을 중단할 수 있다(fire-and-forget = 알림 유실).
        //   throttle key 도 **주문별** — `slot-confirm-${code}` 같은 오류코드 단위 key 는 5분 창 안의
        //   서로 다른 유료 주문을 한 건으로 합쳐 뒤 주문의 orderID 를 운영자가 못 본다. 여기는
        //   결제·예약은 확정됐고 좌석만 미확정 = 주문마다 수동 복구가 필요하므로 한 건도 숨으면 안 된다.
        //   (같은 주문 재시도는 key 가 같으므로 계속 dedup 된다.)
        await settleAlert(throttledTelegramAlert({
          key: `slot-confirm-${code}-${orderID}`,
          channel: 'admin',
          severity,
          message: paymentAlertText(noSeat ? seatAlertName(code) : code === 'SLOT_AMBIGUOUS' ? 'seatUnknown' : 'seatNotConfirmed', {
            ref: orderID, trip: _snapTrip, facts: seatFacts(_snapSlot), tech: [code, `${_snapSlot.tourId} / ${_snapSlot.slotId}`, slotErr.message?.slice(0, 200)],
          }),
          context: { orderID, tourId: _snapSlot.tourId, bookingDate: _snapSlot.date, tourSlotId: _snapSlot.slotId, paxCount: _snapSlot.pax, slotCapacity: _snapSlot.capacity, code },
        }).then((sent) => (noSeat && sent && sent.ok && sent.alerted ? updateAttempt(attempt, { seatToldAtMs: Date.now() }) : null)).catch((e) => { console.error('[capturePaypalOrder] slot-confirm 알림 실패:', e?.message); }));
        // After the alert: a function that dies in between runs this stage again instead of leaving the refusal untold.
        await markStage('slot', refusedStage).catch(() => {});
        promoTrace.stages = { ...stages, slot: refusedStage }; // every later answer of this same request knows it too
        seatFull = noSeat;
      }
    } else if (bookingWriteOk && !_snapSlot && _bodyClaimsSlot && !attempt.recovering) {
      // 🔴 F2 fail-closed(슬롯 한정): 클라는 슬롯 예약이라 하는데 create 스냅샷에 바인딩이 없다.
      //   원인은 둘 중 하나다 — (a) capture body 위조/스냅샷 없는 레거시·클라 직접 주문,
      //   (b) 이 배포 **직전** 에 만들어져 바인딩 없이 저장된 in-flight 주문.
      //   어느 쪽이든 body 값으로 좌석을 확정하지 않는다(그게 이 버그의 본체였다). 대신 결제·예약은
      //   그대로 두고(돈은 이미 빠졌다) 운영자에게 알린다 — pending 은 sweep 으로 풀리므로
      //   (b) 인 경우 운영자가 좌석을 수동 확정해야 한다.
      console.warn('[capturePaypalOrder] slot confirm 스킵 — 스냅샷 슬롯 바인딩 없음 (body 신뢰 금지):',
        { orderID, bodyTourId: tourId, bodySlot: tourSlotId, bodyDate: bookingDate });
      // ⚠️ await + 주문별 key — 위 confirm-실패 경로와 같은 이유(서버리스 중단 유실 / 5분 창 병합).
      await settleAlert(throttledTelegramAlert({
        key: `slot-confirm-SLOT_SNAPSHOT_MISSING-${orderID}`,
        channel: 'admin',
        severity: 'high',
        message: paymentAlertText('seatNoRecord', {
          ref: orderID, trip: _snapTrip,
          tech: ['SLOT_SNAPSHOT_MISSING', `화면이 보낸 값(믿지 않음): ${tourId} / ${bookingDate} / ${tourSlotId} · ${paxCount}명 · 정원 ${slotCapacity}`],
        }),
        context: { orderID, code: 'SLOT_SNAPSHOT_MISSING', bodyTourId: tourId || null, bodyTourSlotId: tourSlotId || null, bodyBookingDate: bookingDate || null },
      }).catch((e) => { console.error('[capturePaypalOrder] SLOT_SNAPSHOT_MISSING 알림 실패:', e?.message); }));
    }

    // 2.5 쿠폰 처리 — PR #427 이후 capture 전 pre-lock 으로 이동됨 (section 1.6).
    // 여기까지 왔다면 쿠폰은 이미 isUsed=true + pendingCapture=false 상태.
    // 더 이상 운영자 수동 환불 case (capture 성공 + 쿠폰 race fail) 발생 안 함.

    // 2.6 글로벌 프로모 사용량 증가 + transactional cap 체크 (COCO5/COCO10/EARLY50).
    //
    // PR #434 (Audit Y-H11 — 2026-05-16): 이전엔 transaction 이 atomic increment
    // 만 하고 cap (maxUses) 검증을 안 해서, applyPromoCode 의 read-only gate 를
    // race 로 통과한 N 명 (예: 60 명) 이 모두 EARLY50 (limit=50) 의 +1 을 받아
    // 51~60 번째에게 무단으로 20% 할인 부여됨. 이제 cap check 가 같은 transaction
    // 내부에서 일어나며, 초과 시 PayPal capture 를 즉시 환불 + booking 도큐먼트도
    // refunded 로 마킹 + 운영자 알림. 사용자 UX 는 약간 나빠지지만 (charged-then-
    // refunded) 회계 정합성은 유지된다.
    // 🔴 incrementGlobalPromoUsage is NOT order-idempotent (stores only lastOrderID) — the promo stage
    //   runs at most once per order. A started-but-unrecorded stage means the increment (and possibly the
    //   limit verdict) is unknown: fail closed — no processor, no confirmed answer, operator review.
    /** 취소나 환불이 진행 중인 예약: "저장하는 중"이라고 하지 않고, 끝난 뒤 다시 본다. */
    const answerCancelling = async () => {
      await releaseAttemptClaim(attempt);
      const { status, body } = stillCancelling({ orderID, flow: 'single' });
      res.writeHead(status, JSON_CORS);
      return res.end(JSON.stringify(mayShowOrderDetails({ snapshot: _recoverySnapshot, intent, askerUid: _askerUid, later: attempt.recovering }) ? body : withoutOrderDetails(body)));
    };
    /** 예약을 못 읽어 할인 단계를 정할 수 없다: 아무것도 하지 않고 다음 확인 때 다시 본다. */
    const answerUnreadable = async () => {
      console.warn('[capturePaypalOrder] promo stage waits — booking not readable:', orderID);
      await releaseAttemptClaim(attempt);
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ ...promoTrace, captureVerified }) }), reviewReason: 'intent_release_failed' }));
    };
    /** Opens the held intent, or closes it when the booking is stopped. null = could not; the answer (202) is sent. */
    const releaseIntent = async (holdForSeat = []) => {
      try {
        return (await releaseHeldIntents({ db: dbForLock, attempt, intents: [{ retryDocId: orderID, bookingId: orderID }], timestamp: FieldValue.serverTimestamp(), holdForSeat }))[orderID];
      } catch (releaseErr) {
        // CLAIM_LOST (another worker owns the attempt) or a storage failure: nothing was opened, answer 202.
        console.error('[capturePaypalOrder] held intent release failed — processor not dispatched (202):', releaseErr.message);
        if (releaseErr.code === 'BOOKING_CHANGING') { await answerCancelling(); return null; }
        if (releaseErr.code !== 'CLAIM_LOST') await releaseAttemptClaim(attempt);
        res.writeHead(202, JSON_CORS);
        res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ ...promoTrace, captureVerified }) }), reviewReason: releaseErr.code === 'CLAIM_LOST' ? 'claim_lost' : 'intent_release_failed' }));
        return null;
      }
    };
    const answerStopped = async () => {
      // Booking was stopped (refund / cancel) while the mandatory checks ran: no processor, no new charge or
      // refund here. The attempt is finalized with this same non-active answer so replays stay effect-free.
      console.warn('[capturePaypalOrder] booking stopped before release — not dispatched, not confirmed:', orderID);
      const _stopped = await bookingNow().catch(() => ({}));
      // 환불이 끝났거나 환불 스윕이 보고 있거나 PayPal 이 거절해 돈이 없으면 사람이 할 일이 없고, 손님 화면도 "저장하는 중"에 묶어 두지 않는다.
      const _closedAs = closedAsOf(_stopped, { ...attempt.lock, captureVerified }) || 'cancelled';
      const _refundKnown = _stopped.refundOpen === true || !!_stopped.refundID || !!_stopped.lastRefundId || !!_stopped.fullRefundProof;
      if (!_refundKnown && _closedAs !== 'unpaid') await settleAlert(throttledTelegramAlert({ key: `booking-stopped-at-release-${orderID}`, channel: 'admin', severity: 'high', message: paymentAlertText('paidOnStoppedBooking', { ref: orderID, trip: _snapTrip, tech: ['BOOKING_STOPPED'] }), context: { orderID } }));
      return answerClosed({ finalOutcome: 'booking_stopped', closedAs: _closedAs });
    };
    /** 할인 한도를 보는 사이 예약이 취소·환불됐다(센 것은 없다): 또 환불하지 않고 예약대로 닫는다. 아직 진행 중이면 할인 단계를 처음으로 돌려 두고 기다린다. */
    const leavePromo = async (over) => {
      await updateAttempt(attempt, { stages: { promo: over ? { state: 'completed', code: _promoUpper, limitExceeded: true, atMs: Date.now() } : null } })
        .catch((e) => console.error('[capturePaypalOrder] promo stage not updated:', orderID, e.message));
      if (!over) return answerCancelling();
      return await releaseIntent() === null ? undefined : answerStopped();
    };
    const _promoUpper = (promoCode && typeof promoCode === 'string') ? promoCode.toUpperCase() : '';
    const _promoKnown = !!_promoUpper && KNOWN_GLOBAL_PROMO_CODES.includes(_promoUpper);
    const _promoQuarantine = async (why, alert = 'promoCountUnknown') => {
      console.error('[capturePaypalOrder] promo stage unresolved — fail closed (no processor, 202):', orderID, why);
      const told = !!(attempt.lock || {}).promoToldAtMs;
      const note = { promoStageUnknown: true, promoStageUnknownReason: why, promoAlert: alert };
      await withBackoff(() => updateAttempt(attempt, told ? { ...note, promoAlert: attempt.lock.promoAlert || alert, claimUntil: 0, settleOpen: false } : note));
      if (!told) {
        // 알림이 실제로 간 뒤에만 스윕이 손을 뗀다 — 못 갔으면 다음 실행이 다시 알린다.
        const telling = throttledTelegramAlert({ key: `promo-stage-AMBIGUOUS-${orderID}`, channel: 'admin', severity: 'high', message: paymentAlertText(alert, { ref: orderID, trip: _snapTrip, facts: [['할인 코드', _promoUpper]], tech: ['PROMO_STAGE', why, 'global_promo_usage → used_paypal_orders.stages.promo'] }), context: { orderID, why } })
          .catch(() => null)
          .then((sent) => withBackoff(() => updateAttempt(attempt, { ...note, claimUntil: 0, ...(sent && sent.ok && sent.alerted ? { settleOpen: false, promoToldAtMs: Date.now() } : {}) })));
        await (_settling ? telling : settleAlert(telling));
      }
      res.writeHead(202, JSON_CORS);
      // 운영자가 정할 일이다: "예약을 저장하는 중"이 아니라 "담당자가 확인 중"이라고 한다.
      return res.end(JSON.stringify({ ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ captureVerified, promoStageUnknown: true }) }), reviewReason: 'promo_stage_unknown' }));
    };
    if (_promoKnown && stages.promo && stages.promo.state !== 'completed') {
      // 운영자가 환불했거나 취소된 예약이면 끝난 일이다 — 손님에게 "예약을 저장하는 중"이라고 계속 말하지 않는다.
      const _own = await bookingNow().catch(() => null);
      if (!_own) return answerUnreadable();
      const _closedAs = closedAsOf(_own, { ...attempt.lock, captureVerified });
      const _ownProven = _closedAs === 'refunded';
      // 환불이 끝난 증거가 없으면 "환불됐다, 다시 예약해라"라고 하지 않는다. 증거가 생기면 다음 확인 때 답이 바뀐다.
      if (_closedAs && !_ownProven) return attempt.lock.promoToldAtMs ? answerClosed({ finalOutcome: 'booking_stopped', closedAs: _closedAs }) : answerStopped();
      if (!_closedAs && (isCancelRunning(_own) || _own.refundOpen === true)) return answerCancelling();
      if (_ownProven) {
        const closedBody = _err('Your payment for this order was refunded. You can book again without the promo code.', 'PROMO_LIMIT_EXCEEDED');
        await finalizeAttempt(attempt, { finalOutcome: 'promo_refunded', finalResponse: { status: 409, body: closedBody } });
        const provenBody = { ...closedBody, orderID, finalized: true, paymentStatus: 'REFUNDED', refundID: _own.fullRefundProof.refundIDs.join('+') };
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(mayShowOrderDetails({ snapshot: _recoverySnapshot, intent, askerUid: _askerUid, later: true }) ? provenBody : withoutOrderDetails(provenBody)));
      }
      // 운영자가 "이 예약 받기"를 눌렀으면 할인 단계는 끝난 것이다 — 아래에서 확정으로 마친다.
      const _accepted = _own.status === 'CONFIRMED' && !!_own.seatAcceptedAt && _own.checksPending === false && _own.seatUnconfirmed !== true;
      if (_accepted) await updateAttempt(attempt, { promoStageUnknown: false, stages: { promo: { ...stages.promo, state: 'completed', acceptedByOperator: true, atMs: Date.now() } } }).then(() => { promoTrace.promoStageUnknown = false; });
      else return _promoQuarantine(attempt.lock.promoStageUnknownReason || 'stage_started_without_record', attempt.lock.promoAlert);
    }
    // 이어서 하는 결제: 그 사이 취소·환불된 예약이면 할인 횟수를 세지 않고, 한도를 넘겼어도 여기서 또 환불하지 않는다(아래 release 가 예약대로 닫는다).
    //   취소나 환불이 진행 중이거나 예약을 못 읽었으면 아무것도 하지 않고 다음 확인 때 다시 본다.
    let _bookingOver = false;
    if (_promoKnown && !stages.promo && attempt.recovering) {
      const _nowBooking = await bookingNow().catch(() => null);
      _bookingOver = isStoppedBookingStatus((_nowBooking || {}).status);
      if (_nowBooking && !_bookingOver && (isCancelRunning(_nowBooking) || _nowBooking.refundOpen === true)) return answerCancelling();
      if (!_nowBooking) return answerUnreadable();
    }
    if (_promoKnown && !stages.promo && !_bookingOver) {
      const upper = _promoUpper;
      const db = initAdminDb('capturePaypalOrder');
      let promoStageClaimed = false;
      try { await markStage('promo', { state: 'started', code: upper }); promoStageClaimed = true; } catch (e) {
        console.error('[capturePaypalOrder] promo stage marker failed — increment skipped (ambiguity guard):', e.message);
      }
      if (!promoStageClaimed) return _promoQuarantine('stage_marker_write_failed');
      if (promoStageClaimed) {
        if (db) {
          let promoResult;
          try {
            promoResult = await incrementGlobalPromoUsage({ db, code: upper, orderID });
          } catch (promoErr) {
            // Transaction infra error — log + skip the cap enforcement (better
            // than refunding a legit payment over a Firestore blip). The
            // applyPromoCode soft-gate already filtered most over-limit attempts.
            console.error('[capturePaypalOrder] global_promo_usage transaction crashed:', promoErr.message);
            promoResult = null;
          }
          if (promoResult && !promoResult.ok && promoResult.code === 'PROMO_LIMIT_EXCEEDED') {
            console.warn('[capturePaypalOrder] PROMO_LIMIT_EXCEEDED race detected:',
              { orderID, promoCode: upper, usedCount: promoResult.usedCount, maxUses: promoResult.maxUses });
            // A resumed payment never starts a refund (the settle sweep, or a guest who only checks the order): nobody asked for this one yet, so the operator decides.
            //   Only the run that has just charged gives the money back by itself.
            if (reconciled.source !== 'post') {
              const _nowBooking = await bookingNow().catch(() => null);
              const over = isStoppedBookingStatus((_nowBooking || {}).status);
              if (!_nowBooking || over || isCancelRunning(_nowBooking) || _nowBooking.refundOpen === true) return leavePromo(over); // 못 읽었으면 "환불해 주세요"라고 하지 않고 다음에 다시 본다
              return _promoQuarantine('limit_exceeded_while_settling', 'promoOverNotRefunded');
            }
            // 0) 🔴 Durable terminal result BEFORE any external refund: every same-order replay from now on
            //    gets this 409 (never confirmed, never a second increment or refund). If this cannot be
            //    recorded, the refund stays with the operator (fail closed, 202).
            const promoBody = _err(
              `Promo code "${upper}" reached its usage limit. A manual refund will be issued — operator notified.`,
              'PROMO_LIMIT_EXCEEDED'
            );
            try {
              // Atomic: lock terminal + booking REFUND_PENDING + retry intent closed (held intent never opens).
              await recordTerminalBeforeRefund({
                db: dbForLock, attempt, orderID, retryDocIds: [orderID], refundReason: 'PROMO_LIMIT_EXCEEDED', timestamp: FieldValue.serverTimestamp(),
                lockPatch: {
                  stages: { promo: { state: 'completed', code: upper, limitExceeded: true, atMs: Date.now() } },
                  finalOutcome: 'promo_refund_required', finalResponse: { status: 409, body: promoBody },
                },
              });
            } catch (recordErr) {
              if (recordErr.code === 'BOOKING_OVER' || recordErr.code === 'BOOKING_CHANGING') return leavePromo(recordErr.code === 'BOOKING_OVER');
              await settleAlert(notifyOperator('coupon-race', paymentAlertText('promoOverNotRefunded', { ref: orderID, trip: _snapTrip, facts: [['할인 코드', upper]], tech: ['PROMO_LIMIT_EXCEEDED', '종결 기록 실패'] }), { skipPrefix: true }));
              return _promoQuarantine(`limit_exceeded_record_failed: ${recordErr.message}`, 'promoOverNotRefunded'); // 앞 알림과 같은 할 일(환불) — "예약을 마저" 라고 하면 환불한 예약이 되살아난다
            }
            console.warn('[capturePaypalOrder] booking stopped as', 'REFUND_PENDING', '— terminal recorded before refund:', orderID);
            notifyOperator('coupon-race',
              paymentAlertText('promoOverRefunding', { ref: orderID, trip: _snapTrip, facts: promoFacts(upper, promoResult), tech: ['PROMO_LIMIT_EXCEEDED'] }), { skipPrefix: true }
            ).catch((alertErr) => console.error('[capturePaypalOrder] operator alert failed:', alertErr.message));
            // 1) Refund the PayPal capture (we already charged the user).
            let refundOk = false;
            let provenRefundID = null; // strict receipt proof — gates only the terminal client answer (step 4)
            try {
              const refundRes = await refundPaypalCapture({
                captureID,
                // 🔴 이중환불 방어 키 (2026-07-15). orderID + 사유 — 이 주문의 PROMO 자동환불 1건.
                //   used_paypal_orders 락이 재capture 를 막아 여기 두 번 도달하지 않지만,
                //   helper 가 키를 필수로 요구하고(fail-closed) 이 경로도 타임아웃 창이 있다.
                //   captureID 단독 금지 — cart 자식들이 captureID 를 공유한다(helper 주석 참조).
                idempotencyKey: `${orderID}:promo-limit`,
                refundUSD: amount,
                // capture 통화 우선 — 이 스코프에 검증된 통화가 이미 있다.
                currency: _verdict && _verdict.currency,
                note: `PROMO_LIMIT_EXCEEDED race (${upper}) — auto refund`,
                isSandbox: _isSandboxCapture,
                receipt: true,
              });
              // 🔴 F3b (2026-07-16): PENDING(비종단)을 REFUNDED 로 확정하면 미환불 은폐다. final 이
              //   true(=COMPLETED)일 때만 REFUNDED, PENDING 은 아래 REFUND_PENDING 분기로 떨어뜨린다.
              //   (helper F3a 가 PENDING 에 final:false 를 준다 — paypal-refund-idempotency.test.ts 보증.)
              refundOk = !!(refundRes?.ok && refundRes?.final);
              provenRefundID = provenFullRefundID(refundRes, { amountMinor: _verdict && _verdict.amountMinor, currency: _verdict && _verdict.currency });
            } catch (refundErr) {
              console.error('[capturePaypalOrder] auto-refund failed (operator must refund manually):', refundErr.message);
            }
            // 2) The booking is already REFUND_PENDING (written atomically with the terminal record above);
            //    a completed refund upgrades it to REFUNDED. Nothing else is ever downgraded.
            let refundTransitioned = false;
            try {
              if (refundOk) {
                refundTransitioned = await markRefundCompleted({
                  db, orderID, timestamp: FieldValue.serverTimestamp(), refundID: provenRefundID || undefined,
                  // Strict proof (review item C): only a proven FULL refund of this verified capture.
                  proof: provenRefundID ? buildFullRefundProof({ captureID, currency: _verdict.currency, amountMinor: _verdict.amountMinor, refundIDs: [provenRefundID], source: 'capture-auto', environment: _environment }) : null,
                });
              }
            } catch (markErr) {
              console.error('[capturePaypalOrder] booking refund-mark failed (non-fatal):', markErr.message);
            }
            // 2.5) 🔴 쿠폰 복구 (버그헌트 #2 2026-06-19): PROMO 한도초과 자동환불 시, capture 성공으로
            //      이미 소진(isUsed=true)된 개인 쿠폰을 복구하지 않으면 사용자는 환불받아도 1회용 쿠폰
            //      영구 손실. capture-fail 경로(위)와 동일하게 복구.
            if (couponLockRef) {
              try {
                await couponLockRef.update({ isUsed: false, usedAt: null, usedOrderID: null, pendingCapture: false });
              } catch (cErr) {
                console.warn('[capturePaypalOrder] coupon restore after promo-refund failed (non-fatal):', cErr.message);
              }
            }
            // 3) Operator alert — even though we auto-refunded, operator should
            //    know the cap is being hit (may want to extend the campaign).
            await settleAlert(notifyOperator('coupon-race',
              paymentAlertText(refundOk ? 'promoOverRefunded' : 'promoOverRefundUnsure', { ref: orderID, trip: _snapTrip, facts: promoFacts(upper, promoResult), tech: ['PROMO_LIMIT_EXCEEDED'] }), { skipPrefix: true }
            ));
            // 4) User response — explain refund. The terminal record was written before the refund; only
            //    the message is refreshed with the refund outcome (best effort).
            const refundedBody = refundOk
              ? _err(`Promo code "${upper}" reached its usage limit. Your payment has been refunded — please retry without the promo code.`, 'PROMO_LIMIT_EXCEEDED')
              : promoBody;
            // Terminal proof for the client (releases its recovery pointer): ONLY a strictly proven full refund (PayPal's own receipt).
            //   2026-12-25: also when the booking could not be marked REFUNDED just now — the webhook writes that; the guest is not kept waiting. It is answered only once stored, so the
            //   same-order replay returns the same proof; otherwise the old body (pointer stays) is answered.
            const proofBody = provenRefundID
              ? { ...refundedBody, orderID, finalized: true, paymentStatus: 'REFUNDED', refundID: provenRefundID }
              : null;
            let answerBody = refundedBody;
            if (proofBody) {
              try {
                await updateAttempt(attempt, { finalOutcome: 'promo_refunded', finalResponse: { status: 409, body: proofBody } });
                answerBody = proofBody;
              } catch (storeErr) {
                console.error('[capturePaypalOrder] refund proof not stored — answering without proof:', storeErr.message);
              }
            }
            if (answerBody !== proofBody) {
              await updateAttempt(attempt, { finalOutcome: refundOk ? 'promo_refunded' : 'promo_refund_pending', finalResponse: { status: 409, body: refundedBody } }).catch(() => {});
            }
            res.writeHead(409, JSON_CORS);
            // 2026-12-22 Astra final review #5 / extra review #2: a refund told to anyone but the one who may see the order's details
            //   carries no refund details.
            return res.end(JSON.stringify(mayShowOrderDetails({ snapshot: _recoverySnapshot, intent, askerUid: _askerUid, later: attempt.recovering }) ? answerBody : withoutOrderDetails(answerBody)));
          }
          await markStage('promo', { state: 'completed', code: upper, ok: !!(promoResult && promoResult.ok), crashed: promoResult === null }).catch(() => {});
        } else {
          await markStage('promo', { state: 'completed', code: upper, skipped: 'no_db' }).catch(() => {});
        }
      }
    }

    // 3. Booking-processor trigger — PR #436 (Audit Y-H8 — 2026-05-16).
    //
    // 이전 fire-and-forget `fetch().catch()` 는 HTTP 500/504 같은 비-2xx 응답에는
    // .catch 가 발화 안 함 → user 는 "예약 확정" 받았는데 downstream (Google Sheets,
    // 고객 확인 이메일, voucher PDF, 텔레그램 채널 #2) 가 silent fail. 운영자가
    // 수동으로 /admin-replay-booking-notifications 돌리기 전에는 사라짐.
    //
    // 이제 triggerBookingProcessor helper 가:
    //   - AbortController 로 45s timeout (Sandbox 실측 processor 약 33s)
    //   - response.ok 검증 (비-2xx 도 실패로 처리)
    //   - 실패 시 pending_processor_retries/{orderID} 등록 + 운영자 텔레그램 alert
    //   - 5분 마다 processor-retry-sweep cron 이 재시도
    // 2026-12-11 정정: 손님 응답은 즉시가 아니다 — 아래 await 로 processor 가 끝난 뒤에 응답한다.
    //   (예약 문서는 위 persistBookingsAtomically 에서 이미 저장됨. 기다리는 까닭 = processor 결과를
    //   장부에 남기고, 서버리스 함수가 응답 뒤 멈춰 뒤처리가 끊기지 않게.) helper promise 는 항상
    //   resolve 하므로(실패 = 재시도 장부) 결제 결과는 바뀌지 않는다. 보통 5~10초(첫 실행 + PDF,
    //   미리보기 실측 약 9초), 최대 45s timeout — Vercel maxDuration 60s 안. 화면은 그동안 노란 칸 안내.
    const siteUrl = internalApiBase();
    // Replay never re-dispatches a done / manual-intervention / permanent-failure intent, and durable
    //   retry records are written through persisters that keep attempts and terminal states intact.
    // Mandatory checks settled without a terminal outcome: open the held intent for normal dispatch. If the
    //   release cannot be recorded the intent stays non-runnable and the answer stays 202 (replay releases it).
    const retryStatusNow = await releaseIntent(seatFull ? [orderID] : []);
    if (!retryStatusNow) return undefined; // answered: asked again later
    if (retryStatusNow === 'stopped') return answerStopped();
    if (retryStatusNow === SEAT_FULL) {
      // 자리가 없다. 돈과 예약은 두되 "확정"이라고 하지 않고 확인 메일도 보내지 않는다 — 받을지 돌려줄지는 운영자가 정한다(위에서 알렸다).
      const seatBody = { ...pendingPaymentResponse({ orderID, flow: 'single', ...paymentState({ captureVerified }), review: true }), reviewReason: SEAT_FULL };
      await finalizeAttempt(attempt, { ...(attempt.recovering ? watchForSecondPayment() : {}), ...followSeatAlert(), finalOutcome: SEAT_FULL, finalResponse: { status: 202, body: seatBody } }).catch(() => {});
      res.writeHead(202, JSON_CORS);
      return res.end(JSON.stringify(seatBody));
    }
    let processorResult;
    if (_settling && shouldDispatchRetry(retryStatusNow)) {
      // The intent is open now: processor-retry-sweep (every 5 minutes) sends the mail and voucher. It does not fit in this cron's time.
      processorResult = { ok: false, outcome: 'retryable' };
    } else if (shouldDispatchRetry(retryStatusNow)) {
      processorResult = await triggerBookingProcessor({
        db: dbForLock,
        siteUrl,
        payload: processorPayload,
        source: 'capturePaypalOrder',
        notify,
        persistRetry: makeRetryPersister({ db: dbForLock, timestamp: FieldValue.serverTimestamp() }),
        timeoutMs: 45_000,
      });
      try {
        await recordProcessorResult({ db: dbForLock, orderID, retryDocId: orderID, result: processorResult, timestamp: FieldValue.serverTimestamp() });
      } catch (processorStateErr) {
        // 성공 표시 저장이 실패해도 Capture 전에 만든 pending intent가 남아
        // cron이 같은 orderID로 안전하게 수렴한다.
        console.error('[capturePaypalOrder] processor state persist failed:', processorStateErr.message);
      }
    } else {
      console.log('[capturePaypalOrder] processor intent not runnable on replay:', orderID, retryStatusNow);
      processorResult = { ok: retryStatusNow === 'done', outcome: retryStatusNow === 'done' ? 'completed' : retryStatusNow };
    }

    // 4. 결제·예약 확정 응답. 후속 실패는 durable queue가 별도로 재처리한다.
    const _showDetails = mayShowOrderDetails({ snapshot: _recoverySnapshot, intent, askerUid: _askerUid, later: attempt.recovering });
    const successBody = _ok({
      orderID,
      // 2026-12-11 ①: cleaned booker (form) values for the confirmation screen ('' → screen shows the payer).
      //   Live answer to the paying caller only; the replay record below stays contact-free.
      //   2026-12-20: a member's contact data goes to that member's verified sign-in only.
      //   Concert van made signed out: who paid is not kept, so only the first answer to the browser that ordered shows the payer.
      //   2026-12-22 (Astra re-review #5): the same for every product — a guest order's contact goes to the first answer only.
      //   2026-12-22 (Astra extra review #1·#2): only to whoever may see the order's details (mayShowOrderDetails).
      ...(!_showDetails || mustHideContact(_recoverySnapshot, _askerUid, intent) || (_snapVan && !_snapOwnerUid && (attempt.recovering || !_sameOrderProven)) ? {} : {
        payerEmail,
        payerName,
        bookerName: joinContactName(bookerLastName, bookerFirstName),
        bookerEmail,
      }),
      // 2026-12-22 Astra 3rd review #2: a later answer to anyone but the order's own member (another visitor may ask) has no amount.
      ...(_showDetails ? { amount } : {}),
      currency: 'USD',
      ...(_snapProductType ? { productType: _snapProductType } : {}),
      processorOutcome: processorResult.outcome || 'retryable',
      message: '예약이 확정되었습니다. 확인 이메일을 발송 중입니다.',
    });
    successBody.finalized = true;
    // Minimal replay record (no contact data) for later same-order calls from the authorized caller.
    await finalizeAttempt(attempt, {
      ...(attempt.recovering ? watchForSecondPayment() : {}), // 늦게 끝난 결제는 하루 동안 다른 주문으로 또 냈는지 본다
      finalOutcome: 'confirmed', processorOutcome: processorResult.outcome || 'retryable',
      finalResponse: { status: 200, body: { ok: true, finalized: true, data: { orderID, amount, currency: 'USD', ...(_snapProductType ? { productType: _snapProductType } : {}), processorOutcome: processorResult.outcome || 'retryable', message: 'Booking confirmed.' } } },
    }).catch((finalizeErr) => { console.error('[capturePaypalOrder] finalize marker failed (booking durable; replay-safe):', finalizeErr.message); });
    res.writeHead(200, JSON_CORS);
    res.end(JSON.stringify(successBody));
  } catch (err) {
    console.error('[capturePaypalOrder] Error:', err);
    // r22: an unproven request's POST-less record (and its pre-locked coupon) never survives an unexpected exception.
    if (preCapture.attempt && !preCapture.proven) {
      await discardAttempt(preCapture.attempt, 'unproven-exception', { voidOrder: false, releaseCoupon: preCapture.coupon })
        .catch((e) => console.warn('[capturePaypalOrder] unproven attempt cleanup failed:', e.message));
    }
    await reportError(err, !preCapture.mayCharge && !preCapture.proven);
    // r22 S3: fixed text — the original (Firestore / SDK / OAuth) message stays in the log only.
    res.writeHead(500, JSON_CORS);
    res.end(JSON.stringify(_err('Payment could not be processed right now — please try again or contact us.', 'INTERNAL_ERROR')));
  }
}
