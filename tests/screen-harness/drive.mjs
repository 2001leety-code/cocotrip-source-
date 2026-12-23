// 검사 도우미: const { page, api, shot, close } = await open(4201, { user, lang, mobile })
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(`${process.env.HARNESS_ROOT || '/home/claude/cocotrip-source-'}/package.json`)('@playwright/test');
export async function open(port, { user = null, lang = 'en', mobile = false } = {}) {
  const browser = await chromium.launch(); const base = `http://127.0.0.1:${port}`;
  const ctx = await browser.newContext({ baseURL: base, viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: mobile, isMobile: mobile, locale: lang, timezoneId: 'Asia/Seoul', serviceWorkers: 'block' });
  const errors = []; const blocked = [];
  await ctx.route((u) => u.origin !== base, (r) => { const u = r.request().url(); if (u.startsWith('https://www.paypal.com/sdk/js')) return r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(new URL('./fakes/paypal-sdk.js', import.meta.url), 'utf8') }); if (/^(data|blob):/.test(u)) return r.continue(); blocked.push(u.split('?')[0]); return r.abort(); });
  await ctx.addInitScript(([u, l]) => { if (!sessionStorage.__init) { sessionStorage.__init = '1'; localStorage.setItem('cocotrip_lang', l); localStorage.setItem('cocotrip_customer_lang', l); localStorage.setItem('coco_promo_banner_dismissed_v1', 'true'); localStorage.setItem('cocotrip_cookie_consent', 'dismissed'); if (u) localStorage.setItem('__fakeUser', JSON.stringify(u)); } }, [user, lang]);
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(`pageerror ${e}`)); page.on('console', (m) => { if (m.type() === 'error') errors.push(`console ${m.text().slice(0, 300)}`); });
  const api = async (op, body = {}) => { const r = await fetch(`${base}/__fake/${op}`, { method: 'POST', body: JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(t); return JSON.parse(t); };
  return { page, ctx, api, errors, blocked, shot: async (f, full = false) => { await page.screenshot({ path: f, fullPage: full }); return f; }, close: () => browser.close() };
}
/** 확정된 PayPal 차터 예약(가짜). */
export const booking = (uid, email, extra = {}) => ({ uid, userEmail: email, payerEmail: email, payerMatchEmail: email, productType: 'charter_seoul_city', status: 'CONFIRMED', paymentVerified: true, captureID: 'CAPSEED', paypalEnvironment: 'live', amountUSD: '300.00', paidUSD: '300.00', tourDate: '2027-01-20', dateStart: '2027-01-20', pickupLocation: 'Test Hotel', passengers: 2, paxCount: 2, createdAt: { __ts: Date.now() }, ...extra });
