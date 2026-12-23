// 손님이 고르거나 적은 여정을 얼마나 들고 있는가 — 기기 저장본(useWizardPersistence)과 열어 둔 화면(useTripExpiry)이 같이 쓴다.
//   같은 기기를 쓰는 다음 손님에게 앞 손님의 일정·연락처가 보이지 않게, 손님이 마지막으로 값을 바꾼 때부터 24시간만 둔다.
import { useEffect } from 'react';

export const TRIP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 시계가 앞서 있던 기기에서 찍힌 시각(지금보다 1분 넘게 뒤)은 나이를 알 수 없다 → 지난 것으로 본다. */
export const isTripExpired = (at: number, now = Date.now()): boolean => now - at > TRIP_MAX_AGE_MS || at - now > 60_000;

/**
 * 화면을 열어 둔 채 기한이 지나면 onExpire 를 한 번 부른다. 컴퓨터가 잠들었다 깨도, 누르기 전에 먼저 본다.
 * @param at 손님이 마지막으로 값을 바꾼 때
 * @param quietMs 마지막으로 누르거나 적은 뒤 이만큼은 기다린다 — 결제 중인 화면을 치우지 않게.
 */
export function useTripExpiry(at: number, onExpire: () => void, quietMs = 0): void {
  useEffect(() => {
    let lastInput = quietMs ? Date.now() : 0;
    const check = () => { if (isTripExpired(at) && Date.now() - lastInput >= quietMs) onExpire(); };
    const onInput = () => { check(); lastInput = Date.now(); };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('pointerdown', onInput, true);
    window.addEventListener('keydown', onInput, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('pointerdown', onInput, true);
      window.removeEventListener('keydown', onInput, true);
    };
  }, [at, onExpire, quietMs]);
}
