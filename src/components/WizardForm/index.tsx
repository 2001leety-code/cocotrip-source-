// WizardForm container: holds shared wizard state + routes between steps.
// Previously src/components/WizardForm.tsx (798L) — split into step components
// under src/components/WizardForm/* for P3 Lock release.
import { useState, useEffect, useRef, lazy, Suspense, type ReactNode } from 'react';
import {
  MapPin, Calendar, Wand2, UtensilsCrossed, Plane, Check,
} from 'lucide-react';
import { pickPlannerCopy, formatStepOf } from '@/pages/PlannerPage/plannerCopy';

import type { DateRange } from 'react-day-picker';
import { differenceInCalendarDays, format } from 'date-fns';
import { enUS } from 'date-fns/locale';
import 'react-day-picker/style.css';
import type { PlannerFormValues } from '../PlannerForm';
import { useLanguage } from '@/hooks/useLanguage';
import { useAuth } from '@/hooks/useAuth';
import { haptic } from '@/lib/haptic';
import { track as posthogTrack } from '@/lib/posthog';
import { trackEvent } from '@/lib/analytics';
import { requestNotifyPermission } from '@/lib/notify';
import {
  useWizardPersistence,
  loadFreshestWizardSnapshot,
  clearWizardSnapshot,
  clearPlannerWizardSnapshot,
  markWizardDirtyExit,
} from '@/hooks/useWizardPersistence';
import { ResumeWizardModal } from '@/components/ResumeWizardModal';
import { WizardStepHint } from './WizardStepHint';

import { CITY_CHIPS, LOCALE_MAP } from './data';
import { getAirportOptions, isKnownAirportValue } from './helpers';
import { hasMeaningfulWizardContent, hasMeaningfulWizardContentStrict } from './snapshotContent';
import { computeWizardGate } from './wizardGate';
import { parseDateOnly, kstTomorrowLocalDate } from './dateOnly';

// PR-D (2026-06-01): resume "이어서 작성" modal 과노출 fix 의 기능 플래그.
// OFF(기본) = 기존 동작 byte-identical. ON 일 때만 좁힌 트리거 적용:
//   (1) 임계값 ≥2 신호 (식이/알레르기는 단독 허용 — SAFETY)
//   (2) "사고 이탈(dirtyExit)" 마커가 있을 때만 modal 노출
//   (3) discard 가 planner + planner_paused 양쪽 키 정리
// string === 'true' 비교 — Vite env 는 항상 문자열.
const RESUME_DIRTY_EXIT_ON = import.meta.env.VITE_FEATURE_RESUME_DIRTY_EXIT === 'true';

/** step 진입 애니 클래스를 안전하게 걷어내는 시간 — CSS 애니메이션(0.25s)보다 넉넉히 길게. */
const STEP_ANIM_SAFETY_MS = 500;

/**
 * 도시별 맵(hotelByCity·recommendedZones)에서 도시 키 하나를 뺀 새 객체를 돌려준다.
 * 키가 없으면 원본을 그대로 돌려줘 불필요한 리렌더를 만들지 않는다.
 * (구조분해로 키를 버리면 쓰지 않는 변수가 생겨 lint 가 걸린다 — 그래서 헬퍼로 뺐다.)
 */
function omitCityKey<T>(map: Record<string, T>, cityKey: string): Record<string, T> {
  if (!(cityKey in map)) return map;
  const next = { ...map };
  delete next[cityKey];
  return next;
}
// 2026-05-13 PR #393 후속: getZoneByKey 는 handleGenerate 안에서 dynamic import.
// cityNameToZoneKey + CITY_NAME_BY_KEY 는 zoneHelpers (light) 에서 직접 import →
// main planner chunk 에서 heavy zone arrays 분리.
import { cityNameToZoneKey } from './zoneHelpers';
// 2026-05-13 PR #393 후속: 5 step 컴포넌트 모두 lazy. 한 번에 하나만 마운트되므로
// 다음 step 으로 이동 시점에 fetch — 초기 planner chunk 에서 step 코드 분리.
// type-only re-export 는 컴파일 시 사라져 main chunk 영향 없음.
// step import 함수 추출 — lazy() + preload(idle 마운트) 둘 다 재사용. (2026-06-02 A3: 깜빡임 완성)
// 2026-11-24: 첫 step(예약 현황)만 바로 import 한다. 손님이 맨 처음 보는 step 이라 lazy 일 이유가 없고,
//   lazy 면 느린 휴대폰에서 첫 그리기에 이 step 이 빠진다 → `.wizard-res-ticket` 이 없어 플래너가
//   긴 모양(소개 문단·긴 가격 안내·단계 이름)으로 한 번 그려졌다가, step 이 붙는 순간 짧은 모양으로
//   바뀌며 화면 전체가 64px 위로 밀렸다(운영 Lighthouse CLS 0.367·0.144). 청크는 굽기 HTML 이 이미
//   modulepreload 하던 6KB 다.
import { WizardStep0Reservation } from './WizardStep0Reservation';
const importStep0Destination = () => import('./WizardStep0Destination');
const importStep1Food = () => import('./WizardStep1Food');
const importStep2Details = () => import('./WizardStep2Details');
const importStep3Review = () => import('./WizardStep3Review');
const STEP_IMPORTS = [importStep0Destination, importStep1Food, importStep2Details, importStep3Review];
const WizardStep0Destination = lazy(() => importStep0Destination().then(m => ({ default: m.WizardStep0Destination })));
const WizardStep1Food = lazy(() => importStep1Food().then(m => ({ default: m.WizardStep1Food })));
const WizardStep2Details = lazy(() => importStep2Details().then(m => ({ default: m.WizardStep2Details })));
const WizardStep3Review = lazy(() => importStep3Review().then(m => ({ default: m.WizardStep3Review })));
import type { ReservationStatus } from './WizardStep0Reservation';
import type { TourPace } from './WizardStep2Details';

import type { WizardDict } from './types';
import { dishesForDiet, foodStylesForDiet, safetyDietName, splitDiets } from '../../../api/_shared/diet-dishes.js';
import { revealStepTop } from '@/lib/motion';
import { sanitizeMustVisitPlaces, type MustVisitPlace } from '@/pages/PlannerPage/lib/mustVisitPlaces';

// 2026-05-09 (B9-35): autosave snapshot 의 values shape. wizard 가 30+ state 를
// 갖고 있어 모두 typed 로 묶기엔 무거움 — 단순 Record 로 유연하게 + key 단위 복원.
// 새 필드 추가 시 PlannerSnapshotValues 에도 같이 추가 (실수 시 그 필드만 복원 안 됨).
interface PlannerSnapshotValues {
  reservationStatus: ReservationStatus | null;
  mainCity: string;
  mainCityKey: string;
  extraCities: string[];
  selectedActivities: string[];
  freeText: string;
  dietPrefs: string[];
  dietaryRestrictions: string[];
  /** 2026-11-21: 식이 조건 따로 동의 시각(ISO). 옛 snapshot 엔 없음 → 복원 시 null(다시 동의). */
  dietaryConsentAt?: string | null;
  priceRange: string;
  spiceLevel: string;
  bucketDishes: string[];
  // dateRange 는 Date 가 들어있어 JSON 직렬화 시 string 됨. 복원 시 new Date() 로 변환.
  dateRangeFrom: string | null;  // ISO yyyy-MM-dd
  dateRangeTo: string | null;
  paxInput: string;
  arrivalTerminal: string;
  /** P142 (2026-05-22): 입국/출국 공항 분리. 빈 문자열 = arrivalTerminal 과 동일
   *  (단도시 plan 기본값 / backward compat snapshot). 사용자가 명시적으로 다른 값을
   *  고른 경우만 채워짐 (예: 입국=T1, 출국=T2 또는 ICN→GMP). */
  departureTerminal: string;
  hotelAddress: string;
  arrivalTime: string;
  departureTime: string;
  /** P239 (2026-05-27): 투어 시작 시각. default '09:00'. 새벽 도착 + Day1 stops 분리
   *  architectural fix. arrival_time 무관하게 Day1 첫 stop 시각을 고정 (호텔 anchor 유지). */
  tourStartTime: string;
  /** #tour-end (2026-06-05): 투어 종료 시각 cap. default '21:00'. 모든 day 의 관광 stop 을
   *  이 시각 이후 trim → 사용자가 원하는 시간에 일정 종료 (호텔 복귀·휴식). */
  tourEndTime: string;
  luggageSmall: number;
  luggageMedium: number;
  luggageLarge: number;
  wantAccom: boolean;
  accomBudget: string;
  // 2026-05-11 (B-2): single-zone string → Record<city, zone>. autosave snapshot 의
  // 기존 사용자는 recommendedZone (legacy) 만 갖고 있을 수 있어 복원 시 fallback 처리.
  recommendedZones: Record<string, string>;
  tourPace: TourPace;
  /** UIUX P3 (2026-07-13): 동행 유형 — 선택형. 옛 snapshot 엔 없음 → 복원 시 '' 폴백. */
  companions?: '' | 'solo' | 'couple' | 'family' | 'friends';
  /** PR-D (2026-06-01): "사고 이탈" 마커. pagehide 가 동기 기록 → resume modal 의
   *  좁힌 트리거(flag ON)가 dirtyExit 있을 때만 노출. 사용자 입력 시그널이 아니라
   *  라이프사이클 신호 — autosaveValues 에는 직렬화하지 않고(markWizardDirtyExit 가
   *  저장된 snapshot 에 직접 기록), 복원(applyResumeSnapshot) 시에도 무시. optional. */
  dirtyExit?: boolean;
  /** 2026-08-24 (planner-intent-v1 §4): 다도시 plan 의 명시적 입국/출국 도시 —
   *  옛 snapshot 엔 없음(optional), 복원 시 '' 폴백. */
  arrivalCityKey?: string;
  departureCityKey?: string;
  /** 2026-08-24 (planner-intent-v1 §4): 도시별 호텔 주소. 옛 snapshot 엔 없음(optional). */
  hotelByCity?: Record<string, string>;
  /** 꼭 갈 곳 1차 A5 (2026-12-09). 옛 snapshot 엔 없음 — 복원은 늘 sanitizeMustVisitPlaces 를 거친다. */
  mustVisitPlaces?: MustVisitPlace[];
}

// 2026-05-09 (B9-37): RevisionCard → PlannerPage → WizardForm 으로 흘러오는
// prefill 데이터. plan.input 핵심 필드의 부분 직렬. 미직렬 필드는 기본값 유지.
export interface WizardInitialValues {
  startDate?: string;
  endDate?: string;
  regions?: string[];
  categories?: string[];
  pax?: number;
  arrivalAirport?: string;
  hotelAddress?: string;
  dietary?: string[];
  dietaryRestrictions?: string[];
  freeText?: string;
  // 2026-08-24 (planner-intent-v1 §3/§4): additive fields carried by the
  // versioned revision snapshot (plannerRevisionSnapshot.ts) — a caller that
  // doesn't have them (legacy URL prefill) simply omits them; every field
  // below is optional and independently applied.
  departureAirport?: string;
  arrivalTime?: string;
  departureTime?: string;
  tourStartTime?: string;
  tourEndTime?: string;
  hotelByCity?: Record<string, string>;
  recommendedZone?: string;
  recommendedZones?: Record<string, string>;
  arrivalCityKey?: string;
  departureCityKey?: string;
  reservationStatus?: ReservationStatus | null;
  tourPace?: TourPace;
  companions?: '' | 'solo' | 'couple' | 'family' | 'friends';
  luggage?: { small: number; medium: number; large: number };
  wantAccom?: boolean;
  accomBudget?: string;
  // 2026-12-09: food-step answers — the snapshot always carried them, but nothing passed them to the wizard.
  priceRange?: string;
  spiceLevel?: string;
  bucketDishes?: string[];
  /** 꼭 갈 곳 1차 A5 — 모양을 믿지 않는다(복원 때 sanitizeMustVisitPlaces). */
  mustVisitPlaces?: unknown;
}

/**
 * Renders nothing. Sits beside the lazy step inside <Suspense>, so it only mounts
 * once the step's chunk has resolved — then, if a keyboard step change asked for
 * it, moves focus to that step's question heading (tabIndex -1: the next Tab
 * lands on the step's first control).
 */
function StepFocusOnReady({ pendingRef, bodyRef, revealRef, topRef }: {
  pendingRef: { current: boolean };
  bodyRef: { current: HTMLDivElement | null };
  revealRef: { current: boolean };
  topRef: { current: HTMLDivElement | null };
}) {
  useEffect(() => {
    if (!pendingRef.current) return;
    pendingRef.current = false;
    const heading = bodyRef.current?.querySelector<HTMLElement>('h2');
    if (!heading) return;
    heading.setAttribute('tabindex', '-1');
    heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    heading.focus({ preventScroll: true });
  }, [pendingRef, bodyRef]);
  // 2026-12-08: pointer step change — bring the wizard's top back on screen (phones tap
  // Continue at the bottom of a long card), without moving focus. Deferred one task: the
  // destination step moves the price note into its card from a layout effect, and the
  // page re-renders after this effect would have measured. The flag is spent inside the
  // timer so StrictMode's effect replay still reveals once.
  useEffect(() => {
    if (!revealRef.current) return;
    const timer = setTimeout(() => {
      if (!revealRef.current) return;
      revealRef.current = false;
      revealStepTop(topRef.current);
    }, 0);
    return () => clearTimeout(timer);
  }, [revealRef, topRef]);
  return null;
}

export function WizardForm({ onSubmit, isLoading, initialValues, isRevision = false, pricingNote, onPricingNoteHosted }: { onSubmit: (values: PlannerFormValues) => Promise<{ ok: boolean; data?: Record<string, string> } | void>; isLoading: boolean; initialValues?: WizardInitialValues; isRevision?: boolean; pricingNote?: ReactNode; onPricingNoteHosted?: (hosted: boolean) => void }) {
  const { t, language } = useLanguage();
  const p = t.planner as unknown as WizardDict;
  const [step, setStep] = useState(0);
  // Last input modality inside the wizard (true = keyboard) + a one-shot request
  // to focus the next step's question heading after a keyboard step change.
  const keyboardNavRef = useRef(false);
  const focusPendingRef = useRef(false);
  const stepBodyRef = useRef<HTMLDivElement>(null);
  // Pointer step changes: one-shot request to bring the wizard's top back on screen.
  const revealPendingRef = useRef(false);
  const wizardTopRef = useRef<HTMLDivElement>(null);

  // wizard_started (PostHog) — 깔때기 상단 진입 지표. WizardForm 이 처음 마운트될 때
  // 1회만 발화 → 시작→생성→결제 전환율의 분모(시작 수) 확보. payment_started 등 기존
  // 이벤트 패턴(void posthogTrack)과 동일. StrictMode 의 이중 마운트로 두 번 발화하는
  // 것을 막기 위해 ref 가드 사용(키 미설정 빌드에서는 track 이 no-op).
  const wizardStartedRef = useRef(false);
  useEffect(() => {
    if (wizardStartedRef.current) return;
    wizardStartedRef.current = true;
    void posthogTrack('wizard_started', {
      language,
      started_at: new Date().toISOString(),
    });
    // GA4 planner_start — 위저드 진입 = 고의향 신호. Google Ads Smart Bidding 이 깔때기 상단
    //   (방문→위저드시작→결제진입→구매)을 인식하게. trackEvent 는 GA 미설정 시 no-op.
    trackEvent('planner_start', { language });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // wizard_step_advanced (2026-08-06) — 5단계 중 **어디서 나가는지** 보기 위한 신호.
  //
  // 왜 필요한가: 위 `wizard_started` 는 마운트 시 발화라 사실상 "/planner 도착"과 같다
  // (6월 광고 코호트 실측 pageview 107 ≈ wizard_started 109). 그 109명 중 플랜 생성은
  // 0 이었는데, 1단계도 못 넘긴 건지 4단계에서 포기한 건지 구분할 수가 없었다.
  //
  // 도달한 **최대** 단계가 올라갈 때만 보낸다. 뒤로가기·`goToStep` 점프·이어서하기 복원으로
  // 같은 단계를 오가는 것은 진행이 아니다 — 그걸 세면 왕복이 진행으로 잡혀 이탈 지점이 흐려진다.
  const maxStepRef = useRef(0);
  useEffect(() => {
    if (step <= maxStepRef.current) return;
    maxStepRef.current = step;
    void posthogTrack('wizard_step_advanced', { step, language });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // step 청크 preload — 마운트 후 idle 시 모든 step import 선로드 → 전환/이어서하기 점프 시
  // Suspense fallback flash(깜빡임) 제거 (2026-06-02 A3 후보2, #768 mode="wait" 후속).
  useEffect(() => {
    const preloadAll = () => { STEP_IMPORTS.forEach((fn) => { fn().catch(() => {}); }); };
    const w = window as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(preloadAll);
      return () => { w.cancelIdleCallback?.(id); };
    }
    const t = setTimeout(preloadAll, 1500);
    return () => clearTimeout(t);
  }, []);
  const { user } = useAuth();
  const [errorMsg, setErrorMsg] = useState('');

  // P6 Step 0 (NEW): reservation status — captures arrival airport/time up
  // front so RouteAgent has real data instead of guessing during preview gen.
  const [reservationStatus, setReservationStatus] = useState<ReservationStatus | null>(null);

  // Step 1 (was 0): destinations
  const [mainCity, setMainCity]               = useState('');
  const [mainCityKey, setMainCityKey]         = useState('');
  const [extraCities, setExtraCities]         = useState<string[]>([]);
  const [selectedActivities, setSelectedActivities] = useState<string[]>([]);
  const [freeText, setFreeText]               = useState('');
  // 2026-05-21 (P125): 다도시 plan 의 명시적 입국/출국 도시. cityKey 형식.
  // 사용자 신고 (5/21): "서울 부산이면 어디서 입국하고 어디서 출국하는지 표시해야되는데
  // 없더라" — 단일 mainCity 로 entry 만 추론 → 출국 city 모호성.
  const [arrivalCityKey, setArrivalCityKey]     = useState<string>('');
  const [departureCityKey, setDepartureCityKey] = useState<string>('');

  // Step 1: food preferences
  const [dietPrefs, setDietPrefs]   = useState<string[]>([]);
  const [dietaryRestrictions, setDietaryRestrictions] = useState<string[]>([]);
  // 2026-08-24 (planner-trust-course): dietaryRestrictions === [] is ambiguous —
  // it means either "never touched this group" or "explicitly tapped None".
  // Review must not claim "None" (a safety-relevant statement) for a traveler
  // who simply hasn't answered yet. This flag disambiguates; it's Review-display
  // only and never forwarded to the backend.
  const [dietaryRestrictionsTouched, setDietaryRestrictionsTouched] = useState(false);
  // 2026-11-21 (privacy policy): Halal/Vegan/Vegetarian = 민감정보 → 따로 동의. 동의 시각을 들고 다닌다
  //   (null = 동의 안 함). 식이 조건이 있는데 동의가 없으면 wizardGate 가 Food 단계에서 멈춘다 —
  //   식이 조건을 조용히 버리지 않는다(dietary-safety: 누락 ≠ 없음).
  const [dietaryConsentAt, setDietaryConsentAt] = useState<string | null>(null);
  const dietaryConsentMissing = dietaryRestrictions.length > 0 && !dietaryConsentAt;
  const [priceRange, setPriceRange] = useState('Any');
  // P10: spice tolerance + Korean dish bucket list (separate from style chips).
  const [spiceLevel, setSpiceLevel] = useState<string>('medium');
  const [bucketDishes, setBucketDishes] = useState<string[]>([]);
  // 꼭 갈 곳 1차 A5 (2026-12-09): 도시 화면의 "가고 싶은 곳" 칸이 채운다. 이번 일정표에는 넣지 않는다.
  const [mustVisitPlaces, setMustVisitPlaces] = useState<MustVisitPlace[]>([]);

  // Step 2: travel details — default start = tomorrow (Option A: 기본값 내일).
  // 2026-08-24 (planner-trust-course): KST tomorrow, not the browser's local
  // tomorrow — a traveler in Honolulu/Los Angeles (west of UTC) can have a
  // browser-local "today" that's already KST tomorrow, at which point
  // `new Date(); +1 day` defaults to a day the wizard/backend consider today
  // or even yesterday in Korea. wizardGate's "must start >= KST tomorrow" rule
  // and this default now share the same clock.
  const [dateRange, setDateRange]             = useState<DateRange | undefined>(() => (
    { from: kstTomorrowLocalDate(), to: undefined }
  ));
  const [paxInput, setPaxInput]               = useState('2');
  const [arrivalTerminal, setArrivalTerminal] = useState('');
  // P142 (2026-05-22): 출국 공항/터미널 분리. 빈 문자열 = arrivalTerminal 폴백.
  // 사용자가 입국=T1, 출국=T2 (또는 입국=ICN, 출국=GMP) 같이 다른 터미널 선택 가능.
  // 이전 회귀 (PR #522 fix): 출국 터미널을 입국 터미널 변수로 직접 할당해서
  const [departureTerminal, setDepartureTerminal] = useState('');
  const [hotelAddress, setHotelAddress]       = useState('');
  // 2026-05-10 B10-2: 다도시 plan 시 도시별 호텔 주소 (cityKey → address). 단도시면
  // 기존 hotelAddress 사용 (backward compat). entry_city = mainCityKey 자동.
  const [hotelByCity, setHotelByCity]         = useState<Record<string, string>>({});
  // Klook/Trip.com pattern: collect arrival time + luggage so backend can
  // recommend the right airport-to-hotel transport (late night → limousine,
  // heavy bags → taxi, otherwise AREX). All optional but improves accuracy.
  const [arrivalTime, setArrivalTime]         = useState('');     // "HH:MM" 24h
  const [departureTime, setDepartureTime]     = useState('');     // "HH:MM" 24h
  // P239 (2026-05-27): tourStartTime — 새벽 도착 fix. default '09:00' (운영자 권장).
  // arrival_time 과 별개로 Day1 stops 시작 시각을 고정 → 새벽 도착 시 호텔만 transit
  // + 09:00 부터 stops 시작. root cause: P159 / P136 / B-13 false positive 해소.
  const [tourStartTime, setTourStartTime]     = useState('09:00'); // "HH:MM" 24h (default 09:00)
  // #tour-end (2026-06-05): tourEndTime — 매일 관광 종료 시각 cap. default '21:00' (운영자 권장).
  // 모든 day 의 마지막 관광 stop 이 이 시각 이전이도록 → 사용자 지정 종료시간 준수 (호텔 복귀).
  const [tourEndTime, setTourEndTime]         = useState('21:00'); // "HH:MM" 24h (default 21:00)
  const [luggageSmall, setLuggageSmall]       = useState(0);
  const [luggageMedium, setLuggageMedium]     = useState(0);
  const [luggageLarge, setLuggageLarge]       = useState(0);
  const [wantAccom, setWantAccom]             = useState(false);
  const [accomBudget, setAccomBudget]         = useState('moderate');
  // Sprint 2 #5: when user has no booked hotel, they can pick a Seoul zone
  // and the AI hubs stops near it. Empty record = no recommendation chosen.
  // 2026-05-11 (B-2 fix): 단일 string → Record<cityKey, zoneKey>. 다도시 plan 에서
  // 도시별로 각각 1개씩 zone 보유 가능. 단도시 plan 은 { [mainCityKey]: zone } 형태.
  const [recommendedZones, setRecommendedZones] = useState<Record<string, string>>({});
  // 2026-05-03 fix: 사용자가 Step 3 자체 input에서 공항을 만진 적 있으면
  // "from Step 1" chip으로 swap 안 함 (한 글자 칠 때마다 input이 chip으로 바뀌고
  // Edit 버튼이 Step 0으로 점프시키던 버그). reservationStatus가 바뀌면 reset.
  // 2026-05-05: 호텔 chip 분기 제거 (free-claim funnel 폐기) — airport touch만 추적.
  const [airportTouchedInStep3, setAirportTouchedInStep3] = useState(false);
  useEffect(() => {
    // 예약 상태가 바뀌면 "Step 3 에서 공항을 직접 만졌다" 표시를 초기화한다.
    // 수렴한다 — false 로 되돌린 뒤 같은 effect 가 다시 돌아도 값이 안 바뀌어 재렌더가 없다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAirportTouchedInStep3(false);
  }, [reservationStatus]);
  // P7: daily tour pace ('half'|'short'|'full'|'action') — defaults to full day.
  const [tourPace, setTourPace]               = useState<TourPace>('full');
  // UIUX P3 (2026-07-13, 운영자 승인): 동행 유형 — 선택형(강제 X). ''=미선택=기존 동작 그대로.
  const [companions, setCompanions]           = useState<'' | 'solo' | 'couple' | 'family' | 'friends'>('');
  const mobility = 'ok' as const;

  // Responsive — mobile vs desktop for calendar
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 640 : true);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  // 2026-05-09 (B9-35): autosave 복원용 ResumeWizardModal 표시 여부 + 저장된 snapshot.
  // initialValues (revision prefill) 가 있으면 autosave 무시 — revision 의도가 우선.
  const [resumeOpen, setResumeOpen] = useState(false);
  const [pendingSnap, setPendingSnap] = useState<PlannerSnapshotValues | null>(null);
  const [pendingStep, setPendingStep] = useState<number>(0);
  // #resume-instant (2026-06-05): "이어서" 점프 시 step 전환 애니 1회 억제 → 제자리 즉시 복원.
  // 애니메이션 빈틈이 "강제 새로고침 느낌"의 주범(운영자 #4). 일반 next/prev 는 슬라이드 유지.
  const [noStepAnim, setNoStepAnim] = useState(false);

  // 2026-05-09 (B9-37): revision 으로 진입 시 plan.input 핵심 필드 prefill.
  // 첫 마운트 1회만 — 사용자가 이후 수정한 값을 덮어쓰지 않게 deps=[].
  // mainCityKey 매핑: regions[0] 가 cityKey('seoul') 또는 i18n cityName('서울') 양쪽 다 지원.
  // 2026-12-19: 이름은 만든 때의 언어다 → 네 언어 이름 표로도 찾는다(못 찾으면 키가 비어 서울로 나갔다).
  useEffect(() => {
    if (!initialValues) return;
    const iv = initialValues;
    if (iv.regions && iv.regions[0]) {
      const r0 = iv.regions[0];
      const r0Lower = String(r0).toLowerCase().trim();
      const chip = CITY_CHIPS.find(c => c.key === r0Lower) ||
                   CITY_CHIPS.find(c => getCityName(c.key) === r0 || c.key === cityNameToZoneKey(r0));
      if (chip) {
        // 마운트 1회 prefill(initialValues 복원). 이 effect 는 한 번만 돌고 자기 deps 를
        // 바꾸지 않는다 — 루프가 생기지 않는다.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setMainCity(getCityName(chip.key));
        setMainCityKey(chip.key);
      } else {
        // chip 매칭 실패 시 그대로 표시 (사용자가 다시 선택 가능)
        setMainCity(r0);
      }
      if (iv.regions.length > 1) {
        setExtraCities(iv.regions.slice(1).map((r) => {
          const lower = String(r).toLowerCase().trim();
          const c = CITY_CHIPS.find(x => x.key === lower);
          return c ? getCityName(c.key) : r;
        }));
      }
    }
    if (iv.categories && iv.categories.length) {
      setSelectedActivities(iv.categories);
    }
    if (typeof iv.freeText === 'string' && iv.freeText) {
      setFreeText(iv.freeText);
    }
    // 옛 일정·링크에는 못 먹는 음식이 함께 저장돼 있을 수 있다 — 되살릴 때도 같은 표로 뺀다(2026-12-23). 옛 링크는 식이가 dietary 쪽에 있다.
    //   어느 칸에 있든 식이 제한은 정식 칸으로 옮긴다 → 단추에 보이고, 동의를 다시 받고(동의 기록은 넘어오지 않는다), "없음"으로 지울 수 있다.
    const { foodStyles: ivStyles, dietaryRestrictions: ivDiets } = splitDiets(iv.dietary, iv.dietaryRestrictions);
    if (ivStyles.length) setDietPrefs(ivStyles);
    if (ivDiets.length) setDietaryRestrictions(ivDiets);
    if (iv.startDate) {
      // 2026-08-24 (planner-trust-course): `new Date('yyyy-MM-dd')` parses as
      // UTC midnight — renders as the PREVIOUS local calendar day in any
      // timezone west of UTC. parseDateOnly builds a local-midnight Date from
      // the numeric Y/M/D instead, and rejects noncanonical/nonexistent dates
      // (a corrupted revision link) rather than silently accepting them.
      const from = parseDateOnly(iv.startDate);
      if (from) {
        const to = iv.endDate ? parseDateOnly(iv.endDate) : null;
        setDateRange({ from, to: to || undefined });
      }
    }
    if (iv.pax && iv.pax > 0) setPaxInput(String(iv.pax));
    if (iv.arrivalAirport) setArrivalTerminal(iv.arrivalAirport);
    if (iv.hotelAddress) setHotelAddress(iv.hotelAddress);
    // 2026-08-24 (planner-intent-v1 §3): fields carried by the versioned
    // revision snapshot — each applied independently, missing ones keep
    // their existing default (same "additive, never required" contract as
    // the fields above).
    if (iv.departureAirport) setDepartureTerminal(iv.departureAirport);
    if (iv.arrivalTime) setArrivalTime(iv.arrivalTime);
    if (iv.departureTime) setDepartureTime(iv.departureTime);
    if (iv.tourStartTime) setTourStartTime(iv.tourStartTime);
    if (iv.tourEndTime) setTourEndTime(iv.tourEndTime);
    if (iv.hotelByCity && Object.keys(iv.hotelByCity).length) setHotelByCity(iv.hotelByCity);
    if (iv.recommendedZones && Object.keys(iv.recommendedZones).length) {
      setRecommendedZones(iv.recommendedZones);
    } else if (iv.recommendedZone && iv.regions && iv.regions[0]) {
      const key = CITY_CHIPS.find(c => c.key === String(iv.regions![0]).toLowerCase().trim())?.key;
      if (key) setRecommendedZones({ [key]: iv.recommendedZone });
    }
    if (iv.arrivalCityKey) setArrivalCityKey(iv.arrivalCityKey);
    if (iv.departureCityKey) setDepartureCityKey(iv.departureCityKey);
    if (iv.reservationStatus) setReservationStatus(iv.reservationStatus);
    if (iv.tourPace) setTourPace(iv.tourPace);
    if (iv.companions) setCompanions(iv.companions);
    if (iv.luggage) {
      setLuggageSmall(iv.luggage.small || 0);
      setLuggageMedium(iv.luggage.medium || 0);
      setLuggageLarge(iv.luggage.large || 0);
    }
    if (typeof iv.wantAccom === 'boolean') setWantAccom(iv.wantAccom);
    if (iv.accomBudget) setAccomBudget(iv.accomBudget);
    if (iv.priceRange) setPriceRange(iv.priceRange);
    if (iv.spiceLevel) setSpiceLevel(iv.spiceLevel);
    if (iv.bucketDishes && iv.bucketDishes.length) setBucketDishes(dishesForDiet(iv.bucketDishes, ivDiets));
    const ivMustVisit = sanitizeMustVisitPlaces(iv.mustVisitPlaces);
    if (ivMustVisit.length) setMustVisitPlaces(ivMustVisit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2026-05-09 (B9-35): autosave snapshot 복원 시도. revision prefill 이 있으면 무시.
  // 첫 마운트 1회만 — snapshot 발견 → 사용자에게 모달로 복원 여부 묻기.
  // 2026-05-21 (P126): 사용자 신고 "이어 작성하시겠습니까 아무때나 나와". hasContent
  // 의 dateRangeFrom 검사가 false positive — dateRange.from 은 mount 시 tomorrow
  // 기본값 auto-init (L131-135) → autosave 500ms 후 항상 snapshot 저장 → 재방문 시 모달.
  // 사용자는 wizard 만 열고 닫았을 뿐인데 "이어 작성" 발화.
  // Fix: dateRangeFrom 제외 + 명시적 사용자 시그널 (reservationStatus / freeText /
  // dietPrefs / dietaryRestrictions / paxInput≠default / dateRangeTo 등) 모두 확인.
  useEffect(() => {
    if (initialValues) return; // revision prefill 우선
    // P316 (2026-05-30): 'planner' + 'planner_paused' 중 ts 최신 snapshot 채택.
    // (paused = resume modal 떠 있던 중 편집분. 이전엔 읽는 곳이 없어 새로고침 시
    //  silent 손실됐음 = write-only dead key.) 결제 단계(PlanDetailPage)에서 SDK
    //  멈춤/광고차단으로 막혀 새로고침 → /planner 재진입 시에도 직전 입력 복원 +
    //  resume modal 노출 (handleGenerate 성공 시점에 더 이상 snapshot 을 지우지 않음
    //  — 아래 handleGenerate else 분기 주석 참고).
    const fresh = loadFreshestWizardSnapshot<PlannerSnapshotValues>('planner', 'planner_paused');
    if (!fresh) return;
    const v = fresh.snapshot.values;
    // P126 (2026-05-21): 명시적 사용자 입력 시그널만 hasContent 로 인정. dateRangeFrom 은
    // mount 시 tomorrow auto-init 이라 false positive — 제외. helper 는 testable.
    // (과노출 방지 규칙 유지: clicker-only/무의미 snapshot 은 여전히 modal 미노출.)
    // PR-D (2026-06-01, flag ON): 임계값을 ≥2 신호로 상향 (strict). 식이/알레르기 단독 허용.
    //   플래그 OFF = 기존 hasMeaningfulWizardContent (단일 시그널) 그대로 → byte-identical.
    const hasContent = RESUME_DIRTY_EXIT_ON
      ? hasMeaningfulWizardContentStrict(v)
      : hasMeaningfulWizardContent(v);
    if (!hasContent) {
      // 의미 없는 snapshot — 양쪽 키 모두 정리.
      clearWizardSnapshot('planner');
      clearWizardSnapshot('planner_paused');
      return;
    }
    // PR-D (2026-06-01, flag ON): 콘텐츠는 의미있지만 "사고 이탈(dirtyExit)" 마커가 없으면
    // modal 미노출 — "정상 이탈"(둘러보다 나감)일 가능성. 단 snapshot 은 보존(삭제 X):
    //  - P316 결제 단계 retention 을 깨면 안 됨.
    //  - 이후 진짜 중단(새로고침/탭닫힘) 시 pagehide 가 dirtyExit 를 켜면 그때 노출.
    // 플래그 OFF 에선 이 게이트가 없어 기존처럼 dirtyExit 무관하게 노출 → byte-identical.
    if (RESUME_DIRTY_EXIT_ON && !v.dirtyExit) {
      return;
    }
    // paused 가 더 최신이라 채택됐다면 stale 'planner' 키 정리 (모달 결정 일관성).
    // applyResumeSnapshot/discardResumeSnapshot 는 'planner' 만 지우므로, 채택분이
    // paused 였다면 반대편 stale 키를 미리 치워 다음 마운트 혼선 방지.
    if (fresh.staleSource) {
      clearWizardSnapshot(fresh.staleSource);
    }
    // 마운트 1회(resume modal 판정). deps 가 [] 라 재실행이 없다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingSnap(v);
    setPendingStep(fresh.snapshot.step || 0);
    setResumeOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PR-D (2026-06-01): "사고 이탈" 감지 — 입력 도중 페이지가 teardown(새로고침/탭닫힘/
  // 뒤로가기로 SPA 이탈)될 때 pagehide 가 동기적으로 dirtyExit 마커를 저장.
  // 다음 /planner 진입 시 좁힌 트리거(flag ON)가 이 마커가 있을 때만 resume modal 노출 →
  // "잠깐 둘러보다 정상적으로 나간" 경우의 과노출 제거.
  //
  // - 리스너는 항상 등록(플래그 무관) — 마커 기록 자체는 무해(트리거 판정만 플래그 분기).
  // - unmount 시 cleanup 필수 (결제 페이지로 client 전이 시 리스너 누수 방지).
  // - markWizardDirtyExit 는 저장된 snapshot 이 있을 때만 동작(없으면 noop) → 빈 noise X.
  // - 활성 namespace(planner / planner_paused) 둘 다 마킹 → 어느 쪽이 채택되든 마커 보존.
  //   (다음 마운트의 loadFreshestWizardSnapshot 가 ts 로 freshest 를 고름.)
  // - beforeunload 대신 pagehide: bfcache 친화 + 모바일 신뢰도 높음 (Safari/iOS).
  useEffect(() => {
    const onPageHide = () => {
      markWizardDirtyExit('planner', true);
      markWizardDirtyExit('planner_paused', true);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
    // 등록/해제 1회 — onPageHide 는 클로저 변수에 의존하지 않음(고정 키 마킹).
  }, []);

  // 점프 후 애니 복원 — 일반 네비게이션은 다시 0.25s 슬라이드.
  // 🔴 requestAnimationFrame 을 쓰지 말 것 (2026-08-02): 백그라운드/비가시 탭에서는 브라우저가
  //   rAF 를 아예 안 돌린다 → 이 플래그가 영원히 켜진 채 남아 이후 모든 step 전환이 애니 없이
  //   튀어버린다. setTimeout 은 비가시 탭에서 스로틀될 뿐 반드시 돌아간다.
  useEffect(() => {
    if (!noStepAnim) return;
    const id = setTimeout(() => setNoStepAnim(false), 0);
    return () => clearTimeout(id);
  }, [step, noStepAnim]);

  // 지금 그리고 있는 step + 진입 애니 여부. 렌더 중 상태 조정(React 공식 패턴)이라
  // effect 를 기다리지 않고 "step 이 바뀐 그 커밋"에서 확정된다.
  // 초기값 animate:false = 첫 렌더에는 애니메이션 없음(기존 `initial={false}` 동작 유지).
  const [shownStep, setShownStep] = useState({ step, animate: false });
  if (shownStep.step !== step) setShownStep({ step, animate: !noStepAnim });

  // 2026-12-19 web-10-03: 고른 도시는 표시 이름으로 들고 있다 → 번역 표(p)가 바뀌거나 다른 언어로 저장된 이어 하기를
  // 복원하면 이름을 지금 언어로 고친다(위와 같은 렌더 중 상태 조정). 안 고치면 칩이 풀려 보이고 이름 비교(toggleCity·
  // isCitySelected)가 어긋난다.
  // 🔴 새 이름이 같은 키로 되돌아갈 때만 고친다 — 첫 도시 이름에서 나온 area 가 결제 지문에 들어간다
  //    (잠금: tests/unit/city-label-fingerprint-lock.test.ts). 키·요청 칸은 건드리지 않는다.
  function relabelCity(name: string): string {
    const key = cityNameToZoneKey(name);
    const label = key ? getCityName(key) : name;
    return key && cityNameToZoneKey(label) === key ? label : name;
  }
  if (relabelCity(mainCity) !== mainCity) setMainCity(relabelCity(mainCity));
  if (extraCities.some((name) => relabelCity(name) !== name)) setExtraCities(extraCities.map(relabelCity));

  // 애니메이션이 멈춘 환경(비가시 탭)에서 요소가 첫 프레임(opacity 0, x 16)에 갇히지 않게
  // 안전 시간이 지나면 클래스를 걷어내 기본 상태로 되돌린다. 보이는 탭에선 이미 끝나 있어 무변화.
  useEffect(() => {
    if (!shownStep.animate) return;
    const id = setTimeout(() => setShownStep((s) => ({ step: s.step, animate: false })), STEP_ANIM_SAFETY_MS);
    return () => clearTimeout(id);
  }, [shownStep]);

  function applyResumeSnapshot() {
    if (!pendingSnap) return;
    const v = pendingSnap;
    // 각 state 개별 복원. 누락된 필드는 default 유지 (실수로 새 필드 추가 후 deploy 시
    // 기존 snapshot 파싱 안전).
    setReservationStatus(v.reservationStatus ?? null);
    setMainCity(v.mainCity ?? '');
    // 키 없이 저장된 옛 이어 하기(다른 언어로 다시 만들기)는 이름으로 키를 되찾는다 — 빈 키는 서울로 나간다.
    const restoredMainKey = v.mainCityKey || cityNameToZoneKey(v.mainCity) || '';
    setMainCityKey(restoredMainKey);
    setExtraCities(Array.isArray(v.extraCities) ? v.extraCities : []);
    setSelectedActivities(Array.isArray(v.selectedActivities) ? v.selectedActivities : []);
    setFreeText(v.freeText ?? '');
    // 2026-08-24 (allergy removal): 옛 autosave snapshot 은 이 필드를 `allergies` 로 저장했다.
    // Halal/Vegan/Vegetarian 값만 dietaryRestrictions 로 승격 — 남아 있을 수 있는 의료
    // 알레르겐 값(Nuts/Shellfish/Gluten/Dairy)은 조용히 버린다(더 이상 UI 에 없는 개념).
    const legacySnapAllergies = Array.isArray((v as unknown as { allergies?: unknown }).allergies)
      ? (v as unknown as { allergies: unknown[] }).allergies.filter(
          (a): a is string => typeof a === 'string' && ['Halal', 'Vegan', 'Vegetarian'].includes(a),
        )
      : [];
    const statedRestrictions = Array.isArray(v.dietaryRestrictions) ? v.dietaryRestrictions : legacySnapAllergies;
    // 저장본의 못 먹는 음식은 되살리지 않고, 취향 칸에 섞인 식이 제한은 정식 칸으로 옮긴다(2026-12-23).
    const { foodStyles: restoredDietPrefs, dietaryRestrictions: restoredDietaryRestrictions } = splitDiets(v.dietPrefs, statedRestrictions);
    setDietaryRestrictions(restoredDietaryRestrictions);
    setDietPrefs(restoredDietPrefs);
    // Old snapshots don't carry the touched flag. A restored non-empty selection
    // proves the traveler answered; a restored empty one is left untouched
    // (Review shows "Not selected", never a fabricated "None").
    setDietaryRestrictionsTouched(restoredDietaryRestrictions.length > 0);
    // 동의는 같은 snapshot 에 식이 조건과 함께 저장된 경우만 되살린다. 옛 snapshot = 다시 동의.
    //   취향 칸에서 옮겨 온 식이는 동의할 때 화면에 안 보이던 값이라 다시 동의받는다.
    const consentCoversAll = restoredDietaryRestrictions.every((d) => statedRestrictions.includes(d));
    const restoredDietaryConsentAt = restoredDietaryRestrictions.length > 0 && consentCoversAll && typeof v.dietaryConsentAt === 'string' && v.dietaryConsentAt
      ? v.dietaryConsentAt
      : null;
    setDietaryConsentAt(restoredDietaryConsentAt);
    setPriceRange(v.priceRange ?? 'Any');
    setSpiceLevel(v.spiceLevel ?? 'medium');
    setBucketDishes(dishesForDiet(Array.isArray(v.bucketDishes) ? v.bucketDishes : [], restoredDietaryRestrictions));
    setMustVisitPlaces(sanitizeMustVisitPlaces(v.mustVisitPlaces));
    // dateRange 복원: yyyy-MM-dd 문자열 → local calendar Date. 잘못된 값이면 undefined.
    // 2026-08-24 (planner-trust-course): parseDateOnly, not `new Date(string)` —
    // same UTC-midnight-vs-local-midnight bug as the revision prefill above.
    if (v.dateRangeFrom) {
      const from = parseDateOnly(v.dateRangeFrom);
      if (from) {
        const to = v.dateRangeTo ? parseDateOnly(v.dateRangeTo) : null;
        setDateRange({ from, to: to || undefined });
      }
    }
    setPaxInput(v.paxInput ?? '2');
    setArrivalTerminal(v.arrivalTerminal ?? '');
    setDepartureTerminal(v.departureTerminal ?? '');
    setHotelAddress(v.hotelAddress ?? '');
    setArrivalTime(v.arrivalTime ?? '');
    setDepartureTime(v.departureTime ?? '');
    // P239 (2026-05-27): tourStartTime resume — 없는 snapshot 은 default '09:00'.
    // 옛 snapshot 호환 (architectural fix 도입 전 사용자) — undefined → '09:00'.
    setTourStartTime(v.tourStartTime ?? '09:00');
    // #tour-end (2026-06-05): tourEndTime resume — 없는 snapshot 은 default '21:00' (옛 snapshot 호환).
    setTourEndTime(v.tourEndTime ?? '21:00');
    setLuggageSmall(typeof v.luggageSmall === 'number' ? v.luggageSmall : 0);
    setLuggageMedium(typeof v.luggageMedium === 'number' ? v.luggageMedium : 0);
    setLuggageLarge(typeof v.luggageLarge === 'number' ? v.luggageLarge : 0);
    setWantAccom(!!v.wantAccom);
    setAccomBudget(v.accomBudget ?? 'moderate');
    // 2026-05-11 (B-2): Record 복원 + legacy single-string snapshot fallback.
    // 기존 사용자는 recommendedZone (string) 만 갖고 있을 수 있음. mainCityKey
    // 매핑으로 Record 로 lift — 도시 미상이면 빈 Record.
    if (v.recommendedZones && typeof v.recommendedZones === 'object' && !Array.isArray(v.recommendedZones)) {
      setRecommendedZones(v.recommendedZones);
    } else {
      // legacy snapshot: { recommendedZone: 'myeongdong' } — Record 로 lift.
      const legacyZone = (v as unknown as { recommendedZone?: string }).recommendedZone;
      if (legacyZone && restoredMainKey) {
        setRecommendedZones({ [restoredMainKey]: legacyZone });
      } else {
        setRecommendedZones({});
      }
    }
    setTourPace((v.tourPace as TourPace) || 'full');
    setCompanions((v.companions as '' | 'solo' | 'couple' | 'family' | 'friends') || '');
    // 2026-08-24 (planner-intent-v1 §4): 다도시 입국/출국 도시 + 도시별 호텔 복원.
    setArrivalCityKey(v.arrivalCityKey || '');
    setDepartureCityKey(v.departureCityKey || '');
    setHotelByCity(v.hotelByCity && typeof v.hotelByCity === 'object' ? v.hotelByCity : {});
    // #resume-instant: 애니 억제와 step 점프를 같은 이벤트에서 함께 건다 → 한 커밋에 반영되어
    // 그 커밋의 렌더가 곧바로 "애니 없는 점프"로 확정된다(제자리 즉시 복원).
    // 예전에는 framer 가 나가는 요소를 먼저 0ms 로 다시 그려야 해서 커밋을 둘로 쪼갰지만
    // (jumpToStep), 이제 애니메이션이 mount 를 막지 않으므로 그 우회가 필요 없다.
    setNoStepAnim(true);
    // 2026-08-24 (planner-trust-course, F): pendingStep 은 snapshot 저장 당시의 step
    // 이라 신뢰할 수 없다 — snapshot 이 옛 버전이거나(예약상태 필드 도입 전) 저장 이후 요구
    // 필드가 늘었으면, 그 값을 그대로 setStep 하면 예약상태/필수 필드 없이 Review 로 점프한다.
    // 위 render-time unlockedStep 은 아직 반영 전(batch)인 이전 state 기준이라 여기선 못 쓴다 —
    // 방금 복원한 v 값으로 같은 공식을 다시 계산해 클램프한다.
    const { unlockedStep: restoredUnlockedStep } = computeWizardGate({
      reservationStatus: v.reservationStatus || null,
      arrivalAirport: v.arrivalTerminal || '',
      arrivalTime: v.arrivalTime || '',
      mainCity: v.mainCity || '',
      selectedActivities: Array.isArray(v.selectedActivities) ? v.selectedActivities : [],
      startDate: v.dateRangeFrom || '',
      endDate: v.dateRangeTo || '',
      pax: parseInt(v.paxInput || '', 10),
      isRevision,
      dietaryConsentMissing: restoredDietaryRestrictions.length > 0 && !restoredDietaryConsentAt,
    });
    setStep(Math.min(pendingStep, restoredUnlockedStep));
    setResumeOpen(false);
    setPendingSnap(null);
  }

  function discardResumeSnapshot() {
    // PR-D (2026-06-01, flag ON): "새로 시작" 시 양쪽 키 모두 정리.
    // 기존 버그: 'planner' 만 지워 'planner_paused' 잔존 → 다음 마운트에서
    // freshest 로 다시 채택돼 modal 재노출 가능. flag ON 에서 clearPlannerWizardSnapshot()
    // 로 둘 다 제거. 플래그 OFF = 기존 동작('planner' 만) 보존 → byte-identical.
    if (RESUME_DIRTY_EXIT_ON) {
      clearPlannerWizardSnapshot();
    } else {
      clearWizardSnapshot('planner');
    }
    setResumeOpen(false);
    setPendingSnap(null);
  }

  // derived
  const allCities = mainCity ? [mainCity, ...extraCities.filter(c => c !== mainCity)] : [];
  // 2026-05-10 다도시 plan UX: extraCities (이름) → zoneData cityKey 배열.
  // ZoneRecommender 가 모든 selected cities zone 묶음 표시.
  const extraCityKeys = extraCities
    .map(name => cityNameToZoneKey(name))
    .filter((k): k is string => !!k && k !== mainCityKey);
  const cityKeys = mainCityKey ? [mainCityKey, ...extraCityKeys] : ['seoul'];
  const isMultiCity = cityKeys.length > 1;
  const startDate = dateRange?.from ? format(dateRange.from, 'yyyy-MM-dd') : '';
  const endDate = dateRange?.to ? format(dateRange.to, 'yyyy-MM-dd') : '';
  const nights = dateRange?.from && dateRange?.to ? differenceInCalendarDays(dateRange.to, dateRange.from) : 0;
  // P8 (2026-04-24): allow 1-day plans. Same-day pick (nights=0 with both
  // dates set) → 1 day, not the previous 3-day forced default.
  // Only fall back to 3 when no dates picked at all.
  const datesPicked = !!(dateRange?.from && dateRange?.to);
  const durationDays = datesPicked ? Math.max(1, nights + 1) : 3;
  // 2026-08-24 (planner-trust-course, F): no `|| 2` fallback — the initial
  // paxInput state is '2', but once the traveler clears the field or types 0,
  // that must stay invalid (NaN/0) and block the gate, not silently become 2.
  const pax = parseInt(paxInput, 10);
  // P142 (2026-05-22) → P-launch (2026-05-31): 출국 공항.
  //   ⚠️ 이전엔 `departureTerminal || arrivalTerminal` 로 미선택 시 *입국 공항*을 강제 →
  //   다도시(서울→부산) plan 에서 출국이 '부산→인천(ICN)' 으로 잘못 안내 = 비행기 놓침 risk.
  //   FIX: 사용자가 명시 안 했으면 '' 를 보내 backend inferDepartureAirport 가
  //   *마지막 도시* 기준 도출하게 위임 (부산→김해 PUS / 제주→CJU / 단도시·미매핑→입국 공항).
  //   사용자가 dropdown 에서 명시 선택하면 그 값 그대로 존중 (override 안 함 = 안전).
  const departureAirport = departureTerminal;

  // 2026-08-24 (planner-trust-course): pass the key through, never `|| 'seoul'` —
  // an empty mainCityKey (no city chosen yet, e.g. Step 0 before Step 1) must
  // show the global airport list (getAirportOptions handles '' itself), not
  // silently narrow to Seoul's 3 options.
  const airportOptions = getAirportOptions(mainCityKey);

  // Reset airport when mainCity changes — but only if the picked code isn't a
  // globally known airport at all. Per-city AIRPORT_OPTIONS lists are a UI
  // shortlist, not a validity boundary: a traveler who picked PUS while no
  // city was chosen yet (Step 0's global list), then later selects Busan or
  // Seoul as their city, must not have that valid airport silently erased
  // just because it isn't Seoul's own narrowed list.
  useEffect(() => {
    if (arrivalTerminal && !isKnownAirportValue(arrivalTerminal)) {
      // 도시가 바뀌어 무효가 된 값만 비운다. 비우고 나면 조건이 false 가 되어 수렴한다.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setArrivalTerminal('');
    }
    // P142: 다도시에서 mainCity 변경 시 departureTerminal 도 검증.
    // 출국지 도시가 mainCity 와 다를 수 있어 airportOptions 검사 skip — 단도시면
    // 같이 reset, 다도시면 별도 도시 공항 옵션 사용 가능 (사용자 자유).
    if (departureTerminal && !isKnownAirportValue(departureTerminal) && cityKeys.length <= 1) {
      setDepartureTerminal('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainCityKey]);

  // 2026-05-21 (P125): arrival/departure role 자동 cleanup. 사용자가 도시를 deselect
  // 하면 (예: extraCities 에서 제거, mainCity swap) 그 도시의 role 도 해제.
  // 또한 arrival === departure 무효 상태 차단 (단도시 plan 의 경우만 같을 수 있음).
  useEffect(() => {
    const liveKeys = mainCityKey ? [mainCityKey, ...extraCityKeys] : [];
    // 선택 해제된 도시의 role 만 비운다. 비우면 조건이 false 가 되어 수렴한다
    // (deps 에 이 값들이 들어 있어도 한 번 더 돌고 끝난다).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (arrivalCityKey && !liveKeys.includes(arrivalCityKey)) setArrivalCityKey('');
    if (departureCityKey && !liveKeys.includes(departureCityKey)) setDepartureCityKey('');
    // 다도시 plan 인데 arrival === departure 같으면 departure 해제 (사용자 cycle 중 혼동).
    if (liveKeys.length > 1 && arrivalCityKey && arrivalCityKey === departureCityKey) {
      setDepartureCityKey('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainCityKey, extraCityKeys.join(','), arrivalCityKey, departureCityKey]);

  const calendarLocale = LOCALE_MAP[language] || enUS;

  // 2026-05-09 (B9-35): debounced autosave. resume modal 이 떠 있는 동안엔 저장 X
  // (사용자가 아직 결정 안 했으므로 기존 snapshot 덮어쓰면 안 됨).
  const autosaveValues: PlannerSnapshotValues = {
    reservationStatus,
    mainCity, mainCityKey, extraCities,
    selectedActivities, freeText,
    dietPrefs, dietaryRestrictions, dietaryConsentAt, priceRange, spiceLevel, bucketDishes,
    // P239 (2026-05-27): tourStartTime autosave — wizard reopen 시 복원.
    tourStartTime,
    // #tour-end (2026-06-05): tourEndTime autosave — wizard reopen 시 복원.
    tourEndTime,
    dateRangeFrom: dateRange?.from ? format(dateRange.from, 'yyyy-MM-dd') : null,
    dateRangeTo: dateRange?.to ? format(dateRange.to, 'yyyy-MM-dd') : null,
    paxInput, arrivalTerminal, departureTerminal, hotelAddress,
    arrivalTime, departureTime,
    luggageSmall, luggageMedium, luggageLarge,
    wantAccom, accomBudget, recommendedZones, tourPace, companions,
    // 2026-08-24 (planner-intent-v1 §4): additive — restores across resume,
    // same as every other field in this object.
    arrivalCityKey, departureCityKey, hotelByCity,
    mustVisitPlaces,
    // PR-D 주의: dirtyExit 는 일부러 여기 넣지 않는다. 이 라이프사이클 마커는
    // markWizardDirtyExit 가 저장된 snapshot 에 직접(out-of-band) 기록한다. 여기에
    // 넣으면(예: false 고정) autosave 가 디바운스마다 마커를 덮어써 사고 이탈 신호가
    // 사라진다. autosave 는 [autosaveValues, step] 변경 시에만 도므로, 마커를 켠 뒤
    // 사용자 입력이 없으면(=teardown 직전, 결제 단계 진입 직후) 덮어쓰지 않는다.
  };
  // resume modal 활성 시 'planner_paused' namespace 로 저장 → real snapshot 유지.
  // (사용자가 모달 띄운 채 다른 input 만지면 새 snap 으로 덮이는 일 방지)
  useWizardPersistence(resumeOpen ? 'planner_paused' : 'planner', autosaveValues, step);

  // 2026-05-09 (B9-35): resume modal summary — 저장된 snapshot 의 핵심 필드 압축.
  // "Seoul · 4박 5일 · 2명" 또는 "Seoul · 2명" (날짜만 빠져도 OK).
  function buildSnapshotSummary(s: PlannerSnapshotValues | null): string {
    if (!s) return '';
    const parts: string[] = [];
    if (s.mainCity) parts.push(relabelCity(s.mainCity));
    if (s.dateRangeFrom && s.dateRangeTo) {
      // 2026-08-24 (planner-trust-course): parseDateOnly, not `new Date(string)` —
      // same UTC-midnight-vs-local-midnight bug as the resume/revision restores above.
      const from = parseDateOnly(s.dateRangeFrom);
      const to = parseDateOnly(s.dateRangeTo);
      if (from && to) {
        const nightsCount = Math.max(0, differenceInCalendarDays(to, from));
        if (nightsCount > 0) parts.push((p.wizardNightsTrip || '{n} nights, {m} days trip').replace('{n}', String(nightsCount)).replace('{m}', String(nightsCount + 1)));
      }
    }
    const paxNum = parseInt(s.paxInput || '0', 10);
    if (paxNum > 0) parts.push(`${paxNum} ${p.wizardPaxUnit || 'pax'}`);
    return parts.join(' · ');
  }

  // validation
  // step0 (Reservation): mirrors WizardStep0Reservation's own `canContinue` —
  // status picked, and if a flight was booked, airport + arrival time filled.
  // Furthest step reachable by jumping ahead (not editing back) given current
  // answers — step1 (Food) has no required fields of its own, so it and step2
  // (Details) unlock together once step0/step1 validate.
  // 2026-08-24: future-step tick clicks used to jump anywhere with zero
  // validation. `goToStep` below only allows i <= step (edit/back, always ok)
  // or i <= unlockedStep (validated forward jump).
  // 2026-08-24 (planner-trust-course, F): formula lives in wizardGate.ts —
  // shared with handleGenerate's pre-submit revalidation and
  // applyResumeSnapshot's restored-step clamp, so the KST-date/pax rules can't
  // drift between the three call sites.
  const { canStep0: canGoStep0, canStep1: canGoStep1, canStep2: canGoStep2, canStep3: canGoStep3, unlockedStep } = computeWizardGate({
    reservationStatus, arrivalAirport: arrivalTerminal, arrivalTime,
    mainCity, selectedActivities, startDate, endDate, pax, isRevision,
    dietaryConsentMissing,
  });

  // helpers local to the container
  function getCityName(key: string) {
    const existing = p[`city_${key}`];
    if (existing) return existing;
    const fallback = p[`city${key.charAt(0).toUpperCase()}${key.slice(1)}`];
    return fallback || key.charAt(0).toUpperCase() + key.slice(1);
  }

  function toggleActivity(key: string) {
    haptic('select');
    setSelectedActivities(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }

  function toggleCity(cityName: string, chipKey?: string) {
    haptic('select');
    if (mainCity === cityName) {
      // 2026-05-21 (P134 분기 #10 fix): mainCity 변경 시 oldMainKey 의 hotelByCity /
      // recommendedZones Record 키 cleanup. 누락 시 backend buildPrompt 가 deselect 된
      // 도시의 호텔 주소 inject → P122 placeholder 회귀.
      const oldMainKey = mainCityKey;
      const next = extraCities[0] || '';
      const newMainKey = next ? (CITY_CHIPS.find(c => getCityName(c.key) === next)?.key || '') : '';
      setMainCity(next);
      setMainCityKey(newMainKey);
      setExtraCities(prev => prev.slice(1));
      if (oldMainKey) {
        setHotelByCity(prev => omitCityKey(prev, oldMainKey));
        setRecommendedZones(prev => omitCityKey(prev, oldMainKey));
      }
    } else if (extraCities.includes(cityName)) {
      // 2026-05-21 (P134 분기 #10 fix): 다도시 deselect 시 그 도시 hotelByCity / zones 키 cleanup.
      const removedKey = cityNameToZoneKey(cityName);
      setExtraCities(prev => prev.filter(c => c !== cityName));
      if (removedKey) {
        setHotelByCity(prev => omitCityKey(prev, removedKey));
        setRecommendedZones(prev => omitCityKey(prev, removedKey));
      }
    } else if (!mainCity) {
      setMainCity(cityName);
      setMainCityKey(chipKey || '');
    } else {
      setExtraCities(prev => [...prev, cityName]);
    }
  }

  // 2026-05-10 B10-1: 다도시 plan 시 사용자가 다른 도시로 입국 변경. handlePickZone
  // 의 swap 패턴 재사용 — mainCity ↔ extraCities[idx] 교환. 공항 dropdown 도
  // useEffect [mainCityKey] chain 으로 자동 PUS/Gimhae 등 변경.
  function handleEntryCityChange(newEntryCityKey: string) {
    if (newEntryCityKey === mainCityKey) return;
    const idx = extraCities.findIndex(name => cityNameToZoneKey(name) === newEntryCityKey);
    if (idx === -1) return;
    const newMainCityName = extraCities[idx];
    const oldMainCityName = mainCity;
    setMainCity(newMainCityName);
    setMainCityKey(newEntryCityKey);
    setExtraCities(prev => {
      const next = [...prev];
      next[idx] = oldMainCityName;
      return next;
    });
  }

  // 2026-05-10 다도시 plan UX: zone 선택 시 그 zone 이 속한 도시가 mainCity 와
  // 다르면 자동 swap (mainCity ↔ extraCities[idx]). 이렇게 하면 공항 dropdown
  // 도 useEffect [mainCityKey] chain 으로 자동 업데이트, hub city 와 zone 정합.
  //
  // 2026-05-11 (B-2 fix): 시그니처 (cityKey, zoneKey) — 도시별 zone Record 단위
  // 토글. 다른 도시 zone 선택은 그 도시 슬롯만 교체 → 사용자가 두 도시 모두
  // zone 보유 가능. zoneKey='' 면 그 도시 slot 만 deselect (다른 도시 유지).
  // mainCity auto-swap 은 (1) 첫 zone 선택 (= 다른 도시 zone 없음) 시에만 발동.
  // 두 번째 도시 zone 선택 시 swap 안 함 — 첫 도시 = 입국 hub 로 유지.
  function handlePickZone(zoneCityKey: string, zoneKey: string) {
    setRecommendedZones(prev => {
      const next = { ...prev };
      if (zoneKey) {
        next[zoneCityKey] = zoneKey;
      } else {
        delete next[zoneCityKey];
      }
      return next;
    });
    if (!zoneKey) return; // deselect — swap 안 함
    if (zoneCityKey === mainCityKey) return; // already main — no swap
    // 다른 도시 zone 도 이미 선택된 상태면 swap 안 함 — 사용자가 의도적으로 두
    // 도시 모두 골랐을 가능성 높음. main = entry/airport 도시 유지.
    const hasOtherCityZone = Object.entries(recommendedZones)
      .some(([ck, zk]) => ck !== zoneCityKey && !!zk);
    if (hasOtherCityZone) return;
    const idx = extraCities.findIndex(name => cityNameToZoneKey(name) === zoneCityKey);
    if (idx === -1) return; // 일치 도시 없음 (예외 가드)
    const newMainCityName = extraCities[idx];
    const oldMainCityName = mainCity;
    setMainCity(newMainCityName);
    setMainCityKey(zoneCityKey);
    setExtraCities(prev => {
      const next = [...prev];
      next[idx] = oldMainCityName;
      return next;
    });
  }

  function isCitySelected(cityName: string) {
    return mainCity === cityName || extraCities.includes(cityName);
  }

  function toggleDiet(key: string) {
    haptic('select');
    setDietPrefs(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }

  function toggleDietaryRestriction(key: string) {
    haptic('select');
    setDietaryRestrictionsTouched(true);
    const next = key === 'None' ? []
      : dietaryRestrictions.includes(key) ? dietaryRestrictions.filter(k => k !== key)
      : [...dietaryRestrictions.filter(k => k !== 'None'), key];
    setDietaryRestrictions(next);
    // 이미 고른 음식이 새 식이 조건과 부딪히면 뺀다 — 꺼진 단추만 남고 값은 그대로 보내지던 문제(2026-12-23).
    //   취향 칸에는 식이 제한을 남기지 않는다 — "없음"을 고르면 어디에도 안 남아야 한다.
    setDietPrefs(prev => foodStylesForDiet(prev.filter(k => !safetyDietName(k)), next));
    setBucketDishes(prev => dishesForDiet(prev, next));
    // 식이 조건을 다 지우면 동의도 거둔다 — 다시 고르면 새로 동의받는다(처리방침 2026-11-21).
    if (next.length === 0) setDietaryConsentAt(null);
  }

  async function handleGenerate() {
    // 2026-08-24: revalidate right before the request leaves the browser —
    // don't trust that unlockedStep gating alone kept the answers valid (the
    // user can always edit an earlier step back to empty and hit this button
    // from a stale render). No fallback here: a missing destination/dates/
    // airport must send the user back to fix it, never a fabricated '-'/TBD/
    // 'Seoul' default becoming part of the request.
    if (!canGoStep0) { goToStep(0); return; }
    if (!canGoStep1) { goToStep(1); return; }
    if (!canGoStep2) { goToStep(2); return; }
    if (!canGoStep3) { goToStep(3); return; }
    haptic('select');
    setErrorMsg('');
    // Ask for notification permission at submit time — generation runs 30-90s
    // and users often switch tabs. Permission is fire-and-forget; if denied
    // or unsupported the rest of the flow is unaffected.
    void requestNotifyPermission();
    try { if (mainCity) localStorage.setItem('cocotrip_last_region', mainCity); } catch { /* silent */ }
    // startDate/endDate both inclusive (endDate = last travel day, not the day
    // after) — same convention as src/components/charter/Step5DateOptions.tsx.
    const sd = startDate;
    const ed = endDate;

    try {
      const totalLuggage = luggageSmall + luggageMedium + luggageLarge;
      // 2026-05-03: 사용자가 호텔 안 정하고 zone만 골랐을 때, zone의 anchorAddress
      // (대표 주소)를 백엔드에 같이 전달 → RouteAgent가 공항↔zone 단계별 환승
      // 경로 계산 가능. hotel_address는 그대로 빈 문자열 유지 (Firestore 저장 시
      // "호텔 안 정함" 의미).
      // 2026-05-10 다도시 plan UX: zone 이 mainCity 가 아닌 도시 (e.g. 부산) 에서
      // 선택될 수 있으므로 mainCityKey 한정 lookup → 글로벌 reverse lookup 으로 변경.
      // handlePickZone 의 mainCity auto-swap 이 한 frame 늦게 commit 되는 경우도
      // safe (zoneData 전체에서 zone key unique).
      //
      // 2026-05-11 (B-2 fix): Record 에서 mainCity zone 우선, 없으면 첫 키 zone.
      // RouteAgent 의 공항→hotel 경로는 entry city (mainCity) zone 기반.
      const mainCityZone = recommendedZones[mainCityKey] || '';
      const firstAvailableZone = mainCityZone || Object.values(recommendedZones).find(z => !!z) || '';
      // 2026-05-13 PR #393 후속: getZoneByKey 가 zoneData heavy arrays 를 참조 →
      // submit 시점에 dynamic import. handleGenerate 가 async 라 자연스럽게 await.
      let zoneAnchor: string | undefined = undefined;
      if (!hotelAddress && firstAvailableZone) {
        const { getZoneByKey } = await import('./zoneData');
        zoneAnchor = getZoneByKey(firstAvailableZone)?.zone.anchorAddress;
      }
      // 2026-05-10 B10-1/B10-2: 다도시 시 entry city 의 호텔 = hotel_address (RouteAgent
      // 가 entry 공항 → 첫 호텔 경로 계산). hotelByCity Record 도 같이 forward
      // (buildPrompt.js 가 day 별 prompt 에 도시별 호텔 inject).
      const effectiveHotelAddress = isMultiCity
        ? (hotelByCity[mainCityKey] || hotelAddress)
        : hotelAddress;
      const res = await onSubmit({
        startDate: sd, endDate: ed,
        regions: allCities,
        // 2026-08-24 (planner-trust-course): stable key for the primary city —
        // backend resolves exact-city context/validation from this, not by
        // re-parsing the localized `regions` display text.
        cityKey: mainCityKey || undefined,
        // 2026-08-24 (planner-intent-v1): ordered stable keys for every
        // selected city, not just the primary — plannerIntent.ts's cityKeys
        // reads this directly instead of re-deriving order from `regions`.
        cityKeys: cityKeys.length ? cityKeys : undefined,
        categories: selectedActivities, transport: 'staria', pax, durationDays,
        freeText: freeText || '',
        arrival_airport: arrivalTerminal,
        departure_airport: departureAirport,
        hotel_address: effectiveHotelAddress,
        // 2026-05-21 (P134 분기 #1 fix, R-P133): buildPrompt 가 reservation_status 사용하는데
        // frontend payload 미전달이던 회귀. nothing/flight/flight_hotel/all_done 4 종 forward.
        ...(reservationStatus ? { reservation_status: reservationStatus } : {}),
        // 다도시 시 추가 컨텍스트 — backend buildPrompt.js 가 도시별 prompt inject.
        // 2026-05-21 (P134 Layer 1): 빈 객체도 전달. 운영자 의도 — 호텔 입력 옵셔널.
        // 호텔 없는 도시는 backend buildPrompt 가 zone 중심 bookend 분기 (Layer 2,
        // buildPrompt.js #10 호텔 미입력 도시 섹션). P122/P123 silent placeholder 차단.
        ...(isMultiCity ? { hotelByCity: hotelByCity ?? {} } : {}),
        ...(isMultiCity ? { entry_city: mainCityKey } : {}),
        // 2026-05-21 (P125): 사용자가 명시적으로 입국/출국 도시 클릭 cycle 로 지정한 경우만
        // forward. 미입력 시 backend buildPrompt MULTI-CITY HANDLING 의 city ordering rule
        // (arrival_airport → 첫 도시) 폴백.
        ...(arrivalCityKey ? { arrival_city: arrivalCityKey } : {}),
        ...(departureCityKey ? { departure_city: departureCityKey } : {}),
        mobility,
        uid: user?.uid || null,
        wantAccom: wantAccom || undefined,
        accomBudget: wantAccom ? accomBudget : undefined,
        dietPrefs: dietPrefs.length > 0 ? dietPrefs : undefined,
        dietaryRestrictions: dietaryRestrictions.length > 0 ? dietaryRestrictions : undefined,
        // 2026-11-21: 따로 동의한 시각 — 식이 조건이 있을 때만(위 canGoStep2 가 동의 없이는 여기 못 오게 막는다).
        dietaryConsentAt: dietaryRestrictions.length > 0 && dietaryConsentAt ? dietaryConsentAt : undefined,
        priceRange: priceRange !== 'Any' ? priceRange : undefined,
        spiceLevel: spiceLevel !== 'medium' ? spiceLevel : undefined,
        bucketDishes: bucketDishes.length > 0 ? bucketDishes : undefined,
        mustVisitPlaces: mustVisitPlaces.length > 0 ? mustVisitPlaces : undefined,
        tourPace: tourPace !== 'full' ? tourPace : undefined,
        // UIUX P3: 동행 유형 — 미선택('')이면 필드 자체 미전송 = 기존 동작 그대로.
        companions: companions || undefined,
        // New: airport-transport context (all optional)
        arrival_time: arrivalTime || undefined,
        departure_time: departureTime || undefined,
        // P239 (2026-05-27): 투어 시작 시간 — 운영자 architectural fix.
        // arrival_time 무관하게 Day1 stops 시작 시각을 고정 (default 09:00).
        // 새벽 도착 시 호텔 transit 만 + tourStartTime 부터 stops 작성.
        // root cause level 해결: P159 / P136 / B-13. snake_case → backend 가 camelCase 변환 처리.
        tour_start_time: tourStartTime || '09:00',
        // #tour-end (2026-06-05): 투어 종료 시각 cap — 모든 day 관광 stop 을 이 시각 이후 trim.
        // snake_case → backend requestShaper 가 camelCase(tourEndTime) 변환 처리. default 21:00.
        tour_end_time: tourEndTime || '21:00',
        luggage: totalLuggage > 0 ? { small: luggageSmall, medium: luggageMedium, large: luggageLarge } : undefined,
        // Sprint 2 #5: zone hint when no hotel typed (string key like 'myeongdong').
        // 2026-05-11 (B-2): 단도시 또는 mainCity zone (= entry city) 우선. backend
        // RouteAgent + LODGING ZONE PREFERENCE prompt 는 단일 zone 기준 작동.
        recommended_zone: !hotelAddress && firstAvailableZone ? firstAvailableZone : undefined,
        // 2026-05-11 (B-2): 다도시 시 도시별 zone Record. backend buildPrompt MULTI-CITY
        // HANDLING 섹션이 도시별 prompt 분기 inject. 단도시 plan 도 동일 형식 전달.
        recommended_zones: !hotelAddress && Object.keys(recommendedZones).length > 0
          ? recommendedZones
          : undefined,
        // 2026-05-03: zone의 대표 주소 (RouteAgent가 공항↔zone 환승 경로 계산용).
        recommended_zone_address: zoneAnchor,
      } as PlannerFormValues);

      if (res && !res.ok) {
        const data = res.data || {};
        // 2026-07-17: 실패 문구 4언어 — i18n planner.errors.* 가 이미 4언어인데
        // 여기만 영어 하드코딩이었음. code 매칭 우선, 없으면 서버 error, 최후 영어 폴백.
        const genErrors = (t.planner as unknown as { errors?: Record<string, string> }).errors || {};
        if (data.code === 'GEMINI_TIMEOUT') {
          setErrorMsg(genErrors.GEMINI_TIMEOUT || 'Writing your itinerary is taking longer than usual. Please wait a moment and try again.');
        } else {
          setErrorMsg((data.code && genErrors[data.code]) || data.error || genErrors.UNKNOWN_ERROR || 'Something went wrong. Please try again.');
        }
      } else {
        // P316 (2026-05-30): 제출(quick preview 생성) 성공 시점에는 'planner'
        // snapshot 을 지우지 '않는다'. 운영자 신고 — 생성 성공 → 결제 단계
        // (PlanDetailPage / PurchaseSection 의 PayPal) 로 진행하는데, 결제 SDK
        // 로딩 실패 / 광고차단 / 멈춤으로 막힌 뒤 사용자가 새로고침하거나 /planner
        // 로 되돌아오면, 이전엔 여기서 이미 snapshot 을 지워버려 위저드가 빈 1페이지로
        // 초기화 + resume modal 도 안 떴음 (입력 전부 소실).
        //
        // 결제 완료 전까지 plan 은 "끝난" 게 아니므로 snapshot 유지 → 재진입 시
        // resume modal 노출 (생성까지 간 입력은 hasMeaningfulWizardContent 항상 통과).
        // 'planner' 정리는 (a) 사용자 '새로 시작' discard, (b) 24h 만료
        // (loadWizardSnapshot STALE_MS), (c) 결제 완료 후 PlanDetailPage 의
        // clearPlannerWizardSnapshot() 이 담당.
        //
        // paused 는 modal 격리 저장용 임시 키라 성공 시점에 정리해도 무방 (정식
        // 'planner' 만 위 사유로 보존).
        clearWizardSnapshot('planner_paused');
        // PR-D (2026-06-01, flag ON): 생성 성공 → 결제 단계로 진행은 "정상 전이" 가
        // 아니라 "아직 안 끝남". 결제 중단(SDK 멈춤/광고차단/새로고침) 후 /planner
        // 재진입 시 좁힌 트리거가 dirtyExit AND 를 요구하므로, 여기서 'planner' 에
        // dirtyExit 마커를 켜 둔다 → P316 결제-창 retention + resume 노출 보존.
        // (결제 페이지로의 client 전이는 pagehide 를 발생시키지 않아 WizardForm
        //  리스너가 마킹할 기회가 없으므로, 이 시점에 명시적으로 켠다.)
        // 플래그 OFF 에선 dirtyExit 트리거 게이트 자체가 없으므로 이 마킹도 불필요.
        if (RESUME_DIRTY_EXIT_ON) {
          markWizardDirtyExit('planner', true);
        }
      }
    } catch {
      const genErrors = (t.planner as unknown as { errors?: Record<string, string> }).errors || {};
      setErrorMsg(genErrors.NETWORK_ERROR || 'Network error. Please check your connection and try again.');
    }
  }

  // P6: 5-step layout starts with reservation check.
  // 2026-05-05: free-claim funnel(`all_done`) 제거에 따라 isClaimFlow 분기 삭제.
  const c = pickPlannerCopy(language);
  const STEPS = [
    { label: p.resTitle || 'Reservation', icon: <Plane className="w-3.5 h-3.5" /> },
    { label: p.wizardTitle || 'Destinations', icon: <MapPin className="w-3.5 h-3.5" /> },
    { label: p.wizardFoodTitle || 'Food', icon: <UtensilsCrossed className="w-3.5 h-3.5" /> },
    { label: p.planner_step2_date || 'Details', icon: <Calendar className="w-3.5 h-3.5" /> },
    // 2026-08-10 follow-up: was `p.planner_generate_cta` ("Generate AI
    // Itinerary"). This step produces the free day-one preview, not the paid
    // itinerary — the rail names the step, and the step's own card names the
    // action.
    { label: c.wizard.previewStep, icon: <Wand2 className="w-3.5 h-3.5" /> },
  ];

  const progressPercent = Math.round(((step + 1) / STEPS.length) * 100);

  // Build the list of currently-selected city chip keys for P9 dynamic chips.
  const selectedCityKeys: string[] = [];
  if (mainCityKey) selectedCityKeys.push(mainCityKey);
  for (const en of extraCities) {
    const k = CITY_CHIPS.find(c => getCityName(c.key) === en)?.key;
    if (k && !selectedCityKeys.includes(k)) selectedCityKeys.push(k);
  }

  // 2026-08-24: only allow jumping to a step that's <= the current step (back/edit,
  // always allowed) or <= unlockedStep (forward, but only once its prerequisites
  // validate). A blocked click never calls setStep, so it can't fire
  // wizard_step_advanced (that effect only fires when `step` actually changes).
  function goToStep(i: number) {
    if (i > step && i > unlockedStep) return;
    haptic('tap');
    // Keyboard-driven moves hand focus to the new question once it is mounted
    // (StepFocusOnReady below); pointer moves only bring the wizard's top back on
    // screen. Resume jumps call setStep directly and set neither.
    if (i !== step) {
      if (keyboardNavRef.current) focusPendingRef.current = true;
      else revealPendingRef.current = true;
    }
    setStep(i);
  }

  return (
    <>
      {/* 2026-05-09 (B9-35): autosave 복원 모달. snapshot 발견 시에만 표시. */}
      <ResumeWizardModal
        open={resumeOpen}
        summary={buildSnapshotSummary(pendingSnap)}
        onContinue={applyResumeSnapshot}
        onRestart={discardResumeSnapshot}
      />
      <div
        ref={wizardTopRef}
        className="w-full scroll-mt-20"
        onKeyDownCapture={() => { keyboardNavRef.current = true; }}
        onPointerDownCapture={() => { keyboardNavRef.current = false; }}
      >
        {/* Step indicator — Swiss: the progress *is* a rule that fills, and one
            tick per step underneath it. The previous version was a gradient
            capsule with a pill badge; on paper that reads as ornament, and the
            traveller's real question ("how much is left") was the smallest,
            faintest thing in the block. Now the count and the label lead, the
            percentage is a tabular figure, and the rule carries the rest.
            Every tick stays a button — jumping back to a step you already
            answered was possible before and still is. */}
        <div className="mb-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="ec-eyebrow">{formatStepOf(c.wizard.stepOf, step + 1, STEPS.length)}</p>
            <p className="ec-figure text-[13px] text-ec-ink-3">{progressPercent}%</p>
          </div>
          <p className="ec-question mt-1.5">{STEPS[step]?.label}</p>

          <div
            className="ec-steprail mt-3"
            role="progressbar"
            aria-label={c.wizard.progressLabel}
            aria-valuemin={1}
            aria-valuemax={STEPS.length}
            aria-valuenow={step + 1}
          >
            <span className="ec-steprail-fill" style={{ width: `${progressPercent}%` }} />
          </div>

          <ol className="mt-1 flex items-center gap-4 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
            {STEPS.map((s, i) => {
              const done = i < step;
              const current = i === step;
              const reachable = i <= step || i <= unlockedStep;
              // 2026-08-24 (planner-trust-course): the step label span is
              // `hidden sm:inline` on non-current steps at mobile widths, so it
              // can't be the button's only accessible name — a screen reader on
              // a 390px viewport would announce nothing but a bare number.
              // aria-label carries a stable "Step N: Label" name in every
              // state/width; the visible number/check/label stay as-is.
              const stepAriaLabel = (p.wizardStepRailLabel || 'Step {n}: {label}')
                .replace('{n}', String(i + 1)).replace('{label}', s.label);
              return (
                <li key={s.label}>
                  <button
                    type="button"
                    onClick={() => goToStep(i)}
                    disabled={!reachable}
                    aria-disabled={!reachable}
                    aria-current={current ? 'step' : undefined}
                    aria-label={stepAriaLabel}
                    className={`ec-steptick ${done ? 'ec-steptick-done' : ''} ${reachable ? '' : 'opacity-40'}`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : <span className="ec-figure text-[11px]" aria-hidden>{i + 1}</span>}
                    <span className={current ? '' : 'hidden sm:inline'} aria-hidden>{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="max-w-2xl mx-auto">
          {/* #wizard-step-hints (운영자 #3): 스텝별 친절 설명 — 첫 도달 시 1회 + "?" 재보기 (비차단).
              key={step} — 스텝마다 새로 마운트해서 "이 스텝을 봤는가" 를 초기값으로 한 번에 정한다.
              (2026-08-04: 예전엔 effect 로 다시 열어 매 스텝 렌더가 한 번 더 돌고 배너가 깜빡였다.)
              2026-10-07: 스텝 본문(질문·다음 버튼) 뒤로 이동 — 390px 첫 화면에서 입력이 먼저 보이게.
              DOM 순서 = 화면 순서. 실제 안전 안내는 각 스텝 내부에 그대로. */}
          {/* step 전환 = key 가 바뀌면 그 커밋에서 즉시 교체. 진입 슬라이드는 CSS 애니메이션.
              2026-11-24: 첫 step(예약 현황)만 바로 import — lazy 로 되돌리지 말 것(첫 그리기 64px 밀림, 위 import 주석).
              2026-05-13 PR #393 후속: 나머지 step 컴포넌트는 React.lazy. 한 번에 한
              step 만 마운트 → 다음 step 으로 이동 시점에 dynamic fetch. Suspense
              fallback 은 step 컨테이너 최소 높이 유지하는 spinner — layout shift
              방지. fetch 가 통상 < 100ms (preload + prefetch 가능) 이므로 UX 영향
              미미하나, 첫 진입 시 main planner chunk 가 가장 작아짐. */}
          {/* 🔴 여기에 framer-motion `AnimatePresence mode="wait"` 를 다시 넣지 말 것 (2026-08-02).
              mode="wait" 는 "이전 step 의 exit 애니메이션이 끝나야" 다음 step 을 mount 한다.
              그 완료 신호는 requestAnimationFrame 으로만 온다. 탭이 백그라운드/비가시 상태면
              브라우저가 rAF 를 아예 안 돌린다 → exit 이 영원히 안 끝남 → step 값은 바뀌었는데
              화면은 이전 step 그대로 멈춘다. 에러도 안 난다.
              (같은 원인의 라우트 전환 사고: PR #1198, src/components/RouteTransition.tsx)
              원칙: **어느 step 이 보이는지가 애니메이션 완료에 의존하면 안 된다.**
              회귀 잠금: tests/unit/wizard-step-transition.component.test.tsx */}
          <div className="wizard-step-viewport">
            <div
              key={`step-${step}`}
              ref={stepBodyRef}
              className={shownStep.animate ? 'wizard-step-enter' : undefined}
            >
              <Suspense fallback={
                <div className="min-h-[320px] flex items-center justify-center">
                  <div className="h-7 w-7 animate-spin rounded-full border-2 border-ec-line border-t-ec-brand" />
                </div>
              }>
              {/* Step 0: reservation status (P6) */}
              {step === 0 && (
                <WizardStep0Reservation
                  p={p} isMobile={isMobile}
                  status={reservationStatus} setStatus={setReservationStatus}
                  arrivalAirport={arrivalTerminal} setArrivalAirport={setArrivalTerminal}
                  arrivalTime={arrivalTime} setArrivalTime={setArrivalTime}
                  hotelAddress={hotelAddress} setHotelAddress={setHotelAddress}
                  // 2026-08-24 (planner-trust-course): pass the raw key through — an
                  // empty mainCityKey (city not chosen yet, this step runs first)
                  // must show the global airport list, never a silent Seoul narrow.
                  mainCityKey={mainCityKey}
                  onNext={() => goToStep(1)}
                />
              )}
              {/* Step 1: destinations. P161: arrival/departure marking props 제거 (4페이지로 이전). */}
              {step === 1 && (
                <WizardStep0Destination
                  p={p} isMobile={isMobile}
                  mainCity={mainCity} mainCityKey={mainCityKey}
                  extraCities={extraCities}
                  selectedCityKeys={selectedCityKeys}
                  selectedActivities={selectedActivities} freeText={freeText}
                  setMainCity={setMainCity} setMainCityKey={setMainCityKey}
                  setExtraCities={setExtraCities} setSelectedActivities={setSelectedActivities} setFreeText={setFreeText}
                  allCities={allCities} canGoStep1={canGoStep1}
                  getCityName={getCityName} toggleActivity={toggleActivity}
                  toggleCity={toggleCity} isCitySelected={isCitySelected}
                  onPrev={() => goToStep(0)} onNext={() => goToStep(2)}
                  dateRange={dateRange} setDateRange={setDateRange}
                  pricingNote={pricingNote} onPricingNoteHosted={onPricingNoteHosted}
                  linkPlaces={{ language, diets: [...dietPrefs, ...dietaryRestrictions], value: mustVisitPlaces, onChange: setMustVisitPlaces }}
                />
              )}
              {step === 2 && (
                <WizardStep1Food
                  p={p} isMobile={isMobile}
                  dietPrefs={dietPrefs} dietaryRestrictions={dietaryRestrictions} priceRange={priceRange}
                  spiceLevel={spiceLevel} bucketDishes={bucketDishes}
                  toggleDiet={toggleDiet} toggleDietaryRestriction={toggleDietaryRestriction} setPriceRange={setPriceRange}
                  setSpiceLevel={setSpiceLevel}
                  toggleBucketDish={(k: string) => setBucketDishes(prev => prev.includes(k) ? prev.filter(d => d !== k) : [...prev, k])}
                  dietaryConsent={!!dietaryConsentAt}
                  setDietaryConsent={(agreed: boolean) => setDietaryConsentAt(agreed ? new Date().toISOString() : null)}
                  onPrev={() => goToStep(1)} onNext={() => goToStep(3)}
                />
              )}
              {step === 3 && (
                <WizardStep2Details
                  p={p} isMobile={isMobile} calendarLocale={calendarLocale}
                  dateRange={dateRange} setDateRange={setDateRange} nights={nights}
                  paxInput={paxInput} setPaxInput={setPaxInput} pax={pax}
                  mainCity={mainCity} airportOptions={airportOptions}
                  arrivalTerminal={arrivalTerminal} setArrivalTerminal={setArrivalTerminal}
                  departureTerminal={departureTerminal} setDepartureTerminal={setDepartureTerminal}
                  hotelAddress={hotelAddress} setHotelAddress={setHotelAddress}
                  arrivalTime={arrivalTime} setArrivalTime={setArrivalTime}
                  departureTime={departureTime} setDepartureTime={setDepartureTime}
                  /* P239 (2026-05-27): tourStartTime — 새벽 도착 architectural fix */
                  tourStartTime={tourStartTime} setTourStartTime={setTourStartTime}
                  /* #tour-end (2026-06-05): tourEndTime — 매일 관광 종료 cap */
                  tourEndTime={tourEndTime} setTourEndTime={setTourEndTime}
                  luggageSmall={luggageSmall} setLuggageSmall={setLuggageSmall}
                  luggageMedium={luggageMedium} setLuggageMedium={setLuggageMedium}
                  luggageLarge={luggageLarge} setLuggageLarge={setLuggageLarge}
                  wantAccom={wantAccom} setWantAccom={setWantAccom}
                  accomBudget={accomBudget} setAccomBudget={setAccomBudget}
                  tourPace={tourPace} setTourPace={setTourPace}
                  companions={companions} setCompanions={setCompanions}
                  recommendedZones={recommendedZones}
                  cityKeys={cityKeys}
                  onPickZone={handlePickZone}
                  isMultiCity={isMultiCity}
                  mainCityKey={mainCityKey}
                  onEntryCityChange={handleEntryCityChange}
                  hotelByCity={hotelByCity}
                  setHotelByCity={setHotelByCity}
                  canGoStep3={canGoStep3}
                  onPrev={() => goToStep(2)} onNext={() => goToStep(4)}
                  onEditStep0={() => goToStep(0)}
                  reservationStatus={reservationStatus}
                  airportTouchedInStep3={airportTouchedInStep3}
                  setAirportTouchedInStep3={setAirportTouchedInStep3}
                  /* P161 (2026-05-23): 입국/출국 cycle 마킹 4페이지로 이전 */
                  allCities={allCities}
                  selectedCityKeys={selectedCityKeys}
                  arrivalCityKey={arrivalCityKey} departureCityKey={departureCityKey}
                  setArrivalCityKey={setArrivalCityKey} setDepartureCityKey={setDepartureCityKey}
                />
              )}
              {step === 4 && (
                <WizardStep3Review
                  p={p}
                  language={language}
                  reservationStatus={reservationStatus}
                  arrivalTerminal={arrivalTerminal} arrivalTime={arrivalTime}
                  allCities={allCities} cityKeys={cityKeys}
                  arrivalCityKey={arrivalCityKey} departureCityKey={departureCityKey}
                  selectedActivities={selectedActivities} freeText={freeText}
                  mustVisitPlaces={mustVisitPlaces}
                  dietPrefs={dietPrefs}
                  dietaryRestrictions={dietaryRestrictions}
                  dietaryRestrictionsTouched={dietaryRestrictionsTouched}
                  priceRange={priceRange} spiceLevel={spiceLevel} bucketDishes={bucketDishes}
                  startDate={startDate} endDate={endDate} pax={pax}
                  departureTerminal={departureTerminal} departureTime={departureTime}
                  hotelAddress={hotelAddress}
                  // 2026-05-21 (P134 분기 #34/#35 fix): 다도시 + 호텔 anchor 미리보기 props
                  mainCityKey={mainCityKey}
                  hotelByCity={hotelByCity}
                  recommendedZones={recommendedZones}
                  isMultiCity={isMultiCity}
                  tourPace={tourPace} tourStartTime={tourStartTime} tourEndTime={tourEndTime}
                  companions={companions}
                  luggageSmall={luggageSmall} luggageMedium={luggageMedium} luggageLarge={luggageLarge}
                  wantAccom={wantAccom} accomBudget={accomBudget}
                  isLoading={isLoading} errorMsg={errorMsg}
                  onEditStep={(s) => goToStep(s)} onGenerate={handleGenerate}
                />
              )}
              <StepFocusOnReady pendingRef={focusPendingRef} bodyRef={stepBodyRef} revealRef={revealPendingRef} topRef={wizardTopRef} />
              </Suspense>
            </div>
          </div>

          <div className="wizard-step-hint-slot mt-4">
            <WizardStepHint key={step} step={step} />
          </div>

          {/* 하단 신뢰 4항목 (가이드 P3) — 정적, 제품 실약속(빠른설정·안전취향·4언어·편집가능). 없는 지표/리뷰수 금지.
              2026-08-10: 보라 테두리 배지 4개 → 한 줄 하이라인 목록. 같은 문구, 같은 순서.
              네 개의 동일한 카드는 정보를 더 주지 않으면서 위저드의 마지막 시선을 가져간다. */}
          <ul className="wizard-trust-list mt-6 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-ec-line pt-3">
            {[p.trustFastSetup, p.trustSafePrefs, p.trustMultilingual, p.trustEditable].map((label) => (
              <li key={label} className="ec-body-sm text-ec-ink-3">{label}</li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
