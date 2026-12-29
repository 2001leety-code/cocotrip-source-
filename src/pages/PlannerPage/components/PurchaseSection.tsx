import type { AiCheckoutScope } from '@/lib/aiCheckoutScope';
import { auth as firebaseAuth } from '@/lib/firebase-auth';
import { useAiPlanNotices } from '@/hooks/useAiPlanNotices';
import { readPaymentRecovery } from '@/lib/paymentRecovery';
import { readAiPlanNotices, isAiCheckoutHeldInThisTab } from '@/lib/aiPlanIssuanceNotice';
// Purchase section -- single primary CTA (Klook pattern).
// 2026-05-05: free-claim funnel 폐기 — Option B "already booked? get it free"
// bundle toggle 분기 제거. 유료 PayPal flow만 노출.
// LOCKED region -- PayPalBookingButton lifted verbatim from legacy PlannerPage.tsx L1705-1993.
//
// 2026-08-10 (Korea Editorial Concierge phase 2) — **시각만** 바꿨다.
//   금액, 통화, 할인 표기, 결제 게이트(비로그인 차단/게스트 결제 플래그), 쿠폰 0원 경로,
//   PayPal payload(expectedUSD·priceKRW·productType·memo), 환불 불가 고지, 중복클릭 가드는
//   전부 그대로다. 바뀐 것: 다크 그라데이션 카드 → 종이 위 가격 원장, 장식용 글로우 제거,
//   금액을 tabular figure 로 정렬, 특징 목록을 하이라인 목록으로.
//   근거: `tests/unit/editorial-planner-journey.test.ts` 의 "purchase area" 블록과
//   기존 `tests/unit/ai-planner-price-parity.test.ts` 가 값·SSOT 를 계속 잠근다.
import { type MutableRefObject, useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Briefcase, UtensilsCrossed, Camera, Train, ShieldCheck, Check, LogIn, Phone, Ticket,
} from 'lucide-react';
import { PayPalBookingButton } from '@/components/PayPalBookingButton';
import type { PlannerFormValues } from '@/components/PlannerForm';
import type { PlannerDict } from '../types';
import { buildPlannerOrderInput } from '../lib/plannerIntent';
import { TriviaLoadingAnimation } from './TriviaLoadingAnimation';
import { FoodMapNote } from '@/components/FoodMapNote';
import { PlanPeriodNotice } from './PlanPeriodNotice';
import { isLanguage } from '@/lib/languageAccess';
import { useAuth } from '@/hooks/useAuth';
import { blockCouponForMissingEmail } from '@/lib/connectEmail';
import { signInWithGoogle, getRequestedAiCoupon } from '@/lib/firebase';
import type { AiCouponPresentation, RequestedAiCouponResult } from '@/lib/aiCouponPresentation';
import { useCharterPlanPerk } from '@/hooks/useCharterPlanPerk';
import { CHARTER_PLAN_PERK_CODE_PREFIX, CHARTER_PLAN_PERK_MAX_DAYS, CHARTER_PLAN_PERK_PATH, charterPlanPerkCopy } from '../../../../api/_shared/charter-plan-perk-policy.js';
import { isGuestAnonEnabled } from '@/lib/guestReader';
import { AI_PLANNER_FULL_USD, AI_PLANNER_ORIGINAL_USD, AI_PLANNER_REFERENCE_KRW, formatAiPlannerUsd, formatAiPlannerApproxKrw, fillPrice } from '@/lib/aiPlannerPrice';
import { WHATSAPP_URL } from '@/lib/contact';
// P317 (2026-05-30): lazy-load phone sign-in modal (firebase phone auth) —
// keep it out of the PlannerPage chunk; loads only when the user opens it.
const PhoneSignInModal = lazy(() =>
  import('@/components/PhoneSignInModal').then((m) => ({ default: m.PhoneSignInModal })),
);

interface QuickPreviewData {
  themes?: string[];
  marketingNarrative?: string | Record<string, unknown>;
  day1MarkdownTable?: string | Record<string, unknown>;
}

interface PurchaseSectionProps {
  p: PlannerDict; language: string;
  userEmail: string; setUserEmail: (v: string) => void;
  isGeneratingPlan: boolean; planError: string | null;
  resultQuick: QuickPreviewData;
  lastValues: MutableRefObject<PlannerFormValues | null>;
  revisionMode: boolean; revisionPlanId: string | null; revisionToken: string | null;
  /** W4: revision reason chips (comma-joined), free text, and previous stop names */
  revisionReason?: string | null;
  revisionNote?: string | null;
  avoidList?: string | null;
  onAiCheckoutStarted?: (attemptId:string, uid:string|null) => void;
  onVerifiedPayPalFinal?: (scope: AiCheckoutScope | null, orderId: string) => boolean | 'known-complete';
  onPaymentSuccess: (orderId: string, aiCouponCode?: string) => void;
  onRevisionRegenerate: (values: PlannerFormValues, planId: string, token: string | null, revisionReason?: string | null, revisionNote?: string | null, avoidList?: string | null) => void;
}

function submittedInputKey(values: PlannerFormValues | null): string | null {
  if (!values) return null;
  try { return JSON.stringify(values); } catch { return null; }
}

export function PurchaseSection({
  p, language, userEmail, setUserEmail,
  isGeneratingPlan, planError, resultQuick, lastValues,
  revisionMode, revisionPlanId, revisionToken,
  revisionReason, revisionNote, avoidList,
  onPaymentSuccess, onVerifiedPayPalFinal, onAiCheckoutStarted, onRevisionRegenerate,
}: PurchaseSectionProps) {
  // 5/7 변경: PayPalBookingButton 이 PayPal Smart Buttons (live) + SDK 차단 시 paypal.me QR
  // fallback 통합. PurchaseSection 은 단순히 button 렌더만.
  //
  // P315 (출시 blocker): 비로그인 결제 차단. 데스크탑 손님이 로그인 진입점을 못 찾고
  // 비로그인으로 결제 → backend verifyUserToken 401 "Bearer token required" → "돈 내고
  // 일정표 못 받음" 사고. 운영자 정책: 비로그인 결제 금지. 결제창(PayPal) 뜨기 전에
  // 막아서 결제 후 실패를 원천 차단. (backend verifyUserToken 은 의도된 인증 — 무변경.)
  const { user, loading: authLoading } = useAuth();
  const { notices, tabHold } = useAiPlanNotices(user?.uid);
  const hasPendingIssuance = tabHold || notices.length > 0;
  // 게스트 결제 (FEATURE_GUEST_ANON_AUTH): ON 이면 비로그인 손님도 가입 없이 바로 결제
  //   (벽 → 당근). 백엔드 handlerCore 가 같은 플래그로 게스트 PayPal 결제를 받는다.
  //   OFF(기본) = P315 로그인 벽 그대로 (현행 byte-identical).
  const guestCheckoutEnabled = isGuestAnonEnabled();
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [isSending, setIsSending] = useState(false); // 진행 버튼 더블클릭 방지 — 0원 결제 1회 보장(결제 적대검증 1🟡). 3초 후 자동 해제(에러 시 재시도 허용).
  const sendingRef = useRef(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const couponParam = searchParams.get('coupon'); // Empty ?coupon= is an explicit, invalid request, not "none".
  const uid = user?.uid || null;
  const inputKey = submittedInputKey(lastValues.current);
  const days = (lastValues.current?.durationDays as number) || 3;
  const [readAttempt, setReadAttempt] = useState(0);
  const [couponSlot, setCouponSlot] = useState<{
    uid: string; code: string; inputKey: string; preview: QuickPreviewData; attempt: number; result: RequestedAiCouponResult;
  } | null>(null);
  const [previousScope, setPreviousScope] = useState({ uid, authLoading, couponParam, inputKey, resultQuick, revisionMode });
  const scopeChanged = previousScope.uid !== uid || previousScope.authLoading !== authLoading
    || previousScope.couponParam !== couponParam || previousScope.inputKey !== inputKey || previousScope.resultQuick !== resultQuick
    || previousScope.revisionMode !== revisionMode;
  if (scopeChanged) {
    // Discard rather than cache results across logout/back navigation, including A -> B -> A.
    setPreviousScope({ uid, authLoading, couponParam, inputKey, resultQuick, revisionMode });
    setCouponSlot(null);
  }
  const latestScope = useRef<{
    uid: string | null; code: string | null; inputKey: string | null; preview: QuickPreviewData;
    authLoading: boolean; revisionMode: boolean; attempt: number; identity: typeof previousScope;
  } | null>(null);
  useLayoutEffect(() => {
    latestScope.current = { uid, code: couponParam, inputKey, preview: resultQuick, authLoading, revisionMode, attempt: readAttempt, identity: previousScope };
    return () => { latestScope.current = null; };
  }, [uid, couponParam, inputKey, resultQuick, authLoading, revisionMode, readAttempt, previousScope]);

  // React refs are not dependencies. Capture the submitted input value and preview, then compare again
  // at render AND at event time; a ref-only mutation must never reuse a previous lookup/SDK start.
  useEffect(() => {
    if (authLoading || !uid || couponParam === null || !inputKey) return;
    let cancelled = false;
    const accept = (result: RequestedAiCouponResult) => {
      if (cancelled || latestScope.current?.identity !== previousScope
        || firebaseAuth.currentUser?.uid !== uid || submittedInputKey(lastValues.current) !== inputKey) return;
      // Unexpected adapter data is not an available coupon (nor absence of a requested coupon).
      const safeResult: RequestedAiCouponResult = result && ['available', 'review', 'unavailable', 'error'].includes(result.state)
        && (result.state !== 'available' || (result.coupon?.code === couponParam
          && Number.isInteger(result.coupon.maxDays) && result.coupon.maxDays >= days
          && (result.coupon.expiresAt === null || (typeof result.coupon.expiresAt === 'number'
            && Number.isFinite(result.coupon.expiresAt) && result.coupon.expiresAt > Date.now()))))
        ? result : { state: 'unavailable' };
      setCouponSlot({ uid, code: couponParam, inputKey, preview: resultQuick, attempt: readAttempt, result: safeResult });
    };
    getRequestedAiCoupon(uid, couponParam, days).then(accept, () => accept({ state: 'error' }));
    return () => { cancelled = true; };
  }, [authLoading, uid, couponParam, days, inputKey, resultQuick, readAttempt, lastValues, revisionMode, previousScope]);
  const requestedCoupon: AiCouponPresentation = couponParam === null ? { state: 'none' }
    : authLoading || scopeChanged ? { state: 'loading' }
      : !uid || !inputKey ? { state: 'unavailable' }
        : couponSlot?.uid === uid && couponSlot.code === couponParam && couponSlot.inputKey === inputKey
          && couponSlot.preview === resultQuick && couponSlot.attempt === readAttempt
          ? couponSlot.result : { state: 'loading' };
  // 2026-12-23: 차터 예약으로 받은 무료 이용권이 있는 회원에게는 결제 버튼보다 먼저 보여 준다. 누르면 기존 ?coupon= 확인 흐름을 탄다.
  const perkCopy = charterPlanPerkCopy(language);
  const isCharterCode = !!couponParam && couponParam.startsWith(CHARTER_PLAN_PERK_CODE_PREFIX);
  const charterPerk = useCharterPlanPerk((couponParam === null || isCharterCode) && !revisionMode && !authLoading && uid ? uid : '', `${couponParam || ''}|${isGeneratingPlan}`); // 쿠폰 화면에 들어올 때마다(뒤로·앞으로 가기 포함), 그리고 일정 만들기가 실패로 끝나면 쿠폰이 되돌아오므로 다시 본다
  // 차터 이용권은 쿠폰 문서만으로는 모른다(예약이 취소됐을 수 있다) → 서버 확인까지 끝나야 0원이다. 일정을 만드는 동안에는 이미 쓴 것이라 다시 따지지 않는다.
  const passAlive = isCharterCode && charterPerk.passes.some((pass) => pass.code === couponParam);
  const couponState: AiCouponPresentation = !isCharterCode || isGeneratingPlan || (charterPerk.state === 'idle' && requestedCoupon.state !== 'available') ? requestedCoupon
    : charterPerk.state === 'failed' ? { state: 'error' }
      : charterPerk.state !== 'ready' ? { state: 'loading' }
        : passAlive ? requestedCoupon : { state: 'unavailable' };
  const aiCoupon = couponState.state === 'available' ? couponState.coupon : null;
  const couponBlocked = couponState.state !== 'none' && couponState.state !== 'available';
  const charterPass = charterPerk.passes.find((pass) => pass.maxDays >= days);
  // 무료로 받을 수 있거나 이미 받은 플랜을 돈 내고 사지 않게: 방금 서버가 '쓴 이용권이 없다'고 답했을 때만 결제 버튼을 바로 낸다.
  //   이용권을 쓴 적이 있으면 까닭을 알리고 손님이 결제를 고른 뒤에만 낸다. 확인을 못 했으면 결제를 시작하지 않고 다시 확인하게 한다. 지난 답은 기억해 쓰지 않는다.
  const askFirst = couponParam !== null ? null : charterPerk.state === 'failed' ? 'failed' : charterPerk.used.length > 0 ? 'used' : null;
  // told = 까닭을 듣고 결제를 고를 때 화면이 알린 '이미 쓴 이용권' 코드들. 그 뒤에 새로 쓴 이용권은 다시 알린다. opened = 이미 연 결제 화면. 화면을 열어도 들은 것은 잊지 않는다.
  type PayChoice = { uid: string | null; inputKey: string | null; told: string[] | null; opened: 'paypal' | 'qr' | null };
  const [payChoice, setPayChoice] = useState<PayChoice | null>(null);
  const forThisPlan = (choice: PayChoice | null) => (choice && choice.uid === uid && choice.inputKey === inputKey ? choice : null);
  const mine = forThisPlan(payChoice);
  const toldAbout = (used: string[]) => used.every((code) => mine?.told?.includes(code));
  const wasTold = askFirst === 'used' && toldAbout(charterPerk.used);
  const holdPay = !!askFirst && !wasTold; // 이미 연 결제 화면에서도 새 주문·송금 수단은 막는다
  // 막는 동안에도 치우지 않는 화면: 이미 연 결제(예약 번호·송금 신고 칸이 있다), 전에 낸 결제를 확인하는 안내(결제 버튼 안에 있다).
  const hidePay = holdPay && !mine?.opened && !readPaymentRecovery('single');
  // 송금 안내를 연 뒤 무료로 받을 수 있게 됐으면 QR과 송금 링크를 가리고 까닭을 적는다. 신고 칸은 남는다.
  const passAfterQr = charterPass && mine?.opened === 'qr' ? `${perkCopy.passReady} ${perkCopy.passAfterQr}` : '';
  const choosePay = () => setPayChoice((prev) => ({ uid, inputKey, told: charterPerk.used, opened: forThisPlan(prev)?.opened || null }));
  const markOpened = (opened: 'paypal' | 'qr') => setPayChoice((prev) => ({ uid, inputKey, told: forThisPlan(prev)?.told || null, opened: forThisPlan(prev)?.opened === 'qr' ? 'qr' : opened }));
  const applyCharterPass = (code: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('coupon', code);
      return next;
    }); // 뒤로 가기로 원래 구매 화면에 돌아올 수 있게 기록을 남긴다
  };
  const scopeIsCurrent = () => {
    const latest = latestScope.current;
    return !!latest && latest.identity === previousScope && !latest.authLoading && latest.uid === uid && latest.code === couponParam
      && latest.inputKey === inputKey && latest.preview === resultQuick && latest.attempt === readAttempt
      && latest.revisionMode === revisionMode && (firebaseAuth.currentUser?.uid || null) === uid
      && submittedInputKey(lastValues.current) === inputKey;
  };
  // Guard NEW starts from an old mounted SDK. Do not wrap verified-final/payment-success recovery callbacks.
  // 무료 이용권이 있는지 확인하는 동안에는 새 결제를 시작하지 않는다(길어도 20초). 쓴 이용권이 있으면 손님이 결제를 고른 뒤에만, 확인이 실패했으면 다시 확인될 때까지 시작하지 않는다.
  const canStartAiCheckout = () => scopeIsCurrent() && latestScope.current?.code === null && charterPerk.state !== 'checking' && !holdPay && !passAfterQr
    && !isAiCheckoutHeldInThisTab() && readAiPlanNotices(firebaseAuth.currentUser?.uid).notices.length === 0;
  // 결제를 시작하는 순간 서버에 한 번 더 묻는다: 이 화면이 열린 뒤 다른 기기에서 이용권을 썼을 수 있다. 답을 못 받았거나 화면이 알린 적 없는 답이면 시작하지 않고 다시 확인해 알린다.
  const confirmPay = async () => {
    if (!uid) return true;
    const answer = await charterPerk.askNow();
    if (!scopeIsCurrent()) return false;
    const newPass = !charterPass && !!answer?.passes.some((pass) => pass.maxDays >= days);
    if (answer && toldAbout(answer.used) && !newPass) return true;
    setPayChoice((prev) => (forThisPlan(prev)?.opened === 'qr' ? { uid, inputKey, told: null, opened: 'qr' } : null)); // 송금 안내를 열었던 화면은 그대로 둔다(예약 번호)
    charterPerk.refresh();
    return false;
  };
  const startPlan = useRef(onPaymentSuccess);
  useEffect(() => { startPlan.current = onPaymentSuccess; });
  const handleCouponProceed = async () => {
    // 이메일 없는 회원은 서버 쿠폰 검증을 통과할 수 없다 → 생성 요청 대신 구글 계정 연결 안내.
    if (aiCoupon && blockCouponForMissingEmail(user)) return;
    if (!aiCoupon || !uid || !scopeIsCurrent() || sendingRef.current || isGeneratingPlan
      || (aiCoupon.expiresAt !== null && aiCoupon.expiresAt <= Date.now())) return;
    sendingRef.current = true;
    setIsSending(true);
    // 차터 이용권은 누르는 순간 예약이 살아 있는지 한 번 더 묻는다. 아니면 만들기를 시작하지 않고 화면이 까닭을 보인다.
    if (isCharterCode) {
      const alive = (await charterPerk.askNow())?.passes.some((pass) => pass.code === aiCoupon.code);
      if (!alive || !scopeIsCurrent()) {
        sendingRef.current = false; setIsSending(false);
        if (!alive) charterPerk.refresh();
        return;
      }
    }
    setPayChoice(null); // 무료로 만들기 시작했으면 앞서 고른 '결제'는 없던 일이다
    startPlan.current('', aiCoupon.code); // 확인하는 사이 고친 이메일도 쓰게 지금 화면의 것을 부른다
    setTimeout(() => { sendingRef.current = false; setIsSending(false); }, 3000);
  };
  const handleSignIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      console.warn('[PurchaseSection] Google sign-in failed:', e instanceof Error ? e.message : e);
    } finally {
      setSigningIn(false);
    }
  };

  const features = [
    { icon: Briefcase, text: p.featureItinerary },
    { icon: UtensilsCrossed, text: p.featureRestaurant },
    { icon: Camera, text: p.featurePhoto },
    { icon: Train, text: p.featureTransit },
    { icon: ShieldCheck, text: p.featureNoHallucination },
  ];

  // 2026-08-19 (funnel audit — abandonment recovery): 무료 미리보기 단계 이탈 회복용 리드
  // 캡처. 완전히 선택(unchecked 기본) — 결제 게이트/PayPal/가격 표시엔 절대 미포함, 실패해도
  // 결제와 무관(fire-and-forget, 에러는 삼킴). 체크 + 유효 이메일일 때만 마운트당 이메일별
  // 1회 /api/preview-lead 호출. 백엔드는 api/preview-lead.js.
  const [wantsPreviewTips, setWantsPreviewTips] = useState(false);
  // 2026-12-23: 수신 동의는 체크한 사람 것이다. 계정이 바뀌면(비회원 → 회원 포함) 다음 사람 주소로 이어지지 않게 푼다. null = 로그인 확인 중.
  const tipsUid = authLoading ? null : uid || '';
  const [tipsOwner, setTipsOwner] = useState(tipsUid);
  if (tipsUid !== null && tipsOwner !== tipsUid) {
    setTipsOwner(tipsUid);
    if (tipsOwner !== null) setWantsPreviewTips(false);
  }
  const previewLeadSentEmails = useRef<Set<string>>(new Set());
  useEffect(() => {
    const email = userEmail.trim();
    // 결제 이메일과 동일한 단순 형식 검증(src/components/charter/InquiryForm.tsx 패턴) —
    // 결제 자체는 별도 검증을 두지 않고 브라우저 type="email" + required 에 맡기므로,
    // 여기선 그 형식과 동일한 가벼운 정규식만 쓴다(서버가 최종 검증한다).
    if (!wantsPreviewTips || !/\S+@\S+\.\S+/.test(email)) return;
    const key = email.toLowerCase();
    if (previewLeadSentEmails.current.has(key)) return;
    previewLeadSentEmails.current.add(key);
    fetch('/api/preview-lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, language, source: 'planner_paywall' }),
    }).catch((e) => console.warn('[PurchaseSection] preview-lead capture failed (non-fatal):', e instanceof Error ? e.message : e));
  }, [wantsPreviewTips, userEmail, language]);

  return (
    <section className="ec-panel customer-planner-purchase">
      {/* 가격 표시 — 값은 전부 lib/aiPlannerPrice SSOT 에서 온다(하드코딩 금지).
          AI 플래너는 쿠폰 미적용 정책(디지털 상품) — 모든 사용자 동일 가격. */}
      {/* 무료 쿠폰이 확인되면 유료 가격·할인 문구 대신 낼 돈이 없다는 것만 보인다. */}
      {user && aiCoupon ? (
        <div className="border-b border-ec-line pb-5 customer-purchase-price" data-testid="purchase-free">
          <span className="ec-figure text-[clamp(38px,5vw,56px)] leading-none">{formatAiPlannerUsd(0)}</span>
          <p className="mt-2 text-[14px] font-semibold text-ec-ink">{perkCopy.covered}</p>
        </div>
      ) : (
      <div className="border-b border-ec-line pb-5 customer-purchase-price">
        <p className="ec-body-sm text-ec-ink-3">
          <span className="line-through">{formatAiPlannerUsd(AI_PLANNER_ORIGINAL_USD)}</span>
          <span className="ml-2">{p.originalPrice}</span>
        </p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="ec-figure text-[clamp(38px,5vw,56px)] leading-none">{formatAiPlannerUsd()}</span>
          {/* 보조 통화 — 참고 표시용. 🔴 2026-07-29: 실제 청구는 고정 USD 이고 KRW 는 참고값이다
              (환율에 따라 이 KRW 와 실제 결제 원화 인출액이 다를 수 있다). */}
          <span className="ec-body-sm text-ec-ink-3">/ {formatAiPlannerApproxKrw(language)}</span>
        </div>
        <p className="mt-2 text-[13px] font-semibold text-ec-brand customer-purchase-note">
          50% OFF · <span className="font-normal text-ec-ink-3">{p.launchPrice}</span>
        </p>
        {/* "First 100 customers" 가짜 한정 문구 제거 (2026-06-14) — 실제 카운터가 없어 구글 광고
            "허위 긴급성/가짜 재고" 정책 위반 소지. 50% OFF(실 할인)·launchPrice 배지는 유지. */}

        {/* W4: 가치 강조 — "1회 결제 = 총 3개 버전 일정" */}
        <p className="mt-3 text-[14px] font-semibold text-ec-ink">
          {fillPrice((p as { valueBannerMain?: string }).valueBannerMain || '{price} — 3 itineraries total!', language)}
        </p>
        <p className="ec-body-sm text-ec-ink-3">
          {(p as { valueBannerSub?: string }).valueBannerSub || '1 purchase + 2 Free Revisions = 3 completely different versions'}
        </p>
      </div>
      )}

      <h3 className="ec-h3 mt-5 customer-purchase-title">{p.fullPlanTitle}</h3>
      {!(user && aiCoupon) && <p className="ec-body-sm ec-measure mt-2 text-ec-ink-3">{p.fullPlanDesc}</p>}

      {/* Feature checklist */}
      <ul className="mt-4 grid gap-x-6 sm:grid-cols-2">
        {features.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2 border-b border-ec-line py-2 text-[14px] text-ec-ink-2">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ec-brand" aria-hidden />
            <span>{text}</span>
          </li>
        ))}
      </ul>

      {/* 2026-12-23: 맛집·카페 지도 60일 포함 안내. 돈을 내는 구매에만 들어 있다(무료 쿠폰·무료 수정은 지도가 열리지 않는다).
          확인한 집이 40곳을 넘기 전에는 아무것도 그리지 않는다. */}
      {couponParam === null && !revisionMode && (
        <FoodMapNote where="checkout" language={isLanguage(language) ? language : 'en'} uid={uid} />
      )}

      {/* PRIMARY CTA — paid plan (Klook pattern: single primary action) */}
      <div className="mt-6 flex flex-col gap-4">
        {/* Email input — required for the paid flow */}
        <label className="block">
          <span className="ec-eyebrow customer-purchase-field-label">{p.emailPlaceholder}</span>
          <input
            type="email"
            value={userEmail}
            onChange={e => setUserEmail(e.target.value)}
            placeholder={p.emailPlaceholder}
            className="ec-field mt-1.5"
            required
          />
        </label>

        {/* Preview-lead opt-in (2026-08-19) — optional, unchecked by default. Fires
            /api/preview-lead fire-and-forget on check + valid email; never gates payment. */}
        <label className="flex items-start gap-2.5 cursor-pointer customer-purchase-consent">
          <input
            type="checkbox"
            checked={wantsPreviewTips}
            onChange={e => setWantsPreviewTips(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded-ec-sm border-ec-line-2 bg-ec-raised accent-ec-brand"
          />
          <span className="ec-body-sm text-ec-ink-3">
            {language === 'ja' ? '旅の準備のコツとこの日程のリマインダーをメールで受け取る（任意）'
              : language === 'zh' ? '通过邮件接收旅行准备提示和此行程的提醒（可选）'
              : language === 'en' ? 'Get travel tips and a reminder for this itinerary by email (optional)'
              : '여행 준비 팁과 이 일정 리마인더를 이메일로 받아볼게요 (선택)'}
          </span>
        </label>

        {/* Feature recap (compact, was the OptionAButton list) */}
        <ul className="ec-panel-quiet space-y-1">
          {[p.optionAfeature1, p.optionAfeature2, p.optionAfeature3, p.optionAfeature4, p.optionAfeature5].map((f) => (
            <li key={f} className="flex gap-2 text-[13px] text-ec-ink-2 customer-purchase-recap">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ec-brand" aria-hidden /><span>{f}</span>
            </li>
          ))}
          <li className="flex gap-2 text-[13px] font-semibold text-ec-ink customer-purchase-recap">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ec-brand" aria-hidden />
            <span>{p.optionAfeatureRevision || '2 Free Revisions included'}</span>
          </li>
        </ul>

        {/* Primary action — paid PayPal flow.
            2026-05-05: bundle toggle "Already booked? Get free" CTA 분기 제거. */}
        {isGeneratingPlan ? (
          <div className="space-y-3">
            {/* 4-step 진행 + 꿀팁 슬라이드 (en/ja/zh: 한국 여행 꿀팁 10개, ko: 기존 한국어 팁) */}
            {/* P163: 일수별 동적 ETA — lastValues.current.durationDays 전달 */}
            <TriviaLoadingAnimation p={p} lang={language} durationDays={lastValues?.current?.durationDays as number | undefined} />
            {/* 안심 메시지 — 이메일로도 발송됨을 명시 (booking confirmation 이미 발송) */}
            <div className="border-l-2 border-ec-brand pl-3">
              <p className="text-[14px] font-semibold text-ec-ink">{p.planReadyEmailTitle}</p>
              <p className="ec-body-sm text-ec-ink-3">{p.planReadyEmailSub}</p>
            </div>
          </div>
        ) : revisionMode && revisionPlanId ? (
          <button
            onClick={() => { const v = lastValues.current; if (v) onRevisionRegenerate(v, revisionPlanId, revisionToken, revisionReason, revisionNote, avoidList); }}
            disabled={!lastValues.current}
            type="button"
            className="ec-btn ec-btn-primary w-full">
            {p.freeRegeneration || 'Free Regeneration'} {'—'} {p.createNewPlan || 'Create New Plan'}
          </button>
        ) : authLoading ? (
          /* P315: auth 확정 전 깜빡임 방지 — guest 에게 PayPal 버튼이 잠깐 보였다가
             사라지는 것 차단. 보통 수십 ms. */
          <div className="flex items-center justify-center gap-2 py-4 text-[14px] text-ec-ink-3" role="status" aria-live="polite">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-ec-line border-t-ec-brand" aria-hidden />
            {p.loading}
          </div>
        ) : (!user && !guestCheckoutEnabled) ? (
          /* P315: flag OFF 시 비로그인 결제 차단(현행 — backend verifyUserToken 401 → "돈 내고
             실패" 방지). flag ON 이면 아래 else 로 빠져 게스트 결제 + 가입 당근(backend handlerCore
             가 같은 플래그로 게스트 PayPal 결제를 받아줌 → "돈 내고 실패" 없음). */
          <div className="space-y-3 border-t border-ec-line pt-4">
            <p className="ec-body-sm text-ec-ink-2">{p.loginToPayDesc}</p>
            <button
              onClick={handleSignIn}
              disabled={signingIn}
              type="button"
              className="ec-btn ec-btn-primary w-full"
            >
              {signingIn ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-ec-line border-t-ec-on-brand" aria-hidden />
              ) : (
                <LogIn className="h-4 w-4" aria-hidden />
              )}
              <span>{p.loginToPay}</span>
            </button>
            <button
              onClick={() => setPhoneModalOpen(true)}
              type="button"
              className="ec-btn ec-btn-secondary w-full"
            >
              <Phone className="h-4 w-4" aria-hidden />
              <span>
                {language === 'ja' ? '電話番号でログイン'
                  : language === 'zh' ? '使用电话号码登录'
                  : language === 'en' ? 'Sign in with phone'
                  : '전화번호로 로그인'}
              </span>
            </button>
          </div>
        ) : (
          <>
            {!user && (
              /* 게스트 결제 (flag ON): 가입은 당근(선택) — 벽 아님, 결제는 누구나. */
              <div className="border-l-2 border-ec-line pl-3">
                <p className="ec-body-sm text-ec-ink-2">
                  {(p as { guestSignupNudge?: string }).guestSignupNudge
                    || 'Sign up free — save your plan + 2 revisions + 5% off charters'}
                </p>
                <button onClick={handleSignIn} disabled={signingIn} type="button"
                  className="ec-btn ec-btn-quiet ec-btn-sm mt-1 px-0">
                  {(p as { guestSignupCta?: string }).guestSignupCta || 'Sign up free'}
                </button>
              </div>
            )}
            {/* 2026-12-23: 차터를 예약한 손님은 돈을 내기 전에 무료 이용권이 있다는 것을 알아야 한다. */}
            {couponParam === null && !revisionMode && !hasPendingIssuance && (<>
              {askFirst && (
                <div role="status">
                  <p className="text-[14px] font-semibold text-ec-ink">{askFirst === 'used' ? perkCopy.alreadyUsed : `${perkCopy.failed} ${perkCopy.unsure}`}</p>
                  <div className="flex flex-wrap gap-4">
                    <button type="button" onClick={charterPerk.refresh} className="ec-btn ec-btn-quiet min-h-[44px] px-0">{perkCopy.retry}</button>
                    {askFirst === 'used' && !wasTold && (
                      <button type="button" onClick={choosePay} className="ec-btn ec-btn-quiet min-h-[44px] px-0">{perkCopy.payAnother}</button>
                    )}
                  </div>
                </div>
              )}
              {/* 송금 안내를 연 뒤에는 이미 보냈을 수 있어, 그 화면을 치우는 무료 단추 대신 글로 알린다. */}
              {passAfterQr ? (
                <p role="status" className="text-[14px] font-semibold text-ec-ink">{passAfterQr}</p>
              ) : charterPass ? (
                <div className="ec-panel-quiet space-y-2">
                  <p className="text-[14px] font-semibold text-ec-ink">{perkCopy.passReady}</p>
                  <button type="button" onClick={() => applyCharterPass(charterPass.code)} disabled={isGeneratingPlan}
                    className="ec-btn ec-btn-primary w-full">{perkCopy.passUse}</button>
                </div>
              ) : charterPerk.state === 'checking' ? (
                <p role="status" className="ec-body-sm text-ec-ink-2">{perkCopy.checking}</p>
              ) : askFirst ? null : (
                <p className="ec-body-sm text-ec-ink-2">
                  <Link to={CHARTER_PLAN_PERK_PATH} className="underline underline-offset-4">{perkCopy.planner}</Link>
                </p>
              )}
            </>)}
            {/* 결제와 무료 쿠폰 모두 누르기 전에 보는 기한을 알린다. */}
            <PlanPeriodNotice trip={lastValues.current} language={language} />
            {/* 쿠폰함 경유 흐름 (2026-06-28): 큰 "무료 쿠폰으로 받기" 버튼 제거.
                ?coupon=CODE 가 검증된 AI 무료쿠폰과 일치 → "적용됨 · 0원" 안내 + 진행 버튼.
                결제(0원) 로직은 기존 onPaymentSuccess('', code) 그대로 (트리거만 이동). */}
            {couponBlocked ? (
              <div className="ec-panel-quiet space-y-2" role={couponState.state === 'error' ? 'alert' : 'status'} aria-live="polite">
                <p className="text-[14px] font-semibold text-ec-ink">
                  {couponState.state === 'loading' ? p.aiCouponChecking
                    : charterPerk.used.includes(couponParam || '') ? perkCopy.alreadyUsed
                    : passAlive && days > CHARTER_PLAN_PERK_MAX_DAYS ? perkCopy.tooLong
                    : couponState.state === 'review' ? p.aiCouponReviewTitle
                      : couponState.state === 'error' ? p.aiCouponLookupError : p.aiCouponUnavailable}
                </p>
                {couponState.state === 'review' && <p className="ec-body-sm text-ec-ink-2">{p.aiCouponReviewBody}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => { setReadAttempt(attempt => attempt + 1); if (isCharterCode) charterPerk.refresh(); }}
                    disabled={couponState.state === 'loading' || !uid}
                    className="ec-btn ec-btn-secondary min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    {p.aiCouponRecheck}
                  </button>
                  <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer"
                    className="ec-btn ec-btn-quiet min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    {p.aiCouponSupport}
                  </a>
                  {/* 차터 이용권을 못 쓰는 일정(6일 이상, 취소된 예약)이어도 결제하고 만들 길은 남긴다. */}
                  {isCharterCode && couponState.state !== 'loading' && (
                    <button type="button" className="ec-btn ec-btn-quiet min-h-[44px]"
                      onClick={() => setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('coupon'); return next; })}>
                      {charterPerk.used.includes(couponParam || '') ? perkCopy.payAnother : perkCopy.payInstead}
                    </button>
                  )}
                </div>
              </div>
            ) : user && aiCoupon ? (
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-ec-success">
                  <Ticket className="h-4 w-4 shrink-0" aria-hidden />
                  {(p as { aiCouponApplied?: string }).aiCouponApplied || '무료 쿠폰 적용됨 · 0원'}
                </p>
                <button
                  onClick={handleCouponProceed}
                  disabled={isGeneratingPlan || isSending}
                  type="button"
                  className="ec-btn ec-btn-primary w-full"
                >
                  {(p as { aiCouponProceed?: string }).aiCouponProceed || '무료 쿠폰으로 일정표 받기'}
                </button>
              </div>
            ) : hasPendingIssuance ? (
              <p role="status">{tabHold ? p.aiIssuanceCheckoutBlocked : p.aiIssuanceBody}</p>
            ) : hidePay ? null : (
              <PayPalBookingButton
                productType="ai-planner-full" passengers={1} dateStart="" dateEnd=""
                priceKRW={AI_PLANNER_REFERENCE_KRW} p={p} lang={language}
                // 🔴 2026-07-29: 화면이 보여준 금액을 서버에 함께 보낸다.
                //   서버 산정치와 1센트 이상 다르면 createPaypalOrder 가 409 로 결제를 만들지 않는다
                //   (표시가 ≠ 청구가 방지).
                expectedUSD={AI_PLANNER_FULL_USD}
                memo={`Full itinerary for: ${userEmail}`}
                itineraryData={resultQuick}
                plannerInput={lastValues.current ? buildPlannerOrderInput(lastValues.current, language) : undefined}
                onPaymentSuccess={onPaymentSuccess}
                onVerifiedPayPalFinal={onVerifiedPayPalFinal}
                canStartAiCheckout={canStartAiCheckout}
                onAiCheckoutStarted={(attemptId, startedUid) => { markOpened('paypal'); onAiCheckoutStarted?.(attemptId, startedUid); }} // 시작한 결제의 버튼은 끝까지 둔다
                confirmStart={confirmPay}
                onQrOpened={() => markOpened('qr')}
                aiCheckoutBlockedMessage={p.aiIssuanceCheckoutBlocked}
                checkoutWaitMessage={charterPerk.state === 'checking' ? perkCopy.wait : holdPay ? (askFirst === 'used' ? perkCopy.alreadyUsed : perkCopy.unsure) : passAfterQr || undefined}
                userEmail={userEmail}
              />
            )}

            {/* AI 플랜은 디지털 상품(즉시 다운로드)이라 환불 불가 — 소비자 사전 고지. */}
            {!aiCoupon && (
              <p className="ec-body-sm text-ec-notice">
                {(p as { aiPlanNoRefundNotice?: string }).aiPlanNoRefundNotice
                  || 'AI Plans are digital products delivered immediately and are non-refundable. Charter and tour bookings follow our standard refund policy.'}
              </p>
            )}
          </>
        )}

        {planError && (
          <div className="ec-error-note" role="alert">
            <span>
              {planError}{' '}
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {p.contactWhatsApp || 'Contact us on WhatsApp'}
              </a>
            </span>
          </div>
        )}

        {/* Satisfaction guarantee */}
        <p className="flex items-center gap-2 border-t border-ec-line pt-3 text-[13px] text-ec-ink-3 customer-purchase-note">
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{p.upgradeNotice}</span>
        </p>
      </div>

      {/* P315: 전화번호 로그인 모달 (비로그인 결제 게이트 fallback). signInWithGoogle
          이 Google 처리, 이건 Google 계정 없는 손님용. position:fixed 라 DOM 위치 무관. */}
      {phoneModalOpen && (
        <Suspense fallback={null}>
          <PhoneSignInModal
            language={language === 'ko' || language === 'en' || language === 'ja' || language === 'zh' ? language : 'en'}
            onClose={() => setPhoneModalOpen(false)}
            onSuccess={() => setPhoneModalOpen(false)}
          />
        </Suspense>
      )}
    </section>
  );
}
