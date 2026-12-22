import { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, AlertTriangle, Clock, User, Loader2 } from 'lucide-react';
import { collection, query, where, onSnapshot, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { concertVanDriverLines, concertVanName } from '@/lib/concertVanAdmin';
import { kstDatePlusDays } from '@/lib/bookingDateChange';
import { adminErrorText } from '@/lib/adminErrorText';

interface DispatchEntry {
  id: string;
  driver: string;
  vehicle: string;
  bookingId: string;
  tourName: string;
  startTime: number;
  endTime: number;
  timeText?: string;
  status: 'driving' | 'standby' | 'break' | 'off';
  customer: string;
  pax: number;
}

interface DriverDoc {
  chatId: string;
  name: string;
  vehicle: string;
  active?: boolean;
}

interface BookingDoc {
  productType?: string;
  payerName?: string;
  /** 2026-12-11: 예약자(폼) 여권 영문 이름 — 기사가 여권 이름을 본다(운영자 결정 d). */
  bookerName?: string;
  paxCount?: number;
  tourDate?: string;
  driver?: string;
  vehicleType?: string;
  status?: string;
  adminStatus?: string;
  tourTime?: string;
  pickupTime?: string;
  concertVan?: Record<string, string>;
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 06:00 ~ 22:00

const STATUS_STYLE: Record<string, { bg: string; label: string }> = {
  driving: { bg: 'bg-emerald-500', label: '운행 중' },
  standby: { bg: 'bg-yellow-500', label: '대기' },
  break: { bg: 'bg-gray-500', label: '휴식' },
  off: { bg: 'bg-red-500/40', label: '휴무' },
};

// productType으로 운행 시간대 추정 (예약 schema에 startHour 없는 경우)
function inferTimeRange({ productType = '', tourTime }: BookingDoc): { start: number; end: number } {
  if (!productType) return { start: 9, end: 18 };
  // 공연 전용 밴: 시작은 예약에 적힌 호텔 픽업(왕복) 또는 공연 시작(귀가만)부터, 끝은 화면 끝(공연 뒤 귀가)까지 — 겹침 검사가 저녁을 비었다고 보지 않게.
  if (concertVanName(productType)) return { start: Math.min(22, Math.max(6, Number((tourTime || '18').slice(0, 2)) || 18)), end: 23 };
  if (productType.startsWith('airport')) return { start: 9, end: 11 };
  if (productType.startsWith('kpop')) return { start: 18, end: 22 };
  if (productType.startsWith('ai_planner')) return { start: 9, end: 21 };
  if (productType === 'charter_ski') return { start: 7, end: 19 };
  if (productType.startsWith('charter')) return { start: 9, end: 18 };
  if (productType.startsWith('combo')) return { start: 8, end: 18 };
  return { start: 9, end: 18 };
}

function detectConflicts(entries: DispatchEntry[]) {
  const conflicts: Set<string> = new Set();
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (a.vehicle === b.vehicle && a.vehicle !== '-' && a.startTime < b.endTime && b.startTime < a.endTime) {
        conflicts.add(a.id);
        conflicts.add(b.id);
      }
    }
  }
  return conflicts;
}

function isCancelled(b: BookingDoc): boolean {
  const s = (b.adminStatus || b.status || '').toLowerCase();
  return s === 'canceled' || s === 'cancelled';
}

export default function DispatchTimeline() {
  const [dateOffset, setDateOffset] = useState(0);
  const [drivers, setDrivers] = useState<DriverDoc[]>([]);
  const [bookings, setBookings] = useState<Array<BookingDoc & { id: string }>>([]);
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 한국 날짜 기준 (UTC 로 자르면 아침 9시 전에 어제 배차가 보인다)
  const dateStr = kstDatePlusDays(dateOffset);
  const [requestedDate, setRequestedDate] = useState(dateStr);
  if (requestedDate !== dateStr) {
    setRequestedDate(dateStr);
    setLoadedDate(null);
  }
  const loading = loadedDate !== dateStr;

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
      })
      .catch((err) => {
        console.error('[DispatchTimeline] drivers load error:', err);
        setError(adminErrorText(err));
      });
  }, []);

  // 선택 날짜의 예약 실시간 구독
  useEffect(() => {
    const q = query(collection(db, 'bookings'), where('tourDate', '==', dateStr));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Array<BookingDoc & { id: string }> = [];
        snap.forEach((d) => list.push({ id: d.id, ...(d.data() as BookingDoc) }));
        setBookings(list.filter((b) => !isCancelled(b)));
        setLoadedDate(dateStr);
      },
      (err) => {
        console.error('[DispatchTimeline] bookings listen error:', err);
        setError(adminErrorText(err));
        setLoadedDate(dateStr);
      },
    );
    return () => unsub();
  }, [dateStr]);

  const grouped = useMemo(() => {
    return drivers.map((d) => {
      const driverBookings = bookings.filter((b) => b.driver === d.name);
      const entries: DispatchEntry[] = driverBookings.map((b) => {
        const range = inferTimeRange(b);
        return {
          id: b.id,
          driver: d.name,
          vehicle: b.vehicleType || d.vehicle || '-',
          bookingId: b.id,
          tourName: concertVanName(b.productType) || b.productType || '예약',
          startTime: range.start,
          endTime: range.end,
          timeText: concertVanDriverLines(b)[0], // 공연 전용 밴: "호텔 픽업: …" 또는 "공연 시작: …" — 귀가만의 시각이 픽업으로 읽히지 않게
          status: 'driving',
          customer: b.bookerName || b.payerName || '-',
          pax: b.paxCount || 0,
        };
      });
      // 배정된 예약이 없으면 standby 행 1개 표시
      if (entries.length === 0) {
        entries.push({
          id: `${d.chatId}-empty`,
          driver: d.name,
          vehicle: d.vehicle || '-',
          bookingId: '-',
          tourName: '대기',
          startTime: 6,
          endTime: 22,
          status: 'standby',
          customer: '-',
          pax: 0,
        });
      }
      return { driver: d.name, vehicle: d.vehicle, entries };
    });
  }, [drivers, bookings]);

  const allEntries = useMemo(
    () => grouped.flatMap((g) => g.entries.filter((e) => e.bookingId !== '-')),
    [grouped],
  );
  const conflicts = useMemo(() => detectConflicts(allEntries), [allEntries]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 bg-[#181b22] border border-white/[0.08] rounded-xl p-2">
          <button onClick={() => setDateOffset((d) => d - 1)} aria-label="전날" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded-lg transition-colors"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-semibold min-w-[100px] text-center flex items-center gap-1.5 justify-center">
            {dateStr}
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </span>
          <button onClick={() => setDateOffset((d) => d + 1)} aria-label="다음 날" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded-lg transition-colors"><ChevronRight className="w-4 h-4" /></button>
        </div>
        {conflicts.size > 0 && (
          <div className="flex items-center gap-2 text-red-400 text-sm font-medium bg-red-500/10 border border-red-500/20 px-3 py-1.5 rounded-lg">
            <AlertTriangle className="w-4 h-4" /> 차량 충돌 {conflicts.size / 2}건 감지
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      {drivers.length === 0 && !loading && (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-xl p-8 text-center text-gray-400 text-sm">
          등록된 기사가 없습니다.<br />
          텔레그램 관리자봇에서 <code className="bg-gray-800 px-1.5 py-0.5 rounded">/drivers</code> 입력해 등록 가이드를 확인하세요.
        </div>
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-400">
        {Object.entries(STATUS_STYLE).map(([k, v]) => (
          <div key={k} className="flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${v.bg}`} /> {v.label}
          </div>
        ))}
      </div>

      <div className="bg-[#181b22] border border-white/[0.08] overflow-x-auto rounded-xl [&>*]:min-w-[820px]">
        <div className="flex border-b border-white/[0.08]">
          <div className="sticky left-0 z-20 w-[112px] shrink-0 bg-[#181b22] p-3 text-xs text-gray-400 font-medium border-r border-white/[0.08]">기사 / 차량</div>
          <div className="flex-1 flex">
            {HOURS.map((h) => (
              <div key={h} className="flex-1 text-center text-xs text-slate-400 py-2 border-r border-white/[0.06] bg-[#181b22]">
                {h}시
              </div>
            ))}
          </div>
        </div>

        {grouped.map(({ driver, vehicle, entries }) => (
          <div key={driver} className="flex border-b border-white/[0.06] hover:bg-gray-800/20 transition-colors">
            <div className="sticky left-0 z-20 flex w-[112px] shrink-0 flex-col justify-center border-r border-white/[0.08] bg-[#181b22] p-3">
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-sm font-medium text-gray-200">{driver}</span>
              </div>
              {vehicle && vehicle !== '-' && (
                <span className="text-xs text-slate-400 mt-0.5 ml-5">{vehicle}</span>
              )}
            </div>
            <div className="flex-1 relative h-[52px]">
              <div className="absolute inset-0 flex">
                {HOURS.map((h) => (
                  <div key={h} className="flex-1 border-r border-white/[0.04]" />
                ))}
              </div>
              {entries.map((entry) => {
                const left = ((entry.startTime - 6) / 17) * 100;
                const width = ((entry.endTime - entry.startTime) / 17) * 100;
                const hasConflict = conflicts.has(entry.id);
                return (
                  <div
                    key={entry.id}
                    className={`absolute top-2 h-8 rounded-md flex items-center px-2 text-xs font-medium text-white overflow-hidden cursor-default group ${STATUS_STYLE[entry.status].bg} ${hasConflict ? 'ring-2 ring-red-500 ring-offset-1 ring-offset-[#12131C]' : ''}`}
                    style={{ left: `${left}%`, width: `${width}%`, minWidth: '40px' }}
                    title={`${entry.tourName} (${entry.customer}, ${entry.pax}명)`}
                  >
                    <span className="truncate">{entry.tourName}</span>
                    {hasConflict && <AlertTriangle className="w-3 h-3 ml-1 shrink-0 text-red-200" />}
                    <div className="absolute bottom-full left-0 mb-1 bg-gray-900 border border-white/15 rounded-lg p-2 text-xs text-gray-200 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-30">
                      <div className="font-bold text-white mb-1">{entry.tourName}</div>
                      <div>{entry.customer} ({entry.pax}명)</div>
                      <div className="flex items-center gap-1 mt-0.5"><Clock className="w-3 h-3" />{entry.timeText || `${entry.startTime}:00 ~ ${entry.endTime}:00`}</div>
                      <div className="text-gray-400">{entry.vehicle} | {entry.bookingId}</div>
                      {hasConflict && <div className="text-red-400 mt-1 font-bold">차량 충돌 발생</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
