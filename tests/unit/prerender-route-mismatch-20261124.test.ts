// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeRoutePath, stampHeroMarks, stampPrerenderRoute } from '../../scripts/lib/prerender-strip.mjs';

// 2026-11-24: routes that are not prerendered (/mypage, /my-plans/…, /booking/manage, /s/…) are served
// the prerendered HOME html by Vercel's rewrite, so the home page showed until the app replaced it.
// The build stamps each prerendered html with its own route; a tiny script in index.html hides the page
// body (#root main — or all of #root on screens without the shared menus) when the address differs,
// and src/main.tsx un-hides it in the app's first commit.

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const indexHtml = read('index.html');
const guardScript = (() => {
  const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = scripts.filter((s) => s.includes('data-prerender-route'));
  if (found.length !== 1) throw new Error(`index.html: expected 1 route guard script, found ${found.length}`);
  return found[0];
})();

function runGuard(stamp: string | null, pathname: string) { // pathname may carry ?query
  document.head.querySelector('#cc-route-mismatch')?.remove();
  if (stamp === null) document.documentElement.removeAttribute('data-prerender-route');
  else document.documentElement.setAttribute('data-prerender-route', stamp);
  window.history.replaceState(null, '', pathname);
  new Function(guardScript)();
  return document.getElementById('cc-route-mismatch');
}

afterEach(() => {
  document.head.querySelector('#cc-route-mismatch')?.remove();
  document.documentElement.removeAttribute('data-prerender-route');
  vi.useRealTimers();
});

describe('stampPrerenderRoute', () => {
  it('writes the route on <html>, trailing slash dropped, root kept', () => {
    expect(stampPrerenderRoute('<!DOCTYPE html><html lang="en"><head>', '/planner/'))
      .toBe('<!DOCTYPE html><html data-prerender-route="/planner" lang="en"><head>');
    expect(stampPrerenderRoute('<html>', '/')).toBe('<html data-prerender-route="/">');
    expect(stampPrerenderRoute('<html>', '/a"b')).toBe('<html data-prerender-route="/a&#34;b">');
    expect(stampPrerenderRoute('<html>', '/$&')).toBe('<html data-prerender-route="/$&#38;">');
  });

  it('writes nothing when the route is unknown (unstamped = never hidden; a wrong "/" would hide every page)', () => {
    expect(stampPrerenderRoute('<html>', undefined as unknown as string)).toBe('<html>');
    expect(stampPrerenderRoute('<html>', '')).toBe('<html>');
  });

  it('normalizes the same way the index.html script does', () => {
    expect(normalizeRoutePath('/index.html')).toBe('/');
    expect(normalizeRoutePath('/guide/x/')).toBe('/guide/x');
    expect(normalizeRoutePath('/')).toBe('/');
  });

  it('vite.config.ts stamps every prerendered route in postProcess', () => {
    expect(read('vite.config.ts')).toMatch(/renderedRoute\.html = stampPrerenderRoute\(stampHeroMarks\(stripPrerenderOnlyTags\(renderedRoute\.html\)\), renderedRoute\.originalRoute\)/);
  });
});

describe('stampHeroMarks: a static page with the header on its photo says so', () => {
  const page = (cls: string) => `<!DOCTYPE html><html lang="en"><body><div class="${cls}"></div></body></html>`;

  it('marks the new home and the photo heads, nothing else', () => {
    expect(stampHeroMarks(page('ec-cream v3-hero'))).toContain('<html data-hero-top="" data-hero-inview="" lang="en">');
    expect(stampHeroMarks(page('page-head page-head--overlay'))).toContain('<html data-hero-top="" lang="en">');
    expect(stampHeroMarks(page('ph-mark'))).toContain('<html data-hero-top="" lang="en">'); // tour detail
    const noOverlay = '<html><header class="page-head"><span class="ph-mark"></span></header></html>';
    expect(stampHeroMarks(noOverlay)).toBe(noOverlay);
    for (const cls of ['home-dope-hero', 'page-head', 'v3-hero__top', 'xv3-hero']) expect(stampHeroMarks(page(cls)), cls).toBe(page(cls));
  });

  it('the marks go with the first commit of the app, and at once when the html belongs to another address', () => {
    const main = read('src/main.tsx');
    // ...but not when the page that mounts has a head of its own: that one sets or clears them, the header does not blink.
    expect(main).toContain("if (!document.querySelector('.v3-hero, .ph-mark')) root.removeAttribute('data-hero-top');");
    expect(main).toContain("if (!document.querySelector('.v3-hero')) root.removeAttribute('data-hero-inview');");
    const html = document.documentElement;
    const mark = () => { html.setAttribute('data-hero-top', ''); html.setAttribute('data-hero-inview', ''); };
    mark();
    runGuard('/', '/mypage');
    expect([html.hasAttribute('data-hero-top'), html.hasAttribute('data-hero-inview')]).toEqual([false, false]);
    mark();
    runGuard('/', '/');
    expect([html.hasAttribute('data-hero-top'), html.hasAttribute('data-hero-inview')]).toEqual([true, true]);
    html.removeAttribute('data-hero-top');
    html.removeAttribute('data-hero-inview');
  });
});

describe('the static page keeps the header readable until the app is there', () => {
  const html = document.documentElement;
  const marks = () => [html.hasAttribute('data-hero-top'), html.hasAttribute('data-hero-inview')];
  /** Runs the script stampHeroMarks puts into the page; returns a setter for where the head ends on screen. */
  const start = (body: string, marked = true) => {
    const script = stampHeroMarks(`<html><body>${body}</body></html>`).match(/<script>([\s\S]*)<\/script><\/body>/)?.[1] || '';
    document.body.innerHTML = body;
    if (marked) { html.setAttribute('data-hero-top', ''); if (body.includes('v3-hero')) html.setAttribute('data-hero-inview', ''); }
    let bottom = 500;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ bottom }) as DOMRect);
    new Function(script)();
    return (to: number) => { bottom = to; window.dispatchEvent(new Event('scroll')); };
  };
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    window.dispatchEvent(new Event('scroll')); // the script lets go of its listener
    html.removeAttribute('data-hero-top');
    html.removeAttribute('data-hero-inview');
  });

  it('follows the scroll like the app does, and stops when the app has replaced the page', () => {
    const scroll = start('<div class="v3-hero"><span class="v3-hero__top"></span></div>');
    expect(marks()).toEqual([true, true]);
    scroll(40);
    expect(marks()).toEqual([false, false]);
    expect((window as Window & { __heroScrolled?: boolean }).__heroScrolled).toBe(true); // useHeadMarks.ts asks for it
    scroll(300);
    expect(marks()).toEqual([true, true]);
    document.body.innerHTML = '';
    scroll(40);
    expect(marks()).toEqual([true, true]); // the app's business now
  });

  it('a photo head never sets the film mark; a page of another address is left alone', () => {
    const scroll = start('<span class="ph-mark"></span>');
    scroll(40);
    expect(marks()).toEqual([false, false]);
    document.body.innerHTML = '';
    start('<span class="ph-mark"></span>', false);
    expect(marks()).toEqual([false, false]);
  });
});

describe('index.html hides the page body when the prerendered html belongs to another address', () => {
  it('home html served for /mypage → home body hidden, shared menus kept (first paint not delayed)', () => {
    const style = runGuard('/', '/mypage');
    expect(style?.textContent).toBe('#root main{visibility:hidden}');
    expect(runGuard('/', '/my-plans/abc')?.textContent).toBe('#root main{visibility:hidden}');
  });

  // Same list as GlobalWidgets / NonMoodChrome in src/App.tsx: these screens have no bottom tabs or
  // promo banner, so the home menus (and the tappable banner link on /links) must not show either.
  it('screens without the shared menus → all of #root hidden', () => {
    for (const p of ['/mood', '/mood/x', '/admin', '/admin/bookings', '/community', '/community/post/1', '/links', '/whatsapp-support', '/my-plans/abc?shared=1', '/my-plans/abc?x=1&shared=1']) {
      expect(runGuard('/', p)?.textContent, p).toBe('#root{visibility:hidden}');
    }
    expect(runGuard('/', '/my-plans/abc?shared=10')?.textContent).toBe('#root main{visibility:hidden}');
    expect(runGuard('/', '/linksx')?.textContent).toBe('#root main{visibility:hidden}');
  });

  it('home html at / (and /index.html) → shown', () => {
    expect(runGuard('/', '/')).toBeNull();
    expect(runGuard('/', '/index.html')).toBeNull();
  });

  it('planner html at /planner or /planner/ → shown', () => {
    expect(runGuard('/planner', '/planner')).toBeNull();
    expect(runGuard('/planner', '/planner/')).toBeNull();
  });

  it('unstamped html (dev server, prerender browser) → never hidden', () => {
    expect(runGuard(null, '/mypage')).toBeNull();
  });

  it('safety cap: shows the html again if the app never mounts', () => {
    vi.useFakeTimers();
    expect(runGuard('/', '/my-plans/abc')).not.toBeNull();
    vi.advanceTimersByTime(10000);
    expect(document.getElementById('cc-route-mismatch')).toBeNull();
  });

  it('src/main.tsx removes the guard in the first commit', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/document\.getElementById\('cc-route-mismatch'\)\?\.remove\(\)/);
    expect(main).toMatch(/<RevealRoot \/>\s*<App \/>/);
  });
});
