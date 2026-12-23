// 일정 화면(배너·하루 추천·교통 비교·문의)이 말하는 투어 값. 어느 카드인지는 서버 문의와 같은 함수가 정한다(api/_shared/plan-tour-card.js).
// null = 어느 투어인지 확실하지 않음 → 값을 적지 않는다(개별 견적).
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { planDayTourCard, planTourCard } from '../../../../api/_shared/plan-tour-card.js';
import type { PlanDay, PlanDocument } from '../types';

const pricedCard = (key: string | null) => (key && DAILY_TOUR_PRICES[key] ? { key, pricing: DAILY_TOUR_PRICES[key] } : null);

export function planPrimaryRegion(plan: PlanDocument | undefined): string {
  const input = plan?.input || {};
  const regions = Array.isArray(input.regions) ? input.regions : [];
  return String(regions[0] || input.destination || input.area || input.region || '');
}

export const planCharter = (days: PlanDay[], plan: PlanDocument | undefined) => pricedCard(planTourCard(days, planPrimaryRegion(plan), DAILY_TOUR_PRICES));

export const dayCharter = (day: PlanDay, plan: PlanDocument | undefined) => pricedCard(planDayTourCard(day.stops, day.city || planPrimaryRegion(plan), DAILY_TOUR_PRICES));
