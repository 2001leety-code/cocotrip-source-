import { createHash } from 'node:crypto';

export const WHATSAPP_SESSIONS_COLLECTION = 'whatsapp_inbox_sessions';
// 2026-12-08 operator decision: dedicated support number, START opens 24 hours (was 2 hours).
export const SESSION_DURATION_MS = 86_400_000;
// Sessions started before that change keep their exact 2-hour deadline: never extended, never treated as corrupt.
const LEGACY_SESSION_DURATION_MS = 7_200_000;
export const START_FRESHNESS_MS = 120_000;
/**
 * From this day on (Korea time) a first message without the start message opens the consultation by itself (operator 2026-12-27 "세 가지 모두 추천대로").
 * It is the day on which the privacy policy that says so takes effect: change both together, never this one alone.
 * After STOP, and for whoever the operator closed or excluded, only the start message or the button opens it again. In such a consultation nobody has agreed
 * to words about health, a disability, a diet or a belief yet: they are not stored until the guest taps the button or sends the start message.
 */
export const PLAIN_START_DATE = '2027-01-04';
export const PLAIN_START_MS = Date.parse(`${PLAIN_START_DATE}T00:00:00+09:00`);
const PLAIN_START_ID = 'plain:';
/** The first reply of such a consultation tells what the support page would have told. */
export const startedPlain = session => String(session?.lastStartMessageId || '').startsWith(PLAIN_START_ID);
// A provider notice, an emoji or a type that nobody can read is no question.
const OPENS_NOTHING = new Set(['system', 'reaction', 'unknown']);
export const WHATSAPP_PRIVACY_MODE = 'explicit_sessions_v1';
const SESSION_KEYS = new Set(['policyVersion', 'accountId', 'sender', 'status', 'startedAtMs', 'expiresAtMs', 'updatedAtMs', 'closedAtMs', 'lastStartMessageId']);
const safeTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
export const validSupportAccount = value => typeof value === 'string' && /^\d{1,64}$/.test(value);
/** Meta's business-scoped user ID (BSUID), e.g. "KR.1349…": the only id of a guest who hides the phone number behind a username. */
export const isWhatsAppUserId = value => typeof value === 'string' && /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/.test(value);
export const validSupportSender = value => typeof value === 'string' && (/^[1-9]\d{0,19}$/.test(value) || isWhatsAppUserId(value));
export const validSupportMessageId = value => typeof value === 'string' && value.length > 0 && value.length <= 512
  && value === value.trim() && !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);

export function sessionDocId(accountId, sender) {
  if (!validSupportAccount(accountId) || !validSupportSender(sender)) throw new Error('SUPPORT_ID_INVALID');
  return createHash('sha256').update(JSON.stringify(['whatsapp-support.v1', accountId, sender])).digest('hex');
}

/** Pure strict schema check. Missing sender is allowed ONLY for an unknown STOP tombstone. */
export function validateSupportSession(data, { accountId, sender, sessionId } = {}) {
  if (!validSupportAccount(accountId) || !validSupportSender(sender)
    || sessionId !== sessionDocId(accountId, sender) || !data || typeof data !== 'object' || Array.isArray(data)
    || Object.keys(data).some(key => !SESSION_KEYS.has(key)) || data.policyVersion !== 1 || data.accountId !== accountId
    || !['active', 'closed', 'blocked'].includes(data.status)
    || !['startedAtMs', 'expiresAtMs', 'updatedAtMs', 'closedAtMs'].every(key => safeTime(data[key]))
    || data.updatedAtMs <= 0 || data.closedAtMs > data.updatedAtMs || data.startedAtMs > data.updatedAtMs) return null;
  const noStart = data.startedAtMs === 0 && data.expiresAtMs === 0 && data.lastStartMessageId === '';
  const priorStart = data.startedAtMs > 0
    && [SESSION_DURATION_MS, LEGACY_SESSION_DURATION_MS].includes(data.expiresAtMs - data.startedAtMs)
    && validSupportMessageId(data.lastStartMessageId);
  if (!noStart && !priorStart) return null;
  if (data.sender !== sender && !(data.sender === undefined && data.status === 'closed' && noStart)) return null;
  if (data.status === 'active' && (!priorStart || data.closedAtMs >= data.startedAtMs)) return null;
  if (data.status !== 'active' && data.closedAtMs <= 0) return null;
  return data;
}

/** Exact original text only: no trimming, case folding, control stripping, or AI classification. */
export function supportCommand(kind, text) {
  if (kind !== 'text') return 'message';
  if (text === 'COCOTRIP SUPPORT START') return 'start';
  if (text === 'COCOTRIP SUPPORT STOP' || text === 'STOP') return 'stop';
  return 'message';
}

/** A tap on our own start button (whatsapp-start-button.js) is a START as well. It can carry the guest's question. */
export const messageCommand = message => (message.start === true ? 'start' : supportCommand(message.kind, message.text));

/**
 * No reads/writes. A malformed existing session must be rejected by the caller, never reset.
 * plainStart = the bot is there to answer and to tell the guest what is stored; sensitive = the message names health, a disability, a diet or a belief.
 */
export function transitionSupportSession(current, message, { nowMs, plainStart = false, sensitive = false }) {
  const result = { session: current, changed: false, allowMessage: false };
  const { sourceAtMs, accountId, sender, providerMessageId } = message;
  if (!safeTime(nowMs) || !nowMs || !safeTime(sourceAtMs) || !sourceAtMs || sourceAtMs > nowMs
    || !validSupportAccount(accountId) || !validSupportSender(sender) || !validSupportMessageId(providerMessageId)) return result;
  if (current && (current.updatedAtMs > nowMs || !validateSupportSession(current, { accountId, sender, sessionId: sessionDocId(accountId, sender) }))) return result;
  const command = messageCommand(message);
  if (current && current.status === 'blocked') return result;
  if (command === 'stop') {
    // Receive-time barrier blocks delayed/duplicate STARTs, including STARTs ignored while active.
    if (current && (sourceAtMs <= current.closedAtMs || sourceAtMs < current.startedAtMs)) return result;
    const closed = current ? { ...current } : { policyVersion: 1, accountId,
      startedAtMs: 0, expiresAtMs: 0, lastStartMessageId: '' };
    return { session: { ...closed, status: 'closed', updatedAtMs: nowMs, closedAtMs: nowMs }, changed: true, allowMessage: false };
  }
  // Tapped while the chat is open already: only the question in the button counts.
  const open = Boolean(current && current.status === 'active' && sourceAtMs < current.expiresAtMs);
  const plain = plainStart && !sensitive && command === 'message' && !OPENS_NOTHING.has(message.kind) && sourceAtMs >= PLAIN_START_MS
    && (!current || (current.status === 'active' && sourceAtMs >= current.expiresAtMs));
  const carries = plain || (message.start === true && Boolean(message.text));
  const startId = plain ? `${PLAIN_START_ID}${providerMessageId}` : message.start === true ? `button:${providerMessageId}` : providerMessageId;
  if (open && command === 'start' && startedPlain(current) && sourceAtMs > current.startedAtMs && nowMs < current.expiresAtMs) {
    // The guest agrees now, in a chat that a plain message opened: from here on it is like any other. It ends when it would have ended.
    // updatedAtMs stays: a reply by our team is refused for every message older than it (whatsapp-reply-source.js), and the first question still waits for one.
    const session = { ...current, lastStartMessageId: startId };
    return validateSupportSession(session, { accountId, sender, sessionId: sessionDocId(accountId, sender) })
      ? { session, changed: true, agreed: true, allowMessage: Boolean(carries) } : result;
  }
  if (plain || (command === 'start' && !(open && carries))) {
    // The question itself opens the chat (in the button or on its own), so the chat starts one millisecond before it. See consentAtMs below.
    const startedAtMs = plain || message.start === true ? sourceAtMs - 1 : sourceAtMs;
    if (nowMs - sourceAtMs > START_FRESHNESS_MS || (current && (sourceAtMs <= current.closedAtMs
      || startId === current.lastStartMessageId || open))) return result;
    const session = { policyVersion: 1, accountId, sender, status: 'active', startedAtMs,
      expiresAtMs: startedAtMs + SESSION_DURATION_MS, updatedAtMs: nowMs,
      closedAtMs: current ? current.closedAtMs : 0, lastStartMessageId: startId };
    if (!validateSupportSession(session, { accountId, sender, sessionId: sessionDocId(accountId, sender) })) return result;
    return { session, changed: true, allowMessage: carries };
  }
  if (open && command === 'message' && sensitive && startedPlain(current)) return result;
  // Meta timestamps have second precision: equality cannot prove text followed consent.
  // A tap started the chat one millisecond early for the sake of its own question, so for every other message the second of the tap is still too early.
  const consentAtMs = current && !carries && current.lastStartMessageId.startsWith('button:') ? current.startedAtMs + 1 : current?.startedAtMs;
  result.allowMessage = Boolean(current && current.status === 'active' && sourceAtMs > consentAtMs
    && sourceAtMs < current.expiresAtMs && nowMs < current.expiresAtMs);
  return result;
}
