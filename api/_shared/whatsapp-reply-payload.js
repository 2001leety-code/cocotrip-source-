import { isWhatsAppUserId, validSupportSender } from './whatsapp-support-sessions.js';

function hasOwnErrorLike(value) {
  return Object.hasOwn(value, 'error') || Object.hasOwn(value, 'errors');
}
function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}
function hasIllegalControlChars(value) {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10) || c === 127) return true;
  }
  return false;
}
function isValidProviderMessageId(value) {
  return typeof value === 'string' && value.length <= 512 && /^wamid\.[A-Za-z0-9_+=./-]+$/.test(value);
}
function isValidText(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= 4000 && !hasIllegalControlChars(text);
}

/** Syntax only. Never grants consent, approval or send authority. */
export function buildWhatsAppReplyPayload({ recipient, providerMessageId, text } = {}) {
  if (!validSupportSender(recipient) || !isValidProviderMessageId(providerMessageId) || !isValidText(text)) {
    throw new Error('REPLY_CONTENT_INVALID');
  }
  return { messaging_product: 'whatsapp', recipient_type: 'individual',
    // Meta takes a phone number in `to` and a user ID in `recipient`.
    ...(isWhatsAppUserId(recipient) ? { recipient } : { to: recipient }),
    context: { message_id: providerMessageId }, type: 'text', text: { preview_url: false, body: text } };
}

/** The fixed guide of whatsapp-start-guide.js, with its one start button, or the short line after a START. Syntax only, as above. */
export function buildWhatsAppGuidePayload({ recipient, providerMessageId, text, button, footer } = {}) {
  const payload = buildWhatsAppReplyPayload({ recipient, providerMessageId, text });
  if (!button) return payload;
  // Meta's limits: body 1,024, footer 60, title 20, id 256 characters.
  if (text.length > 1024 || typeof footer !== 'string' || !footer || footer.length > 60 || typeof button.title !== 'string' || !button.title
    || button.title.length > 20 || typeof button.id !== 'string' || !button.id || button.id.length > 256) throw new Error('REPLY_CONTENT_INVALID');
  const { text: _text, ...rest } = payload;
  return { ...rest, type: 'interactive', interactive: { type: 'button', body: { text }, footer: { text: footer },
    action: { buttons: [{ type: 'reply', reply: { id: button.id, title: button.title } }] } } };
}

/** A matched Graph API response proves acceptance, NOT delivery to the customer's phone. */
export function normalizeWhatsAppSendReceipt({ httpStatus, data, expectedRecipient } = {}) {
  const unknown = () => ({ status: 'outcome_unknown' });
  if (!validSupportSender(expectedRecipient) || !Number.isInteger(httpStatus) || httpStatus < 200 || httpStatus > 299) return unknown();
  if (!isPlainObject(data) || data.messaging_product !== 'whatsapp' || hasOwnErrorLike(data)) return unknown();
  if (Object.hasOwn(data, 'message_status') && data.message_status !== 'accepted') return unknown();
  if (!Array.isArray(data.contacts) || data.contacts.length !== 1
    || !Array.isArray(data.messages) || data.messages.length !== 1) return unknown();
  const contact = data.contacts[0];
  const message = data.messages[0];
  if (!isPlainObject(contact) || !isPlainObject(message) || hasOwnErrorLike(contact) || hasOwnErrorLike(message)) return unknown();
  if (contact.input !== expectedRecipient
    || (isWhatsAppUserId(expectedRecipient) ? contact.user_id : contact.wa_id) !== expectedRecipient
    || !isValidProviderMessageId(message.id)) return unknown();
  if (Object.hasOwn(message, 'message_status') && message.message_status !== 'accepted') return unknown();
  return { status: 'provider_accepted', receiptVerified: true, providerMessageId: message.id };
}
