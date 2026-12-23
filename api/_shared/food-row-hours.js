/**
 * 이 식당이 그날 그 시각에 식사를 받는가 (2026-12-23).
 * 식당 행에 적힌 것만 본다: closed_weekdays(0=일 … 6=토), meal_from / meal_until(마지막으로 들어갈 수 있는 시각).
 * 적힌 것이 없거나 날짜·시각을 모르면 true — 모르는 것을 "닫음"으로 지어내지 않는다.
 * @param {any} row 식당 행 @param {{date?: string|null, minute?: number|null}} [when] date = YYYY-MM-DD
 * @returns {boolean}
 */
export function foodRowOpenAt(row, { date, minute } = {}) {
  if (!row || typeof row !== 'object') return true;
  if (Array.isArray(row.closed_weekdays) && /^\d{4}-\d{2}-\d{2}/.test(String(date || ''))) {
    const weekday = new Date(`${String(date).slice(0, 10)}T00:00:00Z`).getUTCDay();
    if (row.closed_weekdays.includes(weekday)) return false;
  }
  if (Number.isFinite(minute)) {
    const from = toMinute(row.meal_from);
    const until = toMinute(row.meal_until);
    if (from !== null && minute < from) return false;
    if (until !== null && minute > until) return false;
  }
  return true;
}

/** 점심만 하는 집인가 — 저녁에는 못 쓰므로 점심 자리에 먼저 쓴다. @param {any} row @returns {boolean} */
export const servesLunchOnly = (row) => {
  const until = toMinute(row && row.meal_until);
  return until !== null && until < 17 * 60;
};

function toMinute(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
