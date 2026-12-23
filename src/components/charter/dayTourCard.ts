// 당일 투어에서 손님이 고른 곳 → 가격표 카드 키. 화면 값(useQuoteCalculator)과 결제 값(resolveProductType)이 같이 쓴다.
// 곳과 카드를 잇는 표는 서버와 같은 파일(api/_shared/day-tour-cards.js)이다 — 여기서 따로 정하지 않는다.
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { dayTourCardFor } from '../../../api/_shared/day-tour-cards.js';
import { normalizeDestinationToMatrixKey } from './destinationKeyMap';
import type { WizardState } from './types';

export function dayTourCardKey(state: WizardState): string | null {
  if (state.service !== 'day_tour') return null;
  const picked = state.destinationKey;
  if (picked && DAILY_TOUR_PRICES[picked]) return picked;
  const typed = state.destinationCustom || '';
  const known = picked && picked !== 'CUSTOM' ? picked : state.destinationCustomMatched;
  return dayTourCardFor({
    origin: state.origin,
    originAddress: state.originAddressKo || state.originAddress || state.originCustom,
    city: known || normalizeDestinationToMatrixKey(typed),
    name: [state.destNameKo, state.destName, typed].filter(Boolean).join(' '),
    address: state.destAddressKo || state.destAddress,
  });
}
