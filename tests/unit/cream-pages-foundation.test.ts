import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Shared parts of the cream pages (design update 2026-12-19, page package 1). The look is
 * checked on screenshots; these lock what a later package could break without seeing it.
 */
const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');
/** Comments out, and the class or style text an attribute selector looks for: a sheet paints neither. */
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\*='[^']*'/g, "*=''");
const keyframes = /@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g;
const SHEETS = ['cream-chrome', 'page-head', 'cream-tours', 'cream-tour-detail', 'cream-wishlist', 'cream-charter-funnel', 'cream-planner', 'cream-plan-result', 'cream-booking',
  'cream-info', 'cream-community', 'cream-browse', 'cream-account', 'cream-booking-manage'].map((name) => `src/styles/${name}.css`).filter((file) => existsSync(resolve(ROOT, file)));
const HOME = code(read('src/styles/home-v3-base.css'));
/** Commas inside :is(…:lang(…)) belong to one selector, so they go before the list is split. */
function selectorList(list: string): string[] {
  let flat = list;
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\(([^()]*)\)/g, (_, inner: string) => `<${inner.replace(/,/g, ' ')}>`);
  return flat.split(',').map((s) => s.trim()).filter(Boolean);
}
const COLOUR =/#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^)]*\)/gi;

describe('cream page sheets', () => {
  it.each(SHEETS)('%s: every rule is scoped to .ec-cream', (file) => {
    const selectors = [...code(read(file)).replace(keyframes, '').matchAll(/(?:^|[{};])\s*([^@{};]+?)\s*\{/g)]
      .flatMap((m) => selectorList(m[1]));
    expect(selectors.length).toBeGreaterThan(10);
    expect(selectors.filter((s) => !s.includes('.ec-cream'))).toEqual([]);
  });

  it.each(SHEETS)('%s: a written-out colour is one the home already uses', (file) => {
    // [class*='…#hex…'] only names a night colour in the markup; it sets none.
    const colours = code(read(file)).replace(/\[class\*='[^']*'\]/g, '[class]').match(COLOUR) || [];
    const unknown = colours.filter((c) => !HOME.includes(c) && !/^rgba\(14, 13, 12, 0(\.25)?\)$/.test(c));
    expect(unknown).toEqual([]);
    if (!/cream-chrome|page-head/.test(file)) expect(colours).toEqual([]);
  });

  it('the white focus ring on a dark photo outweighs the charcoal ring of the page', () => {
    // Both charcoal rules are (0,3,0); which sheet comes last depends on the pages visited before.
    const css = ['page-head', 'cream-tour-detail', 'home-v3-base'].map((f) => code(readFileSync(`src/styles/${f}.css`, 'utf8'))).join('\n');
    const white = [...css.matchAll(/([^{}]*:focus-visible)\s*\{[^}]*outline(?:-color)?:[^;}]*(?:#fff|--ecp-white)/g)].map((m) => m[1].trim().split(',\n').pop()!);
    expect(white.length).toBeGreaterThanOrEqual(4);
    // Naming an element or a html[data-…] state outweighs it too.
    expect(white.filter((s) => !/:not\(#_\)|^html\[|\b(?:header|footer)\./.test(s))).toEqual([]);
  });

  it('hold no cloud picture, no blanket transition, and a gradient only as the veil', () => {
    for (const file of SHEETS) {
      const css = code(read(file));
      expect(css, file).not.toMatch(/transition:\s*all|url\(/);
      if (!file.endsWith('page-head.css')) expect(css, file).not.toContain('gradient');
    }
  });

  it('the veil behind the words is as dark as the home film veil', () => {
    const scrim = HOME.slice(HOME.indexOf('.v3-film__scrim')).split('}')[0];
    const veil = [...code(read('src/styles/page-head.css')).matchAll(/--ph-veil-[\w-]+:\s*(rgba\([^)]*\))/g)].map((m) => m[1]);
    expect(veil).toHaveLength(6);
    for (const value of veil) expect(scrim).toContain(value);
  });

  it('title font equals the home title font', () => {
    const font = (css: string, name: string) => css.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1];
    expect(font(code(read('src/styles/cream-chrome.css')), 'cream-deco')).toBe(font(HOME, 'v3-deco'));
  });
});

describe('parts a screenshot leaves out', () => {
  it('paints every scroll bar, selected text, the ground and the address bar without purple or navy', () => {
    const sheet = code(read('src/styles/customer-cream.css'));
    // Dialogs portal to <body>: the bar inside them needs the descendant form, not only <html>'s own.
    for (const part of ['track', 'thumb']) {
      expect(sheet).toMatch(new RegExp(`html:has\\(\\.ec-cream\\)::-webkit-scrollbar-${part},\\s*html:has\\(\\.ec-cream\\) ::-webkit-scrollbar-${part} \\{ background: #`));
    }
    expect(read('src/main.tsx')).toContain("if (HOME_V3) document.head.insertAdjacentHTML('beforeend', '<style>::selection{background:#3b3a38;color:#fff}</style>')");
    expect(sheet).not.toMatch(/::selection/); // a scoped one costs a second style for every element
    expect(sheet).toMatch(/html:has\(#root \.ec-cream\) :is\(body, #root\) \{ background: #f4efe7; \}/);
    expect(read('index.html')).toContain('<meta name="theme-color" content="#2b2a28" />');
    expect(read('vite.config.ts')).toContain("theme_color: '#2b2a28'");
  });
});

describe('the live page carries none of it', () => {
  it('the first-paint files import no cream sheet, no page head and no cream font', () => {
    for (const file of ['src/App.tsx', 'src/main.tsx', 'src/index.css', 'src/sections/Header.tsx', 'src/components/AuthRequired.tsx', 'src/lib/customerNight.ts', 'src/lib/creamRoutes.ts']) {
      expect(read(file), file).not.toMatch(/cream-page|cream-chrome|cream-tours|cream-account|page-head|creamFonts/);
    }
  });
});

describe('title fonts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  async function links(env: string, { prerendering = false, already = false } = {}) {
    const added: { href?: string }[] = [];
    vi.resetModules();
    vi.stubEnv('VITE_FEATURE_HOME_V3', env);
    vi.stubGlobal('window', { location: new URL('https://example.test/tours'), __PRERENDER_INJECTED: prerendering });
    vi.stubGlobal('document', {
      querySelector: () => (already ? {} : null),
      createElement: () => ({}),
      head: { appendChild: (el: { href?: string }) => added.push(el) },
    });
    await import('@/lib/creamFonts');
    return added;
  }

  it('are asked for once, only with the flag, and never while prerendering', async () => {
    const asked = await links('true');
    expect(asked).toHaveLength(1);
    expect(asked[0].href).toContain('family=Italiana&family=Lato');
    expect(await links('')).toHaveLength(0);
    expect(await links('true', { prerendering: true })).toHaveLength(0);
    expect(await links('true', { already: true })).toHaveLength(0);
  });
});

describe('head photos', () => {
  it('the file exists and its source is written down', () => {
    const src = read('src/pages/ToursPage.tsx').match(/HEAD_PHOTO[\s\S]*?src: '([^']+)'/)?.[1];
    expect(src).toBeTruthy();
    expect(existsSync(resolve(ROOT, `public${src}`))).toBe(true);
    expect(read('public/page-heads/ASSET-SOURCES.md')).toContain(src);
  });
});
