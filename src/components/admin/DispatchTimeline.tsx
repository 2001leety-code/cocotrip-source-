import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, AlertTriangle, User, Loader2 } from 'lucide-react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { concertVanDriverLines, concertVanName } from '@/lib/concertVanAdmin';
import { kstDatePlusDays } from '@/lib/bookingDateChange';
import { adminErrorText } from '@/lib/adminErrorText';
import { prettyProductLabel } from '@/lib/productLabel';
import { assignLanes, bookingRange, clockLabel, type ScheduleBooking } from '@/lib/dispatchSchedule';
import { dispatchLine, dispatchSettled, dispatchState } from '../../../api/_shared/dispatch-state.js';
import { isClosedBooking } from '../../../api/_shared/admin-cancelled.js';
import { useNow } from '@/hooks/useNow';
import { StaleNote } from '@/components/admin/StaleNote';
import { watchFresh, type LiveState } from '@/lib/watchFresh';
import { ShortDispatchDay } from '@/components/short/ShortDispatchDay';

export interface DispatchEntry {
  id: string;
  driver: string;
  vehicle: string;
  tourName: string;
  start: number;
  end: number;
  timeText: string;
  customer: string;
  pax: number;
  /** 수락하지 않았거나 수락한 뒤 예약이 바뀐 배차면 그 까닭. 확정된 배차처럼 보이지 않게 한다. */
  unsure: string;
  /** 이 기사가 그 시간에 갈 수 있다(수락했거나 답을 기다리는 중). 아니면 겹침으로 세지 않는다. */
  going: boolean;
  /** 시각이 안 적혀 보통 시간대로 그린 것 */ guessed?: boolean;
}

interface DriverDoc {
  chatId: string;
  name: string;
  vehicle: string;
  active?: boolean;
}

interface BookingDoc extends ScheduleBooking {
  payerName?: string;
  /** 2026-12-11: 예약자(폼) 여권 영문 이름 — 기사가 여권 이름을 본다(운영자 결정 d). */
  bookerName?: string;
  paxCount?: number;
  tourDate?: string;
  driver?: string;
  vehicleType?: string;
  status?: string;
  adminStatus?: string;
  dispatchStatus?: string;
  concertVan?: Record<string, string>;
}

function detectConflicts(entries: DispatchEntry[]) {
  const conflicts: Set<string> = new Set();
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (!a.going || !b.going) continue;
      const sameCar = a.vehicle === b.vehicle && a.vehicle !== '-';
      if ((sameCar || a.driver === b.driver) && a.start < b.end && b.start < a.end) {
        conflicts.add(a.id);
        conflicts.add(b.id);
      }
    }
  }
  return conflicts;
}

export default function DispatchTimeline({ short = false }: { short?: boolean }) {
  const now = useNow();
  const [dateOffset, setDateOffset] = useState(0);
  const [drivers, setDrivers] = useState<DriverDoc[]>([]);
  // 어느 날짜의 예약인지 함께 둔다. 날짜를 넘겼을 때 앞 날짜 막대가 새 날짜 아래에 남지 않게 한다.
  const [loaded, setLoaded] = useState<{ date: string; list: Array<BookingDoc & { id: string }>; error: string | null }>({ date: '', list: [], error: null });
  const [live, setLive] = useState<LiveState>('checking');
  const [driversError, setDriversError] = useState<string | null>(null);
  const [driversLoaded, setDriversLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 한국 날짜 기준 (UTC 로 자르면 아침 9시 전에 어제 배차가 보인다)
  const dateStr = kstDatePlusDays(dateOffset);
  const loading = loaded.date !== dateStr;
  const bookings = useMemo(() => (loaded.date === dateStr ? loaded.list : []), [loaded, dateStr]);
  const error = (loading ? null : loaded.error) || driversError;
  const changeDate = (step: number) => { setDateOffset((d) => d + step); setLoaded({ date: '', list: [], error: null }); setSelectedId(null); };

  // 기사 목록은 거의 안 바뀌므로 1회 fetch
  useEffect(() => {
    getDocs(collection(db, 'drivers'))
      .then((snap) => {
        const list: DriverDoc[] = [];
        snap.forEach((d) => {
          const data = d.data() as Omit<DriverDoc, 'chatId'>;
          list.push({ chatId: d.id, ...data });
        });
        setDrivers(list.filter((d) => d.active !== false));
        setDriversLoaded(true);
      })
      .catch((err) => {
        console.error('[DispatchTimeline] drivers load error:', err);
        setDriversError(adminErrorText(err));
      });
  }, []);

  // 선택 날짜의 예약 실시간 구독
  useEffect(() => {
    const q = query(collection(db, 'bookings'), where('tourDate', '==', dateStr));
    const unsub = watchFresh(
      q,
      (snap) => {
        const list: Array<BookingDoc & { id: string }> = [];
        snap.forEach((d) => list.push({ id: d.id, ...(d.data() as BookingDoc) }));
        setLoaded({ date: dateStr, list: list.filter((b) => !isClosedBooking(b)), error: null });
      },
      setLive,
      (err) => {
        console.error('[DispatchTimeline] bookings listen error:', err);
        setLoaded({ date: dateStr, list: [], error: adminErrorText(err) });
      },
    );
    return () => unsub();
  }, [dateStr]);

  const { rows, toCheck } = useMemo(() => {
    const toCheck: { id: string; reason: string; text: string }[] = [];
    const name = (b: BookingDoc) => concertVanName(b.productType) || prettyProductLabel(b.productType || '예약', 'ko');
    const customer = (b: BookingDoc) => b.bookerName || b.payerName || '-';
    // 한 예약에 까닭이 둘이면 한 줄에 같이 적는다. 두 줄이면 건수가 부풀어 보인다.
    const note = (b: BookingDoc & { id: string }, reason: string) => {
      const same = toCheck.find((item) => item.id === b.id);
      if (same) same.reason += ` · ${reason}`;
      else toCheck.push({ id: b.id, reason, text: `${name(b)} · ${customer(b)} ${b.paxCount || 0}명` });
    };
    const known = new Set(drivers.map((d) => d.name));
    for (const b of bookings) {
      const { driver, assigned } = dispatchState(b, now);
      // 기사 이름은 보내는 순간 적힌다. 수락이 없으면 막대가 있어도 배정된 것이 아니다.
      if (!driver || !dispatchSettled(b, now)) note(b, dispatchLine(b, now));
      if (!driver || !assigned) continue;
      if (driversError) note(b, `기사 ${driver}`);
      else if (driversLoaded && !known.has(driver)) note(b, `기사 목록에 없는 이름: ${driver}`);
    }
    const rows = drivers.map((d) => {
      // 거절했거나 모두에게 보낸 배차는 누구의 줄에도 그리지 않는다. 위의 '확인할 예약' 에만 나온다.
      const own = bookings.filter((b) => dispatchState(b, now).driver === d.name);
      const entries: DispatchEntry[] = [];
      for (const b of own) {
        const range = bookingRange(b);
        if (!range) { note(b, `픽업 시각 없음 · ${d.name}`); continue; }
        const { state, assigned } = dispatchState(b, now);
        entries.push({
          id: b.id,
          driver: d.name,
          vehicle: b.vehicleType || d.vehicle || '-',
          tourName: name(b),
          start: range.start,
          end: range.end,
          // 공연 전용 밴: "호텔 픽업: …" 또는 "공연 시작: …". 귀가만의 시각이 픽업으로 읽히지 않게.
          guessed: range.estimated,
          timeText: concertVanDriverLines(b)[0] || (range.estimated ? '시각 미정 (보통 시간대로 표시)' : `${clockLabel(range.start)} 픽업`),
          customer: customer(b),
          pax: b.paxCount || 0,
          unsure: dispatchSettled(b, now) ? '' : dispatchLine(b, now),
          going: assigned || state === 'waiting',
        });
      }
      const lanes = assignLanes(entries);
      return { key: d.chatId, driver: d.name, vehicle: d.vehicle, count: own.length, entries, lanes, laneCount: Math.max(1, ...lanes.map((lane) => lane + 1)) };
    });
    return { rows, toCheck };
  }, [drivers, bookings, driversLoaded, driversError, now]);

  const allEntries = useMemo(() => rows.flatMap((row) => row.entries), [rows]);
  const conflicts = useMemo(() => detectConflicts(allEntries), [allEntries]);
  const selected = allEntries.find((entry) => entry.id === selectedId) || null;
  // 새벽·심야 운행이 있으면 시간표를 그만큼 늘린다.
  const firstHour = Math.min(6, ...allEntries.map((entry) => Math.floor(entry.start)));
  const lastHour = Math.max(23, ...allEntries.map((entry) => Math.ceil(entry.end)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const position = (hour: number) => ((hour - firstHour) / (lastHour - firstHour)) * 100;

  if (short) return <ShortDispatchDay date={dateStr} offset={dateOffset} onMove={changeDate} loading={loading || !(driversLoaded || driversError)} live={live} error={error} noDrivers={driversLoaded && drivers.length === 0} toCheck={toCheck} rows={rows} conflicts={conflicts} hours={[firstHour, lastHour]} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 bg-[#181b22] border border-white/[0.08] rounded-xl p-2">
          <button onClick={() => changeDate(-1)} aria-label="전날" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded-lg transition-colors"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-semibold min-w-[100px] text-center flex items-center gap-1.5 justify-center">
            {dateStr}
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </span>
          <button onClick={() => changeDate(1)} aria-label="다음 날" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded-lg transition-colors"><ChevronRight className="w-4 h-4" /></button>
        </div>
        {conflicts.size > 0 && (
          <div className="flex items-center gap-2 text-red-400 text-sm font-medium bg-red-500/10 border border-red-500/20 px-3 py-1.5 rounded-lg">
            <AlertTriangle className="w-4 h-4" /> 시간이 겹친 예약 {conflicts.size}건
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      <StaleNote state={error ? 'failed' : live} hasOld={!loading} />

      {drivers.length === 0 && driversLoaded && (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-xl p-8 text-center text-gray-400 text-sm">
          등록된 기사가 없습니다.<br />
          텔레그램 관리자봇에서 <code className="bg-gray-800 px-1.5 py-0.5 rounded">/drivers</code> 입력해 등록 가이드를 확인하세요.
        </div>
      )}

      {toCheck.length > 0 && (
        <section aria-label="따로 확인할 예약" className="rounded-xl border border-amber-300/25 bg-amber-300/[0.06] px-3 py-2">
          <h3 className="text-sm font-semibold text-amber-100">확인할 예약 {toCheck.length}건</h3>
          <ul className="divide-y divide-white/[0.08]">
            {toCheck.map((item) => (
              <li key={item.id}>
                <Link to={`/admin/calendar?date=${dateStr}`} className="block min-h-[44px] py-2 text-[13px] leading-5 text-slate-200">
                  <span className="block font-semibold">{item.reason}</span>
                  <span className="block text-slate-300">{item.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {drivers.length > 0 && <div className="bg-[#181b22] border border-white/[0.08] overflow-x-auto rounded-xl [&>*]:min-w-[960px]">
        <div className="flex border-b border-white/[0.08]">
          <div className="sticky left-0 z-20 w-[112px] shrink-0 bg-[#181b22] p-3 text-xs text-gray-400 font-medium border-r border-white/[0.08]">기사 / 차량</div>
          <div className="flex-1 flex">
            {hours.map((h) => (
              <div key={h} className="flex-1 whitespace-nowrap text-center text-xs text-slate-400 py-2 border-r border-white/[0.06] bg-[#181b22]">
                {h}시
              </div>
            ))}
          </div>
        </div>

        {rows.map(({ key, driver, vehicle, count, entries, lanes, laneCount }) => (
          <div key={key} className="flex border-b border-white/[0.06]">
            <div className="sticky left-0 z-20 flex w-[112px] shrink-0 flex-col justify-center border-r border-white/[0.08] bg-[#181b22] p-3">
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-sm font-medium text-gray-200">{driver}</span>
              </div>
              {vehicle && vehicle !== '-' && (
                <span className="text-xs text-slate-400 mt-0.5 ml-5">{vehicle}</span>
              )}
            </div>
            <div className="flex-1 relative" style={{ height: `${laneCount * 48 + 8}px` }}>
              <div className="absolute inset-0 flex">
                {hours.map((h) => (
                  <div key={h} className="flex-1 border-r border-white/[0.04]" />
                ))}
              </div>
              {!loading && !loaded.error && count === 0 && <span className="absolute left-3 top-4 text-[13px] text-slate-400">배정 없음</span>}
              {entries.map((entry, index) => {
                const hasConflict = conflicts.has(entry.id);
                return (
                  <button
                    type="button"
                    key={entry.id}
                    onClick={() => setSelectedId(entry.id === selectedId ? null : entry.id)}
                    aria-pressed={entry.id === selectedId}
                    className={`absolute flex h-11 items-center gap-1 overflow-hidden rounded-md px-2 text-left text-xs font-medium text-white ${hasConflict ? 'bg-rose-700' : entry.unsure ? 'border border-dashed border-amber-300 bg-amber-900' : 'bg-emerald-700'} ${entry.id === selectedId ? 'ring-2 ring-white' : ''}`}
                    style={{ left: `${position(entry.start)}%`, width: `${position(entry.end) - position(entry.start)}%`, minWidth: '88px', top: `${lanes[index] * 48 + 6}px` }}
                  >
                    {hasConflict && <AlertTriangle className="h-3 w-3 shrink-0" aria-label="시간 겹침" />}
                    <span className="line-clamp-2 leading-4">{entry.tourName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>}

      {selected ? (
        <div role="status" className="rounded-xl border border-white/[0.12] bg-[#181b22] p-3 text-sm leading-6 text-slate-200">
          <p className="font-bold text-white">{selected.tourName}</p>
          <p>{selected.timeText}</p>
          <p>{selected.customer} {selected.pax}명 · {selected.vehicle}</p>
          {selected.unsure && <p className="font-semibold text-amber-200">{selected.unsure}</p>}
          {conflicts.has(selected.id) && <p className="font-semibold text-rose-200">같은 기사나 차량의 다른 예약과 시간이 겹칩니다.</p>}
          <Link to={`/admin/calendar?date=${dateStr}`} className="inline-flex min-h-[44px] items-center font-semibold text-violet-200">캘린더에서 열기</Link>
        </div>
      ) : allEntries.length > 0 ? (
        <p className="text-[13px] text-slate-400">막대를 누르면 손님과 시각이 보입니다.</p>
      ) : null}
    </div>
  );
}
