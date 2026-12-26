/**
 * POST /api/admin-bot-tryout  { says: string[] } → { ok, data: { raw, reply, korean, entries, escalate, reason, askedAi } }
 *
 * 관리자 전용 "봇에게 물어보기". 지어낸 질문에 봇이 뭐라고 답할지 본다. says = 손님이 차례로 보낸 글, 마지막 글에 답한다.
 * 왓츠앱 봇과 같은 decideAnswer, 같은 지시문, 같은 AI 설정이다. 다른 것은 셋뿐이다: 아무것도 보내지 않고, 알리지 않고, 저장하지 않는다.
 * 그래서 보내는 코드와 알림 코드를 가져오지 않는다(tests/unit/admin-bot-tryout.test.ts 가 잠근다).
 * 질문 하나에 AI 한 번. 하루 호출 장부를 따로 써서(bot_tryout) 손님 채팅과 왓츠앱 봇의 몫을 쓰지 않는다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { decideAnswer, namesCare } from './_shared/auto-reply-center.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

const METHODS = 'POST, OPTIONS';
const HEADERS = 'Authorization, Content-Type';
const MAX_BODY_BYTES = 8192;
const MAX_MESSAGES = 4;
const MAX_TEXT = 1000;
const AI_TIMEOUT_MS = 10_000; // whatsapp-inbox-webhook.js 와 같다

async function defaultCreateModel(modelConfig) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(modelConfig, { role: 'chat', stage: 'bot-tryout', apiKey: resolveLlmApiKey('chat'), timeoutMs: AI_TIMEOUT_MS, ledger: 'bot_tryout', noThinking: true });
}
function defaultRecordUsage(model, result) {
  import('./_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {});
}

/** The made-up messages, or null. */
function bodySays(req) {
  const type = req.headers?.['content-type'] || req.headers?.['Content-Type'] || '';
  if (!/^application\/json(?:\s*;|$)/i.test(String(type))) return null;
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw), 'utf8') > MAX_BODY_BYTES) return null;
    const says = (typeof raw === 'string' ? JSON.parse(raw) : raw)?.says;
    const fine = Array.isArray(says) && says.length >= 1 && says.length <= MAX_MESSAGES && says.every(text => typeof text === 'string' && text.trim() && text.length <= MAX_TEXT);
    return fine ? says.map(text => text.trim()) : null;
  } catch { return null; }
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
      const says = bodySays(req);
      if (!says) return send(400, { ok: false, code: 'INVALID_REQUEST' });
      const earlier = says.slice(0, -1);
      let askedAi = false;
      let raw = '';
      const answer = await decideAnswer({ question: says.at(-1), personal: says.some(text => namesCare(text)), earlier, earlierForAi: earlier }, {
        recordUsage,
        createModel: async modelConfig => {
          const model = await createModel(modelConfig);
          return {
            get modelId() { return model.modelId; },
            generateContent: async input => {
              askedAi = true;
              const result = await model.generateContent(input);
              const reason = result.response?.candidates?.[0]?.finishReason || '';
              raw = `${result.response.text().trim()}${reason && reason !== 'STOP' ? ` [${reason}]` : ''}`.slice(0, 400);
              return result;
            },
          };
        },
      });
      return send(200, { ok: true, data: { raw, askedAi, reply: answer.reply, korean: answer.korean, entries: answer.entries, escalate: answer.escalate, reason: answer.reason } });
    } catch { return send(503, { ok: false, code: 'UNAVAILABLE' }); }
  };
}
export default createAdminBotTryoutHandler();
