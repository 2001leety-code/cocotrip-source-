import type { Page, TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures/analytics-guard';

type Locale = { planner: Record<string, string> };
const readLocale = (lang: string): Locale =>
  JSON.parse(readFileSync(join(process.cwd(), `src/i18n/locales/${lang}.json`), 'utf8'));
const LOCALES = { en: readLocale('en'), ko: readLocale('ko'), ja: readLocale('ja'), zh: readLocale('zh') };

/**
 * Phones: after Next / Continue the new step's top must be on screen.
 *
 * 2026-12-08 mobile walk (375px, EN): a traveller scrolls down to read the
 * cards, taps Next — the step changes but its top stays above the viewport,
 * so all they see is the FAQ below the wizard and it looks like nothing
 * happened. Neither wizard moved the page on a pointer step change.
 *
 * Local only: tests/playwright-charter-local.config.ts serves the app on
 * loopback 4177 with synthetic env. Every off-origin request is aborted;
 * nothing is generated, saved or paid for.
 */

const ORIGIN = 'http://127.0.0.1:4177';

test.use({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });

async function setup(page: Page, lang = 'en') {
  await page.addInitScript(([origin, l]) => {
    if (window.location.origin !== origin) return;
    localStorage.setItem('cocotrip_lang', l);
    localStorage.setItem('coco_promo_banner_dismissed_v1', 'true');
    localStorage.setItem('cocotrip_cookie_consent', 'dismissed');
  }, [ORIGIN, lang]);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort('blockedbyclient');
    return route.continue();
  });
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  return { pageErrors };
}

/** Put `selector`'s bottom edge above the viewport, the way a reader scrolling down to the cards does. */
async function scrollPast(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + r.bottom + 120, behavior: 'instant' });
  }, selector);
  const top = await page.evaluate((sel) => document.querySelector(sel)!.getBoundingClientRect().bottom, selector);
  expect(top, `${selector} must start above the viewport`).toBeLessThan(0);
}

/** Wait for (smooth) scrolling to stop, then measure `selector` against the sticky header and the viewport. */
async function expectTopOnScreen(page: Page, testInfo: TestInfo, label: string, selector: string) {
  let last = -1;
  let stable = 0;
  for (let i = 0; i < 180 && stable < 8; i += 1) {
    const y = await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(() => resolve(window.scrollY))));
    stable = y === last ? stable + 1 : 0;
    last = y;
  }
  const m = await page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    const h = document.querySelector('header')?.getBoundingClientRect();
    return {
      found: !!r,
      top: r ? Math.round(r.top) : Number.NaN,
      headerBottom: h ? Math.round(h.bottom) : 0,
      scrollY: Math.round(window.scrollY),
      vh: window.innerHeight,
      docH: document.documentElement.scrollHeight,
    };
  }, selector);
  await page.screenshot({ path: testInfo.outputPath(`${label}.png`) });
  const msg = `${label}: ${JSON.stringify(m)}`;
  console.log(msg);
  expect(m.found, msg).toBe(true);
  expect(m.top, msg).toBeGreaterThanOrEqual(m.headerBottom - 1);
  expect(m.top, msg).toBeLessThan(m.vh / 2);
}

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test.describe(`motion ${reducedMotion}`, () => {
    test.use({ reducedMotion });

    test('charter: fixed Next shows the new step from its top', async ({ page }, testInfo) => {
      const { pageErrors } = await setup(page);
      await page.goto('/charter');
      const nav = '.charter-funnel-step-nav';
      const next = page.getByRole('button', { name: /^Next$/ }).locator('visible=true').first();

      await page.locator('[data-origin-code="ICN"]').click();
      await scrollPast(page, nav);
      await next.click();
      await expect(page.locator('[data-service="airport_transfer"]')).toBeVisible();
      await expectTopOnScreen(page, testInfo, `charter-1to2-${reducedMotion}`, nav);

      await page.locator('[data-service="airport_transfer"]').click();
      await scrollPast(page, nav);
      await next.click();
      await expect(page.locator('[data-testid="charter-destination-card"]').first()).toBeVisible();
      await expectTopOnScreen(page, testInfo, `charter-2to3-${reducedMotion}`, nav);

      // Warm path: the step chunk is already loaded (a returning step, or a production
      // build that fetched it early), so no loading fallback reshapes the page in between.
      // Phones have no Back button; the step rail goes back to a finished step.
      await page.locator(`${nav} button[aria-label]`).nth(1).click();
      await expect(page.locator('[data-service="airport_transfer"]')).toBeVisible();
      await scrollPast(page, nav);
      await next.click();
      await expect(page.locator('[data-testid="charter-destination-card"]').first()).toBeVisible();
      await expectTopOnScreen(page, testInfo, `charter-2to3-warm-${reducedMotion}`, nav);

      expect(pageErrors).toEqual([]);
    });

    // Cold path: the first visit to each lazy step. Production fetches the step chunk over
    // the network, and while it loads the page's Suspense fallback replaces the whole wizard,
    // so the page reshapes between the tap and the new step. The local server answers in a
    // few ms, so each step module is held back the way a phone network holds the chunk.
    test('charter cold: each first Next (1→5) shows the new step from its top', async ({ page }, testInfo) => {
      const { pageErrors } = await setup(page);
      const held = new Set<string>();
      await page.route(/\/src\/components\/charter\/(Step[2-6]\w+|InquiryForm)\.tsx/, async (route) => {
        held.add(new URL(route.request().url()).pathname);
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      });
      await page.goto('/charter');
      const nav = '.charter-funnel-step-nav';
      const next = page.getByRole('button', { name: /^Next$/ }).locator('visible=true').first();
      const choices: Array<() => Promise<void>> = [
        () => page.locator('[data-origin-code="ICN"]').click(),
        () => page.locator('[data-service="airport_transfer"]').click(),
        () => page.locator('[data-testid="charter-destination-card"]').first().click(),
        async () => {}, // step 4 starts with a vehicle chosen
      ];
      for (const [i, choose] of choices.entries()) {
        await choose();
        await scrollPast(page, nav);
        await next.click();
        // The badge only reads the new step once that step has committed and is visible again.
        await expect(page.locator('.charter-funnel-step-badge', { hasText: `Step ${i + 2} / 6` })).toBeVisible();
        await expectTopOnScreen(page, testInfo, `charter-cold-${i + 1}to${i + 2}-${reducedMotion}`, nav);
      }

      // If the step files are renamed or the server starts serving a build, the pattern above
      // would hold nothing and this would quietly become the warm-path test.
      expect(held.size).toBeGreaterThanOrEqual(4);
      expect(pageErrors).toEqual([]);
    });

    test('planner: Continue shows the new step from its top', async ({ page }, testInfo) => {
      const { pageErrors } = await setup(page);
      await page.goto('/planner', { waitUntil: 'domcontentloaded' });
      const heading = page.locator('.planner-question h2').first();
      await expect(heading).toBeVisible();
      const firstTitle = await heading.innerText();

      await page.getByRole('button', { name: /Nothing booked yet/i }).first().click();
      await scrollPast(page, '.planner-question h2');
      await page.locator('.planner-question .wizard-res-cta').click();
      await expect(heading).not.toHaveText(firstTitle);
      await expectTopOnScreen(page, testInfo, `planner-1to2-${reducedMotion}`, '.planner-question h2');

      expect(pageErrors).toEqual([]);
    });
  });
}

// Home and /links first screen: the sky play/pause button (44px at right 12px, under the
// header) sits on the hero eyebrow's band. On a phone the eyebrow ran under it.
// Measured against the button's slot (viewport − 56px), so the check never depends on
// whether this browser build can play the video; when the button is there it is checked too.
for (const lang of ['en', 'ko', 'ja', 'zh'] as const) {
  for (const path of ['/', '/links']) {
    test(`${path} ${lang}: the hero eyebrow stays clear of the sky button`, async ({ page }, testInfo) => {
      const { pageErrors } = await setup(page, lang);
      await page.goto(path, { waitUntil: 'load' });
      await expect(page.locator('.home-dope-hero__copy > .home-dope-eyebrow')).toBeVisible();
      await page.locator('.home-dope-sky-toggle').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      const m = await page.evaluate(() => {
        const p = document.querySelector('.home-dope-hero__copy > .home-dope-eyebrow')!;
        const range = document.createRange();
        range.selectNodeContents(p);
        const lines = [...range.getClientRects()].filter((r) => r.width > 0);
        const b = document.querySelector('.home-dope-sky-toggle')?.getBoundingClientRect();
        return {
          slotLeft: window.innerWidth - 56,
          toggleLeft: b ? Math.round(b.left) : null,
          textRight: Math.max(0, ...lines.map((r) => Math.round(r.right))),
          lines: lines.length,
        };
      });
      const name = `${path === '/' ? 'home' : 'links'}-eyebrow-${lang}`;
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
      const msg = `${name}: ${JSON.stringify(m)}`;
      console.log(msg);
      expect(m.textRight, msg).toBeLessThanOrEqual(m.slotLeft);
      if (m.toggleLeft !== null) expect(m.textRight, msg).toBeLessThanOrEqual(m.toggleLeft);
      expect(pageErrors).toEqual([]);
    });
  }
}

// Planner destination step: the Next button carried the long food-step title and cut it
// off ("Tell us your food prefe…"). It now uses the short wizardStepFood label.
for (const lang of ['en', 'ko', 'ja', 'zh'] as const) {
  test(`planner ${lang}: the destination step's Next label fits its button`, async ({ page }, testInfo) => {
    const p = LOCALES[lang].planner;
    const { pageErrors } = await setup(page, lang);
    await page.goto('/planner', { waitUntil: 'domcontentloaded' });
    const heading = page.locator('.planner-question h2').first();
    await expect(heading).toBeVisible();
    const firstTitle = await heading.innerText();
    await page.getByRole('button', { name: p.resNothingTitleShort }).first().click();
    await page.locator('.planner-question .wizard-res-cta').click();
    await expect(heading).not.toHaveText(firstTitle);
    const label = page.getByRole('button', { name: p.wizardStepFood, exact: true }).locator('span.truncate');
    await expect(label).toBeVisible();
    await label.scrollIntoViewIfNeeded();
    const fit = await label.evaluate((el) => ({ text: el.textContent, scrollW: el.scrollWidth, clientW: el.clientWidth }));
    await page.screenshot({ path: testInfo.outputPath(`planner-next-label-${lang}.png`) });
    const msg = `planner-next-label-${lang}: ${JSON.stringify(fit)}`;
    console.log(msg);
    expect(fit.text).toBe(p.wizardStepFood);
    expect(fit.scrollW, msg).toBeLessThanOrEqual(fit.clientW);
    expect(pageErrors).toEqual([]);
  });
}
