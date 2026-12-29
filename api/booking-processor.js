/**
 * CocoTripKR — 예약 처리 오케스트레이터
 * POST /api/booking-processor
 *
 * capturePaypalOrder 성공 후 내부적으로 호출됨
 * 실행 순서:
 *  1. Google Sheets에 예약 기록 추가
 *  2. 주문에 저장된 USD/KRW 금액 확인
 *  3. 예약 번호 = 예약 문서의 번호 (새로 만들지 않는다)
 *  4. Gemini 1호 → 텔레그램 알림 메시지 생성
 *  5. 텔레그램 → 태연님 알림 전송
 *  6. Gemini 2호 → 확인 이메일 + 바우처 텍스트 생성
 *  7. Gmail → 고객 확인 이메일 발송
 *  8. Google Sheets 상태 → '확정' 업데이트
 *
 * CONTEXT: CocoTripKR 자동화 메인 함수
 * ENV: 모든 관련 환경변수 필요
 */

import { captureError } from './_shared/sentry.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { appendBooking, updateBookingStatus } from './_google-sheets.js';
import { isPreviewSuppressed, isPreviewEmailSuppressedFor, isNotificationSuppressed, emailSuppressedReceipt, sheetsSuppressedReceipt, operatorSuppressedReceipt } from './_shared/preview-notification-policy.js';
// 2026-05-04: telegram 2-채널 분리 후 sendBookingAlert / notify 직접 호출은 미사용.
import { sendDispatchAlert, sendBookingPaymentAlert, sendErrorAlert } from './_telegram.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { paymentAlertText } from './_shared/payment-alert-text.js';
import { escapeTelegram } from './_shared/escape.js';
import { notify } from './_shared/notify.js';
import { safeParseAmountUSD } from './_shared/amount-guard.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { promisedStart } from './_shared/refund-start-time.js';

// ── 어드민 bypass 감지 ───────────────────────────────────────────────────
// capturePaypalOrder → booking-processor 호출 시 orderID 에 ADMIN-BYPASS- prefix 가
// 붙어 있으면 결제 우회 예약으로 간주. paymentGate.js 와 동일 prefix 규약 사용.
function isAdminBypassOrder(orderID) {
  return typeof orderID === 'string' && orderID.startsWith('ADMIN-BYPASS-');
}
import { sendBookingConfirmation, buildDefaultConfirmationEmail, sendEmail } from './_send-email.js';
import { generateVoucherPDF } from './_generate-voucher.js';
import { createWalletPass }   from './_create-wallet-pass.js';
import { loadPricingSpec, isCustomEstimateProduct } from './_shared/pricing.js';
import { bookingDocKeysOf } from './_shared/retry-payload.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { buildManageLinkEmail } from './_shared/booking-manage-link-emails.js';
import { bookingGuestName, cleanPickupText } from './_shared/booking-contact.js';
import {
  bookingStepGuards, BOOKING_STEP_MARKERS, stepStateField,
  claimStepSafe, finalizeStep, completeStep, markOutcomeUnknown, CLAIM,
} from './_shared/booking-idempotency.js';
import { internalMoneyApiBase, vercelBypassHeaders, publicSiteOrigin } from './_shared/internal-base-url.js';
import { isGuestManagedBooking } from './_shared/booking-access.js';
import { createBookingManageToken } from './_shared/booking-manage-token.js';
import { bookingViewUrl } from './_shared/booking-view-link.js';
import {
  STEP, overallOutcome, stepFromClaimReason, stepFromFinalize,
  stepFromLedgerReason, stepFromLoyaltyHttp, isAmbiguousSendError,
} from './_shared/processor-outcome.js';
import { activateAiPlannerPurchase } from './_shared/ai-purchase-benefits.js';
import { isAiPlannerProduct } from './_shared/ai-planner-policy.js';
import { fetchAuthoritativeCaptureStatus } from './_shared/refund-ledger.js';
import { getPaypalAccessToken, resolveIsSandbox } from './_shared/paypal.js';
import { issuePurchaseCouponsForOrder } from './onboarding-coupons.js';


// ── 🔴 2026-07-29: 포인트 원장 근거 조회 (P0) ────────────────────────────────
/**
 * bookings/{orderID} 에서 **PayPal capture 로 검증된** 적립 근거만 읽어온다.
 *
 * 왜 문서를 다시 읽나: 이 endpoint 의 요청 body 는 신뢰 대상이 아니다.
 * 예약 문서는 capturePaypalOrder 가 PayPal capture 응답을 검증한 뒤에만 쓰므로,
 * 금액(amountUSD)·구매자(uid)·캡처(captureID)의 유일한 신뢰 출처다.
 *
 * 하나라도 빠지면 적립하지 않는다(fail-closed). 게스트 결제(uid 없음)는 정상 skip.
 */
async function readVerifiedLedgerBasis(orderID) {
  if (!orderID) return { ok: false, reason: 'no-orderID' };
  // 운영자 테스트/우회 주문은 매출·포인트 어디에도 넣지 않는다(loyalty 쪽에도 같은 가드).
  if (/^(TEST-|ADMIN-BYPASS-)/.test(String(orderID))) {
    return { ok: false, reason: 'admin-or-test-order' };
  }
  let snap;
  try {
    const db = initAdminDb('booking-processor:ledger');
    if (!db) return { ok: false, reason: 'firestore-unavailable' };
    snap = await db.collection('bookings').doc(String(orderID)).get();
  } catch (e) {
    return { ok: false, reason: `lookup-failed: ${e.message}` };
  }
  if (!snap.exists) return { ok: false, reason: 'booking-not-found' };
  const d = snap.data() || {};
  const bookingStatus = String(d.status || '');

  // 🔴 2026-07-29: "0원이니까 무료겠지" 로 추정하지 않는다.
  //   유료 예약의 금액이 NaN·0·음수·누락이어도 그렇게 추정하면 **금액 오류가 무료로 둔갑**해
  //   전체 처리가 completed 로 닫힌다(적립 누락이 정상 처리로 기록된다).
  //   무료 판정은 **서버가 남긴 근거**만 인정한다.
  if (d.isFreeCoupon === true) return { ok: false, reason: 'free-verified: isFreeCoupon' };
  if (d.paymentSource === 'ai-coupon') return { ok: false, reason: 'free-verified: ai-coupon' };
  if (d.isFreeOrder === true) return { ok: false, reason: 'free-verified: isFreeOrder' };
  if (d.freeReason) return { ok: false, reason: `free-verified: ${String(d.freeReason).slice(0, 40)}` };
  if (bookingStatus === 'REFUNDED' || bookingStatus === 'CANCELED') {
    return { ok: false, reason: 'fully-refunded-or-canceled' };
  }

  if (d.paymentVerified !== true) return { ok: false, reason: 'payment-not-verified' };
  if (!d.captureID) return { ok: false, reason: 'no-captureID' };
  // 🔴 금액 검사를 uid 검사보다 **먼저** 한다. 순서가 반대면 게스트 결제에서
  //   금액 오류가 "게스트라 제외" 로 가려진다.
  const amountUSD = Number(d.amountUSD);
  if (!Number.isFinite(amountUSD) || amountUSD <= 0) return { ok: false, reason: 'invalid-amount' };
  if (!d.uid) return { ok: false, reason: 'no-verified-uid (guest checkout)' };
  return {
    ok: true,
    uid: String(d.uid),
    amountUSD,
    captureID: String(d.captureID),
    productType: String(d.productType || ''),
    purchaseCouponsEnabled: d.purchaseCouponsEnabled === true,
  };
}

// 결제 버튼은 'ai-planner-full'(하이픈)을 보내고 예약에도 그대로 저장된다 — 상품 이름은 공용 판별로만 읽는다.
async function ensurePaidAiBenefits({ ledger, orderID }) {
  if (!ledger || !ledger.ok || !isAiPlannerProduct(ledger.productType)) {
    return { ok: true, skipped: true };
  }
  const db = initAdminDb('booking-processor:ai-benefits');
  if (!db) return { ok: false, reason: 'firestore-unavailable' };
  try {
    const { FieldValue } = await import('firebase-admin/firestore');
    const purchase = { db, FieldValue, uid: ledger.uid, orderID };
    let activation = await activateAiPlannerPurchase(purchase);
    // 정산 대기(PayPal 보류) — 아직 아무것도 주지 않는다. 정산 완료 알림(paypal-webhook)이 그때 지급한다.
    //   그 알림이 예약 저장보다 먼저 왔으면 다시 오지 않으므로, 예약이 저장된 지금 PayPal 에 한 번 직접 묻는다.
    //   이 조회 뒤에 정산되면 알림이 저장된 예약을 찾는다. 조회가 실패하면 재시도로 남긴다.
    if (activation.reason === 'payment-pending') {
      const captureStatus = await fetchAuthoritativeCaptureStatus(ledger.captureID, { getPaypalAccessToken, isSandbox: resolveIsSandbox() });
      if (!captureStatus) return { ok: false, reason: 'capture-status-unavailable' };
      // 부분 환불(PARTIALLY_REFUNDED)도 돈이 들어온 뒤의 상태다 — 구매는 그대로 유효하다(refund-ledger 와 같은 기준).
      if (captureStatus !== 'COMPLETED' && captureStatus !== 'PARTIALLY_REFUNDED') return { ok: true, skipped: true, reason: 'payment-pending' };
      activation = await activateAiPlannerPurchase({ ...purchase, settledCaptureID: ledger.captureID });
    }
    let coupons = { issued: 0, skipped: true };
    if (ledger.purchaseCouponsEnabled) {
      coupons = await issuePurchaseCouponsForOrder(db, ledger.uid, orderID);
    }
    return { ok: true, activation, coupons };
  } catch (e) {
    return { ok: false, reason: e.message || 'ai-benefit-failed' };
  }
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

// ── 표준 응답 래퍼 ──
const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

function respond(statusCode, body) {
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) };
}

// 판매 환율은 가격 정본, 완료된 주문은 저장된 거래 금액을 우선한다.

// ── 고객 언어 감지 (간단 휴리스틱) ──────────────────────────────────────
function detectLanguage(email = '', name = '') {
  // 이메일 도메인으로 대략 추정
  if (email.endsWith('.jp') || /[\u3040-\u30FF]/.test(name)) return 'ja';
  if (email.endsWith('.cn') || /[\u4E00-\u9FFF]/.test(name)) return 'zh';
  if (/[\uAC00-\uD7AF]/.test(name)) return 'ko';
  return 'en';
}

// ── 버그 #17 fix: 부수효과 단계 원자 선점 (atomically-claim) ──
// 기존 'check stepGuards → do → setBookingMarker' 는 순차 retry 만 막고 동시 호출
// (cart fan-out + retry-sweep, capture의 제한 시간 뒤 원본 계속 도는 중 retry 재발화)은
// 못 막음 → 두 인스턴스가 둘 다 마커 없음 읽어 sheets/email/loyalty 각각 실행 → 중복.
//
// 해결: 부수효과 진입 전에 해당 마커를 db.runTransaction 으로 원자 선점(CAS).
//  - 트랜잭션은 read + set 만 (외부 I/O 금지) → 실제 append/email/loyalty 는 밖에서.
//  - 마커 없으면 마커 set 하고 claimed=true 반환(내가 선점) → 그 단계 실행.
//  - 마커 있으면 claimed=false (이미 처리됨) → 스킵.
//  - db/orderID 없거나 트랜잭션 실패 시 안전 기본 = claimed=true (처리 진행). 기존
//    단일상품/Firestore-unavailable 동작 100% 불변 (첫 호출은 항상 선점 성공).
//  - 선점 성공 후 단계가 실패하면 마커가 이미 박혀 retry 가 재실행 안 함—
//    기존 setBookingMarker 동작과 동일(성공한 단계만 마커). loyalty 는 실패 시
//    재적립 위해 명시적으로 마커 해제(아래 참조).
//
// 🔴 2026-07-29 (fail-open 제거): 이전에는 Firestore 가 없거나 transaction 이 실패하면
//   `true`(=진행) 를 돌려줬다. **중복 방지 장치가 죽었는데 중복 위험 작업만 계속 나가는**
//   구조라, Firestore 장애 때 확인 메일이 손님에게 여러 번 갔다.
//   이제 선점 저장소가 불능이면 외부 작업을 하지 않고 재시도 상태로 남긴다.
function stepDb() {
  try {
    return initAdminDb('booking-processor');
  } catch {
    return null;
  }
}

/** @returns {Promise<{claimed:boolean, reason:string}>} — claimed=true 일 때만 외부 작업 실행. */
async function claimBookingStep(orderID, field) {
  const db = stepDb();
  if (!db || !orderID) return { claimed: false, reason: CLAIM.STORE_UNAVAILABLE };
  return claimStepSafe({ db, orderID, field });
}

/**
 * 🔴 2026-07-29: 단계 **성공** 확정. 여기서만 완료 타임스탬프를 쓴다.
 *   선점(in_progress)과 완료(completed)를 나눠, 선점 직후 함수가 죽어도
 *   retry 가 다시 처리할 수 있게 한다(이전엔 영원히 스킵됐다).
 *
 * 🔴 외부 작업은 성공했는데 이 기록이 실패하면 상태가 in_progress 로 남는다.
 *   그 상태를 다음 실행이 "다시 보내도 되는 것" 으로 오해하면 중복 발송이다.
 *   → 짧게 재시도하고, 그래도 안 되면 outcome_unknown 으로 격리한다.
 *     (격리 쓰기마저 실패하면 in_progress 로 남지만, 다음 실행의 quarantine 정책이
 *      같은 결론을 내므로 자동 재발송은 여전히 일어나지 않는다.)
 */
async function completeBookingStep(orderID, field, detail) {
  const db = stepDb();
  if (!db || !orderID) return 'retry';
  const { FieldValue } = await import('firebase-admin/firestore');
  const outcome = await finalizeStep({ db, FieldValue, orderID, field, detail });
  return outcome.state;   // 'completed' | 'retry' | 'outcome_unknown'
}

// 버그 #17: loyalty 는 선점 후 earn 실패 시 재적립을 위해 마커를 풀어야 한다
// (기존: 성공 시에만 setBookingMarker = 실패 시 마커 없음 → retry 재적립).
// 선점은 미리 마커를 박으므로, earn 실패 시 명시적으로 delete 해야 동일 의미 유지.
async function releaseBookingStep(orderID, field) {
  if (!orderID || !field) return;
  try {
    const db = initAdminDb('booking-processor');
    if (db) {
      const { FieldValue } = await import('firebase-admin/firestore');
      await db.collection('bookings').doc(orderID).set(
        {
          [field]: FieldValue.delete(),
          [stepStateField(field)]: FieldValue.delete(),
          [`${stepStateField(field)}At`]: FieldValue.delete(),
        },
        { merge: true },
      );
    }
  } catch (e) {
    console.warn(`[booking-processor] 단계 마커 ${field} 해제 실패 (비치명적):`, e.message);
  }
}

/** 실패한 단계 이름을 운영자가 읽을 말로. */
const STEP_WORDS = { sheets: '예약 표에 적기', sheetsUpdate: '예약 표 고치기', telegram: '예약 알림', dispatchBroadcast: '기사 배차 알림', pdf: '바우처 파일', wallet: '지갑 카드', email: '확인 메일', voucherStatus: '메일 보낸 기록', loyalty: '적립' };
const failedStepText = (steps) => steps.map((s) => s.split(':')[0]).map((k) => STEP_WORDS[k] || k).join(', ');

const sameEmailAddress = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * 2026-12-11 (운영자 결정 a): 관리(취소) 링크를 PayPal 주소로 "보내야 함" 표시. 확인 메일을 보내기 **전에** 남긴다 —
 *   확인 메일이 나간 뒤 링크 메일 전에 함수가 끊겨도(60초 한도 등) 어드민 목록에 "링크 전달 확인 필요"가 남는다
 *   (날짜 변경 modifyBooking 과 같은 manageLinkPending 꼴). 던지지 않는다.
 */
async function markManageLinkPending(orderID, storedBooking) {
  try {
    const db = stepDb();
    if (!db) return;
    const version = Number(storedBooking.manageTokenVersion) || 0;
    await db.collection('bookings').doc(orderID).set({ manageLinkPending: { version, createdAt: new Date().toISOString() } }, { merge: true });
  } catch (e) {
    console.warn('[booking-processor] manageLinkPending 표시 실패(계속 보냄):', (e && e.message) || 'unknown');
  }
}

/**
 * 2026-12-11 (운영자 결정 a): 확인 메일과 다른 주소(결제한 PayPal)로 예약 관리(취소) 링크만 따로 보낸다.
 *   메일 = 어드민 "관리 링크 다시 보내기"와 같은 buildManageLinkEmail(처음 보내는 문구). 표시(markManageLinkPending)는
 *   확인 메일 전에 이미 남겼다 → 성공하면(버전이 같을 때만) 지운다. 실패하면 표시가 남고 운영자가 다시 보낸다(자동 재발송 없음).
 *   던지지 않는다. 🔴 링크·토큰·주소는 로그·알림에 넣지 않는다.
 *   2026-12-12 (Fable 다시 보기 B): confirmFellBack = 폼 주소가 거절돼 확인 메일도 PayPal 주소로 갔다 → 메일 문구·알림 글을 실제와 맞춘다.
 */
async function sendManageLinkSeparately({ orderID, bookingRef, storedBooking, language, manageUrl, to, confirmFellBack = false }) {
  const version = Number(storedBooking.manageTokenVersion) || 0;
  const db = stepDb();
  const ref = db ? db.collection('bookings').doc(orderID) : null;
  try {
    const mail = buildManageLinkEmail({
      language,
      bookingRef,
      label: customerServiceLabel({ productType: storedBooking.productType, memo: storedBooking.memo, tourDate: storedBooking.tourDate, courseSwapAgreed: storedBooking.courseSwapAgreed }, language),
      tourDate: storedBooking.tourDate,
      manageUrl,
      firstSend: true,
      confirmFellBack,
    });
    const receipt = await sendEmail({ to, ...mail });
    // 2026-12-12: 미리보기에서 링크 받는 곳(PayPal 주소)이 시험 주소가 아니면 공통 문이 막는다 → 안 나간 메일을 "보냄"으로
    //   적지 않는다(manageLinkPending 남김 = 어드민 "링크 전달 확인 필요"). 운영에서는 막히지 않는다.
    if (isNotificationSuppressed(receipt)) {
      console.log('[booking-processor] 관리 링크 메일 = 미리보기 정책으로 안 보냄(표시 남김):', orderID);
      return;
    }
  } catch (e) {
    console.error('[booking-processor] 관리 링크 메일 실패:', orderID, (e && e.code) || 'SEND_FAILED');
    throttledTelegramAlert({
      key: `manage-link-separate-failed-${orderID}`,
      channel: 'admin',
      severity: 'high',
      message: `⚠️ <b>새 예약 — 관리(취소) 링크 메일 실패</b>\n<code>${escapeTelegram(bookingRef)}</code>\n`
        + (confirmFellBack
          ? '확인 메일은 폼 이메일이 거절돼 결제한 PayPal 주소로 나갔습니다(링크 없이). 링크도 그 PayPal 주소로 가야 합니다.\n'
          : '확인 메일은 폼 이메일로 나갔습니다. 링크는 결제한 PayPal 주소로 가야 합니다.\n')
        + '→ 어드민 예약 목록 "링크 전달 확인 필요" → 관리 링크 다시 보내기',
      context: { orderID },
    }).catch(() => {});
    return;
  }
  try {
    if (ref) {
      const { FieldValue } = await import('firebase-admin/firestore');
      await db.runTransaction(async (tx) => {
        const latestSnap = await tx.get(ref);
        const latest = latestSnap.exists ? (latestSnap.data() || {}) : {};
        const pending = latest.manageLinkPending;
        if ((Number(latest.manageTokenVersion) || 0) !== version || !pending || Number(pending.version) !== version) return;
        tx.update(ref, { manageLinkPending: FieldValue.delete(), manageLinkSentAt: FieldValue.serverTimestamp() });
      });
    }
  } catch (e) {
    console.warn('[booking-processor] manageLinkPending 지우기 실패(메일은 나감):', e.message);
  }
}

// ── 메인 핸들러 ──────────────────────────────────────────────────────────
const originalHandler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return respond(200, {});
  if (event.httpMethod !== 'POST') return respond(405, _err('Method not allowed', 'METHOD_NOT_ALLOWED'));

  let body;
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return respond(400, _err('Invalid JSON body', 'INVALID_BODY'));
  }

  const {
    orderID,
    payerEmail,
    payerName,
    amount: requestAmount,     // USD amount string
    // 예약 상세 정보 (프론트에서 함께 전달)
    product,
    tourDate,
    paxCount,
    vehicleType,
    couponApplied,
    itineraryData,
    userEmail,          // 이슈#1 fix: 로열티 적립 등에 활용
    bookingRef: externalBookingRef,  // 장바구니(주문번호__L0)만 보낸다. 일반·수동(QR) 결제 글에는 없다.
    requiresReconciliation,  // 2026-05-04: charter_custom_estimate booking 표식
    language: requestedLanguage,  // 2026-07-17: 고객 실제 UI 언어 (capture body 경유). 없으면 휴리스틱 폴백.
  } = body;
  // 재시도 문서에서 온 글이면 아래에서 예약 문서 값으로 바뀐다(bookingDocKeys).
  let { pickupLocation, dropoffLocation, customerPhone, memo, airport } = body;

  if (!orderID || !payerEmail) {
    return respond(400, _err('orderID와 payerEmail은 필수입니다.', 'MISSING_FIELDS'));
  }

  // ── 어드민 결제 우회 감지 + Firestore 기록 ─────────────────────────────
  // paymentGate.js 에서 ADMIN-BYPASS- prefix 허용 시 capturePaypalOrder 가 orderID
  // 그대로 booking-processor 로 전달. 여기서 감지해 bypass 메타데이터를 기록하고
  // 텔레그램 admin(booking) 채널에 알림 전송.
  const adminBypass = isAdminBypassOrder(orderID);
  if (adminBypass) {
    console.log('[booking-processor] 🟢 ADMIN BYPASS 예약 감지 | orderID:', orderID, '| hasEmail:', !!payerEmail);
    try {
      const db = initAdminDb('booking-processor');
      if (db) {
        const { FieldValue } = await import('firebase-admin/firestore');
        await db.collection('bookings').doc(orderID).set({
          paymentMethod: 'admin-bypass',
          bypassReason: 'admin-test',
          paymentVerifiedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        console.log('[booking-processor] 어드민 bypass 메타데이터 기록 완료');
      }
    } catch (bypassDbErr) {
      // 비치명적 — 기록 실패해도 예약 처리는 계속
      console.warn('[booking-processor] bypass 메타데이터 기록 실패:', bypassDbErr.message);
    }
    // 텔레그램 booking 채널 알림 (비치명적)
    notify('booking', [
      '🟢 <b>어드민 테스트 예약 생성 (결제 우회)</b>',
      '',
      `<b>orderID:</b> <code>${escapeTelegram(orderID)}</code>`,
      `<b>상품:</b> ${escapeTelegram(product || '(미지정)')}`,
      `<b>날짜:</b> ${escapeTelegram(tourDate || '(미지정)')}`,
      `<b>결제자:</b> ${escapeTelegram(payerEmail)}`,
      '',
      '<i>ADMIN-BYPASS- prefix — 실제 결제 없이 예약 흐름 E2E 테스트용</i>',
    ].join('\n')).catch((e) => console.warn('[booking-processor] bypass telegram notify 실패:', e.message));
  }

  console.log('[booking-processor] 예약 처리 시작:', { orderID, hasEmail: !!payerEmail, amount: requestAmount });

  let exchangeRate = (loadPricingSpec() || {}).charter_usd_fix_rate || 1350;
  let amountKRW = 0;

  // ── 멱등 가드: 이미 끝낸 단계 스킵 (retry 큐 sweep / admin-replay / cart fan-out 중복 방지) ──
  // 저장 금액 조회가 실패하면 재시도한다. 요청 본문의 금액으로 영수증을 만들지 않는다.
  let stepGuards = bookingStepGuards(null);
  let storedBooking = null;
  try {
    const db = initAdminDb('booking-processor');
    if (db && orderID) {
      const snap = await db.collection('bookings').doc(orderID).get();
      if (snap.exists) {
        storedBooking = snap.data() || {};
        stepGuards = bookingStepGuards(storedBooking);
      }
    }
  } catch (guardErr) {
    console.warn('[booking-processor] 저장 금액·멱등 마커 읽기 실패:', guardErr.message);
    return respond(503, _err('Could not read the recorded booking amount — please retry', 'ORDER_CHECK_UNAVAILABLE'));
  }

  // 예약 번호 = 예약 문서의 번호(결제 완료 화면·내 예약·관리 페이지·변경 메일·어드민이 읽는 값). 여기서 새로 만들지 않는다
  //   — 2026-12-15 전에는 일반 결제마다 난수 CT 번호를 만들어 메일·PDF·지갑·시트만 다른 번호였고, 다시 처리하면 또 바뀌었다.
  const bookingRef = (storedBooking && storedBooking.bookingRef) || externalBookingRef || orderID;

  // 2026-12-14 (web-10-12): 재시도 문서는 손님 정보 칸을 예약 문서 참조로만 둔다(_shared/retry-payload.js retryQueuePayload).
  //   적힌 칸만 예약 문서에서 채운다. 문서나 적힌 칸이 없으면 빈 칸으로 손님 메일을 보내지 않고 다시 시도하게 한다.
  const docKeys = bookingDocKeysOf(body);
  if (docKeys.length) {
    if (!storedBooking || docKeys.some((key) => storedBooking[key] === undefined)) {
      console.warn('[booking-processor] 참조 재시도인데 예약 문서·칸 없음 — 재시도:', orderID);
      return respond(503, _err('Booking record unavailable for a referenced retry — please retry', 'BOOKING_DOC_UNAVAILABLE'));
    }
    for (const key of docKeys) {
      const value = storedBooking[key];
      if (key === 'customerPhone') customerPhone = value;
      else if (key === 'memo') memo = value;
      else if (key === 'pickupLocation') pickupLocation = value;
      else if (key === 'dropoffLocation') dropoffLocation = value;
      else if (key === 'airport') airport = value;
    }
  }

  // 2026-12-20 공연 전용 밴: 공연장·공연 시작은 예약 문서에만 있다. 없으면 틀린 안내를 보내지 않고 다시 시도하게 한다.
  //   호텔·공연장·전화번호도 예약 문서 값만 쓴다 — 다시 보내는 글의 값이 어긋나면 기사가 반대 방향으로 간다.
  const concertVan = (storedBooking && storedBooking.concertVan) || null;
  if (concertVan) ({ pickupLocation, dropoffLocation, customerPhone } = storedBooking);
  if (isConcertVanProduct(product) && !concertVan) {
    console.warn('[booking-processor] 공연 전용 밴인데 예약 문서·공연 정보 없음 — 재시도:', orderID);
    return respond(503, _err('Booking record unavailable for a concert van — please retry', 'BOOKING_DOC_UNAVAILABLE'));
  }

  // PR #452 (Audit Z-H9): malformed `amount` (e.g. 'abc') previously NaN-
  // propagated through KRW conversion + booking record + loyalty earn,
  // surfacing as $NaN in Sheets / email / voucher and silent loss of
  // loyalty points. safeParseAmountUSD returns 0 on invalid + an
  // `invalid` flag so we can alert operator without blocking the booking.
  const amount = storedBooking ? storedBooking.amountUSD : requestAmount;
  const amountGuard = safeParseAmountUSD(amount);
  const amountUSDSafe = amountGuard.value;
  if (amountGuard.invalid) {
    console.error('[booking-processor] amount NaN guard tripped:', { orderID, rawAmount: String(amount).slice(0, 100) });
    throttledTelegramAlert({
      key: 'booking-amount-nan',
      channel: 'admin',
      severity: 'critical',
      message: paymentAlertText('amountUnreadable', {
        ref: bookingRef || orderID, facts: [['손님 메일', payerEmail]], tech: [orderID, 'AMOUNT_NAN', `받은 값 ${String(amount).slice(0, 100)}`],
      }),
      context: { orderID, bookingRef, rawAmount: String(amount).slice(0, 100) },
    }).catch(() => {});
  }

  // 영수증과 전송 자료는 결제 때 저장한 금액을 사용한다. 재시도 때 다시 환산하지 않는다.
  if (storedBooking && Number.isFinite(storedBooking.capturedExchangeRate) && storedBooking.capturedExchangeRate > 0) {
    exchangeRate = storedBooking.capturedExchangeRate;
  }
  amountKRW = storedBooking && Number.isSafeInteger(storedBooking.amountKRW) && storedBooking.amountKRW >= 0
    ? storedBooking.amountKRW : Math.round(amountUSDSafe * exchangeRate);

  // 공항 픽업 정보를 memo에 합쳐 Google Sheets에 노출 (별도 컬럼 추가 없이 태연님 가시성 확보)
  const airportMemoLine = (() => {
    if (!airport || typeof airport !== 'object') return '';
    const { terminal, flightNumber, luggage } = airport;
    const lug = luggage || {};
    const total = (lug.small ?? 0) + (lug.medium ?? 0) + (lug.large ?? 0);
    const parts = [];
    if (terminal) parts.push(`터미널 ${terminal}`);
    if (flightNumber) parts.push(`편명 ${flightNumber}`);
    if (total > 0) parts.push(`수하물 ${total}개(S${lug.small ?? 0}·M${lug.medium ?? 0}·L${lug.large ?? 0})`);
    return parts.length ? `✈ ${parts.join(' · ')}` : '';
  })();
  const enhancedMemo = [airportMemoLine, memo].filter(Boolean).join(' | ');

  // 픽업·출발 시각(HH:MM, 한국 시간, 2026-12-10) — 문서에 남긴 값 > 수동 결제 tourTime > /charter 위저드 > memo 꼴.
  // 그래도 없으면 투어 예약창이 약속한 출발 시각(promisedStart — 결제 뒤 화면과 같은 값).
  // PDF·기본 메일·지갑·AI·기사 알림이 모두 이 값을 쓴다. 없으면 '' → 시각 줄을 만들지 않는다(지어내지 않음).
  const pickupTime = bookingPickupTime({
    pickupTime: storedBooking && storedBooking.pickupTime,
    tourTime: storedBooking && storedBooking.tourTime,
    itineraryData,
    memo,
  }) || (storedBooking && typeof storedBooking.pickupTime === 'string' ? '' : promisedStart({ product, memo })); // 이미 '' 로 정한 옛 예약은 그대로
  // 문서로 다시 만드는 길(어드민 재처리·일괄 재처리·PDF 다시 받기·날짜 변경 PDF·배차 글)에는 itineraryData 가 없다
  // → 정한 값을 빈 값('' = 시각 없음)까지 문서 pickupTime 한 칸에 한 번 남긴다(도우미는 이 칸이 글자면 거기서 끝).
  // 이미 글자로 있으면 위에서 그 값이 골라지므로 다시 쓰지 않는다.
  // 🔴 tourTime 에는 쓰지 않는다(환불 마감이 읽는 칸 — 돈 규칙 그대로).
  if (storedBooking && typeof storedBooking.pickupTime !== 'string') {
    try {
      const db = initAdminDb('booking-processor');
      if (db) await db.collection('bookings').doc(orderID).set({ pickupTime }, { merge: true });
    } catch (pickupErr) {
      console.warn('[booking-processor] pickupTime 기록 실패(계속 진행):', pickupErr.message);
    }
  }

  // 2026-12-11 (운영자 결정 d): 예약자 = 손님이 폼에 적은 여권 영문 이름·이메일(capture 가 정리해 예약 문서에 둔 값).
  //   확인 메일 인사·받는 곳, PDF 이름, 시트 B·C열, 텔레그램 알림, 지갑이 모두 booking.customerName·customerEmail 을 읽는다.
  //   없으면(장바구니·옛 예약·문서 없음) PayPal 값. PayPal 값은 문서 payerName·payerEmail 에 그대로(정산·환불 근거).
  const bookerName = storedBooking && typeof storedBooking.bookerName === 'string' ? storedBooking.bookerName : '';
  const bookerEmail = storedBooking && typeof storedBooking.bookerEmail === 'string' ? storedBooking.bookerEmail : '';
  const booking = {
    bookingRef,
    transactionId: orderID,
    bookedAt: storedBooking && storedBooking.createdAt, // 확인 메일의 무료 이용권 안내가 시행일을 본다
    customerName: bookingGuestName({ bookerName, payerName }) || 'Guest',
    customerEmail: bookerEmail || payerEmail,
    customerPhone: customerPhone || '',
    product: product || '코코트립 서비스',
    tourDate: tourDate || '미정',
    pickupTime,
    // 2026-12-12 (운영자 결정 C): 처리기 들머리 그물 — 배포 전에 쌓인 재시도·옛 문서 다시 보내기·수동 결제 길도 링크·길이를 막는다.
    pickupLocation: cleanPickupText(pickupLocation),
    dropoffLocation: cleanPickupText(dropoffLocation),
    paxCount: paxCount || 1,
    // 2026-12-13 (운영자 "비면 줄 빼기"): 차종이 안 온 예약에 '스타리아'를 채우지 않는다 — 메일·바우처는 빈 값이면 차량 줄을 안 그린다.
    //   이 객체는 예약 문서에 안 쓰인다(보여 주기만: 메일·바우처·텔레그램 '-'·시트 빈칸).
    vehicleType: vehicleType || '',
    amountUSD: amountUSDSafe.toFixed(2),
    amountKRW,
    // 보증금 예약이면 만나는 날 받을 잔금 — 메일과 바우처가 한 줄로 알린다. 예약 문서에서만 읽는다.
    status: (storedBooking && storedBooking.status) || '',
    balanceDueKRW: (storedBooking && storedBooking.balanceDueKRW) || 0,
    balancePaidKRW: (storedBooking && storedBooking.balancePaidKRW) || 0,
    exchangeRate,
    couponApplied: couponApplied || '없음',
    memo: enhancedMemo,
    courseSwapAgreed: (storedBooking && storedBooking.courseSwapAgreed) || null, // 손님이 동의한 다른 길 — 메일·바우처·배차 글이 읽는다
    airport: airport || null,
    concertVan,
    // 2026-12-14 (web-10-12): 추정가 상품이면 글에 표식이 없어도 참 — 결제 첫 메일·바우처·지갑·옛 재시도 문서 모두 한 곳에서.
    requiresReconciliation: !!requiresReconciliation || !!(storedBooking && storedBooking.requiresReconciliation)
      || isCustomEstimateProduct((storedBooking && storedBooking.productType) || product),
    // 운영 앱이 이 예약을 새 예약으로 알리면 결제 영수증은 텔레그램으로 가지 않는다(owner-app-first.js, 결과는 sent). 배차 글은 그대로 간다.
    //   앱이 읽는 칸만 넘긴다. 예약 문서를 못 읽었으면 null = 텔레그램으로 간다.
    appRow: storedBooking && { source: 'bookings', id: orderID, data: Object.fromEntries(
      ['status', 'isTest', 'testMode', 'paypalEnvironment', 'parentOrderID', 'bookingRef'].map((name) => [name, storedBooking[name]])) },
  };

  // 2026-07-17: 고객이 결제한 화면의 실제 UI 언어를 우선 사용. 미전달(구 클라이언트·2026-12-20 이전 장바구니 주문)
  // 이면 기존 휴리스틱(이메일 도메인·이름 문자) 폴백 — gmail 일본인이 영어 이메일 받던 갭 해소.
  const VALID_LANGS = new Set(['en', 'ko', 'ja', 'zh']);
  const language = VALID_LANGS.has(requestedLanguage) ? requestedLanguage : detectLanguage(payerEmail, payerName);
  const results = { bookingRef, steps: {}, stepStatus: {} };

  // ── Step 2: Google Sheets 예약 기록 추가 (멱등: 원자 선점으로 동시 호출 중복 방지) ──
  // 버그 #17: read-then-write 가드 대신 claimBookingStep 으로 마커를 트랜잭션 선점.
  //   stepGuards.skipSheets = 빠른 경로(이미 기록된 게 명백) / claim 실패 = 동시 호출이
  //   먼저 선점함 → 둘 다 'skip'. 선점 성공한 인스턴스만 appendBooking 1회 실행.
  let sheetsRowHint = null;
  // Preview 정책 게이트: claim 이전에 판정(env 는 호출 단위로 불변). 억제 시 claim/append/update 전부 생략.
  const sheetsSuppressed = isPreviewSuppressed('sheets');
  // 2026-12-12 운영자: 미리보기 확인 메일 단계는 받는 곳(booking.customerEmail = 아래 confirmTo)이 회사 시험 주소일 때만 연다
  //   (_send-email.js 의 문과 같은 판정). 운영·개발은 언제나 false = 그대로.
  const emailSuppressed = isPreviewEmailSuppressedFor(booking.customerEmail);
  const sheetsClaim = sheetsSuppressed ? null : (stepGuards.skipSheets
    ? { claimed: false, reason: CLAIM.ALREADY_COMPLETED }
    : await claimBookingStep(orderID, BOOKING_STEP_MARKERS.sheets));
  if (sheetsSuppressed) {
    results.steps.sheets = 'suppressed: preview_policy';
    results.stepStatus.sheets = STEP.SKIPPED;
    results.notificationSuppression = Object.assign(results.notificationSuppression || {}, { sheets: sheetsSuppressedReceipt('append') });
  } else if (!sheetsClaim.claimed) {
    results.steps.sheets = `skip: ${sheetsClaim.reason}`;
    results.stepStatus.sheets = stepFromClaimReason(sheetsClaim.reason);
    console.log('[booking-processor] Sheets 스킵:', sheetsClaim.reason, orderID);
  } else {
    try {
      // appendBooking 이 N열(주문 ID)로 조회 후 없을 때만 추가한다 → 재시도해도 1행.
      const sheetsResult = await appendBooking(booking);
      sheetsRowHint = sheetsResult.appendedRow || null;
      results.steps.sheets = sheetsResult.deduped ? 'ok (already present)' : 'ok';
      console.log('[booking-processor] Sheets 기록 완료, row:', sheetsRowHint);
      // 🔴 여기서 비로소 completed. 선점만으로는 완료로 치지 않는다.
      const sheetsFinal = await completeBookingStep(orderID, BOOKING_STEP_MARKERS.sheets, { row: sheetsRowHint });
      results.stepStatus.sheets = stepFromFinalize(sheetsFinal);
    } catch (err) {
      // 버그 #17: 선점만 하고 append 실패/env-skip → 마커를 풀어 retry 가 재append 하도록.
      //   (기존: 성공 후에만 마커 set = 실패/env-skip 시 마커 없음 → retry 재시도.)
      await releaseBookingStep(orderID, BOOKING_STEP_MARKERS.sheets);
      // B9-31: env 미설정(SheetsEnvSkipped) 시 silent — _google-sheets.js 가 이미 1회 info 로그 출력.
      if (err?.skipped || err?.name === 'SheetsEnvSkipped') {
        results.steps.sheets = 'skipped (env not configured)';
        results.stepStatus.sheets = STEP.SKIPPED;
      } else {
        results.steps.sheets = `error: ${err.message}`;
        // 시트는 N열 주문 ID 로 중복을 막으므로 재시도가 안전하다.
        results.stepStatus.sheets = STEP.RETRYABLE;
        console.error('[booking-processor] Sheets 기록 실패:', err.message);
      }
      // 비치명적 오류 — 계속 진행
    }
  }

  // ── Step 3: 텔레그램 알림 전송 (2026-05-04: 2-채널 분리) ─────────────
  // 사용자 정책: "정보는 텔레그램 드라이버로 보내고 결제내역은 코코트립 봇한테".
  //   - dispatch 채널 (driver bot): 픽업·드롭·시간·차종·인원·공항·메모 등 운행 정보
  //   - booking  채널 (cocotrip bot): USD/KRW 결제 금액·환율·쿠폰·transactionId 등 영수증
  // Gemini 합본 알림은 사용 중지 — 채널별 deterministic 포맷이 일관성 있고 빠름.
  // sendBookingAlert 는 호환을 위해 export 유지하되 미호출.
  //
  // 2026-10-23: 채널별 멱등 — 처리기 재진입(retry sweep·replay) 시 같은 알림이 두 번 가지 않게.
  //   claim(orderID = bookings 문서 id) → claimed 일 때만 전송 → delivery 로 마무리:
  //     sent      → completeStep 직접 기록 (finalizeStep/completeBookingStep 금지 — 실패 시 격리해 버린다).
  //                 기록이 실패해도 선점은 풀지 않는다(in_progress 유지 → quarantine 정책이 재발송을 막는다).
  //     rejected / skipped → 선점 해제(보내지지 않았다 = 다음 실행이 보내도 된다).
  //     unknown   → outcome_unknown 격리(보냈는지 모른다 = 재발송 금지).
  //   선점 결과가 already_completed / in_flight / outcome_unknown / store_unavailable 이면 전송하지 않는다.
  //   알림 결과는 처리기 응답·예약 상태를 바꾸지 않는다.
  // @@STEP3_TELEGRAM_STATE_START@@
  async function sendTelegramChannel(field, send) {
    const claim = await claimBookingStep(orderID, field);
    if (!claim.claimed) return `skip:${claim.reason}`;
    let result;
    try {
      result = await send(booking);
    } catch (err) {
      result = { ok: false, delivery: 'unknown', error: err.message };
    }
    const delivery = (result && result.delivery) || (result && result.ok ? 'sent' : 'unknown');
    const db = stepDb();
    if (delivery === 'sent') {
      try {
        const { FieldValue } = await import('firebase-admin/firestore');
        await completeStep({ db, FieldValue, orderID, field });
      } catch (e) {
        console.warn('[booking-processor] 텔레그램 전송됨 — 완료 기록 실패, 선점 유지(재발송 없음):', field, e.message);
      }
      return 'sent';
    }
    if (delivery === 'rejected' || delivery === 'skipped') {
      await releaseBookingStep(orderID, field);
      return delivery;
    }
    await markOutcomeUnknown({ db, orderID, field, reason: `telegram_delivery_unknown: ${(result && result.error) || ''}` });
    return 'unknown';
  }
  if (isPreviewSuppressed('telegram')) {
    const priorSuppression = (results.notificationSuppression && typeof results.notificationSuppression === 'object')
      ? results.notificationSuppression
      : {};
    results.notificationSuppression = {
      ...priorSuppression,
      telegram: {
        dispatch: operatorSuppressedReceipt('telegram', 'telegram_dispatch'),
        payment: operatorSuppressedReceipt('telegram', 'telegram_payment'),
      },
    };
    results.steps.telegram = 'suppressed: preview_policy';
    console.log('[booking-processor] 텔레그램 알림: preview 정책으로 억제됨 (선점/전송 없음)');
  } else try {
    const [dispatchState, paymentState] = await Promise.all([
      sendTelegramChannel(BOOKING_STEP_MARKERS.telegramDispatch, sendDispatchAlert),
      sendTelegramChannel(BOOKING_STEP_MARKERS.telegramPayment, sendBookingPaymentAlert),
    ]);
    if (dispatchState === 'sent' && paymentState === 'sent') {
      results.steps.telegram = 'ok';
    } else if (dispatchState.startsWith('skip:') && paymentState.startsWith('skip:')) {
      results.steps.telegram = `skip: dispatch=${dispatchState} payment=${paymentState}`;
    } else {
      results.steps.telegram = `partial: dispatch=${dispatchState} payment=${paymentState}`;
    }
    console.log('[booking-processor] 텔레그램 알림: dispatch=', dispatchState, 'payment=', paymentState);
  } catch (err) {
    results.steps.telegram = `error: ${err.message}`;
    console.error('[booking-processor] 텔레그램 전송 실패:', err.message);
  }
  // @@STEP3_TELEGRAM_STATE_END@@

  // ── Step 3.5: (옵션) 자동 driver 배차 broadcast ─────────────────────
  // C2 (2026-05-04): driver bot 으로 [✓ 수락]/[✗ 거절] 인라인 키보드 메시지를
  // 활성 기사 전원에게 broadcast — first-to-accept wins. 어드민 /dispatch 명령
  // 없이도 결제 직후 즉시 기사들에게 배차 알림 도달.
  //
  // ENV 게이트: AUTO_DISPATCH_BROADCAST=1 일 때만 활성. prod 도입 전 단계적 롤아웃.
  // 배차 쪽 orderID = bookings 문서 ID = 처리기의 orderID (수동 결제는 예약 번호 CT-… 와 다르다).
  // @@STEP35_DISPATCH_BEGIN
  if (process.env.AUTO_DISPATCH_BROADCAST === '1' && isPreviewSuppressed('telegram')) {
    results.steps.dispatchBroadcast = 'suppressed: preview_policy';
    results.notificationSuppression = Object.assign({}, results.notificationSuppression, {
      dispatchBroadcast: operatorSuppressedReceipt('telegram', 'dispatchBroadcast'),
    });
    console.log('[booking-processor] driver broadcast:', results.steps.dispatchBroadcast);
  } else if (process.env.AUTO_DISPATCH_BROADCAST === '1') {
    try {
      if (!orderID) {
        results.steps.dispatchBroadcast = 'skip: no orderID';
      } else {
        const { broadcastDispatchToDrivers } = await import('./_shared/dispatch-helpers.js');
        const r = await broadcastDispatchToDrivers({ orderID, booking });
        results.steps.dispatchBroadcast =
          r.ok ? `sent=${r.sent} failed=${r.failed}` : `none: ${r.errors.join('; ')}`;
        console.log('[booking-processor] driver broadcast:', results.steps.dispatchBroadcast);
      }
    } catch (err) {
      results.steps.dispatchBroadcast = `error: ${err.message}`;
      console.error('[booking-processor] driver broadcast 실패:', err.message);
    }
  }
  // @@STEP35_DISPATCH_END

  // ── Step 4: 보기 전용 예약 링크, 없으면 PDF 바우처 ─────────────────────
  // 2026-12-29 (운영자): 스위치 booking_link_enabled 가 켜져 있고 예약 문서로 링크를 만들 수 있으면 PDF 를 만들지 않는다.
  //   꺼짐·못 읽음·문서 없음·날짜 모름 = 전과 같이 PDF.
  const viewUrl = await bookingViewUrl(stepDb(), storedBooking, orderID);
  let pdfBuffer = null;
  if (viewUrl) results.steps.pdf = 'skip: booking link';
  else try {
    pdfBuffer = await generateVoucherPDF({ ...booking, language }); // 메일과 같은 언어
    results.steps.pdf = 'ok';
    console.log('[booking-processor] PDF 바우처 생성 완료, 크기:', pdfBuffer.length, 'bytes');
  } catch (err) {
    results.steps.pdf = `error: ${err.message}`;
    console.error('[booking-processor] PDF 생성 실패 (계속 진행):', err.message);
  }

  // ── Step 5: Google Wallet 패스 생성 (승인 완료 후 활성화) ─────────────
  let walletUrl = null;
  try {
    walletUrl = await createWalletPass(booking);
    results.steps.wallet = walletUrl ? 'ok' : 'skipped (credentials not set)';
    if (walletUrl) console.log('[booking-processor] Google Wallet 링크 생성 완료');
  } catch (err) {
    results.steps.wallet = `error: ${err.message}`;
    console.error('[booking-processor] Wallet 생성 실패 (계속 진행):', err.message);
  }

  // ── Step 6: 고객 확인 이메일 발송 (PDF 첨부 + Wallet 링크) ───────────
  // PR-L: voucher 첨부 이메일 발송 성공/실패를 bookings/{orderID} 도큐먼트에 기록.
  //   - 성공: voucherSentAt = serverTimestamp()
  //   - 실패: voucherFailedAt = serverTimestamp() + voucherError
  // operator-todo-reminder 가 이 필드로 미발송 booking 정확 검출 (bookingRef proxy 한계 보완).
  let voucherEmailOk = false;
  let voucherEmailErr = null;
  let voucherSkipped = false;
  // 버그 #17: voucherSentAt 마커를 발송 전에 트랜잭션 선점 → 동시 호출 시 한 인스턴스만
  //   확인메일 발송 (중복 메일 방지). 선점 실패(stepGuards 빠른 경로 포함) = 이미 발송/선점됨.
  //   원래 voucherSentAt 은 Step 6.5 성공 시에만 set 됐으나, 이제 선점이 미리 박는다.
  //   발송 실패 시 releaseBookingStep 으로 마커를 풀어 retry 재발송 보장(기존 의미 유지).
  const voucherClaim = emailSuppressed ? null : (stepGuards.skipVoucher
    ? { claimed: false, reason: CLAIM.ALREADY_COMPLETED }
    : await claimBookingStep(orderID, BOOKING_STEP_MARKERS.voucher));
  if (emailSuppressed) {
    results.steps.email = 'suppressed: preview_policy';
    results.stepStatus.email = STEP.SKIPPED;
    results.notificationSuppression = Object.assign(results.notificationSuppression || {}, { email: emailSuppressedReceipt() });
  } else if (!voucherClaim.claimed) {
    // 🔴 여기서 재발송하지 않는다. 이유는 reason 별로 다르다:
    //   already_completed = 확실히 보냈다 / in_flight = 다른 실행이 보내는 중
    //   outcome_unknown   = 보냈는지 알 수 없다 → 운영자 검토(자동 재발송 금지)
    //   store_unavailable = 중복 방지 장치가 죽었다 → 보내지 않고 재시도 대기
    voucherSkipped = true;
    voucherEmailOk = voucherClaim.reason === CLAIM.ALREADY_COMPLETED
      || voucherClaim.reason === CLAIM.IN_FLIGHT;
    results.steps.email = `skip: ${voucherClaim.reason}`;
    results.stepStatus.email = stepFromClaimReason(voucherClaim.reason);
    console.log('[booking-processor] 이메일 스킵:', voucherClaim.reason, orderID);
    if (voucherClaim.reason === CLAIM.OUTCOME_UNKNOWN) {
      notify('admin', paymentAlertText(storedBooking && storedBooking.manageLinkPending ? 'mailUnknownLinkHeld' : 'mailUnknown', { ref: orderID, trip: storedBooking, tech: [voucherClaim.reason] })).catch(() => {});
    }
  } else {
    // 관리 링크를 PayPal 주소로 따로 보낼 예약인데 확인 메일에서 멈춤 → 결과 미상 알림에 한 줄 더(링크·주소는 안 적음).
    let manageLinkHeld = false;
    try {
      // 2026-12-13 (운영자: 안 C v2 "그대로 코드에 넣기"): 확인 메일은 모든 예약이 정해진 틀 하나(AI 가 쓴 메일·바우처 글 없음).
      //   받는 곳이 PayPal 주소든 폼 이메일이든 같은 메일. PDF 가 없으면 .txt 바우처도 없다(본문에 사실이 다 있음).
      const emailContent = buildDefaultConfirmationEmail(booking, walletUrl, itineraryData, language, !!pdfBuffer, viewUrl);
      const voucherText = '';

      // 게스트 예약 관리(취소) 링크 (2026-10-23, ②a) — Firestore 원본(storedBooking)으로만 판정·발급.
      //   발급 실패는 링크 없이 발송(확인 메일이 우선).
      let manage = null;
      if (storedBooking && isGuestManagedBooking(storedBooking)) {
        try {
          const { token } = createBookingManageToken({
            orderID,
            version: Number(storedBooking.manageTokenVersion) || 0,
            paypalEnvironment: storedBooking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live',
            deployment: process.env.VERCEL_ENV || 'development',
            tourDate: storedBooking.tourDate,
          });
          manage = { url: `${publicSiteOrigin()}/booking/manage#t=${token}`, language };
        } catch (tokenErr) {
          console.warn('[booking-processor] manage link skipped:', tokenErr.message);
        }
      }

      // 2026-12-11 (운영자 결정 a): 확인 메일·바우처 = booking.customerEmail(폼 이메일, 없으면 PayPal).
      //   관리(취소) 링크는 결제한 PayPal 주소로만 — 폼 이메일을 잘못 적어도 모르는 사람이 이 링크로 예약을 취소할 수 없게
      //   (환불은 PayPal 로만 간다). 두 주소가 같거나 폼 이메일이 비면 지금처럼 한 통(링크 포함).
      //   링크 받는 곳 = 예약 문서(Firestore 원본)의 payerEmail — 게스트 판정(isGuestManagedBooking)이 보는 칸과 같다(요청 본문 값 아님).
      const confirmTo = booking.customerEmail;
      const linkTo = manage ? storedBooking.payerEmail : '';
      const manageSeparately = !!manage && !sameEmailAddress(confirmTo, linkTo);
      console.log('[booking-processor] 확인 메일 받는 곳:', bookerEmail ? 'form' : 'paypal', manageSeparately ? '| 관리 링크 = PayPal 따로' : '');
      manageLinkHeld = manageSeparately;
      if (manageSeparately) await markManageLinkPending(orderID, storedBooking);
      // 2026-12-12 (Fable 다시 보기 B): 아래 거절 → PayPal 다시 보내기가 성공했는지. 예약 문서(완료 기록 Detail)와 링크 메일 문구·알림이 쓴다.
      let confirmFellBack = false;
      try {
        await sendBookingConfirmation(confirmTo, emailContent, voucherText, pdfBuffer, walletUrl, manageSeparately ? null : manage, language);
      } catch (sendErr) {
        // 2026-12-12 (Fable 검토 꼭 2): 메일 서버가 폼 주소로 가는 메일을 받지 않았다 — EENVELOPE(받는 사람 거절)·EMESSAGE(본문 거절).
        //   둘 다 isAmbiguousSendError 가 "확실히 안 나감"으로 보는 오류 → 결제한 PayPal 주소로 한 번만 다시 보낸다
        //   (그대로 두면 다시 처리해도 같은 폼 주소로만 보내 손님이 확인 메일을 한 통도 못 받는다).
        //   다시 보내는 곳 = 링크 받는 곳과 같은 예약 문서의 PayPal 주소(링크가 없으면 요청의 payerEmail). 이 메일에는 관리 링크를
        //   넣지 않는다 — 링크는 아래에서 지금처럼 따로(예약 문서 PayPal 주소로만).
        //   그 밖의 오류(결과 미상 포함)·받는 곳이 이미 PayPal 주소·다시 보내기 실패는 바깥 catch 가 지금처럼 가른다.
        const refusedCode = String((sendErr && sendErr.code) || '').toUpperCase();
        // 2026-12-12 (Fable 다시 보기 A): 응답 번호 4xx = 메일 서버의 잠깐 거절(잠시 뒤 다시·초당 한도)이지 주소 탓이 아니다
        //   → PayPal 로 돌리지 않고 지금 길(단계 풀고 재시도 — 다시 폼 주소로). 5xx 와 번호 없음(nodemailer 가 스스로
        //   주소를 거절할 때는 responseCode 가 없다)만 PayPal 로 한 번. Resend 도 같은 SMTP(nodemailer) 라 번호 꼴이 같다.
        const refusedStatus = Number((sendErr && sendErr.responseCode) || 0);
        const transientRefusal = refusedStatus >= 400 && refusedStatus < 500;
        const paypalTo = linkTo || payerEmail;
        if (!(refusedCode === 'EENVELOPE' || refusedCode === 'EMESSAGE') || transientRefusal || sameEmailAddress(confirmTo, paypalTo)) throw sendErr;
        console.warn('[booking-processor] 폼 이메일 거절 → PayPal 주소로 한 번 다시 보냄:', refusedCode);
        const resent = await sendBookingConfirmation(paypalTo, emailContent, voucherText, pdfBuffer, walletUrl, null, language);
        // 2026-12-12: 미리보기에서 PayPal 주소가 시험 주소가 아니면 공통 문이 막는다 → "보냄"으로 적지 않고 처음 오류로 실패 처리.
        //   운영에서는 막히지 않는다. (막혔으면 PayPal 로 갔다는 표시 confirmFellBack 도 세우지 않는다)
        if (isNotificationSuppressed(resent)) throw sendErr;
        confirmFellBack = true;
      }
      results.steps.email = 'ok';
      voucherEmailOk = true;
      // 🔴 실제 발송이 끝난 뒤에만 completed. 이 기록이 실패하면 completeBookingStep 이
      //   outcome_unknown 으로 격리한다(자동 재발송 금지 — 손님에게 두 번 가는 것보다 낫다).
      // 돌려 보냈으면 표시만 남긴다(주소는 안 적는다) → voucherSentAtDetail.fallback = 'paypal'.
      const voucherFinal = await completeBookingStep(orderID, BOOKING_STEP_MARKERS.voucher, { to: 'redacted', ...(confirmFellBack ? { fallback: 'paypal' } : {}) });
      results.stepStatus.email = stepFromFinalize(voucherFinal);
      console.log('[booking-processor] 고객 이메일 발송 완료:', orderID);
      // 던지지 않는다 — 확인 메일은 이미 나갔다(여기서 던지면 아래 catch 가 확인 메일 단계를 다시 열어 두 통이 된다).
      if (manageSeparately) {
        await sendManageLinkSeparately({ orderID, bookingRef, storedBooking, language, manageUrl: manage.url, to: linkTo, confirmFellBack })
          .catch((e) => console.error('[booking-processor] 관리 링크 따로 보내기 예외:', orderID, (e && e.code) || 'UNEXPECTED'));
      }
    } catch (err) {
      results.steps.email = `error: ${err.message}`;
      voucherEmailErr = err.message || 'unknown';
      console.error('[booking-processor] 이메일 발송 실패:', err.message);
      // 🔴 2026-07-29: "실패" 와 "결과 미상" 을 구분한다.
      //   인증·수신자·DNS 오류와 본문 거절은 **메일이 나가지 않은 것이 확실**하다 → 마커를 풀어 재발송.
      //   타임아웃·소켓 끊김·연결 끊김(ECONNECTION — 2026-12-12 총괄 결정 F)은 DATA 를 이미 보낸 뒤일 수 있다 → 재발송하면 중복이다.
      //   확신이 없으면 보내지 않고 운영자 검토로 넘긴다.
      if (isAmbiguousSendError(err)) {
        const db = stepDb();
        if (db) {
          await markOutcomeUnknown({
            db, orderID, field: BOOKING_STEP_MARKERS.voucher,
            reason: `send_result_unknown: ${err.code || err.message}`,
          });
        }
        results.steps.email = `outcome_unknown: ${err.code || err.message}`;
        results.stepStatus.email = STEP.OUTCOME_UNKNOWN;
        notify('admin', paymentAlertText(manageLinkHeld ? 'mailUnknownLinkHeld' : 'mailUnknown', { ref: orderID, trip: storedBooking, tech: [err.code || err.message] })).catch(() => {});
      } else {
        // 확실히 안 나갔다 → 마커를 풀어 재발송(재시도 안전).
        results.stepStatus.email = STEP.RETRYABLE;
        await releaseBookingStep(orderID, BOOKING_STEP_MARKERS.voucher);
      }
    }
  }

  // ── Step 6.5: voucher 발송 결과를 Firestore booking 도큐먼트에 기록 ──
  // PR-L: operator-todo-reminder 가 voucherSentAt 빈 booking 검출용. 부분 실패도
  // 포함 (voucherFailedAt + voucherError) — 어드민이 명시적으로 인지 가능.
  // 비치명적 — Firestore unavailable 이어도 전체 처리는 계속.
  if (emailSuppressed) {
    // Preview 정책 억제 — voucherFailedAt/voucherError 등 DB 기록 없음.
    results.steps.voucherStatus = 'suppressed: preview_policy';
  } else if (voucherSkipped) {
    // 발송을 하지 않은 경우 — 왜 안 했는지가 운영자에게 중요하다(이미 보냄 / 결과 미상 / 저장소 불능).
    results.steps.voucherStatus = `skip: ${voucherClaim.reason}`;
  } else if (voucherEmailOk) {
    // 버그 #17: voucherSentAt 은 claimBookingStep 선점 트랜잭션에서 이미 set 됨 →
    //   Step 6.5 에서 재기록 불필요. (기존엔 여기서 처음 박았으나 이제 선점이 담당.)
    results.steps.voucherStatus = 'ok';
  } else {
    // 발송 실패 — voucherFailedAt + voucherError 기록 (operator-todo-reminder 검출용).
    //   voucherSentAt 선점 마커는 위에서 releaseBookingStep 으로 이미 해제됨 → retry 재발송.
    try {
      const db = initAdminDb('booking-processor');
      if (db && orderID) {
        const { FieldValue } = await import('firebase-admin/firestore');
        await db.collection('bookings').doc(orderID).set({
          voucherFailedAt: FieldValue.serverTimestamp(),
          voucherError: String(voucherEmailErr || 'unknown').slice(0, 500),
        }, { merge: true });
        results.steps.voucherStatus = 'failed-recorded';
      } else {
        results.steps.voucherStatus = 'skip: firestore unavailable';
      }
    } catch (statusErr) {
      results.steps.voucherStatus = `error: ${statusErr.message}`;
      console.error('[booking-processor] voucherStatus 기록 실패:', statusErr.message);
    }
  }

  // ── Step 7: Google Sheets 상태 '확정'으로 업데이트 (이슈#3 fix: rowHint로 전체 스캔 회피) ──
  if (sheetsSuppressed) {
    results.steps.sheetsUpdate = 'suppressed: preview_policy';
    results.notificationSuppression = Object.assign(results.notificationSuppression || {}, { sheetsUpdate: sheetsSuppressedReceipt('update_status') });
  } else try {
    await updateBookingStatus(orderID, '확정', sheetsRowHint);
    results.steps.sheetsUpdate = 'ok';
  } catch (err) {
    // B9-31: env 미설정(SheetsEnvSkipped) 시 silent.
    if (err?.skipped || err?.name === 'SheetsEnvSkipped') {
      results.steps.sheetsUpdate = 'skipped (env not configured)';
    } else {
      results.steps.sheetsUpdate = `error: ${err.message}`;
      console.error('[booking-processor] 상태 업데이트 실패:', err.message);
    }
  }
  // PREVIEW-SUPPRESSION-TEST:STEP7-END

  // ── 오류가 있었다면 태연님께 알림 ──────────────────────────────────
  const failedSteps = Object.entries(results.steps)
    .filter(([, v]) => v.startsWith('error'))
    .map(([k, v]) => `${k}: ${v}`);

  if (failedSteps.length > 0) {
    // K Tier 2-E: 동일 step 실패 burst 시 dedup. key 는 단계 기반으로 묶어 동일 원인 묶이게.
    const failedKeySig = failedSteps.map(s => s.split(':')[0]).sort().join(',') || 'unknown';
    throttledTelegramAlert({
      key: `booking-processor-fail:${failedKeySig}`,
      channel: 'error',
      severity: 'high',
      message: paymentAlertText('afterPaymentPart', {
        ref: bookingRef || orderID, trip: storedBooking, facts: [['안 된 일', failedStepText(failedSteps)]], tech: failedSteps,
      }),
      context: { bookingRef, orderID, step: failedKeySig },
    }).catch(() => {});
  }

  // ── 로열티 포인트 자동 적립 ──────────────────────────────────────────
  let verifiedLedger = null;
  try {
    // PR #452 (Z-H9): use the shared guard so 'abc' doesn't silently set
    // amountNum=0 + skip loyalty earn (the operator-alerted path above
    // already fired for the same NaN).
    // 🔴 2026-07-29 (#2 원자적 적립 / #3 신뢰 가능한 uid):
    //   적립 근거를 **요청 body 가 아니라 PayPal capture 가 검증된 예약 문서**에서만 읽는다.
    //   이전에는 body.userId + body.amount 를 그대로 믿어, 이 endpoint 를 직접 호출하면
    //   임의 uid 로 임의 금액이 적립됐다(코인→할인쿠폰 = 실 금전 손실).
    //   조건 전부 만족해야 적립한다 — 하나라도 없으면 fail-closed:
    //     · bookings/{orderID} 문서 존재
    //     · paymentVerified === true  (PayPal capture 금액·통화 검증 통과)
    //     · captureID 존재            (실제 캡처가 일어남)
    //     · uid 존재                 (검증된 Firebase 토큰에서 저장된 값)
    //   금액도 문서의 amountUSD 를 쓴다(요청 body 무시).
    const ledger = await readVerifiedLedgerBasis(orderID);
    verifiedLedger = ledger;
    const amountNum = ledger.ok ? ledger.amountUSD : 0;
    const ledgerUid = ledger.ok ? ledger.uid : null;
    if (!ledger.ok) {
      results.loyalty = { skipped: `not eligible: ${ledger.reason}` };
      results.stepStatus.loyalty = stepFromLedgerReason(ledger.reason);
      console.log('[booking-processor] 적립 skip —', ledger.reason, orderID);
    }
    // 버그 #17: loyaltyEarnedAt 마커를 earn 호출 전에 트랜잭션 선점 → 동시 호출 시
    //   한 인스턴스만 적립 (중복 포인트 방지). 선점 실패(stepGuards 빠른 경로 포함) =
    //   이미 적립/선점됨 → 스킵. earn 실패 시 releaseBookingStep 으로 마커를 풀어 retry 보장.
    let loyaltyClaim = { claimed: false, reason: CLAIM.ALREADY_COMPLETED };
    if (ledger.ok && !stepGuards.skipLoyalty && amountNum > 0 && ledgerUid) {
      loyaltyClaim = await claimBookingStep(orderID, BOOKING_STEP_MARKERS.loyalty);
    }
    const loyaltyClaimed = loyaltyClaim.claimed;
    if (ledger.ok && (stepGuards.skipLoyalty || (amountNum > 0 && ledgerUid && !loyaltyClaimed))) {
      // 멱등: 이미 적립됨/선점됨 → 재적립 안 함 (retry 중복 포인트 방지).
      results.loyalty = { skipped: `not earned now: ${loyaltyClaim.reason}` };
      results.stepStatus.loyalty = stepGuards.skipLoyalty
        ? STEP.COMPLETED
        : stepFromClaimReason(loyaltyClaim.reason);
    } else if (loyaltyClaimed) {
      let loyaltyOk = false;
      // 🔴 2026-07-29 (환경 교차 차단): 이전엔 주소가 `https://cocotripkr.com/api/loyalty` 로
      //   **하드코딩**돼 있었다. 그래서 Preview 배포에서 돌린 샌드박스 결제의 적립이
      //   운영 API 로 날아가 **운영 Firestore 원장**에 꽂혔다. Firebase 를 분리해도
      //   이 한 줄 때문에 그대로 새는 구조였다.
      //   internalMoneyApiBase() 는 운영이 아니면 운영 도메인을 절대 돌려주지 않는다.
      //   주소를 특정할 수 없으면 적립을 건너뛰고 마커를 풀어 재시도로 넘긴다.
      const moneyBase = internalMoneyApiBase();
      if (!moneyBase) {
        results.loyalty = { skipped: 'internal base URL unresolved (환경 교차 방지)' };
        // 🔴 성공이 아니다. 주소가 잡히면 재시도해야 한다.
        results.stepStatus.loyalty = STEP.RETRYABLE;
        console.warn('[booking-processor] 적립 주소 특정 불가 — 운영 도메인 폴백 금지, 재시도 대기:', orderID);
        await releaseBookingStep(orderID, BOOKING_STEP_MARKERS.loyalty);
      } else {
      try {
        const loyaltyRes = await fetch(`${moneyBase}/api/loyalty`, {
          ...(process.env.VERCEL_ENV === 'preview' ? { redirect: 'error' } : {}),
          method: 'POST',
          // earn 은 내부 전용 — 서비스 토큰 동봉 (loyalty.js earn 게이트). 미설정 시 earn 403
          // → 적립 일시 중단(비치명적, best-effort). 운영자 INTERNAL_API_TOKEN 설정 필요.
          // 프리뷰 자기호출은 Deployment Protection(SSO) 벽을 bypass 헤더로 넘는다.
          headers: {
            'Content-Type': 'application/json',
            'x-internal-token': (process.env.INTERNAL_API_TOKEN || '').trim(),
            ...vercelBypassHeaders(moneyBase),
          },
          body: JSON.stringify({
            action: 'earn',
            userId: ledgerUid,
            amountUSD: amountNum,
            bookingRef,
            // 🔴 멱등 키 = 예약 문서 ID(일반 결제 = PayPal orderID). 예약 번호(bookingRef)는 원장 키로 쓰지 않는다
            //   — 수동 결제 CT 번호는 하루 900개라 겹칠 수 있다.
            ledgerKey: orderID,
            // PayPal capture 식별자 — 원장 항목이 어느 결제에서 왔는지 추적 가능하게.
            captureId: ledger.captureID,
            description: `Booking confirmed: ${product || 'Charter'} $${amountNum}`,
          }),
        });
        const loyaltyData = await loyaltyRes.json().catch(() => null);
        console.log('[booking-processor] 포인트 적립:', loyaltyData);
        results.loyalty = loyaltyData || { httpStatus: loyaltyRes.status };
        loyaltyOk = loyaltyRes.ok;
        // 401/403(토큰 미설정·전파 지연)·5xx·429 는 재시도로 복구된다. 그 외 4xx 는 요청이 틀렸다.
        results.stepStatus.loyalty = stepFromLoyaltyHttp(loyaltyRes.status);
        // 🔴 적립이 실제로 성공했을 때만 completed (선점 != 완료).
        if (loyaltyOk) {
          const loyaltyFinal = await completeBookingStep(orderID, BOOKING_STEP_MARKERS.loyalty);
          results.stepStatus.loyalty = stepFromFinalize(loyaltyFinal);
        }
      } finally {
        // 적립 실패(non-2xx/예외) 시 선점 마커 해제 → retry 재적립 (포인트 누락 방지).
        // 성공 시엔 선점 트랜잭션에서 박은 마커 유지.
        if (!loyaltyOk) {
          await releaseBookingStep(orderID, BOOKING_STEP_MARKERS.loyalty);
        }
      }
      }
    }
  } catch (loyaltyErr) {
    // 🔴 "비치명적" 이라고 성공으로 보고하지 않는다 — 재시도 대상이다.
    console.warn('[booking-processor] 포인트 적립 실패:', loyaltyErr.message);
    results.loyalty = { error: loyaltyErr.message };
    if (!results.stepStatus.loyalty) results.stepStatus.loyalty = STEP.RETRYABLE;
  }

  // AI 유료 혜택도 같은 durable processor에서 처리한다. 구매 원장과 쿠폰 발급
  // 모두 orderID 멱등이라 이 단계가 재시도돼도 중복 해금·중복 쿠폰이 생기지 않는다.
  if (verifiedLedger && verifiedLedger.ok) {
    const aiBenefits = await ensurePaidAiBenefits({ ledger: verifiedLedger, orderID });
    results.aiBenefits = aiBenefits;
    if (!aiBenefits.ok) {
      results.stepStatus.loyalty = STEP.RETRYABLE;
      console.warn('[booking-processor] AI 구매 혜택 처리 실패:', aiBenefits.reason);
    }
  }

  // 🔴 실패 집계는 반드시 loyalty 처리 **이후**다. 이전엔 어떤 단계가 실패해도
  //   무조건 ok:true 라 trigger·retry cron·관리자 재처리가 전부 실패를 성공으로 기록했다.
  // 안전 기본 — 어떤 이유로든 상태가 안 찍혔으면 "성공" 으로 단정하지 않는다.
  for (const k of ['sheets', 'email', 'loyalty']) {
    if (!results.stepStatus[k]) results.stepStatus[k] = STEP.RETRYABLE;
  }
  const outcome = overallOutcome(results.stepStatus);
  console.log('[booking-processor] 예약 처리 결과:', { outcome, stepStatus: results.stepStatus });
  return respond(200, {
    ok: outcome === 'completed',
    outcome,
    data: {
      bookingRef,
      outcome,
      steps: results.steps,
      stepStatus: results.stepStatus,
      loyalty: results.loyalty,
      aiBenefits: results.aiBenefits || null,
      ...(results.notificationSuppression ? { notificationSuppression: results.notificationSuppression } : {}),
    },
  });
};



export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

// --- Vercel Native Handler ---
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    Object.entries(CORS_HEADERS).forEach(([k, v]) => res.setHeader(k, v));
    return res.status(200).end();
  }

  // 🔴 2026-07-29 (#1 인증 없는 우회 경로 차단):
  //   이 endpoint 는 서버→서버 전용인데 인증이 **하나도 없었다**. CORS 는 '*' 였고
  //   요청 body 의 userId·amount 를 그대로 받아 loyalty earn 을 호출하면서
  //   **서버가 내부 토큰까지 대신 붙여줬다** → 외부에서 임의 uid 로 코인 발급 가능.
  //   loyalty earn 과 동일한 내부 서비스 토큰 게이트를 여기에도 건다(fail-closed).
  //   호출처(capturePaypalOrder / booking-confirm / admin-replay / admin-scan / retry-sweep)는
  //   전부 서버 코드라 헤더를 붙일 수 있다.
  const internalToken = (process.env.INTERNAL_API_TOKEN || '').trim();
  const reqToken = String(req.headers['x-internal-token'] || '').trim();
  if (!internalToken || reqToken !== internalToken) {
    console.warn('[booking-processor] rejected: internal token missing/mismatch');
    Object.entries(CORS_HEADERS).forEach(([k, v]) => res.setHeader(k, v));
    return res.status(403).json(_err('booking-processor is internal-only', 'FORBIDDEN'));
  }

  const event = {
    httpMethod: req.method,
    body: typeof req.body === 'object' ? JSON.stringify(req.body) : (req.body || '{}'),
  };

  try {
    const result = await originalHandler(event);
    if (result && result.headers) {
      Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));
    }
    const statusCode = result?.statusCode || 200;
    let finalBody = result?.body;
    if (typeof finalBody === 'string') { try { finalBody = JSON.parse(finalBody); } catch {} }
    return res.status(statusCode).json(finalBody || result);
  } catch (error) {
    console.error('[booking-processor] Handler error:', error);
    await captureError(error, {
      route: '/api/booking-processor',
      method: req.method,
    });
    res.setHeader('Content-Type', 'application/json');
    return res.status(500).json(_err(error.message, 'INTERNAL_ERROR'));
  }
}
