import { useEffect, useReducer } from 'react';
import { hoursUntilDeparture } from '@/lib/bookingCutoff';

// 화면을 켜 둔 채 임박(마감 6시간 전)·마감 경계를 넘으면 그 순간 부른 화면을 다시 그린다. 남은 시간(시간 단위)을 돌려준다.
export function useCutoffClock(startDate: string | undefined, pickupTime: string, cutoffHours: number): number {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // 표시와 타이머가 같은 값을 본다. effect 에서 시계를 다시 읽으면 렌더 뒤 경계를 넘었을 때 화면이 열림으로 남는다.
  const hoursLeft = startDate ? hoursUntilDeparture(startDate, pickupTime) : Infinity;

  // 경계마다 타이머 1개만 쓴다.
  useEffect(() => {
    if (!Number.isFinite(hoursLeft) || hoursLeft <= cutoffHours) return;
    const untilClose = hoursLeft - cutoffHours;
    const nextBoundaryHours = untilClose > 6 ? untilClose - 6 : untilClose;
    // setTimeout 최대 지연(2^31-1ms)보다 작은 하루 상한. 상한에서 깨면 다시 계산한다. 50ms 는 경계 직후에 깨기 위한 여유.
    // 렌더 뒤 이미 경계를 지났다면 남은 시간이 거의 0 이라 50ms 뒤 바로 다시 그린다.
    const delay = Math.min(nextBoundaryHours * 60 * 60 * 1000 + 50, 24 * 60 * 60 * 1000);
    const timer = setTimeout(rerender, delay);
    return () => clearTimeout(timer);
  }, [hoursLeft, cutoffHours]);

  return hoursLeft;
}
