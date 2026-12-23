/**
 * 손님이 직접 적은 칸을 기사님께 보여도 되는지 가린다 (2026-12-23, Astra 네 번째 검토 뒤 따로 뺌).
 *
 * 손님이 낸 금액은 기사님께 보이면 안 된다. 그래서 틀리는 쪽을 정해 둔다: 돈인지 애매하면 칸을 비우고, 빈 칸은 '운영자에게 확인'으로 나간다.
 *   - 장소·이름·메신저(noMoney): 숫자 옆에 돈으로 읽힐 것이 하나라도 있으면 그 칸을 통째로 비운다.
 *   - 전화번호(phoneText): 글에서 골라내지 않는다. 나라마다 정해진 자릿수와 딱 맞을 때만 보인다.
 */
const CURRENCY = 'KRW|USD|EUR|JPY|CNY|RMB|TWD|HKD|SGD|GBP|AUD|CAD|NZD|CHF|THB|MYR|VND|IDR|PHP|INR|AED|SAR|QAR';
// '원'·'엔'으로 시작하는 땅 이름(원효로, 원남동)은 주소다. 토씨가 붙은 말(원에, 원으로)은 돈이다.
const PLACE_WORD = '(?!으로|로(?![가-힣]))[가-힣]*(?:로|길|동|읍|면|리|구|시|군|역|호텔|빌딩|타워|빌라|룸)(?![가-힣])';
const MONEY = [
  /[₩$€£¥]\s*\d|\d\s*[₩$€£¥]/,
  new RegExp(`(?:^|[^a-z])(?:${CURRENCY})[\\s:.]*\\d|\\d\\s*(?:${CURRENCY})(?![a-z])`, 'i'),
  /\d\s*(?:won(?![a-z-])|dollar|buck|yen(?![a-z])|yuan|달러|불(?![가-힣])|위안|元|円)/i,
  /\d[만천백]|\d\s*[만천백]\s*원|만\s?원|천\s?원/,
  new RegExp(`\\d\\s*[원엔](?!${PLACE_WORD})`),
  /\d\.\d{1,3}(?!\d)|\d,\d{3}(?!\d)/, // 92.00 · 654.321 · 120,000 — 주소에는 없는 꼴
  /\d{6}/, // 번지수·우편번호보다 길다
  /(?=.*\d)(?:결제|입금|송금|예약금|선금|잔금|가격|금액|요금(?!소)|할인|(?:^|[^a-z])(?:paid|pay|price|deposit|prepaid|total|fare|cost)(?![a-z])|(?:^|[^a-z])paid\d|支払|料金|付款|已付|价格|價格)/i,
];
/** 이 예약에서 손님이 낸 금액(칸 이름으로 찾는다): 654321, 451.26 */
const paidAmounts = (booking) => Object.entries(booking)
  .filter(([key, value]) => /amount|price|paid|total|deposit|balance|krw|usd/i.test(key) && Number(value) > 0)
  .map(([, value]) => Number(value));
const whole = (text, amount) => new RegExp(`(?<![\\d.])${amount.replace('.', '\\.')}(?!\\d)`).test(text);

/** 돈으로 보이는 글이나 이 예약의 결제금액이 있으면 ''. 빈 칸은 '정보가 없어요'로 알린다. */
export function noMoney(booking, text) {
  const typed = typeof text === 'string' ? text.normalize('NFKC') : '';
  if (MONEY.some((re) => re.test(typed.trim()))) return '';
  const joined = typed.replace(/(\d)[ ,.'](?=\d{3}(?!\d))/g, '$1'); // "654 321" 도 같은 금액이다
  const shown = paidAmounts(booking).some((n) => whole(joined, n.toFixed(2)) || (n >= 1000 || !Number.isInteger(n)
    ? whole(joined, String(n))
    : new RegExp(`[/|,(=:+]\\s*${n}(?!\\d)`).test(typed))); // 세 자리 이하는 번지수와 같은 꼴이라, 따로 떼어 적었을 때만
  return shown ? '' : text;
}

// 나라 번호 → 나라 번호까지 넣은 전체 자릿수. 표에 없는 나라는 번호만 적혀 있을 때 보인다.
const PHONE_DIGITS = {
  1: [11], 7: [11], 20: [12], 27: [11], 31: [11], 32: [10, 11], 33: [11], 34: [11], 39: [11, 12], 41: [11], 43: [11, 12, 13], 44: [12], 45: [10], 46: [11], 47: [10], 48: [11], 49: [12, 13],
  52: [12, 13], 55: [12, 13], 60: [11, 12], 61: [11], 62: [11, 12, 13, 14], 63: [12], 64: [10, 11, 12], 65: [10], 66: [11], 81: [11, 12], 82: [11, 12], 84: [11], 86: [13], 90: [12], 91: [12],
  852: [11], 853: [11], 855: [11, 12], 856: [12, 13], 880: [13], 886: [12], 966: [12], 971: [12], 972: [12], 974: [11], 976: [11], 977: [13],
};
const KR_MOBILE = /(?<!\d|\+[\d ()-]*)(?:\+?82[ -]?(?:\(0\)|0)?|0)1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/;
const PHONE_SHAPE = /^(?:\+|00)? ?\(?\d[\d ().-]{6,22}\d$/;

/** 전화번호 하나. 뒤에 다른 말이 붙었으면 그 앞까지만 보고, 자릿수가 그 나라 번호와 다르면 ''. */
export function phoneText(booking, value) {
  const typed = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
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
  } else if (rest.length || digits.length < 8 || digits.length > 13) return '';
  const lastGroup = first.split(/[ ()-]+/).pop();
  return paidAmounts(booking).some((n) => lastGroup === String(n) || lastGroup === n.toFixed(2)) ? '' : first;
}
