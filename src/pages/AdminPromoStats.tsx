/**
 * AdminPromoStats — 여름 이벤트 프로모션 쿠폰 현황 어드민 페이지
 *
 * Route: /admin/promo-stats (gated by AdminRoute)
 * Backend: GET /api/admin-promo-stats
 *
 * 표시 항목:
 *   - 쿠폰 현황: 종류별(AI무료·차터·투어) 발급 수·사용 수·사용률
 *   - 가입 쿠폰: 가입 수·AI무료쿠폰 사용 수·무료쿠폰 사용률
 *   - 최근 무료 플랜 5건
 */
import { useState, useEffect, useCallback } from 'react';
import { Loader2, TrendingUp, Users, Ticket } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { adminErrorText } from '@/lib/adminErrorText';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { PagedRows, ShortBar, ShortLines, ShortNote, ShortSections, ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

interface CouponBucket {
  issued: number;
  used: number;
  rate: number;
}

interface PromoData {
  coupons: {
    aiPlan: CouponBucket;
    charter: CouponBucket;
    tourPackage: CouponBucket;
    total: { issued: number; used: number };
  };
  kpi: {
    promoSignups: number;
    aiCouponUsed: number;
    freePlanCount: number;
    freePlanUsageRate: number;
  };
  recentFreePlans: Array<{
    planId: string;
    userEmail: string | null;
    createdAt: number | null;
    region: string | null;
    days: number | null;
  }>;
  // PR-C (2026-07-11): 무료→유료 전환 퍼널
  conversion?: {
    freeUserBase: number;
    converted7d: number;
    converted30d: number;
    rate7d: number;
    rate30d: number;
    byChannel: Record<string, number>;
    byProduct: Record<string, number>;
    note: string;
  };
  generatedAt: number;
}

function formatTs(ms: number | null): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleString('ko-KR', { hour12: false });
}

function RateBar({ rate }: { rate: number }) {
  return (
    <div className="mt-2 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
      <div
        className="h-full rounded-full bg-gradient-to-r from-[#7C5CFC] to-[#B668FC] transition-all duration-500"
        style={{ width: `${Math.min(rate, 100)}%` }}
      />
    </div>
  );
}

function CouponCard({
  label,
  bucket,
  color,
}: {
  label: string;
  bucket: CouponBucket;
  color: string;
}) {
  return (
    <div className={`rounded-2xl border p-4 ${color}`}>
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-white/55 uppercase tracking-wider">{label}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center mb-2">
        <div>
          <p className="text-lg font-extrabold text-white">{bucket.issued.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-0.5">발급</p>
        </div>
        <div>
          <p className="text-lg font-extrabold text-white">{bucket.used.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-0.5">사용</p>
        </div>
        <div>
          <p className="text-lg font-extrabold text-white">{bucket.rate}%</p>
          <p className="text-xs text-slate-400 mt-0.5">사용률</p>
        </div>
      </div>
      <RateBar rate={bucket.rate} />
    </div>
  );
}

export default function AdminPromoStats() {
  const { user } = useAuth();
  const short = useShortView();
  const isAdmin = user?.email === (import.meta.env.VITE_ADMIN_EMAIL || '2001leety@gmail.com');
  const [data, setData] = useState<PromoData | null>(null);
  const [loading, setLoading] = useState(isAdmin);
  const [error, setError] = useState<string | null>(null);
  const [previousUser, setPreviousUser] = useState(user);
  if (previousUser !== user) {
    setPreviousUser(user);
    if (isAdmin) {
      setLoading(true);
      setError(null);
    }
  }

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin-promo-stats', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'unknown');
      setData(json.data as PromoData);
    } catch (err) {
      setError(adminErrorText(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!isAdmin || !user) return;
    let cancelled = false;
    void user.getIdToken()
      .then((idToken) => fetch('/api/admin-promo-stats', { headers: { Authorization: `Bearer ${idToken}` } }))
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return;
        if (!json.ok) throw new Error(json.error || 'unknown');
        setData(json.data as PromoData);
      })
      .catch((err) => { if (!cancelled) setError(adminErrorText(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isAdmin, user]);

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#080b14' }}>
        <p className="text-white/60">관리자 전용 페이지입니다.</p>
      </div>
    );
  }

  const signups = (data: PromoData) => (
    <section>
      <h2 className="text-xs font-bold text-slate-400 mb-3 flex items-center gap-1.5">
        <TrendingUp className="w-3.5 h-3.5" />
        가입 쿠폰
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-white">{data.kpi.promoSignups.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-1">쿠폰 받은 회원</p>
          <p className="text-xs text-slate-400 mt-0.5">쿠폰을 받은 새 회원</p>
        </div>
        <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-white">{data.kpi.aiCouponUsed.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-1">AI 무료 쿠폰 사용</p>
          <p className="text-xs text-slate-400 mt-0.5">무료 플랜 쿠폰을 쓴 수</p>
        </div>
        <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-white">{data.kpi.freePlanCount.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-1">무료 플랜 발행</p>
          <p className="text-xs text-slate-400 mt-0.5">돈을 안 받고 만든 플랜</p>
        </div>
        <div className="bg-[#7C5CFC]/10 border border-[#7C5CFC]/30 rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-[#B9A4FF]">{data.kpi.freePlanUsageRate}%</p>
          <p className="text-xs text-slate-400 mt-1">무료 사용률</p>
          <p className="text-xs text-slate-400 mt-0.5">가입자 대비 무료플랜 사용</p>
        </div>
      </div>
    </section>
  );
  const conversion = (data: PromoData) => data.conversion && (
    <section>
      <h2 className="text-xs font-bold text-slate-400 mb-3 flex items-center gap-1.5">
        <TrendingUp className="w-3.5 h-3.5" />
        무료로 쓰고 결제까지 한 손님
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-white">{data.conversion.freeUserBase.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-1">무료플랜 사용자</p>
          <p className="text-xs text-slate-400 mt-0.5">이메일 기준 고유 사용자</p>
        </div>
        <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-white">{data.conversion.converted30d.toLocaleString()}</p>
          <p className="text-xs text-slate-400 mt-1">유료 결제 전환</p>
          <p className="text-xs text-slate-400 mt-0.5">무료 사용 후 차터·투어 결제</p>
        </div>
        <div className="bg-[#7C5CFC]/10 border border-[#7C5CFC]/30 rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-[#B9A4FF]">{data.conversion.rate7d}%</p>
          <p className="text-xs text-slate-400 mt-1">7일 전환율</p>
        </div>
        <div className="bg-[#7C5CFC]/10 border border-[#7C5CFC]/30 rounded-2xl p-4 text-center">
          <p className="text-2xl font-extrabold text-[#B9A4FF]">{data.conversion.rate30d}%</p>
          <p className="text-xs text-slate-400 mt-1">30일 전환율</p>
        </div>
      </div>
      {(Object.keys(data.conversion.byChannel).length > 0 || Object.keys(data.conversion.byProduct).length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
          <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4">
            <p className="text-xs font-bold text-slate-400 mb-2">채널별 전환 (first UTM)</p>
            {Object.entries(data.conversion.byChannel).sort((a, b) => b[1] - a[1]).map(([ch, n]) => (
              <div key={ch} className="flex justify-between text-[12px] text-white/80 py-0.5">
                <span>{ch}</span><span className="font-bold">{n}</span>
              </div>
            ))}
          </div>
          <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4">
            <p className="text-xs font-bold text-slate-400 mb-2">상품별 전환</p>
            {Object.entries(data.conversion.byProduct).sort((a, b) => b[1] - a[1]).map(([pt, n]) => (
              <div key={pt} className="flex justify-between text-[12px] text-white/80 py-0.5">
                <span>{pt}</span><span className="font-bold">{n}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-slate-400 mt-2">{data.conversion.note}</p>
    </section>
  );
  const kinds = (data: PromoData) => (
    <section>
      <h2 className="text-xs font-bold text-slate-400 mb-3 flex items-center gap-1.5">
        <Ticket className="w-3.5 h-3.5" />
        쿠폰 종류별 현황
        <span className="ml-1 text-slate-400 font-normal">(가입할 때 준 쿠폰 기준)</span>
      </h2>

      {/* 전체 합계 배너 */}
      <div className="bg-white/[0.03] border border-white/[0.06] rounded-xl px-4 py-2 mb-2 flex items-center justify-between">
        <span className="text-xs text-white/55">전체 발급 / 사용</span>
        <span className="text-sm font-bold text-white">
          {data.coupons.total.issued.toLocaleString()} 발급
          <span className="text-slate-400 mx-1.5">·</span>
          {data.coupons.total.used.toLocaleString()} 사용
          <span className="text-slate-400 mx-1.5">·</span>
          <span className="text-[#B9A4FF]">
            {data.coupons.total.issued > 0
              ? Math.round((data.coupons.total.used / data.coupons.total.issued) * 100)
              : 0}% 사용률
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
        <CouponCard
          label="AI 플랜 무료"
          bucket={data.coupons.aiPlan}
          color="bg-[#7C5CFC]/[0.08] border-[#7C5CFC]/25"
        />
        <CouponCard
          label="차터 5% 할인"
          bucket={data.coupons.charter}
          color="bg-emerald-500/[0.06] border-emerald-500/20"
        />
        <CouponCard
          label="투어 5% 할인"
          bucket={data.coupons.tourPackage}
          color="bg-amber-500/[0.06] border-amber-500/20"
        />
      </div>
    </section>
  );

  if (short) {
    const plans = data ? data.recentFreePlans : [];
    const paid = data ? data.conversion : null;
    const count = (n: number) => n.toLocaleString();
    const listed = (all: Record<string, number>) => Object.entries(all).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(', ') || '없음';
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="쿠폰 통계" detail={data ? `${formatTs(data.generatedAt)}에 셈` : undefined} onRefresh={() => void load()} refreshing={loading} />
        <main className="cs-main">
          {error && <ShortWarn onRetry={() => void load()}>{data ? '새로 못 읽었어요. 앞서 읽은 것을 보여 드려요.' : '쿠폰 기록을 못 읽었어요. 0장이라는 뜻이 아니에요.'} {error}</ShortWarn>}
          {data ? <ShortSections label="쿠폰 통계 갈래" parts={[
            { key: 'signup', label: '가입 쿠폰', full: true, node: <ShortLines rows={[{ name: '쿠폰 받은 새 회원', value: count(data.kpi.promoSignups) }, { name: '무료 플랜 쿠폰을 쓴 수', value: count(data.kpi.aiCouponUsed) }, { name: '돈을 안 받고 만든 플랜', value: count(data.kpi.freePlanCount) }, { name: '무료 사용률', note: '가입한 분 가운데 무료 플랜을 쓴 분', value: `${data.kpi.freePlanUsageRate}%` }]} /> },
            { key: 'paid', label: '결제까지', full: true, node: paid ? <><ShortLines rows={[{ name: '무료 플랜을 쓴 분', note: '같은 이메일은 한 분', value: count(paid.freeUserBase) }, { name: '그 뒤 결제한 분', note: '차터와 투어', value: count(paid.converted30d) }, { name: '7일 안에 결제', value: `${paid.rate7d}%` }, { name: '30일 안에 결제', value: `${paid.rate30d}%` }]} />
              <div className="cs-bar border-t border-white/[0.09]"><ShortNote title="어디서, 무엇을" label="어디서 와서 무엇을 샀는지"><p><b>온 곳:</b> {listed(paid.byChannel)}</p><p><b>산 것:</b> {listed(paid.byProduct)}</p><p>{paid.note}</p></ShortNote></div></> : <div className="cs-empty">아직 센 것이 없어요.</div> },
            { key: 'kinds', label: '종류별', full: true, node: <><p className="cs-lead"><b>{count(data.coupons.total.issued)}장</b><span>{count(data.coupons.total.used)}장 썼어요<br />가입할 때 준 쿠폰</span></p>
              <div className="border-t border-white/[0.09]">{([['AI 플랜 무료', data.coupons.aiPlan], ['차터 5% 할인', data.coupons.charter], ['투어 5% 할인', data.coupons.tourPackage]] as const).map(([name, bucket]) => <ShortBar key={name} name={name} value={`${count(bucket.issued)}장 중 ${count(bucket.used)}장, ${bucket.rate}%`} part={bucket.rate / 100} />)}</div></> },
            { key: 'recent', label: '최근 무료', node: <PagedRows label="최근 무료 플랜" items={plans} keyOf={(plan) => plan.planId} empty="최근 무료 플랜이 없어요." render={(plan) => (
              <div className="cs-row"><span className="min-w-0 flex-1"><span className="cs-title">{plan.region ? plan.region : '지역 모름'}{plan.days != null ? ` ${plan.days}일` : ''}</span><span className="cs-sub">{plan.userEmail ? plan.userEmail : '이메일 없음'} · {plan.planId.slice(0, 8)}</span></span><span className="shrink-0 text-[13px] text-slate-400">{formatTs(plan.createdAt)}</span></div>
            )} />, full: true },
          ]} /> : !error && <div className="cs-empty">쿠폰 기록을 읽는 중이에요.</div>}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-slate-100">
      <AdminPageHeader title="쿠폰 사용 현황" onRefresh={() => void load()} refreshing={loading} />

      <div className="max-w-5xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-5">
        {error ? (
          <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3 text-sm text-red-200">
            오류: {error}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-white/55" />
          </div>
        ) : data ? (
          <>
            {/* ── 가입 쿠폰 ── */}
            {signups(data)}

            {/* ── PR-C: 무료→유료 전환 퍼널 (2026-07-11 마케팅 지시서) ── */}
            {conversion(data)}

            {/* ── 쿠폰 종류별 현황 ── */}
            {kinds(data)}

            {/* ── 최근 무료 플랜 ── */}
            {data.recentFreePlans.length > 0 ? (
              <section>
                <h2 className="text-xs font-bold text-slate-400 mb-3 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  최근 무료 플랜 (최신 5건)
                </h2>
                <div className="bg-white/[0.03] border border-white/[0.06] rounded-2xl overflow-hidden">
                  <table className="w-full text-sm admin-phone-cards">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-xs text-slate-400">
                        <th className="text-left px-4 py-3 font-medium">발급 시각</th>
                        <th className="text-left px-4 py-3 font-medium">이메일</th>
                        <th className="text-left px-4 py-3 font-medium">지역</th>
                        <th className="text-left px-4 py-3 font-medium">기간</th>
                        <th className="text-left px-4 py-3 font-medium">Plan ID</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {data.recentFreePlans.map((plan) => (
                        <tr key={plan.planId} className="hover:bg-white/[0.02] transition-colors">
                          <td data-label="받은 때" className="px-4 py-3 text-xs text-white/55">{formatTs(plan.createdAt)}</td>
                          <td data-label="손님" className="px-4 py-3 text-[12px] text-white/80 max-w-[180px] truncate">
                            {plan.userEmail || <span className="text-slate-400 italic">-</span>}
                          </td>
                          <td data-label="지역" className="px-4 py-3 text-[12px] text-white/70">{plan.region || '-'}</td>
                          <td data-label="기간" className="px-4 py-3 text-[12px] text-white/70">{plan.days != null ? `${plan.days}일` : '-'}</td>
                          <td data-label="일정 번호" className="px-4 py-3">
                            <span className="font-mono text-xs text-[#B9A4FF] bg-[#7C5CFC]/10 px-2 py-0.5 rounded">
                              {plan.planId.slice(0, 8)}…
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <div className="text-center py-8 text-slate-400 text-sm">
                무료 쿠폰 플랜 없음 (isFreeCoupon 필드 확인)
              </div>
            )}

            {/* 집계 시각 */}
            <p className="text-xs text-slate-400 text-right">
              집계 기준: {formatTs(data.generatedAt)} · Firestore collectionGroup(coupons) + plans 실시간
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
