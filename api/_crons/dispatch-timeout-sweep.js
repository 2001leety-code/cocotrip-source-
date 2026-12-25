/**
 * Cron: dispatch_messages 만료 sweep
 *
 * Vercel cron-runner가 5분 간격으로 호출.
 * sweepExpiredDispatches()를 한 번 실행하여 status='sent' AND
 * expiresAt <= now 인 항목을 모두 expired 처리.
 *
 * Lazy expiry(웹훅 활동 시 자동 sweep)와 병행 — webhook 호출이 없는
 * 시간대에도 정확히 만료시키기 위함.
 *
 * Vercel Pro 플랜에서 sub-hourly cron 가능.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { sweepExpiredDispatches } from '../_shared/dispatch-sweep.js';
import { sweepDriverOffers } from '../_shared/driver-offer.js';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { escapeTelegram as esc } from '../_shared/escape.js';
import { notify } from '../_shared/notify.js';
import { sweepNextDrivers } from '../_shared/driver-auto-next.js';
import { sweepOpenNotices } from '../_shared/driver-change-notice.js';

/** 다음 기사님께 묻기(만료·밤에 미룬 것)와 끊긴 변경 알림. 실패해도 다른 점검은 그대로 돈다. */
async function sweepDriverAutomation() {
  const db = initAdminDb('driver-automation');
  if (!db) return;
  for (const sweep of [sweepNextDrivers, sweepOpenNotices]) {
    try { await sweep({ db }); } catch (err) { console.error('[cron:dispatch-timeout-sweep] driver automation:', err.message); }
  }
}

/** 기사님 배차 링크(driver_offers). 여기서 실패해도 텔레그램 배차 점검 결과는 그대로 돌려준다. */
async function sweepOffers() {
  try {
    const db = initAdminDb('driver-offer-sweep');
    if (!db) return { skipped: 'no db' };
    return await sweepDriverOffers({
      db,
      FieldValue,
      onNobody: (orderID) => notify('dispatch', `⏰ 배차 링크에 수락한 기사님이 없어요\n${esc(orderID)}\n다시 배차해 주세요.`, { ownerAlert: 'driver_unassigned' }),
    });
  } catch (err) {
    console.error('[cron:dispatch-timeout-sweep] driver offers:', err.message);
    return { error: err.message };
  }
}

export default async function handler(req, res) {
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });

  try {
    const result = await sweepExpiredDispatches({
      driverBotToken: process.env.TELEGRAM_DRIVER_BOT_TOKEN,
      adminBotToken: process.env.TELEGRAM_ADMIN_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN,
      adminChatId: process.env.TELEGRAM_CHAT_ID,
      maxBatch: 50,
      wipeBatch: 50,
    });
    await sweepDriverAutomation();
    const offers = await sweepOffers();
    console.log('[cron:dispatch-timeout-sweep] result:', result, 'offers:', offers);
    res.status(200).json({ ok: true, result, offers });
  } catch (err) {
    console.error('[cron:dispatch-timeout-sweep] error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
}
