// 숙소 소개 월말 표 — 예약 문서(bookings)의 stayCode 를 달·숙소별로 센다. 운영자 12/9 결정:
//  1 투어 날짜가 있는 상품만 소개비(AI 일정 제외) — 코드는 다 저장되고 여기서 거른다
//  2 다 세되 "한국 의심"(화면 언어 ko 또는 전화 +82·0082·010) 표시 — true / false / null(모름, 전화가 지워짐).
//    전화번호 자체는 결과에 넣지 않는다
//  4 정산 달 = 투어 날짜(tourDate 앞 7자)가 든 달 — 시간대 계산 없이 글자 그대로
//  5 장바구니 한 번 결제에 예약 2개 = 2건(예약 문서 단위)
// 인정 = status CONFIRMED + 환불 표시 없음 + 결제 보류 아님 + 운영(live) 결제. 애매한 것은 needsReview 로 보이고 세지 않는다.
// 🔴 결과에 개인정보(이름·메일·전화·주소·메모·uid·언어)를 넣지 않는다. 숙소에는 숫자만 알린다.
import { isAiPlannerProduct } from './ai-planner-policy.js';
import { sanitizeStayCode } from './stay-code.js';

export const STAY_REFERRAL_FEE_KRW = 10_000;

const EXCLUDED_STATUSES = new Set(['CANCELED', 'REFUNDED', 'REFUND_PENDING', 'REFUND_FAILED']);
const TOUR_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// true / false / null(모름). 보관 규칙(privacy-retention BOOKING_TRIP_KEYS)이 여행 1개월 뒤 customerPhone 을 지우므로
// 전화가 없으면 "한국 아님"이 아니라 "모름" — 운영자가 따로 확인한다(2026-12-12 Fable 검토 꼭 고칠 것).
function koreaSuspected(b) {
  if (typeof b.language === 'string' && b.language.toLowerCase().startsWith('ko')) return true;
  const phone = typeof b.customerPhone === 'string' ? b.customerPhone.replace(/[\s().-]/g, '') : '';
  if (!phone) return null;
  return phone.startsWith('+82') || phone.startsWith('0082') || phone.startsWith('010');
}

function hasRefundMarker(b) {
  return !!(b.refundStatus || b.refundID || b.refundedAt || b.refundRequestedAt);
}

/**
 * @param {unknown[]} bookings booking documents (with `id`)
 * @param {string} month 'YYYY-MM'
 */
export function buildStayReferralReport(bookings, month) {
  const rows = [];
  const excluded = [];
  const needsReview = [];
  for (const b of Array.isArray(bookings) ? bookings : []) {
    if (!b || typeof b !== 'object') continue;
    const stayCode = sanitizeStayCode(b.stayCode);
    const orderID = String(b.orderID || b.id || '');
    if (!stayCode || !orderID || b.paypalEnvironment !== 'live' || orderID.startsWith('ADMIN-BYPASS-')) continue;

    const tourDate = typeof b.tourDate === 'string' ? b.tourDate : '';
    const rowMonth = TOUR_DATE_RE.test(tourDate) ? tourDate.slice(0, 7) : null;
    const status = typeof b.status === 'string' ? b.status : '';

    if (isAiPlannerProduct(b.productType) || EXCLUDED_STATUSES.has(status)) {
      // 소개비 없는 줄: 그 달 표에만 이유와 함께 보인다(날짜가 틀리면 어느 달에도 안 보임 — 어차피 0원).
      if (rowMonth === month) excluded.push({ orderID, reason: isAiPlannerProduct(b.productType) ? 'not_tour_product' : `status_${status}` });
      continue;
    }
    // 날짜가 틀리면 어느 달인지 모른다 → 모든 달에 "확인 필요"로 보인다(조용히 빠지지 않게).
    if (!rowMonth) { needsReview.push({ orderID, reason: 'bad_tour_date' }); continue; }
    if (rowMonth !== month) continue;
    if (hasRefundMarker(b)) { needsReview.push({ orderID, reason: 'refund_marker' }); continue; }
    if (b.paymentPending === true) { needsReview.push({ orderID, reason: 'payment_pending' }); continue; }
    if (status !== 'CONFIRMED') { needsReview.push({ orderID, reason: 'unknown_status' }); continue; }

    rows.push({
      orderID, stayCode, tourDate, productType: typeof b.productType === 'string' ? b.productType : '', status,
      koreaSuspected: koreaSuspected(b),
      ...(typeof b.parentOrderID === 'string' && b.parentOrderID ? { parentOrderID: b.parentOrderID } : {}),
    });
  }

  const counts = new Map();
  for (const r of rows) counts.set(r.stayCode, (counts.get(r.stayCode) || 0) + 1);
  const stays = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([stayCode, count]) => ({ stayCode, month, count, amountKRW: count * STAY_REFERRAL_FEE_KRW }));

  return {
    month, rows, excluded, needsReview, stays,
    totalCount: rows.length,
    totalAmountKRW: rows.length * STAY_REFERRAL_FEE_KRW,
    koreaUnknownCount: rows.filter((r) => r.koreaSuspected === null).length,
  };
}
