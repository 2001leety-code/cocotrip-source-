// Step 5: 날짜 + 일정(트립타입·멀티데이) + 옵션 + 트립닷컴식 예약정보(BookingInfoForm) · i18n
// 2026-06-29 (방법 A): 고객정보 입력 UI(이름/연락처/메신저/미팅장소/항공편/수하물/메모)를
//   BookingInfoForm 으로 교체. 결제·SMS·가격엔진 무수정 — 정보 UI 만 통합.
//   가격에 영향 주는 스케줄 필드(날짜·픽업시각·트립타입·멀티데이·옵션 핀)는 BookingInfoForm 위에 유지.
//   BookingInfoForm 은 hideCta(결제는 wizard nav/PaymentPanel 담당)·hideAddons·hideDiscount(차터 옵션은
//   아래 옵션 핀에서 가산)로 렌더. SMS 본인인증(BookingConsent)은 제거 (2026-06-30 운영자) — footerSlot 미사용.
//   ⚠️ 표시가=청구가(P311): totalStr/usdStr/baseStr 은 quote.subtotalKRW 파생만, 재계산 금지.
//   ⚠️ #1012 항공편 자동조회(/api/flight-status) 보존: BookingInfoForm 항공편 필드 아래 flightLookupSlot 으로
//     "조회" 버튼 + 도착정보 표시를 렌더. 편명은 BookingInfoForm → state.airport.flightNumber 동기.
//
// 2026-05-09 (batch 9 fix B9-19): 운영자 결정 — 짐 입력 cap 제거(안내만).
//   캐리어 카운터 무제한 (99). 7개 이상 시 amber 안내(스프린터 권함, 문구 = src/lib/luggageAdvice.js).
// 2026-05-09 (batch 9 fix B9-1+B9-2): 픽업 시각 입력을 Step 3 select 에서
//   Step 5 날짜 아래 type="time" 자유 입력으로 이동. 30분 단위 제약 해제.
//   야간 할증 자동 계산도 여기 onChange 에서 처리.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { WizardState, LodgingLocation, QuoteBreakdown } from './types';
import { charterEndDateSuffix } from './charterDateSummary';
import { EXTRA_CHARGES } from '@/data/charterPricing';
import { resolveDestinationKeyLabel } from './destinationDisplayLabels';
import { BUS_INQUIRY_NOTE } from './vehicleInfo';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { getWizardI18n, paxWithUnit } from './wizard-i18n';
import { useCutoffClock } from './useCutoffClock';
import { charterAddonLabel, charterTripDays, deriveNightFromPickup } from '@/lib/charterExtras';
import { luggageAdvice, needsSprinterForLuggage } from '@/lib/luggageAdvice.js';
import { sameFlight } from '@/lib/sameFlight';
import { BookingInfoForm, type BookingFormData } from '@/components/booking/BookingInfoForm';
import type { GuardianConsent } from '@/lib/guardianConsent';
import { charterAddressIsDropoff } from './charterGuestMemo';
import { PickupArrivalNote } from './PickupArrivalNote';
import { expireLookup, withArrival } from './flightLookup';
import { charterStep5Missing, STEP5_FIELD_LABEL, STEP5_MISSING_TITLE } from './charterStep5Missing';
import { resolveProductType } from './resolveProductType';
import {
  getCutoffHours, isPastCutoff, earliestPickupTimeToday, todayKstISO,
} from '@/lib/bookingCutoff';
import { accessNote, closedDayNote, courseSwap, isClosedDay } from '../../../api/_shared/closed-days.js';
import { BLOCKED_DAY_NOTE } from '@/lib/dayBlocks';

/** 오두산만 쉬는 날은 투어 페이지에서 마장호수 길로 예약할 수 있다. */
const SWAP_TOUR_LINK = {
  ko: '투어 페이지에서 마장호수 길로 예약하기', en: 'Book the Majang Lake route on the tour page',
  ja: 'ツアーページで馬場湖コースを予約する', zh: '前往行程页面预订马场湖路线',
};

/**
 * "YYYY-MM-DD" 다음 날. 오늘이 통째로 마감됐을 때 date input 의 min 을 미는 데 쓴다.
 * ⚠️ 여기서 다루는 날짜는 전부 **inclusive** 다 — startDate/endDate 모두 여행에 포함되는
 * 날이고(1박2일 = start~end 2일), 이 함수도 "선택 가능한 첫 날"을 그대로 돌려준다.
 * 숙박수 계산(exclusive)과 섞지 말 것 — multidayQuote 가 별도로 처리한다.
 */
function nextDayISO(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const formatKRW = (n: number) => `₩${Math.round(n).toLocaleString('ko-KR')}`;
// 차터 USD = 청구 공식 SSOT(lib/charterUsd) → 표시가==청구가.
const formatCharterUSD = (krw: number) => `≈ $${charterUsdFromKrw(krw).toLocaleString('en-US')} USD`;

interface Props {
  state: WizardState;
  patch: (p: Partial<WizardState>) => void;
  language?: 'ko' | 'en' | 'ja' | 'zh';
  // 2026-06-29 (방법 A) — 트립닷컴식 예약정보 통합:
  //   quote: 표시가(파생)·요약 표기용. termsAgreed: 약관 SSOT 단일 상태(wizard) — BookingInfoForm 단일 동의와 동기.
  //   footerSlot: optional — SMS 본인인증 제거(2026-06-30) 후 wizard 는 미전달. BookingInfoForm 하단 slot 으로 통과.
  quote?: QuoteBreakdown | null;
  /** 운영 달력에서 전체 마감한 날을 골랐다(진행은 CharterWizard.canAdvance 가 막는다). */
  dayBlocked?: boolean;
  footerSlot?: ReactNode;
  termsAgreed?: boolean;
  onTermsChange?: (agreed: boolean) => void;
  // 2026-06-29 마케팅(선택) 동의 emit — BookingInfoForm 의 마케팅 토글을 wizard 상태로 전달.
  //   약관(onTermsChange)과 독립. 결제 게이트 무관(미배선이면 BookingInfoForm 내부 state 로만 유지).
  onMarketingChange?: (agreed: boolean) => void;
  /** 이미 고른 마케팅 동의 — 6단계에서 돌아왔을 때 화면과 실제로 나가는 값이 같게. */
  marketingConsent?: boolean;
  // 2026-11-22 보호자 동의(만 14세 미만) — wizard 세션 상태. 재마운트(Step6→5) 복원 + 예약 memo 기록용.
  guardian?: GuardianConsent | null;
  onGuardianChange?: (g: GuardianConsent) => void;
}

function freshDetail(expiresAt: number, now = Date.now()) {
  return Number.isFinite(expiresAt) && expiresAt > now && expiresAt <= now + 300000;
}

export function Step5DateOptions({ state, patch, language = 'en', quote, dayBlocked = false, footerSlot, termsAgreed, onTermsChange, onMarketingChange, marketingConsent, guardian, onGuardianChange }: Props) {
  const i18n = getWizardI18n(language);
  // 2026-10-19: 날짜·픽업시각·복귀일 input 의 접근성 이름 — 보이는 Label(<p>)을 aria-labelledby 로 연결.
  const startDateLabelId = useId();
  const pickupTimeLabelId = useId();
  const returnDateLabelId = useId();
  // KST 기준 오늘 — toISOString()(UTC)을 쓰면 00~09시 KST 구간에 "어제"가 min 으로 깔려
  // 지난 날짜가 선택 가능해진다.
  const today = todayKstISO();
  const isAirport = state.service === 'airport_transfer';
  const isMulti   = state.service === 'multi_day';
  const isTransfer = state.service === 'transfer';
  const isICN     = state.origin === 'ICN';

  // batch 9 fix (B9-1+B9-2): 픽업 시각은 Step 5 type="time" 직접 입력 (날짜 아래).
  // 야간 할증 자동 계산(deriveNightFromPickup)은 onChange 에서 처리.
  const pickup = state.pickupTime ?? state.startTime ?? '';
  const isNight = deriveNightFromPickup(pickup) === true;

  // ── 예약 마감 (2026-07-28) ────────────────────────────────────────────────
  // 상품군에 따라 마감이 다르다(전세차량 1h / 투어 8h). 같은 위저드 안에서도
  // 공항 픽업 = 차량, 패키지 당일투어 = 투어라 **productType 으로** 판정해야 맞다.
  // 값은 서버(api/_shared/booking-cutoff.js)와 미러인 lib/bookingCutoff 에서만 온다.
  const productType = resolveProductType(state).productType;
  const cutoffHours = getCutoffHours(productType);
  const startDate = state.startDate ?? '';
  // 오늘 날짜를 골랐다면 이미 마감선을 넘긴 시각은 아예 못 고르게 한다
  // (7/28 오전 7시가 지났는데도 선택되던 문제 — min 을 날짜에만 걸어서 생겼다).
  const minPickupToday = earliestPickupTimeToday(productType);
  const isToday = !!startDate && startDate === today;
  // 오늘 안에 남은 시각이 없으면 오늘 자체가 선택 불가 → 최소 날짜를 내일로 민다.
  const guideDays = state.service === 'multi_day' ? charterTripDays(state) : 1;
  const minDate = minPickupToday ? today : nextDayISO(today);
  useCutoffClock(startDate, pickup, cutoffHours);
  const pastCutoff = !!startDate && isPastCutoff(productType, startDate, pickup);
  // 핵심 코스가 쉬는 날(DMZ) — 글과 판정 모두 투어 화면·서버와 같은 표(closed-days.js)에서 온다.
  //   "다른 날을 골라 주세요"는 쉬는 날을 골랐을 때만 붙인다.
  const closedDay = isClosedDay(productType, startDate);
  const closedNote = closedDayNote(productType, { pickAnother: closedDay });
  // 우리 차로 끝까지 못 가는 곳(DMZ)은 결제 전에 알린다.
  const access = accessNote(productType);

  const airport = state.airport ?? {};
  // 조회를 기다리는 동안 직접 고른 터미널과 변경한 짐은 직전 렌더 값으로 되돌리지 않는다.
  const latestAirport = useRef(state.airport);
  const latestDate = useRef(state.startDate);
  const latestState = useRef(state);
  useLayoutEffect(() => { latestState.current = state; latestAirport.current = state.airport; latestDate.current = state.startDate; }, [state]);
  // 조회를 기다리는 동안 이 단계를 떠났다 돌아오면 새 화면이 생긴다. 떠난 화면이 늦은 답으로 새로 고친 편명·짐·시각을 옛 값으로 되돌리지 않게.
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const patchAirport = (p: Partial<NonNullable<WizardState['airport']>>) =>
    patch({ airport: { ...latestAirport.current, ...p } });

  // 항공편명 → 인천공항 공공API 도착정보 자동조회 (data.go.kr, /api/flight-status) — #1012 보존.
  //   편명은 BookingInfoForm 항공편 입력 → handleFieldsChange → state.airport.flightNumber 동기.
  //   조회 버튼·결과는 BookingInfoForm 의 flightLookupSlot 으로 항공편 필드 바로 아래 렌더.
  // A request stays invalid even if the guest changes the key back before it resolves.
  const generation = useRef(0);
  const pending = useRef(false);
  // Advice fills draft fields only. BookingInfoForm owns arrivalTimeTyped, including intentional clears.
  const [detailTime, setDetailTime] = useState(() =>
    isICN && isAirport && !airport.arrival && state.flightArrivalTyped === false ? state.flightArrivalTime : undefined);
  const [flightLoading, setFlightLoading] = useState(false);
  const [flightErr, setFlightErr] = useState(state.flightLookupExpiresAt === 0 && (!airport.terminal || !state.flightArrivalTime) ? i18n.flightCheck : ''); // 다른 단계에 있는 동안 기한이 지났다
  const [schedule, setSchedule] = useState<{ flight: string; date: string; time: string }>();
  const [detail, setDetail] = useState<{ flight: string; date: string; scheduled: string; changed: string;
    arrived: boolean; suggestion: 'T1' | 'T2' | null; expiresAt: number }>();
  // 기한은 예약 상태에 있다 — 다른 단계에 갔다 와도 이어진다. 다른 단계에 있는 동안은 CharterWizard 가 잰다.
  const expiresAt = state.flightLookupExpiresAt;
  useLayoutEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(() => {
      setDetail(undefined);
      setDetailTime(undefined);
      setFlightErr(i18n.flightCheck);
      const { flightLookupExpiresAt, airport: kept, flightArrivalTime, flightArrivalFor } = expireLookup(latestState.current, expiresAt);
      patch({ flightLookupExpiresAt, airport: kept, flightArrivalTime, flightArrivalFor });
    }, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt, i18n.flightCheck, patch]);
  const apiLang = ({ ko: 'K', en: 'E', ja: 'J', zh: 'C' } as const)[language] || 'E';
  const arr = airport.arrival;
  // 마지막으로 조회한 비행기·날짜와 그 결과. 편명을 고치는 중간 글자(KE085 → KE0 → KE85)나 다른 날짜에서는 결과를 감추고, 같은 비행기·날짜로 돌아오면 되돌린다.
  const lookedUp = useRef({ flight: airport.flightNumber, date: state.startDate, arrival: airport.arrival });
  const arrivalFor = (flight?: string, date?: string) =>
    ((date || '') === (lookedUp.current.date || '') && sameFlight(flight, lookedUp.current.flight) ? lookedUp.current.arrival : undefined);
  const changeDate = (date: string) => {
    if (date === state.startDate) return;
    generation.current++;
    setDetailTime(undefined);
    const arrival = arrivalFor(airport.flightNumber, date);
    setFlightErr('');
    setSchedule(undefined);
    setDetail(undefined);
    patch({
      startDate: date,
      flightLookupExpiresAt: undefined,
      ...(arrival !== airport.arrival || airport.terminalLookedUp ? { airport: withArrival(latestAirport.current, arrival) } : {}),
      // 공항 픽업이 아닌 동안에는 아래 폼이 도착 시각을 다루지 않는다 → 조회가 채운 시각은 여기서도 결과와 함께 비운다.
      ...(airport.arrival && !arrival && state.flightArrivalTyped === false ? { flightArrivalTime: '', flightArrivalFor: '' } : {}),
    });
  };
  const lookupFlight = async () => {
    const fn = (airport.flightNumber ?? '').normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '');
    if (!fn || pending.current) return;
    pending.current = true;
    const request = generation.current;
    const current = () => mounted.current && request === generation.current && sameFlight(latestAirport.current?.flightNumber, airport.flightNumber)
      && latestDate.current === state.startDate;
    const clearResult = () => {
      setDetailTime(undefined);
      setDetail(undefined);
      lookedUp.current = { flight: airport.flightNumber, date: state.startDate, arrival: undefined };
      patch({ airport: withArrival(latestAirport.current, undefined), flightLookupExpiresAt: undefined });
    };
    setFlightLoading(true);
    setFlightErr('');
    setSchedule(undefined);
    // Keep the expiry timer active while the refresh is in flight.
    try {
      // 🔧 2026-07-18: 예약일(state.startDate) 전달 — 공공API 조회창(오늘~6일)이 있어서 서버가
      //   예약일 기준으로 창 밖(beyond_window)·과거(past_date)를 정직하게 구분해 준다.
      //   이전엔 날짜 미전달이라 매일 운항편은 '오늘' 도착정보가 미래 예약에 잘못 채워졌고,
      //   1주+ 전 예약은 무조건 "편명 없음"으로 표시됐다.
      const dateParam = state.startDate ? `&date=${encodeURIComponent(state.startDate)}` : '';
      const r = await fetch(`/api/flight-status?flightId=${encodeURIComponent(fn)}&lang=${apiLang}${dateParam}`);
      const j = await r.json().catch(() => null);
      if (!current()) return;
      setFlightErr('');
      setDetail(undefined);
      setDetailTime(undefined);
      if (r.ok && j?.ok && j.reason === 'detail_advice' && j.found === false && j.flight === null) {
        const a = j.advice;
        const clock = (value: unknown) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
        if (a && a.date === state.startDate && typeof a.flightId === 'string' && sameFlight(a.flightId, fn)
          && clock(a.scheduled) && clock(a.changed) && typeof a.arrived === 'boolean'
          && (a.suggestion === 'T1' || a.suggestion === 'T2') && freshDetail(a.expiresAt)) {
          setDetail({ ...a, flight: fn });
          // The provider's changed time is the latest estimate, not a touchdown timestamp.
          // Discard any old legacy lookup, but keep explicitly chosen terminals (even the same T1).
          lookedUp.current = { flight: fn, date: a.date, arrival: undefined };
          const draft = withArrival(latestAirport.current, undefined);
          if (!previousBookingFields.current?.arrivalTimeTyped) setDetailTime(a.changed);
          patch({ airport: draft.terminal ? draft : { ...draft, terminal: a.suggestion, terminalLookedUp: true }, flightLookupExpiresAt: a.expiresAt });
        } else {
          clearResult();
          setFlightErr(i18n.flightCheck);
        }
        return;
      }
      if (r.ok && j?.ok && j.reason === 'seasonal_schedule' && j.found === false && j.flight === null
        && j.advice?.season === 'W26' && j.advice.date === state.startDate && sameFlight(j.advice.flightId, fn)
        && typeof j.advice.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(j.advice.time)) {
        clearResult();
        setSchedule({ flight: fn, date: j.advice.date, time: j.advice.time });
        return;
      }
      if (!r.ok || !j?.ok || !j.found || !j.flight) clearResult();
      if (r.ok && j && j.ok && j.found && j.flight) {
        const f = j.flight;
        if ((f.flightId != null && !sameFlight(f.flightId, fn)) || (f.date != null && f.date !== state.startDate)) {
          clearResult();
          setFlightErr(i18n.flightCheck);
          return;
        }
        const arrival = {
          scheduledTime: f.scheduledTime, estimatedTime: f.estimatedTime,
          gate: f.gate, origin: f.origin, status: f.status, lookedUp: true,
          terminal: f.terminal === 'T1' || f.terminal === 'T2' ? f.terminal as 'T1' | 'T2' : '' as const,
        };
        lookedUp.current = { flight: airport.flightNumber, date: state.startDate, arrival };
        patch({ airport: withArrival(latestAirport.current, arrival), flightLookupExpiresAt: undefined });
      } else if (j && (j.reason === 'beyond_window' || j.reason === 'past_date')) {
        // 조회창 밖 — 편명이 틀린 게 아니라 아직/이미 조회 불가. 직접 입력 안내.
        setFlightErr(i18n.flightLookupWindow);
      } else if (!r.ok || !j || !j.ok) {
        // 서버 키미설정(500)·공공API 장애/쿼터초과(502) — "편명 없음"과 구분(사용자 입력 탓 아님).
        setFlightErr(i18n.flightLookupError);
      } else {
        setFlightErr(i18n.flightCheck);
      }
    } catch {
      if (!current()) return;
      clearResult();
      setFlightErr(i18n.flightLookupError);
    } finally {
      pending.current = false;
      setFlightLoading(false);
    }
  };

  const langCode: 'ko' | 'en' | 'ja' | 'zh' =
    language === 'ko' ? 'ko' : language === 'ja' ? 'ja' : language === 'zh' ? 'zh' : 'en';

  // ── BookingInfoForm 표시 텍스트 (가격은 quote.subtotalKRW 파생만 — P311 재계산 금지) ──────
  const subtotalKRW = quote && !quote.needsCustomQuote ? quote.subtotalKRW : 0;
  const baseChargeKRW = quote ? quote.vehicleChargeKRW : 0;
  const totalStr = subtotalKRW > 0 ? formatKRW(subtotalKRW) : '—';
  const usdStr = subtotalKRW > 0 ? formatCharterUSD(subtotalKRW) : '';
  const baseStr = baseChargeKRW > 0 ? formatKRW(baseChargeKRW) : '—';
  // 5단계 요약 제목 — 내부 이름(seoul-central)·한글 이름 대신 화면 언어 이름.

  // 🔧 2026-07-18: 결제 정보 카드 내역 행 — 이전엔 기본요금 1줄+총액만 렌더돼 옵션(면허가이드
  //   ₩300,000 등)·야간할증·멀티데이 할인이 총액에 숨은 채 "₩124,800 인데 총액 ₩424,800" 처럼
  //   설명 없는 차액으로 보였다. quote 파생 표시 전용 (P311 재계산 금지).
  //   라벨 4언어 = charterExtras.charterAddonLabel 사전 하나(Step6 영수증과 공용, 버튼 이름과 같음).
  //   2026-12-12 K2: 여기 따로 두던 사본 사전을 지웠다 — 한쪽만 고쳐 이름이 갈라지던 자리.
  const addonLabel = (key: string, fallback: string): string => charterAddonLabel(key, langCode, fallback);
  const nightLabel = charterAddonLabel('night', langCode);
  const mdDiscountLabel = { ko: '멀티데이 할인', en: 'Multi-day discount', ja: '複数日割引', zh: '多日折扣' }[langCode];
  const extraRows = quote && !quote.needsCustomQuote
    ? [
        ...quote.addons.map((a) => ({ key: a.key, label: `+ ${addonLabel(a.key, a.label)}${a.key === 'licensed_guide' && guideDays > 1 ? ` × ${guideDays}` : ''}`, value: formatKRW(a.amountKRW) })),
        ...(quote.surchargeKRW > 0
          ? [{ key: 'night', label: `+ ${nightLabel} ${quote.surchargePercent}%`, value: formatKRW(quote.surchargeKRW) }]
          : []),
        ...(quote.multiDayDiscountKRW > 0
          ? [{ key: 'md_discount', label: `− ${mdDiscountLabel} ${quote.multiDayDiscountPercent}%`, value: `−${formatKRW(quote.multiDayDiscountKRW)}`, negative: true }]
          : []),
      ]
    : [];
  // 2026-12-23: 공항에서 타는 손님에게 '미팅 장소'라고 물으면 공항 안 만나는 곳으로 읽힌다 — 받으려는 값은 내려 줄 호텔이다.
  const meetingLabel = charterAddressIsDropoff(state)
    ? { ko: '호텔 또는 내릴 주소', en: 'Hotel or drop-off address', ja: 'ホテルまたは降車先の住所', zh: '酒店或下车地址' }[langCode]
    : (language === 'ko' ? '픽업 장소' : language === 'ja' ? 'ピックアップ場所' : language === 'zh' ? '上车地点' : 'Pickup location');

  const terminalNote = (t: string) => ({
    ko: `항공편 조회에는 ${t}로 나옵니다. 고른 터미널이 맞는지 확인해 주세요.`,
    en: `The flight lookup shows ${t}. Please check that your terminal is right.`,
    ja: `便名検索では${t}と表示されています。選んだターミナルをご確認ください。`,
    zh: `航班查询显示为${t}。请确认所选航站楼是否正确。`,
  }[langCode]);

  const missing = charterStep5Missing(state, termsAgreed === true);

  // BookingInfoForm 입력값 → WizardState patch (가격 무영향 필드만 매핑).
  //   영문 성·이름 → customerName 결합 / phone 은 onPhoneChange 로 별도 controlled /
  //   미팅장소·메모 → 매핑 / 메신저 → customerMessenger / 항공편·수하물 → state.airport (공항 서비스 시).
  // ⚠️ 비파괴(non-destructive): BookingInfoForm 은 마운트 시 빈 f 로 onFieldsChange 를 1회 emit 하므로
  //   값이 빈 필드를 그대로 patch 하면 프로필 prefill(customerName 등)을 덮어쓴다. → 첫 emit 은 보호.
  //   항공편(flightNumber)은 실제 변경·삭제 시 동기화하고 조회 도착정보(arrival)는 무효화한다.
  //   무관한 필드 변경에서는 arrival·terminal·luggage 를 보존한다.
  const previousBookingFields = useRef<BookingFormData | null>(null);
  const handleFieldsChange = (d: BookingFormData) => {
    const previous = previousBookingFields.current;
    previousBookingFields.current = d;
    const next: Partial<WizardState> = {};
    const fullName = `${d.lastName} ${d.firstName}`.trim();
    // 2026-10-18 P2: 첫 emit 은 저장된 split 성·이름(=폼 seed)과 비교 — 복원 emit 은 무해,
    //   split 필드 없는 레거시 draft/프로필의 customerName 은 보존 (combined 를 split 하지 않음).
    const nameChanged = previous
      ? d.lastName !== previous.lastName || d.firstName !== previous.firstName
      : d.lastName !== (state.customerLastName !== undefined ? state.customerLastName : '')
        || d.firstName !== (state.customerFirstName !== undefined ? state.customerFirstName : '');
    if (nameChanged) {
      next.customerLastName = d.lastName;
      next.customerFirstName = d.firstName;
      next.customerName = d.lastName && d.firstName ? fullName : '';
    }
    // 2026-12-23: 적었다가 지운 것도 넘긴다(옛 값이 예약 메모로 나갔다). 첫 emit 의 빈 값은 저장분을 덮지 않는다.
    if (d.messengerId || previous?.messengerId) next.customerMessenger = d.messengerId ? `${d.messenger}: ${d.messengerId}` : '';
    if (d.notes || previous?.notes) next.notes = d.notes;
    // MEDIUM fix (2026-06-29): email·meetingPlace silent drop 방지 (BookingInfoForm 필수 수집분).
    // 2026-12-23: 적었다가 지운 것도 넘긴다(옛 값이 남아 빈 필수 칸으로 결제까지 갔다). 첫 emit 의 빈 값은 저장분을 덮지 않는다.
    if (d.email || previous?.email) next.customerEmail = d.email;
    if (d.meetingPlace || previous?.meetingPlace) next.meetingPlace = d.meetingPlace;
    if (isAirport) {
      if (d.arrivalTime || previous?.arrivalTime) { next.flightArrivalTime = d.arrivalTime; next.flightArrivalFor = d.arrivalTimeFor; next.flightArrivalTyped = d.arrivalTimeTyped; }
      const lugTotal = d.lugSmall + d.lugMedium + d.lugLarge;
      // 첫 emit 은 저장된 편명(=폼 seed)과 비교 — 같은 편명 복원 시 arrival·terminal·luggage 보존.
      const flightInputChanged = previous
        ? d.flightNo !== previous.flightNo
        : d.flightNo !== (airport.flightNumber || '');
      // 2026-12-15: 수량은 Counter 를 실제로 바꾼 emit 에서만 쓴다. 첫 emit 은 저장값(=initialLuggage seed)의
      //   복원이라 무해 — 레거시 부분 데이터({ large: 5 })도 그대로 둔다. 마지막 캐리어를 0 으로 내리면
      //   luggage 를 지워 차량 안내·결제 요약이 같은 0 을 본다(예전엔 0 이 무시돼 옛 수량이 남았다).
      const changedFlight = flightInputChanged && !sameFlight(d.flightNo, airport.flightNumber);
      if (changedFlight) {
        generation.current++;
        setDetailTime(undefined);
        setSchedule(undefined);
        setDetail(undefined);
        setFlightErr('');
        next.flightLookupExpiresAt = undefined;
      }
      const luggageChanged = !!previous && (d.lugSmall !== previous.lugSmall
        || d.lugMedium !== previous.lugMedium || d.lugLarge !== previous.lugLarge);
      if (flightInputChanged || luggageChanged) {
        next.airport = {
          // 편명이 바뀌면 이전 조회결과 무효화 (사용자가 다시 조회하도록). #1012 동작과 동일.
          //   적는 모양만 고친 것(KE 085 → KE085 → KE85)은 같은 비행기라 그대로 둔다(arrivalFor).
          ...(flightInputChanged && !changedFlight ? { ...airport, flightNumber: d.flightNo } : flightInputChanged ? withArrival({ ...airport, flightNumber: d.flightNo }, arrivalFor(d.flightNo, state.startDate)) : airport),
          ...(luggageChanged
            ? { luggage: lugTotal > 0 ? { small: d.lugSmall, medium: d.lugMedium, large: d.lugLarge } : undefined }
            : {}),
        };
      }
    }
    if (Object.keys(next).length > 0) patch(next);
  };

  return (
    <div className="charter-funnel-step-body space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {/* 날짜 */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
          <Label id={startDateLabelId}>{i18n.date}</Label>
          <input type="date" min={minDate}
            aria-labelledby={startDateLabelId}
            value={state.startDate ?? ''}
            onChange={e => changeDate(e.target.value)}
            className={inputCls}
            style={{ colorScheme: 'dark' }} />
        </div>

        {/* batch 9 fix (B9-1+B9-2): 픽업 시각 직접 입력 — Step 3 select 에서 이동.
            type="time" 으로 30분 단위 제약 없이 자유 입력. 야간 할증 자동 계산. */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
          <Label id={pickupTimeLabelId}>{i18n.bookingPickupTimeLabel}</Label>
          <input
            type="time"
            aria-labelledby={pickupTimeLabelId}
            // 오늘을 골랐으면 마감선 이전 시각은 브라우저 단에서도 못 고르게 한다.
            min={isToday && minPickupToday ? minPickupToday : undefined}
            value={pickup}
            onChange={e => {
              const t = e.target.value;
              patch({ pickupTime: t, options: { ...state.options, night: deriveNightFromPickup(t) === true } });
            }}
            placeholder="HH:mm"
            className={inputCls}
            style={{ colorScheme: 'dark' }} />
          <p className="charter-funnel-field-help text-[11px] text-white/45 mt-2 px-1 leading-snug">
            {i18n.bookingCutoffNote(cutoffHours)}
          </p>
        </div>
      </div>

      {/* 마감 초과 — 배너만 띄우고 통과시키던 것을 실제 차단으로 (canAdvance 게이트와 연동).
          input min 은 브라우저가 무시할 수 있어(수기 입력·자동완성) 여기서 한 번 더 잡는다. */}
      {pastCutoff && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200 flex items-start gap-2">
          <span className="text-base leading-none">⛔</span>
          <span>{i18n.bookingClosedMessage(cutoffHours)}</span>
        </div>
      )}

      {dayBlocked && (
        <div data-testid="charter-blocked-day-note" role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200 flex items-start gap-2">
          <span className="text-base leading-none" aria-hidden="true">⛔</span>
          <span>{BLOCKED_DAY_NOTE[langCode]}</span>
        </div>
      )}

      {/* 휴무 안내 — 날짜 칸은 특정 요일을 못 막으므로 고르기 전부터 알리고, 쉬는 날이면 진행을 막는다(canAdvance). */}
      {closedNote && (
        <div data-testid="charter-closed-day-note"
          role={closedDay ? 'alert' : undefined}
          className={closedDay
            ? 'rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200 flex items-start gap-2'
            : 'charter-funnel-note charter-funnel-note-neutral rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[13px] text-white/60 flex items-start gap-2'}>
          <span className="text-base leading-none" aria-hidden="true">{closedDay ? '⛔' : '📅'}</span>
          <span>{closedNote[langCode]}
            {closedDay && courseSwap(productType, startDate) && <a className="mt-2 block underline font-semibold" data-testid="charter-swap-tour-link" href="/tours/dmz-paju-tour">{SWAP_TOUR_LINK[langCode]}</a>}
          </span>
        </div>
      )}

      {access && (
        <div data-testid="charter-access-note"
          className="charter-funnel-note charter-funnel-note-neutral rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[13px] text-white/60 flex items-start gap-2">
          <span className="text-base leading-none" aria-hidden="true">🚌</span>
          <span>{access[langCode]}</span>
        </div>
      )}

      {/* 배차 실패 시 자동취소 고지 — 결제 전에 반드시 보이게 (운영자 2026-07-28). */}
      <div className="charter-funnel-note charter-funnel-note-neutral rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[13px] text-white/60 flex items-start gap-2">
        <span className="text-base leading-none">🚐</span>
        <span>{i18n.dispatchFailAutoCancelNote}</span>
      </div>

      {isTransfer && (
        <div>
          <Label>{i18n.tripTypeLabel}</Label>
          <div className="grid grid-cols-2 gap-2">
            {(['oneway', 'roundtrip'] as const).map(tt => {
              const selected = (state.tripType ?? 'oneway') === tt;
              return (
                <button key={tt} type="button"
                  aria-pressed={selected}
                  onClick={() => { if (!selected) patch({ tripType: tt }); }}
                  className={`py-3 px-3 rounded-xl text-sm font-medium border transition-colors ${selected ? 'border-[#B668FC] bg-[#B668FC]/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-[#B668FC]/40'}`}>
                  {tt === 'oneway' ? i18n.tripOneway : i18n.tripRoundtrip}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isMulti && (
        <>
          <div>
            <Label id={returnDateLabelId}>{i18n.returnDate}</Label>
            <input type="date" min={state.startDate ?? today}
              aria-labelledby={returnDateLabelId}
              value={state.endDate ?? ''}
              onChange={e => patch({ endDate: e.target.value })}
              onBlur={e => { if (e.currentTarget.validity.rangeUnderflow) patch({ endDate: '' }); }}
              className={inputCls} />
          </div>

          {/* multi_day 숙소 위치 */}
          <div>
            <Label>{i18n.lodgingLabel}</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(['seoul', 'local', 'daily_return'] as LodgingLocation[]).map(loc => {
                const selected = state.lodgingLocation === loc;
                const text = loc === 'seoul' ? i18n.lodgingSeoul : loc === 'local' ? i18n.lodgingLocal : i18n.lodgingDailyReturn;
                return (
                  <button key={loc} type="button"
                    aria-pressed={selected}
                    onClick={() => patch({ lodgingLocation: loc })}
                    className={`py-3 px-3 rounded-xl text-sm font-medium border transition-colors ${selected ? 'border-[#B668FC] bg-[#B668FC]/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-[#B668FC]/40'}`}>
                    {text}
                  </button>
                );
              })}
            </div>
            <p className="charter-funnel-field-help text-xs text-white/55 mt-2">{i18n.lodgingNote}</p>
          </div>
        </>
      )}

      {/* ICN 공항 터미널 선택 — canAdvance 게이트(origin==='ICN' 시 terminal 필수)용.
          BookingInfoForm 은 터미널 입력이 없으므로 여기서 유지. 편명·수하물은 BookingInfoForm 이 수집.
          #1012 항공편 조회 시 도착 터미널 자동 선택도 여기 버튼에 반영됨. */}
      {isAirport && isICN && (
        <div>
          <Label>{i18n.terminal}</Label>
          <div className="grid grid-cols-2 gap-2">
            {(['T1', 'T2'] as const).map(t => (
              <button key={t} type="button"
                aria-pressed={airport.terminal === t}
                onClick={() => patchAirport({ terminal: t, terminalLookedUp: undefined })}
                className={`py-3 rounded-xl text-sm font-bold border ${airport.terminal === t ? 'border-[#B668FC] bg-[#B668FC]/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/60'}`}>
                {t}
              </button>
            ))}
          </div>
          {/* 조회 결과가 손님이 고른 터미널과 다르면 바꾸지 않고 알리기만 한다. 바꾸려면 위 단추를 누르면 된다. */}
          <div role="status">
            {arr?.terminal && airport.terminal && arr.terminal !== airport.terminal && (
              <p data-testid="charter-terminal-check" className="charter-funnel-note text-xs text-amber-300 mt-2">{terminalNote(arr.terminal)}</p>
            )}
          </div>
        </div>
      )}

      {/* 옵션 (가격 가산 — useQuoteCalculator 가 읽음. BookingInfoForm hideAddons 와 별개) */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
        <Label>{i18n.addons}</Label>
        <div className="flex flex-wrap gap-2">
          {/* 2026-12-07 운영자: 스프린터 가이드도 선택 → 모든 차종에 같은 가이드 옵션. */}
          <OptionPill label={i18n.licensedGuide} sub={`+₩${EXTRA_CHARGES.englishGuidePerDay.toLocaleString('ko-KR')}${guideDays > 1 ? ` × ${guideDays}` : ''}`}
            checked={!!state.options?.licensedGuide} onChange={v => patch({ options: { ...state.options, licensedGuide: v } })} />
          <OptionPill label={i18n.picket} sub={`+₩${EXTRA_CHARGES.airportPicketService.toLocaleString('ko-KR')}`}
            checked={!!state.options?.airportPicket} onChange={v => patch({ options: { ...state.options, airportPicket: v } })} />
          <OptionPill label={i18n.childSeat} sub={`+₩${EXTRA_CHARGES.childSeatPerTrip.toLocaleString('ko-KR')}`}
            checked={!!state.options?.childSeat} onChange={v => patch({ options: { ...state.options, childSeat: v } })} />
        </div>
        {isNight && (
          <p className="charter-funnel-note text-xs text-amber-300 mt-3">⚠ {i18n.nightWarn(EXTRA_CHARGES.nightSurchargePercent)}</p>
        )}
      </div>

      {/* 트립닷컴식 예약정보 (방법 A) — 이름/연락처/메신저/미팅장소/항공편/수하물/메모 입력 UI.
          결제·가격·약관 게이트는 wizard 가 소유 — BookingInfoForm 은 입력 UI 만 제공.
          phone 은 state.customerPhone controlled, 약관은 termsAgreed SSOT 동기, addon/할인/CTA 숨김.
          SMS 본인인증(BookingConsent)은 제거 (2026-06-30 운영자) — footerSlot 미전달 (결제 버튼은 wizard nav 가 소유).
          flightLookupSlot 에 #1012 /api/flight-status 조회 버튼 + 도착정보 표시.
          phone placeholder: placeholderPhone 미전달 → 기본값 '+82 10 1234 5678'(국가코드 포함) 사용.
            wizard i18n.customerPhonePlaceholder ko='010-1234-5678'(국가코드 無)는 외국인이 +82 칸 믿고
            국내번호 입력 → SMS 오발송하는 바로 그 문제를 재유발하므로 의도적으로 안 씀. */}
      {state.vehicle === 'bus' && (
        <p data-testid="charter-bus-inquiry-note" className="charter-funnel-note mb-3 text-xs leading-relaxed text-amber-300">⚠ {BUS_INQUIRY_NOTE[langCode]}</p>
      )}
      <div className="rounded-[24px] border border-white/10 bg-white/[0.025] p-3 sm:p-4">
        <BookingInfoForm
          eyebrow={i18n.step5}
          title={state.destName || resolveDestinationKeyLabel(state.destinationKey, language, state.destinationCustom)}
          dateText={state.startDate ? `${state.startDate}${pickup ? ` ${pickup}` : ''}${charterEndDateSuffix(state)}` : '-'}
          paxText={paxWithUnit(state.paxCount, i18n.maxUnit)}
          isAirport={isAirport}
          meetingLabel={meetingLabel}
          baseStr={baseStr}
          meetingStr=""
          childSeatStr=""
          totalStr={totalStr}
          usdStr={usdStr}
          ctaLabel={i18n.payProceed}
          lang={langCode}
          phone={state.customerPhone ?? ''}
          onPhoneChange={(v) => patch({ customerPhone: v })}
          externalAgreeAll={termsAgreed}
          onAgreeAllChange={onTermsChange}
          onMarketingChange={onMarketingChange}
          initialMarketing={marketingConsent}
          // 2026-11-21: Step4 의 아이 수 — 1명 이상이면 보호자 동의가 필수 동의(termsAgreed)에 묶인다.
          childCount={state.childCount ?? 0}
          initialGuardian={guardian}
          onGuardianChange={onGuardianChange}
          onFieldsChange={handleFieldsChange}
          // 2026-10-18 P2: Step6 → Step5 재마운트 시 성·이름·편명·이메일·메신저 표시 복원 (마운트 1회 seed).
          initialLastName={state.customerLastName}
          initialFirstName={state.customerFirstName}
          initialFlightNo={airport.flightNumber}
          initialEmail={state.customerEmail}
          initialMeetingPlace={state.meetingPlace}
          initialMessenger={state.customerMessenger}
          initialNotes={state.notes}
          initialArrivalTime={state.flightArrivalTime}
          initialArrivalTimeFor={state.flightArrivalFor}
          initialArrivalTimeTyped={state.flightArrivalTyped}
          initialLuggage={airport.luggage}
          // 2026-12-16: 수하물 → 차량 수 권장 안내를 캐리어 카운터 바로 아래로 옮김(모바일에서 ~1500px 위 옵션 칸에 떠 안 보이던 문제).
          luggageNoteSlot={isAirport ? (() => {
            const lug = state.airport?.luggage || {};
            const total = (lug.small || 0) + (lug.medium || 0) + (lug.large || 0);
            const over = needsSprinterForLuggage(total);
            return (
              <p data-testid="charter-luggage-vehicle-note" role="status" aria-live="polite" aria-atomic="true"
                className={`charter-funnel-field-help text-[13px] mt-2 px-1 leading-snug ${over ? 'text-amber-300' : 'text-white/70'}`}>
                {over ? '⚠ ' : ''}{luggageAdvice({ lang: langCode, total, vehicle: state.vehicle })}
              </p>
            );
          })() : undefined}
          // 🔧 2026-07-18: 옵션·야간할증·할인 내역 행 (표시 전용, quote 파생 — 총액 차액 설명).
          extraRows={extraRows}
          hideAddons
          hideDiscount
          hideCta
          onSubmit={() => { /* 결제는 wizard nav 의 결제 버튼이 담당 (PaymentPanel) */ }}
          footerSlot={footerSlot}
          // 🔧 2026-07-18: 조회 버튼은 인천공항(ICN)만 — 백엔드(B551177)가 인천공항 데이터 전용이라
          //   김포/부산/제주/대구 출발에선 100% 실패하던 버튼을 숨김(편명 수동 입력은 그대로 가능).
          flightLookupSlot={charterAddressIsDropoff(state) ? (
            <div>
              {isICN && (<>
              <button type="button" onClick={lookupFlight}
                disabled={flightLoading || !(airport.flightNumber ?? '').trim()}
                className="min-h-[44px] w-full px-4 py-2.5 rounded-xl text-sm font-bold border border-[#B668FC] bg-[#B668FC]/15 text-white disabled:opacity-40">
                {flightLoading ? '…' : i18n.flightLookup}
              </button>
              <p className="charter-funnel-field-help text-[11px] text-white/45 mt-1.5">{i18n.flightLookupHint}</p>
              {/* 조회 오류/결과 안내 — 항상 렌더되는 live region 안에서 내용만 바뀌게 해 스크린리더가 읽는다. */}
              <div aria-live="polite">
                {!flightLoading && detail && detail.date === state.startDate && sameFlight(detail.flight, airport.flightNumber) && (
                  <p className="charter-funnel-note text-[11px] mt-1">
                    {detail.arrived && (language === 'ko' ? '도착 처리됨 · ' : language === 'ja' ? '到着済み · ' : language === 'zh' ? '已到达 · ' : 'Reported arrived · ')}
                    {language === 'ko' ? '예정' : language === 'ja' ? '予定' : language === 'zh' ? '计划' : 'Scheduled'} {detail.scheduled}
                    {detail.changed !== detail.scheduled && <>
                      {' · '}{language === 'ko' ? '변경 안내' : language === 'ja' ? '変更情報' : language === 'zh' ? '变更信息' : 'Updated estimate'} {detail.changed}
                    </>}
                    {' · '}{detail.suggestion && detail.suggestion + ' — '}
                    {language === 'ko' ? '픽업 터미널을 직접 확인해 주세요.' : language === 'ja' ? 'お迎えのターミナルをご確認ください。' : language === 'zh' ? '请确认接机航站楼。' : 'Please verify the pickup terminal.'}
                  </p>
                )}
                {schedule && schedule.date === state.startDate && sameFlight(schedule.flight, airport.flightNumber) && (
                  <p className="charter-funnel-note text-[11px] mt-1">
                    {language === 'ko' ? '시즌 예정 시각' : language === 'ja' ? '季節ダイヤの予定時刻' : language === 'zh' ? '航季计划时间' : 'Seasonal schedule'} · {schedule.time}
                    {' · '}{language === 'ko' ? '변경될 수 있어요. 항공권을 확인해 주세요.' : language === 'ja' ? '変更の可能性があります。航空券をご確認ください。' : language === 'zh' ? '可能变更，请核对机票。' : 'May change. Check your ticket.'}
                  </p>
                )}
                {flightErr && <p className="charter-funnel-note text-[11px] text-amber-300 mt-1">{flightErr}</p>}
                {arr?.lookedUp && (
                  <div className="charter-funnel-note mt-2 px-3 py-2 rounded-xl bg-[#B668FC]/10 border border-[#B668FC]/25 text-[12px] text-white/85">
                    ✈ {i18n.flightArrivalLabel} <b>{arr.estimatedTime || arr.scheduledTime}</b>
                    {arr.origin ? ` · ${arr.origin}` : ''}{arr.gate ? ` · Gate ${arr.gate}` : ''}
                    {arr.status ? ` · ${arr.status}` : ''}
                  </div>
                )}
              </div>
              </>)}
              {/* 도착 시각 칸 바로 아래. 조회 단추가 없는 공항도 도착 시각은 적는다. */}
              <PickupArrivalNote state={state} patch={patch} language={langCode} nightWarning={i18n.nightWarn(EXTRA_CHARGES.nightSurchargePercent)} />
            </div>
          ) : undefined}
          externalArrivalTime={isAirport ? (arr?.estimatedTime || arr?.scheduledTime || (isICN ? detailTime : undefined)) : undefined}
        />
      </div>

      {/* 2026-12-23: "다음"이 꺼져 있기만 하고 이유가 없었다 → 남은 필수 칸을 말로 알려 준다. */}
      <div aria-live="polite">
        {missing.length > 0 && (
          <p data-testid="charter-step5-missing" className="charter-funnel-note charter-funnel-note-neutral text-[13px] leading-relaxed text-white/70">
            <b>{STEP5_MISSING_TITLE[langCode]}</b>
            {': '}
            {missing.map((field) => (field === 'address' ? meetingLabel : STEP5_FIELD_LABEL[field][langCode])).join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}

const inputCls = 'charter-funnel-control w-full px-4 py-3.5 rounded-2xl border border-white/10 bg-black/15 text-white/90 text-sm outline-none transition-colors focus:border-[#B668FC]/55 focus:bg-black/20';

function Label({ children, id }: { children: React.ReactNode; id?: string }) {
  return <p id={id} className="charter-funnel-field-label text-xs uppercase tracking-wider text-white/55 mb-2 font-semibold">{children}</p>;
}

function OptionPill({ label, sub, checked, onChange }: { label: string; sub: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={`charter-funnel-option-label flex min-h-[46px] items-center gap-2 rounded-2xl border px-4 py-2.5 text-sm font-medium transition-colors ${
        checked ? 'border-[#B668FC] bg-[#B668FC]/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-[#B668FC]/40'
      }`}
    >
      <span className={`w-4 h-4 rounded border ${checked ? 'border-[#B668FC] bg-[#B668FC]' : 'border-white/30'} flex items-center justify-center shrink-0`}>
        {checked && <span className="w-1.5 h-1.5 rounded-sm bg-white" />}
      </span>
      <span>{label}</span>
      <span className="charter-funnel-option-sub text-white/55 text-xs">{sub}</span>
    </button>
  );
}
