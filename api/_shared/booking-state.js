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
const REFUNDED = new Set(['refunded', 'partially_refunded']);
const REFUND_OPEN = new Set(['pending', 'failed', 'unknown']); // refundStatus 가 이 값이면 환불이 끝나지 않았다
const PAYMENT_WAITING = /await|pend|unpaid|unknown|not_captured|fail/;

const lower = (value) => String(value || '').trim().toLowerCase();
const isCancelWord = (value) => value === 'canceled' || value === 'cancelled';
const plain = (value) => (value === 'paid' ? 'confirmed' : value === 'confirmed' || value === 'completed' ? value : 'pending');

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

const kstDayStart = (ms) => Math.floor((ms + 9 * HOUR_MS) / DAY_MS) * DAY_MS - 9 * HOUR_MS;
const isDone = (raw) => lower(raw.adminStatus) === 'completed' || lower(raw.status) === 'completed';

const LENGTH_UNKNOWN = /multi[_-]?day|^charter_custom_estimate$/; // 하루가 아닐 수 있는 상품
const LONGEST_GUESS = 6; // 마지막 날을 모르면 일주일까지 여행 중일 수 있다고 본다
const LONGEST_TRIP = 14; // 이보다 먼 종료 시각은 잘못 적은 것으로 본다
const ANSWER_MS = 2 * HOUR_MS; // 여행 중에 새로 보낸 배차는 적어도 이만큼은 답을 보고 다시 부를 수 있게 남긴다

/**
 * 여행이 언제 시작해 언제 끝나는지. 시간에 관한 판정은 모두 여기서 나온다.
 * - 끝난 시각을 적어 두었으면 그것이 끝이다. 일찍 끝나면 남은 날과 남은 시간을 비우고, 길어지면 늘린다.
 * - 운행종료로 바꾼 때(completedMarkedAt)가 예정보다 이르면 그때 끝난 것이다. 남은 날과 남은 시간을 비운다.
 * - 여행 중에 새로 보낸 배차는 끝나는 때가 가까워도 답을 볼 시간은 남긴다.
 * - 어림한 끝이 지난 뒤에 새로 보낸 배차가 있으면 여행이 이어지는 것이다. 보낸 때부터 그 상품의 운행 시간만큼 늘린다.
 *   공항 이동은 비행기가 늦으면 통째로 밀리므로, 픽업 시각이 지난 뒤에 보낸 배차부터 그렇게 본다.
 * - 마지막 날(tourEndDate)은 수동 입금 예약에만 적힌다. 홈페이지 결제(capturePaypalOrder.js, cart-capture.js)와 텔레그램 빠른 예약은 적지 않는다.
 * @returns {{ first: number, last: number, maybeLast: number, endMs: number, maybeEndMs: number, longerMs: number, stopped: boolean }}
 *   first, last, maybeLast = 한국 0시(ms), 여행일을 모르면 0. last = 확실한 마지막 날, maybeLast = 여행이 이어질 수 있는 마지막 날 (길이를 알면 last 와 같다).
 *   endMs = 끝나는 때, maybeEndMs = 이때까지는 여행 중일 수 있다, longerMs = 새 배차 때문에 늘어난 끝 (없으면 0), stopped = 끝난 때를 안다
 */
function tripTime(raw = {}) {
  const recorded = timeMs(raw.actualEndAt);
  const first = dayMs(raw.tourDate);
  if (!first) return { first: 0, last: 0, maybeLast: 0, endMs: recorded, maybeEndMs: recorded, longerMs: 0, stopped: Boolean(recorded) };
  const range = bookingRange(raw);
  // 시각을 모르면 그날 밤(공항은 다음 날 새벽)까지 넉넉히 본다.
  const hours = !range ? 30 : range.estimated || isConcertVan(raw.productType) ? Math.max(24, range.end) : range.end;
  // 손님이 날짜를 바꾸면 tourDate 만 바뀌고 마지막 날은 옛 날짜로 남는다.
  const moved = Boolean(raw.lastChangeRequest) && raw.lastChangeRequest.tourDate === raw.tourDate;
  const written = moved ? 0 : dayMs(raw.tourEndDate);
  let last = Math.max(first, written);

  const lastDayOf = (ms) => {
    const day = kstDayStart(ms);
    return day > first && ms < day + (range ? range.start : 0) * HOUR_MS ? day - DAY_MS : day; // 자정을 넘겨 끝난 운행은 떠난 날의 것이다
  };
  if (recorded) {
    const day = lastDayOf(recorded);
    if (day >= first && day - first <= LONGEST_TRIP * DAY_MS) last = day;
    return { first, last, maybeLast: last, endMs: recorded, maybeEndMs: recorded, longerMs: 0, stopped: true };
  }

  const done = isDone(raw);
  const marked = done ? timeMs(raw.completedMarkedAt) : 0;
  if (marked > first && marked < last + hours * HOUR_MS) {
    last = Math.max(first, Math.min(last, lastDayOf(marked)));
    return { first, last, maybeLast: last, endMs: marked, maybeEndMs: marked, longerMs: 0, stopped: true };
  }
  const oneDay = !moved && raw.tourEndDate === '' && !/multi/.test(lower(raw.productType)); // 수동 입금 예약의 빈 칸은 하루짜리라는 뜻
  const unknown = !done && !oneDay && written < first && LENGTH_UNKNOWN.test(lower(raw.productType));
  const guessLast = first + LONGEST_GUESS * DAY_MS;
  const sent = done ? 0 : timeMs(raw.dispatchedAt);
  if (unknown && sent >= last + hours * HOUR_MS && sent < guessLast + DAY_MS) last = kstDayStart(sent); // 그날도 여행 중이라 새로 보냈다
  const maybeLast = unknown ? guessLast : last;
  const planned = last + hours * HOUR_MS;
  const lateFrom = range && lower(raw.productType).startsWith('airport') ? last + range.start * HOUR_MS : planned;
  const longerMs = sent >= lateFrom && sent < planned + DAY_MS ? Math.max(planned, sent + (range ? range.end - range.start : 2) * HOUR_MS)
    : sent < planned && sent + ANSWER_MS > planned ? sent + ANSWER_MS : 0;
  const endMs = longerMs || planned;
  return { first, last, maybeLast, endMs, maybeEndMs: Math.max(endMs, maybeLast + hours * HOUR_MS), longerMs, stopped: false };
}

/** 여행이 걸치는 날 (tripTime 참고). */
export function tripDays(raw = {}) {
  const { first, last, maybeLast } = tripTime(raw);
  return { first, last, maybeLast };
}

/** 한국 날짜 글자 (YYYY-MM-DD). */
export const kstDate = (ms) => new Date(ms + 9 * HOUR_MS).toISOString().slice(0, 10);

/**
 * 예약이 날마다 차지하는 시간. 배차 시간표의 막대와 겹침 검사, 캘린더의 날짜 칸이 이것을 쓴다.
 * @returns {{ date: string, start: number, end: number, noTime: boolean, estimated: boolean, guess: boolean }[]}
 *   start, end = 그날 0시부터 센 시 (자정을 넘기면 24보다 크다). noTime = 시각을 몰라 놓을 수 없다, guess = 이날도 여행 중인지 모른다
 *   시각을 모르는 어제 예약이 아직 끝나지 않았으면 오늘도 한 칸을 준다. 밤 비행기면 지금 운행 중일 수 있다.
 */
export function tripSpans(raw = {}, nowMs = Date.now()) {
  const { first, last, maybeLast, endMs, longerMs, stopped } = tripTime(raw);
  if (!first) return [];
  const range = bookingRange(raw);
  const spans = [];
  for (let day = first; day <= maybeLast; day += DAY_MS) {
    const span = { date: kstDate(day), start: 0, end: 0, noTime: !range, estimated: false, guess: day > last };
    if (range) {
      const until = (endMs - day) / HOUR_MS;
      Object.assign(span, { start: range.start, end: range.end, estimated: range.estimated });
      if (day === last && stopped) span.end = Math.max(range.start + 0.25, until);
      else if (day === last && longerMs) span.end = Math.max(range.end, until);
    }
    spans.push(span);
  }
  const today = kstDayStart(nowMs);
  if (!range && !isDone(raw) && today === last + DAY_MS && nowMs < endMs) spans.push({ date: kstDate(today), start: 0, end: 0, noTime: true, estimated: false, guess: false });
  return spans;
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

/**
 * 지금 적힌 기사가 마지막 요청을 정말 수락했는지. 텔레그램 배차 명령은 다시 보내도 앞의 수락 기록을 지우지 않는다. 같은 기사여도 마찬가지다.
 * 보낸 시각은 보낸 뒤에 적히므로, 받자마자 누른 수락보다 몇 초 늦을 수 있다. 여러 기사에게 한꺼번에 보내면 다 보낸 뒤에 적혀 더 늦는다.
 * 사람이 수락을 보고 다시 요청하는 데 걸리는 시간보다는 짧게 둔다. 틀리면 옛 수락을 믿고 기사가 안 오는 것보다 한 번 더 묻는 편이 낫다.
 */
function acceptanceHolds(raw) {
  if (raw.dispatchedDriverId && raw.driverChatId && String(raw.dispatchedDriverId) !== String(raw.driverChatId)) return false;
  const [accepted, sent] = [timeMs(raw.acceptedAt), timeMs(raw.dispatchedAt)];
  const sentToMany = raw.dispatchBroadcast && Math.abs(timeMs(raw.dispatchBroadcast.attemptedAt) - sent) < 1000;
  return !(accepted && sent && sent > accepted + (sentToMany ? 20 : 3) * 1000);
}

/**
 * 기사에게 마지막으로 보낸 뒤 손님이 여행 날짜나 항공편을 바꿨는지. 손님의 변경은 기사에게 가지 않으므로(modifyBooking.js) 기사는 옛 날짜로 알고 있다.
 * 나중에 수락했어도 기사가 받은 글은 옛 내용이라 보낸 때와 견준다.
 */
function changesAfterSent(raw) {
  const told = timeMs(raw.dispatchedAt) || timeMs(raw.acceptedAt);
  if (!told || !Array.isArray(raw.modifications)) return [];
  return raw.modifications.filter((change) => change && change.changes && (change.changes.tourDate || change.changes.airport) && timeMs(change.at) > told);
}

/**
 * 기사들이 알고 있는 여행 날짜, 이른 것부터. 손님이 날짜를 뒤로 옮겨도 기사는 이 날 나오므로, 급한 정도는 새 날짜가 아니라 이 날짜로 잰다.
 * 바뀐 내용으로 다시 보냈어도 못 갔거나 답이 없으면 앞서 맡은 기사는 여전히 옛 날짜로 안다(earlierDriver, admin-update-booking.js 가 적는다).
 */
export function driverKnownDates(raw = {}) {
  const moved = changesAfterSent(raw).find((change) => change.changes.tourDate);
  const accepted = lower(raw.dispatchStatus) === 'accepted' && acceptanceHolds(raw);
  const dates = [(moved && moved.changes.tourDate.from) || raw.tourDate, !accepted && raw.earlierDriver && raw.earlierDriver.date].filter(Boolean).map((date) => String(date).slice(0, 10));
  return [...new Set(dates)].sort();
}
/** 그 날짜들 가운데 오늘부터 가장 가까운 날. 여행을 앞당긴 예약은 앞서 맡은 기사가 더 늦은 옛 날짜에 나온다. */
export function driverKnownDate(raw = {}, today = '') {
  const dates = driverKnownDates(raw);
  return dates.find((date) => date >= today) || dates[0] || '';
}

/** 다시 배차하기 전에 이 여행을 이미 알고 있던 기사와 그 기사가 아는 날짜. 없으면 null. 이름 없이 번호만 적힌 예약도 있다. */
export function earlierDriverOf(raw = {}) {
  const { name, chatId } = assignedDriver(raw);
  return KNOWS_TRIP.includes(dispatchProgress(raw)) ? { name, chatId, date: driverKnownDate(raw) } : raw.earlierDriver || null;
}
/**
 * 취소를 알려야 하는 기사들의 이름. 새 기사에게 보내지 못했거나 거절당했으면 앞서 맡은 기사만 안다.
 * @param {{ chatId: string, name: string }[]} [drivers] 번호만 적힌 기사의 이름을 찾을 기사 목록
 */
export function driversToTell(raw = {}, drivers = []) {
  const progress = dispatchProgress(raw);
  const people = [progress !== 'accepted' && raw.earlierDriver, KNOWS_TRIP.includes(progress) && assignedDriver(raw)].filter(Boolean);
  const named = people.map(({ name, chatId }) => ({ id: String(chatId || ''), name: name || (drivers.find((d) => chatId && String(d.chatId) === String(chatId)) || {}).name || (chatId ? `번호 ${chatId}` : '') })).filter(({ name }) => name);
  const [first, second] = named;
  // 이름이 같아도 번호가 다르면 다른 사람이다. 한 사람에게만 알리고 끝내지 않게 번호를 붙인다.
  if (second && first.name === second.name) return first.id && second.id && first.id !== second.id ? named.map(({ id, name }) => `${name}(번호 ${id})`).join(', ') : first.name;
  return named.map(({ name }) => name).join(', ');
}
const KNOWS_TRIP = ['accepted', 'assigned', 'waiting', 'no_answer', 'changed'];

/**
 * 배차가 어디까지 갔는지. 기사 이름이 적혀 있어도 기사가 받지 못했거나 거절했거나 옛 날짜로 알고 있으면 배차된 것이 아니다.
 * @returns {'none' | 'failed' | 'rejected' | 'changed' | 'waiting' | 'no_answer' | 'accepted' | 'assigned'}
 *   assigned = 운영자가 기사를 직접 적은 예약 (앱에서 보낸 기록이 없다)
 */
export function dispatchProgress(raw = {}, nowMs = Date.now()) {
  const recorded = lower(raw.dispatchStatus);
  if (recorded === 'rejected') return 'rejected';
  if (recorded === 'send_failed') return 'failed';
  if (changesAfterSent(raw).length) return 'changed';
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
  trip_changed: { action: '바뀐 내용으로 다시 배차', note: '바뀐 날짜나 항공편을 기사가 모름' },
  driver_cancel: { action: '취소를 기사에게 알리기', note: '취소를 기사에게 알렸는지 확인' },
  end_check: { action: '여행 마지막 날 확인', note: '마지막 날 확인 필요' },
});
const DISPATCH_WORK = { none: 'no_driver', failed: 'send_failed', rejected: 'rejected', no_answer: 'no_answer', changed: 'trip_changed' };

/**
 * @param {Record<string, any>} [raw] bookings 문서
 * @param {number} [nowMs]
 * @returns {{
 *   status: 'pending' | 'confirmed' | 'completed' | 'cancelled',
 *   original: 'pending' | 'confirmed' | 'completed' | 'cancelled',
 *   closed: boolean,
 *   check: '' | 'calendar' | 'refund' | 'payment',
 *   refund: '' | 'due' | 'unsure' | 'failed', partial: boolean,
 *   canConfirm: boolean, canDispatch: boolean,
 *   sale: 'count' | 'unpaid' | 'hold' | 'none',
 *   ended: boolean, endMs: number, stillMs: number, mayContinue: boolean, needsCar: boolean,
 *   dispatch: ReturnType<typeof dispatchProgress>,
 *   works: (keyof typeof BOOKING_WORK)[], work: '' | keyof typeof BOOKING_WORK, dispatchWork: '' | keyof typeof BOOKING_WORK,
 *   recheckAtMs: number }}
 *   status = 보여 줄 상태, original = 캘린더 표시를 지웠을 때의 상태, closed = 실제로 취소·환불돼 여행이 없음,
 *   check = 사람이 확인할 것 (calendar: 캘린더에서만 취소, refund: 취소·환불이 끝나지 않음, payment: 결제 기록이 서로 어긋남),
 *   refund = 돌려줄 돈 (due: 환불이 끝났다는 기록이 없다, unsure: 전액인지 일부인지 모른다, failed: 환불이 실패해 돈이 나가지 않았다). 여행이 취소됐는지와 따로 본다.
 *     failed 이면서 check 가 refund 면 여행을 하는지도 모르고, check 가 비어 있으면 여행은 그대로이고 돈만 남았다,
 *   partial = 일부만 환불하고 여행은 그대로,
 *   canConfirm = 캘린더에서 확정으로 바꿔도 되는 예약,
 *   canDispatch = 기사에게 보내도 되는 예약. 끝나는 때는 어림이라, 늦은 비행기나 길어진 여행에 기사를 바꿀 수 있게 하루 더 열어 둔다,
 *   sale = 매출로 셀지 (unpaid: 돈을 받은 적 없음, hold: 확인 전이라 보류, none: 취소·환불됨),
 *   ended = 운행이 끝남. 마지막 날을 모르는 여행은 일주일이 지나야 끝난 것이다, endMs = 확실히 여행 중인 마지막 때 (여행일을 모르면 0),
 *   mayContinue = 마지막 날을 모르는 여행이 떠난 뒤인데 할 일이 남았다. 오늘까지 날마다 보여야 한다,
 *   stillMs = 이때까지는 오늘 일정에 남긴다 (끝났거나 취소됐으면 0),
 *   works = 지금 할 일 전부, work = 그중 첫째, dispatchWork = 그중 배차에 관한 것,
 *   recheckAtMs = 새 자료가 없어도 시간이 지나 판정이 바뀌는 다음 때 (없으면 0)
 */
export function bookingState(raw = {}, nowMs = Date.now()) {
  const { first, endMs, maybeEndMs } = tripTime(raw);
  const money = moneyState(raw);
  const ended = money.status === 'completed' || Boolean(maybeEndMs && nowMs >= maybeEndMs);
  const car = needsCar(raw);
  const dispatch = dispatchProgress(raw, nowMs);
  const over = timeMs(raw.actualEndAt) ? nowMs >= endMs : Boolean(endMs) && nowMs >= maybeEndMs + DAY_MS;

  // 마지막 날을 모르는 여행은 첫날이 지나면 배차가 급한지 끝난 여행인지 알 수 없다. 사라지게 두지 않고 마지막 날을 묻는다.
  const unsettled = money.status === 'confirmed' && !ended && car ? DISPATCH_WORK[dispatch] || '' : '';
  const dispatchWork = unsettled && endMs && nowMs >= endMs ? 'end_check' : unsettled;
  const works = [];
  if (money.check === 'refund' || money.refund) works.push('refund_check');
  if (money.check === 'payment') works.push('payment_check');
  // 지난 여행의 취소 표시는 되돌릴 일이 아니라 뺀다. 여행 다음 날까지는 남긴다.
  if (money.check === 'calendar' && (!first || nowMs < Math.max(maybeEndMs, first + 2 * DAY_MS))) works.push('cancel_check');
  if (dispatchWork) works.push(dispatchWork);
  // 손님이 취소하거나 환불해도 맡은 기사에게 따로 가는 알림은 없다. 여행이 끝났을 때까지, 사람이 알렸다고 적기 전에는 할 일로 남긴다.
  // 날짜를 옮긴 뒤 취소했으면 기사는 옛 날짜에 나온다. 둘 가운데 늦은 날까지 둔다.
  const earlierMs = raw.earlierDriver && dispatch !== 'accepted' ? dayMs(raw.earlierDriver.date) : 0;
  const driverComesMs = Math.max(endMs, dayMs(driverKnownDate(raw)) + DAY_MS, earlierMs ? earlierMs + DAY_MS : 0);
  const canceled = money.closed || (money.status === 'cancelled' && !money.check); // 직접 넣은 예약은 캘린더에서 취소한 것이 실제 취소다
  if (canceled && car && !raw.driverCancelToldAt && endMs && nowMs < driverComesMs && (KNOWS_TRIP.includes(dispatch) || raw.earlierDriver)) works.push('driver_cancel');
  // 여행을 앞당긴 뒤 새 배차를 보내지 못한 채 여행이 끝나도, 앞서 맡은 기사는 나중인 옛 날짜에 나온다.
  else if (ended && !canceled && car && !raw.driverCancelToldAt && String(raw.earlierDriver && raw.earlierDriver.date).slice(0, 10) > String(raw.tourDate).slice(0, 10) && earlierMs && nowMs < driverComesMs) works.push('driver_cancel');

  const mayContinue = !money.closed && !ended && Boolean(endMs) && nowMs >= endMs && works.length > 0;
  const next = [endMs, maybeEndMs, works.includes('driver_cancel') ? driverComesMs : 0, dispatch === 'waiting' ? timeMs(raw.dispatchedAt) + DISPATCH_TIMEOUT_MS + 1 : 0].filter((at) => at > nowMs);
  return {
    ...money,
    canDispatch: money.status === 'confirmed' && car && !over,
    ended, endMs, stillMs: ended || money.closed ? 0 : mayContinue ? maybeEndMs : endMs, mayContinue, needsCar: car, dispatch,
    works, work: works[0] || '', dispatchWork,
    recheckAtMs: next.length ? Math.min(...next) : 0,
  };
}

/**
 * 결제와 취소만 본 상태. 시간과 배차는 bookingState 가 더한다.
 * 여행이 취소됐는지와 돈을 다 돌려줬는지를 따로 본다. 취소는 끝났는데 환불이 안 끝난 예약, 일부만 환불하고 여행은 그대로인 예약이 있다.
 * 모르는 것은 어림해서 취소나 매출로 만들지 않고 사람에게 묻는다. 여행을 하는지(trip)와 돈이 끝났는지(money)는 다른 물음이라 답도 따로 적는다.
 * 돌려주겠다고 적은 금액(refundedKRW)은 요청일 뿐이다. 끝났다는 기록이나 사람의 확인이 있어야 돌려준 돈이 된다.
 */
function moneyState(raw) {
  const [written, shown] = [lower(raw.status), lower(raw.adminStatus)];
  const { trip, money } = refundAnswer(raw);
  const due = !money && ((REFUND_CHECK.has(written) && written.startsWith('refund_')) || refundIsOpen(raw));
  const closed = { status: 'cancelled', original: 'cancelled', closed: true, check: due ? 'refund' : '', refund: due ? 'due' : '', partial: false, canConfirm: false, sale: 'none' };
  const waitFor = (check, sale, refund = '') => ({ status: 'pending', original: 'pending', closed: false, check, refund, partial: false, canConfirm: false, sale });

  // 취소가 끝난 예약. 취소한 뒤 환불이 실패하면 상태만 REFUND_FAILED 로 바뀐다. 여행은 없고 돈만 남을 수 있다.
  if ((CLOSED.has(written) && written !== 'refunded') || (raw.canceledAt && (REFUNDED.has(written) || written.startsWith('refund_')))) return closed;

  // 결과를 모르는 환불이나 취소. 상태 칸이 무엇이든, 앞서 끝난 환불이 있든 없든 똑같이 묻는다. 사람이 여행을 한다고 답하기 전에는 배차하지 않는다.
  let kept = null; // 여행은 그대로이고 환불 이야기만 있는 예약이면 그 돈 상태
  const failed = written === 'refund_failed' || (lower(raw.refundStatus) === 'failed' && refundIsOpen(raw));
  const returned = Boolean(refundAmount(raw)); // 실제로 돌려준 돈이 있는지. 처리 중인 금액은 세지 않는다
  if (failed || REFUND_CHECK.has(written) || (refundIsOpen(raw) && (refundTotal(raw) || !REFUNDED.has(written)))) {
    if (trip === 'off') return closed;
    const kind = failed ? 'failed' : 'due';
    const small = failed && !refundTotal(raw) && refundAmount(raw, Number(raw.refundedKRW)) === 'part'; // 일부만 돌려주려던 것이면 여행은 그대로다
    if (trip !== 'on' && !small) return { ...waitFor('refund', failed || REFUND_CHECK.has(written) || refundTotal(raw) ? 'count' : 'hold', kind), partial: returned };
    kept = { refund: due ? kind : '', partial: returned }; // 여행을 하기로 했어도 돌려줄 돈은 따로 남는다
  } else if (REFUNDED.has(written) || (refundTotal(raw) && ['confirmed', 'completed'].includes(written))) {
    // 취소하면서 일부만 돌려준 예약에도, 결제 화면에서 일부만 환불한 예약에도 같은 상태가 적힌다. 금액으로 가른다.
    const known = refundAmount(raw, Number(raw.refundedKRW));
    const amount = written === 'refunded' ? known || (hasRefundNumber(raw) ? 'unsure' : 'full') : known === 'full' ? 'full' : 'part'; // 페이팔이 일부라고 했으면 일부다
    if (amount === 'full' || (amount === 'unsure' && trip === 'off')) return closed;
    if (amount === 'unsure' && trip !== 'on') return waitFor('refund', 'hold', 'unsure');
    kept = { refund: due ? 'due' : '', partial: !due || returned };
  }

  const real = kept && written !== 'completed' ? 'confirmed' : written;
  const operator = isOperatorEntered(raw);
  const proof = Boolean(raw.captureID || raw.captureId || raw.paypalTransactionId || raw.confirmedAt);
  const original = plain(real || (proof ? 'confirmed' : ''));
  if (!operator && !kept && (original !== 'pending' || !real)) {
    const payment = lower(raw.paymentStatus);
    const refunding = due || /refund|cancel/.test(payment)
      || (!real && Boolean(raw.refundStatus || raw.refundID || raw.refundedAt || raw.refundRequestedAt || raw.canceledAt || raw.cancelRequestedAt));
    if (refunding && trip === 'off') return closed;
    if (refunding && trip !== 'on') return waitFor('refund', 'hold', 'due');
    if (refunding && original !== 'pending') kept = { refund: money ? '' : 'due', partial: false }; // 여행을 하기로 했어도 돌려줄 돈은 따로 남는다
    if (!refunding && original !== 'pending' && PAYMENT_WAITING.test(payment)) return waitFor('payment', 'hold');
  }
  const rest = { closed: false, refund: '', partial: false, ...kept };
  const paid = original === 'pending' ? 'unpaid' : 'count';
  if (isCancelWord(shown)) {
    return { ...rest, status: 'cancelled', original, check: operator ? '' : 'calendar', canConfirm: false, sale: operator ? 'none' : paid };
  }
  const status = operator ? plain(shown || real) : original === 'confirmed' && shown === 'completed' ? 'completed' : original;
  return { ...rest, status, original, check: '', canConfirm: operator && status === 'pending', sale: status === 'pending' ? 'unpaid' : 'count' };
}

const refundTotal = (raw) => Number(raw.refundedUSDTotal) > 0 || Number(raw.refundedKRWTotal) > 0; // 페이팔이 끝났다고 알린 환불만 쌓인다 (refund-ledger.js)
const hasRefundNumber = (raw) => refundTotal(raw) || Number(raw.refundedKRW) > 0;

/** 환불 기록의 지금 모양. 이 가운데 하나라도 바뀌면 새 환불이거나 새 결과다. 시각은 화면마다 읽는 정밀도가 달라 초까지만 본다. */
const refundStamp = (raw) => JSON.stringify([
  ...['status', 'paymentStatus', 'refundStatus', 'refundSource', 'refundID', 'lastRefundId', 'refundedKRW', 'refundedUSDTotal', 'refundedKRWTotal'].map((key) => String(raw[key] || '')),
  ...['canceledAt', 'cancelRequestedAt', 'cancelClaimedAt', 'refundFailedAt', 'refundedAt'].map((key) => Math.floor(timeMs(raw[key]) / 1000)),
]);

/**
 * 캘린더에서 사람이 고른 답. 답할 때 보던 환불 기록과 지금 기록이 같을 때만 쓴다. 앞 환불의 확인이 다음 환불을 끝낸 것으로 만들지 않게 한다.
 * @returns {{ trip: '' | 'on' | 'off', money: '' | 'done' | 'none' }} trip = 여행을 하는지, money = 돌려줬는지(done) 돌려주지 않기로 했는지(none)
 */
function refundAnswer(raw) {
  if (!raw.refundCheckedFor || raw.refundCheckedFor !== refundStamp(raw)) return { trip: '', money: '' };
  return { trip: lower(raw.tripCheck), money: lower(raw.refundCheck) };
}

/** 고른 답을 예약에 적을 칸. 같은 환불에 앞서 고른 답은 남기고, 옛 환불에 고른 답은 지운다. */
export function refundAnswerFields(raw = {}, choice = {}) {
  const { trip, money } = { ...refundAnswer(raw), ...choice };
  return { tripCheck: trip, refundCheck: money, refundCheckedFor: refundStamp(raw) };
}

/** 환불이 실패한 뒤에 돌려준 기록이 새로 생겼는지. 그 돈이 실패한 환불을 다시 보낸 것인지는 알 수 없어 할 일에는 남기고 설명만 바꾼다. */
export function returnedAfterFailure(raw = {}) {
  return refundTotal(raw) && Boolean(timeMs(raw.refundFailedAt)) && timeMs(raw.refundedAt) > timeMs(raw.refundFailedAt);
}

/** 마지막 환불이 실패한 채인지. 그 뒤에 결제 화면에서 손으로 돌려줬다고 적었으면 아니다. */
function refundFailed(raw) {
  if (lower(raw.status) === 'refund_failed') return true;
  return lower(raw.refundStatus) === 'failed' && !(lower(raw.refundSource) === 'manual' && timeMs(raw.refundedAt) > timeMs(raw.refundFailedAt));
}

/**
 * 환불을 시작했는데 끝났다는 기록이 없는지. 페이팔이 환불 완료를 알리면 합계와 refundEvents 가 쌓이고 refundStatus 는 옛 값으로 남는다.
 * 앞서 끝난 다른 환불의 합계나 이번에 돌려주겠다고 적은 금액만 보고 이번 환불도 끝났다고 하지 않는다. 실패는 모두 돌려줬거나 사람이 확인해야 끝난다.
 */
function refundIsOpen(raw) {
  if (lower(raw.refundSource) === 'manual-pending') return !(refundTotal(raw) && timeMs(raw.refundedAt) >= timeMs(raw.canceledAt));
  const last = lower(raw.refundStatus);
  if (!REFUND_OPEN.has(last) || refundAmount(raw, 0) === 'full') return false;
  if (last === 'failed') return refundFailed(raw);
  // 합계는 앞선 환불의 것일 수 있다. 이번 환불 번호가 끝난 기록에 있어야 끝난 것이다.
  if (raw.refundID && refundTotal(raw)) return !(raw.refundEvents && raw.refundEvents[raw.refundID]) && raw.lastRefundId !== raw.refundID;
  return true; // 어느 환불이 끝난 것인지 가릴 번호가 없다. 앞 환불의 합계만 보고 끝났다고 하지 않는다
}

/**
 * 돌려준 돈이 받은 돈의 전부인지. 페이팔이 알려 준 달러 합계를 먼저 믿고, 없으면 결제 화면에서 적은 원화를 본다.
 * 비율로 자르지 않는다. 15만 원에서 14만 7천 원을 돌려주고도 여행은 그대로일 수 있다.
 * 차이가 1달러가 안 되거나 환율로 바꾼 원화만 있어 가릴 수 없으면 사람이 정한다.
 * @param {number} [typedKrw] 결제 화면에서 적은 원화. 비우면 실제로 돌려준 것만 본다. 얼마를 돌려주려 했는지 볼 때는 적힌 금액을 넘긴다
 * @returns {'' | 'full' | 'part' | 'unsure'} '' = 금액 기록이 없다
 */
function refundAmount(raw, typedKrw = returnedOnce(raw)) {
  if (raw.fullRefundProof) return 'full';
  const cents = (value) => Math.round((Number(value) || 0) * 100);
  const [paidUsd, backUsd] = [cents(raw.amountUSD), cents(raw.refundedUSDTotal)];
  const [paidKrw, totalKrw] = [Number(raw.amountKRW) || 0, Number(raw.refundedKRWTotal) || 0];
  if (paidUsd > 0 && backUsd > 0) return backUsd >= paidUsd ? 'full' : paidUsd - backUsd < 100 ? 'unsure' : 'part';
  if (paidKrw > 0 && totalKrw > 0) return totalKrw > paidKrw * 0.9 ? 'unsure' : 'part'; // 받은 달러를 모르는 옛 예약. 합계는 그날 환율로 바꾼 값이다
  if (paidKrw > 0 && typedKrw > 0) return typedKrw >= paidKrw ? 'full' : 'part';
  return '';
}

/** 결제 화면에서 적은 금액 가운데 실제로 돌려준 돈. 처리 중이거나 실패한 환불은 사람이 돌려줬다고 확인하기 전까지 0 이다. */
const returnedOnce = (raw) => ((refundIsOpen(raw) || refundFailed(raw)) && refundAnswer(raw).money !== 'done' ? 0 : Number(raw.refundedKRW) || 0);

/**
 * 돌려준 돈을 뺀 결제 금액. 환불 합계는 refund-ledger.js 가 쌓는다. 원화 합계가 없으면 달러 비율로 뺀다.
 * 합계가 아직 없으면 결제 화면이 적은 이번 환불액(refundedKRW)으로 뺀다. 그 환불이 끝나지 않았으면 빼지 않는다.
 */
export function keptAmount(raw = {}) {
  const [usd, krw] = [Number(raw.amountUSD) || 0, Number(raw.amountKRW) || 0];
  const [backUsd, backKrw] = [Number(raw.refundedUSDTotal) || 0, Number(raw.refundedKRWTotal) || 0];
  const once = refundTotal(raw) ? 0 : returnedOnce(raw);
  return {
    usd: Math.max(0, Math.round((usd - (backUsd || (krw ? (usd * (backKrw || once)) / krw : 0))) * 100) / 100),
    krw: Math.max(0, Math.round(krw - (backKrw || once || (usd ? (krw * backUsd) / usd : 0)))),
  };
}

const STATUS_TEXT = { pending: '대기', confirmed: '확정', completed: '운행종료', cancelled: '취소' };
const CHECK_WORK = { calendar: 'cancel_check', refund: 'refund_check', payment: 'payment_check' };

/** 예약 옆에 붙는 상태 이름. 화면마다 status 칸을 따로 풀어 쓰지 않고 이 말을 쓴다. */
export function bookingLabel(state) {
  return state.check || state.refund ? BOOKING_WORK[CHECK_WORK[state.check || 'refund']].note : `${STATUS_TEXT[state.status]}${state.partial ? ' · 일부 환불' : ''}`;
}

/** 입금 목록(pending_bookings)의 예약을 같은 판정으로 읽는다. 금액과 날짜 칸의 이름만 다르다. 연결된 bookings 가 있으면 그쪽을 읽어야 한다. */
export function pendingAsBooking(raw = {}) {
  return { ...raw, amountUSD: raw.amountUSD || raw.priceUSD, amountKRW: raw.amountKRW || raw.priceKRW, tourDate: raw.tourDate || raw.dateStart || '', tourEndDate: raw.dateEnd || '' };
}

const REFUND_TRACES = ['refundStatus', 'refundSource', 'refundID', 'lastRefundId', 'refundEvents', 'refundedKRW', 'refundedUSDTotal', 'refundedKRWTotal', 'canceledAt', 'refundFailedAt', 'refundedAt'];
const LAST_REFUND = ['refundStatus', 'refundSource', 'refundID', 'refundFailedAt'];

/**
 * 입금 목록과 이어진 실제 예약을 한 예약으로 읽는다. 페이팔 알림은 두 곳을 한 트랜잭션으로 적는다 (refund-ledger.js).
 * 관리자 환불과 취소(admin-booking-action.js)만 입금 목록, 실제 예약 순서로 따로 적어서, 그 사이에 끊기면 한쪽에만 남는다. 그 예약을 '확정' 으로 지나치지 않게 하는 것이 전부다.
 * 실제 예약에 환불과 취소 흔적이 전혀 없으면 입금 목록의 환불 기록을 얹어 읽는다. 환불 없이 취소로만 적혔으면 확인하게 한다.
 * 실제 예약에도 흔적이 있으면 그쪽이 맞되, 실제 예약이 모르는 새 환불이 입금 목록에서 안 끝났으면 그 환불을 얹는다. 사람이 고른 답은 이렇게 합친 모양에 대해 적힌다.
 */
export function withPendingRefund(booking = {}, pending = {}) {
  const own = moneyState(booking);
  const merged = mergedRefund(booking, pending, own);
  // 입금 전이던 예약은 '여행은 그대로' 라고 답해도 입금 전이다. 그 답이 입금 확인을 대신하지 않게 한다.
  return merged !== booking && own.original === 'pending' && ['', 'calendar'].includes(own.check) && refundAnswer(merged).trip === 'on' ? booking : merged;
}

function mergedRefund(booking, pending, own) {
  const copy = moneyState(pendingAsBooking(pending));
  if (lower(pending.status) === 'awaiting_verification' || !(copy.closed || copy.check || copy.refund || copy.partial)) return booking;
  // 어느 쪽이 맞는지 모른다. 취소나 확정으로 정하지 않고 사람에게 묻는다. 마지막으로 취소한 때를 함께 옮겨, 앞선 취소에 한 답이 다음 취소에 쓰이지 않게 한다.
  const canceledMs = Math.max(timeMs(pending.canceledAt), timeMs(pending.cancelRequestedAt), timeMs(pending.cancelClaimedAt)) || timeMs(pending.updatedAt);
  const asked = { ...booking, status: 'CANCEL_REQUESTED', cancelRequestedAt: canceledMs ? new Date(canceledMs).toISOString() : null };
  const moneyBack = lower(pending.status).startsWith('refund') || lower(pending.status) === 'partially_refunded' || REFUND_TRACES.some((key) => key !== 'canceledAt' && pending[key]);
  const clean = ['confirmed', 'completed', ''].includes(lower(booking.status)) && !REFUND_TRACES.some((key) => booking[key]);
  if (clean) return moneyBack ? { ...booking, ...Object.fromEntries(['status', ...REFUND_TRACES].filter((key) => pending[key] != null).map((key) => [key, pending[key]])) } : asked;
  const known = [booking.refundID, booking.lastRefundId, ...Object.keys(booking.refundEvents || {})];
  // 환불 실패 알림은 번호를 새로 적지 않는다. 아는 번호여도 실패한 때가 더 늦으면 새 소식이다.
  const newer = pending.refundID && known.includes(pending.refundID) ? timeMs(pending.refundFailedAt) > lastRefundMs(booking) : Boolean(pending.refundID) || lastRefundMs(pending) > lastRefundMs(booking);
  if ((copy.check === 'refund' || copy.refund) && newer && LAST_REFUND.some((key) => pending[key])) return { ...booking, ...Object.fromEntries(LAST_REFUND.map((key) => [key, pending[key] || ''])) };
  const canceled = lower(pending.status) !== 'refunded' || lastRefundMs(pending) > lastRefundMs(booking); // 환불 상태만 남은 옛 줄은 이미 아는 환불일 수 있다
  return (copy.closed || CANCEL_ASKED.has(lower(pending.status))) && canceled && !own.closed && !own.check && !own.refund ? asked : booking;
}
const CANCEL_ASKED = new Set(['cancel_requested', 'canceling', 'cancelling']);
const lastRefundMs = (raw) => Math.max(timeMs(raw.canceledAt), timeMs(raw.refundFailedAt), timeMs(raw.refundedAt));

/** 입금 목록에서 취소나 환불 이야기가 있는 줄을 고르는 상태 말. */
export const REFUND_COPY_WORDS = ['REFUNDED', 'PARTIALLY_REFUNDED', 'REFUND_FAILED', 'REFUND_UNKNOWN', 'REFUND_PENDING', 'REFUND_REQUESTED', 'CANCELING', 'CANCEL_REQUESTED', 'CANCELED', 'CANCELLED'];

/**
 * 그 줄들을 이어진 실제 예약의 번호로 찾을 수 있게 한다. 예약을 읽는 곳은 화면이든 알림이든 이것과 withPendingRefund 로 두 기록을 함께 읽는다.
 * @param {{ id: string, data: Record<string, any> }[]} pendings
 * @returns {Map<string, { id: string, data: Record<string, any> }>}
 */
export const refundCopies = (pendings) => new Map(pendings.flatMap((row) => linkedBookingIds(row.id, row.data).map((id) => [id, row])));

/** 확인창을 띄운 사이 예약이 바뀌었는지 견주는 값. 다르면 누른 사람이 본 예약이 아니다. */
export function bookingStamp(raw = {}) {
  return JSON.stringify([refundStamp(raw), ...['adminStatus', 'paymentStatus', 'tripCheck', 'refundCheck', 'refundCheckedFor'].map((key) => String(raw[key] || ''))]);
}

/** 손님이 따로 바꿀 수 있는 편명, 터미널, 짐 (modifyBooking.js). */
const flightText = (airport) => {
  const { terminal, flightNumber, luggage } = airport && typeof airport === 'object' ? airport : { flightNumber: airport };
  const { small, medium, large } = luggage || {};
  return [terminal, flightNumber, small, medium, large].map((value) => String(value || '')).join('/');
};

/** 배차 창을 연 뒤 기사에게 갈 내용이 바뀌었는지 견주는 값. 보낸 사람이 못 본 날짜나 메모가 기사에게 가지 않게 화면과 서버가 함께 쓴다. */
export function dispatchStamp(raw = {}) {
  return JSON.stringify(['tourDate', 'tourEndDate', 'tourTime', 'pickupTime', 'tourDuration', 'product', 'productType', 'paxCount', 'pickupLocation', 'dropoffLocation', 'memo', 'dispatchMemo'].map((key) => String(raw[key] || '').trim())
    .concat(flightText(raw.airport))
    .concat(String(raw.driverChatId || raw.driver || raw.driverName || ''))); // 다른 기기에서 기사를 먼저 바꿨을 수도 있다
}

/** 입금 목록의 예약과 이어지는 실제 예약(bookings)의 번호들. 앞의 것부터 찾는다. */
export const linkedBookingIds = (id, pending = {}) => [...new Set([pending.paypalTransactionId, id].map((value) => String(value || '').trim()).filter((value) => value && !value.includes('/')))];

/** 매출로 세지 않은 새 예약을 까닭별로 적는다. 없으면 빈 글자. 아침 글과 화면이 같은 말을 쓴다. */
export function uncountedText(uncounted) {
  const { check = 0, unpaid = 0, canceled = 0, deposit = 0, mood = 0 } = uncounted || {};
  return [[deposit, '입금 확인 대기'], [mood, 'MOOD'], [check, '결제·환불 확인 필요'], [unpaid, '입금 전'], [canceled, '취소·환불']].filter(([count]) => count > 0).map(([count, why]) => `${why} ${count}건`).join(' · ');
}

/** 화면과 알림에 쓰는 짧은 예약번호. */
export function shortId(value) {
  const text = String(value || '').trim();
  return text.length <= 16 ? text || '-' : `${text.slice(0, 8)}…${text.slice(-5)}`;
}
