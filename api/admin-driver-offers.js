/**
 * POST /api/admin-driver-offers (2026-12-23) — 관리자가 기사님 배차 링크를 만든다. 아무에게도 보내지 않고 링크만 돌려준다.
 *
 * Auth: 관리자 토큰(verifyAdminToken)
 * Body: { orderID, drivers: [{ name, vehicle?, chatId? }], minutes? }   minutes = 답할 시간, 안 적으면 30
 * 200 : { ok, data: { expiresAtMs, offers: [{ driverName, url, message }] } }   message = 카톡에 붙일 글(지역 이름까지만)
 * 링크의 열쇠는 이 응답에만 있다. 저장하는 것은 해시라서 잃어버리면 새로 만든다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { captureError } from './_shared/sentry.js';
import { createDriverOffers } from './_shared/driver-offer.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const STATUS = { NOT_FOUND: 404, NOT_DISPATCHABLE: 409, ALREADY_ACCEPTED: 409 };

export default async function handler(req, res) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'POST, OPTIONS' }) };
  const send = (status, payload) => { res.writeHead(status, headers); return res.end(payload ? JSON.stringify(payload) : undefined); };
  if (req.method === 'OPTIONS') return send(200);
  if (req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return send(auth.status || 401, { ok: false, error: auth.error, code: 'AUTH_FAILED' });

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { orderID, drivers, minutes } = body || {};
    const db = initAdminDb('admin-driver-offers');
    if (!db) throw new Error('Firestore unavailable');
    const made = await createDriverOffers({ db, orderID, drivers, minutes, origin: publicSiteOrigin() });
    if (!made.ok) return send(STATUS[made.code] || 400, made);
    return send(200, { ok: true, data: { expiresAtMs: made.expiresAtMs, offers: made.offers } });
  } catch (err) {
    console.error('[admin-driver-offers] failed:', err.message);
    await captureError(err, { route: '/api/admin-driver-offers', method: 'POST' });
    return send(500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
