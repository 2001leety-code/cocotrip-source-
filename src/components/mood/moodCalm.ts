import { useCallback, useLayoutEffect, useRef } from 'react';

/** 움직임을 줄여 달라고 해 둔 기기인가. */
export function calmMotion(): boolean {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    || Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
}

export const motionWait = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, calmMotion() ? 0 : ms); });

/** 자리가 막 바뀐 단추가 눌림을 받지 않는 시간(ms). money 는 돈이 빠지거나 돌아오는 단추. */
export const TAP_REST = { step: 600, money: 1000 };

/**
 * 같은 자리에 새 단추가 나타났을 때, 앞 단추를 두 번 누르던 손가락이 새 단추까지 누르지 않게 한다.
 * key 가 바뀐 뒤 잠깐은 false 를 준다. 그사이 계속 누르면 손을 멈출 때까지 더 쉰다. 움직임 줄이기와는 상관없다.
 */
export function useTapRest(key: string, kind: keyof typeof TAP_REST): () => boolean {
  const until = useRef(0);
  useLayoutEffect(() => { until.current = performance.now() + TAP_REST[kind]; }, [key, kind]);
  return useCallback(() => {
    const now = performance.now();
    if (now >= until.current) return true;
    until.current = Math.max(until.current, now + TAP_REST[kind] * 0.7);
    return false;
  }, [kind]);
}
