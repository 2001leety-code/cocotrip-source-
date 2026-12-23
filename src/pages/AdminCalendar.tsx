import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Users, MapPin, X, Plus, Info, Car, Contact, Loader2, Send } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  collection,
  query,
  where,
  doc,
  runTransaction,
  deleteDoc,
  addDoc,
  deleteField,
  setDoc,
  serverTimestamp,
  type DocumentData,
  type UpdateData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { concertVanDriverLines, concertVanName } from '@/lib/concertVanAdmin';
import { todayKstISO } from '@/lib/bookingCutoff';
import { prettyProductLabel } from '@/lib/productLabel';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { useNow } from '@/lib/useNow';
import { joinLive, liveCount, readConfirmed, watchFresh, type LiveState } from '@/lib/watchFresh';
import { watchBookings, type BookingRow } from '@/lib/watchBookings';
import { BOOKING_WORK, assignedDriver, bookingLabel, bookingStamp, bookingState, dispatchStamp, driversToTell, isOperatorEntered, kstDate, refundAnswerFields, resolveDriver, returnedAfterFailure, shortId, timeMs, tripSpans, withPendingRefund } from '../../api/_shared/booking-state.js';
import { bookingPickupTime } from '../../api/_shared/pickup-time.js';

// --- Types ---
type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'blocked';

interface Driver {
  chatId: string;       // Firestore doc id (= chat_id)
  name: string;
  vehicle: string;
  active: boolean;
}

interface Booking {
  /** 함께 읽은 입금 목록 문서. 저장 직전에 다시 읽는다 (watchBookings.ts). */
  copyId?: string;
  id: string;          // Firestore doc id (orderID for paid bookings, auto-id for blocks/manual)
  collectionName: 'bookings' | 'calendar_blocks';
  /** 원본. 기사 목록과 맞춰 볼 때 쓴다. */
  raw?: FirestoreBooking;
  date: string;        // YYYY-MM-DD
  /** 달력에서 이 일정을 보여 줄 날. 여러 날 여행은 날마다, 자정을 넘기는 운행은 끝날 때까지 다음 날에도 보인다. */
  days: string[];
  customer: string;
  pax: number;
  tourName: string;
  tourDuration?: number;
  extraCharge?: number;
  status: BookingStatus;
  /** 실제 상태와 캘린더 표시를 함께 읽은 결과 (api/_shared/booking-state.js). 막아 둔 날짜에는 없다. */
  state?: ReturnType<typeof bookingState>;
  /** 운영자가 직접 넣은 예약. */
  manual?: boolean;
  price?: number;
  vehicle?: string;
  driver?: string;
  driverChatId?: number;
  driverName?: string;
  driverVehicle?: string;
  dispatchMemo?: string;
  extraCost?: number;
  memo?: string;
  pickup?: string;
  /** 공연 전용 밴만: 기사 배차 글과 같은 줄(호텔 픽업 · 공연 시작 · 공연장 · 호텔). 귀가만은 픽업 시각이 없다. */
  vanLines?: string[];
  requireCarSeat?: boolean;
  requirePicket?: boolean;
  actualEndTime?: string;
  overtimeCost?: number;
  totalCollected?: number;
  // PR-J: PayPal Smart Buttons capture 응답 일부 (capturePaypalOrder.js L85-91 가
  // bookings/{orderID} 에 머지). 운영자 디버깅용 — manual QR 흐름은 pending_bookings
  // 에 별도 저장되며 본 컬럼은 비어있음.
  rawCapturePayload?: {
    payer?: { email_address?: string };
    amount?: { value?: string; currency_code?: string };
    captureID?: string;
    status?: string;
    create_time?: string;
  };
}

// --- Helpers ---
const getDaysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
const getFirstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();

interface FirestoreBooking {
  driverCancelToldAt?: unknown;
  bookingRef?: string;
  orderID?: string;
  payerName?: string;
  /** 2026-12-11: 예약자(폼) 여권 영문 이름 — 있으면 payerName 보다 먼저 보인다. */
  bookerName?: string;
  userEmail?: string;
  paxCount?: number;
  productType?: string;
  status?: string;
  adminStatus?: string;       // admin-overridden status (pending/confirmed/completed)
  tourDate?: string;
  pickupLocation?: string;
  dropoffLocation?: string;
  pickupTime?: string;
  concertVan?: Record<string, string>;
  vehicleType?: string;
  driver?: string;
  driverChatId?: number;
  driverName?: string;
  driverVehicle?: string;
  /** 다시 보내기 전에 이 여행을 알고 있던 기사 (admin-update-booking.js). */
  earlierDriver?: { name?: string; chatId?: string; date?: string };
  dispatchedAt?: unknown;
  dispatchMemo?: string;
  extraCost?: number;
  memo?: string;
  amountUSD?: string | number;
  exchangeRate?: number;
  requireCarSeat?: boolean;
  requirePicket?: boolean;
  actualEndTime?: string;
  /** 배차 창의 [운행 기록] 이 쓰는 종료 시각 (Firestore 시각). */
  actualEndAt?: unknown;
  overtimeCost?: number;
  totalCollected?: number;
  tourDuration?: number;
  extraCharge?: number;
  // PR-J: PayPal capture 디버깅 페이로드. capturePaypalOrder.js 가 bookings/{orderID}
  // 에 merge 저장. manual QR 흐름은 pending_bookings 에 저장되어 본 필드 없음.
  rawCapturePayload?: {
    payer?: { email_address?: string };
    amount?: { value?: string; currency_code?: string };
    captureID?: string;
    status?: string;
    create_time?: string;
  };
}

/** 이 예약을 보여 줄 날들. 마지막 날을 모르는 여행은 떠난 뒤에 확인할 일이 남아 있을 때만 오늘까지 보인다. */
function shownDays(data: FirestoreBooking, state: ReturnType<typeof bookingState>, now: number): string[] {
  const spans = tripSpans(data, now).filter((span) => (!span.guess && !(state.closed && span.noTime && span.date > (data.tourDate || '').slice(0, 10))) || (state.mayContinue && span.date <= kstDate(now)));
  const days = spans.map((span) => span.date);
  const last = spans[spans.length - 1];
  if (last && last.end > 24 && !state.ended && !state.closed && (state.status !== 'cancelled' || state.check)) days.push(kstDate(Date.parse(`${last.date}T00:00:00+09:00`) + 24 * 60 * 60 * 1000));
  return days.length ? days : [(data.tourDate || '').slice(0, 10)];
}

function mapFirestoreToBooking(id: string, data: FirestoreBooking, now: number): Booking {
  const state = bookingState(data, now);
  const assigned = assignedDriver(data);
  const priceUSD = parseFloat(String(data.amountUSD || 0));
  return {
    id,
    collectionName: 'bookings',
    date: (data.tourDate || '').slice(0, 10),
    days: shownDays(data, state, now),
    customer: data.bookerName || data.payerName || data.userEmail || '-',
    pax: Number(data.paxCount || 0),
    tourName: concertVanName(data.productType) || data.productType || '예약',
    vanLines: concertVanDriverLines(data),
    status: state.status,
    state,
    manual: isOperatorEntered(data),
    pickup: data.pickupLocation || '',
    price: priceUSD || 0,
    vehicle: assigned.vehicle,
    driver: assigned.name,
    driverChatId: data.driverChatId,
    driverName: data.driverName || '',
    driverVehicle: data.driverVehicle || '',
    raw: data,
    dispatchMemo: data.dispatchMemo || '',
    extraCost: data.extraCost || 0,
    memo: data.memo || '',
    requireCarSeat: !!data.requireCarSeat,
    requirePicket: !!data.requirePicket,
    actualEndTime: kstInput(data.actualEndAt) || data.actualEndTime || '',
    overtimeCost: data.overtimeCost || 0,
    totalCollected: data.totalCollected || 0,
    tourDuration: data.tourDuration,
    extraCharge: data.extraCharge,
    rawCapturePayload: data.rawCapturePayload,
  };
}

interface FirestoreBlock {
  date?: string;
  vehicle?: string;
  reason?: string;
}

function mapFirestoreToBlock(id: string, data: FirestoreBlock): Booking {
  return {
    id,
    collectionName: 'calendar_blocks',
    date: (data.date || '').slice(0, 10),
    days: [(data.date || '').slice(0, 10)],
    customer: '-',
    pax: 0,
    tourName: data.reason || '일정 마감',
    status: 'blocked',
    pickup: '-',
    price: 0,
    vehicle: data.vehicle || '',
    memo: data.reason || '',
  };
}

const STATUS_COLORS: Record<BookingStatus, string> = {
  pending: 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30',
  confirmed: 'bg-green-500/20 text-green-400 border border-green-500/30',
  completed: 'bg-blue-500/20 text-blue-400 border border-blue-500/30',
  cancelled: 'bg-red-500/20 text-red-400 border border-red-500/30 line-through',
  blocked: 'bg-gray-800 text-gray-400 border border-white/15'
};

/** 폰 달력의 점. 옅은 배경색을 그대로 쓰면 어두운 바탕에서 거의 보이지 않았다. */
const DOT_COLORS: Record<BookingStatus, string> = {
  pending: 'bg-amber-300',
  confirmed: 'bg-emerald-400',
  completed: 'bg-sky-400',
  cancelled: 'bg-rose-400',
  blocked: 'bg-slate-400',
};

/** 사람이 확인해야 하는 예약은 취소나 대기와 다른 색으로 보인다. 취소선이 있으면 끝난 일로 읽힌다. */
const CHECK_COLOR = 'bg-orange-500/20 text-orange-300 border border-orange-400/50';
const CHECK_DOT = 'bg-orange-500 ring-1 ring-orange-100';
const chipColor = (item: Booking) => (item.state?.check || item.state?.refund ? CHECK_COLOR : STATUS_COLORS[item.status]);
const dotColor = (item: Booking) => (item.state?.check || item.state?.refund ? CHECK_DOT : DOT_COLORS[item.status]);

const STATUS_LABELS: Record<BookingStatus, string> = {
  pending: '대기',
  confirmed: '확정',
  completed: '운행종료',
  cancelled: '취소',
  blocked: '막음'
};

const UNKNOWN_DAY = {
  checking: '서버에 확인하는 중입니다.',
  failed: '불러오지 못해 일정이 있는지 알 수 없습니다.',
};

/** 사람이 확인해야 하는 예약. 이름표와 설명을 화면 안에서 똑같이 쓴다. */
const CHECKS = {
  calendar: { label: BOOKING_WORK.cancel_check.note, text: '달력에서만 취소입니다. 실제 예약은 아직 살아 있어 배차 시간표에도 남아 있습니다.' },
  refund: { label: BOOKING_WORK.refund_check.note, text: '취소나 환불이 끝나지 않았습니다. 결과를 확인하기 전에는 배차할 수 없습니다.' },
  payment: { label: BOOKING_WORK.payment_check.note, text: '입금 대기인데 결제된 기록도 남아 있습니다. 어느 쪽이 맞는지 확인하기 전에는 배차할 수 없고 매출로도 세지 않습니다.' },
};
/** 돌려줄 돈이 남았을 때의 설명. 여행이 취소됐는지에 따라 다르다. */
function refundText({ state, raw }: Booking) {
  if (!state) return '';
  const { closed, check, refund, partial } = state;
  if (refund === 'due' && (closed || partial) && returnedAfterFailure(raw)) return '환불이 한 번 실패한 뒤에 환불이 끝났다는 알림이 왔습니다. 페이팔에서 더 돌려줄 돈이 없는 것을 확인했으면 [환불 끝난 것 확인함]을 눌러 주세요.';
  if (refund === 'failed' && returnedAfterFailure(raw)) return '환불이 한 번 실패한 뒤에 환불이 끝났다는 알림이 왔습니다. 실패한 환불을 다시 보낸 것인지, 다른 환불인지 페이팔에서 확인한 뒤 골라 주세요.';
  if (refund === 'failed' && check !== 'refund') return `돌려주려던 돈이 나가지 않았습니다. ${check ? '' : '여행은 그대로입니다. '}${partial ? '앞서 돌려준 돈은 매출에서 뺐습니다. ' : ''}페이팔에서 다시 돌려줬으면 [다시 돌려준 것 확인함]을, 돌려주지 않기로 했으면 [돌려주지 않기로 함]을 눌러 주세요.`;
  if (refund === 'failed') return `환불이 실패했습니다. 돈은 아직 우리에게 있고 여행도 취소되지 않았습니다. ${partial ? '앞서 돌려준 돈은 매출에서 뺐습니다. ' : ''}페이팔에서 다시 돌려주고 여행을 취소했으면 [다시 환불함, 예약 취소]를, 여행을 그대로 하면 [여행은 그대로]를 눌러 주세요.`;
  if (refund === 'unsure') return '돌려준 금액이 받은 돈과 거의 같아 전액 환불인지 일부 환불인지 알 수 없습니다. 아래에서 골라 주세요. 고르기 전에는 배차와 매출에서 뺍니다.';
  if (check === 'refund' && !closed) return '취소나 환불이 끝나지 않았습니다. 페이팔에서 결과를 확인한 뒤 골라 주세요. 고르기 전에는 배차할 수 없습니다.';
  if (closed) return '예약은 취소됐지만 환불이 끝났다는 기록이 없습니다. 페이팔에서 돈이 나갔는지 확인해 주세요.';
  return `환불이 끝났다는 기록이 없습니다. 페이팔에서 확인해 주세요.${check ? '' : ' 여행은 그대로입니다.'}`;
}
const statusLabel = (item: Booking) => (item.state ? bookingLabel(item.state) : STATUS_LABELS[item.status]);

/** 기사를 비울 때 함께 지우는 칸. */
const DRIVER_FIELDS = ['driver', 'driverName', 'driverVehicle', 'driverChatId', 'dispatchStatus', 'dispatchedAt', 'dispatchedTo', 'dispatchedDriverId', 'dispatchOfferId', 'acceptedAt', 'driverAssigned', 'earlierDriver', 'driverCancelToldAt'];
/** 이름 없이 번호만 적힌 기사도 있다. */
const nameOrNumber = (name?: string, chatId?: unknown) => name || (chatId ? `번호 ${chatId}` : '');
const NO_DRIVER = () => Object.fromEntries(DRIVER_FIELDS.map((key) => [key, deleteField()]));

/** 기사 이름 옆에 붙이는 말. 이름만 보이면 못 보낸 배차도 끝난 것으로 읽힌다. */
const DISPATCH_NOTES: Record<string, string> = { waiting: '수락 대기', failed: '보내지 못함', rejected: '거절함', no_answer: '응답 없음', changed: '바뀐 내용을 모름' };
/** datetime-local 칸에 넣을 한국 시각. */
const kstInput = (value: unknown) => { const ms = timeMs(value); return ms ? new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 16) : ''; };

const HEADER_BUTTON = 'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-slate-100 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';

type NextStep = { to: 'confirmed' | 'completed' | 'cancelled' | 'original' | keyof typeof REFUND_ANSWERS; label: string };
/** 환불을 확인하며 고르는 답. 여행을 하는지와 돈이 끝났는지를 따로 적는다. */
const REFUND_ANSWERS = {
  refund_full: { answer: { trip: 'off', money: 'done' }, question: '전액 환불이 끝난 것을 페이팔에서 확인하셨나요?\n\n여행은 취소로 보고 할 일에서 뺍니다. 여기서 돈이 나가지는 않습니다.' },
  refund_done: { answer: { money: 'done' }, question: '환불이 끝난 것을 페이팔에서 확인하셨나요?\n\n할 일에서 빠집니다. 여기서 돈이 나가지는 않습니다.' },
  refund_none: { answer: { money: 'none' }, question: '돌려주지 않기로 하셨나요?\n\n할 일에서 빠지고 매출은 그대로 둡니다. 손님에게 따로 알려 드리지 않습니다.' },
  trip_on: { answer: { trip: 'on' }, question: '여행은 그대로인가요?\n\n다시 배차할 수 있습니다. 돌려줄 돈이 남아 있으면 계속 할 일로 보입니다.' },
} as const;
const isRefundAnswer = (to: NextStep['to']): to is keyof typeof REFUND_ANSWERS => to in REFUND_ANSWERS;
/** 지금 상태에서 바로 할 수 있는 일. 되돌리기는 늘 캘린더 표시를 지워 원래 상태로 간다 (확정으로 써 넣지 않는다). */
function nextSteps({ status, state }: Booking): NextStep[] {
  if (!state) return [];
  if (state.refund === 'unsure') return [{ to: 'refund_full', label: '전액 환불이 맞음' }, { to: 'trip_on', label: '일부 환불, 여행은 그대로' }];
  const refunded: NextStep[] = state.refund === 'failed' && state.check === 'refund' ? [{ to: 'refund_full', label: '다시 환불함, 예약 취소' }, { to: 'trip_on', label: '여행은 그대로' }]
    : state.refund === 'due' && state.check === 'refund' && !state.closed ? [{ to: 'refund_full', label: '환불 끝남, 예약 취소' }, { to: 'trip_on', label: '여행은 그대로' }]
    : state.refund === 'failed' ? [{ to: 'refund_done', label: '다시 돌려준 것 확인함' }, { to: 'refund_none', label: '돌려주지 않기로 함' }]
    : state.refund === 'due' ? [{ to: 'refund_done', label: '환불 끝난 것 확인함' }] : [];
  if (state.closed || (state.check && state.check !== 'calendar')) return refunded;
  const cancel: NextStep = { to: 'cancelled', label: '취소로 바꾸기' };
  if (status === 'cancelled') return [...refunded, { to: 'original', label: '취소 표시 되돌리기' }];
  if (status === 'confirmed') return [...refunded, { to: 'completed', label: '운행종료로 바꾸기' }, cancel];
  if (status === 'completed') return state.original === 'completed' ? refunded : [...refunded, { to: 'original', label: state.original === 'confirmed' ? '확정으로 되돌리기' : '대기로 되돌리기' }];
  return state.canConfirm ? [{ to: 'confirmed', label: '확정으로 바꾸기' }, cancel] : [cancel];
}

async function loadDrivers() {
  const snap = await readConfirmed(collection(db, 'drivers'));
  const list: Driver[] = [];
  // 쉬는 기사도 함께 둔다. 고를 수는 없지만, 이미 맡은 예약의 이름을 찾고 이름이 같은 다른 기사와 가르는 데 필요하다.
  snap.forEach((d) => {
    const data = d.data();
    list.push({ chatId: d.id, name: data.name || '', vehicle: data.vehicle || '', active: data.active !== false });
  });
  return list;
}

export default function AdminCalendar() {
  const { user } = useAuth();
  // 오늘은 항상 한국 날짜다. toISOString() 은 UTC 라 아침 9시 전에는 어제를 오늘로 보여 줬다.
  const today = todayKstISO();
  const [searchParams] = useSearchParams();
  const requestedDate = searchParams.get('date') || '';
  const linkedDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(requestedDate) ? requestedDate : null;
  // 할 일이나 시간표에서 고른 예약. 그날 예약이 여럿이면 어느 것인지 찾아야 하므로 테두리를 두르고 그 자리로 옮긴다.
  const focusId = searchParams.get('booking') || '';
  const focusShown = useRef('');
  const showFocused = useCallback((card: HTMLDivElement | null) => {
    const list = card?.parentElement;
    if (!card || !list || focusShown.current === focusId) return;
    focusShown.current = focusId;
    list.scrollTop = card.offsetTop - list.offsetTop - 16;
  }, [focusId]);
  const [currentDate, setCurrentDate] = useState(() => {
    const [y, m] = (linkedDate || today).split('-').map(Number);
    return new Date(y, m - 1, 1);
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(linkedDate);
  const [isDrawerOpen, setIsDrawerOpen] = useState(Boolean(linkedDate));
  const [bookingDocs, setBookingDocs] = useState<BookingRow[]>([]);
  const now = useNow();
  const bookings = useMemo(() => bookingDocs.map(({ id, data, copyId }) => ({ ...mapFirestoreToBooking(id, data, now), copyId })), [bookingDocs, now]);
  const [blocks, setBlocks] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  // 예약과 막아 둔 날짜는 따로 읽으므로 확인 상태도 따로 둔다. 둘 다 확인돼야 건수를 말한다.
  const [bookingsLive, setBookingsLive] = useState<LiveState>('checking');
  const [blocksLive, setBlocksLive] = useState<LiveState>('checking');
  const live = joinLive(bookingsLive, blocksLive);
  const bookingsError = bookingsLive === 'failed';
  const [reloadKey, setReloadKey] = useState(0);

  // Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'booking' | 'block'>('booking');
  const [formData, setFormData] = useState<Partial<Booking>>({ status: 'confirmed' });
  const [submitting, setSubmitting] = useState(false);

  // Dispatch Modal States — 예약 카드 → 배차 상세 입력
  const [dispatchBooking, setDispatchBooking] = useState<Booking | null>(null);
  const [allDrivers, setDrivers] = useState<Driver[]>([]);
  const drivers = useMemo(() => allDrivers.filter((d) => d.active), [allDrivers]);
  const [driversLoading, setDriversLoading] = useState(true);
  const [driversFailed, setDriversFailed] = useState(false);
  const [dispatchForm, setDispatchForm] = useState({
    driverChatId: '',
    dispatchMemo: '',
    actualEndAt: '',
    extraCost: '',
  });
  // 이 창에서 손댄 칸. 보내기에 실패한 뒤 다시 보내도, 지운 칸은 서버에 저장된 값까지 지워진다. 손대지 않은 칸은 보내지 않는다.
  const [touched, setTouched] = useState<Partial<Record<keyof typeof dispatchForm, true>>>({});
  const editDispatch = (field: keyof typeof dispatchForm, value: string) => { setDispatchForm({ ...dispatchForm, [field]: value }); setTouched({ ...touched, [field]: true }); };
  // record = 운행 종료 시각과 비용만 적는다. 기사에게 보내지 않는다.
  const [dispatchMode, setDispatchMode] = useState<'dispatch' | 'record'>('dispatch');
  // 보내는 중인 예약들. 창을 닫고 다른 예약을 열어도 서로 섞이지 않게 예약마다 따로 둔다.
  const [sendingIds, setSendingIds] = useState<string[]>([]);
  const dispatchSubmitting = Boolean(dispatchBooking && sendingIds.includes(dispatchBooking.id));
  // 지금 열려 있는 배차 창. 늦게 온 결과가 그사이 연 다른 예약 창에 뜨거나 그 창을 닫지 않게 견준다.
  const [seenStamp, setSeenStamp] = useState(''); // 배차 창을 열 때 본 예약 내용
  const openWindow = useRef<Booking | null>(null);
  useEffect(() => { openWindow.current = dispatchBooking; }, [dispatchBooking]);
  const [dispatchToast, setDispatchToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfMonth(year, month);

  const nextMonthDate = new Date(year, month + 2, 1);
  const monthRangeEnd = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`;
  const [previousMonthRangeEnd, setPreviousMonthRangeEnd] = useState(monthRangeEnd);
  if (previousMonthRangeEnd !== monthRangeEnd) {
    setPreviousMonthRangeEnd(monthRangeEnd);
    setLoading(true);
    setBookingsLive('checking');
    setBlocksLive('checking');
  }

  // Firestore real-time listeners — current month +/- 1
  useEffect(() => {
    const prevMonthDate = new Date(year, month - 1, 1);
    const rangeStart = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}-01`;

    const bookingsQ = query(
      collection(db, 'bookings'),
      where('tourDate', '>=', rangeStart),
      where('tourDate', '<', monthRangeEnd),
    );
    const blocksQ = query(
      collection(db, 'calendar_blocks'),
      where('date', '>=', rangeStart),
      where('date', '<', monthRangeEnd),
    );

    const unsubB = watchBookings(
      bookingsQ,
      (list) => {
        setBookingDocs(list);
        setLoading(false);
      },
      setBookingsLive,
      (err) => {
        console.error('[AdminCalendar] bookings listen error:', err);
        setLoading(false);
      },
    );

    const unsubBlk = watchFresh(
      blocksQ,
      (snap) => {
        const list: Booking[] = [];
        snap.forEach((d) => list.push(mapFirestoreToBlock(d.id, d.data() as FirestoreBlock)));
        setBlocks(list);
      },
      setBlocksLive,
      (err) => console.error('[AdminCalendar] blocks listen error:', err),
    );

    return () => {
      unsubB();
      unsubBlk();
    };
  }, [year, month, monthRangeEnd, reloadKey]);

  // P305 (2026-05-30, audit 3): 수동 예약 모달의 vehicle/driver dropdown 을
  // Firestore drivers 컬렉션 fetch 로 변경. 이전 하드코딩 (김기사·이기사·스타리아 1호)
  // 은 실제 drivers 컬렉션과 불일치 → 배차 텔레그램 chat_id 매칭 불가.
  // active=true 기사만 표시. driver.vehicle 가 같이 들어있어 vehicle dropdown 도
  // 자동 매칭 (drivers 컬렉션 doc 1개 = name + vehicle 1쌍).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await loadDrivers();
        if (cancelled) return;
        setDrivers(list);
        setDriversFailed(false);
      } catch (err) {
        console.error('[AdminCalendar] drivers mount fetch failed:', err);
        if (!cancelled) { setDrivers([]); setDriversFailed(true); }
      } finally {
        if (!cancelled) setDriversLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 차량 목록 — drivers 의 vehicle 필드 unique set (수동 예약 dropdown 용)
  const uniqueVehicles = useMemo(
    () => Array.from(new Set(drivers.map((d) => d.vehicle).filter(Boolean))),
    [drivers],
  );

  /** 배정된 기사와 배차 상태. 운영센터, 배차 시간표, 알림과 같은 판정(booking-state.js)을 읽는다. */
  const driverText = ({ raw, state }: Booking) => {
    if (!raw || !state) return { text: '기사 미배정', warn: false };
    if (!state.needsCar) return { text: '차 없는 상품', warn: false };
    const { name, reason } = resolveDriver(raw, allDrivers);
    if (!name) return { text: state.dispatchWork ? BOOKING_WORK.no_driver.note : '기사 없음', warn: false };
    // 끝난 운행의 옛 거절은 적지 않는다. 끝날 때가 지난 뒤에 새로 보낸 배차는 판정이 여행이 이어지는 것으로 본다.
    const note = (state.canDispatch && !state.ended && DISPATCH_NOTES[state.dispatch]) || (reason === 'same_name' ? '같은 이름의 기사가 있음' : '');
    return { text: `${name}${note ? ` (${note})` : ''}`, warn: Boolean(note) };
  };
  /** 이름이 같은 기사가 둘이면 차량과 번호까지 보여 가른다. */
  const driverOption = (d: Driver) => `${d.name || '(이름 없음)'}${d.vehicle ? ` · ${d.vehicle}` : ''}${drivers.some((other) => other !== d && other.name === d.name) ? ` · 번호 ${d.chatId}` : ''}`;

  const allItems = useMemo(() => [...bookings, ...blocks], [bookings, blocks]);

  // 보고 있는 달의 일정. 이번 달이면 지난 날은 빼고 오늘부터 보인다.
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const agendaIsCurrent = today.startsWith(monthKey);
  // 먼저 떠나 아직 끝나지 않은 여행. 날짜가 지났다고 빼면 기사 문제가 남은 여행이 사라진다.
  const stillGoing = (item: Booking) => Boolean(item.state && !item.state.ended && !item.state.closed) && item.days.some((day) => day >= today);
  const agenda = allItems
    .filter((item) => (item.status !== 'cancelled' || item.state?.check || item.state?.works.includes('driver_cancel')) && item.days.some((day) => day.startsWith(monthKey)) && (!agendaIsCurrent || item.date >= today || stillGoing(item)))
    .sort((a, b) => a.date.localeCompare(b.date));

  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));

  const days: (number | null)[] = (Array.from({ length: firstDay }, (): null => null) as (number | null)[]).concat(
    Array.from({ length: daysInMonth }, (_, i) => i + 1)
  );

  const handleDateClick = (dateStr: string) => {
    setSelectedDate(dateStr);
    setIsDrawerOpen(true);
  };

  /** 확인창을 띄워 둔 사이 새 환불 실패 같은 것이 들어왔으면 저장하지 않는다. 보고 누른 예약과 지금 예약이 같을 때만 적는다. */
  const saveIfSame = (booking: Booking, fields: UpdateData<DocumentData>) => runTransaction(db, async (tx) => {
    const ref = doc(db, 'bookings', booking.id);
    const latest = await tx.get(ref);
    const copy = booking.copyId ? await tx.get(doc(db, 'pending_bookings', booking.copyId)) : null;
    if (!latest.exists()) throw new Error('예약이 지워졌습니다.');
    if (bookingStamp(copy?.exists() ? withPendingRefund(latest.data(), copy.data()) : latest.data()) !== bookingStamp(booking.raw)) throw new Error('확인하는 사이 예약이 바뀌었습니다. 바뀐 내용을 보고 다시 눌러 주세요.');
    tx.update(ref, fields);
  });

  /** 아직 떠나지 않은 여행인지. 오늘 여행은 픽업 시각을 알 때만 가린다. */
  const notLeft = ({ date, raw }: Booking) => {
    const time = raw && bookingPickupTime(raw);
    return date > today || Boolean(date === today && time && now < Date.parse(`${date}T${time}:00+09:00`));
  };

  const handleStatusChange = async (booking: Booking, { to }: NextStep) => {
    if (isRefundAnswer(to)) {
      const { question, answer } = REFUND_ANSWERS[to];
      // 취소를 이미 들은 기사는 오지 않는다. 여행을 하기로 하면 옛 수락을 지우고 다시 배차하게 한다.
      const rehire = to === 'trip_on' && Boolean(booking.raw?.driverCancelToldAt);
      if (!confirm(question + (rehire ? '\n\n취소를 알린 기사는 빠지고 기사 미배정이 됩니다. 다시 배차해 주세요.' : '') + (to === 'refund_full' && booking.driver ? `\n\n${booking.driver} 기사에게는 알림이 가지 않으니 직접 알려 주세요.` : ''))) return;
      try {
        await saveIfSame(booking, { ...refundAnswerFields(booking.raw, answer), ...(rehire ? NO_DRIVER() : {}), refundCheckedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } catch (err) {
        console.error('[AdminCalendar] refund check failed:', err);
        alert('저장 실패: ' + (err instanceof Error ? err.message : 'unknown'));
      }
      return;
    }
    const nextStatus = to === 'original' ? booking.state?.original || 'pending' : to;
    // 취소를 알린 기사는 이제 오지 않는다. 되돌리면 그 기사의 옛 수락이 살아나지 않게 기사를 비우고 다시 배차하게 한다.
    const released = Boolean(booking.raw?.driverCancelToldAt) && nextStatus !== 'cancelled' && nextStatus !== 'completed';
    // 폰에서 스치기만 해도 바뀌지 않도록 모든 단계에서 한 번 묻는다.
    const note = released ? '\n\n취소를 알린 기사는 빠지고 기사 미배정이 됩니다. 다시 배차해 주세요.'
      : nextStatus === 'completed' && notLeft(booking) ? '\n\n아직 떠나지 않은 여행입니다. 바꾸면 할 일과 배차 알림에서 빠집니다.'
      : nextStatus !== 'cancelled' ? '' : booking.manual
      ? `\n\n직접 넣은 예약이라 배차 시간표에서도 빠집니다.${booking.driver ? ` ${booking.driver} 기사에게는 알림이 가지 않으니 직접 알려 주세요.` : ''}`
      : "\n\n예약이 실제로 취소되지는 않습니다. '취소 처리 확인 필요'로 표시되고 배차에도 남습니다. 환불과 손님 안내는 '모든 예약' 화면에서 따로 해야 합니다.";
    if (!confirm(`[${statusLabel(booking)}]에서 [${STATUS_LABELS[nextStatus]}]로 바꿀까요?${note}`)) return;

    try {
      await saveIfSame(booking, {
        adminStatus: to === 'original' ? deleteField() : to,
        completedMarkedAt: to === 'completed' ? serverTimestamp() : deleteField(), // 예정보다 일찍 끝냈으면 남은 시간을 비운다
        ...(released ? NO_DRIVER() : {}),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('[AdminCalendar] status update failed:', err);
      alert('상태 변경 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    }
  };

  const tellDriver = async (booking: Booking) => {
    if (!confirm(`${driversToTell(booking.raw, allDrivers) ? `${driversToTell(booking.raw, allDrivers)} 기사` : '맡은 기사'}에게 취소를 알렸나요?\n\n할 일에서 빠집니다. 여기서 기사에게 글이 가지는 않습니다.`)) return;
    try {
      await saveIfSame(booking, { driverCancelToldAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } catch (err) {
      console.error('[AdminCalendar] driver told failed:', err);
      alert('저장 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    }
  };

  const openAddModal = (mode: 'booking' | 'block', dateStr?: string) => {
    setModalMode(mode);
    setFormData({
      date: dateStr || today,
      status: mode === 'block' ? 'blocked' : 'confirmed',
      tourName: mode === 'block' ? '일정 마감' : '',
      customer: mode === 'block' ? '-' : '',
      pax: mode === 'block' ? 0 : 2
    });
    setIsAddModalOpen(true);
    setIsDrawerOpen(false);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalMode === 'booking' && blocks.some((block) => block.date === formData.date) && !confirm('막아 둔 날짜입니다. 그래도 예약을 추가할까요?')) return;
    setSubmitting(true);
    try {
      if (modalMode === 'block') {
        await addDoc(collection(db, 'calendar_blocks'), {
          date: formData.date!,
          vehicle: formData.vehicle || '',
          reason: formData.memo || formData.tourName || '일정 마감',
          createdAt: serverTimestamp(),
        });
      } else {
        // 어드민 수동 예약: bookings 컬렉션에 createdBy='admin' 마킹
        const docId = `MANUAL-${Date.now()}`;
        await setDoc(doc(db, 'bookings', docId), {
          bookingRef: docId,
          orderID: docId,
          createdBy: 'admin',
          tourDate: formData.date!,
          payerName: formData.customer || '-',
          userEmail: '',
          paxCount: formData.pax || 0,
          productType: formData.tourName || '수동 예약',
          status: 'confirmed',
          adminStatus: 'confirmed',
          pickupLocation: formData.pickup || '',
          vehicleType: formData.vehicle || '',
          driver: formData.driver || '',
          // 이름이 같은 기사가 있어도 고른 사람이 남도록 등록 번호를 함께 적는다.
          ...(formData.driverChatId ? { driverChatId: formData.driverChatId, driverName: formData.driver || '' } : {}),
          memo: formData.memo || '',
          tourDuration: formData.tourDuration || 10,
          extraCharge: formData.extraCharge || 30000,
          requireCarSeat: !!formData.requireCarSeat,
          requirePicket: !!formData.requirePicket,
          amountUSD: formData.price || 0,
          createdAt: serverTimestamp(),
        });
      }
      setIsAddModalOpen(false);
    } catch (err) {
      console.error('[AdminCalendar] add failed:', err);
      alert('추가 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedItems = allItems.filter((item) => item.days.includes(selectedDate || ''));

  // 서버가 확인해 준 내용일 때만 바꾸게 한다. 옛 일정을 보고 상태를 바꾸거나 지우지 않게.
  const canChange = (item: Booking) => (item.collectionName === 'bookings' ? bookingsLive : blocksLive) === 'live';

  const handleDelete = async (item: Booking) => {
    const question = item.collectionName === 'calendar_blocks'
      ? `${item.date} 일정 막기를 지울까요?`
      : `${item.date} ${item.tourName} (${item.customer}) 예약 기록을 완전히 지울까요?\n\n되돌릴 수 없고, 환불이나 손님 안내는 되지 않습니다. 달력에서 취소로만 표시하려면 [취소로 바꾸기]를 누르세요.`;
    if (!confirm(question)) return;
    try {
      await deleteDoc(doc(db, item.collectionName, item.id));
    } catch (err) {
      console.error('[AdminCalendar] delete failed:', err);
      alert('삭제 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    }
  };

  // 배차 모달 오픈 — 기사 목록 fetch + 기존 값 prefill
  const openDispatchModal = async (booking: Booking, mode: 'dispatch' | 'record' = 'dispatch') => {
    if (booking.collectionName !== 'bookings' || sendingIds.includes(booking.id)) return; // 보내는 중인 예약을 다시 열면 저장 전의 옛 메모가 보인다
    setDispatchMode(mode);
    setDispatchBooking({ ...booking }); // 같은 예약을 다시 열어도 새 창으로 친다
    setSeenStamp(dispatchStamp(booking.raw));
    setDispatchForm({
      driverChatId: booking.driverChatId ? String(booking.driverChatId) : '',
      dispatchMemo: booking.dispatchMemo || '',
      actualEndAt: booking.actualEndTime || '',
      extraCost: booking.extraCost ? String(booking.extraCost) : '',
    });
    setTouched({});
    setDispatchToast(null);
    setIsDrawerOpen(false); // 드로어 닫고 모달 열기
    if (mode === 'record') return;

    // active=true 기사 목록 fetch (간단한 1회 fetch — 기사 변경 빈도 낮음)
    setDriversLoading(true);
    try {
      setDrivers(await loadDrivers());
      setDriversFailed(false);
    } catch (err) {
      console.error('[AdminCalendar] drivers fetch failed:', err);
      setDrivers([]);
      setDriversFailed(true);
    } finally {
      setDriversLoading(false);
    }
  };

  // 배차 창을 열어 둔 사이 예약이 취소되거나 연결이 끊기면 보내지 못하게 한다. 서버도 저장하는 순간 다시 확인한다.
  const dispatchLatest = dispatchBooking ? bookings.find((item) => item.id === dispatchBooking.id) : undefined;
  const dispatchBlocked = !dispatchBooking || dispatchToast?.kind === 'success' ? '' : bookingsLive !== 'live'
    ? '서버에 확인하는 중입니다. 연결되면 배차할 수 있습니다.'
    : dispatchMode === 'record' ? (dispatchLatest ? '' : '예약이 지워졌습니다. 창을 닫고 다시 확인해 주세요.')
    : !dispatchLatest?.state?.canDispatch ? '창을 열어 둔 사이 예약이 취소되거나 바뀌었습니다. 창을 닫고 예약을 다시 확인해 주세요.'
    : dispatchStamp(dispatchLatest.raw) !== seenStamp ? '창을 열어 둔 사이 여행 날짜, 장소, 메모 같은 예약 내용이 바뀌었습니다. 창을 닫고 바뀐 내용을 본 뒤 다시 보내 주세요.' : '';

  // 다른 기사로 바꾸면 앞 기사에게는 아무 알림도 가지 않는다. 거절했거나 보내지 못한 기사는 모르고 있어도 된다.
  const previousDriver = dispatchBooking && dispatchForm.driverChatId && dispatchBooking.state && dispatchForm.driverChatId !== String(dispatchBooking.driverChatId || '')
    ? !['none', 'failed', 'rejected'].includes(dispatchBooking.state.dispatch) ? nameOrNumber(dispatchBooking.driver, dispatchBooking.driverChatId) : nameOrNumber(dispatchBooking.raw?.earlierDriver?.name, dispatchBooking.raw?.earlierDriver?.chatId) : '';

  const closeDispatchModal = () => {
    setDispatchBooking(null);
    setDispatchForm({ driverChatId: '', dispatchMemo: '', actualEndAt: '', extraCost: '' });
    setDispatchToast(null);
  };

  // 배차 저장 — POST /api/admin-update-booking
  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchBooking || !user || dispatchBlocked || dispatchSubmitting) return;
    const recording = dispatchMode === 'record';
    if (!recording && !dispatchForm.driverChatId) {
      setDispatchToast({ kind: 'error', message: '기사를 선택해 주세요.' });
      return;
    }

    const sent = dispatchBooking;
    const stillOpen = () => openWindow.current === sent;
    // 창이 이미 닫혔거나 다른 예약으로 바뀌었으면 어느 예약의 일인지 밝혀 따로 알린다.
    const fail = (message: string) => (stillOpen()
      ? setDispatchToast({ kind: 'error', message })
      : alert(`${sent.date} ${sent.tourName} (${sent.customer}) ${recording ? '운행 기록' : '배차'}\n${message}`));
    setSendingIds((ids) => [...ids, sent.id]);
    setDispatchToast(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-update-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          orderID: sent.id,
          // 손댄 칸만 보낸다. 빈 글자는 '일부러 비웠다' 는 뜻이라 서버가 저장된 값도 지운다.
          ...(recording ? {
            action: 'record',
            actualEndAt: touched.actualEndAt ? dispatchForm.actualEndAt : undefined,
            extraCost: touched.extraCost ? dispatchForm.extraCost : undefined,
          } : {
            action: 'dispatch',
            driverChatId: dispatchForm.driverChatId,
            seen: seenStamp,
            ...(touched.dispatchMemo ? { dispatchMemo: dispatchForm.dispatchMemo } : {}),
          }),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const msg = json.error || `저장 실패 (HTTP ${res.status})`;
        throw new Error(msg);
      }

      // 부분 성공 — Firestore 업데이트는 됐지만 텔레그램 발송 실패
      if (json.partial) {
        if (stillOpen() && json.data?.seen) setSeenStamp(json.data.seen); // 방금 저장한 메모까지 본 것이다. 창을 닫지 않고 다시 보낼 수 있다
        fail('기사 이름은 저장했지만 기사에게 보내지 못했습니다. 아직 배차된 것이 아닙니다. 다시 보내거나 기사에게 직접 연락해 주세요.');
      } else if (stillOpen()) {
        setDispatchToast({ kind: 'success', message: recording ? '운행 기록을 저장했습니다.' : '기사에게 배차 요청을 보냈습니다. 기사가 수락하면 배차가 끝납니다.' });
        // 1.5초 후 모달 닫기
        setTimeout(() => { if (stillOpen()) closeDispatchModal(); }, 1500);
      }
    } catch (err) {
      console.error('[AdminCalendar] dispatch failed:', err);
      fail(`저장하지 못했습니다: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setSendingIds((ids) => ids.filter((id) => id !== sent.id));
    }
  };

  return (
    <div className="min-h-screen bg-[#111318] text-white">
      <AdminPageHeader
        title={<>예약 캘린더{loading && <Loader2 className="ml-2 inline h-4 w-4 animate-spin text-slate-400" />}</>}
        actions={<>
          <button onClick={() => openAddModal('block')} className={HEADER_BUTTON}>막기</button>
          <button onClick={() => openAddModal('booking')} className={`${HEADER_BUTTON} bg-violet-500/25`}><Plus className="h-4 w-4" />예약</button>
        </>}
      />
      <div className="mx-auto max-w-6xl px-3 pb-6 pt-3 sm:px-4">
        <div className="mb-3">
          <div className="flex items-center justify-between md:justify-center gap-3 md:gap-6">
            <button onClick={prevMonth} className="p-2 hover:bg-gray-800 rounded-lg transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center" aria-label="이전 달">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-base sm:text-lg font-semibold min-w-[100px] sm:min-w-[120px] text-center">
              {year}년 {month + 1}월
            </span>
            <button onClick={nextMonth} className="p-2 hover:bg-gray-800 rounded-lg transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center" aria-label="다음 달">
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

        </div>

        {live === 'failed' && (
          <div role="alert" className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
            <p className="font-semibold text-rose-200">{bookingsError ? '예약을 불러오지 못했습니다.' : '막아 둔 날짜를 불러오지 못했습니다.'}</p>
            <p className="mt-1 text-xs text-white/70">달력이 비어 보여도 일정이 없다는 뜻이 아닙니다.</p>
            <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-2 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
              다시 불러오기
            </button>
          </div>
        )}

        <StaleNote state={live} hasOld={!loading} />

        {/* Calendar Grid — 모바일에서는 셀 작아짐, 점만 표시 / 데스크톱은 풀텍스트 */}
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl overflow-hidden">
          <div className="grid grid-cols-7 border-b border-white/[0.08] bg-[#1f232c]">
            {['일', '월', '화', '수', '목', '금', '토'].map((d, i) => (
              <div key={d} className={`p-2 sm:p-3 text-center text-xs sm:text-sm font-semibold ${i === 0 ? 'text-red-400' : i === 6 ? 'text-blue-400' : 'text-gray-300'}`}>
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 auto-rows-[64px] sm:auto-rows-[120px]">
            {days.map((day, index) => {
              if (day === null) {
                return <div key={`empty-${index}`} className="border-r border-b border-white/[0.06] bg-[#111318]/50" />;
              }

              const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              // 칸이 좁아 뒤쪽은 '+몇' 으로 접힌다. 확인할 예약이 접히지 않게 앞에 둔다.
              const dayBookings = allItems.filter(b => b.days.includes(dateStr)).sort((a, b) => Number(Boolean(b.state?.check)) - Number(Boolean(a.state?.check)));
              const isToday = today === dateStr;

              return (
                <div
                  key={day}
                  onClick={() => handleDateClick(dateStr)}
                  className={`border-r border-b border-white/[0.06] p-1 sm:p-2 relative cursor-pointer hover:bg-gray-800/30 transition-colors group ${isToday ? 'bg-violet-400/[0.08]' : ''}`}
                >
                  <span aria-current={isToday ? 'date' : undefined} className={`text-xs sm:text-sm font-medium w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full mb-0.5 sm:mb-1 ${
                    isToday ? 'bg-violet-500 text-white' : 'text-gray-400 group-hover:text-white'
                  }`}>
                    {day}
                  </span>

                  {/* 모바일: 점 indicator만 / 데스크톱: 카드 리스트 */}
                  <div className="sm:hidden flex flex-wrap gap-0.5 mt-0.5">
                    {dayBookings.slice(0, 4).map(booking => (
                      <span
                        key={booking.id}
                        className={`w-2 h-2 rounded-full ${dotColor(booking)}`}
                        title={`${statusLabel(booking)} · ${booking.tourName} (${booking.customer})`}
                      />
                    ))}
                    {dayBookings.length > 4 && (
                      <span className="text-xs text-slate-400 leading-none">+{dayBookings.length - 4}</span>
                    )}
                  </div>

                  <div className="hidden sm:flex flex-col gap-1 overflow-hidden h-[80px]">
                    {dayBookings.slice(0, 3).map(booking => (
                      <div
                        key={booking.id}
                        className={`text-xs px-2 py-1 rounded truncate flex items-center gap-1 ${chipColor(booking)}`}
                        title={`${statusLabel(booking)} · ${booking.tourName} (${booking.customer})`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70 shrink-0"></span>
                        <span className="truncate">{booking.tourName} {booking.customer !== '-' && `(${booking.customer})`}</span>
                      </div>
                    ))}
                    {dayBookings.length > 3 && (
                      <div className="text-xs text-slate-400 text-center font-medium">
                        +{dayBookings.length - 3}개 더보기
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Legend — 모바일에서 wrap, 작게 */}
        <div className="flex gap-3 sm:gap-4 mt-4 sm:mt-6 text-xs sm:text-sm text-gray-400 justify-start sm:justify-end flex-wrap">
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-300"></span> 대기</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span> 확정</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-sky-400"></span> 운행종료</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-400"></span> 취소</div>
          <div className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${CHECK_DOT}`}></span> 확인 필요</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span> 막음</div>
        </div>

        <section className="mt-6 border-t border-white/[0.1] pt-4 sm:hidden" aria-labelledby="calendar-agenda">
          <h2 id="calendar-agenda" className="text-lg font-bold">{agendaIsCurrent ? '다가오는 일정' : `${month + 1}월 일정`}</h2>
          {agenda.length === 0 ? (
            <p className="py-4 text-[15px] text-slate-300">{live === 'live' ? '일정이 없습니다.' : UNKNOWN_DAY[live]}</p>
          ) : (
            <ul className="mt-1 divide-y divide-white/[0.08]">
              {agenda.slice(0, 20).map((item) => (
                <li key={`${item.collectionName}:${item.id}`}>
                  <button type="button" onClick={() => handleDateClick(item.date)} className="flex min-h-[60px] w-full items-start gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
                    <span className={`w-14 shrink-0 text-[13px] font-semibold leading-6 ${item.date === today ? 'text-violet-200' : 'text-slate-300'}`}>{item.date === today ? '오늘' : `${Number(item.date.slice(5, 7))}.${Number(item.date.slice(8, 10))}`}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[15px] font-semibold leading-6">{prettyProductLabel(item.tourName, 'ko')}</span>
                      <span className="block text-[13px] leading-5 text-slate-400">
                        {item.status === 'blocked' ? STATUS_LABELS.blocked : `${statusLabel(item)} · ${item.customer} ${item.pax}명 · ${driverText(item).text}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {agenda.length > 20 && <p className="pt-2 text-[13px] text-slate-400">가까운 20건만 보입니다. 나머지는 달력에서 날짜를 눌러 보세요.</p>}
        </section>
      </div>

      {/* Drawer */}
      <AnimatePresence>
        {isDrawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setIsDrawerOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
            />
            <motion.div
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
              transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
              className="fixed top-0 right-0 h-full w-full sm:max-w-md bg-[#181b22] border-l border-white/[0.08] shadow-2xl z-50 flex flex-col"
            >
              <div className="p-4 sm:p-6 border-b border-white/[0.08] flex justify-between items-center bg-[#111318]">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-white">{selectedDate} 일정</h2>
                  <p className="text-gray-400 text-xs sm:text-sm mt-1">{live === 'live' ? `총 ${selectedItems.length}건` : `일정 건수 ${liveCount(live, 0)}`}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => openAddModal('booking', selectedDate!)} className="p-2 hover:bg-white/10 text-violet-200 rounded-lg transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center" aria-label="예약 추가">
                    <Plus className="w-5 h-5" />
                  </button>
                  <button onClick={() => setIsDrawerOpen(false)} className="p-2 hover:bg-gray-800 rounded-lg text-gray-400 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center" aria-label="닫기">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                {selectedItems.length > 0 && <StaleNote state={live} hasOld />}
                {live === 'failed' && selectedItems.length > 0 && (
                  <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
                    <p className="font-semibold text-rose-200">{bookingsError ? '예약을 불러오지 못했습니다.' : '막아 둔 날짜를 불러오지 못했습니다.'}</p>
                    <p className="mt-1 text-[13px] text-white/70">아래 말고 다른 일정이 더 있을 수 있습니다.</p>
                    <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-2 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
                      다시 불러오기
                    </button>
                  </div>
                )}
                {selectedItems.length === 0 ? (
                  <div className="text-center py-12 text-slate-400">
                    <CalendarIcon className="w-12 h-12 mx-auto mb-3 opacity-20" />
                    <p className="text-sm">{live === 'live' ? '이 날짜에 일정이 없습니다.' : UNKNOWN_DAY[live]}</p>
                  </div>
                ) : (
                  selectedItems.map((booking) => (
                    <div key={booking.id} ref={booking.id === focusId ? showFocused : undefined} aria-current={booking.id === focusId || undefined} className={`bg-[#1f232c] border rounded-xl p-3 sm:p-4 ${booking.id === focusId ? 'border-violet-300 ring-1 ring-violet-300' : 'border-white/[0.08]'}`}>
                      <div className="flex justify-between items-start mb-3 gap-2">
                        <h3 className="font-bold text-base sm:text-lg text-white break-words flex-1 min-w-0">{prettyProductLabel(booking.tourName, 'ko')}</h3>
                        <span className={`text-xs px-2 py-1 rounded-full font-medium shrink-0 ${chipColor(booking).split(' ')[0]} ${chipColor(booking).split(' ')[1]}`}>
                          {statusLabel(booking)}
                        </span>
                      </div>

                      {booking.state?.check && (
                        <div className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">
                          <p>{booking.state.check === 'refund' ? refundText(booking) : CHECKS[booking.state.check].text}</p>
                          {booking.state.check === 'calendar' && booking.state.original === 'pending' ? <p className="mt-1">입금이 확인되지 않아 돌려줄 돈은 없습니다. 손님에게 따로 안내가 가지 않습니다.</p>
                            : booking.state.check === 'calendar' && (booking.state.partial || booking.state.refund) ? <p className="mt-1">이미 돌려준 돈이 있거나 환불이 남은 예약이라, 실제로 취소하려면 남은 돈을 페이팔에서 직접 돌려줘야 합니다.</p>
                            : booking.state.check === 'refund' ? null : booking.state.check === 'payment'
                            ? <Link to="/admin/payments?status=all" className="inline-flex min-h-[44px] items-center font-semibold text-violet-200">결제 화면에서 확인하기</Link>
                            : <Link to="/admin/all-bookings" className="inline-flex min-h-[44px] items-center font-semibold text-violet-200">모든 예약에서 취소·환불하기</Link>}
                        </div>
                      )}
                      {booking.state?.refund && booking.state.check !== 'refund' && (
                        <p className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">{refundText(booking)}</p>
                      )}
                      {booking.state?.dispatchWork === 'trip_changed' && (
                        <p className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">기사에게 보낸 뒤 손님이 여행 날짜나 항공편을 바꿨습니다. 바뀐 내용은 기사에게 가지 않았습니다. [배차 {booking.driverChatId ? '수정' : '입력'}]을 눌러 다시 보내 주세요.</p>
                      )}
                      {booking.state?.works.includes('driver_cancel') && (
                        <div className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">
                          <p>{booking.status === 'cancelled' ? '취소된 예약을' : '날짜를 옮기기 전에 이 예약을'} {driversToTell(booking.raw, allDrivers) ? `${driversToTell(booking.raw, allDrivers)} 기사` : '기사'}가 맡고 있었습니다. 기사에게 따로 가는 알림은 없으니 직접 알려 주세요.</p>
                          <button type="button" disabled={!canChange(booking)} onClick={() => tellDriver(booking)} className="mt-2 min-h-[44px] rounded-lg border border-white/15 bg-gray-800 px-3 text-sm font-medium text-white disabled:opacity-40">기사에게 알렸음</button>
                        </div>
                      )}
                      {booking.state?.dispatchWork === 'end_check' && (
                        <p className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">며칠짜리 여행인지 예약에 적혀 있지 않고 기사도 정해지지 않았습니다. 끝난 여행이면 [운행종료로 바꾸기]를, 아직 여행 중이면 [배차 {booking.driverChatId ? '수정' : '입력'}]을 눌러 주세요.</p>
                      )}
                      {booking.status === 'pending' && booking.state && !booking.state.check && !booking.state.canConfirm && (
                        <p className="mb-3 border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">입금이 확인되지 않은 예약입니다. <Link to="/admin/payments" className="font-semibold text-violet-200 underline">결제 화면</Link>에서 확인한 뒤 배차할 수 있습니다.</p>
                      )}
                      {booking.status !== 'blocked' && (
                        <>
                          <div className="space-y-2 text-sm text-gray-300">
                            <div className="flex items-center gap-2">
                              <Users className="w-4 h-4 text-slate-400" />
                              <span>{booking.customer} ({booking.pax}명)</span>
                            </div>
                            <p className="break-all text-[13px] text-slate-400">{booking.raw && !booking.vanLines?.length && bookingPickupTime(booking.raw) ? `${bookingPickupTime(booking.raw)} 픽업 · ` : ''}예약번호 {shortId(booking.raw?.bookingRef || booking.id)}</p>
                            {booking.date !== selectedDate && <p className="text-[13px] text-slate-400">{Number(booking.date.slice(5, 7))}월 {Number(booking.date.slice(8, 10))}일에 {booking.date < today ? '떠난' : '떠나는'} 여행</p>}
                            <div className="flex items-center gap-2">
                              <MapPin className="w-4 h-4 text-slate-400" />
                              {booking.vanLines?.length
                                ? <span className="min-w-0 break-words">{booking.vanLines.map((line) => <span key={line} className="block">{line}</span>)}</span>
                                : <span>{booking.pickup || '미지정'}</span>}
                            </div>
                            {Boolean(booking.tourDuration || booking.extraCharge) && (
                              <div className="flex items-center gap-2 text-gray-400 mt-1 bg-[#111318] p-2 rounded-lg">
                                <Info className="w-4 h-4 text-indigo-400 shrink-0" />
                                <span>{[booking.tourDuration ? `기준 ${booking.tourDuration}시간` : '', booking.extraCharge ? `초과 시 30분당 ${booking.extraCharge.toLocaleString()}원` : ''].filter(Boolean).join(' · ')}</span>
                              </div>
                            )}
                          </div>

                          <div className="mt-4 pt-3 border-t border-white/[0.08]/60 grid grid-cols-2 gap-3 text-sm">
                            <div className="flex items-center gap-2">
                              <Car className={`w-4 h-4 ${booking.vehicle ? 'text-indigo-400' : 'text-slate-400'}`} />
                              <span className={booking.vehicle ? 'text-gray-200' : 'text-slate-400'}>
                                {booking.vehicle || '차량 미배정'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Contact className={`w-4 h-4 ${booking.driver || booking.driverChatId ? 'text-emerald-400' : 'text-slate-400'}`} />
                              <span className={driverText(booking).warn ? 'text-amber-200' : booking.driver || booking.driverChatId ? 'text-gray-200' : 'text-slate-400'}>
                                {driverText(booking).text}
                              </span>
                            </div>
                          </div>

                          {(booking.requireCarSeat || booking.requirePicket) && (
                            <div className="flex gap-2 mt-2 pt-2 border-t border-white/[0.08]/40">
                              {booking.requireCarSeat && (
                                <span className="px-2 py-0.5 bg-orange-500/10 text-orange-400 border border-orange-500/20 rounded text-xs font-medium">
                                  카시트 요청
                                </span>
                              )}
                              {booking.requirePicket && (
                                <span className="px-2 py-0.5 bg-blue-500/10 text-blue-400 border border-blue-500/20 rounded text-xs font-medium">
                                  공항 피켓 요청
                                </span>
                              )}
                            </div>
                          )}

                          {/* 기록된 값이 있을 때만 보인다. 상태를 운행종료로 바꾸는 것만으로는 정산도 정보 삭제도 일어나지 않는다. */}
                          {Boolean(booking.actualEndTime || booking.extraCost || booking.overtimeCost || booking.totalCollected) && (
                            <div className="mt-3 bg-blue-500/5 border border-blue-500/20 rounded-lg p-3">
                              <div className="flex items-center gap-2 mb-2 pb-2 border-b border-blue-500/10">
                                <span className="text-blue-400 font-bold text-xs flex items-center gap-1">
                                  운행 기록
                                </span>
                              </div>
                              <div className="space-y-1.5 text-xs">
                                <div className="flex justify-between text-gray-400">
                                  <span>실제 종료 시간:</span>
                                  <span className="font-medium text-gray-300">{(booking.actualEndTime || '').replace('T', ' ') || '-'}</span>
                                </div>
                                {Boolean(booking.extraCost) && (
                                  <div className="flex justify-between text-gray-400">
                                    <span>초과 비용:</span>
                                    <span className="font-medium text-gray-300">{booking.extraCost?.toLocaleString()}원</span>
                                  </div>
                                )}
                                <div className="flex justify-between text-gray-400">
                                  <span>초과 시간(OT) 정산:</span>
                                  <span className="font-medium text-orange-400">
                                    {booking.overtimeCost ? `+${booking.overtimeCost.toLocaleString()}원` : '0원'}
                                  </span>
                                </div>
                                <div className="flex justify-between pt-1.5 mt-1 border-t border-blue-500/10">
                                  <span className="text-gray-300 font-medium">최종 기사 현장수금:</span>
                                  <span className="font-bold text-blue-300 text-sm">
                                    {booking.totalCollected ? `${booking.totalCollected.toLocaleString()}원` : '-'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {booking.memo && (
                        <div className="flex items-start gap-2 bg-[#111318] p-2 rounded-lg mt-3 text-gray-400 text-xs">
                          <Info className="w-4 h-4 text-violet-200 shrink-0" />
                          <span>{booking.memo}</span>
                        </div>
                      )}

                      <div className="mt-4 pt-4 border-t border-white/[0.08] flex flex-col gap-2">
                        {booking.state?.canDispatch && (
                          <button
                            disabled={!canChange(booking) || sendingIds.includes(booking.id)}
                            onClick={() => openDispatchModal(booking)}
                            className="w-full py-2 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 rounded-lg text-sm font-medium transition-colors border border-emerald-500/30 flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-40"
                          >
                            <Send className="w-4 h-4" />
                            {sendingIds.includes(booking.id) ? '보내는 중' : booking.driverChatId ? '배차 수정' : '배차 입력'}
                          </button>
                        )}
                        {booking.state?.needsCar && !booking.state.closed && ['confirmed', 'completed'].includes(booking.status) && booking.date <= today && (
                          <button
                            disabled={!canChange(booking) || sendingIds.includes(booking.id)}
                            onClick={() => openDispatchModal(booking, 'record')}
                            className="w-full py-2 bg-white/[0.05] hover:bg-white/[0.1] text-slate-100 rounded-lg text-sm font-medium transition-colors border border-white/15 flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-40"
                          >
                            운행 기록 (종료 시각, 비용)
                          </button>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {nextSteps(booking).map((step) => (
                            <button
                              key={step.to}
                              disabled={!canChange(booking)}
                              onClick={() => handleStatusChange(booking, step)}
                              className="flex-1 whitespace-nowrap px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg text-sm font-medium transition-colors text-white min-h-[44px] disabled:opacity-40"
                            >
                              {step.label}
                            </button>
                          ))}
                          <button
                            disabled={!canChange(booking)}
                            onClick={() => handleDelete(booking)}
                            className="flex-1 whitespace-nowrap px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-sm font-medium transition-colors border border-red-500/20 min-h-[44px] disabled:opacity-40"
                          >
                            일정 삭제
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </>
        )}

        {/* Add/Block Modal — 모바일 풀스크린 / 데스크톱 중앙 */}
        {isAddModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex items-stretch sm:items-center justify-center sm:p-4"
            >
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
                className="bg-[#181b22] border border-white/[0.08] sm:rounded-2xl p-4 sm:p-6 w-full sm:max-w-md shadow-2xl overflow-y-auto max-h-screen"
              >
                <div className="flex justify-between items-center mb-5 sm:mb-6 sticky top-0 bg-[#181b22] -mt-1 pt-1 z-10">
                  <h2 className="text-lg sm:text-xl font-bold text-white">
                    {modalMode === 'block' ? '이 날짜 막기' : '수동 예약 추가'}
                  </h2>
                  <button onClick={() => setIsAddModalOpen(false)} className="text-gray-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center" aria-label="닫기">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleAddSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">날짜</label>
                    <input type="date" required value={formData.date || ''} onChange={e => setFormData({...formData, date: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                  </div>

                  {modalMode === 'booking' && (
                    <>
                      <div>
                        <label className="block text-sm font-medium text-gray-400 mb-1">투어 / 차량 이름</label>
                        <input type="text" required placeholder="예: DMZ 프라이빗 투어" value={formData.tourName || ''} onChange={e => setFormData({...formData, tourName: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">고객명</label>
                          <input type="text" required value={formData.customer || ''} onChange={e => setFormData({...formData, customer: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">인원</label>
                          <input type="number" min="1" required value={formData.pax || 2} onChange={e => setFormData({...formData, pax: parseInt(e.target.value)})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">기준 시간 (H)</label>
                          <input type="number" min="1" placeholder="예: 10" value={formData.tourDuration || ''} onChange={e => setFormData({...formData, tourDuration: parseInt(e.target.value)})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">초과 30분당 요금 (원)</label>
                          <input type="number" min="0" step="1000" placeholder="예: 30000" value={formData.extraCharge || ''} onChange={e => setFormData({...formData, extraCharge: parseInt(e.target.value)})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                      </div>

                      {/* P305: drivers Firestore 컬렉션 fetch (active=true 만). 이전 하드코딩 (스타리아 1호/김기사) 제거. */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">배정 차량</label>
                          <select value={formData.vehicle || ''} onChange={e => setFormData({...formData, vehicle: e.target.value})} disabled={driversLoading} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px] disabled:opacity-50">
                            <option value="">{driversLoading ? '로드 중...' : '미지정'}</option>
                            {uniqueVehicles.map((v) => (
                              <option key={v} value={v}>{v}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-400 mb-1">담당 기사</label>
                          <select
                            aria-label="담당 기사"
                            value={formData.driverChatId ? String(formData.driverChatId) : ''}
                            onChange={(e) => {
                              // 기사 선택 시 해당 driver 의 vehicle 자동 매칭 (drivers 컬렉션 1 row = name+vehicle).
                              const matched = drivers.find((d) => d.chatId === e.target.value);
                              setFormData({
                                ...formData,
                                driver: matched?.name || '',
                                driverChatId: matched ? Number(matched.chatId) : undefined,
                                vehicle: matched?.vehicle || formData.vehicle,
                              });
                            }}
                            disabled={driversLoading}
                            className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px] disabled:opacity-50"
                          >
                            <option value="">{driversLoading ? '로드 중...' : driversFailed ? '기사 목록 확인 실패' : drivers.length === 0 ? '등록된 기사 없음' : '미지정'}</option>
                            {drivers.map((d) => (
                              <option key={d.chatId} value={d.chatId}>
                                {driverOption(d)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      {formData.driverChatId && <p className="text-[13px] leading-5 text-amber-100">추가해도 기사에게 알림이 가지 않습니다. 앱으로 알리려면 추가한 뒤 그 예약에서 [배차 수정]을 눌러 주세요.</p>}

                      <div>
                        <label className="block text-sm font-medium text-gray-400 mb-1">픽업 장소</label>
                        <input type="text" placeholder="예: 인천공항 T1 / 명동 L7 호텔" value={formData.pickup || ''} onChange={e => setFormData({...formData, pickup: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3 sm:gap-6 p-3 bg-[#111318] border border-white/[0.08] rounded-lg">
                        <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                          <input
                            type="checkbox"
                            checked={formData.requireCarSeat || false}
                            onChange={e => setFormData({...formData, requireCarSeat: e.target.checked})}
                            className="w-5 h-5 accent-violet-400 bg-gray-800 border-white/15 rounded"
                          />
                          <span className="text-sm font-medium text-gray-300">카시트 장착</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                          <input
                            type="checkbox"
                            checked={formData.requirePicket || false}
                            onChange={e => setFormData({...formData, requirePicket: e.target.checked})}
                            className="w-5 h-5 accent-violet-400 bg-gray-800 border-white/15 rounded"
                          />
                          <span className="text-sm font-medium text-gray-300">공항 피켓 서비스</span>
                        </label>
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">메모</label>
                    <textarea rows={3} placeholder={modalMode === 'block' ? "차량 정비, 휴무 등 사유" : "카시트 필요, 특정 식당 요청 등"} value={formData.memo || ''} onChange={e => setFormData({...formData, memo: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 resize-none" />
                  </div>

                  <button type="submit" disabled={submitting} className={`w-full py-3 rounded-lg font-bold mt-2 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px] ${
                    modalMode === 'block'
                      ? 'bg-red-500 hover:bg-red-600 text-white'
                      : 'bg-violet-500 hover:bg-violet-400 text-white'
                  }`}>
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {modalMode === 'block' ? '이 날짜 막기' : '예약 추가'}
                  </button>
                </form>
              </motion.div>
            </motion.div>
          </>
        )}

        {/* Dispatch Modal — 배차 상세 입력 */}
        {dispatchBooking && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex items-end md:items-center justify-center md:p-4"
            >
              <motion.div
                initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
                className="bg-[#181b22] border border-white/[0.08] md:rounded-2xl rounded-t-2xl p-5 md:p-6 w-full md:max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto"
              >
                <div className="flex justify-between items-start mb-5">
                  <div>
                    <h2 className="text-xl font-bold text-white flex items-center gap-2">
                      {dispatchMode === 'record' ? '운행 기록' : <><Send className="w-5 h-5 text-emerald-400" />배차 상세 입력</>}
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      <code className="bg-[#111318] px-1.5 py-0.5 rounded">{dispatchBooking.id}</code>
                      {' · '}{prettyProductLabel(dispatchBooking.tourName, 'ko')}{' · '}{dispatchBooking.date}{dispatchBooking.raw && bookingPickupTime(dispatchBooking.raw) ? ` ${bookingPickupTime(dispatchBooking.raw)}` : ''}
                    </p>
                  </div>
                  <button onClick={closeDispatchModal} aria-label="배차 창 닫기" className="flex min-h-[44px] min-w-[44px] items-center justify-center text-gray-400 hover:text-white">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleDispatchSubmit} className="space-y-4">
                  {dispatchMode === 'dispatch' && <>
                  {/* 기사 선택 */}
                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      기사 선택 <span className="text-red-400">*</span>
                    </label>
                    {driversLoading ? (
                      <div className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-slate-400 text-sm flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        기사 목록 로드 중...
                      </div>
                    ) : driversFailed ? (
                      <div role="alert" className="w-full rounded-lg border border-rose-400/30 bg-[#111318] p-3 text-sm text-rose-200">기사 목록을 불러오지 못했습니다. 창을 닫고 다시 열어 주세요.</div>
                    ) : drivers.length === 0 ? (
                      <div className="w-full bg-[#111318] border border-amber-500/30 rounded-lg p-3 text-amber-400 text-sm">
                        등록된 활성 기사가 없습니다. 텔레그램에서 <code className="bg-[#181b22] px-1.5 py-0.5 rounded">기사추가 ...</code> 명령으로 먼저 등록하세요.
                      </div>
                    ) : (
                      <select
                        required
                        value={dispatchForm.driverChatId}
                        onChange={(e) => editDispatch('driverChatId', e.target.value)}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      >
                        <option value="">— 기사를 선택하세요 —</option>
                        {drivers.map((d) => (
                          <option key={d.chatId} value={d.chatId}>
                            {driverOption(d)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* 배차 메모 */}
                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      배차 메모 <span className="text-slate-400 text-xs">(선택)</span>
                    </label>
                    <textarea
                      rows={3}
                      aria-label="배차 메모"
                      placeholder="픽업 위치 추가 안내, 특이사항 등"
                      value={dispatchForm.dispatchMemo}
                      onChange={(e) => editDispatch('dispatchMemo', e.target.value)}
                      className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400 resize-none"
                    />
                  </div>

                  {dispatchBooking.memo && <p className="whitespace-pre-wrap break-words border-l-2 border-white/20 pl-3 text-[13px] leading-5 text-slate-300">예약에 적힌 메모도 기사에게 함께 갑니다: {dispatchBooking.memo}</p>}

                  {previousDriver && <p className="border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">앞서 맡은 {previousDriver} 기사에게는 바뀐 것이 알려지지 않습니다. 직접 알려 주세요.</p>}
                  {dispatchLatest?.state?.dispatch === 'accepted' && (
                    <p className="border-l-2 border-amber-300 pl-3 text-[13px] leading-5 text-amber-100">이미 기사가 수락한 예약입니다. 저장하면 새 요청이 가고 수락을 다시 받아야 합니다.</p>
                  )}
                  </>}

                  {dispatchMode === 'record' && <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* 실제 종료 시간 */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">
                        실제 종료 시간
                      </label>
                      <input
                        aria-label="실제 종료 시간"
                        type="datetime-local"
                        value={dispatchForm.actualEndAt}
                        onChange={(e) => editDispatch('actualEndAt', e.target.value)}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      />
                      <p className="mt-1.5 text-xs leading-5 text-slate-400">적으면 그때 여행이 모두 끝난 것으로 봅니다. 여러 날 여행은 마지막 날에 적어 주세요.</p>
                    </div>

                    {/* 초과 비용 */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">
                        초과 비용 <span className="text-slate-400 text-xs">(원)</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        aria-label="초과 비용"
                        placeholder="톨비, 야간할증 등"
                        value={dispatchForm.extraCost}
                        onChange={(e) => editDispatch('extraCost', e.target.value)}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>}

                  {/* Toast */}
                  {dispatchBlocked && !dispatchSubmitting && <p role="alert" className="rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-sm leading-6 text-amber-100">{dispatchBlocked}</p>}
                  {dispatchToast && (
                    <div className={`text-sm p-3 rounded-lg border ${
                      dispatchToast.kind === 'success'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-red-500/10 border-red-500/30 text-red-300'
                    }`}>
                      {dispatchToast.message}
                    </div>
                  )}

                  {/* 버튼 그룹 */}
                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      onClick={closeDispatchModal}
                      disabled={dispatchSubmitting}
                      className="flex-1 py-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 rounded-lg text-white font-medium transition-colors"
                    >
                      취소
                    </button>
                    <button
                      type="submit"
                      disabled={dispatchSubmitting || (dispatchMode === 'dispatch' && drivers.length === 0) || Boolean(dispatchBlocked)}
                      className="flex-[2] py-3 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-white font-bold transition-colors flex items-center justify-center gap-2"
                    >
                      {dispatchSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : dispatchMode === 'dispatch' && <Send className="w-4 h-4" />}
                      {dispatchMode === 'record' ? '기록 저장' : '배차 요청 보내기'}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
