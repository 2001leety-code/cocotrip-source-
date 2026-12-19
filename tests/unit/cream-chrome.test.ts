import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * One header for every cream page (design update 2026-12-19). The home draws it from its own
 * files, the other cream pages from cream-chrome.css: these keep the two alike.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CHROME = code(read('src/styles/cream-chrome.css'));
const HEADER = read('src/sections/Header.tsx');

/** `selector { declarations }` in file order, one line per selector, also the ones inside @media. */
const lines = (css: string) => [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap((m) =>
  m[1].split(',').map((selector) => `${selector} { ${m[2]} }`.replace(/\s+/g, ' ').trim()));

describe('cream header', () => {
  it('is put on by every cream page, and by the old two pages as before', () => {
    expect(HEADER).toContain("const isHomeChrome = isHomeChromePath(location.pathname) || themeClass === 'ec-cream';");
    expect(HEADER).toContain('const compactHeader = isCompactViewport && isHomeChrome;');
    expect(read('src/sections/Footer.tsx')).toContain('const isHome = isHomeChromePath(pathname);');
  });

  it('has the shape of the home header', () => {
    const own = new Set(lines(CHROME).map((l) => l.replace(/cream-burger/g, 'v3-burger').replace('display: none; background: none;', 'display: none;')));
    const home = lines(code(read('src/styles/home-v3-base.css')).replace(/var\(--v3-ease\)/g, 'cubic-bezier(0.2, 0.7, 0.2, 1)'))
      .filter((l) => /\.home-dope-(chrome|burger)/.test(l) && !/data-hero|home-dope-chat|footer/.test(l));
    expect(home.length).toBeGreaterThan(20);
    // These two are one step weaker here, and not tied to the home's class.
    const weaker: Record<string, string> = {
      '.ec-cream header.home-dope-chrome > .ec-container-wide { padding-inline: 14px; }':
        '.ec-cream :where(header).ec-no-print .ec-container-wide { padding-inline: 14px; }',
      "html[data-menu-open='true'] .ec-cream header.home-dope-chrome { position: fixed; inset: 0 0 auto; }":
        ":where(html[data-menu-open='true']) .ec-cream header.ec-no-print { position: fixed; inset: 0 0 auto; }",
    };
    expect(home.filter((l) => !own.has(weaker[l] || l))).toEqual([]);
    // Tours, then planner: home-dope.css comes last and moves the lines with a rule of equal weight.
    expect(CHROME).toContain('.ec-cream .home-dope-chrome .home-dope-burger[data-open] > span { top: 50%; }');
  });

  it('opens the same full-screen menu, rule for rule in the same order', () => {
    const menu = (css: string) => lines(css).filter((l) => /home-dope-(menu__|menu-compact|rail-compact)/.test(l) && !l.includes('::before'));
    const home = menu(read('src/styles/home-dope.css').replace(/\/\*[\s\S]*?\*\//g, ''))
      .map((l) => l.replace(/^\.home-dope-chrome ?(?=\.home-dope-)/, '.ec-cream ').replace(/home-dope-menu-in/g, 'cream-menu-in'));
    expect(home.length).toBeGreaterThan(40);
    expect(menu(CHROME)).toEqual(home);
  });

  it('lives in one sheet, not in a page of its own', () => {
    for (const page of ['cream-planner', 'cream-tours', 'cream-tour-detail', 'cream-charter-funnel']) {
      expect(code(read(`src/styles/${page}.css`)), page).not.toMatch(/home-dope-(chrome|menu|burger|chat)/);
    }
  });

  it('leaves the chat button out, because it is mounted on the home only', () => {
    // If this changes, the chat rules of home-v3-base.css and home-dope.css have to come along.
    expect(read('src/App.tsx')).toMatch(/const isHome = location\.pathname === '\/';[\s\S]*\{isHome && <ChatWidget /);
    expect(CHROME).not.toContain('home-dope-chat');
  });
});
