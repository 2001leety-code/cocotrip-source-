import { answeredWithoutStaff } from '../_shared/auto-reply-center.js';
import { randomUUID } from 'node:crypto';
import { logger } from '../_shared/log.js';
import { ownerSweepDiagnostic } from '../_shared/owner-notification-diagnostics.js';
import { inspectVapidPair } from '../_shared/owner-vapid-diagnostics.js';
import { reconnectOwnerNotificationDevice } from '../_shared/owner-notification-reconnect.js';
import {
  OWNER_ROTATING_SOURCES, OWNER_SOURCES, OWNER_STANDALONE_SOURCES, eventFromSource, previousOwnerDevices, standaloneStartMs, isOwnerSourceCandidate, isOwnerSourceId, openOwnerCursor, readOwnerNotificationConfig,
  sealOwnerCursor, sourceTime, timeAtMs, timeToMs, ownerHash,
} from '../_shared/owner-notification-policy.js';
import { externalInboxConfigs } from '../_shared/adminExternalInboxRead.js';
import { companyGmailInboxConfigForAccount } from '../_shared/company-gmail-inbox-registry.js';
import { WHATSAPP_SESSIONS_COLLECTION, sessionDocId, validSupportSender } from '../_shared/whatsapp-support-sessions.js';
import { INBOX_CASES_COLLECTION, inboxCaseAllowsRead, inboxCaseId, validInboxCase } from '../_shared/external-inbox-retention.js';
import {
  OWNER_CONTROL_COLLECTION, OWNER_EVENT_COLLECTION, OWNER_LEASE_MS, OWNER_URGENT_EVENT_COLLECTION, deliverOwnerEvent,
  newOwnerEvent, ownerEventCollection, ownerEventId, ownerEventIds, pruneExpiredOwnerAlerts, pruneExpiredOwnerEvents,
} from '../_shared/owner-notification-delivery.js';
import { OWNER_ALERT_FRESH_MS } from '../_shared/owner-alerts.js';
import { loadOwnerView } from '../_shared/owner-alert-view.js';
import { LINE_UNSENT } from '../_shared/line-inbox.js';
import { isQuietMail, mailDigestView } from '../_shared/mail-sort.js';
import { OWNER_DELIVERY_TIMEOUT_MS, ownerPushSender, readOwnerDevice } from '../_shared/owner-native-push.js';

const PAGE_SIZE = 10;
const SEND_LIMIT = 3;
const RUN_BUDGET_MS = 40_000;
const VIEW_BUDGET_MS = 25_000; // Later than this in a run, alerts go out with the fixed text instead of waiting for details.
const SETTLE_MS = 30_000;
const OWNER_SOURCE_SCHEMA_VERSION = 2;
const DAY_MS = 86_400_000;
const DIGEST_LOOKBACK_MS = 3 * DAY_MS;
const DIGEST_LIMIT = 1000;
const DIGEST_SETTLE_MS = 2 * 60_000; // A mail stamped just before 09:00 may still be on its way into the store.
const DIGEST_READ_MS = 4_000; // A slow read must not hold back the other alerts of this run.

class OwnerSourceError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function readSource(query, code) {
  try { return await query.get(); }
  catch { throw new OwnerSourceError(code); }
}

async function loadServices() {
  const [{ initAdminDb }, { getAuth }, { FieldPath, Timestamp }] = await Promise.all([
    import('../_shared/firebase-admin.js'), import('firebase-admin/auth'), import('firebase-admin/firestore'),
  ]);
  const db = initAdminDb('owner-notification-sweep');
  if (!db) throw new Error('SERVICES_UNAVAILABLE');
  return { db, auth: getAuth(), documentId: FieldPath.documentId(),
    timestamp: (time) => new Timestamp(time.seconds, time.nanoseconds) };
}

function queryTime(time, services, spec) {
  return spec.numericTime ? time.ms : services.timestamp(time);
}

function initialCursor(now, spec, config) {
  return sealOwnerCursor({ time: timeAtMs(now, spec.numericTime), id: null }, config, spec.name);
}

function activeWhatsAppSession(session, accountId, sourceAtMs, nowMs) {
  return session && session.policyVersion === 1 && session.accountId === accountId && session.status === 'active'
    && Number.isSafeInteger(session.startedAtMs) && Number.isSafeInteger(session.expiresAtMs)
    && session.startedAtMs < sourceAtMs && sourceAtMs < session.expiresAtMs && nowMs < session.expiresAtMs;
}

/** No message text, sender, subject or contact record is returned or queued. */
export async function externalInboxEventAllowed(db, id, data, nowMs, configs) {
  const config = data.channel === 'email'
    ? companyGmailInboxConfigForAccount(configs, data.accountId) : configs[data.channel];
  if (!config?.ready || data.accountId !== config.accountId || data.sourceAtMs < config.captureStartAtMs
    || !Number.isSafeInteger(nowMs) || !Number.isSafeInteger(data.receivedAtMs)
    || data.sourceAtMs > data.receivedAtMs || data.receivedAtMs > nowMs) return false;
  let blocked = false;
  if (data.retentionPolicyVersion === 2) {
    if (data.expiresAtMs !== 0 || data.expiresAt !== null
      || id !== ownerHash('external-inbox.v1', data.channel, data.accountId, data.providerMessageId)
      || data.caseId !== inboxCaseId(data)) return false;
    let record;
    try { record = await db.collection(INBOX_CASES_COLLECTION).doc(data.caseId).get(); }
    catch { throw new OwnerSourceError('INBOX_CASE_READ_FAILED'); }
    // Missing/corrupt case evidence is not permission to skip a new inquiry forever.
    if (!record.exists || !validInboxCase(record.data(), data.caseId) || record.data().updatedAtMs > nowMs) {
      throw new OwnerSourceError('INBOX_CASE_UNAVAILABLE');
    }
    if (!inboxCaseAllowsRead(record.data(), data.caseId, nowMs, data)) return false;
    blocked = record.data().blockedAtMs > 0;
  } else if (data.retentionPolicyVersion !== undefined || data.expiresAtMs <= nowMs) return false;
  if (data.channel === 'line') return data.kind !== LINE_UNSENT && !blocked; // Taken back, or nobody can answer it any more.
  if (data.channel === 'email' && isQuietMail(data.mailSort)) return false; // Ads and things that can wait: the app list and the daily digest only.
  if (data.channel === 'email' || data.channel === 'instagram') {
    // The bot answered it and nobody has to do anything. Not readable = tell the operator: a mail must not go unnoticed.
    return !await answeredWithoutStaff(db, id).catch(() => false);
  }
  if (data.channel !== 'whatsapp') return false;
  if (data.whatsappPolicyVersion !== 1 || typeof data.whatsappSessionId !== 'string') return false;
  if (data.retentionPolicyVersion === 2 && (!validSupportSender(data.providerThreadId)
    || data.whatsappSessionId !== sessionDocId(data.accountId, data.providerThreadId))) return false;
  try {
    const snap = await db.collection(WHATSAPP_SESSIONS_COLLECTION).doc(data.whatsappSessionId).get();
    if (!snap.exists || !activeWhatsAppSession(snap.data(), config.accountId, data.sourceAtMs, nowMs)) return false;
    // The bot answered it and nobody has to do anything: no push (operator 2026-12-25).
    return !await answeredWithoutStaff(db, id);
  } catch { throw new OwnerSourceError('WHATSAPP_SESSION_READ_FAILED'); }
}

async function acquireControl(db, config, device, now, token) {
  const ref = db.collection(OWNER_CONTROL_COLLECTION).doc('v1');
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      const cursors = Object.fromEntries(OWNER_SOURCES.map((spec) => [spec.name,
        initialCursor(now, spec, config)]));
      tx.create(ref, { version: 1, scope: config.scope, deviceHash: device.deviceHash,
        sourceSchemaVersion: OWNER_SOURCE_SCHEMA_VERSION, activatedAtMs: now, cursors,
        nextSource: 0, lockToken: token, lockUntilMs: now + OWNER_LEASE_MS });
      return { code: 'INITIALIZED', ref };
    }
    const state = snap.data();
    if (state.version !== 1 || state.scope !== config.scope || state.deviceHash !== device.deviceHash) return { code: 'CONFIGURATION_CHANGED' };
    const sourceSchemaVersion = state.sourceSchemaVersion === undefined ? 1 : state.sourceSchemaVersion;
    if (!Number.isInteger(sourceSchemaVersion) || sourceSchemaVersion < 1 || sourceSchemaVersion > OWNER_SOURCE_SCHEMA_VERSION
      || !Number.isSafeInteger(state.activatedAtMs) || !Number.isSafeInteger(state.lockUntilMs) || !Number.isInteger(state.nextSource)
      || state.nextSource < 0 || state.nextSource >= OWNER_ROTATING_SOURCES.length) return { code: 'CONTROL_INVALID' };
    const previousDevices = previousOwnerDevices(state, config, now);
    if (!previousDevices) return { code: 'CONTROL_INVALID' };
    // Validate all persisted cursors before taking a lock. Rotation/corruption never resets the cutover.
    const cursors = { ...(state.cursors || {}) };
    const added = {};
    for (const spec of OWNER_SOURCES) {
      if (typeof cursors[spec.name] !== 'string') {
        // Only versioned new metadata sources may start at upgrade time. A missing
        // legacy cursor is corruption and must never silently skip its backlog.
        // A standalone source has no backlog to protect: Telegram already carried it.
        if (!spec.standalone && !(spec.introducedVersion > sourceSchemaVersion)) return { code: 'CURSOR_INVALID' };
        cursors[spec.name] = initialCursor(spec.standalone ? standaloneStartMs(state, now) : now, spec, config);
        added[`cursors.${spec.name}`] = cursors[spec.name];
      }
      const cursor = openOwnerCursor(cursors[spec.name], config, spec.name);
      if (timeToMs(cursor.time) < state.activatedAtMs) return { code: 'CURSOR_INVALID' };
    }
    if (state.lockUntilMs > now) return { code: 'BUSY' };
    tx.update(ref, { lockToken: token, lockUntilMs: now + OWNER_LEASE_MS,
      sourceSchemaVersion: OWNER_SOURCE_SCHEMA_VERSION, ...added });
    return { ref, state: { ...state, cursors }, previousDevices, code: 'ACQUIRED' };
  });
}

async function advanceCursor(db, control, config, device, spec, cursor, event, now, token) {
  const ledger = event ? db.collection(ownerEventCollection(event.kind)) : null;
  // A row under an earlier phone's binding means this event was already queued once: do not queue it again.
  const refs = event ? ownerEventIds(event, config, device).map((id) => ledger.doc(id)) : [];
  const sealed = sealOwnerCursor(cursor, config, spec.name);
  await db.runTransaction(async (tx) => {
    const current = await tx.get(control.ref);
    const state = current.data();
    if (state?.lockToken !== token || state.lockUntilMs <= now) throw new Error('LEASE_LOST');
    const prior = [];
    for (const ref of refs) prior.push(await tx.get(ref));
    if (event && !prior.some((snap) => snap.exists)) {
      tx.create(ledger.doc(ownerEventId(event, config, device)), newOwnerEvent(event, config, device, now));
    }
    tx.update(control.ref, { [`cursors.${spec.name}`]: sealed });
  });
}

/** The latest 09:00 in Korea (00:00 UTC) at or before `ms`. */
export const digestDueAt = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * Once a day: mail that did not ring but may need a look, in one alert (mail-sort.js). No row, cron or kind of its own: the mark
 * is one more field on the control document, so an older deployment ignores it. The mark moves in the same transaction that
 * queues the alert, and a failed run leaves it where it was, so nothing is told twice or lost.
 */
async function queueMailDigest(db, control, config, device, configs, now, token) {
  const due = digestDueAt(now() - DIGEST_SETTLE_MS);
  const through = control.state.mailDigestThroughMs;
  if (Number.isSafeInteger(through) && through >= due) return;
  let event = null;
  if (Number.isSafeInteger(through)) {
    const read = db.collection('external_inbox_messages').where('receivedAtMs', '>=', Math.max(through, due - DIGEST_LOOKBACK_MS) + 1)
      .where('receivedAtMs', '<=', due).orderBy('receivedAtMs', 'desc').select('channel', 'accountId', 'receivedAtMs', 'mailSort').limit(DIGEST_LIMIT).get();
    let timer;
    const rows = await Promise.race([read, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('DIGEST_READ_SLOW')), DIGEST_READ_MS); })])
      .finally(() => clearTimeout(timer));
    const view = mailDigestView(rows.docs.map((doc) => doc.data())
      .filter((row) => row.channel === 'email' && companyGmailInboxConfigForAccount(configs, row.accountId)?.ready).map((row) => row.mailSort));
    if (view) event = { kind: 'inquiry', eventKey: ownerHash('mail-digest', due), view };
  }
  const ledger = db.collection(OWNER_EVENT_COLLECTION);
  const refs = event ? ownerEventIds(event, config, device).map((id) => ledger.doc(id)) : [];
  await db.runTransaction(async (tx) => {
    const state = (await tx.get(control.ref)).data();
    if (state?.lockToken !== token || state.lockUntilMs <= now()) throw new Error('LEASE_LOST');
    const prior = [];
    for (const ref of refs) prior.push(await tx.get(ref));
    if (event && !prior.some((snap) => snap.exists)) tx.create(ledger.doc(ownerEventId(event, config, device)), newOwnerEvent(event, config, device, now()));
    tx.update(control.ref, { mailDigestThroughMs: due });
  });
}

/**
 * Expired bookkeeping only: this worker's ledgers and the kind-and-time alert rows. Alert rows that can still be pushed
 * (less than a day old) are never removed, whatever period is configured, also when the run stopped before reading them.
 */
async function cleanupExpired(db, config, now, shouldContinue) {
  return await pruneExpiredOwnerEvents(db, now(), 25, shouldContinue)
    + await pruneExpiredOwnerEvents(db, now(), 25, shouldContinue, OWNER_URGENT_EVENT_COLLECTION)
    + await pruneExpiredOwnerAlerts(db, now() - Math.max(config.retentionDays * 86_400_000, OWNER_ALERT_FRESH_MS), 25, shouldContinue);
}

/** Polls metadata; reads a few more fields only of what it is about to announce (OWNER_VIEW_FIELDS). Never modifies booking, inquiry, payment or subscription documents. */
export async function ownerNotificationSweepTask(options = {}) {
  const config = readOwnerNotificationConfig(options.env || process.env);
  if (!config.enabled) return { ok: config.ok, code: config.code, enabled: false,
    ...(config.ok ? {} : ownerSweepDiagnostic({ code: config.code, phase: 'CONFIGURATION', issues: config.issues })) };
  const now = options.now || Date.now;
  const started = now();
  const token = randomUUID();
  const withinBudget = () => now() - started < RUN_BUDGET_MS;
  let cleaned = false;
  let delivered = false;
  let undelivered = 0;
  let control;
  let services;
  let phase = 'SERVICES';
  const result = { ok: true, code: 'CHECKED', enabled: true, scanned: 0, accepted: 0, retryScheduled: 0,
    needsOperator: 0, removed: 0, sourceFailureCount: 0, sourceFailures: [] };
  try {
    services = await (options.loadServices || loadServices)();
    const { db } = services;
    phase = 'INBOX_CONFIGURATION';
    // The same list as the admin inbox: a channel missing here would lose its push without a word.
    const inboxConfigs = externalInboxConfigs(options.env || process.env, started);
    phase = 'DEVICE';
    const selected = await readOwnerDevice(services, config);
    if (!selected) return { ok: false, enabled: true, code: 'OWNER_DEVICE_REQUIRED', phase };
    phase = 'CONTROL';
    control = await acquireControl(db, config, selected, started, token);
    const previousId = (options.env || process.env).OWNER_NOTIFICATION_PREVIOUS_SUBSCRIPTION_ID;
    if (control.code === 'CONFIGURATION_CHANGED' && previousId) {
      const migrated = await reconnectOwnerNotificationDevice(services, config, previousId, now());
      // A successful handover sends nothing in this run. The next run resumes preserved progress.
      return { ok: ['DEVICE_RECONNECTED', 'BUSY'].includes(migrated.code), enabled: true, ...migrated, phase: 'DEVICE_RECONNECT' };
    }
    if (control.code !== 'ACQUIRED') return { ok: ['INITIALIZED', 'BUSY'].includes(control.code), enabled: true, code: control.code, phase };
    const device = { ...selected, previous: control.previousDevices };

    phase = 'SOURCES';
    const upperMs = started - SETTLE_MS;
    if (upperMs >= control.state.activatedAtMs) {
      const rotation = OWNER_ROTATING_SOURCES.map((_, offset) => (control.state.nextSource + offset) % OWNER_ROTATING_SOURCES.length);
      const plan = [...OWNER_STANDALONE_SOURCES.map((spec) => ({ spec })),
        ...rotation.map((index) => ({ spec: OWNER_ROTATING_SOURCES[index], next: (index + 1) % OWNER_ROTATING_SOURCES.length }))];
      for (const { spec, next } of plan) {
        if (now() - started >= RUN_BUDGET_MS) break;
        let cursor = openOwnerCursor(control.state.cursors[spec.name], config, spec.name);
        // After a long stop, urgent rows older than a day are skipped, not pushed as if they had just happened.
        const freshMs = Math.max(control.state.activatedAtMs, started - OWNER_ALERT_FRESH_MS);
        if (spec.standalone && timeToMs(cursor.time) < freshMs) cursor = { time: timeAtMs(freshMs, spec.numericTime), id: null };
        if (timeToMs(cursor.time) > upperMs) continue;
        let sourceFailure = null;
        try {
          let query = db.collection(spec.name).where(spec.timeField, '>=', queryTime(cursor.time, services, spec))
            .where(spec.timeField, '<=', queryTime(timeAtMs(upperMs, spec.numericTime), services, spec))
            .orderBy(spec.timeField, 'asc').orderBy(services.documentId, 'asc').select(...spec.fields);
          if (cursor.id !== null) query = query.startAfter(queryTime(cursor.time, services, spec), cursor.id);
          const snap = await readSource(query.limit(PAGE_SIZE), 'SOURCE_QUERY_FAILED');
          let completed = true;
          for (const doc of snap.docs) {
            if (now() - started >= RUN_BUDGET_MS) { completed = false; break; }
            // A Firestore-legal source ID may exceed this worker's cursor policy.
            // Isolate the source before sealing; this is not persisted-cursor corruption.
            if (!isOwnerSourceId(doc.id)) throw new OwnerSourceError('SOURCE_ID_INVALID');
            const data = doc.data();
            const time = sourceTime(data[spec.timeField], spec.numericTime);
            if (!time || timeToMs(time) < control.state.activatedAtMs || timeToMs(time) > upperMs) throw new OwnerSourceError('SOURCE_TIME_INVALID');
            let event = eventFromSource(spec.name, doc.id, data);
            if (event && spec.standalone) event = { ...event, occurredAtMs: timeToMs(time) };
            if (event && spec.name === 'external_inbox_messages') {
              const allowed = await externalInboxEventAllowed(db, doc.id, data, now(), inboxConfigs);
              if (!allowed) event = null;
            }
            // A new confirmed mirror of a pre-activation pending booking is not a new reservation.
            if (isOwnerSourceCandidate(spec.name, data) && spec.name === 'bookings' && ['paypal-manual', 'paypal-webhook'].includes(data.provider)) {
              if (!event || typeof data.bookingRef !== 'string' || !data.bookingRef || data.bookingRef.includes('/')) throw new OwnerSourceError('SOURCE_LINK_INVALID');
              const pending = await readSource(db.collection('pending_bookings').where(services.documentId, '==', data.bookingRef)
                .select('createdAt').limit(1), 'SOURCE_LINK_UNAVAILABLE');
              const priorTime = sourceTime(pending.docs[0]?.data()?.createdAt);
              if (!priorTime) throw new OwnerSourceError('SOURCE_LINK_INVALID');
              if (timeToMs(priorTime) < control.state.activatedAtMs) event = null;
            }
            if (event && config.language === 'ko' && now() - started < VIEW_BUDGET_MS) {
              const view = await loadOwnerView(services, spec.name, doc.id, data, now(), { secret: config.cursorSecret });
              if (view) event = { ...event, view };
            }
            await advanceCursor(db, control, config, device, spec, { time, id: doc.id }, event, now(), token);
            result.scanned++;
          }
          // An incomplete/blocked page must never advance past the ambiguous record.
          if (completed && snap.docs.length < PAGE_SIZE) {
            await advanceCursor(db, control, config, device, spec,
              { time: timeAtMs(upperMs, spec.numericTime), id: null }, null, now(), token);
          }
        } catch (error) {
          // Only source read/validation failures are isolated. A broken control
          // transaction, lost lease or cursor authentication still stops this run.
          if (!(error instanceof OwnerSourceError)) throw error;
          sourceFailure = error.code;
          result.code = 'PARTIAL_SOURCE_FAILURE';
          result.sourceFailures.push({ source: spec.name, code: sourceFailure });
          result.sourceFailureCount++;
          result.needsOperator++;
        }
        await db.runTransaction(async (tx) => {
          const latest = await tx.get(control.ref);
          if (latest.data()?.lockToken !== token || latest.data()?.lockUntilMs <= now()) throw new Error('LEASE_LOST');
          const priorFailures = latest.data()?.sourceHealth?.[spec.name]?.consecutiveFailures;
          const consecutiveFailures = sourceFailure
            ? Math.min(1_000_000, (Number.isSafeInteger(priorFailures) && priorFailures > 0 ? priorFailures : 0) + 1) : 0;
          tx.update(control.ref, { ...(next === undefined ? {} : { nextSource: next }),
            [`sourceHealth.${spec.name}`]: { code: sourceFailure || 'CHECKED', checkedAtMs: now(), consecutiveFailures } });
        });
      }
    }
    if (now() - started < RUN_BUDGET_MS) {
      phase = 'DELIVERY';
      const send = options.send || ownerPushSender(services);
      let complete = true;
      // With nobody to send to, alerts wait in the queue instead of using up their attempts.
      for (const collection of selected.nobody ? [] : [OWNER_URGENT_EVENT_COLLECTION, OWNER_EVENT_COLLECTION]) {
        const due = await db.collection(collection).where('nextAttemptAtMs', '<=', now())
          .orderBy('nextAttemptAtMs', 'asc').limit(SEND_LIMIT).get();
        for (const doc of due.docs) {
          if (now() - started >= RUN_BUDGET_MS - 8000) { complete = false; break; } // One delivery takes at most OWNER_DELIVERY_TIMEOUT_MS; the runner allows 60 s.
          const delivery = await deliverOwnerEvent(services, config, device, doc.id, { now, send, collection, timeoutMs: OWNER_DELIVERY_TIMEOUT_MS, readDevice: readOwnerDevice });
          if (['RETRY_SCHEDULED', 'MANUAL_REQUIRED', 'OUTCOME_UNKNOWN'].includes(delivery.code)) undelivered++;
          if (delivery.code === 'PROVIDER_ACCEPTED') result.accepted++;
          else if (delivery.code === 'RETRY_SCHEDULED') result.retryScheduled++;
          else if (['MANUAL_REQUIRED', 'OUTCOME_UNKNOWN', 'EVENT_INVALID'].includes(delivery.code)) result.needsOperator++;
        }
      }
      delivered = complete;
      if (config.language === 'ko' && now() - started < VIEW_BUDGET_MS) {
        // After the other alerts have gone out, so a slow read holds none of them back; the next run sends it. One that cannot be read or queued waits.
        try { await queueMailDigest(db, control, config, device, inboxConfigs, now, token); } catch { result.digest = 'RETRY'; }
      }
      phase = 'CLEANUP';
      cleaned = true;
      result.removed = await cleanupExpired(db, config, now, withinBudget);
    }
    if (selected.nobody) return { ...result, ok: false, code: 'OWNER_DEVICE_REQUIRED', phase: 'DEVICE' };
    return result.code === 'PARTIAL_SOURCE_FAILURE' ? { ...result, phase: 'SOURCES' } : result;
  } catch {
    // Static code only: SDK errors can contain document paths, endpoint URLs or keys.
    return { ...result, ok: false, code: 'OWNER_SWEEP_FAILED', phase };
  } finally {
    // A run that stops early (no phone, refused handover, unreadable control) repeats every five minutes and would
    // otherwise keep expired rows past the retention period. Never changes the result.
    if (services && !cleaned) {
      try { await cleanupExpired(services.db, config, now, withinBudget); } catch { /* The next run tries again. */ }
    }
    if (control?.ref && services) {
      try {
        await services.db.runTransaction(async (tx) => {
          const snap = await tx.get(control.ref);
          if (snap.data()?.lockToken === token) {
            // Alerts in a row that did not get through; one that did starts the count again.
            const failures = result.accepted ? 0 : Math.min(1_000_000, (snap.data().deliveryFailures || 0) + undelivered);
            tx.update(control.ref, { lockUntilMs: 0, ...(delivered ? { deliveryCheckedAtMs: now() } : {}),
              ...(result.accepted || undelivered ? { deliveryFailures: failures } : {}) });
          }
        });
      } catch { /* Expiring lease remains recoverable; no raw error logging. */ }
    }
  }
}

export default async function handler(req, res) {
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  const authorized = await verifyCronRequest(req);
  if (!authorized.ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const config = readOwnerNotificationConfig(process.env);
  if (config.enabled) logger.info('[owner-push-auth]', inspectVapidPair(config.publicKey, config.privateKey));
  const result = await ownerNotificationSweepTask();
  if (!result.ok || result.code === 'PARTIAL_SOURCE_FAILURE') {
    logger.warn('[owner-notification-sweep]', ownerSweepDiagnostic(result));
  }
  return res.status(result.ok ? 200 : 503).json(result);
}
