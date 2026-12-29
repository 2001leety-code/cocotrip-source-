import path from "path"
import fs from "node:fs"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"
import prerender from "@prerenderer/rollup-plugin"
// 프리렌더 대상 = 색인 대상. 목록을 여기에 복사해 두지 않는다 — sitemap·robots 메타와
// 어긋나 `/charter` 가 3년치 낡은 "로그인벽" 전제로 빠져 있던 것이 그 사고였다.
// 단일 원천: src/lib/seoRoutes.ts (잠금 테스트가 sitemap 과 일치를 강제).
import { INDEXABLE_ROUTES } from "./src/lib/seoRoutes"
// 프리렌더 산출물 감사. 배포는 `npm run build` 를 PRERENDER=1 로 돌리므로 게이트는
// 반드시 빌드 수명주기 안에 있어야 한다 — 별도 npm 스크립트에만 걸면 배포 경로가
// 감사를 지나가지 않는다(2026-08-23 검토 지적). 이유는 그 파일 상단에 적혀 있다.
import { prerenderAuditPlugin } from "./scripts/audit-prerender-artifacts.mjs"
import { injectBuildIdentifierIntoHtml, resolveBuildIdentifier } from "./src/lib/buildIdentity"
import { devApiProxyBypass } from "./scripts/lib/dev-api-proxy-bypass.mjs"
import { stripPrerenderOnlyTags, stampHeroMarks, stampPrerenderRoute } from "./scripts/lib/prerender-strip.mjs"
import { criticalCssPlugin } from "./scripts/lib/critical-css.mjs"
import { liveAuthDomain } from "./scripts/lib/auth-domain.mjs"

// The Vercel preview of the design branch is built with the new look on, static pages included, so it can
// be tried on a phone without ?homeV3=1. No other branch matches. Goes when the switch is turned on.
if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'feat/home-v3-design') process.env.VITE_FEATURE_HOME_V3 = 'true';

// Whose name Google's sign-in window shows. Only the live build can move to our own domain, see the file above.
const USE_OWN_HOST = true;
const AUTH_DOMAIN = liveAuthDomain(process.env, USE_OWN_HOST);
if (AUTH_DOMAIN) process.env.VITE_FIREBASE_AUTH_DOMAIN = AUTH_DOMAIN;

// PRERENDER=1 빌드에서만 사용.
const PRERENDER_ROUTES = [...INDEXABLE_ROUTES];
const BUILD_IDENTIFIER = resolveBuildIdentifier(process.env);

// Vercel 빌드 시 @sparticuz/chromium 경로 resolve (PRERENDER=1 한정). 로컬은 PUPPETEER_EXECUTABLE_PATH env.
// 이걸로 운영자는 Vercel env PRERENDER=1 만 켜면 활성화(executablePath 수동 불필요).
let PRERENDER_EXEC_PATH = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;
let PRERENDER_LAUNCH_ARGS = ['--no-sandbox', '--disable-setuid-sandbox'];
if (process.env.PRERENDER === '1' && !PRERENDER_EXEC_PATH && process.env.VERCEL) {
  const chromium = (await import('@sparticuz/chromium')).default;
  PRERENDER_EXEC_PATH = await chromium.executablePath();
  PRERENDER_LAUNCH_ARGS = chromium.args;
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  // 프리렌더 준비 판정(src/lib/prerenderReady.mjs)을 켜는 스위치. 일반 prod 번들에서는
  // false 로 접혀 그 코드가 통째로 tree-shake 된다 — 손님 브라우저는 폴링하지 않는다.
  define: {
    __PRERENDER_BUILD__: JSON.stringify(process.env.PRERENDER === '1'),
    __COCOTRIP_BUILD__: JSON.stringify(BUILD_IDENTIFIER),
  },
  // DEV-only: /api 를 prod 로 프록시 — 로그인 뒤 화면(MOOD 포털 등)을 dev 에서 실데이터로
  // 검증하기 위한 하네스 (verify-web). same-origin 이라 CORS 무관. prod 빌드에 영향 없음.
  server: {
    proxy: {
      '/api': {
        target: 'https://cocotripkr.com',
        changeOrigin: true,
        // src/ 가 api/_shared/*.js 를 직접 import 하면 dev 모듈 URL 이 /api/_shared/... 가 되어
        // 프록시에 잡혀 prod 로 새어 나간다(2026-10-10 실측, 404). 소스 모듈은 Vite 가 직접 서빙.
        // Coupon recovery must never escape a local UI test through this production proxy.
        bypass: devApiProxyBypass,
      },
    },
  },
  plugins: [
    {
      name: 'cocotrip-build-identity',
      transformIndexHtml(html) {
        return injectBuildIdentifierIntoHtml(html, BUILD_IDENTIFIER);
      },
    },
    react(),
    {
      name: 'owner-notification-dev-harness',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/dev/owner-notifications', async (req, res, next) => {
          if (req.method !== 'GET' || (req.url || '/').split('?')[0] !== '/') return next();
          try {
            const html = await server.transformIndexHtml('/dev/owner-notifications', `<!doctype html>
<html lang="ko" class="dark"><head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>오너 알림 설정 DEV 검증</title>
</head><body><div id="root"></div>
  <script type="module" src="/src/owner-notification-harness-main.tsx"></script>
</body></html>`);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(html);
          } catch (error) { next(error as Error); }
        });
      },
    },
    // 문의 응답 UI는 Firebase/로그인 환경변수 없이도 실물 검증할 수 있어야 한다.
    // dev 서버에서만 별도 entry를 제공하므로 운영 빌드·라우트·서비스워커에는 들어가지 않는다.
    {
      name: 'inquiry-response-dev-harness',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/dev/inquiry-response', async (req, res, next) => {
          if (req.method !== 'GET' || (req.url || '/').split('?')[0] !== '/') return next();
          try {
            const html = await server.transformIndexHtml('/dev/inquiry-response', `<!doctype html>
<html lang="ko" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>문의 AI 응답 패널 DEV 검증</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/inquiry-response-harness-main.tsx"></script>
  </body>
</html>`);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(html);
          } catch (error) {
            next(error as Error);
          }
        });
      },
    },
    // DEV-only (로컬 플랜 하네스): scripts/plan-local/outputs/plan-<scenario>.json 을
    //   /local-plans/<scenario>.json 으로 서빙 → PlanDetailPage ?localPlan=<scenario> 가 fetch 해 렌더.
    //   apply:'serve' = dev 서버 전용 (prod 빌드/번들 무관). `npm run plan:test -- <scenario>` 후 사용.
    {
      name: 'local-plan-server',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/local-plans', (req, res, next) => {
          let name = (req.url || '').slice(1).split('?')[0];
          if (name.endsWith('.json')) name = name.slice(0, -5);
          if (!/^[a-z0-9-]+$/i.test(name)) return next();
          const file = path.resolve(__dirname, 'scripts/plan-local/outputs', `plan-${name}.json`);
          if (!fs.existsSync(file)) return next();
          res.setHeader('Content-Type', 'application/json');
          res.end(fs.readFileSync(file));
        });
      },
    },
    // PWA — 홈 화면에 추가 + 오프라인 캐싱 + 자동 업데이트.
    // 기존 public/sw.js + index.html 수동 등록 코드 대체.
    VitePWA({
      // #pwa-prompt (2026-06-05): autoUpdate→prompt — 배포-중-세션 강제 리로드 방지.
      // autoUpdate 는 새 SW 를 즉시 활성화(skipWaiting)하며 옛 청크를 cleanup → 위저드 작성 중
      // 다음 스텝 청크가 stale → 강제 리로드 + 복구모달(운영자 #4 신고). prompt = 새 SW 대기 +
      // PWAUpdatePrompt 토스트로 사용자가 직접 [새로고침] 선택 (/my-plans 는 즉시 강제 최신 유지).
      registerType: 'prompt',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      // Protected Preview serves the manifest only with the same-origin bypass cookie.
      useCredentials: true,
      includeAssets: [
        'favicon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'images/pwa-intro/mood-collab-intro.webp',
        'images/pwa-intro/flower-outline.webp',
        'images/pwa-intro/flower-petals.webp',
        'images/pwa-intro/flower-scroll.webp',
        'images/pwa-intro/flower-core.webp',
        'images/pwa-intro/mood-collab-intro.png',
      ],
      // 기존 public/manifest.json 의 내용을 그대로 옮김. Vite가 빌드 시 자동 생성.
      manifest: {
        // id 명시 (2026-07-05): MOOD(/mood) PWA 와 별개 앱 구분용. id 없으면 크롬이
        // 같은 origin 의 설치된 앱과 동일시해 MOOD 설치 시 "이미 설치됨"으로 거부.
        // "/" = 기존 설치본의 computed id(start_url) 와 동일 → 기존 설치 identity 불변.
        id: '/',
        name: 'CocoTrip',
        short_name: 'CocoTrip',
        description: 'Korea itineraries built from real local routes and private charter vehicles.',
        start_url: '/',
        display: 'standalone',
        background_color: '#f8f3e9',
        // 설치한 앱의 아래쪽 폰 단추 줄은 이 색으로 칠해진다. index.html 의 theme-color 와 같은 값.
        theme_color: '#2b2a28',
        orientation: 'portrait',
        scope: '/',
        icons: [
          { src: '/icons/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          // 안드로이드가 둥글게 잘라도 꽃잎이 안 잘리게 가운데 80% 안에 넣은 판
          { src: '/icons/app-icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/app-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        categories: ['travel', 'tourism'],
        lang: 'en',
        dir: 'ltr',
      },
      injectManifest: {
        // src/sw.ts 가 self.__WB_MANIFEST 로 받을 precache 대상.
        // 큰 이미지(.webp/.jpg/.png 본문)는 precache 제외, runtime caching으로 처리.
        globPatterns: ['**/*.{js,css,html,ico,svg}', 'icons/*.png', 'favicon.png'],
        globIgnores: [
          '**/og-image-original-backup.png',  // 20MB 백업 파일 — 절대 precache 금지
          // 2026-07-25: AdobeStock_*.webp 8장은 참조 0 으로 삭제됨 → 제외 규칙도 함께 제거.
          //   (규칙만 남으면 "이 자산 쓰는 중" 이라는 착시가 생긴다)
          '**/Type1_*.jpg',
          '**/hero-*.webp',
          '**/[가-힣]*.webp',
          // 2026-07-28: PDF 라이브러리(751KB)는 이미 동적 import 라 자체 async chunk 다.
          //   그런데 precache 목록에는 들어가 있어 **PDF 를 한 번도 안 쓰는 손님까지**
          //   설치 시 751KB 를 받았다(전체 precache 5.56MB 중 13%).
          //   PDF 다운로드는 어차피 네트워크가 필요하므로(서버 PDF 우선) 오프라인 대상이 아니다.
          //   → precache 제외. 필요할 때 네트워크에서 받아 runtime 캐시에 남는다.
          '**/control-lib-*.js', // 관리자 화면에서만 쓴다. 손님 폰에 미리 받지 않는다.
          '**/html2pdf-*.js',
          // 2026-12-10: 지도 엔진 maplibre(압축 전 약 1.1MB + CSS)도 같은 까닭으로 precache 제외.
          //   지도 상자가 화면 가까이 올 때만 dynamic import 하고, 지도 조각은 어차피 네트워크가 필요하다.
          '**/maplibre-*.{js,css}',
          // 2026-08-05: public/brand/* 는 외부 디렉토리 제출용 프레스킷이다.
          //   앱은 이 파일들을 한 번도 참조하지 않는데 globPatterns 의 '**/*.svg' 가
          //   4개(32KB)를 precache 로 끌고 들어갔다 — 전 손님이 설치 때 받는 죽은 무게.
          //   외부에서 URL 로 가져가는 자산이라 오프라인 대상이 아니다.
          'brand/**',
          // Control·배차 앱 아이콘은 설치할 때만 쓴다. 손님 폰에 미리 받지 않는다.
          'icons/control-*.png',
          'icons/driver-*.png',
          // 2026-11-24: 하위 폴더 HTML(굽기 라우트 planner/index.html 등 46개 + 디자인 시안 1개)은 서비스워커가 내주지 않는다.
          //   precacheAndRoute 는 '/' 만 '/index.html' 과 짝짓는다. '/planner' 는 짝이 없어 늘 망으로 간다
          //   (끝에 / 를 붙인 '/planner/' 만 맞는데 정식 주소가 아니다).
          //   그런데 전 손님이 설치 때 다 받았다: 압축 전 약 4.6MB, #1525(첫 화면 스타일) 뒤 +1.5MB.
          //   맨 위 index.html(홈·설치 앱 시작 주소 '/')은 남긴다 — '*' 가 폴더 하나를 요구해서 안 걸린다.
          '*/**/*.html',
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // P235 참고: cleanupOutdatedCaches 는 injectManifest 모드에서
        // vite.config 에 넣을 수 없음 — workbox-build 스키마 미지원.
        // 대신 src/sw.ts activate handler 에서 cleanupOutdatedCaches() 직접 호출.
      },
      devOptions: {
        enabled: false, // dev 모드에서 SW 비활성 (HMR 충돌 방지)
      },
    }),
    // 프리렌더(빌드후 SSG) — PRERENDER=1 일 때만 (OFF 기본 = prod 빌드 무변).
    // 무JS 크롤러(Naver/카톡/AI엔진) 빈 본문 fix. 26 라우트를 puppeteer 로 렌더 후 정적 HTML.
    // executablePath=PUPPETEER_EXECUTABLE_PATH env (로컬=Chrome / Vercel=@sparticuz/chromium).
    ...(process.env.PRERENDER === '1' ? [prerender({
      routes: PRERENDER_ROUTES,
      renderer: '@prerenderer/renderer-puppeteer',
      rendererOptions: {
        renderAfterDocumentEvent: 'prerender-ready',
        // 굽는 동안에만 window.__PRERENDER_INJECTED = true. 저절로 열리는 창(플래너 안내 창)이 이걸 보고 열지 않는다 — 열린 창이 정적 HTML 에 찍히면 앱이 뜰 때까지 모든 손님 화면을 가린다.
        inject: true,
        maxConcurrentRoutes: 2,
        timeout: 60000,
        headless: true,
        launchOptions: {
          headless: true,
          executablePath: PRERENDER_EXEC_PATH,
          args: PRERENDER_LAUNCH_ARGS,
        },
      },
      // 홈 하늘 영상·버튼이 정적 HTML 에 박혀 JS 보다 먼저 받아지지 않게 뺀다(scripts/lib/prerender-strip.mjs).
      // 그 HTML 이 어느 주소의 화면인지 <html> 에 적는다 — 다른 주소로 내려가면 index.html 의 짧은 스크립트가 숨긴다.
      postProcess(renderedRoute: { html: string, originalRoute: string }) {
        renderedRoute.html = stampPrerenderRoute(stampHeroMarks(stripPrerenderOnlyTags(renderedRoute.html)), renderedRoute.originalRoute)
      },
    })] : []),
    // 프리렌더가 끝난 뒤(= 번들이 디스크에 쓰인 뒤) 색인 대상 산출물 전부를 감사한다.
    // 하나라도 비었거나 미완성 표시가 붙어 있으면 여기서 빌드가 죽는다.
    // PRERENDER 가 꺼져 있으면 플러그인 자체가 만들어지지 않는다(일반 빌드 무변).
    // 굽기 HTML 에 첫 화면 스타일만 넣고 기본 스타일 파일은 막지 않게 받는다(scripts/lib/critical-css.mjs).
    // 🔴 굽기 플러그인 뒤에 둘 것 — 같은 generateBundle(post) 순서라 배열 순서대로 돈다.
    criticalCssPlugin({ enabled: process.env.PRERENDER === '1', routes: PRERENDER_ROUTES }),
    prerenderAuditPlugin({ enabled: process.env.PRERENDER === '1' }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      // 두 조각이 서로를 부르면 먼저 열린 쪽이 아직 없는 것을 불러 화면이 멈춘다(2026-12-28 관리 화면). 경고로 흘리지 않고 여기서 세운다.
      onwarn(warning, warn) {
        if (warning.code === 'CIRCULAR_CHUNK') throw new Error(warning.message);
        warn(warning);
      },
      output: {
        // 2026-06-02: eager 엔트리 청크만 entry-* 로 리네임. size-limit "Main bundle" glob(dist/assets/index-*.js)
        //   이 lazy index-* 청크(PlanDetailPage/index.tsx · PlannerPage/index.tsx · WizardForm/index.tsx — 전부
        //   folder/index 컨벤션이라 index-[hash].js 로 명명)까지 합산해 first-paint 를 ~2배 과대측정하던 버그 해소.
        //   엔트리(=HTML 참조 청크)만 entryFileNames 대상이고 import() async 청크는 chunkFileNames(Vite 기본 유지)
        //   라, 이 한 줄로 entry-* 만 분리됨. .size-limit.json "Main bundle" path 도 entry-* 로 변경.
        entryFileNames: 'assets/entry-[hash].js',
        // 모바일 첫 로드 속도 최적화 — vendor를 작은 단위로 쪼개 병렬 다운로드.
        // 라우트별 lazy chunk와 함께 캐싱 효율 향상 (firebase 업데이트 시 react는 캐시 hit).
        // 2026-05-06: i18n locale chunk 파일명 명시화 (i18n-ko / i18n-ja / i18n-zh) —
        // 디버깅 용이성 + CDN 모니터링.
        manualChunks(id) {
          if (id.includes('src/i18n/locales/ko.json')) return 'i18n-ko';
          if (id.includes('src/i18n/locales/ja.json')) return 'i18n-ja';
          if (id.includes('src/i18n/locales/zh.json')) return 'i18n-zh';
          if (id.includes('node_modules/react-router-dom')) return 'vendor-react';
          if (id.includes('node_modules/react-dom')) return 'vendor-react';
          if (/node_modules\/react\//.test(id) || /node_modules\/react$/.test(id)) return 'vendor-react';
          if (id.includes('node_modules/firebase/firestore')) return 'vendor-firebase-firestore';
          if (id.includes('node_modules/firebase/storage')) return 'vendor-firebase-storage';
          if (id.includes('node_modules/firebase/app') || id.includes('node_modules/firebase/auth')) return 'vendor-firebase-core';
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
          if (id.includes('node_modules/framer-motion')) return 'vendor-motion';
          if (id.includes('node_modules/html2canvas')) return 'vendor-pdf';
          if (id.includes('node_modules/sonner')) return 'vendor-sonner';
          // 2026-06-02: 어드민 회계 엑셀 내보내기 전용 (write-excel-file). 동적 import 라 lazy 유지되며,
          //   안정적 청크명(write-excel-file-*)으로 size-limit 가드 부착. 기본 명명은 'browser-*'(범용)이라 변경.
          if (id.includes('node_modules/write-excel-file')) return 'write-excel-file';
          // 2026-12-10: 지도 3곳 MapLibre 길 — mapEngine 의 dynamic import 로만 온다(entry 무관). maplibre-gl 은
          //   dist 단일 파일이라 끌고 오는 다른 패키지가 없다. 워커는 ?url 로 따로 나온다(maplibre-gl-worker-*.mjs).
          if (id.includes('node_modules/maplibre-gl')) return 'maplibre';
          // 관리 화면만 쓰는 작은 도구들. 조각마다 이름이 첫 묶음의 목록에 올라 손님 첫 화면이 무거워지므로 한 조각으로 묶는다.
          //   여기에 다른 lib 을 부르는 파일을 넣지 않는다. 그 lib 까지 끌려와 손님 화면이 이 조각을 받게 된다.
          //   control-ui 에 든 것도 부르지 않는다. 두 조각이 서로를 부르면 관리 화면이 열리다 멈춘다(tests/unit/control-chunks-20261228.test.ts).
          if (/src\/lib\/(adminErrorText|booksRate|controlHome|didIt|jobs|openedRow|plainTrouble|pressFeel|readAgain|sheetBack)\.ts$/.test(id) || /src\/hooks\/(useBackCloses|useNow)\.ts$/.test(id) || /admin\/(AgainButton|LoadFailed)\.tsx$/.test(id)) return 'control-lib';
          // 손님 화면도 쓰는 것은 제 조각에 둔다. 위 묶음에 끌려가면 손님이 관리 조각을 받는다.
          if (id.endsWith('src/lib/haptic.ts')) return 'haptic';
          if (/components\/(glance\/(Feel|Sheet)|short\/ShortParts)\.tsx$/.test(id) || /styles\/control-(glance|short)\.css$/.test(id)) return 'control-ui';
          return undefined;
        },
      },
    },
  },
});
