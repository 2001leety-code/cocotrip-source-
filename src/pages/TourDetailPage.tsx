// ─────────────────────────────────────────────────────────────────────────────
// CocoTrip – 공개 투어 상세 편집형 안내서
// ─────────────────────────────────────────────────────────────────────────────
import { useParams, Link } from 'react-router-dom';
import { useState, useEffect, type ReactNode } from 'react';
import { trackViewItem, trackBookNow, trackTourRelatedClick } from '@/lib/analytics';
import { trackAffiliateClick } from '@/lib/affiliateTracking';
import { AffiliateCard } from '@/components/AffiliateCard';
import { WishlistToggle } from '@/components/WishlistButton';
import { TourCard } from '@/components/tours/TourCard';
import { buildTourJsonLd } from './buildTourJsonLd';
import { useJsonLd } from '@/hooks/useJsonLd';
import { buildBreadcrumbJsonLd } from '@/lib/jsonLd';
import { buildGallerySlides, galleryHasKoglPhoto } from './buildGallerySlides';
import {
  ArrowLeft, Clock, Users, Star, CheckCircle2,
  CalendarCheck, Package, ChevronRight, Languages,
  ShieldCheck, CreditCard, ExternalLink, ChevronLeft, Moon,
  ChevronDown, AlertTriangle,
} from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageMeta } from '@/hooks/usePageMeta';
import { TOUR_CUTOFF_HOURS } from '@/lib/bookingCutoff';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { getRecommendedHotels } from '@/data/hotels';
import { ReviewList } from '@/components/ReviewList';
import { TourStopList } from '@/components/tours/TourStopList';
import { TourStopMap } from '@/components/tours/TourStopMap';
import { TourRouteSummary } from '@/components/tours/TourRouteSummary';
import { hasReliableEditorialTiming } from '@/lib/tourTiming';
import { isSharedTour, pick, sharedTourBadge, sharedTourNotes } from '@/lib/sharedTour';
import { GUEST_CAP } from '@/lib/passengerCap.js';
import { oldTowerHighlight, TOWER_NOTICE, TOWER_ACCESS } from '@/components/tours/seoulTowerNotice';
import { TourBookingDialog } from '@/components/tours/TourBookingDialog';
import { RefundPolicyModal } from '@/components/tours/RefundPolicyModal';
import { TourCancellationSection } from '@/components/tours/TourCancellationSection';
import { TourSceneSection } from '@/components/tours/TourSceneSection';
import { getTourScenes } from '@/components/tours/tourSceneData';
import { KoglPhotoCredit } from '@/components/tours/KoglPhotoCredit';
import { isKoglType1Photo } from '@/lib/koglPhotos';
import { TourSectionTabs } from '@/components/tours/TourSectionTabs';
import type { TourSectionTab } from '@/components/tours/TourSectionTabs';
import { IncludedExcluded } from '@/components/tours/IncludedExcluded';
import { MeetingPointCard } from '@/components/tours/MeetingPointCard';
import { TourFAQ } from '@/components/tours/TourFAQ';
import { SuitabilityChips } from '@/components/tours/SuitabilityChips';
import { useTourRating } from '@/hooks/useTourRating';
import { useTourRatingAggregates } from '@/hooks/useTourRatingAggregates';
import { useTour } from '@/hooks/useTour';
import { EcEmpty, EcError, EcLoading } from '@/components/ui/states';
import { pickTourDetailEditorialCopy } from './tourDetailEditorialCopy';
import { TOUR_REGIONS, getRelatedTours } from '@/data/tours';
import type { I18nString, DriverLanguage, TourPhoto } from '@/data/tours';
import type { Language, Translations } from '@/i18n';
import { HOME_V3 } from '@/lib/homeV3Flag';
import { HeadMark } from '@/components/page-head/HeadMark';
import { galleryPhoto } from './galleryPhoto';
import '@/lib/creamFonts';
import '@/styles/editorial-tour-detail.css';
import '@/styles/cream-page.css';
import '@/styles/cream-tour-detail.css';

function TourDetailShell({
  language,
  t,
  onLanguageChange,
  withBar = false,
  children,
}: {
  language: Language;
  t: Translations;
  onLanguageChange: (language: Language) => void;
  /** The branch that renders the fixed booking bar; its clearance goes on the footer. */
  withBar?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="tour-detail-editorial" data-testid="tour-detail-shell" data-booking-bar={withBar || undefined}>
      <div className="ec-root"><Header language={language} t={t} onLanguageChange={onLanguageChange} /></div>
      {children}
      <Footer t={t} />
    </div>
  );
}

const DRIVER_LANG_LABEL: Record<DriverLanguage, string> = {
  en: 'EN',
  ja: 'JA',
  zh: 'ZH',
};

function txt(field: I18nString, lang: Language): string {
  return field[lang] || field.en;
}

const VEHICLE_KEY: Record<string, 'staria' | 'sprinter' | 'sprinterMid' | 'bus'> = {
  Staria:     'staria',
  Sprinter:   'sprinter',
  SprinterMid:'sprinterMid',
  Bus:        'bus',
};

const VEHICLE_FALLBACK: Record<string, string> = {
  Staria:     'Staria (max 7 pax)',
  Sprinter:   `Sprinter (max ${GUEST_CAP.sprinter} pax)`,
  SprinterMid:'Sprinter Mid (max 7 pax)',
  Bus:        'Bus (max 30 pax)',
};

// ─────────────────────────────────────────────────────────────────────────────
// buildTourJsonLd → src/pages/buildTourJsonLd.ts 로 분리 (firebase-free 순수 모듈, PR-B CI fix:
//   테스트가 TourDetailPage 전체 import 시 firebase getAuth() CI throw → 순수 모듈 격리).

// ─────────────────────────────────────────────────────────────────────────────
export default function TourDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { language, t, changeLanguage } = useLanguage();
  const copy = pickTourDetailEditorialCopy(language);

  // Phase 1 (2026-05-19): Firestore 우선 + 정적 폴백. tour 가 있으면 즉시 paint.
  const { tour, loading, error, source, retry } = useTour(slug);
  // 부산 출발 경주 투어의 손님은 부산에 묵는다 — 숙소도 부산으로(2026-12-23).
  const hotels = tour ? getRecommendedHotels(tour.id === 'tour-gyeongju-busan' ? 'Busan' : tour.region, 3) : [];
  const relatedTours = tour ? getRelatedTours(tour, 2) : [];
  const hasPhotos = !!tour && buildGallerySlides(tour.images, tour.photos).length > 0;

  // 별점 소스 우선순위: Google(키 있으면) > 내부 실후기 집계(published) > static.
  // 내부 published 리뷰 집계(count>0)면 그걸 fallback 으로 → 실 고객 별점이 배지에 반영.
  const ratingAgg = useTourRatingAggregates()[slug || ''];
  const hasInternal = !!ratingAgg && ratingAgg.count > 0;
  const resolvedRating = useTourRating(tour?.id || '', {
    rating: hasInternal ? ratingAgg.rating : tour?.rating,
    reviewCount: hasInternal ? ratingAgg.count : tour?.reviewCount,
    reviewSource: hasInternal ? 'internal' : tour?.reviewSource,
  });

  const backLabel =
    language === 'ko' ? '투어 목록' :
    language === 'ja' ? 'ツアー一覧' :
    language === 'zh' ? '旅游列表' : 'Tours';

  const permissionDenied = Boolean(error && (
    (error as Error & { code?: string }).code === 'permission-denied'
    || (error as Error & { code?: string }).code === 'firestore/permission-denied'
  ));
  const fallbackMetaTitle = loading
    ? copy.loadingTitle
    : permissionDenied
      ? copy.permissionTitle
      : error
        ? copy.errorTitle
        : copy.notFoundTitle;
  const fallbackMetaDescription = loading
    ? copy.loadingTitle
    : permissionDenied
      ? copy.permissionBody
      : error
        ? copy.errorBody
        : copy.notFoundBody;

  // SEO (404일 때도 usePageMeta 호출 — hook 순서 고정)
  // usePageMeta 가 '| CocoTrip' 을 붙이므로 여기선 안 붙임 ('X | CocoTrip Tours | CocoTrip' 중복 방지).
  usePageMeta({
    title: tour
      ? `${txt(tour.title, language)} — CocoTrip Tours`
      : fallbackMetaTitle,
    description: tour
      ? txt(tour.summary, language)
      : fallbackMetaDescription,
    // 투어 공유(카톡·페북·X) 미리보기에 투어 사진 노출 — 미전달 시 홈 og-image 로 고정됨.
    ogImage: tour?.images?.[0],
    ogUrl: slug ? `https://cocotripkr.com/tours/${slug}` : undefined,
  });

  // GA4: view_item
  useEffect(() => {
    if (tour && slug) {
      trackViewItem(slug, txt(tour.title, language), tour.priceFrom);
    }
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  // Schema.org Product JSON-LD (inject/cleanup)
  useEffect(() => {
    if (!tour || !slug) return;
    const featureFlag = import.meta.env.VITE_FEATURE_REAL_TOUR_RATINGS === 'true';
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'tour-jsonld';
    script.textContent = JSON.stringify(buildTourJsonLd({
      slug,
      tourTitle: txt(tour.title, 'en'),
      tourSummary: txt(tour.summary, 'en'),
      tourImage: tour.images[0] || 'https://cocotripkr.com/share-seoul-palace.jpg',
      tourPrice: tour.priceFrom,
      rating: resolvedRating.rating,
      reviewCount: resolvedRating.reviewCount,
      // 내부 실후기(published)면 온페이지 배지와 동일하게 JSON-LD 도 aggregateRating 노출(실데이터).
      featureFlag: resolvedRating.reviewSource === 'internal' || featureFlag,
    }));
    // Remove old if exists
    document.getElementById('tour-jsonld')?.remove();
    document.head.appendChild(script);
    return () => { script.remove(); };
  }, [slug, tour, resolvedRating]);

  // 빵부스러기 — Product 와 달리 위치 정보라 영어 고정(전역 스키마·URL 과 같은 축).
  useJsonLd('tour-breadcrumb', tour && slug
    ? buildBreadcrumbJsonLd([['CocoTrip', '/'], ['Tours', '/tours'], [txt(tour.title, 'en'), `/tours/${slug}`]])
    : null);

  if (!tour && loading) {
    return (
      <TourDetailShell language={language} t={t} onLanguageChange={changeLanguage}>
        <main className="ec-root ec-container tour-detail-state" data-testid="tour-detail-nonpayment">
          <div className="tour-detail-state-panel tour-detail-loading-grid" data-testid="tour-detail-loading">
            <div className="tour-detail-loading-media animate-pulse bg-ec-sunken" aria-hidden />
            <div className="self-center p-2">
              <h1 className="ec-h3 mb-4">{copy.loadingTitle}</h1>
              <EcLoading label={copy.loadingTitle} lines={5} />
            </div>
          </div>
        </main>
      </TourDetailShell>
    );
  }

  if (!tour && error) {
    const title = permissionDenied ? copy.permissionTitle : copy.errorTitle;
    const body = permissionDenied ? copy.permissionBody : copy.errorBody;
    const testId = permissionDenied ? 'tour-detail-permission' : 'tour-detail-error';
    return (
      <TourDetailShell language={language} t={t} onLanguageChange={changeLanguage}>
        <main className="ec-root ec-container tour-detail-state" data-testid="tour-detail-nonpayment">
          <div className="tour-detail-state-panel" data-testid={testId}>
            <EcError
              title={title}
              body={body}
              retryLabel={permissionDenied ? undefined : copy.retry}
              onRetry={permissionDenied ? undefined : retry}
              secondary={<Link to="/tours" className="ec-btn ec-btn-secondary">{copy.browseTours}</Link>}
            />
          </div>
        </main>
      </TourDetailShell>
    );
  }

  // ── 404 ──────────────────────────────────────────────────────────────────
  if (!tour) {
    return (
      <TourDetailShell language={language} t={t} onLanguageChange={changeLanguage}>
        <main className="ec-root ec-container tour-detail-state" data-testid="tour-detail-nonpayment">
          <div className="tour-detail-state-panel" data-testid="tour-detail-not-found">
            <EcError
              title={copy.notFoundTitle}
              body={copy.notFoundBody}
              secondary={<Link to="/tours" className="ec-btn ec-btn-secondary">{copy.browseTours}</Link>}
            />
          </div>
        </main>
      </TourDetailShell>
    );
  }

  // ── 번역 ─────────────────────────────────────────────────────────────────
  const title       = txt(tour.title, language);
  const summary     = txt(tour.summary, language);
  const description = txt(tour.description, language);
  const regionLabel = TOUR_REGIONS.find((region) => region.key === tour.region);
  const region = regionLabel ? txt(regionLabel.label, language) : tour.region;
  const timingIsReliable = hasReliableEditorialTiming(tour.id, tour.stops || [], tour.durationHours, tour.durationDays);

  const durationLabel = (() => {
    const d = tour.durationDays;
    const n = d - 1;
    if (d === 1) {
      return language === 'ko' ? '당일' : language === 'ja' ? '日帰り' : language === 'zh' ? '当天' : '1 Day';
    }
    if (language === 'ko') return `${d}일 ${n}박`;
    if (language === 'ja') return `${d}日${n}泊`;
    if (language === 'zh') return `${d}天${n}晚`;
    return `${d}D${n}N`;
  })();

  const fromLabel = language === 'ko' ? '최저가' : language === 'ja' ? '最低価格' : language === 'zh' ? '起价' : 'From';
  const bookLabel = language === 'ko' ? '지금 예약하기' : language === 'ja' ? '今すぐ予約' : language === 'zh' ? '立即预订' : 'Book Now';
  const showTowerNotice = slug === 'seoul-city-full-day' && tour.slug === slug;
  const highlightTitle = copy.highlightsLabel;
  const overviewTitle  = copy.overviewLabel;
  const itineraryTitle = copy.itineraryLabel;
  const hotelTitle     = language === 'ko' ? '추천 숙소' : language === 'ja' ? 'おすすめ宿泊施設' : language === 'zh' ? '推荐住宿' : 'Recommended Stays';
  const hotelSub       = language === 'ko' ? '투어와 함께 예약하면 더 편리해요' : language === 'ja' ? 'ツアーと一緒に予約してスムーズに' : language === 'zh' ? '与旅游同时预订，出行更便捷' : 'Book together for a seamless trip';
  const hotelBtn       = language === 'ko' ? 'Trip.com에서 보기' : language === 'ja' ? 'Trip.comで見る' : language === 'zh' ? '在Trip.com查看' : 'View on Trip.com';
  const hotelDiscl     = language === 'ko' ? '* 예약 완료 시 코코트립에 수수료가 지급됩니다' : language === 'ja' ? '* 予約完了時にCocoTripに手数料が支払われます' : language === 'zh' ? '* 预订完成后CocoTrip将获得佣金' : '* CocoTrip earns a commission on completed bookings';
  const noHiddenFees   = language === 'ko' ? '톨비·주차 포함' : language === 'ja' ? '通行料·駐車込み' : language === 'zh' ? '含过路费·停车费' : 'Tolls · Parking incl.';
  const paypalLabel    = language === 'ko' ? 'PayPal 안심결제' : language === 'ja' ? 'PayPal 安全決済' : language === 'zh' ? 'PayPal 安全支付' : 'PayPal Secure Pay';
  // 예약 마감 정책 안내 (가격 카드 옆).
  // 🔴 2026-07-30: "전 상품 12h 통일" 이라는 옛 주석과 문구가 그대로 남아 있었다. 실제 서버
  //   SSOT(api/_shared/booking-cutoff.js = lib/bookingCutoff)는 **투어 8h · 전세차량 1h** 다.
  //   이 페이지는 투어 상세이므로 투어 값에서 파생한다 — 숫자를 손으로 적지 않는다.
  const cutoffNote     = language === 'ko' ? `예약 마감: 출발 ${TOUR_CUTOFF_HOURS}시간 전`
                       : language === 'ja' ? `予約締切: 出発${TOUR_CUTOFF_HOURS}時間前`
                       : language === 'zh' ? `预订截止：出发前${TOUR_CUTOFF_HOURS}小时`
                       : `Booking closes ${TOUR_CUTOFF_HOURS}h before departure`;

  // MRT 벤치마킹 P1 (2026-08-19): 갤러리 바로 아래 grounded 신뢰 배지 3종.
  // "특가/인기/베스트" 같은 근거 없는 배지는 UNGROUNDED_BADGE_KEYS 처럼 의도적으로 뺐다.
  // freeCancelBadge/instantConfirmBadge 는 각각 api/_refund-policy.js(24h 바이너리)와
  // api/capturePaypalOrder.js(캡처 성공 시 status=CONFIRMED 동기 기록)에 근거한다.
  const freeCancelBadge    = language === 'ko' ? '24시간 전까지 무료 취소' : language === 'ja' ? '24時間前まで無料キャンセル' : language === 'zh' ? '24小时前免费取消' : 'Free cancellation until 24h before';
  // 같이 타는 투어는 최소 인원이 모여야 떠나므로 '즉시 확정' 대신 그 조건을 쓴다.
  const instantConfirmBadge = isSharedTour(tour) ? pick(sharedTourBadge(tour.minPax!), language)
    : language === 'ko' ? '결제 즉시 예약 확정' : language === 'ja' ? '決済完了と同時に予約確定' : language === 'zh' ? '支付后立即确认预订' : 'Instant confirmation on payment';

  // Sticky anchor 탭 — 이 투어에 실제로 렌더되는 섹션만 (빈 섹션은 탭에도 안 올린다).
  const sectionTabs: TourSectionTab[] = [
    tour.highlights && tour.highlights.length > 0 ? { id: 'highlights', label: highlightTitle } : null,
    description ? { id: 'overview', label: overviewTitle } : null,
    { id: 'included', label: copy.includedLabel },
    { id: 'itinerary', label: itineraryTitle },
    getTourScenes(tour.id).length > 0 ? { id: 'scenes', label: copy.scenesLabel } : null,
    { id: 'cancellation', label: copy.cancellationLabel },
    tour.faqs && tour.faqs.length > 0 ? { id: 'faq', label: copy.faqLabel } : null,
    { id: 'reviews', label: copy.reviewsLabel },
  ].filter((section): section is TourSectionTab => section !== null);

  return (
    <TourDetailShell language={language} t={t} onLanguageChange={changeLanguage} withBar>
      <main className="ec-root tour-detail-nonpayment" data-testid="tour-detail-nonpayment">
        <div className="ec-container-wide">
          {HOME_V3 && <HeadMark />}
          <nav className="tour-detail-breadcrumb" aria-label={copy.documentLabel}>
            <Link to="/tours"><ArrowLeft className="h-4 w-4" />{backLabel}</Link>
            <ChevronRight className="h-4 w-4" aria-hidden />
            <span className="tour-detail-breadcrumb-current">{title}</span>
          </nav>

          {/* 사진이 없는 투어(겨울 눈썰매)는 빈 상자 대신 제목부터 보여 준다 */}
          {hasPhotos ? <div className="tour-detail-stage">
            <ImageGallery
              key={tour.slug}
              images={tour.images}
              photos={tour.photos}
              title={title}
              isNight={tour.isNightTour}
              language={language}
              emptyLabel={copy.imageUnavailable}
              nightLabel={copy.nightTourLabel}
            />
            {galleryHasKoglPhoto(tour.images, tour.photos) && (
              <div className="mt-2">
                <KoglPhotoCredit language={language} />
              </div>
            )}
          </div> : <div className="h-6" aria-hidden />}

          <header className="tour-detail-masthead" data-testid="tour-detail-ready">
            <div className="tour-detail-masthead-copy">
              <p className="ec-eyebrow">{copy.documentLabel} · {region}</p>
              <div className="tour-detail-title-row">
                <h1 className="ec-display mt-4" data-testid="tour-detail-heading">{title}</h1>
                <span className="tour-detail-wishlist">
                  <WishlistToggle
                    productId={tour.id}
                    productType="tour"
                    name={title}
                    priceUSD={tour.priceFrom}
                    thumbnailUrl={tour.thumbnail}
                    href={`/tours/${tour.slug}`}
                    size={22}
                  />
                </span>
              </div>
              <p className="ec-body tour-detail-masthead-summary">{summary}</p>
            </div>
            {tour.suitability && <SuitabilityChips suitability={tour.suitability} language={language} />}
          </header>

          {source === 'static' && error && (
            <div className="tour-detail-partial" data-testid="tour-detail-partial" role="status">
              <AlertTriangle className="h-5 w-5" aria-hidden />
              <div><strong className="text-ec-ink">{copy.partialTitle}</strong><p className="ec-body-sm mt-1">{copy.partialBody}</p></div>
            </div>
          )}

          <section className="tour-detail-facts" aria-label={copy.factsLabel}>
            <div>
              <p className="ec-eyebrow">{copy.factsLabel}</p>
              <div className="tour-detail-facts-list">
                <div className="tour-detail-fact"><Clock className="h-5 w-5" /><strong>{durationLabel}</strong></div>
                <div className="tour-detail-fact"><Users className="h-5 w-5" /><strong>{t.vehicle?.[VEHICLE_KEY[tour.vehicleType]] || VEHICLE_FALLBACK[tour.vehicleType]}</strong></div>
                <div className="tour-detail-fact"><Languages className="h-5 w-5" /><span><strong>{copy.driverLanguagesLabel}</strong><br />{((tour.driverLanguages && tour.driverLanguages.length > 0) ? tour.driverLanguages : (['en'] as DriverLanguage[])).map((driverLanguage) => DRIVER_LANG_LABEL[driverLanguage]).join(' · ')}</span></div>
                {(resolvedRating.reviewSource === 'internal' || import.meta.env.VITE_FEATURE_REAL_TOUR_RATINGS === 'true') && resolvedRating.rating && resolvedRating.rating > 0 && (
                  <div className="tour-detail-fact"><Star className="h-5 w-5" /><strong>{resolvedRating.rating.toFixed(1)}{resolvedRating.reviewCount ? ` (${resolvedRating.reviewCount})` : ''}</strong></div>
                )}
              </div>
            </div>
            {/* MRT 벤치마킹 P1 — grounded 신뢰 조건 3종 (사진 → 상품 정보 → 조건 순서) */}
            <div className="tour-detail-conditions" data-testid="tour-detail-trust-badges">
              <span className="tour-detail-condition"><ShieldCheck className="h-4 w-4" />{freeCancelBadge}</span>
              <span className="tour-detail-condition"><CalendarCheck className="h-4 w-4" />{instantConfirmBadge}</span>
              <span className="tour-detail-condition"><CreditCard className="h-4 w-4" />{paypalLabel}</span>
            </div>
          </section>

          <TourSectionTabs tabs={sectionTabs} ariaLabel={copy.documentLabel} />

          <div className="tour-detail-content-grid">
            <article className="tour-detail-article">
              <section id="highlights" className="tour-detail-section">
                <h2 className="ec-h2 tour-detail-section-heading">{highlightTitle}</h2>
                <ul className="tour-detail-highlights">
                  {showTowerNotice && (
                    <li className="tour-detail-highlight">
                      <CheckCircle2 className="h-5 w-5 shrink-0" />
                      <span>{TOWER_NOTICE[language]} {TOWER_ACCESS[language]}</span>
                    </li>
                  )}
                  {tour.highlights.map((highlight, index) => (
                    showTowerNotice && oldTowerHighlight.includes(txt(highlight.text, language)) ? null :
                    <li key={index} className="tour-detail-highlight"><CheckCircle2 className="h-5 w-5 shrink-0" /><span>{txt(highlight.text, language)}</span></li>
                  ))}
                </ul>
              </section>

              <section id="overview" className="tour-detail-section">
                <h2 className="ec-h2 tour-detail-section-heading">{overviewTitle}</h2>
                <p className="ec-body ec-measure">{description}</p>
                {isSharedTour(tour) && (
                  <ul data-testid="tour-detail-shared-notes" className="ec-body ec-measure mt-4 list-disc space-y-1 pl-5">
                    {sharedTourNotes(tour.minPax!).map((note) => <li key={note.en}>{pick(note, language)}</li>)}
                  </ul>
                )}
              </section>

              {tour.video_embed_url && (
                <section className="tour-detail-section">
                  <iframe src={tour.video_embed_url} className="tour-detail-video" title={title} allow="accelerometer; clipboard-write; encrypted-media; picture-in-picture" allowFullScreen loading="lazy" />
                </section>
              )}

              <section id="included" className="tour-detail-section">
                <IncludedExcluded language={language} sharedVehicle={isSharedTour(tour)} includedExtra={tour.included} excludedExtra={tour.excluded} excludedExtraKeys={tour.durationDays === 1 ? ['tourDetail.airportPickup'] : []} />
              </section>

              <section id="itinerary" className="tour-detail-section">
                <h2 className="ec-h2 tour-detail-section-heading">{itineraryTitle}</h2>
                {tour.stops && tour.stops.length > 0 ? (
                  <>
                    <TourRouteSummary tour={tour} language={language} />
                    <TourStopMap stops={tour.stops} language={language} title={itineraryTitle} showStopTimes={timingIsReliable} />
                    <TourStopList showTowerNotice={showTowerNotice} stops={tour.stops} language={language} timingIsReliable={timingIsReliable} />
                  </>
                ) : (
                  <div className="tour-detail-empty-itinerary" data-testid="tour-itinerary-empty">
                    <EcEmpty title={copy.itineraryEmptyTitle} body={copy.itineraryEmptyBody} />
                  </div>
                )}
              </section>

              <TourSceneSection tourId={tour.id} language={language} />

              <TourCancellationSection language={language} />

              {tour.meeting_point && <MeetingPointCard meeting_point={tour.meeting_point} language={language} />}
              <TourExtraInfo whatToBring={tour.what_to_bring} importantInfo={tour.important_info} suitabilityNotes={tour.suitability?.notes} language={language} />
              {tour.faqs && tour.faqs.length > 0 && <TourFAQ faqs={tour.faqs} language={language} />}
            </article>

            {relatedTours.length > 0 && (
              <section className="tour-detail-section tour-detail-related-section">
                <h2 className="ec-h2 tour-detail-section-heading">{copy.relatedToursLabel}</h2>
                <div className="tour-detail-related-grid">
                  {relatedTours.map((relatedTour) => (
                    <div key={relatedTour.id} onClickCapture={() => trackTourRelatedClick(relatedTour.id)}>
                      <TourCard tour={relatedTour} language={language} />
                    </div>
                  ))}
                </div>
                {relatedTours.some((relatedTour) => isKoglType1Photo(relatedTour.thumbnail)) && (
                  <div className="mt-3">
                    <KoglPhotoCredit language={language} />
                  </div>
                )}
              </section>
            )}

            {hotels.length > 0 && (
              <section className="tour-detail-section tour-detail-hotel-section">
                <div className="tour-detail-hotel-heading">
                  <div><h2 className="ec-h2">{hotelTitle}</h2><p className="ec-body-sm mt-2">{hotelSub}</p></div>
                  <span className="ec-chip">Trip.com</span>
                </div>
                <div className="tour-detail-hotel-grid">
                  {hotels.map((hotel) => {
                    const location = hotel.location[language] || hotel.location.en;
                    return (
                      <AffiliateCard key={hotel.id} payload={{ product: 'hotel', placement: 'tour_detail_hotels', language, city: String(hotel.region || '').toLowerCase(), linkKey: hotel.id }}>
                        <a href={hotel.affiliateUrl} target="_blank" rel="noopener noreferrer sponsored" onClick={() => trackAffiliateClick({ product: 'hotel', placement: 'tour_detail_hotels', language, city: String(hotel.region || '').toLowerCase(), linkKey: hotel.id })} className="tour-detail-hotel-card">
                          <div className="tour-detail-hotel-media"><div className="tour-detail-hotel-fallback" aria-hidden>{hotel.region}</div>{/* 확인된 호텔 사진이 없다(여러 호텔이 같은 그림 두 장을 나눠 썼다) — 지역 이름만 보인다(2026-12-23) */}{hotel.badge && <span className="ec-chip tour-detail-hotel-badge">{hotel.badge[language] || hotel.badge.en}</span>}</div>
                          <div className="tour-detail-hotel-body">
                            <h3 className="text-base font-bold leading-snug text-ec-ink">{hotel.name}</h3><p className="text-sm text-ec-ink-3">{location}</p>
                            {/* 별점, 후기 수, 1박 가격은 코드에 손으로 적어 둔 옛 값이라 보이지 않는다 — 지금 값은 Trip.com 화면에서(2026-12-23) */}
                            <span className="tour-detail-hotel-action"><ExternalLink className="h-4 w-4" />{hotelBtn}</span>
                          </div>
                        </a>
                      </AffiliateCard>
                    );
                  })}
                </div>
                <p className="mt-3 text-center text-xs text-ec-ink-3">{hotelDiscl}</p>
              </section>
            )}
          </div>

          <section id="reviews" className="tour-detail-reviews">
            {resolvedRating.rating && resolvedRating.reviewCount && (
              <div className="tour-detail-rating-summary">
                <Star className="h-6 w-6" /><div><div className="flex flex-wrap items-center gap-2"><strong className="ec-figure text-xl">{resolvedRating.rating.toFixed(1)}</strong><span className="ec-body-sm">{language === 'ko' ? `${resolvedRating.reviewCount}개 리뷰` : language === 'ja' ? `${resolvedRating.reviewCount}件のレビュー` : language === 'zh' ? `${resolvedRating.reviewCount}条评论` : `${resolvedRating.reviewCount} reviews`}</span>{resolvedRating.externalUrl ? <a href={resolvedRating.externalUrl} target="_blank" rel="noopener noreferrer" className="tour-detail-rating-source">Google ↗</a> : <span className="tour-detail-rating-source">{resolvedRating.reviewSource === 'google' ? 'Google' : language === 'ko' ? '자체 집계' : language === 'ja' ? '自社集計' : language === 'zh' ? '内部统计' : 'Internal'}</span>}</div></div>
              </div>
            )}
            <ReviewList targetType="tour" targetId={slug || ''} surface="paper" />
          </section>
        </div>
      </main>

      {/* ── 하단 고정 CTA 바 ── */}
      <div
        className="tour-detail-booking-bar fixed bottom-14 md:bottom-0 left-0 right-0 z-50"
        data-testid="tour-detail-booking-bar"
      >
        <div className="tour-detail-booking-inner">
          <div className="tour-detail-booking-meta" data-testid="tour-detail-booking-meta">
            {/* No Hidden Fees + PayPal 배지 */}
            <div className="tour-detail-booking-trust">
              <span className="tour-detail-booking-trust-item">
                <ShieldCheck aria-hidden />
                <span data-testid="tour-detail-trust-fees" className="tour-detail-booking-fees">
                  {noHiddenFees}
                </span>
              </span>
              <span className="tour-detail-booking-trust-item">
                <CreditCard aria-hidden />
                <span data-testid="tour-detail-trust-paypal" className="tour-detail-booking-paypal">
                  {paypalLabel}
                </span>
              </span>
            </div>

            {/* PR-R (2026-05-08): 예약 마감 정책 안내 — 가격 카드 위에 한 줄 */}
            <p data-testid="tour-detail-cutoff-note" className="tour-detail-booking-cutoff">📅 {cutoffNote}</p>
          </div>

          {/* 가격 + 예약 버튼 */}
          <div className="tour-detail-booking-row">
            <div className="tour-detail-booking-price" data-testid="tour-detail-booking-price">
              <p className="tour-detail-booking-amount">
                <span className="tour-detail-booking-from">{fromLabel}</span>
                <strong>${tour.priceFrom.toLocaleString()}</strong>
                <span className="tour-detail-booking-unit">USD</span>
                {tour.priceUnit === 'per_person' && (
                  <span className="tour-detail-booking-unit">
                    {language === 'ko' ? '/인' : language === 'ja' ? '/人' : language === 'zh' ? '/人' : '/person'}
                  </span>
                )}
              </p>
              <RefundPolicyModal
                language={language}
                trigger={
                  <button className="tour-detail-booking-refund">
                    {language === 'ko' ? '취소·환불 정책' : language === 'ja' ? 'キャンセル・返金' : language === 'zh' ? '取消政策' : 'Cancellation policy'}
                  </button>
                }
              />
            </div>
            <TourBookingDialog
              tour={tour}
              language={language}
              trigger={
                <button
                  type="button"
                  className="ec-btn ec-btn-primary tour-detail-booking-cta"
                  data-testid="tour-detail-book-cta"
                  onClick={() => trackBookNow('tour')}
                >
                  <CalendarCheck aria-hidden />
                  {bookLabel}
                </button>
              }
            />
          </div>
        </div>
      </div>
    </TourDetailShell>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 이미지 갤러리 컴포넌트 (터치/클릭 슬라이더)
// ─────────────────────────────────────────────────────────────────────────────
interface ImageGalleryProps {
  images: string[];
  /** 어드민 투어 photos[] (webp variants 보유) — 있으면 images 대신 srcset 렌더 */
  photos?: TourPhoto[];
  title: string;
  isNight?: boolean;
  language: Language;
  emptyLabel: string;
  nightLabel: string;
}

function ImageGallery({ images, photos, title, isNight, language, emptyLabel, nightLabel }: ImageGalleryProps) {
  const { t } = useLanguage();
  const [current, setCurrent] = useState(0);
  const [touchStartX, setTouchStartX] = useState(0);
  const slides = buildGallerySlides(images, photos);
  const total = slides.length;

  const prev = () => {
    if (total < 2) return;
    setCurrent((currentIndex) => (currentIndex - 1 + total) % total);
  };
  const next = () => {
    if (total < 2) return;
    setCurrent((currentIndex) => (currentIndex + 1) % total);
  };

  const handleTouchStart = (e: React.TouchEvent) => setTouchStartX(e.touches[0].clientX);
  const handleTouchEnd = (e: React.TouchEvent) => {
    const diff = touchStartX - e.changedTouches[0].clientX;
    if (Math.abs(diff) <= 40) return;
    if (diff > 0) next();
    else prev();
  };

  return (
    <div
      className="tour-detail-gallery"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      role="region"
      aria-label={title}
      aria-roledescription={language === 'ko' ? '이미지 슬라이드' : language === 'ja' ? '画像スライド' : language === 'zh' ? '图片轮播' : 'image carousel'}
    >
      {/* 슬라이드 이미지들 — srcSet 은 variants 있는 photos[] 일 때만 (없으면 omit) */}
      {slides.length === 0 && <div className="tour-detail-gallery-empty"><Package className="h-5 w-5" />{emptyLabel}</div>}
      {slides.map((slide, i) => (
        <div
          key={i}
          className="tour-detail-gallery-slide"
          style={{ opacity: i === current ? 1 : 0, pointerEvents: i === current ? 'auto' : 'none' }}
          aria-hidden={i !== current}
        >
          <img
            {...galleryPhoto(slide, i)}
            alt={`${title} ${i + 1}`}
            loading={i === 0 ? 'eager' : 'lazy'}
          />
        </div>
      ))}

      {/* 나이트투어 뱃지 */}
      {isNight && (
        <div className="tour-detail-gallery-badge">
          <Moon className="h-4 w-4 text-ec-brand" />
          <span>{nightLabel}</span>
        </div>
      )}

      {/* 좌우 화살표 (이미지 2장 이상일 때만) */}
      {total > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            className="tour-detail-gallery-control tour-detail-gallery-control-prev"
            aria-label={t.a11y?.previousImage || 'Previous image'}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={next}
            className="tour-detail-gallery-control tour-detail-gallery-control-next"
            aria-label={t.a11y?.nextImage || 'Next image'}
          >
            <ChevronRight className="h-5 w-5" />
          </button>

          {/* 하단 인디케이터 점 — slides 기준(2026-07-17: photos[] 만 있는 admin 투어에서 images 기준이면 점 0개/개수 불일치) */}
          <div className="tour-detail-gallery-dots">
            {slides.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setCurrent(i)}
                className="tour-detail-gallery-dot"
                aria-current={i === current}
                aria-label={`${t.a11y?.goToImage || 'Go to image'} ${i + 1}`}
              ><span className="tour-detail-gallery-dot-mark" aria-hidden /></button>
            ))}
          </div>

          {/* 카운터 (우상단) */}
          <div className="tour-detail-gallery-count">
            {current + 1} / {total}
          </div>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TourExtraInfo — 준비물 / 중요 정보 / 적합성 안내 accordion
// (Phase 1, 2026-05-19) — 데이터 있는 항목만 렌더
// ─────────────────────────────────────────────────────────────────────────────
function TourExtraInfo({
  whatToBring, importantInfo, suitabilityNotes, language,
}: {
  whatToBring?: I18nString;
  importantInfo?: I18nString;
  suitabilityNotes?: I18nString;
  language: Language;
}) {
  const items: Array<{ key: string; icon: string; titleByLang: Record<Language, string>; content: string }> = [];

  const getText = (f: I18nString | undefined): string => f ? (f[language] || f.en || f.ko || '') : '';

  const importantTxt = getText(importantInfo);
  if (importantTxt) {
    items.push({
      key: 'important',
      icon: '⚠️',
      titleByLang: { ko: '중요 안내', en: 'Important info', ja: '重要なお知らせ', zh: '重要信息' },
      content: importantTxt,
    });
  }

  const whatToBringTxt = getText(whatToBring);
  if (whatToBringTxt) {
    items.push({
      key: 'what-to-bring',
      icon: '🎒',
      titleByLang: { ko: '준비물', en: 'What to bring', ja: '持ち物', zh: '携带物品' },
      content: whatToBringTxt,
    });
  }

  const suitNotesTxt = getText(suitabilityNotes);
  if (suitNotesTxt) {
    items.push({
      key: 'suitability',
      icon: '🧭',
      titleByLang: { ko: '적합성 안내', en: 'Suitability notes', ja: '適性に関するご案内', zh: '适合人群说明' },
      content: suitNotesTxt,
    });
  }

  if (items.length === 0) return null;

  return (
    <section className="tour-detail-section">
      <div className="space-y-2">
        {items.map((item) => (
          <ExtraInfoItem key={item.key} item={item} language={language} />
        ))}
      </div>
    </section>
  );
}

function ExtraInfoItem({
  item, language,
}: {
  item: { key: string; icon: string; titleByLang: Record<Language, string>; content: string };
  language: Language;
}) {
  const [open, setOpen] = useState(false);
  const title = item.titleByLang[language] || item.titleByLang.en;

  return (
    <div className="tour-detail-extra-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="tour-detail-accordion-button"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-ec-ink">
          <span aria-hidden>{item.icon}</span>
          {title}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ec-ink-3 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="border-t border-ec-line px-4 pb-4 pt-3">
          <p className="whitespace-pre-line text-sm leading-relaxed text-ec-ink-2">
            {item.content}
          </p>
        </div>
      )}
    </div>
  );
}
