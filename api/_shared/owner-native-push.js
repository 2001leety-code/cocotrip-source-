import { isPreviewSuppressed, pushSuppressedReceipt } from './preview-notification-policy.js';
import { timingSafeEqual } from 'node:crypto';
import {
  OWNER_CONTROL_COLLECTION, OWNER_EVENT_COLLECTION, OWNER_URGENT_EVENT_COLLECTION, heldEventPatch, ownerEventIds, readSelectedOwnerDevice, sendSingleOwnerPush,
} from './owner-notification-delivery.js';
import { isOwnerAdmin, ownerHash, previousOwnerDevices } from './owner-notification-policy.js';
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

const chromeKey = (subscription) => ownerHash('owner-chrome', subscription.endpoint);
const chromeEnded = (control, chrome) => control?.chromeEnded === chromeKey(chrome.subscription);
/** Chrome's registration, unless the push service already said that it has ended: its document stays behind then. */
export async function readChrome(services, config) {
  const chrome = await readSelectedOwnerDevice(services, config);
  return chrome && !chromeEnded((await ownerControlRef(services.db).get()).data(), chrome) ? chrome : null;
}

/**
 * The device the sweep is bound to. An ended or removed Chrome registration does not stop a sweep that ran before: the same binding goes on without a web push address, so nothing is sent twice. nobody: neither the app nor Chrome receives
 * alerts now. They wait in the queue, and the owner can link the app again.
 */
export async function readOwnerDevice(services, config) {
  const { db, auth } = services;
  const chrome = await readSelectedOwnerDevice(services, config);
  if (!chrome && !isOwnerAdmin(await auth.getUser(config.uid), config)) return null;
  let native;
  let control;
  try {
    control = (await ownerControlRef(db).get()).data();
    if (chrome && !chromeEnded(control, chrome)) return chrome;
    native = (await ownerNativeRef(db).get()).data();
  } catch (error) { if (chrome) return chrome; throw error; }
  const linked = validOwnerNativeRecord(native, config);
  if (control?.version !== 1 || control.scope !== config.scope || !/^[a-f0-9]{64}$/.test(control.deviceHash || '')) return null;
  return { subscription: null, deviceHash: control.deviceHash, ...(linked && native.status === 'on' ? {} : { nobody: true }) };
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
export async function sendNativeOwnerPush(installationId, payload, { ttlSeconds = 86_400, sendId } = {}, {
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
        data: { title: payload.title, body: payload.body, tag: payload.tag, ...(payload.linked ? { linked: '1' } : {}), ...(payload.ack ? { ack: '1' } : {}), ...(sendId ? { send: sendId } : {}) },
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

async function markChromeEnded(db, subscription) {
  await db.runTransaction(async (tx) => {
    const ref = ownerControlRef(db);
    if (!(await tx.get(ref)).exists) throw new Error('CONTROL_REQUIRED');
    tx.update(ref, { chromeEnded: chromeKey(subscription) });
  });
}

async function markGone(db, record) {
  const ref = ownerNativeRef(db);
  await db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    if (row?.status !== 'on' || row.installationId !== record.installationId || row.updatedAtMs !== record.updatedAtMs) return;
    tx.set(ref, { ...row, status: 'gone', updatedAtMs: Math.max(Date.now(), row.updatedAtMs + 1) });
  });
}

export const OWNER_ASK_MS = 10 * 60_000;
const EVENT_TAG = /^owner-([a-f0-9]{64})$/;
const sameId = (known, given) => typeof known === 'string' && known.length === given.length && timingSafeEqual(Buffer.from(known), Buffer.from(given));

/**
 * What the app says about a message it got. The installation ID is the proof: only the app and this record know it.
 * shown: the phone that the owner confirmed (record.asking) showed the last message, so it takes over now, not earlier.
 *   For a real alert it is the only proof that the phone really showed it: Google accepts alerts for a phone that is off.
 *   Telegram texts of the same alert are dropped only on this proof (owner-app-first.js).
 * not shown: its alerts were switched off, and Google did not know yet. The alert goes back into the queue for whoever
 *   receives alerts by then, also when the link changed meanwhile. send names the one delivery it is about, so that an
 *   answer that comes twice or days later never rings again. The link ends only while this phone still cannot show
 *   alerts (able false): it may have been linked again since.
 * later: the alert cannot be looked up while Chrome's registration is being replaced; the app keeps it and asks again.
 */
export async function answerFromOwnerApp({ db }, config, { installationId, tag, shown, able, send }, now) {
  const eventKey = EVENT_TAG.exec(tag)?.[1];
  return db.runTransaction(async (tx) => {
    const ref = ownerNativeRef(db);
    const record = (await tx.get(ref)).data();
    const control = await tx.get(ownerControlRef(db));
    if (!validOwnerNativeRecord(record, config)) return { linked: false };
    const current = sameId(record.installationId, installationId);
    const linked = current && record.status === 'on';
    const { asking, next, ...rest } = record;
    const asked = sameId(asking?.installationId, installationId);
    const updatedAtMs = Math.max(now, record.updatedAtMs + 1);
    const known = current || sameId(next?.installationId, installationId) || sameId(record.before?.installationId, installationId);
    /** The ledger rows of this alert. null: not to be told now, while Chrome's registration is being replaced. */
    const alertRows = async () => {
      const state = control.data();
      const previous = state?.version === 1 && state.scope === config.scope ? previousOwnerDevices(state, config, now) : null;
      if (!previous) return null;
      const rows = [];
      // Also an alert queued before Chrome's registration was replaced.
      const ids = ownerEventIds({ eventKey }, config, { deviceHash: state.deviceHash, previous });
      for (const name of [OWNER_URGENT_EVENT_COLLECTION, OWNER_EVENT_COLLECTION]) for (const id of ids) {
        const event = db.collection(name).doc(id);
        rows.push([event, (await tx.get(event)).data()]);
      }
      return rows;
    };
    if (shown && eventKey) {
      // Only the phone that receives alerts now: a late answer of an earlier phone says nothing about what was sent since.
      const rows = linked ? await alertRows() : [];
      if (!rows) return { linked, later: true };
      for (const [event, row] of rows) if (['sending', 'accepted', 'unknown'].includes(row?.status) && row.shownAtMs === undefined) tx.update(event, { shownAtMs: now });
      return { linked };
    }
    if (shown) {
      if (!asked || asking.tag !== tag || !(now - asking.atMs <= OWNER_ASK_MS)) return { linked };
      tx.set(ref, { ...rest, installationId, testedAtMs: asking.testedAtMs, tested: true, status: 'on', confirmed: true, updatedAtMs,
        ...(current ? {} : { before: { installationId: record.installationId } }) });
      // Failures counted on the way before say nothing about this one.
      if (control.exists) tx.update(ownerControlRef(db), { deliveryFailures: 0 });
      return { linked: true };
    }
    const testing = sameId(next?.installationId, installationId);
    if (!known) return { linked: false };
    const rows = eventKey ? await alertRows() : [];
    if (!rows) return { linked, later: true };
    const about = rows.filter(([, row]) => row?.attemptToken === send
      && (row.status === 'sending' ? row.heldWhileSending !== true : ['accepted', 'unknown'].includes(row.status)));
    for (const [event, row] of about) {
      if (row.status === 'sending') tx.update(event, { heldWhileSending: true });
      else tx.update(event, heldEventPatch(row, now));
    }
    // An answer handled before (or late, twice) is about nothing any more, so it ends nothing either.
    if (able || (eventKey && !about.length)) return { linked };
    const kept = { ...rest, ...(next ? { next } : {}), ...(asking && !asked ? { asking } : {}) };
    // A phone under test that cannot show alerts must not take over: its test no longer counts.
    if (testing) tx.set(ref, { ...kept, next: { ...next, tested: false }, updatedAtMs });
    else if (current && record.status === 'testing') tx.set(ref, { ...kept, tested: false, updatedAtMs });
    else if (linked) tx.set(ref, { ...kept, status: 'gone', updatedAtMs });
    else if (asked) tx.set(ref, { ...kept, updatedAtMs });
    return { linked: false };
  });
}

/** Alerts of the last day that surely or maybe reached nobody, for the link page. Kind and time only. Telegram has them. */
export async function undeliveredOwnerAlerts({ db }, now) {
  const found = await Promise.all([OWNER_URGENT_EVENT_COLLECTION, OWNER_EVENT_COLLECTION].map((name) =>
    db.collection(name).where('status', 'in', ['manual_required', 'unknown']).limit(200).get()));
  return found.flatMap((snap) => snap.docs.map((doc) => doc.data())).filter((row) => row.shownAtMs === undefined)
    .map((row) => ({ kind: row.kind, atMs: Number.isSafeInteger(row.occurredAtMs) ? row.occurredAtMs : row.queuedAtMs }))
    .filter(({ atMs }) => atMs > now - 86_400_000).sort((a, b) => b.atMs - a.atMs).slice(0, 10);
}

/**
 * The `send` of deliverOwnerEvent: the app when the owner turned it on, otherwise web push as before.
 * Exactly one of the two rings. Web push follows in the same attempt only when the app surely did not get the alert.
 * When surely neither got it, the same alert is tried again later.
 */
export function ownerPushSender({ db }, { sendWeb = sendSingleOwnerPush, sendNative = sendNativeOwnerPush } = {}) {
  return async (subscription, payload, config, ...rest) => {
    let record = null;
    let again = false;
    let gone = false;
    let timer;
    const sendFallback = async () => {
      if (!subscription) return { outcome: 'retryable', ...(gone ? { free: true } : {}) }; // No Chrome registration is left (readOwnerDevice).
      const web = await sendWeb(subscription, payload, config, ...rest);
      if (web?.ended === true) {
        // The alert waits until the owner links the app or registers Chrome again.
        try { await markChromeEnded(db, subscription); return { outcome: 'retryable', free: true }; } catch { again = true; }
      }
      return again && web?.outcome === 'rejected' ? { outcome: 'retryable' } : web;
    };
    try {
      const snap = await Promise.race([ownerNativeRef(db).get(),
        new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('RECORD_TIMEOUT')), RECORD_TIMEOUT_MS); })]);
      const row = snap.exists ? snap.data() : null;
      if (row?.status === 'on' && validOwnerNativeRecord(row, config)) record = row;
    } catch { again = true; logger.warn('[owner-native-push]', { outcome: 'web', code: 'RECORD_UNREADABLE' }); }
    finally { clearTimeout(timer); }
    if (!record) { gone = !again; return sendFallback(); }
    // A real alert asks the phone to say that it showed (answerFromOwnerApp).
    const native = await sendNative(record.installationId, { ...payload, linked: true, ...(EVENT_TAG.test(payload.tag) ? { ack: true } : {}) }, ...rest);
    if (native?.outcome !== 'rejected') return native;
    again = true;
    gone = native.code === 'PHONE_GONE';
    const web = await sendFallback();
    if (native.code === 'PHONE_GONE') {
      try { await markGone(db, record); } catch { /* The next alert is refused and falls back the same way. */ }
    }
    return web;
  };
}
