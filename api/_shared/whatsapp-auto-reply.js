/**
 * WhatsApp 자동 답장 (운영자 2026-12-25 "바로보낼수있는건 바로보내야지 왜 봇을쓰냐").
 * 무엇을 답할지, 켜고 끄기, 보낸 답의 기록은 중앙(auto-reply-center.js)에 있다. 이 파일은 WhatsApp 상담을 거기에 잇는 연결이다.
 *
 * 답이 매뉴얼에 있는 질문에는 봇이 바로 답하고, 사람이 정할 일만 운영자에게 알린다.
 * 손님에게 가는 글은 support-chat.js 가 만든다: AI 는 매뉴얼 번호만 고르고, 글은 매뉴얼 문장 그대로다. 여기서 새로 쓰는 글은
 * "AI 가 답한다"는 안내, 사람 부르는 법, "글만 읽을 수 있다"뿐이다.
 *
 * 켜는 조건 = 관리 화면 스위치(whatsapp_auto_reply_enabled, 기본 꺼짐) + 시행일(AUTO_REPLY_OPEN_DATE) + 받기·보내기 설정.
 * 시행일 0시 전에 시작한 상담에는 켜져 있어도 답하지 않는다: 그 손님은 새 안내를 보기 전에 동의했다.
 *
 * 한 글의 길: waiting(받자마자 저장) → answering(이 답이 맡음) → sending → sent | unknown | failed. 답하지 않으면 handed(운영자에게 알림).
 * 건강·장애·식사·종교 이야기가 있을 수 있는 글은 AI 에 보내지 않는다(따로 받은 동의가 없다): 낱말 목록이 가려내고, 정해진 안내만 보낸 뒤 사람이 답한다.
 * 연락처 낌새 때문에 AI 에 보내지 않는 글도 받았다는 안내만 보내고 사람이 답한다. 낱말로 답을 떠올려 번호로 보여 주는 길은 만들었다가 뺐다(2026-12-26):
 * 일곱 번의 검사에서 매번 병을 말하는 새로운 문장에 보기가 나갔다.
 * 나가지 못한 답은 바로 지우고, 나갔는지 모르는 답은 7일 뒤에 지운다(처리방침 제3조 "보내지 않은 답장 초안 7일").
 * 결과를 모르는 발송은 다시 보내지 않는다. 멈춘 글은 alertStuckAutoReplies 가 5분마다 찾아 운영자에게 알린다.
 * 사람 답장 장부(external_inbox_reply_workflows)는 읽기만 한다: 봇이 답한 글에도 운영자가 따로 답장할 수 있다.
 * 이 기록에는 손님 글·전화번호·이름이 없다. 봇이 보낸 매뉴얼 문장만 있고, 손님 글과 함께 지운다(external-inbox-retention-sweep.js).
 */
import {
  AUTO_CHANNELS, AUTO_REPLIES, AUTO_REPLY_COUNTERS, LANGUAGES, UNSENT_TEXT_MS, channelOpen, channelOpenMs, counterIds, decideAnswer, isOnTheDay, namesCare, namesDriverOrPlace, receiptStatus, sendOnce, wantsPerson, withoutAskingWho,
} from './auto-reply-center.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS } from './external-inbox-reply-workflow.js';
import { withLearned, stillLearned, countLearned } from './learned-answers.js';
import { soundsHurt } from './support-chat.js';
import { keepFromAi } from './whatsapp-message-korean.js';
import { readWhatsAppReplyConfig } from './whatsapp-reply-sender.js';
import { languageOfSender, onlyHuman } from './whatsapp-start-guide.js';
import { createWhatsAppReplyResolver } from './whatsapp-reply-source.js';
import { WHATSAPP_SESSIONS_COLLECTION, startedPlain, validateSupportSession } from './whatsapp-support-sessions.js';

/**
 * The day the privacy policy and the support page say that replies can be automatic (operator 2026-12-25 "12월 27일로 준비해"). Written out in
 * AUTO_CHANNELS, not taken from PRIVACY_EFFECTIVE_DATE: that date moves with the next revision. Pair: WHATSAPP_AUTO_REPLY_OPEN_DATE in
 * src/lib/whatsappSupportCopy.ts (a test keeps them equal).
 */
export const AUTO_REPLY_OPEN_DATE = AUTO_CHANNELS.whatsapp.openDate;
export const AUTO_REPLY_OPEN_MS = channelOpenMs('whatsapp');

// Meta delivers 1,000 free service messages a month to a number without a payment method and drops the rest, staff replies included
// (developers.facebook.com pricing page, read 2026-12-25). The bot stops well before that, so staff can always answer.
export const AUTO_REPLY_LIMITS = AUTO_CHANNELS.whatsapp.limits;
const DEBOUNCE_MS = 3000;
// What a guest writes this soon after a message that no AI may read (health, a diet, a belief, an account, a word we do not know) is taken as more of the same.
const CONTINUES_MS = 2 * 60_000;
const SESSION_ROWS = 200;
const CONTEXT_REPLIES = 3;
const NOT_A_QUESTION = new Set(['system', 'reaction']);
const DONE = new Set(['sent', 'unknown', 'sending', 'answering']);

// ── 손님에게 붙이는 글 ──
/**
 * Said once in a consultation: who answers, how to reach a person, how to stop (operator 2026-12-27 16:06 "그렇게 바꿔서 올려"). Every other reply is only
 * the answer. A guest who came in with our button has read it in the guide above the button (GUIDE in whatsapp-start-guide.js); whoever typed the start
 * words reads it under the first answer. HUMAN and STOP work all the time, and whoever asks whether a person answers gets IS_AI (auto-reply-center.js).
 */
export const AUTO_INTRO = {
  en: 'This is CocoTrip\'s AI chat. To talk to a person, send HUMAN. To end the chat, send STOP.',
  ko: 'CocoTrip AI 상담이에요. 사람과 말하려면 HUMAN, 상담을 끝내려면 STOP이라고 보내 주세요.',
  ja: 'CocoTripのAI相談です。担当者とお話しになりたい場合は HUMAN、相談を終了するには STOP と送ってください。',
  zh: '这里是CocoTrip AI咨询。需要人工服务请发送 HUMAN，结束咨询请发送 STOP。',
};
/** The same for a guest who wrote without the start message (PLAIN_START_DATE): nobody has told them yet what is stored and who reads it. */
export const AUTO_INTRO_PLAIN = {
  en: 'This is CocoTrip\'s AI chat. We store the message you just sent and what you send in the next 24 hours, and AI may read them to answer you. To talk to a person, send HUMAN. To end the chat, send STOP.\nhttps://cocotripkr.com/privacy',
  ko: 'CocoTrip AI 상담이에요. 방금 보내신 글과 앞으로 24시간 동안 보내시는 글은 저장되고, 답하기 위해 AI가 읽을 수 있어요. 사람과 말하려면 HUMAN, 상담을 끝내려면 STOP이라고 보내 주세요.\nhttps://cocotripkr.com/privacy',
  ja: 'CocoTrip AI相談です。今お送りいただいたメッセージと、これから24時間にお送りいただくメッセージは保存され、お答えするためにAIが読む場合があります。担当者とお話しになりたい場合は HUMAN、相談を終えるには STOP と送ってください。\nhttps://cocotripkr.com/privacy',
  zh: '这里是CocoTrip AI咨询。您刚才发送的消息和接下来24小时内发送的消息会被保存，AI可能会阅读后回复。需要人工服务请发送 HUMAN，结束咨询请发送 STOP。\nhttps://cocotripkr.com/privacy',
};
const withIntro = (text, language, { first, plain }) => (first ? `${text}\n\n${(plain ? AUTO_INTRO_PLAIN : AUTO_INTRO)[language]}` : text);

// ── 켜짐 ──
/** Every gate but the switch: no database read. */
export function autoReplyConfigured({ env, inboxConfig, nowMs }) {
  return Number.isSafeInteger(nowMs) && nowMs >= AUTO_REPLY_OPEN_MS && Boolean(inboxConfig?.ready)
    && readWhatsAppReplyConfig(env, inboxConfig).dispatchEnabled === true;
}
export async function autoReplyOpen({ db, env, inboxConfig, nowMs }) {
  return autoReplyConfigured({ env, inboxConfig, nowMs }) && await channelOpen(db, 'whatsapp', nowMs);
}

/**
 * Before the webhook answers Meta: one waiting row for each stored message the bot may answer, so that nothing is lost when the
 * instance stops. created = stats.createdMessages of writeExternalInboxMessages.
 * An emoji reaction gets a row too ("ignored"): nobody has to look at it.
 * @returns {Promise<Array<{ sessionId: string, messageId: string }>|null>} the last question of each consultation; null = the bot takes none of them
 */
export async function queueAutoReplies({ db, created, accountId, nowMs }) {
  const sessionIds = [...new Set(created.map(item => item.data.whatsappSessionId))];
  const sessions = new Map(await Promise.all(sessionIds.map(async id => {
    const snapshot = await db.collection(WHATSAPP_SESSIONS_COLLECTION).doc(id).get();
    const sender = created.find(item => item.data.whatsappSessionId === id).data.sender;
    return [id, snapshot.exists ? validateSupportSession(snapshot.data(), { accountId, sender, sessionId: id }) : null];
  })));
  // All or nothing: the caller sends one alert for the whole delivery, or none.
  if (sessionIds.some(id => !(sessions.get(id)?.startedAtMs >= AUTO_REPLY_OPEN_MS))) return null;
  await db.runTransaction(async tx => {
    for (const { docId, data } of created) {
      tx.set(db.collection(AUTO_REPLIES).doc(docId), { schemaVersion: 1, channel: 'whatsapp', sessionId: data.whatsappSessionId, caseId: data.caseId,
        sessionStartedAtMs: sessions.get(data.whatsappSessionId).startedAtMs, sourceAtMs: data.sourceAtMs,
        createdAtMs: nowMs, updatedAtMs: nowMs, status: NOT_A_QUESTION.has(data.kind) ? 'ignored' : 'waiting', answeredBy: '', text: '', textKo: '', language: '', entries: [],
        reason: '', needsStaff: false, pause: false, gap: false });
    }
  });
  const asked = created.filter(item => !NOT_A_QUESTION.has(item.data.kind));
  const order = (a, b) => a.data.sourceAtMs - b.data.sourceAtMs || (a.docId < b.docId ? -1 : 1);
  const last = new Map(asked.sort(order).map(item => [item.data.whatsappSessionId, item.docId]));
  return [...last].map(([sessionId, messageId]) => ({ sessionId, messageId }));
}

// WhatsApp counts in whole seconds: two messages of one second stand in the order in which they reached us.
const byTime = (a, b) => a.data.sourceAtMs - b.data.sourceAtMs || a.data.createdAtMs - b.data.createdAtMs || (a.id < b.id ? -1 : 1);

/** Reads only. Everything that decides whether the bot may still answer, inside the caller's transaction. */
async function readTurn(tx, { db, resolve, sessionId, messageId }) {
  const rowsSnapshot = await tx.get(db.collection(AUTO_REPLIES).where('sessionId', '==', sessionId).limit(SESSION_ROWS));
  const staff = await tx.get(db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS)
    .where('envelope.policy.whatsapp.sessionId', '==', sessionId).limit(50));
  const envelope = await resolve(tx, { channel: 'whatsapp', messageId });
  const rows = rowsSnapshot.docs.map(doc => ({ id: doc.id, data: doc.data() })).sort(byTime);
  const startedAtMs = envelope ? envelope.policy.whatsapp.session.startedAtMs : 0;
  const mine = rows.filter(row => row.data.sessionStartedAtMs === startedAtMs);
  return { envelope, rows, mine, own: rows.find(row => row.id === messageId),
    full: rowsSnapshot.docs.length >= SESSION_ROWS,
    // Any record, a saved draft too: a person has taken this consultation over.
    staffActive: staff.docs.some(doc => doc.data().envelope.sourceAtMs > startedAtMs),
    paused: mine.some(row => row.data.pause === true) };
}

/** Takes every waiting message of the consultation. null = a newer message arrived and its own run answers this one too. */
async function claim(input) {
  const { db, messageId, now, limits, open } = input;
  return db.runTransaction(async tx => {
    const turn = await readTurn(tx, input);
    const nowMs = now();
    if (!turn.own || turn.own.data.status !== 'waiting') return null;
    const waiting = turn.rows.filter(row => row.data.status === 'waiting' && row.data.sessionStartedAtMs === turn.own.data.sessionStartedAtMs);
    if (waiting.at(-1).id !== messageId) return null;
    const refs = counterIds('whatsapp', nowMs).map(id => ({ ref: db.collection(AUTO_REPLY_COUNTERS).doc(id) }));
    const counts = [];
    for (const { ref } of refs) counts.push(await tx.get(ref));
    const used = counts.map(snapshot => (snapshot.exists && Number.isSafeInteger(snapshot.data().count) ? snapshot.data().count : 0));
    const inSession = turn.mine.filter(row => row.data.text && DONE.has(row.data.status)).length;
    const stop = !turn.envelope ? 'NOT_ALLOWED' : !open ? 'OFF' : turn.staffActive ? 'STAFF_ACTIVE' : turn.paused ? 'PERSON_ASKED'
      : turn.full || inSession >= limits.session || used[0] >= limits.day || used[1] >= limits.month ? 'LIMIT' : '';
    const before = turn.mine.filter(row => row.data.text && DONE.has(row.data.status)).slice(-CONTEXT_REPLIES);
    // What the guest wrote in the last two minutes and no AI was allowed to read belongs to this question as well.
    const near = turn.mine.filter(row => row.data.named === true && row.data.status !== 'waiting' && waiting[0].data.sourceAtMs - row.data.sourceAtMs <= CONTINUES_MS);
    // One reply can answer several messages, and the reply is kept only with the last of them: the others count as well.
    const answered = turn.mine.filter(row => row.data.status !== 'waiting' && before.some(item => item.id === (row.data.answeredBy || row.id)));
    // A run that stopped before it judged its message left no mark: it is judged now.
    const unjudged = turn.mine.filter(row => row.data.care === undefined && row.data.status !== 'waiting' && row.data.status !== 'ignored');
    const texts = new Map();
    // Also when a person answers: whether somebody may be hurt decides how the operator is told. No AI reads it then.
    if (turn.envelope) {
      const ids = [...waiting.map(row => row.id), ...[...before, ...answered, ...near, ...unjudged].map(row => row.id)];
      for (const id of new Set(ids)) {
        const snapshot = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(id));
        texts.set(id, snapshot.exists && snapshot.data().kind === 'text' ? snapshot.data().text : '');
      }
    }
    const textOf = rows => rows.map(row => texts.get(row.id) || '').filter(text => text.trim()).join('\n');
    // Even that order can be wrong within one second, so there every two messages are judged both ways round.
    const inAnyOrder = (rows, judge) => judge(textOf(rows)) || rows.some(a => rows.some(b => a !== b && a.data.sourceAtMs === b.data.sourceAtMs && judge(textOf([a, b]))));
    // All of the waiting messages are judged and answered as one: an answer to a part of them would close the rest as well.
    const asked = textOf(waiting);
    const named = inAnyOrder(waiting, text => keepFromAi(withoutAskingWho(text)));
    // Judged over all of it: the word about health can stand in an earlier message.
    const told = [...turn.mine.filter(row => near.includes(row) || before.includes(row) || answered.includes(row) || unjudged.includes(row)), ...waiting];
    // Kept on the row, so it holds for the whole consultation, also when a person was asked for, a reply did not go out or its text is gone.
    const care = turn.mine.some(row => row.data.care === true) || inAnyOrder(told, namesCare);
    // Whoever told us about an illness, a diet or a belief goes on about it in words that name nothing ("牛肉，午餐包括吗？"). We cannot tell from
    // the wording, so from then on every question in this consultation is a person's, and no AI reads it.
    const personal = named || near.length > 0 || care;
    for (const row of waiting) {
      tx.set(db.collection(AUTO_REPLIES).doc(row.id), { status: stop ? 'handed' : 'answering', answeredBy: messageId,
        reason: stop, needsStaff: Boolean(stop), named, care, personal, updatedAtMs: nowMs }, { merge: true });
    }
    // For the Korean translation: only from a consultation that may be read, with the switch on, and never a part of a sensitive question.
    const translatable = !turn.envelope || !open || turn.full || personal ? [] : waiting.map(row => ({ messageId: row.id, text: texts.get(row.id) || '' })).filter(item => item.text.trim());
    const ids = waiting.map(row => row.id);
    // The rest of the sentence can stand in the message before or after them, so here the whole question is read with the two of them turned round.
    // More than ten in a row: not worth trying every order, somebody should look.
    const turned = (a, b) => waiting.map(row => (row === a ? b : row === b ? a : row));
    const today = waiting.length > 10 || inAnyOrder(waiting, isOnTheDay)
      || waiting.some((a, at) => waiting.slice(at + 1).some(b => a.data.sourceAtMs === b.data.sourceAtMs && isOnTheDay(textOf(turned(a, b)))));
    if (stop) return { stop, ids, today, full: turn.full, waiting: waiting.length, question: textOf(waiting), translatable };
    refs.forEach(({ ref }, index) => tx.set(ref, { count: used[index] + 1, updatedAtMs: nowMs }));
    return { stop: '', today, translatable, waiting: waiting.length, ids, personal,
      // Only a reply that surely arrived has told the guest. An unknown one may not have, so then it is said again.
      plain: startedPlain(turn.envelope.policy.whatsapp.session),
      first: !turn.envelope.policy.whatsapp.session.lastStartMessageId.startsWith('button:') && !turn.mine.some(row => row.data.text && row.data.status === 'sent'),
      lastLanguage: before.length ? before.at(-1).data.language : onlyHuman(asked) ? languageOfSender(turn.envelope.recipient) : '',
      question: asked, // "Hi" and "HUMAN" sent together come back from the start button as two lines of one text.
      wantsPerson: waiting.some(row => [texts.get(row.id) || '', ...(texts.get(row.id) || '').split('\n')].some(wantsPerson)),
      nonText: waiting.some(row => !texts.get(row.id).trim()),
      earlier: before.map(row => texts.get(row.id)),
      // A question can name an illness in one message and go on in the next: only the whole one was judged, so its parts stay out as well.
      earlierForAi: before.filter(row => row.data.personal !== true).map(row => texts.get(row.id)) };
  });
}

/**
 * Answers one consultation. alert(reason, { count, deadlineMs }) → true only when the operator's alert really went out.
 * Every path that leaves a question without an answer calls alert.
 */
export async function runAutoReply({ db, sessionId, messageId, inboxConfig, now = Date.now, send, alert, createModel, recordUsage = () => {},
  translate = async () => {}, isOpen, wait = ms => new Promise(resolve => { setTimeout(resolve, ms); }), limits = AUTO_REPLY_LIMITS }) {
  const input = { db, sessionId, messageId, now, limits, createModel, recordUsage,
    resolve: createWhatsAppReplyResolver({ db, inboxConfig, now }) };
  // Quick messages in a row are one question: the last one answers for all of them.
  await wait(DEBOUNCE_MS);
  // The switch once more: it may have gone off while the messages were gathered, and then no AI reads them.
  const turn = await claim({ ...input, open: await isOpen() });
  if (!turn) return { code: 'SUPERSEDED' };
  // Beside the reply, never in its way.
  const translating = Promise.all(turn.translatable.map(item => translate(item))).catch(() => {});
  try {
    return await answerTurn(turn, { ...input, send, alert, isOpen });
  } finally { await translating; }
}

async function answerTurn(turn, input) {
  const { db, messageId, now, send, alert, isOpen } = input;
  const update = (patch, ids = turn.ids) => db.runTransaction(async tx => {
    for (const id of ids) tx.set(db.collection(AUTO_REPLIES).doc(id), { ...patch, updatedAtMs: now() }, { merge: true });
  });
  // An alert that did not get out leaves the rows in an unfinished state: alertStuckAutoReplies tries again every 5 minutes.
  const tell = async (reason, always = false) => {
    if (await alert(reason, { count: turn.waiting, always }) === true) return;
    await update({ status: reason === 'unknown' ? 'sending' : 'answering', ...(['danger', 'now'].includes(reason) ? { reason } : {}) });
  };
  if (turn.stop) {
    // Nobody but a person answers now, so each message rings, like in any messenger. No list of urgent words could tell which one may wait.
    // Where the bot stopped for another reason (the limit of the day), at least each message about the driver or the place does.
    await tell(soundsHurt(turn.question) ? 'danger' : turn.today ? 'now' : 'handed', !turn.full && (['PERSON_ASKED', 'STAFF_ACTIVE'].includes(turn.stop) || namesDriverOrPlace(turn.question)));
    return { code: turn.stop };
  }
  // 매뉴얼에 답이 없을 때만 배운 답을 찾는다(learned-answers.js). 사진이나 음성이 함께 온 글, 오늘 일, 정해진 일에는 찾지 않는다.
  const decided = await decideAnswer(turn, { ...input, short: true });
  const past = turn.earlierForAi.filter(text => !keepFromAi(text));
  const answer = turn.nonText || turn.today ? decided : await withLearned(decided, { db, question: turn.question, earlier: turn.earlier,
    earlierForAi: keepFromAi([...past, turn.question].join('\n')) ? [] : past, createModel: input.createModel, recordUsage: input.recordUsage });
  return deliver(answer);

  async function deliver(answer) {
    const language = LANGUAGES.includes(answer.language) ? answer.language : 'en';
    // The promise "our team will answer" goes out only after the team has really been told.
    // Words that no AI read: the policy says that our team reads them, so each of them rings, whatever the reason is called. So does anything about today or about where the driver is.
    const ring = { count: turn.waiting, always: Boolean(answer.personal || answer.everyTime) };
    const told = answer.escalate ? await alert(answer.reason, ring) === true : false;
    const alone = answer.escalate && !told && Boolean(answer.undelivered);
    // Whoever asked and has read "you are chatting with an AI" needs it no second time. What is stored is another matter: that line always goes out.
    const intro = { ...turn, first: turn.first && (turn.plain || !answer.saysAi) };
    const text = withIntro(alone ? answer.undelivered : answer.reply, language, intro);
    // The same manual sentences in Korean, for the admin screen: not a machine translation.
    const textKo = withIntro(alone ? answer.undeliveredKorean : answer.korean, 'ko', intro);

    const open = await isOpen();
    const envelope = await db.runTransaction(async tx => {
      const latest = await readTurn(tx, input);
      const allowed = open && latest.envelope && latest.own?.data.status === 'answering' && latest.own.data.answeredBy === messageId
        && !latest.staffActive && !latest.paused;
      if (allowed && answer.picked && !await stillLearned(db, tx, answer.picked)) return false;
      tx.set(db.collection(AUTO_REPLIES).doc(messageId), allowed
        ? { status: 'sending', text, textKo, language, entries: answer.entries, reason: answer.reason, needsStaff: answer.escalate, pause: answer.pause, gap: answer.gap === true, unsentUntilMs: now() + UNSENT_TEXT_MS, updatedAtMs: now() }
        : { status: 'handed', reason: 'CHANGED', needsStaff: true, updatedAtMs: now() }, { merge: true });
      return allowed ? latest.envelope : null;
    }).catch(error => {
      if (answer.picked) return false;
      throw error;
    });
    if (envelope === false) return deliver(decided);
    const others = turn.ids.filter(id => id !== messageId);
    if (!envelope) {
      await update({ status: 'handed', needsStaff: true }, others);
      if (!told) await tell('handed');
      return { code: 'CHANGED' };
    }
    const receipt = await sendOnce(send, envelope, text, now);
    const status = receiptStatus(receipt);
    if (status === 'sent' && answer.picked) {
      await db.runTransaction(tx => countLearned(db, tx, answer.picked, now())).catch(() => {});
    }
    const needsStaff = answer.escalate || status !== 'sent';
    // A reply that did not go out is not kept.
    // alertOwed: answered, but the team was not told that the rest is theirs. It is asked once more now, and then every 5 minutes.
    const owed = status === 'sent' && answer.escalate && !told;
    await update({ status, needsStaff, alertOwed: owed, ...(owed ? { reason: answer.reason } : {}), ...(status === 'failed' ? { text: '', textKo: '' } : {}), ...(status === 'unknown' ? {} : { unsentUntilMs: null }) });
    if (status !== 'sent') await tell(status === 'failed' ? 'handed' : 'unknown');
    else if (owed && await alert(answer.reason, ring) === true) await update({ alertOwed: false });
    return { code: status === 'sent' ? 'SENT' : status === 'failed' ? 'FAILED' : 'UNKNOWN', escalated: answer.escalate };
  }
}

