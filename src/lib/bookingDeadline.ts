// 무료 취소·변경 기한이 지나는 순간 화면을 맞춘다 (2026-12-23, Astra) — 기한 전에 열어 둔 화면이
// 기한 뒤에도 "100% 환불"을 약속하지 않게. 남은 시간은 서버가 센 값(windowClosesInMs)이라 기기 시계가 틀려도 맞는다.
import { useEffect, useState } from 'react';

export interface DeadlineFields {
  canRefund: boolean;
  canModify?: boolean;
  refundPercent: number;
  contactNote?: '' | 'link' | 'contact';
  dateChangeByContact?: boolean;
  /** 서버가 답한 때부터 기한까지 남은 시간. null·없음 = 이미 닫힘 또는 옛 응답. */
  windowClosesInMs?: number | null;
  /** 이 기기의 시계로 옮긴 기한. */
  closesAt?: number | null;
}

/** requestedAt = 요청을 **보낸** 때. 응답이 늦어도 기한보다 늦게까지 약속하지 않는다. */
export function withDeadline<T extends DeadlineFields>(booking: T, requestedAt: number): T {
  const left = booking.windowClosesInMs;
  return { ...booking, closesAt: typeof left === 'number' && Number.isFinite(left) ? requestedAt + left : null };
}

/** now 를 안 주면 지금 — 단추를 누른 순간의 확인용. */
export function deadlinePassed(booking: DeadlineFields | null | undefined, now: number = Date.now()): boolean {
  return !!booking && typeof booking.closesAt === 'number' && now >= booking.closesAt;
}

/** 기한이 지났으면 취소·변경이 모두 닫힌 예약으로 바꿔 돌려준다. */
export function atDeadline<T extends DeadlineFields>(booking: T, now: number): T {
  return deadlinePassed(booking, now)
    ? { ...booking, canRefund: false, canModify: false, refundPercent: 0, contactNote: '' as const, dateChangeByContact: false }
    : booking;
}

const MAX_TIMER_MS = 2_147_483_647;

/** 가장 가까운 기한에 다시 그린다. 자던 탭이 돌아올 때도 다시 센다. */
export function useDeadlineClock(deadlines: Array<number | null | undefined>): number {
  const [now, setNow] = useState(() => Date.now());
  const next = deadlines.reduce<number>((min, d) => (typeof d === 'number' && d > now && d < min ? d : min), Infinity);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = next === Infinity ? undefined : window.setTimeout(tick, Math.min(Math.max(next - Date.now(), 0), MAX_TIMER_MS));
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, [next, now]);
  return now;
}
