import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Charter page in cream (design update 2026-12-19, page package 3). The look is checked on
 * screenshots; these lock what would break without anyone seeing it: the live (night) page,
 * the brand buttons that lead to payment, and the photo with the number plate cut off.
 */
const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');
const page = read('src/pages/CharterNewPage.tsx');
const wizard = read('src/components/charter/CharterWizard.tsx');
const intro = read('src/components/CharterIntroModal.tsx');
const css = read('src/styles/cream-charter-funnel.css').replace(/\/\*[\s\S]*?\*\//g, '');

describe('night page stays as it is', () => {
  it('every inline --charter token carries the old value, and the cream sheet sets it', () => {
    const used = [...`${page}${wizard}${intro}`.matchAll(/var\((--charter-[\w-]+)(,?)/g)];
    expect(used.length).toBeGreaterThan(15);
    for (const [, name, comma] of used) {
      expect(comma, `${name} needs the night value`).toBe(',');
      expect(css, name).toContain(`${name}:`);
    }
  });

  it('keeps the old heading section and moves scroll and focus only in cream', () => {
    expect(page).toContain('className="charter-funnel-introduction px-4 pb-3 pt-3');
    expect(page).toContain('if (cream && wasPaying.current !== paying) {');
    expect(read('src/components/charter/InquiryForm.tsx')).toContain("if (!el?.closest('.ec-cream')) return;");
  });
});

describe('buttons that lead to payment', () => {
  it('PayPal blue stays in the markup with white words in cream', () => {
    expect(wizard.match(/#0070BA/g)).toHaveLength(3);
    expect(css).toMatch(/\.charter-funnel-action\[style\*=' 112'\] \{ color: var\(--ecp-white\); \}/);
    expect(css).toMatch(/\.cocotrip-mobile-paypal > button\[style\*=' 112'\] span \{ color: var\(--ecp-white\) !important; \}/);
    for (const rule of css.split('}').filter((r) => /112|25D366/.test(r) && !r.includes(':not([style'))) expect(rule).not.toContain('background');
  });

  it('the phone bar writes the same amounts in the same order', () => {
    expect(wizard).toMatch(/\{`\$\{stickyUsdFixed\} USD`\}<\/div>\s*<div style=\{\{[^}]*\}\}>\{`₩\$\{stickyAmountKRW\.toLocaleString\('ko-KR'\)\} KRW`\}/);
  });
});

describe('head', () => {
  it('the back link has its own line and the mark keeps 12px below it', () => {
    const head = page.slice(page.indexOf('<PageHead'), page.indexOf('</PageHead>'));
    expect(head.indexOf('charter-funnel-back')).toBeLessThan(head.indexOf('charter-funnel-badge'));
    expect(css).toMatch(/\.charter-funnel-back \{\s*display: flex;/);
    expect(css).toMatch(/\.charter-funnel-badge \{\s*display: flex;[^}]*margin: 12px 0 8px;/);
  });

  it('shows our own van from the cropped copies, light enough for a phone', () => {
    const files = [...new Set(page.match(/\/page-heads\/staria-\d+\.webp/g))];
    expect(files).toHaveLength(3);
    for (const file of files) {
      expect(statSync(resolve(ROOT, `public${file}`)).size, file).toBeLessThan(120 * 1024);
      expect(read('public/page-heads/ASSET-SOURCES.md')).toContain(file);
    }
  });
});
