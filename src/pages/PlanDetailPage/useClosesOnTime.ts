import { useEffect } from 'react';
import { isPlanClosed } from '../../../api/_shared/plan-access.js';

const LONGEST_TIMER_MS = 2_000_000_000; // 브라우저 타이머의 끝(약 24일)보다 짧게

/** 열어 둔 화면도 보는 기한이 되면 닫는다. 기한이 없는 플랜(먼저 산 손님)과 운영자 보기에는 아무 일도 하지 않는다. */
export function useClosesOnTime(plan: Record<string, unknown> | null, skip: boolean, close: (viewUntil: unknown) => void) {
  const closesAt = !skip && typeof plan?.viewClosesAtMs === 'number' ? plan.viewClosesAtMs : 0;
  const viewUntil = plan?.viewUntilYmd;
  useEffect(() => {
    if (!closesAt) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      const now = Date.now();
      if (isPlanClosed({ viewClosesAtMs: closesAt }, now)) { close(viewUntil); return; }
      timer = setTimeout(check, Math.min(closesAt - now + 200, LONGEST_TIMER_MS));
    };
    const back = () => { if (document.visibilityState === 'visible') check(); }; // 잠든 폰은 타이머가 멈춘다
    check();
    document.addEventListener('visibilitychange', back);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [closesAt, viewUntil, close]);
}
