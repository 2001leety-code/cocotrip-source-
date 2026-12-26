/** GET /api/admin-manual-gaps — questions the bot could not answer from the manual. Admin only, reads only. */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { listManualGaps } from './_shared/manual-gaps.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };
const METHODS = 'GET, OPTIONS';

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-manual-gaps');
}

export function createAdminManualGapsHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb } = {}) {
  return async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: METHODS, headers: 'Authorization' }) }); return res.end(JSON.stringify(body)); };
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: 'Authorization' })); return res.end(); }
    if (req.method !== 'GET') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth.ok || !auth.uid) return send(auth.status || 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const db = await loadDb();
      if (!db) return send(503, { ok: false, code: 'UNAVAILABLE' });
      return send(200, { ok: true, data: await listManualGaps(db) });
    } catch { return send(503, { ok: false, code: 'UNAVAILABLE' }); }
  };
}
export default createAdminManualGapsHandler();
