import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { HomeV3Copy } from './homeV3Copy';
import { staticPageIsScrolled } from '@/components/page-head/useHeadMarks';
import { FilmLayer } from './FilmLayer';
import { V3Button } from './V3Button';
import { GROUPS_ID } from './sections/Road';

/** Part of the screen the sticky header covers. */
const HEADER_PX = 64;

/**
 * Two marks on <html> while the first screen shows; the header and the chat button
 * live outside this tree, so CSS reads them there.
 *   `data-hero-top`     the header lies on the film: transparent, white text
 *   `data-hero-inview`  the first screen is visible: the closed chat button stays away
 *                       from the three buttons
 * Without the marks the header is cream with dark text, which is readable anywhere. The static
 * page gets its marks from scripts/lib/prerender-strip.mjs.
 */
function useHeroMarks(hero: RefObject<HTMLElement | null>, top: RefObject<HTMLElement | null>, overlay: boolean) {
  useLayoutEffect(() => {
    const heroEl = hero.current;
    const topEl = top.current;
    const prerendering = (window as Window & { __PRERENDER_INJECTED?: boolean }).__PRERENDER_INJECTED === true;
    if (!heroEl || !topEl || prerendering) return;
    const root = document.documentElement;
    if (typeof IntersectionObserver === 'undefined') { // the static page has brought both marks
      root.removeAttribute('data-hero-inview');
      root.removeAttribute('data-hero-top');
      return;
    }
    const mark = (el: Element, visible: boolean) => {
      if (el === heroEl) root.toggleAttribute('data-hero-inview', visible);
      else root.toggleAttribute('data-hero-top', visible && overlay);
    };
    // Set first, measured after, like useHeadMarks.ts: one pass over the page, not two.
    if (!staticPageIsScrolled()) [heroEl, topEl].forEach((el) => mark(el, true));
    for (const el of [heroEl, topEl]) {
      const r = el.getBoundingClientRect();
      mark(el, r.bottom > HEADER_PX && r.top < window.innerHeight);
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((entry) => mark(entry.target, entry.isIntersecting)),
      { rootMargin: `-${HEADER_PX}px 0px 0px 0px` },
    );
    io.observe(heroEl);
    io.observe(topEl);
    return () => {
      io.disconnect();
      root.removeAttribute('data-hero-inview');
      root.removeAttribute('data-hero-top');
    };
  }, [hero, top, overlay]);
}

interface Props {
  copy: HomeV3Copy;
  /** False when the "next trip" strip sits between header and film. */
  overlay: boolean;
}

export function HeroFilm({ copy, overlay }: Props) {
  const hero = useRef<HTMLElement>(null);
  const top = useRef<HTMLSpanElement>(null);
  useHeroMarks(hero, top, overlay);
  const h = copy.hero;

  return (
    <section ref={hero} className="v3-hero" aria-label={copy.aria.intro}>
      <span ref={top} className="v3-hero__top" aria-hidden="true" />
      <div className="v3-hero__title">
        <p className="v3-hero__eyebrow">{h.eyebrow}</p>
        <h1 className="v3-hero__h1" aria-label={h.titleAria}>
          {/* translate="no": 라틴 글꼴에 맞춘 장식 글자다. 브라우저가 옮기면 줄이 서로 겹친다(2026-12-28). */}
          {h.titleLines.map((line) => <span key={line} aria-hidden="true" translate="no">{line} </span>)}
          <span className="v3-hero__accent" aria-hidden="true" translate="no">{h.accent}</span>
        </h1>
      </div>
      <div className="v3-hero__body">
        <p className="v3-hero__lead">{h.lead}</p>
        <nav className="v3-hero__go" aria-label={copy.aria.start}>
          <V3Button to="/planner" label={h.planner} tone="hero" primary />
          <V3Button to="/tours" label={h.tours} tone="hero" />
          <V3Button to="/charter" label={h.charter} tone="hero" />
        </nav>
        <p className="v3-hero__group">
          {h.groupLead}{' '}
          <a href={`#${GROUPS_ID}`}>{h.groupLink}</a>
        </p>
      </div>
      {/* Last in the document so the three buttons come first with the keyboard. */}
      <FilmLayer playLabel={h.video.play} pauseLabel={h.video.pause}>
        <a className="v3-film__credits" href="#credits">{h.creditsLink}</a>
      </FilmLayer>
    </section>
  );
}
