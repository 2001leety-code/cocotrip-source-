// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenPageCodeLoaded } from '../../src/lib/fullCssReady';
import { forgetRetry, keepStaticPage } from '../../src/lib/keepStaticPage';
import { loadPage, page } from '../../src/lib/firstPage';

// 2026-12-28 Search Console: 18 public pages were left out of Google. With one chunk of a page missing, the app
// replaced the finished static page by the error screen (same 162 letters on every address), and a guide also
// got noindex. Google asks for files of older releases (eleven 404 on 2026-12-09).

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');

const baked = (html = '<main>text<button id="book">Book</button><input id="day"><a id="link" href="/tours">Tours</a></main>') => {
  document.documentElement.setAttribute('data-prerender-route', window.location.pathname);
  document.body.innerHTML = `<div id="root">${html}</div>`;
};
const press = (id: string) => {
  const target = document.getElementById(id)!;
  target.addEventListener('click', (event) => event.preventDefault());
  target.click();
};

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => {
  document.documentElement.removeAttribute('data-prerender-route');
  document.getElementById('cc-route-mismatch')?.remove();
  document.body.innerHTML = '';
  delete (window as unknown as { __splash?: string }).__splash;
  vi.useRealTimers();
});

describe('whenPageCodeLoaded says whether the page itself is missing', () => {
  const docWith = (...files: string[]) => {
    const doc = document.implementation.createHTMLDocument();
    for (const file of files) doc.head.insertAdjacentHTML('beforeend', `<link rel="modulepreload" href="https://x.test${file}">`);
    return doc;
  };
  const ok = () => Promise.resolve();
  const missing = () => Promise.reject(new Error('404'));

  it('true only for the code of the page, not for the other files', async () => {
    expect(await whenPageCodeLoaded(missing, docWith('/a.js'), 4000, ok)).toBe(true);
    expect(await whenPageCodeLoaded(ok, docWith('/a.js'), 4000, missing)).toBe(false);
    expect(await whenPageCodeLoaded(() => undefined, docWith('/a.js'), 4000, missing)).toBe(false);
  });

  it('false when there is no static page or it belongs to another address', async () => {
    expect(await whenPageCodeLoaded(missing, docWith())).toBe(false);
    const other = docWith('/a.js');
    other.head.insertAdjacentHTML('beforeend', '<style id="cc-route-mismatch"></style>');
    expect(await whenPageCodeLoaded(missing, other)).toBe(false);
  });

  it('waits longer for slow page code than for the other files, but not for ever', async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    const never = () => new Promise(() => {});
    void whenPageCodeLoaded(never, docWith('/a.js'), 4000, never, 15000).then(done);
    await vi.advanceTimersByTimeAsync(14999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(false);
  });

  it('a press on the text while reading does not end that wait: a late failure still keeps the page', async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    const doc = docWith('/a.js');
    doc.body.innerHTML = '<main><p>text</p><a href="/tours">Tours</a></main>';
    const late = () => new Promise((_, reject) => { setTimeout(() => reject(new Error('404')), 6000); });
    void whenPageCodeLoaded(late, doc, 4000, ok, 15000).then(done);
    doc.querySelector('p')!.click();
    await vi.advanceTimersByTimeAsync(5999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(true);
  });

  it('a press on a button during that wait, or the opening of the installed app, starts the app after 4 s as before', async () => {
    vi.useFakeTimers();
    const never = () => new Promise(() => {});
    const done = vi.fn();
    const doc = docWith('/a.js');
    void whenPageCodeLoaded(never, doc, 4000, never, 15000).then(done);
    doc.body.innerHTML = '<button>Menu</button>';
    doc.querySelector('button')!.click();
    await vi.advanceTimersByTimeAsync(3999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(false);

    const app = vi.fn();
    (window as unknown as { __splash?: string }).__splash = 'cocotrip';
    void whenPageCodeLoaded(never, docWith('/a.js'), 4000, never, 15000).then(app);
    await vi.advanceTimersByTimeAsync(4000);
    expect(app).toHaveBeenCalledWith(false);
  });
});

describe('keepStaticPage', () => {
  it('keeps the page; a link works by itself, a button loads the page again', () => {
    baked();
    const reload = vi.fn();
    expect(keepStaticPage(document, reload)).toBe(true);
    expect(document.querySelector('main')?.textContent).toContain('text');
    press('link');
    expect(reload).not.toHaveBeenCalled();
    press('book');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('missing again after that press: the app draws its error screen, and the next time starts over', () => {
    baked();
    keepStaticPage(document, vi.fn());
    press('book');
    expect(keepStaticPage(document, vi.fn())).toBe(false);
    expect(keepStaticPage(document, vi.fn())).toBe(true);
  });

  it('typing into a field loads the page again too', () => {
    baked();
    const reload = vi.fn();
    keepStaticPage(document, reload);
    document.getElementById('day')!.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('day')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a page that did load forgets the press, so a later failure keeps the page again', () => {
    baked();
    keepStaticPage(document, vi.fn());
    press('book');
    forgetRetry();
    expect(keepStaticPage(document, vi.fn())).toBe(true);
  });

  it('a window without storage keeps nothing: each press would load the page again without end', () => {
    baked();
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(keepStaticPage(document, vi.fn())).toBe(false);
    blocked.mockRestore();
    const none = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    expect(keepStaticPage(document, vi.fn())).toBe(false);
    expect(forgetRetry).not.toThrow();
    none.mockRestore();
  });

  it('nothing to keep: no static page, another address, an empty root, the opening of the installed app', () => {
    document.body.innerHTML = '<div id="root"><main>text</main></div>';
    expect(keepStaticPage()).toBe(false);
    baked('');
    expect(keepStaticPage()).toBe(false);
    baked();
    document.head.insertAdjacentHTML('beforeend', '<style id="cc-route-mismatch"></style>');
    expect(keepStaticPage()).toBe(false);
    document.getElementById('cc-route-mismatch')?.remove();
    (window as unknown as { __splash?: string }).__splash = 'cocotrip';
    expect(keepStaticPage()).toBe(false);
  });
});

describe('the code of every indexed page is known to loadPage', () => {
  it('an address finds its own page first, then the :slug page, and asks for what else it needs', async () => {
    const own = vi.fn(async () => 'own');
    const any = vi.fn(async () => 'any');
    const also = vi.fn(async () => 'text');
    page('/t-guide/special', own);
    page('/t-guide/:slug', any, also);
    await loadPage('/t-guide/special/');
    expect(any).not.toHaveBeenCalled();
    await loadPage('/t-guide/winter/');
    expect(any).toHaveBeenCalledTimes(1);
    expect(also).toHaveBeenCalledWith('/t-guide/winter');
    expect(loadPage('/t-nowhere')).toBeUndefined();
  });

  it('a missing text counts as missing page code', async () => {
    page('/t-text/:slug', async () => 'page', () => Promise.reject(new Error('404')));
    await expect(loadPage('/t-text/winter')).rejects.toThrow('404');
  });

  it('App.tsx wraps the page of every indexed address', async () => {
    const { INDEXABLE_ROUTES } = await import('../../src/lib/seoRoutes');
    const known = new Set([...read('src/App.tsx').matchAll(/lazy\(page\(\s*'([^']+)'/g)].map((m) => m[1]));
    const unknown = INDEXABLE_ROUTES.filter((route) => !known.has(route) && !known.has(route.replace(/[^/]+$/, ':slug')));
    expect(unknown).toEqual([]);
  });

  it('main.tsx draws nothing over a static page whose code is missing', () => {
    expect(read('src/main.tsx')).toMatch(/if \(pageCodeFailed && keepStaticPage\(\)\) \{[\s\S]*?return;\s*\}\s*if \(!pageCodeFailed\) forgetRetry\(\);\s*createRoot\(/);
  });
});
