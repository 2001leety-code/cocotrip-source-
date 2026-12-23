// 무료 취소·변경 기한이 지나는 순간 화면을 맞춘다 (2026-12-23, Astra) — 기한 전에 열어 둔 화면이
// 기한 뒤에도 "100% 환불"을 약속하지 않게. 남은 시간은 서버가 센 값(windowClosesInMs)이라 기기 시계가 틀려도 맞는다.
import { useEffect, useRef, useState } from 'react';

export interface DeadlineFields {
  canRefund: boolean;
  canModify?: boolean;
  refundPercent: number;
  contactNote?: '' | 'contact';
  dateChangeByContact?: boolean;
  /** 서버가 답한 때부터 기한까지 남은 시간. null·없음 = 이미 닫힘 또는 옛 응답. */
  windowClosesInMs?: number | null;
  /** 이 기기의 시계로 옮긴 기한. */
  closesAt?: number | null;
}

/** 답이 이보다 늦게 오면 그 늦은 만큼은 기한에 더하지 않는다. */
const MAX_LAG_MS = 3_000;

/**
 * 기한을 이 기기의 시계로 옮긴다. 서버보다 몇 초 먼저 닫지 않게 답을 받은 때부터 세되, 느린 답이 환불 약속을 늘리지는 못한다.
 * 마지막 몇 초는 취소를 누른 순간의 서버 답이 정하고, 화면은 그 답을 보여 준다.
 */
export function withDeadline<T extends DeadlineFields>(booking: T, requestedAt: number, receivedAt: number = Date.now()): T {
  const left = booking.windowClosesInMs;
  return { ...booking, closesAt: typeof left === 'number' && Number.isFinite(left) ? Math.min(receivedAt, requestedAt + MAX_LAG_MS) + left : null };
}

/** 정각은 아직 된다(서버: 24시간 이상 남음). */
function deadlinePassed(booking: DeadlineFields, now: number): boolean {
  return typeof booking.closesAt === 'number' && now > booking.closesAt;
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
  const next = deadlines.reduce<number>((min, d) => (typeof d === 'number' && d >= now && d < min ? d : min), Infinity);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = next === Infinity ? undefined : window.setTimeout(tick, Math.min(Math.max(next - Date.now() + 1, 1), MAX_TIMER_MS));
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

const REFRESH_AFTER_MS = 30_000;

/** 다른 기기에서 날짜를 바꾸거나 취소했을 수 있다 → 이 화면으로 돌아오면 최신 예약을 조용히 다시 읽는다(30초에 한 번까지). */
export function useRefreshOnReturn(refresh: () => void): void {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; }, [refresh]);
  useEffect(() => {
    let last = Date.now();
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < REFRESH_AFTER_MS) return;
      last = Date.now();
      latest.current();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, []);
}
