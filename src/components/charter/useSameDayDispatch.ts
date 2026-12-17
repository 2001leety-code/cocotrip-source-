import { useEffect, useState } from 'react';
import { todayKstISO } from '../../lib/bookingCutoff';

const SAME_DAY_NOTICE = {
  ko: '배차가 확정되는 대로 안내드립니다.',
  en: 'We’ll let you know as soon as your driver is confirmed.',
  ja: '配車が確定次第、お知らせします。',
  zh: '车辆安排确认后，我们会立即通知您。',
} as const;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function msUntilNextKstMidnight(now: number): number {
  const kst = now + KST_OFFSET_MS;
  return (Math.floor(kst / DAY_MS) + 1) * DAY_MS - kst;
}

// 한국 달력 기준 출발일이 오늘·내일·모레면(양 끝 inclusive) 같은 배차 안내, 아니면 '' (기존 안내 사용).
export function sameDayDispatchNotice(startDate: string | null | undefined, language: string | undefined): string {
  if (!startDate) return '';
  const start = startDate.slice(0, 10);
  const now = Date.now();
  const near = [0, 1, 2].some((d) => todayKstISO(new Date(now + d * DAY_MS)) === start);
  if (!near) return '';
  return SAME_DAY_NOTICE[language as keyof typeof SAME_DAY_NOTICE] || SAME_DAY_NOTICE.en;
}

// 화면을 열어 둔 채 한국 자정이 지나면 다시 계산한다.
export function useSameDayDispatch(startDate: string | null | undefined, language: string | undefined): string {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setTick((t) => t + 1), msUntilNextKstMidnight(Date.now()));
    return () => clearTimeout(id);
  }, [tick]);

  return sameDayDispatchNotice(startDate, language);
}
