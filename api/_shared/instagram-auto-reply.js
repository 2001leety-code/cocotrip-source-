/**
 * 인스타그램 쪽지 자동 답장 (운영자 2026-12-26). 중앙(auto-reply-center.js)에 잇는 연결이다. 답을 고르는 규칙을 여기에 쓰지 않는다.
 *
 * WhatsApp 과 다른 점
 *   - 손님이 인스타그램 앱에서 우리 사람과도 이야기한다. 사람이 24시간 안에 답했거나, 24시간 안에 사람에게 넘긴 글이 있으면 그 대화에는 봇이 끼어들지 않는다.
 *   - "확인하고 답하겠다"는 글을 봇이 보내지 않는다. 매뉴얼이 다 답하지 못하면 아무것도 보내지 않고 운영자 앱에 알림이 간다(owner-notification-sweep.js).
 *   - 인사와 감사에는 답한다. 건강·식사·종교, 연락처, 모르는 이름, 사람을 찾는 말, 사진과 스토리 답장은 사람이 본다.
 * 받은 지 24시간이 넘은 글에는 보낼 수 없다(Meta 규칙). 봇은 30분이 넘은 글에 답하지 않는다.
 */
import {
  AUTO_CHANNELS, AUTO_REPLIES, AUTO_REPLY_COUNTERS, LANGUAGES, UNSENT_TEXT_MS, WANTS_PERSON, counterIds, decideAnswer, receiptStatus, sendOnce,
} from './auto-reply-center.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { mayNameSomebody } from './guest-names.js';
import { INSTAGRAM_WINDOW_MS, splitForInstagram } from './instagram-inbox.js';
import { namesPersonalMatter, soundsHurt } from './support-chat.js';
import { keepFromAi } from './whatsapp-message-korean.js';

const DEBOUNCE_MS = 3000;
const FRESH_MS = 30 * 60_000;
const MAX_PARTS = 4;
const DONE = new Set(['sent', 'unknown', 'sending']);

/** On top of every automatic reply: Meta's messaging policy and the AI Basic Act ask that the guest knows it before reading on. */
export const INSTAGRAM_NOTICE = {
  en: '🤖 Automatic reply from CocoTrip\'s AI assistant. To talk to a person, send HUMAN.',
  ko: '🤖 CocoTrip AI 상담 도우미의 자동 답장입니다. 사람과 이야기하시려면 "담당자"라고 보내 주세요.',
  ja: '🤖 CocoTripのAIアシスタントによる自動返信です。担当者とお話しになりたい場合は「担当者」と送ってください。',
  zh: '🤖 这是CocoTrip的AI助手自动发送的回复。如需人工服务，请发送“人工”。',
};
export const instagramText = (reply, language) => `${INSTAGRAM_NOTICE[language]}\n\n${reply}`;

/** Everything of the last 24 hours in this conversation, the oldest first, and whether a person has it in hand. */
async function readConversation(tx, { db, caseId, messageId, now }) {
  const nowMs = now();
  const rows = (await tx.get(db.collection(AUTO_REPLIES).where('sessionId', '==', caseId).limit(200))).docs.map(doc => ({ id: doc.id, data: doc.data() }))
    .filter(row => row.data.channel === 'instagram' && nowMs - row.data.sourceAtMs < INSTAGRAM_WINDOW_MS).sort((a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.id < b.id ? -1 : 1));
  return { nowMs, rows, own: rows.find(row => row.id === messageId),
    staff: rows.some(row => row.data.staffAtMs || (row.data.status === 'handed' && row.data.answeredBy !== messageId)) };
}

/** Takes every waiting message of the conversation. null = a newer one arrived, and its own run answers this one too. */
async function claim(input) {
  const { db, messageId, open } = input;
  return db.runTransaction(async tx => {
    const talk = await readConversation(tx, input);
    const waiting = talk.rows.filter(row => row.data.status === 'waiting');
    if (talk.own?.data.status !== 'waiting' || waiting.at(-1).id !== messageId) return null;
    const answered = talk.rows.filter(row => row.data.text && DONE.has(row.data.status));
    const messages = new Map();
    for (const row of [...waiting, ...answered.slice(-3)]) messages.set(row.id, (await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(row.id))).data());
    const question = waiting.map(row => messages.get(row.id)?.text || '').filter(text => text.trim()).join('\n');
    const stop = !open ? 'OFF' : waiting.some(row => !messages.get(row.id)) ? 'CHANGED' : talk.staff ? 'STAFF_ACTIVE'
      : talk.nowMs - talk.own.data.sourceAtMs > FRESH_MS ? 'OLD'
        : waiting.some(row => messages.get(row.id).kind !== 'text' || messages.get(row.id).truncated) ? 'NOT_TEXT'
          : answered.length >= AUTO_CHANNELS.instagram.limits.session ? 'LIMIT'
            : namesPersonalMatter(question) ? 'PERSONAL' : WANTS_PERSON.test(question) ? 'PERSON_ASKED' : keepFromAi(question) || mayNameSomebody(question) ? 'NOT_FOR_AI' : '';
    for (const row of waiting) tx.set(db.collection(AUTO_REPLIES).doc(row.id), { status: stop ? 'handed' : 'answering', answeredBy: messageId, reason: stop, updatedAtMs: talk.nowMs }, { merge: true });
    const earlier = answered.slice(-3).map(row => messages.get(row.id)?.text || '').filter(Boolean);
    return { stop, ids: waiting.map(row => row.id), question, earlier, recipient: messages.get(messageId)?.sender || '', accountId: messages.get(messageId)?.accountId || '',
      lastLanguage: answered.at(-1)?.data.language || '', texts: stop ? [] : waiting.map(row => ({ messageId: row.id, text: messages.get(row.id).text })) };
  });
}

/** The last look, in the transaction that writes "sending". Later messages of the guest have their own run; an answer of ours, or a taken-back question, stops this one. */
async function approve({ db, caseId, messageId, now, open, ids, patch }) {
  const { limits } = AUTO_CHANNELS.instagram;
  return db.runTransaction(async tx => {
    const talk = await readConversation(tx, { db, caseId, messageId, now });
    const counters = counterIds('instagram', talk.nowMs).map(id => db.collection(AUTO_REPLY_COUNTERS).doc(id));
    const used = [];
    for (const counter of counters) { const snapshot = await tx.get(counter); used.push(Number.isSafeInteger(snapshot.data()?.count) ? snapshot.data().count : 0); }
    const own = talk.rows.filter(row => ids.includes(row.id) && row.data.status === 'answering' && row.data.answeredBy === messageId);
    const stop = !open ? 'OFF' : own.length !== ids.length ? 'CHANGED' : talk.staff ? 'STAFF_ACTIVE' : used[0] >= limits.day || used[1] >= limits.month ? 'LIMIT' : '';
    if (stop) return stop;
    for (const id of ids) {
      tx.set(db.collection(AUTO_REPLIES).doc(id), { status: 'sending', updatedAtMs: talk.nowMs, ...(id === messageId ? { ...patch, unsentUntilMs: talk.nowMs + UNSENT_TEXT_MS } : {}) }, { merge: true });
    }
    counters.forEach((counter, index) => tx.set(counter, { count: used[index] + 1, updatedAtMs: talk.nowMs }));
    return '';
  });
}

/** Answers one conversation or leaves it to a person. Whatever it does not answer keeps needsStaff, and the operator's app rings for it. */
export async function runInstagramReply({ db, caseId, messageId, now = Date.now, isOpen, send, alert, createModel, recordUsage = () => {}, translate = async () => {},
  wait = ms => new Promise(resolve => { setTimeout(resolve, ms); }) }) {
  await wait(DEBOUNCE_MS);
  const base = { db, caseId, messageId, now };
  const turn = await claim({ ...base, open: await isOpen() });
  if (!turn) return 'SUPERSEDED';
  // A row that is gone was taken back by the guest: it must not come back.
  const update = patch => db.runTransaction(async tx => {
    const refs = turn.ids.map(id => db.collection(AUTO_REPLIES).doc(id));
    const alive = [];
    for (const ref of refs) if ((await tx.get(ref)).exists) alive.push(ref);
    for (const ref of alive) tx.set(ref, { ...patch, updatedAtMs: now() }, { merge: true });
  });
  const hand = async (reason, more = {}) => { await update({ status: 'handed', reason, needsStaff: true, ...more }); return reason; };
  if (soundsHurt(turn.question)) {
    const rang = await alert('danger', { count: 1, channel: 'instagram' }).catch(() => false);
    // alertOwed: the alert did not get out, so alertStuckAutoReplies tries it again every 5 minutes.
    return hand(turn.stop || 'PERSONAL', rang === true ? {} : { reason: 'danger', alertOwed: true });
  }
  if (turn.stop) return turn.stop;
  const translating = Promise.all(turn.texts.map(item => translate(item))).catch(() => {});
  try {
    const answer = await decideAnswer({ question: turn.question, personal: false, earlier: turn.earlier, earlierForAi: turn.earlier, lastLanguage: turn.lastLanguage }, { createModel, recordUsage });
    if (answer.escalate || !answer.reply || !LANGUAGES.includes(answer.language)) return await hand('NOT_CERTAIN', { gap: answer.gap === true });
    const text = instagramText(answer.reply, answer.language);
    const parts = splitForInstagram(text);
    if (!parts || parts.length > MAX_PARTS) return await hand('TOO_LONG');
    const stop = await approve({ ...base, open: await isOpen(), ids: turn.ids,
      patch: { text, textKo: instagramText(answer.korean, 'ko'), language: answer.language, entries: answer.entries, reason: '' } });
    if (stop) return await hand(stop);
    const status = receiptStatus(await sendOnce(send, { recipient: turn.recipient, accountId: turn.accountId }, text, now));
    await update({ status, needsStaff: status !== 'sent', ...(status === 'unknown' ? {} : { unsentUntilMs: null }), ...(status === 'failed' ? { text: '', textKo: '' } : {}) });
    return status.toUpperCase();
  } finally { await translating; }
}
