/**
 * WhatsApp AI 초안에 넣는 가격 사실 (2026-12-08).
 *
 * api/_pricing_spec.json 을 읽기만 한다. 금액 숫자를 이 파일에 다시 적지 않는다.
 * 일일 투어 = inquiry-quote.js 의 같은 읽기 도우미(차터 문의 참고견적과 같은 값).
 * 결제 함수가 아니며 주문·승인·청구를 일으키지 않는다.
 */
import { loadInquiryPricingSpec, resolveInquiryQuoteByTourKey } from './inquiry-quote.js';

const positive = value => Number.isSafeInteger(value) && value > 0;
const krw = value => `₩${value.toLocaleString('en-US')}`;

/** @returns {{ lines: string[], amounts: number[] }} amounts = every KRW and USD number the draft may quote. */
export function buildWhatsAppDraftFacts(spec = loadInquiryPricingSpec()) {
  const rate = spec && spec.charter_usd_fix_rate;
  if (!spec || !positive(rate)) return { lines: [], amounts: [] };
  const lines = [];
  const amounts = new Set();
  const add = (label, amountKRW, detail) => {
    const usd = Math.round(amountKRW / rate); // spec 의 고정 환율, 정수 달러 반올림 (charter_usd_fix_rate_comment)
    amounts.add(amountKRW);
    amounts.add(usd);
    lines.push(`- ${label}: ${krw(amountKRW)} (about US$${usd}) ${detail}`);
  };
  for (const tourKey of Object.keys(spec.daily_tour_prices || {})) {
    const quote = resolveInquiryQuoteByTourKey(tourKey, spec);
    if (quote.ok) add(quote.recommendedTour, quote.amountKRW, `per vehicle per day, up to ${quote.hours} hours`);
  }
  for (const entry of Object.values(spec.airport_transfer_prices || {})) {
    if (entry && typeof entry.name_en === 'string' && positive(entry.priceKRW)) {
      // Spec names other airports as "(GMP pickup)" etc.; rows without a code are Incheon (ICN).
      const airport = /\([A-Z]{3} pickup\)/.test(entry.name_en) ? '' : ' (ICN Incheon Airport)';
      add(`Airport transfer, ${entry.name_en}${airport}`, entry.priceKRW, 'per vehicle, one way, starting price');
    }
  }
  if (Array.isArray(spec.includes) && spec.includes.length) lines.push(`- Included in vehicle prices: ${spec.includes.join(', ')}`);
  if (Array.isArray(spec.excludes) && spec.excludes.length) lines.push(`- Not included: ${spec.excludes.join(', ')}`);
  return { lines, amounts: [...amounts] };
}
