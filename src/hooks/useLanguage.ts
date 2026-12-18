import { createContext, useContext, useState, useCallback, createElement, useEffect } from 'react';
import type { ReactNode } from 'react';
import { translations, loadLocale, getLocaleSync, type Language, type Translations } from '@/i18n';
import { track } from '@/lib/posthog';

export type LanguageScope = 'customer' | 'admin';

type LanguageContextValue = {
  language: Language;
  t: Translations;
  changeLanguage: (lang: Language) => void;
};

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  t: translations.en,
  changeLanguage: () => {},
});

const STORAGE_KEY_CUSTOMER = 'cocotrip_lang';
const STORAGE_KEY_ADMIN = 'cocotrip_admin_lang';
const SUPPORTED: Language[] = ['en', 'ko', 'ja', 'zh'];

function detectCustomerLanguage(): Language {
  // 0. `?lang=ja` 링크(404 화면·공유 링크) — 스위처를 누른 것과 같게 저장한다. 저장하지 않으면 결제에서 돌아오거나
  //    새로 고침할 때(주소에 lang 이 없다) 언어가 도중에 바뀐다. 지원하지 않는 값은 무시.
  if (typeof window !== 'undefined') {
    const fromUrl = (new URLSearchParams(window.location.search).get('lang') || '').toLowerCase() as Language;
    if (SUPPORTED.includes(fromUrl)) {
      try { window.localStorage.setItem(STORAGE_KEY_CUSTOMER, fromUrl); } catch { /* localStorage unavailable */ }
      return fromUrl;
    }
  }

  // 1. Respect saved user choice
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_CUSTOMER) as Language | null;
      if (saved && SUPPORTED.includes(saved)) return saved;
    }
  } catch { /* localStorage unavailable */ }

  // 2. Auto-detect from browser — 기본 언어 = 영어 (운영자 정책 2026-06-07).
  //    서비스 타깃 = 외국인 인바운드 → 일/중/영 관광객은 자기 언어 자동, 그 외(한국어 포함)는
  //    영어로 폴백. 한국어는 자동설정 안 함 — 운영자 검수용으로 수동 전환(언어 스위처).
  try {
    if (typeof navigator !== 'undefined') {
      const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) || [];
      for (const raw of langs) {
        if (!raw) continue;
        const lower = raw.toLowerCase();
        if (lower.startsWith('ja')) return 'ja';
        if (lower.startsWith('zh')) return 'zh';
        if (lower.startsWith('en')) return 'en';
        // ko 는 의도적으로 자동감지 제외 → 아래 'en' 폴백 (한국어 브라우저도 기본 영어)
      }
    }
  } catch { /* navigator unavailable */ }

  return 'en';
}

function detectAdminLanguage(): Language {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_ADMIN) as Language | null;
      if (saved && SUPPORTED.includes(saved)) return saved;
    }
  } catch { /* localStorage unavailable */ }

  return 'ko';
}

function detectInitialLanguage(scope: LanguageScope): Language {
  if (scope === 'admin') {
    return detectAdminLanguage();
  }
  return detectCustomerLanguage();
}

export function LanguageProvider({
  children,
  scope = 'customer',
}: {
  children: ReactNode;
  scope?: LanguageScope;
}) {
  const storageKey = scope === 'admin' ? STORAGE_KEY_ADMIN : STORAGE_KEY_CUSTOMER;

  const [language, setLanguage] = useState<Language>(() => detectInitialLanguage(scope));
  // 2026-05-06 번들 다이어트: locale 비동기 로드. 첫 paint 시엔 캐시 또는 EN fallback,
  // 비-EN 사용자는 ~100ms 후 chunk 도착하면 setT 로 정확한 locale 적용.
  const [t, setT] = useState<Translations>(() => getLocaleSync(language));

  // language 변경 / 첫 진입 시 chunk 로드 → 캐시에 저장 + state 갱신
  useEffect(() => {
    let cancelled = false;
    loadLocale(language).then((loaded) => {
      if (!cancelled) setT(loaded);
    });
    return () => { cancelled = true; };
  }, [language]);

  const changeLanguage = useCallback((lang: Language) => {
    setLanguage((prev) => {
      // Sprint 2 #7: language_switched event — fire only on actual change.
      // Reading prev inside the setter avoids a stale-closure dep on `language`.
      if (prev !== lang) {
        void track('language_switched', { from: prev, to: lang });
      }
      return lang;
    });
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(storageKey, lang);
      }
    } catch { /* ignore */ }
    // 주소에 `lang` 이 남아 있으면 그 칸만 지운다 — 안 지우면 새로 고침할 때 방금 고른 언어가 되돌아간다.
    if (scope === 'customer' && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.delete('lang');
        window.history.replaceState(window.history.state, '', url);
      }
    }
  }, [storageKey, scope]);

  // Keep <html lang> in sync for SEO / accessibility / system font fallbacks
  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = language;
    }
  }, [language]);

  // Cross-tab language synchronization via storage event
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue && SUPPORTED.includes(e.newValue as Language)) {
        setLanguage(e.newValue as Language);
      }
    };
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, [storageKey]);

  return createElement(LanguageContext.Provider, { value: { language, t, changeLanguage } }, children);
}

export function useLanguage() {
  return useContext(LanguageContext);
}
