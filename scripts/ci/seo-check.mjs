/**
 * 색인 확인 (2026-12-28). 공개 쪽을 구글이 보는 대로 열어 보고, 하나라도 걸리면 exit 1.
 *
 *   node scripts/ci/seo-check.mjs dist <dist>     합치기 전: `smoke-site.sh static` 이 만든 빌드 (필수 검사 bundle-size)
 *   node scripts/ci/seo-check.mjs live [주소]      올린 뒤: 진짜 사이트 (seo-after-deploy.yml)
 *
 * 보는 것
 *   1. 사이트맵의 모든 주소가 200 이고, 글이 들어 있는 완성된 HTML 이다
 *   2. 코드 파일을 못 받아도 글·제목·대표 주소가 그대로다 (구글은 옛 파일 이름을 자주 달라고 한다)
 *   3. 공개 쪽에 noindex 가 없다 / 닫아 둔 주소에는 있다 / 없는 주소는 404 다 (뒤의 둘은 live)
 *   4. 대표 주소가 자기 자신이고, 제목과 설명이 서로 겹치지 않는다
 *   5. 모든 쪽에 다른 쪽에서 오는 링크가 있고, 갈 곳 없는 링크가 없다
 * 사이트맵 목록과 고친 날짜가 맞는지는 단위 시험이 본다 (sitemap-canonical-consistency, sitemap-dates).
 *
 * 화면을 여는 동안 이 사이트의 파일만 받는다. /api, 분석, 지도로 가는 요청은 끊는다 — 방문 수에 잡히지 않는다.
 * 브라우저는 npm ci 가 받아 둔 puppeteer 의 크롬이다. 따로 깔지 않는다.
 * SEO_BUILD=<커밋> 이면 그 판이 나올 때까지 90초까지 기다린다 (live).
 * SEO_REPORT=<파일> 이면 걸린 것을 그 파일에도 적는다 (텔레그램 알림이 읽는다).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import puppeteer from 'puppeteer';
import { auditArtifactHtml, routesFromSitemap } from '../audit-prerender-artifacts.mjs';
import { checkPageSet, closedRoutes, compareAfterLoss, onePerKind, readPage, robotsTxtBlocks } from './seo-rules.mjs';

const [mode, target] = process.argv.slice(2);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TABS = 12; // 거의 기다리는 시간이라 한꺼번에 연다
const SETTLE_MS = 1000; // 파일이 없다는 답은 바로 온다. 앱이 그 뒤에 화면을 바꾸는 데 걸리는 시간.

const problems = [];
const add = (route, reason) => problems.push({ route, reason });

async function each(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let item; (item = queue.shift()) !== undefined;) await work(item);
  }));
}

/** 망이 한 번 끊긴 것으로 알림이 가지 않게 세 번까지 받아 본다. */
async function get(url) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
      if (response.status < 500 || attempt === 3) return response;
    } catch (error) {
      if (attempt === 3) throw new Error(`${url}: ${error.message}`);
    }
    await new Promise((resolve) => { setTimeout(resolve, attempt * 3000); });
  }
}

async function readScreen(page) {
  return page.evaluate(() => {
    const text = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      title: document.title,
      heading: text(document.querySelector('main h1, h1')),
      length: text(document.querySelector('main')).length,
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
    };
  });
}

/** 쪽 하나를 연다. `missing(파일)` 이 참인 코드 파일은 404 로 답한다. 받은 코드 파일 이름을 돌려준다. */
async function open(browser, origin, route, missing) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US' });
  try {
    const page = await context.newPage();
    const asked = new Set();
    await page.route('**/*', async (request) => {
      const url = new URL(request.request().url());
      if (url.origin !== origin || url.pathname.startsWith('/api/')) return request.abort();
      if (['image', 'media', 'font'].includes(request.request().resourceType())) return request.abort(); // 글만 본다
      if (/^\/assets\/.+\.js$/.test(url.pathname)) {
        asked.add(url.pathname);
        if (missing?.(url.pathname)) return request.fulfill({ status: 404, contentType: 'text/plain', body: '' });
      }
      return request.continue();
    });
    const response = await page.goto(origin + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const before = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const text = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim();
      return {
        title: doc.title,
        heading: text(doc.querySelector('main h1, h1')),
        length: text(doc.querySelector('main')).length,
        robots: doc.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
        canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
      };
    }, await response.text());
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(SETTLE_MS);
    return { before, after: await readScreen(page), asked: [...asked] };
  } finally {
    await context.close();
  }
}

/** 앱의 첫 파일이 붙박이로 부르는 파일들. 이게 없으면 앱이 아예 안 떠서 굽기 화면이 그대로 남는다. */
async function startFiles(origin, html) {
  const entry = /<script[^>]+type="module"[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  if (!entry) throw new Error('홈 HTML 에서 앱의 첫 파일을 찾지 못했다');
  const found = new Set();
  const queue = [entry];
  for (let file; (file = queue.pop());) {
    if (found.has(file)) continue;
    found.add(file);
    const code = await (await get(origin + file)).text();
    for (const [, name] of code.matchAll(/(?:from|import)\s*"\.\/([\w.-]+\.js)"/g)) queue.push(`/assets/${name}`);
  }
  return found;
}

/** 방금 올린 판이 나올 때까지 기다린다. 그사이 더 새 판이 올라갔으면 그것을 본다. */
async function waitForBuild(origin, sha) {
  for (let left = 9; sha && left > 0; left -= 1) {
    if ((await (await get(`${origin}/`)).text()).includes(`data-cocotrip-build="${sha}"`)) return;
    await new Promise((resolve) => { setTimeout(resolve, 10000); });
  }
}

async function run(origin) {
  const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const closed = closedRoutes(vercel);
  if (closed.length === 0) throw new Error('vercel.json 에서 닫아 둔 주소를 읽지 못했다');

  const sitemap = await get(`${origin}/sitemap.xml`);
  if (sitemap.status !== 200) throw new Error(`/sitemap.xml 이 ${sitemap.status}`);
  const routes = routesFromSitemap(await sitemap.text());
  if (routes.length === 0) throw new Error('사이트맵이 비어 있다');
  const robotsTxt = await (await get(`${origin}/robots.txt`)).text();

  const html = new Map();
  await each(routes, 6, async (route) => {
    const response = await get(origin + route);
    if (response.status !== 200) return add(route, `${response.status} 로 답한다`);
    const tag = response.headers.get('x-robots-tag') || '';
    if (/noindex|none/i.test(tag)) add(route, `서버가 "${tag}" 를 붙인다`);
    if (robotsTxtBlocks(robotsTxt, route)) add(route, 'robots.txt 가 막는다');
    html.set(route, await response.text());
  });
  for (const [route, source] of html) for (const reason of auditArtifactHtml(source, route).reasons) add(route, reason);
  problems.push(...checkPageSet([...html].map(([route, source]) => readPage(route, source)), closed, routes));

  if (mode === 'live') {
    await each(closed, 6, async (route) => {
      const tag = (await get(origin + route)).headers.get('x-robots-tag') || '';
      if (!/noindex/i.test(tag)) add(route, '색인하지 않을 주소인데 noindex 가 없다');
    });
    const nowhere = '/no-such-page-seo-check';
    const { status } = await get(origin + nowhere);
    if (status !== 404) add(nowhere, `없는 주소인데 404 가 아니라 ${status} 로 답한다`);
  }

  // 코드 파일을 못 받는 경우. 쪽마다: 첫 파일 말고 전부 없음. 종류마다: 파일을 하나씩만 없음.
  const start = await startFiles(origin, html.get('/') || '');
  const browser = await chromium.launch({ executablePath: await puppeteer.executablePath() });
  let opened = 0;
  try {
    const look = async (route, missing, label) => {
      opened += 1;
      try {
        const seen = await open(browser, origin, route, missing);
        for (const reason of compareAfterLoss(seen.before, seen.after)) add(route, `${label} ${reason}`);
        return seen;
      } catch (error) {
        add(route, `${label} 화면을 열지 못했다: ${error.message.split('\n')[0]}`);
        return null;
      }
    };
    const kinds = onePerKind([...html.keys()]);
    await each(mode === 'live' ? kinds : html.keys(), TABS, (route) => look(route, (file) => !start.has(file), '쪽 코드가 없으면'));
    const singles = [];
    const tried = new Map();
    await each(kinds, TABS, async (route) => {
      const seen = await look(route, null, '모두 받았는데');
      for (const file of seen?.asked || []) {
        if (start.has(file)) continue;
        // 여러 종류가 같이 쓰는 파일은 세 곳에서만 빼 본다. 없을 때 하는 일은 그 파일을 부르는 곳이 정한다.
        const times = (tried.get(file) || 0) + 1;
        tried.set(file, times);
        if (times <= 3) singles.push([route, file]);
      }
    });
    if (singles.length === 0) add('/', '쪽 코드 파일을 하나도 찾지 못했다 (이 확인이 고장 났다)');
    if (mode !== 'live') {
      await each(singles, TABS, ([route, file]) => look(route, (asked) => asked === file, `${path.basename(file)} 하나가 없으면`));
    }
  } finally {
    await browser.close();
  }
  return { routes: routes.length, opened };
}

function report(summary) {
  const byRoute = new Map();
  for (const { route, reason } of problems) byRoute.set(route, [...(byRoute.get(route) || []), reason]);
  const lines = [...byRoute].flatMap(([route, reasons]) => [route, ...[...new Set(reasons)].map((reason) => `  - ${reason}`)]);
  console.log(lines.length ? lines.join('\n') : '걸린 것 없음');
  console.log(`\n색인 확인: 공개 쪽 ${summary.routes}개, 화면 ${summary.opened}번 열어 봄, 걸린 쪽 ${byRoute.size}개`);
  if (process.env.SEO_REPORT) writeFileSync(process.env.SEO_REPORT, lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 색인 확인: 걸린 쪽 ${byRoute.size}개\n\n${lines.join('\n')}\n`);
  return byRoute.size === 0;
}

async function main() {
  if (mode === 'dist' && target && existsSync(path.join(target, 'index.html'))) {
    const port = Number(process.env.SEO_PORT || 4175);
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts/ci/static-serve.mjs'), target, String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('static-serve 가 열리지 않았다'); })]);
      return report(await run(`http://127.0.0.1:${port}`));
    } finally {
      server.kill();
    }
  }
  if (mode === 'live') {
    const origin = new URL(target || 'https://cocotripkr.com').origin;
    await waitForBuild(origin, process.env.SEO_BUILD);
    return report(await run(origin));
  }
  console.error('usage: seo-check.mjs dist <dist> | live [url]');
  return false;
}

try {
  process.exit(await main() ? 0 : 1);
} catch (error) {
  console.error(`색인 확인을 끝내지 못했다: ${error.message}`);
  if (process.env.SEO_REPORT) writeFileSync(process.env.SEO_REPORT, `확인을 끝내지 못함: ${error.message}`);
  process.exit(1);
}
