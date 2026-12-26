/**
 * Astra 2026-12-23: "we will get back to you" may be said only when the message really reached the team and the
 * team's answer can find its way back. Otherwise the guest gets the public WhatsApp line at once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ notify: vi.fn(), record: vi.fn(), save: vi.fn(), korean: vi.fn(), generate: vi.fn(), capture: vi.fn() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => null }));
vi.mock('../../api/_shared/llm/index.js', () => ({ resolveLlmApiKey: () => 'k', createLlmModel: () => ({ modelId: 'm', generateContent: mocks.generate }) }));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: vi.fn() }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: mocks.notify }));
vi.mock('../../api/_shared/chat-relay.js', () => ({ recordInquiryMessage: mocks.record, saveChatMessage: mocks.save, saveChatMessageKorean: mocks.korean }));
vi.mock('../../api/_shared/translator.js', () => ({ detectAndTranslate: async () => ({ sourceLang: 'en', isOriginal: false, translation: '번역' }) }));
vi.mock('../../api/_shared/sentry.js', () => ({ wrapHandler: (h: unknown) => h, captureError: mocks.capture }));
vi.mock('../../api/_shared/chat-session-auth.js', () => ({ resolveChatSessionForPost: async () => ({ ok: true, sessionId: 's1', uid: null, ownerFields: {} }) }));

const { default: handler } = await import('../../api/chat.js');
const { HANDOFF_REPLY, WHILE_WAITING } = await import('../../api/_shared/support-chat.js');
const { COCOTRIP_WHATSAPP_URL } = await import('../../src/lib/charterFirst.js');

const model = (text: string) => ({ response: { text: () => text, candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] } });
async function send(message = 'Do you know a good hiking trail?') {
  let body = '';
  const res = { writeHead: vi.fn(), setHeader: vi.fn(), end: (text: string) => { body = text; } };
  await (handler as unknown as (req: unknown, res: unknown) => Promise<void>)({ method: 'POST', headers: {}, body: { message, language: 'en' } }, res);
  return JSON.parse(body).data as { reply: string; escalated: boolean };
}
const aiSaved = () => mocks.save.mock.calls.map(([row]) => row).filter((row) => row.from === 'ai').map((row) => row.text);

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.generate.mockResolvedValue(model('CHECK | status=handoff | lang=en | money=no | entries=none'));
  mocks.notify.mockResolvedValue({ ok: true, messageId: 7 });
  mocks.record.mockResolvedValue(true);
  mocks.save.mockResolvedValue('m1');
  mocks.capture.mockResolvedValue(undefined);
});

describe('hand-over', () => {
  it('arrived: the team will answer', async () => {
    expect(await send()).toMatchObject({ reply: `${HANDOFF_REPLY.en}\n\n${WHILE_WAITING.en}`, escalated: true });
    expect(aiSaved()).toEqual([`${HANDOFF_REPLY.en}\n\n${WHILE_WAITING.en}`]);
    // The manual had no answer: listed for the operator, with the Korean text beside the guest's message.
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ from: 'customer', gap: { entries: [] } });
    expect(mocks.korean).toHaveBeenCalledWith({ sessionId: 's1', messageId: 'm1', textKo: '번역' });
    expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'ai', staffNeeded: true }));
  });
  it('a failed Korean save changes nothing for the guest', async () => {
    mocks.korean.mockRejectedValue(new Error('down'));
    expect(await send()).toMatchObject({ reply: `${HANDOFF_REPLY.en}\n\n${WHILE_WAITING.en}`, escalated: true });
  });
  it.each<[string, () => void]>([
    ['the alert was refused', () => mocks.notify.mockResolvedValue({ ok: false, error: 'x' })],
    ['the alert went out without an id', () => mocks.notify.mockResolvedValue({ ok: true })],
    ['the alert threw', () => mocks.notify.mockRejectedValue(new Error('down'))],
    ['the link back to the guest was not saved', () => mocks.record.mockResolvedValue(false)],
    ['saving the link threw', () => mocks.record.mockRejectedValue(new Error('down'))],
    ['the AI and the alert both failed', () => { mocks.generate.mockRejectedValue(new Error('down')); mocks.notify.mockResolvedValue({ ok: false }); }],
  ])('did not arrive (%s): WhatsApp line, no promise, recorded', async (_name, fail) => {
    fail();
    const result = await send();
    expect(result.reply).toContain(COCOTRIP_WHATSAPP_URL);
    expect(result.reply).not.toContain(HANDOFF_REPLY.en);
    expect(result.escalated).toBe(false);
    expect(aiSaved()).toEqual([result.reply]);
    expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ message: 'chat hand-over not delivered' }), expect.anything());
  });
  it('the AI failed but the alert arrived: the team will answer', async () => {
    mocks.generate.mockRejectedValue(new Error('down'));
    expect(await send()).toMatchObject({ reply: `${HANDOFF_REPLY.en}\n\n${WHILE_WAITING.en}`, escalated: true });
  });
  it('an accident report that did not arrive keeps 119 and 112 and promises no call', async () => {
    mocks.generate.mockResolvedValue(model('CHECK | status=answer | lang=en | money=no | entries=INFO-6'));
    mocks.notify.mockResolvedValue({ ok: false });
    const { reply } = await send('We had an accident');
    expect(reply).toMatch(/119.*112/);
    expect(reply).toContain(COCOTRIP_WHATSAPP_URL);
    expect(reply).not.toMatch(/team will contact/i);
  });
  it('a complete answer does not change when the alert fails', async () => {
    mocks.generate.mockResolvedValue(model('CHECK | status=answer | lang=en | money=no | entries=CAR-8'));
    mocks.notify.mockResolvedValue({ ok: false });
    const result = await send('Is there WiFi in the van?');
    expect(result.reply).not.toContain('could not pass');
    expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'ai', staffNeeded: false }));
    expect(result.escalated).toBe(false);
  });
});
