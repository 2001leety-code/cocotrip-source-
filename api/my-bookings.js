/**
 * Vercel API Route: My Bookings (GET)
 * GET /api/my-bookings?tier=...
 * Headers: Authorization: Bearer <Firebase ID token>
 *
 * 로그인한 고객의 예약 목록을 Firestore `bookings` 컬렉션에서 조회.
 * 각 레코드에 취소/변경 가능 여부(canRefund, canModify, refundPercent) 계산 포함.
 *
 * Security (PR #418, Audit W-C1 — 2026-05-13): query `userEmail` 신뢰 종료 —
 * 누구나 남의 이메일로 query 해 PII (booking ref / 항공편 / 픽업주소) 조회
 * 가능했음. 이제 `Authorization: Bearer <ID-token>` 검증 후 `auth.email` 사용.
 */
import { evaluateRefundPolicy } from './_refund-policy.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { captureError } from './_shared/sentry.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { bookingShowsReconciliation } from './_shared/pricing.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { isNoRideBooking } from './_shared/booking-details.js';
import { refundStartTime } from './_shared/refund-start-time.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { emailRanges, isMemberBooking } from './_shared/booking-access.js';
import { kstDatePlusDays } from './_shared/calendar-date.js';
import { canMoveSeat, orderSlotBindingState, seatDayRef, withConfirmedSeat } from './_shared/slot-capacity.js';
import { seatlessTourRef, withTourSeats } from './_shared/tour-closure.js';
import { isCartChildBooking, loadOwnedCartBookings } from './_shared/owned-cart-bookings.js';
import { asGuestSees } from './_shared/refund-request.js';
import { dispatchRefusal } from './_shared/dispatch-eligibility.js';

export const config = { runtime: 'nodejs' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };

const _ok  = (data) => ({ ok: true, data });
const _err = (error, code = 'UNKNOWN_ERROR') => ({ ok: false, error, code });

function getDb() {
  const db = initAdminDb('my-bookings');
  if (!db) throw new Error('Firestore unavailable — check FIREBASE_* env vars');
  return db;
}

const PAGE = 300;

/** 몇 건이든 끝까지 읽는다. */
async function readAll(query) {
  const paged = query.limit(PAGE);
  let page = await paged.get();
  const docs = [...page.docs];
  while (page.docs.length === PAGE) {
    page = await paged.startAfter(page.docs[PAGE - 1]).get();
    docs.push(...page.docs);
  }
  return docs;
}

/**
 * 저장된 메일의 대소문자·빈칸이 로그인 메일과 다른 예약까지(PayPal 이 준 메일은 대문자가 아무 데나 있을 수 있다).
 * 못 읽어도 나머지 목록은 뜬다.
 */
async function loadOtherSpellings(db, auth) {
  if (auth.emailVerified !== true) return []; // 메일로 열리는 예약은 확인된 메일만
  const read = (field, [from, before]) => readAll(db.collection('bookings').where(field, '>=', from).where(field, '<', before));
  try {
    const ranges = emailRanges(auth.email);
    return (await Promise.all(['userEmail', 'payerEmail'].flatMap((field) => ranges.map((r) => read(field, r))))).flat();
  } catch (e) {
    console.warn('[my-bookings] other spellings lookup failed (non-fatal):', e && e.message);
    return [];
  }
}

/**
 * 손님에게 보일 환불액(원)과 일부 환불인지. 웹훅이 적는 원화는 달러에서 되돌린 값이라 전액이어도 조금 모자란다 → 누계 달러로 가른다.
 */
function refundShown(data) {
  const priceKRW = Number(data.amountKRW) || 0;
  const paidUSD = Number(data.receivedUSD || data.amountUSD) || 0;
  const backUSD = Number(data.refundedUSDTotal) || 0;
  const backKRW = Number(data.refundedKRWTotal || data.refundedKRW || data.refundedAmount) || 0;
  const wholeKRW = data.refundedKRWTotal ? priceKRW * 0.99 : priceKRW; // 달러 기록이 없는 옛 웹훅 환불의 원화는 되돌린 값이라 1%까지 모자란다
  // 아직 보내지 않은 돈(운영자가 따로 송금)·금액이 이상해 사람이 보는 환불은 금액을 말하지 않는다. 덜 돌아간 것이 보이면 일부 환불이라고는 한다.
  if (!seenDone(data) && data.refundSource === 'manual-pending') return { amountKRW: 0, partial: false };
  if (!seenDone(data) && isOdd(data)) return { amountKRW: 0, partial: lessBack(data) && !refundWaiting(data) };
  if (data.status === 'CANCELED') return { amountKRW: Number(data.refundedAmount || data.refundedKRW) || 0, partial: false };
  if (data.status !== 'REFUNDED' && data.status !== 'PARTIALLY_REFUNDED') return { amountKRW: data.refundedAmount || 0, partial: false };
  const partial = data.status === 'PARTIALLY_REFUNDED'
    || (!data.fullRefundProof && (backUSD > 0 && paidUSD > 0 ? backUSD < paidUSD - 0.004 : backKRW > 0 && backKRW < wholeKRW));
  // 달러로도 전액인 것을 못 본 환불은 적힌 원화를 그대로 보인다(모자란 돈을 돌려준 것처럼 올리지 않는다).
  const seenWhole = !!data.fullRefundProof || (backUSD > 0 && paidUSD > 0);
  return { amountKRW: partial || !backKRW || !seenWhole ? backKRW : priceKRW || backKRW, partial: partial && !refundWaiting(data) };
}

const seenDone = (data) => data.status === 'REFUNDED' && !!data.fullRefundProof; // PayPal 에서 전액 환불이 확인됐다
const isOdd = (data) => !!data.refundRequest && data.refundRequest.odd === true; // 금액이 이상해 사람이 보고 있다
const lessBack = (data) => data.status === 'PARTIALLY_REFUNDED'
  || (Number(data.refundedUSDTotal) > 0 && Number(data.refundedUSDTotal) < Number(data.receivedUSD || data.amountUSD) - 0.004);

/** 돌려드렸다고 적었지만 끝난 것을 아직 못 봤는가(끝난 것처럼 보이지 않게). 스윕이 안 보는 환불은 웹훅이 다녀갔으면(lastRefundId) 끝난 것으로 본다. */
function refundWaiting(data) {
  if (!['CANCELED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(data.status)) return false;
  if (seenDone(data) || (data.refundRequest || {}).finalSeen === true) return false;
  if (data.refundSource === 'manual-pending') return true; // 운영자가 직접 송금할 환불 — 보냈다고 적기 전
  if (data.lastRefundStatus === 'PENDING') return true; // PayPal 이 마지막으로 알려 온 환불이 아직 처리 중이다
  if (isOdd(data)) return !lessBack(data);
  if (data.refundOpen === true && data.refundRequest) return true;
  return String(data.refundStatus || '').toUpperCase() === 'PENDING' && !data.lastRefundId;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'GET') {
    res.writeHead(405, JSON_CORS);
    return res.end(JSON.stringify(_err('Method not allowed', 'METHOD_NOT_ALLOWED')));
  }

  try {
    // PR #418 (Audit W-C1): require Authorization: Bearer <ID-token>.
    // 이전엔 query.userEmail 신뢰 → IDOR (남의 이메일 query 가능).
    const auth = await verifyUserToken(req);
    if (!auth.ok) {
      res.writeHead(auth.status, JSON_CORS);
      return res.end(JSON.stringify(_err(auth.error, 'AUTH_REQUIRED')));
    }
    const userEmail = auth.email;

    const url = new URL(req.url, `https://${req.headers.host}`);
    let tier = 'Bronze'; // 🔴 #9: tier 는 query 신뢰 종료 — 아래에서 서버 조회(조작 차단).

    const db = getDb();
    // 🔴 #9 (버그헌트 2026-06-19): tier 쿼리파라미터 신뢰 → Bronze 가 ?tier=Platinum 으로 UI 환불%
    //   표시 조작 가능(cancelBooking 은 이미 서버조회 fix). 인증 uid 의 users/{uid}.tier 사용.
    try {
      if (auth.uid) {
        const uSnap = await db.collection('users').doc(auth.uid).get();
        if (uSnap.exists && uSnap.data() && uSnap.data().tier) tier = uSnap.data().tier;
      }
    } catch { /* tier 조회 실패 → Bronze(보수적) */ }
    // 🔴 #13 (버그헌트 2026-06-19): 게스트 차터 결제(#972)는 userEmail='' + payerEmail=실이메일 저장
    //   → userEmail 쿼리만으론 게스트가 같은 이메일로 가입해도 조회 단절. payerEmail 폴백(단일필드
    //   인덱스, orderBy 없이) + dedup. 정상 userEmail 결과는 정렬 유지, 게스트분만 뒤에 추가.
    // 전화로 가입해 다른 메일의 PayPal 로 결제한 회원은 두 메일 조회 어디에도 안 걸린다 → 회원 번호로도 찾는다.
    // 🔴 2026-12-23: 어느 조회로 찾았든 isMemberBooking 을 지난 것만 보인다(다른 회원의 픽업 주소·항공편이 결제자에게 보였다).
    const [snapByEmail, snapByPayer, byUid, otherSpellings] = await Promise.all([
      db.collection('bookings').where('userEmail', '==', userEmail).orderBy('createdAt', 'desc').limit(50).get(),
      db.collection('bookings').where('payerEmail', '==', userEmail).limit(50).get(),
      auth.uid ? readAll(db.collection('bookings').where('uid', '==', auth.uid)) : [],
      loadOtherSpellings(db, auth),
    ]);
    const _byId = new Map();
    for (const d of [...snapByEmail.docs, ...snapByPayer.docs, ...otherSpellings, ...byUid]) {
      if (!_byId.has(d.id) && isMemberBooking(d.data(), auth)) _byId.set(d.id, d);
    }
    // 2026-12-16: cart 자식은 이메일 경로로 따로 들어오지 못한다 — 아래 ownerUid 경로로만 읽기 전용 표시.
    const snap = { docs: [..._byId.values()].filter(d => !isCartChildBooking(d.data())) };

    // 2026-12-16: 회원 cart 주문 자식 — 검증된 uid 의 cart_orders 만 근거. 조회 실패 = cart 줄만 빼고 일반 예약은 그대로.
    let cartDocs = [];
    try {
      cartDocs = await loadOwnedCartBookings(db, auth.uid);
    } catch (e) {
      console.warn('[my-bookings] cart lookup failed (closed):', e && e.message);
    }

    // 🔴 2026-07-28: AI 플래너 예약의 "플랜 보기"가 목록(/my-plans)으로만 갔다.
    //   해당 플랜으로 바로 가려면 planId 가 필요한데, 그 값은 발급 시점에
    //   plan_issued_orders/{payPalOrderId} 에 기록된다(bookings doc id == orderId).
    //   AI 플래너 행에 대해서만 조회한다(추가 읽기 최소화).
    const planIdByBookingId = new Map();
    try {
      const aiDocIds = snap.docs
        .filter(d => String((d.data() || {}).productType || '').startsWith('ai-planner'))
        .map(d => d.id);
      if (aiDocIds.length) {
        const refs = aiDocIds.map(id => db.collection('plan_issued_orders').doc(id));
        const issued = await db.getAll(...refs);
        issued.forEach((snapDoc, i) => {
          const pid = snapDoc.exists ? (snapDoc.data() || {}).planId : null;
          if (pid) planIdByBookingId.set(aiDocIds[i], pid);
        });
      }
    } catch (e) {
      // 조회 실패해도 예약 목록은 떠야 한다 — 링크만 목록으로 폴백된다.
      console.warn('[my-bookings] planId lookup failed (non-fatal):', e && e.message);
    }

    // 2026-12-23: 온라인 날짜 변경 = 좌석 기록이 있는 예약만(변경 API 와 같은 규칙). 아직 안 지난 확정 예약의 주문 스냅샷만 읽는다.
    const seatByBookingId = new Map();
    try {
      const today = kstDatePlusDays(Date.now(), 0);
      const open = snap.docs.filter(d => { const b = d.data() || {}; return b.status === 'CONFIRMED' && String(b.tourDate || '') >= today && !String(b.productType || '').startsWith('ai-planner'); });
      if (open.length) {
        const orders = await db.getAll(...open.map(d => db.collection('paypal_order_snapshots').doc(d.data().orderID || d.id)));
        const seats = open.map((d, i) => ({ id: d.id, orderId: d.data().orderID || d.id, state: orderSlotBindingState(orders[i]) }));
        seats.forEach((s) => seatByBookingId.set(s.id, s.state));
        const held = seats.filter((s) => s.state.kind === 'ok');
        held.forEach((s) => seatByBookingId.set(s.id, { kind: 'partial' })); // 원장을 못 읽으면 문의 안내
        if (held.length) {
          const days = await db.getAll(...held.map((s) => seatDayRef(db, s.state)));
          held.forEach((s, i) => seatByBookingId.set(s.id, withConfirmedSeat(s.state, s.orderId, days[i])));
        }
        const seatless = open.map((d, i) => ({ s: seats[i], ref: seatlessTourRef(db, seats[i].state, d.data()) })).filter((x) => x.ref);
        seatless.forEach(({ s }) => seatByBookingId.set(s.id, { kind: 'partial' })); // 투어 문서를 못 읽으면 문의 안내
        if (seatless.length) {
          const tours = await db.getAll(...seatless.map((x) => x.ref));
          seatless.forEach(({ s }, i) => seatByBookingId.set(s.id, withTourSeats(s.state, tours[i])));
        }
      }
    } catch (e) {
      // 못 읽어도 목록은 뜬다 — 좌석 기록 없음으로 본다(전세차만 날짜 변경 단추, 나머지는 문의 안내).
      console.warn('[my-bookings] seat lookup failed (non-fatal):', e && e.message);
    }

    const now = new Date();
    const shape = (id, stored, cartReadOnly) => {
      const data = asGuestSees(stored);
      const tourDate = data.tourDate || '';
      let policy = null;
      if (!cartReadOnly && tourDate && data.status === 'CONFIRMED') {
        try { policy = evaluateRefundPolicy({ tourDate, tourTime: refundStartTime(data), tier, now }); } catch { /* ignore */ }
      }
      const windowOpen = Boolean(policy && (policy.canRefund || policy.canModify)) && !String(data.productType || '').startsWith('ai-planner');
      // 온라인 환불은 PayPal 결제 번호가 있어야 된다. QR 송금을 사람이 확인한 예약은 captureID 자리에 예약번호가 들어 있다 → 문의로.
      const refundable = Boolean(data.captureID) && data.captureID !== data.bookingRef && data.provider !== 'braintree';
      let contactNote = '';
      if (windowOpen && policy.canRefund && !refundable) contactNote = 'contact';
      const closesIn = windowOpen ? Date.parse(policy.finalCancelUntil) - now.getTime() : NaN;
      return {
        id,
        bookingRef: data.bookingRef || id,
        orderID: data.orderID,
        status: data.status || 'UNKNOWN',
        productType: data.productType,
        // 2026-12-14: 추정가 예약 정산 배지(MyBookingsTab) — 표식 또는 상품 코드, 취소된 예약은 정산할 운행이 없어 빼기.
        requiresReconciliation: bookingShowsReconciliation(data),
        tourDate,
        // 2026-12-16: 손님이 보는 픽업 시각 — 메일·바우처와 같은 읽기(pickupTime 우선, 운행 없는 예약은 '').
        displayPickupTime: isNoRideBooking(data) ? '' : bookingPickupTime(data) || '',
        pickupLocation: data.pickupLocation || '',
        dropoffLocation: data.dropoffLocation || '',
        paxCount: data.paxCount || 0,
        vehicleType: data.vehicleType || '',
        amountKRW: data.amountKRW || 0,
        amountUSD: data.amountUSD || '0',
        currency: data.currency || 'USD',
        createdAt: data.createdAt || null,
        canceledAt: data.canceledAt || null,
        refundedAmount: refundShown(data).amountKRW,
        refundPartial: refundShown(data).partial,
        refundPending: refundWaiting(data),
        // 취소·전액 환불됐거나 환불을 확인하는 중 = 바우처와 진행 단계를 보이지 않는다(바우처 API 와 같은 판정). 일부 환불은 운행한다.
        closed: dispatchRefusal(null, data) !== '',
        // 실시간 정책 평가
        canRefund: (refundable && policy?.canRefund) || false,
        canModify: (policy?.canModify && !isConcertVanProduct(data.productType)) || false, // 공연 전용 밴 = 공연 날짜 고정
        // false = 메모·공항은 바꿀 수 있지만 날짜는 문의로만(좌석 기록 없음).
        canChangeDate: cartReadOnly || canMoveSeat(seatByBookingId.get(id) || { kind: 'none' }, data.productType),
        // 'contact' = 기한 안인데 이 화면에서 취소할 수 없는 예약(문의 안내).
        contactNote,
        // 기한까지 남은 시간 — 열어 둔 화면이 기한 뒤에 환불을 약속하지 않게 화면이 이만큼 뒤에 닫는다.
        windowClosesInMs: Number.isFinite(closesIn) ? closesIn : null,
        refundPercent: policy?.refundPercent || 0,
        hoursUntilTour: policy?.hoursUntilTour ?? null,
        // 2026-05-03 P1 fix: 공항 픽업 정보 (T1/편명/수하물) — UI airportSummary에서
        // 사용. 이전엔 응답에 누락돼 항상 null 반환됐음.
        airport: data.airport || null,
        // 2026-05-03 P1 fix: AI 플래너 booking은 tourDate 없음 — UI에서 분기 표시용
        provider: data.provider || 'paypal',
        // AI 플래너 예약에서 해당 플랜 상세로 바로 가기 위한 값 (없으면 목록으로 폴백).
        planId: (!cartReadOnly && planIdByBookingId.get(id)) || null,
        // cart 줄 = 보기 전용(취소·변경·바우처 없음). 위 정책 값은 cart 줄에서 계산하지 않아 false/0/null.
        ...(cartReadOnly ? { cartReadOnly: true } : {}),
      };
    };
    const bookings = [
      ...snap.docs.map(doc => shape(doc.id, doc.data(), false)),
      ...cartDocs.map(c => shape(c.id, c.data, true)),
    ];

    res.writeHead(200, JSON_CORS);
    return res.end(JSON.stringify(_ok({ bookings, total: bookings.length })));
  } catch (err) {
    console.error('[my-bookings] Error:', err);
    await captureError(err, { route: '/api/my-bookings', method: req.method });
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify(_err(err.message, 'INTERNAL_ERROR')));
  }
}
