/**
 * 라인(LINE) 웹훅. 서명된 알림(POST)만 받는다. 꺼짐이 기본: LINE_INBOX_ENABLED 와 처리방침 시행일(LINE_OPEN.date) 둘 다 있어야 저장한다.
 * 저장과 한국어 번역까지만 한다. 손님께 보내는 길은 여기에 없다. 폰 알림은 5분마다 도는 owner-notification-sweep 이 저장된 글을 보고 낸다.
 */
import { handToWaitUntil } from './_shared/after-response.js';
import { extractLineEvents, readLineInboxConfig, storeLineEvents, verifyLineSignature } from './_shared/line-inbox.js';
import { readWhatsAppInboxRawBody } from './_shared/whatsapp-inbox.js';
import { keepFromAi, storeKoreanTranslation } from './_shared/whatsapp-message-korean.js';

const reply = (status, code) => Response.json({ ok: status === 200, code }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

async function loadDatabase() {
  const db = (await import('./_shared/firebase-admin.js')).initAdminDb('line-inbox');
  if (!db) throw new Error('INBOX_DATABASE_UNAVAILABLE');
  return db;
}
async function createChatModel(config) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(config, { role: 'chat', stage: 'line-korean', apiKey: resolveLlmApiKey('chat'), timeoutMs: 10_000, ledger: 'line', noThinking: true });
}
function recordChatUsage(model, result) {
  import('./_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {});
}

export function createLineInboxHandler({ getEnv = () => process.env, now = Date.now, loadDb = loadDatabase, defer = handToWaitUntil, createModel = createChatModel, recordUsage = recordChatUsage } = {}) {
  return async request => {
    if (request.method !== 'POST') return reply(405, 'METHOD_NOT_ALLOWED');
    const env = getEnv();
    const config = readLineInboxConfig(env, now());
    if (!config.enabled) return reply(503, 'INBOX_DISABLED');
    if (!config.connected) return reply(503, 'INBOX_NOT_CONFIGURED');
    let raw;
    try { raw = await readWhatsAppInboxRawBody(request); } catch (error) { return reply(error.code === 'BODY_TOO_LARGE' ? 413 : 400, 'BODY_INVALID'); }
    if (!verifyLineSignature(raw, request.headers.get('x-line-signature') || '', env.LINE_INBOX_CHANNEL_SECRET)) return reply(401, 'SIGNATURE_INVALID');
    let events;
    try { events = extractLineEvents(JSON.parse(raw.toString('utf8')), { nowMs: now() }); } catch { return reply(400, 'PAYLOAD_INVALID'); }
    // 라인 관리 화면의 "확인" 단추는 빈 알림을 보낸다. 시행일 전에도 서명만 맞으면 됐다고 답한다.
    if (!config.ready) return reply(200, 'NOT_OPEN');
    if (!events.length) return reply(200, 'NOTHING_NEW');
    let db;
    let stored;
    try {
      db = await loadDb();
      stored = await storeLineEvents({ db, events, config, now });
    } catch { return reply(503, 'INBOX_STORAGE_FAILED'); } // 라인이 다시 보낸다. 글 번호가 같아 두 번 저장되지 않는다.
    // 건강·식사·종교 이야기나 이름·연락처가 있을 수 있는 글은 AI 에 보내지 않는다(왓츠앱과 같은 문). 화면이 원문과 까닭을 보여 준다.
    const work = Promise.all(stored.filter(({ text }) => text.trim() && !keepFromAi(text)).map(item => storeKoreanTranslation({ db, ...item, now, createModel, recordUsage })));
    if (stored.length && !defer(work)) await work;
    return reply(200, stored.length ? 'RECEIVED' : 'NOTHING_NEW');
  };
}

// The Web entry point keeps Vercel's request helper from parsing the signed body first.
export default { fetch: createLineInboxHandler() };
