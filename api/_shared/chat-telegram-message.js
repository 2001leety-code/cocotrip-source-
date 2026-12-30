/**
 * Customer chat -> Telegram inquiry alert formatter.
 *
 * All dynamic values are escaped for Telegram HTML parse mode. Only the
 * formatting tags written in this module remain as markup, so customer/model
 * text cannot break the alert or impersonate operator formatting.
 */
import { escapeTelegram } from './escape.js';

export function buildChatTelegramMessage({
  escalate = false,
  staffAnswering = false,
  fixed = false,
  kind = '',
  sessionId = '',
  detectedLang = 'en',
  customerMessage = '',
  customerTranslation = null,
  customerTranslationFailed = false,
  customerReply = '',
  internalReply = '',
  aiTranslation = null,
  kst = '',
} = {}) {
  const safeSessionId = escapeTelegram(sessionId);
  const safeLang = escapeTelegram(detectedLang);
  const safeCustomerMessage = escapeTelegram(customerMessage);
  const safeCustomerTranslation = escapeTelegram(customerTranslation);
  const safeCustomerReply = escapeTelegram(customerReply);
  const safeInternalReply = escapeTelegram(internalReply);
  const safeAiTranslation = escapeTelegram(aiTranslation);
  const safeKst = escapeTelegram(kst);

  const header = staffAnswering ? '🙋 <b>담당자가 맡은 대화 — 손님이 또 썼어요</b>' : escalate
    ? fixed ? '🙋 <b>담당자가 볼 문의 — 정해 둔 답은 나갔어요</b>' : '🚨 <b>긴급 — AI 미답변 (담당자 응답 필요)</b>'
    : '💬 <b>웹 채팅 문의</b>';
  const customerSection = customerTranslation
    ? `<b>📨 고객 (${safeLang}):</b> ${safeCustomerMessage}\n<b>🇰🇷 번역:</b> ${safeCustomerTranslation}`
    : `<b>고객${customerTranslationFailed ? ' ⚠️ 번역 실패' : ''}:</b> ${safeCustomerMessage}`;
  const kindLine = kind ? `\n<b>문의 종류:</b> ${escapeTelegram(kind)}` : '';
  const who = fixed ? '정해 둔 답' : 'AI답변';
  const aiSection = staffAnswering ? '<b>AI:</b> 쉬는 중이라 답하지 않음' : escalate
    ? `<b>${fixed ? '정해 둔 답' : 'AI 판단'}:</b> 담당자 답이 필요함 — 손님에게는 이렇게 나감\n<i>${safeCustomerReply}</i>${internalReply ? `\n<b>AI 노트:</b> ${safeInternalReply}` : ''}`
    : aiTranslation
      ? `<b>${who}:</b> ${safeCustomerReply}\n<b>🇰🇷 번역:</b> ${safeAiTranslation}`
      : `<b>${who}:</b> ${safeCustomerReply}`;

  return `${header}\n\n👤 세션: <code>${safeSessionId}</code>\n🌐 언어: ${safeLang}\n\n${customerSection}${kindLine}\n${aiSection}\n\n⏰ ${safeKst}\n\n💡 이 메시지에 "답장(Reply)" 하면 고객에게 직접 전달됩니다.`;
}

export default buildChatTelegramMessage;
