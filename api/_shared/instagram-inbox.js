/**
 * 인스타그램 쪽지(DM) 받기와 보내기 (운영자 2026-12-26). 무엇을 답할지는 여기에 없다: instagram-auto-reply.js 와 중앙(auto-reply-center.js)이 정한다.
 *
 * 공식 문서(2026-12-26 읽음): developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api,
 * docs/instagram-platform/webhooks. 손님이 먼저 쓴 뒤 24시간 안에만 답할 수 있고, 한 글은 UTF-8 1,000바이트까지다.
 * 받은 글에는 손님의 이름이 없다: 우리 계정에서만 통하는 번호(IGSID)뿐이다. 이름을 따로 묻지 않는다.
 *
 * 저장하는 것: 우리에게 온 글과 종류. 우리가 보낸 글의 메아리(is_echo)는 저장하지 않고 "사람이 답했다"는 시각만 남긴다. 손님이 지운 글은 우리 사본도 지운다.
 * instagram_talks: 손님 글이 없는 짧은 기록이다. {상담 번호} = 마지막으로 사람이 답한 때와 사람에게 넘긴 때, 최근 글의 문서 번호.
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

const setting = (env, key) => (typeof env[PREFIX + key] === 'string' ? env[PREFIX + key] : '');
const secret = value => value.length >= 8 && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value);
const accountOrSender = value => typeof value === 'string' && /^\d{5,64}$/.test(value);
const messageKey = value => typeof value === 'string' && /^[\x21-\x7e]{1,512}$/.test(value);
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
    if (from === config.accountId) { if (message.is_echo === true) found.echoes.push({ guest: to, mid: message.mid, text, atMs: Math.min(at, nowMs) }); continue; }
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
  const talk = { schemaVersion: 1, staffAtMs: 0, handedAtMs: 0, recent: [], before: null, ...(snapshot.exists ? snapshot.data() : {}) };
  const docs = await Promise.all(talk.recent.map(id => tx.get(db.collection(AUTO_REPLIES).doc(id))));
  const rows = docs.filter(doc => doc.exists).map(doc => ({ id: doc.id, ref: doc.ref, data: doc.data() }))
    .sort((a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.id < b.id ? -1 : 1));
  return { talk, rows };
}
export const writeTalk = (tx, db, caseId, talk, nowMs) => tx.set(talkRef(db, caseId), { ...talk, recent: talk.recent.slice(-RECENT), updatedAtMs: nowMs });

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

/** An answer that a person wrote in the Instagram app (or that Instagram's own quick replies sent). Our bot's own messages come back too: they are told apart by their ids. */
export async function noteStaffAnswers({ db, echoes, config, now }) {
  for (const { guest, mid, text, atMs } of echoes) {
    const caseId = inboxCaseId({ channel: 'instagram', accountId: config.accountId, providerThreadId: guest });
    await db.runTransaction(async tx => {
      const read = await readTalk(tx, db, caseId);
      if (read.rows.some(row => row.data.sentMids?.includes(mid))) return;
      // The echo can be faster than the answer that gives the bot the id. Until that is written nobody can say whose words these are: the run settles it (settleSend).
      const sending = read.rows.find(row => row.data.status === 'sending' && row.data.answeredBy === row.id
        && (row.data.textGone || splitForInstagram(row.data.text || '')?.includes(text.trim())));
      if (sending) { tx.set(sending.ref, { echoes: [...(sending.data.echoes || []), { mid, atMs }].slice(-10) }, { merge: true }); return; }
      writeTalk(tx, db, caseId, markStaffAnswer(tx, read, atMs), now());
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
      const { talk, rows } = await readTalk(tx, db, caseId);
      tx.set(goneRef(db, id), { schemaVersion: 1, updatedAtMs: nowMs });
      if (!message.exists) return;
      const record = inboxCase.exists ? inboxCase.data() : null;
      if (record?.status === 'protected') { if (own.exists) tx.set(own.ref, { takenBackAtMs: nowMs }, { merge: true }); return; }
      for (const name of [EXTERNAL_INBOX_MESSAGES_COLLECTION, AUTO_REPLIES, INBOX_TRANSLATIONS]) tx.delete(db.collection(name).doc(id));
      const group = own.exists ? own.data().answeredBy : '';
      for (const row of rows) if (group && row.id !== id && row.data.answeredBy === group) tx.set(row.ref, { text: '', textKo: '', entries: [], textGone: true }, { merge: true });
      // The messages that opened a closed case again are all gone, and nobody has touched the case since: its old day of deletion counts again.
      const before = talk.before?.revision === record?.revision && talk.before?.ids.includes(id) ? { ...talk.before, ids: talk.before.ids.filter(key => key !== id) } : talk.before;
      const back = before && before !== talk.before && !before.ids.length ? { ...before.record, revision: record.revision + 1 } : null;
      if (back && validInboxCase(back, caseId)) tx.set(inboxCase.ref, back);
      writeTalk(tx, db, caseId, { ...talk, recent: talk.recent.filter(key => key !== id), before: back ? null : before }, nowMs);
    });
  }
}

/** Whole paragraphs, then whole sentences, in as few messages as the 1,000 bytes allow. null = one sentence alone is too long. */
export function splitForInstagram(text, limit = INSTAGRAM_MAX_BYTES) {
  const fits = value => Buffer.byteLength(value.trim(), 'utf8') <= limit;
  // A point inside a number or an address ends no sentence. Every piece keeps the space after it, so joined pieces read as they were written.
  const parts = text.split(/\n{2,}/).flatMap(paragraph => (fits(paragraph) ? [paragraph] : paragraph.match(/[\s\S]+?(?:[.!?]+["'”’)）]*(?=\s|$)|[。！？]+["'”’)）」』]*|\n|$)\s*/g) || [])
    .map((piece, index) => ({ text: piece, join: index ? '' : '\n\n' }))).filter(part => part.text.trim());
  const messages = [];
  for (const part of parts) {
    if (!fits(part.text)) return null;
    const joined = messages.length ? `${messages.at(-1)}${part.join}${part.text}` : '';
    if (joined && fits(joined)) messages[messages.length - 1] = joined; else messages.push(part.text);
  }
  return messages.map(message => message.trim());
}

/**
 * sendOnce's shape, with the ids that Instagram gave the parts. They go one after another; when a later one fails, or must not go any more (goOn),
 * the guest has half an answer, so the result is "not known" and a person looks.
 */
export function createInstagramSender({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  return async ({ envelope, text, signal, goOn = async () => true } = {}) => {
    const config = readInstagramInboxConfig(env, now());
    const parts = typeof text === 'string' ? splitForInstagram(text) : null;
    if (!config.sendReady || !parts?.length || signal?.aborted || !accountOrSender(envelope?.recipient) || envelope.accountId !== config.accountId) return { status: 'failed_pre_send' };
    const messageIds = [];
    try {
      for (const part of parts) {
        if (messageIds.length && !await goOn()) return { status: 'outcome_unknown', messageIds };
        const response = await fetchImpl(`https://graph.instagram.com/${GRAPH_VERSION}/${config.accountId}/messages`, { method: 'POST',
          headers: { Authorization: `Bearer ${setting(env, 'ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: { id: envelope.recipient }, message: { text: part } }),
          signal, redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
        const data = response.ok ? await response.json() : null;
        if (!messageKey(data?.message_id)) {
          // Meta's error text can quote the guest: the HTTP status only.
          console.warn(`[IG_REPLY] provider refused http=${response.status}`);
          return { status: 'outcome_unknown', messageIds };
        }
        messageIds.push(data.message_id);
      }
      return { status: 'provider_accepted', messageIds };
    } catch { return { status: 'outcome_unknown', messageIds }; }
  };
}
