/**
 * Dispatch timeout sweep — 만료된 배차 요청 닫기 + 기사 글에서 예약 정보 지우기.
 *
 * 호출 시점:
 *   1. 관리자/기사 webhook의 첫 단계 (lazy expiry — Vercel Hobby cron 제약 회피)
 *   2. cron 의 dispatch-timeout-sweep 엔드포인트(5분마다)
 *
 * 처리:
 *   1) dispatch_messages where status='sent' AND expiresAt <= now → status='expired', 지울 글을 적고 어드민에게 알림
 *   2) 지울 글이 남은 문서 모두(만료·재배차·다시 보냄·앞서 실패한 것) → 실제로 지워질 때까지 다시 (dispatch-wipe.js)
 *   - 멱등 — 동시 실행되어도 status 가드로 중복 처리 안 됨
 *
 * 주의:
 *   - bookings 도큐먼트는 변경하지 않음 (re-dispatch 가능하도록).
 *     dispatchedAt만 남고 driver/acceptedAt는 미설정 상태 유지.
 */
import { initAdminDb } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { notify } from './notify.js';
import { queueNextDriver } from './driver-auto-next.js';
import { requestMessageIds, wipeDispatchMessages, wipePatch } from './dispatch-wipe.js';

const TIMEOUT_MS = 10 * 60 * 1000; // 10분
const millis = (at) => (at && typeof at.toMillis === 'function' ? at.toMillis() : at ? Number(at) : 0);

/**
 * 만료된 dispatch_messages를 처리.
 * @param {object} opts
 * @param {string} opts.driverBotToken - 기사봇 토큰 (메시지 편집/삭제용)
 * @param {string} [opts.adminBotToken] - 어드민봇 토큰 (알림용, 없으면 알림 스킵)
 * @param {string} [opts.adminChatId]   - 어드민 chat_id
 * @param {number} [opts.maxBatch=20]   - 1회 호출당 최대 처리 건수
 * @param {number} [opts.wipeBatch=3]   - 1회 호출당 글을 지울 문서 수. 웹훅은 기사가 단추 응답을 기다리니 적게, 5분 cron 이 나머지를 맡는다
 * @returns {Promise<{ swept: number, errors: number }>}
 */
export async function sweepExpiredDispatches(opts = {}) {
  const { driverBotToken, adminBotToken, adminChatId, maxBatch = 20, wipeBatch = 3 } = opts;
  if (!driverBotToken) {
    return { swept: 0, errors: 0, skipped: 'no driver bot token' };
  }

  const db = initAdminDb('dispatch-sweep');
  if (!db) return { swept: 0, errors: 0, skipped: 'no db' };

  const now = new Date();
  const snap = await db.collection('dispatch_messages')
    .where('status', '==', 'sent')
    .where('expiresAt', '<=', now)
    .limit(maxBatch)
    .get();

  let swept = 0;
  let errors = 0;

  for (const doc of snap.docs) {
    const d = doc.data();
    try {
      // 1. Firestore status 갱신 (re-entry 방지)
      //   🔴 경합 fix (2026-06-14 버그헌트 #9 — sweep-accept-race): 쿼리 스냅샷 시점엔
      //   'sent' 였어도, 기사가 만료 직전 [수락] 을 누르면 handleAccept 트랜잭션이
      //   sent→accepted + bookings.dispatchStatus='accepted' 를 먼저 커밋할 수 있다.
      //   비트랜잭션 update 는 이를 무시하고 'expired' 로 덮어써 dispatch_messages=expired
      //   인데 bookings=accepted 불일치 + 허위 '재배차 필요' 알림 → 한 예약에 기사 2명 배정.
      //   handleAccept 의 CAS 패턴과 동형으로 트랜잭션 내 재확인 — freshStatus==='sent'
      //   일 때만 'expired' 로 전이(accept 가 먼저 커밋했으면 스킵).
      let transitioned = false;
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(doc.ref);
        if (!fresh.exists || fresh.data().status !== 'sent' || millis(fresh.data().expiresAt) > now.getTime()) {
          // accept/reject 가 먼저 커밋했거나 그 사이 새로 보냄 — 덮어쓰지 않고 스킵
          return;
        }
        tx.update(doc.ref, {
          status: 'expired',
          respondedAt: FieldValue.serverTimestamp(),
          ...wipePatch(requestMessageIds(fresh.data())),
        });
        transitioned = true;
      });

      if (!transitioned) {
        // 실제로 expired 전이가 일어나지 않음 (accept 가 이김) → 알림 스킵
        continue;
      }

      swept++;
      // 순서를 정해 둔 다음 기사님께 물을 배차면(driver_auto_next_enabled) 아래 알림 대신 그쪽이 알린다. 보내기는 5분 cron 이 한다.
      if (await queueNextDriver({ db, orderID: d.orderID, driverChatId: d.driverChatId, driverName: d.driverName, why: 'expired' })) continue;
      // 2. 어드민 알림 — dispatch 채널 (TELEGRAM_DISPATCH_BOT_TOKEN 또는 폴백)
      try {
        await notify('dispatch',
          `⏰ 배차 만료\n${d.orderID} ← ${d.driverName || d.driverChatId}\n10분 무응답으로 자동 취소. 재배차 필요.`,
          { ownerAlert: 'driver_unassigned' });
      } catch (err) {
        console.warn('[dispatch-sweep] dispatch notify 실패:', err.message);
      }
    } catch (err) {
      console.error('[dispatch-sweep] 처리 실패:', doc.id, err.message);
      errors++;
    }
  }

  // 글 지우기는 따로 — 텔레그램이 실패하면 다음 점검에서 다시 한다
  let left = 0;
  try {
    ({ left } = await wipeDispatchMessages({
      db,
      token: driverBotToken,
      limit: wipeBatch,
      onGiveUp: (d) => notify('dispatch', `⚠️ 기사 폰의 배차 글을 지우지 못했어요\n${d.orderID} ← ${d.driverName || d.driverChatId}\n기사에게 그 글을 지워 달라고 말해 주세요.`),
    }));
  } catch (err) {
    console.error('[dispatch-sweep] 글 지우기 실패:', err.message);
    errors++;
  }

  if (swept || errors || left) console.log(`[dispatch-sweep] swept=${swept} errors=${errors} left=${left}`);
  return { swept, errors };
}

/**
 * sentAt + 10분 후의 Date 객체 반환.
 * 사용처: admin webhook이 dispatch_messages 생성 시 expiresAt 필드.
 */
export function computeExpiryDate(sentAt = new Date()) {
  return new Date(sentAt.getTime() + TIMEOUT_MS);
}
