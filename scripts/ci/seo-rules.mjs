/**
 * 색인 확인의 규칙 (2026-12-28). 화면을 여는 일은 seo-check.mjs 가 한다.
 *
 * 한 쪽만 보고 아는 것(본문, canonical, robots, 글의 Article)은 배포 빌드가 쓰는 감사(audit-prerender-artifacts.mjs)를
 * 그대로 부른다. 여기에는 쪽을 모두 놓고 봐야 아는 것만 있다: 겹치는 제목·설명, 들어오는 링크, 갈 곳 없는 링크.
 * 목록은 언제나 사이트맵에서 온다. 새 쪽을 여기 적을 일은 없다.
 */
import { JSDOM } from 'jsdom';
import { SITE_ORIGIN, normalizePath } from '../../src/lib/prerenderReady.mjs';

const text = (value) => String(value || '').replace(/\s+/g, ' ').trim();

/** 다른 쪽과 견줄 때 쓰는 것만 HTML 에서 꺼낸다. */
export function readPage(route, html) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const links = new Set();
  for (const a of doc.querySelectorAll('a[href]')) {
    let url;
    try { url = new URL(a.getAttribute('href'), SITE_ORIGIN + route); } catch { continue; }
    if (url.origin === SITE_ORIGIN) links.add(normalizePath(url.pathname));
  }
  const page = {
    route,
    title: text(doc.title),
    description: text(doc.querySelector('meta[name="description"]')?.getAttribute('content')),
    headings: doc.querySelectorAll('h1').length,
    links,
  };
  dom.window.close();
  return page;
}

/**
 * 공개 쪽 전부를 서로 견준다. `closed` = 색인하지 않는 주소(그리로 가는 링크는 정상이다).
 * `routes` = 있어야 할 주소. 열리지 않은 쪽 하나 때문에 그리로 가는 링크까지 모두 걸리지 않게 한다.
 */
export function checkPageSet(pages, closed = [], routes = pages.map((page) => page.route)) {
  const problems = [];
  const add = (route, reason) => problems.push({ route, reason });
  const known = new Set(routes);
  const isClosed = (path) => closed.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

  for (const [field, name] of [['title', '제목'], ['description', '설명']]) {
    const seen = new Map();
    for (const page of pages) {
      const value = page[field].toLowerCase();
      if (!value) add(page.route, `${name}이 비어 있다`);
      else if (seen.has(value)) add(page.route, `${name}이 ${seen.get(value)} 와 같다: "${page[field].slice(0, 60)}"`);
      else seen.set(value, page.route);
    }
  }
  for (const page of pages) {
    if (page.headings !== 1) add(page.route, `큰 제목(h1)이 ${page.headings}개다`);
    if (page.route !== '/' && !pages.some((other) => other !== page && other.links.has(page.route))) {
      add(page.route, '다른 공개 쪽에서 오는 링크가 하나도 없다');
    }
    for (const link of page.links) {
      if (!known.has(link) && !isClosed(link)) add(page.route, `없는 주소로 가는 링크: ${link}`);
    }
  }
  return problems;
}

/** robots.txt 가 구글에게 이 주소를 막는가. 모두(*)와 Googlebot 묶음을 보고, 더 긴 규칙이 이긴다. */
export function robotsTxtBlocks(robotsTxt, route) {
  const groups = [];
  let agents = null;
  for (const raw of String(robotsTxt).split(/\r?\n/)) {
    const [, key, value] = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(raw) || [];
    if (!key) continue;
    if (/^user-agent$/i.test(key)) {
      if (!agents || agents.rules.length) groups.push(agents = { names: [], rules: [] });
      agents.names.push(value.toLowerCase());
    } else if (agents && /^(dis)?allow$/i.test(key) && value) {
      agents.rules.push({ allow: /^allow$/i.test(key), value });
    }
  }
  const pick = (name) => groups.filter((group) => group.names.includes(name));
  const mine = pick('googlebot').length ? pick('googlebot') : pick('*');
  let best = { allow: true, value: '' };
  for (const rule of mine.flatMap((group) => group.rules)) {
    const pattern = new RegExp(`^${rule.value.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`);
    if (!pattern.test(route)) continue;
    if (rule.value.length > best.value.length || (rule.value.length === best.value.length && rule.allow)) best = rule;
  }
  return !best.allow;
}

/** vercel.json 이 noindex 헤더를 붙이는 주소. src/lib/seoRoutes.ts 의 NOINDEX_ROUTES 와 같은지는 단위 시험이 본다. */
export function closedRoutes(vercel) {
  return vercel.headers
    .filter((entry) => entry.headers.some((h) => /^x-robots-tag$/i.test(h.key) && /noindex/.test(h.value)))
    .flatMap((entry) => (/^\/\(([a-z0-9|-]+)\)\(\/\.\*\)\?$/.exec(entry.source)?.[1] || '').split('|'))
    .filter(Boolean)
    .map((name) => `/${name}`);
}

/** 같은 화면 코드를 쓰는 주소끼리 묶어 하나씩만. /tours/busan-day-tour 와 /tours/dmz-paju-tour 는 한 묶음이다. */
export function onePerKind(routes) {
  const kinds = new Map();
  for (const route of routes) {
    const [, first, second] = route.split('/');
    const kind = second ? `/${first}/*` : route;
    if (!kinds.has(kind)) kinds.set(kind, route);
  }
  return [...kinds.values()];
}

/** 파일을 못 받은 뒤의 화면이 처음 받은 글과 견주어 멀쩡한가. */
export function compareAfterLoss(before, after) {
  const reasons = [];
  if (/noindex|nofollow|none/i.test(after.robots)) reasons.push(`robots 가 "${after.robots}" 로 바뀐다`);
  if (after.canonical !== before.canonical) reasons.push(`대표 주소가 ${after.canonical || '(없음)'} 로 바뀐다`);
  if (after.title !== before.title) reasons.push(`제목이 "${after.title}" 로 바뀐다`);
  if (after.heading !== before.heading) reasons.push(`큰 제목이 "${after.heading || '(없음)'}" 로 바뀐다`);
  if (after.length < before.length * 0.7) reasons.push(`본문이 ${before.length}자에서 ${after.length}자로 준다`);
  return reasons;
}
