/**
 * paymentRecovery — client pointer for an in-flight / unresolved PayPal capture.
 *
 * The server record (used_paypal_orders + HttpOnly checkout cookie) is the authority; this pointer only
 * keeps the UI on the same order across remounts, reloads and tabs. It is written BEFORE capture and
 * cleared only on confirmed durable success, provider-proven nonpayment or a server-proven full refund of the
 * same order. It never stores contact data.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/authFetch';

export type PaymentFlow = 'single' | 'cart';
export type PaymentStatus = 'CAPTURE_UNKNOWN' | 'CAPTURED' | 'NOT_CAPTURED';
export type PaymentRecovery = {
  orderID: string;
  flow: PaymentFlow;
  paymentStatus: PaymentStatus;
  review: boolean;
  authRequired?: boolean;
  productType?: string;
  updatedAt: number;
  /** When this browser started charging this order (2026-12-22). Kept across later answers for the same order. */
  startedAt?: number;
};
export type CaptureOutcome =
  | { kind: 'final'; data: Record<string, unknown> }
  | { kind: 'pending'; status: PaymentStatus }
  | { kind: 'review'; captured: boolean; captureID: string }
  | { kind: 'not_captured'; message: string; code?: string } // code = why nothing was charged (server preCaptureCode)
  | { kind: 'refunded'; message: string; refundID: string }
  | { kind: 'auth_required' }
  | { kind: 'error'; message: string; code?: string };

export const recoveryKey = (flow: PaymentFlow) => `cocotrip:payment-recovery:${flow}`;
const FLOWS: PaymentFlow[] = ['single', 'cart'];

function parsePointer(raw: string | null): PaymentRecovery | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || typeof value.orderID !== 'string' || !value.orderID) return null;
    const flow: PaymentFlow = value.flow === 'cart' ? 'cart' : 'single';
    return {
      orderID: value.orderID, flow, review: value.review === true, authRequired: value.authRequired === true,
      paymentStatus: value.paymentStatus === 'CAPTURED' ? 'CAPTURED' : value.paymentStatus === 'NOT_CAPTURED' ? 'NOT_CAPTURED' : 'CAPTURE_UNKNOWN',
      productType: typeof value.productType === 'string' ? value.productType : undefined,
      updatedAt: Number(value.updatedAt) || 0,
      ...(Number(value.startedAt) > 0 ? { startedAt: Number(value.startedAt) } : {}),
    };
  } catch {
    return null; // unreadable pointer: the server cookie record still blocks new orders
  }
}

/*
 * 2026-12-22 (KNOWN-RISKS §14 way 2): when the browser cannot store the pointer (storage full or blocked), the page keeps it
 *   in memory, so closing and reopening the booking window on this page still shows the check panel. A reload loses it; then
 *   the server cookie blocks (unresolved) or asks (already paid).
 */
const memoryPointers: Record<PaymentFlow, PaymentRecovery | null> = { single: null, cart: null };

export function readPaymentRecovery(flow: PaymentFlow): PaymentRecovery | null {
  try { return parsePointer(localStorage.getItem(recoveryKey(flow))) || memoryPointers[flow]; } catch { return memoryPointers[flow]; }
}

export function writePaymentRecovery(value: PaymentRecovery): boolean {
  try { localStorage.setItem(recoveryKey(value.flow), JSON.stringify(value)); memoryPointers[value.flow] = null; return true; }
  catch { memoryPointers[value.flow] = value; return false; }
}

export function removePaymentRecovery(flow: PaymentFlow, orderID: string): void {
  const memory = memoryPointers[flow];
  if (memory && memory.orderID === orderID) memoryPointers[flow] = null;
  try {
    const stored = parsePointer(localStorage.getItem(recoveryKey(flow)));
    if (stored && stored.orderID === orderID) localStorage.removeItem(recoveryKey(flow));
  } catch { /* stale pointer is safe to reconcile again */ }
}

/** The 10-minute wait before a guest who cannot prove the order may start a new booking (2026-12-22). */
export const NEW_BOOKING_AFTER_MS = 10 * 60 * 1000;

/**
 * May the "no payment in my PayPal history — book again" button show? All four: the check was refused (403), the order is not
 *   known as paid or under review, no charge is running on this screen, and 10 minutes passed since the charge started.
 */
export function canOfferNewBooking(pointer: PaymentRecovery | null, charging: boolean, now = Date.now()): boolean {
  if (!pointer || pointer.authRequired !== true || pointer.review || pointer.paymentStatus === 'CAPTURED' || charging) return false;
  // Never for the AI planner or a cart order: their pointer is their only hold — dropping it shows the pay button again (foreignPointerStays).
  if (pointer.flow === 'cart' || isAiPlannerType(pointer.productType)) return false;
  // A pointer saved before 2026-12-22 has no start time: not offered until a check of the same order stamps one (then 10 minutes).
  return !!pointer.startedAt && now - pointer.startedAt >= NEW_BOOKING_AFTER_MS;
}

type RememberValue = Omit<PaymentRecovery, 'updatedAt' | 'startedAt'> & { updatedAt?: number };

/**
 * 2026-12-22 the rules for writing the pointer (KNOWN-RISKS §14 way 4), given the pointer as it stands right now:
 *   1. Only the start of a charge may replace ANOTHER order's pointer. Every other answer writes into an empty place or onto
 *      the same order — a late answer of an old order never overwrites a newer one.
 *   2. "Unknown" never lowers the same order's "paid" or "under review".
 *   3. A refused check (403) only adds the refusal mark; the start time stays (the 10-minute wait counts from it).
 * Returns the pointer to keep, or null = write nothing.
 */
export function nextPointer(held: PaymentRecovery | null, value: RememberValue, start: boolean, now = Date.now()): PaymentRecovery | null {
  const same = !!held && held.orderID === value.orderID;
  if (held && !same && !start) return null;
  const base: PaymentRecovery = { ...value, updatedAt: now, startedAt: same && held.startedAt ? held.startedAt : now };
  if (start) delete base.authRequired;
  if (!same || !held) return base;
  // 2026-12-09 C-1: the same order seen again keeps the flow and product of the screen that started it.
  const next: PaymentRecovery = { ...base, flow: held.flow, productType: held.productType || value.productType };
  if (value.paymentStatus === 'CAPTURE_UNKNOWN' && !value.review) {
    if (held.paymentStatus === 'CAPTURED') next.paymentStatus = 'CAPTURED';
    if (held.review) { next.review = true; next.paymentStatus = held.paymentStatus; }
  }
  if (value.authRequired === true) next.authRequired = true;
  return next;
}

export function isFinalPayment(json: Record<string, unknown>, orderID: string): boolean {
  const data = json.data as { orderID?: unknown } | undefined;
  return json.ok === true && json.finalized !== false && json.bookingStatus !== 'PAYMENT_REVIEW' && !!data && data.orderID === orderID;
}

/**
 * Classifies a capture / same-order reconcile response. Order matters: explicit server nonpayment
 * (`PAYMENT_NOT_CAPTURED`, which also carries finalized:false) is checked BEFORE the generic pending
 * shape. A generic error never clears an unresolved order — only this explicit evidence or durable success.
 */
export function classifyCaptureResponse(json: Record<string, unknown> | null, orderID: string): CaptureOutcome {
  if (!json || typeof json !== 'object') return { kind: 'pending', status: 'CAPTURE_UNKNOWN' };
  if (isFinalPayment(json, orderID)) return { kind: 'final', data: (json.data as Record<string, unknown>) || {} };
  if (json.code === 'PAYMENT_NOT_CAPTURED' && json.paymentStatus === 'NOT_CAPTURED' && json.orderID === orderID) {
    return { kind: 'not_captured', message: typeof json.error === 'string' ? json.error : 'Payment was not completed.', ...(typeof json.preCaptureCode === 'string' ? { code: json.preCaptureCode } : {}) };
  }
  // Server-proven full refund of THIS order (terminal, never a booking success). Any missing field — e.g. a
  // legacy promo 409 or a refund still pending — falls through and keeps the pointer.
  if (json.code === 'PROMO_LIMIT_EXCEEDED' && json.ok === false && json.finalized === true && json.paymentStatus === 'REFUNDED'
    && json.orderID === orderID && typeof json.refundID === 'string' && json.refundID.trim() !== '') {
    return { kind: 'refunded', message: typeof json.error === 'string' ? json.error : 'Your payment has been refunded.', refundID: json.refundID };
  }
  if (json.bookingStatus === 'PAYMENT_REVIEW') {
    return { kind: 'review', captured: json.paymentCaptured !== false, captureID: typeof json.captureID === 'string' ? json.captureID : '' };
  }
  if (json.code === 'PAYMENT_RECOVERY_PENDING' || json.finalized === false) {
    return { kind: 'pending', status: json.paymentStatus === 'CAPTURED' ? 'CAPTURED' : 'CAPTURE_UNKNOWN' };
  }
  if (json.code === 'RECOVERY_AUTH_REQUIRED') return { kind: 'auth_required' };
  return { kind: 'error', message: typeof json.error === 'string' ? json.error : 'Payment failed', ...(typeof json.code === 'string' ? { code: json.code } : {}) };
}

/** Same-order check through the existing capture endpoint: body is {orderID, reconcile:true} only. Network errors stay pending. */
export async function reconcilePayment(flow: PaymentFlow, orderID: string): Promise<CaptureOutcome> {
  try {
    const res = await authFetch(flow === 'cart' ? '/api/captureCartOrder' : '/api/capturePaypalOrder', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderID, reconcile: true }),
    });
    return classifyCaptureResponse(await res.json(), orderID);
  } catch {
    return { kind: 'pending', status: 'CAPTURE_UNKNOWN' };
  }
}

export function usePaymentRecovery(flow: PaymentFlow) {
  const [recovery, setRecovery] = useState<PaymentRecovery | null>(() => readPaymentRecovery(flow));
  const pendingRef = useRef<PaymentRecovery | null>(recovery);
  const remember = useCallback((value: RememberValue, options: { start?: boolean } = {}) => {
    // Read the place right before writing: another tab may have started a newer charge since this screen last looked.
    const ownHeld = pendingRef.current && pendingRef.current.orderID === value.orderID ? pendingRef.current : null;
    const held = readPaymentRecovery(ownHeld ? ownHeld.flow : value.flow) || ownHeld;
    const next = nextPointer(held, value, options.start === true);
    if (!next) {
      // Another order holds the place: show that one (never overwrite it), so the screen is not left without a check panel.
      if (held && (!pendingRef.current || pendingRef.current.orderID !== held.orderID)) { pendingRef.current = held; setRecovery(held); }
      return false;
    }
    pendingRef.current = next;
    setRecovery(next);
    return writePaymentRecovery(next);
  }, []);
  const clearRecovery = useCallback((orderID: string) => {
    const current = pendingRef.current;
    if (current && current.orderID !== orderID) return;
    if (current) removePaymentRecovery(current.flow, orderID);
    pendingRef.current = null;
    setRecovery(null);
  }, []);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key && !FLOWS.some((f) => recoveryKey(f) === event.key)) return;
      const next = parsePointer(event.newValue);
      if (next) { pendingRef.current = next; setRecovery(next); return; }
      // Removal by another tab counts only for the same order (that tab saw a definitive server answer).
      const previous = parsePointer(event.oldValue);
      if (previous && pendingRef.current && pendingRef.current.orderID === previous.orderID) { pendingRef.current = null; setRecovery(null); }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [flow]);
  return { recovery, pendingRef, remember, clearRecovery };
}

const isAiPlannerType = (productType?: string) => !!productType && (productType.startsWith('ai-planner') || productType.startsWith('ai_planner'));

/** 2026-12-09 C-1: a restored order belongs to another screen when its flow differs or (single) its product differs / is unknown. */
export function isForeignPointer(pointer: PaymentRecovery | null, flow: PaymentFlow, productType?: string): boolean {
  if (!pointer) return false;
  if (pointer.flow !== flow) return true;
  return flow === 'single' && pointer.productType !== productType;
}

/**
 * A final order of another screen keeps its pointer when that screen still has work to do with it: AI plan issuance
 * (clearing it would show the planner's pay button again → a second charge) or the cart clear. Other single bookings
 * were completed by the server capture, so their pointer is cleared (keeping it would lock single checkout).
 */
export function foreignPointerStays(pointer: PaymentRecovery): boolean {
  return pointer.flow === 'cart' || isAiPlannerType(pointer.productType);
}

export const PAYMENT_RECOVERY_COPY = {
  ko: { unknown: '결제 결과를 확인 중입니다', captured: '결제는 접수됐으며 예약을 저장하는 중입니다', review: '결제가 접수되어 담당자가 확인 중입니다', authRequired: '이 주문은 결제를 시작한 기기에서만 확인할 수 있습니다. 문의해 주세요.', detail: '같은 주문의 결제·예약 상태를 다시 확인해 주세요. 확인 전에는 새 결제를 만들 수 없습니다.', warn: '다시 결제하지 마세요. 중복 청구될 수 있습니다.', check: '같은 주문 확인', checking: '확인 중…', order: '주문 번호', contact: '문의하기', notCaptured: '결제가 완료되지 않았습니다. 다시 결제할 수 있습니다.', otherOrder: '이 주문은 결제가 확인됐지만 이 화면의 상품이 아닙니다. 그 주문은 다시 결제하지 마시고 예약 내역이나 처음 결제한 화면에서 확인해 주세요.', inputChanged: '예약 내용이 바뀌어 이전 결제 창을 닫았습니다. 아직 청구되지 않았습니다. 바뀐 내용으로 다시 예약해 주세요.', waiting: '보통 10초 안에 끝납니다. 창을 닫지 마세요.', authSignIn: '회원으로 결제하셨다면 그 계정으로 로그인한 뒤 다시 확인해 주세요.', authPaypal: '새로 예약하기 전에 PayPal 앱이나 메일에서 이 결제가 됐는지 먼저 확인해 주세요. 모르겠으면 WhatsApp으로 문의해 주세요.', newBooking: '결제 내역이 없어요. 새로 예약할게요', paidSame: '이 브라우저에서 같은 종류의 상품을 이미 결제했어요. 예약 확인 메일을 확인해 주세요.', paidDate: '이용일', paidRefund: '그 결제는 환불을 확인하고 있어요.', viewBookings: '내 예약 보기', bookAgain: '한 번 더 예약' },
  en: { unknown: 'Checking your payment result', captured: 'Payment received; your booking is being recorded', review: 'Payment received; our team is verifying it', authRequired: 'This order can only be checked from the device that started the payment. Please contact us.', detail: 'Check the payment and booking status of this same order. A new payment cannot start until it is resolved.', warn: 'Do not pay again. It may result in a duplicate charge.', check: 'Check this order', checking: 'Checking…', order: 'Order No.', contact: 'Contact us', notCaptured: 'Payment was not completed. You can pay again.', otherOrder: 'This payment is confirmed, but it is for a different booking than this page. Do not pay for that booking again — check My bookings or the page where you started that payment.', inputChanged: 'Your booking details changed, so the previous payment window was closed. You have not been charged. Please book again with the updated details.', waiting: 'This usually takes less than 10\u00a0seconds. Please keep this window open.', authSignIn: 'If you paid while signed in, sign in to that account and check again.', authPaypal: 'Before booking again, check your PayPal app or e-mail for this payment. If you are not sure, message us on WhatsApp.', newBooking: 'No payment in my PayPal history. Book again', paidSame: 'This browser has already paid for the same kind of booking. Please check your booking confirmation e-mail.', paidDate: 'Service date', paidRefund: 'We are checking the refund for that payment.', viewBookings: 'View my bookings', bookAgain: 'Book one more' },
  ja: { unknown: 'お支払い結果を確認中です', captured: 'お支払いを受け付け、ご予約を記録しています', review: 'お支払いを受け付け、担当者が確認中です', authRequired: 'この注文はお支払いを開始した端末でのみ確認できます。お問い合わせください。', detail: '同じ注文のお支払いと予約状況を再確認してください。解決するまで新しいお支払いは開始できません。', warn: '二重請求を防ぐため、再度お支払いしないでください。', check: '同じ注文を確認', checking: '確認中…', order: '注文番号', contact: 'お問い合わせ', notCaptured: 'お支払いは完了していません。再度お支払いいただけます。', otherOrder: 'このお支払いは確認済みですが、このページとは別のご注文です。そのご注文は再度お支払いせず、予約一覧またはお支払いを始めたページでご確認ください。', inputChanged: 'ご予約内容が変更されたため、前のお支払い画面を閉じました。まだ請求されていません。変更後の内容で再度ご予約ください。', waiting: '通常10秒以内に完了します。この画面を閉じないでください。', authSignIn: '会員としてお支払いの場合は、そのアカウントでログインしてから再度ご確認ください。', authPaypal: '新しくご予約する前に、PayPalアプリまたはメールでこのお支払いをご確認ください。ご不明な場合はWhatsAppでお問い合わせください。', newBooking: 'PayPalに支払い履歴がないので新しく予約する', paidSame: 'このブラウザで同じ種類のご予約をすでにお支払い済みです。予約確認メールをご確認ください。', paidDate: 'ご利用日', paidRefund: 'そのお支払いは返金を確認中です。', viewBookings: '予約を見る', bookAgain: 'もう1件予約する' },
  zh: { unknown: '正在核实付款结果', captured: '已收到付款，正在记录预订', review: '已收到付款，工作人员正在核实', authRequired: '此订单只能在发起付款的设备上核实。请联系我们。', detail: '请再次核实此订单的付款与预订状态。解决前无法开始新的付款。', warn: '请勿重复付款，以免重复扣款。', check: '核实此订单', checking: '正在核实…', order: '订单号', contact: '联系我们', notCaptured: '付款未完成，您可以重新付款。', otherOrder: '此付款已确认，但属于与本页面不同的订单。请勿为该订单重复付款，请在“我的预订”或最初付款的页面查看。', inputChanged: '预订内容已更改，之前的付款窗口已关闭。尚未扣款。请按更改后的内容重新预订。', waiting: '通常10秒内即可完成，请不要关闭此窗口。', authSignIn: '如果您是登录会员后付款的，请登录该账户后再次核实。', authPaypal: '重新预订前，请先在PayPal应用或邮件中确认此笔付款。如不确定，请通过WhatsApp联系我们。', newBooking: 'PayPal中没有付款记录，重新预订', paidSame: '此浏览器已为同类预订付款。请查看预订确认邮件。', paidDate: '使用日期', paidRefund: '我们正在核实该笔付款的退款。', viewBookings: '查看我的预订', bookAgain: '再预订一次' },
};

export function recoveryCopy(language: string) {
  return PAYMENT_RECOVERY_COPY[language === 'ko' || language === 'ja' || language === 'zh' ? language : 'en'];
}

export function recoveryHeadline(recovery: PaymentRecovery, language: string): string {
  const copy = recoveryCopy(language);
  if (recovery.authRequired) return copy.authRequired;
  if (recovery.review) return copy.review;
  return recovery.paymentStatus === 'CAPTURED' ? copy.captured : copy.unknown;
}
