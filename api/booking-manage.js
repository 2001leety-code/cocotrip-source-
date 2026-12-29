/**
 * POST /api/booking-manage (2026-10-23, 후속 ②a) — 게스트 예약 관리 페이지의 예약 조회.
 *
 * body: { manageToken } — 확인 메일 링크(`/booking/manage#t=<token>`)의 토큰. URL 쿼리로는 받지 않는다.
 * 인증 실패(형식·서명·만료·예약 없음·회원 예약·버전/환경/배포 불일치)는 전부 같은 401 AUTH_REQUIRED.
 * 응답은 화면에 필요한 필드만 — 전화번호·capture/결제 id 는 내보내지 않는다. 이메일은 마스킹.
 */
import { captureError } from './_shared/sentry.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { evaluateRefundPolicy } from './_refund-policy.js';
import { customerServiceLabel, customerVehicleLabel } from './_shared/customer-labels.js';
import { bookingShowsReconciliation } from './_shared/pricing.js';
import { bookingPickupTime } from './_shared/pickup-time.js';
import { isNoRideBooking } from './_shared/booking-details.js';
import { refundStartTime } from './_shared/refund-start-time.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { canMoveSeat } from './_shared/slot-capacity.js';
import { bookingSeatState } from './_shared/tour-closure.js';
import { AUTH_REQUIRED_MESSAGE, verifyGuestManageToken, matchGuestBooking } from './_shared/booking-access.js';
import { asGuestSees } from './_shared/refund-request.js';
import { balanceLeftKRW, balancePaidOnDayKRW } from './_shared/site-deposit.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

const _err = (error, code) => ({ ok: false, error, code });

function send(res, status, payload) {
  res.writeHead(status, HEADERS);
  return res.end(JSON.stringify(payload));
}

function denyAuth(res) {
  return send(res, 401, _err(AUTH_REQUIRED_MESSAGE, 'AUTH_REQUIRED'));
}

/** ab…＠example.com — 전각 ＠ 로 메일 클라이언트 자동 링크를 피한다. */
export function maskEmail(email) {
  const s = String(email || '');
  const at = s.lastIndexOf('@');
  if (at < 1) return '';
  return `${s.slice(0, Math.min(2, at))}…＠${s.slice(at + 1)}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, _err('Method not allowed', 'METHOD_NOT_ALLOWED'));

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    // 서명·형식·만료 먼저 — 통과 전에는 Firestore 를 읽지 않는다.
    const token = verifyGuestManageToken(body.manageToken);
    if (!token.ok) return denyAuth(res);

    const db = initAdminDb('booking-manage');
    if (!db) throw new Error('Firestore unavailable');
    const snap = await db.collection('bookings').doc(token.payload.oid).get();
    const booking = snap.exists ? asGuestSees(snap.data() || {}) : null;
    if (!matchGuestBooking(booking, token.payload).ok) return denyAuth(res);

    const productType = String(booking.productType || '');
    const now = new Date();
    const policy = evaluateRefundPolicy({ tourDate: booking.tourDate, tourTime: refundStartTime(booking), tier: 'Bronze', now });
    const closesIn = policy.canRefund || policy.canModify ? Date.parse(policy.finalCancelUntil) - now.getTime() : NaN;
    const canRefund = Boolean(policy.canRefund)
      && booking.status === 'CONFIRMED'
      && !booking.parentOrderID
      && !productType.startsWith('ai-planner')
      && booking.provider !== 'braintree'
      && Boolean(booking.captureID);
    // 날짜 변경(②b) — 24h 전까지, 확정 예약만. cart 자식·AI 플래너·공연 전용 밴(공연 날짜 고정)은 변경 대상이 아니다.
    const inModifyWindow = Boolean(policy.canModify)
      && booking.status === 'CONFIRMED'
      && !booking.parentOrderID
      && !isConcertVanProduct(productType)
      && !productType.startsWith('ai-planner');
    // 2026-12-23: 좌석 기록이 없는 공항 픽업 등은 온라인 날짜 변경이 거절된다 → 단추 대신 문의 안내.
    //   좌석 기록을 못 읽어도 화면과 취소 단추는 뜬다(날짜만 문의 안내).
    const seat = inModifyWindow
      ? await bookingSeatState(db, booking, booking.orderID || token.payload.oid).catch((e) => {
        console.warn('[booking-manage] seat lookup failed (non-fatal):', e && e.message);
        return { kind: 'partial' };
      })
      : { kind: 'none' };
    const canModify = inModifyWindow && canMoveSeat(seat, productType);

    return send(res, 200, {
      ok: true,
      data: {
        bookingID: token.payload.oid,
        bookingRef: booking.bookingRef || token.payload.oid,
        productType,
        // 2026-12-13: 손님 화면 = 손님 언어 이름(운영용 한국어 이름·내부 코드 아님). 화면이 지금 언어로 고른다.
        label: customerServiceLabel({ productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed }, 'en'),
        labels: Object.fromEntries(['ko', 'en', 'ja', 'zh'].map((l) => [l, customerServiceLabel({ productType, memo: booking.memo, tourDate: booking.tourDate, courseSwapAgreed: booking.courseSwapAgreed }, l)])),
        tourDate: booking.tourDate || '',
        tourTime: booking.tourTime || '',
        // 2026-12-16: 손님이 보는 픽업 시각 — 메일·바우처와 같은 읽기(pickupTime 우선, 운행 없는 예약은 '').
        displayPickupTime: isNoRideBooking(booking) ? '' : bookingPickupTime(booking) || '',
        paxCount: Number(booking.paxCount) || 0,
        pickupLocation: booking.pickupLocation || '',
        vehicleType: customerVehicleLabel(booking.vehicleType),
        amountUSD: booking.amountUSD || '',
        amountKRW: Number(booking.amountKRW) || 0,
        ...(balanceLeftKRW(booking) ? { balanceKRW: balanceLeftKRW(booking) } : {}), // 보증금 예약: 만나는 날 낼 잔금
        ...(balancePaidOnDayKRW(booking) ? { balancePaidKRW: balancePaidOnDayKRW(booking) } : {}), // 현장에서 이미 낸 잔금
        currency: booking.currency || 'USD',
        status: booking.status || '',
        canRefund,
        canModify,
        dateChangeByContact: inModifyWindow && !canModify,
        // 기한까지 남은 시간 — 열어 둔 화면이 기한 뒤에 환불을 약속하지 않게.
        windowClosesInMs: Number.isFinite(closesIn) ? closesIn : null,
        refundPercent: canRefund ? policy.refundPercent : 0,
        hoursUntilTour: policy.hoursUntilTour,
        requiresReconciliation: bookingShowsReconciliation(booking),
        maskedEmail: maskEmail(booking.payerEmail),
      },
    });
  } catch (err) {
    console.error('[booking-manage] error:', err && err.message);
    await captureError(err, { route: 'booking-manage', method: req.method });
    return send(res, 500, _err('Internal error', 'INTERNAL_ERROR'));
  }
}
