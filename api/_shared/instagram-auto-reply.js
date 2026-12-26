/**
 * 인스타그램 쪽지 자동 답장 (운영자 2026-12-26). 중앙(auto-reply-center.js)에 잇는 연결이다. 답을 고르는 규칙을 여기에 쓰지 않는다.
 *
 * WhatsApp 과 다른 점
 *   - 손님이 인스타그램 앱에서 우리 사람과도 이야기한다. 사람이 24시간 안에 답했거나, 24시간 안에 사람에게 넘긴 글(보냈는지 모르는 답도)이 있으면
 *     그 대화에는 봇이 끼어들지 않는다. 24시간은 답한 때와 넘긴 때부터 센다. 봇이 답을 고르는 사이 새 글이 오면 그 글까지 함께 다시 본다.
 *   - "확인하고 답하겠다"는 글을 봇이 보내지 않는다. 매뉴얼이 다 답하지 못하면 아무것도 보내지 않고 운영자 앱에 알림이 간다(owner-notification-sweep.js).
 *   - 봇의 답은 언제나 글 하나다. 1,000바이트가 넘는 답은 사람에게 넘긴다: 나눠 보내면 그 사이 사람이 답하거나 반만 나갈 수 있다.
 *   - 인사와 감사에는 답한다. 건강·식사·종교, 연락처, 모르는 이름, 사람을 찾는 말, 사진과 스토리 답장은 사람이 본다.
 * 받은 지 24시간이 넘은 글에는 보낼 수 없다(Meta 규칙). 봇은 30분이 넘은 글에 답하지 않는다.
 */
import {
  AUTO_CHANNELS, AUTO_REPLIES, AUTO_REPLY_COUNTERS, LANGUAGES, UNSENT_TEXT_MS, WANTS_PERSON, counterIds, decideAnswer, namesCare, receiptStatus, sendOnce,
} from './auto-reply-center.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { mayNameSomebody } from './guest-names.js';
import { INSTAGRAM_SENDING_MS, INSTAGRAM_WINDOW_MS, fitsInstagram, markStaffAnswer, readTalk, settleUnknownSend, writeTalk } from './instagram-inbox.js';
import { soundsHurt } from './support-chat.js';
import { keepFromAi } from './whatsapp-message-korean.js';

const DEBOUNCE_MS = 3000;
const FRESH_MS = 30 * 60_000;
/** Another answer to the same guest is on its way: how long the next one waits for its result. */
const BUSY_WAIT_MS = 2000;
const BUSY_TRIES = 6;
const DONE = new Set(['sent', 'unknown', 'sending']);
const WITH_A_PERSON = new Set(['handed', 'unknown', 'failed']);

/** On top of every automatic reply: Meta's messaging policy and the AI Basic Act ask that the guest knows it before reading on. */
export const INSTAGRAM_NOTICE = {
  en: '🤖 Automatic reply from CocoTrip\'s AI assistant. To talk to a person, send HUMAN.',
  ko: '🤖 CocoTrip AI 상담 도우미의 자동 답장입니다. 사람과 이야기하시려면 "담당자"라고 보내 주세요.',
  ja: '🤖 CocoTripのAIアシスタントによる自動返信です。担当者とお話しになりたい場合は「担当者」と送ってください。',
  zh: '🤖 这是CocoTrip的AI助手自动发送的回复。如需人工服务，请发送“人工”。',
};
export const instagramText = (reply, language) => `${INSTAGRAM_NOTICE[language]}\n\n${reply}`;

/** The last 24 hours of this conversation, the oldest first, and whether a person has it in hand. */
async function readConversation(tx, { db, caseId, messageId, now }) {
  const read = await readTalk(tx, db, caseId);
  const nowMs = now();
  const recent = atMs => nowMs - atMs < INSTAGRAM_WINDOW_MS;
  const rows = read.rows.filter(row => recent(row.data.sourceAtMs) || recent(row.data.updatedAtMs));
  const { send } = read.talk;
  const running = !!send && !send.unknown && nowMs - send.atMs < INSTAGRAM_SENDING_MS;
  return { ...read, nowMs, rows, own: rows.find(row => row.id === messageId), running,
    staff: (send && !running && recent(Math.max(send.atMs, ...send.echoes.map(echo => echo.atMs)))) || recent(read.talk.staffAtMs) || recent(read.talk.handedAtMs) || rows.some(row => WITH_A_PERSON.has(row.data.status) && recent(row.data.updatedAtMs)) };
}

/**
 * Takes every question of the conversation that has no answer yet, also those that an earlier run is still thinking about: that run then stops by itself.
 * null = a newer one arrived, and its own run answers this one too.
 */
async function claim(input) {
  const { db, caseId, messageId, open } = input;
  return db.runTransaction(async tx => {
    const read = await readConversation(tx, input);
    const { talk, nowMs } = read;
    if (read.own?.data.status !== 'waiting' || read.rows.filter(row => row.data.status === 'waiting').at(-1).id !== messageId) return null;
    const taken = read.rows.filter(row => ['waiting', 'answering'].includes(row.data.status));
    const answered = read.rows.filter(row => DONE.has(row.data.status) && row.data.answeredBy === row.id);
    const messages = new Map();
    for (const row of [...taken, ...answered.slice(-3)]) messages.set(row.id, (await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(row.id))).data());
    const texts = taken.map(row => messages.get(row.id)?.text || '').filter(text => text.trim());
    const question = texts.join('\n');
    // Each message by itself too: "HUMAN" is a request for a person also when another message stands above it.
    // And in the other order: two halves of one sentence can carry the same time, and then nobody knows which came first.
    const says = test => [question, [...texts].reverse().join('\n'), ...texts].some(text => test(text));
    const stop = !open ? 'OFF' : taken.some(row => !messages.get(row.id) || row.data.takenBackAtMs) ? 'CHANGED' : read.staff ? 'STAFF_ACTIVE'
      : taken.some(row => nowMs - row.data.sourceAtMs > FRESH_MS) ? 'OLD'
        : taken.some(row => messages.get(row.id).kind !== 'text' || messages.get(row.id).truncated) ? 'NOT_TEXT'
          : answered.length >= AUTO_CHANNELS.instagram.limits.session ? 'LIMIT'
            : says(namesCare) ? 'PERSONAL' : says(text => WANTS_PERSON.test(text)) ? 'PERSON_ASKED' : says(text => keepFromAi(text) || mayNameSomebody(text)) ? 'NOT_FOR_AI' : '';
    for (const row of taken) tx.set(row.ref, { status: stop ? 'handed' : 'answering', answeredBy: messageId, reason: stop, updatedAtMs: nowMs }, { merge: true });
    if (stop) writeTalk(tx, db, caseId, { ...talk, handedAtMs: nowMs }, nowMs);
    const earlier = answered.slice(-3).map(row => messages.get(row.id)?.text || '').filter(Boolean);
    return { stop, ids: taken.map(row => row.id), question, hurt: says(text => soundsHurt(text)), earlier, recipient: messages.get(messageId)?.sender || '', accountId: messages.get(messageId)?.accountId || '',
      lastLanguage: answered.at(-1)?.data.language || '', texts: stop ? [] : taken.filter(row => row.data.status === 'waiting').map(row => ({ messageId: row.id, text: messages.get(row.id).text })) };
  });
}

/**
 * The last look, in the transaction that writes "sending". An answer of ours or a taken-back question stops it. A message that arrived meanwhile stops it too:
 * nobody has read that one yet, and it may change what the right answer is. Its own run takes these questions over (SUPERSEDED).
 */
async function approve({ db, caseId, messageId, now, open, ids, patch }) {
  const { limits } = AUTO_CHANNELS.instagram;
  return db.runTransaction(async tx => {
    const read = await readConversation(tx, { db, caseId, messageId, now });
    const { nowMs } = read;
    const counters = counterIds('instagram', nowMs).map(id => db.collection(AUTO_REPLY_COUNTERS).doc(id));
    const used = [];
    for (const counter of counters) { const snapshot = await tx.get(counter); used.push(Number.isSafeInteger(snapshot.data()?.count) ? snapshot.data().count : 0); }
    const others = read.rows.filter(row => !ids.includes(row.id));
    if (others.some(row => row.data.status === 'waiting') || read.rows.some(row => ids.includes(row.id) && row.data.answeredBy !== messageId)) return 'SUPERSEDED';
    if (read.running || others.some(row => row.data.status === 'sending')) return 'BUSY';
    const own = read.rows.filter(row => ids.includes(row.id) && row.data.status === 'answering' && !row.data.takenBackAtMs);
    const stop = !open ? 'OFF' : own.length !== ids.length ? 'CHANGED' : read.staff ? 'STAFF_ACTIVE' : used[0] >= limits.day || used[1] >= limits.month ? 'LIMIT' : '';
    if (stop) return stop;
    for (const row of own) tx.set(row.ref, { status: 'sending', updatedAtMs: nowMs, ...(row.id === messageId ? { ...patch, unsentUntilMs: nowMs + UNSENT_TEXT_MS } : {}) }, { merge: true });
    counters.forEach((counter, index) => tx.set(counter, { count: used[index] + 1, updatedAtMs: nowMs }));
    // The echoes of an older send stay known: Instagram can bring one of them a second time, and then it would count as an echo of this send.
    writeTalk(tx, db, caseId, { ...read.talk, botMids: [...read.talk.botMids, ...(read.talk.send?.echoes || []).map(echo => echo.mid)], send: { atMs: nowMs, echoes: [] } }, nowMs);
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
  let sentId = '';
  // Only the rows that are still this run's: one that is gone was taken back by the guest and must not come back, and a newer run may have taken them over.
  const settle = (patch, { from, ownPatch = {} }) => db.runTransaction(async tx => {
    const read = await readTalk(tx, db, caseId);
    const nowMs = now();
    const mine = read.rows.filter(row => turn.ids.includes(row.id) && row.data.answeredBy === messageId && from.includes(row.data.status));
    for (const row of mine) tx.set(row.ref, { ...patch, ...(row.id === messageId ? ownPatch : {}), updatedAtMs: nowMs }, { merge: true });
    if (patch.status === 'handed') { if (mine.length) writeTalk(tx, db, caseId, { ...read.talk, handedAtMs: nowMs }, nowMs); return; }
    // The result of a send stands with the conversation, also when the guest took the question back meanwhile.
    const { send } = read.talk;
    if (patch.status === 'unknown') {
      writeTalk(tx, db, caseId, { ...(send ? settleUnknownSend(tx, read) : read.talk), handedAtMs: nowMs }, nowMs);
      return;
    }
    const foreign = (send?.echoes || []).filter(echo => echo.mid !== sentId);
    const talk = foreign.length ? markStaffAnswer(tx, read, Math.max(...foreign.map(echo => echo.atMs))) : read.talk;
    writeTalk(tx, db, caseId, { ...talk, send: null, ...(patch.status === 'sent' ? {} : { handedAtMs: nowMs }), botMids: sentId ? [...talk.botMids, sentId] : talk.botMids }, nowMs);
  });
  const hand = async (reason, more = {}, ownPatch = {}) => {
    await settle({ status: 'handed', reason, needsStaff: true, ...more }, { from: ['answering', 'handed'], ownPatch });
    return reason;
  };
  if (turn.hurt) {
    const rang = await alert('danger', { count: 1, channel: 'instagram' }).catch(() => false);
    // alertOwed: the alert did not get out, so alertStuckAutoReplies tries it again every 5 minutes.
    return hand(turn.stop || 'PERSONAL', {}, rang === true ? {} : { reason: 'danger', alertOwed: true });
  }
  if (turn.stop) return turn.stop;
  const translating = Promise.all(turn.texts.map(item => translate(item))).catch(() => {});
  try {
    const answer = await decideAnswer({ question: turn.question, personal: false, earlier: turn.earlier, earlierForAi: turn.earlier, lastLanguage: turn.lastLanguage }, { createModel, recordUsage });
    if (answer.escalate || !answer.reply || !LANGUAGES.includes(answer.language)) return await hand('NOT_CERTAIN', {}, { gap: answer.gap === true });
    const text = instagramText(answer.reply, answer.language);
    if (!fitsInstagram(text)) return await hand('TOO_LONG');
    const patch = { text, textKo: instagramText(answer.korean, 'ko'), language: answer.language, entries: answer.entries, reason: '' };
    let stop = 'BUSY';
    for (let tries = 0; stop === 'BUSY' && tries < BUSY_TRIES; tries += 1) {
      if (tries) await wait(BUSY_WAIT_MS);
      stop = await approve({ ...base, open: await isOpen(), ids: turn.ids, patch });
    }
    if (stop === 'SUPERSEDED') return stop;
    if (stop) return await hand(stop === 'BUSY' ? 'STAFF_ACTIVE' : stop);
    const receipt = await sendOnce(send, { recipient: turn.recipient, accountId: turn.accountId }, text, now);
    const status = receiptStatus(receipt);
    sentId = typeof receipt?.messageId === 'string' ? receipt.messageId : '';
    await settle({ status, needsStaff: status !== 'sent' }, { from: ['sending'],
      ownPatch: { ...(status === 'unknown' ? {} : { unsentUntilMs: null }), ...(status === 'failed' ? { text: '', textKo: '' } : {}) } });
    return status.toUpperCase();
  } finally { await translating; }
}
