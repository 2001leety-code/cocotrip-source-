import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { commitAdminWebchatReply, listAdminWebchatSessions, parseAdminWebchatReply, parseWebchatTurn, readAdminWebchatDetail, setWebchatTurn } from './_shared/adminWebchatInbox.js';
import { AI_REST_FLAG, guestCanRead } from './_shared/guest-messenger.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
export const maxDuration = 30; // 답장 뒤 12초를 기다렸다가 손님 폰에 알린다(guest-reply-alert.js)
export const config = { runtime: 'nodejs' };
const METHODS = 'GET, POST, OPTIONS';
const MAX_BODY_BYTES = 20 * 1024;
function send(req, res, status, body) { res.writeHead(status, { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' }) }); return res.end(JSON.stringify(body)); }
function requestOrigin(req) { return req.headers?.origin || req.headers?.Origin || ''; }
function originAllowed(req) { const origin = requestOrigin(req); return !origin || isAdminCorsOriginAllowed(origin); }
const parseBody = body => parseAdminWebchatReply(body) || parseWebchatTurn(body);
function requestBody(req) {
  const contentType = req.headers?.['content-type'] || req.headers?.['Content-Type'] || '';
  if (!/^application\/json(?:\s*;|$)/i.test(String(contentType))) return null;
  const length = req.headers?.['content-length'] || req.headers?.['Content-Length'];
  if (length !== undefined && (!/^\d+$/.test(String(length)) || !Number.isSafeInteger(Number(length)) || Number(length) > MAX_BODY_BYTES)) return null;
  try {
    if (Buffer.isBuffer(req.body) && req.body.length > MAX_BODY_BYTES) return null;
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (typeof raw === 'string') {
      if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return null;
      return parseBody(JSON.parse(raw));
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    // Vercel may have already decoded JSON. Re-encode solely to apply the same
    // complete UTF-8 byte limit rather than trusting Content-Length.
    if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MAX_BODY_BYTES) return null;
    return parseBody(raw);
  } catch { return null; }
}
function requestedSessionId(req) {
  try {
    const raw = String(req.url || '/');
    if (!raw.startsWith('/') || raw.startsWith('//')) return { invalid: true };
    const url = new URL(raw, 'https://cocotripkr.com');
    const entries = [...url.searchParams.entries()];
    if (!entries.length) return { sessionId: '' };
    if (entries.length !== 1 || entries[0][0] !== 'sessionId' || !entries[0][1]) return { invalid: true };
    return { sessionId: entries[0][1] };
  } catch { return { invalid: true }; }
}
async function defaultLoadDb() {
  // firebase-admin.js bootstraps a Firestore app while loading. Keep this after
  // verified admin auth and request validation, matching admin-external-inbox.
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-webchat-inbox');
}
async function defaultTellGuest(sessionId) {
  const { tellGuestLater } = await import('./_shared/chat-relay.js');
  tellGuestLater(sessionId);
}
export function createAdminWebchatInboxHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, now = Date.now, tellGuest = defaultTellGuest } = {}) {
  return async (req, res) => {
    if (!originAllowed(req)) return send(req, res, 403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' })); return res.end(); }
    if (!['GET', 'POST'].includes(req.method)) return send(req, res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth.ok || typeof auth.uid !== 'string' || !auth.uid.trim()) return send(req, res, auth.status || 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const request = req.method === 'POST' ? requestBody(req) : requestedSessionId(req);
      if (!request || request.invalid) return send(req, res, 400, { ok: false, code: 'INVALID_REQUEST' });
      const db = await loadDb();
      if (!db) return send(req, res, 503, { ok: false, code: 'CHAT_UNAVAILABLE' });
      const nowMs = now();
      if (req.method === 'GET' || request.turn) {
        const aiRests = await getFailClosedRuntimeFlag(db, AI_REST_FLAG);
        const result = request.turn ? await setWebchatTurn({ db, input: request, nowMs, aiRests })
          : request.sessionId ? await readAdminWebchatDetail(db, request.sessionId, nowMs, aiRests) : { ok: true, data: await listAdminWebchatSessions(db, nowMs, aiRests) };
        return result.ok ? send(req, res, 200, result) : send(req, res, 404, { ok: false, code: result.code });
      }
      if (!await guestCanRead(db, request.sessionId, nowMs)) return send(req, res, 409, { ok: false, code: 'GUEST_CANNOT_READ' });
      const result = await commitAdminWebchatReply({ db, actorUid: auth.uid, input: request, nowMs });
      if (result.ok) {
        if (!result.replay) await tellGuest(request.sessionId).catch(() => {}); // 답장은 이미 저장됐다: 알림이 실패해도 결과는 그대로다
        return send(req, res, result.replay ? 200 : 201, { ok: true, data: result.data });
      }
      return send(req, res, result.code === 'INVALID_REQUEST' ? 400 : result.code === 'STALE_THREAD' || result.code === 'REQUEST_CONFLICT' ? 409 : 404, { ok: false, code: result.code });
    } catch { return send(req, res, 503, { ok: false, code: 'CHAT_UNAVAILABLE' }); }
  };
}
export default createAdminWebchatInboxHandler();
