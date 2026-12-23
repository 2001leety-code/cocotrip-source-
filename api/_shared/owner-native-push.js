import { isPreviewSuppressed, pushSuppressedReceipt } from './preview-notification-policy.js';
import { timingSafeEqual } from 'node:crypto';
import {
  OWNER_ATTEMPT_LIMIT, OWNER_CONTROL_COLLECTION, OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION, ownerEventId, readSelectedOwnerDevice, sendSingleOwnerPush,
} from './owner-notification-delivery.js';
import { isOwnerAdmin } from './owner-notification-policy.js';
import { logger } from './log.js';

/**
 * CocoTrip Control (the Android app) receives owner alerts itself, so Android shows them under its own name. Chrome hands
 * web push to whichever installed CocoTrip web app it finds first, and that can be another one.
 * There is no switch: without a record the owner confirmed on the phone (status 'on'), everything goes the web push way.
 */
export const OWNER_NATIVE_CONTROL = 'owner_notification_control';
export const OWNER_NATIVE_DOC = 'native-v1';
export const OWNER_NATIVE_STATUSES = Object.freeze(['testing', 'on', 'off', 'gone']);
/** Lease is 120 s; one delivery may read the link (2 s), ask for access (2 s), try the app (4 s) and then web push (5 s). */
export const OWNER_DELIVERY_TIMEOUT_MS = 14_000;
const RECORD_TIMEOUT_MS = 2000;
const PACKAGE_NAME = 'com.cocotrip.owner';
const INSTALLATION_ID = /^[A-Za-z0-9_-]{20,64}$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/;
/** The provider names this phone as no longer reachable with this project. Anything else may be temporary or a setting. */
const GONE_CODES = new Set(['UNREGISTERED', 'SENDER_ID_MISMATCH']);
/** The request never reached the provider, so sending another way cannot make a second alert. */
const NOT_SENT_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

export const isOwnerInstallationId = (input) => typeof input === 'string' && INSTALLATION_ID.test(input);

export function validOwnerNativeRecord(row, config) {
  return Boolean(row && row.version === 1 && row.uid === config.uid && isOwnerInstallationId(row.installationId)
    && OWNER_NATIVE_STATUSES.includes(row.status) && Number.isSafeInteger(row.updatedAtMs) && row.updatedAtMs > 0);
}
export const ownerNativeRef = (db) => db.collection(OWNER_NATIVE_CONTROL).doc(OWNER_NATIVE_DOC);
export const ownerControlRef = (db) => db.collection(OWNER_CONTROL_COLLECTION).doc('v1');

/**
 * The device the sweep is bound to. While the app receives alerts, a removed Chrome registration must not stop them:
 * the same binding goes on without a web push address, so nothing is sent twice and only the fallback is missing.
 */
export async function readOwnerDevice(services, config) {
  const selected = await readSelectedOwnerDevice(services, config);
  if (selected) return selected;
  const { db, auth } = services;
  if (!isOwnerAdmin(await auth.getUser(config.uid), config)) return null;
  const native = (await ownerNativeRef(db).get()).data();
  if (native?.status !== 'on' || !validOwnerNativeRecord(native, config)) return null;
  const control = (await ownerControlRef(db).get()).data();
  if (control?.version !== 1 || control.scope !== config.scope || !/^[a-f0-9]{64}$/.test(control.deviceHash || '')) return null;
  return { subscription: null, deviceHash: control.deviceHash };
}

/**
 * The sweep runs every five minutes and writes deliveryCheckedAtMs only after it went through everything that was due.
 * Without a recent one, or while a source keeps failing, real alerts do not go out, whatever a test shows.
 */
const SWEEP_RECENT_MS = 20 * 60_000;
const REPEATED_FAILURES = 3;
export async function ownerAlertsDelivering(services, config, now) {
  const device = await readOwnerDevice(services, config);
  if (!device) return false;
  const control = (await ownerControlRef(services.db).get()).data();
  if (control?.version !== 1 || control.scope !== config.scope || control.deviceHash !== device.deviceHash) return false;
  return Number.isSafeInteger(control.deliveryCheckedAtMs) && now - control.deliveryCheckedAtMs <= SWEEP_RECENT_MS
    && !Object.values(control.sourceHealth || {}).some((item) => item?.consecutiveFailures >= REPEATED_FAILURES);
}
/** The checks run, but the last alerts did not get through. A phone that is being linked proves its own way with the test. */
export async function ownerAlertsFailing({ db }) {
  return (await ownerControlRef(db).get()).data()?.deliveryFailures >= REPEATED_FAILURES;
}

async function defaultAccess() {
  const { initAdminApp } = await import('./firebase-admin.js');
  const credential = initAdminApp()?.options?.credential;
  const token = await credential.getAccessToken();
  return { projectId: credential.projectId, accessToken: token.access_token };
}

function providerCode(body) {
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  const code = details.map((item) => item?.errorCode).find((item) => typeof item === 'string');
  return code || (typeof body?.error?.status === 'string' ? body.error.status : '');
}

/**
 * FCM HTTP v1, one request and no automatic retry: a retry after a lost answer could ring twice.
 * rejected = surely not delivered; retryable = try again later the same way; unknown = maybe delivered, never send again.
 * Data only: the app draws the notification itself, with the same tag for the same event.
 */
export async function sendNativeOwnerPush(installationId, payload, { ttlSeconds = 86_400 } = {}, {
  access = defaultAccess, fetchImpl = fetch, timeoutMs = 4000, accessTimeoutMs = 2000,
} = {}) {
  if (isPreviewSuppressed('push')) return { ...pushSuppressedReceipt(), outcome: 'suppressed' };
  const report = (outcome, code) => {
    if (outcome !== 'accepted') logger.warn('[owner-native-push]', { outcome, code });
    return { outcome, code };
  };
  let auth = null;
  let timer;
  try {
    auth = await Promise.race([access(), new Promise((resolve) => { timer = setTimeout(() => resolve(null), accessTimeoutMs); })]);
  } catch { /* Fixed code below. Never the SDK error: it can hold account details. */ }
  finally { clearTimeout(timer); }
  if (!auth?.accessToken || !PROJECT_ID.test(auth.projectId || '')) return report('rejected', 'ACCESS_UNAVAILABLE');
  let response;
  try {
    response = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${auth.projectId}/messages:send`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: {
        fid: installationId,
        data: { title: payload.title, body: payload.body, tag: payload.tag, ...(payload.linked ? { linked: '1' } : {}) },
        android: { priority: 'HIGH', ttl: `${ttlSeconds}s`, restricted_package_name: PACKAGE_NAME },
      } }),
    });
  } catch (error) {
    return NOT_SENT_CODES.has(error?.cause?.code) ? report('rejected', 'NOT_SENT') : report('unknown', 'NO_ANSWER');
  }
  if (response.ok) return report('accepted', 'ACCEPTED');
  if (response.status === 429 || response.status >= 500) return report('retryable', 'PROVIDER_BUSY');
  if (response.status < 400) return report('unknown', 'NO_ANSWER');
  let code = '';
  try { code = providerCode(await response.json()); } catch { /* The status alone already says it was refused. */ }
  if (GONE_CODES.has(code)) return report('rejected', 'PHONE_GONE');
  if (response.status === 401 || response.status === 403) return report('rejected', 'PERMISSION_REQUIRED');
  return report('rejected', 'REFUSED');
}

async function markGone(db, record) {
  const ref = ownerNativeRef(db);
  await db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    if (row?.status !== 'on' || row.installationId !== record.installationId || row.updatedAtMs !== record.updatedAtMs) return;
    tx.set(ref, { ...row, status: 'gone', updatedAtMs: Math.max(Date.now(), row.updatedAtMs + 1) });
  });
}

/**
 * The app held an alert back because the owner had switched its alerts off, and Google did not know yet. The alert goes
 * back into the queue and the link ends, so the next sweep sends it through Chrome. The installation ID is the proof:
 * only the app and this record know it. Once per alert, so a repeated call never rings twice. 'WAIT' while the sender has not written its own result yet.
 */
export async function returnHeldOwnerAlert({ db }, config, { installationId, tag }, now) {
  const eventKey = /^owner-([a-f0-9]{64})$/.exec(tag)?.[1];
  return db.runTransaction(async (tx) => {
    const ref = ownerNativeRef(db);
    const record = (await tx.get(ref)).data();
    // Also right after the link ended: several alerts can arrive before Google hears of it.
    if (!['on', 'gone'].includes(record?.status) || !validOwnerNativeRecord(record, config) || record.installationId.length !== installationId.length
      || !timingSafeEqual(Buffer.from(record.installationId), Buffer.from(installationId))) return 'IGNORED';
    const control = (await tx.get(ownerControlRef(db))).data();
    const rows = [];
    if (eventKey && control?.version === 1 && control.scope === config.scope) {
      const id = ownerEventId({ eventKey }, config, control);
      for (const name of [OWNER_URGENT_EVENT_COLLECTION, OWNER_EVENT_COLLECTION]) {
        const event = db.collection(name).doc(id);
        rows.push([event, (await tx.get(event)).data()]);
      }
    }
    if (rows.some(([, row]) => row?.status === 'sending')) return 'WAIT';
    for (const [event, row] of rows) {
      if (!['accepted', 'unknown'].includes(row?.status) || row.heldByPhone === true) continue;
      tx.update(event, { status: 'retryable', nextAttemptAtMs: now, leaseUntilMs: 0, outcomeCode: 'HELD_BY_PHONE', heldByPhone: true,
        attempts: Math.min(row.attempts, OWNER_ATTEMPT_LIMIT - 1) });
    }
    if (record.status === 'on') tx.set(ref, { ...record, status: 'gone', updatedAtMs: Math.max(now, record.updatedAtMs + 1) });
    return 'RETURNED';
  });
}

/**
 * The `send` of deliverOwnerEvent: the app when the owner turned it on, otherwise web push as before.
 * Exactly one of the two rings. Web push follows in the same attempt only when the app surely did not get the alert.
 * When surely neither got it and the app is not gone for good, the same alert is tried again later.
 */
export function ownerPushSender({ db }, { sendWeb = sendSingleOwnerPush, sendNative = sendNativeOwnerPush } = {}) {
  return async (subscription, payload, config, ...rest) => {
    let record = null;
    let again = false;
    let timer;
    // No Chrome registration may be left (readOwnerDevice).
    const sendFallback = async () => {
      const web = subscription ? await sendWeb(subscription, payload, config, ...rest) : { outcome: 'rejected' };
      return again && web?.outcome === 'rejected' ? { outcome: 'retryable' } : web;
    };
    try {
      const snap = await Promise.race([ownerNativeRef(db).get(),
        new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('RECORD_TIMEOUT')), RECORD_TIMEOUT_MS); })]);
      const row = snap.exists ? snap.data() : null;
      if (row?.status === 'on' && validOwnerNativeRecord(row, config)) record = row;
    } catch { again = true; logger.warn('[owner-native-push]', { outcome: 'web', code: 'RECORD_UNREADABLE' }); }
    finally { clearTimeout(timer); }
    if (!record) return sendFallback();
    const native = await sendNative(record.installationId, { ...payload, linked: true }, ...rest);
    if (native?.outcome !== 'rejected') return native;
    again = native.code !== 'PHONE_GONE';
    const web = await sendFallback();
    if (native.code === 'PHONE_GONE') {
      try { await markGone(db, record); } catch { /* The next alert is refused and falls back the same way. */ }
    }
    return web;
  };
}
