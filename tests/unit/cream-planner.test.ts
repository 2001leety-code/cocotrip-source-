import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Planner in cream (design update 2026-12-19). The look is checked on screenshots; these lock what breaks unseen. */
const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CREAM = code(read('src/styles/cream-planner.css'));
const NIGHT = code(read('src/styles/editorial-planner.css'));
const HOME = code(read('src/styles/home-v3-base.css'));
const HEAD = read('src/pages/PlannerPage/components/PlannerCreamHead.tsx');

/** [selector list, declarations] of every plain rule, also the ones inside @media. */
const rules = (css: string) => [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => [m[1].replace(/\s+/g, ' ').trim(), m[2].replace(/\s+/g, ' ').trim()]);

describe('cream planner', () => {
  it('every cloud picture of the night sheet sits on an element the cream sheet empties', () => {
    const clouds = rules(NIGHT).filter(([, body]) => body.includes('url('));
    expect(clouds).toHaveLength(4);
    for (const [selector] of clouds) expect(selector).toMatch(/(^\.ec-planner[^\s]*|\.planner-workspace[^\s]*|\)\))::before$/);
    const off = rules(CREAM).find(([selector]) => selector.startsWith('.ec-cream .ec-planner:not(#_)::before'));
    expect(off?.[0]).toBe('.ec-cream .ec-planner:not(#_)::before, .ec-cream .ec-planner:not(#_) .planner-workspace::before');
    expect(off?.[1]).toBe('content: none; background: none;'); // content alone still downloads the picture
  });

  it('wears the same header, menu and chat button as the home', () => {
    const same = (body: string) => body.replace(/var\(--v3-ease\)/g, 'cubic-bezier(0.2, 0.7, 0.2, 1)').replace(/v3-burger/g, 'pl-burger').replace(/display: none;( background: none;)?/, 'display: none;');
    const own = new Map(rules(CREAM).map(([selector, body]) => [selector, same(body)]));
    const shared = rules(HOME).filter(([selector]) => /^(html\[data-menu-open='true'\] )?\.ec-cream (header)?\.home-dope-ch/.test(selector) && !selector.includes('data-hero'));
    expect(shared.length).toBeGreaterThan(15);
    for (const [selector, body] of shared) expect(own.get(selector), selector).toBe(same(body));
  });

  it('hands back every token the purchase panels set for themselves', () => {
    const night = code(read('src/styles/customer-night.css'));
    const own = rules(night).find(([selector]) => selector.startsWith('.ec-night, .cocotrip-mobile-phone-modal'));
    const tokens = [...(own?.[1] || '').matchAll(/(--[\w-]+):/g)].map((m) => m[1]);
    expect(tokens.length).toBeGreaterThan(30);
    const back = rules(CREAM).find(([, body]) => body.startsWith('--ec-night-serif: inherit;'));
    for (const token of tokens) expect(back?.[1], token).toContain(`${token}: inherit;`);
  });

  it('keeps the diet warnings and the price notice on screen', () => {
    for (const [selector, body] of rules(CREAM).filter(([, b]) => /display: none|visibility: hidden|-webkit-line-clamp/.test(b))) {
      expect(`${selector} { ${body} }`).not.toMatch(/notice|warn|diet|halal|pricing|planner-price|__price|consent|error/i);
    }
  });

  it('the head photo, its smaller copies and its source are there', () => {
    const files = [...new Set(HEAD.match(/\/page-heads\/[\w-]+\.webp/g))];
    expect(files).toHaveLength(5);
    const sources = read('public/page-heads/ASSET-SOURCES.md');
    for (const file of files) {
      expect(existsSync(resolve(ROOT, `public${file}`)), file).toBe(true);
      expect(sources).toContain(file);
    }
  });
});
