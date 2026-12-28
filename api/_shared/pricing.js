/**
 * 가격 해석 SSOT — productType → KRW.
 *
 * 2026-05-03: createPaypalOrder.js 와 (legacy) braintreeCheckout.js 두 곳에서 동일
 * 로직 사용하도록 추출. 이전엔 createPaypalOrder.js 내부 함수만 있어서 ai-planner-full
 * 외 다른 productType (charter, airport_transfer, kpop_shuttle, combo) 지원이 빠져
 * 있었음. 2026-05-07 Braintree 제거 후엔 createPaypalOrder.js 단일 호출자.
 *
 * 데이터 출처: api/_pricing_spec.json (sync-pricing 스크립트가 src/data/pricing_spec.json
 * 에서 복사). 변경 시 양쪽 동기화 필요.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let _spec = null;
let _specError = null;

export function loadPricingSpec() {
  if (_spec) return _spec;
  if (_specError) return null;
  try {
    _spec = JSON.parse(readFileSync(join(__dirname, '..', '_pricing_spec.json'), 'utf-8'));
    return _spec;
  } catch (err) {
    _specError = err.message;
    console.error('[pricing] spec load failed:', err.message);
    return null;
  }
}

// productType → spec key 변환 매핑 (createPaypalOrder.js 와 1:1 동일 유지)
const CHARTER_MAP = {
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

// P1 #10 fix (2026-05-13): COMBO_MAP 하드코딩 제거 — SSOT pricing_spec.json combo_packages 단일 source.
// 콤보 가격 = (airport_key.priceKRW + tour_key.priceKRW) × (1 - discount_percent/100).
// SSOT 키 누락 시 안전 fallback (legacy 배포 환경 호환).
const COMBO_PACKAGES_FALLBACK = {
  combo_airport_seoul:   { airport_key: 'seoul-central', tour_key: 'seoul-city' },
  combo_airport_nami:    { airport_key: 'seoul-central', tour_key: 'seoul-suburb' },
  combo_airport_dmz:     { airport_key: 'seoul-central', tour_key: 'dmz' },
  combo_airport_gangwon: { airport_key: 'seoul-central', tour_key: 'chuncheon-day' },
  combo_airport_busan:   { airport_key: 'seoul-central', tour_key: 'busan-day' },
};
const COMBO_DISCOUNT_PERCENT_FALLBACK = 10;

// AI 플래너 가격 정책 (2026-05-05 운영자 확정 — Option B):
//   정가 (originalKRW)     : ₩26,600 / $19.90 (기존 표시값)
//   Launch promo (-50%)    : -₩13,300 (기존 표시값)
//   고정 판매가            : $9.90 (KRW 13,365 는 1350 정책환율 참고값)
//
// 마케팅 카피 "첫 100명 한정 50% OFF" 는 광고용 — 실제 카운트 enforcement 없음
// (계속 50% 할인 적용). 정가/할인 분리 기록은 Firestore booking 의
// originalAmountKRW + launchDiscountKRW 에 저장 (영수증·어드민 리포트용).
//
// AI 플래너는 디지털 상품 = 사용자 쿠폰/Trip Coins 모두 reject (PR #269 정책).
// 이 launch promo 와 사용자 쿠폰 결합 안 됨.
// 🔴 2026-07-29 (운영자 가격 정책 확정): AI 플래너는 **고정 USD $9.90** 으로 판매한다.
//   이전에는 ₩13,300 을 live 환율로 나눠 청구해서, 환율 1,468 일 때 실제 청구가 $9.06 이었다
//   (화면·마케팅은 $9.90 고정) → 표시가 ≠ 청구가.
//   이제 USD 가 정본이고 KRW 는 **참고 표시용**이다. 결제·환불 판정에 KRW 를 쓰지 않는다.
//   ⚠️ 이 값은 실제 PayPal 승인/Capture 금액이다. 바꾸면 판매가가 바뀐다.
//   ⚠️ 차터 등 KRW 기반 다른 상품은 정책환율 1350을 쓴다.
export const AI_PLANNER_FULL_USD = 9.90;
/** 참고 표시용 KRW (영수증·리포트). 청구 근거 아님. */
export const AI_PLANNER_FULL_KRW = 13_365;
export const AI_PLANNER_FULL_ORIGINAL_KRW = 26_600;
export const AI_PLANNER_LAUNCH_DISCOUNT_RATE = 0.50;
export const AI_PLANNER_LAUNCH_LABEL = 'Launch Special — 첫 100명 한정 50% OFF';

// 2026-05-04 URGENT-1 fix: zone fallback 추정가 결제용 productType. 매트릭스에 없는
// 장거리(부산 등)나 ICN 외 공항 출발도 wizard quote가 산출됐으면 결제 가능하게 함.
// 가격은 productType 하드코딩이 아니라 client가 전달한 customAmountKRW 사용 —
// 호출처(createPaypalOrder)에서 sanity range 체크 후 적용.
export const CUSTOM_ESTIMATE_PRODUCT = 'charter_custom_estimate';
export const CUSTOM_ESTIMATE_MIN_KRW = 30_000;     // 최소 결제 가드 (사기성 1원 결제 차단)
export const CUSTOM_ESTIMATE_MAX_KRW = 10_000_000; // 차량 투어 1회 상한 (관리자 검토 임계치)

export function isCustomEstimateProduct(productType) {
  if (!productType) return false;
  return String(productType).replace(/-/g, '_') === CUSTOM_ESTIMATE_PRODUCT;
}

/** 손님 화면(내 예약·게스트 관리)의 "추정가 정산" 표시 — 저장 표시 또는 추정 상품, 취소·환불된 예약은 뺀다. */
export function bookingShowsReconciliation(booking) {
  return !['CANCELED', 'REFUNDED'].includes(booking?.status)
    && (!!booking?.requiresReconciliation || isCustomEstimateProduct(booking?.productType));
}

/**
 * 사용자/어드민에게 표시되는 productType 라벨. 이메일·텔레그램·바우처 등 사람이 읽는
 * 표면에서 raw productType 키 (charter_custom_estimate 등) 대신 친화적 문구를 노출.
 *
 * 2026-05-04: charter_custom_estimate 만 우선 매핑 (오늘 신규 도입). 나머지 productType
 * 의 raw 키 노출은 기존 wart — 별도 PR 에서 일괄 정리 권장.
 *
 * @param {string|undefined} productType
 * @returns {string} 사람이 읽는 라벨
 */
export function productDisplayLabel(productType) {
  if (!productType) return 'CocoTrip Service';
  const t = String(productType).replace(/-/g, '_');

  // 운영자/어드민 표면(텔레그램, 어드민, 바우처) 한글 라벨. 신규 상품까지 일괄 매핑.
  // 2026-06-08: charter_custom_estimate 만 있던 placeholder 를 전 상품 한글 라벨로 확장.
  const EXACT = {
    ai_planner_full:         'AI 플래너 (Full)',
    charter_custom_estimate: '맞춤 차터 (견적, 정산 대기)',
    charter_multiday:        '다일 차터',
    charter_transfer:        '편도 이동 (차터)',
    tour_hourly:             '시간제 투어',
    tour_seoul_night:        '서울 나이트투어',
    cart:                    '장바구니 (다건 예약)',
    kpop_shuttle_oneway:     'K팝 셔틀 (편도)',
    kpop_shuttle_roundtrip:  'K팝 셔틀 (왕복)',
    concert_van_return:      '공연 전용 밴 (공연 뒤 귀가)',
    concert_van_roundtrip:   '공연 전용 밴 (왕복)',
    charter_seoul_city:      '전세 투어 (서울 시내)',
    charter_seoul_suburb:    '전세 투어 (서울 근교)',
    charter_dmz:             '전세 투어 (DMZ)',
    charter_gangwon:         '전세 투어 (강원)',
    charter_ski:             '전세 투어 (스키 리조트)',
    charter_gyeongju:        '전세 투어 (경주/전주)',
    charter_danyang:         '전세 투어 (단양)',
    charter_chuncheon:       '전세 투어 (춘천)',
    charter_sokcho:          '전세 투어 (속초·설악산)',
    charter_gangneung:       '전세 투어 (강릉)',
    charter_yongpyong:       '전세 투어 (용평·알펜시아)',
    charter_high1:           '전세 투어 (하이원)',
    charter_vivaldi:         '전세 투어 (비발디파크)',
    charter_gyeongju_seoul:  '전세 투어 (경주, 서울 출발)',
    charter_jeonju:          '전세 투어 (전주, 서울 출발)',
    charter_busan:           '전세 투어 (부산)',
    charter_nami_chuncheon:  '남이섬·춘천 투어',
    charter_seoraksan:       '설악산·속초 투어 (서울 출발)',
    charter_gyeongju_busan:  '경주 투어 (부산 출발)',
    charter_suwon:           '수원화성·한국민속촌 투어',
    charter_winter_snow:     '겨울 눈썰매·별빛정원 투어',
    charter_majang:          '마장호수·오두산 투어',
    combo_airport_seoul:     '콤보 (공항 + 서울 시내)',
    combo_airport_nami:      '콤보 (공항 + 남이섬)',
    combo_airport_dmz:       '콤보 (공항 + DMZ)',
    combo_airport_gangwon:   '콤보 (공항 + 춘천)',
    combo_airport_busan:     '콤보 (공항 + 부산)',
  };
  if (EXACT[t]) return EXACT[t];

  // 프리픽스 폴백: 매트릭스/롱테일(도시별 공항 픽업, 미등록 콤보/차터 등).
  if (t.startsWith('airport_')) return '공항 픽업/이동';
  if (t.startsWith('combo_'))   return '콤보 패키지';
  if (t.startsWith('charter_')) return '전세 차터';
  if (t.startsWith('kpop_'))    return 'K팝 셔틀';

  // 인식 못한 키 = 이미 라벨이거나 신규 미등록, 그대로 통과(idempotent).
  return String(productType);
}

/**
 * @param {string} productType
 * @param {number} passengers
 * @returns {number|null} KRW (정수) 또는 null (해석 실패 — 호출처에서 400 처리)
 */
export function resolveKrwAmount(productType, passengers) {
  const spec = loadPricingSpec();
  if (!spec || !productType) return null;
  const normalized = productType.replace(/-/g, '_');

  if (normalized === 'ai_planner_full') return AI_PLANNER_FULL_KRW;

  if (normalized === 'tour_seoul_night') {
    const product = spec.fixed_usd_products && spec.fixed_usd_products.tour_seoul_night;
    const pax = Number(passengers);
    const rate = Number(spec.charter_usd_fix_rate) || 1350;
    if (!product || !Number.isFinite(product.unit_price_usd) || product.unit_price_usd <= 0 || !Number.isSafeInteger(pax) || pax < 1) return null;
    const amount = Math.round(product.unit_price_usd * pax * rate);
    return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
  }

  // charter_custom_estimate — body의 customAmountKRW 사용. 호출처가 직접 처리하므로
  // 여기선 null 반환 (호출처가 isCustomEstimateProduct로 분기 후 별도 처리).
  if (normalized === CUSTOM_ESTIMATE_PRODUCT) return null;

  // 당일 전세 투어
  if (CHARTER_MAP[normalized]) {
    const key = CHARTER_MAP[normalized];
    return (spec.daily_tour_prices[key] || (spec.single_tour_prices || {})[key] || (spec.course_tour_prices || {})[key])?.priceKRW || null;
  }

  // 공항 픽업 (airport_seoul_central → seoul-central 변환)
  if (normalized.startsWith('airport_')) {
    const key = normalized.slice('airport_'.length).replace(/_/g, '-');
    return spec.airport_transfer_prices[key]?.priceKRW || null;
  }

  // 콤보 패키지 — SSOT combo_packages 우선, 없으면 fallback
  // PDF-issue-1 (2026-05-14): per-package discount_percent override 우선 (부산 콤보 5%).
  const ssotCombo = spec.combo_packages?.packages?.[normalized];
  const fbCombo = COMBO_PACKAGES_FALLBACK[normalized];
  const combo = ssotCombo || fbCombo;
  if (combo) {
    const airport = spec.airport_transfer_prices[combo.airport_key]?.priceKRW;
    const tour    = spec.daily_tour_prices[combo.tour_key]?.priceKRW;
    if (!airport || !tour) return null;
    // per-package override > top-level discount_percent > fallback
    // ⚠️ 0% 할인이 fallback(10%)으로 바뀌면 안 되므로 `||` 를 쓰지 않는다.
    //    (레포 pre-commit 가드가 nullish 연산자를 차단해 동치 분기로 적는다.)
    const topLevelPct = spec.combo_packages?.discount_percent;
    const pctValue = (typeof combo.discount_percent === 'number')
      ? combo.discount_percent
      : (topLevelPct === undefined || topLevelPct === null ? COMBO_DISCOUNT_PERCENT_FALLBACK : topLevelPct);
    return Math.round((airport + tour) * (1 - pctValue / 100));
  }

  return null;
}
