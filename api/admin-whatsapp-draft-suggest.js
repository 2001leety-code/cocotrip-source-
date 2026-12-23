/**
 * POST /api/admin-whatsapp-draft-suggest  { messageId } → { ok, data: { text, warnings, koreanGloss } }
 *
 * 관리자 전용 AI 답 초안. 지금 답할 수 있는 글일 때만 LLM 을 1번 부른다. AI 는 응대 매뉴얼의 번호만 고르고, 글은 매뉴얼 문장 그대로다(support-manual-draft.js).
 * 아무것도 저장하지 않고, 보내는 코드를 가져오지 않는다. 저장·확인·발송은 기존 /api/admin-whatsapp-reply 가 한다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './_shared/external-inbox-store.js';
import { buildManualInstruction, composeManualDraft, finishedModelText, loadDraftEntries } from './_shared/support-manual-draft.js';
import { buildCustomerDataBlock } from './_shared/whatsapp-draft-suggest.js';
import { readWhatsAppInboxConfig } from './_shared/whatsapp-inbox.js';
import { createWhatsAppReplyResolver } from './_shared/whatsapp-reply-source.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'POST, OPTIONS';
const HASH = /^[a-f0-9]{64}$/;
const MAX_BODY_BYTES = 1024;

function send(req, res, status, body) {
  res.writeHead(status, { ...buildAdminJsonCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' }),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.end(JSON.stringify(body));
}

function bodyMessageId(req) {
  const type = req.headers?.['content-type'] || req.headers?.['Content-Type'] || '';
  if (!/^application\/json(?:\s*;|$)/i.test(String(type))) return null;
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    const serialized = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) return null;
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === 1
      && typeof input.messageId === 'string' && HASH.test(input.messageId) ? input.messageId : null;
  } catch { return null; }
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-whatsapp-draft-suggest');
}

async function defaultCreateModel(modelConfig, context) {
  const { createLlmModel } = await import('./_shared/llm/index.js');
  return createLlmModel(modelConfig, context);
}

export function createAdminWhatsAppDraftSuggestHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, now = Date.now,
  env = process.env, resolverFactory = createWhatsAppReplyResolver, createModel = defaultCreateModel, loadEntries = loadDraftEntries } = {}) {
  return async (req, res) => {
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(req, res, 403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' })); return res.end(); }
    if (req.method !== 'POST') return send(req, res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth.ok || typeof auth.uid !== 'string' || !auth.uid.trim()) return send(req, res, auth.status === 403 ? 403 : 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const messageId = bodyMessageId(req);
      if (!messageId || new URL(req.url || '/', 'https://cocotripkr.com').search) return send(req, res, 400, { ok: false, code: 'INVALID_REQUEST' });
      const inboxConfig = readWhatsAppInboxConfig(env, now());
      // Same switch as readWhatsAppReplyConfig().replyEnabled. That file is the sender, so it is deliberately not imported here.
      if (env.VERCEL_ENV !== 'production' || env.WHATSAPP_REPLY_ENABLED !== 'true' || !inboxConfig.enabled || !inboxConfig.ready) {
        return send(req, res, 503, { ok: false, code: 'REPLY_DISABLED' });
      }
      const db = await loadDb();
      if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function') return send(req, res, 503, { ok: false, code: 'REPLY_UNAVAILABLE' });
      const resolve = resolverFactory({ db, inboxConfig, now });
      // Read-only: the resolver applies the reply endpoint's consent, session, retention and deadline checks.
      const customerText = await db.runTransaction(async tx => {
        if (!await resolve(tx, { channel: 'whatsapp', messageId })) return null;
        const snapshot = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(messageId));
        const data = snapshot.exists ? snapshot.data() : null;
        return data && data.kind === 'text' && typeof data.text === 'string' && data.text.trim() ? data.text : '';
      });
      if (customerText === null) return send(req, res, 409, { ok: false, code: 'REPLY_NOT_ALLOWED' });
      if (!customerText) return send(req, res, 409, { ok: false, code: 'NO_TEXT_TO_DRAFT' });
      const entries = loadEntries();
      const model = await createModel({
        systemInstruction: buildManualInstruction(entries),
        generationConfig: { temperature: 0, maxOutputTokens: 1000, thinkingConfig: { thinkingBudget: 0 } },
      }, { role: 'whatsapp_draft', stage: 'whatsapp_draft', noThinking: true });
      const result = await model.generateContent(buildCustomerDataBlock({ customerText }));
      const draft = composeManualDraft({ raw: finishedModelText(result), entries, customerText });
      return send(req, res, 200, { ok: true, data: draft });
    } catch (error) {
      const code = error && ['LLM_DAILY_LIMIT', 'LLM_DISABLED'].includes(error.code) ? error.code : 'REPLY_UNAVAILABLE';
      return send(req, res, 503, { ok: false, code });
    }
  };
}

export default createAdminWhatsAppDraftSuggestHandler();
