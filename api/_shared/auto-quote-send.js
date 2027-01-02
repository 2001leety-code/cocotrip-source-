/**
 * 미리 채운 견적(auto_quotes)을 태윤 님이 보고 누른 뒤의 일 (2027-01-02): 보이기, 고치기, 보내기, 보내지 않기.
 *
 * 보내기의 규칙
 *   - 관리자가 그 글을 보고 누른 한 번에만 나간다. 화면이 본 판(rev)과 다르면 보내지 않는다.
 *   - 손님께 답장하는 길은 지금 있는 것을 쓴다: 메일과 WhatsApp 은 승인 장부(external-inbox-reply-workflow.js), 사이트 문의는 inquiry-response-delivery.js. 받는 사람은 서버가 그 문의에서 읽는다.
 *   - 보내기 전에 'sending' 과 견적을 먼저 적는다. 안 나간 것이 확실하면 되돌리고, 갔는지 모르면 다시 보내지 않고 "갔는지 봐 주세요"로 남긴다.
 *   - 금액은 서버가 다시 더한다. 화면이 보낸 합계는 받지 않는다.
 */
import { randomUUID } from 'node:crypto';
import { AUTO_QUOTE, AUTO_QUOTE_REASONS, payByMs, splitByDay, placeOf, tourRests } from './auto-quote.js';
import { QUOTE_VEHICLES, askLetter, letterOf, missingWord } from './auto-quote-letter.js';
import { AUTO_QUOTES, autoQuoteId, emptied, readDays } from './auto-quote-run.js';
import { cleanContactName } from './booking-contact.js';
import { isCalendarDate, kstDatePlusDays } from './calendar-date.js';
import { DEPOSIT_QUOTES, depositOf, readQuote } from './deposit-quote.js';
import { approveExternalInboxReplyDraft, dispatchExternalInboxReply, prepareExternalInboxReplyDraft, EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from './external-inbox-reply-workflow.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { approveAndSendInquiryResponse } from './inquiry-response-delivery.js';
import { generateAndStoreInquiryDraft } from './inquiry-response-workflow.js';
import { hasLeft, newPayKey, quotePayUrl } from './quote-pay.js';
import { deriveNightFromPickup } from './charter-extras.js';
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS } from './closed-days.js';
import { addDays } from './day-blocks.js';
import { GUEST_CAP } from '../../src/lib/passengerCap.js';

const HOUR = 3_600_000;
const NO_NAME = 'Guest';
const KEY = /^(?:[a-f0-9]{64}|inq-[\w-]{1,120})$/;
export const isReadyKey = (value) => typeof value === 'string' && KEY.test(value);
const no = (code, error) => ({ ok: false, code, error });
const CHANGED = no('CHANGED', '그사이 이 견적이 바뀌었어요. 새로 읽고 다시 봐 주세요.');

/** 낼 수 있는 기한. 가까운 날이면 짧게 잡고, 한 시간도 안 남으면 기한을 말하지 않는다. */
export function payByFor(ride, nowMs) {
  const usual = payByMs(nowMs, ride.date, ride.time);
  if (usual >= nowMs + AUTO_QUOTE.payAtLeastHours * HOUR) return usual;
  const soon = Math.min(nowMs + AUTO_QUOTE.payAtLeastHours * HOUR, Date.parse(`${ride.date}T${ride.time || '00:00'}:00+09:00`) - 3 * HOUR);
  return soon >= nowMs + HOUR ? soon : null;
}

/** 빠진 칸. 고친 뒤에는 이것으로 다시 본다. */
function missingOf(row) {
  const many = row.rides.length > 1;
  const found = [];
  for (const ride of row.rides) {
    const date = many ? ride.date : '';
    if (!ride.date) found.push({ what: 'date', date: '' });
    if (!ride.time) found.push({ what: 'time', date });
    // 처음 읽을 때와 같이 본다: 공항 길에 "Seoul" 만 적혀서는 값을 모르고, "our hotel" 은 곳이 아니다.
    const [start, end] = [placeOf(ride.from), placeOf(ride.to)];
    if (start.none || (start.area && end.airport)) found.push({ what: 'from', date });
    if (!row.tour && (end.none || (end.area && start.airport))) found.push({ what: 'to', date });
  }
  if (row.pax === null) found.push({ what: 'pax', date: '' });
  if (row.bags === null && !row.tour) found.push({ what: 'bags', date: '' });
  return found.filter((item, i) => found.findIndex((other) => other.what === item.what && other.date === item.date) === i);
}
/** 견적으로 보낼 수 있는가, 되물을 것인가, 먼저 칸을 채워야 하는가. */
export function kindOf(row) {
  if (row.missing.length) return 'ask';
  return row.vehicle && row.rides.every((ride) => Number.isSafeInteger(ride.priceKRW) && ride.priceKRW > 0 && ride.date) ? 'quote' : 'fill';
}

/** 채워 둔 줄 → 견적. 금액은 여기서 다시 더한다. */
export function quoteFrom(row, { nowMs, guestEmail = '', auto = false }) {
  const totalKRW = row.rides.reduce((all, ride) => all + ride.priceKRW, 0);
  const depositKRW = depositOf(totalKRW, AUTO_QUOTE.depositPercent);
  const days = splitByDay(row.rides.map((ride) => ({ date: ride.date, krw: ride.priceKRW, place: row.tour ? row.tour.ko : `${ride.fromKo || ride.from} → ${ride.toKo || ride.to}` })), depositKRW);
  const read = readQuote({ guestName: row.guestName || NO_NAME, guestEmail, language: row.language, pax: row.pax, totalKRW, depositKRW, days }, { today: kstDatePlusDays(nowMs) });
  if (!read.ok) return read;
  const rides = [...row.rides].sort((a, b) => (`${a.date}${a.time}` < `${b.date}${b.time}` ? -1 : 1));
  return { ok: true, quote: { ...read.quote, ...(row.guestName ? {} : { noName: true }), tour: row.tour, bags: row.bags, childSeats: row.childSeats, vehicle: row.vehicle, asks: row.asks || [], night: rides.some((ride) => ride.night ?? (ride.lines || []).some((line) => line.key === 'night')),
    rides: rides.map(({ date, time, arrival, from, to, fromKo, toKo, stops, priceKRW, driveMinutes }) => ({ date, time, arrival: arrival === true, flight: placeOf(from).airport === true || placeOf(fromKo).airport === true, from, to, fromKo: fromKo || '', toKo: toKo || '', stops: stops || [], priceKRW, driveMinutes: driveMinutes || null })),
    payByMs: payByFor(rides[0], nowMs), fromInquiry: row.channel, ...(auto ? { auto: true } : {}),
    // 겹치는 날인 것을 보고 눌렀다. 결제 화면이 그 까닭으로 막지 않는다(quote-pay.js)
    ...(row.reasons.some((reason) => reason === 'BUSY' || reason === 'BLOCKED') ? { daysOk: true } : {}) } };
}

const CHANNEL = { email: '메일', whatsapp: 'WhatsApp', inquiry: '사이트 문의' };
/** 화면에 보일 것. 지금 누르면 나갈 글이 그대로 들어 있다. */
export function shownReady(id, row, nowMs) {
  const kind = kindOf(row);
  const made = kind === 'quote' ? quoteFrom(row, { nowMs }) : null;
  const letter = kind === 'ask' ? askLetter(row) : made?.ok ? letterOf(made.quote) : null;
  return {
    id, rev: row.rev, kind, channel: CHANNEL[row.channel], source: row.channel === 'inquiry' ? `/admin/claims?focus=${row.sourceId}` : `/admin/ai-center?inbox=${row.sourceId}`,
    createdAtMs: row.createdAtMs, guestName: row.guestName, language: row.language, pax: row.pax, bags: row.bags, childSeats: row.childSeats, vehicle: row.vehicle, tour: row.tour ? row.tour.ko : '',
    rides: row.rides.map(({ date, time, arrival, from, to, fromKo, toKo, stops, priceKRW, lines, km, found }) => ({ date, time, arrival: arrival === true, from, to, fromKo: fromKo || '', toKo: toKo || '', stops: (stops || []).map((stop) => ({ name: stop.ko || stop.name, minutes: stop.minutes })), priceKRW, lines: lines || [], km: km || null, found: found || [] })),
    totalKRW: made?.ok ? made.quote.totalKRW : null, depositKRW: made?.ok ? made.quote.depositKRW : null, problem: made && !made.ok ? made.error : '',
    reasons: row.reasons.map((code) => AUTO_QUOTE_REASONS[code]).filter(Boolean), missing: row.missing.map(missingWord), edited: row.edited === true,
    letter: letter ? { guest: letter.guest.text, korean: letter.korean.text } : null,
  };
}

/** 아직 누르지 않은 것. 첫날이 지난 것은 보이지 않는다. */
export async function listReady(db, nowMs) {
  const snap = await db.collection(AUTO_QUOTES).where('status', '==', 'ready').get();
  const today = kstDatePlusDays(nowMs);
  return snap.docs.map((doc) => ({ id: doc.id, row: doc.data() })).filter(({ row }) => row.expiresAtMs > nowMs && !row.rides.some((ride) => ride.date && ride.date < today))
    .sort((a, b) => b.row.createdAtMs - a.row.createdAtMs).slice(0, 50).map(({ id, row }) => shownReady(id, row, nowMs));
}

const text = (value, max) => (typeof value === 'string' ? value.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const count = (value, max) => (Number.isSafeInteger(value) && value >= 0 && value <= max ? value : undefined);
/** 운영자가 고친 칸을 읽는다. 이동의 수는 바꾸지 않는다. */
export function readEdit(row, input, nowMs, spec) {
  const given = input && typeof input === 'object' ? input : {};
  if (!Array.isArray(given.rides) || given.rides.length !== row.rides.length) return CHANGED;
  const today = kstDatePlusDays(nowMs);
  const rides = [];
  for (const [i, ride] of given.rides.entries()) {
    const was = row.rides[i];
    const date = text(ride?.date, 10);
    const time = text(ride?.time, 5);
    const krw = ride?.priceKRW;
    if (date && (!isCalendarDate(date) || date < today)) return no('DATE', '날짜를 다시 봐 주세요. 지난 날은 안 돼요.');
    if (time && !TIME.test(time)) return no('TIME', '시각을 다시 봐 주세요.');
    if (krw !== null && !(Number.isSafeInteger(krw) && krw > 0 && krw <= 30_000_000)) return no('TOTAL', '금액을 다시 봐 주세요.');
    const from = text(ride.from, 60);
    const to = text(ride.to, 60);
    // 마지막으로 이 이동에 맞춰 정한 금액. 비웠다가 같은 값을 다시 넣으면 고친 것이 아니다.
    const priced = was.pricedKRW ?? was.priceKRW ?? null;
    const changed = krw !== null && krw !== priced;
    const moved = ['date', 'time', 'from', 'to'].some((key) => ({ date, time, from, to })[key] !== was[key]);
    rides.push({ ...was, date, time, from, to, fromKo: from === was.from ? was.fromKo : '', toKo: to === was.to ? was.toKo : '', priceKRW: krw, pricedKRW: changed ? krw : priced, stale: !changed && (was.stale === true || (moved && priced !== null)), ...(krw === was.priceKRW ? {} : { lines: [] }), ...(!spec || row.tour || (time === was.time && krw === was.priceKRW) ? {} : { night: deriveNightFromPickup(time, spec) === true }), // 고친 시각과 금액이면 밤 요금의 말도 그 시각을 따른다
      ...(from === was.from && to === was.to ? {} : { km: null, driveMinutes: null, found: [] }) });
  }
  const pax = given.pax === null ? null : count(given.pax, 45);
  const bags = given.bags === null ? null : count(given.bags, 99);
  if (pax === undefined || pax === 0) return no('PAX', '몇 명인지 다시 봐 주세요.');
  if (bags === undefined) return no('BAGS', '캐리어 개수를 다시 봐 주세요.');
  if (given.vehicle && !Object.hasOwn(QUOTE_VEHICLES, given.vehicle)) return no('VEHICLE', '차를 골라 주세요.');
  const guestName = text(given.guestName, 80) && cleanContactName(given.guestName);
  const next = { ...row, rides, pax, bags, vehicle: given.vehicle || '', guestName: guestName || '', edited: true };
  const cap = GUEST_CAP[next.vehicle];
  if (cap && pax > cap) return no('CAP', `${QUOTE_VEHICLES[next.vehicle].ko}에는 ${cap}명까지 타요. 차와 금액을 다시 넣어 주세요.`);
  return { ok: true, row: { ...next, missing: missingOf(next), reasons: againReasons(row, next, nowMs, spec) } };
}
/** 고친 칸으로 다시 본 까닭. 차, 사람, 짐, 날, 시각, 장소를 바꿨는데 금액이 그대로면 꼭 보인다. */
function againReasons(was, row, nowMs, spec) {
  const reasons = new Set(was.reasons);
  const mark = (code, yes) => { if (yes) reasons.add(code); else reasons.delete(code); };
  const today = kstDatePlusDays(nowMs);
  const dates = row.rides.map((ride) => ride.date).filter(Boolean);
  mark('GROUP', row.pax > AUTO_QUOTE.maxGuests);
  mark('BAGS_MANY', row.bags > AUTO_QUOTE.maxBags);
  // minDaysAhead, maxDaysAhead: 두 끝의 날도 괜찮다 (inclusive)
  mark('SOON', dates.some((date) => date < addDays(today, AUTO_QUOTE.minDaysAhead)));
  mark('FAR_AHEAD', dates.some((date) => date > addDays(today, AUTO_QUOTE.maxDaysAhead) || date > HOLIDAYS_THROUGH));
  mark('HOLIDAY', dates.some((date) => ['seollal', 'chuseok'].includes(PUBLIC_HOLIDAYS[date])));
  if (dates.join() !== was.rides.map((ride) => ride.date).filter(Boolean).join()) { reasons.delete('BLOCKED'); reasons.delete('BUSY'); } // 새 날은 보낼 때 다시 본다
  // 이동마다 따로 본다: 첫 이동을 밤으로 바꾸고 둘째의 금액만 고치면 첫 금액은 옛것이다. 사람, 짐, 차는 모든 이동의 값을 바꾼다.
  const whole = row.pax !== was.pax || row.bags !== was.bags || row.vehicle !== was.vehicle;
  row.rides.forEach((ride, i) => { if (whole && ride.pricedKRW !== null && ride.pricedKRW === (was.rides[i].pricedKRW ?? was.rides[i].priceKRW)) ride.stale = true; });
  mark('PRICE_KEPT', row.rides.some((ride) => ride.stale && ride.priceKRW !== null));
  mark('TOUR_CLOSED', Boolean(row.tour) && dates.some((date) => tourRests(spec, row.tour.type, date)));
  return [...reasons];
}

export async function editReady(db, { id, rev, quote }, { nowMs, by, spec }) {
  const ref = db.collection(AUTO_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    if (!row || row.status !== 'ready' || row.rev !== rev) return CHANGED;
    const read = readEdit(row, quote, nowMs, spec);
    if (!read.ok) return read;
    const next = { ...read.row, rev: row.rev + 1, updatedAtMs: nowMs, updatedBy: by };
    tx.set(ref, next);
    return { ok: true, ready: shownReady(id, next, nowMs) };
  });
}
export async function skipReady(db, { id, rev }, { nowMs }) {
  const ref = db.collection(AUTO_QUOTES).doc(id);
  return db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    if (row?.status === 'skipped') return { ok: true, gone: id };
    if (!row || row.status !== 'ready' || row.rev !== rev) return CHANGED;
    tx.set(ref, emptied(row, 'skipped', nowMs));
    return { ok: true, gone: id };
  });
}

// ── 보내기 ──
const WHY = {
  REPLY_DISABLED: '지금은 여기서 보낼 수 없어요. 문의 화면에서 답장해 주세요.', WHATSAPP_WINDOW_EXPIRED: '손님이 쓴 지 하루가 지나 WhatsApp으로 답할 수 없어요.', WHATSAPP_CONSENT_REQUIRED: '이 WhatsApp 상담은 끝났어요. 손님이 다시 쓰시면 답할 수 있어요.',
  DRAFT_CONFLICT: '이 글에 이미 쓰던 답장이 있어요. 문의 화면에서 먼저 봐 주세요.', SOURCE_CONTEXT_INVALID: '손님 글을 찾지 못했어요. 문의 화면에서 봐 주세요.', INQUIRY_CLOSED: '이미 답했거나 닫은 문의예요.',
};
/** kept = 이 글이 답장 장부에 남았다. 거기 적힌 링크가 살아 있어야 하므로 견적은 지우지 않는다. */
const notSent = (code, kept = false) => ({ result: 'not_sent', kept, ...no(code, WHY[code] || (kept ? '보내지 못했어요. 손님께는 아무것도 안 갔어요. 글은 문의 화면에 남아 있으니 거기서 다시 보내 주세요.' : '보내지 못했어요. 손님께는 아무것도 안 갔어요. 잠시 뒤 다시 눌러 주세요.')) });

/** 메일과 WhatsApp: 지금 있는 승인 장부를 그대로 지난다. */
export async function sendToInbox({ db, row, letter, actorUid, now, channel }) {
  const { resolveEnvelope, send, flags } = channel;
  const request = { messageId: row.sourceId, channel: row.channel, expectedSourceAtMs: row.sourceAtMs, text: letter.text, key: randomUUID() };
  const options = { db, now, resolveEnvelope, request, actorUid, flags };
  const draft = await prepareExternalInboxReplyDraft(options);
  if (!draft.ok) return notSent(draft.code);
  const held = { ...options, expectedRevision: draft.revision, expectedDraftHash: draft.draftHash };
  const approval = await approveExternalInboxReplyDraft({ ...held, humanApproved: true, expectedApprovalExpiresAtMs: 0 });
  if (!approval.ok) return notSent(approval.code, true);
  const done = await dispatchExternalInboxReply({ ...held, expectedRevision: approval.revision, send });
  if (done.ok) return { result: 'sent' };
  return done.code === 'DELIVERY_UNCERTAIN' ? { result: 'unknown' } : notSent(done.code, true);
}

/** 사이트 문의: 우리 글을 초안으로 넣고, 지금 있는 승인과 발송을 지난다. */
export async function sendToInquiry(db, { row, letter, by, now = Date.now, deliver = {} }) {
  const draft = await generateAndStoreInquiryDraft(db, row.sourceId, { force: true, now: now(), actor: 'auto-quote', generate: async () => ({ subject: letter.subject, body: letter.text, language: row.language, source: 'quote' }) });
  if (!draft.ok || draft.code !== 'DRAFT_READY') return notSent(draft.code);
  const sent = await approveAndSendInquiryResponse(db, row.sourceId, { ...deliver, expectedDraftRevision: draft.workflow.draftRevision, subject: letter.subject, body: letter.text, approvedBy: by, now: now() });
  // RETRY_SCHEDULED = 확실히 안 나갔고, 승인된 글을 문의 일꾼이 몇 분 뒤 저절로 다시 보낸다. 나간 것으로 적지 않는다(followRetries 가 끝을 본다).
  if (sent.code === 'SENT' || sent.code === 'RETRY_SCHEDULED') return { result: sent.code === 'SENT' ? 'sent' : 'later' };
  return ['OUTCOME_UNKNOWN', 'SEND_IN_PROGRESS', 'DELIVERY_CLAIM_LOST'].includes(sent.code) ? { result: 'unknown' } : notSent(sent.code, true);
}

/**
 * 누른 것 하나를 보낸다.
 * @param {object} deps channels = { email|whatsapp: { ready, resolveEnvelope, send, flags }, inquiry: async ({ row, letter, by }) → { result } }, payEnv = 링크로 받는 결제 환경(없으면 null), origin = 사이트 주소
 *   auto = 저절로 보내기일 때만: gate(tx) 는 같은 트랜잭션에서 한도를 보고 { stop, take() } 를 준다
 * @param {{ id: string, rev: number, newer?: boolean }} input newer = 그 뒤에 온 글이 있는 것을 알고 보낸다
 */
export async function sendReady(db, { id, rev, newer = false }, { now = Date.now, uid, by, channels, payEnv, origin, auto = null }) {
  const ref = db.collection(AUTO_QUOTES).doc(id);
  const before = (await ref.get()).data();
  if (!before || before.status !== 'ready' || before.rev !== rev) return before && ['sending', 'retrying', 'sent', 'asked', 'unknown'].includes(before.status) ? no('ALREADY', '이미 누른 견적이에요. 새로 읽어 주세요.') : CHANGED;
  const kind = kindOf(before);
  if (kind === 'fill') return no('FILL', '금액과 차를 먼저 넣어 주세요.');
  if (kind === 'quote' && !payEnv) return no('PAY_OFF', '보증금 링크가 꺼져 있어요. 기능 켜고 끄기에서 먼저 켜 주세요.');
  const channel = channels[before.channel];
  if (!channel || (typeof channel !== 'function' && !channel.ready)) return no('REPLY_DISABLED', WHY.REPLY_DISABLED);

  // 누른 뒤에 바뀐 것: 손님이 더 썼거나 누가 이미 답했다.
  let guestEmail = '';
  if (before.channel === 'inquiry') {
    const inquiry = (await db.collection('charter_inquiries').doc(before.sourceId).get()).data();
    if (!inquiry) return no('SOURCE_CONTEXT_INVALID', WHY.SOURCE_CONTEXT_INVALID);
    guestEmail = inquiry.email || '';
  } else {
    const messages = await db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).where('caseId', '==', before.caseId).get();
    const source = messages.docs.find((doc) => doc.id === before.sourceId)?.data();
    if (!source) return no('SOURCE_CONTEXT_INVALID', WHY.SOURCE_CONTEXT_INVALID);
    guestEmail = before.channel === 'email' ? source.gmailReply.recipient : '';
    if (!newer && messages.docs.some((doc) => doc.data().sourceAtMs > before.sourceAtMs && !['reaction', 'system'].includes(doc.data().kind))) return no('NEWER', '손님이 그 뒤에 글을 더 보냈어요. 문의를 먼저 읽어 주세요.');
    const reply = (await db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).doc(externalInboxReplyDocId({ channel: before.channel, messageId: before.sourceId })).get()).data();
    if (reply && reply.status !== 'failed_pre_send') return no('DRAFT_CONFLICT', ['sending', 'provider_accepted', 'outcome_unknown'].includes(reply.status) ? '이 글에는 이미 답했어요.' : WHY.DRAFT_CONFLICT);
  }

  const startedAtMs = now();
  const quoteId = autoQuoteId(id);
  if (kind === 'quote') {
    // 채운 뒤에 막은 날이나 잡힌 예약. 화면에 없던 까닭이면 한 번 더 보게 한다.
    const days = await readDays(db, [...new Set(before.rides.map((ride) => ride.date))].sort(), startedAtMs, quoteId);
    if (!days) return no('CALENDAR', '달력을 읽지 못해 보내지 않았어요. 잠시 뒤 다시 눌러 주세요.');
    const fresh = [days.blocked.length && 'BLOCKED', days.busy.length && 'BUSY'].filter((code) => code && !before.reasons.includes(code));
    if (fresh.length) {
      const row = { ...before, reasons: [...before.reasons, ...fresh], rev: before.rev + 1, updatedAtMs: startedAtMs };
      const saved = await db.runTransaction(async (tx) => { const last = (await tx.get(ref)).data(); if (last?.status !== 'ready' || last.rev !== rev) return false; tx.set(ref, row); return true; });
      return saved ? { ...no('DAYS', `${AUTO_QUOTE_REASONS[fresh[0]]}. 그래도 보내시려면 한 번 더 눌러 주세요.`), ready: shownReady(id, row, startedAtMs) } : CHANGED;
    }
  }
  const quoteRef = db.collection(DEPOSIT_QUOTES).doc(quoteId);
  const opened = await db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    const old = (await tx.get(quoteRef)).data();
    const gate = auto ? await auto.gate(tx, { kind, guestEmail, nowMs: startedAtMs }) : null;
    if (!row || row.status !== 'ready' || row.rev !== rev) return CHANGED;
    if (gate?.stop) return no(gate.stop, '저절로 보내지 않았어요.');
    if (kind === 'ask') { gate?.take(); tx.set(ref, { ...row, status: 'sending', updatedAtMs: startedAtMs }); return { ok: true, row, letter: askLetter({ ...row, auto: Boolean(auto) }) }; }
    if (old && old.status !== 'draft') return no('ALREADY', '이 문의에는 이미 보낸 견적이 있어요.');
    const made = quoteFrom(row, { nowMs: startedAtMs, guestEmail, auto: Boolean(auto) });
    if (!made.ok) return made;
    if (hasLeft(made.quote, startedAtMs)) return no('LATE', '첫 차가 떠날 시각이 지나 보내지 않았어요. 날짜와 시각을 다시 봐 주세요.');
    gate?.take();
    const payKey = newPayKey();
    tx.set(quoteRef, { ...made.quote, payKey, env: payEnv, status: 'draft', rev: 1, hidden: true, createdAtMs: startedAtMs, createdBy: by, updatedAtMs: startedAtMs, updatedBy: by });
    tx.set(ref, { ...row, status: 'sending', updatedAtMs: startedAtMs });
    return { ok: true, row, letter: letterOf(made.quote, quotePayUrl(origin, quoteId, payKey)) };
  });
  if (!opened.ok) return opened;

  let sent;
  try {
    const { guest, korean } = opened.letter;
    sent = typeof channel === 'function' ? await channel({ row: opened.row, letter: guest, korean, by }) : await sendToInbox({ db, row: opened.row, letter: guest, actorUid: uid, now, channel });
  } catch { sent = { result: 'unknown' }; } // 어디까지 갔는지 모른다
  const at = now();
  await db.runTransaction(async (tx) => {
    const row = (await tx.get(ref)).data();
    const quote = kind === 'quote' ? (await tx.get(quoteRef)).data() : null;
    if (sent.result === 'not_sent') {
      if (row?.status === 'sending') tx.set(ref, sent.kept ? emptied(row, 'person', at) : { ...row, status: 'ready', updatedAtMs: at });
      if (quote?.hidden) {
        const { hidden: _hidden, ...rest } = quote;
        if (sent.kept || quote.pay) tx.set(quoteRef, rest); else tx.delete(quoteRef); // 손님이 본 적 없는 링크다
      }
      return;
    }
    // 되물은 글은 답장을 이어 읽으려고 번호만 남긴다.
    if (row) tx.set(ref, emptied(row, sent.result === 'unknown' ? 'unknown' : sent.result === 'later' ? 'retrying' : kind === 'ask' ? 'asked' : 'sent', at, auto ? { auto: true } : {}));
    if (quote?.status === 'draft') { // 그새 손님이 냈으면 그대로 둔다
      const { hidden: _hidden, ...rest } = quote;
      tx.set(quoteRef, { ...rest, rev: quote.rev + 1, updatedAtMs: at, ...(sent.result === 'sent' ? { status: 'sent', sentAtMs: at } : sent.result === 'later' ? { sendWait: true } : { maybeSent: true }) });
    } else if (quote?.hidden) { const { hidden: _hidden, ...rest } = quote; tx.set(quoteRef, rest); }
  });
  if (sent.result === 'not_sent') return { ok: false, code: sent.code, error: sent.error, ...(sent.kept ? { gone: id } : {}) };
  if (sent.result === 'unknown') return { ...no('UNSURE', '갔는지 확인하지 못했어요. 손님 대화를 먼저 봐 주세요. 다시 보내지 않았어요.'), gone: id, quoteId: kind === 'quote' ? quoteId : '' };
  return { ok: true, gone: id, quoteId: kind === 'quote' ? quoteId : '', later: sent.result === 'later' };
}
