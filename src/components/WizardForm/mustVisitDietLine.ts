/**
 * 꼭 갈 곳 식이 줄 — 카드·확인 화면·일정 화면 칸(A6)이 모두 이 하나를 쓴다(같은 함수·같은 문구 열쇠).
 * 판정은 mustVisitDietStatus(장소, 식이) 그대로. 이 함수에 경고를 빼는 인자를 만들지 않는다.
 */
import { mustVisitDietStatus } from '@/pages/PlannerPage/lib/mustVisitPlaces';
import type { WizardDict } from './types';

const SAFETY_DIETS = [[/halal/i, 'Halal'], [/vegan/i, 'Vegan'], [/vegetarian/i, 'Vegetarian']] as const;

export function mustVisitDietLine(
  p: WizardDict,
  place: Parameters<typeof mustVisitDietStatus>[0],
  diets: readonly string[],
): { status: 'unverified' | 'conflict'; text: string } | null {
  const status = mustVisitDietStatus(place, diets);
  if (status === 'none') return null;
  const dietLabel = SAFETY_DIETS
    .filter(([re]) => diets.some((d) => re.test(String(d))))
    .map(([, key]) => p[`dietaryRestriction${key}`] || key)
    .join(' / ');
  const template = status === 'conflict'
    ? (p.linkPlacesDietConflict || "This place doesn't fit your diet ({diet}).")
    : (p.linkPlacesDietUnverified || "We haven't confirmed this place for {diet}. If you plan to eat here, please check yourself.");
  return { status, text: template.replace('{diet}', dietLabel) };
}
