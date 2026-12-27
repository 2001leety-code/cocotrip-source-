// /admin/availability — 운영자가 투어별 가용성을 일자 단위로 관리.
// 토글 흐름: available (default, 빈 셀) → fully_booked → blackout → available
import { useCallback, useEffect, useRef, useState } from 'react';
import { TOURS } from '@/data/tours';
import { useAuth } from '@/hooks/useAuth';
import {
  fetchMonthAvailability,
  setAvailability,
  type AvailabilityEntry,
  type AvailabilityStatus,
} from '@/lib/tour-availability-store';
import { CheckCircle, XCircle, AlertTriangle } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { adminErrorText } from '@/lib/adminErrorText';
import { readConfirmed } from '@/lib/watchFresh';
import { ShortOpenDays } from '@/components/short/ShortOpenDays';
import { freeDone, freeJobs, isHeld, runJob, useJobsTurn } from '@/lib/jobs';
import { useKstToday, useShortView } from '@/lib/shortView';

const STATUS_CYCLE: AvailabilityStatus[] = ['available', 'fully_booked', 'blackout'];
const STATUS_COLOR: Record<AvailabilityStatus, { bg: string; color: string; border: string }> = {
  available:    { bg: 'rgba(255,255,255,0.03)', color: '#cbd5e1',  border: 'rgba(255,255,255,0.10)' },
  fully_booked: { bg: 'rgba(248,113,113,0.10)', color: '#FCA5A5',  border: 'rgba(248,113,113,0.35)' },
  blackout:     { bg: 'rgba(255,200,80,0.10)',  color: '#FFD250',  border: 'rgba(255,200,80,0.30)' },
};

const STATUS_LABEL: Record<AvailabilityStatus, string> = {
  available: '가능',
  fully_booked: '만석',
  blackout: '휴업',
};

function pad(n: number) { return String(n).padStart(2, '0'); }
function isoDay(year: number, month: number, day: number) { return `${year}-${pad(month + 1)}-${pad(day)}`; }
function daysInMonth(year: number, month: number) { return new Date(year, month + 1, 0).getDate(); }

export default function AdminTourAvailability() {
  const { user } = useAuth();
  const short = useShortView();
  const kstToday = useKstToday();
  const [tourId, setTourId] = useState<string>(TOURS[0]?.id || '');
  const [year, setYear] = useState<number>(() => Number(kstToday.slice(0, 4)));
  const [month, setMonth] = useState<number>(() => Number(kstToday.slice(5, 7)) - 1);
  // 어느 투어의 어느 달을 읽은 것인지 함께 둔다. 읽지 못했거나 읽는 중인 달을 '가능' 으로 보이지 않게 한다.
  const [loaded, setLoaded] = useState<{ key: string; days: Map<string, AvailabilityEntry> }>({ key: '', days: new Map() });
  const [failedKey, setFailedKey] = useState('');
  const [saveError, setSaveError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<string>('');
  // 답을 못 받은 저장은 나중에라도 끝날 수 있다. 끝날 때까지 그날을 모르는 날로 두고, 끝나면 다시 읽는다(화면을 나갔다 와도 그대로).
  const jobsTurn = useJobsTurn();
  const dayJob = (date: string) => `day:${tourId}:${date}`;

  const yearMonth = `${year}-${pad(month + 1)}`;
  const total = daysInMonth(year, month);

  const key = `${tourId}:${yearMonth}`;
  const keyNow = useRef(key);
  useEffect(() => { keyNow.current = key; }, [key]);
  const known = loaded.key === key;
  const failed = !known && failedKey === key;
  const data = known ? loaded.days : null;

  // 달력 읽기의 차례. 여러 곳에서 읽으므로, 먼저 시작한 읽기의 늦은 답은 어디서 왔든 버린다.
  const reads = useRef(new Map<string, { started: number; shown: number }>());
  /** 차례는 투어와 달마다 따로 센다. 12월 저장이 끝났다고 1월 읽기까지 옛것으로 만들지 않는다. */
  const turnsOf = (which: string) => { const old = reads.current.get(which); if (old) return old; const fresh = { started: 0, shown: 0 }; reads.current.set(which, fresh); return fresh; };
  const readMonth = useCallback(() => {
    const mine = turnsOf(key).started += 1;
    const from = Date.now();
    return fetchMonthAvailability(tourId, yearMonth, readConfirmed).then((days) => ({ days, mine, from }));
  }, [tourId, yearMonth, key]);
  /** 읽은 달을 달력에 넣는다. 더 새로운 것이 이미 보이면 넣지 않는다. */
  const showMonth = useCallback(({ days, mine, from }: { days: Map<string, AvailabilityEntry>; mine: number; from: number }) => {
    const turns = turnsOf(key);
    if (mine < turns.shown) return;
    turns.shown = mine;
    setLoaded({ key, days });
    if (short) { freeJobs(`day:${key}`, from); freeDone(`day:${key}`, from); }
  }, [key, short]);

  useEffect(() => {
    if (!tourId) return;
    let active = true;
    const mine = turnsOf(key).started + 1;
    readMonth().then((got) => { if (active) showMonth(got); })
      .catch((err) => { console.error('[AdminTourAvailability] load failed:', err); if (!active || turnsOf(key).shown > mine) return; // 그 뒤에 읽거나 저장한 것이 이미 보인다
        // 앞서 읽은 달력을 지금 것처럼 두지 않는다. 그사이 막은 날을 열린 날로 볼 수 있다.
        turnsOf(key).shown = mine; // 이보다 먼저 시작한 읽기가 뒤늦게 돼도 넣지 않는다
        setLoaded((now) => (now.key === key ? { key: '', days: new Map() } : now)); setFailedKey(key); });
    return () => { active = false; };
  }, [tourId, key, readMonth, showMonth, reloadKey, jobsTurn]);

  async function cycleStatus(date: string) {
    if (!data || !user) return;
    const current = data.get(date)?.status || 'available';
    const idx = STATUS_CYCLE.indexOf(current);
    await setStatus(date, STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length]);
  }

  /** 그날을 고른 상태로 바꾼다. 못 바꾸면 까닭을 돌려준다. */
  async function setStatus(date: string, next: AvailabilityStatus): Promise<string> {
    if (!data || !user) return '아직 읽지 못해 바꿀 수 없어요.';
    setBusy(date);
    setSaveError('');
    try {
      const change = () => setAvailability(tourId, date, next, () => user.getIdToken(), data.get(date));
      const saving = !short ? change() : runJob(dayJob(date), () => change().then(() => ({ ok: true }), (err) => {
        const why = adminErrorText(err, '다시 눌러 주세요.');
        // 서버가 까닭을 말한 것만 안 된 것이다. 연결이 끊긴 것은 저장됐는지 모른다.
        return { ok: false, unsure: err instanceof TypeError || /HTTP (408|5\d\d)/.test(String(err?.message)) || /unavailable|deadline|aborted|cancelled|internal|unknown/.test(String(err?.code)), error: why };
      }), true).then((did) => { if (!did || !did.ok) throw new Error(did && !did.unsure ? did.error : '저장됐는지 답을 못 받았어요.'); });
      // 연결이 끊기면 Firestore 는 실패라고 하지 않고 끝없이 기다린다. 짧은 화면은 20초 뒤 모르는 것으로 본다.
      await (short ? Promise.race([saving, new Promise<never>((_, no) => { window.setTimeout(() => no(new Error('저장됐는지 답을 못 받았어요.')), 20_000); })]) : saving);
      // 저장한 것은 바로 보이고, 다시 읽기만 실패했을 때 저장 실패로 읽히지 않게 따로 한다.
      const turns = turnsOf(key);
      turns.shown = turns.started += 1; // 저장이 끝나기 전에 시작한 이 달의 읽기는 이제 옛것이다
      setLoaded((now) => (now.key === key ? { key, days: new Map(now.days).set(date, { ...now.days.get(date), tourId, date, status: next, updatedAt: undefined }) } : now));
      // 다시 읽어 저장된 시각까지 받은 뒤에 버튼을 푼다. 그 시각이 없으면 서버가 다시 열어 주지 않는다. 짧은 화면은 못 읽었으면 그날을 잠가 둔다.
      const asked = turns.started + 1;
      await readMonth().then((got) => { if (keyNow.current === key) showMonth(got); }).catch(() => { turns.shown = Math.max(turns.shown, asked); if (keyNow.current === key) setFailedKey(key); }); // 그사이 다른 달에 갔다 왔으면 읽은 것이 없다. 못 읽었다고 말한다
      return '';
    } catch (err) {
      console.error('[AdminTourAvailability] save failed:', err);
      // 저장됐는데 답만 끊겼을 수 있다. 앞서 읽은 상태를 '가능'으로 보이지 않게 이 달을 모르는 것으로 돌리고 다시 읽는다.
      if (short) { setFailedKey(''); setLoaded({ key: '', days: new Map() }); }
      setReloadKey((n) => n + 1); // 다른 곳에서 바뀌었을 수 있으니 지금 상태를 다시 읽어 보인다
      const why = `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일${short && /못 받았어요/.test(String((err as Error)?.message)) ? ':' : '을 바꾸지 못했습니다.'} ${adminErrorText(err, '다시 눌러 주세요.')}`;
      setSaveError(why);
      return why;
    } finally {
      setBusy('');
    }
  }

  if (short) {
    const move = (step: number) => { const to = new Date(year, month + step, 1); setYear(to.getFullYear()); setMonth(to.getMonth()); };
    return <ShortOpenDays tours={TOURS.map((t) => ({ id: t.id, name: t.title.ko }))} tour={tourId} onTour={setTourId} year={year} month={month} onMove={move} today={kstToday} statusOf={(date) => data?.get(date)?.status || 'available'} heldOf={(date) => busy !== date && isHeld(dayJob(date))} known={known} failed={failed} onRetry={() => { setFailedKey(''); setReloadKey((n) => n + 1); }} onSave={setStatus} />;
  }

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="투어 가능한 날" />
      <div className="mx-auto max-w-5xl px-4 py-4">
        <p className="mb-4 text-[13px] text-slate-400">날짜를 누르면 가능, 만석, 휴업 순서로 바뀝니다.</p>

        {/* 컨트롤 */}
        <div className="flex flex-wrap items-center gap-2 mb-5">
          <select
            value={tourId}
            onChange={(e) => setTourId(e.target.value)}
            aria-label="투어" className="min-h-[44px] w-full rounded-xl px-3 text-[15px] font-semibold sm:w-auto"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: 'white' }}
          >
            {TOURS.map(t => (
              <option key={t.id} value={t.id}>
                {t.title.ko}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              const m = month - 1;
              if (m < 0) { setMonth(11); setYear(year - 1); } else { setMonth(m); }
            }}
            className="min-h-[44px] min-w-[44px] rounded-xl px-3 text-[15px]"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: 'white' }}
          >
            ←
          </button>
          <span className="text-[14px] font-bold text-white tabular-nums">
            {year}년 {month + 1}월
          </span>
          <button
            type="button"
            onClick={() => {
              const m = month + 1;
              if (m > 11) { setMonth(0); setYear(year + 1); } else { setMonth(m); }
            }}
            className="min-h-[44px] min-w-[44px] rounded-xl px-3 text-[15px]"
            style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: 'white' }}
          >
            →
          </button>

          {/* 범례 */}
          <div className="ml-auto flex gap-2 text-xs">
            {STATUS_CYCLE.map(s => {
              const c = STATUS_COLOR[s];
              return (
                <span key={s} className="px-2 py-1 rounded-full font-semibold" style={{ background: c.bg, color: c.color, border: `1px solid ${c.border}` }}>
                  {STATUS_LABEL[s]}
                </span>
              );
            })}
          </div>
        </div>

        {saveError && <p role="alert" className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-[13px] leading-5 text-rose-200">{saveError}</p>}
        {failed && (
          <div role="alert" className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-[13px] leading-5 text-rose-200">
            이 달을 불러오지 못해 어느 날이 막혀 있는지 알 수 없습니다.
            <button type="button" onClick={() => { setFailedKey(''); setReloadKey((n) => n + 1); }} className="mt-2 block min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100">다시 불러오기</button>
          </div>
        )}
        {!known && !failed && <p role="status" className="mb-3 text-[13px] text-slate-400">불러오는 중...</p>}

        {/* 캘린더 그리드 7열 */}
        <div className="grid grid-cols-7 gap-1.5">
          {['일', '월', '화', '수', '목', '금', '토'].map(d => (
            <div key={d} className="text-xs font-bold text-white/55 text-center py-1">{d}</div>
          ))}
          {/* 첫째 날의 요일만큼 빈 셀 */}
          {Array.from({ length: new Date(year, month, 1).getDay() }, (_, i) => (
            <div key={`empty-${i}`} />
          ))}
          {Array.from({ length: total }, (_, i) => {
            const day = i + 1;
            const date = isoDay(year, month, day);
            const status = data?.get(date)?.status || 'available';
            const c = STATUS_COLOR[status];
            const isBusy = busy === date;
            return (
              <button
                key={date}
                type="button"
                onClick={() => cycleStatus(date)}
                disabled={isBusy || !known}
                className="rounded-lg p-2 text-left transition-opacity"
                style={{
                  background: c.bg,
                  border: `1px solid ${c.border}`,
                  opacity: isBusy || !known ? 0.4 : 1,
                  minHeight: 60,
                }}
              >
                <div className="flex items-baseline justify-between">
                  <span className="text-[12px] font-black text-white">{day}</span>
                  {known && status === 'available' && <CheckCircle className="w-3 h-3" style={{ color: c.color }} />}
                  {status === 'fully_booked' && <XCircle className="w-3 h-3" style={{ color: c.color }} />}
                  {status === 'blackout' && <AlertTriangle className="w-3 h-3" style={{ color: c.color }} />}
                </div>
                <div className="text-xs mt-1 truncate" style={{ color: c.color }}>
                  {known ? STATUS_LABEL[status] : '모름'}
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-white/55 mt-4">
          아무 표시도 안 한 날은 예약을 받습니다.
        </p>
      </div>
    </div>
  );
}
