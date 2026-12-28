/**
 * AI 답 초안에 넣는 가격 사실 (2026-12-08).
 *
 * api/_pricing_spec.json 을 읽기만 한다. 금액 숫자를 이 파일에 다시 적지 않는다.
 * 일일 투어 = inquiry-quote.js 의 같은 읽기 도우미(차터 문의 참고견적과 같은 값).
 * 결제 함수가 아니며 주문·승인·청구를 일으키지 않는다. 손님에게 가는 문장은 support-manual-prices.js 가 만든다.
 */
import { loadInquiryPricingSpec, resolveInquiryQuoteByTourKey } from './inquiry-quote.js';

const positive = value => Number.isSafeInteger(value) && value > 0;

/** @returns {Array<{ key: string, kind: 'tour'|'airport', amountKRW: number, amountUSD: number }>} every price a draft may quote */
export function buildWhatsAppDraftFacts(spec = loadInquiryPricingSpec()) {
  const rate = spec && spec.charter_usd_fix_rate;
  if (!spec || !positive(rate)) return [];
  // spec 의 고정 환율, 정수 달러 반올림 (charter_usd_fix_rate_comment)
  const row = (key, kind, amountKRW) => ({ key, kind, amountKRW, amountUSD: Math.round(amountKRW / rate) });
  const tours = Object.keys(spec.daily_tour_prices || {}).flatMap(key => {
    const quote = resolveInquiryQuoteByTourKey(key, spec);
    return quote.ok ? [row(key, 'tour', quote.amountKRW)] : [];
  });
  // 투어 하나만 쓰는 값(남이섬). 차터 문의 견적에는 없는 상품이라 여기서만 더한다.
  const singles = Object.entries(spec.single_tour_prices || {})
    .flatMap(([key, entry]) => (entry && positive(entry.priceKRW) ? [row(key, 'tour', entry.priceKRW)] : []));
  // 투어 상세에서만 파는 코스(course_tour_prices) — 차터 문의 자동 견적(inquiry-quote)은 이 칸을 안 읽는다.
  const courses = Object.entries(spec.course_tour_prices || {})
    .flatMap(([key, entry]) => (entry && entry.on_sale !== false && positive(entry.priceKRW) ? [row(key, 'tour', entry.priceKRW)] : []));
  const airports = Object.entries(spec.airport_transfer_prices || {})
    .flatMap(([key, entry]) => (entry && positive(entry.priceKRW) ? [row(key, 'airport', entry.priceKRW)] : []));
  return [...tours, ...singles, ...courses, ...airports];
}
