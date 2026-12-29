/**
 * 가르칠 질문: 봇이 못 답한 질문(manual-gaps.js)에, 태윤 님이 그 뒤에 손님께 쓴 답을 붙여 보여 준다. 읽기만 한다.
 *
 * 손님 글도 태윤 님의 답도 옮겨 적지 않는다. 읽을 때마다 원래 자리에서 찾으므로 원문이 지워지면 여기서도 사라진다.
 * 가르쳤거나 넘긴 질문이라는 표시(teach)는 그 질문의 줄에 적는다: 줄이 지워질 때 함께 지워지고, 배운 답에는 손님 자리가 남지 않는다.
 */
import { AUTO_REPLIES } from './auto-reply-center.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from './external-inbox-reply-workflow.js';
import { MANUAL_GAPS, listManualGaps } from './manual-gaps.js';
import { protectedTopic } from './teach-checks.js';

export const TEACH_SOURCES = { chat: MANUAL_GAPS, whatsapp: AUTO_REPLIES, email: AUTO_REPLIES, instagram: AUTO_REPLIES };
const DOC_ID = /^[A-Za-z0-9_-]{1,200}$/;
/** 'chat:문서번호' → 그 줄. 모양이 아니면 null. */
export function teachSource(key) {
  const [source, id] = String(key || '').split(/:(.*)/s);
  return Object.hasOwn(TEACH_SOURCES, source) && DOC_ID.test(id || '') ? { source, id } : null;
}
export const teachRef = (db, { source, id }) => db.collection(TEACH_SOURCES[source]).doc(id);

const text = (value, max = 4000) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const timeMs = value => (Number.isFinite(value) ? value : typeof value?.toMillis === 'function' ? value.toMillis() : value instanceof Date ? value.getTime() : 0);

/** 그 질문 뒤에 담당자가 처음 이어서 쓴 글들. 채팅은 번역돼 나갔을 수 있어 처음 쓴 한국어(originalText)를 먼저 본다. */
async function chatReply(db, sessionId, questionId) {
  const session = db.collection('chat_sessions').doc(sessionId);
  const [snapshot, talk] = await Promise.all([session.collection('messages').orderBy('ts', 'desc').limit(80).get(), session.get()]);
  const messages = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort((a, b) => timeMs(a.ts) - timeMs(b.ts));
  const at = messages.findIndex(message => message.id === questionId);
  const after = at === -1 ? [] : messages.slice(at + 1);
  const first = after.findIndex(message => message.from === 'admin');
  const mine = [];
  for (const message of first === -1 ? [] : after.slice(first)) { if (message.from !== 'admin') break; mine.push(message); }
  const name = talk.exists ? text(talk.data().trip?.name, 80) : '';
  return { reply: mine.map(message => text(message.originalText || message.textKo || message.text)).filter(Boolean).join('\n'), sessionId, names: name ? [name] : [] };
}
/** 손님께 나간 답장만. 초안이나 결과를 모르는 답은 답으로 치지 않는다. */
async function inboxReply(db, channel, ids) {
  const rows = await Promise.all(ids.map(id => db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).doc(externalInboxReplyDocId({ channel, messageId: id })).get()));
  return { reply: rows.filter(row => row.exists && row.data().status === 'provider_accepted').map(row => text(row.data().request?.text)).filter(Boolean).join('\n'), names: [] };
}

/**
 * @returns {Promise<{ items: Array<{ key: string, source: string, createdAtMs: number, question: string, original: string, partly: boolean, reply: string, closed: string, names: string[], sessionId?: string, inboxIds?: string[] }>, more: boolean }>}
 *   closed = 배우지 않는 이야기면 그 까닭. names 는 서버 안에서만 쓴다(publicQuestion 이 뺀다).
 */
export async function listTeachQuestions(db, { list = listManualGaps } = {}) {
  const { items, more } = await list(db);
  const answered = await db.collection(AUTO_REPLIES).orderBy('createdAtMs', 'desc').limit(200).get();
  const found = await Promise.all(items.map(async item => {
    const row = await teachRef(db, item).get();
    if (!row.exists || row.data().teach) return null;
    const inboxIds = item.source === 'chat' ? [] : [item.id, ...answered.docs.filter(doc => doc.data().answeredBy === item.id && doc.id !== item.id).map(doc => doc.id)];
    const mine = item.source === 'chat' ? await chatReply(db, row.data().sessionId, item.id) : { ...await inboxReply(db, item.source, inboxIds), inboxIds };
    const question = item.textKo || item.text;
    const topic = protectedTopic(item.text) || protectedTopic(question);
    return { key: `${item.source}:${item.id}`, source: item.source, createdAtMs: item.createdAtMs, question, original: item.textKo ? item.text : '', partly: item.entries.length > 0,
      closed: topic ? topic.say : '', ...mine };
  }));
  const open = found.filter(Boolean);
  // 이미 답해 주신 것이 먼저다: 누르기만 하면 가르칠 수 있다.
  const rank = item => (item.closed ? 2 : item.reply ? 0 : 1);
  return { items: open.sort((a, b) => rank(a) - rank(b) || b.createdAtMs - a.createdAtMs), more };
}
/** 답장 화면이 열릴 때마다 부른다. 이 대화에 못 답한 질문이 아예 없으면 목록을 읽지 않고 끝낸다. */
export async function hasOpenGap(db, { chat, inbox }) {
  const open = data => Boolean(data) && !data.teach;
  if (chat) return /^sess_[A-Za-z0-9_-]{24,120}$/.test(chat) && (await db.collection(MANUAL_GAPS).where('sessionId', '==', chat).limit(20).get()).docs.some(doc => open(doc.data()));
  if (!DOC_ID.test(inbox || '')) return false;
  const one = async id => { const row = await db.collection(AUTO_REPLIES).doc(id).get(); return row.exists ? row.data() : null; };
  const row = await one(inbox);
  const answered = row && row.gap !== true && DOC_ID.test(row.answeredBy || '') ? await one(row.answeredBy) : row;
  return answered?.gap === true && open(answered);
}
export const publicQuestion = ({ key, source, createdAtMs, question, original, partly, reply, closed }) => ({ key, source, createdAtMs, question, original, partly, reply, closed });
