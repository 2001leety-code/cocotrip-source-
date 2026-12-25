/**
 * 요청한 환불 한 건의 기록 (2026-12-25).
 *
 * 취소를 선점하는 같은 트랜잭션에서 예약 문서에 남긴다. PayPal 답이 끊기거나 함수가 중간에 죽어도
 * refund-settle-sweep 이 이 기록만 보고 끝낸다 — 그래서 "환불됐는지 몰라요" 를 운영자가 풀지 않아도 된다.
 *   refundOpen    true = 아직 끝나지 않은 일이 있다(결과 확인·자리·알림·메일). 스윕은 이 칸 하나로 찾는다.
 *   refundRequest 다시 보낼 때 글자까지 같아야 하는 요청(키·금액·통화·메모)과, 끝났을 때 예약에 적을 값.
 * 손님 이름·연락처·손님이 적은 취소 사유는 여기 두지 않는다(사유는 예약의 canceledReason 칸).
 */
import { toMinorUnits } from './paypal-capture-verify.js';

/**
 * @param {object} args
 * @param {'guest'|'admin'|'manual'} args.source  manual = 수동 입금 예약(pending_bookings 에도 같은 기록이 있다, refundRequest.pendingID)
 * @param {string} args.key          refundPaypalCapture 의 idempotencyKey 와 같은 값
 * @param {string|null} args.refundUSD  PayPal 에 보내는 금액 글자. null = 전액(금액 칸 없이 보냄)
 * @param {object} args.finish       환불이 확인되면 예약에 그대로 적을 칸(서버 시각 같은 변환 값은 넣지 않는다)
 */
export function openRefundRequest({ source, key, captureID, refundUSD, currency, note, isSandbox, finish, nowMs = Date.now() }) {
  return {
    refundOpen: true,
    refundRequest: {
      source, key, captureID,
      refundUSD: refundUSD == null ? null : String(refundUSD),
      currency: currency || null,
      note,
      environment: isSandbox ? 'sandbox' : 'live',
      requestedAtMs: nowMs,
      finish,
    },
  };
}

/** 손님이 실제로 낸 달러(센트). QR 송금은 청구액과 1%까지 다를 수 있어 받은 금액을 따로 적어 둔다(receivedUSD). */
export const paidMinor = (booking) => toMinorUnits(booking.receivedUSD || booking.amountUSD, 'USD');

/**
 * 수동 입금 예약의 환불이 확인됐을 때 예약 두 벌(bookings·pending_bookings)에 똑같이 적을 칸. 관리자 화면과 스윕이 같이 쓴다.
 */
export function manualRefundFields({ request, refund, FieldValue }) {
  const { finish } = request;
  return {
    ...finish,
    [finish.status === 'CANCELED' ? 'canceledAt' : 'refundedAt']: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    ...(refund.id ? { refundID: refund.id } : {}),
    refundStatus: String(refund.status || '').toUpperCase() === 'COMPLETED' ? 'COMPLETED' : 'PENDING',
  };
}

/** 저장한 요청 → refundPaypalCapture 인자. 처음 보낼 때와 다시 보낼 때가 같은 함수를 써서 본문이 어긋나지 않는다. */
export function refundCallArgs(request) {
  return {
    captureID: request.captureID,
    idempotencyKey: request.key,
    refundUSD: request.refundUSD,
    currency: request.currency || undefined,
    note: request.note,
    isSandbox: request.environment === 'sandbox',
    receipt: true, // 금액이 적힌 영수증 — 전액 환불 증명에 필요하다
  };
}
