/**
 * createCartOrder — 장바구니(멀티상품) PayPal 주문 생성 (sum-one-order, P311).
 *
 * 라인마다 backend 가 _pricing_spec.json 으로 재계산(client priceKRW 무시) → 합산 →
 * 고정 1350원/USD → 상품별 정수 USD 합산 → PayPal 주문과 cart_orders 스냅샷.
 *
 * ⚠️ flag OFF(FEATURE_CART) = 404 (현행 무영향). 실 캡처 없음(주문 생성까지) — 돈 안 빠짐.
 *    captureCartOrder(PR2d)가 캡처 + 합계 재검증 + 예약 fan-out.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { getPaypalAccessToken, resolveIsSandbox } from './_shared/paypal.js';
import { featureEnabled } from './_shared/feature-flag.js';
import { getRuntimeFlags } from './_shared/runtime-flags.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { MEETING_POINT_TIME } from './_shared/booking-details.js';
import { checkSharedTourDate, isSharedTourProduct } from './_shared/shared-tour.js';
import { isOldNamiCartLine, oldNamiCartText } from './_shared/old-nami-page.js';
import { stopsNotPriced, stopsReaddText } from './_shared/multiday-stops.js';
import { agreedSwap, isClosedDay } from './_shared/closed-days.js';
import { blockedTripStart } from './_shared/day-blocks.js';
import { computeCartTotalKrw } from './_shared/resolve-line-item.js';
import { cartPriceChanged, storedLineUSD, REFRESH_FOR_NEW_PRICE } from './_shared/cart-price-check.js';
import { READD_OLD_TOUR } from './_shared/day-tour-cards.js';
import { checkCourseDate } from './_shared/course-season.js';
import { isPastCutoff } from './_shared/booking-cutoff.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { cartLineKeys, openCartOrder, refuseCartOrder, orderLineKeys, saysSignedIn } from './_shared/cart-checkout.js';
import { exceededGuestCap, OVER_CAPACITY_CODE, overCapacityText } from '../src/lib/passengerCap.js';
import { toMinorUnits } from './_shared/paypal-capture-verify.js';
import { alertPaymentError } from './_shared/payment-error-alert.js';
import { findPaidSameProduct, findUnfinishedCheckout, newCheckoutCapability, checkoutCookie, verifyBearerUid, SNAPSHOT_COLLECTION } from './_shared/payment-fulfillment-recovery.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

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
  source: 'createCartOrder', alert: 'errorOpenPayment', beforeMoney: true,
});

const __dirname = dirname(fileURLToPath(import.meta.url));
let SPEC = null;
let SPEC_LOAD_ERROR = null;
try {
  SPEC = JSON.parse(readFileSync(join(__dirname, '_pricing_spec.json'), 'utf-8'));
} catch (err) {
  SPEC_LOAD_ERROR = err.message;
  console.error('[createCartOrder] spec load failed:', err.message);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, JSON_CORS); return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED'))); }

  // 플래그 게이트 — OFF 면 cart 결제 비활성 (현행 단건 결제만, 무영향)
  // 🔴 켜기 전에 docs/KNOWN-RISKS.md §12 "장바구니를 켜기(FEATURE_CART) 전에 꼭 고칠 일"을 먼저 고친다.
  if (!featureEnabled(process.env.FEATURE_CART)) {
    res.writeHead(404, JSON_CORS);
    return res.end(JSON.stringify(_err('Cart checkout not enabled', 'CART_DISABLED')));
  }
  if (!SPEC) {
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify(_err(`Pricing spec load failed: ${SPEC_LOAD_ERROR}`, 'SPEC_MISSING')));
  }

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};
    const items = Array.isArray(body.items) ? body.items : null;
    if (!items) { res.writeHead(400, JSON_CORS); return res.end(JSON.stringify(_err('items array required', 'MISSING_ITEMS'))); }

    // 시간대 자리가 있는 투어는 바로 예약만 된다: 장바구니는 자리를 잡지 않는다(cart-checkout.js). 화면도 담기 단추를 안 보인다.
    const slotIndex = items.findIndex((item) => item && item.booking && item.booking.tourSlotId);
    if (slotIndex >= 0) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify({ ..._err('This tour has timed sessions. Please book it on the tour page.', 'BOOK_DIRECTLY'), itemIndex: slotIndex }));
    }

    // 🔴 2026-10-10 recovery contract: unresolved earlier capture in this browser (either flow) blocks new orders.
    // 2027-01-02: 그다음 이 사람의 앞 장바구니 주문과 이미 낸 줄(cart-checkout.js), 그다음 바로 예약으로 낸 같은 상품(단건과 같은 물음, 막지 않고 한 번 묻는다).
    const checkoutCapability = newCheckoutCapability();
    const ownerUid = await verifyBearerUid(req.headers && req.headers.authorization);
    const who = { uid: ownerUid, browserKey: body.browserKey, lineKeys: cartLineKeys(items) };
    // 로그인했다고 하는데 누구인지 확인이 안 되면 만들지 않는다: 비회원 주문이 되면 이 회원의 다른 기기 주문과 서로 모른다.
    if (!ownerUid && saysSignedIn(req, body)) {
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err('Could not verify your sign-in right now. Nothing was charged — please retry', 'SIGN_IN_CHECK_FAILED')));
    }
    try {
      const db = initAdminDb('createCartOrder-recovery');
      let refusal = await findUnfinishedCheckout({ db, req });
      // 그 주문이 어느 줄로 만들어졌는지 함께 알린다 — 결제가 끝나면 화면이 그 줄만 뺀다.
      if (refusal && refusal.flow === 'cart') refusal.lines = orderLineKeys((await db.collection(SNAPSHOT_COLLECTION.cart).doc(refusal.orderID).get()).data());
      if (!db) throw new Error('order storage unavailable');
      refusal ||= await refuseCartOrder({ db, ...who });
      const acks = body.paidSameAcks || {};
      for (const productType of new Set(items.map((item) => item && item.booking && item.booking.productType).filter(Boolean))) {
        if (refusal) break;
        refusal = await findPaidSameProduct({ db, req, productType, verifiedUid: ownerUid, canAsk: body.askPaidSame === true, ack: acks[productType] });
        if (refusal) refusal.productType = productType;
      }
      if (refusal) {
        res.writeHead(409, JSON_CORS);
        return res.end(JSON.stringify(refusal));
      }
    } catch (recoveryErr) {
      console.error('[createCartOrder] unfinished-checkout check failed → blocked (fail-closed):', recoveryErr.message);
      await reportError(recoveryErr);
      res.writeHead(503, JSON_CORS);
      return res.end(JSON.stringify(_err('Could not verify earlier payments right now — please retry', 'RECOVERY_CHECK_UNAVAILABLE')));
    }

    // 라인별 flag — createPaypalOrder 와 동일 env. transfer 마진가드는 런타임 override(fail-safe OFF).
    const _rtFlags = await getRuntimeFlags(initAdminDb('createCartOrder-rtflags'));
    const opts = {
      multidayEnabled:   featureEnabled(process.env.FEATURE_MULTIDAY_CHECKOUT),
      tourHourlyEnabled: featureEnabled(process.env.FEATURE_TOUR_HOURLY),
      transferEnabled:   featureEnabled(process.env.FEATURE_TRANSFER_CHECKOUT),
      marginGuardEnabled: _rtFlags.transfer_margin_guard_enabled,
      // discountV2 누락 시 cart 라인은 v1 할인(10%)으로 청구되는데 표시가는 v2(5%) → 표시≠청구.
      // createPaypalOrder L208 과 동일 — 모든 호출처는 calc 에 discountV2 를 넘겨야 한다(discountFlags 불변식).
      discountV2:        featureEnabled(process.env.FEATURE_DISCOUNT_V2),
    };

    // 2026-12-23 운영자: 손님은 스타리아 7인승 6명, 9인승 7명까지, 8명부터 스프린터 (단건 createPaypalOrder 와 같은 검사).
    //   새 주문만 본다 — 이미 받은 예약의 확정·변경·환불은 이 검사를 부르지 않는다.
    const overIndex = Array.isArray(items) ? items.findIndex((item) => item && item.booking && exceededGuestCap(item.booking) !== null) : -1;
    if (overIndex >= 0) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify({ ..._err(overCapacityText(body.language), OVER_CAPACITY_CODE), itemIndex: overIndex }));
    }

    // P311 SSOT 합산 — client priceKRW 무시, productType+식별키만으로 재계산.
    const computed = computeCartTotalKrw(SPEC, items, opts);
    if (!computed.ok) {
      const msg = computed.code === 'MIXED_DIGITAL_PHYSICAL'
        ? 'AI 플래너는 장바구니 결제 불가 — 단독 결제해주세요.'
        : computed.code === 'EMPTY_CART'
          ? '장바구니가 비어 있습니다.'
          : computed.code === 'OLD_TOUR_CARD'
            ? READD_OLD_TOUR[body.language] || READD_OLD_TOUR.en
          : `결제 불가 상품: ${computed.productType || '(unknown)'}`;
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err(msg, computed.code)));
    }
    // 남이섬이 자기 값을 갖기 전에 담아 둔 줄 — 옛 값으로 팔지 않는다(old-nami-page.js).
    const oldNamiIndex = computed.lines.findIndex((l) => isOldNamiCartLine(l.booking));
    if (oldNamiIndex >= 0) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify({ ..._err(oldNamiCartText(body.language), 'PRICE_CHANGED'), itemIndex: oldNamiIndex }));
    }
    // 여러 날 차터 줄은 들르는 곳이 없을 때만 담긴다. 수가 없는 줄은 들르는 곳을 알리지 않던 옛 화면이 담은 것이다(multiday-stops.js).
    const stopsIndex = featureEnabled(process.env.FEATURE_CHARTER_WAYPOINTS) ? computed.lines.findIndex((l) => stopsNotPriced(l.booking, false)) : -1;
    if (stopsIndex >= 0) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify({ ..._err(stopsReaddText(body.language), 'PRICE_CHANGED'), itemIndex: stopsIndex }));
    }
    // 핵심 코스가 쉬는 날은 팔지 않는다 — 단건(createPaypalOrder)과 같은 표.
    const notAgreed = (l, day) => isClosedDay(l.productType, day, { swapAgreed: !!agreedSwap(l.productType, day, l.booking.courseSwap) });
    const closedIndex = computed.lines.findIndex((l) => notAgreed(l, l.booking.dateStart) || notAgreed(l, l.booking.bookingDate));
    if (closedIndex >= 0) {
      res.writeHead(410, JSON_CORS);
      return res.end(JSON.stringify({ ..._err('This tour does not run on that date. Please pick another day.', 'DATE_CLOSED'), itemIndex: closedIndex }));
    }

    // 담아 둔 사이 출발했거나 예약 마감이 지난 상품, 정해진 코스가 쉬는 날은 결제하지 않는다 — 단건 createPaypalOrder 와 같은 검사.
    for (let i = 0; i < computed.lines.length; i++) {
      const { productType, booking: b } = computed.lines[i];
      let refusal = await checkCourseDate({ getDb: () => initAdminDb('createCartOrder-course-date'), spec: SPEC, productType, date: b.dateStart });
      if (refusal.ok && b.dateStart && !isConcertVanProduct(productType)) {
        try {
          if (isPastCutoff(b.dateStart, isSharedTourProduct(productType) ? MEETING_POINT_TIME : b.pickupTime, productType, b.durationDays)) {
            refusal = { ok: false, status: 400, code: 'BOOKING_CLOSED', error: 'Booking for that date is closed.' };
          }
        } catch (cutoffErr) {
          console.error('[createCartOrder] cutoff check failed:', cutoffErr.message, '| itemIndex:', i);
          refusal = { ok: false, status: 400, code: 'INVALID_DATE', error: 'Invalid date/time' };
        }
      }
      if (!refusal.ok) {
        res.writeHead(refusal.status, JSON_CORS);
        return res.end(JSON.stringify({ ..._err(refusal.error, refusal.code), itemIndex: i }));
      }
    }
    // 운영 달력에서 전체 마감한 날 — 단건과 같은 달력(day-blocks.js).
    const dayBlocksDb = initAdminDb('createCartOrder-day-blocks');
    for (const [i, line] of computed.lines.entries()) {
      if (!(await blockedTripStart(dayBlocksDb, line.booking))) continue;
      res.writeHead(410, JSON_CORS);
      return res.end(JSON.stringify({ ..._err('We are not taking bookings for that date. Please pick another day.', 'DATE_UNAVAILABLE'), itemIndex: i }));
    }

    // 같이 타는 투어: 이틀이 안 남은 날은 이미 3명이 확정된 날이거나 한 팀이 3명 이상일 때만 — 단건 createPaypalOrder 와 같은 검사(운영자 2026-12-23).
    for (let i = 0; i < computed.lines.length; i++) {
      const line = computed.lines[i];
      const sharedTour = await checkSharedTourDate({
        getDb: () => initAdminDb('createCartOrder-shared-tour'), productType: line.productType, date: line.booking && line.booking.dateStart,
        passengers: line.booking && line.booking.passengers,
      });
      if (!sharedTour.ok) {
        res.writeHead(sharedTour.status, JSON_CORS);
        return res.end(JSON.stringify({ ..._err(sharedTour.error, sharedTour.code), itemIndex: i }));
      }
    }

    // 상품마다 단건과 같은 정수 USD를 확정한 뒤 합산한다. 장바구니에 담아도 가격이 달라지지 않는다.
    const usdToKrw = SPEC.charter_usd_fix_rate || 1350;
    const lineUsdAmounts = computed.lines.map(line => Math.round(line.amountKRW / usdToKrw).toFixed(2));
    const lineMinor = lineUsdAmounts.map(value => toMinorUnits(value, 'USD'));
    const totalMinor = lineMinor.reduce((sum, value) => sum + (value || 0), 0);
    if (lineMinor.some(value => value === null) || !Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
      res.writeHead(400, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart amounts are invalid', 'INVALID_LINE_AMOUNT')));
    }
    const usdAmount = (totalMinor / 100).toFixed(2);
    // 담아 둔 뒤 값이 바뀐 상품이 있으면 주문을 만들지 않고 새 값을 돌려준다 — 화면이 보여 주고 다시 확인받는다.
    const shownLineUSD = Array.isArray(body.shownLineUSD) ? body.shownLineUSD : null;
    if (cartPriceChanged(lineUsdAmounts, shownLineUSD || storedLineUSD(items, usdToKrw))) {
      res.writeHead(409, JSON_CORS);
      return res.end(JSON.stringify({ ..._err(shownLineUSD ? 'A price changed after it was added to the cart. Please check the new total.' : REFRESH_FOR_NEW_PRICE[body.language] || REFRESH_FOR_NEW_PRICE.en, 'PRICE_CHANGED'), lineUSD: lineUsdAmounts }));
    }

    const isSandbox = resolveIsSandbox();
    console.log(`[createCartOrder] mode: ${isSandbox ? 'SANDBOX' : 'LIVE'} | lines:`, computed.lines.length, '| KRW:', computed.totalKRW);
    const { accessToken, baseUrl } = await getPaypalAccessToken(isSandbox);
    const orderRes = await fetch(`${baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          amount: { currency_code: 'USD', value: usdAmount },
          description: `CocoTrip Cart | ${computed.lines.length} items`,
        }],
      }),
    });
    const order = await orderRes.json();
    if (!order.id) throw new Error(order.message || 'Cart order creation failed');

    // cart_orders/{orderID} 스냅샷 — captureCartOrder 가 신뢰할 server 재계산 SSOT.
    // 실패 시 명시 500 (capture 가 합계 검증 불가 → 주문 진행 막음, 안전). 미캡처 주문은 무해.
    try {
      const db = initAdminDb('createCartOrder');
      if (db) {
        const { FieldValue } = await import('firebase-admin/firestore');
        // 이 사람의 앞 주문을 닫는 것과 이 주문을 저장하는 것은 한 번에 된다. 저장되지 않은 주문은 청구할 수 없다.
        const refusal = await openCartOrder({ db, ...who, orderID: order.id, environment: isSandbox ? 'sandbox' : 'live', snapshot: {
          orderID: order.id,
          status: 'created',
          totalKRW: computed.totalKRW,
          usdAmount,
          usdRate: usdToKrw,
          lines: computed.lines.map((l, i) => ({
            lineId: `L${i}`,
            productType: l.productType,
            amountKRW: l.amountKRW,
            amountUSD: lineUsdAmounts[i],
            booking: l.booking,
            ...(who.lineKeys[i] ? { lineKey: who.lineKeys[i] } : {}), // 이미 낸 줄 확인과 결제 뒤 비우기에 쓴다(cart-checkout.js). 뜻 없는 표
          })),
          recoveryDigest: checkoutCapability.digest,
          ownerUid: ownerUid || null,
          // 2026-12-20: 손님이 보던 화면 언어(확인 메일·후속 메일 언어). 주문 기록에 두어야 끊긴 결제를 다시 처리해도 같은 언어로 나간다.
          language: ['ko', 'en', 'ja', 'zh'].includes(body.language) ? body.language : null,
          createdAt: FieldValue.serverTimestamp(),
        } });
        if (refusal) {
          res.writeHead(409, JSON_CORS);
          return res.end(JSON.stringify(refusal));
        }
      } else {
        throw new Error('Firestore unavailable');
      }
    } catch (snapErr) {
      console.error('[createCartOrder] snapshot write failed:', snapErr.message);
      // 이 주문은 캡처 불가(capture 가 스냅샷을 못 읽는다) → 잡아둔 좌석을 붙들고 있을 이유가 없다.
      await reportError(snapErr);
      res.writeHead(500, JSON_CORS);
      return res.end(JSON.stringify(_err('Cart order snapshot failed — please retry', 'SNAPSHOT_FAILED')));
    }

    res.writeHead(200, { ...JSON_CORS, 'Set-Cookie': checkoutCookie('cart', order.id, checkoutCapability.secret, req) });
    res.end(JSON.stringify(_ok({
      orderID: order.id,
      usdAmount,
      totalKRW: computed.totalKRW,
      usdRate: usdToKrw,
      lineCount: computed.lines.length,
      displayKRW: computed.totalKRW.toLocaleString('ko-KR') + '원',
      displayUSD: '$' + usdAmount + ' USD',
    })));
  } catch (err) {
    console.error('[createCartOrder] Error:', err);
    await reportError(err);
    res.writeHead(500, JSON_CORS);
    res.end(JSON.stringify(_err(err.message, 'INTERNAL_ERROR')));
  }
}
