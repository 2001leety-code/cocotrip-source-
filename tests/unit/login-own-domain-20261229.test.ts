// 로그인 창에 뜨는 주소를 우리 도메인으로 (2026-12-29).
// 여기서 잠그는 것: ① /__/auth/* 는 404 화면이 아니라 Firebase 로그인 도우미로 그대로 넘어간다 ② 저장(캐시)되지 않는다
// ③ 주소 바꾸기는 운영 빌드에서, 아는 값일 때만 듣는다 ④ 서비스워커가 이 길에 끼어들지 않는다.
// 진짜 구글 화면은 여기서 볼 수 없다. 올린 뒤 운영 주소에서 눈으로 본다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELPER_HOST, OWN_HOST, liveAuthDomain } from '../../scripts/lib/auth-domain.mjs';
import { isHomeNavigation } from '../../src/lib/freshHome';

const read = (path: string) => readFileSync(path, 'utf8');
const vercel = JSON.parse(read('vercel.json')) as {
  redirects: Array<{ source: string }>;
  rewrites: Array<{ source: string; destination: string }>;
  headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
};

describe('sign-in helper on our own domain', () => {
  it('passes the helper through before the catch-all 404, without a redirect', () => {
    const at = (source: string) => vercel.rewrites.findIndex((rule) => rule.source === source);
    expect(vercel.rewrites[at('/__/auth/:file')].destination).toBe(`https://${HELPER_HOST}/__/auth/:file`);
    const catchAll = vercel.rewrites.findIndex((rule) => rule.destination === '/api/not-found');
    expect(at('/__/auth/:file')).toBeLessThan(catchAll);
    // A 302 breaks the flow (Firebase docs), so no redirect may take these paths.
    expect(vercel.redirects.some((rule) => rule.source.startsWith('/__'))).toBe(false);
  });

  it('passes nothing else of the helper host through', () => {
    const passed = vercel.rewrites.filter((rule) => rule.destination.includes(HELPER_HOST)).map((rule) => rule.source);
    expect(passed).toEqual(['/__/auth/:file']);
  });

  it('is never stored by the CDN and stays out of search', () => {
    const headers = Object.fromEntries(vercel.headers.find((rule) => rule.source === '/__/(.*)')!.headers.map((h) => [h.key, h.value]));
    expect(headers['x-vercel-enable-rewrite-caching']).toBe('0');
    expect(headers['X-Robots-Tag']).toContain('noindex');
  });

  it('changes the address only on the live build, only from the known value', () => {
    const live = { VERCEL_ENV: 'production', VITE_FIREBASE_AUTH_DOMAIN: HELPER_HOST };
    expect(liveAuthDomain(live, true)).toBe(OWN_HOST);
    expect(liveAuthDomain({ ...live, VITE_FIREBASE_AUTH_DOMAIN: `${HELPER_HOST}\r\n` }, true)).toBe(OWN_HOST);
    expect(liveAuthDomain(live, false)).toBe(HELPER_HOST);
    expect(liveAuthDomain({ ...live, VERCEL_ENV: 'preview' }, true)).toBe(HELPER_HOST);
    expect(liveAuthDomain({ VERCEL_ENV: 'production', VITE_FIREBASE_AUTH_DOMAIN: 'cocotrip-preview-2026.firebaseapp.com' }, true)).toBe('cocotrip-preview-2026.firebaseapp.com');
    expect(liveAuthDomain({ VERCEL_ENV: 'production' }, true)).toBeUndefined();
  });

  it('is wired into the build before the config is read', () => {
    const config = read('vite.config.ts');
    const wired = config.indexOf('process.env.VITE_FIREBASE_AUTH_DOMAIN = AUTH_DOMAIN');
    expect(wired).toBeGreaterThan(-1);
    expect(wired).toBeLessThan(config.indexOf('export default defineConfig('));
  });

  it('keeps the switch in a file whose change makes Vercel build the live site', () => {
    expect(read('vite.config.ts')).toMatch(/const USE_OWN_HOST = (true|false);/);
    expect(read('scripts/lib/auth-domain.mjs')).not.toMatch(/const USE_OWN_HOST/);
    // --classify: exit 0 = nothing to build, exit 1 = build. A switch in scripts/ would never reach the site.
    const builds = (file: string) => {
      try {
        execFileSync('bash', ['scripts/vercel-ignore.sh', '--classify'], { input: `${file}\n`, stdio: ['pipe', 'ignore', 'ignore'] });
        return false;
      } catch {
        return true;
      }
    };
    expect(builds('vite.config.ts')).toBe(true);
    expect(builds('scripts/lib/auth-domain.mjs')).toBe(false);
  });

  it('is left alone by the service worker', () => {
    const helper = new URL(`https://${OWN_HOST}/__/auth/handler?code=x`);
    expect(isHomeNavigation({ mode: 'navigate' }, helper)).toBe(false);
    // The only other page answers come from the build's own file list, and the build has no "__" folder.
    expect(read('src/sw.ts')).not.toMatch(/NavigationRoute|setDefaultHandler\(/);
  });
});
