/**
 * 기사님 배차 링크 (2026-12-23) — 주소는 /driver/offer#t=<열쇠> (vercel.json rewrite).
 *
 * GET  = 화면 껍데기. 예약 정보도 열쇠도 없다. 몇 번을 열어도 아무것도 바뀌지 않는다.
 * POST = { action: 'view' | 'guest' | 'accept' | 'reject' | 'step', token, device, seen, phone, told?, step? }   phone = 기사님 본인 휴대폰 번호(답할 때만), told = 번호를 저장한다는 말을 보여 줬다 → { ok, data: { state, … } }
 *        손님 정보는 guest 의 답에만 있다.
 *        열쇠(256비트)가 곧 권한이다. 규칙은 _shared/driver-offer.js.
 */
import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { initAdminDb } from './_shared/firebase-admin.js';
import { captureError } from './_shared/sentry.js';
import { notify } from './_shared/notify.js';
import { escapeTelegram as esc } from './_shared/escape.js';
import { memberById, renewSession, tellMember } from './_shared/dispatch-members.js';
import { handlePartnerOffer, partnerNews } from './_shared/partner-dispatch.js';
import { sessionCookie, sessionOf } from './_shared/dispatch-member-keys.js';
import { handleDriverOffer } from './_shared/driver-offer.js';
import { guestDayBeforeNow } from './_crons/guest-day-before.js';
import { settleAlert } from './_shared/after-response.js';
import { stepNews } from './_shared/ride-day.js';
import { payText } from './_shared/driver-pay.js';
import { driverOfferPage } from './_shared/driver-offer-page.js';
import { demoOffer } from './_shared/driver-offer-demo.js';

export const maxDuration = 30; // 수락 뒤 손님 안내 메일이 길면 20초
export const config = { runtime: 'nodejs' };

const PRIVATE = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};
const ACTIONS = new Set(['view', 'guest', 'accept', 'reject', 'step']);

function json(res, status, payload, more = {}) {
  res.writeHead(status, { ...PRIVATE, ...more, 'Content-Type': 'application/json; charset=utf-8' });
  return res.end(JSON.stringify(payload));
}

/** 사장님 배차의 답은 태윤 님이 아니라 올린 사장님께 알린다. */
async function tellOwner(db, { changed, one, id }) {
  const member = await memberById(db, one.ownerId).catch(() => null);
  await tellMember({ db, member, ...partnerNews(changed, one), tag: `partner-${id.slice(0, 16)}` });
}

export default async function handler(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    const nonce = randomBytes(16).toString('base64');
    res.writeHead(200, {
      ...PRIVATE,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    return res.end(req.method === 'HEAD' ? undefined : driverOfferPage(nonce));
  }
  if (req.method !== 'POST') return json(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { action, token, device, seen, phone, told, step } = body || {};
  if (!ACTIONS.has(action)) return json(res, 400, { ok: false, code: 'INVALID_ACTION' });

  if (process.env.VERCEL_ENV === 'preview') {
    const demo = demoOffer(token, action);
    if (demo) return json(res, 200, { ok: true, data: demo });
  }

  try {
    const db = initAdminDb('driver-offer');
    if (!db) throw new Error('Firestore unavailable');
    const session = sessionOf(req);
    const renew = async ({ known }) => { // 배차 알림으로 연 화면이다. 물을 때마다 쓴 것으로 적는다. 못 늘려도 답은 준다
      const fresh = known ? await renewSession(db, token, session).catch(() => '') : '';
      return fresh ? { 'Set-Cookie': sessionCookie(fresh) } : {};
    };
    const { result, changed, nobody, offer } = await handleDriverOffer({ db, FieldValue, action, token, device, seen, phone, told, step, session });
    if (result.state === 'invalid') { // 우리 예약의 링크가 아니면 초대한 사장님이 올린 배차인지 본다
      const partner = await handlePartnerOffer({ db, action, token, device, seen, phone, step, session });
      if (partner.changed) await tellOwner(db, partner);
      return json(res, 200, { ok: true, data: partner.result }, await renew(partner.result));
    }
    // 저장이 끝난 뒤에만 알린다. 알림이 실패해도 수락은 그대로다.
    if (changed === 'step') await notify('dispatch', `🚗 ${esc(offer.driverName)} 기사님이 ${stepNews(step)}\n${esc(offer.orderID)}`).catch((err) => console.warn('[driver-offer] notify 실패:', err.message));
    else if (changed) {
      const text = changed === 'accepted'
        ? `✓ 배차 수락 (링크)\n${esc(offer.orderID)} → ${esc(offer.driverName)}\n기사님 금액 ${payText(offer.payKrw)}`
        : changed === 'locked'
          ? `🔒 배차 링크 잠김\n${esc(offer.orderID)} ← ${esc(offer.driverName)}\n휴대폰 번호가 다섯 번 틀렸어요. 링크를 맞는 기사님께 보냈는지 확인해 주세요.`
          : `✗ 배차 거절 (링크)\n${esc(offer.orderID)} ← ${esc(offer.driverName)}`;
      const alone = nobody ? '\n이제 답할 기사님이 없어요. 다시 배차해 주세요.' : '';
      await notify('dispatch', text + alone, nobody ? { ownerAlert: 'driver_unassigned' } : undefined).catch((err) => console.warn('[driver-offer] notify 실패:', err.message));
      if (changed === 'accepted') await settleAlert(guestDayBeforeNow({ db, id: offer.orderID })); // 떠나기 직전에 바뀐 기사님을 손님께 바로 알린다
    }
    return json(res, 200, { ok: true, data: result }, await renew(result));
  } catch (err) {
    console.error('[driver-offer] failed:', err.message); // 열쇠와 손님 정보는 남기지 않는다
    await captureError(err, { route: '/api/driver-offer', method: 'POST' });
    return json(res, 500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
