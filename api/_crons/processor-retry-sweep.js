/**
 * Cron: pending_processor_retries sweep
 *
 * PR #436 (Audit Y-H8 — 2026-05-16).
 *
 * Vercel cron 가 5분 간격으로 호출. status='pending' 인 retry doc 를 최대 maxBatch 개
 * 만큼 가져와 booking-processor 재호출. 성공 시 status='done', attempts++ + sweptAt.
 * 실패 시 attempts++ + lastFailureAt. attempts >= MAX_ATTEMPTS (5) 도달하면
 * status='manual-intervention' 으로 전환 + 운영자에게 escalation 알림 — 이후 sweep
 * 에서 자동 재시도하지 않고 운영자 수동 처리 필요.
 *
 * 멱등성: booking-processor 가 같은 orderID 로 여러 번 호출돼도 google_sheets row
 * 중복 방지 / Telegram dedup / 이메일 dedup 이 작동한다고 가정. 실제 dedup 로직은
 * booking-processor.js 의 idempotency 가드에 의존.
 */
import { initAdminDb } from '../_shared/firebase-admin.js';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { notify } from '../_shared/notify.js';
import { paymentAlertText } from '../_shared/payment-alert-text.js';
import {
  triggerBookingProcessor,
  PENDING_PROCESSOR_RETRIES_COLLECTION,
} from '../_shared/booking-processor-trigger.js';
import { internalApiBase } from '../_shared/internal-base-url.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { HELD_RETRY_STATUS, HELD_ORPHAN_AGE_MS, SEAT_FULL, isStoppedBookingStatus } from '../_shared/payment-fulfillment-recovery.js';
import { heldIsHandled } from '../_shared/payment-settle.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { planLateConfirmMail, stopKnownBadAddress, sweepLateConfirmMails } from '../_shared/confirm-mail-resend.js';

const MAX_ATTEMPTS = 5;
const MAX_BATCH = 10;
const MAX_HELD_PAGES = 10; // ponytail: 100 orphans per run is far beyond a healthy queue; raise if a run ever reports a full last page

/**
 * 2026-10-20 (payments review): capture handlers create the retry intent as HELD_RETRY_STATUS and open it to
 * 'pending' only in releaseHeldIntents at the end of the request. If the function dies in between, the money is
 * captured and the booking is CONFIRMED, but nothing dispatches mail/voucher: this sweep selects 'pending' only
 * and the ops center used to ignore 'held'. Report intents still held after the claim lease — never dispatch
 * them here (the mandatory slot/promo decisions may not have settled). A missing or unreadable updatedAt counts
 * as orphaned, so a malformed record is never silently skipped. Alerts are throttled per order (5-minute key).
 */
export { HELD_ORPHAN_AGE_MS };

export function heldOrphanIds(docs, nowMs = Date.now()) {
  return docs.filter((doc) => {
    const data = doc.data() || {};
    if (data.heldReason === SEAT_FULL) return false; // 자리가 없어 일부러 멈췄고 이미 알렸다
    const updated = data.updatedAt;
    const updatedMs = updated && typeof updated.toMillis === 'function' ? updated.toMillis() : (Date.parse(updated) || 0);
    return nowMs - updatedMs > HELD_ORPHAN_AGE_MS;
  }).map((doc) => (doc.data() || {}).orderID || doc.id);
}

export async function reportHeldOrphans(db, nowMs = Date.now()) {
  // Paginate by document id so orphans beyond the first batch are never missed while earlier ones stay held.
  const docs = [];
  let cursor = null;
  for (let page = 0; page < MAX_HELD_PAGES; page++) {
    let query = db.collection(PENDING_PROCESSOR_RETRIES_COLLECTION)
      .where('status', '==', HELD_RETRY_STATUS)
      .orderBy(FieldPath.documentId())
      .limit(MAX_BATCH);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    docs.push(...snap.docs);
    if (snap.size < MAX_BATCH) break;
    cursor = snap.docs[snap.size - 1];
  }
  // 자리가 없어 멈춘 예약이 그 뒤 취소됐으면 할 일이 없다 — 멈춘 목록에 계속 남지 않게 닫는다.
  for (const doc of docs.filter((item) => (item.data() || {}).heldReason === SEAT_FULL)) {
    const booking = await db.collection('bookings').doc(doc.id).get().catch(() => null);
    if (booking && booking.exists && isStoppedBookingStatus((booking.data() || {}).status)) {
      await doc.ref.update({ status: 'done', outcome: 'booking_stopped', heldReason: null, updatedAt: new Date(nowMs).toISOString() }).catch(() => {});
    }
  }
  const orphans = heldOrphanIds(docs, nowMs);
  for (const orderID of orphans) {
    // 2026-12-25: 끊긴 결제는 payment-settle-sweep 이 이어서 끝낸다(못 끝내면 거기서 알린다). 장바구니 줄 = `주문번호__줄`.
    if (await heldIsHandled(db, orderID.split('__')[0])) continue;
    await throttledTelegramAlert({
      key: `held-retry-orphan-${orderID}`,
      channel: 'booking',
      severity: 'critical',
      message: paymentAlertText('afterPaymentStuck', { ref: orderID, tech: [`${PENDING_PROCESSOR_RETRIES_COLLECTION}/${orderID}`, 'held'] }),
      context: { orderID, source: 'processor-retry-sweep' },
    }).catch(() => {});
  }
  return orphans;
}

export default async function handler(req, res) {
  // P44: fail closed even when invoked directly; api/cron-runner.js verifies too and passes the same req.
  const auth = await verifyCronRequest(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  }
  try {
    const db = initAdminDb('processor-retry-sweep');
    if (!db) {
      console.error('[cron:processor-retry-sweep] Firestore unavailable');
      res.status(500).json({ ok: false, error: 'Firestore unavailable' });
      return;
    }

    const siteUrl = internalApiBase();

    // Orphan report runs before the pending sweep so an empty pending set never hides it; it must not break the sweep.
    const heldOrphans = await reportHeldOrphans(db).catch((error) => {
      console.error('[cron:processor-retry-sweep] held-orphan report failed:', error && error.message);
      return [];
    });

    // 못 간 확인 메일을 나중에 다시 보내기(기본 꺼짐). 꺼져 있으면 null 이고 답도 지금까지와 같다.
    const startedMs = Date.now();
    const lateMails = async () => {
      if (Date.now() - startedMs > 30_000) return {}; // cron 60초 가운데 처리기 한 번(25초)이 들어갈 자리가 없으면 다음 번에
      const late = await sweepLateConfirmMails({ db, siteUrl, trigger: triggerBookingProcessor }).catch((error) => {
        console.error('[cron:processor-retry-sweep] late confirm mail failed:', error && error.message);
        return null;
      });
      return late ? { lateMails: late } : {};
    };

    const snap = await db.collection(PENDING_PROCESSOR_RETRIES_COLLECTION)
      .where('status', '==', 'pending')
      .limit(MAX_BATCH)
      .get();

    if (snap.empty) {
      res.status(200).json({ ok: true, swept: 0, heldOrphans: heldOrphans.length, ...(await lateMails()) });
      return;
    }

    let ok = 0;
    let failed = 0;
    let escalated = 0;

    for (const doc of snap.docs) {
      const data = doc.data() || {};
      const orderID = data.orderID || doc.id;
      const payload = data.payload;
      const attempts = Number(data.attempts || 0);
      if (!payload) {
        // malformed doc — escalate so operator can fix manually
        await doc.ref.update({
          status: 'manual-intervention',
          lastFailureAt: FieldValue.serverTimestamp(),
          lastFailureReason: 'malformed-payload',
        });
        escalated++;
        continue;
      }

      const badAddress = await stopKnownBadAddress({ db, orderID, data }); // 스위치가 꺼져 있으면 null
      if (badAddress) {
        await doc.ref.update({ status: 'manual-intervention', ...badAddress.patch });
        escalated++;
        await badAddress.alert();
        continue;
      }

      const result = await triggerBookingProcessor({
        db: null,            // skip helper's own persist — we update the existing doc below
        siteUrl,
        payload,
        source: 'retry-sweep',
        // skip notify on each retry — would spam the operator. Only escalation
        // notify fires below when attempts >= MAX.
      });

      // 🔴 2026-07-29 (의미상 성공 계약): result.ok 는 이제 HTTP 200 이 아니라
      //   booking-processor 응답 본문의 outcome==='completed' 를 뜻한다.
      //   즉 시트·메일·적립이 **실제로** 끝났을 때만 done 으로 닫힌다.
      if (result.ok) {
        await doc.ref.update({
          status: 'done',
          attempts: attempts + 1,
          outcome: result.outcome || 'completed',
          sweptAt: FieldValue.serverTimestamp(),
        });
        ok++;
      } else if (result.manual) {
        // outcome_unknown(다시 실행하면 손님에게 메일이 두 번 갈 수 있음) 또는
        // failed_permanent(재시도로는 못 고침). 재시도 횟수를 태우지 말고 즉시 사람에게 넘긴다.
        // 구형 pending 문서가 failed_permanent 를 받아도 여기서 바로 격리된다.
        await doc.ref.update({
          status: result.docStatus || 'manual-intervention',
          attempts: attempts + 1,
          outcome: result.outcome || 'manual_intervention',
          stepStatus: result.stepStatus || null,
          lastFailureAt: FieldValue.serverTimestamp(),
          lastFailureReason: result.reason,
        });
        escalated++;
        notify('booking', paymentAlertText(result.docStatus === 'permanent-failure' ? 'afterPaymentWrongData' : 'afterPaymentUnknown', {
          ref: orderID, trip: payload, tech: [result.outcome, result.docStatus || 'manual-intervention', result.bodyExcerpt],
        }), { ownerAlert: 'payment_issue' }).catch(() => {});
      } else {
        const nextAttempts = attempts + 1;
        const late = await planLateConfirmMail({ db, orderID, data, result, givingUp: nextAttempts >= MAX_ATTEMPTS });
        if (late) {
          await doc.ref.update({
            status: 'manual-intervention',
            attempts: nextAttempts,
            lastFailureAt: FieldValue.serverTimestamp(),
            lastFailureReason: result.reason,
            ...late.patch,
          });
          escalated++;
          await late.alert();
          continue;
        }
        if (nextAttempts >= MAX_ATTEMPTS) {
          await doc.ref.update({
            status: 'manual-intervention',
            attempts: nextAttempts,
            lastFailureAt: FieldValue.serverTimestamp(),
            lastFailureReason: result.reason,
          });
          escalated++;
          notify('booking', paymentAlertText('afterPaymentGaveUp', {
            ref: orderID, trip: payload,
            tech: [`${MAX_ATTEMPTS}번 실패`, result.reason, `${PENDING_PROCESSOR_RETRIES_COLLECTION}/${orderID}`, `POST /api/admin-replay-booking-notifications {orderID:"${orderID}"}`],
          }), { ownerAlert: 'payment_issue' }).catch(() => {});
        } else {
          await doc.ref.update({
            attempts: nextAttempts,
            lastFailureAt: FieldValue.serverTimestamp(),
            lastFailureReason: result.reason,
          });
          failed++;
        }
      }
    }

    console.log(`[cron:processor-retry-sweep] swept ok=${ok} fail=${failed} escalated=${escalated} of ${snap.size} held-orphans=${heldOrphans.length}`);
    res.status(200).json({ ok: true, swept: snap.size, succeeded: ok, retryAgain: failed, escalated, heldOrphans: heldOrphans.length, ...(await lateMails()) });
  } catch (err) {
    console.error('[cron:processor-retry-sweep] error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
}
