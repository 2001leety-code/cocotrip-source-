/**
 * 견적 손님의 보증금과 현장 잔금 (2026-12-29). 셈과 순서는 _shared/deposit-quote.js.
 *
 *   GET            → { ok, enabled, quotes }                     quotes 는 켜져 있을 때만
 *   GET ?only=flag → { ok, enabled, money }                     money = PayPal 로 들어온 돈 화면(paypal-money.js)을 메뉴에 낼지
 *   POST { action: 'create', id, quote }                          id 는 화면이 만든다. 같은 id 를 또 보내면 새로 만들지 않는다
 *   POST { action: 'sent' | 'deposit' | 'cancel', id, rev }   링크의 돈을 확인해야 하는 견적의 deposit 에는 from: 'link' | 'other' 가 꼭 있다.
 *                                                             이미 링크로 받은 견적에 'other' 를 보내면 '두 번 받음'으로 적는다(rev 와 상관없이)
 *   POST { action: 'collect' | 'missed' | 'undo', id, rev, date, method }
 *   POST { action: 'ride-got' | 'ride-undo', id, balanceKRW, method }   사이트에서 보증금만 낸 예약(site-deposit.js)의 잔금. id = 예약 번호
 *
 * 여기서는 메일을 보내지 않고 돈도 움직이지 않는다. 운영자가 보고 누른 것을 적기만 한다.
 * 'deposit' 은 예약 캘린더에 날마다 예약을 하나씩 같은 트랜잭션에서 만든다. 두 번 눌러도 한 번만 만들어진다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { isCalendarDate, kstDatePlusDays } from './_shared/calendar-date.js';
import { isClosedBooking } from './_shared/admin-cancelled.js';
import { bookingGuestName } from './_shared/booking-contact.js';
import { customerServiceLabel } from './_shared/customer-labels.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { isPaying, NEEDS_LOOK, newPayKey, QUOTE_PAY_FLAG, quotePayUrl } from './_shared/quote-pay.js';
import { PAYPAL_MONEY_FLAG } from './_shared/paypal-money.js';
import { quotePayEnv } from './_shared/quote-pay-live.js';
import { bookingBalance, DEPOSIT_QUOTES, DEPOSIT_QUOTE_FLAG, isQuoteId, quoteBookingId, quoteBookings, readQuote, stepQuote } from './_shared/deposit-quote.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'GET, POST, OPTIONS';
const STEPS = new Set(['sent', 'deposit', 'cancel', 'collect', 'missed', 'undo']);
const OPEN = ['draft', 'sent', 'paid'];
const ENDED_LIMIT = 200;
/** 스위치가 꺼져 있어도 되는 일: 이미 보증금을 낸 예약의 현장 잔금 적기 */
const COLLECTING = ['paid', 'done'];
const COLLECT_ACTIONS = new Set(['collect', 'missed', 'undo', 'ride-got', 'ride-undo']);

function send(req, res, status, body) {
  res.writeHead(status, { ...buildAdminJsonCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' }), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.end(JSON.stringify(body));
}
const fail = (req, res, status, code, error) => send(req, res, status, { ok: false, code, error });

function bodyOf(req) {
  try {
    const body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body)) : req.body;
    return body && typeof body === 'object' ? body : {};
  } catch { return {}; }
}

/** 화면에 보낼 것만. 누가 눌렀는지는 문서에만 둔다. */
function shown(id, data, payOn) {
  const { guestName, guestEmail, language, pax, days, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, sentAtMs, depositAtMs, updatedAtMs } = data;
  return {
    id, guestName, guestEmail, language, pax, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, updatedAtMs,
    sentAtMs: sentAtMs || null, depositAtMs: depositAtMs || null, stopWait: data.stopWait === true,
    // 손님이 낼 링크. 스위치가 꺼졌거나 다른 결제 환경에서 만든 견적이면 없다. pay = 손님이 내는 중인지, 확인할 일이 있는지
    payLink: payOn && data.payKey && data.env === payOn ? quotePayUrl(publicSiteOrigin(), id, data.payKey) : null,
    pay: isPaying(data) ? 'busy' : data.pay && data.pay.extra && data.pay.state !== 'refunded' ? (data.pay.state === 'review' ? 'twice' : null) : data.pay && NEEDS_LOOK.includes(data.pay.state) ? 'review' : data.pay && data.pay.state === 'captured' ? 'link' : data.pay && data.pay.state === 'refunded' ? (data.pay.extra ? 'extra' : 'refunded') : null,
    refunding: Boolean(data.pay && data.pay.refundAskAtMs),
    refundedUsdCents: (data.pay && data.pay.refundedCents) || 0,
    days: days.map(({ date, place, balanceKRW, state, method, atMs }) => ({ date, place, balanceKRW, state, method: method || null, atMs: atMs || null })),
  };
}

async function create(db, { id, quote: input }, by, nowMs, payOn) {
  const read = readQuote(input, { today: kstDatePlusDays(nowMs) });
  if (!read.ok) return { status: 400, body: read };
  const ref = db.collection(DEPOSIT_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const before = await tx.get(ref);
    // 답이 끊겨 다시 누른 것이다. 먼저 저장된 것을 그대로 돌려준다.
    if (before.exists) return { status: 200, body: { ok: true, quote: shown(id, before.data(), payOn) } };
    const data = { ...read.quote, payKey: newPayKey(), env: quotePayEnv() || 'none', status: 'draft', rev: 1, createdAtMs: nowMs, createdBy: by, updatedAtMs: nowMs, updatedBy: by };
    tx.set(ref, data);
    return { status: 200, body: { ok: true, quote: shown(id, data, payOn) } };
  });
}

const isCanceled = (row) => [row.status, row.adminStatus].some((word) => /^cancel/i.test(word || ''));

async function step(db, { action, id, rev, date, method, from }, by, nowMs, serverTimestamp, payOn) {
  const ref = db.collection(DEPOSIT_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { status: 404, body: { ok: false, code: 'NOT_FOUND', error: '이 견적을 찾지 못했어요.' } };
    const quote = snap.data();
    const next = stepQuote(quote, action, { date, method, nowMs, by, other: from === 'other' });
    if (!next.ok) return { status: 409, body: next };
    // 링크의 돈이 먼저 확정됐는데 다른 길로도 받았다. 링크의 돈은 겹친 돈이라, 그것만 돌려줘도 예약이 남게 적는다.
    // 화면을 연 뒤에 확정되는 일이 흔해서 rev 를 보지 않는다. 더하기만 하는 사실이라 다른 기기에서 고친 것을 지우지 않는다.
    if (!next.patch && action === 'deposit' && from === 'other' && quote.pay && quote.pay.state === 'captured' && !quote.pay.extra) {
      const twice = { ...quote, pay: { ...quote.pay, extra: true, state: 'review' }, rev: quote.rev + 1, updatedAtMs: nowMs, updatedBy: by };
      tx.set(ref, twice);
      return { status: 200, body: { ok: true, quote: shown(id, twice, payOn) } };
    }
    if (!next.patch) return { status: 200, body: { ok: true, quote: shown(id, quote, payOn), already: true } };
    // 화면이 본 뒤에 다른 기기에서 바뀌었으면 하지 않는다.
    if (rev !== quote.rev) return { status: 409, body: { ok: false, code: 'CHANGED', error: '그사이 이 견적이 바뀌었어요. 새로 읽고 다시 봐 주세요.' } };
    // 손님이 링크로 내는 중이면 그만두거나 손으로 확인하지 않는다. 답을 알게 되면(길어도 몇 분) 저절로 정해진다.
    if ((action === 'cancel' || action === 'deposit') && isPaying(quote)) return { status: 409, body: { ok: false, code: 'PAYING', error: '손님이 지금 내는 중이에요. 5분 뒤에 새로 읽어 주세요.' } };
    const after = { ...quote, ...next.patch, rev: quote.rev + 1 };
    if (after.pay && after.pay.unsaid) after.pay = { ...after.pay, unsaid: null }; // 운영자가 이미 이 견적을 봤다. 못 간 알림을 다시 보내지 않는다
    if (action === 'deposit') {
      if (after.pay && NEEDS_LOOK.includes(after.pay.state)) {
        // 어느 돈을 보고 확인했는지 적는다. 다른 길로 받았으면 링크의 돈은 겹친 돈이라, 나중에 그것만 돌려줘도 예약이 남는다.
        if (from !== 'link' && from !== 'other') return { status: 400, body: { ok: false, code: 'FROM', error: '링크로 들어온 돈인지, 다른 길로 받은 돈인지 골라 주세요.' } };
        after.pay = from === 'link' ? { ...after.pay, state: 'captured' } : { ...after.pay, extra: true };
      } else if (from === 'other' && after.pay) after.pay = { ...after.pay, extra: true };
      if (after.pay && after.pay.undo) { const { undo: _done, ...pay } = after.pay; after.pay = pay; } // 운영자가 다시 정했다. 옛 모습으로 되돌릴 일이 없다
      // 읽기를 먼저 다 하고 쓴다(Firestore 트랜잭션 규칙). 이미 있으면 덮지 않는다: 캘린더에서 고친 것이 사라지지 않게.
      const rows = quoteBookings(id, after).map((row) => ({ ...row, ref: db.collection('bookings').doc(row.id) }));
      const there = [];
      for (const row of rows) { const snap = await tx.get(row.ref); there.push(snap.exists ? snap.data() : null); }
      rows.forEach((row, i) => {
        if (!there[i]) tx.set(row.ref, { ...row.data, createdAt: serverTimestamp() });
        // 그만둔 견적을 다시 살린다: 취소로 적힌 예약은 다시 확정으로. 날짜, 기사, 메모처럼 사람이 고친 것은 그대로 둔다.
        else if (quote.status === 'canceled' && isCanceled(there[i])) tx.update(row.ref, { status: row.data.status, adminStatus: row.data.adminStatus, balanceDueKRW: row.data.balanceDueKRW });
        else if (quote.status === 'canceled' && !there[i].balanceDueKRW) tx.update(row.ref, { balanceDueKRW: row.data.balanceDueKRW });
      });
    }
    if (['collect', 'missed', 'undo'].includes(action)) {
      const i = after.days.findIndex((day) => day.date === date);
      const booking = db.collection('bookings').doc(quoteBookingId(id, i));
      // 캘린더에서 지웠거나 날짜를 옮긴 예약이어도 돈을 받은 기록은 견적에 남는다.
      if ((await tx.get(booking)).exists) tx.update(booking, bookingBalance(after.days[i]));
    }
    tx.set(ref, after);
    return { status: 200, body: { ok: true, quote: shown(id, after, payOn) } };
  });
}

/** 사이트에서 보증금만 낸 예약의 잔금. 견적에서 온 예약은 견적에서 적는다. 취소된 예약은 받을 돈이 없다. */
function rideOf(id, data) {
  const balanceKRW = Number(data.balanceDueKRW);
  const got = Number(data.balancePaidKRW) >= balanceKRW;
  if (data.quoteId || !Number.isSafeInteger(balanceKRW) || balanceKRW <= 0 || !isCalendarDate(data.tourDate) || (isClosedBooking(data) && !got)) return null;
  return {
    id, guestName: bookingGuestName(data) || '손님', date: data.tourDate, product: customerServiceLabel(data, 'ko'), pax: Number(data.paxCount) || 0,
    totalKRW: Number(data.totalKRW) || balanceKRW + (Number(data.amountKRW) || 0), balanceKRW, state: got ? 'got' : 'due',
    method: got ? data.balancePaidMethod || null : null, atMs: got ? data.balancePaidAtMs || null : null,
  };
}

/** 아직 받을 현장 잔금이 있는가. 스위치가 꺼졌을 때 메뉴를 남길지 정한다. */
async function hasBalance(db, quotes) {
  const [open, sold] = await Promise.all([quotes.where('status', '==', 'paid').limit(1).get(), db.collection('bookings').where('balanceDueKRW', '>=', 1).limit(500).get()]);
  return open.docs.length > 0 || sold.docs.some((doc) => { const ride = rideOf(doc.id, doc.data()); return ride && ride.state === 'due'; });
}

async function rideStep(db, { action, id, balanceKRW, method }, by, nowMs) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return { status: 400, body: { ok: false, code: 'ID', error: '예약 번호가 이상해요. 화면을 새로 열어 주세요.' } };
  if (action === 'ride-got' && method !== 'card' && method !== 'cash') return { status: 400, body: { ok: false, code: 'METHOD', error: '카드인지 현금인지 골라 주세요.' } };
  const ref = db.collection('bookings').doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const before = snap.exists ? rideOf(id, snap.data()) : null;
    if (!before) return { status: 404, body: { ok: false, code: 'NOT_FOUND', error: '받을 잔금이 있는 예약이 아니에요. 새로 읽어 주세요.' } };
    if (before.balanceKRW !== balanceKRW) return { status: 409, body: { ok: false, code: 'CHANGED', error: '그사이 잔금이 바뀌었어요. 새로 읽고 다시 봐 주세요.' } };
    const want = action === 'ride-got' ? 'got' : 'due';
    if (before.state === want) return { status: 200, body: { ok: true, ride: before, already: true } };
    const patch = { ...bookingBalance({ state: want, balanceKRW, method, atMs: nowMs }), balanceBy: by };
    tx.update(ref, patch);
    return { status: 200, body: { ok: true, ride: rideOf(id, { ...snap.data(), ...patch }) } };
  });
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-quotes');
}
async function defaultStamp() {
  const { FieldValue } = await import('firebase-admin/firestore');
  return () => FieldValue.serverTimestamp();
}

export function createAdminQuotesHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, loadStamp = defaultStamp, now = Date.now } = {}) {
  return async (req, res) => {
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return fail(req, res, 403, 'ORIGIN_NOT_ALLOWED', '여기서는 쓸 수 없어요.');
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' })); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'POST') return fail(req, res, 405, 'METHOD_NOT_ALLOWED', 'GET 과 POST 만 받아요.');
    try {
      const auth = await authenticate(req);
      if (!auth.ok) return fail(req, res, auth.status === 403 ? 403 : 401, 'ADMIN_REQUIRED', '다시 로그인해 주세요.');
      const db = await loadDb();
      if (!db) return fail(req, res, 503, 'DB_UNAVAILABLE', '지금은 읽을 수 없어요. 잠시 뒤 다시 눌러 주세요.');
      const enabled = await getFailClosedRuntimeFlag(db, DEPOSIT_QUOTE_FLAG);
      const payOn = enabled && await getFailClosedRuntimeFlag(db, QUOTE_PAY_FLAG) ? quotePayEnv() : null;
      if (req.method === 'GET') {
        const money = await getFailClosedRuntimeFlag(db, PAYPAL_MONEY_FLAG);
        // 스위치를 꺼도 이미 보증금을 낸 손님의 잔금은 받아야 한다. 그때는 받을 것과 받은 것만 보이고, 새 견적은 못 만든다.
        const all = db.collection(DEPOSIT_QUOTES);
        if (req.query?.only === 'flag') return send(req, res, 200, { ok: true, enabled, collect: enabled || await hasBalance(db, all), money });
        // 할 일이 남은 견적은 오래돼도 모두, 끝난 견적은 새것부터 200건까지.
        const [open, recent, sold] = await Promise.all([
          all.where('status', 'in', enabled ? OPEN : ['paid']).get(),
          all.orderBy('updatedAtMs', 'desc').limit(ENDED_LIMIT).get(),
          db.collection('bookings').where('balanceDueKRW', '>=', 1).limit(500).get(),
        ]);
        const docs = [...new Map([...recent.docs, ...open.docs].map((doc) => [doc.id, doc])).values()].filter((doc) => enabled || COLLECTING.includes(doc.data().status));
        const rides = sold.docs.map((doc) => rideOf(doc.id, doc.data())).filter(Boolean);
        const quotes = docs.map((doc) => shown(doc.id, doc.data(), payOn));
        const collect = enabled || rides.some((ride) => ride.state === 'due') || quotes.some((quote) => quote.status === 'paid');
        return send(req, res, 200, collect ? { ok: true, enabled, collect, quotes, rides } : { ok: true, enabled, collect });
      }
      const body = bodyOf(req);
      if (!enabled && !COLLECT_ACTIONS.has(body.action)) return fail(req, res, 403, 'QUOTE_DISABLED', '견적 기능이 꺼져 있어요.');
      if (body.action === 'ride-got' || body.action === 'ride-undo') {
        const saved = await rideStep(db, body, auth.email || auth.uid || 'admin', now());
        return send(req, res, saved.status, saved.body);
      }
      if (!isQuoteId(body.id)) return fail(req, res, 400, 'ID', '견적 번호가 이상해요. 화면을 새로 열어 주세요.');
      const by = auth.email || auth.uid || 'admin';
      let done;
      if (body.action === 'create') done = await create(db, body, by, now(), payOn);
      else if (STEPS.has(body.action)) done = await step(db, body, by, now(), await loadStamp(), payOn);
      else return fail(req, res, 400, 'ACTION', '모르는 일이에요.');
      return send(req, res, done.status, done.body);
    } catch (error) {
      console.error('[admin-quotes] failed:', error?.code || error?.name || 'error'); // 손님 정보가 든 오류 글은 남기지 않는다
      return fail(req, res, 500, 'UNKNOWN', '됐는지 확인하지 못했어요. 새로 읽어 주세요.');
    }
  };
}

export default createAdminQuotesHandler();
