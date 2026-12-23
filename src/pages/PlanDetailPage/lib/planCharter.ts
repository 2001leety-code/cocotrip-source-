// 일정 화면(배너·하루 추천·교통 비교·문의)이 말하는 투어 값. 어느 카드인지는 서버 문의와 같은 함수가 좌표로 정한다(api/_shared/plan-tour-card.js).
// null = 어느 투어인지 확실하지 않음 → 값을 적지 않는다(개별 견적).
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { planDayStart, planDayTourCard, planTourCard } from '../../../../api/_shared/plan-tour-card.js';
import type { PlanDay, PlanDocument } from '../types';

export function planPrimaryRegion(plan: PlanDocument | undefined): string {
  const input = plan?.input || {};
  const regions = Array.isArray(input.regions) ? input.regions : [];
  return String(regions[0] || input.destination || input.area || input.region || '');
}

/** 일정 전체의 참고 값 — 어느 날(day)의 값인지 화면에 같이 적는다. */
export function planCharter(days: PlanDay[]) {
  const tour = planTourCard(days, DAILY_TOUR_PRICES);
  return tour ? { ...tour, pricing: DAILY_TOUR_PRICES[tour.key] } : null;
}

export function dayCharter(day: PlanDay) {
  const key = planDayTourCard(day);
  return key && DAILY_TOUR_PRICES[key] ? { key, pricing: DAILY_TOUR_PRICES[key] } : null;
}

export const dayStart = (day: PlanDay) => planDayStart(day);

/** 값을 말할 수 없는 일정 — 값 자리에 이 말을 적고 문의는 그대로 받는다. */
const CUSTOM_QUOTE: Record<string, string> = { ko: '개별 견적', en: 'Custom quote', ja: '個別見積もり', zh: '单独报价' };
export const customQuoteText = (language: string) => CUSTOM_QUOTE[language] || CUSTOM_QUOTE.en;
