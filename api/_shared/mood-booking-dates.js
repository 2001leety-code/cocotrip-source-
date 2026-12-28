/**
 * MOOD 예약 날짜 판단 (한국 시각). mood-book(지난 날짜·연도 오타)과 mood-cancel(이미 시작한 운행)이 같이 쓴다.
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
