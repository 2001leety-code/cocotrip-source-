// 당일 투어에서 손님이 누른 카드 → 가격표 키. 화면 값(useQuoteCalculator)과 결제 값(resolveProductType)이 같이 쓴다.
// 주소로 적은 곳은 카드 값이 아니라 전처럼 거리 공식으로 간다 (null).
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { BUSAN_ORIGINS, SEOUL_ORIGINS } from '../../../api/_shared/day-tour-cards.js';
import { dayTourVisibleForOrigin } from './destinationOrigins';
import type { WizardState } from './types';

/** 직접 넣은 출발지의 좌표. */
export const tourOriginPoint = (state: WizardState) => (
  typeof state.originLat === 'number' && typeof state.originLng === 'number' ? { lat: state.originLat, lng: state.originLng } : undefined
);

export function dayTourCardKey(state: WizardState): string | null {
  const picked = state.destinationKey;
  if (state.service !== 'day_tour' || !picked || !DAILY_TOUR_PRICES[picked]) return null;
  // 카드를 누른 뒤 출발지를 서울 ↔ 부산으로 바꾸면 그 카드 값이 아니다 — 남은 카드 값으로 결제되지 않게.
  const known = state.origin === 'CUSTOM' || SEOUL_ORIGINS.includes(state.origin || '') || BUSAN_ORIGINS.includes(state.origin || '');
  return known && !dayTourVisibleForOrigin(picked, state.origin, tourOriginPoint(state)) ? null : picked;
}
