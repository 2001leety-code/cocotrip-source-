/**
 * POST /api/admin-booking-action
 *
 * 운영자가 PayPal 거래내역 확인 후 admin UI 에서 클릭하는 동기화 endpoint.
 *
 * Actions:
 *   1. 'mark-paid'        — pending_bookings 의 결제 신고 → 통장/PayPal 입금 확인됨
 *                            → status='CONFIRMED' + booking 정식 doc 생성
 *                            + AI 플래너 trigger / 영수증 메일 (booking-processor 호출)
 *                            + 텔레그램 booking 채널 #2 "✅ 매칭 완료" 알림
 *
 *   2. 'mark-refunded'    — PayPal 에서 운영자 수동 환불 후 admin 클릭 → bookings 의
 *                            기존 doc 에 status='REFUNDED' + refundedKRW + reason
 *                            + 사용자에게 환불 안내 이메일
 *                            + 텔레그램 booking #3 "💸 환불 완료"
 *
 *   3. 'mark-canceled'    — 사용자 요청으로 결제 전 취소 / 노쇼
 *                            → status='CANCELED' + reason
 *                            + 텔레그램 booking #4 "❌ 취소"
 *
 *   4. 'resend-manage-link' (2026-10-23) — 게스트 PayPal 예약(bookings/{bookingRef})의 관리 링크를
 *                            저장된 payerEmail 로 재발송. 현재 버전 토큰(버전 안 올림) · 발송 전 트랜잭션 선점(60초).
 *                            응답·로그에 토큰/링크를 싣지 않는다. body: { bookingRef(bookings 문서 ID), action }.
 *
 * Auth: Firebase Admin token (verifyAdminToken — ADMIN_EMAIL 매칭).
 *
 * Body:
 *   {
 *     bookingRef,           // 'CT-YYYYMMDD-XXX' (pending_bookings doc ID)
 *     action,               // 'mark-paid' | 'mark-refunded' | 'mark-canceled'
 *     paypalTransactionId,  // (mark-paid) PayPal 거래 ID — 운영자가 PayPal 에서 복사
 *     refundedKRW,          // (mark-refunded) 환불 금액 (KRW). 미지정 시 전액
 *     handRefundDone,       // (mark-refunded) true = 배차 취소 뒤 직접 송금한 환불을 끝났다고 적기만
 *     reason,               // 모든 action 공통 옵션 — 사유 텍스트
 *   }
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { captureError } from './_shared/sentry.js';
import { settleAlert, keepAlive } from './_shared/after-response.js';
import { paymentAlertText, krwText } from './_shared/payment-alert-text.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { notify } from './_shared/notify.js';
import { buildManualPaymentEmail } from './_shared/manual-payment-emails.js';
import { sendEmail, maskEmailForLog } from './_send-email.js';
import { isNotificationSuppressed } from './_shared/preview-notification-policy.js';
import { confirmBookingAsPaid } from './_shared/booking-confirm.js';
import { refundPaypalCapture } from './_shared/paypal-refund.js';
import { claimWritten, openRefundRequest, paidMinor, refundCallArgs } from './_shared/refund-request.js';
import { refundMailTo } from './_shared/refund-mail-to.js';
import { releaseSlotForCanceledOrder } from './_shared/slot-capacity.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { tellDriverOfChange } from './_shared/driver-change-notice.js';
import { resolveIsSandbox } from './_shared/paypal.js';
import { toMinorUnits } from './_shared/paypal-capture-verify.js';
import { provenFullRefundID, buildFullRefundProof, mergeFullRefundProof } from './_shared/payment-fulfillment-recovery.js';
import { throttledTelegramAlert } from './_shared/telegram-throttle.js';
import { isAutoRefundBlocked } from './_shared/booking-test-flags.js';
import { isGuestManagedBooking, currentDeployment, matchGuestEnvironment } from './_shared/booking-access.js';
import { createBookingManageToken } from './_shared/booking-manage-token.js';
import { buildManageLinkEmail } from './_shared/booking-manage-link-emails.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { customerServiceLabel } from './_shared/customer-labels.js';

/**
 * 취소·환불이 **확정 성공**한 뒤 확정 좌석(slot_bookings)을 해제한다 (2026-08-09).
 * mark-refunded(전액) · dispatch-cancel 공용.
 *
 * 이전엔 두 경로 모두 좌석을 그대로 뒀다 → 환불된 좌석이 영구히 팔리지 않았다(매출손실).
 *
 * 안전 규칙 (helper 계약과 동일):
 *   - 🔴 **환불이 종단 성공(COMPLETED)했을 때만.** `refundFinal` 이 그 게이트다 — 아래 참조.
 *   - 되돌리는 양은 확정 원장(slot_confirmed)이 증명하는 만큼뿐. 증거 없으면 좌석 미변경 + 보고.
 *     (기록 없이 pax 를 빼면 다른 손님의 확정석을 지운다 = 오버부킹.)
 *   - 어떤 슬롯인지는 서버 스냅샷 바인딩(paypal_order_snapshots)만이 근거 — body 신뢰 금지.
 *   - cart 자식(parentOrderID)은 형제와 capture 를 공유해 라인별 좌석 귀속이 불가능 → 보류.
 *   - best-effort: 돈은 이미 움직였다. 실패해도 admin action 자체는 성공 응답을 유지하고 알린다.
 *
 * @param {boolean} [args.sweepRetries] — 실패하면 refund-settle-sweep 이 다시 푼다(지금은 알리지 않는다).
 * @returns {Promise<boolean>} 더 할 일이 없으면 true
 * @param {boolean} args.refundFinal — 돈이 **확정으로** 고객에게 갔는가(refundPaypalCapture 의 `final`).
 *   fail-closed(기본 미지정 = 해제 안 함). `ok:true` 로는 부족하다:
 *     - PENDING(eCheck·리스크홀드)은 나중에 FAILED 로 뒤집힌다(F4 webhook 이 REFUND_FAILED 로 치유).
 *     - captureID 가 없으면 PayPal 을 아예 호출하지 않았다 = 운영자 수동 환불 대기.
 *   두 경우에 좌석을 풀면 환불받지 못한 손님의 자리를 남에게 파는 상태가 된다(좌석회계 ↔ 환불상태 불일치).
 *   게이트를 호출자마다 두면 새 호출자가 빠뜨린다 → 여기 한 곳에서 막는다.
 *   (capturePaypalOrder.js 의 `refundOk = !!(refundRes?.ok && refundRes?.final)` 와 같은 판정.)
 */
async function releaseSeatsAfterRefund({ adminDb, bookingRef, bookingId, bookingData, action, refundFinal, sweepRetries = false }) {
  if (!refundFinal) {
    console.warn('[admin-booking-action] 환불 미확정(PENDING·captureID 없음) — 좌석 해제 보류:', { bookingRef, action });
    return false;
  }
  try {
    if (bookingData && bookingData.parentOrderID) {
      console.warn('[admin-booking-action] slot release skipped — cart child (형제와 capture 공유):', bookingRef);
      return true;
    }
    const orderId = (bookingData && bookingData.orderID) || bookingId;
    const release = await releaseSlotForCanceledOrder({ adminDb, orderId });
    if (release.released) {
      console.log('[admin-booking-action] slot released:', { bookingRef, action, slot: release.slot, pax: release.pax });
      return true;
    }
    // NO_SNAPSHOT_BINDING = 비슬롯 상품(수동입금·차터 등)의 정상 상태 → 조용히 통과(알림 홍수 방지).
    console.warn('[admin-booking-action] slot release skipped:', release.reason, { bookingRef, action });
    if (release.reason === 'NO_CONFIRMED_RECORD' && !(bookingData && bookingData.seatUnconfirmed === true)) { // 자리를 못 받아 멈춰 둔 예약은 비울 자리가 없다: 알릴 것도 없다
      await settleAlert(notify('admin', paymentAlertText('seatKept', { ref: bookingRef, trip: bookingData, tech: [release.reason, action, [release.slot?.tourId, release.slot?.date, release.slot?.slotId].filter(Boolean).join(' / ')] })));
    }
    return true;
  } catch (e) {
    console.error('[admin-booking-action] slot release failed (non-fatal):', e.message);
    if (sweepRetries) return false;
    await settleAlert(notify('admin', paymentAlertText('seatStuck', { ref: bookingRef, trip: bookingData, tech: [action, (e.message || '').slice(0, 200)] })));
  }
  return false;
}

// 이메일 발송 헬퍼 — 실패해도 admin action 자체는 성공해야 (booking 상태 갱신은
// 이미 끝났고, 이메일 누락은 admin 이 수동 재발송 가능).
/** @returns {Promise<boolean|null>} true = 끝 · false = 보내기 전에 실패(다시 보내도 된다) · null = 갔는지 모른다 */
async function sendCustomerNotification(kind, booking) {
  try {
    if (!booking?.customerEmail) {
      console.warn('[admin-booking-action] no customerEmail — skip email');
      return true;
    }
    const { subject, html, text } = buildManualPaymentEmail(kind, booking);
    await sendEmail({ to: booking.customerEmail, subject, html, text });
    console.log(`[admin-booking-action] customer email sent (${kind})`);
    return true;
  } catch (e) {
    console.error(`[admin-booking-action] customer email (${kind}) failed:`, e.message);
    return e.preSend === true ? false : null;
  }
}

export const config = { runtime: 'nodejs' };
export const maxDuration = 30;

// PR #437 (W-H11): per-request origin allowlist — was wildcard '*'.
// JSON_HEADERS is now built per-handler-call so it can echo req.headers.origin.
const JSON_HEADERS_STATIC = { 'Cache-Control': 'no-store' };
const CORS_METHODS = 'POST, OPTIONS';

const VALID_ACTIONS = new Set(['mark-paid', 'mark-refunded', 'mark-canceled', 'dispatch-cancel', 'refund-booking', 'resend-manage-link']);

/**
 * 'dispatch-cancel' — 차량·기사를 못 구해 우리 쪽 사정으로 취소하는 경우 (운영자 2026-07-28).
 *
 * 취소정책(24h 바이너리)은 **고객 귀책** 취소에만 적용된다. 이건 우리 귀책이므로
 * 출발이 코앞이어도 **항상 전액 환불**이고, 사유가 필수다(고객에게 그대로 전달된다).
 * 사유 분류는 고객 안내 문구 키로도 쓰이므로 자유 문자열을 허용하지 않는다.
 */
const DISPATCH_CANCEL_CATEGORIES = new Set(['no_vehicle', 'no_driver', 'other']);

const DISPATCH_CANCEL_LABEL = {
  no_vehicle: { ko: '차량 미확보', en: 'No vehicle available', ja: '車両を確保できず', zh: '无法安排车辆' },
  no_driver: { ko: '기사 미확보', en: 'No driver available', ja: 'ドライバーを確保できず', zh: '无法安排司机' },
  other: { ko: '운영 사정', en: 'Operational reason', ja: '運営上の事情', zh: '运营原因' },
};

/**
 * 'refund-booking' (2026-10-23) — 관리자 PayPal 예약(bookings 컬렉션) 전액 환불 + 취소.
 * 고객 셀프 취소(cancelBooking)와 **같은 멱등키**(bookings 문서 id)를 써서 두 표면이 한 예약에 환불 1회다.
 * 사유 분류는 dispatch-cancel 것을 재사용하고 고객 요청(customer_request)만 추가한다.
 */
const REFUND_BOOKING_CATEGORIES = new Set(['no_vehicle', 'no_driver', 'customer_request', 'other']);
const REFUND_BOOKING_LABEL = {
  ...DISPATCH_CANCEL_LABEL,
  customer_request: {
    ko: '고객 요청 — 운영자 승인 전액환불',
    en: 'Customer request (approved by operator)',
    ja: 'お客様のご要望（運営承認）',
    zh: '客户申请（运营审批）',
  },
};
// cancelBooking.js 와 같은 값(import 아님) — 돈이 움직였는지 모르는 결과.
const REFUND_OUTCOME_UNKNOWN = new Set(['PAYPAL_REFUND_TIMEOUT', 'PAYPAL_NETWORK_ERROR']);

function _err(error, code = 'UNKNOWN_ERROR') {
  return { ok: false, error, code };
}

/** CANCELING 일 때만 patch (CAS). 웹훅 등이 먼저 상태를 확정했으면 건드리지 않는다. */
async function casFromCanceling(adminDb, ref, patch) {
  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() || {}) : null;
    if (!cur || cur.status !== 'CANCELING') return false;
    tx.update(ref, patch);
    return true;
  });
}

/** 같은 결제의 환불이 이미 진행 중인가(손님 취소·관리자 환불). 다른 키로 또 환불하면 두 번 나가거나 금액이 섞인다. */
const refundUnderway = (booking) => ['CANCELING', 'REFUND_UNKNOWN'].includes(booking.status) || booking.refundOpen === true;
/** 메일에 적을 환불 달러: PayPal 답의 금액, 없으면 청한 금액. 직접 송금했거나 둘 다 모르면 null = 원화만 적는다. */
const refundedDollars = (refund, askedUSD = null) => {
  if (!refund) return null;
  const amount = refund.amount || {};
  const usd = amount.currency_code === 'USD' ? Number(amount.value) : Number(askedUSD);
  return usd > 0 ? usd : null;
};
/** 손님이 낸 달러: 예약 금액, 없으면 실제로 들어온 달러. 일부 환불은 여기서 비율로 돌려준다. */
const dollarsPaid = (booking) => (Number(booking.amountUSD) > 0 ? Number(booking.amountUSD) : Number(booking.receivedUSD));
/** 낸 달러를 모르면 보내지 않는다 — 환율로 어림하면 받은 돈보다 많이 나갈 수 있다 (2026-12-26, 전에는 1,430원으로 나눴다). */
const REFUND_USD_UNKNOWN = _err('손님이 낸 달러 금액이 적혀 있지 않아 일부 환불 금액을 셈할 수 없습니다. PayPal에서 받은 금액을 확인하고 거기서 직접 환불해 주세요.', 'REFUND_USD_UNKNOWN');
const REFUND_BUSY = _err('이 예약은 이미 환불을 처리하는 중이에요. 끝난 뒤에 다시 봐 주세요.', 'CANCEL_IN_PROGRESS');

const RETRY_AFTER_MS = 10 * 60 * 1000;
const RETRY_UNTIL_MS = 24 * 60 * 60 * 1000; // 마지막으로 보낸 지 이만큼 지나면 그 요청이 살아 있을 수 없다
const SENT_ONCE = 'PayPal에서 따로 환불하지 마세요. 늦게 나간 환불과 겹칠 수 있어요. 10분 뒤에 PayPal 거래 내역을 봐 주세요. 환불이 있으면 그대로 두고 손님께만 직접 알려 주세요. 없으면 이 화면에서 똑같이(같은 금액으로) 다시 눌러 주세요. 같은 요청으로 보내서 두 번 나가지 않고, 되면 손님 메일도 나가요.';
/** 결과를 모르는 수동 환불에 대한 답. 영어 오류 대신 다음에 할 일을 말한다. */
const manualRefundUnknown = (what, answer = '') => _err(`"${what}"을 보냈는데 결과를 확인하지 못했어요. ${SENT_ONCE}${answer && ` (PayPal 답: ${answer})`}`, 'REFUND_RESULT_UNKNOWN');

/**
 * 수동 입금 예약의 환불을 PayPal 에 보내기 직전에 잡는다 (2026-12-25). 한 예약에 요청 하나만 보낸다.
 *   답이 끊긴 뒤 금액을 바꾸거나 두 사람이 함께 누르면 두 번 나갈 수 있어서다.
 *   돈이 안 나간 것이 분명한 답을 받았을 때만 푼다. 모르면 마지막으로 보낸 지 10분 뒤부터 하루까지, 처음과 똑같은 요청(같은 키·같은 본문)만 다시 보낼 수 있다 — PayPal 이 한 번으로 친다.
 *
 * 🔴 이중환불 방어 키 (2026-07-15). bookingRef(pending_bookings 문서 id) + 금액.
 *   금액을 포함하는 이유: 운영자가 AdminPayments 의 window.prompt 로 **임의 금액**을
 *   넣는다. bookingRef 단독 키면 "실패 후 다른 금액으로 재시도" 가 첫 요청의 캐시된
 *   응답을 받아 원하는 금액이 환불되지 않는다. 금액을 넣으면 같은 금액 재시도만
 *   멱등이 되고, 다른 금액은 별개 환불로 취급된다(결과를 모르는 동안에는 claimManualRefund 가 막는다).
 *   ⚠️ captureID 단독 금지 — cart 자식들이 captureID 를 공유한다(helper 주석 참조).
 *   ⚠️ 영구 중복 방어는 이 키가 아니라 위 status!=='CONFIRMED' 가드와 manualRefundSent 선점이 담당한다.
 *      (PayPal 은 PayPal-Request-Id 보존 기간을 공식화하지 않는다.)
 * @param {{key: string, refundUSD: string|null, currency?: string, note: string}} call 보낼 요청
 * @returns {Promise<{refused?: string, message?: string, call?: object, again?: boolean, before?: number}>} refused 없음 = call 을 보낸다 · again = 다시 보내는 것 · before = 그 앞에 보낸 때
 */
async function claimManualRefund({ adminDb, pendingRef, bookingDocRef, what, call }) {
  return adminDb.runTransaction(async (tx) => {
    const pending = (await tx.get(pendingRef)).data() || {};
    const bookingSnap = await tx.get(bookingDocRef);
    const booking = bookingSnap.data() || {};
    const changed = '그 사이 이 예약의 상태가 바뀌었어요. 새로 고침해서 다시 봐 주세요.';
    if (pending.status !== 'CONFIRMED') return { refused: 'INVALID_STATUS', message: changed };
    if (refundUnderway(booking)) return { refused: 'CANCEL_IN_PROGRESS', message: changed };
    if (['CANCELED', 'REFUNDED'].includes(booking.status)) return { refused: 'INVALID_STATUS', message: '이 예약은 이미 취소됐거나 환불된 예약이에요. PayPal 거래 내역을 봐 주세요.' };
    const now = Date.now();
    if (pending.manualRefundSent) {
      const sent = `이미 "${pending.manualRefundSent}"을 보냈고 결과를 아직 몰라요.`;
      if (bookingSnap.exists && booking.lastRefundId) return { refused: 'REFUND_ALREADY_SENT', message: `${sent} PayPal에서 환불 소식이 온 예약이라 다시 보내지 않아요. PayPal 거래 내역을 봐 주세요.` };
      const { manualRefundCall: first, manualRefundLastMs: lastMs } = pending;
      const sinceLast = now - (lastMs || now);
      if (sinceLast >= RETRY_UNTIL_MS) return { refused: 'REFUND_ALREADY_SENT', message: `${sent} 마지막으로 보낸 지 하루가 지나 여기서는 다시 보내지 않아요. PayPal 거래 내역에 환불이 없으면 PayPal에서 직접 환불하고 손님께 알려 주세요.` };
      // 처음 보낸 지 하루가 지나면 PayPal 이 같은 키를 기억하는지 알 수 없다 → 다시 보내지 않고, 마지막 요청이 죽을 때까지 직접 환불도 하지 않게 한다.
      if (!first || !lastMs || now - (first.atMs || 0) >= RETRY_UNTIL_MS) return { refused: 'REFUND_ALREADY_SENT', message: `${sent} 여기서는 더 보내지 않아요. 바로 직접 환불하면 두 번 나갈 수 있어요. 하루 뒤에도 PayPal 거래 내역에 환불이 없을 때만 PayPal에서 직접 환불하고 손님께 알려 주세요.` };
      if (first.key !== call.key || sinceLast < RETRY_AFTER_MS) return { refused: 'REFUND_ALREADY_SENT', message: `${sent} ${SENT_ONCE}` };
      tx.update(pendingRef, { manualRefundLastMs: now });
      return { call: first, again: true, before: lastMs };
    }
    const saved = { key: call.key, refundUSD: call.refundUSD || null, currency: call.currency || null, note: call.note, atMs: now };
    tx.update(pendingRef, { manualRefundSent: what, manualRefundCall: saved, manualRefundLastMs: now });
    if (bookingSnap.exists) tx.update(bookingDocRef, { manualRefundSent: what }); // 손님 취소(cancelBooking)가 같은 결제를 또 환불하지 않게
    return { call: saved };
  });
}

/** 돈이 안 나간 것이 분명할 때만 푼다. 그 사이 손님이 취소를 눌렀으면 그 기록(cancelAskedMs)은 두고 운영자에게 할 말을 돌려준다. */
async function freeManualRefund({ adminDb, pendingRef, bookingDocRef }) {
  return adminDb.runTransaction(async (tx) => {
    const bookingSnap = await tx.get(bookingDocRef);
    tx.update(pendingRef, { manualRefundSent: FieldValue.delete() });
    if (bookingSnap.exists) tx.update(bookingDocRef, { manualRefundSent: FieldValue.delete() });
    return (bookingSnap.data() || {}).cancelAskedMs ? ' 그 사이 손님이 취소를 눌러 둔 예약이에요. 전액을 환불할지 정해서 다시 눌러 주세요.' : '';
  }).catch((e) => { console.error('[admin-booking-action] manual refund mark not cleared:', e.message); return ''; });
}

/**
 * 수동 입금 예약의 환불·취소를 두 기록에 함께 적는다. 웹훅이 먼저 적은 소식은 덮지 않는다.
 * @returns {Promise<{failed: boolean, final: boolean, changed?: boolean}>} changed = 보낸 돈이 없고 그 사이 다른 사람이 먼저 처리했다 · failed = 그 사이 PayPal 이 이 환불의 실패를 알려 왔다(적지 않았다, 알림은 웹훅이 보냈다)
 */
async function saveManualRefund({ adminDb, pendingRef, bookingDocRef, before, refundID = null, final, patch, bookingPatch = patch }) {
  return adminDb.runTransaction(async (tx) => {
    const pending = (await tx.get(pendingRef)).data() || {};
    const booking = (await tx.get(bookingDocRef)).data() || {};
    if (!refundID && pending.status !== before.pendingStatus) return { changed: true, failed: false, final: false };
    // 보내기 전에 '확정'인 것을 봤다(claimManualRefund) → 지금 실패면 이번 환불의 실패다. 예약 쪽은 예전 취소의 실패가 남아 있을 수 있다.
    const failed = refundID && (pending.status === 'REFUND_FAILED' || (booking.status === 'REFUND_FAILED' && before.status !== 'REFUND_FAILED'));
    if (failed) return { failed: true, final: false };
    const doneMeanwhile = !!refundID && booking.lastRefundId === refundID && booking.lastRefundStatus === 'COMPLETED';
    const done = doneMeanwhile ? { refundStatus: 'COMPLETED' } : {};
    tx.update(pendingRef, { ...patch, ...done });
    tx.set(bookingDocRef, { ...bookingPatch, ...done }, { merge: true });
    return { failed: false, final: final || doneMeanwhile };
  });
}

/** PayPal 번호를 비우고 입금 확인한 예약은 결제 번호 칸에 예약번호가 들어 있다 — PayPal 에 보낼 번호가 아니다. */
const realCaptureID = (captureID, bookingRef) => (captureID && captureID !== bookingRef ? captureID : null);

const NO_MAIL = '확인된 주소가 없어 안 보냈어요. 다른 길로 알려 주세요';
/** 환불은 보냈는데 적지 못했다. 돈을 보낸 뒤라 "실패"라고 하지 않는다. 보낸 적이 없으면(수동 송금) 전처럼 오류로 답한다. */
function saveFailed(paypalRefund) {
  return (error) => {
    if (!paypalRefund) throw error;
    console.error('[admin-booking-action] manual refund not saved:', error.message);
    return null;
  };
}

/** 운영자 알림에 적을 손님 메일. 신청서에 없던 회원 계정의 주소는 적지 않는다. */
const mailShown = (to, pending) => {
  if (!to) return NO_MAIL;
  return to.toLowerCase() === String(pending.customerEmail || '').toLowerCase() ? to : '회원 계정의 확인된 주소로 보냈어요';
};

/** 수동 입금 예약의 손님 메일 주소. 회원이면 그 회원의 확인된 메일만 — 신청서에 적힌 주소는 남의 것일 수 있다. 없으면 ''. */
async function manualMailTo(pending, booking) {
  const uid = booking.uid || pending.userId; // 수동 입금 예약의 회원 번호는 신청서 쪽에만 있다
  return uid ? refundMailTo({ ...booking, uid }).catch(() => '') : pending.customerEmail || '';
}

/**
 * 배차 취소 때 PayPal 번호가 없어 운영자가 직접 송금한 환불을 끝났다고 적고 손님께 알린다. 여기서 돈은 보내지 않는다.
 */
async function finishHandRefund({ res, JSON_HEADERS, adminDb, adminUid, bookingRef, pendingRef }) {
  const send = (status, payload) => { res.writeHead(status, JSON_HEADERS); return res.end(JSON.stringify(payload)); };
  const done = await adminDb.runTransaction(async (tx) => {
    const pending = (await tx.get(pendingRef)).data() || {};
    if (pending.status !== 'CANCELED' || pending.refundSource !== 'manual-pending') return null;
    const bookingDocRef = adminDb.collection('bookings').doc(pending.paypalTransactionId || bookingRef);
    const booking = await tx.get(bookingDocRef);
    const patch = { refundSource: 'manual', refundedAt: FieldValue.serverTimestamp(), refundedByUid: adminUid, updatedAt: FieldValue.serverTimestamp() };
    tx.update(pendingRef, patch);
    if (booking.exists) tx.update(bookingDocRef, patch);
    return { pending, booking: booking.data() || {}, bookingId: bookingDocRef.id };
  });
  if (!done) return send(409, _err('그 사이 이 예약의 상태가 바뀌었어요. 새로 고침해서 다시 봐 주세요.', 'INVALID_STATUS'));
  const { pending, booking, bookingId } = done;
  const refundKrw = Number(pending.refundedKRW) || 0;
  await releaseSeatsAfterRefund({ adminDb, bookingRef, bookingId, bookingData: booking, action: 'mark-refunded', refundFinal: true });
  const mailTo = await manualMailTo(pending, booking);
  await settleAlert(notify('booking', ['💸 <b>직접 송금한 환불을 끝났다고 적었어요</b>', '', `<b>예약번호:</b> <code>${bookingRef}</code>`,
    `<b>환불액:</b> ${krwText(refundKrw)}`, `<b>손님 메일:</b> ${mailTo ? '환불 완료 메일을 보내요' : NO_MAIL}`].join('\n')));
  keepAlive(sendCustomerNotification('refunded', { ...pending, customerEmail: mailTo, refundedKRW: refundKrw, refundedUSD: null, refundReason: pending.cancelReason || null }).catch(() => {}));
  return send(200, { ok: true, data: { bookingRef, status: 'CANCELED', refundedKRW: refundKrw, refundSource: 'manual' } });
}

/** 갔으면 true. */
async function alertRefundAmountOdd({ bookingRef, booking, captureID }) {
  const told = await throttledTelegramAlert({
    key: `refund-outcome-unknown-${bookingRef}`,
    channel: 'admin',
    severity: 'critical',
    message: paymentAlertText('refundAmountOdd', { ref: bookingRef, trip: booking, tech: [captureID, 'REFUND_AMOUNT_MISMATCH'] }),
    context: { bookingRef, code: 'REFUND_AMOUNT_MISMATCH', source: 'admin-refund-booking' },
  }).catch(() => null);
  return Boolean(told && told.ok && told.alerted);
}

/**
 * action='refund-booking' — PayPal 예약(bookings/{bookingRef}) 관리자 전액 환불.
 * 상태 전이: CONFIRMED → CANCELING(선점) → CANCELED | CONFIRMED(확정 실패) | REFUND_UNKNOWN(결과 미상·금액 불일치).
 * 성공 저장도 최신 문서 기준 CAS — 웹훅이 먼저 REFUNDED 를 썼으면 상태는 두고 증명만 merge.
 */
async function handleRefundBooking({ res, JSON_HEADERS, adminDb, adminUid, adminEmail, bookingRef, reason, cancelCategory }) {
  const send = (status, payload) => { res.writeHead(status, JSON_HEADERS); return res.end(JSON.stringify(payload)); };
  const action = 'refund-booking';
  const ref = adminDb.collection('bookings').doc(bookingRef);
  const snap = await ref.get();
  if (!snap.exists) return send(404, _err(`bookings/${bookingRef} not found`, 'NOT_FOUND'));
  const booking = snap.data() || {};

  // 감사 로그 — 외부 호출 전.
  await adminDb.collection('admin_actions').add({
    adminUid, adminEmail, bookingRef, action,
    reason: reason || null, cancelCategory: cancelCategory || null,
    previousStatus: booking.status || null, target: 'bookings',
    at: FieldValue.serverTimestamp(),
  });

  // 거부 가드 — 환불 호출 0, 선점 0.
  if (booking.status === 'CANCELING') return send(409, _err('Cancellation already in progress', 'CANCEL_IN_PROGRESS'));
  if (booking.status === 'REFUND_UNKNOWN') return send(409, _err('Refund outcome unknown — verify on PayPal before any retry', 'REFUND_UNKNOWN_BLOCKED'));
  if (booking.status !== 'CONFIRMED') return send(400, _err(`Cannot refund — current status: ${booking.status}`, 'INVALID_STATUS'));
  if (booking.parentOrderID) return send(409, _err('Cart line items share one capture — refund manually', 'CART_CHILD_MANUAL_REFUND'));
  if (booking.provider === 'braintree') return send(409, _err('Legacy Braintree booking — manual refund required', 'LEGACY_BRAINTREE_BOOKING'));
  if (!booking.captureID) return send(400, _err('captureID missing — PayPal refund impossible', 'NO_CAPTURE_ID'));
  // refundEvents 는 객체(refund-ledger.js) — 키가 하나라도 있으면 환불 이력.
  if (booking.refundID || booking.lastRefundId || Object.keys(booking.refundEvents || {}).length > 0) {
    return send(409, _err('This booking already has refund history', 'REFUND_HISTORY_EXISTS'));
  }
  let linkedPending = true; // 조회 실패도 차단(fail-closed)
  try {
    const [sameIdSnap, byTxSnap] = await Promise.all([
      adminDb.collection('pending_bookings').doc(bookingRef).get(),
      adminDb.collection('pending_bookings').where('paypalTransactionId', '==', bookingRef).limit(1).get(),
    ]);
    linkedPending = Boolean(sameIdSnap.exists) || !byTxSnap.empty;
  } catch (e) {
    console.warn('[admin-booking-action] linked pending lookup failed — refund blocked:', bookingRef, e.message);
  }
  if (linkedPending) {
    return send(409, _err('A linked pending booking exists — use the existing pending-booking flow', 'LINKED_PENDING_USE_EXISTING_FLOW'));
  }

  // 환경 대조 — 이 배포의 PayPal 환경과 예약 결제 환경이 같아야 한다(필드 없음 = legacy live).
  const runtimeSandbox = resolveIsSandbox();
  const bookingEnv = booking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
  if ((bookingEnv === 'sandbox') !== runtimeSandbox) {
    return send(409, _err(`Refund environment mismatch (booking ${bookingEnv}, runtime ${runtimeSandbox ? 'sandbox' : 'live'})`, 'REFUND_ENV_MISMATCH'));
  }
  const isSandbox = runtimeSandbox;

  // 테스트/수동 결제 — PayPal 자동 환불 금지(환경이 일치하는 sandbox 예약 포함).
  if (isAutoRefundBlocked(bookingRef, booking)) {
    return send(400, _err('Test or unverified/manual payment — no automatic PayPal refund', 'TEST_OR_MANUAL_NO_AUTO_REFUND'));
  }

  const lang = booking.language || 'en';
  const categoryLabel = REFUND_BOOKING_LABEL[cancelCategory] || REFUND_BOOKING_LABEL.other;
  const reasonText = `${categoryLabel[lang] || categoryLabel.en} — ${String(reason).trim()}`;
  const captureID = booking.captureID;

  // 선점과 함께 요청을 남긴다(2026-12-25) — 결과를 못 받아도 refund-settle-sweep 이 이 기록으로 끝낸다.
  const refundRecord = openRefundRequest({
    source: 'admin',
    key: bookingRef, // 고객 셀프 취소(cancelBooking)와 같은 키 = 두 표면이 한 예약에 환불 1회.
    captureID,
    refundUSD: null,
    currency: booking.currency,
    note: `CocoTrip admin refund: ${String(reason).trim().slice(0, 60)}`,
    isSandbox,
    finish: {
      canceledByUid: adminUid,
      cancelReason: reasonText,
      cancelCategory,
      cancelFault: cancelCategory === 'customer_request' ? 'customer' : 'operator',
      refundedUSD: Number(booking.amountUSD),
      refundedAmount: Number(booking.amountKRW) || 0,
      refundedKRW: Number(booking.amountKRW) || 0,
      refundPercent: 100,
      refundSource: 'paypal-api',
    },
  });

  // 선점 — 최신 문서가 CONFIRMED 일 때만.
  const claimed = await adminDb.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const f = fresh.exists ? (fresh.data() || {}) : null;
    if (!f || f.status !== 'CONFIRMED') return false;
    tx.update(ref, { status: 'CANCELING', cancelClaimedAt: FieldValue.serverTimestamp(), canceledReason: reasonText, ...refundRecord });
    return true;
  }).catch(async (claimErr) => {
    const written = await claimWritten(ref, refundRecord);
    if (written === false) throw claimErr;
    return written || 'unknown'; // true = 적혔는데 답만 끊겼다 → 이어서 한다
  });
  if (!claimed) return send(409, _err('Cancellation already in progress or completed', 'CANCEL_IN_PROGRESS'));
  // 적혔는지도 못 봤다 → 여기서 보내지 않는다. 적혔으면 스윕이 끝내고, 안 적혔으면 예약이 그대로다.
  if (claimed === 'unknown') return send(202, _err('환불을 시작했는지 확인하지 못했어요. 잠시 뒤 이 예약을 다시 열어 봐 주세요. 아직 확정이면 다시 누르면 돼요.', 'REFUND_PENDING_VERIFICATION'));

  const result = await refundPaypalCapture({ ...refundCallArgs(refundRecord.refundRequest), idempotencyKey: bookingRef, currency: booking.currency });

  if (!result.ok) {
    const outcomeUnknown = result.outcomeUnknown === true || REFUND_OUTCOME_UNKNOWN.has(result.code);
    if (outcomeUnknown) {
      try {
        await casFromCanceling(adminDb, ref, {
          status: 'REFUND_UNKNOWN',
          refundUnknownAt: FieldValue.serverTimestamp(),
          refundUnknownCode: result.code || 'UNKNOWN',
          refundIdempotencyKey: bookingRef,
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (e) { console.error('[admin-booking-action] REFUND_UNKNOWN write failed:', e.message); }
      const now = await ref.get().catch(() => null);
      if (now && (now.data() || {}).status === 'REFUND_FAILED') return send(502, _err('PayPal이 환불에 실패했다고 알려 왔어요. 알림을 보고 다시 환불해 주세요.', 'REFUND_FAILED'));
      // 바로 알리지 않는다 — refund-settle-sweep 이 PayPal 에 물어 끝내고, 20분 안에 못 끝낸 것만 알린다.
      return send(202, _err('환불 결과를 확인 중이에요. 사이트가 PayPal에 다시 물어 끝낼게요. 못 끝내면 알림을 보내요.', 'REFUND_PENDING_VERIFICATION'));
    }
    // PayPal 이 실패를 명시적으로 확인 — 돈이 안 움직였다 → CONFIRMED 복구(재시도 허용).
    let restored = true;
    try {
      restored = await casFromCanceling(adminDb, ref, {
        status: 'CONFIRMED', cancelClaimedAt: FieldValue.delete(), canceledReason: FieldValue.delete(), refundOpen: false, updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (e) { restored = false; console.error('[admin-booking-action] CONFIRMED restore failed:', e.message); }
    if (!restored) { // 되돌리기는 됐는데 그 답만 못 받았을 수 있다
      const snap = await ref.get().catch(() => null);
      if (!snap) return send(202, _err('환불 결과를 저장했는지 확인하지 못했어요. 잠시 뒤 이 예약을 다시 열어 봐 주세요.', 'REFUND_PENDING_VERIFICATION'));
      const now = snap.data() || {};
      restored = now.status === 'CONFIRMED' && now.refundOpen === false;
    }
    // 되돌리지 못했으면 요청이 열린 채라 스윕이 이어서 한다 → 실패라고 하지 않는다.
    if (!restored) return send(202, _err('환불 결과를 확인 중이에요. 사이트가 PayPal에 다시 물어 끝낼게요. 못 끝내면 알림을 보내요.', 'REFUND_PENDING_VERIFICATION'));
    console.error('[admin-booking-action] refund-booking failed:', result.code, result.error);
    return send(result.status || 502, _err(result.error, result.code || 'REFUND_FAILED'));
  }

  // 성공 — 금액 검증(전액·USD·HTTP 2xx·refund id). COMPLETED 인데 전액이 아니면 결과 미상 격리.
  const fullAmountMinor = paidMinor(booking);
  const provenID = provenFullRefundID(result, { amountMinor: fullAmountMinor, currency: 'USD' });
  if (result.final && !provenID) {
    try {
      await casFromCanceling(adminDb, ref, {
        status: 'REFUND_UNKNOWN',
        refundUnknownAt: FieldValue.serverTimestamp(),
        refundUnknownCode: 'REFUND_AMOUNT_MISMATCH',
        'refundRequest.noResend': true,
        refundIdempotencyKey: bookingRef,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (e) { console.error('[admin-booking-action] REFUND_UNKNOWN (amount) write failed:', e.message); }
    // 금액이 다르면 사람이 정한다. 알림이 간 것을 본 뒤에 닫는다 — 못 갔으면 스윕이 PayPal 을 보고 다시 알린다(다시 환불하지 않는다).
    if (await alertRefundAmountOdd({ bookingRef, booking, captureID })) await ref.update({ refundOpen: false }).catch(() => {});
    return send(202, _err('환불 금액이 결제 전액과 일치하지 않아 확인이 필요합니다.', 'REFUND_PENDING_VERIFICATION'));
  }

  const refund = result.refund || {};
  const refundFinal = result.final === true && Boolean(provenID);
  const refundedUSD = Number(booking.amountUSD);
  const refundedKRW = Number(booking.amountKRW) || 0;
  const fullProof = provenID
    ? buildFullRefundProof({ captureID, currency: 'USD', amountMinor: fullAmountMinor, refundIDs: [provenID], source: 'admin-api', environment: isSandbox ? 'sandbox' : 'live' })
    : null;

  // 저장 — 최신 문서 기준 CAS. 웹훅이 먼저 확정했으면 상태·환불 필드는 두고 증명만 merge.
  const savedAs = await adminDb.runTransaction(async (tx) => {
    const latestSnap = await tx.get(ref);
    const latest = latestSnap.exists ? (latestSnap.data() || {}) : {};
    if (latest.status === 'CANCELING') {
      tx.update(ref, {
        status: 'CANCELED',
        canceledAt: FieldValue.serverTimestamp(),
        canceledByUid: adminUid,
        canceledReason: reasonText,
        cancelReason: reasonText,
        cancelCategory,
        cancelFault: cancelCategory === 'customer_request' ? 'customer' : 'operator',
        refundID: refund.id,
        refundStatus: refund.status,
        'refundRequest.finalSeen': refundFinal,
        refundedUSD,
        refundedAmount: refundedKRW,
        refundedKRW,
        refundPercent: 100,
        refundSource: 'paypal-api',
        updatedAt: FieldValue.serverTimestamp(),
        manageTokenVersion: FieldValue.increment(1), // 게스트 관리 링크 무효(②a)
        ...(fullProof ? { fullRefundProof: mergeFullRefundProof(latest.fullRefundProof, fullProof) } : {}),
      });
      return 'CANCELED';
    }
    console.warn('[admin-booking-action] refund-booking: status changed meanwhile — keeping it, proof merge only:', bookingRef, latest.status);
    // 환불은 이미 나갔다 → 상태와 무관하게 게스트 관리 링크는 무효화(②a).
    if (latestSnap.exists) {
      tx.update(ref, {
        manageTokenVersion: FieldValue.increment(1),
        'refundRequest.refundID': refund.id || null, // 웹훅은 번호를 안 적었을 수 있다 — 스윕이 이 번호로 끝났는지 본다
        ...(fullProof ? { fullRefundProof: mergeFullRefundProof(latest.fullRefundProof, fullProof) } : {}),
      });
    }
    return latest.status || '';
  }).catch((e) => { console.error('[admin-booking-action] refund save failed (sweep will finish):', e.message); return null; });
  // 환불은 나갔는데 저장 답을 못 받았다 → 실패라고 하지 않는다. 요청이 열려 있어 스윕이 끝낸다.
  if (savedAs === null) return send(202, _err('환불 결과를 확인 중이에요. 사이트가 PayPal에 다시 물어 끝낼게요. 못 끝내면 알림을 보내요.', 'REFUND_PENDING_VERIFICATION'));
  if (savedAs === 'REFUND_FAILED') return send(502, _err('PayPal이 환불에 실패했다고 알려 왔어요. 알림을 보고 다시 환불해 주세요.', 'REFUND_FAILED')); // 알림은 웹훅이 보냈다

  const seatDone = await releaseSeatsAfterRefund({ adminDb, bookingRef, bookingId: bookingRef, bookingData: booking, action, refundFinal, sweepRetries: true });

  const notice = notify('booking', paymentAlertText(refundFinal ? 'adminRefundDone' : 'adminRefundSent', {
    ref: bookingRef, trip: booking, facts: [['이유', reasonText], ['환불액', `$${refundedUSD} / ₩${refundedKRW.toLocaleString('ko-KR')}`]], tech: [refund.id, result.pending ? 'PENDING' : ''],
  }));
  await settleAlert(notice);

  // 처리 중(PENDING)이면 메일·자리는 끝난 것을 확인한 뒤 refund-settle-sweep 이 한다. 여기 안 적힌 일만 스윕이 마저 한다.
  keepAlive((async () => {
    const noticed = await notice.then((sent) => !(sent && sent.ok === false), () => false);
    if (refundFinal) await ref.update({ 'refundRequest.mailStarted': true }); // 보낸 뒤 기록하기 전에 죽어도 스윕이 또 보내지 않는다
    const to = refundFinal ? await refundMailTo(booking).catch(() => '') : ''; // 없으면(조회가 막혔거나 확인된 메일이 없다) 스윕이 다시 보거나 알린다
    const sent = to ? await sendCustomerNotification('refunded', {
      ...booking,
      customerEmail: to,
      refundedKRW,
      refundedUSD: fullAmountMinor / 100, // PayPal 답이 결제 전액과 같은 것을 위에서 봤다
      refundReason: reasonText,
      language: lang,
    }) : false;
    const mailed = sent === true;
    await ref.update({
      refundOpen: !(refundFinal && seatDone && mailed && noticed),
      'refundRequest.noticed': noticed, 'refundRequest.seatDone': seatDone, 'refundRequest.mailed': mailed, 'refundRequest.finalSeen': refundFinal,
      ...(refundFinal && sent === false ? { 'refundRequest.mailStarted': false } : {}), // 갔는지 모르면(null) 그대로 둬 스윕이 알린다
    });
  })()).catch((e) => console.error('[admin-booking-action] refund close mark failed (sweep will finish):', e.message));

  await settleAlert(tellDriverOfChange({ db: adminDb, bookingID: bookingRef })); // driver_change_notice_enabled
  return send(200, {
    ok: true,
    data: {
      bookingRef,
      status: 'CANCELED',
      cancelCategory,
      reason: reasonText,
      refundedUSD,
      refundedKRW,
      refundSource: 'paypal-api',
      refundID: refund.id,
      refundFinal,
    },
  });
}

const RESEND_COOLDOWN_MS = 60_000;
const MAIL_RESULT_UNKNOWN_MSG = '메일 발송 결과를 알 수 없습니다 — 고객 수신 여부를 수동 확인하세요(자동 재시도 안 함)';

/** Firestore Timestamp | epoch ms | Date | ISO → epoch ms (없으면 0). */
function tsMillis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
}

/** 60초 안에 재발송했거나(manageLinkResentAt) 다른 요청이 발송을 선점했으면(manageLinkResendClaim) true. */
function resendCoolingDown(b, nowMs) {
  const claimAt = Number((b.manageLinkResendClaim || {}).at) || 0;
  const last = Math.max(tsMillis(b.manageLinkResentAt), claimAt);
  return last > 0 && nowMs - last < RESEND_COOLDOWN_MS;
}

/**
 * action='resend-manage-link' — 게스트 예약 관리 링크 재발송 (2026-10-23, PR-3 · Astra 명세 검토 r1 반영).
 *   1) 대상 = 게스트 관리 예약 + CONFIRMED. 결제 환경이 이 배포와 다르면 링크가 열리지 않는다 → 409 ENV_MISMATCH
 *      (판정은 관리 페이지 접근과 같은 booking-access.js matchGuestEnvironment).
 *   2) 토큰 = **현재** manageTokenVersion·저장된 tourDate — 재발송은 버전도 만료 정책도 바꾸지 않는다(이전 메일 링크도 유효).
 *      이미 만료된 링크면 보내지 않는다 → 409 LINK_EXPIRED.
 *   3) 발송 **전** 예약별 트랜잭션 선점(manageLinkResendClaim) — 60초 안에 선점·재발송이 있으면 429. SMTP 는 트랜잭션 밖.
 *   4) 수신자 = 저장된 payerEmail 만. 발송 전 실패(_send-email.js preSend) = 미발송 502 MAIL_FAILED,
 *      그 뒤 실패 = 결과 미상 502 MAIL_RESULT_UNKNOWN(자동 재시도 금지, 수동 확인).
 *   5) 성공 기록 = manageLinkResentAt + (최신 manageTokenVersion **과** pending.version 이 발송 버전과 같을 때만) pending 삭제.
 *      기록 실패도 결과 미상이다(메일은 나갔을 수 있다).
 * 실패해도 예약 **업무 필드**는 불변 — 선점 기록만 예외.
 * 🔴 토큰·링크·메일 본문은 응답·로그·감사로그·Sentry 어디에도 없다. 이 분기의 예외는 공통 catch 로 흘리지 않는다
 *    (공통 catch 는 err.message 를 응답·Sentry 로 보낸다 — SMTP 오류는 메일 본문을 되울릴 수 있다).
 */
async function handleResendManageLink({ res, JSON_HEADERS, adminDb, adminUid, adminEmail, bookingRef }) {
  const send = (status, payload) => { res.writeHead(status, JSON_HEADERS); return res.end(JSON.stringify(payload)); };
  const action = 'resend-manage-link';
  try {
    const ref = adminDb.collection('bookings').doc(bookingRef);
    const snap = await ref.get();
    if (!snap.exists) return send(404, _err(`bookings/${bookingRef} not found`, 'NOT_FOUND'));
    const booking = snap.data() || {};

    if (!isGuestManagedBooking(booking)) {
      return send(409, _err('Not a guest booking — members use My Page, cart items are handled manually', 'NOT_GUEST_BOOKING'));
    }
    if (booking.status !== 'CONFIRMED') return send(409, _err(`Cannot resend — current status: ${booking.status}`, 'INVALID_STATE'));

    const paypalEnvironment = booking.paypalEnvironment === 'sandbox' ? 'sandbox' : 'live';
    const deployment = currentDeployment();
    if (!matchGuestEnvironment(booking, { env: paypalEnvironment, dep: deployment })) {
      return send(409, _err(`Booking payment environment (${paypalEnvironment}) does not match this deployment — the link would not open`, 'ENV_MISMATCH'));
    }
    const version = Number(booking.manageTokenVersion) || 0;
    let minted;
    try {
      minted = createBookingManageToken({ orderID: bookingRef, version, paypalEnvironment, deployment, tourDate: booking.tourDate });
    } catch (e) {
      console.warn('[admin-booking-action] manage token unavailable — resend refused:', bookingRef, e.message);
      return send(503, _err('Manage link unavailable (signing secret or tour date) — check before retrying', 'MANAGE_LINK_UNAVAILABLE'));
    }
    if (minted.expiresAtMs <= Date.now()) {
      return send(409, _err('This booking\'s manage link has already expired — not sent', 'LINK_EXPIRED'));
    }

    // 선점 — 최신 문서로 대상·버전 재확인 + 60초 연타 차단. 동시 요청은 여기서 한 건만 통과한다.
    const claim = await adminDb.runTransaction(async (tx) => {
      const curSnap = await tx.get(ref);
      const cur = curSnap.exists ? (curSnap.data() || {}) : null;
      if (!cur || !isGuestManagedBooking(cur) || cur.status !== 'CONFIRMED' || (Number(cur.manageTokenVersion) || 0) !== version) {
        return 'BOOKING_CHANGED';
      }
      const nowMs = Date.now();
      if (resendCoolingDown(cur, nowMs)) return 'RESEND_TOO_SOON';
      tx.update(ref, { manageLinkResendClaim: { at: nowMs, by: adminEmail || adminUid || 'admin', version } });
      return 'CLAIMED';
    });
    if (claim === 'RESEND_TOO_SOON') return send(429, _err('방금 재발송했습니다 — 1분 뒤 다시 시도하세요', 'RESEND_TOO_SOON'));
    if (claim !== 'CLAIMED') return send(409, _err('Booking changed meanwhile — reload and try again', 'BOOKING_CHANGED'));

    // 감사 로그 — 발송 시도 전(토큰·링크 없음).
    await adminDb.collection('admin_actions').add({
      adminUid, adminEmail, bookingRef, action,
      previousStatus: booking.status, manageTokenVersion: version, target: 'bookings',
      at: FieldValue.serverTimestamp(),
    });

    const recipientMasked = maskEmailForLog(booking.payerEmail);
    const mail = buildManageLinkEmail({
      language: booking.language,
      bookingRef: booking.bookingRef || bookingRef,
      label: customerServiceLabel({ productType: booking.productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed }, booking.language),
      tourDate: booking.tourDate,
      manageUrl: `${publicSiteOrigin()}/booking/manage#t=${minted.token}`,
    });
    let receipt;
    try {
      receipt = await sendEmail({ to: booking.payerEmail, ...mail });
    } catch (e) {
      // 오류 메시지는 싣지 않는다(SMTP 응답이 본문·링크를 되울릴 수 있다) — 코드만.
      const notSent = Boolean(e && e.preSend);
      console.error(`[admin-booking-action] manage link mail ${notSent ? 'not sent' : 'result unknown'}:`, bookingRef, recipientMasked, (e && e.code) || 'SEND_FAILED');
      return notSent
        ? send(502, _err('메일을 보내지 못했습니다 — 1분 뒤 다시 시도하세요', 'MAIL_FAILED'))
        : send(502, _err(MAIL_RESULT_UNKNOWN_MSG, 'MAIL_RESULT_UNKNOWN'));
    }
    // 2026-12-12: 미리보기에서 PayPal 주소가 시험 주소(PREVIEW_EMAIL_TEST_RECIPIENT)가 아니면 공통 문이 막는다 →
    //   안 나간 메일을 "보냄"으로 적지 않는다(manageLinkPending·manageLinkResentAt 그대로). 운영에서는 막히지 않는다.
    if (isNotificationSuppressed(receipt)) {
      console.log('[admin-booking-action] manage link mail suppressed by preview policy (pending kept):', bookingRef);
      return send(409, _err('미리보기라 보내지 않았습니다 — 받는 곳(결제한 PayPal 주소)이 시험 주소가 아닙니다', 'PREVIEW_SUPPRESSED'));
    }

    try {
      await adminDb.runTransaction(async (tx) => {
        const latestSnap = await tx.get(ref);
        if (!latestSnap.exists) return;
        const latest = latestSnap.data() || {};
        const pending = latest.manageLinkPending;
        // 발송 중 날짜 변경 등으로 버전이 바뀌었으면 새 pending 은 그 변경 것이다 — 지우지 않는다.
        const clearPending = (Number(latest.manageTokenVersion) || 0) === version && pending && Number(pending.version) === version;
        tx.update(ref, {
          manageLinkResentAt: FieldValue.serverTimestamp(),
          ...(clearPending ? { manageLinkPending: FieldValue.delete() } : {}),
        });
      });
    } catch (e) {
      console.error('[admin-booking-action] manage link mail sent but not recorded:', bookingRef, (e && e.code) || 'ERROR');
      return send(502, _err(MAIL_RESULT_UNKNOWN_MSG, 'MAIL_RESULT_UNKNOWN'));
    }
    return send(200, { ok: true, data: { recipientMasked } });
  } catch (e) {
    // 여기 오는 예외는 전부 발송 전(조회·선점·감사로그·본문 조립) — 메일은 나가지 않았다.
    console.error('[admin-booking-action] resend-manage-link aborted before sending:', bookingRef, (e && e.code) || 'ERROR');
    return send(500, _err('Resend failed before sending — nothing was emailed', 'RESEND_FAILED'));
  }
}

export default async function handler(req, res) {
  const JSON_HEADERS = { ...JSON_HEADERS_STATIC, ...buildAdminJsonCors(req, { methods: CORS_METHODS }) };
  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify(_err('POST only', 'METHOD_NOT_ALLOWED')));
  }

  // Admin 인증
  const tokenAuth = await verifyAdminToken(req);
  if (!tokenAuth.ok) {
    res.writeHead(tokenAuth.status || 401, JSON_HEADERS);
    return res.end(JSON.stringify(_err(tokenAuth.error || 'auth required', 'AUTH_FAILED')));
  }
  const adminUid = tokenAuth.uid;
  const adminEmail = tokenAuth.email;

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const { bookingRef, action, paypalTransactionId, refundedKRW, reason, cancelCategory } = body;

    if (!bookingRef) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('bookingRef required', 'MISSING_BOOKING_REF')));
    }
    if (!VALID_ACTIONS.has(action)) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err(`Invalid action. Allowed: ${[...VALID_ACTIONS].join(', ')}`, 'INVALID_ACTION')));
    }
    // dispatch-cancel 은 사유가 고객에게 그대로 전달된다 → 빈 사유로 집행 금지.
    if (action === 'dispatch-cancel') {
      if (!DISPATCH_CANCEL_CATEGORIES.has(cancelCategory)) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(
          `cancelCategory required. Allowed: ${[...DISPATCH_CANCEL_CATEGORIES].join(', ')}`,
          'MISSING_CANCEL_CATEGORY')));
      }
      if (!String(reason || '').trim()) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err('취소 사유를 입력해주세요 (고객에게 그대로 전달됩니다)', 'MISSING_REASON')));
      }
    }
    // refund-booking 도 사유가 고객에게 전달된다 — 분류·사유 필수.
    if (action === 'refund-booking') {
      if (!REFUND_BOOKING_CATEGORIES.has(cancelCategory)) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(
          `cancelCategory required. Allowed: ${[...REFUND_BOOKING_CATEGORIES].join(', ')}`,
          'MISSING_CANCEL_CATEGORY')));
      }
      if (!String(reason || '').trim()) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err('환불 사유를 입력해주세요 (고객에게 그대로 전달됩니다)', 'MISSING_REASON')));
      }
    }

    // 🔴 F1 money 가드 (2026-07-16): refundedKRW 는 운영자 자유입력(AdminPayments window.prompt)이라
    //   '50,000'(한국 로케일 콤마)·'abc'·{} 가 들어올 수 있다. Number() 가 NaN 을 만들고
    //   **NaN 과의 모든 비교는 false** 라 아래 mark-refunded 의 REFUND_EXCEEDS_ORIGINAL /
    //   REFUND_ORIGINAL_UNKNOWN 가드가 둘 다 조용히 통과한다 → refundUSD=null → refundPaypalCapture
    //   가 amount 를 생략 → PayPal 이 capture **전액** 환불(부분환불 의도가 전액환불로 집행 = 직접 손실).
    //   ⚠️ 비교 연산으로는 NaN 을 원리적으로 못 거른다 — 반드시 별도 유한성 검사여야 한다.
    //   ⚠️ 감사로그(admin_actions.add)보다 **앞**에 둔다: Firestore 는 NaN 을 doubleValue:null 로
    //      수용해 throw 하지 않으므로, 뒤에 두면 "운영자가 얼마를 의도했는가" 포렌식이 오염된다.
    //   refundedKRW 미지정(전액환불 의도)은 통과 — != null 로 걸러 amount 미지정 경로를 보존한다.
    if (refundedKRW != null) {
      const _krw = Number(refundedKRW);
      if (!Number.isFinite(_krw) || _krw <= 0) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(
          `환불액이 올바른 숫자가 아닙니다 (받은 값: ${JSON.stringify(refundedKRW)})`,
          'REFUND_AMOUNT_INVALID')));
      }
    }

    const adminDb = initAdminDb('admin-booking-action');
    if (!adminDb) {
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify(_err('Firestore unavailable', 'FIRESTORE_UNAVAILABLE')));
    }

    // PayPal 예약(bookings 컬렉션) 관리자 환불 — pending_bookings 조회보다 앞에서 분기.
    if (action === 'refund-booking') {
      return await handleRefundBooking({ res, JSON_HEADERS, adminDb, adminUid, adminEmail, bookingRef, reason, cancelCategory });
    }
    if (action === 'resend-manage-link') {
      return await handleResendManageLink({ res, JSON_HEADERS, adminDb, adminUid, adminEmail, bookingRef });
    }

    const pendingRef = adminDb.collection('pending_bookings').doc(bookingRef);
    const pendingSnap = await pendingRef.get();

    if (!pendingSnap.exists) {
      res.writeHead(404, JSON_HEADERS);
      return res.end(JSON.stringify(_err(`pending_bookings/${bookingRef} not found`, 'NOT_FOUND')));
    }
    const pending = pendingSnap.data();

    // Audit log — 모든 action 공통
    const auditEntry = {
      adminUid, adminEmail,
      bookingRef,
      action,
      reason: reason || null,
      cancelCategory: cancelCategory || null,
      previousStatus: pending.status,
      paypalTransactionId: paypalTransactionId || null,
      refundedKRW: refundedKRW != null ? Number(refundedKRW) : null,
      at: FieldValue.serverTimestamp(),
    };
    await adminDb.collection('admin_actions').add(auditEntry);

    // ──────── Action 1: mark-paid ────────────────────────────────────
    if (action === 'mark-paid') {
      // 공통 confirm 로직은 _shared/booking-confirm.js 로 추출 (paypal-webhook 과 공유)
      const result = await confirmBookingAsPaid({
        db: adminDb,
        bookingRef,
        paypalTransactionId,
        source: 'admin',
        adminUid,
        adminEmail,
      });
      if (!result.ok) {
        const status = result.code === 'NOT_FOUND' ? 404 : 400;
        res.writeHead(status, JSON_HEADERS);
        return res.end(JSON.stringify(_err(result.error, result.code)));
      }
      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({
        ok: true,
        data: {
          bookingRef,
          status: 'CONFIRMED',
          bookingId: result.bookingId,
          ...(result.alreadyConfirmed ? { alreadyConfirmed: true } : {}),
        },
      }));
    }

    // ──────── Action 2: mark-refunded ────────────────────────────────
    //
    // PR #425 (Audit CY5 — 2026-05-14): 이전엔 Firestore status='REFUNDED' +
    // 환불 이메일만 발송하고 PayPal API 호출은 누락. 결과: 사용자 mypage 와
    // 이메일은 "환불 완료" 라고 표시되지만 PayPal 계정엔 그대로 돈이 남음.
    // 운영자가 별도로 PayPal Dashboard 에서 수동 refund 안 누르면 사용자가
    // 며칠씩 환불 못 받음. 이제 captureID 가 있으면 자동 PayPal refund 호출.
    if (action === 'mark-refunded') {
      // 환불은 confirmed booking 에만 가능. 배차 취소 뒤 직접 송금한 것은 끝났다고 적기만 한다(돈은 안 보낸다).
      if (body.handRefundDone === true) { // 새 단추만 보낸다 — 화면을 열어 둔 "환불하기"가 여기로 오지 않게
        return await finishHandRefund({ res, JSON_HEADERS, adminDb, adminUid, bookingRef, pendingRef });
      }
      if (pending.status !== 'CONFIRMED') {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(`Cannot refund — current status: ${pending.status}`, 'INVALID_STATUS')));
      }
      const refundKrw = refundedKRW != null ? Number(refundedKRW) : pending.priceKRW;

      // bookings doc 에서 captureID 조회 — PayPal 자동 환불용.
      const bookingId = pending.paypalTransactionId || bookingRef;
      const bookingSnap = await adminDb.collection('bookings').doc(bookingId).get();
      const bookingData = bookingSnap.exists ? (bookingSnap.data() || {}) : {};
      const captureID = realCaptureID(bookingData.captureID, bookingRef) || pending.paypalCaptureId || null;
      if (refundUnderway(bookingData)) {
        res.writeHead(409, JSON_HEADERS);
        return res.end(JSON.stringify(REFUND_BUSY));
      }

      // 🔴 money 가드: 입력 환불액이 결제 원금을 초과하면 차단.
      //   초과 시 captureID 경로에서 refundKrw<originalKRW 가 false → refundUSD=null →
      //   refundPaypalCapture 가 부분 의도임에도 silent 전액 환불 + Firestore refundedKRW 과대기록.
      //   refundKrw===originalKRW(전액) / refundKrw<originalKRW(부분) 은 정상.
      const originalKRW = Number(bookingData.amountKRW || pending.priceKRW || 0);
      if (originalKRW > 0 && refundKrw > originalKRW) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(
          `환불액(₩${refundKrw.toLocaleString('ko-KR')})이 결제 원금(₩${originalKRW.toLocaleString('ko-KR')})을 초과합니다`,
          'REFUND_EXCEEDS_ORIGINAL')));
      }
      // 부분환불 명시(refundedKRW 입력)인데 원금 정보가 없거나 손상(NaN)이라 비례 검증 불가 →
      //   자동 전액환불 대신 차단. F1b(2026-07-16): amountKRW 가 손상 문자열('1,000,000')이면
      //   originalKRW=NaN 이 되고 NaN<=0 이 false 라 이 가드를 빠져나가 전액환불이 나갔다 → isFinite 확장.
      if ((!Number.isFinite(originalKRW) || originalKRW <= 0) && refundedKRW != null) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(
          '결제 원금 정보가 없어 부분환불 금액을 검증할 수 없습니다 (전액환불은 금액 미지정으로 재시도)',
          'REFUND_ORIGINAL_UNKNOWN')));
      }

      // captureID 가 있을 때만 PayPal 에 보낸다. 없으면(QR 송금 등) 운영자가 따로 환불한다.
      let what = '환불';
      let paypalRefund = null;
      let askedUSD = null; // 일부 환불로 PayPal 에 청한 달러(답에 금액이 없을 때 메일에 쓴다)
      let refundFinal = false;   // 좌석 해제 게이트 — COMPLETED(final)만 종단 성공
      if (captureID) {
        // refundKrw → refundUSD 환산. 부분환불 (refundedKRW < priceKRW) 일 때 비례 계산.
        let refundUSD = null;
        if (originalKRW > 0 && refundKrw < originalKRW) {
          const originalUSD = dollarsPaid(bookingData);
          if (!(originalUSD > 0)) {
            res.writeHead(400, JSON_HEADERS);
            return res.end(JSON.stringify(REFUND_USD_UNKNOWN));
          }
          refundUSD = (originalUSD * (refundKrw / originalKRW)).toFixed(2);
        }
        const refundCall = {
          key: `${bookingRef}:${refundUSD || 'full'}`,
          refundUSD,
          currency: bookingData.currency, // 없으면 helper 가 USD
          note: `CocoTrip admin refund${reason ? `: ${String(reason).slice(0, 80)}` : ''}`,
        };
        what = refundKrw ? `환불 ${Number(refundKrw).toLocaleString('en-US')}원` : '전액 환불';
        const claim = await claimManualRefund({ adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId), what, call: refundCall });
        if (claim.refused) {
          res.writeHead(409, JSON_HEADERS);
          return res.end(JSON.stringify(_err(claim.message, claim.refused)));
        }
        const { key: idempotencyKey, atMs: _sentAt, ...sendCall } = claim.call;
        const result = await refundPaypalCapture({ captureID, idempotencyKey, ...sendCall, currency: sendCall.currency || undefined });
        if (!result.ok) {
          console.error('[admin-booking-action] PayPal refund failed:', result.code, result.error);
          const refused = result.outcomeUnknown === false && !claim.again; // 다시 보낸 것이 거절돼도 첫 요청의 결과는 모른다
          if (result.outcomeUnknown === false && claim.again) await pendingRef.update({ manualRefundLastMs: claim.before }).catch(() => {}); // 거절된 요청은 늦게 나갈 수 없다 → 하루를 다시 세지 않는다
          const asked = refused ? await freeManualRefund({ adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId) }) : ''; // 돈이 안 나갔다
          // PayPal 실패 시 Firestore 도 업데이트 하지 않음 — 운영자가 정확한
          // 사유 보고 수동 처리하도록 status code 그대로 반환.
          res.writeHead(result.status, JSON_HEADERS);
          return res.end(JSON.stringify(refused ? _err(result.error + asked, result.code) : manualRefundUnknown(what, result.outcomeUnknown === false ? result.error : '')));
        }
        paypalRefund = result.refund;
        askedUSD = sendCall.refundUSD;
        refundFinal = result.final === true;
        // 🟠 F3c-lite (옵션 B, 2026-07-16): PENDING 은 비종단 — REFUNDED 종단은 유지하되 운영자에게
        //   관측 알럿. FAILED 뒤집힘은 F4 webhook(REFUND_FAILED)이 치유. strict 전환은 샌드박스 실측 후.
        if (result.pending) {
          notify('admin', paymentAlertText('refundPendingByAdmin', { ref: bookingRef, trip: { ...pending, ...bookingData }, facts: [['환불액', krwText(refundKrw)]], tech: [paypalRefund.id, 'PENDING'] })).catch(() => {});
        }
      } else {
        console.warn('[admin-booking-action] mark-refunded without captureID — Firestore-only refund (manual PayPal expected):', bookingRef);
      }

      const firestoreUpdate = {
        status: 'REFUNDED',
        refundedKRW: refundKrw,
        refundReason: reason || null,
        refundedAt: FieldValue.serverTimestamp(),
        refundedByUid: adminUid,
        updatedAt: FieldValue.serverTimestamp(),
        ...(paypalRefund
          ? { refundID: paypalRefund.id, refundStatus: paypalRefund.status, refundSource: 'paypal-api' }
          : { refundSource: 'manual' }),
      };

      const saved = await saveManualRefund({
        adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId), before: { ...bookingData, pendingStatus: 'CONFIRMED' },
        refundID: paypalRefund && paypalRefund.id, final: refundFinal,
        patch: firestoreUpdate, bookingPatch: { ...firestoreUpdate, refundedByAdminUid: adminUid },
      }).catch(saveFailed(paypalRefund));
      if (!saved) {
        res.writeHead(502, JSON_HEADERS);
        return res.end(JSON.stringify(manualRefundUnknown(what)));
      }
      if (saved.changed) {
        res.writeHead(409, JSON_HEADERS);
        return res.end(JSON.stringify(_err('그 사이 다른 화면에서 이 예약을 처리했어요. 새로 고침해서 다시 봐 주세요.', 'INVALID_STATUS')));
      }
      if (saved.failed) {
        res.writeHead(502, JSON_HEADERS);
        return res.end(JSON.stringify(_err('PayPal이 환불에 실패했다고 알려 왔어요. 알림을 보고 다시 환불해 주세요.', 'REFUND_FAILED')));
      }

      // 🔴 좌석 해제 — **전액환불일 때만**. 부분환불은 예약이 살아있을 수 있어(굿윌 일부 환급 등)
      //   좌석을 푸는 것이 오버부킹으로 이어진다 → 보류하고 로그만 남긴다(운영자 판단 영역).
      //   전액 판정: 금액 미지정(= 전액환불 의도) 또는 원금 대비 100%.
      const isFullRefund = refundedKRW == null
        || (Number.isFinite(originalKRW) && originalKRW > 0 && refundKrw >= originalKRW);
      if (isFullRefund) {
        // refundFinal 이 false 면 helper 가 보류한다 (PENDING·captureID 없음 = 아직 환불 안 됨).
        await releaseSeatsAfterRefund({ adminDb, bookingRef, bookingId, bookingData, action, refundFinal: saved.final });
      } else {
        console.warn('[admin-booking-action] 부분환불 — 좌석 해제 보류 (예약 유효 가능):', { bookingRef, refundKrw, originalKRW });
      }

      const mailTo = await manualMailTo(pending, bookingData);
      const telText = [
        paypalRefund
          ? (saved.final ? '💸 <b>환불 완료 (PayPal API 자동)</b>' : '💸 <b>환불을 보냈어요 (PayPal 이 아직 처리 중)</b>')
          : '💸 <b>환불 완료 (PayPal 수동 처리)</b>',
        '',
        `<b>예약번호:</b> <code>${bookingRef}</code>`,
        `<b>환불액:</b> ₩${refundKrw.toLocaleString('ko-KR')}`,
        `<b>이메일:</b> ${mailShown(mailTo, pending)}`,
        paypalRefund ? `<b>PayPal refund:</b> <code>${paypalRefund.id}</code>` : null,
        reason ? `<b>사유:</b> ${reason}` : null,
      ].filter(Boolean).join('\n');
      await settleAlert(notify('booking', telText));

      // 사용자 4-lang 환불 안내 이메일
      sendCustomerNotification(paypalRefund && !saved.final ? 'refundStarted' : 'refunded', { // 처리 중이면 "완료"라고 하지 않는다
        ...pending,
        customerEmail: mailTo,
        refundedKRW: refundKrw,
        refundedUSD: refundedDollars(paypalRefund, askedUSD),
        refundReason: reason || null,
      }).catch(() => {});

      if (isFullRefund) await settleAlert(tellDriverOfChange({ db: adminDb, bookingID: bookingId })); // driver_change_notice_enabled. 일부 환불이면 운행할 수 있다
      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({
        ok: true,
        data: {
          bookingRef,
          status: 'REFUNDED',
          refundedKRW: refundKrw,
          refundSource: paypalRefund ? 'paypal-api' : 'manual',
          ...(paypalRefund ? { refundID: paypalRefund.id } : {}),
        },
      }));
    }

    // ──────── Action 4: dispatch-cancel (배차 실패 = 우리 귀책 취소) ────────
    // 고객 귀책 취소(24h 바이너리)와 달리 **항상 전액 환불**. 부분환불 인자를 받지 않는다.
    if (action === 'dispatch-cancel') {
      if (pending.status !== 'CONFIRMED') {
        // 이미 취소/환불된 건을 다시 누르면 두 번째 환불이 나갈 수 있다 → 상태 가드가 영구 방어선.
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err(`취소할 수 없는 상태입니다: ${pending.status}`, 'INVALID_STATUS')));
      }

      const bookingId = pending.paypalTransactionId || bookingRef;
      const bookingSnap = await adminDb.collection('bookings').doc(bookingId).get();
      const bookingData = bookingSnap.exists ? (bookingSnap.data() || {}) : {};
      const captureID = realCaptureID(bookingData.captureID, bookingRef) || pending.paypalCaptureId || null;
      if (refundUnderway(bookingData)) {
        res.writeHead(409, JSON_HEADERS);
        return res.end(JSON.stringify(REFUND_BUSY));
      }
      const refundKrw = Number(bookingData.amountKRW || pending.priceKRW || 0) || 0;
      const lang = pending.language || bookingData.language || 'en';
      const categoryLabel = (DISPATCH_CANCEL_LABEL[cancelCategory] || DISPATCH_CANCEL_LABEL.other);
      const reasonText = `${categoryLabel[lang] || categoryLabel.en} — ${String(reason).trim()}`;

      // PayPal 자동 환불 — refundUSD 를 주지 않으면 capture 전액이 환불된다(= 의도).
      // captureID 가 없으면 수동 입금 건이므로 운영자가 별도 환불(기존 mark-refunded 와 동일 정책).
      const what = '배차 취소 환불';
      let paypalRefund = null;
      let refundFinal = false;   // 좌석 해제 게이트 — COMPLETED(final)만 종단 성공
      if (captureID) {
        const refundCall = {
          key: `${bookingRef}:dispatch-cancel`, // 같은 예약에 대한 배차실패 취소는 1회뿐 — 재클릭/타임아웃 재시도를 멱등 처리.
          refundUSD: null,
          currency: bookingData.currency,
          note: `CocoTrip dispatch failure refund: ${String(reason).slice(0, 60)}`,
        };
        const claim = await claimManualRefund({ adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId), what, call: refundCall });
        if (claim.refused) {
          res.writeHead(409, JSON_HEADERS);
          return res.end(JSON.stringify(_err(claim.message, claim.refused)));
        }
        const { key: idempotencyKey, atMs: _sentAt, ...sendCall } = claim.call;
        const result = await refundPaypalCapture({ captureID, idempotencyKey, ...sendCall, currency: sendCall.currency || undefined });
        if (!result.ok) {
          console.error('[admin-booking-action] dispatch-cancel refund failed:', result.code, result.error);
          const refused = result.outcomeUnknown === false && !claim.again; // 다시 보낸 것이 거절돼도 첫 요청의 결과는 모른다
          if (result.outcomeUnknown === false && claim.again) await pendingRef.update({ manualRefundLastMs: claim.before }).catch(() => {}); // 거절된 요청은 늦게 나갈 수 없다 → 하루를 다시 세지 않는다
          const asked = refused ? await freeManualRefund({ adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId) }) : ''; // 돈이 안 나갔다
          // 환불이 안 됐는데 CANCELED 로 적으면 "취소됐는데 돈은 안 온" 상태가 된다 → 상태 미변경.
          res.writeHead(result.status, JSON_HEADERS);
          return res.end(JSON.stringify(refused ? _err(result.error + asked, result.code) : manualRefundUnknown(what, result.outcomeUnknown === false ? result.error : '')));
        }
        paypalRefund = result.refund;
        refundFinal = result.final === true;
        if (result.pending) {
          notify('admin', paymentAlertText('refundPendingByAdmin', { ref: bookingRef, trip: { ...pending, ...bookingData }, facts: [['환불액', krwText(refundKrw)]], tech: [paypalRefund.id, 'PENDING', 'dispatch-cancel'] })).catch(() => {});
        }
      } else {
        console.warn('[admin-booking-action] dispatch-cancel without captureID — 수동 환불 필요:', bookingRef);
      }

      const update = {
        status: 'CANCELED',
        canceledAt: FieldValue.serverTimestamp(),
        canceledByUid: adminUid,
        canceledReason: reasonText,
        cancelReason: reasonText,          // mark-canceled 와 필드명 호환
        cancelCategory,
        cancelFault: 'operator',           // 우리 귀책 — 취소율 집계에서 고객 귀책과 분리
        dispatchFailed: true,
        refundedKRW: refundKrw,
        refundPercent: 100,
        updatedAt: FieldValue.serverTimestamp(),
        ...(paypalRefund
          ? { refundID: paypalRefund.id, refundStatus: paypalRefund.status, refundSource: 'paypal-api' }
          : { refundSource: 'manual-pending' }),
      };
      const saved = await saveManualRefund({
        adminDb, pendingRef, bookingDocRef: adminDb.collection('bookings').doc(bookingId), before: { ...bookingData, pendingStatus: 'CONFIRMED' },
        refundID: paypalRefund && paypalRefund.id, final: refundFinal, patch: update,
      }).catch(saveFailed(paypalRefund));
      if (!saved) {
        res.writeHead(502, JSON_HEADERS);
        return res.end(JSON.stringify(manualRefundUnknown(what)));
      }
      if (saved.changed) {
        res.writeHead(409, JSON_HEADERS);
        return res.end(JSON.stringify(_err('그 사이 다른 화면에서 이 예약을 처리했어요. 새로 고침해서 다시 봐 주세요.', 'INVALID_STATUS')));
      }
      if (saved.failed) {
        res.writeHead(502, JSON_HEADERS);
        return res.end(JSON.stringify(_err('PayPal이 환불에 실패했다고 알려 왔어요. 알림을 보고 다시 환불해 주세요.', 'REFUND_FAILED')));
      }

      // 🔴 좌석 해제 — dispatch-cancel 은 정의상 항상 전액환불 + 예약 취소다(우리 귀책).
      //   위 status 가드(CONFIRMED 만 통과)가 재클릭 방어선이고, 원장 tombstone 이 2차 방어선.
      //   단 **환불이 확정 성공했을 때만** — captureID 없음(수동 환불 대기)·PENDING 은 helper 가 보류한다.
      //   (예약은 CANCELED 로 확정되지만 좌석은 잠긴 채 남는다. 위 booking 알림의 "수동 환불 필요" 가 탐지선.)
      await releaseSeatsAfterRefund({ adminDb, bookingRef, bookingId, bookingData, action, refundFinal: saved.final });

      const mailTo = await manualMailTo(pending, bookingData);
      await settleAlert(notify('booking', paymentAlertText(paypalRefund ? 'dispatchCanceled' : 'dispatchCanceledNoRefund', {
        ref: bookingRef, trip: { ...pending, ...bookingData }, facts: [['이유', reasonText], ['환불액', krwText(refundKrw)], ['손님 메일', mailShown(mailTo, pending)]], tech: [paypalRefund ? paypalRefund.id : 'NO_CAPTURE_ID'],
      })));

      // 고객 안내 — 사유를 그대로 전달한다(운영자가 남긴 문장이 곧 고객 안내문).
      sendCustomerNotification(saved.final ? 'refunded' : 'refundStarted', { // 아직 송금 전이거나 처리 중이면 "완료"라고 하지 않는다
        ...pending,
        customerEmail: mailTo,
        refundedKRW: refundKrw,
        refundedUSD: refundedDollars(paypalRefund),
        refundReason: reasonText,
        language: lang,
      }).catch(() => {});

      await settleAlert(tellDriverOfChange({ db: adminDb, bookingID: bookingId })); // driver_change_notice_enabled
      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({
        ok: true,
        data: {
          bookingRef,
          status: 'CANCELED',
          cancelCategory,
          reason: reasonText,
          refundedKRW: refundKrw,
          refundSource: paypalRefund ? 'paypal-api' : 'manual-pending',
          ...(paypalRefund ? { refundID: paypalRefund.id } : {}),
        },
      }));
    }

    // ──────── Action 3: mark-canceled ────────────────────────────────
    if (action === 'mark-canceled') {
      // 화면을 연 사이 입금이 확인됐으면 "결제 안 된 예약"으로 취소하지 않는다(손님은 돈을 냈다).
      const canceled = await adminDb.runTransaction(async (tx) => {
        const status = ((await tx.get(pendingRef)).data() || {}).status;
        if (['CONFIRMED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REFUND_FAILED'].includes(status)) return false;
        tx.update(pendingRef, {
          status: 'CANCELED',
          cancelReason: reason || null,
          canceledAt: FieldValue.serverTimestamp(),
          canceledByUid: adminUid,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return true;
      });
      if (!canceled) {
        res.writeHead(409, JSON_HEADERS);
        return res.end(JSON.stringify(_err('그 사이 입금이 확인된 예약이라 취소하지 않았어요. 새로 고침해서 다시 봐 주세요.', 'INVALID_STATUS')));
      }

      const telText = [
        '❌ <b>예약 취소</b>',
        '',
        `<b>예약번호:</b> <code>${bookingRef}</code>`,
        `<b>이메일:</b> ${pending.customerEmail}`,
        reason ? `<b>사유:</b> ${reason}` : null,
      ].filter(Boolean).join('\n');
      await settleAlert(notify('booking', telText));

      // 사용자 4-lang 취소 안내 이메일
      sendCustomerNotification('canceled', {
        ...pending,
        cancelReason: reason || null,
      }).catch(() => {});

      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: true, data: { bookingRef, status: 'CANCELED' } }));
    }

    // unreachable
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify(_err('unhandled action', 'UNHANDLED')));
  } catch (err) {
    console.error('[admin-booking-action] failed:', err.message);
    await captureError(err, { route: '/api/admin-booking-action', method: req.method, adminEmail });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify(_err(err.message || 'internal error', 'INTERNAL_ERROR')));
  }
}
