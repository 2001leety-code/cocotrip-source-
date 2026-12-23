/**
 * CocoTripKR — 배차 미입력 D-3 알림 (PR-G)
 *
 * 매일 KST 09:00 + 18:00 (2회) 실행.
 * vercel.json crons 에서 cron-runner 가 dispatch.
 *
 * 검출 로직:
 *   tourDate ∈ [14일 전_KST, 오늘_KST + 3일] 인 예약 가운데 배차할 일이 남은 것 (booking-state.js 의 dispatchWork)
 *   = 확정, 운행 안 끝남, 기사가 없거나 못 보냈거나 거절했거나 10분 넘게 답이 없음
 *   + 손님이 날짜를 뒤로 옮겼는데 기사가 모르는 것(여행일이 멀어도), 취소된 것을 기사에게 알려야 하는 것
 *   → D-0 / D-1 / D-2 / D-3 그룹별로 분류해서 텔레그램 단일 메시지로 발송 (건수와 짧은 예약번호만)
 *
 * 0건이면 메시지 안 보냄 (admin 인박스 노이즈 줄이기).
 *
 * 운영자 manual trigger:
 *   GET /api/cron-runner?job=dispatch-reminder
 *   GET /api/cron-runner?job=dispatch-reminder&dryRun=1   매칭만 리턴, 발송 안 함
 *
 * 컬렉션 미존재 시 graceful skip (CLAUDE.md 정신).
 */

import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { isNotificationSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperator, notifyOperatorLong } from '../_shared/operator-alerts.js';
import { captureError } from '../_shared/sentry.js';
import { BOOKING_WORK, bookingState, driverKnownDate, shortId } from '../_shared/booking-state.js';
import { readWithRefundCopies } from '../_shared/linked-bookings.js';
import { escapeTelegram } from '../_shared/escape.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

// ── KST 기준 날짜 유틸 ───────────────────────────────────────────────
function todayKSTISO() {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}
function addDaysISO(isoStr, days) {
  const d = new Date(isoStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function diffDaysISO(targetISO, baseISO) {
  const t = new Date(targetISO + 'T00:00:00Z').getTime();
  const b = new Date(baseISO + 'T00:00:00Z').getTime();
  return Math.round((t - b) / (24 * 60 * 60 * 1000));
}

/** 지금 배차할 일이 남은 예약. 운영센터, 캘린더, 배차 시간표와 같은 판정이다(booking-state.js). */
export function isUnassigned(booking, nowMs = Date.now()) {
  return Boolean(bookingState(booking, nowMs).dispatchWork);
}

/**
 * Firestore 에서 D-0~D-3 미배차 booking fetch.
 * 상태로 거르지 않고 날짜로만 읽는다. 상태 칸은 'CONFIRMED' 말고도 직접 넣은 예약의 'confirmed', 옛 예약의 빈 칸이 있다.
 * 두 주 전부터 읽는 것은 밤을 넘기는 운행과 여러 날 여행 때문이다. 끝난 운행은 판정에서 빠진다.
 */
async function fetchUnassignedBookings(db) {
  const today = todayKSTISO();

  let snap;
  try {
    snap = await db.collection('bookings')
      .where('tourDate', '>=', addDaysISO(today, -14))
      .where('tourDate', '<=', addDaysISO(today, 3))
      .get();
  } catch (err) {
    // 컬렉션 미존재 또는 인덱스 문제 — graceful skip
    console.warn('[dispatch-reminder] bookings query failed:', err.message);
    return { found: [], error: err.message };
  }

  // 손님이 나흘 넘게 뒤로 옮긴 예약은 위 날짜에 들지 않는다. 기사는 옛 날짜에 나오므로 바뀐 지 두 달 안의 것을 따로 읽는다.
  let moved = [];
  try {
    const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const recent = await db.collection('bookings').where('lastChangeRequest.at', '>=', since).get();
    recent.forEach((doc) => { if (doc.data().tourDate > addDaysISO(today, 3)) moved.push(doc); });
  } catch (err) {
    console.warn('[dispatch-reminder] moved bookings query failed:', err.message);
  }

  // 못 읽으면 실제 예약에 적힌 대로 알린다. 취소된 예약을 한 번 더 묻는 편이 미배차를 놓치는 것보다 낫다.
  const withRefunds = await readWithRefundCopies(db).catch((err) => { console.warn('[dispatch-reminder] refund copies query failed:', err.message); return (_id, data) => data; });

  const found = [];
  const near = [];
  snap.forEach((doc) => near.push(doc));
  moved = moved.filter((doc) => !near.some((one) => one.id === doc.id));
  [...near, ...moved].forEach((doc) => {
    const b = withRefunds(doc.id, doc.data());
    const { dispatchWork, works } = bookingState(b);
    const work = dispatchWork || (works.includes('driver_cancel') ? 'driver_cancel' : '');
    // 멀리 옮긴 예약은 기사가 옛 날짜로 아는 것만 담는다. 옮긴 뒤 취소했거나 다시 보냈는데 답이 없으면 그 옛 날짜가 가까울 때다.
    const known = driverKnownDate(b, today);
    if (!work || (moved.includes(doc) && work !== 'trip_changed' && !(known < b.tourDate && known >= today && known <= addDaysISO(today, 3)))) return;
    // 손님 이름, 상품, 인원은 담지 않는다. 이 목록은 텔레그램으로 나간다. 자세한 것은 관리자 화면에서 본다.
    found.push({ id: doc.id, ref: shortId(b.bookingRef || doc.id), tourDate: b.tourDate, dDiff: diffDaysISO(work !== 'trip_changed' && known >= today ? known : b.tourDate, today), work });
  });

  return { found };
}

/** 메시지 빌드 — 건수, 급한 정도, 짧은 예약번호, 할 일만. */
function buildMessage(found) {
  if (found.length === 0) return null;

  // D-0 (오늘 출발) 도 포함 — 출발일까지도 미배차면 매우 위급. 먼저 떠나 아직 끝나지 않은 여행(-1)은 오늘 출발과 섞지 않는다.
  const groups = { 0: [], [-1]: [], 1: [], 2: [], 3: [], 4: [] };
  found.forEach((b) => { groups[b.work === 'end_check' ? -1 : Math.min(4, Math.max(-1, b.dDiff))].push(b); });

  const lines = [`🚨 배차 미입력 ${found.length}건`, ''];
  const labels = {
    0: '🔴 D-0 (오늘 출발 — 매우 위급)',
    [-1]: '🔴 여행 중 (이미 출발)',
    1: '🔴 D-1 (내일 출발)',
    2: '🟠 D-2',
    3: '🟡 D-3',
    4: '🔴 손님이 날짜를 옮김 (기사는 옛 날짜로 앎)',
  };

  for (const day of [0, -1, 1, 4, 2, 3]) {
    if (groups[day].length === 0) continue;
    lines.push(`${labels[day]}: ${groups[day].length}건`);
    for (const b of groups[day]) lines.push(` - <code>${escapeTelegram(b.ref)}</code> ${day < 0 ? `${Number(b.tourDate.slice(5, 7))}/${Number(b.tourDate.slice(8, 10))} 출발 · ` : ''}${BOOKING_WORK[b.work].note}`);
    lines.push('');
  }

  lines.push('/admin/calendar 에서 확인하세요.');
  return lines.join('\n');
}

// ── 메인 ─────────────────────────────────────────────────────────────
const dispatchReminderTask = async (dryRun = false) => {
  console.log('[dispatch-reminder] 시작 (dryRun=' + dryRun + ')');

  const db = initAdminDb('cron/dispatch-reminder');
  if (!db) {
    const msg = 'Firestore unavailable — FIREBASE_* env 확인';
    console.error('[dispatch-reminder]', msg);
    return { statusCode: 503, body: { ok: false, error: msg } };
  }

  try {
    const { found, error } = await fetchUnassignedBookings(db);
    if (error) {
      return { statusCode: 200, body: { ok: true, skipped: 'query_failed', error } };
    }

    if (found.length === 0) {
      console.log('[dispatch-reminder] 배차 미입력 0건 — 알림 스킵');
      return { statusCode: 200, body: { ok: true, count: 0, skipped: 'no_pending' } };
    }

    const msg = buildMessage(found);
    console.log(`[dispatch-reminder] 미입력 ${found.length}건 발견`);

    if (dryRun) {
      return {
        statusCode: 200,
        body: { ok: true, dryRun: true, count: found.length, found, message: msg },
      };
    }

    const result = await notifyOperatorLong('dispatch', msg);
    if (!result.ok && !isNotificationSuppressed(result)) {
      console.error('[dispatch-reminder] Telegram 발송 실패:', result.error);
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        count: found.length,
        notified: result.ok,
        notifyError: result.ok || isNotificationSuppressed(result) ? null : result.error,
        ...(isNotificationSuppressed(result) ? { notification: result } : {}),
      },
    };
  } catch (err) {
    console.error('[dispatch-reminder] 오류:', err.message);
    try { await captureError(err, { route: 'cron/dispatch-reminder' }); } catch {}
    return { statusCode: 500, body: { ok: false, error: err.message } };
  }
};

export default async function vercelHandler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyCronRequest(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  }

  try {
    const dryRun = req.query?.dryRun === '1' || req.query?.dryRun === 'true';
    const r = await dispatchReminderTask(dryRun);
    return res.status(r.statusCode || 200).json(r.body);
  } catch (e) {
    console.error('[dispatch-reminder] handler error:', e);
    return res.status(500).json({ ok: false, error: e.message });
  }
}
