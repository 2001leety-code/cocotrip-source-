/**
 * POST /api/admin-company-email-draft-suggest  { messageId } → { ok, data: { text, warnings, koreanGloss? } }
 *
 * 관리자 전용 회사 메일 AI 답 초안 (2026-12-10). 와츠앱 초안(admin-whatsapp-draft-suggest.js)과 같은 꼴.
 * 아무것도 저장하지 않고(이 끝점의 db 는 읽기만), 보내는 코드를 가져오지 않는다. 저장·확인·발송은 기존 /api/admin-company-email-reply 가 한다.
 * 런타임 플래그 email_ai_draft_enabled(기본 꺼짐, 읽기 실패 = 꺼짐) — 처리방침 시행일 뒤 운영자가 켠다.
 * 답장 가능한 메일(정책 판정 HUMAN_APPROVAL_REQUIRED)만: 광고·자동·목록·no-reply 메일은 Gmail·AI 를 부르지 않는다.
 * AI 에 보내는 칸 = 제목 + 새 글 앞 1,000자. 보낸 사람 칸(From)·같은 스레드의 다른 메일·첨부는 안 보낸다. 본문 안에 적힌 이름·서명이나
 * 규칙이 못 뺀 인용·전달 머리는 갈 수 있다. 새 글이 없으면(인용·전달 머리뿐) AI 를 부르지 않는다(409 NO_TEXT_TO_DRAFT).
 * Gmail 을 못 읽을 때만 저장된 앞부분(약 200자)으로 만든다(BODY_UNAVAILABLE). 바꾸면 src/pages/Privacy.tsx:95-98 부터 본다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { COMPANY_GMAIL_ACCOUNT, readCompanyGmailInboxConfig } from './_shared/company-gmail-inbox-registry.js';
import { readCompanyGmailMessageText } from './_shared/company-gmail-message-text.js';
import { createCompanyGmailReplyResolver } from './_shared/company-gmail-reply-source.js';
import { prepareApprovedExternalInboxReply } from './_shared/external-inbox-reply-policy.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './_shared/external-inbox-store.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { loadSupportManual } from './_shared/support-manual.js';
import { parseManualOutput, reviewManualDraft, withSupportManual } from './_shared/support-manual-draft.js';
import { buildWhatsAppDraftFacts } from './_shared/whatsapp-draft-facts.js';
import { buildWhatsAppDraftPrompt, splitDraftGloss, WHATSAPP_DRAFT_MAX_CHARS } from './_shared/whatsapp-draft-suggest.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'POST, OPTIONS';
const HASH = /^[a-f0-9]{64}$/;
const MAX_BODY_BYTES = 1024;
const BODY_READ_MS = 6_000;
const AI_TIMEOUT_MS = 18_000;
const ELIGIBILITY_KEY = '00000000-0000-4000-8000-000000000000';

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

const envValue = (env, key) => typeof env[key] === 'string' ? env[key].trim() : '';

/** Same answer as readCompanyGmailReplyConfig().replyEnabled. That file is the sender, so it is deliberately not imported here. */
export function companyEmailReplyEnabled(env, inboxConfig) {
  return env.VERCEL_ENV === 'production' && envValue(env, 'COMPANY_GMAIL_REPLY_ENABLED') === 'true'
    && envValue(env, 'COMPANY_GMAIL_REPLY_EMAIL').toLowerCase() === COMPANY_GMAIL_ACCOUNT
    && inboxConfig?.ready === true && inboxConfig.accountId === COMPANY_GMAIL_ACCOUNT;
}

function cleanGloss(raw) {
  const text = Array.from(String(raw || '').replace(/\r\n?/g, '\n')).filter(character => {
    const code = character.charCodeAt(0);
    return !((code < 32 && code !== 9 && code !== 10) || code === 127);
  }).join('').trim();
  return text.slice(0, WHATSAPP_DRAFT_MAX_CHARS).replace(/[\uD800-\uDBFF]$/, '').trim();
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-company-email-draft-suggest');
}

async function defaultCreateModel(modelConfig, context) {
  const { createLlmModel } = await import('./_shared/llm/index.js');
  return createLlmModel(modelConfig, context);
}

export function createAdminCompanyEmailDraftSuggestHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, now = Date.now,
  env = process.env, resolverFactory = createCompanyGmailReplyResolver, createModel = defaultCreateModel,
  loadFacts = buildWhatsAppDraftFacts, readMessageText = readCompanyGmailMessageText, fetchImpl = null,
  loadManual = loadSupportManual } = {}) {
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
      const inboxConfig = readCompanyGmailInboxConfig(env, now());
      if (!companyEmailReplyEnabled(env, inboxConfig)) return send(req, res, 503, { ok: false, code: 'REPLY_DISABLED' });
      const db = await loadDb();
      if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function') return send(req, res, 503, { ok: false, code: 'REPLY_UNAVAILABLE' });
      // No cache, missing or unreadable = off. Turned on by the operator only after the privacy revision takes effect.
      if (!await getFailClosedRuntimeFlag(db, 'email_ai_draft_enabled')) return send(req, res, 503, { ok: false, code: 'AI_DRAFT_DISABLED' });
      const resolve = resolverFactory({ db, inboxConfig, now });
      // Read-only. The resolver does not filter list/auto/no-reply mail; the reply policy does (the same check the reply screen uses for canSend).
      const source = await db.runTransaction(async tx => {
        const envelope = await resolve(tx, { channel: 'email', messageId });
        if (!envelope) return null;
        const eligibility = prepareApprovedExternalInboxReply({ envelope, actorUid: auth.uid, nowMs: now(),
          flags: { replyEnabled: true }, humanApproved: false, request: { messageId, channel: 'email',
            expectedSourceAtMs: envelope.sourceAtMs, key: ELIGIBILITY_KEY, text: 'eligibility-check' } });
        if (eligibility.code !== 'HUMAN_APPROVAL_REQUIRED') return null;
        const snapshot = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(messageId));
        const data = snapshot.exists ? snapshot.data() : null;
        if (!data) return null;
        return { providerMessageId: data.providerMessageId, providerThreadId: data.providerThreadId, sourceAtMs: data.sourceAtMs,
          subject: typeof data.subject === 'string' ? data.subject : '', snippet: typeof data.text === 'string' ? data.text : '' };
      });
      if (!source) return send(req, res, 409, { ok: false, code: 'REPLY_NOT_ALLOWED' });
      let body = null;
      try {
        body = await readMessageText({ env, config: inboxConfig, fetchImpl: fetchImpl || globalThis.fetch, now,
          deadline: now() + BODY_READ_MS, source });
      } catch { body = null; } // Never log the provider error: it may carry message data.
      // body.text === '' = read, nothing new → 409 below. Only an unreadable body (null) uses the stored snippet.
      const customerText = body ? body.text : source.snippet.trim();
      if (!customerText) return send(req, res, 409, { ok: false, code: 'NO_TEXT_TO_DRAFT' });
      const facts = loadFacts();
      const manual = loadManual();
      const prompt = withSupportManual(buildWhatsAppDraftPrompt({ customerText, facts, channel: 'email', subject: source.subject }), manual);
      const model = await createModel({
        systemInstruction: prompt.systemInstruction,
        generationConfig: { temperature: 0.3, maxOutputTokens: 1600, thinkingConfig: { thinkingBudget: 0 } },
      }, { role: 'email_draft', stage: 'email_draft', timeoutMs: AI_TIMEOUT_MS });
      const result = await model.generateContent(prompt.userText);
      const output = parseManualOutput(result.response.text());
      const parts = splitDraftGloss(output.body);
      // The manual, price, safety and dietary checks and the 4,000-character cut apply to the text that may be sent, never to the gloss.
      const draft = reviewManualDraft({ output, draft: parts.draft, manual, facts, customerText, subject: source.subject, channel: 'email' });
      if (!draft.text) return send(req, res, 502, { ok: false, code: 'DRAFT_EMPTY' });
      const koreanGloss = draft.gloss || cleanGloss(parts.gloss); // a replaced draft gets its own meaning, never the discarded one's
      const warnings = [...draft.warnings, ...(body ? (body.hasAttachment ? ['ATTACHMENT_NOT_READ'] : []) : ['BODY_UNAVAILABLE']),
        ...(koreanGloss ? [] : ['GLOSS_MISSING'])];
      return send(req, res, 200, { ok: true, data: { text: draft.text, warnings, ...(koreanGloss ? { koreanGloss } : {}) } });
    } catch (error) {
      const code = error && ['LLM_DAILY_LIMIT', 'LLM_DISABLED'].includes(error.code) ? error.code : 'REPLY_UNAVAILABLE';
      return send(req, res, 503, { ok: false, code });
    }
  };
}

export default createAdminCompanyEmailDraftSuggestHandler();
