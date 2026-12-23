// 운영 달력에서 전체 마감한 날 — 투어 달력과 차터 날짜 칸이 함께 본다. 서버도 결제 때 다시 확인한다.
import { useEffect, useState } from 'react';
import type { Language } from '@/i18n';

const NONE: ReadonlySet<string> = new Set();

/** 못 읽으면 빈 목록이다(막지 않는다) — 결제 서버가 달력을 직접 본다. */
export function useBlockedDays(): ReadonlySet<string> {
  const [days, setDays] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/day-blocks')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && Array.isArray(json?.days)) setDays(new Set<string>(json.days)); })
      .catch(() => { /* 결제 서버가 다시 막는다 */ });
    return () => { cancelled = true; };
  }, []);
  return days;
}

/** 여행 기간(하루면 start 만)에 마감한 날이 있는가. */
export function rangeHasBlockedDay(days: ReadonlySet<string>, start?: string, end?: string): boolean {
  if (!start) return false;
  const last = end && end > start ? end : start;
  return [...days].some((day) => day >= start && day <= last);
}

export const BLOCKED_DAY_NOTE: Record<Language, string> = {
  ko: '이 날은 예약을 받지 않습니다. 다른 날을 골라 주세요',
  en: 'We are not taking bookings for this date. Please pick another day',
  ja: 'この日は予約を受け付けていません。別の日をお選びください',
  zh: '这一天不接受预订，请选择其他日期',
};
