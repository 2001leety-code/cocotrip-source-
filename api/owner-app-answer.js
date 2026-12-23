import { readOwnerNotificationConfig } from './_shared/owner-notification-policy.js';
import { isOwnerInstallationId, answerFromOwnerApp } from './_shared/owner-native-push.js';

/**
 * CocoTrip Control answers here whether a message showed on the phone, and learns whether alerts go to it. No sign-in: the
 * app has none. A request does nothing unless it names an installation that the owner's record knows. Then it can only
 * finish a switch that the signed-in owner confirmed minutes ago, or put one alert back into the queue and end the link.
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
    return input && Object.keys(input).length === 5 && typeof input.shown === 'boolean' && typeof input.able === 'boolean'
      && typeof input.send === 'string' && /^[a-z0-9-]{0,64}$/.test(input.send) && isOwnerInstallationId(input.installationId)
      && typeof input.tag === 'string' && /^owner-[a-z0-9-]{1,80}$/.test(input.tag) ? input : null;
  } catch { return null; }
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('owner-app-answer');
}

export function createOwnerAppAnswerHandler({ loadDb = defaultLoadDb, env = process.env, now = Date.now } = {}) {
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
      const result = await answerFromOwnerApp({ db }, ownerConfig, input, now());
      return result.later ? answer(503, { ok: false }) : answer(200, { ok: true, linked: result.linked });
    } catch { return answer(503, { ok: false }); }
  };
}
export default createOwnerAppAnswerHandler();
