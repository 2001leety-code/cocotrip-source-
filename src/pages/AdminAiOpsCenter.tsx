import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  ExternalLink,
  Loader2,
  RefreshCw,
  Stethoscope,
  TriangleAlert,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { useLanguage } from '@/hooks/useLanguage';
import type { Language } from '@/i18n';
import { adminAiOpsCopy } from '@/lib/adminAiOpsCopy';
import { setGlanceHome } from '@/lib/controlHome';
import { readOpsCache, writeOpsCache } from '@/lib/adminOpsCache';
import { prettyProductLabel } from '@/lib/productLabel';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { OwnerControllerSetupPanel } from '@/components/OwnerControllerSetupPanel';
import { OwnerNotificationSetup } from '@/components/OwnerNotificationSetup';
import { OwnerDispatchReadiness } from '@/components/OwnerDispatchReadiness';
import type { OwnerDispatchReadinessSnapshot } from '@/components/OwnerDispatchReadiness';
import { AdminRecordedAiUsage, type RecordedAiUsage } from '@/components/AdminRecordedAiUsage';
import { AdminExternalInbox } from '@/components/AdminExternalInbox';
import type { CompanyEmailReplyTransport } from '@/components/AdminCompanyEmailReply';
import { AdminWebchatInbox } from '@/components/AdminWebchatInbox';
import { AlertReplySheet } from '@/components/admin/AlertReplySheet';
import { alertWork } from '@/lib/alertReply';
import { AdminBotTryout } from '@/components/AdminBotTryout';
import { AdminManualGaps } from '@/components/AdminManualGaps';
import { OwnerRecentAlerts } from '@/components/OwnerRecentAlerts';
import { AdminOperationalChecks } from '@/components/AdminOperationalChecks';
import type { OperationalChecksData } from '@/lib/adminOperationalChecks';
import type { WebchatDetail, WebchatOverview } from '@/lib/adminWebchatInboxContract';
import type { ExternalInboxOverview, ExternalInboxRetention } from '@/lib/adminExternalInboxCopy';
import { AdminChannelReadiness, type ChannelResponseReadiness } from '@/components/AdminChannelReadiness';

type Priority = 'P0' | 'P1' | 'P2' | 'P3';
type ReservationFilter = 'today' | 'week' | 'all';

interface OpsSummary {
  actionRequired: number;
  urgent: number;
  todayReservations: number;
  upcoming7d: number;
  openInquiries: number;
  openCs: number;
  paymentReviews: number;
  automationAttention: number;
}

interface WorkItem {
  workItemId: string;
  type: string;
  sourceSystem: string;
  sourceRecordId: string;
  title: string;
  status: string;
  priority: Priority;
  nextAction: string;
  actionRequired: boolean;
  ageHours: number;
  eventDate: string;
  createdAtMs: number;
  deepLink: string;
}

interface ReservationItem {
  workItemId: string;
  sourceSystem: 'bookings' | 'pending_bookings' | 'mood_bookings';
  sourceLabel: string;
  sourceRecordId: string;
  bookingRef: string;
  customerIdentityVerified: boolean;
  tripAt: string;
  tripAtMs: number;
  reservationStatus: string;
  paymentStatus: string;
  dispatchStatus: string;
  replyStatus: string;
  priority: Priority;
  nextAction: string;
  actionRequired: boolean;
  updatedAtMs: number;
  createdAtMs: number;
  deepLink: string;
  label: string;
  isTest: boolean;
}

interface InboxItem extends WorkItem {
  eventDate: string;
}

type AutomationStatus = 'ok' | 'attention' | 'retrying' | 'off' | 'unknown' | 'unlinked';

interface AutomationItem {
  key: string;
  label: string;
  status: AutomationStatus;
  pending: number;
  manual: number;
  count: number;
  detail: string;
  deepLink: string;
}

interface SourceState {
  key: string;
  label: string;
  ok: boolean;
  count: number;
  possiblyTruncated: boolean;
}

export interface OpsCenterData {
  channelResponseReadiness?: ChannelResponseReadiness;
  ownerDispatchReadiness?: OwnerDispatchReadinessSnapshot;
  generatedAt: string;
  /** 새 첫 화면 스위치(control_glance_enabled). 다음에 앱을 열 때부터 그 화면이 먼저 나온다. */
  glanceHome?: boolean;
  recordedAiUsage?: RecordedAiUsage;
  summary: OpsSummary;
  workItems: WorkItem[];
  reservations: ReservationItem[];
  inboxItems: InboxItem[];
  automation: AutomationItem[];
  sources: SourceState[];
  partialErrors: string[];
  deduplication: {
    rule: string;
    removedMirrorCount: number;
  };
  window: {
    perSourceLimit: number;
    note: string;
  };
}

interface ApiResponse {
  ok: boolean;
  data?: OpsCenterData;
  error?: string;
}

const FOREGROUND_REFRESH_DEBOUNCE_MS = 900;
const WORK_PAGE_SIZE = 10;
const RESERVATION_PAGE_SIZE = 30;
const RESERVATION_SOURCES = ['bookings', 'pending_bookings', 'mood_bookings'];
const WEB_INQUIRY_SOURCES = ['charter_inquiries', 'pending_free_claims'];

/** Display uncertainty only from explicit failures; older fixtures may omit healthy sources. */
function failedSourceKeys(data: OpsCenterData | null) {
  return new Set([
    ...(data?.partialErrors || []),
    ...(data?.sources || []).filter((source) => !source.ok).map((source) => source.key),
  ]);
}

function hasSourceFailure(failed: ReadonlySet<string>, keys: string[]) {
  return keys.some((key) => failed.has(key));
}

function recentQueryRange(data: OpsCenterData, failed: ReadonlySet<string>) {
  const rawLimit = data.window?.perSourceLimit;
  const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? rawLimit : null;
  const sources = data.sources || [];
  if (sources.some((source) => source.ok === true && !failed.has(source.key) && source.possiblyTruncated === true)) {
    return { state: 'limited' as const, limit };
  }
  if (limit === null || sources.length === 0 || failed.size > 0
    || sources.some((source) => source.ok !== true || source.possiblyTruncated !== false)) {
    return { state: 'unknown' as const, limit };
  }
  return { state: 'recent' as const, limit };
}

function QueryRangeNotice({ data, failedSources }: { data: OpsCenterData; failedSources: ReadonlySet<string> }) {
  const copy = useOpsCopy();
  const range = recentQueryRange(data, failedSources);
  const detail = range.state === 'limited' ? copy.queryRangeLimited(range.limit)
    : range.state === 'recent' ? copy.queryRangeRecent(range.limit) : copy.queryRangeUnknown;
  return (
    <p id="ops-query-range" role="note" aria-label={copy.queryRangeLabel}
      className={`text-xs leading-5 ${range.state === 'recent' ? 'text-slate-400'
        : 'rounded-xl border border-amber-300/25 bg-amber-300/[0.08] px-3 py-2 text-amber-100'}`}>
      {detail}
    </p>
  );
}

function useOpsCopy() {
  return adminAiOpsCopy[useLanguage().language];
}


/** 색은 급한 정도에만 쓴다. 글자로도 항상 같은 뜻을 말한다. */
const PRIORITY_TEXT: Record<Priority, string> = {
  P0: 'text-rose-300',
  P1: 'text-amber-200',
  P2: 'text-slate-300',
  P3: 'text-slate-400',
};

const AUTOMATION_META: Record<AutomationStatus, { label: string; className: string }> = {
  ok: { label: '정상', className: 'text-emerald-200 bg-emerald-400/10 border-emerald-400/25' },
  attention: { label: '수동 확인', className: 'text-rose-200 bg-rose-400/10 border-rose-400/25' },
  retrying: { label: '재시도 중', className: 'text-amber-100 bg-amber-300/10 border-amber-300/25' },
  off: { label: '꺼짐', className: 'text-slate-300 bg-white/[0.04] border-white/10' },
  unknown: { label: '확인 실패', className: 'text-rose-200 bg-rose-400/10 border-rose-400/25' },
  unlinked: { label: '미연동', className: 'text-violet-200 bg-violet-400/10 border-violet-400/25' },
};

function kstDayStart(nowMs = Date.now()) {
  const shifted = new Date(nowMs + 9 * 60 * 60 * 1000);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 9 * 60 * 60 * 1000;
}

function shortId(value: string) {
  if (!value) return '-';
  if (value.length <= 18) return value;
  return `${value.slice(0, 9)}…${value.slice(-5)}`;
}

function formatKst(value: string | number, locale: string) {
  if (!value) return '-';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value).slice(0, 10) || '-';
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Seoul',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatTripDate(value: string, copy: ReturnType<typeof useOpsCopy>, withWeekday = false) {
  if (!value) return copy.dateUnknown;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+09:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(copy.locale, { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', ...(withWeekday ? { weekday: 'short' } : {}) }).format(date);
}

/** "오늘 출발", "내일 출발" 처럼 바로 와닿는 말로. 그 밖의 날은 날짜로 말한다. */
function departureLabel(value: string, copy: ReturnType<typeof useOpsCopy>) {
  const tripMs = Date.parse(`${value.slice(0, 10)}T00:00:00+09:00`);
  if (!Number.isFinite(tripMs)) return copy.dateUnknown;
  const days = Math.round((tripMs - kstDayStart()) / 86_400_000);
  if (days === 0) return copy.departsToday;
  if (days === 1) return copy.departsTomorrow;
  return copy.departsOn(formatTripDate(value, copy));
}

function dayHeading(value: string, copy: ReturnType<typeof useOpsCopy>) {
  const date = formatTripDate(value, copy, true);
  const days = Math.round((Date.parse(`${value.slice(0, 10)}T00:00:00+09:00`) - kstDayStart()) / 86_400_000);
  if (days === 0) return `${copy.today} · ${date}`;
  if (days === 1) return `${copy.tomorrow} · ${date}`;
  return date;
}

/** 예약 원본에 남은 상품 코드를 사람이 읽는 이름으로 바꾼다. 모르는 값은 그대로 둔다. */
function reservationName(item: ReservationItem, language: Language) {
  if (item.sourceSystem === 'mood_bookings') return item.label === 'vehicle' ? adminAiOpsCopy[language].moodVehicle : item.label;
  return prettyProductLabel(item.label, language);
}

function ageLabel(hours: number, copy: ReturnType<typeof useOpsCopy>) {
  if (hours < 1) return copy.ageWithinHour;
  if (hours < 24) return copy.ageHours(hours);
  return copy.ageDays(Math.floor(hours / 24));
}

/** 서버 제목 끝의 짧은 번호('… · abc123')를 떼어 낸다. '3건' 같은 개수는 제목의 일부다. */
function splitTitle(title: string) {
  const match = title.match(/^(.+) · (\S+)$/);
  if (!match || /건$/.test(match[2])) return { text: title, id: '' };
  return { text: match[1], id: match[2] };
}

function workItemTitle(item: WorkItem, copy: ReturnType<typeof useOpsCopy>) {
  const isOutboundEmailRetry = item.type === 'automation'
    && item.workItemId === 'automation:email_retry'
    && item.sourceSystem === 'email_retry'
    && item.sourceRecordId === 'email_retry';
  // 번호는 제목이 아니라 아랫줄에 둔다. 제목에는 무슨 일인지만 남긴다.
  if (!isOutboundEmailRetry) return splitTitle(item.title).text;
  // automationWorkItems supplies this suffix; preserve its count without recalculating it.
  const countSuffix = item.title.match(/^고객 이메일( · \d+건)$/)?.[1];
  return countSuffix ? `${copy.outboundEmailRetry}${countSuffix}` : item.title;
}

function reservationStatusLabel(status: string, copy: ReturnType<typeof useOpsCopy>) {
  const normalized = status.toLowerCase();
  const labels: Record<string, string> = copy.reservationLabels;
  return labels[normalized] || status || copy.statusUnknown;
}

function dispatchLabel(status: string, copy: ReturnType<typeof useOpsCopy>) {
  const normalized = status.toLowerCase();
  if (normalized === 'accepted') return copy.dispatchAccepted;
  if (normalized === 'not_required') return copy.dispatchNotRequired;
  if (normalized === 'rejected') return copy.dispatchRejected;
  if (normalized === 'waiting') return copy.dispatchWaiting;
  if (normalized === 'no_answer') return copy.dispatchNoAnswer;
  if (normalized === 'mismatch') return copy.dispatchMismatch;
  if (normalized === 'changed') return copy.dispatchChanged;
  return copy.dispatchUnknown;
}

/** 기사를 다시 정해야 하는 까닭(거절, 답 없음, 다른 기사가 수락). '기사 배정' 이라고만 하면 이미 보낸 배차인지 모른다. */
const dispatchTrouble = (item: { dispatchStatus: string }, copy: ReturnType<typeof useOpsCopy>) => (
  ['rejected', 'no_answer', 'mismatch'].includes(item.dispatchStatus) ? dispatchLabel(item.dispatchStatus, copy) : '');

/** 접어 둔 설정 안에 알림 꺼짐이 숨지 않도록 제목 줄에서 알려 준다. */
function notificationsAllowed() {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

function isExternal(url: string) {
  return /^https?:\/\//.test(url);
}

/** 머리글 한 줄: 언제 확인한 자료인지. 실패·일부만 읽음은 색과 글자로 함께 알린다. */
function RefreshBadge({
  mode,
  lastFetchedAt,
  syncing,
  isPreview,
  failed,
  partial,
}: {
  mode: 'server' | 'preview';
  lastFetchedAt: number | null;
  syncing: boolean;
  isPreview: boolean;
  failed: boolean;
  partial: boolean;
}) {
  const copy = useOpsCopy();
  const updated = lastFetchedAt && Number.isFinite(lastFetchedAt) ? copy.updatedAt(formatKst(lastFetchedAt, copy.locale)) : copy.refreshPending;
  if (mode === 'preview' && lastFetchedAt == null) {
    return <div role="status" aria-label={copy.refreshStatus} className="text-xs text-slate-400">{copy.previewData}</div>;
  }
  return (
    <div role="status" aria-label={copy.refreshStatus} className="truncate text-xs">
      <span className={isPreview ? 'mr-1.5 text-violet-200' : 'sr-only'}>{isPreview ? copy.previewMode : copy.serverMode}</span>
      <span className={failed ? 'text-rose-200' : partial ? 'text-amber-100' : 'text-slate-400'}>
        {syncing ? copy.refreshing : failed ? copy.refreshFailed : lastFetchedAt ? (partial ? copy.refreshPartial : copy.refreshComplete) : copy.refreshPending} · {updated}
      </span>
    </div>
  );
}

function DeepLink({ to, children, className = '' }: { to: string; children: ReactNode; className?: string }) {
  const common = `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111318] ${className}`;
  if (isExternal(to)) {
    return (
      <a href={to} target="_blank" rel="noopener noreferrer" className={common}>
        {children}
      </a>
    );
  }
  return <Link to={to} className={common}>{children}</Link>;
}

const SECTION_CLASS = 'min-w-0 scroll-mt-20 border-t border-white/[0.1] pt-5';
const SECTION_TITLE_CLASS = 'text-lg font-bold text-white';
const ROW_CLASS = 'flex min-h-[60px] items-center gap-3 py-3 hover:bg-white/[0.03]';
const GROUP_SUMMARY_CLASS = 'flex min-h-[52px] cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 [&::-webkit-details-marker]:hidden';
const MORE_BUTTON_CLASS = 'min-h-[44px] min-w-[44px] rounded-xl border border-white/15 px-4 text-sm font-semibold text-slate-100 hover:bg-white/[0.05] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300';

/** 숫자 네 개는 그 목록으로 내려가는 길이기도 하다. 상자와 색을 빼고 숫자만 크게 둔다. */
function SummaryCard({ label, value, detail, href, urgent = false, partial = false }: {
  label: string;
  value: number;
  detail: string;
  href: string;
  urgent?: boolean;
  partial?: boolean;
}) {
  const copy = useOpsCopy();
  return (
    <Link to={href} className="block min-h-[44px] min-w-0 rounded-lg py-2.5 hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
      <span className="block truncate text-[13px] text-slate-300">{label}</span>
      <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        {partial && value === 0 ? (
          <span className="text-lg font-bold text-amber-100">{copy.countUnavailable}</span>
        ) : (
          <span className={`text-2xl font-bold tabular-nums ${urgent && value > 0 ? 'text-rose-300' : 'text-white'}`}>{value}<span className="ml-0.5 text-sm font-medium text-slate-300">{copy.countUnit}</span></span>
        )}
        <span className={`text-xs ${partial ? 'text-amber-100' : 'text-slate-400'}`}>{partial ? copy.partialData : detail}</span>
      </span>
    </Link>
  );
}

function WorkQueue({ items, reservations, sectionId, partial = false }: { items: WorkItem[]; reservations: ReservationItem[]; sectionId?: string; partial?: boolean }) {
  const copy = useOpsCopy();
  const { language } = useLanguage();
  const [visibleCount, setVisibleCount] = useState(WORK_PAGE_SIZE);
  const remaining = Math.max(0, items.length - visibleCount);
  const reservationById = useMemo(() => new Map(reservations.map((item) => [item.workItemId, item])), [reservations]);
  return (
    <section id={sectionId} className={SECTION_CLASS} aria-labelledby="work-queue-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="work-queue-title" className={SECTION_TITLE_CLASS}>{copy.workTitle}</h2>
        <span className="shrink-0 text-sm font-semibold text-slate-300">
          {partial && items.length === 0 ? copy.countUnavailable : copy.count(items.length)}
        </span>
      </div>
      {partial && <p className="mt-1 text-xs text-amber-100">{copy.partialData}</p>}

      {items.length === 0 ? (
        <div className="mt-3 flex items-start gap-3 py-4">
          {partial ? <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-100" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />}
          <div>
            <p className={`text-[15px] font-semibold ${partial ? 'text-amber-100' : 'text-white'}`}>{partial ? copy.workPartialEmpty : copy.workEmpty}</p>
            <p className="mt-1 text-[13px] leading-5 text-slate-300">{partial ? copy.workPartialEmptyDetail : copy.workEmptyDetail}</p>
          </div>
        </div>
      ) : (
        <div className="mt-2 divide-y divide-white/[0.08]">
          {items.slice(0, visibleCount).map((item) => {
            const reservation = reservationById.get(item.workItemId);
            const title = reservation ? `${departureLabel(reservation.tripAt, copy)} · ${item.nextAction}` : workItemTitle(item, copy);
            const facts = reservation
              ? [dispatchTrouble(reservation, copy), reservationName(reservation, language), shortId(reservation.bookingRef)]
              : [item.nextAction, item.eventDate ? formatTripDate(item.eventDate, copy) : '', splitTitle(item.title).id];
            if (item.ageHours > 0) facts.push(ageLabel(item.ageHours, copy));
            return (
              <DeepLink key={item.workItemId} to={item.deepLink} className={ROW_CLASS}>
                <span className={`shrink-0 self-start pt-0.5 text-[13px] font-bold ${language === 'en' ? 'w-[72px]' : 'w-9'} ${PRIORITY_TEXT[item.priority]}`}>
                  {copy.priorityLabels[item.priority]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[15px] font-semibold leading-snug text-white [word-break:keep-all]">{title}</span>
                  <span className="mt-0.5 line-clamp-2 break-words text-[13px] leading-5 text-slate-400 [word-break:keep-all]">{facts.filter(Boolean).join(' · ')}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              </DeepLink>
            );
          })}
          {items.length > WORK_PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
              <p role="status" className="text-[13px] text-slate-300">{copy.shown(Math.min(visibleCount, items.length), items.length)}</p>
              <button type="button" disabled={remaining === 0}
                onClick={() => setVisibleCount((count) => count + WORK_PAGE_SIZE)}
                className={MORE_BUTTON_CLASS}>
                {remaining ? copy.moreWork(Math.min(WORK_PAGE_SIZE, remaining)) : copy.allShown}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function AutomationPanel({ items, sectionId, failedSources }: { items: AutomationItem[]; sectionId?: string; failedSources: ReadonlySet<string> }) {
  const copy = useOpsCopy();
  const sourceByKey: Record<string, string> = {
    email_retry: 'pending_email_retries', processor_retry: 'pending_processor_retries',
    planner_retry: 'pending_ai_planner_retries', inquiry_auto_ack: 'runtime_flags',
  };
  return (
    <section id={sectionId} className="scroll-mt-20" aria-labelledby="automation-title">
      <div>
        <h2 id="automation-title" className="text-[15px] font-bold text-white">{copy.automationTitle}</h2>
        <p className="mt-1 text-xs text-slate-400">{copy.automationDetail}</p>
      </div>
      <div className="mt-2 divide-y divide-white/[0.08]">
        {items.map((item) => {
          const sourceFailed = failedSources.has(sourceByKey[item.key]);
          const status = sourceFailed ? 'unknown' : item.status;
          const meta = AUTOMATION_META[status];
          return (
            <DeepLink
              key={item.key}
              to={item.deepLink}
              className={ROW_CLASS}
            >
              {status === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
              ) : status === 'attention' || status === 'unknown' ? (
                <TriangleAlert className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
              ) : (
                <CircleDot className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-100">{item.key === 'email_retry' ? copy.outboundEmailRetry : item.key === 'inquiry_auto_ack' ? copy.autoAckLabel : item.label}</span>
                  <span className={`rounded-md border px-1.5 py-0.5 text-xs font-semibold ${meta.className}`}>{item.key === 'email_retry' && status === 'ok' ? copy.sendingQueueEmpty : copy.automationLabels[status]}</span>
                </span>
                <span className="mt-0.5 block text-[13px] leading-5 text-slate-300">{sourceFailed ? copy.sourceFailed : item.key === 'inquiry_auto_ack' ? status === 'ok' ? copy.autoAckReadyDetail : copy.autoAckNotReadyDetail : item.detail}</span>
              </span>
              {isExternal(item.deepLink) ? (
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              )}
            </DeepLink>
          );
        })}
      </div>
      {items.some((item) => item.key === 'email_retry') && <p className="mt-3 text-xs leading-5 text-slate-300">{copy.sendingQueueDetail}</p>}
    </section>
  );
}

function ReservationsPanel({ reservations, sectionId, partial = false }: { reservations: ReservationItem[]; sectionId?: string; partial?: boolean }) {
  const copy = useOpsCopy();
  const { language } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const requestedFilter = new URLSearchParams(location.search).get('period');
  const filter: ReservationFilter = requestedFilter === 'today' || requestedFilter === 'all' ? requestedFilter : 'week';
  const [visibleCount, setVisibleCount] = useState(RESERVATION_PAGE_SIZE);
  const setFilter = (next: ReservationFilter) => {
    const search = new URLSearchParams(location.search);
    search.set('period', next);
    setVisibleCount(RESERVATION_PAGE_SIZE);
    navigate({ pathname: location.pathname, search: search.toString(), hash: location.hash }, { replace: true, preventScrollReset: true });
  };
  const start = kstDayStart();
  const visible = useMemo(() => {
    // Preserve the existing server range: today plus the following seven KST days.
    const end = filter === 'today' ? start + 24 * 60 * 60 * 1000 : start + 8 * 24 * 60 * 60 * 1000;
    if (filter === 'all') return reservations;
    return reservations.filter((item) => item.tripAtMs >= start && item.tripAtMs < end);
  }, [filter, reservations, start]);
  const remaining = Math.max(0, visible.length - visibleCount);

  const filters: { key: ReservationFilter; label: string }[] = [
    { key: 'today', label: copy.today },
    { key: 'week', label: copy.week },
    { key: 'all', label: copy.allRecent },
  ];

  const shown = visible.slice(0, visibleCount);
  const days: { day: string; items: ReservationItem[] }[] = [];
  for (const item of shown) {
    const day = item.tripAt.slice(0, 10);
    const last = days[days.length - 1];
    if (last && last.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }

  return (
    <section id={sectionId} className={SECTION_CLASS} aria-labelledby="reservations-title">
      <h2 id="reservations-title" className={SECTION_TITLE_CLASS}>{copy.reservationsTitle}</h2>
      {partial && <p className="mt-1 text-xs text-amber-100">{copy.partialData}</p>}
      <div className="-ml-3 mt-1 flex gap-1" role="group" aria-label={copy.reservationFilterLabel}>
        {filters.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(item.key)}
            className={`min-h-[44px] min-w-[44px] border-b-2 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${
              filter === item.key ? 'border-violet-300 text-white' : 'border-transparent text-slate-400 hover:text-white'
            }`}
            aria-pressed={filter === item.key}
          >
            {item.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="mt-3 py-4 text-[15px] text-slate-300">
          {partial ? copy.reservationsPartialEmpty : copy.reservationsEmpty}
        </p>
      ) : (
        <div>
          {days.map(({ day, items }, index) => (
            <div key={`${day}:${index}`} className="mt-4">
              <h3 className="text-[13px] font-semibold text-slate-300">{day ? dayHeading(day, copy) : copy.dateUnknown}</h3>
              <div className="mt-1 divide-y divide-white/[0.08]">
                {items.map((item) => (
                  <DeepLink
                    key={item.workItemId}
                    to={item.deepLink}
                    className="grid min-h-[60px] grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 py-3 hover:bg-white/[0.03]"
                  >
                    <span className="min-w-0 break-words text-[15px] font-semibold leading-snug text-white">
                      {reservationName(item, language)}
                      {item.isTest && <span className="ml-2 text-xs font-semibold text-amber-200">{copy.test}</span>}
                    </span>
                    <span className={`text-right text-[13px] font-semibold ${item.actionRequired ? PRIORITY_TEXT[item.priority] : 'text-slate-300'}`}>
                      {item.actionRequired ? [item.nextAction, dispatchTrouble(item, copy)].filter(Boolean).join(' · ')
                        : item.sourceSystem === 'bookings' ? dispatchLabel(item.dispatchStatus, copy)
                          : ''}
                    </span>
                    <span className="col-span-2 mt-0.5 flex flex-wrap gap-x-1.5 text-[13px] leading-5 text-slate-400">
                      <span>{reservationStatusLabel(item.reservationStatus, copy)}</span>
                      <span aria-hidden="true">·</span>
                      {item.sourceLabel !== reservationStatusLabel(item.reservationStatus, copy) && (
                        <><span>{item.sourceLabel}</span><span aria-hidden="true">·</span></>
                      )}
                      <span className="min-w-0 break-all">{shortId(item.bookingRef)}</span>
                    </span>
                  </DeepLink>
                ))}
              </div>
            </div>
          ))}
          {visible.length > RESERVATION_PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
              <p role="status" className="text-[13px] text-slate-300">{copy.shown(Math.min(visibleCount, visible.length), visible.length)}</p>
              <button type="button" disabled={remaining === 0}
                onClick={() => setVisibleCount((count) => count + RESERVATION_PAGE_SIZE)}
                className={MORE_BUTTON_CLASS}>
                {remaining ? copy.moreReservations(Math.min(RESERVATION_PAGE_SIZE, remaining)) : copy.allShown}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function InboxSummary({ summary, sectionId, failedSources }: { summary: OpsSummary; sectionId?: string; failedSources: ReadonlySet<string> }) {
  const copy = useOpsCopy();
  const entries = [
    { label: copy.webInquiries, count: summary.openInquiries, to: '/admin/claims?tab=inquiries', partial: hasSourceFailure(failedSources, WEB_INQUIRY_SOURCES) },
    { label: copy.csInquiries, count: summary.openCs, to: '/admin/ops?tab=review', partial: failedSources.has('cs_tickets') },
    { label: copy.paymentReviews, count: summary.paymentReviews, to: '/admin/payment-reviews', partial: failedSources.has('payment_reviews') },
  ];
  return (
    <section id={sectionId} className="scroll-mt-20 divide-y divide-white/[0.08]" aria-label={copy.inboxLabel}>
      {entries.map((entry) => (
        <DeepLink key={entry.label} to={entry.to} className="flex min-h-[52px] items-center gap-3 py-2.5 hover:bg-white/[0.03]">
          <span className="min-w-0 flex-1 text-[15px] font-semibold text-white">{entry.label}</span>
          {entry.partial && <span className="text-xs text-amber-100">{copy.partialData}</span>}
          <span className={`text-[15px] font-bold tabular-nums ${entry.count > 0 ? 'text-white' : 'text-slate-400'}`}>{entry.partial && entry.count === 0 ? copy.countUnavailable : copy.count(entry.count)}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
        </DeepLink>
      ))}
    </section>
  );
}

function SourceHealth({ data, sectionId, failedSources }: { data: OpsCenterData; sectionId?: string; failedSources: ReadonlySet<string> }) {
  const copy = useOpsCopy();
  return (
    <details id={sectionId} className="scroll-mt-20 border-t border-white/[0.08] pt-2 text-sm">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-bold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
        <span className="flex items-center gap-2">
          <Stethoscope className="h-4 w-4 text-violet-200" aria-hidden="true" />
          {copy.sourcesTitle}
        </span>
        <span className="text-xs font-medium text-slate-400">
          {failedSources.size > 0 ? copy.sourceFailures(failedSources.size) : copy.allSourcesResponded}
        </span>
      </summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {(data.sources || []).map((source) => (
          <div key={source.key} className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5">
            {source.ok && !failedSources.has(source.key) ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate text-xs text-slate-300">{source.label}</span>
            <span className="shrink-0 text-xs font-bold text-slate-400">
              {source.ok && !failedSources.has(source.key) ? copy.sourceCount(source.count, source.possiblyTruncated) : copy.sourceFailed}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-400">
        {Number.isSafeInteger(data.window?.perSourceLimit) && data.window.perSourceLimit > 0
          ? copy.sourceDetail(data.window.perSourceLimit, data.deduplication.removedMirrorCount)
          : copy.queryRangeUnknown}
      </p>
    </details>
  );
}

interface AdminAiOpsCenterProps {
  previewData?: OpsCenterData;
  previewExternalInbox?: ExternalInboxOverview;
  /** DEV fixture only; this never reaches the production inbox endpoint. */
  previewExternalInboxRetentionAction?: (input: { messageId: string; expectedRevision: number; action: 'close' | 'reopen' | 'protect'; confirmation?: 'ordinary_no_evidence' }) => Promise<ExternalInboxRetention>;
  /** DEV fixture only; production reply requests always use the server-authenticated endpoint. */
  previewCompanyEmailReplyTransport?: CompanyEmailReplyTransport;
  previewWhatsAppReplyTransport?: CompanyEmailReplyTransport<"whatsapp">;
  previewLineReplyTransport?: CompanyEmailReplyTransport<"line">;
  previewWebchat?: WebchatOverview;
  previewWebchatDetails?: Record<string, WebchatDetail>;
  previewOperationalChecks?: OperationalChecksData;
  /** DEV fixture only; cannot override errors in the production request path. */
  previewFailure?: string;
}

function UnconnectedChannels() {
  const copy = useOpsCopy();
  return (
    <section className="border-t border-white/[0.08] pt-4" aria-labelledby="unconnected-channels-title">
      <h2 id="unconnected-channels-title" className="text-sm font-bold text-slate-200">{copy.additionalConnectionsTitle}</h2>
      <dl className="mt-2 grid gap-2 sm:grid-cols-3">
        {[copy.apiHostingCosts].map((label) => (
          <div key={label} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] px-3 py-2.5">
            <dt className="text-xs font-semibold text-slate-200">{label}</dt>
            <dd className="text-xs text-violet-200">{copy.notConnected}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function AdminAiOpsCenter({ previewData, previewFailure, previewExternalInbox, previewExternalInboxRetentionAction, previewCompanyEmailReplyTransport, previewWhatsAppReplyTransport, previewLineReplyTransport, previewWebchat, previewWebchatDetails, previewOperationalChecks }: AdminAiOpsCenterProps = {}) {
  const { language, changeLanguage } = useLanguage();
  const copy = useOpsCopy();
  usePageMeta({ title: copy.pageTitle, description: copy.pageDescription });
  const { user } = useAuth();
  const [fetchedData, setData] = useState<OpsCenterData | null>(() => previewData ? null : readOpsCache<OpsCenterData>(user?.uid));
  const data = previewData || fetchedData;
  const [loading, setLoading] = useState(false);
  const [requestError, setError] = useState<string | null>(null);
  const error = previewData ? previewFailure || null : requestError;
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(() => {
    const initial = previewData || fetchedData;
    return initial ? Date.parse(initial.generatedAt) : null;
  });
  const isMountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const foregroundRefreshUntilRef = useRef(0);
  const serverMode = previewData == null;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (previewData) return;
    if (!user) return;
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/admin-ai-ops-center?limit=180', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload: ApiResponse = await response.json();
      if (!response.ok || !payload.ok || !payload.data) {
        throw new Error(payload.error || 'ops-load-failed');
      }
      if (isMountedRef.current) {
        setData(payload.data);
        writeOpsCache(user.uid, payload.data);
        setGlanceHome(payload.data.glanceHome === true);
        setLastFetchedAt(Date.parse(payload.data.generatedAt));
      }
    } catch (loadError) {
      if (isMountedRef.current) {
        setError(loadError instanceof Error ? loadError.message || 'ops-load-failed' : 'ops-load-failed');
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
      inFlightRef.current = false;
    }
  }, [previewData, user]);

  const triggerForegroundRefresh = useCallback(() => {
    if (!serverMode) return;
    if (document.hidden) return;
    if (inFlightRef.current) return;
    const now = Date.now();
    if (now < foregroundRefreshUntilRef.current) return;
    foregroundRefreshUntilRef.current = now + FOREGROUND_REFRESH_DEBOUNCE_MS;
    void load();
  }, [load, serverMode]);

  const handleForegroundReturn = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.hidden) return;
    triggerForegroundRefresh();
  }, [triggerForegroundRefresh]);

  useEffect(() => {
    const timerId = window.setTimeout(() => { void load(); }, 0);
    if (serverMode) {
      window.addEventListener('focus', handleForegroundReturn);
      document.addEventListener('visibilitychange', handleForegroundReturn);
    }
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('focus', handleForegroundReturn);
      document.removeEventListener('visibilitychange', handleForegroundReturn);
    };
  }, [load, handleForegroundReturn, serverMode]);

  const timestamp = previewData ? Date.parse(previewData.generatedAt) : lastFetchedAt;
  const visibleTimestamp = timestamp && Number.isFinite(timestamp) ? timestamp : null;
  const mode: 'server' | 'preview' = serverMode ? 'server' : 'preview';

  const visibleWorkItems = useMemo(() => data ? data.workItems.filter((item) => item.actionRequired) : [], [data]);
  const failedSources = useMemo(() => failedSourceKeys(data), [data]);
  const partial = failedSources.size > 0;
  const overallPartial = partial
    || data?.recordedAiUsage?.status === 'unknown'
    || data?.recordedAiUsage?.status === 'partial'
    || data?.ownerDispatchReadiness?.state === 'unknown';
  const reservationsPartial = hasSourceFailure(failedSources, RESERVATION_SOURCES);
  // 시스템 묶음은 접혀 있으므로 안에 볼 것이 있으면 제목에서 센다.
  const systemAttention = (data?.summary.automationAttention || failedSources.size)
    + (data?.recordedAiUsage?.status === 'unknown' || data?.recordedAiUsage?.status === 'partial' ? 1 : 0);
  const { hash, search } = useLocation();
  const opened = new URLSearchParams(search); // 방금 온 알림에서 온 주소(?inbox= · ?chat=)
  const fromAlert = useMemo(() => alertWork(search), [search]); // 알림에서 답장을 적었거나 "AI 초안"을 눌렀다
  const replyToken = useMemo(() => (user ? () => user.getIdToken() : null), [user]);
  const navigate = useNavigate();
  const closeAlertReply = useCallback(() => {
    const rest = new URLSearchParams(search);
    rest.delete('typed');
    rest.delete('draft');
    navigate({ search: rest.toString() }, { replace: true, preventScrollReset: true });
  }, [navigate, search]);
  const hasData = Boolean(data);
  useEffect(() => {
    const target = hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
    if (!target) return;
    for (let node: HTMLElement | null = target; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    target.scrollIntoView?.({ block: 'start' });
  }, [hash, hasData]);
  const inquiriesPartial = hasSourceFailure(failedSources, [...WEB_INQUIRY_SOURCES, 'cs_tickets']);

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100" translate="no">
      <AdminPageHeader
        title={copy.title}
        showBack={false}
        detail={<RefreshBadge mode={mode} lastFetchedAt={visibleTimestamp} syncing={loading} isPreview={!serverMode} failed={Boolean(error)} partial={overallPartial} />}
        actions={
          <Link to="/admin" className="hidden min-h-[44px] items-center rounded-xl px-3 text-sm font-semibold text-slate-200 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 md:inline-flex">
            {copy.adminHome}
          </Link>
        }
        onRefresh={() => { void load(); }}
        refreshing={loading}
      />

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 sm:px-6">
        {serverMode && <OwnerRecentAlerts refreshKey={lastFetchedAt} />}
        {error && (
          <div role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-rose-100">{data ? copy.staleTitle : copy.loadErrorTitle}</p>
                {data && <p className="mt-1 text-xs text-slate-200">{copy.staleDetail(visibleTimestamp ? formatKst(visibleTimestamp, copy.locale) : '-')}</p>}
                <p className="mt-1 break-words text-xs text-slate-300">{error === 'ops-load-failed' ? copy.loadError : error}</p>
                <button
                  type="button"
                  onClick={() => { void load(); }}
                  disabled={loading}
                  className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-300/25 bg-rose-300/10 px-4 text-sm font-bold text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> {copy.retry}
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && !data && (
          <div role="status" aria-live="polite" className="flex min-h-64 items-center justify-center ">
            <div className="text-center">
              <Loader2 className="mx-auto h-7 w-7 animate-spin text-violet-300" aria-hidden="true" />
              <p className="mt-3 text-sm text-slate-300">{copy.loading}</p>
            </div>
          </div>
        )}

        {data && (
          <>
            {partial && (
              <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-amber-300/25 bg-amber-300/[0.08] px-3.5 py-3 text-xs leading-5 text-amber-100">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p><b>{copy.partialErrorTitle}</b> {copy.partialErrorDetail}</p>
              </div>
            )}

            <div>
              <QueryRangeNotice data={data} failedSources={failedSources} />
              <section id="ops-summary" className="mt-1 grid scroll-mt-20 grid-cols-2 gap-x-6 sm:grid-cols-4" aria-label={copy.summaryLabel} aria-describedby="ops-query-range">
                <SummaryCard label={copy.actionRequired} value={data.summary.actionRequired} partial={partial}
                  detail={copy.urgentCount(data.summary.urgent)} href="#ops-queue" urgent={data.summary.urgent > 0} />
                <SummaryCard label={copy.todayReservations} value={data.summary.todayReservations} partial={reservationsPartial}
                  detail={copy.upcomingCount(data.summary.upcoming7d)} href="#ops-reservation" />
                <SummaryCard label={copy.unansweredInquiries} value={data.summary.openInquiries + data.summary.openCs} partial={inquiriesPartial}
                  detail={copy.inquiryCounts(data.summary.openInquiries, data.summary.openCs)} href="#ops-inbox" />
                <SummaryCard label={copy.automationAttention} value={data.summary.automationAttention} partial={partial}
                  detail={copy.automationAttentionDetail} href="#ops-system" />
              </section>
            </div>

            <div className="grid grid-cols-1 items-start gap-x-10 gap-y-7 lg:grid-cols-2">
              <WorkQueue items={visibleWorkItems} reservations={data.reservations} sectionId="ops-queue" partial={partial} />
              <ReservationsPanel reservations={data.reservations} sectionId="ops-reservation" partial={reservationsPartial} />
            </div>
          </>
        )}
        <div id="ops-inbox" className={`${SECTION_CLASS} mt-2 grid gap-6`}>
          <div>
            <h2 className={SECTION_TITLE_CLASS}>{copy.inquiries}</h2>
            {data && <InboxSummary summary={data.summary} sectionId="ops-web-inbox" failedSources={failedSources} />}
            <p className="mt-2 text-xs text-slate-400">{copy.inboxElsewhereHint}</p>
          </div>
          <AdminExternalInbox language={language} previewMode={!serverMode} previewData={previewExternalInbox} refreshKey={lastFetchedAt} retentionAction={previewExternalInboxRetentionAction} companyEmailReplyTransport={previewCompanyEmailReplyTransport} whatsappReplyTransport={previewWhatsAppReplyTransport} lineReplyTransport={previewLineReplyTransport} openId={opened.get('inbox') || ''} />
          <AdminWebchatInbox language={language} previewMode={!serverMode} previewData={previewWebchat} previewDetails={previewWebchatDetails} openId={opened.get('chat') || ''} />
          {serverMode && fromAlert && replyToken && <AlertReplySheet key={search} {...fromAlert} token={replyToken} onClose={closeAlertReply} />}
          <AdminManualGaps language={language} previewMode={!serverMode} />
          <AdminBotTryout language={language} previewMode={!serverMode} />
        </div>

        <details id="ops-system" className={`${SECTION_CLASS} mt-2 !pt-1`}>
          <summary className={GROUP_SUMMARY_CLASS}>
            <span className={SECTION_TITLE_CLASS}>{copy.systemTitle}</span>
            <span className={`text-[13px] font-semibold ${!data || systemAttention > 0 ? 'text-amber-200' : 'text-slate-400'}`}>
              {!data ? copy.countUnavailable : systemAttention > 0 ? copy.systemAttention(systemAttention) : copy.systemOk}
            </span>
          </summary>
          <div className="grid gap-6 pb-2 pt-3">
            {data && <AutomationPanel items={data.automation} sectionId="ops-automation" failedSources={failedSources} />}
            {data && <AdminOperationalChecks language={language} previewMode={!serverMode} previewData={previewOperationalChecks} />}
            {data && <SourceHealth data={data} sectionId="ops-source" failedSources={failedSources} />}
            <AdminChannelReadiness data={error ? null : data?.channelResponseReadiness} language={language} />
            <div id="ops-cost" className="scroll-mt-20"><AdminRecordedAiUsage data={data?.recordedAiUsage} language={language} /></div>
            <UnconnectedChannels />
            <p className="text-xs leading-5 text-slate-400">{copy.readOnly}</p>
          </div>
        </details>

        <details id="ops-settings" className={`${SECTION_CLASS} !pt-1`}>
          <summary className={GROUP_SUMMARY_CLASS}>
            <span className={SECTION_TITLE_CLASS}>{copy.setupTitle}</span>
            {serverMode && !notificationsAllowed() && <span className="text-[13px] font-semibold text-amber-200">{copy.notificationsOff}</span>}
          </summary>
          <div className="mt-3 grid gap-4">
            {serverMode && <OwnerNotificationSetup />}
            <OwnerDispatchReadiness readiness={error ? null : data?.ownerDispatchReadiness} language={language} loading={loading} />
          </div>
          <label className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-200">
            {copy.language}
            <select value={language} onChange={(event) => changeLanguage(event.target.value as Language)}
              className="min-h-[44px] min-w-[44px] rounded-lg border border-white/20 bg-[#111318] px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
              <option value="ko">한국어</option><option value="en">English</option><option value="ja">日本語</option><option value="zh">中文</option>
            </select>
          </label>
          <div className="mt-3"><OwnerControllerSetupPanel language={language} /></div>
        </details>
      </main>
    </div>
  );
}
