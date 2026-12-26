import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import type { DispatchEntry } from '@/components/admin/DispatchTimeline';
import { StaleNote } from '@/components/admin/StaleNote';
import { ReadSheet } from '@/components/glance/Sheet';
import { AllClear, PagedRows, ShortFacts, ShortWarn } from '@/components/short/ShortParts';
import { clockLabel } from '@/lib/dispatchSchedule';
import type { LiveState } from '@/lib/watchFresh';

export interface DayRow { key: string; driver: string; vehicle: string; count: number; entries: DispatchEntry[]; lanes: number[]; laneCount: number }
const WEEKDAYS = '일월화수목금토';
const LANE = 46;
const WORDS = ['어제', '오늘', '내일'];

/** 배차 시간표 짧게 보기: 기사님마다 하루가 길 하나다. 옆으로 밀지 않고 아침부터 밤까지 한눈에 들어온다. */
export function ShortDispatchDay({ date, offset, onMove, loading, live, error, noDrivers, toCheck, rows, conflicts, hours: [first, last] }: {
  date: string; offset: number; onMove: (step: number) => void; loading: boolean; live: LiveState; error: string | null; noDrivers: boolean;
  toCheck: { id: string; reason: string; text: string }[]; rows: DayRow[]; conflicts: Set<string>; hours: [number, number];
}) {
  const [open, setOpen] = useState<DispatchEntry | null>(null);
  const [checking, setChecking] = useState(false);
  const at = (hour: number) => ((hour - first) / (last - first)) * 100;
  const marks = Array.from({ length: Math.floor((last - first) / 3) + 1 }, (_, i) => Math.ceil(first / 3) * 3 + i * 3).filter((hour) => hour <= last);
  const word = WORDS[offset + 1];
  const list = [...rows].sort((a, b) => b.count - a.count);
  return (
    <>
      <div className="cs-turn justify-between border-b border-white/[0.13]">
        <button type="button" aria-label="전날" onClick={() => onMove(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
        <h2 className="text-[18px] font-extrabold text-white">{Number(date.slice(5, 7))}월 {Number(date.slice(8))}일 {WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}요일{word && <span className="ml-2 text-[14px] font-bold text-[#ffc917]">{word}</span>}</h2>
        <button type="button" aria-label="다음 날" onClick={() => onMove(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      {error && <ShortWarn>배차를 못 읽었어요. 없다는 뜻이 아니에요. {error}</ShortWarn>}
      <StaleNote state={error ? 'failed' : live} hasOld={!loading} />
      {conflicts.size > 0 && <ShortWarn>시간이 겹친 예약이 {conflicts.size}건 있어요. 빨강을 눌러 보세요</ShortWarn>}
      {toCheck.length > 0 && <ShortWarn onOpen={() => setChecking(true)}>확인할 예약이 {toCheck.length}건 있어요</ShortWarn>}
      {!noDrivers && rows.length > 0 && <div className="cs-hours" aria-hidden="true">{marks.map((hour) => <span key={hour} style={{ left: `${at(hour)}%` }}>{hour}시</span>)}</div>}
      <PagedRows key={date} label="기사님마다 하루" items={list} rowHeight={78} keyOf={(row) => row.key} empty={noDrivers ? <>등록된 기사님이 없어요.<br />텔레그램 관리자봇에 /drivers 를 보내면 등록하는 법이 나와요.</> : error ? '못 읽었어요.' : loading ? '서버에 확인하는 중이에요.' : <AllClear>이날은 배차가 없어요.</AllClear>}
        render={(row) => (
          <div className="py-2">
            <p className="flex items-baseline gap-2"><strong className="cs-title">{row.driver}</strong><span className="cs-sub">{row.vehicle}</span><span className="cs-sub ml-auto shrink-0">{loading || error ? '' : row.count ? `${row.count}건` : '비어 있어요'}</span></p>
            <div className="cs-lane" style={{ height: row.laneCount * LANE + 6 }}>
              {marks.map((hour) => <i key={hour} style={{ left: `${at(hour)}%` }} />)}
              {row.entries.map((entry, i) => (
                <button key={entry.id} type="button" aria-haspopup="dialog" className={conflicts.has(entry.id) ? 'is-clash' : entry.unsure ? 'is-unsure' : ''} style={{ left: `${Math.min(at(entry.start), 86)}%`, width: `${Math.max(13, Math.min(at(entry.end), 100) - at(entry.start))}%`, top: row.lanes[i] * LANE + 1 }} onClick={() => setOpen(entry)}
                  aria-label={`${clockLabel(entry.start)} ${entry.tourName}${conflicts.has(entry.id) ? ', 시간 겹침' : ''}${entry.unsure ? `, ${entry.unsure}` : ''}`}>
                  {conflicts.has(entry.id) && <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}<b>{clockLabel(entry.start)}</b><span>{entry.tourName}</span>
                </button>
              ))}
            </div>
          </div>
        )} />
      <div className="cs-bar border-t border-white/[0.09]"><span className="cs-keys"><i />수락함<i className="is-unsure" />답 기다림<i className="is-clash" />겹침</span><Link to={`/admin/calendar?date=${date}`} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] font-semibold text-violet-200">달력에서 보기</Link></div>
      {open && (
        <ReadSheet title={open.tourName} onClose={() => setOpen(null)}>
          {conflicts.has(open.id) && <div className="cs-warns"><p>같은 기사님이나 같은 차의 다른 예약과 시간이 겹쳐요.</p></div>}
          {open.unsure && <div className="cs-warns"><p>{open.unsure}</p></div>}
          <div className="cs-paper"><ShortFacts rows={[['때', open.timeText], ['손님', `${open.customer} ${open.pax}명`], ['기사님', open.driver], ['차', open.vehicle]]} /></div>
          <div className="cs-acts"><Link to={`/admin/calendar?date=${date}`} className="cg-button is-filled">달력에서 고치기</Link></div>
        </ReadSheet>
      )}
      {checking && <ReadSheet title={`확인할 예약 ${toCheck.length}건`} onClose={() => setChecking(false)}>{toCheck.map((item) => <Link key={item.id} to={`/admin/calendar?date=${date}`} className="cs-row border-b border-white/[0.1]"><span className="min-w-0 flex-1"><span className="cs-title">{item.reason}</span><span className="cs-sub">{item.text}</span></span><ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" /></Link>)}</ReadSheet>}
    </>
  );
}
