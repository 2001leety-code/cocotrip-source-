/**
 * 2027-01-04 부터, 시작 글 없이 온 첫 글로 상담을 열어도 되는가 (처리방침 제1조 2027-01-04 판).
 * 건강, 장애, 식사, 종교 이야기로 알아본 글은 단추를 누르기 전에는 저장하지 않고 시작 단추가 든 안내만 보낸다(whatsapp-start-guide.js): 이런 정보는
 * 따로 동의를 받는다. "Hi" 로 이미 열린 상담에서도 같다. STOP 으로 끝낸 손님은 whatsapp-support-sessions.js 가 막는다.
 * 급한 글이면 어느 길로 가도 손님은 119·112 를 읽고 운영자는 알림을 받는다.
 */
import { AUTO_CHANNELS, AUTO_REPLY_COUNTERS, counterIds, namesCare } from './auto-reply-center.js';
import { sessionDocId } from './whatsapp-support-sessions.js';

// The same two minutes in which the bot takes the next message as more of the same (CONTINUES_MS in whatsapp-auto-reply.js).
const CONTINUES_MS = 2 * 60_000;
// ponytail: this instance's memory only. The rest of the sentence often comes right after such a message. When another instance gets it, it is judged by its own
// words, which name nothing then. A record of who wrote about health would be worse than that.
const careAt = new Map();

/** @returns {(message: { accountId: string, sender: string }) => boolean} judged over everything that one guest sent in this delivery */
export function sensitiveOf(messages, nowMs) {
  for (const [key, at] of careAt) if (nowMs - at > CONTINUES_MS) careAt.delete(key);
  const texts = new Map();
  for (const { sender, accountId, text } of messages) {
    const key = sessionDocId(accountId, sender);
    texts.set(key, [...(texts.get(key) || []), text || '']);
  }
  for (const [key, own] of texts) if (namesCare(own.join('\n'))) careAt.set(key, nowMs);
  while (careAt.size > 500) careAt.delete(careAt.keys().next().value);
  return ({ accountId, sender }) => careAt.has(sessionDocId(accountId, sender));
}

const ROOM = 10; // replies that other guests may take while this message is on its way
/** The first reply tells the guest what is stored. On a day or in a month when none is left, nothing is stored without the button. */
export async function replyIsLeft(db, nowMs) {
  const { day, month } = AUTO_CHANNELS.whatsapp.limits;
  const used = await Promise.all(counterIds('whatsapp', nowMs).map(async id => (await db.collection(AUTO_REPLY_COUNTERS).doc(id).get()).data()?.count || 0));
  return used[0] + ROOM <= day && used[1] + ROOM <= month;
}
