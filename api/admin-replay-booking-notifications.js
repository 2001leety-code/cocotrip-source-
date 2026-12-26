/**
 * Vercel API Route: Admin Replay Booking Notifications
 * POST /api/admin-replay-booking-notifications
 * Headers: Authorization: Bearer <Firebase-ID-token>
 * Body:    { bookingId: string }
 *
 * 2026-05-04 ~ 2026-05-07: capturePaypalOrder 의 booking-processor fire-and-forget 호출이
 * 네트워크 장애 등으로 죽으면서 Firestore 에는 booking 이 저장됐지만 텔레그램·이메일·
 * Sheets·PDF·Wallet 알림이 누락된 booking 들을 사후 복구하기 위한 admin 엔드포인트.
 * (원래 PR #221~PR #223 Braintree 통합 시점 ReferenceError 사고 대응으로 도입.)
 *
 * 동작:
 *   1. ADMIN_EMAIL 인증
 *   2. Firestore bookings/{bookingId} 조회
 *   3. booking-processor 에 동일 페이로드 POST → 텔레그램·이메일·Sheets·PDF 일괄 재전송
 *   4. 결과 반환 (steps 별 ok/error)
 *
 * 멱등성 주의: booking-processor 는 Sheets append 를 새 row 로 추가 + 텔레그램 메시지를
 * 그냥 발송. 같은 bookingId 로 두 번 호출하면 중복 알림 발생. 의도적 사용만 권장.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { isCustomEstimateProduct } from './_shared/pricing.js';
import { PENDING_PROCESSOR_RETRIES_COLLECTION, recordReplayOutcome } from './_shared/booking-processor-trigger.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminCors, buildAdminJsonCors } from './_shared/cors.js';
import { internalApiBase, vercelBypassHeaders } from './_shared/internal-base-url.js';
import { outcomeFromResponseBody, isSemanticallyDone, OUTCOME } from './_shared/processor-outcome.js';
import { FieldValue } from 'firebase-admin/firestore';
import { acceptFullSeat, moneyStandsNow, stillSettling } from './_shared/seat-accept.js';
import { classifyBookingNotificationState, wouldMailPastTrip } from './_shared/booking-notification-state.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

// PR #437 (W-H11): origin allowlist via buildAdminCors — was wildcard '*'.
const CORS_METHODS = 'POST, OPTIONS';

function json(req, res, status, body) {
  res.writeHead(status, buildAdminJsonCors(req, { methods: CORS_METHODS }));
  return res.end(JSON.stringify(body));
}

const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: CORS_METHODS })); return res.end(); }
  if (req.method !== 'POST') {
    return json(req, res, 405, _err('Method Not Allowed', 'METHOD_NOT_ALLOWED'));
  }

  const tokenAuth = await verifyAdminToken(req);
  if (!tokenAuth.ok) {
    return json(req, res, tokenAuth.status, _err(tokenAuth.error, 'AUTH_FAILED'));
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const { bookingId } = body;
  if (!bookingId) {
    return json(req, res, 400, _err('bookingId required in body', 'MISSING_FIELDS'));
  }

  try {
    const db = initAdminDb('admin-replay-booking-notifications');
    if (!db) {
      return json(req, res, 500, _err('Firestore unavailable — check FIREBASE_* env vars', 'DB_UNAVAILABLE'));
    }

    const ref = db.collection('bookings').doc(bookingId);
    const doc = await ref.get();
    if (!doc.exists) {
      return json(req, res, 404, _err(`Booking not found: ${bookingId}`, 'NOT_FOUND'));
    }
    const booking = doc.data();
    // 2026-10-23 (PR-4): 재처리 **전** 상태(스캔과 같은 판정, 재시도 문서 포함).
    //   complete = 이미 끝났다 → 처리기를 부르지 않는다(replayed:false). 그 밖엔 운영자 명시 동작이라 실행한다 —
    //   결과 미상 단계는 처리기의 선점 정책이 그대로 막는다(여기서 미상 마커를 풀지 않는다 = 수신 확인 필요).
    let retryDoc = null;
    try {
      const retrySnap = await db.collection(PENDING_PROCESSOR_RETRIES_COLLECTION).doc(bookingId).get();
      retryDoc = retrySnap.exists ? (retrySnap.data() || null) : null;
    } catch (e) {
      console.warn('[admin-replay-booking-notifications] retry doc lookup failed (treated as no evidence):', e.message);
    }
    const { state, missingSteps } = classifyBookingNotificationState(booking, Date.now(), bookingId, retryDoc);
    // 아직 확정하지 않은 예약(자리가 없어 멈춤, 확인이 안 끝남)은 확인 메일을 보내기 전에 돈이 지금도 있는지 PayPal 에 묻는다.
    const stopped = () => json(req, res, 409, _err('그 사이 취소됐거나 환불된 예약이라 받지 않았습니다.', 'BOOKING_STOPPED'));
    if ((booking.seatUnconfirmed === true || booking.checksPending === true) && !wouldMailPastTrip(booking, missingSteps)) {
      if (booking.status !== 'CONFIRMED') return stopped();
      if (booking.checksPending === true && await stillSettling(db, bookingId)) {
        return json(req, res, 409, _err('사이트가 이 결제를 아직 확인하는 중입니다. 곧 스스로 끝내고, 못 끝내면 알림을 보냅니다.', 'STILL_SETTLING'));
      }
      const money = await moneyStandsNow(booking);
      if (money === 'gone') return json(req, res, 409, _err('PayPal에 이 결제의 돈이 남아 있지 않아(환불됐거나 거절됨) 받지 않았습니다. PayPal 거래 내역을 봐 주세요.', 'PAYMENT_GONE'));
      if (money === 'unknown') return json(req, res, 503, _err('PayPal에서 이 결제를 확인하지 못해 아직 받지 않았습니다. 잠시 뒤 다시 눌러 주세요.', 'PAYMENT_UNCHECKED'));
      // 멈춰 둔 예약을 운영자가 받기로 했다. 자리가 없거나 아직 확정 전이어도 그 인원을 자리 수에 더한다. 메일보다 먼저 적는다 — 이 함수가 도중에 끊겨도 5분 스윕이 메일을 보내고 손님 화면도 "확정"이다.
      const seat = await acceptFullSeat({ db, bookingId, timestamp: FieldValue.serverTimestamp() });
      if (seat === 'stopped') return stopped();
      if (seat === 'held') return json(req, res, 409, _err('남은 자리를 다른 손님이 결제하는 중이라 아직 받지 않았습니다. 10분 뒤 다시 눌러 주세요.', 'SEAT_HELD'));
      if (seat === 'full') return json(req, res, 409, _err('그 시간의 자리가 다 찼습니다. 정원을 넘겨서라도 받으려면 한 번 더 눌러 주세요.', 'SEAT_FULL'));
      if (retryDoc) retryDoc = { ...retryDoc, status: 'pending', heldReason: null };
    }
    if (state === 'complete') {
      return json(req, res, 200, _ok({
        bookingId,
        bookingRef: booking.bookingRef,
        replayed: false,
        state,
        reason: 'ALREADY_COMPLETE',
      }));
    }
    if (wouldMailPastTrip(booking, missingSteps)) {
      return json(req, res, 409, _err('이용일이 지난 예약이라 손님에게 확인 메일을 다시 보내지 않았습니다.', 'PAST_TRIP'));
    }

    // booking-processor 가 기대하는 페이로드 형태로 재구성
    // (capturePaypalOrder 의 fetch body 와 동일 키)
    const payload = {
      // 🔴 2026-07-29 (영구 주문 ID): 이전엔 `booking.captureID || <doc id>` 였다.
      //   최초 결제 때 booking-processor 가 받은 orderID 는 **문서 ID** 다
      //   (PayPal-direct = orderID, cart 자식 = orderID__lineId, 레거시 = captureId).
      //   재처리에서 captureID 를 orderID 자리에 넣으면 키가 통째로 바뀌어
      //     · 멱등 마커를 엉뚱한 문서(bookings/{captureID})에서 찾고
      //     · 적립 원장 문서 ID 가 달라져 **이중 적립**
      //     · 시트 중복 확인 키(N열)가 어긋나 **행이 하나 더**
      //   생긴다. 그래서 문서 ID 를 그대로 쓰고, captureID 는 captureId 로만 넘긴다.
      orderID: bookingId,
      captureId: booking.captureID || null,
      payerEmail: booking.userEmail || '',
      payerName: booking.payerName || (booking.userEmail || '').split('@')[0],
      amount: String(booking.amountUSD || '0'),
      // 2026-12-13: 첫 결제 길과 같이 상품 코드를 넘긴다. 손님 메일·PDF 는 손님 언어 이름(customer-labels), 운영 알림은 운영용 이름으로 각자 바꾼다
      //   (예전엔 한국어 운영 이름을 넘겨 영어·일본어·중국어 손님 메일에 한국어 이름이 나갔다).
      product: booking.productType || '',
      tourDate: booking.tourDate || '',
      pickupLocation: booking.pickupLocation || '',
      dropoffLocation: booking.dropoffLocation || '',
      paxCount: booking.paxCount || 1,
      vehicleType: booking.vehicleType || '',
      customerPhone: booking.customerPhone || undefined,
      couponApplied: !!booking.couponDocId,
      memo: booking.memo || '',
      itineraryData: booking.itineraryData || null,
      airport: booking.airport || null,
      userEmail: booking.userEmail || '',
      bookingRef: booking.bookingRef || undefined,
      // 일괄 재처리(admin-scan-suspect-bookings)와 같은 정산 표시 — 빠지면 추정가 예약의 정산 안내가 사라진다.
      requiresReconciliation: !!booking.requiresReconciliation || isCustomEstimateProduct(booking.productType),
      // 2026-12-13: 첫 결제 때 저장한 손님 화면 언어(capturePaypalOrder) — 빠지면 처리기가 이름·메일로 짐작해
      //   일본어로 예약한 손님이 다시 보낸 메일을 중국어로 받을 수 있다. 없거나 지원 밖이면 처리기가 짐작한다.
      language: booking.language || undefined,
    };

    const siteUrl = internalApiBase();
    const procRes = await fetch(`${siteUrl}/api/booking-processor`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // booking-processor 는 내부 전용(2026-07-29 인증 게이트) — 서비스 토큰 동봉 필수.
        'x-internal-token': (process.env.INTERNAL_API_TOKEN || '').trim(),
        ...vercelBypassHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const procJson = await procRes.json().catch(() => null);

    // 🔴 2026-07-29 (의미상 성공 계약): HTTP 200 ≠ 재처리 완료.
    //   운영자가 "재처리됨" 을 보고 손을 떼면 시트도 메일도 적립도 없는 예약이 그대로 남는다.
    const outcome = procRes.ok ? outcomeFromResponseBody(procJson) : OUTCOME.RETRYABLE;
    // 최신 결과를 재시도 문서에 남긴다 — 완료면 닫고, 미완료(예: 새 AI 혜택 실패)면 그 상태로 갱신·생성.
    await recordReplayOutcome({
      db, retryDocId: bookingId, retryDoc, outcome,
      stepStatus: procJson && procJson.data && procJson.data.stepStatus,
      reason: procRes.ok ? `admin replay: ${outcome}` : `admin replay: HTTP ${procRes.status}`,
      payload, by: 'admin-replay', bookingDoc: booking,
    });
    return json(req, res, 200, _ok({
      bookingId,
      bookingRef: booking.bookingRef,
      product: payload.product,
      amountUSD: payload.amount,
      replayed: isSemanticallyDone(outcome),
      outcome,
      state,
      stepStatus: (procJson && procJson.data && procJson.data.stepStatus) || null,
      processorStatus: procRes.status,
      processorResult: procJson,
    }));
  } catch (err) {
    console.error('[admin-replay-booking-notifications]', err);
    await captureError(err, { route: '/api/admin-replay-booking-notifications', method: req.method });
    return json(req, res, 500, _err(err.message, 'INTERNAL_ERROR'));
  }
}
