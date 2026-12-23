// /admin/availability — 운영자가 투어별 가용성을 일자 단위로 관리.
// 토글 흐름: available (default, 빈 셀) → fully_booked → blackout → available
import { useCallback, useEffect, useState } from 'react';
import { TOURS } from '@/data/tours';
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
  const today = new Date();
  const [tourId, setTourId] = useState<string>(TOURS[0]?.id || '');
  const [year, setYear] = useState<number>(today.getFullYear());
  const [month, setMonth] = useState<number>(today.getMonth());
  // 어느 투어의 어느 달을 읽은 것인지 함께 둔다. 읽지 못했거나 읽는 중인 달을 '가능' 으로 보이지 않게 한다.
  const [loaded, setLoaded] = useState<{ key: string; days: Map<string, AvailabilityEntry> }>({ key: '', days: new Map() });
  const [failedKey, setFailedKey] = useState('');
  const [saveError, setSaveError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<string>('');

  const yearMonth = `${year}-${pad(month + 1)}`;
  const total = daysInMonth(year, month);

  const key = `${tourId}:${yearMonth}`;
  const known = loaded.key === key;
  const failed = !known && failedKey === key;
  const data = known ? loaded.days : null;

  const loadMonth = useCallback(() => {
    return fetchMonthAvailability(tourId, yearMonth, readConfirmed);
  }, [tourId, yearMonth]);

  useEffect(() => {
    if (!tourId) return;
    let active = true;
    loadMonth().then(map => { if (active) setLoaded({ key, days: map }); })
      .catch((err) => { console.error('[AdminTourAvailability] load failed:', err); if (active) setFailedKey(key); });
    return () => { active = false; };
  }, [tourId, key, loadMonth, reloadKey]);

  async function cycleStatus(date: string) {
    if (!data) return;
    const current = data.get(date)?.status || 'available';
    const idx = STATUS_CYCLE.indexOf(current);
    const next = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
    // '가능' 은 그날 기록을 지우는 것으로 저장한다. 시간대별로 받은 자리 수도 같은 기록에 있어 함께 지워진다.
    const taken = Object.values(data.get(date)?.slot_bookings || {}).reduce((sum, count) => sum + (Number(count) || 0), 0);
    if (next === 'available' && taken > 0 && !confirm(`이 날은 이미 ${taken}자리를 받았습니다. '가능'으로 되돌리면 받은 자리 수가 지워져 정원보다 많이 받을 수 있습니다. 그래도 되돌릴까요?`)) return;
    setBusy(date);
    setSaveError('');
    try {
      await setAvailability(tourId, date, next);
      // 저장한 것은 바로 보이고, 다시 읽기만 실패했을 때 저장 실패로 읽히지 않게 따로 한다.
      setLoaded((now) => (now.key === key ? { key, days: new Map(now.days).set(date, { ...now.days.get(date), tourId, date, status: next }) } : now));
      loadMonth().then((days) => setLoaded((now) => (now.key === key ? { key, days } : now))).catch(() => undefined);
    } catch (err) {
      console.error('[AdminTourAvailability] save failed:', err);
      setSaveError(`${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일을 바꾸지 못했습니다. ${adminErrorText(err, '다시 눌러 주세요.')}`);
    } finally {
      setBusy('');
    }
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
