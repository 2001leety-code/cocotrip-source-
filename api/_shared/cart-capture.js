import { toMinorUnits } from './paypal-capture-verify.js';
import { bookingVehicleFromSnapshot, isCharterExtrasProduct } from './charter-extras.js';
import { hhmm } from './pickup-time.js';
import { cleanPickupText } from './booking-contact.js';
import { cartAirportDetails } from './cart-ride-details.js';
import { agreedSwap } from './closed-days.js';

/**
 * 새 주문은 저장한 라인 USD를 사용한다. 이전 주문은 확정된 부모 USD를 원화 비율로
 * 센트 단위 배분하여 합계를 보존한다. 현재 환율로 이전 결제를 다시 계산하지 않는다.
 */
export function cartLineUsdAmounts(snapshot) {
  const lines = snapshot && snapshot.lines;
  const totalMinor = toMinorUnits(snapshot && snapshot.usdAmount, 'USD');
  if (!Array.isArray(lines) || lines.length === 0 || totalMinor === null) throw new Error('INVALID_CART_AMOUNTS');
  if (lines.some(line => line.amountUSD != null)) {
    const cents = lines.map(line => toMinorUnits(line.amountUSD, 'USD'));
    if (cents.some(value => value === null) || cents.reduce((sum, value) => sum + value, 0) !== totalMinor) {
      throw new Error('INVALID_CART_AMOUNTS');
    }
    return cents.map(value => (value / 100).toFixed(2));
  }
  const weights = lines.map(line => Number(line.amountKRW));
  if (weights.some(value => !Number.isSafeInteger(value) || value <= 0)) throw new Error('INVALID_CART_AMOUNTS');
  const totalWeight = weights.reduce((sum, value) => sum + BigInt(value), 0n);
  const shares = weights.map((value, index) => {
    const product = BigInt(totalMinor) * BigInt(value);
    return { index, cents: Number(product / totalWeight), remainder: product % totalWeight };
  });
  const remainder = totalMinor - shares.reduce((sum, share) => sum + share.cents, 0);
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let index = 0; index < remainder; index++) ranked[index].cents += 1;
  return shares.map(share => (share.cents / 100).toFixed(2));
}

/**
 * cart-capture — captureCartOrder 순수 코어 (firebase/paypal 무관 = 단위 테스트 용이).
 *
 * buildCartChildBookings: 스냅샷 lines → 라인별 child booking doc + fan-out payload.
 *   - childOrderID = `${orderID}__${lineId}` (부모 bookings/{orderID} doc 충돌 회피 = batch-fanout 결함#1 방지)
 *   - retryDocId = childOrderID (PR2a retryDocId 활용 — 라인별 독립 retry)
 *   - amountKRW = 주문 스냅샷 값. amountUSD = 저장된 라인 금액 또는 기존 부모 금액의 센트 배분.
 *
 * ⚠️ 캡처 금액 검증은 여기 있던 verifyCartCaptureAmount(parseFloat 비교 + currency 미검증)에서
 *    `_shared/paypal-capture-verify.js` 로 이전됐다 — 부동소수점 대신 통화 최소단위 정수 비교 +
 *    currency + 개별 capture status + cardinality 를 단건/cart 공통으로 검증한다.
 *    약한 float 비교로 되돌리지 말 것.
 */

/**
 * 스냅샷 lines → 라인별 child booking doc + booking-processor fan-out payload.
 * @param {string} orderID  cart 부모 orderID
 * @param {object} snapshot  cart_orders 문서 {usdRate, lines:[{lineId, productType, amountKRW, booking}]}
 * @param {object} base  {payerEmail, payerName, userEmail, captureID}
 * @returns {Array<{lineId, childOrderID, retryDocId, amountKRW, bookingDoc, processorPayload}>}
 */
export function buildCartChildBookings(orderID, snapshot, base = {}) {
  if (!orderID || !snapshot || !Array.isArray(snapshot.lines)) return [];
  const rate = (snapshot.usdRate && snapshot.usdRate > 0) ? snapshot.usdRate : 1350;
  const amountsUSD = cartLineUsdAmounts(snapshot);
  // 2026-12-20: 손님 화면 언어. 없으면(옛 주문·옛 탭) 열쇠를 안 넣어 booking-processor 가 지금처럼 짐작한다.
  const language = ['ko', 'en', 'ja', 'zh'].includes(snapshot.language) ? snapshot.language : null;
  return snapshot.lines.map((line, i) => {
    const lineId = line.lineId || `L${i}`;
    const childOrderID = `${orderID}__${lineId}`;
    const b = line.booking || {};
    const amountKRW = Number(line.amountKRW) || 0;
    const amountUSD = amountsUSD[i];
    // 2026-12-07 검토(꼭 1): 예약 차종 = 값을 센 차종(b.vehicle, resolveLineItemKrw 가 쓴 값).
    //   화면 vehicleType 만 sprinter 로 적고 vehicle 을 빼면 스타리아 값에 스프린터 기록이 남았다.
    //   cart 줄은 언제나 b.vehicle 로 값을 세므로 칸을 늘 있는 것으로 본다(단건 스냅샷 규칙과 같은 함수).
    const veh = bookingVehicleFromSnapshot(
      { productType: line.productType, vehicle: typeof b.vehicle === 'string' ? b.vehicle : '' },
      b.vehicleType,
    );
    if (veh.cleared) console.warn('[cart-capture] vehicle claim without server-priced vehicle → cleared:', childOrderID, String(b.vehicleType).slice(0, 20));
    const vehicleType = veh.vehicle || '';
    // 2026-12-12 (운영자 결정 C): 스냅샷(cart_orders)은 원문 그대로 두고 읽는 이곳에서 한 번 지워 두 곳에 쓴다.
    const cleaned = cleanPickupText(b.pickupLocation);
    // 2026-12-16: 이전 장바구니의 글자 그대로 'CUSTOM' 은 장소가 아니다 → 빈 값(주소를 지어내지 않음).
    const pickupLocation = /^custom$/i.test(String(cleaned || '').trim()) ? '' : cleaned;
    const pickupTime = isCharterExtrasProduct(line.productType) ? hhmm(b.pickupTime) : null;
    // 2026-12-16: 공항 짐·터미널 — 받은 객체를 펼치지 않고 airport_ 짐(터미널은 ICN 만)·유효 값만 새로 만든다.
    const airport = cartAirportDetails(line.productType, pickupLocation, b.airport);

    // 오두산이 쉬는 날 손님이 동의한 다른 길 — 주문 때 서버가 확인하고 얼린 줄에서만 읽는다(createCartOrder).
    const courseSwapAgreed = agreedSwap(line.productType, b.dateStart, b.courseSwap);

    // booking-processor 로 보낼 payload (capturePaypalOrder processorPayload 와 동형).
    const processorPayload = {
      orderID: childOrderID,
      payerEmail: base.payerEmail || '',
      payerName: base.payerName || '',
      amount: amountUSD,
      product: line.productType,
      tourDate: b.dateStart || '',
      paxCount: b.passengers || 1,
      pickupLocation,
      ...(pickupTime ? { pickupTime } : {}),
      ...(airport ? { airport } : {}),
      vehicleType,
      memo: b.memo || '',
      userEmail: base.userEmail || '',
      bookingRef: childOrderID,
      ...(language ? { language } : {}),
    };

    // bookings/{childOrderID} child doc (capturePaypalOrder bookingDocPayload 와 동형 +
    // parent/line 식별). amountKRW = 주문 스냅샷 값 — 현재 환율로 재계산하지 않는다.
    // ⚠️🔴 userEmail 을 여기 추가하지 말 것 (2026-07-16, F7/F8). 이 doc 에 userEmail 이 없어서
    //   cancelBooking 의 소유자 가드가 cart 자식의 개별 취소를 막고 있다. userEmail 한 줄을 추가하면
    //   그 가드가 풀리고 → refundRatio=1.0 → refundUSD=null → **capture 전액환불**(카트 전체)이 무장된다.
    //   cancelBooking 에 parentOrderID 명시 거부 가드를 넣어 이중 방어했지만(그 가드가 진짜 방어벽),
    //   cart 라인별 환불이 필요하면 capture 단위 환불 원장부터 설계할 것 — userEmail 추가가 먼저가 아니다.
    const bookingDoc = {
      bookingRef: childOrderID,
      orderID: childOrderID,
      parentOrderID: orderID,
      lineId,
      captureID: base.captureID || '',
      status: 'CONFIRMED',
      productType: line.productType,
      amountUSD,
      amountKRW,
      capturedExchangeRate: rate,
      currency: 'USD',
      tourDate: b.dateStart || '',
      paxCount: b.passengers || 1,
      pickupLocation,
      ...(pickupTime ? { pickupTime } : {}),
      ...(airport ? { airport: structuredClone(airport) } : {}),
      vehicleType,
      memo: b.memo || '',
      ...(courseSwapAgreed ? { courseSwapAgreed } : {}),
      ...(language ? { language } : {}),
    };

    return { lineId, childOrderID, retryDocId: childOrderID, amountKRW, bookingDoc, processorPayload };
  });
}
