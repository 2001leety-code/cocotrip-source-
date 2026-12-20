/**
 * One place for the public contact details (design update 2026-12-19, package 0c).
 *
 * The values are copied from the code the live site serves today:
 *   - WhatsApp: Footer.tsx, ChatWidget.tsx, CharterPage.tsx (`wa.me/…`)
 *   - Email:    CookieBanner.tsx, Privacy.tsx, LinksPage.tsx
 * They are NOT new numbers. When the operator confirms a new WhatsApp number is
 * registered, change the constants below in one small PR — but only after the
 * other call sites have moved here too (plan chapter 9, package W), otherwise
 * only the home would show the new number.
 *
 * The home V3 tree reads contact details from this file only:
 * `tests/unit/contact-single-source.test.ts` fails if a phone number is typed
 * under `src/sections/home/v3`.
 */

/** Digits only, country code first — the form `https://wa.me/<number>` wants. */
export const WHATSAPP_NUMBER = '821087140611';

/** Number as shown to people (same spelling the chat widget's error text uses). */
export const WHATSAPP_DISPLAY = '+82-10-8714-0611';

export const CONTACT_EMAIL = 'cocotripkr@gmail.com';

/** WhatsApp chat link, optionally with a pre-filled greeting. */
export function whatsappUrl(text?: string): string {
  const base = `https://wa.me/${WHATSAPP_NUMBER}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

/** `mailto:` link to the public inbox, optionally with a subject line. */
export function mailtoUrl(subject?: string): string {
  const base = `mailto:${CONTACT_EMAIL}`;
  return subject ? `${base}?subject=${encodeURIComponent(subject)}` : base;
}
