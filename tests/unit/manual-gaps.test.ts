/** Questions the bot could not answer (2026-12-25). All guest texts are made up. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAdminManualGapsHandler } from '../../api/admin-manual-gaps.js';
import { listManualGaps } from '../../api/_shared/manual-gaps.js';
import { chatFailureReply, composeChatReply, loadChatEntries } from '../../api/_shared/support-chat.js';

const entries = loadChatEntries();
const gap = (ids: string, status: string, text = 'question') => composeChatReply({ raw: `CHECK | status=${status} | lang=en | money=no | entries=${ids}`, entries, customerText: text }).gap;

type Data = Record<string, unknown>;
function fakeDb(rows: Record<string, Data>) {
  const collection = (path: string) => ({
    doc: (id: string) => ({ get: async () => ({ id, exists: `${path}/${id}` in rows, data: () => rows[`${path}/${id}`] }), collection: (name: string) => collection(`${path}/${id}/${name}`) }),
    orderBy: () => ({ limit: (max: number) => ({ get: async () => ({
      docs: Object.keys(rows).filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).slice(0, max).map((key) => ({ id: key.slice(path.length + 1), data: () => rows[key] })) }) }) }),
  });
  return { collection } as never;
}

describe('what counts as a gap', () => {
  it('the manual had no answer, or only a part', () => {
    expect([gap('none', 'handoff'), gap('CAR-8', 'partial')]).toEqual([true, true]);
  });
  it('not an answered question, a price, a change, an emergency or a failed AI', () => {
    expect([gap('CAR-8', 'answer'), gap('CAR-6', 'answer'), gap('QUOTE-1', 'partial'), gap('none', 'handoff', 'I want a refund'), gap('none', 'handoff', 'I broke my leg'), gap('none', 'hello'),
      gap('NOPE-9', 'answer'), chatFailureReply('en', 'question').gap]).toEqual(Array(8).fill(false));
  });
});

describe('the list', () => {
  const rows = {
    'manual_gaps/m1': { sessionId: 's1', entries: ['CAR-8'], createdAtMs: 100 },
    'chat_sessions/s1/messages/m1': { text: 'Do you rent bikes?', textKo: '자전거를 빌려주나요?' },
    'manual_gaps/m2': { sessionId: 's1', entries: [], createdAtMs: 300 },
    'whatsapp_auto_replies/w1': { gap: true, entries: [], createdAtMs: 200 },
    'whatsapp_auto_replies/w2': { gap: false, entries: [], createdAtMs: 400 },
    'whatsapp_auto_replies/w3': { gap: true, entries: [], createdAtMs: 500 },
    // Stored without consent: the inbox does not show it, so the list does not either.
    'external_inbox_messages/w3': { channel: 'whatsapp', kind: 'text', text: 'no consent' },
  };
  const readWhatsApp = vi.fn(async (id: string) => (id === 'w1' ? { kind: 'text', text: '雨でも行きますか', textKo: '비가 와도 가나요?' } : null));
  it('newest first, Korean beside the original, and gone when the original is gone', async () => {
    const { items, more } = await listManualGaps(fakeDb(rows), { readWhatsApp: readWhatsApp as never });
    expect(items.map((item) => [item.source, item.text, item.textKo, item.entries])).toEqual([
      ['whatsapp', '雨でも行きますか', '비가 와도 가나요?', []], ['chat', 'Do you rent bikes?', '자전거를 빌려주나요?', ['CAR-8']]]);
    expect(more).toBe(true); // m2 and w3 are there, but cannot be shown: the list does not claim to be whole
    expect(readWhatsApp.mock.calls.map(([id]) => id).sort()).toEqual(['w1', 'w3']);
  });
  it('a WhatsApp message that the inbox may not show is not shown here', async () => {
    expect((await listManualGaps(fakeDb(rows))).items.map((item) => item.source)).toEqual(['chat']);
  });
  it('a question in several messages is one row with all of them, and a reply that did not go out answered nothing', async () => {
    const parts = {
      'whatsapp_auto_replies/a1': { gap: false, entries: [], createdAtMs: 100, sourceAtMs: 10, answeredBy: 'a3' },
      'whatsapp_auto_replies/a2': { gap: false, entries: [], createdAtMs: 110, sourceAtMs: 11, answeredBy: 'a3' },
      'whatsapp_auto_replies/a3': { gap: true, entries: ['CAR-8'], status: 'failed', createdAtMs: 120, sourceAtMs: 12, answeredBy: 'a3' },
    };
    const read = async (id: string) => ({ a1: { kind: 'text', text: 'Hello' }, a2: { kind: 'image', text: '' }, a3: { kind: 'text', text: 'Do you rent bikes at 경복궁?', textKo: '경복궁에서 자전거를 빌려주나요?' } })[id];
    const { items, more } = await listManualGaps(fakeDb(parts), { readWhatsApp: read as never });
    expect(items).toMatchObject([{ id: 'a3', text: 'Hello\nDo you rent bikes at 경복궁?', textKo: 'Hello\n경복궁에서 자전거를 빌려주나요?', entries: [] }]);
    expect(more).toBe(false);
    const sent = { ...parts, 'whatsapp_auto_replies/a3': { ...parts['whatsapp_auto_replies/a3'], status: 'sent' } };
    expect((await listManualGaps(fakeDb(sent), { readWhatsApp: read as never })).items[0].entries).toEqual(['CAR-8']);
  });
  it('a WhatsApp message that could not be read fails the list, so a shorter list never looks complete', async () => {
    await expect(listManualGaps(fakeDb(rows), { readWhatsApp: (async () => { throw new Error('TIMEOUT'); }) as never })).rejects.toThrow('TIMEOUT');
  });
  it('the row itself holds no guest text, and is deleted with the chat', () => {
    const relay = readFileSync('api/_shared/chat-relay.js', 'utf8');
    expect(relay).toContain("collection('manual_gaps').doc(msgRef.id).set({ schemaVersion: 1, sessionId, entries: gap.entries, createdAtMs: Date.now() })");
    expect(readFileSync('api/_crons/privacy-retention-sweep.js', 'utf8')).toContain("bySession('manual_gaps')");
  });
  it('admins only, reads only', async () => {
    const call = async (method: string, auth: Data) => {
      const loadDb = vi.fn(async () => fakeDb(rows));
      let status = 0; let body = '';
      await createAdminManualGapsHandler({ authenticate: (async () => auth) as never, loadDb: loadDb as never })({ method, headers: {} } as never,
        { writeHead: (code: number) => { status = code; }, end: (text: string) => { body = text; } } as never);
      return { status, read: loadDb.mock.calls.length, count: body ? JSON.parse(body).data?.items.length : 0 };
    };
    expect(await call('GET', { ok: false, status: 403 })).toMatchObject({ status: 403, read: 0 });
    expect(await call('POST', { ok: true, uid: 'a' })).toMatchObject({ status: 405, read: 0 });
    expect(await call('GET', { ok: true, uid: 'a' })).toMatchObject({ status: 200, count: 1 });
  });
});
