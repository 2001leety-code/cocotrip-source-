import { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Users, MapPin, X, Plus, Info, Car, Clock, Contact, Loader2, Phone, Send, Wallet } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  collection,
  query,
  where,
  doc,
  addDoc,
  setDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { concertVanDriverLines, concertVanName } from '@/lib/concertVanAdmin';
import { prettyProductLabel } from '@/lib/productLabel';
import { useNow } from '@/hooks/useNow';
import { dispatchLine, dispatchSettled, dispatchState } from '../../api/_shared/dispatch-state.js';
import { isClosedByStatus } from '../../api/_shared/admin-cancelled.js';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AgainButton } from '@/components/admin/AgainButton';
import { PagedRows, ShortRow, ShortTabs } from '@/components/short/ShortParts';
import { ShortMonth, type MonthDay } from '@/components/short/ShortMonth';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useKstToday, useShortView } from '@/lib/shortView';
import { StaleNote } from '@/components/admin/StaleNote';
import { DriverLinkMaker } from '@/components/admin/DriverLinkMaker';
import { HandAmountEditor, HandAmountFields, type HandAmountForm } from '@/components/admin/HandAmount';
import { amountLines, EMPTY_HAND_AMOUNT, readHandAmount } from '../../api/_shared/hand-amount.js';
import { SALES_CHANNELS } from '../../api/_shared/manual-booking.js';
import { joinLive, watchFresh, type LiveState } from '@/lib/watchFresh';
import { adminErrorText } from '@/lib/adminErrorText';

// --- Types ---
type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'blocked';

interface Driver {
  chatId: string;       // Firestore doc id (= chat_id)
  name: string;
  vehicle: string;
  active: boolean;
}

interface Booking {
  id: string;          // Firestore doc id (orderID for paid bookings, auto-id for blocks/manual)
  collectionName: 'bookings' | 'calendar_blocks';
  date: string;        // YYYY-MM-DD
  customer: string;
  pax: number;
  tourName: string;
  tourDuration?: number;
  extraCharge?: number;
  status: BookingStatus;
  /** 금액을 정하는 칸들(hand-amount.js). 달력에서 직접 넣은 예약(byHand)만 여기서 고친다. 견적 예약은 견적 화면에서 고친다. */
  amount?: Record<string, unknown>;
  byHand?: boolean;
  fromQuote?: boolean;
  vehicle?: string;
  driver?: string;
  /** 배차 상태를 정하는 칸들. 시간이 지나면 말이 바뀌므로 그릴 때마다 정한다(dispatch-state.js). */
  dispatch?: Record<string, unknown>;
  driverChatId?: number;
  driverName?: string;
  driverVehicle?: string;
  dispatchMemo?: string;
  extraCost?: number;
  memo?: string;
  pickup?: string;
  pickupTime?: string;
  dropoff?: string;
  phone?: string;
  /** 수동 예약 추가 칸에서만 쓴다. 안내 메일을 보낼 주소와 어디서 온 예약인지(manual-booking.js). */
  guestEmail?: string;
  salesChannel?: string;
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

// Firestore status (CONFIRMED/CANCELED 대문자 from server) → UI status
function normalizeStatus(s: string | undefined): BookingStatus {
  if (!s) return 'pending';
  const lower = s.toLowerCase();
  if (lower === 'canceled' || lower === 'cancelled') return 'cancelled';
  if (lower === 'confirmed') return 'confirmed';
  if (lower === 'completed') return 'completed';
  if (lower === 'pending') return 'pending';
  if (lower === 'blocked') return 'blocked';
  return 'pending';
}

interface FirestoreBooking {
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
  customerPhone?: string;
  concertVan?: Record<string, string>;
  vehicleType?: string;
  driver?: string;
  driverChatId?: number;
  driverName?: string;
  driverVehicle?: string;
  dispatchMemo?: string;
  extraCost?: number;
  memo?: string;
  amountUSD?: string | number | null;
  createdBy?: string;
  quoteId?: string;
  exchangeRate?: number;
  requireCarSeat?: boolean;
  requirePicket?: boolean;
  actualEndTime?: string;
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

/** 금액과 잔금 칸만. 없는 칸은 null 로 맞춰, 그 사이 금액이 바뀐 예약을 덮거나 지우지 않게 견준다(shownAs). */
const AMOUNT_FIELDS = ['amountUSD', 'amountKRW', 'paidCurrency', 'balanceDueKRW', 'balanceMissed', 'balancePaidKRW', 'balancePaidMethod', 'balancePaidAtMs', 'cashReceiptDone', 'paidMethod', 'paidReceiptDone', 'createdBy'];
const amountOf = (data: Record<string, unknown>) => Object.fromEntries(AMOUNT_FIELDS.map((field) => [field, data[field] === undefined ? null : data[field]]));

function mapFirestoreToBooking(id: string, data: FirestoreBooking): Booking {
  // adminStatus가 있으면 그것 우선 (어드민이 수동으로 confirmed→completed로 진행). 실제로 취소·환불된 예약은 언제나 취소로 보인다.
  const status = isClosedByStatus(data) ? 'cancelled' : normalizeStatus(data.adminStatus || data.status);
  return {
    id,
    collectionName: 'bookings',
    date: (data.tourDate || '').slice(0, 10),
    customer: data.bookerName || data.payerName || data.userEmail || '-',
    pax: Number(data.paxCount || 0),
    tourName: concertVanName(data.productType) || data.productType || '예약',
    vanLines: concertVanDriverLines(data),
    status,
    pickup: data.pickupLocation || '',
    pickupTime: data.pickupTime || '',
    dropoff: data.dropoffLocation || '',
    phone: data.customerPhone || '',
    amount: amountOf(data as Record<string, unknown>),
    byHand: data.createdBy === 'admin' && !data.quoteId,
    fromQuote: Boolean(data.quoteId),
    vehicle: data.driverVehicle || data.vehicleType || '',
    driver: dispatchState(data).driver || data.driverName || data.driver || '',
    dispatch: data as Record<string, unknown>,
    driverChatId: data.driverChatId,
    driverName: data.driverName || '',
    driverVehicle: data.driverVehicle || '',
    dispatchMemo: data.dispatchMemo || '',
    extraCost: data.extraCost || 0,
    memo: data.memo || '',
    requireCarSeat: !!data.requireCarSeat,
    requirePicket: !!data.requirePicket,
    actualEndTime: data.actualEndTime || '',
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
    customer: '-',
    pax: 0,
    tourName: data.reason || '일정 마감',
    status: 'blocked',
    pickup: '-',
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

const STATUS_LABELS: Record<BookingStatus, string> = {
  pending: '대기',
  confirmed: '확정',
  completed: '운행종료',
  cancelled: '취소',
  blocked: '막음'
};

const HEADER_BUTTON = 'inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-slate-100 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';

/** 전화번호는 끝 네 자리만 보인다. 예약 둘을 가려내는 데는 그것으로 된다. */
const phoneEnd = (phone?: string) => { const digits = String(phone || '').replace(/\D/g, ''); return digits.length > 4 ? `끝자리 ${digits.slice(-4)}` : digits ? '번호 있음' : ''; };

/** 지금 상태에서 바로 갈 수 있는 상태. 예전에는 한 줄로만 돌아가 취소하려면 운행종료를 거쳐야 했다. */
const NEXT_STATUSES: Record<BookingStatus, { to: BookingStatus; label: string }[]> = {
  pending: [{ to: 'confirmed', label: '확정으로 바꾸기' }, { to: 'cancelled', label: '취소로 바꾸기' }],
  confirmed: [{ to: 'completed', label: '운행종료로 바꾸기' }, { to: 'cancelled', label: '취소로 바꾸기' }],
  completed: [{ to: 'confirmed', label: '확정으로 되돌리기' }],
  cancelled: [{ to: 'pending', label: '대기로 바꾸기' }],
  blocked: [],
};

/**
 * 화면에 보이던 그대로일 때만 바꾸거나 지운다. 끊긴 화면은 옛 상태를 계속 보여 주고, 그때 누른 삭제는
 * 다시 연결되는 순간 그 사이에 되살린 예약에도 들어간다. 트랜잭션은 서버를 먼저 읽고, 연결이 없으면 실패한다.
 */
class ChangedElsewhere extends Error {}
// 화면에 나오는 값 전부를 견준다 (상태, 날짜, 기사, 메모, 금액). 화면에 안 쓰는 결제 원본은 뺀다.
// 배차는 화면에 보인 상태와, 보내고 수락한 때로 견준다. 같은 기사에게 다시 보냈으면 이름과 상태가 같아도 바뀐 것이다.
// 시각은 0 으로 고정해 '기다리는 중' 이 그 사이 '답 없음' 이 된 것만으로는 막지 않는다.
const dispatchShown = (value: Record<string, unknown>) => [dispatchState(value, 0), value.dispatchedAt, value.dispatchBroadcast, value.acceptedAt, value.dispatchOfferId];
const shownAs = (item: Booking) => JSON.stringify(item, (key, value) => (key === 'rawCapturePayload' ? undefined : key === 'dispatch' ? dispatchShown(value) : value));
async function writeIfUnchanged(item: Booking, change: { adminStatus: BookingStatus } | { amount: Record<string, unknown> } | 'delete') {
  const ref = doc(db, item.collectionName, item.id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new ChangedElsewhere();
    const now = item.collectionName === 'calendar_blocks'
      ? mapFirestoreToBlock(item.id, snap.data() as FirestoreBlock)
      : mapFirestoreToBooking(item.id, snap.data() as FirestoreBooking);
    if (shownAs(now) !== shownAs(item)) throw new ChangedElsewhere();
    if (change === 'delete') tx.delete(ref);
    else tx.update(ref, { ...('amount' in change ? change.amount : change), updatedAt: serverTimestamp() });
  });
}
const writeFailText = (err: unknown) => (err instanceof ChangedElsewhere
  ? '그 사이 다른 곳에서 바뀐 일정이라 그대로 두었습니다. 지금 상태를 확인하고 다시 눌러 주세요.'
  : `바꾸지 못했습니다. ${adminErrorText(err, '다시 시도해 주세요.')}`);

export default function AdminCalendar() {
  const { user } = useAuth();
  // 오늘은 항상 한국 날짜다. toISOString() 은 UTC 라 아침 9시 전에는 어제를 오늘로 보여 줬다.
  const today = useKstToday();
  const [searchParams] = useSearchParams();
  const requestedDate = searchParams.get('date') || '';
  const linkedDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(requestedDate) ? requestedDate : null;
  const [currentDate, setCurrentDate] = useState(() => {
    const [y, m] = (linkedDate || today).split('-').map(Number);
    return new Date(y, m - 1, 1);
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(linkedDate);
  const [isDrawerOpen, setIsDrawerOpen] = useState(Boolean(linkedDate));
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [blocks, setBlocks] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookingsError, setBookingsError] = useState(false);
  const [blocksError, setBlocksError] = useState(false);
  const [bookingsLive, setBookingsLive] = useState<LiveState>('checking');
  const [blocksLive, setBlocksLive] = useState<LiveState>('checking');
  const [reloadKey, setReloadKey] = useState(0);

  // Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'booking' | 'block'>('booking');
  const [formData, setFormData] = useState<Partial<Booking>>({ status: 'confirmed' });
  const [amountForm, setAmountForm] = useState<HandAmountForm>(EMPTY_HAND_AMOUNT);
  const [submitting, setSubmitting] = useState(false);

  // Dispatch Modal States — 예약 카드 → 배차 상세 입력
  const [dispatchBooking, setDispatchBooking] = useState<Booking | null>(null);
  const now = useNow();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [driversLoading, setDriversLoading] = useState(true);
  const [dispatchForm, setDispatchForm] = useState({
    driverChatId: '',
    dispatchMemo: '',
    actualEndAt: '',
    extraCost: '',
  });
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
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
    setBookingsError(false);
    setBlocksError(false);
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

    const unsubB = watchFresh(
      bookingsQ,
      (snap) => {
        const list: Booking[] = [];
        snap.forEach((d) => list.push(mapFirestoreToBooking(d.id, d.data() as FirestoreBooking)));
        setBookings(list);
        setBookingsError(false);
        setLoading(false);
      },
      setBookingsLive,
      (err) => {
        console.error('[AdminCalendar] bookings listen error:', err);
        setBookingsError(true);
        setLoading(false);
      },
    );

    const unsubBlk = watchFresh(
      blocksQ,
      (snap) => {
        const list: Booking[] = [];
        snap.forEach((d) => list.push(mapFirestoreToBlock(d.id, d.data() as FirestoreBlock)));
        setBlocks(list);
        setBlocksError(false);
      },
      setBlocksLive,
      (err) => {
        console.error('[AdminCalendar] blocks listen error:', err);
        setBlocksError(true);
      },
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
        const snap = await getDocs(collection(db, 'drivers'));
        if (cancelled) return;
        const list: Driver[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (data.active === false) return;
          list.push({
            chatId: d.id,
            name: data.name || '',
            vehicle: data.vehicle || '',
            active: data.active !== false,
          });
        });
        setDrivers(list);
      } catch (err) {
        console.error('[AdminCalendar] drivers mount fetch failed:', err);
        if (!cancelled) setDrivers([]);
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

  const liveOf = (item: Booking) => (item.collectionName === 'calendar_blocks' ? blocksLive : bookingsLive);
  const allItems = useMemo(() => [...bookings, ...blocks], [bookings, blocks]);

  // 보고 있는 달의 일정. 이번 달이면 지난 날은 빼고 오늘부터 보인다.
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const short = useShortView();
  const [side, setSide] = useState<'month' | 'list'>('month');
  const listOnly = short && side === 'list';
  const agendaIsCurrent = today.startsWith(monthKey);
  const agenda = allItems
    .filter((item) => item.status !== 'cancelled' && item.date.startsWith(monthKey) && (!agendaIsCurrent || item.date >= today))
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

  const handleStatusChange = async (item: Booking, nextStatus: BookingStatus) => {
    // 폰에서 스치기만 해도 바뀌지 않도록 모든 단계에서 한 번 묻는다.
    const note = nextStatus === 'cancelled' ? "\n\n달력 표시만 바뀝니다. 환불과 손님 안내는 '모든 예약' 화면에서 따로 해야 합니다." : '';
    if (!confirm(`[${STATUS_LABELS[item.status]}]에서 [${STATUS_LABELS[nextStatus]}]로 바꿀까요?${note}`)) return;

    try {
      await writeIfUnchanged(item, { adminStatus: nextStatus });
    } catch (err) {
      console.error('[AdminCalendar] status update failed:', err);
      alert(writeFailText(err));
    }
  };

  // base = 금액 칸을 열 때의 금액. 화면의 item 은 그 사이 저절로 새로워지므로, 연 때의 금액을 서버와 견줘야 다른 기기의 기록을 덮지 않는다.
  const handleAmountSave = async (item: Booking, amount: Record<string, unknown>, base: Record<string, unknown>) => {
    try {
      await writeIfUnchanged({ ...item, amount: base }, { amount });
      return true;
    } catch (err) {
      console.error('[AdminCalendar] amount update failed:', err);
      alert(writeFailText(err));
      return false;
    }
  };

  const openAddModal = (mode: 'booking' | 'block', dateStr?: string) => {
    setModalMode(mode);
    setAmountForm(EMPTY_HAND_AMOUNT);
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
    const amount = readHandAmount(amountForm, Date.now());
    if (modalMode === 'booking' && !amount.ok) { alert(amount.error); return; }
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
          // 안 적은 칸은 만들지 않는다. 기사님 배차 링크가 이 칸들을 읽는다(api/_shared/driver-offer.js).
          ...(formData.pickupTime ? { pickupTime: formData.pickupTime } : {}),
          ...(formData.dropoff ? { dropoffLocation: formData.dropoff } : {}),
          ...(formData.phone ? { customerPhone: formData.phone } : {}),
          ...(formData.guestEmail?.trim() ? { guestEmail: formData.guestEmail.trim().toLowerCase(), salesChannel: formData.salesChannel || '' } : {}),
          vehicleType: formData.vehicle || '',
          driver: formData.driver || '',
          memo: formData.memo || '',
          tourDuration: formData.tourDuration || 10,
          extraCharge: formData.extraCharge || 30000,
          requireCarSeat: !!formData.requireCarSeat,
          requirePicket: !!formData.requirePicket,
          ...(amount.data && amount.data.amountUSD !== null ? amount.data : { amountUSD: null }), // 안 적었으면 모르는 것이다. 0 이라고 적지 않는다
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

  const handleDelete = async (item: Booking) => {
    // 날짜, 손님, 상품이 같은 예약이 둘일 수 있다. 무엇을 지우는지 시간과 장소까지 보인다.
    const which = [
      ...(item.vanLines?.length ? item.vanLines : [item.pickupTime && `픽업 시간: ${item.pickupTime}`, item.pickup && `타는 곳: ${item.pickup}`, item.dropoff && `내리는 곳: ${item.dropoff}`]),
      phoneEnd(item.phone) && `전화번호: ${phoneEnd(item.phone)}`,
    ].filter(Boolean).join('\n');
    const question = item.collectionName === 'calendar_blocks'
      ? `${item.date} 일정 막기를 지울까요?`
      : `${item.date} ${item.tourName} (${item.customer}) 예약 기록을 완전히 지울까요?\n\n${which ? `${which}\n\n` : ''}되돌릴 수 없고, 환불이나 손님 안내는 되지 않습니다. 달력에서 취소로만 표시하려면 [취소로 바꾸기]를 누르세요.`;
    if (!confirm(question)) return;
    try {
      await writeIfUnchanged(item, 'delete');
    } catch (err) {
      console.error('[AdminCalendar] delete failed:', err);
      alert(writeFailText(err));
    }
  };

  // 배차 모달 오픈 — 기사 목록 fetch + 기존 값 prefill
  const openDispatchModal = async (booking: Booking) => {
    if (booking.collectionName !== 'bookings') return;
    setDispatchBooking(booking);
    setDispatchForm({
      driverChatId: booking.driverChatId ? String(booking.driverChatId) : '',
      dispatchMemo: booking.dispatchMemo || '',
      actualEndAt: booking.actualEndTime || '',
      extraCost: booking.extraCost ? String(booking.extraCost) : '',
    });
    setDispatchToast(null);
    setIsDrawerOpen(false); // 드로어 닫고 모달 열기

    // active=true 기사 목록 fetch (간단한 1회 fetch — 기사 변경 빈도 낮음)
    setDriversLoading(true);
    try {
      const snap = await getDocs(collection(db, 'drivers'));
      const list: Driver[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.active === false) return; // active=false 제외
        list.push({
          chatId: d.id,
          name: data.name || '',
          vehicle: data.vehicle || '',
          active: data.active !== false,
        });
      });
      setDrivers(list);
    } catch (err) {
      console.error('[AdminCalendar] drivers fetch failed:', err);
      setDrivers([]);
    } finally {
      setDriversLoading(false);
    }
  };

  // 창을 닫을 때마다 올린다. 앞 예약의 답이 늦게 와도 다음에 연 예약의 창에 쓰거나 그 창을 닫지 않는다.
  const dispatchVisit = useRef(0);
  const closeDispatchModal = () => {
    dispatchVisit.current += 1;
    setDispatchBooking(null);
    setDispatchForm({ driverChatId: '', dispatchMemo: '', actualEndAt: '', extraCost: '' });
    setDispatchToast(null);
  };
  useBackCloses(short && isDrawerOpen, () => setIsDrawerOpen(false));
  useBackCloses(short && isAddModalOpen, () => setIsAddModalOpen(false));
  useBackCloses(short && dispatchBooking !== null, () => { if (!dispatchSubmitting) closeDispatchModal(); });

  // 배차 저장 — POST /api/admin-update-booking
  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchBooking || !user) return;
    if (!dispatchForm.driverChatId) {
      setDispatchToast({ kind: 'error', message: '기사를 선택해 주세요.' });
      return;
    }

    const visit = dispatchVisit.current;
    const tell = (kind: 'error' | 'success', message: string) => {
      if (dispatchVisit.current === visit) setDispatchToast({ kind, message });
      else if (kind === 'error') alert(`${dispatchBooking.date} ${dispatchBooking.tourName}: ${message}`);
    };
    setDispatchSubmitting(true);
    setDispatchToast(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-update-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          orderID: dispatchBooking.id,
          action: 'dispatch',
          driverChatId: dispatchForm.driverChatId,
          dispatchMemo: dispatchForm.dispatchMemo || undefined,
          actualEndAt: dispatchForm.actualEndAt || undefined,
          extraCost: dispatchForm.extraCost ? Number(dispatchForm.extraCost) : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const msg = json.error || `배차 저장 실패 (HTTP ${res.status})`;
        throw new Error(msg);
      }

      // 부분 성공 — Firestore 업데이트는 됐지만 텔레그램 발송 실패
      if (json.partial) {
        tell('error', `${json.warning || '텔레그램 발송 실패 — 어드민 채널 확인'}`);
      } else {
        tell('success', '배차했습니다. 기사에게 알림이 갔습니다.');
        // 1.5초 후 모달 닫기
        setTimeout(() => { if (dispatchVisit.current === visit) closeDispatchModal(); }, 1500);
      }
    } catch (err) {
      console.error('[AdminCalendar] dispatch failed:', err);
      tell('error', `저장하지 못했습니다: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setDispatchSubmitting(false);
    }
  };

  /** 짧은 달력의 하루: 몇 건인지, 태윤 님이 하실 것(기사님이나 입금)이 남았는지, 막아 둔 날인지. */
  const dayOf = (date: string): MonthDay => {
    const here = allItems.filter((b) => b.date === date);
    const trips = here.filter((b) => b.status !== 'blocked' && b.status !== 'cancelled');
    return {
      trips: trips.length, shut: here.some((b) => b.status === 'blocked'), off: here.filter((b) => b.status === 'cancelled').length,
      waiting: trips.some((b) => b.status === 'pending' || (b.status === 'confirmed' && !dispatchSettled(b.dispatch, now))),
      names: trips.map((b) => prettyProductLabel(b.tourName, 'ko')),
    };
  };

  return (
    <div className={`${short ? 'cs ' : ''}min-h-screen bg-[#111318] text-white`}>
      <AdminPageHeader
        title={<>예약 캘린더{loading && <Loader2 className="ml-2 inline h-4 w-4 animate-spin text-slate-400" />}</>}
        actions={<>
          <button onClick={() => openAddModal('block')} className={HEADER_BUTTON}>막기</button>
          <button onClick={() => openAddModal('booking')} className={short ? 'cs-new gap-1' : `${HEADER_BUTTON} !bg-[#ffc917] !text-[#23211f]`}><Plus className="h-4 w-4" />예약</button>
        </>}
      />
      <div className={short ? 'cs-cal mx-auto max-w-6xl px-3 sm:px-4' : 'mx-auto max-w-6xl px-3 pb-6 pt-3 sm:px-4'}>
        {short && (
          <div className="sm:hidden"><ShortTabs label="캘린더 보기" value={side} onChange={setSide} tabs={[{ key: 'month', label: '달력' }, { key: 'list', label: agendaIsCurrent ? '다가오는 일정' : `${month + 1}월 일정` }]} /></div>
        )}
        <div className={short ? '' : 'mb-3'}>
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

        {(bookingsError || blocksError) && (
          <div role="alert" className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
            <p className="font-semibold text-rose-200">{bookingsError ? '예약을 불러오지 못했습니다.' : '막아 둔 날짜를 불러오지 못했습니다.'}</p>
            <p className="mt-1 text-xs text-white/70">달력이 비어 보여도 일정이 없다는 뜻이 아닙니다.</p>
            <AgainButton onClick={() => setReloadKey((key) => key + 1)} className="mt-2 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">다시 불러오기</AgainButton>
          </div>
        )}

        <StaleNote state={joinLive(bookingsLive, blocksLive)} hasOld={!loading} />

        {short ? <ShortMonth year={year} month={month} days={days} today={today} dayOf={dayOf} known={!loading && !bookingsError && !blocksError} away={listOnly} onOpen={handleDateClick} /> : <>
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
              const dayBookings = allItems.filter(b => b.date === dateStr);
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
                        className={`w-2 h-2 rounded-full ${DOT_COLORS[booking.status]}`}
                        title={`${booking.tourName} (${booking.customer})`}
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
                        className={`text-xs px-2 py-1 rounded truncate flex items-center gap-1 ${STATUS_COLORS[booking.status]}`}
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
        <div className="mt-4 sm:mt-6 flex gap-3 sm:gap-4 text-xs sm:text-sm text-gray-400 justify-start sm:justify-end flex-wrap">
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-300"></span> 대기</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span> 확정</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-sky-400"></span> 운행종료</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-400"></span> 취소</div>
          <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span> 막음</div>
        </div>
        </>}

        {listOnly && (
          <div className="flex min-h-0 flex-1 flex-col sm:hidden">
            <PagedRows label="일정" items={agenda} keyOf={(item) => `${item.collectionName}:${item.id}`} empty={loading ? '불러오는 중이에요.' : bookingsError || blocksError ? '못 읽어서 일정이 있는지 몰라요.' : '일정이 없어요.'} render={(item) => (
              <ShortRow when={item.date === today ? '오늘' : `${Number(item.date.slice(5, 7))}/${Number(item.date.slice(8, 10))}`} title={prettyProductLabel(item.tourName, 'ko')} sub={item.status === 'blocked' ? undefined : `${item.customer} ${item.pax}명 · ${dispatchLine(item.dispatch, now)}`}
                word={STATUS_LABELS[item.status]} tone={item.status === 'pending' ? 'warn' : item.status === 'confirmed' ? 'good' : 'quiet'} onOpen={() => handleDateClick(item.date)} />
            )} />
          </div>
        )}
        {!short && <section className="mt-6 border-t border-white/[0.1] pt-4 sm:hidden" aria-labelledby="calendar-agenda">
          <h2 id="calendar-agenda" className="text-lg font-bold">{agendaIsCurrent ? '다가오는 일정' : `${month + 1}월 일정`}</h2>
          {agenda.length === 0 ? (
            <p className="py-4 text-[15px] text-slate-300">{loading ? '불러오는 중입니다.' : bookingsError || blocksError ? '불러오지 못해 일정이 있는지 알 수 없습니다.' : '일정이 없습니다.'}</p>
          ) : (
            <ul className="mt-1 divide-y divide-white/[0.08]">
              {agenda.slice(0, 20).map((item) => (
                <li key={`${item.collectionName}:${item.id}`}>
                  <button type="button" onClick={() => handleDateClick(item.date)} className="flex min-h-[60px] w-full items-start gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
                    <span className={`w-14 shrink-0 text-[13px] font-semibold leading-6 ${item.date === today ? 'text-violet-200' : 'text-slate-300'}`}>{item.date === today ? '오늘' : `${Number(item.date.slice(5, 7))}.${Number(item.date.slice(8, 10))}`}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[15px] font-semibold leading-6">{prettyProductLabel(item.tourName, 'ko')}</span>
                      <span className="block text-[13px] leading-5 text-slate-400">
                        {item.status === 'blocked' ? STATUS_LABELS.blocked : `${STATUS_LABELS[item.status]} · ${item.customer} ${item.pax}명 · ${dispatchLine(item.dispatch, now)}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {agenda.length > 20 && <p className="pt-2 text-[13px] text-slate-400">가까운 20건만 보입니다. 나머지는 달력에서 날짜를 눌러 보세요.</p>}
        </section>}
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
                  <h2 className="text-lg sm:text-xl font-bold text-white">{short && selectedDate ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }) : `${selectedDate} 일정`}</h2>
                  <p className="text-gray-400 text-xs sm:text-sm mt-1">{bookingsError ? '예약 건수 확인 실패' : `총 ${allItems.filter(b => b.date === selectedDate).length}건`}</p>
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
                {(bookingsError || blocksError) && allItems.some((b) => b.date === selectedDate) && (
                  <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
                    <p className="font-semibold text-rose-200">{bookingsError ? '예약을 불러오지 못했습니다.' : '막아 둔 날짜를 불러오지 못했습니다.'}</p>
                    <p className="mt-1 text-[13px] text-white/70">아래 말고 다른 일정이 더 있을 수 있습니다.</p>
                    <AgainButton onClick={() => setReloadKey((key) => key + 1)} className="mt-2 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">다시 불러오기</AgainButton>
                  </div>
                )}
                {allItems.filter(b => b.date === selectedDate).length === 0 ? (
                  <div className="text-center py-12 text-slate-400">
                    <CalendarIcon className="w-12 h-12 mx-auto mb-3 opacity-20" />
                    <p className="text-sm">{loading ? '불러오는 중입니다.' : bookingsError || blocksError ? '불러오지 못해 일정이 있는지 알 수 없습니다.' : '이 날짜에 일정이 없습니다.'}</p>
                  </div>
                ) : (
                  allItems.filter(b => b.date === selectedDate).map((booking) => (
                    <div key={booking.id} className="bg-[#1f232c] border border-white/[0.08] rounded-xl p-3 sm:p-4">
                      <div className="flex justify-between items-start mb-3 gap-2">
                        <h3 className="font-bold text-base sm:text-lg text-white break-words flex-1 min-w-0">{prettyProductLabel(booking.tourName, 'ko')}</h3>
                        <span className={`text-xs px-2 py-1 rounded-full font-medium shrink-0 ${STATUS_COLORS[booking.status].split(' ')[0]} ${STATUS_COLORS[booking.status].split(' ')[1]}`}>
                          {STATUS_LABELS[booking.status]}
                        </span>
                      </div>

                      {booking.status !== 'blocked' && (
                        <>
                          <div className="space-y-2 text-sm text-gray-300">
                            <div className="flex items-center gap-2">
                              <Users className="w-4 h-4 text-slate-400" />
                              <span>{booking.customer} ({booking.pax}명)</span>
                            </div>
                            {!booking.vanLines?.length && booking.pickupTime && (
                              <div className="flex items-center gap-2">
                                <Clock className="w-4 h-4 text-slate-400" />
                                <span>{booking.pickupTime}</span>
                              </div>
                            )}
                            <div className="flex items-center gap-2">
                              <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                              {booking.vanLines?.length
                                ? <span className="min-w-0 break-words">{booking.vanLines.map((line) => <span key={line} className="block">{line}</span>)}</span>
                                : <span className="min-w-0 break-words">{booking.pickup || '미지정'}{booking.dropoff ? ` → ${booking.dropoff}` : ''}</span>}
                            </div>
                            {phoneEnd(booking.phone) && (
                              <div className="flex items-center gap-2">
                                <Phone className="w-4 h-4 text-slate-400" />
                                <span>{phoneEnd(booking.phone)}</span>
                              </div>
                            )}
                            {booking.amount && booking.status !== 'cancelled' && (
                              <div className="flex items-start gap-2">
                                <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                                <span className="min-w-0 break-words">
                                  {amountLines(booking.amount).length ? amountLines(booking.amount).map((line) => <span key={line} className="block">{line}</span>) : <span className="text-amber-200">금액 모름</span>}
                                  {booking.fromQuote && <span className="block text-[13px] text-slate-400">금액은 견적과 보증금 화면에서 고쳐요.</span>}
                                </span>
                              </div>
                            )}
                            {(booking.tourDuration || booking.extraCharge) && (
                              <div className="flex items-center gap-2 text-gray-400 mt-1 bg-[#111318] p-2 rounded-lg">
                                <Info className="w-4 h-4 text-indigo-400 shrink-0" />
                                <span>기준 {booking.tourDuration}시간 (초과 시 30분당 {booking.extraCharge?.toLocaleString()}원)</span>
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
                              <Contact className={`w-4 h-4 shrink-0 ${dispatchSettled(booking.dispatch, now) ? 'text-emerald-400' : 'text-amber-300'}`} />
                              <span className={`min-w-0 ${dispatchSettled(booking.dispatch, now) ? 'text-gray-200' : 'text-amber-200'}`}>
                                {dispatchLine(booking.dispatch, now)}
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
                          {booking.status === 'completed' && Boolean(booking.actualEndTime || booking.overtimeCost || booking.totalCollected) && (
                            <div className="mt-3 bg-blue-500/5 border border-blue-500/20 rounded-lg p-3">
                              <div className="flex items-center gap-2 mb-2 pb-2 border-b border-blue-500/10">
                                <span className="text-blue-400 font-bold text-xs flex items-center gap-1">
                                  운행 기록
                                </span>
                              </div>
                              <div className="space-y-1.5 text-xs">
                                <div className="flex justify-between text-gray-400">
                                  <span>실제 종료 시간:</span>
                                  <span className="font-medium text-gray-300">{booking.actualEndTime || '-'}</span>
                                </div>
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
                        {booking.byHand && booking.amount && booking.status !== 'cancelled' && (
                          <HandAmountEditor id={booking.id} tourDate={booking.date} booking={booking.amount} locked={liveOf(booking) !== 'live'} onSave={(amount, base) => handleAmountSave(booking, amount, base)} />
                        )}
                        {booking.collectionName === 'bookings' && booking.status !== 'cancelled' && (
                          <button
                            onClick={() => openDispatchModal(booking)}
                            className={short && !booking.driverChatId ? 'cg-button is-filled w-full gap-2' : 'w-full py-2 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 rounded-lg text-sm font-medium transition-colors border border-emerald-500/30 flex items-center justify-center gap-2 min-h-[44px]'}
                          >
                            <Send className="w-4 h-4" />
                            {booking.driverChatId ? '배차 수정' : '배차 입력'}
                          </button>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {/* 실제로 취소·환불된 예약은 달력 표시만 되살릴 수 없다 */}
                          {(isClosedByStatus(booking.dispatch) ? [] : NEXT_STATUSES[booking.status]).map(({ to, label }) => (
                            <button
                              key={to}
                              onClick={() => handleStatusChange(booking, to)}
                              disabled={liveOf(booking) !== 'live'}
                              className="flex-1 whitespace-nowrap px-3 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-sm font-medium transition-colors text-white min-h-[44px]"
                            >
                              {label}
                            </button>
                          ))}
                          <button
                            onClick={() => handleDelete(booking)}
                            disabled={liveOf(booking) !== 'live'}
                            className="flex-1 whitespace-nowrap px-3 py-2 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 text-red-400 rounded-lg text-sm font-medium transition-colors border border-red-500/20 min-h-[44px]"
                          >
                            일정 삭제
                          </button>
                        </div>
                        {liveOf(booking) !== 'live' && (
                          <p className="text-[13px] leading-5 text-slate-300">서버와 연결을 확인하는 동안은 바꾸거나 지울 수 없습니다.</p>
                        )}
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
                            value={formData.driver || ''}
                            onChange={(e) => {
                              // 기사 선택 시 해당 driver 의 vehicle 자동 매칭 (drivers 컬렉션 1 row = name+vehicle).
                              const selectedName = e.target.value;
                              const matched = drivers.find((d) => d.name === selectedName);
                              setFormData({
                                ...formData,
                                driver: selectedName,
                                vehicle: matched?.vehicle || formData.vehicle,
                              });
                            }}
                            disabled={driversLoading}
                            className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px] disabled:opacity-50"
                          >
                            <option value="">{driversLoading ? '로드 중...' : drivers.length === 0 ? '등록된 기사 없음' : '미지정'}</option>
                            {drivers.map((d) => (
                              <option key={d.chatId} value={d.name}>
                                {d.name}{d.vehicle ? ` · ${d.vehicle}` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-gray-400 mb-1">픽업 장소</label>
                        <input type="text" placeholder="예: 인천공항 T1 / 명동 L7 호텔" value={formData.pickup || ''} onChange={e => setFormData({...formData, pickup: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                      </div>

                      <div>
                        <label htmlFor="add-dropoff" className="block text-sm font-medium text-gray-400 mb-1">내리는 곳</label>
                        <input id="add-dropoff" type="text" placeholder="예: 강릉 / 인천공항 T1" value={formData.dropoff || ''} onChange={e => setFormData({...formData, dropoff: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div>
                          <label htmlFor="add-time" className="block text-sm font-medium text-gray-400 mb-1">픽업 시간</label>
                          <input id="add-time" type="time" value={formData.pickupTime || ''} onChange={e => setFormData({...formData, pickupTime: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                        <div>
                          <label htmlFor="add-phone" className="block text-sm font-medium text-gray-400 mb-1">손님 전화번호</label>
                          <input id="add-phone" type="tel" autoComplete="off" placeholder="예: +1 202 555 0100" value={formData.phone || ''} onChange={e => setFormData({...formData, phone: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="add-email" className="block text-sm font-medium text-gray-400 mb-1">손님 이메일 (선택)</label>
                        <input id="add-email" type="email" autoComplete="off" placeholder="예: guest@example.com" value={formData.guestEmail || ''} onChange={e => setFormData({...formData, guestEmail: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]" />
                      </div>
                      {formData.guestEmail?.trim() && (
                        <div>
                          <label htmlFor="add-channel" className="block text-sm font-medium text-gray-400 mb-1">어디서 온 예약</label>
                          <select id="add-channel" required value={formData.salesChannel || ''} onChange={e => setFormData({...formData, salesChannel: e.target.value})} className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white focus:outline-none focus:border-violet-300 min-h-[44px]">
                            <option value="">골라 주세요</option>
                            {SALES_CHANNELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                          </select>
                          <p className="mt-1 text-xs text-gray-400">안내 메일은 직접 연락한 손님께만 갑니다. 조종석에서 "손으로 넣은 예약도 안내"를 켠 동안에만, 이름과 주소, 전화번호(나라 번호까지)가 모두 같은 사이트 문의가 있을 때 보냅니다. 없으면 보내지 않고 알려 드립니다.</p>
                        </div>
                      )}

                      <HandAmountFields id="add" form={amountForm} onChange={setAmountForm} />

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
                      ? 'bg-[#b3261e] hover:bg-[#c5352c] text-white'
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
                      <Send className="w-5 h-5 text-emerald-400" />
                      배차 상세 입력
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      <code className="bg-[#111318] px-1.5 py-0.5 rounded">{dispatchBooking.id}</code>
                      {' · '}{dispatchBooking.tourName}{' · '}{dispatchBooking.date}
                    </p>
                  </div>
                  <button onClick={closeDispatchModal} className="text-gray-400 hover:text-white p-1">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleDispatchSubmit} className="space-y-4">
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
                    ) : drivers.length === 0 ? (
                      <div className="w-full bg-[#111318] border border-amber-500/30 rounded-lg p-3 text-amber-400 text-sm">
                        등록된 활성 기사가 없습니다. 텔레그램에서 <code className="bg-[#181b22] px-1.5 py-0.5 rounded">기사추가 ...</code> 명령으로 먼저 등록하세요.
                      </div>
                    ) : (
                      <select
                        required
                        value={dispatchForm.driverChatId}
                        onChange={(e) => setDispatchForm({ ...dispatchForm, driverChatId: e.target.value })}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      >
                        <option value="">— 기사를 선택하세요 —</option>
                        {drivers.map((d) => (
                          <option key={d.chatId} value={d.chatId}>
                            {d.name || '(이름 없음)'} {d.vehicle ? `· ${d.vehicle}` : ''} (chat_id: {d.chatId})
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
                      placeholder="픽업 위치 추가 안내, 특이사항 등"
                      value={dispatchForm.dispatchMemo}
                      onChange={(e) => setDispatchForm({ ...dispatchForm, dispatchMemo: e.target.value })}
                      className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400 resize-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* 실제 종료 시간 */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">
                        실제 종료 시간 <span className="text-slate-400 text-xs">(운영 후)</span>
                      </label>
                      <input
                        type="datetime-local"
                        value={dispatchForm.actualEndAt}
                        onChange={(e) => setDispatchForm({ ...dispatchForm, actualEndAt: e.target.value })}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      />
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
                        placeholder="톨비, 야간할증 등"
                        value={dispatchForm.extraCost}
                        onChange={(e) => setDispatchForm({ ...dispatchForm, extraCost: e.target.value })}
                        className="w-full bg-[#111318] border border-white/[0.08] rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>

                  {/* Toast */}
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
                      disabled={dispatchSubmitting || drivers.length === 0}
                      className="flex-[2] py-3 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-white font-bold transition-colors flex items-center justify-center gap-2"
                    >
                      {dispatchSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      배차 저장
                    </button>
                  </div>
                </form>
                <DriverLinkMaker orderID={dispatchBooking.id} driver={drivers.find((d) => d.chatId === dispatchForm.driverChatId)} disabled={dispatchSubmitting} />
              </motion.div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
