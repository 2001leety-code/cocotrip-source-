/**
 * 봇이 매뉴얼로 답하지 못한 질문의 목록 (2026-12-25, 운영자: "그 메뉴얼이 많으면 답하는것도 많아지는거 아닌가").
 * 홈페이지 채팅과 WhatsApp 을 한 목록으로 본다. 매뉴얼에 무엇을 더할지 고르는 데 쓴다.
 *
 * 손님 글은 여기에 옮겨 적지 않는다: 줄에는 원문이 있는 자리만 있고, 읽을 때 원문을 찾아 보여 준다. 원문이 지워지면 목록에서도 사라진다.
 *  - 채팅: manual_gaps/{messageId} → chat_sessions/{sessionId}/messages/{messageId}. 세션을 지울 때 함께 지운다(privacy-retention-sweep.js).
 *  - WhatsApp, 메일: whatsapp_auto_replies/{messageId}.gap → external_inbox_messages/{messageId}. 줄도 원문과 함께 지워진다.
 */
import { externalInboxConfigs, loadExternalInboxDetail } from './adminExternalInboxRead.js';
import { AUTO_REPLIES } from './auto-reply-center.js';
import { withoutContacts } from './whatsapp-message-korean.js';

export const MANUAL_GAPS = 'manual_gaps';
const READ_LIMIT = 200;
const SHOW_LIMIT = 50;

const cut = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const row = (source, id, data, text, textKo) => ({ id, source, createdAtMs: data.createdAtMs, text: cut(text, 1500), textKo: cut(textKo, 3000),
  entries: (Array.isArray(data.entries) ? data.entries : []).filter(entry => /^[A-Z]{3,5}-[A-Z0-9-]+$/.test(entry)).slice(0, 6) });

/** @returns {Promise<{ items: Array<{ id: string, source: 'chat'|'whatsapp'|'email'|'instagram', createdAtMs: number, text: string, textKo: string, entries: string[] }>, more: boolean }>} newest first */
export async function listManualGaps(db, { nowMs = Date.now(), readWhatsApp = id => loadExternalInboxDetail({ db, id, configs: externalInboxConfigs(process.env, nowMs), nowMs }) } = {}) {
  const [chat, whatsapp] = await Promise.all([MANUAL_GAPS, AUTO_REPLIES].map(name => db.collection(name).orderBy('createdAtMs', 'desc').limit(READ_LIMIT).get()));
  const found = [
    ...chat.docs.map(doc => ({ source: 'chat', id: doc.id, data: doc.data() })),
    ...whatsapp.docs.filter(doc => doc.data().gap === true).map(doc => ({ source: ['email', 'instagram'].includes(doc.data().channel) ? doc.data().channel : 'whatsapp', id: doc.id, data: doc.data() })),
  ].filter(item => Number.isSafeInteger(item.data.createdAtMs)).sort((a, b) => b.data.createdAtMs - a.data.createdAtMs);
  const items = await Promise.all(found.slice(0, SHOW_LIMIT).map(async ({ source, id, data }) => {
    if (source === 'chat') {
      const message = await db.collection('chat_sessions').doc(data.sessionId).collection('messages').doc(id).get();
      return message.exists ? row(source, id, data, message.data().text, message.data().textKo) : null;
    }
    // The same gate as the inbox: consent, account and retention are checked again before a guest's words are shown.
    // A read that fails fails the list ("could not be loaded"): a shorter list would look complete.
    // A guest often writes one question in several messages: the others point to the one that was answered.
    const parts = [...whatsapp.docs.filter(doc => doc.id !== id && doc.data().answeredBy === id).map(doc => ({ id: doc.id, data: doc.data() })), { id, data }]
      .sort((a, b) => (a.data.sourceAtMs || 0) - (b.data.sourceAtMs || 0)).slice(-6);
    const messages = (await Promise.all(parts.map(part => readWhatsApp(part.id)))).filter(message => ['text', 'email'].includes(message?.kind));
    if (!messages.length) return null;
    // "Answered in part" only when the answer really went out.
    // A mail is kept with its first lines, the signature too: its numbers and addresses are not a part of the question.
    const shown = (message, text) => (message.kind === 'email' ? withoutContacts(text || '') : text);
    const shownText = message => shown(message, message.text);
    return row(source, id, data.status === 'sent' ? data : { ...data, entries: [] }, messages.map(shownText).join('\n'),
      messages.some(message => message.textKo) ? messages.map(message => (message.textKo ? shown(message, message.textKo) : shownText(message))).join('\n') : '');
  }));
  const shown = items.filter(item => item && item.text);
  // more = something may be missing: an older page, or a question whose words are gone or may not be shown.
  return { items: shown, more: found.length > shown.length || chat.docs.length === READ_LIMIT || whatsapp.docs.length === READ_LIMIT };
}
