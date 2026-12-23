// 운영 달력에서 전체 마감한 날 — 투어 달력과 차터 날짜 칸이 함께 본다. 서버도 결제 때 다시 확인한다.
import { useEffect, useState } from 'react';
import type { Language } from '@/i18n';

const NONE: ReadonlySet<string> = new Set();

/** 못 읽으면 빈 목록이다(막지 않는다) — 결제 서버가 달력을 직접 본다. */
export function useBlockedDays(enabled = true): ReadonlySet<string> {
  const [days, setDays] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/day-blocks')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && Array.isArray(json?.days)) setDays(new Set<string>(json.days)); })
      .catch(() => { /* 결제 서버가 다시 막는다 */ });
    return () => { cancelled = true; };
  }, [enabled]);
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

/** 결제 창을 연 뒤 그 날이 마감돼 서버가 청구하지 않았을 때(capture 응답 preCaptureCode 'DATE_UNAVAILABLE'). */
export const BLOCKED_BEFORE_CHARGE: Record<Language, string> = {
  ko: '선택하신 날짜의 예약이 방금 마감되었습니다. 결제는 되지 않았습니다. 다른 날을 골라 주세요.',
  en: 'Bookings for that date have just closed. You have not been charged. Please pick another day.',
  ja: 'ご希望の日付の予約受付が終了しました。お支払いは行われていません。別の日をお選びください。',
  zh: '所选日期的预订刚刚截止。您尚未被扣款。请选择其他日期。',
};
export const dayClosedCopy = (lang: string): string => BLOCKED_BEFORE_CHARGE[lang as Language] || BLOCKED_BEFORE_CHARGE.en;
