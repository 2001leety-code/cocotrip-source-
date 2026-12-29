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
import { collection, query, orderBy, where, type DocumentData } from 'firebase/firestore';
import { RuntimeFlagsPanel } from '@/components/admin/RuntimeFlagsPanel';
import { PromoBannerPanel } from '@/components/admin/PromoBannerPanel';
import {
  CheckCircle2, XCircle, RefreshCw, Loader2, ExternalLink,
  Mail, Phone, Calendar, Users, Tag, Copy, Check,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { prettyProductLabel } from '@/lib/productLabel';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortSections } from '@/components/short/ShortParts';
import { ShortPayments } from '@/components/short/ShortPayments';
import { useShortView } from '@/lib/shortView';
import { StaleNote } from '@/components/admin/StaleNote';
import { readDid, type Did } from '@/lib/didIt';
import { readConfirmed, watchFresh } from '@/lib/watchFresh';

export type StatusFilter = 'AWAITING_VERIFICATION' | 'CONFIRMED' | 'REFUNDED' | 'CANCELED' | 'all';
const STATUS_FILTERS: readonly string[] = ['AWAITING_VERIFICATION', 'CONFIRMED', 'REFUNDED', 'CANCELED', 'all'];

/** unsure = 보냈지만 답을 못 받았다. 됐는지 모르므로 그 자리에서 다시 누르게 하지 않는다. */
/** byHand = 기록과 메일만 됐고, 돈은 직접 돌려줘야 한다(PayPal 결제 번호가 없는 예약). */
export type PaymentResult = Did & { byHand?: boolean };
export type PaymentAct = (bookingRef: string, action: 'mark-paid' | 'mark-refunded' | 'mark-canceled', extra?: { paypalTransactionId?: string; refundedKRW?: number; reason?: string; handRefundDone?: boolean }) => Promise<PaymentResult>;

export interface PendingBooking {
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
  refundSource?: string;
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

function statusBadge(status: string) {
  const map: Record<string, { label: string; className: string }> = {
    AWAITING_VERIFICATION: { label: '입금 확인 대기', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    CONFIRMED: { label: '결제완료', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
    REFUNDED: { label: '환불완료', className: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
    REFUND_FAILED: { label: '환불 실패', className: 'bg-red-500/15 text-red-300 border-red-500/40' },
    CANCELED: { label: '취소', className: 'bg-white/[0.05] text-white/60 border-white/[0.15]' },
  };
  const s = map[status] || { label: status, className: 'bg-white/[0.05] text-white/60 border-white/[0.15]' };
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
function isPaidForReal(b: PendingBooking): boolean {
  return !isTestBooking(b) && !isFreeCouponBooking(b) && (b.status === 'CONFIRMED' || b.status === 'REFUNDED');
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
  const short = useShortView();
  const [filter, setFilter] = useState<StatusFilter>(() => {
    const asked = searchParams.get('status') || '';
    return STATUS_FILTERS.includes(asked) ? asked as StatusFilter : 'AWAITING_VERIFICATION';
  });
  const [rows, setRows] = useState<PendingBooking[]>([]);
  const [loading, setLoading] = useState(isAdmin);
  // 읽기 실패를 '0건' 으로 보이지 않는다 (입금을 놓친다).
  const [loadFailed, setLoadFailed] = useState(false);
  // 연결이 끊긴 채 보이는 옛 목록. 이때 입금 확인·환불·취소를 누르게 두지 않는다.
  const [fresh, setFresh] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hideTest, setHideTest] = useState(true); // 기본=실결제만 보기(테스트 숨김). 운영자 매일 결제확인 시 실결제 우선 (2026-06-09 재설계)
  const [previousIsAdmin, setPreviousIsAdmin] = useState(isAdmin);
  if (previousIsAdmin !== isAdmin) {
    setPreviousIsAdmin(isAdmin);
    setLoading(isAdmin); // 관리자로 확인되면 다시 '불러오는 중'. 안 그러면 첫 답이 올 때까지 '총 0건' 으로 보인다.
  }

  // Firestore 실시간 구독
  useEffect(() => {
    if (!isAdmin) return;
    const q = query(collection(db, 'pending_bookings'), orderBy('createdAt', 'desc'));
    const unsub = watchFresh(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) })) as PendingBooking[];
        setRows(list);
        setLoadFailed(false);
        setLoading(false);
      },
      (state) => setFresh(state === 'live'),
      (err) => {
        console.error('[admin-payments] subscribe failed:', err);
        setLoadFailed(true);
        setFresh(false);
        setLoading(false);
      },
    );
    return () => unsub();
  }, [isAdmin, reloadKey]);

  const locked = loadFailed || !fresh;

  const filtered = useMemo(() => {
    let r = hideTest ? rows.filter((b) => !isTestBooking(b)) : rows;
    if (filter !== 'all') r = r.filter((b) => b.status === filter);
    return r;
  }, [rows, filter, hideTest]);

  const counts = useMemo(() => {
    // 숨긴 테스트 예약은 숫자에도 넣지 않는다. 숫자와 아래 목록이 항상 같다.
    const visible = hideTest ? rows.filter((b) => !isTestBooking(b)) : rows;
    const c: Record<string, number> = { all: visible.length };
    for (const r of visible) c[r.status] = (c[r.status] || 0) + 1;
    return c;
  }, [rows, hideTest]);

  const callAction = useCallback(async (
    bookingRef: string,
    action: 'mark-paid' | 'mark-refunded' | 'mark-canceled',
    extra: { paypalTransactionId?: string; refundedKRW?: number; reason?: string; handRefundDone?: boolean } = {},
  ): Promise<PaymentResult> => {
    if (!user) return { ok: false, error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
    setBusyId(bookingRef);
    let asked = false;
    try {
      const idToken = await user.getIdToken();
      asked = true;
      const res = await fetch('/api/admin-booking-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ bookingRef, action, ...extra }),
      });
      // 성공 시 onSnapshot 이 자동 갱신해서 별도 setState 불필요
      const did = await readDid(res);
      return did.ok ? { ok: true, byHand: (did.json?.data as { refundSource?: string } | undefined)?.refundSource === 'manual' } : { ok: false, unsure: did.unsure, error: did.error || `${action} failed` };
    } catch (e) {
      console.error(`[admin-payments] ${action} failed:`, e);
      // 보낸 뒤에 답을 못 받았으면 됐는지 모른다. 안 됐다고 말하면 같은 돈을 두 번 돌려줄 수 있다.
      return { ok: false, unsure: asked, error: e instanceof Error ? e.message : 'unknown' };
    } finally {
      setBusyId(null);
    }
  }, [user]);
  /** 이 예약 하나를 서버에서 새로 읽어 목록에 넣는다. 그 예약을 못 찾으면 확인한 것이 아니다. */
  const checkOne = async (b: PendingBooking) => {
    const before = rows.find((row) => row.id === b.id);
    const snap = await readConfirmed(query(collection(db, 'pending_bookings'), where('bookingRef', '==', b.bookingRef)));
    const now = snap.docs.find((d) => d.id === b.id);
    if (!now) return false;
    const next = { id: now.id, ...(now.data() as DocumentData) } as PendingBooking;
    setRows((list) => list.map((row) => (row.id === next.id && before && row.status === before.status ? next : row))); // 그사이 목록이 이 예약의 상태를 바꿨으면 그것이 더 새것이다
    return true;
  };
  /** 긴 화면은 지금처럼 알림 창으로 말한다. */
  const actLoud = async (...args: Parameters<typeof callAction>) => { const done = await callAction(...args); if (done.ok && done.byHand && !args[2]?.handRefundDone) alert(`${args[0]} 예약은 기록과 손님 메일만 됐습니다. 돈은 아직 나가지 않았습니다.\n\n이미 보내셨을 수 있으니 이체 내역부터 봐 주세요. 안 보내셨으면 ${typeof args[2]?.refundedKRW === 'number' ? `₩${args[2].refundedKRW.toLocaleString('ko-KR')}을` : '환불할 돈을'} PayPal이나 은행에서 직접 돌려주세요.`); if (!done.ok) alert(done.unsure ? `${args[0]} 예약이 됐는지 확인하지 못했습니다. 다시 누르기 전에 이 예약의 상태와 PayPal을 먼저 봐 주세요.\n\n${done.error}` : `${args[0]} 예약 작업 실패: ${done.error}`); };

  async function handleMarkPaid(b: PendingBooking) {
    const txId = window.prompt(
      `PayPal 거래 번호를 적어 주세요. 없으면 비워 두세요.\n\n예약번호: ${b.bookingRef}\n금액: ₩${b.priceKRW.toLocaleString('ko-KR')}\n이메일: ${b.customerEmail}`,
      '',
    );
    if (txId === null) return; // cancel
    if (!confirm(`${b.bookingRef} 예약의 입금을 확인할까요?\n\n예약이 확정되고, 손님에게 영수증과 플랜 메일이 바로 나갑니다. 텔레그램에도 알림이 갑니다.`)) return;
    await actLoud(b.bookingRef, 'mark-paid', { paypalTransactionId: txId.trim() || undefined });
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
    await actLoud(b.bookingRef, 'mark-refunded', { refundedKRW: amount, reason: reason.trim() || undefined });
  }

  async function handleHandRefundDone(b: PendingBooking) {
    if (!confirm(`${b.bookingRef} 예약의 환불을 직접 송금하셨나요?\n\n누르면 끝난 환불로 적고 손님에게 환불 완료 메일이 나갑니다. 돈은 여기서 나가지 않습니다.`)) return;
    await actLoud(b.bookingRef, 'mark-refunded', { handRefundDone: true });
  }

  async function handleCancel(b: PendingBooking) {
    const reason = window.prompt(`${b.bookingRef} 취소 이유 (안 적어도 됩니다)`, '');
    if (reason === null) return;
    if (!confirm(`이 예약을 취소할까요?\n\n손님에게는 결제가 안 된 예약으로 보이고, 환불은 하지 않습니다.`)) return;
    await actLoud(b.bookingRef, 'mark-canceled', { reason: reason.trim() || undefined });
  }

  function copyRef(b: PendingBooking) {
    void navigator.clipboard.writeText(b.bookingRef).then(() => {
      setCopiedId(b.id);
      setTimeout(() => setCopiedId(null), 1500);
    }, () => alert(`복사하지 못했습니다. 길게 눌러 복사해 주세요.\n\n${b.bookingRef}`));
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#080b14' }}>
        <p className="text-white/60">관리자 전용 페이지입니다.</p>
      </div>
    );
  }

  const card = (b: PendingBooking) => (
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
          {statusBadge(b.status)}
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
      {b.status === 'CONFIRMED' && (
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
      {b.status === 'REFUNDED' && (
        <div className="text-sm sm:text-xs text-rose-300/80 mb-3 bg-rose-500/[0.04] border border-rose-500/20 rounded-lg px-3 py-2 break-words">
          환불완료: {formatTs(b.refundedAt)} · {typeof b.refundedKRW === 'number' ? `₩${b.refundedKRW.toLocaleString('ko-KR')}` : '금액 확인 필요'}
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
        {b.status === 'CANCELED' && b.refundSource === 'manual-pending' && (
          <button
            type="button"
            onClick={() => handleHandRefundDone(b)}
            disabled={locked || busyId === b.bookingRef}
            className="px-3 py-2 rounded-lg text-sm sm:text-xs font-bold text-white flex items-center justify-center sm:justify-start gap-1 disabled:opacity-50 min-h-[44px]"
            style={{ background: '#be123c' }}
          >
            직접 송금했어요
          </button>
        )}
        {b.status === 'CONFIRMED' && (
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
  );
  const guide = (
    <ol className="list-decimal space-y-1 pb-2 pl-5 text-[13px] leading-6 text-slate-300">
      <li>손님이 PayPal로 보낸 뒤 [결제 완료 신고]를 누르면 여기에 나옵니다.</li>
      <li>PayPal 거래내역에서 예약번호나 이메일이 같은 입금을 찾습니다.</li>
      <li>[입금 확인]을 누르면 영수증과 플랜이 손님에게 자동으로 갑니다.</li>
    </ol>
  );

  if (short) {
    return (
      <ShortPayments rows={filtered} find={(id) => rows.find((b) => b.id === id)} onCheck={checkOne} counts={counts} filter={filter} onFilter={setFilter} state={loadFailed ? 'failed' : loading || !fresh ? 'checking' : 'live'} onRetry={() => { setLoading(true); setReloadKey((key) => key + 1); }}
        tests={rows.filter(isTestBooking).length} hideTest={hideTest} onHideTest={() => setHideTest((v) => !v)} isTest={isTestBooking} isFree={isFreeCouponBooking} isReal={isPaidForReal} timeOf={formatTs} locked={locked} onAct={callAction} guide={guide}
        settings={<ShortSections label="설정 갈래" parts={[{ key: 'flags', label: '기능 켜고 끄기', node: <RuntimeFlagsPanel /> }, { key: 'banner', label: '배너와 팝업', node: <PromoBannerPanel /> }]} />} />
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="결제" detail={loadFailed ? '확인 실패' : loading ? '불러오는 중' : `총 ${counts.all || 0}건`} />

      <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* 필터 탭 — 모바일 가로 스크롤 가능 */}
        <div className="flex gap-2 overflow-x-auto -mx-3 sm:mx-0 px-3 sm:px-0 pb-1 flex-nowrap sm:flex-wrap">
          {([
            { key: 'AWAITING_VERIFICATION', label: '입금 확인 대기' },
            { key: 'CONFIRMED', label: '결제완료' },
            { key: 'REFUNDED', label: '환불완료' },
            { key: 'CANCELED', label: '취소' },
            { key: 'all', label: '전체' },
          ] as { key: StatusFilter; label: string }[]).map(({ key, label }) => {
            const sel = filter === key;
            const cnt = counts[key] || 0;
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
            {loadFailed ? '건수를 확인하지 못했습니다' : loading ? '건수를 확인하는 중입니다' : <>손님 예약 <b className="text-emerald-300">{rows.filter((b) => !isTestBooking(b)).length}</b>건 · 테스트 <b className="text-amber-300">{rows.filter(isTestBooking).length}</b>건</>}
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

        <StaleNote state={loadFailed ? 'failed' : fresh ? 'live' : 'checking'} hasOld={!loading} />
        {loadFailed && filtered.length > 0 && (
          <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4">
            <p className="text-sm font-semibold text-rose-200">지금 입금 목록을 확인하지 못했습니다.</p>
            <p className="mt-1 text-[13px] leading-5 text-white/70">아래는 예전에 받은 내용입니다. 다시 불러올 때까지 입금 확인과 환불은 잠가 둡니다.</p>
            <button type="button" onClick={() => { setLoading(true); setReloadKey((key) => key + 1); }} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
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
            <button type="button" onClick={() => { setLoading(true); setReloadKey((key) => key + 1); }} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
              다시 불러오기
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-slate-400 text-sm">
              {filter === 'AWAITING_VERIFICATION' ? '입금 확인 대기 중인 예약이 없습니다' : '해당 상태의 예약이 없습니다.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((b) => card(b))}
          </div>
        )}

        <details className="border-t border-white/[0.1] pt-2">
          <summary className={DETAILS_SUMMARY}>입금 확인하는 방법</summary>
          {guide}
        </details>
        {/* 가끔 쓰는 설정은 목록 아래에 접어 둔다 (예전에는 입금 목록이 이 아래 네 화면 뒤에 있었다). 열 때만 읽는다. */}
        <LazyDetails title="기능 켜고 끄기"><RuntimeFlagsPanel /></LazyDetails>
        <LazyDetails title="홈페이지 배너와 팝업"><PromoBannerPanel /></LazyDetails>
      </div>
    </div>
  );
}
