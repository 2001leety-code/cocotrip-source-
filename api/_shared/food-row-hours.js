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
const CLOSED_THEN = {
  ko: '이 식당은 이 시간에 문을 열지 않습니다. 이 시간에 여는 다른 확인된 식당을 찾지 못했으니, 시간을 옮기거나 식사를 미리 준비하세요.',
  en: 'This restaurant is not open at this time. We found no other verified restaurant open then, so please move the time or bring a meal.',
  ja: 'このお店はこの時間には営業していません。同じ時間に開いている確認済みのお店が見つからなかったため、時間を変えるか、お食事をご用意ください。',
  zh: '这家餐厅在这个时间不营业。我们没有找到同一时间营业的其他已核实餐厅，请调整时间或自备餐食。',
};

/** 식당 행이 손님에게 꼭 알려야 하는 것(예약 필요, 그 시각에 쉼)을 안내 글 뒤에 붙인다. */
export function withRowNotes(tip, row, when, language) {
  const notes = [];
  if (row && row.reservation_required === true) notes.push(BOOK_FIRST[language] || BOOK_FIRST.en);
  if (!foodRowOpenAt(row, when)) notes.push(CLOSED_THEN[language] || CLOSED_THEN.en);
  const base = String(tip || '').trim();
  return [base, ...notes.filter((note) => !base.includes(note))].filter(Boolean).join(' '); // 두 번 붙이지 않는다
}

/** 글 안에 있는 위 두 안내 문장. 식이 손님의 식당 글을 다시 만들 때 이 문장은 지우지 않는다(diet-dishes). @returns {string[]} */
export const rowNotesIn = (text) => [BOOK_FIRST, CLOSED_THEN].flatMap((note) => Object.values(note)).filter((note) => String(text || '').includes(note));

function toMinute(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
