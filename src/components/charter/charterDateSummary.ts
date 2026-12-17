import type { WizardState } from './types';

// 다일 전세만 종료일 접미사. YYYY-MM-DD 문자열 사전순 비교 = 날짜순(변환·시차 없음).
export function charterEndDateSuffix(state: Pick<WizardState, 'service' | 'startDate' | 'endDate'>): string {
  if (state.service !== 'multi_day' || !state.startDate || !state.endDate) return '';
  return state.endDate > state.startDate ? ` – ${state.endDate}` : '';
}
