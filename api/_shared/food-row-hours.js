/**
 * 이 식당이 그날 그 시각에 식사를 받는가 (2026-12-23).
 * 행에 적힌 것만 본다: closed_weekdays(0=일 … 6=토), meal_from / meal_until(마지막으로 들어갈 수 있는 시각),
 * meal_break(["15:00","17:00"] — 식사와 식사 사이에 쉬는 시간). 코스의 관광지 칸도 closed_weekdays 를 같은 뜻으로 쓴다.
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
    const [breakFrom, breakUntil] = (Array.isArray(row.meal_break) ? row.meal_break : []).map(toMinute);
    if (Number.isFinite(breakFrom) && Number.isFinite(breakUntil) && minute >= breakFrom && minute < breakUntil) return false;
  }
  return true;
}

/** 점심만 하는 집인가 — 저녁에는 못 쓰므로 점심 자리에 먼저 쓴다. @param {any} row @returns {boolean} */
export const servesLunchOnly = (row) => {
  const until = toMinute(row && row.meal_until);
  return until !== null && until < 17 * 60;
};

const BOOK_FIRST = {
  ko: '예약이 필요한 식당입니다. 가기 전에 예약하세요.',
  en: 'This restaurant needs a reservation. Please book before you go.',
  ja: '予約が必要なお店です。行く前にご予約ください。',
  zh: '这家餐厅需要预约，请提前预订。',
};
const MAY_BE_CLOSED = {
  ko: '이 시간에는 문을 닫을 수 있습니다. 가기 전에 전화로 확인하세요.',
  en: 'It may be closed at this time. Please call before you go.',
  ja: 'この時間は閉まっている場合があります。行く前に電話でご確認ください。',
  zh: '这个时间可能不营业，请先打电话确认。',
};

/** 식당 행이 손님에게 꼭 알려야 하는 것(예약 필요, 그 시각에 쉼)을 안내 글 뒤에 붙인다. */
export function withRowNotes(tip, row, when, language) {
  const notes = [];
  if (row && row.reservation_required === true) notes.push(BOOK_FIRST[language] || BOOK_FIRST.en);
  if (!foodRowOpenAt(row, when)) notes.push(MAY_BE_CLOSED[language] || MAY_BE_CLOSED.en);
  const base = String(tip || '').trim();
  return [base, ...notes.filter((note) => !base.includes(note))].filter(Boolean).join(' '); // 두 번 붙이지 않는다
}

function toMinute(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
