/**
 * 인스타그램 쪽지(DM) 받기와 보내기 (운영자 2026-12-26). 무엇을 답할지는 여기에 없다: instagram-auto-reply.js 와 중앙(auto-reply-center.js)이 정한다.
 *
 * 공식 문서(2026-12-26 읽음): developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api,
 * docs/instagram-platform/webhooks. 손님이 먼저 쓴 뒤 24시간 안에만 답할 수 있고, 한 글은 UTF-8 1,000바이트까지다.
 * 받은 글에는 손님의 이름이 없다: 우리 계정에서만 통하는 번호(IGSID)뿐이다. 이름을 따로 묻지 않는다.
 *
 * 저장하는 것: 우리에게 온 글과 종류. 우리가 보낸 글의 메아리(is_echo)는 저장하지 않고 "사람이 답했다"는 시각만 남긴다. 손님이 지운 글은 우리 사본도 지운다.
 * instagram_talks: 손님 글이 없는 짧은 기록이다. {상담 번호} = 마지막으로 사람이 답한 때와 사람에게 넘긴 때, 최근 글의 문서 번호, 봇이 보낸 글의 번호와
 *   지금 보내는 글(send). 보낸 일은 손님 글의 줄이 아니라 여기에 적는다: 보내는 사이 손님이 질문을 지워도 봇은 자기가 보냈다는 것을 안다.
 *   gone-{글 문서 번호} = 손님이 지운 글이라는 표시(다시 배달되어도 되살리지 않는다). 둘 다 마지막으로 바뀐 날부터 30일 뒤 지운다(privacy-retention-sweep.js).
 */
import { createHash } from 'node:crypto';
import { AUTO_REPLIES } from './auto-reply-center.js';
import { INBOX_CASES_COLLECTION, INBOX_CLOSED_RETENTION_DAYS, inboxCaseId, nextInboxCaseOnMessage, validInboxCase } from './external-inbox-retention.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION, EXTERNAL_INBOX_STATE_COLLECTION, prepareExternalInboxMessage } from './external-inbox-store.js';
import { INBOX_TRANSLATIONS } from './whatsapp-message-korean.js';

const PREFIX = 'INSTAGRAM_INBOX_';
const GRAPH_VERSION = 'v26.0';
const DAY_MS = 86_400_000;
const MAX_EVENTS = 200;
export const INSTAGRAM_TALKS = 'instagram_talks';
/** The messages of a conversation that one look reads. The times of the talk itself hold also for what is older. */
const RECENT = 40;
export const INSTAGRAM_MAX_BYTES = 1000;
/** How long an answer of ours in the Instagram app keeps the bot out of the conversation, and how far back a conversation is read. */
export const INSTAGRAM_WINDOW_MS = DAY_MS;
/** A send has its result long before this (SEND_TIMEOUT_MS). One without a result after it stopped half way: nobody knows whether it went out. */
export const INSTAGRAM_SENDING_MS = 60_000;
/** The echo of a send whose result is not known: only this soon after it can it be the bot's when the words are not the same. */
const ECHO_SOON_MS = 2 * 60_000;

const setting = (env, key) => (typeof env[PREFIX + key] === 'string' ? env[PREFIX + key] : '');
const secret = value => value.length >= 8 && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value);
const accountOrSender = value => typeof value === 'string' && /^\d{5,64}$/.test(value);
const messageKey = value => typeof value === 'string' && /^[\x21-\x7e]{1,512}$/.test(value);
/** The bot's own words, to know their echo again without keeping them a second time. */
export const wordsHash = text => createHash('sha256').update(String(text || '').replace(/\s+/g, ' ').trim()).digest('hex');
const docIdOf = (accountId, mid) => createHash('sha256').update(JSON.stringify(['external-inbox.v1', 'instagram', accountId, mid])).digest('hex');

/** Presence of the settings only. Not production or not switched on = nothing is received. */
export function readInstagramInboxConfig(env = process.env, nowMs = Date.now()) {
  const enabled = env.VERCEL_ENV === 'production' && setting(env, 'ENABLED') === 'true';
  const missing = [
    ...(accountOrSender(setting(env, 'ACCOUNT_ID')) ? [] : ['ACCOUNT_ID']),
    ...['APP_SECRET', 'VERIFY_TOKEN'].filter(key => !secret(setting(env, key))),
  ];
  const captureStartAtMs = Date.parse(setting(env, 'CAPTURE_START_AT'));
  if (!Number.isSafeInteger(captureStartAtMs) || captureStartAtMs <= 0 || captureStartAtMs > nowMs) missing.push('CAPTURE_START_AT');
  const retentionDays = /^[1-9]\d?$/.test(setting(env, 'RETENTION_DAYS')) ? Number(setting(env, 'RETENTION_DAYS')) : 0;
  if (!retentionDays || retentionDays > 90) missing.push('RETENTION_DAYS');
  const ready = enabled && !missing.length;
  return { enabled, ready, status: !enabled ? 'disabled' : ready ? 'ready' : 'not_configured', accountId: ready ? setting(env, 'ACCOUNT_ID') : '',
    captureStartAtMs: ready ? captureStartAtMs : null, retentionDays: ready ? retentionDays : null, missing: enabled ? missing.map(key => PREFIX + key) : [],
    sendReady: ready && setting(env, 'SEND_ENABLED') === 'true' && secret(setting(env, 'ACCESS_TOKEN')) };
}

/** After the signature check only. Everything that is not plainly a guest's message to our account, our own answer or a guest's deletion is left out. */
export function extractInstagramEvents(payload, { config, nowMs }) {
  if (!payload || payload.object !== 'instagram' || !Array.isArray(payload.entry)) throw new Error('PAYLOAD_INVALID');
  const found = { messages: [], echoes: [], deleted: [] };
  const seen = new Set();
  const events = payload.entry.filter(entry => entry?.id === config.accountId && Array.isArray(entry.messaging)).flatMap(entry => entry.messaging);
  if (events.length > MAX_EVENTS) throw new Error('BATCH_TOO_LARGE');
  for (const event of events) {
    const message = event?.message;
    const from = event?.sender?.id;
    const to = event?.recipient?.id;
    const at = event?.timestamp;
    if (!message || !messageKey(message.mid) || !accountOrSender(from) || !accountOrSender(to) || from === to || !Number.isSafeInteger(at)) continue;
    const text = typeof message.text === 'string' ? message.text : '';
    if (from === config.accountId) { if (message.is_echo === true && at >= config.captureStartAtMs) found.echoes.push({ guest: to, mid: message.mid, text, atMs: Math.min(at, nowMs) }); continue; }
    if (to !== config.accountId || message.is_echo) continue;
    if (message.is_deleted === true) { found.deleted.push({ guest: from, mid: message.mid }); continue; }
    if (seen.has(message.mid) || at < config.captureStartAtMs || at > nowMs || at + Math.min(config.retentionDays, INBOX_CLOSED_RETENTION_DAYS) * DAY_MS <= nowMs) continue;
    seen.add(message.mid);
    // Words that point at something else (a photo, a story, an earlier message, a kind that Meta does not name) are not a question by themselves: a person looks.
    const attachment = Array.isArray(message.attachments) && message.attachments.length ? message.attachments[0]?.type || 'unknown' : '';
    const kind = ['image', 'video', 'audio', 'file'].includes(attachment) ? attachment : message.reply_to?.story ? 'story_reply'
      : text.trim() && !attachment && !message.reply_to && message.is_unsupported !== true ? 'text' : 'unknown';
    found.messages.push({ channel: 'instagram', accountId: config.accountId, providerMessageId: message.mid, providerThreadId: from, sender: from, subject: '', text, kind, sourceAtMs: at, truncated: false });
  }
  return found;
}

const talkRef = (db, caseId) => db.collection(INSTAGRAM_TALKS).doc(caseId);
const goneRef = (db, id) => db.collection(INSTAGRAM_TALKS).doc(`gone-${id}`);

/**
 * What the bot must know about a conversation, and its last messages in the centre's record, the oldest first.
 * before = the closed case as it was before new messages opened it again. When the guest takes all of them back, it is closed again with its old day of deletion.
 */
export async function readTalk(tx, db, caseId) {
  const snapshot = await tx.get(talkRef(db, caseId));
  const talk = { schemaVersion: 1, staffAtMs: 0, handedAtMs: 0, recent: [], before: null, send: null, botMids: [], ...(snapshot.exists ? snapshot.data() : {}) };
  const docs = await Promise.all(talk.recent.map(id => tx.get(db.collection(AUTO_REPLIES).doc(id))));
  const rows = docs.filter(doc => doc.exists).map(doc => ({ id: doc.id, ref: doc.ref, data: doc.data() }))
    .sort((a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.id < b.id ? -1 : 1));
  return { talk, rows };
}
export const writeTalk = (tx, db, caseId, talk, nowMs) => tx.set(talkRef(db, caseId), { ...talk, recent: talk.recent.slice(-RECENT), botMids: talk.botMids.slice(-RECENT), updatedAtMs: nowMs });

/**
 * One transaction for each guest: the messages, their case, and one row for each message in the centre's record.
 * botOpen = the bot looks at them now; otherwise the rows say from the start that a person answers.
 * @returns {Promise<Array<{ caseId: string, messageId: string }>>} the last new message of each guest
 */
export async function storeInstagramMessages({ db, messages, config, botOpen, now }) {
  const runs = [];
  for (const guest of new Set(messages.map(message => message.sender))) {
    const run = await db.runTransaction(async tx => {
      const nowMs = now();
      const items = messages.filter(message => message.sender === guest).map(message => prepareExternalInboxMessage(message, { nowMs, retentionDays: config.retentionDays }))
        .sort((a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.docId < b.docId ? -1 : 1));
      const fresh = [];
      for (const item of items) {
        const known = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(item.docId));
        // Taken back by the guest: a copy that Meta delivers again, or late, does not bring it back.
        if (!known.exists && !(await tx.get(goneRef(db, item.docId))).exists) fresh.push(item);
      }
      if (!fresh.length) return null;
      const { caseId } = fresh[0].data;
      const caseRef = db.collection(INBOX_CASES_COLLECTION).doc(caseId);
      const former = await tx.get(caseRef);
      const { talk } = await readTalk(tx, db, caseId);
      let next = former.exists ? former.data() : null;
      const ids = fresh.map(item => item.docId);
      const before = next?.status === 'closed' ? { record: next, ids: [] } : talk.before && talk.before.revision === next?.revision ? talk.before : null;
      for (const { docId, data } of fresh) {
        next = nextInboxCaseOnMessage(next, data, nowMs);
        tx.set(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(docId), data);
        tx.set(db.collection(AUTO_REPLIES).doc(docId), { schemaVersion: 1, channel: 'instagram', sessionId: caseId, caseId, sessionStartedAtMs: data.sourceAtMs, sourceAtMs: data.sourceAtMs,
          createdAtMs: nowMs, updatedAtMs: nowMs, status: botOpen ? 'waiting' : 'handed', answeredBy: '', text: '', textKo: '', language: '', entries: [],
          reason: botOpen ? '' : 'OFF', needsStaff: true, pause: false, gap: false,
          // Our person's answer can arrive before the question that it answers.
          ...(talk.staffAtMs >= data.sourceAtMs ? { staffAtMs: talk.staffAtMs } : {}) });
      }
      tx.set(caseRef, next);
      writeTalk(tx, db, caseId, { ...talk, handedAtMs: botOpen ? talk.handedAtMs : nowMs, recent: [...talk.recent, ...ids],
        before: before && before.ids.length + ids.length <= RECENT ? { record: before.record, ids: [...before.ids, ...ids], revision: next.revision } : null }, nowMs);
      tx.set(db.collection(EXTERNAL_INBOX_STATE_COLLECTION).doc('instagram'), { status: 'connected', accountId: config.accountId, captureStartAtMs: config.captureStartAtMs,
        retentionDays: config.retentionDays, lastAttemptAtMs: nowMs, lastSuccessAtMs: nowMs, lastReceivedAtMs: nowMs, lastErrorCode: '' }, { merge: true });
      return { caseId, messageId: ids.at(-1) };
    });
    if (run) runs.push(run);
  }
  return runs;
}

/** The bot keeps out from this moment on, and the questions before it count as answered. */
export function markStaffAnswer(tx, { talk, rows }, atMs) {
  for (const row of rows) {
    if (row.data.sourceAtMs <= atMs && !(row.data.staffAtMs >= row.data.sourceAtMs)) tx.set(row.ref, { staffAtMs: atMs }, { merge: true });
  }
  return { ...talk, staffAtMs: Math.max(atMs, talk.staffAtMs) };
}

/**
 * A send whose result nobody knows, and the echoes that came since. The one with the same words is the bot's, and the others are a person's.
 * Until that one comes nobody can say whose the echoes of these two minutes are, but at most one of them is the bot's. So a person has surely answered
 * up to the last but one of them, and not surely up to the last: what the guest wrote in between still counts as waiting (at worst the operator is told
 * once more). The talk keeps them, and the bot keeps out for 24 hours from the last of them on (readConversation).
 */
export function settleUnknownSend(tx, read, echoes) {
  const { send } = read.talk;
  const own = echoes.find(echo => echo.same);
  const open = own ? [] : echoes.filter(echo => echo.atMs >= send.atMs - 1000 && echo.atMs <= send.atMs + ECHO_SOON_MS).sort((a, b) => a.atMs - b.atMs);
  const persons = echoes.filter(echo => echo !== own && echo !== open.at(-1)).map(echo => echo.atMs);
  const talk = persons.length ? markStaffAnswer(tx, read, Math.max(...persons)) : read.talk;
  if (!own) return { ...talk, send: { ...send, unknown: true, echoes: open.slice(-10) } };
  return { ...talk, send: null, handedAtMs: Math.max(talk.handedAtMs, send.atMs), botMids: [...talk.botMids, own.mid] };
}

/** An answer that a person wrote in the Instagram app (or that Instagram's own quick replies sent). Our bot's own messages come back too: they are told apart by their ids. */
export async function noteStaffAnswers({ db, echoes, config, now }) {
  for (const { guest, mid, text, atMs } of echoes) {
    const caseId = inboxCaseId({ channel: 'instagram', accountId: config.accountId, providerThreadId: guest });
    await db.runTransaction(async tx => {
      const read = await readTalk(tx, db, caseId);
      const { talk } = read;
      const { send } = talk;
      const held = send?.echoes || [];
      if (talk.botMids.includes(mid) || held.some(echo => echo.mid === mid)) return;
      const nowMs = now();
      // Written before the send = not the bot's, also when a person used the same words.
      const echo = { mid, atMs, same: !!send && send.hash === wordsHash(text) && atMs >= send.atMs - 1000 && atMs <= send.atMs + INSTAGRAM_WINDOW_MS };
      // The echo can be faster than the answer that gives the bot the id, and Instagram can change the words. Until the result is written nobody can say
      // whose words these are, whatever they say: the run settles it.
      const running = send && !send.unknown && nowMs - send.atMs < INSTAGRAM_SENDING_MS;
      writeTalk(tx, db, caseId, running ? { ...talk, send: { ...send, echoes: [...held, echo].slice(-10) } }
        : send ? settleUnknownSend(tx, read, [...held, echo]) : markStaffAnswer(tx, read, atMs), nowMs);
    });
  }
}

/**
 * The guest took a message back: our copy, its translation and the bot's answer to it go as well, also when that answer was for several messages.
 * An operator who protected the conversation as evidence keeps it: a person decides about it, and the bot does not answer it.
 */
export async function forgetDeletedMessages({ db, deleted, config, now }) {
  for (const { guest, mid } of deleted) {
    const id = docIdOf(config.accountId, mid);
    const caseId = inboxCaseId({ channel: 'instagram', accountId: config.accountId, providerThreadId: guest });
    await db.runTransaction(async tx => {
      const nowMs = now();
      const [message, own, inboxCase] = await Promise.all([[EXTERNAL_INBOX_MESSAGES_COLLECTION, id], [AUTO_REPLIES, id], [INBOX_CASES_COLLECTION, caseId]]
        .map(([name, key]) => tx.get(db.collection(name).doc(key))));
      if (message.exists && (message.data().channel !== 'instagram' || message.data().sender !== guest)) return;
      const { talk } = await readTalk(tx, db, caseId);
      // The answer stands with the last message of its group, however long ago that was.
      const group = own.exists && own.data().answeredBy !== id ? own.data().answeredBy : '';
      const answer = group ? await tx.get(db.collection(AUTO_REPLIES).doc(group)) : null;
      tx.set(goneRef(db, id), { schemaVersion: 1, updatedAtMs: nowMs });
      if (!message.exists) return;
      const record = inboxCase.exists ? inboxCase.data() : null;
      if (record?.status === 'protected') { if (own.exists) tx.set(own.ref, { takenBackAtMs: nowMs }, { merge: true }); return; }
      for (const name of [EXTERNAL_INBOX_MESSAGES_COLLECTION, AUTO_REPLIES, INBOX_TRANSLATIONS]) tx.delete(db.collection(name).doc(id));
      if (answer?.exists && answer.data().caseId === caseId) tx.set(answer.ref, { text: '', textKo: '', entries: [] }, { merge: true });
      // The messages that opened a closed case again are all gone, and nobody has touched the case since: its old day of deletion counts again.
      const before = talk.before?.revision === record?.revision && talk.before?.ids.includes(id) ? { ...talk.before, ids: talk.before.ids.filter(key => key !== id) } : talk.before;
      const back = before && before !== talk.before && !before.ids.length ? { ...before.record, revision: record.revision + 1 } : null;
      if (back && validInboxCase(back, caseId)) tx.set(inboxCase.ref, back);
      writeTalk(tx, db, caseId, { ...talk, recent: talk.recent.filter(key => key !== id), before: back ? null : before }, nowMs);
    });
  }
}

/**
 * One answer is one message. An answer in several messages could go on after a person had answered in the app, and could stop half way:
 * whatever does not fit is a person's to answer (one manual answer fits, but for a few in Japanese).
 */
export const fitsInstagram = text => !!text.trim() && Buffer.byteLength(text, 'utf8') <= INSTAGRAM_MAX_BYTES;

/** sendOnce's shape, with the id that Instagram gave the message. */
export function createInstagramSender({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  return async ({ envelope, text, signal } = {}) => {
    const config = readInstagramInboxConfig(env, now());
    if (!config.sendReady || typeof text !== 'string' || !fitsInstagram(text) || signal?.aborted || !accountOrSender(envelope?.recipient) || envelope.accountId !== config.accountId) return { status: 'failed_pre_send' };
    try {
      const response = await fetchImpl(`https://graph.instagram.com/${GRAPH_VERSION}/${config.accountId}/messages`, { method: 'POST',
        headers: { Authorization: `Bearer ${setting(env, 'ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: envelope.recipient }, message: { text } }),
        signal, redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      const data = await response.json().catch(() => null);
      if (response.ok && messageKey(data?.message_id)) return { status: 'provider_accepted', messageId: data.message_id };
      // Meta's error text can quote the guest: the HTTP status only.
      console.warn(`[IG_REPLY] provider refused http=${response.status}`);
      // A 4xx with Meta's own error in it is a plain no: nothing went out. Anything else may have.
      return { status: response.status >= 400 && response.status < 500 && Number.isInteger(data?.error?.code) ? 'failed_pre_send' : 'outcome_unknown' };
    } catch { return { status: 'outcome_unknown' }; }
  };
}
