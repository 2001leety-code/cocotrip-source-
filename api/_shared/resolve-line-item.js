/**
 * resolve-line-item — 장바구니 라인별 결제 금액 backend SSOT 재계산 (P311).
 *
 * createPaypalOrder.js 의 정본 resolveKrwAmount(L78-129) + dispatch(L205-218) 를
 * 순수 모듈로 복제 — cart(createCartOrder)가 라인마다 동일 공식으로 재계산.
 *
 * ⚠️ 안전 결정 (2026-06-06): createPaypalOrder live 결제 경로를 건드리지 않으려고
 *    dedup(import) 대신 복제 채택. 아래 상수/공식은 createPaypalOrder.js 와 동기 유지 —
 *    resolve-line-item.test.ts 의 source-parity 가드가 상수 divergence 를 잡는다.
 * ⚠️ pricing.js export 의 resolveKrwAmount 는 stale(2-arg, ×durationDays 누락) → 절대 금지.
 *    이 파일은 ×durationDays 포함(P100) — createPaypalOrder 정본과 동일.
 *
 * client items[].priceKRW 완전 불신 — productType + 식별 키만으로 재계산 (변조 차단).
 */
import { resolveMultiDayCheckoutKrw, captainPremiumKrw, packageVehicleKrw } from './charter-multiday-price.js';
import { isCharterExtrasProduct, charterExtrasKrw, charterGuideDays, sanitizeCharterOptions, deriveNightFromPickup, isBasePriceVehicle } from './charter-extras.js';
import { resolveTourCheckoutKrw } from './tour-price.js';
import { isOldTourCardOrder } from './day-tour-cards.js';
import { resolveTransferCheckoutKrw } from './charter-transfer-price.js';
import { isAiPlannerProduct } from './ai-planner-policy.js';
import { fixedUsdPriceFor } from './usd-rate-policy.js';
import { AI_PLANNER_FULL_KRW } from './pricing.js';

// ⚠️ createPaypalOrder.js 와 byte-identical 유지 (source-parity 테스트 가드).
export const CHARTER_MAP = {
  charter_seoul_city:   'seoul-city',
  charter_seoul_suburb: 'seoul-suburb',
  charter_dmz:          'dmz',
  charter_danyang:      'danyang-day',
  charter_chuncheon:    'chuncheon-day',
  charter_sokcho:       'sokcho-day',
  charter_gangneung:    'gangneung-day',
  charter_yongpyong:    'yongpyong-day',
  charter_high1:        'high1-day',
  charter_vivaldi:      'vivaldi-day',
  charter_gyeongju_seoul: 'gyeongju-day',
  charter_jeonju:       'jeonju-day',
  charter_gyeongju:     'gyeongju-jeonju',
  charter_busan:        'busan-day',
  charter_nami_chuncheon: 'nami-chuncheon', // 투어 한 개 값 = SPEC.single_tour_prices
  charter_seoraksan:      'seoraksan-sokcho',
  charter_gyeongju_busan: 'gyeongju-from-busan',
  charter_suwon:          'suwon-folk-village',
  charter_winter_snow:    'winter-snow',
  charter_majang:         'majang-lake',
};
export const COMBO_PACKAGES_FALLBACK = {
  combo_airport_seoul:   { airport_key: 'seoul-central', tour_key: 'seoul-city' },
  combo_airport_nami:    { airport_key: 'seoul-central', tour_key: 'seoul-suburb' },
  combo_airport_dmz:     { airport_key: 'seoul-central', tour_key: 'dmz' },
  combo_airport_gangwon: { airport_key: 'seoul-central', tour_key: 'chuncheon-day' },
  combo_airport_busan:   { airport_key: 'seoul-central', tour_key: 'busan-day' },
};
export const COMBO_DISCOUNT_PERCENT_FALLBACK = 10;
export { AI_PLANNER_FULL_KRW };

/**
 * 정본 resolveKrwAmount — createPaypalOrder.js L78-129 와 동일 공식 (SPEC 인자화).
 * @returns {number|null} KRW, 또는 결제 불가(미존재 키 등) 시 null.
 */
export function resolveKrwAmount(SPEC, productType, passengers, durationDays, vehicle) {
  if (!SPEC) return null;
  const normalized = String(productType || '').replace(/-/g, '_');

  // 7인승 캡틴시트 프리미엄 정액(SSOT vehicles.{vehicle}.captain_premium_krw) — createPaypalOrder.js 정본 미러.
  // staria=33,000 / staria_9=0 / 그 외=0. vehicle 미전달 시 0(기존 동작 보존). CHARTER_MAP day-tour + airport 만 가산.
  const captain = captainPremiumKrw(SPEC, vehicle);

  if (normalized === 'ai_planner_full') return AI_PLANNER_FULL_KRW;

  if (normalized === 'tour_seoul_night') {
    const usd = fixedUsdPriceFor(normalized, passengers);
    return usd === null ? null : usd * (SPEC.charter_usd_fix_rate || 1350);
  }

  // 옛 K-pop 셔틀·공연 전용 밴(concert_van_*)은 장바구니로 안 판다 → 아래 null(결제 불가 상품).

  // 차터/투어 — daily price × 일수 (P100: ×durationDays 필수).
  if (CHARTER_MAP[normalized]) {
    const dpKey = CHARTER_MAP[normalized];
    const dp = SPEC.daily_tour_prices[dpKey] || (SPEC.single_tour_prices || {})[dpKey] || (SPEC.course_tour_prices || {})[dpKey];
    // 2026-12-07: 차종 반영 — createPaypalOrder.js 정본과 같은 packageVehicleKrw (bus·모르는 차종 = null).
    const dailyPrice = packageVehicleKrw(dp ? dp.priceKRW : null, dp ? dp.vehiclePriceKRW : null, vehicle);
    if (!dailyPrice) return null;
    const days = Number.isFinite(durationDays) && durationDays >= 1 ? Math.min(30, Math.floor(durationDays)) : 1;
    return dailyPrice * days + captain;
  }

  // 공항 픽업
  if (normalized.startsWith('airport_')) {
    const key = normalized.slice('airport_'.length).replace(/_/g, '-');
    const ap = SPEC.airport_transfer_prices[key];
    const apBase = packageVehicleKrw(ap ? ap.priceKRW : null, null, vehicle);
    return apBase ? apBase + captain : null;
  }

  // 콤보 — SSOT combo_packages 우선, 없으면 fallback. per-package discount_percent override.
  const ssotCombo = SPEC.combo_packages && SPEC.combo_packages.packages && SPEC.combo_packages.packages[normalized];
  const fbCombo = COMBO_PACKAGES_FALLBACK[normalized];
  const combo = ssotCombo || fbCombo;
  if (combo) {
    const apc = SPEC.airport_transfer_prices[combo.airport_key];
    const tpc = SPEC.daily_tour_prices[combo.tour_key];
    const airport = apc && apc.priceKRW;
    const tour = tpc && tpc.priceKRW;
    if (!airport || !tour) return null;
    // 2026-12-07 검토(꼭 3): 콤보 값은 스타리아 기준 — 다른 차종을 붙이면 거절(createPaypalOrder 정본과 같음).
    if (!isBasePriceVehicle(vehicle)) return null;
    let pctValue;
    if (typeof combo.discount_percent === 'number') {
      pctValue = combo.discount_percent;
    } else if (SPEC.combo_packages && typeof SPEC.combo_packages.discount_percent === 'number') {
      pctValue = SPEC.combo_packages.discount_percent;
    } else {
      pctValue = COMBO_DISCOUNT_PERCENT_FALLBACK;
    }
    return Math.round((airport + tour) * (1 - pctValue / 100));
  }

  return null;
}

/**
 * 라인 dispatch — createPaypalOrder.js L205-218 와 동일 분기. flag 는 opts 로 주입(순수).
 * @param {object} SPEC
 * @param {object} booking  CartItemBooking (productType + 식별 키)
 * @param {object} [opts]  {multidayEnabled, tourHourlyEnabled, transferEnabled, marginGuardEnabled, discountV2, priceModifierKrw}
 * @returns {number|null}
 */
export function resolveLineItemKrw(SPEC, booking, opts = {}) {
  if (!SPEC || !booking) return null;
  const productType = booking.productType;
  if (!productType) return null;

  let core;
  if (productType === 'charter_multiday') {
    core = resolveMultiDayCheckoutKrw(SPEC, booking, !!opts.multidayEnabled, { discountV2: opts.discountV2 });
  } else if (productType === 'tour_hourly') {
    core = resolveTourCheckoutKrw(SPEC, booking, !!opts.tourHourlyEnabled);
  } else if (productType === 'charter_transfer') {
    core = resolveTransferCheckoutKrw(SPEC, booking, !!opts.transferEnabled, { marginGuardEnabled: opts.marginGuardEnabled, discountV2: opts.discountV2 });
  } else {
    core = resolveKrwAmount(SPEC, productType, booking.passengers, booking.durationDays, booking.vehicle);
  }
  if (core == null || !(core > 0)) return core;
  core += opts.priceModifierKrw || 0;
  if (!Number.isSafeInteger(core) || core <= 0) return null;

  // 🔴 차터 옵션·야간할증 가산 (2026-07-18 돈버그 fix) — createPaypalOrder 단건 경로와 동일.
  //   booking.options 는 charterCartItem.ts 가 위저드 state.options 를 boolean 으로 담는다.
  if (isCharterExtrasProduct(productType)) {
    const options = sanitizeCharterOptions(booking.options);
    const night = deriveNightFromPickup(booking.pickupTime, SPEC);
    if (night !== null) options.night = night;
    const extras = charterExtrasKrw(SPEC, core, { vehicle: booking.vehicle, options, guideDays: charterGuideDays(productType, booking.durationDays) });
    if (extras.totalKRW > 0) return core + extras.totalKRW;
  }
  return core;
}

/**
 * cart 전체 합산 재계산 (P311 SSOT). client priceKRW 무시.
 * - 한 라인이라도 resolve=null/<=0 → 전체 거부 (부분 결제 금지, INVALID_LINE)
 * - AI 플래너 하나라도 → 거부 (MIXED_DIGITAL_PHYSICAL — 환율/쿠폰/생성 트리거 상이)
 * - 빈 cart → EMPTY_CART
 * @returns {{ok:true, totalKRW, lines:Array}|{ok:false, code, productType?}}
 */
export function computeCartTotalKrw(SPEC, items, opts = {}) {
  if (!Array.isArray(items) || items.length === 0) return { ok: false, code: 'EMPTY_CART' };
  const lines = [];
  for (const item of items) {
    const booking = item && item.booking;
    if (!booking || !booking.productType) return { ok: false, code: 'INVALID_LINE' };
    if (isAiPlannerProduct(booking.productType)) {
      return { ok: false, code: 'MIXED_DIGITAL_PHYSICAL', productType: booking.productType };
    }
    if (isOldTourCardOrder(booking)) return { ok: false, code: 'OLD_TOUR_CARD', productType: booking.productType };
    const krw = resolveLineItemKrw(SPEC, booking, opts);
    if (krw == null || !(krw > 0)) {
      return { ok: false, code: 'INVALID_LINE', productType: booking.productType };
    }
    lines.push({ productType: booking.productType, amountKRW: krw, booking });
  }
  const totalKRW = lines.reduce((sum, l) => sum + l.amountKRW, 0);
  return { ok: true, totalKRW, lines };
}
