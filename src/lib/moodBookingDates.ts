/** 예약 시작 시각(한국)이 지났는가. 서버 판단은 api/_shared/mood-booking-dates.js 이고, 여기는 단추를 숨기는 데만 쓴다. */
export function hasMoodBookingStarted(date: string, startTime: string, nowMs = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return true;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime || '') ? startTime : '00:00';
  const startMs = Date.parse(`${date}T${time}:00+09:00`);
  return !Number.isFinite(startMs) || nowMs >= startMs;
}

/** 운행이 끝났을 시각(한국)이 지났는가. 공항은 시간제가 아니라 두 시간으로 본다. 화면에 '끝난 운행'으로 보일지에만 쓴다. */
export function hasMoodBookingEnded(date: string, startTime: string, durationHours: number, nowMs = Date.now()): boolean {
  const hours = Number(durationHours) > 0 ? Number(durationHours) : 2;
  return hasMoodBookingStarted(date, startTime, nowMs - hours * 60 * 60 * 1000);
}

/** 지금은 앞날인 운행을 이미 지난 시각으로 옮기려 하는가. 옮기면 시작한 운행이 되어 직원이 취소할 수 없다. */
export function movesMoodBookingToPast(from: { date: string; startTime: string }, to: { date: string; startTime: string }, nowMs = Date.now()): boolean {
  return !hasMoodBookingStarted(from.date, from.startTime, nowMs) && hasMoodBookingStarted(to.date, to.startTime, nowMs);
}
