// 손님이 고르거나 적은 여정을 얼마나 들고 있는가 — 기기 저장본(useWizardPersistence)과 열어 둔 화면(useTripExpiry)이 같이 쓴다.
//   같은 기기를 쓰는 다음 손님에게 앞 손님의 일정·연락처가 보이지 않게, 손님이 마지막으로 고르거나 적거나 결제를 누른 때부터 24시간만 둔다.
//   그때가 언제인지는 화면이 정한다: 칸이나 단추를 손댄 때(isTripControl). 화면이 저절로 채우는 것, 단계 이동, 이어하기, 읽기만 하는 글은 치지 않는다.
import { useLayoutEffect } from 'react';

export const TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isTripExpired = (at: number): boolean => Date.now() - at > TRIP_MAX_AGE_MS;

/** 누른 것이 단추나 적는 칸인가 — 빈 곳이나 글을 누른 것은 손댄 것이 아니다. */
export const isTripControl = (target: EventTarget): boolean =>
  target instanceof Element && !!target.closest('button, input, select, textarea, label, [role="button"], [role="option"]');

/**
 * 기한이 지난 화면은 열릴 때든 열어 둔 채든 onExpire 로 치운다. 컴퓨터가 잠들었다 깨도, 기한이 지난 뒤의 첫 누름은 화면을 치우기만 하고 단추에는 닿지 않는다.
 * @param at 손님이 마지막으로 손댄 때
 */
export function useTripExpiry(at: number, onExpire: () => void): void {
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
    window.addEventListener('click', onPress, true);
    window.addEventListener('keydown', onPress, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('click', onPress, true);
      window.removeEventListener('keydown', onPress, true);
    };
  }, [at, onExpire]);
}
