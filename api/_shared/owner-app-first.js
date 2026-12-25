/**
 * 운영 앱(CocoTrip Control)과 겹치는 텔레그램 알림 맡아 두기 (2026-12-26, 운영자: "겹치는 것만 끄기").
 *
 * 앱이 알리는 일은 텔레그램을 바로 보내지 않고, 그 글을 잠가서 owner_held_telegrams 에 둔다.
 *   - 앱이 구글에 알림을 넘겼고 무슨 일인지도 실었으면 → 몇 분 뒤 그 글을 지운다.
 *   - 앱이 실패했거나, 정한 시간(DUE_MS) 안에 못 알렸으면 → owner-telegram-fallback 이 그 글 그대로 텔레그램으로 보낸다.
 * 맡기는 것은 앱이 지금 살아 있을 때뿐이다(ownerAppReady). 하나라도 확인되지 않거나 2초 안에 못 정하면 텔레그램이 바로 간다.
 * 둘 다 갈 수는 있어도 둘 다 안 가는 일은 없게 만든다.
 *
 * 맡아 둔 글에는 손님 정보가 있을 수 있다(새 예약·견적 문의). 서버 열쇠로 잠가 두고, 보통 15분 안에, 텔레그램까지 멈춰 있어도 하루 뒤에는 지운다.
 */
import { randomUUID } from 'node:crypto';
import { logger } from './log.js';
import { openOwnerText, ownerRefSecret, sealOwnerText } from './owner-alert-ref.js';
import { OWNER_ALERT_COLLECTION } from './owner-alerts.js';
import { OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION } from './owner-notification-delivery.js';
import { eventFromSource, readOwnerNotificationConfig } from './owner-notification-policy.js';
import { ownerControlRef, readOwnerDevice } from './owner-native-push.js';

export const OWNER_HELD_COLLECTION = 'owner_held_telegrams';
const DECIDE_MS = 2000;
/** 앱 점검은 5분마다 돈다. 한 번 거르고 다시 해 볼 틈까지 기다린 뒤 텔레그램으로 보낸다. */
export const HELD_DUE_MS = 12 * 60_000;
/** 점검이 이보다 오래 안 돌았으면 앱에 맡기지 않는다. */
const READY_MS = 12 * 60_000;
/** 이 알림보다 먼저 울린 것은 다른 일이다. 예약을 저장하고 알림까지 걸리는 시간만큼만 봐준다. */
const EARLIER_MS = 10 * 60_000;
export const HELD_KEEP_MS = 86_400_000;
const LEASE_MS = 90_000;
const UNKNOWN_TRIES = 3;
const PREFIX = '📵 <b>앱 알림이 안 가서 텔레그램으로 보내요</b>\n\n';

/** 앱이 지금 알림을 받고 있는가: 받을 폰이 있고, 점검이 막 돌았고, 마지막 알림이 실패하지 않았고, 그 원천을 읽고 있다. */
export async function ownerAppReady(services, config, source, now) {
  const [device, snap] = await Promise.all([readOwnerDevice(services, config), ownerControlRef(services.db).get()]);
  const control = snap.data();
  return Boolean(device && !device.nobody && control?.version === 1 && control.scope === config.scope && control.deviceHash === device.deviceHash
    && Number.isSafeInteger(control.deliveryCheckedAtMs) && now - control.deliveryCheckedAtMs <= READY_MS
    && !(control.deliveryFailures > 0) && !(control.sourceHealth?.[source]?.consecutiveFailures > 0));
}

async function defaultServices() {
  const [{ initAdminDb }, { getAuth }] = await Promise.all([import('./firebase-admin.js'), import('firebase-admin/auth')]);
  const db = initAdminDb('owner-app-first');
  return db ? { db, auth: getAuth() } : null;
}

async function hold({ source, id, data }, { via, text }, { env, loadServices, now }) {
  const config = readOwnerNotificationConfig(env);
  // 알림 글은 한국어로만 만든다(owner-alert-view.js). 다른 말로 켜 두면 앱에는 고정 문구만 뜬다.
  if (!config.enabled || config.language !== 'ko') return false;
  const event = eventFromSource(source, id, source === OWNER_ALERT_COLLECTION ? { kind: 'refund' } : data);
  if (!event) return false; // 시험 예약처럼 앱이 알리지 않는 것
  const sealed = sealOwnerText(JSON.stringify({ via, text }), ownerRefSecret(env));
  if (!sealed) return false;
  const services = await loadServices();
  if (!services || !await ownerAppReady(services, config, source, now())) return false;
  await services.db.collection(OWNER_HELD_COLLECTION).doc(randomUUID()).create({
    version: 1, eventKey: event.eventKey, urgent: source === OWNER_ALERT_COLLECTION, heldAtMs: now(), leaseUntilMs: 0, tries: 0, sealed,
  });
  return true;
}

/** 맡겼으면 true. 절대 throw 하지 않는다. 시간이 다 된 뒤에 맡겨졌으면 텔레그램이 이미 갔으니, 앱까지 실패할 때만 한 번 더 간다. */
export async function holdTelegram(target, message, { env = process.env, loadServices = defaultServices, now = Date.now, timeoutMs = DECIDE_MS } = {}) {
  let timer;
  try {
    return await Promise.race([
      hold(target, message, { env, loadServices, now }).catch(() => { logger.warn('[owner-app-first] hold failed'); return false; }),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

/** 'covered' 앱이 알렸다 · 'failed' 앱이 못 알렸다 · 'waiting' 아직 */
async function appResult(db, row) {
  const snap = await db.collection(row.urgent ? OWNER_URGENT_EVENT_COLLECTION : OWNER_EVENT_COLLECTION).where('eventKey', '==', row.eventKey).limit(10).get();
  const events = snap.docs.map((doc) => doc.data()).filter((event) => event.queuedAtMs >= row.heldAtMs - EARLIER_MS);
  if (events.some((event) => event.status === 'accepted' && event.view)) return 'covered';
  // 고정 문구로만 알린 것(view 없음)은 무슨 일인지 모른다 → 텔레그램 글이 필요하다.
  if (events.some((event) => ['accepted', 'unknown', 'manual_required'].includes(event.status))) return 'failed';
  return 'waiting';
}

/**
 * 맡아 둔 글을 정리한다. 앱이 알렸으면 지우고, 못 알렸으면 텔레그램으로 보낸다.
 * @param {{ db: object, send: (via: string, text: string) => Promise<any>, secret: string, now?: () => number, budgetMs?: number }} deps
 */
export async function settleHeldTelegrams({ db, send, secret, now = Date.now, budgetMs = 40_000 }) {
  const started = now();
  const result = { ok: true, code: 'CHECKED', covered: 0, sent: 0, waiting: 0, retry: 0, dropped: 0 };
  const rows = await db.collection(OWNER_HELD_COLLECTION).orderBy('heldAtMs', 'asc').limit(50).get();
  for (const doc of rows.docs) {
    if (now() - started >= budgetMs) { result.code = 'MORE_NEXT_TIME'; break; }
    const row = doc.data();
    const age = now() - row.heldAtMs;
    let verdict = 'waiting';
    // 장부를 못 읽으면 기다렸다가, 정한 시간이 지나면 텔레그램으로 보낸다.
    try { verdict = await appResult(db, row); } catch { result.ok = false; result.code = 'LEDGER_UNAVAILABLE'; }
    // 폰이 "못 띄웠다"고 답할 틈을 두려고, 앱이 알린 것도 정한 시간까지는 둔다.
    if (verdict !== 'failed' && age < HELD_DUE_MS) { result.waiting++; continue; }
    if (verdict === 'covered') { await doc.ref.delete(); result.covered++; continue; }

    const claimed = await db.runTransaction(async (tx) => {
      const current = (await tx.get(doc.ref)).data();
      if (!current || current.leaseUntilMs > now()) return null;
      tx.update(doc.ref, { leaseUntilMs: now() + LEASE_MS, tries: current.tries + 1 });
      return { ...current, tries: current.tries + 1 };
    });
    if (!claimed) continue;
    const delivery = await sendRow(claimed, send, secret);
    if (delivery === 'sent') { await doc.ref.delete(); result.sent++; continue; }
    // rejected·skipped = 가지 않았다 → 하루까지 다시. unknown = 갔을 수도 있다 → 몇 번만 다시(겹치는 쪽이 안 가는 쪽보다 낫다).
    if (age >= HELD_KEEP_MS || (delivery === 'unknown' && claimed.tries >= UNKNOWN_TRIES)) {
      await doc.ref.delete();
      result.dropped++; result.ok = false; result.code = 'ALERT_DROPPED';
      logger.error('[owner-telegram-fallback] an alert reached neither the app nor Telegram for certain');
      continue;
    }
    await doc.ref.update({ leaseUntilMs: 0 });
    result.retry++;
  }
  return result;
}

async function sendRow(row, send, secret) {
  let message;
  try { message = JSON.parse(openOwnerText(row.sealed, secret)); } catch { message = null; }
  const known = message && typeof message.via === 'string' && typeof message.text === 'string';
  try {
    const sent = await send(known ? message.via : 'main', known ? `${PREFIX}${message.text}` : `${PREFIX}알림 글을 읽지 못했어요. 운영센터에서 새 예약과 결제를 확인해 주세요.`);
    return sent?.delivery || (sent?.ok ? 'sent' : 'unknown');
  } catch { return 'unknown'; }
}

/** 보관 기간 지키기(owner-alert-retention-sweep): 위의 일이 멈춰 있어도 하루가 지난 맡아 둔 글은 지운다. */
export async function pruneHeldTelegrams(db, beforeMs, limit, shouldContinue = () => true) {
  const snap = await db.collection(OWNER_HELD_COLLECTION).where('heldAtMs', '<=', beforeMs).orderBy('heldAtMs', 'asc').limit(limit).get();
  let removed = 0;
  for (const doc of snap.docs) {
    if (!shouldContinue()) break;
    await db.runTransaction(async (tx) => { tx.delete(doc.ref); });
    removed++;
  }
  return removed;
}
