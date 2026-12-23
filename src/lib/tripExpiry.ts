// 손님이 고르거나 적은 여정을 얼마나 들고 있는가 — 기기 저장본(useWizardPersistence)과 열어 둔 화면(useTripExpiry)이 같이 쓴다.
//   같은 기기를 쓰는 다음 손님에게 앞 손님의 일정·연락처가 보이지 않게, 손님이 마지막으로 고르거나 적거나 결제를 누른 때부터 24시간만 둔다.
//   결제 화면에서 "수정"으로 돌아갈 때는 저장본과 똑같이 연락처·주소를 뺀 여정만 돌려준다(CharterNewPage). 결제 화면의 요약은 결제할 내용을 확인하는 자리라 그대로 보인다.
//   연락처나 주소가 있는 화면을 30분 넘게 비우면 여정만 남기고 화면을 새로 연다(useTripIdle).
//   손댄 때 = 칸의 값을 바꾸거나 단추를 누른 때. 화면이 저절로 채우는 것, 단계 이동, 이어하기, 칸이나 글을 눌러만 보는 것은 치지 않는다.
import { useCallback, useLayoutEffect, useState } from 'react';

export const TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** 자리를 비운 것으로 보는 시간. 저장본의 여정은 24시간 두지만, 손님이 누구이고 어디에 묵는지 보이는 화면은 이만큼 손대지 않으면 새로 연다(useTripIdle). */
export const TRIP_IDLE_MS = 30 * 60 * 1000;

const isTripExpired = (at: number): boolean => Date.now() - at > TRIP_MAX_AGE_MS;

/** 누른 것이 단추인가 — 칸은 값이 바뀔 때(onChange) 따로 안다. */
export const isTripButton = (target: EventTarget): boolean =>
  target instanceof Element && !!target.closest('button, [role="button"], [role="option"]');

/**
 * 기한이 지난 화면은 열릴 때든 열어 둔 채든 onExpire 로 치운다. 컴퓨터가 잠들었다 깨도, 기한이 지난 뒤의 첫 누름은 화면을 치우기만 하고 단추에는 닿지 않는다.
 * @param at 손님이 마지막으로 손댄 때
 * @returns 손댔다고 알리는 함수. 기한이 지난 뒤에 손댄 것은 늘리지 않고 치운다 — 앞 손님의 여정을 다음 손님이 되살리지 못하게, 손댄 때는 이 함수로만 바꾼다.
 */
export function useTripExpiry(at: number, setAt: (now: number) => void, onExpire: () => void): () => void {
  useStale(at, TRIP_MAX_AGE_MS, onExpire, true);
  return useCallback(() => {
    if (isTripExpired(at)) onExpire();
    else setAt(Date.now());
  }, [at, setAt, onExpire]);
}

/**
 * 자리를 비운 화면을 새로 연다 — 같은 기기를 쓰는 다음 손님이 앞 손님의 연락처·호텔·편명·결제 결과를 보거나 그것으로 예약하지 않게(Astra aa15b43d, d4c9052b).
 *   칸마다 가리지 않고 화면을 통째로 버리고, 여정(charterDraft)만 넘겨 새로 연다. PayPal 창을 열거나 승인한 것도 손댄 것이라(onPayerAction) 진행 중인 결제는 치워지지 않는다.
 *   손댄 때와 손님 정보가 화면에 놓인 때 가운데 나중 것부터 센다 — 어제 고른 여정을 방금 이어 온 손님의 화면을 곧바로 치우지 않게.
 * @param on 손님 정보가 화면에 있는가
 */
export function useTripIdle(at: number, onIdle: () => void, on: boolean): void {
  const [seen, setSeen] = useState({ on: false, at: 0 });
  if (seen.on !== on) setSeen({ on, at: Date.now() });
  useStale(Math.max(at, seen.at), TRIP_IDLE_MS, onIdle, on);
}

function useStale(at: number, maxAge: number, onStale: () => void, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const check = () => {
      if (!(Date.now() - at > maxAge)) return false;
      onStale();
      return true;
    };
    if (check()) return;
    const onPress = (e: Event) => { if (check()) { e.preventDefault(); e.stopImmediatePropagation(); } };
    const timer = window.setInterval(check, 1_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('blur', check); // PayPal 단추는 다른 사이트의 틀이라 누름이 오지 않고 초점만 넘어간다
    window.addEventListener('click', onPress, true);
    window.addEventListener('keydown', onPress, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('blur', check);
      window.removeEventListener('click', onPress, true);
      window.removeEventListener('keydown', onPress, true);
    };
  }, [at, maxAge, onStale, on]);
}
