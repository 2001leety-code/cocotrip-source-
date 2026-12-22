import { OWNER_ROTATING_SOURCES, OWNER_SOURCES, isOwnerAdmin, openOwnerCursor, ownerHash, previousOwnerDevices,
  sealOwnerCursor, standaloneStartMs, timeAtMs, timeToMs,
  validateOwnerSubscription } from './owner-notification-policy.js';
import { OWNER_CONTROL_COLLECTION } from './owner-notification-delivery.js';
import { ownerNotificationTestControlId, readOwnerTestAttempts } from './owner-notification-test.js';
import { inspectVapidPair } from './owner-vapid-diagnostics.js';

/**
 * The test ledger under the new subscription. Absent on a first handover. After switching back to an earlier phone it is
 * the older copy of the same history: carry on only when every attempt in it is already part of the current history.
 */
function testHistoryContinues(snap, config, attempts, now) {
  if (!snap.exists) return true;
  const existing = readOwnerTestAttempts(snap, config, now);
  const known = new Set(attempts.map(item => item.requestId));
  return Boolean(existing) && existing.every(item => known.has(item.requestId));
}

/**
 * Explicit device cutover only: the control row must still be bound to the named previous subscription. Never resets
 * progress, sends, or edits subscriptions. The event ledgers stay as they are, however long they are: the previous binding
 * is recorded, and the sweep uses it to recognise what was already sent and to deliver what was still waiting.
 */
export async function reconnectOwnerNotificationDevice({ db, auth }, config, previousId, now) {
  const previous = typeof previousId === 'string' ? previousId.trim() : '';
  if (!config?.enabled || !previous || previous === config.subscriptionId || previous.length > 512
    || !previous.startsWith(`${config.uid}_`) || /[\s/\u0000-\u001f\u007f]/.test(previous)
    || !Number.isSafeInteger(now) || now <= 0) return { code: 'RECONNECT_NOT_AUTHORIZED' };
  if (!inspectVapidPair(config.publicKey, config.privateKey).pairMatches) return { code: 'RECONNECT_KEYS_INVALID' };
  try {
    if (!isOwnerAdmin(await auth.getUser(config.uid), config)) return { code: 'OWNER_DEVICE_REQUIRED' };
    const prior = { ...config, subscriptionId: previous,
      scope: ownerHash('owner-notifications-v1', config.uid, previous, config.language, config.retentionDays) };
    const control = db.collection(OWNER_CONTROL_COLLECTION).doc('v1');
    const oldTest = db.collection(OWNER_CONTROL_COLLECTION).doc(ownerNotificationTestControlId(prior));
    const newTest = db.collection(OWNER_CONTROL_COLLECTION).doc(ownerNotificationTestControlId(config));
    return await db.runTransaction(async tx => {
      // Read everything before writing, including both live device records and test claims.
      const stateSnap = await tx.get(control);
      const oldDeviceSnap = await tx.get(db.collection('push_subscriptions').doc(previous));
      const newDeviceSnap = await tx.get(db.collection('push_subscriptions').doc(config.subscriptionId));
      const oldTestSnap = await tx.get(oldTest);
      const newTestSnap = await tx.get(newTest);
      const oldDevice = oldDeviceSnap.exists && validateOwnerSubscription(previous, oldDeviceSnap.data(), prior);
      const newDevice = newDeviceSnap.exists && validateOwnerSubscription(config.subscriptionId, newDeviceSnap.data(), config);
      if (!oldDevice || !newDevice || newDeviceSnap.data().vapidPublicKey !== config.publicKey) return { code: 'OWNER_DEVICE_REQUIRED' };
      const state = stateSnap.exists && stateSnap.data();
      if (!state || state.version !== 1 || state.scope !== prior.scope || state.deviceHash !== oldDevice.deviceHash
        || state.sourceSchemaVersion !== 2
        || !Number.isSafeInteger(state.activatedAtMs) || state.activatedAtMs <= 0 || state.activatedAtMs > now
        || !Number.isSafeInteger(state.lockUntilMs) || state.lockUntilMs < 0
        || !Number.isInteger(state.nextSource) || state.nextSource < 0 || state.nextSource >= OWNER_ROTATING_SOURCES.length) {
        return { code: 'RECONNECT_CONTROL_MISMATCH' };
      }
      if (state.lockUntilMs > now) return { code: 'BUSY' };
      const previousDevices = previousOwnerDevices(state, config, now);
      if (!previousDevices) return { code: 'RECONNECT_CONTROL_MISMATCH' };
      const attempts = readOwnerTestAttempts(oldTestSnap, prior, now);
      if (!attempts || attempts.some(item => ['SENDING', 'OUTCOME_UNKNOWN'].includes(item.outcome))
        || !testHistoryContinues(newTestSnap, config, attempts, now)) {
        return { code: 'RECONNECT_HISTORY_REQUIRES_REVIEW' };
      }
      const cursors = {};
      for (const spec of OWNER_SOURCES) {
        // The first sweep after an upgrade may be this handover, before a standalone source has a cursor.
        const cursor = spec.standalone && state.cursors?.[spec.name] === undefined
          ? { time: timeAtMs(standaloneStartMs(state, now), spec.numericTime), id: null } : openOwnerCursor(state.cursors?.[spec.name], prior, spec.name);
        if (timeToMs(cursor.time) < state.activatedAtMs || timeToMs(cursor.time) > now) return { code: 'CURSOR_INVALID' };
        cursors[spec.name] = sealOwnerCursor(cursor, config, spec.name);
      }
      // Only the recipient binding and encryption context change. Preserve cutover and all progress.
      tx.update(control, { scope: config.scope, deviceHash: newDevice.deviceHash, cursors,
        previousDevices: [...previousDevices, { scope: prior.scope, deviceHash: oldDevice.deviceHash, completedAtMs: now }],
        lockUntilMs: 0, lockToken: '', deviceMigration: { version: 1, fromScope: prior.scope, completedAtMs: now } });
      if (attempts.length) tx.set(newTest, { version: 1, scope: config.scope, attempts });
      return { code: 'DEVICE_RECONNECTED', preservedSources: OWNER_SOURCES.length, preservedTests: attempts.length };
    });
  } catch {
    // Includes failed authentication/decryption/transactions. Never expose keys or reset cursors.
    return { code: 'RECONNECT_UNAVAILABLE' };
  }
}
