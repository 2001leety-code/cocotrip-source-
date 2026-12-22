import { useState, useEffect, useMemo } from 'react';
import { Star, Award, MessageCircle, Clock, AlertCircle, Loader2, Plus, X, ArrowRight } from 'lucide-react';
import { collection, query, where, orderBy, limit, addDoc, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { adminErrorText } from '@/lib/adminErrorText';
import { StaleNote } from '@/components/admin/StaleNote';
import { liveCount, watchFresh, type LiveState } from '@/lib/watchFresh';
import { OPEN_CS_STATUSES } from '../../../api/_shared/cs-ticket-status.js';

type CSPriority = 'low' | 'medium' | 'high' | 'critical';
type CSTicketStatus = 'open' | 'in_progress' | 'resolved';

interface CSTicket {
  id: string;
  bookingId: string;
  customer: string;
  issue: string;
  priority: CSPriority;
  status: CSTicketStatus;
  notes?: string;
  /**
   * 연관 플랜 ID — Telegram `이슈추가 plan:<planId> ...` syntax 또는
   * booking.planId 자동 폴백으로 채워짐 (PR #237 백엔드).
   * 기존 ticket 호환을 위해 옵셔널.
   */
  planId?: string;
  createdAt?: number;
  resolvedAt?: number;
  /** 상태가 비어 있어 '끝나지 않은 문의' 조회에 걸리지 않는 옛 문의. */
  unmarked?: boolean;
}

/** 저장된 상태를 화면의 세 칸으로. pending 과 상태가 빈 문의도 아직 끝나지 않았다. */
function columnFor(raw: unknown): CSTicketStatus {
  const status = String(raw || 'open').toLowerCase();
  if (status === 'in_progress') return 'in_progress';
  return OPEN_CS_STATUSES.includes(status) ? 'open' : 'resolved';
}
const PRIORITY_RANK: Record<CSPriority, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const PRIORITY_LABEL: Record<CSPriority, string> = { critical: '매우 급함', high: '급함', medium: '보통', low: '낮음' };

const PRIORITY_STYLE: Record<CSPriority, string> = {
  critical: 'bg-red-500/20 text-red-400 border-red-500/30',
  high: 'bg-orange-500/20 text-orange-400 border-orange-500/30',
  medium: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
  low: 'bg-gray-500/20 text-gray-400 border-gray-500/30',
};

interface ReviewDoc {
  authorUid?: string;
  authorName?: string;
  targetType?: string;       // 'tour' | 'driver' 등
  targetId?: string;         // tourSlug 또는 driverId
  rating?: number;
  text?: string;
  language?: string;
  status?: 'published' | 'reported';
  createdAt?: number;        // epoch ms
  driverChatId?: number;     // 기사 chat_id (선택 — 운행 → 리뷰 흐름에서 채워짐)
  driverName?: string;       // 기사 이름
  bookingId?: string;        // 연관 예약
}

interface ReviewEntry extends ReviewDoc {
  id: string;
}

interface TargetRating {
  targetId: string;
  targetType: string;
  totalReviews: number;
  averageRating: number;
  badge: 'gold' | 'silver' | 'none';
}

interface DriverRating {
  driverChatId: number;
  driverName: string;
  totalReviews: number;
  averageRating: number;
  badge: 'gold' | 'silver' | 'none';
}

const STATUS_STYLE: Record<CSTicketStatus, { label: string; color: string }> = {
  open: { label: '미해결', color: 'text-red-400' },
  in_progress: { label: '처리중', color: 'text-yellow-400' },
  resolved: { label: '해결', color: 'text-emerald-400' },
};

function StarRating({ rating }: { rating: number }) {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((s) => (
        <Star key={s} className={`w-3.5 h-3.5 ${s <= rating ? 'text-[#FBBF24] fill-[#FBBF24]' : 'text-slate-400'}`} />
      ))}
    </div>
  );
}

function badgeFor(avg: number, count: number): 'gold' | 'silver' | 'none' {
  if (count < 3) return 'none';
  if (avg >= 4.8) return 'gold';
  if (avg >= 4.5) return 'silver';
  return 'none';
}

function shortLabel(targetId: string, targetType: string): string {
  // tour slug → human label (간이 변환)
  if (!targetId) return '미지정';
  const slug = targetId.replace(/[-_]/g, ' ');
  return targetType ? `[${targetType}] ${slug}` : slug;
}

const tsToMs = (v: unknown): number | undefined => {
  if (!v) return undefined;
  if (typeof v === 'number') return v;
  const stamp = v as { toMillis?: () => number };
  return typeof v === 'object' && typeof stamp.toMillis === 'function' ? stamp.toMillis() : undefined;
};

function toTicket(id: string, data: Record<string, unknown>): CSTicket {
  return {
    id,
    bookingId: String(data.bookingId || ''),
    customer: String(data.customer || ''),
    issue: String(data.issue || ''),
    priority: (String(data.priority || '') in PRIORITY_RANK ? data.priority : 'medium') as CSPriority,
    status: columnFor(data.status),
    unmarked: !data.status,
    notes: data.notes as string | undefined,
    planId: (data.planId as string | undefined) || undefined,
    createdAt: tsToMs(data.createdAt),
    resolvedAt: tsToMs(data.resolvedAt),
  };
}

export default function ReviewManagement() {
  const [reviews, setReviews] = useState<ReviewEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewsLive, setReviewsLive] = useState<LiveState>('checking');
  const [csFilter, setCsFilter] = useState<string>('all');
  // 끝나지 않은 문의는 개수 제한 없이 따로 읽는다. 최근 100건만 읽으면 오래 걸리는 환불 문의가 목록에서 사라졌다.
  const [openTickets, setOpenTickets] = useState<CSTicket[]>([]);
  const [recentTickets, setRecentTickets] = useState<CSTicket[]>([]);
  const [openLive, setOpenLive] = useState<LiveState>('checking');
  const [recentLive, setRecentLive] = useState<LiveState>('checking');
  const recentFailed = recentLive === 'failed';
  const [csReloadKey, setCsReloadKey] = useState(0);
  const csTickets = useMemo(() => {
    // 두 목록은 따로 끊길 수 있다. 끝났는지는 서버가 확인해 준 쪽만 믿고, 멈춘 목록의 옛 상태로 되살리지 않는다.
    const recentOpen = recentTickets.filter((t) => t.status !== 'resolved');
    const recentIds = new Set(recentTickets.map((t) => t.id));
    const unresolved = openLive === 'live'
      ? [...recentOpen.filter((t) => t.unmarked && recentLive === 'live'), ...openTickets]
      : recentLive === 'live' ? [...openTickets.filter((t) => !recentIds.has(t.id)), ...recentOpen] : openTickets;
    const openIds = new Set(unresolved.map((t) => t.id));
    const resolved = recentTickets.filter((t) => t.status === 'resolved' && !openIds.has(t.id));
    return [...unresolved, ...resolved].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (b.createdAt || 0) - (a.createdAt || 0));
  }, [openTickets, recentTickets, openLive, recentLive]);

  // 신규 티켓 모달
  const [showCsModal, setShowCsModal] = useState(false);
  const [newTicket, setNewTicket] = useState<{ bookingId: string; customer: string; issue: string; priority: CSPriority }>({
    bookingId: '', customer: '', issue: '', priority: 'medium',
  });
  const [csSubmitting, setCsSubmitting] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db, 'reviews'),
      where('status', '==', 'published'),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsub = watchFresh(
      q,
      (snap) => {
        const list: ReviewEntry[] = [];
        snap.forEach((doc) => list.push({ id: doc.id, ...(doc.data() as ReviewDoc) }));
        setReviews(list);
        setLoading(false);
      },
      setReviewsLive,
      (err) => {
        console.error('[ReviewManagement] reviews listen error:', err);
        setError(adminErrorText(err));
        setLoading(false);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const tickets = collection(db, 'cs_tickets');
    const stopOpen = watchFresh(
      query(tickets, where('status', 'in', [...OPEN_CS_STATUSES])),
      (snap) => setOpenTickets(snap.docs.map((d) => toTicket(d.id, d.data()))),
      setOpenLive,
      (err) => console.error('[ReviewManagement] open cs_tickets listen error:', err),
    );
    const stopRecent = watchFresh(
      query(tickets, orderBy('createdAt', 'desc'), limit(100)),
      (snap) => setRecentTickets(snap.docs.map((d) => toTicket(d.id, d.data()))),
      setRecentLive,
      (err) => console.error('[ReviewManagement] recent cs_tickets listen error:', err),
    );
    return () => { stopOpen(); stopRecent(); };
  }, [csReloadKey]);

  async function createTicket() {
    if (!newTicket.bookingId.trim() || !newTicket.issue.trim()) return;
    setCsSubmitting(true);
    try {
      await addDoc(collection(db, 'cs_tickets'), {
        bookingId: newTicket.bookingId.trim(),
        customer: newTicket.customer.trim() || '-',
        issue: newTicket.issue.trim(),
        priority: newTicket.priority,
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setNewTicket({ bookingId: '', customer: '', issue: '', priority: 'medium' });
      setShowCsModal(false);
    } catch (err) {
      console.error('[ReviewManagement] create ticket failed:', err);
      alert('티켓 생성 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setCsSubmitting(false);
    }
  }

  async function advanceTicketStatus(t: CSTicket) {
    const next: CSTicketStatus = t.status === 'open' ? 'in_progress' : 'resolved';
    try {
      const update: Record<string, unknown> = { status: next };
      if (next === 'resolved') update.resolvedAt = serverTimestamp();
      await updateDoc(doc(db, 'cs_tickets', t.id), update);
    } catch (err) {
      console.error('[ReviewManagement] update ticket failed:', err);
      alert('상태 변경 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    }
  }

  // 기사별 평점 집계 (driverChatId 있는 리뷰만)
  const driverRatings: DriverRating[] = useMemo(() => {
    const map = new Map<number, { sum: number; count: number; name: string }>();
    reviews.forEach((r) => {
      if (!r.driverChatId) return;
      const prev = map.get(r.driverChatId) || { sum: 0, count: 0, name: r.driverName || '' };
      prev.sum += Number(r.rating || 0);
      prev.count += 1;
      if (r.driverName) prev.name = r.driverName;
      map.set(r.driverChatId, prev);
    });
    const arr: DriverRating[] = [];
    map.forEach((v, driverChatId) => {
      const avg = v.count > 0 ? v.sum / v.count : 0;
      arr.push({
        driverChatId,
        driverName: v.name || `chat:${driverChatId}`,
        totalReviews: v.count,
        averageRating: Math.round(avg * 10) / 10,
        badge: badgeFor(avg, v.count),
      });
    });
    return arr.sort((a, b) => b.averageRating - a.averageRating);
  }, [reviews]);

  // 타겟별 평점 집계
  const targetRatings: TargetRating[] = useMemo(() => {
    const map = new Map<string, { sum: number; count: number; type: string }>();
    reviews.forEach((r) => {
      const key = r.targetId || 'unknown';
      const prev = map.get(key) || { sum: 0, count: 0, type: r.targetType || '' };
      prev.sum += Number(r.rating || 0);
      prev.count += 1;
      map.set(key, prev);
    });
    const arr: TargetRating[] = [];
    map.forEach((v, targetId) => {
      const avg = v.count > 0 ? v.sum / v.count : 0;
      arr.push({
        targetId,
        targetType: v.type,
        totalReviews: v.count,
        averageRating: Math.round(avg * 10) / 10,
        badge: badgeFor(avg, v.count),
      });
    });
    return arr.sort((a, b) => b.averageRating - a.averageRating).slice(0, 10);
  }, [reviews]);

  const totalReviews = reviews.length;
  const reviewValue = (value: number | string) => (reviewsLive === 'live' ? value : liveCount(reviewsLive, 0));
  const noReviews = reviewsLive === 'live' ? '아직 리뷰 없음' : reviewsLive === 'failed' ? '불러오지 못했습니다' : '서버에 확인하는 중입니다';
  const avgAll = totalReviews > 0
    ? (reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / totalReviews).toFixed(1)
    : '0.0';

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      <StaleNote state={reviewsLive} hasOld={!loading} />

      {/* KPI Row */}
      <div className="order-first grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: '총 리뷰', value: reviewValue(totalReviews), color: 'text-blue-400' },
          { label: '평균 평점', value: reviewValue(avgAll), color: 'text-[#FBBF24]' },
          { label: '평가 기사', value: reviewValue(driverRatings.length), color: 'text-purple-400' },
          { label: '끝나지 않은 문의', value: openLive === 'live' ? csTickets.filter((t) => t.status !== 'resolved').length : liveCount(openLive, 0), color: 'text-red-400' },
        ].map((k, i) => (
          <div key={i} className="bg-[#181b22] border border-white/[0.08] rounded-xl p-3 text-center">
            <div className={`text-xl font-bold ${k.color}`}>
              {loading && k.label === '총 리뷰' ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : k.value}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">{k.label}</div>
          </div>
        ))}
      </div>

      {/* 기사별 평점 — driverChatId 필드 있는 리뷰만 집계 */}
      {driverRatings.length > 0 && (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-400" /> 기사별 평점
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {driverRatings.map((d) => (
              <div key={d.driverChatId} className="flex items-center gap-3 p-2.5 bg-[#111318] rounded-lg">
                <div className="w-9 h-9 rounded-full bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-sm font-bold text-purple-300 shrink-0">
                  {d.driverName[0] || '?'}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gray-200 truncate">{d.driverName}</span>
                    {d.badge === 'gold' && <span className="px-1.5 py-0.5 bg-[#FBBF24]/20 text-[#FBBF24] text-xs font-bold rounded border border-[#FBBF24]/30">GOLD</span>}
                    {d.badge === 'silver' && <span className="px-1.5 py-0.5 bg-gray-400/20 text-gray-300 text-xs font-bold rounded border border-gray-400/30">SILVER</span>}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <StarRating rating={Math.round(d.averageRating)} />
                    <span className="text-xs text-slate-400">{d.totalReviews}건</span>
                  </div>
                </div>
                <span className="text-lg font-bold text-purple-400">{d.averageRating}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Target Ratings (Tour/Driver별) */}
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
            <Award className="w-4 h-4 text-[#FBBF24]" /> 대상별 평점 (TOP 10)
          </h3>
          {targetRatings.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-xs">{noReviews}</div>
          ) : (
            <div className="space-y-3">
              {targetRatings.map((d) => (
                <div key={d.targetId} className="flex items-center gap-3 p-2.5 bg-[#111318] rounded-lg">
                  <div className="w-9 h-9 rounded-full bg-gray-800 flex items-center justify-center text-sm font-bold text-gray-300 shrink-0">
                    {d.targetId[0]?.toUpperCase() || '?'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gray-200 truncate">{shortLabel(d.targetId, d.targetType)}</span>
                      {d.badge === 'gold' && <span className="px-1.5 py-0.5 bg-[#FBBF24]/20 text-[#FBBF24] text-xs font-bold rounded border border-[#FBBF24]/30">GOLD</span>}
                      {d.badge === 'silver' && <span className="px-1.5 py-0.5 bg-gray-400/20 text-gray-300 text-xs font-bold rounded border border-gray-400/30">SILVER</span>}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <StarRating rating={Math.round(d.averageRating)} />
                      <span className="text-xs text-slate-400">{d.totalReviews}건</span>
                    </div>
                  </div>
                  <span className="text-lg font-bold text-[#FBBF24]">{d.averageRating}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Reviews */}
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-blue-400" /> 최근 리뷰 (50건)
          </h3>
          {reviews.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-xs">
              {loading ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : noReviews}
            </div>
          ) : (
            <div className="space-y-3 max-h-[480px] overflow-y-auto">
              {reviews.map((r) => (
                <div key={r.id} className="p-3 bg-[#111318] rounded-lg">
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs text-slate-400 bg-gray-800 px-1.5 py-0.5 rounded shrink-0">
                        {r.targetType || 'tour'}
                      </span>
                      <span className="text-xs text-gray-400 truncate">{r.authorName || '익명'}</span>
                      <span className="text-xs text-slate-400 truncate">({r.targetId || '-'})</span>
                    </div>
                  </div>
                  {r.rating && r.rating > 0 && (
                    <div className="flex items-center gap-2 mb-1">
                      <StarRating rating={r.rating} />
                    </div>
                  )}
                  {r.text && <p className="text-xs text-gray-400 line-clamp-2">{r.text}</p>}
                  <div className="flex items-center gap-1 mt-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    <span className="text-xs text-slate-400">
                      {r.language || 'en'} · {r.createdAt ? new Date(r.createdAt).toLocaleDateString('ko-KR') : '-'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* CS Kanban — cs_tickets collection 실시간 구독 (텔레그램 봇 "이슈추가 plan:<planId>" syntax 로도 생성 가능, PR #237 참조) */}
      <div className="order-first bg-[#181b22] border border-white/[0.08] rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400" /> 예약 손님 문의
          </h3>
          <div className="flex items-center gap-2">
            <div className="flex gap-1">
              {['all', 'open', 'in_progress', 'resolved'].map((f) => (
                <button
                  key={f}
                  onClick={() => setCsFilter(f)}
                  className={`px-2.5 min-h-[44px] rounded text-xs font-medium transition-colors ${
                    csFilter === f ? 'bg-[#FBBF24] text-black' : 'bg-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  {f === 'all' ? '전체' : STATUS_STYLE[f as CSTicketStatus]?.label || f}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowCsModal(true)}
              className="ml-2 flex items-center gap-1 bg-[#FBBF24] hover:bg-[#FBBF24]/90 text-black px-2.5 min-h-[44px] rounded text-xs font-bold"
            >
              <Plus className="w-3 h-3" /> 신규
            </button>
          </div>
        </div>

        {openLive !== 'failed' && !recentFailed && <StaleNote state={openLive === 'live' ? recentLive : openLive} hasOld={csTickets.length > 0} />}
        {(openLive === 'failed' || recentFailed) && (
          <div role="alert" className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
            <p className="font-semibold text-rose-200">{openLive === 'failed' ? '끝나지 않은 문의를 불러오지 못했습니다.' : '최근 문의를 불러오지 못했습니다.'}</p>
            <p className="mt-1 text-[13px] text-white/70">{openLive === 'failed' ? '문의가 없다는 뜻이 아닙니다.' : '방금 끝낸 문의가 아래에 없을 수 있습니다.'}</p>
            <button type="button" onClick={() => { setOpenLive('checking'); setRecentLive('checking'); setCsReloadKey((key) => key + 1); }} className="mt-2 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15">
              다시 불러오기
            </button>
          </div>
        )}
        {csTickets.length === 0 ? (openLive !== 'live' || recentLive !== 'live' ? (
          openLive !== 'failed' && !recentFailed && <p role="status" className="py-8 text-center text-sm text-slate-400">서버에 확인하는 중입니다.</p>
        ) : (
          <div className="text-center py-8 text-slate-400 text-xs bg-[#111318] rounded-lg">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-30" />
            <p>적어 둔 문의가 없습니다</p>
            <p className="mt-1 text-xs text-slate-400">[신규]를 누르면 직접 적을 수 있습니다</p>
          </div>
        )) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(['open', 'in_progress', 'resolved'] as CSTicketStatus[]).map((status) => {
              const tickets = csTickets.filter((t) => t.status === status);
              const columnLive = status === 'resolved' ? recentLive : openLive;
              if (csFilter !== 'all' && csFilter !== status) return null;
              return (
                <div key={status} className="space-y-2">
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`w-2 h-2 rounded-full ${status === 'open' ? 'bg-red-400' : status === 'in_progress' ? 'bg-yellow-400' : 'bg-emerald-400'}`} />
                    <span className={`text-xs font-bold ${STATUS_STYLE[status].color}`}>{STATUS_STYLE[status].label}</span>
                    <span className="text-xs text-slate-400 bg-gray-800 px-1.5 py-0.5 rounded">{columnLive === 'live' ? tickets.length : liveCount(columnLive, 0)}</span>
                  </div>
                  {tickets.map((t) => (
                    <div
                      key={t.id}
                      className={`p-3 bg-[#111318] rounded-lg border ${
                        t.planId ? 'border-cyan-500/30' : 'border-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs text-slate-400 bg-gray-800 px-1.5 py-0.5 rounded">{t.bookingId}</span>
                        <span className={`text-xs px-1.5 py-0.5 rounded border ${PRIORITY_STYLE[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</span>
                      </div>
                      <p className="text-xs text-gray-200 font-medium mb-1">{t.issue}</p>
                      {/* PR #237 후속 — 플랜 ID 가시성 (Tier 1-C UI). 기존 ticket 호환 위해 옵셔널 */}
                      <div className="text-xs mb-1">
                        <span className="text-slate-400">플랜 ID: </span>
                        {t.planId ? (
                          <a
                            href={`/my-plans/${t.planId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-cyan-300 hover:text-cyan-200 underline font-mono"
                            title="플랜 상세 페이지 열기"
                          >
                            {t.planId}
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-400">{t.customer}</span>
                        {t.status !== 'resolved' && (
                          <button
                            disabled={openLive !== 'live'}
                            onClick={() => advanceTicketStatus(t)}
                            className="disabled:opacity-40 min-h-[44px] px-2 -mr-2 text-[13px] font-semibold text-violet-200 hover:underline flex items-center gap-0.5"
                          >
                            {t.status === 'open' ? '처리 시작' : '해결 완료'} <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {t.createdAt && (
                        <div className="text-xs text-slate-400 mt-1">
                          {new Date(t.createdAt).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      )}
                    </div>
                  ))}
                  {tickets.length === 0 && csFilter === 'all' && (
                    <div className="p-4 text-center text-slate-400 text-xs bg-[#111318] rounded-lg">{columnLive === 'live' ? '없음' : liveCount(columnLive, 0)}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 신규 CS 티켓 모달 */}
      {showCsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-bold text-white">새 문의 적기</h2>
              <button onClick={() => setShowCsModal(false)} className="text-gray-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 mb-1 block">예약번호</label>
                <input
                  type="text"
                  placeholder="CT-20260502-123"
                  value={newTicket.bookingId}
                  onChange={(e) => setNewTicket({ ...newTicket, bookingId: e.target.value })}
                  className="w-full bg-[#111318] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FBBF24]"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 mb-1 block">고객명</label>
                <input
                  type="text"
                  placeholder="(선택)"
                  value={newTicket.customer}
                  onChange={(e) => setNewTicket({ ...newTicket, customer: e.target.value })}
                  className="w-full bg-[#111318] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FBBF24]"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 mb-1 block">우선순위</label>
                <select
                  value={newTicket.priority}
                  onChange={(e) => setNewTicket({ ...newTicket, priority: e.target.value as CSPriority })}
                  className="w-full bg-[#111318] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FBBF24]"
                >
                  <option value="low">low — 일반 문의</option>
                  <option value="medium">medium — 응대 필요</option>
                  <option value="high">high — 긴급</option>
                  <option value="critical">critical — 환불/분쟁</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-400 mb-1 block">이슈 내용</label>
                <textarea
                  rows={3}
                  placeholder="ex) 픽업 시간 30분 지연 / 차량 에어컨 불량 / 결제 금액 오차"
                  value={newTicket.issue}
                  onChange={(e) => setNewTicket({ ...newTicket, issue: e.target.value })}
                  className="w-full bg-[#111318] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FBBF24] resize-none"
                />
              </div>

              <button
                onClick={createTicket}
                disabled={csSubmitting || !newTicket.bookingId.trim() || !newTicket.issue.trim()}
                className="w-full min-h-[44px] bg-[#FBBF24] hover:bg-[#FBBF24]/90 text-black rounded-lg text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {csSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                티켓 생성
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
