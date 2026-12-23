/**
 * POST /api/admin-tour-availability — 만석·휴업으로 막은 날을 다시 '가능' 으로 연다. body: { tourId, date }
 *
 * 받은 자리 수(slot_bookings, slot_pending, slot_confirmed)가 같은 문서에 있다. 화면에서 문서를 지우면 그 기록까지 사라져
 * 정원보다 많이 받게 되므로, 자리 기록이 있으면 막은 표시만 지운다. 막는 것은 화면이 firestore.rules 로 직접 쓴다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';

export const config = { maxDuration: 15 };
const CORS_METHODS = 'POST, OPTIONS';
const SEAT_FIELDS = ['slot_bookings', 'slot_pending', 'slot_confirmed'];

export default async function handler(req, res) {
  const send = (status, body) => {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: CORS_METHODS }) });
    return res.end(JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(200, { ok: true });
  if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only', code: 'METHOD_NOT_ALLOWED' });
  const auth = await verifyAdminToken(req);
  if (!auth.ok) return send(auth.status || 401, { ok: false, error: auth.error, code: 'AUTH_FAILED' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { tourId, date } = body || {};
  if (typeof tourId !== 'string' || !/^[\w-]{1,120}$/.test(tourId) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
    return send(400, { ok: false, error: '투어와 날짜를 확인해 주세요.', code: 'BAD_REQUEST' });
  }
  try {
    const db = initAdminDb('admin-tour-availability');
    if (!db) return send(503, { ok: false, error: '서버가 예약 자료에 연결하지 못했습니다.', code: 'DB_UNAVAILABLE' });
    const ref = db.collection('tour_availability').doc(tourId).collection('dates').doc(date);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const data = snap.data() || {};
      if (SEAT_FIELDS.some((key) => Object.keys(data[key] || {}).length > 0)) {
        tx.update(ref, { status: 'available', note: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
      } else tx.delete(ref);
    });
    return send(200, { ok: true, data: { tourId, date } });
  } catch (error) {
    console.error('[admin-tour-availability]', error && error.message);
    return send(500, { ok: false, error: '저장하지 못했습니다. 다시 눌러 주세요.', code: 'SAVE_FAILED' });
  }
}
