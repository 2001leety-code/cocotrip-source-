// 운영 달력에서 전체 마감한 날 — 투어 달력과 차터 날짜 칸이 함께 본다. 서버도 결제 때 다시 확인한다.
import { useCallback, useEffect, useState } from 'react';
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

export interface TripDates { dateStart?: string; bookingDate?: string; dateEnd?: string; durationDays?: number }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** 이 여행에 마감한 날이 걸리는가. 서버 blockedTripStart(api/_shared/day-blocks.js)와 같은 규칙이다.
 *  dateEnd inclusive: 하루 0일, 1박2일 1일, 2박3일 2일을 더 본다. 끝 날짜와 일수 가운데 긴 쪽을 쓴다. */
export function tripHasBlockedDay(days: ReadonlySet<string>, { dateStart, bookingDate, dateEnd, durationDays }: TripDates): boolean {
  return [dateStart, bookingDate].some((start) => {
    if (!start || !DATE_RE.test(start)) return false;
    const span = dateEnd && DATE_RE.test(dateEnd) ? Math.round((Date.parse(dateEnd) - Date.parse(start)) / DAY_MS) : 0;
    const extra = Math.min(30, Math.max(0, span, Number.isInteger(durationDays) ? Number(durationDays) - 1 : 0));
    return rangeHasBlockedDay(days, start, new Date(Date.parse(start) + extra * DAY_MS).toISOString().slice(0, 10));
  });
}

export type TripDayCheck = 'checking' | 'open' | 'blocked' | 'failed';

/** QR 송금은 서버가 다시 막지 못한다. 그래서 달력 답을 받기 전에는 'checking', 못 받으면 'failed'다(열지 않는다).
 *  날짜가 없는 상품이나 skip 이면 바로 'open'.
 *  QR 을 띄워 둔 동안 30초마다 다시 보고, 화면으로 돌아오면 답을 받을 때까지 QR 을 거둔다.
 *  그새 마감했거나 확인하지 못하면 QR 을 내지 않는다(예약 번호와 신고 칸은 남는다). */
export function useTripDayCheck({ dateStart = '', bookingDate = '', dateEnd = '', durationDays }: TripDates, skip = false): { state: TripDayCheck; retry: () => void } {
  const [answer, setAnswer] = useState<{ key: string; state: TripDayCheck } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const needed = !skip && [dateStart, bookingDate].some((day) => DATE_RE.test(day));
  const key = `${dateStart}|${bookingDate}|${dateEnd}|${durationDays || ''}`;
  useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    const failed = () => { if (!cancelled) setAnswer({ key, state: 'failed' }); };
    const read = () => {
      fetch('/api/day-blocks', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (!Array.isArray(json?.days)) { failed(); return; }
          if (cancelled) return;
          const blocked = tripHasBlockedDay(new Set<string>(json.days), { dateStart, bookingDate, dateEnd, durationDays });
          setAnswer({ key, state: blocked ? 'blocked' : 'open' });
        })
        .catch(failed);
    };
    const seen = () => document.visibilityState === 'visible';
    const back = () => { if (seen()) { setAnswer(null); read(); } };
    read();
    const timer = setInterval(() => { if (seen()) read(); }, 30_000);
    document.addEventListener('visibilitychange', back);
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [needed, key, attempt, dateStart, bookingDate, dateEnd, durationDays]);
  const retry = useCallback(() => { setAnswer(null); setAttempt((n) => n + 1); }, []);
  if (!needed) return { state: 'open', retry };
  return { state: answer && answer.key === key ? answer.state : 'checking', retry };
}

/** QR 자리에 내는 말: 확인 중, 확인 못 함, 이미 송금한 손님. */
export const QR_DAY_COPY: Record<Language, { checking: string; failed: string; retry: string; paid: string }> = {
  ko: { checking: '예약할 수 있는 날인지 확인하고 있습니다', failed: '이 날 예약할 수 있는지 확인하지 못했습니다. 송금하지 마시고 다시 확인해 주세요.', retry: '다시 확인', paid: '이미 송금하셨다면 아래에서 신고해 주세요. 저희가 확인하고 연락드리겠습니다.' },
  en: { checking: 'Checking that this date is open', failed: 'We could not check whether this date is open. Please do not send money yet, and check again.', retry: 'Check again', paid: 'If you have already sent the payment, please report it below. We will check it and contact you.' },
  ja: { checking: 'この日の予約が可能か確認しています', failed: 'この日の予約が可能か確認できませんでした。まだ送金せず、もう一度ご確認ください。', retry: 'もう一度確認', paid: 'すでに送金された場合は、下からご報告ください。確認してご連絡いたします。' },
  zh: { checking: '正在确认该日期是否可以预订', failed: '未能确认该日期是否可以预订。请先不要付款，并重新确认。', retry: '重新确认', paid: '如果您已经付款，请在下方报告。我们会核对并与您联系。' },
};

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
