// 당일 투어에서 손님이 고른 곳 → 가격표 카드 키. 화면 값(useQuoteCalculator)과 결제 값(resolveProductType)이 같이 쓴다.
// 곳과 카드를 잇는 표는 서버와 같은 파일(api/_shared/day-tour-cards.js)이다 — 여기서 따로 정하지 않는다.
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { cityAtAddress, dayTourCardFor, tourOriginRegion } from '../../../api/_shared/day-tour-cards.js';
import { dayTourVisibleForOrigin } from './destinationOrigins';
import { normalizeDestinationToMatrixKey } from './destinationKeyMap';
import type { WizardState } from './types';

/** 출발지 주소 — 번역된 화면은 한글 원문을 먼저 본다. */
export const tourOriginAddress = (state: WizardState): string | undefined => state.originAddressKo || state.originAddress || state.originCustom;

/** 당일 투어 거리 공식의 도착 도시. 이름만 비슷한 먼 도시("시흥 한라비발디" → 평창)는 주소로 걸러 null. */
export function dayTourCityKey(state: WizardState): string | null {
  const picked = state.destinationKey;
  const known = picked && picked !== 'CUSTOM' ? picked : state.destinationCustomMatched;
  return cityAtAddress(known || normalizeDestinationToMatrixKey(state.destinationCustom || ''), state.destAddressKo || state.destAddress);
}

export function dayTourCardKey(state: WizardState): string | null {
  if (state.service !== 'day_tour') return null;
  const picked = state.destinationKey;
  if (picked && DAILY_TOUR_PRICES[picked]) {
    // 누른 카드도 출발 권역과 어긋나거나 주소로 적은 출발지의 권역을 모르면 카드 값이 아니다 — 남은 카드 값으로 결제되지 않게.
    const wrongRegion = (state.origin === 'CUSTOM' || tourOriginRegion(state.origin)) && !dayTourVisibleForOrigin(picked, state.origin, tourOriginAddress(state));
    return wrongRegion ? null : picked;
  }
  return dayTourCardFor({
    origin: state.origin,
    originAddress: tourOriginAddress(state),
    city: dayTourCityKey(state),
    name: [state.destNameKo, state.destName, state.destinationCustom].filter(Boolean).join(' '),
    address: state.destAddressKo || state.destAddress,
  });
}
