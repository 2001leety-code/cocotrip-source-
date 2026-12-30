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
import { readDid, type Did } from '@/lib/didIt';
import { freeJob, jobOf, runJob, useAct } from '@/lib/jobs';
import { DONE_MS, dayTime } from '@/lib/openedRow';
import { plainTrouble } from '@/lib/plainTrouble';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Calendar, Loader2 } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { usePageMeta } from '@/hooks/usePageMeta';
import { concertVanName } from '@/lib/concertVanAdmin';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { adminErrorText } from '@/lib/adminErrorText';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, HoldButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ShortBookings } from '@/components/short/ShortBookings';
import { NotSure, ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

type Source = 'cocotrip' | 'mood';
type SourceFilter = Source | 'all';
/** pending = pending_bookings(수동·QR 흐름), paypal = bookings(PayPal 직접 결제), mood = mood_bookings. */
type Kind = 'pending' | 'paypal' | 'mood';

export interface BookingItem {
  source: Source;
  kind: Kind;
  id: string;
  bookingRef: string;
  label: string;
  date: string;
  /** null = 원화 금액이 안 적혔다 */
  amountKRW: number | null;
  priceUSD: number | string | null;
  status: string;
  detail: string;
  createdAtMs: number;
  isTest: boolean;
  /** kind === 'pending': 취소는 됐고, 직접 송금했다는 기록이 아직 없다 */
  handRefundOwed?: boolean;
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

// 출처별 라벨 + 색 (DESIGN.md: 코코트립=크림, 무드=핑크. 보라 이름은 control-skin.css 가 크림으로 바꾼다).
const SOURCE_META: Record<Source, { label: string; badgeClass: string }> = {
  cocotrip: { label: '코코트립', badgeClass: 'bg-[#7C5CFC]/18 text-[#B9A4FF] border-[#7C5CFC]/40' },
  mood: { label: '무드', badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-500/40' },
};

// 상태 한글 뱃지 (코코트립 pending_bookings + 무드 confirmed 공통).
const STATUS_META: Record<string, { label: string; className: string }> = {
  AWAITING_VERIFICATION: { label: '입금 대기', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  CONFIRMED: { label: '결제완료', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  confirmed: { label: '확정', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  REFUNDED: { label: '환불완료', className: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
  cancelled: { label: '취소', className: 'bg-white/[0.05] text-white/55 border-white/[0.15]' },
  completed: { label: '이용 끝', className: 'bg-sky-500/15 text-sky-300 border-sky-500/40' },
  CANCELED: { label: '취소', className: 'bg-white/[0.05] text-white/55 border-white/[0.15]' },
};

function statusBadge(status: string) {
  if (!status) return null;
  const s = STATUS_META[status] || { label: status, className: 'bg-white/[0.05] text-white/55 border-white/[0.15]' };
  return <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold border ${s.className}`}>{s.label}</span>;
}

function formatKRW(n: number): string {
  return `₩${(Number(n) || 0).toLocaleString('ko-KR')}`;
}

/** 서버는 원화 금액이 없는 PayPal·무드 예약은 0, 계좌이체 예약은 null 로 준다. 그것을 ₩0 이라고 말하지 않는다 (무료쿠폰 ₩0 은 pending 에만 있다). */
function bookingKRW(b: { kind: string; amountKRW: number | null }): string {
  return b.amountKRW !== null && (Number(b.amountKRW) || b.kind === 'pending') ? formatKRW(b.amountKRW) : '원화 금액 없음';
}

/** 직접 돌려줄 금액을 말하는 한 문장. 금액을 모르면 얼마인지 먼저 찾으라고 한다. */
function sendBack(b: BookingItem): string {
  const usd = formatUSD(b.priceUSD);
  if (b.kind === 'pending' && b.amountKRW === 0) return '받은 금액이 ₩0으로 적혀 있어요. 돌려드릴 돈이 있는지 결제 기록을 먼저 확인해 주세요.';
  const amount = Number(b.amountKRW) ? bookingKRW(b) + (usd ? ` (${usd})` : '') : usd;
  return amount ? `${amount}을 PayPal이나 은행에서 직접 돌려주세요.` : '받은 금액이 안 적혀 있어요. 통장이나 PayPal 기록에서 금액을 먼저 확인하고 직접 돌려주세요.';
}

/** 큰 글씨로 보일 금액과 곁들일 금액. PayPal 은 달러로 받는다. */
function priceOf(b: BookingItem): { main: string; other: string } {
  const usd = formatUSD(b.priceUSD);
  const krw = bookingKRW(b);
  if (b.kind === 'paypal' && usd) return { main: usd, other: krw };
  return Number(b.amountKRW) || !usd ? { main: krw, other: usd || '' } : { main: usd, other: krw };
}

/** partialErrors 의 이름(api/admin-all-bookings.js). */
const SOURCE_WORDS: Record<string, string> = { cocotrip: '계좌이체와 QR 예약', pendingLink: 'PayPal 예약과 이어진 예약', paypal: 'PayPal 예약', mood: '무드 예약' };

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

/** 환불 하나의 이름표. 수동·QR 예약은 결제 화면과 같은 예약이라 같은 이름표를 써서, 한쪽에서 모르는 일을 다른 쪽에서 또 시키지 않는다. */
const refundJob = (b: BookingItem) => `${b.kind === 'pending' ? 'pay' : `book:${b.kind}`}:${b.id}:${b.status}`;

/** 결제완료인데 지금은 환불할 수 없다(연결 예약을 못 읽음, 환불 이력 등). 이런 예약은 새로 읽었어도 환불 잠금을 풀지 않는다. */
const refundShut = (b: BookingItem) => b.kind === 'paypal' && b.status === 'CONFIRMED' && !b.refundable;

/** PayPal 행이 환불 불가일 때 버튼 대신 보여줄 이유. 결제완료가 아니면 상태 뱃지로 충분하다. */
function paypalRefundBlockReason(b: BookingItem): string {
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
  const short = useShortView();
  // 알림에서 온 예약(?focus=번호)은 맨 위에 보인다. 시험 예약 숨기기나 출처 고르기에 걸려도 보인다.
  const focusId = useSearchParams()[0].get('focus') || '';
  const { key: visit } = useLocation();
  const [items, setItems] = useState<BookingItem[] | null>(null);
  const [counts, setCounts] = useState<Counts>({ cocotrip: 0, mood: 0, paypal: 0 });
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

  /** 새로 읽은 목록. 됐는지 몰라 잠가 둔 일은 그 예약을 새로 읽은 뒤에만 푼다(일부만 읽혔으면 빠진 예약은 그대로 잠근다). */
  const reload = useCallback(async () => {
    if (!user) return null;
    setLoading(true);
    setError(null);
    const from = Date.now();
    try {
      const data = await fetchAllBookings(user);
      for (const b of data.items) { if (!refundShut(b)) freeJob(refundJob(b), from); freeJob(`link:${b.kind}:${b.id}`, from); }
      setItems(data.items);
      setCounts(data.counts);
      setPartialErrors(data.partialErrors || null);
      return data.items;
    } catch (e) {
      setError(adminErrorText(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchAllBookings(user)
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        setCounts(data.counts);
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

  const filtered = useMemo(() => {
    let r = items || [];
    if (hideTest) r = r.filter((b) => !b.isTest);
    if (filter !== 'all') r = r.filter((b) => b.source === filter);
    const focused = focusId ? (items || []).find((b) => b.id === focusId || b.bookingRef === focusId) : undefined;
    return focused ? [focused, ...r.filter((b) => b !== focused)] : r;
  }, [items, filter, hideTest, focusId]);
  const isFocused = (b: BookingItem) => Boolean(focusId) && (b.id === focusId || b.bookingRef === focusId);

  const testCount = useMemo(() => (items || []).filter((b) => b.isTest).length, [items]);

  // 게스트 관리 링크 재발송 — 저장된 payerEmail 로만, 현재 버전 링크(기존 링크도 유효).
  //   확인창(ResendLinkConfirmModal) → 요청. 잠금은 화면 전체 하나 — 진행 중엔 모든 행의 재발송이 막힌다.
  const [resendTarget, setResendTarget] = useState<BookingItem | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  // 확인창이 닫히면 초점을 그 행의 재발송 버튼으로 돌려준다(트리거 없이 여므로 Radix 기본 복귀가 없다).
  const resendBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  // 다시 읽는 중이거나 새로 읽지 못했으면 화면의 상태가 옛것일 수 있다. 그동안 돈과 손님 메일이 나가는 단추를 잠근다.
  const hold = loading || Boolean(error && items);
  // 방금 취소·환불을 마친 예약. 새로 읽지 못해 목록에 옛 상태가 남아 있어도 같은 예약을 두 번 환불하지 않는다.
  const [settled, setSettled] = useState<ReadonlyMap<string, 'back' | 'byHand'>>(new Map());
  const resendManageLink = async (b: BookingItem) => {
    if (!user || resendingId !== null) return;
    setResendingId(b.id);
    if (short) {
      const did = await runJob(`link:${b.kind}:${b.id}`, async () => {
        const idToken = await user.getIdToken().catch(() => '');
        if (!idToken) return { ok: false, error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
        return readDid(await fetch('/api/admin-booking-action', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }, body: JSON.stringify({ bookingRef: b.bookingRef, action: 'resend-manage-link' }) }));
      });
      setResendingId(null);
      setResendTarget((now) => (now === b ? null : now));
      if (did && did.ok) { toast.success(`${(did.json?.data as { recipientMasked?: string } | undefined)?.recipientMasked || '저장된 주소'} 로 관리 링크를 보냈습니다`); void reload(); }
      else if (!did || did.unsure) toast.error('링크가 갔는지 답을 못 받았어요. 손님이 두 번 받지 않게 잠가 뒀어요. 1분쯤 뒤 새로고침하면 풀려요.');
      else toast.error(did.error ? did.error : '재발송 실패');
      return;
    }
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

  /** 예약 하나에서 할 수 있는 일(환불, 취소, 링크 재발송)과 막힌 까닭. 긴 목록과 짧게 보기가 함께 쓴다. */
  const rowActions = (b: BookingItem, onPress: () => void = () => {}) => {
    const isPaypal = b.kind === 'paypal';
    const blockReason = isPaypal && !b.refundable ? paypalRefundBlockReason(b) : '';
    const how = settled.get(`${b.kind}:${b.id}`);
    // 직접 보낼 돈이 남았는지는 새로 읽은 기록으로만 말한다. 보냈다고 적은 뒤에도 또 보내라고 하면 두 번 나간다.
    if (b.handRefundOwed && jobOf(refundJob(b))?.state === 'done') return <span className="text-[13px] font-semibold text-amber-200">방금 직접 송금했다고 적었어요. 목록을 새로 읽으면 상태가 바뀌어요.</span>;
    if (b.handRefundOwed && jobOf(refundJob(b))) return <span role="alert" className="text-[13px] font-semibold leading-5 text-amber-200">직접 송금했다고 적혔는지 답을 못 받았어요. 다시 보내지 말고 이체 내역부터 봐 주세요.</span>;
    if (b.handRefundOwed) return <span role="alert" className="text-[13px] font-semibold leading-5 text-amber-200">취소만 됐고, 직접 송금했다는 기록이 아직 없어요. 이체 내역부터 봐 주세요. 보내셨으면 결제 화면의 취소 갈래에서 "직접 송금했어요"를 눌러 주세요.</span>;
    if (how && b.status === 'CONFIRMED') {
      return <span role={how === 'byHand' ? 'alert' : undefined} className="text-[13px] font-semibold text-amber-200">{how === 'byHand' ? '취소만 됐고 돈은 사이트가 보내지 않았어요. 목록이 아직 옛것이라 이미 보내셨을 수 있어요. 이체 내역과 결제 화면의 취소 갈래부터 보시고, 안 보내셨으면 직접 돌려주세요.' : '방금 취소와 환불을 마쳤어요. 목록을 새로 읽으면 상태가 바뀌어요.'}</span>;
    }
    return (
      <>
        {hold && b.status === 'CONFIRMED' && <span className="text-[13px] text-amber-200">{loading ? '새로 읽는 중이라 잠시 잠갔어요.' : '새로 읽지 못해 잠갔어요. 위의 새로고침을 눌러 주세요.'}</span>}
        {/* 배차 실패 취소 — 수동·QR 흐름(pending) 결제완료 건에만. 무드는 별도 정산 체계라 제외. */}
        {b.kind === 'pending' && b.status === 'CONFIRMED' && (
          <button
            onClick={() => { onPress(); setCancelTarget(b); }}
            disabled={hold}
            className={short ? 'cg-button is-minor' : 'px-3.5 rounded-lg text-[13px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-colors min-h-[44px] disabled:opacity-50'}
          >
            {short ? '차를 못 구해 취소' : '배차실패 취소'}
          </button>
        )}
        {/* PayPal 직접 결제 — 환불 가능할 때만 버튼, 아니면 이유. */}
        {isPaypal && b.refundable && (
          <button
            onClick={() => { onPress(); setCancelTarget(b); }}
            disabled={hold}
            className={short ? 'cg-button is-minor' : 'px-3.5 rounded-lg text-[13px] font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-colors min-h-[44px] disabled:opacity-50'}
          >
            {short ? '취소하고 전액 환불' : '취소 + 전액 환불'}
          </button>
        )}
        {blockReason && <span className="text-xs text-slate-400">{blockReason}</span>}
        {/* 게스트 예약 — 관리 링크 재발송. pending = 날짜 변경 뒤 새 링크 메일 실패(또는 삭제 실패), 또는 첫 결제 뒤 PayPal 주소로 따로 보내는 링크가 아직 안 감(2026-12-11). */}
        {b.guestManaged && b.status === 'CONFIRMED' && (
          <>
            {short && b.manageLinkResentAt && <span className="text-[13px] text-slate-300">링크를 마지막으로 다시 보낸 때: {dayTime(b.manageLinkResentAt).replace('\n', ' ')}</span>}
            {b.manageLinkPending && (
              <span className="inline-block px-2 py-0.5 rounded-md text-xs font-semibold border bg-amber-500/15 text-amber-300 border-amber-500/40">
                링크 전달 확인 필요
              </span>
            )}
            <button
              ref={(el) => { if (el) resendBtnRefs.current.set(b.id, el); else resendBtnRefs.current.delete(b.id); }}
              onClick={() => { if (hold) return; onPress(); setResendTarget(b); }}
              disabled={resendingId !== null}
              aria-disabled={hold}
              className={short ? 'cg-button aria-disabled:opacity-50' : 'px-3.5 rounded-lg text-[13px] font-semibold border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors min-h-[44px] disabled:opacity-50 aria-disabled:opacity-50'}
            >
              {resendingId === b.id ? '보내는 중…' : '관리 링크 재발송'}
            </button>
          </>
        )}
      </>
    );
  };

  return (
    <div className={`min-h-screen bg-[#111318] text-slate-100 ${short ? 'cs' : ''}`}>
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
      <AdminPageHeader title="모든 예약" detail="코코트립과 MOOD" onRefresh={reload} refreshing={loading} />

      {short && (
        <main className="cs-main">
          {partialErrors && <ShortWarn>못 읽은 예약이 있어요: {Object.keys(partialErrors).map((key) => SOURCE_WORDS[key] || key).join(', ')}</ShortWarn>}
          {error && <ShortWarn>{items ? `새로 읽지 못했어요. 앞서 읽은 것을 보여 드려요. ${error}` : error}</ShortWarn>}
          {!items ? <div className="cs-empty">{error ? '위의 새로고침을 눌러 다시 읽어 주세요.' : '예약을 읽는 중이에요.'}</div> : (
            <ShortBookings items={filtered} partial={Boolean(partialErrors)} listKey={`${filter}:${hideTest}`} focus={focusId ? { id: focusId, visit } : undefined} priceOf={priceOf} statusOf={(status) => (STATUS_META[status] ? STATUS_META[status].label : status)} actionsOf={rowActions}
              bar={(
                <div className="cs-bar border-t border-white/[0.09]">
                  <select aria-label="어디서 온 예약" className="cs-pickbox" value={filter} onChange={(event) => setFilter(event.target.value as SourceFilter)}>
                    <option value="all">코코트립과 무드</option><option value="cocotrip">코코트립만</option><option value="mood">무드만</option>
                  </select>
                  {testCount > 0 && <button type="button" className="cs-note" aria-pressed={!hideTest} onClick={() => setHideTest((v) => !v)}>{hideTest ? `시험 예약 ${testCount}건 뺌` : '시험 예약도 보는 중'}</button>}
                </div>
              )} />
          )}
        </main>
      )}

      {!short && <div className="max-w-5xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* 필터 + 테스트 토글 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {([
              { key: 'all', label: `전체 ${items ? items.length : '…'}` },
              { key: 'cocotrip', label: `코코트립 ${items ? counts.cocotrip : '…'}` },
              { key: 'mood', label: `MOOD ${items ? counts.mood : '…'}` },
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

        {/* 알림이나 결정할 일에서 누른 예약이 목록(출처마다 최근 200건)에 없다. 말하지 않으면 맨 위의 다른 예약을 그것으로 안다. */}
        {focusId && items && !error && !filtered.some(isFocused) && (
          <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2.5 text-[13px] leading-5 text-amber-100">
            누르신 예약 {focusId}을 목록에서 못 찾았습니다. 아래는 다른 예약입니다.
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
              return (
                <article
                  key={`${b.kind}:${b.id}`}
                  className={`bg-white/[0.03] border rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4 ${isFocused(b) ? 'border-[#B668FC]/60' : 'border-white/[0.08]'}`}
                >
                  {/* 출처 뱃지 + 라벨 */}
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className={`shrink-0 inline-block px-2 py-1 rounded-md text-xs font-bold border ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                    {isPaypal && (
                      <span className="shrink-0 inline-block px-2 py-1 rounded-md text-xs font-bold border bg-sky-500/15 text-sky-300 border-sky-500/40">
                        PayPal
                      </span>
                    )}
                    <div className="min-w-0">
                      {isFocused(b) && <p className="mb-1 text-xs font-semibold text-[#D9A8FF]">방금 누른 예약</p>}
                      <p className="break-words text-[15px] font-semibold leading-snug text-white">
                        {concertVanName(b.label) || b.label}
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
                    {statusBadge(b.status)}
                    {rowActions(b)}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>}

      {cancelTarget && (
        <DispatchCancelModal
          key={`${cancelTarget.kind}:${cancelTarget.id}`}
          short={short}
          booking={cancelTarget}
          onClose={() => setCancelTarget((now) => (now === cancelTarget ? null : now))}
          fresh={items?.find((b) => b.kind === cancelTarget.kind && b.id === cancelTarget.id)}
          onDone={(how) => {
            setSettled((now) => new Map(now).set(`${cancelTarget.kind}:${cancelTarget.id}`, how));
            void reload();
          }}
          onCheck={() => reload().then((list) => Boolean(list && list.some((b) => b.kind === cancelTarget.kind && b.id === cancelTarget.id && !refundShut(b))))}
          getIdToken={() => user!.getIdToken()}
        />
      )}

      {resendTarget && short && (
        <Sheet title="관리 링크 다시 보내기" onClose={() => { if (resendingId === null) setResendTarget(null); }}>
          <h2 className="cs-ask">관리 링크를 다시 보낼까요?</h2>
          <p className="cg-why mt-1">{resendTarget.label}, {resendTarget.bookingRef}</p>
          <div className="cs-warns"><p>누르면 예약에 저장된 결제자 이메일로만 바로 나가요. 보낸 주소는 가려서 알려 드려요.</p><p>이전 메일의 링크도 계속 쓸 수 있어요.</p></div>
          <div className="cs-acts">
            <button type="button" className="cg-button" disabled={resendingId !== null} onClick={() => setResendTarget(null)}>아니요</button>
            <GoButton className="flex-[1.7]" busy={resendingId !== null} onClick={() => { void resendManageLink(resendTarget); }}>네, 보내기</GoButton>
          </div>
        </Sheet>
      )}
      {resendTarget && !short && (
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
          <AlertDialogDescription className="text-xs text-slate-400">{booking.label} · {booking.bookingRef}</AlertDialogDescription>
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
  booking, fresh, onClose, onDone, onCheck, getIdToken, short,
}: {
  short: boolean;
  booking: BookingItem;
  /** 지금 목록에 있는 그 예약 */
  fresh?: BookingItem;
  onClose: () => void;
  /** 취소와 환불이 됐다(byHand = 취소만 됐고 돈은 직접). 창은 닫지 않는다. */
  onDone: (how: 'back' | 'byHand') => void;
  /** 목록을 새로 읽는다 */
  onCheck: () => Promise<boolean>;
  getIdToken: () => Promise<string>;
}) {
  // 2026-10-23: PayPal 직접 결제 예약은 같은 모달로 refund-booking(전액 환불)을 보낸다.
  const isPaypal = booking.kind === 'paypal';
  const categoryOptions = isPaypal ? REFUND_CATEGORY_OPTIONS : CANCEL_CATEGORY_OPTIONS;
  const [category, setCategory] = useState<CancelCategory>(isPaypal ? 'customer_request' : 'no_vehicle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usd = formatUSD(booking.priceUSD);
  /** 짧게 보기: 도장을 보인 뒤 닫는다. 직접 돌려줄 돈이 남았으면(byHand) 태윤 님이 닫을 때까지 둔다. */
  const [stamped, setStamped] = useState<'' | 'done' | 'byHand'>('');
  const job = refundJob(booking);
  const act = useAct(job, true);
  const shut = fresh && refundShut(fresh) ? paypalRefundBlockReason(fresh) : '';
  const moved = !stamped && !act.busy && (act.finished || (fresh !== undefined && (fresh.status !== booking.status || Boolean(shut))));
  useEffect(() => {
    if (stamped !== 'done') return;
    const timer = window.setTimeout(onClose, DONE_MS);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamped]);

  const ask = async (): Promise<Did> => {
    const idToken = await getIdToken().catch(() => '');
    if (!idToken) return { ok: false, error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
    return readDid(await fetch('/api/admin-booking-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ bookingRef: booking.bookingRef, action: isPaypal ? 'refund-booking' : 'dispatch-cancel', cancelCategory: category, reason: reason.trim() }),
    }));
  };
  const submitShort = async () => {
    if (!reason.trim()) return;
    let byHand = false;
    const did = await act.run(async () => { const result = await ask(); byHand = result.ok && (result.json?.data as { refundSource?: string } | undefined)?.refundSource === 'manual-pending'; return byHand ? { ...result, keep: booking.amountKRW === null ? undefined : booking.amountKRW } : result; });
    if (!did || !did.ok) return;
    setStamped(byHand ? 'byHand' : 'done');
    onDone(byHand ? 'byHand' : 'back');
  };

  const submit = async () => {
    if (!reason.trim()) { setErr('사유를 입력해주세요 (고객에게 그대로 전달됩니다)'); return; }
    setBusy(true);
    setErr(null);
    try {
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
      const byHand = json?.data?.refundSource === 'manual-pending';
      onDone(byHand ? 'byHand' : 'back');
      onClose();
      // 이어지는 목록 읽기가 실패해도 놓치지 않게, 닫아야 사라지는 창으로 말한다.
      if (byHand) alert(`취소와 손님 메일만 됐습니다. 돈은 아직 나가지 않았습니다.\n\n${booking.bookingRef}: ${sendBack(booking)} 보낸 뒤 결제 화면에서 "직접 송금했어요"를 눌러 주세요.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '오류');
    } finally {
      setBusy(false);
    }
  };

  if (short) {
    return (
      <Sheet title="취소와 전액 환불" onClose={() => { if (!act.busy) onClose(); }}>
        <div className={`cs-paper !mt-0 ${stamped ? 'is-done' : ''}`}>
          <p className="cs-big">{isPaypal && usd ? <>{usd}<small>{bookingKRW(booking)}</small></> : bookingKRW(booking)}</p>
          <p className="cs-tag mt-1">{concertVanName(booking.label) || booking.label}, {booking.date}</p>
          {booking.detail && <p className="cs-tag">{booking.detail}</p>}
          <p className="cs-tag">{booking.bookingRef}</p>
          {stamped && <Stamp text={stamped === 'byHand' ? '취소만 함' : '취소, 전액 환불'} tone="back" />}
        </div>
        {stamped === 'byHand' && <div role="alert" className="cs-warns"><p>돈은 아직 안 나갔어요. 취소와 손님 메일만 됐어요.</p><p>{sendBack(booking)} 이미 보내셨으면 결제 화면의 취소 갈래에서 "직접 송금했어요"를 눌러 주세요.</p></div>}
        <div className="cs-warns">
          {isPaypal ? <p>PayPal로 전액이 돌아가요. 아래 이유는 손님께 전달돼요.</p>
            : <p>우리 쪽 사정으로 취소하는 것이라 취소 정책과 상관없이 전액 환불돼요. 아래 이유는 손님 메일에 그대로 실려요. 결제 번호가 없는 예약은 취소와 메일만 되고, 돈은 직접 돌려주셔야 해요.</p>}
        </div>
        <div className="cs-choice" role="group" aria-label="이유의 종류">
          {categoryOptions.map((opt) => <button key={opt.key} type="button" aria-pressed={category === opt.key} disabled={act.busy || act.unsure || Boolean(stamped)} onClick={() => setCategory(opt.key)}>{opt.label}</button>)}
        </div>
        <label className="cs-input">손님께 전할 이유 (꼭 적어 주세요)<textarea value={reason} disabled={act.busy || act.unsure || Boolean(stamped)} rows={3} onChange={(e) => setReason(e.target.value)} placeholder="예: 폭설로 차가 갈 수 없게 됐습니다. 불편을 드려 죄송합니다." /></label>
        {moved && <div role="alert" className="cs-warns"><p>{shut ? `지금은 환불할 수 없어요. ${shut}` : act.finished ? '방금 처리한 예약이에요. 목록이 새 상태로 바뀌기를 기다려요.' : '그사이 이 예약의 상태가 바뀌었어요.'}</p><p>닫고 목록에서 지금 상태를 봐 주세요.</p></div>}
        {!moved && act.unsure && <NotSure job={job} onCheck={onCheck}>됐는지 답을 못 받았어요. 두 번 돌려주지 않게 잠가 뒀어요. 이 예약의 상태를 먼저 봐 주세요.</NotSure>}
        {act.error && <div role="alert" className="cs-warns"><p>안 됐어요. {plainTrouble(act.error)}</p></div>}
        <div className="cs-acts">
          <button type="button" className="cg-button" disabled={act.busy} onClick={onClose}>{stamped ? '닫기' : '그만두기'}</button>
          {!stamped && !moved && !act.unsure && <HoldButton busy={act.busy} busyText="돌려주는 중" disabled={!reason.trim()} onDone={() => { void submitShort(); }}>꾹 눌러 전액 환불</HoldButton>}
        </div>
      </Sheet>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }}>
      <div className="w-full max-w-md rounded-2xl border border-white/[0.10] p-4 sm:p-5 space-y-3.5" style={{ background: '#0c1220' }}>
        <div>
          <h2 className="text-white font-bold text-[15px]">{isPaypal ? '취소 + 전액 환불 (PayPal)' : '배차 실패 취소'}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {booking.label} · {booking.bookingRef} · {isPaypal && usd ? `${usd} (${bookingKRW(booking)})` : bookingKRW(booking)}
          </p>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] text-amber-200">
          {isPaypal ? (
            <>PayPal 결제 <b>전액 환불</b> · 사유는 <b>고객에게 전달</b>됩니다.</>
          ) : (
            <>
              우리 쪽 사정으로 인한 취소이므로 <b>취소정책과 무관하게 전액 환불</b>됩니다.
              입력한 사유는 <b>고객 이메일에 그대로</b> 실립니다.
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
