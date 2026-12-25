import { isPreviewSuppressed, pushSuppressedReceipt } from './preview-notification-policy.js';
import { randomUUID } from 'node:crypto';
import { openOwnerView, sealOwnerView } from './owner-alert-view.js';
import { isOwnerAdmin, ownerHash, ownerPayload, validateOwnerSubscription } from './owner-notification-policy.js';
import { logger } from './log.js';
import { OWNER_ALERT_COLLECTION, OWNER_ALERT_FRESH_MS, OWNER_ALERT_KINDS } from './owner-alerts.js';

export const OWNER_EVENT_COLLECTION = 'owner_notification_events';
/** Urgent kinds queue apart: they do not wait behind mail receipts, and a rolled-back deployment never meets a kind it cannot read. */
export const OWNER_URGENT_EVENT_COLLECTION = 'owner_alert_events';
export const ownerEventCollection = (kind) => OWNER_ALERT_KINDS.includes(kind) ? OWNER_URGENT_EVENT_COLLECTION : OWNER_EVENT_COLLECTION;
export const OWNER_CONTROL_COLLECTION = 'owner_notification_control';
export const OWNER_LEASE_MS = 120_000;
export const OWNER_ATTEMPT_LIMIT = 3;
const NEVER = Number.MAX_SAFE_INTEGER;
const RETRY_CODES = new Set([429, 500, 502, 503, 504]);
const REJECT_CODES = new Set([400, 401, 403, 404, 410, 413]);

/** No customer sender reuse: its legacy error logging includes the response body. */
export async function sendSingleOwnerPush(subscription, payload, config, { ttlSeconds = 86_400 } = {}) {
  if (isPreviewSuppressed('push')) return { ...pushSuppressedReceipt(), outcome: 'suppressed' };
  try {
    const { default: webpush } = await import('web-push');
    const response = await webpush.sendNotification(subscription, JSON.stringify(payload), {
      vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
      // 폰이 잠들었거나 잠깐 꺼져 있어도 하루 안에 켜지면 받는다 (300초였을 때는 그 사이 알림이 사라졌다).
      timeout: 5000, TTL: ttlSeconds, urgency: 'high',
    });
    return response?.statusCode >= 200 && response.statusCode < 300 ? { outcome: 'accepted' } : { outcome: 'unknown' };
  } catch (error) {
    const status = error?.statusCode;
    const knownStatus = RETRY_CODES.has(status) || REJECT_CODES.has(status);
    const outcome = RETRY_CODES.has(status) ? 'retryable' : REJECT_CODES.has(status) ? 'rejected' : 'unknown';
    // Fixed classifications only: never log the SDK error, body, headers or keys.
    logger.warn('[owner-push-delivery]', { phase: knownStatus ? 'PROVIDER' : 'UNKNOWN',
      outcome, status: knownStatus ? status : null });
    // A timeout/reset may be after provider acceptance. Never automatically retry it.
    // This browser registration has ended for good.
    return { outcome, ...(status === 404 || status === 410 ? { ended: true } : {}) };
  }
}

export async function readSelectedOwnerDevice({ db, auth }, config) {
  if (!isOwnerAdmin(await auth.getUser(config.uid), config)) return null;
  const snap = await db.collection('push_subscriptions').doc(config.subscriptionId).get();
  return snap.exists ? validateOwnerSubscription(snap.id, snap.data(), config) : null;
}

export function ownerEventId(event, config, device) {
  return ownerHash('delivery-v1', config.scope, device.deviceHash, event.eventKey);
}

/**
 * The current binding plus the phones handed over within the retention period (control.previousDevices). Ledger rows are
 * never copied or rewritten at a handover: an earlier binding still identifies what was already sent, and what is still waiting.
 */
function ownerBindings(config, device) {
  return [{ scope: config.scope, deviceHash: device.deviceHash }, ...(device.previous || [])];
}
export function ownerEventIds(event, config, device) {
  return [...new Set(ownerBindings(config, device).map((binding) => ownerEventId(event, binding, binding)))];
}

/** Call only inside the transaction that advances the encrypted source cursor. */
export function newOwnerEvent(event, config, device, now) {
  const view = sealOwnerView(event.view, config.cursorSecret);
  return {
    version: 1, kind: event.kind, eventKey: event.eventKey, scope: config.scope, deviceHash: device.deviceHash,
    queuedAtMs: now, expiresAtMs: now + config.retentionDays * 86_400_000,
    status: 'pending', attempts: 0, nextAttemptAtMs: now, leaseUntilMs: 0,
    outcomeCode: 'PENDING',
    ...(Number.isSafeInteger(event.occurredAtMs) ? { occurredAtMs: event.occurredAtMs } : {}),
    // What the alert is about, without guest details (owner-alert-view.js); booking and inquiry numbers are sealed. Removed with the row after the retention period.
    ...(view ? { view } : {}),
  };
}

/** Time left before an urgent alert is a day old, counted from when it happened and not from when it was queued. Other kinds: null. */
function urgentTimeLeftMs(row, at) {
  if (!OWNER_ALERT_KINDS.includes(row.kind)) return null;
  return (Number.isSafeInteger(row.occurredAtMs) ? row.occurredAtMs : row.queuedAtMs) + OWNER_ALERT_FRESH_MS - at;
}

function validStoredEvent(row, id, config, device) {
  return row && row.version === 1
    && ownerBindings(config, device).some((binding) => row.scope === binding.scope && row.deviceHash === binding.deviceHash)
    && ownerPayload(row.kind, row.eventKey, config.language)
    && id === ownerEventId(row, row, row)
    && Number.isInteger(row.attempts) && row.attempts >= 0 && row.attempts <= OWNER_ATTEMPT_LIMIT
    && Number.isSafeInteger(row.expiresAtMs) && Number.isSafeInteger(row.nextAttemptAtMs);
}

/** The phone said that it could not show this alert: due again now, to whoever receives alerts then. */
export function heldEventPatch(row, now) {
  return { status: 'retryable', nextAttemptAtMs: now, leaseUntilMs: 0, outcomeCode: 'HELD_BY_PHONE', heldWhileSending: false,
    attempts: Math.min(row.attempts, OWNER_ATTEMPT_LIMIT - 1) };
}

/** Each event targets exactly one pinned subscription fingerprint. */
export async function deliverOwnerEvent(services, config, device, id, {
  now = Date.now, send = sendSingleOwnerPush, token = randomUUID(), timeoutMs = 6500, collection = OWNER_EVENT_COLLECTION,
  readDevice = readSelectedOwnerDevice,
} = {}) {
  if (isPreviewSuppressed('push')) return { ...pushSuppressedReceipt(), code: 'PREVIEW_SUPPRESSED' };
  const { db } = services;
  const ref = db.collection(collection).doc(id);
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const row = snap.exists ? snap.data() : null;
    const at = now();
    if (!validStoredEvent(row, id, config, device)) return { code: 'EVENT_INVALID' };
    if (row.status === 'sending') {
      if (row.leaseUntilMs > at) return { code: 'BUSY' };
      if (row.heldWhileSending === true) { tx.update(ref, heldEventPatch(row, at)); return { code: 'RETRY_SCHEDULED' }; }
      tx.update(ref, { status: 'unknown', nextAttemptAtMs: NEVER, leaseUntilMs: 0, outcomeCode: 'OUTCOME_UNKNOWN' });
      return { code: 'OUTCOME_UNKNOWN' };
    }
    if (!['pending', 'retryable'].includes(row.status)) return { code: 'ALREADY_HANDLED' };
    const timeLeftMs = urgentTimeLeftMs(row, at);
    const stale = timeLeftMs !== null && !(timeLeftMs >= 1000);
    if (row.expiresAtMs <= at || row.attempts >= OWNER_ATTEMPT_LIMIT || stale) {
      tx.update(ref, { status: 'manual_required', nextAttemptAtMs: NEVER, outcomeCode: 'ATTEMPTS_OR_AGE_LIMIT' });
      return { code: 'MANUAL_REQUIRED' };
    }
    if (row.nextAttemptAtMs > at) return { code: 'NOT_DUE' };
    tx.update(ref, { status: 'sending', attempts: row.attempts + 1, attemptToken: token,
      leaseUntilMs: at + OWNER_LEASE_MS, nextAttemptAtMs: at + OWNER_LEASE_MS, outcomeCode: 'SENDING' });
    // The provider also stops trying when the alert turns a day old, so a phone that was off does not show an older one.
    return { row, attempt: row.attempts + 1, leaseUntilMs: at + OWNER_LEASE_MS,
      options: timeLeftMs === null ? {} : { ttlSeconds: Math.min(86_400, Math.floor(timeLeftMs / 1000)) } };
  });
  if (!claimed.row) return { code: claimed.code };

  // Until the send starts, nothing can have reached the phone, so a failed check is tried again instead of written off.
  let outcome = 'retryable';
  let free = false;
  let timer;
  try {
    // Fresh account and subscription check immediately before sending, not just at sweep startup.
    const fresh = await readDevice(services, config);
    if (!fresh || fresh.deviceHash !== device.deviceHash || now() >= claimed.leaseUntilMs) outcome = 'rejected';
    else {
      outcome = 'unknown';
      const sent = await Promise.race([
        Promise.resolve().then(() => send(fresh.subscription, ownerPayload(claimed.row.kind, claimed.row.eventKey, config.language, claimed.row.view), config, { ...claimed.options, sendId: token })),
        new Promise((resolve) => { timer = setTimeout(() => resolve({ outcome: 'unknown' }), timeoutMs); }),
      ]);
      if (['accepted', 'retryable', 'rejected', 'unknown'].includes(sent?.outcome)) outcome = sent.outcome;
      free = outcome === 'retryable' && sent.free === true; // It found out who is gone; that does not use up a try.
    }
  } catch { /* No provider text, endpoints, customer IDs, account details or keys in logs. */ }
  finally { clearTimeout(timer); }

  const code = outcome === 'accepted' ? 'PROVIDER_ACCEPTED' : outcome === 'unknown' ? 'OUTCOME_UNKNOWN'
    : outcome === 'retryable' && (free || claimed.attempt < OWNER_ATTEMPT_LIMIT) ? 'RETRY_SCHEDULED' : 'MANUAL_REQUIRED';
  const status = { PROVIDER_ACCEPTED: 'accepted', OUTCOME_UNKNOWN: 'unknown', RETRY_SCHEDULED: 'retryable', MANUAL_REQUIRED: 'manual_required' }[code];
  // If this write fails, the stale sending lease is later quarantined as unknown.
  // A database failure must never cause an accepted notification to be retried.
  await db.runTransaction(async (tx) => {
    const latest = await tx.get(ref);
    if (latest.data()?.status !== 'sending' || latest.data()?.attemptToken !== token) return;
    // The phone answered before this result was written.
    if (latest.data().heldWhileSending === true && status !== 'retryable') { tx.update(ref, heldEventPatch(latest.data(), now())); return; }
    tx.update(ref, { status, outcomeCode: code, leaseUntilMs: 0, ...(free ? { attempts: claimed.attempt - 1 } : {}),
      nextAttemptAtMs: status === 'retryable' ? now() + claimed.attempt * 300_000 : NEVER });
  });
  return { code };
}

/** Bounded cleanup of this worker's ledger only. Source/customer/subscription records are never deleted. */
export async function pruneExpiredOwnerEvents(db, at, limit = 25, shouldContinue = () => true, collection = OWNER_EVENT_COLLECTION) {
  const snap = await db.collection(collection).where('expiresAtMs', '<=', at)
    .orderBy('expiresAtMs', 'asc').limit(limit).get();
  let removed = 0;
  for (const doc of snap.docs) {
    if (!shouldContinue()) break;
    const deleted = await db.runTransaction(async (tx) => {
      const current = await tx.get(doc.ref);
      const row = current.data();
      if (row?.version === 1 && row.expiresAtMs <= at && !(row.status === 'sending' && row.leaseUntilMs > at)) {
        tx.delete(doc.ref);
        return true;
      }
      return false;
    });
    if (deleted) removed++;
  }
  return removed;
}

/** Bounded cleanup of the kind-and-time rows written by owner-alerts.js, on the same retention period as the ledger. */
export async function pruneExpiredOwnerAlerts(db, beforeMs, limit = 25, shouldContinue = () => true) {
  const snap = await db.collection(OWNER_ALERT_COLLECTION).where('createdAtMs', '<=', beforeMs)
    .orderBy('createdAtMs', 'asc').limit(limit).get();
  let removed = 0;
  for (const doc of snap.docs) {
    if (!shouldContinue()) break;
    await db.runTransaction(async (tx) => { tx.delete(doc.ref); });
    removed++;
  }
  return removed;
}

/**
 * What rang in the last week, newest first, for the list in the operations center: since 2026-12-26 these alerts no longer stay in Telegram,
 * so an alert that was already opened can be read again there. Rows from before 2026-12-25 have no view and are left out.
 */
export async function recentOwnerAlerts({ db }, now, secret, limit = 30) {
  const found = await Promise.all([OWNER_URGENT_EVENT_COLLECTION, OWNER_EVENT_COLLECTION].map((name) =>
    db.collection(name).where('queuedAtMs', '>=', now - 7 * 86_400_000).orderBy('queuedAtMs', 'desc').limit(limit).get()));
  return found.flatMap((snap) => snap.docs.map((doc) => doc.data()))
    .map((row) => ({ id: row.eventKey, kind: row.kind, atMs: Number.isSafeInteger(row.occurredAtMs) ? row.occurredAtMs : row.queuedAtMs, ...openOwnerView(row.view, secret) }))
    .filter((item) => item.title).sort((a, b) => b.atMs - a.atMs).slice(0, limit);
}
