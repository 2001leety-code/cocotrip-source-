/**
 * 운영 앱(CocoTrip Control)과 겹치는 텔레그램 알림 맡아 두기 (2026-12-26, 운영자: "겹치는 것만 끄기").
 *
 * 앱이 알리는 일은 텔레그램을 바로 보내지 않고, 그 글을 잠가서 owner_held_telegrams 에 둔다.
 *   - 무슨 일인지 실은 알림을 **폰이 띄웠다고 답했으면** → 그 글을 지운다. 구글이 받은 것만으로는 안 지운다: 폰이 꺼져 있어도 구글은 받는다.
 *   - 앱이 실패했거나, 정한 시간(HELD_DUE_MS) 안에 폰이 답하지 않으면 → owner-telegram-fallback 이 그 글 그대로 텔레그램으로 보낸다.
 * 맡기는 것은 앱이 지금 살아 있을 때뿐이다(ownerAppReady). 하나라도 확인되지 않거나 2초 안에 못 정하면 텔레그램이 바로 간다.
 * 둘 다 갈 수는 있어도 둘 다 안 가는 일은 없게 만든다.
 *
 * 맡아 둔 글에는 손님 정보가 있을 수 있다(새 예약·견적 문의). 서버 열쇠로 잠가 두고 보통 15분 안에 지운다. 텔레그램까지 멈춰 있어도 22시간이 되면(HELD_KEEP_MS) 보내지 않고 지운다. 하루를 넘기지 않는다.
 */
import { randomUUID } from 'node:crypto';
import { logger } from './log.js';
import { openOwnerText, ownerRefSecret, sealOwnerText } from './owner-alert-ref.js';
import { OWNER_ALERT_COLLECTION } from './owner-alerts.js';
import { OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION } from './owner-notification-delivery.js';
import { eventFromSource, readOwnerNotificationConfig } from './owner-notification-policy.js';
import { ownerControlRef, ownerNativeRef, readOwnerDevice, validOwnerNativeRecord } from './owner-native-push.js';

export const OWNER_HELD_COLLECTION = 'owner_held_telegrams';
const DECIDE_MS = 2000;
/** 앱 점검은 5분마다 돈다. 한 번 거르고 다시 해 볼 틈까지 기다린 뒤 텔레그램으로 보낸다. */
export const HELD_DUE_MS = 12 * 60_000;
/** 점검이 이보다 오래 안 돌았으면 앱에 맡기지 않는다. */
const READY_MS = 12 * 60_000;
/** 이 알림보다 먼저 울린 것은 다른 일이다. 예약을 저장하고 알림까지 걸리는 시간만큼만 봐준다. */
const EARLIER_MS = 10 * 60_000;
/**
 * 이때부터는 보내지 않고 지운다. 약속은 하루(24시간)다. 지우는 일은 5분마다(settleHeldTelegrams), 그 일이 멈추면 한 시간마다
 * (owner-alert-retention-sweep) 도니, 맡긴 시각이 그 사이 어디여도 하루 안에 지워지게 두 시간을 남긴다.
 */
export const HELD_KEEP_MS = 22 * 3_600_000;
const LEASE_MS = 90_000;
/** 갔는지 모르는 글을 다시 보내기까지. 그때마다 두 배로, 한 시간까지 늘려 겹치는 글을 줄인다. 통신이 돌아오면 늦어도 한 시간 안에 간다. 5분 점검과 어긋나지 않게 조금 짧다. */
const UNKNOWN_WAIT_MS = 4.5 * 60_000;
const UNKNOWN_WAIT_MAX_MS = 59 * 60_000;
const PART_MAX = 4000;
const PREFIX = '📵 <b>폰에 앱 알림이 뜬 것을 확인하지 못해 텔레그램으로 보내요</b>\n\n';
const UNREADABLE = `${PREFIX}알림 글을 읽지 못했어요. 운영센터에서 새 예약과 결제를 확인해 주세요. 읽을 수 있게 되면 원래 글도 보내요.`;

/**
 * 앱이 지금 알림을 받고 있는가: Control 앱이 직접 받고(띄웠다고 답하는 것은 앱뿐이다. 크롬 알림은 답이 없다), 점검이 막 돌았고,
 * 마지막 알림이 실패하지 않았고, 그 원천을 읽고 있다.
 */
export async function ownerAppReady(services, config, source, now) {
  const [device, snap, native] = await Promise.all([readOwnerDevice(services, config), ownerControlRef(services.db).get(), ownerNativeRef(services.db).get()]);
  const control = snap.data();
  const app = native.exists ? native.data() : null;
  return Boolean(device && !device.nobody && validOwnerNativeRecord(app, config) && app.status === 'on' && control?.version === 1 && control.scope === config.scope && control.deviceHash === device.deviceHash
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
    version: 1, eventKey: event.eventKey, urgent: source === OWNER_ALERT_COLLECTION, heldAtMs: now(), leaseUntilMs: 0, sealed,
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

/** 'covered' 폰이 띄웠다 · 'failed' 앱이 못 알렸다 · 'waiting' 아직 */
async function appResult(db, row) {
  const snap = await db.collection(row.urgent ? OWNER_URGENT_EVENT_COLLECTION : OWNER_EVENT_COLLECTION).where('eventKey', '==', row.eventKey).limit(10).get();
  const events = snap.docs.map((doc) => doc.data()).filter((event) => event.queuedAtMs >= row.heldAtMs - EARLIER_MS);
  if (events.some((event) => event.view && Number.isSafeInteger(event.shownAtMs))) return 'covered';
  // 고정 문구로만 알린 것(view 없음)은 무슨 일인지 모른다 → 텔레그램 글이 필요하다.
  if (events.some((event) => (event.status === 'accepted' && !event.view) || ['unknown', 'manual_required'].includes(event.status))) return 'failed';
  return 'waiting';
}

/** 텔레그램 한 통에 들어가게 줄 끝에서 나눈다. 다시 나눠도 같은 조각이 나와야 이어 보낼 수 있다. */
export function telegramParts(text) {
  const parts = [];
  let rest = text;
  while (rest.length > PART_MAX) {
    const line = rest.lastIndexOf('\n', PART_MAX);
    let cut = line > PART_MAX / 2 ? line : PART_MAX;
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--; // 그림 글자를 반으로 자르지 않는다
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return [...parts, rest];
}

/**
 * 맡아 둔 글을 정리한다. 폰이 띄웠으면 지우고, 아니면 텔레그램으로 보낸다. 한 건의 고장이 다른 건을 막지 않는다.
 * @param {{ db: object, send: (via: string, text: string) => Promise<any>, secret: string, now?: () => number, budgetMs?: number }} deps
 */
export async function settleHeldTelegrams({ db, send, secret, now = Date.now, budgetMs = 40_000 }) {
  const started = now();
  const result = { ok: true, code: 'CHECKED', covered: 0, sent: 0, waiting: 0, retry: 0, dropped: 0 };
  const rows = await db.collection(OWNER_HELD_COLLECTION).orderBy('heldAtMs', 'asc').limit(200).get();
  for (const doc of rows.docs) {
    if (now() - started >= budgetMs) { result.code = 'MORE_NEXT_TIME'; break; }
    try { result[await settleOne(doc)]++; } catch { result.ok = false; result.code = 'STORE_UNAVAILABLE'; }
  }
  if (result.dropped) {
    result.ok = false; result.code = 'ALERT_DROPPED';
    logger.error('[owner-telegram-fallback] an alert reached neither the app nor Telegram for certain');
  }
  return result;

  async function settleOne(doc) {
    const row = doc.data();
    let verdict = 'waiting';
    // 장부를 못 읽으면 기다렸다가, 정한 시간이 지나면 텔레그램으로 보낸다. 이미 앞부분을 보낸 글은 끝까지 보낸다.
    try { if (!row.partsSent) verdict = await appResult(db, row); } catch { result.ok = false; result.code = 'LEDGER_UNAVAILABLE'; }
    if (verdict === 'covered') { await doc.ref.delete(); return 'covered'; }
    const age = now() - row.heldAtMs;
    // 기한이 된 글은 보내지 않고 지운다: 손님 정보를 하루 넘게 두지 않고, 어제 일을 새 일처럼 울리지 않는다.
    if (age >= HELD_KEEP_MS) { await doc.ref.delete(); return 'dropped'; }
    if ((verdict !== 'failed' && age < HELD_DUE_MS) || row.nextTryAtMs > now()) return 'waiting';

    const message = openHeld(row, secret);
    if (!message && row.noticed) return 'retry'; // 열쇠가 돌아오면 원래 글이 간다
    const claimed = await db.runTransaction(async (tx) => {
      const current = (await tx.get(doc.ref)).data();
      if (!current || current.leaseUntilMs > now() || current.nextTryAtMs > now()) return null;
      tx.update(doc.ref, { leaseUntilMs: now() + LEASE_MS });
      return current;
    });
    if (!claimed) return 'waiting';

    if (!message) {
      const sent = await sendPart(send, 'main', UNREADABLE) === 'sent';
      await doc.ref.update({ leaseUntilMs: 0, ...(sent ? { noticed: true } : {}) });
      return 'retry';
    }
    const parts = telegramParts(`${PREFIX}${message.text}`);
    for (let i = claimed.partsSent || 0; i < parts.length; i++) {
      if (now() - row.heldAtMs >= HELD_KEEP_MS) { await doc.ref.delete(); return 'dropped'; } // 보내는 사이에 기한이 됐다
      const delivery = await sendPart(send, message.via, parts[i]);
      if (delivery !== 'sent') {
        // rejected·skipped = 가지 않았다 → 다음 점검 때 다시. unknown = 갔을 수도 있다 → 점점 띄엄띄엄 다시(겹치는 쪽이 안 가는 쪽보다 낫다).
        const unknowns = (claimed.unknowns || 0) + 1;
        await doc.ref.update({ leaseUntilMs: 0, partsSent: i, ...(delivery === 'unknown' ? { unknowns, nextTryAtMs: now() + Math.min(UNKNOWN_WAIT_MS * 2 ** (unknowns - 1), UNKNOWN_WAIT_MAX_MS) } : {}) });
        return 'retry';
      }
      if (i + 1 < parts.length) await doc.ref.update({ partsSent: i + 1, leaseUntilMs: now() + LEASE_MS });
    }
    await doc.ref.delete();
    return 'sent';
  }
}

function openHeld(row, secret) {
  try {
    const message = JSON.parse(openOwnerText(row.sealed, secret));
    return typeof message?.via === 'string' && typeof message.text === 'string' ? message : null;
  } catch { return null; }
}

async function sendPart(send, via, text) {
  try {
    const sent = await send(via, text);
    return sent?.delivery || (sent?.ok ? 'sent' : 'unknown');
  } catch { return 'unknown'; }
}

/** 보관 기간 지키기(owner-alert-retention-sweep): 위의 일이 멈춰 있어도 기한(HELD_KEEP_MS)이 된 글은 지운다. */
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
