/**
 * 예약 한 건을 읽는 단 하나의 판정. 운영센터, 배차 알림, 배차 시간표, 캘린더, 정산, 통계, 배차 저장이 모두 이 파일만 쓴다.
 * 화면마다 따로 판단하면 같은 예약이 한쪽에서는 끝난 일, 다른 쪽에서는 급한 일로 보인다. 새 화면도 여기 값을 읽는다.
 *
 * bookings 에는 상태가 둘이다. status 는 결제·취소 서버가 쓰는 실제 상태, adminStatus 는 운영자가 캘린더에서 바꾸는 표시다.
 * 표시는 실제를 덮지 못한다. 표시로 할 수 있는 일은 '운행종료' 와 '취소 표시' 둘뿐이고,
 * 입금 전 예약을 확정으로 만들거나 취소된 예약을 되살릴 수 없다.
 * 운영자가 직접 넣은 예약은 결제 서버가 관리하지 않으므로 표시가 곧 실제다.
 * 상태가 비어 있는 예약은 결제된 기록이 있을 때만 확정으로 본다. 기록이 서로 어긋나면 확정하지 않고 사람이 확인하게 한다.
 */
import { bookingPickupTime } from './pickup-time.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DISPATCH_TIMEOUT_MS = 10 * 60 * 1000; // 기사 수락 버튼이 살아 있는 시간 (dispatch-sweep.js 와 같다)

const CLOSED = new Set(['canceled', 'cancelled', 'refunded', 'rejected', 'failed']);
/** 취소·환불이 끝나지 않았거나 결과를 모르는 상태. 돈을 먼저 확인해야 한다. */
const REFUND_CHECK = new Set(['canceling', 'cancel_requested', 'refund_requested', 'refund_pending', 'refund_failed', 'refund_unknown']);
const REFUND_OPEN = new Set(['pending', 'failed', 'unknown']); // refundStatus 가 이 값이면 환불이 끝나지 않았다
const PAYMENT_WAITING = /await|pend|unpaid|unknown|not_captured|fail/;

const lower = (value) => String(value || '').trim().toLowerCase();
const isCancelWord = (value) => value === 'canceled' || value === 'cancelled';
const plain = (value) => (value === 'confirmed' || value === 'completed' ? value : 'pending');

/** Firestore 시각, 초 단위 시각, 글자를 모두 읽는다. 시간대가 없는 글자는 한국 시각이다. */
export function timeMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number' || typeof value._seconds === 'number') return (value.seconds || value._seconds) * 1000;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime() || 0;
  const text = String(value).trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text}+09:00` : text) || 0;
}

/** 운영자가 직접 넣은 예약. */
export function isOperatorEntered(raw = {}) {
  return lower(raw.createdBy) === 'admin' || lower(raw.paymentMethod) === 'admin-quick-book';
}

/** 차가 필요한 예약. 차 없는 상품은 AI 플래너뿐이다. 상품 이름의 낱말로 고르면 직접 적은 이름('DMZ 프라이빗 투어')이 빠진다. */
const needsCar = (raw) => !/^ai[_-]planner/.test(lower(raw.product) || lower(raw.productType));

// ── 운행 시간 ───────────────────────────────────────────────

// 시각이 없을 때 쓰는 [상품, 시작, 길이]. 공항 이동은 하루 중 언제든 있어 어림하지 않는다.
const USUAL = [['kpop_shuttle_roundtrip', 15, 9], ['kpop', 18, 4], ['ai_planner', 9, 12], ['charter_ski', 7, 12], ['charter', 9, 9], ['combo', 8, 10]];
const isConcertVan = (productType) => productType === 'concert_van_return' || productType === 'concert_van_roundtrip';

/**
 * 예약이 차지하는 시간. 그날 0시부터 센 시(소수)이고, 자정을 넘기면 end 가 24보다 크다. 자르는 일은 그릴 때만 한다.
 * 공항 이동인데 시각이 없으면 null (아무 시간에나 그리지 않는다).
 * @returns {{ start: number, end: number, estimated: boolean } | null} estimated = 시각이 없어 상품으로 어림했다
 */
export function bookingRange(raw = {}) {
  const productType = String(raw.productType || '');
  // 공연 전용 밴: 시작은 예약에 적힌 호텔 픽업(왕복) 또는 공연 시작(귀가만)부터, 끝은 화면 끝(공연 뒤 귀가)까지. 겹침 검사가 저녁을 비었다고 보지 않게.
  if (isConcertVan(productType)) {
    const [h, m] = String(raw.tourTime || '18:00').split(':').map(Number);
    return { start: Math.min(22, Math.max(6, (h || 18) + (m || 0) / 60)), end: 23, estimated: false };
  }
  const airport = productType.startsWith('airport');
  const [, usualStart, usualHours] = USUAL.find(([prefix]) => productType.startsWith(prefix)) || ['', 9, 9];
  const hours = airport ? 2 : Number(raw.tourDuration) > 0 ? Number(raw.tourDuration) : usualHours;
  const time = bookingPickupTime(raw);
  if (time) {
    const [h, m] = time.split(':').map(Number);
    return { start: h + m / 60, end: h + m / 60 + hours, estimated: false };
  }
  return airport ? null : { start: usualStart, end: usualStart + hours, estimated: true };
}

const dayMs = (text) => Date.parse(`${String(text || '').slice(0, 10)}T00:00:00+09:00`) || 0;

const LENGTH_UNKNOWN = /multi[_-]?day|^charter_custom_estimate$/; // 하루가 아닐 수 있는 상품
const LONGEST_GUESS = 6; // 마지막 날을 모르면 일주일까지 여행 중일 수 있다고 본다

/**
 * 여행이 걸치는 날. 한국 0시(ms), 여행일을 모르면 0.
 * 마지막 날(tourEndDate)은 수동 입금 예약에만 적힌다. 홈페이지 결제(capturePaypalOrder.js, cart-capture.js)와 텔레그램 빠른 예약은 적지 않는다.
 * @returns {{ first: number, last: number, maybeLast: number }} last = 확실한 마지막 날.
 *   maybeLast = 여러 날일 수 있는데 마지막 날이 없으면 여행이 이어질 수 있는 마지막 날, 아니면 last 와 같다
 */
export function tripDays(raw = {}) {
  const first = dayMs(raw.tourDate);
  if (!first) return { first: 0, last: 0, maybeLast: 0 };
  // 손님이 날짜를 바꾸면 tourDate 만 바뀌고 마지막 날은 옛 날짜로 남는다.
  const moved = Boolean(raw.lastChangeRequest) && raw.lastChangeRequest.tourDate === raw.tourDate;
  const last = moved ? 0 : dayMs(raw.tourEndDate);
  if (last >= first) return { first, last, maybeLast: last };
  const over = timeMs(raw.actualEndAt) || lower(raw.adminStatus) === 'completed';
  const oneDay = !moved && raw.tourEndDate === '' && !/multi/.test(lower(raw.productType)); // 수동 입금 예약의 빈 칸은 하루짜리라는 뜻
  const unknown = !over && !oneDay && LENGTH_UNKNOWN.test(lower(raw.productType));
  return { first, last: first, maybeLast: unknown ? first + LONGEST_GUESS * DAY_MS : first };
}

/**
 * 운행이 끝나는 때(ms). 여행일을 모르면 0. 끝난 시각을 적어 두었으면 그것, 시각을 모르면 그날 밤(공항은 다음 날 새벽)까지 넉넉히 본다.
 * 마지막 날을 모르는 여행은 첫날까지다. 떠난 뒤로는 배차 경고를 되풀이하지 않고, 배차 시간표가 '여행 중일 수 있음' 으로 보인다.
 */
function tripEndMs(raw) {
  const recorded = timeMs(raw.actualEndAt);
  if (recorded) return recorded;
  const { last } = tripDays(raw);
  if (!last) return 0;
  const range = bookingRange(raw);
  const hours = !range ? 30 : range.estimated || isConcertVan(raw.productType) ? Math.max(24, range.end) : range.end;
  return last + hours * HOUR_MS;
}

// ── 배차 ───────────────────────────────────────────────

/**
 * 배정된 기사. 기사가 수락하면 driver 만 새로 쓰이고 driverName·driverVehicle 은 앞 기사 것이 남을 수 있어 driver 를 먼저 본다.
 * @returns {{ name: string, chatId: string, vehicle: string }}
 */
export function assignedDriver(raw = {}) {
  const [driver, driverName] = [String(raw.driver || '').trim(), String(raw.driverName || '').trim()];
  const replaced = driver && driverName && driver !== driverName;
  return {
    name: driver || driverName,
    chatId: raw.driverChatId ? String(raw.driverChatId) : '',
    vehicle: String((replaced ? raw.vehicleType || raw.driverVehicle : raw.driverVehicle || raw.vehicleType) || ''),
  };
}

/**
 * 그 기사가 기사 목록의 누구인지. 번호가 있으면 번호로만 찾는다. 번호가 없고 이름만 있으면 그 이름이 한 사람일 때만 정한다.
 * 쉬는 기사도 목록에 넣어 넘겨야 한다. 빼고 넘기면 이름이 같은 다른 기사에게 예약이 붙는다.
 * @param {Record<string, any>} raw
 * @param {{ chatId: string, name: string, active?: boolean }[]} drivers
 * @returns {{ id: string, name: string, reason: '' | 'none' | 'resting' | 'unknown' | 'same_name' }} id = 시간표에 놓아도 되는 기사
 */
export function resolveDriver(raw, drivers) {
  const { name, chatId } = assignedDriver(raw);
  if (!name && !chatId) return { id: '', name: '', reason: 'none' };
  const found = drivers.filter((d) => (chatId ? String(d.chatId) === chatId : d.name === name));
  if (found.length > 1) return { id: '', name, reason: 'same_name' };
  const shown = name || (found[0] && found[0].name) || `기사 번호 ${chatId}`;
  if (!found.length) return { id: '', name: shown, reason: 'unknown' };
  if (found[0].active === false) return { id: '', name: shown, reason: 'resting' };
  return { id: String(found[0].chatId), name: shown, reason: '' };
}

/** 지금 적힌 기사가 정말 수락했는지. 예전에는 기사를 바꿔 다시 보내도 앞 기사의 수락 기록이 남았다. */
function acceptanceHolds(raw) {
  if (raw.dispatchedDriverId && raw.driverChatId) return String(raw.dispatchedDriverId) === String(raw.driverChatId);
  const [accepted, sent] = [timeMs(raw.acceptedAt), timeMs(raw.dispatchedAt)];
  return !(accepted && sent && sent > accepted);
}

/**
 * 배차가 어디까지 갔는지. 기사 이름이 적혀 있어도 기사가 받지 못했거나 거절했으면 배차된 것이 아니다.
 * @returns {'none' | 'failed' | 'rejected' | 'waiting' | 'no_answer' | 'accepted' | 'assigned'}
 *   assigned = 운영자가 기사를 직접 적은 예약 (앱에서 보낸 기록이 없다)
 */
export function dispatchProgress(raw = {}, nowMs = Date.now()) {
  const recorded = lower(raw.dispatchStatus);
  if (recorded === 'rejected') return 'rejected';
  if (recorded === 'send_failed') return 'failed';
  const accepted = recorded === 'accepted' || Boolean(raw.acceptedAt);
  if (accepted && recorded !== 'sent' && acceptanceHolds(raw)) return 'accepted';
  const { name, chatId } = assignedDriver(raw);
  if (accepted || recorded === 'sent' || (Boolean(name || chatId) && lower(raw.dispatchedBy) === 'admin')) {
    const sentAt = timeMs(raw.dispatchedAt);
    return sentAt && nowMs - sentAt > DISPATCH_TIMEOUT_MS ? 'no_answer' : 'waiting';
  }
  return name || chatId || raw.driverAssigned === true ? 'assigned' : 'none';
}

// ── 판정 ───────────────────────────────────────────────

/** 사람이 할 일. action = 할 일 이름, note = 예약 옆에 붙는 설명. 모든 화면이 이 말을 쓴다. */
export const BOOKING_WORK = Object.freeze({
  refund_check: { action: '환불·취소 상태 확인', note: '환불·취소 확인 필요' },
  payment_check: { action: '결제 기록 확인', note: '결제 확인 필요' },
  cancel_check: { action: '취소 처리 확인', note: '취소 처리 확인 필요' },
  no_driver: { action: '배차 상태 확인', note: '기사 미배정' },
  send_failed: { action: '기사에게 다시 보내기', note: '기사에게 보내지 못함' },
  rejected: { action: '다른 기사 배차', note: '기사가 거절함' },
  no_answer: { action: '기사 응답 확인', note: '기사 응답 없음' },
});
const DISPATCH_WORK = { none: 'no_driver', failed: 'send_failed', rejected: 'rejected', no_answer: 'no_answer' };

/**
 * @param {Record<string, any>} [raw] bookings 문서
 * @param {number} [nowMs]
 * @returns {{
 *   status: 'pending' | 'confirmed' | 'completed' | 'cancelled',
 *   original: 'pending' | 'confirmed' | 'completed' | 'cancelled',
 *   closed: boolean,
 *   check: '' | 'calendar' | 'refund' | 'payment',
 *   canConfirm: boolean, canDispatch: boolean,
 *   sale: 'count' | 'unpaid' | 'hold' | 'none',
 *   partial: boolean, ended: boolean, endMs: number, needsCar: boolean,
 *   dispatch: ReturnType<typeof dispatchProgress>,
 *   work: '' | keyof typeof BOOKING_WORK, dispatchWork: boolean,
 *   recheckAtMs: number }}
 *   status = 보여 줄 상태, original = 캘린더 표시를 지웠을 때의 상태, closed = 실제로 취소·환불됨,
 *   check = 사람이 확인할 것 (calendar: 캘린더에서만 취소, refund: 취소·환불이 끝나지 않음, payment: 결제 기록이 서로 어긋남),
 *   canConfirm = 캘린더에서 확정으로 바꿔도 되는 예약,
 *   canDispatch = 기사에게 보내도 되는 예약. 끝나는 때는 어림이라, 늦은 비행기나 길어진 여행에 기사를 바꿀 수 있게 하루 더 열어 둔다,
 *   sale = 매출로 셀지 (unpaid: 돈을 받은 적 없음, hold: 확인 전이라 보류, none: 취소·환불됨),
 *   partial = 일부만 환불됨, ended = 운행이 끝남, endMs = 끝나는 때 (여행일을 모르면 0), work = 지금 할 일, dispatchWork = 그 일이 배차인지,
 *   recheckAtMs = 새 자료가 없어도 시간이 지나 판정이 바뀌는 다음 때 (없으면 0)
 */
export function bookingState(raw = {}, nowMs = Date.now()) {
  const day = dayMs(raw.tourDate);
  const endMs = tripEndMs(raw);
  const money = moneyState(raw);
  const ended = money.status === 'completed' || Boolean(endMs && nowMs >= endMs);
  const car = needsCar(raw);
  const dispatch = dispatchProgress(raw, nowMs);
  const running = money.status === 'confirmed' && !ended && car;
  const recordedEnd = timeMs(raw.actualEndAt);
  const { last, maybeLast } = tripDays(raw);
  const over = recordedEnd ? nowMs >= recordedEnd : Boolean(endMs) && nowMs >= endMs + (maybeLast - last) + DAY_MS;

  let work = '';
  if (money.check === 'refund') work = 'refund_check';
  else if (money.check === 'payment') work = 'payment_check';
  // 지난 여행의 취소 표시는 되돌릴 일이 아니라 뺀다. 여행 다음 날까지는 남긴다.
  else if (money.check === 'calendar') work = !day || nowMs < Math.max(endMs, day + 2 * DAY_MS) ? 'cancel_check' : '';
  else if (running) work = DISPATCH_WORK[dispatch] || '';

  const next = [endMs, dispatch === 'waiting' ? timeMs(raw.dispatchedAt) + DISPATCH_TIMEOUT_MS + 1 : 0].filter((at) => at > nowMs);
  return {
    ...money,
    partial: isPartRefund(raw) && !money.closed,
    canDispatch: money.status === 'confirmed' && car && !over,
    ended, endMs, needsCar: car, dispatch,
    work, dispatchWork: running && Boolean(work),
    recheckAtMs: next.length ? Math.min(...next) : 0,
  };
}

/** 결제와 취소만 본 상태. 시간과 배차는 bookingState 가 더한다. */
function moneyState(raw) {
  const shown = lower(raw.adminStatus);
  // 일부만 환불한 예약은 여행이 그대로 있다. 취소하면서 일부만 돌려준 예약에도 같은 상태가 적히므로 취소 시각이 있으면 취소다.
  const real = isPartRefund(raw) ? (raw.canceledAt ? 'canceled' : 'confirmed') : lower(raw.status);
  if (CLOSED.has(real)) return { status: 'cancelled', original: 'cancelled', closed: true, check: '', canConfirm: false, sale: 'none' };
  // 실제로 받은 돈이 아직 그대로인 환불 진행 중 예약은 매출에 남기고 표시만 한다.
  if (REFUND_CHECK.has(real)) return { status: 'pending', original: 'pending', closed: false, check: 'refund', canConfirm: false, sale: 'count' };

  const operator = isOperatorEntered(raw);
  const proof = Boolean(raw.captureID || raw.captureId || raw.paypalTransactionId || raw.confirmedAt);
  const original = plain(real || (proof ? 'confirmed' : ''));
  if (!operator && (original !== 'pending' || !real)) {
    const payment = lower(raw.paymentStatus);
    const refunding = REFUND_OPEN.has(lower(raw.refundStatus)) || /refund|cancel/.test(payment)
      || (!real && Boolean(raw.refundStatus || raw.refundID || raw.refundedAt || raw.refundRequestedAt || raw.canceledAt || raw.cancelRequestedAt));
    const waiting = original !== 'pending' && PAYMENT_WAITING.test(payment);
    if (refunding || waiting) return { status: 'pending', original: 'pending', closed: false, check: refunding ? 'refund' : 'payment', canConfirm: false, sale: 'hold' };
  }
  const paid = original === 'pending' ? 'unpaid' : 'count';
  if (isCancelWord(shown)) {
    return { status: 'cancelled', original, closed: false, check: operator ? '' : 'calendar', canConfirm: false, sale: operator ? 'none' : paid };
  }
  const status = operator ? plain(shown || real) : original === 'confirmed' && shown === 'completed' ? 'completed' : original;
  return { status, original, closed: false, check: '', canConfirm: operator && status === 'pending', sale: status === 'pending' ? 'unpaid' : 'count' };
}

/** 일부만 환불했는지. 결제 화면의 [환불하기]는 일부만 돌려줘도 status 를 REFUNDED 로 적어, 적힌 금액이 받은 돈보다 뚜렷이 적은지 본다. */
function isPartRefund(raw) {
  const status = lower(raw.status);
  if (status === 'partially_refunded') return true;
  if (Number(raw.amountUSD) > 0 && Number(raw.refundedUSDTotal) >= Number(raw.amountUSD) * 0.97) return false; // 달러로 다 돌려줬다
  const paid = Number(raw.amountKRW) || 0;
  const back = Number(raw.refundedKRW) || 0;
  return status === 'refunded' && back > 0 && paid > 0 && back < paid * 0.97 && keptAmount(raw).krw > paid * 0.03;
}

/**
 * 돌려준 돈을 뺀 결제 금액. 환불 합계는 refund-ledger.js 가 쌓는다. 원화 합계가 없으면 달러 비율로 뺀다.
 * 합계가 아직 없으면 결제 화면이 적은 이번 환불액(refundedKRW)으로 뺀다.
 */
export function keptAmount(raw = {}) {
  const [usd, krw] = [Number(raw.amountUSD) || 0, Number(raw.amountKRW) || 0];
  const [backUsd, backKrw] = [Number(raw.refundedUSDTotal) || 0, Number(raw.refundedKRWTotal) || 0];
  const once = backUsd || backKrw ? 0 : Number(raw.refundedKRW) || 0;
  return {
    usd: Math.max(0, Math.round((usd - (backUsd || (krw ? (usd * (backKrw || once)) / krw : 0))) * 100) / 100),
    krw: Math.max(0, Math.round(krw - (backKrw || once || (usd ? (krw * backUsd) / usd : 0)))),
  };
}

/** 화면과 알림에 쓰는 짧은 예약번호. */
export function shortId(value) {
  const text = String(value || '').trim();
  return text.length <= 16 ? text || '-' : `${text.slice(0, 8)}…${text.slice(-5)}`;
}
