import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { ownerRefSecret } from './_shared/owner-alert-ref.js';
import { dropTypedReply, readTypedReply } from './_shared/owner-alert-detail.js';
import { recentOwnerAlerts } from './_shared/owner-notification-delivery.js';

/**
 * GET: what rang on the owner's phone in the last day and where each one opens. No guest name, contact or message text.
 * GET ?typed=<alert>: the Korean reply the owner typed into that alert on the phone (owner-alert-detail.js), '' when there is none. DELETE ?typed=<alert>: it was sent or dropped.
 */
export const config = { runtime: 'nodejs' };
export const maxDuration = 15;
const OPTIONS = { methods: 'GET, DELETE, OPTIONS', headers: 'Authorization, Content-Type' };

function send(req, res, status, body) {
  res.writeHead(status, { ...buildAdminJsonCors(req, OPTIONS), 'Cache-Control': 'no-store' });
  return res.end(JSON.stringify(body));
}
async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-owner-alerts');
}
export function createAdminOwnerAlertsHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, now = Date.now, env = process.env } = {}) {
  return async (req, res) => {
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(req, res, 403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, OPTIONS)); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'DELETE') return send(req, res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth?.ok || typeof auth.uid !== 'string' || !auth.uid.trim()) return send(req, res, auth?.status || 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const query = new URL(String(req.url || '/'), 'https://cocotripkr.com').searchParams;
      const typed = query.get('typed');
      if ((typed === null && req.method === 'DELETE') || (typed !== null && !/^[a-f0-9]{64}$/.test(typed))) return send(req, res, 400, { ok: false, code: 'INVALID_REQUEST' });
      const db = await loadDb();
      if (!db) return send(req, res, 503, { ok: false, code: 'ALERTS_UNAVAILABLE' });
      if (typed !== null) {
        if (req.method === 'DELETE') { await dropTypedReply({ db }, typed); return send(req, res, 200, { ok: true }); }
        return send(req, res, 200, { ok: true, data: { text: await readTypedReply({ db }, typed, now(), ownerRefSecret(env)) } });
      }
      return send(req, res, 200, { ok: true, data: { alerts: await recentOwnerAlerts({ db }, now(), ownerRefSecret(env)) } });
    } catch { return send(req, res, 503, { ok: false, code: 'ALERTS_UNAVAILABLE' }); }
  };
}
export default createAdminOwnerAlertsHandler();
