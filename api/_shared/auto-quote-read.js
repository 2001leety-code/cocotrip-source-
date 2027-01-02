/**
 * 견적 문의에서 사실만 읽기 (운영자 2027-01-02 "전시스템 자동화하랬자나"). 저장, 발송, 통신은 하지 않는다.
 *
 * AI 는 글에서 찾아 옮겨 적기만 한다: 값마다 글에 있는 그대로의 조각(words)을 붙인다. 그 값을 믿지 않고 여기서 다시 읽는다.
 *   1. 조각이 정말 글에 있고, 그 조각에서 코드도 같은 날짜·시각·숫자를 읽는다
 *   2. 그 조각을 글에서 하나씩 지운다. 지우고도 숫자·날짜·요일·아이·장소가 남으면 AI 가 빠뜨린 것이다: odd 에 적는다 (사람이 본다)
 *   3. 시각은 타는 때인지, 내리는 때인지, 늦어도 닿을 때인지를 그 문장에서 따로 본다. 떠나는 곳과 가는 곳도 그 앞뒤 말로 본다
 *   4. 그러고도 모르는 말이 한 마디라도 있으면 plain 이 아니다: 저절로 나가지 않는다 (auto-quote-words.js)
 * 확실하지 않은 것은 빈칸으로 둔다. 지어내거나 어림하지 않는다.
 */
import { MARK, unknownWords } from './auto-quote-words.js';
import { isCalendarDate } from './calendar-date.js';

export const plain = (value) => String(value || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'").replace(/[\u2013\u2014\u2212\u301c\uff5e]/g, '-').replace(/[ \t\u00a0]+/g, ' ');
const flat = (value) => plain(value).replace(/\s+/g, ' ').trim().toLowerCase();

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8 };
const EN_N = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const CJK_N = '((?<!\\d)\\d{1,3}|[一二两兩三四五六七八九十]|한|두|세|네|다섯|여섯|일곱|여덟)';
const number = (text) => (/^\d+$/.test(text) ? Number(text) : WORD_NUMBERS[text.toLowerCase()] ?? null);

// ── 날짜 ──
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])';
const DATE_FORMS = [
  [new RegExp(`(?<!\\d)(\\d{4}) ?[-./年년] ?(\\d{1,2}) ?[-./月월] ?(\\d{1,2})(?!\\d) ?[日일号號]?`, 'g'), (m) => ({ y: +m[1], m: +m[2], d: +m[3] })],
  [new RegExp(`(?<![\\d:])${DAY}(?: of)?[ /-]?${MONTH}\\b\\.?(?:,?[ /-]?(\\d{4})(?!\\d))?`, 'gi'), (m) => ({ y: m[3] && +m[3], m: monthOf(m[2]), d: +m[1] })],
  [new RegExp(`\\b${MONTH}\\.?[ /-]?${DAY}(?:,? ?(?:\\/|-)?(\\d{4})(?!\\d))?`, 'gi'), (m) => ({ y: m[3] && +m[3], m: monthOf(m[1]), d: +m[2] })],
  [/(?<!\d)(\d{1,2}) ?[月월] ?(\d{1,2})(?!\d) ?[日일号號]?/g, (m) => ({ m: +m[1], d: +m[2] })],
  // 03/04/2027 은 3월 4일일 수도 4월 3일일 수도 있다. 한쪽이 12 를 넘을 때만 안다.
  [/(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/])/g, (m) => numeric(+m[1], +m[3], m[4].length === 2 ? 2000 + +m[4] : +m[4])],
  [/(?<![\d/.-])(\d{1,2})\/(\d{1,2})(?![\d/])/g, (m) => (m[0] === '24/7' ? null : numeric(+m[1], +m[2]))],
];
const monthOf = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
function numeric(a, b, y) {
  if (a > 31 || b > 31 || (a > 12 && b > 12)) return null;
  if (a > 12) return { y, m: b, d: a };
  if (b > 12 || a === b) return { y, m: a, d: b };
  return { y, m: a, d: b, unclear: true };
}
const WEEKDAYS = [/sun(?:day)?|日曜日?|(?:周|星期|禮拜|礼拜)[日天]|일요일/, /mon(?:day)?|月曜日?|(?:周|星期|礼拜)一|월요일/, /tue(?:s(?:day)?)?|火曜日?|(?:周|星期|礼拜)二|화요일/, /wed(?:nesday)?|水曜日?|(?:周|星期|礼拜)三|수요일/,
  /thu(?:r(?:s(?:day)?)?)?|木曜日?|(?:周|星期|礼拜)四|목요일/, /fri(?:day)?|金曜日?|(?:周|星期|礼拜)五|금요일/, /sat(?:urday)?|土曜日?|(?:周|星期|礼拜)六|토요일/];
const SHORT_WEEKDAY = { 日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6, 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
function weekdayBeside(before, after) {
  const short = after.match(/^ ?[(]([日月火水木金土일월화수목금토])[)]/);
  if (short) return SHORT_WEEKDAY[short[1]];
  for (let i = 0; i < 7; i += 1) {
    const day = WEEKDAYS[i].source;
    if (new RegExp(`(?:^|[^a-z])(?:${day})[.,)]? ?(?:the )?$`, 'i').test(before) || new RegExp(`^ ?[,(]? ?(?:${day})(?![a-z])`, 'i').test(after)) return i;
  }
  return null;
}
const RANGE_AFTER = new RegExp(`^ ?(?:\\([^)]{1,6}\\) ?)?(?:-|~|to|until|till|through|thru|から|至|到|부터) ?(?:the )?\\d{1,2}(?:st|nd|rd|th|日|일|号)?(?![\\d:]| ?(?:am|pm|people|adults?|guests?|pax|名|명|人|位|時|时|点|點|시))`, 'i');

/** 숫자 없이 날을 말하는 것: 요일, 다음 날, 그 주. */
const DAY_WORD = `(?:(?:following|next|same|previous|day|week|mon|tue|wed|thu|fri|sat|sun)\\w*\\b|${WEEKDAYS.map((day) => day.source).join('|')}|翌|次の|その|前日|後日|第二天|隔天|下|다음|그 ?다음|그 ?주|이튿날)`;
const OR = '(?:or|/|또는|이나|혹은|아니면|か|または|或者?|还是|還是)';
const OR_AFTER = new RegExp(`^ ?(?:[(][^)\\n]{1,12}[)])?,? ?${OR} ?(?:on |the |either )*(?=\\d|$|${DAY_WORD})`, 'i');
/** 날짜와 그 자리. either = "5일 또는 6일" 처럼 둘 가운데 하나라는 말이 바로 뒤에 있다. */
function scanDates(text, today) {
  let rest = plain(text);
  const found = [];
  for (const [form, read] of DATE_FORMS) {
    rest = rest.replace(form, (...args) => {
      const match = args.slice(0, args.findIndex((item) => typeof item === 'number'));
      const at = args[match.length];
      const parts = read(match);
      if (!parts || parts.m < 1 || parts.m > 12 || parts.d < 1 || parts.d > 31) return match[0];
      const iso = (year) => `${year}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
      const year = parts.y || [0, 1, 2, 3, 4].map((more) => Number(today.slice(0, 4)) + more).find((y) => isCalendarDate(iso(y)) && iso(y) >= today) || Number(today.slice(0, 4));
      const value = iso(year);
      const weekday = weekdayBeside(rest.slice(Math.max(0, at - 16), at), rest.slice(at + match[0].length, at + match[0].length + 16));
      found.push({
        at, end: at + match[0].length, value,
        unclear: parts.unclear === true || !isCalendarDate(value) || (weekday !== null && new Date(`${value}T00:00:00Z`).getUTCDay() !== weekday),
        range: RANGE_AFTER.test(rest.slice(at + match[0].length, at + match[0].length + 30)),
      });
      return ' '.repeat(match[0].length); // 같은 자리를 다른 꼴로 또 읽지 않는다
    });
  }
  const whole = plain(text);
  found.sort((a, b) => a.at - b.at);
  return found.map((item, i) => ({ ...item, either: OR_AFTER.test(whole.slice(item.end, item.end + 24)) || (i + 1 < found.length && OR_AFTER.test(whole.slice(item.end, found[i + 1].at))) }));
}
/** 글에 있는 날짜 모두. 해가 없으면 다음에 오는 그 날. unclear = 달과 날을 가를 수 없거나 요일이 안 맞는다. range = "20일부터 25일". */
export const findDates = (text, today) => scanDates(text, today).map(({ value, unclear, range }) => ({ value, unclear, range }));

// ── 시각 ──
const PM = /^(?:p|午後|下午|晚上|傍晚|夜|오후|저녁|밤)/i;
const AM = /^(?:a|午前|上午|早上|凌晨|朝|오전|아침|새벽)/i;
function scanTimes(text) {
  let rest = plain(text);
  const found = [];
  const push = (at, hour, minute, half, unclear = false) => {
    if (hour > 23 || minute > 59 || (half && (hour < 1 || hour > 12) && !(hour <= 23 && PM.test(half)))) return false;
    const h = !half ? hour : PM.test(half) ? (hour >= 12 ? hour : hour + 12) : hour === 12 ? 0 : hour;
    found.push({ at, value: `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, unclear });
    return true;
  };
  const take = (form, read) => { rest = rest.replace(form, (...args) => { const end = args.findIndex((item) => typeof item === 'number'); if (!read(args.slice(0, end), args[end])) return args[0]; found.at(-1).end = args[end] + args[0].replace(/[\s.]+$/, '').length; return ' '.repeat(args[0].length); }); };
  take(/(?<![\d:.])(\d{1,2})[:.](\d{2}) ?([ap])\.? ?m\b\.?/gi, (m, at) => push(at, +m[1], +m[2], m[3]));
  take(/(?<![\d:.])(\d{1,2}) ?([ap])\.? ?m\b\.?/gi, (m, at) => push(at, +m[1], 0, m[2]));
  take(/(午前|午後|上午|下午|早上|晚上|傍晚|凌晨|朝|夜|오전|오후|아침|저녁|밤|새벽)?の? ?(\d{1,2}) ?(?:(時|时|点|點|시)(?![間间간]) ?(?:(半|반)|(\d{1,2}) ?(?:分|분))?|:(\d{2}))(?!\d)/g, (m, at) => {
    const half = m[1] && (PM.test(m[1]) || AM.test(m[1])) ? m[1] : '';
    if (!m[3] && !half) return false; // "09:30" 은 아래에서
    const hour = +m[2];
    return push(at, hour, m[4] ? 30 : +(m[5] || m[6] || 0), half, !half && hour <= 12 && m[2].length < 2);
  });
  take(/(?<![\d:.])(\d{1,2}):(\d{2})(?::00)?(?![\d:])/g, (m, at) => push(at, +m[1], +m[2], '', m[1].length === 1 && +m[1] > 0));
  take(/\b(\d{1,2})h(\d{2})\b/gi, (m, at) => push(at, +m[1], +m[2], ''));
  take(/\b([01]\d|2[0-3])([0-5]\d) ?h(?:ou)?rs?\b/gi, (m, at) => push(at, +m[1], +m[2], ''));
  take(/\b(?:noon|midday)\b|(?<!下)正午|정오/gi, (m, at) => push(at, 12, 0, ''));
  take(/\bmidnight\b|자정|真夜中|半夜/gi, (m, at) => push(at, 0, 0, '', true)); // 어느 날의 밤인지 모른다
  return found.sort((a, b) => a.at - b.at);
}
/**
 * 밤 12시일 수 있는 시각. 낮 12시라고 적은 것("noon", "12:00 pm", "中午12点", "お昼の12時")과 24시간으로 적은 "12:00" 만 낮이다.
 * "晚上12点", "夜の12時" 는 낮 12시로 옮기기 쉽고, 자정은 어느 날의 밤인지도 모른다. "12:00 AM" 을 낮 12시로 쓰는 사람도 많다.
 */
const NOON = /\b(?:noon|midday)\b|正午|정오|中午|昼|낮|12(?:[:.]\d{2})? ?p\.?m/i;
const NIGHT = /(?:night|midnight|\ba\.?m\b|晚|夜|半夜|凌晨|深夜|午夜|子夜|真夜中|밤|새벽|자정)/i;
function isMidnight(whole, { at, end, value }) {
  const hour = Number(value.slice(0, 2));
  if (hour !== 0 && hour !== 12) return false;
  const own = whole.slice(at, end);
  const near = `${whole.slice(Math.max(0, at - 6), at).split(/[\n。.,，、;]/).pop()}${own}${whole.slice(end, end + 12).split(/[\n。.,，、;]/)[0]}`;
  if (NIGHT.test(near)) return true;
  if (hour === 0) return value === '00:00' || /12/.test(own);
  return !NOON.test(near) && !/12:\d{2}/.test(own);
}
/** 글에 있는 시각 모두(24시간). "9:30" 처럼 오전인지 오후인지 모르면 unclear. */
export const findTimes = (text) => scanTimes(text).map(({ value, unclear }) => ({ value, unclear }));

// 그 시각이 무엇인가: 그 문장에서 시각과 가장 가까운 말로 본다.
const DEADLINE = { before: /(?:\b(?:for|by|before|until|till|no later than|not later than|latest(?: by)?)(?: around| about)?|늦어도|最迟|最遲|遅くとも) ?$/i, after: /^ ?(?:까지|이전|전에|전까지|まで(?:に)?|前|之前|以前|at the latest|or earlier)/i };
const ROLES = [
  ['pickup', /\bpick(?:ed|ing)?(?: ?-?(?:us|me|you))? ?-?up\b|\bcollect(?:ed)?\b|\bstart(?:s|ing)?\b|\bleav(?:e|es|ing)\b|픽업|태우러|타는|출발|お?迎え|ピックアップ|出発|接(?:我|车|車|机|機)|上车|上車|出发|出發/gi],
  ['arrival', /\barriv(?:e|es|ed|ing|al)\b|\bland(?:s|ed|ing)?\b|\btouch(?:es)? down\b|도착|착륙|到着|着陸|着(?!陸)|到达|到達|抵达|抵達|落地|降落/gi],
  ['dropoff', /\bdrop(?:ped|ping)? ?-?(?:off|us|me)\b|\bdestination\b|하차|내려 ?주|降車|目的地|行き先|下车|下車|送[到至达達]/gi],
  ['departure', /\bflights?\b|\bfly(?:ing)?\b|\bdepart(?:s|ing|ure)?\b|\btake ?-?off\b|\bboard(?:ing)?\b|\bcheck ?-?in\b|\b(?:be|get|reach)(?: to)? (?:at|there|in|the)\b|비행기|항공편|이륙|탑승|フライト|搭乗|便|航班|起飞|起飛|登机|登機/gi],
];
const SENTENCE_END = /[.!?](?=\s|$)|[。！？\n]/g;
const ARRIVE_AT = /\b(?:arriv\w*|reach\w*|get(?:ting)?|be|check(?:ing)? ?-?in) (?:(?:back|there) )?(?:(?:at|in|to|into) )?(?:(?:the|our|my) )?([^\n,.;]{2,60})/gi;
const LODGING = /^(?:hotel|airbnb|guest ?house|hostel|accommodation|apartment|resort|there|home|destination)\b/i;
const REACH_CJK = /(?:ホテル|宿|旅館|目的地|酒店|宾馆|賓館|民宿|호텔|숙소|목적지)(?:に|へ|까지|에)?[^\n。，,]{0,12}(?:到着|着き|着く|チェックイン|到达|到達|抵达|抵達|入住|도착|체크 ?인)|(?:到达|到達|抵达|抵達|到)(?:酒店|宾馆|賓館|民宿)/;
/** 가는 곳(goal)이나 숙소에 닿는다는 말인가. */
const reaches = (part, goal) => REACH_CJK.test(part) || [...part.matchAll(ARRIVE_AT)].some(([, where]) => LODGING.test(where) || (flat(goal) && flat(where).startsWith(flat(goal).replace(/^(?:the|our|my) /, ''))));
const TO_AIRPORT = /\bairport\b|\b(?:icn|gmp|pus)\b|空港|机场|機場|공항/i;
/** @returns {'pickup'|'arrival'|'departure'|'deadline'|''} */
function timeRole(text, { at, end }, goal = '') {
  let from = 0;
  let to = text.length;
  for (const stop of text.matchAll(SENTENCE_END)) { if (stop.index < at) from = stop.index + 1; else if (stop.index >= end) { to = stop.index; break; } }
  const before = text.slice(from, at);
  const after = text.slice(end, to);
  if (DEADLINE.before.test(before) || DEADLINE.after.test(after)) return 'deadline';
  if (/^ ?(?:에 ?)?(?:到(?!达|達|着)|至)/.test(after)) return 'deadline'; // "上午10点到机场"
  // "arrive at our hotel at 22:30" 는 비행기가 내리는 때가 아니라 가는 곳에 닿을 때다.
  if (reaches(before, goal) || reaches(after, goal)) return 'deadline';
  // 바로 뒤에 떠나는 곳을 적은 시각("10:00 from our hotel", "上午10点从")은 타는 때다.
  if (/^ ?(?:に|頃|ごろ|左右)?(?: ?from\b|[、，, ]*(?:从|從))/i.test(after) && !/\b(?:arriv|land|flight)|到着|到达|到達|抵达|抵達|落地|航班|フライト/i.test(before)) return 'pickup';
  let best = '';
  let gap = Infinity;
  for (const [role, words] of ROLES) {
    for (const found of text.slice(from, to).matchAll(words)) {
      const start = from + found.index;
      const far = start >= end ? start - end : at - (start + found[0].length);
      if (far < gap) { gap = far; best = role; }
    }
  }
  // "flight arrives" 는 도착이다.
  return best === 'departure' && /\b(?:arriv|land)|도착|到着|到达|抵达|落地/i.test(text.slice(from, to)) && !/\bdepart|\btake ?-?off|이륙|起飞|起飛/i.test(text.slice(from, to)) ? 'arrival' : best;
}

// ── 사람과 짐 ──
const EN_PEOPLE = '(?:people|persons?|pax|passengers?|guests?|adults?|kids?|child(?:ren)?|infants?|bab(?:y|ies)|toddlers?|seniors?|teen(?:ager)?s?|travell?ers?|tourists?|of us)';
const CJK_PEOPLE = '(?:명|人(?!乗|乘|座)|名(?!洞)|位|口|大人|大(?!型|号|號|件|的|きい|行|箱)|小孩|孩子|子供)';
const EN_BAGS = '(?:suitcases?|luggages?|bags?|baggages?|carry-? ?ons?|backpacks?|cases|trunks?|trolleys?)';
const CJK_BAGS = '(?:スーツケース|トランク|荷物|手荷物|バッグ|行李箱?|箱子|旅行箱|背包|캐리어|짐|수하물|가방|배낭)';
function scanNumbers(text, forms) {
  let rest = plain(text);
  const found = [];
  for (const form of forms) {
    rest = rest.replace(form, (...args) => {
      const end = args.findIndex((item) => typeof item === 'number');
      const value = number(args.slice(1, end).find((item) => item !== undefined));
      if (value === null) return args[0];
      found.push({ at: args[end], end: args[end] + args[0].length, value });
      return ' '.repeat(args[0].length);
    });
  }
  return found.sort((a, b) => a.at - b.at);
}
const PEOPLE_FORMS = [
  new RegExp(`\\b(?:family|group|party|total) of ${EN_N}\\b`, 'gi'),
  new RegExp(`\\b${EN_N} (?:[a-z-]+ ){0,2}?${EN_PEOPLE}\\b`, 'gi'),
  /(?<![\d.,:/-])(\d{1,2})(?:pax|ppl)\b/gi,
  new RegExp(`\\b${EN_PEOPLE} ?(?:count|number)? ?[:=\\n] ?(\\d{1,3})(?![\\d:/])`, 'gi'),
  new RegExp(`${CJK_N} ?(?:个|個)? ?${CJK_PEOPLE}`, 'g'),
  /(?:大人|成人|子供|子ども|こども|儿童|兒童|小孩|성인|어른|아이|아동) ?[:：]? ?(\d{1,2})(?!\d| ?[歳岁歲세살月월/])/g,
];
const CHILD_WORD = /\b(?:kids?|child(?:ren)?|infants?|bab(?:y|ies)|toddlers?|newborns?|(?:grand)?(?:sons?|daughters?))\b|아이|아기|애기|아동|유아|어린이|영아|아들|딸|소인|子供|子ども|こども|赤ちゃん|幼児|乳児|小学生|儿童|兒童|小孩|孩子|婴儿|嬰兒|宝宝|寶寶|幼儿|幼兒|小朋友/i;
const BABY_WORD = /\b(?:infants?|bab(?:y|ies)|toddlers?|newborns?)\b|아기|애기|유아|영아|赤ちゃん|幼児|乳児|婴儿|嬰兒|宝宝|寶寶|幼儿|幼兒/i;
const ADULT_WORD = /\b(?:adults?|seniors?)\b|어른|성인|대인|大人|成人/i;
/** 사람 수와, 그 수가 어른인지 아이인지 모두인지. "아이 4명" 은 앞의 말을 본다. */
function scanPeople(text) {
  const whole = plain(text);
  return scanNumbers(text, PEOPLE_FORMS).map((item) => {
    const own = whole.slice(item.at, item.end);
    const beside = whole.slice(Math.max(0, item.at - 5), item.at).split(/[,、，;+&\n\d]/).pop();
    const who = (words) => (CHILD_WORD.test(words) ? 'child' : ADULT_WORD.test(words) ? 'adult' : '');
    return { ...item, who: who(own) || who(beside) || 'all' };
  });
}
export const findPeople = (text) => scanPeople(text).map(({ value }) => value);
const BAG_FORMS = [
  new RegExp(`\\b${EN_N} (?:x )?(?:[a-z-]+ ){0,3}?${EN_BAGS}\\b`, 'gi'),
  new RegExp(`\\b${EN_BAGS} ?[:=\\n] ?(\\d{1,2})(?![\\d:/])`, 'gi'),
  new RegExp(`\\b${EN_N} (?:x )?(?:large|big|medium|small|checked|check-?in|cabin|hand|carry-? ?on)\\b(?! ?(?:car|van|group|famil|child|kid))`, 'gi'),
  new RegExp(`${CJK_BAGS}(?:は|が|を|은|는|이|가)? ?[:：]? ?${CJK_N}(?= ?(?:個|个|개|つ|件|$))`, 'g'),
  new RegExp(`${CJK_N} ?(?:個|个|件|개) ?の?(?:大|中|小|大型|28寸|大きな|큰 ?)?${CJK_BAGS}`, 'g'),
];
const NO_BAGS = /\b(?:no|without(?: any)?|zero) (?:large |big |checked )?(?:suitcases?|luggage|bags|baggage)\b|荷物(?:は)?(?:なし|ありません)|(?:没有|沒有|无)行李|짐(?:은|이)? ?없/i;
function scanBags(text) {
  const none = NO_BAGS.exec(plain(text));
  return [...scanNumbers(text, BAG_FORMS), ...(none ? [{ at: none.index, end: none.index + none[0].length, value: 0 }] : [])];
}
export const findBags = (text) => scanBags(text).map(({ value }) => value);
const SEAT = '(?:(?:child|baby|car|booster|infant|toddler) ?-?(?:safety )?seats?|boosters?)';
const CJK_SEAT = '(?:카 ?시트|チャイルドシート|ベビーシート|ジュニアシート|安全座椅|儿童座椅|兒童座椅)';
const SEAT_FORMS = [
  new RegExp(`\\b${EN_N} (?:x )?(?:[a-z-]+ ){0,2}?${SEAT}\\b`, 'gi'),
  new RegExp(`\\b${SEAT} ?(?:[:=x]|\\() ?(\\d{1,2})(?![\\d:/])`, 'gi'),
  new RegExp(`${CJK_SEAT}(?:は|が|を|은|는|이|가)? ?[:：]? ?${CJK_N} ?(?:個|个|개|台|つ|대|脚)?`, 'g'),
  new RegExp(`${CJK_N} ?(?:個|个|개|台|대)? ?の?${CJK_SEAT}`, 'g'),
];
// "카시트 필요 없음" 은 부탁이 아니다.
const NO_SEAT = new RegExp(`\\b(?:no|without(?: an?y?)?|not|don'?t (?:need|want|require)(?: an?y?)?|(?:do|does|will|would) not (?:need|want|require)(?: an?y?)?|(?:won't|wouldn't|doesn't|needn't) (?:need|want|require|have)(?: an?y?)?) (?:need (?:for )?)?(?:an? |any )?${SEAT}\\b|\\b${SEAT}(?: is| are)?(?: not| isn't| aren't)(?: needed| required| necessary)|\\b${SEAT} ?[:=]? ?(?:no|none|not needed|0)\\b|${CJK_SEAT}[^\\n.,。、，]{0,6}(?:없|안 ?필요|불필요|괜찮|不要|(?:要|い)りません|(?:要|い)らない|必要(?:は)?(?:ない|ありません|なし)|なし|不用|不需要)|(?:不需要|不用|不要|不必|没有|沒有|无需|無需)[^\\n。，,]{0,4}${CJK_SEAT}`, 'i');

const SEAT_DOUBT = new RegExp(`(?:\\b(?:no|not|without|never|own|bring\\w*|brought|unnecessary|optional|\\w+n't)\\b)[^\\n.,;!?]{0,40}\\b${SEAT}|\\b${SEAT}[^\\n.,;!?]{0,40}\\b(?:no|not|own|unnecessary|optional|\\w+n't)\\b|${CJK_SEAT}[^\\n。，,、]{0,14}(?:없|안|괜찮|불필요|가져|ません|ない|不要|なし|持参|結構|不|没|沒|无|無|自带|自帶|自备|自備)|(?:不|没|沒|无|無|自带|自帶|自备|自備|持参)[^\\n。，,、]{0,8}${CJK_SEAT}`, 'i');

// ── AI 가 옮겨 적은 것 ──
const str = (value, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
const rows = (value, max) => list(value, max).map((item) => (item && typeof item === 'object' ? { count: Number.isSafeInteger(item.count) && item.count >= 0 ? item.count : null, words: str(item.words) } : { count: null, words: '' }));
const SERVICES = ['transfer', 'tour', 'hire', 'unclear'];
export const OTHER_TOPICS = ['included', 'payment', 'vehicle', 'cancel_terms', 'drive_time', 'other'];
/** 모르는 꼴이면 null. 여기서 나간 것은 아직 확인하지 않은 말이다. */
export function parseReading(raw) {
  let data;
  try { data = JSON.parse(String(raw).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); } catch { return null; }
  if (!data || typeof data !== 'object' || typeof data.isQuote !== 'boolean' || !SERVICES.includes(data.service)) return null;
  const place = (value) => ({ words: str(value?.words), korean: str(value?.korean, 60) });
  return {
    isQuote: data.isQuote, service: data.service,
    trips: list(data.trips, 6).filter((trip) => trip && typeof trip === 'object').map((trip) => ({
      date: { value: str(trip.date?.value, 10), words: str(trip.date?.words) },
      time: { value: str(trip.time?.value, 5), kind: ['pickup', 'arrival', 'departure'].includes(trip.time?.kind) ? trip.time.kind : '', words: str(trip.time?.words) },
      from: place(trip.from), to: place(trip.to),
      stops: list(trip.stops, 6).map((stop) => ({ ...place(stop), minutes: Number.isSafeInteger(stop?.minutes) ? stop.minutes : null })),
    })),
    tourWords: str(data.tour?.words),
    people: { adults: rows(data.people?.adults, 4), children: rows(data.people?.children, 4), total: rows(data.people?.total, 1)[0] || null },
    bags: rows(data.bags, 5), childSeats: rows(data.childSeats, 1)[0] || null,
    asks: list(data.asks, 8).map((topic) => (OTHER_TOPICS.includes(topic) ? topic : 'other')),
  };
}

// ── 사람이 정해야 하는 말 ──
const SIGNS = {
  GUIDE: /\b(?:tour )?guides?\b(?! ?books?)|\binterpreter\b|가이드|통역|ガイド|通訳|导游|導遊|翻译|翻譯/i,
  DISCOUNT: /discount|cheaper|best (?:price|rate|offer)|lower price|promo|coupon|할인|깎|쿠폰|割引|安く|値引|クーポン|优惠|優惠|折扣|便宜/i,
  ADVICE: /\b(?:suggest\w*|recommend\w*|advice|ideas?|itinerar(?:y|ies)|what (?:should|can) we (?:see|visit|do))\b|추천|일정 ?(?:을|좀)? ?짜|おすすめ|お勧め|オススメ|提案|推荐|推薦|建议|建議|行程安排/i,
  ROUND_TRIP: /\b(?:round ?-?trip|return (?:trip|transfer|journey)|both ways|two ?-?way|(?:come|go|get|bring us|take us|and|there and) back|both (?:families|groups|ways|days)|wait(?:ing)? (?:for us|there|and))\b|왕복|대기|往復|待機|往返|来回|來回|等候/i,
  MULTI_DAY: /\b(?:\d{1,2}|two|three|four|five|six|seven|several|few|multiple|multi) ?-?(?:full )?days?\b|\b\d{1,2} nights?\b|\b(?:whole|entire) (?:trip|stay|week)\b|박 ?\d|\d ?박|며칠|[2-9]일 ?(?:동안|간|여행)|\d泊|日間|[2-9两兩三四五六七]天|多日/i,
  PET: /\b(?:dogs?|cats?|pets?|puppy)\b|강아지|반려|고양이|ペット|愛犬|犬|猫|宠物|寵物|狗/i,
  BIG_ITEM: /\b(?:wheel ?-?chairs?|golf|skis?\b(?! ?(?:resort|rental|shop|trip|area|slope))|snowboards?|surf ?boards?|bicycles?|bikes?|strollers?|prams?|cello|drone case|(?:2[9]|3[0-9]) ?-?(?:inch|"|''))|휠체어|車椅子|车椅子|轮椅|輪椅|골프|스키 ?장비|보드|자전거|유모차|ゴルフ|スキー板|自転車|ベビーカー|高尔夫|高爾夫|雪板|自行车|自行車|婴儿车|嬰兒車/i,
  BUS: /\b(?:bus|buses|coach|coaches|mini ?-?bus)\b(?! (?:stop|terminal|station))|버스(?! ?(?:터미널|정류장))|バス(?!ターミナル|停)|大巴|巴士|客车|客車/i,
  MONEY: /(?:₩|\$|€|£|¥|￦|\b(?:usd|krw|won|us ?dollars?|dollars?|euros?)\b) ?\d|\d[\d,.]* ?(?:₩|\$|€|£|¥|원|만 ?원|ウォン|円|韩元|韓元|元|块|\b(?:usd|krw|won|dollars?|euros?)\b)/i,
  STOP: /(?<!non-?)(?<!bus )\b(?:stop(?:s|ping)?|stop-?overs?|via|on the way|drop by|detour|then|after that|afterwards)\b|경유|들[러르렀]|거쳐|갔다가|그 ?다음|그리고 ?나서|(?:→|->|=>|➡).*(?:→|->|=>|➡)|途中|経由|その後|それから|然后|然後|接着|再[到去]|立ち寄|途经|途經|顺路|順路|经停|經停/i,
  VEHICLE: /\b(?:sprinter|solati|starex|carnival|kia|benz|mercedes|sedan|suv|limo(?:usine)?s?|hiace|alphard|minivan|county|coaster|taxis?|self-?driv\w*|rent(?:al)? (?:a )?car|luxury|luxurious|premium|vip|captain(?:'?s)? (?:seat|chair)s?)\b|\b(?!0?9\b)\d{1,2} ?-?seat(?:s|er|ers)?\b|\b(?:other|another|different|big(?:ger)?|larger?|small(?:er)?|medium|compact|standard|regular|normal|roomy|spacious|mini)(?:-sized?)? (?:car|van|vehicle)s?\b|\b(?:\d|two|three|four) (?:separate )?(?:cars|vans|vehicles)\b|스프린터|쏠라티|솔라티|스타렉스|카니발|벤츠|세단|리무진|카운티|승용차|택시|렌터?카|고급 ?차|(?<![\d])(?!0?9 ?인승)\d{1,2} ?인승|(?:차|밴)[가를은는]? ?(?:두|세|[2-9]) ?대|スプリンター|カーニバル|セダン|リムジン|ハイエース|アルファード|タクシー|レンタカー|(?<!\d)(?!0?9人乗)\d{1,2}人乗|[2-9二三两]台|斯宾特|斯賓特|凌特|奔驰|奔馳|賓士|宾士|索拉提|起亚|起亞|嘉年華|嘉年华|现代|現代(?=汽|车|車)|保姆车|保姆車|房车|房車|轿车|轎車|考斯特|中巴|豪华|豪華|出租车|计程车|計程車|(?<!\d)(?!0?9座)\d{1,2}座|[2-9两兩三]辆|[2-9两兩三]輛/i,
  CHANGED: /\b(?:instead|rather than|actually|correction|i meant?|my mistake|change[ds]? (?:it |this |that |the |my |our )?(?:\w+ )?(?:to|from)|(?:move|switch|postpone|bring)[ds]? (?:it |this |the |our )|reschedul\w*|no longer|not .{1,20} but)\b|변경|바꿔|바꾸|바뀌|말고|대신|아니라|정정|미뤄|미루|앞당|変更|変えて|ではなく|じゃなく|代わり|訂正|間違え|改成|改为|改為|改到|换成|換成|而不是|不是.{1,12}而?是|更正|更改|推迟|推遲|提前|ずらし|早めて|遅らせ|繰り上げ|前倒し/i,
  VAGUE: /\b(?:at least|maybe|perhaps|possibly|probably|not sure|unsure|or (?:more|less|so)|more or less|might|up to|minimum|tentative(?:ly)?|tb[cd])\b|아마|정도|이상|미정|확실하지|확정.{0,4}(?:안|못)|たぶん|おそらく|くらい|ぐらい|以上|未定|かも|大概|大约|大約|左右|至少|可能|不确定|不確定/i,
  EACH: /\b(?:each|per (?:person|head|pax|adult|guest)|apiece)\b|(?:명|인|사람)당|마다|씩|ずつ|一人(?:あたり|につき)|ひとり|每人|每位|各(?=\d)/i,
  CHILD_SEAT: /\b(?:child|baby|car|booster|infant|toddler) ?-?(?:safety )?seats?\b|\bbooster\b|카 ?시트|チャイルドシート|ベビーシート|ジュニアシート|安全座椅|儿童座椅|兒童座椅/i,
};
export const signsOf = (text) => Object.keys(SIGNS).filter((name) => SIGNS[name].test(plain(text)));
/** 다른 까닭과 달리, AI 가 그것을 옮겨 적었는지 견주는 데만 쓴다. */
const COMPARED = ['CHILD_SEAT', 'STOP'];

// ── 떠나는 곳과 가는 곳 ──
// 그 장소 바로 앞뒤의 말. 줄로 적는 표("Pickup: … / Drop-off: …")와 화살표도 본다.
const ARROW = '(?:→|->|=>|➡|➔|⇒)';
const BEFORE = {
  from: new RegExp(`(?:\\b(?:from|leaving|between)(?: ?[:=])?(?: the| our| my| a)?|\\b(?:arriv\\w*|land(?:s|ing)?) (?:at|in)(?: the)?|\\b(?:pick ?-?up|origin|departure|start(?:ing)?)(?: (?:point|place|location|address|from|at))?(?: ?[:=-]| in| is)?|(?:从|從|自) ?[:：]?|(?:출발|타는)(?: ?곳|지|장소)? ?[:：]?|픽업(?: ?장소)? ?[:：]?|(?:お?迎え|出発|乗車)(?:場所|地)? ?[:：]|(?:上车|上車|出发|出發|起点|接车)(?:地点|地點|地)? ?[:：]?) ?$`, 'i'),
  to: new RegExp(`(?:\\b(?:to|into|towards?|for)(?: ?[:=])?(?: the| our| my| a)?|\\b(?:drop ?-?off|destination|going to|arrival)(?: (?:point|place|location|address|at))?(?: ?[:=-]| in| is)?|(?:到|至|去|往) ?[:：]?|(?:도착|목적|내리는)(?: ?곳|지|장소)? ?[:：]?|(?:到着|降車)(?:場所|地)? ?[:：]|目的地 ?[:：]?|行き先 ?[:：]?|(?:下车|下車|到达|到達)(?:地点|地點|地)? ?[:：]?|${ARROW}) ?$`, 'i'),
};
const NOT_LABEL = '(?! ?(?:[:：=]|\\d|at\\b|is\\b|time|point|place|location|address|from\\b|to\\b))'; // "Myeongdong drop-off" 와, 다음 줄의 표 "Drop-off: …" 를 가른다
const AFTER = {
  from: new RegExp(`^ ?(?:から|より|에서|부터|发|發|出发|出發|${ARROW}|to |(?:の|で|に)?(?:お?迎え|ピックアップ|乗車|発)|接机|接機|接车|接車|上车|上車|(?:에서 ?)?(?:픽업|출발|탑승)|(?:pick ?-?up|departure)\\b${NOT_LABEL})`, 'i'),
  to: new RegExp(`^ ?(?:まで|へ(?!の)|까지|(?:으)?로 |行き|(?:で|に)?(?:降車|到着|着(?!陸))|下车|下車|(?:에서? ?)?(?:하차|내려|도착)|drop ?-?(?:off|s)\\b${NOT_LABEL})`, 'i'),
};
/** 그 곳이 그쪽(side)이라는 말이 글에 있는가. right = 있다, wrong = 반대쪽이라는 말이 있다. */
export function directionOf(body, words, side) {
  const other = side === 'from' ? 'to' : 'from';
  const key = flat(words);
  let right = false;
  let wrong = false;
  for (let at = body.indexOf(key); key && at >= 0; at = body.indexOf(key, at + 1)) {
    const before = body.slice(Math.max(0, at - 28), at);
    const after = body.slice(at + key.length, at + key.length + 20);
    const is = (one) => BEFORE[one].test(before) || AFTER[one].test(after);
    // "上午10点到达仁川机场", "仁川空港に到着": 비행기가 내리는 공항은 떠나는 곳이다.
    const lands = side === 'from' && AIRPORT_WORD.test(words) && (/(?:到达|到達|抵达|抵達)了? ?$/.test(before) || /^ ?(?:に|へ) ?(?:到着|着)/.test(after));
    if (is(side) || lands) right = true; else if (is(other)) wrong = true;
  }
  return { right, wrong };
}

// ── 지우고 남은 것 ──
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 그 조각이 글에 있는 자리 모두. 띄어쓰기와 줄바꿈, 큰 글자는 가리지 않는다. */
function spansOf(whole, words) {
  const key = flat(words);
  if (!key) return [];
  return [...whole.matchAll(new RegExp(key.split(' ').map(escape).join('\\s+'), 'gi'))].map((found) => ({ at: found.index, end: found.index + found[0].length }));
}
const inside = (item, spans) => spans.some((span) => item.at >= span.at && item.end <= span.end);
/** 값과 상관없는 숫자: 편명, 나이, 우리 차의 자리 수, 24/7, 줄 번호, 가방 크기, 금액(따로 본다). */
const HARMLESS = [
  /\b(?!AM|PM|NO|US|AT|ON|TO|BY|IN)[A-Z]{2} ?-?\d{2,4}\b/g, /\b(?:[A-Z]\d|\d[A-Z]) ?\d{2,4}\b/g, /\b24\/7\b/g, /^[ \t]*\d{1,2}[.)] /gm,
  /\b(?:aged?|ages) ?:? ?\d{1,2}(?: ?(?:,|and|&|\/|-|to) ?\d{1,2})*(?: ?(?:years?|yrs?)(?: old)?)?\b/gi, /\b\d{1,2}(?: ?(?:,|and|&) ?\d{1,2})* ?-?(?:years?|yrs?|months?)(?: |-)?old\b/gi, /\b\d{1,2} ?(?:y\/?o|yrs?)\b/gi, /\d{1,2} ?(?:살|세(?!트)|歳|岁|歲|개월|か月|个月)/g,
  /\b0?9 ?-?seat(?:s|er|ers)?\b|0?9 ?(?:인승|人乗り?|座)/gi, /\b(?:1\d|2[0-8]) ?-?(?:inch(?:es)?|"|'')|(?:1\d|2[0-8]) ?(?:인치|インチ|寸)/gi, /\b(?:one|two) ?-?way\b|\bone of\b/gi,
];
/** 그 가운데 편명, 나이, 9인승, 가방 크기. */
const FLIGHTS = [HARMLESS[0], HARMLESS[1]];
const AGES = [HARMLESS[4], HARMLESS[5], HARMLESS[6], HARMLESS[7]];
const NO_MATTER = [...AGES, HARMLESS[9]];
const AIRPORT_WORD = /\b(?:airport|terminal|icn|gmp|pus|t[12])\b|공항|空港|机场|機場/i;
const LEFT_NUMBER = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|couple|dozen|several|half)\b|(?:두|세|네|다섯|여섯|일곱|여덟) ?(?:명|분|개|대|번|곳|시간|살|군데)|[一二两兩三四五六七八九十](?=[人名位个個台辆輛天日泊件次回点點時时])/i;
const LEFT_DAY = /\b(?:today|tonight|tomorrow|day after|next (?:week|month|day|mon|tue|wed|thu|fri|sat|sun)\w*|the following day|the next day|(?:day|week|month) (?:before|after|earlier|later|prior)|previous (?:day|week)|weekends?|flexible|any ?day|either day)\b|오늘|내일|모레|다음 ?(?:날|주|달)|주말|아무 ?날|날짜[는가]? ?(?:조정|상관|바꿀)|전날|이튿날|하루 ?(?:전|앞|뒤|먼저|일찍|늦)|그날 말고|今日|明日|明後日|翌日|翌週|前日|前の日|次の日|別の日|[1一]日(?:早|遅|前|後)|繰り上げ|来週|来月|週末|いつでも|今天|明天|后天|後天|第二天|隔天|前一天|前天|[早提晚][前]?一天|另一天|下周|下週|下个?月|周末|週末|哪天都/i;
const LEFT_MONTH = new RegExp(`\\b(?:in|of|early|late|mid|end of|until|during) ${MONTH}\\b|(?<!\\d)\\d{1,2} ?[月월](?! ?\\d)`, 'i');
/** 장소로 보이는 이름. 표에 있는 이름은 auto-quote.js 가 따로 본다. */
const NOT_PLACE = '(?:South |North )?(?:Korea|CocoTrip|Cocotrip|COCOTRIP|English|Korean|Japanese|Chinese|Mandarin|KRW|USD|PayPal|WhatsApp|Gmail|Staria|Singapore|Malaysia|USA|America|Canada|Australia|New|Japan|China|Taiwan|Hong|Thailand|Vietnam|Philippines|Indonesia|India|UK|England|Europe|Germany|France|Mr|Mrs|Ms|Dr|Sirs?|Madam|Team|Advance|Total|Price|Date|Time|We|You|Your|My|Our|The|It|This|Please|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const LEFT_PLACE = [
  new RegExp(`\\b(?:[Ff]rom|[Tt]o|[Vv]ia|[Aa]t|[Ii]n|[Nn]ear|[Vv]isit|[Ss]ee|[Tt]hrough|[Aa]round) (?:the )?(?!${NOT_PLACE})[A-Z][a-z]{2,}`),
  /\b(?!(?:Our|My|The|Your|Any|A|This|That|Private|Nice|Good)\b)[A-Z][\w'-]+(?: [A-Z][\w'-]+)* (?:[Hh]otel|[Ss]tation|[Pp]alace|[Tt]ower|[Mm]arket|[Tt]emple|[Ii]sland|[Bb]each|[Pp]ark|[Mm]all|[Mm]useum|[Rr]esort|[Vv]illage|[Uu]niversity|[Hh]ospital|[Pp]ort)\b/,
  /[가-힣]{2,}(?:역|호텔|궁|공원|시장|해변|해수욕장|마을|터미널|리조트|백화점|미술관|박물관)(?![가-힣]{2})|[\u4e00-\u9fff\u30a0-\u30ff]{2,}(?:駅|ホテル|宮|市場|公園|寺|島|リゾート|站|酒店|宫|公园|市场|岛|村|码头)/,
];
const BAG_WORD = new RegExp(`\\b${EN_BAGS}\\b|${CJK_BAGS}`, 'i');
const SOME_BAGS = new RegExp(`\\b(?:some|few|several|couple of|plus|and|also|with|extra|more|many) (?:[a-z-]+ )?${EN_BAGS}\\b|(?:몇|여러|많은) ?(?:개의? ?)?${CJK_BAGS}|${CJK_BAGS}[이가]? ?(?:많|몇|좀)`, 'i');
const MORE_PEOPLE = /\b(?:plus|as well as|also|and) (?:my|our|another|one more|a) (?:wife|husband|mother|father|parents?|mom|dad|brothers?|sisters?|friends?|aunt|uncle|grand\w+|colleagues?|guide|person|couple)\b/i;
/** 누가 더 온다는 말. 몇 명에 들어 있는지 알 수 없다. */
const JOINING = /\b(?:another|one more|additional|extra) (?:\w+ )?(?:child|kid|baby|adult|person|people|guest|passenger|friend|traveler|traveller)\w*\b|\b(?:join(?:s|ing)?|tag(?:ging)? along|come(?:s)? along|coming along|accompan\w+) ?(?:us|me|too|as well)?\b|(?:友人|友達|家族|夫|妻|主人|両親|父|母|兄|姉|弟|妹|祖[父母]|同僚|子|一人|1人)(?:たち)?(?:も|が(?:もう|加))|もう(?:一人|1人|一名|1名)|(?:还有|還有|另外|再加|加上|外加)[^\n，。,.]{0,6}(?:人|位|孩|朋友|父|母|婴|嬰)|(?:朋友|父母|家人|孩子|老人)(?:也|还|還)|(?:친구|가족|엄마|아빠|어머니|아버지|부모님|남편|아내|형|누나|언니|오빠|동생|동료|한 ?명|일행)(?:도|이? ?더|가 ?더| 추가)/i;
/** "총", "모두" 라는 말이 있어야 합계다. */
const TOTAL = '(?:\\b(?:total|altogether|in all|all together|overall)\\b|합계|총|모두|전부|合計|全部で|計|一共|总共|總共|共|合计)';
const isTotal = (whole, { at, end }) => new RegExp(`${TOTAL} ?(?:of|is|で|は)? ?[:：]? ?$`, 'i').test(whole.slice(Math.max(0, at - 20), at)) || new RegExp(`^ ?(?:in )?${TOTAL}(?! ?(?:price|cost|fare|rate|quote))`, 'i').test(whole.slice(end, end + 14));
const sum = (items) => items.reduce((all, item) => all + item.count, 0);

const JOINED = /\b(?:and|or|then|via|plus|to)\b|(?:terminal|\bt) ?1.*(?:terminal|\bt) ?2|(?:terminal|\bt) ?2.*(?:terminal|\bt) ?1|[&+;|>]|(?:와|과|랑|하고|및) |[와과]\s|と(?!う)|和(?!平)|跟|及|或|→| - |[(（)）⇄↔]|\b(?:drop|pick|stop)\w*\b|\b(?:hotels|airbnbs|apartments|terminals|houses)\b/i;
/** 쉼표 뒤에 시나 나라를 덧붙인 것("Myeongdong, Seoul")만 한 곳이다. 동네 둘, 도시 둘은 두 곳이다. */
const WIDER = /^(?:seoul|busan|incheon|(?:south )?korea|hongcheon|gapyeong|chuncheon|pyeongchang|gangneung|sokcho|gyeongju|jeonju|yeosu|daegu|daejeon|suwon|gangwon(?:-do)?|ソウル|釜山|韓国|首尔|首爾|韩国|韓國)(?: city| area)?$/i;
function twoPlaces(words) {
  if (JOINED.test(plain(words))) return true;
  const parts = plain(words).split(/[,、，/・·\n]/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 && (parts.length > 3 || parts.filter((part) => WIDER.test(part)).length < parts.length - 1 || parts.every((part) => WIDER.test(part)));
}
/** 투어 이름에 붙어도 같은 투어인 말. 반나절, 오후, 1박, 다른 곳의 이름은 여기 없다. */
const TOUR_TRIM = /\b(?:private|full-?day|one-?day|day|tours?|trip|the|a|island|folk village|lake)\b|ツアー|観光|日帰り|[1一]日|\bto\b|游|遊|观光|觀光|的|の|투어/gi;
const TOUR_WORD = /\btours?\b|ツアー|観光|游|遊|观光|觀光/i;
const ONE_TOUR = /^(?:dmz|danyang|seoraksan|suwon|majang|gyeongju|winter snow|(?:seoul|busan)(?: city)?|丹陽|丹阳|雪岳山|慶州|庆州|水原|ソウル(?:市内)?|釜山(?:市内|市区)?|首尔(?:市区)?)$/i;
/** 소문자로 쓴 말은 이것만 곳의 이름이다. "Myeongdong again" 의 again 은 아니다. */
const PLACE_WORD = /^(?:[^a-z].*|our|my|the|a|in|at|of|de|hotel|airbnb|guest-?house|hostel|accommodation|apartment|airport|terminal|international|intl|station|area|city|district|street|park|resort|beach|island|market|palace|tower|t[12]|incheon|icn|gimpo|gimhae|seoul|busan|korea|south|myeong-?dong|hongdae|hong-?dae|hongik|gangnam|itaewon|insa-?dong|jongno|jamsil|dongdaemun|namdaemun|yongsan|mapo|yeouido|seongsu|haeundae|gwangalli|seomyeon|nampo-?dong|suwon|everland|nami|chuncheon|gapyeong|pyeongchang|yongpyong|gangneung|sokcho|gyeongju|jeonju|andong|yeosu|daegu|daejeon)$/;
const PLACE_CJK = /[再又还還也或或晚早]|また|もう|後で|(?<![ぁ-ん])も/;
const oddPlace = (words) => PLACE_CJK.test(words) || /\d/.test(plain(words).replace(/(?:terminal|\bt|第|제) ?[12](?!\d)/gi, '')) || plain(words).split(/[ ,()]+/).some((word) => /[a-z]/i.test(word) && !PLACE_WORD.test(word));
/** 곳의 이름 안에 있으면 안 되는 말. 여기 묻히면 아래의 표에서 보이지 않는다. */
const IN_PLACE = /\b(?:(?:sun|mon|tues|wednes|thurs|fri|satur)day|round|one|later|hours?|mins?|minutes|baby|babies|kids?|child\w*|evening|morning|night|noon|late|early|again|today|tomorrow|person|people|pax|guests?|bags?|luggage|suitcases?|not|no|without|with|by|for|before|after|until|if|return|back|both|each|either|another|extra|only|wait\w*|two|three|separate\w*)\b/i;
const UNIT_WORDS = new RegExp(`\\b(?:${EN_PEOPLE}|${EN_BAGS}|${SEAT}|family|group|party|total|of|us|count|number|x|ppl)\\b`, 'gi');
const FIRST_NUMBER = new RegExp(`\\b${EN_N}\\b`, 'i');
/** 확인한 값을 표로 바꾼 글에서 알아듣지 못한 말을 찾는다. */
function leftWords(whole, { trip = { from: { words: '' }, to: { words: '' }, time: '', timeKind: '' }, reading, tourWords, dates, times, people, foundBags, seats, childSeats, asks, names, subject = false }) {
  const own = Array.from({ length: whole.length }, () => '');
  const taken = [];
  const put = (spans, mark, extra = () => '') => { for (const { at, end } of spans) { if (taken.some((item) => at < item.end && end > item.at)) continue; taken.push({ at, end }); own.fill('\0', at, end); own[at] = ` ${mark} ${extra(whole.slice(at, end))} `; } };
  const places = [trip.from.words, trip.to.words];
  if (reading.trips.some((item) => [item.from.words, item.to.words].some((words) => /\n/.test(words)))) return 'places';
  if (places.some((words) => IN_PLACE.test(words) || oddPlace(words) || twoPlaces(words))) return places.join(' / ');
  const tour = reading.service === 'tour';
  if (tour && tourWords && !ONE_TOUR.test(plain(tourWords).replace(TOUR_TRIM, ' ').trim().replace(/\s+/g, ' '))) return tourWords;
  const flights = new Set(FLIGHTS.flatMap((one) => (whole.match(one) || []).map((found) => found.replace(/[ -]/g, ''))));
  if (flights.size > 1) return [...flights].join(' / ');
  const same = flat(trip.from.words) === flat(trip.to.words);
  const counted = [...dates, ...times, ...people, ...foundBags, ...seats];
  for (const [words, mark] of [[tourWords, MARK.Y], [trip.from.words, MARK.F], [same ? '' : trip.to.words, MARK.G]].sort((a, b) => b[0].length - a[0].length)) {
    const spans = spansOf(whole, words);
    if (spans.some((span) => counted.some((item) => item.at < span.end && item.end > span.at))) return words;
    put(spans, mark);
  }
  // 제목의 "Seoul to Busan": 적은 곳이 든 도시의 이름도 같은 쪽으로 본다.
  const city = (words) => /(?:^|, ?)(seoul|busan)$/i.exec(words)?.[1].toLowerCase() || '';
  const [home, away] = places.map(city);
  if (home !== away) for (const [name, mark] of [[home, MARK.F], [away, MARK.G]]) if (name) put([...whole.matchAll(new RegExp(`\\b${name}\\b`, 'gi'))].map((found) => ({ at: found.index, end: found.index + name.length })), mark);
  const inner = (piece) => (/[a-z]/i.test(piece) ? piece.replace(/(\d)(?=(?:pax|ppl)\b)/i, '$1 ').replace(FIRST_NUMBER, ' ').replace(UNIT_WORDS, ' ').replace(/\d+/g, 'number').replace(/[^a-z'-]+/gi, ' ').trim() : '');
  const weekdayOf = (value) => `(?:${WEEKDAYS[new Date(`${value}T00:00:00Z`).getUTCDay()].source})`;
  for (const { at, end, value } of dates) {
    const before = new RegExp(`(?<![a-z])${weekdayOf(value)}[.,]? ?(?:the )?$`, 'i').exec(whole.slice(Math.max(0, at - 20), at));
    const after = new RegExp(`^ ?[,(]? ?${weekdayOf(value)}(?![a-z])\\)?`, 'i').exec(whole.slice(end, end + 20)) || /^ ?\([日月火水木金土일월화수목금토]\)/.exec(whole.slice(end, end + 5));
    put([{ at: at - (before ? before[0].length : 0), end: end + (after ? after[0].length : 0) }], MARK.D);
  }
  const kind = reading.trips[0]?.time.kind;
  put(times, kind === 'arrival' ? MARK.A : kind === 'departure' ? MARK.X : MARK.P);
  put(people, MARK.N, inner);
  put(foundBags.filter((item) => item.value > 0), MARK.B, inner);
  put(seats, MARK.C, inner);
  put([...whole.matchAll(new RegExp(`\\b${SEAT}\\b|${CJK_SEAT}`, 'gi'))].map((found) => ({ at: found.index, end: found.index + found[0].length })), MARK.C);
  const all = (one) => [...whole.matchAll(one)].map((found) => ({ at: found.index, end: found.index + found[0].length }));
  for (const one of NO_MATTER) put(all(one), MARK.J);
  put(all(HARMLESS[8]), MARK.S);
  if (all(HARMLESS[9]).length > 1) return 'sizes';
  for (const one of FLIGHTS) put(all(one), MARK.K);
  const marked = [...own].map((mark, i) => (mark === '\0' ? '' : mark || whole[i])).join('');
  // 떠나는 곳이 투어의 이름 안에만 있으면("Busan tour" 의 Busan) 손님이 타는 곳을 말한 것이 아니다.
  if (places.some((words, i) => words && !(i && same) && !marked.includes(i ? MARK.G : MARK.F))) return 'places';
  if (tour && tourWords && !TOUR_WORD.test(whole)) return 'tour';
  // 사람 수는 어디서든 꼭 한 번 적는다. 제목에 되풀이한 것도 다른 일행일 수 있다.
  const rows = [...reading.people.adults, ...reading.people.children, reading.people.total].filter((row) => row && (row.words || row.count)).length;
  if (marked.split(MARK.N).length - 1 > rows + (subject ? 1 : 0)) return 'people';
  if (/[가-힣]/.test(marked)) return marked.replace(/[^가-힣 ]/g, '').trim(); // 한국어 글은 언제나 사람이 본다
  const language = /[\u3040-\u30ff]/.test(marked) ? 'ja' : /[\u4e00-\u9fff]/.test(marked) ? 'zh' : 'en';
  return unknownWords(marked, { language, tour, asks, seats: childSeats, fromAirport: AIRPORT_WORD.test(trip.from.words), toAirport: AIRPORT_WORD.test(trip.to.words), hasDate: dates.length > 0, names, subject });
}

/**
 * 숫자 가운데 무엇인지 아는 것의 자리: 날짜, 시각, 사람, 짐, 카시트, 편명, 나이, 가방 크기, 금액. 연락처를 가릴 때 이것만 남긴다(auto-quote-hide.js).
 * firm = 그 숫자만 보아도 전화번호의 한 토막이 아니다. 편명은 아니다("HP 9123 4567").
 */
export function knownNumbers(text, today) {
  const whole = plain(text);
  const all = (one) => [...whole.matchAll(new RegExp(one.source, one.flags.includes('g') ? one.flags : `${one.flags}g`))].map((found) => ({ at: found.index, end: found.index + found[0].length }));
  return [
    ...[...scanDates(text, today).filter((item) => /^20[2-4]/.test(item.value)), ...scanTimes(text), ...scanPeople(text), ...scanBags(text), ...scanNumbers(text, SEAT_FORMS), ...NO_MATTER.flatMap(all), ...all(HARMLESS[8]), ...all(SIGNS.MONEY)].map(({ at, end }) => ({ at, end, firm: true })),
    ...FLIGHTS.flatMap(all).map((item) => ({ ...item, firm: false })),
  ];
}

/**
 * AI 가 옮긴 말(parseReading) + 글 → 확인한 사실. text = AI 가 읽은 바로 그 글. names = 보낸 사람의 이름(글 끝의 서명을 알아보는 데만 쓴다). subject = 첫 줄이 메일의 제목이다.
 * @returns {{ text: string, isQuote: boolean, service: string, trips: object[], tourWords: string, pax: number|null, bags: number|null, childSeats: number, asks: string[], signs: string[], odd: string[], unclear: string[], plain: boolean, unknown: string, times: string[] }}
 *   plain = 글의 모든 말을 알아들었다. 아니면 unknown 에 남은 말이 있다. times = 글에 있는 시각 모두
 *   odd = 사람이 볼 까닭. unclear = 적혀 있으나 가를 수 없어 손님께 다시 물을 것(DATE, TIME)
 */
export function readFacts(reading, text, today, { names = [], subject = false } = {}) {
  const whole = plain(text);
  const body = flat(text);
  const inText = (words) => Boolean(words) && body.includes(flat(words));
  const odd = new Set();
  const unclear = new Set();
  const dates = scanDates(text, today);
  const times = scanTimes(text);
  const usedDates = new Set();
  const usedTimes = new Set();
  let left = whole;
  const wipe = (spans) => { for (const { at, end } of spans) left = left.slice(0, at) + ' '.repeat(end - at) + left.slice(end); };

  const place = (given) => {
    if (!inText(given.words)) { if (given.words) odd.add('PLACE'); return { words: '', korean: '' }; }
    return { words: given.words.replace(/\s+/g, ' ').trim(), korean: given.korean };
  };
  // 타는 말이 없는 시각은 날짜 바로 옆에 있거나 "Time:" 표일 때만 타는 때로 본다. 편명이 있는 글이면 비행기의 시각일 수 있다.
  const flown = (part) => FLIGHTS.some((one) => new RegExp(one.source).test(part));
  const besideDate = (spot) => {
    if (!spot) return false;
    if (/(?:^|\n) ?(?:time|時間|时间|시간) ?[:：\n] ?$/i.test(whole.slice(0, spot.at))) return !flown(reading.trips.length > 1 ? whole.slice(Math.max(0, spot.at - 70), spot.end + 30) : whole);
    const near = (from, to) => to >= from && /^[\s,.()a-z、，の]{0,14}$/i.test(whole.slice(from, to));
    return !flown(whole) && dates.some((item) => near(item.end, spot.at) || near(spot.end, item.at));
  };
  // 공항에 가는 길에 무슨 시각인지 말이 없으면("to the airport on January 20 at 10:00") 공항에 닿을 때일 수 있어 다시 묻는다. "10時に明洞から" 는 타는 때다.
  const leavesNext = (spot, from) => { const next = flat(whole.slice(spot.end, spot.end + from.length + 8)).replace(/^(?:に|頃|ごろ|、|，|,)+/, ''); return flat(from) !== '' && next.startsWith(flat(from)) && /^(?:の?ホテル)?(?:から|より|出発|发车|出发)/.test(flat(whole.slice(spot.end, spot.end + from.length + 24)).replace(/^(?:に|頃|ごろ|、|，|,)+/, '').slice(flat(from).length)); };
  const trips = reading.trips.map((trip) => {
    const date = inText(trip.date.words) ? findDates(trip.date.words, today).find((item) => item.value === trip.date.value) : null;
    // 같은 날로 읽은 자리가 여럿이면 하나라도 가를 수 없거나 요일이 어긋나면 모른다: 제목 "3月4日", 본문 "03/04/2027（土）".
    const wrong = date && dates.some((item) => item.value === date.value && item.unclear);
    if (date) usedDates.add(date.value);
    if (wrong || (trip.date.words && !date && dates.some((item) => item.unclear))) unclear.add('DATE');
    // 시각: 그 조각이 있는 자리에서, 적은 때가 정말 타는 때(pickup)나 내리는 때(arrival)인지 본다.
    const spot = inText(trip.time.words) ? times.find((item) => (item.value === trip.time.value || item.unclear) && inside(item, spansOf(whole, trip.time.words))) : null;
    const role = spot ? timeRole(whole, spot, trip.to.words) : '';
    const fits = trip.time.kind === 'arrival' ? role === 'arrival' : trip.time.kind === 'pickup' ? role === 'pickup' || (role === '' && besideDate(spot) && !(TO_AIRPORT.test(trip.to.words) && !leavesNext(spot, trip.from.words))) : false;
    if (spot) usedTimes.add(spot.value);
    const midnight = Boolean(spot) && isMidnight(whole, spot);
    if (midnight) unclear.add('TIME');
    if (spot && (spot.unclear || (!fits && trip.time.kind !== 'departure'))) unclear.add('TIME');
    const from = place(trip.from);
    const to = place(trip.to);
    if (from.words && to.words) {
      const start = directionOf(body, from.words, 'from');
      const end = directionOf(body, to.words, 'to');
      // 이동이 하나면 반대라는 말이 한 번만 있어도, 어느 쪽인지 말이 전혀 없어도 사람이 본다.
      if (reading.trips.length > 1 ? (start.wrong && !start.right) || (end.wrong && !end.right) : start.wrong || end.wrong || (!start.right && !end.right)) odd.add('PLACE');
    }
    return {
      date: date && !wrong ? date.value : '', time: spot && !spot.unclear && fits && !midnight ? spot.value : '', timeKind: trip.time.kind, from, to,
      stops: trip.stops.map((stop) => { if (!stop.words) odd.add('PLACE'); return { ...place(stop), minutes: stop.minutes }; }),
    };
  });
  // "5일 또는 6일" 은 두 번 타는 것이 아니다. 어느 날인지 다시 묻는다.
  if (dates.some((item) => item.either)) { odd.add('DATE_OR'); for (const trip of trips) trip.date = ''; }
  if (dates.some((item) => item.range)) odd.add('DATE_RANGE');
  if (!odd.has('DATE_OR') && dates.some((item) => !item.unclear && !usedDates.has(item.value))) odd.add('MORE_DATES');
  if (dates.some((item) => item.unclear && !usedDates.has(item.value))) unclear.add('DATE');
  if (times.some((item) => !usedTimes.has(item.value))) odd.add('MORE_TIMES');

  // 사람과 짐: 옮긴 줄마다 글의 숫자 하나를 쓴다. 한 숫자를 두 번 쓰지 못하고, 쓰지 않은 숫자가 남으면 안 된다.
  const counted = (items, pool, allowed = () => true) => items.filter((item) => item.words || item.count).map((item) => {
    const spans = item.words ? spansOf(whole, item.words) : [];
    const hit = pool.find((found) => !found.used && found.value === item.count && inside(found, spans) && allowed(found));
    if (!hit) { odd.add('NUMBER'); return { ...item, count: 0 }; }
    hit.used = true;
    return item;
  });
  const people = scanPeople(text);
  const adults = counted(reading.people.adults, people, (found) => found.who !== 'child');
  const children = counted(reading.people.children, people, (found) => found.who === 'child');
  const total = reading.people.total ? counted([reading.people.total], people, (found) => found.who === 'all' || (found.who === 'adult' && people.length === 1))[0]?.count || null : null; // "4 adults + 2 seniors + 2 children" 의 4 는 모두가 아니다
  const parts = sum(adults) + sum(children);
  // 전체와 나눈 수가 함께 있으면, 둘이 꼭 맞아야 한다. "4 adults + 4 children" 의 한쪽을 전체로 옮겼을 수 있다.
  if (total && parts && !(adults.length && children.length && parts === total)) odd.add('PEOPLE');
  // "5 people (2 children)", "一共5个人，2个小孩", "4 adults (2 seniors)": 모두를 어른으로 옮기면 안에 든 사람을 두 번 센다.
  const used = people.filter((found) => found.used);
  const within = (items) => items.some((found) => items.some((other) => other.at > found.end && /^ ?[(（:：][^)）\n]*$/.test(whole.slice(found.end, other.at))));
  if (!total && used.length > 1 && (used.some((found) => found.who === 'all') || within(used))) odd.add('PEOPLE');
  const pax = total || parts || null;
  // 읽지 않은 수가 남으면 모른다. 같은 말을 두 번 적은 것도("4pax" 두 줄) 같은 사람들인지 다른 일행인지 모른다.
  // 메일의 제목이 본문의 모두를 한 번 되풀이한 것만 괜찮다. 이동이 여럿이면 이동마다 한 번씩 적는다(그 글은 언제나 사람이 본다).
  const firstLine = subject && whole.includes('\n') ? whole.indexOf('\n') : 0;
  const again = people.filter((found) => !found.used && found.value === pax && found.who === 'all' && people.some((other) => other.used && flat(whole.slice(other.at, other.end)) === flat(whole.slice(found.at, found.end))));
  const repeats = reading.trips.length > 1 ? again.length < reading.trips.length : again.length === 1 && (again[0].end <= firstLine) !== people.some((found) => found.used && found.end <= firstLine);
  if (people.some((found) => !found.used && !(repeats && again.includes(found)))) odd.add('PEOPLE');

  const foundBags = scanBags(text);
  const bagRows = counted(reading.bags, foundBags);
  const bags = bagRows.length ? sum(bagRows) : null;
  if (foundBags.some((found) => !found.used && !(bagRows.length > 1 && found.value === bags && isTotal(whole, found)))) odd.add('BAGS');

  // "2 suitcases and 1 backpack, 3 bags in total" 의 셋을 모두 옮기면 짐이 곱이 된다.
  if (bagRows.length > 1 && foundBags.some((found) => found.used && isTotal(whole, found))) odd.add('BAGS');

  // "3 bags (2 large, 1 small)": 나눈 것을 모두와 함께 더하면 곱이 된다. 가방이라는 말 없이 크기만 적은 것은 앞의 가방을 나눈 것일 수 있다.
  const usedBags = foundBags.filter((found) => found.used).sort((a, b) => a.at - b.at);
  const sizeOnly = ({ at, end }) => !BAG_WORD.test(whole.slice(at, end));
  if (usedBags.length > 1 && (within(usedBags) || usedBags.some((found, i) => i > 0 && sizeOnly(found) && usedBags.slice(0, i).some((other) => !sizeOnly(other))) || (usedBags.length > 2 && usedBags.some((found) => found.value * 2 === bags)))) odd.add('BAGS');

  const signs = signsOf(text);
  let childSeats = 0;
  const refused = NO_SEAT.test(whole);
  const asked = signs.includes('CHILD_SEAT') && !refused;
  const seats = scanNumbers(text, SEAT_FORMS);
  const given = reading.childSeats;
  if (given && given.count !== 0 && asked && inText(given.words) && SIGNS.CHILD_SEAT.test(plain(given.words))) {
    childSeats = seats.length === 1 ? seats[0].value : given.count || 1;
    // 개수는 글의 숫자와 같아야 한다. 숫자가 없으면 "a child seat" 처럼 하나일 때만 안다.
    if (seats.length ? seats.length > 1 || seats[0].value !== (given.count || 1) : childSeats !== 1 || /\b(?:seats|boosters)\b/i.test(whole.match(new RegExp(SEAT, 'i'))?.[0] || '') || (sum(children) > 1 && new RegExp(CJK_SEAT).test(whole))) odd.add('CHILD_SEAT');
    // 아이가 둘이거나 몇인지 모르는데 개수가 없으면, "a child seat" 이나 "child seat for the 4-year-old" 일 때만 하나로 안다.
    const mentions = [...whole.matchAll(new RegExp(`${SEAT}|${CJK_SEAT}`, 'gi'))].length;
    const forOne = new RegExp(`${SEAT} for (?:the |our |my |a )?\\d{1,2}[ -]?(?:years?|yrs?|y\\/?o)(?:[ -]?old)?(?![a-z-])(?! ?(?:and|,|&) ?(?:a |the |our )?\\d{1,2}[ -]?y)`, 'i').test(whole);
    const single = new RegExp(`\\b(?:an?|one) (?:[a-z]+ )?${SEAT}(?! for)`, 'i').test(whole);
    if (mentions > 1 || (!seats.length && !forOne && sum(children) !== 1 && !(single && !children.length))) odd.add('CHILD_SEAT');
    // 어른만 센 글의 카시트에는 세지 않은 아이가 앉는다: "7 adults … a child seat for our 3-year-old".
    if (!children.length && people.length && people.every((found) => found.who === 'adult')) odd.add('PEOPLE');
    // 필요 없다거나 직접 가져온다는 말일 수 있으면 더하지 않는다.
    if (SEAT_DOUBT.test(whole)) { childSeats = 0; odd.add('CHILD_SEAT'); }
  } else if (given && given.count !== 0) odd.add('CHILD_SEAT');
  if (asked !== (childSeats > 0)) odd.add('CHILD_SEAT');
  if (signs.includes('STOP') && !trips.some((trip) => trip.stops.length)) odd.add('STOPS');
  const tourWords = inText(reading.tourWords) ? reading.tourWords : '';

  // 읽은 것을 모두 지운다. 남은 숫자, 날, 아이, 장소는 아무도 설명하지 못한 것이다.
  const places = [tourWords, ...trips.flatMap((trip) => [trip.from.words, trip.to.words, ...trip.stops.map((stop) => stop.words)])].filter(Boolean);
  for (const words of places) wipe(spansOf(whole, words));
  wipe([...dates, ...times, ...people, ...foundBags, ...seats]);
  for (const match of whole.matchAll(new RegExp(`${SEAT}|${CJK_SEAT}`, 'gi'))) wipe([{ at: match.index, end: match.index + match[0].length }]);
  for (const form of [...HARMLESS, new RegExp(SIGNS.MONEY.source, 'gi')]) left = left.replace(form, (found) => ' '.repeat(found.length));
  const minutes = new Set(trips.flatMap((trip) => trip.stops.map((stop) => stop.minutes)).filter(Boolean));
  left = left.replace(/(\d{1,3}) ?(?:-? ?min(?:ute)?s?\b|분|分(?:間|钟|鐘)?)/gi, (found, n) => (minutes.has(Number(n)) ? ' '.repeat(found.length) : found));
  const years = new Set([...usedDates].map((value) => value.slice(0, 4)));
  left = left.replace(/\b20\d\d\b/g, (found) => (years.has(found) ? '    ' : found));
  // "두 번의 이동" 처럼 이동의 수와 같은 말.
  left = left.replace(new RegExp(`\\b${EN_N} (?:transportations?|transfers?|rides?|trips?)\\b`, 'gi'), (found, n) => (number(n) === trips.length ? ' '.repeat(found.length) : found));
  if (LEFT_NUMBER.test(left)) odd.add('NUMBER_LEFT');
  const weekdays = new Set([...usedDates].map((value) => new Date(`${value}T00:00:00Z`).getUTCDay()));
  const otherDay = WEEKDAYS.some((day, i) => !weekdays.has(i) && new RegExp(`(?<![a-z])(?:${day.source})(?![a-z])`, 'i').test(left.replace(/\b(?:sat|sun|wed|mar)\b/g, ' ')));
  if (usedDates.size && !odd.has('DATE_OR') && (otherDay || LEFT_DAY.test(left) || LEFT_MONTH.test(left))) odd.add('MORE_DATES');
  // 나이를 적었으면 그만큼 아이로 세어져 있어야 한다: "2 adults and our 3-year-old".
  const grownUp = whole.replace(new RegExp(`${SEAT} for (?:the |our |my |a )?\\d{1,2}[ -]?(?:years?|yrs?|y\\/?o)(?:[ -]?old)?`, 'gi'), ' ');
  const ages = AGES.reduce((all, one) => all + (grownUp.match(one) || []).flatMap((found) => found.match(/\d+/g) || []).length, 0);
  if (ages > sum(children)) odd.add('PEOPLE');
  const childLeft = CHILD_WORD.test(left);
  if (childLeft && (!children.length || (BABY_WORD.test(left) && !children.some((row) => BABY_WORD.test(row.words)))) || MORE_PEOPLE.test(left) || JOINING.test(left)) odd.add('PEOPLE');
  if (SOME_BAGS.test(left) || (bags === null && reading.service === 'tour' && BAG_WORD.test(left))) odd.add('BAGS');
  if (LEFT_PLACE.some((form) => { const found = form.exec(left); return found && !places.some((words) => flat(words).includes(flat(found[0]).split(' ').pop())); })) odd.add('PLACE');
  // 한 칸에 두 곳을 적었으면 들르는 곳을 모르는 것이다.
  if (trips.some((trip) => [trip.from.words, trip.to.words].some((words) => twoPlaces(words)))) odd.add('PLACE');
  const unknown = trips.length > 1 || trips.some((trip) => trip.stops.length) ? 'rides' : leftWords(whole, { trip: trips[0], reading, tourWords, dates, times, people, foundBags, seats, childSeats, asks: reading.asks, names, subject });
  return {
    plain: !unknown, unknown, times: [...new Set(times.map((item) => item.value))],
    text: whole, isQuote: reading.isQuote, service: reading.service, trips, tourWords, pax, bags, childSeats, asks: [...new Set(reading.asks)], signs: signs.filter((name) => !COMPARED.includes(name)), odd: [...odd], unclear: [...unclear],
  };
}
