// Step 3: 목적지 선택 — Step1(출발)+Step2(서비스)에 따라 동적 옵션 · i18n
// PR-H: 자유 입력 → AddressAutocomplete (Naver Local Search + 미니 지도 확인 카드).
import { useEffect, useMemo } from 'react';
import {
  AIRPORT_TRANSFER_PRICES,
  DAILY_TOUR_PRICES,
  KPOP_SHUTTLE,
  DISTANCE_MATRIX,
} from '@/data/charterPricing';
import type { WizardState } from './types';
import { getWizardI18n } from './wizard-i18n';
import { normalizeDestinationToMatrixKey } from './destinationKeyMap';
import { AddressAutocomplete, type AddressResult } from './AddressAutocomplete';
import { charterWaypointsEnabled } from '@/lib/charterRouteKm';
import { translations } from '@/i18n';
import {
  airportDestinationLabel,
  dayTourDestinationLabel,
  kpopVenueLabel,
  matrixDestinationLabel,
} from './destinationDisplayLabels';

const MAX_WAYPOINTS = 5; // TMAP passList 제한

// 가격표(AIRPORT_TRANSFER_PRICES)에는 있지만 인천 출발 목록에서는 건너뛰는 다른 공항 픽업 상품 4개
// (영어 이름 "(PUS/GMP/CJU pickup)"). 인천→부산 직행은 `busan` 이 따로 있다. 다른 공항 출발은 거리표에서 목록을 만든다.
export const ICN_HIDDEN_AIRPORT_KEYS: readonly string[] = ['busan-metro', 'gimpo-seoul-central', 'gimpo-seoul-gangnam', 'jeju-metro'];

// 당일 투어(묶음 상품)마다 어느 출발지에서 보일지 — 운영자 답 2026-12-09. 결제 서버는 출발지를 안 보고
// 값이 출발지와 상관없이 같아서, 서울 손님이 부산 투어를 잘못 사는 것을 화면에서 막는 것이 이 표의 일이다.
// 가격 파일이 아니라 여기에 둔 까닭: 서버가 안 쓴다. 표에 없는 새 투어 키는 전부에 보인다(조용히 사라지지 않게).
const SEOUL_ORIGINS = ['ICN', 'GMP', 'SEL_METRO'];
const BUSAN_ORIGINS = ['PUS', 'BUS_METRO'];
export const DAY_TOUR_ORIGINS: Record<string, readonly string[]> = {
  'seoul-city': SEOUL_ORIGINS,
  'seoul-suburb': SEOUL_ORIGINS,
  'dmz': SEOUL_ORIGINS,
  'gangwon': SEOUL_ORIGINS,
  'ski-resort': SEOUL_ORIGINS,
  'gyeongju-jeonju': [...SEOUL_ORIGINS, ...BUSAN_ORIGINS],
  'busan-day': BUSAN_ORIGINS,
};

// 출발지를 모르거나(비어 있음) 주소로 직접 넣었으면(CUSTOM) 권역을 알 수 없어 전부 보인다.
// 그 밖의 공항(제주·대구 등)은 표의 어느 권역에도 없어서 전부 숨는다.
export function dayTourVisibleForOrigin(tourKey: string, origin: string | undefined): boolean {
  const allowed = DAY_TOUR_ORIGINS[tourKey];
  if (!allowed) return true;
  if (!origin || origin === 'CUSTOM') return true;
  return allowed.includes(origin);
}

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
}

export function Step3Destination({ state, patch, language = 'en' }: Props) {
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
            sub: v.priceKRW ? `₩${v.priceKRW.toLocaleString('ko-KR')} · ${v.km}km` : `${v.km}km · ~${v.hours}h`,
          });
        }
      }
    } else if (state.service === 'day_tour') {
      for (const [key, tour] of Object.entries(DAILY_TOUR_PRICES)) {
        if (!dayTourVisibleForOrigin(key, state.origin)) continue;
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
        list.push({ key: destKey, title: matrixDestinationLabel(destKey, language), sub: `${v.km}km · ~${v.hours}h` });
      }
    } else if (state.service === 'kpop_shuttle') {
      for (const venue of KPOP_SHUTTLE.venues) {
        const display = kpopVenueLabel(
          venue.nameEn,
          venue.name,
          venue.locationEn,
          venue.location,
          language,
        );
        list.push({ key: venue.name, title: display.title, sub: display.sub });
      }
    }
    return list;
  }, [state.service, state.origin, language, i18n.minutesUnit]);

  // 고른 뒤 1단계에서 출발지를 바꾸면 고른 카드가 지금 목록에서 사라질 수 있다 → 선택을 지운다(결제까지 안 가게).
  // 주소 검색으로 정해진 것(destinationCustom)과 다른 서비스 목록은 건드리지 않는다.
  const cardListFromPriceTable = state.service === 'day_tour' || (state.service === 'airport_transfer' && state.origin === 'ICN');
  const staleCardKey = cardListFromPriceTable && !!state.destinationKey && !state.destinationCustom
    && !options.some(o => o.key === state.destinationKey);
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
                destinationCustom: undefined,
                // 권역 카드 선택 시 자유입력 좌표 reset.
                destLat: undefined, destLng: undefined,
                destAddress: undefined, destName: undefined, destCategory: undefined,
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
                destAddress: undefined, destName: undefined, destCategory: undefined,
                destinationKey: undefined, destinationCustom: undefined,
              });
              return;
            }
            // 매트릭스 매핑 시도 — 좌표는 유지하되 destinationKey 도 채워서 권역 가격 적용 가능.
            const matched = normalizeDestinationToMatrixKey(coord.name) ||
              normalizeDestinationToMatrixKey(coord.address);
            patch({
              destinationKey: matched ?? undefined,
              destinationCustom: coord.address || coord.name,
              destinationCustomMatched: matched ?? undefined,
              destLat: coord.lat,
              destLng: coord.lng,
              destAddress: coord.address,
              destName: coord.name,
              destCategory: coord.category,
            });
          }}
        />
        {/* 자동완성 매칭 시 — 권역 가격 적용 안내 */}
        {confirmedDest && state.destinationCustomMatched && (
          <p className="charter-funnel-note text-xs text-emerald-300">
            ✓ {i18n.destCustomMatched(state.destinationCustomMatched)}
          </p>
        )}
        {confirmedDest && !state.destinationCustomMatched && (
          <p className="charter-funnel-note text-xs text-amber-300">
            ⚠ {i18n.destCustomUnmatched}
          </p>
        )}
      </div>

      {/* FEATURE_CHARTER_WAYPOINTS: 경유지 입력 — transfer/multi_day 만. 플래그 OFF 시 미노출(무영향). */}
      {charterWaypointsEnabled() && (state.service === 'transfer' || state.service === 'multi_day') && (
        <WaypointsSection state={state} patch={patch} language={language} />
      )}

      {/* batch 9 fix (B9-1+B9-2, 2026-05-09): 픽업 시각 select 블록은 Step 5
          날짜 input 아래로 이동 + 30분 단위 select → 자유 입력 (type="time").
          야간 할증 자동 계산도 Step 5 onChange 에서. */}
    </div>
  );
}

// FEATURE_CHARTER_WAYPOINTS: 경유지 입력 섹션. AddressAutocomplete 로 좌표 확정한 경유지만 state.waypoints 에
//   순서대로 저장. 최대 5(TMAP passList). origin/dest 좌표가 확정돼야 실제 요금 반영(useCharterRouteKm 가 판정).
function WaypointsSection({ state, patch, language = 'en' }: Props) {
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
