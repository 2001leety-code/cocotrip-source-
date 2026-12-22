/**
 * 급한 일을 운영 앱(CocoTrip Control) 푸시로도 알리기 위한 기록 한 줄.
 *
 * 텔레그램 발송과 나란히 owner_alerts 에 { kind, createdAtMs } 만 남긴다.
 * owner-notification-sweep 이 5분마다 읽어 고정 문구로 푸시를 보낸다.
 *
 * 규칙
 *   - 손님 이름·연락처·예약번호·결제번호·금액·본문은 받지도 저장하지도 않는다 (인자는 종류 하나뿐).
 *   - 절대 throw 하지 않고 2초를 넘기지 않는다 — 결제·취소·텔레그램 흐름을 막으면 안 된다.
 *   - 운영 배포 + OWNER_EVENT_PUSH_ENABLED=true 일 때만 쓴다.
 */
import { logger } from './log.js';

export const OWNER_ALERT_COLLECTION = 'owner_alerts';
export const OWNER_ALERT_KINDS = Object.freeze(['cancellation', 'refund', 'payment_issue', 'booking_change', 'driver_unassigned']);
const WRITE_TIMEOUT_MS = 2000;

/** operator-alerts.js 분류 → 앱 알림 종류. 여기 없는 분류(todo 등)는 앱으로 보내지 않는다. */
const CATEGORY_KIND = Object.freeze({
  refund: 'refund',
  'coupon-race': 'payment_issue',
  'coupon-warning': 'payment_issue',
  dispatch: 'driver_unassigned',
});

/** telegram-throttle.js 의 key 앞부분. 결제·환불·좌석 문제만 허용하고 AI 일정·PDF 오류 등은 뺀다. */
const PAYMENT_ISSUE_KEY = new RegExp(`^(?:${[
  'single-', 'cart-', 'bookings-doc-write-fail-', 'slot-confirm-', 'slot-release-', 'promo-stage-',
  'booking-stopped-at-release-', 'booking-amount-nan$', 'booking-processor-fail:', 'held-retry-orphan-',
  'refund-outcome-unknown$', 'refund-pending-observed$', 'booking-confirm-downstream-throw$',
].join('|')})`);

export function ownerAlertKindForCategory(category) {
  return Object.hasOwn(CATEGORY_KIND, category) ? CATEGORY_KIND[category] : null;
}

export function ownerAlertKindForKey(key) {
  return typeof key === 'string' && PAYMENT_ISSUE_KEY.test(key) ? 'payment_issue' : null;
}

/**
 * notify() 용. 호출한 쪽이 options.ownerAlert 로 정했으면 그대로(false/null = 보내지 않음),
 * 아니면 admin 채널만 결제 문제로 본다 (직접 부르는 곳은 PayPal 웹훅·확인메일·환불 뒤처리뿐).
 */
export function ownerAlertKindForNotify(channel, options = {}) {
  if (options.chatId) return null; // 테스트 채팅방으로 가는 알림
  if (Object.hasOwn(options, 'ownerAlert')) return options.ownerAlert || null;
  return channel === 'admin' ? 'payment_issue' : null;
}

export function ownerAlertsEnabled(env = process.env) {
  return env.OWNER_EVENT_PUSH_ENABLED === 'true' && env.VERCEL_ENV === 'production';
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./firebase-admin.js');
  return initAdminDb('owner-alerts');
}

/** @returns {Promise<boolean>} 기록했으면 true. 실패해도 throw 하지 않는다. */
export async function recordOwnerAlert(kind, { env = process.env, loadDb = defaultLoadDb, now = Date.now } = {}) {
  if (!kind || !ownerAlertsEnabled(env)) return false;
  if (!OWNER_ALERT_KINDS.includes(kind)) {
    logger.warn('[owner-alerts] unknown kind');
    return false;
  }
  let timer;
  try {
    const write = (async () => {
      const db = await loadDb();
      if (!db) return false;
      await db.collection(OWNER_ALERT_COLLECTION).add({ kind, createdAtMs: now() });
      return true;
    })();
    const saved = await Promise.race([
      write.catch(() => false),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), WRITE_TIMEOUT_MS); }),
    ]);
    if (!saved) logger.warn('[owner-alerts] write failed or timed out');
    return saved;
  } catch {
    logger.warn('[owner-alerts] write failed');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 텔레그램 발송과 앱 기록을 함께 시작하고, 발송 결과를 그대로 돌려준다. */
export async function withOwnerAlert(kind, send) {
  const recorded = recordOwnerAlert(kind);
  try {
    return await send();
  } finally {
    await recorded;
  }
}
