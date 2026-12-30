// 2026-12-27 운영 실측: "AI 엔진: Claude 사용" 이 켜진 동안 [LLM_USAGE] provider=claude role=chat … out=200 (다섯 번 가운데 두 번, 나머지는 29~30).
// 그때는 속생각이 200토큰을 다 써서 고른 번호가 잘리고(MAX_TOKENS), 매뉴얼에 답이 있는 글이 담당자에게 넘어갔다.
// 매뉴얼 번호만 고르는 다섯 곳은 모두 noThinking 을 부탁해야 한다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createLlmModel } from '../../api/_shared/llm/index.js';
import { buildChatInput, buildChatInstruction, composeChatReply, loadChatEntries } from '../../api/_shared/support-chat.js';
import { finishedModelText } from '../../api/_shared/support-manual-draft.js';

const CALLERS = {
  chat: 'api/chat.js',
  'whatsapp-auto': 'api/whatsapp-inbox-webhook.js',
  'instagram-auto': 'api/instagram-inbox-webhook.js',
  'inquiry-auto': 'api/_crons/inquiry-response-sweep.js',
  'email-auto': 'api/_crons/company-gmail-inbox-sweep.js',
};

/** A stand-in for Claude: with thinking on, the thinking uses up the 200 tokens; with thinking off, the line arrives whole. */
const claude = () => {
  const seen: Record<string, unknown>[] = [];
  return { seen, client: { messages: { create: async (request: Record<string, unknown>) => {
    seen.push(request);
    const off = (request.thinking as { type?: string } | undefined)?.type === 'disabled';
    return off
      ? { content: [{ type: 'text', text: 'CHECK | status=answer | lang=en | money=no | entries=TOUR-1' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 30 } }
      : { content: [{ type: 'thinking', thinking: '' }], stop_reason: 'max_tokens', usage: { input_tokens: 1, output_tokens: 200 } };
  } } } };
};

async function ask(noThinking: boolean) {
  const { seen, client } = claude();
  const entries = loadChatEntries();
  const question = 'Is there anything for us to drink in the van?';
  const model = createLlmModel({ model: 'gemini-2.5-flash', systemInstruction: buildChatInstruction(entries),
    generationConfig: { temperature: 0, maxOutputTokens: 200, thinkingConfig: { thinkingBudget: 0 } } },
  { role: 'chat', stage: 'chat', noThinking, env: { LLM_PROVIDER: 'claude' }, _adminDb: null, _client: client });
  const raw = finishedModelText(await model.generateContent(buildChatInput(question, [])));
  return { request: seen[0], raw, answer: composeChatReply({ raw, entries, customerText: question, earlier: [] }) };
}

describe('the AI that picks manual entries keeps its 200 tokens for the answer', () => {
  it.each(Object.entries(CALLERS))('%s asks for no thinking', (stage, file) => {
    const call = readFileSync(file, 'utf8').split('\n').find(line => line.includes(`stage: '${stage}'`));
    expect(call).toContain("role: 'chat'");
    expect(call).toContain('noThinking: true');
  });

  it('with it the question gets its manual answer', async () => {
    const { request, raw, answer } = await ask(true);
    expect(request).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 200, thinking: { type: 'disabled' } });
    expect(raw).toContain('CHECK');
    expect(answer.escalate).toBe(false);
    expect(answer.entries).toEqual(['TOUR-1']);
  });

  it('without it the same question went to a person', async () => {
    const { raw, answer } = await ask(false);
    expect(raw).toBe('');
    expect(answer.escalate).toBe(true);
  });
});
