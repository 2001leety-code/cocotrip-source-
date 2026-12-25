/**
 * /api/partner-dispatch (2026-12-25) — 초대한 사장님이 자기 배차를 올리고, 보고, 거둔다.
 *
 * Auth: Authorization: Bearer <Firebase ID token> + dispatch_members 의 company + 스위치 두 개(partnerOn). 하나라도 아니면 404 OFF / 403. 개인정보 글에 동의하기 전이면 403 CONSENT
 * GET                                    → { account, company, drivers: [{ id, name, joined }], dispatches: [...] }   자기 회사 것만. account = 이 초대의 번호. 화면이 쓰던 것을 초대마다 가른다
 * POST { action: 'send', account, form, driver, key, againOf? }  → { id, expiresAtMs, text, alerted }   text = 카카오톡으로 보낼 글(링크 포함, 이 답에만 있다)
 *   form = { to, from, pickup, dropoff, date, time, pax, payKrw, payWhen: day|next|month, carrier: rental|bus|taxi, confirmed: carrier 와 같은 값 }
 *   account = 화면을 열 때의 초대 번호. 그 사이 다른 회사로 다시 초대됐으면 ACCOUNT_CHANGED
 *   key = 화면이 만든 값. 답을 못 받아 같은 key 로 다시 보내면 같은 답이 온다. againOf = 다시 올리는 앞 배차의 id
 *   driver = { memberId } 초대한 기사님: 알림이 가고 배차 바로가기에서 답한다. 또는 { name, phone, checked }: 링크로 답한다. checked = 사장님이 "명단에 있는 분도, 초대가 지워진 분도 아니다"라고 확인할 때 본 listNo
 *   지역 칸은 알아본 시, 군, 동네 이름만 남긴다. 못 알아보면 INVALID_AREA
 * POST { action: 'cancel', id }          → { wasAccepted, alerted }
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { captureError } from './_shared/sentry.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { agreedTo } from './_shared/dispatch-member-keys.js';
import { alertMember, memberById, memberOfLogin, tellMember } from './_shared/dispatch-members.js';
import { cancelPartnerDispatch, driversOf, listNoOf, listPartnerDispatches, PARTNER_DISPATCHES, partnerOn, sendPartnerDispatch } from './_shared/partner-dispatch.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const STATUS = { NOT_FOUND: 404, ALREADY_CLOSED: 409, MEMBER_CHANGED: 409, TOO_MANY: 429, STILL_LIVE: 409, SAME_RIDE: 409, ACCOUNT_CHANGED: 409, USE_MEMBER: 409, REMOVED_DRIVER: 409, NOT_INVITED: 403, ALREADY_SENT: 409 };

export default async function handler(req, res) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, POST, OPTIONS' }) };
  const send = (status, payload) => { res.writeHead(status, headers); return res.end(payload ? JSON.stringify(payload) : undefined); };
  if (req.method === 'OPTIONS') return send(200);
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  try {
    const db = initAdminDb('partner-dispatch');
    if (!db) throw new Error('Firestore unavailable');
    if (!(await partnerOn(db))) return send(404, { ok: false, code: 'OFF' });
    const auth = await verifyUserToken(req);
    if (!auth.ok) return send(auth.status, { ok: false, code: 'AUTH_FAILED' });
    const owner = await memberOfLogin(db, auth);
    if (!owner || !owner.company) return send(403, { ok: false, code: 'NOT_INVITED' });
    if (!agreedTo(owner, 'partner')) return send(403, { ok: false, code: 'CONSENT' });

    if (req.method === 'GET') {
      const [drivers, dispatches] = await Promise.all([driversOf(db, owner.id), listPartnerDispatches({ db, ownerId: owner.id })]);
      return send(200, { ok: true, data: { account: owner.id, company: owner.company, listNo: listNoOf(owner), drivers: drivers.map(({ id, name, uid }) => ({ id, name, joined: !!uid })), dispatches } });
    }

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { action, account, form, driver, id, key, againOf } = body || {};
    if (account && account !== owner.id) return send(409, { ok: false, code: 'ACCOUNT_CHANGED' });
    if (action === 'send') {
      const made = await sendPartnerDispatch({ db, owner, form, driver, key, againOf, origin: publicSiteOrigin() });
      if (!made.ok) return send(STATUS[made.code] || 400, made);
      const member = made.memberId && !made.alerted ? await memberById(db, made.memberId) : null;
      const alerted = made.alerted || !!member && await alertMember({ db, member, offerId: made.id, summary: made.summary, expiresAtMs: made.expiresAtMs, company: owner.company });
      if (alerted && !made.alerted) await db.collection(PARTNER_DISPATCHES).doc(made.id).update({ alerted: true }).catch(() => {}); // 못 적어도 알림은 갔다
      return send(200, { ok: true, data: { id: made.id, expiresAtMs: made.expiresAtMs, text: made.text, alerted } });
    }
    if (action === 'cancel') {
      const done = await cancelPartnerDispatch({ db, ownerId: owner.id, id });
      if (!done.ok) return send(STATUS[done.code] || 400, done);
      const member = done.one.memberId ? await memberById(db, done.one.memberId) : null;
      const alerted = await tellMember({ db, member, title: '취소된 배차예요', body: `${owner.company}에서 ${Number(done.one.date.slice(5, 7))}월 ${Number(done.one.date.slice(8, 10))}일 ${done.one.to} 배차를 취소했어요.`, tag: `partner-${id.slice(0, 16)}` });
      return send(200, { ok: true, data: { wasAccepted: done.wasAccepted, alerted } });
    }
    return send(400, { ok: false, code: 'INVALID_ACTION' });
  } catch (err) {
    console.error('[partner-dispatch] failed:', err.message); // 열쇠, 번호, 주소는 남기지 않는다
    await captureError(err, { route: '/api/partner-dispatch', method: req.method });
    return send(500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
