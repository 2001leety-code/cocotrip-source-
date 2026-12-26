/**
 * CocoTripKR — 지난 운행을 '운행종료'로 (2026-12-25)
 *
 * 매일 한국 새벽 5시 10분. 🔒 auto_complete_rides_enabled 가 켜져 있을 때만(못 읽으면 꺼짐 = 플래그만 읽고 끝).
 * 여행 마지막 날이 어제 이전 7일 안인 확정 예약에, 관리자 캘린더의 [운행종료로 바꾸기]와 똑같은 칸
 * ({ adminStatus: 'completed', updatedAt })과 표시(autoCompletedAt)를 적는다. 돈, 메일, 배차는 건드리지 않는다.
 *
 * 그대로 두는 예약(개수만 답에 적는다):
 *   - 확정이 아님 · 운영자가 캘린더에서 이미 바꿈 · 시험 예약 · 취소됐거나 끝나지 않은 환불·자리 확인이 있음
 *   - 전에 여기서 한 번 바꾼 예약: 운영자가 캘린더에서 '확정'으로 되돌렸으면 다시 바꾸지 않는다
 *   - 가기로 한 기사가 없는 예약(noDriver): 실제로 갔는지 운영자가 봐야 한다
 *   - 여러 날일 수 있는데 마지막 날을 모르는 예약(unknownEnd)
 *
 * 운영자에게는 일을 못 끝냈을 때만 한 줄. 바꾸기 전 확인: GET /api/cron-runner?job=auto-complete-rides&dryRun=1 (읽기만, 꺼져 있어도 된다)
 */
import { FieldValue } from 'firebase-admin/firestore';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { getFailClosedRuntimeFlag } from '../_shared/runtime-flags.js';
import { isNotificationSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperator } from '../_shared/operator-alerts.js';
import { captureError } from '../_shared/sentry.js';
import { isCalendarDate, kstDatePlusDays } from '../_shared/calendar-date.js';
import { addDays, tripExtraDays } from '../_shared/day-blocks.js';
import { dispatchRefusal } from '../_shared/dispatch-eligibility.js';
import { dispatchState } from '../_shared/dispatch-state.js';
import { isKnownTestBooking } from '../_shared/booking-test-flags.js';
import { isAdminBypassBooking } from '../_shared/admin-bypass-detector.js';
import { isNoRideBooking } from '../_shared/booking-details.js';

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

const WINDOW_DAYS = 7; // 마지막 날이 이보다 오래된 예약은 켠 날에도 한꺼번에 바꾸지 않는다
const MAX_TRIP_DAYS = 30; // 여행 하나의 가장 긴 날수(tripExtraDays 와 같다)
const MAX_PER_RUN = 50;
const lower = (value) => String(value || '').trim().toLowerCase();

/** 상품 이름이나 손님 메모로 보아 여러 날일 수 있는가. 메모의 Last day 는 차터 화면이 여러 날 일정에만 적는다. */
const maybeLong = (b) => /multi.?day|custom_estimate|\d\s*박/i.test(String(b.productType || '')) || /(?:^| \| )Last day: /.test(String(b.memo || ''));

/**
 * 여행 마지막 날. 예약에는 마지막 날이 없을 때가 많아 주문 기록(order)의 날수를 함께 본다. 첫날을 옮긴 예약도 맞게 첫날에 날수를 더한다.
 * @returns {string|null} YYYY-MM-DD. 모르면 null
 */
// 마지막 날은 그날을 포함한다(end inclusive): 3일짜리는 떠난 날 + 2일. 끝남은 마지막 날이 지난 다음 날부터.
export function tripLastDay(b, order) {
  const first = String(b.tourDate || '').slice(0, 10);
  if (!isCalendarDate(first)) return null;
  const end = String(b.tourEndDate || '').trim();
  if (end) return isCalendarDate(end) && end >= first ? end : null;
  const extra = Math.max(tripExtraDays({ ...b, dateStart: first }), order ? tripExtraDays(order) : 0);
  if (extra > 0) return addDays(first, extra);
  const orderSaysOneDay = !!order && (!!order.dateEnd || Number(order.durationDays) >= 1);
  return maybeLong(b) && !orderSaysOneDay ? null : first;
}

/** 아직 끝나지 않은 환불이나 자리 확인. */
const hasOpenMark = (b) => b.refundOpen === true || b.seatUnconfirmed === true || b.checksPending === true
  || !!b.refundUnknownAt || !!b.manualRefundSent || (b.refundRequest || {}).odd === true || dispatchRefusal(null, b) !== '';

/** 예약만 보고 아는 까닭. 빈 글자면 날짜와 기사를 더 본다. */
function leaveAlone(id, b) {
  if (lower(b.status) !== 'confirmed') return 'notConfirmed';
  if (!['', 'confirmed'].includes(lower(b.adminStatus))) return 'setByOwner';
  if (b.autoCompletedAt) return 'doneBefore';
  if (isKnownTestBooking(id, b) || isAdminBypassBooking({ id, ...b })) return 'test';
  return hasOpenMark(b) ? 'openMark' : '';
}

/** @returns {string} 'complete' = 운행종료로 바꿔도 된다. 그 밖 = 그대로 두는 까닭 */
export function judgeRide(id, b, order, nowMs) {
  const alone = leaveAlone(id, b);
  if (alone) return alone;
  const last = tripLastDay(b, order);
  if (!last) return 'unknownEnd';
  const today = kstDatePlusDays(nowMs);
  if (last >= today) return 'notOver';
  if (last < addDays(today, -WINDOW_DAYS)) return 'tooOld';
  return isNoRideBooking(b) || dispatchState(b, nowMs).assigned ? 'complete' : 'noDriver';
}

/** 결제할 때 저장한 주문 기록. 장바구니 예약은 자기 줄. 없으면 null. */
async function orderOf(db, id, b) {
  if (b.tourEndDate) return null;
  if (b.parentOrderID) {
    const cart = await db.collection('cart_orders').doc(String(b.parentOrderID)).get();
    const lines = (cart.exists && (cart.data() || {}).lines) || [];
    const line = Array.isArray(lines) ? lines.find((l, i) => ((l && l.lineId) || `L${i}`) === b.lineId) : null;
    return (line && line.booking) || null;
  }
  const snap = await db.collection('paypal_order_snapshots').doc(String(b.orderID || id)).get();
  return snap.exists ? snap.data() || null : null;
}

/** 지금 값으로 다시 판단하고 적는다. 그 사이 취소·환불·되돌림이 있었으면 적지 않는다. */
const complete = (db, ref, id, order, nowMs) => db.runTransaction(async (tx) => {
  const snap = await tx.get(ref);
  if (!snap.exists) return 'gone';
  const verdict = judgeRide(id, snap.data(), order, nowMs);
  if (verdict === 'complete') {
    tx.update(ref, { adminStatus: 'completed', updatedAt: FieldValue.serverTimestamp(), autoCompletedAt: FieldValue.serverTimestamp() });
  }
  return verdict;
});

export async function autoCompleteRides(db, { nowMs = Date.now(), dryRun = false } = {}) {
  const today = kstDatePlusDays(nowMs);
  // 날짜 한 칸으로만 묻는다(색인을 따로 만들지 않는다). 나머지는 코드에서 거른다.
  const snap = await db.collection('bookings')
    .where('tourDate', '>=', addDays(today, -(WINDOW_DAYS + MAX_TRIP_DAYS)))
    .where('tourDate', '<', today)
    .get();
  const out = { completed: 0, failed: 0, left: 0, skipped: {}, ...(dryRun ? { would: [] } : {}) };
  for (const doc of snap.docs) {
    try {
      const b = doc.data() || {};
      const alone = leaveAlone(doc.id, b);
      const order = alone ? null : await orderOf(db, doc.id, b);
      let verdict = alone || judgeRide(doc.id, b, order, nowMs);
      if (verdict === 'complete' && out.completed + out.failed >= MAX_PER_RUN) { out.left += 1; continue; } // 다음 날 이어서
      if (verdict === 'complete' && dryRun) { out.would.push(doc.id); continue; }
      if (verdict === 'complete') verdict = await complete(db, doc.ref, doc.id, order, nowMs);
      if (verdict === 'complete') out.completed += 1;
      else out.skipped[verdict] = (out.skipped[verdict] || 0) + 1;
    } catch (err) {
      out.failed += 1;
      console.error('[auto-complete-rides] 예약 하나를 못 바꿈:', doc.id, err.message);
    }
  }
  return out;
}

const FAIL_TEXT = '⚠️ <b>끝난 운행을 "운행종료"로 바꾸는 일을 다 끝내지 못했어요.</b> 예약과 매출은 그대로예요. 내일 새벽에 다시 해 봐요. '
  + '이 알림이 내일도 오면 클로드에게 보내 고쳐 달라고 해 주세요.';

/** 일을 못 끝냈다. 실행 한 번에 많아야 한 번 알린다. */
async function tellOwner(err) {
  try { await captureError(err, { route: 'cron/auto-complete-rides' }); } catch { /* 기록 실패가 알림을 막지 않게 */ }
  const sent = await notifyOperator('todo', FAIL_TEXT, { skipPrefix: true }).catch((e) => ({ ok: false, error: e.message }));
  if (!sent.ok && !isNotificationSuppressed(sent)) console.error('[auto-complete-rides] 실패 알림도 못 보냄:', sent.error);
  return sent.ok === true;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });

  const dryRun = req.query?.dryRun === '1' || req.query?.dryRun === 'true';
  const db = initAdminDb('cron/auto-complete-rides');
  if (!dryRun && !await getFailClosedRuntimeFlag(db, 'auto_complete_rides_enabled')) return res.status(200).json({ ok: true, skipped: 'flag_off' });
  try {
    if (!db) throw new Error('Firestore unavailable');
    const result = await autoCompleteRides(db, { dryRun });
    console.log('[auto-complete-rides]', JSON.stringify({ ...result, would: undefined }));
    if (!result.failed) return res.status(200).json({ ok: true, dryRun, ...result });
    const notified = !dryRun && await tellOwner(new Error(`${result.failed} bookings failed`));
    return res.status(500).json({ ok: false, code: 'PARTLY_FAILED', dryRun, notified, ...result });
  } catch (err) {
    console.error('[auto-complete-rides] 실패:', err.message);
    const notified = !dryRun && await tellOwner(err);
    return res.status(500).json({ ok: false, code: 'FAILED', error: err.message, dryRun, notified });
  }
}
