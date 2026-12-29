/**
 * Cron: 끊긴 결제를 사이트가 스스로 끝낸다 (2026-12-25, 5분마다).
 *
 * 운영자: "저런 알림 안 오게 해야 되는 게 먼저 아닌가" — 결제 답이 끊기거나 함수가 중간에 죽으면, 손님이 같은 화면을 다시 열어야만
 * 예약이 저장됐고 그동안은 운영자가 PayPal 을 봐야 했다. 이제 PayPal 에 물어보고 예약·자리·확인 메일을 마저 끝낸다.
 *
 * 하는 방법: 새 결제 길을 만들지 않는다. 손님이 "같은 주문 확인"을 눌렀을 때와 같은 처리기(capturePaypalOrder·captureCartOrder)를
 * 조회 전용으로 부른다. 결제 때 저장해 둔 입력만 쓰고, 금액 검사·멱등·한 번에 한 작업자 규칙이 그대로 걸린다.
 *
 * 돈에 대한 규칙
 *   - 청구를 보내지 않는다(settleRequest = lookupOnly). 환불도 시작하지 않는다.
 *   - PayPal 이 "안 냈다"고 해도 손님의 승인이 끝나는 3시간 15분 뒤에야 닫는다(chargeNeverLanded). 그 전에는 두고 본다.
 *   - 닫은 뒤에 돈이 들어왔다는 소식이 오면 웹훅이 결제 검토로 넘기고 알린다(quarantineVoidedCapture).
 */
import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { resolveIsSandbox } from '../_shared/paypal.js';
import { isCancelRunning, isVoidTombstone } from '../_shared/payment-fulfillment-recovery.js';
import { seatAlertName, SEAT_WAIT_ALERT_AFTER_MS, SETTLE_ALERT_AFTER_MS, SETTLE_LOOK_AFTER_MS, beat, seatAlertMissing, settleRequest } from '../_shared/payment-settle.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { paymentAlertText } from '../_shared/payment-alert-text.js';
import { captureError } from '../_shared/sentry.js';
import { liveQuotePay } from '../_shared/quote-pay-live.js';
import captureSingle from '../capturePaypalOrder.js';
import captureCart from '../captureCartOrder.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const UNPAID_LOOK_MS = 30 * MINUTE; // PayPal 이 "안 냈다"고 한 주문은 승인이 끝날 때까지 천천히 본다
const MAX_BATCH = 20;
const AT_ONCE = 5; // PayPal 이 느릴 때 한 건씩 기다리면 뒤 주문의 알림이 밀린다. 주문마다 따로 맡으므로 겹치지 않는다
const START_BUDGET_MS = 15_000; // 한 건이 PayPal 을 두 번(토큰·조회) 기다릴 수 있어 이 뒤엔 새로 시작하지 않는다

/** 처리기가 답을 쓰는 곳. 답 자체는 쓰지 않는다 — 무엇이 끝났는지는 시도 기록을 다시 읽어 정한다. */
const silentResponse = () => ({ writeHead() {}, end() {} });

/** 아직 열려 있는 기록만 고친다. 그 사이 닫혔거나 미결제로 비워진 기록에 칸을 덧붙이지 않는다. */
async function patchOpen(db, ref, patch) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && (snap.data() || {}).settleOpen === true) tx.set(ref, patch, { merge: true });
  });
}

async function readOrder(db, orderID, flow) {
  const snap = await db.collection(flow === 'cart' ? 'cart_orders' : 'paypal_order_snapshots').doc(orderID).get();
  return snap.exists ? snap.data() || {} : {};
}

/** @returns {Promise<boolean>} 텔레그램에 실제로 갔으면 true. 못 갔으면 다음 실행에서 다시 알린다. */
async function alert({ db, orderID, lock, key, name, facts = [], tech = [] }) {
  const result = await throttledTelegramAlert({
    key: `${key}-${orderID}`, channel: 'admin', severity: 'critical',
    message: paymentAlertText(name, { ref: orderID, trip: await readOrder(db, orderID, lock.flow).catch(() => ({})), facts, tech }),
    context: { orderID, source: 'payment-settle-sweep' },
  });
  return Boolean(result && result.ok && result.alerted);
}

/**
 * 스윕이 늦게 찾아 저장한 예약과 같은 예약을 손님이 다른 주문으로 또 결제했는가(다른 휴대폰·브라우저).
 *   돌려줄지는 사람이 정한다 — 두 자리를 산 손님일 수 있다.
 */
const isOver = (booking) => /^(CANCEL|REFUND(ED|_PENDING|_UNKNOWN)$)/.test(String(booking.status || '').toUpperCase()); // 일부 환불·환불 실패는 돈이 아직 우리에게 있다
async function findSameBooking(db, orderID, flow) {
  const cart = flow === 'cart';
  const name = cart ? 'carts' : 'bookings';
  const snap = await db.collection(name).doc(orderID).get();
  const mine = snap.exists ? snap.data() || {} : {};
  if (isOver(mine)) return null; // 이 예약은 이미 멈췄다 — 남은 하나를 환불하라고 하지 않는다
  if (!mine.payerMatchEmail || !mine.captureID || (!cart && !mine.tourDate)) return null;
  const others = await db.collection(name).where('payerMatchEmail', '==', mine.payerMatchEmail).get();
  const same = cart ? ['totalKRW', 'lineCount'] : ['productType', 'tourDate', 'paxCount'];
  const twin = others.docs.find((doc) => {
    const other = doc.data() || {};
    return doc.id !== orderID && same.every((key) => other[key] === mine[key])
      && other.captureID && other.captureID !== mine.captureID && !isOver(other);
  });
  return twin ? twin.id : null;
}

/** 늦게 끝낸 결제를 하루 동안 한 시간마다 본다. 두 번 결제한 것 같으면 한 번 알리고 닫는다(알림이 못 갔으면 다음 실행에서 또). */
async function watchTwin({ db, ref, orderID, lock, nowMs }) {
  const twin = await findSameBooking(db, orderID, lock.flow);
  if (twin) {
    if (!await alert({ db, orderID, lock, key: 'payment-settle-twice', name: 'paidTwice', facts: [['다른 예약', twin]], tech: ['SAME_BOOKING'] })) return 'alert-not-sent';
    await patchOpen(db, ref, { settleOpen: false });
    return 'confirmed-twice';
  }
  await patchOpen(db, ref, nowMs >= Number(lock.settleTwinUntilMs) ? { settleOpen: false } : { settleNextLookMs: nowMs + HOUR });
  return 'confirmed';
}

/** 자리가 없는 채로 남은 예약이 있는가. 취소가 진행 중이면(거절돼 되돌아올 수 있다) 'later' = 다음에 다시 본다. */
async function stillWithoutSeat(db, orderID, flow) {
  const lines = flow === 'cart' ? (await readOrder(db, orderID, flow)).lines || [] : null;
  const ids = lines ? lines.map((line, i) => `${orderID}__${line.lineId || `L${i}`}`) : [orderID];
  const bookings = await Promise.all(ids.map(async (id) => (await db.collection('bookings').doc(id).get()).data() || {}));
  const seatless = bookings.filter((booking) => booking.seatUnconfirmed === true);
  if (seatless.some((booking) => !isOver(booking) && !isCancelRunning(booking))) return true;
  return seatless.some(isCancelRunning) ? 'later' : false;
}

/** 끝난 주문에 남은 일: 자리가 없다는 알림이 안 갔으면 보내고, 늦게 끝난 결제면 두 번 결제했는지 본다. */
async function afterFinish({ db, ref, orderID, lock, nowMs }) {
  if (seatAlertMissing(lock)) {
    // 그 사이 운영자가 받았거나 환불했으면 "자리가 없다"고 다시 알리지 않는다.
    const without = await stillWithoutSeat(db, orderID, lock.flow);
    if (without === 'later') return 'cancel-running';
    const code = ((lock.stages || {}).slot || {}).code || 'SLOT_FULL_AT_CAPTURE';
    if (without && !await alert({ db, orderID, lock, key: 'payment-settle-seat-full', name: seatAlertName(code), tech: [code] })) return 'alert-not-sent';
    await patchOpen(db, ref, { seatToldAtMs: nowMs, ...(lock.settleTwinUntilMs ? {} : { settleOpen: false }) });
    return 'alerted';
  }
  if (lock.settleTwinUntilMs) return watchTwin({ db, ref, orderID, lock, nowMs });
  await patchOpen(db, ref, { settleOpen: false });
  return 'closed';
}

/** 결제 한 건. 시험이 직접 부른다. */
export async function settlePayment({ db, doc, nowMs = Date.now(), handlers = { single: captureSingle, cart: captureCart } }) {
  const orderID = doc.id;
  const ref = doc.ref;
  const seen = (await ref.get()).data() || {};
  if (seen.settleOpen !== true) return 'closed';
  if ((seen.environment === 'sandbox') !== resolveIsSandbox()) return 'other-environment';
  if (seen.finalized === true) return afterFinish({ db, ref, orderID, lock: seen, nowMs });
  // 결제 검토는 처리기가 알린 뒤 captured 로 적는다. 표시만 있고 captured 가 아니면 알리기 전에 끊긴 것이라 다시 한다.
  if ((seen.reviewQuarantined === true && seen.captureState === 'captured') || (seen.promoStageUnknown === true && seen.promoToldAtMs)
    || (seen.captureState === 'none' && !seen.captureVerified)) {
    // 사람이 보기로 이미 알렸거나, 청구를 보낸 적이 없다.
    await patchOpen(db, ref, { settleOpen: false });
    return 'closed';
  }
  const since = Number(seen.settleSinceMs) || 0;
  if (nowMs - Math.max(since, Number(seen.capturePostedAtMs) || 0) < SETTLE_LOOK_AFTER_MS || Number(seen.claimUntil) > nowMs) return 'too-early';

  await handlers[seen.flow === 'cart' ? 'cart' : 'single'](settleRequest(orderID), silentResponse());

  const lock = (await ref.get()).data() || {};
  if (isVoidTombstone(lock)) return 'not-charged';
  if (lock.settleOpen !== true) return lock.finalOutcome || 'handed-over';
  if (lock.finalized === true) return seatAlertMissing(lock) ? 'seat-full' : afterFinish({ db, ref, orderID, lock, nowMs });
  if (Number(lock.unpaidSeenAtMs) >= nowMs && !lock.captureVerified) {
    await patchOpen(db, ref, { settleUnknownSinceMs: 0, settleAlerted: '', settleNextLookMs: nowMs + UNPAID_LOOK_MS });
    return 'not-charged-yet';
  }
  const seatWaits = Number(lock.seatWaitAtMs) >= nowMs;
  if (seatWaits && nowMs - Number(lock.seatWaitSinceMs) < SEAT_WAIT_ALERT_AFTER_MS) return 'seat-wait'; // 다음 실행에서 바로 다시 본다(seatWaitPatch)
  // 아직 못 끝냈다. 돈이 안 나간 것을 본 적이 있으면 그 뒤로 처음 모르게 된 때부터 센다.
  const unknownSince = seatWaits ? Number(lock.seatWaitSinceMs) : Number(lock.settleUnknownSinceMs) || (lock.unpaidSeenAtMs && !lock.captureVerified ? nowMs : since);
  const patch = { settleUnknownSinceMs: unknownSince };
  let outcome = 'waiting';
  // 무엇을 알렸는지 적는다: "결제를 모름"을 알린 뒤에 "돈은 받았는데 예약이 없음"이 되면 그것도 알린다.
  const name = lock.moneyMovedAs ? 'paidMoneyGone' : lock.bookingDurable ? 'afterPaymentStuck' : lock.captureVerified || lock.paidEvidenceAtMs ? 'bookingNotSaved' : 'paymentUnknown';
  let alerted = lock.settleAlerted;
  if (nowMs - unknownSince >= SETTLE_ALERT_AFTER_MS && alerted !== name) {
    const told = await alert({
      db, orderID, lock, key: `payment-settle-stuck-${name}`, name,
      facts: [['사이트가 한 일', '20분 동안 다시 해 봤어요. 앞으로도 한 시간마다 다시 해 봐요']],
      tech: ['SETTLE_STUCK', lock.moneyMovedAs ? lock.moneyMovedAs : lock.captureVerified || lock.paidEvidenceAtMs ? 'CAPTURED' : lock.lastUnknownReason],
    });
    outcome = told ? 'alerted' : 'alert-not-sent';
    if (told) { alerted = name; patch.settleAlerted = name; }
  }
  if (alerted === name && !seatWaits) patch.settleNextLookMs = nowMs + HOUR;
  await patchOpen(db, ref, patch);
  return outcome;
}

export default async function handler(req, res) {
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  try {
    const db = initAdminDb('payment-settle-sweep');
    if (!db) throw new Error('Firestore unavailable');
    const startedAt = Date.now();
    const snap = await db.collection('used_paypal_orders').where('settleOpen', '==', true).get();
    await beat(db, startedAt); // 열린 결제를 읽을 수 있을 때만 "돌고 있다"
    // 오래 못 본 것부터 — 늘 앞의 몇 건만 보다가 뒤가 밀리지 않게.
    const looked = (doc) => Number((doc.data() || {}).settleLookedAtMs) || 0;
    const due = snap.docs
      .filter((doc) => !(Number((doc.data() || {}).settleNextLookMs) > startedAt))
      .sort((a, b) => looked(a) - looked(b))
      .slice(0, MAX_BATCH);
    const outcomes = {};
    const count = (outcome) => { outcomes[outcome] = (outcomes[outcome] || 0) + 1; };
    const settle = async (doc) => {
      try {
        await patchOpen(db, doc.ref, { settleLookedAtMs: Date.now() });
        count(await settlePayment({ db, doc }));
      } catch (error) {
        // 한 건의 오류가 다른 손님의 결제를 막지 않는다. 다음 실행에서 다시 본다.
        count('error');
        console.error('[cron:payment-settle-sweep] failed:', doc.id, error && error.message);
        await captureError(error, { tag: 'payment-settle-sweep' });
      }
    };
    for (let i = 0; i < due.length; i += AT_ONCE) {
      const group = due.slice(i, i + AT_ONCE);
      if (Date.now() - startedAt > START_BUDGET_MS) { group.forEach(() => count('left-for-next-run')); continue; }
      await Promise.all(group.map(settle));
    }
    // 견적 보증금 링크에서 답이 끊긴 결제(quote-pay.js). 여기서 실패해도 위의 결제에는 영향이 없다.
    const quotes = await liveQuotePay(db)?.sweep().catch((error) => { console.error('[cron:payment-settle-sweep] quotes:', error && error.message); return null; });
    if (quotes && quotes.looked) console.log('[cron:payment-settle-sweep] quotes', JSON.stringify(quotes));
    if (due.length) console.log('[cron:payment-settle-sweep]', JSON.stringify({ open: snap.size, ...outcomes }));
    return res.status(200).json({ ok: true, open: snap.size, outcomes });
  } catch (error) {
    console.error('[cron:payment-settle-sweep] error:', error && error.message);
    await captureError(error, { tag: 'payment-settle-sweep' });
    return res.status(500).json({ ok: false, error: 'payment settle sweep failed' });
  }
}
