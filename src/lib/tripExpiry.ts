// 손님이 고르거나 적은 여정을 얼마나 들고 있는가 — 기기 저장본(useWizardPersistence)과 열어 둔 화면(useTripExpiry)이 같이 쓴다.
//   같은 기기를 쓰는 다음 손님에게 앞 손님의 일정·연락처가 보이지 않게, 손님이 마지막으로 고르거나 적거나 결제를 누른 때부터 24시간만 둔다.
//   결제 화면에서 "수정"으로 연락처까지 그대로 돌려주는 것은 손댄 지 30분 안일 때만이다(CONTACT_MAX_AGE_MS). 그 뒤에는 여정만 이어 갈지 묻고 연락처는 다시 적는다.
//   손댄 때 = 칸의 값을 바꾸거나 단추를 누른 때. 화면이 저절로 채우는 것, 단계 이동, 이어하기, 칸이나 글을 눌러만 보는 것은 치지 않는다.
import { useCallback, useLayoutEffect } from 'react';

export const TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 자리를 뜬 손님 다음에 온 손님이 "수정"을 눌러 앞 손님의 연락처·주소를 보지 않게(Astra 420c238d). 결제하다 바로 고치는 손님은 다시 적지 않는다. */
export const CONTACT_MAX_AGE_MS = 30 * 60 * 1000;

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
  useLayoutEffect(() => {
    const check = () => {
      if (!isTripExpired(at)) return false;
      onExpire();
      return true;
    };
    if (check()) return;
    const onPress = (e: Event) => { if (check()) { e.preventDefault(); e.stopImmediatePropagation(); } };
    const timer = window.setInterval(check, 30_000);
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
  }, [at, onExpire]);
  return useCallback(() => {
    if (isTripExpired(at)) onExpire();
    else setAt(Date.now());
  }, [at, setAt, onExpire]);
}
