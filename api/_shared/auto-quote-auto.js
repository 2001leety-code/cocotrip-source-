/**
 * 견적과 되묻는 글을 저절로 보내기 (2027-01-02, 스위치 auto_quote_send_enabled, 기본 꺼짐).
 *
 * 채우기(auto-quote-run.js)가 "모든 조건이 맞다"고 한 것만 여기로 온다. 하나라도 어긋나면 손님께 나가지 않고, 채워 둔 견적이 그대로 남아 눌러 보낼 수 있다.
 *   - 처리방침이 이 일을 적고 시행된 날(openDate) 뒤에 온 글에만. 비어 있으면 스위치를 켜도 나가지 않는다.
 *   - 스위치 다섯: 견적과 보증금, 링크로 받기, 견적 미리 채우기, 저절로 보내기, 그리고 모두 멈추기가 꺼져 있을 것. 보내기 바로 앞에서 다시 본다. 못 읽으면 꺼짐.
 *   - 한 손님께 하루에 견적 한 번과 되묻기 한 번, 하루 20건, 한 달 300건. 되묻기는 대화마다 한 번(auto-quote.js asked).
 *   - 사람이 먼저: 담당자가 그 대화에서 답했거나, 손님이 더 썼거나, 사람을 찾은 대화에는 보내지 않는다.
 *   - 보낸 글은 봇의 답 기록(AUTO_REPLIES)에도 남긴다. 기다리는 손님 알림과 관리 화면이 그 기록으로 사람의 답과 가른다.
 *   - 갔는지 모르면 다시 보내지 않는다.
 */
import { AUTO_REPLIES, AUTO_REPLY_COUNTERS, AUTO_REPLY_PAUSE_FLAG, UNSENT_TEXT_MS, counterIds, receiptStatus, sendOnce } from './auto-reply-center.js';
import { READY_FLAG } from './auto-quote-run.js';
import { sendReady } from './auto-quote-send.js';
import { DEPOSIT_QUOTE_FLAG } from './deposit-quote.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from './external-inbox-reply-workflow.js';
import { rollingRecipientRefs, sentWithinADay } from './inquiry-auto-ack.js';
import { QUOTE_PAY_FLAG } from './quote-pay.js';
import { isOnAndNotStopped } from './runtime-flags.js';

export const SEND_FLAG = 'auto_quote_send_enabled';
export const ADDRESS_FLAG = 'auto_quote_address_enabled';
/** openDate = 처리방침이 저절로 보내는 견적을 적고 시행된 날(한국). 처리방침을 올리는 PR 이 이 날짜를 함께 적는다. */
export const AUTO_SEND = Object.freeze({ openDate: '', day: 20, month: 300 });
const MARGIN_MS = 10 * 60_000;
const COUNTER = 'quotesend';
const opensAt = (openDate) => (/^\d{4}-\d\d-\d\d$/.test(openDate) ? Date.parse(`${openDate}T00:00:00+09:00`) : Infinity);

/** 담당자나 봇이 이 대화에서 이미 말했는가. 담당자의 저장한 초안도 사람이 맡은 것이다. */
async function spokenFor(db, row) {
  const messages = await db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).where('caseId', '==', row.caseId).limit(60).get();
  if (messages.docs.length >= 60) return true;
  const marks = await Promise.all(messages.docs.flatMap((doc) => [db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).doc(externalInboxReplyDocId({ channel: row.channel, messageId: doc.id })).get(), db.collection(AUTO_REPLIES).doc(doc.id).get()]));
  return marks.some((mark, i) => mark.exists && (i % 2 === 0 || mark.data().pause === true || mark.data().staffAtMs > 0));
}

/** 메일과 WhatsApp: 봇의 답과 같은 길로 한 번. @returns {Promise<{ result: 'sent'|'not_sent'|'unknown', code?: string, error?: string }>} */
export async function replyByItself({ db, row, letter, korean, resolve, send, now }) {
  const ref = db.collection(AUTO_REPLIES).doc(row.sourceId);
  const hidden = (text) => text.replace(/https:\/\/\S+/g, '[결제 링크]');
  const envelope = await db.runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data();
    const staff = await tx.get(db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).doc(externalInboxReplyDocId({ channel: row.channel, messageId: row.sourceId })));
    const source = (await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(row.sourceId))).data();
    const to = await resolve(tx, { channel: row.channel, messageId: row.sourceId });
    if (!to || !source || staff.exists || before && ['waiting', 'answering', 'sending', 'sent', 'unknown'].includes(before.status) && !(before.status === 'sent' && before.needsStaff === true)) return null;
    const at = now();
    const session = source.whatsappSessionId || row.caseId;
    tx.set(ref, { ...(before || { schemaVersion: 1, channel: row.channel, sessionId: session, caseId: row.caseId, sessionStartedAtMs: to.policy?.whatsapp?.session?.startedAtMs || row.sourceAtMs, sourceAtMs: row.sourceAtMs, createdAtMs: at, answeredBy: row.sourceId, entries: [], pause: false, gap: false }),
      status: 'sending', sendingAtMs: at, text: hidden(letter.text), textKo: hidden(korean.text), language: row.language, reason: '', needsStaff: false, unsentUntilMs: at + UNSENT_TEXT_MS, updatedAtMs: at });
    return to;
  });
  if (!envelope) return { result: 'not_sent', code: 'TAKEN', error: '이미 답한 글이에요.' };
  const receipt = await sendOnce(send, envelope, letter.text, now);
  const status = receiptStatus(receipt);
  // 여기서 적지 못해도 줄은 'sending' 으로 남아 몇 분 뒤 알림이 간다(alertStuckAutoReplies).
  await ref.set({ status, sentMessageId: receipt?.providerMessageId || '', needsStaff: status !== 'sent', ...(status === 'failed' ? { text: '', textKo: '' } : {}), ...(status === 'unknown' ? {} : { unsentUntilMs: null }), updatedAtMs: now() }, { merge: true }).catch(() => {});
  return status === 'sent' ? { result: 'sent' } : status === 'unknown' ? { result: 'unknown' } : { result: 'not_sent', code: 'PRE_SEND_FAILURE', error: '보내지 못했어요.' };
}

/**
 * readyQuotes 에 넘기는 auto.
 * @param {object} deps channels = { email, whatsapp, inquiry } 저마다 async ({ row, letter, korean, by }) → { result }, alone(row) = 메일함에서 그 대화에 다른 글이 없는가, payEnv = 결제 환경(없으면 null)
 */
export function createAutoSend({ db, now = Date.now, channels, alone, payEnv, origin, openDate = AUTO_SEND.openDate, limits = AUTO_SEND }) {
  const on = (key) => isOnAndNotStopped(db, key, AUTO_REPLY_PAUSE_FLAG);
  const isOpen = async () => Boolean(payEnv) && now() >= opensAt(openDate) && (await Promise.all([READY_FLAG, SEND_FLAG, DEPOSIT_QUOTE_FLAG, QUOTE_PAY_FLAG].map(on))).every(Boolean);
  return {
    async open(sourceAtMs) {
      if (!(sourceAtMs >= opensAt(openDate)) || !await isOpen()) return { send: false, address: false };
      return { send: true, address: await on(ADDRESS_FLAG) };
    },
    /** @returns {Promise<''|'sent'|'asked'|'unknown'|'later'>} '' = 나가지 않았고, 눌러 보낼 것으로 남았다. later = 메일이 막혀 몇 분 뒤 다시 보낸다 */
    async send({ id, row }) {
      if (row.caseId && await spokenFor(db, row)) return '';
      if (row.channel === 'email' && await alone(row) !== true) return '';
      if (!await isOpen()) return '';
      let marks = [];
      const done = await sendReady(db, { id, rev: row.rev }, { now, uid: 'auto-quote', by: 'auto-quote', channels, payEnv, origin, auto: {
        async gate(tx, { kind, guestEmail, nowMs }) {
          const who = row.channel === 'whatsapp' ? `${row.caseId}@whatsapp` : guestEmail.toLowerCase();
          if (!/^[^@\s]+@[^@\s]+$/.test(who)) return { stop: 'NO_ADDRESS' };
          const sender = rollingRecipientRefs(db, who, nowMs, `quote-${kind}-`);
          const earlier = [];
          for (const ref of [...sender.today, ...sender.yesterday]) earlier.push(await tx.get(ref));
          const counters = counterIds(COUNTER, nowMs).map((name) => db.collection(AUTO_REPLY_COUNTERS).doc(name));
          const used = [];
          for (const ref of counters) used.push((await tx.get(ref)).data()?.count || 0);
          if (sentWithinADay(earlier, nowMs)) return { stop: 'SAME_SENDER' };
          if (used[0] >= limits.day || used[1] >= limits.month) return { stop: 'LIMIT' };
          marks = sender.today;
          return { stop: '', take() {
            counters.forEach((ref, i) => tx.set(ref, { count: used[i] + 1, updatedAtMs: nowMs }));
            for (const ref of sender.today) tx.set(ref, { day: ref.id.slice(0, 10), reservedAtMs: nowMs + MARGIN_MS });
          } };
        },
      } });
      if (done.ok) return done.later ? 'later' : done.quoteId ? 'sent' : 'asked';
      if (done.code === 'UNSURE') return 'unknown';
      // 안 나간 것이 확실하면 그 손님의 하루 한 번을 돌려준다. 못 돌려줘도 덜 보낼 뿐이다.
      await Promise.all(marks.map((ref) => ref.set({ day: ref.id.slice(0, 10), reservedAtMs: 0 }))).catch(() => {});
      return '';
    },
  };
}
