// /admin/briefing — 어제 회사 한 장 (조종석 웹). 텔레그램 모닝브리핑과 같은 집계 API.
import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '@/hooks/useAuth';
import type { User } from 'firebase/auth';
import { adminErrorText } from '@/lib/adminErrorText';
import { booksRateNote, booksWon, type BooksRate } from '@/lib/booksRate';
import { LoadFailed } from '@/components/admin/LoadFailed';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';

interface Bucket { usd: number; count: number }
interface BriefingResponse {
  revenue: Bucket;
  trends: { week: Bucket; month: Bucket };
  byProduct: Record<string, Bucket>;
  aiPlanner: { paidCount: number; feeUsd: number };
  newUsers: number;
  errors: { total: number; bySeverity: { critical: number; high: number; medium: number; low: number }; top: { key: string; count: number }[] };
  customer: { newTickets: number; reviewsSent: number };
  meta: { excludedBypass: number; excludedCanceled: number };
  marketing: { skipped: boolean; reason?: string; visitors?: number; conversions?: number };
  exchangeRate: BooksRate;
  exchangeRateAt?: string | null;
  /** 서버가 읽지 못한 자료. 여기 있으면 그 숫자는 0 이 아니라 모르는 값이다. */
  unread?: string[];
  generatedAt: string;
}

const fmtUSD = (n: number) => `$${(n || 0).toFixed(2)}`;
const UNKNOWN = '확인 실패';
const cardStyle = { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)' };

async function fetchBriefing(user: User): Promise<BriefingResponse> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/admin-briefing', { headers: { Authorization: `Bearer ${idToken}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || '불러오기 실패');
  return json;
}

function KpiCard({ title, bucket, rate, known }: { title: string; bucket: Bucket; rate: BooksRate; known: boolean }) {
  return (
    <div className="flex items-baseline gap-3 px-4 py-3 sm:block">
      <p className="w-16 shrink-0 text-[13px] text-slate-300">{title}</p>
      <p className="text-xl font-bold tabular-nums text-white">{known ? fmtUSD(bucket.usd) : UNKNOWN}</p>
      {known && <p className="ml-auto text-right text-[13px] tabular-nums text-slate-400 sm:ml-0 sm:text-left">{rate ? `${booksWon(bucket.usd, rate)} · ` : ''}{bucket.count}건</p>}
    </div>
  );
}

function SectionTitle({ title }: { title: string }) {
  return <h2 className="text-[15px] font-bold text-white/90 mb-2 mt-6">{title}</h2>;
}

export default function AdminBriefing() {
  const { user } = useAuth();
  const [data, setData] = useState<BriefingResponse | null>(null);
  const [loading, setLoading] = useState(!!user);
  const [error, setError] = useState<string | null>(null);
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
    setLoading(true); setError(null);
    try {
      const next = await fetchBriefing(user);
      setData(next);
    } catch (e) {
      setError(adminErrorText(e));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetchBriefing(user)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((err) => { if (!cancelled) setError(adminErrorText(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user]);

  const known = (name: string) => !data?.unread?.includes(name);
  const rate = data?.exchangeRate;
  const products = data ? Object.entries(data.byProduct).filter(([, v]) => v.count > 0) : [];

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <AdminPageHeader title="어제 회사 한 장" detail="한국 시간 기준" onRefresh={reload} refreshing={loading} />
      <div className="mx-auto max-w-4xl px-4 py-4">

        {error && <p className="text-red-400 text-sm py-8">{error}</p>}
        {!data && !error && <p className="text-slate-400 py-12 text-center">{loading ? '불러오는 중...' : '데이터 없음'}</p>}

        {data && !!data.unread?.length && (
          <LoadFailed title="일부 숫자를 읽지 못했습니다." detail="'확인 실패' 로 보이는 것은 0 이라는 뜻이 아닙니다." onRetry={() => void reload()} />
        )}

        {data && (
          <>
            <SectionTitle title="매출" />
            <div className="grid grid-cols-1 divide-y divide-white/[0.08] rounded-xl border border-white/[0.08] bg-[#181b22] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <KpiCard title="어제" bucket={data.revenue} rate={rate} known={known('bookings')} />
              <KpiCard title="이번 주" bucket={data.trends.week} rate={rate} known={known('bookings')} />
              <KpiCard title="이번 달" bucket={data.trends.month} rate={rate} known={known('bookings')} />
            </div>
            <div className="rounded-2xl p-5 mt-3" style={cardStyle}>
              {products.length > 0 ? (
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-white/70">
                  {products.map(([k, v]) => <span key={k}>{k} <b className="text-white">{v.count}건</b> {fmtUSD(v.usd)}</span>)}
                </div>
              ) : <p className="text-[13px] text-slate-400">{known('bookings') ? '어제 예약 없음' : '어제 예약을 확인하지 못했습니다'}</p>}
              <p className="text-[13px] text-white/70 mt-2">AI 플래너 유료 <b className="text-white">{known('plans') ? `${data.aiPlanner.paidCount}건` : UNKNOWN}</b>{known('plans') && ` · 수수료 ${fmtUSD(data.aiPlanner.feeUsd)}`} &nbsp;·&nbsp; 신규 가입 <b className="text-white">{known('users') ? `${data.newUsers}명` : UNKNOWN}</b></p>
            </div>

            <SectionTitle title="운영" />
            <div className="rounded-2xl p-5" style={cardStyle}>
              {!known('errors') ? (
                <p className="text-[14px] text-slate-300">어제 오류를 확인하지 못했습니다</p>
              ) : data.errors.total === 0 ? (
                <p className="text-[14px] text-emerald-300">어제 오류 <b>0건</b></p>
              ) : (
                <>
                  <p className="text-[14px] text-white/80">어제 오류 <b className="text-white">{data.errors.total}건</b> <span className="text-white/50 text-[12px]">(심각 {data.errors.bySeverity.critical} · 높음 {data.errors.bySeverity.high} · 보통 {data.errors.bySeverity.medium} · 낮음 {data.errors.bySeverity.low})</span></p>
                  {data.errors.top.length > 0 && (
                    <ul className="mt-2 text-[12px] text-white/50 space-y-0.5">
                      {data.errors.top.map((t) => <li key={t.key}>· {t.key} {t.count}회</li>)}
                    </ul>
                  )}
                </>
              )}
            </div>

            <SectionTitle title="방문자" />
            <div className="rounded-2xl p-5" style={cardStyle}>
              {data.marketing && !data.marketing.skipped ? (
                <p className="text-[14px] text-white/80">어제 방문자 <b className="text-white">{(data.marketing.visitors || 0).toLocaleString()}명</b> · 결제 전환 <b className="text-white">{data.marketing.conversions || 0}건</b></p>
              ) : (
                <p className="text-[13px] text-slate-400">방문자 통계를 아직 읽지 못했습니다</p>
              )}
            </div>

            <SectionTitle title="손님" />
            <div className="rounded-2xl p-5" style={cardStyle}>
              <p className="text-[14px] text-white/80">신규 문의 <b className="text-white">{known('tickets') ? `${data.customer.newTickets}건` : UNKNOWN}</b> · 리뷰요청 발송 <b className="text-white">{known('bookings') ? `${data.customer.reviewsSent}건` : UNKNOWN}</b></p>
            </div>

            <p className="text-xs text-slate-400 mt-6">{`${booksRateNote(rate, data.exchangeRateAt)} · ${known('bookings') ? `제외 ${data.meta.excludedBypass + data.meta.excludedCanceled}건(테스트·취소) · ` : ''}${new Date(data.generatedAt).toLocaleString('ko-KR')}`}</p>
          </>
        )}
      </div>
    </div>
  );
}
