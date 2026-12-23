/**
 * AI 운영센터용 순수 집계 함수.
 *
 * 원본 컬렉션을 바꾸지 않고 서로 다른 예약/문의 상태를 같은 모양으로 읽기 위한
 * read model 이다. 이름·이메일로 예약을 합치지 않으며, 확정된 pending mirror 는
 * bookingRef/order/capture 계열의 명시적 식별자가 bookings 와 일치할 때만 제거한다.
 */

import { HELD_ORPHAN_AGE_MS } from './payment-fulfillment-recovery.js';
import { BOOKING_WORK, bookingState, driverKnownDate, kstDate, pendingAsBooking, shortId } from './booking-state.js';
import { isCsTicketOpen } from './cs-ticket-status.js';
const DAY_MS = 24 * 60 * 60 * 1000;

const OPEN_INQUIRY_STATUSES = new Set(['new', 'pending']);
const CLOSED_RESERVATION_STATUSES = new Set([
  'canceled', 'cancelled', 'refunded', 'rejected', 'failed',
]);

const PRIORITY_RANK = Object.freeze({ P0: 0, P1: 1, P2: 2, P3: 3 });

export function toMillis(value) {
  if (!value) return 0;
  try {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    if (typeof value._seconds === 'number') return value._seconds * 1000;
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    if (value instanceof Date) return value.getTime();
  } catch {
    return 0;
  }
  return 0;
}

function clean(value) {
  return String(value || '').trim();
}

function lower(value) {
  return clean(value).toLowerCase();
}

function dateToMillis(value) {
  const text = clean(value);
  if (!text) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parsed = Date.parse(`${text}T00:00:00+09:00`);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return toMillis(text);
}

function sourceDeepLink(sourceSystem, tripAt = '', id = '', settled = false) {
  if (sourceSystem === 'pending_bookings') return settled ? '/admin/payments?status=all' : '/admin/payments'; // 결제 화면은 입금 대기부터 보인다
  if (sourceSystem === 'mood_bookings') return '/admin/all-bookings';
  // 여행일이 있으면 캘린더가 그 날짜를 바로 펴고, 그날 예약이 여럿이면 누른 예약에 표시를 한다.
  const day = /^\d{4}-\d{2}-\d{2}/.exec(tripAt);
  return day ? `/admin/calendar?date=${day[0]}${id ? `&booking=${encodeURIComponent(id)}` : ''}` : '/admin/calendar';
}

function sourceLabel(sourceSystem) {
  if (sourceSystem === 'pending_bookings') return '입금 대기';
  if (sourceSystem === 'mood_bookings') return 'MOOD';
  return '코코트립';
}

function paymentStatus(raw, reservationStatus, sourceSystem) {
  const explicit = clean(raw.paymentStatus);
  if (explicit) return explicit;
  const status = lower(reservationStatus);
  if (/^(refund_|cancel(ing|_requested))/.test(status)) return 'refund_check'; // 실패했거나 진행 중인 환불은 끝난 환불이 아니다
  if (status.includes('refund')) return 'refunded';
  if (status.includes('cancel')) return 'canceled';
  if (status === 'awaiting_verification' || status === 'pending') return 'awaiting_verification';
  if (status === 'confirmed' || status === 'completed' || status === 'paid') return 'confirmed';
  if (sourceSystem === 'mood_bookings' && status) return 'mood_ledger';
  return 'unknown';
}

/**
 * bookings 예약의 상태와 결제 상태. 원본 칸(status, paymentStatus)이 아니라 공통 판정으로만 정한다.
 * 원본만 보면 환불이 실패한 예약이 '환불 완료' 로, 취소된 예약이 오늘 여행으로 세진다.
 */
function bookingStatus(raw, verdict) {
  const written = clean(raw.status);
  if (verdict.status === 'cancelled' && verdict.check !== 'calendar') {
    const status = lower(written) === 'refunded' && !verdict.refund ? 'refunded' : 'canceled';
    return { status, payment: verdict.refund ? 'refund_check' : status };
  }
  if (verdict.check === 'refund' || verdict.check === 'payment') return { status: `${verdict.check}_check`, payment: `${verdict.check}_check` };
  const payment = verdict.refund ? 'refund_check' : verdict.partial ? 'partially_refunded' : verdict.original === 'pending' ? 'awaiting_verification' : 'confirmed';
  if (verdict.check === 'calendar') return { status: 'cancel_check', payment };
  if (verdict.partial) return { status: 'partially_refunded', payment };
  return { status: written && (verdict.status === 'pending' || lower(written) === verdict.status) ? written : verdict.status, payment };
}

/** 예약 줄에 보일 배차 상태. 끝난 운행이나 차 없는 예약에 '재배차 필요' 라고 하지 않는다. */
function dispatchStatus(raw, verdict) {
  if (!verdict) return clean(raw.dispatchStatus) || 'unknown';
  if (!verdict.needsCar || verdict.status === 'cancelled' || verdict.check) return 'not_required';
  if (verdict.ended) return 'ended';
  if (verdict.dispatch === 'assigned') return 'accepted';
  return verdict.dispatch === 'none' ? 'unknown' : verdict.dispatch;
}

function identityTokens(id, raw) {
  const candidates = [
    id,
    raw.bookingRef,
    raw.orderID,
    raw.orderId,
    raw.paypalOrderId,
    raw.paypalOrderID,
    raw.captureID,
    raw.captureId,
    raw.paypalTransactionId,
    raw.transactionId,
    raw.parentOrderID,
  ];
  return [...new Set(candidates.map((value) => clean(value)).filter(Boolean))];
}

/** 날짜와 상관없이 지금 보여야 하는 일. 나머지는 배차라 출발 사흘 전부터 보인다. */
const VOUCHER_WORK = '예약 후속처리 확인';
/** 앞서 맡은 기사가 옛 날짜로 알고 나올 수 있는 일. */
const OLD_DATE_WORK = ['trip_changed', 'driver_cancel', 'no_answer', 'send_failed', 'rejected'];
const MONEY_WORK = ['refund_check', 'payment_check', 'cancel_check'];

function reservationAction({ sourceSystem, raw, verdict, reservationStatus, tripAtMs, nowMs }) {
  const status = lower(reservationStatus);
  const ageMs = Math.max(0, nowMs - toMillis(raw.createdAt));

  if (sourceSystem === 'pending_bookings' && status === 'awaiting_verification') {
    return {
      priority: ageMs >= DAY_MS ? 'P1' : 'P2',
      nextAction: '입금 확인',
      actionRequired: true,
    };
  }
  // MOOD 와 입금 목록 예약에는 배차 칸이 없다. 돈을 확인할 상태인지만 같은 기준으로 본다.
  // 날짜가 뒤로 밀려도 기사는 옛 날짜에 나온다. 그 일은 더 이른 쪽으로 잰다.
  const knownMs = dateToMillis(driverKnownDate(raw, kstDate(nowMs)));
  const dueMs = (work) => (OLD_DATE_WORK.includes(work) && knownMs >= kstDayStartMs(nowMs) ? Math.min(tripAtMs, knownMs) : tripAtMs);
  const works = (verdict || bookingState({ status }, nowMs)).works.filter((work) => (verdict && sourceSystem === 'bookings' ? MONEY_WORK.includes(work) || work === 'trip_changed' || (tripAtMs > 0 && dueMs(work) - nowMs <= 3 * DAY_MS) : work === 'refund_check' || work === 'payment_check'));
  const voucher = Boolean(raw.voucherFailedAt || clean(raw.voucherError));
  if (works.length) {
    const urgent = works.some((work) => work === 'refund_check' || work === 'payment_check' || (!MONEY_WORK.includes(work) && work !== 'end_check' && dueMs(work) - nowMs <= DAY_MS));
    return { priority: urgent ? 'P0' : 'P1', nextAction: [...works.map((work) => BOOKING_WORK[work].action), ...(voucher ? [VOUCHER_WORK] : [])].join(' · '), actionRequired: true };
  }
  if (voucher) return { priority: 'P1', nextAction: VOUCHER_WORK, actionRequired: true };
  return { priority: 'P3', nextAction: '상세 보기', actionRequired: false };
}

export function normalizeReservation(sourceSystem, id, raw = {}, nowMs = Date.now()) {
  const sourceRecordId = clean(id);
  // 직접 넣은 예약은 캘린더에서 취소한 것이 실제 취소다 (status 는 'confirmed' 로 남는다).
  const tripAt = clean(raw.tourDate || raw.dateStart || raw.date || raw.eventDate);
  // 입금 확인을 마친 입금 목록 예약도 같은 판정으로 읽는다. 상태 칸만 보면 전액인지 모르는 환불이 '환불 완료' 가 된다.
  const settledPending = sourceSystem === 'pending_bookings' && !['', 'awaiting_verification', 'pending'].includes(lower(raw.status));
  const verdict = sourceSystem === 'bookings' ? bookingState({ ...raw, tourDate: tripAt }, nowMs) : settledPending ? bookingState(pendingAsBooking(raw), nowMs) : null;
  const booked = settledPending ? null : verdict; // 입금 목록에는 배차 칸이 없다
  const read = verdict ? bookingStatus(raw, verdict) : null;
  const reservationStatus = read ? read.status : clean(raw.status) || 'unknown';
  const label = sourceSystem === 'mood_bookings'
    ? clean(raw.serviceType) || 'MOOD 예약'
    : clean(raw.productType || raw.product) || '예약';
  const tripAtMs = dateToMillis(tripAt);
  const updatedAtMs = toMillis(raw.updatedAt || raw.confirmedAt || raw.createdAt);
  const action = reservationAction({ sourceSystem, raw, verdict, reservationStatus, tripAtMs, nowMs });
  const bookingRef = clean(raw.bookingRef) || sourceRecordId;

  return {
    workItemId: `${sourceSystem}:${sourceRecordId}`,
    sourceSystem,
    sourceLabel: sourceLabel(sourceSystem),
    sourceRecordId,
    bookingRef,
    customerIdentityVerified: raw.customerIdentityVerified === true || raw.userEmailVerified === true,
    tripAt,
    tripAtMs,
    reservationStatus,
    paymentStatus: read ? read.payment : paymentStatus(raw, reservationStatus, sourceSystem),
    closed: CLOSED_RESERVATION_STATUSES.has(lower(reservationStatus)), // 여행이 없는 예약. 오늘과 이번 주 건수에서 뺀다
    tripEndAtMs: booked ? booked.stillMs : 0,
    recheckAtMs: booked ? booked.recheckAtMs : 0,
    dispatchStatus: dispatchStatus(raw, booked),
    replyStatus: 'not_applicable',
    priority: action.priority,
    nextAction: action.nextAction,
    actionRequired: action.actionRequired,
    updatedAtMs,
    createdAtMs: toMillis(raw.createdAt),
    deepLink: sourceDeepLink(sourceSystem, tripAt, sourceRecordId, Boolean(settledPending)),
    label,
    isTest: raw.paymentMethod === 'admin-bypass'
      || clean(raw.paypalTransactionId).startsWith('ADMIN-BYPASS-')
      || sourceRecordId.startsWith('ADMIN-BYPASS-'),
    identityTokens: identityTokens(sourceRecordId, raw),
  };
}

/** 전날 밤에 떠나 아직 끝나지 않은 운행. 날짜가 어제여도 지난 여행이 아니다. */
const stillRunning = (item, nowMs) => Boolean(item.tripAtMs) && item.tripEndAtMs > nowMs;

/**
 * 오늘 여행부터 가까운 날짜순, 지난 여행은 그 뒤에 최근 갱신순.
 * 여행일은 한국 자정으로 읽히므로 '지금' 이 아니라 '오늘 자정' 과 비교해야 오늘 예약이 뒤로 밀리지 않는다.
 */
export function compareReservations(a, b, nowMs = Date.now()) {
  const dayStart = kstDayStartMs(nowMs);
  const aUpcoming = a.tripAtMs >= dayStart || stillRunning(a, nowMs);
  const bUpcoming = b.tripAtMs >= dayStart || stillRunning(b, nowMs);
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
  if (aUpcoming && a.tripAtMs !== b.tripAtMs) return a.tripAtMs - b.tripAtMs;
  return b.updatedAtMs - a.updatedAtMs;
}

/**
 * 입금 확인을 마친 pending 문서가 정식 bookings 문서와 식별자로 연결될 때만 pending 쪽을 숨긴다.
 * 환불 실패와 일부 환불은 두 문서에 함께 적히지만, 운영자의 확인은 bookings 에만 남는다. 둘 다 세면 한 여행이 두 건이 되고 끝낸 일도 남는다.
 * 이름·이메일·전화번호·여행일은 중복 판정에 절대 사용하지 않는다.
 */
export function dedupeConfirmedPendingMirrors(reservations) {
  const bookingTokens = new Set();
  for (const item of reservations) {
    if (item.sourceSystem !== 'bookings') continue;
    for (const token of item.identityTokens || []) bookingTokens.add(token);
  }

  const kept = [];
  const removed = [];
  for (const item of reservations) {
    const isSettledPending = item.sourceSystem === 'pending_bookings'
      && lower(item.reservationStatus) !== 'awaiting_verification';
    const mirrorsBooking = isSettledPending
      && (item.identityTokens || []).some((token) => bookingTokens.has(token));
    if (mirrorsBooking) removed.push(item.workItemId);
    else kept.push(item);
  }
  return { items: kept, removed };
}

export function publicReservation(item) {
  const { identityTokens: _identityTokens, ...safe } = item;
  return safe;
}

function ageHours(createdAtMs, nowMs) {
  if (!createdAtMs) return 0;
  return Math.max(0, Math.floor((nowMs - createdAtMs) / (60 * 60 * 1000)));
}

function inquiryKind(sourceSystem, raw) {
  if (sourceSystem === 'pending_free_claims') return '무료 플랜 신청';
  const vehicle = lower(raw.vehicle);
  if (vehicle === 'tour_custom') return '맞춤 투어 문의';
  if (vehicle === 'bus') return '버스 문의';
  return '차터 문의';
}

export function normalizeInquiry(sourceSystem, id, raw = {}, nowMs = Date.now()) {
  const status = lower(raw.status) || 'pending';
  const createdAtMs = toMillis(raw.createdAt);
  const open = OPEN_INQUIRY_STATUSES.has(status);
  const hours = ageHours(createdAtMs, nowMs);
  const eventDate = clean(raw.startDate || raw.eventDate || raw.tripDates);
  const acknowledged = lower(raw.ackWorkflow && raw.ackWorkflow.status) === 'sent'
    || lower(raw.ackWorkflow && raw.ackWorkflow.deliveryStatus) === 'sent';
  return {
    workItemId: `${sourceSystem}:${clean(id)}`,
    type: 'inquiry',
    sourceSystem,
    sourceRecordId: clean(id),
    title: `${inquiryKind(sourceSystem, raw)} · ${shortId(id)}`,
    status,
    priority: open && hours >= 24 ? 'P1' : 'P2',
    nextAction: acknowledged ? '최종 답변 검토' : '문의 확인·답변',
    actionRequired: open,
    ageHours: hours,
    eventDate,
    createdAtMs,
    // 누른 그 문의가 맨 위에 보이도록 탭과 문서 id 를 함께 넘긴다.
    deepLink: `/admin/claims?tab=${sourceSystem === 'pending_free_claims' ? 'claims' : 'inquiries'}&focus=${encodeURIComponent(clean(id))}`,
  };
}

// 등록할 때 고른 긴급도(critical·high)를 먼저 본다. 없으면 기다린 시간으로 정한다.
function csPriority(raw, open, hours) {
  if (!open) return 'P2';
  const registered = lower(raw.priority);
  if (registered === 'critical') return 'P0';
  return registered === 'high' || hours >= 24 ? 'P1' : 'P2';
}

export function normalizeCsTicket(id, raw = {}, nowMs = Date.now()) {
  const status = lower(raw.status) || 'open';
  const createdAtMs = toMillis(raw.createdAt);
  const open = isCsTicketOpen(raw.status);
  const hours = ageHours(createdAtMs, nowMs);
  return {
    workItemId: `cs_tickets:${clean(id)}`,
    type: 'cs',
    sourceSystem: 'cs_tickets',
    sourceRecordId: clean(id),
    title: `예약 손님 문의 · ${shortId(id)}`,
    status,
    priority: csPriority(raw, open, hours),
    nextAction: '답변하기',
    actionRequired: open,
    ageHours: hours,
    eventDate: '',
    createdAtMs,
    deepLink: '/admin/ops?tab=review',
  };
}

export function normalizePaymentReview(id, raw = {}, nowMs = Date.now()) {
  const createdAtMs = toMillis(raw.createdAt);
  return {
    workItemId: `payment_reviews:${clean(id)}`,
    type: 'payment_review',
    sourceSystem: 'payment_reviews',
    sourceRecordId: clean(id),
    title: `금액이 안 맞는 결제 · ${shortId(id)}`,
    status: clean(raw.mismatchCode) || 'unresolved',
    priority: raw.paymentCaptured === true ? 'P0' : 'P1',
    nextAction: '결제 자료와 맞춰 보기',
    actionRequired: true,
    ageHours: ageHours(createdAtMs, nowMs),
    eventDate: '',
    createdAtMs,
    deepLink: '/admin/payment-reviews',
  };
}

export function normalizeDecision(id, raw = {}, nowMs = Date.now()) {
  const createdAtMs = toMillis(raw.createdAtMs || raw.createdAt);
  const status = lower(raw.status) || 'pending';
  return {
    workItemId: `decision_queue:${clean(id)}`,
    type: 'decision',
    sourceSystem: 'decision_queue',
    sourceRecordId: clean(id),
    title: `결정할 일 · ${shortId(id)}`,
    status,
    priority: 'P1',
    nextAction: '승인하거나 거절하기',
    actionRequired: status === 'pending',
    ageHours: ageHours(createdAtMs, nowMs),
    eventDate: '',
    createdAtMs,
    deepLink: '/admin/decisions',
  };
}

/** 다시 하기가 멈춘 일을 볼 화면. AI 플래너는 알림 재전송 화면에 나오지 않는다. */
const RETRY_SCREEN = { planner_retry: '/admin/plans' };

export function retryQueueHealth(key, label, docs, sourceAvailable = true, nowMs = Date.now()) {
  if (!sourceAvailable) {
    return {
      key,
      label,
      status: 'unknown',
      pending: 0,
      manual: 0,
      held: 0,
      count: 0,
      detail: '상태 확인 실패',
      deepLink: RETRY_SCREEN[key] || '/admin/reconciliation',
    };
  }
  let pending = 0;
  let manual = 0;
  // Capture-time intents are created 'held' and opened to 'pending' at the end of the request; one still held
  // after the claim lease was left behind by a dead worker (2026-10-20 payments review) and needs the operator.
  let held = 0;
  const refs = []; // 사람이 봐야 하는 예약번호. 개수만 보이면 어느 예약인지 찾을 수 없다
  for (const doc of docs) {
    const status = lower(doc.status);
    const before = manual + held;
    if (status === 'pending') pending += 1;
    else if (status === 'manual-intervention' || status === 'permanent-failure') manual += 1;
    else if (status === 'held' && nowMs - toMillis(doc.updatedAt) > HELD_ORPHAN_AGE_MS) held += 1;
    const ref = clean(doc.bookingRef || doc.bookingId || doc.orderID);
    if (manual + held > before && ref && !refs.includes(ref)) refs.push(ref);
  }
  return {
    key,
    label,
    status: manual + held > 0 ? 'attention' : pending > 0 ? 'retrying' : 'ok',
    pending,
    manual,
    held,
    count: pending + manual + held,
    detail: held > 0
      ? `멈춘 처리 ${held}건${manual > 0 ? ` · 수동 확인 ${manual}건` : ''}`
      : manual > 0
        ? `수동 확인 ${manual}건`
        : pending > 0 ? `자동 재시도 ${pending}건` : '대기 없음',
    refs: refs.slice(0, 3),
    deepLink: RETRY_SCREEN[key] || '/admin/reconciliation',
  };
}

export function automationWorkItems(automation) {
  return automation
    .filter((item) => item.count > 0)
    .map((item) => ({
      workItemId: `automation:${item.key}`,
      type: 'automation',
      sourceSystem: item.key,
      sourceRecordId: item.key,
      title: `${item.label} · ${item.count}건`,
      status: item.status,
      // held orphans are never retried automatically (2026-10-20): they are operator work, like manual-intervention.
      priority: item.manual > 0 || (item.held || 0) > 0 ? 'P0' : 'P1',
      nextAction: `${(item.held || 0) > 0 ? '멈춘 처리를 직접 확인' : item.manual > 0 ? '직접 처리하기' : '자동으로 다시 하는 중'}${item.refs && item.refs.length ? ` · 예약 ${item.refs.map(shortId).join(', ')}` : ''}`,
      actionRequired: true,
      ageHours: 0,
      eventDate: '',
      createdAtMs: 0,
      deepLink: item.deepLink,
    }));
}

/** 오늘·내일 떠나는 예약은 같은 긴급도 안에서 여행일이 가까운 순으로 맨 앞에 둔다. */
function imminentTripMs(item, dayStart, nowMs) {
  if (item.type !== 'reservation') return 0;
  const tripMs = dateToMillis(item.eventDate);
  if (tripMs && tripMs < dayStart && item.tripEndAtMs > nowMs) return tripMs;
  return tripMs >= dayStart && tripMs < dayStart + 2 * DAY_MS ? tripMs : 0;
}

export function sortWorkItems(items, nowMs = Date.now()) {
  const dayStart = kstDayStartMs(nowMs);
  return [...items].sort((a, b) => {
    const aRank = Object.prototype.hasOwnProperty.call(PRIORITY_RANK, a.priority)
      ? PRIORITY_RANK[a.priority]
      : 9;
    const bRank = Object.prototype.hasOwnProperty.call(PRIORITY_RANK, b.priority)
      ? PRIORITY_RANK[b.priority]
      : 9;
    const priorityDiff = aRank - bRank;
    if (priorityDiff !== 0) return priorityDiff;
    const aTrip = imminentTripMs(a, dayStart, nowMs);
    const bTrip = imminentTripMs(b, dayStart, nowMs);
    if (Boolean(aTrip) !== Boolean(bTrip)) return aTrip ? -1 : 1;
    if (aTrip !== bTrip) return aTrip - bTrip;
    if (b.ageHours !== a.ageHours) return b.ageHours - a.ageHours;
    return b.createdAtMs - a.createdAtMs;
  });
}

export function kstDayStartMs(nowMs) {
  const shifted = new Date(nowMs + 9 * 60 * 60 * 1000);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 9 * 60 * 60 * 1000;
}

export function summarizeOps({ reservations, inboxItems, paymentReviews, decisions, automation, sourceFailures }, nowMs = Date.now()) {
  const dayStart = kstDayStartMs(nowMs);
  const dayEnd = dayStart + DAY_MS;
  const weekEnd = dayStart + 8 * DAY_MS;
  const activeReservations = reservations.filter((item) => !item.closed);
  const todayReservations = activeReservations.filter((item) => item.tripAtMs < dayEnd && (item.tripAtMs >= dayStart || stillRunning(item, nowMs))).length;
  const upcoming7d = activeReservations.filter((item) => item.tripAtMs < weekEnd && (item.tripAtMs >= dayStart || stillRunning(item, nowMs))).length;
  const openInquiries = inboxItems.filter((item) => item.type === 'inquiry' && item.actionRequired).length;
  const openCs = inboxItems.filter((item) => item.type === 'cs' && item.actionRequired).length;
  const reservationWork = reservations
    .filter((item) => item.actionRequired)
    .map((item) => ({
      workItemId: item.workItemId,
      type: 'reservation',
      sourceSystem: item.sourceSystem,
      sourceRecordId: item.sourceRecordId,
      title: `${item.nextAction} · ${shortId(item.bookingRef)}`,
      status: item.reservationStatus,
      priority: item.priority,
      nextAction: item.nextAction,
      actionRequired: true,
      ageHours: ageHours(item.createdAtMs, nowMs),
      eventDate: item.tripAt,
      tripEndAtMs: item.tripEndAtMs,
      createdAtMs: item.createdAtMs,
      deepLink: item.deepLink,
    }));
  const workItems = sortWorkItems([
    ...reservationWork,
    ...inboxItems.filter((item) => item.actionRequired),
    ...paymentReviews,
    ...decisions.filter((item) => item.actionRequired),
    ...automationWorkItems(automation),
  ], nowMs);

  return {
    summary: {
      actionRequired: workItems.length,
      urgent: workItems.filter((item) => item.priority === 'P0' || item.priority === 'P1').length,
      todayReservations,
      upcoming7d,
      openInquiries,
      openCs,
      paymentReviews: paymentReviews.length,
      automationAttention: automation.filter((item) => item.status === 'attention' || item.status === 'retrying').length
        + sourceFailures.length,
    },
    workItems,
  };
}
