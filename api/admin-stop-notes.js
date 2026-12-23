/**
 * /api/admin-stop-notes — 들르는 곳 안내(주차·내려 줄 곳·쉬는 날)를 보고 고친다. 기사님 배차 글에 붙는 말이다.
 *   GET                         : 모든 곳(기본 표 + 운영자가 고친 말)
 *   GET ?orderID=…&memo=…       : 그 예약의 배차 글에 붙을 말과, 그날 쉬는 곳. memo = 아직 저장 안 한 배차 메모
 *   POST {id, fields}           : 고친 말 저장
 *   POST {create: true, fields} : 새 장소(이름 필수)
 *   POST {id, reset: true}      : 고친 말을 지우고 기본 표로. 새로 넣은 장소면 그 장소를 없앤다
 * 기사님께 보내는 일은 하지 않는다. 관리자 인증 필수.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { captureError } from './_shared/sentry.js';
import {
  STOP_NOTES_COLLECTION, loadStopNotes, stopBriefLines, stopFullBlocks, stopNoteInput, stopReport,
} from './_shared/stop-notes.js';
import { FieldValue } from 'firebase-admin/firestore';
import { STOP_NOTES } from './_shared/stop-notes-data.js';
import { randomUUID } from 'node:crypto';

export const config = { runtime: 'nodejs' };
export const maxDuration = 15;

const kstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

export default async function handler(req, res) {
  const headers = { 'Cache-Control': 'no-store', ...buildAdminJsonCors(req, { methods: 'GET, POST, OPTIONS', headers: 'Authorization, Content-Type' }) };
  const send = (status, body) => { res.writeHead(status, headers); return res.end(JSON.stringify(body)); };
  if (req.method === 'OPTIONS') { res.writeHead(200, headers); return res.end(); }
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, error: 'GET/POST only' });

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return send(auth.status || 401, { ok: false, error: auth.error || 'auth required' });

  const db = initAdminDb('admin-stop-notes');
  if (!db) return send(500, { ok: false, error: '저장소에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.' });

  try {
    if (req.method === 'GET') {
      const { orderID, memo } = req.query || {};
      const { notes, stale } = await loadStopNotes(db);
      if (!orderID) return send(200, { ok: true, stale, stops: Object.values(notes) });
      const snap = await db.collection('bookings').doc(String(orderID)).get();
      if (!snap.exists) return send(404, { ok: false, error: '예약을 찾을 수 없어요.' });
      const booking = snap.data();
      const report = stopReport({ ...booking, ...(typeof memo === 'string' ? { dispatchMemo: memo } : {}) }, notes);
      return send(200, {
        ok: true, stale,
        brief: stopBriefLines(report),
        full: stopFullBlocks(report),
        closed: report.filter((s) => s.closed).map(({ id, name, why }) => ({ id, name, why })),
      });
    }

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { fields, reset, create } = body || {};
    const id = create === true ? `own-${randomUUID().slice(0, 13)}` : (body || {}).id;
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(id)) return send(400, { ok: false, error: '어느 곳인지 알 수 없어요.' });
    const ref = db.collection(STOP_NOTES_COLLECTION).doc(id);
    if (reset === true) {
      await ref.delete();
    } else {
      const { value, error } = stopNoteInput(id, fields);
      if (error) return send(400, { ok: false, error });
      // 새 장소는 create 로만 만든다. 그사이 없앤 장소를 옛 화면에서 저장해 되살리지 않는다.
      if (create !== true && !STOP_NOTES[id] && !(await ref.get()).exists) return send(404, { ok: false, error: '없어진 장소예요. 화면을 새로고침해 주세요.' });
      await ref.set({ ...value, savedOn: kstToday(), updatedAt: FieldValue.serverTimestamp(), updatedBy: auth.email || auth.uid || '' }, { merge: true });
    }
    const { notes, stale } = await loadStopNotes(db);
    return send(200, { ok: true, stale, id, stop: notes[id] || null });
  } catch (err) {
    console.error('[admin-stop-notes] failed:', err.message);
    await captureError(err, { route: '/api/admin-stop-notes', method: req.method });
    return send(500, { ok: false, error: '저장하거나 읽지 못했어요. 잠시 뒤 다시 해 주세요.' });
  }
}
