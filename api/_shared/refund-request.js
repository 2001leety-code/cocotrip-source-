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
 * @param {'guest'|'admin'} args.source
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
 * 선점을 적었는데 그 답만 못 받았을 수 있다. 적혔으면 요청이 열려 있어 스윕이 환불한다 — 그때 손님께 "실패"라고 하면 안 된다.
 * @returns {Promise<boolean|null>} true = 내 선점이 적혀 있다 · false = 안 적혔다 · null = 확인도 못 했다
 */
export async function claimWritten(ref, record) {
  let snap;
  try { snap = await ref.get(); } catch { return null; }
  const now = (snap.exists && snap.data()) || {};
  return now.refundOpen === true && Number((now.refundRequest || {}).requestedAtMs) === record.refundRequest.requestedAtMs;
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

/**
 * 취소·배차 취소 글에 적을 예약번호. 웹 결제 예약은 문서 번호(PayPal 주문번호)가 곧 손님·기사가 아는 예약번호다.
 * 수동 입금 예약의 문서 번호는 PayPal 거래 번호일 수 있어서, 예약번호가 비었으면 번호 대신 말로 적는다.
 */
export const noticeRef = (booking, id) => booking.bookingRef
  || (['manual_confirmed', 'webhook_confirmed'].includes(booking.paymentStatus) ? '예약번호 없음' : id);

/**
 * 손님이 취소를 눌렀는데 운영자가 먼저 보낸 환불의 결과를 몰라 멈춘 예약은, 손님 화면에 '처리 중'으로 보인다(취소 단추가 다시 나오지 않게).
 * cancelAskedMs·manualRefundSent 는 2026-12-25 에 처음 생긴 칸이고 늘 함께 적는다 — 이 칸이 덜 적힌 옛 예약은 없다.
 * 운영자 환불이 거절돼도 사흘은 그대로다(손님은 연락을 기다린다). 그 뒤에도 예약이 확정이면 손님이 다시 누를 수 있다.
 */
const ASKED_HOLD_MS = 3 * 24 * 60 * 60 * 1000;
export const asGuestSees = (booking) => (booking.status === 'CONFIRMED' && booking.cancelAskedMs
  && (booking.manualRefundSent || Date.now() - booking.cancelAskedMs < ASKED_HOLD_MS)
  ? { ...booking, status: 'REFUND_UNKNOWN' } : booking);
