/**
 * 2027-01-04 부터, 시작 글 없이 온 첫 글로 상담을 열어도 되는가 (처리방침 제1조 2027-01-04 판).
 * 건강, 장애, 식사, 종교 이야기로 알아본 첫 글은 저장하지 않고 시작 단추가 든 안내만 보낸다(whatsapp-start-guide.js): 이런 정보는 따로 동의를 받는다.
 * STOP 으로 끝낸 손님은 whatsapp-support-sessions.js 가 막는다. 급한 글이면 어느 길로 가도 손님은 119·112 를 읽고 운영자는 알림을 받는다.
 */
import { namesCare } from './auto-reply-center.js';
import { sessionDocId } from './whatsapp-support-sessions.js';

// The same two minutes in which the bot takes the next message as more of the same (CONTINUES_MS in whatsapp-auto-reply.js).
const CONTINUES_MS = 2 * 60_000;
// When a guest wrote such a message, by the hash of the number, in this instance's memory only: the rest of the sentence often comes right after it.
const careAt = new Map();

/** @returns {(message: { accountId: string, sender: string }) => boolean} judged over everything that one guest sent in this delivery */
export function plainStartOf(messages, nowMs) {
  const texts = new Map();
  for (const { sender, accountId, text } of messages) {
    const key = sessionDocId(accountId, sender);
    texts.set(key, [...(texts.get(key) || []), text || '']);
  }
  for (const [key, own] of texts) {
    if (!namesCare(own.join('\n'))) continue;
    careAt.delete(key);
    careAt.set(key, nowMs);
    while (careAt.size > 500) careAt.delete(careAt.keys().next().value);
  }
  return ({ accountId, sender }) => nowMs - (careAt.get(sessionDocId(accountId, sender)) || -Infinity) > CONTINUES_MS;
}
