/**
 * /api/admin-driver-offers (2026-12-23) — 관리자가 기사님 배차 링크와 기사 금액표를 다룬다. memberId 를 고른 기사님께만 알림이 가고, 나머지는 아무에게도 보내지 않는다.
 *
 * Auth: 관리자 토큰(verifyAdminToken)
 * GET  ?orderID=…  → { rates, suggestedKrw: number | null, guestTexts: [{ field, label, text, key, price }], preview: { summary, details }, accepted: { driverName, key } | null }   preview = 기사님이 수락 전·뒤에 볼 내용(보내기 전에 운영자가 확인). 표에 맞는 금액. 없으면 null = 비워 두고 운영자가 적는다.
 * GET  ?orderID=…&offer=<offers[].id>  → { text }   이 링크로 지금 보낼 글(링크는 뺀 앞부분). 보내면 안 되면 ''. 글을 복사할 때마다 묻는다.
 * PUT  { rates: [{ area: '서울 명동', krw }] } → { rates }   표 전체를 바꾼다(인천공항에서 편도, 기름값·통행료 포함).
 * POST { orderID, drivers: [{ name, phone, vehicle?, chatId?, memberId? }], payKrw, shown?, lastDay?, trip?, replace?, minutes? }   minutes = 답할 시간, 안 적으면 30
 *   → { expiresAtMs, trip, offers: [{ id, driverName, url, message, alerted? }] }   message = 카톡에 붙일 글(지역 이름과 기사님 금액까지만)
 *   memberId = 배차 바로가기에 초대한 기사님(/api/admin-dispatch-members). 이름까지 명단과 같아야 하고, 링크를 만들면서 그분 폰에 알림을 보낸다. alerted = 알림이 간 폰이 있다. false 면 카톡으로 보내야 한다.
 *     스위치가 꺼졌거나 명단과 다르면 MEMBER_CHANGED — 링크도 만들지 않는다.
 *   phone = 기사님 번호. 여기서는 저장하지 않고 링크를 연 분이 맞는지 볼 때 쓸 해시만 남긴다(기사님이 수락하며 적은 번호는 driver-offer.js 규칙). lastDay = 여러 날 운행의 마지막 날(YYYY-MM-DD).
 *   trip = 마지막 날을 적을 때 본 여행 날짜(앞선 답의 trip 그대로). 안 보내거나 그 사이 예약의 날짜가 바뀌었으면 LAST_DAY_REQUIRED 와 지금의 firstDay, trip 을 돌려주고 아무것도 쓰지 않는다.
 *   replace = GET 의 accepted.key: 운영자가 본 그 배차를 풀고 새로 보낸다. 없으면 ALREADY_ACCEPTED, 그 사이 바뀌었거나 같은 요청이 두 번 오면 DISPATCH_CHANGED. 앞 기사님께는 운영자가 직접 알린다.
 *   shown = guestTexts 에서 운영자가 확인한 글의 key. 보내지 않은 글은 수락한 기사님께도 나가지 않고 "운영자에게 확인"으로 보인다(손님이 낸 금액이 섞여 있을 수 있다).
 *   금액이 없으면 PAY_REQUIRED. 표의 금액을 몰래 쓰지 않는다 — 운영자가 본 금액만 나간다.
 * 링크의 열쇠는 이 응답에만 있다. 저장하는 것은 해시라서 잃어버리면 새로 만든다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { captureError } from './_shared/sentry.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { DISPATCH_APP_FLAG } from './_shared/dispatch-member-keys.js';
import { alertMember, listMembers, memberById } from './_shared/dispatch-members.js';
import { createDriverOffers, dispatchKey, offerDetails, offerGuestTexts, offerSummary, offerTextNow } from './_shared/driver-offer.js';
import { readDriverPayRates, saveDriverPayRates, suggestDriverPay } from './_shared/driver-pay.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const STATUS = { NOT_FOUND: 404, NOT_DISPATCHABLE: 409, ALREADY_ACCEPTED: 409, DISPATCH_CHANGED: 409, MEMBER_CHANGED: 409 };

/** 링크는 이미 만들어졌다 — 여기서 무엇이 잘못돼도 링크는 돌려준다. */
async function alertAll({ db, made, chosen, orderID }) {
  const booking = await db.collection('bookings').doc(String(orderID)).get().catch(() => null);
  return Promise.all(made.offers.map(async ({ memberId, ...offer }) => {
    const member = chosen.get(memberId);
    if (!member) return offer;
    const alerted = !!booking && booking.exists && await alertMember({ db, member, offerId: offer.id, summary: offerSummary(booking.data()), expiresAtMs: made.expiresAtMs });
    return { ...offer, alerted };
  }));
}

export default async function handler(req, res) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, PUT, POST, OPTIONS' }) };
  const send = (status, payload) => { res.writeHead(status, headers); return res.end(payload ? JSON.stringify(payload) : undefined); };
  if (req.method === 'OPTIONS') return send(200);
  if (!['GET', 'PUT', 'POST'].includes(req.method)) return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return send(auth.status || 401, { ok: false, error: auth.error, code: 'AUTH_FAILED' });

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};
    const db = initAdminDb('admin-driver-offers');
    if (!db) throw new Error('Firestore unavailable');

    if (req.method === 'GET') {
      const orderID = String((req.query && req.query.orderID) || '');
      const offerId = String((req.query && req.query.offer) || '');
      if (offerId) {
        if (!orderID || orderID.includes('/')) return send(400, { ok: false, code: 'MISSING_ORDER_ID' });
        return send(200, { ok: true, data: { text: await offerTextNow({ db, orderID, offerId }) } });
      }
      const rates = await readDriverPayRates(db);
      if (!orderID) return send(200, { ok: true, data: { rates, suggestedKrw: null } });
      if (orderID.includes('/')) return send(400, { ok: false, code: 'MISSING_ORDER_ID' });
      const booking = await db.collection('bookings').doc(orderID).get();
      if (!booking.exists) return send(404, { ok: false, code: 'NOT_FOUND' });
      const raw = booking.data();
      const members = (await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG)) ? { members: (await listMembers(db)).map(({ id, name, email, joined, declined }) => ({ id, name, email, joined, declined })) } : {};
      const [key, texts] = [dispatchKey(raw), offerGuestTexts(raw)];
      return send(200, { ok: true, data: { rates, suggestedKrw: suggestDriverPay(rates, raw), guestTexts: texts, preview: { summary: offerSummary(raw), details: offerDetails(raw, texts.map((item) => item.key)) }, accepted: key ? { driverName: raw.driver || raw.driverName || '', key } : null, ...members } });
    }
    if (req.method === 'PUT') {
      const saved = await saveDriverPayRates(db, body.rates);
      return saved.ok ? send(200, { ok: true, data: { rates: saved.rates } }) : send(400, saved);
    }
    const { orderID, drivers, payKrw, shown, lastDay, trip, replace, minutes } = body;
    // 다른 분께 알림이 가지 않게, 고른 분과 적은 이름이 지금 명단과 같을 때만 만든다
    const chosen = new Map();
    for (const one of Array.isArray(drivers) ? drivers : []) {
      if (!one || !one.memberId) continue;
      const member = (await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG)) ? await memberById(db, one.memberId) : null;
      if (!member || member.name !== String(one.name || '').trim()) return send(STATUS.MEMBER_CHANGED, { ok: false, code: 'MEMBER_CHANGED' });
      chosen.set(member.id, member);
    }
    // 초대 명단에서 고른 분은 이메일이 본인이다. 이름이 같은 텔레그램 기사님의 등록 번호와 차를 섞지 않는다
    const people = Array.isArray(drivers) ? drivers.map((one) => (one && one.memberId ? { name: one.name, phone: one.phone, memberId: one.memberId } : one)) : drivers;
    const made = await createDriverOffers({ db, FieldValue, orderID, drivers: people, payKrw, shown, lastDay, trip, replace, minutes, origin: publicSiteOrigin() });
    if (!made.ok) return send(STATUS[made.code] || 400, made);
    const offers = chosen.size ? await alertAll({ db, made, chosen, orderID }) : made.offers;
    return send(200, { ok: true, data: { expiresAtMs: made.expiresAtMs, trip: made.trip, offers } });
  } catch (err) {
    console.error('[admin-driver-offers] failed:', err.message);
    await captureError(err, { route: '/api/admin-driver-offers', method: req.method });
    return send(500, { ok: false, code: 'INTERNAL_ERROR' });
  }
}
