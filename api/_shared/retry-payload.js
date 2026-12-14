// 재시도 문서(pending_processor_retries)에 남기는 처리기 입력 — 순수 함수만(Firestore·네트워크 없음).
// 쓰는 곳: booking-processor-trigger.js · payment-fulfillment-recovery.js(쓰기), booking-processor.js(읽기 — bookingDocKeysOf).
//   booking-confirm.js 는 일부러 안 쓴다(얼린 bookingSnapshot + 통째 payload — 빠진 예약 문서 복원용).
//   시험이 트리거 모듈을 통째 모킹해도 이 줄이기는 그대로 돈다.

// ── 재시도 문서에 남기는 처리기 입력 (2026-12-14, web-10-12) ─────────────────────
// 예약 문서(bookings/{orderID})가 같은 이름 칸으로 늘 가진 손님 정보는 재시도 문서에 복사하지 않는다.
//   payload 에서 빼고 bookingDocKeys 에 칸 이름만 남긴다 → 처리기가 그 칸만 예약 문서에서 다시 읽는다.
//   (글에 실제로 있던 칸만 적는다 — 처음부터 없던 칸을 문서에서 새로 채우지 않는다.)
//   예약 문서(bookingDoc)를 함께 받으면 문서 값과 똑같은 칸만 참조로 바꾸고, 다르거나 문서에 없는 칸은 글에 그대로 둔다
//   → 재시도가 첫 호출과 같은 값을 쓴다. 처리기는 참조 칸이 문서에 없으면 503(빈 칸 메일 안 보냄).
// 남기는 칸과 까닭: orderID(열쇠) · payerEmail·payerName·userEmail(받는 곳·인사·적립 — 장바구니 자식 문서에는
//   일부러 없다, cart-capture.js 취소 가드) · 금액·상품 코드·날짜·인원·차종·쿠폰 표시·언어·예약 번호·정산 표식
//   (개인을 알아볼 수 없는 예약 값 — 재시도가 첫 호출과 같게).
export const BOOKING_DOC_KEYS = Object.freeze(['customerPhone', 'memo', 'pickupLocation', 'dropoffLocation', 'airport']);

// itineraryData 는 예약 문서에 없다 → 처리기가 읽는 만큼만 남긴다(_shared/pickup-time.js bookingPickupTime ·
//   _send-email.js 일정 칸). 배열(일정 날 목록) = 그대로. wizard 가 객체면 { wizard: { pickupTime, startTime } }
//   (undefined 가 아닌 칸만, 글자·null 은 그대로, 그 밖의 값은 '' — bookingPickupTime 결과가 같다(글자 아닌 값 = null)).
//   그 밖 = null(처리기가 읽는 칸이 없다).
//   마법사 상태 통째(이름·전화·메신저)는 남기지 않는다.
function retryItinerary(it) {
  if (Array.isArray(it)) return it;
  const wizard = it && typeof it === 'object' ? it.wizard : null;
  if (!wizard || typeof wizard !== 'object') return null;
  const kept = {};
  const time = (v) => (typeof v === 'string' || v === null ? v : '');
  if (wizard.pickupTime !== undefined) kept.pickupTime = time(wizard.pickupTime);
  if (wizard.startTime !== undefined) kept.startTime = time(wizard.startTime);
  return { wizard: kept };
}

// 값 비교용: 객체 칸(airport)은 열쇠 순서와 상관없이 같은지 본다(Firestore 에서 읽은 문서는 열쇠 순서가 다를 수 있다).
const canon = (v) => (v && typeof v === 'object'
  ? (Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])))
  : v);

/**
 * 재시도 문서에 쓸 payload. 이미 줄인 payload 를 다시 넣어도 같다(앞서 적은 참조는 합친다).
 * @param {object} payload 처리기 글
 * @param {object} [bookingDoc] 같은 주문의 예약 문서 — 주면 값이 똑같은 칸만 참조로 바꾼다
 */
export function retryQueuePayload(payload, bookingDoc) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = { ...payload };
  const same = (k) => !bookingDoc || JSON.stringify(canon(bookingDoc[k])) === JSON.stringify(canon(out[k]));
  const refKeys = BOOKING_DOC_KEYS.filter((k) => out[k] !== undefined && same(k));
  refKeys.forEach((k) => { delete out[k]; });
  const oldRefs = Array.isArray(payload.bookingDocKeys) ? payload.bookingDocKeys : [];
  const allRefs = BOOKING_DOC_KEYS.filter((k) => out[k] === undefined && (refKeys.includes(k) || oldRefs.includes(k)));
  if (allRefs.length) out.bookingDocKeys = allRefs;
  else delete out.bookingDocKeys;
  if (out.itineraryData !== undefined) out.itineraryData = retryItinerary(out.itineraryData);
  return out;
}

/** 처리기 쪽: 본문이 예약 문서에서 읽으라고 적은 칸(허용 목록 안만). */
export function bookingDocKeysOf(body) {
  return body && Array.isArray(body.bookingDocKeys) ? BOOKING_DOC_KEYS.filter((k) => body.bookingDocKeys.includes(k)) : [];
}
