import {
  extractWhatsAppInboxMessages, readWhatsAppInboxConfig, readWhatsAppInboxRawBody, readWhatsAppInboxVerificationConfig,
  verifyWhatsAppInboxChallenge, verifyWhatsAppInboxSignature,
} from './_shared/whatsapp-inbox.js';
import { handToWaitUntil } from './_shared/after-response.js';
import { storeKoreanTranslation } from './_shared/whatsapp-message-korean.js';
import { buildAutoReplyAlert } from './_shared/auto-reply-center.js';
import { autoReplyConfigured, autoReplyOpen, queueAutoReplies, runAutoReply } from './_shared/whatsapp-auto-reply.js';
import { createWhatsAppGuideSender, createWhatsAppReplySender } from './_shared/whatsapp-reply-sender.js';
import { sendStartGuides } from './_shared/whatsapp-start-guide.js';
import { writeExternalInboxMessages } from './_shared/external-inbox-store.js';
import { replyIsLeft, sensitiveOf } from './_shared/whatsapp-plain-start.js';
import { PLAIN_START_MS, WHATSAPP_SESSIONS_COLLECTION, sessionDocId, supportCommand, validateSupportSession } from './_shared/whatsapp-support-sessions.js';

const ALERT_BUDGET_MS = 2000;
const ALERT_REPEAT_MS = 10 * 60_000;
const AUTO_REPLY_LLM_TIMEOUT_MS = 10_000;
const ADMIN_INBOX_URL = 'https://cocotripkr.com/admin/ai-center';
// ponytail: per-instance memory, so N warm instances may each alert once per sender window. Move to Firestore if that gets noisy.
const lastAlertAt = new Map();
let lastMissedAlertAt = 0;
let heldMissed = { unstarted: 0, nonPhoneSender: 0 };

function rememberAlert(key, nowMs) {
  lastAlertAt.delete(key);
  lastAlertAt.set(key, nowMs);
  while (lastAlertAt.size > 500) lastAlertAt.delete(lastAlertAt.keys().next().value);
}

function response(status, code, counts = {}) {
  return Response.json({ ok: status === 200, code, ...counts }, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function loadDatabase() {
  // Importing the existing SDK module initializes it: keep this after every ingress gate.
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  const db = initAdminDb('whatsapp-inbox');
  if (!db) throw new Error('INBOX_DATABASE_UNAVAILABLE');
  return db;
}

function kst(ms) {
  return `${new Date(ms).toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })} KST`;
}

/** Operator text = count + reply deadline + admin link. Never customer text, number or name (it is mirrored to Discord too). */
export function buildWhatsAppInboxAlert({ created, replyDeadlineMs }) {
  return [
    `WhatsApp 새 상담 글 ${created}건`,
    `답할 수 있는 마감: ${replyDeadlineMs > 0 ? kst(replyDeadlineMs) : '관리 화면에서 확인'}`,
    `관리 화면: ${ADMIN_INBOX_URL} (AI 센터 → 회사 메일 · WhatsApp)`,
  ].join('\n');
}

/** Counts and fixed sentences only. discord-safe-text.js lists the same labels and sentences: change both together. */
export function buildWhatsAppMissedAlert({ unstarted, nonPhoneSender }) {
  return [
    ...(unstarted ? [`WhatsApp 받지 못한 글 ${unstarted}건`, '상담 중이 아닐 때 왔거나 시작 글과 동시에 온 글입니다.'] : []),
    ...(nonPhoneSender ? [`WhatsApp 사용자 이름으로 온 글 ${nonPhoneSender}건`, '전화번호가 없어 받을 수 없는 글입니다.'] : []),
    '저장하지 않아서 내용을 볼 수 없고 답장할 수 없습니다.',
  ].join('\n');
}

/** At most one per 10 minutes per instance. Counts held back meanwhile go into the next alert; a failed alert gives its counts back. */
async function alertMissed({ missed, nowMs, notify }) {
  heldMissed.unstarted += missed.unstarted;
  heldMissed.nonPhoneSender += missed.nonPhoneSender;
  if (nowMs - lastMissedAlertAt < ALERT_REPEAT_MS) return;
  const sending = heldMissed;
  const previousAlertAt = lastMissedAlertAt;
  heldMissed = { unstarted: 0, nonPhoneSender: 0 };
  lastMissedAlertAt = nowMs;
  try {
    const receipt = await notify(buildWhatsAppMissedAlert(sending));
    if (receipt?.ok === false) throw new Error('MISSED_ALERT_FAILED');
  } catch (error) {
    heldMissed.unstarted += sending.unstarted;
    heldMissed.nonPhoneSender += sending.nonPhoneSender;
    lastMissedAlertAt = previousAlertAt;
    throw error;
  }
}

async function notifyOperatorDefault(text) {
  const { notifyOperator } = await import('./_shared/operator-alerts.js');
  return notifyOperator('whatsapp-inbox', text);
}

// Own daily ledger: a busy WhatsApp day never uses up the calls of the website chat, and the other way round.
async function createChatModel(config) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(config, { role: 'chat', stage: 'whatsapp-auto', apiKey: resolveLlmApiKey('chat'), timeoutMs: AUTO_REPLY_LLM_TIMEOUT_MS, ledger: 'whatsapp', noThinking: true });
}
function recordChatUsage(model, result) {
  import('./_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {});
}

/** One alert per reason and consultation in 10 minutes, except a person asked for, somebody hurt, something about today, or words that no AI read (nobody judged how urgent they are). always = the caller knows that each message counts: a person answers this consultation, or the guest waits for the driver. true = the operator knows. */
export function createAutoReplyAlert({ db, sessionId, now, notify }) {
  return async (reason, { count, always = false }) => {
    const nowMs = now();
    const key = `auto:${sessionId}:${reason}`;
    if (!always && !['danger', 'now', 'person', 'personal'].includes(reason) && nowMs - (lastAlertAt.get(key) || 0) < ALERT_REPEAT_MS) return true;
    let deadline = '';
    try {
      const session = (await db.collection(WHATSAPP_SESSIONS_COLLECTION).doc(sessionId).get()).data();
      if (session?.status === 'active' && session.expiresAtMs > nowMs) deadline = kst(session.expiresAtMs);
    } catch { /* The alert goes out without the deadline. */ }
    try {
      const receipt = await notify(buildAutoReplyAlert({ reason, count, deadline, adminUrl: ADMIN_INBOX_URL }));
      if (receipt?.ok !== true) return false;
    } catch { console.warn('[WA_AUTO] alert failed'); return false; }
    rememberAlert(key, nowMs);
    return true;
  };
}

/**
 * Hands the stored questions to the bot. true = the bot takes care of them, alerts included.
 * false = the bot is off, not ready, or cannot run after the response: the caller sends today's alert.
 */
async function startAutoReplies({ db, env, inboxConfig, created, now, notify, deps }) {
  const nowMs = now();
  if (!created.length || !autoReplyConfigured({ env, inboxConfig, nowMs })) return false;
  const isOpen = () => autoReplyOpen({ db, env, inboxConfig, nowMs: now() });
  try {
    if (!await isOpen()) return false;
    const runs = await queueAutoReplies({ db, created, accountId: inboxConfig.accountId, nowMs });
    if (!runs) return false;
    const work = Promise.all(runs.map(run => runAutoReply({ db, ...run, inboxConfig, now, isOpen,
      send: createWhatsAppReplySender({ env, now }), alert: createAutoReplyAlert({ db, sessionId: run.sessionId, now, notify }),
      createModel: createChatModel, recordUsage: recordChatUsage,
      translate: item => storeKoreanTranslation({ db, ...item, now, recordUsage: recordChatUsage, createModel: deps.createTranslator || createChatModel }), ...deps })
      // The waiting row stays: alertStuckAutoReplies tells the operator within minutes.
      .catch(error => console.error(`[WA_AUTO] run failed: ${error?.code || error?.name || 'unknown'}`))));
    // Without a request context nothing may run after the response, so the answer to Meta waits for it.
    if (!runs.length || handToWaitUntil(work)) return true;
    await work;
    return true;
  } catch {
    console.warn('[WA_AUTO] could not queue');
    return false;
  }
}

/**
 * Answers at once whoever wrote without an open consultation: a fixed guide with one start button, no AI, nothing stored.
 * false = the bot is off or not ready: the caller sends the count, as before.
 */
async function startGuides({ db, env, inboxConfig, missed, now, notify, deps }) {
  const unstarted = missed.unstartedMessages;
  const started = missed.startedMessages.filter(message => !missed.createdMessages.some(item => item.data.sender === message.sender));
  if (!unstarted.length && !started.length) return true;
  if (!autoReplyConfigured({ env, inboxConfig, nowMs: now() })) return false;
  if (!await autoReplyOpen({ db, env, inboxConfig, nowMs: now() }).catch(() => false)) return false;
  const work = sendStartGuides({ db, unstarted, started, now, notify, send: deps.sendGuide || createWhatsAppGuideSender({ env, now }) })
    .catch(error => console.error(`[WA_START] run failed: ${error?.code || error?.name || 'unknown'}`));
  if (!handToWaitUntil(work)) await work;
  return true;
}

/** After a committed write only. Reads the senders' session documents for the deadline; never reads message text. */
async function alertNewMessages({ db, messages, created, nowMs, notify }) {
  const accountId = messages[0].accountId;
  const pending = [...new Set(messages.filter(message => supportCommand(message.kind, message.text) === 'message')
    .map(message => message.sender))]
    .map(sender => ({ sender, id: sessionDocId(accountId, sender) }))
    .filter(({ id }) => nowMs - (lastAlertAt.get(id) || 0) >= ALERT_REPEAT_MS);
  if (!pending.length) return;
  let replyDeadlineMs = 0;
  try {
    const snapshots = await Promise.all(pending.map(({ id }) => db.collection(WHATSAPP_SESSIONS_COLLECTION).doc(id).get()));
    snapshots.forEach((snapshot, index) => {
      const session = snapshot.exists && validateSupportSession(snapshot.data(),
        { accountId, sender: pending[index].sender, sessionId: pending[index].id });
      if (session && session.status === 'active' && session.expiresAtMs > nowMs
        && (!replyDeadlineMs || session.expiresAtMs < replyDeadlineMs)) replyDeadlineMs = session.expiresAtMs;
    });
  } catch { replyDeadlineMs = 0; }
  await notify(buildWhatsAppInboxAlert({ created, replyDeadlineMs }));
  // Mark only after the alert went out, so a failed or slow alert does not silence the next 10 minutes.
  for (const { id } of pending) rememberAlert(id, nowMs);
}

/** The webhook answer never waits longer than budgetMs and never fails because of the alert. */
async function alertWithinBudget(work, budgetMs) {
  let timer;
  await Promise.race([
    work.catch(() => console.warn('[WA_INBOX] new message alert failed')),
    new Promise(resolve => { timer = setTimeout(resolve, budgetMs); }),
  ]);
  clearTimeout(timer);
}

export function createWhatsAppInboxHandler({ getEnv = () => process.env, now = Date.now, loadDb = loadDatabase, readBody = readWhatsAppInboxRawBody,
  notify = notifyOperatorDefault, alertBudgetMs = ALERT_BUDGET_MS, testWordSha256 = undefined,
  autoReplyDeps = {} } = {}) {
  return async request => {
    if (!['GET', 'POST'].includes(request.method)) return response(405, 'METHOD_NOT_ALLOWED');
    const env = getEnv();
    const nowMs = now();
    const config = readWhatsAppInboxConfig(env, nowMs);
    const verification = request.method === 'GET' && readWhatsAppInboxVerificationConfig(env);
    if (verification && verification.enabled) {
      if (!verification.ready) return response(503, 'INBOX_NOT_CONFIGURED');
    } else {
      if (!config.enabled) return response(503, 'INBOX_DISABLED');
      if (!config.ready) return response(503, 'INBOX_NOT_CONFIGURED');
    }
    if (request.method === 'GET') {
      const challenge = verifyWhatsAppInboxChallenge(request.url, env.WHATSAPP_INBOX_VERIFY_TOKEN);
      return challenge === null ? response(403, 'VERIFICATION_FAILED') : new Response(challenge, {
        status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    const signature = request.headers.get('x-hub-signature-256') || '';
    if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return response(401, 'SIGNATURE_INVALID');
    let rawBody;
    try { rawBody = await readBody(request); } catch (error) {
      if (error.code === 'BODY_TOO_LARGE') return response(413, 'BODY_TOO_LARGE');
      if (error.code === 'BODY_TIMEOUT') return response(408, 'BODY_TIMEOUT');
      return response(400, 'RAW_BODY_UNAVAILABLE');
    }
    if (!verifyWhatsAppInboxSignature(rawBody, signature, env.WHATSAPP_INBOX_APP_SECRET)) return response(401, 'SIGNATURE_INVALID');
    let batch;
    try {
      batch = extractWhatsAppInboxMessages(JSON.parse(rawBody.toString('utf8')), {
        config, wabaId: env.WHATSAPP_INBOX_WABA_ID, nowMs, testWordSha256,
      });
    } catch (error) {
      return response(error.code === 'BATCH_TOO_LARGE' ? 413 : 400, error.code === 'BATCH_TOO_LARGE' ? 'BATCH_TOO_LARGE' : 'PAYLOAD_INVALID');
    }
    const missed = { unstarted: 0, nonPhoneSender: batch.nonPhoneSender, createdMessages: [], unstartedMessages: [], startedMessages: [] };
    const reportMissed = () => alertWithinBudget(alertMissed({ missed, nowMs, notify }), alertBudgetMs);
    if (!batch.messages.length && missed.nonPhoneSender) await reportMissed();
    if (!batch.messages.length) return response(200, 'NO_NEW_MESSAGES', { created: 0, duplicate: 0, ignored: batch.ignored });
    let db;
    let counts;
    try {
      db = await loadDb();
      // Without the bot nobody would tell the guest at once that the message is stored, so then the start message is still needed.
      const plainDay = nowMs >= PLAIN_START_MS;
      const plainStart = plainDay && await autoReplyOpen({ db, env, inboxConfig: config, nowMs }).catch(() => false) && await replyIsLeft(db, nowMs).catch(() => false);
      counts = await writeExternalInboxMessages({
        db, messages: batch.messages, nowMs, now, retentionDays: config.retentionDays, captureStartAtMs: config.captureStartAtMs, stats: missed, plainStart,
        ...(plainDay ? { sensitive: sensitiveOf(batch.messages, nowMs) } : {}),
      });
    } catch {
      // No 200 on failed storage. Provider retries are absorbed by the transaction's stable message ID.
      return response(503, 'INBOX_STORAGE_FAILED');
    }
    if (counts.created > 0) {
      const taken = await startAutoReplies({ db, env, inboxConfig: config, created: missed.createdMessages, now, notify, deps: autoReplyDeps });
      if (!taken) await alertWithinBudget(alertNewMessages({ db, messages: batch.messages, created: counts.created, nowMs, notify }), alertBudgetMs);
    }
    if (await startGuides({ db, env, inboxConfig: config, missed, now, notify, deps: autoReplyDeps })) missed.unstarted = 0;
    if (missed.unstarted || missed.nonPhoneSender) await reportMissed();
    return response(200, counts.created ? 'RECEIVED' : 'NO_NEW_MESSAGES', { ...counts, ignored: batch.ignored + counts.ignored });
  };
}

// Web Standard entrypoint prevents Vercel's Node request helper from parsing the signed body first.
export default { fetch: createWhatsAppInboxHandler() };
