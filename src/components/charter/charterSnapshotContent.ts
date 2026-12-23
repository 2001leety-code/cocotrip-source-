// 차터 이어하기 저장본 — 무엇을 남기고, 언제 이어서 할지 묻는가 (순수 함수, 테스트 가능 SSOT).
//
// 2026-12-23 운영자 신고: /charter 를 열어만 봐도 0.5초 뒤 처음 값(2명)이 저장돼, 24시간 안에 다시 오면
//   "Continue where you left off? You filled out: 2 pax" 창이 떴다. AI 플래너(WizardForm/snapshotContent.ts)와
//   같은 생각으로 "처음 값과 실제로 다른 것"이 있을 때만 저장하고 창을 띄운다.
//   필드 목록을 적어 두지 않고 처음 값과 비교한다 — 위저드에 칸이 늘어도 여기를 고칠 필요가 없다.
import { dayTourSplit } from './destinationOrigins';
import { INITIAL_WIZARD_STATE } from './types';
import type { WizardState } from './types';
import { deriveNightFromPickup } from '@/lib/charterExtras';

/**
 * 손님이 누구이고 어디에 묵는지 — 저장하지 않는다. 저장본은 이 브라우저에 하루 남아, 같은 기기를 쓰는 다음 손님에게 보인다.
 *   돌아온 손님은 고른 여정은 이어 가고 5단계 연락처와 주소로 찾은 곳(charterDraft)만 다시 적는다. 가입 프로필이 저절로 채우는 이름·전화번호도 여기 있어
 *   이것만으로는 고른 것이 아니다. 5단계에 손님이 적는 칸을 늘리면 여기에도 넣는다.
 */
const GUEST_DETAILS: ReadonlySet<string> = new Set([
  'customerName', 'customerLastName', 'customerFirstName', 'customerPhone', 'customerEmail', 'customerMessenger',
  'meetingPlace', 'lodgingCustom', 'notes', 'flightArrivalTime', 'flightArrivalFor', 'flightArrivalTyped',
]);

/** 저장본에서 손님 정보를 뺀다. 공항은 손님이 고른 터미널과 짐만 남긴다 — 조회가 고른 터미널(terminalLookedUp)은 편명과 함께 빠진다. 남기면 다른 편명을 적어도 그대로 간다. */
function withoutGuestDetails(state: WizardState): WizardState {
  const kept = Object.fromEntries(Object.entries(state).filter(([k]) => !GUEST_DETAILS.has(k))) as unknown as WizardState;
  if (!kept.airport) return kept;
  const { terminal, terminalLookedUp, luggage } = kept.airport;
  const airport = { terminal: terminalLookedUp ? undefined : terminal, luggage };
  if (!isBlank(airport)) return { ...kept, airport };
  delete kept.airport; // 편명만 적은 것은 여정을 바꾼 것이 아니다 — 빈 칸을 남기면 저장본이 달라 보인다
  return kept;
}

/** 저장본의 values. stopsRemoved = 경유지를 뺐는데 손님이 아직 3단계에서 다시 보지 않았다 → 다시 넣으라고 알린다. */
export interface CharterSnapshotValues { state: WizardState; manualKm: number | null; stopsRemoved?: boolean }

const TYPED_ORIGIN = ['originCustom', 'originLat', 'originLng', 'originAddress', 'originName', 'originCategory'] as const;
const TYPED_DEST = ['destinationCustom', 'destLat', 'destLng', 'destAddress', 'destName', 'destCategory'] as const;

/**
 * 저장본에 남길 것. 옛 저장본을 읽을 때도 쓴다.
 *   손님이 주소로 찾은 출발·도착지와 경유지는 집·호텔 주소라 손님 정보다 → 이름·주소·좌표를 함께 뺀다. 공항·권역 카드로 고른 곳은 남긴다.
 *   뺀 곳은 다시 골라야 하므로 이어 갈 단계를 그 앞으로 당긴다(출발지 1, 도착지·경유지 3). 당기지 않으면 출발지 없이,
 *   또는 경유지가 빠진 값으로 결제까지 간다. 손으로 넣은 거리도 그 두 곳 사이의 거리라 같이 버린다.
 */
export function charterDraft(state: WizardState, manualKm: number | null, step: number, stopsRemoved = false): CharterSnapshotValues & { step: number } {
  const kept = withoutGuestDetails(state);
  const filled = (k: keyof WizardState) => kept[k] === 0 || !!kept[k];
  const typedOrigin = kept.origin === 'CUSTOM' || TYPED_ORIGIN.some(filled);
  const typedDest = TYPED_DEST.some(filled);
  // 경유지는 도시 간 이동·여러 날에만 쓴다. 다른 서비스로 바꾸고 남은 값은 다시 넣을 것이 없다.
  const askStops = (stopsRemoved || (!!kept.waypoints && kept.waypoints.length > 0)) && (kept.service === 'transfer' || kept.service === 'multi_day');
  if (typedOrigin) delete kept.origin;
  // 옛 저장본에는 시각이 startTime 에만 있기도 하다. 화면은 그 시각을 보여 주는데 결제 단추는 pickupTime 만 읽어 09:00 으로 나갔다 → 하나로 맞춘다.
  const night = kept.pickupTime ? null : deriveNightFromPickup(kept.startTime);
  if (night !== null) {
    kept.pickupTime = kept.startTime;
    kept.options = { ...kept.options, night };
  }
  delete kept.startTime; // 남겨 두면 손님이 시각을 지워도 '적었다'고 본다
  // 옛 저장본의 직접 적은 숙소: 글은 손님 정보라 빠지고 화면에 그 단추도 없다 → 고르지 않은 것으로 두어 5단계에서 다시 묻는다.
  if (kept.lodgingLocation === 'custom') delete kept.lodgingLocation;
  // 저장한 뒤 나뉜 투어 카드(2026-12-24) → 3단계에서 지금 카드로 다시 고른다. 그대로 이어 가면 옛 카드로 결제까지 간다.
  const goneCard = kept.service === 'day_tour' && dayTourSplit(kept.destinationKey, kept.origin);
  if (typedDest || goneCard) delete kept.destinationKey;
  for (const k of [...TYPED_ORIGIN, ...TYPED_DEST, 'destinationCustomMatched', 'waypoints'] as const) delete kept[k];
  return {
    state: kept,
    manualKm: typedOrigin || typedDest ? null : manualKm,
    ...(askStops ? { stopsRemoved: true } : {}),
    step: typedOrigin ? 1 : typedDest || askStops || goneCard ? Math.min(step, 3) : step,
  };
}

/** 손님이 누구이고 어디에 묵는지 알 수 있는 값이 있는가 — charterDraft 가 빼는 것과 같다. */
export function hasGuestDetails(state: WizardState): boolean {
  const now = state as unknown as Record<string, unknown>;
  return state.origin === 'CUSTOM' || !isBlank(state.airport?.flightNumber)
    || [...GUEST_DETAILS, ...TYPED_ORIGIN, ...TYPED_DEST, 'waypoints'].some((k) => !isBlank(now[k]));
}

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
  // 빈 칸은 고른 것이 아니다 — 칸이 몇 개 없던 옛 저장본({ paxCount: 2 }뿐)도 창 없이 넘어간다.
  return Object.keys(now).some((k) => !GUEST_DETAILS.has(k) && !isBlank(now[k]) && !sameValue(now[k], before[k]));
}
