import { externalInboxConfigs } from './_shared/adminExternalInboxRead.js';
import { TYPED_MAX, keepTypedReply, ownerAlertDetail } from './_shared/owner-alert-detail.js';
import { isOwnerInstallationId } from './_shared/owner-native-push.js';
import { readOwnerNotificationConfig } from './_shared/owner-notification-policy.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';

/**
 * CocoTrip Control asks here for the words of an alert that just reached the phone: who wrote, what, in Korean, and the buttons under it.
 * Google (FCM) carries only the short text without guest details; this answer goes straight from our server to the app.
 *   POST { installationId, tag, send }         → { ok, open?, title?, body?, actions? }
 *   POST { installationId, tag, send, reply }  → { ok, open }   Korean text typed into the alert, kept for the signed-in reply screen. Nothing is sent to a guest.
 * No sign-in: the app has none. The proof is the phone that receives alerts now and the number of this one delivery (owner-alert-detail.js).
 */
export const config = { runtime: 'nodejs' };
export const maxDuration = 20;
const MAX_BYTES = 12_000;
const TRANSLATE_MS = 9000;

function parse(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers?.['content-type'] || ''))) return null;
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw), 'utf8') > MAX_BYTES) return null;
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const typed = input && Object.hasOwn(input, 'reply');
    if (!input || Object.keys(input).length !== (typed ? 4 : 3) || !isOwnerInstallationId(input.installationId)
      || typeof input.tag !== 'string' || !/^owner-[a-f0-9]{64}$/.test(input.tag)
      || typeof input.send !== 'string' || !/^[a-z0-9-]{16,64}$/.test(input.send)) return null;
    return !typed || (typeof input.reply === 'string' && input.reply.trim() !== '' && input.reply.length <= TYPED_MAX) ? input : null;
  } catch { return null; }
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('owner-app-alert');
}
/** The same translator as the reply screens, with a daily count of its own. */
async function defaultTranslate(text) {
  const [{ translateAll }, { createLlmModel }] = await Promise.all([import('./admin-reply-korean.js'), import('./_shared/llm/index.js')]);
  const [korean] = await translateAll([text], 'Korean', (model, context) => createLlmModel(model, { ...context, stage: 'owner_alert', ledger: 'owner_alert', timeoutMs: TRANSLATE_MS }));
  return korean;
}

export function createOwnerAppAlertHandler({ loadDb = defaultLoadDb, env = process.env, now = Date.now, translate = defaultTranslate, readFlag = getFailClosedRuntimeFlag } = {}) {
  return async (req, res) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return answer(405, { ok: false });
    const input = parse(req);
    if (!input) return answer(400, { ok: false });
    try {
      const ownerConfig = readOwnerNotificationConfig(env);
      const db = ownerConfig.enabled && await loadDb();
      if (!db) return answer(503, { ok: false });
      const at = now();
      const found = input.reply === undefined
        ? await ownerAlertDetail({ db }, ownerConfig, input, at, { translate, configs: externalInboxConfigs(env, at), flag: (key) => readFlag(db, key) })
        : await keepTypedReply({ db }, ownerConfig, input, at);
      return found ? answer(200, { ok: true, ...found }) : answer(404, { ok: false });
    } catch { return answer(503, { ok: false }); } // Never the error: it can quote a guest.
  };
}
export default createOwnerAppAlertHandler();
