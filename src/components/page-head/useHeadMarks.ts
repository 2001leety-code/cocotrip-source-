import { useLayoutEffect, type RefObject } from 'react';

/** Part of the screen the sticky header covers. */
const HEADER_PX = 64;

/** The script in the static page (scripts/lib/prerender-strip.mjs) knows it before the app does. Asked once. */
export function staticPageIsScrolled(): boolean {
  const w = window as Window & { __heroScrolled?: boolean };
  const scrolled = w.__heroScrolled === true;
  delete w.__heroScrolled;
  return scrolled;
}

/**
 * `data-hero-top` on <html> while the header lies on the head photo: transparent, white
 * text (cream-chrome.css). Same mark as the home's HeroFilm.tsx, so the two cannot differ.
 * `data-hero-inview` stays off on purpose: that one also turns the tab bar to dark glass
 * and hides the chat button, which belongs to the film only.
 * Without the mark the header is cream with dark text, readable anywhere. The static page
 * gets its mark from scripts/lib/prerender-strip.mjs; not from here, where it would be lost.
 */
export function useHeadMarks(mark: RefObject<HTMLElement | null>, overlay: boolean) {
  useLayoutEffect(() => {
    const el = mark.current;
    const prerendering = (window as Window & { __PRERENDER_INJECTED?: boolean }).__PRERENDER_INJECTED === true;
    if (!el || prerendering) return;
    const root = document.documentElement;
    if (!overlay || typeof IntersectionObserver === 'undefined') {
      root.removeAttribute('data-hero-top'); // the static page may have brought one
      return;
    }
    const set = (visible: boolean) => root.toggleAttribute('data-hero-top', visible);
    // Set first, measured after: the other way round the browser works out the whole page twice (1.5 s more for a
    // long itinerary on a slow phone). Measured now, so the first paint does not wait for the observer.
    if (!staticPageIsScrolled()) set(true);
    if (el.getBoundingClientRect().bottom <= HEADER_PX) set(false);
    const io = new IntersectionObserver(
      (entries) => entries.forEach((entry) => set(entry.isIntersecting)),
      { rootMargin: `-${HEADER_PX}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      root.removeAttribute('data-hero-top');
    };
  }, [mark, overlay]);
}
