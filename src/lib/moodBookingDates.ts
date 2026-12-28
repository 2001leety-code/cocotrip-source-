/** 예약 시작 시각(한국)이 지났는가. 서버 판단은 api/_shared/mood-booking-dates.js 이고, 여기는 단추를 숨기는 데만 쓴다. */
export function hasMoodBookingStarted(date: string, startTime: string, nowMs = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return true;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime || '') ? startTime : '00:00';
  const startMs = Date.parse(`${date}T${time}:00+09:00`);
  return !Number.isFinite(startMs) || nowMs >= startMs;
}
