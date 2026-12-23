// Step 3: 목적지 선택 — Step1(출발)+Step2(서비스)에 따라 동적 옵션 · i18n
// PR-H: 자유 입력 → AddressAutocomplete (Naver Local Search + 미니 지도 확인 카드).
import { useEffect, useMemo } from 'react';
import {
  AIRPORT_TRANSFER_PRICES,
  DAILY_TOUR_PRICES,
  DISTANCE_MATRIX,
} from '@/data/charterPricing';
import { farRoadKm } from '../../../api/_shared/far-fare.js';
import type { WizardState } from './types';
import { getWizardI18n } from './wizard-i18n';
import { normalizeDestinationToMatrixKey } from './destinationKeyMap';
import { dayTourCardKey, dayTourCityKey, tourOriginAddress } from './dayTourCard';
import { AddressAutocomplete, type AddressResult } from './AddressAutocomplete';
import { charterWaypointsEnabled } from '@/lib/charterRouteKm';
import { translations } from '@/i18n';
import {
  airportDestinationLabel,
  dayTourDestinationLabel,
  matrixDestinationLabel,
  resolveDestinationKeyLabel,
} from './destinationDisplayLabels';
// 어느 출발지에서 어떤 카드가 보이는지 정하는 표(순수 파일 — 화면 파일은 부품만 내보낸다).
import { AIRPORT_PRODUCT_ORIGIN, DAY_TOUR_ORIGINS, ICN_HIDDEN_AIRPORT_KEYS, dayTourVisibleForOrigin } from './destinationOrigins';

const MAX_WAYPOINTS = 5; // TMAP passList 제한

// 출발지를 주소로 넣은 손님에게 카드 아랫줄로 보여 주는 출발 권역.
const TOUR_REGION_TEXT: Record<'ko' | 'en' | 'ja' | 'zh', { seoul: string; busan: string; both: string }> = {
  ko: { seoul: '서울 출발', busan: '부산 출발', both: '서울·부산 출발' },
  en: { seoul: 'Departs from Seoul', busan: 'Departs from Busan', both: 'Departs from Seoul or Busan' },
  ja: { seoul: 'ソウル出発', busan: '釜山出発', both: 'ソウル・釜山出発' },
  zh: { seoul: '首尔出发', busan: '釜山出发', both: '首尔·釜山出发' },
};

function tourRegionLabel(tourKey: string, language: 'ko' | 'en' | 'ja' | 'zh'): string {
  const allowed = DAY_TOUR_ORIGINS[tourKey];
  if (!allowed) return '';
  const t = TOUR_REGION_TEXT[language] || TOUR_REGION_TEXT.en;
  const seoul = allowed.includes('ICN');
  const busan = allowed.includes('PUS');
  return seoul && busan ? t.both : busan ? t.busan : t.seoul;
}

// 저장본에는 경유지를 남기지 않는다(손님 주소). 돌아온 손님이 빠진 줄 모르고 지나가지 않게 알린다.
const STOPS_REMOVED: Record<'ko' | 'en' | 'ja' | 'zh', string> = {
  ko: '개인정보 보호를 위해 전에 넣은 경유지는 저장하지 않았습니다. 들를 곳이 있으면 다시 추가해 주세요.',
  en: 'To protect your privacy, we did not save the stops you added before. Please add them again if you still need them.',
  ja: '個人情報保護のため、以前追加した経由地は保存していません。立ち寄る場所がある場合は、もう一度追加してください。',
  zh: '为保护您的个人信息，之前添加的经停点未被保存。如仍需经停，请重新添加。',
};

const WP_TEXT: Record<'ko' | 'en' | 'ja' | 'zh', { title: string; hint: string; add: string; stop: string; remove: string; needCoords: string }> = {
  ko: { title: '경유지 (선택)', hint: '가는 길에 들를 곳을 순서대로 추가하세요. 실제 도로 경로로 요금이 계산됩니다.', add: '+ 경유지 추가', stop: '경유지', remove: '삭제', needCoords: '출발지·목적지를 자동완성으로 확정하면 경유지 요금이 반영됩니다.' },
  en: { title: 'Stops (optional)', hint: 'Add places to visit along the way, in order. Fare is calculated by actual road route.', add: '+ Add stop', stop: 'Stop', remove: 'Remove', needCoords: 'Confirm origin & destination via autocomplete to apply stop-based pricing.' },
  ja: { title: '経由地 (任意)', hint: '途中で立ち寄る場所を順番に追加。実際の道路経路で料金計算されます。', add: '+ 経由地を追加', stop: '経由地', remove: '削除', needCoords: '出発地・目的地を確定すると経由地料金が反映されます。' },
  zh: { title: '经停 (可选)', hint: '按顺序添加途中要去的地方。按实际道路路线计费。', add: '+ 添加经停', stop: '经停', remove: '删除', needCoords: '通过自动填充确定出发地和目的地后，将按经停计费。' },
};

interface DestinationOption {
  key: string;
  title: string;
  sub?: string;
}

interface Props {
  state: WizardState;
  patch: (p: Partial<WizardState>) => void;
  language?: 'ko' | 'en' | 'ja' | 'zh';
  /** 저장본에서 경유지를 뺐다 → 다시 넣으라고 알린다. */
  stopsRemoved?: boolean;
}

export function Step3Destination({ state, patch, language = 'en', stopsRemoved = false }: Props) {
  const i18n = getWizardI18n(language);
  // PR-H: AddressAutocomplete i18n
  const aacText = (translations[language] as unknown as {
    addressAutocomplete?: { destinationLabel: string; placeholderHint: string };
  }).addressAutocomplete ?? { destinationLabel: 'Destination', placeholderHint: 'Try: Lotte Hotel Myeongdong' };

  const confirmedDest: AddressResult | undefined =
    typeof state.destLat === 'number' && typeof state.destLng === 'number' && state.destName
      ? {
          name: state.destName,
          address: state.destAddress ?? '',
          lat: state.destLat,
          lng: state.destLng,
          category: state.destCategory,
        }
      : undefined;

  const originAddress = tourOriginAddress(state);
  const options: DestinationOption[] = useMemo(() => {
    const list: DestinationOption[] = [];

    if (state.service === 'airport_transfer') {
      if (state.origin === 'ICN') {
        for (const [key, dest] of Object.entries(AIRPORT_TRANSFER_PRICES)) {
          if (ICN_HIDDEN_AIRPORT_KEYS.includes(key)) continue; // 다른 공항(PUS/GMP/CJU) 픽업 상품은 인천 출발 목록에 안 보인다.
          const d = dest as { ko: string; en: string; priceKRW: number; durationMin: number };
          list.push({
            key,
            title: airportDestinationLabel(key, language === 'ko' ? d.ko : d.en, language),
            sub: `₩${d.priceKRW.toLocaleString('ko-KR')} · ~${d.durationMin}${i18n.minutesUnit}`,
          });
        }
      } else if (state.origin) {
        const matrix = DISTANCE_MATRIX as Record<string, { km?: number; hours?: number; priceKRW?: number }>;
        for (const k of Object.keys(matrix)) {
          if (k === 'comment') continue;
          if (!k.startsWith(`${state.origin}→`)) continue;
          const v = matrix[k];
          const destKey = k.split('→')[1];
          list.push({
            key: destKey,
            title: matrixDestinationLabel(destKey, language),
            sub: v.priceKRW ? `₩${v.priceKRW.toLocaleString('ko-KR')} · ${v.km}km` : `${farRoadKm(state.origin, destKey) ?? v.km}km · ~${v.hours}h`,
          });
        }
      }
    } else if (state.service === 'day_tour') {
      for (const [key, tour] of Object.entries(DAILY_TOUR_PRICES)) {
        if (!dayTourVisibleForOrigin(key, state.origin, originAddress)) continue;
        const t = tour as { ko: string; en: string; priceKRW: number; hours: number };
        const region = state.origin === 'CUSTOM' ? tourRegionLabel(key, language) : '';
        list.push({
          key,
          title: dayTourDestinationLabel(key, language === 'ko' ? t.ko : t.en, language),
          sub: `₩${t.priceKRW.toLocaleString('ko-KR')} · ${t.hours}h${region ? ` · ${region}` : ''}`,
        });
      }
    } else if (state.service === 'multi_day') {
      const matrix = DISTANCE_MATRIX as Record<string, { km?: number; hours?: number; priceKRW?: number }>;
      for (const k of Object.keys(matrix)) {
        if (k === 'comment') continue;
        if (!k.startsWith(`${state.origin ?? 'SEL_METRO'}→`)) continue;
        const v = matrix[k];
        if ((v.km ?? 0) < 100) continue;
        const destKey = k.split('→')[1];
        list.push({ key: destKey, title: matrixDestinationLabel(destKey, language), sub: `${v.km}km · ~${v.hours}h` });
      }
    } else if (state.service === 'transfer') {
      // 도시간 transfer — 매트릭스 도착 도시 (multi_day 와 동일하되 거리 하한 없음: 짧은 도시간 이동도 허용).
      const matrix = DISTANCE_MATRIX as Record<string, { km?: number; hours?: number; priceKRW?: number }>;
      for (const k of Object.keys(matrix)) {
        if (k === 'comment') continue;
        if (!k.startsWith(`${state.origin ?? 'SEL_METRO'}→`)) continue;
        const v = matrix[k];
        const destKey = k.split('→')[1];
        list.push({ key: destKey, title: matrixDestinationLabel(destKey, language), sub: `${farRoadKm(state.origin ?? 'SEL_METRO', destKey) ?? v.km}km · ~${v.hours}h` });
      }
    }
    return list;
  }, [state.service, state.origin, originAddress, language, i18n.minutesUnit]);

  // 고른 뒤 1단계에서 출발지를 바꾸면 고른 카드가 지금 목록에서 사라질 수 있다 → 선택을 지운다(결제까지 안 가게).
  // 공항 픽업은 어느 방향이든 지운다: 결제 서버는 키로만 값을 정해서, 인천 상품을 고르고 김포로 바꾸면
  // 인천 값으로 결제됐다. 그 공항 것인 상품(gimpo-seoul-central 등)은 김포 목록(거리표)에 카드가 없어도 맞는 선택이라 남긴다.
  // 주소 검색으로 정해진 것(destinationCustom)과 다른 서비스 목록은 건드리지 않는다.
  const pickedKey = state.destinationKey;
  const ownAirportProduct = state.service === 'airport_transfer' && !!pickedKey && !!AIRPORT_TRANSFER_PRICES[pickedKey]
    && (AIRPORT_PRODUCT_ORIGIN[pickedKey] || 'ICN') === state.origin;
  const cardListService = state.service === 'day_tour' || (state.service === 'airport_transfer' && !!state.origin);
  const staleCardKey = cardListService && !!pickedKey && !state.destinationCustom
    && !options.some(o => o.key === pickedKey) && !ownAirportProduct;
  // 당일 투어는 적은 곳이 카드에 있으면 그 카드 값이다 → 카드 이름으로 알린다(단양처럼 거리표에 없는 곳도).
  const typedTourCard = dayTourCardKey(state);
  const matchedName = typedTourCard ? resolveDestinationKeyLabel(typedTourCard, language)
    : state.service === 'day_tour' && !dayTourCityKey(state) ? undefined : state.destinationCustomMatched;
  useEffect(() => {
    if (staleCardKey) patch({ destinationKey: undefined });
  }, [staleCardKey, patch]);

  return (
    <div className="charter-funnel-step-body space-y-2.5 sm:space-y-5">
      {options.length === 0 && !(state.service === 'day_tour' && state.origin) && (
        <p className="charter-funnel-note charter-funnel-note-neutral text-sm text-white/55 py-4">{i18n.selectOriginFirst}</p>
      )}
      <div data-testid="charter-destination-grid" className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
        {options.map(opt => {
          const selected = state.destinationKey === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={selected}
              data-testid="charter-destination-card"
              data-destination-key={opt.key}
              onClick={() => patch({
                destinationKey: opt.key,
                destinationCustom: undefined, destinationCustomMatched: undefined,
                // 권역 카드 선택 시 자유입력 좌표 reset.
                destLat: undefined, destLng: undefined,
                destAddress: undefined, destName: undefined, destCategory: undefined, destNameKo: undefined, destAddressKo: undefined,
              })}
              className={`charter-funnel-option min-h-[72px] rounded-xl border px-2.5 py-2.5 text-left transition-all sm:min-h-[92px] sm:rounded-2xl sm:p-4 ${
                selected
                  ? 'border-[#B668FC] bg-[#251B33] shadow-sm'
                  : 'border-white/10 bg-white/[0.035] hover:border-[#B668FC]/40 hover:bg-white/[0.055]'
              }`}
            >
              <p className="line-clamp-2 min-h-[2lh] break-words text-xs font-bold leading-snug text-white/90 sm:text-[15px]">{opt.title}</p>
              {opt.sub && <p className="charter-funnel-option-sub mt-0.5 text-[9px] leading-relaxed text-white/55 sm:mt-2 sm:text-xs">{opt.sub}</p>}
            </button>
          );
        })}
      </div>

      <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3 sm:space-y-3 sm:p-4">
        {/* PR-H: 자유 입력 → AddressAutocomplete. 자동완성 클릭한 결과만 허용 — 좌표 보유. */}
        <AddressAutocomplete
          id="charter-dest-autocomplete"
          label={i18n.destCustomLabel || aacText.destinationLabel}
          placeholder={aacText.placeholderHint}
          language={language}
          value={confirmedDest}
          onChange={(coord) => {
            if (!coord) {
              patch({
                destLat: undefined, destLng: undefined,
                destAddress: undefined, destName: undefined, destCategory: undefined, destNameKo: undefined, destAddressKo: undefined,
                destinationKey: undefined, destinationCustom: undefined, destinationCustomMatched: undefined,
              });
              return;
            }
            // 매트릭스 매핑 시도 — 좌표는 유지하되 destinationKey 도 채워서 권역 가격 적용 가능.
            const matched = normalizeDestinationToMatrixKey(coord.name) ||
              normalizeDestinationToMatrixKey(coord.address) ||
              normalizeDestinationToMatrixKey(coord.originalAddress || ''); // 일본어·중국어 주소는 한글 원문으로
            patch({
              destinationKey: matched ?? undefined,
              destinationCustom: coord.address || coord.name,
              destinationCustomMatched: matched ?? undefined,
              destLat: coord.lat,
              destLng: coord.lng,
              destAddress: coord.address,
              destName: coord.name,
              destCategory: coord.category,
              destNameKo: coord.originalName,
              destAddressKo: coord.originalAddress,
            });
          }}
        />
        {/* 자동완성 매칭 시 — 권역 가격 적용 안내 */}
        {confirmedDest && matchedName && (
          <p className="charter-funnel-note text-xs text-emerald-300">
            ✓ {i18n.destCustomMatched(matchedName)}
          </p>
        )}
        {confirmedDest && !matchedName && (
          <p className="charter-funnel-note text-xs text-amber-300">
            ⚠ {i18n.destCustomUnmatched}
          </p>
        )}
      </div>

      {/* FEATURE_CHARTER_WAYPOINTS: 경유지 입력 — transfer/multi_day 만. 플래그 OFF 시 미노출(무영향). */}
      {charterWaypointsEnabled() && (state.service === 'transfer' || state.service === 'multi_day') && (
        <WaypointsSection state={state} patch={patch} language={language} stopsRemoved={stopsRemoved} />
      )}

      {/* batch 9 fix (B9-1+B9-2, 2026-05-09): 픽업 시각 select 블록은 Step 5
          날짜 input 아래로 이동 + 30분 단위 select → 자유 입력 (type="time").
          야간 할증 자동 계산도 Step 5 onChange 에서. */}
    </div>
  );
}

// FEATURE_CHARTER_WAYPOINTS: 경유지 입력 섹션. AddressAutocomplete 로 좌표 확정한 경유지만 state.waypoints 에
//   순서대로 저장. 최대 5(TMAP passList). origin/dest 좌표가 확정돼야 실제 요금 반영(useCharterRouteKm 가 판정).
function WaypointsSection({ state, patch, language = 'en', stopsRemoved = false }: Props) {
  const t = WP_TEXT[language] ?? WP_TEXT.en;
  const waypoints = state.waypoints ?? [];
  const hasEndpoints = typeof state.originLat === 'number' && typeof state.originLng === 'number'
    && typeof state.destLat === 'number' && typeof state.destLng === 'number';

  const updateAt = (idx: number, coord: AddressResult | null) => {
    const next = [...waypoints];
    if (!coord) next.splice(idx, 1);
    else next[idx] = { lat: coord.lat, lng: coord.lng, name: coord.name, address: coord.address };
    patch({ waypoints: next.length ? next : undefined });
  };
  const addAt = (coord: AddressResult | null) => {
    if (!coord || waypoints.length >= MAX_WAYPOINTS) return;
    patch({ waypoints: [...waypoints, { lat: coord.lat, lng: coord.lng, name: coord.name, address: coord.address }] });
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3 sm:space-y-3 sm:p-4">
      <div>
        <p className="text-sm font-bold text-white/85">{t.title}</p>
        <p className="charter-funnel-field-help charter-funnel-note-neutral mt-0.5 text-[11px] leading-relaxed text-white/50">{t.hint}</p>
      </div>

      {stopsRemoved && waypoints.length === 0 && (
        <p role="status" data-testid="charter-stops-removed" className="charter-funnel-note text-xs leading-relaxed text-amber-300">{STOPS_REMOVED[language] || STOPS_REMOVED.en}</p>
      )}

      {waypoints.map((wp, idx) => (
        <div key={idx} className="flex items-start gap-2">
          <span className="charter-funnel-field-label mt-2 shrink-0 text-[11px] font-semibold text-[#B668FC]">{t.stop} {idx + 1}</span>
          <div className="min-w-0 flex-1">
            <AddressAutocomplete
              id={`charter-waypoint-${idx}`}
              label=""
              placeholder={t.stop}
              language={language}
              value={{ name: wp.name ?? '', address: wp.address ?? '', lat: wp.lat, lng: wp.lng }}
              onChange={(coord) => updateAt(idx, coord)}
            />
          </div>
          <button
            type="button"
            onClick={() => updateAt(idx, null)}
            aria-label={t.remove}
            className="mt-1 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/10 px-2 py-1 text-xs text-white/55 hover:border-red-400/40 hover:text-red-300"
          >
            ×
          </button>
        </div>
      ))}

      {waypoints.length < MAX_WAYPOINTS && (
        // key = 현재 경유지 수 → 하나 추가되면 remount → AddressAutocomplete 내부 selected/confirm 카드 리셋
        //   (안 그러면 추가 후에도 직전 확인 카드가 남아 중복 추가처럼 보임). 각 경유지 confirmed 행은 위 map.
        <AddressAutocomplete
          key={`charter-wp-add-${waypoints.length}`}
          id={`charter-waypoint-add-${waypoints.length}`}
          label=""
          placeholder={t.add}
          language={language}
          value={undefined}
          onChange={addAt}
        />
      )}

      {waypoints.length > 0 && !hasEndpoints && (
        <p className="charter-funnel-note text-[11px] text-amber-300/85">⚠ {t.needCoords}</p>
      )}
    </div>
  );
}
