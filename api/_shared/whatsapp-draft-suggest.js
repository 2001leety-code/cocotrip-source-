/**
 * AI 답 초안에 넘기는 손님 글 묶음 (WhatsApp 2026-12-08, 회사 메일 2026-12-10).
 * 답 문장은 support-manual-draft.js 가 매뉴얼에서 만든다. 저장·발송 코드가 없다.
 */
export const WHATSAPP_DRAFT_MAX_CHARS = 4000; // external-inbox-reply-policy.js 저장 규칙과 같다

/** channel 'email' also takes the subject. The subject is customer data too, so it goes inside the same data block. */
export function buildCustomerDataBlock({ customerText, channel = 'whatsapp', subject = '' }) {
  // The customer cannot close the data block early: strip until nothing changes, so nested tags cannot rebuild one.
  let data = channel === 'email' ? `Subject: ${String(subject || '')}\n\n${String(customerText || '')}` : String(customerText || '');
  for (let previous = ''; previous !== data;) {
    previous = data;
    data = data.replace(/<\/?\s*customer_message\s*>/gi, '');
  }
  return `<customer_message>\n${data}\n</customer_message>\n\nPick the entries now.`;
}
