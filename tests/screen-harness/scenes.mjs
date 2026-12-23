// GROUP=coupons|planner|payment|refund PORT=4201 OUT=dir node scenes.mjs — 눌러 보고 화면과 글자를 남긴다. 판단은 사람이 그림을 보고 한다.
import fs from 'node:fs';
import { open, booking } from './drive.mjs';
const PORT = Number(process.env.PORT || 4201), OUT = process.env.OUT || '/tmp/out', GROUP = process.env.GROUP; fs.mkdirSync(OUT, { recursive: true });
const ALICE = { uid: 'alice', email: 'alice@example.test' }, BOB = { uid: 'bob', email: 'bob@example.test' };
const report = []; const say = (x) => { report.push(x); console.log(x); };
const real = (e) => !/ERR_FAILED|ERR_BLOCKED|Failed to load resource|net::|fonts\.g|\[vite\]/.test(e);
async function scene(name, opts, fn) { if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  say(`\n#### ${name}`); const s = await open(PORT, opts); let i = 0;
  const main = async () => (await s.page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].filter((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed').map((x) => x.innerText); const m = document.querySelector('.customer-planner-purchase') || document.querySelector('main') || document.body; return (d.length ? `[DIALOG] ${d.join(' | ')}\n` : '') + m.innerText; })).replace(/\n{2,}/g, '\n').slice(0, 2600);
  s.look = async (label, { full = false, text = true } = {}) => { i += 1; await s.page.waitForTimeout(500); const f = `${name}-${i}-${label}`.replace(/[^a-zA-Z0-9가-힣_-]+/g, '_'); await s.shot(`${OUT}/${f}.png`, full).catch((e) => say(`shot failed ${e.message}`)); const o = await s.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); say(`-- ${label} [${f}.png] ${s.page.url().replace(/^http:\/\/[^/]+/, '')}${o > 1 ? ` !! sideways overflow ${o}px` : ''}`); if (text) say(await main()); };
  // 그림 대신 숫자로 보는 것: 새 글과 단추가 화면 밖으로 나가거나 잘리거나 바탕과 색이 비슷하지 않은지, 단추가 손가락으로 누를 만한지, 다른 것에 가려지지 않는지.
  s.audit = async (sel) => { const bad = await s.page.locator(sel).evaluateAll((roots) => { const P = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0]; return /color\(srgb/.test(c) ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : [m[0], m[1], m[2], m[3] ?? 1]; }; const L = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }; const mix = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
      const bg = (e) => { const st = []; for (let n = e; n; n = n.parentElement) { const c = P(getComputedStyle(n).backgroundColor); if (c[3] > 0) st.push(c); if (c[3] >= 1) break; } let o = [255, 255, 255]; for (const c of st.reverse()) o = mix(c, o); return o; }; const out = [];
      for (const r of roots) for (const e of [r, ...r.querySelectorAll('*')]) { const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()); const b = e.getBoundingClientRect(); if (!b.width || !b.height) continue; const cs = getComputedStyle(e); const t = (e.innerText || '').trim().slice(0, 40);
        if (own) { const B = bg(e); const F = mix(P(cs.color), B); const [x, y] = [L(F), L(B)]; const k = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); if (k < 4.5) out.push(`contrast ${k.toFixed(1)} "${t}"`); if (b.right > innerWidth + 1 || b.left < -1) out.push(`off screen "${t}"`); if (e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'visible' && cs.display !== 'inline') out.push(`cut "${t}"`); if (parseFloat(cs.fontSize) < 12) out.push(`tiny ${cs.fontSize} "${t}"`); }
        if (/^(A|BUTTON)$/.test(e.tagName)) { if (b.height < 40) out.push(`low button ${Math.round(b.height)}px "${t}"`); const cx = b.left + b.width / 2, cy = b.top + b.height / 2; if (cy > 0 && cy < innerHeight) { const h = document.elementFromPoint(cx, cy); if (h && !e.contains(h) && !h.contains(e)) out.push(`covered by ${h.tagName}.${String(h.className).slice(0, 40)} "${t}"`); } } } return [...new Set(out)]; }); say(`${bad.length ? 'LOOK' : 'PASS'} layout of ${sel}${bad.length ? `: ${bad.slice(0, 14).join(' ; ')}` : ''}`); };
  s.check = (label, ok) => say(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  s.try = async (label, f) => { try { await f(); } catch (e) { say(`FAIL step "${label}": ${String(e.message).split('\n').slice(0, 14).join(' / ')}`); await s.look(`failed-${label}`); } };
  s.passes = async (uid) => Object.entries(await s.api('dump')).filter(([k]) => k.startsWith(`users/${uid}/coupons/`)).map(([k, v]) => ({ k, ...v }));
  try { await fn(s); } catch (e) { say(`FAIL scene: ${String(e.stack).split('\n').slice(0, 16).join(' / ')}`); await s.look('scene-failed').catch(() => {}); }
  const errs = [...new Set(s.errors.filter(real))]; if (errs.length) say(`browser errors: ${errs.slice(0, 8).join('\n  ')}`);
  await s.close();
}
const reset = async (api, seed = {}) => { for (const k of Object.keys(await api('dump'))) await api('delete', { path: k }); await api('mode', { perk: 'ok', capture: 'COMPLETED', order: 'ok', payerEmail: '' }); for (const [path, data] of Object.entries(seed)) await api('set', { path, data }); };
const signIn = (page, u) => page.evaluate((x) => window.__signIn(x.uid, x.email), u);
const openQr = async (s) => { await s.api('mode', { order: 'fail' }); await s.page.goto('/dev/charter-pay?krw=383000'); const b = s.page.locator('main button').first(); await b.waitFor({ timeout: 40000 }); await b.click(); const q = s.page.getByRole('button', { name: /QR/ }).first(); await q.waitFor(); await s.look('order-failed'); await q.click(); await s.page.waitForTimeout(1500); return q; };
const wizard = async (s) => { const { page } = s; const stage = (n) => page.locator(`.wizard-stage--${n}`); const next = () => page.locator('.wizard-stage .ec-btn.ec-btn-primary').last().click();
  await page.locator('.wizard-res-row').first().waitFor({ timeout: 40000 }); await page.waitForTimeout(700);
  const intro = page.getByRole('dialog').filter({ has: page.locator('#ai-intro-title') }); if (await intro.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); if (await intro.count()) await intro.locator('button').first().click(); }
  const resume = page.locator('[aria-labelledby="resume-wizard-title"]'); if (await resume.count()) await resume.locator('button').last().click(); await page.waitForTimeout(500);
  await page.locator('.wizard-res-row').first().click(); await page.locator('.wizard-res-cta').click();
  await page.waitForTimeout(800); const pre = stage('dest').locator('.ec-option-sm').first(); if (!await pre.isVisible()) await stage('dest').getByText(/Quick start|クイックスタート|快速/i).first().click(); await pre.click(); await next(); await stage('food').locator('.grid > .ec-option').first().click(); await next();
  const airport = stage('details').locator('[aria-haspopup="listbox"]').first(); await airport.click(); await page.locator('[role="option"]:visible').first().click(); await next();
  await stage('review').locator('.wizard-review-cta .ec-btn-primary').click(); await page.getByTestId('quick-preview-card').waitFor(); await page.waitForTimeout(1500); await page.locator('.customer-planner-purchase').scrollIntoViewIfNeeded(); };
const groups = {
  async coupons() {
    for (const [lang, mobile] of [['en', false], ['ja', true], ['zh', true]]) await scene(`coupons-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) });
      await s.page.goto('/mypage?tab=coupons'); await s.page.locator('#mypage-panel-coupons').waitFor({ timeout: 40000 }); await s.page.waitForTimeout(2500); await s.look('wallet', { full: true }); await s.audit('#mypage-panel-coupons');
      s.check('one pass was made', (await s.passes('alice')).length === 1);
      const link = s.page.locator('#mypage-panel-coupons a[href*="/planner"], #mypage-panel-coupons button').filter({ hasText: /./ }); say(`buttons in wallet: ${JSON.stringify(await link.allInnerTexts())}`);
      await s.try('open planner from pass', async () => { await s.page.locator('#mypage-panel-coupons a[href*="coupon="]').first().click({ timeout: 5000 }); await s.page.waitForTimeout(1500); await s.look('planner-from-pass', { text: false }); });
    });
    await scene('coupons-signin', { lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/G1': booking(null, ALICE.email, { uid: null }) });
      await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(4000); await s.look('signed-out');
      await signIn(s.page, ALICE); await s.page.waitForTimeout(3500); await s.look('after-sign-in-guest-booking', { full: true }); s.check('guest booking gives the pass to the payer e-mail', (await s.passes('alice')).length === 1);
      await s.page.evaluate(() => window.__signOut()); await s.page.waitForTimeout(1500); await s.look('signed-out-again');
      await signIn(s.page, BOB); await s.page.waitForTimeout(3500); await s.look('other-member', { full: true }); s.check('other member got nothing', (await s.passes('bob')).length === 0); s.check('no pass text left for the other member', !/CHARTER-AIPLAN/.test(await s.page.content()));
    });
    await scene('coupons-server-down', { user: ALICE, lang: 'ja', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.api('mode', { perk: 'fail' });
      await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('check-failed', { full: true });
      await s.api('mode', { perk: 'ok' }); await s.try('press check again', async () => { await s.page.getByRole('button', { name: 'もう一度確認' }).first().click(); await s.page.waitForTimeout(3000); await s.look('after-check-again', { full: true }); });
    });
    await scene('coupons-pending', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email, { paymentPending: true }) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('payment-on-hold'); s.check('no pass while on hold', (await s.passes('alice')).length === 0);
      await s.api('settle', { captureID: 'CAPSEED' }); await s.page.locator('#mypage-tab-bookings').click(); await s.page.waitForTimeout(800); await s.page.locator('#mypage-tab-coupons').click(); await s.page.waitForTimeout(3000); await s.look('after-it-clears'); s.check('pass after it clears', (await s.passes('alice')).length === 1);
    });
  },
  async planner() {
    for (const [lang, mobile] of [['en', false], ['ja', true]]) await scene(`planner-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.look('offer', { full: false }); await s.audit('.customer-planner-purchase');
      const box = s.page.locator('.customer-planner-purchase'); await s.try('use pass', async () => { await box.getByRole('button', { name: /Use my free plan|無料利用券を使う/ }).first().click(); await s.page.getByTestId('purchase-free').waitFor(); await s.look('zero-dollars'); await s.audit('.customer-planner-purchase'); });
      await s.try('start plan', async () => { await box.locator('button.ec-btn-primary, button').filter({ hasText: /free|無料/i }).last().click(); await s.page.waitForTimeout(2500); await s.look('started'); const l = await s.api('log'); say(`calls: ${JSON.stringify(l.filter((x) => x.api || x.PLAN_REQUEST)).slice(0, 1500)}`); s.check('no PayPal order was made', !l.some((x) => /checkout\/orders/.test(x.out || ''))); });
    });
    await scene('planner-refund-elsewhere', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.page.getByRole('button', { name: 'Use my free plan' }).click(); await s.page.getByTestId('purchase-free').waitFor();
      await s.api('set', { path: 'bookings/ORDER1', data: { status: 'CANCELED' }, merge: true }); await s.api('log');
      await s.page.locator('.customer-planner-purchase button').filter({ hasText: /free/i }).last().click(); await s.page.waitForTimeout(2500); await s.look('pressed-after-refund'); const l = await s.api('log'); s.check('plan was not started', !l.some((x) => x.PLAN_REQUEST)); s.check('no $0 left', await s.page.getByTestId('purchase-free').count() === 0); say(`buttons: ${JSON.stringify(await s.page.locator('.customer-planner-purchase button').allInnerTexts())}`);
    });
    await scene('planner-back-forward', { user: ALICE, lang: 'en', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.page.getByRole('button', { name: 'Use my free plan' }).click(); await s.page.getByTestId('purchase-free').waitFor(); await s.page.goBack(); await s.page.waitForTimeout(1500); await s.look('back'); await s.api('set', { path: 'bookings/ORDER1', data: { status: 'CANCELED' }, merge: true }); await s.page.goForward(); let free = 0; for (let i = 0; i < 12; i += 1) { free += await s.page.getByTestId('purchase-free').count(); await s.page.waitForTimeout(100); } s.check('never $0 after going forward', free === 0); await s.look('forward'); await s.audit('.customer-planner-purchase'); await s.page.getByRole('button', { name: 'Pay for this plan' }).click(); await s.page.waitForTimeout(1500); await s.look('pay-instead'); s.check('can pay', /Book with PayPal/.test(await s.page.locator('.customer-planner-purchase').innerText()));
    });
    await scene('planner-slow-and-fail', { user: ALICE, lang: 'ja', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await s.api('mode', { perk: 'slow' }); await wizard(s); await s.look('while-checking'); await s.page.waitForTimeout(4500); await s.look('after-slow-check');
      await s.api('mode', { perk: 'fail' }); await s.page.reload(); await wizard(s); await s.page.waitForTimeout(1500); await s.look('check-failed'); await s.api('mode', { perk: 'ok' }); await s.try('check again', async () => { await s.page.locator('.customer-planner-purchase').getByRole('button', { name: 'もう一度確認' }).click(); await s.page.waitForTimeout(1500); await s.look('after-check-again'); });
    });
    for (const lang of ['en', 'ja', 'zh']) await scene(`planner-connection-lost-${lang}`, { user: ALICE, lang, mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); const box = s.page.locator('.customer-planner-purchase'); await box.locator('button.ec-btn-primary').first().click(); await s.page.getByTestId('purchase-free').waitFor();
      await s.page.route('**/api/ai-planner-full', async (r) => { await s.api('set', { path: 'users/alice/coupons/charter-plan-ORDER1', data: { isUsed: true, usedAt: new Date().toISOString() }, merge: true }); await r.abort('internetdisconnected'); });
      await box.locator('button.ec-btn-primary').last().click(); await s.page.waitForTimeout(4000); await s.look('lost'); await s.audit('.customer-planner-purchase');
      const names = await box.locator('button').allInnerTexts(); say(`buttons: ${JSON.stringify(names)}`); s.check('no pay button right after losing the connection', !/Pay for this plan|このプランを購入|PayPal|QR/.test(names.join('|')) && await box.getByText('Book with PayPal').count() === 0); s.check('no $0 left', await s.page.getByTestId('purchase-free').count() === 0);
      await s.page.goBack(); await s.page.waitForTimeout(2500); await s.look('lost-then-back'); await s.audit('.customer-planner-purchase'); say(`after back: ${JSON.stringify(await box.locator('button').allInnerTexts())}`); s.check('no pay button after Back', !/PayPal|QR/.test((await box.locator('button').allInnerTexts()).join('|')) && await s.page.getByText('FAKE PayPal: approve').count() === 0);
      await s.page.unroute('**/api/ai-planner-full'); await s.page.reload(); await wizard(s); await s.page.waitForTimeout(2000); await s.look('lost-then-reload'); await s.audit('.customer-planner-purchase'); const label = { en: 'Pay for another plan', ja: '別のプランを購入する', zh: '购买另一份计划' }[lang]; s.check('after a reload: told first, no pay button', !/PayPal|QR/.test((await box.locator('button').allInnerTexts()).join('|'))); await box.getByRole('button', { name: label }).click(); await s.page.waitForTimeout(1500); await s.look('chose-another'); s.check('can pay for another plan', /PayPal/.test((await box.locator('button').allInnerTexts()).join('|')));
    });
    await scene('planner-two-bookings-one-used', { user: ALICE, lang: 'en', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email), 'bookings/ORDER2': booking('alice', ALICE.email, { captureID: 'CAP2', tourDate: '2027-02-03' }) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.api('set', { path: 'users/alice/coupons/charter-plan-ORDER1', data: { isUsed: true, usedAt: new Date(Date.now() - 3600000).toISOString() }, merge: true });
      await s.page.goto('/planner'); await wizard(s); await s.page.waitForTimeout(1500); const box = s.page.locator('.customer-planner-purchase'); const names = async () => (await box.locator('button').allInnerTexts()).join('|'); await s.look('one-used-one-left'); await s.audit('.customer-planner-purchase'); say(await names());
      s.check('told that one is used', /already been used/.test(await box.innerText())); s.check('the other pass is offered', /Use my free plan/.test(await names())); s.check('no pay button', !/PayPal|QR/.test(await names()));
      await s.api('mode', { perk: 'fail' }); await box.getByRole('button', { name: 'Check again' }).click(); await s.page.waitForTimeout(2000); await s.look('recheck-failed'); s.check('no pay button after a failed check', !/PayPal|QR/.test(await names()) && /may still have a free plan/.test(await box.innerText()));
      s.check('no way to pay while unsure', !/Pay for/.test(await names())); await s.api('mode', { perk: 'ok' }); await box.getByRole('button', { name: 'Check again' }).click(); await s.page.waitForTimeout(2000); await box.getByRole('button', { name: 'Pay for another plan' }).click(); await s.page.waitForTimeout(1500); s.check('can pay after choosing', /PayPal/.test(await names()));
      await s.api('mode', { perk: 'fail' }); await s.api('log'); await box.locator('button').filter({ hasText: /PayPal/ }).filter({ hasNotText: /QR/ }).first().click(); await s.page.waitForTimeout(3000); await s.look('failed-at-the-press'); s.check('failed at the press: no order', !(await s.api('log')).some((x) => /createPaypalOrder/.test(JSON.stringify(x)) || /checkout\/orders/.test(x.out || ''))); s.check('failed at the press: asks to check again', /may still have a free plan/.test(await box.innerText()) && !/PayPal|QR/.test(await names()));
    });
    await scene('planner-used-on-another-device', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.page.goto('/planner'); await wizard(s); const box = s.page.locator('.customer-planner-purchase'); await box.getByRole('button', { name: 'Use my free plan' }).waitFor();
      await s.api('set', { path: 'users/alice/coupons/charter-plan-ORDER1', data: { isUsed: true, usedAt: new Date().toISOString() }, merge: true }); await s.api('log');
      await box.locator('button').filter({ hasText: /PayPal/ }).filter({ hasNotText: /QR/ }).first().click(); await s.page.waitForTimeout(3000); await s.look('asked-at-the-press'); const l = await s.api('log'); s.check('no order was made', !l.some((x) => /createPaypalOrder/.test(JSON.stringify(x)) || /checkout\/orders/.test(x.out || ''))); s.check('told why', /already been used/.test(await box.innerText())); s.check('no pay button by itself', !/PayPal/.test((await box.locator('button').allInnerTexts()).join('|')));
      await box.getByRole('button', { name: 'Pay for another plan' }).click(); await box.locator('button').filter({ hasText: /PayPal/ }).filter({ hasNotText: /QR/ }).first().click(); await s.page.waitForTimeout(3500); await s.look('chose-to-pay'); s.check('order starts after choosing', (await s.api('log')).some((x) => /createPaypalOrder/.test(JSON.stringify(x))));
    });
    await scene('planner-qr-then-check-fails', { user: ALICE, lang: 'en', mobile: true }, async (s) => {
      await reset(s.api); await s.page.goto('/planner'); await wizard(s); await s.page.waitForTimeout(1500); const box = s.page.locator('.customer-planner-purchase'); await s.api('mode', { order: 'fail' });
      await box.locator('button').filter({ hasText: /PayPal/ }).filter({ hasNotText: /QR/ }).first().click(); const q = box.getByRole('button', { name: /QR/ }).first(); await q.waitFor(); await q.click(); const img = box.getByAltText('PayPal QR'); await img.waitFor(); const ref = (await box.innerText()).match(/CT-\d{8}-\d+/)?.[0]; s.check('QR and number are shown', !!ref); await s.look('planner-qr-open');
      const recheck = async () => { await s.page.waitForTimeout(10500); await s.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await s.page.waitForTimeout(2000); };
      await s.api('mode', { perk: 'fail' }); await recheck(); await s.look('qr-check-failed'); s.check('no QR and no link while unsure', await img.count() === 0 && await box.locator('a[href*="paypal"]').count() === 0); s.check('number and report stay', (await box.innerText()).includes(ref) && await box.getByRole('button', { name: 'Report payment complete' }).count() === 1); await s.audit('.customer-planner-purchase');
      await s.api('mode', { perk: 'ok' }); await box.getByRole('button', { name: 'Check again' }).click(); await img.waitFor(); s.check('QR is back after a good answer, same number', (await box.innerText()).includes(ref));
      await s.api('set', { path: 'bookings/ORDER1', data: booking('alice', ALICE.email) }); await recheck(); await s.look('qr-pass-arrived'); s.check('a pass arrived: QR hidden, told why, report stays', await img.count() === 0 && /If you have not sent the money yet/.test(await box.innerText()) && (await box.innerText()).includes(ref));
    });
    await scene('planner-request-never-sent', { user: ALICE, lang: 'en', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); const box = s.page.locator('.customer-planner-purchase'); await box.locator('button.ec-btn-primary').first().click(); await s.page.getByTestId('purchase-free').waitFor();
      await s.page.route('**/api/ai-planner-full', async (r) => { await s.api('mode', { perk: 'fail' }); await r.abort('internetdisconnected'); });
      await box.locator('button.ec-btn-primary').last().click(); await s.page.waitForTimeout(4000); await s.look('never-sent'); const t = await box.innerText(); s.check('does not say the pass was used', !/already been used/.test(t) && /could not check/i.test(t)); await s.page.goBack(); await s.page.waitForTimeout(2500); await s.look('never-sent-back'); s.check('no pay button while unsure', !/PayPal|QR/.test((await box.locator('button').allInnerTexts()).join('|')));
      await s.api('mode', { perk: 'ok' }); await box.getByRole('button', { name: 'Check again' }).click(); await s.page.waitForTimeout(2000); s.check('the pass is back', /Use my free plan/.test(await box.innerText())); await s.look('pass-is-back');
    });
    await scene('planner-long-trip-cancelled', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.page.getByRole('button', { name: 'Use my free plan' }).click(); await s.page.getByTestId('purchase-free').waitFor(); await s.api('set', { path: 'bookings/ORDER1', data: { status: 'CANCELED' }, merge: true }); await s.page.locator('.customer-planner-purchase').getByRole('button', { name: /free/i }).last().click(); await s.page.waitForTimeout(2500); const t = await s.page.locator('.customer-planner-purchase').innerText(); s.check('no promise for later', !/for later/.test(t)); await s.look('cancelled');
    });
    await scene('planner-signed-out', { lang: 'en', mobile: true }, async (s) => { await reset(s.api); await s.page.goto('/planner'); await wizard(s); await s.look('guest'); });
  },
  async payment() {
    for (const [lang, mobile] of [['en', false], ['ja', true], ['zh', true]]) await scene(`pay-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api); await s.page.goto('/dev/charter-pay?krw=383000'); await s.page.locator('main button').first().waitFor({ timeout: 40000 }); await s.look('before-pay'); await s.audit('[data-testid=charter-plan-perk-offer]');
      await s.try('book', async () => { await s.page.locator('main button').filter({ hasNotText: /QR/ }).first().click(); await s.page.getByText('FAKE PayPal: approve').waitFor(); await s.look('paypal-open'); await s.page.getByText('FAKE PayPal: approve').click(); await s.page.getByTestId('charter-plan-perk-done').waitFor({ timeout: 25000 }); await s.look('paid', { full: true }); await s.audit('[data-testid=charter-plan-perk-done]'); });
      await s.try('open my free plan', async () => { await s.page.getByTestId('charter-plan-perk-done').locator('a, button').first().click(); await s.page.waitForTimeout(800); say(`went to ${s.page.url()}`); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('wallet-after-paying'); s.check('pass exists right after paying', (await s.passes('alice')).length === 1); });
      say(`server: ${JSON.stringify((await s.api('log')).filter((x) => x.api)).slice(0, 700)}`);
    });
    await scene('qr-accounts', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api); await openQr(s); await s.look('qr-open', { full: true }); await s.audit('main');
      const ref = (await s.page.locator('main').innerText()).match(/CT-\d{8}-\d+/)?.[0]; const phone = s.page.locator('input[type=tel], input[placeholder*="555"]').first(); await s.try('type phone', () => phone.fill('+1 555 7777'));
      await signIn(s.page, BOB); await s.page.waitForTimeout(1200); await s.look('after-switch'); s.check('warned not to pay twice', /do not pay again/.test(await s.page.getByRole('status').first().innerText())); s.check('old number is gone', !(await s.page.locator('main').innerText()).includes(ref)); 
      const b2 = s.page.locator('main button').first(); if (!await s.page.getByRole('button', { name: /QR/ }).count()) { await b2.click(); } await s.page.getByRole('button', { name: /QR/ }).first().click(); await s.page.waitForTimeout(1200); const vals = await s.page.locator('main input').evaluateAll((e) => e.map((x) => x.value)); say(`inputs for bob: ${JSON.stringify(vals)}`); s.check('no alice contact', !/alice|7777/.test(vals.join())); s.check('new number', !(await s.page.locator('main').innerText()).includes(ref)); await s.look('qr-for-bob');
    });
    await scene('qr-guest-signs-in', { lang: 'ja', mobile: true }, async (s) => {
      await reset(s.api); await openQr(s); const ref = (await s.page.locator('main').innerText()).match(/CT-\d{8}-\d+/)?.[0]; await s.page.locator('main input').first().fill('typed@example.test'); await s.look('guest-qr', { full: true });
      await signIn(s.page, BOB); await s.page.waitForTimeout(1200); await s.look('signed-in'); s.check('number is gone', !(await s.page.locator('main').innerText()).includes(ref)); s.check('warned not to pay twice', /PayPal/.test(await s.page.getByRole('status').first().innerText())); await s.audit('main'); say(`inputs: ${JSON.stringify(await s.page.locator('main input').evaluateAll((e) => e.map((x) => x.value)))}`);
    });
    await scene('pay-on-hold', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api); await s.api('mode', { capture: 'PENDING' }); await s.page.goto('/dev/charter-pay?krw=383000'); await s.page.locator('main button').first().waitFor({ timeout: 40000 }); await s.page.locator('main button').filter({ hasNotText: /QR/ }).first().click(); await s.page.getByText('FAKE PayPal: approve').click(); await s.page.waitForTimeout(6000); await s.look('result', { full: true });
      await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('wallet'); s.check('no pass while on hold', (await s.passes('alice')).length === 0); const d = Object.entries(await s.api('dump')).filter(([k]) => /^(bookings|used_paypal_orders)\//.test(k)); say(JSON.stringify(d.map(([k, v]) => [k, v.status, v.paymentPending, v.captureVerified])).slice(0, 700));
    });
  },
  async refund() {
    for (const [lang, mobile] of [['en', false], ['ja', true]]) await scene(`refund-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email), 'bookings/ORDER2': booking('alice', ALICE.email, { captureID: 'CAP2', tourDate: '2027-02-03' }) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('two-passes'); s.check('two passes', (await s.passes('alice')).length === 2);
      await s.page.locator('#mypage-tab-bookings').click(); await s.page.waitForTimeout(2000); await s.look('bookings', { full: true });
      await s.try('cancel one', async () => { const p = s.page.locator('#mypage-panel-bookings'); await p.getByRole('button', { name: /^\s*(Cancel|취소|キャンセル)/ }).first().click(); await s.page.waitForTimeout(800); await s.look('confirm-cancel'); const d = s.page.getByRole('dialog').last(); await (await d.count() ? d : s.page.locator('.fixed').last()).locator('button').last().click(); await s.page.waitForTimeout(5000); await s.look('cancelled'); });
      await s.page.locator('#mypage-tab-coupons').click(); await s.page.waitForTimeout(3500); await s.look('one-pass-left', { full: true }); const p = await s.passes('alice'); say(JSON.stringify(p.map((x) => [x.code, x.isUsed, x.isRevoked, x.sourceOrderID]))); s.check('one pass revoked, one alive', p.filter((x) => x.isRevoked).length === 1 && p.length === 2);
    });
    await scene('accounts-planner', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); const tips = s.page.locator('.customer-planner-purchase input[type=checkbox]').first(); await s.try('tick tips', () => tips.check()); await s.look('alice');
      await signIn(s.page, BOB); await s.page.waitForTimeout(2500); await s.look('bob'); s.check('bob sees no pass', !/Use my free plan/.test(await s.page.locator('.customer-planner-purchase').innerText())); const v = await s.page.locator('.customer-planner-purchase input[type=email]').first().inputValue(); s.check(`e-mail followed the account (${v})`, v === BOB.email); say(`tips still ticked: ${await tips.isChecked().catch(() => 'gone')}`);
      await s.page.evaluate(() => window.__signOut()); await s.page.waitForTimeout(2000); await s.look('nobody');
    });
    await scene('accounts-zero-dollars', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.page.getByRole('button', { name: 'Use my free plan' }).click(); await s.page.getByTestId('purchase-free').waitFor(); await signIn(s.page, BOB); await s.page.waitForTimeout(2500); await s.look('bob-on-alices-coupon-link'); s.check('no $0 for bob', await s.page.getByTestId('purchase-free').count() === 0);
      await s.page.goBack(); await s.page.waitForTimeout(2000); await s.look('back');
    });
  },
};
await (process.env.X ? groups[GROUP]() : groups[GROUP]()).catch((e) => say(`GROUP CRASH ${e.stack}`)); fs.writeFileSync(`${OUT}/report-${GROUP}.txt`, report.join('\n')); console.log(`FAILS: ${report.filter((x) => x.startsWith('FAIL')).length}`);
