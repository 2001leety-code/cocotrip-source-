/** 종이 달력 한 달. 현황의 '한 달 보기'와 예약의 '언제'가 같이 쓴다. */
import type { ReactNode } from 'react';
import { daysInMonthGrid, moodDateParts, restrictionTag } from '@/components/mood/moodPortalData';
import { formatMoodBookingRestrictionLabel, type MoodBookingDateRestriction } from '@/lib/moodBookingAvailability';

export interface MoodDayMark {
  restriction: MoodBookingDateRestriction | null;
  count: number;
  /** 아직 정산이 끝나지 않은 예약이 있는가 (빨간 점, 없으면 초록 점). */
  open: boolean;
  overlap?: number;
  note?: string;
}

export function MoodMonth({ month, onMonth, selected, today, onPick, mark, isDisabled, title }: {
  month: string;
  onMonth: (delta: number) => void;
  selected: string;
  today: string;
  onPick: (iso: string) => void;
  mark: (iso: string) => MoodDayMark;
  isDisabled?: (iso: string) => boolean;
  title?: ReactNode;
}) {
  const days = daysInMonthGrid(month);
  const { year, month: monthNumber } = moodDateParts(`${month}-01`);
  // 여섯째 줄이 모두 다음 달이면 줄을 줄인다.
  const shown = days.slice(35).some((d) => d.inMonth) ? days : days.slice(0, 35);
  return (
    <div className="mp-cal">
      <header>
        <button type="button" className="mp-b" aria-label="이전 달" onClick={() => onMonth(-1)}>‹</button>
        <span className="mp-cal-name mp-sign-font">{year}년 {monthNumber}월{title}</span>
        <button type="button" className="mp-b" aria-label="다음 달" onClick={() => onMonth(1)}>›</button>
      </header>
      <div className="mp-days">
        {['일', '월', '화', '수', '목', '금', '토'].map((d) => <i key={d}>{d}</i>)}
        {shown.map((d) => {
          const m = mark(d.iso);
          const limit = m.restriction;
          return (
            <button
              key={d.iso}
              type="button"
              aria-label={`${d.iso}${limit ? ` · ${formatMoodBookingRestrictionLabel(limit)}` : ''}`}
              aria-pressed={selected === d.iso}
              disabled={isDisabled?.(d.iso)}
              onClick={() => onPick(d.iso)}
              className={`mp-day mp-b ${d.inMonth && !isDisabled?.(d.iso) ? '' : 'is-out'} ${d.iso === today ? 'is-today' : ''} ${limit && m.count > 0 ? 'has-both' : ''}`}
            >
              {selected === d.iso && (
                <svg key={d.iso} className="mp-ring" viewBox="0 0 46 46" aria-hidden="true">
                  <path pathLength={1} d="M34 6C20-1 4 8 4 23s13 21 24 18S45 27 40 14 22 3 13 9" />
                </svg>
              )}
              {d.day}
              {m.count > 0 && (
                <span className={`mp-dots ${m.open ? '' : 'is-rest'}`}>{Array.from({ length: Math.min(3, m.count) }, (_, i) => <i key={i} />)}</span>
              )}
              {limit && <span className="mp-tag">{restrictionTag(limit)}</span>}
              {(m.overlap || 0) > 1 && <span className="sr-only" aria-label={`동시간대 ${m.overlap}건`} />}
              {!!m.note && <span className="mp-fold" title={`운영 메모(예약 차단 아님): ${m.note}`} aria-label={`운영 메모 있음, 예약 차단 아님: ${m.note}`} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
