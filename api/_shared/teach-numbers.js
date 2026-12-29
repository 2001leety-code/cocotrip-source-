// 시간을 하루 안의 분으로, 돈을 통화와 금액으로, 나머지는 그대로 비교한다.
// 번역에 들어간 숫자를 하나씩 소비한다. 같은 수를 두 번 쓴 경우도 놓치지 않는다.
const PERIOD = '오전|오후|午前|午後|上午|下午|早上|晚上|中午|凌晨|a\\.?m\\.?|p\\.?m\\.?';
const TIME = new RegExp('(?:(' + PERIOD + ')\\s*)?(\\d{1,2})(?:\\s*:\\s*(\\d{2})|\\s*(?:시(?!간)|時(?!間)|点|點|时)(?:\\s*(\\d{1,2})\\s*[분分]|\\s*(半|반))?)\\s*(' + PERIOD + ')?|(' + PERIOD + ')\\s*(\\d{1,2})|(\\d{1,2})\\s*(' + PERIOD + ')', 'giu');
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

function timeOf(before, hour, minute, after) {
  let h = Number(hour);
  const m = Number(minute || 0);
  const period = before || after;
  if (h > 23 || m > 59 || (before && after) || (period && (h < 1 || h > 12))) return 'invalid';
  if (period) h = h % 12 + (/오후|午後|下午|晚上|中午|^p/i.test(period) ? 12 : 0);
  return 'time:' + (60 * h + m);
}

const counts = ['한|하나', '두|둘', '세|셋', '네|넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두'];
const english = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
// "prepare one"은 앞 물건을 가리킨다. 수량이나 시간 단위가 뒤따를 때만 1로 센다.
const ONE_UNIT = '(?=\\s+(?:umbrella|bag|suitcase|piece|item|box|bottle|seat|car|van|bus|vehicle|person|passenger|guest|adult|child|baby|dog|ticket|card|stop|trip|time|minute|min|hour|hr|day|night|week|month|year|km|kg)\\b)';
const han = '一二三四五六七八九十';
export function numbersIn(value) {
  const tokens = [];
  const text = normalize(value);
  // 단위가 달라지는 축약이나 숫자로 읽을 수 없는 시각은 추측하지 않는다.
  if (/(?:오전|오후|午前|午後|上午|下午)\s*[가-힣一二三四五六七八九十]+[시時点點时]|(?:[一二三四五六七八九十]+[時点點时]|noon|midnight)/iu.test(text)) tokens.push('invalid');
  const left = text.replace(MONEY, (_, prefix, a, scaleA, b, scaleB, suffix) => {
    const code = Object.keys(currencies).find(key => new RegExp('^(?:' + currencies[key] + ')$', 'iu').test(prefix || suffix));
    tokens.push(code + ':' + amountOf(a || b, scaleA || scaleB || ''));
    return ' ';
  }).replace(TIME, (_, before, hour, minutes, mins, half, after, p, h, h2, p2) => {
    tokens.push(timeOf(before || p, hour || h || h2, minutes || mins || (half && 30), after || p2));
    return ' ';
  });
  if (/\d\s*(?:천|만|千|万|萬|k\b)/iu.test(left)) tokens.push('invalid');
  // GS25 같은 상표는 제외하되 1st floor와 2kg 같은 표기는 비교한다.
  const quantities = left.replace(/\b(?=[a-z\d]*[a-z])(?=[a-z\d]*\d)(?!\d+(?:st|nd|rd|th|kg|km|cm|mins?|hrs?|hours?)\b)[a-z\d]+\b/gi, ' ');
  for (const n of quantities.match(/[+-]?\d+(?:,\d{3})*(?:\.\d+)?/g) || []) tokens.push(n.replaceAll(',', ''));
  for (const [i, word] of counts.entries()) {
    const pattern = new RegExp('(?<![가-힣])(?:' + word + ')(?=\\s*(?:개|명|분|대|시|번|장|곳|살|잔|병|권|가지|사람|자리|달|주))|\\b' + english[i] + '\\b' + (i === 0 ? ONE_UNIT : ''), 'giu');
    tokens.push(...(left.match(pattern) || []).map(() => String(i + 1)));
  }
  for (const [word] of left.matchAll(/[一二三四五六七八九十百千万萬兩两]+(?=[个個人名本把台件枚张張位席])/gu)) {
    tokens.push(word === '两' || word === '兩' ? '2' : han.includes(word) && word.length === 1 ? String(han.indexOf(word) + 1) : word);
  }
  return tokens;
}

export function newNumbers(from, to) {
  const have = numbersIn(from);
  return numbersIn(to).filter(token => {
    const index = have.indexOf(token);
    if (index < 0 || token === 'invalid') return true;
    have.splice(index, 1);
    return false;
  });
}
