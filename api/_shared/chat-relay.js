/**
 * Customer Chat 양방향 릴레이 헬퍼.
 *
 * 흐름:
 *   1. 고객이 ChatWidget으로 메시지 → /api/chat
 *      → notify('inquiry', ...) → 텔레그램 메시지 발송, message_id 반환
 *      → recordInquiryMessage(messageId, sessionId) 매핑 저장
 *      → saveChatMessage(sessionId, 'customer'/'ai', text)
 *
 *   2. 관리자가 텔레그램에서 해당 메시지에 "답장(Reply)"
 *      → 봇 webhook이 reply_to_message.message_id 수신
 *      → relayAdminReply(replyToMessageId, text)
 *      → 매핑 조회 → chat_sessions/{sessionId}/messages 에 admin 메시지 추가
 *
 *   3. 고객의 ChatWidget이 /api/chat-poll 폴링
 *      → 새 admin 메시지를 표시
 *
 * Firestore:
 *   inquiry_messages/{telegramMessageId} → { sessionId, sentAt }  (TTL 7일 권장)
 *   chat_sessions/{sessionId}/messages/{auto-id} → { from, text, ts, ... }
 */
import { initAdminDb } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { translate } from './translator.js';
import { telegramReplyIdentity, readTelegramReplyReceipt, commitTelegramReply, sendTelegramReplyConfirmation } from './telegram-reply-delivery.js';
import { guestCanRead, isBookingChat, staffReplyFields } from './guest-messenger.js';
import { handToWaitUntil } from './after-response.js';

/**
 * 인쿼리 메시지 → 세션 매핑 저장.
 * 관리자가 답장할 때 reply_to_message.message_id로 sessionId 찾는 데 사용.
 */
export async function recordInquiryMessage({ telegramMessageId, sessionId, language }) {
  if (!telegramMessageId || !sessionId) return false;
  const db = initAdminDb('chat-relay');
  if (!db) return false;
  await db.collection('inquiry_messages').doc(String(telegramMessageId)).set({
    sessionId,
    language: language || 'en',
    sentAt: FieldValue.serverTimestamp(),
  });
  return true;
}

/**
 * 채팅 세션에 메시지 추가.
 * @param {object} args
 * @param {string} args.sessionId
 * @param {'customer'|'ai'|'admin'} args.from
 * @param {string} args.text — 화면에 표시될 텍스트 (번역 후 텍스트)
 * @param {string} [args.adminName]
 * @param {string} [args.originalText] — 운영자 원문 (번역 전 한국어). 감사용
 * @param {string} [args.language] — 텍스트의 언어 (ko/en/ja/zh)
 * @param {{ entries: string[] }} [args.gap] — 매뉴얼로 답하지 못한 질문이면 봇이 고른 번호
 * @param {boolean} [args.translationFailed] — 번역 시도가 실패했는지 (운영자 한글이 그대로 노출됨)
 * @param {boolean} [args.staffNeeded] — 챗봇이 담당자에게 넘긴 답인지
 * @param {boolean} [args.urgent] — 넘긴 답이 사고나 기사 문제인지. 밤에도 답이 늦으면 다시 알린다
 * @param {number} [args.replyStartedAtMs] — 담당자 답장을 받은 때. 번역하고 저장하는 사이 들어온 질문은 이 답이 답한 것이 아니다
 * @param {boolean} [args.returnId] 나중에 담당자에게 넘길 수 있도록 손님 글 번호를 돌려준다.
 * @param {Function} [args.acceptLearned] 배운 답의 마지막 확인과 사용 횟수 기록을 메시지 저장과 함께 한다.
 * @returns {Promise<string|boolean>} 저장했으면 true, gap 이나 returnId가 있으면 그 글의 문서 번호
 */
export async function saveChatMessage({ sessionId, from, text, adminName, originalText, language, translationFailed, ownerFields, gap, staffNeeded, urgent, replyStartedAtMs, returnId = false, acceptLearned }) {
  if (!sessionId || !from || !text) return false;
  const db = initAdminDb('chat-relay');
  if (!db) return false;

  const sessionRef = db.collection('chat_sessions').doc(sessionId);
  const msgRef = sessionRef.collection('messages').doc();

  const payload = {
    from,
    text,
    adminName: adminName || null,
    ts: FieldValue.serverTimestamp(),
  };
  if (originalText && originalText !== text) payload.originalText = originalText;
  if (language) payload.language = language;
  if (translationFailed) payload.translationFailed = true;
  if (staffNeeded === true) payload.staffNeeded = true;
  if (staffNeeded === true && urgent === true) payload.urgent = true;
  if (replyStartedAtMs) payload.replyStartedAtMs = replyStartedAtMs;

  // 채팅과 예약 메신저는 메시지를 저장하는 순간 손님에게 보인다.
  if (acceptLearned) return db.runTransaction(async tx => {
    if (!await acceptLearned(db, tx)) return false;
    tx.set(msgRef, payload);
    tx.set(sessionRef, { lastMessageAt: FieldValue.serverTimestamp(), lastMessageFrom: from, ...(ownerFields || {}) }, { merge: true });
    return true;
  });
  // 담당자의 답장은 글을 먼저 남긴다: 대화에 "답장함"이 적힌 때에는 그 글이 반드시 있다(booking-chat.js 가 봤는지 가른다).
  if (from === 'admin') await msgRef.set(payload);
  await Promise.all([
    ...(from === 'admin' ? [] : [msgRef.set(payload)]),
    // 매뉴얼로 답하지 못한 질문: 자리만 적는다. 손님 글은 옮기지 않는다(manual-gaps.js).
    ...(gap ? [db.collection('manual_gaps').doc(msgRef.id).set({ schemaVersion: 1, sessionId, entries: gap.entries, createdAtMs: Date.now() })] : []),
    sessionRef.set({
      lastMessageAt: FieldValue.serverTimestamp(),
      lastMessageFrom: from,
      ...(from === 'customer' ? {
        // Metadata only. Owner push scans this timestamp, never the message text.
        ownerNotificationEligible: true,
        ownerNotificationAt: FieldValue.serverTimestamp(),
      } : {}),
      ...(from === 'admin' ? staffReplyFields(sessionId, msgRef.id) : {}),
      // 담당자에게 넘긴 때. 답이 늦으면 inquiry-wait-reminder 가 운영자에게 다시 알린다.
      ...(staffNeeded === true ? { staffNeededAtMs: Date.now(), ...(urgent === true ? { staffUrgentAtMs: Date.now() } : {}) } : {}),
      ...(ownerFields || {}),
    }, { merge: true }),
  ]);
  return gap || returnId ? msgRef.id : true;
}

/** 손님 글의 한국어 번역을 그 글과 같은 문서에 둔다: 함께 보이고 함께 지워진다. */
export async function saveChatMessageKorean({ sessionId, messageId, textKo }) {
  const db = initAdminDb('chat-relay');
  if (!db || !sessionId || !messageId || !textKo) return false;
  await db.collection('chat_sessions').doc(sessionId).collection('messages').doc(messageId).update({ textKo });
  return true;
}

/**
 * 관리자가 인쿼리 메시지에 reply한 경우 → 채팅 세션에 admin 메시지 추가.
 *
 * 번역 흐름:
 *   - inquiry_messages/{telegramMessageId}.language = 고객의 마지막 언어
 *   - 한국어가 아니면 → translator.translate(text, customerLang)으로 번역 후 사이트 노출
 *   - 번역 실패 시 → 한국어 원문 그대로 노출 + translationFailed=true 기록
 *
 * @returns {Promise<{
 *   relayed: boolean,
 *   guestCannotRead?: boolean, 메신저가 꺼졌거나 예약이 없어 저장하지 않았다
 *   sessionId?: string,
 *   targetLang?: string,
 *   translated?: boolean,
 *   translationFailed?: boolean,
 * }>}
 */
export async function relayAdminReply({ replyToMessageId, text, adminName, botNamespace, updateId }) {
  if (!replyToMessageId || !text) return { relayed: false };
  const replyStartedAtMs = Date.now();
  // Legacy main-bot caller has no update_id yet. Keep its existing contract, never key by reply target.
  const identity = botNamespace !== undefined || updateId !== undefined
    ? telegramReplyIdentity({ botNamespace, updateId, replyToMessageId, text, adminName: adminName || '관리자' }) : null;
  const db = initAdminDb('chat-relay');
  if (!db) {
    if (identity) throw new Error('RELAY_DATABASE_UNAVAILABLE');
    return { relayed: false };
  }
  if (identity) {
    const completed = await readTelegramReplyReceipt(db, identity);
    if (completed) return completed;
  }

  const mapDoc = await db.collection('inquiry_messages').doc(String(replyToMessageId)).get();
  if (!mapDoc.exists) {
    // 인쿼리 매핑 없음 — 일반 메시지로 처리 (보통 다른 명령어)
    return { relayed: false };
  }

  const { sessionId, language } = mapDoc.data();
  const targetLang = ['ko', 'en', 'ja', 'zh'].includes(language) ? language : 'en';

  if (!await guestCanRead(db, sessionId)) return { relayed: false, guestCannotRead: true };

  // 운영자는 한국어로 답장 → 고객 언어가 한국어가 아니면 번역해서 보여줌
  let displayText = text;
  let translated = false;
  let translationFailed = false;
  if (targetLang !== 'ko') {
    try {
      const t = await translate(text, targetLang);
      if (t) {
        displayText = t;
        translated = true;
      } else {
        translationFailed = true;
      }
    } catch {
      console.warn('[chat-relay.relayAdminReply] translate failed');
      translationFailed = true;
    }
  }

  if (identity) {
    const payload = { from: 'admin', text: displayText, adminName: adminName || null,
      ts: FieldValue.serverTimestamp(), replyStartedAtMs, language: targetLang };
    if (translated && text !== displayText) payload.originalText = text;
    if (translationFailed) payload.translationFailed = true;
    return commitTelegramReply({ db, identity, sessionId, targetLang, payload,
      outcome: { translated, translationFailed }, timestamp: () => FieldValue.serverTimestamp() });
  }
  const saved = await saveChatMessage({
    sessionId,
    from: 'admin',
    text: displayText,
    adminName,
    originalText: translated ? text : undefined,
    language: targetLang,
    translationFailed,
    replyStartedAtMs,
  });
  return { relayed: saved === true, sessionId, targetLang, translated, translationFailed };
}

/** 텔레그램에서 답했는데 손님이 읽을 수 없을 때 담당자에게 보내는 글. */
export const GUEST_CANNOT_READ_TEXT = '⚠️ <b>이 답장은 손님께 가지 않았어요.</b>\n지금은 손님이 이 대화를 열 수 없어요. 예약에 적힌 연락처로 답해 주세요.';

/** 담당자의 답장을 저장한 뒤 부른다. 예약 손님 메신저면 손님께 알리고, 첫 화면 채팅이면 아무것도 하지 않는다. 기다리지 않는다. */
export function tellGuestLater(sessionId) {
  if (!isBookingChat(sessionId)) return;
  handToWaitUntil(import('./guest-reply-alert.js').then(({ tellGuest }) => tellGuest(initAdminDb('guest-reply'), sessionId))
    .catch(error => { console.warn('[guest-reply] alert failed:', error?.message); }));
}

export async function confirmAdminReply({ replyToMessageId, text, adminName, botNamespace, updateId, send }) {
  const identity = telegramReplyIdentity({ botNamespace, updateId, replyToMessageId, text, adminName: adminName || '관리자' });
  const db = initAdminDb('chat-relay');
  if (!db) throw new Error('RELAY_DATABASE_UNAVAILABLE');
  return sendTelegramReplyConfirmation({ db, identity, send, timestamp: () => FieldValue.serverTimestamp() });
}

/**
 * 채팅 세션의 신규 메시지 조회 (since 이후).
 * /api/chat-poll에서 사용.
 *
 * @param {string} sessionId
 * @param {number} sinceMs - epoch ms; 이후 timestamp만 반환
 * @returns {Promise<Array<{ id, from, text, adminName?, ts: number }>>}
 */
export async function getMessagesSince(sessionId, sinceMs = 0) {
  if (!sessionId) return [];
  const db = initAdminDb('chat-relay');
  if (!db) return [];

  const since = new Date(sinceMs || 0);
  const snap = await db.collection('chat_sessions').doc(sessionId)
    .collection('messages')
    .where('ts', '>', since)
    .orderBy('ts', 'asc')
    .limit(50)
    .get();

  const out = [];
  snap.forEach((doc) => {
    const d = doc.data();
    const ms = d.ts?.toMillis ? d.ts.toMillis() : Date.now();
    out.push({
      id: doc.id,
      from: d.from,
      text: d.text,
      adminName: d.adminName || null,
      ts: ms,
    });
  });
  return out;
}
