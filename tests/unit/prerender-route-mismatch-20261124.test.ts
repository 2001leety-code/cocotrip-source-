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
    expect(main).toMatch(/document\.documentElement\.removeAttribute\('data-hero-top'\);\s*document\.documentElement\.removeAttribute\('data-hero-inview'\);/);
    // ...but not when the page that mounts has a photo head of its own: it keeps the marks, the header does not blink.
    const owner = main.match(/if \(document\.querySelector\('([^']+)'\)\) return;\s*document\.documentElement\.removeAttribute\('data-hero-top'\)/)?.[1] || '';
    const owns = (inner: string) => {
      const doc = document.implementation.createHTMLDocument();
      doc.body.innerHTML = inner;
      return doc.querySelector(owner) !== null;
    };
    expect(owns('<section class="v3-hero"></section>')).toBe(true);
    expect(owns('<header class="page-head page-head--overlay"><span class="ph-mark"></span></header>')).toBe(true);
    expect(owns('<main><span class="ph-mark"></span></main>')).toBe(true); // tour detail
    expect(owns('<header class="page-head"><span class="ph-mark"></span></header>')).toBe(false);
    expect(owns('<main class="ec-root"></main>')).toBe(false);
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
