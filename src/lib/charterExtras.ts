// charterExtras.ts — 차터 옵션(면허가이드·픽켓·카시트)·야간할증 프론트 계산.
//
// 🔴 청구 정본 = api/_shared/charter-extras.js (createPaypalOrder / resolve-line-item 가산).
//   이 모듈은 그 미러 — resolveProductType(결제 표시가)·useQuoteCalculator(견적 표시)가 소비해
//   표시가==청구가(P311)를 유지한다. 변경 시 두 곳 동기 필수 —
//   tests/unit/charter-extras-parity.test.ts 가 가드.
//
// 규칙 (서버와 동일):
//   - 모든 차종(staria/staria_9/sprinter): licensedGuide 선택 시에만 englishGuidePerDay 가산.
//     (2026-12-07 운영자: 스프린터 가이드도 선택. 예전 sprinter 자동 guide_required 가산은 없앰.)
//     여러 날 차터는 하루 값 × 일수(guideDays).
//   - airportPicket / childSeat: 정액 가산.
//   - night: 코어(차량 운임)만 × nightSurchargePercent% 반올림. 옵션(가이드·픽켓·카시트)은
//     할증 없이 정액으로 총액에 한 번만 더한다 (2026-12-15 운영자 결정).
import { dispatchArea, STOP_REGION_UNKNOWN } from '../../api/_shared/dispatch-area.js';
import { EXTRA_CHARGES } from '@/data/charterPricing';
import type { WizardState, QuoteAddon } from '@/components/charter/types';

export interface CharterExtras {
  addons: QuoteAddon[];
  addonsKRW: number;
  surchargeKRW: number;
  surchargePercent: number;
  totalKRW: number;
}

const EMPTY: CharterExtras = { addons: [], addonsKRW: 0, surchargeKRW: 0, surchargePercent: 0, totalKRW: 0 };

/** 픽업시각(HH:mm) → 야간 여부(EXTRA_CHARGES.nightFrom ~ nightLast). 서버 api/_shared/charter-extras.js deriveNightFromPickup 미러.
 *  유효 시각 아니면 null. */
export function deriveNightFromPickup(pickupTime: string | null | undefined): boolean | null {
  const m = String(pickupTime || '').match(/^([01]\d|2[0-3]):[0-5]\d/);
  if (!m) return null;
  return m[0] >= EXTRA_CHARGES.nightFrom || m[0] <= EXTRA_CHARGES.nightLast;
}

/** night 를 pickupTime 에서 재파생한 options — 서버(createPaypalOrder)가 청구 시 동일 override 를
 *  하므로 표시측도 이 함수를 거쳐야 표시가==청구가. (2026-07-18 재점검: 결제패널 시간 edit 등
 *  options.night 갱신을 놓치는 writer 가 생겨도 여기서 구조적으로 봉합.) */
export function withDerivedNight(
  options: WizardState['options'] | null | undefined,
  pickupTime: string | null | undefined,
): WizardState['options'] {
  const base = options || {};
  const derived = deriveNightFromPickup(pickupTime);
  if (derived === null) return base;
  return { ...base, night: derived };
}

/** 온라인으로 값을 내는 가장 긴 차터. 서버는 30일까지만 센다 → 더 길면 화면도 값을 내지 않고 상담으로 보낸다. */
export const MAX_CHARTER_DAYS = 30;

/** 여러 날 차터의 일수(첫날·마지막 날 포함) — 화면의 모든 계산이 이 함수로 센다. 날짜를 덜 골랐으면 하루. */
export function charterTripDays(state: Pick<WizardState, 'startDate' | 'endDate'>): number {
  const nights = Math.round((new Date(state.endDate || '').getTime() - new Date(state.startDate || '').getTime()) / 86_400_000);
  return Math.max(1, (nights || 0) + 1);
}

/** 옵션·야간할증 KRW — 야간할증 기준액 = coreKrw(코어 상품가)만. 서버 charterExtrasKrw 미러. */
export function charterExtrasKrw(
  coreKrw: number | null | undefined,
  _vehicle: string | null | undefined, // 차종별 가산 없음(가이드도 선택) — 서버 시그니처와 맞추려 남김
  options: WizardState['options'] | null | undefined,
  guideDays = 1, // 여러 날 차터만 일수를 넘긴다
): CharterExtras {
  const core = Number(coreKrw);
  if (!Number.isFinite(core) || core <= 0) return EMPTY;
  const opt = options || {};

  const addons: QuoteAddon[] = [];
  if (opt.licensedGuide === true) {
    addons.push({ key: 'licensed_guide', label: '면허 가이드 (영/일/중)', amountKRW: (EXTRA_CHARGES.englishGuidePerDay || 300_000) * guideDays });
  }
  if (opt.airportPicket === true) addons.push({ key: 'airport_picket', label: '이름 팻말(마중)', amountKRW: EXTRA_CHARGES.airportPicketService || 20_000 });
  if (opt.childSeat === true) addons.push({ key: 'child_seat', label: '카시트', amountKRW: EXTRA_CHARGES.childSeatPerTrip || 20_000 });

  const addonsKRW = addons.reduce((s, a) => s + a.amountKRW, 0);
  const nightPct = EXTRA_CHARGES.nightSurchargePercent || 20;
  const isNight = opt.night === true;
  const surchargeKRW = isNight ? Math.round(core * (nightPct / 100)) : 0;

  return {
    addons,
    addonsKRW,
    surchargeKRW,
    surchargePercent: isNight ? nightPct : 0,
    totalKRW: addonsKRW + surchargeKRW,
  };
}

/** 옵션 행 4언어 라벨 — Step5 결제 카드·Step6 영수증(MultiDay/Transfer/Tour) 공용 사전 (하나뿐).
 *  2026-12-12 K2: 옵션 버튼(locale charterWizard.licensedGuide/picket/childSeat)과 같은 이름.
 *  tests/unit/charter-addon-label-single-source.test.tsx 가 버튼 글자와 같은지 잠근다. */
const ADDON_LABELS: Record<string, Record<'ko' | 'en' | 'ja' | 'zh', string>> = {
  licensed_guide: { ko: '면허 가이드 (영/일/중)', en: 'Licensed guide (EN/JA/ZH)', ja: '公認ガイド (英/日/中)', zh: '持证导游 (英/日/中)' },
  guide_required: { ko: '면허 가이드 동행 (법적 필수)', en: 'Licensed guide (legally required)', ja: '公認ガイド同行（法定必須）', zh: '持证导游随行（法定必须）' },
  airport_picket: { ko: '이름 팻말(마중)', en: 'Name sign (meet & greet)', ja: 'お出迎えネームボード', zh: '接机牌' },
  child_seat: { ko: '카시트', en: 'Child seat', ja: 'チャイルドシート', zh: '儿童座椅' },
  night: { ko: '야간 할증', en: 'Night surcharge', ja: '夜間割増', zh: '夜间附加费' },
};

export function charterAddonLabel(key: string, language: string | null | undefined, fallback?: string): string {
  const lang = (language === 'ko' || language === 'ja' || language === 'zh') ? language : 'en';
  const entry = ADDON_LABELS[key];
  return entry ? entry[lang] : (fallback || key);
}

/**
 * 돈을 낸 선택 항목을 예약 메모에 한 조각으로 남긴다. 서버는 options 를 값 계산에만 쓰고 저장하지 않아서,
 * 이 조각이 없으면 운영자도 기사도 손님이 가이드·팻말·카시트를 산 것을 모른다(2026-12-19).
 * 투어 예약창의 'Add-ons: …' 와 같은 머리 — 확인 메일의 "요청 받음" 줄도 이 머리를 읽는다. 가격 키 아님.
 */
export function charterAddOnMemo(options: WizardState['options'] | null | undefined): string {
  const o = options || {};
  const keys = [o.licensedGuide === true && 'licensed_guide', o.airportPicket === true && 'airport_picket', o.childSeat === true && 'child_seat'].filter(Boolean);
  return keys.length ? `Add-ons: ${keys.join(', ')}` : '';
}

/**
 * 손님이 고른 경유지 이름을 예약 메모에 한 조각으로 남긴다. 좌표는 값 계산에만 쓰이고 저장되지 않아서,
 * 이 조각이 없으면 운영자도 기사도 어디를 들르는지 모른다(2026-12-23). 배차 글이 이 머리를 읽어 주차·쉬는 날을 붙인다. 가격 키 아님.
 * 이름 뒤에 주소에서 읽은 지역을 [춘천]처럼 적는다. 명동은 서울에도 춘천에도 있다.
 */
export function charterStopsMemo(state: Pick<WizardState, 'service' | 'waypoints'>): string {
  // 경유지 칸은 이 두 가지에만 있다. 서비스를 바꾸면 옛 경유지가 남아 있을 수 있다.
  if (state.service !== 'transfer' && state.service !== 'multi_day') return '';
  const names = (state.waypoints || []).map((w) => {
    const name = (w.name || w.address || '').replace(/[|,[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    return name && `${name} [${dispatchArea(w.address) || STOP_REGION_UNKNOWN}]`;
  }).filter(Boolean);
  return names.length ? `Stops: ${names.join(', ')}` : '';
}

/** createPaypalOrder body.options 페이로드 — boolean true 만 전달 (서버 sanitize 와 동형). */
export function charterOptionsBody(options: WizardState['options'] | null | undefined): {
  licensedGuide: boolean; airportPicket: boolean; childSeat: boolean; night: boolean;
} {
  const o = options || {};
  return {
    licensedGuide: o.licensedGuide === true,
    airportPicket: o.airportPicket === true,
    childSeat: o.childSeat === true,
    night: o.night === true,
  };
}
