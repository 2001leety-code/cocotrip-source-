/**
 * 쉬는 날 규칙(rule)을 읽는 셈 하나 — 플래너(place-hours.js)와 투어 예약창(tour-closed-stop.js)이 같이 쓴다.
 * 2027-01-02 에 place-hours.js 에서 그대로 옮겼다(그 파일은 커서 화면 묶음에 넣지 않는다). rule 의 뜻은 place-hours.js 머리말.
 * 공휴일 표(closed-days.js)가 끝난 뒤의 날짜는 "공휴일이 아닌 날"이 아니라 "모르는 날"이다. EXPECTED_HOLIDAYS 는 닫는 쪽으로만 쓴다.
 */
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS } from './closed-days.js';

/**
 * 2028년에 쉴 것으로 보는 날. 월력요항이 나오기 전이라 확정이 아니다 — 문 닫는 쪽으로만 쓰고, 투어 예약 표에는 넣지 않는다.
 * 근거: 관공서의 공휴일에 관한 규정(날짜가 정해진 공휴일, 대체공휴일, 임기 만료 선거일)과 음력(설 1/27, 부처님오신날 5/2, 추석 10/3).
 */
const EXPECTED_THROUGH = '2028-12-31';
const EXPECTED_HOLIDAYS = Object.freeze({
  ...PUBLIC_HOLIDAYS,
  '2028-01-01': 'public',
  '2028-01-26': 'seollal', '2028-01-27': 'seollal', '2028-01-28': 'seollal',
  '2028-03-01': 'public', '2028-04-12': 'public',
  '2028-05-01': 'public', '2028-05-02': 'public', '2028-05-05': 'public',
  '2028-06-06': 'public', '2028-07-17': 'public', '2028-08-15': 'public',
  '2028-10-02': 'chuseok', '2028-10-03': 'chuseok', '2028-10-04': 'chuseok', '2028-10-05': 'public',
  '2028-10-09': 'public', '2028-12-25': 'public',
});

// 날짜 약속(inclusive): 시작일이 1일째다. n일째 = addDays(시작일, n-1). periods·until 의 마지막 날도 포함.
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nthOf = (iso) => Math.ceil(Number(iso.slice(8)) / 7);
/** 공휴일 표가 아는 날짜인가. 아니면 공휴일 여부를 모르는 날이다. */
export const isHolidayKnown = (iso) => iso <= HOLIDAYS_THROUGH;

/** @param {Record<string, string>} holidays 공휴일 표(확정 표 또는 EXPECTED_HOLIDAYS) */
function closedByRule(rule, iso, holidays) {
  const isOffDay = (d) => Boolean(holidays[d]) || weekdayOf(d) === 0 || weekdayOf(d) === 6;
  /** 명절 당일 = 연휴 둘째 날(전날·당일·다음 날 순서의 표). */
  const isFeastDay = (kind) => holidays[iso] === kind && holidays[addDays(iso, -1)] === kind && holidays[addDays(iso, -2)] !== kind;
  const month = Number(iso.slice(5, 7));
  const inMonths = (list) => !list || list.includes(month);
  if ((rule.periods || []).some(([from, to]) => iso >= from && iso <= to)) return true;
  if (!inMonths(rule.openMonths)) return true;
  if ((rule.yearly || []).includes(iso.slice(5))) return true;
  for (const kind of ['seollal', 'chuseok']) {
    if (rule[kind] === 'all' ? holidays[iso] === kind : rule[kind] === 'day' && isFeastDay(kind)) return true;
  }
  const holiday = Boolean(holidays[iso]);
  const weekday = weekdayOf(iso);
  if (holiday && (rule.holiday === 'all' || (rule.holiday === 'closed' && weekday >= 1 && weekday <= 5))) return true;
  const regular = (d) => (inMonths(rule.weeklyMonths) && (rule.weekly || []).includes(weekdayOf(d)))
    || (rule.nth || []).some((r) => r.weekday === weekdayOf(d) && r.n.includes(nthOf(d)) && (!r.months || r.months.includes(Number(d.slice(5, 7)))));
  const shifts = rule.holiday === 'shift' || (rule.nth || []).some((r) => r.shift);
  if (regular(iso)) return !(holiday && (shifts || rule.holiday === 'open'));
  if (!shifts || isOffDay(iso)) return false;
  // 연휴 때문에 미뤄진 쉬는 날 — 바로 앞에 이어진 쉬는 날들 가운데 "공휴일이라 연 정기 휴무일"이 있으면 오늘 쉰다.
  for (let d = addDays(iso, -1); isOffDay(d); d = addDays(d, -1)) if (holidays[d] && regular(d)) return true;
  return false;
}

const FIXED_HOLIDAYS = ['01-01', '03-01', '05-01', '05-05', '06-06', '07-17', '08-15', '10-03', '10-09', '12-25'];
/** 날짜가 정해진 공휴일. withSubstitutes = 주말과 겹친 날의 대체공휴일(다음 월요일)까지 넣은 표. */
const fixedHolidaysAround = (iso, withSubstitutes) => Object.fromEntries([Number(iso.slice(0, 4)) - 1, Number(iso.slice(0, 4))].flatMap((year) => FIXED_HOLIDAYS.flatMap((day) => {
  const date = `${year}-${day}`;
  const wait = { 6: 2, 0: 1 }[weekdayOf(date)];
  return [[date, 'public'], ...(withSubstitutes && wait ? [[addDays(date, wait), 'public']] : [])];
})));

/** 확정 표로 닫는 날. 표 밖의 날은 공휴일일 수도 아닐 수도 있어, 어느 쪽으로든 닫을 수 있으면 닫는 날로 본다. */
export function isClosedOn(rule, iso) {
  // 예상표도 끝난 뒤의 해는 날짜가 정해진 공휴일과 그 대체공휴일만 안다(음력 명절은 모른다). 대체공휴일이 되는지 아닌지 어느 쪽으로든 닫으면 닫는 날로 보고, 나머지는 운영자 경고(holiday_unknown)로 알린다.
  if (iso > EXPECTED_THROUGH) return closedByRule(rule, iso, fixedHolidaysAround(iso, false)) || closedByRule(rule, iso, fixedHolidaysAround(iso, true));
  if (closedByRule(rule, iso, PUBLIC_HOLIDAYS)) return true;
  if (isHolidayKnown(iso)) return false;
  return closedByRule(rule, iso, EXPECTED_HOLIDAYS);
}
