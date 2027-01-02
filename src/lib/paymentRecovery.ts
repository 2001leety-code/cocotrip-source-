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
  /** Cart order: the keys of the lines it was made from (cart-storage cartLineKey, 2027-01-02). While the order is unresolved they stay where they are (cart-member.ts). */
  lines?: string[];
  /** Cart order that this browser did not start: the server named it (another device of this member). Whoever cannot prove it is not held up by it here. */
  elsewhere?: boolean;
};
/** `lines` (cart only) = the cart lines of an order whose money the server says it received. Only these leave the cart. */
export type CaptureOutcome =
  | { kind: 'final'; data: Record<string, unknown>; lines?: string[]; otherMember?: boolean } // otherMember (cart) = another member's order
  | { kind: 'pending'; status: PaymentStatus; answered?: boolean; moneyMoved?: boolean; lines?: string[] } // answered = the server said so (not a lost connection)
  | { kind: 'review'; captured: boolean; lines?: string[] }
  | { kind: 'not_captured'; message: string; code?: string } // code = why nothing was charged (server preCaptureCode)
  | { kind: 'refunded'; message: string; refundID: string; closedAs?: ClosedAs }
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
      ...(Array.isArray(value.lines) && value.lines.every((v: unknown) => typeof v === 'string') ? { lines: value.lines } : {}),
      ...(value.elsewhere === true ? { elsewhere: true } : {}),
    };
  } catch {
    return null; // unreadable pointer: the server cookie record still blocks new orders
  }
}

/*
 * 2026-12-22 (KNOWN-RISKS §14 way 2): when the browser cannot store the pointer (storage full or blocked), the page keeps it
 *   in memory, so closing and reopening the booking window on this page still shows the check panel. A reload loses it; then
 *   the server cookie blocks (unresolved) or asks (already paid).
 * Astra 3rd review #6: one memory place per order, so a second order that cannot be stored never pushes the first one out.
 */
const memoryPointers: Record<PaymentFlow, Map<string, PaymentRecovery>> = { single: new Map(), cart: new Map() };

/*
 * 2026-12-22 Astra re-review #3·#4 — one record per order. Besides the shared place (`recoveryKey(flow)`, kept so older pages
 *   and the screens read it as before) every order is also kept under its own key (`recoveryKey(flow):orderID`). A tab only ever
 *   deletes the copies of ITS order, so two tabs finishing or starting at the same moment cannot delete each other's order.
 *   Which order a screen shows is decided by when the charge STARTED (the newest charge), never by who wrote last: a late answer
 *   of an old order in another tab cannot push a newer charge (also one kept only in this page's memory) out of view.
 */
const orderKey = (flow: PaymentFlow, orderID: string) => `${recoveryKey(flow)}:${orderID}`;
const startOf = (pointer: PaymentRecovery) => pointer.startedAt || pointer.updatedAt || 0;
/** The newer of two pointers: the later charge start; for the same order, the later answer. */
function newerPointer(a: PaymentRecovery | null, b: PaymentRecovery | null): PaymentRecovery | null {
  if (!a) return b;
  if (!b) return a;
  if (a.orderID === b.orderID) return b.updatedAt > a.updatedAt ? b : a;
  return startOf(b) > startOf(a) ? b : a;
}

function storedPointers(flow: PaymentFlow): PaymentRecovery[] {
  const found: PaymentRecovery[] = [];
  const prefix = `${recoveryKey(flow)}:`;
  try {
    const shared = parsePointer(localStorage.getItem(recoveryKey(flow)));
    if (shared && shared.flow === flow) found.push(shared);
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const own = parsePointer(localStorage.getItem(key));
      if (own && own.flow === flow && key === orderKey(flow, own.orderID)) found.push(own);
    }
  } catch { /* storage blocked: page memory below */ }
  return found;
}

export function readPaymentRecovery(flow: PaymentFlow): PaymentRecovery | null {
  let chosen: PaymentRecovery | null = null;
  for (const pointer of storedPointers(flow)) chosen = newerPointer(chosen, pointer);
  // A pointer that failed to store is this page's own write; it shows unless another order's charge started later.
  for (const pointer of memoryPointers[flow].values()) chosen = newerPointer(chosen, pointer);
  return chosen;
}

/*
 * 2026-12-22 Astra 3rd review #6: the order's own key is written FIRST, and the shared place only after it is safe there. An order
 *   that could not get its own key stays in this page's memory and is NOT put in the shared place: another tab finishing its own
 *   order clears the shared place, and would then take this order's last stored copy with it. Memory-only is the known case of a
 *   full storage (way 2 above): the page keeps showing it, and the server cookie still blocks or asks after a reload.
 */
export function writePaymentRecovery(value: PaymentRecovery): boolean {
  const memory = memoryPointers[value.flow];
  try { localStorage.setItem(orderKey(value.flow, value.orderID), JSON.stringify(value)); } catch {
    memory.set(value.orderID, value);
    return false;
  }
  memory.delete(value.orderID);
  try {
    // 2026-12-22 Astra final review #7: an older page kept its order in the shared place only. Before that place takes this order,
    //   the order in it gets its own key; if that copy cannot be made, the shared place keeps it (this order has its own key).
    const shared = parsePointer(localStorage.getItem(recoveryKey(value.flow)));
    if (shared && shared.flow === value.flow && shared.orderID !== value.orderID && localStorage.getItem(orderKey(shared.flow, shared.orderID)) === null) {
      localStorage.setItem(orderKey(shared.flow, shared.orderID), JSON.stringify(shared));
    }
    localStorage.setItem(recoveryKey(value.flow), JSON.stringify(value));
  } catch { /* its own key is enough to find it */ }
  return true;
}

/** 2026-12-22 Astra final review #3: the record of ONE order (its own key, the shared place, page memory), whatever a screen shows. */
export function readOrderRecovery(flow: PaymentFlow, orderID: string): PaymentRecovery | null {
  let found: PaymentRecovery | null = null;
  for (const pointer of storedPointers(flow)) if (pointer.orderID === orderID) found = newerPointer(found, pointer);
  return newerPointer(found, memoryPointers[flow].get(orderID) || null);
}

/** Deletes only this order's copies (its own key, the shared place while it still holds this order, page memory). */
export function removePaymentRecovery(flow: PaymentFlow, orderID: string): void {
  memoryPointers[flow].delete(orderID);
  try { localStorage.removeItem(orderKey(flow, orderID)); } catch { /* stale copy is safe to reconcile again */ }
  try {
    const stored = parsePointer(localStorage.getItem(recoveryKey(flow)));
    if (stored && stored.orderID === orderID) localStorage.removeItem(recoveryKey(flow));
  } catch { /* stale pointer is safe to reconcile again */ }
}

/** Is this a key of the payment record of a flow (the shared place or one order's own key)? */
function flowOfKey(key: string): PaymentFlow | null {
  for (const flow of FLOWS) if (key === recoveryKey(flow) || key.startsWith(`${recoveryKey(flow)}:`)) return flow;
  return null;
}

/*
 * 2026-12-22 Astra #4·#5: the "book again" button on a refused check (403) was removed. A 403 and passing time do not prove that
 *   the order can no longer be charged, so the guest keeps the same-order check, the sign-in hint and the contact link only.
 */

/**
 * 2026-12-22 Astra #3 and re-review #1: the order number shown on the check panel — always only its last 4 characters (enough
 *   to quote to us). A record restored in a shared browser may be another guest's, and nothing on this panel proves whose it is.
 */
export function shownOrderID(pointer: PaymentRecovery): string {
  return maskOrderID(pointer.orderID);
}

/** 2026-12-22 Astra 3rd review #2: the masked form of an order number (result and review screens of an order not started here). */
export function maskOrderID(orderID: string): string {
  return `****${orderID.slice(-4)}`;
}

type RememberValue = Omit<PaymentRecovery, 'updatedAt' | 'startedAt'> & { updatedAt?: number; moneyMoved?: boolean };

/**
 * 2026-12-22 the rules for writing the pointer (KNOWN-RISKS §14 way 4), given the pointer as it stands right now:
 *   1. Only the start of a charge may replace ANOTHER order's pointer. Every other answer writes into an empty place or onto
 *      the same order — a late answer of an old order never overwrites a newer one.
 *   2. "Unknown" never lowers the same order's "paid" or "under review".
 *      Except when the server says PayPal no longer has that money (moneyMoved): "paid" is then not true any more.
 *   3. A refused check (403) only adds the refusal mark; the start time stays (the 10-minute wait counts from it).
 * Returns the pointer to keep, or null = write nothing.
 */
export function nextPointer(held: PaymentRecovery | null, value: RememberValue, start: boolean, now = Date.now(), productFromServer = false): PaymentRecovery | null {
  const same = !!held && held.orderID === value.orderID;
  if (held && !same && !start) return null;
  // 2026-12-22 Astra 3rd review #5: the same order keeps WHEN it started — an old record without a start time counts from its last
  //   answer, never from now (a late answer would otherwise put an old order in front of a newer charge).
  const { moneyMoved, ...kept } = value; // moneyMoved is said once, never stored
  const base: PaymentRecovery = { ...kept, updatedAt: now, startedAt: same && held ? startOf(held) || now : now };
  if (start) delete base.authRequired;
  if (!same || !held) return base;
  // 2026-12-09 C-1: the same order seen again keeps the flow and product of the screen that started it.
  // 2026-12-22 Astra #6: an old pointer without a product stays without one — this screen's product is never written onto it.
  // Astra 3rd review #7: only the server's own answer about this order (productFromServer) may set or correct its product.
  const product = productFromServer && value.productType ? value.productType : held.productType;
  const next: PaymentRecovery = { ...base, flow: held.flow, productType: product };
  if (!product) delete next.productType;
  if (held.lines) next.lines = held.lines;
  if (start || !held.elsewhere) delete next.elsewhere; else next.elsewhere = true;
  if (!value.review && !moneyMoved) {
    if (value.paymentStatus === 'CAPTURE_UNKNOWN' && held.paymentStatus === 'CAPTURED') next.paymentStatus = 'CAPTURED';
    // "Our team is checking it" stays until the order ends (booked, closed): a check that ran at the same time may still say "being recorded".
    if (held.review) { next.review = true; next.paymentStatus = held.paymentStatus; }
  }
  // 2026-12-22 Astra re-review #1: an "unknown" answer (a check that lost its connection, a server error) never lifts a refusal.
  //   Only a server answer that this visitor proved the order (it says so with authRequired: false) or a new charge does.
  const keepRefusal = !start && held.authRequired === true && value.authRequired !== false && value.paymentStatus === 'CAPTURE_UNKNOWN' && !value.review;
  if (value.authRequired === true || keepRefusal) next.authRequired = true;
  else delete next.authRequired;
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
  const lines = Array.isArray(json.lines) && json.lines.length ? { lines: json.lines as string[] } : {};
  if (isFinalPayment(json, orderID)) return { kind: 'final', data: (json.data as Record<string, unknown>) || {}, ...lines, ...(json.otherMember === true ? { otherMember: true } : {}) };
  if (json.code === 'PAYMENT_NOT_CAPTURED' && json.paymentStatus === 'NOT_CAPTURED' && json.orderID === orderID) {
    return { kind: 'not_captured', message: typeof json.error === 'string' ? json.error : 'Payment was not completed.', ...(typeof json.preCaptureCode === 'string' ? { code: json.preCaptureCode } : {}) };
  }
  // Server-proven full refund of THIS order (terminal, never a booking success). Any missing field — e.g. a
  // legacy promo 409 or a refund still pending — falls through and keeps the pointer.
  if (json.code === 'PROMO_LIMIT_EXCEEDED' && json.ok === false && json.finalized === true && json.paymentStatus === 'REFUNDED'
    && json.orderID === orderID && typeof json.refundID === 'string' && json.refundID.trim() !== '') {
    return { kind: 'refunded', message: typeof json.error === 'string' ? json.error : 'Your payment has been refunded.', refundID: json.refundID };
  }
  // 2026-12-22 Astra final review #5: the same proven end of a guest order told to a later visitor, without the refund details.
  if (json.code === 'PROMO_LIMIT_EXCEEDED' && json.ok === false && json.finalized === true && json.closed === true && json.orderID === orderID) {
    return { kind: 'refunded', message: typeof json.error === 'string' ? json.error : 'This order is closed.', refundID: '' };
  }
  // 2026-12-25: this order is over (refunded, or its booking was cancelled). Only 'unpaid' (PayPal refused it) says that no money was
  //   taken: otherwise the guest must ask about the first payment before paying again.
  if (json.code === 'ORDER_CLOSED' && json.ok === false && json.closed === true && json.orderID === orderID) {
    const closedAs = (['refunded', 'refunding', 'cancelled', 'unpaid'] as const).find((as) => as === json.closedAs) || 'closed';
    return { kind: 'refunded', message: typeof json.error === 'string' ? json.error : 'This order is closed.', refundID: '', closedAs };
  }
  if (json.bookingStatus === 'PAYMENT_REVIEW') {
    return { kind: 'review', captured: json.paymentCaptured !== false, ...lines };
  }
  if (json.code === 'PAYMENT_RECOVERY_PENDING' || json.finalized === false) {
    return { kind: 'pending', status: json.paymentStatus === 'CAPTURED' ? 'CAPTURED' : 'CAPTURE_UNKNOWN', answered: true, ...(json.moneyMoved === true ? { moneyMoved: true } : {}), ...lines };
  }
  if (json.code === 'RECOVERY_AUTH_REQUIRED') return { kind: 'auth_required' };
  return { kind: 'error', message: typeof json.error === 'string' ? json.error : 'Payment failed', ...(typeof json.code === 'string' ? { code: json.code } : {}) };
}

/**
 * Same-order check through the existing capture endpoint: body is {orderID, reconcile:true} only. Network errors stay pending.
 * 2026-12-22 Astra final review #1: `lookupOnly` for an order that came back from a browser record — the server then looks it up
 *   and never sends its charge (it may be one the guest already paid again with another order).
 */
export async function reconcilePayment(flow: PaymentFlow, orderID: string, lookupOnly = false): Promise<CaptureOutcome> {
  try {
    const res = await authFetch(flow === 'cart' ? '/api/captureCartOrder' : '/api/capturePaypalOrder', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderID, reconcile: true, ...(lookupOnly ? { lookupOnly: true } : {}) }),
    });
    return classifyCaptureResponse(await res.json(), orderID);
  } catch {
    return { kind: 'pending', status: 'CAPTURE_UNKNOWN' };
  }
}

export function usePaymentRecovery(flow: PaymentFlow) {
  const [recovery, setRecovery] = useState<PaymentRecovery | null>(() => readPaymentRecovery(flow));
  const pendingRef = useRef<PaymentRecovery | null>(recovery);
  const remember = useCallback((value: RememberValue, options: { start?: boolean; productFromServer?: boolean } = {}) => {
    // Read the place right before writing: another tab may have started a newer charge since this screen last looked.
    const ownHeld = pendingRef.current && pendingRef.current.orderID === value.orderID ? pendingRef.current : null;
    const held = readPaymentRecovery(ownHeld ? ownHeld.flow : value.flow) || ownHeld;
    const next = nextPointer(held, value, options.start === true, Date.now(), options.productFromServer === true);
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
    // 2026-12-22 Astra final review #8: a settled order's own copies are deleted even while the screen shows another order; the
    //   screen itself is cleared only when it shows this order.
    const current = pendingRef.current;
    removePaymentRecovery(current && current.orderID === orderID ? current.flow : flow, orderID);
    if (current && current.orderID !== orderID) return;
    pendingRef.current = null;
    setRecovery(null);
  }, [flow]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      const keyFlow = event.key ? flowOfKey(event.key) : null;
      if (event.key && !keyFlow) return;
      const current = pendingRef.current;
      const changed = keyFlow || (current ? current.flow : flow);
      // 2026-12-22 Astra re-review #3: another tab's change is judged by the same rule as a read — the newest charge shows.
      const chosen = readPaymentRecovery(changed);
      if (chosen) {
        if (!current || current.orderID === chosen.orderID || newerPointer(current, chosen) === chosen) { pendingRef.current = chosen; setRecovery(chosen); }
        return;
      }
      // Nothing of this flow is left: removal by another tab counts only for the same order (it saw a definitive server answer).
      const previous = parsePointer(event.oldValue);
      if (previous && current && current.flow === changed && current.orderID === previous.orderID) { pendingRef.current = null; setRecovery(null); }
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
  // 2026-12-22 Astra re-review #6: a record whose product is unknown may be an AI plan still to be issued — it is never deleted
  //   from another screen (the server's answer names the product when it knows it; see applyCaptureOutcome).
  return pointer.flow === 'cart' || !pointer.productType || isAiPlannerType(pointer.productType);
}

/** How an order that had a booking ended. 'closed' = the asker is not known to be its payer, so no word about the refund. */
export type ClosedAs = 'refunded' | 'refunding' | 'cancelled' | 'unpaid' | 'closed';
const CLOSED_COPY: Record<string, Record<ClosedAs, string>> = {
  ko: { refunded: '이 결제는 환불됐고 예약은 없습니다. 새로 예약하실 수 있습니다.', refunding: '이 예약은 취소됐고 환불을 진행하고 있습니다. 환불을 확인한 뒤에 다시 결제해 주세요.', cancelled: '이 예약은 취소됐습니다. 다시 결제하기 전에 결제가 됐는지 저희에게 확인해 주세요.', unpaid: '이 예약은 취소됐고 결제는 이루어지지 않았습니다. 새로 예약하실 수 있습니다.', closed: '이 주문은 끝났습니다. 확인 메일을 보시거나 문의해 주세요.' },
  en: { refunded: 'This payment was refunded and there is no booking. You can make a new booking.', refunding: 'This booking was cancelled and the refund is being processed. Please check your refund before you pay again.', cancelled: 'This booking was cancelled. Please contact us about your payment before you pay again.', unpaid: 'This booking was cancelled and the payment was not completed. You can make a new booking.', closed: 'This order is closed. Please check your confirmation e-mail or contact us.' },
  ja: { refunded: 'このお支払いは返金済みで、ご予約はありません。新しくご予約いただけます。', refunding: 'このご予約はキャンセルされ、返金手続き中です。返金をご確認のうえ、改めてお支払いください。', cancelled: 'このご予約はキャンセルされました。再度お支払いになる前に、お支払いの状況についてお問い合わせください。', unpaid: 'このご予約はキャンセルされ、お支払いは完了していません。新しくご予約いただけます。', closed: 'このご注文は終了しました。確認メールをご覧いただくか、お問い合わせください。' },
  zh: { refunded: '这笔付款已退款，没有预订。您可以重新预订。', refunding: '此预订已取消，正在办理退款。请确认退款后再重新付款。', cancelled: '此预订已取消。再次付款前，请先联系我们确认付款情况。', unpaid: '此预订已取消，付款未完成。您可以重新预订。', closed: '此订单已结束。请查看确认邮件或联系我们。' },
};
export function closedCopy(outcome: { message: string; closedAs?: ClosedAs }, language: string): string {
  return outcome.closedAs ? (CLOSED_COPY[language] || CLOSED_COPY.en)[outcome.closedAs] : outcome.message;
}

export const PAYMENT_RECOVERY_COPY = {
  ko: { unknown: '결제 결과를 확인 중입니다', captured: '결제는 접수됐으며 예약을 저장하는 중입니다', review: '결제가 접수되어 담당자가 확인 중입니다', authRequired: '이 주문은 결제를 시작한 기기에서만 확인할 수 있습니다. 문의해 주세요.', detail: '같은 주문의 결제·예약 상태를 다시 확인해 주세요. 확인 전에는 새 결제를 만들 수 없습니다.', warn: '다시 결제하지 마세요. 중복 청구될 수 있습니다.', check: '같은 주문 확인', checking: '확인 중…', order: '주문 번호', contact: '문의하기', notCaptured: '결제가 완료되지 않았습니다. 다시 결제할 수 있습니다.', otherOrder: '이 주문은 결제가 확인됐지만 이 화면의 상품이 아닙니다. 그 주문은 다시 결제하지 마시고 예약 내역이나 처음 결제한 화면에서 확인해 주세요.', inputChanged: '예약 내용이 바뀌어 이전 결제 창을 닫았습니다. 아직 청구되지 않았습니다. 바뀐 내용으로 다시 예약해 주세요.', waiting: '보통 10초 안에 끝납니다. 창을 닫지 마세요.', authSignIn: '회원으로 결제하셨다면 그 계정으로 로그인한 뒤 다시 확인해 주세요.', authPaypal: 'PayPal 앱이나 메일에서 이 결제가 됐는지 확인해 주세요. 결제가 없거나 잘 모르겠으면 WhatsApp으로 문의해 주세요.', paidSame: '이 브라우저에서 같은 종류의 상품을 이미 결제했어요. 예약 확인 메일을 확인해 주세요.', paidDate: '이용일', paidRefund: '그 결제는 환불을 확인하고 있어요.', viewBookings: '내 예약 보기', bookAgain: '한 번 더 예약', checkUnavailable: '이전 결제 기록을 지금 확인하지 못했어요. 이미 결제됐을 수 있으니 다른 방법으로 결제하지 마시고, 잠시 뒤 다시 시도하거나 문의해 주세요.' },
  en: { unknown: 'Checking your payment result', captured: 'Payment received; your booking is being recorded', review: 'Payment received; our team is verifying it', authRequired: 'This order can only be checked from the device that started the payment. Please contact us.', detail: 'Check the payment and booking status of this same order. A new payment cannot start until it is resolved.', warn: 'Do not pay again. It may result in a duplicate charge.', check: 'Check this order', checking: 'Checking…', order: 'Order No.', contact: 'Contact us', notCaptured: 'Payment was not completed. You can pay again.', otherOrder: 'This payment is confirmed, but it is for a different booking than this page. Do not pay for that booking again — check My bookings or the page where you started that payment.', inputChanged: 'Your booking details changed, so the previous payment window was closed. You have not been charged. Please book again with the updated details.', waiting: 'This usually takes less than 10\u00a0seconds. Please keep this window open.', authSignIn: 'If you paid while signed in, sign in to that account and check again.', authPaypal: 'Check your PayPal app or e-mail for this payment. If there is none or you are not sure, message us on WhatsApp.', paidSame: 'This browser has already paid for the same kind of booking. Please check your booking confirmation e-mail.', paidDate: 'Service date', paidRefund: 'We are checking the refund for that payment.', viewBookings: 'View my bookings', bookAgain: 'Book one more', checkUnavailable: 'We could not check your earlier payments right now. You may already have paid, so please do not pay another way. Try again shortly or contact us.' },
  ja: { unknown: 'お支払い結果を確認中です', captured: 'お支払いを受け付け、ご予約を記録しています', review: 'お支払いを受け付け、担当者が確認中です', authRequired: 'この注文はお支払いを開始した端末でのみ確認できます。お問い合わせください。', detail: '同じ注文のお支払いと予約状況を再確認してください。解決するまで新しいお支払いは開始できません。', warn: '二重請求を防ぐため、再度お支払いしないでください。', check: '同じ注文を確認', checking: '確認中…', order: '注文番号', contact: 'お問い合わせ', notCaptured: 'お支払いは完了していません。再度お支払いいただけます。', otherOrder: 'このお支払いは確認済みですが、このページとは別のご注文です。そのご注文は再度お支払いせず、予約一覧またはお支払いを始めたページでご確認ください。', inputChanged: 'ご予約内容が変更されたため、前のお支払い画面を閉じました。まだ請求されていません。変更後の内容で再度ご予約ください。', waiting: '通常10秒以内に完了します。この画面を閉じないでください。', authSignIn: '会員としてお支払いの場合は、そのアカウントでログインしてから再度ご確認ください。', authPaypal: 'PayPalアプリまたはメールでこのお支払いをご確認ください。お支払いがない場合やご不明な場合はWhatsAppでお問い合わせください。', paidSame: 'このブラウザで同じ種類のご予約をすでにお支払い済みです。予約確認メールをご確認ください。', paidDate: 'ご利用日', paidRefund: 'そのお支払いは返金を確認中です。', viewBookings: '予約を見る', bookAgain: 'もう1件予約する', checkUnavailable: '以前のお支払い記録を今は確認できませんでした。すでにお支払い済みの可能性があるため、別の方法でお支払いせず、しばらくしてから再度お試しいただくかお問い合わせください。' },
  zh: { unknown: '正在核实付款结果', captured: '已收到付款，正在记录预订', review: '已收到付款，工作人员正在核实', authRequired: '此订单只能在发起付款的设备上核实。请联系我们。', detail: '请再次核实此订单的付款与预订状态。解决前无法开始新的付款。', warn: '请勿重复付款，以免重复扣款。', check: '核实此订单', checking: '正在核实…', order: '订单号', contact: '联系我们', notCaptured: '付款未完成，您可以重新付款。', otherOrder: '此付款已确认，但属于与本页面不同的订单。请勿为该订单重复付款，请在“我的预订”或最初付款的页面查看。', inputChanged: '预订内容已更改，之前的付款窗口已关闭。尚未扣款。请按更改后的内容重新预订。', waiting: '通常10秒内即可完成，请不要关闭此窗口。', authSignIn: '如果您是登录会员后付款的，请登录该账户后再次核实。', authPaypal: '请在PayPal应用或邮件中确认此笔付款。如果没有付款记录或不确定，请通过WhatsApp联系我们。', paidSame: '此浏览器已为同类预订付款。请查看预订确认邮件。', paidDate: '使用日期', paidRefund: '我们正在核实该笔付款的退款。', viewBookings: '查看我的预订', bookAgain: '再预订一次', checkUnavailable: '暂时无法核实您之前的付款记录。您可能已经付款，请勿用其他方式付款，请稍后重试或联系我们。' },
};

export function recoveryCopy(language: string) {
  return PAYMENT_RECOVERY_COPY[language === 'ko' || language === 'ja' || language === 'zh' ? language : 'en'];
}

export function recoveryHeadline(recovery: PaymentRecovery, language: string): string {
  const copy = recoveryCopy(language);
  if (recovery.authRequired) return copy.authRequired;
  if (recovery.review) return recovery.paymentStatus === 'NOT_CAPTURED' ? copy.unknown : copy.review; // 거절된 결제를 "받았다"고 하지 않는다
  return recovery.paymentStatus === 'CAPTURED' ? copy.captured : copy.unknown;
}
