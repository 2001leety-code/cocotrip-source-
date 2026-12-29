/**
 * 라인(LINE) 공식 계정으로 온 손님 글 받기 (운영자 2026-12-29). 받아서 보여 줄 뿐이다: 저절로 나가는 답은 없다.
 *
 * 공식 문서(2026-12-29 읽음): developers.line.biz/en/reference/messaging-api, docs/messaging-api/receiving-messages.
 * 서명 = 원문 몸통의 HMAC-SHA256(채널 비밀값)의 base64, 머리글 x-line-signature. 같은 알림이 두 번 올 수 있고, 차례가 바뀔 수 있다.
 * 답장 토큰은 1분 안에 한 번만 쓸 수 있어 사람이 쓰는 답에는 쓰지 못한다. 저장하지도 않는다(보내기 = line-reply.js).
 *
 * 저장하는 것: 라인이 우리 계정에서만 쓰는 손님 번호, 글, 종류, 시각. 이름·사진·프로필은 라인에 묻지 않는다. 단체방 글은 받지 않는다.
 * 손님이 글을 취소하면(unsend) 우리 사본의 글과 번역을 지우고 번호만 남긴다: 같은 글이 다시 배달되어도 되살아나지 않는다. 증빙으로 보호한 상담은 남긴다.
 * 손님이 우리를 차단하면 상담 기록에 때만 적는다: 라인은 차단한 손님에게 보내도 "됐다"고 답하므로, 답장이 간 것처럼 보이면 안 된다.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { INBOX_CASES_COLLECTION, INBOX_CLOSED_RETENTION_DAYS, inboxCaseId, nextInboxCaseOnMessage } from './external-inbox-retention.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION, EXTERNAL_INBOX_STATE_COLLECTION, prepareExternalInboxMessage } from './external-inbox-store.js';
import { INBOX_TRANSLATIONS } from './whatsapp-message-korean.js';

/** 처리방침이 라인 글을 말하는 판의 시행일(한국 날짜). 비어 있는 동안에는 스위치를 켜도 저장하지 않는다. */
export const LINE_OPEN = { date: '' };
/** 손님이 취소한 글. 글은 없고 번호만 남는다. */
export const LINE_UNSENT = 'unsent';
const DAY_MS = 86_400_000;
const MAX_EVENTS = 200;
const KINDS = { text: 'text', image: 'image', video: 'video', audio: 'audio', file: 'document', location: 'location', sticker: 'sticker' };

const setting = (env, key) => (typeof env[key] === 'string' ? env[key] : '');
const secret = value => /^[\x21-\x7e]{16,512}$/.test(value);
export const validLineUser = value => typeof value === 'string' && /^U[0-9a-f]{32}$/.test(value);
export const validLineChannel = value => typeof value === 'string' && /^\d{5,20}$/.test(value);
const messageKey = value => typeof value === 'string' && /^\d{1,64}$/.test(value);
const openMs = () => (/^\d{4}-\d{2}-\d{2}$/.test(LINE_OPEN.date) ? Date.parse(`${LINE_OPEN.date}T00:00:00+09:00`) : 0);

/** 값이 있는지만 본다. 채널 번호(Channel ID)가 우리 계정의 이름표다. */
export function readLineInboxConfig(env = process.env, nowMs = Date.now()) {
  const enabled = env.VERCEL_ENV === 'production' && setting(env, 'LINE_INBOX_ENABLED') === 'true';
  const missing = [
    ...(validLineChannel(setting(env, 'LINE_INBOX_CHANNEL_ID')) ? [] : ['LINE_INBOX_CHANNEL_ID']),
    ...(secret(setting(env, 'LINE_INBOX_CHANNEL_SECRET')) ? [] : ['LINE_INBOX_CHANNEL_SECRET']),
  ];
  const connected = enabled && !missing.length;
  const opensAtMs = openMs();
  const ready = connected && opensAtMs > 0 && nowMs >= opensAtMs;
  return { enabled, connected, ready, status: !enabled ? 'disabled' : ready ? 'ready' : 'not_configured',
    reason: !enabled ? 'DISABLED' : !connected ? 'MISSING_OR_INVALID_CONFIG' : ready ? 'READY' : 'POLICY_NOT_IN_FORCE',
    accountId: connected ? setting(env, 'LINE_INBOX_CHANNEL_ID') : '', captureStartAtMs: ready ? opensAtMs : null,
    retentionDays: ready ? INBOX_CLOSED_RETENTION_DAYS : null, missing: enabled ? missing : [] };
}

export function verifyLineSignature(rawBody, signature, channelSecret) {
  if (!Buffer.isBuffer(rawBody) || !/^[A-Za-z0-9+/]{43}=$/.test(signature || '') || !secret(channelSecret)) return false;
  return timingSafeEqual(Buffer.from(signature, 'base64'), createHmac('sha256', channelSecret).update(rawBody).digest());
}

/** 서명을 확인한 뒤에만. 손님 한 사람과 나누는 대화가 아닌 것은 모두 버린다. */
export function extractLineEvents(payload, { nowMs }) {
  if (!payload || !Array.isArray(payload.events)) throw new Error('PAYLOAD_INVALID');
  if (payload.events.length > MAX_EVENTS) throw new Error('BATCH_TOO_LARGE');
  const found = [];
  for (const event of payload.events) {
    if (event?.mode !== 'active' || event.source?.type !== 'user' || !validLineUser(event.source.userId) || !Number.isSafeInteger(event.timestamp) || event.timestamp <= 0) continue;
    // 라인의 시계가 우리보다 조금 빠를 수 있다.
    const base = { guest: event.source.userId, atMs: Math.min(event.timestamp, nowMs) };
    if (event.type === 'message' && messageKey(event.message?.id)) {
      const kind = Object.hasOwn(KINDS, event.message.type) ? KINDS[event.message.type] : 'unknown';
      found.push({ ...base, type: 'message', mid: event.message.id, kind, text: kind === 'text' && typeof event.message.text === 'string' ? event.message.text : '' });
    } else if (event.type === 'unsend' && messageKey(event.unsend?.messageId)) found.push({ ...base, type: 'unsend', mid: event.unsend.messageId });
    else if (event.type === 'follow' || event.type === 'unfollow') found.push({ ...base, type: event.type });
  }
  return found;
}

const docIdOf = (accountId, mid) => createHash('sha256').update(JSON.stringify(['external-inbox.v1', 'line', accountId, mid])).digest('hex');

/**
 * 손님마다 트랜잭션 하나: 글, 취소, 차단을 일어난 차례대로.
 * @returns {Promise<Array<{ messageId: string, text: string }>>} 새로 저장한 글(번역할 것). 방금 취소된 글은 없다.
 */
export async function storeLineEvents({ db, events, config, now }) {
  const stored = [];
  for (const guest of new Set(events.map(event => event.guest))) {
    stored.push(...await db.runTransaction(async tx => {
      const nowMs = now();
      const { accountId } = config;
      // 처리방침 시행 전에 쓴 글과 보관 기한(30일)이 지난 글은 저장하지 않는다.
      const own = events.filter(event => event.guest === guest && event.atMs >= config.captureStartAtMs && event.atMs + config.retentionDays * DAY_MS > nowMs)
        .sort((a, b) => a.atMs - b.atMs);
      const caseId = inboxCaseId({ channel: 'line', accountId, providerThreadId: guest });
      const caseRef = db.collection(INBOX_CASES_COLLECTION).doc(caseId);
      const ids = [...new Set(own.filter(event => event.mid).map(event => docIdOf(accountId, event.mid)))];
      const [caseDoc, ...docs] = await Promise.all([tx.get(caseRef), ...ids.map(id => tx.get(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(id)))]);
      const rows = new Map(docs.filter(doc => doc.exists).map(doc => [doc.id, doc.data()]));
      const before = caseDoc.exists ? caseDoc.data() : null;
      let record = before;
      const changed = new Set();
      const fresh = new Set();
      const add = (id, event, kind, text) => {
        const { data } = prepareExternalInboxMessage({ channel: 'line', accountId, providerMessageId: event.mid, providerThreadId: guest, sender: guest, subject: '',
          sourceAtMs: event.atMs, kind, text }, { nowMs, retentionDays: config.retentionDays });
        // 새 글을 보낸 손님은 우리를 차단하고 있지 않다: 새 기록에는 차단한 때가 없다.
        record = { ...nextInboxCaseOnMessage(record, data, nowMs), guestAtMs: event.atMs };
        rows.set(id, data);
        changed.add(id);
      };
      for (const event of own) {
        const id = event.mid ? docIdOf(accountId, event.mid) : '';
        const row = rows.get(id);
        if (event.type === 'message' && !row) { add(id, event, event.kind, event.text); fresh.add(id); }
        else if (event.type === 'unsend') {
          // 취소가 글보다 먼저 배달됐다: 뒤에 올 글이 저장되지 않게 빈 자리를 남긴다.
          if (!row) add(id, event, LINE_UNSENT, '');
          else if (row.kind !== LINE_UNSENT && record?.status !== 'protected') { rows.set(id, { ...row, text: '', kind: LINE_UNSENT, truncated: false }); changed.add(id); fresh.delete(id); }
        } else if (['follow', 'unfollow'].includes(event.type) && record && !(record.guestAtMs > event.atMs)) {
          // 저장한 글이 없는 손님이면 아무것도 적지 않는다.
          record = { ...record, blockedAtMs: event.type === 'unfollow' ? event.atMs : 0, guestAtMs: event.atMs };
        }
      }
      for (const id of changed) {
        tx.set(db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(id), rows.get(id));
        if (rows.get(id).kind === LINE_UNSENT) tx.delete(db.collection(INBOX_TRANSLATIONS).doc(id));
      }
      if (record !== before) tx.set(caseRef, record);
      if (fresh.size) tx.set(db.collection(EXTERNAL_INBOX_STATE_COLLECTION).doc('line'), { status: 'connected', accountId, captureStartAtMs: config.captureStartAtMs,
        retentionDays: config.retentionDays, lastAttemptAtMs: nowMs, lastSuccessAtMs: nowMs, lastReceivedAtMs: nowMs, lastErrorCode: '' }, { merge: true });
      return [...fresh].map(id => ({ messageId: id, text: rows.get(id).text }));
    }));
  }
  return stored;
}
