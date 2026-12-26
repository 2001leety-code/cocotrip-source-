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
 * 연락처 낌새 때문에 AI 에 보내지 않는 글은, 답을 짐작하지 않고 우리 코드가 떠올린 제목을 번호로 보여 준다(whatsapp-local-answer.js). 이때도 담당자에게 알린다.
 * 나가지 못한 답은 바로 지우고, 나갔는지 모르는 답은 7일 뒤에 지운다(처리방침 제3조 "보내지 않은 답장 초안 7일").
 * 결과를 모르는 발송은 다시 보내지 않는다. 멈춘 글은 alertStuckAutoReplies 가 5분마다 찾아 운영자에게 알린다.
 * 사람 답장 장부(external_inbox_reply_workflows)는 읽기만 한다: 봇이 답한 글에도 운영자가 따로 답장할 수 있다.
 * 이 기록에는 손님 글·전화번호·이름이 없다. 봇이 보낸 매뉴얼 문장만 있고, 손님 글과 함께 지운다(external-inbox-retention-sweep.js).
 */
import {
  AUTO_CHANNELS, AUTO_REPLIES, AUTO_REPLY_COUNTERS, LANGUAGES, UNSENT_TEXT_MS, WANTS_PERSON, channelOpen, channelOpenMs, counterIds, decideAnswer, namesCare, receiptStatus, sendOnce,
} from './auto-reply-center.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS } from './external-inbox-reply-workflow.js';
import { soundsHurt } from './support-chat.js';
import { menuChoice, onlyKnownWords } from './whatsapp-local-answer.js';
import { keepFromAi } from './whatsapp-message-korean.js';
import { readWhatsAppReplyConfig } from './whatsapp-reply-sender.js';
import { createWhatsAppReplyResolver } from './whatsapp-reply-source.js';
import { WHATSAPP_SESSIONS_COLLECTION, validateSupportSession } from './whatsapp-support-sessions.js';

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
// A number that comes this soon after a numbered list is the guest's choice from it.
const MENU_MS = 30 * 60_000;
const SESSION_ROWS = 200;
const CONTEXT_REPLIES = 3;
// Somebody of the guest's own party. Our word lists will never know every way to say that a child or a mother is ill. So a message that no AI may read gets no
// numbered list when it, or what we read with it, names such a person: our team answers, and the list stays for questions about places, cars and papers.
const FAMILY = /\b(?:kids?|child(?:ren)?|bab(?:y|ies)|toddlers?|infants?|sons?|daughters?|wife|husband|mom|mum|mother|father|dad|parents?|grand(?:ma|pa|mother|father|parents?)|sister|brother|aunt|uncle|niece|nephew|he|she|him|her)\b|아이(?!폰|패드|디|스)|애가|애들|애기|아기|아들|딸|엄마|어머니|아빠|아버지|부모|할머니|할아버지|남편|아내|와이프|子供|子ども|こども|の子|赤ちゃん|息子|娘|妻|(?<!丈)夫|母|父|両親|祖母|祖父|おばあ|おじい|유아|영아|신생아|乳児|幼児|婴儿(?!车)|嬰兒(?!車)|宝贝|寶貝|孩子|小孩|宝宝|寶寶|儿子|兒子|女儿|女兒|老婆|老公|(?<!大)丈夫|妈|媽|爸|爷爷|爺爺|奶奶|外婆|外公|老人/iu;
const NOT_A_QUESTION = new Set(['system', 'reaction']);
const DONE = new Set(['sent', 'unknown', 'sending', 'answering']);

// ── 손님에게 붙이는 글 ──
/** On the first reply of a consultation: who answers, how to reach a person, how to stop. */
export const AUTO_INTRO = {
  en: '🤖 This is an automatic reply from CocoTrip\'s AI assistant. To talk to a person, send HUMAN. To end this chat, send STOP.',
  ko: '🤖 CocoTrip AI 상담 도우미가 자동으로 보낸 답장입니다. 사람과 이야기하시려면 "담당자"라고, 상담을 끝내시려면 STOP이라고 보내 주세요.',
  ja: '🤖 CocoTripのAIアシスタントによる自動返信です。担当者とお話しになりたい場合は「担当者」、相談を終える場合は STOP と送ってください。',
  zh: '🤖 这是CocoTrip的AI助手自动发送的回复。如需人工服务，请发送“人工”；如需结束咨询，请发送 STOP。',
};
/** On every later reply. */
export const AUTO_LABEL = {
  en: '🤖 CocoTrip AI · Send HUMAN for a person',
  ko: '🤖 CocoTrip AI · 사람과 이야기하려면 "담당자"',
  ja: '🤖 CocoTrip AI · 担当者をご希望の場合は「担当者」',
  zh: '🤖 CocoTrip AI · 需要人工服务请发送“人工”',
};
const withFooter = (text, language, first) => `${text}\n\n${(first ? AUTO_INTRO : AUTO_LABEL)[language]}`;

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
    const named = inAnyOrder(waiting, keepFromAi);
    // Judged over all of it: the word about health can stand in an earlier message.
    const told = [...turn.mine.filter(row => near.includes(row) || before.includes(row) || answered.includes(row) || unjudged.includes(row)), ...waiting];
    // Kept on the row, so it holds for the whole consultation, also when a person was asked for, a reply did not go out or its text is gone.
    const care = turn.mine.some(row => row.data.care === true) || inAnyOrder(told, namesCare);
    // Whoever told us about an illness, a diet or a belief goes on about it in words that name nothing ("牛肉，午餐包括吗？"). We cannot tell from
    // the wording, so from then on every question in this consultation is a person's, and no AI reads it.
    const personal = named || near.length > 0 || care;
    // Only the list that just went out, for 30 minutes. After a choice it is used up: the next "1" can be a number of bags.
    // A 👍 on the list is no answer and no question: it does not use the list up.
    const listed = turn.mine.filter(row => row.data.status !== 'waiting' && row.data.status !== 'ignored').at(-1)?.data;
    const listedFor = listed?.status === 'sent' && listed.menuAtMs ? waiting[0].data.sourceAtMs - listed.menuAtMs : -1;
    const menu = listed?.menu && listedFor >= 0 && listedFor <= MENU_MS ? listed.menu : [];
    for (const row of waiting) {
      tx.set(db.collection(AUTO_REPLIES).doc(row.id), { status: stop ? 'handed' : 'answering', answeredBy: messageId,
        reason: stop, needsStaff: Boolean(stop), named, care, personal, updatedAtMs: nowMs }, { merge: true });
    }
    // For the Korean translation: only from a consultation that may be read, with the switch on, and never a part of a sensitive question.
    const translatable = !turn.envelope || !open || turn.full || personal ? [] : waiting.map(row => ({ messageId: row.id, text: texts.get(row.id) || '' })).filter(item => item.text.trim());
    const ids = waiting.map(row => row.id);
    if (stop) return { stop, ids, waiting: waiting.length, question: textOf(waiting), translatable };
    refs.forEach(({ ref }, index) => tx.set(ref, { count: used[index] + 1, updatedAtMs: nowMs }));
    return { stop: '', translatable, waiting: waiting.length, ids, personal, care, list: !FAMILY.test(textOf(told)) && onlyKnownWords(textOf(told)), first: inSession === 0, lastLanguage: before.length ? before.at(-1).data.language : '',
      question: asked, chosen: menuChoice(asked, menu), wantsPerson: waiting.some(row => WANTS_PERSON.test(texts.get(row.id) || '')),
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
  const tell = async reason => {
    if (await alert(reason, { count: turn.waiting }) === true) return;
    await update({ status: reason === 'unknown' ? 'sending' : 'answering', ...(reason === 'danger' ? { reason } : {}) });
  };
  if (turn.stop) {
    await tell(soundsHurt(turn.question) ? 'danger' : 'handed');
    return { code: turn.stop };
  }
  const answer = await decideAnswer(turn, input);
  const language = LANGUAGES.includes(answer.language) ? answer.language : 'en';
  // The promise "our team will answer" goes out only after the team has really been told.
  // Words that no AI read: the policy says that our team reads them, so each of them rings, whatever the reason is called.
  const ring = { count: turn.waiting, always: Boolean(answer.personal) };
  const told = answer.escalate ? await alert(answer.reason, ring) === true : false;
  const alone = answer.escalate && !told && Boolean(answer.undelivered);
  const text = withFooter(alone ? answer.undelivered : answer.reply, language, turn.first);
  // The same manual sentences in Korean, for the admin screen: not a machine translation.
  const textKo = withFooter(alone ? answer.undeliveredKorean : answer.korean, 'ko', turn.first);

  const open = await isOpen();
  const envelope = await db.runTransaction(async tx => {
    const latest = await readTurn(tx, input);
    const allowed = open && latest.envelope && latest.own?.data.status === 'answering' && latest.own.data.answeredBy === messageId
      && !latest.staffActive && !latest.paused;
    tx.set(db.collection(AUTO_REPLIES).doc(messageId), allowed
      ? { status: 'sending', text, textKo, language, entries: answer.entries, menu: alone ? [] : answer.menu || [], menuAtMs: now(), reason: answer.reason, needsStaff: answer.escalate, pause: answer.pause, gap: answer.gap === true, unsentUntilMs: now() + UNSENT_TEXT_MS, updatedAtMs: now() }
      : { status: 'handed', reason: 'CHANGED', needsStaff: true, updatedAtMs: now() }, { merge: true });
    return allowed ? latest.envelope : null;
  });
  const others = turn.ids.filter(id => id !== messageId);
  if (!envelope) {
    await update({ status: 'handed', needsStaff: true }, others);
    if (!told) await tell('handed');
    return { code: 'CHANGED' };
  }
  const receipt = await sendOnce(send, envelope, text, now);
  const status = receiptStatus(receipt);
  const needsStaff = answer.escalate || status !== 'sent';
  // A reply that did not go out is not kept.
  // alertOwed: answered, but the team was not told that the rest is theirs. It is asked once more now, and then every 5 minutes.
  const owed = status === 'sent' && answer.escalate && !told;
  await update({ status, needsStaff, alertOwed: owed, ...(status === 'failed' ? { text: '', textKo: '', menu: [] } : {}), ...(status === 'unknown' ? {} : { unsentUntilMs: null }) });
  if (status !== 'sent') await tell(status === 'failed' ? 'handed' : 'unknown');
  else if (owed && await alert(answer.reason, ring) === true) await update({ alertOwed: false });
  return { code: status === 'sent' ? 'SENT' : status === 'failed' ? 'FAILED' : 'UNKNOWN', escalated: answer.escalate };
}

