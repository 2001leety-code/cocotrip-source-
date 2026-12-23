import { readOwnerNotificationConfig } from './_shared/owner-notification-policy.js';
import { isOwnerInstallationId, returnHeldOwnerAlert } from './_shared/owner-native-push.js';

/**
 * CocoTrip Control calls this when an alert reached the phone but could not show, because the owner had switched the
 * app's alerts off. No sign-in: the app has none. A request does nothing unless it names the linked installation, and
 * then it can only put that one alert back into the queue and end the link, so that Chrome receives them.
 */
export const config = { runtime: 'nodejs' };
export const maxDuration = 15;

function parse(req) {
  const type = String(req.headers?.['content-type'] || '');
  if (!/^application\/json(?:\s*;|$)/i.test(type)) return null;
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw), 'utf8') > 512) return null;
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return input && Object.keys(input).length === 2 && isOwnerInstallationId(input.installationId)
      && typeof input.tag === 'string' && /^owner-[a-z0-9-]{1,80}$/.test(input.tag) ? input : null;
  } catch { return null; }
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('owner-app-held');
}

export function createOwnerAppHeldHandler({ loadDb = defaultLoadDb, env = process.env, now = Date.now } = {}) {
  return async (req, res) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return answer(405, { ok: false });
    const input = parse(req);
    if (!input) return answer(400, { ok: false });
    try {
      const ownerConfig = readOwnerNotificationConfig(env);
      const db = ownerConfig.enabled && await loadDb();
      if (!db) return answer(503, { ok: false });
      // The same answer for a wrong and a right installation: a caller learns nothing.
      await returnHeldOwnerAlert({ db }, ownerConfig, input, now());
      return answer(200, { ok: true });
    } catch { return answer(503, { ok: false }); }
  };
}
export default createOwnerAppHeldHandler();
