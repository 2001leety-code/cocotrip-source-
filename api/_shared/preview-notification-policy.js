/** Preview outbound delivery is always disabled. Flags cannot opt out. One exception (operator 2026-12-12): email to the single company test address PREVIEW_EMAIL_TEST_RECIPIENT (isPreviewEmailSuppressedFor). Production/development behavior is unchanged. Suppression is neither delivery success nor retryable failure. */

const CHANNEL_FLAGS = {
  email: 'PREVIEW_EMAIL_SUPPRESS',
  sheets: 'PREVIEW_SHEETS_SUPPRESS',
  push: 'PREVIEW_PUSH_SUPPRESS',
  telegram: 'PREVIEW_OPERATOR_NOTIFICATIONS_SUPPRESS',
  discord: 'PREVIEW_OPERATOR_NOTIFICATIONS_SUPPRESS',
};

export const PREVIEW_SUPPRESSION_FLAGS = Object.freeze([...new Set(Object.values(CHANNEL_FLAGS))]);

export function isPreviewSuppressed(channel, env) {
  const e = env || process.env;
  const flag = CHANNEL_FLAGS[channel];
  if (!flag || !e) return false;
  return e.VERCEL_ENV === 'preview';
}

// One plain address after trim + lowercase: no name, <>, comma, semicolon or whitespace (= never two recipients).
const SINGLE_ADDRESS = /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// The preview test recipient, or '' (= no exception). Only structurally company addresses count:
// GMAIL_USER itself or GMAIL_USER with a +tag, or an exact @cocotripkr.com address. Missing or odd value = ''.
function previewEmailTestRecipient(e) {
  const v = String(e.PREVIEW_EMAIL_TEST_RECIPIENT || '').trim().toLowerCase();
  if (!SINGLE_ADDRESS.test(v)) return '';
  const [local, domain] = v.split('@');
  if (domain === 'cocotripkr.com') return v;
  const owner = String(e.GMAIL_USER || '').trim().toLowerCase();
  if (!SINGLE_ADDRESS.test(owner)) return '';
  const [ownerLocal, ownerDomain] = owner.split('@');
  return domain === ownerDomain && (local === ownerLocal || local.startsWith(`${ownerLocal}+`)) ? v : '';
}

// Email gate that looks at the recipient. Production/development: false, same as isPreviewSuppressed('email')
// (the new value is not even read). Preview: suppressed unless `to` is one string equal to the test recipient.
// `to` must be ASCII before lowercasing: some non-ASCII letters lowercase to ASCII (U+212A KELVIN SIGN -> 'k'),
// so 'qa@cocotripKr.com' would compare equal while the mail itself goes to that other address.
export function isPreviewEmailSuppressedFor(to, env) {
  const e = env || process.env;
  if (!isPreviewSuppressed('email', e)) return false;
  const testTo = previewEmailTestRecipient(e);
  const t = typeof to === 'string' ? to.trim() : '';
  return !testTo || !/^[\x21-\x7e]+$/.test(t) || t.toLowerCase() !== testTo;
}

export function isNotificationSuppressed(receipt) {
  return !!receipt && typeof receipt === 'object'
    && receipt.status === 'suppressed'
    && receipt.suppressed === true
    && receipt.reason === 'preview_policy'
    && receipt.retryable === false;
}

export function emailSuppressedReceipt() {
  return { status: 'suppressed', suppressed: true, retryable: false, reason: 'preview_policy', channel: 'email', delivery: 'not_attempted', sent: false };
}

export function sheetsSuppressedReceipt(operation) {
  return { status: 'suppressed', suppressed: true, retryable: false, reason: 'preview_policy', channel: 'sheets', operation, write: 'not_attempted' };
}

export function pushSuppressedReceipt() {
  return { ok: false, status: 'suppressed', suppressed: true, retryable: false, reason: 'preview_policy', channel: 'push', delivery: 'not_attempted', sent: false };
}

// Operator transports (telegram/discord). channel = logical notify channel when known, else the transport.
export function operatorSuppressedReceipt(transport, channel) {
  return { ok: false, status: 'suppressed', suppressed: true, retryable: false, reason: 'preview_policy', transport, channel: channel || transport, delivery: 'not_attempted', sent: false };
}

// total:0 = subscription lookup skipped (not a recipient count); shape unchanged from the existing aggregate.
export function pushBulkSuppressedReceipt() {
  return { status: 'suppressed', suppressed: true, retryable: false, reason: 'preview_policy', channel: 'push', delivery: 'not_attempted', sent: 0, total: 0, expired: 0, authFailed: 0, authFailedDeleted: 0 };
}
