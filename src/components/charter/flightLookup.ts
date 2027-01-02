// 항공편 조회 결과 → 공항 칸 (순수 함수). 조회 결과를 넣거나 치우는 곳은 모두 이 함수를 쓴다.
//
// 규칙 하나: 조회 결과는 손님이 직접 넣은 값을 언제 오든 절대 바꾸지 않는다.
//   비었거나 조회가 채운 값만 조회 결과를 따라가고(결과가 무효가 되면 함께 비운다), 다르면 화면이 옆에 보여 줄 뿐이다.
//   도착 시각에는 같은 규칙이 BookingInfoForm(arrivalTimeTyped)에 있다. 조회가 채우는 칸을 늘리면 여기에 넣는다.
import type { WizardState } from './types';

type Airport = NonNullable<WizardState['airport']>;

/** @param arrival 지금 편명·날짜의 조회 결과. 없거나 무효가 됐으면 undefined. */
export function withArrival(airport: Airport | undefined, arrival: Airport['arrival']): Airport {
  const picked = !!airport && !!airport.terminal && !airport.terminalLookedUp;
  const terminal = (arrival && arrival.terminal) || undefined;
  return { ...airport, arrival, ...(picked ? {} : { terminal, terminalLookedUp: terminal ? true : undefined }) };
}

/**
 * 조회 결과의 기한이 지났으면 조회가 채운 시각과 터미널만 비운다. 손님이 적거나 고른 값은 그대로 둔다. 어느 단계에 있든 이 함수로 비운다.
 * 지난 기한은 0 으로 남긴다(화면이 알린다). 비운 것이 없으면 기한만 없앤다 — 손님이 넣은 값뿐인데 알리거나 결제를 한 번 멈추지 않게.
 * @param now 기한을 재는 때. 타이머는 자기가 기다린 기한을 그대로 넘긴다(1ms 일찍 깨어도 놓치지 않게).
 */
export function expireLookup(state: WizardState, now = Date.now()): WizardState {
  if (!state.flightLookupExpiresAt || state.flightLookupExpiresAt > now) return state;
  const airport = state.airport;
  const terminal = !airport?.arrival && !!airport?.terminalLookedUp; // 옛 방식 조회 결과(arrival)는 기한이 없다
  const time = !airport?.arrival && state.flightArrivalTyped === false && !!state.flightArrivalTime;
  return {
    ...state,
    flightLookupExpiresAt: terminal || time ? 0 : undefined,
    ...(terminal ? { airport: withArrival(airport, undefined) } : {}),
    ...(time ? { flightArrivalTime: '', flightArrivalFor: '' } : {}),
  };
}

/** A missing origin during restore does not prove the user changed airports. */
export function applyScope(previous: WizardState, next: WizardState): WizardState {
  const left = (previous.origin === 'ICN' && previous.origin !== next.origin)
    || (previous.service === 'airport_transfer' && previous.service !== next.service);
  const elsewhere = (next.origin && next.origin !== 'ICN')
    || (next.service && next.service !== 'airport_transfer');
  if (!left && !elsewhere) return next;
  const airport = next.airport;
  return {
    ...next,
    ...(next.flightLookupExpiresAt !== undefined ? { flightLookupExpiresAt: undefined } : {}),
    ...(airport?.arrival || airport?.terminalLookedUp ? { airport: withArrival(airport, undefined) } : {}),
    ...(next.flightArrivalTyped === false ? { flightArrivalTime: '', flightArrivalFor: '' } : {}),
  };
}

/** Keep manual selections in the draft, but share only applicable fields. */
export function forBooking(draft: WizardState): WizardState {
  const state = { ...draft };
  delete state.flightLookupExpiresAt; // 화면에서만 쓰는 값
  if (state.service === 'airport_transfer' && state.origin === 'ICN') return state;
  const next = applyScope(state, state);
  if (!next.airport) return next;
  const airport = { ...next.airport };
  delete airport.terminal;
  delete airport.terminalLookedUp;
  delete airport.arrival;
  return { ...next, airport };
}
