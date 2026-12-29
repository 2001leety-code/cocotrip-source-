import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AvailabilityStatus } from '@/lib/tour-availability-store';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AgainButton } from '@/components/admin/AgainButton';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { DONE_MS } from '@/lib/openedRow';
import { ShortWarn, When } from '@/components/short/ShortParts';

const NAME: Record<AvailabilityStatus, { word: string; means: string }> = {
  available: { word: '가능', means: '손님이 이날 예약할 수 있어요.' }, fully_booked: { word: '만석', means: '손님께 자리가 다 찼다고 보여요. 새 예약을 안 받아요.' }, blackout: { word: '쉬는 날', means: '손님께 안 하는 날로 보여요. 새 예약을 안 받아요.' },
};
const ORDER: AvailabilityStatus[] = ['available', 'fully_booked', 'blackout'];
const WEEKDAYS = '일월화수목금토';

/** 투어 가능한 날: 막은 날만 종이로 보이는 달력. 날을 누르면 셋 가운데 고르고, 저장해야 바뀐다. */
export function ShortOpenDays({ tours, tour, onTour, year, month, onMove, today, statusOf, heldOf = () => false, known, failed, onRetry, onSave }: {
  tours: { id: string; name: string }[]; tour: string; onTour: (id: string) => void; year: number; month: number; onMove: (step: number) => void; today: string;
  statusOf: (date: string) => AvailabilityStatus; /** 바꾸다 답을 못 받은 날. 결과를 알 때까지 모르는 날이다 */ heldOf?: (date: string) => boolean; known: boolean; failed: boolean; onRetry: () => void;
  /** 바꾸지 못하면 까닭을 돌려준다 */ onSave: (date: string, next: AvailabilityStatus) => Promise<string>;
}) {
  const [open, setOpen] = useState<{ date: string; tour: string } | null>(null);
  const [next, setNext] = useState<AvailabilityStatus>('available');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [stamp, setStamp] = useState('');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const iso = (day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const total = new Date(year, month + 1, 0).getDate();
  const first = new Date(year, month, 1).getDay();
  const days = Array.from({ length: total }, (_, i) => iso(i + 1));
  const shut = known ? days.filter((date) => !heldOf(date) && statusOf(date) !== 'available').length : null;
  /** 저장 결과를 모르는 날. 있으면 이 달 전체를 두고 "모든 날에 받아요"라고 하지 않는다. */
  const unknown = known ? days.filter(heldOf).length : 0;
  const close = () => { if (!busy) { window.clearTimeout(timer.current); setOpen(null); setStamp(''); setProblem(''); } };
  /** 저장하기 직전의 상태. 새로 읽으면 바뀐다. */
  const was = open ? statusOf(open.date) : null;
  const held = open ? heldOf(open.date) : false;
  const save = async () => {
    if (!open || busy || !known || held || open.tour !== tour) return;
    const { date } = open;
    setBusy(true);
    setProblem('');
    const bad = await onSave(date, next);
    setBusy(false);
    if (bad) { setProblem(bad); return; }
    setStamp(NAME[next].word);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setOpen(null); setStamp(''); }, DONE_MS);
  };
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="투어 가능한 날" />
      <main className="cs-main">
        <div className="cs-bar border-b border-white/[0.13]"><select aria-label="투어" className="cs-pickbox min-w-0 flex-1" value={tour} onChange={(event) => onTour(event.target.value)}>{tours.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
        {failed && <ShortWarn onRetry={onRetry}>이 달을 못 읽었어요. 어느 날이 막혔는지 몰라요.</ShortWarn>}
        <div className="cs-turn justify-between">
          <button type="button" aria-label="앞 달" onClick={() => onMove(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
          <h2 className="text-[18px] font-extrabold text-white">{year}년 {month + 1}월</h2>
          <button type="button" aria-label="다음 달" onClick={() => onMove(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        <div className="cs-month" aria-busy={!known && !failed}>
          {[...WEEKDAYS].map((day) => <span key={day} className="cs-weekday">{day}</span>)}
          {Array.from({ length: first }, (_, i) => <span key={`none-${i}`} />)}
          {days.map((date, i) => {
            const status = statusOf(date);
            const sure = known && !heldOf(date);
            return (
              <button key={date} type="button" disabled={!sure} className={`cs-date ${sure && status !== 'available' ? (status === 'blackout' ? 'is-rest' : 'is-full') : ''} ${date === today ? 'is-today' : date < today ? 'is-gone' : ''}`} aria-haspopup="dialog"
                aria-label={`${month + 1}월 ${i + 1}일 ${sure ? NAME[status].word : '모름'}`} onClick={() => { window.clearTimeout(timer.current); setNext(status); setProblem(''); setStamp(''); setOpen({ date, tour }); }}>
                <b>{i + 1}</b>{!sure ? <i>?</i> : status !== 'available' && <i>{status === 'blackout' ? '쉼' : '만석'}</i>}
              </button>
            );
          })}
        </div>
        <div className="cs-bar border-t border-white/[0.09]"><span className="cg-label">{unknown ? `다시 읽어야 할 날이 ${unknown}일 있어요.${shut ? ` 막은 날은 ${shut}일.` : ''}` : known ? (shut ? `막은 날 ${shut}일. 나머지는 예약을 받아요.` : '막은 날이 없어요. 모든 날에 예약을 받아요.') : failed ? '못 읽었어요.' : '서버에 확인하는 중이에요.'}</span>{unknown > 0 && <button type="button" className="min-h-[44px] shrink-0 text-[14px] font-semibold text-violet-200" onClick={onRetry}>다시 읽기</button>}</div>
      </main>
      {open && (
        <Sheet title="이날 예약을 받을까요?" onClose={close}>
          <h2 className="cs-ask">{Number(open.date.slice(5, 7))}월 {Number(open.date.slice(8))}일, 예약을 받을까요?</h2>
          <p className="cg-why mt-1">{open.date.slice(0, 4)}년, {tours.find((item) => item.id === open.tour)?.name}</p>
          <div className={`cs-paper flex items-center gap-3 ${stamp ? 'is-done min-h-[96px]' : ''}`}><When text={`${Number(open.date.slice(5, 7))}/${Number(open.date.slice(8))}\n${WEEKDAYS[new Date(`${open.date}T00:00:00Z`).getUTCDay()]}요일`} /><p className="text-[15px] font-semibold leading-6">{NAME[next].means}</p>{stamp && <Stamp text={stamp} tone={next === 'available' ? 'done' : 'back'} />}</div>
          {!stamp && <div className="cs-choice" role="group" aria-label="이날 상태">{ORDER.map((key) => <button key={key} type="button" disabled={busy} aria-pressed={next === key} onClick={() => setNext(key)}>{NAME[key].word}</button>)}</div>}
          {problem && (
            <div role="alert" className="cs-warns">
              <p>{problem}</p>
              <p>{held ? '저장이 아직 끝나지 않았을 수 있어 이날만 잠가 뒀어요. 결과를 알게 되면 달력이 바뀌어요. 1분 뒤에 다시 읽어 봐 주세요.' : known && was ? `이날을 새로 읽었어요. 지금은 '${NAME[was].word}'이에요.` : failed ? '지금 막혔는지 열렸는지 몰라요. 다시 읽을 때까지 잠가 둬요.' : '지금 상태를 새로 읽고 있어요.'}</p>
              {(failed || held) && <AgainButton className="cs-link" onClick={onRetry} />}
            </div>
          )}
          <div className="cs-acts"><button type="button" className="cg-button" disabled={busy} onClick={close}>닫기</button>{!stamp && <GoButton className="flex-[1.7]" disabled={busy || next === was || !known || held} busy={busy} busyText="바꾸는 중" onClick={() => { void save(); }}>이대로 바꾸기</GoButton>}</div>
        </Sheet>
      )}
    </div>
  );
}
