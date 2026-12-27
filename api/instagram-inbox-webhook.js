/**
 * 인스타그램 쪽지 웹훅. 확인(GET)과 서명된 알림(POST)만 받는다. 꺼짐이 기본: INSTAGRAM_INBOX_ENABLED, 처리방침 시행일(AUTO_CHANNELS.instagram.openDate).
 * 시행일 전에는 서명이 맞아도 아무것도 저장하지 않는다.
 */
import { AUTO_CHANNELS, buildAutoReplyAlert, channelOpen, channelOpenMs, writtenSinceOpen } from './_shared/auto-reply-center.js';
import { handToWaitUntil } from './_shared/after-response.js';
import { runInstagramReply } from './_shared/instagram-auto-reply.js';
import {
  createInstagramSender, extractInstagramEvents, forgetDeletedMessages, noteStaffAnswers, readInstagramInboxConfig, storeInstagramMessages,
} from './_shared/instagram-inbox.js';
import { readWhatsAppInboxRawBody, verifyWhatsAppInboxChallenge, verifyWhatsAppInboxSignature } from './_shared/whatsapp-inbox.js';
import { storeKoreanTranslation } from './_shared/whatsapp-message-korean.js';

const reply = (status, code) => Response.json({ ok: status === 200, code }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

async function loadDatabase() {
  const db = (await import('./_shared/firebase-admin.js')).initAdminDb('instagram-inbox');
  if (!db) throw new Error('INBOX_DATABASE_UNAVAILABLE');
  return db;
}
async function createChatModel(config) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(config, { role: 'chat', stage: 'instagram-auto', apiKey: resolveLlmApiKey('chat'), timeoutMs: 10_000, ledger: 'instagram', noThinking: true });
}
function recordChatUsage(model, result) {
  import('./_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {});
}
async function alertOperator(reason, options) {
  const { notifyOperator } = await import('./_shared/operator-alerts.js');
  return (await notifyOperator(AUTO_CHANNELS.instagram.alertCategory, buildAutoReplyAlert({ reason, ...options, deadline: '', adminUrl: 'https://cocotripkr.com/admin/ai-center' })))?.ok === true;
}

export function createInstagramInboxHandler({ getEnv = () => process.env, now = Date.now, loadDb = loadDatabase, fetchImpl = globalThis.fetch, defer = handToWaitUntil, deps = {} } = {}) {
  return async request => {
    if (!['GET', 'POST'].includes(request.method)) return reply(405, 'METHOD_NOT_ALLOWED');
    const env = getEnv();
    const config = readInstagramInboxConfig(env, now());
    if (!config.enabled) return reply(503, 'INBOX_DISABLED');
    if (!config.ready) return reply(503, 'INBOX_NOT_CONFIGURED');
    if (request.method === 'GET') {
      const challenge = verifyWhatsAppInboxChallenge(request.url, env.INSTAGRAM_INBOX_VERIFY_TOKEN);
      return challenge === null ? reply(403, 'VERIFICATION_FAILED')
        : new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    let raw;
    try { raw = await readWhatsAppInboxRawBody(request); } catch (error) { return reply(error.code === 'BODY_TOO_LARGE' ? 413 : 400, 'BODY_INVALID'); }
    if (!verifyWhatsAppInboxSignature(raw, request.headers.get('x-hub-signature-256') || '', env.INSTAGRAM_INBOX_APP_SECRET)) return reply(401, 'SIGNATURE_INVALID');
    let events;
    try { events = extractInstagramEvents(JSON.parse(raw.toString('utf8')), { config, nowMs: now() }); } catch { return reply(400, 'PAYLOAD_INVALID'); }
    if (now() < channelOpenMs('instagram')) return reply(200, 'NOT_OPEN');
    // Written before the policy named these messages: not kept, not read, also when Meta delivers them after midnight.
    events.messages = events.messages.filter(message => writtenSinceOpen('instagram', message.sourceAtMs));
    events.echoes = events.echoes.filter(echo => writtenSinceOpen('instagram', echo.atMs));
    if (!events.messages.length && !events.echoes.length && !events.deleted.length) return reply(200, 'NOTHING_NEW');
    let db;
    let runs;
    const isOpen = async () => config.sendReady && channelOpen(db, 'instagram', now());
    try {
      db = await loadDb();
      // First what stops an answer, then the questions: a message that came together with its own deletion is not kept for a moment, and does not open a closed case.
      await forgetDeletedMessages({ db, deleted: events.deleted, config, now });
      await noteStaffAnswers({ db, echoes: events.echoes, config, now });
      runs = await storeInstagramMessages({ db, messages: events.messages, config, botOpen: await isOpen(), now });
    } catch { return reply(503, 'INBOX_STORAGE_FAILED'); } // Meta sends it again; the stable ids absorb the copy.
    const work = Promise.all(runs.map(run => runInstagramReply({ db, ...run, now, isOpen, send: createInstagramSender({ env, fetchImpl, now }), alert: alertOperator,
      createModel: createChatModel, recordUsage: recordChatUsage,
      translate: item => storeKoreanTranslation({ db, ...item, now, createModel: deps.createModel || createChatModel, recordUsage: recordChatUsage }), ...deps })
      // The row stays as it is: alertStuckAutoReplies tells the operator within minutes.
      .catch(error => console.error(`[IG_AUTO] run failed: ${error?.code || error?.name || 'unknown'}`))));
    if (runs.length && !defer(work)) await work;
    return reply(200, runs.length ? 'RECEIVED' : 'NOTHING_NEW');
  };
}

// The Web entry point keeps Vercel's request helper from parsing the signed body first.
export default { fetch: createInstagramInboxHandler() };
