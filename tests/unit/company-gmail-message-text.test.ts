/**
 * 회사 메일 본문 읽기 (메일 AI 초안, 2026-12-10). 실제 Gmail 호출 0 — fetch 는 가짜.
 * 글자셋 실측(12/10): 회사 메일 120일 400통 중 utf-8/us-ascii 아닌 글 0개 → 두 모양(원래 바이트 / utf-8 로 바뀐 것) 다 시험.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCompanyGmailMessageText } from '../../api/_shared/company-gmail-message-text.js';

const NOW = Date.parse('2026-12-10T03:00:00.000Z');
const SOURCE = { providerMessageId: 'msg-synthetic-1', providerThreadId: 'thread-synthetic-1', sourceAtMs: NOW - 60_000 };
const ENV = { COMPANY_GMAIL_INBOX_CLIENT_ID: 'id', COMPANY_GMAIL_INBOX_CLIENT_SECRET: 'secret', COMPANY_GMAIL_INBOX_REFRESH_TOKEN: 'refresh' };
const CONFIG = { envPrefix: 'COMPANY_GMAIL_INBOX_' };
const READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const b64 = (input: string | Uint8Array) => Buffer.from(input).toString('base64url');
type Part = Record<string, unknown>;
const plain = (data: string | Uint8Array, charset = 'UTF-8'): Part => ({ mimeType: 'text/plain', filename: '',
  headers: [{ name: 'Content-Type', value: `text/plain; charset="${charset}"` }], body: { data: b64(data) } });
const html = (data: string): Part => ({ mimeType: 'text/html', filename: '',
  headers: [{ name: 'Content-Type', value: 'text/html; charset=UTF-8' }], body: { data: b64(data) } });

function gmail(payload: Part, overrides: Record<string, unknown> = {}, scope = READONLY) {
  const urls: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    urls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'synthetic-token', token_type: 'Bearer', scope }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: SOURCE.providerMessageId, threadId: SOURCE.providerThreadId,
      internalDate: String(SOURCE.sourceAtMs), payload, ...overrides }), { status: 200 });
  });
  return { fetchImpl, urls };
}

function read(fetchImpl: unknown, deadline = NOW + 6000) {
  return readCompanyGmailMessageText({ env: ENV, config: CONFIG, fetchImpl, now: () => NOW, deadline, source: SOURCE });
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('company Gmail message text', () => {
  it('reads one text/plain message with the read-only token (format=full, two requests)', async () => {
    const { fetchImpl, urls } = gmail(plain('Hello, is the DMZ tour open on Friday?'));
    expect(await read(fetchImpl)).toEqual({ text: 'Hello, is the DMZ tour open on Friday?', cut: false, hasAttachment: false });
    expect(urls).toHaveLength(2);
    const url = new URL(urls[1]);
    expect(url.pathname).toBe('/gmail/v1/users/me/messages/msg-synthetic-1');
    expect(url.searchParams.get('format')).toBe('full');
    expect(url.searchParams.get('fields')).toBe('id,threadId,internalDate,payload');
  });

  it('prefers text/plain inside multipart/alternative', async () => {
    const { fetchImpl } = gmail({ mimeType: 'multipart/alternative', filename: '', parts: [plain('plain body'), html('<p>html body</p>')] });
    expect((await read(fetchImpl))?.text).toBe('plain body');
  });

  it('uses HTML text only when there is no plain part, without blockquote or gmail_quote', async () => {
    const quoted = '<div dir="ltr">Can we add Nami Island?<br>Thanks &amp; regards</div><div class="gmail_quote"><div class="gmail_attr">On Mon wrote:</div><blockquote>old thread</blockquote></div>';
    expect((await read(gmail({ mimeType: 'multipart/alternative', parts: [html(quoted)] }).fetchImpl))?.text)
      .toBe('Can we add Nami Island?\nThanks & regards');
    const blockquote = '<p>New question &#8211; price?</p><blockquote type="cite"><p>old price question</p></blockquote>';
    expect((await read(gmail(html(blockquote)).fetchImpl))?.text).toBe('New question – price?');
  });

  it.each([
    ['Korean', '안녕하세요. 다음 주 서울 투어 가능할까요?'],
    ['Japanese', 'こんにちは。来週のソウルツアーは可能ですか？'],
    ['Chinese', '你好，下周的首尔之旅可以吗？'],
  ])('decodes UTF-8 %s', async (_label, sample) => {
    expect((await read(gmail(plain(sample)).fetchImpl))?.text).toBe(sample);
  });

  it('decodes ISO-2022-JP in both shapes: the original bytes and bytes Gmail already turned into UTF-8', async () => {
    // "こんにちは" as ISO-2022-JP: ESC $ B ... ESC ( B
    const original = Uint8Array.from([0x1b, 0x24, 0x42, 0x24, 0x33, 0x24, 0x73, 0x24, 0x4b, 0x24, 0x41, 0x24, 0x4f, 0x1b, 0x28, 0x42]);
    expect((await read(gmail(plain(original, 'ISO-2022-JP')).fetchImpl))?.text).toBe('こんにちは');
    expect((await read(gmail(plain('こんにちは', 'ISO-2022-JP')).fetchImpl))?.text).toBe('こんにちは');
  });

  it('falls back to the header charset (EUC-KR original bytes) and then latin1', async () => {
    expect((await read(gmail(plain(Uint8Array.from([0xbe, 0xc8, 0xb3, 0xe7]), 'EUC-KR')).fetchImpl))?.text).toBe('안녕');
    expect((await read(gmail(plain(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]), 'x-unknown')).fetchImpl))?.text).toBe('café');
  });

  it.each([
    ['English reply header (wrapped)', 'On Mon, Dec 9, 2026 at 10:00 AM Synthetic Person <person@example.invalid>\nwrote:\n> old'],
    ['Outlook original', '-----Original Message-----\nFrom: someone'],
    ['Gmail forward', '---------- Forwarded message ---------\nFrom: someone'],
    ['Korean reply header', '2026년 12월 9일 (월) 오전 10:00, 홍길동 <person@example.invalid>님이 작성:\n> 이전 글'],
    ['Japanese reply header', '2026年12月9日(月) 10:00 山田 <person@example.invalid>:\n> 前のメール'],
    ['Chinese reply header', 'Synthetic <person@example.invalid> 于2026年12月9日周一 10:00写道：\n> 以前的邮件'],
    ['signature', '-- \nSynthetic Person\n+82 10 0000 0000'],
  ])('drops the old thread after a %s', async (_label, tail) => {
    expect((await read(gmail(plain(`New question here.\n\n${tail}\nold text`)).fetchImpl))?.text).toBe('New question here.');
  });

  it('drops quoted ">" lines but keeps the new lines around them', async () => {
    expect((await read(gmail(plain('> quoted old line\nMy answer: yes\n>> older')).fetchImpl))?.text).toBe('My answer: yes');
  });

  it('returns empty text when nothing new is left (the endpoint answers 409, never the snippet)', async () => {
    expect(await read(gmail(plain('> only a quote\n> nothing new')).fetchImpl)).toEqual({ text: '', cut: false, hasAttachment: false });
    expect(await read(gmail({ mimeType: 'multipart/mixed', parts: [{ mimeType: 'application/pdf', filename: 'a.pdf', body: { attachmentId: 'att' } }] }).fetchImpl)).toEqual({ text: '', cut: false, hasAttachment: true });
  });

  it('returns empty text for a bare forward (no forward head, name or address is kept)', async () => {
    const forward = '---------- Forwarded message ---------\nFrom: Synthetic Partner <synthetic-partner@example.invalid>\nDate: Wed, 9 Dec 2026\nSubject: Tour\n\nCan we book 3 people?';
    expect(await read(gmail(plain(forward)).fetchImpl)).toEqual({ text: '', cut: false, hasAttachment: false });
  });

  it('keeps the first 1,000 characters and says it was cut', async () => {
    const result = await read(gmail(plain('가'.repeat(1500))).fetchImpl);
    expect(result?.text).toHaveLength(1000);
    expect(result?.cut).toBe(true);
  });

  it('reports an attachment by filename only and never calls the attachment API', async () => {
    const { fetchImpl, urls } = gmail({ mimeType: 'multipart/mixed', parts: [plain('Passport copy attached.'),
      { mimeType: 'image/jpeg', filename: 'passport.jpg', body: { attachmentId: 'att-1', size: 1000 } }] });
    expect(await read(fetchImpl)).toEqual({ text: 'Passport copy attached.', cut: false, hasAttachment: true });
    expect(urls).toHaveLength(2);
    expect(urls.some(url => url.includes('/attachments'))).toBe(false);
  });

  it.each([
    ['id', { id: 'msg-other' }],
    ['threadId', { threadId: 'thread-other' }],
    ['internalDate', { internalDate: String(SOURCE.sourceAtMs + 1) }],
  ])('returns null when Gmail answers with a different message (%s)', async (_label, overrides) => {
    expect(await read(gmail(plain('other mail'), overrides).fetchImpl)).toBeNull();
  });

  it('refuses a token that is not gmail.readonly only, before reading any message', async () => {
    const { fetchImpl, urls } = gmail(plain('x'), {}, `${READONLY} https://www.googleapis.com/auth/gmail.send`);
    await expect(read(fetchImpl)).rejects.toThrow('READONLY_SCOPE_REQUIRED');
    expect(urls).toHaveLength(1);
  });

  it('gives up at the deadline when Gmail does not answer', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(() => new Promise<Response>(() => {}));
    const pending = read(fetchImpl);
    const settled = expect(pending).rejects.toThrow('GMAIL_TIMEOUT');
    await vi.advanceTimersByTimeAsync(6000);
    await settled;
  });
});
