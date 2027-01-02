// AdminAnalytics — 통계 대시보드 (Firestore 실데이터)
import { useState, useEffect, useMemo } from 'react';
import { BarChart3, TrendingUp, Users, Calendar, Map as MapIcon, ArrowUpRight, ArrowDownRight, Activity, Loader2 } from 'lucide-react';
import { collection, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { isKnownTestBooking } from '../../api/_shared/booking-test-flags.js';
import { isClosedBooking } from '../../api/_shared/admin-cancelled.js';
import { addBooking, bookedUSD } from '../../api/_shared/booking-amount.js';
import { CONCERT_VAN_NAMES } from '@/lib/concertVanAdmin';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AgainButton } from '@/components/admin/AgainButton';
import { ShortWarn } from '@/components/short/ShortParts';
import { ShortStats } from '@/components/short/ShortStats';
import { useShortView } from '@/lib/shortView';
import { adminErrorText } from '@/lib/adminErrorText';
import { bucketMoney, bucketWon, leftOut, type MoneyBucket } from '@/lib/booksRate';
import { readConfirmed, type LiveState } from '@/lib/watchFresh';

// 원화는 **참고 환산** — 매출 화면과 같은 환율만 쓴다(2026-10-23, PR-4).
//   2026-12-25: 그 값을 /api/exchange-rate(krwPerUsd)에서 받는다. admin-sales 와 같은 함수(getBooksRate)라 값은 같고,
//   환율 하나를 받으려고 1년치 예약을 모두 읽던 일이 없어진다.
//   이전엔 src/lib/exchange-rate.ts 의 USD_TO_KRW(= pricing_spec policy_krw_per_usd || 1350, 고정)를 써서
//   같은 USD 가 매출 화면과 다른 원화로 보였다. 그 값은 실제로 받은 환율이지만 6시간까지 묵은 것일 수 있어
//   "실시간"·"결제와 같은 환율" 이라고 쓰지 않는다. 2026-12-26: 하한 1,450원을 없앴다. 로딩·실패·비정상 값이면 원화를 지어내지 않고 USD 만.
//   결제·환불·정산은 이 화면 값을 쓰지 않는다(표시만). 두 화면은 날짜·제외 기준이 달라 총합 자체는 다를 수 있다.

interface BookingDoc {
  tourDate?: string;        // YYYY-MM-DD
  createdAt?: { toMillis?: () => number };
  productType?: string;
  paxCount?: number;
  amountUSD?: string | number;
  amountKRW?: number;
  paidCurrency?: string;
  balanceDueKRW?: number;
  createdBy?: string;
  status?: string;
  adminStatus?: string;
  userEmail?: string;
}

export interface MonthBucket {
  ymKey: string;            // YYYY-MM
  monthLabel: string;       // 1월, 2월…
  count: number;
  revenueUSD: number;
  /** 금액을 몰라 revenueUSD 에 못 넣은 예약 수 */
  unknown: number;
}

export interface TourCount {
  productType: string;
  displayName: string;
  count: number;
}

export interface ShareSlice {
  category: string;
  color: string;
  count: number;
  percent: number;
}

export interface KpiCard {
  label: string;
  value: string;
  trend: string;
  /** null = 지난달과 같다. 오르내림 표시를 붙이지 않는다. */
  isUp: boolean | null;
  /** 금액을 몰라 뺀 예약이 있다는 말. 없으면 빈 글 */
  left?: string;
  icon: typeof TrendingUp;
  color: string;
  bg: string;
}

// 한국 카테고리 라벨
const PRODUCT_LABELS: Record<string, string> = {
  ai_planner_full:        'AI 플래너 (풀버전)',
  charter_seoul_city:     '서울 시내 전세',
  charter_seoul_suburb:   '서울 근교 전세',
  charter_dmz:            'DMZ 전세 투어',
  charter_gangwon:        '강원도 전세',
  charter_ski:            '스키 리조트 전세',
  charter_gyeongju:       '경주·전주 전세',
  charter_danyang:        '단양 전세',
  charter_chuncheon:      '춘천 전세',
  charter_sokcho:         '속초·설악산 전세',
  charter_gangneung:      '강릉 전세',
  charter_yongpyong:      '용평·알펜시아 전세',
  charter_high1:          '하이원 전세',
  charter_vivaldi:        '비발디파크 전세',
  charter_gyeongju_seoul: '경주 전세 (서울 출발)',
  charter_jeonju:         '전주 전세 (서울 출발)',
  charter_busan:          '부산 당일 전세',
  charter_nami_chuncheon: '남이섬·춘천 투어',
  charter_seoraksan:      '설악산·속초 투어',
  charter_gyeongju_busan: '부산 출발 경주 투어',
  charter_suwon:          '수원·민속촌 투어',
  charter_winter_snow:    '겨울 눈썰매 투어',
  charter_majang:         '마장호수·오두산 투어',
  airport_seoul_central:  '인천공항→서울 도심',
  airport_seoul_gangnam:  '인천공항→강남',
  airport_gapyeong_nami:  '인천공항→가평/남이섬',
  airport_pyeongchang_yongpyong: '인천공항→평창',
  combo_airport_seoul:    '콤보 (공항+서울 시내)',
  combo_airport_nami:     '콤보 (공항+남이섬)',
  combo_airport_dmz:      '콤보 (공항+DMZ)',
  combo_airport_gangwon:  '콤보 (공항+춘천)',
  combo_airport_busan:    '콤보 (공항+부산)',
  ...CONCERT_VAN_NAMES,
  kpop_shuttle_oneway:    'K-pop 셔틀 (편도)',
  kpop_shuttle_roundtrip: 'K-pop 셔틀 (왕복)',
};

function categorizeProduct(productType: string): string {
  if (!productType) return '기타';
  if (productType.startsWith('ai_planner')) return 'AI 플래너 맞춤형';
  if (productType.startsWith('charter')) return '전세차량 (Charter)';
  if (productType.startsWith('airport')) return '공항 픽업';
  if (productType.startsWith('combo')) return '콤보 패키지';
  if (productType in CONCERT_VAN_NAMES) return '공연 전용 밴';
  if (productType.startsWith('kpop')) return 'K-pop 셔틀';
  return '기타';
}

const CATEGORY_COLORS: Record<string, string> = {
  'AI 플래너 맞춤형': 'bg-[#f4efe7]',
  '전세차량 (Charter)': 'bg-blue-500',
  '공항 픽업': 'bg-emerald-500',
  '콤보 패키지': 'bg-amber-500',
  '공연 전용 밴': 'bg-teal-500',
  'K-pop 셔틀': 'bg-pink-500',
  '기타': 'bg-gray-500',
};

/** 이름표에 없는 코드(도시별 공항 픽업 등)는 상품군 이름으로. 이미 이름이면 그대로. */
function productDisplayName(productType: string): string {
  if (PRODUCT_LABELS[productType]) return PRODUCT_LABELS[productType];
  const category = categorizeProduct(productType);
  return category === '기타' ? productType : category;
}

/** 이용일의 달. 이용일이 없는 예약(AI 플래너)은 산 날(한국 날짜)의 달. */
function bookingYM(b: BookingDoc): string {
  if (b.tourDate) return b.tourDate.slice(0, 7);
  const ms = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
  return ms ? new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 7) : '';
}

/** 한국 날짜 기준 이번 달에서 back 달 전 (YYYY-MM). 해가 바뀌어도 이어진다. */
function monthBack(nowMs: number, back: number): string {
  const kst = new Date(nowMs + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
}

const TREND_MONTHS = 8;

function formatTrend(curr: number, prev: number): { trend: string; isUp: boolean | null } {
  // 같은 금액도 더한 순서가 다르면 소수 끝자리가 달라진다. 그만큼만 같은 것으로 본다.
  if (Math.abs(curr - prev) < 1e-6) return { trend: '지난달과 같음', isUp: null };
  if (prev === 0) {
    return { trend: '지난달 0', isUp: curr > 0 };
  }
  const pct = ((curr - prev) / prev) * 100;
  const isUp = pct >= 0;
  return { trend: `지난달보다 ${isUp ? '+' : ''}${pct.toFixed(1)}%`, isUp };
}

export default function AdminAnalytics() {
  const { user } = useAuth();
  const short = useShortView();
  const [bookings, setBookings] = useState<BookingDoc[]>([]);
  // 서버가 확인해 준 자료일 때만 숫자와 '없음' 을 말한다. 못 읽은 것을 0 으로 보이지 않는다.
  const [state, setState] = useState<LiveState>('checking');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // 마지막으로 읽기 시작한 때. 읽는 범위와 그리는 달이 서로 어긋나지 않게 하나만 쓴다.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // 적용 환율(KRW per USD). null = 아직/실패/비정상 → USD 만 표시.
  //   통계(Firestore) 조회와 분리 — 환율이 실패해도 통계 오류로 만들지 않는다.
  const [exchangeRate, setExchangeRate] = useState<number | null>(null);
  const [rateChecked, setRateChecked] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/exchange-rate', { headers: { Authorization: `Bearer ${idToken}` } });
        const body = res.ok ? await res.json() : null;
        const rate = Number(body && body.krwPerUsd);
        if (!cancelled && Number.isFinite(rate) && rate > 0) setExchangeRate(rate);
      } catch (err) {
        console.warn('[AdminAnalytics] exchange rate unavailable — showing USD only:', err);
      }
      if (!cancelled) setRateChecked(true);
    })();
    return () => { cancelled = true; };
  }, [user]);

  const thisYM = monthBack(nowMs, 0);
  const prevYM = monthBack(nowMs, 1);
  const firstYM = monthBack(nowMs, TREND_MONTHS - 1);

  useEffect(() => {
    let cancelled = false;
    // 1월 1일부터만 읽으면 해가 바뀐 뒤 지난달과 지난 8개월이 0 으로 보인다. 그래프가 시작하는 달부터 읽는다.
    const from = `${firstYM}-01`;
    // 이 기간에 이용하는 예약 + 이 기간에 산 예약(AI 플래너는 이용일이 없어 첫 조회에 안 잡힌다). 문서 번호로 겹침을 뺀다.
    Promise.all([
      readConfirmed(query(collection(db, 'bookings'), where('tourDate', '>=', from))),
      readConfirmed(query(collection(db, 'bookings'), where('createdAt', '>=', new Date(`${from}T00:00:00+09:00`)))),
    ])
      .then((snaps) => {
        if (cancelled) return;
        const byId = new Map<string, BookingDoc>();
        snaps.forEach((snap) => snap.forEach((d) => { const b = d.data() as BookingDoc; if (isKnownTestBooking(d.id, b)) return; byId.set(d.id, { ...b, productType: (b.productType || '').replace(/-/g, '_') }); }));
        setBookings([...byId.values()]);
        setState('live');
      })
      .catch((err) => {
        console.error('[AdminAnalytics] load error:', err);
        if (cancelled) return;
        setError(adminErrorText(err));
        setState('failed');
      });
    return () => { cancelled = true; };
  }, [firstYM, reloadKey]);

  const retry = () => { setNowMs(Date.now()); setError(null); setState('checking'); setReloadKey((key) => key + 1); };
  const loading = state === 'checking';
  const live = state === 'live';
  const unknownText = state === 'failed' ? '확인 실패' : '확인 중';

  const validBookings = useMemo(() => bookings.filter((b) => !isClosedBooking(b)), [bookings]);

  // ── KPI ────────────────────────────────────────────────────────────
  const kpis: KpiCard[] = useMemo(() => {
    const thisMonth = validBookings.filter((b) => bookingYM(b) === thisYM);
    const prevMonth = validBookings.filter((b) => bookingYM(b) === prevYM);

    const sumUp = (arr: BookingDoc[]) => { const bucket: MoneyBucket = { usd: 0, count: 0 }; for (const b of arr) addBooking(bucket, b); return bucket; };

    const thisSum = sumUp(thisMonth);
    const thisRevUSD = thisSum.usd;
    const prevSum = sumUp(prevMonth);
    const prevRevUSD = prevSum.usd;
    /** 금액을 아는 예약. 모르는 것을 0원으로 치면 평균이 낮아진다. */
    const priced = (bucket: MoneyBucket) => bucket.count - (bucket.unknown || 0);
    const thisCount = thisMonth.length;
    const prevCount = prevMonth.length;

    const thisAi = thisMonth.filter((b) => (b.productType || '').startsWith('ai_planner')).length;
    const prevAi = prevMonth.filter((b) => (b.productType || '').startsWith('ai_planner')).length;
    const thisAiPct = thisCount > 0 ? (thisAi / thisCount) * 100 : 0;
    const prevAiPct = prevCount > 0 ? (prevAi / prevCount) * 100 : 0;

    const thisAvg = priced(thisSum) > 0 ? thisRevUSD / priced(thisSum) : 0;
    const prevAvg = priced(prevSum) > 0 ? prevRevUSD / priced(prevSum) : 0;

    /** 한쪽이라도 금액을 다 알지 못하면 늘었는지 줄었는지 말하지 않는다. 이번 달 것은 아래 left 가 말한다. */
    const moneyTrend = (now: number, before: number) => (thisSum.unknown ? { trend: '', isUp: null } : prevSum.unknown ? { trend: '지난달 금액은 다 몰라요', isUp: null } : formatTrend(now, before));
    const revTrend = moneyTrend(thisRevUSD, prevRevUSD);
    const cntTrend = formatTrend(thisCount, prevCount);
    const aiTrend = formatTrend(thisAiPct, prevAiPct);
    const avgTrend = moneyTrend(thisAvg, prevAvg);

    return [
      {
        label: exchangeRate ? '이번 달 총 매출 (참고 환산)' : '이번 달 총 매출 (USD)',
        value: bucketMoney(thisSum, (usd) => (exchangeRate
          ? bucketWon(thisSum, exchangeRate)
          : `$${usd.toFixed(2)}`)),
        left: leftOut(thisSum.unknown),
        trend: revTrend.trend,
        isUp: revTrend.isUp,
        icon: TrendingUp,
        color: 'text-emerald-400',
        bg: 'bg-emerald-400/10',
      },
      {
        label: '이번 달 예약 건수',
        value: `${thisCount}건`,
        trend: cntTrend.trend,
        isUp: cntTrend.isUp,
        icon: Calendar,
        color: 'text-blue-400',
        bg: 'bg-blue-400/10',
      },
      {
        label: 'AI 플래너 비율',
        value: `${thisAiPct.toFixed(1)}%`,
        trend: aiTrend.trend,
        isUp: aiTrend.isUp,
        icon: Activity,
        color: 'text-purple-400',
        bg: 'bg-purple-400/10',
      },
      {
        label: '평균 예약 단가',
        value: bucketMoney(thisSum, () => `$${thisAvg.toFixed(0)}`),
        left: leftOut(thisSum.unknown),
        trend: avgTrend.trend,
        isUp: avgTrend.isUp,
        icon: Users,
        color: 'text-orange-400',
        bg: 'bg-orange-400/10',
      },
    ];
  }, [validBookings, thisYM, prevYM, exchangeRate]);

  // ── Top Tours ──────────────────────────────────────────────────────
  const topTours: TourCount[] = useMemo(() => {
    const thisMonth = validBookings.filter((b) => bookingYM(b) === thisYM);
    const counts = new Map<string, number>();
    thisMonth.forEach((b) => {
      const t = b.productType || 'unknown';
      counts.set(t, (counts.get(t) || 0) + 1);
    });
    const arr: TourCount[] = Array.from(counts.entries())
      .map(([productType, count]) => ({
        productType,
        displayName: productDisplayName(productType),
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    return arr;
  }, [validBookings, thisYM]);

  const topToursMax = topTours[0]?.count || 1;

  // ── Monthly Trend (지난 8개월) ────────────────────────────────────
  const monthlyTrend: MonthBucket[] = [];
  for (let i = TREND_MONTHS - 1; i >= 0; i--) {
    const ymKey = monthBack(nowMs, i);
    monthlyTrend.push({ ymKey, monthLabel: `${Number(ymKey.slice(5))}월`, count: 0, revenueUSD: 0, unknown: 0 });
  }
  validBookings.forEach((b) => {
    const ym = bookingYM(b);
    const bucket = monthlyTrend.find((x) => x.ymKey === ym);
    if (bucket) {
      const usd = bookedUSD(b);
      bucket.count++;
      if (usd === null) bucket.unknown++;
      else bucket.revenueUSD += usd;
    }
  });

  const trendMaxCount = Math.max(1, ...monthlyTrend.map((b) => b.count));

  // ── Product Shares ─────────────────────────────────────────────────
  const productShares: ShareSlice[] = useMemo(() => {
    const thisMonth = validBookings.filter((b) => bookingYM(b) === thisYM);
    const cats = new Map<string, number>();
    thisMonth.forEach((b) => {
      const c = categorizeProduct(b.productType || '');
      cats.set(c, (cats.get(c) || 0) + 1);
    });
    const total = thisMonth.length || 1;
    const arr: ShareSlice[] = Array.from(cats.entries())
      .map(([category, count]) => ({
        category,
        color: CATEGORY_COLORS[category] || 'bg-gray-500',
        count,
        percent: Math.round((count / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);
    return arr;
  }, [validBookings, thisYM]);

  const isEmpty = live && bookings.length === 0;

  if (short) {
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="통계" onRefresh={retry} refreshing={loading} />
        <main className="cs-main">
          {error && <ShortWarn onRetry={retry}>예약을 못 읽어 숫자를 보여 드리지 않아요. {error}</ShortWarn>}
          <ShortStats kpis={kpis} live={live} unknown={unknownText} months={monthlyTrend} tours={topTours} shares={productShares} rate={exchangeRate} rateChecked={rateChecked} empty={isEmpty} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-8 text-white">
      <AdminPageHeader title={<>통계{loading && <Loader2 className="ml-2 inline h-4 w-4 animate-spin text-slate-400" />}</>} />
      <div className="mx-auto max-w-6xl px-4 py-4">
        <div className="mb-5">
            <p className="text-[13px] leading-5 text-slate-400">
              {exchangeRate
                ? `원화는 1달러 ${exchangeRate.toLocaleString('ko-KR')}원으로 바꾼 참고 금액입니다.`
                : rateChecked ? '환율을 받지 못해 달러 금액만 보여 줍니다.' : '환율을 확인하는 중입니다.'}
            </p>
            <p className="text-[13px] leading-5 text-slate-400">이용하는 날 기준입니다. 이용일이 없는 AI 플래너는 산 날로 셉니다. 매출 화면은 모두 산 날 기준이라 숫자가 다를 수 있습니다. 시험 결제는 뺍니다.</p>
        </div>

        {error && (
          <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 border-l-2 border-red-400 pl-3 text-sm leading-6 text-red-200">
            <span>예약을 읽지 못해 숫자를 보여 드리지 않습니다. {error}</span>
            <AgainButton onClick={retry} className="min-h-[44px] rounded-lg border border-white/20 px-4 font-semibold text-white" />
          </div>
        )}

        {isEmpty && (
          <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-12 text-center text-gray-400 mb-6">
            <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-30" />
            <p className="font-medium">지난 8개월과 앞으로의 예약이 아직 없습니다.</p>
            <p className="text-sm mt-1">첫 예약이 들어오면 자동으로 차트가 그려집니다.</p>
          </div>
        )}

        {/* KPI Cards */}
        <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((kpi, idx) => (
            <div key={idx} className="rounded-xl border border-white/[0.08] bg-[#181b22] p-4">
              <p className="text-[13px] text-slate-300">{kpi.label}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">{live ? kpi.value : unknownText}</p>
              {live && kpi.trend && <p className={`mt-1 flex items-center gap-1 text-[13px] ${kpi.isUp === null ? 'text-slate-400' : kpi.isUp ? 'text-emerald-300' : 'text-rose-300'}`}>
                {kpi.isUp === null ? null : kpi.isUp ? <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> : <ArrowDownRight className="h-4 w-4" aria-hidden="true" />}
                {kpi.trend}
              </p>}
              {live && kpi.left && <p className="mt-1 text-[13px] text-amber-200">{kpi.left}</p>}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* Top Tours */}
          <div className="lg:col-span-2 bg-[#181b22] border border-white/[0.08] rounded-2xl p-6">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <MapIcon className="w-5 h-5 text-blue-400" />
                인기 투어 TOP 5 (이번 달)
              </h2>
              <span className="text-xs text-slate-400">{thisYM}</span>
            </div>
            {topTours.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">{live ? '이번 달 예약 없음' : unknownText}</div>
            ) : (
              <div className="space-y-5">
                {topTours.map((tour, idx) => {
                  const pct = (tour.count / topToursMax) * 100;
                  return (
                    <div key={idx}>
                      <div className="flex justify-between text-sm mb-2">
                        <span className="font-medium text-gray-200">{idx + 1}. {tour.displayName}</span>
                        <span className="text-gray-400 font-bold">{tour.count}건</span>
                      </div>
                      <div className="w-full bg-[#111318] rounded-full h-2.5 overflow-hidden">
                        <div
                          className="bg-gradient-to-r from-blue-600 to-blue-400 h-2.5 rounded-full transition-all duration-1000 ease-out"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Product Share */}
          <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-6 shadow-xl flex flex-col">
            <h2 className="text-lg font-bold mb-6">상품 유형별 점유율</h2>

            <div className="flex-1 flex flex-col justify-center gap-6">
              {productShares.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-sm">{live ? '데이터 없음' : unknownText}</div>
              ) : (
                <>
                  <div className="space-y-4">
                    {productShares.map((product, idx) => (
                      <div key={idx} className="relative">
                        <div className="flex justify-between text-sm mb-1.5">
                          <span className="text-gray-300 flex items-center gap-2">
                            <span className={`w-3 h-3 rounded-full ${product.color}`}></span>
                            {product.category}
                          </span>
                          <span className="font-bold">{product.percent}%</span>
                        </div>
                        <div className="w-full bg-[#111318] rounded-full h-2">
                          <div className={`h-2 rounded-full ${product.color}`} style={{ width: `${product.percent}%` }}></div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 p-4 bg-purple-500/10 border border-purple-500/20 rounded-xl">
                    <p className="text-sm text-purple-300 font-medium flex items-start gap-2">
                      <Activity className="w-5 h-5 shrink-0" />
                      이번 달 가장 많이 예약된 상품군: <strong>{productShares[0]?.category}</strong> ({productShares[0]?.count}건)
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Monthly Trend Chart */}
          <div className="lg:col-span-3 bg-[#181b22] border border-white/[0.08] rounded-2xl p-6">
            <div className="flex justify-between items-center mb-8">
              <h2 className="text-lg font-bold">월별 예약 추이 (지난 8개월)</h2>
              <div className="flex gap-2">
                <span className="px-3 py-1 text-xs font-medium bg-[#111318] border border-white/[0.08] rounded-lg text-gray-400">{live ? `${firstYM.replace('-', '.')} ~ ${thisYM.replace('-', '.')}` : unknownText}</span>
              </div>
            </div>

            <div className="h-64 flex items-end justify-between gap-2 md:gap-4 px-2 md:px-6 relative">
              {/* Grid Lines */}
              <div className="absolute inset-0 flex flex-col justify-between pointer-events-none pb-8">
                {[100, 75, 50, 25, 0].map((step) => (
                  <div key={step} className="w-full border-b border-white/[0.06] flex items-center">
                    <span className="absolute -left-2 md:left-0 text-xs text-slate-400 -translate-y-1/2">{step}%</span>
                  </div>
                ))}
              </div>

              {/* Bars — 확인된 자료일 때만. 못 읽은 달을 0건 막대로 그리지 않는다. */}
              {!live && <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">{unknownText}</p>}
              {live && monthlyTrend.map((data, idx) => {
                const isCurrent = data.ymKey === thisYM;
                const heightPct = trendMaxCount > 0 ? (data.count / trendMaxCount) * 100 : 0;
                return (
                  <div key={idx} className="relative flex flex-col items-center flex-1 h-full justify-end group z-10">
                    <div className="opacity-0 group-hover:opacity-100 absolute -top-12 bg-gray-800 text-white text-xs py-1 px-2 rounded transition-opacity whitespace-nowrap pointer-events-none">
                      {[`${data.count}건`, bucketMoney({ ...data, usd: data.revenueUSD }, (usd) => `$${usd.toFixed(0)}`), leftOut(data.unknown)].filter(Boolean).join(' · ')}
                    </div>
                    <div
                      className={`w-full max-w-[40px] rounded-t-sm transition-all duration-500 ease-out ${
                        isCurrent ? 'bg-[#FBBF24] shadow-[0_0_15px_rgba(251,191,36,0.3)]' : 'bg-[#a8a094] hover:bg-[#cfc8bc]'
                      }`}
                      style={{ height: `${heightPct}%`, minHeight: data.count > 0 ? '4px' : '0' }}
                    />
                    <span className={`text-xs mt-3 ${isCurrent ? 'text-[#FBBF24] font-bold' : 'text-gray-400'}`}>
                      {data.monthLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
