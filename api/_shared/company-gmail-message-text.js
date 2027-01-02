/**
 * 회사 메일 1통의 새 글 앞부분 (메일 AI 초안, 2026-12-10). 관리자가 "AI 초안" 단추를 누를 때만 부른다.
 * 읽기 전용 토큰(gmailClient, gmail.readonly 하나만)으로 messages.get 1번. 저장 0 · 로그에 본문 0 · 첨부 API 0.
 * 스레드 옛 글·서명은 규칙으로 뺀다(못 빼는 꼴이 있을 수 있다). 첨부는 "있다/없다"만 본다.
 * AI 에 보내는 칸을 바꾸면 src/pages/Privacy.tsx:95-98 (처리방침 안쪽 기준)부터 본다.
 *
 * 글자셋 (12/10 실측: 회사 메일 120일 400통 중 utf-8/us-ascii 아닌 글 0개) — 두 모양 다 맞게 푼다:
 * ESC 바이트가 있으면 iso-2022-jp → 아니면 utf-8(fatal) → 실패하면 머리말 charset → 그래도 실패면 latin1.
 */
import { gmailClient } from './company-gmail-inbox.js';

export const EMAIL_BODY_MAX_CHARS = 1000;

function bytesOf(data) {
  return typeof data === 'string' && data ? Buffer.from(data, 'base64url') : null;
}

function charsetOf(part) {
  const header = Array.isArray(part.headers)
    ? part.headers.find(item => item && typeof item.name === 'string' && item.name.toLowerCase() === 'content-type') : null;
  const match = header && typeof header.value === 'string' ? header.value.match(/charset\s*=\s*"?([A-Za-z0-9._:-]+)"?/i) : null;
  return match ? match[1] : '';
}

export function decodeBodyBytes(bytes, charset) {
  const tries = [...(bytes.includes(0x1b) ? ['iso-2022-jp'] : []), 'utf-8', ...(charset ? [charset] : [])];
  for (const label of tries) {
    try { return new TextDecoder(label, { fatal: true }).decode(bytes); } catch { /* next label */ }
  }
  return new TextDecoder('latin1').decode(bytes);
}

// Depth-first, like a mail reader: the first plain-text part is the newest message, not a forwarded copy.
function walk(part, found) {
  if (!part || typeof part !== 'object') return;
  const mimeType = typeof part.mimeType === 'string' ? part.mimeType.toLowerCase() : '';
  if (typeof part.filename === 'string' && part.filename) { found.hasAttachment = true; return; }
  const body = part.body && typeof part.body === 'object' ? part.body : {};
  // For the automatic reply: a second text of its own, a part without a file name that is no text, or a text marked as an attachment. Which of them the
  // guest means is then a person's call. The parts themselves are read as before.
  if (!mimeType.startsWith('multipart/') && (!['text/plain', 'text/html'].includes(mimeType) || body.attachmentId || found[mimeType.slice(5)]
    || (Array.isArray(part.headers) && part.headers.some(item => /^content-disposition$/i.test(item?.name || '') && /^\s*attachment/i.test(item?.value || ''))))) found.unclear = true;
  if (mimeType === 'text/plain' && !found.plain) found.plain = { data: body.data, charset: charsetOf(part) };
  if (mimeType === 'text/html' && !found.html) found.html = { data: body.data, charset: charsetOf(part) };
  if (Array.isArray(part.parts)) for (const child of part.parts) walk(child, found);
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function htmlToText(html) {
  // Cut at the first quoted block: everything after it is the old thread.
  const quote = html.search(/<blockquote\b|<[^>]+\bclass\s*=\s*["'][^"']*\bgmail_quote\b/i);
  return (quote >= 0 ? html.slice(0, quote) : html)
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|table)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (entity, name) => {
      const lower = name.toLowerCase();
      if (!lower.startsWith('#')) return ENTITIES[lower] || entity;
      const code = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number(lower.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    });
}

// Lines that start the old thread (cut from here) in the languages we answer in.
const QUOTE_HEAD = [
  /^-{2,}\s*(?:Original Message|Forwarded message|원본 메시지|전달된 메시지|전달된 메일|元のメッセージ|転送メッセージ|転送されたメッセージ|原始邮件|原始郵件|转发的邮件|轉寄的郵件|轉發的郵件)\s*-{2,}\s*$/i,
  /^Begin forwarded message:\s*$/i,
  /^_{20,}\s*$/,
  /님이 작성:\s*$/,
  /^\d{4}年\d{1,2}月\d{1,2}日.*[:：]\s*$/,
  /(?:書きました|のメール|のメッセージ)\s*[:：]\s*$/,
  /(?:写道|寫道)\s*[:：]\s*$/,
];

/** A former mail or a forwarded one stands in the text, whether or not stripQuotesAndSignature takes all of it out. */
const holdsFormerMail = raw => /^On\b.{0,200}\n?.{0,200}\bwrote:\s*$/m.test(raw) || raw.split('\n').some(line => /^\s*>/.test(line) || QUOTE_HEAD.some(pattern => pattern.test(line.trim())));

const SIGNATURE_MARK = /^--\s*$/;
/** What stands below the first signature mark. A signature, or words that the guest wrote there. */
const belowSignature = raw => {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const mark = lines.findIndex(line => SIGNATURE_MARK.test(line.trim()));
  return mark < 0 ? '' : lines.slice(mark + 1).join('\n').trim();
};
/** The words alone, for "do the plain part and the HTML part say the same?": without spaces, line ends and the marks that a mail program adds. */
const wordsOnly = text => text.normalize('NFKC').replace(/[\s*_\u200b-\u200f\u2060\ufeff]+/g, '');

export function stripQuotesAndSignature(input) {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd(); // not /\s+$/: that regex is quadratic on long blank runs
    const trimmed = line.trim();
    if (SIGNATURE_MARK.test(trimmed)) break; // signature separator "-- "
    if (QUOTE_HEAD.some(pattern => pattern.test(trimmed))) break;
    // "On Mon, 9 Dec 2026 ... <x@y> wrote:" may wrap onto the next line.
    if (/^On\b/.test(trimmed) && /\bwrote:\s*$/.test(`${trimmed} ${(lines[index + 1] || '').trim()}`)) break;
    if (/^>/.test(trimmed)) continue;
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * @param {{ env: object, config: object, fetchImpl: Function, now: Function, deadline: number,
 *   source: { providerMessageId: string, providerThreadId: string, sourceAtMs: number }, get?: Function, evidence?: boolean, maxChars?: number }} input
 *   get = a gmailClient that the caller already opened. evidence = also what the automatic reply judges (email-auto-reply.js): the headers, the
 *   labels, the words before anything was taken out, and whether a former mail stands below.
 * @returns {Promise<{ text: string, cut: boolean, hasAttachment: boolean, headers?: Array<{ name: string, value: string }>, labelIds?: string[], whole?: string, below?: string, quoted?: boolean, unclear?: boolean, differs?: boolean } | null>} null = not this message.
 *   whole = the words of the plain part and of the HTML part; below = what stands under the signature mark, which text leaves out;
 *   unclear = more than one text, or parts we cannot tell apart; differs = the plain part and the HTML part do not say the same.
 *   text '' = read fine, but nothing new (only quotes, a bare forward or attachments): the caller must not call the AI.
 * Throws the gmailClient error codes (READONLY_SCOPE_REQUIRED, GMAIL_TIMEOUT, ...). The caller falls back to the snippet.
 */
export async function readCompanyGmailMessageText({ env, config, fetchImpl, now, deadline, source, get: opened = null, evidence = false, maxChars = EMAIL_BODY_MAX_CHARS }) {
  const get = opened || await gmailClient(env, config, fetchImpl, { now, deadline });
  const message = await get(`messages/${encodeURIComponent(source.providerMessageId)}`,
    [['format', 'full'], ['fields', `id,threadId,internalDate,${evidence ? 'labelIds,' : ''}payload`]], 'message');
  // Same-message check (like the sweep): a different or replaced message is never used.
  if (!message || message.id !== source.providerMessageId || message.threadId !== source.providerThreadId
    || typeof message.internalDate !== 'string' || Number(message.internalDate) !== source.sourceAtMs) return null;
  const found = { plain: null, html: null, hasAttachment: false, unclear: false };
  walk(message.payload, found);
  const plainBytes = found.plain ? bytesOf(found.plain.data) : null;
  const htmlBytes = (!plainBytes || evidence) && found.html ? bytesOf(found.html.data) : null;
  const html = htmlBytes ? decodeBodyBytes(htmlBytes, found.html.charset) : '';
  const raw = plainBytes ? decodeBodyBytes(plainBytes, found.plain.charset) : htmlToText(html);
  const other = plainBytes && html ? htmlToText(html) : '';
  const whole = other ? `${raw}\n${other}` : raw;
  const proof = evidence ? { headers: Array.isArray(message.payload?.headers) ? message.payload.headers : [], labelIds: Array.isArray(message.labelIds) ? message.labelIds : [],
    whole: whole.slice(0, 20_000), below: belowSignature(raw), unclear: found.unclear || whole.length > 20_000, differs: Boolean(plainBytes && html) && wordsOnly(raw) !== wordsOnly(other), quoted: /<blockquote\b|gmail_quote/i.test(html) || holdsFormerMail(raw) } : {};
  const clean = Array.from(stripQuotesAndSignature(raw)).filter(character => {
    const code = character.charCodeAt(0);
    return !((code < 32 && code !== 9 && code !== 10) || code === 127);
  }).join('').trim();
  // Never fall back to the stored snippet here: it starts with the very quote or forward head that was removed.
  if (!clean) return { text: '', cut: false, hasAttachment: found.hasAttachment, ...proof };
  const cut = clean.length > maxChars;
  const text = cut ? clean.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, '') : clean;
  return { text, cut, hasAttachment: found.hasAttachment, ...proof };
}
