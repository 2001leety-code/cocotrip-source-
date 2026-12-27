/**
 * Public contact details for the screens (design update 2026-12-19, package 0c; whole site since 2026-12-26).
 *
 * The numbers are typed once, in `contactInfo.js`, because the server and the mails read them too. Screens import
 * from here. `tests/unit/contact-single-source.test.ts` fails when a number, a `wa.me/…` or a `tel:…` link is typed
 * anywhere else under `src/`, `api/` or `public/`.
 */
import { WHATSAPP_URL } from './contactInfo.js';

export { PHONE_DISPLAY, PHONE_NUMBER, PHONE_URL, WHATSAPP_DISPLAY, WHATSAPP_NUMBER, WHATSAPP_URL } from './contactInfo.js';

export const CONTACT_EMAIL = 'cocotripkr@gmail.com';

/** WhatsApp chat link, optionally with a pre-filled greeting. */
export function whatsappUrl(text?: string): string {
  return text ? `${WHATSAPP_URL}?text=${encodeURIComponent(text)}` : WHATSAPP_URL;
}

/** `mailto:` link to the public inbox, optionally with a subject line. */
export function mailtoUrl(subject?: string): string {
  const base = `mailto:${CONTACT_EMAIL}`;
  return subject ? `${base}?subject=${encodeURIComponent(subject)}` : base;
}
