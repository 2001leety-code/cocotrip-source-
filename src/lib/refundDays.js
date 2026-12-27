/**
 * How long a refund takes to reach the guest, in business days — the only place the number is typed (2026-12-26).
 *
 * The site, the chat manual and the quotes said 7 to 10; only the "refund processed" mail said 2 to 5. PayPal's own help
 * (paypal.com help130, read 2026-12-26) gives the same day for a PayPal balance but far longer for a card, so 2 to 5 was
 * the promise we could not keep. Plain JS: the mails (api/) and the screens (src/) read the same line.
 * tests/unit/refund-days-one-answer-20261226.test.ts fails when another number is written next to a refund.
 */
export const REFUND_DAYS = Object.freeze({ min: 7, max: 10 });
