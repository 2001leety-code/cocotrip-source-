import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminReplyKoreanHandler, parseReplyKorean, translateAll } from '../../api/admin-reply-korean.js';
import { isForeign, missingNumbers, textLanguage } from '@/lib/replyKorean';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const answer = (value: unknown, finishReason = 'STOP') => ({ response: { candidates: [{ finishReason }], text: () => (typeof value === 'string' ? value : JSON.stringify(value)) } });
const model = (...answers: unknown[]) => { const generateContent = vi.fn(); for (const value of answers) generateContent.mockResolvedValueOnce(value); return { generateContent }; };

async function call({ method = 'POST', body, flag = true, admin = true, use = model() }: { method?: string; body?: unknown; flag?: boolean; admin?: boolean; use?: ReturnType<typeof model> }) {
  const db = createFakeFirestore(flag ? { 'admin_config/runtime_flags': { reply_korean_enabled: true } } : {});
  const handler = createAdminReplyKoreanHandler({
    authenticate: async () => (admin ? { ok: true, uid: 'op' } : { ok: false, status: 401, error: 'no' }),
    loadDb: async () => db, createModel: async () => use,
  } as unknown as Parameters<typeof createAdminReplyKoreanHandler>[0]);
  let status = 0;
  let text = '';
  await handler({ method, headers: {}, body }, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
  return { status, body: JSON.parse(text), use, db };
}

describe('답장의 한국어 뜻', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('관리자만, 켜졌을 때만 옮긴다', async () => {
    const body = { action: 'meaning', texts: ['Hello'] };
    expect((await call({ body, admin: false })).status).toBe(401);
    const off = await call({ body, flag: false });
    expect(off).toMatchObject({ status: 503, body: { code: 'REPLY_KOREAN_DISABLED' } });
    expect(off.use.generateContent).not.toHaveBeenCalled();
    expect((await call({ method: 'GET', flag: false })).body.data).toEqual({ enabled: false });
    expect((await call({ method: 'GET' })).body.data).toEqual({ enabled: true });
  });

  it('여러 글을 한 번에 옮기고, 빠진 글은 빠졌다고 답한다', async () => {
    const result = await call({ body: { action: 'meaning', texts: ['Hello', 'Bye', 'Third'] }, use: model(answer({ 1: '안녕하세요', 3: ' ' })) });
    expect(result.body.data.korean).toEqual(['안녕하세요', null, null]);
    expect(result.use.generateContent).toHaveBeenCalledTimes(1);
  });

  it('잘린 답과 모양이 틀린 답은 번역으로 쓰지 않는다', async () => {
    expect(await translateAll(['a'], 'Korean', async () => model(answer({ 1: '반만' }, 'MAX_TOKENS')))).toEqual([null]);
    expect(await translateAll(['a'], 'Korean', async () => model(answer('그냥 말')))).toEqual([null]);
  });

  it('한국어를 외국어로 바꾼 뒤 그 외국어 글을 다시 옮겨 준다', async () => {
    const result = await call({ body: { action: 'write', korean: '14시 30분에 봬요', language: 'en' }, use: model(answer({ 1: 'See you at 14:30.' }), answer({ 1: '14:30에 뵙겠습니다.' })) });
    expect(result.body).toEqual({ ok: true, data: { text: 'See you at 14:30.', korean: '14:30에 뵙겠습니다.' } });
    const second = String(result.use.generateContent.mock.calls[1][0]);
    expect(second).toContain('See you at 14:30.');
    expect(second).not.toContain('봬요'); // 쓴 글을 보여 주면 그대로 되돌려줘서 틀린 것이 안 보인다
  });

  it('바꾸기는 됐는데 뜻을 못 옮겼으면 뜻이 없다고 답한다', async () => {
    const use = model(answer({ 1: 'See you.' }));
    use.generateContent.mockRejectedValueOnce(new Error('down'));
    expect((await call({ body: { action: 'write', korean: '봬요', language: 'en' }, use })).body.data).toEqual({ text: 'See you.', korean: null });
  });

  it('실패와 하루 상한을 글 없이 코드로만 답하고, 아무것도 저장하지 않는다', async () => {
    const use = model();
    use.generateContent.mockRejectedValue(Object.assign(new Error('guest text here'), { code: 'LLM_DAILY_LIMIT' }));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await call({ body: { action: 'meaning', texts: ['guest text here'] }, use });
    expect(result).toMatchObject({ status: 503, body: { ok: false, code: 'LLM_DAILY_LIMIT' } });
    expect(JSON.stringify(result.body)).not.toContain('guest text');
    expect(spy).not.toHaveBeenCalled();
    expect(Object.keys(result.db.__dump())).toEqual(['admin_config/runtime_flags']);
  });

  it.each([
    [null], [{}], [{ action: 'meaning', texts: [] }], [{ action: 'meaning', texts: ['a', ''] }], [{ action: 'meaning', texts: Array(61).fill('a') }],
    [{ action: 'meaning', texts: ['a'.repeat(16_001)] }], [{ action: 'write', korean: '가', language: 'ko' }], [{ action: 'write', korean: '가', language: 'toString' }],
    [{ action: 'write', korean: '가'.repeat(4001), language: 'en' }], ['not json'],
  ])('받지 않는 모양 %#', (body) => expect(parseReplyKorean(body)).toBeNull());

  it('글의 말과 빠진 숫자', () => {
    expect([textLanguage('안녕하세요 John'), textLanguage('Hello'), textLanguage('ありがとう'), textLanguage('您好，谢谢')]).toEqual(['ko', 'en', 'ja', 'zh']);
    expect(['請問機場接送多少錢？', '您好，謝謝', '请问机场接送多少钱？', '你好'].map(textLanguage)).toEqual(['tw', 'tw', 'zh', 'zh']); // 대만 손님께 간체로 답하지 않는다
    expect(parseReplyKorean({ action: 'write', korean: '가', language: 'tw' })).toMatchObject({ language: 'tw' });
    expect([isForeign('👍 123'), isForeign('Hi'), isForeign('네')]).toEqual([false, true, false]);
    expect(missingNumbers('1월 5일 14:30, 1,200달러, 4명', '1월 5일 14:30에 1200달러, 3명')).toEqual(['4']);
  });
});
