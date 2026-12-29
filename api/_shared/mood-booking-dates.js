/**
 * MOOD 예약 날짜 판단 (한국 시각). mood-book(지난 날짜·연도 오타), mood-cancel(이미 시작한 운행), mood-change(날짜 옮기기)가 같이 쓴다.
 * 화면 쪽 같은 판단은 src/lib/moodBookingDates.ts.
 */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MOOD_BOOKING_MAX_AHEAD_DAYS = 730;

function kstDateISO(nowMs) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 예약 시작 시각(KST)이 지났는가. 날짜를 읽을 수 없으면 지난 것으로 본다(돈을 돌려주지 않는 쪽). */
export function hasMoodBookingStarted(date, startTime, nowMs = Date.now()) {
  if (!DATE_RE.test(String(date || ''))) return true;
  const time = TIME_RE.test(String(startTime || '')) ? String(startTime) : '00:00';
  const startMs = Date.parse(`${date}T${time}:00+09:00`);
  return !Number.isFinite(startMs) || nowMs >= startMs;
}

export function checkMoodBookingDateRange(date, { allowPast = false, nowMs = Date.now() } = {}) {
  if (!allowPast && date < kstDateISO(nowMs)) return { ok: false, error: 'BOOKING_DATE_PAST' };
  if (date > kstDateISO(nowMs + MOOD_BOOKING_MAX_AHEAD_DAYS * 24 * 60 * 60 * 1000)) {
    return { ok: false, error: 'BOOKING_DATE_TOO_FAR' };
  }
  return { ok: true };
}

function sameSchedule(from, to) {
  return String(from.date || '').trim() === to.date && String(from.startTime || '').trim() === to.startTime;
}

/**
 * 예약 날짜·시각 옮기기 판단. 시작한 예약을 앞날로 옮기면 취소가 다시 열려 끝난 운행도 전액 돌려받게 되므로
 * 운영자만 옮긴다. 직원은 지난 날짜로도 못 옮긴다(새 예약과 같은 규칙).
 */
export function checkMoodBookingMove(from, to, { isAdmin = false, nowMs = Date.now() } = {}) {
  if (sameSchedule(from, to)) return { ok: true };
  if (!isAdmin && hasMoodBookingStarted(from.date, from.startTime, nowMs)) return { ok: false, error: 'BOOKING_ALREADY_STARTED' };
  return checkMoodBookingDateRange(to.date, { allowPast: isAdmin, nowMs });
}

/** 운행 전에 한 옮기기 제안을 운행이 시작된 뒤 확정하는 경우. 운영자가 거두고 다시 제안해야 한다. */
export function isMoodMoveProposalOutdated(from, to, proposedAtMs, nowMs = Date.now()) {
  return !sameSchedule(from, to)
    && hasMoodBookingStarted(from.date, from.startTime, nowMs)
    && !hasMoodBookingStarted(from.date, from.startTime, proposedAtMs);
}
