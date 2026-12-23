/**
 * 투어 휴무일 표 — 안내문·투어 달력·차터·서버가 함께 보는 단 한 곳 (2026-12-23).
 *
 * 왜: DMZ 안내문은 "월요일·공휴일에 쉰다"고 말하는데 예약 달력과 서버는 몰라서, 쉬는 날이 팔릴 수 있었다.
 *
 * - 화면은 이 파일을 그대로 읽는다(src/data/tour-availability.ts, src/data/tours.ts, 차터 위저드). 사본을 만들지 않는다.
 * - 판정은 productType 으로만 한다. 투어 카탈로그와 차터가 같은 코드(charter_dmz)로 결제되기 때문이다.
 * - 표에 없는 해의 날짜는 공휴일을 모르므로 열지 않는다. 새해 월력요항이 나오면 PUBLIC_HOLIDAYS 와 HOLIDAYS_THROUGH 를 함께 늘린다.
 * - 임시공휴일은 자동으로 들어오지 않는다. 정해지면 PUBLIC_HOLIDAYS 에 한 줄 더한다.
 */

/** 이 날짜까지 공휴일을 확인했다. 새해를 더할 때 함께 옮긴다. */
export const HOLIDAYS_THROUGH = '2027-12-31';

/**
 * 관공서 공휴일(대체공휴일 포함, 일요일은 빼고 이름 있는 날만). seollal·chuseok = 연휴 전체.
 * 근거: 우주항공청 2027년 월력요항(공휴일 72일, 주 5일 근무 휴일 119일 — 테스트가 이 두 수를 맞춰 본다).
 * 노동절(5/1)·제헌절(7/17)은 2026년부터 공휴일이다.
 */
export const PUBLIC_HOLIDAYS = Object.freeze({
  '2026-12-25': 'public',
  '2027-01-01': 'public',
  '2027-02-06': 'seollal', '2027-02-07': 'seollal', '2027-02-08': 'seollal', '2027-02-09': 'seollal',
  '2027-03-01': 'public',
  '2027-05-01': 'public', '2027-05-03': 'public',
  '2027-05-05': 'public',
  '2027-05-13': 'public',
  '2027-06-06': 'public',
  '2027-07-17': 'public', '2027-07-19': 'public',
  '2027-08-15': 'public', '2027-08-16': 'public',
  '2027-09-14': 'chuseok', '2027-09-15': 'chuseok', '2027-09-16': 'chuseok',
  '2027-10-03': 'public', '2027-10-04': 'public',
  '2027-10-09': 'public', '2027-10-11': 'public',
  '2027-12-25': 'public', '2027-12-27': 'public',
});

/**
 * 투어의 핵심 코스가 쉬는 규칙.
 *  weekdays: 매주 쉬는 요일(0=일 … 6=토) · yearly: 해마다 쉬는 MM-DD
 *  weekdayPublicHolidays: 평일 공휴일에 쉼(주말 공휴일은 연다) · holidayPeriods: 요일과 상관없이 쉬는 연휴
 *  note: 손님에게 보이는 말. text = 언제 쉬는지, pick = 다른 날을 골라 달라는 말(쉬는 날을 골랐거나 아직 날짜를 못 고르는 안내문에만).
 *        규칙을 바꾸면 이 말도 같이 바꾼다.
 */
const CLOSED_RULES = Object.freeze({
  dmz: {
    // 확인 2026-12-23: 파주시 문화관광(제3땅굴·도라전망대: 매주 월요일, 평일 법정 공휴일),
    //   한국관광공사 VisitKorea(월요일, 평일 공휴일, 설·추석 연휴).
    weekdays: [1],
    weekdayPublicHolidays: true,
    yearly: ['01-01'],
    holidayPeriods: ['seollal', 'chuseok'],
    note: {
      ko: { text: '제3땅굴과 도라산 전망대는 월요일, 평일 공휴일, 1월 1일, 설과 추석 연휴에 쉽니다', pick: '. 다른 날을 골라 주세요' },
      en: { text: 'The 3rd Tunnel and Dorasan Observatory are closed on Mondays, weekday public holidays, January 1, and over the Seollal and Chuseok holidays', pick: '. Please pick another day' },
      ja: { text: '第3トンネルと都羅山展望台は、月曜日、平日の祝日、1月1日、ソルラルと秋夕の連休は休みです', pick: '。別の日をお選びください' },
      zh: { text: '第三隧道和都罗山观景台在周一、工作日的公众假日、1月1日、春节和中秋假期休息', pick: '，请选择其他日期' },
    },
  },
});

/** 결제 코드 → 휴무 규칙. */
const PRODUCT_CLOSED_RULE = Object.freeze({
  charter_dmz: 'dmz',
  combo_airport_dmz: 'dmz',
});

function ruleFor(productType) {
  const pt = String(productType || '').toLowerCase().replace(/-/g, '_');
  return Object.prototype.hasOwnProperty.call(PRODUCT_CLOSED_RULE, pt)
    ? CLOSED_RULES[PRODUCT_CLOSED_RULE[pt]]
    : null;
}

/**
 * 이 상품이 그 날 쉬는가? 날짜 형식이 틀리면 false(형식 검사는 다른 곳의 몫).
 * @param {string|null|undefined} productType
 * @param {string|null|undefined} dateISO  YYYY-MM-DD (한국 날짜)
 * @returns {boolean}
 */
export function isClosedDay(productType, dateISO) {
  const rule = ruleFor(productType);
  if (!rule || typeof dateISO !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return false;
  const at = new Date(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return false;
  if (dateISO > HOLIDAYS_THROUGH) return true;
  const weekday = at.getUTCDay();
  if (rule.weekdays.includes(weekday)) return true;
  if (rule.yearly.includes(dateISO.slice(5))) return true;
  const holiday = PUBLIC_HOLIDAYS[dateISO];
  if (!holiday) return false;
  if (rule.holidayPeriods.includes(holiday)) return true;
  return rule.weekdayPublicHolidays && weekday >= 1 && weekday <= 5;
}

/**
 * 손님에게 보이는 휴무 안내(4개 언어). 휴무 규칙이 없는 상품은 null.
 * @param {string|null|undefined} productType
 * @param {{pickAnother?: boolean}} [opts] pickAnother=false 면 언제 쉬는지만 말한다(여는 날을 이미 골랐을 때).
 * @returns {{ko: string, en: string, ja: string, zh: string}|null}
 */
export function closedDayNote(productType, { pickAnother = true } = {}) {
  const rule = ruleFor(productType);
  if (!rule) return null;
  const say = ({ text, pick }) => (pickAnother ? text + pick : text);
  return { ko: say(rule.note.ko), en: say(rule.note.en), ja: say(rule.note.ja), zh: say(rule.note.zh) };
}

/**
 * 들르는 곳 하나하나의 쉬는 날. 기사님 배차 글(api/_shared/stop-notes.js)이 읽는다. 판매는 막지 않는다(막을 상품은 위 PRODUCT_CLOSED_RULE).
 *  weekdays · weekdayPublicHolidays · yearly · holidayPeriods 는 위와 같은 뜻.
 *  nth: 그 요일 가운데 몇째 주만 쉬는지 · opensOnHoliday: 쉬는 요일이 공휴일이면 연다 · thenNextWeekday: 그렇게 연 뒤 바로 다음 평일에 쉰다
 */
const STOP_CLOSED_RULES = Object.freeze({
  // 확인 2026-12-23: 국가유산청 궁능유적본부
  gyeongbokgung: { weekdays: [2], opensOnHoliday: true, thenNextWeekday: true },
  // 임진각 셔틀로만 가는 세 곳은 DMZ 투어와 같은 규칙
  'third-tunnel': CLOSED_RULES.dmz,
  'dora-observatory': CLOSED_RULES.dmz,
  tongilchon: CLOSED_RULES.dmz,
  // 확인 2026-12-23: 단양관광공사
  mancheonha: { weekdays: [2], opensOnHoliday: true },
  // 확인 2026-12-23: 비짓부산(첫째·셋째·다섯째 화요일), 관광공사(국제시장 일요일)
  jagalchi: { weekdays: [2], nth: [1, 3, 5] },
  'gukje-market': { weekdays: [0] },
});

/** 투어와 같은 규칙을 쓰는 곳의 쉬는 날 글. 안내문과 같은 말이 나가게 표에서 가져온다. 규칙만 따로 있는 곳은 ''. */
export const stopClosedText = (stopId) => (hasClosedRule(stopId) && STOP_CLOSED_RULES[stopId].note ? STOP_CLOSED_RULES[stopId].note.ko.text : '');
/** 날짜로 쉬는 날을 따질 수 있는 곳인가. */
export const hasClosedRule = (stopId) => Object.prototype.hasOwnProperty.call(STOP_CLOSED_RULES, stopId);

const dayAt = (dateISO) => (typeof dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateISO) ? new Date(`${dateISO}T00:00:00Z`) : new Date(NaN));
const isWeekdayHoliday = (at) => !!PUBLIC_HOLIDAYS[at.toISOString().slice(0, 10)] && at.getUTCDay() >= 1 && at.getUTCDay() <= 5;

/**
 * 들르는 곳이 그 날 쉬는가? 규칙이 없는 곳과 날짜 꼴이 틀린 것은 false.
 * 공휴일을 확인한 날짜(HOLIDAYS_THROUGH) 뒤로는 요일과 해마다 쉬는 날만 안다.
 */
export function isStopClosed(stopId, dateISO) {
  const rule = hasClosedRule(stopId) ? STOP_CLOSED_RULES[stopId] : null;
  const at = dayAt(dateISO);
  if (!rule || Number.isNaN(at.getTime())) return false;
  const weekday = at.getUTCDay();
  const holiday = PUBLIC_HOLIDAYS[dateISO];
  if (rule.thenNextWeekday && weekday >= 1 && weekday <= 5 && !holiday) {
    // 바로 앞의 이어진 공휴일·주말 가운데 '쉬는 요일이라 쉬어야 했는데 연 날'이 있으면 오늘 쉰다
    const back = new Date(at);
    do {
      back.setUTCDate(back.getUTCDate() - 1);
      if (isWeekdayHoliday(back) && rule.weekdays.includes(back.getUTCDay())) return true;
    } while (isWeekdayHoliday(back) || back.getUTCDay() === 0 || back.getUTCDay() === 6);
  }
  if (rule.weekdays.includes(weekday) && !(rule.nth && !rule.nth.includes(Math.ceil(at.getUTCDate() / 7)))) {
    if (!(rule.opensOnHoliday && holiday)) return true;
  }
  if ((rule.yearly || []).includes(dateISO.slice(5))) return true;
  if (!holiday) return false;
  return (rule.holidayPeriods || []).includes(holiday) || (!!rule.weekdayPublicHolidays && weekday >= 1 && weekday <= 5);
}
