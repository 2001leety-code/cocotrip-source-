// @vitest-environment jsdom
/**
 * 숙소 소개 코드 — 화면 쪽은 메모리에만 들고 간다(운영자 12/9 결정 6: 기기 저장 0).
 *  - 쿠키 동의가 없거나 거부해도 코드는 남는다(계약 정보, 분석 값 아님).
 *  - 쿠키·localStorage·sessionStorage 에 아무것도 쓰지 않는다.
 *  - 같은 상황에서 UTM 귀속(getAttributionSnapshot)은 여전히 null 이다(2026-07-30 동의 설계 유지).
 *  - 이번 화면을 연 동안 마지막으로 본 올바른 값이 이기고, 뒤에 온 틀린 값은 무시한다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type StayModule = typeof import('../../src/lib/stayCode');

function storageSnapshot() {
  const dump = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).sort().map((k) => `${k}=${s.getItem(k)}`);
  return { local: dump(localStorage), session: dump(sessionStorage), cookie: document.cookie };
}

async function freshModules() {
  vi.resetModules();
  const stay: StayModule = await import('../../src/lib/stayCode');
  const consent = await import('../../src/lib/consent');
  const analytics = await import('../../src/lib/analytics');
  return { stay, consent, analytics };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('stayCode — memory only, independent of cookie consent', () => {
  it.each(['unset', 'dismissed', 'revoked'] as const)('consent %s: the code is kept, nothing is written to the device, UTM attribution stays null', async (state) => {
    const { stay, consent, analytics } = await freshModules();
    if (state !== 'unset') consent.setConsent(state);
    window.history.replaceState(null, '', '/charter?stay=GH-Test-01&utm_source=hotel&utm_medium=qr');
    const before = storageSnapshot();

    stay.captureStayCodeFromUrl();
    analytics.initUtmCapture();

    expect(stay.getStayCode()).toBe('gh-test-01');
    const after = storageSnapshot();
    expect(after).toEqual(before);
    expect(JSON.stringify(after).toLowerCase()).not.toContain('gh-test-01');
    expect(analytics.getAttributionSnapshot()).toBeNull();
  });

  it('consent accepted: ?stay= is removed from the address bar right after it is read (PostHog keeps the first URL on the device once consent is given); other query and hash stay', async () => {
    const { stay, consent, analytics } = await freshModules();
    consent.setConsent('accepted');
    window.history.replaceState({ k: 1 }, '', '/charter?stay=GH-Test-01&utm_source=hotel&utm_medium=qr#top');

    stay.captureStayCodeFromUrl();
    analytics.initUtmCapture();

    expect(stay.getStayCode()).toBe('gh-test-01');
    expect(window.location.pathname).toBe('/charter');
    expect(window.location.search).toBe('?utm_source=hotel&utm_medium=qr');
    expect(window.location.hash).toBe('#top');
    expect(window.history.state).toEqual({ k: 1 });
    expect(window.location.href.toLowerCase()).not.toContain('gh-test-01');
    expect(JSON.stringify(storageSnapshot()).toLowerCase()).not.toContain('gh-test-01');
  });

  it('an invalid ?stay= is removed too; a page without stay is left alone; an explicit search argument never rewrites the address', async () => {
    const { stay } = await freshModules();
    window.history.replaceState(null, '', '/tours?stay=%2B821012345678');
    stay.captureStayCodeFromUrl();
    expect(window.location.search).toBe('');
    expect(stay.getStayCode()).toBeNull();

    window.history.replaceState(null, '', '/tours?a=1&b=%20x');
    stay.captureStayCodeFromUrl();
    expect(window.location.search).toBe('?a=1&b=%20x');

    window.history.replaceState(null, '', '/tours?stay=other-hotel');
    stay.captureStayCodeFromUrl('?stay=gh-test-01');
    expect(stay.getStayCode()).toBe('gh-test-01');
    expect(window.location.search).toBe('?stay=other-hotel');
  });

  it('with stay present, the other pairs keep their raw encoding; an encoded name, repeated stay and an empty stay are all removed', async () => {
    const { stay } = await freshModules();
    window.history.replaceState(null, '', '/tours?b=%20x&stay=gh-test-01&c=a+b#h');
    stay.captureStayCodeFromUrl();
    expect(stay.getStayCode()).toBe('gh-test-01');
    expect(window.location.search).toBe('?b=%20x&c=a+b');
    expect(window.location.hash).toBe('#h');

    window.history.replaceState(null, '', '/tours?st%61y=enc-hotel&x=1');
    stay.captureStayCodeFromUrl();
    expect(stay.getStayCode()).toBe('enc-hotel');
    expect(window.location.search).toBe('?x=1');

    window.history.replaceState(null, '', '/tours?stay=first-hotel&a=1&stay=second-hotel');
    stay.captureStayCodeFromUrl();
    expect(stay.getStayCode()).toBe('first-hotel');
    expect(window.location.search).toBe('?a=1');

    window.history.replaceState(null, '', '/tours?stay=&a=1');
    stay.captureStayCodeFromUrl();
    expect(stay.getStayCode()).toBe('first-hotel');
    expect(window.location.search).toBe('?a=1');
  });

  it('main.tsx reads and removes ?stay= before Sentry and analytics start (Sentry wraps history at init and would log the old URL)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8');
    const capture = src.indexOf('captureStayCodeFromUrl();');
    expect(capture).toBeGreaterThan(-1);
    for (const later of ['initSentry();', 'startAnalytics();', 'createRoot(']) {
      expect(src.indexOf(later), later).toBeGreaterThan(capture);
    }
  });

  it('a later consent refusal does not clear the code (it is not an analytics value)', async () => {
    const { stay, consent } = await freshModules();
    stay.captureStayCodeFromUrl('?stay=gh-test-01');
    consent.setConsent('dismissed');
    consent.setConsent('revoked');
    expect(stay.getStayCode()).toBe('gh-test-01');
  });

  it('the last valid value wins; a later invalid or missing value never replaces it', async () => {
    const { stay } = await freshModules();
    expect(stay.getStayCode()).toBeNull();
    stay.captureStayCodeFromUrl('?stay=first-hotel');
    stay.captureStayCodeFromUrl('?stay=second-hotel');
    expect(stay.getStayCode()).toBe('second-hotel');
    stay.captureStayCodeFromUrl('?stay=a@b');
    stay.captureStayCodeFromUrl('?stay=%2B821012345678');
    stay.captureStayCodeFromUrl('?utm_source=x');
    stay.captureStayCodeFromUrl('');
    expect(stay.getStayCode()).toBe('second-hotel');
  });

  it('never throws on odd input', async () => {
    const { stay } = await freshModules();
    expect(() => stay.captureStayCodeFromUrl('?stay=%E0%A4%A')).not.toThrow();
    expect(() => stay.captureStayCodeFromUrl(undefined as unknown as string)).not.toThrow();
    expect(() => stay.captureStayCodeFromUrl(42 as unknown as string)).not.toThrow();
  });

  it('a reload (new page) starts with no code — known limit, operator decision 6', async () => {
    const first = await freshModules();
    first.stay.captureStayCodeFromUrl('?stay=gh-test-01');
    expect(first.stay.getStayCode()).toBe('gh-test-01');
    window.history.replaceState(null, '', '/charter');
    const reloaded = await freshModules();
    reloaded.stay.captureStayCodeFromUrl();
    expect(reloaded.stay.getStayCode()).toBeNull();
  });
});
