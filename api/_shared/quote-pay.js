/**
 * 견적 손님의 보증금 결제 (2026-12-29, 스위치 quote_pay_enabled, 꺼짐이 기본). 링크 하나로 손님이 PayPal 로 내면 저절로 확인되고 예약이 들어간다.
 *
 * 돈에 대한 규칙
 *   - 금액은 견적 문서의 depositUsdCents 뿐이다. 화면이 보낸 금액은 받지 않는다.
 *   - 견적 하나에 열린 PayPal 주문은 하나다. 두 창에서 열어도 같은 주문이라 한 번만 청구된다.
 *   - 청구를 보내기 전에 'charging' 을 먼저 적는다. 답이 끊기면 PayPal 에 물어보고(조회만), 모르는 동안 새 주문을 만들지 않는다.
 *   - 받은 금액과 통화가 다르면 예약을 넣지 않고 운영자가 본다. 여기서 환불하지 않는다.
 *
 * quote.pay = { n, orderID, state, createdAtMs, agreedAtMs, chargingAtMs?, captureID?, paidAtMs?, paidMinor?, tries?,
 *   refunds?: { [환불 번호]: { cents, state: COMPLETED|PENDING|FAILED } }, refundedCents?(끝난 환불만), refundWait?(처리 중인 환불이 있다),
 *   extra?(이미 다른 길로 보증금을 받은 견적에 겹쳐 들어온 돈), undo?(환불로 닫기 전의 모습. 환불이 실패하면 되돌린다) }
 *   state: open(아직 안 냄) → charging(청구를 보냄) → captured
 *          unknown(답을 모름) · pending(PayPal 이 검토 중) · dead(못 쓰는 주문, 다시 만든다) · review(금액이 다르거나 그만둔 견적에 들어온 돈)
 *          lost(여섯 시간 넘게 답을 모름. 운영자에게 알리고 이레까지 계속 물어본다) · refunded(보증금을 모두 돌려줬다)
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { classifyCaptureResponse, classifyOrderLookup } from './payment-fulfillment-recovery.js';
import { verifyCaptureIntegrity } from './paypal-capture-verify.js';
import { kstDatePlusDays } from './calendar-date.js';
import { DEPOSIT_QUOTES, isQuoteId, quoteBookingId, quoteBookings, stepQuote, usdText } from './deposit-quote.js';

export const QUOTE_PAY_FLAG = 'quote_pay_enabled';
const KEY_RE = /^[A-Za-z0-9_-]{22}$/;
/** PayPal 이 승인을 기억하는 때(3시간)보다 짧게. 지나면 새 주문을 만든다. */
const ORDER_LIFE_MS = 150 * 60_000;
/** 청구를 보낸 함수가 끝났을 때. 그 전에는 다른 요청이 끼어들지 않는다. */
const CHARGE_LEASE_MS = 90_000;
/** 이만큼 지나도 PayPal 이 모른다고 하면 사람이 본다. 그때부터 운영자가 손으로 끝낼 수 있다. */
const GIVE_UP_MS = 6 * 3_600_000;
/** 그래도 모르면 안 낸 것으로 본다(PayPal 의 승인은 세 시간이면 끝난다). 그 뒤에는 손님 정보도 제때 지워진다. */
const FORGET_MS = 7 * 86_400_000;
const BUSY = ['charging', 'unknown', 'pending'];
/** 운영자가 PayPal 을 봐야 하는 상태. */
export const NEEDS_LOOK = ['review', 'lost'];

/** PayPal 의 환불 상태를 우리 말로. 모르는 말이면 '' = 아직 아무것도 하지 않는다. */
export function refundState(status) {
  const word = String(status || '').toUpperCase();
  return word === 'COMPLETED' || word === 'PENDING' ? word : ['FAILED', 'CANCELLED', 'CANCELED'].includes(word) ? 'FAILED' : '';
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
const sameKey = (a, b) => typeof a === 'string' && KEY_RE.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** 이 견적이 지금 손님에게 어떤 것인가. */
export function payStateOf(quote, today) {
  const pay = quote.pay ? quote.pay.state : '';
  if (pay === 'refunded' && quote.status === 'canceled') return 'refunded';
  if (quote.status === 'paid' || quote.status === 'done') return 'paid';
  if (NEEDS_LOOK.includes(pay)) return 'checking';
  if (quote.status === 'canceled') return 'closed';
  if (isPaying(quote)) return 'checking';
  return quote.days[0].date < today ? 'closed' : 'open';
}

/** 손님에게 보일 것만. 우리만 보는 장소, 메일, 누가 눌렀는지는 넣지 않는다. 닫힌 견적은 아무것도 말하지 않는다. */
export function guestQuote(quote, today) {
  const state = payStateOf(quote, today);
  if (state === 'closed') return { state };
  return {
    state, guestName: quote.guestName, language: quote.language, pax: quote.pax, stopWait: quote.stopWait === true,
    totalKRW: quote.totalKRW, depositKRW: quote.depositKRW, depositUSD: usdText(quote.depositUsdCents),
    days: quote.days.map(({ date, balanceKRW }) => ({ date, balanceKRW })),
  };
}

/**
 * @param {object} deps
 * @param {any} deps.db
 * @param {'live'|'sandbox'} deps.env      견적을 만든 환경과 같아야만 결제한다(미리보기가 진짜 견적을 건드리지 않게)
 * @param {{ create: Function, lookup: Function, capture: Function, captured: Function, refund: Function }} deps.paypal
 * @param {(kind: string, quote: object) => Promise<unknown>} deps.tell
 * @param {() => unknown} deps.stamp       예약의 createdAt
 */
export function createQuotePay({ db, env, paypal, tell, stamp, now = Date.now }) {
  const quotes = db.collection(DEPOSIT_QUOTES);
  const today = () => kstDatePlusDays(now());

  async function read(link) {
    const parsed = readPayLink(link);
    if (!parsed) return null;
    const ref = quotes.doc(parsed.id);
    const snap = await ref.get();
    const quote = snap.exists ? snap.data() : null;
    return quote && sameKey(quote.payKey, parsed.key) && quote.env === env ? { id: parsed.id, ref, quote } : null;
  }

  /** pay 칸만 고친다. 그 사이 다른 주문으로 바뀌었거나 이미 받은 것으로 끝났으면 그대로 둔다. */
  async function setPay(ref, orderID, patch, only = null) {
    return db.runTransaction(async (tx) => {
      const quote = (await tx.get(ref)).data();
      if (!quote || !quote.pay || quote.pay.orderID !== orderID || quote.pay.state === 'captured' || (only && !only.includes(quote.pay.state))) return quote;
      const next = { ...quote, pay: { ...quote.pay, ...patch }, updatedAtMs: now() };
      tx.set(ref, next);
      return next;
    });
  }

  /** PayPal 이 받았다고 한 주문을 견적과 예약에 적는다. 몇 번을 불러도 한 번만 적힌다. */
  async function settle({ id, ref }, orderID, capture) {
    const first = (await ref.get()).data();
    const verdict = verifyCaptureIntegrity({ capture, expectedAmountMinor: first.depositUsdCents, expectedCurrency: 'USD' });
    if (verdict.pending) return setPay(ref, orderID, { state: 'pending', captureID: verdict.captureID });
    const money = capture.purchase_units?.[0]?.payments?.captures?.[0] || {};
    const returned = ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(String(money.status).toUpperCase()); // 받았다가 돌려준 돈이다. 안 낸 것으로 보고 새 주문을 만들면 안 된다
    if (!verdict.ok && !returned && verdict.code === 'CAPTURE_NOT_COMPLETED') { // 거절됐다. 이 주문은 다시 쓸 수 없다
      const was = first.pay && first.pay.state;
      const next = await setPay(ref, orderID, { state: 'dead' });
      if (was === 'pending') await tell('refused', { id, ...next });
      return next;
    }
    if (!verdict.ok) {
      const next = await setPay(ref, orderID, { state: 'review', captureID: verdict.captureID || money.id || '', paidMinor: verdict.amountMinor || 0 });
      if (!first.pay || first.pay.state !== 'review') await tell('review', { id, ...next });
      return next;
    }
    const at = now();
    const done = await db.runTransaction(async (tx) => {
      const quote = (await tx.get(ref)).data();
      if (quote.pay && quote.pay.captureID === verdict.captureID && ['captured', 'review', 'refunded'].includes(quote.pay.state)) return { quote, news: '' };
      if (quote.pay && quote.pay.state === 'captured' && quote.pay.orderID === orderID && !quote.pay.captureID) { // 답을 모르던 동안 운영자가 손으로 확인했다. 돈이 진짜 들어온 것은 지금 알았으니 알린다
        const next = { ...quote, pay: { ...quote.pay, captureID: verdict.captureID, paidAtMs: at, paidMinor: verdict.amountMinor } };
        tx.set(ref, next);
        return { quote: next, news: 'paid' };
      }
      const pay = { ...(quote.pay || {}), orderID, captureID: verdict.captureID, paidAtMs: at, paidMinor: verdict.amountMinor, state: 'captured' };
      const step = stepQuote(quote, 'deposit', { nowMs: at, by: 'paypal', online: true });
      if (!step.ok || !step.patch) { // 그만둔 견적이거나, 이미 다른 길로 받은 견적에 또 들어왔다
        const extra = quote.status === 'paid' || quote.status === 'done';
        const next = { ...quote, pay: { ...pay, state: 'review', ...(extra ? { extra: true } : {}) }, updatedAtMs: at };
        tx.set(ref, next);
        return { quote: next, news: 'review' };
      }
      const next = { ...quote, ...step.patch, pay, rev: quote.rev + 1 };
      const rows = quoteBookings(id, next).map((row) => ({ ...row, ref: db.collection('bookings').doc(row.id) }));
      const there = [];
      for (const row of rows) there.push((await tx.get(row.ref)).exists);
      rows.forEach((row, i) => { if (!there[i]) tx.set(row.ref, { ...row.data, quoteOrderID: orderID, paypalEnvironment: env, createdAt: stamp() }); });
      tx.set(ref, next);
      return { quote: next, news: 'paid' };
    });
    if (done.news) await tell(done.news, { id, ...done.quote });
    return done.quote;
  }

  /** 답을 모르는 주문을 PayPal 에 물어본다. 청구는 보내지 않는다. */
  async function reconcile(found) {
    const { orderID, state, chargingAtMs } = found.quote.pay;
    if (state === 'charging' && now() - chargingAtMs < CHARGE_LEASE_MS) return found.quote; // 아직 청구하는 중이다
    const look = classifyOrderLookup(await paypal.lookup(orderID), orderID);
    if (look.state === 'captured') return settle(found, orderID, look.capture);
    // 승인만 됐거나 안 낸 주문 = 돈이 움직이지 않았다. 같은 주문을 다시 쓴다(같은 주문은 PayPal 이 한 번만 받는다)
    if (look.state === 'approved' || look.state === 'not_captured') return setPay(found.ref, orderID, { state: 'open' }, [...BUSY, 'lost']);
    if (state === 'lost') return now() - chargingAtMs > FORGET_MS ? setPay(found.ref, orderID, { state: 'dead' }, ['lost']) : found.quote;
    if (look.state === 'unknown' && state !== 'pending' && now() - chargingAtMs > GIVE_UP_MS) {
      const next = await setPay(found.ref, orderID, { state: 'lost' }, ['charging', 'unknown']);
      if (next && next.pay.state === 'lost') await tell('review', { id: found.id, ...next });
      return next;
    }
    return setPay(found.ref, orderID, { state: 'unknown' }, ['charging']);
  }

  async function view(link) {
    const found = await read(link);
    if (!found) return null;
    const quote = isPaying(found.quote) || (found.quote.pay && found.quote.pay.state === 'lost') ? await reconcile(found).catch(() => found.quote) : found.quote;
    return guestQuote(quote, today());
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
      const look = classifyOrderLookup(await paypal.lookup(pay.orderID), pay.orderID);
      if (look.state === 'captured') { quote = await settle(found, pay.orderID, look.capture); return { state: payStateOf(quote, today()) }; }
      if (look.state === 'unknown') return { state: 'busy' }; // 냈는지 모르는 채로 새 주문을 만들지 않는다
      if (now() - pay.createdAtMs < ORDER_LIFE_MS) return { state: 'open', orderID: pay.orderID };
    }
    const n = pay.n + 1;
    const orderID = await paypal.create({ id: found.id, n, cents: quote.depositUsdCents });
    return db.runTransaction(async (tx) => {
      const latest = (await tx.get(found.ref)).data();
      state = payStateOf(latest, today());
      if (state !== 'open') return { state };
      if (latest.depositUsdCents !== quote.depositUsdCents) return { state: 'busy' };
      if (latest.pay && latest.pay.n >= n) return latest.pay.state === 'open' ? { state: 'open', orderID: latest.pay.orderID } : { state: 'busy' }; // 다른 창이 먼저 만들었다
      tx.set(found.ref, { ...latest, pay: { n, orderID, state: 'open', createdAtMs: now(), agreedAtMs: now() }, updatedAtMs: now() });
      return { state: 'open', orderID };
    });
  }

  async function capture(link, orderID) {
    const found = await read(link);
    if (!found) return null;
    const claim = await db.runTransaction(async (tx) => {
      const quote = (await tx.get(found.ref)).data();
      const state = payStateOf(quote, today());
      if (state !== 'open' || !quote.pay || quote.pay.orderID !== orderID || quote.pay.state !== 'open') return { state: state === 'open' ? 'busy' : state };
      const tries = (quote.pay.tries || 0) + 1;
      tx.set(found.ref, { ...quote, pay: { ...quote.pay, state: 'charging', tries, chargingAtMs: now() }, updatedAtMs: now() });
      return { go: true, tries };
    });
    if (!claim.go) return { state: claim.state };
    // PayPal 은 같은 요청 번호에 앞의 답(거절)을 다시 준다. 그래서 거절된 뒤의 새 청구는 차례(tries)로 새 번호를 쓴다.
    // 그래도 두 번 받지 않는다: 주문 하나는 PayPal 이 한 번만 받고, 차례는 PayPal 이 거절했다거나 안 받았다고 말한 뒤에만 오른다.
    const answer = classifyCaptureResponse(await paypal.capture(orderID, claim.tries).catch(() => ({ status: 0 })), orderID);
    if (answer.state === 'captured') return { state: payStateOf(await settle(found, orderID, answer.capture), today()) };
    if (answer.state === 'not_captured') { // PayPal 이 받지 않았다고 분명히 말했다
      await setPay(found.ref, orderID, { state: answer.reason === 'INSTRUMENT_DECLINED' ? 'open' : 'dead' }, ['charging']);
      return { state: 'declined' };
    }
    const quote = await setPay(found.ref, orderID, { state: 'unknown' }, ['charging']);
    const after = await reconcile({ ...found, quote }).catch(() => quote);
    const state = payStateOf(after, today());
    return { state: state === 'open' ? 'declined' : state };
  }

  /** 웹훅: 이 주문이 견적의 것이면 마저 끝낸다. 견적의 것이 아니면 false. */
  async function settleOrder(orderID) {
    const snap = await quotes.where('pay.orderID', '==', orderID).limit(1).get();
    if (!snap.docs.length) return false;
    const doc = snap.docs[0];
    const quote = doc.data();
    if (quote.env !== env) return false;
    if (['captured', 'review', 'refunded'].includes(quote.pay.state) && quote.pay.captureID) return true;
    const look = classifyOrderLookup(await paypal.lookup(orderID), orderID);
    if (look.state !== 'captured') throw new Error('QUOTE_ORDER_NOT_READABLE'); // PayPal 이 웹훅을 다시 보낸다
    await settle({ id: doc.id, ref: quotes.doc(doc.id) }, orderID, look.capture);
    return true;
  }

  /**
   * 이 돈(captureID)으로 보증금을 낸 견적. 운영자가 손으로 먼저 확인한 견적에는 아직 captureID 가 없다 → PayPal 에 어느 주문의 돈인지 물어 찾는다.
   * customID = 소식에 적힌 견적 번호. 있는데 견적 번호가 아니면 우리 견적의 돈이 아니니 묻지 않는다.
   */
  async function ofCapture(captureID, customID) {
    const snap = await quotes.where('pay.captureID', '==', captureID).limit(1).get();
    if (snap.docs.length) return snap.docs[0].data().env === env ? snap.docs[0].id : null;
    if (customID && !isQuoteId(customID)) return null;
    const money = await paypal.captured(captureID);
    if (!money || !isQuoteId(money.quoteID)) return null;
    const found = await quotes.doc(money.quoteID).get();
    const quote = found.exists ? found.data() : null;
    return quote && quote.env === env && quote.pay && quote.pay.orderID === money.orderID && !quote.pay.captureID ? money.quoteID : null;
  }

  /**
   * PayPal 에서 보증금을 돌려준 소식(웹훅, 5분마다 도는 확인). 이 견적의 돈이 아니면 false. 같은 소식은 몇 번 와도 한 번만 센다.
   *   COMPLETED: 받은 돈을 모두 돌려줬으면 견적을 그만두고 그 견적의 예약을 취소로 적는다. 현장에서 받은 돈이 있거나, 다른 길로 받은 보증금에
   *              겹쳐 들어온 돈(extra)을 돌려준 것이면 예약은 그대로 둔다.
   *   PENDING:   적어 두고 알리기만 한다. 끝났는지는 sweep 이 물어본다.
   *   FAILED:    손님께 돈이 안 갔다. 환불로 닫은 견적과 예약을 되돌리고 운영자를 부른다.
   */
  async function refunded(captureID, { id: refundID, cents, state = 'COMPLETED', customID = '' }) {
    const id = await ofCapture(captureID, customID);
    if (!id) return false;
    const ref = quotes.doc(id);
    const news = await db.runTransaction(async (tx) => {
      const quote = (await tx.get(ref)).data();
      const before = (quote.pay.refunds || {})[refundID];
      // 늦게 온 옛 소식은 새 소식을 덮지 않는다: 실패가 마지막 말이고, 끝난 것이 처리 중으로 돌아가지 않는다
      if (before && (before.state === state || before.state === 'FAILED' || state === 'PENDING')) return null;
      // 주문을 여는 사이 보증금을 다른 길로 받은 견적이면, 이제야 알게 된 이 돈은 겹쳐 들어온 돈이다
      const extra = Boolean(quote.pay.extra || (!quote.pay.captureID && quote.pay.state !== 'captured' && (quote.status === 'paid' || quote.status === 'done')));
      const refunds = { ...quote.pay.refunds, [refundID]: { cents: cents || (before ? before.cents : 0), state } };
      const list = Object.values(refunds);
      const refundedCents = list.reduce((sum, one) => sum + (one.state === 'COMPLETED' ? one.cents : 0), 0);
      const whole = refundedCents > 0 && refundedCents >= (quote.pay.paidMinor || quote.depositUsdCents);
      const drop = whole && !quote.pay.undo && !extra && quote.status !== 'canceled' && !quote.days.some((day) => day.state === 'got' && day.balanceKRW > 0);
      const restore = !whole && quote.pay.undo;
      const refs = drop || restore ? quote.days.map((day, i) => db.collection('bookings').doc(quoteBookingId(id, i))) : [];
      const rows = [];
      for (const one of refs) { const snap = await tx.get(one); rows.push(snap.exists ? snap.data() : null); }
      const { undo: _undo, ...kept } = quote.pay;
      const pay = { ...kept, ...(extra ? { extra } : {}), captureID, refunds, refundedCents, refundWait: list.some((one) => one.state === 'PENDING') };
      let next = { ...quote, pay: { ...pay, ...(quote.pay.undo && !restore ? { undo: quote.pay.undo } : {}), ...(whole ? { state: 'refunded' } : quote.pay.state === 'refunded' ? { state: extra ? 'review' : 'captured' } : {}) } };
      if (drop) {
        const was = rows.map((row) => (row ? { status: row.status || '', adminStatus: row.adminStatus || '', balanceDueKRW: row.balanceDueKRW || 0 } : null));
        rows.forEach((row, i) => { if (row) tx.update(refs[i], { status: 'cancelled', adminStatus: 'cancelled', balanceDueKRW: 0 }); });
        next = { ...next, status: 'canceled', canceledAtMs: now(), pay: { ...next.pay, undo: { status: quote.status, state: quote.pay.state, rows: was } } };
      } else if (restore) {
        rows.forEach((row, i) => { if (row && row.status === 'cancelled' && restore.rows[i]) tx.update(refs[i], restore.rows[i]); });
        next = { ...next, status: restore.status, canceledAtMs: null, pay: { ...next.pay, state: restore.state } };
      }
      next = { ...next, rev: quote.rev + 1, updatedAtMs: now() };
      tx.set(ref, next);
      const kind = state === 'FAILED' ? 'refundFailed' : state === 'PENDING' ? 'returning' : !whole ? 'returnedPart' : extra ? 'returnedExtra' : next.status === 'canceled' ? 'returned' : 'returnedKept';
      return { kind, quote: { id, ...next } };
    });
    if (news) await tell(news.kind, news.quote);
    return true;
  }

  /** 처리 중인 환불이 끝났는지 PayPal 에 묻는다. 끝난 소식(웹훅)이 안 와도 견적이 확정으로 남지 않게. */
  async function checkRefunds(limit) {
    const snap = await quotes.where('pay.refundWait', '==', true).limit(limit).get();
    for (const doc of snap.docs) {
      const { env: made, pay } = doc.data();
      if (made !== env) continue;
      for (const [refundID, one] of Object.entries(pay.refunds)) {
        if (one.state !== 'PENDING') continue;
        try {
          const state = refundState(await paypal.refund(refundID));
          if (state && state !== 'PENDING') await refunded(pay.captureID, { id: refundID, cents: one.cents, state });
        } catch (error) { console.warn('[quote-pay] refund:', error.message); }
      }
    }
  }

  /** 5분마다: 답을 모르는 결제를 PayPal 에 물어 끝낸다. */
  async function sweep(limit = 20) {
    await checkRefunds(limit);
    const snap = await quotes.where('pay.state', 'in', [...BUSY, 'lost']).limit(limit).get();
    let closed = 0;
    for (const doc of snap.docs) {
      const quote = doc.data();
      if (quote.env !== env) continue;
      const after = await reconcile({ id: doc.id, ref: quotes.doc(doc.id), quote }).catch((error) => { console.warn('[quote-pay] sweep:', error.message); return quote; });
      if (!isPaying(after) && after.pay.state !== 'lost') closed += 1;
    }
    return { looked: snap.docs.length, closed };
  }

  return { view, order, capture, settleOrder, refunded, sweep };
}
