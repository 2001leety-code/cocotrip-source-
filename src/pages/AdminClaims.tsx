/**
 * AdminClaims — Admin moderation page for free-plan claims AND charter
 * inquiries (P3-B + P4 backoffice).
 *
 * Route: /admin/claims (gated by AdminRoute)
 *
 * Two tabs (claims | inquiries) sharing the same approve/reject pattern.
 * Uses Firestore client SDK directly — auth context (admin email) is the
 * gate, firestore.rules also enforces (`isAdminEmail()`).
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { adminErrorText } from '@/lib/adminErrorText';
import { collection, query, orderBy, doc, runTransaction, updateDoc, serverTimestamp } from 'firebase/firestore';
import { Shield, CheckCircle2, XCircle, Loader2, ExternalLink, Gift } from 'lucide-react';
import { db } from '@/lib/firebase';
import { watchFresh, type LiveState } from '@/lib/watchFresh';
import { StaleNote } from '@/components/admin/StaleNote';
import { useAuth } from '@/hooks/useAuth';
import { KoreanFirst } from '@/components/admin/KoreanReply';
import { useKorean, useReplyKoreanEnabled } from '@/lib/replyKorean';
import { useLanguage } from '@/hooks/useLanguage';
import { inquiryKind, normalizeInquiryStatus, inquiryContact, isServerVerifiedInquiryQuote, REGION_LABELS, type InquiryKind } from '@/lib/inquiryAdmin';
import InquiryResponsePanel, { type InquiryAckWorkflow, type InquiryResponseWorkflow } from '@/components/admin/InquiryResponsePanel';
import { RuntimeFlagsPanel } from '@/components/admin/RuntimeFlagsPanel';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortClaims } from '@/components/short/ShortClaims';
import { useShortView } from '@/lib/shortView';

type Tab = 'claims' | 'inquiries';
type Status = 'pending' | 'approved' | 'rejected' | 'responded' | 'converted' | 'closed';
type ReviewAction = 'approved' | 'rejected';
type LoadResult = { requestKey: string; error: boolean };

const COUPON_FIX_COPY = {
  ko: {
    summary: '가입 혜택 3장: 차터 5%, 투어 5%, AI 일정 무료 1회(1~3일). 발급일부터 365일간 유효합니다.',
    warning: '기존 가입쿠폰 이력이 없는 계정인지 먼저 확인하세요. 이 화면은 이력을 검사하지 않습니다.',
    confirm: '아래 계정에 가입 혜택을 발급하시겠습니까?',
    promoClosed: '가입 혜택 발급 기간이 종료되어 쿠폰이 발급되지 않았습니다.',
  },
  en: {
    summary: '3 welcome coupons: 5% off Charter, 5% off Tour, and one free AI itinerary (1–3 days). Valid for 365 days from issuance.',
    warning: 'First verify that this account has no previous welcome coupons. This screen does not check coupon history.',
    confirm: 'Issue welcome coupons to the account below?',
    promoClosed: 'The welcome offer has ended. No coupons were issued.',
  },
  ja: {
    summary: '入会特典クーポン3枚：チャーター5%割引、ツアー5%割引、AI旅行プラン無料1回（1〜3日）。発行日から365日間有効です。',
    warning: '過去の入会特典クーポンがないアカウントであることを先に確認してください。この画面では履歴を確認しません。',
    confirm: '以下のアカウントに入会特典を発行しますか？',
    promoClosed: '入会特典の発行期間が終了したため、クーポンは発行されませんでした。',
  },
  zh: {
    summary: '3张注册优惠券：包车95折、旅行团95折、1次免费AI行程（1至3天）。自发放之日起365天内有效。',
    warning: '请先确认此账户没有以往的注册优惠券。本页面不会检查优惠券记录。',
    confirm: '要向以下账户发放注册优惠券吗？',
    promoClosed: '注册优惠活动已结束，未发放优惠券。',
  },
};

export interface ClaimRow {
  id: string;
  email: string;
  status: Status;
  createdAt?: { toMillis(): number };
  // free-claim specific
  flightRef?: string | null;
  hotelRef?: string | null;
  tripDates?: string | null;
  receipts?: { name: string; url: string; size: number }[];
  // inquiry specific
  name?: string | null;
  phone?: string | null;
  notes?: string | null;
  planId?: string | null;
  recommendedTour?: string;
  quotedKRW?: number;
  hours?: number;
  startDate?: string | null;
  pax?: number | null;
  dayCount?: number;
  itinerarySummary?: { day: number; theme: string; stopCount: number }[];
  rejectReason?: string;
  // inquiry-submit(서버 API) 저장 필드 — 맞춤 투어(tour_custom)/버스 문의 (2026-07-04)
  vehicle?: 'tour_custom' | 'bus' | string;
  whatsapp?: string | null;
  eventDate?: string | null;
  details?: string | null;
  /** 요청사항의 한국어 번역과, 손님이 고른 것("고른 경로: …"). inquiry-submit.js 가 덧붙인다. */
  detailsKo?: string | null;
  chosenKo?: string[] | null;
  region?: string | null;
  theme?: string | null;
  budget?: string | null;
  inquiryId?: string;
  contractVersion?: string;
  quote?: {
    currency?: string;
    amountKRW?: number;
    hours?: number;
    provenance?: string;
    kind?: string;
  } | null;
  responseWorkflow?: InquiryResponseWorkflow | null;
  ackWorkflow?: InquiryAckWorkflow | null;
  /** 접수 메일에 함께 넣은 매뉴얼 답과 그 한국어 뜻(api/_shared/inquiry-auto-answer.js). */
  autoAnswer?: { textKo?: string; text?: string } | null;
}

function formatTs(ts?: { toMillis(): number }): string {
  if (!ts) return '';
  return new Date(ts.toMillis()).toLocaleString();
}

export default function AdminClaims() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const couponFixCopy = COUPON_FIX_COPY[language];
  // 탭은 주소가 정한다: 할 일·알림에서 문의를 누르면 문의 탭이 바로 열리고, 뒤로 가도 보던 탭이 남는다.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get('tab') === 'claims' ? 'claims' : 'inquiries';
  const focusId = searchParams.get('focus') || '';
  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    params.delete('focus');
    setSearchParams(params, { replace: true });
  };
  const short = useShortView();
  const [openId, setOpenId] = useState<string | null>(focusId ? focusId : null);
  // 화면이 열려 있는 채로 알림을 누르면 그 문의로 바꾼다. 다른 문의를 보다가 같은 알림을 다시 눌러도 그렇다.
  const { key: visit } = useLocation();
  const aim = `${visit}:${focusId}`;
  const [shownFocus, setShownFocus] = useState(aim);
  if (shownFocus !== aim) {
    setShownFocus(aim);
    if (focusId) setOpenId(focusId);
  }
  const [filter, setFilter] = useState<Status | 'all'>('pending');
  // 문의 유형 필터 — 맞춤투어/버스/차터가 한 목록에 섞여 보이던 것 분리 (2026-07-04)
  const [kindFilter, setKindFilter] = useState<InquiryKind | 'all'>('all');
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [inquiries, setInquiries] = useState<ClaimRow[]>([]);
  const [claimsLoadResult, setClaimsLoadResult] = useState<LoadResult>({ requestKey: '', error: false });
  const [inquiriesLoadResult, setInquiriesLoadResult] = useState<LoadResult>({ requestKey: '', error: false });
  const [claimsLive, setClaimsLive] = useState<LiveState>('checking');
  const [inquiriesLive, setInquiriesLive] = useState<LiveState>('checking');
  const [claimsReloadKey, setClaimsReloadKey] = useState(0);
  const [inquiriesReloadKey, setInquiriesReloadKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);

  // 회원가입 쿠폰 0건 회원 보정 (PR #253 silent fail 사후)
  const [couponFixInput, setCouponFixInput] = useState('');
  const [couponFixBusy, setCouponFixBusy] = useState(false);
  const couponFixPending = useRef(false);
  const [couponFixResult, setCouponFixResult] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const isAdmin = user?.email === (import.meta.env.VITE_ADMIN_EMAIL || '2001leety@gmail.com');
  const adminSessionKey = isAdmin ? (user?.uid || user?.email || 'admin') : 'guest';
  const claimsRequestKey = `${adminSessionKey}:${claimsReloadKey}`;
  const inquiriesRequestKey = `${adminSessionKey}:${inquiriesReloadKey}`;
  const claimsLoading = isAdmin && claimsLoadResult.requestKey !== claimsRequestKey;
  const inquiriesLoading = isAdmin && inquiriesLoadResult.requestKey !== inquiriesRequestKey;
  const claimsError = !claimsLoading && claimsLoadResult.error;
  const inquiriesError = !inquiriesLoading && inquiriesLoadResult.error;

  useEffect(() => {
    if (!isAdmin) return undefined;
    const cQ = query(collection(db, 'pending_free_claims'), orderBy('createdAt', 'desc'));
    return watchFresh(cQ, snap => {
      setClaims(snap.docs.map(d => ({ id: d.id, ...d.data() } as ClaimRow)));
      setClaimsLoadResult({ requestKey: claimsRequestKey, error: false });
    }, setClaimsLive, err => {
      console.error('claims:', err);
      setClaimsLoadResult({ requestKey: claimsRequestKey, error: true });
    });
  }, [isAdmin, claimsRequestKey]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    const iQ = query(collection(db, 'charter_inquiries'), orderBy('createdAt', 'desc'));
    return watchFresh(iQ, snap => {
      setInquiries(snap.docs.map(d => {
        const data = d.data() as ClaimRow & { status: string };
        // 서버 API(inquiry-submit)는 status 'NEW' 로 저장 — 읽기 시점에만 pending 으로
        // 정규화(필터·대기 카운트·승인/거절 버튼·뱃지 전부 정상화). Firestore 원본은
        // 불변 — 텔레그램 /inquiries 명령·운영자 to-do 크론이 ['pending','NEW'] in-쿼리 의존.
        const status = normalizeInquiryStatus(data.status as string);
        return { ...data, id: d.id, status } as ClaimRow;
      }));
      setInquiriesLoadResult({ requestKey: inquiriesRequestKey, error: false });
    }, setInquiriesLive, err => {
      console.error('inquiries:', err);
      setInquiriesLoadResult({ requestKey: inquiriesRequestKey, error: true });
    });
  }, [isAdmin, inquiriesRequestKey]);

  // 2026-05-03: confirm() prompt before destructive ops + optional reject reason.
  // 2026-05-04: 한국어 운영 — admin 본인이 한국 사용자라 영문 prompt/confirm 가독성 떨어짐.
  /** 짧게 보기는 창 안에서 묻고 이 함수로 바로 적는다. 안 되면 까닭을 돌려준다. */
  const decide = useCallback(async (collectionName: string, id: string, status: ReviewAction, rejectReason: string | null): Promise<string> => {
    setBusyId(id);
    try {
      await updateDoc(doc(db, collectionName, id), {
        status,
        reviewedAt: serverTimestamp(),
        reviewedBy: user?.email || 'admin',
        ...(rejectReason ? { rejectReason } : {}),
      });
      return '';
    } catch (err) {
      return err instanceof Error ? err.message : '처리 실패';
    } finally {
      setBusyId(null);
    }
  }, [user]);

  /** 짧게 보기의 거절: 적는 순간에도 대기인지 서버에서 다시 본다. 그사이 답한 문의를 거절로 덮지 않는다. */
  const rejectFresh = useCallback(async (row: ClaimRow, reason: string | null): Promise<string> => {
    setBusyId(row.id);
    try {
      const ref = doc(db, 'charter_inquiries', row.id);
      return await runTransaction(db, async (tx) => {
        const now = (await tx.get(ref)).data();
        const mail = now?.responseWorkflow?.deliveryStatus;
        if (!now || normalizeInquiryStatus(now.status as string) !== 'pending') return '그사이 이미 처리된 문의예요. 거절하지 않았어요.';
        if (mail === 'sending' || mail === 'outcome_unknown') return '답장이 나갔는지 확인 중인 문의예요. 거절하지 않았어요.';
        tx.update(ref, { status: 'rejected', reviewedAt: serverTimestamp(), reviewedBy: user?.email || 'admin', ...(reason ? { rejectReason: reason } : {}) });
        return '';
      });
    } catch (err) {
      return adminErrorText(err, '적혔는지 답을 못 받았어요. 목록에서 지금 상태를 봐 주세요.');
    } finally {
      setBusyId(null);
    }
  }, [user]);

  const handleAction = useCallback(async (collectionName: string, id: string, email: string, status: ReviewAction) => {
    let rejectReason: string | null = null;
    if (status === 'rejected') {
      const reason = window.prompt(`${email} 의 신청을 거절할까요?\n\n거절 이유를 적어 두면 기록에 남습니다(비워도 됩니다).`, '');
      if (reason === null) return; // cancelled
      rejectReason = reason.trim() || null;
    } else {
      const ok = window.confirm(`${email} 의 신청을 승인할까요?\n\n승인으로만 표시되고, 플랜은 자동으로 나가지 않습니다. 플랜은 따로 보내 주세요.`);
      if (!ok) return;
    }
    const problem = await decide(collectionName, id, status, rejectReason);
    if (problem) alert(problem);
  }, [decide]);

  // 회원가입 쿠폰 0건 회원 보정 — uid 또는 email 입력 → /api/admin-coupon-fix 호출
  const handleCouponFix = useCallback(async () => {
    const input = couponFixInput.trim();
    if (!input || couponFixPending.current) return;
    if (!window.confirm(`${couponFixCopy.confirm}\n\n${input}\n\n${couponFixCopy.summary}\n\n${couponFixCopy.warning}`)) return;
    couponFixPending.current = true;
    setCouponFixBusy(true);
    setCouponFixResult(null);
    try {
      const idToken = await user?.getIdToken();
      if (!idToken) throw new Error('admin token unavailable');
      // @ 포함 → email, 그렇지 않으면 uid
      const payload = input.includes('@') ? { email: input } : { uid: input };
      const resp = await fetch('/api/admin-coupon-fix', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      const r = data.data;
      if (r.promoClosed === true) {
        setCouponFixResult({ kind: 'err', msg: couponFixCopy.promoClosed });
        return;
      }
      const msg = r.alreadyIssued
        ? `이미 발급됨 (uid: ${r.uid})`
        : `${r.issued}장 발급 완료 (uid: ${r.uid})`;
      setCouponFixResult({ kind: 'ok', msg });
      setCouponFixInput('');
    } catch (err) {
      const m = err instanceof Error ? err.message : 'unknown error';
      setCouponFixResult({ kind: 'err', msg: m });
    } finally {
      couponFixPending.current = false;
      setCouponFixBusy(false);
    }
  }, [couponFixInput, couponFixCopy, user]);

  const list = tab === 'claims' ? claims : inquiries;
  const filtered = useMemo(() => {
    let rows = filter === 'all' ? list : list.filter(r => r.status === filter);
    if (tab === 'inquiries' && kindFilter !== 'all') {
      rows = rows.filter(r => inquiryKind(r) === kindFilter);
    }
    // 눌러서 들어온 항목은 필터와 상관없이 맨 위에 둔다.
    const focused = focusId ? list.find(r => r.id === focusId) : undefined;
    return focused ? [focused, ...rows.filter(r => r.id !== focusId)] : rows;
  }, [list, filter, tab, kindFilter, focusId]);
  const opened = openId ? list.find((row) => row.id === openId) : undefined;
  // 손님이 쓴 요청사항은 한국어 전체 뜻을 먼저 보인다(스위치 reply_korean_enabled). 화면에 나온 앞쪽 40건만, 짧게 보기에서는 연 것만 옮긴다.
  const koreanToken = useMemo(() => (user && tab === 'inquiries' ? () => user.getIdToken() : null), [tab, user]);
  const koreanOn = useReplyKoreanEnabled(koreanToken);
  const requests = useMemo(() => (tab !== 'inquiries' ? [] : (short ? (opened ? [opened] : []) : filtered.slice(0, 40)).map((row) => row.details || row.notes || '')), [filtered, opened, short, tab]);
  const korean = useKorean(requests, koreanOn ? koreanToken : null);

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#111318] text-white flex items-center justify-center">
        <div className="text-center">
          <Shield className="w-12 h-12 text-rose-400/40 mx-auto mb-3" />
          <p className="text-lg font-bold">관리자 전용</p>
        </div>
      </div>
    );
  }

  // 2026-05-04: 한국어 라벨 매핑 (사용자 본인이 한국인이라 영문 표시 가독성 ↓)
  const STATUS_LABELS: Record<Status, string> = {
    pending: '대기',
    approved: '승인',
    rejected: '거절',
    responded: '답변 완료',
    converted: '전환',
    closed: '종료',
  };
  const FILTER_LABELS: Record<Status | 'all', string> = {
    pending: '대기',
    approved: '승인',
    rejected: '거절',
    responded: '답변 완료',
    converted: '전환',
    closed: '종료',
    all: '전체',
  };
  const TAB_LABELS: Record<Tab, string> = {
    claims: '무료 신청',
    inquiries: '문의',
  };
  const KIND_LABELS: Record<InquiryKind | 'all', string> = {
    all: '전체 유형',
    tour_custom: '맞춤 투어',
    bus: '버스',
    charter: '차터',
  };
  const activeLoading = tab === 'claims' ? claimsLoading : inquiriesLoading;
  const activeError = tab === 'claims' ? claimsError : inquiriesError;
  const activeLive = tab === 'claims' ? claimsLive : inquiriesLive;
  const activeListLabel = tab === 'claims' ? '무료 신청' : '문의';
  const tabSummary = (target: Tab): string => {
    const targetLoading = target === 'claims' ? claimsLoading : inquiriesLoading;
    const targetError = target === 'claims' ? claimsError : inquiriesError;
    if (targetError) return '확인 실패';
    if (targetLoading) return '불러오는 중';
    if ((target === 'claims' ? claimsLive : inquiriesLive) !== 'live') return '확인 중';
    const rows = target === 'claims' ? claims : inquiries;
    return `대기 ${rows.filter(row => row.status === 'pending').length}건`;
  };

  const info = (row: ClaimRow) => (
    <>
      {row.status === 'rejected' && row.rejectReason && (
        <p className="text-xs text-rose-300/80 italic mb-1 break-words">거절 사유: {row.rejectReason}</p>
      )}

      {tab === 'claims' && (
        <div className="text-[15px] leading-6 text-slate-300 sm:text-sm space-y-1 sm:space-y-0.5">
          {row.flightRef && <p className="break-all">항공 PNR: <span className="text-white/80">{row.flightRef}</span></p>}
          {row.hotelRef && <p className="break-all">호텔 예약번호: <span className="text-white/80">{row.hotelRef}</span></p>}
          {row.tripDates && <p>여행 일정: <span className="text-white/80">{row.tripDates}</span></p>}
          {row.receipts && row.receipts.length > 0 && (
            <div className="mt-1">
              <p className="text-xs text-white/55 mb-1">영수증 ({row.receipts.length}건):</p>
              <div className="flex flex-wrap gap-1.5">
                {row.receipts.map((r, i) => (
                  <a key={i} href={r.url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white/5 rounded-lg text-xs text-cyan-300 hover:bg-white/10 min-h-[44px] sm:min-h-0 break-all">
                    <ExternalLink className="w-3 h-3 shrink-0" /> {r.name}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'inquiries' && (
        <div className="text-[15px] leading-6 text-slate-300 sm:text-sm space-y-1 sm:space-y-0.5">
          {typeof row.recommendedTour === 'string' && typeof row.quotedKRW === 'number' && Number.isFinite(row.quotedKRW) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="break-words">투어: <span className="text-white/80">{row.recommendedTour}</span> · ₩{row.quotedKRW.toLocaleString()} / {row.hours || '?'}시간</p>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                isServerVerifiedInquiryQuote(row)
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}>
                {isServerVerifiedInquiryQuote(row) ? '서버 계산 참고견적' : '과거 앱 예상가 · 재확인 필요'}
              </span>
            </div>
          )}
          {row.name && (
            <p className="break-words">성함: <span className="text-white/80">{row.name}</span>
              {row.phone && ` · ${row.phone}`}
              {row.whatsapp && <span> · WhatsApp: <span className="text-emerald-300">{row.whatsapp}</span></span>}
            </p>
          )}
          {/* 일정 — 차터(startDate) / tour_custom·bus(eventDate) 폴백 */}
          {(row.startDate || row.eventDate) && (
            <p>일정: <span className="text-white/80">{row.startDate || row.eventDate}</span>
              {row.pax != null && ` · ${row.pax}명`}{row.dayCount != null && ` · ${row.dayCount}일`}
            </p>
          )}
          {/* 맞춤 투어 전용 — 지역·테마·예산 */}
          {inquiryKind(row) === 'tour_custom' && (row.region || row.theme || row.budget) && (
            <p className="break-words">
              {row.region && <span>지역: <span className="text-white/80">{REGION_LABELS[row.region] || row.region}</span></span>}
              {row.theme && <span>{row.region ? ' · ' : ''}테마: <span className="text-white/80">{row.theme}</span></span>}
              {row.budget && <span>{(row.region || row.theme) ? ' · ' : ''}예산: <span className="text-white/80">{row.budget}</span></span>}
            </p>
          )}
          {/* 요청사항 — 차터(notes) / tour_custom·bus(details) 폴백 */}
          {Array.isArray(row.chosenKo) && row.chosenKo.map((line) => <p key={line} className="break-words">{line}</p>)}
          {row.detailsKo && <p className="whitespace-pre-line break-words text-white/80">요청사항(한국어): {row.detailsKo}</p>}
          {(row.details || row.notes) && (koreanOn && !row.detailsKo && requests.includes(row.details || row.notes || '')
            ? <div><p className="text-white/50">요청사항</p><KoreanFirst text={row.details || row.notes || ''} meaning={korean.of(row.details || row.notes || '')} onRetry={korean.retry} className="break-words text-white/80" /></div>
            : <p className="text-white/50 break-words">{row.detailsKo ? '손님이 쓴 글' : '요청사항'}: {row.details || row.notes}</p>)}
          {row.planId && (
            <p className="break-all">플랜: <a href={`/my-plans/${row.planId}`} target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline">{row.planId}</a></p>
          )}
        </div>
      )}
    </>
  );
  const decision = (row: ClaimRow) => row.status === 'pending' && (
    <div className="flex flex-row sm:flex-col gap-2 sm:gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/[0.08]">
      {tab === 'claims' && (
        <button disabled={busyId === row.id || activeLive !== 'live'}
          onClick={() => handleAction('pending_free_claims', row.id, row.email, 'approved')}
          className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[15px] sm:text-sm font-semibold disabled:opacity-40 min-h-[44px] flex-1 sm:flex-none">
          {busyId === row.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          승인
        </button>
      )}
      <button disabled={busyId === row.id || activeLive !== 'live'}
        onClick={() => handleAction(tab === 'claims' ? 'pending_free_claims' : 'charter_inquiries', row.id, tab === 'claims' ? row.email : inquiryContact(row), 'rejected')}
        className="flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[15px] sm:text-sm font-semibold disabled:opacity-40 min-h-[44px] flex-1 sm:flex-none">
        <XCircle className="w-3.5 h-3.5" /> 거절
      </button>
    </div>
  );
  /** 손님이 쓴 글: 한국어가 크게, 원문은 그 아래. */
  const words = (row: ClaimRow) => {
    const wrote = row.details || row.notes || '';
    return (
      <>
        {Array.isArray(row.chosenKo) && row.chosenKo.map((line) => <p key={line} className="cs-tag break-words">{line}</p>)}
        {row.detailsKo ? <><p className="cs-say whitespace-pre-line break-words">{row.detailsKo}</p>{wrote && <details className="cs-tag"><summary className="flex min-h-[44px] cursor-pointer items-center underline underline-offset-4">손님이 쓴 글 그대로</summary><p className="whitespace-pre-line break-words font-normal leading-6">{wrote}</p></details>}</>
          : !wrote ? <p className="cs-tag">적은 글이 없어요.</p>
            : koreanOn && requests.includes(wrote) ? <KoreanFirst text={wrote} meaning={korean.of(wrote)} onRetry={korean.retry} className="cs-say whitespace-pre-line break-words" />
              : <p className="cs-say whitespace-pre-line break-words">{wrote}</p>}
      </>
    );
  };
  const answer = (row: ClaimRow, onBack?: () => void) => tab === 'inquiries' && row.status !== 'rejected' && (
    <InquiryResponsePanel
      inquiryId={row.id}
      email={row.email}
      workflow={row.responseWorkflow}
      ackWorkflow={row.ackWorkflow}
      autoAnswer={row.autoAnswer}
      short={onBack ? { onBack } : undefined}
      getIdToken={async () => {
        const token = await user?.getIdToken();
        if (!token) throw new Error('관리자 로그인이 필요합니다.');
        return token;
      }}
    />
  );
  const couponFix = (
    <>
      <p className="text-xs sm:text-xs text-white/55 mb-3">
        {couponFixCopy.summary}
      </p>
      <p className="text-xs sm:text-xs text-amber-200/80 mb-3">
        {couponFixCopy.warning}
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={couponFixInput}
          onChange={e => setCouponFixInput(e.target.value)}
          placeholder="uid 또는 이메일"
          disabled={couponFixBusy}
          className="flex-1 px-3 py-2 bg-white/[0.05] border border-white/[0.08] rounded-lg text-sm text-white placeholder:text-white/30 outline-none focus:border-emerald-400/40 disabled:opacity-40 min-h-[44px]"
        />
        <button
          type="button"
          onClick={handleCouponFix}
          disabled={couponFixBusy || !couponFixInput.trim()}
          className="px-4 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-sm font-semibold disabled:opacity-40 flex items-center justify-center gap-1.5 min-h-[44px]"
        >
          {couponFixBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Gift className="w-3.5 h-3.5" />}
          발급
        </button>
      </div>
      {couponFixResult && (
        <p className={`mt-2 text-[12px] break-words ${couponFixResult.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
          {couponFixResult.kind === 'ok' ? '성공: ' : '에러: '}{couponFixResult.msg}
        </p>
      )}
    </>
  );

  if (short) {
    return (
      <ShortClaims rows={list} other={tab === 'claims' ? inquiries : claims} tab={tab} onTab={(next) => { setTab(next); setOpenId(null); setKindFilter('all'); }}
        live={{ claims: claimsError ? 'failed' : claimsLoading ? 'checking' : claimsLive, inquiries: inquiriesError ? 'failed' : inquiriesLoading ? 'checking' : inquiriesLive }}
        onRetry={() => { if (tab === 'claims') setClaimsReloadKey((value) => value + 1); else setInquiriesReloadKey((value) => value + 1); }}
        kind={kindFilter} onKind={setKindFilter} kindLabels={KIND_LABELS} statusLabels={STATUS_LABELS} opened={opened} onOpen={setOpenId} info={info} decision={decision} answer={answer} words={words} busy={busyId !== null}
        onReject={rejectFresh}
        settings={<><RuntimeFlagsPanel onlyKeys={['inquiry_auto_ack_enabled']} /><h3 className="mt-5 pb-2 text-[15px] font-semibold text-white">가입 쿠폰을 못 받은 회원에게 주기</h3>{couponFix}</>} />
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] text-white">
      <AdminPageHeader title="신청과 문의" />
      <div className="mx-auto max-w-5xl px-4 pb-6 pt-2">
        {/* Tabs — 모바일 가로 스크롤 가능 */}
        <div className="mb-4 grid grid-cols-2 border-b border-white/[0.08] sm:flex sm:gap-2">
          {(['inquiries', 'claims'] as Tab[]).map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`flex items-center justify-center gap-2 px-2 py-2.5 text-[15px] font-semibold border-b-2 min-h-[48px] ${
                tab === t ? 'border-[#7C5CFC] text-white' : 'border-transparent text-white/55 hover:text-white/70'
              }`}>
              {TAB_LABELS[t]}
              <span className="text-xs font-medium text-slate-400">
                {tabSummary(t)}
              </span>
            </button>
          ))}
        </div>

        {/* Filter pills — 모바일 가로 스크롤 가능 */}
        <div className="flex gap-2 mb-2 overflow-x-auto -mx-3 sm:mx-0 px-3 sm:px-0 flex-nowrap pb-1">
          {(['pending', 'approved', 'responded', 'rejected', 'all'] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className={`px-4 rounded-full text-[13px] font-semibold transition-colors shrink-0 min-h-[44px] whitespace-nowrap ${
                filter === f ? 'bg-[#7C5CFC]/30 text-white' : 'bg-white/[0.05] text-white/55 hover:text-white/70'
              }`}>
              {FILTER_LABELS[f]}
            </button>
          ))}
        </div>

        {/* 문의 유형 sub-filter — 맞춤투어/버스/차터 분리 (inquiries 탭 전용) */}
        {tab === 'inquiries' && (
          <div className="flex gap-2 mb-4 overflow-x-auto -mx-3 sm:mx-0 px-3 sm:px-0 flex-nowrap pb-1">
            {(['all', 'tour_custom', 'bus', 'charter'] as const).map(k => (
              <button key={k} onClick={() => setKindFilter(k)}
                className={`min-h-[44px] px-3.5 rounded-full text-[13px] font-semibold transition-colors shrink-0 whitespace-nowrap ${
                  kindFilter === k ? 'bg-[#B668FC]/25 text-[#E4CCFF] border border-[#B668FC]/40' : 'bg-white/[0.04] text-slate-400 border border-white/[0.08]'
                }`}>
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
        )}

        {!activeError && <StaleNote state={activeLive} hasOld={!activeLoading} />}
        {activeError ? (
          <div
            role="alert"
            data-testid={`${tab}-load-error`}
            className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 sm:p-4"
          >
            <p className="text-sm font-semibold text-rose-200">
              {activeListLabel} 목록을 불러오지 못했습니다.
            </p>
            <p className="mt-1 text-xs text-white/60">
              현재 {activeListLabel} 항목이 없다는 뜻이 아닙니다. 연결 상태를 확인한 뒤 다시 불러와 주세요.
            </p>
            <button
              type="button"
              onClick={() => {
                if (tab === 'claims') setClaimsReloadKey(value => value + 1);
                else setInquiriesReloadKey(value => value + 1);
              }}
              className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-rose-300/30 bg-rose-400/10 px-4 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B668FC] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0b14]"
            >
              {activeListLabel} 목록 다시 불러오기
            </button>
          </div>
        ) : activeLoading ? (
          <p role="status" aria-live="polite" className="text-white/55 text-sm">
            {activeListLabel} 목록을 불러오는 중…
          </p>
        ) : filtered.length === 0 && activeLive !== 'live' ? (
          <p role="status" className="text-sm text-white/55">서버에 확인하는 중입니다.</p>
        ) : filtered.length === 0 ? (
          <p className="text-white/55 text-sm">{filter === 'all' ? '' : `${FILTER_LABELS[filter]} 상태의 `}{TAB_LABELS[tab]} 항목이 없습니다.</p>
        ) : (
          <div className="space-y-3">
            {filtered.map(row => (
              <div key={row.id} className={`bg-white/[0.03] border rounded-2xl p-3 sm:p-4 ${row.id === focusId ? 'border-[#B668FC]/60' : 'border-white/[0.08]'}`}>
                {row.id === focusId && <p className="mb-2 text-xs font-semibold text-[#D9A8FF]">방금 누른 {activeListLabel}</p>}
                {/* 모바일: 수직 스택 / 데스크톱: 가로 정렬 */}
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      {/* tour_custom 은 이메일 없이 전화만 가능 — 폴백 표시 */}
                      <p className="w-full min-w-0 break-all text-[15px] font-semibold text-white sm:w-auto sm:flex-1">{inquiryContact(row)}</p>
                      {tab === 'inquiries' && (
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          inquiryKind(row) === 'tour_custom' ? 'bg-[#B668FC]/20 text-[#D9A8FF]'
                          : inquiryKind(row) === 'bus' ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-white/[0.08] text-white/60'
                        }`}>
                          {KIND_LABELS[inquiryKind(row)]}
                        </span>
                      )}
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        row.status === 'pending' ? 'bg-amber-500/15 text-amber-400'
                        : row.status === 'approved' || row.status === 'responded' || row.status === 'converted' ? 'bg-emerald-500/15 text-emerald-400'
                        : row.status === 'closed' ? 'bg-white/[0.08] text-slate-300'
                        : 'bg-rose-500/15 text-rose-400'
                      }`}>
                        {STATUS_LABELS[row.status] || row.status}
                      </span>
                      <span className="text-xs text-white/55 shrink-0">{formatTs(row.createdAt)}</span>
                    </div>

                    {info(row)}
                  </div>

                  {decision(row)}
                </div>
                {answer(row)}
              </div>
            ))}
          </div>
        )}

        {tab === 'inquiries' && (
          <div className="mt-8" aria-label="문의 자동화 설정">
            <RuntimeFlagsPanel onlyKeys={['inquiry_auto_ack_enabled']} />
          </div>
        )}

        {/* 회원가입 쿠폰 0건 회원 보정 (PR #253 silent fail 사후) — 모바일 큰 입력/버튼 */}
        <details className="mt-8 border-t border-white/[0.1] pt-2">
          <summary className="flex min-h-[48px] cursor-pointer items-center text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
            가입 쿠폰을 못 받은 회원에게 주기
          </summary>
          {couponFix}
        </details>
      </div>
    </div>
  );
}
