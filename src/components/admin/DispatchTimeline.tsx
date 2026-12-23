import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, AlertTriangle, User, Loader2 } from 'lucide-react';
import { collection, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { concertVanDriverLines, concertVanName } from '@/lib/concertVanAdmin';
import { kstDatePlusDays } from '@/lib/bookingDateChange';
import { adminErrorText } from '@/lib/adminErrorText';
import { prettyProductLabel } from '@/lib/productLabel';
import { assignLanes, bookingRange, clockLabel, type ScheduleBooking } from '@/lib/dispatchSchedule';
import { StaleNote } from '@/components/admin/StaleNote';
import { joinLive, readConfirmed, watchFresh, type LiveState } from '@/lib/watchFresh';
import { assignedDriver, bookingState, dispatchProgress } from '../../../api/_shared/booking-state.js';

interface DispatchEntry {
  id: string;
  /** 예약의 투어 날짜. 자정을 넘기는 운행은 고른 날짜와 다를 수 있다. */
  date: string;
  /** 이름이 같은 기사가 있어 이름 대신 등록 번호로 가른다. */
  driverId: string;
  driver: string;
  vehicle: string;
  tourName: string;
  start: number;
  end: number;
  timeText: string;
  customer: string;
  pax: number;
}

interface DriverDoc {
  chatId: string;
  name: string;
  vehicle: string;
  active?: boolean;
}

interface BookingDoc extends ScheduleBooking {
  createdBy?: string;
  paymentMethod?: string;
  payerName?: string;
  /** 2026-12-11: 예약자(폼) 여권 영문 이름 — 기사가 여권 이름을 본다(운영자 결정 d). */
  bookerName?: string;
  paxCount?: number;
  tourDate?: string;
  driver?: string;
  driverName?: string;
  driverChatId?: number | string;
  dispatchStatus?: string;
  dispatchedBy?: string;
  dispatchedAt?: unknown;
  acceptedAt?: unknown;
  driverVehicle?: string;
  vehicleType?: string;
  status?: string;
  adminStatus?: string;
  concertVan?: Record<string, string>;
}

function conflictText(other: DispatchEntry | undefined, selected: DispatchEntry): string {
  if (!other) return '';
  const who = other.driverId === selected.driverId ? '같은 기사' : '같은 차량';
  return `${who}의 다른 예약과 시간이 겹칩니다: ${other.tourName} · ${other.timeText} (${other.customer})`;
}

function detectConflicts(entries: DispatchEntry[]) {
  const conflicts = new Map<string, DispatchEntry[]>();
  const add = (entry: DispatchEntry, other: DispatchEntry) => conflicts.set(entry.id, [...(conflicts.get(entry.id) || []), other]);
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      const sameCar = a.vehicle === b.vehicle && a.vehicle !== '-';
      if ((sameCar || a.driverId === b.driverId) && a.start < b.end && b.start < a.end) {
        add(a, b);
        add(b, a);
      }
    }
  }
  return conflicts;
}

export default function DispatchTimeline() {
  const [dateOffset, setDateOffset] = useState(0);
  const [drivers, setDrivers] = useState<DriverDoc[]>([]);
  // 어느 날짜의 예약인지 함께 둔다. 날짜를 넘겼을 때 앞 날짜 막대가 새 날짜 아래에 남지 않게 한다.
  const [loaded, setLoaded] = useState<{ date: string; list: Array<BookingDoc & { id: string }>; error: string | null }>({ date: '', list: [], error: null });
  const [bookingsLive, setBookingsLive] = useState<LiveState>('checking');
  const [driversError, setDriversError] = useState<string | null>(null);
  const [driversLoaded, setDriversLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 한국 날짜 기준 (UTC 로 자르면 아침 9시 전에 어제 배차가 보인다)
  const dateStr = kstDatePlusDays(dateOffset);
  const loading = loaded.date !== dateStr;
  // 전날 밤에 시작해 자정을 넘기는 운행, 다음 날 새벽 첫 운행과의 겹침까지 보려고 앞뒤 하루를 함께 읽는다.
  const [prevDate, nextDate] = [kstDatePlusDays(dateOffset - 1), kstDatePlusDays(dateOffset + 1)];
  const bookings = useMemo(() => (loaded.date === dateStr ? loaded.list : []), [loaded, dateStr]);
  const error = (loading ? null : loaded.error) || driversError;
  const changeDate = (step: number) => { setDateOffset((d) => d + step); setLoaded({ date: '', list: [], error: null }); setBookingsLive('checking'); setSelectedId(null); };

  // 기사 목록은 거의 안 바뀌므로 1회 fetch
  useEffect(() => {
    readConfirmed(collection(db, 'drivers'))
      .then((snap) => {
        const list: DriverDoc[] = [];
        snap.forEach((d) => {
          const data = d.data() as Omit<DriverDoc, 'chatId'>;
          list.push({ ...data, chatId: d.id });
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
    const q = query(collection(db, 'bookings'), where('tourDate', 'in', [prevDate, dateStr, nextDate]));
    const unsub = watchFresh(
      q,
      (snap) => {
        const list: Array<BookingDoc & { id: string }> = [];
        snap.forEach((d) => list.push({ id: d.id, ...(d.data() as BookingDoc) }));
        setLoaded({ date: dateStr, list: list.filter((b) => bookingState(b).status !== 'cancelled' || Boolean(bookingState(b).check)), error: null });
      },
      setBookingsLive,
      (err) => {
        console.error('[DispatchTimeline] bookings listen error:', err);
        setLoaded({ date: dateStr, list: [], error: adminErrorText(err) });
      },
    );
    return () => unsub();
  }, [dateStr, prevDate, nextDate]);

  const live = joinLive(bookingsLive, driversError ? 'failed' : driversLoaded ? 'live' : 'checking');

  const { rows, toCheck } = useMemo(() => {
    const toCheck: { id: string; date: string; reason: string; text: string }[] = [];
    const name = (b: BookingDoc) => concertVanName(b.productType) || prettyProductLabel(b.productType || '예약', 'ko');
    const customer = (b: BookingDoc) => b.bookerName || b.payerName || '-';
    const dayShift = (b: BookingDoc) => (b.tourDate === prevDate ? -24 : b.tourDate === nextDate ? 24 : 0);
    const dayName = (b: BookingDoc) => (b.tourDate === prevDate ? '전날 ' : b.tourDate === nextDate ? '다음 날 ' : '');
    const note = (b: BookingDoc & { id: string }, reason: string) => toCheck.push({ id: b.id, date: b.tourDate || dateStr, reason: dayName(b) + reason, text: `${name(b)} · ${customer(b)} ${b.paxCount || 0}명` });
    // 고른 날짜에 걸치는 운행. 전날 밤에 떠나 오늘 새벽에 끝나는 예약의 경고도 오늘 보여야 한다.
    const touchesDay = (b: BookingDoc) => {
      if (b.tourDate === dateStr) return true;
      const range = bookingRange(b);
      return Boolean(range) && range!.start + dayShift(b) < 24 && range!.end + dayShift(b) > 0;
    };
    const sameName = (b: BookingDoc) => { const { name } = assignedDriver(b); return name ? drivers.filter((d) => d.name === name) : []; };
    const driverOf = (b: BookingDoc) => {
      const { chatId } = assignedDriver(b);
      const byId = chatId && drivers.find((d) => d.chatId === chatId);
      // 등록 번호 없이 이름만 있고 그 이름이 둘이면 누구인지 알 수 없다. 앞사람 줄에 넣지 않는다.
      return byId || (sameName(b).length === 1 ? sameName(b)[0] : undefined);
    };
    for (const b of bookings) {
      if (!touchesDay(b)) continue;
      const { check, canDispatch } = bookingState(b);
      const assigned = assignedDriver(b).name || assignedDriver(b).chatId;
      if (check === 'calendar') note(b, '취소 처리 확인 필요 (달력에서만 취소)');
      else if (check === 'refund') note(b, '환불·취소 확인 필요');
      else if (!canDispatch) note(b, '입금 확인 전');
      if (assigned && driversError) note(b, `기사 ${assigned}`);
      else if (assigned && driversLoaded && !driverOf(b)) note(b, sameName(b).length > 1 ? `이름이 같은 기사가 ${sameName(b).length}명: ${assigned}` : assignedDriver(b).name ? `기사 목록에 없는 이름: ${assigned}` : `기사 목록에 없는 번호: ${assigned}`);
      else if (!assigned && canDispatch) note(b, '기사 미배정');
      const progress = canDispatch ? dispatchProgress(b) : 'none';
      if (progress === 'failed') note(b, `기사에게 보내지 못함 · ${assigned}`);
      else if (progress === 'rejected') note(b, `기사가 거절함${assigned ? ` · ${assigned}` : ''}`);
    }
    const rows = drivers.map((d) => {
      const own = bookings.filter((b) => driverOf(b) === d);
      const entries: DispatchEntry[] = [];
      for (const b of own) {
        const range = bookingRange(b);
        if (!range) { if (b.tourDate === dateStr) note(b, `픽업 시각 없음 · ${d.name}`); continue; }
        entries.push({
          id: b.id,
          date: b.tourDate || dateStr,
          driverId: d.chatId,
          driver: d.name,
          vehicle: assignedDriver(b).vehicle || d.vehicle || '-',
          tourName: name(b),
          start: range.start + dayShift(b),
          end: range.end + dayShift(b),
          // 공연 전용 밴: "호텔 픽업: …" 또는 "공연 시작: …". 귀가만의 시각이 픽업으로 읽히지 않게.
          timeText: dayName(b) + (concertVanDriverLines(b)[0] || (range.estimated ? '시각 미정 (보통 시간대로 표시)' : `${clockLabel(range.start)} 픽업`)),
          customer: customer(b),
          pax: b.paxCount || 0,
        });
      }
      // 고른 날짜에 걸치는 운행만 그린다. 겹침은 앞뒤 하루까지 모두 놓고 본다.
      const shown = entries.filter((entry) => entry.date === dateStr || (entry.start < 24 && entry.end > 0));
      const lanes = assignLanes(shown);
      return { key: d.chatId, driver: d.name, vehicle: d.vehicle, count: own.filter((b) => b.tourDate === dateStr).length + shown.filter((entry) => entry.date !== dateStr).length, all: entries, entries: shown, lanes, laneCount: Math.max(1, ...lanes.map((lane) => lane + 1)) };
    });
    return { rows, toCheck };
  }, [drivers, bookings, driversLoaded, driversError, dateStr, prevDate, nextDate]);

  const allEntries = useMemo(() => rows.flatMap((row) => row.entries), [rows]);
  const conflicts = useMemo(() => detectConflicts(rows.flatMap((row) => row.all)), [rows]);
  const conflictCount = allEntries.filter((entry) => conflicts.has(entry.id)).length;
  const selected = allEntries.find((entry) => entry.id === selectedId) || null;
  // 새벽·심야 운행이 있으면 시간표를 그만큼 늘린다.
  const firstHour = Math.min(6, ...allEntries.map((entry) => Math.max(0, Math.floor(entry.start))));
  const lastHour = Math.max(23, ...allEntries.map((entry) => Math.min(24, Math.ceil(entry.end))));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const position = (hour: number) => ((Math.min(lastHour, Math.max(firstHour, hour)) - firstHour) / (lastHour - firstHour)) * 100;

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
        {conflictCount > 0 && (
          <div className="flex items-center gap-2 text-red-400 text-sm font-medium bg-red-500/10 border border-red-500/20 px-3 py-1.5 rounded-lg">
            <AlertTriangle className="w-4 h-4" /> 시간이 겹친 예약 {conflictCount}건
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
          <h3 className="text-sm font-semibold text-amber-100">따로 확인할 예약 {toCheck.length}건</h3>
          <ul className="divide-y divide-white/[0.08]">
            {toCheck.map((item) => (
              <li key={`${item.id}:${item.reason}`}>
                <Link to={`/admin/calendar?date=${item.date}`} className="block min-h-[44px] py-2 text-[13px] leading-5 text-slate-200">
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
              {count === 0 && !loaded.error && <span className="absolute left-3 top-4 text-[13px] text-slate-400">{bookingsLive === 'live' ? '배정 없음' : '배정 확인 중'}</span>}
              {entries.map((entry, index) => {
                const hasConflict = conflicts.has(entry.id);
                return (
                  <button
                    type="button"
                    key={entry.id}
                    onClick={() => setSelectedId(entry.id === selectedId ? null : entry.id)}
                    aria-pressed={entry.id === selectedId}
                    className={`absolute flex h-11 items-center gap-1 overflow-hidden rounded-md px-2 text-left text-xs font-medium text-white ${hasConflict ? 'bg-rose-700' : 'bg-emerald-700'} ${entry.id === selectedId ? 'ring-2 ring-white' : ''}`}
                    style={{ left: `min(${position(entry.start)}%, calc(100% - 88px))`, width: `${position(entry.end) - position(entry.start)}%`, minWidth: '88px', top: `${lanes[index] * 48 + 6}px` }}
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
          {conflicts.has(selected.id) && <p className="font-semibold text-rose-200">{conflictText(conflicts.get(selected.id)?.[0], selected)}</p>}
          <Link to={`/admin/calendar?date=${selected.date}`} className="inline-flex min-h-[44px] items-center font-semibold text-violet-200">캘린더에서 열기</Link>
        </div>
      ) : allEntries.length > 0 ? (
        <p className="text-[13px] text-slate-400">막대를 누르면 손님과 시각이 보입니다.</p>
      ) : null}
    </div>
  );
}
