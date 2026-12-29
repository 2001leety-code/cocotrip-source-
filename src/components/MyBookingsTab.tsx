// MyBookingsTab — MyPage의 "My Bookings" 탭 콘텐츠 · i18n
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Package, Clock, XCircle, Edit, Check, X, Star, ExternalLink, Download, MessageCircle } from 'lucide-react';
import { getWizardI18n } from '@/components/charter/wizard-i18n';
import { ReviewSubmitModal } from '@/components/ReviewSubmitModal';
import { BookingStatusTimeline } from '@/components/BookingStatusTimeline';
import { useAuth } from '@/hooks/useAuth';
import { needsEmailConnection, requestEmailConnection } from '@/lib/connectEmail';
import { bookingPlace, bookingService, bookingVehicle } from '@/lib/bookingTravelLabel';
import type { Language } from '@/i18n';
import { prettyProductLabel } from '@/lib/productLabel';
import { isMeetingPointProduct, meetingPointFor } from '@/lib/meetingPoint';
import { translations } from '@/i18n';
import { authFetch, authDownload } from '@/lib/authFetch';
import { toast } from 'sonner';
import { BookingDateChangeModal } from '@/components/BookingDateChangeModal';
import { bookingDisplayTime } from '@/lib/bookingDisplayTime';
import { refundAmountText } from '@/lib/refundAmount.js';
import { atDeadline, useDeadlineClock, useRefreshOnReturn, withDeadline } from '@/lib/bookingDeadline';
import { MESSAGE_BUTTON } from '@/pages/bookingChatCopy';
import '@/styles/cream-booking-manage.css';

interface Booking {
  id: string;
  bookingRef: string;
  status: 'CONFIRMED' | 'CANCELED' | 'MODIFIED' | 'COMPLETED' | string;
  productType: string;
  /** 손님이 동의한 다른 길의 이름(DMZ 투어에서 오두산이 쉬는 날). 옛 응답엔 없음. */
  routeLabels?: Record<Language, string> | null;
  tourDate: string;
  /** 손님이 보는 픽업 시각(HH:MM KST, 없으면 ''). */
  displayPickupTime?: string;
  /** AI 플래너 예약에서 해당 플랜 상세로 바로 가기 위한 값 (없으면 목록으로 폴백). */
  planId?: string | null;
  pickupLocation: string;
  dropoffLocation: string;
  paxCount: number;
  vehicleType: string;
  amountKRW: number;
  amountUSD: string;
  /** 실제로 받은 달러. 전액 환불은 이 금액이 돌아간다. 옛 응답엔 없음. */
  paidUSD?: number;
  createdAt: unknown;
  canceledAt: unknown;
  refundedAmount: number;
  /** 돌아간 달러. 0·없음 = 원화만 보인다(옛 응답엔 없음). */
  refundedUSD?: number;
  /** PayPal 이 아직 처리 중 — "환불됨"으로 보이지 않는다. 옛 응답엔 없음. */
  refundPending?: boolean;
  seatPending?: boolean;
  /** 보기 전용 화면(/booking/view)의 토큰. 있으면 PDF 받기 대신 그 화면을 연다(서버 스위치 booking_link_enabled). */
  viewToken?: string;
  /** 예약 손님 메신저가 열려 있을 때만(서버 스위치 guest_messenger_enabled). */
  chat?: { unread: boolean };
  /** 일부만 돌려드린 예약. 옛 응답엔 없음. */
  refundPartial?: boolean;
  /** 취소·전액 환불됐거나 환불을 확인하는 중 — 바우처 단추와 진행 단계를 보이지 않는다. */
  closed?: boolean;
  canRefund: boolean;
  canModify: boolean;
  /** false = 날짜는 온라인으로 못 옮긴다(좌석 기록 없음) — 문의 안내. 옛 응답엔 없음 = 단추. */
  canChangeDate?: boolean;
  /** 기한 안인데 여기서 취소할 수 없는 예약 → 문의 안내. */
  contactNote?: '' | 'contact';
  windowClosesInMs?: number | null;
  closesAt?: number | null;
  refundPercent: number;
  hoursUntilTour: number | null;
  // 2026-05-04: charter_custom_estimate booking — 사후 정산 대기 표식
  requiresReconciliation?: boolean;
  /** 2026-12-16: 회원 cart 주문 자식 — 보기 전용(취소·변경·바우처 버튼 없음). */
  cartReadOnly?: boolean;
  airport?: {
    terminal?: 'T1' | 'T2';
    flightNumber?: string;
    luggage?: { small?: number; medium?: number; large?: number };
  };
}

/** 보기 전용 화면을 여는 단추 — 메일의 버튼과 같은 이름(api/_send-email.js viewCta). en.json 은 첫 화면이 받는 파일이라 여기 둔다. */
const VIEW_BUTTON: Record<Language, string> = { en: 'View my booking', ko: '내 예약 보기', ja: '予約を見る', zh: '查看我的预订' };

/** 예약 이름 + 동의한 다른 길. */
const bookingName = (b: Pick<Booking, 'productType' | 'routeLabels'>, language: Language) =>
  [bookingService(b.productType, language, prettyProductLabel(b.productType, language)), b.routeLabels?.[language]].filter(Boolean).join(' · ');

type BookingLoadResult = { bookings: Booking[]; error: string | null };

async function requestBookings(tier: string): Promise<BookingLoadResult> {
  try {
    // PR #418 IDOR fix: Authorization Bearer + verified email server-side.
    // body/query userEmail 더 이상 안 보냄.
    const qs = new URLSearchParams({ tier }).toString();
    const requestedAt = Date.now();
    const res = await authFetch(`/api/my-bookings?${qs}`);
    const json = await res.json();
    if (json.ok) return { bookings: ((json.data.bookings || []) as Booking[]).map((b) => withDeadline(b, requestedAt)), error: null };
    return { bookings: [], error: json.error || 'Failed to load bookings' };
  } catch (err) {
    return { bookings: [], error: err instanceof Error ? err.message : 'Network error' };
  }
}


function airportSummary(airport: Booking['airport'] | undefined, luggageLabel: string): string | null {
  if (!airport) return null;
  const lug = airport.luggage || {};
  const total = (lug.small ?? 0) + (lug.medium ?? 0) + (lug.large ?? 0);
  const parts: string[] = [];
  if (airport.terminal) parts.push(`✈ ${airport.terminal}`);
  if (airport.flightNumber) parts.push(airport.flightNumber);
  if (total > 0) parts.push(`${luggageLabel} ${total}`);
  return parts.length ? parts.join(' · ') : null;
}

interface Props {
  userEmail: string;
  tier?: string;
  language?: 'ko' | 'en' | 'ja' | 'zh';
}

export function MyBookingsTab({ userEmail, tier = 'Bronze', language = 'en' }: Props) {
  const i18n = getWizardI18n(language);
  const { user } = useAuth();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [modifyTarget, setModifyTarget] = useState<Booking | null>(null);
  const [dateChangeTarget, setDateChangeTarget] = useState<Booking | null>(null);
  // 날짜 변경 모달이 닫힌 뒤 초점 복귀 대상 — 그 예약 카드의 "수정" 버튼(ModifyModal 은 그때 이미 닫혀 있다).
  const cardModifyBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  // 저장·다시 불러오기 뒤에는 목록이 로딩 화면으로 바뀌었다 돌아온다 → 복귀할 예약 ID 를 들고 있다가
  // 로딩이 끝나 카드가 다시 그려진 뒤 그 카드의 "수정" 버튼(없으면 목록 컨테이너)에 초점을 준다.
  const pendingFocusIdRef = useRef<string | null>(null);
  const listRootRef = useRef<HTMLDivElement>(null);
  const [reviewTarget, setReviewTarget] = useState<Booking | null>(null);
  // 2026-05-04 P0 fix: 예약 카드 클릭 시 상세 모달 표시. 이전엔 카드 클릭 시 아무 동작도 없어
  // 사용자가 PNR/세부 정보를 볼 수 없었음 (사용자 신고: "들어가볼 수도 없음").
  const [detailTarget, setDetailTarget] = useState<Booking | null>(null);
  const [reviewedBookingIds, setReviewedBookingIds] = useState<Set<string>>(new Set());
  const [automaticRequest, setAutomaticRequest] = useState(() => (
    userEmail ? { userEmail, tier } : null
  ));
  const [previousAutomaticQuery, setPreviousAutomaticQuery] = useState(() => ({ userEmail, tier }));

  // email은 서버가 토큰에서 검증하며 요청 본문에는 실리지 않는다. 다만 실제 로그인
  // 계정 또는 등급이 바뀌면 기존 effect와 같이 새 목록을 로딩 상태로 전환한다.
  if (userEmail !== previousAutomaticQuery.userEmail || tier !== previousAutomaticQuery.tier) {
    setPreviousAutomaticQuery({ userEmail, tier });
    if (userEmail) {
      setAutomaticRequest({ userEmail, tier });
      setLoading(true);
      setError(null);
    } else {
      // 로그인 해제는 화면 내용을 바꾸지 않던 기존 동작을 유지하되, 이전 계정의
      // 진행 중 자동 조회는 취소해 이후 응답이 state에 닿지 않게 한다.
      setAutomaticRequest(null);
    }
  }

  // 조회가 겹치면 마지막에 시작한 것만 반영한다(늦게 온 옛 목록이 새 목록을 덮지 않게).
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    loadSeq.current += 1;
    setLoading(true);
    setError(null);
    const result = await requestBookings(tier);
    if (result.error) setError(result.error);
    else setBookings(result.bookings);
    setLoading(false);
  }, [tier]);

  /** 로딩 화면 없이 목록만 새로 — 실패하면 지금 화면을 그대로 둔다(취소·변경은 서버가 다시 확인한다). */
  const refreshQuietly = useCallback(async () => {
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    const result = await requestBookings(tier);
    if (!result.error && loadSeq.current === seq) setBookings(result.bookings);
  }, [tier]);
  useRefreshOnReturn(() => { if (userEmail && !loading) void refreshQuietly(); });

  useEffect(() => {
    if (loading) return;
    const id = pendingFocusIdRef.current;
    if (!id) return;
    pendingFocusIdRef.current = null;
    const target = cardModifyBtnRefs.current.get(id) || listRootRef.current;
    if (target) target.focus();
  }, [loading]);

  useEffect(() => {
    if (!automaticRequest) return;
    let cancelled = false;
    loadSeq.current += 1;
    void requestBookings(automaticRequest.tier).then((result) => {
      if (cancelled) return;
      if (result.error) setError(result.error);
      else setBookings(result.bookings);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [automaticRequest]);

  // 2026-07-17: 브라우저 기본 prompt/confirm → 인앱 취소 확인 모달.
  //   게이트 의미는 동일 — 명시적 확인 버튼을 눌러야만 /api/cancelBooking(실환불) 호출.
  //   금액·payload·API 무변경 (표시/확인 UI만 교체).
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  // 기한이 지나는 순간 단추·환불 약속을 닫는다(열어 둔 화면·열어 둔 확인 창 모두).
  const now = useDeadlineClock(bookings.map((b) => b.closesAt));
  /** 열어 둔 창도 목록의 최신 예약으로 그린다(기한이 지났거나 다른 기기에서 바뀐 것 반영). */
  const live = (target: Booking): Booking => atDeadline(bookings.find((b) => b.id === target.id) || target, now);
  const refundClosedText = i18n.mbDetailRefundClosed || 'Refund window has passed. See terms for our policy.';

  const handleCancel = (b: Booking) => {
    setCancelReason('');
    setCancelTarget(b);
    void refreshQuietly(); // 환불을 약속하는 순간의 최신 상태로
  };

  const confirmCancel = async () => {
    const b = cancelTarget;
    if (!b) return;
    setCancelTarget(null);
    setCancelingId(b.id);
    try {
      // PR #418 IDOR fix: Authorization Bearer.
      const res = await authFetch('/api/cancelBooking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingID: b.id, tourDate: b.tourDate, reason: cancelReason.trim(), tier }),
      });
      const json = await res.json();
      if (json.ok) await load();
      else if (res.status === 202) {
        // 환불을 요청했고 결과를 확인하는 중 — 실패가 아니다. 다시 누르지 않게 최신 상태(처리 중)를 보여 준다.
        toast(translations[language].bookingManage.bmResultPending);
        await load();
      } else {
        toast.error(json.code === 'NO_REFUND' ? refundClosedText
          : json.code === 'REFUND_DELAYED' ? translations[language].bookingManage.bmRefundDelayedNote
          : json.code === 'BOOKING_CHANGED' ? translations[language].bookingDateChange.bdcErrChanged : json.error || 'Error');
        if (res.status === 409) await load(); // 서버가 거절한 까닭(기한 지남·이미 처리됨)에 맞는 최신 상태
      }
    } finally {
      setCancelingId(null);
      setCancelReason('');
    }
  };

  // 이메일 없는 회원(전화 가입 등)은 이메일 기준 예약 조회가 안 된다 → 빈 목록·무한 로딩 대신 구글 계정 연결 안내.
  if (needsEmailConnection(user)) {
    const ce = translations[language].connectEmail;
    return (
      <div role="region" aria-label={ce.region} className="flex flex-col items-center justify-center py-16 text-white/55 text-center customer-bookings-root customer-bookings-connect-email">
        <Package size={36} className="mb-3 opacity-30" aria-hidden />
        <p className="text-sm">{ce.body}</p>
        <button type="button" onClick={requestEmailConnection} className="ec-btn ec-btn-primary ec-btn-sm min-h-[44px] mt-4">
          {ce.connect}
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12 customer-bookings-root customer-bookings-loading">
        <div className="w-6 h-6 border-2 border-[#7C5CFC] border-t-transparent animate-spin rounded-full" />
      </div>
    );
  }

  if (error) {
    return <div ref={listRootRef} tabIndex={-1} className="p-4 text-red-400 text-sm focus:outline-none customer-bookings-root customer-bookings-error">⚠ {error}</div>;
  }

  if (bookings.length === 0) {
    return (
      <div ref={listRootRef} tabIndex={-1} className="flex flex-col items-center justify-center py-16 text-white/55 focus:outline-none customer-bookings-root customer-bookings-empty">
        <Package size={36} className="mb-3 opacity-30" />
        <p className="text-sm">{i18n.mbEmpty}</p>
        <p className="text-xs mt-1 text-white/15 customer-bookings-empty-helper">{i18n.mbEmptySub}</p>
      </div>
    );
  }

  return (
    <div ref={listRootRef} tabIndex={-1} className="space-y-3 focus:outline-none customer-bookings-root">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-white font-bold text-lg customer-bookings-title">{i18n.mbHeader}</h3>
        {/* 🔴 2026-07-30: 이 숫자는 **현재 계정 이메일로 조회된 예약** 개수다.
            위 통계의 "누적 예약"(원장값)과 다를 수 있어, 설명 없이 두면
            손님이 "예약이 사라졌다" 고 읽는다. 무엇을 세는지 붙여 준다. */}
        <span className="text-white/55 text-sm">
          {bookings.length}
          <span className="text-white/35 text-[11px] ml-1">{i18n.mbCountNote || 'shown'}</span>
        </span>
      </div>
      {bookings.map((b) => atDeadline(b, now)).map(b => (
        <div
          key={b.id}
          role="button"
          tabIndex={0}
          onClick={() => setDetailTarget(b)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailTarget(b); } }}
          className="p-4 rounded-xl bg-white/[0.03] border border-white/5 hover:border-[#7C5CFC]/20 transition-all cursor-pointer focus:outline-none focus:border-[#7C5CFC]/50 customer-booking-card"
        >
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <StatusBadge status={b.status} partial={b.refundPartial} pending={b.refundPending || b.seatPending} i18n={i18n} copy={translations[language].bookingManage} />
                <span className="text-[11px] text-white/55 font-mono">{b.bookingRef}</span>
              </div>
              <p className="text-white text-sm font-medium customer-booking-card-title">{bookingName(b, language)}</p>
              <p className="text-white/50 text-xs mt-0.5 customer-booking-card-meta">
                {[b.tourDate, bookingDisplayTime(b.displayPickupTime)].filter(Boolean).join(' ')} · {b.paxCount}{i18n.maxUnit} · {bookingVehicle(b.vehicleType, language)}
              </p>
              {/* 2026-05-03: AI 플래너는 디지털 상품 — 환불 불가 명시 (사용자 혼동 방지) */}
              {(b.productType || '').toString().startsWith('ai-planner') && (
                <p className="text-amber-300/70 text-[10px] mt-1 italic">
                  {i18n.mbDigitalNoRefund || 'Digital product · non-refundable'}
                </p>
              )}
              {/* 2026-05-04: charter_custom_estimate booking — 추정가 정산 대기 배지 */}
              {b.requiresReconciliation && (
                <p className="text-amber-300/70 text-[10px] mt-1 italic">
                  ⚠ {translations[language].mypage.estimateBadge || translations.en.mypage.estimateBadge}
                </p>
              )}
              {airportSummary(b.airport, i18n.mbDetailLuggage || 'Luggage') && (
                <p className="text-[#B668FC]/80 text-[11px] mt-0.5">{airportSummary(b.airport, i18n.mbDetailLuggage || 'Luggage')}</p>
              )}
              {/* 🔴 2026-07-28: 남은 시간 문구 조건 정정.
                  이전에는 CONFIRMED 이기만 하면 찍어서 (1) 지난 예약이 "0.0시간 후" 로 보이고
                  (2) 날짜가 없는 디지털 상품(AI 플래너)도 카운트다운이 붙었다.
                  → 미래 일정에만 카운트다운, 지난 일정은 "지난 일정" 라벨. */}
              {b.status === 'CONFIRMED' && b.tourDate && b.hoursUntilTour != null && b.hoursUntilTour <= 0 && (
                <p className="text-white/40 text-[11px] mt-1.5 flex items-center gap-1">
                  <Clock size={10} />
                  {i18n.mbPastTour || '지난 일정'}
                </p>
              )}
              {b.status === 'CONFIRMED' && b.tourDate && b.hoursUntilTour != null && b.hoursUntilTour > 0 && (
                <p className="text-white/55 text-[11px] mt-1.5 flex items-center gap-1">
                  <Clock size={10} />
                  {b.hoursUntilTour >= 24 ? i18n.mbDaysAway(Math.round(b.hoursUntilTour / 24)) : i18n.mbHoursAway(b.hoursUntilTour)}
                  {b.canRefund && <span className="text-emerald-400/70 ml-1">{i18n.mbRefundBadge(b.refundPercent)}</span>}
                </p>
              )}
              {['CANCELED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(b.status) && (b.refundPending || b.refundedAmount > 0) && (
                <p className="text-white/55 text-[11px] mt-1.5">
                  {b.refundPending ? translations[language].bookingManage.bmRefundProcessing : `${i18n.mbRefundedAmount} ${refundAmountText(b.refundedUSD, b.refundedAmount, language)}`}
                </p>
              )}
              {b.status === 'REFUND_FAILED' && (
                <p className="text-red-300 text-[11px] mt-1.5">{translations[language].bookingManage.bmRefundDelayedNote}</p>
              )}
            </div>
            <div className="shrink-0 text-right">
              <p className="text-white font-bold text-sm customer-booking-card-title">${b.amountUSD}</p>
              <p className="text-white/55 text-[10px] customer-booking-card-meta">₩{b.amountKRW.toLocaleString('ko-KR')}</p>
            </div>
          </div>

          {b.status === 'CONFIRMED' && !b.cartReadOnly && (
            <div className="flex gap-2 mt-3 items-center flex-wrap" onClick={(e) => e.stopPropagation()}>
              {b.canModify && (
                <button
                  type="button"
                  ref={(el) => { if (el) cardModifyBtnRefs.current.set(b.id, el); else cardModifyBtnRefs.current.delete(b.id); }}
                  onClick={(e) => { e.stopPropagation(); setModifyTarget(b); }}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/10 text-white/60 text-[11px] hover:bg-white/5 customer-booking-action"
                >
                  <Edit size={12} /> {i18n.mbModifyBtn}
                </button>
              )}
              {b.canRefund && (
                <button
                  type="button"
                  disabled={cancelingId === b.id}
                  onClick={(e) => { e.stopPropagation(); handleCancel(b); }}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/25 text-red-300 text-[11px] hover:bg-red-500/10 disabled:opacity-40 customer-booking-action"
                >
                  {cancelingId === b.id ? i18n.mbProcessing : <><XCircle size={12} /> {i18n.mbCancelBtn}</>}
                </button>
              )}

              {/* 2026-05-03 P1 fix: AI 플래너 booking은 환불 X — 대신 /my-plans 링크 노출.
                  사용자 신고: "어떤 예약 했는지 들어가볼 수도 없음". */}
              {(b.productType || '').toString().startsWith('ai-planner') && (
                <Link
                  to={b.planId ? `/my-plans/${b.planId}` : '/my-plans'}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#7C5CFC]/40 text-[#B668FC] text-[11px] hover:bg-[#7C5CFC]/10"
                >
                  <ExternalLink size={12} /> {i18n.mbViewPlanBtn || 'View Plan'}
                </Link>
              )}

              {/* 2026-05-03 P1 fix: 환불 가능 시간 지났을 때 명확한 안내. canRefund=false
                  + canModify=false 조합인데 status=CONFIRMED 면 정책상 거부. AI 플래너는
                  위에서 라벨 따로 노출되므로 제외. */}
              {b.contactNote && (
                <span className="text-[11px] text-white/60">{translations[language].bookingDateChange.bdcCancelByContact}</span>
              )}
              {!b.canRefund && !b.canModify && !b.contactNote && !(b.productType || '').toString().startsWith('ai-planner') && (
                <span className="text-[10px] text-white/45 italic">
                  {i18n.mbRefundWindowClosed || 'Refund/modify window closed'}
                </span>
              )}
            </div>
          )}

          {b.chat && (
            <div className="flex gap-2 mt-3" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <Link to="/messages" state={{ bookingID: b.id }} className="customer-booking-message">
                <MessageCircle size={18} aria-hidden />
                {MESSAGE_BUTTON[language].label}
                {b.chat.unread && <span>{MESSAGE_BUTTON[language].unread}</span>}
              </Link>
            </div>
          )}

          {/* Review CTA — only for completed bookings, hidden once submitted
              this session. Server enforces one-review-per-product so the
              client-side guard is just UX. */}
          {b.status === 'COMPLETED' && user?.uid && !reviewedBookingIds.has(b.id) && (
            <div className="flex gap-2 mt-3" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setReviewTarget(b); }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-yellow-500/25 text-yellow-200 text-[11px] hover:bg-yellow-500/10 transition-colors customer-booking-action"
              >
                <Star size={12} className="fill-yellow-400 text-yellow-400" /> {i18n.mbReviewBtn || 'Write a review · +50 coins'}
              </button>
            </div>
          )}
        </div>
      ))}

      {detailTarget && (
        <BookingDetailModal
          booking={live(detailTarget)}
          language={language}
          userEmail={userEmail}
          onClose={() => setDetailTarget(null)}
          onCancel={async () => {
            const b = detailTarget;
            setDetailTarget(null);
            await handleCancel(b);
          }}
          onModify={() => {
            setModifyTarget(detailTarget);
            setDetailTarget(null);
          }}
          cancelingId={cancelingId}
        />
      )}

      {modifyTarget && (
        <ModifyModal
          booking={live(modifyTarget)}
          tier={tier}
          language={language}
          onClose={() => setModifyTarget(null)}
          onSaved={async () => { setModifyTarget(null); await load(); }}
          onChangeDate={() => { setDateChangeTarget(modifyTarget); setModifyTarget(null); }}
        />
      )}

      {/* 2026-10-23 (②b): 날짜 변경 — 같은 상품·슬롯·인원·가격, 24h 전까지. 회원 = Bearer(authFetch). */}
      {dateChangeTarget && (
        <BookingDateChangeModal
          bookingID={dateChangeTarget.id}
          bookingRef={dateChangeTarget.bookingRef}
          currentDate={dateChangeTarget.tourDate}
          productType={dateChangeTarget.productType}
          tourTime={bookingDisplayTime(dateChangeTarget.displayPickupTime)}
          language={language}
          auth={{ kind: 'member' }}
          closed={!live(dateChangeTarget).canModify}
          returnFocusTo={() => cardModifyBtnRefs.current.get(dateChangeTarget.id) || null}
          onClose={() => setDateChangeTarget(null)}
          onReload={() => { pendingFocusIdRef.current = dateChangeTarget.id; setDateChangeTarget(null); void load(); }}
          onSaved={async (result) => {
            const dc = translations[language].bookingDateChange;
            // 재조회 중엔 카드가 언마운트돼 모달의 returnFocusTo 가 null — 로딩이 끝난 뒤 아래 effect 가 복귀시킨다.
            pendingFocusIdRef.current = dateChangeTarget.id;
            setDateChangeTarget(null);
            // recovered = 앞선 요청이 이미 반영(응답만 유실) — 메일 결과를 모르므로 "실패" 라고 하지 않는다.
            const msg = result.recovered ? dc.bdcSavedRecovered
              : (result.emailSent ? dc.bdcSavedMemberMailSent : dc.bdcSavedMemberMailFailed);
            toast.success(msg.replace('{date}', result.tourDate));
            await load();
          }}
        />
      )}

      {/* 2026-07-17: 취소 확인 모달 — 기존 native prompt/confirm 대체. 확인 버튼 = 실환불 게이트. */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={() => setCancelTarget(null)}>
          <div className="w-full max-w-sm rounded-2xl border border-red-500/25 bg-[#0f1117] p-5 customer-booking-cancel-modal" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-3">
              <XCircle size={18} className="text-red-400" />
              <span className="text-white font-bold text-sm font-mono">{cancelTarget.bookingRef}</span>
            </div>
            <p className="text-white/80 text-sm whitespace-pre-line leading-relaxed mb-4">
              {live(cancelTarget).canRefund
                ? i18n.mbCancelConfirm(live(cancelTarget).refundPercent, refundAmountText(
                  live(cancelTarget).refundPercent === 100
                    ? cancelTarget.paidUSD || cancelTarget.amountUSD
                    : (Number(cancelTarget.amountUSD) * live(cancelTarget).refundPercent) / 100,
                  Math.round((cancelTarget.amountKRW * live(cancelTarget).refundPercent) / 100),
                  language,
                ))
                : refundClosedText}
            </p>
            <label className="block text-white/50 text-xs mb-1.5">{i18n.mbCancelReasonPrompt}</label>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/15 text-white text-sm outline-none focus:border-red-400/60 resize-none mb-4"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-white/15 text-white/70 text-sm font-semibold hover:bg-white/5"
              >
                {i18n.mbCancelModalKeep}
              </button>
              <button
                type="button"
                disabled={!live(cancelTarget).canRefund}
                onClick={() => { void confirmCancel(); }}
                className="flex-1 py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-40"
                style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }}
              >
                {i18n.mbCancelModalConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewTarget && user?.uid && (
        <ReviewSubmitModal
          open={true}
          onClose={() => setReviewTarget(null)}
          userId={user.uid}
          authorName={user.displayName || ''}
          authorPhotoURL={user.photoURL || ''}
          targetType={reviewTarget.productType.startsWith('charter') ? 'charter' : 'tour'}
          targetId={reviewTarget.productType}
          productLabel={`${bookingName(reviewTarget, language)} · ${reviewTarget.tourDate}`}
          onSuccess={() => {
            setReviewedBookingIds(prev => new Set(prev).add(reviewTarget.id));
          }}
        />
      )}
    </div>
  );
}

// 2026-10-23 (②b): 메모·공항(편명·터미널)만 바꾼다. 날짜는 별도 "날짜 변경"(BookingDateChangeModal —
//   좌석 이전·새 바우처). 인원·픽업은 가격 영향이라 자가 변경 불가(서버도 ignored 로 돌려준다) — 입력을 두면
//   손님은 바뀐 줄 안다(②b 이전 버그).
function ModifyModal({ booking, tier, language, onClose, onSaved, onChangeDate }: {
  booking: Booking; tier: string; language: 'ko'|'en'|'ja'|'zh';
  onClose: () => void; onSaved: () => void | Promise<void>; onChangeDate: () => void;
}) {
  const i18n = getWizardI18n(language);
  const dc = translations[language].bookingDateChange;
  const [terminal, setTerminal] = useState<'T1' | 'T2' | ''>((booking.airport && booking.airport.terminal) || '');
  const [flightNumber, setFlightNumber] = useState((booking.airport && booking.airport.flightNumber) || '');
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const hasAirport = !!booking.airport;

  const handleSave = async () => {
    setSaving(true); setErr(null);
    const changes: Record<string, unknown> = {};
    if (memo) changes.memo = memo;
    if (hasAirport && (terminal !== booking.airport?.terminal || flightNumber !== booking.airport?.flightNumber)) {
      changes.airport = { ...booking.airport, terminal: terminal || undefined, flightNumber: flightNumber || undefined };
    }
    if (Object.keys(changes).length === 0) { setErr(i18n.modifyNoChanges); setSaving(false); return; }
    try {
      // PR #418 IDOR fix: Authorization Bearer.
      const res = await authFetch('/api/modifyBooking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingID: booking.id, tier, changes }),
      });
      const json = await res.json();
      if (json.ok) {
        const ignored: string[] = Array.isArray(json.data && json.data.ignored) ? json.data.ignored : [];
        if (ignored.length > 0) toast(dc.bdcIgnored.replace('{fields}', ignored.join(', ')));
        await onSaved();
      } else setErr(json.code === 'MODIFY_WINDOW_CLOSED' ? dc.bdcErrWindowClosed : json.error || i18n.modifyNetworkError);
    } catch (e) {
      setErr(e instanceof Error ? e.message : i18n.modifyNetworkError);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md bg-[#0f1628] rounded-2xl border border-[#7C5CFC]/30 overflow-hidden customer-booking-modify-modal" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/5">
          <h3 className="text-white font-bold">{i18n.modifyModalTitle} · {booking.bookingRef}</h3>
          <button onClick={onClose} className="text-white/55 hover:text-white"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3 text-sm">
          <Field label={i18n.modifyFieldDate}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/85">{[booking.tourDate, bookingDisplayTime(booking.displayPickupTime)].filter(Boolean).join(' ')}</span>
              {booking.canModify && booking.canChangeDate !== false && (
                <button type="button" onClick={onChangeDate}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-[#B668FC]/50 text-white hover:bg-[#B668FC]/15">
                  {dc.bdcButton}
                </button>
              )}
            </div>
            {!booking.canModify && <p className="mt-1.5 text-xs text-amber-300/80">{dc.bdcErrWindowClosed}</p>}
            {booking.canModify && booking.canChangeDate === false && <p className="mt-1.5 text-xs text-white/60">{dc.bdcErrNoSeatRecord}</p>}
          </Field>
          {hasAirport && (
            <>
              <Field label={i18n.terminal}>
                <div className="grid grid-cols-3 gap-2">
                  {(['T1', 'T2', ''] as const).map(t => (
                    <button key={t || 'none'} type="button"
                      onClick={() => setTerminal(t)}
                      className={`py-2 rounded-lg text-xs font-bold border ${terminal === t ? 'border-[#B668FC] bg-[#B668FC]/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/60'}`}>
                      {t || i18n.modifyUndefined}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={i18n.flightNo}>
                <input type="text" value={flightNumber} onChange={e => setFlightNumber(e.target.value.toUpperCase())} placeholder={i18n.flightPlaceholder} className={modalInput} maxLength={10} />
              </Field>
            </>
          )}
          <Field label={i18n.modifyFieldReason}>
            <textarea value={memo} onChange={e => setMemo(e.target.value)} rows={1} className={`${modalInput} resize-none`} />
          </Field>
          {err && <p className="text-red-400 text-xs">⚠ {err}</p>}
        </div>
        <div className="px-5 py-4 border-t border-white/5 flex gap-2">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/60 text-sm">{i18n.modifyCancelBtn}</button>
          <button onClick={handleSave} disabled={saving || !booking.canModify}
            className="flex-1 py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-40"
            style={{ background: 'linear-gradient(135deg, #7C5CFC, #EA537E)' }}>
            {saving ? i18n.modifySaving : i18n.modifySaveBtn}
          </button>
        </div>
      </div>
    </div>
  );
}

const modalInput = 'w-full px-3 py-2 rounded-lg border border-white/10 bg-white/[0.03] text-white/85 text-sm outline-none focus:border-[#B668FC]/50';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-white/55 mb-1 font-semibold">{label}</p>
      {children}
    </div>
  );
}

// 2026-05-04 P0 fix: 예약 상세 모달. 사용자 신고 — 카드 클릭 시 아무 일도 안 일어났음.
// 이 모달은 booking 데이터 (서비스/날짜/차량/인원/금액/이메일/항공편/수하물 등) + 환불 가능 여부 +
// CTA (취소 가능시 취소 버튼 / 불가시 약관 링크 + 문의 안내) 노출. 백엔드 추가 호출 없음 —
// 기존 my-bookings 응답으로 모두 표시.
function BookingDetailModal({
  booking, language, userEmail, onClose, onCancel, onModify, cancelingId,
}: {
  booking: Booking;
  language: 'ko' | 'en' | 'ja' | 'zh';
  userEmail: string;
  onClose: () => void;
  onCancel: () => void | Promise<void>;
  onModify: () => void;
  cancelingId: string | null;
}) {
  const i18n = getWizardI18n(language);
  const lug = booking.airport?.luggage || {};
  const luggageStr = (() => {
    const parts: string[] = [];
    if (lug.small) parts.push(`S:${lug.small}`);
    if (lug.medium) parts.push(`M:${lug.medium}`);
    if (lug.large) parts.push(`L:${lug.large}`);
    return parts.length ? parts.join(' · ') : '-';
  })();

  const closed = booking.status === 'CANCELED' || booking.closed === true;
  const isCanceled = booking.status === 'CANCELED' || (closed && booking.status === 'REFUNDED' && !booking.refundPartial && !booking.refundPending); // 확인 중이면 아직 취소라고 하지 않는다
  const isCompleted = booking.status === 'COMPLETED';
  const readOnly = !!booking.cartReadOnly;
  const showCancelBtn = !readOnly && booking.status === 'CONFIRMED' && booking.canRefund;
  const showRefundClosedNote = !readOnly && booking.status === 'CONFIRMED' && !booking.canRefund && !booking.canModify && !booking.contactNote
    && !(booking.productType || '').toString().startsWith('ai-planner');
  // 2026-05-04: voucher PDF 다운로드 — 취소된 booking + AI 플래너 (디지털 상품, voucher 없음)
  // 은 hide. CONFIRMED / MODIFIED / COMPLETED 모두 발급 가능 (백엔드 api/voucher.js 동일 정책).
  // PR #418 (Audit W-C2): query userEmail 매칭 → Authorization Bearer 로 전환.
  // 직접 <a href> 다운로드 시 헤더 못 보내므로 fetch+blob 패턴 (authDownload).
  const isAiPlanner = (booking.productType || '').toString().startsWith('ai-planner');
  const showVoucherBtn = !readOnly && !closed && !isAiPlanner && !booking.seatPending;
  const [voucherDownloading, setVoucherDownloading] = useState(false);
  const handleVoucherDownload = async () => {
    if (voucherDownloading) return;
    setVoucherDownloading(true);
    try {
      const url = `/api/voucher?bookingID=${encodeURIComponent(booking.id)}`;
      await authDownload(url, `voucher_${booking.bookingRef || booking.id}.pdf`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setVoucherDownloading(false);
    }
  };

  const fallback = {
    title: i18n.mbDetailTitle || 'Booking Details',
    bookingRef: i18n.mbDetailBookingRef || 'Booking Ref',
    service: i18n.mbDetailService || 'Service',
    date: i18n.mbDetailDate || 'Tour Date',
    pickup: i18n.mbDetailPickup || 'Pickup',
    dropoff: i18n.mbDetailDropoff || 'Drop-off',
    vehicle: i18n.mbDetailVehicle || 'Vehicle',
    pax: i18n.mbDetailPax || 'Passengers',
    amount: i18n.mbDetailAmount || 'Amount Paid',
    email: i18n.mbDetailEmail || 'Email',
    flight: i18n.mbDetailFlight || 'Flight',
    terminal: i18n.mbDetailTerminal || 'Terminal',
    luggage: i18n.mbDetailLuggage || 'Luggage',
    refundEligible: i18n.mbDetailRefundEligible || 'This booking is eligible for refund.',
    refundClosed: i18n.mbDetailRefundClosed || 'Refund window has passed. See terms for our policy.',
    viewTerms: i18n.mbDetailViewTerms || 'View travel terms',
    close: i18n.mbDetailClose || 'Close',
    contact: i18n.mbDetailContact || 'Support: cocotripkr@gmail.com or use 1:1 chat (top-right)',
    canceledNote: i18n.mbDetailCanceledNote || 'This booking has been canceled.',
    completedNote: i18n.mbDetailCompletedNote || 'Tour completed. Hope you enjoyed it!',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md bg-[#0f1628] rounded-2xl border border-[#7C5CFC]/30 overflow-hidden max-h-[90vh] flex flex-col customer-booking-detail-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/5">
          <h3 className="text-white font-bold flex items-center gap-2 customer-booking-detail-title">
            <Package size={16} className="text-[#B668FC]" />
            {fallback.title}
          </h3>
          <button onClick={onClose} className="text-white/55 hover:text-white" aria-label={fallback.close}>
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-2.5 text-sm overflow-y-auto">
          <DetailRow label={fallback.bookingRef} value={<code className="text-[#C4956A] font-mono text-xs">{booking.bookingRef}</code>} />
          <DetailRow label={translations[language].bookingManage.bmStatus} value={<StatusBadge status={booking.status} partial={booking.refundPartial} pending={booking.refundPending || booking.seatPending} i18n={i18n} copy={translations[language].bookingManage} />} />
          {/* 예약 진행 타임라인 (가이드 P10) — b.status 실값 기반. 조작된 시각·단계 없음. */}
          {!booking.seatPending && (isCanceled || !closed) && <div className="pt-0.5 pb-1">
            <BookingStatusTimeline
              status={isCanceled ? 'CANCELED' : booking.status}
              language={language}
              labels={{ confirmed: i18n.statusConfirmed, completed: i18n.statusCompleted, canceled: i18n.statusCanceled }}
            />
          </div>}
          <DetailRow label={fallback.service} value={bookingName(booking, language)} />
          <DetailRow label={fallback.date} value={[booking.tourDate, bookingDisplayTime(booking.displayPickupTime)].filter(Boolean).join(' ') || '-'} />
          {/* 서울 나이트투어 = 손님 호텔 픽업이 아니라 집합 장소(src/lib/meetingPoint.ts). 호텔 칸이 비어도 보인다. */}
          {isMeetingPointProduct(booking.productType)
            ? <DetailRow label={meetingPointFor(language).label} value={meetingPointFor(language).note} />
            : booking.pickupLocation && <DetailRow label={fallback.pickup} value={bookingPlace(booking.pickupLocation, language)} />}
          {booking.dropoffLocation && <DetailRow label={fallback.dropoff} value={bookingPlace(booking.dropoffLocation, language)} />}
          {booking.vehicleType && <DetailRow label={fallback.vehicle} value={bookingVehicle(booking.vehicleType, language)} />}
          <DetailRow label={fallback.pax} value={`${booking.paxCount}${i18n.maxUnit || ''}`} />
          <DetailRow
            label={fallback.amount}
            value={
              <span className="text-white">
                <span className="font-bold">${booking.amountUSD}</span>
                <span className="text-white/55 text-xs"> · ₩{booking.amountKRW.toLocaleString('ko-KR')}</span>
              </span>
            }
          />
          {userEmail && <DetailRow label={fallback.email} value={<span className="text-white/80 text-xs break-all">{userEmail}</span>} />}
          {booking.airport?.terminal && <DetailRow label={fallback.terminal} value={booking.airport.terminal} />}
          {booking.airport?.flightNumber && <DetailRow label={fallback.flight} value={booking.airport.flightNumber} />}
          {booking.airport && Boolean(lug.small || lug.medium || lug.large) && <DetailRow label={fallback.luggage} value={luggageStr} />}
          {['CANCELED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(booking.status) && (booking.refundPending || booking.refundedAmount > 0) && (
            <DetailRow label={booking.refundPending ? translations[language].bookingManage.bmRefund : i18n.mbRefundedAmount} value={booking.refundPending ? translations[language].bookingManage.bmRefundProcessing : refundAmountText(booking.refundedUSD, booking.refundedAmount, language)} />
          )}

          {/* 환불 정책 메시지 */}
          <div className="pt-3 mt-2 border-t border-white/5">
            {booking.status === 'REFUND_FAILED' && (
              <p className="text-red-300 text-xs">{translations[language].bookingManage.bmRefundDelayedNote}</p>
            )}
            {isCanceled && (
              <p className="text-red-300/80 text-xs">{fallback.canceledNote}</p>
            )}
            {isCompleted && (
              <p className="text-emerald-300/80 text-xs">{fallback.completedNote}</p>
            )}
            {showCancelBtn && (
              <p className="text-emerald-300/80 text-xs">
                {fallback.refundEligible}
                {' '}
                <span className="text-emerald-400 font-semibold">{i18n.mbRefundBadge(booking.refundPercent)}</span>
              </p>
            )}
            {booking.contactNote && (
              <p className="text-white/70 text-xs">{translations[language].bookingDateChange.bdcCancelByContact}</p>
            )}
            {showRefundClosedNote && (
              <div className="space-y-1.5">
                <p className="text-amber-300/80 text-xs italic">{fallback.refundClosed}</p>
                <Link
                  to="/travel-terms"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 text-[11px] text-[#B668FC] hover:text-[#FF6B9D] underline"
                >
                  <ExternalLink size={11} /> {fallback.viewTerms}
                </Link>
              </div>
            )}
            {(booking.productType || '').toString().startsWith('ai-planner') && (
              <p className="text-amber-300/70 text-[11px] italic mt-1">
                {i18n.mbDigitalNoRefund || 'Digital product · non-refundable'}
              </p>
            )}
          </div>

          {/* Voucher PDF 다운로드 — PR #418 (W-C2): Authorization Bearer + fetch+blob.
              api/voucher.js 가 verified auth.email 로 booking ownership 검증. */}
          {showVoucherBtn && booking.viewToken && (
            <a
              href={`/booking/view#t=${encodeURIComponent(booking.viewToken)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex w-full items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#C4956A]/40 text-[#C4956A] text-xs font-semibold hover:bg-[#C4956A]/10 transition-colors"
            >
              <ExternalLink size={13} />
              {VIEW_BUTTON[language]}
            </a>
          )}
          {showVoucherBtn && !booking.viewToken && (
            <button
              type="button"
              onClick={handleVoucherDownload}
              disabled={voucherDownloading}
              className="mt-3 flex w-full items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#C4956A]/40 text-[#C4956A] text-xs font-semibold hover:bg-[#C4956A]/10 transition-colors disabled:opacity-50"
            >
              <Download size={13} />
              {voucherDownloading
                ? (i18n.mbProcessing || 'Downloading...')
                : (i18n.mbDetailDownloadVoucher || 'Download Voucher')}
            </button>
          )}

          {/* 문의 안내 — 환불 정책에 막힌 사용자에게 사람과 연결 가능한 채널 안내. */}
          <p className="text-[11px] text-white/45 pt-2">{fallback.contact}</p>
        </div>

        <div className="px-5 py-4 border-t border-white/5 flex gap-2 flex-wrap">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/60 text-sm hover:bg-white/[0.05]"
          >
            {fallback.close}
          </button>
          {booking.status === 'CONFIRMED' && booking.canModify && (
            <button
              onClick={onModify}
              className="flex-1 py-2.5 rounded-xl border border-[#7C5CFC]/40 text-[#B668FC] text-sm font-semibold hover:bg-[#7C5CFC]/10 flex items-center justify-center gap-1.5"
            >
              <Edit size={14} /> {i18n.mbModifyBtn}
            </button>
          )}
          {showCancelBtn && (
            <button
              onClick={onCancel}
              disabled={cancelingId === booking.id}
              className="flex-1 py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
              style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }}
            >
              {cancelingId === booking.id
                ? i18n.mbProcessing
                : <><XCircle size={14} /> {i18n.mbCancelBtn}</>}
            </button>
          )}
          {/* 2026-05-04 사용자 신고: 환불 윈도우 지난 booking에서 [취소] 버튼이 아예 사라져 있어
              "환불 버튼이 어디 있냐"는 혼란 발생. disabled 버튼으로 명시적으로 보여주되 클릭 시
              사유 안내 + 약관 링크 유도. AI 플래너는 디지털 상품이라 별도 처리. */}
          {showRefundClosedNote && (
            <button
              type="button"
              onClick={() => toast(fallback.refundClosed, { description: fallback.contact, duration: 8000 })}
              className="flex-1 py-2.5 rounded-xl border border-white/10 text-white/35 text-sm font-semibold cursor-not-allowed flex items-center justify-center gap-1.5"
              title={fallback.refundClosed}
            >
              <XCircle size={14} /> {i18n.mbCancelBtn}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-[11px] uppercase tracking-wider text-white/45 font-semibold shrink-0 pt-0.5 customer-booking-detail-label">{label}</span>
      <span className="text-sm text-white/85 text-right break-words min-w-0">{value}</span>
    </div>
  );
}

function StatusBadge({ status, partial, pending, i18n, copy }: { status: string; partial?: boolean; pending?: boolean; i18n: ReturnType<typeof getWizardI18n>; copy: { bmStatusProcessing: string; bmStatusRefundDelayed: string; bmStatusPartlyRefunded: string } }) {
  const waiting = { label: copy.bmStatusProcessing, color: 'text-amber-300', bg: 'bg-amber-500/10 border-amber-500/25' };
  const map: Record<string, { label: string; color: string; bg: string }> = {
    CONFIRMED: pending ? waiting : { label: i18n.statusConfirmed, color: 'text-emerald-300', bg: 'bg-emerald-500/10 border-emerald-500/25' },
    MODIFIED:  { label: i18n.statusModified,  color: 'text-amber-300',   bg: 'bg-amber-500/10 border-amber-500/25' },
    CANCELED: { label: partial ? copy.bmStatusPartlyRefunded : i18n.statusCanceled, color: 'text-red-300', bg: 'bg-red-500/10 border-red-500/25' },
    // 관리자·PayPal 쪽에서 환불한 예약. 일부만 돌려드렸으면 "취소됨"이 아니다.
    PARTIALLY_REFUNDED: pending ? waiting : { label: copy.bmStatusPartlyRefunded, color: 'text-amber-300', bg: 'bg-amber-500/10 border-amber-500/25' },
    REFUNDED: pending ? waiting : { label: partial ? copy.bmStatusPartlyRefunded : i18n.statusCanceled, color: 'text-red-300', bg: 'bg-red-500/10 border-red-500/25' },
    COMPLETED: { label: i18n.statusCompleted, color: 'text-white/60',    bg: 'bg-white/5 border-white/10' },
    // 환불 결과를 확인하는 중 — 영어 코드 이름을 손님에게 보이지 않는다.
    CANCELING: waiting, REFUND_UNKNOWN: waiting,
    // 환불이 실패했다 — "처리 중"이라고 하면 손님이 끝없이 기다린다. 운영자에게는 알림이 갔다.
    REFUND_FAILED: { label: copy.bmStatusRefundDelayed, color: 'text-red-300', bg: 'bg-red-500/10 border-red-500/25' },
  };
  const entry = map[status] ?? { label: status, color: 'text-white/50', bg: 'bg-white/5 border-white/10' };
  return (
    <span className={`customer-booking-badge inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${entry.color} ${entry.bg}`}>
      {status === 'CONFIRMED' && !pending && <Check size={9} />}
      {entry.label}
    </span>
  );
}
