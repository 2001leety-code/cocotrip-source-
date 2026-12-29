/**
 * 한국 날짜 계산만 하는 순수 모듈 (I/O 없음, 다른 파일을 불러오지 않음 — 화면에서도 쓴다).
 * 2026-12-29: privacy-retention.js 에서 글자 그대로 옮겼다. 그 파일이 같은 이름으로 다시 내보낸다.
 */
const KST_OFFSET_MS = 9 * 3_600_000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
/** (연, 월-1, 일) → 'YYYY-MM-DD'. 넘치는 일·월은 달력대로 넘어간다. */
export const fmt = (y, m0, d) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);

export function validYmd(value) {
  const m = typeof value === 'string' && YMD.exec(value);
  return Boolean(m) && fmt(+m[1], +m[2] - 1, +m[3]) === value;
}

export function kstYmd(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

// Date convention: every 'YYYY-MM-DD' here is a KST calendar day. Trip end days are inclusive
// (start + days - 1 = last travel day). deletableFrom returns the first day deletion is allowed,
// so the kept period is exclusive of that day (record at exactly 1 month is kept until 23:59:59).
export function addDays(ymd, days) {
  if (!validYmd(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return fmt(y, m - 1, d + days);
}

/** 기준일(KST 'YYYY-MM-DD') + 기간 → 지워도 되는 첫날. 예) 1/10 + 1개월 → 2/11, 1/31 + 1개월 → 3/1. */
export function deletableFrom(baseYmd, { months = 0, years = 0, days = 0 } = {}) {
  if (!validYmd(baseYmd)) return null;
  if (days) return addDays(baseYmd, days + 1);
  const total = months + years * 12;
  if (!(total > 0)) return null;
  const [y, m, d] = addDays(baseYmd, 1).split('-').map(Number);
  const targetY = y + Math.floor((m - 1 + total) / 12);
  const targetM0 = (m - 1 + total) % 12;
  const daysInTarget = new Date(Date.UTC(targetY, targetM0 + 1, 0)).getUTCDate();
  return d <= daysInTarget ? fmt(targetY, targetM0, d) : fmt(targetY, targetM0 + 1, 1);
}
