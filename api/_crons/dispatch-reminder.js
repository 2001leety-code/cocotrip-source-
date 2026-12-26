/**
 * CocoTripKR — 배차 미입력 D-3 알림 (PR-G)
 *
 * 매일 KST 09:00 + 18:00 (2회) 실행.
 * vercel.json crons 에서 cron-runner 가 dispatch.
 *
 * 검출 로직 (fetchUnassignedBookings — 텔레그램 "미배차" 명령도 같은 함수를 쓴다):
 *   bookings where tourDate ∈ [today_KST, today_KST + 3일]   ← 단일 필드라 색인을 따로 만들지 않아도 된다
 *   그다음 코드에서 거른다: status 가 확정(대소문자 무관) · 관리자 캘린더에서 취소·운행종료 아님 · 시험 예약 아님 ·
 *   차가 필요한 상품 · 가기로 한 기사가 없음(dispatch-state.js: 거절·무응답은 배정이 아니다)
 *   → D-0 ~ D-3 그룹별로 분류해서 텔레그램 단일 메시지로 발송
 *
 * 조회가 실패하면 ok:false + 운영자에게 한 줄(실행마다 한 번). "0건" 과 "확인 못 함" 을 헷갈리지 않게 한다 —
 * 2026-12-25 까지 없는 색인 때문에 매번 실패하면서 ok:true 로 답해 아무도 몰랐다.
 *
 * 0건이면 메시지 안 보냄 (admin 인박스 노이즈 줄이기).
 *
 * 운영자 manual trigger:
 *   GET /api/cron-runner?job=dispatch-reminder
 *   GET /api/cron-runner?job=dispatch-reminder&dryRun=1   매칭만 리턴, 발송 안 함
 */

import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { isNotificationSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperator, notifyOperatorLong } from '../_shared/operator-alerts.js';
import { captureError } from '../_shared/sentry.js';
import { bookingGuestName } from '../_shared/booking-contact.js';
import { escapeTelegram } from '../_shared/escape.js';
import { dispatchLine, dispatchState } from '../_shared/dispatch-state.js';
import { isCancelledByAdmin } from '../_shared/admin-cancelled.js';
import { isKnownTestBooking } from '../_shared/booking-test-flags.js';
import { isAdminBypassBooking } from '../_shared/admin-bypass-detector.js';
import { isNoRideBooking } from '../_shared/booking-details.js';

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

/**
 * 가기로 한 기사가 아직 없는 예약인지. 기사 이름은 배차를 보내는 순간 적히므로 이름만 보면 거절·무응답도 배정으로 보인다.
 * 판정은 관리 화면과 같은 dispatch-state.js 한 벌이다.
 */
export function isUnassigned(booking, nowMs = Date.now()) {
  return !dispatchState(booking, nowMs).assigned;
}

/** 배차를 챙겨야 하는 예약인지(기사가 정해졌는지는 보지 않는다). */
export function needsRide(id, b, today) {
  const status = (value) => String(value || '').trim().toLowerCase();
  return status(b.status) === 'confirmed' // 손으로 넣은 예약은 소문자로 저장된다
    && !isCancelledByAdmin(b)
    && status(b.adminStatus) !== 'completed'
    && String(b.tourDate || '').slice(0, 10) >= today
    && !isKnownTestBooking(id, b)
    && !isAdminBypassBooking({ id, ...b })
    && !isNoRideBooking(b);
}

/**
 * 오늘(KST)부터 days 일 뒤까지 떠나는데 가기로 한 기사가 없는 예약. 날짜순.
 * tourDate 한 칸으로만 묻는다. 다른 조건을 where 에 더하면 복합 색인이 필요해지고, 없으면 조회 전체가 실패한다.
 * 조회 실패는 그대로 던진다 — 부르는 쪽이 "확인 못 함" 으로 알린다.
 */
export async function fetchUnassignedBookings(db, days = 3) {
  const nowMs = Date.now();
  const today = todayKSTISO();
  const until = addDaysISO(today, days);
  const snap = await db.collection('bookings')
    .where('tourDate', '>=', today)
    .where('tourDate', '<=', until)
    .get();

  const found = [];
  snap.forEach((doc) => {
    const b = doc.data();
    if (!needsRide(doc.id, b, today) || !isUnassigned(b, nowMs)) return;
    const tourDate = String(b.tourDate).slice(0, 10);
    const { state } = dispatchState(b, nowMs);
    found.push({
      id: doc.id,
      bookingRef: b.bookingRef || doc.id,
      customerName: bookingGuestName(b) || '-', // 2026-12-11 결정 d: 폼(여권) 이름 먼저(달력·배차표와 같게)
      productType: b.productType || b.product || '-',
      tourDate,
      paxCount: b.paxCount || '-',
      pickupLocation: b.pickupLocation || '-',
      dDiff: diffDaysISO(tourDate, today), // 0=오늘, 1=내일, 3=D-3
      state,
      dispatchNote: state === 'none' ? '' : dispatchLine(b, nowMs), // 보냈는데 안 정해진 까닭(답 없음·거절)
    });
  });
  found.sort((x, y) => x.tourDate.localeCompare(y.tourDate));

  return { found, today, until };
}

/** 확인하지 못했다는 한 줄. 어느 예약인지는 알 수 없으므로 날짜로 말한다. */
function checkFailedText() {
  const today = todayKSTISO();
  const day = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
  return '⚠️ <b>기사님이 안 정해진 예약이 있는지 확인하지 못했어요.</b> 없다는 뜻이 아니에요. '
    + `${day(today)}부터 ${day(addDaysISO(today, 3))}까지 떠나는 예약을 관리자 <a href="https://cocotripkr.com/admin/calendar">예약 캘린더</a>에서 직접 봐 주시고, 이 알림을 클로드에게 보내 고쳐 달라고 해 주세요.`;
}

/** 확인 자체가 실패했을 때의 끝. 실행 한 번에 여기를 한 번만 지난다. */
async function checkFailed(err, { statusCode, code, dryRun }) {
  console.error('[dispatch-reminder] 확인 실패:', err.message);
  try { await captureError(err, { route: 'cron/dispatch-reminder' }); } catch { /* 기록 실패가 알림을 막지 않게 */ }
  let notified = false;
  if (!dryRun) {
    // 'dispatch' 로 보내면 운영 앱에 "기사 미배정" 푸시가 뜬다(owner-alerts.js). 아직 모르는 일이라 'todo' 로 보낸다.
    const sent = await notifyOperator('todo', checkFailedText(), { skipPrefix: true }).catch((e) => ({ ok: false, error: e.message }));
    notified = sent.ok === true;
    if (!sent.ok && !isNotificationSuppressed(sent)) console.error('[dispatch-reminder] 확인 실패 알림도 못 보냄:', sent.error);
  }
  return { statusCode, body: { ok: false, code, error: err.message, notified } };
}

/**
 * 메시지 빌드 — D-1/D-2/D-3 그룹화. PR-G spec 메시지 포맷 따름.
 */
function buildMessage(found) {
  if (found.length === 0) return null;

  // D-0 (오늘 출발) 도 포함 — 출발일까지도 미배차면 매우 위급
  const groups = { 0: [], 1: [], 2: [], 3: [] };
  found.forEach((b) => {
    if (b.dDiff >= 0 && b.dDiff <= 3) groups[b.dDiff].push(b);
  });

  const lines = [`🚨 배차 미입력 ${found.length}건`, ''];
  const labels = {
    0: '🔴 D-0 (오늘 출발 — 매우 위급)',
    1: '🔴 D-1 (내일 출발)',
    2: '🟠 D-2',
    3: '🟡 D-3',
  };

  for (const day of [0, 1, 2, 3]) {
    if (groups[day].length === 0) continue;
    lines.push(`${labels[day]}: ${groups[day].length}건`);
    for (const b of groups[day]) {
      // 상품 이름도 손으로 넣은 예약이면 자유 글이다(캘린더 예약 추가).
      // 이름 = 어드민 빠른 예약 customerName 일 수 있다(결제 때 걸러지지 않음) → escape. 봇 미배정 목록과 같게.
      lines.push(` - <code>${b.bookingRef}</code> ${escapeTelegram(b.customerName)} ${escapeTelegram(b.productType)} (${b.paxCount}명)${b.dispatchNote ? ` · ${escapeTelegram(b.dispatchNote)}` : ''}`);
    }
    lines.push('');
  }

  lines.push('/admin/calendar 에서 배차 입력하세요.');
  return lines.join('\n');
}

// ── 메인 ─────────────────────────────────────────────────────────────
const dispatchReminderTask = async (dryRun = false) => {
  console.log('[dispatch-reminder] 시작 (dryRun=' + dryRun + ')');

  const db = initAdminDb('cron/dispatch-reminder');
  if (!db) return checkFailed(new Error('Firestore unavailable — FIREBASE_* env 확인'), { statusCode: 503, code: 'DB_UNAVAILABLE', dryRun });

  let found;
  try {
    // 방금 보내서 답을 기다리는 10분은 재촉하지 않는다(운영센터와 같다). 답이 없으면 dispatch-sweep 이 만료를 알린다.
    found = (await fetchUnassignedBookings(db)).found.filter((b) => b.state !== 'waiting');
  } catch (err) {
    return checkFailed(err, { statusCode: 500, code: 'QUERY_FAILED', dryRun });
  }

  try {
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
