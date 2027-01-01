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
    ...(airport?.arrival || airport?.terminalLookedUp ? { airport: withArrival(airport, undefined) } : {}),
    ...(next.flightArrivalTyped === false ? { flightArrivalTime: '', flightArrivalFor: '' } : {}),
  };
}

/** Keep manual selections in the draft, but share only applicable fields. */
export function forBooking(state: WizardState): WizardState {
  if (state.service === 'airport_transfer' && state.origin === 'ICN') return state;
  const next = applyScope(state, state);
  if (!next.airport) return next;
  const airport = { ...next.airport };
  delete airport.terminal;
  delete airport.terminalLookedUp;
  delete airport.arrival;
  return { ...next, airport };
}
