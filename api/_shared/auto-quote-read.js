/**
 * 견적 문의에서 사실만 읽기 (운영자 2027-01-02 "전시스템 자동화하랬자나"). 저장, 발송, 통신은 하지 않는다.
 *
 * AI 는 글에서 찾아 옮겨 적기만 한다: 값마다 글에 있는 그대로의 조각(words)을 붙인다. 그 값을 믿지 않고 여기서 다시 읽는다.
 *   1. 조각이 정말 글에 있고, 그 조각에서 코드도 같은 날짜·시각·숫자를 읽는다
 *   2. 글에 있는 날짜·시각·인원·짐을 코드가 따로 모두 찾아, 아무도 쓰지 않은 것이 남으면 odd 에 적는다 (사람이 본다)
 * 확실하지 않은 것은 빈칸으로 둔다. 지어내거나 어림하지 않는다.
 */
import { isCalendarDate } from './calendar-date.js';

const plain = (value) => String(value || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'").replace(/[\u2013\u2014\u2212\u301c\uff5e]/g, '-').replace(/[ \t\u00a0]+/g, ' ');
const flat = (value) => plain(value).replace(/\s+/g, ' ').trim().toLowerCase();

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8 };
const EN_N = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const CJK_N = '(\\d{1,3}|[一二两兩三四五六七八九十]|한|두|세|네|다섯|여섯|일곱|여덟)';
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

/** 글에 있는 날짜 모두. 해가 없으면 다음에 오는 그 날. unclear = 달과 날을 가를 수 없거나 요일이 안 맞는다. range = "20일부터 25일". */
export function findDates(text, today) {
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
        at, value,
        unclear: parts.unclear === true || !isCalendarDate(value) || (weekday !== null && new Date(`${value}T00:00:00Z`).getUTCDay() !== weekday),
        range: RANGE_AFTER.test(rest.slice(at + match[0].length, at + match[0].length + 30)),
      });
      return ' '.repeat(match[0].length); // 같은 자리를 다른 꼴로 또 읽지 않는다
    });
  }
  return found.sort((a, b) => a.at - b.at).map(({ value, unclear, range }) => ({ value, unclear, range }));
}

// ── 시각 ──
const PM = /^(?:p|午後|下午|晚上|傍晚|夜|오후|저녁|밤)/i;
const AM = /^(?:a|午前|上午|早上|凌晨|朝|오전|아침|새벽)/i;
/** 글에 있는 시각 모두(24시간). "9:30" 처럼 오전인지 오후인지 모르면 unclear. */
export function findTimes(text) {
  let rest = plain(text);
  const found = [];
  const push = (at, hour, minute, half, unclear = false) => {
    if (hour > 23 || minute > 59 || (half && (hour < 1 || hour > 12) && !(hour <= 23 && PM.test(half)))) return false;
    const h = !half ? hour : PM.test(half) ? (hour >= 12 ? hour : hour + 12) : hour === 12 ? 0 : hour;
    found.push({ at, value: `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, unclear });
    return true;
  };
  const take = (form, read) => { rest = rest.replace(form, (...args) => { const end = args.findIndex((item) => typeof item === 'number'); return read(args.slice(0, end), args[end]) ? ' '.repeat(args[0].length) : args[0]; }); };
  take(/(?<![\d:.])(\d{1,2})[:.](\d{2}) ?([ap])\.? ?m\b\.?/gi, (m, at) => push(at, +m[1], +m[2], m[3]));
  take(/(?<![\d:.])(\d{1,2}) ?([ap])\.? ?m\b\.?/gi, (m, at) => push(at, +m[1], 0, m[2]));
  take(/(午前|午後|上午|下午|早上|晚上|傍晚|凌晨|朝|夜|오전|오후|아침|저녁|밤|새벽)?の? ?(\d{1,2}) ?(?:(時|时|点|點|시)(?![間间간]) ?(?:(半|반)|(\d{1,2}) ?(?:分|분))?|:(\d{2}))(?!\d)/g, (m, at) => {
    const half = m[1] && (PM.test(m[1]) || AM.test(m[1])) ? m[1] : '';
    if (!m[3] && !half) return false; // "09:30" 은 아래에서
    const hour = +m[2];
    return push(at, hour, m[4] ? 30 : +(m[5] || m[6] || 0), half, !half && m[3] !== '時' && hour <= 12 && m[2].length < 2);
  });
  take(/(?<![\d:.])(\d{1,2}):(\d{2})(?::00)?(?![\d:])/g, (m, at) => push(at, +m[1], +m[2], '', m[1].length === 1 && +m[1] > 0));
  take(/\b(\d{1,2})h(\d{2})\b/gi, (m, at) => push(at, +m[1], +m[2], ''));
  take(/\b([01]\d|2[0-3])([0-5]\d) ?h(?:ou)?rs?\b/gi, (m, at) => push(at, +m[1], +m[2], ''));
  take(/\b(?:noon|midday)\b|(?<!下)正午|정오/gi, (m, at) => push(at, 12, 0, ''));
  take(/\bmidnight\b|자정|真夜中|半夜/gi, (m, at) => push(at, 0, 0, '', true)); // 어느 날의 밤인지 모른다
  return found.sort((a, b) => a.at - b.at).map(({ value, unclear }) => ({ value, unclear }));
}

// ── 사람과 짐 ──
const EN_PEOPLE = '(?:people|persons?|pax|passengers?|guests?|adults?|kids?|child(?:ren)?|infants?|bab(?:y|ies)|toddlers?|seniors?|teen(?:ager)?s?|travell?ers?|tourists?|of us)';
const CJK_PEOPLE = '(?:명|人(?!乗|乘|座)|名(?!洞)|位|口|大(?!型|号|號|件|的|きい|行|箱)|小孩|孩子|子供)';
const EN_BAGS = '(?:suitcases?|luggages?|bags?|baggages?|carry-? ?ons?|backpacks?|cases|trunks?|trolleys?)';
const CJK_BAGS = '(?:スーツケース|トランク|荷物|手荷物|バッグ|行李箱?|箱子|旅行箱|背包|캐리어|짐|수하물|가방|배낭)';
function findNumbers(text, forms) {
  let rest = plain(text);
  const found = [];
  for (const form of forms) {
    rest = rest.replace(form, (...args) => {
      const end = args.findIndex((item) => typeof item === 'number');
      const value = number(args.slice(1, end).find((item) => item !== undefined));
      if (value === null) return args[0];
      found.push({ at: args[end], value });
      return ' '.repeat(args[0].length);
    });
  }
  return found.sort((a, b) => a.at - b.at).map(({ value }) => value);
}
export const findPeople = (text) => findNumbers(text, [
  new RegExp(`\\b(?:family|group|party|total) of ${EN_N}\\b`, 'gi'),
  new RegExp(`\\b${EN_N} (?:[a-z-]+ ){0,2}?${EN_PEOPLE}\\b`, 'gi'),
  new RegExp(`\\b${EN_PEOPLE} ?(?:count|number)? ?[:=\\n] ?(\\d{1,3})(?![\\d:/])`, 'gi'),
  new RegExp(`${CJK_N} ?(?:个|個)? ?${CJK_PEOPLE}`, 'g'),
  /(?:大人|成人|子供|子ども|こども|儿童|兒童|小孩|성인|어른|아이|아동) ?[:：]? ?(\d{1,2})(?!\d| ?[歳岁歲세살月월/])/g,
]);
export const findBags = (text) => [...findNumbers(text, [
  new RegExp(`\\b${EN_N} (?:x )?(?:[a-z-]+ ){0,3}?${EN_BAGS}\\b`, 'gi'),
  new RegExp(`\\b${EN_BAGS} ?[:=\\n] ?(\\d{1,2})(?![\\d:/])`, 'gi'),
  new RegExp(`\\b${EN_N} (?:x )?(?:large|big|medium|small|checked|check-?in|cabin|hand|carry-? ?on)\\b(?! ?(?:car|van|group|famil|child|kid))`, 'gi'),
  new RegExp(`${CJK_BAGS}(?:は|が|を|은|는|이|가)? ?[:：]? ?${CJK_N}(?= ?(?:個|个|개|つ|件|$))`, 'g'),
  new RegExp(`${CJK_N} ?(?:個|个|件|개) ?の?(?:大|中|小|大型|28寸|大きな|큰 ?)?${CJK_BAGS}`, 'g'),
]), ...(/\b(?:no|without(?: any)?|zero) (?:large |big |checked )?(?:suitcases?|luggage|bags|baggage)\b|荷物(?:は)?(?:なし|ありません)|(?:没有|沒有|无)行李|짐(?:은|이)? ?없/i.test(plain(text)) ? [0] : [])];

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
  ROUND_TRIP: /\b(?:round ?-?trip|return (?:trip|transfer|journey)|both ways|two ?-?way|wait(?:ing)? (?:for us|there|and))\b|왕복|대기|往復|待機|往返|来回|來回|等候/i,
  MULTI_DAY: /\b(?:\d{1,2}|two|three|four|five|six|seven|several|few|multiple|multi) ?-?(?:full )?days?\b|\b\d{1,2} nights?\b|\b(?:whole|entire) (?:trip|stay|week)\b|박 ?\d|\d ?박|며칠|[2-9]일 ?(?:동안|간|여행)|\d泊|日間|[2-9两兩三四五六七]天|多日/i,
  PET: /\b(?:dogs?|cats?|pets?|puppy)\b|강아지|반려|고양이|ペット|愛犬|犬|猫|宠物|寵物|狗/i,
  BIG_ITEM: /\b(?:golf|skis?\b(?! ?(?:resort|rental|shop|trip|area|slope))|snowboards?|surf ?boards?|bicycles?|bikes?|strollers?|prams?|cello|drone case|(?:2[9]|3[0-9]) ?-?(?:inch|"|''))|골프|스키 ?장비|보드|자전거|유모차|ゴルフ|スキー板|自転車|ベビーカー|高尔夫|高爾夫|雪板|自行车|自行車|婴儿车|嬰兒車/i,
  BUS: /\b(?:bus|buses|coach|coaches|mini ?-?bus)\b(?! (?:stop|terminal|station))|버스(?! ?(?:터미널|정류장))|バス(?!ターミナル|停)|大巴|巴士|客车|客車/i,
  MONEY: /(?:₩|\$|€|£|¥|￦|\b(?:usd|krw|won|us ?dollars?|dollars?|euros?)\b) ?\d|\d[\d,.]* ?(?:₩|\$|€|£|¥|원|만 ?원|ウォン|円|韩元|韓元|元|块|\b(?:usd|krw|won|dollars?|euros?)\b)/i,
  STOP: /(?<!non-?)(?<!bus )\b(?:stop(?:s|ping)?|stop-?overs?|via|on the way|drop by|detour)\b|경유|들[러르렀]|途中|経由|立ち寄|途经|途經|顺路|順路|经停|經停/i,
  CHILD_SEAT: /\b(?:child|baby|car|booster|infant|toddler) ?-?(?:safety )?seats?\b|\bbooster\b|카 ?시트|チャイルドシート|ベビーシート|ジュニアシート|安全座椅|儿童座椅|兒童座椅/i,
};
export const signsOf = (text) => Object.keys(SIGNS).filter((name) => SIGNS[name].test(plain(text)));
/** 다른 까닭과 달리, AI 가 그것을 옮겨 적었는지 견주는 데만 쓴다. */
const COMPARED = ['CHILD_SEAT', 'STOP'];

/** "A 에서 B 로" 를 거꾸로 옮겼는가: 떠나는 곳 앞에 늘 to 가, 가는 곳 앞에 늘 from 이 있다. */
const BEFORE = { from: /(?:\b(?:from|leaving)(?: the| our| my| a)?|从|從|自) ?$/i, to: /(?:\b(?:to|into|towards?)(?: the| our| my| a)?|到|至|去|往) ?$/i };
const AFTER = { from: /^ ?(?:から|より|에서|부터)/, to: /^ ?(?:まで|へ(?!の)|까지|(?:으)?로 )/ };
function backwards(body, words, side) {
  const other = side === 'from' ? 'to' : 'from';
  const key = flat(words);
  let right = false;
  let wrong = false;
  for (let at = body.indexOf(key); at >= 0; at = body.indexOf(key, at + 1)) {
    const before = body.slice(Math.max(0, at - 14), at);
    const after = body.slice(at + key.length, at + key.length + 5);
    if (BEFORE[side].test(before) || AFTER[side].test(after)) right = true;
    else if (BEFORE[other].test(before) || AFTER[other].test(after)) wrong = true;
  }
  return wrong && !right;
}

/** 아무도 쓰지 않은 숫자가 있는가. 모두 합한 수(total)는 글에 또 적혀 있어도 된다. */
const unused = (found, used, total) => found.some((value) => !used.includes(value) && value !== total);
const sum = (items) => items.reduce((all, item) => all + item.count, 0);

/**
 * AI 가 옮긴 말(parseReading) + 글 → 확인한 사실. text = AI 가 읽은 바로 그 글.
 * @returns {{ text: string, isQuote: boolean, service: string, trips: object[], tourWords: string, pax: number|null, bags: number|null, childSeats: number, asks: string[], signs: string[], odd: string[], unclear: string[] }}
 *   odd = 사람이 볼 까닭. unclear = 적혀 있으나 가를 수 없어 손님께 다시 물을 것(DATE, TIME)
 */
export function readFacts(reading, text, today) {
  const body = flat(text);
  const inText = (words) => Boolean(words) && body.includes(flat(words));
  const odd = new Set();
  const unclear = new Set();
  const dates = findDates(text, today);
  const times = findTimes(text);
  const usedDates = new Set();
  const usedTimes = new Set();
  const place = (given, side = '') => {
    if (!inText(given.words)) { if (given.words) odd.add('PLACE'); return { words: '', korean: '' }; }
    if (side && backwards(body, given.words, side)) odd.add('PLACE');
    return { words: given.words.replace(/\s+/g, ' ').trim(), korean: given.korean };
  };
  const counted = (items, find) => items.filter((item) => item.words || item.count).map((item) => {
    if (!inText(item.words) || item.count === null || !find(item.words).includes(item.count)) { odd.add('NUMBER'); return { ...item, count: 0 }; }
    return item;
  });
  const trips = reading.trips.map((trip) => {
    const date = inText(trip.date.words) ? findDates(trip.date.words, today).find((item) => item.value === trip.date.value) : null;
    const wrong = date && dates.find((item) => item.value === date.value)?.unclear;
    if (date) usedDates.add(date.value);
    if (wrong || (trip.date.words && !date && dates.some((item) => item.unclear))) unclear.add('DATE');
    const time = inText(trip.time.words) ? findTimes(trip.time.words).find((item) => item.value === trip.time.value || item.unclear) : null;
    if (time) usedTimes.add(time.value);
    if (time?.unclear) unclear.add('TIME');
    return {
      date: date && !wrong ? date.value : '', time: time && !time.unclear ? time.value : '', timeKind: trip.time.kind,
      from: place(trip.from, 'from'), to: place(trip.to, 'to'),
      stops: trip.stops.map((stop) => { if (!stop.words) odd.add('PLACE'); return { ...place(stop), minutes: stop.minutes }; }),
    };
  });
  if (dates.some((item) => item.range)) odd.add('DATE_RANGE');
  if (dates.some((item) => !item.unclear && !usedDates.has(item.value))) odd.add('MORE_DATES');
  if (dates.some((item) => item.unclear && !usedDates.has(item.value))) unclear.add('DATE');
  if (times.some((item) => !usedTimes.has(item.value))) odd.add('MORE_TIMES');

  const adults = counted(reading.people.adults, findPeople);
  const children = counted(reading.people.children, findPeople);
  const total = reading.people.total ? counted([reading.people.total], findPeople)[0]?.count || null : null;
  const parts = sum(adults) + sum(children);
  if (total && (parts > total || (adults.length && children.length && parts !== total))) odd.add('PEOPLE');
  const pax = total || parts || null;
  if (unused(findPeople(text), [...adults, ...children].map((item) => item.count), pax)) odd.add('PEOPLE');

  const bagRows = counted(reading.bags, findBags);
  const foundBags = findBags(text);
  const bags = bagRows.length ? sum(bagRows) : null;
  if (unused(foundBags, bagRows.map((item) => item.count), bags)) odd.add('BAGS');

  const signs = signsOf(text);
  let childSeats = 0;
  if (reading.childSeats && inText(reading.childSeats.words) && SIGNS.CHILD_SEAT.test(plain(reading.childSeats.words))) childSeats = reading.childSeats.count || 1;
  else if (reading.childSeats) odd.add('CHILD_SEAT');
  if (signs.includes('CHILD_SEAT') !== (childSeats > 0)) odd.add('CHILD_SEAT');
  if (signs.includes('STOP') && !trips.some((trip) => trip.stops.length)) odd.add('STOPS');
  const tourWords = inText(reading.tourWords) ? reading.tourWords : '';
  return {
    text: plain(text), isQuote: reading.isQuote, service: reading.service, trips, tourWords, pax, bags, childSeats, asks: [...new Set(reading.asks)], signs: signs.filter((name) => !COMPARED.includes(name)), odd: [...odd], unclear: [...unclear],
  };
}
