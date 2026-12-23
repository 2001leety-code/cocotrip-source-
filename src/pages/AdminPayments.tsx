/**
 * AdminPayments — PayPal 수동 결제 + pending_bookings 관리.
 *
 * Route: /admin/payments (gated by AdminRoute)
 *
 * 운영자 흐름:
 *   1. 사용자가 한국 체류 중 PayPal QR 결제 후 [결제 완료 신고] 클릭
 *   2. 텔레그램 booking 채널 #1 알림 도착
 *   3. 운영자 PayPal 거래내역에서 입금자명 (= booking ref) 매칭 확인
 *   4. 본 페이지에서 해당 카드 → [입금 확인] 클릭 → CONFIRMED + 영수증 자동 발송
 *   5. (필요 시) [환불 처리됨] 또는 [취소] 클릭
 *
 * Firestore: pending_bookings 컬렉션 실시간 구독.
 * Server: /api/admin-booking-action 호출.
 */
import { useState, useEffect, useMemo, useCallback } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { collection, doc, getDocFromServer, query, orderBy, type DocumentData } from 'firebase/firestore';
import { RuntimeFlagsPanel } from '@/components/admin/RuntimeFlagsPanel';
import { PromoBannerPanel } from '@/components/admin/PromoBannerPanel';
import {
  CheckCircle2, XCircle, RefreshCw, Loader2, ExternalLink,
  Mail, Phone, Calendar, Users, Tag, Copy, Check,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { adminErrorText } from '@/lib/adminErrorText';
import { useAuth } from '@/hooks/useAuth';
import { prettyProductLabel } from '@/lib/productLabel';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { StaleNote } from '@/components/admin/StaleNote';
import { joinLive, liveCount, watchFresh, type LiveState } from '@/lib/watchFresh';
import { bookingLabel, bookingStamp, bookingState, linkedBookingIds, pendingAsBooking, withPendingRefund } from '../../api/_shared/booking-state.js';

type StatusFilter = 'AWAITING_VERIFICATION' | 'CONFIRMED' | 'REFUNDED' | 'CANCELED' | 'all';
const STATUS_FILTERS: readonly string[] = ['AWAITING_VERIFICATION', 'CONFIRMED', 'REFUNDED', 'CANCELED', 'all'];

interface PendingBooking {
  id: string;
  bookingRef: string;
  productType: string;
  passengers: number;
  dateStart: string;
  dateEnd: string;
  priceKRW: number;
  priceUSD: string | null;
  customerEmail: string;
  customerPhone: string | null;
  pickupLocation: string;
  dropoffLocation: string;
  vehicleType: string;
  memo: string;
  paymentMethod: string;
  paypalMeUrl: string | null;
  language: string;
  userId: string | null;
  status: 'AWAITING_VERIFICATION' | 'CONFIRMED' | 'REFUNDED' | 'CANCELED' | string;
  createdAt?: { toMillis(): number };
  confirmedAt?: { toMillis(): number };
  refundedAt?: { toMillis(): number };
  paypalTransactionId?: string;
  refundedKRW?: number;
  refundReason?: string;
  cancelReason?: string;
  // Smart Buttons capture 응답 일부 (capturePaypalOrder.js 가 동일 doc 에 머지 시 노출).
  rawCapturePayload?: {
    payer?: { email_address?: string };
    amount?: { value?: string; currency_code?: string };
    captureID?: string;
    status?: string;
    create_time?: string;
  };
  // AI 무료쿠폰 결제 (planPersister 기록, priceKRW==0).
  paymentSource?: string;
  isFreeCoupon?: boolean;
}

function formatTs(ts?: { toMillis(): number }): string {
  if (!ts) return '';
  const d = new Date(ts.toMillis());
  return d.toLocaleString('ko-KR', { hour12: false });
}

/** 입금 목록 한 줄의 실제 상태. 취소와 환불 확인은 이어진 실제 예약에만 적힐 수 있어 그쪽을 먼저 읽는다. */
type Row = PendingBooking & { state: ReturnType<typeof bookingState> | null; shown: string; group: StatusFilter };

function readRow(b: PendingBooking, bookings: Map<string, DocumentData>): Row {
  if (b.status === 'AWAITING_VERIFICATION') return { ...b, state: null, shown: b.status, group: 'AWAITING_VERIFICATION' };
  const real = linkedBookingIds(b.id, b).map((id) => bookings.get(id)).find(Boolean);
  const raw: DocumentData = real ? withPendingRefund(real, b) : pendingAsBooking(b);
  const state = bookingState(raw);
  const refunded = /refund/i.test(String(raw.status || ''));
  if (state.check || state.refund) return { ...b, state, shown: 'CHECK', group: refunded || state.check === 'refund' || state.refund ? 'REFUNDED' : 'CONFIRMED' };
  if (state.status === 'cancelled') return refunded ? { ...b, state, shown: 'REFUNDED', group: 'REFUNDED' } : { ...b, state, shown: 'CANCELED', group: 'CANCELED' };
  if (state.partial) return { ...b, state, shown: 'PARTIALLY_REFUNDED', group: 'REFUNDED' };
  if (state.status === 'pending' && b.status === 'CONFIRMED') return { ...b, state, shown: 'UNPAID', group: 'CONFIRMED' };
  if (state.status === 'pending') return { ...b, state, shown: b.status, group: STATUS_FILTERS.includes(b.status) ? b.status as StatusFilter : 'all' };
  return { ...b, state, shown: 'CONFIRMED', group: 'CONFIRMED' };
}

function statusBadge({ shown, state }: Row) {
  const map: Record<string, { label: string; className: string }> = {
    AWAITING_VERIFICATION: { label: '입금 확인 대기', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    CONFIRMED: { label: '결제완료', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
    REFUNDED: { label: '환불완료', className: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
    PARTIALLY_REFUNDED: { label: '일부 환불', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    UNPAID: { label: '입금 전 · 확인 필요', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    CHECK: { label: state ? bookingLabel(state) : '확인 필요', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    CANCELED: { label: '취소', className: 'bg-white/[0.05] text-white/60 border-white/[0.15]' },
  };
  const s = map[shown] || { label: shown, className: 'bg-white/[0.05] text-white/60 border-white/[0.15]' };
  return <span className={`inline-block px-2.5 py-1 rounded-md text-xs font-semibold border ${s.className}`}>{s.label}</span>;
}

// AI 무료쿠폰 결제 여부 (planPersister 가 paymentSource:'ai-coupon' 또는 isFreeCoupon:true 기록).
function isFreeCouponBooking(b: PendingBooking): boolean {
  return b.paymentSource === 'ai-coupon' || b.isFreeCoupon === true || b.priceKRW === 0;
}

// 어드민 테스트 예약(결제 우회) vs 실결제 구분 (2026-06-05) — booking-processor 가 ADMIN-BYPASS- orderID 에
// paymentMethod:'admin-bypass' 기록. 다중 신호로 robust 감지 (기존 예약 호환).
function isTestBooking(b: PendingBooking): boolean {
  return b.paymentMethod === 'admin-bypass'
    || String(b.paypalTransactionId || '').startsWith('ADMIN-BYPASS-')
    || String(b.id || '').startsWith('ADMIN-BYPASS-');
}

// 돈을 실제로 받은 예약만 '실결제' 다. 입금 확인 전·취소·무료쿠폰에는 붙이지 않는다.
function isPaidForReal(b: Row): boolean {
  return b.shown !== 'UNPAID' && !isTestBooking(b) && !isFreeCouponBooking(b) && (b.status === 'CONFIRMED' || b.status === 'REFUNDED');
}

const DETAILS_SUMMARY = 'flex min-h-[48px] cursor-pointer items-center text-[15px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';

function LazyDetails({ title, children }: { title: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="border-t border-white/[0.1] pt-2" onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary className={DETAILS_SUMMARY}>{title}</summary>
      {opened && <div className="pb-2 pt-2">{children}</div>}
    </details>
  );
}

export default function AdminPayments() {
  const { user } = useAuth();
  const isAdmin = user?.email === (import.meta.env.VITE_ADMIN_EMAIL || '2001leety@gmail.com');
  const [searchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>(() => {
    const asked = searchParams.get('status') || '';
    return STATUS_FILTERS.includes(asked) ? asked as StatusFilter : 'AWAITING_VERIFICATION';
  });
  const [pendings, setPendings] = useState<PendingBooking[]>([]);
  const [bookings, setBookings] = useState<Map<string, DocumentData>>(new Map());
  const [bookingsLive, setBookingsLive] = useState<LiveState>('checking');
  const rows = useMemo(() => pendings.map((b) => readRow(b, bookings)), [pendings, bookings]);
  const [loading, setLoading] = useState(isAdmin);
  // 서버가 확인해 준 목록일 때만 건수를 말하고 입금 확인·환불·취소를 누르게 한다.
  const [listLive, setLive] = useState<LiveState>('checking');
  const live = joinLive(listLive, bookingsLive);
  const loadFailed = live === 'failed';
  const [reloadKey, setReloadKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hideTest, setHideTest] = useState(true); // 기본=실결제만 보기(테스트 숨김). 운영자 매일 결제확인 시 실결제 우선 (2026-06-09 재설계)
  const [previousIsAdmin, setPreviousIsAdmin] = useState(isAdmin);
  if (previousIsAdmin !== isAdmin) {
    setPreviousIsAdmin(isAdmin);
    if (!isAdmin) setLoading(false);
  }

  // Firestore 실시간 구독
  useEffect(() => {
    if (!isAdmin) return;
    const q = query(collection(db, 'pending_bookings'), orderBy('createdAt', 'desc'));
    const unsub = watchFresh(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) })) as PendingBooking[];
        setPendings(list);
        setLoading(false);
      },
      setLive,
      (err) => {
        console.error('[admin-payments] subscribe failed:', err);
        setLoading(false);
      },
    );
    const unsubBookings = watchFresh(
      query(collection(db, 'bookings')),
      (snap) => setBookings(new Map(snap.docs.map((d) => [d.id, d.data()]))),
      setBookingsLive,
      (err) => console.error('[admin-payments] bookings subscribe failed:', err),
    );
    return () => { unsub(); unsubBookings(); };
  }, [isAdmin, reloadKey]);

  const locked = live !== 'live';
  const reload = () => { setLoading(true); setLive('checking'); setBookingsLive('checking'); setReloadKey((key) => key + 1); };

  const filtered = useMemo(() => {
    let r = hideTest ? rows.filter((b) => !isTestBooking(b)) : rows;
    if (filter !== 'all') r = r.filter((b) => b.group === filter);
    return r;
  }, [rows, filter, hideTest]);

  const counts = useMemo(() => {
    // 숨긴 테스트 예약은 숫자에도 넣지 않는다. 숫자와 아래 목록이 항상 같다.
    const visible = hideTest ? rows.filter((b) => !isTestBooking(b)) : rows;
    const c: Record<string, number> = { all: visible.length };
    for (const r of visible) if (r.group !== 'all') c[r.group] = (c[r.group] || 0) + 1;
    return c;
  }, [rows, hideTest]);

  const callAction = useCallback(async (
    bookingRef: string,
    action: 'mark-paid' | 'mark-refunded' | 'mark-canceled',
    extra: { paypalTransactionId?: string; refundedKRW?: number; reason?: string } = {},
  ) => {
    if (!user) return;
    setBusyId(bookingRef);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-booking-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ bookingRef, action, ...extra }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `${action} failed`);
      }
      // 성공 시 onSnapshot 이 자동 갱신해서 별도 setState 불필요
    } catch (e) {
      console.error(`[admin-payments] ${action} failed:`, e);
      alert(`작업 실패: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      setBusyId(null);
    }
  }, [user]);

  // 확인창을 띄워 둔 사이 손님이 취소하거나 페이팔이 입금을 먼저 확인했을 수 있다. 돈과 손님 메일이 걸린 일이라 보내기 직전에 서버에서 다시 읽어 견준다.
  async function sendIfSame(b: PendingBooking, action: Parameters<typeof callAction>[1], extra: Record<string, unknown>) {
    try {
      const [mine, ...linked] = await Promise.all([getDocFromServer(doc(db, 'pending_bookings', b.id)), ...linkedBookingIds(b.id, b).map((id) => getDocFromServer(doc(db, 'bookings', id)))]);
      const real = linked.find((snap) => snap.exists());
      const seen = linkedBookingIds(b.id, b).map((id) => bookings.get(id)).find(Boolean);
      // 입금 확인 전인 줄에 실제 예약이 이미 있으면 다른 길로 결제가 처리된 것이다. 확인도 취소도 여기서 하면 두 기록이 갈라진다.
      if (b.status === 'AWAITING_VERIFICATION' && real) {
        alert("이 건으로 만들어진 실제 예약이 이미 있어 보내지 않았습니다. '모든 예약'에서 그 예약의 상태를 확인해 주세요.");
        return;
      }
      if (!mine.exists() || bookingStamp(mine.data()) !== bookingStamp(b) || bookingStamp(real ? real.data() : {}) !== bookingStamp(seen || {})) {
        alert('그사이 예약이 바뀌어 보내지 않았습니다. 바뀐 상태를 확인하고 다시 눌러 주세요.');
        return;
      }
    } catch (err) {
      alert(`지금 상태를 확인하지 못해 보내지 않았습니다. ${adminErrorText(err)}`);
      return;
    }
    await callAction(b.bookingRef, action, extra);
  }

  async function handleMarkPaid(b: PendingBooking) {
    const txId = window.prompt(
      `PayPal 거래 번호를 적어 주세요. 없으면 비워 두세요.\n\n예약번호: ${b.bookingRef}\n금액: ₩${b.priceKRW.toLocaleString('ko-KR')}\n이메일: ${b.customerEmail}`,
      '',
    );
    if (txId === null) return; // cancel
    if (!confirm(`${b.bookingRef} 예약의 입금을 확인할까요?\n\n예약이 확정되고, 손님에게 영수증과 플랜 메일이 바로 나갑니다. 텔레그램에도 알림이 갑니다.`)) return;
    await sendIfSame(b, 'mark-paid', { paypalTransactionId: txId.trim() || undefined });
  }

  // 2026-05-14(PR #425)부터 서버는 PayPal 결제 번호가 있으면 이 버튼에서 실제로 환불한다.
  // 예전 문구("PayPal 수동 환불 후 눌러라")를 따르면 부분 환불이 두 번 나갈 수 있어 사실대로 고쳤다.
  async function handleRefund(b: PendingBooking) {
    const amountStr = window.prompt(
      `환불할 금액을 원화로 적어 주세요 (전액 ₩${b.priceKRW.toLocaleString('ko-KR')})`,
      String(b.priceKRW),
    );
    if (amountStr === null) return;
    const amount = Number(amountStr);
    if (!Number.isFinite(amount) || amount <= 0) {
      alert('금액이 올바르지 않습니다');
      return;
    }
    const reason = window.prompt('환불 이유 (안 적어도 됩니다)', '');
    if (reason === null) return;
    if (!confirm(`${b.bookingRef} 예약을 ₩${amount.toLocaleString('ko-KR')} 환불할까요?\n\nPayPal 결제 번호가 있는 예약은 누르는 즉시 PayPal에서 돈이 실제로 돌아갑니다. PayPal에서 따로 환불하지 마세요.\n\n결제 번호가 없는 예약은 기록과 손님 안내 메일만 나갑니다. 돈은 PayPal에서 직접 돌려줘야 합니다.`)) return;
    await sendIfSame(b, 'mark-refunded', { refundedKRW: amount, reason: reason.trim() || undefined });
  }

  async function handleCancel(b: PendingBooking) {
    const reason = window.prompt(`${b.bookingRef} 취소 이유 (안 적어도 됩니다)`, '');
    if (reason === null) return;
    if (!confirm(`이 예약을 취소할까요?\n\n손님에게는 결제가 안 된 예약으로 보이고, 환불은 하지 않습니다.`)) return;
    await sendIfSame(b, 'mark-canceled', { reason: reason.trim() || undefined });
  }

  function copyRef(b: PendingBooking) {
    void navigator.clipboard.writeText(b.bookingRef).then(() => {
      setCopiedId(b.id);
      setTimeout(() => setCopiedId(null), 1500);
    });
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#080b14' }}>
        <p className="text-white/60">관리자 전용 페이지입니다.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="결제" detail={live === 'live' ? `총 ${counts.all || 0}건` : liveCount(live, 0)} />

      <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* 필터 탭 — 모바일 가로 스크롤 가능 */}
        <div className="flex gap-2 overflow-x-auto -mx-3 sm:mx-0 px-3 sm:px-0 pb-1 flex-nowrap sm:flex-wrap">
          {([
            { key: 'AWAITING_VERIFICATION', label: '입금 확인 대기' },
            { key: 'CONFIRMED', label: '결제완료' },
            { key: 'REFUNDED', label: '환불' },
            { key: 'CANCELED', label: '취소' },
            { key: 'all', label: '전체' },
          ] as { key: StatusFilter; label: string }[]).map(({ key, label }) => {
            const sel = filter === key;
            const cnt = locked ? 0 : counts[key] || 0;
            return (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`px-3.5 py-2 rounded-xl text-sm sm:text-[12px] font-semibold border transition-all min-h-[44px] shrink-0 whitespace-nowrap ${
                  sel
                    ? 'bg-[#7C5CFC]/20 border-[#7C5CFC]/50 text-white'
                    : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:border-white/20'
                }`}
              >
                {label}
                {cnt > 0 && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded text-xs ${sel ? 'bg-[#7C5CFC]/40' : 'bg-white/[0.08]'}`}>
                    {cnt}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 테스트/실결제 구분 토글 (2026-06-05: 어드민 테스트 예약 vs 실결제 나누기) */}
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-400">
            {loadFailed ? '건수를 확인하지 못했습니다' : locked ? '건수를 확인하는 중입니다' : <>손님 예약 <b className="text-emerald-300">{rows.filter((b) => !isTestBooking(b)).length}</b>건 · 테스트 <b className="text-amber-300">{rows.filter(isTestBooking).length}</b>건</>}
          </p>
          <button
            onClick={() => setHideTest((v) => !v)}
            className={`shrink-0 px-3 rounded-lg text-[13px] font-semibold border transition-all min-h-[44px] ${
              hideTest
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:border-white/20'
            }`}
          >
            {hideTest ? '테스트도 보기' : '테스트 숨기기'}
          </button>
        </div>

        <StaleNote state={live} hasOld={!loading} />
        {loadFailed && filtered.length > 0 && (
          <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4">
            <p className="text-sm font-semibold text-rose-200">지금 입금 목록을 확인하지 못했습니다.</p>
            <p className="mt-1 text-[13px] leading-5 text-white/70">아래는 예전에 받은 내용입니다. 다시 불러올 때까지 입금 확인과 환불은 잠가 둡니다.</p>
            <button type="button" onClick={reload} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
              다시 불러오기
            </button>
          </div>
        )}

        {/* 리스트 */}
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-white/55" />
          </div>
        ) : loadFailed && filtered.length === 0 ? (
          <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4">
            <p className="text-sm font-semibold text-rose-200">입금 목록을 불러오지 못했습니다.</p>
            <p className="mt-1 text-xs text-white/70">기다리는 입금이 없다는 뜻이 아닙니다. 연결을 확인하고 다시 불러와 주세요.</p>
            <button type="button" onClick={reload} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
              다시 불러오기
            </button>
          </div>
        ) : filtered.length === 0 && locked ? (
          <p role="status" className="py-16 text-center text-sm text-slate-400">서버에 확인하는 중입니다.</p>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-slate-400 text-sm">
              {filter === 'AWAITING_VERIFICATION' ? '입금 확인 대기 중인 예약이 없습니다' : '해당 상태의 예약이 없습니다.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((b) => (
              <article key={b.id} className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3 sm:p-5">
                {/* Top row: ref + status — 모바일에서는 수직 스택 */}
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-2 sm:gap-3 mb-3">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <button
                      onClick={() => copyRef(b)}
                      className="font-mono text-sm font-bold text-white hover:text-[#B9A4FF] flex items-center gap-1.5 min-h-[44px]"
                      title="복사"
                    >
                      {b.bookingRef}
                      {copiedId === b.id ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3 text-slate-400" />}
                    </button>
                    {statusBadge(b)}
                    {isTestBooking(b)
                      ? <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">테스트</span>
                      : isPaidForReal(b) && <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">실결제</span>}
                    {isFreeCouponBooking(b) && (
                      <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-[#7C5CFC]/15 text-[#B9A4FF] border border-[#7C5CFC]/30">무료쿠폰(₩0)</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 shrink-0">
                    신고: {formatTs(b.createdAt)}
                  </div>
                </div>

                {/* Info grid — 모바일 1열, 태블릿 2열, 데스크톱 4열 */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-3 mb-3 text-[15px]">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400 uppercase tracking-wider mb-0.5">상품</p>
                    <p className="break-words text-white">{prettyProductLabel(b.productType, 'ko')}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400 uppercase tracking-wider mb-0.5">금액</p>
                    <p className="text-white font-bold">₩{b.priceKRW.toLocaleString('ko-KR')}</p>
                    {b.priceUSD && <p className="text-xs text-slate-400">${b.priceUSD}</p>}
                  </div>
                  <div className="min-w-0 col-span-2">
                    <p className="text-xs text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                      <Mail className="w-2.5 h-2.5" /> 이메일
                    </p>
                    <p className="break-all text-white">{b.customerEmail}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 sm:gap-3 mb-3 text-sm sm:text-xs text-white/55">
                  {b.passengers > 0 && (<span className="flex items-center gap-1"><Users className="w-3 h-3" /> {b.passengers}인</span>)}
                  {b.dateStart && (<span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {b.dateStart}{b.dateEnd && b.dateEnd !== b.dateStart ? ` ~ ${b.dateEnd}` : ''}</span>)}
                  {b.customerPhone && (<span className="flex items-center gap-1"><Phone className="w-3 h-3" /> {b.customerPhone}</span>)}
                  {b.pickupLocation && (<span className="flex items-center gap-1 break-all"><Tag className="w-3 h-3 shrink-0" /> {b.pickupLocation}</span>)}
                  {b.language && b.language !== 'ko' && (<span className="px-1.5 py-0.5 rounded bg-[#7C5CFC]/15 text-[#B9A4FF] uppercase">{b.language}</span>)}
                </div>

                {/* Confirmed/refunded/canceled meta */}
                {b.status === 'CONFIRMED' && b.shown !== 'UNPAID' && (
                  <div className="text-sm sm:text-xs text-emerald-300/80 mb-3 bg-emerald-500/[0.04] border border-emerald-500/20 rounded-lg px-3 py-2 break-words">
                    결제완료: {formatTs(b.confirmedAt)}{b.paypalTransactionId ? ` · PayPal TX: ${b.paypalTransactionId}` : ''}
                  </div>
                )}
                {/* PayPal Smart Buttons capture 응답 — 모바일에서는 collapse 토글 */}
                {b.rawCapturePayload && (
                  <details className="mb-3">
                    <summary className="text-xs text-slate-400 cursor-pointer hover:text-white/70 min-h-[44px] flex items-center sm:min-h-0 sm:py-1">
                      결제 디버깅 정보 (PayPal capture)
                    </summary>
                    <div className="text-xs text-slate-400 mt-1 bg-white/[0.02] border border-white/[0.06] rounded-lg px-3 py-2 font-mono leading-relaxed break-all">
                      <span className="text-white/55">capture:</span>{' '}
                      {b.rawCapturePayload.payer?.email_address || '—'}
                      {b.rawCapturePayload.amount?.value ? ` · $${b.rawCapturePayload.amount.value}` : ''}
                      {b.rawCapturePayload.captureID ? ` · ${b.rawCapturePayload.captureID}` : ''}
                    </div>
                  </details>
                )}
                {b.status === 'REFUNDED' && b.state && (
                  <div className="text-sm sm:text-xs text-rose-300/80 mb-3 bg-rose-500/[0.04] border border-rose-500/20 rounded-lg px-3 py-2 break-words">
                    {b.state.check || b.state.refund ? '환불 요청' : '환불완료'}: {formatTs(b.refundedAt)} · ₩{(b.refundedKRW || 0).toLocaleString('ko-KR')}
                    {b.refundReason ? ` · 사유: ${b.refundReason}` : ''}
                  </div>
                )}
                {b.status === 'CANCELED' && b.cancelReason && (
                  <div className="text-sm sm:text-xs text-white/55 mb-3 bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                    취소 사유: {b.cancelReason}
                  </div>
                )}

                {/* Actions — 모바일에서는 수직 스택, 데스크톱은 가로 */}
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 pt-1">
                  {b.paypalMeUrl && (
                    <a
                      href={b.paypalMeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg text-sm sm:text-xs font-semibold text-white/70 border border-white/[0.15] hover:bg-white/[0.05] flex items-center justify-center sm:justify-start gap-1 min-h-[44px]"
                    >
                      <ExternalLink className="w-4 h-4 sm:w-3 sm:h-3" />
                      PayPal 링크
                    </a>
                  )}
                  {b.status === 'AWAITING_VERIFICATION' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleMarkPaid(b)}
                        disabled={locked || busyId === b.bookingRef}
                        className="px-3 py-2 rounded-lg text-sm sm:text-xs font-bold text-white flex items-center justify-center sm:justify-start gap-1 disabled:opacity-50 min-h-[44px]"
                        style={{ background: '#047857' }}
                      >
                        {busyId === b.bookingRef ? <Loader2 className="w-4 h-4 sm:w-3 sm:h-3 animate-spin" /> : <CheckCircle2 className="w-4 h-4 sm:w-3 sm:h-3" />}
                        입금 확인
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancel(b)}
                        disabled={locked || busyId === b.bookingRef}
                        className="px-3 py-2 rounded-lg text-sm sm:text-xs font-bold text-white/80 border border-white/[0.15] hover:bg-white/[0.05] flex items-center justify-center sm:justify-start gap-1 disabled:opacity-50 min-h-[44px]"
                      >
                        <XCircle className="w-4 h-4 sm:w-3 sm:h-3" />
                        취소
                      </button>
                    </>
                  )}
                  {/* 이미 취소됐거나 환불이 진행 중인 예약에 돈을 또 돌려주지 않게 한다. */}
                  {b.status === 'CONFIRMED' && b.shown !== 'UNPAID' && b.state && !b.state.closed && !b.state.refund && !b.state.partial && b.state.check !== 'refund' && (
                    <button
                      type="button"
                      onClick={() => handleRefund(b)}
                      disabled={locked || busyId === b.bookingRef}
                      className="px-3 py-2 rounded-lg text-sm sm:text-xs font-bold text-white flex items-center justify-center sm:justify-start gap-1 disabled:opacity-50 min-h-[44px]"
                      style={{ background: '#be123c' }}
                    >
                      {busyId === b.bookingRef ? <Loader2 className="w-4 h-4 sm:w-3 sm:h-3 animate-spin" /> : <RefreshCw className="w-4 h-4 sm:w-3 sm:h-3" />}
                      환불하기
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        <details className="border-t border-white/[0.1] pt-2">
          <summary className={DETAILS_SUMMARY}>입금 확인하는 방법</summary>
          <ol className="list-decimal space-y-1 pb-2 pl-5 text-[13px] leading-6 text-slate-300">
            <li>손님이 PayPal로 보낸 뒤 [결제 완료 신고]를 누르면 여기에 나옵니다.</li>
            <li>PayPal 거래내역에서 예약번호나 이메일이 같은 입금을 찾습니다.</li>
            <li>[입금 확인]을 누르면 영수증과 플랜이 손님에게 자동으로 갑니다.</li>
          </ol>
        </details>
        {/* 가끔 쓰는 설정은 목록 아래에 접어 둔다 (예전에는 입금 목록이 이 아래 네 화면 뒤에 있었다). 열 때만 읽는다. */}
        <LazyDetails title="기능 켜고 끄기"><RuntimeFlagsPanel /></LazyDetails>
        <LazyDetails title="홈페이지 배너와 팝업"><PromoBannerPanel /></LazyDetails>
      </div>
    </div>
  );
}
