/**
 * 견적 손님의 보증금 결제 (2026-12-29, 스위치 quote_pay_enabled, 꺼짐이 기본). 링크 하나로 손님이 PayPal 로 내면 저절로 확인되고 예약이 들어간다.
 *
 * 돈에 대한 규칙
 *   - 금액은 견적 문서의 depositUsdCents 뿐이다. 화면이 보낸 금액은 받지 않는다.
 *   - 견적 하나에 열린 PayPal 주문은 하나다. 두 창에서 열어도 같은 주문이라 한 번만 청구된다.
 *   - 청구를 보내기 전에 'charging' 을 먼저 적는다. 답이 끊기면 PayPal 에 물어보고(조회만), 모르는 동안 새 주문을 만들지 않는다.
 *   - 받은 금액과 통화가 다르면 예약을 넣지 않고 운영자가 본다. 여기서 환불하지 않는다.
 *
 * quote.pay = { n, orderID, state, createdAtMs, agreedAtMs, chargingAtMs?, paidAtMs?, tries?,
 *   money?, captureIDs?, refundedCents?, refundAskAtMs?, extra?, linked?(들어온 돈의 장부 quote-money.js. 입금마다 한 줄),
 *   undo?(환불로 닫기 전의 모습. 환불이 실패하면 되돌린다), askAtMs?(답을 모르는 청구가 있다. 마지막으로 물어본 때),
 *   unsaid?: { [알림]: 때 }, unsaidAtMs?(못 간 급한 알림. 그 일이 풀리거나 하루가 지날 때까지 다시 보낸다) }
 *   state: open(아직 안 냄) → charging(청구를 보냄) → captured
 *          unknown(답을 모름) · pending(PayPal 이 검토 중) · dead(못 쓰는 주문, 다시 만든다) · review(운영자가 볼 돈: 금액이 다르거나, 그만둔 견적에 들어왔거나, 두 번 들어왔다)
 *          lost(여섯 시간 넘게 답을 모름. 운영자에게 알리고 이레까지 계속 물어본다) · refunded(보증금을 모두 돌려줬다)
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { classifyCaptureResponse, classifyOrderLookup } from './payment-fulfillment-recovery.js';
import { verifyCaptureIntegrity } from './paypal-capture-verify.js';
import { kstDatePlusDays } from './calendar-date.js';
import { allReturned, blocksPayment, isPaid, leftOf, moneyState, putMoney, refundFailed, timesPaid } from './quote-money.js';
import { payRows } from './auto-quote-letter.js';
import { DEPOSIT_QUOTES, isQuoteId, quoteBookingId, quoteBookings, stepQuote, usdText } from './deposit-quote.js';

export const QUOTE_PAY_FLAG = 'quote_pay_enabled';
/** 열린 주문을 교체할 때만 구분한다. 청구 확인과 웹훅에서는 그대로 unknown이다. */
export const ORDER_GONE = Symbol('ORDER_GONE');
const KEY_RE = /^[A-Za-z0-9_-]{22}$/;
/** PayPal 이 승인을 기억하는 때(3시간)보다 짧게. 지나면 새 주문을 만든다. */
const ORDER_LIFE_MS = 150 * 60_000;
/** 청구를 보낸 함수가 끝났을 때. 그 전에는 다른 요청이 끼어들지 않는다. */
const CHARGE_LEASE_MS = 90_000;
/** 청구하는 동안 그날을 잡아 두는 표(날짜마다 한 줄: 견적 번호와 언제까지인지만). 답을 모르는 청구는 이만큼 뒤에 풀린다. */
export const QUOTE_DAY_LOCKS = 'quote_day_locks';
const DAY_LOCK_MS = 10 * 60_000;
/** 이만큼 지나도 PayPal 이 모른다고 하면 사람이 본다. 그때부터 운영자가 손으로 끝낼 수 있다. */
const GIVE_UP_MS = 6 * 3_600_000;
/** 그래도 모르면 안 낸 것으로 본다(PayPal 의 승인은 세 시간이면 끝난다). 그 뒤에는 손님 정보도 제때 지워진다. */
const FORGET_MS = 7 * 86_400_000;
/** 못 간 알림을 다시 보내는 동안. */
const UNSAID_MS = 86_400_000;
const BUSY = ['charging', 'unknown', 'pending'];
const WAITING = [...BUSY, 'lost'];
/** 이 주문의 끝을 아직 모르거나, 다시 낼 수 있다. */
const RUNNING = ['open', 'dead', ...WAITING];
/** 환불만 적은 줄은 입금 처리를 기다린다. 옛 장부는 미결 주문에 환불이 있는 경우만 다시 확인한다. */
function settled(quote, row) {
  if (!row) return false;
  if (row.capture) return row.capture !== 'waiting';
  return isPaid(quote) || !RUNNING.includes(quote.pay.state) || !Object.keys(row.refunds || {}).length;
}
/** 옛 주문의 소식으로 지금 물어보는 주문의 차례를 지우지 않는다. */
const waitingForOther = (pay, orderID) => pay.orderID !== orderID && WAITING.includes(pay.state);
/** 앞 주문의 환불로 새 주문을 닫지 않는다. 남은 돈과 처리 중인 환불은 blocksPayment 가 막는다. */
const openForOther = (quote, orderID) => !isPaid(quote) && quote.pay.orderID !== orderID && ['open', 'dead'].includes(quote.pay.state);
/** 안 가면 돈을 놓치는 알림과, 그 일이 아직 안 풀렸는지. */
const URGENT = {
  review: (quote) => NEEDS_LOOK.includes(quote.pay.state) && (!isPaid(quote) || (quote.pay.state === 'review' && timesPaid(quote.pay) <= 1)),
  twice: (quote) => isPaid(quote) && timesPaid(quote.pay) > 1,
  refundFailed: (quote) => refundFailed(quote.pay),
  refundFailedLook: (quote) => refundFailed(quote.pay),
};
/** 다른 길로 받은 보증금이 있는가. 링크의 돈을 한 번도 못 봤는데 받은 견적이면 다른 길로 받은 것이다. */
const byHand = (quote) => Boolean(quote.pay.extra || (isPaid(quote) && !quote.pay.money && !quote.pay.linked));
const centsOf = (value) => Math.round(Number(value) * 100) || 0;
/** 운영자가 PayPal 을 봐야 하는 상태. */
export const NEEDS_LOOK = ['review', 'lost'];

/** PayPal 의 환불 상태를 우리 말로. 모르는 말이면 '' = 아직 아무것도 하지 않는다. */
export function refundState(status) {
  const word = String(status || '').toUpperCase();
  return word === 'COMPLETED' || word === 'PENDING' ? word : ['FAILED', 'CANCELLED', 'CANCELED'].includes(word) ? 'FAILED' : '';
}

/** 예약 문서의 지문. 환불로 닫은 뒤 사람이 고쳤는지(캘린더, 배차) 가린다. */
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.keys(value).sort().map((key) => [key, sorted(value[key])]) : value);
const markOf = (row) => createHash('sha256').update(JSON.stringify(sorted(row))).digest('hex');

/** 환불로 닫은 뒤 하나라도 고치거나 지웠으면 모두 그대로 둔다. */
function restoreBookings(tx, refs, rows, undo) {
  // 입금 소식보다 환불이 먼저 왔다. 애초에 만든 예약이 없으면 견적만 되돌린다.
  if (!isPaid(undo) && undo.rows.every((was) => !was)) return rows.every((row) => !row);
  if (undo.rows.some((was, i) => !was || !rows[i] || markOf(rows[i]) !== was.mark)) return false;
  undo.rows.forEach((was, i) => { tx.update(refs[i], { status: was.status, adminStatus: was.adminStatus, balanceDueKRW: was.balanceDueKRW }); });
  return true;
}

export const newPayKey = () => randomBytes(16).toString('base64url');
export const quotePayUrl = (origin, id, key) => `${origin}/quote#t=${id}.${key}`;
/** 손님 돈이 오가는 중인가. 그동안 운영자는 그만두거나 손으로 확인할 수 없다. */
export const isPaying = (quote) => Boolean(quote && quote.pay && BUSY.includes(quote.pay.state));

/** 링크의 글자를 견적 번호와 열쇠로. */
export function readPayLink(value) {
  const [id, key, ...rest] = typeof value === 'string' ? value.split('.') : [];
  return !rest.length && isQuoteId(id) && KEY_RE.test(key || '') ? { id, key } : null;
}
/** 물어볼 때 본 청구와 지금의 청구가 같은가. */
/** 이 주문으로 보낸 청구를 PayPal 이 하나도 빠짐없이 거절했다고 말했는가. 그러면 돌고 있는 청구가 없으니 바로 다시 낼 수 있다. */
const allDeclined = (pay) => !pay.chargingAtMs || (pay.tries > 0 && pay.declinedTry === pay.tries);
const sameTry = (a, b) => (a.tries || 0) === ((b && b.tries) || 0) && (a.chargingAtMs || 0) === ((b && b.chargingAtMs) || 0);
const sameKey = (a, b) => typeof a === 'string' && KEY_RE.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** 이 견적이 지금 손님에게 어떤 것인가. */
export function payStateOf(quote, today) {
  const pay = quote.pay ? quote.pay.state : '';
  if (quote.status === 'canceled') return pay === 'refunded' ? 'refunded' : 'closed';
  if (isPaid(quote)) return 'paid';
  if (NEEDS_LOOK.includes(pay) || isPaying(quote) || blocksPayment(quote.pay)) return 'checking';
  return quote.days[0].date < today ? 'closed' : 'open';
}

/** 내기 전에 그날을 다시 볼 견적인가: 문의에서 채운 것이고, 운영자가 겹치는 날인 것을 알고 보낸 것이 아니다. */
export const checksDays = (quote) => Array.isArray(quote.rides) && quote.daysOk !== true;

/** 글에 적은 결제 기한이 지났다. 이미 시작한 결제는 막지 않고, 새로 시작하는 것만 막는다. */
export const isLate = (quote, nowMs) => (Number.isSafeInteger(quote.payByMs) && nowMs > quote.payByMs) || hasLeft(quote, nowMs);
/** 첫 차가 떠나는 때. 시각을 모르는 견적은 null. */
export function leavesAtMs(quote) {
  const starts = (Array.isArray(quote.rides) ? quote.rides : []).filter((ride) => ride.date && ride.time).map((ride) => Date.parse(`${ride.date}T${ride.time}:00+09:00`));
  return starts.length ? Math.min(...starts) : null;
}
/** 첫 차가 떠날 때가 지났다. 글에 기한이 없어도 이때부터는 시작한 결제도 청구하지 않는다: 지난 여행의 예약이 확정되면 안 된다. 시각을 모르는 견적은 날짜로만 본다(payStateOf). */
export function hasLeft(quote, nowMs) {
  const leaves = leavesAtMs(quote);
  return leaves !== null && nowMs >= leaves;
}

/** 손님에게 보일 것만. 우리만 보는 장소, 메일, 누가 눌렀는지는 넣지 않는다. 닫힌 견적은 아무것도 말하지 않는다. */
export function guestQuote(quote, today, nowMs = 0) {
  const state = payStateOf(quote, today);
  if (state === 'closed') return { state };
  if (state === 'open' && isLate(quote, nowMs)) return { state: 'late', language: quote.language };
  // 돌려준 뒤에는 링크를 가진 사람에게 이름과 여행 날짜를 더 보여 주지 않는다
  if (state === 'refunded') {
    const cents = quote.pay.refundedCents || quote.depositUsdCents; // 받은 돈이 견적과 달랐으면 진짜로 돌려준 돈을 말한다
    return { state, language: quote.language, depositKRW: cents === quote.depositUsdCents ? quote.depositKRW : 0, depositUSD: usdText(cents) };
  }
  return {
    state, guestName: quote.noName ? '' : quote.guestName, language: quote.language, pax: quote.pax, stopWait: quote.stopWait === true,
    totalKRW: quote.totalKRW, depositKRW: quote.depositKRW, depositUSD: usdText(quote.depositUsdCents),
    days: quote.days.map(({ date, balanceKRW }) => ({ date, balanceKRW })),
    rows: payRows(quote),
  };
}

/**
 * @param {object} deps
 * @param {any} deps.db
 * @param {'live'|'sandbox'} deps.env      견적을 만든 환경과 같아야만 결제한다(미리보기가 진짜 견적을 건드리지 않게)
 * @param {{ create: Function, lookup: Function, capture: Function, captured: Function, refund: Function }} deps.paypal
 * @param {(kind: string, quote: object) => Promise<unknown>} deps.tell   안 갔으면 false
 * @param {() => unknown} deps.stamp       예약의 createdAt
 * @param {(id: string, quote: object) => Promise<boolean|null>} [deps.daysFree]   그날들에 차를 낼 수 있는가. null = 읽지 못했다
 */
export function createQuotePay({ db, env, paypal, tell, stamp, daysFree = async () => true, now = Date.now }) {
  const quotes = db.collection(DEPOSIT_QUOTES);
  const today = () => kstDatePlusDays(now());

  /** 운영자에게 알린다. 급한 알림이 안 갔으면 적어 두고 sweep 이 다시 보낸다. */
  async function say(kind, quote) {
    if (await tell(kind, quote) !== false || !URGENT[kind]) return;
    await quotes.doc(quote.id).update({ [`pay.unsaid.${kind}`]: now(), 'pay.unsaidAtMs': now() }).catch((error) => { console.warn('[quote-pay] unsaid:', error.message); });
  }

  async function read(link) {
    const parsed = readPayLink(link);
    if (!parsed) return null;
    const ref = quotes.doc(parsed.id);
    const snap = await ref.get();
    const quote = snap.exists ? snap.data() : null;
    return quote && sameKey(quote.payKey, parsed.key) && quote.env === env ? { id: parsed.id, ref, quote } : null;
  }

  /**
   * pay 칸만 고친다. 그 사이 다른 주문으로 바뀌었거나, 받았거나 돌려준 것으로 끝났으면 그대로 둔다.
   * seen = 이 답을 물어볼 때의 pay. 그 뒤에 새 청구가 나갔으면 늦게 온 옛 답이 새 청구의 잠금을 풀지 못한다.
   */
  async function setPay(ref, orderID, patch, seen, only = null) {
    return db.runTransaction(async (tx) => {
      const quote = (await tx.get(ref)).data();
      if (!quote || !quote.pay || quote.pay.orderID !== orderID || !RUNNING.includes(quote.pay.state) || !sameTry(quote.pay, seen) || (only && !only.includes(quote.pay.state))) return quote;
      const ask = WAITING.includes(patch.state) && !quote.pay.askAtMs ? { askAtMs: now() } : {}; // 답을 모르게 됐으면 sweep 의 줄에 세운다
      const next = { ...quote, pay: { ...quote.pay, ...patch, ...ask }, updatedAtMs: now() };
      if (['open', 'dead'].includes(patch.state) && blocksPayment(next.pay)) next.pay.state = moneyState(next, next.pay);
      tx.set(ref, next);
      return next;
    });
  }

  /** PayPal 이 받았다고 한 주문을 견적과 예약에 적는다. 몇 번을 불러도 한 번만 적힌다. */
  async function settle({ id, ref }, orderID, capture, seen) {
    const first = (await ref.get()).data();
    const verdict = verifyCaptureIntegrity({ capture, expectedAmountMinor: first.depositUsdCents, expectedCurrency: 'USD' });
    if (verdict.pending) return setPay(ref, orderID, { state: 'pending' }, seen);
    const money = capture.purchase_units?.[0]?.payments?.captures?.[0] || {};
    const status = String(money.status).toUpperCase();
    const returned = status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED'; // 받았다가 돌려준 돈이다. 안 낸 것으로 보고 새 주문을 만들면 안 된다
    if (!verdict.ok && !returned && verdict.code === 'CAPTURE_NOT_COMPLETED') { // 거절됐다. 이 주문은 다시 쓸 수 없다
      const was = first.pay && first.pay.state;
      const next = await setPay(ref, orderID, { state: 'dead' }, seen);
      if (was === 'pending' && next.pay.state === 'dead') await say('refused', { id, ...next });
      return next;
    }
    if (!money.id) { // 무슨 답인지 알 수 없다. 적을 돈의 번호도 없다
      const next = await setPay(ref, orderID, { state: 'review' }, seen);
      if ((!first.pay || first.pay.state !== 'review') && next.pay.state === 'review') await say('review', { id, ...next });
      return next;
    }
    const at = now();
    const done = await db.runTransaction(async (tx) => {
      let quote = (await tx.get(ref)).data();
      if (settled(quote, (quote.pay.money || {})[money.id])) return { quote, news: '' };
      const waiting = waitingForOther(quote.pay, orderID);
      const tellPaid = quote.pay.linked || quote.status === 'canceled';
      const pay = putMoney({ ...quote.pay, paidAtMs: quote.pay.paidAtMs || at, ...(byHand(quote) ? { extra: true } : {}) }, money.id,
        { orderID, cents: centsOf(money.amount && money.amount.value) || quote.depositUsdCents, capture: status === 'REFUNDED' ? 'refunded' : 'settled' }, at);
      const held = leftOf(pay.money[money.id]) > 0;
      // 다른 입금의 전액 환불로만 닫혔다면, 뒤늦게 확인한 새 입금으로 예약을 되살리거나 처음 만든다.
      if (verdict.ok && held && pay.undo && quote.status === 'canceled') {
        const { undo } = pay;
        delete pay.undo;
        if (isPaid(undo)) {
          const refs = quote.days.map((day, i) => db.collection('bookings').doc(quoteBookingId(id, i)));
          const rows = [];
          for (const one of refs) rows.push((await tx.get(one)).data());
          if (restoreBookings(tx, refs, rows, undo)) quote = { ...quote, status: undo.status, canceledAtMs: null };
        } else if (undo.rows.every((row) => !row)) {
          quote = { ...quote, status: undo.status, canceledAtMs: null, pay: { ...pay, state: 'review' } };
        }
      }
      const step = verdict.ok && held ? stepQuote(quote, 'deposit', { nowMs: at, by: 'paypal', online: true }) : {};
      if (!step.ok || !step.patch) { // 금액이 다르거나, 그만둔 견적이거나, 이미 받은 견적에 또 들어왔다
        const open = (!held || status === 'REFUNDED') && openForOther(quote, orderID);
        const next = { ...quote, pay: { ...pay, state: waiting || open ? quote.pay.state : moneyState(quote, pay) }, rev: quote.rev + 1, updatedAtMs: at };
        tx.set(ref, next);
        if (!held) return { quote: next, news: next.pay.state === 'review' && quote.pay.state !== 'review' ? 'review' : '' };
        return { quote: next, news: !isPaid(quote) ? 'review' : timesPaid(pay) > 1 ? 'twice' : tellPaid ? 'paid' : '' };
      }
      const next = { ...quote, ...step.patch, rev: quote.rev + 1 };
      next.pay = { ...pay, state: waiting ? quote.pay.state : moneyState(next, pay) };
      const rows = quoteBookings(id, next).map((row) => ({ ...row, ref: db.collection('bookings').doc(row.id) }));
      const there = [];
      for (const row of rows) there.push((await tx.get(row.ref)).exists);
      rows.forEach((row, i) => { if (!there[i]) tx.set(row.ref, { ...row.data, quoteOrderID: orderID, paypalEnvironment: env, createdAt: stamp() }); });
      tx.set(ref, next);
      return { quote: next, news: 'paid' };
    });
    if (done.news) await say(done.news, { id, ...done.quote });
    return done.quote;
  }

  /** 답을 모르는 주문을 PayPal 에 물어본다. 청구는 보내지 않는다. */
  async function reconcile(found) {
    const seen = found.quote.pay;
    const { orderID, state, chargingAtMs } = seen;
    if (state === 'charging' && now() - chargingAtMs < CHARGE_LEASE_MS) return found.quote; // 아직 청구하는 중이다
    const look = classifyOrderLookup(await paypal.lookup(orderID), orderID);
    if (look.state === 'captured') return settle(found, orderID, look.capture, seen);
    // 승인만 됐거나 안 낸 주문 = 돈이 움직이지 않았다. 같은 주문을 다시 쓴다(같은 주문은 PayPal 이 한 번만 받는다)
    if (look.state === 'approved' || look.state === 'not_captured') return setPay(found.ref, orderID, { state: 'open' }, seen, WAITING);
    if (state === 'lost') return now() - chargingAtMs > FORGET_MS ? setPay(found.ref, orderID, { state: 'dead' }, seen, ['lost']) : found.quote;
    if (look.state === 'unknown' && state !== 'pending' && now() - chargingAtMs > GIVE_UP_MS) {
      const next = await setPay(found.ref, orderID, { state: 'lost' }, seen, ['charging', 'unknown']);
      if (next && next.pay.state === 'lost') await say('review', { id: found.id, ...next });
      return next;
    }
    return setPay(found.ref, orderID, { state: 'unknown' }, seen, ['charging']);
  }

  async function view(link) {
    const found = await read(link);
    if (!found) return null;
    const quote = isPaying(found.quote) || (found.quote.pay && found.quote.pay.state === 'lost') ? await reconcile(found).catch(() => found.quote) : found.quote;
    return guestQuote(quote, today(), now());
  }

  /** 낼 주문 하나. @returns {{ state: string, orderID?: string } | null} */
  async function order(link, agreed) {
    const found = await read(link);
    if (!found) return null;
    let { quote } = found;
    if (isPaying(quote) || (quote.pay && quote.pay.state === 'lost')) quote = await reconcile(found);
    let state = payStateOf(quote, today());
    if (state !== 'open') return { state };
    if (agreed !== true) return { state: 'agree' };
    const pay = quote.pay || { n: 0, state: 'dead' };
    if (pay.state === 'open') {
      const result = await paypal.lookup(pay.orderID).catch(() => null);
      const look = classifyOrderLookup(result, pay.orderID);
      if (look.state === 'captured') { quote = await settle(found, pay.orderID, look.capture, pay); return { state: payStateOf(quote, today()) }; }
      const age = now() - pay.createdAtMs;
      const expiredAndGone = result === ORDER_GONE && Number.isFinite(pay.createdAtMs) && age > ORDER_LIFE_MS;
      if (look.state === 'unknown' && !expiredAndGone) return { state: 'busy' };
      if (age < ORDER_LIFE_MS && !isLate(quote, now()) && !checksDays(quote)) return { state: 'open', orderID: pay.orderID };
      if (!allDeclined(pay) && now() - pay.chargingAtMs < CHARGE_LEASE_MS) return { state: 'busy' }; // 방금 보낸 청구가 PayPal 에서 아직 돌고 있을 수 있다
    }
    if (isLate(quote, now())) return { state: 'late' }; // 낸 돈이 있는지는 위에서 먼저 봤다
    if (checksDays(quote)) {
      // 링크를 보낸 뒤에 그날이 찼을 수 있다. 새 주문을 만들지 않고 손님께 답장을 부탁한다. 시작한 청구와 환불은 건드리지 않는다.
      const free = await daysFree(found.id, quote).catch(() => null);
      if (free === null) return { state: 'busy' };
      if (!free) {
        return { state: await hold(found, quote) };
      }
      const age = now() - pay.createdAtMs;
      if (pay.state === 'open' && age < ORDER_LIFE_MS) return { state: 'open', orderID: pay.orderID };
    }
    const n = pay.n + 1;
    const orderID = await paypal.create({ id: found.id, n, cents: quote.depositUsdCents });
    return db.runTransaction(async (tx) => {
      const latest = (await tx.get(found.ref)).data();
      state = payStateOf(latest, today());
      if (state !== 'open') return { state };
      if (latest.depositUsdCents !== quote.depositUsdCents) return { state: 'busy' };
      if (quote.pay && latest.pay && latest.pay.n < n && !sameTry(latest.pay, quote.pay)) return { state: 'busy' }; // 옛 주문으로 그 사이 청구가 나갔다
      if (latest.pay && latest.pay.n >= n) return latest.pay.state === 'open' ? { state: 'open', orderID: latest.pay.orderID } : { state: 'busy' }; // 다른 창이 먼저 만들었다
      const { money, captureIDs, refundedCents, refundAskAtMs } = latest.pay || {}; // 앞 주문으로 들어왔다 돌려준 돈이 있으면 장부는 이어 간다
      const kept = money ? { money, captureIDs, refundedCents, refundAskAtMs } : {};
      tx.set(found.ref, { ...latest, pay: { ...kept, n, orderID, state: 'open', createdAtMs: now(), agreedAtMs: now() }, updatedAtMs: now() });
      return { state: 'open', orderID };
    });
  }

  /** 그날이 차서 멈춘다. 처음 한 번만 알린다. 달력을 보는 사이 다른 창에서 이미 냈으면 멈추지 않고 그대로 말한다. */
  async function hold(found, quote) {
    const done = await db.runTransaction(async (tx) => {
      const latest = (await tx.get(found.ref)).data();
      const state = payStateOf(latest, today());
      if (state !== 'open') return { state };
      if (latest.daysOk === true) return { state: 'busy' }; // 그사이 운영자가 그날 괜찮다고 했다. 다시 누르면 낼 수 있다
      if (latest.heldAtMs) { tx.update(found.ref, { heldAtMs: now() }); return { state: 'held' }; }
      tx.update(found.ref, { heldAtMs: now(), updatedAtMs: now() });
      return { state: 'held', first: true };
    });
    if (done.first) await say('held', { ...quote, id: found.id });
    return done.state;
  }

  /** 청구하는 동안 그날들을 이 견적이 잡아 둔다. 두 손님이 같은 날을 같은 순간에 내면 둘 다 달력에서는 빈 날을 본다. */
  const dayLocks = (quote) => [...new Set(quote.days.map((day) => day.date))].map((date) => db.collection(QUOTE_DAY_LOCKS).doc(date));
  async function letGo(id, quote) {
    for (const ref of dayLocks(quote)) await db.runTransaction(async (tx) => { const lock = (await tx.get(ref)).data(); if (lock?.quoteId === id) tx.set(ref, { ...lock, untilMs: 0 }); }).catch(() => undefined); // 놓지 못해도 몇 분 뒤 풀린다
  }

  async function capture(link, orderID) {
    const found = await read(link);
    if (!found) return null;
    // 결제 창을 열어 둔 사이에 그날이 찼을 수 있다. 아직 받지 않은 돈이니 청구하지 않고 멈춘다. 달력을 못 읽어도 청구하지 않는다.
    const before = found.quote;
    const lookedAtMs = now();
    let looked = false;
    if (checksDays(before) && before.pay?.state === 'open' && before.pay.orderID === orderID && payStateOf(before, today()) === 'open' && !hasLeft(before, now())) {
      const free = await daysFree(found.id, before).catch(() => null);
      if (free === null) return { state: 'busy' };
      if (!free) return { state: await hold(found, before) };
      looked = true;
    }
    const claim = await db.runTransaction(async (tx) => {
      const quote = (await tx.get(found.ref)).data();
      const state = payStateOf(quote, today());
      if (state !== 'open' || !quote.pay || quote.pay.orderID !== orderID || quote.pay.state !== 'open') return { state: state === 'open' ? 'busy' : state };
      if (hasLeft(quote, now())) return { state: 'late' };
      if (!allDeclined(quote.pay) && now() - quote.pay.chargingAtMs < CHARGE_LEASE_MS) return { state: 'busy' }; // 방금 보낸 청구가 PayPal 에서 아직 돌고 있을 수 있다(order 와 같다)
      const careful = checksDays(quote);
      if (careful && !looked) return { state: 'busy' }; // 다른 창이 청구하던 사이라 이 창은 그날을 보지 않았다
      if (careful && quote.heldAtMs && quote.heldAtMs >= lookedAtMs) return { state: 'held' }; // 이 창이 달력을 본 뒤에 다른 창에서 멈췄다. 그 앞의 멈춤은 방금 빈 날인 것을 봤으니 풀린다
      const locks = careful ? dayLocks(quote) : [];
      for (const ref of locks) { const lock = (await tx.get(ref)).data(); if (lock && lock.quoteId !== found.id && lock.untilMs > now()) return { state: 'busy' }; }
      for (const ref of locks) tx.set(ref, { quoteId: found.id, untilMs: now() + DAY_LOCK_MS });
      const tries = (quote.pay.tries || 0) + 1;
      const pay = { ...quote.pay, state: 'charging', tries, chargingAtMs: now(), askAtMs: now() };
      tx.set(found.ref, { ...quote, ...(careful && quote.heldAtMs ? { heldAtMs: null } : {}), pay, updatedAtMs: now() });
      return { go: true, tries, pay, sure: allDeclined(quote.pay) };
    });
    if (!claim.go) return { state: claim.state };
    // PayPal 은 같은 요청 번호에 앞의 답(거절)을 다시 준다. 그래서 거절된 뒤의 새 청구는 차례(tries)로 새 번호를 쓴다.
    // 그래도 두 번 받지 않는다: 주문 하나는 PayPal 이 한 번만 받고, 차례는 PayPal 이 거절했다거나 안 받았다고 말한 뒤에만 오른다.
    const answer = classifyCaptureResponse(await paypal.capture(orderID, claim.tries).catch(() => ({ status: 0 })), orderID);
    if (answer.state === 'captured') return { state: payStateOf(await settle(found, orderID, answer.capture, claim.pay), today()) };
    if (answer.state === 'not_captured') { // PayPal 이 받지 않았다고 분명히 말했다
      await setPay(found.ref, orderID, { state: answer.reason === 'INSTRUMENT_DECLINED' ? 'open' : 'dead', ...(claim.sure ? { declinedTry: claim.tries } : {}) }, claim.pay, ['charging']);
      await letGo(found.id, before);
      return { state: 'declined' };
    }
    const quote = await setPay(found.ref, orderID, { state: 'unknown' }, claim.pay, ['charging']);
    const after = await reconcile({ ...found, quote }).catch(() => quote);
    const state = payStateOf(after, today());
    return { state: state === 'open' ? 'declined' : state };
  }

  /** 웹훅: 이 주문이 견적의 것이면 마저 끝낸다. 견적의 것이 아니면 false. quoteID = 그 돈에 적힌 견적 번호(그 사이 새 주문으로 바뀐 옛 주문의 돈도 찾는다). */
  async function settleOrder(orderID, quoteID = '') {
    const snap = await quotes.where('pay.orderID', '==', orderID).limit(1).get();
    const doc = snap.docs.length ? snap.docs[0] : isQuoteId(quoteID) ? await quotes.doc(quoteID).get() : null;
    const quote = doc && (snap.docs.length || doc.exists) ? doc.data() : null;
    if (!quote || quote.env !== env || !quote.pay) return false;
    if (Object.values(quote.pay.money || {}).some((row) => row.orderID === orderID && settled(quote, row))) return true;
    const look = classifyOrderLookup(await paypal.lookup(orderID), orderID);
    if (look.state !== 'captured') throw new Error('QUOTE_ORDER_NOT_READABLE'); // PayPal 이 웹훅을 다시 보낸다
    const after = await settle({ id: doc.id, ref: quotes.doc(doc.id) }, orderID, look.capture, quote.pay);
    // 새 주문으로 바뀐 뒤 온 옛 주문의 답을 적을 수 없었으면(검토 중) 견적의 것이 아니라고 답한다. 웹훅이 운영자를 부른다
    const money = look.capture.purchase_units?.[0]?.payments?.captures?.[0] || {};
    return after.pay.orderID === orderID || Boolean((after.pay.money || {})[money.id]);
  }

  /**
   * 이 돈(captureID)으로 보증금을 낸 견적. 장부에 아직 없는 돈이면 PayPal 에 어느 견적의 돈인지 물어 찾는다.
   * customID = 소식에 적힌 견적 번호. 있는데 견적 번호가 아니면 우리 견적의 돈이 아니니 묻지 않는다. 결제가 있었던 견적이 하나도 없어도 묻지 않는다.
   */
  async function ofCapture(captureID, customID) {
    if (customID && !isQuoteId(customID)) return null;
    const snap = await quotes.where('pay.captureIDs', 'array-contains', captureID).limit(1).get();
    if (snap.docs.length) return snap.docs[0].data().env === env ? { id: snap.docs[0].id } : null;
    if (!(await quotes.where('pay.n', '>=', 1).limit(1).get()).docs.length) return null;
    const money = await paypal.captured(captureID);
    return money && isQuoteId(money.quoteID) && money.orderID ? { id: money.quoteID, orderID: money.orderID, cents: centsOf(money.value) } : null;
  }

  /**
   * PayPal 에서 보증금을 돌려준 소식(웹훅, 5분마다 도는 확인). 이 견적의 돈이 아니면 false. 같은 소식은 몇 번 와도 한 번만 센다.
   *   COMPLETED: 그 입금의 줄에 적는다. 링크로 들어온 돈을 모두 돌려줬으면 견적을 그만두고 그 견적의 예약을 취소로 적는다.
   *              다른 입금이 남았거나, 다른 길로 받은 보증금(extra)이나 현장에서 받은 돈이 있으면 예약은 그대로 둔다.
   *   PENDING:   적어 두고 알리기만 한다. 끝났는지는 sweep 이 물어본다.
   *   FAILED:    손님께 돈이 안 갔다. 환불로 닫은 견적과 예약을 되돌리고 운영자를 부른다. 닫은 뒤 사람이 예약을 고쳤거나 지웠으면
   *              아무 예약도 건드리지 않고, 견적을 '확인할 돈이 있는 그만둔 견적'으로 두어 운영자가 정한다.
   */
  async function refunded(captureID, { id: refundID, cents, state = 'COMPLETED', customID = '' }) {
    const owner = await ofCapture(captureID, customID);
    if (!owner) return false;
    const { id } = owner;
    const ref = quotes.doc(id);
    const done = await db.runTransaction(async (tx) => {
      const quote = (await tx.get(ref)).data();
      // 장부를 적기 직전에 다시 읽었다. 찾는 사이 입금이 먼저 적혔으면 그 줄에, 아직이면 새 줄에 적는다(어느 견적의 돈인지는 PayPal 이 답했다)
      if (!quote || quote.env !== env || !quote.pay) return null;
      const row = (quote.pay.money || {})[captureID];
      if (!row && !owner.orderID) return null;
      const before = row && (row.refunds || {})[refundID];
      // 늦게 온 옛 소식은 새 소식을 덮지 않는다: 실패가 마지막 말이고, 끝난 것이 처리 중으로 돌아가지 않는다
      if (before && (before.state === state || before.state === 'FAILED' || state === 'PENDING')) return { kind: '' };
      const refund = { cents: cents || (before ? before.cents : 0), state, atMs: now() };
      const money = putMoney({ ...quote.pay, ...(byHand(quote) ? { extra: true } : {}) }, captureID, row ? { refunds: { [refundID]: refund } } : { orderID: owner.orderID, cents: owner.cents || quote.depositUsdCents, refunds: { [refundID]: refund } }, now());
      const whole = allReturned(money);
      // 새 청구의 답은 계속 묻는다. 새로 내는 것은 옛 돈을 전부 돌려준 뒤에만 된다.
      const orderID = money.money[captureID].orderID;
      const waiting = waitingForOther(quote.pay, orderID);
      const running = waiting || openForOther(quote, orderID);
      const drop = whole && (!running || isPaid(quote)) && !quote.pay.undo && !money.extra && quote.status !== 'canceled' && !quote.days.some((day) => day.state === 'got' && day.balanceKRW > 0);
      const restore = whole ? null : quote.pay.undo;
      const refs = drop || restore ? quote.days.map((day, i) => db.collection('bookings').doc(quoteBookingId(id, i))) : [];
      const rows = [];
      for (const one of refs) { const snap = await tx.get(one); rows.push(snap.exists ? snap.data() : null); }
      const { undo, ...pay } = money;
      let next = { ...quote, pay: undo && !restore ? money : pay };
      let touched = false;
      if (drop) {
        const closed = { status: 'cancelled', adminStatus: 'cancelled', balanceDueKRW: 0 };
        const was = rows.map((row) => (row ? { status: row.status || '', adminStatus: row.adminStatus || '', balanceDueKRW: row.balanceDueKRW || 0, mark: markOf({ ...row, ...closed }) } : null));
        rows.forEach((row, i) => { if (row) tx.update(refs[i], closed); });
        next = { ...next, status: 'canceled', canceledAtMs: now(), pay: { ...pay, undo: { status: quote.status, rows: was } } };
      } else if (restore) {
        touched = !restoreBookings(tx, refs, rows, restore);
        if (!touched) {
          next = { ...next, status: restore.status, canceledAtMs: null };
        }
      }
      next = { ...next, pay: { ...next.pay, state: running ? quote.pay.state : moneyState(next, next.pay) }, rev: quote.rev + 1, updatedAtMs: now() };
      tx.set(ref, next);
      const kind = state === 'FAILED' ? (touched ? 'refundFailedLook' : 'refundFailed') : state === 'PENDING' ? 'returning' : leftOf(money.money[captureID]) > 0 ? 'returnedPart' : money.linked ? 'review' : isPaid(next) && timesPaid(money) > 0 ? 'returnedExtra'
        : waiting ? 'returnedChecking' : running ? 'returnedOpen' : drop || undo ? 'returned' : next.status === 'canceled' ? 'returnedOld' : 'returnedKept';
      if (kind === 'review' && row?.capture === 'refunded' && quote.pay.state === 'review') return { kind: '' };
      return { kind, quote: { id, ...next } };
    });
    if (!done) return false;
    if (done.kind) await say(done.kind, done.quote);
    return true;
  }

  /** 처리 중인 환불이 끝났는지 PayPal 에 묻는다. 끝난 소식(웹훅)이 안 와도 견적이 확정으로 남지 않게. 오래 안 물어본 것부터 돌아가며 묻는다. */
  async function checkRefunds(limit) {
    const snap = await quotes.where('pay.refundAskAtMs', '>=', 1).orderBy('pay.refundAskAtMs').limit(limit).get();
    for (const doc of snap.docs) {
      const { env: made, pay } = doc.data();
      if (made !== env) continue;
      const ref = quotes.doc(doc.id);
      await db.runTransaction(async (tx) => { // 이번 차례를 적는다. 다음에는 다른 견적이 먼저다
        const quote = (await tx.get(ref)).data();
        if (quote && quote.pay && quote.pay.refundAskAtMs) tx.update(ref, { 'pay.refundAskAtMs': now() });
      });
      for (const [captureID, row] of Object.entries(pay.money)) for (const [refundID, one] of Object.entries(row.refunds || {})) {
        if (one.state !== 'PENDING') continue;
        try {
          const state = refundState(await paypal.refund(refundID));
          if (state && state !== 'PENDING') await refunded(captureID, { id: refundID, cents: one.cents, state });
        } catch (error) { console.warn('[quote-pay] refund:', error.message); }
      }
    }
  }

  /** 못 간 급한 알림을 다시 보낸다. 정말 갔거나, 그 일이 풀렸거나, 하루가 지났을 때만 지운다. 컨트롤 화면에는 풀릴 때까지 보인다. */
  async function sayAgain(limit) {
    const snap = await quotes.where('pay.unsaidAtMs', '>=', 1).orderBy('pay.unsaidAtMs').limit(limit).get();
    for (const doc of snap.docs) {
      const quote = { id: doc.id, ...doc.data() };
      if (quote.env !== env) continue;
      const over = {};
      for (const [kind, atMs] of Object.entries(quote.pay.unsaid || {})) {
        if (now() - atMs > UNSAID_MS || !URGENT[kind] || !URGENT[kind](quote) || await tell(kind, quote) !== false) over[kind] = atMs;
      }
      await db.runTransaction(async (tx) => { // 보내는 사이 새로 못 간 알림은 남긴다
        const latest = (await tx.get(quotes.doc(doc.id))).data();
        if (!latest || !latest.pay) return;
        const unsaid = Object.fromEntries(Object.entries(latest.pay.unsaid || {}).filter(([kind, atMs]) => over[kind] !== atMs));
        tx.update(quotes.doc(doc.id), { 'pay.unsaid': unsaid, 'pay.unsaidAtMs': Object.keys(unsaid).length ? now() : null });
      });
    }
  }

  /** 5분마다: 답을 모르는 결제를 PayPal 에 물어 끝낸다. 오래 안 물어본 것부터 돌아가며 묻는다. */
  async function sweep(limit = 20) {
    await checkRefunds(limit).catch((error) => { console.warn('[quote-pay] refunds:', error.message); });
    await sayAgain(limit).catch((error) => { console.warn('[quote-pay] say:', error.message); });
    const snap = await quotes.where('pay.askAtMs', '>=', 1).orderBy('pay.askAtMs').limit(limit).get();
    let closed = 0;
    for (const doc of snap.docs) {
      const quote = doc.data();
      if (quote.env !== env) continue;
      const after = WAITING.includes(quote.pay.state)
        ? await reconcile({ id: doc.id, ref: quotes.doc(doc.id), quote }).catch((error) => { console.warn('[quote-pay] sweep:', error.message); return quote; }) : quote;
      if (!WAITING.includes(after.pay.state)) closed += 1;
      await db.runTransaction(async (tx) => { // 아직 모르면 줄 뒤로, 끝났으면 줄에서 뺀다
        const latest = (await tx.get(quotes.doc(doc.id))).data();
        if (latest && latest.pay) tx.update(quotes.doc(doc.id), { 'pay.askAtMs': WAITING.includes(latest.pay.state) ? now() : null });
      });
    }
    return { looked: snap.docs.length, closed };
  }

  return { view, order, capture, settleOrder, refunded, sweep };
}
