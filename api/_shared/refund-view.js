/** 환불을 손님에게 어떻게 말할까 (2026-12-25). "내 예약"과 "끝난 주문" 답이 같은 판단을 쓴다. 읽기만 한다. */

/** 돌아간 달러. 기록이 없으면 0 = 화면은 원화만 보인다. 원화를 말하지 않는 환불은 달러도 말하지 않는다. */
export function refundShownUSD(data) {
  const shown = refundShown(data);
  if (!(shown.amountKRW > 0)) return 0;
  const seen = Number(data.refundedUSDTotal) || 0; // PayPal 이 알려 온 누계
  if (seen > 0) return seen;
  if (data.refundSource === 'manual' && !data.fullRefundProof) return 0; // 운영자가 손으로 보낸 돈은 달러였는지 모른다 (메일과 같은 규칙)
  const paid = paidUSDShown(data);
  if (!shown.partial && (data.fullRefundProof || Number(data.refundPercent) === 100)) return paid;
  // refundedUSD 는 예약 금액으로 적힌 것이 있다(받은 돈과 다를 수 있는 QR 송금) → 받은 돈보다 많이 말하지 않는다.
  const noted = Number(data.refundedUSD) || 0;
  return paid > 0 ? Math.min(noted, paid) : noted;
}

/** 손님이 실제로 낸 달러(refund-request.js paidMinor 와 같은 규칙). QR 송금은 예약 금액과 다를 수 있다. 모르면 0. */
export const paidUSDShown = (data) => Number(data.receivedUSD || data.amountUSD) || 0;

/**
 * 손님에게 보일 환불액(원)과 일부 환불인지. 웹훅이 적는 원화는 달러에서 되돌린 값이라 전액이어도 조금 모자란다 → 누계 달러로 가른다.
 */
export function refundShown(data) {
  const priceKRW = Number(data.amountKRW) || 0;
  const paidUSD = Number(data.receivedUSD || data.amountUSD) || 0;
  const backUSD = Number(data.refundedUSDTotal) || 0;
  const backKRW = Number(data.refundedKRWTotal || data.refundedKRW || data.refundedAmount) || 0;
  const wholeKRW = data.refundedKRWTotal ? priceKRW * 0.99 : priceKRW; // 달러 기록이 없는 옛 웹훅 환불의 원화는 되돌린 값이라 1%까지 모자란다
  // 아직 보내지 않은 돈(운영자가 따로 송금)·금액이 이상해 사람이 보는 환불은 금액을 말하지 않는다. 덜 돌아간 것이 보이면 일부 환불이라고는 한다.
  if (!seenDone(data) && data.refundSource === 'manual-pending') return { amountKRW: 0, partial: false };
  if (!seenDone(data) && isOdd(data)) return { amountKRW: 0, partial: lessBack(data) && !refundWaiting(data) };
  if (['CANCELED', 'CANCELLED'].includes(data.status)) return { amountKRW: Number(data.refundedAmount || data.refundedKRW) || 0, partial: false };
  if (data.status !== 'REFUNDED' && data.status !== 'PARTIALLY_REFUNDED') return { amountKRW: data.refundedAmount || 0, partial: false };
  const partial = data.status === 'PARTIALLY_REFUNDED'
    || (!data.fullRefundProof && (backUSD > 0 && paidUSD > 0 ? backUSD < paidUSD - 0.004 : backKRW > 0 && backKRW < wholeKRW));
  // 달러로도 전액인 것을 못 본 환불은 적힌 원화를 그대로 보인다(모자란 돈을 돌려준 것처럼 올리지 않는다).
  const seenWhole = !!data.fullRefundProof || (backUSD > 0 && paidUSD > 0);
  return { amountKRW: partial || !backKRW || !seenWhole ? backKRW : priceKRW || backKRW, partial: partial && !refundWaiting(data) };
}

const seenDone = (data) => data.status === 'REFUNDED' && !!data.fullRefundProof; // PayPal 에서 전액 환불이 확인됐다
const isOdd = (data) => !!data.refundRequest && data.refundRequest.odd === true; // 금액이 이상해 사람이 보고 있다
const lessBack = (data) => data.status === 'PARTIALLY_REFUNDED'
  || (Number(data.refundedUSDTotal) > 0 && Number(data.refundedUSDTotal) < Number(data.receivedUSD || data.amountUSD) - 0.004);

/** 돌려드렸다고 적었지만 끝난 것을 아직 못 봤는가(끝난 것처럼 보이지 않게). 스윕이 안 보는 환불은 웹훅이 다녀갔으면(lastRefundId) 끝난 것으로 본다. */
export function refundWaiting(data) {
  if (!['CANCELED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(data.status)) return false; // 옛 예약에는 CANCELLED 로 적힌 것이 있다
  if (seenDone(data) || (data.refundRequest || {}).finalSeen === true) return false;
  if (data.refundSource === 'manual-pending') return true; // 운영자가 직접 송금할 환불 — 보냈다고 적기 전
  if (data.lastRefundStatus === 'PENDING') return true; // PayPal 이 마지막으로 알려 온 환불이 아직 처리 중이다
  if (isOdd(data)) return !lessBack(data);
  if (data.refundOpen === true && data.refundRequest) return true;
  return String(data.refundStatus || '').toUpperCase() === 'PENDING' && !data.lastRefundId;
}

/** 끝난 주문을 다시 물었을 때 쓴다. 'partly' = 덜 돌아간 채로 끝났다(더 올 돈이 없다) · '' = 그 밖. */
export function refundStage(data) {
  if (data.refundOpen === true || refundWaiting(data) || ['REFUND_PENDING', 'REFUND_UNKNOWN'].includes(data.status)) return ''; // 아직 돌려주는 중
  // 달러 누계가 없는 환불은 원화로 본다. 1%라도 모자라면 다 돌려줬다고 볼 근거가 없다(전액은 fullRefundProof 가 말해 준다).
  const backKRW = Number(data.refundedKRWTotal || data.refundedAmount || data.refundedKRW) || 0;
  const lessKRW = !(Number(data.refundedUSDTotal) > 0) && backKRW > 0 && backKRW < (Number(data.amountKRW) || 0);
  return lessBack(data) || lessKRW || refundShown(data).partial ? 'partly' : '';
}
