// LLM 공급자 전환 (2026-10-13): Claude 공급자 — @anthropic-ai/sdk 를 Gemini SDK 모양으로 감싼다.
// 호출부(geminiPipeline/blockMode/endpoints)는 response.text() · candidates[0].finishReason ·
// usageMetadata 만 보므로 그 모양을 그대로 돌려준다. 재시도(429/5xx 지수 백오프 2회)는 SDK 내장.
//
// Gemini 전용 설정 대응(계획서 ②):
//   temperature → 삭제 (Haiku/Sonnet 5.5 는 1 이외 400) · thinkingConfig → 삭제(adaptive 기본)
//   ctx.noThinking === true (호출부 표시, 2026-12-09 장소 묶음 번역만) + 모델 이름이 정확히 claude-haiku-5-5 → thinking: { type: 'disabled' }.
//     Haiku 5.5 는 effort high 이하에서 disabled 를 받는다. Fable·Opus 5.5·Sonnet 5.5 는 disabled 가 400 → 모델 이름으로 막는다.
//     이 이름은 날짜 꼬리·다른 별칭이 없다 — 꼴이 다른 이름(claude-haiku-5-5-…·anthropic.…)은 disabled 를 받는지 모르니 안 보낸다.
//     표시가 없거나 다른 모델이면 thinking 키를 안 보낸다(예전과 같은 요청). thinkingBudget 0 은 표시가 아니다.
//     표시는 받았는데 이름이 달라 못 끄면 createClaudeModel 이 경고 1줄(모델 이름만)을 낸다.
//   responseSchema → output_config.format json_schema · maxOutputTokens → max_tokens(상한 LLM_MAX_TOKENS_CAP)
import { geminiSchemaToJsonSchema, countOptionalProperties } from './schema.js';

// 2026-10-24 실측 400 두 종류(claude-sonnet-5-5, 플래너 메인 스키마):
//   "Schemas contains too many optional parameters (61) … (limit: 24)" — 원래 스키마
//   "too many parameters with union types (61 parameters with type arrays or anyOf) … (limit: 16 …)" — nullable 전환 후
// → 선택 속성이 이 한도를 넘는 스키마는 구조화 출력을 쓰지 않고, 스키마를 system 에 넣어 JSON 만 받는다
//   (Gemini 가 responseSchema 없는 역할에서 쓰는 방식 — 하류 repairAndParseJSON + 검증기가 처리).
export const CLAUDE_STRUCTURED_OPTIONAL_LIMIT = 24;

// 2026-11-02 운영 실측(1일차 무료 미리보기, role quick, claude-haiku-5-5): 호출부의 Gemini maxOutputTokens(2000)는 thinkingBudget 0
//   전제의 "보이는 JSON 분량"인데, Claude 는 적응형 사고·더 긴 서술이 같은 max_tokens 를 쓴다 → out=2000 에서 JSON 이 잘려
//   (Unterminated string) 두 번 다 실패. JSON 응답(responseMimeType json·responseSchema)만 이만큼 여유를 더한다 — max_tokens 는
//   상한일 뿐이라 비용은 실제 출력만큼이다. 자유 텍스트(채팅 350 등 짧게 끊는 용도)는 그대로.
export const CLAUDE_JSON_OUTPUT_HEADROOM = 4096;
const JSON_ONLY_INSTRUCTION = 'Return exactly one JSON object and nothing else (no markdown fences, no commentary).';

const STOP_MAP = { end_turn: 'STOP', stop_sequence: 'STOP', max_tokens: 'MAX_TOKENS', refusal: 'SAFETY' };

// thinking: { type: 'disabled' } 를 보내도 되는 단 하나의 이름(머리 설명 참고).
const NO_THINKING_MODEL = 'claude-haiku-5-5';

function partsText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content?.parts)) return content.parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  if (Array.isArray(content)) return content.map(partsText).join('');
  return '';
}

/**
 * Gemini 요청(문자열 | {contents, systemInstruction?, generationConfig?}) → Claude messages.create 파라미터.
 * 순수 함수 — 테스트 가능.
 */
export function buildClaudeRequest({ modelId, role, config = {}, request, maxTokensCap, plannerRoles = ['main', 'block'], noThinking }) {
  const req = typeof request === 'string' ? { contents: [{ role: 'user', parts: [{ text: request }] }] } : (request || {});
  const gen = { ...(config.generationConfig || {}), ...(req.generationConfig || {}) };

  const systemText = partsText(req.systemInstruction) || partsText(config.systemInstruction);
  const messages = (req.contents || []).map((c) => ({
    role: c.role === 'model' || c.role === 'assistant' ? 'assistant' : 'user',
    content: partsText(c),
  }));

  const cap = Number(maxTokensCap) > 0 ? Number(maxTokensCap) : 32000;
  const jsonMode = !!gen.responseSchema || String(gen.responseMimeType || '').toLowerCase() === 'application/json';
  const requested = Number(gen.maxOutputTokens) > 0 ? Number(gen.maxOutputTokens) : 4096;
  const wanted = jsonMode ? requested + CLAUDE_JSON_OUTPUT_HEADROOM : requested;

  const out = {
    model: modelId,
    max_tokens: Math.min(wanted, cap),
    messages,
    output_config: { effort: plannerRoles.includes(role) ? 'medium' : 'low' },
  };
  // 속생각 끄기 — 표시 + 이름이 정확히 claude-haiku-5-5 일 때만. effort 는 위에서 medium·low 뿐이라 늘 high 이하다.
  if (noThinking === true && String(modelId) === NO_THINKING_MODEL) out.thinking = { type: 'disabled' };
  if (systemText) out.system = systemText;
  // 2026-11-02: responseMimeType json 만 있고 스키마가 없는 역할(quick 등)도 JSON 하나만 받게 지시한다 — Gemini 는 MIME 으로 강제되지만
  //   Claude 는 구조화 출력 없이는 설명·코드펜스를 붙일 수 있다(하류 추출이 있어도 잘림·설명 혼입 위험).
  if (jsonMode && !gen.responseSchema) out.system = `${systemText ? `${systemText}\n\n` : ''}${JSON_ONLY_INSTRUCTION}`;
  if (gen.responseSchema) {
    const schema = geminiSchemaToJsonSchema(gen.responseSchema);
    if (countOptionalProperties(schema) <= CLAUDE_STRUCTURED_OPTIONAL_LIMIT) {
      out.output_config.format = { type: 'json_schema', schema };
    } else {
      out.system = `${systemText ? `${systemText}\n\n` : ''}${JSON_ONLY_INSTRUCTION} `
        + `It must conform to this JSON Schema:\n${JSON.stringify(schema)}`;
    }
  }
  return out;
}

/** Claude Message → Gemini `generateContent` 반환 모양 ({ response }). */
export function claudeMessageToGeminiResponse(message) {
  const text = (message?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
  const u = message?.usage || {};
  const cached = Number(u.cache_read_input_tokens) || 0;
  const prompt = (Number(u.input_tokens) || 0) + cached + (Number(u.cache_creation_input_tokens) || 0);
  const output = Number(u.output_tokens) || 0;
  const finishReason = STOP_MAP[message?.stop_reason] || (message?.stop_reason ? String(message.stop_reason).toUpperCase() : 'STOP');
  const response = {
    text: () => text,
    candidates: [{ finishReason, content: { role: 'model', parts: [{ text }] } }],
    usageMetadata: { promptTokenCount: prompt, candidatesTokenCount: output, cachedContentTokenCount: cached, totalTokenCount: prompt + output },
  };
  return { response };
}

/**
 * @param {object} config Gemini getGenerativeModel 설정 ({ model?, systemInstruction?, generationConfig? })
 * @param {object} ctx { modelId, role, client, timeoutMs, maxTokensCap, plannerRoles, onUsage, noThinking? }
 */
export function createClaudeModel(config, ctx) {
  const { modelId, role, client, timeoutMs, maxTokensCap, plannerRoles, onUsage, noThinking } = ctx;
  // CLAUDE_MODEL_DEFAULT 를 바꾼 날 장소 묶음 번역이 다시 8초를 넘는 까닭이 로그에 보이게(번역기는 검색마다 모델을 새로 만든다 → 검색마다 1줄).
  if (noThinking === true && String(modelId) !== NO_THINKING_MODEL) {
    console.warn('[llm/claude] noThinking asked but this model may not accept thinking disabled — thinking stays on', { model: String(modelId) });
  }
  const build = (request) => buildClaudeRequest({ modelId, role, config, request, maxTokensCap, plannerRoles, noThinking });
  const reqOpts = (opts) => ({ timeout: timeoutMs, ...(opts && opts.signal ? { signal: opts.signal } : {}) });

  async function generateContent(request, opts) {
    const started = Date.now();
    const message = await client.messages.create(build(request), reqOpts(opts));
    const out = claudeMessageToGeminiResponse(message);
    onUsage && onUsage(out.response.usageMetadata, Date.now() - started);
    return out;
  }

  async function generateContentStream(request, opts) {
    const started = Date.now();
    const stream = client.messages.stream(build(request), reqOpts(opts));
    const chunkOf = (text) => ({ text: () => text, candidates: [{ content: { role: 'model', parts: [{ text }] } }] });
    async function* iterate() {
      for await (const ev of stream) {
        if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) yield chunkOf(ev.delta.text);
      }
    }
    // response 는 stream 소진 후 resolve — Gemini SDK 와 동일한 사용 순서(for await → await response).
    let finalPromise = null;
    const responsePromise = () => (finalPromise ||= stream.finalMessage().then((m) => {
      const out = claudeMessageToGeminiResponse(m);
      onUsage && onUsage(out.response.usageMetadata, Date.now() - started);
      return out.response;
    }));
    return { stream: iterate(), get response() { return responsePromise(); } };
  }

  function startChat({ history = [] } = {}) {
    const hist = [...history];
    return {
      async sendMessage(message, opts) {
        const text = typeof message === 'string' ? message : partsText({ parts: Array.isArray(message) ? message : [message] });
        const contents = [...hist, { role: 'user', parts: [{ text }] }];
        const out = await generateContent({ contents }, opts);
        hist.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: out.response.text() }] });
        return out;
      },
    };
  }

  return { provider: 'claude', modelId, generateContent, generateContentStream, startChat };
}
