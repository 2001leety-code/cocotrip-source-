import { BrowserRouter, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import { useEffect, lazy, Suspense, type ReactNode } from 'react';
import { ManifestSwitcher } from '@/components/ManifestSwitcher';
import { RouteTransition } from '@/components/RouteTransition';
import { useLanguage } from '@/hooks/useLanguage';
import { RouteLanguageProvider } from '@/components/RouteLanguageProvider';
import { AuthRequired } from '@/components/AuthRequired';
import { Header } from '@/sections/Header';
import { PromoBanner } from '@/components/PromoBanner';
import { isLinkHubPath } from '@/lib/linkInBio';
import { customerThemeClass } from '@/lib/customerNight';
import '@/styles/customer-night.css';
// Home — one responsive Editorial Concierge tree (2026-08-10). Lazy: it pulls
// tours.ts (~92 KB raw) + the example-plan data, which must not enter the eager
// first-paint bundle guarded by .size-limit.json.
// The previous home sections (HeroSlider / HeroCards / Services / Regions /
// Membership / CTA / CustomerGallery / GoogleReviews / BlogTeaser /
// FeatureOverview / TrustBadges / SeasonalBanner / MobileHome) still exist on
// disk — other pages and unit tests reference them — and retire with the pages
// converted in the next PR. Nothing routes to them from here any more.
const HomeEditorial = lazy(page('/', () => {
  const home = import('@/sections/home');
  // Home V3 is a chunk inside that chunk: asked for at the same time, and after it so that its style
  // sheet stays behind home-dope.css. A failed request is asked for again by the lazy() in home.
  if (HOME_V3) import('@/sections/home/v3/HomeV3').catch(() => {});
  return home.then(async m => {
    if (HOME_V3) await loadPage('home-v3')?.catch(() => {});
    return { default: m.HomeEditorial };
  });
}, async () => {
  // Without that inner chunk the first screen would be the error screen: main.tsx keeps the static home then.
  await import('@/sections/home');
  if (HOME_V3) await loadPage('home-v3');
}));
import { Footer } from '@/sections/Footer';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { HOME_V3 } from '@/lib/homeV3Flag';
import { loadPage, page } from '@/lib/firstPage';
const RegionDetail = lazy(page('/region/:slug', () => import('@/pages/RegionDetail').then(m => ({ default: m.RegionDetail }))));
// Booking 레거시 페이지 — /booking 라우트는 /tours로 redirect (북마크 호환).
// BookingPageWrapper + Booking lazy import는 PR #197에서 제거됨.
const About = lazy(page('/about', () => import('@/pages/About')));
const Terms = lazy(page('/terms', () => import('@/pages/Terms')));
const Privacy = lazy(page('/privacy', () => import('@/pages/Privacy')));
const AccountDeletion = lazy(() => import('@/pages/AccountDeletion'));
const BookingManagePage = lazy(() => import('@/pages/BookingManagePage'));
const BookingViewPage = lazy(() => import('@/pages/BookingViewPage'));
const QuotePayPage = lazy(() => import('@/pages/QuotePayPage'));
const TravelTerms = lazy(page('/travel-terms', () => import('@/pages/TravelTerms')));
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));
const Admin = lazy(page('/admin', () => import('@/pages/Admin')));
const AdminAiOpsCenter = lazy(page('/admin/ai-center', () => import('@/pages/AdminHome')));
const AdminOwnerApp = lazy(page('/admin/owner-app', () => import('@/pages/AdminOwnerApp')));
const AdminKeys = lazy(page('/admin/keys', () => import('@/pages/AdminKeys')));
const AdminReviews = lazy(page('/admin/reviews', () => import('@/pages/AdminReviews')));
const AdminClaims = lazy(page('/admin/claims', () => import('@/pages/AdminClaims')));
const AdminPayments = lazy(page('/admin/payments', () => import('@/pages/AdminPayments')));
const AdminPaypalMoney = lazy(page('/admin/paypal', () => import('@/pages/AdminPaypalMoney')));
const AdminQuotes = lazy(page('/admin/quotes', () => import('@/pages/AdminQuotes')));
const AdminAllBookings = lazy(page('/admin/all-bookings', () => import('@/pages/AdminAllBookings')));
const AdminReconciliation = lazy(page('/admin/reconciliation', () => import('@/pages/AdminReconciliation')));
const AdminPaymentReviews = lazy(page('/admin/payment-reviews', () => import('@/pages/AdminPaymentReviews')));
const AdminPlans = lazy(page('/admin/plans', () => import('@/pages/AdminPlans')));
const AdminTourAvailability = lazy(page('/admin/availability', () => import('@/pages/AdminTourAvailability')));
const AdminSales = lazy(page('/admin/sales', () => import('@/pages/AdminSales')));
const AdminBriefing = lazy(page('/admin/briefing', () => import('@/pages/AdminBriefing')));
const AdminDecisions = lazy(page('/admin/decisions', () => import('@/pages/AdminDecisions')));
const AdminCalendar = lazy(page('/admin/calendar', () => import('@/pages/AdminCalendar')));
const AdminAnalytics = lazy(page('/admin/analytics', () => import('@/pages/AdminAnalytics')));
const AdminOpsHub = lazy(page('/admin/ops', () => import('@/pages/AdminOpsHub')));
const AdminQualityDashboard = lazy(page('/admin/quality', () => import('@/pages/AdminQualityDashboard')));
const AdminTranslations = lazy(page('/admin/translations', () => import('@/pages/AdminTranslations')));
const AdminTeach = lazy(page('/admin/teach', () => import('@/pages/AdminTeach')));
const AdminCoupons = lazy(page('/admin/coupons', () => import('@/pages/AdminCoupons')));
const AdminProducts = lazy(page('/admin/products', () => import('@/pages/AdminProducts')));
const AdminProductEditor = lazy(page('/admin/products/new', () => import('@/pages/AdminProductEditor')));
const AdminZoneCourses = lazy(page('/admin/zone-courses', () => import('@/pages/AdminZoneCourses')));
const AdminZoneCourseEditor = lazy(page('/admin/zone-courses/new', () => import('@/pages/AdminZoneCourseEditor')));
const AdminIntentClassifier = lazy(page('/admin/intent-classifier', () => import('@/pages/AdminIntentClassifier')));
const AdminPromoStats = lazy(page('/admin/promo-stats', () => import('@/pages/AdminPromoStats')));
const PlannerPage = lazy(page('/planner', () => import('@/pages/PlannerPage')));
const MobileHomeV2 = lazy(() => import('@/pages/MobileHomeV2'));
// V2 목업 프리뷰 3종 + 아이콘 시트 — 로컬 검수 전용 (2026-07-19: DEV 게이트로 prod 제외.
// 다크 목업이 운영 경로와 혼동되는 것 방지 + prod 번들에서 chunk 자체 제거).
// MobileHomeV2 는 라이브 홈(V2 플래그)에서 쓰므로 게이트 대상 아님.
const MobileTourDetailV2 = import.meta.env.DEV ? lazy(() => import('@/pages/MobileTourDetailV2')) : null;
const MobilePlannerResultV2 = import.meta.env.DEV ? lazy(() => import('@/pages/MobilePlannerResultV2')) : null;
const MobileCharterV2 = import.meta.env.DEV ? lazy(() => import('@/pages/MobileCharterV2')) : null;
const MobileIconsPreview = import.meta.env.DEV ? lazy(() => import('@/pages/MobileIconsPreview')) : null;
// 여행 가이드 — blogspot 이식 (2026-08-01 유입 확보). 본문 JSON 은 글별 lazy 청크.
const GuideIndexPage = lazy(page('/guide', () => import('@/pages/GuidePage')));
const GuideDetailPage = lazy(page(
  '/guide/:slug',
  () => import('@/pages/GuidePage').then(m => ({ default: m.GuideDetailPage })),
  (path) => import('@/sections/guide/guideBodies').then(m => m.loadGuideBody(path.slice('/guide/'.length))),
));
const CommunityPage = lazy(() => import('@/pages/CommunityPage'));
const CommunityPostPage = lazy(() => import('@/pages/CommunityPage').then(m => ({ default: m.CommunityPostPage })));
const CommunityComposePage = lazy(() => import('@/pages/CommunityPage').then(m => ({ default: m.CommunityComposePage })));
const CommunityModerationPage = lazy(() => import('@/pages/CommunityPage').then(m => ({ default: m.CommunityModerationPage })));
import { AdminRoute } from '@/components/AdminRoute';
const CharterNewPage = lazy(page('/charter', () => import('@/pages/CharterNewPage')));
const MyPage = lazy(() => import('@/pages/MyPage'));
import { EcRouteFallback } from '@/components/ui/states';
const MyPlansPage = lazy(() => import('@/pages/MyPlansPage'));
// /map 독립 경로 지도 (2026-07-19 UI 리디자인) — DayRouteMap 재사용, Leaflet 은 그 컴포넌트의 lazy chunk.
const MapPage = lazy(() => import('@/pages/MapPage'));
const FoodMapPage = lazy(() => import('@/pages/FoodMapPage')); // 맛집·카페 지도 (2026-12-23, 런타임 플래그 food_map_enabled)
// /assistant AI 어시스턴트 전면 화면 — ChatWidget 과 useChatSession 코어 공유.
const AssistantPage = lazy(() => import('@/pages/AssistantPage'));
const BookingChatPage = lazy(() => import('@/pages/BookingChatPage')); // 예약 손님 메신저 (2026-12-29, 런타임 플래그 guest_messenger_enabled)
const DriverHome = lazy(() => import('@/pages/DriverHome')); // 배차 바로가기 (2026-12-25, 런타임 플래그 dispatch_app_enabled)
// MOOD B2B 선불 예약 포털 — 숨은 내부 모듈. 공개 네비/프리렌더에 절대 추가 금지.
// 접근은 로그인 + mood_config/allowlist 게이트로만 (페이지 자체가 권한 검증).
const MoodPortal = lazy(() => import('@/pages/MoodPortal'));
const MoodUiHarness = import.meta.env.DEV ? lazy(() => import('@/pages/MoodUiHarness')) : null;
const InquiryResponseDevHarness = import.meta.env.DEV
  ? lazy(() => import('@/pages/InquiryResponseDevHarness'))
  : null;
const AdminAiOpsCenterDevHarness = import.meta.env.DEV
  ? lazy(() => import('@/pages/AdminAiOpsCenterDevHarness'))
  : null;
const PwaUpdateDevHarness = import.meta.env.DEV
  ? lazy(() => import('@/pages/PwaUpdateDevHarness'))
  : null;

// A page file that did not arrive (new release, dropped connection) is handled for every page at once: ErrorBoundary + lib/staleRelease.ts.
const PlanDetailPage = lazy(() => import('@/pages/PlanDetailPage'));
const SharedCoursePage = lazy(() => import('@/pages/SharedCoursePage')); // 코스 빌더 공유 수신 /s/:id (2026-07-04)
const ToursPage = lazy(page('/tours', () => import('@/pages/ToursPage')));
const AllInOnePassPage = lazy(page('/tours/all-in-one-pass', () => import('@/pages/AllInOnePassPage')));
const TourDetailPage = lazy(page('/tours/:slug', () => import('@/pages/TourDetailPage')));
// SNS 프로필의 "link in bio" 목적지. 링크는 API 로 못 바꾸니 바이오엔 이 경로만 고정한다.
const LinksPage = lazy(() => import('@/pages/LinksPage'));
const WhatsAppSupportPage = lazy(() => import('@/pages/WhatsAppSupportPage'));
// DEV-only test harness — prod 빌드에서 chunk 자체가 emit되지 않도록 lazy 호출을 조건부로.
// import.meta.env.DEV 가 false일 때 import('@/pages/DevTransitTest') 호출 자체가 코드에서 사라짐 → tree-shake 성공.
const DevTransitTest = import.meta.env.DEV
  ? lazy(() => import('@/pages/DevTransitTest'))
  : null;


import { MobileBottomNav, MobileBottomSpacer } from '@/components/MobileBottomNav';
import { CommandPaletteProvider } from '@/components/CommandPalette';
// 비-critical UI는 lazy로 분리해서 first paint 줄임 (Suspense fallback=null 허용 — popup/toast는 보이지 않다가 로드 완료되면 등장).
// Beside the page, never instead of it: a missing file of one of these used to put the error screen over the whole
// page, and Google keeps what it sees then (2026-12-28). It is left out this time and asked for on the next visit.
type AnyComponent = Awaited<ReturnType<Parameters<typeof lazy>[0]>>['default'];
const extra = <C extends AnyComponent>(load: () => Promise<{ default: C }>) =>
  lazy(() => load().catch(() => ({ default: (() => null) as unknown as C })));
const ChatWidget = extra(() => import('@/components/ChatWidget').then(m => ({ default: m.ChatWidget })));
const PWAUpdatePrompt = extra(() => import('@/components/PWAUpdatePrompt').then(m => ({ default: m.PWAUpdatePrompt })));
const CookieBanner = extra(() => import('@/components/CookieBanner'));
const OnboardingCouponModal = extra(() => import('@/components/OnboardingCouponModal').then(m => ({ default: m.OnboardingCouponModal })));
const ConnectEmailPrompt = extra(() => import('@/components/ConnectEmailPrompt').then(m => ({ default: m.ConnectEmailPrompt })));
const AgeConfirmPrompt = extra(() => import('@/components/AgeConfirmPrompt').then(m => ({ default: m.AgeConfirmPrompt })));
// 관리자가 켰을 때만 뜨는 창
const PromoPopup = extra(() => import('@/components/PromoPopup').then(m => ({ default: m.PromoPopup })));
import { handleRedirectResult } from '@/lib/firebase-auth';
import { usePageMeta } from '@/hooks/usePageMeta';
// ChatFAB 제거됨 — 텔레그램 봇으로 대체
import { trackPageView, initWhatsAppTracking, initBlogTracking, initUtmCapture } from '@/lib/analytics';
import { capturePageView as posthogPageView } from '@/lib/posthog';
import { countPage } from '@/lib/visitCount';
import { signalAppReady } from '@/lib/appReady';
import { HashScroll } from '@/components/HashScroll';

function RouteFallback({ ground }: { ground?: 'paper' | 'legacy' }) {
  const { t } = useLanguage();
  const { pathname } = useLocation();
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');
  // A cream page waits on cream: the legacy ground is near black.
  const cream = customerThemeClass(pathname) === 'ec-cream';
  return <EcRouteFallback label={isAdmin ? '화면을 불러오는 중입니다' : t.a11y?.loadingPage || 'Loading page'} ground={cream ? undefined : ground} />;
}
const ROUTE_FALLBACK = <RouteFallback />;
const LEGACY_ROUTE_FALLBACK = <RouteFallback ground="legacy" />;

function HomePage() {
  const { language, t, changeLanguage } = useLanguage();

  usePageMeta({
    title: t.pageMeta?.home?.title ||'CocoTrip — Premium Korea Travel',
    description: t.pageMeta?.home?.description ||'Private tours, charter vehicles, custom Korea itineraries built from real local routes, your city, dates & trip style. Airport pickup, concert private van, day tours across Seoul, Busan, Gyeongju & more.',
    ogImage: '/share-seoul-palace.jpg',
  });

  // Korea Editorial Concierge (2026-08-10): one responsive home for every
  // breakpoint. The mobile/desktop/`?v2` fork and the `.refined-home` corrective
  // cascade are both gone — `HomeEditorial` is the single tree, and its surface
  // comes from the semantic tokens in src/styles/editorial.css.
  // Design SSOT: docs/DESIGN-EDITORIAL-CONCIERGE.md
  return (
    <div className="ec-root min-h-screen">
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      {/* Lazy chunk — tours.ts (~92 KB raw) and the example-plan data must stay
          out of the eager first-paint bundle (.size-limit.json entry gate).
          Fallback is paper so there is no flash before the chunk lands. */}
      <Suspense fallback={ROUTE_FALLBACK}>
        <HomeEditorial />
      </Suspense>
      <Footer t={t} />
    </div>
  );
}

function GlobalWidgets() {
  const { language } = useLanguage();
  const location = useLocation();

  // Google Redirect 로그인 결과 처리 (signInWithRedirect 폴백 후 페이지 복귀 시)
  useEffect(() => {
    handleRedirectResult().catch(console.error);
  }, []);

  // MOOD 포털(/mood)은 고객 비노출 내부 사이트 — 마케팅/공용 chrome(프로모배너·챗위젯·
  // K-pop 팝업·쿠폰모달·하단 네비) 전부 숨김(별도 사이트 느낌).
  // ※ PWA 업데이트 토스트는 예외 — 무드도 새 버전 알림 받게 App 레벨에서 전역 렌더(운영자 요청).
  // 위 리다이렉트 로그인 useEffect 는 hooks 라 early-return 이어도 계속 실행됨.
  if (location.pathname.startsWith('/mood')) return null;
  if (location.pathname.startsWith('/admin')) return null;
  if (location.pathname === '/driver') return null; // 기사님 화면

  // 2026-06-16: 공유 플랜(고객 제안서, /my-plans/{id}?shared=1)에서는 앱/마케팅 chrome
  //   (하단탭·채팅버튼·K-pop 팝업·가입쿠폰)을 숨겨 "프리미엄 여행 제안서"처럼 보이게.
  //   문의는 OutroSlide 의 WhatsApp CTA 로 유도. (쿠키배너는 GDPR 이라 유지.)
  const isSharedPlan = location.pathname.startsWith('/my-plans/') &&
    new URLSearchParams(location.search).get('shared') === '1';

  // ChatWidget — 홈(/)에서만 렌더. 위저드/결제/플랜 흐름에서 CTA를 덮어 방해하므로 홈 전용.
  // (운영자 #7, 2026-06-30. 기존 hideTrigger 분기 통합 — 홈 외엔 컴포넌트 자체 마운트 안 함).
  const isHome = location.pathname === '/';
  const isCommunity = location.pathname === '/community' || location.pathname.startsWith('/community/');

  // 2026-08-17: link-in-bio 허브(/links)도 chrome 을 숨긴다. SNS 바이오에서 넘어온 사람은
  //   버튼 하나를 누르고 끝나야 하는데 하단탭 6개가 그 자리를 두고 경쟁한다.
  //   (쿠키배너는 GDPR 이라 여기서도 유지 — 공유 플랜과 같은 규칙.)
  const isLinkHub = isLinkHubPath(location.pathname);
  // Keep the consent step free of competing navigation/coupon prompts; CookieBanner stays. /booking/view 는 기사님께 보여 주는 화면, /messages 는 쓰는 칸이 맨 아래에 있다.
  const isBareLanding = isSharedPlan || isCommunity || isLinkHub || /^\/(whatsapp-support|booking\/view|quote)$/.test(location.pathname) || /^\/messages(\/|$)/.test(location.pathname);

  return (
    <>
      {/* PageViewTracker 는 App 레벨로 옮겼다 — 여기 두면 위 `/mood` early-return 에 막혀
          계측이 통째로 죽는다(2026-08-05). 상세는 App.tsx 의 마운트 지점 주석. */}

      {!isBareLanding && <MobileBottomNav />}
      <Suspense fallback={null}>
        <CookieBanner />
        {isHome && <ChatWidget language={language} hideTrigger={false} />}
        {/* 회원가입 직후 1회 노출 — sessionStorage flag 기반, 어느 페이지서도 노출 */}
        {!isBareLanding && <OnboardingCouponModal />}
        {/* 이메일 없는 회원(전화 가입 등) → 구글 계정 연결 안내. 대상이 아니면 아무것도 그리지 않음 */}
        {!isBareLanding && <ConnectEmailPrompt />}
        {/* 2026-11-21 처리방침: 회원 만 14세 이상 확인(한 번). 커뮤니티·공유 화면에서 가입해도 묻도록 isBareLanding 과 무관 */}
        <AgeConfirmPrompt />
      </Suspense>
    </>
  );
}

// ── robots 메타 (라우트별 색인 여부) ──
// index.html 은 `index, follow` 로 고정돼 있고 SPA 는 전 경로에 그 HTML 을 준다. 즉 마이페이지·
// 공유링크·404 까지 "색인해도 된다" 고 말하고 있었다. 색인 목록(src/lib/seoRoutes.ts)에 없는
// 경로는 여기서 noindex 로 바꾼다. 목록에 있는 경로로 이동하면 다시 index 로 되돌린다
// (SPA 는 head 가 살아 있으므로 되돌리지 않으면 한 번 noindex 가 붙고 끝난다).
// 경로 목록은 **동적 import** — 색인 목록(26개 라우트 문자열)이 eager 메인 번들에 들어가면
// first-paint 예산(size-limit)을 먹는다. head 메타는 몇 ms 늦어도 무해하다
// (프리렌더는 2.5s 뒤 캡처, 구글은 렌더 후 읽는다).
function RobotsMeta() {
  const location = useLocation();
  useEffect(() => {
    let cancelled = false;
    void import('@/lib/seoRoutes').then(({ isNoindexPath }) => {
      if (cancelled) return;   // 이동이 겹치면 늦게 온 판정이 현재 경로를 덮지 않게
      let tag = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
      if (!tag) {
        tag = document.createElement('meta');
        tag.name = 'robots';
        document.head.appendChild(tag);
      }
      // 🔴 2026-07-30 (P1-4): 서버 원문이 같은 경로에 `X-Robots-Tag: noindex, nofollow` 를 붙인다
      //   (vercel.json). 런타임 메타가 `follow` 를 말하면 두 신호가 어긋나므로 문구를 맞춘다.
      if (!tag.dataset.pageMetaRobotsOverride) {
        tag.content = isNoindexPath(location.pathname) ? 'noindex, nofollow' : 'index, follow';
      }
    });
    return () => { cancelled = true; };
  }, [location.pathname]);
  return null;
}

// ── GA4 SPA page view tracking ──
function PageViewTracker() {
  const location = useLocation();
  // 전역 WhatsApp 클릭 추적 — mount 1회만 (idempotent). 16곳 wa.me 링크를 위임 리스너로 잡음.
  useEffect(() => {
    initWhatsAppTracking();
    initBlogTracking();
    initUtmCapture();
  }, []);
  // 🔴 2026-07-30 (P1-2): `location.search` 를 붙이지 않는다. 우리 쿼리에는 공유 토큰·플래너
  //   사전입력(호텔·식이·알레르기)·자유 입력이 들어간다. 경로만 보낸다.
  //   PostHog 도 자동 pageview 를 껐으므로(lib/posthog.ts) 같은 경로를 여기서 수동 전송한다.
  useEffect(() => {
    trackPageView(location.pathname);
    void posthogPageView(location.pathname);
    countPage(location.pathname); // 쿠키 없는 방문 수 — 세도 되는지는 visitCount.ts 가 정한다
  }, [location.pathname]);
  return null;
}

// 페이지 전환 애니메이션 — 라우팅 시 부드러운 fade (모바일 앱 느낌의 마지막 퍼즐).
// 🔴 mode="wait" 로 되돌리지 말 것: 새 페이지 mount 가 exit 애니메이션(rAF) 완료에
//   묶여서, rAF 가 멈춘 백그라운드/비가시 탭에서는 URL 만 바뀌고 화면이 안 바뀐다.
//   지금은 CSS fade 라 애니메이션이 안 돌아도 화면은 즉시 교체된다.
//   상세 = src/components/RouteTransition.tsx 주석.
function AnimatedRoutes() {
  const location = useLocation();
  return (
    <RouteTransition>
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/region/:regionId" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><RegionDetail /></Suspense>} />
          <Route path="/booking" element={<Navigate to="/tours" replace />} />
          {/* 게스트 예약 관리(취소) — 확인 메일 링크 #t=<token>, 로그인 불필요 (2026-10-23) */}
          <Route path="/booking/manage" element={<Suspense fallback={ROUTE_FALLBACK}><BookingManagePage /></Suspense>} />
          <Route path="/booking/view" element={<Suspense fallback={ROUTE_FALLBACK}><BookingViewPage /></Suspense>} />
          <Route path="/quote" element={<Suspense fallback={ROUTE_FALLBACK}><QuotePayPage /></Suspense>} />
          {/* 경로 지도 — 내 플랜 day 별 동선 (비로그인/플랜없음 빈 상태 포함, 게스트 접근 허용) */}
          <Route path="/map" element={<Suspense fallback={ROUTE_FALLBACK}><MapPage /></Suspense>} />
          <Route path="/food-map" element={<Suspense fallback={ROUTE_FALLBACK}><FoodMapPage /></Suspense>} />
          {/* AI 어시스턴트 전면 화면 — 비로그인은 페이지 내 로그인 게이트 (위젯과 동일 정책) */}
          <Route path="/assistant" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><AssistantPage /></Suspense>} />
          {/* 모바일 v2 미리보기 — 로컬(DEV) 검수 전용. prod 는 라우트 자체 미등록(2026-07-19, 혼동 방지). */}
          {import.meta.env.DEV && (
            <>
              <Route path="/preview/mobile-home" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><MobileHomeV2 /></Suspense>} />
              {MobileTourDetailV2 && <Route path="/preview/mobile-tour" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><MobileTourDetailV2 /></Suspense>} />}
              {MobilePlannerResultV2 && <Route path="/preview/mobile-planner" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><MobilePlannerResultV2 /></Suspense>} />}
              {MobileCharterV2 && <Route path="/preview/mobile-charter" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><MobileCharterV2 /></Suspense>} />}
              {MobileIconsPreview && <Route path="/preview/icons" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><MobileIconsPreview /></Suspense>} />}
              {AdminAiOpsCenterDevHarness && <Route path="/admin/preview-ai-center" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><AdminAiOpsCenterDevHarness /></Suspense>} />}
              {PwaUpdateDevHarness && <Route path="/admin/preview-pwa-update" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><PwaUpdateDevHarness /></Suspense>} />}
            </>
          )}
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <Admin />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/reviews"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminReviews />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/ai-center"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminAiOpsCenter />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/owner-app"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminOwnerApp />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/keys"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminKeys />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/community"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <CommunityModerationPage />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/claims"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminClaims />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/payments"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminPayments />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route path="/admin/paypal" element={<AdminRoute><Suspense fallback={LEGACY_ROUTE_FALLBACK}><AdminPaypalMoney /></Suspense></AdminRoute>} />
          <Route path="/admin/quotes" element={<AdminRoute><Suspense fallback={LEGACY_ROUTE_FALLBACK}><AdminQuotes /></Suspense></AdminRoute>} />
          <Route
            path="/admin/all-bookings"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminAllBookings />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/reconciliation"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminReconciliation />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/plans"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminPlans />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/availability"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminTourAvailability />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/sales"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminSales />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/briefing"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminBriefing />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/decisions"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminDecisions />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/payment-reviews"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminPaymentReviews />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/calendar"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminCalendar />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/analytics"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminAnalytics />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/ops"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminOpsHub />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/quality"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminQualityDashboard />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/translations"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminTranslations />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/teach"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminTeach />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/coupons"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminCoupons />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/products"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminProducts />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/products/new"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminProductEditor />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/products/edit/:tourId"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminProductEditor />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/zone-courses"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminZoneCourses />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/zone-courses/new"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminZoneCourseEditor />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/zone-courses/edit/:blockId"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminZoneCourseEditor />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/intent-classifier"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminIntentClassifier />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/admin/promo-stats"
            element={
              <AdminRoute>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <AdminPromoStats />
                </Suspense>
              </AdminRoute>
            }
          />
          <Route
            path="/charter"
            element={
              // 비로그인도 견적(1~5단계)까지 구경 가능 — 광고 트래픽 안 튕김. 로그인은 6단계(견적)
              // 진입 시 CharterWizard 가 요구(리드 캡처), 결제도 백엔드 미로그인 401 로 일관 차단.
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <CharterNewPage />
              </Suspense>
            }
          />
          <Route
            path="/charter-new"
            element={<Navigate to="/charter" replace />}
          />
          {/* 2026-12-12 운영자 결정(web-10-13): 옛 차터 페이지는 닫는다. 그 페이지 공항 예약은 도착 시각·편명을
              결제된 예약에 남기지 않았다. 새 /charter 는 터미널·편명·픽업 시각을 남긴다. */}
          <Route
            path="/charter-legacy"
            element={<Navigate to="/charter" replace />}
          />
          <Route
            path="/planner"
            element={
              <Suspense fallback={ROUTE_FALLBACK}>
                <PlannerPage />
              </Suspense>
            }
          />
          <Route path="/tours" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><ToursPage /></Suspense>} />
          <Route path="/tours/all-in-one-pass" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><AllInOnePassPage /></Suspense>} />
          {/* 2026-12-23 내린 3일 투어의 옛 주소. vercel.json 도 같은 곳으로 보낸다. */}
          <Route path="/tours/korea-multicity-3d2n" element={<Navigate to="/charter" replace />} />
          <Route path="/tours/:slug" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><TourDetailPage /></Suspense>} />
          {/* SNS 링크 허브. seoRoutes 목록에 없으므로 noindex — 검색 노출 대상이 아니다. */}
          <Route path="/messages/:chatId?" element={<Suspense fallback={ROUTE_FALLBACK}><BookingChatPage /></Suspense>} />
          <Route path="/links" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><LinksPage /></Suspense>} />
          <Route path="/whatsapp-support" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><WhatsAppSupportPage /></Suspense>} />
          {/* 커뮤니티 UI 껍데기 — 실제 DB·번역·신고·moderation 연결은 Claude handoff 범위. */}
          <Route path="/community" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><CommunityPage /></Suspense>} />
          {/* /community/moderation-preview 공개 데모 라우트 제거(2026-07-12) — 어드민 화면은 /admin/community 게이트 하위만 */}
          <Route path="/community/post/:postId" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><CommunityPostPage /></Suspense>} />
          <Route path="/community/new" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><CommunityComposePage /></Suspense>} />
          {/* 여행 가이드 — 색인 대상 (seoRoutes·sitemap·vercel.json 동기, 잠금 테스트가 강제). */}
          <Route path="/guide" element={<Suspense fallback={ROUTE_FALLBACK}><GuideIndexPage /></Suspense>} />
          <Route path="/guide/:slug" element={<Suspense fallback={ROUTE_FALLBACK}><GuideDetailPage /></Suspense>} />
          <Route path="/about" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><About /></Suspense>} />
          <Route path="/terms" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><Terms /></Suspense>} />
          <Route path="/privacy" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><Privacy /></Suspense>} />
          <Route path="/account-deletion" element={<Suspense fallback={ROUTE_FALLBACK}><AccountDeletion /></Suspense>} />
          <Route path="/travel-terms" element={<Suspense fallback={LEGACY_ROUTE_FALLBACK}><TravelTerms /></Suspense>} />
          <Route
            path="/mypage"
            element={
              <AuthRequired>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <MyPage />
                </Suspense>
              </AuthRequired>
            }
          />
          {import.meta.env.DEV && (
            <Route
              path="/dev/mypage-editorial"
              element={
                <Suspense fallback={ROUTE_FALLBACK}>
                  <MyPage />
                </Suspense>
              }
            />
          )}
          {import.meta.env.DEV && (
            <Route
              path="/dev/my-plans-editorial"
              element={
                <Suspense fallback={ROUTE_FALLBACK}>
                  <MyPlansPage />
                </Suspense>
              }
            />
          )}
          <Route
            path="/my-plans"
            element={
              <AuthRequired>
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <MyPlansPage />
                </Suspense>
              </AuthRequired>
            }
          />
          {/* 코스 빌더 공유 수신 — 공개, 로그인 불필요 (2026-07-04) */}
          <Route
            path="/s/:id"
            element={
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <SharedCoursePage />
              </Suspense>
            }
          />
          <Route
            path="/my-plans/:planId"
            element={
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <PlanDetailPage />
              </Suspense>
            }
          />
          {/* MOOD 포털 — 숨은 내부 모듈. 사이트맵/프리렌더/네비 미노출. 권한은 페이지 내부 게이트. */}
          <Route
            path="/mood"
            element={
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <MoodPortal />
              </Suspense>
            }
          />
          {/* 배차 바로가기 — 초대한 기사님만. 사이트맵/프리렌더/네비 미노출. 권한은 서버가 본다. */}
          <Route
            path="/driver"
            element={
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <DriverHome />
              </Suspense>
            }
          />
          {import.meta.env.DEV && DevTransitTest && (
            <Route
              path="/dev/transit-test"
              element={
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <DevTransitTest />
                </Suspense>
              }
            />
          )}
          {import.meta.env.DEV && MoodUiHarness && (
            <Route
              path="/mood/dev-ui"
              element={
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <MoodUiHarness />
                </Suspense>
              }
            />
          )}
          {import.meta.env.DEV && InquiryResponseDevHarness && (
            <Route
              path="/dev/inquiry-response"
              element={
                <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                  <InquiryResponseDevHarness />
                </Suspense>
              }
            />
          )}
          {/* PR #446 (Audit W-H18): catch-all 404. MUST be the LAST route. */}
          <Route
            path="*"
            element={
              <Suspense fallback={LEGACY_ROUTE_FALLBACK}>
                <NotFoundPage />
              </Suspense>
            }
          />
        </Routes>
    </RouteTransition>
  );
}

function App() {
  // Bug #10: 모든 진입 경로(MOBILE_V2 OFF, 데스크탑, 어드민, 홈 외 라우트 등)에서
  // signalAppReady 가 호출되지 않아 PWA 스플래시가 안전 캡까지 강제 노출되는 문제 수정.
  // App 마운트 = React 첫 페인트 직후이므로 여기서 1회 호출이 모든 경로를 커버.
  // 단 /mood 예외 — MoodPortal 이 인증 완료 후 직접 신호(여기서 먼저 쏘면 스플래시가 일찍 꺼져
  // MOOD 로딩 중 빈 화면 노출, index.html MAX 3.9s 캡이 안전망). 기존 호출은 멱등 가드로 흡수.
  // /mood 예외는 정확 매치(/mood, /mood/*)만 — startsWith('/mood')는 /moodxyz 404까지
  // 오매치되어 NotFound에서 스플래시가 3.9s 캡까지 강제 노출됨.
  useEffect(() => {
    const p = window.location.pathname;
    if (p === '/mood' || p.startsWith('/mood/')) return;
    signalAppReady();
  }, []);

  return (
    <BrowserRouter>
      <RouteLanguageProvider>
      <ErrorBoundary>
        <CommandPaletteProvider>
        <ManifestSwitcher />
        {/* PWA 업데이트 토스트 — 전역(코코트립 + 무드 모두). 새 빌드 배포 시 "새 버전" 알림 → 새로고침. */}
        <Suspense fallback={null}>
          <PWAUpdatePrompt />
        </Suspense>
        <RobotsMeta />
        {/* 🔴 2026-08-05: pageview 계측은 **전역**이다(코코트립 + 무드 모두).
            원래 GlobalWidgets 안에 있었는데, 그 컴포넌트는 `/mood` 에서 마케팅 chrome 을
            숨기려고 통째로 early-return 한다(2026-06-13). 당시엔 posthog-js 가 pageview 를
            자동 수집해서 문제가 없었다. 그런데 2026-07-31 (커밋 55d3f94a, 동의 철회 누수 차단)
            에 `capture_pageview: false` 로 바꿔 **수동 전송**으로 돌리면서, 그 early-return 이
            그대로 계측 차단선이 됐다 — `/mood` 는 PostHog **와 GA4 양쪽 모두** pageview 0건.
            (PageViewTracker 의 useEffect 하나가 둘을 같이 쏜다.)
            실측(`$pathname='/mood'`): 7/31 로드 4회→pageview 4건 / 8/4 로드 6회→**0건**.
            $web_vitals 는 SDK 내부 자동수집이라 계속 나가서 "vitals 만 남는" 모양이 됐다.
            → chrome 숨김과 계측을 분리한다. PageViewTracker 는 null 만 반환하므로
              "무드는 별도 사이트처럼" 이라는 원래 의도는 하나도 안 깨진다. */}
        <PageViewTracker />
        {/* 2026-11-22: `/privacy#article-6` 처럼 다른 페이지에서 #조각을 달고 오면 그 칸까지 내린다. */}
        <HashScroll />
        <CustomerNightScope>
          <GlobalWidgets />
          <NonMoodChrome />
          <AnimatedRoutes />
          <MobileBottomSpacer />
        </CustomerNightScope>
        </CommandPaletteProvider>
      </ErrorBoundary>
      </RouteLanguageProvider>
    </BrowserRouter>
  );
}

// v3 night look (src/styles/customer-night.css) for customer routes only.
// `display: contents` keeps the box tree exactly as before on every route —
// the wrapper only carries the token class; admin/mood/dev get no class.
function CustomerNightScope({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div className={customerThemeClass(pathname)} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

// 상단 프로모 배너/팝업 — MOOD 포털(/mood)에선 숨김(고객 비노출 내부 사이트).
// /links(바이오 허브)에서도 숨긴다: 배너 CTA 가 UTM 없이 /planner 로 보내므로,
// 그걸 누르면 허브가 심으려던 utm_source/utm_content 가 통째로 사라진다(2026-08-17).
function NonMoodChrome() {
  const location = useLocation();
  if (
    location.pathname.startsWith('/mood') ||
    location.pathname.startsWith('/admin') ||
    location.pathname === '/driver' ||
    location.pathname.startsWith('/community') ||
    location.pathname === '/whatsapp-support' ||
    location.pathname === '/booking/view' ||
    location.pathname === '/quote' ||
    /^\/messages(\/|$)/.test(location.pathname) || // 한 화면짜리 대화: 배너가 쓰는 칸을 밀어낸다
    isLinkHubPath(location.pathname)
  ) return null;
  return (
    <>
      <PromoBanner />
      <Suspense fallback={null}><PromoPopup /></Suspense>
    </>
  );
}

export default App;

// 배포 트리거: 할인 v2 env(FEATURE_DISCOUNT_V2) 활성화 fresh 배포 — 운영자 env 적용 2026-06-07

// 배포 트리거 2026-06-12: PRERENDER=1 활성화 (SEO/AEO 무JS 크롤러 빈 본문 fix) — 운영자 Vercel env 적용 fresh 배포
