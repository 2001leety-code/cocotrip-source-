// 차터 이어하기 판단 — 저장본에 손님이 직접 고른 것이 있는가 (순수 함수, 테스트 가능 SSOT).
//
// 2026-12-23 운영자 신고: /charter 를 열어만 봐도 0.5초 뒤 처음 값(2명)이 저장돼, 24시간 안에 다시 오면
//   "Continue where you left off? You filled out: 2 pax" 창이 떴다. AI 플래너(WizardForm/snapshotContent.ts)와
//   같은 생각으로 "처음 값과 실제로 다른 것"이 있을 때만 저장하고 창을 띄운다.
//   필드 목록을 적어 두지 않고 처음 값과 비교한다 — 위저드에 칸이 늘어도 여기를 고칠 필요가 없다.
import { INITIAL_WIZARD_STATE } from './types';
import type { WizardState } from './types';

/** 가입 프로필이 저절로 채우는 칸(CharterWizard 의 mergeProfileDefaults). 이것만으로는 고른 것이 아니다. */
const PROFILE_FILLED: ReadonlySet<string> = new Set(['customerName', 'customerPhone']);

/** 고르지 않은 것과 같은 값 — 비움·꺼짐·0, 그리고 그런 값만 든 객체/배열 ({ night: false }). */
function isBlank(v: unknown): boolean {
  if (!v) return true;
  return typeof v === 'object' && Object.values(v).every(isBlank);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameValue(x[k], y[k]));
}

/**
 * @param start 비교할 처음 값. 저장할 때는 이번에 연 화면의 처음 값(링크로 미리 채운 값 포함)을 넘긴다.
 */
export function hasCharterChoices(
  state: WizardState | null | undefined,
  manualKm: number | null | undefined,
  start: WizardState = INITIAL_WIZARD_STATE,
): boolean {
  if (!state) return false;
  if (manualKm) return true;
  const now = state as unknown as Record<string, unknown>;
  const before = start as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(now)])]
    .some((k) => !PROFILE_FILLED.has(k) && !sameValue(now[k], before[k]));
}
