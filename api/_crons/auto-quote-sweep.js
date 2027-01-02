/** 5분마다: 값을 물은 문의에서 견적을 미리 채운다 (_shared/auto-quote-run.js). 꺼져 있으면 스위치만 읽는다. 저절로 보내기는 그 스위치가 따로 켜져 있을 때만(auto-quote-auto.js). */
import { logger } from '../_shared/log.js';

const RUN_MS = 55_000; // cron-runner.js maxDuration 60
const ONE_MS = 44_000; // 메일 읽기, AI, 길 재기, 보내기가 저마다의 한도까지 걸릴 때

export async function autoQuoteSweepTask({ env = process.env, now = Date.now, db = null, ...deps } = {}) {
  const startedAtMs = now();
  try {
    if (env.VERCEL_ENV !== 'production' && !db) return { ok: true, code: 'NOT_ACTIVE' };
    const database = db || (await import('../_shared/firebase-admin.js')).initAdminDb('auto-quote');
    if (!database) return { ok: false, code: 'DB_UNAVAILABLE' };
    const [{ readyQuotes }, { readyDeps }, { isOnAndNotStopped }, { AUTO_REPLY_PAUSE_FLAG }] = await Promise.all([
      import('../_shared/auto-quote-run.js'), import('../_shared/auto-quote-live.js'), import('../_shared/runtime-flags.js'), import('../_shared/auto-reply-center.js')]);
    const result = await readyQuotes({ db: database, now, isOn: (key) => isOnAndNotStopped(database, key, AUTO_REPLY_PAUSE_FLAG), hasTime: () => now() - startedAtMs < RUN_MS - ONE_MS, ...readyDeps({ db: database, env, now }), ...deps });
    return { ok: true, ...result };
  } catch (error) {
    // 오류 글에는 손님 글이 있을 수 있어 코드만 남긴다.
    logger.warn('[auto-quote] run failed', { code: /^[\w-]{1,40}$/.test(String(error?.code || '')) ? error.code : 'unknown' });
    return { ok: false, code: 'FAILED' };
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  if (!(await verifyCronRequest(req)).ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const result = await autoQuoteSweepTask();
  return res.status(result.ok ? 200 : 503).json(result);
}
