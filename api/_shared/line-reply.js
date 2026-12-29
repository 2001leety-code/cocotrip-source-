/**
 * 운영자가 눌러서 보내는 라인 답장 (운영자 2026-12-29). 저절로 부르는 곳은 없다: 초안, 확인, 발송 장부(external-inbox-reply-workflow.js)를 지난 글만 온다.
 *
 * 공식 문서(2026-12-29 읽음): developers.line.biz/en/reference/messaging-api (Send push message), docs/messaging-api/retrying-api-request.
 * push 로 보낸다(답장 토큰은 1분뿐). push 는 라인 요금의 "한 달 보낼 수 있는 통 수"에서 1통이 빠진다. 라인 앱에서 손으로 쓴 답은 빠지지 않는다.
 * X-Line-Retry-Key = 이번 발송 시도의 번호. 같은 번호로 다시 물으면 라인이 한 번만 보내고 409 로 알려 준다: 끊겼을 때 두 번 가지 않고 결과를 안다.
 */
import { createHash } from 'node:crypto';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { INBOX_CASES_COLLECTION, inboxCaseAllowsRead, inboxCaseId } from './external-inbox-retention.js';
import { EXTERNAL_INBOX_REPLY_POLICY_VERSION, prepareApprovedExternalInboxReply } from './external-inbox-reply-policy.js';
import { LINE_UNSENT, readLineInboxConfig, validLineUser } from './line-inbox.js';

const PUSH_URL = 'https://api.line.me/v2/bot/message/push';
const ATTEMPT = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
/** 두 번 다 써도 발송 장부가 기다리는 8초(REPLY_SEND_TIMEOUT_MS) 안이다. */
const TRY_MS = 3500;
const token = env => (typeof env.LINE_REPLY_ACCESS_TOKEN === 'string' && /^[A-Za-z0-9+/=._~-]{32,1024}$/.test(env.LINE_REPLY_ACCESS_TOKEN) ? env.LINE_REPLY_ACCESS_TOKEN : '');
const unknown = () => ({ status: 'outcome_unknown' });
const notSent = () => ({ status: 'failed_pre_send', preSendVerified: true });

export function readLineReplyConfig(env = {}, inboxConfig = null) {
  const enabled = env.VERCEL_ENV === 'production' && env.LINE_REPLY_ENABLED === 'true';
  const inboxReady = inboxConfig?.ready === true;
  const replyEnabled = enabled && inboxReady;
  const missing = token(env) ? [] : ['LINE_REPLY_ACCESS_TOKEN'];
  return { enabled, replyEnabled, dispatchEnabled: replyEnabled && !missing.length, accountId: inboxReady ? inboxConfig.accountId : '', missing,
    reason: !enabled ? 'REPLY_DISABLED' : !inboxReady ? 'INBOX_CONNECTION_REQUIRED' : missing.length ? 'SENDER_CONFIGURATION_REQUIRED' : null };
}

/** 받는 사람은 저장해 둔 손님 글에서만 읽는다. 화면이 보낸 번호는 쓰지 않는다. */
export function createLineReplyResolver({ db, inboxConfig, now = Date.now } = {}) {
  return async (tx, request) => {
    if (inboxConfig?.ready !== true || request?.channel !== 'line' || !/^[a-f0-9]{64}$/.test(request.messageId || '')) return null;
    const source = await tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(request.messageId));
    const data = source.exists ? source.data() : null;
    if (!data || data.channel !== 'line' || data.accountId !== inboxConfig.accountId || !validLineUser(data.sender) || data.providerThreadId !== data.sender || data.kind === LINE_UNSENT
      || data.retentionPolicyVersion !== 2 || data.sourceAtMs < inboxConfig.captureStartAtMs || data.caseId !== inboxCaseId(data)
      || request.messageId !== createHash('sha256').update(JSON.stringify(['external-inbox.v1', 'line', data.accountId, data.providerMessageId])).digest('hex')) return null;
    const caseDoc = await tx.get(db.collection(INBOX_CASES_COLLECTION).doc(data.caseId));
    const record = caseDoc.exists ? caseDoc.data() : null;
    if (!inboxCaseAllowsRead(record, data.caseId, now(), data)) return null;
    const expiresAtMs = record.status === 'closed' ? record.deleteAfterMs : 0;
    return { messageId: request.messageId, channel: 'line', accountId: data.accountId, providerMessageId: data.providerMessageId, recipient: data.sender,
      sourceAtMs: data.sourceAtMs, receivedAtMs: data.receivedAtMs, captureStartAtMs: inboxConfig.captureStartAtMs, expiresAtMs, consentVersion: 'line-guest-wrote-first.v1',
      policy: { version: EXTERNAL_INBOX_REPLY_POLICY_VERSION, accountId: inboxConfig.accountId, accountVerified: true, recipientVerified: true, direction: 'inbound', live: true, isEcho: false,
        retention: { policyVersion: 2, caseId: data.caseId, revision: record.revision, status: record.status, deleteAfterMs: expiresAtMs },
        line: { windowVerified: true, blocked: record.blockedAtMs > 0, lastCustomerAtMs: data.sourceAtMs } } };
  };
}

/** 라인의 답 → 우리 말. 오류 글에는 손님 글이 들어 있을 수 있어 HTTP 번호만 적는다. null = 결과를 모른다. */
async function readAnswer(response) {
  if (response.ok || response.status === 409) {
    const body = await response.json().catch(() => null);
    const id = body?.sentMessages?.[0]?.id;
    if (typeof id === 'string' && /^\d{1,64}$/.test(id)) return { status: 'provider_accepted', receiptVerified: true, providerMessageId: id };
    return unknown();
  }
  console.warn(`[LINE_REPLY] provider refused http=${response.status}`);
  // 4xx = 라인이 받지 않았다(열쇠가 틀림, 한 달 통 수를 다 씀 등): 손님께 나가지 않았다. 5xx 는 나갔는지 모른다.
  return response.status >= 400 && response.status < 500 ? notSent() : null;
}

export function createLineReplySender({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  return async ({ envelope, text, attemptId, authorizationExpiresAtMs, signal } = {}) => {
    const startedAtMs = now();
    const config = readLineReplyConfig(env, readLineInboxConfig(env, startedAtMs));
    if (!config.dispatchEnabled || !signal || signal.aborted || !ATTEMPT.test(attemptId || '') || !(authorizationExpiresAtMs > startedAtMs)
      || envelope?.channel !== 'line' || envelope.accountId !== config.accountId || !validLineUser(envelope.recipient)) return notSent();
    const eligible = prepareApprovedExternalInboxReply({ envelope, actorUid: 'line-reply-adapter', flags: { replyEnabled: true }, humanApproved: false, nowMs: startedAtMs,
      request: { messageId: envelope.messageId, channel: 'line', expectedSourceAtMs: envelope.sourceAtMs, key: attemptId, text } });
    if (eligible.code !== 'HUMAN_APPROVAL_REQUIRED') return notSent();
    const body = JSON.stringify({ to: envelope.recipient, messages: [{ type: 'text', text }] });
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt += 1) {
      try {
        const answer = await readAnswer(await fetchImpl(PUSH_URL, { method: 'POST',
          headers: { Authorization: `Bearer ${token(env)}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': attemptId },
          body, signal: AbortSignal.any([signal, AbortSignal.timeout(TRY_MS)]), redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }));
        // 첫 시도의 결과를 모르는 채 다시 물었는데 거절이면, 첫 시도가 나갔는지는 여전히 모른다.
        if (answer) return attempt && answer.status === 'failed_pre_send' ? unknown() : answer;
      } catch { /* 끊겼거나 늦다: 같은 번호로 한 번 더 묻는다 */ }
    }
    return unknown();
  };
}
