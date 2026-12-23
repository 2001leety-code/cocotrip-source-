/**
 * PWA 바로가기 2종 + 실행 스플래시 — 자산 + 인라인 스플래시(index.html) 배선/안전 소스가드.
 *
 * 코코트립 바로가기(꽃 로고, /) / 무드 바로가기(아이콘 C×M, /mood).
 * 설치 PWA(standalone) 실행 시 OS 스플래시와 동일한 아이콘+태그라인을 인라인으로 즉시 그려
 * 매끄럽게 이어받고, 앱 준비될 때까지 유지(검정 갭 방지) 후 페이드. 일반 웹 방문 땐 안 뜸.
 * (2026-06-14 회귀 수정: React AppSplash 늦은 마운트 → 인라인으로 교체.)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const r = (p: string) => resolve(process.cwd(), p);

describe('PWA 자산 존재', () => {
  it('아이콘 2종(코코트립·무드) + 무드 매니페스트', () => {
    for (const f of [
      'public/icons/icon-192.png',
      'public/icons/icon-512.png',
      'public/icons/app-icon-180.png',
      'public/icons/app-icon-192.png',
      'public/icons/app-icon-512.png',
      'public/icons/app-icon-maskable-192.png',
      'public/icons/app-icon-maskable-512.png',
      'public/icons/mood-192.png',
      'public/icons/mood-512.png',
      'public/manifest-mood.webmanifest',
    ]) {
      expect(existsSync(r(f)), `${f} 존재`).toBe(true);
      expect(statSync(r(f)).size, `${f} 비어있지 않음`).toBeGreaterThan(100);
    }
  });

  it('무드 매니페스트 = MOOD 아이콘 + start_url /mood', () => {
    const m = JSON.parse(readFileSync(r('public/manifest-mood.webmanifest'), 'utf8'));
    expect(m.start_url).toBe('/mood');
    expect(m.scope).toBe('/mood');
    expect(JSON.stringify(m.icons)).toContain('/icons/mood-512.png');
  });
});

describe('매끄러운 브랜드 스플래시 복원 (2026-06-14 운영자 선택)', () => {
  // 운영자 선택: "매끄러운 브랜드 스플래시". OS 아이콘 스플래시와 배경색을 이어받아(깜빡임 0)
  // 워드마크(로고)+태그라인으로 전환 → "아이콘 2개" 회귀(#951/#953) 방지. standalone 전용.
  const html = readFileSync(r('index.html'), 'utf8');
  const vite = readFileSync(r('vite.config.ts'), 'utf8');
  it('index.html 에 인라인 스플래시 오버레이(#app-splash) + __appReady 배선', () => {
    expect(html).toContain('id="app-splash"');
    expect(html).toContain('window.__appReady');
  });
  it('배경색 = manifest background_color 동일 (seamless): cocotrip #f8f3e9 / mood #0a0412', () => {
    expect(vite).toContain("background_color: '#f8f3e9'");
    expect(html).toMatch(/#app-splash \.fx-bg\{[^}]*background:#f8f3e9\}/);
    expect(html).toContain('html.splash-cocotrip{background:#f8f3e9}');
    const mood = JSON.parse(readFileSync(r('public/manifest-mood.webmanifest'), 'utf8'));
    expect(html).toContain(`#app-splash.mood{background:${mood.background_color}`);
  });

  it('꽃 그림 4장 — 파일이 있고 가볍고 오프라인 목록(includeAssets)에 있다', () => {
    let total = 0;
    for (const name of ['outline', 'petals', 'scroll', 'core']) {
      const file = `images/pwa-intro/flower-${name}.webp`;
      expect(existsSync(r(`public/${file}`)), file).toBe(true);
      total += statSync(r(`public/${file}`)).size;
      expect(vite).toContain(`'${file}'`);
      expect(html).toContain(`'${name}'`);
    }
    expect(total).toBeLessThan(80_000);
  });

  it('첫 비트 = manifest 아이콘 (OS 네이티브 스플래시→오프닝 연속감, 이중 부팅감 제거)', () => {
    // 같은 아이콘이 같은 자리에서 이어지는 연속 장면 (2026-07-03 handoff).
    // 새 꽃 로고 아이콘(2026-12-23). 사이트 머리글·알림이 쓰는 icon-*.png 는 별개라 그대로다.
    expect(html).toContain('intro-icon');
    expect(html).toContain('/icons/app-icon-512.png');
    expect(vite).toContain("'/icons/app-icon-512.png'");
    expect(vite).toContain("'/icons/app-icon-maskable-512.png'");
    expect(html).toContain('rel="apple-touch-icon" href="/icons/app-icon-180.png"');
  });

  it('MOOD 는 사진만 (2026-07-04 운영자 요청) — webp 우선 + png 폴백, 1.2~2.2초', () => {
    expect(html).toContain('/images/pwa-intro/mood-collab-intro');
    expect(html).toContain('#app-splash.mood>:not(.intro-frame)');
    expect(html).toContain("base + '.png\")'");
    expect(html).toMatch(/MIN = mood \|\| calm \? 1200 : 3000, MAX = mood \? 2200 : MIN \+ WAIT/);
  });

  it('움직임 줄이기 설정이면 움직임을 끈다', () => {
    expect(html).toMatch(/prefers-reduced-motion:reduce\)\{#app-splash\.run \*\{animation:none!important\}/);
  });
  it('standalone(설치 앱) 전용 — 일반 웹 탭에선 안 뜸', () => {
    expect(html).toContain("display-mode: standalone");
  });
});

describe('오프닝 스크립트 동작 (index.html 의 실제 스크립트를 실행)', () => {
  const html = readFileSync(r('index.html'), 'utf8');

  function boot(url: string, opts: { standalone?: boolean; image?: 'ok' | 'fail' | 'never'; imageMs?: number } = {}) {
    vi.useFakeTimers();
    const requested: string[] = [];
    const dom = new JSDOM(html.replace(/<script type="module"[\s\S]*?<\/script>/g, ''), {
      url: `https://example.test${url}`,
      runScripts: 'dangerously',
      beforeParse(window) {
        window.matchMedia = ((q: string) => ({ matches: q.includes('standalone') && !!opts.standalone })) as never;
        window.setTimeout = setTimeout as never;
        window.Date = Date as never;
        window.Image = class {
          onload?: () => void;
          onerror?: () => void;
          set src(value: string) {
            requested.push(value);
            if (opts.image === 'fail') setTimeout(() => this.onerror?.(), 50);
            else if (opts.image !== 'never') setTimeout(() => this.onload?.(), opts.imageMs || 50);
          }
        } as never;
      },
    });
    const el = () => dom.window.document.getElementById('app-splash');
    const ready = () => (dom.window as unknown as { __appReady?: () => void }).__appReady?.();
    return { dom, el, ready, requested };
  }
  afterEach(() => vi.useRealTimers());

  it('일반 웹 탭: 안 보이고 그림도 안 받는다', () => {
    const { dom, el, requested } = boot('/');
    vi.advanceTimersByTime(5000);
    expect(el()!.style.display).toBe('');
    expect(requested).toEqual([]);
    expect(dom.window.document.getElementById('splash-bar')).toBeNull();
    expect((dom.window as unknown as { __appReady?: unknown }).__appReady).toBeUndefined();
  });

  it('설치 앱: 앱이 준비돼 있으면 시작 3.0초 뒤 열리고 3.5초에 치워진다', () => {
    const { dom, el, ready } = boot('/', { standalone: true });
    ready();
    vi.advanceTimersByTime(50);
    expect(el()!.classList.contains('run')).toBe(true);
    vi.advanceTimersByTime(2990);
    expect(el()!.classList.contains('go')).toBe(false);
    vi.advanceTimersByTime(20);
    expect(el()!.classList.contains('go')).toBe(true);
    expect(dom.window.document.documentElement.classList.contains('splash-cocotrip')).toBe(false);
    expect(dom.window.document.getElementById('splash-bar')).toBeNull();
    expect(dom.window.document.querySelector('meta[name="theme-color"]')!.hasAttribute('media')).toBe(false);
    vi.advanceTimersByTime(500);
    expect(el()).toBeNull();
  });

  it.each([50, 590])('앱 신호가 없어도, 그림이 %i ms 에 와도, 뜬 지 3.6초에는 걷힌다', (imageMs) => {
    const { el } = boot('/', { standalone: true, imageMs });
    vi.advanceTimersByTime(3590);
    expect(el()!.classList.contains('go')).toBe(false);
    vi.advanceTimersByTime(10);
    expect(el()!.classList.contains('go')).toBe(true);
  });

  it('그림을 붙이다 오류가 나면 바로 치워 화면을 가리지 않는다', () => {
    const { dom, el } = boot('/', { standalone: true });
    dom.window.document.getElementById('fx-outline')!.remove();
    vi.advanceTimersByTime(50);
    expect(el()).toBeNull();
    expect(dom.window.document.getElementById('splash-bar')).toBeNull();
    expect(dom.window.document.documentElement.classList.contains('splash-cocotrip')).toBe(false);
  });

  it.each(['/admin/ai-center', '/admin/preview-ai-center', '/admin'])('Control 앱(%s)에는 손님용 오프닝이 안 나온다', (path) => {
    const { dom, el, requested } = boot(path, { standalone: true });
    vi.advanceTimersByTime(5000);
    expect(el()!.style.display).toBe('');
    expect(requested).toEqual([]);
    expect(dom.window.document.getElementById('splash-bar')).toBeNull();
  });

  it('미리보기는 ?intro=1 과 ?intro=mood 만', () => {
    expect(boot('/?intro=0').el()!.style.display).toBe('');
    expect(boot('/?intro=1').el()!.style.display).toBe('block');
    expect(boot('/?intro=mood').el()!.className).toBe('mood');
  });

  it('오프닝 중 누르기는 뒤 화면에 닿지 않고, 걷히기 시작하면 풀린다', () => {
    const base = html.match(/#app-splash\{[^}]*\}/)![0];
    expect(base).not.toContain('pointer-events');
    expect(html).toContain('#app-splash.go{pointer-events:none}');
  });

  it.each(['fail', 'never'] as const)('꽃 그림이 안 오면(%s) 아이콘만 보이다 짧게 끝난다', (image) => {
    const { el, ready } = boot('/', { standalone: true, image });
    ready();
    vi.advanceTimersByTime(800);
    expect(el()!.classList.contains('still')).toBe(true);
    expect(el()!.classList.contains('run')).toBe(false);
    vi.advanceTimersByTime(1200);
    expect(el()).toBeNull();
  });

  it('MOOD: 꽃 그림을 받지 않고 1.2초 사진만', () => {
    const { el, ready, requested } = boot('/mood', { standalone: true });
    ready();
    expect(el()!.className).toBe('mood');
    expect(requested.some((u) => u.includes('flower'))).toBe(false);
    vi.advanceTimersByTime(1200);
    expect(el()!.classList.contains('go')).toBe(true);
  });
});

describe('App / 진입 페이지 — 스플래시 배선', () => {
  it('App 은 ManifestSwitcher 렌더 (AppSplash 컴포넌트는 제거됨)', () => {
    const app = readFileSync(r('src/App.tsx'), 'utf8');
    expect(app).toMatch(/<ManifestSwitcher\s*\/>/);
    expect(app).not.toContain('AppSplash');
  });
  it('signalAppReady 헬퍼 존재 + __appReady 호출', () => {
    const lib = readFileSync(r('src/lib/appReady.ts'), 'utf8');
    expect(lib).toContain('__appReady');
  });
  it('홈(MobileHomeV2) + 무드 포털이 signalAppReady 호출', () => {
    expect(readFileSync(r('src/pages/MobileHomeV2.tsx'), 'utf8')).toContain('signalAppReady');
    const mood = readFileSync(r('src/pages/MoodPortal.tsx'), 'utf8');
    expect(mood).toContain('signalAppReady');
    // 2026-07-03: loading 가드 + 더블 rAF(페인트 후 신호) 패턴으로 변경 — smoothness handoff.
    expect(mood).toMatch(/if\s*\(loading\)\s*return/);
    expect(mood).toMatch(/requestAnimationFrame\([\s\S]{0,120}signalAppReady\(\)/);
  });
});

describe('PWA 업데이트 토스트 — 무드 포함 전역(운영자 요청)', () => {
  const app = readFileSync(r('src/App.tsx'), 'utf8');
  it('PWAUpdatePrompt 는 App 레벨에서 1회 렌더 (GlobalWidgets 밖 = /mood 에서도 노출)', () => {
    const occurrences = app.match(/<PWAUpdatePrompt\s*\/>/g) || [];
    expect(occurrences.length).toBe(1);
    // App 레벨(=GlobalWidgets 보다 먼저) 에 위치해야 /mood 에서도 뜸
    const promptIdx = app.indexOf('<PWAUpdatePrompt');
    const globalIdx = app.indexOf('<GlobalWidgets');
    expect(promptIdx).toBeGreaterThan(0);
    expect(promptIdx).toBeLessThan(globalIdx);
  });

  it('진입(콜드 스타트) 자동 업데이트 + 세션 중엔 토스트 (#pwa-prompt 보호 유지)', () => {
    const src = readFileSync(r('src/components/PWAUpdatePrompt.tsx'), 'utf8');
    const guard = readFileSync(r('src/lib/pwaUpdateGuard.ts'), 'utf8');
    expect(src).toContain('guard.scheduleAutomatic(updateServiceWorker)');
    expect(src).toContain('onNeedReload: guard.onNeedReload');
    expect(guard).toContain('AUTO_UPDATE_WINDOW_MS = 10_000');
    expect(guard).toContain('AUTO_UPDATE_IDLE_MS = 1_200');
    expect(guard).toContain('autoAttempted');
    expect(guard).toContain('state.reloaded');
  });

  it('웹 탭(비-standalone): 알림 UI 없음 + 콜드스타트 조용한 갱신은 허용', () => {
    // 2026-07-03 정책 변경: prompt 모드에선 탭 사용자가 새로고침해도 옛 SW가 옛 번들을
    // 계속 서빙해 배포 후 영원히 stale(운영자 /admin "불러오는 중" 멈춤 재현) →
    // 콜드스타트 조용한 자동 갱신을 탭에도 확장. 토스트 UI는 여전히 설치앱 전용(6/14 결정 유지).
    const src = readFileSync(r('src/components/PWAUpdatePrompt.tsx'), 'utf8');
    expect(src).toContain("display-mode: standalone");
    expect(src).toContain('useState(isStandalone)');
    // 탭에선 토스트 렌더 안 함 (UI는 설치앱 전용)
    expect(src).toContain('standalone={standalone}');
    expect(src).toMatch(/if\s*\(!standalone\s*\|\|/);
    // 자동 갱신 effect에는 standalone early-return이 없어야 함 (탭도 콜드스타트 갱신)
    expect(src).not.toMatch(/if\s*\(!standaloneRef\.current\)\s*return;/);
    // 대신 안전 가드는 유지 — 상호작용/입력/결제 중이면 스킵
    const hook = readFileSync(r('src/hooks/usePwaUpdateGuard.ts'), 'utf8');
    const guard = readFileSync(r('src/lib/pwaUpdateGuard.ts'), 'utf8');
    expect(hook).toContain('hasFocusedEditable(document)');
    expect(hook).toContain('isPaymentLikelyInProgress(document)');
    expect(guard).toContain('interaction !== request.interaction');
  });
});

describe('ManifestSwitcher — /mood 매니페스트 교체', () => {
  const src = readFileSync(r('src/components/ManifestSwitcher.tsx'), 'utf8');
  it('/mood 진입 시 manifest-mood 로 swap', () => {
    expect(src).toMatch(/startsWith\('\/mood'\)/);
    expect(src).toContain('/manifest-mood.webmanifest');
    expect(src).toContain('/icons/mood-192.png');
  });
});
