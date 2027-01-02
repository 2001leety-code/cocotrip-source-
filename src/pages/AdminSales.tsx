// /admin/sales — 매출 대시보드. KPI + 일별 추이 + 상품별 분포 + 최근 예약 리스트.
import { useEffect, useMemo, useState, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { AffiliatePerformance } from '@/components/admin/AffiliatePerformance';
import { adminErrorText } from '@/lib/adminErrorText';
import { booksRateNote, bucketMoney, bucketWon, dueIn, leftOut, wonFirst, type BooksRate, type MoneyBucket as Bucket } from '@/lib/booksRate';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ShortSales } from '@/components/short/ShortSales';
import { ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

export interface DailyEntry extends Bucket { date: string }
export interface RecentEntry {
  bookingRef: string;
  tourDate: string;
  productType: string;
  productLabel?: string;
  paxCount: number;
  /** null = 달러 금액을 모른다. 그때는 적힌 원화를 보인다 */
  amountUSD: number | null;
  amountKRW?: number | null;
  /** 금액 가운데 만나는 날 받는 잔금(원)과, 그 가운데 아직 안 받은 것 */
  balanceKRW?: number;
  dueKRW?: number;
  status: string;
  customerEmail: string;
  createdAt: string | null;
}
interface ExcludedMeta {
  adminBypass: number;
  canceled: number;
}
export interface SalesResponse {
  kpi: { today: Bucket; week: Bucket; month: Bucket; ytd: Bucket };
  daily: DailyEntry[];
  byProduct: Record<string, Bucket>;
  recent: RecentEntry[];
  /** 실제로 받은 환율. 못 받았으면 null — 달러만 보인다. */
  exchangeRate: BooksRate;
  exchangeRateAt?: string | null;
  totalBookings: number;
  // A1-7-1 (2026-05-24): 매출 집계에서 제외된 건수 — 운영자 본인 테스트 결제 + 취소.
  // 서버 응답이 구버전이면 undefined.
  excluded?: ExcludedMeta;
  generatedAt: string;
}

const fmtUSD = (n: number) => `$${n.toFixed(2)}`;
const fmtCount = (n: number) => n.toLocaleString();

const cardStyle = {
  background: 'rgba(255,255,255,0.04)',
  border: '1px solid rgba(255,255,255,0.10)',
};

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string; label: string }> = {
    CONFIRMED: { bg: 'rgba(16,185,129,0.15)', color: '#6EE7B7', label: '확정' },
    CANCELED:  { bg: 'rgba(248,113,113,0.15)', color: '#FCA5A5', label: '취소' },
    confirmed: { bg: 'rgba(16,185,129,0.15)', color: '#6EE7B7', label: '확정' }, // 손으로 넣은 예약은 소문자로 적힌다
    cancelled: { bg: 'rgba(248,113,113,0.15)', color: '#FCA5A5', label: '취소' },
  };
  const s = map[status] || { bg: 'rgba(255,255,255,0.06)', color: '#cbd5e1', label: status };
  return (
    <span
      className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold"
      style={{ background: s.bg, color: s.color }}
    >
      {s.label}
    </span>
  );
}

function KpiCard({ title, bucket, rate }: { title: string; bucket: Bucket; rate: BooksRate }) {
  return (
    <div className="rounded-2xl p-5" style={cardStyle}>
      <p className="text-xs font-semibold text-white/50 mb-2 uppercase tracking-wider">{title}</p>
      <p className="text-[24px] font-black text-white tabular-nums">{bucketMoney(bucket, fmtUSD)}</p>
      <p className="text-[12px] text-white/50 tabular-nums mt-1">
        {bucketWon(bucket, rate) && `참고 ${bucketWon(bucket, rate)} · `}{fmtCount(bucket.count)}건
      </p>
      {bucket.unknown ? <p className="mt-1 text-[12px] text-amber-200">{leftOut(bucket.unknown)}</p> : null}
      {dueIn(bucket.dueKRW) && <p className="mt-1 text-[12px] text-white/60">{dueIn(bucket.dueKRW)}</p>}
    </div>
  );
}

function DailyBarChart({ daily, rate }: { daily: DailyEntry[]; rate: BooksRate }) {
  const max = Math.max(1, ...daily.map((d) => d.usd));
  const sum: Bucket = daily.reduce((s, d) => ({ usd: s.usd + d.usd, count: s.count + d.count, unknown: s.unknown + (d.unknown || 0), wonKRW: s.wonKRW + (d.wonKRW || 0) }), { usd: 0, count: 0, unknown: 0, wonKRW: 0 });
  const barW = 14;
  const gap = 4;
  const chartW = daily.length * (barW + gap);
  const chartH = 140;

  return (
    <div className="rounded-2xl p-5" style={cardStyle}>
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-[14px] font-bold text-white">일별 매출 (최근 {daily.length}일)</h2>
        <p className="text-xs text-white/55">최대 {fmtUSD(max)}</p>
      </div>
      <div className="overflow-x-auto">
        <svg width={chartW} height={chartH + 24} style={{ display: 'block' }}>
          {daily.map((d, i) => {
            const h = (d.usd / max) * chartH;
            const x = i * (barW + gap);
            const y = chartH - h;
            const showLabel = i % 5 === 0 || i === daily.length - 1;
            return (
              <g key={d.date}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={2}
                  fill={d.usd > 0 ? '#C4956A' : 'rgba(255,255,255,0.06)'}
                >
                  <title>{[d.date, `${bucketMoney(d, fmtUSD)} · ${d.count}건`, leftOut(d.unknown), dueIn(d.dueKRW)].filter(Boolean).join('\n')}</title>
                </rect>
                {showLabel && (
                  <text
                    x={x + barW / 2}
                    y={chartH + 14}
                    textAnchor="middle"
                    fill="rgba(255,255,255,0.4)"
                    fontSize="9"
                  >
                    {d.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-xs text-white/55 mt-2">
        총 {bucketMoney(sum, fmtUSD)}{bucketWon(sum, rate) && ` (${bucketWon(sum, rate)})`}{sum.unknown ? ` · ${leftOut(sum.unknown)}` : ''}
      </p>
    </div>
  );
}

function ProductDistribution({ byProduct, rate }: { byProduct: Record<string, Bucket>; rate: BooksRate }) {
  const entries = Object.entries(byProduct).sort((a, b) => b[1].usd - a[1].usd);
  const max = Math.max(1, ...entries.map(([, b]) => b.usd));
  const total = entries.reduce((s, [, b]) => s + b.usd, 0);

  return (
    <div className="rounded-2xl p-5" style={cardStyle}>
      <h2 className="text-[14px] font-bold text-white mb-4">상품별 분포 (이번달)</h2>
      {entries.length === 0 ? (
        <p className="text-[12px] text-white/55">데이터 없음</p>
      ) : (
        <div className="space-y-3">
          {entries.map(([name, b]) => {
            const pct = total > 0 ? (b.usd / total) * 100 : 0;
            const w = (b.usd / max) * 100;
            return (
              <div key={name}>
                <div className="flex items-baseline justify-between mb-1">
                  <span className="text-[12px] font-semibold text-white">{name}</span>
                  <span className="text-xs text-white/50 tabular-nums">
                    {bucketMoney(b, fmtUSD)} · {b.count}건 · {b.unknown ? leftOut(b.unknown) : `${pct.toFixed(0)}%`}
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.06)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${w}%`, background: '#C4956A' }}
                  />
                </div>
              </div>
            );
          })}
          <p className="text-xs text-white/55 pt-2 border-t border-white/10">
            합계 {fmtUSD(total)}{rate ? ` (${bucketWon({ usd: total, count: 0, wonKRW: entries.reduce((s, [, b]) => s + (b.wonKRW || 0), 0) }, rate)})` : ''}
          </p>
        </div>
      )}
    </div>
  );
}

function RecentBookingsTable({ recent }: { recent: RecentEntry[] }) {
  return (
    <div className="rounded-2xl p-5 overflow-x-auto" style={cardStyle}>
      <h2 className="text-[14px] font-bold text-white mb-3">최근 예약 ({recent.length}건)</h2>
      {recent.length === 0 ? (
        <p className="text-[12px] text-white/55">예약 없음</p>
      ) : (
        <table className="w-full text-[12px] admin-phone-cards">
          <thead>
            <tr className="text-left text-white/50 text-xs uppercase tracking-wider">
              <th className="py-2 pr-3">예약번호</th>
              <th className="py-2 pr-3">상품</th>
              <th className="py-2 pr-3">투어일</th>
              <th className="py-2 pr-3">인원</th>
              <th className="py-2 pr-3 text-right">금액</th>
              <th className="py-2 pr-3">상태</th>
              <th className="py-2 pr-3">고객</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((r) => (
              <tr key={r.bookingRef} className="border-t border-white/5 text-white/80">
                <td data-label="예약번호" className="py-2 pr-3 font-mono text-xs">{r.bookingRef.slice(0, 12)}</td>
                <td data-label="상품" className="py-2 pr-3">{r.productLabel ? r.productLabel : r.productType}</td>
                <td data-label="이용일" className="py-2 pr-3 tabular-nums">{r.tourDate}</td>
                <td data-label="인원" className="py-2 pr-3 tabular-nums">{r.paxCount}</td>
                <td data-label="금액" className="py-2 pr-3 text-right tabular-nums font-semibold">{r.amountUSD === null ? wonFirst(r) : fmtUSD(r.amountUSD)}{r.balanceKRW ? <span className="block text-xs font-normal text-white/60">{r.dueKRW ? '받을' : '받은'} 잔금 {r.balanceKRW.toLocaleString('ko-KR')}원 포함</span> : null}</td>
                <td data-label="상태" className="py-2 pr-3"><StatusBadge status={r.status} /></td>
                <td data-label="손님" className="py-2 pr-3 text-white/60 truncate max-w-[180px]">{r.customerEmail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function AdminSales() {
  // 2026-07-28: 관리자 화면마다 브라우저 탭 제목이 같아 탭 구분이 안 됐다.
  usePageMeta({ title: '매출 (관리자)', description: 'Sales KPIs and daily revenue.' });
  const { user } = useAuth();
  const { t } = useLanguage();
  const short = useShortView();
  const [data, setData] = useState<SalesResponse | null>(null);
  // 첫 화면은 곧바로 조회에 들어가므로 로딩 상태로 시작한다.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  /** 지금 들고 있는 숫자가 며칠 치인지. 고른 기간과 다르면 그 금액을 새 기간의 것처럼 보이지 않는다. */
  const [dataDays, setDataDays] = useState(30);

  /** 매출 응답만 가져온다 — 화면 상태는 건드리지 않는다(자동 조회·갱신 버튼이 함께 쓴다). */
  const fetchSales = useMemo(() => async (): Promise<SalesResponse> => {
    if (!user) throw new Error('로그인이 필요합니다.');
    const idToken = await user.getIdToken();
    const res = await fetch(`/api/admin-sales?days=${days}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    return (await res.json()) as SalesResponse;
  }, [user, days]);

  // 가장 나중에 물은 것의 답만 쓴다. 30일을 다시 읽는 중에 7일로 바꾸면 늦게 온 30일 숫자가 7일 아래에 뜬다.
  const asked = useRef(0);

  /** ↻ 갱신 버튼 — 이벤트 핸들러라 상태를 바로 바꿔도 연쇄 렌더가 아니다. */
  const reload = useMemo(() => () => {
    const mine = ++asked.current;
    setLoading(true);
    setError(null);
    return fetchSales()
      .then((json) => { if (mine === asked.current) { setData(json); setDataDays(days); } })
      .catch((err) => { if (mine === asked.current) setError(adminErrorText(err)); })
      .finally(() => { if (mine === asked.current) setLoading(false); });
  }, [fetchSales, days]);

  /** 기간을 바꾼다. 앞 기간을 못 읽었다는 말은 새 기간의 말이 아니라서 지운다. */
  const pickDays = (value: string) => { setLoading(true); setError(null); setDays(parseInt(value, 10)); };

  // user·days 가 바뀌면 자동 조회.
  // 🔴 setState 는 전부 promise 콜백 안에서만 한다 — effect 본문에서 동기로 setState 하면
  //   연쇄 렌더가 난다(react-hooks/set-state-in-effect). 그래서 `reload()` 를 그대로
  //   부르지 않고, 상태를 건드리지 않는 `fetchSales()` 의 결과 콜백에서만 반영한다.
  useEffect(() => {
    const mine = ++asked.current;
    fetchSales()
      .then((json) => { if (mine === asked.current) { setData(json); setDataDays(days); setError(null); } })
      .catch((err) => { if (mine === asked.current) setError(adminErrorText(err)); })
      .finally(() => { if (mine === asked.current) setLoading(false); });
    return () => { if (mine === asked.current) asked.current += 1; };
  }, [fetchSales, days]);

  const header = (
    <AdminPageHeader
      title="매출"
      detail={data?.generatedAt ? `${new Date(data.generatedAt).toLocaleString('ko-KR')} 확인` : undefined}
      onRefresh={reload}
      refreshing={loading}
    />
  );

  if (short) {
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        {header}
        <main className="cs-main">
          {error && <ShortWarn>{data ? `새로 읽지 못했어요. 앞서 읽은 것을 보여 드려요. ${error}` : `매출을 못 읽었어요. 0원이라는 뜻이 아니에요. ${error}`}</ShortWarn>}
          {data ? (
            <ShortSales data={data} days={days} late={dataDays !== days ? (error ? 'failed' : 'reading') : undefined}
              labels={[t.adminSales?.kpi?.today ||'오늘', t.adminSales?.kpi?.week ||'이번 주', t.adminSales?.kpi?.month ||'이번 달', t.adminSales?.kpi?.ytd ||'연 누적']}
              period={(
                <select aria-label="기간" className="cs-pickbox shrink-0" value={days} onChange={(event) => pickDays(event.target.value)}>
                  {[7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>최근 {n}일</option>)}
                </select>
              )} />
          ) : !error && <div className="cs-empty">매출을 읽는 중이에요.</div>}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      {header}
      <div className="mx-auto max-w-6xl px-4 py-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-slate-400">취소를 뺀 예약 기준입니다.</p>
          <div className="flex items-center gap-2">
            <select
              value={days}
              onChange={(e) => pickDays(e.target.value)}
              aria-label="기간" className="min-h-[44px] rounded-xl px-3 text-[15px] font-semibold text-white"
              style={cardStyle}
            >
              <option value="7">최근 7일</option>
              <option value="14">최근 14일</option>
              <option value="30">최근 30일</option>
              <option value="60">최근 60일</option>
              <option value="90">최근 90일</option>
            </select>
          </div>
        </div>

        {error && (
          <div
            className="rounded-2xl p-4 mb-6 text-[13px]"
            style={{ background: 'rgba(248,113,113,0.10)', border: '1px solid rgba(248,113,113,0.30)', color: '#FCA5A5' }}
          >
            오류: {error}
          </div>
        )}

        {!data && !error ? (
          <div className="rounded-2xl p-10 text-center text-white/50" style={cardStyle}>
            {loading ? '데이터 불러오는 중...' : '데이터 없음'}
          </div>
        ) : data ? (
          <>
            {/* KPI 카드 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-2">
              <KpiCard title={t.adminSales?.kpi?.today ||'오늘'} bucket={data.kpi.today} rate={data.exchangeRate} />
              <KpiCard title={t.adminSales?.kpi?.week ||'이번 주'} bucket={data.kpi.week} rate={data.exchangeRate} />
              <KpiCard title={t.adminSales?.kpi?.month ||'이번 달'} bucket={data.kpi.month} rate={data.exchangeRate} />
              <KpiCard title={t.adminSales?.kpi?.ytd ||'연 누적'} bucket={data.kpi.ytd} rate={data.exchangeRate} />
            </div>

            {/* A1-7-1: 제외 메타 — 운영자가 KPI 숫자가 줄어든 이유 즉시 인지 */}
            {data.excluded && (data.excluded.adminBypass > 0 || data.excluded.canceled > 0) && (
              <p className="text-xs text-white/50 mb-5 px-1">
                {data.excluded.adminBypass > 0 && (
                  <span className="mr-3">
                    본인 테스트 결제 <span className="text-amber-300 font-semibold">{data.excluded.adminBypass}건</span> 제외
                  </span>
                )}
                {data.excluded.canceled > 0 && (
                  <span>취소 {data.excluded.canceled}건 제외</span>
                )}
              </p>
            )}
            {(!data.excluded || (data.excluded.adminBypass === 0 && data.excluded.canceled === 0)) && (
              <div className="mb-5" />
            )}

            {/* 일별 차트 */}
            <div className="mb-5">
              <DailyBarChart daily={data.daily} rate={data.exchangeRate} />
            </div>

            {/* 상품별 분포 */}
            <div className="mb-5">
              <ProductDistribution byProduct={data.byProduct} rate={data.exchangeRate} />
            </div>

            {/* 최근 예약 */}
            <RecentBookingsTable recent={data.recent} />

            <p className="text-xs text-white/55 text-center mt-6">
              {/* 2026-10-23 (PR-4): 통계 대시보드와 같은 표기 — 원화는 참고 환산(결제·정산 금액 아님).
                  2026-12-26: 하한 1,450원을 없앴다. 실제로 받은 환율과 받은 날을 그대로 적는다. */}
              전체 예약(취소 포함): {data.totalBookings.toLocaleString()}건 · {booksRateNote(data.exchangeRate, data.exchangeRateAt)}
            </p>
          </>
        ) : null}

        {/* 제휴 노출→클릭 성과 (PostHog 실데이터). 매출과 따로 받는다: 매출을 다 읽은 뒤에야 묻기 시작하면 두 시간이 더해진다. */}
        <div className="mt-6">
          <AffiliatePerformance days={days} />
        </div>
      </div>
    </div>
  );
}
