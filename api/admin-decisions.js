/**
 * /api/admin-decisions — 의사결정 큐 (자가운영 에이전시 P5).
 *   GET  → pending 결정 목록 (최신순).
 *   POST {id, action:'approve'|'reject'} → 상태 변경.
 * verifyAdminToken 인증. 상태만 바꾼다: 목록에서 빠질 뿐, 이어서 저절로 일어나는 일은 없다.
 * 오류 카드에는 같은 오류가 요즘도 나는지(recent)를 붙인다. 오래된 카드가 아직 볼 일인지 화면에서 바로 알 수 있게.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { surgeFamily } from './_shared/error-surge-names.js';
import { surgeKeyOf } from './_shared/decision-card.js';
import { resolveDecision, isObsoleteDecision, DECISION_COLLECTION, DECISION_FETCH_LIMIT } from './_shared/decisionQueue.js';

export const config = { maxDuration: 15 };
const CORS_METHODS = 'GET,POST,OPTIONS';

const RECENT_DAYS = 7;
const RECENT_MAX = 2000;

/** 오류 카드에 { days, count, lastAtMs } 를 붙인다. 못 읽으면 null: 안 난다는 뜻이 아니다. */
async function withRecent(db, items, nowMs) {
  if (!items.some((item) => item.type === 'error-surge')) return items;
  let rows = null;
  try {
    const snap = await db.collection('error_log').where('createdAt', '>=', nowMs - RECENT_DAYS * 86_400_000)
      .orderBy('createdAt', 'desc').select('key', 'context', 'createdAt').limit(RECENT_MAX).get();
    rows = snap.docs.map((doc) => doc.data());
  } catch (e) { console.error('[admin-decisions] error_log', e && e.message); }
  return items.map((item) => {
    if (item.type !== 'error-surge') return item;
    if (!rows) return { ...item, recent: null };
    const family = surgeFamily(surgeKeyOf(item));
    // 감시 작업(opsWatchdogChecks.js checkErrorSurge)과 같은 이름으로 센다.
    const same = rows.filter((row) => String(row.key || row.context || 'unknown').slice(0, 40).startsWith(family));
    const more = rows.length === RECENT_MAX;
    if (more && !same.length) return { ...item, recent: null }; // 잘린 뒤쪽에 있을 수 있다
    return { ...item, recent: { days: RECENT_DAYS, count: same.length, more, lastAtMs: same.length ? Number(same[0].createdAt) : 0 } };
  });
}

function json(req, res, status, body) {
  res.writeHead(status, buildAdminJsonCors(req, { methods: CORS_METHODS }));
  return res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: CORS_METHODS })); return res.end(); }

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return json(req, res, auth.status, { error: auth.error, code: 'AUTH_FAILED' });

  const db = initAdminDb('admin-decisions');
  if (!db) return json(req, res, 503, { error: 'Firestore not configured' });

  try {
    if (req.method === 'GET') {
      const snap = await db.collection(DECISION_COLLECTION).where('status', '==', 'pending').limit(DECISION_FETCH_LIMIT).get();
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .filter((d) => !isObsoleteDecision(d))
        .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
      return json(req, res, 200, { items: await withRecent(db, items, Date.now()), count: items.length });
    }

    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const id = body && body.id;
      const status = body && body.action === 'approve' ? 'approved' : body && body.action === 'reject' ? 'rejected' : null;
      if (!id || !status) return json(req, res, 400, { error: 'id + action(approve|reject) 필요' });
      const r = await resolveDecision(db, id, status);
      if (!r.ok) return json(req, res, 500, { error: r.reason });
      return json(req, res, 200, { ok: true, id, status });
    }

    return json(req, res, 405, { error: 'Method Not Allowed' });
  } catch (e) {
    console.error('[admin-decisions]', e && e.message);
    return json(req, res, 500, { error: e && e.message });
  }
}
