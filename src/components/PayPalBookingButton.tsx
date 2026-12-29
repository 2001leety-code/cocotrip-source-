import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { Tag, Check, AlertCircle, Ticket, Sparkles, ChevronDown, ChevronUp, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { track as posthogTrack } from '@/lib/posthog';
import { trackPaidConversion, trackBeginCheckout, getAttributionSnapshot } from '@/lib/analytics';
import { getStayCode } from '@/lib/stayCode';
import { useLoyalty } from '@/hooks/useLoyalty';
import { formatCouponLabel, formatCouponValue } from '@/lib/couponPresentation';
import { useAuth } from '@/hooks/useAuth';
import { blockCouponForMissingEmail } from '@/lib/connectEmail';
import { useGuestSignup } from '@/hooks/useGuestSignup';
import { haptic } from '@/lib/haptic';
import { ESTIMATE_SET, TOUR_CARD_SET } from '../../api/_shared/day-tour-cards.js';
import { authFetch } from '@/lib/authFetch';
import { formatPrice } from '@/lib/exchange-rate';
import { discountV2Enabled } from '@/lib/discountFlags';
import { charterOptionsBody } from '@/lib/charterExtras';
import { EXTRA_CHARGES } from '@/data/charterPricing';
import { tourSlotBody, SLOT_REJECT_LABELS } from '@/lib/tourSlotBooking';
import { sharedTourRejectText } from '@/lib/sharedTour';
import { OVER_CAPACITY_CODE, overCapacityText } from '@/lib/passengerCap.js';
import { useSiteDeposit } from '@/hooks/useSiteDeposit';
import { DepositSplit } from '@/components/DepositSplit';
import { depositMoney } from '@/lib/depositMoney';
import { depositWords } from '../../api/_shared/site-deposit.js';
import { fillPrice } from '@/lib/aiPlannerPrice';
import { charterCheckoutExpectedUsd, charterUsdFromKrw } from '@/lib/charterUsd';
import { GuestSignupNudge } from '@/components/GuestSignupNudge';
import { CharterPlanPerkDone, CharterPlanPerkOffer } from '@/components/CharterPlanPerkNote';
import { usePaymentRecovery, reconcilePayment, classifyCaptureResponse, closedCopy, recoveryCopy, recoveryHeadline, isForeignPointer, foreignPointerStays, shownOrderID, maskOrderID, readOrderRecovery, writePaymentRecovery, nextPointer, type CaptureOutcome, type PaymentRecovery } from '@/lib/paymentRecovery';
import type { Language } from '@/i18n';
import { bookingPickupTime, hhmm } from '../../api/_shared/pickup-time.js';
import { snapshotPickup, pickupForOrder, type PickupSnapshot, type PickupRide } from '@/lib/confirmedPickup';
import { ConfirmedPickupRows } from './ConfirmedPickupRows';
import { customerThemeClass } from '@/lib/customerNight';
import '@/styles/cream-booking.css';
import { dayClosedCopy } from '@/lib/dayBlocks';
import { resolvePrepayErrorMessage, resolveCaptureErrorMessage } from '@/pages/PlannerPage/hooks/errorMessages';
import { auth as firebaseAuth } from '@/lib/firebase-auth';
import { readEstimateConsentUpdate, type EstimateConsentUpdate } from '@/lib/estimateConsent';
import { holdAiCheckoutInThisTab } from '@/lib/aiPlanIssuanceNotice';
import { readAiCheckoutScope, rememberAiCheckoutScope, newAiCheckoutAttemptId, type AiCheckoutScope } from '@/lib/aiCheckoutScope';
import { isMeetingPointProduct, meetingPointFor } from '@/lib/meetingPoint';
import { WHATSAPP_URL } from '@/lib/contact';

// SDK 차단·로드 실패 시 fallback — paypal.me QR (외부 redirect, paypalobjects.com 무관).
// lazy import 로 첫 paint 영향 0.
/** 날짜 예약에서 PayPal 창이 열리지 않을 때 — 결제할 다른 길은 없으니 연락할 곳을 알려 준다. */
const PAY_HELP = {
  ko: '결제 창이 열리지 않으면 WhatsApp으로 문의해 주세요',
  en: 'Payment not opening? Contact us on WhatsApp',
  ja: '決済画面が開かない場合は、WhatsAppでお問い合わせください',
  zh: '如果付款窗口无法打开，请通过 WhatsApp 联系我们',
} as const;
const PayPalQrPanel = lazy(() =>
  import('./PayPalQrPanel').then((m) => ({ default: m.PayPalQrPanel })),
);

/** Windows on <body> stand outside the page's theme box: cream pages hand the class on, every other page adds nothing. */
const creamScope = () => (customerThemeClass(window.location.pathname) === 'ec-cream' ? ' ec-cream' : '');

/** PayPal 결제 컴포넌트에서 사용하는 i18n 키 */
interface BookingDict {
  paypalSdkError?: string;
  paypalError?: string;
  paypalCancel?: string;
  paypalLoading?: string;
  paypalBookBtn?: string;
  paypalRateLabel?: string;
  paypalRetry?: string;
  [key: string]: unknown;  // 추가 키 허용 (하위 호환)
}

/** 공항 픽업 부가 정보 — 터미널/편명/수하물. */
// batch 9 (B9-21): terminal 값을 ICN 외 공항(GMP 국내선/국제선 등)으로 확장.
//   ICN: 'T1' | 'T2', GMP: 'GMP_DOM' | 'GMP_INT', PUS/CJU: undefined.
export interface AirportBookingInfo {
  terminal?: string;
  flightNumber?: string;
  luggage?: { small?: number; medium?: number; large?: number };
}

interface Props {
  productType: string;
  passengers: number;
  dateStart?: string;
  dateEnd?: string;
  priceKRW: number;
  /** 🔴 2026-07-29: 화면이 손님에게 보여준 USD 금액. 서버 산정치와 다르면
   *  createPaypalOrder 가 409(AMOUNT_MISMATCH)로 결제를 만들지 않는다.
   *  고정 USD 판매 상품(AI 플래너)에서 표시가 != 청구가를 구조적으로 차단한다. */
  expectedUSD?: number;
  /**
   * 🔴 2026-07-30 (P0-2): 결제를 막아야 하는 상태. 추정가 상품의 정산조건 미동의 등.
   * CTA 비활성 + 클릭해도 주문 생성 요청 자체를 만들지 않는다(화면만 잠그면 우회 가능).
   */
  disabled?: boolean;
  /**
   * 🔴 2026-07-30 (P0-2): 추정가(charter_custom_estimate) 정산조건 동의.
   * 서버가 정책 버전을 검증하고(fail-closed) **서버 시각**으로 기록한다 — 클라 시각은 안 보낸다.
   */
  estimateConsent?: { agreed: boolean; policyVersion: string };
  /** 2026-12-14: 서버가 옛 동의 판(ESTIMATE_CONSENT_STALE)을 거절했을 때(주문은 안 만들어졌다). 부른 쪽은 동의 체크를 푼다.
   *  next = 서버가 준 지금 판·글·안내 → 부른 쪽이 그 글을 동의 상자에 띄우고 그 판으로 보낸다(새로 고침 없음).
   *  next = null(서버 응답 꼴 이상) → 이 버튼이 결제를 잠그고 "다시 시도" = 새로 고침. 부른 쪽은 입력을 저장한다. */
  onEstimateConsentStale?: (next: EstimateConsentUpdate | null) => void;
  /** i18n dict — 옵션 (호출처 일부 InlineBookingCard 가 미전달, 기본값 {}로 처리) */
  p?: BookingDict;
  lang: string;
  pickupLocation?: string;
  dropoffLocation?: string;
  vehicleType?: string;
  memo?: string;
  itineraryData?: unknown;
  /** Called after PayPal capture succeeds — parent handles next step (e.g. AI plan generation) */
  onPaymentSuccess?: (orderID: string) => void | Promise<void>;
  /** AI-only observation of verified final. False stops auto-issuance, not capture recovery. */
  onVerifiedPayPalFinal?: (scope: AiCheckoutScope | null, orderId: string) => boolean | 'known-complete';
  canStartAiCheckout?: () => boolean;
  onAiCheckoutStarted?: (attemptId: string, uid: string | null) => void;
  aiCheckoutBlockedMessage?: string;
  /** 2026-12-23: 새 결제를 잠깐 막는 동안(무료 이용권 확인 중)의 안내. 확인이 끝나면 비고, 그때 이 안내도 화면에서 지운다. */
  checkoutWaitMessage?: string;
  /** 송금(QR) 안내를 열었다 — 여기부터는 손님이 이미 보냈을 수 있어, 부르는 화면이 이 칸을 치우면 안 된다. */
  onQrOpened?: () => void;
  /** 새 결제(PayPal·QR)를 시작하기 직전에 묻는다. false = 시작하지 않는다(까닭은 부르는 화면이 보인다). */
  confirmStart?: () => Promise<boolean>;
  /** 현재 사용자 이메일 — 테스트 계정 감지용 */
  userEmail?: string;
  /** 2026-12-11 ①: 예약자(폼) 성·이름·이메일 — 예약 문서에 남고 확인 메일·확정 화면에 쓰인다. 비면 PayPal 값.
   *  checkoutKey 에 넣지 않는다(고칠 때마다 PayPal 창이 닫히지 않게). 서버가 정리·형식 검사를 한다. */
  bookerLastName?: string;
  bookerFirstName?: string;
  bookerEmail?: string;
  /** 공항 픽업 전용 부가 정보 (터미널/편명/수하물) */
  airport?: AirportBookingInfo;
  /** charter_custom_estimate 결제용 — backend로 전달, priceKRW override */
  customAmountKRW?: number;
  /** PR-R (2026-05-08): 픽업 시각 (HH:mm KST). 서버 마감 검증 기준. */
  pickupTime?: string;
  /** PR-R (2026-05-08): 투어 일수. >= 2 일 때 multi_day cutoff (48h) 적용. */
  durationDays?: number;
  /** 2026-06-02: 도시간 transfer/멀티데이/투어 시간제 backend 재계산용 — matrix km 조회 키.
   *  createPaypalOrder body 에 전달. 미전달 시 backend resolveXxxCheckoutKrw 에서 km=null → total null → 결제 불가.
   *  ⚠️ 플래그 ON + 이 값 미전달 = 활성화해도 결제 0. 각 서비스 UI 에서 state.origin/dest 기반 전달 필수. */
  originKey?: string;
  destKey?: string;
  /** 'oneway' | 'roundtrip' — transfer service 전용. 미전달 시 'oneway' fallback. */
  tripType?: 'oneway' | 'roundtrip';
  /** transfer/tour_hourly 결제 시 backend 차종 재계산용 */
  vehicle?: string;
  /** FEATURE_CHARTER_WAYPOINTS: 경유지 경로 좌표(출발/경유/도착 lng·lat). 있으면 createPaypalOrder 가
   *  동일 좌표로 TMAP 경로 km 를 재조회해 청구(P311, 클라 가격 불신). 미전달=기존 matrix 경로. */
  routeCoords?: { origin: { lng: number; lat: number }; dest: { lng: number; lat: number }; waypoints: { lng: number; lat: number }[] };
  /** 들르는 곳 수(차터 화면, 없으면 0). 여러 날 차터는 이 수 없이 온 주문을 서버가 거절한다(multiday-stops.js). */
  stopCount?: number;
  /** 2026-06-28 트립닷컴식 예약정보 — 개인정보/이용약관 동의 여부. (금액 로직 무관, 추적용 보존.)
   *  ⚠️ 결제 금액·capture·멱등성 로직 무관. createPaypalOrder/capturePaypalOrder body 에
   *  additive 로 전달만 → 백엔드가 booking 레코드에 컴플라이언스 메타로 보존. 미전달 시 false. */
  termsAgreed?: boolean;
  /** 2026-06-29 마케팅(선택) 정보 수신 동의 — termsAgreed 와 독립. 금액/게이트 무관, capture body 로
   *  보존만(미동의해도 결제 진행). 미전달 시 false. */
  marketingConsent?: boolean;
  /** 🔴 2026-07-18 차터 옵션 청구 fix: 위저드 옵션(면허가이드·픽켓·카시트·야간) — createPaypalOrder 가
   *  서버 spec 으로 금액 재계산해 가산(api/_shared/charter-extras.js). 미전달 = 옵션 없음(기존 동작). */
  options?: { licensedGuide?: boolean; airportPicket?: boolean; childSeat?: boolean; night?: boolean };
  /** 🔴 2026-08-08 투어 슬롯 정원(오버부킹 방지) — createPaypalOrder 가 pre-lock, capturePaypalOrder 가
   *  confirm 을 거는 데 필요한 4필드. **4개가 전부 있을 때만** 서버가 잠금을 건다(하나라도 없으면 조용히
   *  스킵) → tourSlotBody 로 all-or-nothing 전송. 슬롯 없는 상품(AI 플래너·차터)은 미전달 = 기존 동작.
   *  금액과 무관 — 정원 검증에만 쓰인다. */
  tourId?: string;
  /** 투어 창에서 온 주문이라는 표시(투어 id). 서버가 가격이 바뀌기 전에 열어 둔 옛 화면을 가려낸다(api/_shared/old-nami-page.js). */
  tourPage?: string;
  /** 쉬는 날 다른 길에 동의했을 때 그 길의 id (api/_shared/closed-days.js courseSwap). */
  courseSwap?: string;
  tourSlotId?: string;
  /** 슬롯 정원을 세는 기준 일자 (YYYY-MM-DD). 보통 dateStart 와 같다. */
  bookingDate?: string;
  slotCapacity?: number;
  /** 이 화면이 손님에게 보여 준 시간대의 시작 시각. 서버가 지금 시각과 견줘 다르면(또는 안 왔으면) 주문 전에 멈춘다. */
  slotStartTime?: string;
  /** Full planner travel input for the server's prepayment coverage check. */
  plannerInput?: Record<string, unknown>;
  /** 공연 전용 밴(concert_van_*). 있으면 주문 요청에 이 상품의 칸만 보낸다(api/_shared/concert-van.js checkConcertVanOrder).
   *  거절 문구 = p.vanErrors[서버 코드], 막혔을 때 길 = p.vanContact(WhatsApp) — 이 상품은 QR·수동 결제가 없다. */
  concertVan?: { concertId: string; showDate: string; showTime: string; venueKey: string; hotelName: string; hotelAddress: string; phone: string; pickupTime?: string };
  /** Concert van: what the section around the button must know. `open` = the PayPal window of an order is open, `locked` = an order is being made, charged or checked (its answers and the clock must stand still). */
  onVanState?: (state: ConcertVanPayState) => void;
  /** 이 단추가 띄운 결과 창을 닫는 함수, 돈을 처리하거나 그 결제를 다시 확인하는 중이면 'busy', 아니면 null. 부르는 창이 폰의 뒤로 단추를 맞게 받게 한다. */
  onWindowChange?: (shown: PayWindow) => void;
  /** Concert van: this order as [name, value] rows, for the notice of an unfinished payment and the confirmation (the form may show another concert by then). */
  vanFacts?: [string, string][];
}

const QR_ACCOUNT_CHANGED: Record<Language, string> = {
  en: 'The account changed, so the QR transfer screen was closed. If you already sent the money, do not pay again. Message us on WhatsApp with your PayPal receipt.',
  ko: '계정이 바뀌어 QR 송금 화면을 닫았습니다. 이미 송금하셨다면 다시 결제하지 마시고, PayPal 영수증과 함께 WhatsApp으로 문의해 주세요.',
  ja: 'アカウントが変わったため、QR送金の画面を閉じました。すでに送金済みの場合は再度お支払いせず、PayPalの領収書を添えてWhatsAppでお問い合わせください。',
  zh: '账户已更改，因此QR转账页面已关闭。如果您已经转账，请勿重复付款，请附上PayPal收据通过WhatsApp联系我们。',
};

interface RateInfo {
  usdAmount: string;
  currentRate: number;
  displayKRW: string;
  displayUSD: string;
  orderID: string;
}

export type PayWindow = 'busy' | (() => void) | null;

export interface ConcertVanPayState { open: boolean; locked: boolean; krw: number; usd: number }

interface SuccessData {
  askedAs: string | null; // member who asked for this answer
  /** 2026-12-22 Astra 3rd review #2·#3: the order was made on this page by the one who asked (else it came back from a record). */
  madeHere: boolean;
  /** Astra extra review #1: the order was made on this page at all (by whoever). */
  madeOnPage: boolean;
  /** The dates this page ordered with (never the form's current dates). */
  dates: { start: string; end: string } | null;
  ride?: PickupRide | null;
  /** Concert van: what was ordered, also after a reload. */
  facts: [string, string][];
  productType: string;
  orderID: string;
  payerName: string;
  payerEmail: string;
  /** 2026-12-11 ①: server-cleaned booker (form) values; shown before the payer values when present. */
  bookerName: string;
  bookerEmail: string;
  amount: string;
}

declare global {
  interface Window {
    paypal?: {
      Buttons: (config: Record<string, unknown>) => { render: (selector: string) => void; isEligible: () => boolean };
      FUNDING: Record<string, string>;
    } & Record<string, unknown>;
  }
}

// Launch (2026-04-30) 부터 live 결제만 사용. sandbox 분기 필요 시 이메일 추가.
// 2026-05-03: 운영자(태연) 본인 결제+환불 end-to-end 테스트용. sandbox PayPal +
// 🧪 bypass 버튼 노출. 운영 안정 후 제거 가능.
const TEST_ACCOUNTS: string[] = ['2001leety@gmail.com'];

function currentUid(): string | null { return firebaseAuth.currentUser?.uid || null; }
function safeCanStart(fn: () => boolean): boolean { try { return fn() === true; } catch { return false; } }

function FactRows({ facts, className = '' }: { facts: [string, string][]; className?: string }) {
  return facts.map(([name, value]) => (
    <div key={name} className={`flex justify-between items-start gap-3 ${className}`}>
      <span className="text-white/55 shrink-0">{name}</span>
      <span className="text-white/80 text-right min-w-0 break-words [overflow-wrap:anywhere]">{value}</span>
    </div>
  ));
}

export function PayPalBookingButton({ productType, passengers, dateStart = '', dateEnd = '', priceKRW: rawPriceKRW, expectedUSD, disabled = false, estimateConsent, onEstimateConsentStale, p = {}, lang, pickupLocation = '', dropoffLocation = '', vehicleType = '', memo = '', itineraryData, onPaymentSuccess, onVerifiedPayPalFinal, canStartAiCheckout, onAiCheckoutStarted, aiCheckoutBlockedMessage, checkoutWaitMessage, onQrOpened, confirmStart, userEmail = '', bookerLastName = '', bookerFirstName = '', bookerEmail = '', airport, customAmountKRW, pickupTime = '', durationDays, originKey, destKey, tripType, vehicle, routeCoords, stopCount, termsAgreed, marketingConsent, plannerInput, concertVan, onVanState, onWindowChange, vanFacts, tourPage, courseSwap, slotStartTime, options, tourId, tourSlotId, bookingDate, slotCapacity }: Props) {
  // 슬롯 정원 4필드 — create/capture 두 요청에 **같은 값**이 실려야 pending → confirmed 가 이어진다.
  // 한 번만 계산해 두 곳에서 공유(한쪽만 고치는 사고 방지).
  const slotFields = tourSlotBody({ tourId, tourSlotId, bookingDate, slotCapacity });
  // 이슈 18: userId 필요 — Firestore 개인 쿠폰 검증 시 backend에 전달.
  // B-9 (2026-05-12): authUser 를 isSandboxAccount 계산에도 재사용. hook 호출 1회로 통합.
  const { user: authUser, loading: authLoading } = useAuth();
  const authUserId = authUser?.uid ?? null;
  // B-9 (2026-05-12): Test Mode 버튼은 Firebase auth + email input 둘 다 admin email 매칭
  // 시에만 노출. ADMIN-BYPASS- 흐름은 server-side 가 Firebase ID token 으로 admin 검증
  // — 미로그인 시 무조건 401. userEmail input 만으로는 부족.
  const adminEmailMatched = TEST_ACCOUNTS.includes(userEmail.toLowerCase().trim());
  const firebaseEmailMatched = !!(authUser?.email && TEST_ACCOUNTS.includes(authUser.email.toLowerCase().trim()));
  const isSandboxAccount = adminEmailMatched && firebaseEmailMatched;
  // 🔴 돈 버그 fix (2026-06-14): 쿠폰 피커는 FEATURE_DISCOUNT_V2 활성 시에만 노출.
  //   v2 OFF(현 prod 기본)면 createPaypalOrder 가 쿠폰 할인을 청구가에 미반영(정가 청구)하므로
  //   피커를 보이면 화면 할인가 ≠ 실제 정가 청구 + 1회용 쿠폰 소진(capture) = 초과청구·쿠폰 손실.
  //   백엔드 청구·소진 게이트(createPaypalOrder.js:237, capturePaypalOrder coupon pre-lock)와
  //   동일 플래그로 일관 — v2 OFF: 정가·쿠폰 미노출·미소진 / v2 ON: 정상 동작.
  const isAiPlannerProduct = productType.startsWith('ai-planner') || productType.startsWith('ai_planner');
  const showCouponPicker = discountV2Enabled() && !isAiPlannerProduct;
  // customAmountKRW (charter_custom_estimate) 가 있으면 priceKRW override — 5/4 추가
  const priceKRW = customAmountKRW != null && customAmountKRW > 0 ? customAmountKRW : rawPriceKRW;
  const isCharterFamilyProduct = productType.startsWith('charter_')
    || productType.startsWith('airport_')
    || productType.startsWith('combo_')
    || !!concertVan;
  console.log('[PayPal Props]', { productType, passengers, dateStart, dateEnd, priceKRW });
  const [paypalReady, setPaypalReady] = useState(false);
  const [loading,     setLoading]     = useState(false);
  const [showPaypal,  setShowPaypal]  = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successData, setSuccessData] = useState<SuccessData | null>(null);
  const pickupRef = useRef<PickupSnapshot | null>(null);
  // Concert van: the facts of the open order, taken like pickupRef when it is made, with the member who asked for it. Only this open form knows them: no answer of the server
  //   and no storage names the concert. After a reload the notice shows the order number, as for every product; the mail has the rest.
  const [orderFacts, setOrderFacts] = useState<{ orderID: string; uid: string; facts: [string, string][] } | null>(null);
  const factsOf = (orderID: string) => orderFacts && orderFacts.orderID === orderID && (!orderFacts.uid || orderFacts.uid === currentUid()) ? orderFacts.facts : [];
  // 2026-12-22 Astra 3rd review #2·#3: the orders made on THIS page, with the dates each was ordered for. Only these show their full
  //   number, amount and date on the result screens. An order that came back from a stored record (a shared browser's earlier guest,
  //   another tab, a reload) shows a masked number and no amount, and never the date that is typed in the form now.
  //   Astra final review #4: each order also keeps WHO made it and the count of member changes at that moment, so a new visitor who
  //   signs in on the same open window is never taken for the one who ordered.
  const madeHereRef = useRef(new Map<string, { start: string; end: string; uid: string; epoch: number }>());
  const madeByAsker = (orderID: string, askedAs: string | null) => {
    const made = madeHereRef.current.get(orderID);
    return !!made && made.uid === (askedAs || '') && made.epoch === authEpochRef.current;
  };
  // 🔴 무결성 불일치 = 예약 미확정(PAYMENT_REVIEW). 성공/실패와 구분되는 제3의 상태.
  //   paymentCaptured=false 면 돈이 실제로 안 빠진 경우(DECLINED 등) — 문구를 달리해야 한다.
  const [paymentReview, setPaymentReview] = useState<{ orderID: string; paymentCaptured: boolean; madeHere: boolean; askedAs: string | null } | null>(null);
  const [error,       setError]       = useState<string | null>(null);
  // 2026-12-14: 서버가 옛 동의 판을 거절함 → "다시 시도" = 페이지 새로 고침, QR 결제 길은 숨김(새 글에 동의 전엔 결제 길 없음).
  const [consentStale, setConsentStale] = useState(false);
  // 2026-12-22 Astra 3rd review #4: the server could not read this browser's earlier payments (503 RECOVERY_CHECK_UNAVAILABLE). One of
  //   them may be paid already, so the error offers only "try again" and contact — never the QR transfer, a second way to pay.
  //   Final review #2: it stays so (whatever error comes next) until a new order is made, i.e. until the server could read them.
  const [recheckOnly, setRecheckOnly] = useState(false);
  // 공연 전용 밴: 서버가 거절한 이유. 그때 손님이 고른 값(vanAnswers)에 묶여, 손님이 무엇이든 고치면 저절로 사라진다.
  // key null = about an earlier order: shown whatever the form says now.
  const [vanRefusal, setVanRefusal] = useState<{ key: string | null; text: string } | null>(null);
  const [rateInfo,    setRateInfo]    = useState<RateInfo | null>(null);
  const buttonsRendered = useRef(false);
  const orderRequestInFlight = useRef(false);
  // 🔴 2026-10-10 payment recovery: pointer persisted BEFORE capture; synchronous duplicate guard; the same
  //   order is reconciled through the capture endpoint ({orderID} only). Cleared only on durable success or
  //   provider-proven nonpayment. While present: no new order, no SDK reload, no QR fallback.
  const { recovery, pendingRef, remember, clearRecovery } = usePaymentRecovery('single');
  // Neutral (non-error) line: another product's confirmed order (C-1) or an open order reset by changed inputs (C-2).
  const [notice, setNotice] = useState<string | null>(null);
  // 2026-12-22 payment record: the server says this browser already paid for the same kind of booking. Held for the inputs
  //   and the member it was asked for; any change drops it (the next click asks the server again). Never stored.
  const [paidQuestion, setPaidQuestion] = useState<{ key: string; uid: string; ack: string; dates: string[]; refundPending: boolean } | null>(null);
  // checkoutKey the open PayPal order was created for (C-2).
  const orderKeyRef = useRef<string | null>(null);
  // 2026-12-20: the one order that may still be charged. checkoutKey alone is not enough: inputs changed and changed back give
  //   the next order the same key, and the first order's still-open PayPal window would be charged as well.
  const openOrderRef = useRef<string | null>(null);
  useEffect(() => () => { openOrderRef.current = null; }, []); // screen closed → its window may not charge next to a newly opened one
  const bookClicks = useRef(0); // which click a PayPal window belongs to
  const captureInFlight = useRef(false);
  // 2026-12-11 ②: screen mirror of captureInFlight (a ref does not re-render). Shows the wait notice in the
  //   yellow panel only while the capture request is actually running — not for a pointer restored after reload.
  const [capturing, setCapturing] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  // Unknown legacy scope or an observer failure is not permission for a second AI checkout.
  const [aiIssuanceHalted, setAiIssuanceHalted] = useState(false);
  const aiIssuanceHaltedRef = useRef(false);
  const rc = recoveryCopy(lang);
  const verifiedFinalRef = useRef(onVerifiedPayPalFinal);
  const canStartRef = useRef(canStartAiCheckout);
  const aiCreatedAttempts = useRef(new Map<string, string>());
  const blockedMsgRef = useRef(checkoutWaitMessage || aiCheckoutBlockedMessage);
  useLayoutEffect(() => {
    verifiedFinalRef.current = onVerifiedPayPalFinal;
    canStartRef.current = canStartAiCheckout;
    blockedMsgRef.current = checkoutWaitMessage || aiCheckoutBlockedMessage;
  }, [onVerifiedPayPalFinal, canStartAiCheckout, aiCheckoutBlockedMessage, checkoutWaitMessage]);
  const [shownWait, setShownWait] = useState(checkoutWaitMessage);
  if (shownWait !== checkoutWaitMessage) {
    setShownWait(checkoutWaitMessage);
    if (shownWait && error === shownWait) setError(null);
  }
  function aiBlockedMessage(): string {
    return blockedMsgRef.current || 'Please check your existing AI order before starting another payment.';
  }
  async function applyCaptureOutcome(outcome: CaptureOutcome, orderID: string, fresh: boolean, askedAs: string | null) {
    if (outcome.kind === 'final') {
      // 2026-12-09 C-1: a restored order of another product / flow is never this screen's booking — no confirmed
      //   overlay, no success callback; planner / cart orders keep their pointer for their own screen.
      //   Also covers a fresh capture whose screen product was switched while the capture was in flight.
      // 2026-12-22 Astra final review #3: the answer is judged against the record of THE ORDER IT IS ABOUT, never against whatever the
      //   screen shows now (another tab may have started a new charge while this answer was on its way).
      const stored = pendingRef.current && pendingRef.current.orderID === orderID ? pendingRef.current : readOrderRecovery('single', orderID);
      // 2026-12-22 Astra re-review #6 and 3rd review #7: the product the server's answer names wins over the record's (an older page
      //   could save it without one, or with the wrong one). The record is corrected so the order's own screen finds it. While it
      //   stays unknown it counts as another screen's order that is never deleted here (it may be an AI plan to issue), and a record
      //   whose product was WRONG is kept as well: something else on it may be wrong too.
      const serverProduct = typeof outcome.data.productType === 'string' && outcome.data.productType ? outcome.data.productType : undefined;
      let held: PaymentRecovery | null = stored;
      let productWasWrong = false;
      if (stored && serverProduct && stored.productType !== serverProduct) {
        productWasWrong = !!stored.productType;
        held = { ...stored, productType: serverProduct };
        const corrected = { orderID, flow: stored.flow, paymentStatus: 'CAPTURED' as const, review: false, authRequired: false, productType: serverProduct };
        if (pendingRef.current && pendingRef.current.orderID === orderID) remember(corrected, { productFromServer: true });
        else { const next = nextPointer(stored, corrected, false, Date.now(), true); if (next) writePaymentRecovery(next); }
      }
      // A checked order without any record here is still only this screen's booking when the server names this product.
      if (!held && !fresh) held = { orderID, flow: 'single', paymentStatus: 'CAPTURED', review: false, productType: serverProduct, updatedAt: 0 };
      if (held && isForeignPointer(held, 'single', productType)) {
        if (stored && !productWasWrong && !foreignPointerStays(held)) clearRecovery(orderID);
        setNotice(rc.otherOrder); setShowPaypal(false); setRateInfo(null);
        return;
      }
      clearRecovery(orderID);
      const result = outcome.data as { payerName?: string; payerEmail?: string; bookerName?: string; bookerEmail?: string; amount?: string };
      const facts = factsOf(orderID);
      if (fresh) {
        void posthogTrack('payment_completed', { planType: productType, amount: priceKRW, currency: 'KRW' });
        trackPaidConversion({ transactionId: orderID, productType, value: checkoutAmountUSD, currency: 'USD' });
      }
      // A restored pointer for a different product never feeds this product's success callback.
      const sameProduct = fresh || (held ? held.productType : undefined) === productType;
      if (onPaymentSuccess && sameProduct) {
        setShowPaypal(false);
        const verifiedFinal = verifiedFinalRef.current;
        if (verifiedFinal) {
          let proceed = false;
          const scope = readAiCheckoutScope(orderID);
          try {
            const decision = verifiedFinal(scope, orderID);
            if (decision === 'known-complete') { setRateInfo(null); return; }
            proceed = decision === true;
          }
          catch { holdAiCheckoutInThisTab(); }
          if (!scope) holdAiCheckoutInThisTab();
          if (!proceed) {
            aiIssuanceHaltedRef.current = true;
            setAiIssuanceHalted(true);
            setError(aiBlockedMessage());
            return;
          }
        }
        await onPaymentSuccess(orderID);
        return;
      }
      setSuccessData({ askedAs, madeHere: madeByAsker(orderID, askedAs), madeOnPage: madeHereRef.current.has(orderID), dates: madeHereRef.current.get(orderID) || null, orderID, payerName: result.payerName || '', payerEmail: result.payerEmail || '', bookerName: result.bookerName || '', bookerEmail: result.bookerEmail || '', amount: result.amount || '', ride: concertVan && !facts.length ? null : pickupForOrder(pickupRef.current, orderID), facts, productType });
      setShowSuccess(true); setShowPaypal(false); setRateInfo(null);
      return;
    }
    if (outcome.kind === 'review') {
      remember({ orderID, flow: 'single', paymentStatus: outcome.captured ? 'CAPTURED' : 'NOT_CAPTURED', review: true, productType });
      setPaymentReview({ orderID, paymentCaptured: outcome.captured, madeHere: madeByAsker(orderID, askedAs), askedAs });
      setShowPaypal(false); setLoading(false); setRateInfo(null);
      return;
    }
    // A server answer (not a lost connection) means this visitor proved the order: it lifts a refusal (Astra re-review #1).
    if (outcome.kind === 'pending') { remember({ orderID, flow: 'single', paymentStatus: outcome.status, review: false, moneyMoved: outcome.moneyMoved, productType, ...(outcome.answered ? { authRequired: false } : {}) }); setShowPaypal(false); setRateInfo(null); return; }
    if (outcome.kind === 'auth_required') {
      // 403 is answered before the provider is called: no money moved. A fresh order from this page session
      // must not lock the whole flow (2026-10-10 R2); only a restored pointer keeps the "same device" notice.
      if (fresh) { clearRecovery(orderID); setError(rc.authRequired); setShowPaypal(false); buttonsRendered.current = false; return; }
      remember({ orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, authRequired: true, productType }); setShowPaypal(false); setRateInfo(null); return;
    }
    // A fresh answer was put into the guest's language by onApprove already; a later check brings the reason along.
    const refusal = outcome.kind === 'not_captured' && !fresh && !qrSession
      && (outcome.code === 'DATE_UNAVAILABLE' ? dayClosedCopy(lang) : resolvePrepayErrorMessage(outcome.code, p.prepayErrors as Record<string, string> | undefined));
    if (outcome.kind === 'not_captured') {
      clearRecovery(orderID); setShowPaypal(false); buttonsRendered.current = false;
      const own = (p.vanErrors as Record<string, string> | undefined)?.[outcome.code || ''];
      // Concert van: tied to the answers of this order, so choosing anything else clears it. An order made for other answers is named.
      const sameAnswers = openOrderRef.current === orderID && orderKeyRef.current === checkoutKey;
      if (concertVan && own) {
        setRateInfo(null); // this order is over: its closing is no "your details changed"
        setVanRefusal(sameAnswers ? { key: vanAnswers, text: own } : { key: null, text: `PayPal ${orderID}: ${own}` });
      } else setError(refusal || outcome.message);
      return;
    }
    // Server-proven full refund: terminal, not a booking — no success, no conversion; payment controls return.
    if (outcome.kind === 'refunded') { clearRecovery(orderID); setError(closedCopy(outcome, lang || 'en')); setShowPaypal(false); setRateInfo(null); buttonsRendered.current = false; return; }
    // Generic failure: an error code alone never proves the provider was not called. Keep the pointer; on a
    // fresh request ask the server once for durable evidence (an absent attempt record => NOT_CAPTURED).
    void posthogTrack('payment_failed', { planType: productType, reason: 'capture_rejected' });
    setError(resolveCaptureErrorMessage(outcome.code, p.errors as Record<string, string> | undefined) || outcome.message); setShowPaypal(false); buttonsRendered.current = false;
    if (fresh) {
      const evidenceFor = currentUid();
      const evidence = await reconcilePayment('single', orderID);
      if (evidence.kind === 'not_captured' && !(concertVan && evidence.code)) { clearRecovery(orderID); return; }
      if (evidence.kind === 'not_captured') setError(null);
      if (evidence.kind === 'not_captured' || evidence.kind === 'final' || evidence.kind === 'review' || evidence.kind === 'refunded') { await applyCaptureOutcome(evidence, orderID, false, evidenceFor); return; }
    }
    remember({ orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType });
  }
  async function checkSameOrder() {
    if (!recovery || reconciling || (concertVan && captureInFlight.current)) return; // van: the charge itself is still answering
    setNotice(null);
    setReconciling(true);
    try {
      const askedAs = currentUid();
      // Astra final review #1: an order not made on this page by the one asking came back from a record — look it up only.
      const outcome = await reconcilePayment(recovery.flow, recovery.orderID, recovery.flow !== 'single' || !madeByAsker(recovery.orderID, askedAs));
      await applyOutcomeRef.current(outcome, recovery.orderID, false, askedAs); // judged against the form as it is now, not at the click
    }
    finally { setReconciling(false); }
  }
  // Latest-callback refs for the PayPal Buttons effect: the SDK config captured once at render time must
  // call the current handlers without adding them to the effect deps (which would re-render the buttons
  // and could re-trigger capture/reconcile work).
  const applyOutcomeRef = useRef(applyCaptureOutcome);
  const rememberRef = useRef(remember);
  // 2026-12-11 ①: booker (form) values read by onApprove at capture time. Not in checkoutKey or the button
  //   effect deps, so editing them never closes/re-renders the PayPal window; the ref keeps them current.
  const bookerRef = useRef({ bookerLastName, bookerFirstName, bookerEmail });
  useLayoutEffect(() => {
    bookerRef.current = { bookerLastName, bookerFirstName, bookerEmail };
  }, [bookerLastName, bookerFirstName, bookerEmail]);
  useEffect(() => { applyOutcomeRef.current = applyCaptureOutcome; rememberRef.current = remember; });
  // SDK 차단/로드 실패 시 사용자가 paypal.me QR fallback 으로 전환 가능. error 발생 시
  // [QR 로 결제] 버튼 노출 → 클릭 시 PayPalQrPanel 렌더.
  const [useFallback, setUseFallback] = useState(false);
  // 날짜가 있는 예약(투어·차터·공항)은 QR 송금을 내지 않는다(운영자 2026-12-24): QR 은 서버를 거치지 않아 막은 날에도 송금이 된다. 날짜 없는 AI 플래너만 낸다.
  const qrOffered = /^ai[-_]planner/.test(productType);
  const [qrDiscountCleared, setQrDiscountCleared] = useState(false);
  // Keep the reporting reference after a QR link may already have been paid.
  const [qrSession, setQrSession] = useState<{ bookingRef: string } | null>(null);

  // 게스트 → 회원 전환 넛지 (2026-08-19): 결제 성공 오버레이에서 same-email 가입 유도.
  //   핸들러 = 공용 훅 useGuestSignup (CartCheckout 성공 화면과 공유, 2026-10-24). 결제 로직과 별개 상태.
  const { signupLoading, signupError, handleGuestSignup } = useGuestSignup();

  // ── Promo code state ──────────────────────────────────────────────
  const [promoCode,     setPromoCode]     = useState('');
  const [promoLoading,  setPromoLoading]  = useState(false);
  const [promoApplied,  setPromoApplied]  = useState(false);
  const [promoError,    setPromoError]    = useState<string | null>(null);
  const [discountedKRW, setDiscountedKRW] = useState<number | null>(null);
  const [savedAmount,   setSavedAmount]   = useState(0);
  // 이슈 37 fix (2026-05-08): 적용된 쿠폰 종류/할인율 추적 — fixed-amount(USD)
  // 쿠폰을 (-20%) 처럼 percent로 잘못 표시하던 버그 해결.
  const [discountRate,  setDiscountRate]  = useState<number | null>(null);
  const [couponDocId,   setCouponDocId]   = useState<string | null>(null);
  const [couponUserId,  setCouponUserId]  = useState<string | null>(null);
  const [pickerOpen,    setPickerOpen]    = useState(false);

  // \ubcf4\uc720 \ucfe0\ud3f0 \u2014 \ubbf8\ub85c\uadf8\uc778 \uc2dc hook\uc740 \uc548\uc804 (loyalty=null, coupons=[]).
  const { activeCoupons } = useLoyalty();
  // P1-②: AI 무료쿠폰(productScope='ai-plan')은 이 할인 picker 에서 제외 — 할인 적용 대상이 아니라
  //   PurchaseSection 의 "무료 쿠폰으로 받기"(0원) 버튼 전용. (MyPage 쿠폰함에는 그대로 노출.)
  const discountCoupons = activeCoupons.filter(c => {
    if (c.type === 'free') return false;
    if (c.productScope === 'ai-plan') return false; // AI 무료쿠폰 제외(위)
    // 상품 스코프 불일치 쿠폰 숨김 — 투어 전용 쿠폰을 차터/공항/콤보 결제에 노출 X.
    // (서버 applyPromoCode 도 reject 하지만 프론트 picker 가 안 맞는 쿠폰을 보여주던 UX 갭 fix.)
    if ((c.productScope === 'tour-package' || c.productScope === 'tour_package') && isCharterFamilyProduct) return false;
    return true;
  });
  // B-9 (2026-05-12): authUser / authUserId \ub294 \ucef4\ud3ec\ub10c\ud2b8 \uc0c1\ub2e8\uc5d0\uc11c \uc774\ubbf8 \ud638\ucd9c\ub428.

  const PROMO_LABELS: Record<string, Record<string, string>> = {
    ko: {
      qrDiscount: '쿠폰 할인은 PayPal 결제에서만 적용됩니다. QR 송금은 할인 전 금액으로 진행됩니다.',
      label: '\ucfe0\ud3f0 \ucf54\ub4dc', apply: '\uc801\uc6a9', success: '\ud560\uc778 \uc801\uc6a9\ub428',
      invalid: '\uc720\ud6a8\ud558\uc9c0 \uc54a\uc740 \ucf54\ub4dc', expired: '\ud504\ub85c\ubaa8\uc158 \uc885\ub8cc',
      pickerOpen: '\ucfe0\ud3f0 \uc0ac\uc6a9\ud558\uae30',
      pickerEmpty: '\uc0ac\uc6a9 \uac00\ub2a5\ud55c \ucfe0\ud3f0\uc774 \uc5c6\uc5b4\uc694',
      adTitle: 'AI \ud50c\ub798\ub108 1\ud68c = 5% \ucfe0\ud3f0 1\uc7a5',
      adBody: '124,000\uc6d0 \ucc28\ub7c9 \uc608\uc57d = \uc57d 6,200\uc6d0 \uc808\uc57d. \ud50c\ub798\ub108({price}) \uac70\uc758 \ubb34\ub8cc!',
      adCta: 'AI \ud50c\ub798\ub108 \ub9cc\ub4e4\uae30',
      saved: '\uc808\uc57d', expires: '\ub9cc\ub8cc',
    },
    en: {
      qrDiscount: 'Coupon discounts apply only to PayPal checkout. QR transfers use the full price.',
      label: 'Promo code', apply: 'Apply', success: 'Discount applied',
      invalid: 'Invalid code', expired: 'Promotion ended',
      pickerOpen: 'Use a coupon',
      pickerEmpty: 'No coupons yet',
      adTitle: '1 AI plan = 1\u00d7 5% coupon',
      adBody: 'Book a \u20a9124,000 charter \u2248 \u20a96,200 saved. The planner ({price}) pays for itself.',
      adCta: 'Make AI plan',
      saved: 'Saved', expires: 'Expires',
    },
    ja: {
      qrDiscount: 'クーポン割引はPayPal決済でのみ適用されます。QR送金は割引前の金額となります。',
      label: '\u30af\u30fc\u30dd\u30f3\u30b3\u30fc\u30c9', apply: '\u9069\u7528', success: '\u5272\u5f15\u9069\u7528',
      invalid: '\u7121\u52b9\u306a\u30b3\u30fc\u30c9', expired: '\u30d7\u30ed\u30e2\u7d42\u4e86',
      pickerOpen: '\u30af\u30fc\u30dd\u30f3\u3092\u4f7f\u3046',
      pickerEmpty: '\u4f7f\u3048\u308b\u30af\u30fc\u30dd\u30f3\u304c\u3042\u308a\u307e\u305b\u3093',
      adTitle: 'AI\u30d7\u30e9\u30f31\u56de = 5%\u30af\u30fc\u30dd\u30f3',
      adBody: '\u20a9124,000\u306e\u30c1\u30e3\u30fc\u30bf\u30fc\u4e88\u7d04 \u2245 \u20a96,200\u306e\u7bc0\u7d04\u3002\u30d7\u30e9\u30f3({price})\u306f\u307b\u307c\u7121\u6599\uff01',
      adCta: 'AI\u30d7\u30e9\u30f3\u4f5c\u6210',
      saved: '\u7bc0\u7d04', expires: '\u6709\u52b9\u671f\u9650',
    },
    zh: {
      qrDiscount: '优惠券折扣仅适用于PayPal结账。QR转账按折扣前的金额进行。',
      label: '\u4f18\u60e0\u5238\u7801', apply: '\u5e94\u7528', success: '\u6298\u6263\u5df2\u5e94\u7528',
      invalid: '\u65e0\u6548\u4ee3\u7801', expired: '\u4fc3\u9500\u5df2\u7ed3\u675f',
      pickerOpen: '\u4f7f\u7528\u4f18\u60e0\u5238',
      pickerEmpty: '\u6682\u65e0\u53ef\u7528\u4f18\u60e0\u5238',
      adTitle: 'AI \u884c\u7a0b 1 \u6b21 = 5% \u4f18\u60e0\u5238',
      adBody: '\u9884\u8ba2 \u20a9124,000 \u5305\u8f66 \u2248 \u8282\u7701 \u20a96,200\uff0c\u884c\u7a0b({price})\u51e0\u4e4e\u514d\u8d39\uff01',
      adCta: '\u5236\u4f5c AI \u884c\u7a0b',
      saved: '\u8282\u7701', expires: '\u5230\u671f',
    },
  };
  const pl = PROMO_LABELS[lang] ?? PROMO_LABELS.en;

  // 공연 전용 밴: 공연·날짜·이용 방법을 바꾸면 값이 달라진다 → 옛 값으로 계산한 쿠폰 할인을 비운다(다른 상품은 vanKey 가 늘 '').
  const vanKey = concertVan ? `${concertVan.concertId}|${concertVan.showDate}|${productType}` : '';
  const vanKeyRef = useRef(vanKey);
  useLayoutEffect(() => { vanKeyRef.current = vanKey; }, [vanKey]);
  const [previousVanKey, setPreviousVanKey] = useState(vanKey);
  if (previousVanKey !== vanKey) {
    setPreviousVanKey(vanKey);
    setError(null);
    setPromoCode(''); setPromoApplied(false); setPromoError(null); setDiscountedKRW(null); setSavedAmount(0);
    setDiscountRate(null); setCouponDocId(null); setCouponUserId(null); setPickerOpen(false);
  }

  async function applyCouponCode(code: string) {
    if (!code.trim()) return;
    // 이메일 없는 회원은 서버 쿠폰 검증을 통과할 수 없다 → API 대신 구글 계정 연결 안내(금액·주문 로직 무변경).
    if (blockCouponForMissingEmail(authUser)) return;
    if (concertVan && (orderRequestInFlight.current || captureInFlight.current)) return; // the order is being made at the shown total
    setPromoLoading(true);
    setPromoError(null);
    try {
      // 서버가 토큰(auth.uid)으로 본인 확인 후 개인 쿠폰 조회 — body.userId 제거(IDOR fix).
      // authFetch 가 로그인 시 Firebase ID 토큰을 Bearer 로 첨부. 비로그인은 글로벌 프로모만.
      const res = await authFetch('/api/applyPromoCode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, productType, originalPrice: priceKRW }),
      });
      const json = await res.json();
      if (vanKeyRef.current !== vanKey) return; // the discount was worked out for another show or ride
      if (concertVan && captureInFlight.current) return; // too late: the full price is being charged
      const d = json.data;
      if (d?.valid) {
        setDiscountedKRW(d.discountedPrice);
        setSavedAmount(d.savedAmount);
        // 이슈 37 fix: backend의 discountRate (0.05 = 5%) 보존. fixed-amount(USD)
        // 쿠폰은 환율에 따라 다른 비율이 나오므로 percent 표시는 비활성화.
        setDiscountRate(typeof d.discountRate === 'number' ? d.discountRate : null);
        setPromoApplied(true);
        setCouponDocId(d.couponDocId || null);
        // 이슈 18 fix: userId는 authUserId로 직접 설정 (d.userId가 없을 경우 fallback).
        setCouponUserId(d.userId || authUserId);
        setPromoCode(code);
        setPickerOpen(false);
        haptic('success');
      } else {
        // 이슈 19 fix: INVALID_CODE는 '미등록/만료된 코드' 가 아닌 '유효하지 않은 코드'.
        // promo_expired / PROMO_LIMIT_REACHED 일 때만 pl.expired("Promotion ended") 표시.
        const isExpired = json.code === 'PROMO_LIMIT_REACHED' || d?.error === 'promo_expired';
        setPromoError(isExpired ? pl.expired : pl.invalid);
      }
    } catch {
      setPromoError(pl.invalid);
    } finally {
      setPromoLoading(false);
    }
  }


  const effectiveKRW = discountedKRW ?? priceKRW;
  const expectedUSDForCheckout = isAiPlannerProduct
    ? expectedUSD
    : charterCheckoutExpectedUsd(expectedUSD, effectiveKRW, promoApplied);
  const checkoutAmountUSD = typeof expectedUSDForCheckout === 'number' && expectedUSDForCheckout > 0
    ? expectedUSDForCheckout
    : charterUsdFromKrw(effectiveKRW);
  // 2026-12-29 보증금만 받기(기본 꺼짐): 화면에 보인 보증금을 함께 보내고, 서버가 다시 세어 다르면 주문을 만들지 않는다.
  //   전체 금액의 달러를 모르는 화면(expectedUSD 없음)은 서버가 견줄 것이 없어 전액으로 둔다.
  const deposit = useSiteDeposit(productType, effectiveKRW, !!concertVan || typeof expectedUSDForCheckout !== 'number');
  const depositUSD = deposit ? deposit.depositUSD : undefined;

  // 2026-12-09 C-2: every screen value the create or capture request carries. The PayPal buttons are rendered once
  //   per order, so an order made for other values must not stay payable while the screen shows new ones.
  let checkoutKey = '';
  try {
    checkoutKey = JSON.stringify([
      // (undefined inside an array serialises as null, so optional values need no default)
      productType, passengers, dateStart, dateEnd, lang, plannerInput, userEmail, expectedUSDForCheckout,
      pickupTime, durationDays, originKey, destKey, tripType, vehicle,
      routeCoords, stopCount, options, slotFields, promoApplied, promoCode, effectiveKRW, couponDocId, couponUserId,
      customAmountKRW, termsAgreed === true, estimateConsent, disabled,
      pickupLocation, dropoffLocation, vehicleType, memo, itineraryData, airport, marketingConsent === true, concertVan, depositUSD,
    ]);
  } catch { /* ponytail: unserialisable input → key stays '' and the open order is kept (pre-fix behaviour) */ }

  // 2026-12-22: a paid-same question belongs to the inputs and the member it was asked for — any change drops it.
  const askerUid = authUserId || '';
  // 2026-12-23: QR 송금 화면(예약 번호·연락처)은 그 화면을 연 사람 것이다. 계정이 바뀌면(비회원 → 회원 포함) 닫고 번호도 버린다.
  //   같은 손님이 송금한 뒤 로그인했을 수도 있다 → 번호는 보이지 않고, 다시 보내지 말고 문의하라고 알린다. null = 로그인 확인 중.
  const qrUid = authLoading ? null : askerUid;
  const [qrOwner, setQrOwner] = useState(qrUid);
  if (qrUid !== null && qrOwner !== qrUid) {
    setQrOwner(qrUid);
    if (qrOwner !== null) {
      if (useFallback || qrSession) setNotice(QR_ACCOUNT_CHANGED[lang as Language] || QR_ACCOUNT_CHANGED.en);
      setUseFallback(false); setQrSession(null);
    }
  }
  // Latest inputs and member, read when a paid-same answer arrives (Astra #2).
  const checkoutKeyRef = useRef(checkoutKey);
  const authUidRef = useRef(askerUid);
  // 2026-12-22 Astra re-review #2: counts every member change on this screen, so a switch A → B → A during a request is seen too.
  const authEpochRef = useRef(0);
  useLayoutEffect(() => {
    if (authUidRef.current !== askerUid) authEpochRef.current += 1;
    checkoutKeyRef.current = checkoutKey; authUidRef.current = askerUid;
  }, [checkoutKey, askerUid]);
  // Shown only while it still belongs to these inputs and this member — never for one frame after a switch.
  const shownPaidQuestion = paidQuestion && paidQuestion.key === checkoutKey && paidQuestion.uid === askerUid ? paidQuestion : null;
  useEffect(() => {
    if (paidQuestion && (paidQuestion.key !== checkoutKey || paidQuestion.uid !== askerUid)) setPaidQuestion(null);
  }, [paidQuestion, checkoutKey, askerUid]);
  // 2026-12-22 Astra check of 6ac3833: a result on screen belongs to the account that asked for it (a guest = nobody signed in).
  //   The moment the window's account is another one (a sign-in, a sign-up, a switch), the screen FORGETS that order's details for
  //   good: nothing is kept that a later sign-out or switch back could show again. The order number stays, masked; the guest
  //   still has the confirmation e-mail. Render-time checks below hide it in the same frame; this makes it permanent.
  useLayoutEffect(() => {
    const now = currentUid() || ''; // the signed-in account itself; the hook's copy only wakes this effect
    if (successData && now !== (successData.askedAs || '') && (successData.madeHere || successData.madeOnPage || successData.payerEmail || successData.bookerEmail || successData.amount || successData.dates || successData.ride || successData.facts.length)) {
      setSuccessData({ ...successData, madeHere: false, madeOnPage: false, dates: null, ride: null, facts: [], payerName: '', payerEmail: '', bookerName: '', bookerEmail: '', amount: '' });
    }
    if (paymentReview && paymentReview.madeHere && now !== (paymentReview.askedAs || '')) setPaymentReview({ ...paymentReview, madeHere: false });
  }, [askerUid, successData, paymentReview]);

  // What the guest chose, without `disabled`: a pickup that closes by itself must not take the reason away with it.
  const vanAnswers = concertVan ? JSON.stringify([productType, passengers, lang, promoApplied, concertVan]) : '';

  // Layout effect: the section shows the discounted total in the same frame as this button.
  const vanLocked = loading || capturing || reconciling; // an order is being made, charged or checked: its answers must not change
  useLayoutEffect(() => {
    onVanState?.({ open: showPaypal, locked: vanLocked, krw: effectiveKRW, usd: checkoutAmountUSD });
  }, [onVanState, showPaypal, vanLocked, effectiveKRW, checkoutAmountUSD]);

  const closeReview = () => { setPaymentReview(null); setShowPaypal(false); setError(null); };
  const closeSuccess = () => { setShowSuccess(false); setSuccessData(null); setRateInfo(null); };
  // Same order as the screens below: the review window first, then the confirmation.
  const shownWindow = paymentReview ? 'review' : showSuccess && successData ? 'success' : capturing || reconciling ? 'busy' : null;
  useEffect(() => {
    if (!onWindowChange) return;
    onWindowChange(shownWindow === 'review' ? closeReview : shownWindow === 'success' ? closeSuccess : shownWindow);
    return () => onWindowChange(null);
  }, [onWindowChange, shownWindow]);

  // ── PayPal SDK 동적 로드 ─────────────────────────────────────────
  // 2026-05-03 사용자 신고: prod에서 SDK timeout 발생 + "다시 시도" 버튼이 실제로
  // 재로드를 안 함 → 같은 timeout 재발. loadPaypalSdk를 함수로 추출해 force=true
  // 모드 추가 (script element 강제 제거 후 재생성).
  function configurePaypalSdk(
    force: boolean,
    { onReady, onError, onReset }: { onReady: () => void; onError: (message: string) => void; onReset: () => void },
  ) {
    // P314 (2026-05-30): sandbox e2e 모드 — VITE_PAYPAL_ENV==='sandbox' (preview 빌드에만
    // 등록) 일 때 sandbox client-id 로 SDK 로드. prod 빌드엔 VITE_PAYPAL_ENV 미등록 → live.
    // 백엔드 resolveIsSandbox 와 대칭 (백엔드는 런타임 VERCEL_ENV, 프론트는 빌드타임 분리).
    // 가짜 미국 buyer 로그인하려면 SDK 도 sandbox client-id 여야 함 (live SDK ↔ sandbox buyer 불가).
    // P314 rebuild marker (2026-05-30): VITE_PAYPAL_ENV=sandbox 를 Vercel Preview 에 확정한 후
    // 재빌드 트리거용 (Vite env 는 빌드타임 박힘 — env 변경 후 재빌드 안 하면 옛 번들 서빙).
    const sandboxMode = String(import.meta.env.VITE_PAYPAL_ENV || '').toLowerCase() === 'sandbox';
    const clientId = sandboxMode
      ? import.meta.env.VITE_PAYPAL_SANDBOX_CLIENT_ID
      : import.meta.env.VITE_PAYPAL_CLIENT_ID;
    console.log(`[PayPal SDK] mode: ${sandboxMode ? 'SANDBOX' : 'LIVE'} | clientId:`, clientId ? clientId.substring(0, 8) + '...' : '❌ 없음', '| force:', force);
    if (!clientId) {
      onError(p.paypalSdkError ?? 'PayPal client ID not configured.');
      return;
    }

    // 2026-05-03 사용자 정책: 실제 결제는 LIVE. TEST 계정은 🧪 Test Mode 버튼으로 결제 우회.
    // P314: sandbox e2e 는 별도 — VITE_PAYPAL_ENV 빌드 플래그로만 활성 (preview 전용).
    void isSandboxAccount; // 의도적으로 무시 (Test Mode 버튼 노출 분기에만 사용)
    const expectedMode = sandboxMode ? 'sandbox' : 'live';
    let existing = document.getElementById('paypal-sdk') as HTMLScriptElement | null;

    if (existing) {
      const loadedMode = existing.dataset.mode ?? 'live';
      const mismatched = loadedMode !== expectedMode;
      if (force || mismatched) {
        console.log('[PayPal SDK] removing existing script (force:', force, '| mismatch:', mismatched, ')');
        existing.remove();
        try { delete window.paypal; } catch { /* ignore */ }
        onReset();
        existing = null;
      } else if (window.paypal) {
        onReady();
        return;
      } else {
        existing.addEventListener('load', onReady);
        return;
      }
    } else if (!force && window.paypal) {
      onReady();
      return;
    }

    const script = document.createElement('script');
    script.id   = 'paypal-sdk';
    script.dataset.mode = expectedMode;
    script.async = true;
    // 2026-05-03: sandbox 분기 제거 — 항상 LIVE clientId + LIVE URL.
    // TEST 계정도 실제 결제는 LIVE로 진행하고, Test Mode 버튼만 별도 SDK 우회 경로.
    const resolvedClientId = clientId;
    const sdkBase = 'https://www.paypal.com/sdk/js';
    // force=true 시 cache-buster 추가 (브라우저가 실패한 응답을 캐시한 경우 회피).
    const cacheBust = force ? `&_t=${Date.now()}` : '';
    // 2026-05-19 P95: `enable-funding=googlepay,applepay` 제거. Apple Pay/Google Pay
    // 활성화는 PayPal 머천트 대시보드 (1) 결제 수단 활성화 (2) cocotripkr.com 도메인
    // 등록 (3) /.well-known/apple-developer-merchantid-domain-association 호스팅
    // 3종 모두 필요. 미완료 상태에서 enable-funding 에 포함하면 PayPal CDN 이
    // SDK js 요청에 HTTP 400 반환 → SDK 로드 자체 실패 → 결제 페이지 사용 불가.
    // 운영자 PayPal 머천트 대시보드 설정 완료 후 재추가. 회귀 차단: 메모리 P95 + lint.
    const sdkUrl = `${sdkBase}?client-id=${resolvedClientId}&currency=USD&intent=capture&components=buttons${cacheBust}`;
    script.src = sdkUrl;
    console.log('[PayPal SDK] loading mode:', expectedMode, '| clientId prefix:', resolvedClientId.substring(0, 8));
    script.onload = () => {
      script.dataset.loaded = 'true';
      // 2026-05-03 사용자 신고: ad blocker (uBlock 등)가 PayPal CDN을 200 stub
      // 응답으로 가로챌 수 있음 → script.onload는 fire되지만 실제 SDK 코드는
      // 실행 안 됨 → window.paypal undefined. 명시적 가드 + 친절한 메시지.
      if (typeof window.paypal === 'undefined') {
        console.error('[PayPal SDK] script onload fired but window.paypal undefined — likely ad blocker stub');
        onError(p.paypalSdkError ?? 'PayPal blocked by ad blocker / browser shields. Please disable for this site and reload.');
        return;
      }
      console.log('[PayPal SDK] loaded successfully, window.paypal ready');
      onReady();
    };
    script.onerror = (err) => {
      console.error('PayPal SDK load error:', err);
      onError(p.paypalSdkError ?? 'Failed to load PayPal SDK. Disable ad blocker for this site and retry.');
    };
    document.body.appendChild(script);
  }

  function loadPaypalSdk(force = false) {
    configurePaypalSdk(force, {
      onReady: () => setPaypalReady(true),
      onError: (message) => setError(message),
      onReset: () => setPaypalReady(false),
    });
  }

  // isSandboxAccount가 바뀔 때마다 재실행 — 이메일 입력 후 올바른 SDK 로드 보장
  // 🔴 2026-10-10: while a recovery pointer is unresolved the SDK is NOT initialised, loaded or reloaded
  //   (nothing may run behind the pending panel). Normal initialisation resumes once the pointer clears.
  useEffect(() => {
    if (recovery) return;
    configurePaypalSdk(false, {
      onReady: () => setPaypalReady(true),
      onError: (message) => setError(message),
      onReset: () => setPaypalReady(false),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSandboxAccount, recovery]);

  // 2026-12-09 C-2: inputs changed while an unapproved order is open → drop it; the customer books again for the new
  //   details. Nothing is locked before approval (createPaypalOrder writes no used_paypal_orders record and
  //   findUnfinishedCheckout skips orders without one), so the next create is not blocked — same state as onCancel.
  //   A running capture or an unresolved pointer is never touched.
  useEffect(() => {
    if (!rateInfo || recovery || captureInFlight.current || orderKeyRef.current === checkoutKey) return;
    orderKeyRef.current = null;
    buttonsRendered.current = false;
    setShowPaypal(false); setRateInfo(null);
    // 계정이 바뀌면 이메일도 같이 바뀌어 여기로 온다. QR 로 이미 송금했을 수 있는 손님에게 '청구되지 않았다'고 덮어쓰지 않는다.
    setNotice((shown) => (shown && Object.values(QR_ACCOUNT_CHANGED).includes(shown) ? shown : rc.inputChanged));
  }, [checkoutKey, rateInfo, recovery, rc.inputChanged]);

  // ── PayPal Buttons 렌더링 ────────────────────────────────────────
  useEffect(() => {
    if (recovery) return;
    if (!showPaypal || !paypalReady || !rateInfo || buttonsRendered.current) return;
    if (!window.paypal) return;
    if (orderKeyRef.current !== checkoutKey) return; // C-2: never render buttons for an order made for other inputs

    buttonsRendered.current = true;
    const bookClick = bookClicks.current;

    const sharedConfig = {
      // 모바일 호환: 주문은 미리 생성됨 → ID만 동기 반환 (async 금지 — 모바일 팝업 차단 방지)
      createOrder: () => {
        if (aiIssuanceHaltedRef.current) throw new Error(aiBlockedMessage());
        const canStart = canStartRef.current;
        if (canStart) {
          const scope = readAiCheckoutScope(rateInfo.orderID);
          if (!scope || scope.uid !== currentUid() || aiCreatedAttempts.current.get(rateInfo.orderID) !== scope.attemptId || !safeCanStart(canStart)) throw new Error(aiBlockedMessage());
        }
        return rateInfo.orderID;
      },
      onApprove: async (data: { orderID: string }) => {
        // C-2: an order dropped for changed inputs is never captured, even if the SDK still calls back.
        if (captureInFlight.current || orderKeyRef.current !== checkoutKey || openOrderRef.current !== data.orderID) return;
        captureInFlight.current = true;
        setCapturing(true);
        // Pointer first — if the capture request vanishes (tab close, network), the order is still known.
        //   2026-12-22: the start of a charge is the only answer that may replace another order's pointer.
        rememberRef.current({ orderID: data.orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType }, { start: true });
        try {
          // PR-J fix: 글로벌 프로모 코드 (COCO5/COCO10/EARLY50) 사용량 increment 는
          // capturePaypalOrder runTransaction (L176-194) 가 처리. 여기서 promoCode 를
          // 누락하면 backend 가 받지 못해 카운트가 0 으로 남음. 사용자 쿠폰 (couponDocId/
          // couponUserId) 와는 별개 — 둘 다 적용 가능 (예: 사용자 쿠폰 없이 EARLY50 만).
          if (promoApplied && !promoCode) {
            console.warn('[PayPal onApprove] promoApplied=true but promoCode empty — global promo increment will be skipped');
          }
          // 버그헌트 2026-06-19 IDOR fix: 쿠폰 소유자 검증용 토큰 전송(authFetch — 로그인 시 자동
          //   Bearer 첨부, 게스트는 헤더 없이 진행). 백엔드가 토큰 uid===couponUserId 확인.
          const askedAs = currentUid();
          const res = await authFetch('/api/capturePaypalOrder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderID:         data.orderID,
              product:         productType,
              tourDate:        dateStart,
              pickupLocation,
              dropoffLocation,
              paxCount:        passengers,
              vehicleType,
              memo,
              itineraryData:   itineraryData || null,
              userEmail,
              // 2026-12-11 ①: booker (form) name/email, latest values via ref. Empty values are omitted;
              //   the server cleans them and falls back to the PayPal payer values.
              ...Object.fromEntries(Object.entries(bookerRef.current).filter(([, v]) => typeof v === 'string' && v.trim() !== '')),
              ...(airport ? { airport } : {}),
              ...(couponDocId ? { couponDocId, couponUserId } : {}),
              // 🔴 2026-08-08 슬롯 정원 confirm — create 의 pre-lock 을 confirmed 로 넘긴다.
              //   create 에만 보내고 여기서 빠뜨리면 pending 이 TTL 만료로 풀려 정원이 안 세어진다.
              ...slotFields,
              ...(promoApplied && promoCode ? { promoCode } : {}),
              // 2026-06-30 트립닷컴식 예약정보 — 약관동의 컴플라이언스 메타 (SMS 본인인증 제거 운영자).
              //   🔴 fix: 이 값을 capture body 에 전달하지 않으면 capturePaypalOrder.js 가
              //   항상 false 로 기록(동의 증거 미보존). additive — 금액/capture/멱등성 로직 무관.
              //   undefined 면 false 전달(백엔드 ===true 비교라 false 명시가 안전).
              termsAgreed: termsAgreed === true,
              ...(termsAgreed === true ? { termsAgreedAt: new Date().toISOString() } : {}),
              // 2026-06-29 마케팅(선택) 동의 — termsAgreed 와 독립, capture body 보존만(게이트 X).
              marketingConsent: marketingConsent === true,
              ...(marketingConsent === true ? { marketingConsentAt: new Date().toISOString() } : {}),
              // P1 (2026-07-11): 장기 유입 귀속 — first/last UTM 스냅샷(PII 없음, null 이면 생략).
              //   서버(sanitizeAttribution)가 화이트리스트 재검증. 금액/capture/멱등성 무관.
              ...((() => { const a = getAttributionSnapshot(); return a ? { attribution: a } : {}; })()),
              // 2026-12-10 숙소 소개 코드(?stay=) — 쿠키 동의와 무관한 계약 정보, 메모리에서만 읽음(없으면 생략).
              //   서버(sanitizeStayCode)가 재검증. 금액/capture/멱등성 무관.
              ...((() => { const s = getStayCode(); return s ? { stayCode: s } : {}; })()),
              // 2026-07-17: 확인 이메일 언어 — 기존엔 booking-processor 가 이메일 도메인/이름
              //   휴리스틱으로 추측(gmail 일본인 → 영어 이메일). 실제 UI 언어를 전달(additive,
              //   금액/capture/멱등성 무관 — 이메일 생성 언어에만 사용).
              ...(lang ? { language: lang } : {}),
            }),
          });
          const json = await res.json();
          if (import.meta.env.DEV) {
            console.log('[PayPal onApprove] capture result:', JSON.stringify(json));
          }
          // 🔴 PAYMENT_REVIEW / PAYMENT_RECOVERY_PENDING are neither success nor failure: success would fire
          //   conversions for an unconfirmed booking, failure would invite a second payment (double charge).
          //   Only a durable finalized answer for THIS orderID is success; fetch/JSON exceptions stay pending.
          if (json.code === 'PAYMENT_NOT_CAPTURED' && json.paymentStatus === 'NOT_CAPTURED' && json.orderID === data.orderID) {
            const hint = json.preCaptureCode === 'DATE_UNAVAILABLE' ? dayClosedCopy(lang) : resolvePrepayErrorMessage(json.preCaptureCode, p.prepayErrors as Record<string, string> | undefined);
            if (hint) json.error = qrSession ? recoveryCopy(lang).warn : hint;
          }
          await applyOutcomeRef.current(classifyCaptureResponse(json, data.orderID), data.orderID, true, askedAs);
        } catch (captureErr) {
          console.error('[PayPal onApprove] result unknown (pointer kept):', captureErr);
          rememberRef.current({ orderID: data.orderID, flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', review: false, productType });
          setShowPaypal(false);
          setRateInfo(null);
        } finally {
          captureInFlight.current = false;
          setCapturing(false);
        }
      },
      // After a cancel or an error this window may not take money any more. Closing the window early fires both (paypal-js #613).
      onCancel: () => {
        // A late cancel/error of an older window must not close the newer order, or replace why that one failed; a cancelled order is never charged.
        //   Closing the window early can fire BOTH onError ("Detected popup close") and onCancel (paypal-js issue 613). The guest
        //   must read the cancel sentence either way: cancel is still heard after an error, an error after a cancel is not.
        if (bookClick !== bookClicks.current) return;
        openOrderRef.current = null;
        setShowPaypal(false);
        buttonsRendered.current = false;
        setError(p.paypalCancel ?? null);
      },
      onError: (err: unknown) => {
        console.error('[PayPal SDK] onError:', err);
        if (openOrderRef.current !== rateInfo.orderID) return;
        openOrderRef.current = null;
        void posthogTrack('payment_failed', { planType: productType, reason: 'sdk_error' });
        setError(err instanceof Error ? err.message : JSON.stringify(err));
        setShowPaypal(false);
        buttonsRendered.current = false;
      },
    };

    // layout:'vertical' → enable-funding=googlepay,applepay 로 활성화된
    // Google Pay / Apple Pay 를 자동으로 PayPal 버튼 아래 스택으로 표시.
    // 별도 fundingSource 렌더를 추가하면 중복 표시되므로 하나의 Buttons() 호출로 통합.
    window.paypal.Buttons({
      ...sharedConfig,
      style: { layout: 'vertical', color: 'blue', shape: 'rect', label: 'pay' },
    }).render(`#paypal-btn-${productType}`);
  }, [
    airport, checkoutAmountUSD, concertVan, couponDocId, couponUserId, dateStart, dropoffLocation, effectiveKRW,
    itineraryData, lang, marketingConsent, memo, onPaymentSuccess, p.paypalCancel,
    p.paypalError, p.prepayErrors, passengers, pickupLocation, priceKRW, productType, promoApplied,
    promoCode, rateInfo, recovery, showPaypal, paypalReady, slotFields, termsAgreed, userEmail,
    vehicleType, qrSession, checkoutKey,
  ]);

  // ── SDK 준비 대기 헬퍼 ─────────────────────────────────────────
  // 2026-05-03: 사용자 prod에서 SDK timeout 발생 — 10s가 모바일/저속망에서 부족.
  // 20초로 확대 (preconnect 추가로 평균 로드 시간 단축, 단 abuse 방어용 한계는 유지).
  function waitForPaypalReady(timeoutMs = 20000): Promise<boolean> {
    return new Promise((resolve) => {
      if (window.paypal) return resolve(true);
      const start = Date.now();
      const interval = setInterval(() => {
        if (window.paypal) { clearInterval(interval); resolve(true); }
        else if (Date.now() - start > timeoutMs) { clearInterval(interval); resolve(false); }
      }, 200);
    });
  }

  // ── 버튼 클릭 핸들러 — SDK 대기 + 주문 생성 + PayPal 버튼 표시 ──
  const qrAsking = useRef(false);
  async function handleBookClick(paidSameAck?: string) {
    if (aiIssuanceHaltedRef.current) return;
    // 🔴 P0-2: 게이트는 **여기**에도 있어야 한다. CTA 의 disabled 속성만 믿으면 프로그램적 호출
    //   (개발자도구·자동화)로 그대로 주문이 만들어진다. 서버도 fail-closed 지만, 여기서 막아야
    //   "동의 안 했는데 PayPal 창이 뜬" 상태 자체가 생기지 않는다.
    if (disabled || consentStale || orderRequestInFlight.current || recovery) return;
    const canStart = canStartRef.current;
    const aiScoped = typeof canStart === 'function';
    if (canStart && !safeCanStart(canStart)) { setError(aiBlockedMessage()); return; }
    const checkoutStartUid = aiScoped ? currentUid() : null;
    const orderedBy = currentUid() || '';
    let attemptId = "";
    const keyAtClick = checkoutKey; // C-2: the values this create request carries
    const askedBy = askerUid;
    const epochAtClick = authEpochRef.current;
    setPaidQuestion(null);
    orderRequestInFlight.current = true;
    openOrderRef.current = null; // while the new order is being made, no earlier window may take money
    bookClicks.current += 1;
    setError(null);
    setVanRefusal(null);
    setNotice(null);
    setLoading(true);
    buttonsRendered.current = false;
    // Sprint 2 #7: payment_started — fired when user commits to checkout
    // (CTA click), before PayPal SDK opens. amount=USD price (priceKRW÷~1300).
    void posthogTrack('payment_started', {
      planType: productType,
      amount: priceKRW,
      currency: 'KRW',
    });
    try {
      if (confirmStart && !await confirmStart()) return;
      if (aiScoped) {
        attemptId = newAiCheckoutAttemptId();
        onAiCheckoutStarted?.(attemptId, checkoutStartUid);
      }
      // 1. SDK가 로딩 중이면 대기 (최대 10초)
      const sdkReady = await waitForPaypalReady();
      if (!sdkReady) {
        const sdkTimeoutMsg = (p as unknown as Record<string, string | undefined>).paypalSdkTimeout
          || 'PayPal SDK loading timeout. If you use an ad blocker (uBlock, Brave shields), please allow this site and refresh.';
        throw new Error(sdkTimeoutMsg);
      }

      // 2. 주문 생성 (authFetch: 로그인 시 owner uid 를 서버가 주문에 묶는다 — 같은 주문 복구 권한)
      if (aiScoped) {
        if (!canStartRef.current || !safeCanStart(canStartRef.current) || currentUid() !== checkoutStartUid) throw new Error(aiBlockedMessage());
      }
      // Astra re-review #2: the request carries the sign-in of this moment — the member must still be the one who clicked.
      if ((currentUid() || '') !== orderedBy || authEpochRef.current !== epochAtClick) return;
      const chosenStart = hhmm(slotStartTime) || bookingPickupTime({ itineraryData, memo });
      const res = await authFetch('/api/createPaypalOrder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(concertVan ? {
          productType, passengers, expectedUSD: expectedUSDForCheckout, language: lang,
          ...(couponDocId ? { couponDocId, couponUserId } : {}),
          ...(promoApplied ? { promoCode } : {}),
          concertVan,
          // 2026-12-22: this screen can show the "already paid" question; the ack answers it once.
          askPaidSame: true, ...(paidSameAck ? { paidSameAck } : {}),
        } : {
          productType, passengers, dateStart, dateEnd, language: lang,
          askPaidSame: true, ...(paidSameAck ? { paidSameAck } : {}),
          ...(productType.toLowerCase().replace(/-/g, '_') === 'ai_planner_full' && plannerInput ? { plannerInput } : {}),
          userEmail,
          // 표시가==청구가 대조용 (서버가 불일치 시 409).
          ...(typeof expectedUSDForCheckout === 'number' ? { expectedUSD: expectedUSDForCheckout } : {}),
          ...(depositUSD ? { expectedDepositUSD: depositUSD } : {}),
          // PR-R (2026-05-08): 마감 검증용 — pickupTime + durationDays
          ...(pickupTime ? { pickupTime } : {}),
          // 2026-12-23: 손님이 실제로 고른 시각(메일·바우처와 같은 읽기) — 서버가 주문에 남겨 환불 기한이 이 시각을 따른다.
          ...(chosenStart ? { startTime: chosenStart } : {}),
          ...(typeof durationDays === 'number' ? { durationDays } : {}),
          // 2026-06-02: transfer/multiday/tour_hourly backend 재계산용 (끊긴 고리 수정)
          ...(originKey ? { originKey } : {}),
          ...(destKey ? { destKey } : {}),
          ...(tripType ? { tripType } : {}),
          ...(vehicle ? { vehicle } : {}),
          nightFrom: EXTRA_CHARGES.nightFrom, // 이 화면이 밤 할증을 세는 시각 — 서버 시각과 다르면 새로고침을 안내한다
          tourCards: TOUR_CARD_SET, // 2026-12-24: 지금 투어 카드 판 — 없으면 서버가 옛 화면으로 보고 새로고침을 안내한다
          // FEATURE_CHARTER_WAYPOINTS: 경유지 좌표 — 백엔드가 동일 좌표로 TMAP km 재조회해 청구(P311).
          ...(routeCoords ? { routeCoords } : {}),
          ...(typeof stopCount === 'number' ? { stopCount } : {}),
          // 🔴 2026-07-18 차터 옵션 청구 fix — 옵션 flag 만 전달, 금액은 서버가 spec 으로 재계산(가산).
          ...(options ? { options: charterOptionsBody(options) } : {}),
          // 🔴 2026-08-08 슬롯 정원 pre-lock — 서버가 acquireSlotLock 으로 pending +pax,
          //   초과면 409 SLOT_FULL 로 주문을 만들지 않는다. 금액 로직과 무관.
          ...slotFields,
          ...(tourPage ? { tourPage } : {}),
          ...(courseSwap ? { courseSwap } : {}),
          ...(promoApplied ? { promoCode, discountedPrice: effectiveKRW } : {}),
          // v2(2026-06-07): 개인 쿠폰을 createOrder 에도 전달 → 백엔드가 실제 청구가에 적용(표시=청구).
          // OFF 시 백엔드가 무시 → 현행 동작. capture 의 couponDocId 전달(소진)과 별개.
          ...(couponDocId ? { couponDocId, couponUserId } : {}),
          // 🔴 charter_custom_estimate 즉시결제 — 추정가(customAmountKRW)를 backend 로 전달(끊긴 고리 수정).
          //   이 값 없으면 createPaypalOrder 가 금액 해석 실패→400("Unknown productType or invalid amount").
          //   backend 가 pricing.js SSOT range(30,000~10,000,000)로 sanity 검증 후 PayPal order 금액 확정.
          //   charter_custom_estimate 가 아니면 미전달(다른 상품 무영향).
          ...(productType === 'charter_custom_estimate' && customAmountKRW != null && customAmountKRW > 0 ? { customAmountKRW } : {}),
          ...(productType === 'charter_custom_estimate' ? { estimateSet: ESTIMATE_SET } : {}), // 없으면 서버가 옛 값 화면으로 보고 새로고침을 안내한다
          // 2026-06-30 트립닷컴식 예약정보 — 약관동의 메타(컴플라이언스). SMS 본인인증 제거 운영자.
          //   additive 전달만 — createPaypalOrder 는 금액을 productType/날짜/쿠폰으로만 산정,
          //   이 값은 무시(알 수 없는 필드). 멱등성/금액/환율/락 로직 무관.
          ...(termsAgreed === true ? { termsAgreed: true } : {}),
          // 🔴 P0-2 추정가 정산조건 동의 — 서버가 정책 버전을 검증하고 서버 시각으로 기록한다.
          //   동의 시각을 클라가 보내지 않는 이유: 위조·시계 오차가 근거를 무의미하게 만든다.
          ...(estimateConsent ? { estimateConsent: { agreed: estimateConsent.agreed === true, policyVersion: estimateConsent.policyVersion } } : {}),
        }),
      });
      const json = await res.json();
      const d = json.data;
      // 🔴 2026-12-22 결제 기록: 이 브라우저가 같은 상품을 이미 결제함 → 주문 없이 한 번 묻는다(막지 않는다). 공연 밴도 같다.
      if (!res.ok && json.code === 'ALREADY_PAID_SAME' && typeof json.ack === 'string') {
        // 2026-12-22 Astra #2: an answer for another member or other inputs (switched while it was on its way) is dropped unseen.
        if ((currentUid() || '') !== orderedBy || checkoutKeyRef.current !== keyAtClick || authUidRef.current !== askedBy || authEpochRef.current !== epochAtClick) return;
        const dates = Array.isArray(json.dates) ? json.dates.filter((x: unknown): x is string => typeof x === 'string') : [];
        setPaidQuestion({ key: keyAtClick, uid: askedBy, ack: json.ack, dates, refundPending: json.refundPending === true });
        return;
      }
      // 공연 전용 밴: 모든 거절을 이 상품의 문구로(채팅 창은 안 연다). 앞 결제가 안 끝난 경우만 아래 공통 길로 간다.
      if (concertVan && (!res.ok || !json.ok) && json.code !== 'PAYMENT_RECOVERY_PENDING') {
        const texts = (p.vanErrors || {}) as Record<string, string>;
        const couponHint = resolvePrepayErrorMessage(json.code, p.prepayErrors as Record<string, string> | undefined);
        setVanRefusal({ key: vanAnswers, text: Object.prototype.hasOwnProperty.call(texts, json.code) ? texts[json.code] : couponHint || texts.OTHER });
        return;
      }
      // PR-R (2026-05-08): BOOKING_CLOSED → 토스트 + ChatWidget 자동 오픈
      if (!res.ok && json.code === 'BOOKING_CLOSED') {
        // 2026-07-17: 언어별 문구를 서버 error(한국어 고정)보다 우선 — 기존 `json.error ??` 는
        // 서버 한국어가 항상 이겨 en/ja/zh 사용자에게 한국어가 노출되던 버그.
        const msg =
          (lang === 'ko' ? '예약 마감 시간이 지났습니다. 빠른 예약은 챗 상담을 이용해주세요.'
          : lang === 'ja' ? '予約締切時間を過ぎました。お急ぎの方はチャットでご相談ください。'
          : lang === 'zh' ? '预订已截止。如需紧急预订，请使用聊天咨询。'
          : 'Booking is closed. For urgent bookings, please contact us via chat.');
        setRecheckOnly(true); // 마감된 날짜에 QR 로 돈부터 보내게 하지 않는다(다음 주문이 만들어지면 풀린다)
        setError(msg);
        // 글로벌 이벤트 dispatch — ChatWidget이 listen 후 자동 오픈.
        try {
          window.dispatchEvent(new CustomEvent('cocotrip:open-chat', {
            detail: { reason: 'booking_closed', productType, dateStart, pickupTime },
          }));
        } catch (dispatchErr) {
          console.warn('[PayPal] open-chat dispatch failed:', dispatchErr);
        }
        return;
      }
      // 🔴 2026-08-08 슬롯 정원 거절 — 서버 문구는 진단용 영어("Slot full: requested=3, confirmed=6, …")
      //   라 그대로 보이면 손님이 무슨 일인지 모른다. BOOKING_CLOSED 와 같은 방식으로 언어별 안내.
      //   돈은 아직 안 움직였다(주문 미생성) — 다른 시간/날짜로 다시 고르면 된다.
      if (!res.ok && (json.code === 'SLOT_FULL' || json.code === 'DATE_UNAVAILABLE' || json.code === 'DATE_CLOSED' || json.code === 'SEASON_ENDED' || json.code === 'TOUR_DATE_CHECK_UNAVAILABLE' || json.code === 'SLOT_TIME_CHANGED')) {
        const sl = SLOT_REJECT_LABELS[lang] || SLOT_REJECT_LABELS.en;
        setRecheckOnly(true); // 받지 않는 날짜에 QR 로 돈부터 보내게 하지 않는다(다음 주문이 만들어지면 풀린다)
        setError(sl[json.code as keyof typeof sl]);
        return;
      }
      // 같이 타는 투어: 이틀 안의 날짜인데 최소 인원이 아직 안 모였다(또는 확인 못 함). 주문 미생성 = 돈 안 움직임.
      //   QR 송금 길도 숨긴다(recheckOnly) — 받지 않는 날짜에 돈부터 보내게 하지 않는다.
      const sharedTourText = res.ok ? null : sharedTourRejectText(json.code, lang);
      if (sharedTourText) { setRecheckOnly(true); setError(sharedTourText); return; }
      // 2026-12-23: the party is larger than the vehicle takes. No order was made.
      if (!res.ok && json.code === OVER_CAPACITY_CODE) { setError(overCapacityText(lang)); return; }
      // 🔴 2026-12-14 옛 동의 판(주문은 안 만들어졌다). 이전엔 "다시 시도" 가 PayPal SDK 만 다시 받아 같은 옛 판을 또 보냈다(무한 거절).
      //   서버가 지금 판·글을 같이 주면 부른 쪽이 그 자리에서 새 글로 다시 동의받는다(새로 고침·다시 입력 없음).
      //   못 받으면 결제를 잠그고(다시 체크해도 같은 옛 판) "다시 시도" = 새로 고침.
      if (!res.ok && json.code === 'ESTIMATE_CONSENT_STALE') {
        const next = readEstimateConsentUpdate(json.consent);
        // 방금 거절된 판과 같은 판이 돌아오면(서버 응답 이상) 같은 글에 또 동의·거절이 돈다 → 잠금·새로 고침 길로.
        if (next && next.policyVersion !== estimateConsent?.policyVersion && onEstimateConsentStale) { onEstimateConsentStale(next); return; }
        setConsentStale(true);
        onEstimateConsentStale?.(null);
        setError(json.error || 'The settlement terms have been updated. Please refresh this page and agree again.');
        return;
      }
      // 🔴 Server refuses a new order while an earlier capture in this browser is unresolved (either flow).
      if (!res.ok && json.code === 'PAYMENT_RECOVERY_PENDING' && typeof json.orderID === 'string') {
        // C-1: keep the server's product so another screen can tell this order is not its own.
        remember({ orderID: json.orderID, flow: json.flow === 'cart' ? 'cart' : 'single', paymentStatus: json.paymentStatus === 'CAPTURED' ? 'CAPTURED' : 'CAPTURE_UNKNOWN', review: json.bookingStatus === 'PAYMENT_REVIEW', ...(typeof json.productType === 'string' ? { productType: json.productType } : {}) });
        return;
      }
      if (!res.ok && json.code === 'RECOVERY_CHECK_UNAVAILABLE') { setRecheckOnly(true); setError(concertVan && typeof json.error === 'string' ? json.error : rc.checkUnavailable); return; }
      if (!res.ok || !json.ok) {
        const hint = resolvePrepayErrorMessage(json.code, p.prepayErrors as Record<string, string> | undefined);
        if (hint) throw new Error(qrSession ? rc.warn : hint);
        throw new Error(json.error || d?.error || 'Order creation failed');
      }
      if (aiScoped) {
        rememberAiCheckoutScope({ uid: checkoutStartUid, attemptId, orderId: d.orderID });
        const savedScope = readAiCheckoutScope(d.orderID);
        if (!savedScope || savedScope.uid !== checkoutStartUid || savedScope.attemptId !== attemptId) throw new Error(aiBlockedMessage());
        aiCreatedAttempts.current.set(d.orderID, attemptId);
        if (currentUid() !== checkoutStartUid) throw new Error(aiBlockedMessage());
      }
      orderKeyRef.current = keyAtClick;
      openOrderRef.current = d.orderID;
      pickupRef.current = snapshotPickup(d.orderID, { productType, pickupTime, pickupLocation, itineraryData, memo, airport, lang, dateStart });
      madeHereRef.current.set(d.orderID, { start: dateStart, end: dateEnd, uid: orderedBy, epoch: epochAtClick });
      setRecheckOnly(false); // the server read this browser's earlier payments before making the order
      if (vanFacts) setOrderFacts({ orderID: d.orderID, uid: orderedBy, facts: vanFacts });
      setRateInfo(d);
      setPaypalReady(true);
      // GA4 begin_checkout: 주문 생성 성공 → 결제창 진입 시점. "결제진입→구매" 전환율 측정(GA_ID 미설정 시 no-op).
      //   value=USD; keep analytics aligned with the checkout's displayed whole-dollar value.
      trackBeginCheckout(productType, productType, passengers, checkoutAmountUSD);
      setShowPaypal(true);
    } catch (err) {
      console.error('[PayPal handleBookClick] catch:', err);
      const msg = err instanceof Error ? err.message : JSON.stringify(err);
      setError((err instanceof Error && err.name === 'TimeoutError' && p.paypalError) || msg);
    } finally {
      orderRequestInFlight.current = false;
      setLoading(false);
    }
  }

  // 예상 USD (rate 없을 때 간이 계산)
  // 🔴 2026-07-30: 고정 USD 상품(차터·AI 플래너)은 호출부가 **화면이 약속한 금액**(expectedUSD)을
  //   그대로 준다. 여기서 다시 나눗셈하면 "$89.14 표시 / $89 청구" 같은 소수점 어긋남이 생긴다.
  const estimatedUSD = rateInfo
    ? rateInfo.displayUSD
    : (typeof expectedUSDForCheckout === 'number' && expectedUSDForCheckout > 0
        ? `$${expectedUSDForCheckout.toLocaleString('en-US')} USD`
        : `$${checkoutAmountUSD.toLocaleString('en-US')} USD`);

  // 2026-12-11 결제 결과가 손님 눈에 바로 보이게(운영자 "결제되면 창이 맨 위에 가 있어야지"). 보이는 방식만 — 결제 흐름 무관.
  //   ① 축하·검토 창 = Radix Dialog 로 body 에 띄움. 투어 예약 창(transform + 스크롤) 안의 `fixed` 는 화면이 아니라
  //      그 창의 스크롤 맨 위에 붙어 안 보였다. Radix 끼리라 바깥 창과 겹쳐도 초점 가두기·Esc·스크롤 잠금이 맞게 돈다.
  //      Overlay 가 스크롤 + 패널 m-auto = 짧으면 가운데, 화면보다 길면 위에서부터(패널 overflow-hidden 이라 grid 가운데는 위가 잘림). 열리면 제목에 초점, 바깥 클릭으로는 안 닫힘(지금처럼),
  //      Esc = 그 창의 닫기 단추와 같은 함수.
  //   ② 확인 중 칸이 새로 나타나면(승인 직후·검토 창 닫음·주문 만들기 409·다른 탭 갱신) 칸 전체를 화면 안으로, 칸 제목에
  //      초점. 첫 그림(새로고침 뒤 기억된 주문)은 안 움직임. 분기 조건을 베끼지 않고 칸 DOM 이 "직전엔 없고 지금 있음"으로
  //      본다. layout effect = PayPal iframe 이 사라질 때 바깥 창이 초점을 가져가기 전에 돈다.
  const resultTitleRef = useRef<HTMLHeadingElement | null>(null);
  const focusResultTitle = (e: Event) => { e.preventDefault(); resultTitleRef.current?.focus(); };
  const keepResultOpen = (e: Event) => { e.preventDefault(); };
  const recoveryPanelRef = useRef<HTMLDivElement | null>(null);
  const recoveryHeadRef = useRef<HTMLParagraphElement | null>(null);
  const recoveryPanelSeen = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    // A panel inside a hidden form has not been shown yet: it speaks once the form is back.
    const panel = recoveryPanelRef.current?.closest('[hidden]') ? null : recoveryPanelRef.current;
    const before = recoveryPanelSeen.current;
    recoveryPanelSeen.current = !!panel;
    if (!panel || before !== false) return;
    if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ block: 'nearest' });
    recoveryHeadRef.current?.focus({ preventScroll: true });
  });

  // ── 예약 확인 모달 (Premium Overlay) ──────────────────────────────
  // 🔴 결제 접수 · 예약 확인 중 (PAYMENT_REVIEW) — 성공 화면보다 먼저 분기.
  //   "확정"이라 말하지 않고, 재결제하지 말라고 명시한다(이중청구 방지). 운영자가 수동 확인 후 연락.
  if (paymentReview) {
    const REVIEW_LABELS: Record<string, Record<string, string>> = {
      ko: { title: '결제가 접수되었습니다', subtitle: '예약을 확인하는 중입니다. 확인 후 이메일로 연락드립니다.', titleNc: '결제를 완료하지 못했습니다', subtitleNc: '담당자가 확인 중입니다. 직접 결제를 다시 시도하지 마시고 문의해 주세요.', warn: '⚠️ 다시 결제하지 마세요 — 중복 청구될 수 있습니다.', orderNo: '주문 번호', close: '확인', contact: '문의하기' },
      en: { title: 'Payment received', subtitle: 'Your booking is pending verification. We will contact you by email once confirmed.', titleNc: 'We could not complete your payment', subtitleNc: 'Our team is checking it. Please contact us instead of trying to pay again.', warn: '⚠️ Please do not pay again — it may result in a duplicate charge.', orderNo: 'Order No.', close: 'Done', contact: 'Contact Us' },
      ja: { title: 'お支払いを受け付けました', subtitle: 'ご予約を確認中です。確認後メールでご連絡します。', titleNc: 'お支払いを完了できませんでした', subtitleNc: '担当者が確認中です。再度お支払いせず、お問い合わせください。', warn: '⚠️ 再度お支払いしないでください — 二重請求の恐れがあります。', orderNo: '注文番号', close: '確認', contact: 'お問い合わせ' },
      zh: { title: '已收到您的付款', subtitle: '正在确认您的预订，确认后将通过邮件与您联系。', titleNc: '未能完成付款', subtitleNc: '我们正在核查。请勿重复付款，请直接联系我们。', warn: '⚠️ 请勿重复付款 — 可能导致重复扣款。', orderNo: '订单号', close: '确认', contact: '联系我们' },
    };
    const rl = REVIEW_LABELS[lang] ?? REVIEW_LABELS.en;
    const captured = paymentReview.paymentCaptured;
    return (
      <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) closeReview(); }}><DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={`cocotrip-mobile-modal-backdrop fixed inset-0 z-[10030] flex overflow-y-auto p-4${creamScope()}`} style={{ background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)' }}>
        <DialogPrimitive.Content onOpenAutoFocus={focusResultTitle} onInteractOutside={keepResultOpen} className="m-auto w-full max-w-md bg-gradient-to-b from-[#0f1628] to-[#0a0f1a] rounded-3xl border border-amber-400/30 overflow-hidden customer-paypal-review-panel">
          <div className="px-6 pt-8 pb-6 text-center">
            <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-amber-500/20 border border-amber-400/40 flex items-center justify-center">
              <span className="text-3xl" aria-hidden="true">🕒</span>
            </div>
            <DialogPrimitive.Title ref={resultTitleRef} tabIndex={-1} className="text-2xl font-bold text-white mb-1 customer-paypal-heading focus:outline-none">{captured ? rl.title : rl.titleNc}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="text-sm text-white/60">{captured ? rl.subtitle : rl.subtitleNc}</DialogPrimitive.Description>
          </div>
          <div className="px-6 pb-6 space-y-3">
            <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded-xl px-4 py-3">{rl.warn}</p>
            <div className="flex justify-between text-sm text-white/70">
              <span>{rl.orderNo}</span>
              <span className="font-mono text-white/90">{paymentReview.madeHere && (paymentReview.askedAs || '') === (currentUid() || '') ? paymentReview.orderID : maskOrderID(paymentReview.orderID)}</span>
            </div>
            {/* 닫아도 결제 폼으로 돌아가지 않는다(rateInfo=null) — 이 주문은 lock 이 걸려 재시도 시 409.
                재결제 유도 = 이중청구 위험. 사용자가 할 일은 문의뿐. */}
            <button
              onClick={closeReview}
              className="w-full min-h-[44px] rounded-xl text-sm font-semibold bg-[#7C5CFC] text-white"
            >{rl.close}</button>
            <a
              href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer"
              className="block w-full min-h-[44px] py-3 rounded-xl border border-white/10 text-white/60 text-sm font-medium text-center hover:border-white/25 hover:text-white/80 transition-all"
            >{rl.contact}</a>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal></DialogPrimitive.Root>
    );
  }

  if (showSuccess && successData) {
    // A member's name and e-mail are for that member only: the account can change while the answer is on its way or the screen is open.
    // 2026-12-22 Astra 3rd review #2·#3, re-review #2 and extra review #1: the full number, amount and date are shown only for an
    //   order made on this page, and only while the account is the one that made it and asked. A guest's result is hidden as soon as
    //   someone signs in on this window, except the guest who signs up from this very screen. The name and e-mail follow the same
    //   rule for an order made here; for an order that came back from a record they go to the member who asked only (the server sends
    //   them to that order's own member alone). Astra check of 6ac3833: no exception for a sign-up from this screen any more — the
    //   new account is not proven to be the guest's, and the layout effect above forgets the details on any account change.
    const asker = successData.askedAs || '';
    const now = currentUid() || '';
    const sameAccount = asker === now;
    const details = successData.madeHere && sameAccount;
    const contact = (successData.madeOnPage ? details : !!asker && asker === now) ? successData : null;
    const bookedName = contact && (contact.bookerName || contact.payerName);
    const bookedEmail = contact && (contact.bookerEmail || contact.payerEmail);
    const CONFIRM_LABELS: Record<string, Record<string, string>> = {
      ko: { title: '예약이 확정되었습니다!', subtitle: '예약 확인 이메일이 발송됩니다.', orderNo: '주문 번호', payer: '예약자', amount: '결제 금액', date: '이용 날짜', next: '다음 단계', step1: '확인 이메일을 확인하세요', step2: '카카오톡/WhatsApp/LINE으로 기사 정보를 보내드립니다', step3: '이용 당일 기사가 픽업 장소에서 대기합니다', cancelPolicy: '투어 24시간 전까지 무료 취소 (100% 환불)', close: '확인', contact: '문의하기', viewBooking: '예약 내역 보기' },
      en: { title: 'Booking Confirmed!', subtitle: 'A confirmation email will be sent shortly.', orderNo: 'Order No.', payer: 'Booked by', amount: 'Amount Paid', date: 'Service Date', next: 'Next Steps', step1: 'Check your confirmation email', step2: 'Driver details will be sent via WhatsApp/LINE', step3: 'Your driver will be waiting at the pickup location', cancelPolicy: 'Free cancellation up to 24 hours before your tour (100% refund)', close: 'Done', contact: 'Contact Us', viewBooking: 'View Booking' },
      ja: { title: '予約が確定しました！', subtitle: '確認メールが送信されます。', orderNo: '注文番号', payer: '予約者', amount: '支払金額', date: '利用日', next: '次のステップ', step1: '確認メールをご確認ください', step2: 'ドライバー情報をWhatsApp/LINEでお送りします', step3: '当日ドライバーがピックアップ場所でお待ちします', cancelPolicy: 'ツアー24時間前まで無料キャンセル（100%返金）', close: '確認', contact: 'お問い合わせ', viewBooking: '予約を確認' },
      zh: { title: '预订已确认！', subtitle: '确认邮件将很快发送。', orderNo: '订单号', payer: '预订人', amount: '支付金额', date: '服务日期', next: '下一步', step1: '请查收确认邮件', step2: '司机信息将通过WhatsApp/LINE发送', step3: '当天司机将在上车地点等候', cancelPolicy: '旅游24小时前免费取消（全额退款）', close: '确认', contact: '联系我们', viewBooking: '查看预订' },
    };
    const cl = CONFIRM_LABELS[lang] ?? CONFIRM_LABELS.en;
    // Concert private van: the same rule sentences as under the form, in the mail and on the voucher.
    // Seoul night tour: guests come to the meeting point, no driver waits at a pickup. Same approved sentence as the mail and the booking page.
    const step3 = isMeetingPointProduct(successData.productType) ? meetingPointFor(lang).note : cl.step3;
    const nextSteps = concertVan ? [cl.step1, cl.step2, ...(successData.productType === 'concert_van_roundtrip' ? [cl.step3] : []), String(p.vanBoard || '')] : [cl.step1, cl.step2, step3];
    const serviceDate = concertVan || !details || !successData.dates ? '' : successData.dates.start;
    const serviceEnd = details && successData.dates ? successData.dates.end : '';
    // Concert van: the rows carry the pickup time already, and like the name they are for the one who ordered.
    // Astra final review #4: the pickup and the concert facts belong to the order's own visitor, like the number and the date.
    const bookedRide = !details ? null : !concertVan ? contact?.ride : contact?.ride && { ...contact.ride, time: undefined };
    return (
      <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) closeSuccess(); }}><DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={`cocotrip-mobile-modal-backdrop fixed inset-0 z-[10030] flex overflow-y-auto p-4${creamScope()}`} style={{ background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)' }}>
        <DialogPrimitive.Content onOpenAutoFocus={focusResultTitle} onInteractOutside={keepResultOpen} className="cocotrip-mobile-paypal-success m-auto w-full max-w-md bg-gradient-to-b from-[#0f1628] to-[#0a0f1a] rounded-3xl border border-[#7C5CFC]/30 shadow-[0_0_60px_rgba(124,92,252,0.15)] overflow-hidden animate-[fade-slide-up_0.4s_ease-out] customer-paypal-success-panel">
          {/* Header with gradient */}
          <div className="relative px-6 pt-8 pb-6 text-center" style={{ background: 'linear-gradient(180deg, rgba(124,92,252,0.15) 0%, transparent 100%)' }}>
            <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-gradient-to-tr from-emerald-500 to-emerald-400 flex items-center justify-center shadow-[0_0_30px_rgba(16,185,129,0.3)]">
              <Check className="w-10 h-10 text-white" />
            </div>
            <DialogPrimitive.Title ref={resultTitleRef} tabIndex={-1} className="text-2xl font-bold text-white mb-1 customer-paypal-heading focus:outline-none">{cl.title}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="text-sm text-white/50">{cl.subtitle}</DialogPrimitive.Description>
          </div>
          
          {/* Booking Details */}
          <div className="px-6 pb-4">
            <div className="bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4 space-y-3">
              <div className="flex justify-between items-center text-sm">
                <span className="text-white/55">{cl.orderNo}</span>
                <span className="font-mono text-white/80 text-xs bg-white/5 px-2 py-1 rounded-lg">{details ? successData.orderID : maskOrderID(successData.orderID)}</span>
              </div>
              {bookedName && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-white/55">{cl.payer}</span>
                  <span className="text-white/80">{bookedName}</span>
                </div>
              )}
              {bookedEmail && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-white/55">Email</span>
                  <span className="text-white/80 text-xs">{bookedEmail}</span>
                </div>
              )}
              {serviceDate && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-white/55">{cl.date}</span>
                  <span className="text-white/80">{serviceDate}{serviceEnd && serviceEnd !== serviceDate ? ` ~ ${serviceEnd}` : ''}</span>
                </div>
              )}
              {details && contact && <FactRows facts={contact.facts} className="text-sm" />}
              <ConfirmedPickupRows ride={bookedRide} lang={lang} />
              {details && successData.amount && (
                <div className="flex justify-between items-center text-sm border-t border-white/[0.06] pt-3">
                  <span className="text-white/55">{cl.amount}</span>
                  <span className="text-xl font-bold text-emerald-400">${successData.amount} USD</span>
                </div>
              )}
            </div>
          </div>

          {/* 취소정책 안내 (P8, 2026-07-14 24h 확정) — Terms/모달/엔진과 동일 문구 */}
          <div className="px-6 pb-2">
            <div className="flex items-center gap-2 text-[12px] text-emerald-300/90 bg-emerald-500/[0.07] border border-emerald-500/20 rounded-xl px-3 py-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{concertVan ? String(p.vanCutoff || '') : cl.cancelPolicy}</span>
            </div>
          </div>

          {/* Next Steps */}
          <div className="px-6 pb-4">
            <p className="text-[10px] uppercase tracking-widest text-white/55 font-semibold mb-3">{cl.next}</p>
            <div className="space-y-2">
              {nextSteps.map((step, i) => (
                <div key={i} className="flex items-start gap-3 text-sm">
                  <span className="w-5 h-5 rounded-full bg-[#7C5CFC]/20 text-[#7C5CFC] flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">{i + 1}</span>
                  <span className="text-white/60 leading-relaxed">{step}</span>
                </div>
              ))}
            </div>
          </div>
          
          {/* 2026-12-23: 차터 예약 = AI 플랜 무료 이용권. 대상 상품이 아니거나, 결제한 뒤 계정이 한 번이라도 바뀌면 그리지 않는다(위 금액·번호와 같은 규칙, 메일에 같은 안내가 있다). */}
          <div className="px-6 pb-4 empty:hidden">
            <CharterPlanPerkDone productTypes={details ? [successData.productType || ''] : []} language={lang} guest={!authUser} onNavigate={closeSuccess} />
          </div>

          {/* 게스트 → 회원 전환 넛지 (2026-08-19) — 로그인 사용자에겐 렌더 안 함(!authUser 가드).
              아래 View Booking CTA 가 로그인 게이트(/my-plans)라 게스트가 이유 없이 벽을 만나던 지점. */}
          {!authUser && (
            <div className="px-6 pb-4">
              <GuestSignupNudge
                language={lang as Language}
                email={contact ? contact.payerEmail || userEmail || null : null}
                onGoogleLogin={handleGuestSignup}
                authLoading={signupLoading}
                authError={signupError}
              />
            </div>
          )}

          {/* Actions — 가이드 p.8 Booking Confirmed: View Booking 주 CTA(실경로 /my-plans?tab=bookings) + 보조 2버튼.
              표시 계층만 — 상태 정리 핸들러는 close 와 동일 로직 재사용. */}
          <div className="px-6 pb-6 space-y-3">
            <Link
              to="/my-plans?tab=bookings"
              onClick={() => { setShowSuccess(false); setSuccessData(null); setRateInfo(null); }}
              className="block w-full py-3 rounded-full text-white font-bold text-sm text-center transition-all hover:opacity-90"
              style={{ background: 'linear-gradient(135deg, #7C5CFC, #EA537E)' }}>
              {cl.viewBooking}
            </Link>
            <div className="flex gap-3">
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer"
                className="flex-1 py-3 rounded-full border border-white/10 text-white/50 text-sm font-medium text-center hover:border-white/25 hover:text-white/70 transition-all">
                {cl.contact}
              </a>
              <button
                onClick={closeSuccess}
                className="flex-1 py-3 rounded-full border border-white/10 text-white/70 font-bold text-sm transition-all hover:border-white/25">
                {cl.close}
              </button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal></DialogPrimitive.Root>
    );
  }

  // 🔴 Unresolved same-order payment: hides create / SDK reload / QR until the server answers durably.
  if (recovery) {
    return (
      <div ref={recoveryPanelRef} className="cocotrip-mobile-paypal rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 space-y-2 customer-paypal-recovery">
        <div role="status" className="space-y-2">
          <p ref={recoveryHeadRef} tabIndex={-1} className="text-sm font-semibold text-amber-200 focus:outline-none">{recoveryHeadline(recovery, lang)}</p>
          {capturing && (
            <p className="flex items-start gap-1.5 text-xs text-amber-200">
              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0 mt-px animate-spin motion-reduce:animate-none" />{rc.waiting}
            </p>
          )}
          {recovery.authRequired ? (
            <>
              <p className="text-xs text-white/70">{rc.authSignIn}</p>
              <p className="text-xs text-white/70">{rc.authPaypal}</p>
            </>
          ) : <p className="text-xs text-white/70">{rc.detail}</p>}
          <p className="text-xs text-amber-300">{rc.warn}</p>
        </div>
        {notice && <p role="status" className="text-xs text-amber-200">{notice}</p>}
        {/* 2026-12-22 Astra #3: a refused check (403) shows only the last 4 characters of the order number. */}
        <div className="flex justify-between text-xs text-white/70"><span>{rc.order}</span><span className="font-mono text-white/90">{shownOrderID(recovery)}</span></div>
        {concertVan && !recovery.authRequired && <div className="space-y-2 empty:hidden"><FactRows facts={factsOf(recovery.orderID)} className="text-xs" /></div>}
        {error && <p className="text-xs text-red-300">{error}</p>}
        <div className="flex gap-2">
          {/* 2026-12-22: a refused check (403) keeps this button — the guest may sign in to the paying account and check again. */}
          <button type="button" onClick={checkSameOrder} disabled={reconciling || (!!concertVan && capturing)}
            className="flex-1 min-h-[40px] rounded-lg text-sm font-semibold bg-[#7C5CFC] text-white disabled:opacity-50">{reconciling ? rc.checking : rc.check}</button>
          <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="flex-1 min-h-[40px] py-2 rounded-lg border border-white/15 text-white/70 text-sm text-center">{rc.contact}</a>
        </div>
      </div>
    );
  }

  // SDK 차단·로드 실패 시 사용자가 fallback 으로 전환 → paypal.me QR 패널 노출.
  // PayPal 본 사이트 redirect (외부) 라 paypalobjects.com SDK CDN 차단 영향 무관.
  if (aiIssuanceHalted) {
    return <div className="ec-error-note" role="alert">
      <p>{aiCheckoutBlockedMessage || 'Please check your existing AI order before starting another payment.'}</p>
      <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="underline">
        {typeof p.contactWhatsApp === 'string' ? p.contactWhatsApp : 'Contact us on WhatsApp'}
      </a>
    </div>;
  }

  if (useFallback && qrOffered) {
    return (
      <div className="space-y-3 customer-paypal-fallback">
      {qrDiscountCleared && <p role="status" className="text-xs text-amber-200">{pl.qrDiscount}</p>}
      <Suspense
        fallback={
          <div className="flex items-center justify-center gap-2 py-4 text-sm text-white/55">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading alternative payment...
          </div>
        }
      >
        <PayPalQrPanel
          productType={productType}
          passengers={passengers}
          dateStart={dateStart}
          dateEnd={dateEnd}
          priceKRW={priceKRW}
          priceUSD={typeof expectedUSD === 'number' && expectedUSD > 0 ? expectedUSD : charterUsdFromKrw(priceKRW)}
          pickupLocation={pickupLocation}
          dropoffLocation={dropoffLocation}
          vehicleType={vehicleType}
          memo={memo}
          itineraryData={itineraryData}
          airport={airport}
          customerEmail={bookerEmail || userEmail}
          plannerInput={plannerInput}
          bookingRef={qrSession?.bookingRef}
          qrShown={!!qrSession}
          pausedMessage={checkoutWaitMessage}
          onQrShown={(bookingRef) => setQrSession({ bookingRef })}
          onBack={() => setUseFallback(false)}
          onPaymentReported={(bookingRef) => {
            // paypal.me 흐름 = manual 결제. onPaymentSuccess 레거시 콜백 호환 위해 'MANUAL-' prefix
            // orderID 로 매핑 (paymentGate 가 인식).
            if (onPaymentSuccess) {
              return onPaymentSuccess(`MANUAL-${bookingRef}`);
            }
          }}
        />
      </Suspense>
      </div>
    );
  }

  return (
    <div className="cocotrip-mobile-paypal space-y-3">
      {/* Coupon picker — replaces the legacy text-input. Closed: a single
          row "Use a coupon ▼". Open: list of the user's owned coupons; an
          empty state shows the AI-planner ad copy. Picking a card calls
          the existing /api/applyPromoCode with the coupon's code, so the
          backend stays unchanged. The legacy promoCode state is still
          populated downstream for purchase metadata back-compat. */}
      {showCouponPicker && !showPaypal && !promoApplied && (
        <div inert={!!concertVan && loading}>
          <button
            type="button"
            onClick={() => { haptic('tap'); setPickerOpen(o => !o); }}
            aria-expanded={pickerOpen}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 hover:border-[#7C5CFC]/40 hover:bg-white/[0.08] transition-all"
          >
            <span className="flex items-center gap-2">
              <Ticket className="w-4 h-4 text-[#B668FC]" />
              <span className="text-sm font-semibold text-white">{pl.pickerOpen}</span>
              {discountCoupons.length > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#B668FC]/20 text-[#B668FC] border border-[#B668FC]/25">
                  {discountCoupons.length}
                </span>
              )}
            </span>
            {pickerOpen ? <ChevronUp className="w-4 h-4 text-white/50" /> : <ChevronDown className="w-4 h-4 text-white/50" />}
          </button>

          {pickerOpen && (
            <div
              className="mt-2 space-y-2 overflow-hidden"
              style={{ animation: 'coupon-picker-in 0.25s ease-out' }}
            >
              <style>{`
                @keyframes coupon-picker-in {
                  from { opacity: 0; transform: translateY(-4px); }
                  to { opacity: 1; transform: translateY(0); }
                }
              `}</style>
              {discountCoupons.length === 0 ? (
                /* Ad: AI planner → 5% coupon. Math is per user spec. */
                <div className="rounded-xl border border-[#7C5CFC]/25 p-3.5"
                  style={{ background: 'linear-gradient(135deg, rgba(124,92,252,0.10), rgba(255,107,157,0.06))' }}>
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ background: 'linear-gradient(135deg, #B668FC, #FF6B9D)' }}>
                      <Sparkles className="w-4 h-4 text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[12.5px] font-bold text-white leading-tight customer-paypal-coupon-copy">{pl.adTitle}</p>
                      <p className="text-[11px] text-white/65 leading-snug mt-1 customer-paypal-coupon-copy">{fillPrice(pl.adBody, lang)}</p>
                      <Link
                        to="/planner"
                        onClick={() => haptic('tap')}
                        className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#B668FC] hover:text-[#FF6B9D] transition-colors"
                      >
                        {pl.adCta}
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                  <p className="text-[10px] text-white/35 mt-2.5 pt-2.5 border-t border-white/[0.05] customer-paypal-coupon-copy">
                    {pl.pickerEmpty}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {discountCoupons.map(c => {
                    const valueLabel = formatCouponValue(c, lang);
                    const expDate = new Date(c.expiresAt).toLocaleDateString();
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => applyCouponCode(c.code)}
                          disabled={promoLoading}
                          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] hover:border-[#7C5CFC]/40 hover:bg-white/[0.07] transition-all text-left disabled:opacity-50"
                        >
                          <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[#7C5CFC]/15 border border-[#7C5CFC]/25">
                            <Tag className="w-3.5 h-3.5 text-[#B668FC]" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[13px] font-bold text-white truncate">{formatCouponLabel(c, lang)}</p>
                            <p className="text-[10.5px] text-white/45 mt-0.5 customer-paypal-coupon-meta">{pl.expires}: {expDate}</p>
                          </div>
                          <span className="text-[14px] font-black text-[#B668FC] shrink-0">{valueLabel}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {promoError && (
        <div className="flex items-center gap-1.5 text-xs text-red-400 customer-paypal-promo-error">
          <AlertCircle className="w-3.5 h-3.5" />
          {promoError}
        </div>
      )}
      {promoApplied && (
        <div className="flex items-center justify-between bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3 py-2 customer-paypal-promo-applied">
          <div className="flex items-center gap-1.5 text-xs text-emerald-300 customer-paypal-promo-text">
            <Check className="w-3.5 h-3.5" />
            {/* \uC774\uC288 37 fix: percent \uCFE0\uD3F0\uC77C \uB54C\uB9CC (-N%) \uD45C\uC2DC, fixed-amount\uB294 \uC6B0\uCE21 \u20A9\uCC28\uAC10\uC561\uC73C\uB85C \uCDA9\uBD84.
                discountRate\uAC00 \uAE54\uB054\uD55C percent (5/10/20%)\uC77C \uB54C\uB9CC percent \uD45C\uAE30 \u2014 \uD658\uC728 \uD658\uC0B0\uB41C
                fixed-amount\uB294 5.4% \uAC19\uC740 \uC5B4\uC0C9\uD55C \uC218\uCE58\uAC00 \uB098\uC624\uBBC0\uB85C \uC0DD\uB7B5. */}
            {pl.success}{discountRate != null && Number.isInteger(discountRate * 100) && discountRate > 0 ? ` (-${Math.round(discountRate * 100)}%)` : ''}
          </div>
          <span className="text-xs font-bold text-emerald-300 customer-paypal-promo-text">{'-\u20A9'}{savedAmount.toLocaleString('ko-KR')}</span>
        </div>
      )}

      {notice && <p role="status" className="text-xs text-amber-200">{notice}</p>}

      <CharterPlanPerkOffer productType={productType} language={lang} />

      {deposit && <DepositSplit deposit={deposit} lang={lang} />}

      {/* PayPal 버튼 패널 */}
      {showPaypal ? (
        <div className="rounded-xl overflow-hidden border border-white/10 p-3 bg-white/[0.03]">
          <div id={`paypal-btn-${productType}`} />
          {!paypalReady && (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-white/50">
              <div className="w-4 h-4 border-2 border-white/30 border-t-[#7C5CFC] rounded-full animate-spin" />
              Loading PayPal...
            </div>
          )}
        </div>
      ) : shownPaidQuestion ? (
        /* 2026-12-22 결제 기록: 같은 종류를 이미 결제한 브라우저 — 한 번 묻는다. 결제·QR 새 송금 버튼은 숨긴다. */
        <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 space-y-2 customer-paypal-paid-same">
          <p className="text-sm font-semibold text-amber-200">{rc.paidSame}</p>
          {shownPaidQuestion.dates.length > 0 && <p className="text-xs text-white/80">{rc.paidDate}: {shownPaidQuestion.dates.join(', ')}</p>}
          {shownPaidQuestion.refundPending && <p className="text-xs text-white/70">{rc.paidRefund}</p>}
          <div className="flex gap-2">
            <Link to="/my-plans?tab=bookings" className="flex-1 min-h-[40px] py-2 rounded-lg text-sm font-semibold text-center bg-[#7C5CFC] text-white">{rc.viewBookings}</Link>
            <button type="button" disabled={loading || disabled || consentStale || (!!concertVan && promoLoading)} onClick={() => handleBookClick(shownPaidQuestion.ack)}
              className="flex-1 min-h-[40px] rounded-lg border border-white/25 text-sm text-white/85 disabled:opacity-50">{loading ? rc.checking : rc.bookAgain}</button>
          </div>
        </div>
      ) : (
        /* 초기 예약 버튼 */
        <button
          type="button"
          disabled={loading || disabled || consentStale || (!!concertVan && promoLoading)}
          onClick={() => handleBookClick()}
          className="w-full rounded-xl text-white font-medium transition-all duration-200 hover:opacity-90 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
          style={{ background: '#0070BA', padding: '13px 20px' }}>
          {loading ? (
            <span className="flex items-center justify-center gap-2 text-sm">
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              {p.paypalLoading}
            </span>
          ) : (
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-sm font-semibold">{p.paypalBookBtn}</span>
              {deposit ? <span className="text-[15px] font-bold">{depositWords(lang).deposit} {depositMoney(deposit)}</span> : <div className="flex items-center gap-2">
                {promoApplied ? (
                  <>
                    {/* \uC0AC\uC6A9\uC790 \uC5B8\uC5B4 \uAE30\uBC18 \uD45C\uC2DC. ko/en \uC740 \u20A9, ja\u2192\u00A5JPY, zh\u2192\u00A5CNY. \uC2E4 \uACB0\uC81C\uB294 PayPal USD. */}
                    <span className="text-[13px] text-white/55 line-through">
                      {typeof expectedUSD === 'number' && expectedUSD > 0
                        ? `$${charterUsdFromKrw(priceKRW).toLocaleString('en-US')} USD`
                        : lang === 'ja' || lang === 'zh' ? formatPrice(priceKRW, lang) : `\u20A9${priceKRW.toLocaleString('ko-KR')}`}
                    </span>
                    <span className="text-[15px] font-bold text-emerald-300">
                      {typeof expectedUSDForCheckout === 'number'
                        ? `$${expectedUSDForCheckout.toLocaleString('en-US')} USD`
                        : lang === 'ja' || lang === 'zh' ? formatPrice(effectiveKRW, lang) : `\u20A9${effectiveKRW.toLocaleString('ko-KR')}`}
                    </span>
                  </>
                ) : (
                  <span className="text-[15px] font-bold">
                    {/* 고정 USD 상품(차터·AI 플래너)은 언어별 표시통화 환산을 쓰지 않는다 —
                        바로 옆 $ 가 실제 청구액이라, ¥ 로 바꿔 적으면 두 숫자가 서로 다른 환율이 된다. */}
                    {typeof expectedUSDForCheckout === 'number' && expectedUSDForCheckout > 0
                      ? `$${expectedUSDForCheckout.toLocaleString('en-US')} USD`
                      : lang === 'ja' || lang === 'zh'
                      ? formatPrice(priceKRW, lang)
                      : (rateInfo?.displayKRW ?? `\u20A9${priceKRW.toLocaleString('ko-KR')}`)}
                  </span>
                )}
                <span className="text-xs text-white/70">
                  {typeof expectedUSDForCheckout === 'number' && expectedUSDForCheckout > 0
                    ? `\u20A9${effectiveKRW.toLocaleString('ko-KR')} KRW`
                    : estimatedUSD}
                </span>
              </div>}
              {rateInfo && !deposit && (
                <span className="text-[11px] text-white/50 mt-0.5">
                  {/* \uC774\uC288 38 fix: JSX text \uC548 \u20A9 \u2192 JS string literal\uB85C escape \uD480\uAE30 */}
                  {p.paypalRateLabel} 1 USD = {'\u20A9'}{rateInfo.currentRate.toLocaleString('ko-KR')}
                </span>
              )}
              {/* batch 9 fix (B9-9, 2026-05-09): \uBD80\uAC00\uC138 \uD3EC\uD568 \uBA85\uC2DC \u2014 \uCC28\uD130/\uD22C\uC5B4/AI\uD50C\uB798\uB108 \uACB0\uC81C \uACF5\uD1B5. */}
              <span className="text-[10px] text-white/45 mt-0.5">
                {lang === 'ko' ? '\uBD80\uAC00\uC138 \uD3EC\uD568' : lang === 'ja' ? '\u7A0E\u8FBC' : lang === 'zh' ? '\u542B\u7A0E' : 'VAT included'}
              </span>
            </div>
          )}
        </button>
      )}

      {/* 🧪 어드민 결제 우회 — TEST_ACCOUNTS(운영자 본인)만 보임.
           이슈 17 fix (2026-05-07): TEST- → ADMIN-BYPASS- 교체. TEST- 경로는 2026-07-20 완전 폐지(항상 403).
           ADMIN-BYPASS- prefix 사용 — paymentGate.js가 Firebase ID token + admin email
           이중 인증 후 허용.
           2026-05-12 (B-9 fix): 가정 명시화 — Test Mode 버튼은 위 isSandboxAccount 가드가
           Firebase auth + email input 둘 다 admin 매칭 시에만 노출. 미로그인 admin 은
           버튼 안 보임. handlePaymentSuccess 에서 getAuthHeader() 가 ID token 첨부 가능. */}
      {isSandboxAccount && onPaymentSuccess && (
        <button
          type="button"
          onClick={async () => {
            setLoading(true);
            setError(null);
            // batch 9 fix (B9-6): Test Mode 클릭 진단 로그.
            // userEmail 이 admin 매칭되어야 server-side ADMIN-BYPASS 통과 가능.
            const orderId = `ADMIN-BYPASS-${Date.now()}`;
            console.log('[Test Mode] click | userEmail:', userEmail, '| orderId:', orderId);
            try {
              await onPaymentSuccess(orderId);
            } catch (err) {
              console.error('[Test Mode] onPaymentSuccess failed:', err);
              setError(err instanceof Error ? err.message : 'Admin bypass failed');
            } finally {
              setLoading(false);
            }
          }}
          disabled={loading || disabled}
          className="w-full rounded-xl text-white font-medium transition-all duration-200 hover:opacity-90 active:scale-[0.99] disabled:opacity-50 mt-2"
          style={{ background: 'linear-gradient(135deg, #f59e0b, #ef4444)', padding: '13px 20px' }}
        >
          <div className="flex items-center justify-center gap-2 text-sm">
            <span>🧪</span>
            <span className="font-bold">Test Mode: Skip Payment → Generate AI Plan</span>
          </div>
        </button>
      )}

      {concertVan && vanRefusal && (vanRefusal.key === null || vanRefusal.key === vanAnswers) && (
        <div role="alert" className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 customer-paypal-error">
          <p className="text-sm text-red-300">{vanRefusal.text}</p>
          <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-sm text-white/85 underline">{String(p.vanContact || 'WhatsApp')}</a>
        </div>
      )}

      {/* 에러 — 2026-05-03 fix: SDK timeout인 경우 단순 state reset이 아니라
           실제로 script element 강제 재로드. 이전 동작은 같은 timeout 무한 재발.
           5/7 추가: SDK 차단 케이스 (한국 ISP의 paypalobjects.com 일부 차단) 대비
           "QR 로 결제" fallback 버튼 — paypal.me 외부 redirect 흐름. */}
      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 space-y-2 customer-paypal-error">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-red-300">{error}</p>
            <button
              type="button"
              onClick={() => {
                // 옛 동의 판: SDK 를 다시 받아도 같은 판이 또 거절된다 → 페이지를 새로 불러 새 동의 글을 받는다.
                if (consentStale) { window.location.reload(); return; }
                setError(null);
                setShowPaypal(false);
                buttonsRendered.current = false;
                // SDK 재로드 (캐시 무효화 + script 재생성). 로드되면 paypalReady=true.
                loadPaypalSdk(true);
              }}
              className="shrink-0 text-xs text-red-400 border border-red-500/40 px-3 py-1.5 rounded-lg hover:bg-red-500/20 transition-colors">
              {p.paypalRetry}
            </button>
          </div>
          {/* QR(paypal.me) 길은 추정가 동의를 검사·기록하지 않는다 → 추정가는 QR 을 내지 않는다(동의 없이·옛 글로 송금 방지). 막힌 손님은 결제 화면의 WhatsApp 길. */}
          {(concertVan || recheckOnly) && <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-sm text-white/85 underline">{concertVan ? String(p.vanContact || 'WhatsApp') : rc.contact}</a>}
          {!qrOffered && !concertVan && !recheckOnly && productType !== 'charter_custom_estimate' && <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-sm text-white/85 underline">{PAY_HELP[lang as 'en'] || PAY_HELP.en}</a>}
          {qrOffered && !consentStale && !recheckOnly && !shownPaidQuestion && !(checkoutWaitMessage && error === checkoutWaitMessage) && <button
            type="button"
            disabled={promoLoading}
            onClick={async () => {
              // 2026-12-23: 송금 안내도 새 결제의 시작이다 — PayPal 버튼과 같은 검사를 지난다(무료 이용권 확인 중 등).
              const refused = () => !!canStartRef.current && !safeCanStart(canStartRef.current);
              if (refused()) { setError(aiBlockedMessage()); return; }
              if (confirmStart) {
                const askedAs = currentUid();
                if (qrAsking.current) return;
                qrAsking.current = true;
                const go = await confirmStart().finally(() => { qrAsking.current = false; });
                if (!go || currentUid() !== askedAs) return;
                if (refused()) { setError(aiBlockedMessage()); return; }
              }
              setQrDiscountCleared(promoApplied);
              setPromoCode('');
              setPromoApplied(false);
              setPromoError(null);
              setDiscountedKRW(null);
              setSavedAmount(0);
              setDiscountRate(null);
              setCouponDocId(null);
              setCouponUserId(null);
              setPickerOpen(false);
              setError(null);
              setUseFallback(true);
              onQrOpened?.();
            }}
            className="w-full text-xs text-white/85 border border-white/25 hover:border-white/40 hover:bg-white/[0.04] px-3 py-2 rounded-lg transition-colors"
          >
            {lang === 'ko' ? 'QR 로 결제 (PayPal 본 사이트 직접)'
              : lang === 'ja' ? 'QRで決済 (PayPal本サイト直接)'
              : lang === 'zh' ? 'QR支付 (PayPal主站直接)'
              : 'Pay via QR (PayPal direct redirect)'}
          </button>}
        </div>
      )}
    </div>
  );
}
