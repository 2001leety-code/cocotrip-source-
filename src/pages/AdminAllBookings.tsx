/**
 * /admin/all-bookings — 통합 예약 뷰 (무드 + 코코트립 한 곳에)
 *
 * 운영자 요청: "총 토탈 예약사항이 '무드 - OOO 예약', '코코트립 - OOO 예약' 이렇게
 * 한눈에 떠야 함." → 두 사업의 예약을 한 리스트로.
 *
 * 데이터: GET /api/admin-all-bookings (admin SDK 가 pending_bookings + mood_bookings
 * 둘 다 읽어 출처 라벨 붙여 합침). mood_bookings 는 firestore.rules client read:false
 * 라 반드시 백엔드 엔드포인트 경유.
 *
 * 2026-07-28: "배차실패 취소" 버튼 추가 — 차량·기사를 못 구했을 때 운영자가 사유를 남기고
 * 전액 환불로 취소한다(POST /api/admin-booking-action, action=dispatch-cancel).
 * 2026-10-23: PayPal 직접 결제 예약(bookings, kind='paypal')도 목록에 포함 — "취소 + 전액 환불 (PayPal)"
 * 버튼(action=refund-booking). 환불할 수 없는 행(refundable=false)은 버튼 대신 이유를 보여준다.
 * 2026-10-23 (PR-3): 게스트 PayPal 예약에 "관리 링크 재발송"(action=resend-manage-link) — 저장된 결제자
 * 이메일로만 보내고, 응답엔 마스킹된 주소만 온다(토큰·링크는 이 화면에 오지 않는다).
 * 그 외에는 여전히 읽기 전용.
 */
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Calendar, Loader2 } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { usePageMeta } from '@/hooks/usePageMeta';
import { concertVanName } from '@/lib/concertVanAdmin';
import { prettyProductLabel } from '@/lib/productLabel';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { adminErrorText } from '@/lib/adminErrorText';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';

type Source = 'cocotrip' | 'mood';
type SourceFilter = Source | 'all';
/** pending = pending_bookings(수동·QR 흐름), paypal = bookings(PayPal 직접 결제), mood = mood_bookings. */
type Kind = 'pending' | 'paypal' | 'mood';

interface BookingItem {
  source: Source;
  kind: Kind;
  id: string;
  bookingRef: string;
  label: string;
  date: string;
  amountKRW: number;
  priceUSD: number | string | null;
  status: string;
  statusNote?: string;
  /** 운영자가 캘린더에서 직접 넣은 예약. */
  manual?: boolean;
  /** 실제 예약이 이미 취소됨. 입금 목록 사본은 결제완료로 남아 있을 수 있다. */
  tripClosed?: boolean;
  partRefunded?: boolean;
  refundOpen?: boolean;
  /** 돈, 날짜, 기사의 지금 모양 (admin-all-bookings.js). */
  stamp?: string;
  detail: string;
  createdAtMs: number;
  isTest: boolean;
  // kind === 'paypal' 전용
  captureID?: string | null;
  parentOrderID?: string | null;
  refundable?: boolean;
  linkLookupFailed?: boolean;
  /** 게스트 관리 대상(회원·cart 자식 아님) — 관리 링크 재발송 버튼 노출 조건. */
  guestManaged?: boolean;
  /** 날짜 변경 뒤 새 관리 링크 메일 실패(또는 pending 삭제 실패) — 전달 여부 확인 필요. */
  manageLinkPending?: boolean;
  manageLinkResentAt?: number | null;
}

interface Counts { cocotrip: number; mood: number; paypal?: number }

interface ApiResponse {
  ok: boolean;
  data?: {
    items: BookingItem[];
    total: number;
    counts: Counts;
    partialErrors?: Record<string, string>;
  };
  error?: string;
}

async function fetchAllBookings(user: { getIdToken(): Promise<string> }): Promise<NonNullable<ApiResponse['data']>> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/admin-all-bookings?limit=200', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const json: ApiResponse = await res.json();
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || '불러오기 실패');
  return json.data;
}

// 출처별 라벨 + 색 (DESIGN.md: 코코트립=보라 #7C5CFC, 무드=핑크 그라데이션 계열).
const SOURCE_META: Record<Source, { label: string; badgeClass: string }> = {
  cocotrip: { label: '코코트립', badgeClass: 'bg-[#7C5CFC]/18 text-[#B9A4FF] border-[#7C5CFC]/40' },
  mood: { label: '무드', badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-500/40' },
};

// 상태 한글 뱃지 (코코트립 pending_bookings + 무드 confirmed 공통).
function statusBadge(status: string, note = '') {
  if (note === '취소' || note === '확정') return statusBadge(note === '취소' ? 'CANCELED' : 'confirmed');
  if (note === '운행종료') return <span className="inline-block rounded-md border border-blue-400/40 bg-blue-500/15 px-2 py-0.5 text-xs font-semibold text-blue-200">{note}</span>;
  if (note) return <span className="inline-block rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">{note}</span>;
  const map: Record<string, { label: string; className: string }> = {
    PENDING: { label: '대기', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    AWAITING_VERIFICATION: { label: '입금 대기', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
    CONFIRMED: { label: '결제완료', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
    confirmed: { label: '확정', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
    REFUNDED: { label: '환불완료', className: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
    CANCELED: { label: '취소', className: 'bg-white/[0.05] text-white/55 border-white/[0.15]' },
  };
  if (!status) return null;
  const s = map[status] || { label: status, className: 'bg-white/[0.05] text-white/55 border-white/[0.15]' };
  return <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold border ${s.className}`}>{s.label}</span>;
}

function formatKRW(n: number): string {
  return `₩${(Number(n) || 0).toLocaleString('ko-KR')}`;
}

/** 서버는 원화 금액이 없는 PayPal·무드 예약도 0 으로 준다. 그것을 ₩0 이라고 말하지 않는다 (무료쿠폰 ₩0 은 pending 에만 있다). */
function bookingKRW(b: { kind: string; amountKRW: number }): string {
  return Number(b.amountKRW) || b.kind === 'pending' ? formatKRW(b.amountKRW) : '원화 금액 없음';
}

/** 상품 코드를 사람이 읽는 이름으로. MOOD 는 서버가 이미 이름으로 준다. */
const bookingName = (b: BookingItem) => concertVanName(b.label) || (b.kind === 'mood' ? b.label : prettyProductLabel(b.label, 'ko'));

/** 배차 실패 취소 사유 분류 — 값은 백엔드 DISPATCH_CANCEL_CATEGORIES 와 1:1. */
type CancelCategory = 'no_vehicle' | 'no_driver' | 'customer_request' | 'other';
const CANCEL_CATEGORY_OPTIONS: { key: CancelCategory; label: string }[] = [
  { key: 'no_vehicle', label: '차량 미확보' },
  { key: 'no_driver', label: '기사 미확보' },
  { key: 'other', label: '기타' },
];
/** PayPal 전액 환불 사유 분류 — 값은 백엔드 REFUND_BOOKING_CATEGORIES 와 1:1 (고객 요청 포함). */
const REFUND_CATEGORY_OPTIONS: { key: CancelCategory; label: string }[] = [
  { key: 'customer_request', label: '고객 요청' },
  { key: 'no_vehicle', label: '차량 미확보' },
  { key: 'no_driver', label: '기사 미확보' },
  { key: 'other', label: '기타' },
];

function formatUSD(v: number | string | null): string | null {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : null;
}

/** 취소와 환불을 눌러도 되는지 정하는 칸. */
const moneyView = (b: BookingItem) => JSON.stringify([b.status, b.statusNote || '', Boolean(b.tripClosed), Boolean(b.partRefunded), Boolean(b.refundOpen), Boolean(b.refundable), Boolean(b.linkLookupFailed), b.stamp || '', b.date, b.amountKRW, b.priceUSD]);

/** 취소·환불 버튼이 없는 이유. 결제완료도 일부 환불도 아니면 상태 뱃지로 충분하다. */
function refundBlockReason(b: BookingItem): string {
  // 아직 처리 중인 환불을 '이미 돌려준 돈' 이라고 하면 나머지만 돌려주게 된다. 끝났는지를 먼저 확인하게 한다.
  if (b.kind !== 'mood' && /^(confirmed|partially_refunded)$/i.test(b.status) && b.refundOpen && !b.tripClosed) return '환불을 확인하는 중인 예약입니다. 캘린더에서 결과를 확인한 뒤 취소해 주세요.';
  // 일부를 돌려준 예약은 어느 버튼도 받지 않는다. 캘린더에서 이 화면으로 보내므로 어디서 해야 하는지 적는다.
  if (b.kind !== 'mood' && (b.partRefunded || /^partially_refunded$/i.test(b.status)) && !b.tripClosed) return '일부를 이미 돌려준 예약입니다. 취소하려면 남은 돈을 페이팔에서 직접 돌려주세요.';
  if (b.kind !== 'paypal' || b.refundable || b.manual) return '';
  if (b.linkLookupFailed) return '연결 예약 확인 실패 — 환불 보류';
  if (b.status !== 'CONFIRMED') return '';
  if (b.parentOrderID) return '장바구니 항목 — 수동 환불';
  if (b.isTest) return '테스트 결제 — 자동 환불 불가';
  if (!b.captureID) return 'capture 없음 — 수동 환불';
  return '미검증·수동 결제 또는 환불 이력 — 자동 환불 불가';
}

export default function AdminAllBookings() {
  // 2026-07-28: 관리자 화면마다 브라우저 탭 제목이 일반 CocoTrip 제목으로 같아
  //   탭을 여러 개 띄우면 구분이 안 됐다.
  usePageMeta({ title: '통합 예약 (관리자)', description: 'All CocoTrip and MOOD bookings in one list.' });
  const { user } = useAuth();
  const [items, setItems] = useState<BookingItem[] | null>(null);
  const [partialErrors, setPartialErrors] = useState<Record<string, string> | null>(null);
  const [loading, setLoading] = useState(Boolean(user));
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [hideTest, setHideTest] = useState(true);
  // 배차 실패 취소 대상 (모달) — 읽기 전용이던 화면에 유일하게 추가된 쓰기 동작.
  const [cancelTarget, setCancelTarget] = useState<BookingItem | null>(null);
  const [previousUser, setPreviousUser] = useState(user);
  if (previousUser !== user) {
    setPreviousUser(user);
    if (user) {
      setLoading(true);
      setError(null);
    }
  }

  const reload = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAllBookings(user);
      setItems(data.items);
      setPartialErrors(data.partialErrors || null);
    } catch (e) {
      setError(adminErrorText(e));
    } finally {
      setLoading(false);
    }
  }, [user]);

  // 확인창을 열어 둔 사이 손님이나 다른 화면이 먼저 취소했을 수 있다. 돈을 돌려주기 직전에 다시 읽어, 창을 열 때 본 것과 같을 때만 보낸다.
  const stillSame = async (seen: BookingItem) => {
    if (!user) return false;
    const data = await fetchAllBookings(user);
    setItems(data.items);
    setPartialErrors(data.partialErrors || null);
    const latest = data.items.find((b) => b.kind === seen.kind && b.id === seen.id);
    return Boolean(latest) && moneyView(latest!) === moneyView(seen);
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchAllBookings(user)
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        setPartialErrors(data.partialErrors || null);
      })
      .catch((e) => {
        if (!cancelled) setError(adminErrorText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [user]);

  // 다른 화면에서 취소하거나 환불하고 돌아왔을 때 옛 버튼을 누르지 않게 다시 읽는다.
  useEffect(() => {
    const back = () => { if (!document.hidden) void reload(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [reload]);

  const listed = useMemo(() => (items || []).filter((b) => !hideTest || !b.isTest), [items, hideTest]);
  const filtered = useMemo(() => listed.filter((b) => filter === 'all' || b.source === filter), [listed, filter]);
  const countOf = (source: Source) => listed.filter((b) => b.source === source).length;

  const testCount = useMemo(() => (items || []).filter((b) => b.isTest).length, [items]);

  // 게스트 관리 링크 재발송 — 저장된 payerEmail 로만, 현재 버전 링크(기존 링크도 유효).
  //   확인창(ResendLinkConfirmModal) → 요청. 잠금은 화면 전체 하나 — 진행 중엔 모든 행의 재발송이 막힌다.
  const [resendTarget, setResendTarget] = useState<BookingItem | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  // 확인창이 닫히면 초점을 그 행의 재발송 버튼으로 돌려준다(트리거 없이 여므로 Radix 기본 복귀가 없다).
  const resendBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  const resendManageLink = async (b: BookingItem) => {
    if (!user || resendingId !== null) return;
    setResendingId(b.id);
    try {
      // 이 화면의 기존 관례(DispatchCancelModal 과 같은 Bearer 첨부) — useAuth 의 user 토큰.
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-booking-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ bookingRef: b.bookingRef, action: 'resend-manage-link' }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        toast.success(`${json.data.recipientMasked} 로 관리 링크를 보냈습니다`);
        void reload();
      } else if (res.status === 429) {
        toast.error('방금 재발송했습니다 — 1분 뒤 다시 시도하세요');
      } else {
        // 502 MAIL_FAILED(미발송) / MAIL_RESULT_UNKNOWN(수동 확인) · 409 만료·환경 — 서버 문구 그대로.
        toast.error(json?.error || `재발송 실패 (HTTP ${res.status})`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '재발송 실패');
    } finally {
      setResendingId(null);
      setResendTarget(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <Toaster position="top-center" richColors />
      <AdminPageHeader title="모든 예약" detail="코코트립과 MOOD" onRefresh={reload} refreshing={loading} />

      <div className="max-w-5xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* 필터 + 테스트 토글 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {([
              { key: 'all', label: `전체 ${items ? listed.length : '…'}` },
              { key: 'cocotrip', label: `코코트립 ${items ? countOf('cocotrip') : '…'}` },
              { key: 'mood', label: `MOOD ${items ? countOf('mood') : '…'}` },
            ] as { key: SourceFilter; label: string }[]).map(({ key, label }) => {
              const sel = filter === key;
              return (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition-all min-h-[44px] ${
                    sel
                      ? 'bg-[#7C5CFC]/20 border-[#7C5CFC]/50 text-white'
                      : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:border-white/20'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {testCount > 0 && (
            <button
              onClick={() => setHideTest((v) => !v)}
              className={`px-3 rounded-lg text-[13px] font-semibold border transition-all min-h-[44px] ${
                hideTest
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:border-white/20'
              }`}
            >
              {hideTest ? `실결제만 (테스트 ${testCount} 숨김)` : '테스트 숨기기'}
            </button>
          )}
        </div>

        {/* 부분 오류 안내 (한쪽 컬렉션 읽기 실패해도 다른 쪽 표시) */}
        {partialErrors && (
          <div className="bg-amber-500/[0.08] border border-amber-500/25 rounded-xl px-3 py-2.5 text-[12px] text-amber-100/80">
            일부 자료를 불러오지 못했습니다: {Object.keys(partialErrors).join(', ')}
          </div>
        )}

        {/* 리스트 */}
        {error ? (
          <div className="text-center py-12">
            <p className="text-rose-300/80 text-sm">{error}</p>
          </div>
        ) : loading && !items ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-white/55" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-slate-400 text-sm">표시할 예약이 없습니다.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((b) => {
              const meta = SOURCE_META[b.source];
              const isPaypal = b.kind === 'paypal';
              const usd = formatUSD(b.priceUSD);
              const blockReason = refundBlockReason(b);
              return (
                <article
                  key={`${b.kind}:${b.id}`}
                  className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4"
                >
                  {/* 출처 뱃지 + 라벨 */}
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className={`shrink-0 inline-block px-2 py-1 rounded-md text-xs font-bold border ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                    {isPaypal && (
                      <span className="shrink-0 inline-block px-2 py-1 rounded-md text-xs font-bold border bg-sky-500/15 text-sky-300 border-sky-500/40">
                        {b.manual ? '직접 넣음' : 'PayPal'}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="break-words text-[15px] font-semibold leading-snug text-white">
                        {bookingName(b)}
                        {b.isTest && <span className="ml-1.5 text-xs font-bold text-amber-300">테스트</span>}
                      </p>
                      {b.detail && <p className="mt-0.5 break-words text-[13px] leading-5 text-slate-400">{b.detail}</p>}
                    </div>
                  </div>

                  {/* 날짜 + 금액 + 상태 */}
                  <div className="flex items-center gap-3 sm:gap-4 shrink-0 flex-wrap">
                    {b.date && (
                      <span className="text-[12px] text-white/55 flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> {b.date}
                      </span>
                    )}
                    {isPaypal && usd ? (
                      <span className="text-sm font-bold text-white">
                        {usd}
                        <span className="text-xs text-slate-400 ml-1">{bookingKRW(b)}</span>
                      </span>
                    ) : (
                      <span className="text-sm font-bold text-white">
                        {bookingKRW(b)}
                        {usd && <span className="text-xs text-slate-400 ml-1">{usd}</span>}
                      </span>
                    )}
                    {statusBadge(b.status, b.statusNote)}
                    {/* 배차 실패 취소 — 수동·QR 흐름(pending) 결제완료 건에만. 무드는 별도 정산 체계라 제외. */}
                    {b.kind === 'pending' && b.status === 'CONFIRMED' && !b.tripClosed && !b.partRefunded && !b.refundOpen && !b.linkLookupFailed && (
                      <button
                        onClick={() => setCancelTarget(b)}
                        className="px-3.5 rounded-lg text-[13px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-colors min-h-[44px]"
                      >
                        배차실패 취소
                      </button>
                    )}
                    {/* PayPal 직접 결제 — 환불 가능할 때만 버튼, 아니면 이유. */}
                    {isPaypal && b.refundable && !b.partRefunded && !b.refundOpen && (
                      <button
                        onClick={() => setCancelTarget(b)}
                        className="px-3.5 rounded-lg text-[13px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-colors min-h-[44px]"
                      >
                        취소 + 전액 환불
                      </button>
                    )}
                    {blockReason && <span className="text-xs text-slate-400">{blockReason}</span>}
                    {/* 게스트 예약 — 관리 링크 재발송. pending = 날짜 변경 뒤 새 링크 메일 실패(또는 삭제 실패), 또는 첫 결제 뒤 PayPal 주소로 따로 보내는 링크가 아직 안 감(2026-12-11). */}
                    {b.guestManaged && b.status === 'CONFIRMED' && (
                      <>
                        {b.manageLinkPending && (
                          <span className="inline-block px-2 py-0.5 rounded-md text-xs font-semibold border bg-amber-500/15 text-amber-300 border-amber-500/40">
                            링크 전달 확인 필요
                          </span>
                        )}
                        <button
                          ref={(el) => { if (el) resendBtnRefs.current.set(b.id, el); else resendBtnRefs.current.delete(b.id); }}
                          onClick={() => setResendTarget(b)}
                          disabled={resendingId !== null}
                          className="px-3.5 rounded-lg text-[13px] font-semibold border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors min-h-[44px] disabled:opacity-50"
                        >
                          {resendingId === b.id ? '보내는 중…' : '관리 링크 재발송'}
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {cancelTarget && (
        <DispatchCancelModal
          booking={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onDone={() => { setCancelTarget(null); void reload(); }}
          getIdToken={() => user!.getIdToken()}
          stillSame={() => stillSame(cancelTarget)}
        />
      )}

      {resendTarget && (
        <ResendLinkConfirmModal
          booking={resendTarget}
          busy={resendingId !== null}
          onClose={() => { if (resendingId === null) setResendTarget(null); }}
          onConfirm={() => { void resendManageLink(resendTarget); }}
          returnFocusTo={() => resendBtnRefs.current.get(resendTarget.id)}
        />
      )}
    </div>
  );
}

/**
 * 관리 링크 재발송 확인창 (2026-10-23, PR-3) — Radix AlertDialog(ui/alert-dialog.tsx).
 * 초점: 열리면 창 안(닫기 버튼), Tab 은 창 안에서만 돈다, 닫히면 그 행의 재발송 버튼으로 복귀(returnFocusTo).
 * 요청 중에는 확인·닫기 비활성 + Esc 무시(바깥 클릭은 AlertDialog 가 원래 막는다). 결과는 토스트로 알리고 창은 닫힌다.
 */
function ResendLinkConfirmModal({
  booking, busy, onClose, onConfirm, returnFocusTo,
}: {
  booking: BookingItem;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  returnFocusTo: () => HTMLElement | null | undefined;
}) {
  const blockWhileBusy = (e: Event) => { if (busy) e.preventDefault(); };
  return (
    <AlertDialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <AlertDialogContent
        onEscapeKeyDown={blockWhileBusy}
        onCloseAutoFocus={(e) => {
          // 닫힘·언마운트 때 FocusScope 가 부른다 — Radix 의 triggerRef(없음) 복귀 대신 연 행의 버튼으로.
          e.preventDefault();
          const el = returnFocusTo();
          if (el) el.focus();
        }}
        className="max-w-md gap-3.5 rounded-2xl border-white/[0.10] bg-[#0c1220] p-4 sm:p-5 text-white"
      >
        <AlertDialogHeader className="gap-1 text-left">
          <AlertDialogTitle className="text-white font-bold text-[15px]">관리 링크 재발송</AlertDialogTitle>
          <AlertDialogDescription className="text-xs text-slate-400">{bookingName(booking)} · {booking.bookingRef}</AlertDialogDescription>
        </AlertDialogHeader>

        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2.5 text-[12px] text-sky-100 space-y-1">
          <p>예약에 <b>저장된 결제자 이메일로만</b> 보냅니다(다른 주소로 보낼 수 없음). 보낸 주소는 마스킹해서 알려드립니다.</p>
          <p>이전 메일의 링크도 계속 유효합니다(버전 유지).</p>
        </div>

        <div className="flex gap-2 pt-1">
          <AlertDialogCancel
            disabled={busy}
            className="flex-1 h-auto px-3 py-2.5 rounded-xl text-[13px] font-semibold border border-white/[0.10] bg-transparent text-white/60 hover:bg-transparent hover:text-white min-h-[44px] disabled:opacity-50"
          >
            닫기
          </AlertDialogCancel>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="flex-1 px-3 py-2.5 rounded-xl text-[13px] font-bold border border-sky-500/50 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30 min-h-[44px] disabled:opacity-40"
          >
            {busy ? '보내는 중…' : '확인'}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * 배차 실패 취소 모달 (2026-07-28).
 * 우리 귀책 취소라 **항상 전액 환불**이고 사유가 필수다 — 입력한 문장이 그대로
 * 고객 이메일에 실린다. 그래서 확인 단계에서 환불액과 문구를 다시 보여준다.
 */
function DispatchCancelModal({
  booking, onClose, onDone, getIdToken, stillSame,
}: {
  booking: BookingItem;
  onClose: () => void;
  onDone: () => void;
  getIdToken: () => Promise<string>;
  stillSame: () => Promise<boolean>;
}) {
  // 2026-10-23: PayPal 직접 결제 예약은 같은 모달로 refund-booking(전액 환불)을 보낸다.
  const isPaypal = booking.kind === 'paypal';
  const categoryOptions = isPaypal ? REFUND_CATEGORY_OPTIONS : CANCEL_CATEGORY_OPTIONS;
  const [category, setCategory] = useState<CancelCategory>(isPaypal ? 'customer_request' : 'no_vehicle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usd = formatUSD(booking.priceUSD);

  const submit = async () => {
    if (!reason.trim()) { setErr('사유를 입력해주세요 (고객에게 그대로 전달됩니다)'); return; }
    setBusy(true);
    setErr(null);
    try {
      if (!await stillSame()) throw new Error('창을 연 뒤 예약이 바뀌어 보내지 않았습니다. 창을 닫고 지금 상태를 확인해 주세요.');
      const idToken = await getIdToken();
      const res = await fetch('/api/admin-booking-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          bookingRef: booking.bookingRef,
          action: isPaypal ? 'refund-booking' : 'dispatch-cancel',
          cancelCategory: category,
          reason: reason.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || `취소 실패 (HTTP ${res.status})`);
      if (json.data?.refundSource === 'manual-pending') toast.warning('예약은 취소했지만 돈은 아직 나가지 않았습니다. 페이팔에서 직접 돌려주세요.', { duration: 15000 });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '오류');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }}>
      <div className="w-full max-w-md rounded-2xl border border-white/[0.10] p-4 sm:p-5 space-y-3.5" style={{ background: '#0c1220' }}>
        <div>
          <h2 className="text-white font-bold text-[15px]">{isPaypal ? '취소 + 전액 환불 (PayPal)' : '배차 실패 취소'}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {bookingName(booking)} · {booking.bookingRef} · {isPaypal && usd ? `${usd} (${bookingKRW(booking)})` : bookingKRW(booking)}
          </p>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] text-amber-200">
          {isPaypal ? (
            <>PayPal 결제 <b>전액 환불</b> · 사유는 <b>고객에게 전달</b>됩니다.</>
          ) : (
            <>
              우리 쪽 사정으로 하는 취소라 <b>취소 규정과 상관없이 전액</b>을 돌려줍니다. 페이팔 결제 번호가 있으면 바로 환불되고,
              없으면 돈이 나가지 않아 <b>페이팔에서 직접 돌려줘야</b> 합니다. 두 경우 모두 손님에게 환불 안내 메일이 가고, 적은 이유가 그대로 실립니다.
            </>
          )}
        </div>

        <div>
          <label className="block text-xs text-white/50 mb-1.5">사유 분류</label>
          <div className={`grid ${isPaypal ? 'grid-cols-2' : 'grid-cols-3'} gap-2`}>
            {categoryOptions.map((opt) => (
              <button
                key={opt.key}
                onClick={() => setCategory(opt.key)}
                className={`px-2 py-2 rounded-xl text-sm font-semibold border transition-all min-h-[44px] ${
                  category === opt.key
                    ? 'bg-[#7C5CFC]/20 border-[#7C5CFC]/50 text-white'
                    : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:border-white/20'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs text-white/50 mb-1.5">고객에게 전달할 사유 (필수)</label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="예: 당일 폭설로 배정 예정이던 차량이 운행 불가해졌습니다. 불편을 드려 죄송합니다."
            className="w-full rounded-xl bg-white/[0.04] border border-white/[0.10] px-3 py-2.5 text-[13px] text-white placeholder:text-white/25 outline-none focus:border-[#7C5CFC]/50"
          />
        </div>

        {err && <p className="text-[12px] text-rose-300">{err}</p>}

        <div className="flex gap-2 pt-1">
          <button
            onClick={onClose}
            disabled={busy}
            className="flex-1 px-3 py-2.5 rounded-xl text-[13px] font-semibold border border-white/[0.10] text-white/60 hover:text-white min-h-[44px] disabled:opacity-50"
          >
            닫기
          </button>
          <button
            onClick={() => { void submit(); }}
            disabled={busy || !reason.trim()}
            className="flex-1 px-3 py-2.5 rounded-xl text-[13px] font-bold border border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 min-h-[44px] disabled:opacity-40"
          >
            {busy ? '처리 중…' : '취소 + 전액 환불'}
          </button>
        </div>
      </div>
    </div>
  );
}
