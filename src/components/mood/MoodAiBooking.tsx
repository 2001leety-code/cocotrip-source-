/**
 * MoodAiBooking — MOOD 일정 붙여넣기 → AI 파싱 → 서비스 더블체크 → 예약 (운영자 전용)
 *
 * 운영자/광고사(MOOD)가 카톡 자유 텍스트 일정을 붙여넣으면:
 *   ① POST /api/mood-parse-schedule 로 장소를 순서대로 추출(주소록 매칭·좌표화·서비스 추천).
 *   ② 추출된 stops 를 리스트로 확인 — geocode 실패 stop 은 🔴 경고 + 주소 직접입력(수정 전 예약 차단).
 *   ③ (좌표 있으면) 지도로 동선 시각 확인 — /api/mood-route 로 실제 경로 선.
 *   ④ 서비스 더블체크(핵심): AI 추천(serviceGuess)을 기본 선택으로 차량/매니저/공항 라디오. 운영자 확정.
 *   ⑤ 날짜·시작시각·이용시간(최소 3h) 입력 → 예상 금액 표시(청구는 서버 SSOT).
 *   ⑥ POST /api/mood-book 로 예약. 성공 시 onBooked() 콜백.
 *
 * 🔴 금액은 표시만 프론트, 실제 청구는 항상 백엔드 재계산(P311). 거리요금/톨비는 예약 시 서버가 반영.
 *
 * 남색 판에 노란 단추(MOOD 화면 색). 운영자 전용이라 한국어 단일.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNow } from '@/hooks/useNow';
import { hasMoodBookingStarted } from '@/lib/moodBookingDates';
import { MoodBookingChangeModal, type MoodSchedulePreview } from './MoodBookingChangeModal';
import { pasteCandidates, pasteDifferences } from './moodPasteCandidates';
import type { MoodBooking } from './moodPortalData';
import { MOOD_BOOK_CUT_TEXT, moodFaultText } from '@/components/mood/moodFault';
import { useTapRest } from '@/components/mood/moodCalm';
import { MoodPasteConfirm, type PasteLine } from '@/components/mood/MoodPasteConfirm';
import { moodBookingErrorMessage, moodPriceChangeMessage, readMoodPriceChange } from '@/lib/moodBookingErrors';
import { authFetch } from '@/lib/authFetch';
import { MoodRouteMap } from '@/components/MoodRouteMap';
import { MoodCourseShareEditor } from '@/components/mood/MoodCourseShareEditor';
import {
  MOOD_RATES,
  MOOD_MIN_DURATION_HOURS,
  MOOD_MAX_DURATION_HOURS,
  MOOD_AIRPORT_PRICE_KRW,
  MOOD_AIRPORT_LABEL,
  MOOD_AIRPORT_CODES,
  MOOD_DEFAULT_AIRPORT_CODE,
  MOOD_SURCHARGE_PER_KM,
  normalizeAirportCode,
  computeMoodTotalKRW,
  formatKRW,
  type MoodServiceType,
  type MoodAirportCode,
} from '@/lib/moodPricing';
import { exceedsWaypointCap, shouldSendRoute } from './moodBookingLogic';
import {
  editStopTimes, guessDayService, nextIsoDate, readPasteTiming, reviewPaste, sayDate, sayTime, sortStopsByTime, stopsOfDay,
  cleanPasteNote, dropoffLeg, estimateDropoff, peopleLine,
  type PasteSignal, type PasteDay, type PasteMissing, type PasteServiceGuess,
} from '@/lib/moodPasteReview';
import {
  MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE,
  getMoodBookingBlockStatus,
  getMoodBookingDateRestriction,
  type MoodBookingAvailability,
} from '@/lib/moodBookingAvailability';
import {
  formatMoodRouteScheduleStopSummary,
  normalizeMoodRouteSchedule,
  normalizeMoodRouteTime,
  setMoodRouteStopWaitMinutes,
  type MoodRouteScheduleStop,
} from '@/lib/moodRouteSchedule';

// ── 디자인 토큰 (MoodPortal 과 같은 색: 남색, 노랑) ──
const C = {
  card: '#0C2534',
  cardBorder: '1px solid rgba(255,255,255,0.16)',
  accent: '#FFC915',
  accentSolid: '#FFC915',
  text: '#ffffff',
  textDim: 'rgba(255,255,255,0.75)',
  danger: '#f87171',
  ok: '#6ee7b7',
  inputBg: 'rgba(255,255,255,0.08)',
  inputBorder: '1px solid rgba(255,255,255,0.18)',
};

/** /api/mood-parse-schedule 응답의 stop 1건. */
interface ParsedStop {
  order: number;
  people?: string[];
  unconfirmedPeople?: string[];
  writtenAddress?: string;
  roundTrip?: boolean;
  noDropWord?: boolean;
  added?: boolean;
  label: string;
  address: string;
  lat: number | null;
  lng: number | null;
  action: 'pickup' | 'dropoff' | 'via' | 'arrive';
  matchedFromPlacebook: boolean;
  geocodeOk: boolean;
  /** 장소 검색이나 주소록으로 추정해 지점 확인이 필요한 곳. */
  searchGuessed?: boolean;
  guessedPlaceName?: string;
  /** 이 stop 의 날짜 (YYYY-MM-DD | null) — 여러 날짜 일정을 날짜별 예약으로 분리 (2026-07-05). */
  date?: string | null;
  /** 이 stop 의 시각 "HH:mm" (없으면 ''). 시작 시각·이용 시간 자동 채움용 (2026-07-27). */
  timeHint?: string;
  /** 경로 일정용 시각. 주소·행동과 한 객체에 둬 순서 변경/삭제 때 같이 움직인다. */
  scheduleArrivalTime?: string | null;
  schedulePickupTime?: string | null;
  /** 공항 지점 여부 — 픽업/샌딩 방향 판정용 (2026-07-27). */
  isAirport?: boolean;
  airportCode?: MoodAirportCode | null;
  isDirector?: boolean;
  /** 같은 곳에서 기다렸다가 다시 떠나는 시각. */
  leaveTime?: string;
  leaveNextDay?: boolean;
  /** 글에 새벽, 다음 날이라고 적힌 시각. */
  nextDay?: boolean;
  /** 날짜 묶음의 열쇠. 날짜를 못 읽은 "1일차"도 다른 날과 섞이지 않게 한다. */
  dayKey?: string | null;
  /** 아래 다섯은 사람이 봐야 할 표시 (moodPasteReview 가 읽는다). */
  timeUnclear?: boolean;
  startChoices?: string[];
  timeConflict?: boolean;
  vague?: boolean;
  needsWhere?: boolean;
  notInText?: boolean;
  cancelWord?: boolean;
  /** 이 장소가 나온 원문의 줄 번호들 (ParseResult.source 의 자리). */
  sourceLines?: number[];
  /** 끝나는 시각이 따로 있던 곳. 지웠다가 다시 적을 때 칸이 사라지지 않게 한다. */
  hadEnd?: boolean;
}

/** 일정에서 추출된 항공편 (예약 메모 자동 첨부용). */
interface ParsedFlight {
  flightNo: string;
  timeHint: string;
  date: string | null;
}

/** /api/mood-parse-schedule 성공 응답. */
interface ParseResult {
  readBy: 'shape' | 'ai';
  memos: string[];
  missing: PasteMissing[];
  /** 이 동선을 읽어 낸 글. 지금 적힌 글과 다르면 예약하지 않는다. */
  text: string;
  stops: ParsedStop[];
  serviceGuess: MoodServiceType;
  hasDirector: boolean;
  hasAirport: boolean;
  /** 어느 공항으로 보이는지 — 정액이 다름(ICN 110,000 / GMP 80,000). 공항 신호 없으면 null. */
  airportCodeGuess?: MoodAirportCode | null;
  /** 공항 픽업/샌딩 추정 — 공항 지점 없으면 null (2026-07-27). */
  airportDirectionGuess?: 'pickup' | 'sending' | null;
  /** AI 응답이 잘려 부분 회수됨 — 뒤쪽 일정 누락 가능(운영자 원문 대조 필수). */
  truncated?: boolean;
  /** 추출된 항공편 (없으면 []). */
  flights?: ParsedFlight[];
  /** 날짜 묶음 — 2개 이상이면 날짜별 예약 분리 UI. */
  days: PasteDay[];
  leftoverTimes: string[];
  leftoverDates: string[];
  signals: PasteSignal[];
  cancelled: string[];
  /** 붙여넣은 글을 줄마다. 예약 전 마지막 확인에서 동선과 나란히 보여 준다. */
  source: string[];
}

/** 붙여넣은 일정의 지금 모습. 현황에 다녀와도 남도록 포털이 들고 있는다(기기에는 저장하지 않는다). */
export interface MoodPasteDraft {
  editedNotes?: Record<string, string>;
  clientId: string;
  text: string;
  result: ParseResult | null;
  stops: ParsedStop[];
  activeDay: string | null;
  bookedDays: string[];
  bookedFor: Record<string, string[]>; // 원문 날짜별 실제 예약일
  handledBookings?: { id: string; date: string; revision: number }[];
  requestedFor?: Record<string, string>; // 변경을 요청한 날짜. 아직 확정된 날짜가 아니다.
  serviceType: MoodServiceType;
  airportCode: MoodAirportCode;
  airportDirection: 'pickup' | 'sending';
  autoFilled: { startTime: boolean; duration: boolean };
  touched: Touched;
  date: string;
  startTime: string;
  durationHours: number;
  courseMoodPercentages: number[];
  dayChoices: Record<string, DayChoice>;
  /** 이 화면에서 예약했거나, 보냈는데 답을 못 받은 실제 날짜. 다시 분석해도 남는다. */
  bookedDates: string[];
  lostDates: string[];
  /** 답을 못 받은 예약이 무엇이었는지("오전 9:00, 8시간"). 다시 보낼 때 다르면 보인다. */
  lostNotes: Record<string, string>;
  /** 답을 못 받은 예약의 요청 번호. 내용을 고쳐 다시 보내도 같은 번호로 가야 두 번 잡히지 않는다. */
  lostKeys: Record<string, { key: string; dayKey?: string; text: string }>;
  /** 예약 내용 → 요청 번호. 다른 날을 예약하고 돌아와 같은 내용을 다시 눌러도 서버가 같은 예약으로 알아본다. */
  requests: Record<string, string>;
}

export interface MoodPasteKeeper { load: () => MoodPasteDraft | null; save: (draft: MoodPasteDraft | null) => void }

interface Touched { date?: boolean; startTime?: boolean; duration?: boolean; durationFor?: number | null }

/** 한 날짜에서 사람이 고른 값. 다른 날을 예약하고 돌아와도 고친 것이 풀리지 않는다. */
interface DayChoice {
  serviceType: MoodServiceType;
  airportCode: MoodAirportCode;
  airportDirection: 'pickup' | 'sending';
  autoFilled: { startTime: boolean; duration: boolean };
  touched: Touched;
  date: string;
  startTime: string;
  durationHours: number;
  courseMoodPercentages: number[];
}

/** MoodRouteMap 에 넘기는 경로 데이터 (지도 경로 선용). */
interface RouteData {
  km: number;
  durationMin: number;
  path: [number, number][];
  points: Array<{ lat: number; lng: number; role: 'origin' | 'waypoint' | 'destination'; index?: number }>;
}

const SERVICE_LABEL: Record<MoodServiceType, string> = { vehicle: '차량', airport: '공항', manager: '매니저' };
const SERVICE_ORDER: MoodServiceType[] = ['vehicle', 'manager', 'airport'];

/** action → 한글 배지 텍스트/색. */
const ACTION_BADGE: Record<ParsedStop['action'], { text: string; bg: string; fg: string }> = {
  pickup: { text: '픽업', bg: 'rgba(34,197,94,0.18)', fg: '#86efac' },
  dropoff: { text: '드롭', bg: 'rgba(239,68,68,0.18)', fg: '#fca5a5' },
  arrive: { text: '도착', bg: 'rgba(255,255,255,0.20)', fg: '#ffe08a' },
  via: { text: '경유', bg: 'rgba(245,158,11,0.18)', fg: '#fcd34d' },
};

function initializeParsedStopSchedule(stop: ParsedStop): ParsedStop {
  const time = normalizeMoodRouteTime(stop.timeHint);
  return {
    ...stop,
    hadEnd: Boolean(stop.leaveTime),
    scheduleArrivalTime: stop.action === 'pickup' && !stop.leaveTime ? null : time,
    schedulePickupTime: normalizeMoodRouteTime(stop.leaveTime) || (stop.action === 'pickup' ? time : null),
  };
}

/** AI 행동 힌트는 초깃값으로만 쓰고, 최종 역할(출발/경유/도착)을 안전하게 강제한다. */
function routeScheduleFromParsedStops(list: ParsedStop[], startTime: string): MoodRouteScheduleStop[] {
  const lastIndex = list.length - 1;
  const raw = list.map((stop, index) => {
    const hint = normalizeMoodRouteTime(stop.timeHint);
    const arrivalTime = stop.scheduleArrivalTime === undefined
      ? (stop.action === 'pickup' ? null : hint)
      : stop.scheduleArrivalTime;
    const pickupTime = stop.schedulePickupTime === undefined
      ? (stop.action === 'pickup' ? hint : null)
      : stop.schedulePickupTime;
    if (index === 0) return { arrivalTime: null, pickupTime: normalizeMoodRouteTime(startTime) };
    if (index === lastIndex) return { arrivalTime: arrivalTime || pickupTime || hint, pickupTime: null };
    return { arrivalTime, pickupTime };
  });
  return normalizeMoodRouteSchedule(raw, list.length, startTime);
}

/** 한국의 오늘. 해외에서 열어도 서버와 같은 날을 오늘로 본다. */
function todayISO(): string {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}

/** 시각이나 태우고 내리는 말이 있는 줄. 이런 줄이 예약에 없으면 눈에 띄게 한다. */
const TELLS_MOVE = /\d{1,2}\s*(?::\s*\d{2}|시(?!\s*간))|픽업|드랍|드롭|샌딩|경유|도착/;

interface MoodAiBookingProps {
  clientId: string;
  bookings?: MoodBooking[];
  truncated?: boolean;
  balanceKRW?: number;
  isAdmin?: boolean;
  canApprove?: boolean;
  bookingAvailability?: MoodBookingAvailability | null;
  onBooked: () => void;
  onViewStatus?: () => void;
  /** 적던 일정을 맡아 두는 곳. 화면이 닫혔다가 다시 열려도 이어진다. */
  keeper?: MoodPasteKeeper;
}

const DEFAULT_START = '10:00';

export function MoodAiBooking({
  clientId, bookings = [], truncated, balanceKRW = 0, isAdmin, canApprove,
  bookingAvailability, onBooked, onViewStatus, keeper,
}: MoodAiBookingProps) {
  // 현황에 다녀오면 이 화면은 새로 그려진다. 적던 것이 남아 있으면 거기서 이어 간다. 다른 회사의 것은 쓰지 않는다.
  const [kept] = useState<MoodPasteDraft | null>(() => {
    const draft = keeper?.load() || null;
    return draft && draft.clientId === clientId ? draft : null;
  });
  const [text, setText] = useState(kept?.text || '');
  const [parsing, setParsing] = useState(false);
  const [parseErr, setParseErr] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResult | null>(kept?.result || null);
  // 파싱된 stops 를 로컬 편집 가능하게 복사 (geocode 실패 주소 직접입력용).
  const [stops, setStops] = useState<ParsedStop[]>(kept?.stops || []);
  // 이미 확인된 장소를 다른 지점으로 바꾸려고 적는 검색어. 고르기 전에는 장소의 주소를 건드리지 않는다.
  const [queries, setQueries] = useState<Record<number, string>>({});
  // 운영자가 직접입력한 주소로 재지오코딩 로딩 상태 (order → boolean).
  const [fixingOrder, setFixingOrder] = useState<number | null>(null);
  // 실패 stop 장소검색(2026-07-04 A-2) — order별 후보 목록
  const [searchHits, setSearchHits] = useState<{ order: number; items: Array<{ name: string; address: string; lat: number; lng: number }> } | null>(null);
  const [searchBusy, setSearchBusy] = useState<number | null>(null);
  // 실도로 경로 조회 결과의 요금 입력값(A-3) — 예상 금액에 거리·톨 반영(청구는 서버 SSOT)
  const [routeKm, setRouteKm] = useState(0);
  const [routeToll, setRouteToll] = useState(0);
  // 공항 경유 우회거리(km) — 경유포함 − 직행 (2026-07-05). 공항 예상 금액 detour 요금.
  const [airportDetourKm, setAirportDetourKm] = useState(0);
  // 날짜별 예약 분리(2026-07-05 PR3) — 일정에 날짜가 2개 이상이면 activeDay 로 그룹 선택,
  // 선택 그룹의 stops 만 경로/예약에 사용. null = 전체(단일 날짜 or 날짜 없음).
  const [activeDay, setActiveDay] = useState<string | null>(kept?.activeDay || null);
  const [bookedFor, setBookedFor] = useState<MoodPasteDraft['bookedFor']>(kept?.bookedFor || {});
  const [handledBookings, setHandledBookings] = useState(kept?.handledBookings || []);
  const rememberBooking = useCallback((id: unknown, date: string, revision: number) => {
    if (typeof id !== 'string' || !id.trim() || !Number.isInteger(revision)) return;
    setHandledBookings(prev => [...prev.filter(b => b.id !== id), { id, date, revision }]);
  }, []);
  // 요청 성공부터 새 목록이 도착할 때까지만 이전 목록의 해당 항목을 잠근다.
  const [awaitingRefresh, setAwaitingRefresh] = useState<MoodBooking[]>([]);
  const [requestedFor, setRequestedFor] = useState(kept?.requestedFor || {});
  const [bookedDates, setBookedDates] = useState<string[]>(kept?.bookedDates || []);
  const [lostDates, setLostDates] = useState<string[]>(kept?.lostDates || []);
  const [lostNotes, setLostNotes] = useState<Record<string, string>>(kept?.lostNotes || {});
  const lostKeysRef = useRef<MoodPasteDraft['lostKeys']>(kept?.lostKeys || {});
  const [confirming, setConfirming] = useState(false); // 예약 전 마지막 확인을 보고 있는가
  const [dayChoices, setDayChoices] = useState<Record<string, DayChoice>>(kept?.dayChoices || {});
  // '같은 내용으로 한 건 더'를 눌렀는가. 그때는 이미 예약했다고 다시 묻지 않는다.
  const [oneMore, setOneMore] = useState(''); // 그 날짜에만 통한다

  // 서비스 확정 (AI 추천을 기본값으로).
  const [serviceType, setServiceType] = useState<MoodServiceType>(kept?.serviceType || 'manager');
  // 어느 공항인지 — 정액이 다름(인천 110,000 / 김포 80,000). AI 가 김포를 감지하면 기본 선택,
  // 운영자가 최종 확정. 실제 청구는 서버가 이 코드로 재계산.
  const [airportCode, setAirportCode] = useState<MoodAirportCode>(kept?.airportCode || MOOD_DEFAULT_AIRPORT_CODE);
  // 공항 픽업/샌딩 — 이전엔 AI 예약이 이 값을 아예 안 보내서 서버가 전부 'pickup' 으로
  // 저장했다(출국 건이 픽업으로 기록되던 실버그). AI 추정을 기본값으로, 운영자가 확정.
  const [airportDirection, setAirportDirection] = useState<'pickup' | 'sending'>(kept?.airportDirection || 'pickup');
  // AI 가 시각을 읽어 시작시각·이용시간을 자동으로 채웠는지 — 💰 확인 배지 노출용.
  const [autoFilled, setAutoFilled] = useState<{ startTime: boolean; duration: boolean }>(kept?.autoFilled || { startTime: false, duration: false });
  // 사람이 직접 고친 칸 — 그 칸은 다시 묻지 않는다.
  const [touched, setTouched] = useState<Touched>(kept?.touched || {});
  // '확인했어요'를 누른 때의 확인할 것들. 내용이 달라지면 다시 받는다.
  const [checkedKey, setCheckedKey] = useState('');

  // 날짜/시각/시간
  const [date, setDate] = useState(kept?.date || todayISO());
  const [startTime, setStartTime] = useState(kept ? kept.startTime : DEFAULT_START);
  const [baseHours, setBaseHours] = useState(kept?.durationHours || MOOD_MIN_DURATION_HOURS);
  const [editedNotes, setEditedNotes] = useState(kept?.editedNotes || {});

  // 예약 상태
  const [route, setRoute] = useState<RouteData | null>(null);
  const [booking, setBooking] = useState(false);
  const [bookingComplete, setBookingComplete] = useState(false);
  const [bookMsg, setBookMsg] = useState<{ kind: 'ok' | 'err'; text: string; retried?: boolean } | null>(null);
  // '한 건 더'나 금액이 바뀌었다는 답 바로 뒤에, 같은 자리의 '이대로 예약'까지 연달아 눌리지 않게 한다.
  const rested = useTapRest(`${bookingComplete}|${bookMsg?.text || ''}`, 'money');
  const [courseMoodPercentages, setCourseMoodPercentages] = useState<number[]>(kept?.courseMoodPercentages || []);
  const bookingBlockStatus = getMoodBookingBlockStatus(date, startTime, bookingAvailability);
  const bookingBlocked = bookingBlockStatus.blocked;
  const dateRestriction = getMoodBookingDateRestriction(date, bookingAvailability);
  const timeLimitedButAllowed = Boolean(startTime)
    && Boolean(dateRestriction)
    && !dateRestriction?.fullDay
    && !bookingBlocked;

  const inputStyle = { background: C.inputBg, border: C.inputBorder, color: C.text } as const;

  const isFixedPrice = serviceType === 'airport';

  // 활성 날짜 그룹의 stops — 날짜 미상(date 없음) stop 은 어느 그룹에나 포함(안전측: 누락 방지).
  const visibleStops = useMemo(
    () => stopsOfDay(stops, activeDay),
    [stops, activeDay],
  );
  const visibleRouteSchedule = useMemo(
    () => routeScheduleFromParsedStops(visibleStops, startTime),
    [visibleStops, startTime],
  );

  // 이 예약(활성 그룹)에 첨부할 항공편 메모 — "✈️ KE765 15:10". 날짜 있는 항공편은 그룹 일치만.
  const flightNote = useMemo(() => {
    const flights = result?.flights || [];
    const relevant = activeDay ? flights.filter((f) => !f.date || f.date === activeDay) : flights;
    if (!relevant.length) return '';
    return relevant.map((f) => `✈️ ${f.flightNo}${f.timeHint ? ` ${f.timeHint}` : ''}`).join(' · ');
  }, [result, activeDay]);
  // 빈칸도 사람이 고른 메모다. 다시 분석하거나 다른 날을 보고 와도 그대로 둔다.
  const noteKey = activeDay || 'single';
  const peopleNotes = visibleStops.flatMap((stop, i) => {
    const people = peopleLine(stop);
    const time = i === 0 ? startTime : stop.timeHint;
    return people ? [`${time ? time + ' ' : ''}${stop.label}: ${people}`] : [];
  });
  const gates = visibleStops.flatMap(stop => {
    const gate = stop.label.match(/[동서남북정]문(?=\s*앞$|$)/)?.[0];
    return gate && !(stop.address || '').includes(gate) ? [stop.label] : [];
  });
  const note = cleanPasteNote(editedNotes[noteKey] === undefined
    ? [flightNote, ...new Set(gates), ...peopleNotes].filter(Boolean).join('\n') : editedNotes[noteKey]);

  // 글에서 못 읽었거나 미루어 읽은 것 — 예약 전에 사람이 한 번 확인한다.
  const timing = useMemo(
    () => readPasteTiming(visibleStops, { minHours: MOOD_MIN_DURATION_HOURS, maxHours: MOOD_MAX_DURATION_HOURS }, touched.startTime ? startTime : null),
    [visibleStops, touched.startTime, startTime],
  );
  const day = result ? result.days.find((d) => d.key === activeDay) || (result.days.length === 1 ? result.days[0] : null) : null;
  const leg = useMemo(() => {
    if (isFixedPrice || timing.issue !== 'end' || exceedsWaypointCap(visibleStops.length)
      || visibleStops.some((s) => !s.geocodeOk || s.lat == null || s.lng == null)) return null;
    return dropoffLeg(visibleStops);
  }, [isFixedPrice, timing.issue, visibleStops]);
  const [measured, setMeasured] = useState<{ leg: typeof leg; minutes: number } | null>(null);
  const measuring = Boolean(leg && measured?.leg !== leg);
  const dropoff = leg && measured?.leg === leg ? estimateDropoff(leg, timing, measured.minutes) : null;
  const durationHours = dropoff && !touched.duration
    ? Math.min(MOOD_MAX_DURATION_HOURS, Math.max(MOOD_MIN_DURATION_HOURS, dropoff.hours)) : baseHours;
  const editHours = (hours: number) => {
    if (!Number.isFinite(hours)) return;
    setBaseHours(Math.min(MOOD_MAX_DURATION_HOURS, Math.max(MOOD_MIN_DURATION_HOURS, Math.round(hours))));
    setAutoFilled((p) => ({ ...p, duration: false }));
    setTouched((p) => ({ ...p, duration: true, durationFor: timing.durationHours }));
    if (leg) setCheckedKey('');
  };
  // 거리와 통행료는 전체 경로에서만 받는다. 하차 경로는 이용 시간만 제안한다.
  const estimate = useMemo(
    () => computeMoodTotalKRW({ serviceType, durationHours, km: routeKm, tollKRW: routeToll, airportDetourKm, airportCode }),
    [serviceType, durationHours, routeKm, routeToll, airportDetourKm, airportCode],
  );
  const first = visibleStops[0];
  const last = visibleStops[visibleStops.length - 1];
  const missing = (day?.missing || result?.missing)?.filter((field) => {
    if (field === 'origin') return !first?.added;
    if (field === 'destination') return !last?.added;
    if (field === 'start') return true;
    return !day?.date;
  });
  const lostDate = lostDates.find((d) => d === date) || lostDates.find((d) => touched.date || d === nextIsoDate(date) || date === nextIsoDate(d)) || '';
  const checks = result ? reviewPaste({
    stops: visibleStops, day, date, startTime, durationHours, timing, service: serviceType, touched, missing, dropoff,
    leftoverTimes: result.leftoverTimes, leftoverDates: result.leftoverDates, signals: result.signals, cancelled: result.cancelled, truncated: result.truncated, today: todayISO(),
    alreadyBooked: oneMore !== date && bookedDates.includes(date),
    // 답을 못 받은 뒤 날짜만 바꿔 보내면 두 날짜에 잡힐 수 있다.
    // 밤 12시를 넘기거나 하루를 옮겨 다시 보내는 것일 수도 있어서, 앞뒤 날도 알린다.
    answerLost: lostDate,
    lostNote: lostNotes[lostDate] || '',
  }) : [];
  // 글을 고쳤으면 아래 동선은 앞 글의 것이다. 다시 분석하기 전에는 예약하지 않는다.
  const textChanged = result != null && text.trim() !== result.text;
  // 여러 날이면 추천도 그날 것으로 보여 준다. 하루뿐이면 서버 추천.
  const advice: PasteServiceGuess = result && activeDay === null
    ? { service: result.serviceGuess, airportCode: result.airportCodeGuess || null, airportDirection: result.airportDirectionGuess || null }
    : guessDayService(visibleStops);
  const checksKey = [startTime, dropoff ? [leg?.query, date, serviceType].join('|') : '', ...checks.map((c) => c.text)].join('\n');
  const chooseStart = !startTime || timing.issue === 'ambiguous';
  const needsCheck = chooseStart || (checks.length > 0 && checkedKey !== checksKey);

  // 입력칸의 기본값(오늘, 10시)은 글에서 읽은 날짜·시각이 아니다.
  const changeDate = (day?.date || touched.date) ? date : '';
  const changeStart = (touched.startTime || (timing.startTime && !missing?.includes('start'))) ? startTime : '';
  const addresses = visibleStops.map((s) => (s.address || '').trim());
  const now = useNow(15000);
  const candidates = result && !textChanged && !parsing && !bookingComplete
    ? pasteCandidates(bookings, clientId, changeDate, addresses, now, awaitingRefresh)
      .filter(({ booking, locked }) => locked || !handledBookings.some(saved =>
        saved.id === booking.id && saved.date === booking.date && saved.revision === (booking.revision || 0)))
    : [];
  const scope = JSON.stringify([clientId, activeDay, date, lostDate, Boolean(truncated), candidates.map(({ booking: b, previous, proposed, locked }) =>
    [b.id, b.revision, b.date, b.startTime, b.serviceType, b.durationHours, previous, b.routeSchedule, proposed, locked])]);
  const [choiceScope, setChoiceScope] = useState(scope);
  const [choice, setChoice] = useState<'separate' | { booking: MoodBooking; preview: MoodSchedulePreview } | null>(null);
  // 앞서 열어 둔 마지막 확인도 함께 닫는다. 날짜를 되돌려도 예전 선택이 살아나지 않는다.
  if (choiceScope !== scope) {
    setChoiceScope(scope);
    setChoice(null);
    setConfirming(false);
  }
  const choosing = candidates.length > 0 && choice !== 'separate';
  const changing = choice && choice !== 'separate' ? choice : null;
  const changeBlocked = chooseStart ? '먼저 시작 시각을 골라 주세요.' : exceedsWaypointCap(visibleStops.length)
    ? `장소가 ${visibleStops.length}곳이라 변경 창에 옮길 수 없어요. 7곳 이하로 나눠 주세요.`
    : visibleStops.length < 2 || visibleStops.some((s, i) => !s.geocodeOk || !addresses[i])
      ? '바꾸려면 출발지부터 도착지까지 주소를 확인해 주세요.' : '';
  const openChange = (target: MoodBooking) => {
    if (booking || changeBlocked || hasMoodBookingStarted(target.date, target.startTime)) return;
    const warnings = checks.filter(({ code }) => !['already-booked', 'answer-lost', 'date-missing', 'time-start'].includes(code)).map((check) => check.text);
    if (!changeDate) warnings.push(`날짜는 기존 예약대로 ${sayDate(target.date)}로 두었어요.`);
    if (!changeStart) warnings.push(`출발 시각은 기존 예약대로 ${sayTime(target.startTime)}로 두었어요.`);
    const people = peopleNotes.join('\n');
    if (people) warnings.push(`${note === people ? '타고 내리는 사람과 예약 메모는' : '타고 내리는 사람은'} 옮겨지지 않아요. ${people}`);
    if (note && note !== people) warnings.push(`예약 메모는 옮겨지지 않아요. ${note}`);
    if (result?.memos.length) warnings.push(`말로 적은 부탁은 옮겨지지 않아요. ${result.memos.join(' · ')}`);
    const lost = sourceLines.filter((line) => line.lost);
    if (lost.length) warnings.push(`동선에 없는 줄을 확인해 주세요.\n${lost.map((line) => cleanPasteNote(line.text)).join('\n')}`);
    const service = isFixedPrice ? `${MOOD_AIRPORT_LABEL[airportCode]} ${airportDirection === 'sending' ? '샌딩' : '픽업'}` : `${SERVICE_LABEL[serviceType]} ${durationHours}시간`;
    warnings.push(`붙여넣은 일정의 서비스(${service})와 비용 분담은 옮겨지지 않아요. 적용 뒤 확인해 주세요.`);
    const effectiveStart = changeStart || target.startTime;
    setConfirming(false);
    setChoice({
      booking: target,
      preview: {
        source: 'paste', date: changeDate || target.date, startTime: effectiveStart, addresses,
        routeSchedule: routeScheduleFromParsedStops(visibleStops, effectiveStart), warnings,
      },
    });
  };

  // geocode 실패로 예약 차단해야 하는 stop 이 남아 있는지 (활성 그룹만 — 다른 날짜 실패가 이 예약을 막지 않게).
  const hasBlockingStop = useMemo(() => visibleStops.some((s) => !s.geocodeOk), [visibleStops]);

  // 파싱 결과가 있고, geocode 성공 stop 이 2개 이상이면 예약 가능(출발·도착 필요).
  const geoStops = useMemo(() => visibleStops.filter((s) => s.geocodeOk && s.lat != null && s.lng != null), [visibleStops]);
  // 경유지(출발·도착 제외 중간 지점)는 네이버 경로 API 최대 5개. 초과 시 거리요금이 조용히
  // 0원(base-only)으로 청구되므로 예약 차단(과소청구 방지). = geoStops 8개 초과.
  const tooManyWaypoints = exceedsWaypointCap(geoStops.length);
  const hasTooFewStops = result != null && !hasBlockingStop && geoStops.length < 2;
  const canBook = result != null && !chooseStart && !choosing && !changing && !parsing && !measuring && !textChanged && visibleStops.length > 0 && !hasBlockingStop && geoStops.length >= 2 && !tooManyWaypoints;
  const shareItems = geoStops.map((stop, index) => ({
    address: (stop.address || stop.label || '').trim(),
    percentageIndex: index,
  })).filter((item) => item.address);

  const visibleCourseMoodPercentages = Array.from({ length: geoStops.length }, (_, index) => (
    courseMoodPercentages[index] === undefined
      ? (serviceType === 'airport' ? 50 : 100)
      : courseMoodPercentages[index]
  ));

  // ── 지도용 경로 데이터 구성 (좌표 있는 stops → origin/waypoint/destination) ──
  const buildMapRoute = useCallback((list: ParsedStop[]) => {
    const pts = list.filter((s) => s.geocodeOk && s.lat != null && s.lng != null);
    if (pts.length < 2) return null;
    const points: RouteData['points'] = pts.map((s, i) => ({
      lat: s.lat as number,
      lng: s.lng as number,
      role: i === 0 ? 'origin' : i === pts.length - 1 ? 'destination' : 'waypoint',
      index: i === 0 || i === pts.length - 1 ? undefined : i - 1,
    }));
    return { km: 0, durationMin: 0, path: [] as [number, number][], points };
  }, []);

  // ── 실도로 경로(A-3, 2026-07-04) — 좌표 전부 확보되면 네이버 길찾기(자동차)로
  //    실제 도로 경로선+km·톨 조회. 직선(핀 연결)은 로딩/실패 폴백으로만.
  const routeSeq = useRef(0);
  const bookingRequestsRef = useRef<Record<string, string>>(kept?.requests || {});
  const bookingInFlightRef = useRef(false);
  /* eslint-disable react-hooks/set-state-in-effect -- route state follows whether the parsed stop list is usable */
  useEffect(() => {
    const usable = visibleStops.filter((st) => st.geocodeOk && st.lat != null && st.lng != null);
    if (usable.length < 2 || visibleStops.some((st) => !st.geocodeOk)) {
      routeSeq.current += 1; // 앞 동선의 늦은 답이 이 금액에 얹히지 않게
      setRouteKm(0); setRouteToll(0); setAirportDetourKm(0);
      return;
    }
    const isAirport = serviceType === 'airport';
    const seq = ++routeSeq.current;
    // 길을 못 재면 앞 동선의 거리 요금을 남기지 않는다.
    const clearFare = () => { setRouteKm(0); setRouteToll(0); setAirportDetourKm(0); };
    const t = window.setTimeout(async () => {
      try {
        // 그룹 전환 직후엔 우선 직선(핀 연결)으로 갱신 — 실도로 응답 오면 교체.
        setRoute(buildMapRoute(visibleStops));
        const o = (usable[0].address || usable[0].label || '').trim();
        const d = (usable[usable.length - 1].address || usable[usable.length - 1].label || '').trim();
        const wp = usable.slice(1, -1).map((st) => (st.address || st.label || '').trim()).filter(Boolean);
        if (!o || !d) return;
        const viaParams = new URLSearchParams({ origin: o, destination: d });
        if (wp.length) viaParams.set('waypoints', wp.join('|'));
        if (isAirport) {
          // 공항: 직행이면 정액(detour 0). 경유 있으면 경유포함−직행 우회거리(백엔드 SSOT 동일).
          if (!wp.length) {
            if (seq === routeSeq.current) { setAirportDetourKm(0); setRouteKm(0); setRouteToll(0); }
            return;
          }
          const [viaRes, directRes] = await Promise.all([
            authFetch(`/api/mood-route?${viaParams.toString()}`),
            authFetch(`/api/mood-route?${new URLSearchParams({ origin: o, destination: d }).toString()}`),
          ]);
          const [vj, dj] = await Promise.all([viaRes.json().catch(() => ({})), directRes.json().catch(() => ({}))]);
          if (seq !== routeSeq.current) return;
          if (vj?.ok && dj?.ok) {
            const via = vj.data || {};
            if (Array.isArray(via.path) && via.path.length) {
              setRoute({ km: Number(via.km || 0), durationMin: Number(via.durationMin || 0), path: via.path, points: via.points || [] });
            }
            setAirportDetourKm(Math.max(0, (Number(via.km) || 0) - (Number(dj.data?.km) || 0)));
            setRouteKm(0); setRouteToll(0); // 공항은 km 요금 대신 우회거리만
          } else clearFare();
        } else {
          const res = await authFetch(`/api/mood-route?${viaParams.toString()}`);
          const json = await res.json().catch(() => ({}));
          if (seq !== routeSeq.current) return; // 최신 요청만
          const data = json?.ok ? json.data : null;
          if (data && Array.isArray(data.path) && data.path.length) {
            setRoute({ km: Number(data.km || 0), durationMin: Number(data.durationMin || 0), path: data.path, points: data.points || [] });
            setRouteKm(Number(data.km || 0));
            setRouteToll(Number(data.tollKRW || 0));
          } else clearFare();
          setAirportDetourKm(0);
        }
      } catch {
        /* 실패 시 지도는 기존 직선 폴백 유지 */
        if (seq === routeSeq.current) clearFare();
      }
    }, 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleStops, serviceType]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!leg) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      let minutes = 0;
      try {
        const res = await authFetch(`/api/mood-route?${leg.query}`);
        const json = await res.json();
        if (res.ok !== false && json?.ok) minutes = json.data?.durationMin;
      } catch { /* 길을 못 재면 기존 끝 시각 질문을 남긴다. */ }
      if (current) {
        setCheckedKey('');
        setMeasured({ leg, minutes });
      }
    }, 500);
    return () => { current = false; window.clearTimeout(timer); };
  }, [leg]);

  // ── 장소검색(A-2, 2026-07-04) — 실패 stop 을 수기예약 '🔍 주소'처럼 검색→후보→선택 ──
  const handlePlaceSearch = useCallback(async (order: number, query: string) => {
    const q = query.trim();
    if (q.length < 2) { setBookMsg({ kind: 'err', text: '검색어를 2자 이상 입력하세요.' }); return; }
    setSearchBusy(order);
    setSearchHits(null);
    try {
      const res = await fetch(`/api/place-search?query=${encodeURIComponent(q)}&limit=5&lang=ko`);
      const json = await res.json().catch(() => ({}));
      const items = (Array.isArray(json?.items) ? json.items : [])
        .filter((it: { lat?: number; lng?: number }) => Number.isFinite(Number(it.lat)) && Number.isFinite(Number(it.lng)))
        .slice(0, 5)
        .map((it: { name?: string; roadAddress?: string; address?: string; lat: number; lng: number }) => ({
          name: String(it.name || ''), address: String(it.roadAddress || it.address || ''), lat: Number(it.lat), lng: Number(it.lng),
        }));
      if (!items.length) { setBookMsg({ kind: 'err', text: '검색 결과가 없습니다 — 다른 이름이나 도로명주소로 시도하세요.' }); return; }
      setSearchHits({ order, items });
    } catch {
      setBookMsg({ kind: 'err', text: '장소 검색 실패 — 잠시 후 다시.' });
    } finally {
      setSearchBusy(null);
    }
  }, []);

  const handlePickPlace = useCallback((order: number, hit: { name: string; address: string; lat: number; lng: number }) => {
    setStops((prev) => prev.map((st) => (st.order === order
      // 라벨도 고른 장소 이름으로 갱신 — 성공 stop 을 다른 지점으로 바꿀 때 옛 이름이 남으면
      // 화면엔 '신라호텔'인데 좌표는 다른 곳인 상태가 되어 운영자가 오인한다.
      ? { ...st, label: hit.name || st.label, address: hit.address || hit.name, writtenAddress: undefined, lat: hit.lat, lng: hit.lng, geocodeOk: true, searchGuessed: false, guessedPlaceName: undefined, vague: false, needsWhere: false, notInText: false }
      : st)));
    setSearchHits(null);
    setQueries({});
  }, []);

  // 하루치 동선 → 날짜, 시작 시각, 이용 시간. 날짜를 바꾸거나 새로 분석하거나 장소를 뺄 때마다 그날 것으로 다시 채운다.
  // 못 읽은 칸은 앞 일정이나 앞 날짜의 값을 남기지 않고 기본값으로 돌린다 — 남기면 어제의 8시간이 오늘 요금이 된다.
  const applyTiming = useCallback((list: ParsedStop[], written: string | null | undefined, keep: Touched = {}, start = '', hoursNow = MOOD_MIN_DURATION_HOURS) => {
    const read = readPasteTiming(list, { minHours: MOOD_MIN_DURATION_HOURS, maxHours: MOOD_MAX_DURATION_HOURS }, keep.startTime ? start : null);
    // "1/8 밤 12시 출발"은 1/9 0시다. 적힌 날짜로 두면 하루 일찍 잡힌다.
    if (!keep.date) setDate(written ? (read.startsNextDay ? nextIsoDate(written) : written) : todayISO());
    if (!keep.startTime) setStartTime(read.issue === 'ambiguous' ? '' : read.startTime || DEFAULT_START);
    if (!keep.duration) setBaseHours(read.durationHours || Math.min(MOOD_MAX_DURATION_HOURS, Math.max(hoursNow, read.spanHours || 0)));
    setAutoFilled({
      startTime: !keep.startTime && read.startTime !== null,
      duration: !keep.duration && read.durationHours !== null,
    });
  }, []);
  const writtenDate = day?.date;
  const dayKey = day?.key;
  const editStart = (value: string) => {
    const next = { ...touched, startTime: true };
    setStartTime(value);
    setTouched(next);
    applyTiming(visibleStops, writtenDate, next, value, durationHours);
  };

  // ── 동선 직접 편집 (2026-07-27) ────────────────────────────────
  // AI 가 뽑은 결과를 화면에서 고칠 수 없어서, 한 곳만 틀려도 수기 예약으로 다시 하던 문제.
  // 💰 삭제·추가·순서변경은 출발/경유/도착 구성을 바꿔 거리요금이 달라진다 —
  //    실제 청구는 서버가 이 목록으로 다시 측정하므로(P311) 화면 조작만으로 과소청구는 안 된다.
  const removeStop = useCallback((order: number) => {
    const next = stops.filter((s) => s.order !== order);
    const list = stopsOfDay(next, activeDay);
    setStops(next);
    setRoute(buildMapRoute(list));
    setSearchHits(null);
    // 첫 장소나 마지막 장소를 빼면 출발 시각과 이용 시간도 달라진다. 사람이 고친 칸은 그대로 둔다.
    applyTiming(list, writtenDate, touched, startTime);
    // 비용 나눔은 장소를 따라간다. 자리 번호로 두면 다음 장소가 뺀 장소의 비율을 물려받는다.
    const at = geoStops.findIndex((s) => s.order === order);
    if (at >= 0) setCourseMoodPercentages((prev) => prev.filter((_, i) => i !== at));
  }, [stops, geoStops, activeDay, writtenDate, touched, startTime, buildMapRoute, applyTiming]);

  /** 화면에 보이는 장소들의 순서를 바꾼다. 다른 날짜의 장소는 제자리에 둔다. */
  const reorderVisible = useCallback((arrange: (list: ParsedStop[]) => ParsedStop[]) => {
    const next = arrange(visibleStops);
    const shown = new Set(visibleStops);
    let at = 0;
    const renumbered = stops.map((s) => (shown.has(s) ? next[at++] : s)).map((s, idx) => ({ ...s, order: idx + 1 }));
    setStops(renumbered);
    setSearchHits(null);
    setQueries({});
    setCourseMoodPercentages((prev) => (prev.length
      ? next.filter((s) => geoStops.includes(s)).map((s) => prev[geoStops.indexOf(s)]).map((v) => (v === undefined ? (serviceType === 'airport' ? 50 : 100) : v))
      : prev));
    return renumbered;
  }, [stops, visibleStops, geoStops, serviceType]);

  /** delta=-1 위로 / +1 아래로. */
  const moveStop = useCallback((order: number, delta: number) => {
    const i = visibleStops.findIndex((s) => s.order === order);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= visibleStops.length) return;
    const all = reorderVisible((list) => {
      const next = list.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    // 첫 장소가 바뀌면 출발 시각도, 마지막 장소가 바뀌면 이용 시간도 달라진다.
    applyTiming(stopsOfDay(all, activeDay), writtenDate, touched, startTime, durationHours);
  }, [visibleStops, reorderVisible, applyTiming, activeDay, writtenDate, touched, startTime, durationHours]);

  /** 빈 장소 추가 — 좌표 없음(geocodeOk=false)이라 검색으로 채우기 전엔 예약이 차단된다. */
  const addStop = useCallback((role: 'origin' | 'destination' | 'via' = 'via') => {
    setStops((prev) => {
      const added: ParsedStop = {
        // 번호로 어느 장소인지 가린다. 가운데를 뺀 뒤 개수로 매기면 남은 장소와 번호가 겹쳐, 새 장소를 고를 때 그 장소까지 바뀐다.
        order: Math.max(0, ...prev.map((stop) => stop.order)) + 1,
        label: '새 장소',
        address: '',
        lat: null,
        lng: null,
        action: role === 'origin' ? 'pickup' : role === 'destination' ? 'dropoff' : 'via',
        added: true,
        matchedFromPlacebook: false,
        geocodeOk: false,
        scheduleArrivalTime: null,
        schedulePickupTime: null,
        // 활성 날짜 그룹에 속하도록 — 날짜 분리 UI 에서 새 장소가 사라지지 않게.
        dayKey: activeDay,
      };
      return role === 'origin' ? [added, ...prev] : [...prev, added];
    });
    if (role === 'origin') {
      setCourseMoodPercentages((prev) => prev.length ? [isFixedPrice ? 50 : 100, ...prev] : prev);
      if (!touched.startTime) setStartTime(DEFAULT_START);
    }
    setCheckedKey('');
  }, [activeDay, isFixedPrice, touched.startTime]);

  /** 장소의 시각을 고치면 순서, 자정 넘김, 이용 시간도 고친 시각으로 다시 본다. 사람이 정한 칸은 그대로 두고 어긋나면 묻는다. */
  const retime = useCallback((order: number, came: string, leaving: string, typedLeave = false) => {
    const at = visibleStops.findIndex((stop) => stop.order === order);
    if (at < 0) return;
    // 마지막 장소에 남는 시각은 끝나는 시각("14~18시 촬영")뿐이다. 도착보다 앞이면 버린다.
    const last = at === visibleStops.length - 1;
    // 끝나는 시각을 직접 적은 것이면 새벽이라도 버리지 않는다. 자정을 넘긴 것은 아래에서 가린다.
    const left = last && !typedLeave && (!visibleStops[at].scheduleArrivalTime || (leaving <= came && !visibleStops[at].leaveNextDay)) ? '' : leaving;
    const list = editStopTimes(visibleStops, at, came, left, startTime)
      .map((stop, i) => (i === at ? { ...stop, scheduleArrivalTime: came || null, schedulePickupTime: left || null } : stop));
    setStops((prev) => prev.map((stop) => (stop.order === order ? list[at] : stop)));
    // 고치다가 잠깐 앞뒤가 안 맞아도 이용 시간을 최소로 줄이지 않는다. 화면이 묻는 동안 있던 값을 둔다.
    applyTiming(list, writtenDate, touched, startTime, durationHours);
  }, [visibleStops, startTime, writtenDate, touched, durationHours, applyTiming]);

  const updateStopScheduleTime = useCallback((
    order: number,
    field: 'scheduleArrivalTime' | 'schedulePickupTime',
    value: string,
  ) => {
    const target = stops.find((stop) => stop.order === order);
    if (!target) return;
    const came = (field === 'scheduleArrivalTime' ? value : target.scheduleArrivalTime) || '';
    const left = (field === 'schedulePickupTime' ? value : target.schedulePickupTime) || '';
    retime(order, came, left, field === 'schedulePickupTime');
  }, [stops, retime]);

  const setStopWait = useCallback((order: number, minutes: number) => {
    const target = stops.find((stop) => stop.order === order);
    if (!target) return;
    const updated = setMoodRouteStopWaitMinutes({
      arrivalTime: target.scheduleArrivalTime || null,
      pickupTime: target.schedulePickupTime || null,
    }, minutes);
    retime(order, target.scheduleArrivalTime || '', updated.pickupTime || '');
  }, [stops, retime]);

  const openDay = useCallback((next: PasteDay | null, key: string | null, all: ParsedStop[], fallback?: PasteServiceGuess, chosen?: DayChoice) => {
    const list = stopsOfDay(all, key);
    setActiveDay(key);
    setChoice(null);
    setConfirming(false);
    setOneMore('');
    setTouched({});
    setCheckedKey('');
    setSearchHits(null);
    setQueries({});
    setRoute(buildMapRoute(list));
    if (chosen) {
      setTouched(chosen.touched);
      setDate(chosen.date);
      setStartTime(chosen.startTime);
      setBaseHours(chosen.durationHours);
      setAutoFilled(chosen.autoFilled);
      setServiceType(chosen.serviceType);
      setAirportCode(chosen.airportCode);
      setAirportDirection(chosen.airportDirection);
      setCourseMoodPercentages(chosen.courseMoodPercentages);
      return;
    }
    setCourseMoodPercentages([]);
    applyTiming(list, next?.date);
    const guess = fallback || guessDayService(list);
    setServiceType(guess.service);
    setAirportCode(normalizeAirportCode(guess.airportCode));
    setAirportDirection(guess.airportDirection || 'pickup');
  }, [applyTiming, buildMapRoute]);

  // ── ① 일정 분석 ──────────────────────────────────────────
  const handleParse = useCallback(async () => {
    const t = text.trim();
    if (!t) {
      setParseErr('일정 텍스트를 붙여넣어 주세요.');
      return;
    }
    // 답을 못 받은 예약이 있는데 같은 글을 다시 분석하면, 고친 시간이 풀려 다른 예약으로 한 번 더 나갈 수 있다.
    // 이 글의 날짜와 상관없는 날의 답을 기다리는 것이면 막지 않는다.
    const mine = result ? [date, ...result.days.map((d) => d.date), ...Object.values(dayChoices).map((c) => c.date)] : [];
    if (result && result.text === t && lostDates.some((d) => mine.some((m) => m && (m === d || nextIsoDate(m) === d)))) {
      setParseErr('답을 못 받은 예약이 있어 고친 내용을 그대로 두었어요. 현황에 없으면 아래에서 다시 예약해 주세요.');
      return;
    }
    setConfirming(false);
    setChoice(null);
    setParsing(true);
    setParseErr(null);
    setBookMsg(null);
    try {
      const res = await authFetch('/api/mood-parse-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json?.ok) {
        setResult(null);
        setStops([]);
        setRoute(null);
        setActiveDay(null);
        setParseErr(json?.error || `일정 분석 실패 (${res.status})`);
        return;
      }
      const parsedStops: ParsedStop[] = Array.isArray(json.stops)
        ? json.stops.map((stop: ParsedStop) => initializeParsedStopSchedule(stop))
        : [];
      const guess: MoodServiceType =
        json.serviceGuess === 'vehicle' || json.serviceGuess === 'airport' ? json.serviceGuess : 'manager';
      const parsedFlights: ParsedFlight[] = Array.isArray(json.flights) ? json.flights : [];
      const days: PasteDay[] = Array.isArray(json.days)
        ? json.days
        : (Array.isArray(json.dates) ? json.dates : []).map((d: string) => ({ key: d, date: d, text: d, unclear: '' as const }));
      const texts = (list: unknown) => (Array.isArray(list) ? list.map(String) : []);
      // 공항 신호가 없으면 null → 기본 인천. 있으면 서버 판정(김포/인천)을 기본 선택으로.
      const airportGuess: MoodAirportCode | null = json.airportCodeGuess === 'GMP' || json.airportCodeGuess === 'ICN'
        ? json.airportCodeGuess
        : null;
      const dirGuess: 'pickup' | 'sending' | null =
        json.airportDirectionGuess === 'sending' || json.airportDirectionGuess === 'pickup'
          ? json.airportDirectionGuess
          : null;
      setResult({
        readBy: json.readBy === 'shape' ? 'shape' : 'ai',
        missing: Array.isArray(json.missing) ? json.missing : [],
        memos: texts(json.memos),
        text: t, stops: parsedStops, serviceGuess: guess, hasDirector: !!json.hasDirector,
        hasAirport: !!json.hasAirport, airportCodeGuess: airportGuess, airportDirectionGuess: dirGuess,
        truncated: !!json.truncated, flights: parsedFlights, days,
        leftoverTimes: texts(json.leftoverTimes), leftoverDates: texts(json.leftoverDates), signals: Array.isArray(json.signals) ? json.signals : [], cancelled: texts(json.cancelled),
        source: Array.isArray(json.source) ? texts(json.source) : t.split('\n'),
      });
      setStops(parsedStops);
      // 같은 글이면 어느 묶음을 예약했는지 남긴다. 다른 글에는 넘기지 않는다(실제 예약한 날짜는 bookedDates 가 따로 기억한다).
      if (result?.text !== t) {
        setBookedFor({});
        setRequestedFor({});
        setHandledBookings([]);
        setEditedNotes({});
      }
      setDayChoices({});
      setBookingComplete(false);
      // 날짜가 2개 이상이면 첫 날짜 묶음부터. 하루뿐이면 서버 추천을 그대로 쓴다(운영자가 확정).
      const split = days.length >= 2;
      openDay(days[0] || null, split ? days[0].key : null, parsedStops,
        split ? undefined : { service: guess, airportCode: airportGuess, airportDirection: dirGuess });
      if (result?.text === t && touched.duration && activeDay === (split ? days[0].key : null)) {
        setBaseHours(baseHours);
        setTouched({ duration: true, durationFor: touched.durationFor });
        setAutoFilled((prev) => ({ ...prev, duration: false }));
      }
    } catch (e) {
      setResult(null);
      setStops([]);
      setRoute(null);
      setActiveDay(null);
      setParseErr(moodFaultText(e, '일정 분석 실패'));
    } finally {
      setParsing(false);
    }
  }, [text, result, lostDates, openDay, date, dayChoices, touched, activeDay, baseHours]);

  // ── ② geocode 실패 stop 주소 직접입력 반영 ──────────────
  const setStopAddress = useCallback((order: number, address: string) => {
    setStops((prev) => prev.map((s) => (s.order === order ? { ...s, address } : s)));
  }, []);

  // 운영자가 고친 주소를 /api/mood-route 로 지오코딩 검증(출발=도착=같은 주소 트릭)해 좌표 확보.
  const handleFixGeocode = useCallback(
    async (order: number) => {
      const target = stops.find((s) => s.order === order);
      const addr = (target?.address || '').trim();
      if (!addr) {
        setBookMsg({ kind: 'err', text: '주소를 입력한 뒤 확인하세요.' });
        return;
      }
      setFixingOrder(order);
      setBookMsg(null);
      try {
        // mood-route 는 출발·도착이 필요 → 같은 주소를 넣어 좌표(points[0]) 만 회수.
        const params = new URLSearchParams({ origin: addr, destination: addr });
        const res = await authFetch(`/api/mood-route?${params.toString()}`);
        const json = await res.json().catch(() => ({}));
        const pt = json?.ok && Array.isArray(json.data?.points) ? json.data.points[0] : null;
        if (pt && Number.isFinite(Number(pt.lat)) && Number.isFinite(Number(pt.lng))) {
          setStops((prev) => {
            const next = prev.map((s) =>
              s.order === order ? { ...s, lat: Number(pt.lat), lng: Number(pt.lng), geocodeOk: true, needsWhere: false } : s,
            );
            setRoute(buildMapRoute(next));
            return next;
          });
        } else {
          setBookMsg({ kind: 'err', text: '주소를 찾지 못했습니다 — 도로명주소로 다시 입력해 주세요.' });
        }
      } catch (e) {
        setBookMsg({ kind: 'err', text: moodFaultText(e, '주소 확인 실패') });
      } finally {
        setFixingOrder(null);
      }
    },
    [stops, buildMapRoute],
  );

  // ── ⑥ 예약 ──────────────────────────────────────────────
  const handleBook = useCallback(async () => {
    if (bookingComplete) {
      onViewStatus?.();
      return;
    }
    if (!canBook || needsCheck) return;
    if (bookingInFlightRef.current) return;
    if (bookingBlocked) {
      setBookMsg({
        kind: 'err',
        text: bookingBlockStatus.availabilityReady
          ? `${bookingBlockStatus.rule?.reason} 때문에 선택한 날짜·시각에는 예약할 수 없습니다.`
          : MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE,
      });
      return;
    }
    const pending = lostKeysRef.current[date];
    const markBooked = (key: string, writtenKey: string | undefined) => {
      for (const [sign, used] of Object.entries(bookingRequestsRef.current)) if (used === key) delete bookingRequestsRef.current[sign];
      delete lostKeysRef.current[date];
      setBookedDates((prev) => (prev.includes(date) ? prev : [...prev, date]));
      setLostDates((prev) => prev.filter((d) => d !== date));
      setOneMore('');
      setRequestedFor((prev) => prev[noteKey] === date ? { ...prev, [noteKey]: '' } : prev);
      if (writtenKey) setBookedFor((prev) => (prev[writtenKey]?.includes(date) ? prev : { ...prev, [writtenKey]: [...(prev[writtenKey] || []), date] }));
    };
    // 답을 못 받으면 무엇을 보냈는지 말해 준다.
    const loseAnswer = () => {
      setChoice(null);
      setCheckedKey('');
      setLostDates((prev) => (prev.includes(date) ? prev : [...prev, date]));
      setLostNotes((prev) => ({ ...prev, [date]: `${sayTime(startTime)}${isFixedPrice ? '' : `, ${durationHours}시간`}` }));
      if (sentKey && !pending) lostKeysRef.current[date] = { key: sentKey, dayKey, text: result?.text || '' };
    };
    let sentKey = '';
    bookingInFlightRef.current = true;
    setBooking(true);
    setBookMsg(null);
    try {
      // 좌표 있는 stops = 실제 이동 지점(활성 날짜 그룹만). 첫=출발, 끝=도착, 중간=경유.
      const usable = visibleStops.filter((s) => s.geocodeOk);
      const originStop = usable[0];
      const destStop = usable[usable.length - 1];
      const waypointStops = usable.slice(1, -1);

      const originAddr = (originStop?.address || originStop?.label || '').trim();
      const destAddr = (destStop?.address || destStop?.label || '').trim();
      const waypointAddrs = waypointStops.map((s) => (s.address || s.label || '').trim()).filter(Boolean);

      // 공항(정액)은 거리 계산 없이 정액 청구 → origin/destination 은 참고용으로만 전송.
      const body: Record<string, unknown> = {
        clientId,
        serviceType,
        date,
        startTime,
        durationHours: isFixedPrice ? 0 : durationHours,
      };
      // 공항 정액 근거 — 서버가 이 코드로 금액 재계산(ICN 110,000 / GMP 80,000).
      // airportDirection 은 이전까지 아예 안 보내서 서버가 전부 'pickup' 저장했다(실버그 fix).
      if (serviceType === 'airport') {
        body.airportCode = airportCode;
        body.airportDirection = airportDirection;
      }
      if (note.trim()) body.note = note.trim();
      // origin·destination 은 함께 있어야 서버가 거리 재계산 (한쪽만 = 400).
      // ⚠️ 왕복(픽업지=드롭지)이어도 경유지가 있으면 실제 이동거리가 발생하므로 경로를 보낸다.
      //    origin!==dest 조건만 쓰면 '집→관광지→집' 왕복에서 거리요금이 통째로 누락됨(과소청구).
      //    실이동 판정 = 좌표 있는 지점 2곳 이상(usable≥2)이고, (다른 목적지 or 경유지 존재).
      if (shouldSendRoute({ originAddr, destAddr, usableCount: usable.length, waypointCount: waypointAddrs.length })) {
        body.origin = originAddr;
        body.destination = destAddr;
        if (waypointAddrs.length) body.waypoints = waypointAddrs;
        body.routeSchedule = routeScheduleFromParsedStops(usable, startTime);
        body.courseMoodPercentages = usable.map((_, index) => courseMoodPercentages[index] === undefined ? (serviceType === 'airport' ? 50 : 100) : courseMoodPercentages[index]);
      }

      const signature = JSON.stringify(body);
      // 거절된 같은 내용의 번호보다, 그날 보냈지만 답을 못 받은 번호가 먼저다.
      sentKey = pending?.key || bookingRequestsRef.current[signature] || (
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `mood-ai-book-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      bookingRequestsRef.current[signature] = sentKey;
      body.idempotencyKey = sentKey;
      if (estimate.ok) body.expectedAmountKRW = estimate.amountKRW;

      const res = await authFetch('/api/mood-book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!json) {
        // 답이 오다가 깨졌다. 예약이 됐을 수도 있으므로 끊긴 것과 똑같이 다룬다.
        loseAnswer();
        setBookMsg({ kind: 'err', text: MOOD_BOOK_CUT_TEXT });
      } else if (json.ok) {
        setBookingComplete(true);
        // 된 예약의 번호는 버린다. 이미 예약했다는 것을 확인하고 또 누르면 정말 한 건 더다.
        markBooked(sentKey, dayKey);
        rememberBooking(json.data?.bookingId, date, json.data?.revision || 0);
        // 같은 번호의 성공 응답에는 재전송 표시가 없다. 지난 차감액을 새 차감으로 알리지 않는다.
        if (pending) {
          const alreadyShown = bookings.some(b => b.id === json.data?.bookingId);
          setBookMsg({
            kind: 'ok', retried: true,
            text: alreadyShown
              ? '현황에 있던 예약과 같은 번호예요. 추가 예약이나 차감은 없어요.'
              : '앞서 보낸 요청 번호로 예약 한 건을 확인했어요. 이미 접수됐다면 추가 예약이나 차감은 없어요. 현황에서 확인해 주세요.',
          });
        } else {
          setBookMsg({ kind: 'ok', text: `예약 완료. ${formatKRW(json.data.amountKRW)} 차감, 잔액 ${formatKRW(json.data.balanceKRW)}` });
        }
        onBooked();
      } else {
        if (res.status >= 500) loseAnswer();
        if (json.error === 'IDEMPOTENCY_CONFLICT' && pending) {
          // 답을 못 받았던 앞 예약이 실제로 잡혀 있었다. 이번 것은 나가지 않았다.
          markBooked(sentKey, pending.text === result?.text ? pending.dayKey : undefined);
          setBookMsg({ kind: 'err', text: `앞서 보낸 ${sayDate(date)}${lostNotes[date] ? ` ${lostNotes[date]}` : ''} 예약이 이미 잡혀 있어요. 이번 것은 예약되지 않았어요. 현황에서 고쳐 주세요.` });
          onBooked();
          return;
        }
        const priceChange = readMoodPriceChange(json);
        if (priceChange) {
          if (serviceType === 'airport') setAirportDetourKm(priceChange.km);
          else { setRouteKm(priceChange.km); setRouteToll(priceChange.tollKRW); }
          setBookMsg({ kind: 'err', text: moodPriceChangeMessage(priceChange.amountKRW) });
        } else {
          setBookMsg({ kind: 'err', text: moodBookingErrorMessage(json?.error, `예약 실패 (${res.status})`) });
        }
      }
    } catch (e) {
      loseAnswer();
      setBookMsg({ kind: 'err', text: moodFaultText(e, '예약 실패', MOOD_BOOK_CUT_TEXT) });
    } finally {
      bookingInFlightRef.current = false;
      setBooking(false);
    }
  }, [bookingComplete, onViewStatus, canBook, needsCheck, dayKey, result, bookingBlocked, bookingBlockStatus, visibleStops, note, noteKey, clientId, serviceType, airportCode, airportDirection, date, startTime, durationHours, isFixedPrice, courseMoodPercentages, estimate, onBooked, lostNotes, rememberBooking, bookings]);

  const goToDay = (d: PasteDay, leavingDate = date) => {
    if (d.key === activeDay) return;
    setBookingComplete(false);
    setBookMsg(null);
    // 이 날에 고친 것을 맡겨 두고 간다. 풀려 버리면 돌아왔을 때 같은 예약이 다른 내용으로 보인다.
    if (activeDay) {
      setDayChoices((prev) => ({ ...prev, [activeDay]: { serviceType, airportCode, airportDirection, autoFilled, touched, date: leavingDate, startTime, durationHours, courseMoodPercentages } }));
    }
    openDay(d, d.key, stops, undefined, dayChoices[d.key]);
  };
  /** 날마다 언제 떠나 몇 시간, 어디를 가는지. 날을 열어 보지 않아도 한눈에 보이게 한다. */
  const daySummaries = result && result.days.length >= 2 ? result.days.map((d) => {
    const list = stopsOfDay(stops, d.key);
    const read = readPasteTiming(list, { minHours: MOOD_MIN_DURATION_HOURS, maxHours: MOOD_MAX_DURATION_HOURS });
    const here = d.key === activeDay ? { date, startTime, durationHours, serviceType, airportCode, touched } : dayChoices[d.key];
    const unresolved = here ? !here.startTime : read.issue === 'ambiguous';
    const guess = guessDayService(list);
    const service = here ? here.serviceType : guess.service;
    const hours = here ? here.durationHours : read.durationHours || MOOD_MIN_DURATION_HOURS;
    const start = here ? here.startTime : read.startTime || '';
    const on = here ? here.date : d.date ? (read.startsNextDay ? nextIsoDate(d.date) : d.date) : '';
    const price = computeMoodTotalKRW({ serviceType: service, durationHours: hours, km: 0, tollKRW: 0, airportDetourKm: 0, airportCode: normalizeAirportCode(here ? here.airportCode : guess.airportCode) });
    return {
      day: d, count: list.length,
      status: on && requestedFor[d.key] === on ? '변경 요청함' : bookedFor[d.key]?.includes(on) ? '예약함' : '',
      name: on ? sayDate(on) : d.text,
      when: unresolved ? '시각 확인 필요' : `${start ? `${sayTime(start)} 출발` : '시각 확인 필요'}${service === 'airport' ? ', 공항' : `, ${hours}시간`}`,
      where: list.map((stop) => stop.label).join(' → '),
      price: unresolved ? '' : `${formatKRW(price.amountKRW)}부터`,
    };
  }) : [];
  const bookedDays = daySummaries.filter((s) => s.status === '예약함').map((s) => s.day.key);
  /** 붙여넣은 글의 줄마다 이 예약의 몇 번째 장소가 되었는가. 이 날의 줄만 추린다. */
  const sourceLines: PasteLine[] = (() => {
    if (!result?.source) return [];
    const here = visibleStops.flatMap((stop) => stop.sourceLines || []);
    // 전날 운행에 이어 붙인 도착은 이미 쓴 줄이다. 매일 반복되는 줄은 이날 동선만 본다.
    const used = new Set(stops.flatMap((stop) => stop.sourceLines || []));
    const shared = new Set(result.days.filter((d) => d.key !== activeDay).flatMap((d) => d.lines || []));
    const own = activeDay !== null && day?.lines?.length ? new Set([...day.lines, ...here]) : null;
    return result.source.map((line, i) => ({
      text: line.trim(),
      stops: visibleStops.flatMap((stop, k) => ((stop.sourceLines || []).includes(i) ? [k + 1] : [])),
      lost: result.readBy !== 'shape' && !(shared.has(i) ? here.includes(i) : used.has(i)) && TELLS_MOVE.test(line) && !(result.flights || []).some((f) => f.flightNo && line.replace(/\s/g, '').includes(f.flightNo.replace(/\s/g, ''))),
      keep: !own || own.has(i),
    })).filter((line) => line.keep && line.text).map(({ text: words, stops: nums, lost }) => ({ text: words, stops: nums, lost }));
  })();
  const nextDay = daySummaries.find((s) => s.day.key !== activeDay && !s.status)?.day || null;
  const moreDays = (result?.days.length || 0) >= 2 && nextDay !== null;
  const finishChange = (saved?: { date: string; awaitingApproval: boolean; bookingId?: string; revision?: number }) => {
    if (!changing) return;
    const savedDate = saved?.date || changing.preview.date || changing.booking.date;
    setChoice(null);
    if (saved?.awaitingApproval) {
      setAwaitingRefresh(prev => [...prev.filter(b => b.id !== changing.booking.id), changing.booking]);
      setRequestedFor((prev) => ({ ...prev, [noteKey]: savedDate }));
    } else {
      rememberBooking(saved?.bookingId, savedDate, saved?.revision || (changing.booking.revision || 0) + 1);
      setRequestedFor((prev) => ({ ...prev, [noteKey]: '' }));
      setBookedDates((prev) => prev.includes(savedDate) ? prev : [...prev, savedDate]);
      if (dayKey) setBookedFor((prev) => ({ ...prev, [dayKey]: [...new Set([...(prev[dayKey] || []), savedDate])] }));
    }
    if (moreDays && nextDay) {
      goToDay(nextDay, savedDate);
    } else {
      setDate(savedDate);
      setBookingComplete(true);
    }
    setBookMsg({ kind: 'ok', text: `${sayDate(savedDate)} ${saved?.awaitingApproval ? '변경을 요청했어요. MOOD 승인 대기 중이에요.' : '예약을 바꿨어요.'}` });
    onBooked();
  };
  // 예약이 끝나고 남은 날도 없으면 적은 것을 지운다. 다시 들어왔을 때 같은 예약을 또 누르지 않게.
  // 어느 날짜를 예약했는지, 답을 못 받은 예약의 번호가 무엇인지는 남긴다. 같은 글을 다시 붙여넣으면 알려 주고, 같은 번호로 간다.
  useEffect(() => {
    const draft: MoodPasteDraft = {
      clientId, text, result, stops, activeDay, bookedDays, bookedFor, requestedFor, handledBookings, serviceType, airportCode, airportDirection, editedNotes,
      autoFilled, touched, date, startTime, durationHours, courseMoodPercentages, dayChoices, bookedDates, lostDates, lostNotes, lostKeys: lostKeysRef.current, requests: bookingRequestsRef.current,
    };
    if (text.trim() && !(bookingComplete && !moreDays)) { keeper?.save(draft); return; }
    keeper?.save(bookedDates.length || lostDates.length ? {
      ...draft, text: '', result: null, stops: [], activeDay: null, bookedDays: [], bookedFor: {}, requestedFor: {}, handledBookings: [], editedNotes: {}, serviceType: 'manager', airportCode: MOOD_DEFAULT_AIRPORT_CODE, airportDirection: 'pickup',
      autoFilled: { startTime: false, duration: false }, touched: {}, date: todayISO(), startTime: DEFAULT_START, durationHours: MOOD_MIN_DURATION_HOURS, courseMoodPercentages: [], dayChoices: {},
    } : null);
  });

  return (
    <div className="mood-surface rounded-2xl p-5 flex flex-col gap-4" style={{ background: C.card, border: C.cardBorder }}>
      <div>
        <h2 className="text-sm font-bold" style={{ color: C.text }}>
          일정 붙여넣기
        </h2>
        <p className="text-[11px] mt-0.5" style={{ color: C.textDim }}>
          MOOD 일정을 붙여넣으면 장소·서비스를 자동 인식합니다. 서비스는 예약 전 확정하세요.
        </p>
      </div>

      {/* ① 일정 텍스트 입력 */}
      <textarea
        aria-label="예약할 전체 일정"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'MOOD 일정을 그대로 붙여넣기\n예)\n■ 9:30 이사님 픽업 (인천 강화군 불은면)\n■ 11:00 강남 코엑스 도착\n■ 오후 3시 인천공항 T2 드랍'}
        rows={5}
        className="w-full rounded-xl px-3 py-2.5 text-sm resize-y"
        style={{ ...inputStyle, minHeight: 110 }}
      />
      <button
        type="button"
        onClick={() => { void handleParse(); }}
        disabled={parsing || booking || !text.trim()}
        className="w-full py-3 rounded-xl font-bold transition-all hover:scale-[1.01] disabled:opacity-50"
        style={{ background: C.accent, color: '#17191d' }}
      >
        {parsing ? '일정 분석 중…' : '일정 분석'}
      </button>
      {parseErr && (
        <p className="text-xs" style={{ color: C.danger }}>{parseErr}</p>
      )}

      {/* ② 분석 결과 */}
      {result && (
        <div className="flex flex-col gap-4">
          {/* 날짜별 예약 분리 (PR3) — 날짜 2개 이상이면 그룹 선택 칩 */}
          {result.days.length >= 2 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] rounded-lg px-3 py-2" style={{ color: '#fcd34d', background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.30)' }}>
                날짜가 {result.days.length}개인 일정입니다. 날짜를 골라 <b>각각 따로</b> 예약하세요. (한 예약으로 뭉치면 요금·동선이 틀어집니다)
              </p>
              <div className="flex flex-col gap-1.5">
                {daySummaries.map(({ day: d, count, when, where, price, status }) => {
                  const active = activeDay === d.key;
                  return (
                    <button
                      key={d.key}
                      type="button"
                      aria-pressed={active}
                      disabled={booking}
                      onClick={() => goToDay(d)}
                      className="min-h-11 rounded-xl px-3.5 py-2 text-left text-sm font-bold transition-all"
                      style={active
                        ? { background: C.accent, color: '#17191d', border: '1px solid transparent' }
                        : { background: C.inputBg, border: C.inputBorder, color: C.textDim }}
                    >
                      {d.date ? d.date.slice(5).replace('-', '/') : d.text} ({count}곳) {when}{status && ` · ${status} ✓`}
                      <span className="mt-0.5 block text-xs font-semibold" style={{ color: active ? '#3b3d42' : C.textDim }}>{where}</span>
                      <span className="mt-0.5 block text-xs font-semibold" style={{ color: active ? '#3b3d42' : C.textDim }}>{price}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}


          {truncated && <p className="text-xs" style={{ color: C.textDim }}>오래된 예약은 못 봤어요.</p>}
          {candidates.length > 0 && !(lostDate && needsCheck) && (
            <section aria-label="이미 잡힌 예약" className="grid gap-3 rounded-xl border border-amber-300/40 bg-amber-400/5 p-3 text-sm text-white">
              {candidates.map(({ booking: b, previous, proposed, locked }) => {
                const diff = pasteDifferences(b, previous, {
                  date: changeDate, startTime: changeStart, durationHours, serviceType, addresses, routeSchedule: visibleRouteSchedule,
                });
                return (
                  <div key={b.id} className="grid min-w-0 gap-1.5">
                    <strong>{sayDate(b.date)}에 이미 잡힌 예약이 있어요.</strong>
                    <p className="break-words">{sayTime(b.startTime)} · {SERVICE_LABEL[b.serviceType]}{b.serviceType !== 'airport' && ` ${b.durationHours}시간`}</p>
                    <p className="break-words text-xs leading-relaxed">{previous.filter(Boolean).join(' → ') || '등록된 동선 없음'}</p>
                    {proposed && <p className="break-words text-xs leading-relaxed">변경 요청 · {sayDate(proposed.date)} {sayTime(proposed.startTime)} · {proposed.route.filter(Boolean).join(' → ')}</p>}
                    {diff.length > 0 && <p className="text-xs text-amber-200">달라진 것 · {diff.join(', ')}</p>}
                    {locked && <p className="text-xs text-amber-200">{locked}</p>}
                    <button type="button" className="min-h-11 rounded-xl border border-white/20 bg-white/10 font-bold disabled:opacity-50"
                      disabled={Boolean(locked || changeBlocked || changing || booking || measuring)}
                      onClick={() => openChange(b)}>
                      이 예약을 바꾸기
                    </button>
                  </div>
                );
              })}
              {changeBlocked && <p className="text-xs text-amber-200">{changeBlocked}</p>}
              {lostDate === date && <p className="text-xs text-amber-200">이날은 답을 못 받아 같은 요청 번호로 다시 보내요. 이미 예약됐다면 따로 한 건 더 생기지 않아요.</p>}
              <button type="button" aria-pressed={choice === 'separate'} disabled={Boolean(booking || changing)}
                onClick={() => setChoice('separate')}
                className="min-h-11 rounded-xl font-bold" style={choice === 'separate'
                  ? { background: C.accent, color: '#17191d' } : { background: C.inputBg, border: C.inputBorder, color: C.text }}>
                따로 한 건 더
              </button>
            </section>
          )}
          {changing && (
            <MoodBookingChangeModal
              booking={changing.booking}
              initialPreview={changing.preview}
              balanceKRW={balanceKRW}
              isAdmin={isAdmin}
              canApprove={canApprove}
              bookingAvailability={bookingAvailability}
              onClose={() => setChoice(null)}
              onChanged={finishChange}
            />
          )}

          {/* stops 리스트 (활성 날짜 그룹만) */}
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold" style={{ color: C.textDim }}>
              동선 {visibleStops.length}개{activeDay ? ` (${day?.date ? day.date.slice(5).replace('-', '/') : day?.text || ''})` : ''} <span className="font-normal opacity-80">— 틀린 곳은 🔍로 바꾸거나 ✕로 빼세요</span>
              {hasBlockingStop && <span style={{ color: C.danger }}> · 주소 확인 필요</span>}
              {tooManyWaypoints && <span style={{ color: C.danger }}> · 지점이 너무 많습니다(경유지 5개 한도) — 안 가는 곳을 ✕로 빼거나 일정을 나눠 예약하세요</span>}
            </p>
            {result.truncated && (
              <p className="text-[11px] rounded-lg px-3 py-2" style={{ color: C.danger, background: 'rgba(248,113,113,0.10)', border: '1px solid rgba(248,113,113,0.30)' }}>
                뒤쪽 일정이 빠졌을 수 있어요. 원문과 장소 수를 확인하고 나눠서 분석해 주세요.
              </p>
            )}
            <p className="text-[11px] leading-relaxed" style={{ color: C.textDim }}>
              각 장소를 펼쳐 도착·재출발 시각을 고칠 수 있습니다. 고치면 이용 시간과 금액도 다시 셉니다. 이용 시간을 직접 정했으면 그대로 둡니다.
            </p>
            {visibleStops.map((s, i) => {
              const badge = ACTION_BADGE[s.action] || ACTION_BADGE.via;
              const scheduleStop = visibleRouteSchedule[i] || { arrivalTime: null, pickupTime: null };
              const isOrigin = i === 0;
              const isDestination = i === visibleStops.length - 1;
              const isWaypoint = !isOrigin && !isDestination;
              // "14~18시 촬영"처럼 마지막 곳에 끝나는 시각이 따로 있으면 보여 준다. 이용 시간이 그 시각까지다.
              const endsLater = isDestination && !isOrigin && s.scheduleArrivalTime && (s.schedulePickupTime || s.hadEnd);
              return (
                <div
                  key={s.order}
                  className="rounded-xl px-3 py-2.5 flex flex-col gap-1.5"
                  style={{
                    background: C.inputBg,
                    border: s.geocodeOk ? C.inputBorder : '1px solid rgba(248,113,113,0.45)',
                  }}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
                      style={{
                        background: i === 0 ? '#22c55e' : i === visibleStops.length - 1 ? '#ef4444' : C.accentSolid,
                        color: '#fff',
                      }}
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold truncate" style={{ color: C.text }}>{s.label}</span>
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[9px] font-bold shrink-0"
                          style={{ background: badge.bg, color: badge.fg }}
                        >
                          {badge.text}
                        </span>
                        {s.timeHint && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[9px] font-bold shrink-0"
                            style={{ background: 'rgba(148,163,184,0.18)', color: '#cbd5e1' }}
                          >
                            {s.timeHint} · AI 원문
                          </span>
                        )}
                        {s.matchedFromPlacebook && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[9px] font-bold shrink-0"
                            style={{ background: 'rgba(255,255,255,0.18)', color: '#ffe08a' }}
                          >
                            주소록
                          </span>
                        )}
                      </div>
                      {s.address && s.geocodeOk && (
                        <p className="text-[11px] truncate" style={{ color: C.textDim }}>
                          {s.address}
                          {s.searchGuessed && (
                            <span className="ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold" style={{ background: 'rgba(245,158,11,0.15)', color: '#fcd34d' }}>
                              {s.guessedPlaceName ? '주소록 추정 — 지점 확인' : '검색추정 — 지점 확인'}
                            </span>
                          )}
                        </p>
                      )}
                    </div>

                    {/* 편집 버튼 — 성공한 지점도 바꿀 수 있어야 한다(엉뚱한 '신라호텔'을 못 고쳐
                        수기 예약으로 도망가던 문제, 2026-07-27). 위/아래=순서, ✕=빼기. */}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => moveStop(s.order, -1)}
                        disabled={i === 0}
                        aria-label={`${s.label} 위로`}
                        title="위로"
                        className="h-11 w-11 rounded-lg text-sm outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-25"
                        style={{ background: C.card, border: C.inputBorder, color: C.textDim }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveStop(s.order, 1)}
                        disabled={i === visibleStops.length - 1}
                        aria-label={`${s.label} 아래로`}
                        title="아래로"
                        className="h-11 w-11 rounded-lg text-sm outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-25"
                        style={{ background: C.card, border: C.inputBorder, color: C.textDim }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => removeStop(s.order)}
                        aria-label={`${s.label} 빼기`}
                        title="이 지점 빼기"
                        className="h-11 w-11 rounded-lg text-sm outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                        style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.30)', color: '#fca5a5' }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* 좌표 성공 지점 — 지점이 틀렸을 때 다시 검색해 바꾸는 경로(예약은 안 막음). */}
                  {s.geocodeOk && (
                    <div className="flex flex-col gap-1.5 pl-7">
                      <div className="flex gap-1.5">
                        <input
                          value={queries[s.order] === undefined ? s.address : queries[s.order]}
                          onChange={(e) => setQueries((prev) => ({ ...prev, [s.order]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') void handlePlaceSearch(s.order, queries[s.order] || s.address || s.label); }}
                          placeholder="다른 지점으로 바꾸려면 이름/주소 입력 후 검색"
                          className="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-xs"
                          style={inputStyle}
                        />
                        <button
                          type="button"
                          onClick={() => { void handlePlaceSearch(s.order, queries[s.order] || s.address || s.label); }}
                          disabled={searchBusy === s.order}
                          className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold shrink-0 disabled:opacity-50"
                          style={{ background: C.inputBg, border: C.inputBorder, color: C.accentSolid }}
                        >
                          {searchBusy === s.order ? '검색 중…' : '지점 바꾸기'}
                        </button>
                      </div>
                      {searchHits?.order === s.order && (
                        <div className="flex flex-col gap-1 rounded-lg p-1.5" style={{ background: C.inputBg, border: C.inputBorder }}>
                          {searchHits.items.map((hit, hi) => (
                            <button
                              key={hi}
                              type="button"
                              onClick={() => handlePickPlace(s.order, hit)}
                              className="rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-white/[0.06]"
                            >
                              <span className="font-bold" style={{ color: C.text }}>{hit.name}</span>
                              <span className="ml-1.5" style={{ color: C.textDim }}>{hit.address}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* geocode 실패 → 경고 + 주소 직접입력 (수정 전 예약 차단) */}
                  {!s.geocodeOk && (
                    <div className="flex flex-col gap-1.5 pl-7">
                      <p className="text-[11px]" style={{ color: C.danger }}>
                        {s.needsWhere
                          ? '글에 어디인지 안 적혀 있어요. 검색으로 장소를 찾아 선택하세요 (미확인 시 예약 불가).'
                          : '주소를 찾지 못했습니다 — 검색으로 장소를 찾아 선택하세요 (미확인 시 예약 불가).'}
                      </p>
                      <div className="flex gap-1.5">
                        <input
                          value={s.address}
                          onChange={(e) => setStopAddress(s.order, e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void handlePlaceSearch(s.order, s.address || s.label); }}
                          placeholder="장소 이름 또는 도로명주소 (예: 트리지움아파트, 테헤란로 …)"
                          className="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-xs"
                          style={inputStyle}
                        />
                        <button
                          type="button"
                          onClick={() => { void handlePlaceSearch(s.order, s.address || s.label); }}
                          disabled={searchBusy === s.order}
                          className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold shrink-0 disabled:opacity-50"
                          style={{ background: C.accent, color: '#17191d' }}
                        >
                          {searchBusy === s.order ? '검색 중…' : '검색'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { void handleFixGeocode(s.order); }}
                          disabled={fixingOrder === s.order || !s.address.trim()}
                          title="입력값이 정확한 도로명주소일 때"
                          className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold shrink-0 disabled:opacity-50"
                          style={{ background: C.inputBg, border: C.inputBorder, color: C.textDim }}
                        >
                          {fixingOrder === s.order ? '확인 중…' : '주소로 확인'}
                        </button>
                      </div>
                      {searchHits?.order === s.order && (
                        <div className="flex flex-col gap-1 rounded-lg p-1.5" style={{ background: C.inputBg, border: C.inputBorder }}>
                          {searchHits.items.map((hit, hi) => (
                            <button
                              key={hi}
                              type="button"
                              onClick={() => handlePickPlace(s.order, hit)}
                              className="rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-white/[0.06]"
                            >
                              <span className="font-bold" style={{ color: C.text }}>{hit.name}</span>
                              <span className="ml-1.5" style={{ color: C.textDim }}>{hit.address}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <details className="pl-7">
                    <summary
                      className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-300 [&::-webkit-details-marker]:hidden"
                      style={{ background: C.card, border: C.inputBorder, color: C.text }}
                    >
                      <span className="min-w-0 truncate">
                        일정 · {formatMoodRouteScheduleStopSummary(scheduleStop, i, visibleStops.length)}
                      </span>
                      <span className="shrink-0" style={{ color: C.accentSolid }}>수정</span>
                    </summary>
                    <div className={`mt-2 grid gap-2 ${isWaypoint || endsLater ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      {isOrigin && (
                        <p className="min-h-11 rounded-xl px-3 py-2.5 text-[11px] leading-relaxed" style={{ background: C.card, border: C.inputBorder, color: C.textDim }}>
                          출발 시각은 아래 예약 시작 시각과 연결됩니다.
                        </p>
                      )}
                      {!isOrigin && (
                        <label className="text-[11px] font-bold" style={{ color: C.textDim }}>
                          도착 시각
                          <input
                            type="time"
                            aria-label={`${s.label} 도착 시각`}
                            value={scheduleStop.arrivalTime || ''}
                            onChange={(event) => updateStopScheduleTime(s.order, 'scheduleArrivalTime', event.target.value)}
                            className="mt-1 min-h-11 w-full rounded-xl px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                            style={{ ...inputStyle, colorScheme: 'dark' }}
                          />
                        </label>
                      )}
                      {(isWaypoint || endsLater) && (
                        <label className="text-[11px] font-bold" style={{ color: C.textDim }}>
                          {endsLater ? '끝나는 시각' : '재출발(픽업) 시각'}
                          <input
                            type="time"
                            aria-label={`${s.label} ${endsLater ? '끝나는 시각' : '재출발(픽업) 시각'}`}
                            value={(endsLater ? s.schedulePickupTime : scheduleStop.pickupTime) || ''}
                            onChange={(event) => updateStopScheduleTime(s.order, 'schedulePickupTime', event.target.value)}
                            className="mt-1 min-h-11 w-full rounded-xl px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                            style={{ ...inputStyle, colorScheme: 'dark' }}
                          />
                        </label>
                      )}
                    </div>
                    {isWaypoint && (
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {[30, 60, 120].map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            onClick={() => setStopWait(s.order, minutes)}
                            disabled={!scheduleStop.arrivalTime}
                            className="min-h-11 rounded-xl px-2 text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-40"
                            style={{ background: C.card, border: C.inputBorder, color: C.textDim }}
                          >
                            {minutes === 30 ? '30분 대기' : `${minutes / 60}시간 대기`}
                          </button>
                        ))}
                      </div>
                    )}
                  </details>
                </div>
              );
            })}

            {/* 빠진 곳 직접 추가 — AI 가 놓친 지점을 넣으려고 수기로 넘어가지 않게. */}
            <button
              type="button"
              onClick={() => addStop(missing?.includes('origin') ? 'origin' : missing?.includes('destination') ? 'destination' : 'via')}
              className="min-h-11 self-start rounded-xl px-3 py-2 text-sm font-medium"
              style={{ background: C.inputBg, border: C.inputBorder, color: C.textDim }}
            >
              + 빠진 장소 추가
            </button>
          </div>

          {/* ③ 지도 (좌표 성공 stops 로 경로 미니맵 — 키 없으면 링크 폴백) */}
          {geoStops.length >= 2 && (
            <div className="mood-route-map-touch">
              <MoodRouteMap
                origin={geoStops[0]?.address || geoStops[0]?.label || ''}
                waypoints={geoStops.slice(1, -1).map((s) => s.address || s.label)}
                destination={geoStops[geoStops.length - 1]?.address || geoStops[geoStops.length - 1]?.label || ''}
                route={route}
                accent={C.accentSolid}
                inputBg={C.inputBg}
                inputBorder={C.inputBorder}
                textDim={C.textDim}
              />
            </div>
          )}

          {/* ④ 서비스 더블체크 (핵심) */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold" style={{ color: C.textDim }}>
              서비스 확정 <span className="font-normal">— {result.readBy === 'shape' ? '추천' : 'AI 추천'}: {SERVICE_LABEL[advice.service]}</span>
            </span>
            {advice.service === 'airport' && (
              <p className="text-[11px]" style={{ color: '#fcd34d' }}>
                공항 이동이 감지되었습니다{advice.airportCode ? ` (${MOOD_AIRPORT_LABEL[advice.airportCode]})` : ''} — 공항 서비스와 공항이 맞는지 확인하세요.
              </p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {SERVICE_ORDER.map((st) => {
                const active = serviceType === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setServiceType(st)}
                    className="py-3 rounded-xl text-sm font-semibold transition-all"
                    style={{
                      background: active ? C.accent : C.inputBg,
                      color: active ? '#17191d' : C.textDim,
                      border: active ? '1px solid transparent' : C.inputBorder,
                    }}
                  >
                    {SERVICE_LABEL[st]}
                    <span className="block text-[10px] font-normal mt-0.5 opacity-80">
                      {st === 'airport'
                        ? `${formatKRW(MOOD_AIRPORT_PRICE_KRW[airportCode])} 고정`
                        : `${formatKRW(MOOD_RATES[st])}/시간`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 어느 공항 — 정액이 다름(인천 110,000 / 김포 80,000). 금액이 바뀌므로 반드시 확정. */}
            {isFixedPrice && (
              <div className="flex flex-col gap-1.5 mt-1">
                <span className="text-xs font-semibold" style={{ color: C.textDim }}>공항 확정 <span className="font-normal">— 공항마다 정액이 다릅니다</span></span>
                <div className="grid grid-cols-2 gap-2">
                  {MOOD_AIRPORT_CODES.map((code) => {
                    const active = airportCode === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setAirportCode(code)}
                        className="py-2.5 rounded-xl text-xs font-semibold transition-all"
                        style={{
                          background: active ? C.accent : C.inputBg,
                          color: active ? '#17191d' : C.textDim,
                          border: active ? '1px solid transparent' : C.inputBorder,
                        }}
                      >
                        {MOOD_AIRPORT_LABEL[code]}
                        <span className="block text-[10px] font-normal mt-0.5 opacity-80">
                          {formatKRW(MOOD_AIRPORT_PRICE_KRW[code])} 정액
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 픽업/샌딩 — 이전엔 AI 예약에 이 선택지가 없어 전부 '픽업'으로 저장됐다. */}
                <span className="text-xs font-semibold mt-1" style={{ color: C.textDim }}>
                  공항 방향
                  {advice.airportDirection && (
                    <span className="font-normal opacity-80"> — {result.readBy === 'shape' ? '추정' : 'AI 추정'}: {advice.airportDirection === 'sending' ? '샌딩' : '픽업'}</span>
                  )}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {([['pickup', '픽업 (공항 → 목적지)'], ['sending', '샌딩 (출발지 → 공항)']] as const).map(([dir, label]) => {
                    const active = airportDirection === dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setAirportDirection(dir)}
                        className="py-2.5 rounded-xl text-xs font-semibold transition-all"
                        style={{
                          background: active ? C.accent : C.inputBg,
                          color: active ? '#17191d' : C.textDim,
                          border: active ? '1px solid transparent' : C.inputBorder,
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* ⑤ 날짜 / 시작시각 / 이용시간 */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs" style={{ color: C.textDim }}>날짜</span>
              <input
                type="date"
                value={date}
                onChange={(e) => { setDate(e.target.value); setTouched((p) => ({ ...p, date: true })); }}
                className="rounded-xl px-3 py-2.5 text-sm"
                style={{ ...inputStyle, colorScheme: 'dark' }}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs" style={{ color: C.textDim }}>
                시작 시각{autoFilled.startTime && <span style={{ color: '#fcd34d' }}> · {result.readBy === 'shape' ? '글에서 읽음' : 'AI가 채움'}</span>}
              </span>
              <input
                type="time"
                aria-label="시작 시각"
                value={chooseStart ? '' : startTime}
                onChange={(e) => editStart(e.target.value)}
                className="rounded-xl px-3 py-2.5 text-sm"
                style={{ ...inputStyle, colorScheme: 'dark' }}
              />
            </label>
          </div>

          {bookingBlocked && (
            <p
              className="rounded-xl px-3 py-2.5 text-xs font-bold"
              role="alert"
              style={{ color: '#fecaca', background: 'rgba(248,113,113,0.10)', border: '1px solid rgba(248,113,113,0.32)' }}
            >
              {bookingBlockStatus.availabilityReady
                ? `${bookingBlockStatus.rule?.reason} 때문에 ${date} ${startTime} 시작 예약을 할 수 없습니다.`
                : MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE}
            </p>
          )}

          {timeLimitedButAllowed && (
            <p className="text-xs font-semibold" role="status" style={{ color: C.ok }}>
              ✓ 시간 제한 통과: {date} {startTime} 시작 가능 · 제한은 시작 시각에만 적용됩니다. 주소·동선 확인 후 예약해 주세요.
            </p>
          )}

          {/* 이용 시간 — 공항은 정액이라 숨김 */}
          {chooseStart && first?.startChoices && (
            <div className="flex gap-2" role="group" aria-label="시작 시각 선택">
              {first.startChoices?.map(value => (
                <button key={value} type="button" onClick={() => editStart(value)}
                  className="flex-1 min-h-11 rounded-xl text-sm font-bold" style={inputStyle}>
                  {sayTime(value)} 출발
                </button>
              ))}
            </div>
          )}
          {!isFixedPrice && !chooseStart && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs" style={{ color: C.textDim }}>
                이용 시간 <span className="opacity-70">· 최소 {MOOD_MIN_DURATION_HOURS}시간</span>
              </span>
              {autoFilled.duration && (
                // 💰 시급×시간이라 여기가 틀리면 바로 청구 오차 — 자동값은 반드시 눈으로 확인시킨다.
                <span className="text-[11px] rounded-lg px-2.5 py-1.5" style={{ color: '#fcd34d', background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.30)' }}>
                  {result.readBy === 'shape' ? '글에 적힌' : 'AI가 읽은'} 일정 시각으로 채운 값입니다 — 요금이 시간 × 단가라 <b>실제 운행 시간이 맞는지 확인</b>하세요.
                </span>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => editHours(durationHours - 1)}
                  className="w-10 h-10 rounded-xl text-lg font-bold shrink-0"
                  style={inputStyle}
                  aria-label="시간 감소"
                >
                  −
                </button>
                <input
                  type="number"
                  aria-label="이용 시간"
                  min={MOOD_MIN_DURATION_HOURS}
                  max={MOOD_MAX_DURATION_HOURS}
                  value={durationHours}
                  onChange={(e) => editHours(Number(e.target.value))}
                  className="flex-1 text-center rounded-xl px-3 py-2.5 text-sm"
                  style={inputStyle}
                />
                <span className="text-sm shrink-0" style={{ color: C.textDim }}>시간</span>
                <button
                  type="button"
                  onClick={() => editHours(durationHours + 1)}
                  className="w-10 h-10 rounded-xl text-lg font-bold shrink-0"
                  style={inputStyle}
                  aria-label="시간 증가"
                >
                  +
                </button>
              </div>
            </div>
          )}

          {!chooseStart && shareItems.length >= 2 && (
            <MoodCourseShareEditor
              items={shareItems}
              percentages={visibleCourseMoodPercentages}
              totalKRW={estimate.amountKRW}
              onChange={setCourseMoodPercentages}
            />
          )}

          {/* ⑥ 예상 금액 */}
          {!chooseStart && <div className="rounded-xl px-3 py-3 flex flex-col gap-1.5" style={{ background: C.inputBg, border: C.inputBorder }}>
            <div className="flex items-center justify-between text-xs" style={{ color: C.textDim }}>
              <span>
                {isFixedPrice
                  ? `${MOOD_AIRPORT_LABEL[airportCode]} (정액)`
                  : `${SERVICE_LABEL[serviceType]} ${durationHours}시간 (${formatKRW(MOOD_RATES[serviceType])}/시간)`}
              </span>
              <span style={{ color: C.text }}>{formatKRW(estimate.baseKRW)}</span>
            </div>
            {estimate.ok && estimate.distanceSurchargeKRW > 0 && (
              <div className="flex items-center justify-between text-xs" style={{ color: C.textDim }}>
                <span>{isFixedPrice
                  ? `경유 우회거리 (${airportDetourKm.toLocaleString('ko-KR')}km × ${MOOD_SURCHARGE_PER_KM}원)`
                  : `거리 추가요금 (${routeKm.toLocaleString('ko-KR')}km)`}</span>
                <span style={{ color: C.text }}>+{formatKRW(estimate.distanceSurchargeKRW)}</span>
              </div>
            )}
            {estimate.ok && routeToll > 0 && (
              <div className="flex items-center justify-between text-xs" style={{ color: C.textDim }}>
                <span>톨비(예상)</span>
                <span style={{ color: C.text }}>+{formatKRW(routeToll)}</span>
              </div>
            )}
            <div className="h-px my-0.5" style={{ background: 'rgba(255,255,255,0.18)' }} />
            <div className="flex items-center justify-between">
              <span className="text-xs" style={{ color: C.textDim }}>예상 금액{routeKm > 0 ? ` (${routeKm.toLocaleString('ko-KR')}km 반영)` : ''}</span>
              <span className="text-lg font-bold" style={{ color: C.accentSolid }}>{formatKRW(estimate.amountKRW)}</span>
            </div>
            {!isFixedPrice ? (
              <p className="text-xs" style={{ color: C.textDim }}>
                * 경로 거리요금·톨비는 예약 시 서버가 자동 반영합니다 (표시는 기본요금 기준).
              </p>
            ) : (
              <p className="text-xs" style={{ color: C.textDim }}>
                * 공항은 직행 정액. 경유지가 있으면 직행 대비 늘어난 거리에 km당 {MOOD_SURCHARGE_PER_KM}원 (예약 시 서버 확정).
              </p>
            )}
          </div>}

          <label className="flex flex-col gap-1.5 text-xs" style={{ color: C.textDim }}>
            예약 메모 · {note.length}/500
            <textarea
              aria-label="예약 메모" rows={3} maxLength={500} value={note}
              className="rounded-xl px-3 py-2 text-sm" style={inputStyle}
              onChange={(e) => setEditedNotes({ ...editedNotes, [noteKey]: cleanPasteNote(e.target.value) })}
            />
          </label>
          {measuring && <p role="status" className="text-xs" style={{ color: C.textDim }}>내려 주는 길을 재고 있어요.</p>}
          {/* 확인할 것 — 글에 없거나 미루어 읽은 것. 눌러서 확인해야 예약 단추가 열린다. */}
          {!bookingComplete && !measuring && checks.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl px-3 py-3" role="group" aria-label="예약 전에 확인할 것" style={{ background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.40)' }}>
              <p className="text-sm font-bold" style={{ color: '#fcd34d' }}>확인할 것 {checks.length}가지</p>
              <ul className="flex flex-col gap-1.5">
                {checks.map((c, i) => (
                  <li key={c.code + i} className="text-xs leading-relaxed" style={{ color: C.text }}>
                    {c.text}
                    {(c.code === 'missing-origin' || c.code === 'missing-destination') && (
                      <button type="button" className="mt-1.5 block min-h-11 rounded-lg px-3 text-xs font-bold"
                        style={{ background: C.inputBg, border: C.inputBorder, color: C.accentSolid }}
                        onClick={() => addStop(c.code === 'missing-origin' ? 'origin' : 'destination')}>
                        + 새 장소
                      </button>
                    )}
                    {c.code === 'time-order' && (
                      <button
                        type="button"
                        onClick={() => { applyTiming(stopsOfDay(reorderVisible(sortStopsByTime), activeDay), writtenDate, touched, startTime); }}
                        className="mt-1.5 block min-h-11 rounded-lg px-3 text-xs font-bold"
                        style={{ background: C.inputBg, border: C.inputBorder, color: C.accentSolid }}
                      >
                        시각 순서로 바꾸기
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                aria-pressed={!needsCheck}
                disabled={chooseStart}
                onClick={() => setCheckedKey(needsCheck ? checksKey : '')}
                className="min-h-11 rounded-xl px-3 text-sm font-bold"
                style={needsCheck
                  ? { background: C.inputBg, border: '1px solid rgba(255,201,21,0.55)', color: C.accentSolid }
                  : { background: 'rgba(110,231,183,0.14)', border: '1px solid rgba(110,231,183,0.45)', color: C.ok }}
              >
                {needsCheck ? '모두 확인했어요' : '✓ 확인함'}
              </button>
            </div>
          )}
          {!bookingComplete && canBook && (
            <p className="text-center text-xs" style={{ color: C.textDim }}>
              {sayDate(date)} {sayTime(startTime)} 출발{isFixedPrice ? '' : `, ${durationHours}시간`}, {geoStops[0].label} → {geoStops[geoStops.length - 1].label}, 장소 {visibleStops.length}곳
            </p>
          )}

          {/* 예약 버튼 */}
          {choosing && !(lostDate && needsCheck) && <p className="text-center text-xs text-amber-200">위에서 예약을 바꿀지 따로 잡을지 골라 주세요.</p>}
          {bookingComplete ? (
            <div className="grid gap-2 sm:grid-cols-2" role="status" aria-live="polite">
              {moreDays && nextDay && (
                <button
                  type="button"
                  onClick={() => { if (rested()) goToDay(nextDay); }}
                  className="min-h-12 rounded-xl px-4 font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-300 sm:col-span-2"
                  style={{ background: C.inputBg, border: '1px solid rgba(255,201,21,0.55)', color: C.accentSolid }}
                >
                  다음 날짜로: {nextDay.date ? sayDate(nextDay.date) : nextDay.text}
                </button>
              )}
              <button
                type="button"
                onClick={() => onViewStatus?.()}
                className="mood-primary-action min-h-12 rounded-xl px-4 font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                style={{ background: C.accent, color: '#17191d' }}
              >
                {bookMsg?.retried ? '예약 확인' : requestedFor[noteKey] === date ? '변경 요청함' : '예약 완료'} ✓ · 현황 보기
              </button>
              <button
                type="button"
                onClick={() => {
                  setBookingComplete(false);
                  setBookMsg(null);
                  setOneMore(date);
                }}
                className="min-h-12 rounded-xl px-4 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                style={{ background: C.inputBg, border: C.inputBorder, color: C.text }}
              >
                같은 내용으로 한 건 더
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => { if (rested()) setConfirming(true); }}
              disabled={booking || !canBook || bookingBlocked || needsCheck}
              className="mood-primary-action min-h-12 w-full rounded-xl px-4 font-bold disabled:opacity-50"
              style={{ background: C.accent, color: '#17191d' }}
            >
              {booking
                ? '예약 중…'
                : bookingBlocked
                  ? !bookingBlockStatus.availabilityReady
                    ? '예약 차단 설정 확인 필요'
                    : bookingBlockStatus.rule?.mode === 'full_day'
                      ? '해당 날짜 예약 불가'
                      : '선택 시각 예약 불가'
                  : textChanged
                    ? '글이 바뀌었어요. 다시 분석해 주세요'
                  : hasBlockingStop
                    ? '주소 확인 후 예약 가능'
                    : hasTooFewStops
                      ? '출발지·도착지 2곳 필요'
                      : tooManyWaypoints
                        ? '경유지 5개 이하로 줄여 주세요'
                        : needsCheck
                          ? '위의 확인할 것부터 봐 주세요'
                          : '예약 내용 확인'}
            </button>
          )}
          {confirming && canBook && !needsCheck && !bookingComplete && (
            <MoodPasteConfirm
              date={date}
              startTime={startTime}
              hours={isFixedPrice ? null : durationHours}
              service={isFixedPrice ? `${MOOD_AIRPORT_LABEL[airportCode]} ${airportDirection === 'sending' ? '샌딩' : '픽업'}` : SERVICE_LABEL[serviceType]}
              amountKRW={estimate.amountKRW}
              stops={visibleStops.map((stop, i) => {
                const { arrivalTime, pickupTime } = visibleRouteSchedule[i] || { arrivalTime: null, pickupTime: null };
                return {
                  time: (i === 0 ? startTime : arrivalTime || pickupTime) || '',
                  leave: i > 0 && arrivalTime && pickupTime && arrivalTime !== pickupTime ? pickupTime : '',
                  label: stop.label, address: stop.address,
                  people: peopleLine(stop),
                };
              })}
              lines={sourceLines}
              memos={result.memos}
              note={note}
              others={daySummaries.filter((one) => one.day.key !== activeDay).map((one) => ({ key: one.day.key, text: `${one.name}: ${one.status || '아직 예약 전'}` }))}
              booking={booking}
              onConfirm={() => { void handleBook().then(() => setConfirming(false)); }}
              onClose={() => setConfirming(false)}
            />
          )}
          {bookMsg && (
            <p className="text-xs text-center" style={{ color: bookMsg.kind === 'ok' ? C.ok : C.danger }}>
              {bookMsg.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default MoodAiBooking;
