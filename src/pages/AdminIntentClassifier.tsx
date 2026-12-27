/**
 * AdminIntentClassifier (P130, 2026-05-21)
 * Route: /admin/intent-classifier (gated by AdminRoute)
 *
 * 운영자가 `/api/ai-planner-modify` 의 intent classifier 정확도를 모니터링.
 *
 * 표시 항목:
 *   - 이번 주 / 지난 주 intent 분포 (bar chart, CSS only)
 *   - LLM 폴백률 + 평균 confidence + 평균 elapsed
 *   - mutator 실패율 + mutator_code breakdown
 *   - 최근 100건 raw 로그 table (raw_text + rule_intent + llm_intent + mutator_code)
 *   - LLM 폴백 sample 30건 (rule classifier 정확도 개선 자료)
 *
 * 데이터 소스: src/lib/intent-classifier-logs.ts (Firestore admin-only).
 * Auth gate: AdminRoute + firestore.rules (`isAdminEmail`).
 */
import { useEffect, useMemo, useState, useCallback } from 'react';
import { AlertTriangle, BarChart3, Database, ListChecks } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import {
  fetchRecentLogs,
  fetchWeeklyStats,
  fetchHighFallbackSamples,
  type IntentClassifierLog,
  type WeeklyStats,
} from '@/lib/intent-classifier-logs';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortBar, ShortFacts, ShortLines, ShortRow, ShortSections, ShortWarn } from '@/components/short/ShortParts';
import { useShortView } from '@/lib/shortView';

// 화면에 보이는 이름만 한글이다. 저장된 값(block_swap 등)은 그대로 둔다. 뜻은 api/ai-planner-modify.js 가 실제로 하는 일에 맞췄다.
const INTENT_LABEL: Record<string, string> = {
  block_swap: '하루 일정 바꾸기',
  stop_swap: '한 곳 바꾸기',
  stop_add: '한 곳 더하기',
  stop_remove: '한 곳 빼기',
  no_change: '못 알아들음',
};
const intentName = (key: string) => INTENT_LABEL[key] || '이름 없는 요청';

const LANGUAGE_NAMES: Record<string, string> = { ko: '한국어', en: '영어', ja: '일본어', zh: '중국어', unknown: '모름' };
const languageName = (key: string) => LANGUAGE_NAMES[key] || '다른 언어';

/** 수정을 못 한 까닭. 왼쪽은 서버가 적는 값. */
const FAIL_TEXT: Record<string, string> = {
  INTENT_UNCLEAR: '무슨 뜻인지 모름',
  MISSING_DAY_INDEX: '며칠째인지 말이 없음',
  INVALID_DAY: '플랜에 없는 날',
  NO_BLOCKS: '바꿔 넣을 일정이 없음',
  EXPAND_FAILED: '새 일정을 만들지 못함',
  DIETARY_UNSATISFIED: '식단에 맞는 곳이 없음',
  STOP_NOT_FOUND: '말한 곳을 플랜에서 못 찾음',
  UNSUPPORTED: '식당이 아니어서 못 바꿈',
  NO_ALTERNATIVE: '대신 넣을 식당이 없음',
  DAY_FULL: '그날 갈 곳이 이미 가득 참',
  MISSING_STOP_NAME: '더할 곳 이름이 없음',
  PROTECTED: '처음과 끝 숙소는 못 뺌',
  TOO_FEW_STOPS: '빼면 그날 갈 곳이 너무 적음',
  PATTERN_VIOLATION: '고친 일정이 규칙에 안 맞음',
  MUTATION_FAILED: '이유가 적혀 있지 않음',
};
/** 표에 없는 값은 그대로 덧붙인다. 새 까닭이 생긴 것을 숨기지 않는다. */
const failText = (code: string | null | undefined) => (!code ? FAIL_TEXT.MUTATION_FAILED : FAIL_TEXT[code] ? FAIL_TEXT[code] : `모르는 이유 (${code})`);

/** 0~1 로 저장된 확신을 백분율로. */
const sure = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? `확신 ${Math.round(value * 100)}%` : '');
const pickText = (intent: string, value: number | null | undefined) => [intentName(intent), sure(value)].filter(Boolean).join(', ');
const seconds = (ms: number | null | undefined) => (typeof ms === 'number' && Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}초` : '');

/** 자료를 못 읽은 까닭. 원문은 매우 길고 콘솔 주소까지 들어 있어 콘솔에만 남긴다. */
function loadErrorText(err: unknown): string {
  console.error('[AdminIntentClassifier] load failed:', err);
  const raw = err instanceof Error ? err.message : String(err);
  return /index/i.test(raw) && /(requires|필요)/i.test(raw)
    ? '자료를 찾는 데 필요한 색인이 아직 없어 읽지 못했습니다. 색인을 올린 뒤 다시 읽어 주세요. (자세한 내용은 브라우저 콘솔)'
    : '자료를 읽지 못했습니다. 자세한 내용은 브라우저 콘솔에 있습니다.';
}

function formatPercent(rate: number | null | undefined): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '-';
  return `${(rate * 100).toFixed(1)}%`;
}

function formatNumber(value: number | null | undefined, fallback = '-'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value.toLocaleString();
}

function formatTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('ko-KR');
  } catch {
    return iso;
  }
}

function truncate(s: string, max = 80): string {
  if (!s) return '';
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

// ─────────────────────────────────────────────────────────────────────
// Bar chart — pure CSS. 외부 라이브러리 도입 X (bundle size 절감).
// ─────────────────────────────────────────────────────────────────────
interface BarChartProps {
  data: Record<string, number>;
  nameOf: (key: string) => string;
  emptyLabel: string;
}
function BarChart({ data, nameOf, emptyLabel }: BarChartProps) {
  const entries = useMemo(
    () => Object.entries(data || {}).sort((a, b) => b[1] - a[1]),
    [data],
  );
  const max = useMemo(() => entries.reduce((acc, [, v]) => (v > acc ? v : acc), 0) || 1, [entries]);

  if (entries.length === 0) {
    return <p className="text-sm text-slate-400 italic">{emptyLabel}</p>;
  }
  return (
    <div className="space-y-2">
      {entries.map(([key, val]) => {
        const ratio = val / max;
        const widthPct = Math.max(2, ratio * 100);
        return (
          <div key={key} className="flex items-center gap-3 text-sm">
            <div className="w-28 shrink-0 text-[13px] text-slate-300">{nameOf(key)}</div>
            <div className="flex-1 bg-white/[0.08] rounded-full overflow-hidden h-5 relative">
              <div
                className="bg-[#7C5CFC] h-full rounded-full"
                style={{ width: `${widthPct}%` }}
              />
            </div>
            <div className="w-12 text-right font-mono text-xs text-slate-200">{val}</div>
          </div>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Threshold-aware metric card
// ─────────────────────────────────────────────────────────────────────
interface MetricCardProps {
  label: string;
  value: string;
  hint?: string;
  warning?: boolean;
}
function MetricCard({ label, value, hint, warning }: MetricCardProps) {
  return (
    <div
      className={`rounded-xl p-4 border ${warning ? 'border-amber-300/30 bg-amber-300/10' : 'border-white/[0.08] bg-[#181b22]'}`}
    >
      <div className="text-xs text-slate-300 mb-1 flex items-center gap-1">
        {warning ? <AlertTriangle className="w-3 h-3 text-amber-200" /> : null}
        {label}
      </div>
      <div className={`text-xl font-bold ${warning ? 'text-amber-200' : 'text-white'}`}>{value}</div>
      {hint ? <div className="text-xs text-slate-400 mt-1">{hint}</div> : null}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────
export default function AdminIntentClassifier() {
  // 2026-07-28: 관리자 화면마다 브라우저 탭 제목이 일반 CocoTrip 제목으로 같아
  //   탭을 여러 개 띄우면 구분이 안 됐다.
  usePageMeta({ title: '수정 요청 분류 (관리자)', description: 'Intent classifier accuracy and fallback stats.' });
  const { t } = useLanguage();
  const ta = (t as { admin?: Record<string, unknown> }).admin || {};
  const adminTitle = typeof ta.intentClassifierTitle === 'string' ? ta.intentClassifierTitle : '수정 요청 분류';
  const distributionLabel = typeof ta.intentDistribution === 'string' ? ta.intentDistribution : '무슨 요청이었나';
  const llmFallbackLabel = typeof ta.llmFallbackRate === 'string' ? ta.llmFallbackRate : '규칙이 못 알아들은 비율';
  const mutatorFailureLabel = typeof ta.mutatorFailureRate === 'string' ? ta.mutatorFailureRate : '고치지 못한 비율';
  const trainingDataLabel = typeof ta.trainingDataSuggestion === 'string' ? ta.trainingDataSuggestion : '규칙이 놓친 말';

  const short = useShortView();
  const [openLog, setOpenLog] = useState<IntentClassifierLog | null>(null);
  const [stats, setStats] = useState<{ thisWeek: WeeklyStats; lastWeek: WeeklyStats } | null>(null);
  const [recentLogs, setRecentLogs] = useState<IntentClassifierLog[]>([]);
  const [fallbackSamples, setFallbackSamples] = useState<IntentClassifierLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [weekly, recent, fallback] = await Promise.all([
        fetchWeeklyStats(),
        fetchRecentLogs(100),
        fetchHighFallbackSamples(30),
      ]);
      setStats(weekly);
      setRecentLogs(recent);
      setFallbackSamples(fallback);
    } catch (err) {
      setError(loadErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchWeeklyStats(),
      fetchRecentLogs(100),
      fetchHighFallbackSamples(30),
    ])
      .then(([weekly, recent, fallback]) => {
        if (cancelled) return;
        setStats(weekly);
        setRecentLogs(recent);
        setFallbackSamples(fallback);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(loadErrorText(err));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // 서버 답을 받은 적이 있을 때만 '없음' 이라고 말한다.
  const emptyText = stats ? '데이터 없음' : loading ? '확인 중' : '확인 실패';
  const thisWeek = stats?.thisWeek;
  const lastWeek = stats?.lastWeek;

  const llmFallbackWarning = !!thisWeek && thisWeek.totalRequests >= 10 && thisWeek.llmFallbackRate > 0.30;
  const mutatorFailureWarning = !!thisWeek && thisWeek.totalRequests >= 10 && thisWeek.mutatorFailureRate > 0.10;
  const elapsedWarning = !!thisWeek && thisWeek.totalRequests >= 10 && (thisWeek.avgElapsedMs || 0) > 5000;

  // 최근 폴백 sample 의 raw_text 기반 — rule classifier 가 놓친 키워드 추출
  // (운영자가 patterns 추가하는 데이터 자료). 단순 substring 빈도.
  const trainingHints = useMemo(() => {
    if (fallbackSamples.length === 0) return [] as { text: string; count: number; sampleIntents: string[] }[];
    const counter = new Map<string, { count: number; intents: Set<string> }>();
    for (const log of fallbackSamples) {
      const text = (log.raw_text || '').toLowerCase().replace(/[.,!?]/g, ' ');
      const tokens = text.split(/\s+/).filter((w) => w.length >= 2 && w.length <= 15);
      for (const tok of tokens) {
        const existing = counter.get(tok) || { count: 0, intents: new Set<string>() };
        existing.count += 1;
        existing.intents.add(log.final_intent);
        counter.set(tok, existing);
      }
    }
    const entries: { text: string; count: number; sampleIntents: string[] }[] = [];
    counter.forEach((v, k) => {
      // 의미 있는 후보 — count >= 2 + 한 글자 이상 한국어/영어. 너무 일반적인 token 제외.
      if (v.count >= 2 && !['the', 'and', 'for', 'with', 'plan', '저', '제', '좀', '거', '걸'].includes(k)) {
        entries.push({ text: k, count: v.count, sampleIntents: Array.from(v.intents) });
      }
    });
    return entries.sort((a, b) => b.count - a.count).slice(0, 15);
  }, [fallbackSamples]);

  const parts = {
    week: (
      <section>
        <h2 className="text-base font-bold text-white mb-3 flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-violet-200" />
          이번 주 핵심 지표
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard
            label="플랜을 고쳐 달라는 요청"
            value={thisWeek ? `${formatNumber(thisWeek.totalRequests)} 건` : emptyText}
            hint={lastWeek ? `지난주 ${formatNumber(lastWeek.totalRequests)} 건` : undefined}
          />
          <MetricCard
            label={llmFallbackLabel}
            value={formatPercent(thisWeek?.llmFallbackRate)}
            hint={thisWeek ? `${thisWeek.totalRequests}건 중 ${thisWeek.llmFallbackCount}건` : undefined}
            warning={llmFallbackWarning}
          />
          <MetricCard
            label={mutatorFailureLabel}
            value={formatPercent(thisWeek?.mutatorFailureRate)}
            hint={thisWeek ? `${thisWeek.totalRequests}건 중 ${thisWeek.mutatorFailureCount}건` : undefined}
            warning={mutatorFailureWarning}
          />
          <MetricCard
            label="고치는 데 걸린 시간"
            value={thisWeek?.avgElapsedMs ? `평균 ${seconds(thisWeek.avgElapsedMs)}` : '-'}
            hint={thisWeek && thisWeek.avgRuleConfidence != null ? `규칙의 ${sure(thisWeek.avgRuleConfidence)}` : undefined}
            warning={elapsedWarning}
          />
        </div>
      </section>
    ),
    intents: (
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
          <h3 className="text-sm font-bold text-white mb-3">이번 주 {distributionLabel}</h3>
          <BarChart data={thisWeek?.intentDistribution || {}} nameOf={intentName} emptyLabel={emptyText} />
        </div>
        <div className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
          <h3 className="text-sm font-bold text-white mb-3">지난주 {distributionLabel}</h3>
          <BarChart data={lastWeek?.intentDistribution || {}} nameOf={intentName} emptyLabel={emptyText} />
        </div>
      </section>
    ),
    langs: (
      <section className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
        <h3 className="text-sm font-bold text-white mb-3">이번 주 요청의 언어</h3>
        <BarChart data={thisWeek?.languageBreakdown || {}} nameOf={languageName} emptyLabel={emptyText} />
      </section>
    ),
    hints: (
      <section className="bg-[#181b22] rounded-2xl  border border-white/[0.08] p-5">
        <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-violet-200" />
          {trainingDataLabel}
        </h3>
        {trainingHints.length === 0 ? (
          <p className="text-sm text-slate-400 italic">{stats ? '두 번 이상 놓친 말이 아직 없습니다.' : emptyText}</p>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-slate-300 text-xs bg-white/[0.04]">
                  <th className="text-left px-3 py-2 font-medium">놓친 말</th>
                  <th className="text-left px-3 py-2 font-medium">나온 횟수</th>
                  <th className="text-left px-3 py-2 font-medium">무슨 요청이었나</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.08]">
                {trainingHints.map((hint) => (
                  <tr key={hint.text}>
                    <td className="px-3 py-2 font-mono text-xs text-slate-200">{hint.text}</td>
                    <td className="px-3 py-2 text-xs text-slate-300">{hint.count}</td>
                    <td className="px-3 py-2 text-xs text-slate-300">{hint.sampleIntents.map(intentName).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* 넣는 자리: src/ai_planner/intent-classifier.ts 의 BLOCK_SWAP_KEYWORDS, STOP_SWAP_TRIGGERS, KNOWN_STOPS */}
            <p className="text-xs text-slate-400 mt-2">이 말들을 규칙에 더하면 못 알아듣는 요청이 줄어듭니다.</p>
          </div>
        )}
      </section>
    ),
  };

  if (short) {
    const bars = (label: string, all: Record<string, number> | undefined, nameOf: (key: string) => string, before: (key: string) => string = () => '') => {
      const rows = Object.entries(all || {}).sort((a, b) => b[1] - a[1]);
      return <PagedRows label={label} items={rows} keyOf={([key]) => key} rowHeight={54} empty={emptyText} render={([key, n]) => <ShortBar name={nameOf(key)} value={`${before(key)}${n}건`} part={n / Math.max(1, rows[0][1])} />} />;
    };
    return (
      <div className="cs min-h-screen bg-[#111318] text-slate-100">
        <AdminPageHeader title="수정 요청 분류" onRefresh={() => void reload()} refreshing={loading} />
        <main className="cs-main">
          {error && <ShortWarn onRetry={() => void reload()}>{error}</ShortWarn>}
          <ShortSections label="수정 요청 분류 갈래" parts={[
            { key: 'week', label: '이번 주', full: true, node: thisWeek ? <>
              <p className="cs-lead"><b>{formatNumber(thisWeek.totalRequests)}건</b><span>고쳐 달라는 요청{lastWeek && <><br />지난주 {formatNumber(lastWeek.totalRequests)}건</>}</span></p>
              <div className="flex min-h-0 flex-1 flex-col border-t border-white/[0.09]"><ShortLines rows={[
                { name: llmFallbackLabel, note: `${thisWeek.totalRequests}건 중 ${thisWeek.llmFallbackCount}건`, value: formatPercent(thisWeek.llmFallbackRate), bad: llmFallbackWarning },
                { name: mutatorFailureLabel, note: `${thisWeek.totalRequests}건 중 ${thisWeek.mutatorFailureCount}건`, value: formatPercent(thisWeek.mutatorFailureRate), bad: mutatorFailureWarning },
                { name: '고치는 데 걸린 시간', note: thisWeek.avgRuleConfidence != null ? `규칙의 ${sure(thisWeek.avgRuleConfidence)}` : undefined, value: thisWeek.avgElapsedMs ? `평균 ${seconds(thisWeek.avgElapsedMs)}` : '-', bad: elapsedWarning }]} /></div></> : <div className="cs-empty">{emptyText}</div> },
            { key: 'intents', label: '무슨 요청', full: true, node: bars(distributionLabel, thisWeek && { ...Object.fromEntries(Object.keys(lastWeek ? lastWeek.intentDistribution : {}).map((key) => [key, 0])), ...thisWeek.intentDistribution }, intentName, (key) => (lastWeek ? `지난주 ${lastWeek.intentDistribution[key] || 0}건, ` : '')) },
            { key: 'langs', label: '언어', full: true, node: bars('요청의 언어', thisWeek && thisWeek.languageBreakdown, languageName) },
            { key: 'hints', label: '놓친 말', full: true, node: <PagedRows label="규칙이 놓친 말" items={trainingHints} keyOf={(hint) => hint.text} rowHeight={52} empty={stats ? '두 번 이상 놓친 말이 아직 없어요.' : emptyText} render={(hint) => (
              <div className="cs-row"><span className="min-w-0 flex-1"><span className="cs-title">{hint.text}</span><span className="cs-sub">{hint.sampleIntents.map(intentName).join(', ')}</span></span><span className="shrink-0 text-[14px] font-semibold tabular-nums">{hint.count}번</span></div>
            )} /> },
            { key: 'logs', label: '기록', full: true, node: <PagedRows label="최근 100건" items={recentLogs} keyOf={(log) => String(log._docId)} empty={emptyText} render={(log) => (
              <ShortRow title={log.raw_text} sub={`${formatTime(log.ts)} · ${intentName(log.final_intent)}`} word={log.mutator_success ? '고침' : '못 고침'} tone={log.mutator_success ? 'quiet' : 'warn'} onOpen={() => setOpenLog(log)} />
            )} /> },
          ]} />
          {openLog && (
            <ReadSheet title={openLog.raw_text} onClose={() => setOpenLog(null)}>
              <ShortFacts rows={[['때', formatTime(openLog.ts)], ['규칙이 고른 것', pickText(openLog.rule_intent, openLog.rule_confidence)],
                ['AI가 고른 것', openLog.llm_intent ? pickText(openLog.llm_intent, openLog.llm_confidence) : ''], ['마지막 결정', pickText(openLog.final_intent, openLog.final_confidence)],
                ['결과', openLog.mutator_success ? '고침' : `못 고침: ${failText(openLog.mutator_code)}`], ['걸린 시간', seconds(openLog.elapsed_ms)]]} />
            </ReadSheet>
          )}
        </main>
      </div>
    );
  }

  // 🔴 2026-07-28: 모바일 390px 에서 문서 폭이 1,809px 까지 벌어졌다.
  //   표가 페이지를 밀지 않도록 루트에서 가로 넘침을 막고, 표는 자기 컨테이너 안에서만
  //   가로 스크롤하게 한다(아래 overflow-x-auto max-w-full + table min-w).
  return (
    <div className="min-h-screen overflow-x-clip bg-[#111318] pb-6 text-slate-100">
      <AdminPageHeader title={adminTitle} onRefresh={() => void reload()} refreshing={loading} />
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-4">
        {error ? (
          <div className="rounded-xl border border-rose-300/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span>{error}</span>
          </div>
        ) : null}

        {/* 최상위 지표 */}
        {parts.week}

        {/* Intent 분포 — 이번 주 / 지난 주 */}
        {parts.intents}

        {/* 언어 분포 */}
        {parts.langs}

        {/* 폴백 sample 으로부터 추출한 keyword 후보 */}
        {parts.hints}

        {/* 최근 100건 로그 */}
        <section className="bg-[#181b22] rounded-2xl  border border-white/[0.08] overflow-hidden">
          <div className="flex items-center justify-between p-5 border-b border-white/[0.08]">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-violet-200" />
              최근 요청 100건
            </h3>
            <span className="text-xs text-slate-400">{stats ? `${recentLogs.length}건` : emptyText}</span>
          </div>
          {recentLogs.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-sm">{emptyText}</div>
          ) : (
            <div className="overflow-x-auto max-w-full">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="text-slate-300 text-xs bg-white/[0.04]">
                    <th className="text-left px-3 py-2 font-medium">시각</th>
                    <th className="text-left px-3 py-2 font-medium">요청한 말</th>
                    <th className="text-left px-3 py-2 font-medium">규칙이 고른 것</th>
                    <th className="text-left px-3 py-2 font-medium">AI가 고른 것</th>
                    <th className="text-left px-3 py-2 font-medium">마지막 결정</th>
                    <th className="text-left px-3 py-2 font-medium">확신</th>
                    <th className="text-left px-3 py-2 font-medium">결과</th>
                    <th className="text-left px-3 py-2 font-medium">걸린 시간</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.08]">
                  {recentLogs.map((log) => {
                    const usedLlm = log.used_llm_fallback;
                    const failed = !log.mutator_success;
                    return (
                      <tr key={log._docId} className={failed ? 'bg-amber-300/[0.06]' : ''}>
                        <td className="px-3 py-2 text-xs text-slate-300 whitespace-nowrap">{formatTime(log.ts)}</td>
                        <td className="px-3 py-2 text-xs text-slate-200 max-w-[280px] truncate" title={log.raw_text}>
                          {truncate(log.raw_text, 60)}
                        </td>
                        <td className="px-3 py-2 text-xs font-mono text-slate-300">
                          {pickText(log.rule_intent, log.rule_confidence)}
                        </td>
                        <td className={`px-3 py-2 text-xs font-mono ${usedLlm ? 'text-violet-200 font-semibold' : 'text-slate-400'}`}>
                          {log.llm_intent ? pickText(log.llm_intent, log.llm_confidence) : '-'}
                        </td>
                        <td className="px-3 py-2 text-xs font-mono text-white">{intentName(log.final_intent)}</td>
                        <td className="px-3 py-2 text-xs text-slate-300">
                          {typeof log.final_confidence === 'number' ? `${Math.round(log.final_confidence * 100)}%` : '-'}
                        </td>
                        <td className={`px-3 py-2 text-xs ${failed ? 'text-amber-200 font-semibold' : 'text-emerald-300'}`}>
                          {failed ? failText(log.mutator_code) : '고침'}
                        </td>
                        <td className="px-3 py-2 text-xs font-mono text-slate-300">{seconds(log.elapsed_ms) || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
