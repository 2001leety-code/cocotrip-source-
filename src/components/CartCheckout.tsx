/**
 * CartCheckout — 장바구니 멀티상품 결제 (PR2e, cart sum-one-order 마지막 단계).
 *   검수(각 항목 전체 내역 확인) → createCartOrder(items) → PayPal Buttons → captureCartOrder → 성공(cart clear).
 *
 * 2026-06-11: 결제 전 "검수" 단계 추가 (운영자 "전체 내역 보여주고 맞습니까 확인시키고 결제").
 *   항목별 booking 상세(날짜·인원·경로·차종·픽업·요청사항·기간) 표시 + 확인 후 결제. 단건 차터 검수편집의 cart 버전.
 *   ⚠️ 연락처(이름/전화)는 CartItemBooking 에 미저장 → 표시 안 함(후속: cart 아이템에 연락처 추가).
 *
 * PayPalBookingButton SDK 패턴 차용 — v1 간소 로더(전역 #paypal-sdk 재사용). 부모(CartPanel)가
 * isCartEnabled 게이트 → flag OFF 면 미렌더. 실 캡처는 운영자 실 PayPal e2e 로 검증.
 */
import { dayClosedCopy } from '@/lib/dayBlocks';
import { useState, useEffect, useRef } from 'react';
import { useCart } from '@/hooks/useCart';
import { useAuth } from '@/hooks/useAuth';
import { auth } from '@/lib/firebase-auth';
import { useLanguage } from '@/hooks/useLanguage';
import type { CartItem, CartItemBooking } from '@/lib/cart-types';
import { cartLookupExpired, cartTerminalToPick, nextCartLookupExpiry, payableCartItem } from '@/lib/cartFlightLookup';
import { cartDisplayUsd, cartDisplayTotalUsd } from '@/lib/cart-display';
import { cartLineKey, readCartPaid } from '@/lib/cart-storage';
import { cartBrowserKey, isCartOrderSettled, markCartPaid } from '@/lib/cartPaid';
import { isMeetingPointProduct, meetingPointFor, memoWithoutPickup } from '@/lib/meetingPoint';
import { SLOT_REJECT_LABELS } from '@/lib/tourSlotBooking';
import { sharedTourRejectText } from '@/lib/sharedTour';
import { OVER_CAPACITY_CODE, overCapacityText } from '@/lib/passengerCap.js';
import { authFetch } from '@/lib/authFetch';
import { useGuestSignup } from '@/hooks/useGuestSignup';
import { GuestSignupNudge } from '@/components/GuestSignupNudge';
import { CharterPlanPerkDone } from '@/components/CharterPlanPerkNote';
import type { Language } from '@/i18n';
import { snapshotCartPickups, cartPickupsForOrder, type CartPickupSnapshot, type CartPickupRide } from '@/lib/confirmedPickup';
import { CartConfirmedPickups } from '@/components/CartConfirmedPickups';
import { bookingPlace, bookingRoute, bookingVehicle, cartReviewDetails } from '@/lib/bookingTravelLabel';
import { cartPickupTime, cartPickupLabel } from '@/lib/cartPickupTime';
import { usePaymentRecovery, reconcilePayment, classifyCaptureResponse, closedCopy, recoveryCopy, recoveryHeadline, isForeignPointer, foreignPointerStays, type CaptureOutcome, shownOrderID } from '@/lib/paymentRecovery';

type PaypalButtonsApi = { Buttons: (cfg: Record<string, unknown>) => { render: (sel: string) => void } };
function getPaypal(): PaypalButtonsApi | undefined {
  return (window as unknown as { paypal?: PaypalButtonsApi }).paypal;
}

// 🔴 'review' = 결제는 캡처됐지만 서버 무결성 검증 불일치 → 예약 미확정(PAYMENT_REVIEW).
//   success/error 와 반드시 구분: success 표시 = 미확정 예약 오인, error 표시 = 재결제 → 이중청구.
type Status = 'idle' | 'creating' | 'ready' | 'processing' | 'success' | 'review' | 'error';

// ── 검수 라벨 (인라인 4-lang — locale JSON 무수정) ──
type Lang = 'en' | 'ko' | 'ja' | 'zh';
type L4 = { ko: string; en: string; ja: string; zh: string };
const DETAIL_LABELS: Record<string, L4> = {
  date:    { ko: '날짜', en: 'Date', ja: '日付', zh: '日期' },
  pax:     { ko: '인원', en: 'Travelers', ja: '人数', zh: '人数' },
  route:   { ko: '경로', en: 'Route', ja: 'ルート', zh: '路线' },
  days:    { ko: '기간(일)', en: 'Days', ja: '日数', zh: '天数' },
  vehicle: { ko: '차종', en: 'Vehicle', ja: '車種', zh: '车型' },
  pickup:  { ko: '픽업', en: 'Pickup', ja: 'ピックアップ', zh: '接送' },
  notes:   { ko: '요청사항', en: 'Notes', ja: 'ご要望', zh: '备注' },
};
const REVIEW_TEXT: Record<string, L4> = {
  title:   { ko: '예약 내역 확인', en: 'Review your booking', ja: '予約内容の確認', zh: '确认预订内容' },
  sub:     { ko: '아래 내용이 모두 맞는지 확인 후 결제해 주세요.', en: 'Please check every detail below before paying.', ja: '以下の内容をご確認のうえお支払いください。', zh: '请确认以下所有内容后再付款。' },
  confirm: { ko: '내용 확인 — 결제 진행', en: 'Confirm & pay', ja: '確認して支払う', zh: '确认并付款' },
  back:    { ko: '← 장바구니 수정', en: '← Edit cart', ja: '← カートを編集', zh: '← 编辑购物车' },
  priceChanged: { ko: '담은 뒤에 값이 바뀐 상품이 있어요. 새 합계를 확인하고 다시 눌러 주세요.', en: 'A price has changed since you added it to your cart. Please check the new total, then confirm again.', ja: 'カートに入れた後に料金が変わった商品があります。新しい合計をご確認のうえ、もう一度押してください。', zh: '加入购物车后，有商品的价格发生了变化。请确认新的总额，然后再次点击。' },
  lookupExpired: { ko: '조회한 항공편 정보의 기한이 지나 지웠어요. 편명은 그대로 있어요.', en: 'The flight details we looked up have expired, so we removed them. Your flight number is kept.', ja: '照会したフライト情報の有効期限が切れたため、消去しました。便名はそのまま残っています。', zh: '查询到的航班信息已过期，已将其清除。航班号仍保留。' },
  pickTerminal: { ko: '항공사에서 확인하고 터미널을 골라 주세요. 예약 화면에서 다시 조회해 담아도 돼요.', en: 'Please check with your airline and choose your terminal, or look the flight up again on the booking page and add the trip again.', ja: '航空会社に確認してターミナルを選んでください。予約画面でもう一度照会して、カートに入れ直すこともできます。', zh: '请向航空公司确认后选择航站楼，也可以在预订页面重新查询并再次加入购物车。' },
  needTerminal: { ko: '위에서 터미널을 골라 주세요.', en: 'Please choose your terminal above.', ja: '上でターミナルを選んでください。', zh: '请在上方选择航站楼。' },
  accountChanged: { ko: '로그인한 계정이 바뀌어 멈췄어요. 결제된 금액은 없어요. 예약 내용을 확인하고 다시 눌러 주세요.', en: 'The signed-in account changed, so we stopped. Nothing was charged. Please check your booking, then confirm again.', ja: 'ログイン中のアカウントが変わったため、中断しました。お支払いは発生していません。予約内容をご確認のうえ、もう一度押してください。', zh: '登录账户已变更，操作已停止，未产生任何扣款。请确认预订内容后再次点击。' },
  cartChanged: { ko: '주문한 뒤에 장바구니가 바뀌어 멈췄어요. 결제된 금액은 없어요. 지금 내용을 확인하고 다시 눌러 주세요.', en: 'Your cart changed after this order was made, so we stopped. Nothing was charged. Please check what is in it now, then confirm again.', ja: 'ご注文後にカートの内容が変わったため、中断しました。お支払いは発生していません。現在の内容をご確認のうえ、もう一度押してください。', zh: '下单后购物车内容有变动，操作已停止，未产生任何扣款。请确认当前内容后再次点击。' },
  linePaid: { ko: '이미 결제된 예약이 있어 장바구니에서 뺐어요. 이번에 결제된 금액은 없어요. 남은 예약이 있으면 확인하고 다시 눌러 주세요.', en: 'Some of these bookings are already paid, so we removed them from your cart. Nothing was charged this time. If anything is left, please check it, then confirm again.', ja: 'すでにお支払い済みの予約があったため、カートから外しました。今回のお支払いは発生していません。残りの予約があれば、ご確認のうえもう一度押してください。', zh: '部分预订已付款，已从购物车中移除。本次未产生任何扣款。如有剩余预订，请确认后再次点击。' },
  lineBusy: { ko: '같은 예약을 다른 창에서 결제하는 중이에요. 이 창에서 결제된 금액은 없어요. 그 창의 결과를 먼저 확인해 주세요.', en: 'The same booking is being paid in another window. Nothing was charged here. Please check the result there first.', ja: '同じ予約を別の画面でお支払い中です。この画面でのお支払いは発生していません。先にそちらの結果をご確認ください。', zh: '同一预订正在另一个窗口付款。此窗口未产生任何扣款。请先查看那边的结果。' },
  totalPending: { ko: '결제 진행 시 확정', en: 'Shown at payment', ja: 'お支払い時に確定', zh: '付款时确认' },
};
function pickLang(language: string): Lang {
  return language === 'ko' || language === 'ja' || language === 'zh' ? language : 'en';
}
/** booking 의 채워진 필드만 라벨/값 쌍으로 (검수 표시용). */
function formatBookingDetails(input: CartItemBooking, language: string, displayName: string): { label: string; value: string; full?: boolean }[] {
  const lng = pickLang(language);
  const b = cartReviewDetails(input, displayName, lng);
  const rows: { label: string; value: string; full?: boolean }[] = [];
  const lab = (m: L4) => m[lng];
  if (b.dateStart) {
    let d = b.dateStart;
    if (b.dateEnd && b.dateEnd !== b.dateStart) d += ` ~ ${b.dateEnd}`;
    rows.push({ label: lab(DETAIL_LABELS.date), value: d });
  }
  const pickupAt = cartPickupTime(b);
  if (pickupAt) rows.push({ label: cartPickupLabel(language), value: `${pickupAt} KST` });
  if (b.passengers) rows.push({ label: lab(DETAIL_LABELS.pax), value: String(b.passengers) });
  if (b.originKey && b.destKey) rows.push({ label: lab(DETAIL_LABELS.route), value: `${bookingPlace(b.originKey, lng)} → ${bookingPlace(b.destKey, lng)}` });
  if (b.durationDays && b.durationDays > 1) rows.push({ label: lab(DETAIL_LABELS.days), value: String(b.durationDays) });
  const veh = b.vehicle || b.vehicleType;
  if (veh) rows.push({ label: lab(DETAIL_LABELS.vehicle), value: bookingVehicle(veh, lng) });
  // 서울 나이트투어 = 손님 호텔 픽업이 아니라 집합 장소(src/lib/meetingPoint.ts). 표시만 — 결제로 보내는 booking 은 그대로.
  if (isMeetingPointProduct(b.productType)) rows.push({ label: meetingPointFor(lng).label, value: meetingPointFor(lng).note });
  else if (b.pickupLocation) rows.push({ label: lab(DETAIL_LABELS.pickup), value: b.pickupLocation });
  // 나이트투어: 메모의 'Pickup: 손님 호텔' 조각도 화면에서만 뺀다(결제로 보내는 booking.memo 는 그대로).
  const memo = isMeetingPointProduct(b.productType) ? memoWithoutPickup(b.memo) : b.memo;
  if (memo) rows.push({ label: lab(DETAIL_LABELS.notes), value: memo, full: true });
  return rows;
}

export function CartCheckout({ onClose, onBack }: { onClose: () => void; onBack?: () => void }) {
  const { items: cartItems, clear } = useCart();
  // 항공편 조회값의 기한: 화면에 보이는 줄과 보내는 줄이 같게 여기서 한 번만 거른다. 지난 줄의 터미널은 손님이 고른다.
  const [now, setNow] = useState(() => Date.now());
  const [terminals, setTerminals] = useState<Record<string, 'T1' | 'T2'>>({});
  const terminalKey = (i: CartItem) => `${i.id}|${i.booking?.flightLookup?.expiresAt}`; // 다시 조회한 줄에 옛 선택이 붙지 않게
  const items = cartItems.map((i) => payableCartItem(i, now, terminals[terminalKey(i)]));
  const lookupExpiry = nextCartLookupExpiry(cartItems, now);
  useEffect(() => {
    if (lookupExpiry === Infinity) return;
    const timer = window.setTimeout(() => setNow(Math.max(Date.now(), lookupExpiry)), Math.max(0, lookupExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lookupExpiry]);
  const orderLookupExpiry = useRef(Infinity); // 만든 주문에 실린 조회값의 기한
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const c = (t as { cart?: Record<string, string> }).cart || {};
  const lng = pickLang(language);
  const [submittedItems, setSubmittedItems] = useState<CartItem[] | null>(null);
  const [submittedBy, setSubmittedBy] = useState(''); // 이 장바구니를 낸 회원 uid('' = 비회원)
  const [confirmedOrder, setConfirmedOrder] = useState<string | null>(null);
  const [orderID, setOrderID] = useState<string | null>(null);
  const cartPickupRef = useRef<CartPickupSnapshot | null>(null);
  const orderLines = useRef<{ orderID: string; lines: string[]; by: string } | null>(null); // 이 주문으로 낸 줄(결제 뒤 이 줄만 뺀다)과 낸 계정
  const [confirmedRides, setConfirmedRides] = useState<CartPickupRide[]>([]);
  const [total, setTotal] = useState<{ usd: string; krw: number } | null>(null);
  const [newPrices, setNewPrices] = useState<Record<string, number>>({}); // 담은 뒤 값이 바뀐 상품 → 서버가 알려 준 새 USD
  const priced = (list: CartItem[]) => list.map((i) => (newPrices[i.id] ? { ...i, priceUSD: newPrices[i.id] } : i));
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [paypalReady, setPaypalReady] = useState(false);
  const rendered = useRef(false);
  const orderRequestInFlight = useRef(false);
  // 🔴 2026-10-10 payment recovery (cart): pointer before capture, duplicate guard, same-order reconcile via
  //   /api/captureCartOrder {orderID}. The cart stays intact while pending; it is cleared only on durable success.
  const { recovery, pendingRef, remember, clearRecovery } = usePaymentRecovery('cart');
  // 2026-12-09 C-1: neutral line when a single (non-cart) order checked here turns out final — the cart is kept.
  const [notice, setNotice] = useState<string | null>(null);
  const captureInFlight = useRef(false);
  const openOrderRef = useRef<string | null>(null); // the one order that may still be charged (an older PayPal window can stay open)
  const dropOrder = () => { openOrderRef.current = null; }; // 잡아 둔 투어 자리는 같은 줄의 다음 주문이 그대로 이어 쓴다(서버 cart-lines.js)
  const closed = useRef(false);
  useEffect(() => { closed.current = false; return () => { closed.current = true; dropOrder(); }; }, []); // screen closed → its window may not charge next to a newly opened one
  // 2026-12-11 ②: screen mirror of captureInFlight — the wait notice shows only while the capture request runs
  //   (the recovery panel below replaces the old 'processing' spinner as soon as the pointer is written).
  const [capturing, setCapturing] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const rc = recoveryCopy(language);
  // 2026-10-24: 결제 성공 화면 게스트 → 회원 전환 넛지 (PayPalBookingButton 과 같은 훅). 결제 상태와 별개.
  const { signupLoading, signupError, handleGuestSignup } = useGuestSignup();
  const [payerEmail, setPayerEmail] = useState<string | null>(null);
  // 결제한 계정이 바뀌면 이 주문의 무료 이용권 안내를 버린다 — 다시 로그아웃해도 되살아나지 않는다.
  const uid = user?.uid || '';
  if (confirmedOrder && submittedBy !== uid) setConfirmedOrder(null);
  // 낸 뒤에 계정이 바뀌었으면(다른 탭에서 로그아웃 · 다른 회원으로 로그인) 앞 사람의 예약 내용을 이 화면에서 거두고, 열린 주문은 닫는다.
  const [shownTo, setShownTo] = useState(uid);
  if (shownTo !== uid) {
    setShownTo(uid);
    setTerminals({}); setNewPrices({});
    if (submittedItems && submittedBy !== uid) {
      setSubmittedItems(null);
      if (submittedBy) { setConfirmedRides([]); setPayerEmail(null); }
      // 'error' 는 돈이 어떻게 됐는지 말하고 있을 수 있어 "결제된 금액은 없어요"로 바꾸지 않고 지우기만 한다(앞 사람의 상품 이름이 들어 있다).
      if (status === 'creating' || status === 'ready' || status === 'error') { setTotal(null); setOrderID(null); setStatus('idle'); setError(status === 'error' ? null : REVIEW_TEXT.accountChanged[lng]); }
    }
  }
  const openFor = useRef(uid);
  useEffect(() => {
    if (openFor.current === uid) return;
    if (openFor.current) cartPickupRef.current = null; // 회원이었던 사람의 픽업 안내는 늦게 온 확정에도 붙이지 않는다
    openFor.current = uid;
    dropOrder();
  }, [uid]);
  /** 청구하지 않은 까닭을 손님 말로. 모르는 코드는 undefined. */
  const refusedText = (code?: string) => (code === 'DATE_UNAVAILABLE' ? dayClosedCopy(language) : code === 'LINE_ALREADY_PAID' ? REVIEW_TEXT.linePaid[lng]
    : code === 'LINE_IN_PAYMENT' ? REVIEW_TEXT.lineBusy[lng] : code === 'SLOT_FULL' ? (SLOT_REJECT_LABELS[lng] || SLOT_REJECT_LABELS.en).SLOT_FULL : undefined);
  // 주문한 줄이 그 사이 장바구니에서 빠졌거나 바뀌었으면(다른 탭이나 기기에서 고치고 거기서 결제했을 수 있다) 옛 주문을 청구하지 않는다.
  const inCartNow = useRef(cartItems);
  useEffect(() => { inCartNow.current = cartItems; }, [cartItems]);
  const cartMoved = () => {
    const now = new Set(inCartNow.current.map(cartLineKey));
    const gone = (orderLines.current?.lines || []).filter((key) => !now.has(key));
    if (!gone.length) return false;
    dropOrder(); setError(REVIEW_TEXT[gone.some((key) => readCartPaid().includes(key)) ? 'linePaid' : 'cartChanged'][lng]); setStatus('idle');
    return true;
  };
  const accountMoved = (by: string) => {
    if ((auth.currentUser?.uid || '') === by) return false;
    dropOrder(); setSubmittedItems(null); setError(REVIEW_TEXT.accountChanged[lng]); setStatus('idle');
    return true;
  };
  async function applyOutcome(outcome: CaptureOutcome, orderId: string, fresh: boolean, asGuest: boolean) {
    // C-1: a restored single order (another tab / create-409) is not this cart: never clear the cart for it.
    const held = pendingRef.current || recovery;
    const foreign = !fresh && !!held && held.orderID === orderId && isForeignPointer(held, 'cart');
    const emptied = !!held && held.orderID === orderId && held.emptied === true;
    // 낸 줄만 뺀다: 서버가 알려 준 줄, 아니면 이 화면이나 기록이 아는 줄. 결제하는 사이 새로 담은 것은 같은 상품이어도 표가 달라 남는다.
    //   아무도 모르면(이 고침 전의 주문) 예전처럼 다 비운다 — 그 주문의 줄은 서버도 몰라서, 남아 있으면 두 번 낼 수 있다.
    const told = outcome.kind === 'final' && Array.isArray(outcome.data.lines) && outcome.data.lines.length ? outcome.data.lines as string[] : undefined;
    const paidLines = told || (orderLines.current?.orderID === orderId ? orderLines.current.lines : held?.orderID === orderId ? held.lines : undefined);
    const empty = async (settled?: string) => {
      markCartPaid(paidLines || [], settled);
      if (!paidLines && !emptied) await clear();
    };
    if (outcome.kind === 'final' && foreign && held) {
      if (!foreignPointerStays(held)) clearRecovery(orderId);
      setNotice(rc.otherOrder); setStatus('idle'); return;
    }
    // 이미 확정으로 끝난 주문인데 다른 탭이 먼저 물어본 "처리 중"이 늦게 왔다 — 믿으면 끝난 주문이 되살아나 새로 담은 것까지 막는다.
    if (!foreign && isCartOrderSettled(orderId) && (outcome.kind === 'pending' || outcome.kind === 'auth_required' || outcome.kind === 'error')) {
      clearRecovery(orderId); setStatus('success'); return;
    }
    if (outcome.kind === 'final') {
      // 표시 전용 — 서버 확정 응답(captureCartOrder data.payerEmail)의 결제자 이메일.
      //   Only guests see it. An answer a member asked for can arrive after the sign-out: that address is not shown.
      setPayerEmail(asGuest && typeof outcome.data.payerEmail === 'string' && outcome.data.payerEmail ? outcome.data.payerEmail : null);
      setConfirmedRides(cartPickupsForOrder(cartPickupRef.current, orderId));
      setConfirmedOrder(orderId);
      clearRecovery(orderId); setStatus('success'); await empty(orderId); return;
    }
    if (outcome.kind === 'review') { remember({ orderID: orderId, flow: 'cart', paymentStatus: outcome.captured ? 'CAPTURED' : 'NOT_CAPTURED', review: true, ...(foreign ? {} : { emptied: true }) }); setStatus('review'); if (!foreign) await empty(); return; }
    if (outcome.kind === 'pending') { remember({ orderID: orderId, flow: 'cart', paymentStatus: outcome.status, review: false, moneyMoved: outcome.moneyMoved }); setStatus('idle'); return; }
    if (outcome.kind === 'auth_required') {
      // 403 precedes the provider call (no charge). A fresh order never locks the flow (2026-10-10 R2).
      if (fresh) { clearRecovery(orderId); setError(rc.authRequired); setStatus('error'); return; }
      remember({ orderID: orderId, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, authRequired: true }); setStatus('idle'); return;
    }
    if (outcome.kind === 'not_captured') { clearRecovery(orderId); if (outcome.paidLines) markCartPaid(outcome.paidLines); setError(refusedText(outcome.code) || outcome.message); setStatus('error'); return; }
    // Server-proven full refund: terminal, not a booking — the cart is kept, no success state.
    if (outcome.kind === 'refunded') { clearRecovery(orderId); setError(closedCopy(outcome, language)); setStatus('error'); return; }
    // Generic error: keep the pointer unless the server gives durable evidence of no capture.
    setError(outcome.message); setStatus('error');
    if (fresh) {
      const evidenceForGuest = !auth.currentUser;
      const evidence = await reconcilePayment('cart', orderId);
      if (evidence.kind === 'not_captured') { clearRecovery(orderId); return; }
      if (evidence.kind === 'final' || evidence.kind === 'review' || evidence.kind === 'refunded') { await applyOutcome(evidence, orderId, false, evidenceForGuest); return; }
    }
    remember({ orderID: orderId, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false });
  }
  async function checkSameOrder() {
    if (!recovery || reconciling) return;
    setNotice(null);
    setReconciling(true);
    const asGuest = !auth.currentUser;
    // 2026-12-22 Astra final review #1: the check panel's order came back from a record — it is looked up only, never charged again.
    try { await applyOutcome(await reconcilePayment(recovery.flow, recovery.orderID, true), recovery.orderID, false, asGuest); } finally { setReconciling(false); }
  }

  // 1) 주문 생성 — 결제 직전 backend SSOT 재계산 (client priceKRW 무시).
  async function createOrder() {
    if (orderRequestInFlight.current || recovery) return;
    const at = Date.now();
    if (lookupExpiry <= at) { setNow(at); setError(REVIEW_TEXT.lookupExpired[lng]); return; } // 방금 지났다(잠들었다 깬 폰) — 비운 것을 보여 주고 다시 누르게 한다
    if (cartItems.some((i) => cartTerminalToPick(i, at) && !terminals[terminalKey(i)])) return;
    orderLookupExpiry.current = lookupExpiry;
    orderRequestInFlight.current = true;
    dropOrder(); // while the new order is being made, no earlier window may take money
    setSubmittedItems(items);
    setSubmittedBy(uid);
    setStatus('creating'); setError(null); setNotice(null);
    try {
      if (accountMoved(uid)) return; // 다른 탭에서 계정이 바뀐 것을 이 화면이 아직 못 그렸다
      const res = await authFetch('/api/createCartOrder', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: items.map((i) => ({ ...i, key: cartLineKey(i), booking: { ...i.booking, flightLookup: undefined } })), shownLineUSD: priced(items).map(cartDisplayUsd), browserKey: cartBrowserKey(), userEmail: user?.email || '', language: lng }),
      });
      const json = await res.json();
      if (accountMoved(uid)) return; // 만드는 사이 바뀌었다: 이 주문은 결제 창을 열지 않는다
      if (json.code === 'PAYMENT_RECOVERY_PENDING' && typeof json.orderID === 'string') {
        remember({ orderID: json.orderID, flow: json.flow === 'single' ? 'single' : 'cart', paymentStatus: json.paymentStatus === 'CAPTURED' ? 'CAPTURED' : 'CAPTURE_UNKNOWN', review: json.bookingStatus === 'PAYMENT_REVIEW', ...(typeof json.productType === 'string' ? { productType: json.productType } : {}), ...(Array.isArray(json.lines) && json.lines.length ? { lines: json.lines } : {}) });
        setStatus('idle');
      } else if (json.ok && json.data && json.data.orderID) {
        if (closed.current) return; // 주문을 만드는 동안 장바구니를 닫았다
        setOrderID(json.data.orderID);
        orderLines.current = { orderID: json.data.orderID, lines: items.map(cartLineKey), by: uid };
        openOrderRef.current = json.data.orderID;
        rendered.current = false; // a refused payment removed the old buttons with the check panel — this order needs its own
        cartPickupRef.current = snapshotCartPickups(json.data.orderID, items, language);
        setTotal({ usd: json.data.usdAmount, krw: json.data.totalKRW });
        setStatus('ready');
        loadSdk();
      } else if (json.code === 'PRICE_CHANGED' && Array.isArray(json.lineUSD)) {
        // 돈은 아직 안 움직였다(주문 미생성). 새 값을 화면에 놓고, 손님이 다시 눌러야 그 값으로 진행한다.
        setNewPrices(Object.fromEntries(items.map((i, n) => [i.id, Number(json.lineUSD[n])])));
        setError(REVIEW_TEXT.priceChanged[lng]);
        setStatus('error');
      } else if (json.code === 'SLOT_FULL' || json.code === 'DATE_UNAVAILABLE' || json.code === 'DATE_CLOSED' || json.code === 'SEASON_ENDED' || json.code === 'BOOKING_CLOSED' || json.code === 'TOUR_DATE_CHECK_UNAVAILABLE' || sharedTourRejectText(json.code, lng)) {
        // 🔴 슬롯 정원 거절 — 서버 문구는 진단용 영어("Slot full: requested=3, …")라 그대로 보이면 안 된다.
        //   돈은 아직 안 움직였다(주문 미생성). 장바구니는 여러 항목이라 **어느 항목이** 막혔는지가 핵심 —
        //   서버가 준 itemIndex 로 그 항목 이름을 앞에 붙인다(PayPalBookingButton 과 같은 라벨 재사용).
        const sl = SLOT_REJECT_LABELS[lng] || SLOT_REJECT_LABELS.en;
        const msg = sl[json.code as keyof typeof sl] || sharedTourRejectText(json.code, lng);
        const blocked = typeof json.itemIndex === 'number' ? items[json.itemIndex] : undefined;
        setError(blocked ? `${bookingRoute(blocked.displayName, language)} — ${msg}` : msg);
        setStatus('error');
      } else if (json.code === 'LINE_ALREADY_PAID' || json.code === 'LINE_IN_PAYMENT') {
        // 돈은 움직이지 않았다(주문 미생성). 이미 낸 줄은 장바구니에서 빠지고, 내는 중인 줄은 그대로 둔다.
        if (Array.isArray(json.paidLines)) markCartPaid(json.paidLines);
        setError(refusedText(json.code) || null);
        setStatus('error');
      } else if (json.code === OVER_CAPACITY_CODE) {
        const over = typeof json.itemIndex === 'number' ? items[json.itemIndex] : undefined;
        const msg = overCapacityText(lng);
        setError(over ? `${bookingRoute(over.displayName, language)} — ${msg}` : msg);
        setStatus('error');
      } else {
        setError(json.error || 'Cart order failed');
        setStatus('error');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'error');
      setStatus('error');
    } finally {
      orderRequestInFlight.current = false;
    }
  }

  // 2) PayPal SDK 로드 (전역 #paypal-sdk 재사용 간소 로더).
  function loadSdk() {
    // sandbox/live — PayPalBookingButton 과 동일 토글. preview(sandbox)에서 cart 결제가 live SDK 로
    // 떠서 "Things don't appear to be working" 나던 버그 fix (2026-06-11). 단건 결제가 다른 모드로
    // 먼저 로드했으면 제거 후 올바른 모드로 재로드(전역 #paypal-sdk 공유).
    const sandboxMode = import.meta.env.VITE_PAYPAL_ENV === 'sandbox';
    const clientId = sandboxMode ? import.meta.env.VITE_PAYPAL_SANDBOX_CLIENT_ID : import.meta.env.VITE_PAYPAL_CLIENT_ID;
    const expectedMode = sandboxMode ? 'sandbox' : 'live';
    if (!clientId) { setError('PayPal client ID not configured'); setStatus('error'); return; }
    const existing = document.getElementById('paypal-sdk') as HTMLScriptElement | null;
    if (existing && existing.dataset.mode !== expectedMode) {
      existing.remove();
      (window as unknown as { paypal?: unknown }).paypal = undefined;
    } else if (getPaypal()) {
      setPaypalReady(true); return;
    } else if (existing) {
      existing.addEventListener('load', () => { if (getPaypal()) setPaypalReady(true); });
      return;
    }
    const s = document.createElement('script');
    s.id = 'paypal-sdk'; s.async = true; s.dataset.mode = expectedMode;
    s.src = `https://www.paypal.com/sdk/js?client-id=${clientId}&currency=USD&intent=capture&components=buttons`;
    s.onload = () => {
      if (getPaypal()) setPaypalReady(true);
      else { setError('PayPal blocked (ad blocker?). Disable shields and retry.'); setStatus('error'); }
    };
    s.onerror = () => { setError('Failed to load PayPal SDK'); setStatus('error'); };
    document.body.appendChild(s);
  }

  // 3) PayPal Buttons 렌더 (orderID + SDK ready).
  useEffect(() => {
    const pp = getPaypal();
    if (!orderID || !paypalReady || rendered.current || !pp) return;
    rendered.current = true;
    let windowOpen = false;
    let cancelled = false; // this window was closed by the guest — an error it still fires afterwards says nothing new
    pp.Buttons({
      // 주문을 만든 뒤 PayPal 을 누르기까지 기한이 지났으면 창을 열지 않고 검수로 돌아간다. 이 주문은 아직 청구 전이고, 다시는 청구하지 않는다.
      //   창이 열려 있거나, 이미 승인해 처리 중이거나, 결과를 모르는 결제는 건드리지 않는다.
      onClick: (_data: unknown, actions?: { reject: () => unknown }) => {
        if (orderLookupExpiry.current > Date.now() || windowOpen || captureInFlight.current || pendingRef.current || openOrderRef.current !== orderID) return undefined;
        dropOrder();
        setNow(Date.now());
        setError(REVIEW_TEXT.lookupExpired[lng]);
        setStatus('idle');
        return actions?.reject();
      },
      createOrder: () => { cancelled = false; windowOpen = true; return orderID; },
      onApprove: async (data: { orderID: string }) => {
        if (captureInFlight.current || openOrderRef.current !== data.orderID) return;
        if (accountMoved(orderLines.current?.by || '') || cartMoved()) return; // 승인하는 사이 바뀌었다 — 청구하지 않는다
        captureInFlight.current = true;
        setCapturing(true);
        remember({ orderID: data.orderID, flow: 'cart', paymentStatus: 'CAPTURE_UNKNOWN', review: false, ...(orderLines.current?.orderID === data.orderID ? { lines: orderLines.current.lines } : {}) }, { start: true });
        setStatus('processing');
        try {
          const asGuest = !auth.currentUser;
          const res = await authFetch('/api/captureCartOrder', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderID: data.orderID, userEmail: user?.email || '' }),
          });
          // 🔴 review / recovery-pending are neither success nor failure (double-charge guard); only a durable
          //   finalized answer for this orderID clears the pointer and the cart. Exceptions stay pending.
          await applyOutcome(classifyCaptureResponse(await res.json(), data.orderID), data.orderID, true, asGuest);
        } catch {
          await applyOutcome({ kind: 'pending', status: 'CAPTURE_UNKNOWN' }, data.orderID, true, false);
        } finally {
          captureInFlight.current = false;
          setCapturing(false);
        }
      },
      // A late cancel/error of an older window must not touch the newer order. Unlike the single button, a cancel keeps the same
      //   buttons on screen for the same order, also when the closed window fired onError as well (paypal-js issue 613) — so neither
      //   ends the order here; only asking for a new one does.
      onCancel: () => { windowOpen = false; if (openOrderRef.current !== orderID) return; cancelled = true; setError(null); setStatus('ready'); rendered.current = false; },
      onError: (err: unknown) => { windowOpen = false; if (cancelled || openOrderRef.current !== orderID) return; setError(err instanceof Error ? err.message : String(err)); setStatus('error'); rendered.current = false; },
      style: { layout: 'vertical', color: 'blue', shape: 'rect', label: 'pay' },
    }).render('#cart-paypal-btn');
  }, [orderID, paypalReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🔴 결제 접수 · 예약 확인 중 — "확정" 표현 금지 + 재결제 만류(이중청구 방지).
  if (status === 'review') {
    return (
      <div className="cocotrip-mobile-cart-checkout p-6 text-center">
        <div className="text-4xl mb-3 customer-checkout-review-icon" aria-hidden="true">🕒</div>
        <p className="text-white font-semibold mb-1 customer-checkout-state-title">{c.checkoutReview || 'Payment received'}</p>
        <p className="text-white/55 text-sm mb-3">
          {c.checkoutReviewSub || 'Your booking is pending verification. We will contact you by email once confirmed.'}
        </p>
        <p className="text-amber-300 text-xs mb-5 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
          {c.checkoutReviewWarn || 'Please do not pay again — it may result in a duplicate charge.'}
        </p>
        <button onClick={onClose} className="px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-[#7C5CFC] text-white">
          {c.close || 'Done'}
        </button>
      </div>
    );
  }

  // 'review' already returned above, so only 'success' needs excluding here.
  if (recovery && status !== 'success') {
    return (
      <div className="cocotrip-mobile-cart-checkout p-6 text-center customer-checkout-recovery">
        <div className="text-4xl mb-3" aria-hidden="true">🕒</div>
        <p className="text-white font-semibold mb-1 customer-checkout-state-title">{recoveryHeadline(recovery, language)}</p>
        {capturing && (
          <p role="status" className="text-xs text-amber-200 mb-2 text-balance">
            <span aria-hidden="true" className="inline-block align-middle mr-1.5 w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin motion-reduce:animate-none" />
            {rc.waiting}
          </p>
        )}
        <p className="text-white/55 text-sm mb-2">{rc.detail}</p>
        <p className="text-amber-300 text-xs mb-3 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">{rc.warn}</p>
        <p className="text-xs text-white/60 mb-4">{rc.order}: <span className="font-mono text-white/90">{shownOrderID(recovery)}</span></p>
        {notice && <p role="status" className="text-amber-200 text-xs mb-3">{notice}</p>}
        {error && <p className="text-red-400/80 text-xs mb-3">{error}</p>}
        <button onClick={checkSameOrder} disabled={reconciling || recovery.authRequired === true}
          className="px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-[#7C5CFC] text-white disabled:opacity-50">
          {reconciling ? rc.checking : rc.check}
        </button>
      </div>
    );
  }

  if (status === 'success') {
    return (
      <div className="cocotrip-mobile-cart-checkout p-6 text-center">
        <div className="text-4xl mb-3 customer-checkout-success-icon">✅</div>
        <p className="text-white font-semibold mb-1 customer-checkout-state-title">{c.checkoutDone || 'Booking confirmed!'}</p>
        {user && (
          <p className="text-white/55 text-sm mb-5">{c.checkoutDoneSub || 'Confirmation emails are on the way.'}</p>
        )}
        <CartConfirmedPickups rides={confirmedRides} lang={language} />
        {/* 확정된 주문이 이 화면에서 낸 그 장바구니이고, 계정이 그대로일 때만(PayPalBookingButton 완료 화면과 같은 규칙). */}
        <div className="mb-5 empty:hidden">
          <CharterPlanPerkDone productTypes={submittedItems && confirmedOrder && confirmedOrder === orderID ? submittedItems.map((item) => item.booking.productType) : []} language={language} guest={!user} onNavigate={onClose} />
        </div>
        {/* 비회원 장바구니는 로그인 없이 확인 메일로 예약 내역을 본다. */}
        {!user && (
          <div className="mb-5 text-left">
            <GuestSignupNudge
              bookingKind="cart"
              language={language as Language}
              email={payerEmail}
              onGoogleLogin={handleGuestSignup}
              authLoading={signupLoading}
              authError={signupError}
            />
          </div>
        )}
        <button onClick={onClose} className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#7C5CFC] text-white">
          {c.close || 'Done'}
        </button>
      </div>
    );
  }

  // The payable order is fixed at submission even if another tab edits the guest cart.
  const reviewItems = priced(submittedItems && (status === 'creating' || status === 'ready' || status === 'processing') ? submittedItems : items);
  const terminalNeeded = cartItems.some((i) => cartTerminalToPick(i, now) && !terminals[terminalKey(i)]);
  const displaySumUSD = cartDisplayTotalUsd(reviewItems);

  const expiredLookup = (id: string) => {
    const original = cartItems.find((i) => i.id === id);
    if (!original || !cartLookupExpired(original, now)) return null;
    const pick = cartTerminalToPick(original, now);
    return (
      <div role="status" data-testid="cart-lookup-expired" className="mt-2 pt-2 border-t border-white/5">
        <p className="text-amber-200 text-xs leading-relaxed">{REVIEW_TEXT.lookupExpired[lng]}{pick && ` ${REVIEW_TEXT.pickTerminal[lng]}`}</p>
        {pick && (
          <div className="mt-2 flex gap-2">
            {(['T1', 'T2'] as const).map((terminal) => {
              const on = terminals[terminalKey(original)] === terminal;
              return (
                <button key={terminal} type="button" aria-pressed={on} onClick={() => setTerminals((prev) => ({ ...prev, [terminalKey(original)]: terminal }))}
                  className={`min-h-[44px] flex-1 rounded-xl border text-sm font-semibold ${on ? 'border-[#7C5CFC] bg-[#7C5CFC] text-white' : 'border-white/12 bg-white/[0.05] text-white/85'}`}>{terminal}</button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="cocotrip-mobile-cart-checkout p-5 customer-checkout-default">
      {/* 검수 헤더 */}
      <div className="mb-3">
        <p className="text-white font-semibold text-sm customer-checkout-title">{REVIEW_TEXT.title[lng]}</p>
        <p className="text-white/50 text-xs mt-0.5">{REVIEW_TEXT.sub[lng]}</p>
        {notice && <p role="status" className="text-amber-200 text-xs mt-2">{notice}</p>}
      </div>

      {/* 항목별 전체 내역 (검수) */}
      <div className="space-y-2.5 mb-4">
        {reviewItems.map((item) => (
          <div key={item.id} className="bg-white/[0.04] rounded-xl p-3 border border-white/5 customer-checkout-item">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-white text-sm font-medium break-words">{bookingRoute(item.displayName, language)}</p>
              {cartDisplayUsd(item) !== null ? <span className="text-[#C4956A] text-sm font-semibold shrink-0">${cartDisplayUsd(item)}</span> : null}
            </div>
            <div className="mt-2 space-y-1.5">
              {formatBookingDetails(item.booking, language, item.displayName).map((row, i) => (
                row.full ? (
                  // 긴 메모/요청사항 — 우측 좁은 칸 X, 전체폭 stacked + " | " 줄바꿈으로 가독성.
                  <div key={i} className="text-xs pt-1 border-t border-white/5 customer-checkout-row">
                    <span className="text-white/60 block mb-1">{row.label}</span>
                    <ol className="text-white/90 leading-relaxed space-y-0.5">
                      {row.value.split(' | ').map((part, j) => (
                        <li key={j} className="flex gap-1.5">
                          <span className="text-white/45 shrink-0 tabular-nums">{j + 1}.</span>
                          <span className="break-words">{part}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : (
                  <div key={i} className="flex justify-between gap-3 text-xs customer-checkout-row">
                    <span className="text-white/60 shrink-0">{row.label}</span>
                    <span className="text-white/90 text-right break-words font-medium">{row.value}</span>
                  </div>
                )
              ))}
            </div>
            {(status === 'idle' || status === 'error') && expiredLookup(item.id)}
          </div>
        ))}
      </div>

      {/* 합계 (확정 전엔 표시가 합, 주문 생성 후엔 backend SSOT) */}
      <div className="mb-4 flex items-baseline justify-between border-t border-white/10 pt-3">
        <span className="text-white/70 text-sm">{c.total || 'Total'}</span>
        <span className="text-white font-bold text-lg">
          {total && (status === 'ready' || status === 'processing') ? (
            <>${total.usd}<span className="text-white/55 text-xs"> ({total.krw.toLocaleString('ko-KR')}원)</span></>
          ) : displaySumUSD !== null ? (
            <>${displaySumUSD.toFixed(2)}</>
          ) : (
            <span className="text-white/55 text-sm font-normal">{REVIEW_TEXT.totalPending[lng]}</span>
          )}
        </span>
      </div>

      {(status === 'idle' || status === 'error') && (
        <>
          <button onClick={createOrder} disabled={items.length === 0 || terminalNeeded}
            className="w-full py-3 rounded-xl text-sm font-bold text-white bg-[#7C5CFC] hover:bg-[#6a4ce0] transition-colors disabled:opacity-50">
            {REVIEW_TEXT.confirm[lng]}
          </button>
          {terminalNeeded && <p className="text-amber-200 text-xs text-center mt-2">{REVIEW_TEXT.needTerminal[lng]}</p>}
          {onBack && (
            <button onClick={onBack} className="w-full mt-2 text-xs text-white/50 hover:text-white/80 py-1.5 customer-checkout-back">
              {REVIEW_TEXT.back[lng]}
            </button>
          )}
        </>
      )}
      {status === 'creating' && (
        <div className="flex items-center justify-center py-6 text-white/55 text-sm gap-2">
          <div className="w-4 h-4 border-2 border-[#7C5CFC] border-t-transparent animate-spin rounded-full" />
          {c.preparing || 'Preparing order...'}
        </div>
      )}
      {/* PayPal Buttons 마운트 지점 */}
      <div key={orderID} id="cart-paypal-btn" className={status === 'ready' ? 'mt-2' : 'hidden'} />
      {status === 'ready' && !paypalReady && (
        <p className="text-white/45 text-xs text-center mt-2">{c.loadingPay || 'Loading payment...'}</p>
      )}
      {status === 'processing' && (
        <div className="flex items-center justify-center py-6 text-white/55 text-sm gap-2">
          <div className="w-4 h-4 border-2 border-[#7C5CFC] border-t-transparent animate-spin rounded-full" />
          {c.processing || 'Confirming payment...'}
        </div>
      )}
      {error && (
        <p className="text-red-400/80 text-xs text-center mt-3">{error}</p>
      )}
    </div>
  );
}
