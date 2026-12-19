// Step 2: travel dates, pax, airport, hotel address, arrival/departure time, luggage, accom opt-in.
// 2026-05-10 ZoneRecommender React.lazy: hotel 미입력 시점에만 노출 → 진입 즉시
// fetch (작은 skeleton fallback). Main bundle 에서 ZoneRecommender 코드 분리.
import { useRef, useState, lazy, Suspense, type CSSProperties } from 'react';
import { Plane, Briefcase, Minus, Plus, Pencil, PlaneLanding, PlaneTakeoff } from 'lucide-react';
import { WizardNav } from './WizardNav';
import { WizardMissingSummary } from './WizardMissing';
import { revealFirstMissing, type MissingField } from './missingFields';
import { DayPicker } from 'react-day-picker';
import type { DateRange } from 'react-day-picker';
import type { Locale } from 'date-fns';
import type { AirportOption } from './data';
import type { WizardDict } from './types';
import { MobileSelectDrawer } from '@/components/MobileSelectDrawer';
import { useLanguage } from '@/hooks/useLanguage';
// P142 (2026-05-22): 출국 공항 옵션 빌더 — 다도시 union dedup.
import { getDepartureAirportOptions } from './helpers';
// 2026-05-13 PR #393 후속: light helper 만 import (zone arrays 는 ZoneRecommender
// lazy chunk 가 fetch — 본 컴포넌트는 도시 라벨만 필요).
import { CITY_NAME_BY_KEY } from './zoneHelpers';
import { calcVehicleCount } from '@/lib/luggageVehicle';
import { HotelSuggestInput } from './HotelSuggestInput';
import { formatDateOnly, kstTodayISO, kstTomorrowLocalDate } from './dateOnly';
import { customerThemeClass } from '@/lib/customerNight';

/** The select drawer is drawn on <body>, outside the page's theme scope, so it carries the route's scope itself. */
const drawerTheme = () => customerThemeClass(window.location.pathname) || 'ec-night';

const ZoneRecommender = lazy(() =>
  import('./ZoneRecommender').then(m => ({ default: m.ZoneRecommender })),
);

interface Step2Props {
  p: WizardDict;
  isMobile: boolean;
  calendarLocale: Locale;
  dateRange: DateRange | undefined;
  setDateRange: (r: DateRange | undefined) => void;
  nights: number;
  paxInput: string;
  setPaxInput: (v: string) => void;
  /** 부모가 이미 파싱한 인원 수. 여기서 다시 파싱하면 규칙이 두 벌이 되어 어긋난다
   *  (부모: `parseInt(paxInput) || 2`, 그 값이 곧 canGoStep3 의 판정 근거다). */
  pax: number;
  mainCity: string;
  airportOptions: AirportOption[];
  arrivalTerminal: string;
  setArrivalTerminal: (v: string) => void;
  /** P142 (2026-05-22): 출국 공항. 빈 문자열 = arrivalTerminal 폴백 (UI 에서 chip
   *  "같은 공항 / Same as arrival" 표시). 사용자가 명시적으로 다른 공항 선택 가능. */
  departureTerminal: string;
  setDepartureTerminal: (v: string) => void;
  hotelAddress: string;
  setHotelAddress: (v: string) => void;
  arrivalTime: string;
  setArrivalTime: (v: string) => void;
  departureTime: string;
  setDepartureTime: (v: string) => void;
  /** P239 (2026-05-27): 투어 시작 시간 — 새벽 도착 시 호텔 transit 만 / 다음 stops 는
   *  tourStartTime 부터. arrival_time 무관하게 Day1 stops 시작 시각을 고정.
   *  default '09:00'. 운영자 의도: 새벽 01:30 도착해도 호텔만 가고 09:00 부터 투어 시작.
   *  root cause level 해결: P159 새벽 stops / P136 RouteAgent 24h wrap / B-13 false positive. */
  tourStartTime: string;
  setTourStartTime: (v: string) => void;
  /** #tour-end (2026-06-05): 투어 종료 시각 cap. default '21:00'. 모든 day 의 관광 stop 을
   *  이 시각 이후 trim → 사용자가 원하는 시간에 일정 종료 (호텔 복귀·휴식). */
  tourEndTime: string;
  setTourEndTime: (v: string) => void;
  luggageSmall: number;
  setLuggageSmall: (v: number) => void;
  luggageMedium: number;
  setLuggageMedium: (v: number) => void;
  luggageLarge: number;
  setLuggageLarge: (v: number) => void;
  wantAccom: boolean;
  setWantAccom: (v: boolean) => void;
  accomBudget: string;
  setAccomBudget: (v: string) => void;
  // P7 (2026-04-24): daily tour pace — controls Gemini's hours-per-day budget.
  tourPace: TourPace;
  setTourPace: (v: TourPace) => void;
  // UIUX P3 (2026-07-13, 운영자 승인): 동행 유형 — 선택형(강제 X), 재탭 시 해제.
  companions: '' | 'solo' | 'couple' | 'family' | 'friends';
  setCompanions: (v: '' | 'solo' | 'couple' | 'family' | 'friends') => void;
  // Sprint 2 #5: recommended zone (when hotel undecided) + city key for picker scoping.
  // 2026-05-10 다도시 plan UX fix: cityKeys (모든 selected cities). zone 선택 시 cityKey
  // 도 같이 받아 부모가 mainCity auto-swap. mainCityKey 는 cityKeys[0] 로 대체됨.
  // 2026-05-11 (B-2 fix): recommendedZone: string → recommendedZones: Record<city,zone>.
  // 다도시 plan 에서 두 도시 zone 동시 선택 가능. onPickZone 시그니처도 (cityKey, zoneKey).
  recommendedZones: Record<string, string>;
  cityKeys: string[];
  onPickZone: (cityKey: string, zoneKey: string) => void;
  // 2026-05-10 B10-1/B10-2: 다도시 입국 도시 명시 + 도시별 호텔 input.
  isMultiCity: boolean;
  mainCityKey: string;
  onEntryCityChange: (cityKey: string) => void;
  hotelByCity: Record<string, string>;
  setHotelByCity: (v: Record<string, string>) => void;
  canGoStep3: boolean;
  onPrev: () => void;
  onNext: () => void;
  /** P0 dedup: Step0(Reservation)에서 항공편을 이미 입력했으면 입력칸 대신
   *  칩으로 보여주고 이 콜백으로 Step0으로 점프해 수정하게 함.
   *  미지정 시 기존 동작 유지 (입력칸 항상 노출). */
  onEditStep0?: () => void;
  /** 2026-05-03 fix: Step 3에서 공항을 직접 편집 중이면 "from Step 1" chip으로
   *  swap하면 안 됨 (한 글자 칠 때마다 input이 chip으로 바뀌어 입력 불가 + Edit
   *  버튼이 Step 0으로 보내버리는 버그). reservationStatus + 사용자가 Step 3에서
   *  실제로 만진 적 있는지 (touched) 두 가지를 합쳐서 판정.
   *  2026-05-07: 4 옵션 복구 — 'nothing' | 'flight' | 'flight_hotel' | 'all_done'. */
  reservationStatus?: 'nothing' | 'flight' | 'flight_hotel' | 'all_done' | null;
  airportTouchedInStep3: boolean;
  setAirportTouchedInStep3: (v: boolean) => void;
  /** P161 (2026-05-23): 입국/출국 cycle 마킹 UI 가 2페이지 (Destinations) 에서 4페이지로
   *  이전. 도시 chips 더블클릭 cycle (선택 → 입국 → 출국 → 해제) + route 표시 통합. */
  allCities: string[];
  selectedCityKeys: string[];
  arrivalCityKey: string;
  departureCityKey: string;
  setArrivalCityKey: (v: string) => void;
  setDepartureCityKey: (v: string) => void;
}

export type TourPace = 'half' | 'short' | 'full' | 'action';
const TOUR_PACE_KEYS: TourPace[] = ['half', 'short', 'full', 'action'];
// Authoritative hours mapping lives in api/_food_helper.js (_PACE_HOURS).
// UI shows hours via the sub-label fallback below.
// 2026-04-28: zone-aware 설명 추가. 사용자 신고: "하루에 3군데씩 서울구를 옮겨다니면 너무 힘들다".
// Backend pace 매핑: half/short → relaxed (단일 zone), full → standard (2 zones), action → packed (free).
const TOUR_PACE_FALLBACK: Record<TourPace, { label: string; sub: string }> = {
  half:   { label: 'Half-day',    sub: '4h · 1-2 stops · 한 동네 집중' },
  short:  { label: 'Short tour',  sub: '6h · 3-4 stops · 한 구역 위주' },
  full:   { label: 'Full day',    sub: '8h · 5-6 stops · 인접 2구역 (표준)' },
  action: { label: 'Action-pack', sub: '10h+ · 7+ stops · 자유 이동' },
};

// Korea Editorial Concierge 재도색: react-day-picker 의 CSS 커스텀 프로퍼티를 ec- 토큰에
// 연결한다. 과거 dark 테마(index.css `.cocotrip-rdp`, !important 로 색을 고정)는 더 이상
// 참조하지 않음 — 선택/구간/비활성 로직은 라이브러리 것 그대로, 값만 재배선한 것이 이 상수다.
// today 는 이 화면에서 항상 disabled(내일부터만 선택 가능)이므로 today 전용 강조색도
// 함께 지운다 — 안 지우면 "선택 불가한 오늘"이 브랜드색으로 튀어 보인다.
const RDP_STYLE_VARS = {
  '--rdp-accent-color': 'var(--ec-brand)',
  '--rdp-accent-background-color': 'var(--ec-brand-wash)',
  '--rdp-range_start-background': 'var(--ec-brand-wash)',
  '--rdp-range_end-background': 'var(--ec-brand-wash)',
  // 시작/끝 날짜는 --rdp-accent-color(=ec-brand) 로 채워진다 — 기본 white 글자는
  // 밝은 brand 위에서 대비가 안 나오므로 primary 버튼과 같은 전경색 쌍을 쓴다.
  '--rdp-range_start-color': 'var(--ec-button-primary-fg)',
  '--rdp-range_end-color': 'var(--ec-button-primary-fg)',
  '--rdp-today-color': 'var(--ec-text-faint)',
  '--rdp-selected-border': '0',
  '--rdp-disabled-opacity': '1',
  '--rdp-day-height': '44px',
  '--rdp-day-width': '44px',
  '--rdp-day_button-height': '44px',
  '--rdp-day_button-width': '44px',
  '--rdp-nav_button-height': '44px',
  '--rdp-nav_button-width': '44px',
} as CSSProperties;

function LuggageCounter({ label, sub, value, setValue, maxReached }: { label: string; sub: string; value: number; setValue: (v: number) => void; maxReached?: boolean }) {
  const { t } = useLanguage();
  const plusDisabled = maxReached && value > 0 ? true : maxReached;
  return (
    <div className="ec-panel-quiet flex items-center justify-between">
      <div>
        <p className="text-[13px] font-semibold text-ec-ink">{label}</p>
        <p className="text-[11px] text-ec-ink-3">{sub}</p>
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => setValue(Math.max(0, value - 1))}
          className="w-11 h-11 rounded-full border border-ec-line hover:border-ec-line-3 flex items-center justify-center text-ec-ink-2 disabled:opacity-30 transition-colors"
          disabled={value === 0} aria-label={t.a11y?.decrease || 'Decrease'}>
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="w-6 text-center ec-figure text-sm">{value}</span>
        <button type="button" onClick={() => setValue(value + 1)}
          className="w-11 h-11 rounded-full bg-ec-brand-wash hover:bg-ec-brand text-ec-brand hover:text-ec-on-brand flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          disabled={plusDisabled} aria-label={t.a11y?.increase || 'Increase'}>
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function WizardStep2Details(props: Step2Props) {
  const {
    p, isMobile, calendarLocale, dateRange, setDateRange, nights,
    paxInput, setPaxInput, pax, mainCity, airportOptions,
    arrivalTerminal, setArrivalTerminal,
    departureTerminal, setDepartureTerminal,
    hotelAddress, setHotelAddress,
    arrivalTime, setArrivalTime, departureTime, setDepartureTime,
    tourStartTime, setTourStartTime,
    tourEndTime, setTourEndTime,
    luggageSmall, setLuggageSmall, luggageMedium, setLuggageMedium, luggageLarge, setLuggageLarge,
    wantAccom, setWantAccom, accomBudget, setAccomBudget,
    tourPace, setTourPace, companions, setCompanions,
    recommendedZones, cityKeys, onPickZone,
    isMultiCity, mainCityKey, onEntryCityChange, hotelByCity, setHotelByCity,
    canGoStep3, onPrev, onNext, onEditStep0,
    reservationStatus,
    airportTouchedInStep3, setAirportTouchedInStep3,
    allCities, selectedCityKeys,
    arrivalCityKey, departureCityKey, setArrivalCityKey, setDepartureCityKey,
  } = props;
  const { language } = useLanguage();
  const lang = (language as 'ko' | 'en' | 'ja' | 'zh') || 'en';

  // 2026-05-03 fix (사용자 신고): Step 3에서 공항 직접 입력하면 한 글자 칠
  // 때마다 input이 "from Step 1" chip으로 swap → 입력 끊김 + Edit 버튼이 Step 0으로
  // 점프시켜 사용자가 "지우면 뒤로 가져" 라고 신고. 진짜로 Step 0에서 입력한
  // 경우(=reservationStatus가 flight + 사용자가 Step 3에서 만진 적 없음)에만
  // chip 모드로 표시.
  // 2026-05-05: 호텔 chip 분기 제거 — Step 0에서 호텔을 묻지 않으므로 항상 input 노출.
  // 2026-05-21 (P134 분기 #22 fix): flight_hotel 도 chip 분기 발동. 이전엔 'flight' only →
  // flight_hotel 사용자는 Step0 에서 항공편 입력했어도 Step3 에서 input 재노출 (P0 dedup 의도 위반).
  const flightInfoFromStep0 =
    !!onEditStep0
    && (reservationStatus === 'flight' || reservationStatus === 'flight_hotel')
    && !!arrivalTerminal
    && !airportTouchedInStep3;

  // 수화물 합계 — B9-32 (2026-05-09): cap 의미 분리. 차터 wizard PR #321 패턴과 동일.
  //   luggageHardCap (>=99) — 사실상 무제한 (실질 입력 차단 안 닿음).
  //   luggageOver7 (>=8) — amber 정보성 안내 트리거 (입력 차단 X). 큰 짐 많은 6명 가족
  //   같은 사용자가 8개 이상 적어도 막히지 않도록. 8+ 시 차량 N대 (스타리아 추천) 안내.
  //   B-5/B-8 (2026-05-10 prod 검증): 1-7개=1대, 8+=2대, 14+=3대, +6/대 선형 룰.
  //   "봉고차" 라벨 금지 (외국인 픽업 부적절) → "스타리아 N대" 사용.
  const luggageTotal = luggageSmall + luggageMedium + luggageLarge;
  const luggageHardCap = luggageTotal >= 99;
  const vehicleCount = calcVehicleCount(luggageTotal);
  const luggageOver7 = vehicleCount >= 2; // 8개 이상 → 2대 이상 권장 시 amber 노출

  // 입력 가드: 사용자가 Next를 눌러야 오류 표시
  const [showErrors, setShowErrors] = useState(false);
  const dateOk = !!(dateRange?.from && dateRange?.to);
  // 2026-08-24 (planner-trust-course): same KST "must start tomorrow or later"
  // rule as wizardGate/computeWizardGate — catches a start date that was set
  // programmatically (resume/revision restore) rather than through this
  // calendar's own (now KST-aware) `disabled` days, and shows why instead of
  // leaving the traveler stuck on a Next button with no explanation.
  const dateKstOk = !dateRange?.from || formatDateOnly(dateRange.from) > kstTodayISO();
  const airportOk = !!arrivalTerminal || flightInfoFromStep0;
  // canGoStep3 의 세 조건 중 인원만 화면에 표시가 없었다 — 음수를 넣으면 아무 문구 없이
  // Next 만 죽었다(2026-08-18).
  const paxOk = pax >= 1;

  // 이 화면은 날짜·인원·공항·호텔·짐·시각이 세로로 늘어서 길다. 아래쪽 Next 를 누른
  // 사람에게 위쪽에 켜진 빨간 문구는 보이지 않으므로, 첫 빈 칸으로 데려간다.
  const dateRef = useRef<HTMLDivElement | null>(null);
  const paxRef = useRef<HTMLDivElement | null>(null);
  const airportRef = useRef<HTMLDivElement | null>(null);
  const d = p as Record<string, string>;
  const missing: MissingField[] = [
    ...(dateOk ? [] : [{ key: 'dates', label: d.wizardMissingDates || 'Select your travel dates', ref: dateRef }]),
    ...(dateOk && !dateKstOk ? [{ key: 'datesKst', label: d.wizardDateKstBlocked || 'Your start date has already passed in Korea time (KST). Please pick a later date.', ref: dateRef }] : []),
    ...(paxOk ? [] : [{ key: 'pax', label: d.wizardMissingPax || 'Enter how many travelers (1 or more)', ref: paxRef }]),
    ...(airportOk ? [] : [{ key: 'airport', label: d.wizardMissingAirport || 'Select your arrival airport', ref: airportRef }]),
  ];

  function handleNext() {
    if (!canGoStep3) {
      setShowErrors(true);
      revealFirstMissing(missing);
      return;
    }
    onNext();
  }

  return (
    <div className="wizard-stage wizard-stage--details space-y-6">
      <div>
        <h2 className="ec-h3">{p.planner_step2_date || 'Travel Details'}</h2>
        <p className="ec-help mt-1">{p.wizardDetailsSub || "When, who, and how you're arriving"}</p>
      </div>

      {showErrors && (
        <WizardMissingSummary title={d.wizardMissingTitle || 'Still needed before you continue'} missing={missing} />
      )}

      <hr className="ec-rule" />

      {/* Range Calendar */}
      {/* tabIndex={-1}: 프로그램에서 포커스를 주려면 필요하다(탭 순서엔 안 들어간다). */}
      <div ref={dateRef} tabIndex={-1} className="scroll-mt-4 outline-none">
        <p className="ec-question">{p.wizardWhenVisit || 'When are you visiting?'}</p>
        {showErrors && !dateOk && (
          <p className="ec-error-note mt-2" role="alert">{d.wizardMissingDates || 'Please select travel dates'}</p>
        )}
        {showErrors && dateOk && !dateKstOk && (
          <p className="ec-error-note mt-2" role="alert">
            {d.wizardDateKstBlocked || 'Your start date has already passed in Korea time (KST). Please pick a later date.'}
          </p>
        )}
        <div className={`wizard-date-calendar ec-panel-quiet overflow-x-auto mt-2.5 ${showErrors && (!dateOk || !dateKstOk) ? 'border-ec-critical' : ''}`}>
          <DayPicker
            mode="range"
            selected={dateRange}
            onSelect={setDateRange}
            locale={calendarLocale}
            numberOfMonths={isMobile ? 1 : 2}
            // AI 플래너 정책: 오늘 시작 불가 (day1 = today 차단). 내일 이후만 선택
            // 가능 — 서버와 정책 일치. 2026-08-24 (planner-trust-course): KST
            // tomorrow, not the browser's local tomorrow — wizardGate's
            // `startsInTime` rule and this calendar now share one clock, so a
            // traveler in Honolulu/Los Angeles can't pick a day the backend
            // will then reject.
            disabled={(day) => day < kstTomorrowLocalDate()}
            showOutsideDays={false}
            style={RDP_STYLE_VARS}
            // DayPicker merges classNames shallowly over its defaults, so each
            // overridden key keeps its own rdp-* class first — without
            // rdp-month_caption the caption row loses --rdp-nav-height and the
            // nav chevrons sit on the weekday header.
            classNames={{
              months: 'rdp-months justify-center',
              month_caption: 'rdp-month_caption text-ec-ink font-bold text-[15px]',
              weekday: 'rdp-weekday text-ec-ink-3 text-xs font-medium opacity-100',
              button_previous: 'rdp-button_previous text-ec-brand hover:bg-ec-brand-wash rounded-full transition-colors',
              button_next: 'rdp-button_next text-ec-brand hover:bg-ec-brand-wash rounded-full transition-colors',
              day_button: 'rdp-day_button transition-colors enabled:hover:bg-ec-brand-wash',
              disabled: 'rdp-disabled text-ec-ink-4',
            }}
          />
        </div>
        {/* UIUX P3 (2026-07-13): 체크인/체크아웃 요약 카드 (호텔식) — 선택한 날짜를 카드로 시각화.
            달력 보조(additive), 기능 불변. 순수 inline lang(위 '내일 이후' 안내와 동일 패턴 — dict/i18n 무변경). */}
        {(() => {
          const localeTag = lang === 'ko' ? 'ko-KR' : lang === 'ja' ? 'ja-JP' : lang === 'zh' ? 'zh-CN' : 'en-US';
          const fmt = (d?: Date) => d ? d.toLocaleDateString(localeTag, { month: 'short', day: 'numeric', weekday: 'short' }) : null;
          const ph = lang === 'ko' ? '날짜 선택' : lang === 'ja' ? '日付を選択' : lang === 'zh' ? '选择日期' : 'Select date';
          const inLabel = lang === 'ko' ? '체크인' : lang === 'ja' ? 'チェックイン' : lang === 'zh' ? '入住' : 'Check-in';
          const outLabel = lang === 'ko' ? '체크아웃' : lang === 'ja' ? 'チェックアウト' : lang === 'zh' ? '退房' : 'Check-out';
          const cells = [
            { label: inLabel, val: fmt(dateRange?.from), Icon: PlaneLanding },
            { label: outLabel, val: fmt(dateRange?.to), Icon: PlaneTakeoff },
          ];
          return (
            <div className="grid grid-cols-2 gap-2.5 mt-3">
              {cells.map(({ label, val, Icon }, i) => (
                <div key={i} className="ec-panel-quiet px-3.5 py-3">
                  <span className="ec-eyebrow flex items-center gap-1.5 mb-1">
                    <Icon className="w-3.5 h-3.5" />{label}
                  </span>
                  {/* 미입력 자리표시는 ec-ink-3 — ec-ink-4 는 24px 이상/장식용 전용이고
                      이 sunken 배경 위에서 3.3:1 로 본문 기준을 못 넘긴다. */}
                  <p className={`ec-figure text-[15px] ${val ? '' : 'text-ec-ink-3'}`}>{val || ph}</p>
                </div>
              ))}
            </div>
          );
        })()}
        {nights > 0 && (
          <>
            <p className="text-sm text-ec-brand font-semibold mt-2">
              {(p.wizardNightsTrip || '{n} nights, {m} days trip').replace('{n}', String(nights)).replace('{m}', String(nights + 1))}
            </p>
            {/* P163 (2026-05-23): 일수별 생성 시간 동적 표시 + 7일 초과 권장 */}
            {(() => {
              const days = nights + 1;
              // 시뮬레이션 기준 (3일 90~180s / 5일 200~260s / 7일 230~290s / 10일 cap)
              const etaMin = days <= 2 ? '1~2' : days <= 3 ? '2~3' : days <= 5 ? '3~4' : days <= 7 ? '4~5' : '5';
              const etaTxt = lang === 'ko' ? `⏱ AI 플랜 생성 예상 시간: 약 ${etaMin}분`
                            : lang === 'ja' ? `⏱ AIプラン生成所要時間: 約 ${etaMin}分`
                            : lang === 'zh' ? `⏱ AI规划生成预计时间: 约 ${etaMin}分钟`
                            : `⏱ Estimated plan generation: ~${etaMin} min`;
              const overTxt = lang === 'ko' ? `💡 7일 이상은 안정적인 생성을 위해 여러 번 나눠서 만드시는 걸 권장드려요`
                            : lang === 'ja' ? `💡 7日以上は安定した生成のため複数回に分けて作成することをおすすめします`
                            : lang === 'zh' ? `💡 建议7天以上的行程分多次创建以确保稳定生成`
                            : `💡 For trips longer than 7 days, we recommend splitting into multiple plans for reliable generation`;
              return (
                <>
                  <p className="ec-help mt-1">{etaTxt}</p>
                  {days > 7 && (
                    <p className="ec-error-note mt-1 border-ec-notice text-ec-notice" role="alert">{overTxt}</p>
                  )}
                </>
              );
            })()}
          </>
        )}
        {/* AI 플래너: 내일 이후만 가능 안내 (달력 아래 항상 노출) */}
        <p className="ec-help mt-1.5">
          {lang === 'ko' ? '📅 AI 플래너는 내일 이후 출발만 예약 가능합니다.' :
           lang === 'ja' ? '📅 AIプランナーは明日以降の出発のみ予約可能です。' :
           lang === 'zh' ? '📅 AI规划师仅支持明天以后出发的行程。' :
           '📅 AI Planner only accepts trips starting tomorrow or later.'}
        </p>
      </div>

      <hr className="ec-rule" />

      {/* Travelers */}
      <div ref={paxRef} tabIndex={-1} className="scroll-mt-4 outline-none">
        <label htmlFor="wizard-pax-input" className="ec-question block">{p.planner_step2_adults || 'How many travelers?'}</label>
        {showErrors && !paxOk && (
          <p className="ec-error-note mt-2" role="alert">{d.wizardMissingPax || 'Enter how many travelers (1 or more)'}</p>
        )}
        <input id="wizard-pax-input" type="number" value={paxInput} onChange={e => setPaxInput(e.target.value)} min={1} max={50}
          className={`ec-field ec-figure mt-2.5 ${showErrors && !paxOk ? 'border-ec-critical' : ''}`} />
      </div>

      {/* UIUX P3 (2026-07-13): 동행 유형 — 선택형(강제 X), 재탭 해제. AI 플랜 소프트 힌트(travel_party). */}
      <div>
        <p className="ec-question">{p.companionsLabel || 'Who are you traveling with? (optional)'}</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5">
          {([
            { key: 'solo' as const,    fb: 'Solo' },
            { key: 'couple' as const,  fb: 'Couple' },
            { key: 'family' as const,  fb: 'Family' },
            { key: 'friends' as const, fb: 'Friends' },
          ]).map(({ key, fb }) => {
            const cap = key.charAt(0).toUpperCase() + key.slice(1);
            const label = (p[`companions${cap}` as keyof typeof p] as string) || fb;
            const sel = companions === key;
            return (
              <button key={key} type="button" onClick={() => setCompanions(sel ? '' : key)}
                aria-pressed={sel}
                className={`ec-option ec-option-sm ${sel ? 'is-selected' : ''}`}>
                <span className="text-[13px] font-bold leading-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* P7: Daily tour pace — feeds Gemini hours-per-day budget */}
      <div>
        <p className="ec-question">{p.tourPaceLabel || 'Daily tour pace'}</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5">
          {TOUR_PACE_KEYS.map((key) => {
            const fb = TOUR_PACE_FALLBACK[key];
            const cap = key.charAt(0).toUpperCase() + key.slice(1);
            const label = (p[`tourPace${cap}` as keyof typeof p] as string) || fb.label;
            const sub = (p[`tourPace${cap}Sub` as keyof typeof p] as string) || fb.sub;
            const sel = tourPace === key;
            return (
              <button key={key} type="button" onClick={() => setTourPace(key)}
                aria-pressed={sel}
                className={`ec-option ec-option-sm flex flex-col items-start gap-0.5 ${sel ? 'is-selected' : ''}`}>
                <span className="text-[13px] font-bold leading-tight">{label}</span>
                <span className="text-[10px] text-ec-ink-3 leading-tight">{sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      <hr className="ec-rule" />

      {/* P161 (2026-05-23): 다도시 plan 의 입국/출국 cycle UI (2페이지에서 이전).
          기존 single-select radio toggle → cycle chip 으로 교체. 사용자 신고 Screenshot 2:
          도시 chip 한 번 더 누르면 입국 → 출국 순으로 마킹 (출국 지정 시 다른 도시 자동 입국).
          arrival 도시 = mainCity (entry hub) — onEntryCityChange 로 mainCity ↔ extraCities swap.
          단도시 시 미노출 (mainCity = entry 자동). */}
      {isMultiCity && (
        <div className="ec-panel-quiet">
          <p className="text-[13px] font-semibold text-ec-ink mb-1">
            {p.entryCityTitle || 'Which city are you arriving in?'}
          </p>
          <p className="ec-help mb-2.5 flex items-center gap-1.5">
            <PlaneLanding className="w-3 h-3 text-ec-ink-3 shrink-0" />
            <span>{p.wizardArrivalDepartureHint || '도시를 한 번 더 누르면 입국 → 출국 순으로 지정됩니다 (출국 지정 시 다른 도시 자동 입국)'}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {cityKeys.map(ck => {
              const meta = CITY_NAME_BY_KEY[ck];
              const cityName = meta ? (meta[lang] || meta.en) : ck;
              const cityIcon = meta?.icon || '📍';
              const isArr = arrivalCityKey === ck;
              const isDep = departureCityKey === ck;
              const isMain = ck === mainCityKey;
              return (
                <button
                  key={ck}
                  type="button"
                  onClick={() => {
                    // P161 cycle (4페이지 통합): none → arrival → departure → none.
                    // arrival 지정 시 mainCity swap (entry hub = arrival city 동기화).
                    if (!isArr && !isDep) {
                      // role 없음 → arrival 채움 (이미 다른 도시 arrival 이면 이 도시 departure)
                      if (!arrivalCityKey) {
                        setArrivalCityKey(ck);
                        if (!isMain) onEntryCityChange(ck);
                      } else if (!departureCityKey) {
                        setDepartureCityKey(ck);
                      } else {
                        // 둘 다 점유 중 → 기존 departure 해제 + 이 도시 departure
                        setDepartureCityKey(ck);
                      }
                    } else if (isArr) {
                      // arrival → departure (다른 selected city 자동 arrival 승계)
                      setArrivalCityKey('');
                      setDepartureCityKey(ck);
                      const others = selectedCityKeys.filter((k) => k !== ck && k !== departureCityKey);
                      if (others.length > 0) {
                        setArrivalCityKey(others[0]);
                        if (others[0] !== mainCityKey) onEntryCityChange(others[0]);
                      }
                    } else if (isDep) {
                      // departure → 해제 (cycle 닫기)
                      setDepartureCityKey('');
                    }
                  }}
                  aria-pressed={isArr || isDep}
                  className={`ec-option ec-option-sm inline-flex items-center gap-1.5 ${(isArr || isDep) ? 'is-selected' : ''}`}
                >
                  <span>{cityIcon}</span>
                  <span>{cityName}</span>
                  {isArr && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-ec-brand-hover font-semibold ml-0.5">
                      <PlaneLanding className="w-3 h-3" /> {p.wizardArrivalBadge || '입국'}
                    </span>
                  )}
                  {isDep && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-ec-brand-hover font-semibold ml-0.5">
                      <PlaneTakeoff className="w-3 h-3" /> {p.wizardDepartureBadge || '출국'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* P161: 경로 표시 — 2페이지에서 이전 */}
          {allCities.length > 1 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              <span className="ec-eyebrow">{p.wizardRoute || 'Route'}:</span>
              {allCities.map((c, i) => (
                <span key={c} className="text-xs text-ec-ink-3">
                  {i > 0 && <span className="text-ec-ink-3 mx-1">-&gt;</span>}{c}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Airport Dropdown — Step0에서 이미 입력한 경우 칩으로 대체 (P0 dedup) */}
      {flightInfoFromStep0 ? (
        <button
          type="button"
          onClick={onEditStep0}
          className="ec-panel-quiet w-full flex items-center justify-between hover:border-ec-line-3 transition-colors text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Plane className="w-4 h-4 text-ec-brand shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] text-ec-ink-3 font-medium">
                {p.flightInfoFromStep0Label || 'Flight info (from Step 1)'}
              </p>
              <p className="text-sm font-semibold text-ec-ink truncate">
                {airportOptions.find(o => o.value === arrivalTerminal)?.label || arrivalTerminal}
                {arrivalTime && <span className="text-ec-ink-3 font-normal ml-2">· {arrivalTime}</span>}
              </p>
            </div>
          </div>
          <span className="flex items-center gap-1 text-[11px] text-ec-brand font-semibold shrink-0">
            <Pencil className="w-3 h-3" />
            {p.editLabel || 'Edit'}
          </span>
        </button>
      ) : (
        <div ref={airportRef} tabIndex={-1} className="scroll-mt-4 outline-none">
          <p className="ec-question">
            {p.wizardWhichAirport || 'Which airport are you arriving at?'}
            {mainCity && <span className="text-ec-ink-3 text-[15px] font-normal ml-1">({mainCity})</span>}
          </p>
          {showErrors && !airportOk && (
            <p className="ec-error-note mt-2" role="alert">{d.wizardMissingAirport || 'Please select an airport'}</p>
          )}
          <div className="mt-2.5">
            <MobileSelectDrawer
              value={arrivalTerminal}
              onChange={(v) => { setArrivalTerminal(v); setAirportTouchedInStep3(true); }}
              title={p.wizardWhichAirport || 'Which airport?'}
              placeholder={p.wizardSelectAirport || '-- Select airport --'}
              options={airportOptions.map(opt => ({
                value: opt.value,
                label: opt.label,
              }))}
              icon={<Plane className="w-4 h-4 text-ec-ink-3" />}
              contentClassName={drawerTheme()}
            />
          </div>
        </div>
      )}

      {/* P142 (2026-05-22): 출국 공항 — 입국지와 다를 수 있어 (T1 입국 → T2 출국,
          또는 ICN 입국 → GMP/PUS 출국) 별도 dropdown. 빈 값 = 입국 공항과 동일
          (단도시 plan 절대다수 케이스). arrivalTerminal 이 'ALREADY'(이미 한국 체류)
          여도 출국 공항은 필요하므로 노출.
          이전 회귀: const departureAirport = arrivalTerminal; 하드코딩으로 입국=출국 강제. */}
      {arrivalTerminal && (
        <div>
          <p className="ec-question">
            {(p as Record<string, string>).wizardWhichDepartureAirport || 'Which airport are you departing from?'}
          </p>
          <div className="mt-2.5">
            <MobileSelectDrawer
              value={departureTerminal}
              onChange={(v) => setDepartureTerminal(v)}
              title={(p as Record<string, string>).wizardWhichDepartureAirport || 'Departure airport'}
              placeholder={(p as Record<string, string>).wizardDepartureSameAsArrival || 'Same as arrival airport'}
              options={getDepartureAirportOptions(isMultiCity ? cityKeys : [mainCityKey || 'seoul']).map(opt => ({
                value: opt.value,
                label: opt.label,
              }))}
              icon={<Plane className="w-4 h-4 text-ec-ink-3" />}
              contentClassName={drawerTheme()}
            />
          </div>
          {departureTerminal && departureTerminal !== arrivalTerminal && (
            <p className="text-[11px] text-ec-brand-hover mt-1.5 font-medium">
              {(p as Record<string, string>).wizardDepartureDifferentNote || 'Different from arrival — backend will plan accordingly'}
            </p>
          )}
        </div>
      )}

      <hr className="ec-rule" />

      {/* Hotel — P1: AI 추천 토글 시 주소 입력칸 자동 숨김 (mutual exclusion).
          2026-05-05: free-claim funnel 제거 — Step 0의 호텔 chip 분기 삭제, 호텔 입력은 항상 이 step에서.
          2026-05-10 B10-2: 다도시 plan 시 도시별 hotel input 분리 (hotelByCity Record).
          단도시는 기존 hotelAddress 단일 input (regression 0). */}
      {!wantAccom ? (
        isMultiCity ? (
          /* 다도시 — 도시별 호텔 카드 list */
          <div>
            <p className="ec-question">
              {p.multicityHotelTitle || 'Hotels by city'}
              <span className="text-ec-brand ml-1.5 text-[11px] font-normal">{p.hotelAccuracyHint || '(precise address = step-by-step transit guide)'}</span>
            </p>
            <p className="ec-help mt-1">
              {p.multicityHotelHint || 'Enter the hotel for each city (optional)'}
            </p>
            <div className="space-y-3 mt-2.5">
              {cityKeys.map(ck => {
                const meta = CITY_NAME_BY_KEY[ck];
                const cityName = meta ? (meta[lang] || meta.en) : ck;
                const cityIcon = meta?.icon || '📍';
                const value = hotelByCity[ck] || '';
                const labelTpl = p.multicityHotelLabel || '{city} hotel';
                const inputId = `wizard-hotel-city-${ck}`;
                return (
                  <div key={ck}>
                    <label htmlFor={inputId} className="text-[12px] text-ec-ink-2 mb-1.5 flex items-center gap-1.5 font-medium">
                      <span>{cityIcon}</span>
                      <span>{labelTpl.replace('{city}', cityName)}</span>
                      {ck === mainCityKey && (
                        <span className="text-[10px] text-ec-brand-hover bg-ec-brand-wash px-1.5 py-0.5 rounded-ec-sm ml-1">
                          {p.entryCityTitle ? '🛬' : '🛬'}
                        </span>
                      )}
                    </label>
                    <HotelSuggestInput
                      id={inputId}
                      value={value}
                      onChange={(v) => setHotelByCity({ ...hotelByCity, [ck]: v })}
                      placeholder={p.hotel_placeholder || 'e.g. Lotte Hotel Myeongdong...'}
                      lang={lang}
                      className="ec-field" />
                  </div>
                );
              })}
            </div>
            {/* 다도시 ZoneRecommender — 모든 도시 호텔 비어있을 때만 노출.
                한 도시라도 입력하면 자동 collapse. */}
            {Object.values(hotelByCity).every(v => !(v && v.trim())) && (
              <Suspense fallback={
                <div className="ec-panel-quiet mt-3">
                  <div className="h-3 w-32 rounded-ec-sm bg-ec-line-2 animate-pulse mb-2" />
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[0,1,2,3,4,5].map(i => (
                      <div key={i} className="h-20 rounded-ec-sm bg-ec-line-2 animate-pulse" />
                    ))}
                  </div>
                </div>
              }>
                <ZoneRecommender
                  language={lang}
                  isMobile={isMobile}
                  cityKeys={cityKeys}
                  hotelAddress=""
                  recommendedZones={recommendedZones}
                  onPickZone={onPickZone}
                  labelTitle={p.zoneRecommendTitle}
                  labelSubtitle={p.zoneRecommendSubtitle}
                  labelPick={p.zoneRecommendPicked}
                  labelHotelCta={p.zoneHotelCta}
                  labelHotelSponsored={p.zoneHotelSponsored}
                  labelGroupHeader={p.zoneRecommendGroupHeader}
                />
              </Suspense>
            )}
          </div>
        ) : (
          /* 단도시 — 기존 단일 input + ZoneRecommender (regression 0) */
          <div>
            <label htmlFor="wizard-hotel-single" className="ec-question block">
              {p.hotel_address_title || 'Where are you staying?'}
              <span className="text-ec-brand ml-1.5 text-[11px] font-normal">{p.hotelAccuracyHint || '(precise address = step-by-step transit guide)'}</span>
            </label>
            <div className="mt-2.5">
              <HotelSuggestInput id="wizard-hotel-single" value={hotelAddress}
                onChange={(v) => setHotelAddress(v)}
                placeholder={p.hotel_placeholder || 'e.g. Lotte Hotel Myeongdong...'}
                lang={lang}
                className="ec-field" />
            </div>
            {hotelAddress.trim().length === 0 && (
              <Suspense fallback={
                <div className="ec-panel-quiet mt-3">
                  <div className="h-3 w-32 rounded-ec-sm bg-ec-line-2 animate-pulse mb-2" />
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[0,1,2,3,4,5].map(i => (
                      <div key={i} className="h-20 rounded-ec-sm bg-ec-line-2 animate-pulse" />
                    ))}
                  </div>
                </div>
              }>
                <ZoneRecommender
                  language={lang}
                  isMobile={isMobile}
                  cityKeys={cityKeys}
                  hotelAddress={hotelAddress}
                  recommendedZones={recommendedZones}
                  onPickZone={onPickZone}
                  labelTitle={p.zoneRecommendTitle}
                  labelSubtitle={p.zoneRecommendSubtitle}
                  labelPick={p.zoneRecommendPicked}
                  labelHotelCta={p.zoneHotelCta}
                  labelHotelSponsored={p.zoneHotelSponsored}
                  labelGroupHeader={p.zoneRecommendGroupHeader}
                />
              </Suspense>
            )}
          </div>
        )
      ) : null}

      <hr className="ec-rule" />

      {/* Arrival / Departure flight time — used by RouteAgent to recommend the right transport
          (late-night arrival → limousine bus, otherwise AREX). Both optional.
          P0 dedup: 도착 시각이 Step0에서 이미 입력됐으면 입력칸 숨김 (위 칩에 같이 표시됨). */}
      <div className={flightInfoFromStep0 ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-2 gap-2.5'}>
        {!flightInfoFromStep0 && (
          <div>
            <label htmlFor="wizard-arrival-time" className="ec-question block">{p.arrivalTime || 'Arrival time'} <span className="text-ec-ink-3 text-[11px] font-normal">({p.wizardOptional || 'optional'})</span></label>
            <input id="wizard-arrival-time" type="time" value={arrivalTime} onChange={e => setArrivalTime(e.target.value)}
              className="ec-field ec-figure mt-2" />
          </div>
        )}
        <div>
          <label htmlFor="wizard-departure-time" className="ec-question block">{p.departureTime || 'Departure time'} <span className="text-ec-ink-3 text-[11px] font-normal">({p.wizardOptional || 'optional'})</span></label>
          <input id="wizard-departure-time" type="time" value={departureTime} onChange={e => setDepartureTime(e.target.value)}
            className="ec-field ec-figure mt-2" />
        </div>
      </div>

      {/* P239 (2026-05-27): 투어 시작 시간 — 운영자 의도 박제.
          "새벽 도착해도 호텔까지 경로만 알려주고 투어 시작시간을 정하면 거기에만 맞춰 작성"
          arrival_time 무관하게 Day1 stops 시작 시각을 고정. default 09:00.
          root cause level 해결: P159 새벽 stops / P136 RouteAgent 24h wrap / B-13 false positive.
          UI 비유: "🌅 투어 시작 시간 09:00" — 호텔 체크인은 따로, 투어는 09:00 부터. */}
      <div className="ec-panel-quiet">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-ec-ink">
            <span className="mr-1.5" aria-hidden>🌅</span>
            {(p as Record<string, string>).tourStartTimeLabel || 'Tour start time'}
          </p>
          <input
            type="time"
            value={tourStartTime || '09:00'}
            onChange={e => setTourStartTime(e.target.value)}
            min="04:00"
            max="14:00"
            className="ec-field ec-figure w-auto"
            aria-label={(p as Record<string, string>).tourStartTimeLabel || 'Tour start time'}
          />
        </div>
        {/* #tour-end (2026-06-05): 투어 종료 시각 — 매일 관광 일정을 이 시각 이후 종료 (호텔 복귀·휴식). */}
        <div className="flex items-center justify-between gap-3 mt-2.5">
          <p className="text-sm font-semibold text-ec-ink">
            <span className="mr-1.5" aria-hidden>🌆</span>
            {(p as Record<string, string>).tourEndTimeLabel || 'Tour end time'}
          </p>
          <input
            type="time"
            value={tourEndTime || '21:00'}
            onChange={e => setTourEndTime(e.target.value)}
            min="15:00"
            max="23:59"
            className="ec-field ec-figure w-auto"
            aria-label={(p as Record<string, string>).tourEndTimeLabel || 'Tour end time'}
          />
        </div>
        <p className="ec-help mt-2.5">
          {(p as Record<string, string>).tourStartTimeHint
            || 'Late-night arrival? Just rest at the hotel — your tour starts at this time.'}
        </p>
        {/* validation hint: tourStartTime 가 arrival_time 이전 또는 departure_time 이후일 때 amber */}
        {tourStartTime && arrivalTime && tourStartTime <= arrivalTime && (
          <p className="ec-error-note mt-1.5 border-ec-notice text-ec-notice" role="alert">
            {(p as Record<string, string>).tourStartTimeAfterArrival
              || 'Tour start time should be after your arrival time.'}
          </p>
        )}
        {tourStartTime && departureTime && tourStartTime >= departureTime && (
          <p className="ec-error-note mt-1.5 border-ec-notice text-ec-notice" role="alert">
            {(p as Record<string, string>).tourStartTimeBeforeDeparture
              || 'Tour start time should be before your departure time.'}
          </p>
        )}
        {/* #tour-end validation: 종료 시각이 시작 시각보다 빠르거나 같으면 amber */}
        {tourStartTime && tourEndTime && tourEndTime <= tourStartTime && (
          <p className="ec-error-note mt-1.5 border-ec-notice text-ec-notice" role="alert">
            {(p as Record<string, string>).tourEndTimeAfterStart
              || 'Tour end time should be after the start time.'}
          </p>
        )}
      </div>

      <hr className="ec-rule" />

      {/* Luggage counters — heavy bags trigger taxi recommendation in arrival_guide.
          합계 7개 제한: Carry-on + Medium + Large ≤ 7 */}
      <div className="ec-panel-quiet">
        <div className="flex items-center gap-2 mb-2.5">
          <Briefcase className="w-4 h-4 text-ec-brand" />
          <p className="text-sm font-semibold text-ec-ink">{p.luggageTitle || 'Luggage'}</p>
          <span className="text-[11px] text-ec-ink-3 ml-auto">({p.wizardOptional || 'optional'})</span>
        </div>
        <div className="space-y-2">
          <LuggageCounter
            label={p.luggageSmall || 'Carry-on / Backpack'}
            sub={p.luggageSmallSub || 'Fits under seat'}
            value={luggageSmall} setValue={setLuggageSmall}
            maxReached={luggageHardCap} />
          <LuggageCounter
            label={p.luggageMedium || 'Medium suitcase'}
            sub={p.luggageMediumSub || '24 inch'}
            value={luggageMedium} setValue={setLuggageMedium}
            maxReached={luggageHardCap} />
          <LuggageCounter
            label={p.luggageLarge || 'Large suitcase'}
            sub={p.luggageLargeSub || '28 inch+'}
            value={luggageLarge} setValue={setLuggageLarge}
            maxReached={luggageHardCap} />
        </div>
        {/* B9-32 (2026-05-09) + B-5/B-8 (2026-05-10 prod 검증):
            8+ 시 amber 안내. 입력 차단 아닌 정보성 — 차량 N대 (스타리아) 권장.
            "봉고차" 라벨 금지 (외국인 픽업 부적절). 룰: 1-7=1대, 8+=2대, 14+=3대, +6/대. */}
        {luggageOver7 && (
          <p className="ec-error-note mt-2 border-ec-notice text-ec-notice" role="alert">
            {(() => {
              const tmpl = (p as Record<string, string>).luggageVehicleNote
                || '{{count}} suitcases — {{vehicles}} vehicles recommended (Staria)';
              return tmpl
                .replace(/\{\{count\}\}/g, String(luggageTotal))
                .replace(/\{\{vehicles\}\}/g, String(vehicleCount));
            })()}
          </p>
        )}
      </div>

      {/* Accommodation Recommendation Opt-in.
          2026-05-05: Step 0에서 호텔을 안 묻는 단순화로 전환 — chip 분기 제거되어 항상 노출. */}
      <div className="ec-panel-quiet">
        <label className="flex items-center gap-3 cursor-pointer">
          <input type="checkbox" checked={wantAccom} onChange={e => {
            const next = e.target.checked;
            setWantAccom(next);
            // P1 mutual exclusion: AI 추천 켜면 사용자 입력 호텔 주소 클리어 (혼란 방지)
            if (next && hotelAddress) setHotelAddress('');
            // 2026-05-21 (분기 #23 fix, R-P133 d): wantAccom 켜면 다도시 hotelByCity Record 도
            // 클리어. 누락 시 stale Record 가 backend forward → AI 가 사용자 입력 호텔로 오해.
            if (next && Object.keys(hotelByCity).length > 0) setHotelByCity({});
          }}
            className="w-5 h-5 rounded-ec-sm border-ec-line-2 bg-ec-raised accent-ec-brand" />
          <div>
            <p className="text-sm font-semibold text-ec-ink">{p.accomOptIn || 'Suggest hotels for me'}</p>
            <p className="text-[11px] text-ec-ink-3">{p.accomOptInSub || 'Picked near the main activity zone of your trip, at the budget level you set'}</p>
          </div>
        </label>
        {wantAccom && (
          <div className="mt-3 pl-8">
            <p className="text-xs text-ec-ink-3 mb-2">{p.accomBudgetLabel || 'Accommodation budget'}</p>
            <div className="flex gap-2">
              {(['budget', 'moderate', 'luxury'] as const).map((lvl) => {
                const labels: Record<string, string> = {
                  budget: p.accomBudget1 || 'Budget',
                  moderate: p.accomBudget2 || 'Mid-range',
                  luxury: p.accomBudget3 || 'Luxury',
                };
                const sel = accomBudget === lvl;
                return (
                  <button key={lvl} onClick={() => setAccomBudget(lvl)}
                    aria-pressed={sel}
                    className={`ec-option ec-option-sm flex-1 text-center ${sel ? 'is-selected' : ''}`}>
                    {labels[lvl]}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Nav */}
      <WizardNav
        onPrev={onPrev}
        onNext={handleNext}
        prevLabel={p.planner_prev || 'Back'}
        nextLabel={p.wizardNextGenerate || 'Next: Review'}
        isMobile={isMobile}
      />
    </div>
  );
}
