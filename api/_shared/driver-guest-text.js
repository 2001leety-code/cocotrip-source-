/**
 * 손님이 직접 적은 칸을 기사님께 보여도 되는지 가린다 (2026-12-23, Astra 네 번째 검토 뒤 따로 뺌).
 *
 * 손님이 낸 금액은 기사님께 보이면 안 된다. 돈의 꼴은 끝이 없어서(92 US$, 92불에, 12万ウォン…) 돈을 찾아 지우지 않는다. **주소나 호실로 읽히는 숫자만 남긴다**.
 *   - 장소·이름(noMoney): 돈 이름이나 결제 말이 있으면 칸을 비운다. 그 밖에는 주소 꼴(ADDRESS)에 든 숫자만 남기고 나머지 숫자는 '…'로 바꾼다.
 *   - 메신저 아이디(messengerId): 돈으로 읽히지 않는 아이디 꼴만.
 *   - 전화번호(phoneText): 나라마다 정해진 자릿수와 딱 맞을 때만.
 * 가린 것은 '운영자에게 확인'으로 나간다. 새 숫자 꼴은 ADDRESS 에 넣기 전에는 보이지 않는다.
 */
const CODES = 'KRW|USD|EUR|JPY|CNY|RMB|TWD|HKD|SGD|GBP|AUD|CAD|NZD|CHF|THB|MYR|VND|IDR|PHP|INR|AED|SAR|QAR';
// '원'·'엔'으로 시작하는 땅 이름(원효로, 원남동)은 주소다. 토씨가 붙은 말(원에, 원으로)은 돈이다.
const PLACE_WORD = '(?!으로|로(?![가-힣]))[가-힣]*(?:로|길|동|읍|면|리|구|시|군|역|호텔|빌딩|타워|빌라|룸|아파트)(?![가-힣])';
const MONEY = new RegExp([
  '[₩$€£¥]', `(?:^|[^a-z])(?:${CODES})(?![a-z])`, 'dollar', 'euros?(?![a-z])', '\\d\\s*k?\\s*(?:won|bucks?|yen|yuan|baht)(?![a-z-])',
  '달러', '유로(?![가-힣])', '\\d\\s*불', '\\d\\s*k?\\s*위안', '만\\s?원', '천\\s?원', '\\d\\s*[만천백]', `\\d\\s*[원엔](?!${PLACE_WORD})`, '[万萬億]', '\\d\\s*[元円]', '[美韩韓日]元', '美金', '韩币', '韓幣', 'ドル', 'ウォン', 'ユーロ',
].join('|'), 'i');
const PAY_WORD = /결제|입금|송금|이체|지불|냈|예약금|선금|잔금|총액|가격|금액|요금(?!소)|할인|페이팔|카드|현금|支払|料金|付款|已付|价格|價格|(?:^|[^a-z])(?:paid|pays?|payment|paypal|prices?|deposit|prepaid|total|fare|cost|charged?|amount|cash|fee)(?![a-z])/i;

const N = '\\d{1,4}(?:-[1-9]\\d{0,3})?';
const END = '(?!\\d|[.,]\\d)';
/** 숫자가 주소·층·출구로 읽히는 꼴. 여기에 든 숫자만 보인다. */
const ADDRESS = new RegExp([
  `(?<=[가-힣\\d](?:로|길|동|리|읍|면|번지)\\s*|\\d가\\s*)${N}${END}`, // 을지로 30 · 명동 2가 5
  `(?<![\\d.,])${N}\\s*(?:층|호(?!텔)|동|번지|번길|길|번\\s*출구|호선|단지|관|호점|가(?![가-힣])|(?:여객\\s*)?터미널|빌딩|주차장)`,
  `(?<![\\d.,])${N},?\\s+[a-z'’]+(?:-[a-z]+)*?(?:-(?:ro|gil|daero|dong|ga|gu)|ro|daemunno|jongno)(?![a-z])`, // 451 Teheran-ro
  `(?<=-(?:ro|gil|daero|dong|ga)\\s+)(?<!\\d,?\\s+[a-z'’-]+\\s+)${N}${END}`, '(?<![\\d.,])\\d{1,4}(?:beon)?-(?:gil|ga|dong|ro|ho|cheung|beonji)(?![a-z])',
  '(?<![\\d.,])\\d{1,3}(?:st|nd|rd|th|f|fl|floor)(?![a-z])',
  `(?:^|[^a-z])(?:room|rm|unit|apt|no\\.|exit|gate|terminal|tower|building|bldg|floor|level|line|block)\\.?\\s*#?${N}${END}`, `#\\s?${N}${END}`,
  `(?:^|[^a-z])(?!w)[a-z]\\d{1,2}(?![a-z])${END}`, `제\\s?\\d{1,2}${END}`, // L7 · T1 · 제2
  `(?<![\\d.,-])\\d{1,4}-[1-9]\\d{0,3}(?!-)${END}`, `(?<![\\d.,-])0\\d{4}(?!-)${END}`, // 번지 · 서울 우편번호
  '(?<![\\d.,])\\d{1,3}(?:\\.\\d)?\\s*(?:km|m|mins?|minutes|미터|분|시간)(?![a-z])',
].join('|'), 'gi');

/** 이 예약에서 손님이 낸 금액(칸 이름으로 찾는다): 654321, 451.26 */
const paidAmounts = (booking) => Object.entries(booking)
  .filter(([key, value]) => /amount|price|paid|total|deposit|balance|krw|usd/i.test(key) && Number(value) > 0)
  .map(([, value]) => Number(value));
const isPaid = (booking, digits) => paidAmounts(booking).some((n) => digits === String(n) || digits === n.toFixed(2));

/** 장소·이름. 가린 것이 없으면 적힌 그대로, 있으면 숫자를 '…'로 바꾸거나 ''. */
export function noMoney(booking, text) {
  const typed = typeof text === 'string' ? text.normalize('NFKC') : '';
  if (MONEY.test(typed)) return '';
  if (/\d/.test(typed) && PAY_WORD.test(typed)) return '';
  const spans = [...typed.matchAll(ADDRESS)].map((m) => [m.index, m.index + m[0].length]);
  let hidden = false;
  const shown = typed.replace(/\d+(?:[.,' ]\d{3}(?!\d))*(?:[.,]\d+)*/g, (number, at) => {
    const known = spans.some(([from, to]) => from <= at && at + number.length <= to);
    if (known && !(isPaid(booking, number) && Number(number) >= 1000)) return number;
    hidden = true;
    return '…';
  });
  if (!hidden) return text;
  return /\p{L}/u.test(shown) ? shown : '';
}

/** 메신저 아이디. 전화번호면 번호로, 글자가 든 아이디면 그대로, 돈으로 읽히면 ''. */
export function messengerId(booking, value) {
  const id = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  if (id && phoneText(booking, id) === id) return id;
  if (!/^(?=.*[a-z])[\w.@-]{2,40}$/i.test(id) || MONEY.test(id)) return '';
  if (/\d(?:us|k)*[._-]*(?:won|dollars?|bucks?|yen|yuan|baht|usd|krw)|(?:us|usd|krw|won|paid|pay|total|amount|price|deposit|charged?|cost|fee|cash)[._-]*\d/i.test(id)) return '';
  return (id.match(/\d+(?:\.\d+)?/g) || []).some((n) => isPaid(booking, n)) ? '' : id;
}

// 나라 번호 → 나라 번호까지 넣은 전체 자릿수. 표에 없는 나라는 번호만 적혀 있을 때 보인다.
const PHONE_DIGITS = {
  1: [11], 7: [11], 20: [12], 27: [11], 31: [11], 32: [10, 11], 33: [11], 34: [11], 39: [11, 12], 41: [11], 43: [11, 12, 13], 44: [12], 45: [10], 46: [11], 47: [10], 48: [11], 49: [10, 11, 12, 13],
  52: [12, 13], 55: [12, 13], 60: [11, 12], 61: [11], 62: [11, 12, 13, 14], 63: [12], 64: [10, 11, 12], 65: [10], 66: [11], 81: [11, 12], 82: [10, 11, 12], 84: [11], 86: [13], 90: [12], 91: [12],
  852: [11], 853: [11], 855: [11, 12], 856: [12, 13], 880: [13], 886: [12], 966: [12], 971: [12], 972: [12], 974: [11], 976: [11], 977: [13],
};
const KR_MOBILE = /(?<!\d|\+[\d ()-]*)(?:\+?82[ -]?(?:\(0\)|0)?|0)1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/;
const PHONE_SHAPE = /^(?:\+|00)? ?\(?\d[\d ().-]{6,22}\d$/;

/** 전화번호 하나. 뒤에 다른 말이 붙었으면 그 앞까지만 보고, 자릿수가 그 나라 번호와 다르면 ''. */
export function phoneText(booking, value) {
  const typed = (typeof value === 'string' ? value.normalize('NFKC').trim() : '').replace(/\p{Pd}/gu, '-')
    .replace(/^(?:whatsapp|kakao(?:talk)?|line|wechat|tel|phone|mobile|전화|연락처)\s*[:.]?\s*(?=[+(\d])/i, '').replace(/^\((\+\d{1,3})\)/, '$1');
  // 국내 휴대폰은 자릿수가 정해져 있다. 뒤에 "2명"이 붙어 있어도 번호까지만 읽는다.
  const kr = KR_MOBILE.exec(typed);
  if (kr) return kr[0];
  const [first, ...rest] = typed.split(/\s*[/|,;~]\s*|\s+(?=\([^\d]|[^\d\s().+-])/); // "번호 / 다른 말", "번호 (WhatsApp)"
  if (!PHONE_SHAPE.test(first)) return '';
  const digits = first.replace(/\(0\)/, '').replace(/\D/g, '').replace(/^00/, '');
  const code = /^(?:\+|00)/.test(first) ? [3, 2, 1].map((n) => digits.slice(0, n)).find((c) => PHONE_DIGITS[c]) : '';
  if (code) {
    const national = digits.slice(code.length).replace(/^0/, ''); // +60 019… 처럼 0 을 남겨 적기도 한다
    if (!PHONE_DIGITS[code].some((n) => n === digits.length || n === code.length + national.length)) return '';
  } else if (rest.length || digits.length < 8 || digits.length > 11) return '';
  // 자릿수가 여러 가지인 나라는 붙어 있는 금액까지 맞을 수 있다 → 묶음 하나가 결제금액이면 보이지 않는다
  return first.split(/[ ()-]+/).some((group) => isPaid(booking, group)) ? '' : first;
}
