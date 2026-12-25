/**
 * 운영 앱 알림 기록의 보관 기간 지키기 — GET /api/cron-runner?job=owner-alert-retention-sweep (하루 한 번)
 *
 * owner-notification-sweep 은 앱 알림이 꺼져 있거나 설정이 틀리면 아무것도 읽지 않는다. 그 동안에도 이미 남은 기록은 제때 지운다.
 * 지우는 것은 알림 기록 세 곳뿐이다(보내던 줄은 건너뛴다). 예약·문의·결제·구독 문서는 읽지도 않는다.
 */
import { OWNER_URGENT_EVENT_COLLECTION, pruneExpiredOwnerAlerts, pruneExpiredOwnerEvents } from '../_shared/owner-notification-delivery.js';
import { OWNER_ALERT_FRESH_MS } from '../_shared/owner-alerts.js';

const LIMIT = 100;
const BUDGET_MS = 40_000;
const DEFAULT_DAYS = 30; // 보관 일수 설정까지 없어졌을 때. 운영자가 승인해 쓰던 기간.

export async function ownerAlertRetentionSweepTask({ env = process.env, now = Date.now, loadDb } = {}) {
  if (env.VERCEL_ENV !== 'production') return { ok: true, code: 'RETENTION_NOT_ACTIVE', removed: 0 };
  const days = Number(String(env.OWNER_NOTIFICATION_RETENTION_DAYS ?? '').trim());
  const keepMs = Math.max((Number.isInteger(days) && days >= 1 && days <= 90 ? days : DEFAULT_DAYS) * 86_400_000, OWNER_ALERT_FRESH_MS);
  const started = now();
  const more = () => now() - started < BUDGET_MS;
  try {
    const db = loadDb ? await loadDb() : (await import('../_shared/firebase-admin.js')).initAdminDb('owner-alert-retention');
    if (!db) return { ok: false, code: 'RETENTION_DB_UNAVAILABLE', removed: 0 };
    let removed = 0;
    let left = false;
    // 곳마다 LIMIT 줄씩, 하나도 지울 것이 없을 때까지.
    for (const prune of [
      () => pruneExpiredOwnerEvents(db, started, LIMIT, more),
      () => pruneExpiredOwnerEvents(db, started, LIMIT, more, OWNER_URGENT_EVENT_COLLECTION),
      () => pruneExpiredOwnerAlerts(db, started - keepMs, LIMIT, more),
    ]) {
      let count = LIMIT;
      while (count > 0 && more()) { count = await prune(); removed += count; }
      if (count > 0 || !more()) left = true;
    }
    // 시간이 다 돼 멈췄으면 끝났다고 하지 않는다. 다음 날 이어서 지운다.
    return left ? { ok: false, code: 'RETENTION_INCOMPLETE', removed } : { ok: true, code: 'RETENTION_COMPLETED', removed };
  } catch { return { ok: false, code: 'RETENTION_UNAVAILABLE', removed: 0 }; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  if (!(await verifyCronRequest(req)).ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const result = await ownerAlertRetentionSweepTask();
  return res.status(result.ok ? 200 : 503).json(result);
}
