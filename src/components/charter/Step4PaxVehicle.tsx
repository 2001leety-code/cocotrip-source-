// Step 4: 인원 (어른/아이) + 차종 자동 추천 · i18n
// 2026-06-30: 차종 4종 — staria(프리미엄 비즈니스 캡틴시트) / staria_9(9인승) / sprinter / bus.
//   staria·staria_9 = 즉시결제, sprinter = 가이드 선택(Step5 옵션, 2026-12-07), bus = 가이드 안내(legalGuideWarn). vip(의전) 선택지 제거.
import { useId, useState } from 'react';
import { Car, Bus, AlertTriangle, Minus, Plus, Users } from 'lucide-react';
import { VEHICLE_TYPES } from '@/data/charterPricing';
import { VEHICLE_GALLERY } from '@/data/vehicleImages';
import type { WizardState, VehicleType } from './types';
import { getWizardI18n } from './wizard-i18n';
import { BUS_INQUIRY_NOTE, recommendVehicle, vehiclePassengerCap } from './vehicleInfo';

// 차종 실차 사진 갤러리 — hero 1장 + 썸네일 클릭 전환. (차종 바뀌면 key 로 리셋)
// 썸네일은 이미지뿐이라 접근 이름이 없었다 → 차종명(4언어) + "n/총" 으로 이름, 현재 사진은 aria-pressed.
function VehicleGallery({ images, name }: { images: string[]; name: string }) {
  const [idx, setIdx] = useState(0);
  if (!images.length) return null;
  return (
    <div className="space-y-2">
      <div className="rounded-xl overflow-hidden bg-black/20" style={{ aspectRatio: '4 / 3' }}>
        <img src={images[idx]} alt="" loading="lazy" className="w-full h-full object-cover" />
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {images.map((src, i) => (
          <button key={src} type="button" onClick={() => setIdx(i)}
            aria-label={`${name} ${i + 1}/${images.length}`}
            aria-pressed={i === idx}
            className={`shrink-0 w-16 h-16 rounded-lg overflow-hidden border-2 transition-all ${
              i === idx ? 'border-[#B668FC]' : 'border-transparent opacity-55 hover:opacity-90'
            }`}>
            <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}

type Lang = 'ko' | 'en' | 'ja' | 'zh';

// 인원 단위 — "2 명 / 2 pax / 2名 / 2人".
const PAX_UNIT: Record<Lang, string> = { ko: '명', en: 'pax', ja: '名', zh: '人' };

// 차종별 고객 탑승 가능 인원 표기. 운전자 포함 좌석 수와 고객 인원을 분리한다.
function vehiclePaxRangeLabel(v: VehicleType, lang: Lang): string {
  const range = v === 'staria_9' ? '1~7' : v === 'staria' ? '1~6' : v === 'sprinter' ? '8~15' : '16+';
  if (lang === 'en') {
    return v === 'bus' ? '16+ pax' : `${range.replace('~', '-')} pax`;
  }
  const unit = PAX_UNIT[lang];
  if (v === 'bus') return lang === 'ko' ? '16인 이상' : lang === 'ja' ? '16名以上' : '16人以上';
  return lang === 'ko' ? `${range}인` : `${range}${unit}`;
}

// ± 버튼 접근 이름 — 아이콘뿐이라 이름이 없었다. "어른 줄이기" 처럼 패널 라벨 뒤에 붙인다.
const COUNTER_DECREASE: Record<Lang, string> = { ko: '줄이기', en: 'decrease', ja: '減らす', zh: '减少' };
const COUNTER_INCREASE: Record<Lang, string> = { ko: '늘리기', en: 'increase', ja: '増やす', zh: '增加' };

// 9인승 스타리아 손님 상한(7)에서 + 가 멈출 때 — 차를 자동으로 바꾸지는 않는다(값이 달라 손님이 직접 고른다).
const SPRINTER_FROM_HINT: Record<Lang, (from: number) => string> = {
  ko: (n) => `${n}명부터는 스프린터(${n}~15명)를 골라 주세요.`,
  en: (n) => `For ${n} or more passengers, please choose the Sprinter (${n}-15 pax).`,
  ja: (n) => `${n}名以上の場合はスプリンター（${n}〜15名）をお選びください。`,
  zh: (n) => `${n}人及以上请选择商务车（${n}-15人）。`,
};

// 2026-12-23: 프리미엄 비즈니스(6명)와 스프린터(15명)에서도 + 가 아무 말 없이 멈췄다. 같은 방식으로 다음 차를 알려 준다.
const STARIA9_FROM_HINT: Record<Lang, (from: number, name: string) => string> = {
  ko: (n, name) => `이 차는 ${n - 1}명까지입니다. ${n}명이면 ${name}, 더 많으면 스프린터를 골라 주세요.`,
  en: (n, name) => `This vehicle takes up to ${n - 1} passengers. For ${n}, please choose the ${name}; for more, the Sprinter.`,
  ja: (n, name) => `この車は${n - 1}名までです。${n}名の場合は${name}、それ以上はスプリンターをお選びください。`,
  zh: (n, name) => `此车最多${n - 1}人。${n}人请选择${name}，更多人请选择商务车。`,
};
const BUS_FROM_HINT: Record<Lang, (from: number) => string> = {
  ko: (n) => `이 차는 ${n - 1}명까지입니다. ${n}명부터는 버스를 골라 주세요.`,
  en: (n) => `This vehicle takes up to ${n - 1} passengers. For ${n} or more, please choose the bus.`,
  ja: (n) => `この車は${n - 1}名までです。${n}名以上の場合はバスをお選びください。`,
  zh: (n) => `此车最多${n - 1}人。${n}人及以上请选择巴士。`,
};
function capHint(v: VehicleType, cap: number, lang: Lang): string {
  if (v === 'staria_9') return SPRINTER_FROM_HINT[lang](cap + 1);
  if (v === 'staria') return STARIA9_FROM_HINT[lang](cap + 1, VEHICLE_TYPES.staria_9.name[lang]);
  if (v === 'sprinter') return BUS_FROM_HINT[lang](cap + 1);
  return '';
}

// 더 작은 차를 고르면 인원이 그 차 상한으로 줄어든다. 말없이 줄면 손님이 모르고 넘어간다 → 줄었다고 알린다.
const PAX_REDUCED_NOTE: Record<Lang, (from: number, to: number) => string> = {
  ko: (a, b) => `이 차에 맞춰 인원을 ${a}명에서 ${b}명으로 줄였습니다. 인원이 더 많으면 큰 차를 골라 주세요.`,
  en: (a, b) => `We lowered the passenger count from ${a} to ${b} to fit this vehicle. Please choose a larger one if you are more.`,
  ja: (a, b) => `この車に合わせて人数を${a}名から${b}名に減らしました。人数が多い場合は大きい車をお選びください。`,
  zh: (a, b) => `为适应此车，人数已从${a}人减为${b}人。人数更多时请选择更大的车。`,
};

const STARIA_TIER: Record<Lang, string> = {
  ko: '프리미엄 비즈니스', en: 'Premium Business', ja: 'プレミアムビジネス', zh: '尊享商务',
};

function vehicleDisplayName(v: VehicleType, lang: Lang): string {
  if (v === 'staria') return STARIA_TIER[lang];
  // VEHICLE_TYPES[v].name 은 이미 ko/en/ja/zh 4언어 — ko|en 으로 접지 않는다.
  return VEHICLE_TYPES[v].name[lang];
}

interface Props {
  state: WizardState;
  patch: (p: Partial<WizardState>) => void;
  language?: 'ko' | 'en' | 'ja' | 'zh';
}

export function Step4PaxVehicle({ state, patch, language = 'en' }: Props) {
  const lang: Lang = language;
  const i18n = getWizardI18n(language);
  const vehicleLabelId = useId();
  const [reduced, setReduced] = useState<{ from: number; to: number; adult: number; child: number } | null>(null);

  // 어른/아이 분리 — paxCount는 derived (어른+아이)
  const adult = state.adultCount ?? state.paxCount ?? 2;
  const child = state.childCount ?? 0;
  const pax = adult + child;
  const recommended = recommendVehicle(pax);
  const vehicle = state.vehicle ?? recommended;
  const paxCap = vehiclePassengerCap(vehicle);
  const capHintText = pax >= paxCap ? capHint(vehicle, paxCap, lang) : '';

  // patch wrapper — paxCount를 항상 동기화
  // 줄어든 인원 기록은 숫자가 실제로 바뀔 때만 지운다 — 정원이 차서 +가 멈춘 것까지 지우면 큰 차로 돌아와도
  //   줄어든 인원이 남아, 일행이 빠진 채 견적이 나간다(2026-12-23).
  const setAdult = (n: number) => {
    const next = Math.max(1, Math.min(paxCap - child, n));
    if (next === adult) return;
    setReduced(null);
    patch({ adultCount: next, paxCount: next + child });
  };
  const setChild = (n: number) => {
    const next = Math.max(0, Math.min(paxCap - adult, n));
    if (next === child) return;
    setReduced(null);
    patch({ childCount: next, paxCount: adult + next });
  };

  const selectVehicle = (v: VehicleType) => {
    const nextCap = vehiclePassengerCap(v);
    // 작은 차 때문에 줄어든 것이면 손님이 적은 원래 인원에서 다시 센다 — 큰 차로 돌아오면 원래 인원으로 돌아온다(2026-12-23).
    const wantAdult = reduced ? reduced.adult : adult;
    const wantChild = reduced ? reduced.child : child;
    const wanted = wantAdult + wantChild;
    if (wanted <= nextCap) {
      setReduced(null);
      patch(reduced ? { vehicle: v, adultCount: wantAdult, childCount: wantChild, paxCount: wanted } : { vehicle: v });
      return;
    }
    const nextChild = Math.min(wantChild, Math.max(0, nextCap - 1));
    const nextAdult = Math.max(1, nextCap - nextChild);
    setReduced({ from: wanted, to: nextAdult + nextChild, adult: wantAdult, child: wantChild });
    patch({ vehicle: v, adultCount: nextAdult, childCount: nextChild, paxCount: nextAdult + nextChild });
  };

  return (
    <div className="charter-funnel-step-body space-y-3 sm:space-y-7">
      <div className="grid gap-1.5 sm:grid-cols-2 sm:gap-3">
        <CounterPanel
          label={i18n.adultLabel}
          lang={lang}
          value={adult}
          onDecrease={() => setAdult(adult - 1)}
          onIncrease={() => setAdult(adult + 1)}
        />
        <CounterPanel
          label={i18n.childLabel}
          lang={lang}
          value={child}
          onDecrease={() => setChild(child - 1)}
          onIncrease={() => setChild(child + 1)}
        />
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-2.5 py-1.5 sm:rounded-2xl sm:p-4">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#B668FC]/15 text-[#D8C0FF] sm:h-11 sm:w-11 sm:rounded-2xl">
            <Users className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
          </div>
          <div className="min-w-0">
            <p className="charter-funnel-value text-xs font-bold leading-tight text-white sm:text-sm">{pax} {PAX_UNIT[lang]}</p>
            <p className="truncate text-[9px] leading-relaxed text-white/50 sm:text-xs">{i18n.totalPaxNote(pax, paxCap)}</p>
          </div>
        </div>
        {recommended === vehicle && (
          <span className="shrink-0 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300 sm:px-3 sm:py-1 sm:text-xs">
            {i18n.recommendedTag}
          </span>
        )}
      </div>

      {reduced ? (
        <p data-testid="charter-pax-reduced-note" role="status" className="charter-funnel-note text-xs text-amber-300">
          ⚠ {PAX_REDUCED_NOTE[lang](reduced.from, reduced.to)}
        </p>
      ) : capHintText && (
        <p
          data-testid={vehicle === 'staria_9' ? 'charter-sprinter-from-hint' : 'charter-vehicle-cap-hint'}
          className="charter-funnel-note text-xs text-amber-300"
        >
          ⚠ {capHintText}
        </p>
      )}

      <div>
        <p id={vehicleLabelId} className="charter-funnel-field-label mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-white/55 sm:mb-3 sm:text-xs">
          {i18n.vehicleLabel}
        </p>
        <div role="group" aria-labelledby={vehicleLabelId} className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 sm:gap-3">
          {(['staria_9', 'staria', 'sprinter', 'bus'] as VehicleType[]).map(v => {
            const selected = vehicle === v;
            const name = vehicleDisplayName(v, lang);
            return (
              <button
                key={v}
                type="button"
                aria-pressed={selected}
                onClick={() => selectVehicle(v)}
                className={`charter-funnel-option group flex min-h-[48px] items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-all sm:min-h-[112px] sm:items-start sm:gap-3 sm:rounded-2xl sm:p-4 ${
                  selected
                    ? 'border-[#B668FC] bg-gradient-to-br from-[#B668FC]/18 to-[#EA537E]/10 shadow-[0_16px_44px_rgba(124,92,252,0.18)]'
                    : 'border-white/10 bg-white/[0.035] hover:border-[#B668FC]/45 hover:bg-white/[0.055]'
                }`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg sm:h-11 sm:w-11 sm:rounded-2xl ${
                  selected ? 'bg-white/14 text-white' : 'bg-white/[0.06] text-white/60 group-hover:text-white'
                }`}>
                  {v === 'staria' || v === 'staria_9'
                    ? <Car className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
                    : <Bus className="h-3.5 w-3.5 sm:h-5 sm:w-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-black leading-tight text-white sm:text-sm">{name}</span>
                  <span className="charter-funnel-option-sub mt-0.5 block text-[9px] font-semibold text-white/55 sm:mt-1 sm:text-xs">{vehiclePaxRangeLabel(v, lang)}</span>
                  {recommended === v && (
                    <span className="charter-funnel-badge mt-0.5 inline-flex rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[8px] font-bold text-emerald-300 sm:mt-2 sm:px-2.5 sm:py-1 sm:text-[11px]">
                      {i18n.recommendedTag}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 선택 차종 실차 사진 (staria=7인 갈색 캡틴 / staria_9=9인 검정). key 로 차종 전환 시 리셋. */}
      {VEHICLE_GALLERY[vehicle] && (
        <VehicleGallery key={vehicle} images={VEHICLE_GALLERY[vehicle]!} name={vehicleDisplayName(vehicle, lang)} />
      )}

      {/* bus 만 가이드 안내. sprinter 는 2026-12-07 부터 가이드 선택(Step5 옵션) → 미표시. */}
      {vehicle === 'bus' && (
        <div className="flex items-start gap-3 bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-4">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p className="charter-funnel-body text-sm text-amber-200/85 leading-relaxed">{i18n.legalGuideWarn}</p>
            <p data-testid="charter-bus-inquiry-note" className="charter-funnel-body text-sm text-amber-200/85 leading-relaxed">{BUS_INQUIRY_NOTE[lang]}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function CounterPanel({
  label,
  lang,
  value,
  onDecrease,
  onIncrease,
}: {
  label: string;
  lang: Lang;
  value: number;
  onDecrease: () => void;
  onIncrease: () => void;
}) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-2.5 py-1.5 sm:block sm:min-h-0 sm:rounded-2xl sm:p-4">
      <p id={labelId} className="block min-w-0 truncate text-[10px] font-semibold uppercase tracking-wider text-white/55 sm:mb-3 sm:whitespace-normal sm:text-xs">{label}</p>
      {/* 2026-08-11: ± 는 모바일에서 28px 였다 → 44px(WCAG 2.5.5). 열 폭도 44px 로 맞춘다. */}
      <div className="grid w-[142px] shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-1 sm:w-auto sm:grid-cols-[48px_minmax(0,1fr)_48px] sm:gap-3">
        <button type="button" onClick={onDecrease} aria-label={`${label} ${COUNTER_DECREASE[lang]}`}
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/75 transition-colors hover:bg-white/[0.08] sm:h-12 sm:w-12 sm:rounded-2xl">
          <Minus className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
        </button>
        <div aria-live="polite" className="text-center text-xl font-black leading-none text-white sm:text-4xl">{value}</div>
        <button type="button" onClick={onIncrease} aria-label={`${label} ${COUNTER_INCREASE[lang]}`}
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/75 transition-colors hover:bg-white/[0.08] sm:h-12 sm:w-12 sm:rounded-2xl">
          <Plus className="h-3.5 w-3.5 sm:h-5 sm:w-5" />
        </button>
      </div>
    </div>
  );
}
