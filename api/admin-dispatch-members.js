/**
 * /api/admin-dispatch-members (2026-12-25) — 배차 바로가기에 들어올 기사님을 초대하고 지운다. 아무에게도 보내지 않는다.
 *
 * Auth: 관리자 토큰(verifyAdminToken)
 * GET                                  → { on, partnerOn, members: [{ id, email, name, joined, company, from, sent? }] }   on = 스위치 dispatch_app_enabled
 *   company = 배차를 올리는 사장님, sent = 최근 한 달에 올린 수(내용은 보이지 않는다), from = 이 기사님이 배차를 받는 사장님들
 * POST { action: 'add', email, name, company? }  → 같은 답 + code: { id, number }   처음 들어올 때 적을 확인 번호. 이 답에만 있다. 운영자가 카카오톡으로 알려 드린다
 * POST { action: 'code', id }                    → 같은 답 + code   번호를 새로 만든다(아직 동의한 적 없는 분만)
 * POST { action: 'link', id, ownerId, on }       → 같은 답   기사님과 사장님을 잇거나 끊는다
 *   스위치가 꺼져 있으면 409 OFF(회사 이름이 있으면 사장님 스위치까지): 켜기 전에는 아무 정보도 모으지 않는다. 지우기는 된다
 * POST { action: 'remove', id }        → { on, members }   지우는 순간부터 그 계정은 들어오지 못한다
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { captureError } from './_shared/sentry.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { DISPATCH_APP_FLAG } from './_shared/dispatch-member-keys.js';
import { countPartnerDispatches, partnerOn } from './_shared/partner-dispatch.js';
import { addMember, linkMember, listMembers, removeMember, renewCode } from './_shared/dispatch-members.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, POST, OPTIONS' }) };
  const send = (status, payload) => { res.writeHead(status, headers); return res.end(payload ? JSON.stringify(payload) : undefined); };
  if (req.method === 'OPTIONS') return send(200);
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return send(auth.status || 401, { ok: false, error: auth.error, code: 'AUTH_FAILED' });

  try {
    const db = initAdminDb('admin-dispatch-members');
    if (!db) throw new Error('Firestore unavailable');
    let code;
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const { action, email, name, company, id, ownerId, on } = body || {};
      const ready = action === 'remove' || await (company || action === 'link' ? partnerOn(db) : getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG));
      if (!ready) return send(409, { ok: false, code: 'OFF' });
      const done = action === 'add' ? await addMember(db, { email, name, company }) : action === 'remove' ? await removeMember(db, id) : action === 'link' ? await linkMember(db, { id, ownerId, on }) : action === 'code' ? await renewCode(db, id) : { ok: false, code: 'INVALID_ACTION' };
      if (!done.ok) return send(done.code === 'ALREADY_INVITED' || done.code === 'SAME_NAME' ? 409 : 400, done);
      if (done.code) code = { id: done.id, number: done.code };
    }
    const members = await Promise.all((await listMembers(db)).map(async (one) => (one.company ? { ...one, sent: await countPartnerDispatches({ db, ownerId: one.id }) } : one)));
    return send(200, { ok: true, data: { on: await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG), partnerOn: await partnerOn(db), members, ...(code ? { code } : {}) } });
  } catch (err) {
    console.error('[admin-dispatch-members] failed:', err.message);
    await captureError(err, { route: '/api/admin-dispatch-members', method: req.method });
    return send(500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
