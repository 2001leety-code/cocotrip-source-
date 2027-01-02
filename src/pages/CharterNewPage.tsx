// CharterNewPage — 위저드 기반 신규 차터 견적/예약 플로우.
// wizard.onComplete → 결제 패널 전환 (PayPalBookingButton 또는 WhatsApp 견적 요청)
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Sparkles, MessageCircle, Pencil } from 'lucide-react';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { useLanguage } from '@/hooks/useLanguage';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuth } from '@/hooks/useAuth';
import { usePageMeta } from '@/hooks/usePageMeta';
import { CharterWizard } from '@/components/charter/CharterWizard';
import { charterDraft } from '@/components/charter/charterSnapshotContent';
import { sameFlight } from '@/lib/sameFlight';
import { CharterIntroModal } from '@/components/CharterIntroModal';
import { CharterSeoInfo } from '@/components/charter/CharterSeoInfo';
import { ConcertVanSection } from '@/components/ConcertVanSection';
import { resolveProductType } from '@/components/charter/resolveProductType';
import { dispatchArea } from '../../api/_shared/dispatch-area.js';
import { charterStep5Missing, STEP5_FIELD_LABEL, STEP5_MISSING_TITLE } from '@/components/charter/charterStep5Missing';
import { expireLookup, forBooking, withArrival } from '@/components/charter/flightLookup';
import { buildCharterCartItem, charterDropoffPlace, charterPickupPlace } from '@/components/charter/charterCartItem';
import { charterAirportDetails, charterGuestMemo } from '@/components/charter/charterGuestMemo';
import { CartAddButton } from '@/components/CartButton';
import { isFeatureFlagOn } from '@/lib/featureFlag';
import { EditFieldModal } from '@/components/charter/ReviewEditModals';
import type { EditFieldSpec } from '@/components/charter/ReviewEditModals';
import { getWizardI18n, paxWithUnit, serviceModeLabel, STOPS_QUOTE_NOTE } from '@/components/charter/wizard-i18n';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { hasStops, useCharterRouteKm } from '@/lib/charterRouteKm';
import type { WizardState } from '@/components/charter/types';
import { buildCharterPrefill } from '@/components/charter/charterQueryPrefill';
import { charterAddOnMemo, charterStopsMemo, deriveNightFromPickup } from '@/lib/charterExtras';
import { AIRPORTS_CATALOG, CITIES_CATALOG, VEHICLE_TYPES } from '@/data/charterPricing';
// 🔴 2026-07-30: 결제 패널 금액에서 `formatPrice`(표시환율 1430)를 걷어냈다. 같은 화면에
//   표시환율과 청구환율이 섞여 있으면 이번 사고($87 vs $89)가 그대로 재발한다.
import { charterUsdFromKrw, formatCharterKrwUsd } from '@/lib/charterUsd';
import { EstimateConsentBox } from '@/components/charter/EstimateConsentBox';
import { ESTIMATE_POLICY_VERSION, type EstimateConsentUpdate } from '@/lib/estimateConsent';
import { saveWizardSnapshot } from '@/hooks/useWizardPersistence';
import { isTripButton, useTripExpiry } from '@/lib/tripExpiry';
import { AwayCover } from '@/components/charter/AwayCover';
import { guardianMemoLine, type GuardianConsent } from '@/lib/guardianConsent';
import { originCodeLabel, resolveDestinationKeyLabel } from '@/components/charter/destinationDisplayLabels';
import { customerThemeClass } from '@/lib/customerNight';
import { PageHead, type HeadPhoto } from '@/components/page-head/PageHead';
import '@/lib/creamFonts';
import '@/styles/editorial-charter-funnel.css';
import { CONCERT_VAN_ON } from '@/lib/concertVanFlag';
import '@/styles/cream-page.css';
import '@/styles/cream-charter-funnel.css';
import { WHATSAPP_URL } from '@/lib/contact';

// Our own van, cut above the number plate (public/page-heads/ASSET-SOURCES.md).
const CHARTER_HEAD_PHOTO: HeadPhoto = {
  src: '/page-heads/staria-1050.webp',
  srcSet: '/page-heads/staria-640.webp 640w, /page-heads/staria-960.webp 960w, /page-heads/staria-1050.webp 1050w',
  width: 1050,
  height: 532,
  focus390: '50% 40%',
  focus1280: '50% 25%',
  kogl: false,
};

import type { PayWindow } from '@/components/PayPalBookingButton';
const PayPalBookingButton = lazy(() => import('@/components/PayPalBookingButton').then(({ PayPalBookingButton }) => ({ default: PayPalBookingButton })));
const RefundPolicyModal = lazy(() => import('@/components/tours/RefundPolicyModal').then(({ RefundPolicyModal }) => ({ default: RefundPolicyModal })));

export default function CharterNewPage() {
  const { language, t, changeLanguage } = useLanguage();
  const isMobile = useIsMobile();
  const [params] = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const uid = user?.uid || '';
  const [completedState, setCompletedState] = useState<WizardState | null>(null);
  // 2026-12-23: 결제 화면에서 "수정"을 누르면 위저드가 새로 열려 고른 것이 모두 사라졌다 → 여정은 돌려준다.
  //   이어하기 저장본과 똑같이 연락처·주소는 빼고(charterDraft) 다시 적게 한다 — 자리를 뜬 손님 다음에 온 손님에게 보이지 않게.
  const [returning, setReturning] = useState<ComponentProps<typeof CharterWizard>['returning']>(null);
  // 손님이 마지막으로 손댄 때 — 위저드에서 결제 화면으로, 다시 위저드로 이어 간다.
  const [changedAt, setChangedAt] = useState(0);
  // 2026-06-30 트립닷컴식 예약정보 (SMS 인증 제거 운영자) — 위저드 Step 5 의 약관 동의 결과.
  //   WizardState(스냅샷)에 안 넣고 별도 보관(매 결제마다 재동의). 결제 패널 → PayPalBookingButton 전달.
  const [consent, setConsent] = useState<{ termsAgreed: boolean; marketingConsent: boolean; guardian?: GuardianConsent | null }>({ termsAgreed: false, marketingConsent: false });

  const patchCompleted = useCallback((patch: Partial<WizardState>) => setCompletedState((prev) => (prev ? { ...prev, ...patch } : prev)), []);
  // "수정" — 여정만 들고 위저드로 돌아간다.
  const backToWizard = (state: WizardState) => {
    const { step, ...values } = charterDraft(state, 5);
    setReturning({ values, step, ts: changedAt });
    setCompletedState(null); setConsent({ termsAgreed: false, marketingConsent: false });
  };
  // 2026-12-29: 결제 화면에서 계정이 바뀌거나 로그아웃하면 앞사람의 연락처로 결제되지 않게 "수정"과 같은 길로 돌려보낸다.
  //   돈을 처리하는 중이거나 결과 창이 떠 있으면 끝난 뒤에 한다. 위저드가 떠 있을 때는 위저드가 스스로 비운다.
  const [payWindow, setPayWindow] = useState<PayWindow>(null);
  const showPayWindow = useCallback((w: PayWindow) => setPayWindow(() => w), []); // 값이 닫기 함수일 수 있다 — 그대로 넣으면 바로 실행된다
  const [contactUid, setContactUid] = useState(uid);
  if (!authLoading && contactUid !== uid && payWindow === null) {
    setContactUid(uid);
    if (contactUid && completedState) backToWizard(completedState);
  }

  usePageMeta({
    title: t.pageMeta?.charterNew?.title ?? 'Charter Quote — Private Car in Korea',
    description: t.pageMeta?.charterNew?.description ?? 'Private chauffeur for airport transfer, day tours, and multi-day intercity. 6-step instant quote.',
    ogImage: '/share-seoul-palace.jpg',
  });

  // 24시간이 지나면 어느 화면에 있든 이 페이지가 들고 있는 여정·연락처를 모두 버리고 위저드 첫 화면으로 돌아간다.
  const onExpire = useCallback(() => {
    setCompletedState(null); setReturning(null);
    setConsent({ termsAgreed: false, marketingConsent: false });
  }, []);

  const i18n = getWizardI18n(language);

  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  const backLabel = ((t as Record<string, unknown>).charterPage as Record<string, string> | undefined)?.backToHome || 'Home';

  // Cream page: the payment panel replaces the long wizard, so start at its top with the focus
  // on the title, and the same on the way back (scroll list no. 10). Night stays as it was.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const paying = completedState !== null;
  const wasPaying = useRef(paying);
  useEffect(() => {
    if (cream && wasPaying.current !== paying) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      titleRef.current?.focus({ preventScroll: true });
    }
    wasPaying.current = paying;
  }, [cream, paying]);

  // ── Query prefill ──
  // 지원 포맷:
  //   /charter?origin=ICN&service=airport_transfer&destinationKey=seoul-central
  //   /charter?service=day_tour&destinationKey=dmz                 (최신, CharterCTA가 사용)
  //   /charter?tour=dmz                                             (레거시: tour 값이 패키지 key면 day_tour로 자동 해석)
  //   …&pax=4 는 인원 단계의 어른 수와 추천 차까지 채운다.
  // ⚠️ buildCharterPrefill 은 값이 있는 키만 반환한다 — 빈 진입에서 항상 4키를 넣으면
  //    CharterWizard 의 resume(이어서하기) modal 억제 로직이 영구 발동하는 버그. 상세 주석은 helper 참고.
  const initial = useMemo<Partial<WizardState>>(() => buildCharterPrefill(params), [params]);

  return (
    // 2026-10-07 customer night: 모바일도 라이트 셸(cocotrip-mobile-charter) 대신 데스크톱과 같은 다크 위저드.
    // `.ec-charter` 는 customer-night.css 의 차터 전용 팔레트 매핑 스코프 — 표현만, 로직 무변경.
    <div className={`ec-charter ${isMobile ? 'm-page' : 'min-h-screen'}`} style={{ background: 'var(--charter-ground, #0a0b14)' }}>
      <Header language={language} t={t} onLanguageChange={changeLanguage} />

      {cream ? (
        <PageHead language={language} photo={CHARTER_HEAD_PHOTO}>
          <Link to="/" className="charter-funnel-back"><ArrowLeft aria-hidden="true" />{backLabel}</Link>
          <div className="charter-funnel-badge">{completedState ? i18n.heroBadgePayment : i18n.heroBadgeNew}</div>
          <h1 ref={titleRef} tabIndex={-1} className="ph-title">{completedState ? i18n.heroTitlePayment : i18n.heroTitleWizard}</h1>
          <p className="ph-lead">{completedState ? i18n.heroSubtitlePayment : i18n.heroSubtitleWizard}</p>
          {!completedState && <div className="ph-actions"><CharterIntroModal /></div>}
        </PageHead>
      ) : (
      <section className="charter-funnel-introduction px-4 pb-3 pt-3 text-white sm:px-0 sm:pb-8 sm:pt-24" style={{ background: '#0a0b14' }}>
        <div className="mx-auto max-w-6xl px-4 py-4 sm:py-0">
          <Link to="/" className="charter-funnel-back mb-3 inline-flex items-center gap-1.5 text-xs text-white/55 transition-colors hover:text-white/60 sm:mb-5">
            <ArrowLeft className="w-3.5 h-3.5" />{backLabel}
          </Link>
          <div className="charter-funnel-badge mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#B668FC]/35 bg-[#B668FC]/08 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#B668FC] sm:mb-4 sm:px-3 sm:text-[11px]">
            <Sparkles className="w-3.5 h-3.5" /> {completedState ? i18n.heroBadgePayment : i18n.heroBadgeNew}
          </div>
          <h1 className="ec-display charter-funnel-title mb-1 sm:mb-2">
            {completedState ? i18n.heroTitlePayment : i18n.heroTitleWizard}
          </h1>
          <p className="charter-funnel-lead text-xs text-white/50 sm:text-sm">
            {completedState ? i18n.heroSubtitlePayment : i18n.heroSubtitleWizard}
          </p>
          {/* 이용 방법은 자동으로 띄우지 않고 원하는 사람만 연다 (2026-08-01, CharterIntroModal 주석 참조).
              결제 단계(completedState)에서는 견적 안내가 의미 없으므로 숨긴다. */}
          {!completedState && <div className="mt-3"><CharterIntroModal /></div>}
        </div>
      </section>
      )}

      <main className={`mx-auto max-w-6xl px-4 ${isMobile ? 'pb-8' : 'pb-20'}`}>
        {!completedState ? (
          <Suspense fallback={<div role="status" aria-live="polite" className="py-8 text-center text-sm text-white/60">{t.planner.loading}</div>}>
            <CharterWizard
              initialState={initial}
              returning={returning}
              onExpire={onExpire}
              onComplete={(state, c, at) => {
                setCompletedState(state);
                setChangedAt(at || Date.now());
                setConsent(c ?? { termsAgreed: false, marketingConsent: false });
              }}
              language={(['ko','en','ja','zh'].includes(language) ? language : 'en') as 'ko' | 'en' | 'ja' | 'zh'}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<div role="status" aria-live="polite" className="py-8 text-center text-sm text-white/60">{t.planner.loading}</div>}>
            <PaymentPanel
              state={completedState}
              consent={consent}
              userEmail={user?.email ?? ''}
              language={language as 'ko' | 'en' | 'ja' | 'zh'}
              paypalRetryLabel={t.planner.paypalRetry}
              onBack={() => backToWizard(completedState)}
              onPayWindow={showPayWindow}
              payWindowOpen={payWindow !== null}
              onPatchState={patchCompleted}
              changedAt={changedAt}
              onExpire={onExpire}
              onTouchedAt={setChangedAt}
            />
            <AwayCover on language={language} onStartNew={onExpire} />
          </Suspense>
        )}

        {/* 공연 전용 밴 (2026-12-20) — 이 상품을 파는 곳은 여기 하나(/charter#concert-van). 위저드와 값·규칙이 다른 별도 상품이다. */}
        {/* 꺼짐이 기본(운영자 2026-12-21) — VITE_FEATURE_CONCERT_VAN=true 일 때만 보인다(src/lib/concertVanFlag.ts). */}
        {CONCERT_VAN_ON && !completedState && <ConcertVanSection userEmail={user?.email || ''} />}

        {/* 공개 정보(서비스·가격 기준·차량·예약 절차·FAQ·사업자 정보) — 2026-07-30.
            위저드는 상호작용이라 무JS 크롤러에게 보이지 않는다. `/charter` 를 sitemap·프리렌더에
            넣으면서 이 페이지가 검색에 내놓을 고유 본문이 필요해졌다. 손님에게도 결제 전에
            알아야 하는 내용(포함/불포함·취소 규정·마감)이라 화면에도 그대로 보인다. */}
        {!completedState && <CharterSeoInfo language={language} t={t} />}

      </main>

      <Footer t={t} />
    </div>
  );
}

// 요금표에 없는 곳 — 도로 거리로 센 금액은 보여 주되 바로 결제하지 않고 문의로 잇는다.
const ASK_TO_BOOK: Record<'ko' | 'en' | 'ja' | 'zh', { label: string; note: string }> = {
  ko: { label: '예상 요금', note: '요금표에 없는 곳이라 바로 결제하지 않습니다. WhatsApp으로 보내 주시면 요금을 확인해 예약을 도와드립니다.' },
  en: { label: 'Estimated fare', note: 'This place is not on our fare list, so you cannot pay online yet. Send us a WhatsApp message and we will confirm the fare and help you book.' },
  ja: { label: '概算料金', note: '料金表にない場所のため、オンライン決済はまだできません。WhatsAppでご連絡いただければ、料金を確認してご予約をお手伝いします。' },
  zh: { label: '预估费用', note: '该地点不在价目表中，暂不能在线支付。请通过 WhatsApp 联系我们，我们会确认费用并协助您预订。' },
};

// ─────────────────────────────────────────────────────────
function PaymentPanel({
  state: draft, consent, userEmail, language, paypalRetryLabel, onBack, onPatchState, changedAt, onExpire, onTouchedAt, onPayWindow, payWindowOpen,
}: {
  state: WizardState;
  /** 2026-06-30 트립닷컴식 예약정보 (SMS 인증 제거 운영자) — 위저드 Step 5 의 약관 동의 결과 (PayPalBookingButton 으로 전달). */
  consent: { termsAgreed: boolean; marketingConsent: boolean; guardian?: GuardianConsent | null };
  userEmail: string;
  language: 'ko' | 'en' | 'ja' | 'zh';
  /** PayPal SDK 오류 패널의 재시도 버튼 레이블 (t.planner.paypalRetry). */
  paypalRetryLabel: string;
  onBack: () => void;
  onPatchState: (patch: Partial<WizardState>) => void;
  changedAt: number;
  onExpire: () => void;
  onTouchedAt: (now: number) => void;
  onPayWindow: (w: PayWindow) => void;
  payWindowOpen: boolean;
}) {
  const i18n = getWizardI18n(language);
  const state = useMemo(() => forBooking(draft), [draft]);
  // 2027-01-02: 조회가 채운 시각·터미널은 결제 화면에 머무는 동안에도 기한이 지난다 → 비우고 알린다.
  //   주문이 열려 있거나 처리 중이거나 결과를 모르면(같은 주문 확인을 기다린다), 또는 QR 안내를 열었으면(이미 보냈을 수 있다) 건드리지 않는다. 새 결제·장바구니 담기는 누를 때 다시 본다(잠든 폰은 타이머가 늦다).
  const [orderOpen, setOrderOpen] = useState(false);
  const [qrOpened, setQrOpened] = useState(false);
  const onOrderState = useCallback((s: { open: boolean; locked: boolean; unresolved?: boolean }) => setOrderOpen(s.open || s.locked || !!s.unresolved), []);
  const lookupHeld = orderOpen || qrOpened || payWindowOpen;
  useEffect(() => {
    const at = draft.flightLookupExpiresAt;
    if (!at || lookupHeld) return;
    const timer = window.setTimeout(() => onPatchState(expireLookup(draft, at)), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(timer);
  }, [draft, lookupHeld, onPatchState]);
  const lookupStillGood = () => {
    const checked = expireLookup(draft);
    if (checked === draft) return true;
    onPatchState(checked);
    return checked.flightLookupExpiresAt !== 0;
  };
  const onTouch = useTripExpiry(changedAt, onTouchedAt, onExpire);
  // 결제 단추(동의 칸·쿠폰·QR 포함)를 손대면 그때부터 다시 24시간 — 결제하는 도중에 화면이 치워지지 않는다.
  const readOnlyClick = useRef<Event | null>(null); // 읽기만 하는 창(취소 규정)을 누른 것
  // FEATURE_CHARTER_WAYPOINTS: 경유지 경로 km + 결제 body 좌표. 무경유/플래그OFF = null(무영향).
  //   resolveProductType/useQuoteCalculator 에 routeKm 주입 → 표시가==청구가. routeCoords 는 결제 body 로.
  const { routeKm, routeCoords } = useCharterRouteKm(state);
  const resolved = resolveProductType(state, { routeKm });
  // 도시 이동·여러 날에 들르는 곳을 넣었나(다른 서비스에 남은 경유지는 버린다).
  const stops = (state.service === 'transfer' || state.service === 'multi_day') && hasStops(state) ? state.waypoints || [] : [];

  // ── #1 번역: raw 코드값 → 사람이 읽는 레이블 ──
  // 서비스 타입 레이블 (4언어) — 2026-10-24: 위저드 요약과 같은 serviceModeLabel(Step2 카드 라벨 SSOT).
  //   예전 로컬 사전은 키가 'intercity' 라 실제 값 'transfer' 가 raw 로 보였다.
  const airports = AIRPORTS_CATALOG as Record<string, { name_ko: string; name_en: string; name_ja?: string; name_zh?: string }>;
  const cities   = CITIES_CATALOG   as Record<string, { name_ko: string; name_en: string; name_ja?: string; name_zh?: string }>;
  // 코드(ICN/SEL_METRO 등) → 현재 언어 레이블 반환. 없으면 코드 그대로.
  function resolveLocationLabel(code: string | null | undefined, fallback?: string | null): string {
    if (!code) return fallback ?? '-';
    if (code in airports) {
      const a = airports[code];
      if (language === 'ko') return a.name_ko;
      if (language === 'ja') return a.name_ja ?? a.name_en;
      if (language === 'zh') return a.name_zh ?? a.name_en;
      return a.name_en;
    }
    if (code in cities) {
      const c = cities[code];
      if (language === 'ko') return c.name_ko;
      if (language === 'ja') return c.name_ja ?? c.name_en;
      if (language === 'zh') return c.name_zh ?? c.name_en;
      return c.name_en;
    }
    // 카탈로그에 없으면 fallback(originCustom/destinationCustom) → 코드 순
    return fallback ?? code;
  }
  const serviceLabel = serviceModeLabel(state.service, language) || '-';
  // 2026-10-24: 출발지는 Step1 카드와 같은 이름(originCodeLabel — ja/zh 보완명) — 카탈로그 영어 폴백 대신.
  //   CUSTOM·모르는 코드는 기존처럼 originCustom → 코드 순 폴백.
  const originLabel      = state.originName || originCodeLabel(state.origin, language, state.originCustom);
  // 🔴 2026-08-19: destinationKey 는 airports/cities 카탈로그(name_ko/name_en 뿐)에 없는
  //   경우가 대부분(매트릭스 21개·공항픽업 12개·당일투어 7개 목적지 키는 카탈로그 밖) —
  //   Step3 가 이미 쓰는 destinationDisplayLabels 사전을 먼저 조회하고, 그 사전도 모르는
  //   키만 기존 resolveLocationLabel(카탈로그 → raw code) 로 폴백한다.
  const destinationLabel = state.destinationCustom
    ? state.destinationCustom
    : resolveDestinationKeyLabel(state.destinationKey, language, resolveLocationLabel(state.destinationKey));
  const vehicleKey = state.vehicle as keyof typeof VEHICLE_TYPES | undefined;
  const vehicleLabel = vehicleKey && VEHICLE_TYPES[vehicleKey]
    ? vehicleKey === 'staria'
      ? language === 'ko' ? '프리미엄 비즈니스' : language === 'ja' ? 'プレミアムビジネス' : language === 'zh' ? '高端商务' : 'Premium Business'
      : VEHICLE_TYPES[vehicleKey].name[language] ?? state.vehicle
    : state.vehicle ?? '-';
  // 위저드와 같은 훅으로 다시 센다(거리 조회 결과는 캐시). 거리를 못 잰 곳은 값이 없어 문의로 빠진다.
  const { quote } = useQuoteCalculator(state, routeKm);
  // 결제 패널 가격 — 언어와 무관하게 "₩정책가 ($실청구 USD)".
  // 🔴 2026-07-30: 이전에는 언어별 표시통화(ja=¥, zh=¥)로 환산했다. 실제 결제는 항상 PayPal
  //   USD 라서, 손님이 결제 직전에 본 숫자와 승인되는 숫자가 통화부터 달랐다. 두 숫자를
  //   같이 적으면 어느 언어에서도 참이고, 표시환율 함수가 끼어들 자리가 없다.
  const [estimateAgreed, setEstimateAgreed] = useState(false);
  // 2026-12-14: 결제 중 서버가 동의 판을 올려 거절하면, 서버가 준 지금 판·글로 바꿔 그 자리에서 다시 동의받는다.
  const [estimateConsentUpdate, setEstimateConsentUpdate] = useState<EstimateConsentUpdate | null>(null);
  // 다시 동의하면 "글이 바뀌었습니다 · 결제 안 됨" 안내만 지운다(결제 뒤까지 남으면 이미 낸 손님에게 다시 내라는 말이 된다).
  //   지금 판·글은 그대로 둔다.
  const onEstimateAgreeChange = (v: boolean) => {
    setEstimateAgreed(v);
    if (v) setEstimateConsentUpdate((u) => (u && u.notice ? { ...u, notice: '' } : u));
  };

  // PayPal-payable 가격이 우선, 없으면 wizard에서 산출한 권역/매트릭스 추정가 fallback.
  // 🔴 2026-07-18: 비-payable(estimate) 경로는 quote.subtotalKRW(옵션·필수가이드 포함 = 실제
  //   charter_custom_estimate 청구액)를 우선 — 이전엔 sprinter 공항픽업처럼 resolved.priceKRW
  //   (payable=false 지만 값 존재, 가이드비 미포함)가 이겨 헤더 표시 < 청구(2.2배) 사고.
  const estimateKRW = quote && !quote.needsCustomQuote && quote.subtotalKRW > 0 ? quote.subtotalKRW : null;
  const displayKRW = resolved.payable ? resolved.priceKRW : (estimateKRW != null ? estimateKRW : resolved.priceKRW);
  // askToBook: 표에 없는 곳을 도로 거리로 잰 값 — 금액은 보여 주되 결제 단추 대신 문의로 잇는다.
  const askToBook = !resolved.payable && estimateKRW != null && !!quote?.askToBook;
  const isEstimateOnly = !resolved.payable && estimateKRW != null && !askToBook;
  // 2026-06-11 장바구니 담기 — 결제 가능 항목만(estimate/AI플래너/비결제=null). CartAddButton 은 플래그 OFF 시 자체 null.
  // 🔴 2026-07-18: 경유지(routeKm) 견적은 cart 담기 금지 — cart 재계산(resolve-line-item)이
  //   routeCoords 를 모른 채 matrix 직선가로 회귀해 표시≠청구가 되므로 단건 결제만 허용.
  // 주문이 열려 있거나 결과를 모르면 기한을 다시 볼 수 없다 → 조회가 채운 값은 그동안 담지 않는다.
  const cartItem = lookupHeld && draft.flightLookupExpiresAt ? null : buildCharterCartItem(state, resolved, { hasRoute: routeKm != null, guardian: consent.guardian, lookupExpiresAt: draft.flightLookupExpiresAt });
  // 2026-11-22 처리방침: 예약 memo 에 만 14세 미만 동반·보호자 동의(여부·시각·문구 판)를 남긴다. 가격 키 아님.
  // 2026-12-14: 손님 요청 글 앞에 'Notes: ' — 옛 /charter(CharterPage)·장바구니와 같은 꼴. 확인 메일의 '요청 받음' 줄이 이 머리로
  //   손님 글을 알아보고(글은 안 실음), 첫 조각이 손님 글이 되어 다른 꼴로 읽히는 일도 막는다. 가격·결제 값과 무관.
  // 2026-12-19: 돈을 낸 선택 항목(가이드·팻말·카시트)을 맨 앞에 — 없으면 운영자·기사가 손님이 산 것을 모른다.
  // 2026-12-23: 손님 연락처·만나는 곳·항공편도 — itineraryData 는 예약에 저장되지 않아 운영자·기사가 볼 수 없었다. 긴 요청 글보다 앞에 둔다.
  const bookingMemo = [charterAddOnMemo(state.options), charterGuestMemo(state), charterStopsMemo(state), state.notes ? `Notes: ${state.notes}` : '', guardianMemoLine(consent.guardian)].filter(Boolean).join(' | ');

  const airportDetails = charterAirportDetails(state);
  // 아래에서 편명·날짜를 고치면 조회가 고른 터미널이 비워진다 → 다시 고를 때까지 결제를 막는다(5단계와 같은 조건). 단추는 그대로 두고 끄기만 한다 — 치우면 진행 중인 결제의 결과 화면을 잃는다.
  const terminalMissing = charterStep5Missing(state, true).includes('terminal');

  // 2026-06-11 검수 인라인 편집 — 가격무영향(이름/연락처/메모/항공편) + 가벼운 재계산(날짜/시각) 필드만.
  // 저장 → onPatchState → CharterNewPage state patch → useQuoteCalculator/resolveProductType 자동 재계산.
  // 가격구조(서비스/차종/출발/목적지)는 위저드 재진입(onBack) — payable 판정 깨짐 방지.
  // 🔒 플래그 OFF(기본) = 기존 요약 그대로(byte-identical). ON 시에만 인라인 편집/추가 필드 노출.
  const reviewEditOn = isFeatureFlagOn(import.meta.env.VITE_FEATURE_REVIEW_EDIT); // trim 방어 — env 앞 공백/탭 (2026-06-11 사고)
  const [editing, setEditing] = useState<EditFieldSpec | null>(null);
  const applyEdit = (v: string) => {
    if (!editing) return;
    if (editing.key === 'terminal') {
      const t = /^(?:t|terminal)?\s*([12])$/i.exec(v.normalize('NFKC').trim()); // 글로 적는 칸 → T1·T2 만 받는다
      onPatchState({ airport: { ...(state.airport ?? {}), terminal: t ? `T${t[1]}` as 'T1' | 'T2' : undefined, terminalLookedUp: undefined } });
    }
    else if (editing.key === 'flightNumber' || editing.key === 'startDate') {
      // 조회 결과는 그 비행기·그 날짜의 것이다 → 바뀌면 결과와, 조회가 채운 시각을 비운다. 손님이 적은 시각은 남기고, 편명이 바뀌었으면 메모에 확인이 필요하다고 적힌다(arrivalNeedsCheck).
      const flight = editing.key === 'flightNumber';
      const stale = flight ? !sameFlight(v, state.airport?.flightNumber) : v !== state.startDate;
      onPatchState({
        ...(flight ? {} : { startDate: v }),
        ...(flight || state.airport ? { airport: withArrival({ ...state.airport, ...(flight ? { flightNumber: v } : {}) }, stale ? undefined : state.airport?.arrival) } : {}),
        ...(stale && state.flightArrivalTyped === false ? { flightArrivalTime: '', flightArrivalFor: '' } : {}),
      });
    }
    else if (editing.key === 'pickupTime') {
      // 🔧 2026-07-18 재점검: 시간 수정 시 야간(night) 재파생 — Step5 와 동일 규칙. 이전엔 시간만
      // patch 돼 서버(pickupTime 기반 청구 override)와 표시(options.night)가 갈라져 09:00→19:00
      // 수정 시 표시 그대로 청구만 +20% 야간할증 되는 경로였다 (VITE_FEATURE_REVIEW_EDIT ON 시).
      const derived = deriveNightFromPickup(v);
      onPatchState({
        pickupTime: v,
        ...(derived !== null ? { options: { ...state.options, night: derived } } : {}),
      } as Partial<WizardState>);
    }
    else onPatchState({ [editing.key]: v } as Partial<WizardState>);
    setEditing(null);
  };

  // WhatsApp 견적 요청 본문. 이 글은 링크 주소에 실려, 손님이 보내지 않아도 누르는 순간 WhatsApp 으로 넘어가고 방문 기록에도 남는다.
  //   그래서 손님이 고른 것(서비스·지역·차종·인원·날짜·선택 항목)만 싣고, 적은 글(이름·전화·이메일·메신저·주소·편명·메모)은 싣지 않는다.
  //   직접 적은 출발지·목적지는 지역 이름만 — 나머지는 대화에서 여쭤본다(2026-12-23).
  const adultPart = state.adultCount != null ? `어른${state.adultCount}` : '';
  const childPart = state.childCount != null && state.childCount > 0 ? `+아이${state.childCount}` : '';
  const paxStr = adultPart || childPart ? `${adultPart}${childPart}` : `${state.paxCount ?? '-'}인`;
  const lodgingMap: Record<string, string> = {
    seoul: '서울 숙박', local: '현지 숙박', daily_return: '매일 서울 귀가', custom: '맞춤',
  };
  const quotePlace = (place: string, code?: string) => dispatchArea(place) || dispatchArea(code) || (code && place === code ? code : place ? '직접 적음 (대화에서 확인)' : '-');
  const waText = encodeURIComponent(
    `[CocoTrip Charter — Wizard]\n` +
    `출발: ${quotePlace(charterPickupPlace(state), state.origin)}\n` +
    `서비스: ${state.service ?? '-'}\n` +
    `목적지: ${quotePlace(charterDropoffPlace(state), state.destinationKey)}\n` +
    (stops.length > 0 ? `들르는 곳: ${stops.map((stop) => quotePlace(`${stop.name || ''} ${stop.address || ''}`.trim())).join(', ')}\n` : '') +
    `차종/인원: ${state.vehicle}/${paxStr}\n` +
    `날짜: ${state.startDate ?? '-'}${state.endDate ? ` ~ ${state.endDate}` : ''} ${state.pickupTime ?? state.startTime ?? ''}\n` +
    (state.service === 'multi_day' && state.lodgingLocation ? `숙소: ${lodgingMap[state.lodgingLocation] ?? state.lodgingLocation}\n` : '') +
    (state.airport ? (
      (state.airport.terminal ? `터미널: ${state.airport.terminal}\n` : '') +
      `수하물: S${state.airport.luggage?.small ?? 0} M${state.airport.luggage?.medium ?? 0} L${state.airport.luggage?.large ?? 0}\n`
    ) : '') +
    charterAddOnMemo(state.options) +
    (askToBook ? `\n화면에 보인 예상 요금: ₩${estimateKRW!.toLocaleString('ko-KR')}` : '')
  );
  const waUrl = `${WHATSAPP_URL}?text=${waText}`;

  return (
    <div className="charter-funnel-payment max-w-xl mx-auto py-4"
      onChangeCapture={onTouch} onClick={(e) => { if (isTripButton(e.target) && e.nativeEvent !== readOnlyClick.current) onTouch(); }}>
      <button onClick={onBack} className="charter-funnel-edit-back inline-flex items-center gap-1.5 text-xs text-white/50 hover:text-white mb-4">
        <Pencil className="w-3 h-3" /> {i18n.edit}
      </button>

      {/* 요약 박스 */}
      <div className="charter-funnel-payment-summary rounded-xl border border-[#B668FC]/30 bg-[#B668FC]/5 p-4 mb-4 text-sm space-y-1.5">
        <Row label={i18n.payField_service} value={serviceLabel} />
        <Row label={i18n.payField_origin} value={originLabel} />
        <Row label={i18n.payField_destination} value={destinationLabel} />
        <Row label={i18n.payField_vehiclePax} value={`${vehicleLabel} · ${paxWithUnit(state.paxCount, i18n.maxUnit)}`} />
        {/* 2026-06-11 검수 인라인 편집 (🔒 VITE_FEATURE_REVIEW_EDIT OFF=기존 요약 byte-identical). */}
        {reviewEditOn ? (
        <>
        <Row label={i18n.payField_date} value={state.startDate ?? '-'} onEdit={() => setEditing({ key: 'startDate', label: i18n.payField_date, type: 'date', value: state.startDate ?? '' })} />
        <Row label={i18n.payFieldTime} value={state.pickupTime ?? state.startTime ?? '-'} onEdit={() => setEditing({ key: 'pickupTime', label: i18n.payFieldTime, type: 'time', value: state.pickupTime ?? state.startTime ?? '' })} />
        <Row label={i18n.payFieldName} value={state.customerName || '-'} onEdit={() => setEditing({ key: 'customerName', label: i18n.payFieldName, type: 'text', value: state.customerName ?? '' })} />
        <Row label={i18n.payFieldPhone} value={state.customerPhone || '-'} onEdit={() => setEditing({ key: 'customerPhone', label: i18n.payFieldPhone, type: 'tel', value: state.customerPhone ?? '' })} />
        {state.airport && (
          <>
            {state.origin === 'ICN' && state.service === 'airport_transfer' && <Row label={i18n.payField_terminal} value={state.airport.terminal ?? '-'} onEdit={() => setEditing({ key: 'terminal', label: i18n.payField_terminal, type: 'text', value: state.airport?.terminal ?? '' })} />}
            <Row label={i18n.payField_flight} value={state.airport.flightNumber ?? '-'} onEdit={() => setEditing({ key: 'flightNumber', label: i18n.payField_flight, type: 'text', value: state.airport?.flightNumber ?? '' })} />
          </>
        )}
        <Row label={i18n.payFieldNotes} value={state.notes || '-'} onEdit={() => setEditing({ key: 'notes', label: i18n.payFieldNotes, type: 'textarea', value: state.notes ?? '' })} />
        <p className="charter-funnel-note charter-funnel-note-neutral text-[11px] text-white/45 pt-1 leading-relaxed">{i18n.reviewEditHint}</p>
        </>
        ) : (
        <>
        <Row label={i18n.payField_date} value={`${state.startDate ?? '-'} ${state.pickupTime ?? state.startTime ?? ''}`} />
        {state.airport?.terminal && <Row label={i18n.payField_terminal} value={state.airport.terminal} />}
        {state.airport?.flightNumber && <Row label={i18n.payField_flight} value={state.airport.flightNumber} />}
        </>
        )}
        <div className="charter-funnel-payment-total border-t border-white/10 pt-2 mt-2 flex items-center justify-between">
          <span className="charter-funnel-total-label text-white/60">{askToBook ? ASK_TO_BOOK[language].label : i18n.payPrepayAmount}</span>
          {/* 🔴 2026-07-30 환율 이중장부 종결: 전 언어 동일 문자열 = 청구 공식 SSOT(charterUsd). */}
          <span className="text-lg font-bold text-white">
            {formatCharterKrwUsd(displayKRW) || '—'}
          </span>
        </div>
        {isEstimateOnly && (
          <p className="charter-funnel-note text-xs text-amber-300 mt-2 text-right">
            ⚠ {i18n.estimateOnlyNote}
          </p>
        )}
      </div>

      {/* 결제 가능한 경우 — PayPal/Braintree 버튼 (확정 가격) */}
      <div role="status" aria-live="polite">
        {draft.flightLookupExpiresAt === 0 && (terminalMissing || !state.flightArrivalTime) && (
          <p data-testid="charter-lookup-expired" className="charter-funnel-note mb-2 text-[13px] leading-relaxed text-amber-300 px-1">{i18n.flightCheck}</p>
        )}
      </div>
      {terminalMissing && (
        <div className="mb-3 px-1">
          <p role="alert" className="charter-funnel-note text-xs text-amber-300/80">
            {STEP5_MISSING_TITLE[language as 'en'] || STEP5_MISSING_TITLE.en}: {STEP5_FIELD_LABEL.terminal[language as 'en'] || STEP5_FIELD_LABEL.terminal.en}
          </p>
          {/* 여기서 바로 고른다 — "수정"으로 돌아가면 연락처를 모두 다시 적어야 한다. */}
          <div className="mt-2 flex gap-2">
            {(['T1', 'T2'] as const).map((terminal) => (
              <button key={terminal} type="button" onClick={() => onPatchState({ airport: { ...state.airport, terminal, terminalLookedUp: undefined } })}
                className="charter-funnel-action-secondary min-h-[44px] flex-1 rounded-xl border border-white/12 bg-white/[0.05] text-sm font-semibold text-white/85">{terminal}</button>
            ))}
          </div>
        </div>
      )}
      {resolved.payable && resolved.productType && resolved.priceKRW ? (
        <>
        <PayPalBookingButton
          disabled={terminalMissing}
          productType={resolved.productType}
          onWindowChange={onPayWindow}
          onVanState={onOrderState}
          onQrOpened={() => setQrOpened(true)}
          confirmStart={async () => lookupStillGood()}
          passengers={resolved.passengers}
          dateStart={state.startDate ?? ''}
          dateEnd={state.endDate ?? ''}
          priceKRW={resolved.priceKRW}
          // 🔴 P0-1: 화면이 약속한 USD 를 서버가 대조한다(불일치 시 409 AMOUNT_MISMATCH).
          //   경유지(routeCoords) 견적은 **서버가 TMAP km 를 다시 조회해** 값을 정하므로 클라가
          //   그 숫자를 미리 알 수 없다 → 그 경로에서는 보내지 않는다(거짓 차단 방지).
          //   정액·매트릭스 경로(인천공항→서울 등)는 클라 = 서버 이므로 항상 대조한다.
          expectedUSD={routeCoords ? undefined : charterUsdFromKrw(resolved.priceKRW)}
          p={{ paypalRetry: paypalRetryLabel }}
          lang={language}
          pickupLocation={charterPickupPlace(state)}
          dropoffLocation={charterDropoffPlace(state)}
          vehicleType={state.vehicle ?? 'staria'}
          originKey={resolved.originKey ?? undefined}
          destKey={resolved.destKey ?? undefined}
          tripType={resolved.tripType}
          vehicle={state.vehicle ?? 'staria'}
          // FEATURE_CHARTER_WAYPOINTS: 경유지 좌표 → 백엔드가 동일 좌표로 TMAP km 재조회해 청구(P311).
          //   null(무경유/플래그OFF)이면 미전달 → 기존 matrix 경로.
          routeCoords={routeCoords ?? undefined}
          // 들르는 곳 수(없으면 0) — 서버가 이 수 없이 온 옛 화면의 여러 날 주문을 거절한다.
          stopCount={stops.length}
          memo={bookingMemo}
          airport={airportDetails}
          itineraryData={{ wizard: state, airport: state.airport ?? null }}
          userEmail={userEmail}
          // 2026-12-11 ①: Step 5 booker (passport name + email) → booking record, confirmation mail and screen.
          bookerLastName={state.customerLastName || ''}
          bookerFirstName={state.customerFirstName || ''}
          bookerEmail={state.customerEmail || ''}
          // 2026-06-30 트립닷컴식 예약정보 — 위저드 Step 5 약관 동의 → capture body 보존 (SMS 인증 제거).
          termsAgreed={consent.termsAgreed}
          marketingConsent={consent.marketingConsent}
          // PR-R (2026-05-08): 마감 검증용 픽업 시각 + 멀티데이 일수
          pickupTime={state.pickupTime ?? '09:00'}
          durationDays={state.service === 'multi_day' && state.endDate && state.startDate
            ? Math.max(1, Math.round((new Date(state.endDate).getTime() - new Date(state.startDate).getTime()) / 86400000) + 1)
            : 1}
          // 🔴 2026-07-18 옵션 청구 fix — 옵션 flag 를 결제 body 로 전달, 서버가 spec 재계산 가산.
          options={state.options}
        />
        {/* 2026-06-11 장바구니 담기 (PayPal 옆) — flag OFF=null, estimate/AI플래너 제외. 표시가 무시·booking키로 backend 재계산(P311). */}
        {cartItem && !terminalMissing && (
          <div className="contents" onClickCapture={(e) => { if (!lookupStillGood()) e.stopPropagation(); }}>
          <CartAddButton
            id={cartItem.id}
            booking={cartItem.booking}
            displayName={cartItem.displayName}
            priceKRW={cartItem.priceKRW}
            priceUSD={cartItem.priceUSD}
            className="charter-funnel-action-secondary w-full inline-flex items-center justify-center gap-1.5 py-3 mt-2 rounded-xl text-[13px] font-semibold bg-white/[0.05] text-white/75 border border-white/12 hover:bg-white/[0.09] transition-colors"
          />
          </div>
        )}
        </>
      ) : isEstimateOnly && estimateKRW != null ? (
        // 2026-05-04 URGENT-1: quote 가 산출됐으면 바로 결제 가능. 부산/대구/광주 등 zone
        // fallback, sprinter/bus, ICN 외 공항 모두 동일.
        // backend(createPaypalOrder)는 customAmountKRW sanity range + Firestore wizard state 저장.
        //
        // 🔴 2026-07-30 (P0-2): 여기에 **정산조건 동의**를 되살렸다. 이 상품은 실제 거리·시간이
        //   추정과 ±10% 넘게 다르면 추가 청구 또는 부분 환불을 한다. 그 사실을 결제 **후** 메일과
        //   바우처에서만 알리고 있었다 — 결제 후 고지는 결제 전 동의를 대신하지 못한다.
        //   (2026-05-04 에 뺀 체크박스는 "약관" 이었고, 이건 금액이 바뀔 수 있다는 고지다.)
        <div className="space-y-3">
          <p className="charter-funnel-note text-xs text-amber-300/80 px-1">⚠ {i18n.estimateOnlyNote}</p>
          <EstimateConsentBox language={language} agreed={estimateAgreed} onChange={onEstimateAgreeChange} text={estimateConsentUpdate?.text} notice={estimateConsentUpdate?.notice} />
          <PayPalBookingButton
            onWindowChange={onPayWindow}
            onVanState={onOrderState}
            confirmStart={async () => lookupStillGood()}
            productType="charter_custom_estimate"
            passengers={resolved.passengers}
            dateStart={state.startDate ?? ''}
            dateEnd={state.endDate ?? ''}
            priceKRW={estimateKRW}
            customAmountKRW={estimateKRW}
            // 추정가는 서버가 customAmountKRW 를 그대로 쓴다 → 클라 표시액 = 서버 산정액.
            expectedUSD={charterUsdFromKrw(estimateKRW)}
            // 미동의면 CTA 비활성 + 주문 생성 요청 자체를 만들지 않는다. 서버도 fail-closed.
            disabled={!estimateAgreed || terminalMissing}
            estimateConsent={{ agreed: estimateAgreed, policyVersion: estimateConsentUpdate?.policyVersion ?? ESTIMATE_POLICY_VERSION }}
            // 2026-12-14 옛 동의 판 거절: 체크를 푼다(옛 글 동의로 다시 못 보내게). 서버가 지금 판·글을 주면 그 글을 상자에
            //   띄우고 그 판으로 보낸다(새로 고침·다시 입력 없음). 못 받으면 버튼이 "다시 시도" = 새로 고침 → 결제 단계로 갈 때
            //   지운 위자드 입력을 다시 저장해 이어서 하기로 5단계(약관 다시 동의, 주소로 찾은 곳이 있으면 그 단계)부터 돌아온다.
            onEstimateConsentStale={(next) => {
              setEstimateAgreed(false);
              if (next) setEstimateConsentUpdate(next);
              else {
                const { step, ...values } = charterDraft(state, 5);
                saveWizardSnapshot('charter', values, step); // 방금 결제를 눌렀다 — 손댄 때는 지금이다
                // ?service= 같은 미리 채움 주소면 새로 고침 뒤 이어서 하기 창 대신 미리 채움이 저장분을 덮는다 → 주소를 비운다.
                window.history.replaceState(null, '', window.location.pathname);
              }
            }}
            p={{ paypalRetry: paypalRetryLabel }}
            lang={language}
            pickupLocation={charterPickupPlace(state)}
            dropoffLocation={charterDropoffPlace(state)}
            vehicleType={state.vehicle ?? 'staria'}
            memo={bookingMemo}
            airport={airportDetails}
            itineraryData={{ wizard: state, airport: state.airport ?? null, estimateBreakdown: quote }}
            userEmail={userEmail}
            bookerLastName={state.customerLastName || ''}
            bookerFirstName={state.customerFirstName || ''}
            bookerEmail={state.customerEmail || ''}
            // 2026-06-30 트립닷컴식 예약정보 — 위저드 Step 5 약관 동의 → capture body 보존 (SMS 인증 제거).
            termsAgreed={consent.termsAgreed}
            marketingConsent={consent.marketingConsent}
            // PR-R (2026-05-08): 마감 검증용 픽업 시각 + 멀티데이 일수
            pickupTime={state.pickupTime ?? '09:00'}
            durationDays={state.service === 'multi_day' && state.endDate && state.startDate
              ? Math.max(1, Math.round((new Date(state.endDate).getTime() - new Date(state.startDate).getTime()) / 86400000) + 1)
              : 1}
          />
          <p className="charter-funnel-link-row text-center text-xs text-white/55">
            <a href={waUrl} target="_blank" rel="noopener noreferrer" className="text-white/50 underline">{i18n.payWhatsappAlt}</a>
          </p>
        </div>
      ) : (
        // payable 도 아니고 estimate 도 없는 케이스 (custom destination 매트릭스/zone 모두 미매칭)
        <div className="charter-funnel-payment-custom rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="charter-funnel-body text-sm text-amber-200 mb-2">
            {askToBook ? ASK_TO_BOOK[language].note : stops.length > 0 && !routeKm ? STOPS_QUOTE_NOTE[language as 'en'] : i18n.payCustomQuoteMsg}
          </p>
          <a href={waUrl} target="_blank" rel="noopener noreferrer"
            className="charter-funnel-action inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#25D366] text-white text-sm font-bold hover:opacity-90">
            <MessageCircle className="w-4 h-4" /> {i18n.payWhatsappBtn}
          </a>
        </div>
      )}

      {resolved.payable && (
        <p className="charter-funnel-link-row mt-3 text-center text-xs text-white/55">
          <a href={waUrl} target="_blank" rel="noopener noreferrer" className="text-white/50 underline">{i18n.payWhatsappAlt}</a>
        </p>
      )}

      {/* 고단가 차터 결제 직전 환불정책 노출 — 투어상세와 동일 RefundPolicyModal 재사용(신뢰).
          "취소하면 어떻게 되지?" 확인 욕구 해소 = 결제 중단 방지. */}
      {(resolved.payable || isEstimateOnly) && (
        <div className="mt-2 text-center" onClick={(e) => { readOnlyClick.current = e.nativeEvent; }}>
          <RefundPolicyModal
            language={language}
            trigger={
              <button className="charter-funnel-link-action text-[10px] text-white/55 hover:text-white/70 underline-offset-2 hover:underline">
                {language === 'ko' ? '취소·환불 정책' : language === 'ja' ? 'キャンセル・返金' : language === 'zh' ? '取消政策' : 'Cancellation policy'}
              </button>
            }
          />
        </div>
      )}

      {/* 2026-06-11 검수 인라인 편집 모달 (가격무영향/가벼운재계산 필드) */}
      {editing && (
        <EditFieldModal
          spec={editing}
          onSave={applyEdit}
          onClose={() => setEditing(null)}
          saveLabel={i18n.reviewSave}
          cancelLabel={i18n.reviewCancel}
        />
      )}
    </div>
  );
}

function Row({ label, value, onEdit }: { label: string; value: string; onEdit?: () => void }) {
  return (
    <div className="charter-funnel-row flex items-center justify-between text-sm gap-2">
      <span className="charter-funnel-row-label text-white/55 text-xs uppercase tracking-wider shrink-0">{label}</span>
      {onEdit ? (
        <button onClick={onEdit} className="charter-funnel-row-edit inline-flex items-center gap-1.5 text-white/85 hover:text-white min-w-0 group" type="button">
          <span className="charter-funnel-row-value truncate">{value}</span>
          <Pencil className="w-3 h-3 text-white/40 group-hover:text-[#B668FC] shrink-0" />
        </button>
      ) : (
        <span className="charter-funnel-row-value text-white/85 truncate">{value}</span>
      )}
    </div>
  );
}
