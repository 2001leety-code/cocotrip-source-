/** "봇에게 물어보기" (2026-12-27): the WhatsApp bot's own judgement for made-up questions, with nothing sent, told or stored. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAdminBotTryoutHandler } from '../../api/admin-bot-tryout.js';
import { loadChatEntries } from '../../api/_shared/support-chat.js';

const line = 'CHECK | status=answer | lang=en | money=no | entries=CAR-8';
function setup({ raw = line, finish = 'STOP', auth = { ok: true, uid: 'admin' } as Record<string, unknown> } = {}) {
  const inputs: string[] = [];
  const generateContent = vi.fn(async (input: string) => { inputs.push(input); return { response: { candidates: [{ finishReason: finish }], text: () => raw } }; });
  const createModel = vi.fn(async () => ({ modelId: 'fake', generateContent }));
  const handler = createAdminBotTryoutHandler({ authenticate: (async () => auth) as never, createModel: createModel as never, recordUsage: (() => {}) as never });
  const post = async (body: unknown, { method = 'POST', headers = {} } = {}) => {
    let status = 0; let text = '';
    await handler({ method, headers: { 'content-type': 'application/json', ...headers }, body } as never, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value || ''; } } as never);
    return { status, body: text ? JSON.parse(text) : null };
  };
  return { post, inputs, generateContent };
}

describe('POST /api/admin-bot-tryout', () => {
  it('answers with the manual, in the language of the guest and in Korean', async () => {
    const { post } = setup();
    const { status, body } = await post({ says: ['Is there wifi in the van?'] });
    const entry = loadChatEntries().find(item => item.id === 'CAR-8');
    expect(status).toBe(200);
    expect(body.data).toEqual({ raw: line, askedAi: true, reply: entry?.en, korean: entry?.ko, entries: ['CAR-8'], escalate: false, reason: '' });
  });

  it('gives the messages before the last one as the conversation', async () => {
    const { post, inputs } = setup();
    await post({ says: ['Is there wifi in the van?', 'What about child seats?'] });
    expect(inputs[0]).toContain('Customer: Is there wifi in the van?');
    expect(inputs[0]).toContain('Last customer message: What about child seats?');
  });

  it('shows a cut answer as cut, and hands it over like the bot does', async () => {
    const { post } = setup({ raw: 'CHECK | sta', finish: 'MAX_TOKENS' });
    const { body } = await post({ says: ['Is there wifi in the van?'] });
    expect(body.data).toMatchObject({ raw: 'CHECK | sta [MAX_TOKENS]', escalate: true });
  });

  it.each([[['I have a peanut allergy. Is lunch safe?']], [['I am pregnant', 'Is there wifi in the van?']]])('words about health reach no AI, as in the bot: %j', async says => {
    const { post, generateContent } = setup();
    const { body } = await post({ says });
    expect(body.data).toMatchObject({ askedAi: false, raw: '', escalate: true });
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('is for the admin only', async () => {
    const { post, generateContent } = setup({ auth: { ok: false, status: 403 } });
    expect((await post({ says: ['hi'] })).status).toBe(403);
    expect((await setup().post({ says: ['hi'] }, { headers: { origin: 'https://example.invalid' } })).status).toBe(403);
    expect((await setup().post({}, { method: 'GET' })).status).toBe(405);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ says: [] }], [{ says: ['  '] }], [{ says: 'hi' }], [{ says: ['a', 'b', 'c', 'd', 'e'] }], [{ says: ['x'.repeat(1001)] }], ['not json'], [null]])('refuses %j', async body => {
    const { post, generateContent } = setup();
    expect((await post(body)).status).toBe(400);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('brings in no code that sends, alerts or stores, and asks the AI like the WhatsApp bot', () => {
    const code = readFileSync('api/admin-bot-tryout.js', 'utf8');
    const imports = [...code.matchAll(/(?:from|import\()\s*'([^']+)'/g)].map(match => match[1]).sort();
    expect(imports).toEqual(['./_shared/admin-auth.js', './_shared/apiUsageRecorder.js', './_shared/auto-reply-center.js', './_shared/cors.js', './_shared/llm/index.js']);
    expect(code).toMatch(/role: 'chat', stage: 'bot-tryout',.*ledger: 'bot_tryout', noThinking: true/);
    expect(code).not.toMatch(/sendOnce|notifyOperator|\.collection\(/);
  });
});
