/**
 * PayPal bookings — test / manual-payment signals (2026-10-23, admin PayPal refund).
 *
 * Two different questions, kept apart on purpose:
 *   - hasExplicitTestSignal: "is this a test booking?" — ONLY explicit signals (sandbox environment,
 *     admin-bypass payment, TEST-/ADMIN-BYPASS- prefixes). Used for the admin list's test badge/filter.
 *   - isAutoRefundBlocked: "may the admin API refund it through PayPal?" — the test signals OR a payment that
 *     was never verified by the capture endpoint (`paymentVerified !== true`). Normal bookings confirmed by the
 *     manual/webhook flow have no `paymentVerified` (booking-confirm.js), so this must NOT feed the test badge.
 * Pure functions, no I/O.
 */
const TEST_PREFIX = /^(ADMIN-BYPASS-|TEST-)/;

export function hasExplicitTestSignal(id, b) {
  const doc = b || {};
  return doc.paypalEnvironment === 'sandbox'
    || doc.paymentMethod === 'admin-bypass'
    || TEST_PREFIX.test(String(doc.captureID || ''))
    || TEST_PREFIX.test(String(id || ''));
}

/**
 * 2026년 5~6월(한국 날짜)에 만든 예약은 모두 시험 결제였다 — 운영자 확인(2026-12-24).
 * 진짜 결제 길로 한 시험이라 위 신호가 없다. 매출·통계·시험 표시에만 쓰고 환불 가능 여부에는 쓰지 않는다.
 */
const TEST_PERIOD_FROM_MS = Date.parse('2026-05-01T00:00:00+09:00');
const TEST_PERIOD_UNTIL_MS = Date.parse('2026-07-01T00:00:00+09:00');

function createdMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (typeof value._seconds === 'number') return value._seconds * 1000;
  return new Date(value).getTime() || 0;
}

export function isKnownTestBooking(id, b) {
  if (hasExplicitTestSignal(id, b)) return true;
  const ms = createdMs((b || {}).createdAt);
  return ms >= TEST_PERIOD_FROM_MS && ms < TEST_PERIOD_UNTIL_MS;
}

export function isAutoRefundBlocked(id, b) {
  return hasExplicitTestSignal(id, b) || (b || {}).paymentVerified !== true;
}
