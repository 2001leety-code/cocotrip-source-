/**
 * Vercel API Route: Create PayPal Order
 * POST /api/createPaypalOrder
 *
 * 가격은 pricing_spec.json(SSOT)에서 해석. sync-pricing 스크립트가 복사한
 * api/_pricing_spec.json을 런타임에 읽는다. 기존 PRODUCT_PRICES 하드코딩 제거됨.
 */
import { randomUUID } from 'node:crypto';
import { Buffer } from 'buffer';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { getPaypalAccessToken, resolveIsSandbox } from './_shared/paypal.js';
import { isPastCutoff, getCutoffHours } from './_shared/booking-cutoff.js';
import { MEETING_POINT_TIME } from './_shared/booking-details.js';
import { checkSharedTourDate, isSharedTourProduct } from './_shared/shared-tour.js';
import { isOldNamiOrder, oldNamiPageText } from './_shared/old-nami-page.js';
import { stopsNotPriced, stopsRefreshText } from './_shared/multiday-stops.js';
import { agreedSwap, isClosedDay } from './_shared/closed-days.js';
import { blockedTripStart } from './_shared/day-blocks.js';
import { checkCourseDate } from './_shared/course-season.js';
import { checkAiPlannerCouponPolicy, isAiPlannerProduct } from './_shared/ai-planner-policy.js';
import { checkPlannerOrderInput, normalizePrepayInput, loadPrepayFoodIndex, prepaySnapshotFields, isPrepayCheckedProduct } from './_shared/prepay-coverage.js';
import { acquireSlotLock, fetchServerSlotCapacity } from './_shared/slot-capacity.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { exceededGuestCap, OVER_CAPACITY_CODE, overCapacityText } from '../src/lib/passengerCap.js';
import { resolveMultiDayCheckoutKrw, multiDayListBaseKrw, captainPremiumKrw, packageVehicleKrw } from './_shared/charter-multiday-price.js';
import { verifyCouponForCharge } from './_shared/coupon-charge.js';
import { featureEnabled } from './_shared/feature-flag.js';
import { resolveTourCheckoutKrw } from './_shared/tour-price.js';
import { isOldEstimateOrder, isOldTourCardOrder } from './_shared/day-tour-cards.js';
import { resolveTransferCheckoutKrw, transferListBaseKrw } from './_shared/charter-transfer-price.js';
import { fetchTmapCarRouteKm, extractRouteCoords } from './_tmap_car_route.js';
import { applyTotalDiscountCap, TOTAL_DISCOUNT_CAP_PCT } from './_shared/total-discount-cap.js';
import { getFailClosedRuntimeFlag, getRuntimeFlags } from './_shared/runtime-flags.js';
import { siteDepositOf, siteDepositOn } from './_shared/site-deposit.js';
import { fixedUsdPriceFor } from './_shared/usd-rate-policy.js';
import { checkConcertVanOrder, isConcertVanProduct } from './_shared/concert-van.js';
import { loadConcerts } from './_shared/concert-list.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { hhmm } from './_shared/pickup-time.js';
import { pickedOrderTime } from './_shared/refund-start-time.js';
// charter_custom_estimate (zone-fallback 추정가 즉시결제) SSOT — 상수/판별을 pricing.js 에서
// 직접 import 해 sanity range 가 어드민/스캔(admin-scan-suspect-bookings.js) 과 단일 source 로 유지.
// 하드코딩 시 범위가 drift 되어 한쪽만 바뀌면 정산/차단 기준 불일치 발생.
import { AI_PLANNER_FULL_KRW, CUSTOM_ESTIMATE_MIN_KRW, CUSTOM_ESTIMATE_MAX_KRW, isCustomEstimateProduct } from './_shared/pricing.js';
import { buildEstimateConsentRecord } from './_shared/estimate-consent.js';
// 🔴 2026-07-18 차터 옵션 미청구 fix: 옵션(면허가이드 30만 등)·야간할증이 표시 총액에만 있고
//   청구에서 통째로 빠지던 돈버그. 프론트 미러 = src/lib/charterExtras.ts (P311).
import { isCharterExtrasProduct, charterExtrasKrw, charterGuideDays, sanitizeCharterOptions, deriveNightFromPickup, isBasePriceVehicle, pricedWithOldNightHours } from './_shared/charter-extras.js';
import { alertPaymentError } from './_shared/payment-error-alert.js';
import { findUnfinishedCheckout, findPaidSameProduct, newCheckoutCapability, checkoutCookie, verifyBearerMember } from './_shared/payment-fulfillment-recovery.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

// ── 표준 응답 래퍼 ──
const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

/** 주문을 만들다 난 뜻밖의 오류 → 운영자. 아직 청구 전이라 처리기마다 5분에 한 번으로 묶는다. */
const reportError = (err) => alertPaymentError(err, {
  source: 'createPaypalOrder', alert: 'errorOpenPayment', beforeMoney: true,
});

// ── pricing_spec.json 로드 (module-level, cold-start 1회) ──
const __dirname = dirname(fileURLToPath(import.meta.url));
let SPEC = null;
let SPEC_LOAD_ERROR = null;
try {
  SPEC = JSON.parse(readFileSync(join(__dirname, '_pricing_spec.json'), 'utf-8'));
} catch (err) {
  SPEC_LOAD_ERROR = err.message;
  console.error('[createPaypalOrder] spec load failed:', err.message);
}

// ── productType → 가격 해석 ──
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

// airport_<key>: underscore → hyphen 변환 (예: airport_seoul_central → seoul-central, airport_gapyeong_nami → gapyeong-nami)
// 단, 'seoul_gangnam' → 'seoul-gangnam', 'pyeongchang_yongpyong' → 'pyeongchang-yongpyong'은 모두 underscore → hyphen.

// P1 #10 fix (2026-05-13): COMBO_MAP 하드코딩 제거 — SSOT pricing_spec.json combo_packages
// 단일 source. 콤보 가격 = (airport_key.priceKRW + tour_key.priceKRW) × (1 - discount_percent/100).
// SSOT 키 누락 시 안전 fallback (legacy 배포 환경 호환).
const COMBO_PACKAGES_FALLBACK = {
  combo_airport_seoul:   { airport_key: 'seoul-central', tour_key: 'seoul-city' },
  combo_airport_nami:    { airport_key: 'seoul-central', tour_key: 'seoul-suburb' },
  combo_airport_dmz:     { airport_key: 'seoul-central', tour_key: 'dmz' },
  combo_airport_gangwon: { airport_key: 'seoul-central', tour_key: 'chuncheon-day' },
  combo_airport_busan:   { airport_key: 'seoul-central', tour_key: 'busan-day' },
};
const COMBO_DISCOUNT_PERCENT_FALLBACK = 10;

// AI 플래너 서비스는 전세 가격과 별개 상품 (유료 플래너 $9.90)

// 정액 쿠폰 차감 후 주문 최소가 — $0/음수 주문 방지 플로어 (fixed 쿠폰 ≥ 주문액 케이스).
const MIN_CHARGE_KRW = 1_000;

function resolveKrwAmount(productType, passengers, durationDays, vehicle) {
  if (!SPEC) return null;
  const normalized = productType.replace(/-/g, '_');

  // 7인승 캡틴시트 프리미엄 정액(SSOT vehicles.{vehicle}.captain_premium_krw) — body.vehicle 로 조회.
  // 프론트 resolveProductType.ts(airport/day_tour 패키지 경로) 가 동일 가산 → 표시가==청구가(P311).
  // staria=33,000 / staria_9=0 / 그 외=0. vehicle 미전달(레거시 결제 호출) 시 0 — 기존 동작 보존.
  const captain = captainPremiumKrw(SPEC, vehicle);

  // AI 플래너 — 디지털 상품, fixed price (durationDays 무관)
  if (normalized === 'ai_planner_full') return AI_PLANNER_FULL_KRW;

  // Seoul night tour: native USD base is $59/passenger. Convert its base to KRW at the
  // fixed policy rate so existing eligible discounts and trusted slot modifiers still apply.
  if (normalized === 'tour_seoul_night') {
    const product = SPEC.fixed_usd_products?.tour_seoul_night;
    const pax = Number(passengers);
    const rate = Number(SPEC.charter_usd_fix_rate) || 1350;
    if (!product || !Number.isFinite(product.unit_price_usd) || product.unit_price_usd <= 0 || !Number.isSafeInteger(pax) || pax < 1) return null;
    return Math.round(product.unit_price_usd * pax * rate);
  }

  // 공연 전용 밴(concert_van_*)은 여기 없다 — 값은 공연장이 정하므로 handler 가 concert-van.js 로 따로 센다.
  // 차터/투어 — daily price × 일수.
  // P100 (2026-05-19) fix: 기존엔 `× durationDays` 누락 → multi-day charter 가
  // 1-day 가격으로 결제됨 → 운영자 4-day 무료 손해 (Seoul 5-day = 4×330k 손해).
  // 운영자 정책: charter 는 daily unit rate. 1-day 결제는 durationDays=1 또는
  // undefined fallback 으로 그대로 동작 (backward-compat).
  if (CHARTER_MAP[normalized]) {
    // 2026-12-07: 차량값 = 차종 고정값(서울 시내 스프린터 600,000) 우선, 없으면 기본가 × 차종 배수(sprinter 2.0).
    //   bus·모르는 차종 = null → 아래 null 검사가 400. vehicle 미전달 = 기본가(옛 호출 호환).
    const _key = CHARTER_MAP[normalized];
    const _tour = SPEC.daily_tour_prices[_key] || (SPEC.single_tour_prices || {})[_key] || (SPEC.course_tour_prices || {})[_key];
    const dailyPrice = packageVehicleKrw(_tour ? _tour.priceKRW : null, _tour ? _tour.vehiclePriceKRW : null, vehicle);
    if (!dailyPrice) return null;
    // durationDays sanity: 1~30 cap (음수/0/거대 값 차단). undefined 면 1-day.
    const days = Number.isFinite(durationDays) && durationDays >= 1 ? Math.min(30, Math.floor(durationDays)) : 1;
    // 7인승 캡틴시트 프리미엄 정액 가산 (9인승=0). 프론트 resolveProductType.ts day_tour 패키지 경로와 동일 → P311.
    return dailyPrice * days + captain;
  }

  // 공항 픽업
  if (normalized.startsWith('airport_')) {
    const key = normalized.slice('airport_'.length).replace(/_/g, '-');
    // 2026-12-07: 차종 배수 반영(sprinter = 기본가 × 2.0, 화면 resolveProductType 공항 식과 같음). bus·모르는 차종 = null.
    const _ap = SPEC.airport_transfer_prices[key];
    const base = packageVehicleKrw(_ap ? _ap.priceKRW : null, null, vehicle);
    if (base == null) return null;
    // 7인승 캡틴시트 프리미엄 정액 가산 (9인승=0). 프론트 resolveProductType.ts airport 패키지 경로와 동일 → P311.
    return base + captain;
  }

  // 콤보 패키지 — SSOT combo_packages 우선, 없으면 fallback (legacy 배포 환경 호환)
  // PDF-issue-1 (2026-05-14): per-package discount_percent override 우선 (부산 콤보 5%).
  const ssotCombo = SPEC.combo_packages?.packages?.[normalized];
  const fbCombo = COMBO_PACKAGES_FALLBACK[normalized];
  const combo = ssotCombo || fbCombo;
  if (combo) {
    const airport = SPEC.airport_transfer_prices[combo.airport_key]?.priceKRW;
    const tour    = SPEC.daily_tour_prices[combo.tour_key]?.priceKRW;
    if (!airport || !tour) return null;
    // 2026-12-07 검토(꼭 3): 콤보 값은 스타리아 기준 — sprinter·bus 등을 붙이면 400(값은 스타리아, 기록은 스프린터 차단).
    if (!isBasePriceVehicle(vehicle)) return null;
    // per-package override > top-level discount_percent > fallback
    const pctValue = (typeof combo.discount_percent === 'number')
      ? combo.discount_percent
      : (SPEC.combo_packages?.discount_percent ?? COMBO_DISCOUNT_PERCENT_FALLBACK);
    return Math.round((airport + tour) * (1 - pctValue / 100));
  }

  return null;
}

// Launch (2026-04-30) 부터 live 결제만 사용. sandbox 분기 필요 시 이메일 추가.
const TEST_ACCOUNTS = [];

// 멀티데이(1박+) 차터 즉시결제 가격 backend SSOT 재계산은 _shared/charter-multiday-price.js 로 이동
// (resolveMultiDayCheckoutKrw — 플래그 + matrix km 조회 + 재계산). ⚠️ FEATURE_MULTIDAY_CHECKOUT
// 플래그 OFF 기본 → prod 멀티데이 즉시결제 비활성(현행 WhatsApp 협의 유지). 운영자가 (1) WhatsApp→
// 즉시결제 정책 전환 결정 + (2) 실 PayPal e2e 검증 후 ON.

// PayPal token + baseUrl resolution moved to api/_shared/paypal.js
// (shared with cancelBooking.js + capturePaypalOrder.js).

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, JSON_CORS); return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED'))); }

  if (!SPEC) {
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify(_err(`Pricing spec load failed: ${SPEC_LOAD_ERROR}`, 'SPEC_MISSING')));
  }

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    let { productType, passengers = 1, dateStart = '', dateEnd = '', durationDays } = body;
    const { pickupTime = '', language = 'en', promoCode, userEmail = '', couponDocId, couponUserId, expectedUSD } = body;
    if (!productType) { res.writeHead(400, JSON_CORS); return res.end(JSON.stringify(_err('productType is required', 'MISSING_FIELDS'))); }

    // AI 플래너 = 디지털 상품 — 모든 쿠폰/프로모 reject (운영자 정책 2026-05-05).
    // PR #433 (Y-H10): policy 를 api/_shared/ai-planner-policy.js 로 추출 →
    // capturePaypalOrder.js 도 같은 helper 호출 (이전엔 createPaypalOrder 만
    // 검증해서 capture-time 우회 가능했음).
    const aiPlannerGate = checkAiPlannerCouponPolicy({ productType, promoCode, couponDocId });
    if (!aiPlannerGate.ok) {
      console.warn('[createPaypalOrder] AI Planner coupon rejected:', aiPlannerGate.debug);
      res.writeHead(aiPlannerGate.status, JSON_CORS);
      return res.end(JSON.stringify(_err(aiPlannerGate.error, aiPlannerGate.code)));
    }
    const isAiPlanner = isAiPlannerProduct(productType);
    // 옛 1인 값 K-pop 셔틀은 2026-12-20 부터 새 주문을 받지 않는다(운영자). 옛 화면에는 이 글만 닿는다.
    // 공연 전용 밴은 서버 스위치 CONCERT_VAN_ENABLED='true' 일 때만 새 주문을 받는다(운영자 2026-12-21, 기본 꺼짐).
    //   화면 스위치(VITE_FEATURE_CONCERT_VAN)와 같이 켠다. 이미 만든 주문의 결제 확정은 아래 주석처럼 그대로 된다.
    const offSale = /^kpop[_-]shuttle/i.test(String(productType))
      ? 'K-pop shuttle bookings are closed right now. Please do not send a payment. Message us on WhatsApp.'
      : isConcertVanProduct(productType) && process.env.CONCERT_VAN_ENABLED !== 'true'
        ? 'Concert Private Van bookings are not open yet. Please do not send a payment. Message us on WhatsApp.' : '';

    // 🔴 2026-10-10 recovery contract: while an earlier capture in THIS browser (either flow) is unresolved,
    //   no new order may be created — the customer must reconcile the same order first. Cookie present but
    //   storage unreadable = fail closed (no money moves yet, retry is safe). No cookie = nothing to check.
    try {
      const unfinished = await findUnfinishedCheckout({ db: initAdminDb('createPaypalOrder-recovery'), req });
      if (unfinished) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(unfinished));
      }
    } catch (recoveryErr) {
      console.error('[createPaypalOrder] unfinished-checkout check failed → order creation blocked (fail-closed):', recoveryErr.message);
      await reportError(recoveryErr);
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err(offSale || 'Could not verify earlier payments right now — please retry', 'RECOVERY_CHECK_UNAVAILABLE')));
    }
    // 끝나지 않은 결제 안내(위)가 먼저다. 이미 만든 주문의 결제 확정은 주문 사본으로 그대로 되고,
    //   이미 QR 로 보낸 돈의 신고(manual-payment-request)도 계속 받는다.
    if (offSale) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err(offSale, 'PRODUCT_NOT_ON_SALE')));
    }
    const checkoutCapability = newCheckoutCapability();
    const owner = await verifyBearerMember(req.headers && req.headers.authorization);
    const ownerUid = owner && owner.uid;

    // 🔴 2026-12-20 공연 전용 밴: 값·공연장·공연 시작·마감·예약 글을 모두 서버가 정한다(concert-van.js).
    //   아래 공통 길에는 서버 값만 넘긴다 — 요청의 날짜·시각·차종·슬롯·옵션은 이 상품에서 읽지 않는다.
    let van = null;
    if (isConcertVanProduct(productType)) {
      const checked = checkConcertVanOrder({ spec: SPEC, concerts: loadConcerts(), body });
      if (!checked.ok) {
        console.warn('[createPaypalOrder] concert van refused → no PayPal order:', checked.code);
        res.writeHead(checked.status, JSON_CORS);
        return res.end(JSON.stringify({ ..._err(checked.error, checked.code), ...(checked.cutoffHours ? { cutoffHours: checked.cutoffHours } : {}) }));
      }
      van = checked.order;
      ({ productType, passengers } = van);
      dateStart = van.showDate;
      dateEnd = van.showDate;
      durationDays = undefined;
    }

    // 2026-12-23 운영자: 손님은 스타리아 7인승 6명, 9인승 7명까지, 8명부터 스프린터. 새 주문만 본다 —
    //   이미 만든 주문의 결제 확정·변경·환불은 이 검사를 부르지 않는다(8~9명으로 받은 예약은 그대로).
    //   공연 전용 밴은 위에서 자기 규칙(1~7명)으로 이미 봤다.
    const overCap = van ? null : exceededGuestCap({ productType, vehicle: body.vehicle, passengers });
    if (overCap !== null) {
      console.warn('[createPaypalOrder] party over the vehicle cap → no PayPal order:', { productType, cap: overCap });
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err(overCapacityText(language), OVER_CAPACITY_CODE)));
    }

    // 🔴 2026-12-22 결제 기록(KNOWN-RISKS 14번): 이 브라우저가 같은 상품을 이미 결제했으면 새 주문 전에 한 번 묻는다(막지 않는다).
    //   위의 안 끝난 결제 막기가 먼저다. 묻는 화면(askPaidSame)만 묻고, "한 번 더 예약"은 서버가 준 확인값(paidSameAck)을 붙여 다시 온다.
    //   읽지 못하면 주문을 만들지 않는다(돈은 아직 안 움직였다, 다시 시도 안전).
    try {
      const paidSame = await findPaidSameProduct({
        db: initAdminDb('createPaypalOrder-paid-same'), req, productType, verifiedUid: ownerUid,
        canAsk: body.askPaidSame === true, ack: typeof body.paidSameAck === 'string' ? body.paidSameAck : '',
      });
      if (paidSame) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(paidSame));
      }
    } catch (paidErr) {
      console.error('[createPaypalOrder] paid-same check failed → order creation blocked (fail-closed):', paidErr.message);
      await reportError(paidErr);
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err('Could not verify earlier payments right now — please retry', 'RECOVERY_CHECK_UNAVAILABLE')));
    }

    // 🔴 2026-10-26 B6-1: AI 플래너(풀) — 결제 전 식이 커버리지 서버 확인. 플래너 입력을 서버가 다시 정규화하고
    //   생성 단계와 같은 게이트로 검사한다. 실패하면 PayPal 주문을 만들지 않는다(돈이 움직이기 전, 재시도 안전).
    //   통과한 정규 입력·지문은 아래 snapshot 에 저장 → capture 직전 재검사·ai-planner-full 입력 대조의 근거.
    let prepayFields = null;
    if (isPrepayCheckedProduct(productType)) {
      //   출발일 > KST 오늘(생성 단계와 같은 함수)도 여기서 — 자정을 넘겨 결제된 주문이 생성 단계 400 으로 막히지 않게.
      const normalized = normalizePrepayInput(body.plannerInput, { requireFutureStart: true });
      const foodIndex = normalized.ok && normalized.input.diets.length ? await loadPrepayFoodIndex() : null;
      const checked = checkPlannerOrderInput(body.plannerInput, foodIndex, body.language);
      if (!checked.ok) {
        console.warn('[createPaypalOrder] planner input rejected before order → no PayPal order:', checked.code, checked.details || '');
        res.writeHead(checked.status, JSON_CORS);
        return res.end(JSON.stringify({ ..._err(checked.message, checked.code), ...(checked.details ? { details: checked.details } : {}) }));
      }
      prepayFields = prepaySnapshotFields(checked.input, foodIndex);
    }

    // 정해진 코스: 마지막 날 뒤·예약 마감 뒤·운영자가 닫은 날은 받지 않는다 — 달력도 막지만 옛 화면·직접 호출이 남는다.
    const courseDate = await checkCourseDate({ getDb: () => initAdminDb('createPaypalOrder-course-date'), spec: SPEC, productType, date: dateStart });
    if (!courseDate.ok) {
      res.writeHead(courseDate.status, JSON_CORS);
      return res.end(JSON.stringify(_err(courseDate.error, courseDate.code)));
    }

    // PR-R (2026-05-08): 예약 마감 정책 검증 — 값의 SSOT = _shared/booking-cutoff.js
    // (2026-07-28 운영자: 상품군 분리 — 전세차량 1h / 투어 8h. 옛 "전 상품 12h 통일"은 폐기)
    // - AI 플래너 = 디지털 상품 — 마감 검증 X (즉시 생성, 출발 일정 무관)
    // - charter_custom_estimate: dateStart + pickupTime 있으면 검증 (없으면 skip — 협의 폼)
    // - 공연 전용 밴: 위에서 공연 시작 시각으로 이미 검증
    if (!isAiPlanner && !van && dateStart) {
      try {
        // 나이트투어는 집합 시각이 정해져 있다 — 화면이 보낸 시각으로 마감을 늦출 수 없게 서버 값을 쓴다.
        if (isPastCutoff(dateStart, isSharedTourProduct(productType) ? MEETING_POINT_TIME : pickupTime, productType, durationDays)) {
          const cutoffHours = getCutoffHours(productType, durationDays);
          console.warn('[createPaypalOrder] Booking past cutoff:', { productType, dateStart, pickupTime, durationDays, cutoffHours });
          res.writeHead(400, JSON_CORS);
          return res.end(JSON.stringify({
            ok: false,
            error: '예약 마감 시간이 지났습니다. 빠른 예약은 챗 상담을 이용해주세요.',
            code: 'BOOKING_CLOSED',
            cutoffHours,
          }));
        }
      } catch (cutoffErr) {
        // 잘못된 날짜 포맷 등 — 명시적 400 (silent fail 금지).
        console.error('[createPaypalOrder] cutoff check failed:', cutoffErr.message);
        res.writeHead(400, JSON_CORS);
        return res.end(JSON.stringify(_err(`Invalid date/time: ${cutoffErr.message}`, 'INVALID_DATE')));
      }
    }
    // 남이섬이 자기 값을 갖기 전(old-nami-page.js), 먼 곳 투어를 나누기 전(day-tour-cards.js)에 열어 둔 화면 — 옛 값으로 팔지 않는다.
    if (isOldNamiOrder(body) || isOldTourCardOrder(body) || isOldEstimateOrder(body)) {
      console.warn('[createPaypalOrder] old tour page refused:', { productType, dateStart });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(oldNamiPageText(language), 'PRICE_CHANGED')));
    }
    // 여러 날 차터: 들르는 곳이 있는지 모르거나, 있는데 길을 못 재면 곧장 가는 값으로 팔지 않는다(multiday-stops.js).
    if (featureEnabled(process.env.FEATURE_CHARTER_WAYPOINTS) && stopsNotPriced(body, !!extractRouteCoords(body)?.waypoints.length)) {
      console.warn('[createPaypalOrder] multi-day stops unknown, refused:', { productType, dateStart });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err(stopsRefreshText(language), 'PRICE_CHANGED')));
    }
    // 핵심 코스가 쉬는 날(DMZ 월요일·평일 공휴일 등)은 팔지 않는다 — 화면과 같은 표(closed-days.js).
    //   오두산만 쉬는 날은 손님이 다른 길에 동의한 주문만 받는다(courseSwap).
    const notAgreed = (day) => isClosedDay(productType, day, { swapAgreed: !!agreedSwap(productType, day, body.courseSwap) });
    if (notAgreed(dateStart) || notAgreed(body.bookingDate)) {
      console.warn('[createPaypalOrder] closed day refused:', { productType, dateStart });
      res.writeHead(410, JSON_CORS);
      return res.end(JSON.stringify(_err('This tour does not run on that date. Please pick another day.', 'DATE_CLOSED')));
    }
    const swapAgreed = agreedSwap(productType, dateStart || body.bookingDate, body.courseSwap);
    // 같이 타는 투어: 이틀이 안 남은 날은 이미 3명이 확정된 날이거나 한 팀이 3명 이상일 때만(운영자 2026-12-23). 주문을 만들기 전 = 돈이 안 움직인 때.
    const sharedTour = await checkSharedTourDate({ getDb: () => initAdminDb('createPaypalOrder-shared-tour'), productType, date: dateStart, passengers });
    if (!sharedTour.ok) {
      res.writeHead(sharedTour.status, JSON_CORS);
      return res.end(JSON.stringify(_err(sharedTour.error, sharedTour.code)));
    }

    // 운영 달력에서 전체 마감한 날 — 투어와 차터 모두 팔지 않는다(디지털 상품은 날짜를 타지 않는다).
    if (!isAiPlanner && await blockedTripStart(initAdminDb('createPaypalOrder-day-blocks'), { dateStart, bookingDate: body.bookingDate, dateEnd, durationDays })) {
      console.warn('[createPaypalOrder] blocked day refused:', { productType, dateStart, dateEnd });
      res.writeHead(410, JSON_CORS);
      return res.end(JSON.stringify(_err('We are not taking bookings for that date. Please pick another day.', 'DATE_UNAVAILABLE')));
    }

    // 밤 할증 시각이 바뀌기 전에 열어 둔 화면 — 손님이 본 금액과 다른 금액으로 주문하지 않는다. 화면이 이 코드를 손님 언어(prepayErrors)로 보여 준다.
    if (SPEC && pricedWithOldNightHours({ productType, pickupTime, nightFrom: body.nightFrom }, SPEC)) {
      console.warn('[createPaypalOrder] page priced with old night hours:', { productType, pickupTime });
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('The price has changed since you opened this page. You have not been charged. Please reload the page and check it again.', 'AMOUNT_MISMATCH')));
    }

    // P314 (2026-05-30): sandbox e2e 토글. resolveIsSandbox 이중 가드 (VERCEL_ENV !==
    // 'production' AND PAYPAL_ENV==='sandbox') → prod 는 무조건 LIVE. preview 배포에서만
    // sandbox order 생성 가능 (가짜 미국 buyer e2e). TEST- prefix 우회와는 별개 — 그건
    // paymentGate 가 PayPal 검증 자체를 skip, 이건 진짜 PayPal sandbox API 를 거침.
    const isSandbox = resolveIsSandbox();
    void TEST_ACCOUNTS; void userEmail;
    console.log(`[createPaypalOrder] mode: ${isSandbox ? 'SANDBOX (preview e2e)' : 'LIVE'} | hasEmail: ${!!userEmail}`, '| product:', productType);

    // FEATURE_DISCOUNT_V2 (운영자 2026-06-07): 왕복/다일 5% + 가입 WELCOME 쿠폰 5% = 10%, EARLY50 비활성.
    // OFF(기본) = 현행 동작(다일/왕복 10%, EARLY50 20%, 쿠폰 미적용). 라이브 전 운영자 검토 후 활성화.
    const discountV2 = featureEnabled(process.env.FEATURE_DISCOUNT_V2);
    // 7인승 캡틴시트 프리미엄(staria +33,000) 가산용 — 프론트 PayPalBookingButton 이 charter 결제 시 body.vehicle 전달.
    // staria_9/sprinter/미전달 = +0 (기존 동작 보존). resolveKrwAmount 만 사용(공항/당일패키지 경로); 다른 경로는 자체 spec 조회.
    const bodyVehicle = van ? van.vehicle : typeof body.vehicle === 'string' ? body.vehicle.trim() : undefined;

    // FEATURE_CHARTER_WAYPOINTS (경유지 경로기반 가격, 운영자 e2e 후 ON): 플래그 ON + body.routeCoords
    //   (origin/dest 좌표) 있으면 서버가 TMAP 자동차경로로 총 주행거리(경유지 반영)를 직접 재조회(P311,
    //   클라 위조 방어) → routeKm. 아래 charter 가격 함수에 opts.routeKm 으로 주입(경유지 detour 반영).
    //   좌표가 있는데 TMAP 재조회 실패 = 표시가==청구가 보장 불가 → 결제 차단(협의). 좌표 없으면 routeKm=null
    //   → 기존 matrix km 경로 그대로(무경유 예약 = 무영향). 플래그 OFF = 항상 기존 동작.
    const waypointsEnabled = featureEnabled(process.env.FEATURE_CHARTER_WAYPOINTS);
    let routeKm = null;
    let routeEnds = null; // 그 경로의 출발·도착 좌표 — 서울 출발·도착의 먼 길 요금을 화면과 똑같이 고른다
    if (waypointsEnabled && (productType === 'charter_multiday' || productType === 'charter_transfer')) {
      const coords = extractRouteCoords(body);
      if (coords) {
        const route = await fetchTmapCarRouteKm(coords.origin, coords.dest, coords.waypoints);
        routeKm = route && route.km > 0 ? route.km : null;
        routeEnds = coords;
        if (routeKm == null) {
          console.warn('[createPaypalOrder] charter waypoint route km unavailable — 결제 차단(표시가==청구가)');
          res.writeHead(502, JSON_CORS);
          return res.end(JSON.stringify(_err('경로 거리 조회에 실패했습니다. 잠시 후 다시 시도하거나 챗 상담을 이용해주세요.', 'ROUTE_KM_UNAVAILABLE')));
        }
      }
    }

    let krwAmount;
    // 추정가 상품의 정산조건 동의 기록(서버가 만든 것만 저장한다). 다른 상품은 null.
    let estimateConsentRecord = null;
    if (van) {
      krwAmount = van.krw;
    } else if (productType === 'charter_multiday') {
      krwAmount = resolveMultiDayCheckoutKrw(SPEC, body, featureEnabled(process.env.FEATURE_MULTIDAY_CHECKOUT), { discountV2, routeKm });
    } else if (productType === 'tour_hourly') {
      // 투어 시간제(기본 9h + 거리추가 + 오버타임) — VAT·쿠폰 전 순수가. 플래그 OFF 기본(현행 권역 고정가 유지).
      krwAmount = resolveTourCheckoutKrw(SPEC, body, featureEnabled(process.env.FEATURE_TOUR_HOURLY));
    } else if (productType === 'charter_transfer') {
      // 도시간 transfer — backend SSOT 재계산(matrix km, client 불신). 플래그 OFF 기본.
      // 2026-06-06 어드민 조종석: 마진가드는 런타임 토글(admin-runtime-flags) 우선. fail-safe → OFF.
      const _rtFlags = await getRuntimeFlags(initAdminDb('createPaypalOrder-rtflags'));
      krwAmount = resolveTransferCheckoutKrw(SPEC, body, featureEnabled(process.env.FEATURE_TRANSFER_CHECKOUT), { marginGuardEnabled: _rtFlags.transfer_margin_guard_enabled, discountV2, routeKm, routeEnds });
    } else if (isCustomEstimateProduct(productType)) {
      // charter_custom_estimate = zone-fallback 추정가 즉시결제(운영자 사후 WhatsApp 확정+정산).
      //
      // 🔴 2026-07-30 (P0-2) fail-closed: 이 상품은 실제 거리·시간이 추정과 ±10% 넘게 다르면
      //   추가 청구 또는 부분 환불을 한다. 그러므로 **동의 없이는 주문 자체를 만들지 않는다.**
      //   화면의 체크박스만으로는 부족하다 — 프로그램적 호출이 그대로 통과하기 때문이다.
      //   시각은 서버 시계로 찍는다(클라이언트 시각 불신).
      const _consent = buildEstimateConsentRecord(body.estimateConsent, new Date(), language);
      if (!_consent.ok) {
        console.warn('[createPaypalOrder] charter_custom_estimate consent rejected:', _consent.code);
        res.writeHead(400, JSON_CORS);
        // STALE 이면 지금 판·글(consent)을 같이 준다 → 새 화면은 그 자리에서 다시 동의받는다.
        return res.end(JSON.stringify(_consent.consent ? { ..._err(_consent.error, _consent.code), consent: _consent.consent } : _err(_consent.error, _consent.code)));
      }
      estimateConsentRecord = _consent.record;
      // 가격은 client wizard quote(customAmountKRW). 🔴 sanity range 가드 — pricing.js SSOT 상수
      // (CUSTOM_ESTIMATE_MIN_KRW=30,000 / MAX=10,000,000). 1원·0·NaN·음수·이상 고액 차단.
      // 범위 통과분만 PayPal order 금액으로 사용 → capture 는 PayPal 이 order 금액을 강제하므로 위조 불가.
      const _customRaw = Number(body.customAmountKRW);
      if (Number.isFinite(_customRaw) && _customRaw >= CUSTOM_ESTIMATE_MIN_KRW && _customRaw <= CUSTOM_ESTIMATE_MAX_KRW) {
        krwAmount = Math.round(_customRaw);
      } else {
        console.warn('[createPaypalOrder] charter_custom_estimate customAmountKRW out of range:', body.customAmountKRW);
        res.writeHead(400, JSON_CORS);
        return res.end(JSON.stringify(_err(
          `charter_custom_estimate: customAmountKRW out of range (${CUSTOM_ESTIMATE_MIN_KRW.toLocaleString()}~${CUSTOM_ESTIMATE_MAX_KRW.toLocaleString()} KRW)`,
          'INVALID_AMOUNT',
        )));
      }
    } else {
      // 공항픽업/당일패키지 경로 — bodyVehicle 로 7인승 캡틴시트 프리미엄 가산(staria +33,000 / staria_9·미전달 +0).
      krwAmount = resolveKrwAmount(productType, passengers, durationDays, bodyVehicle);
    }
    // 🔴 음수/0/NaN 금액 차단 — cart(resolve-line-item.js) 와 정합. 이전 `!krwAmount` 는
    //   음수를 truthy 로 통과시켜 PayPal 에 음수/잘못된 금액이 도달할 수 있었다.
    if (!Number.isSafeInteger(krwAmount) || !(krwAmount > 0)) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err(`Unknown productType or invalid amount: ${productType}`, 'INVALID_PRODUCT')));
    }

    // Resolve a selected slot once from the trusted tour record before applying discounts.
    // The slot modifier participates in the quoted KRW total; client-supplied values are ignored.
    const tourSlotId = !van && typeof body.tourSlotId === 'string' ? body.tourSlotId.trim() : '';
    const tourId = typeof body.tourId === 'string' ? body.tourId.trim() : '';
    const bookingDate = typeof body.bookingDate === 'string' ? body.bookingDate.trim() : dateStart;
    const slotCapacity = Number(body.slotCapacity);
    let verifiedSlotPricing = null;
    if (tourSlotId && tourId && bookingDate && Number.isFinite(slotCapacity) && slotCapacity > 0) {
      const slotPricingDb = initAdminDb('createPaypalOrder-slot-pricing');
      if (!slotPricingDb) {
        await reportError(new Error('Firestore unavailable'));
        res.writeHead(503, JSON_CORS);
        return res.end(JSON.stringify(_err('선택하신 시간대를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.', 'SLOT_VERIFY_UNAVAILABLE')));
      }
      try {
        verifiedSlotPricing = await fetchServerSlotCapacity({ adminDb: slotPricingDb, tourId, slotId: tourSlotId });
      } catch (verifyErr) {
        console.warn('[createPaypalOrder] slot price verification failed:', verifyErr.message);
        await reportError(verifyErr);
        res.writeHead(503, JSON_CORS);
        return res.end(JSON.stringify(_err('선택하신 시간대를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.', 'SLOT_VERIFY_UNAVAILABLE')));
      }
      if (!verifiedSlotPricing.ok) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(_err('선택하신 시간대를 확인할 수 없습니다. 새로고침 후 다시 시도해주세요.', verifiedSlotPricing.code)));
      }
      // 2026-12-23: 화면을 연 뒤 운영자가 이 시간대의 시작 시각을 바꿨다 → 손님이 본 시각과 다르게 확정하지 않는다(주문·좌석·돈 모두 아직 없음).
      //   시각을 안 보내는 화면(이 변경 전에 열어 둔 탭)은 손님이 무엇을 봤는지 알 수 없다 → 같은 안내로 새로 고치게 한다.
      const seenStart = hhmm(body.startTime);
      if (verifiedSlotPricing.startTime && seenStart !== verifiedSlotPricing.startTime) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(_err(`This time slot starts at ${verifiedSlotPricing.startTime}. You have not been charged. Please refresh the page, check the time and choose again.`, 'SLOT_TIME_CHANGED')));
      }
      krwAmount += verifiedSlotPricing.priceModifierKrw;
    }
    if (!Number.isSafeInteger(krwAmount) || !(krwAmount > 0)) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err(`Unknown productType or invalid amount: ${productType}`, 'INVALID_PRODUCT')));
    }

    // 총 할인 상한 10% (운영자 정책): 딜(다일/왕복)+쿠폰 합산이 정가의 10% 를 못 넘게 clamp 할
    // 기준선(정가=할인 전). 딜 있는 경로만 별도 산출, 나머지는 청구가가 곧 정가. v2 에서만 사용.
    let listBaseKrw = krwAmount;
    if (discountV2) {
      if (productType === 'charter_multiday') {
        listBaseKrw = multiDayListBaseKrw(SPEC, body, featureEnabled(process.env.FEATURE_MULTIDAY_CHECKOUT), { routeKm }) ?? krwAmount;
      } else if (productType === 'charter_transfer') {
        listBaseKrw = transferListBaseKrw(SPEC, body, featureEnabled(process.env.FEATURE_TRANSFER_CHECKOUT), { discountV2, routeKm, routeEnds }) ?? krwAmount;
      }
    }

    // 🔴 차터 옵션·야간할증 가산 (2026-07-18 돈버그 fix) — 위저드 표시 총액(quote.subtotalKRW)에는
    // 포함되던 면허가이드(30만)·픽켓·카시트·야간 20% 가 청구액에서 통째로 빠져 과소청구.
    // charter_custom_estimate 는 customAmountKRW 가 이미 옵션 포함(위저드 견적 총액)이라 제외(이중가산 금지).
    // 정가(listBaseKrw)에도 동일 가산 — 할인 상한 10% 의 기준선 유지.
    if (isCharterExtrasProduct(productType)) {
      // 야간(20%)은 클라 flag 불신 — pickupTime(서버가 이미 받는 마감검증 필드)에서 직접 파생.
      // 프론트도 pickupTime → options.night 자동 파생(수동 토글 없음)이라 정직 클라와 항상 일치,
      // night:false 위조로 야간할증만 우회하는 경로를 차단. 시각 미전달 시에만 클라 flag 사용.
      const _opts = sanitizeCharterOptions(body.options);
      const _nightDerived = deriveNightFromPickup(pickupTime, SPEC);
      if (_nightDerived != null) _opts.night = _nightDerived;
      const extras = charterExtrasKrw(SPEC, krwAmount, { vehicle: bodyVehicle, options: _opts, guideDays: charterGuideDays(productType, durationDays) });
      if (extras.totalKRW > 0) {
        console.log('[createPaypalOrder] charter extras:', extras.addons.map((a) => a.key).join(','),
          `+₩${extras.addonsKRW}`, extras.surchargeKRW > 0 ? `night +₩${extras.surchargeKRW}` : '');
        krwAmount += extras.totalKRW;
        listBaseKrw += extras.totalKRW;
      }
    }

    // 🔴 2026-12-20: 서버가 이 주문에서 **실제로 깎은 것** 하나(없으면 null). 주문 스냅샷에 저장하고, capture 는 쿠폰 소진·
    //   프로모 집계를 이 값으로만 정한다(capture 때 로그인이 풀렸거나 쿠폰이 적용 안 된 주문에서 어긋나지 않게).
    //   쿠폰 주인 = 같은 스냅샷의 ownerUid(아래에서 같은 사람일 때만 적용).
    let appliedDiscount = null;
    const krwBeforeDiscount = krwAmount;

    // v2 ON 시 EARLY50 비활성 (운영자 2026-06-07 '일단 끄기'). OFF 시 현행 20%.
    if (!discountV2 && promoCode === 'EARLY50') {
      krwAmount = Math.round(krwAmount * 0.8);
      appliedDiscount = { kind: 'promo', promoCode: 'EARLY50' };
    }

    // v2: 개인 쿠폰을 실제 청구가에 적용 (표시=청구). 검증 실패=정가(안전).
    // ⚠️ discountV2 게이트 유지 필수 — capturePaypalOrder 의 쿠폰 소진(isUsed pre-lock)도 같은
    //   플래그로 게이트되어 '정가·미노출·미소진' 3경로 일관(버그헌트 #2, 2026-06-14 불변식).
    //   여기만 게이트를 풀면 v2 OFF 에서 할인은 적용되고 소진은 안 돼 정액쿠폰 무한 재사용 구멍.
    //   bughunt-payment-core.test.ts 가 이 게이트 문자열을 가드한다.
    // 정액(fixed)은 환율 확정 후 아래에서 차감 (2026-07-18 fix — 이전엔 표시·소진만 되고 청구는 정가).
    // minOrderUSD(발급 조건): 할인 전 주문액 미달 시 미적용(정가) — 표시단(applyPromoCode)도 동일 강제.
    let fixedCoupon = null;
    if (discountV2 && couponDocId && couponUserId && !isAiPlanner) {
      // 🔴 2026-12-20: 쿠폰 주인이 로그인한 주문만 깎는다. capture 가 스냅샷을 믿고 쿠폰을 소진하므로 소유 확인은 여기서 끝낸다
      //   (안 하면 남의 쿠폰을 소진시킬 수 있다 — capture 의 2026-06-19 IDOR 가드와 같은 규칙).
      //   번호 형식 = capture 와 해제 쪽이 받는 형식(안 맞으면 나중에 해제가 안 된다).
      const couponIsOwners = ownerUid === couponUserId && /^[A-Za-z0-9_-]{1,128}$/.test(String(couponDocId));
      const cv = couponIsOwners
        ? await verifyCouponForCharge(initAdminDb('createPaypalOrder-coupon'), couponUserId, couponDocId, productType)
        : { valid: false };
      const _minUsd = cv.valid ? (cv.minOrderUSD || 0) : 0;
      const _minOk = _minUsd <= 0 || krwAmount >= _minUsd * ((SPEC && SPEC.charter_usd_fix_rate) || 1350);
      if (cv.valid && !_minOk) {
        console.warn('[createPaypalOrder] coupon below minOrderUSD — 미적용(정가):', couponDocId, `$${_minUsd}`);
      } else if (cv.valid && cv.kind === 'fixed') {
        fixedCoupon = cv;
        appliedDiscount = { kind: 'fixed', couponDocId };
      } else if (cv.valid) {
        krwAmount = Math.round(krwAmount * (1 - cv.discountPct / 100));
        appliedDiscount = { kind: 'percent', couponDocId };
        console.log('[createPaypalOrder] coupon applied:', couponDocId, cv.discountPct + '%');
      }
    }

    // 🔴 총 할인 상한 10% (운영자 정책 "딜+쿠폰 최대 10%"): 딜+쿠폰 합산이 정가 10% 를 넘으면
    // 정가×0.9 로 floor. v2 에서만 적용(v1/OFF 는 현행 동작 보존 — 회귀 0). 정가 산출 실패 시 skip(안전).
    if (discountV2) {
      const cappedKrw = applyTotalDiscountCap(krwAmount, listBaseKrw, TOTAL_DISCOUNT_CAP_PCT);
      if (cappedKrw !== krwAmount) {
        console.log('[createPaypalOrder] total-discount cap 10% → floored', krwAmount, '→', cappedKrw);
        krwAmount = cappedKrw;
      }
    }

    // 고정 KRW 상품은 SSOT 정책 고정환율(1350)로 USD를 만든다. AI 플래너는 $9.90 native USD를
    //   유지하되 스냅샷의 참고 환율도 정책값으로 기록한다(결제액은 KRW 환산을 사용하지 않음).
    const usdToKrw = (SPEC && SPEC.charter_usd_fix_rate) || 1350;

    // 🔴 2026-12-20: 쿠폰·코드가 왔는데(= 적용된 화면) 서버는 하나도 못 깎았고, 화면 금액이 정가가 아니거나 안 온 주문 → 할인가를 본
    //   손님에게 정가를 청구하지 않게 여기서 멈춘다. 좌석을 잡기 전이라 다시 시도하는 손님이 자기 자리에 막히지 않는다.
    //   까닭은 여럿이다: 로그인 만료, 다른 기기에서 이미 쓴 쿠폰, 만료, 조회 장애. 화면 금액이 정가면(최소 주문액 미달 등) 그대로 간다.
    if (discountV2 && (couponDocId || promoCode) && !isAiPlanner && !appliedDiscount
      && (expectedUSD == null || Number(expectedUSD) !== Math.round(krwAmount / usdToKrw))) {
      console.warn('[createPaypalOrder] discount shown but not applied — order refused');
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify(_err('This coupon could not be applied, so payment was not started. Refresh the page and try again, or book without the coupon.', 'COUPON_NOT_APPLIED')));
    }

    // P108 (2026-05-20): 슬롯 사용 투어 pre-lock — body 에 tourId/tourSlotId/
    // bookingDate/slotCapacity 모두 있으면 PayPal order 생성 전에 capacity
    // 검증 + pending 카운터 증가 (10분 TTL). 결제 진행 중 다른 사용자 동시
    // 같은 슬롯 진입 차단. AI 플래너/charter 등 슬롯 없는 상품은 자동 skip.
    // body.slotCapacity 는 "슬롯 상품이다" 신호로만 쓰고, 잠금 기준 정원은 아래에서
    // 서버가 tours/{tourId} 원본으로 재확인한다(2026-08-08).
    // capturePaypalOrder.js 의 confirmSlotLock 가 결제 확정 시 pending → confirmed
    // 전환. slot-pending-sweep cron 이 10분 후 만료 lock 자동 해제.
    //
    // 🔴 2026-08-09 (F2) 슬롯 바인딩 영속화: 아래에서 실제로 잠근 슬롯을 주문 스냅샷에 남긴다.
    //   capturePaypalOrder 는 **이 값만** 보고 confirm 한다 — capture-time body 는 create 가 잠근
    //   슬롯과 아무 것에도 묶여 있지 않았고(=위조 가능), 결제한 슬롯이 아닌 다른 슬롯이 확정되거나
    //   결제한 슬롯의 pending 이 sweep 으로 풀려 오버부킹이 됐다. cart 형제 경로는 이미
    //   cart_orders 스냅샷의 라인 booking 을 신뢰원으로 쓴다 — 같은 계약을 단건에도 적용.
    let slotBooking = null;
    if (verifiedSlotPricing && tourSlotId && tourId && bookingDate && Number.isFinite(slotCapacity) && slotCapacity > 0) {
      const adminDb = initAdminDb('createPaypalOrder');
      if (!adminDb) {
        await reportError(new Error('Firestore unavailable'));
        res.writeHead(503, JSON_CORS);
        return res.end(JSON.stringify(_err('선택하신 시간대를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.', 'SLOT_VERIFY_UNAVAILABLE')));
      } else {
        // Capacity and price modifier both come from the one trusted source read above.
        // acquireSlotLock still performs the transactional live availability check.
        const effectiveCapacity = verifiedSlotPricing.capacity;
        const slotLockKey = `PRELOCK-${randomUUID()}-${tourSlotId}`; // 결제가 끝나면 이 이름으로 잡은 자리만 확정한다(두 손님이 같은 순간이어도 겹치지 않게)
        try {
          await acquireSlotLock({
            adminDb,
            tourId,
            date: bookingDate,
            slotId: tourSlotId,
            pax: passengers,
            capacity: effectiveCapacity,
            // 실제 PayPal orderId 는 아직 없다 → 임시 이름으로 잡고, 스냅샷에 남겨 capturePaypalOrder 가 그 자리를 확정한다.
            orderId: slotLockKey,
          });
          // 잠금이 성립한 뒤에만 바인딩을 만든다 — 잠기지 않은 좌석을 capture 가 확정하면 안 된다.
          // 정원은 위 서버 재확인값(effectiveCapacity). readSlotFields 가 읽는 필드명과 동일 shape.
          slotBooking = { tourId, tourSlotId, bookingDate, slotCapacity: effectiveCapacity, passengers, slotLockKey, priceModifierKrw: verifiedSlotPricing.priceModifierKrw, ...(verifiedSlotPricing.startTime ? { startTime: verifiedSlotPricing.startTime } : {}) };
          console.log('[createPaypalOrder] slot lock acquired:', { tourId, date: bookingDate, slot: tourSlotId, pax: passengers });
        } catch (slotErr) {
          const code = slotErr.code || 'SLOT_LOCK_FAILED';
          const status = code === 'SLOT_FULL' ? 409
                       : code === 'DATE_UNAVAILABLE' ? 410
                       : 400;
          console.warn('[createPaypalOrder] slot lock rejected:', code, slotErr.message);
          if (!/^(SLOT_(?!LOCK_FAILED)|DATE_)/.test(code)) await reportError(slotErr); // 우리 거절 코드가 아니면 뜻밖의 오류
          res.writeHead(status, JSON_CORS);
          return res.end(JSON.stringify(_err(slotErr.message, code)));
        }
      }
    }

    const roundUsdWhole = !isAiPlanner; // AI 는 $9.90 native USD, 다른 고정 KRW 상품은 정수 달러.
    // 정액(fixed) 쿠폰 차감 (2026-07-18 fix) — 관리자 발급 바우처(₩50,000 등). 정률 프로모의
    // 10% 상한과 별개 정책이라 cap 미적용. USD 쿠폰은 이 주문과 동일 환율로 환산(표시=청구 동형).
    // 주문 최소가 MIN_CHARGE_KRW 플로어 — 쿠폰가치 ≥ 주문액이어도 $0 주문 생성 금지.
    if (fixedCoupon) {
      const discKrw = fixedCoupon.currency === 'KRW'
        ? Math.round(fixedCoupon.amount)
        : Math.round(fixedCoupon.amount * usdToKrw);
      const beforeFixed = krwAmount;
      krwAmount = Math.max(MIN_CHARGE_KRW, krwAmount - discKrw);
      console.log('[createPaypalOrder] fixed coupon applied:', couponDocId, `-₩${discKrw.toLocaleString('ko-KR')}`, beforeFixed, '→', krwAmount);
    }

    // 🔴 2026-07-29 (운영자 가격 정책): AI 플래너는 **고정 USD** 로 청구한다.
    //   환율 나눗셈을 아예 타지 않으므로 환율이 어떻든 승인·Capture 금액이 정확히 $9.90 이다.
    //   (이전: ₩13,300 / live 환율 → 1,468 환율에서 $9.06. 화면 $9.90 과 불일치.)
    //   krwAmount 는 이 상품에서 **참고 표시용**으로만 남는다(영수증·리포트).
    //   다른 지원 상품은 정책 고정환율 1350으로 계산한다.
    // AI planner remains an exact native-USD exception. Night tour starts from $59/person KRW
    // base above so slot modifiers and eligible discounts affect its final whole-dollar amount.
    const fixedUsd = isAiPlanner ? fixedUsdPriceFor(productType) : null;
    const _usdRaw = fixedUsd != null ? fixedUsd : krwAmount / usdToKrw;
    const usdAmount = fixedUsd != null
      ? fixedUsd.toFixed(2)
      : (roundUsdWhole ? Math.round(_usdRaw) : _usdRaw).toFixed(2);

    // 2026-12-20: 할인 상한·달러 반올림 뒤 청구액(USD)이 할인 전과 같으면 깎은 것이 없다 → 쿠폰을 쓰지 않은 주문으로 남긴다
    //   (₩79,650 에 ₩500 쿠폰 = 전후 모두 $59 → 쿠폰만 사라지던 길).
    if (appliedDiscount) {
      const _krwBefore = discountV2 ? applyTotalDiscountCap(krwBeforeDiscount, listBaseKrw, TOTAL_DISCOUNT_CAP_PCT) : krwBeforeDiscount;
      if (fixedUsd != null || Math.round(_krwBefore / usdToKrw) === Number(usdAmount)) {
        appliedDiscount = null;
        krwAmount = _krwBefore; // 예약·장부의 원화 금액도 안 깎은 값으로
      }
    }

    // 프론트가 기대한 금액을 함께 보냈다면 서버 산정치와 대조한다(표시가≠청구가 차단).
    //   불일치면 결제를 만들지 않는다 — 손님이 본 금액과 다른 금액이 승인되는 일을 막는다.
    if (expectedUSD != null) {
      const clientUsd = Number(expectedUSD);
      if (!Number.isFinite(clientUsd) || Math.abs(clientUsd - Number(usdAmount)) > 0.005) {
        console.warn('[createPaypalOrder] client/server amount mismatch:', { productType, clientUsd: expectedUSD, serverUsd: usdAmount });
        res.writeHead(409, JSON_CORS);
        // 투어 값이 바뀌기 전(나이트투어 1인 $49, 수원 $280, 2026-12-24)에 열어 둔 화면이 오는 길이다. 그 화면은 이 글을 그대로 보여 주므로 손님 언어로 답한다.
        return res.end(JSON.stringify(_err(
          isSharedTourProduct(productType) || body.tourPage ? oldNamiPageText(language) :
          `표시 금액과 청구 금액이 다릅니다 (화면 $${expectedUSD} / 서버 $${usdAmount}). 새로고침 후 다시 시도해주세요.`,
          'AMOUNT_MISMATCH')));
      }
    }

    // 2026-12-29 보증금만 받기(site-deposit.js, 기본 꺼짐). 화면이 보증금을 보여 줬을 때만 보증금을 청구한다 —
    //   스위치를 켜기 전에 열어 둔 화면은 전액을 보고 있으므로 전액 그대로. 보증금 화면인데 꺼졌거나 셈이 다르면 주문을 만들지 않는다.
    let deposit = null;
    if (body.expectedDepositUSD != null) {
      deposit = await siteDepositOn(initAdminDb('createPaypalOrder-deposit'), getFailClosedRuntimeFlag)
        ? siteDepositOf(productType, krwAmount, usdToKrw) : null;
      if (!deposit || expectedUSD == null || Number(body.expectedDepositUSD) !== deposit.depositUSD) {
        console.warn('[createPaypalOrder] deposit mismatch:', { productType, clientUsd: body.expectedDepositUSD, serverUsd: deposit && deposit.depositUSD });
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(_err('The price has changed since you opened this page. You have not been charged. Please reload the page and check it again.', 'AMOUNT_MISMATCH')));
      }
    }
    const chargeUSD = deposit ? deposit.depositUSD.toFixed(2) : usdAmount;
    const chargeKRW = deposit ? deposit.depositKRW : krwAmount;

    // 공연 전용 밴은 손님이 PayPal 에서 보는 글에도 손님용 상품 이름을 쓴다(PayPal 한도 127자).
    const description = van
      ? Array.from(`CocoTrip | ${customerServiceLabel({ product: productType }, language)} | ${dateStart} | ${passengers} pax | ${van.artist}`).slice(0, 127).join('')
      : `CocoTrip | ${productType} | ${dateStart}~${dateEnd} | ${passengers}명${deposit ? ' | Deposit' : ''}`;
    const { accessToken, baseUrl } = await getPaypalAccessToken(isSandbox);
    const orderRes = await fetch(`${baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ amount: { currency_code: 'USD', value: chargeUSD }, description }],
      }),
    });
    const order = await orderRes.json();
    if (!order.id) throw new Error(order.message || 'Order creation failed');

    // SECURITY (버그헌트 #11 2026-06-14): 주문 스냅샷 영속화 → capturePaypalOrder 가 capture-time 클라
    // body 대신 이 스냅샷의 product/pax/date 를 booking 에 사용해 위조(저가결제로 고가서비스 기록) 무력화.
    //
    // 🔴 fail-closed 로 전환 (2026-07-15). 이전엔 best-effort — 쓰기 실패해도 주문을 진행했다.
    //   이제 이 스냅샷이 **결제 provenance 의 유일한 근거**다: AI 플래너 gate 가 "이 주문이 정말
    //   AI 플래너용이고 금액·통화가 맞는가" 를 오직 여기서 확인한다. 따라서 best-effort 를 유지하면
    //   create 시점의 Firestore 깜빡임 하나가 "고객은 결제했는데 상품은 영구 거부"로 이어진다
    //   (게다가 격리 해제 경로가 없다).
    //   → 돈이 움직이기 **전인 주문 생성 시점**에 실패시킨다. 사용자는 안전하게 재시도하면 되고,
    //     캡처되지 않은 PayPal 주문은 무해하게 만료된다. createCartOrder.js 가 이미 동일 정책이다.
    try {
      const _snapDb = initAdminDb('createPaypalOrder-snapshot');
      if (!_snapDb) throw new Error('Firestore unavailable');
      await _snapDb.collection('paypal_order_snapshots').doc(order.id).set({
        productType,
        expectedKRW: chargeKRW,
        // 🔴 2026-12-07 감사(꼭 2): 서버가 값을 센 차종. 모든 상품에 칸을 쓴다(없으면 null).
        //   capturePaypalOrder 가 예약 vehicleType 을 이 값으로 정한다(화면이 보낸 차종을 그대로 믿지 않음).
        vehicle: bodyVehicle || null,
        expectedUSD: chargeUSD,
        // 보증금 주문이면 전체 금액과 잔금. expectedKRW / expectedUSD 는 언제나 이번에 청구하는 돈이다.
        ...(deposit ? { siteDeposit: { totalKRW: deposit.totalKRW, depositKRW: deposit.depositKRW, balanceKRW: deposit.balanceKRW } } : {}),
        // PayPal order 는 위에서 항상 USD 로 생성된다(purchase_units amount.currency_code: 'USD').
        // 명시 저장 → gate 가 legacy 기본값 추정에 의존하지 않게 한다.
        expectedCurrency: 'USD',
        usdRate: usdToKrw,
        passengers,
        durationDays: durationDays || null,
        dateStart: dateStart || null,
        dateEnd: dateEnd || null,
        // 청구 직전에 운영 달력을 다시 볼 날짜(시간대 예약은 dateStart 없이 이 칸만 올 수 있다).
        bookingDate: typeof body.bookingDate === 'string' ? body.bookingDate.slice(0, 10) || null : null,
        // 🔴 P0-2: 추정가 정산조건 동의 근거(동의 여부·정책 버전·**서버 시각**). 이 스냅샷이
        //   결제 provenance 의 단일 근거이므로, 동의도 같은 문서에 남긴다.
        estimateConsent: estimateConsentRecord,
        // 🔴 F2: 서버가 실제로 잠근 슬롯(정원 = 서버 재확인값). 슬롯 없는 상품은 null.
        //   capturePaypalOrder 의 confirmSlotLock 은 이 값만 쓴다(capture body 불신).
        slotBooking,
        // 2026-12-23: 손님이 고른 시작 시각(HH:MM, 없으면 ''). 확정 요청에 일정·메모가 빠져도 환불 기한·보이는 시각이 이 값을 따른다.
        //   startTime = 화면이 일정·메모에서 읽은 고른 시각. 안 보내는 화면(옛 탭)은 픽업 시각에서 정한다(투어 창 고정값은 제외).
        ...(isAiPlanner || van ? {} : { orderStartTime: hhmm(body.startTime) || pickedOrderTime(pickupTime, productType) }),
        // 오두산이 쉬는 날 손님이 동의한 다른 길 {id, date}. 예약·기사님 안내·메일의 길은 이 기록만 따른다(closed-days.js bookedSwap).
        ...(swapAgreed ? { courseSwapAgreed: swapAgreed } : {}),
        // 🔴 Same-order authority for capture/recovery: sha256 of the HttpOnly capability secret handed to
        //   this browser only, plus the verified owner uid (guest = null). Never the secret itself.
        recoveryDigest: checkoutCapability.digest,
        ownerUid: ownerUid || null,
        // 🔴 2026-12-20: 실제로 깎은 할인. 모든 새 주문에 쓴다(null = 안 깎음, 칸 없음 = 이 변경 전 주문).
        appliedDiscount,
        // 🔴 B6-1: AI 플래너 결제 전 검사를 통과한 서버 정규 입력·지문(다른 상품은 필드 없음).
        ...(prepayFields || {}),
        // 🔴 2026-12-20 공연 전용 밴: 예약 문서의 시각·장소·전화·공연 정보는 이 값에서만 온다(capture body 불신).
        //   호텔·전화·회원 이메일은 맨 위 칸 — privacy-retention-sweep.js 가 지우는 칸 이름과 같다.
        ...(van ? { ...van.snapshot, ownerEmail: (owner && owner.email) || '' } : {}),
        createdAt: new Date().toISOString(),
      });
    } catch (_snapErr) {
      console.error('[createPaypalOrder] order snapshot write failed → 주문 반환 차단(fail-closed):', _snapErr.message);
      await reportError(_snapErr);
      res.writeHead(500, JSON_CORS);
      return res.end(JSON.stringify(_err('Order setup failed — please retry', 'SNAPSHOT_FAILED')));
    }

    res.writeHead(200, { ...JSON_CORS, 'Set-Cookie': checkoutCookie('single', order.id, checkoutCapability.secret, req) });
    res.end(JSON.stringify(_ok({
      orderID: order.id, usdAmount: chargeUSD, krwAmount: chargeKRW, currentRate: Math.round(usdToKrw),
      displayKRW: chargeKRW.toLocaleString('ko-KR') + '원', displayUSD: '$' + chargeUSD + ' USD',
    })));
  } catch (err) {
    console.error('[createPaypalOrder] Error:', err);
    await reportError(err);
    if (err.code === 'PREPAY_CHECK_UNAVAILABLE') {
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err(err.message, err.code)));
    }
    res.writeHead(500, JSON_CORS);
    res.end(JSON.stringify(_err(err.message, 'INTERNAL_ERROR')));
  }
}
