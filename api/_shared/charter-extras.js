/**
 * charter-extras.js — 차터 옵션(면허가이드·픽켓·카시트)·야간할증 청구 SSOT.
 *
 * 🔴 돈버그 fix (2026-07-18, 차터 전체점검): 위저드 Step5/Step6 는 옵션·야간할증을 표시
 * 총액(quote.subtotalKRW)에 포함했지만, 실제 청구(createPaypalOrder / resolve-line-item)는
 * 코어 상품가만 계산해 옵션 금액이 통째로 미청구됐다(표시 ₩424,800 vs 청구 ₩124,800 —
 * 면허가이드 예약당 ₩300,000 과소청구). 본 모듈이 청구 측 옵션 가산의 단일 정본이다.
 *
 * 프론트 미러 = src/lib/charterExtras.ts (useQuoteCalculator / resolveProductType 소비).
 * 변경 시 두 곳 동기 필수 — tests/unit/charter-extras-parity.test.ts 가 가드.
 *
 * 계산 규칙 (useQuoteCalculator 의 기존 표시 로직과 동일):
 *   - 모든 차종(staria/staria_9/sprinter): licensedGuide 옵션 선택 시에만 english_guide_per_day 가산.
 *     (2026-12-07 운영자: 스프린터 가이드도 선택. 예전 sprinter 자동 guide_required 가산은 없앰.)
 *     여러 날 차터(charter_multiday)는 하루 값 × 일수 — 가이드 값은 어디서나 "하루 300,000원"으로 안내한다.
 *   - airportPicket / childSeat: 선택 시 정액 가산.
 *   - night: 코어(차량 운임)만 × night_surcharge_percent% 반올림. 옵션(가이드·픽켓·카시트)은
 *     할증 없이 정액으로 총액에 한 번만 더한다 (2026-12-15 운영자 결정).
 *   - 옵션 값은 boolean 만 신뢰 (문자열 'true' 등 위조 입력은 false 취급 — 과청구 방지 방향).
 */

/** 옵션 가산이 적용되는 차터 결제 상품군. combo/ai_planner/charter_custom_estimate 제외
 *  (custom_estimate 는 customAmountKRW 가 이미 위저드 견적 총액=옵션 포함이라 이중가산 금지). */
export function isCharterExtrasProduct(productType) {
  const pt = String(productType || '').replace(/-/g, '_');
  return (
    pt.startsWith('airport_') ||
    pt.startsWith('charter_seoul_') ||
    pt === 'charter_dmz' || pt === 'charter_gangwon' || pt === 'charter_ski' ||
    pt === 'charter_gyeongju' || pt === 'charter_busan' || pt === 'charter_nami_chuncheon' ||
    pt === 'charter_danyang' || pt === 'charter_chuncheon' || pt === 'charter_sokcho' || pt === 'charter_gangneung' ||
    pt === 'charter_yongpyong' || pt === 'charter_high1' || pt === 'charter_vivaldi' ||
    pt === 'charter_gyeongju_seoul' || pt === 'charter_jeonju' ||
    pt === 'charter_seoraksan' || pt === 'charter_gyeongju_busan' || pt === 'charter_suwon' || pt === 'charter_winter_snow' || pt === 'charter_majang' ||
    pt === 'tour_hourly' || pt === 'charter_transfer' || pt === 'charter_multiday' ||
    pt === 'kpop_shuttle_oneway' || pt === 'kpop_shuttle_roundtrip'
  );
}

/**
 * 기본가로 값을 세는 차종 — 빈칸(차종 안 보냄)·staria·staria_9. 이 밖의 차종(sprinter·bus·모르는 글자)은
 * 기본가 상품에서 값을 따로 받아야 하므로, 기본가로 센 주문·콤보에 붙으면 안 된다. 2026-12-07 검토(꼭 2·3).
 */
export function isBasePriceVehicle(v) {
  if (v === undefined || v === null || v === '') return true;
  return typeof v === 'string' && /^(staria|staria_9)$/.test(v.trim().toLowerCase());
}

/**
 * 예약 기록에 남길 차종 — 주문 스냅샷(서버가 값을 센 차종)을 화면 값보다 믿는다. 2026-12-07 감사(꼭 2)·검토(꼭 2).
 * - 스냅샷에 vehicle 칸이 없음(배포 전 주문) → 화면 값 그대로.
 * - 칸에 값이 있음 → 그 값.
 * - 칸은 있는데 비었음(= 차종 없이 센 주문) + 화면이 기본가 차종(isBasePriceVehicle) 밖을 주장
 *   → 빈칸(cleared=true, 호출처가 경고 로그). 운영자 12/7: 확정은 거절하지 않는다.
 *   막는 목록이 아니라 허용 목록이다 — "Sprinter (15)" 같은 다른 글자로도 못 빠져나간다.
 * 예외 = charter_custom_estimate 하나: 화면 차종으로 센 추정가를 그대로 받는 길이라 화면 값이 맞다.
 * 투어 예약 창·K-pop·플랜 카드는 주문 때 vehicle 을 안 보내고 staria 나 빈칸을 주장 → 그대로 남는다.
 * @returns {{vehicle: unknown, cleared: boolean}}
 */
export function bookingVehicleFromSnapshot(snapshot, claimedVehicle) {
  if (!snapshot || !Object.prototype.hasOwnProperty.call(snapshot, 'vehicle')) return { vehicle: claimedVehicle, cleared: false };
  if (typeof snapshot.vehicle === 'string' && snapshot.vehicle) return { vehicle: snapshot.vehicle, cleared: false };
  const pt = String(snapshot.productType || '').replace(/-/g, '_');
  if (pt !== 'charter_custom_estimate' && !isBasePriceVehicle(claimedVehicle)) {
    return { vehicle: '', cleared: true };
  }
  return { vehicle: claimedVehicle, cleared: false };
}

/** 픽업시각(HH:mm) → 야간 여부. 시각은 가격표 extra_charges.night_surcharge_from ~ night_surcharge_last 하나뿐이다.
 *  프론트 lib/charterExtras.ts deriveNightFromPickup 과 동일 규칙. 유효한 시각이 아니면 null (판정 불가 — 클라 flag 사용). 서버가 직접 파생해 night flag
 *  위조(야간 예약을 night:false 로 보내 20% 할증 우회)를 차단한다. */
export function deriveNightFromPickup(pickupTime, SPEC) {
  const m = String(pickupTime || '').match(/^([01]\d|2[0-3]):[0-5]\d/);
  if (!m) return null;
  const { night_surcharge_from: from, night_surcharge_last: last } = SPEC.extra_charges;
  return m[0] >= from || m[0] <= last;
}

/** 2026-12-27 전에 연 화면이 밤으로 세던 시각. 그 화면은 nightFrom 을 보내지 않는다. */
const NIGHT_FROM_BEFORE = '18:00';

/**
 * 이 주문을 만든 화면이 지금과 다른 밤 시각으로 값을 셌는가. 주문을 만들기 전에 거절하고 새로 고침을 부탁한다.
 * expectedUSD 대조만으로는 못 잡는 화면이 있다: 경유지 차터와 플랜의 공항 카드는 본 금액을 안 보내고, 추정가 차터는 할증이 든 금액을 그대로 보낸다.
 */
export function pricedWithOldNightHours({ productType, pickupTime, nightFrom }, SPEC) {
  if (!isCharterExtrasProduct(productType) && String(productType || '').replace(/-/g, '_') !== 'charter_custom_estimate') return false;
  const now = deriveNightFromPickup(pickupTime, SPEC);
  if (now === null) return false;
  const seen = typeof nightFrom === 'string' && /^\d\d:\d\d$/.test(nightFrom) ? nightFrom : NIGHT_FROM_BEFORE;
  return now !== deriveNightFromPickup(pickupTime, { extra_charges: { ...SPEC.extra_charges, night_surcharge_from: seen } });
}

/** body.options 위생 처리 — boolean true 만 통과. */
export function sanitizeCharterOptions(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    licensedGuide: o.licensedGuide === true,
    airportPicket: o.airportPicket === true,
    childSeat: o.childSeat === true,
    night: o.night === true,
  };
}

/** 가이드 값을 세는 날 수 — 여러 날 차터만 1~30일(차량 값과 같은 범위), 그 밖은 하루. */
export function charterGuideDays(productType, durationDays) {
  if (String(productType || '').replace(/-/g, '_') !== 'charter_multiday') return 1;
  return Math.min(30, Math.max(1, Math.floor(Number(durationDays) || 1)));
}

/**
 * 옵션·야간할증 KRW 산출.
 * @param {object} SPEC     pricing_spec.json
 * @param {number} coreKrw  코어 상품가 (야간할증 기준액 = 이 값만, 옵션 제외)
 * @param {{vehicle?:string, options?:object, guideDays?:number}} input  guideDays = charterGuideDays(상품, 일수)
 * @returns {{addons:Array<{key:string, amountKRW:number}>, addonsKRW:number, surchargeKRW:number, totalKRW:number}}
 */
export function charterExtrasKrw(SPEC, coreKrw, input) {
  const empty = { addons: [], addonsKRW: 0, surchargeKRW: 0, totalKRW: 0 };
  if (!SPEC || !SPEC.extra_charges) return empty;
  const core = Number(coreKrw);
  if (!Number.isFinite(core) || core <= 0) return empty;

  const ec = SPEC.extra_charges;
  const opt = sanitizeCharterOptions(input && input.options);

  const addons = [];
  if (opt.licensedGuide) {
    addons.push({ key: 'licensed_guide', amountKRW: (ec.english_guide_per_day || 300000) * ((input && input.guideDays) || 1) });
  }
  if (opt.airportPicket) addons.push({ key: 'airport_picket', amountKRW: ec.airport_picket_service || 20000 });
  if (opt.childSeat) addons.push({ key: 'child_seat', amountKRW: ec.child_seat_per_trip || 20000 });

  const addonsKRW = addons.reduce((s, a) => s + a.amountKRW, 0);
  const nightPct = ec.night_surcharge_percent || 20;
  const surchargeKRW = opt.night ? Math.round(core * (nightPct / 100)) : 0;

  return { addons, addonsKRW, surchargeKRW, totalKRW: addonsKRW + surchargeKRW };
}
