/**
 * 답을 기다리는 손님 문의를 운영자에게 다시 알린다 (운영자 2026-12-25 "문의는 10분 안에 답한다").
 *
 * 새 문의 알림(owner-notification-sweep)은 한 번뿐이라, 10분이 지나도록 사람이 답하지 않으면 한 번, 60분에 한 번 더 알리고 끝낸다.
 * 보는 곳: 견적(charter_inquiries), 회사 메일·왓츠앱(external_inbox_messages), 사람에게 넘긴 사이트 채팅(chat_sessions).
 *
 * 규칙
 *   - 한 번 돌 때 많아야 한 통. 여러 건이면 건수와 가장 오래 기다린 시간만 말한다. 이름·메일·전화·글은 읽지도 싣지도 않는다.
 *     (우리 주소에서 온 메일을 빼려고 메일의 답장 주소만 메모리에서 견준다. 저장·기록하지 않는다.)
 *   - 밤 10시~아침 8시에 온 것은 8시 첫 실행에서 "밤사이 답을 기다리는 문의 N건" 한 통으로 낸다.
 *     다친 손님, 사고, 기사가 안 온 일(급한 문의)만 밤에도 10분과 60분에 울린다(운영자 2026-12-29). 봇이 급하다고 적은 글만 본다.
 *     밤에 급하지 않은 문의는 읽어도 아무것도 적지 않는다. 적으면 아침 8시의 한 통에서 빠진다.
 *   - 보내기 전에 WAIT_COLLECTION 에 먼저 적는다(트랜잭션) → 두 실행이 겹쳐도 한 통. 갔는지 모르면 다시 보내지 않고,
 *     확실히 안 간 것만 되돌려 다음 실행이 다시 낸다.
 *   - 답으로 치는 것은 확실히 나간 답장뿐이다. 보내는 중이면 다음 실행이 다시 보고, 실패했거나 결과를 모르면 아직 기다리는 문의다.
 *     답장을 쓰기 시작한 뒤에 들어온 글은 그 답장이 답한 글이 아니다.
 *   - 한 곳을 못 읽어도 나머지는 알린다. 못 읽은 곳은 글과 결과에 남기고 0건이라고 하지 않는다.
 *   - 폰 알림을 받을 기기가 없거나 폰에 확실히 안 갔으면 다른 운영자 알림과 같은 길(notifyOperator)로 보낸다.
 * 손님에게는 아무것도 보내지 않고, 문의·메일·채팅 문서는 읽기만 한다.
 */
import { randomUUID } from 'node:crypto';
import { logger } from '../_shared/log.js';
import { companyGmailInboxConfigForAccount, NOT_GUEST_LABELS } from '../_shared/company-gmail-inbox-registry.js';
import { gmailClient } from '../_shared/company-gmail-inbox.js';
import { AUTO_REPLIES } from '../_shared/auto-reply-center.js';
import { externalInboxConfigs } from '../_shared/adminExternalInboxRead.js';
import { LINE_UNSENT } from '../_shared/line-inbox.js';
import { isGuestMail } from '../_shared/mail-sort.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from '../_shared/external-inbox-store.js';
import { EXTERNAL_INBOX_REPLY_WORKFLOWS, externalInboxReplyDocId } from '../_shared/external-inbox-reply-workflow.js';
import { INBOX_CASES_COLLECTION } from '../_shared/external-inbox-retention.js';
import { OWNER_PUSH_URL, OWNER_SOURCES, isOwnerSourceCandidate, ownerHash, readOwnerNotificationConfig, sourceTime, timeToMs } from '../_shared/owner-notification-policy.js';
import { pruneExpiredOwnerEvents } from '../_shared/owner-notification-delivery.js';
import { OWNER_DELIVERY_TIMEOUT_MS, ownerPushSender, readOwnerDevice } from '../_shared/owner-native-push.js';
import { externalInboxEventAllowed } from './owner-notification-sweep.js';

export const WAIT_COLLECTION = 'owner_inquiry_waits';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FIRST_MS = 10 * MIN;
const SECOND_MS = 60 * MIN;
/** 아침 8시에 낸 문의가 몇 분 뒤 60분이 됐다고 바로 또 울리지 않게. */
const MIN_GAP_MS = 30 * MIN;
const CHECK_BUDGET_MS = 25_000;
/** 한 번에 읽는 수. 오래된 것부터 MAX_PAGES 쪽까지 읽고, 그래도 남으면 글에 "이상"이라고 적는다. */
const LIMIT = { quote: 100, inbox: 300, chat: 100, chatMessages: 300 };
const MAX_PAGES = 5;
/** 자동 답장이 적어 두는 까닭(auto-reply-center.js AUTO_ALERT_REASONS) 가운데 밤에도 울리는 것. */
const URGENT_REASONS = new Set(['danger', 'now']);
const CHANNELS = { whatsapp: '왓츠앱', email: '메일', instagram: '인스타그램', line: '라인', chat: '사이트 채팅', quote: '견적' };
/** 보내기 시작한 지 이만큼 지나도 끝나지 않으면 "보내는 중"이 아니라 결과를 모르는 답장이다. */
const SENDING_MS = 10 * MIN;
/** 글이 아닌 왓츠앱 신호 (external-inbox-store.js NOT_A_QUESTION 과 같다). */
const NOT_A_QUESTION = new Set(['reaction', 'system', LINE_UNSENT]);
const INBOX_FIELDS = [...OWNER_SOURCES.find((spec) => spec.name === EXTERNAL_INBOX_MESSAGES_COLLECTION).fields,
  'gmailReply.autoSubmitted', 'gmailReply.listHeader', 'gmailReply.noReply', 'gmailReply.recipient'];

// ── 시간 ──
export function isQuietTime(ms) {
  const hour = new Date(ms + 9 * HOUR).getUTCHours();
  return hour >= 22 || hour < 8;
}
const lasted = (ms) => {
  const minutes = Math.floor(ms / MIN);
  return minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`;
};

// ── 언제 알릴지 ──
// 글 하나 = { at: 손님이 쓴 때, seenAt: 우리 장부에 들어온 때 }. 기다린 시간은 at 으로 재고,
// 어디까지 봤는지(doneThroughMs)는 seenAt 으로 적는다. 메일은 몇 분 늦게 들어와서 at 으로 적으면 늦게 들어온 글을 영영 건너뛴다.
const oldestOf = (marks) => marks.reduce((a, b) => (b.at < a.at ? b : a));
const lastSeen = (marks) => Math.max(...marks.map((mark) => mark.seenAt));
/** 이 문의에 이미 보낸 알림 수. 10분 알림 뒤에 더 오래된 글이 늦게 들어와도 같은 문의다(같은 알림을 또 보내지 않는다). */
function reminded(state, oldest) {
  if (state?.sent === 1) return oldest.at <= state.sinceMs || oldest.seenAt <= state.sentAtMs ? 1 : 0;
  return state?.sent === 2 && oldest.seenAt <= state.doneThroughMs ? 2 : 0; // 60분 알림 뒤에 들어온 글은 새 문의다
}
const secondDueAt = (state) => Math.max(state.sinceMs + SECOND_MS, (state.sentAtMs || 0) + MIN_GAP_MS);
/** @returns {{ stage: 1|2, night: boolean }|null} night = 알릴 때가 밤이라 아침까지 미룬 것 */
export function dueReminder(oldest, state, nowMs) {
  const sent = reminded(state, oldest);
  if (sent >= 2) return null;
  const dueAt = sent === 1 ? secondDueAt(state) : oldest.at + FIRST_MS;
  if (nowMs < dueAt) return null;
  return { stage: sent === 1 || nowMs - oldest.at >= SECOND_MS ? 2 : 1, night: isQuietTime(dueAt) };
}
/** 자세히 읽을 필요가 있는가. 5분마다 도는 일이라 때가 안 된 문의는 기록만 보고 넘긴다. */
function needsCheck({ marks, partial }, state, nowMs) {
  const fresh = marks.filter((mark) => mark.seenAt > (state?.doneThroughMs || 0));
  if (!fresh.length) return false;
  if (state?.sent === 1 && nowMs >= secondDueAt(state)) return true;
  const unseen = state?.sent ? fresh.filter((mark) => mark.seenAt > state.sentAtMs) : fresh;
  return unseen.length > 0 && (partial || nowMs - oldestOf(unseen).at >= FIRST_MS);
}

// ── 글 ──
/** items = [{ channel, sinceMs, night, unverified }] — 이름도 번호도 없는 값만 받는다. urgent = 밤에 급한 것만 골라 낸 알림 */
export function reminderText(items, nowMs, { failed = [], more = false, urgent = false } = {}) {
  const count = `${items.length}건${more ? ' 이상' : ''}`;
  const oldest = nowMs - Math.min(...items.map((item) => item.sinceMs));
  const night = !urgent && items.some((item) => item.night);
  const channels = Object.keys(CHANNELS).map((key) => [CHANNELS[key], items.filter((item) => item.channel === key).length]).filter(([, n]) => n);
  const title = urgent ? `급한 문의 ${count}이 ${oldest >= SECOND_MS ? '1시간' : '10분'} 넘게 답을 기다려요` : night ? `밤사이 답을 기다리는 문의 ${count}`
    : items.length === 1 && !more ? `${channels[0][0]} 문의가 ${oldest >= SECOND_MS ? '1시간' : '10분'} 넘게 답을 기다려요`
      : `답을 기다리는 문의 ${count}`;
  const body = [`${channels.map(([name, n]) => `${name} ${n}건`).join(', ')}. ${items.length > 1 ? '가장 오래 기다린 시간은' : '기다린 시간은'} ${lasted(oldest)}이에요.`,
    'AI 운영센터를 열어 답해 주세요.',
    items.some((item) => item.unverified) ? '답이 이미 갔는지 확인하지 못한 문의가 있어요.' : '',
    failed.length ? `확인하지 못한 곳이 있어요(${failed.map((key) => CHANNELS[key]).join(', ')}).` : ''].filter(Boolean).join(' ');
  return { title, body };
}

// ── 읽기: 각 곳은 [{ key, channel, marks, partial?, check(doneThroughMs) → { waiting: marks, unverified?, undecided? } }] 를 준다 ──
// undecided = 답장이 지금 나가는 중이다. 알리지도 않고 "답했다"고 적지도 않는다.
/** 오래 기다린 손님이 빠지지 않게 오래된 것부터 끝까지 읽는다. */
async function readOldestFirst(query, limit, { now, deadline }) {
  const docs = [];
  for (let page = query.limit(limit), read = 1; ; read++) {
    const snap = await page.get();
    docs.push(...snap.docs);
    if (snap.docs.length < limit) return { docs, more: false };
    if (read >= MAX_PAGES || now() >= deadline) return { docs, more: true };
    page = query.startAfter(snap.docs.at(-1)).limit(limit);
  }
}

/** 답했거나 답이 나가는 중인 견적. manual_required·not_sent 와, 다시 보내기로 한 때가 지나도 못 보낸 retryable 은 아직 기다리는 문의다. */
function quoteAnswering(workflow, nowMs) {
  return ['sent', 'sending'].includes(workflow?.deliveryStatus) // 멈춘 sending 은 inquiry-response-sweep 이 outcome_unknown 으로 바꾼다
    || (workflow?.deliveryStatus === 'retryable' && workflow.nextDeliveryAttemptAtMs > nowMs - SENDING_MS);
}
async function quoteWaits({ db }, fromMs, context) {
  const { docs, more } = await readOldestFirst(db.collection('charter_inquiries').where('createdAt', '>=', new Date(fromMs)).orderBy('createdAt', 'asc')
    .select('createdAt', 'status', 'isTest', 'testMode', 'responseWorkflow.deliveryStatus', 'responseWorkflow.nextDeliveryAttemptAtMs'), LIMIT.quote, context);
  const groups = docs.flatMap((doc) => {
    const data = doc.data();
    const time = sourceTime(data.createdAt);
    if (!time || !isOwnerSourceCandidate('charter_inquiries', data) || quoteAnswering(data.responseWorkflow, context.nowMs)) return [];
    const at = Math.floor(timeToMs(time));
    const marks = [{ at, seenAt: at }];
    return [{ key: ownerHash('inquiry-wait', 'quote', doc.id), channel: 'quote', marks,
      check: async () => ({ waiting: marks, unverified: data.responseWorkflow?.deliveryStatus === 'outcome_unknown' }) }];
  });
  return { groups, more };
}

/** 메일은 대부분 Gmail 에서 바로 답하므로 그 대화의 표식과 시각, 자동 글인지만 본다(제목·글·주소는 요청하지 않는다). */
async function gmailThread(readThread, config, rows) {
  const data = await readThread(config, rows[0].data.providerThreadId);
  if (!data) return { sent: [], guest: new Set() }; // 지운 대화
  if (!Array.isArray(data.messages) || data.messages.some((m) => !m || !Array.isArray(m.labelIds) || !/^\d+$/.test(m.internalDate || ''))) throw new Error('GMAIL_THREAD_INVALID');
  return {
    // automatic = 자동으로 나간 글의 표시(RFC 3834). 우리 자동 답장은 늘 이 표시를 달고 나간다(company-gmail-reply-sender.js).
    sent: data.messages.filter((m) => m.labelIds.includes('SENT')).map((m) => ({ id: m.id, at: Number(m.internalDate),
      automatic: (m.payload?.headers || []).some((header) => /^auto-submitted$/i.test(header?.name || '') && !/^\s*no\s*(?:;|$)/i.test(header.value || '')) })),
    // 보관함으로 치웠거나(받은편지함 표식 없음) 광고·자동 알림이면 답을 기다리는 문의가 아니다.
    // 두 번째 메일함은 운영자가 직접 고른 표식이라 Gmail 의 분류(CATEGORY_)는 보지 않는다.
    guest: new Set(data.messages.filter((m) => m.labelIds.includes(config.labelId)
      && !m.labelIds.some((label) => NOT_GUEST_LABELS.has(label) && (config.labelId === 'INBOX' || !label.startsWith('CATEGORY_')))).map((m) => m.id)),
  };
}

async function inboxWaits({ db, documentId }, fromMs, context) {
  const { now, nowMs, configs, readThread } = context;
  if (!Object.values(configs).some((config) => config.ready)) return { groups: [], more: false };
  // 확인을 시작한 뒤 들어온 글은 다음 실행이 본다. 지금 섞으면 판정하지 못한 채 "봤다"고 적힌다.
  const { docs, more } = await readOldestFirst(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).where('receivedAtMs', '>=', fromMs)
    .where('receivedAtMs', '<=', nowMs).orderBy('receivedAtMs', 'asc').select(...INBOX_FIELDS), LIMIT.inbox, context);
  const cases = new Map();
  for (const doc of docs) {
    const data = doc.data();
    if (!isOwnerSourceCandidate(EXTERNAL_INBOX_MESSAGES_COLLECTION, data) || !data.caseId || data.sourceAtMs < fromMs || NOT_A_QUESTION.has(data.kind)) continue;
    const config = data.channel === 'email' ? companyGmailInboxConfigForAccount(configs, data.accountId) : configs[data.channel];
    if (!config?.ready) continue;
    if (data.channel === 'email') {
      const mail = data.gmailReply || {};
      const address = String(mail.recipient || '').toLowerCase();
      if (!isGuestMail(data.mailSort) || mail.autoSubmitted || mail.listHeader || mail.noReply || address === config.accountId || address.endsWith('@cocotripkr.com')) continue;
    }
    cases.set(data.caseId, [...(cases.get(data.caseId) || []), { id: doc.id, data, config, at: data.sourceAtMs, seenAt: data.receivedAtMs }]);
  }
  const groups = [...cases].map(([caseId, all]) => ({
    key: ownerHash('inquiry-wait', 'inbox', caseId), channel: all[0].data.channel, marks: all.map(({ at, seenAt }) => ({ at, seenAt })),
    check: async (doneThroughMs) => {
      const fresh = all.filter((row) => row.seenAt > doneThroughMs);
      // 새 문의 알림과 같은 문: 상담이 끝났거나(STOP·24시간) 보관이 끝난 글은 뺀다. 왓츠앱 자동 답장이 붙으면 봇이 끝낸 글도 여기서 빠진다.
      const allowed = await Promise.all(fresh.map((row) => externalInboxEventAllowed(db, row.id, row.data, now(), configs)));
      let rows = fresh.filter((_, index) => allowed[index]);
      if (!rows.length) return { waiting: [] };
      const inboxCase = await db.collection(INBOX_CASES_COLLECTION).doc(caseId).get();
      if (inboxCase.data()?.status === 'closed') return { waiting: [] };
      // 답장은 이미 본 앞 글에 달렸을 수도 있어 같은 상담의 글을 모두 찾아본다.
      const ids = all.slice(-30).map((row) => externalInboxReplyDocId({ channel: row.data.channel, messageId: row.id }));
      const snap = await db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).where(documentId, 'in', ids).select('status', 'updatedAtMs', 'approval.approvedAtMs').limit(30).get();
      const replies = snap.docs.map((doc) => doc.data()).map((reply) => ({ ...reply, approvedAtMs: reply.approval?.approvedAtMs || reply.updatedAtMs }));
      const accepted = replies.filter((reply) => reply.status === 'provider_accepted');
      const sending = replies.filter((reply) => reply.status === 'sending' && nowMs - reply.updatedAtMs < SENDING_MS);
      // 관리 화면의 답장은 운영자가 보내기로 한 때까지 화면에 들어와 있던 글에만 답한 것이다. 보내는 사이 들어온 글은 남는다.
      const coveredBy = (list) => (row) => list.some((reply) => row.seenAt <= reply.approvedAtMs);
      rows = rows.filter((row) => !coveredBy(accepted)(row));
      const answering = rows.filter(coveredBy(sending));
      rows = rows.filter((row) => !answering.includes(row));
      let botUnknown = false; // 봇의 답이 나갔는지 모르는 글: 알림에 "확인하지 못했다"고 적는다.
      if (rows.length && rows[0].data.channel === 'instagram') {
        // 인스타그램 앱에서 쓴 답은 메아리로 온다: 시각만 자동 답장 기록에 남는다(instagram-inbox.js noteStaffAnswers).
        const marks = new Map(await Promise.all(rows.map(async (row) => [row.id, (await db.collection(AUTO_REPLIES).doc(row.id).get()).data()])));
        rows = rows.filter((row) => !(marks.get(row.id)?.staffAtMs >= row.at));
        botUnknown = rows.some((row) => marks.get(row.id)?.status === 'unknown');
      }
      let unverified = botUnknown || replies.some((reply) => !accepted.includes(reply) && !sending.includes(reply) && ['sending', 'outcome_unknown'].includes(reply.status));
      if (rows.length && rows[0].data.channel === 'email') {
        try {
          const { sent: allSent, guest } = await gmailThread(readThread, rows[0].config, rows);
          // 관리 화면에서 보낸 답장은 위에서 이미 셌다. 봇의 글을 찾기 전에 먼저 빼야 봇의 글로 잘못 보지 않는다. 여기서는 Gmail 에서 직접 보낸 답만 본다.
          const sent = allSent.filter(({ at, automatic }) => automatic || !accepted.some((reply) => at >= reply.approvedAtMs - 1000 && at <= reply.updatedAtMs + 1000));
          // 봇이 보낸 답도 Gmail 의 보낸 글이다. 사람이 답한 것으로 세면 그사이 온 손님 글의 알림이 사라진다(email-auto-reply.js 가 번호와 시각을 남긴다).
          const bot = (await Promise.all(all.slice(-30).map((row) => db.collection(AUTO_REPLIES).doc(row.id).get()))).map((mark) => mark.data()).filter((mark) => mark?.sendingAtMs);
          const botIds = new Set(bot.map((mark) => mark.sentMessageId).filter(Boolean));
          // 번호를 받지 못한 봇의 답은 자동 글의 표시로 알아본다. 표시도 보이지 않으면 어느 글이 봇의 것인지 알 수 없다(Gmail 이 적은 시각은 사람 답보다 늦을 수도 있다).
          // 그때는 보내기 시작한 뒤 가장 늦게 나간 글을 봇의 것으로 본다: 사람 답이었다면 알림이 한 번 더 갈 뿐이고, 기다리는 손님을 놓치지 않는다.
          const unsure = bot.filter((mark) => !mark.sentMessageId && mark.status !== 'failed').filter((mark) => {
            const own = sent.find(({ id, at, automatic }) => automatic && at >= mark.sendingAtMs - 1000 && !botIds.has(id));
            if (own) botIds.add(own.id);
            return !own;
          });
          for (const mark of unsure) {
            const last = sent.filter(({ id, at }) => at >= mark.sendingAtMs - 1000 && !botIds.has(id)).sort((x, y) => y.at - x.at)[0];
            if (last) botIds.add(last.id);
          }
          const repliedAtMs = Math.max(0, ...sent.filter(({ id, automatic }) => !automatic && !botIds.has(id)).map(({ at }) => at));
          rows = rows.filter((row) => guest.has(row.data.providerMessageId) && row.at > repliedAtMs);
          unverified ||= unsure.length > 0;
        } catch { unverified = true; } // 놓치는 것보다 한 번 더 알리는 편이 낫다. 글에 "확인하지 못했다"고 적는다.
      }
      if (context.urgentOnly && rows.length) {
        // 봇이 다친 손님이나 급한 일로 적은 글만. 기록을 못 읽으면 이 문의는 "못 읽음"이 되고 아침에 다시 본다.
        const reasons = new Map(await Promise.all(rows.map(async (row) => [row.id, (await db.collection(AUTO_REPLIES).doc(row.id).get()).data()?.reason])));
        rows = rows.filter((row) => URGENT_REASONS.has(reasons.get(row.id)));
      }
      return { waiting: rows.map(({ at, seenAt }) => ({ at, seenAt })), unverified, undecided: answering.length > 0 };
    },
  }));
  return { groups, more };
}

/** staffNeeded = 챗봇이 담당자에게 넘긴 답 (chat.js → chat-relay.js). 표식이 없던 때의 채팅은 알리지 않는다. */
async function chatWaits({ db }, fromMs, context) {
  const field = context.urgentOnly ? 'staffUrgentAtMs' : 'staffNeededAtMs';
  const { docs, more } = await readOldestFirst(db.collection('chat_sessions').where(field, '>=', fromMs).orderBy(field, 'asc')
    .select(field), LIMIT.chat, context);
  const groups = docs.map((doc) => ({
    // partial: 표식은 마지막으로 넘긴 때다. 처음 넘긴 때는 대화에서 읽는다.
    key: ownerHash('inquiry-wait', 'chat', doc.id), channel: 'chat', marks: [{ at: doc.data()[field], seenAt: doc.data()[field] }], partial: true,
    check: async (doneThroughMs) => {
      const messages = await db.collection('chat_sessions').doc(doc.id).collection('messages').where('ts', '>=', new Date(fromMs)).orderBy('ts', 'desc')
        .select('from', 'ts', 'staffNeeded', 'urgent', 'replyStartedAtMs').limit(LIMIT.chatMessages).get();
      const rows = messages.docs.map((message) => message.data()).map((row) => ({ ...row, at: Math.floor(timeToMs(sourceTime(row.ts))) }));
      const answeredAtMs = Math.max(doneThroughMs, ...rows.filter((row) => row.from === 'admin').map((row) => row.replyStartedAtMs || row.at));
      // 상담의 표식과 대화의 글은 따로 저장된다. 글이 아직 안 보여도 표식만으로 기다리는 문의다.
      const handedOver = [doc.data()[field], ...rows.filter((row) => row.staffNeeded === true && (!context.urgentOnly || row.urgent === true)).map((row) => row.at)];
      return { waiting: handedOver.filter((at) => at > answeredAtMs).map((at) => ({ at, seenAt: at })) };
    },
  }));
  return { groups, more };
}

const SOURCES = [
  { read: quoteWaits, channels: ['quote'], day: true }, // 견적은 급한 일이 아니다
  { read: inboxWaits, channels: ['whatsapp', 'email', 'instagram', 'line'] },
  { read: chatWaits, channels: ['chat'] },
];

// ── 기록 ──
const waitRef = (db, key) => db.collection(WAIT_COLLECTION).doc(key);
const row = (patch, nowMs) => ({ version: 1, ...patch, updatedAtMs: nowMs, expiresAtMs: nowMs + 3 * DAY });
const stateOf = (snap) => (snap.exists ? snap.data() : null);

/** 보내기 전에 적는다. 겹친 다른 실행이 먼저 적은 문의는 빠진다. */
async function claim(db, items, nowMs) {
  return db.runTransaction(async (tx) => {
    const states = [];
    for (const item of items) states.push(stateOf(await tx.get(waitRef(db, item.key))));
    const taken = items.map((item, index) => ({ ...item, before: states[index] }))
      .filter(({ before, oldest, stage, lastSeenMs }) => !(before?.doneThroughMs >= lastSeenMs) && reminded(before, oldest) < stage);
    for (const { key, before, sinceMs, stage, lastSeenMs } of taken) {
      tx.set(waitRef(db, key), row({ sinceMs, sent: stage, sentAtMs: nowMs, doneThroughMs: stage === 2 ? lastSeenMs : before?.doneThroughMs || 0 }, nowMs));
    }
    return taken;
  });
}
/** 확실히 안 간 알림만. 그사이 다른 실행이 고친 기록은 건드리지 않는다. */
async function release(db, taken, sentAtMs, nowMs) {
  await db.runTransaction(async (tx) => {
    const states = [];
    for (const item of taken) states.push(stateOf(await tx.get(waitRef(db, item.key))));
    taken.forEach(({ key, before, oldest, sinceMs, stage }, index) => {
      if (states[index]?.sentAtMs !== sentAtMs || states[index].sent !== stage) return;
      tx.set(waitRef(db, key), row({ sinceMs, sent: reminded(before, oldest), sentAtMs: before?.sentAtMs || 0, doneThroughMs: before?.doneThroughMs || 0 }, nowMs));
    });
  });
}

// ── 보내기 ──
/** @returns {Promise<'sent'|'unknown'|'not_sent'>} */
async function pushToPhone(services, env, text, nowMs, send) {
  const config = readOwnerNotificationConfig(env);
  if (!config.enabled) return 'not_sent';
  let device;
  try { device = await readOwnerDevice(services, config); } catch { return 'not_sent'; }
  if (!device || device.nobody) return 'not_sent';
  // 밤 10시를 넘겨 폰에 뜨지 않게, 길어야 한 시간만 붙들어 둔다.
  const sinceMidnight = (nowMs + 9 * HOUR) % DAY;
  // 밤에 내는 것은 급한 문의뿐이라 30분까지 붙들어 둔다.
  const ttlSeconds = isQuietTime(nowMs) ? 1800 : Math.max(60, Math.min(3600, Math.floor((22 * HOUR - sinceMidnight) / 1000)));
  let timer;
  try {
    // tag 는 매번 다르다: 같으면 폰이 앞 알림을 조용히 바꾸기만 한다.
    const sent = await Promise.race([
      send(device.subscription, { ...text, url: OWNER_PUSH_URL, tag: `owner-inquiry-wait-${nowMs}` }, config, { ttlSeconds, sendId: randomUUID() }),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ outcome: 'unknown' }), OWNER_DELIVERY_TIMEOUT_MS); }),
    ]);
    return sent?.outcome === 'accepted' ? 'sent' : ['rejected', 'retryable'].includes(sent?.outcome) ? 'not_sent' : 'unknown';
  } catch { return 'unknown'; } finally { clearTimeout(timer); }
}
async function tellOperator(text, notify) {
  try {
    const result = await notify('cs-overdue', `${text.title}. ${text.body}`, { skipPrefix: true });
    if (result?.ok) return 'sent';
    return ['skipped', 'rejected'].includes(result?.delivery) || result?.error === 'no_token_or_chat' ? 'not_sent' : 'unknown';
  } catch { return 'unknown'; }
}

async function loadServices() {
  const [{ initAdminDb }, { getAuth }, { FieldPath }] = await Promise.all([
    import('../_shared/firebase-admin.js'), import('firebase-admin/auth'), import('firebase-admin/firestore'),
  ]);
  const db = initAdminDb('inquiry-wait-reminder');
  return db ? { db, auth: getAuth(), documentId: FieldPath.documentId() } : null;
}
/** 답을 보낼 수 없는 읽기 전용 열쇠. 한 실행에서 메일함마다 한 번만 연다. */
function threadReader(env, fetchImpl, context) {
  const clients = new Map();
  return async (config, threadId) => {
    if (!clients.has(config.accountId)) clients.set(config.accountId, gmailClient(env, config, fetchImpl, context));
    const get = await clients.get(config.accountId);
    return get(`threads/${encodeURIComponent(threadId)}`, [['format', 'metadata'], ['metadataHeaders', 'Auto-Submitted'], ['fields', 'messages(id,labelIds,internalDate,payload/headers)']], 'message');
  };
}

export async function inquiryWaitReminderTask(options = {}) {
  const env = options.env || process.env;
  const now = options.now || Date.now;
  const nowMs = now();
  if (env.VERCEL_ENV !== 'production') return { ok: true, code: 'PRODUCTION_ONLY' };
  const urgentOnly = isQuietTime(nowMs);
  let services;
  try { services = await (options.loadServices || loadServices)(); } catch { /* 아래에서 같은 답 */ }
  if (!services) return { ok: false, code: 'SERVICES_UNAVAILABLE' };
  const { db } = services;
  const deadline = nowMs + CHECK_BUDGET_MS;
  const context = { now, nowMs, deadline, urgentOnly, configs: externalInboxConfigs(env, nowMs), readThread: threadReader(env, options.fetchImpl || globalThis.fetch, { now, deadline }) };

  const failed = new Set();
  const due = [];
  const sources = SOURCES.filter(({ day }) => !(day && urgentOnly));
  const reads = await Promise.allSettled(sources.map(async ({ read }) => read(services, nowMs - DAY, context)));
  let more = false;
  const groups = reads.flatMap((result, index) => {
    if (result.status === 'rejected') { sources[index].channels.filter((channel) => !['instagram', 'line'].includes(channel) || context.configs[channel]).forEach((channel) => failed.add(channel)); return []; }
    more ||= result.value.more;
    return result.value.groups;
  });
  // 오래 기다린 것부터. 시간이 모자라면 나머지는 다음 실행이 본다.
  groups.sort((a, b) => oldestOf(a.marks).at - oldestOf(b.marks).at);
  // 밤에 울린 것은 따로 적는다: 그래도 답이 없으면 아침 8시의 한 통에 다시 들어간다.
  const stateKey = (key) => (urgentOnly ? ownerHash('inquiry-wait', 'night', key) : key);
  for (const group of groups) {
    if (!group.partial && nowMs - oldestOf(group.marks).at < FIRST_MS) continue;
    if (now() >= deadline) { more = true; break; }
    try {
      const state = stateOf(await waitRef(db, stateKey(group.key)).get());
      if (!needsCheck(group, state, nowMs)) continue;
      const { waiting, unverified = false, undecided = false } = await group.check(state?.doneThroughMs || 0);
      if (!waiting.length) {
        // 답했거나 끝난 문의: 여기까지는 다시 보지 않는다. 그 뒤에 온 글은 새로 센다. 답장이 나가는 중이면 결과를 보고 적는다.
        if (!undecided && !urgentOnly) await waitRef(db, group.key).set(row({ doneThroughMs: lastSeen(group.marks) }, nowMs), { merge: true });
        continue;
      }
      const oldest = oldestOf(waiting);
      const reminder = dueReminder(oldest, state, nowMs);
      if (reminder) due.push({ key: stateKey(group.key), channel: group.channel, oldest, sinceMs: oldest.at, lastSeenMs: lastSeen([...waiting, ...group.marks]), unverified, ...reminder });
    } catch { failed.add(group.channel); }
  }

  const result = { ok: failed.size === 0, code: failed.size ? 'PARTIAL_SOURCE_FAILURE' : 'NOTHING_DUE', due: due.length, reminded: 0, failedSources: [...failed] };
  try {
    const taken = due.length ? await claim(db, due, nowMs) : [];
    if (taken.length) {
      const text = reminderText(taken, nowMs, { failed: result.failedSources, more, urgent: urgentOnly });
      let outcome = await pushToPhone(services, env, text, nowMs, options.send || ownerPushSender(services));
      result.path = 'phone';
      if (outcome === 'not_sent') {
        result.path = 'operator';
        outcome = await tellOperator(text, options.notify || (await import('../_shared/operator-alerts.js')).notifyOperator);
      }
      if (outcome === 'not_sent') await release(db, taken, nowMs, now());
      result.code = { sent: 'REMINDED', unknown: 'OUTCOME_UNKNOWN', not_sent: 'NOT_SENT' }[outcome];
      result.reminded = outcome === 'not_sent' ? 0 : taken.length;
      if (outcome !== 'sent') result.ok = false;
    }
  } catch { Object.assign(result, { ok: false, code: 'REMINDER_FAILED' }); }
  try { await pruneExpiredOwnerEvents(db, nowMs, 25, () => true, WAIT_COLLECTION); } catch { /* 다음 실행이 다시 지운다. */ }
  return result;
}

export default async function handler(req, res) {
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  if (!(await verifyCronRequest(req)).ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const result = await inquiryWaitReminderTask();
  // 정해진 코드와 건수만 남긴다.
  if (!result.ok) logger.warn('[inquiry-wait-reminder]', result);
  return res.status(result.ok ? 200 : 503).json(result);
}
