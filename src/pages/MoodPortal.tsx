/**
 * MoodPortal — MOOD B2B 선불 예약 포털 (숨은 /mood 모듈)
 *
 * 운영자 MOOD brand consulting (매니저업) 이 광고사에 시급 매니저/차량 제공.
 * 광고사가 선불 충전 후 예약마다 잔액 차감. (외상 = 잔액 음수 허용 정책)
 *
 * 🔒 고객 노출 금지: 공개 네비/링크/프리렌더에 절대 추가 안 함. 접근은
 *    로그인 + mood_config/allowlist 게이트로만. 비-allowlist 사용자는 "접근 권한 없음".
 *
 * 모바일 퍼스트 (운영자가 모바일로 더 많이 씀). 상태와 돈 요청은 이 파일이 쥐고,
 * 그리기는 components/mood 의 MoodHome(현황) · MoodBookingSheet(예약 한 장) ·
 * MoodBookingFlow(네 걸음 예약)가 한다. 옷은 mood.css, 움직임은 moodMotion.tsx.
 *
 * 인증: Firebase auth + ID 토큰을 authFetch 가 Authorization: Bearer 로 첨부.
 *
 * 💰 가격: 출발지/경유지(선택)/도착지 주소 입력 → /api/mood-route 가 네이버
 *    Directions 로 km/톨비 계산 → computeMoodTotalKRW 로 예상 금액 분해 표시
 *    (시급×시간 + 거리추가(50km↑) + 톨비). 🔴 실제 청구는 백엔드 재계산(P311).
 */
import { MOOD_BOOK_CUT_TEXT, moodFaultText } from '@/components/mood/moodFault';
import { GuardIfOwner } from '@/components/OwnerGuard';
import { lazy, Suspense, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import type { MoodPasteKeeper } from '@/components/mood/MoodAiBooking';
import { useAuth } from '@/hooks/useAuth';
import { signInWithGoogle } from '@/lib/firebase-auth';
import { authFetch } from '@/lib/authFetch';
import { signalAppReady } from '@/lib/appReady';
import { holdBack } from '@/lib/sheetBack';
import { maxConcurrentCount } from '@/lib/moodOverlap';
import { moodBookingErrorMessage, moodPriceChangeMessage, readMoodPriceChange } from '@/lib/moodBookingErrors';
import { MoodHome } from '@/components/mood/MoodHome';
import { MoodVan } from '@/components/mood/moodMotion';
import { calmMotion, motionWait } from '@/components/mood/moodCalm';
import {
  addMonths,
  formatBalance,
  makeMoodRequestKey,
  manualScheduleForRoute,
  monthKeyFromISO,
  moodShareDataFromBooking,
  todayISO,
  type LedgerTab,
  type MoodBooking,
  type MoodData,
  type MoodRoute,
  type MoodRouteSnapshot,
  type PortalTab,
} from '@/components/mood/moodPortalData';
import type { MoodFlowForm } from '@/components/mood/MoodBookingFlow';
import '@/components/mood/mood-font.css';
import '@/components/mood/mood.css';
import { normalizeMoodCoursePercentages } from '@/lib/moodBookingShare';
import {
  createMoodRouteSchedule,
  normalizeMoodRouteSchedule,
  setMoodRouteStopWaitMinutes,
  validateMoodRouteSchedule,
  type MoodRouteScheduleStop,
} from '@/lib/moodRouteSchedule';
import {
  MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE,
  formatMoodBookingRuleSummary,
  getMoodBookingBlockStatus,
  getMoodBookingDateRestriction,
  getMoodBookingNoticeRules,
  moodKstDateISO,
  parseMoodBookingAvailability,
  type MoodBookingAvailability,
} from '@/lib/moodBookingAvailability';
import type { AddressResult } from '@/components/charter/AddressAutocomplete';
import { PwaInstallButton } from '@/components/PwaInstallButton';
import { getLocaleSync } from '@/i18n';
import {
  MOOD_MIN_DURATION_HOURS,
  MOOD_DEFAULT_AIRPORT_CODE,
  normalizeAirportCode,
  computeMoodTotalKRW,
  formatKRW,
  type MoodServiceType,
  type MoodAirportCode,
} from '@/lib/moodPricing';

// 첫 화면에 필요 없는 큰 창은 따로 받아 둔다. 현황을 읽고 나면 한가할 때 미리 받으므로 누를 때 기다리지 않는다.
const LATER = {
  flow: () => import('@/components/mood/MoodBookingFlow'),
  sheet: () => import('@/components/mood/MoodBookingSheet'),
  ai: () => import('@/components/mood/MoodAiBooking'),
  change: () => import('@/components/mood/MoodBookingChangeModal'),
  receipt: () => import('@/components/mood/MoodReceiptModal'),
  guide: () => import('@/components/mood/MoodGuideModal'),
  share: () => import('@/components/mood/MoodBookingShareCard'),
  blocks: () => import('@/components/mood/MoodBookingBlockManager'),
  quote: () => import('@/components/mood/MoodQuoteBuilder'),
};
const MoodBookingFlow = lazy(() => LATER.flow().then((m) => ({ default: m.MoodBookingFlow })));
const MoodBookingSheet = lazy(() => LATER.sheet().then((m) => ({ default: m.MoodBookingSheet })));
const MoodAiBooking = lazy(() => LATER.ai().then((m) => ({ default: m.MoodAiBooking })));
const MoodBookingChangeModal = lazy(() => LATER.change().then((m) => ({ default: m.MoodBookingChangeModal })));
const MoodReceiptModal = lazy(() => LATER.receipt().then((m) => ({ default: m.MoodReceiptModal })));
const MoodGuideModal = lazy(() => LATER.guide().then((m) => ({ default: m.MoodGuideModal })));
const MoodBookingShareCard = lazy(() => LATER.share().then((m) => ({ default: m.MoodBookingShareCard })));
const MoodBookingCopyButton = lazy(() => LATER.share().then((m) => ({ default: m.MoodBookingCopyButton })));
const MoodBookingBlockManager = lazy(() => LATER.blocks().then((m) => ({ default: m.MoodBookingBlockManager })));
const MoodQuoteBuilder = lazy(() => LATER.quote().then((m) => ({ default: m.MoodQuoteBuilder })));

const MOOD_BOOKING_AVAILABILITY_CHANNEL = 'cocotrip-mood-booking-availability';
const EXTERNAL_AVAILABILITY_REFRESH_DEBOUNCE_MS = 800;

function Portal() {
  const { user, loading } = useAuth();
  const accountIdentity = user?.uid || user?.email || '';

  // 계정 전환 직후에는 이전 사용자의 응답을 절대 재사용하지 않는다. 같은 계정의
  // 새로고침은 기존 화면을 유지하되, uid(테스트 대역은 email)가 바뀌면 아래 data
  // 별칭이 첫 렌더부터 null 이 되어 관리자 UI와 고객 입력 컴포넌트를 즉시 내린다.
  const [loadedData, setLoadedData] = useState<{ accountIdentity: string; value: MoodData } | null>(null);
  const data = accountIdentity && loadedData?.accountIdentity === accountIdentity
    ? loadedData.value
    : null;
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const dataRequestSeq = useRef(0);
  // '일정 붙여넣기'에 적던 것. 현황에 다녀와도 남고, 로그인한 사람이 바뀌면 지운다. 기기에는 저장하지 않는다.
  const [pasteKeeper] = useState<MoodPasteKeeper>(() => {
    let draft: ReturnType<MoodPasteKeeper['load']> = null;
    return { load: () => draft, save: (next) => { draft = next; } };
  });
  const accountSessionSeqRef = useRef(0);
  const activeAccountIdentityRef = useRef(accountIdentity);
  const latestAvailabilityRevisionRef = useRef(-1);
  const latestAvailabilityRef = useRef<MoodBookingAvailability | null>(null);
  const availabilityChannelRef = useRef<BroadcastChannel | null>(null);
  const availabilityRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const availabilityRefreshQueuedRef = useRef(false);
  const availabilityRefreshTargetRevisionRef = useRef(-1);
  const lastExternalRefreshAtRef = useRef(0);

  useLayoutEffect(() => {
    activeAccountIdentityRef.current = accountIdentity;
  }, [accountIdentity]);

  // 아래 길 단추 (현황 / 예약하기 / 일정 붙여넣기 / 견적). 'manual' 은 현황 위에 예약 화면이 덮인 상태다.
  const [portalTab, setPortalTab] = useState<PortalTab>('status');
  // 예약 항목 클릭 시 영수증 모달 대상 (완료/일반 공용)
  const [selectedBooking, setSelectedBooking] = useState<MoodBooking | null>(null);
  // 표를 눌러 올라온 예약 한 장. 새로 읽은 내용이 바로 보이도록 번호만 든다.
  const [openBookingId, setOpenBookingId] = useState<string | null>(null);
  const [flowStep, setFlowStep] = useState(0);
  const [flowLeaving, setFlowLeaving] = useState(false);
  const [flowMonth, setFlowMonth] = useState(monthKeyFromISO(todayISO()));
  const [servicePicked, setServicePicked] = useState(false);
  const flowTicketRef = useRef<HTMLDivElement | null>(null);
  const [monthOpen, setMonthOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; again?: boolean } | null>(null);
  const [changeBooking, setChangeBooking] = useState<MoodBooking | null>(null);
  const [shareBooking, setShareBooking] = useState<MoodBooking | null>(null);
  const [shareRoute, setShareRoute] = useState<MoodRouteSnapshot | null>(null);
  const [shareRouteLoading, setShareRouteLoading] = useState(false);
  const [shareRouteError, setShareRouteError] = useState('');

  // 예약 폼 상태
  const [date, setDate] = useState(todayISO());
  const [startTime, setStartTime] = useState('10:00');
  const [durationHours, setDurationHours] = useState(3); // 차량/매니저 최소 3시간
  const [serviceType, setServiceType] = useState<MoodServiceType>('manager');
  const [airportDirection, setAirportDirection] = useState<'pickup' | 'sending'>('pickup');
  // 어느 공항인지 — 정액이 다름(인천 110,000 / 김포 80,000). 백엔드가 이 값으로 재계산.
  const [airportCode, setAirportCode] = useState<MoodAirportCode>(MOOD_DEFAULT_AIRPORT_CODE);
  const [submitting, setSubmitting] = useState(false);
  const [manualBookingComplete, setManualBookingComplete] = useState(false);
  const [formMsg, setFormMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [influencerName, setInfluencerName] = useState('');
  const [bookingNote, setBookingNote] = useState('');
  const [courseMoodPercentages, setCourseMoodPercentages] = useState<number[]>([100, 100]);
  const bookingRequestRef = useRef({ signature: '', key: '' });
  const bookingInFlightRef = useRef(false);

  // 경로(주소) 입력 상태 — 경유지는 네이버 지도처럼 개별 추가/삭제(최대 5, 백엔드 한도).
  const [origin, setOrigin] = useState('');
  const [waypoints, setWaypoints] = useState<string[]>([]);
  const [destination, setDestination] = useState('');
  const [manualRouteSchedule, setManualRouteSchedule] = useState<MoodRouteScheduleStop[]>(() => (
    createMoodRouteSchedule(2, '10:00')
  ));
  const [manualScheduleOpen, setManualScheduleOpen] = useState(false);
  // AddressAutocomplete(네이버 검색+미니지도 핀) 표시용 병렬 상태. 돈 경로는 위 문자열이 SSOT —
  // 서버가 재지오코딩(P311)하므로 API엔 문자열만 보낸다. AC는 확정 UI·좌표 보너스일 뿐.
  // waypointsAC 는 waypoints 와 인덱스·길이 항상 동기(add/remove/copy 시 함께 갱신).
  const [originAC, setOriginAC] = useState<AddressResult | null>(null);
  const [destinationAC, setDestinationAC] = useState<AddressResult | null>(null);
  const [waypointsAC, setWaypointsAC] = useState<(AddressResult | null)[]>([]);
  const [route, setRoute] = useState<MoodRoute | null>(null);
  // 공항 경유 우회거리(km) — 경유포함 − 직행 (2026-07-05). 예상 금액 detour 요금 표시용.
  const [airportDetourKm, setAirportDetourKm] = useState(0);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const routeSeq = useRef(0); // 경합 방지 — 최신 요청만 반영

  // 운영용 예약 리스트 상태
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>('upcoming');
  const [calendarMonth, setCalendarMonth] = useState(monthKeyFromISO(todayISO()));
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(todayISO());

  // 이용 안내 & Q&A 모달 (2026-07-05 — 직원 온보딩용, 헤더 ❓ 버튼)
  const [guideOpen, setGuideOpen] = useState(false);

  // ── 운영자 스케줄 메모 (2026-07-05 · 2026-07-27 무드에게도 공개) ──────
  // 읽기 = 포털 사용자 전원(무드 포함) — "이 날은 예약 잡지 말 것" 을 무드가 봐야 피할 수 있음.
  // 쓰기 = 운영자만 (서버 mood-notes 가 POST 를 admins 로 제한, 프론트는 isAdmin 일 때만 입력칸 렌더).
  const [scheduleNotes, setScheduleNotes] = useState<Record<string, string>>({});
  const [noteDraft, setNoteDraft] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteMsg, setNoteMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // (충전 폼·광고사 만들기 폼은 어드민 전용 → /mood 에서 제거. 어드민 관리자 화면으로 이관.)

  // 예약 취소 (2026-07-05) — 2단계 확인. 돈은 서버(mood-cancel)가 전액 환원(SSOT).
  const [cancelling, setCancelling] = useState(false);
  const [cancelledId, setCancelledId] = useState<string | null>(null); // 서버가 취소했다고 답한 예약 (도장)
  const [tornId, setTornId] = useState<string | null>(null); // 목록에서 찢어지는 표
  const [cancelMsg, setCancelMsg] = useState<string | null>(null);

  const [settlementNotice, setSettlementNotice] = useState<{ bookingId: string; text: string } | null>(null);

  // 예상 금액 분해 — base + 거리추가 + 톨비. 공항은 정액 + 경유 우회거리 요금.
  const breakdown = useMemo(
    () =>
      computeMoodTotalKRW({
        serviceType,
        durationHours,
        km: route?.km || 0,
        tollKRW: route?.tollKRW || 0,
        airportDetourKm, // 공항 경유 우회거리 (직행이면 0)
        airportCode,     // 인천/김포 정액 구분
      }),
    [serviceType, durationHours, route, airportDetourKm, airportCode],
  );
  const estimate = breakdown.amountKRW;

  /** 예약 종이를 새것으로. 앞 예약이 끝난 뒤와 로그인 계정이 바뀐 때 쓴다. */
  const clearForm = useCallback(() => {
    setManualBookingComplete(false);
    bookingRequestRef.current = { signature: '', key: '' };
    setServicePicked(false);
    setFlowStep(0);
    setDate(todayISO()); setStartTime('10:00'); setDurationHours(MOOD_MIN_DURATION_HOURS);
    setOrigin(''); setDestination(''); setWaypoints([]);
    setOriginAC(null); setDestinationAC(null); setWaypointsAC([]);
    setManualRouteSchedule(createMoodRouteSchedule(2, '10:00')); setManualScheduleOpen(false);
    setCourseMoodPercentages([100, 100]); setInfluencerName(''); setBookingNote('');
  }, []);

  const loadData = useCallback(async (clientId?: string, requestedAccountIdentity = accountIdentity) => {
    if (!requestedAccountIdentity) return;
    const requestSeq = ++dataRequestSeq.current;
    setDataLoading(true);
    setDataError(null);
    try {
      const qs = clientId ? `?clientId=${encodeURIComponent(clientId)}` : '';
      const res = await authFetch(`/api/mood-data${qs}`);
      const json = await res.json().catch(() => ({}));
      if (requestSeq !== dataRequestSeq.current) return;
      if (res.status === 403) {
        setForbidden(true);
        setLoadedData(null);
        latestAvailabilityRevisionRef.current = -1;
        latestAvailabilityRef.current = null;
        return;
      }
      if (!json?.ok) {
        if (json?.error === 'INVALID_BOOKING_AVAILABILITY_CONFIG') {
          latestAvailabilityRevisionRef.current = -1;
          latestAvailabilityRef.current = null;
          setLoadedData((current) => (
            current?.accountIdentity === requestedAccountIdentity
              ? { ...current, value: { ...current.value, bookingAvailability: null } }
              : current
          ));
        }
        setDataError(json?.error || `조회 실패 (${res.status})`);
        return;
      }
      setForbidden(false);
      const rawData = json.data as Omit<MoodData, 'bookingAvailability'> & { bookingAvailability?: unknown };
      const incomingAvailability = parseMoodBookingAvailability(rawData.bookingAvailability);
      setLoadedData((current) => {
        if (activeAccountIdentityRef.current !== requestedAccountIdentity) return current;
        const stateAvailability = current?.accountIdentity === requestedAccountIdentity
          ? current.value.bookingAvailability || null
          : null;
        const refAvailability = latestAvailabilityRef.current;
        const currentAvailability = stateAvailability && refAvailability
          ? stateAvailability.revision >= refAvailability.revision ? stateAvailability : refAvailability
          : stateAvailability || refAvailability;
        const availabilityIsStale = Boolean(
          incomingAvailability
          && currentAvailability
          && incomingAvailability.revision < currentAvailability.revision,
        );
        const nextAvailability = availabilityIsStale ? currentAvailability : incomingAvailability;
        latestAvailabilityRevisionRef.current = nextAvailability ? nextAvailability.revision : -1;
        latestAvailabilityRef.current = nextAvailability;
        return {
          accountIdentity: requestedAccountIdentity,
          value: { ...rawData, bookingAvailability: nextAvailability },
        };
      });
    } catch (e) {
      if (requestSeq !== dataRequestSeq.current) return;
      setDataError(moodFaultText(e, '조회 실패'));
    } finally {
      if (requestSeq === dataRequestSeq.current) setDataLoading(false);
    }
  }, [accountIdentity]);

  /* eslint-disable react-hooks/set-state-in-effect -- auth identity change is a privacy boundary: stale customer/admin state must be dropped before the next account response */
  useEffect(() => {
    // 같은 uid의 일반 재조회(loadData 호출)는 기존 화면을 유지한다. 여기서는 실제
    // 로그인 계정 변경/로그아웃 때만 요청 경합과 관리자 전용 탭 상태를 초기화한다.
    accountSessionSeqRef.current += 1;
    dataRequestSeq.current += 1;
    latestAvailabilityRevisionRef.current = -1;
    latestAvailabilityRef.current = null;
    availabilityRefreshInFlightRef.current = null;
    availabilityRefreshQueuedRef.current = false;
    availabilityRefreshTargetRevisionRef.current = -1;
    lastExternalRefreshAtRef.current = 0;
    setLoadedData(null);
    setDataError(null);
    setDataLoading(false);
    setForbidden(false);
    setPortalTab('status');
    pasteKeeper.save(null);
    // 앞 사람이 열어 둔 예약, 적던 예약, 알림도 함께 내린다.
    setOpenBookingId(null);
    setSelectedBooking(null);
    setChangeBooking(null);
    setShareBooking(null);
    setToast(null);
    setCancelledId(null);
    setTornId(null);
    setCancelMsg(null);
    setFlowLeaving(false);
    clearForm();
    if (accountIdentity) void loadData(undefined, accountIdentity);
  }, [accountIdentity, loadData, clearForm, pasteKeeper]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleBookingAvailabilityUpdated = useCallback((nextAvailability: MoodBookingAvailability) => {
    if (!accountIdentity || activeAccountIdentityRef.current !== accountIdentity) return;
    const previousRevision = latestAvailabilityRevisionRef.current;
    if (nextAvailability.revision < previousRevision) return;
    latestAvailabilityRevisionRef.current = nextAvailability.revision;
    latestAvailabilityRef.current = nextAvailability;
    setLoadedData((current) => (
      current?.accountIdentity === accountIdentity
        ? { ...current, value: { ...current.value, bookingAvailability: nextAvailability } }
        : current
    ));
    if (nextAvailability.revision > previousRevision) {
      availabilityChannelRef.current?.postMessage({
        type: 'booking-availability-updated',
        revision: nextAvailability.revision,
      });
    }
  }, [accountIdentity]);

  const refreshBookingAvailability = useCallback(() => {
    if (!accountIdentity) return Promise.resolve();
    if (availabilityRefreshInFlightRef.current) return availabilityRefreshInFlightRef.current;
    const requestedAccountIdentity = accountIdentity;
    const requestedAccountSession = accountSessionSeqRef.current;
    const request = (async () => {
      try {
        const response = await authFetch('/api/mood-booking-blocks');
        const json = await response.json().catch(() => ({}));
        if (activeAccountIdentityRef.current !== requestedAccountIdentity
          || accountSessionSeqRef.current !== requestedAccountSession) return;
        if (!response.ok || json?.ok !== true) {
          if (json?.error === 'INVALID_BOOKING_AVAILABILITY_CONFIG') {
            latestAvailabilityRevisionRef.current = -1;
            latestAvailabilityRef.current = null;
            setLoadedData((current) => (
              current?.accountIdentity === requestedAccountIdentity
                ? { ...current, value: { ...current.value, bookingAvailability: null } }
                : current
            ));
          }
          return;
        }
        const nextAvailability = parseMoodBookingAvailability(json?.data?.bookingAvailability);
        if (!nextAvailability) {
          latestAvailabilityRevisionRef.current = -1;
          latestAvailabilityRef.current = null;
          setLoadedData((current) => (
            current?.accountIdentity === requestedAccountIdentity
              ? { ...current, value: { ...current.value, bookingAvailability: null } }
              : current
          ));
          return;
        }
        if (nextAvailability.revision < latestAvailabilityRevisionRef.current) return;
        latestAvailabilityRevisionRef.current = nextAvailability.revision;
        latestAvailabilityRef.current = nextAvailability;
        if (nextAvailability.revision >= availabilityRefreshTargetRevisionRef.current) {
          availabilityRefreshTargetRevisionRef.current = -1;
        }
        setLoadedData((current) => (
          current?.accountIdentity === requestedAccountIdentity
            ? { ...current, value: { ...current.value, bookingAvailability: nextAvailability } }
            : current
        ));
      } catch {
        // 포커스 복귀 동기화 실패는 현재 화면을 유지한다. 다음 포커스/visibility에서 다시 확인한다.
      } finally {
        if (activeAccountIdentityRef.current === requestedAccountIdentity
          && accountSessionSeqRef.current === requestedAccountSession) {
          availabilityRefreshInFlightRef.current = null;
        }
      }
    })();
    availabilityRefreshInFlightRef.current = request;
    return request;
  }, [accountIdentity]);

  useEffect(() => {
    // 권한이 회수되거나 다른 client 데이터를 다시 불러오면 관리자 전용 화면을 즉시 닫는다.
    if (data && !data.isAdmin && portalTab === 'quote') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPortalTab('status');
    }
  }, [data, portalTab]);

  useEffect(() => {
    if (!user) return undefined;

    const requestExternalRefresh = (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastExternalRefreshAtRef.current < EXTERNAL_AVAILABILITY_REFRESH_DEBOUNCE_MS) return;
      lastExternalRefreshAtRef.current = now;
      void refreshBookingAvailability();
    };
    const handleFocus = () => requestExternalRefresh();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') requestExternalRefresh();
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(MOOD_BOOKING_AVAILABILITY_CHANNEL);
      availabilityChannelRef.current = channel;
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const payload = event.data;
        if (!payload || typeof payload !== 'object') return;
        const revision = Number((payload as Record<string, unknown>).revision);
        const type = (payload as Record<string, unknown>).type;
        if (type === 'booking-availability-updated' && Number.isInteger(revision) && revision > latestAvailabilityRevisionRef.current) {
          availabilityRefreshTargetRevisionRef.current = Math.max(availabilityRefreshTargetRevisionRef.current, revision);
          const activeRequest = availabilityRefreshInFlightRef.current;
          if (activeRequest && !availabilityRefreshQueuedRef.current) {
            availabilityRefreshQueuedRef.current = true;
            void activeRequest.finally(() => {
              availabilityRefreshQueuedRef.current = false;
              if (availabilityRefreshTargetRevisionRef.current > latestAvailabilityRevisionRef.current) {
                lastExternalRefreshAtRef.current = 0;
                requestExternalRefresh(true);
              } else {
                availabilityRefreshTargetRevisionRef.current = -1;
              }
            });
            return;
          }
          requestExternalRefresh(true);
        }
      };
    }

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (availabilityChannelRef.current === channel) availabilityChannelRef.current = null;
      channel?.close();
    };
  }, [user, refreshBookingAvailability]);

  /* eslint-disable react-hooks/set-state-in-effect -- selected booking data is copied into the capture preview state */
  useEffect(() => {
    if (!shareBooking) {
      setShareRoute(null);
      setShareRouteLoading(false);
      setShareRouteError('');
      return;
    }
    const isFinal = shareBooking.status === 'completed';
    const stored = isFinal
      ? (shareBooking.finalRouteSnapshot || shareBooking.routeSnapshot)
      : shareBooking.routeSnapshot;
    if (stored && Array.isArray(stored.path) && stored.path.length > 1) {
      setShareRoute(stored);
      setShareRouteLoading(false);
      setShareRouteError('');
      return;
    }
    const activeBreakdown = isFinal && shareBooking.finalBreakdown ? shareBooking.finalBreakdown : shareBooking.breakdown;
    const o = String(activeBreakdown?.origin || '').trim();
    const d = String(activeBreakdown?.destination || '').trim();
    const wp = Array.isArray(activeBreakdown?.waypoints) ? activeBreakdown.waypoints.filter(Boolean) : [];
    if (!o || !d) {
      setShareRoute(null);
      setShareRouteLoading(false);
      setShareRouteError('저장된 출발지와 도착지가 없습니다.');
      return;
    }
    let alive = true;
    setShareRoute(null);
    setShareRouteLoading(true);
    setShareRouteError('');
    const params = new URLSearchParams({ origin: o, destination: d });
    if (wp.length) params.set('waypoints', wp.join('|'));
    void authFetch(`/api/mood-route?${params.toString()}`)
      .then(async (response) => ({ response, json: await response.json().catch(() => ({})) }))
      .then(({ response, json }) => {
        if (!alive) return;
        if (!response.ok || !json?.ok) throw new Error(json?.error || '동선 지도 조회 실패');
        setShareRoute(json.data as MoodRouteSnapshot);
      })
      .catch((error) => {
        if (alive) setShareRouteError(moodFaultText(error, '동선 지도 조회 실패'));
      })
      .finally(() => {
        if (alive) setShareRouteLoading(false);
      });
    return () => { alive = false; };
  }, [shareBooking]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // 스케줄 메모 로드 — 포털 사용자 전원(무드 포함), 캘린더 달 바뀔 때마다.
  // data 로드 전(=allowlist 통과 확인 전)엔 호출하지 않음.
  const isAdmin = !!data?.isAdmin;
  const canReadNotes = !!data;
  /* eslint-disable react-hooks/set-state-in-effect -- the note editor intentionally follows the selected calendar date */
  useEffect(() => {
    if (!canReadNotes) return;
    let alive = true;
    (async () => {
      try {
        const res = await authFetch(`/api/mood-notes?month=${encodeURIComponent(calendarMonth)}`);
        const json = await res.json().catch(() => ({}));
        if (!alive || !json?.ok) return;
        setScheduleNotes((prev) => ({ ...prev, ...(json.notes || {}) }));
      } catch { /* 메모는 보조 기능 — 로드 실패해도 포털 동작에 영향 없음 */ }
    })();
    return () => { alive = false; };
  }, [canReadNotes, calendarMonth]);

  // 날짜 선택/메모 로드 시 입력칸 동기화 (저장 직후엔 같은 텍스트라 체감 무변화).
  useEffect(() => {
    setNoteDraft(scheduleNotes[selectedCalendarDate] || '');
    setNoteMsg(null);
  }, [selectedCalendarDate, scheduleNotes]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const saveNote = useCallback(async () => {
    setNoteSaving(true);
    setNoteMsg(null);
    try {
      const text = noteDraft.trim();
      const res = await authFetch('/api/mood-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: selectedCalendarDate, text }),
      });
      const json = await res.json().catch(() => ({}));
      if (!json?.ok) {
        setNoteMsg({ kind: 'err', text: json?.error || `저장 실패 (${res.status})` });
        return;
      }
      setScheduleNotes((prev) => {
        const next = { ...prev };
        if (text) next[selectedCalendarDate] = text;
        else delete next[selectedCalendarDate];
        return next;
      });
      setNoteMsg({ kind: 'ok', text: text ? '저장했습니다.' : '메모를 지웠습니다.' });
    } catch (e) {
      setNoteMsg({ kind: 'err', text: moodFaultText(e, '저장 실패') });
    } finally {
      setNoteSaving(false);
    }
  }, [noteDraft, selectedCalendarDate]);

  // ── 경로 조회 (디바운스) — 출발+도착 둘 다 있을 때만 /api/mood-route ──
  // 모든 setState 는 디바운스 timeout 안에서만 호출(이펙트 본문 동기 setState 회피 →
  // cascading render 방지). 입력이 비면 timeout 에서 route 상태를 비운다.
  useEffect(() => {
    const o = origin.trim();
    const d = destination.trim();
    const seq = ++routeSeq.current;
    const isAirport = serviceType === 'airport';
    const wpList = waypoints.map((s) => s.trim()).filter(Boolean);
    const t = setTimeout(async () => {
      if (seq !== routeSeq.current) return;
      // 공항 직행(경유 0)이거나 주소 미완성 → 거리계산 불필요(경로 표시도 숨김).
      if (!o || !d || (isAirport && wpList.length === 0)) {
        setRoute(null);
        setRouteError(null);
        setRouteLoading(false);
        setAirportDetourKm(0);
        return;
      }
      setRouteLoading(true);
      setRouteError(null);
      try {
        const viaParams = new URLSearchParams({ origin: o, destination: d });
        if (wpList.length) viaParams.set('waypoints', wpList.join('|'));
        if (isAirport) {
          // 공항 + 경유 → 경유포함/직행 각각 측정해 우회거리(백엔드 SSOT 와 동일). 지도=경유 경로.
          const [viaRes, directRes] = await Promise.all([
            authFetch(`/api/mood-route?${viaParams.toString()}`),
            authFetch(`/api/mood-route?${new URLSearchParams({ origin: o, destination: d }).toString()}`),
          ]);
          const [vj, dj] = await Promise.all([viaRes.json().catch(() => ({})), directRes.json().catch(() => ({}))]);
          if (seq !== routeSeq.current) return;
          if (vj?.ok && dj?.ok) {
            const via = vj.data || {};
            setRoute({
              km: Number(via.km) || 0,
              tollKRW: Number(via.tollKRW) || 0,
              durationMin: Number(via.durationMin) || 0,
              path: Array.isArray(via.path) ? via.path : [],
              points: Array.isArray(via.points) ? via.points : [],
            });
            setAirportDetourKm(Math.max(0, (Number(via.km) || 0) - (Number(dj.data?.km) || 0)));
            setRouteError(null);
          } else {
            setRoute(null);
            setAirportDetourKm(0);
            setRouteError((vj?.error || dj?.error) || '경로 조회 실패');
          }
        } else {
          const res = await authFetch(`/api/mood-route?${viaParams.toString()}`);
          const json = await res.json().catch(() => ({}));
          if (seq !== routeSeq.current) return; // 더 최신 요청이 있으면 폐기
          if (json?.ok) {
            // 백엔드 응답은 { ok, data:{ km, tollKRW, durationMin } } 중첩 — data 에서 읽는다.
            const dd = json.data || {};
            setRoute({
              km: Number(dd.km) || 0,
              tollKRW: Number(dd.tollKRW) || 0,
              durationMin: Number(dd.durationMin) || 0,
              path: Array.isArray(dd.path) ? dd.path : [],
              points: Array.isArray(dd.points) ? dd.points : [],
            });
            setRouteError(null);
          } else {
            setRoute(null);
            setRouteError(json?.error || `경로 조회 실패 (${res.status})`);
          }
        }
      } catch (e) {
        if (seq !== routeSeq.current) return;
        setRoute(null);
        setAirportDetourKm(0);
        setRouteError(moodFaultText(e, '경로 조회 실패'));
      } finally {
        if (seq === routeSeq.current) setRouteLoading(false);
      }
    }, o && d ? 600 : 0);
    return () => clearTimeout(t);
  }, [origin, waypoints, destination, serviceType]);

  const handleManualStartTimeChange = useCallback((value: string) => {
    setStartTime(value);
    setManualRouteSchedule((current) => current.map((stop, index) => (
      index === 0 ? { ...stop, arrivalTime: null, pickupTime: value || null } : stop
    )));
  }, []);

  const updateManualScheduleTime = useCallback((
    index: number,
    field: 'arrivalTime' | 'pickupTime',
    value: string,
  ) => {
    setManualRouteSchedule((current) => normalizeMoodRouteSchedule(
      current,
      waypoints.length + 2,
      startTime,
    ).map((stop, stopIndex) => (
      stopIndex === index ? { ...stop, [field]: value || null } : stop
    )));
  }, [waypoints.length, startTime]);

  const setManualStopWait = useCallback((index: number, minutes: number) => {
    setManualRouteSchedule((current) => normalizeMoodRouteSchedule(
      current,
      waypoints.length + 2,
      startTime,
    ).map((stop, stopIndex) => (
      stopIndex === index ? setMoodRouteStopWaitMinutes(stop, minutes) : stop
    )));
  }, [waypoints.length, startTime]);

  const handleBook = useCallback(async () => {
    if (!data) return;
    if (manualBookingComplete) return;
    if (bookingInFlightRef.current) return;
    const availabilityStatus = getMoodBookingBlockStatus(date, startTime, data.bookingAvailability);
    if (availabilityStatus.blocked) {
      setFormMsg({
        kind: 'err',
        text: availabilityStatus.availabilityReady
          ? `${availabilityStatus.rule?.reason} 때문에 선택한 날짜·시각에는 예약할 수 없습니다.`
          : MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE,
      });
      return;
    }
    const askedBy = activeAccountIdentityRef.current; // 기다리는 사이 로그인 계정이 바뀌면 그 뒤 화면은 건드리지 않는다
    const stillMine = () => activeAccountIdentityRef.current === askedBy;
    bookingInFlightRef.current = true;
    setSubmitting(true);
    setFormMsg(null);
    try {
      const wp = waypoints
        .map((s) => s.trim())
        .filter(Boolean);
      const hasCompleteRoute = !!origin.trim() && !!destination.trim();
      if (wp.length && !hasCompleteRoute) {
        setFormMsg({ kind: 'err', text: moodBookingErrorMessage('ROUTE_ENDPOINTS_REQUIRED', '') });
        return;
      }
      const routeSchedule = hasCompleteRoute
        ? manualScheduleForRoute(manualRouteSchedule, waypoints, startTime)
        : undefined;
      if (routeSchedule) {
        const scheduleValidation = validateMoodRouteSchedule(routeSchedule, wp.length + 2, startTime);
        if (!scheduleValidation.valid) {
          setFormMsg({ kind: 'err', text: scheduleValidation.issues[0]?.message || '상세 일정 시각을 확인해 주세요.' });
          return;
        }
      }
      const bookingPayload = {
        clientId: data.clientId,
        date,
        startTime,
        durationHours,
        serviceType,
        origin: origin.trim() || undefined,
        destination: destination.trim() || undefined,
        waypoints: wp.length ? wp : undefined,
        routeSchedule,
        airportDirection: serviceType === 'airport' ? airportDirection : undefined,
        airportCode: serviceType === 'airport' ? airportCode : undefined,
        influencerName: influencerName.trim() || undefined,
        note: bookingNote.trim() || undefined,
        courseMoodPercentages: origin.trim() && destination.trim()
          ? [
              courseMoodPercentages[0] || 0,
              ...waypoints
                .map((waypoint, index) => ({ waypoint: waypoint.trim(), percentage: courseMoodPercentages[index + 1] || 0 }))
                .filter((item) => item.waypoint)
                .map((item) => item.percentage),
              courseMoodPercentages[courseMoodPercentages.length - 1] || 0,
            ]
          : undefined,
      };
      const signature = JSON.stringify(bookingPayload);
      if (bookingRequestRef.current.signature !== signature) {
        bookingRequestRef.current = { signature, key: makeMoodRequestKey('mood-book') };
      }
      const res = await authFetch('/api/mood-book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...bookingPayload, expectedAmountKRW: estimate, idempotencyKey: bookingRequestRef.current.key }),
      });
      const json = await res.json().catch(() => ({}));
      if (!stillMine()) return;
      // 답을 기다리는 동안 다른 곳을 보고 있었으면 안 된 까닭이 보이도록 예약 화면을 다시 편다.
      if (!json?.ok) setPortalTab('manual');
      if (json?.ok) {
        setManualBookingComplete(true); // 예약 화면의 표에 도장이 찍힌다. 서버가 됐다고 답한 뒤에만 온다.
        setPortalTab('manual');
        setSubmitting(false);
        const flight = flowTicketRef.current;
        await motionWait(1000);
        if (!stillMine()) return;
        const letGo = liftMoodTicket(flight);
        setFlowLeaving(true);
        await motionWait(320);
        if (!stillMine()) { letGo(null); return; }
        setPortalTab('status');
        setFlowLeaving(false);
        setMonthOpen(false);
        setLedgerTab('calendar');
        setSelectedCalendarDate(date);
        setCalendarMonth(monthKeyFromISO(date));
        setToast({ text: `예약 완료. ${formatKRW(json.data.amountKRW)} 차감, 잔액 ${formatBalance(json.data.balanceKRW)}`, again: true });
        await loadData(data.clientId);
        letGo(json.data.bookingId);
      } else {
        const priceChange = readMoodPriceChange(json);
        if (priceChange) {
          // 서버가 방금 잰 값으로 화면 금액을 맞춘다. 다시 누르면 이 금액으로 확인한다.
          if (serviceType === 'airport') setAirportDetourKm(priceChange.km);
          else setRoute((current) => (current ? { ...current, km: priceChange.km, tollKRW: priceChange.tollKRW } : current));
          setFormMsg({ kind: 'err', text: moodPriceChangeMessage(priceChange.amountKRW) });
        } else {
          setFormMsg({ kind: 'err', text: moodBookingErrorMessage(json?.error, `예약 실패 (${res.status})`) });
        }
      }
    } catch (e) {
      if (!stillMine()) return;
      setPortalTab('manual');
      setFormMsg({ kind: 'err', text: moodFaultText(e, '예약 실패', MOOD_BOOK_CUT_TEXT) });
    } finally {
      bookingInFlightRef.current = false;
      setSubmitting(false);
    }
  }, [data, manualBookingComplete, date, startTime, durationHours, serviceType, airportDirection, airportCode, origin, destination, waypoints, manualRouteSchedule, influencerName, bookingNote, courseMoodPercentages, estimate, loadData]);

  // (충전/광고사 생성 핸들러는 어드민 전용 → /mood 에서 제거. 어드민 관리자 화면으로 이관.)

  // ── 경유지 배열 조작 (네이버 지도식 추가/삭제, 최대 5 = 백엔드 한도) ──
  // ⚠️ 훅은 반드시 아래 early-return 게이트보다 위에서 호출 (rules-of-hooks:
  //    게이트 아래 두면 loading/미로그인 렌더 땐 안 불려 "더 많은 훅" 크래시).
  // waypoints(문자열=돈 SSOT)와 waypointsAC(표시용)를 항상 함께 갱신 — 인덱스·길이 동기 유지.
  const addWaypoint = useCallback(() => {
    setWaypoints((w) => (w.length >= 5 ? w : [...w, '']));
    setWaypointsAC((w) => (w.length >= 5 ? w : [...w, null]));
    setManualRouteSchedule((current) => {
      if (current.length >= 7) return current;
      const normalized = normalizeMoodRouteSchedule(current, current.length, startTime);
      const destinationSchedule = normalized[normalized.length - 1] || { arrivalTime: null, pickupTime: null };
      return [
        ...normalized.slice(0, -1),
        { arrivalTime: null, pickupTime: null },
        destinationSchedule,
      ];
    });
    setCourseMoodPercentages((percentages) => (percentages.length >= 7
      ? percentages
      : [...percentages.slice(0, -1), percentages[percentages.length - 1] === undefined ? 100 : percentages[percentages.length - 1], percentages[percentages.length - 1] === undefined ? 100 : percentages[percentages.length - 1]]));
  }, [startTime]);
  const removeWaypoint = useCallback((i: number) => {
    setWaypoints((w) => w.filter((_, idx) => idx !== i));
    setWaypointsAC((w) => w.filter((_, idx) => idx !== i));
    setManualRouteSchedule((current) => current.filter((_, idx) => idx !== i + 1));
    setCourseMoodPercentages((percentages) => percentages.filter((_, idx) => idx !== i + 1));
  }, []);
  const setWaypointAt = useCallback((i: number, val: string) => {
    setWaypoints((w) => w.map((x, idx) => (idx === i ? val : x)));
  }, []);
  const setWaypointACAt = useCallback((i: number, val: AddressResult | null) => {
    setWaypointsAC((w) => w.map((x, idx) => (idx === i ? val : x)));
  }, []);

  // 예약 취소 실행 — confirmed 만 서버가 허용(멱등·IDOR 가드는 서버). 성공 시 목록 갱신.
  const handleCancelBooking = useCallback(async (bookingId: string) => {
    const askedBy = activeAccountIdentityRef.current;
    const stillMine = () => activeAccountIdentityRef.current === askedBy;
    setCancelling(true);
    setCancelMsg(null);
    try {
      const res = await authFetch('/api/mood-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!stillMine()) return;
      if (!json?.ok) {
        setCancelMsg(moodBookingErrorMessage(json?.error, `취소 실패 (${res.status})`));
        return;
      }
      // 여기부터는 서버가 돌려준 뒤다: 도장 → 창 내려감 → 표가 찢어짐 → 새 잔액을 읽어 숫자가 구름.
      setCancelledId(bookingId);
      await motionWait(900);
      if (!stillMine()) return;
      setOpenBookingId(null);
      setCancelledId(null);
      setTornId(bookingId);
      setToast({ text: `취소 완료. ${formatKRW(json.refundKRW)} 환불, 잔액 ${formatBalance(json.balanceKRW)}` });
      await motionWait(760);
      if (!stillMine()) return;
      await loadData(data?.clientId);
      setTornId(null);
    } catch (e) {
      if (stillMine()) setCancelMsg(moodFaultText(e, '취소 실패'));
    } finally {
      setCancelling(false);
    }
  }, [data, loadData]);

  const copyBookingToForm = useCallback((b: MoodBooking) => {
    const bd = b.breakdown || {};
    setServiceType(b.serviceType);
    setServicePicked(true);
    setManualBookingComplete(false);
    bookingRequestRef.current = { signature: '', key: '' };
    setAirportCode(normalizeAirportCode(b.airportCode)); // 레거시(null) = 인천
    if (b.airportDirection === 'pickup' || b.airportDirection === 'sending') setAirportDirection(b.airportDirection);
    const nextDate = b.date && b.date >= todayISO() ? b.date : todayISO();
    setDate(nextDate);
    setFlowMonth(monthKeyFromISO(nextDate));
    setStartTime(b.startTime || '10:00');
    setDurationHours(Math.max(MOOD_MIN_DURATION_HOURS, Number(b.durationHours) || MOOD_MIN_DURATION_HOURS));
    setInfluencerName(b.influencerName || '');
    setBookingNote(b.note || '');
    const wps = Array.isArray(bd.waypoints) ? bd.waypoints.filter(Boolean) : [];
    setOrigin(bd.origin || '');
    setDestination(bd.destination || '');
    setWaypoints(wps);
    setManualRouteSchedule(normalizeMoodRouteSchedule(
      b.routeSchedule,
      wps.length + 2,
      b.startTime || '10:00',
    ));
    setManualScheduleOpen(Array.isArray(b.routeSchedule) && b.routeSchedule.length > 0);
    const expectedCourseCount = wps.length + 2;
    setCourseMoodPercentages(normalizeMoodCoursePercentages(
      b.courseMoodPercentages,
      expectedCourseCount,
      b.coursePayers,
      b.serviceType === 'airport' ? 50 : 100,
    ));
    // breakdown 엔 좌표 미저장(주소 문자열만) → AC 는 비움. 복사된 주소는 각 칸 밑
    // "현재: {주소}" 힌트로 노출되고, 경로/금액은 문자열 기준으로 그대로 계산된다.
    // 바꾸려면 검색해서 핀 재확정. (배열 길이는 waypoints 와 동기)
    setOriginAC(null);
    setDestinationAC(null);
    setWaypointsAC(wps.map(() => null));
    setFormMsg({ kind: 'ok', text: '같은 내용을 옮겨 적었어요. 날짜와 동선을 확인해 주세요.' });
    setOpenBookingId(null);
    setFlowStep(1);
    setPortalTab('manual');
  }, []);

  /** 예약 화면 열기. 앞 예약이 끝난 뒤라면 빈 종이로 시작하고, 쓰다 닫은 것이면 그대로 잇는다. */
  const openFlow = useCallback(() => {
    if (manualBookingComplete) {
      clearForm();
    }
    setFlowMonth(monthKeyFromISO(manualBookingComplete ? todayISO() : date));
    setFormMsg(null);
    setToast(null);
    setPortalTab('manual');
  }, [manualBookingComplete, date, clearForm]);

  /** 방금 한 예약과 같은 내용으로 한 건 더. 새 열쇠를 쓰므로 앞 예약과 섞이지 않는다. */
  const bookOneMore = useCallback(() => {
    setManualBookingComplete(false);
    bookingRequestRef.current = { signature: '', key: '' };
    setFormMsg(null);
    setToast(null);
    setFlowMonth(monthKeyFromISO(date));
    setFlowStep(1);
    setPortalTab('manual');
  }, [date]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), toast.again ? 9000 : 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 현황이 뜬 뒤 한가할 때 나머지 화면을 미리 받는다.
  const loadedOnce = Boolean(data);
  const viewerIsAdmin = Boolean(data?.isAdmin);
  useEffect(() => {
    if (!loadedOnce) return undefined;
    const fetchLater = () => {
      const { quote, blocks, ...common } = LATER;
      for (const load of [...Object.values(common), ...(viewerIsAdmin ? [quote, blocks] : [])]) void load().catch(() => undefined);
    };
    const timer = window.setTimeout(fetchLater, 1800);
    return () => window.clearTimeout(timer);
  }, [loadedOnce, viewerIsAdmin]);

  // PWA 실행 스플래시 페이드아웃 — 인증 끝나 포털/로그인 화면이 그려질 때 신호(무드 standalone 진입점).
  // (인증 대기 중엔 스플래시가 유지되어 "검정 갭" 을 가린다. 훅은 게이트보다 위 = rules-of-hooks.)
  // 더블 rAF: effect 시점엔 아직 페인트 전일 수 있음 — 다음 프레임이 실제로 그려진 뒤 신호해야
  // 스플래시가 걷힐 때 밑에 로딩 스피너/빈 화면이 안 보임 (2026-07-03 smoothness handoff).
  useEffect(() => {
    if (loading) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => signalAppReady());
    });
    return () => { cancelAnimationFrame(raf1); if (raf2) cancelAnimationFrame(raf2); };
  }, [loading]);

  // ── 로딩 / 미로그인 / 권한없음 게이트 ─────────────────────────
  if (loading) {
    return (
      <div className="mp mp-page">
        <div className="mp-gate mp-go" role="status" aria-label="여는 중"><div className="mp-scene is-load mp-go"><div className="mp-road mp-lane" /><MoodVan /></div></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mp mp-page">
        <div className="mp-gate">
          <h1>MOOD 포털</h1>
          <div className="mp-scene"><div className="mp-post" style={{ left: 104 }} /><div className="mp-post" style={{ right: 104 }} /><div className="mp-sign is-center"><h2>로그인이 필요합니다</h2><p>승인된 구글 계정으로 들어와 주세요</p></div><div className="mp-road mp-lane" /><MoodVan /></div>
          <button type="button" onClick={() => { void signInWithGoogle(); }} className="mp-act mp-b is-main">구글로 로그인</button>
        </div>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="mp mp-page">
        <div className="mp-gate">
          <h1>접근 권한 없음</h1>
          <p>이 포털은 승인된 사용자만 이용할 수 있습니다.<br />({user.email})</p>
        </div>
      </div>
    );
  }

  const today = todayISO();
  const bookings = data?.bookings || [];
  const openBooking = openBookingId ? bookings.find((b) => b.id === openBookingId) || null : null;
  const bookingAvailability = data ? data.bookingAvailability : null;
  const bookingAvailabilityReady = Boolean(bookingAvailability);
  const bookingNoticeRules = getMoodBookingNoticeRules(moodKstDateISO(), bookingAvailability);
  const bookingsByDate = bookings.reduce<Record<string, MoodBooking[]>>((acc, b) => {
    if (!b.date || b.status === 'cancelled') return acc; // 취소 건은 캘린더에서 제외 (배차 없음)
    acc[b.date] = [...(acc[b.date] || []), b];
    return acc;
  }, {});
  // 동일 시간대 겹침(중립 표시) — 날짜별 최대 동시 건수(startTime+durationHours 비교, 2건 이상만 기록).
  // ⚠️ 충돌 "경고" 아님: 스키마에 managerId/vehicleId 가 없어 충돌 정의 불가(운영자 결정 2026-07-02,
  //    docs/MOOD-CONFLICT-DETECTION-TODO.md). 빨간색/경고 아이콘 금지, 글자로만 알린다.
  const overlapByDate = Object.entries(bookingsByDate).reduce<Record<string, number>>((acc, [iso, list]) => {
    const n = maxConcurrentCount(list);
    if (n >= 2) acc[iso] = n;
    return acc;
  }, {});
  const manualBlockStatus = getMoodBookingBlockStatus(date, startTime, bookingAvailability);
  const manualDateRestriction = getMoodBookingDateRestriction(date, bookingAvailability);
  const manualTimeLimitedButAllowed = Boolean(startTime)
    && Boolean(manualDateRestriction)
    && !manualDateRestriction?.fullDay
    && !manualBlockStatus.blocked;
  const hasManualOrigin = Boolean(origin.trim());
  const hasManualDestination = Boolean(destination.trim());
  const hasManualWaypoint = waypoints.some((w) => w.trim());
  // 공항 직행은 정액이라 길을 재지 않는다. 잰 길이 없다고 막으면 주소를 적은 직행을 예약할 수 없다.
  const needsMeasuredRoute = (hasManualOrigin || hasManualDestination) && !(serviceType === 'airport' && !hasManualWaypoint);
  const routeProblem = hasManualOrigin !== hasManualDestination || (hasManualWaypoint && !hasManualOrigin)
    ? '출발지·도착지를 모두 입력해 주세요'
    : routeLoading
      ? '경로 계산 중…'
      : routeError
        ? '주소 확인 후 예약 가능'
        : needsMeasuredRoute && !route
          ? '경로 확인 중…'
          : null;
  const manualCourseItems = [
    { address: origin.trim(), percentageIndex: 0 },
    ...waypoints.map((waypoint, index) => ({ address: waypoint.trim(), percentageIndex: index + 1 })),
    { address: destination.trim(), percentageIndex: courseMoodPercentages.length - 1 },
  ].filter((item) => item.address);
  const flowForm: MoodFlowForm = {
    serviceType,
    servicePicked,
    pickService: (type: MoodServiceType) => { setServiceType(type); setServicePicked(true); },
    airportCode, setAirportCode, airportDirection, setAirportDirection,
    date, setDate: (iso) => { setDate(iso); setFlowMonth(monthKeyFromISO(iso)); },
    startTime, setStartTime: handleManualStartTimeChange,
    durationHours, setDurationHours,
    origin, originAC, setOriginPlace: (place) => { setOriginAC(place); setOrigin(place?.address || ''); },
    destination, destinationAC, setDestinationPlace: (place) => { setDestinationAC(place); setDestination(place?.address || ''); },
    waypoints, waypointsAC, addWaypoint, removeWaypoint,
    setWaypointPlace: (index, place) => { setWaypointACAt(index, place); setWaypointAt(index, place?.address || ''); },
    schedule: normalizeMoodRouteSchedule(manualRouteSchedule, waypoints.length + 2, startTime),
    scheduleOpen: manualScheduleOpen, setScheduleOpen: setManualScheduleOpen,
    setScheduleTime: updateManualScheduleTime, setStopWait: setManualStopWait,
    influencerName, setInfluencerName, note: bookingNote, setNote: setBookingNote,
    courseItems: manualCourseItems, coursePercentages: courseMoodPercentages, setCoursePercentages: setCourseMoodPercentages,
  };
  const flowOpen = portalTab === 'manual' && Boolean(data);
  const covered = flowOpen || Boolean(openBooking); // 창이 덮은 동안 아래 화면은 눌리지도 읽히지도 않는다
  const onHome = portalTab === 'status' || portalTab === 'manual';
  const refreshAll = () => loadData(data?.clientId);

  const top = (
    <div className="mp-top">
      <h1>MOOD {data && <small>{data.client.name}</small>}</h1>
      <button type="button" onClick={() => { void refreshAll(); }} disabled={dataLoading} aria-label="새로고침" className={`mp-icon mp-b ${dataLoading ? 'is-busy' : ''}`}>
        <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <button type="button" onClick={() => setGuideOpen(true)} aria-label="이용 안내" title="이용 안내" className="mp-icon mp-b">?</button>
      {/* 홈화면 추가(PWA) — MOOD 전용 앱 설치. MOOD 앱으로 실행 중일 때만 자동 숨김 (코코트립 앱 안에서는 브라우저로 열기 안내). */}
      <PwaInstallButton
        t={getLocaleSync('ko')}
        appScope="/mood"
        browserOpenHint="지금은 코코트립 앱 안이에요. MOOD 전용 앱으로 설치하려면 크롬 브라우저에서 cocotripkr.com/mood 를 연 뒤 메뉴(⋮) → '홈 화면에 추가'를 누르세요."
      />
    </div>
  );

  const notices = data && (
    <>
      {!bookingAvailabilityReady && (
        <div className="mp-note is-stop" role="alert" aria-label="예약 차단 설정 오류">
          <b>예약 접수 일시 잠금</b><br />{MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE} 기존 확정 예약은 그대로 유지됩니다.
        </div>
      )}
      {bookingNoticeRules.length > 0 && (
        <div className="mp-note" role="note" aria-label="예약 제한 안내">
          <b>예약 제한 안내</b>
          <ul>{bookingNoticeRules.map((rule) => <li key={rule.id}><b>{formatMoodBookingRuleSummary(rule)}</b> · {rule.reason}</li>)}</ul>
          <details><summary>자세히</summary>시각 제한은 시작 시각에만 적용됩니다. 이미 확정된 예약은 그대로 유효합니다. 관리자가 따로 연 날짜는 캘린더의 예약 가능 표시가 우선합니다.</details>
        </div>
      )}
    </>
  );
  // 운영자만 쓰는 도구라 현황 맨 아래에 둔다.
  const adminTools = data?.isAdmin ? (
        <div className="mp-admin"><Suspense fallback={null}>
          <MoodBookingBlockManager availability={bookingAvailability} onUpdated={handleBookingAvailabilityUpdated} onReload={refreshBookingAvailability} />
        </Suspense></div>
  ) : null;

  // 운영자 스케줄 메모 — 무드에게도 공개(2026-07-27). 쓰기는 운영자만(서버 mood-notes 가 POST 제한).
  const memo = isAdmin ? (
    <div className="mp-memo">
      <b>{selectedCalendarDate} 운영 메모</b> <span className="mp-dim">예약 차단 아님 · 무드에게 그대로 보임</span>
      <textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="예: 오후 차량 점검 예정" aria-label="운영 메모" rows={2} maxLength={2000} />
      <div className="mp-row">
        <button type="button" className="mp-act mp-b is-dark" style={{ minHeight: 44, padding: '0 18px' }} onClick={() => { void saveNote(); }} disabled={noteSaving}>{noteSaving ? '저장 중…' : '메모 저장'}</button>
        {noteMsg && <span className={noteMsg.kind === 'ok' ? 'mp-ok' : 'mp-bad'}>{noteMsg.text}</span>}
      </div>
      <p className="mp-dim" style={{ fontSize: 13, marginTop: 6 }}>메모만으로 예약을 막지 않습니다. 예약을 막으려면 맨 아래 예약 차단 관리에서 규칙을 설정하세요.</p>
    </div>
  ) : scheduleNotes[selectedCalendarDate] ? (
    <div className="mp-memo">
      <b>{selectedCalendarDate} 운영 메모 · 예약 차단 아님</b>
      <p style={{ whiteSpace: 'pre-wrap' }}>{scheduleNotes[selectedCalendarDate]}</p>
    </div>
  ) : null;

  const dock = (data?.isAdmin
    ? [['status', '현황'], ['manual', '예약하기'], ['ai', '일정 붙여넣기'], ['quote', '견적']] as const
    : [['status', '현황'], ['manual', '예약하기'], ['ai', '일정 붙여넣기']] as const);
  const dockAt = Math.max(0, dock.findIndex(([tab]) => tab === portalTab));
  const paneWait = <p className="mp-blank" role="status">불러오는 중…</p>;

  return (
    <div className="mp mood-surface mp-page">
      <div aria-hidden={covered || undefined} inert={covered}>
        {onHome ? (
          <MoodHome
            top={top} notices={notices} footer={adminTools} data={data} error={dataError} busy={dataLoading} today={today}
            hidden={flowOpen || Boolean(openBooking) || Boolean(changeBooking) || Boolean(shareBooking) || Boolean(selectedBooking) || guideOpen}
            ledgerTab={ledgerTab} setLedgerTab={setLedgerTab}
            selectedDate={selectedCalendarDate}
            selectDate={(iso) => { setSelectedCalendarDate(iso); setCalendarMonth(monthKeyFromISO(iso)); setLedgerTab('calendar'); }}
            calendarMonth={calendarMonth} moveMonth={(delta) => setCalendarMonth((m) => addMonths(m, delta))}
            monthOpen={monthOpen} setMonthOpen={setMonthOpen}
            notes={scheduleNotes} memo={memo} overlapByDate={overlapByDate} tornId={tornId}
            onOpen={(b) => { setOpenBookingId(b.id); setToast(null); setCancelMsg(null); setSettlementNotice(null); }}
            onRefresh={refreshAll}
          />
        ) : (
          <div className="mp-col is-plain">
            {top}
            <div className="mp-pane">
            {portalTab === 'ai' && (
              <Suspense fallback={paneWait}>
                <MoodAiBooking
                  key={data?.clientId}
                  clientId={data?.clientId || ''}
                  bookings={bookings}
                  truncated={data?.truncated}
                  balanceKRW={data?.client.balanceKRW}
                  isAdmin={data?.isAdmin}
                  canApprove={data?.canApproveSettlement}
                  bookingAvailability={bookingAvailability}
                  onBooked={() => { void loadData(data?.clientId); }}
                  onViewStatus={() => setPortalTab('status')}
                  keeper={pasteKeeper}
                />
              </Suspense>
            )}
            {/* 업체별 견적서는 실제 예약·잔액·결제와 분리된 관리자 전용 도구다. 프론트 숨김은 UX이고 API도 관리자 권한을 재검증한다. */}
            {portalTab === 'quote' && data?.isAdmin && <Suspense fallback={paneWait}><MoodQuoteBuilder language="ko" /></Suspense>}
            </div>
          </div>
        )}
        {onHome && data && <button type="button" className="mp-cta mp-b mp-sign-font" onClick={openFlow}>차 부르기</button>}
        <nav className="mp-dock" aria-label="무드 메뉴">
          <div className="mp-dock-in" style={{ gridTemplateColumns: `repeat(${dock.length}, 1fr)` }}>
            {dock.map(([tab, label]) => (
              <button key={tab} type="button" className="mp-b" aria-pressed={portalTab === tab} disabled={!data && tab !== 'status'} onClick={() => { if (tab === 'manual') openFlow(); else { setToast(null); setPortalTab(tab); if (typeof window !== 'undefined') window.scrollTo(0, 0); } }}>{label}</button>
            ))}
            <DockVan at={dockAt} count={dock.length} />
          </div>
        </nav>
      </div>

      {flowOpen && data && (
        <Suspense fallback={null}>
          <MoodBookingFlow
            form={flowForm} step={flowStep} setStep={(next) => { setFlowStep(next); setFormMsg(null); }} leaving={flowLeaving}
            today={moodKstDateISO()} allowPast={data.isAdmin} month={flowMonth} moveMonth={(delta) => setFlowMonth((m) => addMonths(m, delta))}
            restrictionOf={(iso) => getMoodBookingDateRestriction(iso, bookingAvailability)} countOf={(iso) => (bookingsByDate[iso] || []).length}
            block={manualBlockStatus} timeLimitedButAllowed={manualTimeLimitedButAllowed}
            breakdown={breakdown} balanceKRW={data.client.balanceKRW}
            route={route} routeLoading={routeLoading} routeError={routeError} routeProblem={routeProblem}
            submitting={submitting} done={manualBookingComplete}
            submitLabel={manualBlockStatus.blocked ? '선택 시각 예약 불가' : routeProblem || `${formatKRW(estimate)} 예약하기`}
            submitDisabled={submitting || manualBookingComplete || manualBlockStatus.blocked || Boolean(routeProblem)}
            message={formMsg} ticketRef={flowTicketRef}
            onSubmit={() => { void handleBook(); }}
            onClose={() => { if (submitting) return; setFlowLeaving(true); void motionWait(300).then(() => { setFlowLeaving(false); setPortalTab('status'); }); }}
          />
        </Suspense>
      )}

      {openBooking && data && (
        <Suspense fallback={null}>
          <MoodBookingSheet
            key={openBooking.id} booking={openBooking} data={data}
            cancelling={cancelling && !cancelledId} cancelled={cancelledId === openBooking.id} cancelError={cancelMsg}
            notice={settlementNotice?.bookingId === openBooking.id ? settlementNotice.text : null}
            onClose={() => setOpenBookingId(null)}
            onCancel={() => { void handleCancelBooking(openBooking.id); }}
            onChange={() => setChangeBooking(openBooking)}
            onReceipt={() => setSelectedBooking(openBooking)}
            onShare={() => setShareBooking(openBooking)}
            onCopy={() => copyBookingToForm(openBooking)}
            onSettled={async (text) => { setSettlementNotice({ bookingId: openBooking.id, text }); await loadData(data.clientId); }}
          />
        </Suspense>
      )}

      {toast && (
        <div className="mp-toast" role="status">
          {toast.text}
          {toast.again && <button type="button" onClick={bookOneMore}>같은 내용으로 한 건 더</button>}
        </div>
      )}

      <Suspense fallback={null}>
        {guideOpen && <BackCloses onClose={() => setGuideOpen(false)}><MoodGuideModal open onClose={() => setGuideOpen(false)} /></BackCloses>}
        {/* 예약 항목 클릭 시 영수증 모달 (완료/일반 공용) */}
        {selectedBooking && <BackCloses onClose={() => setSelectedBooking(null)}><MoodReceiptModal booking={selectedBooking} onClose={() => setSelectedBooking(null)} /></BackCloses>}
        {changeBooking && (
          <BackCloses onClose={() => setChangeBooking(null)}><MoodBookingChangeModal
            key={`${changeBooking.id}-${changeBooking.revision || 0}`}
            booking={changeBooking}
            balanceKRW={data?.client.balanceKRW || 0}
            isAdmin={Boolean(data?.isAdmin)}
            canApprove={Boolean(data?.canApproveSettlement)}
            bookingAvailability={bookingAvailability}
            onClose={() => setChangeBooking(null)}
            onChanged={() => loadData(data?.clientId)}
          /></BackCloses>
        )}
        {shareBooking && (
          <BackCloses onClose={() => setShareBooking(null)}><div className="fixed inset-0 z-[130] overflow-y-auto bg-[#0C2534]/95 px-3 py-5" role="dialog" aria-modal="true" aria-label="공유 캡처용 동선표">
            <div className="mx-auto max-w-[470px]">
              <div className="mb-3 flex items-center justify-between gap-3 text-white">
                <div><p className="text-base font-black">공유·캡처용 동선표</p><p className="text-[13px] text-white/80">아래 흰색 카드만 캡처하면 됩니다.</p></div>
                <button type="button" onClick={() => setShareBooking(null)} className="min-h-11 bg-white/15 px-4 text-sm font-bold">닫기</button>
              </div>
              {shareRouteLoading && <p className="mb-2 bg-white/10 px-3 py-2 text-center text-xs text-white/85">실제 도로 동선을 불러오는 중…</p>}
              {shareRouteError && <p className="mb-2 bg-amber-400/15 px-3 py-2 text-center text-xs text-amber-100">지도는 표시하지 못했지만 주소·비용은 그대로 공유할 수 있습니다. ({shareRouteError})</p>}
              <MoodBookingShareCard data={moodShareDataFromBooking(shareBooking, shareRoute)} />
              <div className="mt-3 rounded-2xl bg-white p-3">
                <MoodBookingCopyButton data={moodShareDataFromBooking(shareBooking, shareRoute)} />
                <p className="mt-2 text-center text-[12px] text-slate-600">직원 이메일과 선불 잔액은 복사·캡처 내용에서 제외됩니다.</p>
              </div>
            </div>
          </div></BackCloses>
        )}
      </Suspense>
    </div>
  );
}

/** 폰의 뒤로 단추가 맨 위에 뜬 창 하나만 닫게 한다. */
function BackCloses({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => holdBack(() => latest.current()), []);
  return <>{children}</>;
}

/** 아래 길 위의 차. 고른 곳으로 옮겨 가는 동안에만 바퀴가 돈다. */
function DockVan({ at, count }: { at: number; count: number }) {
  const [moving, setMoving] = useState(false);
  const last = useRef(at);
  useEffect(() => {
    if (last.current === at) return undefined;
    last.current = at;
     
    setMoving(true);
    const timer = window.setTimeout(() => setMoving(false), 480);
    return () => window.clearTimeout(timer);
  }, [at]);
  return <div className={`mp-rail ${moving ? 'mp-go' : ''}`} style={{ width: `${100 / count}%`, transform: `translateX(${at * 100}%)` }} aria-hidden="true"><MoodVan /></div>;
}

/**
 * 도장 찍힌 표를 들어 올려 두었다가, 새 예약이 목록에 뜨면 그 자리로 내려놓는다.
 * 목록에서 못 찾으면 그 자리에서 사라진다. 그림일 뿐이라 실패해도 예약에는 영향이 없다.
 */
function liftMoodTicket(source: HTMLElement | null): (bookingId: unknown) => void {
  if (!source || calmMotion() || typeof source.animate !== 'function') return () => {};
  const from = source.getBoundingClientRect();
  const fly = source.cloneNode(true) as HTMLElement;
  const layer = document.createElement('div');
  layer.className = 'mp';
  layer.setAttribute('aria-hidden', 'true');
  fly.classList.add('mp-fly');
  fly.style.cssText = `left:${from.left}px;top:${from.top}px;width:${from.width}px`;
  fly.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  layer.append(fly);
  document.body.append(layer);
  return (bookingId) => {
    const target = Array.from(document.querySelectorAll<HTMLElement>('[data-booking]')).find((el) => el.dataset.booking === String(bookingId));
    const to = target?.getBoundingClientRect();
    if (to && to.top < window.innerHeight) {
      fly.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${to.left - from.left}px,${to.top - from.top}px) scale(${to.width / from.width},${to.height / from.height})`, opacity: 0.2 }], { duration: 560, easing: 'cubic-bezier(.77,0,.175,1)', fill: 'forwards' }).finished.catch(() => undefined).then(() => layer.remove());
      target?.animate([{ transform: 'scale(1)', opacity: 0 }, { transform: 'scale(1.05)', opacity: 1, offset: 0.75 }, { transform: 'none', opacity: 1 }], { duration: 760, easing: 'cubic-bezier(.16,1,.3,1)' });
    } else fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }).finished.catch(() => undefined).then(() => layer.remove());
  };
}

/** 운영자로 로그인했을 때만 기기 잠금을 두른다(OwnerGuard.tsx). 광고사 화면은 그대로다. */
export default function MoodPortal() {
  return <GuardIfOwner><Portal /></GuardIfOwner>;
}
