/**
 * 인스타그램 쪽지(DM) 받기와 보내기 (운영자 2026-12-26). 무엇을 답할지는 여기에 없다: instagram-auto-reply.js 와 중앙(auto-reply-center.js)이 정한다.
 *
 * 공식 문서(2026-12-26 읽음): developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api,
 * docs/instagram-platform/webhooks. 손님이 먼저 쓴 뒤 24시간 안에만 답할 수 있고, 한 글은 UTF-8 1,000바이트까지다.
 * 받은 글에는 손님의 이름이 없다: 우리 계정에서만 통하는 번호(IGSID)뿐이다. 이름을 따로 묻지 않는다.
 *
 * 저장하는 것: 우리에게 온 글과 종류. 우리가 보낸 글의 메아리(is_echo)는 저장하지 않고 "사람이 답했다"는 시각만 남긴다. 손님이 지운 글은 우리 사본도 지운다.
 */
import { createHash } from 'node:crypto';
import { AUTO_REPLIES } from './auto-reply-center.js';
import { INBOX_CASES_COLLECTION, INBOX_CLOSED_RETENTION_DAYS, inboxCaseId, nextInboxCaseOnMessage } from './external-inbox-retention.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION, EXTERNAL_INBOX_STATE_COLLECTION, prepareExternalInboxMessage } from './external-inbox-store.js';
import { INBOX_TRANSLATIONS } from './whatsapp-message-korean.js';

const PREFIX = 'INSTAGRAM_INBOX_';
const GRAPH_VERSION = 'v26.0';
const DAY_MS = 86_400_000;
const MAX_EVENTS = 200;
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
    if (from === config.accountId) { if (message.is_echo === true) found.echoes.push({ guest: to, text, atMs: Math.min(at, nowMs) }); continue; }
    if (to !== config.accountId || message.is_echo) continue;
    if (message.is_deleted === true) { found.deleted.push({ guest: from, mid: message.mid }); continue; }
    if (seen.has(message.mid) || at < config.captureStartAtMs || at > nowMs || at + Math.min(config.retentionDays, INBOX_CLOSED_RETENTION_DAYS) * DAY_MS <= nowMs) continue;
    seen.add(message.mid);
    const attachment = Array.isArray(message.attachments) ? message.attachments[0]?.type : '';
    const kind = text.trim() && !attachment && !message.reply_to?.story ? 'text' : ['image', 'video', 'audio', 'file'].includes(attachment) ? attachment : message.reply_to?.story ? 'story_reply' : 'unknown';
    found.messages.push({ channel: 'instagram', accountId: config.accountId, providerMessageId: message.mid, providerThreadId: from, sender: from, subject: '', text, kind, sourceAtMs: at, truncated: false });
  }
  return found;
}

const rowsOf = async (tx, db, caseId, sinceMs) => (await tx.get(db.collection(AUTO_REPLIES).where('sessionId', '==', caseId).limit(200))).docs
  .filter(doc => doc.data().channel === 'instagram' && doc.data().sourceAtMs >= sinceMs);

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
      const items = messages.filter(message => message.sender === guest).sort((a, b) => a.sourceAtMs - b.sourceAtMs)
        .map(message => prepareExternalInboxMessage(message, { nowMs, retentionDays: config.retentionDays }));
      const refs = items.map(item => db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(item.docId));
      const fresh = [];
      for (const [index, ref] of refs.entries()) if (!(await tx.get(ref)).exists) fresh.push(items[index]);
      if (!fresh.length) return null;
      const { caseId } = fresh[0].data;
      const caseRef = db.collection(INBOX_CASES_COLLECTION).doc(caseId);
      const former = await tx.get(caseRef);
      let next = former.exists ? former.data() : null;
      for (const { docId, data } of fresh) {
        next = nextInboxCaseOnMessage(next, data, nowMs);
        tx.set(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(docId), data);
        tx.set(db.collection(AUTO_REPLIES).doc(docId), { schemaVersion: 1, channel: 'instagram', sessionId: caseId, caseId, sessionStartedAtMs: data.sourceAtMs, sourceAtMs: data.sourceAtMs,
          createdAtMs: nowMs, updatedAtMs: nowMs, status: botOpen ? 'waiting' : 'handed', answeredBy: '', text: '', textKo: '', language: '', entries: [],
          reason: botOpen ? '' : 'OFF', needsStaff: true, pause: false, gap: false });
      }
      tx.set(caseRef, next);
      tx.set(db.collection(EXTERNAL_INBOX_STATE_COLLECTION).doc('instagram'), { status: 'connected', accountId: config.accountId, captureStartAtMs: config.captureStartAtMs,
        retentionDays: config.retentionDays, lastAttemptAtMs: nowMs, lastSuccessAtMs: nowMs, lastReceivedAtMs: nowMs, lastErrorCode: '' }, { merge: true });
      return { caseId, messageId: fresh.at(-1).docId };
    });
    if (run) runs.push(run);
  }
  return runs;
}

/** An answer that a person wrote in the Instagram app (or that Instagram's own quick replies sent): the bot keeps out, and the question counts as answered. */
export async function noteStaffAnswers({ db, echoes, config, now }) {
  for (const { guest, text, atMs } of echoes) {
    const caseId = inboxCaseId({ channel: 'instagram', accountId: config.accountId, providerThreadId: guest });
    await db.runTransaction(async tx => {
      const rows = await rowsOf(tx, db, caseId, now() - INSTAGRAM_WINDOW_MS);
      // Our own reply comes back too. Its words are in the row that sent it, before it was sent.
      if (text.trim() && rows.some(row => (row.data().text || '').includes(text.trim()))) return;
      for (const row of rows) tx.set(row.ref, { staffAtMs: Math.max(atMs, row.data().staffAtMs || 0) }, { merge: true });
    });
  }
}

/** The guest took a message back: our copy, its translation and the bot's answer to it go as well. */
export async function forgetDeletedMessages({ db, deleted, config }) {
  for (const { guest, mid } of deleted) {
    const id = docIdOf(config.accountId, mid);
    await db.runTransaction(async tx => {
      const ref = db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(id);
      const row = await tx.get(ref);
      if (!row.exists || row.data().channel !== 'instagram' || row.data().sender !== guest) return;
      for (const name of [EXTERNAL_INBOX_MESSAGES_COLLECTION, AUTO_REPLIES, INBOX_TRANSLATIONS]) tx.delete(db.collection(name).doc(id));
    });
  }
}

/** Whole paragraphs, then whole sentences, in as few messages as the 1,000 bytes allow. null = one sentence alone is too long. */
export function splitForInstagram(text, limit = INSTAGRAM_MAX_BYTES) {
  const bytes = value => Buffer.byteLength(value, 'utf8');
  const parts = text.split(/\n{2,}/).flatMap(paragraph => (bytes(paragraph) <= limit ? [{ text: paragraph, join: '\n\n' }]
    : (paragraph.match(/[^.!?。！？\n]+(?:[.!?。！？]+["'”’)）]*\s*|\n+|$)/g) || []).map((sentence, index) => ({ text: sentence.trim(), join: index ? ' ' : '\n\n' })))).filter(part => part.text);
  const messages = [];
  for (const part of parts) {
    if (bytes(part.text) > limit) return null;
    const joined = messages.length ? `${messages.at(-1)}${part.join}${part.text}` : '';
    if (joined && bytes(joined) <= limit) messages[messages.length - 1] = joined; else messages.push(part.text);
  }
  return messages;
}

/** sendOnce's shape. The parts go one after another; when a later one fails the guest has half an answer, so the result is "not known" and a person looks. */
export function createInstagramSender({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  return async ({ envelope, text, signal } = {}) => {
    const config = readInstagramInboxConfig(env, now());
    const parts = typeof text === 'string' ? splitForInstagram(text) : null;
    if (!config.sendReady || !parts?.length || signal?.aborted || !accountOrSender(envelope?.recipient) || envelope.accountId !== config.accountId) return { status: 'failed_pre_send' };
    try {
      for (const part of parts) {
        const response = await fetchImpl(`https://graph.instagram.com/${GRAPH_VERSION}/${config.accountId}/messages`, { method: 'POST',
          headers: { Authorization: `Bearer ${setting(env, 'ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: { id: envelope.recipient }, message: { text: part } }),
          signal, redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
        const data = response.ok ? await response.json() : null;
        if (!messageKey(data?.message_id)) {
          // Meta's error text can quote the guest: the HTTP status only.
          console.warn(`[IG_REPLY] provider refused http=${response.status}`);
          return { status: 'outcome_unknown' };
        }
      }
      return { status: 'provider_accepted' };
    } catch { return { status: 'outcome_unknown' }; }
  };
}
