// GROUP=coupons|planner|payment|refund PORT=4201 OUT=dir node scenes.mjs — 눌러 보고 화면과 글자를 남긴다. 판단은 사람이 그림을 보고 한다.
import fs from 'node:fs';
import { open, booking } from './drive.mjs';
const PORT = Number(process.env.PORT || 4201), OUT = process.env.OUT || '/tmp/out', GROUP = process.env.GROUP; fs.mkdirSync(OUT, { recursive: true });
const ALICE = { uid: 'alice', email: 'alice@example.test' }, BOB = { uid: 'bob', email: 'bob@example.test' };
const report = []; const say = (x) => { report.push(x); console.log(x); };
const real = (e) => !/ERR_FAILED|ERR_BLOCKED|Failed to load resource|net::|fonts\.g|\[vite\]/.test(e);
async function scene(name, opts, fn) {
  say(`\n#### ${name}`); const s = await open(PORT, opts); let i = 0;
  const main = async () => (await s.page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].filter((x) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed').map((x) => x.innerText); const m = document.querySelector('.customer-planner-purchase') || document.querySelector('main') || document.body; return (d.length ? `[DIALOG] ${d.join(' | ')}\n` : '') + m.innerText; })).replace(/\n{2,}/g, '\n').slice(0, 2600);
  s.look = async (label, { full = false, text = true } = {}) => { i += 1; await s.page.waitForTimeout(500); const f = `${name}-${i}-${label}`.replace(/[^a-zA-Z0-9가-힣_-]+/g, '_'); await s.shot(`${OUT}/${f}.png`, full).catch((e) => say(`shot failed ${e.message}`)); const o = await s.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); say(`-- ${label} [${f}.png] ${s.page.url().replace(/^http:\/\/[^/]+/, '')}${o > 1 ? ` !! sideways overflow ${o}px` : ''}`); if (text) say(await main()); };
  s.check = (label, ok) => say(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  s.try = async (label, f) => { try { await f(); } catch (e) { say(`FAIL step "${label}": ${String(e.message).split('\n').slice(0, 4).join(' / ')}`); await s.look(`failed-${label}`); } };
  s.passes = async (uid) => Object.entries(await s.api('dump')).filter(([k]) => k.startsWith(`users/${uid}/coupons/`)).map(([k, v]) => ({ k, ...v }));
  try { await fn(s); } catch (e) { say(`FAIL scene: ${String(e.stack).split('\n').slice(0, 5).join(' / ')}`); await s.look('scene-failed').catch(() => {}); }
  const errs = [...new Set(s.errors.filter(real))]; if (errs.length) say(`browser errors: ${errs.slice(0, 8).join('\n  ')}`);
  await s.close();
}
const reset = async (api, seed = {}) => { for (const k of Object.keys(await api('dump'))) await api('delete', { path: k }); await api('mode', { perk: 'ok', capture: 'COMPLETED', payerEmail: '' }); for (const [path, data] of Object.entries(seed)) await api('set', { path, data }); };
const signIn = (page, u) => page.evaluate((x) => window.__signIn(x.uid, x.email), u);
const wizard = async (s) => { const { page } = s; const stage = (n) => page.locator(`.wizard-stage--${n}`); const next = () => page.locator('.wizard-stage .ec-btn.ec-btn-primary').last().click();
  await page.locator('.wizard-res-row').first().waitFor({ timeout: 40000 }); await page.waitForTimeout(700);
  const intro = page.getByRole('dialog').filter({ has: page.locator('#ai-intro-title') }); if (await intro.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); if (await intro.count()) await intro.locator('button').first().click(); }
  await page.locator('.wizard-res-row').first().click(); await page.locator('.wizard-res-cta').click();
  await stage('dest').locator('.ec-option-sm').first().click(); await next(); await stage('food').locator('.grid > .ec-option').first().click(); await next();
  const airport = stage('details').locator('[aria-haspopup="listbox"]').first(); await airport.click(); await page.locator('[role="option"]:visible').first().click(); await next();
  await stage('review').locator('.wizard-review-cta .ec-btn-primary').click(); await page.getByTestId('quick-preview-card').waitFor(); await page.waitForTimeout(1500); await page.locator('.customer-planner-purchase').scrollIntoViewIfNeeded(); };
const groups = {
  async coupons() {
    for (const [lang, mobile] of [['en', false], ['ko', true], ['ja', true], ['zh', true]]) await scene(`coupons-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) });
      await s.page.goto('/mypage?tab=coupons'); await s.page.locator('#mypage-panel-coupons').waitFor({ timeout: 40000 }); await s.page.waitForTimeout(2500); await s.look('wallet', { full: true });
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
    await scene('coupons-server-down', { user: ALICE, lang: 'ko', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.api('mode', { perk: 'fail' });
      await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('check-failed', { full: true });
      await s.api('mode', { perk: 'ok' }); await s.try('press check again', async () => { await s.page.getByRole('button', { name: '다시 확인' }).first().click(); await s.page.waitForTimeout(3000); await s.look('after-check-again', { full: true }); });
    });
    await scene('coupons-pending', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email, { paymentPending: true }) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('payment-on-hold'); s.check('no pass while on hold', (await s.passes('alice')).length === 0);
      await s.api('settle', { captureID: 'CAPSEED' }); await s.page.locator('#mypage-tab-bookings').click(); await s.page.waitForTimeout(800); await s.page.locator('#mypage-tab-coupons').click(); await s.page.waitForTimeout(3000); await s.look('after-it-clears'); s.check('pass after it clears', (await s.passes('alice')).length === 1);
    });
  },
  async planner() {
    for (const [lang, mobile] of [['en', false], ['ko', true]]) await scene(`planner-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.look('offer', { full: false });
      const box = s.page.locator('.customer-planner-purchase'); await s.try('use pass', async () => { await box.getByRole('button', { name: /Use my free plan|무료 플랜 (쓰기|사용|받기)|무료/ }).first().click(); await s.page.getByTestId('purchase-free').waitFor(); await s.look('zero-dollars'); });
      await s.try('start plan', async () => { await box.locator('button.ec-btn-primary, button').filter({ hasText: /free|무료/i }).last().click(); await s.page.waitForTimeout(2500); await s.look('started'); const l = await s.api('log'); say(`calls: ${JSON.stringify(l.filter((x) => x.api || x.PLAN_REQUEST)).slice(0, 1500)}`); s.check('no PayPal order was made', !l.some((x) => /checkout\/orders/.test(x.out || ''))); });
    });
    await scene('planner-refund-elsewhere', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await wizard(s); await s.page.getByRole('button', { name: 'Use my free plan' }).click(); await s.page.getByTestId('purchase-free').waitFor();
      await s.api('set', { path: 'bookings/ORDER1', data: { status: 'CANCELED' }, merge: true }); await s.api('log');
      await s.page.locator('.customer-planner-purchase button').filter({ hasText: /free/i }).last().click(); await s.page.waitForTimeout(2500); await s.look('pressed-after-refund'); const l = await s.api('log'); s.check('plan was not started', !l.some((x) => x.PLAN_REQUEST)); s.check('no $0 left', await s.page.getByTestId('purchase-free').count() === 0); say(`buttons: ${JSON.stringify(await s.page.locator('.customer-planner-purchase button').allInnerTexts())}`);
    });
    await scene('planner-slow-and-fail', { user: ALICE, lang: 'ko', mobile: true }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email) }); await s.page.goto('/planner'); await s.api('mode', { perk: 'slow' }); await wizard(s); await s.look('while-checking'); await s.page.waitForTimeout(4500); await s.look('after-slow-check');
      await s.api('mode', { perk: 'fail' }); await s.page.reload(); await wizard(s); await s.page.waitForTimeout(1500); await s.look('check-failed'); await s.api('mode', { perk: 'ok' }); await s.try('check again', async () => { await s.page.locator('.customer-planner-purchase').getByRole('button', { name: '다시 확인' }).click(); await s.page.waitForTimeout(1500); await s.look('after-check-again'); });
    });
    await scene('planner-signed-out', { lang: 'en', mobile: true }, async (s) => { await reset(s.api); await s.page.goto('/planner'); await wizard(s); await s.look('guest'); });
  },
  async payment() {
    for (const [lang, mobile] of [['en', false], ['ko', true], ['ja', true], ['zh', true]]) await scene(`pay-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api); await s.page.goto('/dev/charter-pay?krw=383000'); await s.page.locator('main button').first().waitFor({ timeout: 40000 }); await s.look('before-pay');
      await s.try('book', async () => { await s.page.locator('main button').filter({ hasNotText: /QR/ }).first().click(); await s.page.getByText('FAKE PayPal: approve').waitFor(); await s.look('paypal-open'); await s.page.getByText('FAKE PayPal: approve').click(); await s.page.getByTestId('charter-plan-perk-done').waitFor({ timeout: 25000 }); await s.look('paid', { full: true }); });
      await s.try('open my free plan', async () => { await s.page.getByTestId('charter-plan-perk-done').locator('a').first().click(); await s.page.waitForTimeout(5000); await s.look('wallet-after-paying'); s.check('pass exists right after paying', (await s.passes('alice')).length === 1); });
      say(`server: ${JSON.stringify((await s.api('log')).filter((x) => x.api)).slice(0, 700)}`);
    });
    await scene('qr-accounts', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api); await s.page.goto('/dev/charter-pay?krw=383000'); const qr = () => s.page.getByRole('button', { name: /QR/ }).first(); await qr().waitFor({ timeout: 40000 }); await qr().click(); await s.page.waitForTimeout(1500); await s.look('qr-open', { full: true });
      const ref = (await s.page.locator('main').innerText()).match(/CT-\d{8}-\d+/)?.[0]; const phone = s.page.locator('input[type=tel], input[placeholder*="555"]').first(); await s.try('type phone', () => phone.fill('+1 555 7777'));
      await signIn(s.page, BOB); await s.page.waitForTimeout(1200); await s.look('after-switch'); s.check('old number is gone', !(await s.page.locator('main').innerText()).includes(ref)); 
      await qr().click(); await s.page.waitForTimeout(1200); const vals = await s.page.locator('main input').evaluateAll((e) => e.map((x) => x.value)); say(`inputs for bob: ${JSON.stringify(vals)}`); s.check('no alice contact', !/alice|7777/.test(vals.join())); s.check('new number', !(await s.page.locator('main').innerText()).includes(ref)); await s.look('qr-for-bob');
    });
    await scene('qr-guest-signs-in', { lang: 'ko', mobile: true }, async (s) => {
      await reset(s.api); await s.page.goto('/dev/charter-pay?krw=383000'); const qr = s.page.getByRole('button', { name: /QR/ }).first(); await qr.waitFor({ timeout: 40000 }); await qr.click(); await s.page.waitForTimeout(1200); const ref = (await s.page.locator('main').innerText()).match(/CT-\d{8}-\d+/)?.[0]; await s.page.locator('main input').first().fill('typed@example.test'); await s.look('guest-qr', { full: true });
      await signIn(s.page, BOB); await s.page.waitForTimeout(1200); await s.look('signed-in'); s.check('number kept', (await s.page.locator('main').innerText()).includes(ref)); say(`inputs: ${JSON.stringify(await s.page.locator('main input').evaluateAll((e) => e.map((x) => x.value)))}`);
    });
    await scene('pay-on-hold', { user: ALICE, lang: 'en' }, async (s) => {
      await reset(s.api); await s.api('mode', { capture: 'PENDING' }); await s.page.goto('/dev/charter-pay?krw=383000'); await s.page.locator('main button').first().waitFor({ timeout: 40000 }); await s.page.locator('main button').filter({ hasNotText: /QR/ }).first().click(); await s.page.getByText('FAKE PayPal: approve').click(); await s.page.waitForTimeout(6000); await s.look('result', { full: true });
      await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('wallet'); s.check('no pass while on hold', (await s.passes('alice')).length === 0); const d = Object.entries(await s.api('dump')).filter(([k]) => /^(bookings|used_paypal_orders)\//.test(k)); say(JSON.stringify(d.map(([k, v]) => [k, v.status, v.paymentPending, v.captureVerified])).slice(0, 700));
    });
  },
  async refund() {
    for (const [lang, mobile] of [['en', false], ['ko', true]]) await scene(`refund-${lang}`, { user: ALICE, lang, mobile }, async (s) => {
      await reset(s.api, { 'bookings/ORDER1': booking('alice', ALICE.email), 'bookings/ORDER2': booking('alice', ALICE.email, { captureID: 'CAP2', tourDate: '2027-02-03' }) }); await s.page.goto('/mypage?tab=coupons'); await s.page.waitForTimeout(5000); await s.look('two-passes'); s.check('two passes', (await s.passes('alice')).length === 2);
      await s.page.locator('#mypage-tab-bookings').click(); await s.page.waitForTimeout(2000); await s.look('bookings', { full: true });
      await s.try('cancel one', async () => { const p = s.page.locator('#mypage-panel-bookings'); await p.getByRole('button', { name: /^\s*(Cancel|취소|예약 취소)/ }).first().click(); await s.page.waitForTimeout(800); await s.look('confirm-cancel'); const d = s.page.getByRole('dialog').last(); await (await d.count() ? d : s.page.locator('.fixed').last()).locator('button').last().click(); await s.page.waitForTimeout(5000); await s.look('cancelled'); });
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
await groups[GROUP]().catch((e) => say(`GROUP CRASH ${e.stack}`)); fs.writeFileSync(`${OUT}/report-${GROUP}.txt`, report.join('\n')); console.log(`FAILS: ${report.filter((x) => x.startsWith('FAIL')).length}`);
