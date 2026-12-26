// AdminQualityDashboard — /api/admin-quality-summary 응답 시각화.
// Tier 2-D 학습 루프: area/지표/worst plans 빠른 진단으로 약점 영역 식별.
// 한국어 admin 정책 (5/4 세션) — i18n 키 X, 인라인 한국어.
// PR-D (2026-05-07): 수집 단위 라벨, AI 요약 fallback UI, _collectionMissing 배너.
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { adminErrorText } from '@/lib/adminErrorText';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortFacts, ShortLines, ShortRow, ShortSections, ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

interface MetricCell {
  stops: number;
  violations: number;
  avgRate: number;
}

interface AreaCell {
  count: number;
  avgScore: number;
  worstMetric: string | null;
  worstMetricCount: number;
}

interface TopMetric {
  metric: string;
  count: number;
  total: number;
}

interface WorstPlan {
  id: string;
  score: number;
  area: string;
  createdAt: string | null;
  topMetrics: TopMetric[];
}

interface QualitySummary {
  window: {
    days: number;
    limit: number;
    sinceISO: string;
    scannedTotal: number;
    scoredCount: number;
  };
  overall: {
    avgScore: number | null;
    minScore: number | null;
    maxScore: number | null;
  };
  metricFrequency: Record<string, MetricCell>;
  byArea: Record<string, AreaCell>;
  worstPlans: WorstPlan[];
  // PR-D 신규
  csTicketCount?: number;
  errorLogCount?: number;
  userReportCount?: number;
  _collectionMissing?: string[];
  _collectionErrors?: Record<string, string>;
  generatedAt: string;
}

// 화면에 보이는 이름만 한글이다. 저장된 값과 응답의 키(dietary_violation 등)는 그대로 둔다.
// 이름은 api/_ai_core/qualityMetrics.js 가 실제로 세는 것에 맞췄다. 세는 법이 바뀌면 여기도 바꾼다.
// 둘째 값은 "살펴본 수"가 무엇의 수인지다 (docs/quality-metrics.md 의 단위표).
const METRIC_TEXT: Record<string, [name: string, basis: string]> = {
  dietary_violation:     ['식단에 안 맞는 식당', '식당 수 기준'],                 // 할랄·비건·채식 손님인데 표시가 없거나 어긋남
  unverified_restaurant: ['우리 목록에 없는 식당', '식당 수 기준'],
  field_completeness:    ['이름, 위치가 빠진 곳', '방문지 수 기준'],
  route_failure:         ['가는 길을 못 찾은 이동', '이동 수 기준'],
  bad_address_prefix:    ['주소 앞이 이상한 곳', '방문지 수 기준'],          // "대한민국"이 남았거나 시·도로 시작하지 않음
  language_mismatch:     ['설명 언어가 다른 곳', '방문지 수 기준'],                // 손님은 영어인데 설명이 한글이거나 그 반대
  duplicate_stops:       ['같은 곳이 또 나옴', '방문지 수 기준'],                // 세 번 나오면 둘로 센다
  tight_schedule:        ['시간이 빠듯한 이동', '이동 수 기준'],                 // 여유 5분 미만
  loose_schedule:        ['90분 넘게 걸리는 이동', '이동 수 기준'],
};
const metricName = (key: string) => METRIC_TEXT[key]?.[0] || key;

const SOURCE_NAMES: Record<string, string> = { plan_complaints: '손님 신고', cs_tickets: '예약 손님 문의', error_log: '사이트 오류', plans: '플랜' };
const sourceName = (key: string) => SOURCE_NAMES[key] || key;

const AREA_NAMES: Record<string, string> = {
  seoul_city: '서울', seoul: '서울', busan: '부산', jeju: '제주', gyeongju: '경주', jeonju: '전주', incheon: '인천', suwon: '수원',
  gangneung: '강릉', yeosu: '여수', daegu: '대구', daejeon: '대전', gwangju: '광주', unknown: '지역 모름',
};
/** 여러 도시 플랜은 지역이 'seoul,busan' 처럼 이어져 온다. 모르는 이름은 온 그대로 보인다. */
const areaName = (area: string) => area.split(',').map((a) => AREA_NAMES[a.trim()] || a.trim()).join(', ');

// PR-D: LLM 임계값 가드 (helper 와 동일 — plans>=5 AND signals>=3)
const LLM_MIN_PLANS = 5;
const LLM_MIN_SIGNALS = 3;
function hasSufficientData(d: QualitySummary): boolean {
  const plans = d.window?.scoredCount || 0;
  const signals = (d.csTicketCount || 0) + (d.errorLogCount || 0) + (d.userReportCount || 0);
  return plans >= LLM_MIN_PLANS && signals >= LLM_MIN_SIGNALS;
}

function formatScore(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return String(v);
}

function Stat({ label, value, colorClass = '' }: { label: string; value: number | null | undefined; colorClass?: string }) {
  return (
    <div>
      <p className="text-xs text-white/55">{label}</p>
      <p className={`text-2xl font-bold ${colorClass}`}>{formatScore(value)}</p>
    </div>
  );
}

// 참고: 이 파일은 nullish 병합 대신 `|| 0` / 명시적 undefined 검사를 쓴다 —
//   레포 pre-commit 가드가 nullish 연산자를 mojibake 신호로 차단하기 때문.
//   숫자 필드는 결과가 같고, null 폴백이 필요한 곳은 0 이 null 로 바뀌지 않게 분기했다.
function QualityDashboard() {
  // 2026-07-28: 관리자 화면마다 브라우저 탭 제목이 같아 탭 구분이 안 됐다.
  usePageMeta({ title: '플랜 품질 (관리자)', description: 'AI plan quality metrics and critical-issue rate.' });
  const { user } = useAuth();
  const short = useShortView();
  const [openPlan, setOpenPlan] = useState<WorstPlan | null>(null);
  const [data, setData] = useState<QualitySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [limit, setLimit] = useState(100);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function fetchSummary() {
      setLoading(true);
      setError(null);
      try {
        if (!user) {
          if (!cancelled) setError('관리자 로그인이 필요합니다.');
          return;
        }
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/admin-quality-summary?days=${days}&limit=${limit}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const json = await res.json();
        if (!res.ok) {
          if (!cancelled) setError(json?.error || '조회 실패');
          return;
        }
        if (!cancelled) setData(json as QualitySummary);
      } catch (e) {
        if (!cancelled) setError(adminErrorText(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void fetchSummary();
    return () => { cancelled = true; };
  }, [days, limit, user, reloadKey]);

  if (short && (loading || error || !data)) {
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="AI 플랜 품질" onRefresh={() => setReloadKey((n) => n + 1)} refreshing={loading} />
        <main className="cs-main">
          {error && !loading && <ShortWarn onRetry={() => setReloadKey((n) => n + 1)}>플랜 점수를 못 읽었어요. 0점이라는 뜻이 아니에요.</ShortWarn>}
          <div className="cs-empty">{loading ? '서버에 확인하는 중이에요.' : '못 읽었어요.'}</div>
        </main>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="min-h-screen bg-[#111318] p-4 text-white">
        <p className="text-white/70">불러오는 중입니다.</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="min-h-screen bg-[#111318] p-4 text-white">
        <p className="text-red-400">불러오지 못했습니다. {error}</p>
      </div>
    );
  }
  if (!data) return null;

  const overallMin = data.overall?.minScore;
  const sortedMetrics = Object.entries(data.metricFrequency || {})
    .sort((a, b) => (b[1]?.violations || 0) - (a[1]?.violations || 0));
  const sortedAreas = Object.entries(data.byArea || {})
    .sort((a, b) => (a[1]?.avgScore || 0) - (b[1]?.avgScore || 0));

  const alerts = (
    <>
      {/* PR-D: 수집 미작동 컬렉션 배너 (silent fail 금지 — 운영자 즉시 인지) */}
      {(data._collectionMissing || []).length === 0 && Object.keys(data._collectionErrors || {}).length > 0 && (
        <p role="alert" className="border-l-2 border-red-400 pl-3 text-sm leading-6 text-red-200">
          세지 못한 자료가 있습니다: {Object.keys(data._collectionErrors || {}).map(sourceName).join(', ')}. 아래에서 줄표(—)로 보이는 것은 0 이라는 뜻이 아닙니다.
        </p>
      )}

      {data._collectionMissing && data._collectionMissing.length > 0 && (
        <section className="bg-red-500/15 border border-red-500/40 rounded-2xl p-4 flex gap-3 items-start">
          <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="text-red-300 font-semibold">
              모이지 않고 있는 자료: {data._collectionMissing.map(sourceName).join(', ')}
            </p>
            <p className="text-red-200/80 text-xs mt-1">
              자료가 비어 있거나 아직 없습니다. 자료를 쌓는 곳을 확인해야 합니다.
              {Object.keys(data._collectionErrors || {}).length > 0
                && ` 받은 오류: ${Object.entries(data._collectionErrors || {}).map(([k, v]) => `${sourceName(k)}: ${v}`).join('; ')}`}
            </p>
          </div>
        </section>
      )}
    </>
  );
  const filters = (
    <div className="flex flex-wrap gap-4 items-center">
      <label className="flex items-center gap-2 text-sm">
        기간
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="bg-white/[0.08] border border-white/15 rounded px-2 py-1 text-sm"
        >
          <option value={7}>7일</option>
          <option value={30}>30일</option>
          <option value={90}>90일</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        살펴볼 플랜 수
        <select
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
          className="bg-white/[0.08] border border-white/15 rounded px-2 py-1 text-sm"
        >
          <option value={50}>50</option>
          <option value={100}>100</option>
          <option value={500}>500</option>
        </select>
      </label>
    </div>
  );
  const parts = {
    overall: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">전체 통계</h2>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="평균 점수" value={data.overall?.avgScore} />
          <Stat
            label="가장 낮은 점수"
            value={overallMin}
            colorClass={typeof overallMin === 'number' && overallMin < 60 ? 'text-red-400' : ''}
          />
          <Stat label="가장 높은 점수" value={data.overall?.maxScore} />
        </div>
        <p className="text-xs text-white/55 mt-3">
          최근 {data.window?.days}일 · 살펴본 플랜 {data.window?.scannedTotal}개 · 점수가 있는 손님 플랜 {data.window?.scoredCount}개
        </p>
      </section>
    ),
    weak: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">자주 어긋난 항목</h2>
        {sortedMetrics.length === 0 ? (
          <p className="text-sm text-white/55">자료가 없습니다</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full break-keep text-sm">
              <thead>
                <tr className="text-left text-xs text-white/55">
                  <th className="py-2 pr-4">항목</th>
                  <th className="py-2 pr-4">어긋난 수</th>
                  <th className="py-2 pr-4">살펴본 수</th>
                  <th className="py-2 pr-4">비율</th>
                </tr>
              </thead>
              <tbody>
                {sortedMetrics.map(([metric, m]) => (
                  <tr key={metric} className="border-t border-white/10">
                    <td className="py-2 pr-4 max-md:pr-3">
                      {metricName(metric)}
                      <span className="ml-2 text-xs text-slate-400 max-md:ml-0 max-md:block">
                        {METRIC_TEXT[metric]?.[1] || ''}
                      </span>
                    </td>
                    <td className="py-2 pr-4">{m?.violations || 0}</td>
                    <td className="py-2 pr-4">{m?.stops || 0}</td>
                    <td className="py-2 pr-4">{((m?.avgRate || 0) * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    ),
    areas: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">지역별 평균 점수</h2>
        {sortedAreas.length === 0 ? (
          <p className="text-sm text-white/55">자료가 없습니다</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full break-keep text-sm">
              <thead>
                <tr className="text-left text-xs text-white/55">
                  <th className="py-2 pr-4">지역</th>
                  <th className="py-2 pr-4">플랜 수</th>
                  <th className="py-2 pr-4">평균 점수</th>
                  <th className="py-2 pr-4">가장 많이 어긋난 항목</th>
                </tr>
              </thead>
              <tbody>
                {sortedAreas.map(([area, a]) => (
                  <tr key={area} className="border-t border-white/10">
                    <td className="py-2 pr-4">{areaName(area)}</td>
                    <td className="py-2 pr-4">{a?.count || 0}</td>
                    <td
                      className={`py-2 pr-4 ${
                        typeof a?.avgScore === 'number' && a.avgScore < 60
                          ? 'text-red-400 font-bold'
                          : ''
                      }`}
                    >
                      {formatScore(a?.avgScore)}
                    </td>
                    <td className="py-2 pr-4 text-xs">
                      {a?.worstMetric ? `${metricName(a.worstMetric)} ${a.worstMetricCount}건` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    ),
    worst: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">점수가 가장 낮은 플랜 10개</h2>
        {(!data.worstPlans || data.worstPlans.length === 0) ? (
          <p className="text-sm text-white/55">자료가 없습니다</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full break-keep text-sm">
              <thead>
                <tr className="text-left text-xs text-white/55">
                  <th className="py-2 pr-4">플랜 번호</th>
                  <th className="py-2 pr-4">점수</th>
                  <th className="py-2 pr-4">지역</th>
                  <th className="py-2 pr-4">만든 날</th>
                  <th className="py-2 pr-4">많이 어긋난 항목</th>
                </tr>
              </thead>
              <tbody>
                {data.worstPlans.map((p) => (
                  <tr key={p.id} className="border-t border-white/10">
                    <td className="py-2 pr-4">
                      <a
                        href={`/my-plans/${p.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-cyan-400 hover:underline font-mono text-xs"
                      >
                        {p.id}
                      </a>
                    </td>
                    <td
                      className={`py-2 pr-4 ${
                        p.score < 50 ? 'text-red-400 font-bold' : ''
                      }`}
                    >
                      {p.score}
                    </td>
                    <td className="py-2 pr-4">{areaName(p.area)}</td>
                    <td className="py-2 pr-4 text-xs text-white/55">
                      {p.createdAt ? new Date(p.createdAt).toLocaleDateString('ko-KR') : '—'}
                    </td>
                    <td className="py-2 pr-4 text-xs">
                      {(p.topMetrics || []).length === 0 && '—'}
                      {(p.topMetrics || []).map((m) => <span key={m.metric} className="mt-1 block first:mt-0">{metricName(m.metric)} {m.count}건</span>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    ),
    signals: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">신고, 문의, 오류</h2>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="손님 신고" value={data.userReportCount === undefined ? null : data.userReportCount} />
          <Stat label="예약 손님 문의" value={data.csTicketCount === undefined ? null : data.csTicketCount} />
          <Stat label="사이트 오류" value={data.errorLogCount === undefined ? null : data.errorLogCount} />
        </div>
        <p className="text-xs text-white/55 mt-3">
          최근 {data.window?.days}일 안에 새로 생긴 건수입니다.
        </p>
      </section>
    ),
    report: (
      <section className="bg-white/[0.04] rounded-2xl p-4 border border-white/10">
        <h2 className="text-lg font-semibold mb-3">주간 보고와 AI 요약</h2>
        {hasSufficientData(data) ? (
          <div className="text-sm text-white/70 space-y-2">
            <p className="text-emerald-300">
              AI 요약을 만들 만큼 자료가 모였습니다.
            </p>
            <p className="text-xs text-white/50">
              주간 보고는 매주 월요일 아침 9시에 텔레그램으로 갑니다. AI 요약은 자동 요약을 켜 두었을 때만 함께 붙습니다.
            </p>
          </div>
        ) : (
          <div className="bg-white/[0.04] rounded-xl p-4 border border-white/10 text-sm">
            <p className="text-white/70">
              자료가 적어 AI 요약을 만들기에는 이릅니다 (점수가 있는 손님 플랜 {data.window?.scoredCount || 0}개,
              신고와 문의와 오류 {[data.csTicketCount, data.errorLogCount, data.userReportCount].some((n) => typeof n !== 'number') ? '세지 못한 자료가 있어 모름' : `${(data.csTicketCount || 0) + (data.errorLogCount || 0) + (data.userReportCount || 0)}건`}).
            </p>
            <p className="text-white/55 text-xs mt-2">
              플랜이 {LLM_MIN_PLANS}개 이상이고 신고, 문의, 오류를 더해 {LLM_MIN_SIGNALS}건 이상일 때 요약합니다. 자료가 적으면 엉뚱한 요약이 나올 수 있어서입니다.
            </p>
          </div>
        )}
      </section>
    ),
  };

  if (short) {
    const score = (value: number | null | undefined) => (typeof value === 'number' ? `${formatScore(value)}점` : '모름');
    const cases = (value: number | null | undefined) => (typeof value === 'number' ? `${value}건` : '모름');
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="AI 플랜 품질" detail={data.generatedAt ? `${new Date(data.generatedAt).toLocaleString('ko-KR')}에 셈` : undefined} />
        <main className="cs-main">
          {alerts}
          <ShortSections label="AI 플랜 품질 갈래" foot={filters} parts={[
            { key: 'overall', label: '점수', full: true, node: <>
              <p className="cs-lead"><b>{score(data.overall?.avgScore)}</b><span>평균 점수<br />최근 {data.window?.days}일, 플랜 {data.window?.scoredCount}개</span></p>
              <div className="flex min-h-0 flex-1 flex-col border-t border-white/[0.09]"><ShortLines rows={[
                { name: '가장 낮은 점수', value: score(overallMin), bad: typeof overallMin === 'number' && overallMin < 60 }, { name: '가장 높은 점수', value: score(data.overall?.maxScore) },
                { name: '손님 신고', value: cases(data.userReportCount) }, { name: '예약 손님 문의', value: cases(data.csTicketCount) }, { name: '사이트 오류', value: cases(data.errorLogCount) }]} /></div></> },
            { key: 'weak', label: '어긋난 것', full: true, node: <PagedRows label="자주 어긋난 항목" items={sortedMetrics} keyOf={([metric]) => metric} rowHeight={48} empty="아직 자료가 없어요." render={([metric, m]) => (
              <div className="cs-row !min-h-[48px]"><span className="min-w-0 flex-1"><span className="cs-title">{metricName(metric)}</span><span className="cs-sub">{METRIC_TEXT[metric]?.[1]}</span></span><span className="shrink-0 text-right text-[14px] font-semibold tabular-nums">{((m?.avgRate || 0) * 100).toFixed(1)}%<span className="block text-[13px] font-normal text-slate-400">{m?.stops || 0} 중 {m?.violations || 0}</span></span></div>
            )} /> },
            { key: 'areas', label: '지역', full: true, node: <PagedRows label="지역별 평균 점수" items={sortedAreas} keyOf={([area]) => area} rowHeight={48} empty="아직 자료가 없어요." render={([area, a]) => (
              <div className="cs-row !min-h-[48px]"><span className="min-w-0 flex-1"><span className="cs-title">{areaName(area)}</span><span className="cs-sub">{a?.worstMetric ? `${metricName(a.worstMetric)} ${a.worstMetricCount}건` : '어긋난 것 없음'}</span></span><span className="shrink-0 text-right text-[14px] font-semibold tabular-nums"><span className={typeof a?.avgScore === 'number' && a.avgScore < 60 ? 'text-rose-300' : ''}>{formatScore(a?.avgScore)}점</span><span className="block text-[13px] font-normal text-slate-400">플랜 {a?.count || 0}개</span></span></div>
            )} /> },
            { key: 'worst', label: '낮은 플랜', full: true, node: <PagedRows label="점수가 가장 낮은 플랜 10개" items={data.worstPlans || []} keyOf={(p) => p.id} empty="아직 자료가 없어요." render={(p) => (
              <ShortRow when={p.createdAt ? new Date(p.createdAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '—'} title={areaName(p.area)} sub={(p.topMetrics || []).length ? p.topMetrics.map((m) => `${metricName(m.metric)} ${m.count}건`).join(', ') : '어긋난 것 없음'}
                word={`${p.score}점`} tone={p.score < 50 ? 'bad' : 'plain'} onOpen={() => setOpenPlan(p)} />
            )} /> },
            { key: 'report', label: '주간 요약', node: hasSufficientData(data)
              ? <div className="cs-read pt-3"><p className="cs-ask">요약할 만큼 자료가 모였어요</p><p className="mt-2">매주 월요일 아침 9시에 텔레그램으로 가요. AI 요약은 자동 요약을 켜 두었을 때만 붙어요.</p></div>
              : <div className="cs-read pt-3"><p className="cs-ask">아직 자료가 적어 요약하지 않아요</p><p className="mt-2">점수가 있는 플랜은 {data.window?.scoredCount || 0}개예요. 플랜이 {LLM_MIN_PLANS}개, 신고와 문의와 오류를 더해 {LLM_MIN_SIGNALS}건이 넘으면 요약해요. 자료가 적으면 엉뚱한 요약이 나올 수 있어서예요.</p></div> },
          ]} />
          {openPlan && (
            <ReadSheet title={`${areaName(openPlan.area)} · ${openPlan.score}점`} onClose={() => setOpenPlan(null)}>
              <ShortFacts rows={[['만든 날', openPlan.createdAt ? new Date(openPlan.createdAt).toLocaleDateString('ko-KR') : '—'],
                ['많이 어긋난 항목', (openPlan.topMetrics || []).length ? openPlan.topMetrics.map((m) => <span key={m.metric} className="block">{metricName(m.metric)} {m.count}건</span>) : '없음'],
                ['플랜 번호', <span className="break-all">{openPlan.id}</span>]]} />
              <a href={`/my-plans/${openPlan.id}`} target="_blank" rel="noopener noreferrer" className="cg-button mt-3 w-full">플랜 열어 보기</a>
            </ReadSheet>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#111318] pb-6 text-white">
      <AdminPageHeader title="AI 플랜 품질" />
      <div className="space-y-6 p-4">

      {alerts}

      {/* 필터 */}
      {filters}

      {/* 전체 통계 */}
      {parts.overall}

      {/* 자주 어긋난 항목 */}
      {parts.weak}

      {/* area 별 평균 */}
      {parts.areas}

      {/* worst plans top 10 */}
      {parts.worst}

      {/* PR-D: 추가 신호 카운트 (cs_tickets / error_log / plan_complaints) */}
      {parts.signals}

      {/* PR-D: AI 요약 상태 카드 (실제 Gemini 호출은 주간 cron 만 — 여기는 임계값 안내) */}
      {parts.report}

      <p className="text-xs text-slate-400 text-right">
        확인한 때: {data.generatedAt ? new Date(data.generatedAt).toLocaleString('ko-KR') : '—'}
      </p>
      </div>
    </div>
  );
}

export default QualityDashboard;
