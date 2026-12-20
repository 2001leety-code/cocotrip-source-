import { HOME_V3 } from '@/lib/homeV3Flag';

/**
 * Italiana (titles) and Lato (text, figures) for the cream pages, asked for the way
 * HomeV3.tsx does: by the page chunk, never by the first-paint bundle, and not while
 * prerendering, where the link would block the first paint. Import for the side effect.
 */
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Italiana&family=Lato:wght@400;700&display=swap';

if (
  HOME_V3
  && typeof document !== 'undefined'
  && !(window as Window & { __PRERENDER_INJECTED?: unknown }).__PRERENDER_INJECTED
  && !document.querySelector('link[href*="family=Italiana"]') // the home was here first
) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS_HREF;
  document.head.appendChild(link);
}
