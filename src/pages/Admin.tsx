import { useMemo, useState, useEffect, useEffectEvent, useRef, useSyncExternalStore } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { MoodTopupModal } from '@/components/admin/MoodTopupModal';
import { MoodAccessManager } from '@/components/admin/MoodAccessManager';
import { DispatchMembersManager } from '@/components/admin/DispatchMembersManager';
import { MoodPlacesManager } from '@/components/admin/MoodPlacesManager';
import { useLanguage } from '@/hooks/useLanguage';
import { db } from '@/lib/firebase';
import { addDoc, collection, serverTimestamp, query, orderBy } from 'firebase/firestore';
import { toast, Toaster } from 'sonner';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortMenu } from '@/components/short/ShortMenu';
import { keysAreReady, onControlLock } from '@/lib/controlLockState';
import { ShortWarn } from '@/components/short/ShortParts';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useMoneyMenus } from '@/hooks/useQuotesOn';
import { useShortView } from '@/lib/shortView';
import { watchFresh } from '@/lib/watchFresh';
import { adminErrorText } from '@/lib/adminErrorText';
import { bucketMoney, leftOut, type MoneyBucket } from '@/lib/booksRate';
import { addBooking } from '../../api/_shared/booking-amount.js';

interface Booking {
  id: string;
  [key: string]: unknown;
}

interface VisitorBucket { uniqueVisitors: number; pageviews: number }
interface VisitorData {
  today: VisitorBucket; week: VisitorBucket; month: VisitorBucket;
  topPages: { path: string; pageviews: number }[];
  excludedAdmin: string | null;
}

type AdminUser = { getIdToken(): Promise<string> };

async function fetchVisitorData(user: AdminUser): Promise<VisitorData> {
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/admin-posthog-visitors', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const json = await resp.json();
  if (!json.ok) throw new Error(json.code === 'POSTHOG_DISABLED' ? '방문자 통계가 연결되지 않았습니다' : (json.error || 'unknown'));
  return json.data as VisitorData;
}

interface BookingFetchResult {
  list: Booking[];
  total: number;
  headers: string[];
}

async function fetchAdminBookings(user: AdminUser): Promise<BookingFetchResult> {
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/admin-bookings', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = await resp.json();
  if (data.error) throw new Error(data.error);
  const payload = data.data || data;
  const list: Booking[] = payload.bookings || data.bookings || [];
  const keys = list.length > 0 ? Object.keys(list[0]).filter((k) => k !== 'id') : [];
  const memoKey = keys.find((k) => /memo|메모/i.test(k));
  const sliced = keys.slice(0, 8);
  const headers = memoKey && !sliced.includes(memoKey) ? [...sliced, memoKey] : sliced;
  return { list, total: payload.total || data.total || list.length, headers };
}

export default function Admin() {
  const { user, loading, error } = useAuth();
  const { t } = useLanguage();
  const ta = t.admin;
  const short = useShortView();
  const menus = useMoneyMenus();
  const keysReady = useSyncExternalStore(onControlLock, keysAreReady, () => false);

  // ── 무드 선불 충전 모달 (어드민 인라인 — /mood 이동 없이 여기서 충전) ──
  const [moodTopupOpen, setMoodTopupOpen] = useState(false);
  // ── MOOD 접근 관리 · 주소록 모달 (어드민 인라인) ──
  const [moodAccessOpen, setMoodAccessOpen] = useState(false);
  const [driversOpen, setDriversOpen] = useState(false);
  const [moodPlacesOpen, setMoodPlacesOpen] = useState(false);
  useBackCloses(short && moodTopupOpen, () => setMoodTopupOpen(false));
  useBackCloses(short && moodAccessOpen, () => setMoodAccessOpen(false));
  useBackCloses(short && driversOpen, () => setDriversOpen(false));
  useBackCloses(short && moodPlacesOpen, () => setMoodPlacesOpen(false));

  // ── Tour creation form ──
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState<number>(0);
  const [totalSeats, setTotalSeats] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ── Booking list (Firestore) ──
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingHeaders, setBookingHeaders] = useState<string[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(Boolean(user && !loading));
  const [totalBookings, setTotalBookings] = useState(0);
  const [bookingsFailed, setBookingsFailed] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const pushSending = useRef(false); // 화면이 다시 그려지기 전의 두 번째 누름까지 막는다

  // ── 방문자 통계 (PostHog, 본인 제외) ──
  const [visitors, setVisitors] = useState<VisitorData | null>(null);
  const [visitorsLoading, setVisitorsLoading] = useState(Boolean(user));
  const [visitorsError, setVisitorsError] = useState<string | null>(null);
  const [previousUser, setPreviousUser] = useState(user);
  const [previousAuthLoading, setPreviousAuthLoading] = useState(loading);
  if (previousUser !== user || previousAuthLoading !== loading) {
    setPreviousUser(user);
    setPreviousAuthLoading(loading);
    if (user && previousUser !== user) {
      setVisitorsLoading(true);
      setVisitorsError(null);
    }
    if (user && !loading && (previousUser !== user || previousAuthLoading !== loading)) setLoadingBookings(true);
  }

  const loadVisitors = async () => {
    if (!user) return;
    setVisitorsLoading(true);
    setVisitorsError(null);
    try {
      setVisitors(await fetchVisitorData(user));
    } catch (err) {
      setVisitorsError(adminErrorText(err));
    } finally {
      setVisitorsLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchVisitorData(user)
      .then((data) => { if (!cancelled) setVisitors(data); })
      .catch((err) => { if (!cancelled) setVisitorsError(adminErrorText(err)); })
      .finally(() => { if (!cancelled) setVisitorsLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  const handleTestPush = async () => {
    if (!user || pushSending.current) return;
    pushSending.current = true;
    setPushTesting(true);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/admin-test-push', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || 'send failed');
      const r = data.data;
      toast.success(`기기 ${r.total}대 중 ${r.sent}대에 시험 알림을 보냈습니다`);
    } catch (err) {
      toast.error(`시험 알림을 보내지 못했습니다. ${adminErrorText(err)}`);
    } finally {
      pushSending.current = false;
      setPushTesting(false);
    }
  };

  const canSubmit = useMemo(() => {
    return (
      !loading &&
      !!user &&
      title.trim().length > 0 &&
      description.trim().length > 0 &&
      Number.isFinite(price) &&
      price >= 0 &&
      Number.isFinite(totalSeats) &&
      totalSeats > 0
    );
  }, [loading, user, title, description, price, totalSeats]);

  const fetchBookings = async () => {
    if (!user) return;
    setLoadingBookings(true);
    try {
      const data = await fetchAdminBookings(user);
      setBookings(data.list);
      setTotalBookings(data.total);
      setBookingsFailed(false);
      if (data.list.length > 0) setBookingHeaders(data.headers);
    } catch (err) {
      console.error('Failed to fetch bookings:', err);
      setBookingsFailed(true);
      toast.error(ta.toasts.bookingsLoadFailed);
    } finally {
      setLoadingBookings(false);
    }
  };

  const showBookingsLoadError = useEffectEvent(() => toast.error(ta.toasts.bookingsLoadFailed));

  useEffect(() => {
    if (!user || loading) return;
    let cancelled = false;
    void fetchAdminBookings(user)
      .then((data) => {
        if (cancelled) return;
        setBookings(data.list);
        setTotalBookings(data.total);
        setBookingsFailed(false);
        if (data.list.length > 0) setBookingHeaders(data.headers);
      })
      .catch(() => {
        if (cancelled) return;
        setBookingsFailed(true);
        showBookingsLoadError();
      })
      .finally(() => { if (!cancelled) setLoadingBookings(false); });
    return () => { cancelled = true; };
  }, [user, loading]);

  // ── 결제 KPI + 입금 확인 대기 (pending_bookings 실시간, AdminPayments 와 동일 컬렉션) ──
  interface PendingRow {
    id: string; bookingRef?: string; customerEmail?: string; priceUSD?: string | null;
    status?: string; paymentMethod?: string; paypalTransactionId?: string;
    createdAt?: { toMillis(): number }; confirmedAt?: { toMillis(): number }; refundedAt?: { toMillis(): number };
  }
  const [pending, setPending] = useState<PendingRow[]>([]);
  // null = 아직 모름, 'failed' = 읽기 실패. 둘 다 '0건' 으로 보이면 안 된다.
  const [pendingState, setPendingState] = useState<'loading' | 'waiting' | 'ready' | 'failed'>('loading');
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'pending_bookings'), orderBy('createdAt', 'desc'));
    const unsub = watchFresh(
      q,
      (snap) => {
        setNowMs(Date.now());
        setPending(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })) as PendingRow[]);
      },
      // 서버와 맞는 자료일 때만 숫자를 말한다. 끊긴 채 남은 옛 목록으로 '0건' 이라고 하지 않는다.
      (state) => setPendingState(state === 'live' ? 'ready' : state === 'failed' ? 'failed' : 'waiting'),
      (err) => console.error('[admin] pending_bookings listen error:', err),
    );
    return () => unsub();
  }, [user]);

  const kpi = useMemo(() => {
    const isTest = (b: PendingRow) =>
      b.paymentMethod === 'admin-bypass'
      || String(b.paypalTransactionId || '').startsWith('ADMIN-BYPASS-')
      || String(b.id || '').startsWith('ADMIN-BYPASS-');
    const ymd = (ms?: number) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const todayStr = ymd(nowMs);
    const monthStr = todayStr.slice(0, 7);
    const sumUp = (rows: PendingRow[]) => { const bucket: MoneyBucket = { usd: 0, count: 0 }; for (const b of rows) addBooking(bucket, { amountUSD: b.priceUSD }); return bucket; };
    const real = pending.filter((b) => !isTest(b));
    const awaiting = real.filter((b) => b.status === 'AWAITING_VERIFICATION');
    const paidToday = real.filter((b) => b.status === 'CONFIRMED' && ymd(b.confirmedAt?.toMillis()) === todayStr);
    const refundToday = real.filter((b) => b.status === 'REFUNDED' && ymd(b.refundedAt?.toMillis()) === todayStr);
    const monthRevenue = real.filter((b) => b.status === 'CONFIRMED' && ymd(b.confirmedAt?.toMillis()).slice(0, 7) === monthStr);
    return {
      paidTodayCount: paidToday.length, paidToday: sumUp(paidToday),
      awaitingCount: awaiting.length, awaiting,
      refundTodayCount: refundToday.length, monthRevenue: sumUp(monthRevenue),
      testCount: pending.length - real.length,
    };
  }, [pending, nowMs]);

  const handleCreateTour = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error(ta.toasts.loginFirst);
      return;
    }
    if (!title.trim() || !description.trim()) {
      toast.error(ta.toasts.emptyFields);
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      toast.error(ta.toasts.invalidPrice);
      return;
    }
    if (!Number.isFinite(totalSeats) || totalSeats <= 0) {
      toast.error(ta.toasts.invalidSeats);
      return;
    }

    try {
      setIsSubmitting(true);
      const payload = {
        title: title.trim(),
        description: description.trim(),
        price: Number(price),
        totalSeats: Number(totalSeats),
        currentBookings: 0,
        createdAt: serverTimestamp(),
      };

      await addDoc(collection(db, 'tours'), payload);
      toast.success(ta.toasts.tourCreated);

      setTitle('');
      setDescription('');
      setPrice(0);
      setTotalSeats(0);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : ta.toasts.tourCreateFailed;
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const known = pendingState === 'ready';
  const unknownValue = pendingState === 'failed' ? '확인 실패' : '…';
  const unknownMeta = pendingState === 'failed' ? '0건이라는 뜻이 아닙니다' : pendingState === 'waiting' ? '서버 연결을 기다리는 중' : '불러오는 중';
  const statusCards = [
    {
      label: '입금 확인 대기',
      value: known ? `${kpi.awaitingCount}건` : unknownValue,
      meta: !known ? unknownMeta : kpi.awaitingCount > 0 ? '눌러서 확인하기' : '대기 없음',
      href: '/admin/payments',
      strong: known && kpi.awaitingCount > 0,
    },
    {
      label: '오늘 실결제',
      value: known ? `${kpi.paidTodayCount}건` : unknownValue,
      meta: known ? [bucketMoney(kpi.paidToday, (usd) => `$${usd.toLocaleString()}`), leftOut(kpi.paidToday.unknown)].filter(Boolean).join(' · ') : unknownMeta,
      href: '/admin/payments?status=CONFIRMED',
      strong: false,
    },
    {
      label: '오늘 환불',
      value: known ? `${kpi.refundTodayCount}건` : unknownValue,
      meta: known ? '시험 결제는 뺐습니다' : unknownMeta,
      href: '/admin/payments?status=REFUNDED',
      strong: false,
    },
    {
      label: '이번 달 매출',
      value: known ? bucketMoney(kpi.monthRevenue, (usd) => `$${Math.round(usd).toLocaleString()}`) : unknownValue,
      meta: known ? ['확정된 결제 합계', leftOut(kpi.monthRevenue.unknown)].filter(Boolean).join(' · ') : unknownMeta,
      href: '/admin/sales',
      strong: false,
    },
  ];

  // 자주 쓰는 순서. 아래 메뉴(오늘·예약·문의·결제)에 있는 화면도 이름으로 찾을 수 있게 남긴다.
  const menuSections: { title: string; items: { title: string; desc: string; href?: string; onOpen?: () => void }[] }[] = [
    {
      title: '예약과 손님',
      items: [
        { href: '/admin/ai-center', title: 'AI 운영센터', desc: '오늘 할 일, 예약, 문의를 한 화면에서' },
        { href: '/admin/calendar', title: '예약 캘린더', desc: '날짜별 예약, 차량 배정' },
        { href: '/admin/all-bookings', title: '모든 예약', desc: '코코트립과 MOOD 예약을 함께' },
        { href: '/admin/claims', title: '신청과 문의', desc: '홈페이지 문의, 무료 플랜 신청' },
        { href: '/admin/payments', title: '결제', desc: '입금 확인, 환불' },
        { href: '/admin/payment-reviews', title: '금액이 안 맞는 결제', desc: '확정하지 않고 멈춰 둔 주문' },
        { href: '/admin/reviews', title: '후기 관리', desc: '후기 확인과 공개 여부' },
        { href: '/admin/community', title: '커뮤니티 관리', desc: '신고된 글과 확인할 글' },
        { href: '/admin/ops', title: '배차와 정산', desc: '기사 배정, 기사 연락, 후기와 문의' },
        { onOpen: () => setDriversOpen(true), title: '배차 바로가기', desc: '알림 받을 기사님 초대' },
      ],
    },
    {
      title: '돈',
      items: [
        { href: '/admin/sales', title: '매출', desc: '기간별 매출과 환불' },
        { href: '/admin/ops?tab=profit', title: '손익과 세무 자료', desc: '엑셀로 내려받기' },
        { href: '/admin/reconciliation', title: '정산과 복구', desc: '빠진 메일 다시 보내기, 예상 금액 정산' },
        { href: '/admin/coupons', title: '쿠폰 발행', desc: '손님에게 쿠폰 주기' },
        { href: '/admin/promo-stats', title: '쿠폰 사용 현황', desc: '발급한 수와 쓴 수' },
      ],
    },
    {
      title: 'MOOD',
      items: [
        { onOpen: () => setMoodTopupOpen(true), title: '선불 잔액 충전', desc: '입금 확인 후 잔액 넣기' },
        { onOpen: () => setMoodAccessOpen(true), title: '접근 관리', desc: '조회·충전할 수 있는 이메일' },
        { onOpen: () => setMoodPlacesOpen(true), title: '주소록', desc: '자주 가는 곳' },
      ],
    },
    {
      title: '상품과 글',
      items: [
        { href: '/admin/products', title: '상품 관리', desc: '투어 상품 올리고 고치기' },
        { href: '/admin/availability', title: '투어 가능한 날', desc: '날짜별로 받을지 막을지' },
        { href: '/admin/zone-courses', title: '지역 코스', desc: 'AI 플래너가 쓰는 코스' },
        { href: '/admin/translations', title: '번역 고치기', desc: '영어·일본어·중국어 문구' },
        { href: '/admin/teach', title: '봇 가르치기', desc: '못 답한 질문에 답 가르치기' },
      ],
    },
    {
      title: '살펴보기',
      items: [
        { href: '/admin/briefing', title: '어제 회사 한 장', desc: '어제 매출, 오류, 손님' },
        { href: '/admin/decisions', title: '결정할 일', desc: '사이트가 알린 것 확인' },
        { href: '/admin/analytics', title: '통계', desc: '손님이 어디서 와서 무엇을 봤는지' },
        { href: '/admin/plans', title: 'AI 플랜 찾기', desc: '이메일이나 플랜 번호로 찾기' },
        { href: '/admin/quality', title: 'AI 플랜 품질', desc: '지역별로 약한 부분' },
        { href: '/admin/intent-classifier', title: '수정 요청 분류', desc: 'AI가 요청을 맞게 알아들었는지' },
        ...(keysReady ? [{ href: '/admin/keys', title: '들어올 수 있는 기기', desc: '지문으로 열기, 비상 번호' }] : []),
      ],
    },
  ];

  const handleTestPushClick = () => {
    if (pushSending.current) return;
    if (!window.confirm('알림을 등록해 둔 내 기기 모두에 시험 알림을 보냅니다. 보낼까요?')) return;
    void handleTestPush();
  };

  const visitorsView = visitorsError ? (
    <p role="alert" className="border-l-2 border-amber-300 pl-3 text-sm leading-6 text-amber-100">
      방문자 수를 불러오지 못했습니다. {visitorsError}
    </p>
  ) : visitors ? (
    <>
      <dl className="grid grid-cols-3 gap-4 border-y border-white/[0.08] py-3">
        {([
          ['오늘', visitors.today.uniqueVisitors],
          ['최근 7일', visitors.week.uniqueVisitors],
          ['최근 30일', visitors.month.uniqueVisitors],
        ] as const).map(([label, value]) => (
          <div key={label}>
            <dt className="text-[13px] text-slate-300">{label}</dt>
            <dd className="mt-0.5 text-lg font-bold tabular-nums text-white">{Number(value).toLocaleString()}명</dd>
          </div>
        ))}
      </dl>
      {visitors.topPages.length > 0 ? (
        <div className="pt-3">
          <h3 className="text-[13px] text-slate-300">많이 본 페이지</h3>
          <ol className="mt-1">
            {visitors.topPages.map((p) => (
              <li key={p.path} className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
                <span className="min-w-0 break-all text-slate-300">{p.path}</span>
                <span className="shrink-0 tabular-nums text-slate-400">{p.pageviews.toLocaleString()}번</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {visitors.excludedAdmin ? <p className="mt-2 text-xs text-slate-400">내가 본 것은 뺐습니다.</p> : null}
    </>
  ) : visitorsLoading ? (
    <p role="status" className="py-3 text-sm text-slate-400">불러오는 중입니다.</p>
  ) : null;
  const sheetView = (
    <>
      <button type="button" onClick={fetchBookings} disabled={loadingBookings}
        className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 px-3 text-[13px] font-semibold text-slate-200 hover:bg-white/[0.06] disabled:opacity-50">
        <RefreshCw className={`h-3.5 w-3.5 ${loadingBookings ? 'animate-spin' : ''}`} aria-hidden="true" />
        {ta.bookings.refresh}
      </button>
      {bookingsFailed && bookings.length > 0 && !loadingBookings ? (
        <p role="alert" className="mb-2 border-l-2 border-rose-400 pl-3 text-sm leading-6 text-rose-100">새로 불러오지 못했습니다. 아래는 예전에 불러온 목록입니다.</p>
      ) : null}
      {loadingBookings ? (
        <p className="py-4 text-sm text-slate-400">{ta.loading}</p>
      ) : bookingsFailed && bookings.length === 0 ? (
        <p role="alert" className="py-4 text-sm text-rose-200">예약 목록을 불러오지 못했습니다. 예약이 없다는 뜻이 아닙니다.</p>
      ) : bookings.length === 0 ? (
        <p className="py-4 text-sm text-slate-400">{ta.bookings.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.03] text-slate-300">
                {bookingHeaders.map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2.5 text-left font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {bookings.map((b) => (
                <tr key={b.id}>
                  {bookingHeaders.map((h) => (
                    <td key={h} className="max-w-[220px] truncate px-3 py-2.5 text-slate-200">{String(b[h] || '-')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
  const tourForm = (
    <form onSubmit={handleCreateTour} className="space-y-5">
      <div>
        <label className="mb-2 block text-sm font-bold text-slate-300">
          {ta.tourForm.titleLabel}
        </label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-slate-100 outline-none transition-all placeholder:text-slate-600 focus:border-violet-300/60 focus:ring-2 focus:ring-violet-300/10"
          placeholder={ta.tourForm.titlePlaceholder}
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-bold text-slate-300">
          {ta.tourForm.descriptionLabel}
        </label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-slate-100 outline-none transition-all placeholder:text-slate-600 focus:border-violet-300/60 focus:ring-2 focus:ring-violet-300/10"
          rows={4}
          placeholder={ta.tourForm.descriptionPlaceholder}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-2 block text-sm font-bold text-slate-300">
            {ta.tourForm.priceLabel}
          </label>
          <input
            type="number"
            value={price}
            onChange={(e) => setPrice(parseFloat(e.target.value || '0'))}
            className="w-full rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-slate-100 outline-none transition-all focus:border-violet-300/60 focus:ring-2 focus:ring-violet-300/10"
            min={0}
          />
        </div>

        <div>
          <label className="mb-2 block text-sm font-bold text-slate-300">
            {ta.tourForm.seatsLabel}
          </label>
          <input
            type="number"
            value={totalSeats}
            onChange={(e) => setTotalSeats(parseFloat(e.target.value || '0'))}
            className="w-full rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-slate-100 outline-none transition-all focus:border-violet-300/60 focus:ring-2 focus:ring-violet-300/10"
            min={1}
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={!canSubmit || isSubmitting}
        className="w-full rounded-xl bg-violet-500 px-4 py-3 font-bold text-white transition-colors hover:bg-violet-400 disabled:opacity-50"
      >
        {isSubmitting ? ta.tourForm.submitting : ta.tourForm.submit}
      </button>
    </form>
  );
  const modals = (
    <>
      <MoodTopupModal open={moodTopupOpen} onClose={() => setMoodTopupOpen(false)} />
      <MoodAccessManager open={moodAccessOpen} onClose={() => setMoodAccessOpen(false)} />
      {driversOpen && <DispatchMembersManager onClose={() => setDriversOpen(false)} />}
      <MoodPlacesManager open={moodPlacesOpen} onClose={() => setMoodPlacesOpen(false)} />
    </>
  );

  if (short) {
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100" translate="no">
        <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
        <AdminPageHeader title="전체 메뉴" showBack={false} />
        <main className="cs-main">
          {error ? <ShortWarn>{error}</ShortWarn> : null}
          <ShortMenu cards={statusCards} failed={pendingState === 'failed'} visitors={visitorsError ? 'failed' : visitors ? visitors.today.uniqueVisitors : null}
            open={{ drivers: () => setDriversOpen(true), topup: () => setMoodTopupOpen(true), access: () => setMoodAccessOpen(true), places: () => setMoodPlacesOpen(true) }}
            visitorsView={<>{visitorsView}<button type="button" onClick={loadVisitors} disabled={visitorsLoading} className="cg-button mt-3 w-full">{visitorsLoading ? '읽는 중' : '다시 읽기'}</button></>} sheetView={sheetView} tourForm={tourForm} onTestPush={handleTestPushClick} pushTesting={pushTesting} quotes={menus.quotes} paypal={menus.paypal} />
        </main>
        {modals}
      </div>
    );
  }

  // ⚠️ 자체 loading 게이트 제거 (2026-07-03) — 인증 게이트는 AdminRoute가 이미 담당.
  // 여기서 또 useAuth loading을 기다리면 "불러오는 중..."에 갇히는 화면이 생김(prod 재현).
  // 데이터 fetch effect들은 user && !loading 가드가 있어 콘솔 셸을 즉시 그려도 안전.
  return (
    // translate="no": 어드민은 운영자 전용(번역 무의미) — 브라우저 자동번역기가
    // 텍스트 노드를 바꿔치기해 React removeChild 충돌("예기치 않은 오류")을 일으키던 것 원천 차단.
    // 사용자 페이지는 i18n 언어선택기 제공하므로 전역 아닌 어드민만 차단.
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100" translate="no">
      <Toaster position="top-center" richColors mobileOffset={{ top: 64 }} />
      <AdminPageHeader title="전체 메뉴" showBack={false} />
      <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-4">
        {error ? (
          <p role="alert" className="border-l-2 border-rose-400 pl-3 text-sm text-rose-100">{error}</p>
        ) : null}

        <section aria-label="결제 요약">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/[0.08] sm:grid-cols-4">
            {statusCards.map((card) => (
              <Link key={card.label} to={card.href} className="block bg-[#181b22] px-4 py-3 hover:bg-[#1e222b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-300">
                <div className="text-[13px] text-slate-300"><span>{card.label}</span></div>
                <p className={`mt-1 text-[22px] font-bold leading-tight tabular-nums ${card.strong ? 'text-amber-200' : 'text-white'}`}>{card.value}</p>
                <p className="mt-0.5 text-xs text-slate-400">{card.meta}</p>
              </Link>
            ))}
          </div>
          {pendingState === 'failed' ? (
            <p role="alert" className="mt-3 border-l-2 border-rose-400 pl-3 text-sm leading-6 text-rose-100">
              입금 대기 목록을 불러오지 못했습니다. 대기가 없다는 뜻이 아니니 앱을 다시 열거나 결제 화면에서 확인해 주세요.
            </p>
          ) : null}
          {known && kpi.awaiting.length > 0 ? (
            <ul className="mt-2 divide-y divide-white/[0.08]">
              {kpi.awaiting.slice(0, 3).map((b) => (
                <li key={b.id}>
                  <Link to="/admin/payments" className="flex min-h-[56px] items-center gap-3 py-2 hover:bg-white/[0.04]">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-white">{b.customerEmail || '이메일 없음'}</span>
                      <span className="block truncate text-xs text-slate-400">{b.bookingRef || b.id}</span>
                    </span>
                    <span className="shrink-0 text-[15px] font-semibold tabular-nums text-amber-200">{b.priceUSD ? `$${b.priceUSD}` : '-'}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {menuSections.map((section) => (
            <section key={section.title}>
              <h2 className="mb-1 text-[15px] font-bold text-white">{section.title}</h2>
              <ul className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
                {section.items.map((item) => {
                  const inner = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold text-slate-100">{item.title}</span>
                        <span className="block truncate text-[13px] text-slate-400">{item.desc}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                    </>
                  );
                  const rowClass = 'flex min-h-[56px] w-full items-center gap-3 py-2 text-left hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-300';
                  return (
                    <li key={item.title}>
                      {item.href
                        ? <Link to={item.href} className={rowClass}>{inner}</Link>
                        : <button type="button" onClick={item.onOpen} className={rowClass}>{inner}</button>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-white">홈페이지 방문자</h2>
            <button type="button" onClick={loadVisitors} disabled={visitorsLoading} aria-label="방문자 새로고침"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 hover:bg-white/[0.07] disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${visitorsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
          {visitorsView}
        </section>

        <section className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
          <details className="group">
            <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-slate-100">구글 시트 예약 원본</span>
                <span className="block text-[13px] text-slate-400">
                  {loadingBookings ? '불러오는 중' : bookingsFailed ? '확인 실패' : ta.bookings.count.replace('{n}', String(totalBookings))}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-500 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="pb-4">
              {sheetView}
            </div>
          </details>

          <div>
            <button type="button" onClick={() => setShowForm(!showForm)} aria-expanded={showForm}
              className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left">
              <span className="min-w-0 flex-1 text-[15px] font-semibold text-slate-100">{ta.tourForm.header}</span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 ${showForm ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          {showForm && (
            <div className="pb-4 pt-2">
              {tourForm}
            </div>
          )}
          </div>

          <button type="button" onClick={handleTestPushClick} disabled={pushTesting}
            className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left disabled:opacity-50">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-slate-100">{pushTesting ? '보내는 중입니다' : '홈페이지 알림 시험하기'}</span>
              <span className="block text-[13px] text-slate-400">알림을 등록해 둔 내 기기 모두에 갑니다</span>
            </span>
          </button>
        </section>
      </div>

      {modals}
    </div>
  );
}
