/**
 * 색인 확인(scripts/ci/seo-check.mjs)이 정말 거르는가 (2026-12-28).
 * 규칙마다 멀쩡한 쪽과 하나만 망가뜨린 쪽을 짝으로 본다. 화면을 여는 부분은 필수 검사 bundle-size 가 진짜 빌드로 돌린다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — .mjs 스크립트 lib (스크립트 전용, 타입 선언 없음)
import { checkPageSet, closedRoutes, compareAfterLoss, onePerKind, readPage, robotsTxtBlocks } from '../../scripts/ci/seo-rules.mjs';
import { INDEXABLE_ROUTES, NOINDEX_ROUTES } from '../../src/lib/seoRoutes';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const html = (title: string, description: string, body: string) =>
  `<html><head><title>${title}</title><meta name="description" content="${description}"></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const site = (over: Record<string, string> = {}) => Object.entries({
  '/': html('Home', 'About home', '<a href="/tours">Tours</a><a href="/mypage">My page</a>'),
  '/tours': html('Tours', 'About tours', '<a href="/">Home</a><a href="/tours/busan?from=list#top">Busan</a>'),
  '/tours/busan': html('Busan', 'About Busan', '<a href="https://cocotripkr.com/tours/">Tours</a><a href="https://wa.me/1">Ask</a>'),
  ...over,
}).map(([route, source]) => readPage(route, source));
const reasons = (over: Record<string, string>) => checkPageSet(site(over), ['/mypage'])
  .map((problem: { route: string; reason: string }) => `${problem.route}: ${problem.reason}`);

describe('쪽을 모두 놓고 견주기', () => {
  it('멀쩡한 사이트에서는 아무것도 걸리지 않는다', () => {
    expect(reasons({})).toEqual([]);
  });

  it('겹치는 제목과 설명, 빈 설명', () => {
    expect(reasons({ '/tours/busan': html('tours', 'About Busan', '') })).toEqual(['/tours/busan: 제목이 /tours 와 같다: "tours"']);
    expect(reasons({ '/tours/busan': html('Busan', 'About  tours', '') })).toEqual(['/tours/busan: 설명이 /tours 와 같다: "About tours"']);
    expect(reasons({ '/tours/busan': html('Busan', '', '') })).toEqual(['/tours/busan: 설명이 비어 있다']);
  });

  it('들어오는 링크가 없는 쪽. 자기 자신으로 가는 링크는 세지 않는다', () => {
    const own = html('Busan', 'About Busan', '<a href="/tours/busan">Busan</a>');
    expect(reasons({ '/tours': html('Tours', 'About tours', '<a href="/">Home</a>'), '/tours/busan': own }))
      .toEqual(['/tours/busan: 다른 공개 쪽에서 오는 링크가 하나도 없다']);
  });

  it('없는 주소로 가는 링크. 닫아 둔 주소로 가는 링크는 정상이다', () => {
    expect(reasons({ '/tours/busan': html('Busan', 'About Busan', '<a href="/tours/jeju">Jeju</a><a href="/mypage/x">Me</a>') }))
      .toEqual(['/tours/busan: 없는 주소로 가는 링크: /tours/jeju']);
  });

  it('큰 제목은 하나', () => {
    expect(reasons({ '/tours/busan': html('Busan', 'About Busan', '<h1>Again</h1>') })).toEqual(['/tours/busan: 큰 제목(h1)이 2개다']);
  });
});

describe('코드 파일을 못 받은 뒤의 화면', () => {
  const before = { title: 'Busan | CocoTrip', heading: 'Busan', length: 5000, robots: 'index, follow', canonical: 'https://cocotripkr.com/region/busan' };

  it('그대로이거나 조금 달라진 화면은 통과한다', () => {
    expect(compareAfterLoss(before, before)).toEqual([]);
    expect(compareAfterLoss(before, { ...before, length: 4600 })).toEqual([]);
  });

  it('2026-12-28 에 찾은 고장: 어느 주소에서나 같은 오류 화면, 글 쪽의 noindex', () => {
    expect(compareAfterLoss(before, { ...before, heading: '', length: 0 })).toHaveLength(2);
    expect(compareAfterLoss(before, { ...before, robots: 'noindex, nofollow' })).toHaveLength(1);
    expect(compareAfterLoss(before, { ...before, canonical: 'https://cocotripkr.com/' })).toHaveLength(1);
    expect(compareAfterLoss(before, { ...before, title: 'CocoTrip' })).toHaveLength(1);
  });
});

describe('robots.txt', () => {
  it('지금 파일은 공개 쪽을 하나도 막지 않는다', () => {
    expect(INDEXABLE_ROUTES.filter((route) => robotsTxtBlocks(read('public/robots.txt'), route))).toEqual([]);
    expect(robotsTxtBlocks(read('public/robots.txt'), '/admin/keys')).toBe(true);
  });

  it('막는 줄, 더 긴 허용, Googlebot 묶음', () => {
    expect(robotsTxtBlocks('User-agent: *\nDisallow: /guide', '/guide/a')).toBe(true);
    expect(robotsTxtBlocks('User-agent: *\nDisallow: /\nAllow: /guide', '/guide/a')).toBe(false);
    expect(robotsTxtBlocks('User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /*tours', '/en/tours')).toBe(true);
    expect(robotsTxtBlocks('User-agent: *\nDisallow:', '/')).toBe(false);
  });
});

describe('목록은 사이트에서 온다', () => {
  it('닫아 둔 주소 = seoRoutes.ts 의 NOINDEX_ROUTES', () => {
    expect(closedRoutes(JSON.parse(read('vercel.json'))).sort()).toEqual([...NOINDEX_ROUTES].sort());
  });

  it('종류마다 하나씩', () => {
    expect(onePerKind(['/', '/tours', '/tours/a', '/tours/b', '/region/a', '/about'])).toEqual(['/', '/tours', '/tours/a', '/region/a', '/about']);
  });

  // 새 화면을 만들고 어느 쪽에도 안 적으면 조용히 noindex 가 된다. 색인할지 닫을지 정하게 한다.
  it('App.tsx 의 모든 주소가 색인 목록이나 닫아 둔 목록에 있다', () => {
    const app = read('src/App.tsx');
    const routes = [...app.matchAll(/<Route\s+path="([^"]+)"\s+element=\{\s*(<Navigate)?/g)];
    expect(routes.length).toBeGreaterThan(40);
    const undecided = routes.filter(([, route, redirect]) => {
      if (redirect || route === '*') return false;
      if (NOINDEX_ROUTES.some((closed) => route === closed || route.startsWith(`${closed}/`))) return false;
      const pattern = new RegExp(`^${route.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
      return !INDEXABLE_ROUTES.some((open) => pattern.test(open));
    }).map(([, route]) => route);
    expect(undecided).toEqual([]);
  });
});

describe('곁의 것 하나가 없다고 쪽이 사라지지 않는다', () => {
  it('App.tsx 가 나중에 받는 곁의 것(쿠키 안내, 채팅 등)은 모두 extra() 를 지난다', () => {
    const bare = [...read('src/App.tsx').matchAll(/= lazy\(\(\) => import\('(@\/components\/[^']+)'\)/g)].map((m) => m[1]);
    expect(bare).toEqual([]);
  });
});

describe('어디서 도는가', () => {
  it('합치기 전: 필수 검사 bundle-size 안에서 돌고, 실패를 덮지 않는다', () => {
    const yml = read('.github/workflows/pr-bundle-size.yml');
    expect(yml).toMatch(/^ {2}bundle-size:$/m);
    expect(yml).toContain('smoke-site.sh static "$RUNNER_TEMP/static"');
    expect(yml).toContain('run: node scripts/ci/seo-check.mjs dist "$RUNNER_TEMP/static"');
    expect(yml).not.toContain('continue-on-error');
  });

  it('올린 뒤: 운영 배포가 끝나면 진짜 사이트를 보고, 알리기만 하고 되돌리지 않는다', () => {
    const yml = read('.github/workflows/seo-after-deploy.yml');
    expect(yml).toContain('deployment_status:');
    expect(yml).toContain("github.event.deployment.environment == 'Production'");
    expect(yml).toContain('seo-check.mjs live https://cocotripkr.com');
    expect(yml).toContain('api.telegram.org');
    expect(yml).not.toMatch(/continue-on-error|vercel (rollback|promote)|git (push|revert)/);
  });
});
