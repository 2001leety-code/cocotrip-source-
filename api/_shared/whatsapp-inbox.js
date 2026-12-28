import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { START_FRESHNESS_MS, WHATSAPP_PRIVACY_MODE, isWhatsAppUserId, supportCommand, validSupportMessageId, validSupportSender } from './whatsapp-support-sessions.js';
import { readStartButton } from './whatsapp-start-button.js';
import { INBOX_CLOSED_RETENTION_DAYS } from './external-inbox-retention.js';

export const WHATSAPP_INBOX_BODY_LIMIT = 4_194_304;
export const WHATSAPP_INBOX_BODY_TIMEOUT_MS = 5000;
const MAX_BATCH_MESSAGES = 1000;
/**
 * Guests without a phone number are received from midnight in Korea on this day: the effective date of the privacy policy
 * revision that names the WhatsApp user ID (operator 2026-12-23). Written out, not taken from PRIVACY_EFFECTIVE_DATE, which
 * moves on with the next revision. WHATSAPP_INBOX_USERNAME_SENDERS=false turns it off.
 */
export const USERNAME_SENDERS_OPEN_DATE = '2026-12-27';
export const USERNAME_SENDERS_OPEN_MS = Date.parse(`${USERNAME_SENDERS_OPEN_DATE}T00:00:00+09:00`);
/**
 * The operator's own test before that day (operator 2026-12-25): a username-only message counts only when it begins with the
 * test word and a space. The word is 26 random characters and is not in this public repository, only its hash. Ends by itself
 * on the open date; delete this block after it.
 */
const TEST_WORD_SHA256 = 'c2bab41a71dd06f4270fcf2c0532ed69ce3e071cf59f393218699d05f81998cd';
const ENV_PREFIX = 'WHATSAPP_INBOX_';
const TYPES = new Set(['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts', 'interactive', 'button', 'reaction', 'unknown', 'unsupported', 'order', 'system']);

function configuredString(env, suffix) {
  const value = env[ENV_PREFIX + suffix];
  return typeof value === 'string' ? value : '';
}

function usernameGate(switchedOn, nowMs) {
  return { usernameSenders: switchedOn && nowMs >= USERNAME_SENDERS_OPEN_MS, usernameTest: switchedOn && nowMs < USERNAME_SENDERS_OPEN_MS };
}

/**
 * Who may test and where the word may go are kept apart. Returns null when the word is nowhere in the text, the text after it
 * when the message is exactly "<word> <text>", and '' for every other form (twice, glued, lower case, nothing after it): the
 * caller stores nothing then, whoever sent it and whenever, so the word itself never reaches storage or a log.
 */
export function textAfterTestWord(text, wordSha256 = TEST_WORD_SHA256) {
  const places = [];
  for (const run of (typeof text === 'string' ? text : '').matchAll(/[A-Za-z0-9]{26,}/g)) {
    for (let at = 0; at + 26 <= run[0].length; at += 1) {
      const part = run[0].slice(at, at + 26).toUpperCase();
      if (createHash('sha256').update(part).digest('hex') === wordSha256) places.push(run.index + at);
    }
  }
  if (!places.length) return null;
  const exact = places.length === 1 && places[0] === 0 && /^[A-Z0-9]{26} (\S[\s\S]*)$/.exec(text);
  return exact ? exact[1] : '';
}

function isoTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isSafeInteger(ms) || ms <= 0) return null;
  const normalized = value.includes('.') ? value : value.replace('Z', '.000Z');
  return new Date(ms).toISOString() === normalized ? ms : null;
}

function secretConfigured(value) {
  return Boolean(typeof value === 'string' && value && value === value.trim() && value.length <= 4096
    && !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127));
}

/** Bootstrap GET challenge only; never authorizes message receipt or database access. */
export function readWhatsAppInboxVerificationConfig(env = process.env) {
  const productionOnly = env.VERCEL_ENV !== undefined && env.VERCEL_ENV !== 'production';
  const enabled = !productionOnly && configuredString(env, 'VERIFICATION_ENABLED') === 'true';
  return { enabled, ready: enabled && secretConfigured(configuredString(env, 'VERIFY_TOKEN')) };
}

/** Safe for admin summaries: no secret or verification-token values are returned. */
export function readWhatsAppInboxConfig(env = process.env, nowMs = Date.now()) {
  const productionOnly = env.VERCEL_ENV !== undefined && env.VERCEL_ENV !== 'production';
  const enabled = !productionOnly && configuredString(env, 'ENABLED') === 'true';
  const base = { enabled, ready: false, status: 'disabled', reason: productionOnly ? 'PRODUCTION_ONLY' : 'DISABLED', accountId: '', captureStartAtMs: null, retentionDays: null, missing: [] };
  if (!enabled) return base;
  const missing = [];
  if (configuredString(env, 'PRIVACY_MODE') !== WHATSAPP_PRIVACY_MODE) missing.push(ENV_PREFIX + 'PRIVACY_MODE');
  for (const key of ['WABA_ID', 'PHONE_NUMBER_ID']) {
    if (!/^\d{1,64}$/.test(configuredString(env, key))) missing.push(ENV_PREFIX + key);
  }
  for (const key of ['APP_SECRET', 'VERIFY_TOKEN']) {
    if (!secretConfigured(configuredString(env, key))) missing.push(ENV_PREFIX + key);
  }
  const captureStartAtMs = isoTime(configuredString(env, 'CAPTURE_START_AT'));
  if (!captureStartAtMs || !Number.isSafeInteger(nowMs) || captureStartAtMs > nowMs) missing.push(ENV_PREFIX + 'CAPTURE_START_AT');
  const retentionRaw = configuredString(env, 'RETENTION_DAYS');
  const retentionDays = /^[1-9]\d?$/.test(retentionRaw) ? Number(retentionRaw) : null;
  if (!retentionDays || retentionDays > 90) missing.push(ENV_PREFIX + 'RETENTION_DAYS');
  return {
    enabled, ready: missing.length === 0,
    status: missing.length ? 'not_configured' : 'ready',
    reason: missing.length ? 'MISSING_OR_INVALID_CONFIG' : 'READY',
    accountId: /^\d{1,64}$/.test(configuredString(env, 'PHONE_NUMBER_ID')) ? configuredString(env, 'PHONE_NUMBER_ID') : '',
    captureStartAtMs, retentionDays, missing, privacyMode: WHATSAPP_PRIVACY_MODE,
    ...usernameGate(configuredString(env, 'USERNAME_SENDERS').trim().toLowerCase() !== 'false', nowMs),
  };
}

export function verifyWhatsAppInboxSignature(rawBody, signature, appSecret) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string' || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)
    || !secretConfigured(appSecret)) return false;
  const actual = Buffer.from(signature.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return timingSafeEqual(actual, expected);
}

export function verifyWhatsAppInboxChallenge(url, verifyToken) {
  const parameters = new URL(url).searchParams;
  if (['hub.mode', 'hub.verify_token', 'hub.challenge'].some(key => parameters.getAll(key).length !== 1)) return null;
  const token = parameters.get('hub.verify_token') || '';
  const challenge = parameters.get('hub.challenge') || '';
  if (parameters.get('hub.mode') !== 'subscribe' || !secretConfigured(verifyToken)
    || token.length > 4096 || !/^\d{1,256}$/.test(challenge)) return null;
  const supplied = createHash('sha256').update(token).digest();
  const expected = createHash('sha256').update(verifyToken).digest();
  return timingSafeEqual(supplied, expected) ? challenge : null;
}

function inputError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

/** Read the original Web Request bytes. Parsed request.body is deliberately not supported. */
export async function readWhatsAppInboxRawBody(request, { timeoutMs = WHATSAPP_INBOX_BODY_TIMEOUT_MS, maxBytes = WHATSAPP_INBOX_BODY_LIMIT } = {}) {
  const contentLength = request.headers.get('content-length');
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > maxBytes)) throw inputError('BODY_TOO_LARGE');
  if (!request.body || typeof request.body.getReader !== 'function' || request.bodyUsed) throw inputError('RAW_BODY_UNAVAILABLE');
  const reader = request.body.getReader();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(inputError('BODY_TIMEOUT'));
      void reader.cancel().catch(() => {});
    }, timeoutMs);
  });
  try {
    const chunks = [];
    let length = 0;
    while (true) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) break;
      if (!(value instanceof Uint8Array)) throw inputError('RAW_BODY_UNAVAILABLE');
      length += value.byteLength;
      if (length > maxBytes) throw inputError('BODY_TOO_LARGE');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, length);
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

/** After signature verification only. Candidates are NOT authorized/prepared records yet. */
export function extractWhatsAppInboxMessages(payload, { config, wabaId, nowMs, testWordSha256 }) {
  if (!config.ready) throw inputError('CONFIG_NOT_READY');
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) throw inputError('PAYLOAD_INVALID');
  const messages = [];
  const seen = new Set();
  let ignored = 0;
  let inspected = 0;
  let nonPhoneSender = 0;
  let testWordRefused = 0;
  for (const entry of payload.entry) {
    if (!entry || entry.id !== wabaId || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change && change.value;
      if (change.field !== 'messages' || !value || value.messaging_product !== 'whatsapp'
        || !value.metadata || value.metadata.phone_number_id !== config.accountId || !Array.isArray(value.messages)) continue;
      if (value.history || value.smb_message_echoes || value.smb_app_state_sync) continue;
      for (const incoming of value.messages) {
        inspected += 1;
        if (inspected > MAX_BATCH_MESSAGES) throw inputError('BATCH_TOO_LARGE');
        // The phone number stays the key whenever Meta sends one. Username-only guests are keyed by their user ID once
        // that is switched on; until then they are dropped and counted so the operator hears of it. Never log text or ids.
        const tapped = readStartButton(incoming);
        const testText = incoming && incoming.type === 'text' ? textAfterTestWord(incoming.text?.body, testWordSha256) : null;
        if (testText !== null && (!testText || config.usernameTest !== true || incoming.from)) {
          ignored += 1;
          testWordRefused += 1;
          continue;
        }
        const sender = incoming && (!incoming.from && (config.usernameSenders === true || testText !== null) && isWhatsAppUserId(incoming.from_user_id)
          ? incoming.from_user_id : isWhatsAppUserId(incoming.from) ? '' : incoming.from);
        if (incoming && !validSupportSender(sender) && !['system', 'reaction'].includes(incoming.type)
          && !(incoming.echo || incoming.is_echo || incoming.history || incoming.is_history)) nonPhoneSender += 1;
        if (!incoming || typeof incoming.timestamp !== 'string' || !/^\d{1,16}$/.test(incoming.timestamp)
          || !validSupportSender(sender) || !validSupportMessageId(incoming.id)
          || incoming.echo || incoming.is_echo || incoming.history || incoming.is_history) { ignored += 1; continue; }
        const sourceAtMs = Number(incoming.timestamp) * 1000;
        if (!Number.isSafeInteger(sourceAtMs) || sourceAtMs < config.captureStartAtMs || sourceAtMs > nowMs
          || sourceAtMs + Math.min(config.retentionDays, INBOX_CLOSED_RETENTION_DAYS) * 86_400_000 <= nowMs) { ignored += 1; continue; }
        // The question that the guest wrote before the tap, brought back by our own button.
        const kind = tapped ? 'text' : TYPES.has(incoming.type) ? incoming.type : 'unknown';
        const text = tapped ? (textAfterTestWord(tapped.text, testWordSha256) === null ? tapped.text : '') : testText ?? (kind === 'text' && typeof incoming.text?.body === 'string' ? incoming.text.body : '');
        if (supportCommand(kind, text) === 'start' && nowMs - sourceAtMs > START_FRESHNESS_MS) { ignored += 1; continue; }
        const message = {
          channel: 'whatsapp', accountId: config.accountId,
          providerMessageId: incoming.id, providerThreadId: sender,
          sourceAtMs, sender, subject: '',
          text,
          kind, truncated: false,
          ...(tapped ? { start: true } : {}),
          // Same guest, other key: lets an earlier STOP target or exclusion under the user ID still count. Never stored.
          ...((config.usernameSenders === true || config.usernameTest === true) && sender !== incoming.from_user_id && isWhatsAppUserId(incoming.from_user_id)
            ? { aliasSender: incoming.from_user_id } : {}),
        };
        if (seen.has(incoming.id)) { ignored += 1; continue; }
        seen.add(incoming.id);
        messages.push(message);
      }
    }
  }
  if (nonPhoneSender) console.log(`[WA_INBOX] non_phone_sender=${nonPhoneSender}`);
  if (testWordRefused) console.log(`[WA_INBOX] test_word_refused=${testWordRefused}`);
  return { messages, ignored, nonPhoneSender };
}
