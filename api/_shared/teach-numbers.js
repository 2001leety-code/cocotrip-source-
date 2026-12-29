// 시간을 하루 안의 분으로, 돈을 통화와 금액으로, 나머지는 그대로 비교한다.
// 번역에 들어간 숫자를 하나씩 소비한다. 같은 수를 두 번 쓴 경우도 놓치지 않는다.
const currencies = {
  KRW: '₩|krw|won\\b|원|ウォン|韩元|韓元|韩币|韓幣',
  USD: 'us\\$|\\$|usd|미?달러|dollars?\\b|ドル|美元|美金',
  JPY: 'jpy|yen\\b|円|엔|日元|日圓',
  CNY: 'rmb|cny|人民币|人民幣|元|块|塊',
  EUR: '€|eur|euros?\\b|유로|ユーロ|欧元|歐元',
  GBP: '£|gbp|pounds?\\b|파운드|ポンド|英镑',
};
const UNIT = Object.values(currencies).join('|');
const AMOUNT = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*([만천백萬万千百k]?)';
const MONEY = new RegExp('(' + UNIT + ')\\s*' + AMOUNT + '|' + AMOUNT + '\\s*(' + UNIT + ')', 'giu');
const scale = { 만: 4, 万: 4, 萬: 4, 천: 3, 千: 3, k: 3, 백: 2, 百: 2 };
function amountOf(amount, unit) {
  const [whole, fraction = ''] = amount.replaceAll(',', '').split('.');
  const power = scale[unit.toLowerCase()] || 0;
  const digits = whole + fraction.padEnd(power, '0');
  const cut = whole.length + power;
  const rest = digits.slice(cut).replace(/0+$/, '');
  return digits.slice(0, cut).replace(/^0+(?=\d)/, '') + (rest ? '.' + rest : '');
}
const normalize = value => String(value || '').normalize('NFKC');
export const withoutMoney = value => normalize(value).replace(MONEY, ' ');
// 모호한 통화 기호나 말로 쓴 가격도 일반 숫자로 넘기지 않는다.
export const unclearMoney = text => /(?:\d{1,3},\d{3}|\d{4,}|\d\s*(?:만|천|萬|万|千|k\b))|\b(?:won|dollars?|usd|krw|jpy|cny|yen|euros?|rmb|eur|gbp)\b|달러|ウォン|韩元|韓元|美元|人民币|人民幣|ユーロ|[数几幾]万|(?:[十百千萬万]|[만천])\s*원|[¥₹₱฿₫₽]|\p{Sc}\s*\d|\d\s*\p{Sc}|[일이삼사오육칠팔구십백천만]+\s*원|[一二三四五六七八九十百千万萬兩两]+\s*(?:円|元|ウォン)|\d[\d,.]*\s*(?:만원|천원|불|bucks?|위안|위엔|块钱)|\b(?:hundred|thousand|million|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:won|dollars?|yen|euros?)\b/iu.test(withoutMoney(text));
export const hasMoney = text => withoutMoney(text) !== normalize(text) || unclearMoney(text);

// 기간과 시각은 별개의 단위다. 오전·오후가 없는 1~12시는 두 시각이 모두 가능하다.
const AM = String.raw`오전|아침|새벽|午前|朝|上午|早上|早晨|凌晨|a\.?m\b\.?|morning\b`;
const PM = String.raw`오후|저녁|밤|午後|夕方|夜|下午|晚上|中午|p\.?m\b\.?|afternoon\b|evening\b|night\b`;
const PERIOD = '(?:' + AM + '|' + PM + ')';
// '오전 7시 오후 7시'의 오후는 뒤 시각에 붙는다.
const AFTER = '(?:(?:in the |at )?(?:' + PERIOD + '(?!\\s*\\d)|[ap]\\.?m\\b\\.?))';
const TIME = new RegExp([
  '(?<![a-z0-9])(?:(' + PERIOD + ')\\s*(?:at )?)?(\\d{1,2})(?:\\s*:\\s*(\\d{2})|\\s*(?:시(?!간)|時(?!間)|点|點|时)(?:\\s*(\\d{1,2})\\s*[분分]|\\s*(半|반))?)(?:\\s*(' + AFTER + '))?',
  '(?<![a-z])(' + PERIOD + ')\\s*(?:at )?(\\d{1,2})(?!\\d)',
  '(?<![a-z0-9])(\\d{1,2})\\s*(' + AFTER + ')',
  '(\\bmidnight\\b|자정|深夜零時|午夜|\\bnoon\\b|정오|正午)',
].join('|'), 'giu');
const afternoon = new RegExp('(?:' + PM + ')$', 'iu');

function timeOf(before, hour, minute, after, digital) {
  let h = Number(hour);
  const m = Number(minute || 0);
  const period = before || after;
  if (h > 23 || m > 59 || (before && after) || (period && (h < 1 || h > 12))) return 'invalid';
  const midnight = h === 12 && /(?:밤|夜|晚上|night)$/iu.test(period);
  if (period) h = h % 12 + (!midnight && afternoon.test(period) ? 12 : 0);
  else if (!digital && h >= 1 && h <= 12) return 'clock?:' + (60 * (h % 12) + m);
  return 'clock:' + (60 * h + m);
}

const units = {
  hour: /^(?:시간|時間|小[时時]|(?:hours?|hrs?|h)\b)/iu,
  minute: /^(?:분|分|(?:minutes?|mins?)\b)/iu,
  second: /^(?:초|秒|(?:seconds?|secs?)\b)/iu,
  day: /^(?:일|日|天|days?\b)/iu,
  night: /^(?:박|泊|晚|nights?\b)/iu,
  week: /^(?:주|週|周|星期|weeks?\b)/iu,
  month: /^(?:개월|달|か月|ヶ月|个月|個月|months?\b)/iu,
  year: /^(?:년|年|years?\b)/iu,
  person: /^(?:명|사람|인(?!치)|人|名|位|(?:people|persons?|passengers?|guests?|adults?|children|child|babies|baby|pax)\b)/iu,
  piece: /^(?:개(?!월)|장|대|건|本|把|[個个](?!半?小[时時])|件|枚|张|張|台|(?:umbrellas?|(?:large )?(?:bags?|suitcases?)|pieces?|items?|boxes|box|bottles?|seats?|cars?|vans?|buses|bus|vehicles?|dogs?|tickets?|cards?)\b)/iu,
  floor: /^(?:층|階|楼|樓|层|層|(?:floors?|levels?)\b)/iu,
  km: /^(?:킬로미터|키로미터|キロメートル|公里|千米|(?:km|kilomet(?:er|re)s?)\b)/iu,
  m: /^(?:미터|メートル|米|(?:m|met(?:er|re)s?)\b)/iu,
  cm: /^(?:센티미터|センチメートル|厘米|公分|cm\b)/iu,
  kg: /^(?:킬로그램|キログラム|公斤|千克|(?:kg|kilograms?)\b)/iu,
  count: /^(?:번|회|回|次|times?\b)/iu,
};
const unitEntries = Object.entries(units);
function quantity(number, after, checkingDate = false) {
  const suffix = after.replace(/^(?:(?:st|nd|rd|th)\b|[-‐‑](?=[a-z]))/i, '').trimStart();
  const unit = unitEntries.find(([, pattern]) => {
    const match = pattern.exec(suffix);
    if (!match) return false;
    // '명동', '인천공항'처럼 단위로 시작하는 지명은 수량이 아니다.
    if (!checkingDate) return true;
    const rest = suffix.slice(match[0].length);
    return !/^[가-힣]/u.test(rest) || /^(?:까지|부터|정도|이상|이하|씩|당|이에요|예요|입니다|은|는|이|가|을|를|도|만|에|과|와|로|으로|거나)(?![가-힣])/u.test(rest);
  });
  return unit ? unit[0] + ':' + number : number;
}
// 날짜를 찾을 때만 명확한 수량 범위와 소수를 가린다. 연월일 및 일자 표시는 가리지 않는다.
export function withoutMeasurements(text) {
  return text.replace(/(?<![\d./-])(\d{1,3})\s*[-.]\s*(\d+)(?!\d)/gu, (match, start, end, index) => {
    const after = text.slice(index + match.length);
    if (/^\s*(?:일(?!\s*(?:간|동안|투어))|日(?!間)|号|號|월|月|년|年)/u.test(after)) return match;
    return quantity(end, after, true) === end ? match : ' ';
  });
}

const counts = ['한|하나', '두|둘', '세|셋', '네|넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두'];
const english = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const han = '一二三四五六七八九十';
const identifier = /\b[a-zA-Z0-9]+\b/g;
function isIdentifier(word) {
  if (/^[A-Z]{3,}$/.test(word)) return !/^(?:KRW|USD|JPY|CNY|RMB|EUR|GBP|WON|YEN)$/.test(word);
  if (!/[a-z]/i.test(word) || !/\d/.test(word)) return false;
  return !/^\d+(?:st|nd|rd|th|kg|km|m|cm|h|mins?|hrs?|hours?|days?|minutes?|seconds?)$/i.test(word);
}

export function numbersIn(value) {
  const tokens = [];
  const text = normalize(value);
  if (/(?:오전|오후|午前|午後|上午|下午)\s*[가-힣一二三四五六七八九十]+[시時点點时]|[一二三四五六七八九十]+[時点點时]/iu.test(text)) tokens.push('invalid');
  const left = text.replace(MONEY, (_, prefix, a, scaleA, b, scaleB, suffix) => {
    const code = Object.keys(currencies).find(key => new RegExp('^(?:' + currencies[key] + ')$', 'iu').test(prefix || suffix));
    tokens.push(code + ':' + amountOf(a || b, scaleA || scaleB || ''));
    return ' ';
  }).replace(TIME, (_, before, hour, minutes, mins, half, after, p, h, h2, p2, named) => {
    if (named) tokens.push(/^(?:noon|정오|正午)$/iu.test(named) ? 'clock:720' : 'clock:0');
    else tokens.push(timeOf(before || p, hour || h || h2, minutes || mins || (half && 30), after || p2, Boolean(minutes)));
    return ' ';
  }).replace(identifier, word => {
    if (!isIdentifier(word)) return word;
    tokens.push('id:' + word);
    return ' ';
  });
  if (/\d\s*(?:천|만|千(?!米|克)|万|萬|k\b)/iu.test(left)) tokens.push('invalid');
  for (const match of left.matchAll(/(?:(?<!\d)[+-])?\d+(?:,\d{3})*(?:\.\d+)?/g)) {
    tokens.push(quantity(match[0].replaceAll(',', ''), left.slice(match.index + match[0].length)));
  }
  for (const [i, word] of counts.entries()) {
    const pattern = new RegExp('(?<![가-힣])(?:' + word + ')(?=\\s*(?:개|명|분|대|시|번|장|곳|살|잔|병|권|가지|사람|자리|달|주))|\\b' + english[i] + '\\b', 'giu');
    for (const match of left.matchAll(pattern)) {
      const token = quantity(String(i + 1), left.slice(match.index + match[0].length));
      if (token !== '1' || match[0].toLowerCase() !== 'one') tokens.push(token);
    }
  }
  for (const match of left.matchAll(/[一二三四五六七八九十百千万萬兩两]+(?=[个個人名本把台件枚张張位席分天])/gu)) {
    const word = match[0];
    const number = /^(两|兩)$/.test(word) ? '2' : han.includes(word) && word.length === 1 ? String(han.indexOf(word) + 1) : '';
    tokens.push(number ? quantity(number, left.slice(match.index + word.length)) : 'invalid');
  }
  return tokens;
}

// 같은 단위·같은 수를 하나씩 소진한다. 읽지 못한 표기는 항상 확인 대상으로 남긴다.
function unmatched(from, to) {
  const have = [...from];
  const missing = to.filter(token => {
    const index = have.indexOf(token);
    if (index < 0 || token === 'invalid') return true;
    have.splice(index, 1);
    return false;
  });
  return { have, missing };
}

const isClock = token => /^clock[?]?:/.test(token);
export function needsNumberCheck(tokens, text) {
  // 단위 해석이나 상품명 예외 때문에 놓친 숫자와 말로 쓴 시각도 확인한다.
  return tokens.some(isClock) || tokens.filter(token => /\d/.test(token)).length >= 2
    || (text.match(/\d+(?:,\d{3})*(?:\.\d+)?/gu) || []).length >= 2
    || /(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시(?!간)|\bo['’ ]clock\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (?:[ap]\.?m\b|at night|in the (?:morning|evening|afternoon))|[零〇一二三四五六七八九十两兩][時点點时](?!間)/iu.test(text);
}
function mustMatch(token) {
  const kind = token.split(':')[0];
  return kind === 'id' || Object.hasOwn(currencies, kind);
}

export function compareNumbers(from, to) {
  // 같은 시각들이어도 순서가 바뀌면 시작·끝이나 터미널별 시각이 달라진다.
  const before = from.filter(isClock);
  const after = to.filter(isClock);
  if (before.length === after.length && before.some((token, index) => {
    const [kind, time] = token.split(':');
    const [otherKind, otherTime] = after[index].split(':');
    return kind === otherKind ? time !== otherTime : Number(time) % 720 !== Number(otherTime) % 720;
  })) return 'different';
  const { have, missing } = unmatched(from, to);
  if (!have.length && !missing.length) return 'same';
  if (have.some(mustMatch) || missing.some(mustMatch)) return 'different';

  // 오전·오후만 생략한 시각은 짝을 지어 확인한다. 양쪽에 다른 시각이 남으면 모순이다.
  const clocks = have.filter(isClock);
  let unmatchedClock = false;
  for (const token of missing.filter(isClock)) {
    const [kind, time] = token.split(':');
    const index = clocks.findIndex(other => {
      const [otherKind, otherTime] = other.split(':');
      return kind !== otherKind && Number(time) % 720 === Number(otherTime) % 720;
    });
    if (index < 0) unmatchedClock = true;
    else clocks.splice(index, 1);
  }
  if (clocks.length && unmatchedClock) return 'different';

  // 같은 단위의 값이 바뀌거나 같은 수의 단위가 바뀐 경우(2시간 → 2분)만 확정한다.
  const quantities = tokens => tokens.map(token => token.split(':')).filter(([unit]) => Object.hasOwn(units, unit));
  const left = quantities(have);
  for (const [unit, value] of quantities(missing)) {
    if (left.some(([otherUnit, otherValue]) => unit === otherUnit || value === otherValue)) return 'different';
  }
  return 'unclear';
}

export function newNumbers(from, to) {
  return unmatched(numbersIn(from), numbersIn(to)).missing;
}
