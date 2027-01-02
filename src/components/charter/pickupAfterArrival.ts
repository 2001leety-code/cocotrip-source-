// 공항에서 타는 예약: 픽업 시각이 비행기 도착보다 빠른가 (순수 함수, 2027-01-02).
//
// 🔴 고친 문제: 도착 17:30 을 적어도 픽업은 처음 값 09:00 그대로 아무 말 없이 결제까지 갔다.
// 5단계의 "다음" 게이트(CharterWizard canAdvance)와 화면 안내가 이 함수 하나를 같이 쓴다.
//
// 날짜 칸은 픽업 날이고, 비행기 날은 따로 받지 않는다. 그래서 밤늦게 내려 자정 뒤에 타는 예약(23:50 도착, 00:30 픽업)은
//   시각만 보면 거꾸로다 → 막지 않고, 적힌 날짜가 픽업 날이 맞는지만 알린다.
import { charterAddressIsDropoff } from './charterGuestMemo';
import type { WizardState } from './types';

/** 자정을 넘겨 탄다고 보는 가장 긴 기다림(분). 이보다 길면 시각을 안 고친 것으로 본다. */
const OVERNIGHT_MAX_MIN = 6 * 60;

const minutes = (hhmm?: string): number | null => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** ok = 문제없음(도착 시각이 비었으면 늘 ok) / overnight = 자정을 넘기는 픽업(알리기만) / before = 도착보다 빠름(못 넘어간다). */
export function pickupAgainstArrival(state: WizardState): 'ok' | 'overnight' | 'before' {
  if (!charterAddressIsDropoff(state)) return 'ok';
  const pickup = minutes(state.pickupTime ?? state.startTime);
  const arrival = minutes(state.flightArrivalTime);
  if (pickup == null || arrival == null || pickup >= arrival) return 'ok';
  return pickup + 24 * 60 - arrival <= OVERNIGHT_MAX_MIN ? 'overnight' : 'before';
}
