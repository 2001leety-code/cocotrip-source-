import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCreamRoute } from '@/lib/creamRoutes';

/** Plan result in cream: head and body. The rules every cream sheet obeys are in cream-pages-foundation.test.ts. */
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8').replace(/\r/g, '');
const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CREAM = code(read('src/styles/cream-plan-result.css'));
const NIGHT = code(read('src/styles/plan-result-night.css'));
const HEAD = read('src/pages/PlanDetailPage/components/PlanDocumentMasthead.tsx');
const OLD_START = HEAD.indexOf('    <header data-testid="plan-document-masthead"');
const creamBranch = HEAD.slice(HEAD.indexOf('  if (HOME_V3) {'), OLD_START);

describe('plan result in cream', () => {
  it('turns on for one plan, not for the list, a shared plan or anything below', () => {
    for (const path of ['/my-plans/abc', '/my-plans/abc/']) expect(isCreamRoute(path), path).toBe(true);
    for (const path of ['/my-plans', '/my-plans/', '/my-plans/a/b', '/s/abc']) expect(isCreamRoute(path), path).toBe(false);
  });

  it('switch off: the night masthead is letter for letter the one from before', () => {
    expect(createHash('sha256').update(HEAD.slice(OLD_START)).digest('hex')).toBe('107c0fc8936ffc6cb7d7b88295109f66b78b955d5f1ef42c8319d90bc3d6193e');
  });

  it('cream masthead: shared photo head, no sky, title and facts under one name', () => {
    expect(creamBranch).toContain('const photo = planHeadPhoto(input);');
    expect(creamBranch).toContain('<PageHead language={language} photo={photo}>');
    expect(creamBranch).not.toMatch(/SkyLayer|plan-night-masthead|truncate/);
    expect(creamBranch.match(/<h1 /g)).toHaveLength(1);
    expect(creamBranch).toContain('data-testid="plan-document-masthead"');
    for (const part of ['documentEyebrow', 'statusLabel', 'stats.map', 'documentIntro', 'documentRouteNote']) expect(creamBranch).toContain(part);
  });

  it('answers every night rule that paints the body with a written-out colour', () => {
    const painted = [...NIGHT.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
      .map((m) => [m[1].trim(), m[2]])
      .filter(([selector, body]) => /rgba?\(|#[0-9a-f]{3,8}\b|url\(/i.test(body) && !selector.includes('plan-night-masthead'))
      .map(([selector]) => selector);
    expect(painted).toEqual([
      '.plan-result-night .plan-night-day .plan-night-stop:active',
      '.plan-result-night .plan-night-day .plan-night-stop:hover',
      '.plan-result-night .plan-stop-map-row > button.ec-btn',
      '.plan-result-night .plan-stop-map-row > button.ec-btn:not(:disabled):active',
    ]);
    for (const selector of painted) expect(CREAM, selector).toMatch(new RegExp(`\\.ec-cream ${selector.replace(/[.*+?^$()[\]|]/g, '\\$&')}\\s*[,{]`));
  });

  it('leaves the booking card and the packed colours to their own packages', () => {
    expect(CREAM).not.toMatch(/inline-booking|paypal|arrival|departure|!important/i);
  });
});
