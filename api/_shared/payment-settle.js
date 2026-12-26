/**
 * 끊긴 결제를 사이트가 스스로 끝내는 일의 공통 부분 (2026-12-25). 하는 쪽 = api/_crons/payment-settle-sweep.js.
 *
 * PayPal 에 "결제해 달라"를 보내기 직전, 시도 기록(used_paypal_orders)에 `settleOpen: true` 가 함께 적힌다(reconcileCapture).
 * 결제·예약이 다 끝나거나(확정·미결제로 닫힘) 사람이 볼 일로 넘어가면 false. 함수가 중간에 죽으면 true 로 남아 스윕이 이어서 끝낸다.
 */
const MINUTE = 60_000;
/** 처음 요청(함수 한도 60초, 맡은 시간 120초)이 확실히 끝난 뒤에만 손댄다. */
export const SETTLE_LOOK_AFTER_MS = 3 * MINUTE;
/** 이때까지 결과를 못 알아내거나 예약을 못 끝내면 운영자에게 알린다. */
export const SETTLE_ALERT_AFTER_MS = 20 * MINUTE;
/** 남은 자리를 다른 손님이 결제하는 중이라 기다린다. 보통 10분이면 끝나므로 이만큼 지나야 막힌 것으로 본다. */
export const SEAT_WAIT_ALERT_AFTER_MS = 20 * MINUTE;
/** 기다리는 동안은 앞서 알린 일(결제를 모름 등)도 다시 처음부터 센다: 5분마다 보고, 운영자가 먼저 확인 메일을 보내지 못한다. */
export function seatWaitPatch(lock, nowMs = Date.now()) {
  const since = Number(lock && lock.seatWaitSinceMs) || nowMs;
  return { seatWaitAtMs: nowMs, seatWaitSinceMs: since, ...(nowMs - since < SEAT_WAIT_ALERT_AFTER_MS ? { settleAlerted: '', settleNextLookMs: 0, settleUnknownSinceMs: nowMs } : {}) };
}
/** PayPal 은 손님의 승인을 3시간만 들고 있다. 그 뒤엔 늦게 도착한 청구도 돈을 못 받는다. */
export const APPROVAL_LAPSED_MS = 195 * MINUTE;
/** 청구 요청은 25초 안에 끊긴다. 이만큼 지나 "안 냈다"는 답을 봤으면 그 요청은 이미 지나간 일이다. */
const LATE_ANSWER_MS = 30 * MINUTE;

const SETTLE_RUN = Symbol('payment-settle-run');

/** 스윕이 결제 처리기를 부를 때 쓰는 요청. 표시가 Symbol 이라 인터넷에서 온 요청은 흉내 낼 수 없다. 조회만 한다(lookupOnly). */
export function settleRequest(orderID) {
  return { method: 'POST', headers: {}, body: { orderID, reconcile: true, lookupOnly: true }, [SETTLE_RUN]: true };
}

export function isSettleRun(req) {
  return !!req && req[SETTLE_RUN] === true;
}

const beatRef = (db) => db.collection('ops_heartbeats').doc('payment-settle-sweep');
/** 스윕이 돌 때마다 남기는 시각. */
export const beat = (db, nowMs = Date.now()) => beatRef(db).set({ atMs: nowMs });
async function sweepIsRunning(db) {
  const snap = await beatRef(db).get();
  return snap.exists && Date.now() - Number((snap.data() || {}).atMs || 0) < 20 * MINUTE;
}

/** 이 주문을 스윕이 이어서 볼 것인가. true 면 지금 알리지 않는다(못 끝내면 스윕이 알린다). 못 읽었으면 false = 바로 알린다. */
export async function settleWillFollow(db, orderID) {
  if (!db || !orderID) return false;
  try {
    const snap = await db.collection('used_paypal_orders').doc(String(orderID)).get();
    const lock = snap.exists ? snap.data() || {} : {};
    if (lock.settleOpen !== true || lock.finalized === true) return false;
    return await sweepIsRunning(db); // 스윕이 멈춰 있으면 미루지 않고 바로 알린다
  } catch {
    return false;
  }
}

/** 멈춘 후속처리(held)를 따로 알리지 않아도 되는가: 스윕이 이어서 끝내거나, 할인 코드 때문에 멈춘 것을 이미 그 이유로 알렸다. */
export async function heldIsHandled(db, orderID) {
  if (await settleWillFollow(db, orderID)) return true;
  try {
    return ((await db.collection('used_paypal_orders').doc(orderID).get()).data() || {}).promoToldAtMs > 0;
  } catch {
    return false;
  }
}

/**
 * 스윕이 늦게 끝낸 결제에 붙이는 표시: 하루 동안 "그 사이 다른 주문으로 또 결제했는지" 본다.
 *   끝났다는 표시와 같은 저장에 적힌다 — 스윕이 바로 뒤에 죽어도 확인이 빠지지 않는다.
 */
export function watchForSecondPayment(nowMs = Date.now()) {
  return { settleOpen: true, settleTwinUntilMs: nowMs + 24 * 60 * MINUTE, settleNextLookMs: 0 };
}

/** 자리가 없어 멈춘 예약: "자리가 없다"는 알림이 정말 갔는지 스윕이 한 번 더 본다. 안 갔으면 스윕이 알린다. */
export function followSeatAlert(nowMs = Date.now()) {
  return { settleOpen: true, settleNextLookMs: nowMs + 5 * MINUTE };
}
/** 자리를 받지 못한 것이 분명한 답. 자리가 찼거나, 결제하는 사이 운영자가 그 시간대를 닫거나 지웠다 → 확정하지 않고 운영자가 정한다. */
const NO_SEAT = ['SLOT_FULL_AT_CAPTURE', 'SLOT_INACTIVE', 'SLOT_NOT_IN_TOUR', 'SLOT_TOUR_NOT_FOUND', 'SLOT_CAPACITY_UNSET', 'SLOT_PRICE_MODIFIER_INVALID'];
export const hasNoSeat = (code) => NO_SEAT.includes(code);
export const seatAlertName = (code) => (!code || code === 'SLOT_FULL_AT_CAPTURE' ? 'seatFull' : hasNoSeat(code) ? 'seatClosed' : code === 'SLOT_AMBIGUOUS' ? 'seatUnknown' : 'seatNotConfirmed');
/** 정해진 답이 아니라 잠깐의 저장 오류다. 스윕이 이어서 볼 주문이면 확정하지 않고 스윕이 자리를 다시 확정한다. */
export const seatCheckBroke = (code) => !String(code || '').startsWith('SLOT_') || code === 'SLOT_CONFIRM_FAILED';
export const seatAlertMissing = (lock) => lock.finalized === true && lock.finalOutcome === 'seat_full' && !lock.seatToldAtMs;

/**
 * 청구를 보냈지만 돈이 안 나간 것이 확실한가 — 마지막 청구를 보낸 지 3시간 15분이 지났고(승인이 끝남),
 *   PayPal 이 주문은 있는데 결제는 없다고 답했거나, 전에 그렇게 답한 주문을 이제 못 찾을 때(404 = 끝난 주문을 지움).
 *   404 만으로는 안 된다(다른 계정·환경으로 물어도 404 다).
 */
export function chargeNeverLanded(lock, lookup, nowMs = Date.now()) {
  const postedAt = Number(lock && lock.capturePostedAtMs) || 0;
  if (lock && lock.paidEvidenceAtMs) return false; // 웹훅이 "돈이 들어왔다"고 했다
  if (!postedAt || nowMs - postedAt < APPROVAL_LAPSED_MS || !lookup) return false;
  if (lookup.state === 'approved' || lookup.state === 'not_captured') return true;
  return lookup.reason === 'lookup-http-404' && Number(lock.unpaidSeenAtMs) - postedAt >= LATE_ANSWER_MS;
}

/** 아침 요약에 셀 결제인가: 20분 넘게 결과를 모르거나 예약을 못 끝낸 것. PayPal 이 방금 "안 냈다"고 한 주문은 닫히기를 기다리는 중이라 빼고, 끝난 것도 뺀다. */
export function isStuckPayment(lock, nowMs = Date.now()) {
  if ((lock.finalized === true && !seatAlertMissing(lock)) || nowMs - Number(lock.settleSinceMs || 0) < SETTLE_ALERT_AFTER_MS) return false;
  return Boolean(lock.captureVerified || lock.paidEvidenceAtMs) || nowMs - Number(lock.unpaidSeenAtMs || 0) > 60 * MINUTE;
}
