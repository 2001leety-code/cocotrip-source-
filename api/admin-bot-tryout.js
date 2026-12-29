/**
 * POST /api/admin-bot-tryout  { question: string } → { ok, data: { raw, cut, model, reply, korean, entries, escalate, reason, askedAi } }
 *   AI 를 부르지 못했으면 { ok: false, code: 'AI_FAILED' | 'LLM_DAILY_LIMIT' | 'LLM_DISABLED' }: 봇의 대체 답을 봇의 판단처럼 보이지 않는다.
 *
 * 관리자 전용 "봇에게 물어보기". 지어낸 질문이 새 상담의 첫 글일 때 봇이 뭐라고 답할지 본다. 여러 글을 묶거나 앞 대화를 보는 일은
 * whatsapp-auto-reply.js 가 저장된 글로 하므로 여기서 흉내 내지 않는다.
 * 왓츠앱 봇과 같은 decideAnswer, 같은 지시문, 같은 AI 설정이다. 손님에게 보내지 않고, 담당자에게 알리지 않고, 질문과 답을 저장하지 않는다.
 * 그래서 보내는 코드와 알림 코드를 가져오지 않는다(tests/unit/admin-bot-tryout.test.ts 가 잠근다).
 * 질문 하나에 AI 한 번. 하루 호출 장부를 따로 써서(bot_tryout) 손님 채팅과 왓츠앱 봇의 몫을 쓰지 않는다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { decideAnswer } from './_shared/auto-reply-center.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'POST, OPTIONS';
const HEADERS = 'Authorization, Content-Type';
const MAX_BODY_BYTES = 8192;
const MAX_TEXT = 1000;
const AI_TIMEOUT_MS = 10_000; // whatsapp-inbox-webhook.js 와 같다

// The code only: an SDK error can quote the request.
const codeOf = error => (['LLM_DAILY_LIMIT', 'LLM_DISABLED'].includes(error?.code) ? error.code : 'AI_FAILED');

async function defaultCreateModel(modelConfig) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(modelConfig, { role: 'chat', stage: 'bot-tryout', apiKey: resolveLlmApiKey('chat'), timeoutMs: AI_TIMEOUT_MS, ledger: 'bot_tryout', noThinking: true });
}
function defaultRecordUsage(model, result) {
  import('./_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('bot-tryout', model.modelId, result.response)).catch(() => {});
}

/** The made-up question, or ''. */
function bodyQuestion(req) {
  const type = req.headers?.['content-type'] || req.headers?.['Content-Type'] || '';
  if (!/^application\/json(?:\s*;|$)/i.test(String(type))) return '';
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw), 'utf8') > MAX_BODY_BYTES) return '';
    const question = (typeof raw === 'string' ? JSON.parse(raw) : raw)?.question;
    return typeof question === 'string' && question.length <= MAX_TEXT ? question.trim() : '';
  } catch { return ''; }
}

export function createAdminBotTryoutHandler({ authenticate = verifyAdminToken, createModel = defaultCreateModel, recordUsage = defaultRecordUsage } = {}) {
  return async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { ...buildAdminJsonCors(req, { methods: METHODS, headers: HEADERS }), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); return res.end(JSON.stringify(body)); };
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: HEADERS })); return res.end(); }
    if (req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth.ok || !auth.uid) return send(auth.status === 403 ? 403 : 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const question = bodyQuestion(req);
      if (!question) return send(400, { ok: false, code: 'INVALID_REQUEST' });
      let failed = '';
      const ai = { asked: false, raw: '', cut: false, model: '' };
      const answer = await decideAnswer({ question, personal: false, earlier: [], earlierForAi: [] }, {
        recordUsage,
        short: true, // the words that WhatsApp sends
        // decideAnswer turns a failed call into the hand-over, as a guest must get it. Here it is a failed test, so the reason is kept on the way.
        createModel: async modelConfig => {
          try {
            const model = await createModel(modelConfig);
            return {
              get modelId() { return model.modelId; },
              generateContent: async input => {
                try {
                  const result = await model.generateContent(input);
                  ai.asked = true;
                  ai.model = String(model.modelId || ''); // after the call: the adapter may have changed to another AI
                  ai.raw = result.response.text().trim().slice(0, 400);
                  ai.cut = !['', 'STOP'].includes(result.response.candidates?.[0]?.finishReason || '');
                  return result;
                } catch (error) { failed = codeOf(error); throw error; }
              },
            };
          } catch (error) { failed = codeOf(error); throw error; }
        },
      });
      if (!failed && /AI 오류로 답하지 못함/.test(answer.note)) failed = 'AI_FAILED'; // for example the manual could not be read
      if (failed) return send(503, { ok: false, code: failed });
      return send(200, { ok: true, data: { raw: ai.raw, cut: ai.cut, model: ai.model, askedAi: ai.asked, reply: answer.reply, korean: answer.korean, entries: answer.entries, escalate: answer.escalate, reason: answer.reason } });
    } catch { return send(503, { ok: false, code: 'UNAVAILABLE' }); }
  };
}
export default createAdminBotTryoutHandler();
