import { haptic } from '@/lib/haptic';

/**
 * 관리 화면 어디를 눌러도 손끝에 짧게 떨림이 온다(안드로이드). 단추마다 붙이지 않고 문서에 한 번만 건다.
 * 눌려 들어가는 모습은 control-glance.css 의 :active 가 그린다.
 */
let on = false;
export function feelPresses() {
  if (on || typeof document === 'undefined') return;
  on = true;
  document.addEventListener('pointerdown', (event) => {
    const at = event.target instanceof Element ? event.target.closest('button, a') : null;
    if (at && at.closest('.cg, .cs, .cg-sheet, html[data-warm]') && !(at instanceof HTMLButtonElement && at.disabled)) haptic('tap');
  }, { passive: true });
}

/** 움직임 줄이기를 켠 분인가. */
export const still = () => typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
