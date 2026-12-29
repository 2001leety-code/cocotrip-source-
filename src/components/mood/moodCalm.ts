/** 움직임을 줄여 달라고 해 둔 기기인가. */
export function calmMotion(): boolean {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    || Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
}

export const motionWait = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, calmMotion() ? 0 : ms); });
