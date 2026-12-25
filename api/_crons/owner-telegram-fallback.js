/**
 * 앱이 못 알린 일을 텔레그램으로 — GET /api/cron-runner?job=owner-telegram-fallback (5분마다, 앱 점검 3분 뒤)
 *
 * 앱 알림 점검(owner-notification-sweep)과 따로 돈다: 그쪽이 멈추거나 앱 알림을 꺼도 이미 맡아 둔 글은 여기서 텔레그램으로 나간다.
 * 규칙은 _shared/owner-app-first.js. 예약·문의·결제 문서는 읽지도 바꾸지도 않는다.
 */
import { logger } from '../_shared/log.js';
import { ownerRefSecret } from '../_shared/owner-alert-ref.js';
import { settleHeldTelegrams } from '../_shared/owner-app-first.js';

async function defaultLoadDb() {
  const { initAdminDb } = await import('../_shared/firebase-admin.js');
  return initAdminDb('owner-telegram-fallback');
}
async function defaultSend(via, text) {
  const { sendHeldTelegram } = await import('../_shared/notify.js');
  return sendHeldTelegram(via, text);
}

export async function ownerTelegramFallbackTask({ env = process.env, now = Date.now, loadDb = defaultLoadDb, send = defaultSend } = {}) {
  if (env.VERCEL_ENV !== 'production') return { ok: true, code: 'NOT_ACTIVE' };
  try {
    const db = await loadDb();
    if (!db) return { ok: false, code: 'DB_UNAVAILABLE' };
    return await settleHeldTelegrams({ db, send, secret: ownerRefSecret(env), now });
  } catch { return { ok: false, code: 'FALLBACK_UNAVAILABLE' }; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  if (!(await verifyCronRequest(req)).ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const result = await ownerTelegramFallbackTask();
  if (!result.ok) logger.warn('[owner-telegram-fallback]', result);
  return res.status(result.ok ? 200 : 503).json(result);
}
