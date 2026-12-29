/**
 * 견적 손님의 보증금과 현장 잔금 (2026-12-29). 셈과 순서는 _shared/deposit-quote.js.
 *
 *   GET            → { ok, enabled, quotes }                     quotes 는 켜져 있을 때만
 *   GET ?only=flag → { ok, enabled }
 *   POST { action: 'create', id, quote }                          id 는 화면이 만든다. 같은 id 를 또 보내면 새로 만들지 않는다
 *   POST { action: 'sent' | 'deposit' | 'cancel', id, rev }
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
import { bookingBalance, DEPOSIT_QUOTES, DEPOSIT_QUOTE_FLAG, isQuoteId, quoteBookingId, quoteBookings, readQuote, stepQuote } from './_shared/deposit-quote.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'GET, POST, OPTIONS';
const STEPS = new Set(['sent', 'deposit', 'cancel', 'collect', 'missed', 'undo']);
const LIST_LIMIT = 200;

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
function shown(id, data) {
  const { guestName, guestEmail, language, pax, days, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, sentAtMs, depositAtMs, updatedAtMs } = data;
  return {
    id, guestName, guestEmail, language, pax, totalKRW, depositKRW, depositUsdCents, krwPerUsd, status, rev, createdAtMs, updatedAtMs,
    sentAtMs: sentAtMs || null, depositAtMs: depositAtMs || null,
    days: days.map(({ date, place, balanceKRW, state, method, atMs }) => ({ date, place, balanceKRW, state, method: method || null, atMs: atMs || null })),
  };
}

async function create(db, { id, quote: input }, by, nowMs) {
  const read = readQuote(input, { today: kstDatePlusDays(nowMs) });
  if (!read.ok) return { status: 400, body: read };
  const ref = db.collection(DEPOSIT_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const before = await tx.get(ref);
    // 답이 끊겨 다시 누른 것이다. 먼저 저장된 것을 그대로 돌려준다.
    if (before.exists) return { status: 200, body: { ok: true, quote: shown(id, before.data()) } };
    const data = { ...read.quote, status: 'draft', rev: 1, createdAtMs: nowMs, createdBy: by, updatedAtMs: nowMs, updatedBy: by };
    tx.set(ref, data);
    return { status: 200, body: { ok: true, quote: shown(id, data) } };
  });
}

async function step(db, { action, id, rev, date, method }, by, nowMs, serverTimestamp) {
  const ref = db.collection(DEPOSIT_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { status: 404, body: { ok: false, code: 'NOT_FOUND', error: '이 견적을 찾지 못했어요.' } };
    const quote = snap.data();
    const next = stepQuote(quote, action, { date, method, nowMs, by });
    if (!next.ok) return { status: 409, body: next };
    if (!next.patch) return { status: 200, body: { ok: true, quote: shown(id, quote), already: true } };
    // 화면이 본 뒤에 다른 기기에서 바뀌었으면 하지 않는다.
    if (rev !== quote.rev) return { status: 409, body: { ok: false, code: 'CHANGED', error: '그사이 이 견적이 바뀌었어요. 새로 읽고 다시 봐 주세요.' } };
    const after = { ...quote, ...next.patch, rev: quote.rev + 1 };
    if (action === 'deposit') {
      // 읽기를 먼저 다 하고 쓴다(Firestore 트랜잭션 규칙). 이미 있으면 덮지 않는다: 캘린더에서 고친 것이 사라지지 않게.
      const rows = quoteBookings(id, after).map((row) => ({ ...row, ref: db.collection('bookings').doc(row.id) }));
      const there = [];
      for (const row of rows) there.push((await tx.get(row.ref)).exists);
      rows.forEach((row, i) => { if (!there[i]) tx.set(row.ref, { ...row.data, createdAt: serverTimestamp() }); });
    }
    if (['collect', 'missed', 'undo'].includes(action)) {
      const i = after.days.findIndex((day) => day.date === date);
      const booking = db.collection('bookings').doc(quoteBookingId(id, i));
      // 캘린더에서 지웠거나 날짜를 옮긴 예약이어도 돈을 받은 기록은 견적에 남는다.
      if ((await tx.get(booking)).exists) tx.update(booking, bookingBalance(after.days[i]));
    }
    tx.set(ref, after);
    return { status: 200, body: { ok: true, quote: shown(id, after) } };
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
      if (req.method === 'GET') {
        if (!enabled || req.query?.only === 'flag') return send(req, res, 200, { ok: true, enabled });
        const snap = await db.collection(DEPOSIT_QUOTES).orderBy('updatedAtMs', 'desc').limit(LIST_LIMIT).get();
        const sold = await db.collection('bookings').where('balanceDueKRW', '>=', 1).limit(500).get();
        const rides = sold.docs.map((doc) => rideOf(doc.id, doc.data())).filter(Boolean);
        return send(req, res, 200, { ok: true, enabled, quotes: snap.docs.map((doc) => shown(doc.id, doc.data())), rides });
      }
      if (!enabled) return fail(req, res, 403, 'QUOTE_DISABLED', '견적 기능이 꺼져 있어요.');
      const body = bodyOf(req);
      if (body.action === 'ride-got' || body.action === 'ride-undo') {
        const saved = await rideStep(db, body, auth.email || auth.uid || 'admin', now());
        return send(req, res, saved.status, saved.body);
      }
      if (!isQuoteId(body.id)) return fail(req, res, 400, 'ID', '견적 번호가 이상해요. 화면을 새로 열어 주세요.');
      const by = auth.email || auth.uid || 'admin';
      let done;
      if (body.action === 'create') done = await create(db, body, by, now());
      else if (STEPS.has(body.action)) done = await step(db, body, by, now(), await loadStamp());
      else return fail(req, res, 400, 'ACTION', '모르는 일이에요.');
      return send(req, res, done.status, done.body);
    } catch (error) {
      console.error('[admin-quotes] failed:', error?.code || error?.name || 'error'); // 손님 정보가 든 오류 글은 남기지 않는다
      return fail(req, res, 500, 'UNKNOWN', '됐는지 확인하지 못했어요. 새로 읽어 주세요.');
    }
  };
}

export default createAdminQuotesHandler();
