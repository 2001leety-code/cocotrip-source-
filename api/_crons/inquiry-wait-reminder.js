/**
 * 답을 기다리는 손님 문의를 운영자에게 다시 알린다 (운영자 2026-12-25 "문의는 10분 안에 답한다").
 *
 * 새 문의 알림(owner-notification-sweep)은 한 번뿐이라, 10분이 지나도록 사람이 답하지 않으면 한 번, 60분에 한 번 더 알리고 끝낸다.
 * 보는 곳: 견적(charter_inquiries), 회사 메일·왓츠앱(external_inbox_messages), 사람에게 넘긴 사이트 채팅(chat_sessions).
 *
 * 규칙
 *   - 한 번 돌 때 많아야 한 통. 여러 건이면 건수와 가장 오래 기다린 시간만 말한다. 이름·메일·전화·글은 읽지도 싣지도 않는다.
 *     (우리 주소에서 온 메일을 빼려고 메일의 답장 주소만 메모리에서 견준다. 저장·기록하지 않는다.)
 *   - 밤 10시~아침 8시에는 아무것도 읽지 않고, 8시 첫 실행에서 "밤사이 답을 기다리는 문의 N건" 한 통으로 낸다.
 *   - 보내기 전에 WAIT_COLLECTION 에 먼저 적는다(트랜잭션) → 두 실행이 겹쳐도 한 통. 갔는지 모르면 다시 보내지 않고,
 *     확실히 안 간 것만 되돌려 다음 실행이 다시 낸다.
 *   - 한 곳을 못 읽어도 나머지는 알린다. 못 읽은 곳은 글과 결과에 남기고 0건이라고 하지 않는다.
 *   - 폰 알림을 받을 기기가 없거나 폰에 확실히 안 갔으면 다른 운영자 알림과 같은 길(notifyOperator)로 보낸다.
 * 손님에게는 아무것도 보내지 않고, 문의·메일·채팅 문서는 읽기만 한다.
 */
import { randomUUID } from 'node:crypto';
import { logger } from '../_shared/log.js';
import { companyGmailInboxConfigForAccount } from '../_shared/company-gmail-inbox-registry.js';
import { gmailClient } from '../_shared/company-gmail-inbox.js';
import { externalInboxConfigs } from '../_shared/adminExternalInboxRead.js';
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
const LIMIT = { quote: 100, inbox: 300, chat: 100, chatMessages: 300 };
const CHANNELS = { whatsapp: '왓츠앱', email: '메일', chat: '사이트 채팅', quote: '견적' };
/** 운영자가 이미 답을 보낸(보내는 중인) 견적. manual_required 는 메일 주소가 없거나 발송에 실패한 것이라 아직 기다리는 문의다. */
const QUOTE_ANSWERING = new Set(['sent', 'sending', 'retryable', 'outcome_unknown']);
const REPLY_SENT = new Set(['provider_accepted', 'sending', 'outcome_unknown']);
/** 글이 아닌 왓츠앱 신호 (external-inbox-store.js NOT_A_QUESTION 과 같다). */
const NOT_A_QUESTION = new Set(['reaction', 'system']);
/** Gmail 이 스스로 나눈 광고·자동 알림·영수증, 우리가 쓴 글, 지운 글. */
const NOT_GUEST_LABELS = new Set(['SENT', 'DRAFT', 'SPAM', 'TRASH', 'CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS', 'CATEGORY_UPDATES']);
const INBOX_FIELDS = [...OWNER_SOURCES.find((spec) => spec.name === EXTERNAL_INBOX_MESSAGES_COLLECTION).fields, 'kind',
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
const reminded = (state, sinceMs) => (state?.sinceMs === sinceMs ? state.sent || 0 : 0);
const secondDueAt = (state) => Math.max(state.sinceMs + SECOND_MS, (state.sentAtMs || 0) + MIN_GAP_MS);
/** @returns {{ stage: 1|2, night: boolean }|null} night = 알릴 때가 밤이라 아침까지 미룬 것 */
export function dueReminder(sinceMs, state, nowMs) {
  const sent = reminded(state, sinceMs);
  if (sent >= 2) return null;
  const dueAt = sent === 1 ? secondDueAt(state) : sinceMs + FIRST_MS;
  if (nowMs < dueAt) return null;
  return { stage: sent === 1 || nowMs - sinceMs >= SECOND_MS ? 2 : 1, night: isQuietTime(dueAt) };
}
/** 자세히 읽을 필요가 있는가. 5분마다 도는 일이라 때가 안 된 문의는 기록만 보고 넘긴다. */
function needsCheck({ times, partial }, state, nowMs) {
  const fresh = times.filter((at) => at > (state?.doneThroughMs || 0));
  if (!fresh.length) return false;
  if (state?.sent === 1 && nowMs >= secondDueAt(state)) return true;
  const unseen = state?.sent ? fresh.filter((at) => at > state.sentAtMs) : fresh;
  return unseen.length > 0 && (partial || nowMs - Math.min(...unseen) >= FIRST_MS);
}

// ── 글 ──
/** items = [{ channel, sinceMs, night, unverified }] — 이름도 번호도 없는 값만 받는다. */
export function reminderText(items, nowMs, { failed = [], more = false } = {}) {
  const count = `${items.length}건${more ? ' 이상' : ''}`;
  const oldest = nowMs - Math.min(...items.map((item) => item.sinceMs));
  const night = items.some((item) => item.night);
  const channels = Object.keys(CHANNELS).map((key) => [CHANNELS[key], items.filter((item) => item.channel === key).length]).filter(([, n]) => n);
  const title = night ? `밤사이 답을 기다리는 문의 ${count}`
    : items.length === 1 && !more ? `${channels[0][0]} 문의가 ${oldest >= SECOND_MS ? '1시간' : '10분'} 넘게 답을 기다려요`
      : `답을 기다리는 문의 ${count}`;
  const body = [`${channels.map(([name, n]) => `${name} ${n}건`).join(', ')}. ${items.length > 1 ? '가장 오래 기다린 시간은' : '기다린 시간은'} ${lasted(oldest)}이에요.`,
    'AI 운영센터를 열어 답해 주세요.',
    items.some((item) => item.unverified) ? '메일은 이미 답하셨는지 확인하지 못했어요.' : '',
    failed.length ? `확인하지 못한 곳이 있어요(${failed.map((key) => CHANNELS[key]).join(', ')}).` : ''].filter(Boolean).join(' ');
  return { title, body };
}

// ── 읽기: 각 곳은 [{ key, channel, times, partial?, check(doneThroughMs) → { waiting: ms[], unverified? } }] 를 준다 ──
async function quoteWaits({ db }, fromMs) {
  const snap = await db.collection('charter_inquiries').where('createdAt', '>=', new Date(fromMs)).orderBy('createdAt', 'desc')
    .select('createdAt', 'status', 'isTest', 'testMode', 'responseWorkflow.deliveryStatus').limit(LIMIT.quote).get();
  const groups = snap.docs.flatMap((doc) => {
    const data = doc.data();
    const time = sourceTime(data.createdAt);
    if (!time || !isOwnerSourceCandidate('charter_inquiries', data) || QUOTE_ANSWERING.has(data.responseWorkflow?.deliveryStatus)) return [];
    const at = Math.floor(timeToMs(time));
    return [{ key: ownerHash('inquiry-wait', 'quote', doc.id), channel: 'quote', times: [at], check: async () => ({ waiting: [at] }) }];
  });
  return { groups, more: snap.docs.length >= LIMIT.quote };
}

/** 메일은 대부분 Gmail 에서 바로 답하므로 그 대화의 표식과 시각만 본다(제목·글·주소는 요청하지 않는다). */
async function gmailThread(readThread, config, rows) {
  const data = await readThread(config, rows[0].data.providerThreadId);
  if (!data) return { repliedAtMs: 0, guest: new Set() }; // 지운 대화
  if (!Array.isArray(data.messages) || data.messages.some((m) => !m || !Array.isArray(m.labelIds) || !/^\d+$/.test(m.internalDate || ''))) throw new Error('GMAIL_THREAD_INVALID');
  return {
    repliedAtMs: Math.max(0, ...data.messages.filter((m) => m.labelIds.includes('SENT')).map((m) => Number(m.internalDate))),
    // 보관함으로 치웠거나(받은편지함 표식 없음) 광고·자동 알림이면 답을 기다리는 문의가 아니다.
    // 두 번째 메일함은 운영자가 직접 고른 표식이라 Gmail 의 분류(CATEGORY_)는 보지 않는다.
    guest: new Set(data.messages.filter((m) => m.labelIds.includes(config.labelId)
      && !m.labelIds.some((label) => NOT_GUEST_LABELS.has(label) && (config.labelId === 'INBOX' || !label.startsWith('CATEGORY_')))).map((m) => m.id)),
  };
}

async function inboxWaits({ db, documentId }, fromMs, { nowMs, configs, readThread }) {
  if (!Object.values(configs).some((config) => config.ready)) return { groups: [], more: false };
  const snap = await db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).where('receivedAtMs', '>=', fromMs).orderBy('receivedAtMs', 'desc')
    .select(...INBOX_FIELDS).limit(LIMIT.inbox).get();
  const cases = new Map();
  for (const doc of snap.docs) {
    const data = doc.data();
    if (!isOwnerSourceCandidate(EXTERNAL_INBOX_MESSAGES_COLLECTION, data) || !data.caseId || data.sourceAtMs < fromMs || NOT_A_QUESTION.has(data.kind)) continue;
    const config = data.channel === 'email' ? companyGmailInboxConfigForAccount(configs, data.accountId) : configs.whatsapp;
    if (!config?.ready) continue;
    if (data.channel === 'email') {
      const mail = data.gmailReply || {};
      const address = String(mail.recipient || '').toLowerCase();
      if (mail.autoSubmitted || mail.listHeader || mail.noReply || address === config.accountId || address.endsWith('@cocotripkr.com')) continue;
    }
    cases.set(data.caseId, [...(cases.get(data.caseId) || []), { id: doc.id, data, config }]);
  }
  const groups = [...cases].map(([caseId, all]) => ({
    key: ownerHash('inquiry-wait', 'inbox', caseId), channel: all[0].data.channel, times: all.map((row) => row.data.sourceAtMs),
    check: async (doneThroughMs) => {
      const fresh = all.filter((row) => row.data.sourceAtMs > doneThroughMs);
      // 새 문의 알림과 같은 문: 상담이 끝났거나(STOP·24시간) 보관이 끝난 글은 뺀다. 왓츠앱 자동 답장이 붙으면 봇이 끝낸 글도 여기서 빠진다.
      const allowed = await Promise.all(fresh.map((row) => externalInboxEventAllowed(db, row.id, row.data, nowMs, configs)));
      let rows = fresh.filter((_, index) => allowed[index]);
      if (!rows.length) return { waiting: [] };
      const inboxCase = await db.collection(INBOX_CASES_COLLECTION).doc(caseId).get();
      if (inboxCase.data()?.status === 'closed') return { waiting: [] };
      const ids = rows.slice(0, 30).map((row) => externalInboxReplyDocId({ channel: row.data.channel, messageId: row.id }));
      const replies = await db.collection(EXTERNAL_INBOX_REPLY_WORKFLOWS).where(documentId, 'in', ids).select('status', 'updatedAtMs').limit(30).get();
      let answeredAtMs = Math.max(0, ...replies.docs.map((doc) => doc.data()).filter((row) => REPLY_SENT.has(row.status)).map((row) => row.updatedAtMs));
      let unverified = false;
      if (rows[0].data.channel === 'email' && rows.some((row) => row.data.sourceAtMs > answeredAtMs)) {
        try {
          const { repliedAtMs, guest } = await gmailThread(readThread, rows[0].config, rows);
          answeredAtMs = Math.max(answeredAtMs, repliedAtMs);
          rows = rows.filter((row) => guest.has(row.data.providerMessageId));
        } catch { unverified = true; } // 놓치는 것보다 한 번 더 알리는 편이 낫다. 글에 "확인하지 못했다"고 적는다.
      }
      return { waiting: rows.map((row) => row.data.sourceAtMs).filter((at) => at > answeredAtMs), unverified };
    },
  }));
  return { groups, more: snap.docs.length >= LIMIT.inbox };
}

/** staffNeeded = 챗봇이 담당자에게 넘긴 답 (chat.js → chat-relay.js). 표식이 없던 때의 채팅은 알리지 않는다. */
async function chatWaits({ db }, fromMs) {
  const snap = await db.collection('chat_sessions').where('staffNeededAtMs', '>=', fromMs).orderBy('staffNeededAtMs', 'desc')
    .select('staffNeededAtMs').limit(LIMIT.chat).get();
  const groups = snap.docs.map((doc) => ({
    // partial: 표식은 마지막으로 넘긴 때다. 처음 넘긴 때는 대화에서 읽는다.
    key: ownerHash('inquiry-wait', 'chat', doc.id), channel: 'chat', times: [doc.data().staffNeededAtMs], partial: true,
    check: async (doneThroughMs) => {
      const messages = await db.collection('chat_sessions').doc(doc.id).collection('messages').where('ts', '>=', new Date(fromMs)).orderBy('ts', 'desc')
        .select('from', 'ts', 'staffNeeded').limit(LIMIT.chatMessages).get();
      const rows = messages.docs.map((message) => message.data()).map((row) => ({ ...row, at: Math.floor(timeToMs(sourceTime(row.ts))) }));
      const answeredAtMs = Math.max(doneThroughMs, ...rows.filter((row) => row.from === 'admin').map((row) => row.at));
      return { waiting: rows.filter((row) => row.staffNeeded === true && row.at > answeredAtMs).map((row) => row.at) };
    },
  }));
  return { groups, more: snap.docs.length >= LIMIT.chat };
}

const SOURCES = [
  { read: quoteWaits, channels: ['quote'] },
  { read: inboxWaits, channels: ['whatsapp', 'email'] },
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
      .filter(({ before, sinceMs, stage }) => !(before?.doneThroughMs >= sinceMs) && reminded(before, sinceMs) < stage);
    for (const { key, before, sinceMs, stage, lastMs } of taken) {
      tx.set(waitRef(db, key), row({ sinceMs, sent: stage, sentAtMs: nowMs, doneThroughMs: stage === 2 ? lastMs : before?.doneThroughMs || 0 }, nowMs));
    }
    return taken;
  });
}
/** 확실히 안 간 알림만. 그사이 다른 실행이 고친 기록은 건드리지 않는다. */
async function release(db, taken, sentAtMs, nowMs) {
  await db.runTransaction(async (tx) => {
    const states = [];
    for (const item of taken) states.push(stateOf(await tx.get(waitRef(db, item.key))));
    taken.forEach(({ key, before, sinceMs, stage }, index) => {
      if (states[index]?.sentAtMs !== sentAtMs || states[index].sent !== stage) return;
      tx.set(waitRef(db, key), row({ sinceMs, sent: reminded(before, sinceMs), sentAtMs: before?.sentAtMs || 0, doneThroughMs: before?.doneThroughMs || 0 }, nowMs));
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
  const ttlSeconds = Math.max(60, Math.min(3600, Math.floor((22 * HOUR - sinceMidnight) / 1000)));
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
    return get(`threads/${encodeURIComponent(threadId)}`, [['format', 'minimal'], ['fields', 'messages(id,labelIds,internalDate)']], 'message');
  };
}

export async function inquiryWaitReminderTask(options = {}) {
  const env = options.env || process.env;
  const now = options.now || Date.now;
  const nowMs = now();
  if (env.VERCEL_ENV !== 'production') return { ok: true, code: 'PRODUCTION_ONLY' };
  if (isQuietTime(nowMs)) return { ok: true, code: 'QUIET_HOURS' };
  let services;
  try { services = await (options.loadServices || loadServices)(); } catch { /* 아래에서 같은 답 */ }
  if (!services) return { ok: false, code: 'SERVICES_UNAVAILABLE' };
  const { db } = services;
  const deadline = nowMs + CHECK_BUDGET_MS;
  const context = { nowMs, configs: externalInboxConfigs(env, nowMs), readThread: threadReader(env, options.fetchImpl || globalThis.fetch, { now, deadline }) };

  const failed = new Set();
  const due = [];
  const reads = await Promise.allSettled(SOURCES.map(async ({ read }) => read(services, nowMs - DAY, context)));
  let more = false;
  const groups = reads.flatMap((result, index) => {
    if (result.status === 'rejected') { SOURCES[index].channels.forEach((channel) => failed.add(channel)); return []; }
    more ||= result.value.more;
    return result.value.groups;
  });
  // 오래 기다린 것부터. 시간이 모자라면 나머지는 다음 실행이 본다.
  groups.sort((a, b) => Math.min(...a.times) - Math.min(...b.times));
  for (const group of groups) {
    if (!group.partial && nowMs - Math.min(...group.times) < FIRST_MS) continue;
    if (now() >= deadline) { more = true; break; }
    try {
      const state = stateOf(await waitRef(db, group.key).get());
      if (!needsCheck(group, state, nowMs)) continue;
      const { waiting, unverified = false } = await group.check(state?.doneThroughMs || 0);
      if (!waiting.length) {
        // 답했거나 끝난 문의: 여기까지는 다시 보지 않는다. 그 뒤에 온 글은 새로 센다.
        await waitRef(db, group.key).set(row({ doneThroughMs: Math.max(...group.times) }, nowMs), { merge: true });
        continue;
      }
      const sinceMs = Math.min(...waiting);
      const reminder = dueReminder(sinceMs, state, nowMs);
      if (reminder) due.push({ key: group.key, channel: group.channel, sinceMs, lastMs: Math.max(...waiting, ...group.times), unverified, ...reminder });
    } catch { failed.add(group.channel); }
  }

  const result = { ok: failed.size === 0, code: failed.size ? 'PARTIAL_SOURCE_FAILURE' : 'NOTHING_DUE', due: due.length, reminded: 0, failedSources: [...failed] };
  try {
    const taken = due.length ? await claim(db, due, nowMs) : [];
    if (taken.length) {
      const text = reminderText(taken, nowMs, { failed: result.failedSources, more });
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
