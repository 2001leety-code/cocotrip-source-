/** MOOD 화면이 함께 쓰는 자료 모양과 글자 다듬기. 돈과 상태를 바꾸는 일은 MoodPortal.tsx 에만 둔다. */
import type { SettlementApprovalSummary } from '@/components/mood/MoodSettlementEditor';
import type { BookingChangeApprovalSummary } from '@/components/mood/MoodBookingChangeModal';
import { normalizeMoodCoursePercentages, type MoodBookingShareData } from '@/lib/moodBookingShare';
import { normalizeMoodRouteSchedule, type MoodRouteScheduleStop } from '@/lib/moodRouteSchedule';
import type { MoodBookingAvailability, MoodBookingDateRestriction } from '@/lib/moodBookingAvailability';
import { NAVER_DIRECTIONS_MAX_STOPS, naverMapDirectionsUrl } from '@/lib/naverMap';
import type { Language } from '@/i18n';
import { hasMoodBookingEnded, hasMoodBookingStarted } from '@/lib/moodBookingDates';
import { MOOD_AIRPORT_LABEL, normalizeAirportCode, type MoodAirportCode, type MoodServiceType } from '@/lib/moodPricing';

/** 예약 doc 의 금액 분해 (백엔드 mood-data 가 breakdown 으로 저장/반환). */
export interface MoodBreakdown {
  baseKRW?: number;
  distanceSurchargeKRW?: number;
  tollKRW?: number;
  estimatedTollKRW?: number;
  km?: number;
  distanceSource?: 'manual' | 'route' | 'booked';
  actualTotalKm?: number;
  excludedKm?: number;
  recomputed?: boolean;
  routeKm?: number;
  durationMin?: number;
  origin?: string;
  destination?: string;
  waypoints?: string[] | null;
}

export interface MoodRouteSnapshot {
  km?: number;
  tollKRW?: number;
  durationMin?: number;
  path?: [number, number][];
  points?: MoodRoutePoint[];
}

export interface MoodBooking {
  id: string;
  date: string;
  startTime: string;
  durationHours: number;
  serviceType: MoodServiceType;
  amountKRW: number;
  status: string;
  createdByEmail: string;
  createdAt: number;
  breakdown?: MoodBreakdown;
  finalBreakdown?: MoodBreakdown | null;
  routeSnapshot?: MoodRouteSnapshot | null;
  finalRouteSnapshot?: MoodRouteSnapshot | null;
  revision?: number;
  influencerName?: string | null;
  courseMoodPercentages?: number[] | null;
  coursePayers?: Array<'mood' | 'influencer'> | null;
  /** 운행 종료 정산(status='completed') 시 채워짐. */
  actualHours?: number | null;
  finalAmountKRW?: number | null;
  adjustmentKRW?: number | null;
  manualAdjustmentKRW?: number | null;
  settlementReason?: string | null;
  tollMode?: 'estimated' | 'none' | 'actual' | 'itemized' | null;
  tollEntries?: Array<{
    label: string;
    date?: string | null;
    amountKRW: number;
    status: 'pending' | 'confirmed';
    includedInSettlement: boolean;
    evidenceRef?: string | null;
  }> | null;
  correctionCount?: number;
  lastCorrectionReason?: string | null;
  settlementApproval?: SettlementApprovalSummary | null;
  bookingChangeApproval?: BookingChangeApprovalSummary | null;
  /** 이 예약 직후 잔액 (백엔드 mood-data 가 내려줌). 레거시 예약은 null = 화면 미표시. */
  runningBalanceKRW?: number | null;
  /** 그 잔액이 예약 직후가 아니라 금액 변경 직후의 것인가. */
  balanceAfterChange?: boolean;
  /** 예약 메모 (AI 예약이 항공편 정보 자동 첨부, 2026-07-05). */
  note?: string | null;
  /** 주소 동선과 같은 순서의 도착·재출발 시각. 요금 계산에는 쓰지 않는다. */
  routeSchedule?: MoodRouteScheduleStop[] | null;
  /** 공항 예약 메타 — 정액 근거(ICN 110,000 / GMP 80,000). 레거시 예약은 null = 인천 취급. */
  airportCode?: MoodAirportCode | null;
  airportDirection?: 'pickup' | 'sending' | null;
}

export interface MoodData {
  clientId: string;
  client: { name: string; balanceKRW: number };
  bookings: MoodBooking[];
  isAdmin: boolean;
  canApproveSettlement: boolean;
  bookingAvailability: MoodBookingAvailability | null;
  /** 오래된 예약이 빠진 목록인가 (서버는 최근에 만든 200건까지만 준다). */
  truncated?: boolean;
  spendByMonth?: Record<string, number> | null;
}

export type LedgerTab = 'today' | 'upcoming' | 'settle' | 'calendar' | 'all';

/** 상단 탭 — 일반 MOOD 직원은 3개, 관리자만 업체 견적 탭까지 4개. */
export type PortalTab = 'status' | 'manual' | 'ai' | 'quote';

export const QUOTE_TAB_LABEL: Record<Language, string> = {
  ko: '견적',
  en: 'Quote',
  ja: '見積',
  zh: '报价',
};

/** 경로 마커 좌표 (출발/경유/도착) — 지도 핀용. */
export interface MoodRoutePoint {
  lat: number;
  lng: number;
  role: 'origin' | 'waypoint' | 'destination';
  index?: number;
}
/** /api/mood-route 응답 (계약: { ok, data:{ km, tollKRW, durationMin, path, points } } | { ok:false, error }). */
export interface MoodRoute {
  km: number;
  tollKRW: number;
  durationMin: number;
  path: [number, number][]; // 경로 선 좌표 [[lng,lat],...] — 지도에 실제 경로 그리기용
  points: MoodRoutePoint[]; // 출발/경유/도착 마커
}

export const SERVICE_LABEL: Record<MoodServiceType, string> = {
  vehicle: '차량',
  airport: '공항',
  manager: '매니저',
};

export function todayISO(): string {
  const d = new Date();
  const tz = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return tz.toISOString().slice(0, 10);
}

export function monthKeyFromISO(iso: string): string {
  return /^\d{4}-\d{2}/.test(iso) ? iso.slice(0, 7) : todayISO().slice(0, 7);
}

export function addMonths(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonthGrid(monthKey: string): Array<{ iso: string; day: number; inMonth: boolean }> {
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(year, month - 1, 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { iso, day: d.getDate(), inMonth: d.getMonth() === month - 1 };
  });
}

/** 음수 잔액은 빨강 마이너스로 — "-123,000원". */
export function formatBalance(n: number): string {
  const v = Math.round(Number(n) || 0);
  if (v < 0) return `-${Math.abs(v).toLocaleString('ko-KR')}원`;
  return `${v.toLocaleString('ko-KR')}원`;
}

export function cleanStops(bd?: MoodBreakdown | null): string[] {
  if (!bd) return [];
  return [
    bd.origin,
    ...(Array.isArray(bd.waypoints) ? bd.waypoints : []),
    bd.destination,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
}

export function routeTextFromBreakdown(bd?: MoodBreakdown | null): string | null {
  const stops = cleanStops(bd);
  return stops.length >= 2 ? stops.join(' → ') : null;
}

export function manualScheduleForRoute(
  raw: MoodRouteScheduleStop[],
  waypointValues: string[],
  startTime: string,
): MoodRouteScheduleStop[] {
  const normalized = normalizeMoodRouteSchedule(raw, waypointValues.length + 2, startTime);
  return [
    normalized[0],
    ...waypointValues
      .map((waypoint, index) => ({ waypoint: waypoint.trim(), schedule: normalized[index + 1] }))
      .filter((item) => item.waypoint)
      .map((item) => item.schedule),
    normalized[normalized.length - 1],
  ];
}

export function googleDirectionsUrl(bd?: MoodBreakdown | null): string {
  const stops = cleanStops(bd);
  if (stops.length >= 2) {
    const params = new URLSearchParams({
      api: '1',
      origin: stops[0],
      destination: stops[stops.length - 1],
      travelmode: 'driving',
    });
    if (stops.length > 2) params.set('waypoints', stops.slice(1, -1).join('|'));
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }
  const target = stops[0] || '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`;
}

export function naverDirectionsUrl(bd?: MoodBreakdown | null): string {
  const target = cleanStops(bd).join(' ') || '';
  return `https://map.naver.com/p/search/${encodeURIComponent(target)}`;
}

export function shareDirectionsUrl(bd?: MoodBreakdown | null, snapshot?: MoodRouteSnapshot | null): string {
  const addresses = cleanStops(bd);
  const points = Array.isArray(snapshot?.points) ? snapshot.points : [];
  const hasEveryCoordinate = addresses.length >= 2
    && addresses.length <= NAVER_DIRECTIONS_MAX_STOPS
    && points.length === addresses.length
    && points.every((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lng));
  if (hasEveryCoordinate) {
    const directionsUrl = naverMapDirectionsUrl(addresses.map((name, index) => ({
      name,
      lat: points[index].lat,
      lng: points[index].lng,
    })));
    if (directionsUrl) return directionsUrl;
  }
  return googleDirectionsUrl(bd);
}

export function makeMoodRequestKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function moodShareDataFromBooking(booking: MoodBooking, routeOverride?: MoodRouteSnapshot | null): MoodBookingShareData {
  const expected = booking.breakdown || {};
  const finalCost = booking.finalBreakdown || {};
  const isFinal = booking.status === 'completed' && typeof booking.finalAmountKRW === 'number';
  const activeBreakdown = isFinal && booking.finalBreakdown ? booking.finalBreakdown : expected;
  const snapshot = routeOverride || (isFinal
    ? (booking.finalRouteSnapshot || booking.routeSnapshot)
    : booking.routeSnapshot);
  const addresses = cleanStops(activeBreakdown);
  const points = Array.isArray(snapshot?.points) ? snapshot.points : [];
  const courseMoodPercentages = normalizeMoodCoursePercentages(
    booking.courseMoodPercentages,
    addresses.length,
    booking.coursePayers,
    booking.serviceType === 'airport' ? 50 : 100,
  );
  const manualAdjustmentKRW = booking.manualAdjustmentKRW || 0;
  const settlementReason = String(booking.settlementReason || '').trim() || null;
  return {
    bookingRef: booking.id,
    phase: isFinal ? 'final' : 'expected',
    date: booking.date,
    startTime: booking.startTime,
    influencerName: booking.influencerName,
    serviceLabel: booking.serviceType === 'airport'
      ? `${MOOD_AIRPORT_LABEL[normalizeAirportCode(booking.airportCode)]} ${booking.airportDirection === 'sending' ? '샌딩' : '픽업'}`
      : SERVICE_LABEL[booking.serviceType],
    durationHours: booking.serviceType === 'airport' ? null : (isFinal ? booking.actualHours || booking.durationHours : booking.durationHours),
    stops: addresses.map((address, index) => ({
      address,
      lat: points[index]?.lat,
      lng: points[index]?.lng,
      moodPercentage: courseMoodPercentages[index],
    })),
    routeSchedule: booking.routeSchedule,
    route: snapshot ? {
      km: snapshot.km || activeBreakdown.routeKm || activeBreakdown.km || null,
      durationMin: snapshot.durationMin || activeBreakdown.durationMin || null,
      path: Array.isArray(snapshot.path) ? snapshot.path : [],
      points,
    } : {
      km: activeBreakdown.routeKm || activeBreakdown.km || null,
      durationMin: activeBreakdown.durationMin || null,
    },
    costs: {
      expected: {
        baseKRW: expected.baseKRW || 0,
        distanceSurchargeKRW: expected.distanceSurchargeKRW || 0,
        tollKRW: expected.tollKRW || 0,
        totalKRW: booking.amountKRW,
      },
      final: isFinal ? {
        baseKRW: finalCost.baseKRW || 0,
        distanceSurchargeKRW: finalCost.distanceSurchargeKRW || 0,
        tollKRW: finalCost.tollKRW || 0,
        totalKRW: typeof booking.finalAmountKRW === 'number' ? booking.finalAmountKRW : booking.amountKRW,
        adjustmentKRW: manualAdjustmentKRW,
        adjustmentReason: manualAdjustmentKRW !== 0 ? settlementReason : null,
        tollMode: booking.tollMode,
        tollNote: booking.tollMode && booking.tollMode !== 'estimated' ? settlementReason : null,
      } : null,
    },
    mapUrl: shareDirectionsUrl(activeBreakdown, snapshot),
    note: booking.note,
  };
}


/** 제한 꼬리표 글자: 온종일이면 '종일', 시각 제한이면 '18시+'. */
export function restrictionTag(restriction: MoodBookingDateRestriction): string {
  return restriction.fullDay ? '종일' : `${restriction.startTime?.slice(0, 2)}시+`;
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

function dateParts(iso: string): { year: number; month: number; day: number; weekday: string } {
  const [year, month, day] = String(iso || '').split('-').map(Number);
  return { year, month, day, weekday: WEEKDAY[new Date(year, (month || 1) - 1, day || 1).getDay()] || '' };
}

// 날짜는 한국 날짜 하루를 뜻한다. 이번 주 칸은 오늘(inclusive)부터 6일 뒤(inclusive)까지 7칸이고, 운행이 끝나는 시각은 exclusive 다(그 시각부터 끝난 운행).
export function addDaysISO(iso: string, delta: number): string {
  const { year, month, day } = dateParts(iso);
  const d = new Date(year, month - 1, day + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export { dateParts as moodDateParts };

/** 오늘, 내일, 그 밖은 '1/1 금'. */
export function dayLabel(iso: string, today: string): string {
  if (iso === today) return '오늘';
  if (iso === addDaysISO(today, 1)) return '내일';
  if (iso === addDaysISO(today, -1)) return '어제';
  const { month, day, weekday } = dateParts(iso);
  return `${month}/${day} ${weekday}`;
}

export function longDayLabel(iso: string): string {
  const { month, day, weekday } = dateParts(iso);
  return `${month}월 ${day}일 ${weekday}요일`;
}

/** '18:30' → '오후 6시 30분' */
export function clockLabel(time: string): string {
  const [hour, minute] = String(time || '').split(':').map(Number);
  if (!Number.isFinite(hour)) return '';
  const h = hour % 12 || 12;
  return `${hour < 12 ? '오전' : '오후'} ${h}시${minute ? ` ${minute}분` : ''}`;
}

const PROVINCE = /^(?:서울(?:특별)?시?|(?:부산|대구|인천|광주|대전|울산)(?:광역)?시?|세종(?:특별자치)?시?|경기도?|강원(?:특별자치)?도?|충청[남북]도|충[남북]|전라[남북]도|전북특별자치도|전[남북]|경상[남북]도|경[남북]|제주(?:특별자치)?도?)$/;

/** 긴 주소를 표지판에 쓸 짧은 이름으로. 온 주소는 예약을 열면 그대로 보인다. */
export function shortPlace(address: string): string {
  const text = String(address || '').replace(/\([^)]*\)/g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/인천(?:국제)?공항/.test(text)) return '인천공항';
  if (/김포(?:국제)?공항/.test(text)) return '김포공항';
  const words = text.split(' ');
  if (words.length > 1 && PROVINCE.test(words[0])) words.shift();
  if (!/\d/.test(text) && words.length <= 2) return words.join(' ');
  // 번지 뒤에 적힌 건물 이름이 가장 알아보기 쉽다.
  const houseNumber = words.findIndex((word) => /^(?:지하)?\d+(?:-\d+)?$/.test(word));
  const building = houseNumber >= 0 ? words.slice(houseNumber + 1).filter((word) => !/^(?:\d|지하|[A-Za-z]?\d+(?:층|호|동))/.test(word)).join(' ') : '';
  if (building && building.length <= 14) return building;
  const area = houseNumber > 0 ? words.slice(0, houseNumber) : words;
  return area.slice(-2).join(' ');
}

export function bookingServiceTitle(b: Pick<MoodBooking, 'serviceType' | 'airportCode' | 'airportDirection' | 'durationHours' | 'actualHours' | 'status'>): string {
  if (b.serviceType === 'airport') {
    return `${MOOD_AIRPORT_LABEL[normalizeAirportCode(b.airportCode)]} ${b.airportDirection === 'sending' ? '샌딩' : '픽업'}`;
  }
  const hours = b.status === 'completed' ? (b.actualHours || b.durationHours) : b.durationHours;
  return `${SERVICE_LABEL[b.serviceType] || b.serviceType} ${hours}시간`;
}

export const bookingAmount = (b: MoodBooking): number => (typeof b.finalAmountKRW === 'number' ? b.finalAmountKRW : b.amountKRW);

/** 지금 이 예약이 누구를 기다리는가. */
export function bookingFlow(b: MoodBooking, viewer: { isAdmin: boolean; canApprove: boolean }, nowMs = Date.now()) {
  const approval = b.settlementApproval?.status;
  const hasOpenSettlementProposal = approval === 'awaiting_mood' || approval === 'changes_requested';
  const hasOpenBookingChange = b.bookingChangeApproval?.status === 'awaiting_mood';
  // 운영자는 운행이 시작되면 정산할 수 있고, 직원 화면에는 끝난 뒤에야 '운행 완료'로 보인다.
  const passed = viewer.isAdmin
    ? hasMoodBookingStarted(b.date, b.startTime, nowMs)
    : hasMoodBookingEnded(b.date, b.startTime, b.durationHours, nowMs);
  const needsSettlement = b.status === 'confirmed' && b.serviceType !== 'airport' && passed;
  const waiting = needsSettlement && !hasOpenSettlementProposal && !hasOpenBookingChange;
  const myTurn = viewer.canApprove && !viewer.isAdmin && (hasOpenBookingChange || approval === 'awaiting_mood');
  let label = '';
  if (hasOpenBookingChange) label = viewer.isAdmin ? 'MOOD 변경 확인 대기' : viewer.canApprove ? '내 변경 금액 확인 필요' : '변경 승인 담당자 확인 대기';
  else if (approval === 'awaiting_mood') label = viewer.isAdmin ? 'MOOD 확인 대기' : viewer.canApprove ? '내 금액 확인 필요' : '승인 담당자 확인 대기';
  else if (approval === 'changes_requested') label = viewer.isAdmin ? 'MOOD 수정 요청' : '수정 요청 전달됨';
  else if (b.status === 'completed') label = '정산 완료';
  else if (waiting) label = viewer.isAdmin ? '정산할 차례' : '정산 대기';
  return {
    label,
    hot: myTurn || (viewer.isAdmin && (approval === 'changes_requested' || waiting)),
    myTurn,
    needsSettlement,
    hasOpenSettlementProposal,
    hasOpenBookingChange,
    canSettle: viewer.isAdmin && waiting,
    awaitingOperator: !viewer.isAdmin && waiting,
  };
}

/** 현황에 쓰는 묶음. 취소된 예약은 배차도 청구도 없어 모두에서 뺀다(운영자 2026-07-28). */
export function sortMoodBookings(bookings: MoodBooking[], viewer: { isAdmin: boolean; canApprove: boolean }, nowMs = Date.now()) {
  const byTime = (a: MoodBooking, b: MoodBooking) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`);
  const active = bookings.filter((b) => b.status !== 'cancelled').sort(byTime);
  const open = active.filter((b) => b.status !== 'completed');
  const ended = (b: MoodBooking) => hasMoodBookingEnded(b.date, b.startTime, b.durationHours, nowMs);
  return {
    active,
    upcoming: open.filter((b) => !ended(b)), // 자정을 넘겨 달리는 어제 운행도 끝날 때까지 남는다
    settle: active.filter((b) => { const f = bookingFlow(b, viewer, nowMs); return f.needsSettlement || f.hasOpenSettlementProposal || f.hasOpenBookingChange; }),
    myTurn: active.filter((b) => bookingFlow(b, viewer, nowMs).myTurn),
    byDate: active.reduce<Record<string, MoodBooking[]>>((all, b) => { if (b.date) (all[b.date] = all[b.date] || []).push(b); return all; }, {}),
  };
}

/** 최근 열두 달에 쓴 돈. 목록이 잘려 왔으면 서버가 모두 세어 준 값(counted)을 쓰고, 그것도 없으면 덜 셌을 수 있는 오래된 달은 뺀다. */
export function moodSpendByMonth(active: MoodBooking[], today: string, truncated = false, counted: Record<string, number> | null = null): Array<{ month: string; amountKRW: number }> {
  const now = monthKeyFromISO(today);
  const sums: Record<string, number> = {};
  for (const b of active) sums[monthKeyFromISO(b.date)] = (sums[monthKeyFromISO(b.date)] || 0) + bookingAmount(b);
  if (counted) return Array.from({ length: 12 }, (_, index) => addMonths(now, index - 11)).map((month) => ({ month, amountKRW: counted[month] || 0 }));
  const oldest = active.length ? monthKeyFromISO(active[0].date) : now;
  return Array.from({ length: 12 }, (_, index) => addMonths(now, index - 11))
    .filter((month) => !truncated || month > oldest || month === now)
    .map((month) => ({ month, amountKRW: sums[month] || 0 }));
}

/** 길 좌표를 가로세로 칸에 맞춘 그림 선으로. 점이 많으면 고르게 솎는다. */
export function sketchRoute(path: [number, number][], width: number, height: number, pad = 38): { d: string; start: [number, number]; end: [number, number] } | null {
  const points = (Array.isArray(path) ? path : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (points.length < 2) return null;
  const every = Math.max(1, Math.ceil(points.length / 90));
  const kept = points.filter((_, index) => index % every === 0 || index === points.length - 1);
  // 위도 1도가 경도 1도보다 길다. 눌려 보이지 않게 경도를 줄인다.
  const squeeze = Math.cos((kept[0][1] * Math.PI) / 180);
  const xy = kept.map(([lng, lat]) => [lng * squeeze, -lat]);
  const xs = xy.map((p) => p[0]); const ys = xy.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - pad * 2) / (maxX - minX || 1e-9), (height - pad * 2) / (maxY - minY || 1e-9));
  const left = (width - (maxX - minX) * scale) / 2; const top = (height - (maxY - minY) * scale) / 2;
  const put = xy.map(([x, y]): [number, number] => [Math.round((left + (x - minX) * scale) * 10) / 10, Math.round((top + (y - minY) * scale) * 10) / 10]);
  return { d: `M${put.map((p) => p.join(' ')).join('L')}`, start: put[0], end: put[put.length - 1] };
}
