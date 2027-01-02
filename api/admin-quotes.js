/**
 * 견적 손님의 보증금과 현장 잔금 (2026-12-29). 셈과 순서는 _shared/deposit-quote.js.
 *
 *   GET            → { ok, enabled, quotes }                     quotes 는 켜져 있을 때만
 *   GET ?only=flag → { ok, enabled, money }                     money = PayPal 로 들어온 돈 화면(paypal-money.js)을 메뉴에 낼지
 *   POST { action: 'create', id, quote }                          id 는 화면이 만든다. 같은 id 를 또 보내면 새로 만들지 않는다
 *   POST { action: 'sent' | 'deposit' | 'cancel', id, rev }   링크의 돈을 확인해야 하는 견적의 deposit 에는 from: 'link' | 'other' 가 꼭 있다.
 *                                                             이미 링크로 받은 견적에 'other' 를 보내면 '두 번 받음'으로 적는다(rev 와 상관없이)
 *   POST { action: 'collect' | 'missed' | 'undo', id, rev, date, method }
 *   POST { action: 'arranged', id, rev }                       문의에서 채운 견적: 보증금 뒤에 차와 기사님을 정했다
 *   POST { action: 'allow', id, rev }                          그날이 차서 멈춘 결제를 받기로 했다(quote-pay.js daysFree)
 *   POST { action: 'seen', id, rev }                           실패한 환불을 다시 하지 않고 그대로 두기로 했다(알림만 사라진다)
 *
 *   POST { action: 'ready-send' | 'ready-edit' | 'ready-skip', id, rev, … }   문의에서 미리 채운 견적(_shared/auto-quote-send.js). id 는 그 줄의 번호
 *
 * 손님께 글이 나가는 것은 운영자가 그 글을 보고 누른 'ready-send' 하나뿐이다. 나머지는 적기만 하고, 돈은 어디서도 움직이지 않는다.
 * 'deposit' 은 예약 캘린더에 날마다 예약을 하나씩 같은 트랜잭션에서 만든다. 두 번 눌러도 한 번만 만들어진다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { kstDatePlusDays } from './_shared/calendar-date.js';
import { publicSiteOrigin } from './_shared/internal-base-url.js';
import { hasLeft, isPaying, leavesAtMs, NEEDS_LOOK, newPayKey, QUOTE_PAY_FLAG, quotePayUrl } from './_shared/quote-pay.js';
import { hasMoney, isPaid, moneyState, refundFailed, seeFailedRefunds, timesPaid } from './_shared/quote-money.js';
import { PAYPAL_MONEY_FLAG } from './_shared/paypal-money.js';
import { quotePayEnv } from './_shared/quote-pay-live.js';
import { editReady, isReadyKey, listReady, sendReady, skipReady } from './_shared/auto-quote-send.js';
import { letterOf } from './_shared/auto-quote-letter.js';
import { READY_FLAG } from './_shared/auto-quote-run.js';
import { bookingBalance, DEPOSIT_QUOTES, DEPOSIT_QUOTE_FLAG, isQuoteId, quoteBookingId, quoteBookings, readQuote, stepQuote } from './_shared/deposit-quote.js';

export const maxDuration = 60; // 보내기: 메일 쪽 답을 기다린다
export const config = { runtime: 'nodejs' };

const METHODS = 'GET, POST, OPTIONS';
const STEPS = new Set(['sent', 'deposit', 'cancel', 'collect', 'missed', 'undo', 'seen', 'arranged', 'allow']);
const OPEN = ['draft', 'sent', 'paid'];
const ENDED_LIMIT = 200;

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

/** 링크의 돈이 지금 어떤가. 뜻은 src/lib/depositQuotes.ts 의 pay. */
function payWord(quote) {
  const { pay } = quote;
  if (!pay) return null;
  if (isPaying(quote)) return 'busy';
  if (isPaid(quote) && pay.state === 'review') return timesPaid(pay) > 1 || pay.extra ? 'twice' : 'review';
  if (pay.state === 'refunded') return isPaid(quote) && pay.extra ? 'extra' : 'refunded';
  if (isPaid(quote) && pay.extra) return null;
  return NEEDS_LOOK.includes(pay.state) ? 'review' : pay.state === 'captured' ? 'link' : null;
}

const lettersOf = (data, link) => { const { guest, korean } = letterOf(data, link); return { guest: guest.text, korean: korean.text }; };
/** 화면에 보낼 것만. 누가 눌렀는지는 문서에만 둔다. */
function shown(id, data, payOn) {
  const { guestName, guestEmail, language, pax, days, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, sentAtMs, depositAtMs, updatedAtMs } = data;
  return {
    id, guestName, guestEmail, language, pax, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, updatedAtMs,
    // 문의에서 채운 견적: 손님께 가는 글은 서버가 지은 그대로 보인다
    ...(data.rides ? { fromInquiry: true, auto: data.auto === true, held: Boolean(data.heldAtMs) && status === 'sent', arranged: Boolean(data.arrangedAtMs), maybeSent: data.maybeSent === true && status === 'draft', sendWait: data.sendWait === true && status === 'draft', sendFailed: data.sendFailed === true && status === 'draft', payByMs: data.payByMs || null, leavesAtMs: leavesAtMs(data), vehicle: data.vehicle, tour: data.tour ? data.tour.ko : '',
      letter: lettersOf(data, payOn && data.payKey && data.env === payOn ? quotePayUrl(publicSiteOrigin(), id, data.payKey) : undefined) } : {}),
    sentAtMs: sentAtMs || null, depositAtMs: depositAtMs || null, stopWait: data.stopWait === true,
    // 손님이 낼 링크. 스위치가 꺼졌거나 다른 결제 환경에서 만든 견적이면 없다. pay = 손님이 내는 중인지, 확인할 일이 있는지
    payLink: payOn && data.payKey && data.env === payOn ? quotePayUrl(publicSiteOrigin(), id, data.payKey) : null,
    pay: payWord(data), refundFailed: refundFailed(data.pay),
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
    const next = action === 'allow' && hasLeft(quote, nowMs)
      ? { ok: false, code: 'LATE', error: '첫 차가 떠날 시각이 지나 이 링크로는 낼 수 없어요. 새 견적을 보내 주세요.' }
      : action === 'allow'
      ? { ok: true, patch: quote.status === 'sent' && quote.heldAtMs && !quote.daysOk ? { daysOk: true, heldAtMs: null, updatedAtMs: nowMs, updatedBy: by } : null }
      : action === 'arranged'
      ? { ok: true, patch: quote.status === 'paid' && !quote.arrangedAtMs ? { arrangedAtMs: nowMs, updatedAtMs: nowMs, updatedBy: by } : null }
      : action === 'seen'
      ? { ok: true, patch: refundFailed(quote.pay) ? { updatedAtMs: nowMs, updatedBy: by } : null }
      : stepQuote(quote, action, { date, method, nowMs, by, other: from === 'other' });
    if (!next.ok) return { status: 409, body: next };
    // 링크의 돈이 먼저 확정됐는데 다른 길로도 받았다. 링크의 돈은 겹친 돈이라, 그것만 돌려줘도 예약이 남게 적는다.
    // 화면을 연 뒤에 확정되는 일이 흔해서 rev 를 보지 않는다. 더하기만 하는 사실이라 다른 기기에서 고친 것을 지우지 않는다.
    if (!next.patch && action === 'deposit' && from === 'other' && quote.pay && !quote.pay.extra && (hasMoney(quote.pay) || quote.pay.linked)) {
      const pay = { ...quote.pay, extra: true };
      const twice = { ...quote, pay: { ...pay, state: moneyState(quote, pay) }, rev: quote.rev + 1, updatedAtMs: nowMs, updatedBy: by };
      tx.set(ref, twice);
      return { status: 200, body: { ok: true, quote: shown(id, twice, payOn) } };
    }
    if (!next.patch) return { status: 200, body: { ok: true, quote: shown(id, quote, payOn), already: true } };
    // 화면이 본 뒤에 다른 기기에서 바뀌었으면 하지 않는다.
    if (quote.sendWait && quote.status === 'draft' && ['sent', 'cancel'].includes(action)) return { status: 409, body: { ok: false, code: 'SEND_WAIT', error: '메일을 다시 보내는 중이에요. 몇 분 뒤에 새로 읽어 주세요.' } };
    if (rev !== quote.rev) return { status: 409, body: { ok: false, code: 'CHANGED', error: '그사이 이 견적이 바뀌었어요. 새로 읽고 다시 봐 주세요.' } };
    // 손님이 링크로 내는 중이면 그만두거나 손으로 확인하지 않는다. 답을 알게 되면(길어도 몇 분) 저절로 정해진다.
    if ((action === 'cancel' || action === 'deposit') && isPaying(quote)) return { status: 409, body: { ok: false, code: 'PAYING', error: '손님이 지금 내는 중이에요. 5분 뒤에 새로 읽어 주세요.' } };
    const after = { ...quote, ...next.patch, rev: quote.rev + 1 };
    if (action === 'seen') after.pay = seeFailedRefunds(quote.pay);
    if (action === 'deposit') {
      // 어느 돈을 보고 확인했는지 적는다. 다른 길로 받았으면 링크의 돈은 겹친 돈이라, 나중에 그것만 돌려줘도 예약이 남는다.
      if (after.pay && NEEDS_LOOK.includes(after.pay.state) && from !== 'link' && from !== 'other') return { status: 400, body: { ok: false, code: 'FROM', error: '링크로 들어온 돈인지, 다른 길로 받은 돈인지 골라 주세요.' } };
      if (after.pay) {
        const { undo: _done, ...rest } = after.pay; // 운영자가 다시 정했다. 옛 모습으로 되돌릴 일이 없다
        const pay = from === 'link' ? { ...seeFailedRefunds(rest), linked: timesPaid(rest) === 0 } : { ...rest, extra: true };
        after.pay = hasMoney(pay) || pay.linked ? { ...pay, state: moneyState(after, pay) } : pay; // 링크의 답을 아직 모르면 계속 찾는다
      }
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

const READY = new Set(['ready-send', 'ready-edit', 'ready-skip']);
/** 문의에서 채운 견적의 세 단추. 고치기와 보내지 않기는 스위치를 꺼도 된다(남은 것을 치울 수 있게). */
async function ready(db, body, { uid, by, now, payOn, channels }) {
  if (!isReadyKey(body.id) || !Number.isSafeInteger(body.rev)) return { status: 400, body: { ok: false, code: 'ID', error: '견적 번호가 이상해요. 화면을 새로 열어 주세요.' } };
  let done;
  if (body.action === 'ready-edit') done = await editReady(db, body, { nowMs: now(), by, spec: (await import('./_shared/auto-quote-live.js')).pricingSpec() });
  else if (body.action === 'ready-skip') done = await skipReady(db, body, { nowMs: now() });
  else if (!await getFailClosedRuntimeFlag(db, READY_FLAG)) return { status: 403, body: { ok: false, code: 'READY_OFF', error: '"견적 미리 채우기"가 꺼져 있어요.' } };
  else done = await sendReady(db, { id: body.id, rev: body.rev, newer: body.newer === true }, { now, uid, by, payEnv: payOn, origin: publicSiteOrigin(), channels: await channels(db, now) });
  return { status: done.ok ? 200 : done.code === 'UNSURE' ? 502 : 409, body: done };
}
async function defaultChannels(db, now) {
  return (await import('./_shared/auto-quote-live.js')).replyChannels(db, { now });
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-quotes');
}
async function defaultStamp() {
  const { FieldValue } = await import('firebase-admin/firestore');
  return () => FieldValue.serverTimestamp();
}

export function createAdminQuotesHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, loadStamp = defaultStamp, loadChannels = defaultChannels, now = Date.now } = {}) {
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
        if (req.query?.only === 'flag') return send(req, res, 200, { ok: true, enabled, money: await getFailClosedRuntimeFlag(db, PAYPAL_MONEY_FLAG) });
        if (!enabled) return send(req, res, 200, { ok: true, enabled });
        // 할 일이 남은 견적은 오래돼도 모두, 끝난 견적은 새것부터 200건까지.
        const all = db.collection(DEPOSIT_QUOTES);
        const [open, recent] = await Promise.all([all.where('status', 'in', OPEN).get(), all.orderBy('updatedAtMs', 'desc').limit(ENDED_LIMIT).get()]);
        const docs = [...new Map([...recent.docs, ...open.docs].map((doc) => [doc.id, doc])).values()];
        return send(req, res, 200, { ok: true, enabled, quotes: docs.filter((doc) => !doc.data().hidden).map((doc) => shown(doc.id, doc.data(), payOn)),
          readyOn: await getFailClosedRuntimeFlag(db, READY_FLAG), ready: await listReady(db, now()) });
      }
      if (!enabled) return fail(req, res, 403, 'QUOTE_DISABLED', '견적 기능이 꺼져 있어요.');
      const body = bodyOf(req);
      if (READY.has(body.action)) {
        const answer = await ready(db, body, { uid: auth.uid || auth.email || 'admin', by: auth.email || auth.uid || 'admin', now, payOn, channels: loadChannels });
        return send(req, res, answer.status, answer.body);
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
