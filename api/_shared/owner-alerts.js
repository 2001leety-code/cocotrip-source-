/**
 * 급한 일을 운영 앱(CocoTrip Control) 푸시로도 알리기 위한 기록 한 줄.
 *
 * 텔레그램 발송과 나란히 owner_alerts 에 { kind, createdAtMs, note? } 를 남긴다. 같은 일은 하루(한국 시간)에 한 줄이다.
 * owner-notification-sweep 이 5분마다 읽어 푸시를 보낸다. note = 무슨 일인지 알려 줄 짧은 쪽지(owner-alert-view.js ownerAlertNote).
 *
 * 규칙
 *   - 손님 이름·연락처·주소·손님이 쓴 글·결제번호는 저장하지 않는다. note 는 디스코드 사본과 같은 문(discordSafeText)을 지난
 *     우리 문장·상품·날짜·금액뿐이고(예약번호는 잠근 값으로만, owner-alert-ref.js), 기록은 정해 둔 보관 기간(OWNER_NOTIFICATION_RETENTION_DAYS) 뒤에 지운다. 같은 일인지 가리는 값(once)은 해시로만 문서 이름에 쓴다.
 *   - 보증금 입금(deposit_paid): 잠근 견적 번호만 남긴다. 푸시는 구글(FCM)을 지나므로 금액, 날짜, 인원까지만 싣고,
 *     누가 냈는지는 알림을 눌러 여는 견적 화면이 보여 준다(owner-alert-view.js depositView).
 *   - 절대 throw 하지 않고 2초를 넘기지 않는다 — 결제·취소·텔레그램 흐름을 막으면 안 된다.
 *   - 운영 배포 + OWNER_EVENT_PUSH_ENABLED=true 일 때만 쓴다.
 *   - 2026-12-26 운영자 "겹치는 것만 끄기": 앱이 새로 울리고 무슨 일인지까지 말할 수 있는 알림은 텔레그램을 보내는 대신 맡겨 둔다(owner-app-first.js).
 */
import { createHash } from 'node:crypto';
import { logger } from './log.js';
import { handToWaitUntil, keepAlive } from './after-response.js';
import { ownerAlertNote, sealOwnerNote } from './owner-alert-view.js';
import { ownerRefSecret } from './owner-alert-ref.js';
import { PAYMENT_ALERT_NEEDS_FULL_TEXT, PAYMENT_ALERT_ONLY_RECORDS } from './payment-alert-text.js';

export const OWNER_ALERT_COLLECTION = 'owner_alerts';
export const OWNER_ALERT_KINDS = Object.freeze(['cancellation', 'refund', 'payment_issue', 'booking_change', 'driver_unassigned', 'deposit_paid', 'quote_ready']);
const WRITE_TIMEOUT_MS = 2000;
/** 이보다 오래된 급한 일은 폰을 울리지 않는다 — 밀렸다가 풀렸을 때 지난 환불이 오늘 일처럼 뜨지 않게. 텔레그램은 이미 갔다. */
export const OWNER_ALERT_FRESH_MS = 86_400_000;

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
  'refund-outcome-unknown(?:-|$)', 'refund-pending-observed(?:-|$)', 'booking-confirm-downstream-throw$', 'booking-confirm-dispatch-unknown$',
  'ai-planner-itinerary-missing$', 'payment-error-', 'payment-settle-',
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

/**
 * 묶음 알림(telegram-throttle.js)의 같은 일 가리기. key 에 예약이 없는 알림(환불 대기 등)은 context 의 예약으로 손님을 가른다 —
 * 텔레그램은 5분 안의 다른 손님을 한 통으로 묶지만 앱은 손님마다 한 번씩 알린다.
 */
export function ownerAlertOnce(key, context) {
  const source = context && typeof context === 'object' ? context : {};
  return [key, ...['bookingID', 'bookingId', 'bookingRef', 'orderID', 'orderId'].map((name) => String(source[name] || ''))];
}

/** 문서 이름 = 종류 + 같은 일 + 한국 날짜의 해시. 원래 값은 남지 않는다. */
function onceId(kind, once, atMs) {
  const day = new Date(atMs + 9 * 3_600_000).toISOString().slice(0, 10);
  return createHash('sha256').update(JSON.stringify(['owner-alert-v1', kind, once, day])).digest('hex');
}

/** @returns {Promise<boolean>} 기록했으면(오늘 이미 있으면 포함) true. 실패해도 throw 하지 않는다. */
export async function recordOwnerAlert(kind, options = {}) {
  return Boolean(await startOwnerAlert(kind, options));
}

/**
 * 앱 기록 한 줄을 남기고 { source, id, says } 를 돌려준다. says = 새 줄이고(앱이 이번에 울린다) 무슨 일인지도 앱이 말할 수 있다. 기록하지 못했으면 null.
 * 한 가지 일을 텔레그램 두 통으로 보내는 곳(cancelBooking.js)은 이것을 한 번 부르고 두 통에 { app } 으로 함께 넘긴다.
 */
export function startOwnerAlert(kind, options = {}) {
  const recorded = writeOwnerAlert(kind, options);
  if (kind && ownerAlertsEnabled(options.env || process.env)) handToWaitUntil(recorded); // 응답을 이미 보낸 뒤에도 기록을 마치게
  return recorded;
}

/**
 * 이 일은 앱 알림만 보고도 다 알 수 있는가. 아니면 텔레그램도 보낸다.
 * 기사 미배정(여러 예약의 목록)·예약 변경(무엇이 바뀌었는지, 시트 손보기)·하나뿐인 기록은 늘 텔레그램에도 남긴다.
 */
function appSaysAll(kind, note, text) {
  if (!note || PAYMENT_ALERT_NEEDS_FULL_TEXT.test(text)) return false;
  if (kind === 'deposit_paid' || kind === 'quote_ready') return Boolean(note.ref);
  if (kind === 'payment_issue') return Boolean(note.what && note.detail) && !PAYMENT_ALERT_ONLY_RECORDS.has(note.what);
  return (kind === 'cancellation' || kind === 'refund') && Boolean(note.ref || note.mood) && Boolean(note.money || note.what);
}

async function writeOwnerAlert(kind, { env = process.env, loadDb = defaultLoadDb, now = Date.now, once = null, text = '', ref = '' } = {}) {
  if (!kind || !ownerAlertsEnabled(env)) return null;
  if (!OWNER_ALERT_KINDS.includes(kind)) {
    logger.warn('[owner-alerts] unknown kind');
    return null;
  }
  let timer;
  try {
    const write = (async () => {
      const db = await loadDb();
      if (!db) return null;
      const read = ref ? { ref } : ownerAlertNote(text); // ref = 부른 쪽이 아는 번호(견적). 글에서 읽지 않는다
      const note = sealOwnerNote(read, ownerRefSecret(env)); // 못 읽으면 null — 예전 고정 문구로 간다
      const says = appSaysAll(kind, read, text);
      const row = { kind, createdAtMs: now(), ...(note ? { note } : {}) };
      if (!once) {
        const added = await db.collection(OWNER_ALERT_COLLECTION).add(row);
        return { source: OWNER_ALERT_COLLECTION, id: added?.id, says };
      }
      const id = onceId(kind, once, row.createdAtMs);
      try {
        await db.collection(OWNER_ALERT_COLLECTION).doc(id).create(row);
        return { source: OWNER_ALERT_COLLECTION, id, says };
      } catch (error) {
        if (error?.code !== 6) throw error; // 6 = ALREADY_EXISTS: 오늘 이미 알린 일 → 앱은 다시 울리지 않는다
        return { source: OWNER_ALERT_COLLECTION, id, says: false };
      }
    })();
    const saved = await Promise.race([
      write.catch(() => null),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), WRITE_TIMEOUT_MS); }),
    ]);
    if (!saved) logger.warn('[owner-alerts] write failed or timed out');
    return saved;
  } catch {
    logger.warn('[owner-alerts] write failed');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 텔레그램 발송과 앱 기록을 함께 시작하고, 발송 결과를 그대로 돌려준다.
 * 운영자 알림(notify·notifyOperator·throttledTelegramAlert)이 모두 지나는 곳이라 여기서 통째로 Vercel 에 맡긴다 —
 * 부른 쪽이 기다리지 않고 답을 보내도 알림이 중간에 끊기지 않는다 (2026-12-25).
 */
export function withOwnerAlert(kind, send, options = {}) {
  return keepAlive(sendWithOwnerAlert(kind, send, options));
}

async function sendWithOwnerAlert(kind, send, options) {
  const recorded = startOwnerAlert(kind, options);
  try {
    return await send(recorded); // recorded = 앱 기록(또는 null)의 약속. 맡길지 정하는 곳(heldForApp)만 기다린다
  } finally {
    await recorded;
  }
}

/** 텔레그램 대신 앱이 알리기로 하고 맡겨 둔 알림의 결과. 부른 쪽에는 "보냈다"와 같다. */
export const HELD_RECEIPT = Object.freeze({ ok: true, delivery: 'sent', held: true });

/**
 * 텔레그램을 보내지 않고 앱에 맡겨도 되면 맡기고 true. 앱이 끝내 못 알리면 owner-telegram-fallback 이 이 글을 텔레그램으로 보낸다.
 * 하나라도 확인되지 않으면 false → 텔레그램이 예전처럼 바로 간다. 절대 throw 하지 않는다.
 * @param {object|Promise<object|null>|null|undefined} app { source, id, data?, says? } — 앱이 읽는 원천의 어느 줄인가
 * @param {{ via: string, text: string }} message via = 어느 봇(notify 채널 이름, 'main', 'charter')
 */
export async function heldForApp(app, message, env = process.env) {
  if (!app || !ownerAlertsEnabled(env)) return false;
  try {
    const target = await app;
    if (!target || !target.id || target.says === false) return false;
    const { holdTelegram } = await import('./owner-app-first.js');
    return await holdTelegram(target, message, { env });
  } catch {
    logger.warn('[owner-alerts] hold failed');
    return false;
  }
}
