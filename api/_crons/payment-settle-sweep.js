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
import { isVoidTombstone } from '../_shared/payment-fulfillment-recovery.js';
import { SETTLE_ALERT_AFTER_MS, SETTLE_LOOK_AFTER_MS, settleRequest } from '../_shared/payment-settle.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { paymentAlertText } from '../_shared/payment-alert-text.js';
import { captureError } from '../_shared/sentry.js';
import captureSingle from '../capturePaypalOrder.js';
import captureCart from '../captureCartOrder.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const UNPAID_LOOK_MS = 30 * MINUTE; // PayPal 이 "안 냈다"고 한 주문은 승인이 끝날 때까지 천천히 본다
const MAX_BATCH = 20;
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

async function readTrip(db, orderID, flow) {
  try {
    const snap = await db.collection(flow === 'cart' ? 'cart_orders' : 'paypal_order_snapshots').doc(orderID).get();
    return snap.exists ? snap.data() || {} : {};
  } catch { return {}; }
}

/** @returns {Promise<boolean>} 텔레그램에 실제로 갔으면 true. 못 갔으면 다음 실행에서 다시 알린다. */
async function alert({ db, orderID, lock, key, name, facts = [], tech = [] }) {
  const result = await throttledTelegramAlert({
    key: `${key}-${orderID}`, channel: 'admin', severity: 'critical',
    message: paymentAlertText(name, { ref: orderID, trip: await readTrip(db, orderID, lock.flow), facts, tech }),
    context: { orderID, source: 'payment-settle-sweep' },
  });
  return Boolean(result && result.ok && result.alerted);
}

/**
 * 스윕이 늦게 찾아 저장한 예약과 같은 예약을 손님이 그 사이 다른 주문으로 또 결제했는가(다른 휴대폰·브라우저).
 *   돌려줄지는 사람이 정한다 — 두 자리를 산 손님일 수 있다.
 */
async function findSameBooking(db, orderID) {
  const mine = await db.collection('bookings').doc(orderID).get();
  const booking = mine.exists ? mine.data() || {} : {};
  if (!booking.payerMatchEmail || !booking.tourDate) return null;
  const others = await db.collection('bookings').where('payerMatchEmail', '==', booking.payerMatchEmail).get();
  const twin = others.docs.find((doc) => {
    const other = doc.data() || {};
    return doc.id !== orderID && other.productType === booking.productType && other.tourDate === booking.tourDate
      && other.captureID && other.captureID !== booking.captureID && !/CANCEL|REFUND/.test(String(other.status || '').toUpperCase());
  });
  return twin ? twin.id : null;
}

/** 두 번 결제한 것 같으면 알린다. 알림이 못 갔으면 기록을 다시 열어 다음 실행에서 또 알린다. */
async function tellTwin({ db, ref, orderID, lock }) {
  const twin = await findSameBooking(db, orderID);
  const told = !twin || await alert({ db, orderID, lock, key: 'payment-settle-twice', name: 'paidTwice', facts: [['다른 예약', twin]], tech: ['SAME_BOOKING'] });
  if (!told || lock.settleTwinOpen === true) await ref.set({ settleOpen: !told, settleTwinOpen: !told }, { merge: true });
  return twin ? 'confirmed-twice' : 'confirmed';
}

/** 결제 한 건. 시험이 직접 부른다. */
export async function settlePayment({ db, doc, nowMs = Date.now(), handlers = { single: captureSingle, cart: captureCart } }) {
  const orderID = doc.id;
  const ref = doc.ref;
  const seen = (await ref.get()).data() || {};
  if (seen.settleOpen !== true) return 'closed';
  if ((seen.environment === 'sandbox') !== resolveIsSandbox()) return 'other-environment';
  if (seen.finalized === true && seen.settleTwinOpen === true) return tellTwin({ db, ref, orderID, lock: seen }); // 지난번에 알림이 못 갔다
  if (seen.finalized === true || seen.reviewQuarantined === true || seen.promoStageUnknown === true
    || (seen.captureState === 'none' && !seen.captureVerified)) {
    // 끝났거나, 사람이 보기로 이미 알렸거나, 청구를 보낸 적이 없다.
    await patchOpen(db, ref, { settleOpen: false });
    return 'closed';
  }
  const since = Number(seen.settleSinceMs) || 0;
  if (nowMs - Math.max(since, Number(seen.capturePostedAtMs) || 0) < SETTLE_LOOK_AFTER_MS || Number(seen.claimUntil) > nowMs) return 'too-early';

  await handlers[seen.flow === 'cart' ? 'cart' : 'single'](settleRequest(orderID), silentResponse());

  const lock = (await ref.get()).data() || {};
  if (isVoidTombstone(lock)) return 'not-charged';
  if (lock.settleOpen !== true) {
    if (lock.finalOutcome === 'confirmed' && lock.flow !== 'cart') return tellTwin({ db, ref, orderID, lock });
    return lock.finalOutcome || 'handed-over';
  }
  if (Number(lock.unpaidSeenAtMs) >= nowMs && !lock.captureVerified) {
    await patchOpen(db, ref, { settleUnknownSinceMs: 0, settleNextLookMs: nowMs + UNPAID_LOOK_MS });
    return 'not-charged-yet';
  }
  // 아직 못 끝냈다. 돈이 안 나간 것을 본 적이 있으면 그 뒤로 처음 모르게 된 때부터 센다.
  const unknownSince = Number(lock.settleUnknownSinceMs) || (lock.unpaidSeenAtMs && !lock.captureVerified ? nowMs : since);
  const patch = { settleUnknownSinceMs: unknownSince };
  let outcome = 'waiting';
  if (nowMs - unknownSince >= SETTLE_ALERT_AFTER_MS && !lock.settleAlertedAtMs) {
    const told = await alert({
      db, orderID, lock, key: 'payment-settle-stuck',
      name: lock.bookingDurable ? 'afterPaymentStuck' : lock.captureVerified ? 'bookingNotSaved' : 'paymentUnknown',
      facts: [['사이트가 한 일', '20분 동안 다시 해 봤어요. 앞으로도 한 시간마다 다시 해 봐요']],
      tech: ['SETTLE_STUCK', lock.captureVerified ? lock.captureVerified.captureID : lock.lastUnknownReason],
    });
    outcome = told ? 'alerted' : 'alert-not-sent';
    if (told) patch.settleAlertedAtMs = nowMs;
  }
  if (lock.settleAlertedAtMs || patch.settleAlertedAtMs) patch.settleNextLookMs = nowMs + HOUR;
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
    // 오래 못 본 것부터 — 늘 앞의 몇 건만 보다가 뒤가 밀리지 않게.
    const looked = (doc) => Number((doc.data() || {}).settleLookedAtMs) || 0;
    const due = snap.docs
      .filter((doc) => !(Number((doc.data() || {}).settleNextLookMs) > startedAt))
      .sort((a, b) => looked(a) - looked(b))
      .slice(0, MAX_BATCH);
    const outcomes = {};
    const count = (outcome) => { outcomes[outcome] = (outcomes[outcome] || 0) + 1; };
    for (const doc of due) {
      if (Date.now() - startedAt > START_BUDGET_MS) { count('left-for-next-run'); continue; }
      try {
        await patchOpen(db, doc.ref, { settleLookedAtMs: Date.now() });
        count(await settlePayment({ db, doc }));
      } catch (error) {
        // 한 건의 오류가 다른 손님의 결제를 막지 않는다. 다음 실행에서 다시 본다.
        count('error');
        console.error('[cron:payment-settle-sweep] failed:', doc.id, error && error.message);
        await captureError(error, { tag: 'payment-settle-sweep' });
      }
    }
    if (due.length) console.log('[cron:payment-settle-sweep]', JSON.stringify({ open: snap.size, ...outcomes }));
    return res.status(200).json({ ok: true, open: snap.size, outcomes });
  } catch (error) {
    console.error('[cron:payment-settle-sweep] error:', error && error.message);
    await captureError(error, { tag: 'payment-settle-sweep' });
    return res.status(500).json({ ok: false, error: 'payment settle sweep failed' });
  }
}
