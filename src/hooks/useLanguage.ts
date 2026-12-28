import { createContext, useContext, useState, useCallback, createElement, useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { translations, loadLocale, getLocaleSync, type Language, type Translations } from '@/i18n';
import {
  CUSTOMER_LANGUAGE_KEY, customerLanguage, hasAdminMark, isKoreanAllowed, isLanguage, mayRememberKorean,
  menuLanguages, savedLanguage, speaksPhoneLanguage, subscribeAdminMark,
} from '@/lib/languageAccess';
import { track } from '@/lib/posthog';

export type LanguageScope = 'customer' | 'admin';

type LanguageContextValue = {
  language: Language;
  /** What the language menu may offer on this page (Korean only where lib/languageAccess.ts allows it). */
  languages: readonly Language[];
  t: Translations;
  changeLanguage: (lang: Language) => void;
};

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  languages: menuLanguages(false),
  t: translations.en,
  changeLanguage: () => {},
});

const STORAGE_KEY_ADMIN = 'cocotrip_admin_lang';

function detectCustomerLanguage(pathname: string): Language {
  // 0. `?lang=ja` 링크(404 화면·공유 링크) — 스위처를 누른 것과 같게 저장한다. 저장하지 않으면 결제에서 돌아오거나
  //    새로 고침할 때(주소에 lang 이 없다) 언어가 도중에 바뀐다. 지원하지 않는 값은 무시.
  //    `?lang=ko` 는 한국어가 되는 쪽에서만 읽고, 손님이 법 문서에서 연 것은 저장하지 않는다.
  if (typeof window !== 'undefined') {
    const fromUrl = (new URLSearchParams(window.location.search).get('lang') || '').toLowerCase();
    if (isLanguage(fromUrl) && (fromUrl !== 'ko' || isKoreanAllowed(pathname))) {
      if (fromUrl !== 'ko' || mayRememberKorean(pathname)) {
        try { window.localStorage.setItem(CUSTOMER_LANGUAGE_KEY, fromUrl); } catch { /* localStorage unavailable */ }
      }
      return fromUrl;
    }
  }

  // 1. 저장값 → 2. 브라우저 언어 → 3. 영어 (lib/languageAccess.ts). 저장된 ko 는 여기서 그대로 들고 있고,
  //    한국어가 안 되는 쪽에서는 LanguageProvider 가 보여 주지 않는다 — 나중에 /mood 로 가면 다시 쓴다.
  return customerLanguage(true);
}

function detectAdminLanguage(): Language {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_ADMIN);
      if (isLanguage(saved)) return saved;
    }
  } catch { /* localStorage unavailable */ }

  return 'ko';
}

function detectInitialLanguage(scope: LanguageScope, pathname: string): Language {
  if (scope === 'admin') {
    return detectAdminLanguage();
  }
  return detectCustomerLanguage(pathname);
}

export function LanguageProvider({
  children,
  scope = 'customer',
  pathname = window.location.pathname,
}: {
  children: ReactNode;
  scope?: LanguageScope;
  pathname?: string;
}) {
  const storageKey = scope === 'admin' ? STORAGE_KEY_ADMIN : CUSTOMER_LANGUAGE_KEY;

  // 한국어 = 관리자 전용 (운영자 2026-12-20). `chosen` 은 고른 언어, `language` 는 이 쪽에서 실제로 보여 주는 언어.
  // 그릴 때마다 정하므로 법 문서 ↔ 손님 화면을 오가도 앱을 다시 만들지 않는다.
  const [chosen, setChosen] = useState<Language>(() => detectInitialLanguage(scope, pathname));
  useSyncExternalStore(subscribeAdminMark, hasAdminMark); // 관리자 확인이 쓰이거나 지워지면 바로 다시 그린다
  const koreanAllowed = scope === 'admin' || isKoreanAllowed(pathname);
  const language = chosen === 'ko' && !koreanAllowed ? customerLanguage(false) : chosen;
  // 법 문서에서 고른 한국어는 저장하지 않았으니 손님 화면으로 나가면 끝난다. 저장된 ko 는 그대로 둔다.
  if (chosen !== language && savedLanguage() !== 'ko') setChosen(language);

  // 2026-05-06 번들 다이어트: locale 비동기 로드. 첫 paint 시엔 캐시 또는 EN fallback,
  // 비-EN 사용자는 ~100ms 후 chunk 도착하면 정확한 locale 적용.
  const [loaded, setLoaded] = useState(() => ({ language, t: getLocaleSync(language) }));
  // 새 언어 글이 올 때까지 앞 언어 글이 남는데, 한국어 글은 손님 화면에 한 순간도 남으면 안 된다.
  const t = loaded.language === 'ko' && language !== 'ko' ? getLocaleSync(language) : loaded.t;

  // language 변경 / 첫 진입 시 chunk 로드 → 캐시에 저장 + state 갱신
  useEffect(() => {
    let cancelled = false;
    loadLocale(language).then((locale) => {
      if (!cancelled) setLoaded({ language, t: locale });
    });
    return () => { cancelled = true; };
  }, [language]);

  const changeLanguage = useCallback((lang: Language) => {
    if (lang === 'ko' && !koreanAllowed) return;
    // Sprint 2 #7: language_switched event — fire only on actual change of what the person sees.
    if (language !== lang) {
      void track('language_switched', { from: language, to: lang });
    }
    setChosen(lang);
    if (lang !== 'ko' || scope === 'admin' || mayRememberKorean(pathname)) {
      try { window.localStorage.setItem(storageKey, lang); } catch { /* ignore */ }
    }
    // 주소에 `lang` 이 남아 있으면 그 칸만 지운다 — 안 지우면 새로 고침할 때 방금 고른 언어가 되돌아간다.
    if (scope === 'customer') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.delete('lang');
        window.history.replaceState(window.history.state, '', url);
      }
    }
  }, [storageKey, scope, language, koreanAllowed, pathname]);

  // Keep <html lang> in sync for SEO / accessibility / system font fallbacks
  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      const root = document.documentElement;
      root.lang = language;
      const keep = speaksPhoneLanguage(language);
      root.classList.toggle('notranslate', keep);
      if (keep) root.setAttribute('translate', 'no');
      else root.removeAttribute('translate');
      // The two marks above do not stop Chrome's automatic translation; this tag (index.html) does.
      document.querySelector('meta[name=google]')?.setAttribute('content', keep ? 'notranslate' : '');
    }
  }, [language]);

  // Cross-tab language synchronization via storage event
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== storageKey || !isLanguage(e.newValue)) return;
      if (e.newValue === 'ko' && !koreanAllowed) return;
      setChosen(e.newValue);
    };
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, [storageKey, koreanAllowed]);

  const languages = menuLanguages(koreanAllowed);
  return createElement(LanguageContext.Provider, { value: { language, languages, t, changeLanguage } }, children);
}

export function useLanguage() {
  return useContext(LanguageContext);
}
