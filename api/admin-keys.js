/**
 * GET/POST /api/admin-keys — 운영자 화면을 등록한 기기에서만 열기 (2026-12-27).
 *   GET          : 잠금이 켜져 있는지, 이 로그인이 열려 있는지. 기기 목록은 열려 있을 때만.
 *   POST { op }  : 등록, 열기, 비상 번호, 켜고 끄기 (control-keys.js).
 * 운영자 본인 계정(ADMIN_EMAIL)만. 잠금을 푸는 문이라 여기만 잠금 확인을 건너뛴다.
 * 환경값 CONTROL_LOCK_ENABLED=true 가 아니면 { enabled: false } 만 돌려주고 아무것도 읽지 않는다.
 */
import { getAuth } from 'firebase-admin/auth';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { createControlKeys, KeyError } from './_shared/control-keys.js';
import { controlLockEnabled } from './_shared/control-lock.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminApp, initAdminDb } from './_shared/firebase-admin.js';
import { notify } from './_shared/notify.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

const OPS = {
  'register-start': (keys, owner, req, body) => keys.registerStart(owner, req, body),
  'register-finish': (keys, owner, req, body) => keys.registerFinish(owner, req, body),
  'unlock-start': (keys, owner, req) => keys.unlockStart(owner, req),
  'unlock-finish': (keys, owner, req, body) => keys.unlockFinish(owner, req, body),
  touch: (keys, owner) => keys.touch(owner),
  close: (keys, owner) => keys.close(owner),
  pair: (keys, owner) => keys.pair(owner),
  'make-codes': (keys, owner) => keys.makeCodes(owner),
  'confirm-codes': (keys, owner, _req, body) => keys.confirmCodes(owner, body),
  'use-code': (keys, owner, _req, body) => keys.useCode(owner, body),
  remove: (keys, owner, _req, body) => keys.remove(owner, body),
  'turn-on': (keys, owner) => keys.turnOn(owner),
  'turn-off': (keys, owner) => keys.turnOff(owner),
};

export default async function handler(req, res) {
  const headers = { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, POST, OPTIONS', headers: 'Authorization, Content-Type' }) };
  const send = (status, body) => { res.writeHead(status, headers); return res.end(JSON.stringify(body)); };
  if (req.method === 'OPTIONS') return send(200, {});
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyAdminToken(req, { skipControlLock: true });
  if (!auth.ok) return send(auth.status || 401, { ok: false, code: 'NOT_SIGNED_IN' });
  const mine = (process.env.ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || '').toLowerCase().trim();
  if (!mine || auth.email !== mine) return send(403, { ok: false, code: 'NOT_OWNER' });
  if (!controlLockEnabled()) return req.method === 'GET' ? send(200, { ok: true, enabled: false }) : send(404, { ok: false, code: 'NOT_READY' });

  try {
    const db = initAdminDb('admin-keys');
    if (!db) return send(503, { ok: false, code: 'UNAVAILABLE' });
    const keys = createControlKeys({
      db,
      mintToken: (uid, claims) => getAuth(initAdminApp() || undefined).createCustomToken(uid, claims),
      alert: (text) => notify('admin', text, { ownerAlert: null }),
    });
    const owner = { uid: auth.uid, ctl: auth.ctl };
    if (req.method === 'GET') return send(200, { ok: true, ...(await keys.status(owner)) });
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
    const op = body && typeof body.op === 'string' && Object.hasOwn(OPS, body.op) ? OPS[body.op] : null;
    if (!op) return send(400, { ok: false, code: 'UNKNOWN_OP' });
    return send(200, { ok: true, ...(await op(keys, owner, req, body)) });
  } catch (err) {
    if (err instanceof KeyError) return send(err.status, { ok: false, code: err.code });
    console.error('[admin-keys] failed:', err?.code || err?.name || 'unknown');
    return send(503, { ok: false, code: 'UNAVAILABLE' });
  }
}
