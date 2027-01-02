/**
 * The company's phone and WhatsApp number — the only place they are typed (2026-12-26).
 *
 * Plain JS so that the site (src/), the server (api/) and the mails read the same line; `contact.ts` re-exports it
 * for the screens. `index.html` is static and cannot import: it keeps one copy, and
 * `tests/unit/contact-single-source.test.ts` fails when that copy differs or when a number is typed anywhere else.
 *
 * To move WhatsApp to another number, change WHATSAPP_NUMBER only. The number for calls stays as it is.
 */

/** Number for phone calls. Digits only, country code first. */
export const PHONE_NUMBER = '821087140611';

/** Number for WhatsApp, the form `https://wa.me/<number>` wants. The same line as the phone today. */
export const WHATSAPP_NUMBER = PHONE_NUMBER;

const spelled = (number, afterCountry) => number.replace(/^(\d{2})(\d{2})(\d{4})(\d{4})$/, `+$1${afterCountry}$2-$3-$4`);

/** "+82-10-0000-0000": mails, voucher, PDF and error texts. */
export const WHATSAPP_DISPLAY = spelled(WHATSAPP_NUMBER, '-');
/** "+82 10-0000-0000": the inquiry receipt mail. */
export const WHATSAPP_DISPLAY_SPACED = spelled(WHATSAPP_NUMBER, ' ');
/** "+82 10-0000-0000": the site footer. */
export const PHONE_DISPLAY = spelled(PHONE_NUMBER, ' ');

export const PHONE_URL = `tel:+${PHONE_NUMBER}`;
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}`;

/** The public inbox. Here and not in `contact.ts`, so that the menu (first screen) does not pull the link helpers in. */
export const CONTACT_EMAIL = 'cocotripkr@gmail.com';
