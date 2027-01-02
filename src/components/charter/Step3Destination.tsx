// Step 3: 목적지 선택 — Step1(출발)+Step2(서비스)에 따라 동적 옵션 · i18n
// PR-H: 자유 입력 → AddressAutocomplete (Naver Local Search + 미니 지도 확인 카드).
import { useEffect, useMemo } from 'react';
import {
  AIRPORT_TRANSFER_PRICES,
  DAILY_TOUR_PRICES,
  DISTANCE_MATRIX,
  OVERTIME_HOURLY_KRW,
} from '@/data/charterPricing';
import { farRoadKm } from '../../../api/_shared/far-fare.js';
import type { WizardState } from './types';
import { getWizardI18n } from './wizard-i18n';
import { normalizeDestinationToMatrixKey } from './destinationKeyMap';
import { dayTourCardKey } from './dayTourCard';
import { tourHourlyPay } from './resolveProductType';
import { ESTIMATE_RECONCILE_TOLERANCE_PCT } from '@/lib/estimateConsent';
import { AIRPORT_PLACES, NO_DESTINATION, airportAddress, airportCardsShown } from './airportPlaces';
import { AddressAutocomplete, type AddressResult } from './AddressAutocomplete';
import { charterWaypointsEnabled } from '@/lib/charterRouteKm';
import { translations } from '@/i18n';
import {
  airportDestinationLabel,
  dayTourDestinationLabel,
  matrixDestinationLabel,
} from './destinationDisplayLabels';
// 어느 출발지에서 어떤 카드가 보이는지 정하는 표(순수 파일 — 화면 파일은 부품만 내보낸다).
import { AIRPORT_PRODUCT_ORIGIN, DAY_TOUR_ORIGINS, ICN_HIDDEN_AIRPORT_KEYS, dayTourOrigin, dayTourVisibleForOrigin } from './destinationOrigins';

const MAX_WAYPOINTS = 5; // TMAP passList 제한

// 주소로 고른 하루 투어가 편도 이만큼 넘게 멀면, 차에 오래 있는 것과 9시간 뒤의 추가 요금을 3단계에서 미리 알린다(값과 다음 단추는 그대로).
// 투어 카드에 있는 곳은 카드마다 시간이 적혀 있어 알리지 않는다. 투어로 파는 먼 곳(단양, 평창)도 서울에서 편도 150km 를 넘는다.
const FAR_TOUR_KM = 150;
// 번역 파일이 아니라 여기에 둔다 — 영어 파일은 첫 화면 묶음에 들어가 크기 한도를 넘는다.
//   hourly = 시간제로 바로 결제하는 곳(영수증과 같은 9시간 뒤 추가 요금). 차종은 다음 단계에서 고르므로 두 차종 값을 모두 적는다.
//   estimate = 추정가로 결제하는 곳. 9시간 요금이 아니라 결제 화면에서 동의하는 정산(estimateConsent)이 적용된다.
const FAR_TOUR_TEXT: Record<'ko' | 'en' | 'ja' | 'zh', { far: (km: number) => string; hourly: (staria: string, sprinter: string) => string; estimate: (pct: number) => string }> = {
  ko: {
    far: (km) => `이 곳은 멀어서(편도 약 ${km}km) 차에서 보내는 시간이 깁니다.`,
    hourly: (staria, sprinter) => `하루 이용이 9시간을 넘으면 1시간에 스타리아 ${staria}, 스프린터 ${sprinter}을 현장에서 냅니다.`,
    estimate: (pct) => `지금 금액은 추정가입니다. 실제 거리나 운행 시간이 추정보다 ${pct}% 넘게 길어지면 운행 뒤에 차액을 더 냅니다.`,
  },
  en: {
    far: (km) => `This place is far (about ${km} km one way), so you will spend a long time in the car.`,
    hourly: (staria, sprinter) => `If the day goes over 9 hours, each extra hour costs ${staria} for a Staria or ${sprinter} for a Sprinter, paid on site.`,
    estimate: (pct) => `This price is an estimate. If the real distance or driving time is more than ${pct}% longer, you pay the difference after the trip.`,
  },
  ja: {
    far: (km) => `遠い場所のため（片道約${km}km）、車で過ごす時間が長くなります。`,
    hourly: (staria, sprinter) => `1日のご利用が9時間を超えると、1時間につきスタリア${staria}、スプリンター${sprinter}を現地でお支払いいただきます。`,
    estimate: (pct) => `表示の金額は概算です。実際の距離または運行時間が概算より${pct}%を超えて長くなった場合は、運行後に差額をお支払いいただきます。`,
  },
  zh: {
    far: (km) => `该地点较远（单程约${km}公里），乘车时间较长。`,
    hourly: (staria, sprinter) => `当天用车超过9小时后，每多1小时需现场支付：Staria ${staria}，Sprinter ${sprinter}。`,
    estimate: (pct) => `当前金额为预估价。如实际距离或行驶时间比预估长出超过${pct}%，需在行程结束后补付差额。`,
  },
};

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

/** unknown = 거리를 재는 중이거나 아직 고를 것이 남았다, ready = 값이 나왔다, ask = 값은 나왔지만 예약은 문의로, none = 값을 말할 수 없다. */
export type DestinationPrice = 'unknown' | 'ready' | 'ask' | 'none';

interface DestinationOption {
  key: string;
  title: string;
  sub?: string;
  /** 공항 카드(airportPlaces.ts) — 권역 키가 아니라 주소처럼 넣는다. */
  airport?: boolean;
}

interface Props {
  state: WizardState;
  patch: (p: Partial<WizardState>) => void;
  language?: 'ko' | 'en' | 'ja' | 'zh';
  /** 저장본에서 경유지를 뺐다 → 다시 넣으라고 알린다. */
  stopsRemoved?: boolean;
  /** 같은 화면에 나오는 견적의 상태 — 주소로 고른 곳 아래 안내가 값과 다른 말을 하지 않게 한다. 없으면 아직 모른다. */
  price?: DestinationPrice;
  /** 견적이 센 편도 거리. 모르면 비운다 — 먼 곳 안내도 나오지 않는다. */
  distanceKm?: number;
}

export function Step3Destination({ state, patch, language = 'en', stopsRemoved = false, price, distanceKm }: Props) {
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

  const tourOrigin = dayTourOrigin(state); // 주소로 넣은 출발지도 서울 쪽인지 부산 쪽인지 정한다 — 값과 같은 함수
  const airportCards = airportCardsShown(state);
  const options: DestinationOption[] = useMemo(() => {
    const list: DestinationOption[] = [];

    if (state.service === 'airport_transfer') {
      // 서울에서 떠나면 공항이 먼저다. 값은 호텔 자리에 따라 달라 카드에 적지 않는다 — 누르면 아래에 나온다.
      if (airportCards) for (const place of AIRPORT_PLACES) list.push({ key: place.key, title: place.name[language], airport: true });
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
        if (!dayTourVisibleForOrigin(key, tourOrigin)) continue;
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
  }, [state.service, state.origin, airportCards, tourOrigin, language, i18n.minutesUnit]);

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
  useEffect(() => {
    if (staleCardKey) patch({ destinationKey: undefined });
  }, [staleCardKey, patch]);

  // 주소로 적은 곳이 카드에 있는 먼 곳이면 그 카드 이름을 알린다 — 거리표에 없는 단양도 값이 나온다.
  const typedCard = state.destinationCustom ? dayTourCardKey(state) : null;
  const typedCardName = options.find((o) => o.key === typedCard)?.title;
  // 2026-12-25: 거리표에 없는 곳이면 값이 바로 아래에 나와도 "WhatsApp 으로 문의"라고 했다 → 안내는 표가 아니라 값을 따른다.
  const typedName = state.destAirport ? undefined : typedCardName || (state.destinationCustomMatched && matrixDestinationLabel(state.destinationCustomMatched, language));
  const typedPrice = price ?? (typedName ? 'ready' : 'none');
  const won = (n: number) => `₩${n.toLocaleString('ko-KR')}`;
  const farText = FAR_TOUR_TEXT[language] || FAR_TOUR_TEXT.en;
  const farTour = state.service === 'day_tour' && !typedCard && typeof distanceKm === 'number' && distanceKm > FAR_TOUR_KM && !!OVERTIME_HOURLY_KRW[state.vehicle ?? 'staria'];

  /** 주소 검색에서 고른 곳. 공항 카드도 이 길로 온다 → 길과 값이 주소로 고른 것과 같다. */
  const pickPlace = (coord: AddressResult, destAirport?: string) => {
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
      destAirport,
    });
  };

  return (
    <div className="charter-funnel-step-body space-y-2.5 sm:space-y-5">
      {options.length === 0 && !(state.service === 'day_tour' && state.origin) && (
        <p className="charter-funnel-note charter-funnel-note-neutral text-sm text-white/55 py-4">{i18n.selectOriginFirst}</p>
      )}
      <div data-testid="charter-destination-grid" className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
        {options.map(opt => {
          const selected = opt.airport ? state.destAirport === opt.key : state.destinationKey === opt.key && !state.destAirport;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={selected}
              data-testid="charter-destination-card"
              data-destination-key={opt.key}
              onClick={() => {
                const airport = opt.airport ? airportAddress(opt.key, language) : null;
                if (airport) pickPlace(airport, opt.key);
                else patch({ ...NO_DESTINATION, destinationKey: opt.key }); // 권역 카드 선택 시 자유입력 좌표 reset.
              }}
              className={`charter-funnel-option min-h-[72px] rounded-xl border px-2.5 py-2.5 text-left transition-all sm:min-h-[92px] sm:rounded-2xl sm:p-4 ${
                selected
                  ? 'border-[#B668FC] bg-[#251B33] shadow-sm'
                  : 'border-white/10 bg-white/[0.035] hover:border-[#B668FC]/40 hover:bg-white/[0.055]'
              }`}
            >
              <p className="line-clamp-2 min-h-[2lh] break-words text-xs font-bold leading-snug text-white/90 sm:text-[15px]">{opt.title}</p>
              {opt.sub && <p className="charter-funnel-option-sub mt-0.5 text-[9px] leading-relaxed text-white/55 sm:mt-2 sm:text-xs">{opt.sub}</p>}
              {/* 주소 칸 아래의 같은 안내는 카드 목록 밑이라 폰에서 안 보인다 → 고른 카드에도 적는다. */}
              {opt.airport && selected && typedPrice === 'ask' && <p className="charter-funnel-option-sub mt-1 text-xs leading-relaxed text-white/70">{i18n.destCustomAskToBook}</p>}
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
            if (coord) pickPlace(coord);
            else patch(NO_DESTINATION);
          }}
        />
        {confirmedDest && (typedPrice === 'ready' || typedPrice === 'ask') && (
          <p className="charter-funnel-note text-xs text-emerald-300">
            ✓ {typedPrice === 'ask' ? i18n.destCustomAskToBook : typedName ? i18n.destCustomMatched(typedName) : i18n.destCustomPriced}
          </p>
        )}
        {confirmedDest && typedPrice === 'none' && (
          <p className="charter-funnel-note text-xs text-amber-300">
            ⚠ {i18n.destCustomUnmatched}
          </p>
        )}
        {confirmedDest && farTour && (
          <p data-testid="charter-far-tour" className="charter-funnel-note text-xs leading-relaxed text-amber-300">
            {farText.far(Math.round(distanceKm / 10) * 10)}{language === 'ja' || language === 'zh' ? '' : ' '}
            {tourHourlyPay(state) ? farText.hourly(won(OVERTIME_HOURLY_KRW.staria_9), won(OVERTIME_HOURLY_KRW.sprinter)) : farText.estimate(ESTIMATE_RECONCILE_TOLERANCE_PCT)}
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
