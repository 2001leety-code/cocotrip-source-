// 재시도 문서(pending_processor_retries)에 남기는 처리기 입력 — 순수 함수만(Firestore·네트워크 없음).
// 쓰는 곳: booking-processor-trigger.js · payment-fulfillment-recovery.js · booking-confirm.js(쓰기),
//   booking-processor.js(읽기 — bookingDocKeysOf). 시험이 트리거 모듈을 통째 모킹해도 이 줄이기는 그대로 돈다.

// ── 재시도 문서에 남기는 처리기 입력 (2026-12-14, web-10-12) ─────────────────────
// 예약 문서(bookings/{orderID})가 같은 이름 칸으로 늘 가진 손님 정보는 재시도 문서에 복사하지 않는다.
//   payload 에서 빼고 bookingDocKeys 에 칸 이름만 남긴다 → 처리기가 그 칸만 예약 문서에서 다시 읽는다.
//   (글에 실제로 있던 칸만 적는다 — 처음부터 없던 칸을 문서에서 새로 채우지 않는다.)
// 남기는 칸과 까닭: orderID(열쇠) · payerEmail·payerName·userEmail(받는 곳·인사·적립 — 장바구니 자식 문서에는
//   일부러 없다, cart-capture.js 취소 가드) · 금액·상품 코드·날짜·인원·차종·쿠폰 표시·언어·예약 번호·정산 표식
//   (개인을 알아볼 수 없는 예약 값 — 재시도가 첫 호출과 같게).
export const BOOKING_DOC_KEYS = Object.freeze(['customerPhone', 'memo', 'pickupLocation', 'dropoffLocation', 'airport']);

// itineraryData 는 예약 문서에 없다 → 처리기가 읽는 만큼만 남긴다(_shared/pickup-time.js bookingPickupTime ·
//   _send-email.js 일정 칸). 배열(일정 날 목록) = 그대로. wizard 가 객체면 { wizard: { pickupTime, startTime } }
//   (undefined 가 아닌 칸만, 빈 글자·null 도 그대로). 그 밖 = null(처리기가 읽는 칸이 없다).
//   마법사 상태 통째(이름·전화·메신저)는 남기지 않는다.
function retryItinerary(it) {
  if (Array.isArray(it)) return it;
  const wizard = it && typeof it === 'object' ? it.wizard : null;
  if (!wizard || typeof wizard !== 'object') return null;
  const kept = {};
  if (wizard.pickupTime !== undefined) kept.pickupTime = wizard.pickupTime;
  if (wizard.startTime !== undefined) kept.startTime = wizard.startTime;
  return { wizard: kept };
}

/** 재시도 문서에 쓸 payload. 이미 줄인 payload 를 다시 넣어도 같다. */
export function retryQueuePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = { ...payload };
  const refKeys = BOOKING_DOC_KEYS.filter((k) => out[k] !== undefined);
  refKeys.forEach((k) => { delete out[k]; });
  if (refKeys.length) out.bookingDocKeys = refKeys;
  if (out.itineraryData !== undefined) out.itineraryData = retryItinerary(out.itineraryData);
  return out;
}

/** 처리기 쪽: 본문이 예약 문서에서 읽으라고 적은 칸(허용 목록 안만). */
export function bookingDocKeysOf(body) {
  return body && Array.isArray(body.bookingDocKeys) ? BOOKING_DOC_KEYS.filter((k) => body.bookingDocKeys.includes(k)) : [];
}
