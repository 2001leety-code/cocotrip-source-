import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures/analytics-guard';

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

// Home first screen: the sky play/pause button sits top-right under the header,
// on the same band as the hero eyebrow. On a phone the eyebrow ran under it.
for (const lang of ['en', 'ko', 'ja', 'zh'] as const) {
  test(`home ${lang}: the sky button never covers the hero eyebrow`, async ({ page }, testInfo) => {
    const { pageErrors } = await setup(page, lang);
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('.home-dope-hero__copy > .home-dope-eyebrow')).toBeVisible();
    await page.locator('.home-dope-sky-toggle').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const m = await page.evaluate(() => {
      const p = document.querySelector('.home-dope-hero__copy > .home-dope-eyebrow')!;
      const b = document.querySelector('.home-dope-sky-toggle');
      if (!b) return null;
      const t = b.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(p);
      // Text line boxes on the button's band; the <p> block itself is full width.
      const lines = [...range.getClientRects()].filter((r) => r.width > 0 && r.top < t.bottom && r.bottom > t.top);
      return { toggleLeft: Math.round(t.left), textRight: Math.max(0, ...lines.map((r) => Math.round(r.right))), lines: lines.length };
    });
    test.skip(!m, 'no sky video (and so no button) in this browser build');
    await page.screenshot({ path: testInfo.outputPath(`home-eyebrow-${lang}.png`) });
    const msg = `${lang}: ${JSON.stringify(m)}`;
    console.log(msg);
    expect(m!.textRight, msg).toBeLessThanOrEqual(m!.toggleLeft);
    expect(pageErrors).toEqual([]);
  });
}
