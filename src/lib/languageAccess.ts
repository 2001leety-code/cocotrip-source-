/**
 * Who may read the site in Korean — the one place that decides (owner's decision, 2026-12-20).
 *
 * Guests get English, Japanese and Chinese. Korean is the admin's language: it works on the admin screens,
 * on the MOOD portal and, once Firebase has confirmed the admin, everywhere in that browser. The policy pages
 * stay readable in Korean by anyone, because the company is Korean.
 *
 * No React here: ErrorBoundary needs the same answer outside the language provider.
 */
import type { Language } from '@/i18n';
import { isAdminEmail } from '@/lib/admin';

export const CUSTOMER_LANGUAGE_KEY = 'cocotrip_lang';
/** Written only by syncAdminMark. It picks a display language and opens no data. */
export const ADMIN_MARK_KEY = 'cocotrip_admin_confirmed';
const ADMIN_MARK_EVENT = 'cocotrip:admin-mark';

const ALL_LANGUAGES: readonly Language[] = ['en', 'ko', 'ja', 'zh'];
const GUEST_LANGUAGES: readonly Language[] = ['en', 'ja', 'zh'];

// The router ignores case and a closing slash, so these do too. `/moody` and `/privacy/x` are ordinary pages.
const MOOD_PATH = /^\/mood(\/|$)/i;
const KOREAN_PATH = /^\/((admin|mood)(\/.*)?|(privacy|terms|travel-terms|account-deletion)\/?)$/i;

export function isLanguage(value: unknown): value is Language {
  return ALL_LANGUAGES.includes(value as Language);
}

/** The language menu: every language, or the guests' three. */
export function menuLanguages(koreanAllowed: boolean): readonly Language[] {
  return koreanAllowed ? ALL_LANGUAGES : GUEST_LANGUAGES;
}

export function hasAdminMark(): boolean {
  try { return window.localStorage.getItem(ADMIN_MARK_KEY) === '1'; } catch { return false; }
}

export function isKoreanAllowed(pathname: string): boolean {
  return KOREAN_PATH.test(pathname) || hasAdminMark();
}

/** A guest's Korean on a policy page is for that page only; it must not become the saved choice. */
export function mayRememberKorean(pathname: string): boolean {
  return MOOD_PATH.test(pathname) || hasAdminMark();
}

/** Call with Firebase's answer (null = signed out), never while it is still loading. */
export function syncAdminMark(user: { email: string | null } | null): void {
  const isAdmin = isAdminEmail(user?.email);
  if (isAdmin === hasAdminMark()) return;
  try {
    if (isAdmin) window.localStorage.setItem(ADMIN_MARK_KEY, '1');
    else window.localStorage.removeItem(ADMIN_MARK_KEY);
  } catch { /* localStorage unavailable */ }
  window.dispatchEvent(new Event(ADMIN_MARK_EVENT));
}

function phoneLanguage(): string {
  try { return navigator.language; } catch { return ''; }
}

/**
 * True when the page already speaks the phone's language, so a browser that translates it can only spoil it.
 * The first HTML is English for everyone; Chrome set to "always translate English" decided on that, and then rewrote our
 * own Korean once more ("전세차량" became "전세숫자", owner's phone, 2026-12-28). index.html asks the same thing before the
 * first paint. Traditional Chinese phones are left alone: the site only has Simplified.
 */
export function speaksPhoneLanguage(language: Language, phone = phoneLanguage()): boolean {
  const tag = String(phone).toLowerCase();
  return language !== 'en' && tag.startsWith(language) && !/^zh-(tw|hk|mo|hant)/.test(tag);
}

/** Tells the open page at once, in this tab and in the others. */
export function subscribeAdminMark(onChange: () => void): () => void {
  window.addEventListener(ADMIN_MARK_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(ADMIN_MARK_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function savedLanguage(): Language | null {
  try {
    const saved = window.localStorage.getItem(CUSTOMER_LANGUAGE_KEY);
    return isLanguage(saved) ? saved : null;
  } catch { return null; }
}

/** The saved choice, else the browser's language, else English. A saved `ko` counts only where Korean is allowed. */
export function customerLanguage(koreanAllowed: boolean): Language {
  const saved = savedLanguage();
  if (saved && (koreanAllowed || saved !== 'ko')) return saved;

  // Korean is never picked from the browser (owner's policy, 2026-06-07): a Korean browser gets English.
  try {
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (const raw of langs) {
      const found = GUEST_LANGUAGES.find((lang) => raw && raw.toLowerCase().startsWith(lang));
      if (found) return found;
    }
  } catch { /* navigator unavailable */ }
  return 'en';
}
