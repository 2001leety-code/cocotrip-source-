/**
 * WhatsApp 시작 단추의 id 에 손님 질문을 담고 꺼낸다 (whatsapp-start-guide.js 가 보내고 whatsapp-inbox.js 가 읽는다).
 * 질문을 저장하지 않고도, 손님이 단추를 누른 뒤 다시 적지 않게 하려는 것이다.
 */
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { supportCommand } from './whatsapp-support-sessions.js';

export const BUTTON_ID_MAX = 256; // developers.facebook.com, interactive reply buttons (read 2026-12-27)
const PREFIX = 'ct-start.';
const MAX_TEXT = 4000;
const CODECS = {
  u: { pack: text => Buffer.from(text, 'utf8'), open: bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes) },
  // Two bytes a letter: the shortest form of most Korean, Japanese and Chinese questions.
  w: { pack: text => Buffer.from(text, 'utf16le'), open: bytes => new TextDecoder('utf-16le', { fatal: true }).decode(bytes) },
  b: { pack: text => brotliCompressSync(Buffer.from(text, 'utf8')), open: bytes => new TextDecoder('utf-8', { fatal: true }).decode(brotliDecompressSync(bytes, { maxOutputLength: MAX_TEXT * 4 })) },
};

/** The id of the start button. carried = the question is in it, whole; otherwise the guest is asked to send it once more. */
export function startButton(text) {
  const question = typeof text === 'string' ? text.trim() : '';
  if (question && question.length <= MAX_TEXT) {
    const ids = Object.entries(CODECS).map(([key, codec]) => `${PREFIX}${key}.${codec.pack(question).toString('base64url')}`);
    const id = ids.sort((a, b) => a.length - b.length)[0];
    if (id.length <= BUTTON_ID_MAX && readStartButtonId(id) === question) return { id, carried: true };
  }
  return { id: `${PREFIX}0`, carried: false };
}

function readStartButtonId(id) {
  const [, key, body] = /^ct-start\.([uwb])\.([A-Za-z0-9_-]+)$/.exec(id) || [];
  if (!key) return '';
  try {
    const text = CODECS[key].open(Buffer.from(body, 'base64url'));
    // A command never travels in a button, so nobody can end or open a chat with a question.
    return text.trim() && text.length <= MAX_TEXT && supportCommand('text', text) === 'message' ? text : '';
  } catch { return ''; }
}

/** The guest's tap on our own button, or null for every other message. text = the question it carries, '' when it carries none. */
export function readStartButton(incoming) {
  const reply = incoming?.type === 'interactive' && incoming.interactive?.type === 'button_reply' ? incoming.interactive.button_reply : null;
  const id = typeof reply?.id === 'string' && reply.id.length <= BUTTON_ID_MAX && reply.id.startsWith(PREFIX) ? reply.id : '';
  return id ? { text: readStartButtonId(id) } : null;
}
