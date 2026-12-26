/**
 * /api/driver-home (2026-12-25) — 배차 바로가기(/driver). 초대한 구글 계정의 기사님만.
 *
 * Auth: Authorization: Bearer <Firebase ID token> + dispatch_members 명단 + 스위치 dispatch_app_enabled(꺼져 있으면 404 OFF)
 * GET                               → { name, company?, phones: [알림을 켠 폰의 이름], offers: [{ id, state: 'open' | 'accepted', msLeft, summary, sender? }] }   손님 정보와 금액은 없다
 *                                     company = 배차를 올리는 사장님(스위치 partner_dispatch_enabled), sender = 다른 회사가 보낸 배차
 *                                     아직 동의하지 않았으면 { name, company?, consent: { text, declined, code? } } 뿐이고 아무것도 적지 않는다. 배차도 없다. text = 보일 글의 판
 *                                     code = 처음이라 확인 번호를 적어야 한다. 그때는 이름과 회사도 주지 않는다: 메일 주소만 이어받은 다른 분일 수 있다
 * POST { action: 'agree', text, code? } → {}    본 글의 판이 지금 것일 때만. 이때부터 계정 번호와 로그인 표시를 적는다. 다르면 409 TEXT_CHANGED
 * POST { action: 'decline', code? } → {}        카카오톡 링크로 받겠다는 뜻만 적고, 있던 계정 번호와 알림 주소를 지운다
 *   code = 운영자가 초대할 때 알려 드린 여섯 자리. 틀리면 403 WRONG_CODE, 다섯 번 틀렸으면 403 CODE_LOCKED(운영자가 새로 만들어야 한다)
 *   동의 전의 그 밖의 부름은 403 CONSENT
 * POST { action: 'open', offerId }  → { url }   이 기사님의 배차만. url 의 임시 열쇠는 이 답에만 있다
 * POST { action: 'leave', phone? }   → {}        이 브라우저의 로그인 표시를 지우고 이 폰의 배차 알림을 끈다. 로그아웃하기 바로 전에 부른다
 * POST { action: 'alerts', phone: { endpoint, keys } } → {}   이 폰의 배차 알림을 켠다. 구글과 애플이 전하는 주소만(아니면 400 PUSH_NOT_SUPPORTED)
 * POST { action: 'quiet', phone }    → {}        이 폰의 배차 알림만 끈다. phone = 주소의 이름(GET 의 phones 에 있는 것). 사이트의 다른 알림은 그대로다
 * 초대한 메일 주소를 다른 구글 계정이 이어받았으면 403 OTHER_ACCOUNT
 * 들어온 답은 로그인 표시(쿠키)를 심고, 들어오지 못한 답은 지운다. 임시 열쇠는 이 표시가 있는 브라우저에서만 열린다(dispatch-member-keys.js)
 * POST { action: 'test' }           → { sent }  본인 폰에 시험 알림을 보낸다. 0 이면 켠 폰이 없다
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { captureError } from './_shared/sentry.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { agreedTo, CONSENT_TEXT, DISPATCH_APP_FLAG, sessionCookie, sessionOf } from './_shared/dispatch-member-keys.js';
import { agreeMember, declineMember, endSession, addPhone, dropPhones, keepSession, livePhones, memberById, memberOfLogin, pushDispatch } from './_shared/dispatch-members.js';
import { makeOfferPass, memberOffers } from './_shared/driver-offer.js';
import { memberPartnerOffers, partnerOn } from './_shared/partner-dispatch.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, POST, OPTIONS' }) };
  const send = (status, payload) => { res.writeHead(status, headers); return res.end(payload ? JSON.stringify(payload) : undefined); };
  if (req.method === 'OPTIONS') return send(200);
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  try {
    const db = initAdminDb('driver-home');
    if (!db) throw new Error('Firestore unavailable');
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { action, offerId, text, phone, code } = body || {};
    const leaving = req.method === 'POST' && action === 'leave'; // 스위치를 끈 뒤에도 로그아웃은 된다
    if (!leaving && !(await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG))) return send(404, { ok: false, code: 'OFF' });
    const session = sessionOf(req);
    const forget = () => { headers['Set-Cookie'] = sessionCookie(''); };
    const auth = await verifyUserToken(req);
    if (!auth.ok) { forget(); return send(auth.status, { ok: false, code: 'AUTH_FAILED' }); }
    const member = await memberOfLogin(db, auth);
    if (!member) { forget(); return send(403, { ok: false, code: 'NOT_INVITED' }); }
    if (member.otherPerson) { forget(); return send(403, { ok: false, code: 'OTHER_ACCOUNT' }); }
    if (leaving) {
      if (member.uid) await endSession(db, member, session, auth.loginAt, String(phone || '')); // 로그아웃한 폰에 배차가 계속 뜨지 않게 알림도 함께 지운다
      forget();
      return send(200, { ok: true, data: {} });
    }
    const partner = await partnerOn(db);
    const kind = partner && member.company ? 'partner' : 'driver';
    if (req.method === 'POST' && action === 'agree') {
      if (text !== CONSENT_TEXT[kind]) return send(409, { ok: false, code: 'TEXT_CHANGED' });
      const why = await agreeMember(db, { id: member.id, auth, text, code });
      if (why) { forget(); return send(403, { ok: false, code: why }); }
      return send(200, { ok: true, data: {} });
    }
    if (req.method === 'POST' && action === 'decline') {
      const why = await declineMember(db, { id: member.id, auth, code });
      forget();
      if (why) return send(403, { ok: false, code: why });
      return send(200, { ok: true, data: {} });
    }
    if (!agreedTo(member, kind)) {
      if (req.method !== 'GET') return send(403, { ok: false, code: 'CONSENT' });
      const consent = { text: CONSENT_TEXT[kind], declined: !!member.declinedAtMs };
      if (!member.who) return send(200, { ok: true, data: { name: '', consent: { ...consent, code: true } } });
      return send(200, { ok: true, data: { name: member.name, consent, ...(kind === 'partner' ? { company: member.company } : {}) } });
    }
    const fresh = await keepSession(db, member, session, auth.loginAt);
    if (fresh) headers['Set-Cookie'] = sessionCookie(fresh);

    const [ours, theirs] = await Promise.all([memberOffers({ db, memberId: member.id }), partner ? memberPartnerOffers({ db, memberId: member.id }) : []]);
    if (req.method === 'GET') {
      const phonesNow = livePhones((await memberById(db, member.id)) || {}); // 방금 늘린 로그인까지 본다
      const offers = [...ours, ...theirs].sort((a, b) => (a.state === b.state ? 0 : a.state === 'open' ? -1 : 1));
      return send(200, { ok: true, data: { name: member.name, phones: phonesNow.map((one) => one.id), offers, ...(partner && member.company ? { company: member.company } : {}) } });
    }

    if (action === 'alerts') {
      const done = await addPhone(db, { id: member.id, uid: auth.uid, loginAt: auth.loginAt, phone, browser: req.headers['user-agent'] });
      return done.ok ? send(200, { ok: true, data: {} }) : send(400, { ok: false, code: done.code });
    }
    if (action === 'quiet') {
      await dropPhones(db, member.id, [String(phone || '')]);
      return send(200, { ok: true, data: {} });
    }
    if (action === 'test') {
      const { sent } = await pushDispatch(db, member, { title: '시험 알림이에요', body: '새 배차도 이렇게 와요.', url: '/driver', tag: 'dispatch-test' });
      return send(200, { ok: true, data: { sent } });
    }
    if (action !== 'open') return send(400, { ok: false, code: 'INVALID_ACTION' });
    const isPartner = theirs.some((one) => one.id === offerId);
    if (!isPartner && !ours.some((one) => one.id === offerId)) return send(404, { ok: false, code: 'NOT_FOUND' });
    return send(200, { ok: true, data: { url: `/driver/offer#t=${await makeOfferPass({ db, offerId, memberId: member.id, partner: isPartner })}` } });
  } catch (err) {
    console.error('[driver-home] failed:', err.message);
    await captureError(err, { route: '/api/driver-home', method: req.method });
    return send(500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
